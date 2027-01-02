//! Scelte dell'utente sui modelli gratuiti (FREE-005, FREE-021, FREE-023, FREE-032).
//!
//! Sono separate dal registro: il registro e' lo stato di salute di questa macchina
//! (FREE-013), le scelte valgono per l'utente e viaggiano fra le macchine collegate
//! (categoria `free` della sincronizzazione delle impostazioni di omp).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const SETTINGS_FILE_NAME: &str = "free-models-settings.json";

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeModelsSettings {
    /// Ruolo `free` gestito da Studio (FREE-031, FREE-032).
    #[serde(default)]
    pub enabled: bool,
    /// Ordine scelto a mano per pool e riserve; vuoto = ordine di Studio. I modelli
    /// che non ci sono si accodano nell'ordine automatico. L'alias porta dentro le
    /// impostazioni di prima, dove i modelli fissati stavano in testa.
    #[serde(default, alias = "pinned")]
    pub order: Vec<String>,
    /// Modelli che l'utente non vuole nel pool.
    #[serde(default)]
    pub excluded_models: Vec<String>,
    /// Provider (id di omp) di cui l'utente non vuole i modelli gratuiti.
    #[serde(default)]
    pub excluded_providers: Vec<String>,
    /// Progetti in cui il ruolo `free` non vale (FREE-023), come percorsi della radice.
    #[serde(default)]
    pub excluded_projects: Vec<String>,
    /// Tipi di subagente che girano su `@free` (FREE-005).
    #[serde(default)]
    pub subagent_overrides: Vec<String>,
    /// Agente `free` che l'agente principale puo' scegliere (FREE-005).
    #[serde(default = "yes")]
    pub free_agent: bool,
    /// Automazioni e lavori in background di Studio su `free-auto` (FREE-021).
    #[serde(default)]
    pub background: bool,
    /// Provider a quota gratuita su account senza fatturazione: l'utente conferma che
    /// il suo account e' gratuito, altrimenti i loro modelli non entrano (FREE-002).
    #[serde(default)]
    pub confirmed_free_accounts: Vec<String>,
}

impl Default for FreeModelsSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            order: Vec::new(),
            excluded_models: Vec::new(),
            excluded_providers: Vec::new(),
            excluded_projects: Vec::new(),
            subagent_overrides: Vec::new(),
            free_agent: true,
            background: false,
            confirmed_free_accounts: Vec::new(),
        }
    }
}

fn dedup(list: &mut Vec<String>) {
    let mut seen = std::collections::HashSet::new();
    list.retain(|item| !item.trim().is_empty() && seen.insert(item.trim().to_string()));
    for item in list.iter_mut() {
        *item = item.trim().to_string();
    }
}

impl FreeModelsSettings {
    /// Elenchi senza doppioni e senza voci vuote; i progetti come radici canoniche.
    pub fn normalized(mut self) -> Self {
        dedup(&mut self.order);
        dedup(&mut self.excluded_models);
        dedup(&mut self.excluded_providers);
        self.excluded_projects = self
            .excluded_projects
            .iter()
            .map(|path| canonical_project(Path::new(path)).to_string_lossy().into_owned())
            .collect();
        dedup(&mut self.excluded_projects);
        dedup(&mut self.subagent_overrides);
        self.subagent_overrides.retain(|agent| agent != super::writer::FREE_AGENT_NAME);
        dedup(&mut self.confirmed_free_accounts);
        self
    }

    /// Vero se `cwd` (progetto, corsia o worktree) appartiene a un progetto escluso.
    pub fn excludes_project(&self, cwd: &Path) -> bool {
        if self.excluded_projects.is_empty() {
            return false;
        }
        let root = canonical_project(cwd);
        self.excluded_projects
            .iter()
            .any(|excluded| Path::new(excluded) == root.as_path())
    }
}

/// Radice del progetto: per un worktree la copia principale, cosi' l'esclusione vale
/// anche nelle corsie.
pub fn canonical_project(path: &Path) -> PathBuf {
    let resolved = crate::pty::resolve_project_root(&path.to_string_lossy())
        .map(PathBuf::from)
        .unwrap_or_else(|| path.to_path_buf());
    crate::lab::paths::canonical_project_path(&resolved)
}

pub fn path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(SETTINGS_FILE_NAME))
        .map_err(|error| {
            crate::tr!(
                format!("Cartella dati di Studio non disponibile: {error}"),
                format!("Studio data folder unavailable: {error}")
            )
        })
}

pub fn load_in(dir: &Path) -> FreeModelsSettings {
    std::fs::read(dir.join(SETTINGS_FILE_NAME))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<FreeModelsSettings>(&bytes).ok())
        .unwrap_or_default()
}

pub fn load(app: &AppHandle) -> FreeModelsSettings {
    path(app)
        .ok()
        .and_then(|path| path.parent().map(load_in))
        .unwrap_or_default()
}

pub fn save(app: &AppHandle, settings: &FreeModelsSettings) -> Result<(), String> {
    let path = path(app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(settings).map_err(|error| error.to_string())?;
    crate::fs_atomic::atomic_write(&path, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valori_mancanti_prendono_i_default() {
        let parsed: FreeModelsSettings = serde_json::from_str(r#"{"enabled":true}"#).unwrap();
        assert!(parsed.enabled);
        assert!(parsed.free_agent, "l'agente free e' attivo se non lo si spegne");
        assert!(!parsed.background);
        assert!(parsed.excluded_providers.is_empty());
    }

    #[test]
    fn i_fissati_di_prima_diventano_la_testa_dell_ordine() {
        let parsed: FreeModelsSettings =
            serde_json::from_str(r#"{"enabled":true,"pinned":["b/x","a/y"],"background":true}"#).unwrap();
        assert!(parsed.enabled && parsed.background, "il resto delle scelte resta");
        assert_eq!(parsed.order, ["b/x", "a/y"]);
        let saved = serde_json::to_value(&parsed).unwrap();
        assert_eq!(saved["order"], serde_json::json!(["b/x", "a/y"]));
        assert!(saved.get("pinned").is_none(), "si salva solo il campo nuovo");
    }

    #[test]
    fn normalizza_doppioni_e_agente_free() {
        let settings = FreeModelsSettings {
            order: vec!["a/b".into(), " a/b ".into(), "".into()],
            subagent_overrides: vec!["scout".into(), "free".into(), "scout".into()],
            ..Default::default()
        }
        .normalized();
        assert_eq!(settings.order, vec!["a/b".to_string()]);
        assert_eq!(settings.subagent_overrides, vec!["scout".to_string()]);
    }
}
