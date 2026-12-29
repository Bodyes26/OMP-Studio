//! Stato dei provider del catalogo e gestione dei provider personalizzati in
//! `models.yml` (FREE-006, FREE-030, FREE-032).
//!
//! Un provider integrato si collega con il login di omp: Studio legge solo le
//! credenziali attive da `agent.db` (mai scritto). Un provider non integrato si
//! collega aggiungendo una voce a `models.yml`; la sezione dei gratuiti scrive
//! anche l'elenco dei modelli scoperti gratuiti, cosi' omp li ha subito e il
//! ruolo `free` non puo' pescare altro.
//!
//! La voce abilita anche la scoperta lato omp (`openai-models-list`) su ogni
//! provider personalizzato del catalogo: arricchisce i modelli con il catalogo
//! incluso di omp (contesto, prezzo) e fa comparire i nuovi senza una nuova
//! scoperta di Studio. L'elenco esplicito resta la verita' per il pool: la
//! scoperta di omp puo' elencare anche modelli a pagamento dello stesso
//! provider, che il ruolo `free` non usa.

use super::catalog::{CatalogProvider, CustomAuth, Discovery, ProviderCatalog, ProviderStatus};
use super::classify::ProbeOutcome;
use super::pool::RowStatus;
use super::{Exclusion, FreeModelEntry, FreeModelRow};
use crate::models_ops::{CustomModelDef, CustomProviderDef, CustomProvidersFile};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Connection {
    /// Integrato in omp e autenticato (login o chiave letta da `agent.db`).
    Builtin,
    /// Provider personalizzato in `models.yml` con una chiave.
    Custom,
    /// Provider personalizzato senza chiave (`auth: none`).
    Anonymous,
    NotConnected,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderView {
    #[serde(flatten)]
    pub provider: CatalogProvider,
    pub connection: Connection,
    pub connected_omp_id: Option<String>,
    pub disabled: bool,
    pub models_found: usize,
    pub models_in_pool: usize,
    /// Pagina dell'impostazione di privacy da attivare, da un esito di prova (FREE-022).
    pub privacy_url: Option<String>,
    /// Esito che vale per tutto il provider: credenziali, quota, solo app, spento.
    pub problem: Option<ProbeOutcome>,
}

fn status_rank(status: ProviderStatus) -> u8 {
    match status {
        ProviderStatus::Active => 0,
        ProviderStatus::Advanced => 1,
        ProviderStatus::Excluded => 2,
        ProviderStatus::Dead => 3,
    }
}

fn connection_for(
    provider: &CatalogProvider,
    custom: &CustomProvidersFile,
    authenticated: &HashSet<String>,
) -> (Connection, Option<String>) {
    if let Some(template) = provider
        .omp
        .custom
        .as_ref()
        .filter(|template| custom.providers.contains_key(&template.id))
    {
        let connection = if template.auth == CustomAuth::None {
            Connection::Anonymous
        } else {
            Connection::Custom
        };
        return (connection, Some(template.id.clone()));
    }
    match &provider.omp.builtin_id {
        Some(id) if authenticated.contains(id) => (Connection::Builtin, Some(id.clone())),
        _ => (Connection::NotConnected, None),
    }
}

fn row_counts(provider_id: &str, rows: &[FreeModelRow]) -> (usize, usize) {
    let mut found = 0;
    let mut in_pool = 0;
    for row in rows
        .iter()
        .filter(|row| row.catalog_provider.as_deref() == Some(provider_id))
    {
        found += 1;
        if row.status.position().is_some() {
            in_pool += 1;
        }
    }
    (found, in_pool)
}

fn provider_problem(rows: &[&FreeModelRow]) -> Option<ProbeOutcome> {
    // Un modello sparito dal provider conserva la vecchia prova: non descrive piu'
    // lo stato del provider (dopo una riconnessione sarebbe un falso allarme).
    let probed = || {
        rows.iter()
            .filter(|row| !matches!(&row.status, RowStatus::Removed { .. }))
            .filter_map(|row| row.entry.probe.as_ref().map(|probe| &probe.outcome))
    };
    let first = probed().next()?;
    // Solo gli esiti che riguardano tutto il provider hanno senso qui: un
    // modello lento non deve far sembrare rotto il provider.
    if !matches!(
        first,
        ProbeOutcome::Unconfigured
            | ProbeOutcome::DailyQuota
            | ProbeOutcome::AppOnly
            | ProbeOutcome::ProviderDisabled
    ) {
        return None;
    }
    probed()
        .all(|outcome| outcome == first)
        .then(|| first.clone())
}

fn privacy_url(provider: &CatalogProvider, rows: &[&FreeModelRow]) -> Option<String> {
    rows.iter()
        .filter(|row| !matches!(&row.status, RowStatus::Removed { .. }))
        .find_map(|row| match &row.status {
            RowStatus::Failed {
                outcome: ProbeOutcome::PrivacySetting { url },
                ..
            } => Some(url.clone().or_else(|| provider.privacy.setting_url.clone())),
            _ => None,
        })
        .flatten()
}

/// Le credenziali attive arrivano da `agent.db` in sola lettura; anche le chiavi
/// lette da variabili d'ambiente hanno una riga li'. Se il file manca il provider
/// risulta non collegato, senza altri errori.
async fn authenticated_builtin_ids(ids: Vec<String>) -> HashSet<String> {
    tokio::task::spawn_blocking(move || {
        if crate::provider_auth::refresh_credentials().is_err() {
            return HashSet::new();
        }
        ids.into_iter()
            .filter(|id| crate::provider_auth::has_configured_credentials(id))
            .collect()
    })
    .await
    .unwrap_or_default()
}

pub async fn views(
    catalog: &ProviderCatalog,
    rows: &[FreeModelRow],
    disabled: &[String],
) -> Vec<ProviderView> {
    let custom = crate::models_ops::get_custom_providers()
        .await
        .unwrap_or_default();
    let builtin_ids: Vec<String> = catalog
        .providers
        .iter()
        .filter_map(|provider| provider.omp.builtin_id.clone())
        .collect();
    let authenticated = authenticated_builtin_ids(builtin_ids).await;
    let disabled: HashSet<&str> = disabled.iter().map(String::as_str).collect();

    let mut views: Vec<ProviderView> = catalog
        .providers
        .iter()
        .map(|provider| {
            let (connection, connected_omp_id) =
                connection_for(provider, &custom, &authenticated);
            let provider_rows: Vec<&FreeModelRow> = rows
                .iter()
                .filter(|row| row.catalog_provider.as_deref() == Some(provider.id.as_str()))
                .collect();
            let (models_found, models_in_pool) = row_counts(&provider.id, rows);
            // Vale l'id che serve davvero il pool: l'integrato spento non
            // riguarda un provider personalizzato collegato (e viceversa).
            let is_disabled = match &connected_omp_id {
                Some(id) => disabled.contains(id.as_str()),
                None => provider
                    .omp
                    .builtin_id
                    .as_ref()
                    .is_some_and(|id| disabled.contains(id.as_str())),
            };
            ProviderView {
                provider: provider.clone(),
                connection,
                connected_omp_id,
                disabled: is_disabled,
                models_found,
                models_in_pool,
                privacy_url: privacy_url(provider, &provider_rows),
                problem: provider_problem(&provider_rows),
            }
        })
        .collect();

    views.sort_by_cached_key(|view| {
        (
            view.provider.recommended.unwrap_or(u32::MAX),
            status_rank(view.provider.status),
            view.provider.label.to_lowercase(),
        )
    });
    views
}

fn new_custom_provider(base_url: &str, api: &str) -> CustomProviderDef {
    CustomProviderDef {
        base_url: base_url.to_string(),
        api_key: None,
        api: Some(api.to_string()),
        auth: None,
        discovery: None,
        models: Vec::new(),
        extra: Default::default(),
    }
}

/// Un provider personalizzato con elenco curato non ha un catalogo pubblico da
/// leggere: senza i suoi modelli in `models.yml` omp non lo conosce e la
/// scoperta non vedrebbe nulla. Gli id concreti dell'elenco (i glob non sono
/// nomi di modello) diventano voci modificabili dall'utente nei Modelli.
fn add_allowlist_models(models: &mut Vec<CustomModelDef>, ids: &[String]) {
    for id in ids.iter().filter(|id| !id.contains('*')) {
        if !models.iter().any(|model| model.id == *id) {
            models.push(CustomModelDef {
                id: id.clone(),
                name: id.clone(),
                ..Default::default()
            });
        }
    }
}

/// Scoperta lato omp per i provider con un catalogo `/models` in formato
/// OpenAI. `injectV1: false` usa la base URL del catalogo cosi' com'e': i
/// template del feed contengono gia' il prefisso giusto (`/v1` dove serve,
/// `/api/gateway` per Kilo), e omp non deve aggiungerne un altro.
fn models_list_discovery() -> serde_json::Value {
    serde_json::json!({
        "type": "openai-models-list",
        "injectV1": false
    })
}

/// Collega un provider personalizzato. Non sovrascrive una voce con lo stesso id
/// che punta a un altro servizio: sarebbe configurazione dell'utente.
pub async fn connect(provider: &CatalogProvider, api_key: Option<String>) -> Result<(), String> {
    let template = provider.omp.custom.as_ref().ok_or_else(|| {
        if provider.omp.builtin_id.is_some() {
            crate::tr!(
                format!(
                    "{} e' integrato in omp: collegalo dal login dei provider",
                    provider.label
                ),
                format!(
                    "{} is built into omp: connect it from the provider login",
                    provider.label
                )
            )
        } else {
            crate::tr!(
                format!("{} non offre un collegamento ai modelli gratuiti", provider.label),
                format!("{} offers no free model connection", provider.label)
            )
        }
    })?;
    let key = match template.auth {
        CustomAuth::ApiKey => {
            let key = api_key
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty());
            Some(key.ok_or_else(|| {
                crate::tr!(
                    format!("Serve una chiave API per {}", provider.label),
                    format!("An API key is required for {}", provider.label)
                )
            })?)
        }
        CustomAuth::None => None,
    };

    let mut data = crate::models_ops::get_custom_providers().await?;
    if let Some(existing) = data.providers.get(&template.id) {
        let same = super::sources::host_of(&existing.base_url)
            == super::sources::host_of(&template.base_url);
        if !same {
            return Err(crate::tr!(
                format!(
                    "Il provider {} in models.yml punta a un altro servizio: rinominalo per non perdere la configurazione",
                    template.id
                ),
                format!(
                    "The {} provider in models.yml points to another service: rename it so the configuration is not lost",
                    template.id
                )
            ));
        }
    }

    let mut definition = data
        .providers
        .remove(&template.id)
        .unwrap_or_else(|| new_custom_provider(&template.base_url, &template.api));
    definition.base_url = template.base_url.clone();
    definition.api = Some(template.api.clone());
    definition.auth = Some(match template.auth {
        CustomAuth::None => "none".to_string(),
        CustomAuth::ApiKey => "apiKey".to_string(),
    });
    definition.api_key = key;
    // omp arricchisce i modelli scoperti con il suo catalogo incluso (contesto,
    // prezzo, modalita'): senza, i cataloghi pubblici che non dichiarano il
    // contesto (OrcaRouter) resterebbero inutilizzabili. L'elenco scritto da
    // Studio resta comunque la verita' per il pool.
    definition.discovery = Some(models_list_discovery());
    if let Discovery::OmpAllowlist { ids, .. } = &provider.discovery {
        add_allowlist_models(&mut definition.models, ids);
    }
    data.providers.insert(template.id.clone(), definition);
    crate::models_ops::save_custom_providers(data).await
}

/// Disconnette solo un provider scritto da Studio per questo template: un id con
/// lo stesso nome ma un altro servizio resta dell'utente.
pub async fn disconnect(provider: &CatalogProvider) -> Result<(), String> {
    let Some(template) = &provider.omp.custom else {
        return Ok(());
    };
    let data = crate::models_ops::get_custom_providers().await?;
    let Some(existing) = data.providers.get(&template.id) else {
        return Ok(());
    };
    if super::sources::host_of(&existing.base_url) != super::sources::host_of(&template.base_url) {
        return Err(crate::tr!(
            format!(
                "Il provider {} in models.yml non e' quello del catalogo: Studio non lo rimuove",
                template.id
            ),
            format!(
                "The {} provider in models.yml is not the catalog one: Studio will not remove it",
                template.id
            )
        ));
    }
    crate::models_ops::remove_custom_provider(template.id.clone()).await
}

fn model_from_entry(entry: &FreeModelEntry) -> CustomModelDef {
    CustomModelDef {
        id: entry.candidate.model_id.clone(),
        name: entry.candidate.name.clone(),
        context_window: entry.candidate.context_window,
        max_tokens: None,
        reasoning: None,
        // Un elenco esplicito vince sul catalogo di omp: «solo testo» toglierebbe
        // le immagini ai modelli che le accettano.
        input: None,
    }
}

/// Elenco modelli da scrivere in `models.yml` per un provider gestito.
///
/// I modelli scoperti come gratuiti seguono il registro: nome e contesto si
/// aggiornano, quelli spariti dal provider o non piu' idonei escono. I modelli
/// che il registro non conosce (li ha aggiunti l'utente a mano, magari a
/// pagamento) restano: Studio non li ha mai valutati e cancellarli romperebbe la
/// configurazione dei modelli fuori dalla sezione dei gratuiti.
///
/// Un contesto sconosciuto non fa uscire la voce: senza `contextWindow` omp usa
/// il suo valore predefinito e la scoperta successiva lo riporta, cosi' il
/// modello entra nel pool al giro dopo invece di sparire da `models.yml`.
///
/// `release_input` vale una volta sola: toglie il «solo testo» che Studio
/// scriveva su ogni modello scoperto.
fn syncable(exclusion: Option<&Exclusion>) -> bool {
    matches!(exclusion, None | Some(Exclusion::ContextUnknown))
}

fn desired_models(
    provider: &str,
    existing: &[CustomModelDef],
    entries: &[FreeModelEntry],
    release_input: bool,
) -> Vec<CustomModelDef> {
    let known: HashSet<&str> = entries
        .iter()
        .filter(|entry| entry.candidate.provider == provider)
        .map(|entry| entry.candidate.model_id.as_str())
        .collect();
    let mut eligible: HashMap<&str, &FreeModelEntry> = entries
        .iter()
        .filter(|entry| {
            entry.candidate.provider == provider
                && entry.missing_since.is_none()
                && syncable(entry.exclusion.as_ref())
        })
        .map(|entry| (entry.candidate.model_id.as_str(), entry))
        .collect();

    let mut desired = Vec::with_capacity(existing.len() + eligible.len());
    for model in existing {
        if !known.contains(model.id.as_str()) {
            desired.push(model.clone());
        } else if let Some(entry) = eligible.remove(model.id.as_str()) {
            // Aggiorna solo cio' che la scoperta conosce: input, maxTokens e
            // ragionamento scelti dall'utente (o scritti a mano) restano.
            let mut updated = model.clone();
            updated.name = entry.candidate.name.clone();
            updated.context_window = entry.candidate.context_window.or(model.context_window);
            if release_input && updated.input.as_deref() == Some(&["text".to_string()][..]) {
                updated.input = Some(Vec::new());
            }
            desired.push(updated);
        }
    }
    let mut added: Vec<&FreeModelEntry> = eligible.into_values().collect();
    added.sort_by(|a, b| a.candidate.selector.cmp(&b.candidate.selector));
    desired.extend(added.into_iter().map(model_from_entry));
    desired
}

/// Allinea l'elenco dei modelli dei provider personalizzati del catalogo. Scrive
/// solo quando qualcosa cambia: la scoperta gira ogni 6 ore e non deve toccare
/// `models.yml` per nulla.
pub async fn sync_custom_models(
    catalog: &ProviderCatalog,
    models: &[FreeModelEntry],
    release_input: bool,
) -> Result<(), String> {
    // Un provider spento non compare nel catalogo di omp: senza questo salto la
    // scoperta lo vedrebbe sparito e ne cancellerebbe i modelli da `models.yml`,
    // che poi mancherebbero alla riattivazione.
    let disabled: HashSet<String> = crate::models_ops::get_model_config(None)
        .await
        .map(|config| config.disabled_providers.into_iter().collect())
        .unwrap_or_default();
    let mut data = crate::models_ops::get_custom_providers().await?;
    let mut changed = false;
    for provider in &catalog.providers {
        let Some(template) = &provider.omp.custom else {
            continue;
        };
        if disabled.contains(&template.id) {
            continue;
        }
        let Some(definition) = data.providers.get_mut(&template.id) else {
            continue;
        };
        // Un id uguale ma un altro servizio e' configurazione dell'utente: i
        // selettori del catalogo non la riguardano.
        if super::sources::host_of(&definition.base_url)
            != super::sources::host_of(&template.base_url)
        {
            continue;
        }
        let desired = desired_models(&template.id, &definition.models, models, release_input);
        if desired != definition.models {
            definition.models = desired;
            changed = true;
        }
    }
    if changed {
        crate::models_ops::save_custom_providers(data).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::free_models::catalog::{
        CustomTemplate, Discovery, Localized, OmpBinding, PrivacyInfo, Stability,
    };
    use crate::free_models::sources::{FreeBasis, FreeCandidate};
    use crate::free_models::RuntimeHealth;

    fn provider(id: &str, status: ProviderStatus, builtin: Option<&str>, custom: Option<&str>) -> CatalogProvider {
        CatalogProvider {
            id: id.to_string(),
            label: id.to_string(),
            status,
            recommended: None,
            stability: Stability::Rotating,
            bills_after_trial: None,
            omp: OmpBinding {
                builtin_id: builtin.map(str::to_string),
                custom: custom.map(|id| CustomTemplate {
                    id: id.to_string(),
                    base_url: "https://api.example/v1".to_string(),
                    api: "openai-completions".to_string(),
                    auth: CustomAuth::ApiKey,
                }),
            },
            requirement: Localized::default(),
            details: Localized::default(),
            limits: Localized::default(),
            privacy: PrivacyInfo::default(),
            region: Localized::default(),
            signup_url: None,
            keys_url: None,
            discovery: Discovery::None,
            excluded_reason: None,
            sources: Vec::new(),
        }
    }

    fn entry(selector: &str, name: &str, context: Option<u64>) -> FreeModelEntry {
        let (provider_id, model_id) = selector.split_once('/').expect("selettore");
        FreeModelEntry {
            candidate: FreeCandidate {
                selector: selector.to_string(),
                provider: provider_id.to_string(),
                model_id: model_id.to_string(),
                name: name.to_string(),
                source: "omp".to_string(),
                basis: FreeBasis::DeclaredZeroPrice,
                context_window: context,
                tools: Some(true),
                text_io: true,
                expires_at: None,
                trains_on_prompts: None,
                needs_free_account: false,
            },
            first_seen_at: 0,
            missing_since: None,
            exclusion: None,
            probe: None,
            runtime: RuntimeHealth::default(),
        }
    }

    fn row(selector: &str, provider: &str, status: RowStatus) -> FreeModelRow {
        FreeModelRow {
            entry: entry(selector, selector, Some(200_000)),
            status,
            pinned: false,
            catalog_provider: Some(provider.to_string()),
        }
    }

    fn empty_custom() -> CustomProvidersFile {
        CustomProvidersFile::default()
    }

    #[test]
    fn connessione_preferisce_il_personalizzato_e_poi_l_integrato() {
        let requesty = provider("requesty", ProviderStatus::Active, None, Some("requesty"));
        let mut custom = empty_custom();
        custom.providers.insert(
            "requesty".to_string(),
            CustomProviderDef {
                base_url: "https://router.requesty.ai/v1".to_string(),
                api_key: Some("k".to_string()),
                ..Default::default()
            },
        );
        let authenticated = HashSet::new();
        assert_eq!(
            connection_for(&requesty, &custom, &authenticated),
            (Connection::Custom, Some("requesty".to_string()))
        );

        let mut anonymous = provider("kilo", ProviderStatus::Active, Some("kilo"), Some("kilo"));
        anonymous.omp.custom.as_mut().expect("template").auth = CustomAuth::None;
        custom.providers.insert(
            "kilo".to_string(),
            CustomProviderDef {
                base_url: "https://api.kilo.ai/api/gateway".to_string(),
                auth: Some("none".to_string()),
                ..Default::default()
            },
        );
        assert_eq!(
            connection_for(&anonymous, &custom, &authenticated),
            (Connection::Anonymous, Some("kilo".to_string()))
        );

        let openrouter = provider("openrouter", ProviderStatus::Active, Some("openrouter"), None);
        assert_eq!(
            connection_for(&openrouter, &empty_custom(), &authenticated),
            (Connection::NotConnected, None)
        );
        let authenticated: HashSet<String> = ["openrouter".to_string()].into();
        assert_eq!(
            connection_for(&openrouter, &empty_custom(), &authenticated),
            (Connection::Builtin, Some("openrouter".to_string()))
        );
    }

    #[test]
    fn conteggio_dei_modelli_per_provider() {
        let rows = vec![
            row(
                "kilo/a:free",
                "kilo",
                RowStatus::Active { position: 0 },
            ),
            row("kilo/b:free", "kilo", RowStatus::Reserve),
            row(
                "opencode-go/c-free",
                "opencode-go",
                RowStatus::Active { position: 1 },
            ),
        ];
        assert_eq!(row_counts("kilo", &rows), (2, 1));
        assert_eq!(row_counts("opencode-go", &rows), (1, 1));
        assert_eq!(row_counts("requesty", &rows), (0, 0));
    }

    #[test]
    fn i_modelli_scoperti_si_allineano_e_i_manuali_restano() {
        let existing = vec![
            CustomModelDef {
                id: "a-free".to_string(),
                name: "Old".to_string(),
                context_window: None,
                ..Default::default()
            },
            CustomModelDef {
                id: "pagato".to_string(),
                name: "Pagato".to_string(),
                ..Default::default()
            },
            CustomModelDef {
                id: "sparito-free".to_string(),
                name: "Sparito".to_string(),
                ..Default::default()
            },
        ];
        let mut gone = entry("requesty/sparito-free", "Sparito", Some(100_000));
        gone.missing_since = Some(1);
        let mut too_small = entry("requesty/piccolo-free", "Piccolo", Some(1_000));
        too_small.exclusion = Some(Exclusion::ContextTooSmall { context: 1_000 });
        let mut no_context = entry("requesty/senza-contesto-free", "Senza contesto", None);
        no_context.exclusion = Some(Exclusion::ContextUnknown);
        let entries = vec![
            entry("requesty/b-free", "B", Some(300_000)),
            entry("requesty/a-free", "A nuova", Some(200_000)),
            gone,
            too_small,
            no_context,
        ];
        let desired = desired_models("requesty", &existing, &entries, false);
        let ids: Vec<&str> = desired.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(
            ids,
            ["a-free", "pagato", "b-free", "senza-contesto-free"],
            "contesto sconosciuto resta, troppo piccolo no"
        );
        assert_eq!(desired[0].name, "A nuova");
        assert_eq!(desired[0].context_window, Some(200_000));
        assert_eq!(desired[0].input, None);
        assert_eq!(desired[2].input, None, "le capacita' le decide il catalogo di omp");
        assert_eq!(desired[1].name, "Pagato");
        assert_eq!(desired[2].id, "b-free");
        assert_eq!(desired[3].context_window, None);
    }

    #[test]
    fn aggiornamento_conserva_input_capacita_e_ragionamento() {
        let existing = vec![CustomModelDef {
            id: "glm-5.3".to_string(),
            name: "GLM vecchio".to_string(),
            context_window: Some(128_000),
            max_tokens: Some(8192),
            reasoning: Some(true),
            input: Some(vec!["text".to_string(), "image".to_string()]),
        }];
        let entries = vec![entry("free-ai/glm-5.3", "GLM 5.3", Some(200_000))];
        let desired = desired_models("free-ai", &existing, &entries, true);
        assert_eq!(desired.len(), 1);
        assert_eq!(desired[0].name, "GLM 5.3");
        assert_eq!(desired[0].context_window, Some(200_000));
        assert_eq!(
            desired[0].input,
            Some(vec!["text".to_string(), "image".to_string()])
        );
        assert_eq!(desired[0].max_tokens, Some(8192));
        assert_eq!(desired[0].reasoning, Some(true));
    }

    #[test]
    fn solo_testo_di_studio_si_toglie_una_volta_sola() {
        let text_only = |id: &str| CustomModelDef {
            id: id.to_string(),
            name: id.to_string(),
            context_window: Some(200_000),
            input: Some(vec!["text".to_string()]),
            ..Default::default()
        };
        let existing = vec![text_only("glm-5.3"), text_only("aggiunto-a-mano")];
        let entries = vec![entry("free-ai/glm-5.3", "glm-5.3", Some(200_000))];
        let released = desired_models("free-ai", &existing, &entries, true);
        assert_eq!(released[0].input, Some(Vec::new()));
        assert_eq!(released[1].input, existing[1].input, "voce dell'utente");
        assert_eq!(desired_models("free-ai", &existing, &entries, false), existing);
    }

    #[test]
    fn elenco_curato_aggiunge_solo_id_concreti_mancanti() {
        let mut models = vec![CustomModelDef {
            id: "command-a-03-2025".to_string(),
            name: "Command A".to_string(),
            ..Default::default()
        }];
        add_allowlist_models(
            &mut models,
            &[
                "command-a-03-2025".to_string(),
                "command-*".to_string(),
                "north-mini-code-1-0".to_string(),
            ],
        );
        let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["command-a-03-2025", "north-mini-code-1-0"]);
        assert_eq!(models[1].name, "north-mini-code-1-0");
    }
}
