//! Fonti dei modelli gratuiti (FREE-002, FREE-003, FREE-010, FREE-030).
//!
//! La scoperta e' guidata dal catalogo dei provider: ogni voce dice da quale
//! catalogo pubblico leggere i modelli, oppure come riconoscerli nel catalogo di
//! omp. I cataloghi pubblici dichiarano prezzo, strumenti, scadenza e
//! addestramento, che il catalogo di omp non riporta; per i modelli presi da omp
//! vale invece solo la gratuita' per costruzione (suffisso, elenco curato,
//! provider solo-gratuito).
//!
//! FREE-002: un modello del catalogo pubblico e' gratuito solo con prezzi zero
//! espliciti. Un prezzo negativo (variabile), a scaglioni, o assente lo esclude.
//! Fanno eccezione i casi in cui la gratuita' e' dichiarata per costruzione:
//! suffisso `:free`/`-free`, flag del provider, provider solo-gratuito, elenco
//! anonimo senza chiave. Un elenco anonimo non ha nulla da fatturare: i prezzi
//! del suo catalogo riguardano le chiamate autenticate.

use super::catalog::{glob_match, CatalogProvider, Discovery, ProviderCatalog, ProviderStatus};
use super::SourceReport;
use crate::models_ops::{CustomProvidersFile, ModelDto};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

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
    /// Gratuito solo su un account senza fatturazione (quota del piano gratuito):
    /// entra nel pool dopo la conferma dell'utente (FREE-002).
    #[serde(default)]
    pub needs_free_account: bool,
}

#[derive(Debug, Deserialize)]
struct CatalogList {
    data: Vec<CatalogModel>,
}

/// Forma comune di OpenRouter, Kilo e Nous (Kilo aggiunge `isFree` e
/// `mayTrainOnYourPrompts`; nous mette gli scaglioni dentro `pricing`).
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
    // Alcuni cataloghi scrivono `null` invece di omettere la lista.
    #[serde(default)]
    input_modalities: Option<Vec<String>>,
    #[serde(default)]
    output_modalities: Option<Vec<String>>,
}

/// Vero solo se ogni voce di prezzo e' uno zero esplicito: una voce a lista
/// (`overrides`, `tiers`), negativa (`-1` = prezzo variabile) o illeggibile
/// esclude il modello.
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

fn has_text(modalities: &Option<Vec<String>>) -> bool {
    modalities
        .as_ref()
        .is_none_or(|list| list.iter().any(|modality| modality == "text"))
}

fn text_io(architecture: Option<&Architecture>) -> bool {
    architecture.is_none_or(|a| has_text(&a.input_modalities) && has_text(&a.output_modalities))
}

fn tools_from_parameters(parameters: Option<&Vec<String>>) -> Option<bool> {
    parameters.map(|params| params.iter().any(|p| p == "tools"))
}

/// Suffisso che dichiara la gratuita' da solo. `…/free` copre gli instradatori
/// automatici (`openrouter/free`, `orcarouter/free`), che non hanno un prezzo.
fn suffix_free(id: &str) -> bool {
    id.ends_with(":free") || id.ends_with("-free") || id.ends_with("/free")
}

fn candidate(
    model: CatalogModel,
    provider: &str,
    source: &str,
    basis: FreeBasis,
) -> FreeCandidate {
    FreeCandidate {
        selector: format!("{provider}/{}", model.id),
        provider: provider.to_string(),
        name: model.name.unwrap_or_else(|| model.id.clone()),
        source: source.to_string(),
        basis,
        context_window: model.context_length,
        tools: tools_from_parameters(model.supported_parameters.as_ref()),
        text_io: text_io(model.architecture.as_ref()),
        expires_at: model.expiration_date.filter(|d| !d.trim().is_empty()),
        trains_on_prompts: model.may_train_on_your_prompts,
        needs_free_account: false,
        model_id: model.id,
    }
}

/// OpenRouter dichiara il prezzo su ogni voce: solo gli zero espliciti sono gratuiti.
pub fn parse_openrouter(
    body: &[u8],
    provider: &str,
    source: &str,
) -> Result<Vec<FreeCandidate>, String> {
    let list: CatalogList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .filter(|model| pricing_all_zero(&model.pricing))
        .map(|model| {
            let basis = if suffix_free(&model.id) {
                FreeBasis::Suffix
            } else {
                FreeBasis::DeclaredZeroPrice
            };
            candidate(model, provider, source, basis)
        })
        .collect())
}

/// Kilo segnala i gratuiti con `isFree`; il prezzo zero resta obbligatorio.
pub fn parse_kilo(
    body: &[u8],
    provider: &str,
    source: &str,
) -> Result<Vec<FreeCandidate>, String> {
    let list: CatalogList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .filter(|model| model.is_free == Some(true) && pricing_all_zero(&model.pricing))
        .map(|model| candidate(model, provider, source, FreeBasis::ProviderFlag))
        .collect())
}

/// Nous Portal gratis solo con `:free` e prezzo zero su ogni voce.
pub fn parse_nous(body: &[u8], provider: &str, source: &str) -> Result<Vec<FreeCandidate>, String> {
    let list: CatalogList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .filter(|model| model.id.ends_with(":free") && pricing_all_zero(&model.pricing))
        .map(|model| candidate(model, provider, source, FreeBasis::Suffix))
        .collect())
}

#[derive(Debug, Deserialize)]
struct RequestyList {
    data: Vec<RequestyModel>,
}

#[derive(Debug, Deserialize)]
struct RequestyModel {
    id: String,
    name: Option<String>,
    context_window: Option<u64>,
    #[serde(default)]
    input_price: Option<f64>,
    #[serde(default)]
    output_price: Option<f64>,
    /// Scaglioni oltre i quali il prezzo puo' cambiare: un prezzo diverso da zero
    /// in un scaglione rende il modello a pagamento oltre quella soglia.
    #[serde(default)]
    pricing: Option<Vec<RequestyTier>>,
    supports_tool_calling: Option<bool>,
    #[serde(default)]
    data_used_for_training: Option<bool>,
    #[serde(default)]
    retirement_date: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RequestyTier {
    #[serde(default)]
    input_price: Option<f64>,
    #[serde(default)]
    output_price: Option<f64>,
}

fn requesty_free(model: &RequestyModel) -> bool {
    let zero = |price: Option<f64>| price == Some(0.0);
    zero(model.input_price)
        && zero(model.output_price)
        && model.pricing.as_ref().is_none_or(|tiers| {
            tiers
                .iter()
                .all(|tier| zero(tier.input_price) && zero(tier.output_price))
        })
}

pub fn parse_requesty(
    body: &[u8],
    provider: &str,
    source: &str,
) -> Result<Vec<FreeCandidate>, String> {
    let list: RequestyList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .filter(requesty_free)
        .map(|model| FreeCandidate {
            selector: format!("{provider}/{}", model.id),
            provider: provider.to_string(),
            name: model.name.unwrap_or_else(|| model.id.clone()),
            source: source.to_string(),
            basis: FreeBasis::DeclaredZeroPrice,
            context_window: model.context_window,
            tools: model.supports_tool_calling,
            // Il campo `api` del catalogo e' sempre `chat`.
            text_io: true,
            expires_at: model.retirement_date.filter(|d| !d.trim().is_empty()),
            trains_on_prompts: model.data_used_for_training,
            needs_free_account: false,
            model_id: model.id,
        })
        .collect())
}

#[derive(Debug, Deserialize)]
struct OrcaList {
    data: Vec<OrcaModel>,
}

#[derive(Debug, Deserialize)]
struct OrcaModel {
    id: String,
    name: Option<String>,
    context_length: Option<u64>,
    #[serde(default)]
    pricing: Option<HashMap<String, Value>>,
    supported_parameters: Option<Vec<String>>,
    architecture: Option<Architecture>,
}

/// OrcaRouter: alias `-free` con prezzo per richiesta zero. `orcarouter/free` e'
/// l'instradatore automatico verso i soli gratuiti, senza un prezzo da leggere.
fn orca_free(model: &OrcaModel) -> bool {
    if model.id.ends_with("/free") {
        return true;
    }
    model.id.ends_with("-free")
        && model
            .pricing
            .as_ref()
            .is_some_and(pricing_all_zero)
}

pub fn parse_orcarouter(
    body: &[u8],
    provider: &str,
    source: &str,
) -> Result<Vec<FreeCandidate>, String> {
    let list: OrcaList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .filter(orca_free)
        .map(|model| FreeCandidate {
            selector: format!("{provider}/{}", model.id),
            provider: provider.to_string(),
            name: model.name.unwrap_or_else(|| model.id.clone()),
            source: source.to_string(),
            basis: FreeBasis::Suffix,
            context_window: model.context_length,
            tools: tools_from_parameters(model.supported_parameters.as_ref()),
            text_io: text_io(model.architecture.as_ref()),
            expires_at: None,
            trains_on_prompts: None,
            needs_free_account: false,
            model_id: model.id,
        })
        .collect())
}

#[derive(Debug, Deserialize)]
struct OpenAiList {
    data: Vec<OpenAiModel>,
}

/// Elenco `/models` in formato OpenAI. Oltre a `context_length` alcune
/// implementazioni usano `context_window`.
#[derive(Debug, Deserialize)]
struct OpenAiModel {
    id: String,
    name: Option<String>,
    #[serde(default, alias = "context_window")]
    context_length: Option<u64>,
}

/// Servizio anonimo: senza chiave non c'e' nulla da fatturare, quindi ogni
/// modello e' gratuito (con la quota per IP del servizio).
pub fn parse_anonymous_list(
    body: &[u8],
    provider: &str,
    source: &str,
) -> Result<Vec<FreeCandidate>, String> {
    let list: OpenAiList = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(list
        .data
        .into_iter()
        .map(|model| FreeCandidate {
            selector: format!("{provider}/{}", model.id),
            provider: provider.to_string(),
            name: model.name.unwrap_or_else(|| model.id.clone()),
            source: source.to_string(),
            basis: FreeBasis::FreeOnlyProvider,
            context_window: model.context_length,
            // L'elenco non dice quali parametri accetta: decide la prova.
            tools: None,
            text_io: true,
            expires_at: None,
            trains_on_prompts: None,
            needs_free_account: false,
            model_id: model.id,
        })
        .collect())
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

pub(crate) fn host_of(base_url: &str) -> Option<String> {
    let url = reqwest::Url::parse(base_url.trim()).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    Some(host.strip_prefix("www.").unwrap_or(&host).to_string())
}

/// Il provider personalizzato punta allo stesso servizio dell'host del catalogo.
pub(crate) fn host_matches(host: &str, base_url: &str) -> bool {
    let host = host.trim().trim_start_matches('.').to_ascii_lowercase();
    host_of(base_url).is_some_and(|found| {
        found == host || found.ends_with(&format!(".{host}"))
    })
}

/// Id omp con cui un provider del catalogo e' raggiungibile: il provider
/// personalizzato scritto in `models.yml`, altrimenti l'integrato. Senza nessuno
/// dei due (provider personalizzato non ancora collegato) non si scopre nulla:
/// omp non saprebbe usarlo.
pub fn omp_provider_id(
    provider: &CatalogProvider,
    custom: &CustomProvidersFile,
) -> Option<String> {
    if let Some(template) = &provider.omp.custom {
        if custom.providers.contains_key(&template.id) {
            return Some(template.id.clone());
        }
    }
    provider.omp.builtin_id.clone()
}

fn free_by_suffix(model: &ModelDto) -> bool {
    model.selector.ends_with(":free") || model.id.ends_with("-free")
}

fn from_omp_model(
    model: &ModelDto,
    provider: &str,
    source: &str,
    basis: FreeBasis,
    needs_free_account: bool,
) -> FreeCandidate {
    FreeCandidate {
        selector: model.selector.clone(),
        provider: provider.to_string(),
        model_id: model.id.clone(),
        name: model.name.clone(),
        source: source.to_string(),
        basis,
        context_window: model.context_window,
        tools: None,
        text_io: model
            .input
            .as_ref()
            .is_none_or(|input| input.iter().any(|i| i == "text")),
        expires_at: None,
        trains_on_prompts: None,
        needs_free_account,
    }
}

fn allowlist_matches(ids: &[String], model: &ModelDto) -> bool {
    ids.iter()
        .any(|pattern| glob_match(pattern, &model.selector) || glob_match(pattern, &model.id))
}

/// I cataloghi pubblici non sempre dichiarano il contesto (OrcaRouter). Se omp
/// conosce gia' lo stesso selettore, il suo dato e' meglio di un `None` che
/// escluderebbe il modello per contesto sconosciuto.
fn enrich_from_omp(candidates: &mut [FreeCandidate], models: &[ModelDto]) {
    let known: HashMap<&str, u64> = models
        .iter()
        .filter_map(|model| model.context_window.map(|context| (model.selector.as_str(), context)))
        .collect();
    for candidate in candidates
        .iter_mut()
        .filter(|candidate| candidate.context_window.is_none())
    {
        if let Some(context) = known.get(candidate.selector.as_str()) {
            candidate.context_window = Some(*context);
        }
    }
}

fn usable(status: ProviderStatus) -> bool {
    matches!(status, ProviderStatus::Active | ProviderStatus::Advanced)
}

/// Ogni modello di un provider personalizzato che punta a un servizio
/// solo-gratuito e' gratuito per costruzione. L'elenco e' quello scritto in
/// `models.yml`: e' gia' la verita' su cosa omp puo' usare, anche prima che omp
/// abbia scoperto il provider.
fn free_only_candidates(
    catalog_id: &str,
    host: &str,
    custom: &CustomProvidersFile,
    models: &[ModelDto],
) -> Vec<FreeCandidate> {
    let source = catalog_id.to_string();
    // Prima quello che c'e' gia' in `models.yml` (nome e contesto scelti
    // dall'utente o scritti da una scoperta precedente), poi i modelli che omp
    // ha scoperto dal vivo: il servizio e' solo-gratuito, quindi anche quelli
    // non elencati sono gratuiti.
    let mut seen = HashSet::new();
    let mut candidates: Vec<FreeCandidate> = Vec::new();
    for (id, def) in custom
        .providers
        .iter()
        .filter(|(_, def)| host_matches(host, &def.base_url))
    {
        for model in &def.models {
            let selector = format!("{id}/{}", model.id);
            if !seen.insert(selector.clone()) {
                continue;
            }
            candidates.push(FreeCandidate {
                selector,
                provider: id.clone(),
                model_id: model.id.clone(),
                name: model.name.clone(),
                source: source.clone(),
                basis: FreeBasis::FreeOnlyProvider,
                context_window: model.context_window,
                tools: None,
                text_io: model
                    .input
                    .as_ref()
                    .is_none_or(|input| input.iter().any(|i| i == "text")),
                expires_at: None,
                trains_on_prompts: None,
                needs_free_account: false,
            });
        }
    }
    for (id, _) in custom
        .providers
        .iter()
        .filter(|(_, def)| host_matches(host, &def.base_url))
    {
        for model in models
            .iter()
            .filter(|model| model.kind == "chat" && model.provider == *id)
        {
            if seen.insert(model.selector.clone()) {
                candidates.push(from_omp_model(
                    model,
                    id,
                    catalog_id,
                    FreeBasis::FreeOnlyProvider,
                    false,
                ));
            }
        }
    }
    candidates.sort_by(|a, b| a.selector.cmp(&b.selector));
    candidates
}

#[derive(Debug, Clone, Copy)]
enum DirectKind {
    OpenRouter,
    Kilo,
    Requesty,
    OrcaRouter,
    Nous,
    AnonymousList,
}

fn parse_direct(
    kind: DirectKind,
    body: &[u8],
    provider: &str,
    source: &str,
) -> Result<Vec<FreeCandidate>, String> {
    match kind {
        DirectKind::OpenRouter => parse_openrouter(body, provider, source),
        DirectKind::Kilo => parse_kilo(body, provider, source),
        DirectKind::Requesty => parse_requesty(body, provider, source),
        DirectKind::OrcaRouter => parse_orcarouter(body, provider, source),
        DirectKind::Nous => parse_nous(body, provider, source),
        DirectKind::AnonymousList => parse_anonymous_list(body, provider, source),
    }
}

struct DirectFetch {
    catalog_id: String,
    provider: String,
    kind: DirectKind,
    url: String,
}

/// Scopre i gratuiti da tutti i cataloghi attivi e avanzati. Un errore di rete
/// resta nel report della fonte: `merge` conserva i modelli che quella fonte
/// aveva gia' dato, perche' offline non vuol dire rimosso.
pub async fn discover(
    client: &reqwest::Client,
    catalog: &ProviderCatalog,
    custom: &CustomProvidersFile,
) -> (Vec<FreeCandidate>, Vec<SourceReport>) {
    let mut direct: Vec<DirectFetch> = Vec::new();
    let mut omp_rules: Vec<(&CatalogProvider, String)> = Vec::new();
    let mut free_only: Vec<(&CatalogProvider, String)> = Vec::new();
    let mut needs_omp = false;
    let mut has_omp_rules = false;

    for provider in catalog.providers.iter().filter(|p| usable(p.status)) {
        match &provider.discovery {
            Discovery::FreeOnlyHost { host } => {
                // L'elenco puo' arrivare da `models.yml` o dalla scoperta di omp
                // (il servizio e' solo-gratuito, quindi va bene tutto).
                free_only.push((provider, host.clone()));
                needs_omp = true;
                continue;
            }
            Discovery::OmpSuffix | Discovery::OmpAllowlist { .. } => {
                if let Some(provider_id) = omp_provider_id(provider, custom) {
                    omp_rules.push((provider, provider_id));
                    needs_omp = true;
                    has_omp_rules = true;
                }
                continue;
            }
            _ => {}
        }
        let Some(provider_id) = omp_provider_id(provider, custom) else {
            // Provider solo personalizzato e non ancora collegato: omp non ha un
            // id con cui usarlo, quindi non ha senso scoprirne i modelli.
            continue;
        };
        let (kind, url) = match &provider.discovery {
            Discovery::OpenRouter { url } => (DirectKind::OpenRouter, url),
            Discovery::Kilo { url } => (DirectKind::Kilo, url),
            Discovery::Requesty { url } => (DirectKind::Requesty, url),
            Discovery::OrcaRouter { url } => (DirectKind::OrcaRouter, url),
            Discovery::Nous { url } => (DirectKind::Nous, url),
            Discovery::AnonymousList { url } => (DirectKind::AnonymousList, url),
            _ => continue,
        };
        direct.push(DirectFetch {
            catalog_id: provider.id.clone(),
            provider: provider_id,
            kind,
            url: url.clone(),
        });
    }

    // Le righe di omp di un provider letto dal suo catalogo pubblico sarebbero
    // doppioni con meno informazioni: non entrano nella scoperta per suffisso.
    let direct_omp_ids: HashSet<String> = direct.iter().map(|item| item.provider.clone()).collect();
    let direct_catalog_ids: HashSet<String> =
        direct.iter().map(|item| item.catalog_id.clone()).collect();

    // Cataloghi pubblici in parallelo: una risposta lenta non blocca le altre.
    let fetches = direct.into_iter().map(|item| {
        let client = client.clone();
        async move {
            let result = fetch(&client, &item.url)
                .await
                .and_then(|body| parse_direct(item.kind, &body, &item.provider, &item.catalog_id));
            (item.catalog_id, result)
        }
    });
    let results = futures_util::future::join_all(fetches).await;
    let mut fetched: HashMap<String, Result<Vec<FreeCandidate>, String>> = HashMap::new();
    let mut missing_context = false;
    for (catalog_id, result) in results {
        if let Ok(list) = &result {
            missing_context |= list.iter().any(|candidate| candidate.context_window.is_none());
        }
        fetched.insert(catalog_id, result);
    }

    // Il catalogo di omp serve per le fonti che lo leggono e, se un catalogo
    // pubblico non dichiara il contesto, per completarlo.
    let omp_models = if needs_omp || missing_context {
        Some(crate::models_ops::get_available_models_catalog().await)
    } else {
        None
    };
    let omp_error = omp_models
        .as_ref()
        .and_then(|result| result.as_ref().err().cloned());
    let omp_list: Option<&[ModelDto]> = omp_models
        .as_ref()
        .and_then(|result| result.as_ref().ok())
        .map(Vec::as_slice);

    let mut candidates: Vec<FreeCandidate> = Vec::new();
    let mut errors: HashMap<String, String> = HashMap::new();
    for provider in catalog.providers.iter().filter(|p| usable(p.status)) {
        if let Some(result) = fetched.remove(&provider.id) {
            match result {
                Ok(list) => candidates.extend(list),
                Err(error) => {
                    errors.insert(provider.id.clone(), error);
                }
            }
        }
    }

    if let Some(models) = omp_list {
        for (provider, provider_id) in &omp_rules {
            let list: Vec<FreeCandidate> = match &provider.discovery {
                Discovery::OmpSuffix => models
                    .iter()
                    .filter(|model| {
                        model.kind == "chat"
                            && model.provider == *provider_id
                            && !direct_omp_ids.contains(provider_id)
                            && free_by_suffix(model)
                    })
                    .map(|model| {
                        from_omp_model(model, provider_id, "omp", FreeBasis::Suffix, false)
                    })
                    .collect(),
                Discovery::OmpAllowlist {
                    ids,
                    requires_free_account,
                } => models
                    .iter()
                    .filter(|model| {
                        model.kind == "chat"
                            && model.provider == *provider_id
                            && allowlist_matches(ids, model)
                    })
                    .map(|model| {
                        // L'elenco curato e' la dichiarazione esplicita di gratuita';
                        // se l'id ha gia' il suffisso, il merito e' del suffisso.
                        let basis = if free_by_suffix(model) {
                            FreeBasis::Suffix
                        } else {
                            FreeBasis::DeclaredZeroPrice
                        };
                        from_omp_model(model, provider_id, "omp", basis, *requires_free_account)
                    })
                    .collect(),
                _ => Vec::new(),
            };
            candidates.extend(list);
        }
    }
    for (provider, host) in &free_only {
        candidates.extend(free_only_candidates(
            &provider.id,
            host,
            custom,
            omp_list.unwrap_or(&[]),
        ));
    }
    if let Some(models) = omp_list {
        enrich_from_omp(&mut candidates, models);
    }

    // Lo stesso selettore puo' arrivare da due fonti: vale la prima, che ha piu'
    // metadati (i cataloghi pubblici vengono prima delle righe di omp).
    let mut seen = HashSet::new();
    candidates.retain(|candidate| seen.insert(candidate.selector.clone()));

    let mut counts: HashMap<&str, usize> = HashMap::new();
    for candidate in &candidates {
        *counts.entry(candidate.source.as_str()).or_insert(0) += 1;
    }

    let mut reports: Vec<SourceReport> = Vec::new();
    for provider in catalog.providers.iter().filter(|p| usable(p.status)) {
        let reported = direct_catalog_ids.contains(&provider.id)
            || matches!(&provider.discovery, Discovery::FreeOnlyHost { .. });
        if !reported {
            continue;
        }
        let error = if matches!(&provider.discovery, Discovery::FreeOnlyHost { .. }) {
            // I modelli solo-gratuiti si leggono anche da omp: un suo errore
            // lascia in piedi quelli gia' conosciuti.
            omp_error.clone()
        } else {
            errors.get(&provider.id).cloned()
        };
        reports.push(SourceReport {
            source: provider.id.clone(),
            count: counts.get(provider.id.as_str()).copied().unwrap_or(0),
            error,
        });
    }
    if has_omp_rules {
        // Tutte le fonti derivate dal catalogo di omp condividono un report: un
        // solo comando li alimenta, quindi un solo errore li mette offline.
        reports.push(SourceReport {
            source: "omp".to_string(),
            count: counts.get("omp").copied().unwrap_or(0),
            error: omp_error,
        });
    }

    (candidates, reports)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::free_models::catalog::{
        CustomAuth, CustomTemplate, Localized, OmpBinding, Stability,
    };
    use crate::models_ops::{CustomProviderDef, ModelCost};

    const OPENROUTER: &[u8] = include_bytes!("fixtures/openrouter-models.json");
    const KILO: &[u8] = include_bytes!("fixtures/kilo-models.json");
    const REQUESTY: &[u8] = include_bytes!("fixtures/requesty-models.json");
    const ORCAROUTER: &[u8] = include_bytes!("fixtures/orcarouter-models.json");
    const NOUS: &[u8] = include_bytes!("fixtures/nous-models.json");
    const OVHCLOUD: &[u8] = include_bytes!("fixtures/ovhcloud-models.json");

    fn omp_model(provider: &str, id: &str, context: Option<u64>) -> ModelDto {
        ModelDto {
            id: id.to_string(),
            name: id.to_string(),
            provider: provider.to_string(),
            selector: format!("{provider}/{id}"),
            kind: "chat".to_string(),
            context_window: context,
            max_tokens: None,
            reasoning: None,
            thinking: None,
            input: Some(vec!["text".to_string()]),
            cost: Some(ModelCost {
                input: Some(0.0),
                output: Some(0.0),
                cache_read: None,
                cache_write: None,
            }),
            is_custom: false,
        }
    }

    fn custom_def(base_url: &str) -> CustomProviderDef {
        CustomProviderDef {
            base_url: base_url.to_string(),
            api_key: None,
            api: Some("openai-completions".to_string()),
            models: Vec::new(),
            auth: None,
            discovery: None,
            extra: Default::default(),
        }
    }

    fn catalog_provider(
        id: &str,
        discovery: Discovery,
        builtin: Option<&str>,
        custom: Option<&str>,
    ) -> CatalogProvider {
        CatalogProvider {
            id: id.to_string(),
            label: id.to_string(),
            status: ProviderStatus::Active,
            recommended: None,
            stability: Stability::Rotating,
            bills_after_trial: None,
            omp: OmpBinding {
                builtin_id: builtin.map(str::to_string),
                custom: custom.map(|id| CustomTemplate {
                    id: id.to_string(),
                    base_url: format!("https://{id}.example/v1"),
                    api: "openai-completions".to_string(),
                    auth: CustomAuth::ApiKey,
                }),
            },
            requirement: Localized {
                it: "a".into(),
                en: "a".into(),
            },
            details: Localized {
                it: "b".into(),
                en: "b".into(),
            },
            limits: Localized::default(),
            privacy: crate::free_models::catalog::PrivacyInfo::default(),
            region: Localized::default(),
            signup_url: None,
            keys_url: None,
            discovery,
            excluded_reason: None,
            sources: Vec::new(),
        }
    }

    #[test]
    fn openrouter_tiene_solo_i_prezzi_zero_espliciti() {
        let found = parse_openrouter(OPENROUTER, "openrouter", "openrouter").expect("fixture");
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
        assert_eq!(muse.source, "openrouter");
        let lyria = &found[1];
        assert_eq!(lyria.basis, FreeBasis::DeclaredZeroPrice);
        assert_eq!(lyria.tools, Some(false));
    }

    #[test]
    fn kilo_richiede_flag_e_prezzo_zero() {
        let found = parse_kilo(KILO, "kilo", "kilo").expect("fixture");
        let selectors: Vec<&str> = found.iter().map(|c| c.selector.as_str()).collect();
        assert_eq!(
            selectors,
            ["kilo/kilo-auto/free", "kilo/stealth/glyph-cluster"]
        );
        assert!(found.iter().all(|c| c.basis == FreeBasis::ProviderFlag));
        assert!(found.iter().all(|c| c.trains_on_prompts == Some(true)));
    }

    #[test]
    fn requesty_solo_prezzi_zero_e_scaglioni_tutti_a_zero() {
        let found = parse_requesty(REQUESTY, "requesty", "requesty").expect("fixture");
        let selectors: Vec<&str> = found.iter().map(|c| c.selector.as_str()).collect();
        assert_eq!(
            selectors,
            [
                "requesty/nvidia/nemotron-3.5-lightning-30b-a3b",
                "requesty/google/gemma-4-31b-it"
            ],
            "lo scaglione a pagamento oltre 272K token non e' gratuito"
        );
        let nvidia = &found[0];
        assert_eq!(nvidia.basis, FreeBasis::DeclaredZeroPrice);
        assert_eq!(nvidia.context_window, Some(1_048_576));
        assert_eq!(nvidia.tools, Some(true));
        assert_eq!(nvidia.trains_on_prompts, Some(true));
        assert!(nvidia.text_io);
        assert_eq!(found[1].trains_on_prompts, Some(false));
    }

    #[test]
    fn orcarouter_alias_free_e_instradatore() {
        let found = parse_orcarouter(ORCAROUTER, "orcarouter", "orcarouter").expect("fixture");
        let selectors: Vec<&str> = found.iter().map(|c| c.selector.as_str()).collect();
        assert_eq!(
            selectors,
            [
                "orcarouter/orcarouter/free",
                "orcarouter/deepseek/deepseek-v4-flash-free",
                "orcarouter/tencent/hy4-preview-free",
                "orcarouter/z-ai/glm-5.3-flash-free"
            ],
            "pod e deepseek-v4-pro non sono gratuiti"
        );
        assert!(found.iter().all(|c| c.basis == FreeBasis::Suffix));
        assert_eq!(found[0].context_window, None, "l'instradatore non dichiara il contesto");
    }

    #[test]
    fn nous_solo_suffisso_free_con_prezzo_zero() {
        let found = parse_nous(NOUS, "nous", "nous").expect("fixture");
        let selectors: Vec<&str> = found.iter().map(|c| c.selector.as_str()).collect();
        assert_eq!(selectors, ["nous/upstage/solar-mini-4-5:free"]);
        let free = &found[0];
        assert_eq!(free.context_window, Some(524_288));
        assert_eq!(free.tools, Some(true));
        assert_eq!(free.trains_on_prompts, None);
    }

    #[test]
    fn elenco_anonimo_ignora_i_prezzi_delle_chiamate_autenticate() {
        let found = parse_anonymous_list(OVHCLOUD, "ovhcloud", "ovhcloud").expect("fixture");
        assert_eq!(found.len(), 5);
        assert!(found
            .iter()
            .all(|c| c.basis == FreeBasis::FreeOnlyProvider && c.tools.is_none()));
        let by_id = |id: &str| found.iter().find(|c| c.model_id == id).expect("modello");
        assert_eq!(by_id("gpt-oss-20b").context_window, Some(131_072));
        assert_eq!(by_id("whisper-large-v3").context_window, Some(0));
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
    fn suffisso_free_copre_colon_meno_e_instradatore() {
        assert!(suffix_free("meta/x:free"));
        assert!(suffix_free("x-free"));
        assert!(suffix_free("openrouter/free"));
        assert!(!suffix_free("x:batch"));
        assert!(!suffix_free("x-freemium"));
    }

    #[test]
    fn host_solo_gratuito_confronta_il_dominio() {
        assert!(host_matches("freeai.com", "https://www.freeai.com/api/v1"));
        assert!(host_matches("freeai.com", "https://api.freeai.com/v1"));
        assert!(!host_matches("freeai.com", "https://notfreeai.com/v1"));
        assert!(!host_matches("freeai.com", "https://example.com/freeai.com"));
    }

    #[test]
    fn provider_solo_gratuito_usa_tutti_i_suoi_modelli_da_models_yml() {
        let mut custom = CustomProvidersFile::default();
        custom.providers.insert(
            "free-ai".to_string(),
            CustomProviderDef {
                models: vec![
                    crate::models_ops::CustomModelDef {
                        id: "auto/coding:free".to_string(),
                        name: "Auto Coding".to_string(),
                        context_window: Some(200_000),
                        ..Default::default()
                    },
                    crate::models_ops::CustomModelDef {
                        id: "glm-5.3".to_string(),
                        name: "GLM 5.3".to_string(),
                        context_window: Some(128_000),
                        input: Some(vec!["text".to_string(), "image".to_string()]),
                        ..Default::default()
                    },
                ],
                ..custom_def("https://www.freeai.com/api/v1")
            },
        );
        custom.providers.insert(
            "altro".to_string(),
            CustomProviderDef {
                models: vec![crate::models_ops::CustomModelDef {
                    id: "x".to_string(),
                    name: "X".to_string(),
                    ..Default::default()
                }],
                ..custom_def("https://example.com/v1")
            },
        );
        let discovered = vec![
            omp_model("free-ai", "glm-5.3", Some(128_000)),
            omp_model("free-ai", "nuovo-modello", Some(256_000)),
            omp_model("altro", "x", Some(100_000)),
        ];
        let found = free_only_candidates("freeai", "freeai.com", &custom, &discovered);
        let selectors: Vec<&str> = found.iter().map(|c| c.selector.as_str()).collect();
        assert_eq!(
            selectors,
            [
                "free-ai/auto/coding:free",
                "free-ai/glm-5.3",
                "free-ai/nuovo-modello"
            ],
            "models.yml vince sul doppione scoperto, i nuovi arrivano da omp"
        );
        assert!(found
            .iter()
            .all(|c| c.basis == FreeBasis::FreeOnlyProvider && c.source == "freeai"));
        assert_eq!(found[0].context_window, Some(200_000));
        assert!(found[1].text_io);
    }

    #[test]
    fn prefisso_omp_segue_il_provider_personalizzato_collegato() {
        let provider = catalog_provider(
            "requesty",
            Discovery::Requesty {
                url: "https://router.requesty.ai/v1/models".into(),
            },
            None,
            Some("requesty"),
        );
        let mut custom = CustomProvidersFile::default();
        assert_eq!(omp_provider_id(&provider, &custom), None);
        custom
            .providers
            .insert("requesty".into(), custom_def("https://router.requesty.ai/v1"));
        assert_eq!(
            omp_provider_id(&provider, &custom),
            Some("requesty".to_string())
        );

        let kilo = catalog_provider(
            "kilo",
            Discovery::Kilo {
                url: "https://api.kilo.ai/api/gateway/models".into(),
            },
            Some("kilo"),
            Some("kilo-anon"),
        );
        assert_eq!(
            omp_provider_id(&kilo, &custom),
            Some("kilo".to_string()),
            "senza il personalizzato vale l'integrato"
        );
        custom
            .providers
            .insert("kilo-anon".into(), custom_def("https://api.kilo.ai/api/gateway"));
        assert_eq!(
            omp_provider_id(&kilo, &custom),
            Some("kilo-anon".to_string())
        );
    }

    #[test]
    fn allowlist_accetta_selettore_o_id_e_segnala_l_account_gratuito() {
        let model = omp_model("zai", "glm-4.7-flash", Some(200_000));
        assert!(allowlist_matches(&["glm-4.7-flash".into()], &model));
        assert!(allowlist_matches(&["zai/glm-4.7-*".into()], &model));
        assert!(!allowlist_matches(&["glm-4.7-flashx".into()], &model));

        let candidate = from_omp_model(&model, "zai", "omp", FreeBasis::DeclaredZeroPrice, true);
        assert!(candidate.needs_free_account);
        assert_eq!(candidate.source, "omp");
        assert_eq!(candidate.selector, "zai/glm-4.7-flash");
    }

    #[test]
    fn contesto_mancante_si_completa_dal_catalogo_di_omp() {
        let mut candidates = vec![
            FreeCandidate {
                selector: "orcarouter/tencent/hy4-preview-free".into(),
                provider: "orcarouter".into(),
                model_id: "tencent/hy4-preview-free".into(),
                name: "Hy4".into(),
                source: "orcarouter".into(),
                basis: FreeBasis::Suffix,
                context_window: None,
                tools: None,
                text_io: true,
                expires_at: None,
                trains_on_prompts: None,
                needs_free_account: false,
            },
            FreeCandidate {
                selector: "other/x".into(),
                provider: "other".into(),
                model_id: "x".into(),
                name: "X".into(),
                source: "other".into(),
                basis: FreeBasis::Suffix,
                context_window: None,
                tools: None,
                text_io: true,
                expires_at: None,
                trains_on_prompts: None,
                needs_free_account: false,
            },
        ];
        let models = vec![omp_model(
            "orcarouter",
            "tencent/hy4-preview-free",
            Some(1_000_000),
        )];
        enrich_from_omp(&mut candidates, &models);
        assert_eq!(candidates[0].context_window, Some(1_000_000));
        assert_eq!(
            candidates[1].context_window, None,
            "un selettore sconosciuto resta senza contesto"
        );
    }

    fn entry_with_model(model: &ModelDto, provider: &str, source: &str, needs: bool) -> crate::free_models::FreeModelEntry {
        crate::free_models::FreeModelEntry {
            candidate: from_omp_model(
                model,
                provider,
                source,
                FreeBasis::DeclaredZeroPrice,
                needs,
            ),
            first_seen_at: 0,
            missing_since: None,
            exclusion: None,
            probe: Some(crate::free_models::ProbeRecord {
                outcome: crate::free_models::classify::ProbeOutcome::Ok,
                detail: String::new(),
                at: 0,
                next_after: None,
                latency_ms: Some(100),
            }),
            runtime: crate::free_models::RuntimeHealth::default(),
        }
    }

    #[test]
    fn modello_di_prova_che_fattura_resta_fuori_dal_pool() {
        let catalog = crate::free_models::catalog::bundled();
        let alibaba = catalog
            .provider("alibaba-model-studio")
            .expect("alibaba-model-studio nel catalogo incluso");
        assert_eq!(alibaba.stability, Stability::Trial);
        assert_eq!(alibaba.bills_after_trial, Some(true));
        assert!(alibaba.bills_after_trial());
        let Discovery::OmpAllowlist {
            ids,
            requires_free_account,
        } = &alibaba.discovery
        else {
            panic!("alibaba-model-studio deve usare l'allowlist di omp");
        };
        let model = omp_model("alibaba-model-studio", "qwen3-coder-plus", Some(200_000));
        assert!(allowlist_matches(ids, &model));
        let entry = entry_with_model(
            &model,
            "alibaba-model-studio",
            "omp",
            *requires_free_account,
        );
        let settings = crate::free_models::settings::FreeModelsSettings::default();
        let disabled: HashSet<String> = HashSet::new();
        let keys: Vec<String> = Vec::new();
        let plan = crate::free_models::pool::build(
            &[entry],
            &crate::free_models::pool::PoolContext {
                settings: &settings,
                catalog: &catalog,
                disabled_providers: &disabled,
                user_chain_keys: &keys,
                now_ms: 10_000_000,
            },
        );
        let selector = "alibaba-model-studio/qwen3-coder-plus";
        assert!(
            !plan.pool.iter().any(|item| item == selector),
            "un modello di prova che fattura dopo la quota non deve entrare nel pool: {:?}",
            plan.statuses.get(selector)
        );
        assert_eq!(
            plan.statuses.get(selector),
            Some(&crate::free_models::pool::RowStatus::TrialBills)
        );

        // Cohere ha una chiave di prova che non fattura: con la conferma entra.
        let cohere = catalog
            .provider("cohere")
            .expect("cohere nel catalogo incluso");
        assert_eq!(cohere.stability, Stability::Trial);
        assert_eq!(cohere.bills_after_trial, Some(false));
        assert!(!cohere.bills_after_trial());
        let Discovery::OmpAllowlist {
            ids,
            requires_free_account,
        } = &cohere.discovery
        else {
            panic!("cohere deve usare l'allowlist di omp");
        };
        let cohere_model = omp_model("cohere", "command-a-03-2025", Some(200_000));
        assert!(allowlist_matches(ids, &cohere_model));
        let cohere_entry = entry_with_model(
            &cohere_model,
            "cohere",
            "omp",
            *requires_free_account,
        );
        let settings = crate::free_models::settings::FreeModelsSettings {
            confirmed_free_accounts: vec!["cohere".into()],
            ..Default::default()
        };
        let plan = crate::free_models::pool::build(
            &[cohere_entry],
            &crate::free_models::pool::PoolContext {
                settings: &settings,
                catalog: &catalog,
                disabled_providers: &disabled,
                user_chain_keys: &keys,
                now_ms: 10_000_000,
            },
        );
        assert!(
            plan.pool.iter().any(|item| item == "cohere/command-a-03-2025"),
            "la prova che non fattura entra dopo la conferma: {:?}",
            plan.statuses.get("cohere/command-a-03-2025")
        );
    }
}
