//! Fonti dei modelli gratuiti (FREE-002, FREE-003, FREE-010).
//!
//! OpenRouter e Kilo si leggono dai cataloghi pubblici: dichiarano prezzo, strumenti,
//! scadenza e addestramento, che il catalogo di omp non riporta. OpenCode Go e i
//! provider personalizzati arrivano dal catalogo di omp, dove pero' `cost: 0` compare
//! anche con prezzo sconosciuto: li' vale solo la gratuita' per costruzione.

use crate::models_ops::{CustomProvidersFile, ModelDto};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub const OPENROUTER_MODELS_URL: &str = "https://openrouter.ai/api/v1/models";
pub const KILO_MODELS_URL: &str = "https://api.kilo.ai/api/gateway/models";

/// Provider che instradano solo verso modelli gratuiti: ogni loro modello conta come
/// gratuito. Si riconoscono dall'host di `baseUrl` in `models.yml`.
const FREE_ONLY_HOSTS: &[&str] = &["freeai.com"];

/// Provider letti dai loro cataloghi pubblici: le loro righe nel catalogo di omp
/// sarebbero doppioni con meno informazioni.
const DIRECT_PROVIDERS: &[&str] = &["openrouter", "kilo"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FreeBasis {
    /// `:free`, `-free` o `openrouter/free`.
    Suffix,
    /// Prezzo zero dichiarato esplicitamente dall'API del provider.
    DeclaredZeroPrice,
    /// Il provider marca il modello come gratuito (`isFree` di Kilo) con prezzo zero.
    ProviderFlag,
    /// Il provider serve solo modelli gratuiti.
    FreeOnlyProvider,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeCandidate {
    pub selector: String,
    pub provider: String,
    pub model_id: String,
    pub name: String,
    pub source: String,
    pub basis: FreeBasis,
    pub context_window: Option<u64>,
    /// `None`: il catalogo non lo dice, decide la prova.
    pub tools: Option<bool>,
    pub text_io: bool,
    pub expires_at: Option<String>,
    pub trains_on_prompts: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct CatalogList {
    data: Vec<CatalogModel>,
}

/// Forma comune di OpenRouter e Kilo (Kilo aggiunge `isFree` e `mayTrainOnYourPrompts`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogModel {
    id: String,
    name: Option<String>,
    #[serde(rename = "context_length")]
    context_length: Option<u64>,
    architecture: Option<Architecture>,
    #[serde(default)]
    pricing: HashMap<String, Value>,
    #[serde(rename = "supported_parameters")]
    supported_parameters: Option<Vec<String>>,
    #[serde(rename = "expiration_date")]
    expiration_date: Option<String>,
    is_free: Option<bool>,
    may_train_on_your_prompts: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct Architecture {
    #[serde(default)]
    input_modalities: Vec<String>,
    #[serde(default)]
    output_modalities: Vec<String>,
}

/// Vero solo se ogni voce di prezzo e' uno zero esplicito: una voce a lista
/// (`overrides`), negativa (`-1` = prezzo variabile) o illeggibile esclude il modello.
fn pricing_all_zero(pricing: &HashMap<String, Value>) -> bool {
    !pricing.is_empty()
        && pricing
            .iter()
            .filter(|(key, _)| key.as_str() != "discount")
            .all(|(_, value)| match value {
                Value::String(text) => text.trim().parse::<f64>().is_ok_and(|n| n == 0.0),
                Value::Number(number) => number.as_f64() == Some(0.0),
                _ => false,
            })
}

fn text_io(architecture: Option<&Architecture>) -> bool {
    architecture.is_some_and(|a| {
        a.input_modalities.iter().any(|m| m == "text")
            && a.output_modalities.iter().any(|m| m == "text")
    })
}

fn candidate(model: CatalogModel, provider: &str, basis: FreeBasis) -> FreeCandidate {
    FreeCandidate {
        selector: format!("{provider}/{}", model.id),
        provider: provider.to_string(),
        name: model.name.unwrap_or_else(|| model.id.clone()),
        source: provider.to_string(),
        basis,
        context_window: model.context_length,
        tools: Some(
            model
                .supported_parameters
                .as_ref()
                .is_some_and(|params| params.iter().any(|p| p == "tools")),
        ),
        text_io: text_io(model.architecture.as_ref()),
        expires_at: model.expiration_date.filter(|d| !d.trim().is_empty()),
        trains_on_prompts: model.may_train_on_your_prompts,
        model_id: model.id,
    }
}

pub fn parse_openrouter(body: &[u8]) -> Result<Vec<FreeCandidate>, String> {
    let list: CatalogList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .filter_map(|model| {
            if !pricing_all_zero(&model.pricing) {
                return None;
            }
            let basis = if model.id.ends_with(":free") || model.id == "openrouter/free" {
                FreeBasis::Suffix
            } else {
                FreeBasis::DeclaredZeroPrice
            };
            Some(candidate(model, "openrouter", basis))
        })
        .collect())
}

pub fn parse_kilo(body: &[u8]) -> Result<Vec<FreeCandidate>, String> {
    let list: CatalogList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .filter(|model| model.is_free == Some(true) && pricing_all_zero(&model.pricing))
        .map(|model| candidate(model, "kilo", FreeBasis::ProviderFlag))
        .collect())
}

fn host_of(base_url: &str) -> Option<String> {
    let url = reqwest::Url::parse(base_url.trim()).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    Some(host.strip_prefix("www.").unwrap_or(&host).to_string())
}

/// Provider personalizzati di `models.yml` che puntano a un servizio solo gratuito.
pub fn free_only_providers(custom: &CustomProvidersFile) -> HashSet<String> {
    custom
        .providers
        .iter()
        .filter(|(_, def)| {
            host_of(&def.base_url).is_some_and(|host| {
                FREE_ONLY_HOSTS
                    .iter()
                    .any(|free| host == *free || host.ends_with(&format!(".{free}")))
            })
        })
        .map(|(id, _)| id.clone())
        .collect()
}

fn free_by_suffix(model: &ModelDto) -> bool {
    model.selector.ends_with(":free") || model.id.ends_with("-free")
}

pub fn from_omp_catalog(models: &[ModelDto], free_only: &HashSet<String>) -> Vec<FreeCandidate> {
    models
        .iter()
        .filter(|m| m.kind == "chat" && !DIRECT_PROVIDERS.contains(&m.provider.as_str()))
        .filter_map(|m| {
            let basis = if free_only.contains(&m.provider) {
                FreeBasis::FreeOnlyProvider
            } else if free_by_suffix(m) {
                FreeBasis::Suffix
            } else {
                return None;
            };
            Some(FreeCandidate {
                selector: m.selector.clone(),
                provider: m.provider.clone(),
                model_id: m.id.clone(),
                name: m.name.clone(),
                source: "omp".to_string(),
                basis,
                context_window: m.context_window,
                tools: None,
                text_io: m
                    .input
                    .as_ref()
                    .map_or(true, |input| input.iter().any(|i| i == "text")),
                expires_at: None,
                trains_on_prompts: None,
            })
        })
        .collect()
}

pub async fn fetch(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    response
        .bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models_ops::{CustomProviderDef, ModelCost};

    const OPENROUTER: &[u8] = include_bytes!("fixtures/openrouter-models.json");
    const KILO: &[u8] = include_bytes!("fixtures/kilo-models.json");

    fn omp_model(provider: &str, id: &str, cost: Option<f64>) -> ModelDto {
        ModelDto {
            id: id.to_string(),
            name: id.to_string(),
            provider: provider.to_string(),
            selector: format!("{provider}/{id}"),
            kind: "chat".to_string(),
            context_window: Some(262_144),
            max_tokens: None,
            reasoning: None,
            thinking: None,
            input: Some(vec!["text".to_string()]),
            cost: cost.map(|c| ModelCost {
                input: Some(c),
                output: Some(c),
                cache_read: None,
                cache_write: None,
            }),
            is_custom: false,
        }
    }

    #[test]
    fn openrouter_tiene_solo_i_prezzi_zero_espliciti() {
        let found = parse_openrouter(OPENROUTER).expect("fixture");
        let selectors: Vec<&str> = found.iter().map(|c| c.selector.as_str()).collect();
        assert_eq!(
            selectors,
            [
                "openrouter/meta/muse-ember-1.1:free",
                "openrouter/google/lyria-3-clip-preview",
                "openrouter/openrouter/free"
            ]
        );
        let muse = &found[0];
        assert_eq!(muse.basis, FreeBasis::Suffix);
        assert_eq!(muse.tools, Some(true));
        assert_eq!(muse.context_window, Some(1_048_576));
        assert!(muse.text_io);
        let lyria = &found[1];
        assert_eq!(lyria.basis, FreeBasis::DeclaredZeroPrice);
        assert_eq!(lyria.tools, Some(false));
    }

    #[test]
    fn kilo_richiede_flag_e_prezzo_zero() {
        let found = parse_kilo(KILO).expect("fixture");
        let selectors: Vec<&str> = found.iter().map(|c| c.selector.as_str()).collect();
        assert_eq!(
            selectors,
            ["kilo/kilo-auto/free", "kilo/stealth/glyph-cluster"]
        );
        assert!(found.iter().all(|c| c.basis == FreeBasis::ProviderFlag));
        assert!(found.iter().all(|c| c.trains_on_prompts == Some(true)));
    }

    #[test]
    fn prezzo_variabile_o_a_scaglioni_non_e_gratuito() {
        let pricing = |pairs: &[(&str, Value)]| -> HashMap<String, Value> {
            pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.clone()))
                .collect()
        };
        assert!(!pricing_all_zero(&pricing(&[
            ("prompt", "-1".into()),
            ("completion", "0".into())
        ])));
        assert!(!pricing_all_zero(&pricing(&[
            ("prompt", "0".into()),
            ("overrides", serde_json::json!([{"prompt": "0.1"}]))
        ])));
        assert!(!pricing_all_zero(&HashMap::new()));
        assert!(pricing_all_zero(&pricing(&[
            ("prompt", "0".into()),
            ("discount", 0.into())
        ])));
    }

    #[test]
    fn catalogo_omp_non_si_fida_del_costo_zero() {
        let models = vec![
            omp_model("opencode-go", "muse-ember-1.1-free", Some(0.0)),
            omp_model("opencode-go", "deepseek-v4.1-flash", Some(0.0)),
            omp_model("openrouter", "meta/muse-ember-1.1:free", Some(0.0)),
            omp_model("free-ai", "auto/coding:free", None),
            omp_model("free-ai", "glm-5.3", None),
        ];
        let mut custom = CustomProvidersFile {
            providers: HashMap::new(),
        };
        custom.providers.insert(
            "free-ai".to_string(),
            CustomProviderDef {
                base_url: "https://www.freeai.com/api/v1".to_string(),
                api_key: None,
                api: None,
                models: Vec::new(),
            },
        );
        let found = from_omp_catalog(&models, &free_only_providers(&custom));
        let got: Vec<(&str, FreeBasis)> = found
            .iter()
            .map(|c| (c.selector.as_str(), c.basis))
            .collect();
        assert_eq!(
            got,
            [
                ("opencode-go/muse-ember-1.1-free", FreeBasis::Suffix),
                ("free-ai/auto/coding:free", FreeBasis::FreeOnlyProvider),
                ("free-ai/glm-5.3", FreeBasis::FreeOnlyProvider),
            ]
        );
        assert!(found.iter().all(|c| c.tools.is_none()));
    }
}
