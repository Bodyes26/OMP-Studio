//! Registro dei modelli gratuiti per il ruolo `free` (docs/requisiti/modelli-gratuiti.md).
//!
//! Lo stato e' per macchina (FREE-013): blocchi di regione e quote dipendono da
//! questa rete e da questo account, quindi il file vive nella cartella dati di Studio.

mod classify;
mod probe;
mod sources;

use classify::ProbeOutcome;
use sources::FreeCandidate;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::Duration;
use tauri::{command, AppHandle, Manager};

const STATE_FILE_NAME: &str = "free-models.json";
pub const MIN_CONTEXT: u64 = 64_000;
/// Un modello sparito dal catalogo resta visibile una settimana come «rimosso».
const MISSING_RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const HTTP_TIMEOUT: Duration = Duration::from_secs(20);

/// Prove per aggiornamento e provider: ogni prova costa due richieste, e OpenRouter
/// senza crediti ne concede 50 al giorno.
fn probe_budget(provider: &str) -> usize {
    match provider {
        "openrouter" => 3,
        _ => 8,
    }
}

static REFRESH_LOCK: LazyLock<tokio::sync::Mutex<()>> =
    LazyLock::new(|| tokio::sync::Mutex::new(()));

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Exclusion {
    NoTools,
    NotText,
    ContextTooSmall { context: u64 },
    ContextUnknown,
    Expired { on: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeRecord {
    pub outcome: ProbeOutcome,
    pub detail: String,
    pub at: i64,
    pub next_after: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeModelEntry {
    #[serde(flatten)]
    pub candidate: FreeCandidate,
    pub first_seen_at: i64,
    pub missing_since: Option<i64>,
    pub exclusion: Option<Exclusion>,
    pub probe: Option<ProbeRecord>,
}

impl FreeModelEntry {
    fn needs_probe(&self, now_ms: i64, force: bool) -> bool {
        if self.missing_since.is_some() || self.exclusion.is_some() {
            return false;
        }
        match &self.probe {
            None => true,
            Some(record) => force || record.next_after.is_some_and(|t| t <= now_ms),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceReport {
    pub source: String,
    pub count: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeModelsState {
    pub refreshed_at: Option<i64>,
    pub sources: Vec<SourceReport>,
    pub models: Vec<FreeModelEntry>,
}

pub fn exclusion(candidate: &FreeCandidate, today: &str) -> Option<Exclusion> {
    if candidate.tools == Some(false) {
        return Some(Exclusion::NoTools);
    }
    if !candidate.text_io {
        return Some(Exclusion::NotText);
    }
    match candidate.context_window {
        None => return Some(Exclusion::ContextUnknown),
        Some(context) if context < MIN_CONTEXT => {
            return Some(Exclusion::ContextTooSmall { context })
        }
        Some(_) => {}
    }
    candidate
        .expires_at
        .as_deref()
        .filter(|date| date.get(..10).is_some_and(|day| day < today))
        .map(|date| Exclusion::Expired {
            on: date.to_string(),
        })
}

/// Unisce l'ultima scoperta allo stato precedente. Un modello assente da una fonte
/// che non ha risposto resta com'era: offline non vuol dire rimosso.
pub fn merge(
    previous: Vec<FreeModelEntry>,
    discovered: Vec<FreeCandidate>,
    failed_sources: &HashSet<String>,
    now: DateTime<Utc>,
) -> Vec<FreeModelEntry> {
    let now_ms = now.timestamp_millis();
    let today = now.format("%Y-%m-%d").to_string();
    let mut by_selector: HashMap<String, FreeModelEntry> = previous
        .into_iter()
        .map(|entry| (entry.candidate.selector.clone(), entry))
        .collect();

    let mut merged: Vec<FreeModelEntry> = discovered
        .into_iter()
        .map(|candidate| {
            let exclusion = exclusion(&candidate, &today);
            match by_selector.remove(&candidate.selector) {
                Some(previous) => FreeModelEntry {
                    candidate,
                    missing_since: None,
                    exclusion,
                    ..previous
                },
                None => FreeModelEntry {
                    candidate,
                    first_seen_at: now_ms,
                    missing_since: None,
                    exclusion,
                    probe: None,
                },
            }
        })
        .collect();

    merged.extend(by_selector.into_values().filter_map(|mut entry| {
        if failed_sources.contains(&entry.candidate.source) {
            return Some(entry);
        }
        let since = *entry.missing_since.get_or_insert(now_ms);
        (now_ms - since < MISSING_RETENTION_MS).then_some(entry)
    }));
    merged.sort_by(|a, b| a.candidate.selector.cmp(&b.candidate.selector));
    merged
}

/// Modelli da provare, raggruppati per provider: mai provati prima, poi i piu' vecchi.
pub fn probe_plan(models: &[FreeModelEntry], now_ms: i64, force: bool) -> Vec<Vec<String>> {
    let mut by_provider: HashMap<&str, Vec<&FreeModelEntry>> = HashMap::new();
    for entry in models.iter().filter(|e| e.needs_probe(now_ms, force)) {
        by_provider
            .entry(entry.candidate.provider.as_str())
            .or_default()
            .push(entry);
    }
    let mut plan: Vec<(&str, Vec<String>)> = by_provider
        .into_iter()
        .map(|(provider, mut entries)| {
            entries.sort_by_key(|e| (e.probe.as_ref().map_or(i64::MIN, |p| p.at), e.first_seen_at));
            let selectors = entries
                .into_iter()
                .take(probe_budget(provider))
                .map(|e| e.candidate.selector.clone())
                .collect();
            (provider, selectors)
        })
        .collect();
    plan.sort_by_key(|(provider, _)| *provider);
    plan.into_iter().map(|(_, selectors)| selectors).collect()
}

fn record(outcome: ProbeOutcome, detail: String, now: DateTime<Utc>) -> ProbeRecord {
    ProbeRecord {
        next_after: classify::next_probe_after(&outcome, now),
        outcome,
        detail,
        at: now.timestamp_millis(),
    }
}

/// Un provider alla volta, in sequenza: rispetta i limiti al minuto e si ferma al
/// primo esito che vale per tutto il provider (disabilitato, senza credenziali, quota).
async fn probe_provider(selectors: Vec<String>) -> Vec<(String, ProbeRecord)> {
    let mut results = Vec::with_capacity(selectors.len());
    let mut shared: Option<ProbeRecord> = None;
    for selector in selectors {
        let record = match &shared {
            Some(record) => record.clone(),
            None => {
                let (outcome, detail) = probe::probe(&selector).await;
                let record = record(outcome, detail, Utc::now());
                if classify::applies_to_provider(&record.outcome) {
                    shared = Some(record.clone());
                }
                record
            }
        };
        results.push((selector, record));
    }
    results
}

/// Registra gli esiti; quelli che valgono per tutto il provider raggiungono anche i
/// modelli rimasti fuori dal budget di questa tornata.
fn apply_records(models: &mut [FreeModelEntry], mut records: HashMap<String, ProbeRecord>) {
    let provider_wide: HashMap<String, ProbeRecord> = models
        .iter()
        .filter_map(|entry| {
            let record = records.get(&entry.candidate.selector)?;
            classify::applies_to_provider(&record.outcome)
                .then(|| (entry.candidate.provider.clone(), record.clone()))
        })
        .collect();
    for entry in models.iter_mut() {
        if let Some(record) = records.remove(&entry.candidate.selector) {
            entry.probe = Some(record);
        } else if entry.missing_since.is_none() && entry.exclusion.is_none() {
            if let Some(record) = provider_wide.get(&entry.candidate.provider) {
                entry.probe = Some(record.clone());
            }
        }
    }
}

async fn run_probes(state: &mut FreeModelsState, plan: Vec<Vec<String>>) {
    let mut set = tokio::task::JoinSet::new();
    for selectors in plan {
        set.spawn(probe_provider(selectors));
    }
    let mut records: HashMap<String, ProbeRecord> = HashMap::new();
    while let Some(joined) = set.join_next().await {
        if let Ok(results) = joined {
            records.extend(results);
        }
    }
    apply_records(&mut state.models, records);
}

async fn discover() -> (Vec<FreeCandidate>, Vec<SourceReport>) {
    let client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .user_agent(concat!("OMP-Studio/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let openrouter = async {
        sources::fetch(&client, sources::OPENROUTER_MODELS_URL)
            .await
            .and_then(|body| sources::parse_openrouter(&body))
    };
    let kilo = async {
        sources::fetch(&client, sources::KILO_MODELS_URL)
            .await
            .and_then(|body| sources::parse_kilo(&body))
    };
    let omp = async {
        let (catalog, custom) = tokio::join!(
            crate::models_ops::get_available_models_catalog(),
            crate::models_ops::get_custom_providers()
        );
        let free_only = sources::free_only_providers(&custom?);
        Ok::<_, String>(sources::from_omp_catalog(&catalog?, &free_only))
    };
    let (openrouter, kilo, omp) = tokio::join!(openrouter, kilo, omp);

    let mut candidates = Vec::new();
    let mut reports = Vec::new();
    for (source, result) in [("openrouter", openrouter), ("kilo", kilo), ("omp", omp)] {
        match result {
            Ok(found) => {
                reports.push(SourceReport {
                    source: source.to_string(),
                    count: found.len(),
                    error: None,
                });
                candidates.extend(found);
            }
            Err(error) => reports.push(SourceReport {
                source: source.to_string(),
                count: 0,
                error: Some(error),
            }),
        }
    }
    (candidates, reports)
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(STATE_FILE_NAME))
        .map_err(|error| {
            crate::tr!(
                format!("Cartella dati di Studio non disponibile: {error}"),
                format!("Studio data folder unavailable: {error}")
            )
        })
}

fn load(path: &PathBuf) -> Result<FreeModelsState, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| {
            crate::tr!(
                format!("JSON {} non valido: {error}", path.display()),
                format!("Invalid JSON in {}: {error}", path.display())
            )
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(FreeModelsState::default())
        }
        Err(error) => Err(crate::tr!(
            format!("Lettura {}: {error}", path.display()),
            format!("Reading {}: {error}", path.display())
        )),
    }
}

fn save(path: &PathBuf, state: &FreeModelsState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
    crate::fs_atomic::atomic_write(path, &bytes)
}

#[command]
pub async fn free_models_state(app: AppHandle) -> Result<FreeModelsState, String> {
    load(&state_path(&app)?)
}

/// Scopre i modelli gratuiti e prova quelli nuovi o da riprovare. Con `force`
/// riprova ogni modello idoneo, entro il budget di ogni provider.
#[command]
pub async fn free_models_refresh(
    app: AppHandle,
    force: Option<bool>,
) -> Result<FreeModelsState, String> {
    let _guard = REFRESH_LOCK.lock().await;
    let path = state_path(&app)?;
    let previous = load(&path)?;

    let (candidates, sources) = discover().await;
    let failed: HashSet<String> = sources
        .iter()
        .filter(|report| report.error.is_some())
        .map(|report| report.source.clone())
        .collect();
    let now = Utc::now();
    let mut state = FreeModelsState {
        refreshed_at: Some(now.timestamp_millis()),
        sources,
        models: merge(previous.models, candidates, &failed, now),
    };
    let plan = probe_plan(
        &state.models,
        now.timestamp_millis(),
        force.unwrap_or(false),
    );
    run_probes(&mut state, plan).await;
    save(&path, &state)?;
    Ok(state)
}

#[command]
pub async fn free_models_probe(
    app: AppHandle,
    selector: String,
) -> Result<FreeModelsState, String> {
    let _guard = REFRESH_LOCK.lock().await;
    let path = state_path(&app)?;
    let mut state = load(&path)?;
    let entry = state
        .models
        .iter_mut()
        .find(|entry| entry.candidate.selector == selector)
        .ok_or_else(|| {
            crate::tr!(
                format!("{selector} non e' nel registro dei modelli gratuiti"),
                format!("{selector} is not in the free model registry")
            )
        })?;
    let (outcome, detail) = probe::probe(&selector).await;
    entry.probe = Some(record(outcome, detail, Utc::now()));
    save(&path, &state)?;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use sources::FreeBasis;

    fn candidate(selector: &str, source: &str) -> FreeCandidate {
        let (provider, model_id) = selector.split_once('/').unwrap();
        FreeCandidate {
            selector: selector.to_string(),
            provider: provider.to_string(),
            model_id: model_id.to_string(),
            name: model_id.to_string(),
            source: source.to_string(),
            basis: FreeBasis::Suffix,
            context_window: Some(200_000),
            tools: Some(true),
            text_io: true,
            expires_at: None,
            trains_on_prompts: None,
        }
    }

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 13, 21, 0, 0).unwrap()
    }

    fn in_pool(entry: &FreeModelEntry) -> bool {
        entry.missing_since.is_none()
            && entry.exclusion.is_none()
            && entry
                .probe
                .as_ref()
                .is_some_and(|p| p.outcome == ProbeOutcome::Ok)
    }

    #[test]
    fn idoneita_contesto_strumenti_e_scadenza() {
        let today = "2026-12-13";
        let mut c = candidate("openrouter/a:free", "openrouter");
        assert_eq!(exclusion(&c, today), None);
        c.context_window = Some(32_768);
        assert_eq!(
            exclusion(&c, today),
            Some(Exclusion::ContextTooSmall { context: 32_768 })
        );
        c.context_window = None;
        assert_eq!(exclusion(&c, today), Some(Exclusion::ContextUnknown));
        c.context_window = Some(200_000);
        c.expires_at = Some("2026-12-12".into());
        assert!(matches!(
            exclusion(&c, today),
            Some(Exclusion::Expired { .. })
        ));
        c.expires_at = Some("2026-12-13".into());
        assert_eq!(exclusion(&c, today), None);
        c.tools = Some(false);
        assert_eq!(exclusion(&c, today), Some(Exclusion::NoTools));
    }

    #[test]
    fn merge_conserva_le_prove_e_non_rimuove_se_la_fonte_e_offline() {
        let probed = FreeModelEntry {
            candidate: candidate("openrouter/a:free", "openrouter"),
            first_seen_at: 1,
            missing_since: None,
            exclusion: None,
            probe: Some(record(ProbeOutcome::Ok, String::new(), now())),
        };
        let kilo_only = FreeModelEntry {
            candidate: candidate("kilo/b:free", "kilo"),
            ..probed.clone()
        };
        let previous = vec![probed.clone(), kilo_only.clone()];

        let failed: HashSet<String> = ["kilo".to_string()].into();
        let merged = merge(
            previous.clone(),
            vec![candidate("openrouter/a:free", "openrouter")],
            &failed,
            now(),
        );
        assert_eq!(merged.len(), 2);
        assert!(in_pool(&merged[0]), "kilo offline: il modello resta");
        assert_eq!(merged[1].first_seen_at, 1);
        assert!(in_pool(&merged[1]), "la prova precedente resta valida");

        let merged = merge(previous, vec![], &HashSet::new(), now());
        assert!(merged
            .iter()
            .all(|e| e.missing_since == Some(now().timestamp_millis())));
        assert!(merged.iter().all(|e| !in_pool(e)));

        let later = now() + chrono::Duration::days(8);
        assert!(merge(merged, vec![], &HashSet::new(), later).is_empty());
    }

    #[test]
    fn piano_di_prova_rispetta_il_budget_di_openrouter() {
        let models: Vec<FreeModelEntry> = (0..5)
            .map(|i| FreeModelEntry {
                candidate: candidate(&format!("openrouter/m{i}:free"), "openrouter"),
                first_seen_at: i,
                missing_since: None,
                exclusion: None,
                probe: None,
            })
            .chain(std::iter::once(FreeModelEntry {
                candidate: candidate("opencode-go/x-free", "omp"),
                first_seen_at: 0,
                missing_since: None,
                exclusion: None,
                probe: Some(record(ProbeOutcome::Ok, String::new(), now())),
            }))
            .collect();
        let plan = probe_plan(&models, now().timestamp_millis(), false);
        assert_eq!(
            plan,
            vec![vec![
                "openrouter/m0:free".to_string(),
                "openrouter/m1:free".to_string(),
                "openrouter/m2:free".to_string()
            ]]
        );
        let forced = probe_plan(&models, now().timestamp_millis(), true);
        assert_eq!(
            forced.len(),
            2,
            "con force si riprova anche il modello gia' sano"
        );
    }

    #[test]
    fn esito_di_provider_raggiunge_i_modelli_fuori_budget() {
        let entry = |selector: &str, probe: Option<ProbeRecord>| FreeModelEntry {
            candidate: candidate(selector, "openrouter"),
            first_seen_at: 0,
            missing_since: None,
            exclusion: None,
            probe,
        };
        let ok = record(ProbeOutcome::Ok, String::new(), now());
        let mut models = vec![
            entry("openrouter/a:free", None),
            entry("openrouter/b:free", Some(ok.clone())),
            FreeModelEntry {
                exclusion: Some(Exclusion::NoTools),
                ..entry("openrouter/c:free", None)
            },
            entry("opencode-go/d-free", Some(ok.clone())),
        ];
        let disabled = record(ProbeOutcome::ProviderDisabled, "off".into(), now());
        apply_records(
            &mut models,
            [("openrouter/a:free".to_string(), disabled.clone())].into(),
        );
        assert_eq!(models[0].probe.as_ref(), Some(&disabled));
        assert_eq!(
            models[1].probe.as_ref(),
            Some(&disabled),
            "fuori budget, stesso provider"
        );
        assert_eq!(models[2].probe, None, "escluso: nessuna prova da mostrare");
        assert_eq!(models[3].probe.as_ref(), Some(&ok), "altro provider");

        let rate = record(ProbeOutcome::RateLimited, String::new(), now());
        apply_records(
            &mut models,
            [("opencode-go/d-free".to_string(), rate.clone())].into(),
        );
        assert_eq!(
            models[1].probe.as_ref(),
            Some(&disabled),
            "un limite al minuto resta del modello"
        );
    }

    #[test]
    fn stato_serializzato_si_rilegge_uguale() {
        let state = FreeModelsState {
            refreshed_at: Some(5),
            sources: vec![SourceReport {
                source: "kilo".into(),
                count: 1,
                error: None,
            }],
            models: vec![FreeModelEntry {
                candidate: candidate("kilo/b:free", "kilo"),
                first_seen_at: 1,
                missing_since: None,
                exclusion: Some(Exclusion::ContextTooSmall { context: 8 }),
                probe: Some(record(
                    ProbeOutcome::PrivacySetting {
                        url: Some("https://x".into()),
                    },
                    "d".into(),
                    now(),
                )),
            }],
        };
        let json = serde_json::to_vec(&state).unwrap();
        assert_eq!(
            serde_json::from_slice::<FreeModelsState>(&json).unwrap(),
            state
        );
    }
}
