use crate::fs_atomic::atomic_write;
use crate::omp_ops::agent_dir;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(test)]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

static CONFIG_MUTATION_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));
/// Serve solo a dare un nome unico alle directory dei test.
#[cfg(test)]
static TEMP_DIR_COUNTER: AtomicU64 = AtomicU64::new(0);

pub(crate) fn mutation_lock() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    CONFIG_MUTATION_LOCK
        .lock()
        .map_err(|_| {
            crate::tr!(
                "Lock configurazione non disponibile",
                "Configuration lock unavailable"
            )
            .to_string()
        })
}

/// Base per un `config.yml` ancora assente: le chiavi di `settings.json`
/// legacy, la stessa che `omp` userebbe per migrarlo. Crearne uno da un
/// dizionario vuoto renderebbe inerti `theme.dark`, `shellPath` e il resto
/// (RV-X1-2).
fn new_config_mapping(path: &Path) -> serde_yaml::Mapping {
    path.parent()
        .and_then(crate::setup::legacy_settings_mapping)
        .unwrap_or_default()
}

/// Contenuto del file, o `None` se non esiste.
fn read_file_optional(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(crate::tr!(
            format!("Lettura {}: {}", path.display(), error),
            format!("Reading {}: {}", path.display(), error)
        )),
    }
}

fn write_yaml_mapping(path: &Path, mapping: serde_yaml::Mapping) -> Result<(), String> {
    let serialized = serde_yaml::to_string(&serde_yaml::Value::Mapping(mapping))
        .map_err(|error| serialization_error(path.display(), error))?;
    atomic_write(path, serialized.as_bytes())
}

pub(crate) fn read_yaml_mapping(path: &Path) -> Result<Option<serde_yaml::Mapping>, String> {
    let Some(bytes) = read_file_optional(path)? else {
        return Ok(None);
    };
    let value: serde_yaml::Value = serde_yaml::from_slice(&bytes)
        .map_err(|error| {
            crate::tr!(
                format!("Parsing YAML {}: {}", path.display(), error),
                format!("Parsing YAML {}: {}", path.display(), error)
            )
        })?;
    value.as_mapping().cloned().map(Some).ok_or_else(|| {
        crate::tr!(
            format!("Struttura {} non valida (atteso dizionario)", path.display()),
            format!("Invalid structure in {} (expected a mapping)", path.display())
        )
    })
}

fn read_json_mapping(
    path: &Path,
) -> Result<Option<serde_json::Map<String, serde_json::Value>>, String> {
    let Some(bytes) = read_file_optional(path)? else {
        return Ok(None);
    };
    let value: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|error| {
            crate::tr!(
                format!("Parsing JSON {}: {}", path.display(), error),
                format!("Parsing JSON {}: {}", path.display(), error)
            )
        })?;
    value.as_object().cloned().map(Some).ok_or_else(|| {
        crate::tr!(
            format!("Struttura {} non valida (atteso dizionario)", path.display()),
            format!("Invalid structure in {} (expected an object)", path.display())
        )
    })
}

fn get_db_path(db_name: &str) -> Option<PathBuf> {
    let mut path = agent_dir()?;
    path.push(db_name);
    Some(path)
}

fn open_readonly_db(db_name: &str) -> Result<Connection, String> {
    let path = get_db_path(db_name).ok_or_else(|| {
        crate::tr!(
            "Impossibile risolvere il percorso del database",
            "Unable to resolve the database path"
        )
        .to_string()
    })?;
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile aprire {} : {}", db_name, e),
                format!("Unable to open {}: {}", db_name, e)
            )
        })?;
    let _ = conn.execute_batch("PRAGMA query_only = ON; PRAGMA busy_timeout = 3000;");
    Ok(conn)
}

/// Come `open_readonly_db`, ma in scrittura: serve solo a disattivare una
/// credenziale (`remove_auth_account`). Nessuna creazione automatica del
/// file: se `agent.db` non esiste non c'e' nulla da rimuovere.
fn open_readwrite_db(db_name: &str) -> Result<Connection, String> {
    let path = get_db_path(db_name).ok_or_else(|| {
        crate::tr!(
            "Impossibile risolvere il percorso del database",
            "Unable to resolve the database path"
        )
        .to_string()
    })?;
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile aprire {} in scrittura: {}", db_name, e),
                format!("Unable to open {} for writing: {}", db_name, e)
            )
        })?;
    let _ = conn.execute_batch("PRAGMA busy_timeout = 3000;");
    Ok(conn)
}

/// Calcola l'eta' in ore del catalogo locale leggendo il timestamp massimo da `model_cache`.
fn catalog_age_hours() -> Option<f64> {
    let conn = open_readonly_db("models.db").ok()?;
    let max_updated: Option<i64> = conn
        .query_row("SELECT MAX(updated_at) FROM model_cache", [], |row| {
            row.get(0)
        })
        .ok()?;
    let updated_at = max_updated?;
    let updated_secs = if updated_at > 1_000_000_000_000 {
        (updated_at as f64) / 1000.0
    } else {
        updated_at as f64
    };
    let now_secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs_f64();
    let age_secs = (now_secs - updated_secs).max(0.0);
    Some(age_secs / 3600.0)
}

/// One named model preset (`modelPresets.<name>`), mirroring omp's schema:
/// `modelRoles` values may be `null` to unset a role over the configured roles.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelPresetDto {
    #[serde(default)]
    pub model_roles: HashMap<String, Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_thinking_level: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelConfigDto {
    /// Saved roles in the global `config.yml` (not the effective chat roles).
    pub model_roles: HashMap<String, String>,
    pub cycle_order: Vec<String>,
    pub disabled_providers: Vec<String>,
    pub fallback_chains: HashMap<String, Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_on: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra_context_files: Option<Vec<String>>,
    pub default_thinking_level: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_warming: Option<String>,
    /// Global `modelPreset`: startup preset for new sessions, while it exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_preset: Option<String>,
    /// Startup preset actually usable after project/global preset layers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective_model_preset: Option<String>,
    /// Global `modelPresets` layer.
    #[serde(default)]
    pub model_presets: HashMap<String, ModelPresetDto>,
    /// Project `.omp/config.yml` `modelPresets` layer (whole entry wins over global).
    #[serde(default)]
    pub project_model_presets: HashMap<String, ModelPresetDto>,
    /// `modelRoleStorage`: "global" (default), "project" or "session".
    #[serde(default = "default_model_role_storage")]
    pub model_role_storage: String,
    /// Project `.omp/config.yml` `modelRoles` layer; `null` clears the project override.
    #[serde(default)]
    pub project_model_roles: HashMap<String, Option<String>>,
    /// Global + project configured roles (without session preset/overrides).
    #[serde(default)]
    pub effective_model_roles: HashMap<String, String>,
    /// Saved layer that supplies each configured role: "project" or "global".
    #[serde(default)]
    pub role_origins: HashMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_config_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_config_error: Option<String>,
}

fn default_model_role_storage() -> String {
    "global".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrewalkSettingsDto {
    pub into: String,
    pub from: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubagentModelSettingsDto {
    pub per_call_model: String,
    pub per_call_model_allow: Vec<String>,
    pub max_effort: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cap_effort_at_parent: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCost {
    pub input: Option<f64>,
    pub output: Option<f64>,
    pub cache_read: Option<f64>,
    pub cache_write: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelThinkingInfo {
    pub mode: Option<String>,
    pub efforts: Option<Vec<String>>,
}

fn default_model_kind() -> String {
    "chat".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDto {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub selector: String,
    #[serde(default = "default_model_kind")]
    pub kind: String,
    pub context_window: Option<u64>,
    pub max_tokens: Option<u64>,
    pub reasoning: Option<bool>,
    pub thinking: Option<ModelThinkingInfo>,
    pub input: Option<Vec<String>>,
    pub cost: Option<ModelCost>,
    pub is_custom: bool,
}

#[derive(Debug, Deserialize)]
struct AvailableModelsResponse {
    models: Vec<AvailableModel>,
}

/// `omp models --kind all --json` pubblica i modelli con `kind` ("chat", "search", ecc.)
/// e `thinking` come elenco piatto degli sforzi supportati.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AvailableModel {
    id: String,
    name: Option<String>,
    pub provider: String,
    pub selector: String,
    #[serde(default = "default_model_kind")]
    pub kind: String,
    pub context_window: Option<u64>,
    pub max_tokens: Option<u64>,
    pub reasoning: Option<bool>,
    pub thinking: Option<Vec<String>>,
    pub input: Option<Vec<String>>,
    pub cost: Option<ModelCost>,
}

impl From<AvailableModel> for ModelDto {
    fn from(model: AvailableModel) -> Self {
        let name = model.name.unwrap_or_else(|| model.id.clone());
        ModelDto {
            id: model.id,
            name,
            provider: model.provider,
            selector: model.selector,
            kind: model.kind,
            context_window: model.context_window,
            max_tokens: model.max_tokens,
            reasoning: model.reasoning,
            thinking: model.thinking.map(|efforts| ModelThinkingInfo {
                mode: None,
                efforts: Some(efforts),
            }),
            input: model.input,
            cost: model.cost,
            is_custom: false,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomModelDef {
    pub id: String,
    pub name: String,
    // I campi assenti non vengono riscritti: `null` in `models.yml` non e' un
    // valore valido per omp e "campo assente" significa "lascia com'e'".
    // `input` vuoto toglie la chiave: omp usa le capacita' del suo catalogo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderDef {
    pub base_url: String,
    /// Redatta quando la configurazione arriva da un'altra macchina (RV-L1): il
    /// valore assente non deve cancellare la chiave gia' presente su questa.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api: Option<String>,
    /// `apiKey`, `none` o `oauth`: lo schema dei provider personalizzati di omp.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth: Option<String>,
    /// Scoperta lato omp (`openai-models-list`…): un valore opaco, perche' omp
    /// puo' aggiungerne campi senza una nuova release di Studio.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discovery: Option<serde_json::Value>,
    /// Un provider che scopre i modelli da solo (`discovery`) puo' non averne
    /// nessuno scritto: omp lo accetta e anche la lettura deve.
    #[serde(default)]
    pub models: Vec<CustomModelDef>,
    /// Chiavi scritte a mano (headers, compat, requestMetadata…): sopravvivono a
    /// ogni riscrittura di Studio, che non le conosce.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CustomProvidersFile {
    #[serde(default)]
    pub providers: HashMap<String, CustomProviderDef>,
}

#[derive(Debug, Clone)]
struct AuthCredentialRow {
    provider: String,
    credential_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSummaryDto {
    pub id: String,
    pub name: String,
    /// "builtin" | "plugin" | "custom"
    pub source: String,
    pub enabled: bool,
    pub configured: bool,
    /// "oauth" | "api_key" | "env" | "custom"
    pub auth_origin: Option<String>,
    pub available_model_count: usize,
    pub account_count: usize,
    pub has_oauth: bool,
    pub is_custom: bool,
    pub authentication: crate::provider_auth::ProviderAuthenticationDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthAccountDto {
    pub id: i64,
    pub provider: String,
    pub credential_type: String,
    pub identity_key: Option<String>,
    /// Metadati identificativi non segreti, ricavati da `identity_key` e dal
    /// payload `data`. Mai token, chiavi o segreti: quelli restano nel
    /// database e non attraversano mai questo DTO.
    pub email: Option<String>,
    pub account_id: Option<String>,
    pub org_id: Option<String>,
    pub org_name: Option<String>,
    pub plan: Option<String>,
    pub disabled_cause: Option<String>,
    pub has_credential: bool,
    pub created_at: Option<i64>,
    pub updated_at: Option<i64>,
}

pub const THINKING_LEVELS: [&str; 8] = [
    "auto", "off", "minimal", "low", "medium", "high", "xhigh", "max",
];
pub const FALLBACK_ON_MODES: [&str; 3] = ["any", "usage-limit", "except-usage-limit"];

pub const BUILTIN_CONTEXT_FILES: [&str; 4] = [
    "agents.md",
    "claude.md",
    "gemini.md",
    "copilot-instructions.md",
];

/// Valida `retry.fallbackOn` secondo lo schema omp 18.9.0 (`any` | `usage-limit` | `except-usage-limit`),
/// evitando di scrivere valori che omp ignorerebbe al caricamento di `config.yml`.
pub fn validate_fallback_on(value: &str, path: Option<&Path>) -> Result<String, String> {
    let trimmed = value.trim();
    if FALLBACK_ON_MODES.contains(&trimmed) {
        return Ok(trimmed.to_string());
    }
    match path {
        Some(p) => Err(crate::tr!(
            format!(
                "Campo retry.fallbackOn non valido in {}: '{}' (atteso any, usage-limit o except-usage-limit)",
                p.display(),
                value
            ),
            format!(
                "Invalid retry.fallbackOn field in {}: '{}' (expected any, usage-limit or except-usage-limit)",
                p.display(),
                value
            )
        )),
        None => Err(crate::tr!(
            format!(
                "Valore retry.fallbackOn non valido: '{}' (atteso any, usage-limit o except-usage-limit)",
                value
            ),
            format!(
                "Invalid retry.fallbackOn value: '{}' (expected any, usage-limit or except-usage-limit)",
                value
            )
        )),
    }
}

/// Valida `contextFiles.extra` replicando i vincoli di omp (`custom-context-files.ts`):
/// accetta solo nomi di file semplici non vuoti e rifiuta percorsi o file predefiniti
/// (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `copilot-instructions.md`).
pub fn validate_extra_context_files(
    entries: &[String],
    path: Option<&Path>,
) -> Result<Vec<String>, String> {
    let loc = path
        .map(|p| format!(" in {}", p.display()))
        .unwrap_or_default();
    let mut normalized = Vec::with_capacity(entries.len());
    for raw in entries {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(crate::tr!(
                format!(
                    "Campo contextFiles.extra non valido{}: le voci non possono essere vuote",
                    loc
                ),
                format!(
                    "Invalid contextFiles.extra field{}: entries cannot be empty",
                    loc
                )
            ));
        }
        let lower = trimmed.to_ascii_lowercase();
        if BUILTIN_CONTEXT_FILES.contains(&lower.as_str()) {
            return Err(crate::tr!(
                format!(
                    "Campo contextFiles.extra non valido{}: '{}' e un file di contesto predefinito di omp",
                    loc, trimmed
                ),
                format!(
                    "Invalid contextFiles.extra field{}: '{}' is a built-in omp context file",
                    loc, trimmed
                )
            ));
        }
        if trimmed == "."
            || trimmed == ".."
            || trimmed.contains('/')
            || trimmed.contains('\\')
            || trimmed.contains('\0')
        {
            return Err(crate::tr!(
                format!(
                    "Campo contextFiles.extra non valido{}: '{}' deve essere un nome di file, non un percorso",
                    loc, trimmed
                ),
                format!(
                    "Invalid contextFiles.extra field{}: '{}' must be a file name, not a path",
                    loc, trimmed
                )
            ));
        }
        if !normalized
            .iter()
            .any(|existing: &String| existing == trimmed)
        {
            normalized.push(trimmed.to_string());
        }
    }
    Ok(normalized)
}

/// Separa `provider/model[:livelloThinking]`.
/// Nel catalogo reale esistono id che contengono `:` (58 in `kilo`, 108 in `nanogpt`,
/// es. `anthropic/claude-opus-4.6:thinking:max`, `arcee-ai/trinity-large-preview:free`),
/// quindi `split_once(':')` produce id inesistenti e falsi allarmi.
///
/// Regole, nell'ordine:
/// 1. se `selector` intero e' presente in `known_selectors` -> (selector, None)
///    (copre `nanogpt/anthropic/claude-opus-4.6:thinking:max`, che e' un id vero)
/// 2. altrimenti, se il segmento dopo l'ULTIMO ':' e' in THINKING_LEVELS -> (base, Some(livello))
/// 3. altrimenti -> (selector, None)  (copre `kilo/arcee-ai/trinity-large-preview:free`)
pub fn split_model_selector(
    selector: &str,
    known_selectors: Option<&std::collections::HashSet<String>>,
) -> (String, Option<String>) {
    if let Some(known) = known_selectors {
        if known.contains(selector) {
            return (selector.to_string(), None);
        }
    }

    if let Some((base, candidate)) = selector.rsplit_once(':') {
        if THINKING_LEVELS.contains(&candidate) {
            return (base.to_string(), Some(candidate.to_string()));
        }
    }

    (selector.to_string(), None)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelHealthReport {
    pub checked_at: i64,
    pub catalog_age_days: Option<f64>,
    pub catalog_error: Option<String>,
    pub findings: Vec<ModelFinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFinding {
    pub role: String,
    pub kind: String,
    pub index: Option<u32>,
    pub current_selector: String,
    pub current_model_id: String,
    pub current_provider: String,
    pub current_thinking: Option<String>,
    pub severity: String,
    pub code: String,
    pub reason: String,
    pub suggested_selector: Option<String>,
    pub suggested_model_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFixItem {
    pub role: String,
    pub kind: String,
    pub index: Option<u32>,
    pub action: String,
    pub new_selector: Option<String>,
}

fn default_model_config() -> ModelConfigDto {
    ModelConfigDto {
        model_roles: HashMap::new(),
        cycle_order: vec![
            "plan".into(),
            "vision".into(),
            "default".into(),
            "smol".into(),
            "task".into(),
            "commit".into(),
        ],
        disabled_providers: Vec::new(),
        fallback_chains: HashMap::new(),
        fallback_on: Some("any".into()),
        extra_context_files: Some(Vec::new()),
        default_thinking_level: Some("auto".into()),
        cache_warming: Some("idle".into()),
        model_preset: None,
        effective_model_preset: None,
        model_presets: HashMap::new(),
        project_model_presets: HashMap::new(),
        model_role_storage: default_model_role_storage(),
        project_model_roles: HashMap::new(),
        effective_model_roles: HashMap::new(),
        role_origins: HashMap::new(),
        project_path: None,
        project_config_path: None,
        project_config_error: None,
    }
}

/// Estrae la modalita cache warming da config.yml preservando la compatibilita'
/// sia con il formato nidificato standard (`providers: { cacheWarming: ... }`)
/// sia con eventuale chiave puntata (`providers.cacheWarming`).
fn parse_cache_warming(mapping: &serde_yaml::Mapping) -> String {
    if let Some(providers_val) = mapping.get(yaml_key("providers")) {
        if let Some(providers_map) = providers_val.as_mapping() {
            if let Some(cw_val) = providers_map.get(yaml_key("cacheWarming")) {
                if let Some(cw_str) = cw_val.as_str() {
                    return cw_str.to_string();
                }
            }
        }
    }
    if let Some(cw_val) = mapping.get(yaml_key("providers.cacheWarming")) {
        if let Some(cw_str) = cw_val.as_str() {
            return cw_str.to_string();
        }
    }
    "idle".to_string()
}

pub(crate) fn yaml_key(name: &str) -> serde_yaml::Value {
    serde_yaml::Value::String(name.to_string())
}

/// Normalizza un valore di ruolo come fa omp: stringa tale e quale, elenco di
/// stringhe unito con virgole (ordine preservato) e `null` come "assente".
fn parse_model_role_value(value: &serde_yaml::Value) -> Option<Option<String>> {
    match value {
        serde_yaml::Value::Null => Some(None),
        serde_yaml::Value::String(selector) => Some(Some(selector.clone())),
        serde_yaml::Value::Sequence(items) => {
            let mut selectors = Vec::with_capacity(items.len());
            for item in items {
                selectors.push(item.as_str()?.to_string());
            }
            Some(Some(selectors.join(",")))
        }
        _ => None,
    }
}

fn parse_model_roles_field(
    mapping: &serde_yaml::Mapping,
    key: &str,
    path: &Path,
) -> Result<HashMap<String, String>, String> {
    let Some(raw) = mapping.get(yaml_key(key)) else {
        return Ok(HashMap::new());
    };
    if raw.is_null() {
        return Ok(HashMap::new());
    }
    let roles = raw.as_mapping().ok_or_else(|| {
        crate::tr!(
            format!(
                "Campo {} non valido in {}: atteso un dizionario",
                key,
                path.display()
            ),
            format!(
                "Invalid field {} in {}: expected a mapping",
                key,
                path.display()
            )
        )
    })?;
    let mut out = HashMap::new();
    for (role, value) in roles {
        let Some(role) = role.as_str() else {
            continue;
        };
        if let Some(Some(selector)) = parse_model_role_value(value) {
            out.insert(role.to_string(), selector);
        }
    }
    Ok(out)
}

/// Ruoli con tombstone `null` (config di progetto e `modelPresets`): una chiave
/// `null` resta presente per distinguere "azzerato" da "mai definito".
fn parse_nullable_model_roles(raw: Option<&serde_yaml::Value>) -> HashMap<String, Option<String>> {
    let mut out = HashMap::new();
    let Some(roles) = raw.and_then(serde_yaml::Value::as_mapping) else {
        return out;
    };
    for (role, value) in roles {
        let Some(role) = role.as_str() else {
            continue;
        };
        if let Some(parsed) = parse_model_role_value(value) {
            out.insert(role.to_string(), parsed);
        }
    }
    out
}

fn parse_model_role_storage(mapping: &serde_yaml::Mapping) -> String {
    mapping
        .get(yaml_key("modelRoleStorage"))
        .and_then(serde_yaml::Value::as_str)
        .map(str::trim)
        .filter(|value| matches!(*value, "global" | "project" | "session"))
        .unwrap_or("global")
        .to_string()
}

fn parse_model_presets(mapping: &serde_yaml::Mapping) -> HashMap<String, ModelPresetDto> {
    let mut out = HashMap::new();
    let Some(presets) = mapping
        .get(yaml_key("modelPresets"))
        .and_then(serde_yaml::Value::as_mapping)
    else {
        return out;
    };
    for (name, entry) in presets {
        let Some(name) = name.as_str() else {
            continue;
        };
        let Some(entry) = entry.as_mapping() else {
            continue;
        };
        let Some(roles) = entry.get(yaml_key("modelRoles")).and_then(serde_yaml::Value::as_mapping)
        else {
            continue;
        };
        let mut model_roles = HashMap::new();
        let mut valid = true;
        for (role, value) in roles {
            let Some(role) = role.as_str() else {
                continue;
            };
            let Some(parsed) = parse_model_role_value(value) else {
                valid = false;
                break;
            };
            model_roles.insert(role.to_string(), parsed);
        }
        if !valid {
            continue;
        }
        let default_thinking_level = entry
            .get(yaml_key("defaultThinkingLevel"))
            .and_then(serde_yaml::Value::as_str)
            .filter(|level| THINKING_LEVELS.contains(level))
            .map(str::to_string);
        out.insert(
            name.to_string(),
            ModelPresetDto {
                model_roles,
                default_thinking_level,
            },
        );
    }
    out
}

fn parse_yaml_field<T>(
    mapping: &serde_yaml::Mapping,
    name: &str,
    path: &Path,
) -> Result<Option<T>, String>
where
    T: serde::de::DeserializeOwned,
{
    mapping
        .get(yaml_key(name))
        .cloned()
        .map(|value| {
            serde_yaml::from_value(value).map_err(|error| {
                crate::tr!(
                    format!("Campo {} non valido in {}: {}", name, path.display(), error),
                    format!("Invalid field {} in {}: {}", name, path.display(), error)
                )
            })
        })
        .transpose()
}

fn model_config_from_mapping(
    mapping: &serde_yaml::Mapping,
    path: &Path,
) -> Result<ModelConfigDto, String> {
    let mut config = default_model_config();
    config.default_thinking_level = None;
    config.model_roles = parse_model_roles_field(mapping, "modelRoles", path)?;
    config.model_role_storage = parse_model_role_storage(mapping);
    config.model_preset = mapping
        .get(yaml_key("modelPreset"))
        .and_then(serde_yaml::Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_string);
    config.model_presets = parse_model_presets(mapping);
    if let Some(cycle_order) = parse_yaml_field(mapping, "cycleOrder", path)? {
        config.cycle_order = cycle_order;
        if config.cycle_order.is_empty() {
            config.cycle_order = default_model_config().cycle_order;
        }
    }
    config.disabled_providers =
        parse_yaml_field(mapping, "disabledProviders", path)?.unwrap_or_default();

    let mut parsed_fallback_on: Option<String> = None;
    if let Some(retry_value) = mapping.get(yaml_key("retry")) {
        let retry = retry_value.as_mapping().ok_or_else(|| {
            crate::tr!(
                format!(
                    "Campo retry non valido in {} (atteso dizionario)",
                    path.display()
                ),
                format!(
                    "Invalid retry field in {} (expected a mapping)",
                    path.display()
                )
            )
        })?;
        config.fallback_chains =
            parse_yaml_field(retry, "fallbackChains", path)?.unwrap_or_default();
        if let Some(fallback_on) = parse_yaml_field::<String>(retry, "fallbackOn", path)? {
            parsed_fallback_on = Some(validate_fallback_on(&fallback_on, Some(path))?);
        }
    }
    if parsed_fallback_on.is_none() {
        if let Some(fallback_on) = parse_yaml_field::<String>(mapping, "retry.fallbackOn", path)? {
            parsed_fallback_on = Some(validate_fallback_on(&fallback_on, Some(path))?);
        }
    }
    config.fallback_on = Some(parsed_fallback_on.unwrap_or_else(|| "any".into()));

    if let Some(cf_value) = mapping.get(yaml_key("contextFiles")) {
        let cf_map = cf_value.as_mapping().ok_or_else(|| {
            crate::tr!(
                format!(
                    "Campo contextFiles non valido in {} (atteso dizionario)",
                    path.display()
                ),
                format!(
                    "Invalid contextFiles field in {} (expected a mapping)",
                    path.display()
                )
            )
        })?;
        if let Some(extra) = parse_yaml_field::<Vec<String>>(cf_map, "extra", path)? {
            config.extra_context_files = Some(validate_extra_context_files(&extra, Some(path))?);
        }
    } else if let Some(extra) =
        parse_yaml_field::<Vec<String>>(mapping, "contextFiles.extra", path)?
    {
        config.extra_context_files = Some(validate_extra_context_files(&extra, Some(path))?);
    }
    if let Some(level) = parse_yaml_field::<Option<String>>(mapping, "defaultThinkingLevel", path)?
    {
        config.default_thinking_level = level;
    }
    config.cache_warming = Some(parse_cache_warming(mapping));
    Ok(config)
}

pub(crate) fn read_model_config_path(path: &Path) -> Result<ModelConfigDto, String> {
    match read_yaml_mapping(path)? {
        Some(mapping) => model_config_from_mapping(&mapping, path),
        None => Ok(default_model_config()),
    }
}

/// Percorso del `config.yml` nativo del progetto (`.omp`), scegliendo `.yaml`
/// se e' quello gia' esistente, come fa omp.
fn project_config_write_path(project_root: &Path) -> PathBuf {
    crate::setup::config_write_path(&project_root.join(".omp"))
}

// Il progetto puo' provenire da un clone: un link versionato non deve
// trasformare un salvataggio locale in una modifica al profilo globale.
fn check_project_config_path(root: &Path, path: &Path) -> Result<(), String> {
    if root.join(".omp").is_symlink() || path.is_symlink() {
        return Err(crate::tr!(
            "Il percorso della configurazione di progetto contiene un collegamento simbolico".to_string(),
            "Project configuration path contains a symbolic link".to_string()
        ));
    }
    Ok(())
}

type ProjectRoleOverlay = (
    HashMap<String, Option<String>>,
    HashMap<String, ModelPresetDto>,
    Option<String>,
);

fn read_project_overlay(project_root: &Path) -> ProjectRoleOverlay {
    let path = project_config_write_path(project_root);
    match check_project_config_path(project_root, &path).and_then(|_| read_yaml_mapping(&path)) {
        Ok(Some(mapping)) => (
            parse_nullable_model_roles(mapping.get(yaml_key("modelRoles"))),
            parse_model_presets(&mapping),
            None,
        ),
        Ok(None) => (HashMap::new(), HashMap::new(), None),
        Err(error) => (HashMap::new(), HashMap::new(), Some(error)),
    }
}

/// Strati configurati (globale, progetto) senza il preset di sessione: e'
/// quanto Studio puo' mostrare come "configurato", non come stato della chat.
fn apply_model_layers(config: &mut ModelConfigDto) {
    let mut effective = HashMap::new();
    let mut origins = HashMap::new();
    for (role, selector) in &config.model_roles {
        effective.insert(role.clone(), selector.clone());
        origins.insert(role.clone(), "global".to_string());
    }
    for (role, value) in &config.project_model_roles {
        if let Some(selector) = value {
            effective.insert(role.clone(), selector.clone());
            origins.insert(role.clone(), "project".to_string());
        }
    }
    config.effective_model_roles = effective;
    config.role_origins = origins;
    config.effective_model_preset = config.model_preset.as_ref().and_then(|name| {
        (config.project_model_presets.contains_key(name) || config.model_presets.contains_key(name))
            .then(|| name.clone())
    });
}

/// Scrive i ruoli di progetto in `.omp/config.yml` preservando tutte le altre
/// chiavi, le catene e la rappresentazione originale dei ruoli non cambiati.
pub(crate) fn save_project_model_roles_path(
    project_root: &Path,
    model_roles: &HashMap<String, Option<String>>,
) -> Result<(), String> {
    if !project_root.is_dir() {
        return Err(crate::tr!(
            format!(
                "Cartella di progetto non trovata: {}",
                project_root.display()
            ),
            format!("Project directory not found: {}", project_root.display())
        ));
    }
    let path = project_config_write_path(project_root);
    let _guard = mutation_lock()?;
    check_project_config_path(project_root, &path)?;
    let mut mapping = read_yaml_mapping(&path)?.unwrap_or_default();
    let mut existing = match mapping.get(yaml_key("modelRoles")) {
        Some(value) => value
            .as_mapping()
            .cloned()
            .ok_or_else(|| {
                crate::tr!(
                    format!(
                        "Campo modelRoles non valido in {} (atteso dizionario)",
                        path.display()
                    ),
                    format!(
                        "Invalid modelRoles field in {} (expected a mapping)",
                        path.display()
                    )
                )
            })?,
        None => serde_yaml::Mapping::new(),
    };
    let owned = crate::free_models::owned_roles();
    let existing_keys: std::collections::HashSet<String> = existing
        .keys()
        .filter_map(serde_yaml::Value::as_str)
        .map(str::to_string)
        .collect();
    let mut updated = serde_yaml::Mapping::new();
    for (key, value) in existing.iter() {
        let Some(role) = key.as_str() else {
            updated.insert(key.clone(), value.clone());
            continue;
        };
        let Some(parsed) = parse_model_role_value(value) else {
            // Valore non riconosciuto: non e' nostro, resta com'e'.
            updated.insert(key.clone(), value.clone());
            continue;
        };
        if owned.contains(&role) {
            updated.insert(key.clone(), value.clone());
            continue;
        }
        let Some(desired) = model_roles.get(role) else {
            updated.insert(key.clone(), value.clone());
            continue;
        };
        let unchanged = matches!((desired, &parsed), (Some(next), Some(prev)) if next == prev)
            || matches!((desired, &parsed), (None, None));
        let next_value = if unchanged {
            value.clone()
        } else {
            match desired {
                Some(selector) => serde_yaml::Value::String(selector.clone()),
                None => serde_yaml::Value::Null,
            }
        };
        updated.insert(key.clone(), next_value);
    }
    existing = updated;
    let mut missing: Vec<&String> = model_roles
        .keys()
        .filter(|role| !existing_keys.contains(role.as_str()) && !owned.contains(&role.as_str()))
        .collect();
    missing.sort();
    for role in missing {
        let value = match model_roles.get(role).and_then(|value| value.as_ref()) {
            Some(selector) => serde_yaml::Value::String(selector.clone()),
            None => serde_yaml::Value::Null,
        };
        existing.insert(yaml_key(role), value);
    }
    if existing.is_empty() {
        mapping.remove(yaml_key("modelRoles"));
    } else {
        mapping.insert(yaml_key("modelRoles"), serde_yaml::Value::Mapping(existing));
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            crate::tr!(
                format!("Creazione {} fallita: {}", parent.display(), error),
                format!("Creating {} failed: {}", parent.display(), error)
            )
        })?;
    }
    write_yaml_mapping(&path, mapping)
}

#[command]
pub async fn get_model_config(project_path: Option<String>) -> Result<ModelConfigDto, String> {
    tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        // Leggere sempre `config.yml` ignorerebbe una configurazione che vive
        // in `config.yaml`: il passo Ruoli vedrebbe ruoli vuoti e ne scriverebbe
        // un secondo file (RV-X1-2).
        let mut config = read_model_config_path(&crate::setup::config_write_path(&agent))?;
        if let Some(root) = project_path
            .as_deref()
            .map(str::trim)
            .filter(|root| !root.is_empty())
        {
            let root_path = Path::new(root);
            config.project_path = Some(root.to_string());
            config.project_config_path = Some(
                project_config_write_path(root_path)
                    .display()
                    .to_string(),
            );
            let (roles, presets, error) = read_project_overlay(root_path);
            config.project_model_roles = roles;
            config.project_model_presets = presets;
            config.project_config_error = error;
        }
        apply_model_layers(&mut config);
        Ok(config)
    })
    .await
    .map_err(|e| task_error("get_model_config", e))?
}

#[command]
pub async fn save_project_model_roles(
    project_path: String,
    model_roles: HashMap<String, Option<String>>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        save_project_model_roles_path(Path::new(&project_path), &model_roles)
    })
    .await
    .map_err(|e| task_error("save_project_model_roles", e))?
}

/// Messaggio uniforme per un errore di serializzazione YAML/JSON, nella lingua
/// dell'interfaccia. `label` e' il campo o il percorso che stava per essere scritto.
fn serialization_error(label: impl std::fmt::Display, error: impl std::fmt::Display) -> String {
    crate::tr!(
        format!("Serializzazione {label}: {error}"),
        format!("Serializing {label}: {error}")
    )
}

/// Errore di un task bloccante non portato a termine (panic o cancellazione).
fn task_error(task: &str, error: impl std::fmt::Display) -> String {
    crate::tr!(
        format!("Task {task} fallito: {error}"),
        format!("Task {task} failed: {error}")
    )
}

/// Cartella `~/.omp/agent`, unica sede dei file di configurazione di omp.
pub(crate) fn require_agent_dir() -> Result<PathBuf, String> {
    agent_dir().ok_or_else(|| {
        crate::tr!(
            "Impossibile trovare directory ~/.omp/agent",
            "Unable to find the ~/.omp/agent directory"
        )
        .to_string()
    })
}

fn save_model_config_locked(path: &Path, config: &ModelConfigDto) -> Result<(), String> {
    let mut mapping = match read_yaml_mapping(path)? {
        Some(mapping) => {
            model_config_from_mapping(&mapping, path)?;
            mapping
        }
        None => new_config_mapping(path),
    };

    // Conserva la rappresentazione originale (stringa o lista YAML) dei ruoli
    // non cambiati e le voci non riconosciute; i ruoli tolti dal DTO spariscono.
    let roles_key = yaml_key("modelRoles");
    let existing_roles = match mapping.get(&roles_key) {
        Some(serde_yaml::Value::Mapping(roles)) => Some(roles.clone()),
        _ => None,
    };
    let mut updated_roles = serde_yaml::Mapping::new();
    if let Some(existing_roles) = &existing_roles {
        for (key, value) in existing_roles {
            let Some(role) = key.as_str() else {
                updated_roles.insert(key.clone(), value.clone());
                continue;
            };
            let Some(parsed) = parse_model_role_value(value) else {
                updated_roles.insert(key.clone(), value.clone());
                continue;
            };
            let Some(desired) = config.model_roles.get(role) else {
                continue;
            };
            if parsed.as_deref() == Some(desired.as_str()) {
                updated_roles.insert(key.clone(), value.clone());
            } else {
                updated_roles.insert(
                    key.clone(),
                    serde_yaml::Value::String(desired.clone()),
                );
            }
        }
    }
    let existing_keys: std::collections::HashSet<&str> = existing_roles
        .as_ref()
        .map(|roles| roles.keys().filter_map(serde_yaml::Value::as_str).collect())
        .unwrap_or_default();
    let mut added_roles: Vec<&String> = config
        .model_roles
        .keys()
        .filter(|role| !existing_keys.contains(role.as_str()))
        .collect();
    added_roles.sort();
    for role in added_roles {
        if let Some(selector) = config.model_roles.get(role) {
            updated_roles.insert(
                yaml_key(role),
                serde_yaml::Value::String(selector.clone()),
            );
        }
    }
    mapping.insert(roles_key, serde_yaml::Value::Mapping(updated_roles));

    let cycle_order = serde_yaml::to_value(&config.cycle_order)
        .map_err(|error| serialization_error("cycleOrder", error))?;
    mapping.insert(yaml_key("cycleOrder"), cycle_order);

    let disabled = serde_yaml::to_value(&config.disabled_providers)
        .map_err(|error| serialization_error("disabledProviders", error))?;
    mapping.insert(yaml_key("disabledProviders"), disabled);

    let validated_fallback_on = match &config.fallback_on {
        Some(mode) => Some(validate_fallback_on(mode, Some(path))?),
        None => None,
    };
    let validated_extra_context_files = match &config.extra_context_files {
        Some(entries) => Some(validate_extra_context_files(entries, Some(path))?),
        None => None,
    };

    let retry_key = yaml_key("retry");
    let mut retry = match mapping.get(&retry_key) {
        Some(value) => value.as_mapping().cloned().ok_or_else(|| {
            crate::tr!(
                format!(
                    "Campo retry non valido in {} (atteso dizionario)",
                    path.display()
                ),
                format!(
                    "Invalid retry field in {} (expected a mapping)",
                    path.display()
                )
            )
        })?,
        None => serde_yaml::Mapping::new(),
    };
    let fallbacks = serde_yaml::to_value(&config.fallback_chains)
        .map_err(|error| serialization_error("fallbackChains", error))?;
    retry.insert(yaml_key("fallbackChains"), fallbacks);
    if let Some(fallback_on) = validated_fallback_on {
        retry.insert(
            yaml_key("fallbackOn"),
            serde_yaml::Value::String(fallback_on),
        );
        mapping.remove(yaml_key("retry.fallbackOn"));
    }
    mapping.insert(retry_key, serde_yaml::Value::Mapping(retry));

    if let Some(extra_files) = validated_extra_context_files {
        let cf_key = yaml_key("contextFiles");
        let had_flat = mapping.remove(yaml_key("contextFiles.extra")).is_some();
        let mut cf_map = match mapping.get(&cf_key) {
            Some(value) => value.as_mapping().cloned().ok_or_else(|| {
                crate::tr!(
                    format!(
                        "Campo contextFiles non valido in {} (atteso dizionario)",
                        path.display()
                    ),
                    format!(
                        "Invalid contextFiles field in {} (expected a mapping)",
                        path.display()
                    )
                )
            })?,
            None => serde_yaml::Mapping::new(),
        };
        if !extra_files.is_empty() || mapping.contains_key(&cf_key) || had_flat {
            let extra_val = serde_yaml::to_value(&extra_files)
                .map_err(|error| serialization_error("contextFiles.extra", error))?;
            cf_map.insert(yaml_key("extra"), extra_val);
            mapping.insert(cf_key, serde_yaml::Value::Mapping(cf_map));
        }
    }
    if let Some(level) = &config.default_thinking_level {
        mapping.insert(
            yaml_key("defaultThinkingLevel"),
            serde_yaml::Value::String(level.clone()),
        );
    }

    if let Some(cw) = &config.cache_warming {
        let providers_key = yaml_key("providers");
        let mut providers_map = match mapping.get(&providers_key) {
            Some(value) => value.as_mapping().cloned().unwrap_or_default(),
            None => serde_yaml::Mapping::new(),
        };
        providers_map.insert(
            yaml_key("cacheWarming"),
            serde_yaml::Value::String(cw.clone()),
        );
        mapping.insert(providers_key, serde_yaml::Value::Mapping(providers_map));
    }

    write_yaml_mapping(path, mapping)
}

pub(crate) fn save_model_config_path(path: &Path, config: &ModelConfigDto) -> Result<(), String> {
    let _guard = mutation_lock()?;
    save_model_config_locked(path, config)
}

fn mutate_model_config_path<F>(path: &Path, mutate: F) -> Result<(), String>
where
    F: FnOnce(&mut ModelConfigDto) -> Result<(), String>,
{
    let _guard = mutation_lock()?;
    let mut config = read_model_config_path(path)?;
    mutate(&mut config)?;
    save_model_config_locked(path, &config)
}


/// Ruoli scritti dalla sezione dei modelli gratuiti: l'editor dei ruoli li ha letti
/// prima e salverebbe un pool vecchio, quindi restano come sono nel file.
fn keep_owned_roles(config: &mut ModelConfigDto, current: &ModelConfigDto, owned: &[&str]) {
    for role in owned {
        match current.model_roles.get(*role) {
            Some(value) => config.model_roles.insert(role.to_string(), value.clone()),
            None => config.model_roles.remove(*role),
        };
        match current.fallback_chains.get(*role) {
            Some(chain) => config.fallback_chains.insert(role.to_string(), chain.clone()),
            None => config.fallback_chains.remove(*role),
        };
    }
}

#[command]
pub async fn save_model_config(mut config: ModelConfigDto) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        let path = crate::setup::config_write_path(&agent);
        let owned = crate::free_models::owned_roles();
        if owned.is_empty() {
            return save_model_config_path(&path, &config);
        }
        let _guard = mutation_lock()?;
        let current = read_model_config_path(&path)?;
        keep_owned_roles(&mut config, &current, owned);
        save_model_config_locked(&path, &config)
    })
    .await
    .map_err(|e| task_error("save_model_config", e))?
}

#[command]
pub async fn get_cache_warming_setting() -> Result<String, String> {
    tokio::task::spawn_blocking(|| {
        let agent = require_agent_dir()?;
        let path = crate::setup::config_write_path(&agent);
        match read_yaml_mapping(&path)? {
            Some(mapping) => Ok(parse_cache_warming(&mapping)),
            None => Ok("idle".to_string()),
        }
    })
    .await
    .map_err(|e| task_error("get_cache_warming_setting", e))?
}

#[command]
pub async fn set_cache_warming_setting(mode: String) -> Result<(), String> {
    if !["off", "streaming", "idle"].contains(&mode.as_str()) {
        return Err(crate::tr!(
            format!("Modalita cache warming non valida: {}", mode),
            format!("Invalid cache warming mode: {}", mode)
        ));
    }
    tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        let path = crate::setup::config_write_path(&agent);
        let _guard = mutation_lock()?;
        let mut mapping = read_yaml_mapping(&path)?.unwrap_or_else(|| new_config_mapping(&path));
        let providers_key = yaml_key("providers");
        let mut providers_map = match mapping.get(&providers_key) {
            Some(value) => value.as_mapping().cloned().unwrap_or_default(),
            None => serde_yaml::Mapping::new(),
        };
        providers_map.insert(yaml_key("cacheWarming"), serde_yaml::Value::String(mode));
        mapping.insert(providers_key, serde_yaml::Value::Mapping(providers_map));
        write_yaml_mapping(&path, mapping)
    })
    .await
    .map_err(|e| task_error("set_cache_warming_setting", e))?
}

/// Applica una modifica al dizionario di `config.yml` sotto lo stesso lock
/// delle altre scritture di Studio, poi scrive in modo atomico.
///
/// Serve ai passi del setup grafico, che toccano chiavi diverse da quelle dei
/// modelli: senza il lock condiviso un `save_model_config` concorrente
/// rileggerebbe il file prima della nostra scrittura e la annullerebbe.
/// `mutate` non riceve il percorso: il file e' gia' stato letto (un errore di
/// parsing resta un errore, non un dizionario vuoto da sovrascrivere).
/// `base` e' il contenuto di partenza quando il file non esiste ancora: serve
/// a chi crea il file dovendo conservare chiavi che stavano altrove.
pub(crate) fn mutate_config_mapping<F>(
    path: &Path,
    base: Option<serde_yaml::Mapping>,
    mutate: F,
) -> Result<(), String>
where
    F: FnOnce(&mut serde_yaml::Mapping),
{
    let _guard = mutation_lock()?;
    let mut mapping = read_yaml_mapping(path)?.or(base).unwrap_or_default();
    mutate(&mut mapping);
    write_yaml_mapping(path, mapping)
}

/// Scrive una chiave stringa di primo livello in `config.yml` solo se manca,
/// e' `null` o e' vuota, sotto lo stesso lock delle altre scritture di Studio.
/// Restituisce `true` se ha scritto. Il setup la usa per `shellPath`: un
/// valore scelto dall'utente non va mai sostituito.
pub(crate) fn insert_config_string_if_absent(
    path: &Path,
    key: &str,
    value: &str,
) -> Result<bool, String> {
    let _guard = mutation_lock()?;
    let mut mapping = read_yaml_mapping(path)?.unwrap_or_default();
    let yaml_name = yaml_key(key);
    let absent = match mapping.get(&yaml_name) {
        None | Some(serde_yaml::Value::Null) => true,
        Some(serde_yaml::Value::String(current)) => current.trim().is_empty(),
        Some(_) => false,
    };
    if !absent {
        return Ok(false);
    }
    mapping.insert(yaml_name, serde_yaml::Value::String(value.to_string()));
    write_yaml_mapping(path, mapping)?;
    Ok(true)
}

pub fn get_prewalk_settings_path(path: &Path) -> Result<PrewalkSettingsDto, String> {
    let mapping = match read_yaml_mapping(path)? {
        Some(m) => m,
        None => {
            return Ok(PrewalkSettingsDto {
                into: "@smol".to_string(),
                from: "@default".to_string(),
            })
        }
    };

    let mut into_val = None;
    let mut from_val = None;

    if let Some(prewalk_val) = mapping.get(yaml_key("prewalk")) {
        if let Some(prewalk_map) = prewalk_val.as_mapping() {
            if let Some(val) = prewalk_map.get(yaml_key("into")).and_then(|v| v.as_str()) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    into_val = Some(trimmed.to_string());
                }
            }
            if let Some(val) = prewalk_map.get(yaml_key("from")).and_then(|v| v.as_str()) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    from_val = Some(trimmed.to_string());
                }
            }
        }
    }

    if into_val.is_none() {
        if let Some(val) = mapping.get(yaml_key("prewalk.into")).and_then(|v| v.as_str()) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                into_val = Some(trimmed.to_string());
            }
        }
    }

    if from_val.is_none() {
        if let Some(val) = mapping.get(yaml_key("prewalk.from")).and_then(|v| v.as_str()) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                from_val = Some(trimmed.to_string());
            }
        }
    }

    Ok(PrewalkSettingsDto {
        into: into_val.unwrap_or_else(|| "@smol".to_string()),
        from: from_val.unwrap_or_else(|| "@default".to_string()),
    })
}

pub fn set_prewalk_settings_path(path: &Path, settings: PrewalkSettingsDto) -> Result<(), String> {
    let into = settings.into.trim();
    let from = settings.from.trim();

    if into.is_empty() {
        return Err(crate::tr!(
            "Il campo prewalk.into non puo essere vuoto",
            "The prewalk.into field cannot be empty"
        )
        .to_string());
    }
    if from.is_empty() {
        return Err(crate::tr!(
            "Il campo prewalk.from non puo essere vuoto",
            "The prewalk.from field cannot be empty"
        )
        .to_string());
    }

    let _guard = mutation_lock()?;
    let mut mapping = read_yaml_mapping(path)?.unwrap_or_else(|| new_config_mapping(path));

    let prewalk_key = yaml_key("prewalk");
    let mut prewalk_map = match mapping.get(&prewalk_key) {
        Some(val) => val.as_mapping().cloned().ok_or_else(|| {
            crate::tr!(
                format!(
                    "Campo prewalk non valido in {} (atteso dizionario)",
                    path.display()
                ),
                format!(
                    "Invalid prewalk field in {} (expected a mapping)",
                    path.display()
                )
            )
        })?,
        None => serde_yaml::Mapping::new(),
    };

    prewalk_map.insert(yaml_key("into"), serde_yaml::Value::String(into.to_string()));
    prewalk_map.insert(yaml_key("from"), serde_yaml::Value::String(from.to_string()));
    mapping.insert(prewalk_key, serde_yaml::Value::Mapping(prewalk_map));

    mapping.remove(yaml_key("prewalk.into"));
    mapping.remove(yaml_key("prewalk.from"));

    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    write_yaml_mapping(path, mapping)
}

#[command]
pub async fn get_prewalk_settings() -> Result<PrewalkSettingsDto, String> {
    tokio::task::spawn_blocking(|| {
        let agent = require_agent_dir()?;
        get_prewalk_settings_path(&crate::setup::config_write_path(&agent))
    })
    .await
    .map_err(|e| task_error("get_prewalk_settings", e))?
}

#[command]
pub async fn set_prewalk_settings(settings: PrewalkSettingsDto) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        set_prewalk_settings_path(&crate::setup::config_write_path(&agent), settings)
    })
    .await
    .map_err(|e| task_error("set_prewalk_settings", e))?
}

const CALL_MODEL_MODES: [&str; 3] = ["off", "eval", "on"];
const EFFORT_LEVELS: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/// Valore testuale di `key`, solo se e' fra quelli ammessi.
fn yaml_choice(mapping: &serde_yaml::Mapping, key: &str, allowed: &[&str]) -> Option<String> {
    let value = mapping.get(yaml_key(key))?.as_str()?.trim();
    allowed.contains(&value).then(|| value.to_string())
}

/// Elenco di selettori di `key`, senza vuoti ne' ripetizioni.
fn yaml_selectors(mapping: &serde_yaml::Mapping, key: &str) -> Option<Vec<String>> {
    let mut list: Vec<String> = Vec::new();
    for item in mapping.get(yaml_key(key))?.as_sequence()? {
        if let Some(selector) = item.as_str().map(str::trim) {
            if !selector.is_empty() && !list.iter().any(|known| known == selector) {
                list.push(selector.to_string());
            }
        }
    }
    Some(list)
}

pub fn get_subagent_model_settings_path(path: &Path) -> Result<SubagentModelSettingsDto, String> {
    let mapping = match read_yaml_mapping(path)? {
        Some(m) => m,
        None => {
            return Ok(SubagentModelSettingsDto {
                per_call_model: "off".to_string(),
                per_call_model_allow: Vec::new(),
                max_effort: "max".to_string(),
                cap_effort_at_parent: None,
            })
        }
    };

    // La mappa `task` vince; le chiavi puntate della radice fanno da ripiego.
    let task = mapping.get(yaml_key("task")).and_then(|value| value.as_mapping());
    Ok(SubagentModelSettingsDto {
        per_call_model: task
            .and_then(|task| yaml_choice(task, "perCallModel", &CALL_MODEL_MODES))
            .or_else(|| yaml_choice(&mapping, "task.perCallModel", &CALL_MODEL_MODES))
            .unwrap_or_else(|| "off".to_string()),
        per_call_model_allow: task
            .and_then(|task| yaml_selectors(task, "perCallModelAllow"))
            .or_else(|| yaml_selectors(&mapping, "task.perCallModelAllow"))
            .unwrap_or_default(),
        max_effort: task
            .and_then(|task| yaml_choice(task, "maxEffort", &EFFORT_LEVELS))
            .or_else(|| yaml_choice(&mapping, "task.maxEffort", &EFFORT_LEVELS))
            .unwrap_or_else(|| "max".to_string()),
        cap_effort_at_parent: task
            .and_then(|task| task.get(yaml_key("capEffortAtParent")))
            .and_then(|value| value.as_bool())
            .or_else(|| mapping.get(yaml_key("task.capEffortAtParent")).and_then(|value| value.as_bool())),
    })
}

pub fn set_subagent_model_settings_path(
    path: &Path,
    settings: SubagentModelSettingsDto,
) -> Result<(), String> {
    let per_call_model = settings.per_call_model.trim();
    if !["off", "eval", "on"].contains(&per_call_model) {
        return Err(crate::tr!(
            format!(
                "Valore task.perCallModel non valido: '{}' (atteso: off, eval, on)",
                settings.per_call_model
            ),
            format!(
                "Invalid task.perCallModel value: '{}' (expected: off, eval, on)",
                settings.per_call_model
            )
        ));
    }

    let max_effort = settings.max_effort.trim();
    if !["minimal", "low", "medium", "high", "xhigh", "max"].contains(&max_effort) {
        return Err(crate::tr!(
            format!(
                "Valore task.maxEffort non valido: '{}' (atteso: minimal, low, medium, high, xhigh, max)",
                settings.max_effort
            ),
            format!(
                "Invalid task.maxEffort value: '{}' (expected: minimal, low, medium, high, xhigh, max)",
                settings.max_effort
            )
        ));
    }

    let mut deduped_allow: Vec<String> = Vec::new();
    for entry in &settings.per_call_model_allow {
        let trimmed = entry.trim();
        if trimmed.is_empty() || !trimmed.contains('/') {
            return Err(crate::tr!(
                format!(
                    "Elemento allowlist non valido: '{}' (deve essere non vuoto e contenere '/')",
                    entry
                ),
                format!(
                    "Invalid allowlist entry: '{}' (must be non-empty and contain '/')",
                    entry
                )
            ));
        }
        let trimmed_str = trimmed.to_string();
        if !deduped_allow.contains(&trimmed_str) {
            deduped_allow.push(trimmed_str);
        }
    }

    let _guard = mutation_lock()?;
    let mut mapping = read_yaml_mapping(path)?.unwrap_or_else(|| new_config_mapping(path));

    let task_key = yaml_key("task");
    let mut task_map = match mapping.get(&task_key) {
        Some(val) => val.as_mapping().cloned().ok_or_else(|| {
            crate::tr!(
                format!(
                    "Campo task non valido in {} (atteso dizionario)",
                    path.display()
                ),
                format!(
                    "Invalid task field in {} (expected a mapping)",
                    path.display()
                )
            )
        })?,
        None => serde_yaml::Mapping::new(),
    };

    task_map.insert(
        yaml_key("perCallModel"),
        serde_yaml::Value::String(per_call_model.to_string()),
    );
    let allow_yaml = serde_yaml::to_value(&deduped_allow)
        .map_err(|error| serialization_error("task.perCallModelAllow", error))?;
    task_map.insert(yaml_key("perCallModelAllow"), allow_yaml);
    task_map.insert(
        yaml_key("maxEffort"),
        serde_yaml::Value::String(max_effort.to_string()),
    );
    if let Some(cap_effort_at_parent) = settings.cap_effort_at_parent {
        task_map.insert(
            yaml_key("capEffortAtParent"),
            serde_yaml::Value::Bool(cap_effort_at_parent),
        );
    }

    mapping.insert(task_key, serde_yaml::Value::Mapping(task_map));

    mapping.remove(yaml_key("task.perCallModel"));
    mapping.remove(yaml_key("task.perCallModelAllow"));
    mapping.remove(yaml_key("task.maxEffort"));
    if settings.cap_effort_at_parent.is_some() {
        mapping.remove(yaml_key("task.capEffortAtParent"));
    }

    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    write_yaml_mapping(path, mapping)
}

#[command]
pub async fn get_subagent_model_settings() -> Result<SubagentModelSettingsDto, String> {
    tokio::task::spawn_blocking(|| {
        let agent = require_agent_dir()?;
        get_subagent_model_settings_path(&crate::setup::config_write_path(&agent))
    })
    .await
    .map_err(|e| task_error("get_subagent_model_settings", e))?
}

#[command]
pub async fn set_subagent_model_settings(settings: SubagentModelSettingsDto) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        set_subagent_model_settings_path(&crate::setup::config_write_path(&agent), settings)
    })
    .await
    .map_err(|e| task_error("set_subagent_model_settings", e))??;
    if let Err(error) = crate::free_models::on_settings_written().await {
        crate::studio_log::warn(
            "free-models",
            format!("riallineamento dopo impostazioni subagenti: {error}"),
        );
    }
    Ok(())
}

/// Un agente con modello imposto da `task.agentModelOverrides`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentModelOverrideDto {
    pub agent: String,
    pub model: String,
}

fn agent_model_overrides_value(mapping: &serde_yaml::Mapping) -> Option<&serde_yaml::Value> {
    mapping
        .get(yaml_key("task"))
        .and_then(|task| task.as_mapping())
        .and_then(|task| task.get(yaml_key("agentModelOverrides")))
        .or_else(|| mapping.get(yaml_key("task.agentModelOverrides")))
}

/// Agenti con un modello imposto da `task.agentModelOverrides`. omp rifiuta per
/// loro il `model` per singola chiamata anche con `task.perCallModel` attivo
/// («Per-call model conflicts with task.agentModelOverrides»): la GUI lo dice.
pub fn get_agent_model_overrides_path(path: &Path) -> Result<Vec<AgentModelOverrideDto>, String> {
    let Some(mapping) = read_yaml_mapping(path)? else {
        return Ok(Vec::new());
    };
    let Some(overrides) = agent_model_overrides_value(&mapping).and_then(|value| value.as_mapping()) else {
        return Ok(Vec::new());
    };
    let mut entries: Vec<AgentModelOverrideDto> = overrides
        .iter()
        .filter_map(|(key, value)| {
            let agent = key.as_str()?.to_string();
            // Il valore puo' essere un selettore o una lista di ripieghi.
            let model = match value {
                serde_yaml::Value::String(selector) => selector.clone(),
                serde_yaml::Value::Sequence(items) => items
                    .iter()
                    .filter_map(|item| item.as_str())
                    .collect::<Vec<_>>()
                    .join(", "),
                other => serde_yaml::to_string(other).unwrap_or_default().trim().to_string(),
            };
            Some(AgentModelOverrideDto { agent, model })
        })
        .collect();
    entries.sort_by(|a, b| a.agent.cmp(&b.agent));
    Ok(entries)
}

/// Toglie l'override di un agente (forma annidata e puntata), lasciando gli
/// altri; la mappa vuota sparisce. Lo chiede l'utente dalla scheda, con conferma.
pub fn remove_agent_model_override_path(path: &Path, agent: &str) -> Result<(), String> {
    let agent = agent.trim();
    if agent.is_empty() {
        return Err(crate::tr!("Nome agente vuoto", "Empty agent name").to_string());
    }
    let _guard = mutation_lock()?;
    let mut mapping = read_yaml_mapping(path)?.ok_or_else(|| {
        crate::tr!(
            format!("Nessun override per l'agente {agent}"),
            format!("No override for agent {agent}")
        )
    })?;
    let mut removed = false;

    let task_key = yaml_key("task");
    if let Some(task_map) = mapping.get_mut(&task_key).and_then(|task| task.as_mapping_mut()) {
        let overrides_key = yaml_key("agentModelOverrides");
        if let Some(overrides) = task_map.get_mut(&overrides_key).and_then(|value| value.as_mapping_mut()) {
            removed |= overrides.remove(yaml_key(agent)).is_some();
            if overrides.is_empty() {
                task_map.remove(&overrides_key);
            }
        }
    }
    let dotted_key = yaml_key("task.agentModelOverrides");
    if let Some(overrides) = mapping.get_mut(&dotted_key).and_then(|value| value.as_mapping_mut()) {
        removed |= overrides.remove(yaml_key(agent)).is_some();
        if overrides.is_empty() {
            mapping.remove(&dotted_key);
        }
    }
    if !removed {
        return Err(crate::tr!(
            format!("Nessun override per l'agente {agent}"),
            format!("No override for agent {agent}")
        ));
    }

    write_yaml_mapping(path, mapping)
}

/// Impone il modello `model` (di solito `@ruolo`) a un agente: omp poi rifiuta
/// per lui il modello per chiamata.
pub fn set_agent_model_override_path(path: &Path, agent: &str, model: &str) -> Result<(), String> {
    let (agent, model) = (agent.trim(), model.trim());
    if agent.is_empty() {
        return Err(crate::tr!("Nome agente vuoto", "Empty agent name").to_string());
    }
    if model.is_empty() {
        return Err(crate::tr!("Modello vuoto", "Empty model").to_string());
    }
    let _guard = mutation_lock()?;
    let mut mapping = read_yaml_mapping(path)?.unwrap_or_default();
    // La forma puntata va consolidata, altrimenti coprirebbe quella annidata.
    let dotted = mapping
        .remove(yaml_key("task.agentModelOverrides"))
        .and_then(|value| value.as_mapping().cloned())
        .unwrap_or_default();
    let task = mapping
        .entry(yaml_key("task"))
        .or_insert_with(|| serde_yaml::Value::Mapping(Default::default()));
    if task.is_null() {
        *task = serde_yaml::Value::Mapping(Default::default());
    }
    let task = task.as_mapping_mut().ok_or_else(|| {
        crate::tr!("Campo task non valido", "Invalid task field").to_string()
    })?;
    let overrides = task
        .entry(yaml_key("agentModelOverrides"))
        .or_insert_with(|| serde_yaml::Value::Mapping(Default::default()));
    if !overrides.is_mapping() {
        *overrides = serde_yaml::Value::Mapping(Default::default());
    }
    if let Some(overrides) = overrides.as_mapping_mut() {
        for (key, value) in dotted {
            overrides.entry(key).or_insert(value);
        }
        overrides.insert(yaml_key(agent), serde_yaml::Value::String(model.to_string()));
    }
    write_yaml_mapping(path, mapping)
}

/// Scrive o toglie (`None`) una chiave testuale di primo livello del file globale:
/// `modelPreset` e `modelRoleStorage`, che `save_model_config` non tocca.
pub fn set_config_text_path(path: &Path, key: &str, value: Option<&str>) -> Result<(), String> {
    let _guard = mutation_lock()?;
    let mut mapping = read_yaml_mapping(path)?.unwrap_or_default();
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => {
            mapping.insert(yaml_key(key), serde_yaml::Value::String(value.to_string()));
        }
        None => {
            mapping.remove(yaml_key(key));
        }
    }
    write_yaml_mapping(path, mapping)
}

async fn set_config_text(
    task: &'static str,
    key: &'static str,
    value: Option<String>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let dir = require_agent_dir()?;
        set_config_text_path(&crate::setup::config_write_path(&dir), key, value.as_deref())
    })
    .await
    .map_err(|e| task_error(task, e))?
}

#[command]
pub async fn set_startup_model_preset(name: Option<String>) -> Result<(), String> {
    set_config_text("set_startup_model_preset", "modelPreset", name).await
}

/// Ruoli uguali ovunque (`global`) o diversi per progetto (`project`).
#[command]
pub async fn set_model_role_storage(storage: String) -> Result<(), String> {
    if storage != "global" && storage != "project" {
        return Err(crate::tr!("Valore non valido", "Invalid value").to_string());
    }
    set_config_text("set_model_role_storage", "modelRoleStorage", Some(storage)).await
}

#[command]
pub async fn set_agent_model_override(agent: String, model: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let dir = require_agent_dir()?;
        set_agent_model_override_path(&crate::setup::config_write_path(&dir), &agent, &model)
    })
    .await
    .map_err(|e| task_error("set_agent_model_override", e))?
}

#[command]
pub async fn get_agent_model_overrides() -> Result<Vec<AgentModelOverrideDto>, String> {
    tokio::task::spawn_blocking(|| {
        let agent = require_agent_dir()?;
        get_agent_model_overrides_path(&crate::setup::config_write_path(&agent))
    })
    .await
    .map_err(|e| task_error("get_agent_model_overrides", e))?
}

#[command]
pub async fn remove_agent_model_override(agent: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let dir = require_agent_dir()?;
        remove_agent_model_override_path(&crate::setup::config_write_path(&dir), &agent)
    })
    .await
    .map_err(|e| task_error("remove_agent_model_override", e))?
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FileFingerprint {
    path: PathBuf,
    len: u64,
    modified: Option<std::time::SystemTime>,
}

fn file_fingerprint(path: &Path) -> Option<FileFingerprint> {
    let meta = fs::metadata(path).ok()?;
    Some(FileFingerprint {
        path: path.to_path_buf(),
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct DbFingerprint {
    main: Option<FileFingerprint>,
    wal: Option<FileFingerprint>,
}

/// Impronta del database con il suo `-wal`: SQLite aggiorna il WAL senza
/// toccare mtime e lunghezza del file principale.
fn db_fingerprint(db_path: Option<PathBuf>) -> DbFingerprint {
    let Some(path) = db_path else {
        return DbFingerprint {
            main: None,
            wal: None,
        };
    };
    let wal_path = PathBuf::from(format!("{}-wal", path.to_string_lossy()));
    DbFingerprint {
        main: file_fingerprint(&path),
        wal: file_fingerprint(&wal_path),
    }
}

type CachedModelsDb = Option<(DbFingerprint, Vec<ModelDto>)>;

static CACHED_MODELS_DB: LazyLock<Mutex<CachedModelsDb>> =
    LazyLock::new(|| Mutex::new(None));

/// `(catalogo, db aperto)`: se l'apertura fallisce non si mette in cache un
/// catalogo vuoto, cosi' la chiamata successiva riprova come faceva prima.
fn read_models_db_uncached() -> Result<(Vec<ModelDto>, bool), String> {
    let mut catalog = Vec::new();
    let mut seen_selectors = std::collections::HashSet::new();
    let mut opened = false;

    if let Ok(conn) = open_readonly_db("models.db") {
        opened = true;
        let mut stmt = conn
            .prepare("SELECT provider_id, models FROM model_cache ORDER BY updated_at DESC")
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                let p_id: String = row.get(0)?;
                let models_json: String = row.get(1)?;
                Ok((p_id, models_json))
            })
            .map_err(|e| e.to_string())?;

        for row in rows.flatten() {
            let (provider_id, json_str) = row;
            let clean_provider = provider_id
                .split(':')
                .next()
                .unwrap_or(&provider_id)
                .to_string();

            if let Ok(raw_models) = serde_json::from_str::<Vec<serde_json::Value>>(&json_str) {
                for m in raw_models {
                    let id = m
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    if id.is_empty() {
                        continue;
                    }
                    let name = m
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or(&id)
                        .to_string();
                    let provider = m
                        .get("provider")
                        .and_then(|v| v.as_str())
                        .unwrap_or(&clean_provider)
                        .to_string();

                    let selector = format!("{}/{}", provider, id);
                    if seen_selectors.contains(&selector) {
                        continue;
                    }
                    seen_selectors.insert(selector.clone());

                    let kind = m
                        .get("kind")
                        .and_then(|v| v.as_str())
                        .unwrap_or("chat")
                        .to_string();

                    let context_window = m.get("contextWindow").and_then(|v| v.as_u64());
                    let max_tokens = m.get("maxTokens").and_then(|v| v.as_u64());
                    let reasoning = m.get("reasoning").and_then(|v| v.as_bool());

                    let mut thinking_info = None;
                    if let Some(th) = m.get("thinking") {
                        if !th.is_null() {
                            let mode = th
                                .get("mode")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());
                            let efforts = th.get("efforts").and_then(|v| v.as_array()).map(|arr| {
                                arr.iter()
                                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                    .collect()
                            });
                            thinking_info = Some(ModelThinkingInfo { mode, efforts });
                        }
                    }

                    let input = m.get("input").and_then(|v| v.as_array()).map(|arr| {
                        arr.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    });

                    let mut cost_info = None;
                    if let Some(c) = m.get("cost") {
                        cost_info = Some(ModelCost {
                            input: c.get("input").and_then(|v| v.as_f64()),
                            output: c.get("output").and_then(|v| v.as_f64()),
                            cache_read: c.get("cacheRead").and_then(|v| v.as_f64()),
                            cache_write: c.get("cacheWrite").and_then(|v| v.as_f64()),
                        });
                    }

                    catalog.push(ModelDto {
                        id,
                        name,
                        provider,
                        selector,
                        kind,
                        context_window,
                        max_tokens,
                        reasoning,
                        thinking: thinking_info,
                        input,
                        cost: cost_info,
                        is_custom: false,
                    });
                }
            }
        }
    }

    Ok((catalog, opened))
}

/// Base `models.db` parsata e tenuta in cache finche' l'impronta del database
/// (file principale e `-wal`) non cambia (PERF-020).
fn read_models_db_cached() -> Result<Vec<ModelDto>, String> {
    let fingerprint = db_fingerprint(get_db_path("models.db"));
    {
        let guard = CACHED_MODELS_DB
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        if let Some((cached, models)) = guard.as_ref() {
            if *cached == fingerprint {
                return Ok(models.clone());
            }
        }
    }
    let (parsed, opened) = read_models_db_uncached()?;
    if opened {
        *CACHED_MODELS_DB
            .lock()
            .unwrap_or_else(|poison| poison.into_inner()) = Some((fingerprint, parsed.clone()));
    }
    Ok(parsed)
}

fn read_cached_models_catalog_blocking() -> Result<Vec<ModelDto>, String> {
    let mut catalog = read_models_db_cached()?;
    let mut seen_selectors: std::collections::HashSet<String> =
        catalog.iter().map(|m| m.selector.clone()).collect();

    let agent = require_agent_dir()?;
    let custom_defs =
        read_custom_providers_paths(&agent.join("models.json"), &agent.join("models.yml"))?;
    for (provider_name, p_def) in custom_defs.providers {
        for m in p_def.models {
            let selector = format!("{}/{}", provider_name, m.id);
            if seen_selectors.contains(&selector) {
                continue;
            }
            seen_selectors.insert(selector.clone());

            catalog.push(custom_model_dto(&provider_name, selector, m));
        }
    }

    Ok(catalog)
}

async fn read_cached_models_catalog() -> Result<Vec<ModelDto>, String> {
    tokio::task::spawn_blocking(read_cached_models_catalog_blocking)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task get_models_catalog: {}", e),
                format!("get_models_catalog task: {}", e)
            )
        })?
}

fn merge_live_into_catalog(catalog: &mut Vec<ModelDto>, live: &[ModelDto]) {
    let mut catalog_map: HashMap<String, usize> = catalog
        .iter()
        .enumerate()
        .map(|(i, m)| (m.selector.clone(), i))
        .collect();

    for live_m in live {
        if let Some(&idx) = catalog_map.get(&live_m.selector) {
            let existing = &mut catalog[idx];
            existing.kind = live_m.kind.clone();
            if existing.name.is_empty() || existing.name == existing.id {
                existing.name = live_m.name.clone();
            }
            if existing.cost.is_none() {
                existing.cost = live_m.cost.clone();
            }
            if existing.context_window.is_none() {
                existing.context_window = live_m.context_window;
            }
            if existing.max_tokens.is_none() {
                existing.max_tokens = live_m.max_tokens;
            }
        } else {
            catalog_map.insert(live_m.selector.clone(), catalog.len());
            catalog.push(live_m.clone());
        }
    }
}

#[command]
pub async fn get_models_catalog() -> Result<Vec<ModelDto>, String> {
    read_cached_models_catalog().await
}

fn custom_model_dto(provider: &str, selector: String, model: CustomModelDef) -> ModelDto {
    ModelDto {
        id: model.id,
        name: model.name,
        provider: provider.to_string(),
        selector,
        kind: "chat".to_string(),
        context_window: model.context_window,
        max_tokens: model.max_tokens,
        reasoning: model.reasoning,
        thinking: None,
        input: model.input,
        cost: None,
        is_custom: true,
    }
}

fn parse_available_models(stdout: &[u8]) -> Result<Vec<ModelDto>, String> {
    serde_json::from_slice::<AvailableModelsResponse>(stdout)
        .map(|response| response.models.into_iter().map(ModelDto::from).collect())
        .map_err(|error| {
            crate::tr!(
                format!("Risposta di `omp models --kind all --json` non valida: {}", error),
                format!("Invalid `omp models --kind all --json` response: {}", error)
            )
        })
}

/// `omp models --kind all --json`: nessuna rete, legge cache e definizioni locali.
pub(crate) fn run_omp_models_json() -> io::Result<std::process::Output> {
    let mut cmd = Command::new(crate::omp_ops::get_omp_binary());
    cmd.arg("models").arg("--kind").arg("all").arg("--json");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    crate::omp_ops::omp_capture(cmd)
}

async fn fetch_available_models_from_omp() -> Result<Vec<ModelDto>, String> {
    let output = tokio::task::spawn_blocking(run_omp_models_json).await.map_err(|error| {
        crate::tr!(
            format!("Esecuzione di `omp models --kind all --json` interrotta: {}", error),
            format!("`omp models --kind all --json` execution interrupted: {}", error)
        )
    })?
    .map_err(|error| {
        crate::tr!(
            format!("Avvio di `omp models --kind all --json` fallito: {}", error),
            format!("Failed to start `omp models --kind all --json`: {}", error)
        )
    })?;

    if !output.status.success() {
        return Err(crate::tr!(
            format!(
                "`omp models --kind all --json` e' terminato con errore: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ),
            format!(
                "`omp models --kind all --json` exited with an error: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            )
        ));
    }
    parse_available_models(&output.stdout)
}

#[derive(Clone, PartialEq, Eq)]
struct AvailableCatalogKey {
    agent_db: DbFingerprint,
    models_json: Option<FileFingerprint>,
    models_yml: Option<FileFingerprint>,
    config_yml: Option<FileFingerprint>,
}

fn available_catalog_key() -> AvailableCatalogKey {
    let agent_db = db_fingerprint(get_db_path("agent.db"));
    let agent = agent_dir();
    let models_json = agent
        .as_ref()
        .and_then(|dir| file_fingerprint(&dir.join("models.json")));
    let models_yml = agent
        .as_ref()
        .and_then(|dir| file_fingerprint(&dir.join("models.yml")));
    let config_yml = agent
        .as_ref()
        .and_then(|dir| file_fingerprint(&crate::setup::config_write_path(dir)));
    AvailableCatalogKey {
        agent_db,
        models_json,
        models_yml,
        config_yml,
    }
}

/// TTL breve: il catalogo live costa un processo `omp` e riflette credenziali
/// che possono cambiare fuori da Studio (PERF-020).
const AVAILABLE_CATALOG_TTL: Duration = Duration::from_secs(15);
type AvailableCatalog = Option<(Instant, AvailableCatalogKey, Vec<ModelDto>)>;

static AVAILABLE_CATALOG_CACHE: LazyLock<Mutex<AvailableCatalog>> = LazyLock::new(|| Mutex::new(None));
static AVAILABLE_CATALOG_FETCH: LazyLock<tokio::sync::Mutex<()>> =
    LazyLock::new(|| tokio::sync::Mutex::new(()));

fn cached_available_models(key: &AvailableCatalogKey) -> Option<Vec<ModelDto>> {
    let guard = AVAILABLE_CATALOG_CACHE
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    let (at, cached_key, models) = guard.as_ref()?;
    (at.elapsed() <= AVAILABLE_CATALOG_TTL && cached_key == key).then(|| models.clone())
}

/// Scarta il catalogo live: lo chiamano i comandi di refresh e le modifiche
/// a credenziali/provider custom (PERF-020).
pub fn invalidate_available_models_cache() {
    *AVAILABLE_CATALOG_CACHE
        .lock()
        .unwrap_or_else(|poison| poison.into_inner()) = None;
}

#[command]
pub async fn get_available_models_catalog() -> Result<Vec<ModelDto>, String> {
    let key = available_catalog_key();
    if let Some(models) = cached_available_models(&key) {
        return Ok(models);
    }
    // Single-flight: due richieste ravvicinate (Impostazioni e
    // `get_model_providers`) condividono un solo processo `omp models`.
    let _single_flight = AVAILABLE_CATALOG_FETCH.lock().await;
    let key = available_catalog_key();
    if let Some(models) = cached_available_models(&key) {
        return Ok(models);
    }
    let models = fetch_available_models_from_omp().await?;
    let sampled_at = Instant::now();
    *AVAILABLE_CATALOG_CACHE
        .lock()
        .unwrap_or_else(|poison| poison.into_inner()) = Some((sampled_at, key, models.clone()));
    Ok(models)
}

#[command]
pub async fn refresh_models_catalog() -> Result<Vec<ModelDto>, String> {
    let omp_path = crate::omp_ops::get_omp_binary();
    let _ = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&omp_path);
        cmd.arg("models").arg("refresh");

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        crate::omp_ops::omp_capture(cmd)
    })
    .await;
    *CACHED_MODELS_DB
        .lock()
        .unwrap_or_else(|poison| poison.into_inner()) = None;
    invalidate_available_models_cache();
    get_models_catalog().await
}

#[command]
pub async fn refresh_model_provider(provider_id: Option<String>) -> Result<Vec<ModelDto>, String> {
    // `omp models refresh` e' sempre globale: la CLI espone solo
    // `ls|find|refresh|<provider>` come azione, non un refresh per singolo
    // provider. `provider_id` filtra quindi la lista restituita, non la
    // chiamata al binario.
    let catalog = refresh_models_catalog().await?;
    match provider_id {
        Some(provider) => Ok(catalog
            .into_iter()
            .filter(|model| model.provider == provider)
            .collect()),
        None => Ok(catalog),
    }
}

fn custom_providers_from_yaml(
    mapping: &serde_yaml::Mapping,
    path: &Path,
) -> Result<CustomProvidersFile, String> {
    serde_yaml::from_value(serde_yaml::Value::Mapping(mapping.clone())).map_err(|error| {
        crate::tr!(
            format!(
                "Struttura provider non valida in {}: {}",
                path.display(),
                error
            ),
            format!(
                "Invalid provider structure in {}: {}",
                path.display(),
                error
            )
        )
    })
}

fn json_mapping_to_yaml(
    mapping: serde_json::Map<String, serde_json::Value>,
    path: &Path,
) -> Result<serde_yaml::Mapping, String> {
    let value = serde_yaml::to_value(serde_json::Value::Object(mapping))
        .map_err(|error| {
            crate::tr!(
                format!("Conversione {}: {}", path.display(), error),
                format!("Conversion of {}: {}", path.display(), error)
            )
        })?;
    value.as_mapping().cloned().ok_or_else(|| {
        crate::tr!(
            format!("Struttura {} non valida (atteso dizionario)", path.display()),
            format!("Invalid structure in {} (expected a mapping)", path.display())
        )
    })
}

fn read_custom_providers_paths(
    json_path: &Path,
    yml_path: &Path,
) -> Result<CustomProvidersFile, String> {
    if let Some(mapping) = read_json_mapping(json_path)? {
        return serde_json::from_value(serde_json::Value::Object(mapping)).map_err(|error| {
            crate::tr!(
                format!(
                    "Struttura provider non valida in {}: {}",
                    json_path.display(),
                    error
                ),
                format!(
                    "Invalid provider structure in {}: {}",
                    json_path.display(),
                    error
                )
            )
        });
    }
    if let Some(mapping) = read_yaml_mapping(yml_path)? {
        return custom_providers_from_yaml(&mapping, yml_path);
    }
    Ok(CustomProvidersFile {
        providers: HashMap::new(),
    })
}

fn copy_yaml_fields(
    target: &mut serde_yaml::Mapping,
    source: &serde_yaml::Mapping,
    fields: &[&str],
) {
    for field in fields {
        let key = yaml_key(field);
        // `null` da un'altra macchina (o da un campo svuotato) non e' un valore:
        // omp lo rifiuterebbe e una chiave redatta cancellerebbe il segreto locale.
        if let Some(value) = source.get(&key).filter(|value| !value.is_null()) {
            target.insert(key, value.clone());
        }
    }
}

fn merge_provider_models(
    existing: Option<&serde_yaml::Value>,
    desired: &serde_yaml::Value,
    provider_name: &str,
) -> Result<serde_yaml::Value, String> {
    let desired_models = desired.as_sequence().ok_or_else(|| {
        crate::tr!(
            format!("Models provider {} non validi", provider_name),
            format!("Invalid models for provider {}", provider_name)
        )
    })?;
    let existing_models: &[serde_yaml::Value] = match existing {
        Some(value) => value
            .as_sequence()
            .ok_or_else(|| {
                crate::tr!(
                    format!("Models provider {} non validi", provider_name),
                    format!("Invalid models for provider {}", provider_name)
                )
            })?
            .as_slice(),
        None => &[],
    };
    let mut merged = Vec::with_capacity(desired_models.len());

    for desired_model in desired_models {
        let desired_mapping = desired_model.as_mapping().ok_or_else(|| {
            crate::tr!(
                format!("Modello provider {} non valido", provider_name),
                format!("Invalid model for provider {}", provider_name)
            )
        })?;
        let id = desired_mapping
            .get(yaml_key("id"))
            .and_then(serde_yaml::Value::as_str)
            .ok_or_else(|| {
                crate::tr!(
                    format!("Modello provider {} senza id", provider_name),
                    format!("Model for provider {} without an id", provider_name)
                )
            })?;
        let mut model_mapping = match existing_models
            .iter()
            .filter_map(serde_yaml::Value::as_mapping)
            .find(|mapping| {
                mapping
                    .get(yaml_key("id"))
                    .and_then(serde_yaml::Value::as_str)
                    == Some(id)
            }) {
            Some(mapping) => mapping.clone(),
            None => serde_yaml::Mapping::new(),
        };
        copy_yaml_fields(
            &mut model_mapping,
            desired_mapping,
            &[
                "id",
                "name",
                "contextWindow",
                "maxTokens",
                "reasoning",
                "input",
            ],
        );
        let input_key = yaml_key("input");
        if model_mapping
            .get(&input_key)
            .and_then(serde_yaml::Value::as_sequence)
            .is_some_and(|input| input.is_empty())
        {
            model_mapping.remove(&input_key);
        }
        merged.push(serde_yaml::Value::Mapping(model_mapping));
    }

    Ok(serde_yaml::Value::Sequence(merged))
}

fn merge_custom_providers(
    root: &mut serde_yaml::Mapping,
    data: &CustomProvidersFile,
) -> Result<(), String> {
    let desired = serde_yaml::to_value(data)
        .map_err(|error| serialization_error("provider", error))?;
    let desired_root = desired.as_mapping().ok_or_else(|| {
        crate::tr!(
            "Serializzazione provider non valida",
            "Invalid provider serialization"
        )
        .to_string()
    })?;
    let desired_providers = desired_root
        .get(yaml_key("providers"))
        .and_then(serde_yaml::Value::as_mapping)
        .ok_or_else(|| {
            crate::tr!(
                "Serializzazione providers non valida",
                "Invalid providers serialization"
            )
            .to_string()
        })?;

    let providers_key = yaml_key("providers");
    let existing_providers = match root.get(&providers_key) {
        Some(value) => value
            .as_mapping()
            .ok_or_else(|| {
                crate::tr!(
                    "Campo providers non valido (atteso dizionario)",
                    "Invalid providers field (expected a mapping)"
                )
                .to_string()
            })?
            .clone(),
        None => serde_yaml::Mapping::new(),
    };
    let mut merged_providers = serde_yaml::Mapping::new();

    for (provider_key, desired_provider) in desired_providers {
        let provider_name = provider_key.as_str().ok_or_else(|| {
            crate::tr!("Nome provider non valido", "Invalid provider name").to_string()
        })?;
        let desired_mapping = desired_provider.as_mapping().ok_or_else(|| {
            crate::tr!(
                format!("Provider {} non valido", provider_name),
                format!("Invalid provider {}", provider_name)
            )
        })?;
        let mut provider_mapping = match existing_providers.get(provider_key) {
            Some(value) => value.as_mapping().cloned().ok_or_else(|| {
                crate::tr!(
                    format!("Provider {} non valido", provider_name),
                    format!("Invalid provider {}", provider_name)
                )
            })?,
            None => serde_yaml::Mapping::new(),
        };
        // Passare a «senza chiave» toglie quella vecchia: tiene pero' cio' che
        // il file aveva gia' con lo stesso schema, perche' una chiave redatta
        // non deve cancellare un segreto locale (RV-L1).
        let was_none = provider_mapping
            .get(yaml_key("auth"))
            .and_then(serde_yaml::Value::as_str)
            == Some("none");
        let now_none = desired_mapping
            .get(yaml_key("auth"))
            .and_then(serde_yaml::Value::as_str)
            == Some("none");
        copy_yaml_fields(
            &mut provider_mapping,
            desired_mapping,
            &["baseUrl", "apiKey", "api", "auth", "discovery"],
        );
        if now_none && !was_none {
            provider_mapping.remove(yaml_key("apiKey"));
        }
        // Conserva chiavi extra non gestite da Studio (es. timeout, headers) per non troncare config manuali.
        for (k, v) in desired_mapping {
            let ks = k.as_str().unwrap_or("");
            if ![
                "baseUrl",
                "apiKey",
                "api",
                "auth",
                "discovery",
                "models",
                // Campo solo dell'interfaccia: non deve finire in `models.yml`.
                "hasApiKey",
            ]
            .contains(&ks)
                && !provider_mapping.contains_key(k)
            {
                provider_mapping.insert(k.clone(), v.clone());
            }
        }
        let models_key = yaml_key("models");
        let desired_models = desired_mapping.get(&models_key).ok_or_else(|| {
            crate::tr!(
                format!("Provider {} senza models", provider_name),
                format!("Provider {} without models", provider_name)
            )
        })?;
        let models = merge_provider_models(
            provider_mapping.get(&models_key),
            desired_models,
            provider_name,
        )?;
        provider_mapping.insert(models_key, models);
        merged_providers.insert(
            provider_key.clone(),
            serde_yaml::Value::Mapping(provider_mapping),
        );
    }

    root.insert(providers_key, serde_yaml::Value::Mapping(merged_providers));
    Ok(())
}

fn save_custom_providers_paths(
    json_path: &Path,
    yml_path: &Path,
    data: &CustomProvidersFile,
) -> Result<(), String> {
    let _guard = mutation_lock()?;
    let json_mapping = read_json_mapping(json_path)?;
    let yaml_mapping = read_yaml_mapping(yml_path)?;

    let json_yaml = json_mapping
        .map(|mapping| json_mapping_to_yaml(mapping, json_path))
        .transpose()?;
    if let Some(mapping) = &json_yaml {
        custom_providers_from_yaml(mapping, json_path)?;
    }
    if let Some(mapping) = &yaml_mapping {
        custom_providers_from_yaml(mapping, yml_path)?;
    }

    let mut json_root = match (&json_yaml, &yaml_mapping) {
        (Some(mapping), _) | (None, Some(mapping)) => mapping.clone(),
        (None, None) => serde_yaml::Mapping::new(),
    };
    let mut yaml_root = match (&yaml_mapping, &json_yaml) {
        (Some(mapping), _) | (None, Some(mapping)) => mapping.clone(),
        (None, None) => serde_yaml::Mapping::new(),
    };
    merge_custom_providers(&mut json_root, data)?;
    merge_custom_providers(&mut yaml_root, data)?;

    let json_value = serde_json::to_value(serde_yaml::Value::Mapping(json_root))
        .map_err(|error| serialization_error(json_path.display(), error))?;
    let json = serde_json::to_vec_pretty(&json_value)
        .map_err(|error| serialization_error(json_path.display(), error))?;
    let yaml = serde_yaml::to_string(&serde_yaml::Value::Mapping(yaml_root))
        .map_err(|error| serialization_error(yml_path.display(), error))?;

    atomic_write(json_path, &json)?;
    atomic_write(yml_path, yaml.as_bytes())
}

/// Indirizzo dell'elenco modelli di un server proprio. Nei server Anthropic la
/// base di omp non comprende `/v1`.
fn server_models_url(base_url: &str, api: &str) -> Result<String, String> {
    let base = base_url.trim().trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err(crate::tr!(
            "L'indirizzo deve iniziare con http:// o https://",
            "The address must start with http:// or https://"
        )
        .to_string());
    }
    Ok(if api == "anthropic-messages" && !base.ends_with("/v1") {
        format!("{base}/v1/models")
    } else {
        format!("{base}/models")
    })
}

/// Id dei modelli da una risposta `{data:[{id}]}` (OpenAI, Anthropic) o
/// `{models:[{name}]}` (Ollama nativo).
fn server_model_ids(body: &serde_json::Value) -> Vec<String> {
    let list = body
        .get("data")
        .or_else(|| body.get("models"))
        .and_then(serde_json::Value::as_array);
    let mut ids: Vec<String> = list
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            entry
                .get("id")
                .or_else(|| entry.get("name"))
                .and_then(serde_json::Value::as_str)
        })
        .map(str::to_string)
        .collect();
    ids.sort();
    ids.dedup();
    ids
}

/// Cerca i modelli di un server proprio (Ollama, LM Studio o altro). La chiave
/// viaggia solo nell'intestazione della richiesta, mai in processi o log.
#[command]
pub async fn probe_model_server(
    base_url: String,
    api: String,
    api_key: Option<String>,
) -> Result<Vec<String>, String> {
    let url = server_models_url(&base_url, &api)?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|error| error.to_string())?;
    let mut request = client.get(&url).header("Accept", "application/json");
    if let Some(key) = api_key.as_deref().map(str::trim).filter(|key| !key.is_empty()) {
        request = if api == "anthropic-messages" {
            request
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01")
        } else {
            request.bearer_auth(key)
        };
    }
    let response = request.send().await.map_err(|error| {
        crate::tr!(
            format!("Il server non risponde: {}", error.without_url()),
            format!("The server does not answer: {}", error.without_url())
        )
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(crate::tr!(
            format!("Il server ha risposto {status}"),
            format!("The server answered {status}")
        ));
    }
    let body: serde_json::Value = response.json().await.map_err(|_| {
        crate::tr!(
            "La risposta non è un elenco di modelli",
            "The answer is not a list of models"
        )
        .to_string()
    })?;
    Ok(server_model_ids(&body))
}

#[command]
pub async fn get_custom_providers() -> Result<CustomProvidersFile, String> {
    tokio::task::spawn_blocking(|| {
        let agent = require_agent_dir()?;
        read_custom_providers_paths(&agent.join("models.json"), &agent.join("models.yml"))
    })
    .await
    .map_err(|e| task_error("get_custom_providers", e))?
}

#[command]
pub async fn save_custom_providers(data: CustomProvidersFile) -> Result<(), String> {
    let result = tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        save_custom_providers_paths(&agent.join("models.json"), &agent.join("models.yml"), &data)
    })
    .await
    .map_err(|e| task_error("save_custom_providers", e))?;
    invalidate_available_models_cache();
    result
}

fn remove_custom_provider_from_root(root: &mut serde_yaml::Mapping, provider: &str) -> bool {
    match root.get_mut(yaml_key("providers")) {
        Some(serde_yaml::Value::Mapping(providers)) => {
            providers.remove(yaml_key(provider)).is_some()
        }
        _ => false,
    }
}

/// Toglie un provider da `models.yml` e `models.json` (disconnessione dalla
/// sezione dei gratuiti). Scrive solo i file che lo contenevano davvero.
fn remove_custom_provider_paths(
    json_path: &Path,
    yml_path: &Path,
    provider: &str,
) -> Result<(), String> {
    let _guard = mutation_lock()?;
    let json_mapping = read_json_mapping(json_path)?;
    let yaml_mapping = read_yaml_mapping(yml_path)?;

    if let Some(mapping) = json_mapping {
        let mut root = json_mapping_to_yaml(mapping, json_path)?;
        // Una struttura non valida non viene toccata, come nel salvataggio.
        custom_providers_from_yaml(&root, json_path)?;
        if remove_custom_provider_from_root(&mut root, provider) {
            let value = serde_json::to_value(serde_yaml::Value::Mapping(root))
                .map_err(|error| serialization_error(json_path.display(), error))?;
            let bytes = serde_json::to_vec_pretty(&value)
                .map_err(|error| serialization_error(json_path.display(), error))?;
            atomic_write(json_path, &bytes)?;
        }
    }
    if let Some(mut root) = yaml_mapping {
        custom_providers_from_yaml(&root, yml_path)?;
        if remove_custom_provider_from_root(&mut root, provider) {
            write_yaml_mapping(yml_path, root)?;
        }
    }
    Ok(())
}

pub async fn remove_custom_provider(provider: String) -> Result<(), String> {
    let result = tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        remove_custom_provider_paths(&agent.join("models.json"), &agent.join("models.yml"), &provider)
    })
    .await
    .map_err(|e| task_error("remove_custom_provider", e))?;
    invalidate_available_models_cache();
    result
}

/// Credenziali **attive** in `agent.db`: `disabled_cause` valorizzato indica
/// una credenziale spenta (disconnessa dall'utente o marcata non valida da
/// `omp`), che non puo' autenticare nulla e non deve far risultare attivo il
/// suo provider.
fn active_credentials(conn: &Connection) -> Result<Vec<AuthCredentialRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT provider, credential_type FROM auth_credentials WHERE disabled_cause IS NULL",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(AuthCredentialRow {
                provider: row.get(0)?,
                credential_type: row.get(1)?,
            })
        })
        .map_err(|e| e.to_string())?;

    Ok(rows.flatten().collect())
}

/// Come `active_credentials`, sul database reale. Uso interno di
/// `get_role_suggestions`: la GUI legge gli stessi dati, piu' ricchi, da
/// `get_model_providers` (conteggi per provider) e `get_auth_accounts`
/// (singoli account, spenti compresi, per mostrarne lo stato).
fn read_active_credentials() -> Result<Vec<AuthCredentialRow>, String> {
    active_credentials(&open_readonly_db("agent.db")?)
}

/// Metadati identificativi ricavati da `identity_key` (mai un segreto: e'
/// solo una chiave di deduplica leggibile scritta da `omp`), nelle forme
/// osservate `email:...`, `account:...|org:...`, `org:...`, `project:...`.
#[derive(Debug, Default, Clone)]
struct IdentityKeyFields {
    email: Option<String>,
    account_id: Option<String>,
    org_id: Option<String>,
}

fn parse_identity_key(identity_key: &str) -> IdentityKeyFields {
    let mut fields = IdentityKeyFields::default();
    for segment in identity_key.split('|') {
        let Some((key, value)) = segment.trim().split_once(':') else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        match key.trim() {
            "email" if fields.email.is_none() => fields.email = Some(value.to_string()),
            "account" if fields.account_id.is_none() => fields.account_id = Some(value.to_string()),
            "org" | "organization" if fields.org_id.is_none() => {
                fields.org_id = Some(value.to_string())
            }
            // Nessun campo dedicato per un identificativo di progetto (GCP e
            // simili): resta comunque l'identita' dell'account sul provider.
            "project" if fields.account_id.is_none() => fields.account_id = Some(value.to_string()),
            _ => {}
        }
    }
    fields
}

/// Legge la prima chiave presente tra varie forme lecite di un oggetto JSON
/// e ne restituisce il valore stringa, mai vuoto. Usata solo su campi non
/// segreti (email, id account/org, piano, hint di provenienza): le chiavi
/// del token (`access`, `refresh`, `key`, ...) non vengono mai lette qui.
fn extract_json_string(data: &serde_json::Value, keys: &[&str]) -> Option<String> {
    let obj = data.as_object()?;
    keys.iter().find_map(|key| {
        obj.get(*key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    })
}

#[allow(clippy::too_many_arguments)]
fn build_auth_account_dto(
    id: i64,
    provider: String,
    credential_type: String,
    identity_key: Option<String>,
    disabled_cause: Option<String>,
    data: &str,
    created_at: Option<i64>,
    updated_at: Option<i64>,
) -> AuthAccountDto {
    let identity_fields = identity_key
        .as_deref()
        .map(parse_identity_key)
        .unwrap_or_default();
    // Il payload puo' non essere JSON valido (schema futuro/estensioni): un
    // parsing fallito non deve mai far fallire la lista degli account, resta
    // solo senza i metadati opzionali.
    let data_json = serde_json::from_str::<serde_json::Value>(data).ok();

    let email = identity_fields.email.or_else(|| {
        data_json
            .as_ref()
            .and_then(|d| extract_json_string(d, &["email", "userEmail", "user_email"]))
    });
    let account_id = identity_fields.account_id.or_else(|| {
        data_json
            .as_ref()
            .and_then(|d| extract_json_string(d, &["accountId", "account_id", "userId", "user_id"]))
    });
    let org_id = identity_fields.org_id.or_else(|| {
        data_json.as_ref().and_then(|d| {
            extract_json_string(d, &["orgId", "org_id", "organizationId", "organization_id"])
        })
    });
    let org_name = data_json.as_ref().and_then(|d| {
        extract_json_string(
            d,
            &[
                "orgName",
                "org_name",
                "organizationName",
                "organization_name",
            ],
        )
    });
    let plan = data_json
        .as_ref()
        .and_then(|d| extract_json_string(d, &["plan", "planType", "plan_type", "subscription"]));

    AuthAccountDto {
        id,
        provider,
        credential_type,
        identity_key,
        email,
        account_id,
        org_id,
        org_name,
        plan,
        disabled_cause,
        has_credential: true,
        created_at,
        updated_at,
    }
}

fn canonical_provider_id(provider: &str) -> &str {
    match provider {
        "openai-codex-device" => "openai-codex",
        "zai-coding-plan" => "zai",
        _ => provider,
    }
}

#[command]
pub async fn get_auth_accounts(provider_id: Option<String>) -> Result<Vec<AuthAccountDto>, String> {
    tokio::task::spawn_blocking(move || {
        let conn = open_readonly_db("agent.db")?;
        // Alias-aware: se il filtro e' l'alias storico, cerca anche il canonical.
        let normalized = provider_id.as_deref().map(canonical_provider_id).map(str::to_string);
        let alias_needs = provider_id.as_deref().zip(normalized.as_deref()).is_some_and(|(a, b)| a != b);
        let mut stmt = conn
            .prepare(
                "SELECT id, provider, credential_type, identity_key, disabled_cause, data, created_at, updated_at \
                 FROM auth_credentials WHERE ?1 IS NULL OR provider = ?1 OR (?2 = 1 AND provider = ?3) ORDER BY provider, id",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(rusqlite::params![provider_id, i32::from(alias_needs), normalized], |row| {
                let id: i64 = row.get(0)?;
                let provider: String = row.get(1)?;
                let credential_type: String = row.get(2)?;
                let identity_key: Option<String> = row.get(3)?;
                let disabled_cause: Option<String> = row.get(4)?;
                let data: String = row.get(5)?;
                let created_at: Option<i64> = row.get(6)?;
                let updated_at: Option<i64> = row.get(7)?;
                Ok((
                    id,
                    provider,
                    credential_type,
                    identity_key,
                    disabled_cause,
                    data,
                    created_at,
                    updated_at,
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for row in rows {
            let (
                id,
                provider,
                credential_type,
                identity_key,
                disabled_cause,
                data,
                created_at,
                updated_at,
            ) = row.map_err(|e| e.to_string())?;
            list.push(build_auth_account_dto(
                id,
                provider,
                credential_type,
                identity_key,
                disabled_cause,
                &data,
                created_at,
                updated_at,
            ));
        }
        Ok(list)
    })
    .await
    .map_err(|e| task_error("get_auth_accounts", e))?
}

#[command]
pub async fn remove_auth_account(provider: String, credential_id: i64) -> Result<(), String> {
    let result = tokio::task::spawn_blocking(move || {
        let conn = open_readwrite_db("agent.db")?;
        let target = canonical_provider_id(&provider).to_string();
        // Prova canonical + originale + alias inverso per i buggati storici.
        let aliases: Vec<String> = {
            let mut v = vec![target.clone()];
            if provider != target { v.push(provider.clone()); }
            for (alias, canon) in [("openai-codex-device", "openai-codex"), ("zai-coding-plan", "zai")] {
                if canon == target && alias != provider { v.push(alias.to_string()); }
            }
            v
        };
        let mut last_err = String::new();
        for cand in aliases {
            let changed = conn
                .execute(
                    "UPDATE auth_credentials SET disabled_cause = ?1, updated_at = CAST(strftime('%s','now') AS INTEGER) \
                     WHERE id = ?2 AND provider = ?3",
                    rusqlite::params!["deleted by user", credential_id, cand],
                )
                .map_err(|e| {
                    crate::tr!(
                        format!("Rimozione credenziale: {}", e),
                        format!("Removing credential: {}", e)
                    )
                })?;
            if changed > 0 { return Ok(()); }
            last_err = cand;
        }
        Err(crate::tr!(
            format!(
                "Nessuna credenziale con id {} per il provider '{}' (tentati: {})",
                credential_id, provider, last_err
            ),
            format!(
                "No credential with id {} for provider '{}' (tried: {})",
                credential_id, provider, last_err
            )
        ))
    })
    .await
    .map_err(|e| task_error("remove_auth_account", e))?;
    invalidate_available_models_cache();
    result
}

/// Nome leggibile dei provider curati da Studio, allineato a
/// `KNOWN_BUILTIN_PROVIDERS` in `ProvidersTab.svelte`. Chi non compare qui ma
/// esiste nel catalogo o nel database credenziali e' un plugin scoperto a
/// runtime da `omp`, non un provider curato da Studio.
const BUILTIN_PROVIDER_NAMES: &[(&str, &str)] = &[
    ("anthropic", "Anthropic Claude"),
    ("openai-codex", "OpenAI Codex"),
    ("google-antigravity", "Google Antigravity"),
    ("antigravity-cli", "Google Antigravity (CLI)"),
    ("kiro", "Kiro"),
    ("opencode-go", "OpenCode Go"),
    ("opencode-zen", "OpenCode Zen"),
    ("perplexity", "Perplexity Search"),
    ("cerebras", "Cerebras"),
    ("tavily", "Tavily Search"),
    ("ollama-cloud", "Ollama Cloud"),
    ("ollama", "Ollama (Local)"),
    ("openrouter", "OpenRouter"),
    ("cursor", "Cursor AI"),
    ("devin", "Devin AI"),
    ("groq", "Groq LPU"),
    ("mistral", "Mistral AI"),
    ("xai", "xAI Grok"),
    ("zai", "Zhipu AI (GLM)"),
    ("llama.cpp", "llama.cpp (Local)"),
    ("lm-studio", "LM Studio (Local)"),
];

/// Nomi leggibili di plugin conosciuti ma non curati staticamente (registrati
/// da `omp` a runtime, non da Studio). Solo cosmetica: un plugin assente da
/// questa lista resta comunque "plugin", solo con un nome ricavato dall'id.
const PLUGIN_PROVIDER_NAMES: &[(&str, &str)] = &[
    ("commandcode", "Command Code"),
    ("tokenrouter", "TokenRouter"),
    ("xkiro", "Xkiro"),
];

fn humanize_provider_id(id: &str) -> String {
    id.split(['-', '_'])
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub(crate) fn provider_display_name(id: &str, is_custom: bool) -> String {
    if is_custom {
        return humanize_provider_id(id);
    }
    if let Some((_, name)) = BUILTIN_PROVIDER_NAMES.iter().find(|(bid, _)| *bid == id) {
        return (*name).to_string();
    }
    if let Some((_, name)) = PLUGIN_PROVIDER_NAMES.iter().find(|(bid, _)| *bid == id) {
        return (*name).to_string();
    }
    humanize_provider_id(id)
}

#[derive(Debug, Default, Clone)]
struct ProviderAccountAggregate {
    total: usize,
    has_oauth: bool,
    origin: Option<String>,
}

fn extract_credential_source(data: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(data)
        .ok()
        .and_then(|value| extract_json_string(&value, &["source"]))
}

/// Aggrega le credenziali **attive** per provider (`disabled_cause IS NULL`:
/// una credenziale disconnessa o scaduta non rende configurato il provider).
/// Legge la colonna `data` solo per capire come e' stata ottenuta una
/// `api_key` (`source: "env"` vs interattiva); nessun campo estratto qui
/// attraversa mai un DTO verso il frontend.
fn provider_account_aggregates(conn: &Connection) -> HashMap<String, ProviderAccountAggregate> {
    let mut aggregates: HashMap<String, ProviderAccountAggregate> = HashMap::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT provider, credential_type, data FROM auth_credentials WHERE disabled_cause IS NULL",
    ) else {
        return aggregates;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        let provider: String = row.get(0)?;
        let credential_type: String = row.get(1)?;
        let data: String = row.get(2)?;
        Ok((provider, credential_type, data))
    }) else {
        return aggregates;
    };

    for (provider, credential_type, data) in rows.flatten() {
        // La stessa tabella ospita anche le credenziali OAuth dei server MCP
        // (chiave "mcp_oauth:profile:..."): non sono provider di modelli.
        if provider.contains(':') {
            continue;
        }
        let provider = canonical_provider_id(&provider).to_string();
        let entry = aggregates.entry(provider).or_default();
        entry.total += 1;
        if credential_type == "oauth" {
            entry.has_oauth = true;
            entry.origin = Some("oauth".to_string());
        } else if entry.origin.as_deref() != Some("oauth") {
            let is_env = extract_credential_source(&data).as_deref() == Some("env");
            entry.origin = Some(if is_env { "env" } else { "api_key" }.to_string());
        }
    }
    aggregates
}

/// Come `provider_account_aggregates`, sul database reale. Fallisce in
/// silenzio (mappa vuota) se `agent.db` manca o non e' leggibile: la lista
/// provider resta comunque utile senza lo stato delle credenziali.
fn read_provider_account_aggregates() -> HashMap<String, ProviderAccountAggregate> {
    match open_readonly_db("agent.db") {
        Ok(conn) => provider_account_aggregates(&conn),
        Err(_) => HashMap::new(),
    }
}

/// Catalogo live (`omp models --json`) arricchito dai provider custom, che
/// il comando `omp` non conosce. Se il binario non risponde ripiega sulla
/// cache locale (`get_models_catalog`), che li include gia'.
async fn build_provider_catalog() -> Vec<ModelDto> {
    match get_available_models_catalog().await {
        Ok(mut live) => {
            let mut seen: std::collections::HashSet<String> =
                live.iter().map(|m| m.selector.clone()).collect();
            if let Ok(custom_defs) = get_custom_providers().await {
                for (provider_name, provider_def) in custom_defs.providers {
                    for model in provider_def.models {
                        let selector = format!("{}/{}", provider_name, model.id);
                        if seen.insert(selector.clone()) {
                            live.push(custom_model_dto(&provider_name, selector, model));
                        }
                    }
                }
            }
            live
        }
        Err(_) => get_models_catalog().await.unwrap_or_default(),
    }
}

async fn build_providers_summary_with_catalog(
    catalog: &[ModelDto],
) -> Result<Vec<ProviderSummaryDto>, String> {
    let config = get_model_config(None)
        .await
        .unwrap_or_else(|_| default_model_config());
    let custom_defs = get_custom_providers()
        .await
        .unwrap_or_else(|_| CustomProvidersFile {
            providers: HashMap::new(),
        });
    let account_aggregates = read_provider_account_aggregates();
    let _ = crate::provider_auth::refresh_credentials();

    let mut model_counts: HashMap<String, usize> = HashMap::new();
    for model in catalog {
        *model_counts.entry(model.provider.clone()).or_insert(0) += 1;
    }

    let mut provider_ids: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    provider_ids.extend(BUILTIN_PROVIDER_NAMES.iter().map(|(id, _)| id.to_string()));
    provider_ids.extend(custom_defs.providers.keys().cloned());
    provider_ids.extend(model_counts.keys().cloned());
    provider_ids.extend(account_aggregates.keys().cloned());

    let mut summaries: Vec<ProviderSummaryDto> = provider_ids
        .into_iter()
        .map(|id| {
            let is_custom = custom_defs.providers.contains_key(&id);
            let aggregate = account_aggregates.get(&id);
            let account_count = aggregate.map(|a| a.total).unwrap_or(0);
            let has_oauth = aggregate.map(|a| a.has_oauth).unwrap_or(false);
            let auth_origin = aggregate.and_then(|a| a.origin.clone()).or(if is_custom {
                Some("custom".to_string())
            } else {
                None
            });
            let source = if is_custom {
                "custom"
            } else if BUILTIN_PROVIDER_NAMES.iter().any(|(bid, _)| *bid == id) {
                "builtin"
            } else {
                "plugin"
            };
            let configured = account_count > 0 || is_custom || crate::provider_auth::has_configured_credentials(&id);
            let authentication = crate::provider_auth::provider_authentication(&id, configured);

            ProviderSummaryDto {
                name: provider_display_name(&id, is_custom),
                source: source.to_string(),
                enabled: !config.disabled_providers.contains(&id),
                configured,
                auth_origin,
                available_model_count: model_counts.get(&id).copied().unwrap_or(0),
                account_count,
                has_oauth,
                is_custom,
                id,
                authentication,
            }
        })
        .collect();

    summaries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(summaries)
}

#[command]
pub async fn get_model_providers() -> Result<Vec<ProviderSummaryDto>, String> {
    let catalog = build_provider_catalog().await;
    build_providers_summary_with_catalog(&catalog).await
}

/// Estrae il template della famiglia e i numeri di versione/data da un model_id
fn parse_model_signature(model_id: &str) -> (String, Vec<f64>, Option<u64>) {
    let mut clean_id = model_id.trim().to_string();

    // Cerca date nel formato YYYYMMDD o YYYY-MM-DD o @YYYYMMDD
    let mut date_val = None;
    let date_pos = clean_id
        .find('@')
        .or_else(|| clean_id.find("-202"))
        .or_else(|| clean_id.find("_202"));
    if let Some(pos) = date_pos {
        let digits: String = clean_id[pos + 1..]
            .chars()
            .filter(|c| c.is_ascii_digit())
            .take(8)
            .collect();
        if digits.len() == 8 {
            date_val = digits.parse::<u64>().ok();
        }
        clean_id.truncate(pos);
    }

    let mut template_parts = Vec::new();
    let mut versions = Vec::new();

    let tokens: Vec<&str> = clean_id.split(['-', '_']).collect();
    for (i, t) in tokens.iter().enumerate() {
        if i > 0 {
            template_parts.push("-");
        }

        let mut candidate = *t;
        let mut prefix = "";
        if (candidate.starts_with('v') || candidate.starts_with('V'))
            && candidate.len() > 1
            && candidate[1..]
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_digit())
        {
            prefix = "v";
            candidate = &candidate[1..];
        } else if (candidate.starts_with('k') || candidate.starts_with('K'))
            && candidate.len() > 1
            && candidate[1..]
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_digit())
        {
            prefix = "k";
            candidate = &candidate[1..];
        }

        let is_version = !candidate.is_empty()
            && candidate
                .split('.')
                .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()));

        if is_version {
            for part in candidate.split('.') {
                if let Ok(n) = part.parse::<f64>() {
                    versions.push(n);
                }
            }
            template_parts.push(if !prefix.is_empty() {
                if prefix == "v" {
                    "v{V}"
                } else {
                    "k{V}"
                }
            } else {
                "{V}"
            });
        } else {
            template_parts.push(t);
        }
    }

    (template_parts.concat(), versions, date_val)
}

fn normalize_family_template(tpl: &str) -> String {
    let mut s = tpl.to_string();
    while s.contains("{V}-{V}") {
        s = s.replace("{V}-{V}", "{V}");
    }
    let trimmed = s
        .trim_end_matches("-preview")
        .trim_end_matches("-exp")
        .trim_end_matches("-latest");
    trimmed.to_string()
}

fn is_version_newer(
    ver_a: &[f64],
    date_a: Option<u64>,
    ver_b: &[f64],
    date_b: Option<u64>,
) -> bool {
    // 1. La versione numerica (semver) ha la precedenza assoluta sulla data di snapshot
    if !ver_a.is_empty() && !ver_b.is_empty() {
        for (a, b) in ver_a.iter().zip(ver_b.iter()) {
            if b > a {
                return true;
            } else if b < a {
                return false;
            }
        }
        if ver_b.len() > ver_a.len() {
            if ver_b[ver_a.len()..].iter().any(|&x| x > 0.0) {
                return true;
            }
        } else if ver_a.len() > ver_b.len() && ver_a[ver_b.len()..].iter().any(|&x| x > 0.0) {
            return false;
        }

        // Se le versioni numeriche sono identiche, confronta la data di snapshot
        if let (Some(da), Some(db)) = (date_a, date_b) {
            return db > da;
        }

        return false;
    }

    // 2. Se uno ha versione e l'altro no
    if ver_a.is_empty() && !ver_b.is_empty() {
        return true;
    }
    if !ver_a.is_empty() && ver_b.is_empty() {
        return false;
    }

    // 3. Se entrambi non hanno versioni numeriche ma hanno date
    if let (Some(da), Some(db)) = (date_a, date_b) {
        return db > da;
    }

    false
}

#[command]
pub async fn check_model_health(
    roles: Option<HashMap<String, String>>,
    fallback_chains: Option<HashMap<String, Vec<String>>>,
    refresh_catalog: Option<bool>,
    max_catalog_age_hours: Option<f64>,
) -> Result<ModelHealthReport, String> {
    // 1. Refresh condizionale del catalogo
    let should_refresh = if refresh_catalog == Some(true) {
        true
    } else if let Some(max_age) = max_catalog_age_hours {
        match catalog_age_hours() {
            Some(age) => age > max_age,
            None => true,
        }
    } else {
        false
    };

    if should_refresh {
        let _ = refresh_models_catalog().await;
    }

    // Un solo snapshot auth raccoglie gli esiti reali, incluso il login di Command Code.
    let _ = crate::provider_auth::refresh_auth_snapshot().await;

    // 2. Lettura sorgenti: singola invocazione CLI per i modelli live
    let (available_models, catalog_error) = match get_available_models_catalog().await {
        Ok(models) => (Some(models), None),
        Err(err) => (None, Some(err)),
    };

    // Catalogo unificato: cache locale + modelli live se disponibili
    let mut catalog = read_cached_models_catalog().await?;
    if let Some(live) = &available_models {
        merge_live_into_catalog(&mut catalog, live);
    }

    // Provider summary costruito dallo snapshot di catalogo gia ottenuto, evitando CLI ripetute
    let providers_summary = build_providers_summary_with_catalog(&catalog).await?;

    // 3. Risoluzione configurazione ruoli e catene di riserva
    let (roles_map, fallback_map) = if roles.as_ref().is_none_or(|r| r.is_empty())
        || fallback_chains.as_ref().is_none_or(|f| f.is_empty())
    {
        let config = get_model_config(None)
            .await
            .unwrap_or_else(|_| default_model_config());
        let r = match roles {
            Some(r) if !r.is_empty() => r,
            _ => config.model_roles,
        };
        let f = match fallback_chains {
            Some(f) if !f.is_empty() => f,
            _ => config.fallback_chains,
        };
        (r, f)
    } else {
        (roles.unwrap(), fallback_chains.unwrap())
    };

    // I ruoli dei modelli gratuiti li scrive e li valuta la loro sezione: qui
    // comparirebbero tutti come "non disponibili" e i loro fix riscriverebbero
    // il pool (FREE-004, FREE-015). Il referto li ignora.
    let (mut roles_map, mut fallback_map) = (roles_map, fallback_map);
    for role in crate::free_models::owned_roles() {
        roles_map.remove(*role);
        fallback_map.remove(*role);
    }

    let findings = evaluate_model_health(
        roles_map,
        fallback_map,
        &catalog,
        available_models.as_deref(),
        catalog_error.as_deref(),
        &providers_summary,
    );

    let checked_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let catalog_age_days = catalog_age_hours().map(|h| h / 24.0);

    Ok(ModelHealthReport {
        checked_at,
        catalog_age_days,
        catalog_error,
        findings,
    })
}

/// Valuta ruoli e catene di riserva contro sorgenti gia lette.
///
/// Puro: nessuna lettura di disco, catalogo o credenziali. Il referto
/// dipende solo dagli argomenti, quindi il comportamento e verificabile
/// senza dipendere dalla configurazione della macchina che esegue i test.
fn evaluate_model_health(
    roles_map: HashMap<String, String>,
    fallback_map: HashMap<String, Vec<String>>,
    catalog: &[ModelDto],
    available_models: Option<&[ModelDto]>,
    catalog_error: Option<&str>,
    providers_summary: &[ProviderSummaryDto],
) -> Vec<ModelFinding> {
    let known_selectors: std::collections::HashSet<String> =
        catalog.iter().map(|m| m.selector.clone()).collect();
    let catalog_by_selector: HashMap<&str, &ModelDto> =
        catalog.iter().map(|m| (m.selector.as_str(), m)).collect();
    let available_selectors: std::collections::HashSet<String> = available_models
        .map(|list| list.iter().map(|m| m.selector.clone()).collect())
        .unwrap_or_default();
    let available_by_selector: HashMap<&str, &ModelDto> = available_models
        .map(|list| list.iter().map(|m| (m.selector.as_str(), m)).collect())
        .unwrap_or_default();
    let providers_map: HashMap<String, &ProviderSummaryDto> = providers_summary
        .iter()
        .map(|p| (p.id.clone(), p))
        .collect();

    let mut slots = Vec::new();
    for (role, selector) in roles_map {
        slots.push((role, "primary".to_string(), None, selector));
    }
    for (role, chain) in fallback_map {
        for (i, selector) in chain.into_iter().enumerate() {
            slots.push((
                role.clone(),
                "fallback".to_string(),
                Some(i as u32),
                selector,
            ));
        }
    }

    let mut findings = Vec::new();

    for (role, kind, index, current_selector) in slots {
        let (base, current_thinking) =
            split_model_selector(&current_selector, Some(&known_selectors));
        let (current_provider, current_model_id) = match base.split_once('/') {
            Some((p, m)) => (p.to_string(), m.to_string()),
            None => (String::new(), base.clone()),
        };

        // Identifica se e' un modello del namespace `web` (ricerca) o specializzato
        let is_web = current_provider == "web";
        let model_kind = catalog_by_selector
            .get(base.as_str())
            .map(|m| m.kind.as_str())
            .or_else(|| available_by_selector.get(base.as_str()).map(|m| m.kind.as_str()))
            .unwrap_or(if is_web { "search" } else { "chat" });
        let is_specialized = is_web || model_kind != "chat";

        // Provider credenziali solo per provider non-web (web e' un namespace di ricerca di omp)
        let p_info = if is_web {
            None
        } else {
            providers_map.get(&current_provider)
        };
        let is_configured = p_info.is_some_and(|p| p.configured);
        let is_enabled = p_info.is_some_and(|p| p.enabled);
        let is_reauth_required =
            p_info.is_some_and(|p| p.authentication.status == "reauth_required");

        let failure = if is_web {
            // Per il namespace `web` (ricerca): verifica solo la disponibilita live del motore,
            // senza inferire o richiedere credenziali fittizie da account AI omonimi.
            if !available_selectors.contains(&base) {
                Some((
                    "info",
                    "unverified",
                    crate::tr!(
                        format!(
                            "Motore di ricerca '{}' non verificato nel catalogo live",
                            base
                        ),
                        format!("Search engine '{}' not verified in the live catalog", base)
                    ),
                ))
            } else {
                None
            }
        } else if p_info.is_some() && !is_enabled {
            Some((
                "warn",
                "provider_disabled",
                crate::tr!(
                    "Provider disabilitato nelle impostazioni",
                    "Provider disabled in settings"
                )
                .to_string(),
            ))
        } else if is_reauth_required {
            Some((
                "error",
                "provider_reauth_required",
                crate::tr!(
                    format!(
                        "Accesso da rinnovare per il provider {}: eseguire nuovamente il login",
                        p_info.map(|p| p.name.as_str()).unwrap_or(&current_provider)
                    ),
                    format!(
                        "Sign-in needs renewal for provider {}: log in again",
                        p_info.map(|p| p.name.as_str()).unwrap_or(&current_provider)
                    )
                ),
            ))
        } else if is_specialized {
            // I modelli locali e specializzati non richiedono necessariamente credenziali.
            if !available_selectors.contains(&base) {
                Some((
                    "info",
                    "unverified",
                    crate::tr!(
                        format!("Modello specializzato '{}' non verificato nel catalogo live", base),
                        format!("Specialized model '{}' not verified in the live catalog", base)
                    ),
                ))
            } else {
                None
            }
        } else if !is_configured {
            Some((
                "error",
                "provider_unconfigured",
                crate::tr!(
                    "Nessuna credenziale configurata per il provider",
                    "No credentials configured for the provider"
                )
                .to_string(),
            ))
        } else if !known_selectors.contains(&base) && !available_selectors.contains(&base) {
            // Modello chat non presente ne' nella cache ne' nei modelli live
            Some((
                "error",
                "removed",
                crate::tr!(
                    "Modello non piu presente nel catalogo del provider",
                    "Model no longer available in the provider catalog"
                )
                .to_string(),
            ))
        } else if catalog_error.is_none() && !available_selectors.contains(&base) {
            // Modello chat noto al catalogo ma non offerto dalle credenziali attive
            Some((
                "error",
                "not_offered",
                crate::tr!(
                    "Modello non offerto dalle credenziali attive",
                    "Model not offered by the active credentials"
                )
                .to_string(),
            ))
        } else {
            None
        };

        if let Some((severity, code, reason)) = failure {
            // Proposta di rimpiazzo per codici bloccanti tra i modelli disponibili dello stesso kind.
            // Nessun suggerimento di sostituzione per reauth_required o unverified
            let mut suggested_selector = None;
            let mut suggested_model_name = None;

            if code != "provider_reauth_required" && code != "unverified" {
                if let Some(avail) = available_models {
                    let (tpl_cur, _ver_cur, _date_cur) = parse_model_signature(&current_model_id);
                    let norm_cur = normalize_family_template(&tpl_cur);

                    let mut best_replacement: Option<(&ModelDto, Vec<f64>, Option<u64>)> = None;

                    for m in avail {
                        // Non sostituire con modelli di kind differente
                        if m.kind != model_kind {
                            continue;
                         }

                        let (tpl_cand, ver_cand, date_cand) = parse_model_signature(&m.id);
                        let norm_cand = normalize_family_template(&tpl_cand);
                        let is_same_family = tpl_cand == tpl_cur || norm_cand == norm_cur;

                        if !is_same_family {
                            continue;
                        }

                        let replace = match &best_replacement {
                            Some((best_m, best_ver, best_date)) => {
                                is_version_newer(best_ver, *best_date, &ver_cand, date_cand)
                                    || (!is_version_newer(&ver_cand, date_cand, best_ver, *best_date)
                                        && m.provider == current_provider
                                        && best_m.provider != current_provider)
                            }
                            None => true,
                        };
                        if replace {
                            best_replacement = Some((m, ver_cand, date_cand));
                        }
                    }

                    if let Some((repl_m, _, _)) = best_replacement {
                        let sel = match &current_thinking {
                            Some(th) => format!("{}:{}", repl_m.selector, th),
                            None => repl_m.selector.clone(),
                        };
                        suggested_selector = Some(sel);
                        suggested_model_name = Some(repl_m.name.clone());
                    }
                }
            }

            findings.push(ModelFinding {
                role,
                kind,
                index,
                current_selector,
                current_model_id,
                current_provider,
                current_thinking,
                severity: severity.to_string(),
                code: code.to_string(),
                reason,
                suggested_selector,
                suggested_model_name,
            });
            continue;
        }

        // Modello sano: ricerca eventuale aggiornamento di versione (stesso provider, stessa famiglia, stesso kind)
        let (tpl_cur, ver_cur, date_cur) = parse_model_signature(&current_model_id);
        let norm_cur = normalize_family_template(&tpl_cur);

        let mut best_upgrade: Option<(&ModelDto, Vec<f64>, Option<u64>)> = None;
        for m in catalog {
            if m.provider != current_provider
                || m.id == current_model_id
                || m.kind != model_kind
            {
                continue;
            }

            let (tpl_cand, ver_cand, date_cand) = parse_model_signature(&m.id);
            let norm_cand = normalize_family_template(&tpl_cand);
            let is_same_family = tpl_cand == tpl_cur || norm_cand == norm_cur;

            if is_same_family && is_version_newer(&ver_cur, date_cur, &ver_cand, date_cand) {
                if let Some((_, best_ver, best_date)) = &best_upgrade {
                    if is_version_newer(best_ver, *best_date, &ver_cand, date_cand) {
                        best_upgrade = Some((m, ver_cand, date_cand));
                    }
                } else {
                    best_upgrade = Some((m, ver_cand, date_cand));
                }
            }
        }

        if let Some((newer_m, _, _)) = best_upgrade {
            let suggested_selector = match &current_thinking {
                Some(th) => format!("{}:{}", newer_m.selector, th),
                None => newer_m.selector.clone(),
            };

            findings.push(ModelFinding {
                role,
                kind,
                index,
                current_selector,
                current_model_id,
                current_provider,
                current_thinking,
                severity: "info".to_string(),
                code: "upgrade".to_string(),
                reason: crate::tr!(
                    format!("Disponibile nuova versione: {}", newer_m.name),
                    format!("New version available: {}", newer_m.name)
                ),
                suggested_selector: Some(suggested_selector),
                suggested_model_name: Some(newer_m.name.clone()),
            });
        }
    }

    // Ordina: prima i bloccanti (severity != "info" && code != "upgrade"), poi per role, poi primary prima di fallback, poi per index
    findings.sort_by(|a, b| {
        let a_blocking = a.severity != "info" && a.code != "upgrade";
        let b_blocking = b.severity != "info" && b.code != "upgrade";
        b_blocking
            .cmp(&a_blocking)
            .then_with(|| a.role.cmp(&b.role))
            .then_with(|| {
                let a_is_primary = a.kind == "primary";
                let b_is_primary = b.kind == "primary";
                b_is_primary.cmp(&a_is_primary)
            })
            .then_with(|| a.index.cmp(&b.index))
    });

    findings
}

/// Errore per una catena di riserva inesistente quando un fix la cerca.
fn missing_fallback_chain(role: &str) -> String {
    crate::tr!(
        format!("Catena di riserva per il ruolo '{}' non presente", role),
        format!("No fallback chain for role '{}'", role)
    )
}

/// Applica le modifiche alla configurazione in modo puro e atomico.
pub fn apply_fixes_to_config(
    config: &mut ModelConfigDto,
    fixes: Vec<ModelFixItem>,
) -> Result<(), String> {
    let mut working = config.clone();

    let mut primary_fixes = Vec::new();
    let mut fallback_replaces = Vec::new();
    let mut fallback_removes = Vec::new();

    for fix in fixes {
        match fix.kind.as_str() {
            "primary" => primary_fixes.push(fix),
            "fallback" => match fix.action.as_str() {
                "replace" => fallback_replaces.push(fix),
                "remove" => fallback_removes.push(fix),
                unknown => {
                    return Err(crate::tr!(
                        format!(
                            "Azione non valida '{}' per fallback del ruolo '{}'",
                            unknown, fix.role
                        ),
                        format!(
                            "Invalid action '{}' for the fallback of role '{}'",
                            unknown, fix.role
                        )
                    ))
                }
            },
            unknown => {
                return Err(crate::tr!(
                    format!(
                        "Tipo di elemento non valido '{}' per il ruolo '{}'",
                        unknown, fix.role
                    ),
                    format!("Invalid item kind '{}' for role '{}'", unknown, fix.role)
                ))
            }
        }
    }

    // Applica fix primari
    for fix in primary_fixes {
        match fix.action.as_str() {
            "replace" => {
                let new_sel = fix.new_selector.ok_or_else(|| {
                    crate::tr!(
                        format!(
                            "Nuovo selettore non specificato per sostituire il ruolo primario '{}'",
                            fix.role
                        ),
                        format!(
                            "No new selector given to replace the primary of role '{}'",
                            fix.role
                        )
                    )
                })?;
                working.model_roles.insert(fix.role, new_sel);
            }
            "remove" => {
                working.model_roles.remove(&fix.role);
            }
            unknown => {
                return Err(crate::tr!(
                    format!(
                        "Azione non valida '{}' per il ruolo primario '{}'",
                        unknown, fix.role
                    ),
                    format!(
                        "Invalid action '{}' for the primary of role '{}'",
                        unknown, fix.role
                    )
                ))
            }
        }
    }

    // Applica fallback replace
    for fix in fallback_replaces {
        let idx = fix.index.ok_or_else(|| {
            crate::tr!(
                format!(
                    "Indice non specificato per la sostituzione fallback del ruolo '{}'",
                    fix.role
                ),
                format!(
                    "No index given for the fallback replacement of role '{}'",
                    fix.role
                )
            )
        })? as usize;
        let chain = working
            .fallback_chains
            .get_mut(&fix.role)
            .ok_or_else(|| missing_fallback_chain(&fix.role))?;
        if idx >= chain.len() {
            return Err(crate::tr!(
                format!(
                    "Indice {} fuori intervallo per la catena di riserva del ruolo '{}' (lunghezza {})",
                    idx,
                    fix.role,
                    chain.len()
                ),
                format!(
                    "Index {} out of range for the fallback chain of role '{}' (length {})",
                    idx,
                    fix.role,
                    chain.len()
                )
            ));
        }
        let new_sel = fix.new_selector.ok_or_else(|| {
            crate::tr!(
                format!(
                    "Nuovo selettore non specificato per sostituire il fallback all'indice {} del ruolo '{}'",
                    idx, fix.role
                ),
                format!(
                    "No new selector given to replace the fallback at index {} of role '{}'",
                    idx, fix.role
                )
            )
        })?;
        chain[idx] = new_sel;
    }

    // Raggruppa fallback remove per ruolo e applicali in ordine DECRESCENTE di indice
    let mut removes_by_role: HashMap<String, Vec<u32>> = HashMap::new();
    for fix in fallback_removes {
        let idx = fix.index.ok_or_else(|| {
            crate::tr!(
                format!(
                    "Indice non specificato per la rimozione fallback del ruolo '{}'",
                    fix.role
                ),
                format!(
                    "No index given for the fallback removal of role '{}'",
                    fix.role
                )
            )
        })?;
        removes_by_role.entry(fix.role).or_default().push(idx);
    }

    for (role, mut indices) in removes_by_role {
        indices.sort_by(|a, b| b.cmp(a));

        for window in indices.windows(2) {
            if window[0] == window[1] {
                return Err(crate::tr!(
                    format!(
                        "Indice fallback {} specificato piu' volte per la rimozione nel ruolo '{}'",
                        window[0], role
                    ),
                    format!(
                        "Fallback index {} given more than once for removal in role '{}'",
                        window[0], role
                    )
                ));
            }
        }

        let chain = working
            .fallback_chains
            .get_mut(&role)
            .ok_or_else(|| missing_fallback_chain(&role))?;

        for idx_u32 in indices {
            let idx = idx_u32 as usize;
            if idx >= chain.len() {
                return Err(crate::tr!(
                    format!(
                        "Indice {} fuori intervallo per la rimozione fallback del ruolo '{}' (lunghezza {})",
                        idx, role, chain.len()
                    ),
                    format!(
                        "Index {} out of range for the fallback removal of role '{}' (length {})",
                        idx, role, chain.len()
                    )
                ));
            }
            chain.remove(idx);
        }
    }

    *config = working;
    Ok(())
}

fn apply_model_fixes_in(agent: &Path, fixes: Vec<ModelFixItem>) -> Result<(), String> {
    let path = crate::setup::config_write_path(agent);
    let owned = crate::free_models::owned_roles();
    // Un fix che nomina `free`/`free-auto` riscriverebbe il pool: quei ruoli
    // hanno gia' le loro azioni nella sezione dei modelli gratuiti (FREE-004).
    let fixes: Vec<ModelFixItem> = fixes
        .into_iter()
        .filter(|fix| !owned.contains(&fix.role.as_str()))
        .collect();
    mutate_model_config_path(&path, move |config| apply_fixes_to_config(config, fixes))
}

#[command]
pub async fn apply_model_fixes(fixes: Vec<ModelFixItem>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let agent = require_agent_dir()?;
        apply_model_fixes_in(&agent, fixes)
    })
    .await
    .map_err(|e| task_error("apply_model_fixes", e))?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedModelItem {
    pub selector: String,
    pub reason: String,
    pub badge: Option<String>,
    pub recommended_thinking: Option<String>,
    pub arena_elo: Option<u32>,
    pub tokens_per_sec: Option<f64>,
    pub is_subscription: Option<bool>,
    pub is_free: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleSuggestionsResponse {
    pub role_id: String,
    pub primary: Vec<SuggestedModelItem>,
    pub fallback: Vec<SuggestedModelItem>,
}

#[derive(Debug, Clone, Deserialize)]
struct RawLlmSuggestedItem {
    pub selector: Option<String>,
    pub reason: Option<String>,
    pub badge: Option<String>,
    #[serde(rename = "recommendedThinking")]
    pub recommended_thinking: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct RawLlmSuggestions {
    pub primary: Option<Vec<RawLlmSuggestedItem>>,
    pub fallback: Option<Vec<RawLlmSuggestedItem>>,
}

fn get_model_benchmark_profile(model_id: &str, model_name: &str) -> u32 {
    let lower = format!("{} {}", model_id, model_name).to_lowercase();

    // Tier 1+: Leaderboard top (Coding ELO ~1565+)
    if lower.contains("claude-opus-5")
        || lower.contains("claude-fable-5")
        || lower.contains("gpt-5.6-sol")
        || lower.contains("gpt-5.6-terra")
        || lower.contains("claude-mythos-5")
    {
        return 1566;
    }
    if lower.contains("gpt-5.5-pro") || lower.contains("gpt-5.4-pro") {
        return 1560;
    }

    // Tier 1: Deep reasoning & high ELO (~1550-1558)
    if lower.contains("gemini-3.8-flash")
        || lower.contains("gemini-3.7-flash")
        || lower.contains("gemini-3.1-pro")
        || lower.contains("deepseek-v4-pro")
        || lower.contains("claude-opus-4-8")
        || lower.contains("claude-opus-4-7")
        || lower.contains("gpt-5.5")
        || lower.contains("grok-4.6")
        || lower.contains("kimi-k3")
        || lower.contains("qwen3.8-max")
    {
        return 1555;
    }

    // Tier 2: Workhorses (~1505-1540)
    if lower.contains("claude-sonnet-5")
        || lower.contains("claude-sonnet-4-6")
        || lower.contains("claude-opus-4-6")
        || lower.contains("gemini-3.6-flash")
        || lower.contains("gemini-3-pro")
        || lower.contains("gpt-5.4")
        || lower.contains("glm-5.3")
        || lower.contains("grok-4.5")
        || lower.contains("claude-opus-4-5")
        || lower.contains("claude-sonnet-4-5")
    {
        return 1520;
    }

    // Tier 3: Fast utility / Daily (~1450-1470)
    if lower.contains("deepseek-v4-flash")
        || lower.contains("gpt-5.6-luna")
        || lower.contains("gpt-5.4-mini")
        || lower.contains("gemini-3.5-flash")
        || lower.contains("gemini-3-flash")
        || lower.contains("gemini-2.5-pro")
        || lower.contains("glm-5.2")
        || lower.contains("glm-5.1")
        || lower.contains("claude-haiku-4-5")
        || lower.contains("claude-3-7-sonnet")
        || lower.contains("gpt-5.2")
        || lower.contains("gpt-5.1")
        || lower.contains("gpt-5")
    {
        return 1465;
    }

    // Tier 4: Lightweight / atomic (~1380-1420)
    if lower.contains("flash-lite")
        || lower.contains("nano")
        || lower.contains("mini")
        || lower.contains("gemma")
        || lower.contains("haiku")
        || lower.contains("deepseek-chat")
        || lower.contains("hy3")
    {
        return 1410;
    }

    1440
}

#[derive(Debug, Clone)]
struct ModelPerfStat {
    pub tokens_per_sec: f64,
}

fn get_models_perf_map() -> HashMap<String, ModelPerfStat> {
    let mut map = HashMap::new();
    if let Ok(conn) = open_readonly_db("agent.db") {
        if let Ok(mut stmt) = conn.prepare("SELECT model_key, output_tokens, gen_ms FROM model_perf") {
            let rows = stmt.query_map([], |row| {
                let key: String = row.get(0)?;
                let out_tokens: f64 = row.get(1).unwrap_or(0.0);
                let gen_ms: f64 = row.get(2).unwrap_or(0.0);
                Ok((key, out_tokens, gen_ms))
            });
            if let Ok(mapped) = rows {
                for r in mapped.flatten() {
                    let (key, out_tokens, gen_ms) = r;
                    let tok_per_sec = if gen_ms > 0.0 {
                        out_tokens / (gen_ms / 1000.0)
                    } else {
                        0.0
                    };
                    map.insert(key, ModelPerfStat {
                        tokens_per_sec: tok_per_sec,
                    });
                }
            }
        }
    }
    map
}

/// Risolve il selettore proposto da un modello di linguaggio dentro un pool
/// ristretto. Il pool si passa come slice di riferimenti perche' il chiamante
/// lo compone da liste diverse senza clonare i modelli.
fn find_matching_catalog_selector<'a>(
    raw_sel: &str,
    pool: &[&'a ModelDto],
) -> Option<&'a ModelDto> {
    let clean = raw_sel.trim();
    if clean.is_empty() {
        return None;
    }
    // 1. Exact match
    if let Some(m) = pool
        .iter()
        .copied()
        .find(|m| m.selector == clean || m.id == clean)
    {
        return Some(m);
    }
    // 2. Case insensitive exact match
    let clean_lower = clean.to_lowercase();
    if let Some(m) = pool
        .iter()
        .copied()
        .find(|m| m.selector.to_lowercase() == clean_lower || m.id.to_lowercase() == clean_lower)
    {
        return Some(m);
    }
    // 3. Substring match
    if let Some(m) = pool.iter().copied().find(|m| {
        m.selector.to_lowercase().contains(&clean_lower)
            || clean_lower.contains(&m.selector.to_lowercase())
    }) {
        return Some(m);
    }
    None
}

/// Limite per la chiamata `omp -p` dei suggerimenti di ruolo (S9-03). La
/// generazione e' breve: oltre questo tempo il figlio viene abbattuto invece di
/// tenere occupato un worker tokio a tempo indefinito.
const ROLE_SUGGESTIONS_TIMEOUT: Duration = Duration::from_secs(90);

/// Ordina i modelli per Coding ELO decrescente (S9-12): la stessa regola vale
/// per la lista in abbonamento e per quella gratuita.
fn sort_by_elo(models: &mut [ModelDto]) {
    models.sort_by(|a, b| {
        let elo_a = get_model_benchmark_profile(&a.id, &a.name);
        let elo_b = get_model_benchmark_profile(&b.id, &b.name);
        elo_b.cmp(&elo_a)
    });
}

/// Aggiunge al sommario una sezione di modelli, con l'eventuale etichetta FREE.
/// Le due sezioni di `get_role_suggestions` differiscono solo per quello (S9-12).
fn append_models_summary(
    summary: &mut String,
    heading: &str,
    models: &[ModelDto],
    perf_map: &HashMap<String, ModelPerfStat>,
    free: bool,
) {
    summary.push_str(heading);
    for m in models {
        let elo = get_model_benchmark_profile(&m.id, &m.name);
        let perf_stat = perf_map.get(&m.selector).or_else(|| perf_map.get(&m.id));
        let speed_tag = match perf_stat {
            Some(p) if p.tokens_per_sec > 0.0 => {
                format!(" [{} tok/s reali]", p.tokens_per_sec as u32)
            }
            _ => String::new(),
        };
        let mut tags = Vec::with_capacity(4);
        if free {
            tags.push("FREE".to_string());
        }
        tags.push(format!("Coding ELO: ~{}", elo));
        if let Some(ctx) = m.context_window {
            if ctx >= 1_000_000 {
                tags.push(format!("{}M ctx", ctx / 1_000_000));
            } else if ctx >= 1_000 {
                tags.push(format!("{}k ctx", ctx / 1_000));
            }
        }
        if m.reasoning.unwrap_or(false) {
            tags.push("reasoning".to_string());
        }
        summary.push_str(&format!(
            "- {} (nome: \"{}\", provider: {}) [{}] {}\n",
            m.selector,
            m.name,
            m.provider,
            tags.join(", "),
            speed_tag
        ));
    }
}

#[command]
pub async fn get_role_suggestions(
    role_id: String,
    current_primary: Option<String>,
    current_fallbacks: Vec<String>,
) -> Result<RoleSuggestionsResponse, String> {
    // I ruoli del pool gratuito non si suggeriscono e non si sovrascrivono da
    // qui: il loro contenuto e' il pool scoperto, non una scelta di modello.
    if crate::free_models::owned_roles().contains(&role_id.trim()) {
        return Ok(RoleSuggestionsResponse {
            role_id,
            primary: Vec::new(),
            fallback: Vec::new(),
        });
    }
    let config = get_model_config(None).await?;
    let catalog = get_models_catalog().await?;
    let credentials = read_active_credentials()?;
    let custom_defs = get_custom_providers()
        .await
        .unwrap_or_else(|_| CustomProvidersFile {
            providers: HashMap::new(),
        });
    let perf_map = get_models_perf_map();

    // 1. Individua provider attivi e abilitati. I provider custom di
    // `models.json` tengono baseUrl e chiave nel proprio file e non hanno
    // riga in `auth_credentials`: pesarli solo sulle credenziali li
    // escludeva sempre, e chi ha soltanto provider locali non vedeva mai un
    // suggerimento.
    let active_providers: Vec<String> = credentials
        .iter()
        .map(|a| a.provider.clone())
        .chain(custom_defs.providers.keys().cloned())
        .filter(|provider| !config.disabled_providers.contains(provider))
        .collect();

    if active_providers.is_empty() {
        return Ok(RoleSuggestionsResponse {
            role_id,
            primary: Vec::new(),
            fallback: Vec::new(),
        });
    }

    // Provider con abbonamento OAuth / flat (costo extra per chiamata: 0€)
    let subscription_providers: Vec<String> = credentials
        .iter()
        .filter(|a| {
            a.credential_type == "oauth" && !config.disabled_providers.contains(&a.provider)
        })
        .map(|a| a.provider.clone())
        .collect();

    // 2. Filtra catalogo per provider attivi, requisiti di ruolo ed ESCLUSIONE MODELLI PAY-PER-TOKEN
    let candidate_models: Vec<ModelDto> = catalog
        .iter()
        .filter(|m| active_providers.contains(&m.provider))
        .filter(|m| {
            if role_id == "web" {
                m.kind == "search" || m.provider == "web"
            } else {
                m.kind == "chat"
            }
        })
        .filter(|m| {
            if role_id == "vision" {
                m.input
                    .as_ref()
                    .map(|i| i.iter().any(|v| v == "image"))
                    .unwrap_or(false)
            } else {
                true
            }
        })
        .filter(|m| {
            // Inclusione: account in abbonamento (OAuth), modelli :free / -free, o provider locali
            let is_sub = subscription_providers.contains(&m.provider);
            let is_free_selector =
                m.selector.ends_with(":free") || m.id.ends_with("-free") || m.id.contains("-free-");
            let is_zero_cost = m
                .cost
                .as_ref()
                .map(|c| c.input.unwrap_or(0.0) == 0.0 && c.output.unwrap_or(0.0) == 0.0)
                .unwrap_or(false);
            let is_local =
                m.provider == "ollama" || m.provider == "llama.cpp" || m.provider == "lm-studio";
            // Un provider custom non passa per la contabilita' di OMP e in
            // `models.json` non dichiara costi: escluderlo per "costo
            // sconosciuto" lo avrebbe reso invisibile ai suggerimenti.
            let is_custom_provider = custom_defs.providers.contains_key(&m.provider);

            // Escludi categoricamente modelli a pagamento su provider a consumo
            is_sub || is_free_selector || is_zero_cost || is_local || is_custom_provider
        })
        .cloned()
        .collect();

    if candidate_models.is_empty() {
        return Ok(RoleSuggestionsResponse {
            role_id,
            primary: Vec::new(),
            fallback: Vec::new(),
        });
    }

    // 3. Deduplicazione versioni per mantenere solo le piu recenti per famiglia
    let mut deduplicated: Vec<ModelDto> = Vec::new();
    for m in &candidate_models {
        let (tpl_cur, ver_cur, date_cur) = parse_model_signature(&m.id);
        let mut has_newer = false;
        for other in &candidate_models {
            if other.provider == m.provider && other.id != m.id {
                let (tpl_other, ver_other, date_other) = parse_model_signature(&other.id);
                if tpl_other == tpl_cur
                    && is_version_newer(&ver_cur, date_cur, &ver_other, date_other)
                {
                    has_newer = true;
                    break;
                }
            }
        }
        if !has_newer {
            deduplicated.push(m.clone());
        }
    }

    // 4. Separa modelli in abbonamento (Pro/OAuth) e modelli gratuiti (Zero-Cost)
    let mut sub_models: Vec<ModelDto> = Vec::new();
    let mut free_models: Vec<ModelDto> = Vec::new();

    for m in deduplicated {
        if subscription_providers.contains(&m.provider) {
            sub_models.push(m);
        } else {
            free_models.push(m);
        }
    }

    // Ordina per ELO decrescente, poi taglia: le due liste seguono la stessa
    // regola con tetti diversi.
    sort_by_elo(&mut sub_models);
    if sub_models.len() > 16 {
        sub_models.truncate(16);
    }
    sort_by_elo(&mut free_models);
    if free_models.len() > 10 {
        free_models.truncate(10);
    }

    // Elenco esatto mostrato al modello: le sue risposte si validano solo su
    // questo. Sul catalogo completo il match per sottostringa risolveva un
    // nome inventato su un provider senza credenziali, e il suggerimento
    // finiva su un provider che l'utente non ha.
    let offered: Vec<&ModelDto> = sub_models.iter().chain(free_models.iter()).collect();

    // 5. Costruzione del sommario dei modelli disponibili
    let mut models_summary = String::new();
    if !sub_models.is_empty() {
        append_models_summary(
            &mut models_summary,
            "### MODELLI DA ACCOUNT IN ABBONAMENTO (FLAT / PRIORITA ELEVATA / ZERO EXTRA COST):\n",
            &sub_models,
            &perf_map,
            false,
        );
    }
    if !free_models.is_empty() {
        append_models_summary(
            &mut models_summary,
            "\n### MODELLI COMPLETAMENTE GRATUITI / ZERO-COST (IDEALI PER RISERVE E SICUREZZA 429):\n",
            &free_models,
            &perf_map,
            true,
        );
    }

    let role_desc = match role_id.as_str() {
        "default" => "Conversazione generale, coding principale e tool use. Richiede alta intelligenza ed equilibrio velocita/costo.",
        "plan" => "Pianificazione architetturale, analisi requisiti e decomposizione task. Richiede reasoning profondo e contesto ampio.",
        "smol" => "Scouting rapido, ispezione file leggeri e compiti atomici. Richiede massima velocita e costo minimo.",
        "slow" => "Ragionamento complesso, deduzione logica e debug difficile. Richiede modelli ad alto reasoning computazionale.",
        "vision" => "Comprensione immagini, screenshot UI, diagrammi ed OCR. Richiede supporto nativo per input visivo.",
        "task" => "Esecuzione di subagenti paralleli. Richiede affidabilita con i tool e velocita di esecuzione.",
        "commit" => "Generazione messaggi di commit e note di changelog. Richiede sintesi, brevita e costo basso.",
        "advisor" => "Revisione passiva e controllo qualita/sicurezza del codice. Richiede precisione analitica e prospettiva neutrale.",
        _ => "Ruolo operativo per agenti OMP.",
    };

    let primary_info = current_primary.as_deref().unwrap_or("non configurato");
    let fallbacks_info = if current_fallbacks.is_empty() {
        "nessuna riserva".to_string()
    } else {
        current_fallbacks.join(", ")
    };
    // `reason` e `badge` generati dal modello compaiono nella scheda del ruolo:
    // devono essere nella lingua dell'interfaccia, non sempre in italiano.
    let output_language = if crate::i18n::is_it() {
        "italiano"
    } else {
        "inglese"
    };

    let user_prompt = format!(
        "Sei l'assistente esperto di configurazione modelli per OMP Studio.\n\
Ruolo target: \"{role_id}\"\n\
Scopo del ruolo: {role_desc}\n\
Modello primario attualmente scelto: {primary_info}\n\
Riserve attuali: {fallbacks_info}\n\n\
MODELLI DISPONIBILI:\n\
{models_summary}\n\
REGOLE FONDAMENTALI DI ASSEGNAZIONE:\n\
1. MODELLI PRIMARI (Suggerisci 2-3 scelte):\n\
   - Per ruoli critici/pesanti (default, plan, slow, advisor, task, vision): scegli OBBLIGATORIAMENTE modelli dagli ACCOUNT IN ABBONAMENTO con il più alto Coding ELO (Tier 1+ o Tier 1, es. Claude Opus 5, Gemini 3.7 Flash, GPT-5.6 Sol/Terra). NON proporre modelli FREE o di basso livello come primari quando sono disponibili modelli in abbonamento.\n\
   - Per ruoli atomici/veloci (smol, commit): premia i modelli con la velocità più alta (>200 tok/s reali, es. Gemini Flash su abbonamento o DeepSeek Flash Free).\n\
   - Includi una variante 'Top Quality' e una variante 'High-Speed' o 'Bilanciato'.\n\
2. MODELLI DI RISERVA / FALLBACK (Suggerisci 2-3 scelte):\n\
   - REQUISITO CROSS-PROVIDER: ogni fallback DEVE appartenere a un PROVIDER DIVERSO dal modello primario \"{primary_info}\" per garantire continuita su 429 (rate-limit) o blackout.\n\
   - Suggerisci come prima riserva un modello di alto livello su un altro provider in abbonamento.\n\
   - Suggerisci come ulteriore riserva un modello COMPLETAMENTE GRATUITO (Zero-Cost) come safety-net se tutte le quote a pagamento dovessero esaurirsi.\n\n\
Rispondi ESCLUSIVAMENTE con un JSON valido con questa struttura esatta:\n\
{{\n\
  \"primary\": [\n\
    {{\n\
      \"selector\": \"selettore-esatto-dalla-lista\",\n\
      \"reason\": \"Breve spiegazione ({output_language}, max 10 parole)\",\n\
      \"badge\": \"Top ELO 1566\",\n\
      \"recommendedThinking\": \"auto\"\n\
    }}\n\
  ],\n\
  \"fallback\": [\n\
    {{\n\
      \"selector\": \"selettore-esatto-da-provider-diverso\",\n\
      \"reason\": \"Breve spiegazione ({output_language}) del perche come riserva\",\n\
      \"badge\": \"Zero-Cost Backup\"\n\
    }}\n\
  ]\n\
}}"
    );

    let omp_path = crate::omp_ops::get_omp_binary();
    // `Command::output()` e' bloccante: eseguito nel corpo di un comando async
    // teneva un worker tokio e la chiamata per sempre se `omp -p` si piantava.
    // Qui il processo gira fuori dal runtime e con un limite di tempo (S9-03).
    const SYSTEM_PROMPT: &str = "Sei un assistente per la selezione ottimale dei modelli AI. Restituisci SOLO un JSON valido, senza blocchi di codice markdown o testo aggiuntivo.";
    let output_res = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&omp_path);
        cmd.arg("-p")
            .arg("--no-tools")
            .arg("--no-session")
            .arg("--system-prompt")
            .arg(SYSTEM_PROMPT)
            .arg(&user_prompt);

        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }

        crate::omp_ops::omp_capture_with_timeout(cmd, ROLE_SUGGESTIONS_TIMEOUT)
    })
    .await
    .ok()
    .and_then(|res| res.ok());

    let parsed_res: Option<RawLlmSuggestions> = match output_res {
        Some(o) if o.status.success() => {
            let stdout_str = String::from_utf8_lossy(&o.stdout).to_string();
            let trimmed = stdout_str.trim();
            let json_candidate =
                if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
                    if end >= start {
                        &trimmed[start..=end]
                    } else {
                        trimmed
                    }
                } else {
                    trimmed
                };
            serde_json::from_str(json_candidate).ok()
        }
        _ => None,
    };

    let parsed = parsed_res.unwrap_or(RawLlmSuggestions {
        primary: None,
        fallback: None,
    });
    let mut validated_primary: Vec<SuggestedModelItem> = Vec::new();
    if let Some(items) = parsed.primary {
        for it in items {
            if let Some(raw_sel) = it.selector {
                if let Some(matched_model) = find_matching_catalog_selector(&raw_sel, &offered) {
                    if !validated_primary
                        .iter()
                        .any(|p| p.selector == matched_model.selector)
                    {
                        let elo =
                            get_model_benchmark_profile(&matched_model.id, &matched_model.name);
                        let perf_stat = perf_map
                            .get(&matched_model.selector)
                            .or_else(|| perf_map.get(&matched_model.id));
                        let is_sub = subscription_providers.contains(&matched_model.provider);
                        let is_free = !is_sub
                            && (matched_model.selector.ends_with(":free")
                                || matched_model.id.ends_with("-free")
                                || matched_model
                                    .cost
                                    .as_ref()
                                    .map(|c| {
                                        c.input.unwrap_or(0.0) == 0.0
                                            && c.output.unwrap_or(0.0) == 0.0
                                    })
                                    .unwrap_or(false));

                        // Badge intelligente di fallback se mancante o generico
                        let badge = it
                            .badge
                            .filter(|b| !b.is_empty() && b != "Consigliato" && b != "Recommended")
                            .or_else(|| default_badge(elo, perf_stat, is_sub));

                        validated_primary.push(SuggestedModelItem {
                            selector: matched_model.selector.clone(),
                            reason: it.reason.unwrap_or_else(|| {
                                crate::tr!(
                                    "Modello consigliato per questo ruolo",
                                    "Recommended model for this role"
                                )
                                .to_string()
                            }),
                            badge,
                            recommended_thinking: it.recommended_thinking,
                            arena_elo: Some(elo),
                            tokens_per_sec: perf_stat.map(|p| p.tokens_per_sec),
                            is_subscription: Some(is_sub),
                            is_free: Some(is_free),
                        });
                    }
                }
            }
        }
    }

    let mut validated_fallback: Vec<SuggestedModelItem> = Vec::new();
    if let Some(items) = parsed.fallback {
        for it in items {
            if let Some(raw_sel) = it.selector {
                if let Some(matched_model) = find_matching_catalog_selector(&raw_sel, &offered) {
                    if !validated_fallback
                        .iter()
                        .any(|f| f.selector == matched_model.selector)
                    {
                        let elo =
                            get_model_benchmark_profile(&matched_model.id, &matched_model.name);
                        let perf_stat = perf_map
                            .get(&matched_model.selector)
                            .or_else(|| perf_map.get(&matched_model.id));
                        let is_sub = subscription_providers.contains(&matched_model.provider);
                        let is_free = !is_sub
                            && (matched_model.selector.ends_with(":free")
                                || matched_model.id.ends_with("-free")
                                || matched_model
                                    .cost
                                    .as_ref()
                                    .map(|c| {
                                        c.input.unwrap_or(0.0) == 0.0
                                            && c.output.unwrap_or(0.0) == 0.0
                                    })
                                    .unwrap_or(false));

                        // `Zero-Cost` resta invariato: il frontend lo cerca per
                        // colorare il badge gratuito (`includes('Zero-Cost')`).
                        let badge = it.badge.filter(|b| !b.is_empty()).or_else(|| {
                            if is_free {
                                Some("Zero-Cost Backup".to_string())
                            } else {
                                Some(crate::tr!(
                                    format!("Riserva {}", matched_model.provider),
                                    format!("{} backup", matched_model.provider)
                                ))
                            }
                        });

                        validated_fallback.push(SuggestedModelItem {
                            selector: matched_model.selector.clone(),
                            reason: it.reason.unwrap_or_else(|| {
                                crate::tr!(
                                    "Riserva consigliata su rate-limit",
                                    "Recommended backup for rate limits"
                                )
                                .to_string()
                            }),
                            badge,
                            recommended_thinking: it.recommended_thinking,
                            arena_elo: Some(elo),
                            tokens_per_sec: perf_stat.map(|p| p.tokens_per_sec),
                            is_subscription: Some(is_sub),
                            is_free: Some(is_free),
                        });
                    }
                }
            }
        }
    }
    if validated_primary.is_empty() {
        return Ok(build_deterministic_suggestions(
            &role_id,
            current_primary.as_deref(),
            &sub_models,
            &free_models,
            &perf_map,
            &subscription_providers,
        ));
    }

    Ok(RoleSuggestionsResponse {
        role_id,
        primary: validated_primary,
        fallback: validated_fallback,
    })
}

/// Badge compatto quando il modello non ne propone uno: ELO alto, velocita'
/// misurata o provenienza da un abbonamento.
fn default_badge(elo: u32, perf_stat: Option<&ModelPerfStat>, is_sub: bool) -> Option<String> {
    if elo >= 1560 {
        return Some(format!("Top ELO {}", elo));
    }
    if let Some(p) = perf_stat {
        if p.tokens_per_sec >= 200.0 {
            return Some(format!("{} tok/s", p.tokens_per_sec as u32));
        }
    }
    if is_sub {
        return Some(crate::tr!("Abbonamento", "Subscription").to_string());
    }
    Some(format!("ELO {}", elo))
}

fn build_deterministic_suggestions(
    role_id: &str,
    current_primary: Option<&str>,
    sub_models: &[ModelDto],
    free_models: &[ModelDto],
    perf_map: &HashMap<String, ModelPerfStat>,
    subscription_providers: &[String],
) -> RoleSuggestionsResponse {
    let mut primary = Vec::new();
    let mut fallback = Vec::new();

    // Primari: se ruolo atomico (smol/commit), ordina per velocità, altrimenti per ELO
    let mut primary_candidates = sub_models.to_vec();
    if role_id == "smol" || role_id == "commit" {
        primary_candidates.sort_by(|a, b| {
            let speed_a = perf_map
                .get(&a.selector)
                .or_else(|| perf_map.get(&a.id))
                .map(|p| p.tokens_per_sec)
                .unwrap_or(0.0);
            let speed_b = perf_map
                .get(&b.selector)
                .or_else(|| perf_map.get(&b.id))
                .map(|p| p.tokens_per_sec)
                .unwrap_or(0.0);
            speed_b
                .partial_cmp(&speed_a)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    }

    if primary_candidates.is_empty() {
        primary_candidates = free_models.to_vec();
    }

    for m in primary_candidates.iter().take(3) {
        let elo = get_model_benchmark_profile(&m.id, &m.name);
        let perf_stat = perf_map.get(&m.selector).or_else(|| perf_map.get(&m.id));
        let is_sub = subscription_providers.contains(&m.provider);
        let is_free = !is_sub
            && (m.selector.ends_with(":free")
                || m.id.ends_with("-free")
                || m.cost
                    .as_ref()
                    .map(|c| c.input.unwrap_or(0.0) == 0.0 && c.output.unwrap_or(0.0) == 0.0)
                    .unwrap_or(false));

        let badge = default_badge(elo, perf_stat, is_sub);

        primary.push(SuggestedModelItem {
            selector: m.selector.clone(),
            reason: crate::tr!(
                format!("Modello ottimale per {}", role_id),
                format!("Optimal model for {}", role_id)
            ),
            badge,
            recommended_thinking: Some("auto".to_string()),
            arena_elo: Some(elo),
            tokens_per_sec: perf_stat.map(|p| p.tokens_per_sec),
            is_subscription: Some(is_sub),
            is_free: Some(is_free),
        });
    }

    // Senza un primario scelto vale il primo proposto: la riserva e' di un altro provider.
    let primary_provider = current_primary
        .or(primary.first().map(|item| item.selector.as_str()))
        .and_then(|p| p.split('/').next())
        .unwrap_or("")
        .to_string();

    // Fallback: 1) miglior modello da altro provider in abbonamento
    for m in sub_models {
        if m.provider != primary_provider && !primary.iter().any(|p| p.selector == m.selector) {
            let elo = get_model_benchmark_profile(&m.id, &m.name);
            let perf_stat = perf_map.get(&m.selector).or_else(|| perf_map.get(&m.id));
            fallback.push(SuggestedModelItem {
                selector: m.selector.clone(),
                reason: crate::tr!(
                    format!("Riserva di continuità da {}", m.provider),
                    format!("Continuity backup from {}", m.provider)
                ),
                badge: Some(crate::tr!(
                    format!("Riserva {}", m.provider),
                    format!("{} backup", m.provider)
                )),
                recommended_thinking: Some("auto".to_string()),
                arena_elo: Some(elo),
                tokens_per_sec: perf_stat.map(|p| p.tokens_per_sec),
                is_subscription: Some(true),
                is_free: Some(false),
            });
            break;
        }
    }

    // Fallback: 2) miglior modello completamente GRATUITO da provider diverso
    for m in free_models {
        if m.provider != primary_provider
            && !fallback.iter().any(|f| f.selector == m.selector)
            && !primary.iter().any(|p| p.selector == m.selector)
        {
            let elo = get_model_benchmark_profile(&m.id, &m.name);
            let perf_stat = perf_map.get(&m.selector).or_else(|| perf_map.get(&m.id));
            fallback.push(SuggestedModelItem {
                selector: m.selector.clone(),
                reason: crate::tr!(
                    "Riserva gratuita a costo zero su rate-limit",
                    "Free zero-cost backup for rate limits"
                )
                .to_string(),
                badge: Some("Zero-Cost Backup".to_string()),
                recommended_thinking: Some("auto".to_string()),
                arena_elo: Some(elo),
                tokens_per_sec: perf_stat.map(|p| p.tokens_per_sec),
                is_subscription: Some(false),
                is_free: Some(true),
            });
            break;
        }
    }

    RoleSuggestionsResponse {
        role_id: role_id.to_string(),
        primary,
        fallback,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn indirizzo_e_id_del_server_proprio() {
        use super::{server_model_ids, server_models_url};
        assert_eq!(
            server_models_url("http://localhost:11434/v1/", "openai-completions").unwrap(),
            "http://localhost:11434/v1/models"
        );
        assert_eq!(
            server_models_url("https://proxy.example", "anthropic-messages").unwrap(),
            "https://proxy.example/v1/models"
        );
        assert!(server_models_url("localhost:1234", "openai-completions").is_err());
        let openai = serde_json::json!({"data": [{"id": "b"}, {"id": "a"}, {"id": "b"}]});
        assert_eq!(server_model_ids(&openai), ["a", "b"]);
        let ollama = serde_json::json!({"models": [{"name": "qwen3:8b"}]});
        assert_eq!(server_model_ids(&ollama), ["qwen3:8b"]);
    }

    #[test]
    fn senza_chiave_toglie_quella_salvata() {
        let mut root: serde_yaml::Mapping = serde_yaml::from_str(
            "providers:\n  srv:\n    baseUrl: http://a/v1\n    apiKey: vecchia\n    auth: apiKey\n    models: []\n",
        )
        .unwrap();
        let data: super::CustomProvidersFile = serde_json::from_value(serde_json::json!({
            "providers": {"srv": {"baseUrl": "http://a/v1", "auth": "none", "models": []}}
        }))
        .unwrap();
        super::merge_custom_providers(&mut root, &data).unwrap();
        assert!(!serde_yaml::to_string(&root).unwrap().contains("vecchia"));
    }
    use super::*;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new(label: &str) -> Self {
            let counter = TEMP_DIR_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "omp-studio-models-{}-{}-{}",
                label,
                std::process::id(),
                counter
            ));
            fs::create_dir(&path).expect("creazione directory test");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sample_custom_providers() -> CustomProvidersFile {
        CustomProvidersFile {
            providers: HashMap::from([(
                "custom".to_string(),
                CustomProviderDef {
                    base_url: "https://new.example/v1".to_string(),
                    api_key: Some("new-secret".to_string()),
                    api: Some("openai-completions".to_string()),
                    auth: Some("apiKey".to_string()),
                    discovery: None,
                    models: vec![CustomModelDef {
                        id: "model-a".to_string(),
                        name: "Model A updated".to_string(),
                        context_window: Some(200),
                        max_tokens: Some(20),
                        reasoning: Some(true),
                        input: Some(vec!["text".to_string()]),
                    }],
                    extra: Default::default(),
                },
            )]),
        }
    }

    /// `agent.db` in memoria con la sola tabella che interessa qui.
    fn credentials_db(rows: &[(&str, &str, Option<&str>, &str)]) -> Connection {
        let conn = Connection::open_in_memory().expect("db in memoria");
        conn.execute_batch(
            "CREATE TABLE auth_credentials (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                provider TEXT NOT NULL,
                credential_type TEXT NOT NULL,
                data TEXT NOT NULL,
                disabled_cause TEXT DEFAULT NULL
            )",
        )
        .expect("schema credenziali");
        for (provider, credential_type, disabled_cause, data) in rows {
            conn.execute(
                "INSERT INTO auth_credentials (provider, credential_type, data, disabled_cause) \
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![provider, credential_type, data, disabled_cause],
            )
            .expect("inserimento credenziale");
        }
        conn
    }

    #[test]
    fn disabled_credentials_never_count_as_active() {
        let conn = credentials_db(&[
            ("anthropic", "oauth", None, "{}"),
            ("cursor", "oauth", Some("deleted by user"), "{}"),
            ("cerebras", "api_key", Some("invalid_grant"), "{}"),
        ]);

        let active = active_credentials(&conn).expect("lettura credenziali");
        let providers: Vec<&str> = active.iter().map(|c| c.provider.as_str()).collect();
        assert_eq!(providers, vec!["anthropic"]);
    }

    #[test]
    fn provider_aggregates_ignore_disabled_and_mcp_credentials() {
        let conn = credentials_db(&[
            ("anthropic", "oauth", None, "{}"),
            ("anthropic", "oauth", Some("deleted by user"), "{}"),
            ("cursor", "oauth", Some("deleted by user"), "{}"),
            ("groq", "api_key", None, r#"{"source":"env"}"#),
            (
                "mcp_oauth:profile:default:https://mcp.example/mcp",
                "oauth",
                None,
                "{}",
            ),
        ]);

        let aggregates = provider_account_aggregates(&conn);

        let anthropic = aggregates.get("anthropic").expect("provider anthropic");
        assert_eq!(anthropic.total, 1);
        assert!(anthropic.has_oauth);

        // Unica credenziale spenta: il provider non e' piu' configurato.
        assert!(!aggregates.contains_key("cursor"));

        let groq = aggregates.get("groq").expect("provider groq");
        assert_eq!(groq.origin.as_deref(), Some("env"));
        assert!(!groq.has_oauth);

        assert!(aggregates
            .keys()
            .all(|provider| !provider.starts_with("mcp_oauth:")));
    }

    #[test]
    fn parses_identity_key_variants() {
        let email_only = parse_identity_key("email:foo@bar.com");
        assert_eq!(email_only.email.as_deref(), Some("foo@bar.com"));
        assert_eq!(email_only.account_id, None);
        assert_eq!(email_only.org_id, None);

        let account_and_org = parse_identity_key("account:acc-123|org:org-456");
        assert_eq!(account_and_org.account_id.as_deref(), Some("acc-123"));
        assert_eq!(account_and_org.org_id.as_deref(), Some("org-456"));

        let org_only = parse_identity_key("org:org-456");
        assert_eq!(org_only.org_id.as_deref(), Some("org-456"));

        let project = parse_identity_key("project:my-gcp-project");
        assert_eq!(project.account_id.as_deref(), Some("my-gcp-project"));

        let malformed = parse_identity_key("garbage-without-colon|:empty-key");
        assert_eq!(malformed.email, None);
        assert_eq!(malformed.account_id, None);
        assert_eq!(malformed.org_id, None);
    }

    #[test]
    fn extracts_first_matching_json_key_never_empty() {
        let data: serde_json::Value =
            serde_json::from_str(r#"{"email":"  ","orgName":"Acme Inc","plan":""}"#).unwrap();
        assert_eq!(
            extract_json_string(&data, &["email", "orgName"]),
            Some("Acme Inc".to_string())
        );
        assert_eq!(extract_json_string(&data, &["plan", "planType"]), None);
        assert_eq!(extract_json_string(&data, &["missing"]), None);
    }

    #[test]
    fn builds_auth_account_dto_merging_identity_key_and_data_payload() {
        // Forma reale osservata in agent.db per una credenziale OAuth: i
        // segreti (`access`, `refresh`, `expires`) non devono mai comparire
        // nel DTO risultante.
        let dto = build_auth_account_dto(
            22,
            "openai-codex".to_string(),
            "oauth".to_string(),
            Some("email:jane@example.com".to_string()),
            None,
            r#"{"access":"secret-access","refresh":"secret-refresh","expires":1234,"accountId":"acc-1","email":"jane@example.com","orgId":"org-9","orgName":"Acme Inc"}"#,
            Some(1_700_000_000),
            Some(1_700_000_100),
        );

        assert_eq!(dto.email.as_deref(), Some("jane@example.com"));
        assert_eq!(dto.account_id.as_deref(), Some("acc-1"));
        assert_eq!(dto.org_id.as_deref(), Some("org-9"));
        assert_eq!(dto.org_name.as_deref(), Some("Acme Inc"));
        assert_eq!(dto.plan, None);
        assert!(dto.has_credential);
        assert_eq!(dto.created_at, Some(1_700_000_000));

        let serialized = serde_json::to_string(&dto).expect("serializzazione DTO");
        assert!(!serialized.contains("secret-access"));
        assert!(!serialized.contains("secret-refresh"));
    }

    #[test]
    fn builds_auth_account_dto_tolerates_malformed_data_payload() {
        let dto = build_auth_account_dto(
            5,
            "tavily".to_string(),
            "api_key".to_string(),
            None,
            None,
            "not valid json",
            None,
            None,
        );
        assert_eq!(dto.email, None);
        assert_eq!(dto.account_id, None);
        assert!(dto.has_credential);
    }

    #[test]
    fn humanizes_provider_ids_without_static_name() {
        assert_eq!(humanize_provider_id("tokenrouter"), "Tokenrouter");
        assert_eq!(
            humanize_provider_id("my-local-endpoint"),
            "My Local Endpoint"
        );
        assert_eq!(humanize_provider_id("solo_underscore"), "Solo Underscore");
    }

    #[test]
    fn provider_display_name_prefers_builtin_then_plugin_then_humanized() {
        assert_eq!(
            provider_display_name("anthropic", false),
            "Anthropic Claude"
        );
        assert_eq!(provider_display_name("commandcode", false), "Command Code");
        assert_eq!(
            provider_display_name("brand-new-plugin", false),
            "Brand New Plugin"
        );
        // Un provider custom prende sempre il nome umanizzato dell'id: non
        // ha un campo "name" proprio in `CustomProviderDef`.
        assert_eq!(provider_display_name("anthropic", true), "Anthropic");
    }

    #[test]
    fn parses_available_models_with_flat_thinking_list() {
        // Payload reale di `omp models --json`: `thinking` e' l'elenco piatto
        // degli sforzi (o null), `cost` porta chiavi extra come longContext e
        // nessun modello dichiara isCustom.
        let raw = br#"{"models":[
            {"provider":"anthropic","id":"claude-3-5-sonnet-20240620","selector":"anthropic/claude-3-5-sonnet-20240620","name":"Claude Sonnet 3.5","contextWindow":200000,"maxTokens":8192,"reasoning":false,"thinking":null,"input":["text","image"],"cost":{"input":3,"output":15,"cacheRead":0.3,"cacheWrite":3.75}},
            {"provider":"anthropic","id":"claude-opus-5","selector":"anthropic/claude-opus-5","name":"Claude Opus 5","contextWindow":200000,"maxTokens":64000,"reasoning":true,"thinking":["low","medium","high","max"],"input":["text","image"],"cost":{"input":5,"output":25,"cacheRead":0.5,"cacheWrite":6.25,"longContext":10}}
        ]}"#;
        let models = parse_available_models(raw).expect("catalogo OMP valido");

        assert_eq!(models.len(), 2);
        assert_eq!(models[0].selector, "anthropic/claude-3-5-sonnet-20240620");
        assert_eq!(models[0].context_window, Some(200000));
        assert!(models[0].thinking.is_none());
        assert!(!models[0].is_custom);

        let opus = &models[1];
        assert_eq!(opus.selector, "anthropic/claude-opus-5");
        assert_eq!(
            opus.thinking.as_ref().and_then(|t| t.efforts.as_deref()),
            Some(
                ["low", "medium", "high", "max"]
                    .map(String::from)
                    .as_slice()
            )
        );
        assert_eq!(opus.cost.as_ref().and_then(|c| c.output), Some(25.0));
        assert!(!opus.is_custom);
    }

    #[test]
    fn test_parse_model_signature_semantic() {
        let (tpl1, ver1, date1) = parse_model_signature("claude-opus-5");
        assert_eq!(tpl1, "claude-opus-{V}");
        assert_eq!(ver1, vec![5.0]);
        assert_eq!(date1, None);

        let (tpl2, ver2, date2) = parse_model_signature("claude-opus-5.1");
        assert_eq!(tpl2, "claude-opus-{V}");
        assert_eq!(ver2, vec![5.0, 1.0]);
        assert_eq!(date2, None);

        assert!(is_version_newer(&ver1, date1, &ver2, date2));
    }

    #[test]
    fn test_parse_model_signature_dates() {
        let (tpl1, ver1, date1) = parse_model_signature("claude-3-5-sonnet-20241022");
        let (tpl2, ver2, date2) = parse_model_signature("claude-3-7-sonnet-20250219");

        assert_eq!(tpl1, "claude-{V}-{V}-sonnet");
        assert_eq!(tpl2, "claude-{V}-{V}-sonnet");
        assert_eq!(ver1, vec![3.0, 5.0]);
        assert_eq!(ver2, vec![3.0, 7.0]);
        assert_eq!(date1, Some(20241022));
        assert_eq!(date2, Some(20250219));

        assert!(is_version_newer(&ver1, date1, &ver2, date2));
    }

    #[test]
    fn test_parse_model_signature_families() {
        let (tpl_gem1, ver_gem1, _) = parse_model_signature("gemini-3.6-flash-tiered");
        let (tpl_gem2, ver_gem2, _) = parse_model_signature("gemini-3.7-flash-tiered");
        assert_eq!(tpl_gem1, tpl_gem2);
        assert!(is_version_newer(&ver_gem1, None, &ver_gem2, None));

        let (tpl_ds1, ver_ds1, _) = parse_model_signature("deepseek-v4-flash");
        let (tpl_ds2, ver_ds2, _) = parse_model_signature("deepseek-v4.1-flash");
        assert_eq!(tpl_ds1, tpl_ds2);
        assert!(is_version_newer(&ver_ds1, None, &ver_ds2, None));
    }

    #[test]
    fn test_parse_model_signature_gemini_38_upgrade() {
        let (tpl_g37, ver_g37, d_g37) = parse_model_signature("gemini-3.7-flash");
        let (tpl_g38, ver_g38, d_g38) = parse_model_signature("gemini-3.8-flash");
        assert_eq!(tpl_g37, "gemini-{V}-flash");
        assert_eq!(tpl_g38, "gemini-{V}-flash");
        assert_eq!(ver_g37, vec![3.0, 7.0]);
        assert_eq!(ver_g38, vec![3.0, 8.0]);
        assert!(is_version_newer(&ver_g37, d_g37, &ver_g38, d_g38));

        // Verifica compatibilità con notazione a trattini (es. Venice: gemini-3-7-flash vs gemini-3-8-flash)
        let (tpl_dash37, ver_dash37, _) = parse_model_signature("gemini-3-7-flash");
        let (tpl_dash38, ver_dash38, _) = parse_model_signature("gemini-3-8-flash");
        assert_eq!(
            normalize_family_template(&tpl_dash37),
            normalize_family_template(&tpl_dash38)
        );
        assert_eq!(
            normalize_family_template(&tpl_g37),
            normalize_family_template(&tpl_dash38)
        );
        assert!(is_version_newer(&ver_dash37, None, &ver_dash38, None));
    }

    #[test]
    fn test_split_model_selector() {
        let mut known = std::collections::HashSet::new();
        known.insert("nanogpt/anthropic/claude-opus-4.6:thinking:max".to_string());

        // 1. "anthropic/claude-opus-5:high" -> ("anthropic/claude-opus-5", Some("high"))
        let (base1, th1) = split_model_selector("anthropic/claude-opus-5:high", None);
        assert_eq!(base1, "anthropic/claude-opus-5");
        assert_eq!(th1, Some("high".to_string()));

        // 2. "kilo/arcee-ai/trinity-large-preview:free" -> invariato, None
        let (base2, th2) = split_model_selector("kilo/arcee-ai/trinity-large-preview:free", None);
        assert_eq!(base2, "kilo/arcee-ai/trinity-large-preview:free");
        assert_eq!(th2, None);

        // 3. "nanogpt/anthropic/claude-opus-4.6:thinking:max" con selettore nel set noto -> invariato, None
        let (base3, th3) = split_model_selector(
            "nanogpt/anthropic/claude-opus-4.6:thinking:max",
            Some(&known),
        );
        assert_eq!(base3, "nanogpt/anthropic/claude-opus-4.6:thinking:max");
        assert_eq!(th3, None);

        // 4. Stesso selettore SENZA il set noto -> base "...:thinking", Some("max")
        let (base4, th4) =
            split_model_selector("nanogpt/anthropic/claude-opus-4.6:thinking:max", None);
        assert_eq!(base4, "nanogpt/anthropic/claude-opus-4.6:thinking");
        assert_eq!(th4, Some("max".to_string()));

        // 5. Selettore senza ':' -> invariato, None
        let (base5, th5) = split_model_selector("openai/gpt-4o", None);
        assert_eq!(base5, "openai/gpt-4o");
        assert_eq!(th5, None);
    }

    #[test]
    fn test_apply_fixes_to_config_removals_and_out_of_bounds() {
        let mut config = default_model_config();
        let mut fallbacks = HashMap::new();
        fallbacks.insert(
            "task".to_string(),
            vec![
                "provider/model-0".to_string(),
                "provider/model-1".to_string(),
                "provider/model-2".to_string(),
            ],
        );
        config.fallback_chains = fallbacks;

        let original_config = config.clone();

        // 1. Indice fuori intervallo: restituisce Err e la config rimane invariata
        let oob_fixes = vec![ModelFixItem {
            role: "task".to_string(),
            kind: "fallback".to_string(),
            index: Some(99),
            action: "remove".to_string(),
            new_selector: None,
        }];
        let err = apply_fixes_to_config(&mut config, oob_fixes);
        assert!(err.is_err(), "Dovrebbe fallire per indice fuori intervallo");
        assert_eq!(
            config.fallback_chains.get("task").unwrap(),
            original_config.fallback_chains.get("task").unwrap(),
            "La config deve rimanere invariata su errore"
        );

        // 2. Rimozione di due fallback dello stesso ruolo con indici 0 e 1 in una sola chiamata
        let remove_fixes = vec![
            ModelFixItem {
                role: "task".to_string(),
                kind: "fallback".to_string(),
                index: Some(0),
                action: "remove".to_string(),
                new_selector: None,
            },
            ModelFixItem {
                role: "task".to_string(),
                kind: "fallback".to_string(),
                index: Some(1),
                action: "remove".to_string(),
                new_selector: None,
            },
        ];
        apply_fixes_to_config(&mut config, remove_fixes)
            .expect("Rimozione multipla fallback deve riuscire");

        let task_chain = config.fallback_chains.get("task").expect("catena presente");
        assert_eq!(
            task_chain,
            &vec!["provider/model-2".to_string()],
            "Gli elementi agli indici 0 e 1 devono essere stati entrambi rimossi"
        );
    }

    /// DTO minimo di catalogo: solo i campi che la valutazione legge.
    fn catalog_model(provider: &str, id: &str, name: &str) -> ModelDto {
        catalog_model_with_kind(provider, id, name, "chat")
    }

    fn catalog_model_with_kind(provider: &str, id: &str, name: &str, kind: &str) -> ModelDto {
        ModelDto {
            id: id.to_string(),
            name: name.to_string(),
            provider: provider.to_string(),
            selector: format!("{}/{}", provider, id),
            kind: kind.to_string(),
            context_window: None,
            max_tokens: None,
            reasoning: None,
            thinking: None,
            input: None,
            cost: None,
            is_custom: false,
        }
    }

    fn provider_summary(id: &str, configured: bool, enabled: bool) -> ProviderSummaryDto {
        let auth_status = if configured { "verified" } else { "unconfigured" };
        provider_summary_with_auth(id, configured, enabled, auth_status)
    }

    fn provider_summary_with_auth(
        id: &str,
        configured: bool,
        enabled: bool,
        auth_status: &str,
    ) -> ProviderSummaryDto {
        ProviderSummaryDto {
            id: id.to_string(),
            name: id.to_string(),
            source: "builtin".to_string(),
            enabled,
            configured,
            auth_origin: None,
            available_model_count: 0,
            account_count: 0,
            has_oauth: false,
            is_custom: false,
            authentication: crate::provider_auth::ProviderAuthenticationDto {
                status: auth_status.to_string(),
                checked_at: None,
            },
        }
    }

    #[test]
    fn una_versione_piu_recente_della_stessa_famiglia_diventa_un_upgrade() {
        let providers = vec![provider_summary("google-antigravity", true, true)];
        let catalog = vec![
            catalog_model("google-antigravity", "gemini-3.7-flash", "Gemini 3.7 Flash"),
            catalog_model("google-antigravity", "gemini-3.8-flash", "Gemini 3.8 Flash"),
        ];

        let mut roles = HashMap::new();
        roles.insert(
            "smol".to_string(),
            "google-antigravity/gemini-3.7-flash:high".to_string(),
        );
        roles.insert(
            "task".to_string(),
            "google-antigravity/gemini-3.7-flash:high".to_string(),
        );

        let findings = evaluate_model_health(
            roles,
            HashMap::new(),
            &catalog,
            Some(&catalog),
            None,
            &providers,
        );

        assert_eq!(findings.len(), 2);
        for finding in &findings {
            assert_eq!(finding.current_model_id, "gemini-3.7-flash");
            assert_eq!(finding.code, "upgrade");
            assert_eq!(finding.severity, "info");
            assert_eq!(
                finding.suggested_selector.as_deref(),
                Some("google-antigravity/gemini-3.8-flash:high"),
                "lo sforzo di ragionamento scelto va conservato nel suggerimento"
            );
        }
    }

    #[test]
    fn senza_credenziali_il_ruolo_e_bloccante_e_non_un_upgrade() {
        let providers = vec![provider_summary("google-antigravity", false, true)];
        let catalog = vec![catalog_model(
            "google-antigravity",
            "gemini-3.7-flash",
            "Gemini 3.7 Flash",
        )];

        let mut roles = HashMap::new();
        roles.insert(
            "smol".to_string(),
            "google-antigravity/gemini-3.7-flash:high".to_string(),
        );

        let findings = evaluate_model_health(
            roles,
            HashMap::new(),
            &catalog,
            Some(&catalog),
            None,
            &providers,
        );

        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].code, "provider_unconfigured");
        assert_eq!(findings[0].severity, "error");
    }

    #[test]
    fn tavily_web_search_slot_with_tavily_configured_is_healthy() {
        // SAL-001: Tavily configurato come `web/tavily` resta assegnato e non genera
        // falsi allarmi per l'assenza di un account `web`.
        let providers = vec![provider_summary("tavily", true, true)];
        let catalog = vec![catalog_model_with_kind("web", "tavily", "Tavily", "search")];

        let mut roles = HashMap::new();
        roles.insert("web".to_string(), "web/tavily".to_string());

        let findings = evaluate_model_health(
            roles,
            HashMap::new(),
            &catalog,
            Some(&catalog),
            None,
            &providers,
        );

        assert!(
            findings.is_empty(),
            "Tavily non deve generare falsi allarmi quando 'tavily' e' configurato: {:?}",
            findings
        );
    }

    #[test]
    fn specialized_no_credential_search_is_not_blocked() {
        // SAL-002: Motori search senza chiave non richiedono credenziali inventate.
        let providers = vec![];
        let catalog = vec![catalog_model_with_kind(
            "web",
            "duckduckgo",
            "DuckDuckGo",
            "search",
        )];

        let mut roles = HashMap::new();
        roles.insert("web".to_string(), "web/duckduckgo".to_string());

        let findings = evaluate_model_health(
            roles,
            HashMap::new(),
            &catalog,
            Some(&catalog),
            None,
            &providers,
        );

        assert!(
            findings.is_empty(),
            "DuckDuckGo (ricerca libera) non deve essere bloccato come privo di credenziali: {:?}",
            findings
        );
    }

    #[test]
    fn specialized_model_missing_from_available_is_reported_unverified_not_removed() {
        // Modelli specializzati assenti dai modelli live: segnalati come unverified informativi,
        // non come rimossi e senza rimpiazzo preimpostato.
        let providers = vec![];
        let catalog = vec![catalog_model_with_kind(
            "web",
            "custom-search",
            "Custom Search",
            "search",
        )];

        let mut roles = HashMap::new();
        roles.insert("web".to_string(), "web/custom-search".to_string());

        let findings = evaluate_model_health(
            roles,
            HashMap::new(),
            &catalog,
            Some(&[]),
            None,
            &providers,
        );

        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].code, "unverified");
        assert_eq!(findings[0].severity, "info");
        assert!(findings[0].suggested_selector.is_none());
    }

    #[test]
    fn provider_reauth_required_produces_error_without_replacement() {
        // SAL-003: reauth_required deve produrre un finding bloccante ma senza preselezione
        // distruttiva di rimozione o sostituzione automatica.
        let providers = vec![provider_summary_with_auth(
            "commandcode",
            true,
            true,
            "reauth_required",
        )];
        let catalog = vec![catalog_model(
            "commandcode",
            "typesafe/jev",
            "TypeSafe Jev",
        )];

        let mut roles = HashMap::new();
        roles.insert("default".to_string(), "commandcode/typesafe/jev".to_string());

        let findings = evaluate_model_health(
            roles,
            HashMap::new(),
            &catalog,
            Some(&catalog),
            None,
            &providers,
        );

        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].code, "provider_reauth_required");
        assert_eq!(findings[0].severity, "error");
        assert!(
            findings[0].suggested_selector.is_none(),
            "Nessun rimpiazzo deve essere suggerito per login scaduto"
        );
    }

    #[test]
    fn chat_fallbacks_in_web_role_retain_genuine_removed_or_unconfigured_status() {
        let providers = vec![provider_summary("anthropic", true, true)];
        let catalog = vec![
            catalog_model_with_kind("web", "tavily", "Tavily", "search"),
            catalog_model("anthropic", "claude-3-5-sonnet", "Claude 3.5 Sonnet"),
        ];

        let mut roles = HashMap::new();
        roles.insert("web".to_string(), "web/tavily".to_string());

        let mut fallbacks = HashMap::new();
        // Fallback 0: modello chat rimosso assegnato alla catena web
        fallbacks.insert(
            "web".to_string(),
            vec!["anthropic/old-removed-model".to_string()],
        );

        let findings = evaluate_model_health(
            roles,
            fallbacks,
            &catalog,
            Some(&catalog),
            None,
            &providers,
        );

        // Il modello chat fallback inesistente deve mantenere la segnalazione removed bloccante
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].code, "removed");
        assert_eq!(findings[0].severity, "error");
        assert_eq!(findings[0].current_selector, "anthropic/old-removed-model");
    }


    #[test]
    fn test_benchmark_profile_ratings() {
        let elo1 = get_model_benchmark_profile("claude-opus-5", "Claude Opus 5");
        assert!(elo1 >= 1560);

        let elo2 = get_model_benchmark_profile("gemini-3.7-flash", "Gemini 3.7 Flash");
        assert_eq!(elo2, 1555);

        let elo3 = get_model_benchmark_profile("claude-sonnet-5", "Claude Sonnet 5");
        assert_eq!(elo3, 1520);

        let elo4 = get_model_benchmark_profile("deepseek-v4-flash", "DeepSeek V4 Flash");
        assert_eq!(elo4, 1465);

        let elo5 =
            get_model_benchmark_profile("gemini-3.1-flash-lite", "Gemini 3.1 Flash Lite");
        assert_eq!(elo5, 1410);
    }

    #[test]
    fn apply_model_fixes_aggiorna_config_yaml_esistente() {
        let dir = TestDir::new("fix-config-yaml");
        let agent = dir.path().join("agent");
        fs::create_dir_all(&agent).expect("creazione agent");
        let yaml = agent.join("config.yaml");
        fs::write(&yaml, "modelRoles:\n  default: old/model\n").expect("config.yaml iniziale");

        apply_model_fixes_in(
            &agent,
            vec![ModelFixItem {
                role: "default".to_string(),
                kind: "primary".to_string(),
                index: None,
                action: "replace".to_string(),
                new_selector: Some("new/model".to_string()),
            }],
        )
        .expect("applicazione fix");

        assert!(
            !agent.join("config.yml").exists(),
            "il fix non deve creare un config.yml accanto al config.yaml dell'utente"
        );
        let config = read_model_config_path(&yaml).expect("rilettura config.yaml");
        assert_eq!(
            config.model_roles.get("default"),
            Some(&"new/model".to_string())
        );
    }

    #[test]
    fn invalid_yaml_is_not_replaced_by_save() {
        let dir = TestDir::new("invalid-yaml");
        let path = dir.path().join("config.yml");
        let original = b"modelRoles: [unterminated";
        fs::write(&path, original).expect("scrittura fixture");

        let error = save_model_config_path(&path, &default_model_config())
            .expect_err("il salvataggio deve fallire");

        assert!(error.contains("Parsing YAML"));
        assert_eq!(fs::read(&path).expect("rilettura fixture"), original);
    }

    #[test]
    fn invalid_json_is_not_replaced_or_mapped_to_yaml() {
        let dir = TestDir::new("invalid-json");
        let json_path = dir.path().join("models.json");
        let yml_path = dir.path().join("models.yml");
        let original = b"{\"providers\": ";
        fs::write(&json_path, original).expect("scrittura fixture");

        let error = save_custom_providers_paths(&json_path, &yml_path, &sample_custom_providers())
            .expect_err("il salvataggio deve fallire");

        assert!(error.contains("Parsing JSON"));
        assert_eq!(fs::read(&json_path).expect("rilettura fixture"), original);
        assert!(!yml_path.exists());
    }

    #[test]
    fn model_save_preserves_unknown_root_and_retry_fields() {
        let dir = TestDir::new("yaml-extras");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            "unknownRoot:\n  keep: true\nretry:\n  backoffMs: 250\n  fallbackChains:\n    default: [old/model]\nmodelRoles:\n  default: old/model\n",
        )
        .expect("scrittura fixture");
        let mut config = default_model_config();
        config
            .model_roles
            .insert("default".to_string(), "new/model".to_string());

        save_model_config_path(&path, &config).expect("salvataggio config");

        let mapping = read_yaml_mapping(&path)
            .expect("lettura config")
            .expect("config presente");
        assert_eq!(
            mapping
                .get(yaml_key("unknownRoot"))
                .and_then(|value| value.get("keep"))
                .and_then(serde_yaml::Value::as_bool),
            Some(true)
        );
        assert_eq!(
            mapping
                .get(yaml_key("retry"))
                .and_then(|value| value.get("backoffMs"))
                .and_then(serde_yaml::Value::as_u64),
            Some(250)
        );
    }

    #[test]
    fn cache_warming_setting_reads_and_writes_preserving_providers() {
        let dir = TestDir::new("cache-warming");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            "providers:\n  customProvider:\n    apiKey: secret123\nunknownRoot: keep\n",
        )
        .expect("scrittura fixture");

        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        assert_eq!(parse_cache_warming(&mapping), "idle");

        let mut config = read_model_config_path(&path).expect("lettura config");
        assert_eq!(config.cache_warming, Some("idle".into()));
        config.cache_warming = Some("streaming".into());
        save_model_config_path(&path, &config).expect("salvataggio config");

        let updated = read_yaml_mapping(&path).expect("lettura").unwrap();
        assert_eq!(parse_cache_warming(&updated), "streaming");
        assert_eq!(
            updated
                .get(yaml_key("providers"))
                .and_then(|p| p.get("customProvider"))
                .and_then(|c| c.get("apiKey"))
                .and_then(serde_yaml::Value::as_str),
            Some("secret123")
        );
        assert_eq!(
            updated
                .get(yaml_key("unknownRoot"))
                .and_then(serde_yaml::Value::as_str),
            Some("keep")
        );
    }

    #[test]
    fn provider_save_preserves_unknown_fields_in_both_formats() {
        let dir = TestDir::new("provider-extras");
        let json_path = dir.path().join("models.json");
        let yml_path = dir.path().join("models.yml");
        fs::write(
            &json_path,
            r#"{
  "rootExtra": {"keep": true},
  "providers": {
    "custom": {
      "baseUrl": "https://old.example/v1",
      "apiKey": "old-secret",
      "api": "openai-completions",
      "providerExtra": 7,
      "models": [{
        "id": "model-a",
        "name": "Old",
        "contextWindow": 100,
        "maxTokens": 10,
        "reasoning": false,
        "input": ["text"],
        "modelExtra": "keep"
      }]
    }
  }
}"#,
        )
        .expect("scrittura JSON fixture");
        fs::write(
            &yml_path,
            "rootExtra:\n  keep: true\nproviders:\n  custom:\n    baseUrl: https://old.example/v1\n    apiKey: old-secret\n    api: openai-completions\n    providerExtra: 7\n    models:\n      - id: model-a\n        name: Old\n        contextWindow: 100\n        maxTokens: 10\n        reasoning: false\n        input: [text]\n        modelExtra: keep\n",
        )
        .expect("scrittura YAML fixture");

        save_custom_providers_paths(&json_path, &yml_path, &sample_custom_providers())
            .expect("salvataggio provider");

        let json: serde_json::Value =
            serde_json::from_slice(&fs::read(&json_path).expect("lettura JSON"))
                .expect("JSON valido");
        assert_eq!(
            json.pointer("/rootExtra/keep").and_then(|v| v.as_bool()),
            Some(true)
        );
        assert_eq!(
            json.pointer("/providers/custom/providerExtra")
                .and_then(|v| v.as_u64()),
            Some(7)
        );
        assert_eq!(
            json.pointer("/providers/custom/models/0/modelExtra")
                .and_then(|v| v.as_str()),
            Some("keep")
        );
        assert_eq!(
            json.pointer("/providers/custom/models/0/name")
                .and_then(|v| v.as_str()),
            Some("Model A updated")
        );

        let yaml = serde_yaml::Value::Mapping(
            read_yaml_mapping(&yml_path)
                .expect("lettura YAML")
                .expect("YAML presente"),
        );
        assert_eq!(
            yaml.get("providers")
                .and_then(|v| v.get("custom"))
                .and_then(|v| v.get("providerExtra"))
                .and_then(serde_yaml::Value::as_u64),
            Some(7)
        );
        assert_eq!(
            yaml.get("providers")
                .and_then(|v| v.get("custom"))
                .and_then(|v| v.get("models"))
                .and_then(serde_yaml::Value::as_sequence)
                .and_then(|models| models.first())
                .and_then(|v| v.get("modelExtra"))
                .and_then(serde_yaml::Value::as_str),
            Some("keep")
        );
    }


    #[test]
    fn input_vuoto_toglie_la_chiave_e_assente_la_conserva() {
        let existing: serde_yaml::Value =
            serde_yaml::from_str("[{id: a, input: [text]}, {id: b, input: [text]}]").expect("YAML");
        let desired: serde_yaml::Value =
            serde_yaml::from_str("[{id: a, input: []}, {id: b}, {id: c, input: []}]").expect("YAML");
        let merged = merge_provider_models(Some(&existing), &desired, "p").expect("unione");
        let expected: serde_yaml::Value =
            serde_yaml::from_str("[{id: a}, {id: b, input: [text]}, {id: c}]").expect("YAML");
        assert_eq!(merged, expected);
    }

    #[test]
    fn auth_discovery_e_chiavi_ignote_sopravvivono_al_salvataggio() {
        let dir = TestDir::new("provider-auth");
        let json_path = dir.path().join("models.json");
        let yml_path = dir.path().join("models.yml");
        fs::write(
            &yml_path,
            "providers:\n  ovhcloud:\n    baseUrl: https://old.example/v1\n    apiKey: old-secret\n    api: openai-completions\n    auth: none\n    headers:\n      X-Trace: keep\n    models:\n      - id: gpt-oss-20b\n        name: GPT OSS 20B\n",
        )
        .expect("scrittura fixture");

        let mut providers = read_custom_providers_paths(&json_path, &yml_path).expect("lettura");
        let def = providers.providers.get_mut("ovhcloud").expect("provider");
        assert_eq!(def.auth.as_deref(), Some("none"));
        assert_eq!(
            def.extra.get("headers").and_then(|v| v.get("X-Trace")).and_then(|v| v.as_str()),
            Some("keep")
        );
        def.discovery = Some(serde_json::json!({
            "type": "openai-models-list",
            "injectV1": false
        }));
        def.api_key = None; // redatta o assente: non deve cancellare nulla
        save_custom_providers_paths(&json_path, &yml_path, &providers).expect("salvataggio");

        let reread = read_custom_providers_paths(&json_path, &yml_path).expect("rilettura");
        let def = reread.providers.get("ovhcloud").expect("provider");
        assert_eq!(def.auth.as_deref(), Some("none"));
        assert_eq!(
            def.discovery.as_ref().and_then(|d| d.get("type")).and_then(|v| v.as_str()),
            Some("openai-models-list")
        );
        assert_eq!(
            def.discovery.as_ref().and_then(|d| d.get("injectV1")).and_then(|v| v.as_bool()),
            Some(false)
        );
        assert_eq!(
            def.extra.get("headers").and_then(|v| v.get("X-Trace")).and_then(|v| v.as_str()),
            Some("keep")
        );
        assert_eq!(
            def.api_key.as_deref(),
            Some("old-secret"),
            "una chiave redatta non cancella quella locale"
        );
    }

    #[test]
    fn rimozione_provider_tocca_solo_il_file_che_lo_contiene() {
        let dir = TestDir::new("provider-remove");
        let json_path = dir.path().join("models.json");
        let yml_path = dir.path().join("models.yml");
        fs::write(
            &json_path,
            r#"{"providers":{"ovhcloud":{"baseUrl":"https://oai.example/v1","models":[]},"altro":{"baseUrl":"https://altro.example/v1","models":[]}},"rootExtra":true}"#,
        )
        .expect("scrittura JSON");
        fs::write(
            &yml_path,
            "providers:\n  ovhcloud:\n    baseUrl: https://oai.example/v1\n    models: []\n  altro:\n    baseUrl: https://altro.example/v1\n    models: []\n",
        )
        .expect("scrittura YAML");

        remove_custom_provider_paths(&json_path, &yml_path, "sconosciuto").expect("no-op");
        remove_custom_provider_paths(&json_path, &yml_path, "ovhcloud").expect("rimozione");

        for path in [json_path.as_path(), yml_path.as_path()] {
            let root = read_yaml_mapping(path).expect("lettura").expect("file");
            let providers = root
                .get(yaml_key("providers"))
                .and_then(serde_yaml::Value::as_mapping)
                .expect("providers");
            assert!(providers.get(yaml_key("ovhcloud")).is_none(), "{}", path.display());
            assert!(providers.get(yaml_key("altro")).is_some(), "{}", path.display());
        }
        assert_eq!(
            read_yaml_mapping(&json_path)
                .expect("lettura")
                .expect("file")
                .get("rootExtra")
                .and_then(serde_yaml::Value::as_bool),
            Some(true)
        );
    }

    #[test]
    fn missing_files_create_defaults_and_new_configs() {
        let dir = TestDir::new("missing");
        let config_path = dir.path().join("config.yml");
        let json_path = dir.path().join("models.json");
        let yml_path = dir.path().join("models.yml");

        let config = read_model_config_path(&config_path).expect("default config");
        assert!(config.model_roles.is_empty());
        save_model_config_path(&config_path, &config).expect("creazione config");
        assert!(config_path.exists());

        let providers =
            read_custom_providers_paths(&json_path, &yml_path).expect("default provider");
        assert!(providers.providers.is_empty());
        save_custom_providers_paths(&json_path, &yml_path, &sample_custom_providers())
            .expect("creazione provider");
        assert!(json_path.exists());
        assert!(yml_path.exists());
    }

    #[test]
    fn atomic_write_cleans_temp_after_replace_error() {
        let dir = TestDir::new("temp-cleanup");
        let target = dir.path().join("target");
        fs::create_dir(&target).expect("creazione destinazione non sostituibile");

        atomic_write(&target, b"new contents").expect_err("replace deve fallire");

        let prefix = format!(".target.{}.", std::process::id());
        let leaked_temp = fs::read_dir(dir.path())
            .expect("lettura directory")
            .filter_map(Result::ok)
            .any(|entry| entry.file_name().to_string_lossy().starts_with(&prefix));
        assert!(!leaked_temp);
        assert!(target.is_dir());
    }

    #[test]
    fn concurrent_model_mutations_do_not_lose_roles() {
        let dir = TestDir::new("concurrency");
        let path = dir.path().join("config.yml");
        fs::write(&path, "unknownRoot: keep\n").expect("scrittura fixture");
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(8));
        let mut threads = Vec::new();

        for index in 0..8 {
            let path = path.clone();
            let barrier = barrier.clone();
            threads.push(std::thread::spawn(move || {
                barrier.wait();
                mutate_model_config_path(&path, |config| {
                    config
                        .model_roles
                        .insert(format!("role-{}", index), format!("model-{}", index));
                    Ok(())
                })
            }));
        }
        for thread in threads {
            thread
                .join()
                .expect("thread mutazione")
                .expect("mutazione config");
        }

        let config = read_model_config_path(&path).expect("lettura config finale");
        assert_eq!(config.model_roles.len(), 8);
        let mapping = read_yaml_mapping(&path)
            .expect("lettura YAML finale")
            .expect("config presente");
        assert_eq!(
            mapping
                .get(yaml_key("unknownRoot"))
                .and_then(serde_yaml::Value::as_str),
            Some("keep")
        );
    }

    #[test]
    fn fallback_on_and_extra_context_files_roundtrip_preserving_unrelated_keys() {
        let dir = TestDir::new("fallback-on-context-extra");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            "unknownRoot:\n  keep: true\nretry:\n  backoffMs: 250\n  maxRetries: 4\n  fallbackOn: usage-limit\n  fallbackChains:\n    default: [openai/gpt-4o]\ncontextFiles:\n  keepNested: 42\n  extra:\n    - AGENTS.local.md\nmodelRoles:\n  default: anthropic/claude-sonnet-4-5\n",
        )
        .expect("scrittura fixture");

        let mut config = read_model_config_path(&path).expect("lettura config iniziale");
        assert_eq!(config.fallback_on.as_deref(), Some("usage-limit"));
        assert_eq!(
            config.extra_context_files.as_deref(),
            Some(&["AGENTS.local.md".to_string()][..])
        );

        config.fallback_on = Some("except-usage-limit".to_string());
        config.extra_context_files = Some(vec![
            "AGENTS.local.md".to_string(),
            "  TEAM.instructions.md  ".to_string(),
            "AGENTS.local.md".to_string(),
        ]);
        save_model_config_path(&path, &config).expect("salvataggio config aggiornata");

        let reloaded = read_model_config_path(&path).expect("rilettura config");
        assert_eq!(reloaded.fallback_on.as_deref(), Some("except-usage-limit"));
        assert_eq!(
            reloaded.extra_context_files.as_deref(),
            Some(
                &[
                    "AGENTS.local.md".to_string(),
                    "TEAM.instructions.md".to_string()
                ][..]
            )
        );

        let mapping = read_yaml_mapping(&path)
            .expect("lettura YAML")
            .expect("config presente");
        assert_eq!(
            mapping
                .get(yaml_key("unknownRoot"))
                .and_then(|v| v.get("keep"))
                .and_then(serde_yaml::Value::as_bool),
            Some(true)
        );
        assert_eq!(
            mapping
                .get(yaml_key("retry"))
                .and_then(|v| v.get("backoffMs"))
                .and_then(serde_yaml::Value::as_u64),
            Some(250)
        );
        assert_eq!(
            mapping
                .get(yaml_key("retry"))
                .and_then(|v| v.get("maxRetries"))
                .and_then(serde_yaml::Value::as_u64),
            Some(4)
        );
        assert_eq!(
            mapping
                .get(yaml_key("contextFiles"))
                .and_then(|v| v.get("keepNested"))
                .and_then(serde_yaml::Value::as_u64),
            Some(42)
        );

        // Svuotando la lista, `contextFiles.extra` diventa `[]` preservando le altre chiavi.
        let mut cleared = reloaded;
        cleared.extra_context_files = Some(Vec::new());
        save_model_config_path(&path, &cleared).expect("salvataggio lista vuota");
        let after_clear = read_model_config_path(&path).expect("rilettura dopo svuotamento");
        assert_eq!(after_clear.extra_context_files, Some(Vec::new()));
    }

    #[test]
    fn invalid_fallback_on_and_extra_context_files_are_rejected_without_corrupting_file() {
        let dir = TestDir::new("invalid-fallback-context");
        let path = dir.path().join("config.yml");
        let initial_yaml =
            "retry:\n  fallbackOn: any\ncontextFiles:\n  extra:\n    - AGENTS.local.md\n";
        fs::write(&path, initial_yaml).expect("scrittura fixture");

        let base = read_model_config_path(&path).expect("lettura base");

        let mut bad_fallback = base.clone();
        bad_fallback.fallback_on = Some("invalid-mode".to_string());
        let err_fb = save_model_config_path(&path, &bad_fallback)
            .expect_err("modalita fallbackOn non valida deve fallire");
        // Il testo dell'errore dipende dalla lingua dell'interfaccia: si verifica
        // che nomini il campo rifiutato, non la frase esatta.
        assert!(err_fb.contains("retry.fallbackOn"), "errore inatteso: {err_fb}");

        for invalid_entry in [
            "",
            "   ",
            "AGENTS.md",
            "claude.md",
            "../secret.md",
            "sub/file.md",
            "sub\\file.md",
        ] {
            let mut bad_extra = base.clone();
            bad_extra.extra_context_files = Some(vec![invalid_entry.to_string()]);
            let err_extra = save_model_config_path(&path, &bad_extra)
                .expect_err("voce contextFiles.extra non valida deve fallire");
            assert!(
                err_extra.contains("contextFiles.extra"),
                "atteso il nome del campo rifiutato per '{}', ottenuto: {}",
                invalid_entry,
                err_extra
            );
        }

        // Il file su disco non deve essere stato alterato dai tentativi falliti.
        let intact = read_model_config_path(&path).expect("rilettura dopo errori");
        assert_eq!(intact.fallback_on.as_deref(), Some("any"));
        assert_eq!(
            intact.extra_context_files.as_deref(),
            Some(&["AGENTS.local.md".to_string()][..])
        );
    }

    #[test]
    fn prewalk_settings_defaults_on_missing_file() {
        let dir = TestDir::new("prewalk-defaults");
        let path = dir.path().join("config.yml");
        let settings = get_prewalk_settings_path(&path).expect("lettura default prewalk");
        assert_eq!(settings.into, "@smol");
        assert_eq!(settings.from, "@default");
    }

    #[test]
    fn prewalk_settings_roundtrip_preserving_unrelated_and_nested_keys() {
        let dir = TestDir::new("prewalk-roundtrip");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            r#"
unrelated: "kept"
prewalk:
  enabled: true
  otherKey: 42
"#,
        )
        .expect("scrittura config");

        let initial = get_prewalk_settings_path(&path).expect("lettura prewalk");
        assert_eq!(initial.into, "@smol");
        assert_eq!(initial.from, "@default");

        set_prewalk_settings_path(
            &path,
            PrewalkSettingsDto {
                into: "  openai/gpt-4o-mini  ".into(),
                from: "  @plan  ".into(),
            },
        )
        .expect("salvataggio prewalk");

        let reloaded = get_prewalk_settings_path(&path).expect("rilettura prewalk");
        assert_eq!(reloaded.into, "openai/gpt-4o-mini");
        assert_eq!(reloaded.from, "@plan");

        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        assert_eq!(
            mapping.get(yaml_key("unrelated")),
            Some(&serde_yaml::Value::String("kept".into()))
        );
        let prewalk_map = mapping
            .get(yaml_key("prewalk"))
            .unwrap()
            .as_mapping()
            .unwrap();
        assert_eq!(
            prewalk_map.get(yaml_key("enabled")),
            Some(&serde_yaml::Value::Bool(true))
        );
        assert_eq!(
            prewalk_map.get(yaml_key("into")),
            Some(&serde_yaml::Value::String("openai/gpt-4o-mini".into()))
        );
        assert_eq!(
            prewalk_map.get(yaml_key("from")),
            Some(&serde_yaml::Value::String("@plan".into()))
        );
    }

    #[test]
    fn prewalk_settings_reads_dotted_and_removes_on_save() {
        let dir = TestDir::new("prewalk-dotted");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            r#"
prewalk.into: "anthropic/claude-haiku-3-5"
prewalk.from: "anthropic/claude-sonnet-4-6"
"#,
        )
        .expect("scrittura config");

        let settings = get_prewalk_settings_path(&path).expect("lettura prewalk puntato");
        assert_eq!(settings.into, "anthropic/claude-haiku-3-5");
        assert_eq!(settings.from, "anthropic/claude-sonnet-4-6");

        set_prewalk_settings_path(
            &path,
            PrewalkSettingsDto {
                into: "anthropic/claude-haiku-3-5".into(),
                from: "anthropic/claude-sonnet-4-6".into(),
            },
        )
        .expect("salvataggio consolidato");

        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        assert!(mapping.get(yaml_key("prewalk.into")).is_none());
        assert!(mapping.get(yaml_key("prewalk.from")).is_none());
        assert!(mapping.get(yaml_key("prewalk")).is_some());
    }

    #[test]
    fn prewalk_settings_rejects_empty_without_corrupting_file() {
        let dir = TestDir::new("prewalk-invalid");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            r#"
prewalk:
  into: "original/into"
  from: "original/from"
"#,
        )
        .expect("scrittura config");

        let err1 = set_prewalk_settings_path(
            &path,
            PrewalkSettingsDto {
                into: "   ".into(),
                from: "valid/from".into(),
            },
        )
        .expect_err("into vuoto deve fallire");
        assert!(err1.contains("prewalk.into"));

        let err2 = set_prewalk_settings_path(
            &path,
            PrewalkSettingsDto {
                into: "valid/into".into(),
                from: "".into(),
            },
        )
        .expect_err("from vuoto deve fallire");
        assert!(err2.contains("prewalk.from"));

        let intact = get_prewalk_settings_path(&path).expect("rilettura");
        assert_eq!(intact.into, "original/into");
        assert_eq!(intact.from, "original/from");
    }

    #[test]
    fn override_agente_e_preset_di_avvio_preservano_il_resto() {
        let dir = std::env::temp_dir().join(format!("omp-studio-override-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.yml");
        std::fs::write(
            &path,
            "modelPreset: notte\ntask:\n  maxConcurrency: 4\ntask.agentModelOverrides:\n  scout: '@smol'\n",
        )
        .unwrap();

        set_agent_model_override_path(&path, "reviewer", "@slow").expect("override");
        set_config_text_path(&path, "modelPreset", None).expect("preset");

        let mapping = read_yaml_mapping(&path).unwrap().unwrap();
        assert!(mapping.get(yaml_key("modelPreset")).is_none());
        assert!(mapping.get(yaml_key("task.agentModelOverrides")).is_none());
        let task = mapping.get(yaml_key("task")).and_then(|v| v.as_mapping()).unwrap();
        assert_eq!(task.get(yaml_key("maxConcurrency")).and_then(|v| v.as_u64()), Some(4));
        let list = get_agent_model_overrides_path(&path).unwrap();
        let mut found: Vec<(String, String)> = list.into_iter().map(|e| (e.agent, e.model)).collect();
        found.sort();
        assert_eq!(
            found,
            [("reviewer".into(), "@slow".into()), ("scout".into(), "@smol".into())]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn subagent_model_settings_defaults_on_missing_file() {
        let dir = TestDir::new("subagent-defaults");
        let path = dir.path().join("config.yml");
        let settings = get_subagent_model_settings_path(&path).expect("lettura default subagenti");
        assert_eq!(settings.per_call_model, "off");
        assert!(settings.per_call_model_allow.is_empty());
        assert_eq!(settings.max_effort, "max");
        assert_eq!(settings.cap_effort_at_parent, None);
    }

    #[test]
    fn subagent_model_settings_roundtrip_preserving_unrelated_task_keys() {
        let dir = TestDir::new("subagent-roundtrip");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            r#"
task:
  maxConcurrency: 16
  disabledAgents: ["tester"]
"#,
        )
        .expect("scrittura config");

        set_subagent_model_settings_path(
            &path,
            SubagentModelSettingsDto {
                per_call_model: "on".into(),
                per_call_model_allow: vec![
                    " anthropic/claude-sonnet-4-6 ".into(),
                    "openai/gpt-4o".into(),
                    "anthropic/claude-sonnet-4-6".into(),
                ],
                max_effort: "high".into(),
                cap_effort_at_parent: Some(false),
            },
        )
        .expect("salvataggio subagent settings");

        let reloaded = get_subagent_model_settings_path(&path).expect("rilettura subagenti");
        assert_eq!(reloaded.per_call_model, "on");
        assert_eq!(
            reloaded.per_call_model_allow,
            vec!["anthropic/claude-sonnet-4-6", "openai/gpt-4o"]
        );
        assert_eq!(reloaded.max_effort, "high");
        assert_eq!(reloaded.cap_effort_at_parent, Some(false));

        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        let task_map = mapping.get(yaml_key("task")).unwrap().as_mapping().unwrap();
        assert_eq!(
            task_map.get(yaml_key("maxConcurrency")),
            Some(&serde_yaml::Value::Number(16.into()))
        );
        assert_eq!(
            task_map.get(yaml_key("perCallModel")),
            Some(&serde_yaml::Value::String("on".into()))
        );
        assert_eq!(
            task_map.get(yaml_key("maxEffort")),
            Some(&serde_yaml::Value::String("high".into()))
        );
        assert_eq!(
            task_map.get(yaml_key("capEffortAtParent")),
            Some(&serde_yaml::Value::Bool(false))
        );
    }

    #[test]
    fn subagent_model_settings_reads_dotted_and_cleans_on_save() {
        let dir = TestDir::new("subagent-dotted");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            r#"
task.perCallModel: "eval"
task.maxEffort: "medium"
task.capEffortAtParent: false
task.perCallModelAllow:
  - "google/gemini-2.5-pro"
"#,
        )
        .expect("scrittura config");

        let settings = get_subagent_model_settings_path(&path).expect("lettura dotted");
        assert_eq!(settings.per_call_model, "eval");
        assert_eq!(settings.max_effort, "medium");
        assert_eq!(settings.cap_effort_at_parent, Some(false));
        assert_eq!(settings.per_call_model_allow, vec!["google/gemini-2.5-pro"]);

        set_subagent_model_settings_path(&path, settings).expect("salvataggio consolidato");

        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        assert!(mapping.get(yaml_key("task.perCallModel")).is_none());
        assert!(mapping.get(yaml_key("task.maxEffort")).is_none());
        assert!(mapping.get(yaml_key("task.perCallModelAllow")).is_none());
        assert!(mapping.get(yaml_key("task.capEffortAtParent")).is_none());
        let task_map = mapping.get(yaml_key("task")).unwrap().as_mapping().unwrap();
        assert_eq!(
            task_map.get(yaml_key("capEffortAtParent")),
            Some(&serde_yaml::Value::Bool(false))
        );
        assert!(mapping.get(yaml_key("task")).is_some());
    }

    #[test]
    fn subagent_model_settings_rejects_invalid_values_without_corrupting_file() {
        let dir = TestDir::new("subagent-invalid");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            r#"
task:
  perCallModel: "off"
  maxEffort: "max"
"#,
        )
        .expect("scrittura config");

        let bad_mode = set_subagent_model_settings_path(
            &path,
            SubagentModelSettingsDto {
                per_call_model: "invalid_mode".into(),
                per_call_model_allow: vec![],
                max_effort: "max".into(),
                cap_effort_at_parent: None,
            },
        )
        .expect_err("modalita perCallModel invalida");
        assert!(bad_mode.contains("task.perCallModel"), "errore inatteso: {bad_mode}");

        let bad_effort = set_subagent_model_settings_path(
            &path,
            SubagentModelSettingsDto {
                per_call_model: "on".into(),
                per_call_model_allow: vec![],
                max_effort: "extreme".into(),
                cap_effort_at_parent: None,
            },
        )
        .expect_err("maxEffort invalido");
        assert!(bad_effort.contains("task.maxEffort"), "errore inatteso: {bad_effort}");

        let bad_allow_no_slash = set_subagent_model_settings_path(
            &path,
            SubagentModelSettingsDto {
                per_call_model: "on".into(),
                per_call_model_allow: vec!["no_slash_model".into()],
                max_effort: "high".into(),
                cap_effort_at_parent: None,
            },
        )
        .expect_err("allowlist senza slash deve fallire");
        assert!(
            bad_allow_no_slash.contains("allowlist"),
            "errore inatteso: {bad_allow_no_slash}"
        );

        let bad_allow_empty = set_subagent_model_settings_path(
            &path,
            SubagentModelSettingsDto {
                per_call_model: "on".into(),
                per_call_model_allow: vec!["   ".into()],
                max_effort: "high".into(),
                cap_effort_at_parent: None,
            },
        )
        .expect_err("allowlist con stringa vuota deve fallire");
        assert!(
            bad_allow_empty.contains("allowlist"),
            "errore inatteso: {bad_allow_empty}"
        );

        let intact = get_subagent_model_settings_path(&path).expect("rilettura");
        assert_eq!(intact.per_call_model, "off");
        assert_eq!(intact.max_effort, "max");
        assert!(intact.per_call_model_allow.is_empty());
        assert_eq!(intact.cap_effort_at_parent, None);
    }

    #[test]
    fn subagent_model_settings_preserves_absent_cap_effort_at_parent() {
        let dir = TestDir::new("subagent-cap-absent");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            r#"
task:
  perCallModel: "off"
  maxEffort: "max"
"#,
        )
        .expect("scrittura config");

        let mut settings = get_subagent_model_settings_path(&path).expect("lettura");
        assert_eq!(settings.cap_effort_at_parent, None);
        settings.max_effort = "high".into();
        set_subagent_model_settings_path(&path, settings).expect("salvataggio senza cap");

        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        let task_map = mapping.get(yaml_key("task")).unwrap().as_mapping().unwrap();
        assert!(task_map.get(yaml_key("capEffortAtParent")).is_none());

        set_subagent_model_settings_path(
            &path,
            SubagentModelSettingsDto {
                per_call_model: "off".into(),
                per_call_model_allow: vec![],
                max_effort: "high".into(),
                cap_effort_at_parent: Some(false),
            },
        )
        .expect("salvataggio cap esplicito");
        let explicit = get_subagent_model_settings_path(&path).expect("rilettura");
        assert_eq!(explicit.cap_effort_at_parent, Some(false));

        set_subagent_model_settings_path(
            &path,
            SubagentModelSettingsDto {
                per_call_model: "off".into(),
                per_call_model_allow: vec![],
                max_effort: "medium".into(),
                cap_effort_at_parent: None,
            },
        )
        .expect("salvataggio senza cap mantiene il valore esplicito");
        let preserved = get_subagent_model_settings_path(&path).expect("rilettura");
        assert_eq!(preserved.cap_effort_at_parent, Some(false));
        assert_eq!(preserved.max_effort, "medium");
    }

    #[test]
    fn agent_model_overrides_read_nested_and_dotted_and_remove_one_agent() {
        let dir = TestDir::new("agent-overrides");
        let path = dir.path().join("config.yml");
        assert!(get_agent_model_overrides_path(&path).expect("file assente").is_empty());

        fs::write(
            &path,
            "task:\n  maxConcurrency: 4\n  agentModelOverrides:\n    task: \"@task\"\n    scout:\n      - \"@smol\"\n      - openai/gpt-x\nmodelRoles:\n  smol: a/b\n",
        )
        .expect("scrittura config");
        let entries = get_agent_model_overrides_path(&path).expect("lettura");
        assert_eq!(
            entries,
            vec![
                AgentModelOverrideDto { agent: "scout".into(), model: "@smol, openai/gpt-x".into() },
                AgentModelOverrideDto { agent: "task".into(), model: "@task".into() },
            ]
        );

        remove_agent_model_override_path(&path, "task").expect("rimozione task");
        let names: Vec<String> = get_agent_model_overrides_path(&path)
            .expect("rilettura")
            .into_iter()
            .map(|entry| entry.agent)
            .collect();
        assert_eq!(names, vec!["scout"]);

        // L'ultimo override toglie la mappa; il resto di `task` e la radice restano.
        remove_agent_model_override_path(&path, "scout").expect("rimozione scout");
        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        let task = mapping.get(yaml_key("task")).and_then(|v| v.as_mapping()).expect("task");
        assert!(task.get(yaml_key("agentModelOverrides")).is_none());
        assert_eq!(task.get(yaml_key("maxConcurrency")).and_then(|v| v.as_u64()), Some(4));
        assert!(mapping.get(yaml_key("modelRoles")).is_some());

        let err = remove_agent_model_override_path(&path, "task").expect_err("agente senza override");
        assert!(
            err.contains("task") || err.contains("override"),
            "errore inatteso: {err}"
        );

        fs::write(&path, "task.agentModelOverrides:\n  reviewer: \"@slow\"\n").expect("scrittura config");
        assert_eq!(get_agent_model_overrides_path(&path).expect("lettura")[0].agent, "reviewer");
        remove_agent_model_override_path(&path, "reviewer").expect("rimozione puntata");
        let mapping = read_yaml_mapping(&path).expect("lettura").unwrap();
        assert!(mapping.get(yaml_key("task.agentModelOverrides")).is_none());
    }

    #[test]
    fn model_role_layers_presets_origins_and_list_values() {
        let dir = TestDir::new("role-layers");
        let global_path = dir.path().join("config.yml");
        fs::write(
            &global_path,
            "unknownRoot:\n  keep: true\nmodelRoleStorage: project\nmodelPreset: review\nmodelRoles:\n  default: global/default\n  smol:\n    - first/model\n    - second/model\n  custom: global/custom\nmodelPresets:\n  review:\n    modelRoles:\n      default: preset/default\n      smol: null\n    defaultThinkingLevel: high\n  other:\n    modelRoles:\n      default: other/default\n",
        )
        .expect("scrittura config globale");

        let mut config = read_model_config_path(&global_path).expect("lettura config globale");
        assert_eq!(config.model_role_storage, "project");
        assert_eq!(config.model_preset.as_deref(), Some("review"));
        assert_eq!(
            config.model_roles.get("smol").map(String::as_str),
            Some("first/model,second/model")
        );
        let review = config.model_presets.get("review").expect("preset review");
        assert_eq!(
            review.model_roles.get("default"),
            Some(&Some("preset/default".to_string()))
        );
        assert_eq!(review.model_roles.get("smol"), Some(&None));
        assert_eq!(review.default_thinking_level.as_deref(), Some("high"));

        let project_root = dir.path().join("project");
        fs::create_dir_all(project_root.join(".omp")).expect("cartella progetto");
        fs::write(
            project_root.join(".omp/config.yml"),
            "unknownProjectKey: keep\nmodelRoles:\n  default: project/default\n  custom: null\n  team-custom: project/team\nmodelPresets:\n  review:\n    modelRoles:\n      default: project-preset/default\n",
        )
        .expect("scrittura config progetto");

        let (roles, presets, error) = read_project_overlay(&project_root);
        assert_eq!(error, None);
        config.project_model_roles = roles;
        config.project_model_presets = presets;
        apply_model_layers(&mut config);

        assert_eq!(
            config.effective_model_roles.get("default").map(String::as_str),
            Some("project/default")
        );
        // Un null di progetto non cancella il valore globale: lo lascia ereditare.
        assert_eq!(
            config.effective_model_roles.get("custom").map(String::as_str),
            Some("global/custom")
        );
        assert_eq!(
            config.effective_model_roles.get("team-custom").map(String::as_str),
            Some("project/team")
        );
        assert_eq!(config.role_origins.get("default").map(String::as_str), Some("project"));
        assert_eq!(config.role_origins.get("custom").map(String::as_str), Some("global"));
        assert_eq!(config.role_origins.get("team-custom").map(String::as_str), Some("project"));
        assert_eq!(config.role_origins.get("smol").map(String::as_str), Some("global"));
        assert_eq!(config.effective_model_preset.as_deref(), Some("review"));
        assert_eq!(
            config
                .project_model_presets
                .get("review")
                .and_then(|preset| preset.model_roles.get("default")),
            Some(&Some("project-preset/default".to_string()))
        );

        config.model_preset = Some("missing".to_string());
        apply_model_layers(&mut config);
        assert_eq!(config.effective_model_preset, None);
    }

    #[cfg(unix)]
    #[test]
    fn project_roles_do_not_follow_links_to_another_profile() {
        let dir = TestDir::new("role-link");
        let project = dir.path().join("project");
        fs::create_dir(&project).unwrap();
        let other = dir.path().join("config.yml");
        fs::write(&other, "modelRoles: {default: original}").unwrap();
        std::os::unix::fs::symlink(dir.path(), project.join(".omp")).unwrap();
        assert!(read_project_overlay(&project).2.is_some());
        let roles = HashMap::from([("default".to_owned(), Some("other/model".to_owned()))]);
        assert!(save_project_model_roles_path(&project, &roles).is_err());
        assert_eq!(fs::read_to_string(other).unwrap(), "modelRoles: {default: original}");
    }

    #[test]
    fn save_project_model_roles_preserves_lists_chains_and_unknown_keys() {
        let dir = TestDir::new("project-role-save");
        let project_root = dir.path().join("project");
        fs::create_dir_all(project_root.join(".omp")).expect("cartella progetto");
        let project_config = project_root.join(".omp/config.yml");
        fs::write(
            &project_config,
            "unknownRoot:\n  keep: true\nretry:\n  fallbackChains:\n    default:\n      - a/first\n      - b/second\nmodelRoles:\n  default:\n    - first/model\n    - second/model\n  custom: old/custom\n  cleared: null\n  untouched: keep/untouched\n",
        )
        .expect("scrittura config progetto");

        let roles = HashMap::from([
            (
                "default".to_string(),
                Some("first/model,second/model".to_string()),
            ),
            ("custom".to_string(), Some("new/custom".to_string())),
            ("cleared".to_string(), None),
            ("team-custom".to_string(), Some("team/model".to_string())),
        ]);
        save_project_model_roles_path(&project_root, &roles).expect("salvataggio ruoli progetto");

        let mapping = read_yaml_mapping(&project_config).expect("lettura").expect("config");
        assert_eq!(
            mapping
                .get(yaml_key("unknownRoot"))
                .and_then(|v| v.get("keep"))
                .and_then(serde_yaml::Value::as_bool),
            Some(true)
        );
        let chain = mapping
            .get(yaml_key("retry"))
            .and_then(|v| v.get("fallbackChains"))
            .and_then(|v| v.get("default"))
            .and_then(serde_yaml::Value::as_sequence)
            .expect("catena preservata");
        assert_eq!(chain.len(), 2);
        assert_eq!(chain[0].as_str(), Some("a/first"));
        assert_eq!(chain[1].as_str(), Some("b/second"));

        let roles_map = mapping
            .get(yaml_key("modelRoles"))
            .and_then(serde_yaml::Value::as_mapping)
            .expect("modelRoles");
        let default = roles_map
            .get(yaml_key("default"))
            .and_then(serde_yaml::Value::as_sequence)
            .expect("lista preservata");
        assert_eq!(default[0].as_str(), Some("first/model"));
        assert_eq!(default[1].as_str(), Some("second/model"));
        assert_eq!(
            roles_map.get(yaml_key("custom")).and_then(serde_yaml::Value::as_str),
            Some("new/custom")
        );
        assert_eq!(roles_map.get(yaml_key("cleared")), Some(&serde_yaml::Value::Null));
        assert_eq!(
            roles_map.get(yaml_key("untouched")).and_then(serde_yaml::Value::as_str),
            Some("keep/untouched")
        );
        assert_eq!(
            roles_map.get(yaml_key("team-custom")).and_then(serde_yaml::Value::as_str),
            Some("team/model")
        );

        let missing = dir.path().join("missing");
        let error = save_project_model_roles_path(&missing, &roles).expect_err("progetto assente");
        assert!(error.contains("non trovata") || error.contains("not found"));
        assert!(!missing.exists());
    }

    #[test]
    fn save_global_config_preserves_role_storage_presets_and_preset() {
        let dir = TestDir::new("global-role-meta");
        let path = dir.path().join("config.yml");
        fs::write(
            &path,
            "modelRoleStorage: project\nmodelPreset: review\nmodelPresets:\n  review:\n    modelRoles:\n      default: a/b\nmodelRoles:\n  default: old/model\n  custom: keep/model\n",
        )
        .expect("scrittura config");
        let mut config = read_model_config_path(&path).expect("lettura");
        config
            .model_roles
            .insert("default".to_string(), "new/model".to_string());
        save_model_config_path(&path, &config).expect("salvataggio");

        let reread = read_model_config_path(&path).expect("rilettura");
        assert_eq!(reread.model_role_storage, "project");
        assert_eq!(reread.model_preset.as_deref(), Some("review"));
        assert!(reread.model_presets.contains_key("review"));
        assert_eq!(
            reread.model_roles.get("default").map(String::as_str),
            Some("new/model")
        );
        assert_eq!(
            reread.model_roles.get("custom").map(String::as_str),
            Some("keep/model")
        );
    }
}
