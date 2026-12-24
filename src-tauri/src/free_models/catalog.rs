//! Catalogo dei provider che offrono modelli gratuiti (FREE-030).
//!
//! La fonte e' `site/public/free-models.json` sul ramo `main` di GitHub: basta un push
//! per aggiornarla, senza una nuova release e senza dipendere da un dominio. La stessa copia e' inclusa nel binario e vale
//! quando il feed non risponde. La scoperta dal vivo resta la fonte su quali modelli
//! esistono; il catalogo spiega i provider, dice come riconoscerne i gratuiti e quali
//! modelli escludere.

use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub const FEED_URL: &str =
    "https://raw.githubusercontent.com/Bodyes26/OMP-Studio/main/site/public/free-models.json";
const CACHE_FILE_NAME: &str = "free-models-feed.json";
const FEED_TTL_MS: i64 = 6 * 60 * 60 * 1000;
const BUNDLED: &str = include_str!("../../../site/public/free-models.json");

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Localized {
    #[serde(default)]
    pub it: String,
    #[serde(default)]
    pub en: String,
}

impl Localized {
    pub fn get(&self) -> &str {
        let italian = crate::i18n::is_it();
        if (italian && !self.it.is_empty()) || self.en.is_empty() {
            &self.it
        } else {
            &self.en
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProviderStatus {
    /// Proposto nella sezione dei modelli gratuiti.
    Active,
    /// Funziona, ma con requisiti o limiti che lo rendono adatto solo a chi lo sceglie.
    Advanced,
    /// Non offre modelli gratuiti via API: mostrato con il motivo.
    Excluded,
    /// Servizio chiuso.
    Dead,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Stability {
    /// Piano gratuito permanente.
    Permanent,
    /// Modelli gratuiti a rotazione (stealth, anteprime a tempo).
    Rotating,
    /// Quota gratuita giornaliera o mensile su un account senza fatturazione.
    Quota,
    /// Credito di prova che finisce.
    Trial,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CustomAuth {
    /// Nessuna chiave: il servizio e' anonimo.
    None,
    ApiKey,
}

/// Provider personalizzato da aggiungere a `models.yml` quando omp non lo integra.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomTemplate {
    /// Id del provider in `models.yml`, cioe' il prefisso dei selettori.
    pub id: String,
    pub base_url: String,
    /// `openai-completions`, `openai-responses` o `anthropic-messages`.
    pub api: String,
    pub auth: CustomAuth,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpBinding {
    /// Provider integrato in omp: si collega con il login di omp.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub builtin_id: Option<String>,
    /// Provider da aggiungere in `models.yml` (anche come alternativa anonima a un
    /// integrato che chiede la chiave, come Kilo).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<CustomTemplate>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyInfo {
    pub text: Localized,
    /// Pagina del provider dove l'utente attiva o disattiva l'impostazione (FREE-022).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setting_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setting_label: Option<Localized>,
    /// `Some(true)`: i prompt dei modelli gratuiti possono servire all'addestramento.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trains_on_prompts: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceRef {
    pub url: String,
    pub checked_at: String,
}

/// Come riconoscere i modelli gratuiti di un provider. Un tipo sconosciuto (feed piu'
/// nuovo dell'app) non scopre nulla, senza rompere il resto del catalogo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Discovery {
    /// Catalogo pubblico in formato OpenRouter: prezzo zero esplicito su ogni voce.
    #[serde(rename_all = "camelCase")]
    OpenRouter { url: String },
    /// Catalogo pubblico del gateway Kilo: `isFree` e prezzo zero.
    #[serde(rename_all = "camelCase")]
    Kilo { url: String },
    /// Catalogo pubblico di Requesty: `input_price` e `output_price` a zero.
    #[serde(rename_all = "camelCase")]
    Requesty { url: String },
    /// Catalogo pubblico di OrcaRouter: id `-free` con prezzo per richiesta zero.
    #[serde(rename_all = "camelCase")]
    OrcaRouter { url: String },
    /// Catalogo pubblico in formato OpenAI con prezzi: suffisso `:free` e prezzo zero.
    #[serde(rename_all = "camelCase")]
    Nous { url: String },
    /// Elenco `/models` in formato OpenAI di un servizio anonimo: ogni modello e'
    /// gratuito perche' senza chiave non c'e' nulla da fatturare.
    #[serde(rename_all = "camelCase")]
    AnonymousList { url: String },
    /// Catalogo di omp, gratuiti per suffisso (`-free`, `:free`).
    OmpSuffix,
    /// Catalogo di omp, solo gli id elencati (glob con `*`). Con
    /// `requires_free_account` vale solo se l'utente conferma che il suo account non ha
    /// la fatturazione attiva: sullo stesso modello un account a pagamento paga.
    #[serde(rename_all = "camelCase")]
    OmpAllowlist {
        ids: Vec<String>,
        #[serde(default)]
        requires_free_account: bool,
    },
    /// Provider che serve solo modelli gratuiti: ogni suo modello conta.
    #[serde(rename_all = "camelCase")]
    FreeOnlyHost { host: String },
    None,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogProvider {
    pub id: String,
    pub label: String,
    pub status: ProviderStatus,
    /// Posizione fra i provider consigliati nel setup (FREE-031); assente = non consigliato.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recommended: Option<u32>,
    pub stability: Stability,
    /// Per `stability: trial`: la stessa chiave continua a fatturare a consumo
    /// quando la prova finisce. Assente = si', perche' un piano di prova senza
    /// garanzia contraria non deve entrare nel pool automatico (FREE-002).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bills_after_trial: Option<bool>,
    #[serde(default)]
    pub omp: OmpBinding,
    /// Requisito in una riga, mostrato nel setup.
    pub requirement: Localized,
    /// Spiegazione completa: account, carta, crediti, abbonamento, verifiche.
    pub details: Localized,
    /// Limiti e orario di reset.
    pub limits: Localized,
    pub privacy: PrivacyInfo,
    pub region: Localized,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signup_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keys_url: Option<String>,
    pub discovery: Discovery,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub excluded_reason: Option<Localized>,
    #[serde(default)]
    pub sources: Vec<SourceRef>,
}

impl CatalogProvider {
    /// Un piano di prova che dopo la quota fattura a consumo resta fuori dal
    /// pool automatico: la stessa chiave continuerebbe a rispondere a pagamento.
    pub fn bills_after_trial(&self) -> bool {
        self.bills_after_trial.unwrap_or(true)
    }
}

/// Preferenza curata su un modello: `boost` positivo lo anticipa nel pool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelHint {
    /// Selettore omp, con `*` come jolly.
    pub pattern: String,
    pub boost: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<Localized>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeniedModel {
    pub pattern: String,
    pub reason: Localized,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCatalog {
    pub version: u32,
    pub generated_at: String,
    #[serde(default)]
    pub providers: Vec<CatalogProvider>,
    #[serde(default)]
    pub model_hints: Vec<ModelHint>,
    #[serde(default)]
    pub denylist: Vec<DeniedModel>,
}

impl ProviderCatalog {
    pub fn provider(&self, id: &str) -> Option<&CatalogProvider> {
        self.providers.iter().find(|p| p.id == id)
    }

    /// Voce di catalogo a cui appartiene un provider omp (integrato o personalizzato).
    pub fn provider_for_omp(&self, omp_provider: &str) -> Option<&CatalogProvider> {
        self.providers.iter().find(|p| {
            p.omp.builtin_id.as_deref() == Some(omp_provider)
                || p.omp.custom.as_ref().is_some_and(|c| c.id == omp_provider)
        })
    }

    pub fn denied(&self, selector: &str) -> Option<&DeniedModel> {
        self.denylist.iter().find(|d| glob_match(&d.pattern, selector))
    }

    pub fn boost(&self, selector: &str) -> i32 {
        self.model_hints
            .iter()
            .filter(|h| glob_match(&h.pattern, selector))
            .map(|h| h.boost)
            .sum()
    }
}

/// Glob minimale: `*` vale qualunque sequenza, il resto e' letterale e senza
/// distinzione fra maiuscole e minuscole.
pub fn glob_match(pattern: &str, text: &str) -> bool {
    let pattern = pattern.to_ascii_lowercase();
    let text = text.to_ascii_lowercase();
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == text;
    }
    let mut rest = text.as_str();
    for (index, part) in parts.iter().enumerate() {
        if part.is_empty() {
            continue;
        }
        if index == 0 {
            match rest.strip_prefix(part) {
                Some(tail) => rest = tail,
                None => return false,
            }
        } else if index == parts.len() - 1 {
            return rest.ends_with(part);
        } else {
            match rest.find(part) {
                Some(at) => rest = &rest[at + part.len()..],
                None => return false,
            }
        }
    }
    true
}

pub fn bundled() -> ProviderCatalog {
    serde_json::from_str(BUNDLED).expect("site/public/free-models.json valido (test in catalog.rs)")
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedFeed {
    fetched_at: i64,
    catalog: ProviderCatalog,
}

fn cache_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(CACHE_FILE_NAME))
}

fn read_cache(app: &AppHandle) -> Option<CachedFeed> {
    let bytes = std::fs::read(cache_path(app)?).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Il piu' recente fra la copia scaricata e quella inclusa: un'app aggiornata non
/// torna indietro a un feed vecchio rimasto in cache.
fn newest(cached: Option<ProviderCatalog>) -> ProviderCatalog {
    let bundled = bundled();
    match cached {
        Some(catalog) if catalog.generated_at > bundled.generated_at => catalog,
        _ => bundled,
    }
}

/// Catalogo senza rete: cache o copia inclusa.
pub fn current(app: &AppHandle) -> ProviderCatalog {
    newest(read_cache(app).map(|c| c.catalog))
}

/// Scarica il feed se la cache ha piu' di 6 ore. Un errore di rete o un feed non
/// valido lasciano il catalogo precedente e tornano come messaggio.
pub async fn refresh(app: &AppHandle, client: &reqwest::Client) -> (ProviderCatalog, Option<String>) {
    let cached = read_cache(app);
    let now = Utc::now().timestamp_millis();
    if let Some(feed) = &cached {
        if now - feed.fetched_at < FEED_TTL_MS {
            return (newest(Some(feed.catalog.clone())), None);
        }
    }
    let fetched = async {
        let body = super::sources::fetch(client, FEED_URL).await?;
        serde_json::from_slice::<ProviderCatalog>(&body).map_err(|e| e.to_string())
    }
    .await;
    match fetched {
        Ok(catalog) => {
            if let Some(path) = cache_path(app) {
                let feed = CachedFeed {
                    fetched_at: now,
                    catalog: catalog.clone(),
                };
                if let Ok(bytes) = serde_json::to_vec_pretty(&feed) {
                    if let Some(parent) = path.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    let _ = crate::fs_atomic::atomic_write(&path, &bytes);
                }
            }
            (newest(Some(catalog)), None)
        }
        Err(error) => (newest(cached.map(|c| c.catalog)), Some(error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn il_catalogo_incluso_e_valido_e_coerente() {
        let catalog = bundled();
        assert!(catalog.version >= 1);
        let mut ids = std::collections::HashSet::new();
        for provider in &catalog.providers {
            assert!(ids.insert(provider.id.as_str()), "id doppio: {}", provider.id);
            assert!(!provider.requirement.it.is_empty() && !provider.requirement.en.is_empty(), "{}", provider.id);
            assert!(!provider.details.it.is_empty() && !provider.details.en.is_empty(), "{}", provider.id);
            assert!(!matches!(provider.discovery, Discovery::Unknown), "{}", provider.id);
            if matches!(provider.status, ProviderStatus::Excluded | ProviderStatus::Dead) {
                assert!(provider.excluded_reason.is_some(), "{} senza motivo", provider.id);
            } else {
                assert!(
                    provider.omp.builtin_id.is_some() || provider.omp.custom.is_some(),
                    "{} senza collegamento a omp",
                    provider.id
                );
            }
        }
        assert!(catalog.providers.iter().any(|p| p.recommended.is_some()));
    }

    #[test]
    fn glob_con_jolly() {
        assert!(glob_match("openrouter/*:free", "openrouter/meta/x:free"));
        assert!(glob_match("google/gemini-*-flash*", "google/gemini-3.8-flash-lite"));
        assert!(!glob_match("google/gemini-*-flash", "google/gemini-3.8-pro"));
        assert!(glob_match("zai/glm-4.7-flash", "ZAI/GLM-4.7-Flash"));
        assert!(!glob_match("zai/glm-4.7-flash", "zai/glm-4.7-flashx"));
        assert!(glob_match("*", "qualunque"));
    }

    #[test]
    fn tipo_di_scoperta_sconosciuto_non_rompe_il_feed() {
        let json = r#"{"version":2,"generatedAt":"2027-01-01T00:00:00Z","providers":[{"id":"x","label":"X","status":"active","stability":"rotating","requirement":{"it":"a","en":"a"},"details":{"it":"b","en":"b"},"limits":{"it":"","en":""},"privacy":{"text":{"it":"","en":""}},"region":{"it":"","en":""},"discovery":{"kind":"futureKind","url":"https://x"}}]}"#;
        let catalog: ProviderCatalog = serde_json::from_str(json).unwrap();
        assert_eq!(catalog.providers[0].discovery, Discovery::Unknown);
    }
}
