//! Modelli gratuiti come ruolo `free` gestito da Studio
//! (docs/requisiti/modelli-gratuiti.md).
//!
//! Tre stati separati: il registro dei modelli e della loro salute, per macchina
//! (FREE-013); le scelte dell'utente (`settings`); il catalogo dei provider
//! (`catalog`). Il pool che ne deriva va in `config.yml` di omp (`writer`), che omp
//! ricarica a caldo. Niente proxy: omp parla direttamente con i provider.

mod catalog;
mod classify;
mod observe;
mod pool;
mod probe;
mod providers;
pub mod settings;
mod sources;
mod writer;

pub use observe::observe_frame;
pub(crate) use observe::observes_kind;

use catalog::{CatalogProvider, ProviderCatalog};
use classify::ProbeOutcome;
use pool::RowStatus;
use settings::FreeModelsSettings;
use sources::FreeCandidate;
use writer::{ConflictItem, WriteResult, WrittenConfig};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, OnceLock};
use std::time::{Duration, Instant};
use tauri::{command, AppHandle, Emitter, Manager};

const STATE_FILE_NAME: &str = "free-models.json";
const OVERLAY_DIR_NAME: &str = "free-models";
const EXCLUDED_OVERLAY: &str = "excluded-project.yml";
const FREE_AUTO_OVERLAY: &str = "free-auto.yml";
/// Stessa sovrapposizione senza `tiny` in coda: automazioni che vietano il
/// pay-as-you-go (FREE-021, AUT-026).
const FREE_AUTO_ONLY_OVERLAY: &str = "free-auto-only.yml";
pub const MIN_CONTEXT: u64 = 64_000;
/// Un modello sparito dal catalogo resta visibile una settimana come «rimosso».
const MISSING_RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const HTTP_TIMEOUT: Duration = Duration::from_secs(20);
/// Scoperta completa ogni 6 ore (FREE-010); in mezzo si riprovano solo i modelli in
/// scadenza di prova (quote azzerate, errori temporanei).
const DISCOVERY_INTERVAL_MS: i64 = 6 * 60 * 60 * 1000;
const SCHEDULER_FIRST_DELAY: Duration = Duration::from_secs(45);
const SCHEDULER_TICK: Duration = Duration::from_secs(10 * 60);
/// Lo stesso errore dello stesso modello arriva piu' volte (avanzamento del
/// subagente, fine del tentativo): conta una volta sola.
const FAILURE_DEDUP_MS: i64 = 60 * 1000;
const RUNTIME_FAILURES_KEPT: usize = 20;
pub const CHANGED_EVENT: &str = "free-models://changed";

/// Prove per aggiornamento e provider: ogni prova costa due richieste, e OpenRouter
/// senza crediti ne concede 50 al giorno.
fn probe_budget(provider: &str) -> usize {
    match provider {
        "openrouter" => 3,
        _ => 8,
    }
}

/// Una scoperta o una serie di prove alla volta.
static CYCLE_LOCK: LazyLock<tokio::sync::Mutex<()>> =
    LazyLock::new(|| tokio::sync::Mutex::new(()));
/// Lettura-modifica-scrittura del file di stato: mai tenuto durante rete o prove.
static STATE_LOCK: LazyLock<tokio::sync::Mutex<()>> =
    LazyLock::new(|| tokio::sync::Mutex::new(()));
static REFRESHING: AtomicBool = AtomicBool::new(false);
static APP: OnceLock<AppHandle> = OnceLock::new();
static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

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
    #[serde(default)]
    pub latency_ms: Option<u64>,
}

/// Errori visti durante il lavoro (FREE-015): pesano sull'ordine per due ore.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeHealth {
    #[serde(default)]
    pub failures: Vec<i64>,
    #[serde(default)]
    pub last_outcome: Option<ProbeOutcome>,
    #[serde(default)]
    pub last_error: Option<String>,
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
    #[serde(default)]
    pub runtime: RuntimeHealth,
}

impl FreeModelEntry {
    /// Scadenza della riprova automatica del ciclo periodico: usa il ritardo
    /// calcolato per l'esito (24 ore anche per gli esiti locali, per non
    /// interrogare omp a ogni tick).
    fn needs_probe(&self, now_ms: i64, force: bool) -> bool {
        if self.missing_since.is_some() || self.exclusion.is_some() {
            return false;
        }
        match &self.probe {
            None => true,
            Some(record) => force || record.next_after.is_some_and(|t| t <= now_ms),
        }
    }

    /// Un aggiornamento esplicito o quello dopo il login devono riprovare subito
    /// gli esiti che dipendono da credenziali o da un'impostazione dell'utente,
    /// anche se il ritardo di 24 ore non e' scaduto.
    fn due_now(&self, now_ms: i64, force: bool) -> bool {
        if self.missing_since.is_some() || self.exclusion.is_some() {
            return false;
        }
        match &self.probe {
            None => true,
            Some(record) => {
                force
                    || record.next_after.is_some_and(|t| t <= now_ms)
                    || matches!(
                        &record.outcome,
                        ProbeOutcome::Unconfigured | ProbeOutcome::PrivacySetting { .. }
                    )
            }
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
    /// Ultima scrittura di Studio in `config.yml`; `None` = Studio non gestisce nulla.
    #[serde(default)]
    pub written: Option<WrittenConfig>,
    /// Pool scritto, nell'ordine.
    #[serde(default)]
    pub pool: Vec<String>,
    /// Chiavi cambiate a mano che bloccano la scrittura (FREE-004).
    #[serde(default)]
    pub conflict: Option<Vec<ConflictItem>>,
    #[serde(default)]
    pub catalog_error: Option<String>,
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

    let mut seen = HashSet::new();
    let mut merged: Vec<FreeModelEntry> = discovered
        .into_iter()
        .filter(|candidate| seen.insert(candidate.selector.clone()))
        .map(|candidate| {
            let exclusion = exclusion(&candidate, &today);
            match by_selector.remove(&candidate.selector) {
                Some(previous) => {
                    // Il prezzo o le capacita' sono cambiati: la prova vecchia non vale.
                    let changed = previous.candidate.basis != candidate.basis
                        || previous.candidate.tools != candidate.tools;
                    FreeModelEntry {
                        probe: if changed { None } else { previous.probe },
                        candidate,
                        missing_since: None,
                        exclusion,
                        ..previous
                    }
                }
                None => FreeModelEntry {
                    candidate,
                    first_seen_at: now_ms,
                    missing_since: None,
                    exclusion,
                    probe: None,
                    runtime: RuntimeHealth::default(),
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
    for entry in models.iter().filter(|e| e.due_now(now_ms, force)) {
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

fn record(outcome: ProbeOutcome, detail: String, now: DateTime<Utc>, latency_ms: Option<u64>) -> ProbeRecord {
    ProbeRecord {
        next_after: classify::next_probe_after(&outcome, now),
        outcome,
        detail,
        at: now.timestamp_millis(),
        latency_ms,
    }
}

async fn probe_one(selector: &str) -> ProbeRecord {
    let started = Instant::now();
    let (outcome, detail) = probe::probe(selector).await;
    let latency = (outcome == ProbeOutcome::Ok).then(|| started.elapsed().as_millis() as u64);
    record(outcome, detail, Utc::now(), latency)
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
                let record = probe_one(&selector).await;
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

/// Azzera gli esiti legati a credenziali o privacy del provider: dopo un login o
/// il collegamento di una chiave l'aggiornamento normale deve riprovarli.
fn clear_provider_probes(
    models: &mut [FreeModelEntry],
    provider: &str,
    matches: impl Fn(&ProbeOutcome) -> bool,
) {
    for entry in models.iter_mut().filter(|e| e.candidate.provider == provider) {
        if entry.probe.as_ref().is_some_and(|probe| matches(&probe.outcome)) {
            entry.probe = None;
        }
    }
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
            if record.outcome == ProbeOutcome::Ok {
                entry.runtime = RuntimeHealth::default();
            }
            entry.probe = Some(record);
        } else if entry.missing_since.is_none() && entry.exclusion.is_none() {
            if let Some(record) = provider_wide.get(&entry.candidate.provider) {
                entry.probe = Some(record.clone());
            }
        }
    }
}

async fn run_probes(plan: Vec<Vec<String>>) -> HashMap<String, ProbeRecord> {
    let mut set = tokio::task::JoinSet::new();
    for selectors in plan {
        set.spawn(probe_provider(selectors));
    }
    let mut records = HashMap::new();
    while let Some(joined) = set.join_next().await {
        if let Ok(results) = joined {
            records.extend(results);
        }
    }
    records
}

fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .user_agent(concat!("OMP-Studio/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

// -----------------------------------------------------------------------------
// Stato su disco
// -----------------------------------------------------------------------------

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = DATA_DIR.get() {
        return Ok(dir.clone());
    }
    app.path().app_data_dir().map_err(|error| {
        crate::tr!(
            format!("Cartella dati di Studio non disponibile: {error}"),
            format!("Studio data folder unavailable: {error}")
        )
    })
}

fn load_state_in(dir: &Path) -> Result<FreeModelsState, String> {
    let path = dir.join(STATE_FILE_NAME);
    match std::fs::read(&path) {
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

fn save_state_in(dir: &Path, state: &FreeModelsState) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let bytes = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
    crate::fs_atomic::atomic_write(&dir.join(STATE_FILE_NAME), &bytes)
}

// -----------------------------------------------------------------------------
// Pool e configurazione di omp
// -----------------------------------------------------------------------------

struct ConfigFacts {
    mapping: serde_yaml::Mapping,
    disabled: HashSet<String>,
    chain_keys: Vec<String>,
    tiny: Vec<String>,
}

fn config_facts() -> Result<ConfigFacts, String> {
    let agent = crate::models_ops::require_agent_dir()?;
    let mapping = writer::read_config(&agent)?;
    Ok(ConfigFacts {
        disabled: writer::disabled_providers(&mapping).into_iter().collect(),
        chain_keys: writer::user_chain_keys(&mapping),
        tiny: writer::resolve_role(&mapping, "tiny"),
        mapping,
    })
}

fn plan_pool(
    state: &FreeModelsState,
    settings: &FreeModelsSettings,
    catalog: &ProviderCatalog,
    facts: &ConfigFacts,
) -> pool::PoolPlan {
    pool::build(
        &state.models,
        &pool::PoolContext {
            settings,
            catalog,
            disabled_providers: &facts.disabled,
            user_chain_keys: &facts.chain_keys,
            now_ms: Utc::now().timestamp_millis(),
        },
    )
}

/// Ricalcola il pool e lo scrive in `config.yml`. Con un conflitto non scrive nulla e
/// lo registra nello stato (FREE-004).
fn apply_config(
    state: &mut FreeModelsState,
    settings: &FreeModelsSettings,
    catalog: &ProviderCatalog,
    force: bool,
) -> Result<(), String> {
    if !settings.enabled && state.written.is_none() {
        state.pool.clear();
        state.conflict = None;
        return Ok(());
    }
    let agent = crate::models_ops::require_agent_dir()?;
    let facts = config_facts()?;
    let plan = plan_pool(state, settings, catalog, &facts);
    let desired = writer::Desired {
        enabled: settings.enabled,
        free_agent: settings.free_agent,
        subagent_overrides: &settings.subagent_overrides,
        pool: &plan.pool,
        tiny: &facts.tiny,
    };
    match writer::apply(&agent, state.written.as_ref(), desired, force)? {
        WriteResult::Written(snapshot) => {
            state.pool = if snapshot.is_some() { plan.pool } else { Vec::new() };
            state.written = snapshot;
            state.conflict = None;
            refresh_overlays(&agent, state);
        }
        WriteResult::Conflict(items) => state.conflict = Some(items),
    }
    Ok(())
}

// -----------------------------------------------------------------------------
// Vista per l'interfaccia
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeModelRow {
    #[serde(flatten)]
    pub entry: FreeModelEntry,
    pub status: RowStatus,
    pub pinned: bool,
    /// Voce del catalogo dei provider a cui appartiene il modello.
    pub catalog_provider: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigInfo {
    pub fallback_on: String,
    pub per_call_model: String,
    pub tiny: Vec<String>,
    /// `tiny` e' gia' nel pool: le automazioni non hanno un ripiego diverso (FREE-021).
    pub tiny_in_pool: bool,
    pub disabled_providers: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    pub name: String,
    pub bundled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeModelsView {
    pub settings: FreeModelsSettings,
    /// Studio gestisce il ruolo in `config.yml` di questa macchina.
    pub managed: bool,
    pub refreshing: bool,
    pub refreshed_at: Option<i64>,
    pub sources: Vec<SourceReport>,
    pub catalog_error: Option<String>,
    pub catalog_generated_at: String,
    pub models: Vec<FreeModelRow>,
    pub pool: Vec<String>,
    pub conflict: Option<Vec<ConflictItem>>,
    pub config: Option<ConfigInfo>,
    pub config_error: Option<String>,
    pub agents: Vec<AgentInfo>,
    pub providers: Vec<providers::ProviderView>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolChange {
    pub selector: String,
    pub name: String,
    pub status: Option<RowStatus>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeModelsChanged {
    pub view: FreeModelsView,
    pub added: Vec<PoolChange>,
    pub removed: Vec<PoolChange>,
}

async fn build_view(
    state: &FreeModelsState,
    settings: &FreeModelsSettings,
    catalog: &ProviderCatalog,
) -> FreeModelsView {
    let facts = config_facts();
    let empty_facts = ConfigFacts {
        mapping: serde_yaml::Mapping::new(),
        disabled: HashSet::new(),
        chain_keys: Vec::new(),
        tiny: Vec::new(),
    };
    let (facts_ref, config_error) = match &facts {
        Ok(facts) => (facts, None),
        Err(error) => (&empty_facts, Some(error.clone())),
    };
    let plan = plan_pool(state, settings, catalog, facts_ref);
    let mut statuses = plan.statuses;
    // Senza gestione attiva il pool calcolato e' solo un'anteprima: le posizioni si
    // mostrano comunque, cosi' l'utente vede cosa entrerebbe.
    let models: Vec<FreeModelRow> = state
        .models
        .iter()
        .map(|entry| FreeModelRow {
            status: statuses
                .remove(&entry.candidate.selector)
                .unwrap_or(RowStatus::Untested),
            pinned: settings.pinned.contains(&entry.candidate.selector),
            catalog_provider: catalog
                .provider_for_omp(&entry.candidate.provider)
                .map(|p| p.id.clone()),
            entry: entry.clone(),
        })
        .collect();
    let config = facts.as_ref().ok().map(|facts| ConfigInfo {
        fallback_on: writer::fallback_on(&facts.mapping),
        per_call_model: writer::per_call_model(&facts.mapping),
        tiny_in_pool: facts.tiny.iter().any(|t| plan.pool.contains(t)),
        tiny: facts.tiny.clone(),
        disabled_providers: facts.disabled.iter().cloned().collect(),
    });
    let agents = crate::models_ops::require_agent_dir()
        .map(|dir| writer::subagent_names(&dir))
        .unwrap_or_default()
        .into_iter()
        .map(|(name, bundled)| AgentInfo { name, bundled })
        .collect();
    let disabled: Vec<String> = facts_ref.disabled.iter().cloned().collect();
    let providers = providers::views(catalog, &models, &disabled).await;
    FreeModelsView {
        settings: settings.clone(),
        managed: state.written.is_some(),
        refreshing: REFRESHING.load(Ordering::Relaxed),
        refreshed_at: state.refreshed_at,
        sources: state.sources.clone(),
        catalog_error: state.catalog_error.clone(),
        catalog_generated_at: catalog.generated_at.clone(),
        models,
        pool: state.pool.clone(),
        conflict: state.conflict.clone(),
        config,
        config_error,
        agents,
        providers,
    }
}

async fn current_view(app: &AppHandle) -> Result<FreeModelsView, String> {
    let dir = data_dir(app)?;
    let state = load_state_in(&dir)?;
    let settings = settings::load_in(&dir);
    let catalog = catalog::current(app);
    Ok(build_view(&state, &settings, &catalog).await)
}

fn pool_diff(before: &[String], view: &FreeModelsView) -> (Vec<PoolChange>, Vec<PoolChange>) {
    let row = |selector: &str| view.models.iter().find(|r| r.entry.candidate.selector == selector);
    let change = |selector: &String| PoolChange {
        selector: selector.clone(),
        name: row(selector)
            .map(|r| r.entry.candidate.name.clone())
            .unwrap_or_else(|| selector.clone()),
        status: row(selector).map(|r| r.status.clone()),
    };
    let added = view.pool.iter().filter(|s| !before.contains(s)).map(change).collect();
    let removed = before.iter().filter(|s| !view.pool.contains(s)).map(change).collect();
    (added, removed)
}

/// Avvisa l'interfaccia. Con `before` elenca i modelli entrati e usciti dal pool
/// (FREE-011); senza, manda solo la vista aggiornata.
async fn emit_changed(app: &AppHandle, before: Option<&[String]>) {
    if let Ok(view) = current_view(app).await {
        let (added, removed) = match before {
            Some(before) => pool_diff(before, &view),
            None => (Vec::new(), Vec::new()),
        };
        let _ = app.emit(CHANGED_EVENT, FreeModelsChanged { view, added, removed });
    }
}

// -----------------------------------------------------------------------------
// Cicli: scoperta, prove, scrittura
// -----------------------------------------------------------------------------

struct RefreshingGuard;

impl RefreshingGuard {
    fn start(app: &AppHandle) -> Self {
        REFRESHING.store(true, Ordering::Relaxed);
        let app = app.clone();
        tauri::async_runtime::spawn(async move { emit_changed(&app, None).await });
        RefreshingGuard
    }
}

impl Drop for RefreshingGuard {
    fn drop(&mut self) {
        REFRESHING.store(false, Ordering::Relaxed);
    }
}

/// Scoperta (se `discover`), prove dei modelli in scadenza (tutti con `force`),
/// scrittura del pool. Rete e prove avvengono senza tenere il file di stato.
async fn run_cycle(app: &AppHandle, discover: bool, force: bool) -> Result<(), String> {
    let _cycle = CYCLE_LOCK.lock().await;
    let _refreshing = RefreshingGuard::start(app);
    let dir = data_dir(app)?;
    let before = load_state_in(&dir)?.pool;

    let client = http_client();
    let (catalog, catalog_error) = if discover {
        catalog::refresh(app, &client).await
    } else {
        (catalog::current(app), None)
    };
    let discovered = if discover {
        let custom = crate::models_ops::get_custom_providers().await.unwrap_or_default();
        Some(sources::discover(&client, &catalog, &custom).await)
    } else {
        None
    };

    let plan = {
        let _state_lock = STATE_LOCK.lock().await;
        let mut state = load_state_in(&dir)?;
        if let Some((candidates, reports)) = discovered {
            let failed: HashSet<String> = reports
                .iter()
                .filter(|report| report.error.is_some())
                .map(|report| report.source.clone())
                .collect();
            let now = Utc::now();
            state.models = merge(std::mem::take(&mut state.models), candidates, &failed, now);
            state.sources = reports;
            state.refreshed_at = Some(now.timestamp_millis());
            state.catalog_error = catalog_error;
            if let Err(error) = providers::sync_custom_models(&catalog, &state.models).await {
                crate::studio_log::warn("free-models", format!("models.yml: {error}"));
            }
        }
        save_state_in(&dir, &state)?;
        probe_plan(&state.models, Utc::now().timestamp_millis(), force)
    };

    let records = run_probes(plan).await;

    {
        let _state_lock = STATE_LOCK.lock().await;
        let mut state = load_state_in(&dir)?;
        apply_records(&mut state.models, records);
        let settings = settings::load_in(&dir);
        apply_config(&mut state, &settings, &catalog, false)?;
        save_state_in(&dir, &state)?;
    }
    drop(_refreshing);
    emit_changed(app, Some(&before)).await;
    Ok(())
}

/// Ricalcola e scrive il pool senza rete: dopo un cambio di impostazioni, un errore
/// in uso o il passare del tempo (penalita' scadute).
async fn reapply(app: &AppHandle, force: bool) -> Result<(), String> {
    let dir = data_dir(app)?;
    let before;
    {
        let _state_lock = STATE_LOCK.lock().await;
        let mut state = load_state_in(&dir)?;
        before = state.pool.clone();
        let settings = settings::load_in(&dir);
        apply_config(&mut state, &settings, &catalog::current(app), force)?;
        save_state_in(&dir, &state)?;
    }
    emit_changed(app, Some(&before)).await;
    Ok(())
}

fn spawn_cycle(app: &AppHandle, discover: bool, force: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = run_cycle(&app, discover, force).await {
            crate::studio_log::warn("free-models", format!("aggiornamento: {error}"));
        }
    });
}

/// Avvio: ricorda la cartella dati per i chiamanti senza `AppHandle` e lancia il
/// ciclo periodico (FREE-010).
pub fn start(app: &AppHandle) {
    let _ = APP.set(app.clone());
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = DATA_DIR.set(dir);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SCHEDULER_FIRST_DELAY).await;
        loop {
            if let Err(error) = tick(&app).await {
                crate::studio_log::warn("free-models", format!("ciclo periodico: {error}"));
            }
            tokio::time::sleep(SCHEDULER_TICK).await;
        }
    });
}

async fn tick(app: &AppHandle) -> Result<(), String> {
    let dir = data_dir(app)?;
    let settings = settings::load_in(&dir);
    let state = load_state_in(&dir)?;
    if !settings.enabled {
        return Ok(());
    }
    let now = Utc::now().timestamp_millis();
    let stale = state
        .refreshed_at
        .is_none_or(|at| now - at >= DISCOVERY_INTERVAL_MS);
    if stale {
        return run_cycle(app, true, false).await;
    }
    if state.models.iter().any(|e| e.needs_probe(now, false)) {
        return run_cycle(app, false, false).await;
    }
    reapply(app, false).await
}

// -----------------------------------------------------------------------------
// Errori durante il lavoro (FREE-015)
// -----------------------------------------------------------------------------

/// Esiti che, visti durante il lavoro, tolgono il modello dal pool come una prova.
/// «Modello non trovato» non c'e': lo dice anche una sessione aperta prima che il
/// provider entrasse in `models.yml`, che omp non ricarica a caldo; lo decide la prova.
fn is_hard(outcome: &ProbeOutcome) -> bool {
    matches!(
        outcome,
        ProbeOutcome::PrivacySetting { .. }
            | ProbeOutcome::AppOnly
            | ProbeOutcome::RegionBlocked
            | ProbeOutcome::Gone
            | ProbeOutcome::Paid
            | ProbeOutcome::Unconfigured
            | ProbeOutcome::ProviderDisabled
            | ProbeOutcome::DailyQuota
    )
}

/// Registra l'errore di un modello del pool visto durante il lavoro. Errori duri
/// (quota, privacy, rimosso, a pagamento) lo tolgono subito; quelli temporanei lo
/// fanno scendere. La configurazione si riscrive e omp la ricarica.
pub fn report_failure(selector: String, error: String) {
    let Some(app) = APP.get().cloned() else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Err(e) = handle_failure(&app, &selector, &error).await {
            crate::studio_log::warn("free-models", format!("errore in uso: {e}"));
        }
    });
}

async fn handle_failure(app: &AppHandle, selector: &str, error: &str) -> Result<(), String> {
    let selector = pool::base_selector(selector);
    let dir = data_dir(app)?;
    let before;
    let changed;
    {
        let _state_lock = STATE_LOCK.lock().await;
        let mut state = load_state_in(&dir)?;
        if !state.pool.iter().any(|s| s == selector) {
            return Ok(());
        }
        before = state.pool.clone();
        let now = Utc::now();
        let now_ms = now.timestamp_millis();
        let outcome = classify::classify_failure(error);
        let detail = probe::clean_output(error);
        let Some(index) = state
            .models
            .iter()
            .position(|e| e.candidate.selector == selector)
        else {
            return Ok(());
        };
        {
            let entry = &state.models[index];
            let duplicate = entry.runtime.failures.last().is_some_and(|at| now_ms - at < FAILURE_DEDUP_MS)
                && entry.runtime.last_error.as_deref() == Some(detail.as_str());
            if duplicate {
                return Ok(());
            }
        }
        if is_hard(&outcome) {
            let rec = record(outcome.clone(), detail.clone(), now, None);
            if classify::applies_to_provider(&outcome) {
                let provider = state.models[index].candidate.provider.clone();
                for entry in state.models.iter_mut().filter(|e| e.candidate.provider == provider) {
                    if entry.missing_since.is_none() && entry.exclusion.is_none() {
                        entry.probe = Some(rec.clone());
                    }
                }
            } else {
                state.models[index].probe = Some(rec);
            }
        }
        let entry = &mut state.models[index];
        entry.runtime.failures.push(now_ms);
        let excess = entry.runtime.failures.len().saturating_sub(RUNTIME_FAILURES_KEPT);
        entry.runtime.failures.drain(..excess);
        entry.runtime.last_outcome = Some(outcome);
        entry.runtime.last_error = Some(detail);

        let settings = settings::load_in(&dir);
        apply_config(&mut state, &settings, &catalog::current(app), false)?;
        changed = state.pool != before;
        save_state_in(&dir, &state)?;
    }
    if changed {
        emit_changed(app, Some(&before)).await;
    }
    Ok(())
}

// -----------------------------------------------------------------------------
// Aiuti per gli altri moduli (avvio di omp, automazioni, lavori in background)
// -----------------------------------------------------------------------------

fn data_dir_static() -> Option<&'static PathBuf> {
    DATA_DIR.get()
}

fn read_state_static() -> Option<(FreeModelsSettings, FreeModelsState)> {
    let dir = data_dir_static()?;
    Some((settings::load_in(dir), load_state_in(dir).ok()?))
}

fn write_overlay(name: &str, overlay: &serde_yaml::Mapping) -> Option<PathBuf> {
    let dir = data_dir_static()?.join(OVERLAY_DIR_NAME);
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join(name);
    let text = serde_yaml::to_string(&serde_yaml::Value::Mapping(overlay.clone())).ok()?;
    if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
        crate::fs_atomic::atomic_write(&path, text.as_bytes()).ok()?;
    }
    Some(path)
}

/// Le sovrapposizioni gia' date a sessioni aperte vanno riallineate al pool appena
/// scritto: omp le rilegge a ogni ricarica di `config.yml` e vincono sulle catene.
fn refresh_overlays(agent: &Path, state: &FreeModelsState) {
    let Some(dir) = data_dir_static().map(|d| d.join(OVERLAY_DIR_NAME)) else {
        return;
    };
    let Ok(mapping) = writer::read_config(agent) else {
        return;
    };
    if dir.join(EXCLUDED_OVERLAY).exists() {
        write_overlay(EXCLUDED_OVERLAY, &writer::exclusion_overlay(&mapping, &state.pool));
    }
    // Due file distinti: un'automazione che vieta il pay-as-you-go riceve la
    // catena senza `tiny`, i lavori in background quella completa (FREE-021).
    for (name, include_tiny) in [(FREE_AUTO_OVERLAY, true), (FREE_AUTO_ONLY_OVERLAY, false)] {
        if !dir.join(name).exists() {
            continue;
        }
        match writer::free_auto_overlay(&mapping, include_tiny) {
            Some(overlay) => {
                write_overlay(name, &overlay);
            }
            // Pool vuoto: la catena senza `tiny` non esiste piu', quindi il file
            // va tolto invece di restare con il contenuto di un pool precedente.
            None => {
                let _ = std::fs::remove_file(dir.join(name));
            }
        }
    }
}

/// Vero se il progetto di `cwd` e' escluso dal ruolo `free` (FREE-023).
pub fn project_excluded(cwd: &Path) -> bool {
    read_state_static().is_some_and(|(settings, state)| {
        state.written.is_some() && settings.excludes_project(cwd)
    })
}

/// Sovrapposizione `--config` da aggiungere a ogni omp avviato in un progetto escluso
/// (chat, corsie, terminale, automazioni, lavori in background). `None` = nessuna.
pub fn overlay_for_cwd(cwd: &Path) -> Option<PathBuf> {
    let (settings, state) = read_state_static()?;
    if state.written.is_none() || !settings.excludes_project(cwd) {
        return None;
    }
    let agent = crate::models_ops::require_agent_dir().ok()?;
    let mapping = writer::read_config(&agent).ok()?;
    write_overlay(EXCLUDED_OVERLAY, &writer::exclusion_overlay(&mapping, &state.pool))
}

/// Sovrapposizione per un omp che gira su `@free-auto` (automazioni, lavori in
/// background): ripiego attivo con la catena pool + `tiny` (FREE-021). Con
/// `include_tiny: false` la catena resta nel solo pool gratuito, per le
/// automazioni che vietano il pay-as-you-go.
pub fn free_auto_overlay(include_tiny: bool) -> Option<PathBuf> {
    let (_, state) = read_state_static()?;
    state.written.as_ref()?;
    let agent = crate::models_ops::require_agent_dir().ok()?;
    let mapping = writer::read_config(&agent).ok()?;
    let name = if include_tiny { FREE_AUTO_OVERLAY } else { FREE_AUTO_ONLY_OVERLAY };
    write_overlay(name, &writer::free_auto_overlay(&mapping, include_tiny)?)
}

/// Selettore da usare per i lavori in background di Studio quando l'utente li ha
/// spostati sui modelli gratuiti (FREE-021): `@free-auto`, ma solo se il
/// progetto e' noto e non escluso (FREE-023). Senza progetto l'esclusione non
/// e' verificabile, quindi il pool gratuito non si usa.
pub fn background_model(project: Option<&Path>) -> Option<String> {
    let (settings, state) = read_state_static()?;
    background_model_for(&settings, &state, project)
}

fn background_model_for(
    settings: &FreeModelsSettings,
    state: &FreeModelsState,
    project: Option<&Path>,
) -> Option<String> {
    let written = state.written.as_ref()?;
    if !settings.enabled || !settings.background || !written.roles.contains_key(writer::FREE_AUTO_ROLE) {
        return None;
    }
    let project = project?;
    if settings.excludes_project(project) {
        return None;
    }
    Some(format!("@{}", writer::FREE_AUTO_ROLE))
}

/// Vero se `model` e' il ruolo gestito da Studio per automazioni o subagenti.
pub fn is_free_role_selector(model: &str) -> bool {
    let trimmed = model.trim();
    trimmed == format!("@{}", writer::FREE_AUTO_ROLE) || trimmed == format!("@{}", writer::FREE_ROLE)
}

/// Ruoli che `save_model_config` deve lasciare come sono nel file: li scrive solo la
/// sezione dei modelli gratuiti.
pub fn owned_roles() -> &'static [&'static str] {
    match read_state_static() {
        Some((_, state)) if state.written.is_some() => &writer::OWNED_ROLES,
        _ => &[],
    }
}

/// Dopo una scrittura di Studio su `config.yml` fuori dai comandi dei modelli
/// gratuiti (es. `task.perCallModel` acceso): riallinea il pool senza rete, cosi'
/// i selettori gratuiti entrano subito nell'allowlist (FREE-005).
pub async fn on_settings_written() -> Result<(), String> {
    if owned_roles().is_empty() {
        return Ok(());
    }
    let Some(app) = APP.get().cloned() else {
        return Ok(());
    };
    reapply(&app, false).await
}

/// Le scelte sono arrivate da un'altra macchina: si riscrive il pool locale.
pub fn on_settings_synced(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let enabled = data_dir(&app).map(|d| settings::load_in(&d).enabled).unwrap_or(false);
        let empty = data_dir(&app)
            .and_then(|d| load_state_in(&d))
            .map(|s| s.models.is_empty())
            .unwrap_or(true);
        if enabled && empty {
            let _ = run_cycle(&app, true, false).await;
        } else if let Err(error) = reapply(&app, false).await {
            crate::studio_log::warn("free-models", format!("impostazioni sincronizzate: {error}"));
        }
    });
}

// -----------------------------------------------------------------------------
// Comandi
// -----------------------------------------------------------------------------

#[command]
pub async fn free_models_state(app: AppHandle) -> Result<FreeModelsView, String> {
    current_view(&app).await
}

/// Scopre i modelli gratuiti, prova quelli nuovi o da riprovare e scrive il pool. Con
/// `force` riprova ogni modello idoneo, entro il budget di ogni provider.
#[command]
pub async fn free_models_refresh(app: AppHandle, force: Option<bool>) -> Result<FreeModelsView, String> {
    run_cycle(&app, true, force.unwrap_or(false)).await?;
    current_view(&app).await
}

#[command]
pub async fn free_models_probe(app: AppHandle, selector: String) -> Result<FreeModelsView, String> {
    let dir = data_dir(&app)?;
    {
        let state = load_state_in(&dir)?;
        if !state.models.iter().any(|e| e.candidate.selector == selector) {
            return Err(crate::tr!(
                format!("{selector} non e' nel registro dei modelli gratuiti"),
                format!("{selector} is not in the free model registry")
            ));
        }
    }
    let rec = probe_one(&selector).await;
    let before;
    {
        let _state_lock = STATE_LOCK.lock().await;
        let mut state = load_state_in(&dir)?;
        before = state.pool.clone();
        apply_records(&mut state.models, [(selector, rec)].into());
        let settings = settings::load_in(&dir);
        apply_config(&mut state, &settings, &catalog::current(&app), false)?;
        save_state_in(&dir, &state)?;
    }
    emit_changed(&app, Some(&before)).await;
    current_view(&app).await
}

#[command]
pub async fn free_models_set_settings(
    app: AppHandle,
    settings: FreeModelsSettings,
) -> Result<FreeModelsView, String> {
    let settings = settings.normalized();
    let dir = data_dir(&app)?;
    let first_discovery = {
        let _state_lock = STATE_LOCK.lock().await;
        settings::save(&app, &settings)?;
        let state = load_state_in(&dir)?;
        settings.enabled && state.refreshed_at.is_none()
    };
    reapply(&app, false).await?;
    if first_discovery {
        spawn_cycle(&app, true, false);
    }
    current_view(&app).await
}

/// Risposta al conflitto (FREE-004): `overwrite` riprende le chiavi; altrimenti Studio
/// smette di gestire il ruolo e lascia le modifiche dell'utente.
#[command]
pub async fn free_models_resolve_conflict(app: AppHandle, overwrite: bool) -> Result<FreeModelsView, String> {
    let dir = data_dir(&app)?;
    if overwrite {
        reapply(&app, true).await?;
    } else {
        let _state_lock = STATE_LOCK.lock().await;
        let mut settings = settings::load_in(&dir);
        settings.enabled = false;
        settings::save(&app, &settings)?;
        let mut state = load_state_in(&dir)?;
        state.written = None;
        state.pool.clear();
        state.conflict = None;
        save_state_in(&dir, &state)?;
    }
    current_view(&app).await
}

/// Riabilita un provider in `disabledProviders` su richiesta dell'utente (FREE-006),
/// poi riprova i suoi modelli.
#[command]
pub async fn free_models_enable_provider(app: AppHandle, provider: String) -> Result<FreeModelsView, String> {
    let agent = crate::models_ops::require_agent_dir()?;
    writer::enable_provider(&agent, &provider)?;
    {
        let dir = data_dir(&app)?;
        let _state_lock = STATE_LOCK.lock().await;
        let mut state = load_state_in(&dir)?;
        clear_provider_probes(&mut state.models, &provider, |outcome| {
            matches!(
                outcome,
                ProbeOutcome::ProviderDisabled
                    | ProbeOutcome::Unconfigured
                    | ProbeOutcome::PrivacySetting { .. }
            )
        });
        save_state_in(&dir, &state)?;
    }
    spawn_cycle(&app, false, false);
    current_view(&app).await
}

fn catalog_provider(app: &AppHandle, id: &str) -> Result<CatalogProvider, String> {
    catalog::current(app).provider(id).cloned().ok_or_else(|| {
        crate::tr!(
            format!("Provider {id} sconosciuto nel catalogo dei modelli gratuiti"),
            format!("Provider {id} unknown in the free model catalog")
        )
    })
}

/// Collega un provider non integrato in omp aggiungendolo a `models.yml` (FREE-006);
/// i provider integrati si collegano con il login di omp.
#[command]
pub async fn free_models_connect_provider(
    app: AppHandle,
    provider_id: String,
    api_key: Option<String>,
) -> Result<FreeModelsView, String> {
    let provider = catalog_provider(&app, &provider_id)?;
    providers::connect(&provider, api_key).await?;
    if let Some(template) = &provider.omp.custom {
        let dir = data_dir(&app)?;
        let _state_lock = STATE_LOCK.lock().await;
        let mut state = load_state_in(&dir)?;
        clear_provider_probes(&mut state.models, &template.id, |outcome| {
            matches!(
                outcome,
                ProbeOutcome::Unconfigured | ProbeOutcome::PrivacySetting { .. }
            )
        });
        save_state_in(&dir, &state)?;
    }
    spawn_cycle(&app, true, false);
    current_view(&app).await
}

#[command]
pub async fn free_models_disconnect_provider(
    app: AppHandle,
    provider_id: String,
) -> Result<FreeModelsView, String> {
    let provider = catalog_provider(&app, &provider_id)?;
    providers::disconnect(&provider).await?;
    spawn_cycle(&app, true, false);
    current_view(&app).await
}

/// Errore di un modello visto dal frontend (sessioni di altre macchine, casi che il
/// backend non osserva). Lo stesso percorso di `observe_frame`.
#[command]
pub async fn free_models_report_failure(selector: String, error: String) -> Result<(), String> {
    report_failure(selector, error);
    Ok(())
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
            needs_free_account: false,
        }
    }

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 13, 21, 0, 0).unwrap()
    }

    fn ok() -> ProbeRecord {
        record(ProbeOutcome::Ok, String::new(), now(), Some(900))
    }

    fn entry(selector: &str, source: &str, probe: Option<ProbeRecord>) -> FreeModelEntry {
        FreeModelEntry {
            candidate: candidate(selector, source),
            first_seen_at: 0,
            missing_since: None,
            exclusion: None,
            probe,
            runtime: RuntimeHealth::default(),
        }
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
            first_seen_at: 1,
            ..entry("openrouter/a:free", "openrouter", Some(ok()))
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
    fn cambio_di_prezzo_o_strumenti_annulla_la_prova() {
        let previous = vec![entry("openrouter/a", "openrouter", Some(ok()))];
        let mut changed = candidate("openrouter/a", "openrouter");
        changed.basis = FreeBasis::DeclaredZeroPrice;
        let merged = merge(previous, vec![changed], &HashSet::new(), now());
        assert!(merged[0].probe.is_none(), "va riprovato prima di tornare nel pool");
    }

    #[test]
    fn piano_di_prova_rispetta_il_budget_di_openrouter() {
        let mut models: Vec<FreeModelEntry> = (0..5)
            .map(|i| FreeModelEntry {
                first_seen_at: i,
                ..entry(&format!("openrouter/m{i}:free"), "openrouter", None)
            })
            .collect();
        models.push(entry("opencode-go/x-free", "omp", Some(ok())));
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
        let mut models = vec![
            entry("openrouter/a:free", "openrouter", None),
            entry("openrouter/b:free", "openrouter", Some(ok())),
            FreeModelEntry {
                exclusion: Some(Exclusion::NoTools),
                ..entry("openrouter/c:free", "openrouter", None)
            },
            entry("opencode-go/d-free", "omp", Some(ok())),
        ];
        let disabled = record(ProbeOutcome::ProviderDisabled, "off".into(), now(), None);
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
        assert_eq!(models[3].probe.as_ref(), Some(&ok()), "altro provider");

        let rate = record(ProbeOutcome::RateLimited, String::new(), now(), None);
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
    fn prova_riuscita_azzera_gli_errori_in_uso() {
        let mut flaky = entry("kilo/a:free", "kilo", Some(ok()));
        flaky.runtime.failures = vec![1, 2, 3];
        let mut models = vec![flaky];
        apply_records(&mut models, [("kilo/a:free".to_string(), ok())].into());
        assert!(models[0].runtime.failures.is_empty());
    }

    #[test]
    fn errori_duri_e_temporanei() {
        for outcome in [ProbeOutcome::DailyQuota, ProbeOutcome::Gone, ProbeOutcome::PrivacySetting { url: None }] {
            assert!(is_hard(&outcome), "{outcome:?}");
        }
        for outcome in [ProbeOutcome::RateLimited, ProbeOutcome::Transient, ProbeOutcome::Unknown, ProbeOutcome::PromptTooLarge] {
            assert!(!is_hard(&outcome), "{outcome:?}");
        }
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
                exclusion: Some(Exclusion::ContextTooSmall { context: 8 }),
                probe: Some(record(
                    ProbeOutcome::PrivacySetting {
                        url: Some("https://x".into()),
                    },
                    "d".into(),
                    now(),
                    None,
                )),
                ..entry("kilo/b:free", "kilo", None)
            }],
            written: Some(WrittenConfig::default()),
            pool: vec!["kilo/b:free".into()],
            conflict: None,
            catalog_error: None,
        };
        let json = serde_json::to_vec(&state).unwrap();
        assert_eq!(
            serde_json::from_slice::<FreeModelsState>(&json).unwrap(),
            state
        );
    }

    #[test]
    fn stato_della_fase_uno_si_legge_ancora() {
        let old = r#"{"refreshedAt":1,"sources":[],"models":[{"selector":"kilo/a:free","provider":"kilo","modelId":"a:free","name":"a","source":"kilo","basis":"providerFlag","contextWindow":200000,"tools":true,"textIo":true,"expiresAt":null,"trainsOnPrompts":true,"firstSeenAt":1,"missingSince":null,"exclusion":null,"probe":{"outcome":{"kind":"ok"},"detail":"","at":1,"nextAfter":null}}]}"#;
        let state: FreeModelsState = serde_json::from_str(old).unwrap();
        assert!(state.written.is_none());
        assert!(!state.models[0].candidate.needs_free_account);
        assert_eq!(state.models[0].probe.as_ref().unwrap().latency_ms, None);
    }

    #[test]
    fn dopo_il_login_un_aggiornamento_normale_riprova_i_non_configurati() {
        let now_ms = now().timestamp_millis();
        let entry = entry(
            "openrouter/meta/muse-ember-1.1:free",
            "openrouter",
            Some(record(
                ProbeOutcome::Unconfigured,
                "No API key found per openrouter".into(),
                now(),
                None,
            )),
        );
        let next_after = entry
            .probe
            .as_ref()
            .and_then(|probe| probe.next_after)
            .expect("Unconfigured ha una riprova differita");
        assert!(next_after > now_ms, "la prova e' rimandata di 24 ore");

        let plan = probe_plan(std::slice::from_ref(&entry), now_ms, false);
        assert_eq!(
            plan,
            vec![vec!["openrouter/meta/muse-ember-1.1:free".to_string()]],
            "dopo il login un aggiornamento normale deve riprovare i modelli Unconfigured"
        );
    }

    #[test]
    fn background_senza_progetto_o_con_progetto_escluso_non_usa_il_pool() {
        let mut roles = std::collections::BTreeMap::new();
        roles.insert(writer::FREE_AUTO_ROLE.to_string(), "@free".to_string());
        let state = FreeModelsState {
            written: Some(WrittenConfig {
                roles,
                ..Default::default()
            }),
            ..Default::default()
        };
        let settings = FreeModelsSettings {
            enabled: true,
            background: true,
            ..Default::default()
        };
        let libero = Path::new("/tmp/omp-studio-progetto-libero");
        let escluso = Path::new("/tmp/omp-studio-progetto-escluso");
        assert_eq!(
            background_model_for(&settings, &state, None),
            None,
            "senza progetto noto il pool gratuito non si usa"
        );
        assert_eq!(
            background_model_for(&settings, &state, Some(libero)),
            Some("@free-auto".to_string())
        );
        let mut con_esclusione = settings.clone();
        con_esclusione.excluded_projects = vec![
            crate::free_models::settings::canonical_project(escluso)
                .to_string_lossy()
                .into_owned(),
        ];
        assert_eq!(
            background_model_for(&con_esclusione, &state, Some(escluso)),
            None,
            "un progetto escluso non usa @free-auto"
        );
    }
}
