//! Composizione e ordine del pool `free` (FREE-001…003, FREE-006, FREE-011, FREE-014,
//! FREE-015).
//!
//! Il pool contiene solo modelli provati con successo, o degradati da errori
//! temporanei. L'ordine: fasce di salute, poi l'ordine scelto dall'utente, poi il
//! punteggio; fra i modelli che l'utente non ha ordinato i provider si alternano, perche' un limite al minuto
//! colpisce tutto il provider e la catena farebbe tentativi inutili in fila.

use super::catalog::{ProviderCatalog, Stability};
use super::classify::ProbeOutcome;
use super::settings::FreeModelsSettings;
use super::{Exclusion, FreeModelEntry};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

/// Oltre questa lunghezza la catena fa solo attendere: dieci tentativi falliti in fila
/// dicono gia' che i gratuiti non rispondono.
pub const MAX_POOL: usize = 10;
/// Finestra in cui un errore in uso pesa sull'ordine (FREE-015).
pub const RUNTIME_PENALTY_WINDOW_MS: i64 = 2 * 60 * 60 * 1000;
/// Errori in uso, nella finestra, che fanno scendere un modello nella fascia degradata.
const RUNTIME_DEGRADE_AFTER: usize = 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RowStatus {
    /// Nel pool e sano.
    Active { position: usize },
    /// Nel pool dopo i sani: errori temporanei recenti.
    #[serde(rename_all = "camelCase")]
    Degraded { position: usize, outcome: Option<ProbeOutcome> },
    /// Nel pool, in fondo, finche' la quota giornaliera non si azzera (FREE-014).
    #[serde(rename_all = "camelCase")]
    Quota { position: usize, until: Option<i64> },
    /// Idoneo ma oltre la lunghezza massima del pool.
    Reserve,
    /// Non ancora provato.
    Untested,
    /// Non idoneo: senza strumenti, contesto piccolo, scaduto…
    Ineligible { exclusion: Exclusion },
    /// La prova o l'uso hanno dato un esito che lo tiene fuori.
    #[serde(rename_all = "camelCase")]
    Failed { outcome: ProbeOutcome, retry_after: Option<i64> },
    /// Sparito dal catalogo del provider: periodo gratuito finito o modello ritirato.
    Removed { since: i64 },
    UserExcluded,
    /// L'utente non usa i modelli gratuiti di questo provider.
    ProviderExcluded,
    /// Il provider e' in `disabledProviders` (FREE-006).
    ProviderDisabled,
    /// Una catena dell'utente con chiave piu' specifica (`provider/*` o il selettore
    /// esatto) avrebbe la precedenza sul ruolo `free` e porterebbe fuori dal pool.
    Preempted { key: String },
    /// Escluso dal catalogo curato.
    Denied { reason: String },
    /// Provider a quota su account senza fatturazione non ancora confermato.
    NeedsFreeAccount,
    /// Piano di prova che alla fine della quota continua a fatturare la stessa
    /// chiave: non entra nel pool automatico (FREE-002).
    TrialBills,
}

impl RowStatus {
    pub fn position(&self) -> Option<usize> {
        match self {
            RowStatus::Active { position }
            | RowStatus::Degraded { position, .. }
            | RowStatus::Quota { position, .. } => Some(*position),
            _ => None,
        }
    }
}

pub struct PoolContext<'a> {
    pub settings: &'a FreeModelsSettings,
    pub catalog: &'a ProviderCatalog,
    pub disabled_providers: &'a HashSet<String>,
    /// Chiavi di `retry.fallbackChains` dell'utente che contengono `/`.
    pub user_chain_keys: &'a [String],
    pub now_ms: i64,
}

/// Selettore senza il livello di ragionamento (`provider/model:high`): le chiavi delle
/// catene e i selettori del pool si confrontano su questa forma.
pub fn base_selector(selector: &str) -> &str {
    const LEVELS: &[&str] = &[
        ":off", ":minimal", ":low", ":medium", ":high", ":xhigh", ":max", ":auto",
    ];
    LEVELS
        .iter()
        .find_map(|level| selector.strip_suffix(level))
        .unwrap_or(selector)
}

/// Chiave di catena dell'utente che, per omp, vince sul ruolo per questo modello.
pub fn preempting_key<'k>(selector: &str, keys: &'k [String]) -> Option<&'k String> {
    let selector = base_selector(selector);
    keys.iter().find(|key| {
        if let Some(prefix) = key.strip_suffix("/*") {
            selector.starts_with(&format!("{prefix}/"))
        } else {
            base_selector(key) == selector
        }
    })
}

fn recent_failures(entry: &FreeModelEntry, now_ms: i64) -> usize {
    entry
        .runtime
        .failures
        .iter()
        .filter(|at| now_ms - **at < RUNTIME_PENALTY_WINDOW_MS)
        .count()
}

enum Tier {
    Healthy,
    Degraded(Option<ProbeOutcome>),
    Quota(Option<i64>),
}

fn eligibility(entry: &FreeModelEntry, ctx: &PoolContext<'_>) -> Result<Tier, RowStatus> {
    let selector = entry.candidate.selector.as_str();
    if let Some(since) = entry.missing_since {
        return Err(RowStatus::Removed { since });
    }
    if let Some(exclusion) = &entry.exclusion {
        return Err(RowStatus::Ineligible {
            exclusion: exclusion.clone(),
        });
    }
    if let Some(denied) = ctx.catalog.denied(selector) {
        return Err(RowStatus::Denied {
            reason: denied.reason.get().to_string(),
        });
    }
    if ctx.settings.excluded_models.iter().any(|m| m == selector) {
        return Err(RowStatus::UserExcluded);
    }
    if ctx.settings.excluded_providers.contains(&entry.candidate.provider) {
        return Err(RowStatus::ProviderExcluded);
    }
    if ctx.disabled_providers.contains(&entry.candidate.provider) {
        return Err(RowStatus::ProviderDisabled);
    }
    if ctx.catalog.provider_for_omp(&entry.candidate.provider).is_some_and(|p| {
        p.stability == Stability::Trial && p.bills_after_trial()
    }) {
        return Err(RowStatus::TrialBills);
    }
    if entry.candidate.needs_free_account
        && !ctx
            .catalog
            .provider_for_omp(&entry.candidate.provider)
            .is_some_and(|p| ctx.settings.confirmed_free_accounts.contains(&p.id))
    {
        return Err(RowStatus::NeedsFreeAccount);
    }
    if let Some(key) = preempting_key(selector, ctx.user_chain_keys) {
        return Err(RowStatus::Preempted { key: key.clone() });
    }
    let Some(probe) = &entry.probe else {
        return Err(RowStatus::Untested);
    };
    match &probe.outcome {
        ProbeOutcome::Ok => {
            if recent_failures(entry, ctx.now_ms) >= RUNTIME_DEGRADE_AFTER {
                Ok(Tier::Degraded(entry.runtime.last_outcome.clone()))
            } else {
                Ok(Tier::Healthy)
            }
        }
        ProbeOutcome::RateLimited
        | ProbeOutcome::Transient
        | ProbeOutcome::TimedOut
        | ProbeOutcome::Unknown => Ok(Tier::Degraded(Some(probe.outcome.clone()))),
        ProbeOutcome::DailyQuota => Ok(Tier::Quota(probe.next_after)),
        outcome => Err(RowStatus::Failed {
            outcome: outcome.clone(),
            retry_after: probe.next_after,
        }),
    }
}

fn score(entry: &FreeModelEntry, ctx: &PoolContext<'_>) -> i64 {
    let mut score = i64::from(ctx.catalog.boost(&entry.candidate.selector)) * 10;
    if entry.candidate.context_window.unwrap_or(0) >= 128_000 {
        score += 5;
    }
    // Instradatori automatici (`openrouter/free`, `kilo-auto/free`): utili come ultima
    // risorsa, ma scelgono loro il modello e non sappiamo quale.
    if entry.candidate.model_id.ends_with("/free") || entry.candidate.model_id.starts_with("auto/") {
        score -= 8;
    }
    score -= 4 * recent_failures(entry, ctx.now_ms) as i64;
    score
}

/// Alterna i provider mantenendo l'ordine di ciascuno.
fn interleave(entries: Vec<&FreeModelEntry>) -> Vec<&FreeModelEntry> {
    let mut queues: BTreeMap<usize, Vec<&FreeModelEntry>> = BTreeMap::new();
    let mut order: HashMap<&str, usize> = HashMap::new();
    for entry in entries {
        let next = order.len();
        let slot = *order.entry(entry.candidate.provider.as_str()).or_insert(next);
        queues.entry(slot).or_default().push(entry);
    }
    let mut queues: Vec<std::collections::VecDeque<&FreeModelEntry>> =
        queues.into_values().map(Into::into).collect();
    let mut out = Vec::new();
    loop {
        let mut moved = false;
        for queue in queues.iter_mut() {
            if let Some(entry) = queue.pop_front() {
                out.push(entry);
                moved = true;
            }
        }
        if !moved {
            return out;
        }
    }
}

pub struct PoolPlan {
    /// Selettori del pool nell'ordine in cui omp li prova.
    pub pool: Vec<String>,
    /// Idonei oltre `MAX_POOL`, nell'ordine in cui entrerebbero.
    pub reserve: Vec<String>,
    pub statuses: HashMap<String, RowStatus>,
}

pub fn build<'a>(models: &'a [FreeModelEntry], ctx: &PoolContext<'_>) -> PoolPlan {
    let mut statuses = HashMap::new();
    let mut healthy = Vec::new();
    let mut degraded = Vec::new();
    let mut quota = Vec::new();
    let mut tiers: HashMap<&str, Tier> = HashMap::new();
    for entry in models {
        match eligibility(entry, ctx) {
            Ok(tier) => {
                match tier {
                    Tier::Healthy => healthy.push(entry),
                    Tier::Degraded(_) => degraded.push(entry),
                    Tier::Quota(_) => quota.push(entry),
                }
                tiers.insert(entry.candidate.selector.as_str(), tier);
            }
            Err(status) => {
                statuses.insert(entry.candidate.selector.clone(), status);
            }
        }
    }

    let manual_rank = |entry: &FreeModelEntry| {
        ctx.settings
            .order
            .iter()
            .position(|p| *p == entry.candidate.selector)
            .unwrap_or(usize::MAX)
    };
    let sort = |list: &mut [&FreeModelEntry]| {
        list.sort_by(|a, b| {
            manual_rank(a)
                .cmp(&manual_rank(b))
                .then_with(|| score(b, ctx).cmp(&score(a, ctx)))
                .then_with(|| {
                    let latency = |e: &FreeModelEntry| {
                        e.probe.as_ref().and_then(|p| p.latency_ms).unwrap_or(u64::MAX)
                    };
                    latency(a).cmp(&latency(b))
                })
                .then_with(|| a.candidate.selector.cmp(&b.candidate.selector))
        });
    };
    let arrange = |mut list: Vec<&'a FreeModelEntry>| {
        sort(&mut list);
        let (manual, rest): (Vec<_>, Vec<_>) =
            list.into_iter().partition(|e| manual_rank(e) != usize::MAX);
        manual.into_iter().chain(interleave(rest))
    };

    let ordered = arrange(healthy).chain(arrange(degraded)).chain(arrange(quota));

    let mut pool = Vec::new();
    let mut reserve = Vec::new();
    for entry in ordered {
        let selector = entry.candidate.selector.clone();
        if pool.len() >= MAX_POOL {
            statuses.insert(selector.clone(), RowStatus::Reserve);
            reserve.push(selector);
            continue;
        }
        let position = pool.len();
        let status = match tiers.remove(selector.as_str()) {
            Some(Tier::Healthy) | None => RowStatus::Active { position },
            Some(Tier::Degraded(outcome)) => RowStatus::Degraded { position, outcome },
            Some(Tier::Quota(until)) => RowStatus::Quota { position, until },
        };
        statuses.insert(selector.clone(), status);
        pool.push(selector);
    }
    PoolPlan { pool, reserve, statuses }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::free_models::sources::{FreeBasis, FreeCandidate};
    use crate::free_models::{ProbeRecord, RuntimeHealth};

    fn catalog() -> ProviderCatalog {
        serde_json::from_value(serde_json::json!({
            "version": 1,
            "generatedAt": "2026-12-13T00:00:00Z",
            "providers": [],
            "modelHints": [{"pattern": "kilo/*good*", "boost": 3}],
            "denylist": [{"pattern": "openrouter/bad:free", "reason": {"it": "rotto", "en": "broken"}}]
        }))
        .unwrap()
    }

    fn entry(selector: &str, outcome: Option<ProbeOutcome>) -> FreeModelEntry {
        let (provider, model_id) = selector.split_once('/').unwrap();
        FreeModelEntry {
            candidate: FreeCandidate {
                selector: selector.into(),
                provider: provider.into(),
                model_id: model_id.into(),
                name: model_id.into(),
                source: provider.into(),
                basis: FreeBasis::Suffix,
                context_window: Some(200_000),
                tools: Some(true),
                text_io: true,
                expires_at: None,
                trains_on_prompts: None,
                needs_free_account: false,
            },
            first_seen_at: 0,
            missing_since: None,
            exclusion: None,
            probe: outcome.map(|outcome| ProbeRecord {
                outcome,
                detail: String::new(),
                at: 0,
                next_after: Some(99),
                latency_ms: Some(1000),
            }),
            runtime: RuntimeHealth::default(),
        }
    }

    fn ctx<'a>(
        settings: &'a FreeModelsSettings,
        catalog: &'a ProviderCatalog,
        disabled: &'a HashSet<String>,
        keys: &'a [String],
    ) -> PoolContext<'a> {
        PoolContext {
            settings,
            catalog,
            disabled_providers: disabled,
            user_chain_keys: keys,
            now_ms: 10_000_000,
        }
    }

    #[test]
    fn fasce_ordine_manuale_alternanza_e_esclusioni() {
        let models = vec![
            entry("openrouter/a:free", Some(ProbeOutcome::Ok)),
            entry("openrouter/b:free", Some(ProbeOutcome::Ok)),
            entry("kilo/good:free", Some(ProbeOutcome::Ok)),
            entry("kilo/slow:free", Some(ProbeOutcome::RateLimited)),
            entry("opencode-go/q-free", Some(ProbeOutcome::DailyQuota)),
            entry("opencode-go/p-free", Some(ProbeOutcome::PrivacySetting { url: None })),
            entry("openrouter/bad:free", Some(ProbeOutcome::Ok)),
            entry("openrouter/new:free", None),
            entry("groq/x", Some(ProbeOutcome::Ok)),
            entry("zai/mine", Some(ProbeOutcome::Ok)),
            entry("nvidia/y", Some(ProbeOutcome::Ok)),
        ];
        let settings = FreeModelsSettings {
            enabled: true,
            order: vec!["openrouter/b:free".into()],
            excluded_models: vec!["zai/mine".into()],
            ..Default::default()
        };
        let catalog = catalog();
        let disabled: HashSet<String> = ["groq".to_string()].into();
        let keys = vec!["nvidia/*".to_string()];
        let plan = build(&models, &ctx(&settings, &catalog, &disabled, &keys));
        assert_eq!(
            plan.pool,
            [
                "openrouter/b:free",
                "kilo/good:free",
                "openrouter/a:free",
                "kilo/slow:free",
                "opencode-go/q-free"
            ]
        );
        assert!(matches!(plan.statuses["kilo/slow:free"], RowStatus::Degraded { position: 3, .. }));
        assert!(matches!(plan.statuses["opencode-go/q-free"], RowStatus::Quota { until: Some(99), .. }));
        assert!(matches!(plan.statuses["opencode-go/p-free"], RowStatus::Failed { .. }));
        assert!(matches!(plan.statuses["openrouter/bad:free"], RowStatus::Denied { .. }));
        assert_eq!(plan.statuses["openrouter/new:free"], RowStatus::Untested);
        assert_eq!(plan.statuses["groq/x"], RowStatus::ProviderDisabled);
        assert_eq!(plan.statuses["zai/mine"], RowStatus::UserExcluded);
        assert_eq!(
            plan.statuses["nvidia/y"],
            RowStatus::Preempted { key: "nvidia/*".into() }
        );
    }

    #[test]
    fn errori_in_uso_degradano_e_il_pool_ha_un_tetto() {
        let mut flaky = entry("kilo/a:free", Some(ProbeOutcome::Ok));
        flaky.runtime.failures = vec![9_000_000, 9_500_000];
        let mut models = vec![flaky];
        for i in 0..12 {
            models.push(entry(&format!("openrouter/m{i:02}:free"), Some(ProbeOutcome::Ok)));
        }
        let settings = FreeModelsSettings::default();
        let catalog = catalog();
        let disabled = HashSet::new();
        let plan = build(&models, &ctx(&settings, &catalog, &disabled, &[]));
        assert_eq!(plan.pool.len(), MAX_POOL);
        assert!(!plan.pool.contains(&"kilo/a:free".to_string()), "degradato dopo dieci sani");
        assert_eq!(plan.statuses["kilo/a:free"], RowStatus::Reserve);
    }

    #[test]
    fn ordine_manuale_vale_per_pool_e_riserve_e_i_nuovi_si_accodano() {
        let models: Vec<_> = (0..12)
            .map(|i| entry(&format!("openrouter/m{i:02}:free"), Some(ProbeOutcome::Ok)))
            .collect();
        // Undici scelti a mano al contrario; `m11` non c'e', come un modello nuovo.
        let settings = FreeModelsSettings {
            order: (0..11).rev().map(|i| format!("openrouter/m{i:02}:free")).collect(),
            ..Default::default()
        };
        let catalog = catalog();
        let disabled = HashSet::new();
        let plan = build(&models, &ctx(&settings, &catalog, &disabled, &[]));
        assert_eq!(plan.pool, settings.order[..MAX_POOL]);
        assert_eq!(plan.reserve, ["openrouter/m00:free", "openrouter/m11:free"]);
    }

    #[test]
    fn provider_escluso_resta_fuori_da_pool_e_riserve() {
        let mut models: Vec<_> = (0..11)
            .map(|i| entry(&format!("openrouter/m{i:02}:free"), Some(ProbeOutcome::Ok)))
            .collect();
        models.push(entry("kilo/a:free", Some(ProbeOutcome::Ok)));
        // Anche se un suo modello era in testa all'ordine manuale.
        let settings = FreeModelsSettings {
            order: vec!["openrouter/m00:free".into()],
            excluded_providers: vec!["openrouter".into()],
            ..Default::default()
        };
        let catalog = catalog();
        let disabled = HashSet::new();
        let plan = build(&models, &ctx(&settings, &catalog, &disabled, &[]));
        assert_eq!(plan.pool, ["kilo/a:free"]);
        assert!(plan.reserve.is_empty());
        assert_eq!(plan.statuses["openrouter/m00:free"], RowStatus::ProviderExcluded);
    }

    #[test]
    fn chiave_esatta_con_livello_e_jolly() {
        let keys = vec!["openrouter/x:free:high".to_string(), "kilo/stealth/*".to_string()];
        assert!(preempting_key("openrouter/x:free", &keys).is_some());
        assert!(preempting_key("kilo/stealth/a", &keys).is_some());
        assert!(preempting_key("kilo/other", &keys).is_none());
    }

    #[test]
    fn conto_senza_fatturazione_va_confermato() {
        let mut google = entry("google/gemini-flash", Some(ProbeOutcome::Ok));
        google.candidate.needs_free_account = true;
        let catalog: ProviderCatalog = serde_json::from_value(serde_json::json!({
            "version": 1,
            "generatedAt": "x",
            "providers": [{
                "id": "google-ai-studio", "label": "Google", "status": "active", "stability": "quota",
                "omp": {"builtinId": "google"},
                "requirement": {"it": "a", "en": "a"}, "details": {"it": "b", "en": "b"},
                "limits": {"it": "", "en": ""}, "privacy": {"text": {"it": "", "en": ""}},
                "region": {"it": "", "en": ""},
                "discovery": {"kind": "ompAllowlist", "ids": ["google/*flash*"], "requiresFreeAccount": true}
            }]
        }))
        .unwrap();
        let disabled = HashSet::new();
        let mut settings = FreeModelsSettings::default();
        let models = vec![google];
        let plan = build(&models, &ctx(&settings, &catalog, &disabled, &[]));
        assert_eq!(plan.statuses["google/gemini-flash"], RowStatus::NeedsFreeAccount);
        settings.confirmed_free_accounts = vec!["google-ai-studio".into()];
        let plan = build(&models, &ctx(&settings, &catalog, &disabled, &[]));
        assert_eq!(plan.pool, ["google/gemini-flash"]);
    }

    #[test]
    fn piano_di_prova_senza_dichiarazione_resta_fuori() {
        let provider = entry("prova/x", Some(ProbeOutcome::Ok));
        let catalog: ProviderCatalog = serde_json::from_value(serde_json::json!({
            "version": 1,
            "generatedAt": "x",
            "providers": [{
                "id": "prova", "label": "Prova", "status": "active", "stability": "trial",
                "omp": {"custom": {"id": "prova", "baseUrl": "https://prova.example/v1", "api": "openai-completions", "auth": "apiKey"}},
                "requirement": {"it": "a", "en": "a"}, "details": {"it": "b", "en": "b"},
                "limits": {"it": "", "en": ""}, "privacy": {"text": {"it": "", "en": ""}},
                "region": {"it": "", "en": ""},
                "discovery": {"kind": "ompAllowlist", "ids": ["prova/*"], "requiresFreeAccount": false}
            }]
        }))
        .unwrap();
        let disabled = HashSet::new();
        let settings = FreeModelsSettings::default();
        let plan = build(&[provider], &ctx(&settings, &catalog, &disabled, &[]));
        assert_eq!(
            plan.statuses["prova/x"],
            RowStatus::TrialBills,
            "un piano di prova senza billsAfterTrial vale come fatturabile"
        );
    }
}
