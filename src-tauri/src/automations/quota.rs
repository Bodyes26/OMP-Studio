use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use super::model::AutomationQuotaPolicy;

/// Risultato della valutazione del cancello di quota (Contract AUT-029/030/031/076/077).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaEvaluation {
    pub allowed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usable_account_id: Option<String>,
}

/// Lo scheduler condivide la cache di `omp_ops` (PERF-020): la stessa lettura
/// serve popover e automazioni, senza un secondo `omp usage`.
const CACHE_TTL: Duration = Duration::from_secs(60);
/// Oltre il TTL il rapporto resta utilizzabile come ultimo dato noto finche'
/// non e' davvero vecchio. L'aggiornamento e' in background e puo' fallire o
/// tardare: valutare senza dati in quella finestra faceva scattare un falso
/// `unknown` (avviso AUT-078 e pause ingiustificate delle automazioni su
/// abbonamento). Oltre questo limite il dato non e' piu' credibile e si torna
/// a fail-closed come documentato da AUT-032.
const CACHE_STALE_TTL: Duration = Duration::from_secs(600);
/// Ultimo dato noto per lo scheduler: sopravvive all'invalidazione di fine
/// turno della cache UI finche' non scade `CACHE_STALE_TTL` (PERF-001).
static LAST_KNOWN_USAGE: LazyLock<Mutex<Option<(Instant, Value)>>> =
    LazyLock::new(|| Mutex::new(None));

/// Aggiorna manualmente la cache condivisa dei report di utilizzo.
pub fn update_cached_usage(value: Value) {
    let at = crate::omp_ops::current_sample_instant().unwrap_or_else(Instant::now);
    if let Ok(mut lock) = LAST_KNOWN_USAGE.lock() {
        *lock = Some((at, value.clone()));
    }
    crate::omp_ops::store_observed_usage(value);
    crate::automations::wake_engine();
}

/// Un solo aggiornamento in volo: lo scheduler non deve accodare processi.
static USAGE_REFRESH_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
/// Istante dell'ultimo tentativo, per non riprovare a ogni tick quando `omp`
/// non risponde: senza questo limite un `omp usage` sempre fallito avrebbe
/// generato un processo al secondo.
static USAGE_REFRESH_LAST_ATTEMPT: LazyLock<Mutex<Option<Instant>>> =
    LazyLock::new(|| Mutex::new(None));
/// Distanza minima fra due tentativi di aggiornamento della cache.
const USAGE_REFRESH_RETRY: Duration = Duration::from_secs(60);

/// Chiede in background di rileggere `omp usage --json`, senza bloccare chi
/// chiama. Il tick delle automazioni passa di qui quando la cache e' scaduta e
/// non deve mai attendere un processo esterno (S9-04).
pub fn request_usage_refresh() {
    if USAGE_REFRESH_IN_FLIGHT.swap(true, Ordering::SeqCst) {
        return;
    }
    {
        let mut last = match USAGE_REFRESH_LAST_ATTEMPT.lock() {
            Ok(guard) => guard,
            Err(_) => {
                USAGE_REFRESH_IN_FLIGHT.store(false, Ordering::SeqCst);
                return;
            }
        };
        if last.is_some_and(|at| at.elapsed() < USAGE_REFRESH_RETRY) {
            // Tentato da poco: nessun nuovo processo e via libera al prossimo giro.
            USAGE_REFRESH_IN_FLIGHT.store(false, Ordering::SeqCst);
            return;
        }
        *last = Some(Instant::now());
    }
    std::thread::spawn(move || {
        // Stessa pipeline di `usage_snapshot` (fonti aggiuntive, resetSettings,
        // observe_usage) sotto il single-flight condiviso, con l'istante
        // iniziale del campione (PERF-020).
        let updated = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(runtime) => runtime
                .block_on(crate::omp_ops::refresh_shared_usage_snapshot(CACHE_TTL))
                .is_some(),
            Err(_) => false,
        };
        if updated {
            crate::automations::wake_engine();
        }
        USAGE_REFRESH_IN_FLIGHT.store(false, Ordering::SeqCst);
    });
}

/// Stato «prima composer pronta» (PF-A3, PF-Q7). All'avvio la finestra ha
/// gia' una sessione da aprire: la prima lettura delle automazioni aspetta il
/// segnale, con un ripiego a trenta secondi per quando nessun progetto e'
/// aperto e la composer non arrivera' mai.
static COMPOSER_READY: LazyLock<(Mutex<bool>, std::sync::Condvar)> =
    LazyLock::new(|| (Mutex::new(false), std::sync::Condvar::new()));
static READY_REFRESH_ARMED: AtomicBool = AtomicBool::new(false);
const COMPOSER_READY_FALLBACK: Duration = Duration::from_secs(30);

/// La prima composer della finestra e' disegnata: da qui il primo giro.
pub fn composer_ready() {
    let (ready, wake) = &*COMPOSER_READY;
    *ready.lock().unwrap_or_else(|poison| poison.into_inner()) = true;
    wake.notify_all();
}

/// Arma il primo aggiornamento della cache di quota a composer pronta.
/// Chiamarla due volte non accoda due processi.
pub fn request_usage_refresh_when_ready() {
    if READY_REFRESH_ARMED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        let (ready, wake) = &*COMPOSER_READY;
        let mut ready = ready.lock().unwrap_or_else(|poison| poison.into_inner());
        if !*ready {
            let (next, _) = wake
                .wait_timeout(ready, COMPOSER_READY_FALLBACK)
                .unwrap_or_else(|poison| poison.into_inner());
            ready = next;
        }
        drop(ready);
        request_usage_refresh();
    });
}

/// Ultimo rapporto noto e sua eta'. Prima si guarda la cache condivisa; se e'
/// stata svuotata dall'invalidazione di fine turno (o contiene una lettura
/// partita prima del turno) vale l'ultimo dato noto del scheduler, come prima
/// di condividere la cache (PERF-001). Un campione presente ma scaduto oltre
/// `CACHE_STALE_TTL` resta fail-closed.
fn cached_usage() -> Option<(Duration, Value)> {
    if let Some((age, value, valid_after_invalidation)) =
        crate::omp_ops::shared_usage_raw_entry()
    {
        if valid_after_invalidation {
            if age > CACHE_STALE_TTL {
                return None;
            }
            let sampled_at = Instant::now().checked_sub(age).unwrap_or_else(Instant::now);
            if let Ok(mut lock) = LAST_KNOWN_USAGE.lock() {
                *lock = Some((sampled_at, value.clone()));
            }
            return Some((age, value));
        }
    }
    let lock = LAST_KNOWN_USAGE.lock().ok()?;
    let (at, value) = lock.as_ref()?;
    let age = at.elapsed();
    (age <= CACHE_STALE_TTL).then(|| (age, value.clone()))
}

/// Distanza di retry quando la finestra di rinnovo non e' determinabile.
const QUOTA_RECHECK_RETRY_MS: i64 = 60_000;

fn provider_for_quota(model_or_role: &str) -> Option<String> {
    let roles = read_model_roles_cached();
    let resolved = resolve_model_selector(model_or_role, &roles);
    let clean = resolved.split(':').next().unwrap_or(&resolved).trim();
    if clean.is_empty() {
        return None;
    }
    if let Some((provider, _)) = clean.split_once('/') {
        Some(provider.trim().to_string())
    } else {
        Some(clean.to_string())
    }
}

/// Quando rivalutare una quota bloccata (o un avviso in esecuzione): al
/// prossimo rinnovo dichiarato dal report, altrimenti dopo un breve retry.
pub fn next_recheck_at(model_or_role: &str, evaluation: &QuotaEvaluation, now_ms: i64) -> i64 {
    let retry_at = now_ms.saturating_add(QUOTA_RECHECK_RETRY_MS);
    let provider = evaluation
        .provider
        .clone()
        .or_else(|| provider_for_quota(model_or_role));
    let Some(provider) = provider else {
        return retry_at;
    };
    let Some((_, raw)) = crate::omp_ops::shared_usage_with_age(CACHE_STALE_TTL) else {
        return retry_at;
    };
    let Some(reports) = raw.get("reports").and_then(|value| value.as_array()) else {
        return retry_at;
    };
    let mut earliest: Option<i64> = None;
    for report in reports {
        let Some(report_provider) = report.get("provider").and_then(|value| value.as_str())
        else {
            continue;
        };
        if !providers_match(report_provider, &provider) {
            continue;
        }
        let Some(limits) = report.get("limits").and_then(|value| value.as_array()) else {
            continue;
        };
        for limit in limits {
            let window_id = limit
                .get("window")
                .and_then(|window| window.get("id"))
                .and_then(|value| value.as_str())
                .unwrap_or("");
            let label = limit.get("label").and_then(|value| value.as_str()).unwrap_or("");
            let duration_ms = limit
                .get("window")
                .and_then(|window| window.get("durationMs"))
                .and_then(|value| value.as_f64());
            let category = categorize_window(window_id, label, duration_ms);
            if let Some(breached) = evaluation.window.as_deref() {
                if category != breached {
                    continue;
                }
            }
            let resets_at = limit
                .get("window")
                .and_then(|window| window.get("resetsAt"))
                .or_else(|| limit.get("resetsAt"))
                .and_then(|value| {
                    value
                        .as_i64()
                        .or_else(|| value.as_f64().map(|number| number as i64))
                })
                .map(|value| if value < 1_000_000_000_000 { value * 1000 } else { value });
            if let Some(instant) = resets_at.filter(|instant| *instant > now_ms) {
                earliest = Some(earliest.map_or(instant, |current| current.min(instant)));
            }
        }
    }
    earliest.unwrap_or(retry_at)
}

fn starts_with_ignore_ascii_case(s: &str, prefix: &str) -> bool {
    s.len() >= prefix.len() && s.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

/// Ritorna la famiglia di modello secondo Contract C2 (anthropic, google, openai).
pub fn model_family_for(model_id: &str) -> Option<&'static str> {
    let s = model_id.trim();
    let clean = if let Some((before, _)) = s.split_once(':') {
        before.trim()
    } else {
        s
    };
    if starts_with_ignore_ascii_case(clean, "openai/") {
        return Some("openai");
    }
    let leaf = if let Some((_, after)) = clean.split_once('/') {
        after.trim()
    } else {
        clean
    };
    if starts_with_ignore_ascii_case(leaf, "claude-") {
        Some("anthropic")
    } else if starts_with_ignore_ascii_case(leaf, "gemini-")
        || starts_with_ignore_ascii_case(leaf, "gemma-")
    {
        Some("google")
    } else if starts_with_ignore_ascii_case(leaf, "gpt-") {
        Some("openai")
    } else {
        None
    }
}

/// Normalizza alias canonici documentati per il confronto dei provider (senza allocazioni).
pub fn canonical_provider(p: &str) -> &str {
    let s = p.trim();
    if s.eq_ignore_ascii_case("github-copilot") || s.eq_ignore_ascii_case("copilot") {
        "copilot"
    } else if s.eq_ignore_ascii_case("command-code") || s.eq_ignore_ascii_case("commandcode") {
        "commandcode"
    } else if s.eq_ignore_ascii_case("claude") {
        "anthropic"
    } else if s.eq_ignore_ascii_case("codex") {
        "openai-codex"
    } else if s.eq_ignore_ascii_case("gemini") || s.eq_ignore_ascii_case("google-antigravity") {
        "google"
    } else {
        s
    }
}

/// Confronta i provider preservando il provider reale e gli alias canonici documentati,
/// senza fondere provider non intercambiabili (es. google-gemini-cli vs google-antigravity vs google).
pub fn providers_match(p1: &str, p2: &str) -> bool {
    let c1 = canonical_provider(p1);
    let c2 = canonical_provider(p2);
    c1.eq_ignore_ascii_case(c2)
}

/// Classifica la finestra temporale di un limite in "short", "weekly" o "other".
pub fn categorize_window(window_id: &str, label: &str, duration_ms: Option<f64>) -> &'static str {
    if let Some(ms) = duration_ms {
        if ms > 0.0 {
            if ms <= 24.0 * 3600.0 * 1000.0 {
                return "short";
            } else if ms <= 7.0 * 24.0 * 3600.0 * 1000.0 {
                return "weekly";
            } else {
                return "other";
            }
        }
    }
    let id_l = window_id.to_lowercase();
    let lbl_l = label.to_lowercase();
    if id_l.contains("short")
        || id_l.contains("5h")
        || id_l.contains("day")
        || id_l.contains("daily")
        || lbl_l.contains("day")
        || lbl_l.contains("session")
    {
        "short"
    } else if id_l.contains("week") || id_l.contains("7d") || lbl_l.contains("week") {
        "weekly"
    } else {
        "other"
    }
}

/// Alias di tipo per semplificare la firma della cache dei ruoli modello.
type ModelRolesCache = LazyLock<Mutex<Option<(Instant, HashMap<String, String>)>>>;

/// Legge la configurazione dei ruoli modello da ~/.omp/agent/config.yml (con cache 10s).
static MODEL_ROLES_CACHE: ModelRolesCache = LazyLock::new(|| Mutex::new(None));

pub fn read_model_roles_cached() -> HashMap<String, String> {
    if let Ok(lock) = MODEL_ROLES_CACHE.lock() {
        if let Some((at, ref roles)) = *lock {
            if at.elapsed() < Duration::from_secs(10) {
                return roles.clone();
            }
        }
    }

    let mut roles = HashMap::new();
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    if !home.is_empty() {
        let config_path = std::path::Path::new(&home)
            .join(".omp")
            .join("agent")
            .join("config.yml");
        if let Ok(content) = std::fs::read_to_string(config_path) {
            if let Ok(yaml) = serde_yaml::from_str::<serde_yaml::Value>(&content) {
                if let Some(mapping) = yaml.get("modelRoles").and_then(|v| v.as_mapping()) {
                    for (k, v) in mapping {
                        if let (Some(ks), Some(vs)) = (k.as_str(), v.as_str()) {
                            roles.insert(ks.to_string(), vs.to_string());
                        }
                    }
                }
            }
        }
    }

    if let Ok(mut lock) = MODEL_ROLES_CACHE.lock() {
        *lock = Some((Instant::now(), roles.clone()));
    }
    roles
}

/// Vero per i ruoli che Studio scrive per i modelli gratuiti, con o senza `@`.
fn is_free_role(model_or_role: &str) -> bool {
    let trimmed = model_or_role.trim();
    crate::free_models::is_free_role_selector(&format!("@{}", trimmed.trim_start_matches('@')))
}

/// Risolve il selettore modello effettivo a partire da ruolo o selettore esplicito.
pub fn resolve_model_selector(model_or_role: &str, roles: &HashMap<String, String>) -> String {
    let trimmed = model_or_role.trim();
    if trimmed.is_empty() {
        return roles
            .get("smol")
            .or_else(|| roles.get("default"))
            .cloned()
            .unwrap_or_default();
    }
    if let Some(target) = roles.get(trimmed) {
        return target.clone();
    }
    trimmed.to_string()
}

/// Informazioni estratte per un singolo limite di un account.
#[derive(Debug, Clone)]
struct ParsedLimit {
    window_cat: &'static str,
    remaining_pct: f64,
    remaining_amount: Option<f64>,
    limit_amount: Option<f64>,
}

/// Dati estratti per un singolo account attivo.
#[derive(Debug)]
struct AccountData {
    account_id: String,
    limits: Vec<ParsedLimit>,
    is_runnable: bool,
}

/// Valuta il cancello di quota con i report di utilizzo forniti (AUT-029/030/031/032/076/077).
///
/// Semantica esatta:
/// - Aggregazione multi-account pesata se sono presenti limiti fisici comparabili,
///   altrimenti media aritmetica fra account equivalenti dichiarati (es. 24% + 90% = 57%).
/// - Nessun minimo globale cross-account se la capacità aggregata supera la riserva.
/// - Nessun "account virtuale" cross-expired: deve esistere almeno un account reale
///   con nessuna finestra critica esaurita.
/// - Modelli locali (ollama, lmstudio, local) o pay-as-you-go senza limiti non vengono bloccati.
/// - Modelli ad abbonamento con report assenti/ignoti falliscono fail-closed (unknown non assume 100%).
/// - Deduplica degli shared pool (stesso sharedGroup all'interno dell'account).
/// - Account disabilitati o non autorizzati vengono scartati prima del calcolo.
pub fn evaluate_with_usage(
    model_or_role: &str,
    policy: &AutomationQuotaPolicy,
    usage_reports: &[Value],
) -> QuotaEvaluation {
    // FREE-021: i ruoli scritti da Studio per i modelli gratuiti non hanno quote
    // da valutare (e il loro valore e' una lista, non un selettore). Il ripiego
    // su `tiny` e' gia' nella catena, non e' un consumo da bloccare qui.
    if is_free_role(model_or_role) {
        return QuotaEvaluation {
            allowed: true,
            provider: None,
            remaining_pct: Some(100.0),
            window: None,
            reason: None,
            usable_account_id: None,
        };
    }
    let roles = read_model_roles_cached();
    let resolved = resolve_model_selector(model_or_role, &roles);
    let resolved_clean = resolved.split(':').next().unwrap_or(&resolved).trim();

    if resolved_clean.is_empty() {
        return QuotaEvaluation {
            allowed: true,
            provider: None,
            remaining_pct: Some(100.0),
            window: None,
            reason: None,
            usable_account_id: None,
        };
    }

    let (provider, model_id) = if let Some((p, m)) = resolved_clean.split_once('/') {
        (p.trim().to_string(), m.trim().to_string())
    } else {
        (resolved_clean.to_string(), resolved_clean.to_string())
    };

    // Provider locali noti: nessun blocco di quota
    let p_canonical = canonical_provider(&provider);
    if p_canonical.eq_ignore_ascii_case("ollama")
        || p_canonical.eq_ignore_ascii_case("local")
        || p_canonical.eq_ignore_ascii_case("lmstudio")
        || p_canonical.eq_ignore_ascii_case("llamacpp")
        || p_canonical.eq_ignore_ascii_case("vllm")
        || p_canonical.eq_ignore_ascii_case("apple")
    {
        return QuotaEvaluation {
            allowed: true,
            provider: Some(provider),
            remaining_pct: Some(100.0),
            window: None,
            reason: None,
            usable_account_id: None,
        };
    }

    // Ricerca report corrispondenti al provider reale o alias canonico
    let matching_reports: Vec<&Value> = usage_reports
        .iter()
        .filter(|r| {
            r.get("provider")
                .and_then(|p| p.as_str())
                .map(|p| providers_match(p, &provider))
                .unwrap_or(false)
        })
        .collect();

    let family = model_family_for(&model_id);

    // Se non troviamo alcun report per un provider commerciale ad abbonamento:
    // AUT-032 / ACC-15: fail-closed, dati mancanti non diventano 100% disponibile.
    if matching_reports.is_empty() {
        let is_known_subscription = family.is_some()
            || p_canonical.eq_ignore_ascii_case("anthropic")
            || p_canonical.eq_ignore_ascii_case("openai")
            || p_canonical.eq_ignore_ascii_case("openai-codex")
            || p_canonical.eq_ignore_ascii_case("google")
            || p_canonical.eq_ignore_ascii_case("antigravity-cli")
            || p_canonical.eq_ignore_ascii_case("google-gemini-cli")
            || p_canonical.eq_ignore_ascii_case("copilot")
            || p_canonical.eq_ignore_ascii_case("factory-droid");
        if is_known_subscription {
            return QuotaEvaluation {
                allowed: false,
                provider: Some(provider),
                remaining_pct: None,
                window: None,
                reason: Some("unknown".to_string()),
                usable_account_id: None,
            };
        } else {
            // Provider pay-as-you-go o custom non vincolato da quote
            return QuotaEvaluation {
                allowed: true,
                provider: Some(provider),
                remaining_pct: Some(100.0),
                window: None,
                reason: None,
                usable_account_id: None,
            };
        }
    }

    // Alcuni provider pubblicano report senza limiti: non c'e' una quota da
    // rispettare, come per il pay-as-you-go (stessa regola di
    // `backgroundJobsHelpers.ts`).
    let has_any_limits = matching_reports.iter().any(|report| {
        report
            .get("limits")
            .and_then(|limits| limits.as_array())
            .is_some_and(|limits| !limits.is_empty())
    });
    if !has_any_limits {
        return QuotaEvaluation {
            allowed: true,
            provider: Some(provider),
            remaining_pct: Some(100.0),
            window: None,
            reason: None,
            usable_account_id: None,
        };
    }

    // Filtra account abilitati / attivi
    let mut accounts: Vec<AccountData> = Vec::new();

    for (idx, report) in matching_reports.iter().enumerate() {
        if let Some(meta) = report.get("metadata") {
            if meta.get("allowed").and_then(|v| v.as_bool()) == Some(false) {
                continue;
            }
            if meta.get("disabled").and_then(|v| v.as_bool()) == Some(true) {
                continue;
            }
            if let Some(status) = meta.get("status").and_then(|v| v.as_str()) {
                if status.eq_ignore_ascii_case("disabled")
                    || status.eq_ignore_ascii_case("inactive")
                {
                    continue;
                }
            }
        }

        let account_id = report
            .get("metadata")
            .and_then(|m| {
                m.get("accountId")
                    .or_else(|| m.get("email"))
                    .or_else(|| m.get("orgId"))
            })
            .and_then(|v| v.as_str())
            .unwrap_or(&format!("account-{}", idx))
            .to_string();

        let limits_val = match report.get("limits").and_then(|l| l.as_array()) {
            Some(arr) if !arr.is_empty() => arr,
            _ => continue,
        };

        let mut seen_shared_groups = HashSet::new();
        let mut account_limits = Vec::new();
        let mut has_exhausted_window = false;

        for l in limits_val {
            // Deduplica shared pool
            if let Some(shared_group) = l
                .get("scope")
                .and_then(|s| s.get("sharedGroup"))
                .and_then(|g| g.as_str())
            {
                if !seen_shared_groups.insert(shared_group.to_string()) {
                    continue;
                }
            }

            // Filtro famiglia se limit la specifica
            if let Some(fam) = family {
                let limit_id = l.get("id").and_then(|i| i.as_str()).unwrap_or("");
                let label = l.get("label").and_then(|lbl| lbl.as_str()).unwrap_or("");
                let parts: Vec<&str> = limit_id.split(':').collect();
                let limit_fam = if parts.len() >= 2 {
                    let seg = parts[1].to_lowercase();
                    if seg == "anthropic" || seg == "claude" {
                        Some("anthropic")
                    } else if seg == "google" || seg == "gemini" || seg == "gemma" {
                        Some("google")
                    } else if seg == "openai" || seg == "gpt" {
                        Some("openai")
                    } else {
                        None
                    }
                } else {
                    None
                };
                if let Some(lf) = limit_fam {
                    if lf != fam {
                        continue;
                    }
                } else if !limit_id.is_empty() {
                    let lbl_lower = label.to_lowercase();
                    if fam == "anthropic"
                        && (lbl_lower.contains("gemini") || lbl_lower.contains("openai"))
                    {
                        continue;
                    }
                    if fam == "google"
                        && (lbl_lower.contains("anthropic") || lbl_lower.contains("openai"))
                    {
                        continue;
                    }
                    if fam == "openai"
                        && (lbl_lower.contains("anthropic") || lbl_lower.contains("gemini"))
                    {
                        continue;
                    }
                }
            }

            let window_id = l
                .get("window")
                .and_then(|w| w.get("id"))
                .and_then(|i| i.as_str())
                .unwrap_or("")
                .to_string();
            let label = l
                .get("label")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let duration_ms = l
                .get("window")
                .and_then(|w| w.get("durationMs"))
                .and_then(|d| d.as_f64());
            let window_cat = categorize_window(&window_id, &label, duration_ms);

            let amount = l.get("amount");
            let remaining_frac = amount
                .and_then(|a| a.get("remainingFraction").and_then(|f| f.as_f64()))
                .or_else(|| {
                    amount.and_then(|a| {
                        a.get("usedFraction")
                            .and_then(|f| f.as_f64())
                            .map(|u| 1.0 - u)
                    })
                })
                .unwrap_or(1.0);
            let remaining_pct = (remaining_frac.clamp(0.0, 1.0) * 100.0).round();

            let rem_amt = amount.and_then(|a| a.get("remaining").and_then(|v| v.as_f64()));
            let lim_amt = amount.and_then(|a| a.get("limit").and_then(|v| v.as_f64()));

            let status = l.get("status").and_then(|s| s.as_str()).unwrap_or("");
            let is_exhausted = status.eq_ignore_ascii_case("exhausted") || remaining_pct <= 0.0;
            if is_exhausted {
                has_exhausted_window = true;
            }

            account_limits.push(ParsedLimit {
                window_cat,
                remaining_pct,
                remaining_amount: rem_amt,
                limit_amount: lim_amt,
            });
        }

        if !account_limits.is_empty() {
            accounts.push(AccountData {
                account_id,
                limits: account_limits,
                is_runnable: !has_exhausted_window,
            });
        }
    }

    if accounts.is_empty() {
        return QuotaEvaluation {
            allowed: false,
            provider: Some(provider),
            remaining_pct: None,
            window: None,
            reason: Some("noActiveAccount".to_string()),
            usable_account_id: None,
        };
    }

    // AUT-076 / ACC-14: Protezione contro "account virtuale" cross-expired.
    // Se Account A ha short esaurita e Account B ha weekly esaurita, nessuno dei due
    // account reali e' in grado di completare l'operazione. Deve esistere almeno un
    // account runnable reale.
    let usable_account = accounts.iter().find(|a| a.is_runnable);
    let usable_account_id = usable_account.map(|a| a.account_id.clone());

    if usable_account.is_none() {
        return QuotaEvaluation {
            allowed: false,
            provider: Some(provider),
            remaining_pct: Some(0.0),
            window: None,
            reason: Some("noUsableAccount".to_string()),
            usable_account_id: None,
        };
    }

    // Aggregazione per finestra (short, weekly, other, ed eventuali override specifici)
    let window_categories = ["short", "weekly", "other"];
    let mut min_agg_pct = 100.0;
    let mut breached_window: Option<(&'static str, f64)> = None;

    for cat in window_categories {
        let mut account_pcts: Vec<f64> = Vec::new();
        let mut sum_physical_rem = 0.0;
        let mut sum_physical_lim = 0.0;
        let mut all_have_physical = true;
        let mut count_reporting = 0;

        for acc in &accounts {
            if let Some(lim) = acc.limits.iter().find(|l| l.window_cat == cat) {
                count_reporting += 1;
                account_pcts.push(lim.remaining_pct);
                if let (Some(r), Some(l)) = (lim.remaining_amount, lim.limit_amount) {
                    if l > 0.0 {
                        sum_physical_rem += r;
                        sum_physical_lim += l;
                    } else {
                        all_have_physical = false;
                    }
                } else {
                    all_have_physical = false;
                }
            }
        }

        if count_reporting == 0 {
            continue;
        }

        // Calcolo capacità normalizzata/aggregata:
        // Se capacità fisiche confrontabili sono disponibili per tutti gli account:
        // usa peso fisico (sum(remaining) / sum(limit)) * 100.
        // Altrimenti considera gli account equivalenti dichiarati:
        // media aritmetica delle percentuali (es. 24% e 90% = 57%).
        let agg_pct = if all_have_physical && sum_physical_lim > 0.0 {
            ((sum_physical_rem / sum_physical_lim) * 100.0)
                .clamp(0.0, 100.0)
                .round()
        } else {
            let total: f64 = account_pcts.iter().sum();
            (total / (account_pcts.len() as f64))
                .clamp(0.0, 100.0)
                .round()
        };

        if agg_pct < min_agg_pct {
            min_agg_pct = agg_pct;
        }

        // Soglia per questa finestra da AutomationQuotaPolicy
        let threshold = if let Some(custom) = policy.windows.get(cat) {
            *custom
        } else {
            match cat {
                "short" => policy.short_pct,
                "weekly" => policy.weekly_pct,
                _ => policy.other_pct,
            }
        };

        if agg_pct < threshold && breached_window.is_none() {
            breached_window = Some((cat, agg_pct));
        }
    }

    if let Some((b_win, b_pct)) = breached_window {
        QuotaEvaluation {
            allowed: false,
            provider: Some(provider),
            remaining_pct: Some(b_pct),
            window: Some(b_win.to_string()),
            reason: Some("quotaFloor".to_string()),
            usable_account_id,
        }
    } else {
        QuotaEvaluation {
            allowed: true,
            provider: Some(provider),
            remaining_pct: Some(min_agg_pct),
            window: None,
            reason: None,
            usable_account_id,
        }
    }
}

/// Valuta il cancello di quota per il modello/ruolo specificato usando la cache
/// interna dei report.
///
/// Non esegue processi: la cache si riempie in background (`request_usage_refresh`)
/// perche' questa funzione gira sul thread di tick dello scheduler e un
/// `omp usage` appeso congelerebbe calendario, scadenze e ammissioni (S9-04).
/// Senza report la valutazione resta quella documentata da AUT-032: i provider
/// in abbonamento falliscono chiusi, quelli a consumo passano.
///
/// Un rapporto scaduto ma non vecchio resta la base della valutazione: il
/// refresh parte in background e quei secondi non devono valere `unknown`
/// (AUT-078, nessun avviso ne' pausa senza dati reali).
pub fn evaluate(model_or_role: &str, policy: &AutomationQuotaPolicy) -> QuotaEvaluation {
    let reports_json = match cached_usage() {
        Some((age, val)) if age <= CACHE_TTL => val,
        Some((age, val)) if age <= CACHE_STALE_TTL => {
            request_usage_refresh();
            val
        }
        _ => {
            request_usage_refresh();
            Value::Null
        }
    };

    let reports_array = reports_json
        .get("reports")
        .and_then(|r| r.as_array())
        .cloned()
        .unwrap_or_default();

    evaluate_with_usage(model_or_role, policy, &reports_array)
}

/// Vero quando l'avviso in-run AUT-078 va mostrato. Con `reason == "unknown"`
/// mancano i dati di consumo (cache fredda o `omp usage` muto): non e' una
/// riserva attraversata e un avviso sarebbe un falso positivo.
pub fn crossed_reserve(evaluation: &QuotaEvaluation) -> bool {
    !evaluation.allowed && evaluation.reason.as_deref() != Some("unknown")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rapporto_anthropic() -> Value {
        json!({
            "reports": [{
                "provider": "anthropic",
                "limits": [{
                    "id": "anthropic:5h",
                    "label": "5h",
                    "window": { "id": "5h", "durationMs": 18_000_000.0 },
                    "amount": { "remainingFraction": 0.8 },
                    "status": "ok"
                }]
            }]
        })
    }

    #[test]
    fn i_ruoli_gratuiti_non_hanno_quote_da_valutare() {
        // Il valore scritto da Studio e' una lista di modelli, non un selettore:
        // senza il caso esplicito finirebbe in `unknown` e bloccherebbe il giro.
        for role in ["free", "@free", "free-auto", "@free-auto"] {
            let evaluation = evaluate_with_usage(role, &AutomationQuotaPolicy::default(), &[]);
            assert!(evaluation.allowed, "ruolo {role} bloccato: {:?}", evaluation);
            assert_eq!(evaluation.reason, None);
        }
    }

    #[test]
    fn cache_scaduta_conserva_il_rapporto_precedente_e_non_avvisa_senza_dati() {
        let _guard = crate::omp_ops::USAGE_CACHE_TEST_LOCK.lock();
        // Un solo test perche' la cache e' un globale: due test in parallelo si
        // sovrascriverebbero il rapporto a vicenda.
        // Nessun `omp usage` dai test: la richiesta di refresh non deve
        // generare processi ne' sovrascrivere la cache a meta' del controllo.
        USAGE_REFRESH_IN_FLIGHT.store(true, Ordering::SeqCst);
        *LAST_KNOWN_USAGE.lock().unwrap() = None;

        // Scaduta da poco: il rapporto precedente resta la base. Prima di
        // RV-X1-1 qui si valutava senza dati e un abbonamento finiva in
        // `unknown` con avviso AUT-078 a ogni scadenza.
        crate::omp_ops::set_shared_usage_for_test(
            Instant::now() - (CACHE_TTL + Duration::from_secs(30)),
            rapporto_anthropic(),
        );
        let evaluation = evaluate(
            "anthropic/claude-opus-5-5",
            &AutomationQuotaPolicy::default(),
        );
        assert!(
            evaluation.allowed,
            "atteso il passaggio con il rapporto precedente: {:?}",
            evaluation
        );
        assert_eq!(evaluation.remaining_pct, Some(80.0));
        assert!(!crossed_reserve(&evaluation), "nessun avviso con dati validi");

        // Troppo vecchia: il dato non e' piu' credibile, si torna a
        // fail-closed (AUT-032) ma senza avviso di riserva attraversata.
        crate::omp_ops::set_shared_usage_for_test(
            Instant::now() - (CACHE_STALE_TTL + Duration::from_secs(1)),
            rapporto_anthropic(),
        );
        let expired = evaluate(
            "anthropic/claude-opus-5-5",
            &AutomationQuotaPolicy::default(),
        );
        assert!(!expired.allowed);
        assert_eq!(expired.reason.as_deref(), Some("unknown"));
        assert!(!crossed_reserve(&expired), "unknown non e' riserva attraversata");

        // Dopo un'invalidazione (fine turno) il consumo precedente resta come
        // ultimo dato noto: nessuna quota "sparita" se la nuova lettura manca.
        crate::omp_ops::set_shared_usage_for_test(Instant::now(), rapporto_anthropic());
        let fresh = evaluate(
            "anthropic/claude-opus-5-5",
            &AutomationQuotaPolicy::default(),
        );
        assert!(fresh.allowed);
        crate::omp_ops::invalidate_usage_cache();
        let fallback = evaluate(
            "anthropic/claude-opus-5-5",
            &AutomationQuotaPolicy::default(),
        );
        assert!(
            fallback.allowed,
            "ultimo dato noto conservato dopo l'invalidazione: {:?}",
            fallback
        );

        // Rivalutazione al prossimo rinnovo dichiarato, altrimenti retry.
        let now = 1_700_000_000_000_i64;
        let resets_at = now + 120_000;
        let report = serde_json::json!({
            "reports": [{
                "provider": "anthropic",
                "limits": [{
                    "id": "anthropic:5h",
                    "label": "5h",
                    "window": {
                        "id": "5h",
                        "durationMs": 18_000_000.0,
                        "resetsAt": resets_at
                    },
                    "amount": { "remainingFraction": 0.0 },
                    "status": "exhausted"
                }]
            }]
        });
        crate::omp_ops::set_shared_usage_for_test(Instant::now(), report);
        let blocked = QuotaEvaluation {
            allowed: false,
            provider: Some("anthropic".to_string()),
            remaining_pct: Some(0.0),
            window: Some("short".to_string()),
            reason: Some("quotaFloor".to_string()),
            usable_account_id: None,
        };
        assert_eq!(
            next_recheck_at("anthropic/claude-opus-5-5", &blocked, now),
            resets_at
        );
        let other_provider = QuotaEvaluation {
            provider: Some("google".to_string()),
            ..blocked.clone()
        };
        assert_eq!(
            next_recheck_at("google/gemini-x", &other_provider, now),
            now + QUOTA_RECHECK_RETRY_MS
        );

        crate::omp_ops::clear_shared_usage_for_test();
        *LAST_KNOWN_USAGE.lock().unwrap() = None;
        USAGE_REFRESH_IN_FLIGHT.store(false, Ordering::SeqCst);
    }
}
