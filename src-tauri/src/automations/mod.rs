pub mod calendar;
pub mod engine;
pub mod events;
pub mod model;
pub mod quota;
pub mod runner;
pub mod secrets;
pub mod storage;

pub use engine::Engine;
pub use model::*;

use parking_lot::RwLock;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tauri::{command, AppHandle, Emitter, Manager};

static ENGINE: LazyLock<RwLock<Option<Arc<Engine>>>> = LazyLock::new(|| RwLock::new(None));
/// L'apertura di SQLite, il checkpoint del WAL e il recupero dei crash sono
/// lavoro di disco che la finestra non aspetta (PF-A3): partono su un thread e
/// i comandi che leggono il motore attendono qui invece di vedere «non
/// inizializzato». La condizione resta vera per sempre dopo il primo avvio.
static INIT_DONE: LazyLock<(Mutex<bool>, std::sync::Condvar)> =
    LazyLock::new(|| (Mutex::new(false), std::sync::Condvar::new()));
static INIT_ERROR: LazyLock<Mutex<Option<String>>> = LazyLock::new(|| Mutex::new(None));
/// Vero da quando `init_async` e' partito. Senza avvio (test, finestre senza
/// motore) non c'e' niente da aspettare: vale il comportamento di prima.
static INIT_STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Attesa massima dei comandi sul motore: oltre, meglio il vecchio errore
/// esplicito di una finestra bloccata per sempre.
const INIT_WAIT: Duration = Duration::from_secs(60);

pub fn init(app: AppHandle) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| {
        crate::tr!(
            format!("Percorso app_data_dir non disponibile: {}", e),
            format!("app_data_dir path not available: {}", e)
        )
    })?;
    let db_path = data_dir.join("automations.db");
    let outputs_dir = data_dir.join("automation_outputs");

    let engine = Engine::new(app.clone(), db_path, outputs_dir)?;
    *ENGINE.write() = Some(engine);
    Ok(())
}

/// Avvia il motore fuori dal thread dell'interfaccia (PF-A3). Un errore non
/// ferma l'avvio: i comandi lo riportano quando arrivano.
pub fn init_async(app: AppHandle) {
    INIT_STARTED.store(true, std::sync::atomic::Ordering::SeqCst);
    let presence = app.clone();
    let _ = std::thread::Builder::new()
        .name("automations-init".to_string())
        .spawn(move || {
            let _span = crate::perf_trace::span("startup", "automations init (thread)");
            let result = init(app);
            if let Err(error) = &result {
                crate::studio_log::warn("automations", error);
                *INIT_ERROR.lock().unwrap_or_else(|p| p.into_inner()) = Some(error.clone());
            }
            let (done, wake) = &*INIT_DONE;
            let mut done = done.lock().unwrap_or_else(|p| p.into_inner());
            *done = true;
            wake.notify_all();
            drop(done);
            // Il vassoio e' nato con conteggi a zero (non aspettava SQLite):
            // ora che il motore c'e' si riallinea.
            refresh_presence_counts(&presence);
        });
}

/// Attende la fine dell'inizializzazione del motore, a passi brevi: un
/// handshake di avvio non si chiude a una sola scadenza (PF-A3).
fn wait_initialized() -> Result<(), String> {
    if !INIT_STARTED.load(std::sync::atomic::Ordering::SeqCst) {
        return Ok(());
    }
    let (done, wake) = &*INIT_DONE;
    let mut done = done.lock().unwrap_or_else(|p| p.into_inner());
    let deadline = std::time::Instant::now() + INIT_WAIT;
    while !*done {
        let now = std::time::Instant::now();
        if now >= deadline {
            return Err(crate::tr!(
                "Motore automazioni non inizializzato",
                "Automations engine not initialized"
            )
            .to_string());
        }
        // Passo breve: si riprova finche' il thread di avvio lavora davvero.
        let step = std::time::Duration::from_secs(1).min(deadline - now);
        let (next, _) = wake
            .wait_timeout(done, step)
            .unwrap_or_else(|poison| poison.into_inner());
        done = next;
    }
    Ok(())
}

/// Motore pronto, oppure l'errore esplicito. Mai «niente motore» come se fosse
/// permesso: chi decide un'ammissione deve sapere se il lock e' stato preso.
fn engine_ready() -> Result<Arc<Engine>, String> {
    wait_initialized()?;
    if let Some(error) = INIT_ERROR.lock().unwrap_or_else(|p| p.into_inner()).clone() {
        return Err(error);
    }
    ENGINE.read().as_ref().cloned().ok_or_else(|| {
        crate::tr!(
            "Motore automazioni non ancora inizializzato",
            "Automations engine not initialized yet"
        )
        .to_string()
    })
}

/// Motore, se gia' pronto: per i conteggi del vassoio, che non devono aspettare
/// l'apertura di SQLite all'avvio (PF-A3).
fn engine_now() -> Option<Arc<Engine>> {
    ENGINE.read().as_ref().cloned()
}

/// Aggiorna i conteggi del vassoio al termine dell'inizializzazione.
fn refresh_presence_counts(app: &AppHandle) {
    crate::desktop_presence::refresh_automation_counts(app);
}

/// PF-A3: la finestra dice che la sua prima composer e' disegnata. Da qui
/// partono le letture di quota differite dell'avvio.
#[command]
pub fn studio_composer_ready() {
    quota::composer_ready();
}

pub fn shutdown() {
    if let Some(engine) = ENGINE.read().as_ref() {
        engine.shutdown();
    }
}

pub fn active_count() -> usize {
    engine_now().map_or(0, |e| e.active_count())
}

pub fn interactive_active_count() -> usize {
    engine_now().map_or(0, |e| e.interactive_active_count())
}

/// Sveglia il thread di tick quando cambia qualcosa che puo' renderlo utile
/// (PERF-020). Chiamabile da cache quota e comandi senza tenere il lock.
pub fn wake_engine() {
    if let Some(engine) = engine_now() {
        engine.wake();
    }
}

pub fn is_project_locked(path: &str, excluding_execution: Option<&str>) -> bool {
    engine_now()
        .is_some_and(|e| e.is_project_locked(path, excluding_execution))
}

pub fn interactive_admission(path: &str) -> Result<(), String> {
    // Tre casi distinti:
    // - motore pronto: il lock si registra come prima;
    // - avvio fallito per sempre o mai partito: nessuna automazione puo'
    //   tenere un lock, quindi la chat interattiva e' ammessa (come prima);
    // - avvio ancora in corso oltre l'attesa: errore esplicito, perche' un
    //   turno ammesso senza lock sfuggirebbe allo scheduler quando parte.
    match engine_ready() {
        Ok(engine) => engine.interactive_admission(path),
        Err(_) if !INIT_STARTED.load(std::sync::atomic::Ordering::SeqCst) => Ok(()),
        Err(_) if INIT_ERROR.lock().unwrap_or_else(|p| p.into_inner()).is_some() => Ok(()),
        Err(error) => Err(error),
    }
}

/// `interactive_admission` per l'Invio del terminale, chiesta da un comando
/// async (la chat la chiede gia' dentro `spawn_blocking`). Con il motore
/// ancora in avvio l'attesa puo' durare fino a 60 s su un condvar: su un
/// thread bloccante non ferma un worker di Tokio (RV11-08). A motore gia'
/// pronto si resta sul thread chiamante.
pub async fn interactive_admission_async(path: String) -> Result<(), String> {
    let settled = !INIT_STARTED.load(std::sync::atomic::Ordering::SeqCst)
        || *INIT_DONE.0.lock().unwrap_or_else(|p| p.into_inner());
    if settled {
        return interactive_admission(&path);
    }
    tokio::task::spawn_blocking(move || interactive_admission(&path))
        .await
        .map_err(|error| format!("interactive_admission: {error}"))?
}

pub fn release_interactive_admission(path: &str) {
    if let Some(engine) = engine_now() {
        engine.release_interactive_admission(path);
    }
}

pub fn resume_admission(execution_id: &str) -> Result<bool, String> {
    let engine = get_engine()?;
    engine.resume_admission(execution_id)
}

pub fn resume_release(execution_id: &str) -> Result<(), String> {
    let engine = get_engine()?;
    engine.resume_release(execution_id)
}

pub fn is_execution_terminal(execution_id: &str) -> bool {
    ENGINE
        .read()
        .as_ref()
        .is_some_and(|e| e.is_execution_terminal(execution_id))
}

pub fn project_path_for_id(project_id: &str) -> Option<String> {
    ENGINE
        .read()
        .as_ref()
        .and_then(|e| e.project_path_for_id(project_id))
}

pub fn host_handshake(host_epoch: &str) -> Result<Vec<String>, String> {
    let engine = get_engine()?;
    engine.host_handshake(host_epoch)
}

pub fn extend_human_wait(run_id: &str, execution_id: &str, minutes: u64) -> Result<i64, String> {
    let engine = get_engine()?;
    engine.extend_human_wait(run_id, execution_id, minutes)
}

fn get_engine() -> Result<Arc<Engine>, String> {
    engine_ready()
}

fn is_definition_in_owner_scope(
    def: &AutomationDefinition,
    owner: &crate::lane_bridge::BridgeOwner,
) -> bool {
    if owner.owner_kind == "terminal" || (owner.lane_id.is_none() && owner.cwd.is_empty()) {
        return true;
    }
    let owner_norm = engine::normalize_project_path(&owner.cwd);
    if owner_norm.is_empty() {
        return true;
    }
    let targets = &def.targets;
    if targets
        .project_paths
        .iter()
        .any(|p| engine::normalize_project_path(p) == owner_norm)
    {
        return true;
    }
    if !targets.cwd.is_empty() && engine::normalize_project_path(&targets.cwd) == owner_norm {
        return true;
    }
    false
}

/// Ponte per richieste provenienti da agenti esterni (lane_bridge / HTTP).
/// Rispetta il vincolo AUT-000A, AUT-002, AUT-061: le modifiche possono essere SOLO proposte come bozze,
/// nessuna attivazione, esecuzione o cancellazione diretta da parte degli agenti.
pub fn agent_request(
    owner: &crate::lane_bridge::BridgeOwner,
    action: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let engine = get_engine()?;
    let now = storage::chrono_now_ms();

    match action {
        "list" => {
            let mut defs = engine
                .storage()
                .get_definitions()
                .map_err(|e| e.to_string())?;
            defs.retain(|d| is_definition_in_owner_scope(d, owner));
            Ok(serde_json::json!({
                "ok": true,
                "text": crate::tr!(
                    format!("Trovate {} automazioni.", defs.len()),
                    format!("Found {} automations.", defs.len())
                ),
                "details": defs,
            }))
        }
        "get" => {
            let id = body.get("id").and_then(|v| v.as_str()).ok_or_else(|| {
                crate::tr!("Parametro 'id' mancante", "Missing 'id' parameter").to_string()
            })?;

            if let Some(def) = engine.storage().get_definition(id) {
                if !is_definition_in_owner_scope(&def, owner) {
                    return Ok(serde_json::json!({
                        "ok": false,
                        "text": crate::tr!(
                            format!("Automazione '{}' fuori dallo scope autorizzato dell'agente.", id),
                            format!("Automation '{}' is outside the agent's authorized scope.", id)
                        ),
                    }));
                }
                Ok(serde_json::json!({
                    "ok": true,
                    "text": crate::tr!(
                        format!("Automazione '{}' trovata.", def.name),
                        format!("Automation '{}' found.", def.name)
                    ),
                    "details": def,
                }))
            } else {
                Ok(serde_json::json!({
                    "ok": false,
                    "text": crate::tr!(
                        format!("Automazione '{}' non trovata.", id),
                        format!("Automation '{}' not found.", id)
                    ),
                }))
            }
        }
        "runs" => {
            let mut runs = engine
                .storage()
                .get_occurrences(20)
                .map_err(|e| e.to_string())?;
            let owner_norm = engine::normalize_project_path(&owner.cwd);
            runs.retain(|r| {
                is_definition_in_owner_scope(&r.definition, owner)
                    || (!owner_norm.is_empty()
                        && r.targets
                            .iter()
                            .any(|t| engine::normalize_project_path(&t.path) == owner_norm))
            });
            Ok(serde_json::json!({
                "ok": true,
                "text": crate::tr!(
                    format!("Trovate {} esecuzioni recenti.", runs.len()),
                    format!("Found {} recent runs.", runs.len())
                ),
                "details": runs,
            }))
        }
        "propose_create" => {
            let def_val = body.get("definition").unwrap_or(&body);
            let mut def: AutomationDefinition =
                serde_json::from_value(def_val.clone()).map_err(|e| {
                    crate::tr!(
                        format!(
                            "Formato JSON definizione non valido per propose_create: {}",
                            e
                        ),
                        format!("Invalid definition JSON format for propose_create: {}", e)
                    )
                })?;

            let owner_norm = engine::normalize_project_path(&owner.cwd);
            if !owner_norm.is_empty() && owner.owner_kind != "terminal" {
                if def.targets.project_paths.is_empty() {
                    def.targets.project_paths = vec![owner.cwd.clone()];
                    def.targets.source = "selected".to_string();
                } else if !def
                    .targets
                    .project_paths
                    .iter()
                    .any(|p| engine::normalize_project_path(p) == owner_norm)
                {
                    return Ok(serde_json::json!({
                        "ok": false,
                        "text": crate::tr!(
                            format!("Non puoi proporre automazioni che agiscono su percorsi fuori dallo scope ({})", owner.cwd),
                            format!("You cannot propose automations that act on paths outside the scope ({})", owner.cwd)
                        ),
                    }));
                }
            }

            let draft = AutomationDraft {
                id: storage::uuid_v4(),
                definition: def,
                base_revision: None,
                conversation: Vec::new(),
                created_at: now,
                updated_at: now,
                source: format!("agent:{}", owner.owner_id),
            };

            engine.storage().save_draft(&draft)?;

            // Notifica la UI per mostrare la nuova bozza in revisione (AUT-002)
            let _ = engine.app().emit(
                "automations://review",
                serde_json::json!({
                    "draftId": draft.id
                }),
            );
            let _ = engine.app().emit("automations://changed", ());

            Ok(serde_json::json!({
                "ok": true,
                "text": crate::tr!(
                    "Bozza creata e proposta per la revisione utente nella UI di OMP Studio.",
                    "Draft created and proposed for user review in the OMP Studio UI."
                ),
                "details": {
                    "draftId": draft.id,
                    "definition": draft.definition
                }
            }))
        }
        "propose_update" => {
            let id = body.get("id").and_then(|v| v.as_str()).ok_or_else(|| {
                crate::tr!(
                    "Parametro 'id' mancante per propose_update",
                    "Missing 'id' parameter for propose_update"
                )
                .to_string()
            })?;

            let existing = engine.storage().get_definition(id).ok_or_else(|| {
                crate::tr!(
                    format!("Automazione '{}' non trovata", id),
                    format!("Automation '{}' not found", id)
                )
            })?;

            if !is_definition_in_owner_scope(&existing, owner) {
                return Ok(serde_json::json!({
                    "ok": false,
                    "text": crate::tr!(
                        format!("Automazione '{}' fuori dallo scope autorizzato dell'agente.", id),
                        format!("Automation '{}' is outside the agent's authorized scope.", id)
                    ),
                }));
            }

            let def_val = body.get("definition").ok_or_else(|| {
                crate::tr!(
                    "Campo 'definition' mancante per propose_update",
                    "Missing 'definition' field for propose_update"
                )
                .to_string()
            })?;
            let mut updated_def: AutomationDefinition = serde_json::from_value(def_val.clone())
                .map_err(|e| {
                    crate::tr!(
                        format!(
                            "Formato JSON definizione non valido per propose_update: {}",
                            e
                        ),
                        format!("Invalid definition JSON format for propose_update: {}", e)
                    )
                })?;
            updated_def.id = existing.id.clone();
            updated_def.revision = existing.revision;
            updated_def.updated_at = now;

            let draft = AutomationDraft {
                id: storage::uuid_v4(),
                definition: updated_def,
                base_revision: Some(existing.revision),
                conversation: Vec::new(),
                created_at: now,
                updated_at: now,
                source: format!("agent:{}", owner.owner_id),
            };

            engine.storage().save_draft(&draft)?;

            let _ = engine.app().emit(
                "automations://review",
                serde_json::json!({
                    "draftId": draft.id
                }),
            );
            let _ = engine.app().emit("automations://changed", ());

            Ok(serde_json::json!({
                "ok": true,
                "text": crate::tr!(
                    "Aggiornamento proposto come bozza per la revisione utente nella UI di OMP Studio.",
                    "Update proposed as a draft for user review in the OMP Studio UI."
                ),
                "details": {
                    "draftId": draft.id,
                    "definition": draft.definition
                }
            }))
        }
        "projects" => {
            let operation = body
                .get("operation")
                .and_then(|v| v.as_str())
                .unwrap_or("list");
            match operation {
                "list" => {
                    let projects = engine
                        .storage()
                        .get_registered_projects()
                        .map_err(|e| e.to_string())?;
                    Ok(serde_json::json!({
                        "ok": true,
                        "text": crate::tr!(
                            format!("Catalogo progetti ({} registrati).", projects.len()),
                            format!("Project catalog ({} registered).", projects.len())
                        ),
                        "details": projects,
                    }))
                }
                "open" | "close" => {
                    let path = body.get("path").and_then(|v| v.as_str()).ok_or_else(|| {
                        crate::tr!(
                            "Parametro 'path' obbligatorio per open/close",
                            "The 'path' parameter is required for open/close"
                        )
                        .to_string()
                    })?;

                    // Scope check: perimetro dell'agente o destinatari autorizzati
                    let target_norm = engine::normalize_project_path(path);
                    let owner_cwd_norm = engine::normalize_project_path(&owner.cwd);
                    let allowed = target_norm == owner_cwd_norm
                        || owner.owner_kind == "terminal"
                        || owner.lane_id.is_none();

                    if !allowed {
                        return Ok(serde_json::json!({
                            "ok": false,
                            "text": crate::tr!(
                                format!(
                                    "Operazione non autorizzata sul percorso '{}': fuori dallo scope dell'agente (AUT-086).",
                                    path
                                ),
                                format!(
                                    "Operation not allowed on path '{}': outside the agent scope (AUT-086).",
                                    path
                                )
                            ),
                        }));
                    }

                    let execution_id = body.get("executionId").and_then(|v| v.as_str());
                    let req = engine.request_project_operation(operation, path, execution_id)?;

                    let msg = if req.status == "deferred" {
                        crate::tr!(
                            "Chiusura del progetto differita al termine dell'esecuzione (AUT-091).",
                            "Project close deferred until the run finishes (AUT-091)."
                        )
                    } else if operation == "open" {
                        crate::tr!(
                            "Richiesta apertura progetto inviata a Studio.",
                            "Project open request sent to Studio."
                        )
                    } else {
                        crate::tr!(
                            "Richiesta chiusura progetto inviata a Studio.",
                            "Project close request sent to Studio."
                        )
                    };

                    Ok(serde_json::json!({
                        "ok": true,
                        "text": msg,
                        "details": req,
                    }))
                }
                _ => Ok(serde_json::json!({
                    "ok": false,
                    "text": crate::tr!(
                        format!("Operazione '{}' non supportata. Valide: 'list', 'open', 'close'.", operation),
                        format!("Unsupported operation '{}'. Valid: 'list', 'open', 'close'.", operation)
                    ),
                })),
            }
        }
        "event" => {
            // AUT-014: whitelist per eventi agente emessi da PTY/bridge autenticato
            let kind = body.get("kind").and_then(|v| v.as_str()).ok_or_else(|| {
                crate::tr!("Parametro 'kind' mancante", "Missing 'kind' parameter").to_string()
            })?;

            if kind != "agentFinished" && kind != "agentQuota" && kind != "agentError" {
                return Ok(serde_json::json!({
                    "ok": false,
                    "text": crate::tr!(
                        format!("Tipo evento '{}' non consentito. Whitelist ammessa: 'agentFinished', 'agentQuota', 'agentError' (AUT-014).", kind),
                        format!("Event type '{}' not allowed. Permitted whitelist: 'agentFinished', 'agentQuota', 'agentError' (AUT-014).", kind)
                    ),
                }));
            }

            // Autorità: solo terminal / sessione interattiva reale, escludi automation / readonly / Lab
            if owner.owner_kind != "terminal" && owner.owner_kind != "agent" {
                return Ok(serde_json::json!({
                    "ok": false,
                    "text": crate::tr!(
                        "Autorità insufficiente per emettere eventi agente (AUT-014).",
                        "Insufficient authority to emit agent events (AUT-014)."
                    ),
                }));
            }

            if let Some(lane) = &owner.lane_id {
                let lane_lower = lane.to_lowercase();
                if lane_lower.starts_with("lab-") || lane_lower.contains("readonly") {
                    return Ok(serde_json::json!({
                        "ok": false,
                        "text": crate::tr!(
                            "Eventi ignorati per corsie Lab o readonly (AUT-014).",
                            "Events ignored for Lab or read-only lanes (AUT-014)."
                        ),
                    }));
                }
            }

            // Ricava canonical project path dal project_id autenticato o dalla cwd
            let project_path = owner
                .project_id
                .as_deref()
                .and_then(|pid| engine.project_path_for_id(pid))
                .unwrap_or_else(|| owner.cwd.clone());

            let detail = body
                .get("detail")
                .and_then(|v| v.as_str())
                .map(str::to_string);

            let ev = AutomationEvent {
                kind: kind.to_string(),
                at: now,
                project_path: if project_path.is_empty() {
                    None
                } else {
                    Some(project_path)
                },
                paths: Vec::new(),
                branch: None,
                commit: None,
                origin: Some("interactive".to_string()),
                detail,
            };

            let definitions = engine.storage().get_definitions().unwrap_or_default();
            for def in engine::definitions_for_event(&definitions, &ev) {
                let _ = engine.enqueue_occurrence(def, ev.clone(), now);
            }

            Ok(serde_json::json!({
                "ok": true,
                "text": crate::tr!(
                    format!("Evento agente '{}' registrato e processato (AUT-014).", kind),
                    format!("Agent event '{}' recorded and processed (AUT-014).", kind)
                ),
            }))
        }
        _ => Ok(serde_json::json!({
            "ok": false,
            "text": crate::tr!(
                format!(
                    "Azione '{}' non consentita per gli agenti. L'attivazione, esecuzione e cancellazione delle automazioni possono avvenire solo su conferma esplicita dell'utente nella UI (AUT-002, AUT-061).",
                    action
                ),
                format!(
                    "Action '{}' is not allowed for agents. Automations can only be activated, run or deleted with the user's explicit confirmation in the UI (AUT-002, AUT-061).",
                    action
                )
            ),
        })),
    }
}

// =========================================================================
// COMANDI TAURI
// =========================================================================

#[command]
pub async fn automations_snapshot() -> Result<AutomationSnapshot, String> {
    let engine = get_engine()?;
    Ok(engine.get_snapshot())
}

#[command]
pub async fn automations_save_draft(draft: AutomationDraft) -> Result<AutomationDraft, String> {
    let engine = get_engine()?;
    let mut d = draft;
    d.updated_at = storage::chrono_now_ms();
    engine.storage().save_draft(&d)?;
    let _ = engine.app().emit("automations://changed", ());
    Ok(d)
}

#[command]
pub async fn automations_activate(
    draft_id: String,
    expected_revision: Option<u64>,
) -> Result<AutomationDefinition, String> {
    let engine = get_engine()?;
    let draft = engine.storage().get_draft(&draft_id).ok_or_else(|| {
        crate::tr!(
            format!("Bozza '{}' non trovata", draft_id),
            format!("Draft '{}' not found", draft_id)
        )
    })?;

    let mut def = draft.definition;

    if let Some(_base_rev) = draft.base_revision {
        if let Some(existing) = engine.storage().get_definition(&def.id) {
            let exp = expected_revision.unwrap_or(0);
            if exp > 0 && existing.revision != exp {
                return Err(crate::tr!(
                    format!(
                        "Conflitto di revisione: attesa revisione {} ma l'automazione ha revisione {} (AUT-067)",
                        exp, existing.revision
                    ),
                    format!(
                        "Revision conflict: expected revision {} but the automation is at revision {} (AUT-067)",
                        exp, existing.revision
                    )
                ));
            }
            def.revision = existing.revision + 1;
        } else {
            def.revision = 1;
        }
    } else {
        def.revision = 1;
    }

    def.state = "enabled".to_string();
    def.updated_at = storage::chrono_now_ms();

    // Salva la nuova definizione
    engine.storage().save_definition(&def)?;

    // Elimina la bozza ora attivata
    let _ = engine.storage().delete_draft(&draft_id);

    // AUT-067: Annulla le occorrenze pendenti come superate
    if let Ok(runs) = engine.storage().get_occurrences(50) {
        for mut r in runs {
            if r.automation_id == def.id && r.state == "waiting" {
                r.state = "superseded".to_string();
                for exec in &mut r.executions {
                    if exec.state == "waiting" {
                        exec.state = "superseded".to_string();
                        exec.reason = Some(
                            crate::tr!(
                                "Superata da una nuova revisione dell'automazione",
                                "Superseded by a new revision of the automation"
                            )
                            .to_string(),
                        );
                    }
                }
                let _ = engine.storage().save_occurrence(&r);
            }
        }
    }

    engine.refresh_observer_targets();
    engine.notify_changed();
    Ok(def)
}

#[command]
pub async fn automations_set_state(id: String, state: String) -> Result<(), String> {
    let engine = get_engine()?;
    engine.storage().set_definition_state(&id, &state)?;

    // Se disabilitata o archiviata, annulla le pendenti (AUT-068)
    if state == "disabled" || state == "archived" {
        if let Ok(runs) = engine.storage().get_occurrences(50) {
            for mut r in runs {
                if r.automation_id == id && r.state == "waiting" {
                    r.state = "interrupted".to_string();
                    for exec in &mut r.executions {
                        if exec.state == "waiting" {
                            exec.state = "interrupted".to_string();
                            exec.reason = Some(
                                crate::tr!(
                                    "Automazione disattivata o archiviata",
                                    "Automation disabled or archived"
                                )
                                .to_string(),
                            );
                        }
                    }
                    let _ = engine.storage().save_occurrence(&r);
                }
            }
        }
    }

    engine.refresh_observer_targets();
    engine.notify_changed();
    Ok(())
}

#[command]
pub async fn automations_delete(id: String, delete_history: bool) -> Result<(), String> {
    let engine = get_engine()?;
    engine.storage().delete_definition(&id, delete_history)?;
    engine.refresh_observer_targets();
    engine.notify_changed();
    Ok(())
}

#[command]
pub async fn automations_run_now(
    id: String,
    target_paths: Option<Vec<String>>,
) -> Result<AutomationOccurrence, String> {
    let engine = get_engine()?;
    engine.run_now(&id, target_paths)
}

#[command]
pub async fn automations_cancel(
    run_id: String,
    execution_id: Option<String>,
) -> Result<(), String> {
    let engine = get_engine()?;
    engine.cancel(&run_id, execution_id.as_deref())
}

#[command]
pub async fn automations_acknowledge(
    run_id: String,
    resolve_unknown: Option<bool>,
) -> Result<(), String> {
    let engine = get_engine()?;
    engine
        .storage()
        .acknowledge_occurrence(&run_id, resolve_unknown.unwrap_or(false))?;
    engine.notify_changed();
    Ok(())
}

#[command]
pub async fn automations_settings(settings: AutomationSettings) -> Result<(), String> {
    let engine = get_engine()?;
    engine.storage().save_settings(&settings)?;
    engine.notify_changed();
    Ok(())
}

#[command]
pub async fn automations_update_context(context: AutomationContext) -> Result<(), String> {
    let engine = get_engine()?;
    engine.update_context(context)
}

#[command]
pub async fn automations_event(event: AutomationEvent) -> Result<(), String> {
    let engine = get_engine()?;
    let now = storage::chrono_now_ms();
    let definitions = engine.storage().get_definitions().unwrap_or_default();
    for def in engine::definitions_for_event(&definitions, &event) {
        let _ = engine.enqueue_occurrence(def, event.clone(), now);
    }
    Ok(())
}

#[command]
pub async fn automations_ai_pending() -> Result<Vec<AutomationAiRequest>, String> {
    let engine = get_engine()?;
    Ok(engine.get_pending_ai_requests())
}

#[command]
pub async fn automations_ai_update(
    update: AutomationAiUpdate,
) -> Result<AutomationOccurrence, String> {
    let engine = get_engine()?;
    engine.handle_ai_update(update)
}

#[command]
pub async fn automations_output(
    execution_id: String,
    offset: Option<u64>,
    limit: Option<u64>,
) -> Result<AutomationOutput, String> {
    let engine = get_engine()?;
    engine
        .storage()
        .read_output(&execution_id, offset.unwrap_or(0), limit)
}

#[command]
pub async fn automations_preview(
    definition: AutomationDefinition,
) -> Result<AutomationPreview, String> {
    let engine = get_engine()?;
    engine.preview(&definition)
}

#[command]
pub async fn automations_export(ids: Vec<String>) -> Result<String, String> {
    let engine = get_engine()?;
    engine.export_definitions(&ids)
}

#[command]
pub async fn automations_import(json: String) -> Result<Vec<AutomationDraft>, String> {
    let engine = get_engine()?;
    engine.import_definitions(&json)
}

#[command]
pub async fn automations_secret_put(id: String, value: String) -> Result<(), String> {
    secrets::put(&id, &value)
}

#[command]
pub async fn automations_secret_delete(id: String) -> Result<(), String> {
    secrets::remove(&id)
}

#[command]
pub async fn automations_project_result(
    request_id: String,
    ok: bool,
    detail: Option<String>,
) -> Result<(), String> {
    let engine = get_engine()?;
    engine.resolve_project_request(&request_id, ok, detail.as_deref())
}

#[command]
pub async fn automations_project_pending() -> Result<Vec<AutomationProjectRequest>, String> {
    let engine = get_engine()?;
    Ok(engine.get_pending_project_requests())
}

#[command]
pub async fn automations_title_claim(id: String) -> Result<bool, String> {
    let engine = get_engine()?;
    Ok(engine.claim_title_slot(&id))
}

#[command]
pub async fn automations_title_release(id: String) -> Result<(), String> {
    let engine = get_engine()?;
    engine.release_title_slot(&id);
    Ok(())
}

#[command]
pub async fn automations_resume_admission(execution_id: String) -> Result<bool, String> {
    let engine = get_engine()?;
    engine.resume_admission(&execution_id)
}

#[command]
pub async fn automations_resume_release(execution_id: String) -> Result<(), String> {
    let engine = get_engine()?;
    engine.resume_release(&execution_id)
}

#[command]
pub async fn automations_host_handshake(host_epoch: String) -> Result<Vec<String>, String> {
    let engine = get_engine()?;
    engine.host_handshake(&host_epoch)
}

#[command]
pub async fn automations_extend_wait(
    run_id: String,
    execution_id: String,
    minutes: u64,
) -> Result<i64, String> {
    let engine = get_engine()?;
    engine.extend_human_wait(&run_id, &execution_id, minutes)
}
