//! La coda e le azioni automatiche restano nella finestra che possiede il progetto.
use super::*;
use tauri::ipc::InvokeResponseBody;
use tauri::Listener;

/*
 * L'allowlist degli eventi che attraversano il link. Deve restare identica a
 * `REMOTE_EVENTS` in `src/lib/backend/projectScope.ts`: un evento aggiunto da
 * un lato solo sparisce in silenzio dall'altra macchina, che e' esattamente il
 * difetto di R-MI-77 (anteprime e diagrammi mai arrivati). Il test
 * `the_remote_event_allowlist_matches_the_frontend` confronta i due elenchi.
 */
const HOST_EVENTS: [&str; 5] = ["studio://file-changed", "lab://changed", "diagram://new", "preview://new", GIT_STATE_EVENT];

/*
 * PF-L2: lo stato Git di un progetto dell'host arriva alle macchine abbinate
 * come evento (`{ root, generation }`), cosi' la tessera e il pannello della
 * copia remota non devono chiedere niente. La radice deve stare nelle radici
 * dichiarate: un peer non deve poter far parlare la macchina di percorsi che
 * non sono progetti aperti.
 */
const GIT_STATE_EVENT: &str = "git://state";

/*
 * Gli eventi che aprono un pannello nella corsia (anteprima, whiteboard).
 * Oltre a `link:event:<macchina>:<evento>` ricevono `link:surface-event`, che
 * porta con se' la macchina: senza quel nome il frontend non puo' rimappare
 * `project_id` sull'id della copia e aprirebbe il progetto locale omonimo
 * (R-MI-77). Gli altri eventi non lo ricevono per non duplicare il traffico.
 */
const SURFACE_EVENTS: [&str; 2] = ["preview://new", "diagram://new"];

pub(super) struct HostEvent {
    name: &'static str,
    payload: String,
}

/// Il prototipo di un diagramma e' testo: un evento senza sorgente
/// aprirebbe una whiteboard vuota sull'altra macchina.
fn require_text(value: &Value, keys: &[&str]) -> Result<(), String> {
    let found = keys.iter().any(|key| {
        value.get(*key).and_then(Value::as_str).is_some_and(|text| !text.trim().is_empty())
    });
    if found { Ok(()) } else { Err(format!("Missing {}", keys.join("/"))) }
}

/// Gli eventi di Studio Design attraversano il link con soli identificatori e
/// stato: niente `cwd` ne' `file_path`, che sono percorsi locali della macchina
/// che ha eseguito l'agente (la cartella render sta fuori dai progetti). La
/// macchina che riceve apre Studio Design dalla copia del progetto; cosi' non
/// serve allargare le radici che un peer puo' leggere.
fn design_event_payload(value: &Value) -> Result<String, String> {
    let Some(design_id) = value
        .get("design_id")
        .and_then(Value::as_str)
        .filter(|id| crate::design::valid_design_id(id))
    else {
        return Err("Invalid design id".into());
    };
    let Some(id) = value.get("id").and_then(Value::as_str).filter(|id| !id.trim().is_empty()) else {
        return Err("Missing preview id".into());
    };
    let mut out = serde_json::Map::new();
    out.insert("id".into(), json!(id));
    out.insert("design_id".into(), json!(design_id));
    for key in ["title", "session_id", "lane_id", "project_id", "tool_call_id"] {
        if let Some(text) = value.get(key).and_then(Value::as_str) {
            if !text.trim().is_empty() {
                out.insert(key.to_owned(), json!(text));
            }
        }
    }
    for key in ["snapshot", "render"] {
        if let Some(flag) = value.get(key).and_then(Value::as_bool) {
            out.insert(key.to_owned(), json!(flag));
        }
    }
    Ok(Value::Object(out).to_string())
}

fn shared_event(name: &'static str, payload: &str, roots: &super::access::Roots) -> Result<HostEvent, String> {
    if !HOST_EVENTS.contains(&name) { return Err("Unknown host event".into()); }
    if payload.len() > MAX_BODY { return Err("Host event exceeds limit".into()); }
    validate_json(payload)?;
    if name == "studio://file-changed" {
        let value: Value = serde_json::from_str(payload).map_err(|error| error.to_string())?;
        if value.get("path").and_then(Value::as_str).is_none() { return Err("Missing changed file path".into()); }
        roots.authorize("host_event", &value)?;
    } else if name == "preview://new" {
        let value: Value = serde_json::from_str(payload).map_err(|error| error.to_string())?;
        if value.get("design_id").is_some_and(|id| !id.is_null()) {
            return Ok(HostEvent { name, payload: design_event_payload(&value)? });
        }
        require_text(&value, &["file_path", "filePath"])?;
        // `cwd` e' la radice della corsia che ha prodotto il prototipo: come
        // per ogni altro comando deve stare dentro le radici di questa
        // macchina. `file_path` e' relativo a quella radice, ma se arrivasse
        // assoluto lo si confina allo stesso modo.
        if let Some(file) = value.get("file_path").or_else(|| value.get("filePath")).and_then(Value::as_str) {
            if std::path::Path::new(file).is_absolute() { roots.authorize("host_event", &json!({ "path": file }))?; }
        }
        roots.authorize("host_event", &value)?;
    } else if name == "diagram://new" {
        let value: Value = serde_json::from_str(payload).map_err(|error| error.to_string())?;
        require_text(&value, &["mermaid"])?;
        roots.authorize("host_event", &value)?;
    } else if name == GIT_STATE_EVENT {
        let value: Value = serde_json::from_str(payload).map_err(|error| error.to_string())?;
        require_text(&value, &["root"])?;
        // `root` e' una chiave di percorso: `authorize` la confronta con le
        // radici dichiarate (i progetti e le corsie aperti su questa macchina).
        roots.authorize("host_event", &value)?;
    }
    Ok(HostEvent { name, payload: payload.to_owned() })
}

/// Involucro di `link:surface-event`: macchina, nome dell'evento e payload.
/// Il payload e' gia' JSON validato e si incorpora come valore (non come
/// stringa), cosi' la finestra non deve riparsarlo.
fn surface_event_json(machine: &str, event: &str, payload: &str) -> Result<String, String> {
    let mut out = String::with_capacity(payload.len() + machine.len() + 48);
    out.push_str("{\"machine\":");
    out.push_str(&serde_json::to_string(machine).map_err(|error| error.to_string())?);
    out.push_str(",\"event\":");
    out.push_str(&serde_json::to_string(event).map_err(|error| error.to_string())?);
    out.push_str(",\"payload\":");
    out.push_str(payload);
    out.push('}');
    Ok(out)
}

type ActionResult = Result<Value, Value>;
pub(super) struct PendingAction {
    pub result: tokio::sync::oneshot::Sender<ActionResult>,
    /// Chi ha chiesto l'azione: `None` per la finestra locale. Serve a
    /// fermare un comando gia' consegnato quando il peer viene revocato
    /// (RV11-19), come fa `agent_access_command_alive` per il telefono.
    pub peer: Option<String>,
}

// Il futuro puo' terminare per timeout o essere abbandonato durante la disconnessione.
// In entrambi i casi la finestra non deve piu' trovare un comando eseguibile.
struct ActionGuard<'a> {
    actions: &'a Mutex<HashMap<String, PendingAction>>,
    id: &'a str,
}

impl Drop for ActionGuard<'_> {
    fn drop(&mut self) {
        self.actions.lock().remove(self.id);
    }
}

/// Un comando in attesa e' ancora eseguibile finche' la voce esiste e, se
/// l'ha chiesto un peer, quell'abbinamento e' ancora vivo con il
/// collegamento acceso. Pura, per provarla senza Tauri ne' rete.
fn pending_alive(peer: Option<&str>, paired: impl FnOnce(&str) -> bool) -> bool {
    peer.is_none_or(paired)
}

/// Chiude i comandi gia' consegnati alla finestra per un peer revocato: la
/// WebView chiede `link_command_alive` prima di ogni passo irreversibile e si
/// ferma, e chi aspetta la risposta riceve subito `pairing_revoked` invece di
/// restare appeso fino alla scadenza. Separata dal `Runtime` per poterla
/// provare senza Tauri.
fn cancel_peer_actions(actions: &mut std::collections::HashMap<String, PendingAction>, peer: &str) -> usize {
    let cancelled: Vec<String> = actions.iter()
        .filter(|(_, pending)| pending.peer.as_deref() == Some(peer))
        .map(|(id, _)| id.clone())
        .collect();
    let count = cancelled.len();
    for id in cancelled {
        if let Some(pending) = actions.remove(&id) {
            let _ = pending.result.send(Err(json!(PAIRING_REVOKED)));
        }
    }
    count
}

/// `true` se l'azione host e' una lettura (R-MI-83): la scadenza breve che
/// la finestra chiede vale solo per quelle, un avvio o un trasferimento non
/// si accorciano a 15 s solo perche' l'involucro e' Lettura nel catalogo.
pub(super) fn is_read_action(body: &[u8]) -> bool {
    serde_json::from_slice::<Value>(body).is_ok_and(|value| is_read_action_value(&value))
}

/// Come `is_read_action`, sul corpo gia' letto dall'host: la stessa regola
/// vale sul chiamante e sull'host, altrimenti una richiesta da 60 s verrebbe
/// tagliata a 15 s dal lato che la esegue.
pub(super) fn is_read_action_value(value: &Value) -> bool {
    let kind = value.get("command").unwrap_or(value).get("kind").and_then(Value::as_str);
    kind.is_some_and(|kind| matches!(action_permission(kind), Ok("read")))
}

fn action_permission(kind: &str) -> Result<&'static str, String> {
    match kind {
        "get_task" | "refresh_quota" | "chat_history" | "list_project_folders" | "composer_catalog"
            | "refresh_context" | "list_sessions" | "session_history" | "get_artifact" => Ok("read"),
        // Replica della coda (F19): leggere e scrivere i task del progetto.
        // Scrivere è «Agenti», come creare e modificare un task.
        "read_queue" => Ok("read"),
        "write_queue" => Ok("agents"),
        // Reclami di esecuzione fra copie (R-MI-94): chi puo' avviare agenti
        // partecipa alla protezione; senza Agenti non si scrive il registro.
        "execution_guard" => Ok("agents"),
        // Stato di uno spostamento di chat e risposta dell'altra macchina
        // (R-MI-102): comandano un agente, come avviarlo o fermarlo.
        "move_state" | "move_answer" => Ok("agents"),
        "open_project" | "create_project" => Ok("files"),
        // Corsie di un progetto (R-MI-06): creano e rimuovono worktree sul
        // disco di questa macchina, come gli altri comandi «File e Git».
        "lane_action" => Ok("files"),

        "respond_ui" | "run_task" | "wait_quota_reset" | "dismiss_quota_blocked" | "create_task"
            | "update_task" | "delete_task" | "move_task" | "respond_dispatch" | "abort" | "send_prompt"
            | "set_lane_role" | "set_lane_model" | "set_lane_thinking" | "stage_attachment"
            // Cambia chi avvia i task del progetto (F20): stessa famiglia degli
            // altri comandi che governano l'esecuzione, non una lettura.
            | "set_auto_dispatch"
            // Chiudere il progetto ferma le sue chat (R-MI-20): governa
            // l'esecuzione degli agenti, come Stop.
            | "close_project"
            | "compact_context" | "mark_session_seen" => Ok("agents"),
        _ => Err("Unknown host action".into()),
    }
}

impl Runtime {
    pub(super) fn listen_host_events(self: &Arc<Self>) {
        for name in HOST_EVENTS {
            let runtime = Arc::downgrade(self);
            self.app.listen_any(name, move |event| {
                let Some(runtime) = runtime.upgrade() else { return; };
                if runtime.events.receiver_count() == 0 { return; }
                // Con l'interruttore `linkPush` acceso non si inoltra niente:
                // il percorso vecchio non deve pagare il lavoro nuovo (D-P5).
                if name == GIT_STATE_EVENT && crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkPush) { return; }
                let roots = runtime.roots.read();
                let accepted = shared_event(name, event.payload(), &roots);
                drop(roots);
                if let Ok(shared) = accepted {
                    let _ = runtime.events.send(Arc::new(shared));
                }
            });
        }
    }

    pub(super) fn authorize_action(&self, peer: &str, command: &Value) -> Result<(), String> {
        let kind = command.get("kind").and_then(Value::as_str).ok_or("Missing host action kind")?;
        let scope = action_permission(kind)?;
        let config = self.config.lock();
        if !config.enabled { return Err(LINK_DISABLED.into()); }
        let peer = config.peers.get(peer).ok_or(PAIRING_REVOKED)?;
        let allowed = match scope { "read" => true, "agents" => peer.permissions.agents, "files" => peer.permissions.files, _ => false };
        if allowed { Ok(()) } else { Err(permission_denied(scope)) }
    }

    async fn host_action(&self, peer: Option<String>, command: Value) -> ActionResult {
        let kind = command.get("kind").and_then(Value::as_str).ok_or_else(|| json!("Missing host action kind"))?.to_owned();
        let permission = action_permission(&kind).map_err(Value::String)?;
        // TM-1 (R-MI-82): l'azione vera e' `command.kind`, non l'involucro
        // `link_host_action`; la riga `link` porta macchina, comando, durata
        // ed esito.
        let mut trace = LinkTrace::new(format!("host_action machine={} command={kind}", peer.as_deref().unwrap_or("local")));
        let name = if let Some(id) = &peer {
            self.authorize_action(id, &command).map_err(Value::String)?;
            self.config.lock().peers.get(id).ok_or_else(|| json!(PAIRING_REVOKED))?.name.clone()
        } else { self.config.lock().name.clone() };
        // Stessa regola di `serve_request`: una riga INFO per le azioni, un
        // conteggio per le letture (S2-07).
        // Lo stato di uno spostamento si ripete ogni pochi secondi: non e'
        // un'azione dell'utente, nel registro sarebbe solo rumore.
        if kind != "move_state" {
            self.log_command(&name, &kind, permission);
            if let Some(id) = &peer { self.audit(id, permission, &kind, &command); }
        }
        if matches!(kind.as_str(), "move_state" | "move_answer") {
            let result = self.app.emit_to("main", "link:move", json!({ "peer": peer, "command": command }))
                .map_err(|error| error.to_string());
            trace.done(super::trace_outcome(result.as_ref().err().map(String::as_str)));
            return result.map(|()| Value::Null).map_err(Value::String);
        }
        // S69, R-MI-94: il registro di esecuzione per progetto e ramo si
        // aggiorna qui, sotto il lock del runtime, senza passare dalla
        // WebView. Cosi' due richieste simultanee non possono leggere lo
        // stesso stato e superarsi a vicenda.
        if kind == "execution_guard" {
            let result = self.guard_action(peer.as_deref(), &command);
            trace.done(super::trace_outcome(result.as_ref().err().map(String::as_str)));
            return result.map_err(Value::String);
        }
        let command_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.actions.lock().insert(command_id.clone(), PendingAction { result: tx, peer: peer.clone() });
        let _guard = ActionGuard { actions: &self.actions, id: &command_id };
        // MI-12: la scadenza si decide prima di cedere il comando all'evento.
        let timeout = command_timeout(&kind);
        let event = json!({ "commandId": command_id, "device": { "id": peer.as_deref().unwrap_or(&self.id), "name": name }, "command": command });
        if let Err(error) = self.app.emit_to("main", "link:command", &event) {
            let error = json!(error.to_string());
            trace.done(trace_outcome(error.as_str()));
            return Err(error);
        }
        // Un avvio o una conferma scadono prima e dicono che l'esito non e'
        // noto; le azioni lunghe tengono il tetto di sempre.
        let result = tokio::time::timeout(timeout, rx).await
            .map_err(|_| json!(TIMEOUT_UNKNOWN_OUTCOME))
            .and_then(|answer| answer.map_err(|_| json!("Host action response was interrupted")))?;
        trace.done(trace_outcome(result.as_ref().err().map(|error| error.as_str().unwrap_or("error"))));
        result
    }

    /// Il comando e' ancora atteso: la voce esiste e il peer che lo ha
    /// chiesto non e' stato revocato nel frattempo. La WebView lo chiede
    /// subito prima di avviare, accodare o creare (RV11-19).
    pub(super) fn command_alive(&self, command_id: &str) -> bool {
        let peer = {
            let actions = self.actions.lock();
            match actions.get(command_id) {
                Some(pending) => pending.peer.clone(),
                None => return false,
            }
        };
        // La config si legge dopo aver lasciato le azioni: la revoca prende i
        // due lock in questo ordine, annidarli al contrario bloccherebbe.
        pending_alive(peer.as_deref(), |peer| {
            let config = self.config.lock();
            config.enabled && config.peers.contains_key(peer)
        })
    }

    /// Revoca di un peer (locale o propagata): i suoi comandi gia' consegnati
    /// alla finestra non devono arrivare al passo irreversibile (RV11-19).
    pub(super) fn cancel_actions_for_peer(&self, peer: &str) {
        cancel_peer_actions(&mut self.actions.lock(), peer);
    }
}

#[tauri::command]
pub(crate) async fn link_host_action(app: tauri::AppHandle, command: Value, request: Request<'_>, manager: tauri::State<'_, LinkManager>) -> Result<Value, Value> {
    let peer = request.headers().get("x-studio-authenticated-peer").map(|value| value.to_str().map(str::to_owned))
        .transpose().map_err(|error| json!(error.to_string()))?;
    manager.runtime(&app).await.map_err(Value::String)?.host_action(peer, command).await
}

#[tauri::command]
pub(crate) async fn link_command_result(app: tauri::AppHandle, webview: tauri::Webview, command_id: String, ok: bool, error: Option<Value>, data: Option<Value>, manager: tauri::State<'_, LinkManager>) -> Result<(), String> {
    if webview.label() != "main" { return Err("Only the host window may answer host actions".into()); }
    let runtime = manager.runtime(&app).await?;
    let pending = runtime.actions.lock().remove(&command_id).ok_or("Host action is no longer pending")?;
    let result = if ok { Ok(data.unwrap_or(Value::Null)) } else { Err(error.unwrap_or(json!("Host action failed"))) };
    let _ = pending.result.send(result);
    Ok(())
}

#[tauri::command]
pub(crate) async fn link_command_alive(app: tauri::AppHandle, webview: tauri::Webview, command_id: String, manager: tauri::State<'_, LinkManager>) -> Result<bool, String> {
    if webview.label() != "main" { return Err("Only the host window may check host actions".into()); }
    let runtime = manager.runtime(&app).await?;
    Ok(runtime.command_alive(&command_id))
}

/// Ultimo stato desktop pubblicato dalla finestra (PERF-029): lo stato pieno
/// per i peer vecchi e, quando c'e', il delta rispetto al precedente con la
/// sequenza e l'impronta che il follower usa per accorgersi di un buco.
pub(super) struct PublishedState {
    pub full: Arc<String>,
    pub seq: u64,
    pub hash: String,
    pub base_hash: String,
    pub delta: Option<Arc<String>>,
}

/// Il prossimo invio a un abbonato e' un delta (PERF-029)? Serve la
/// capacita' negoziata, un delta pubblicato e la contiguita' con l'ultimo
/// stato spedito su questa sottoscrizione: se il peer ha perso un passaggio
/// (o si e' appena abbonato) si manda il pieno. Pura per provarla senza rete.
fn state_reply_uses_delta(
    wants_delta: bool,
    last_sent: Option<(u64, &str)>,
    seq: u64,
    hash: &str,
    base_hash: &str,
    has_delta: bool,
) -> bool {
    wants_delta
        && has_delta
        && seq > 0
        && !hash.is_empty()
        && last_sent.is_some_and(|(prev_seq, prev_hash)| prev_seq + 1 == seq && prev_hash == base_hash)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn link_publish_state(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: String,
    delta: Option<String>,
    seq: Option<u64>,
    hash: Option<String>,
    base_hash: Option<String>,
    manager: tauri::State<'_, LinkManager>,
) -> Result<(), String> {
    if webview.label() != "main" { return Err("Only the host window may publish its state".into()); }
    if state.len() > MAX_BODY { return Err("Host snapshot exceeds limit".into()); }
    if delta.as_ref().is_some_and(|delta| delta.len() > MAX_BODY) { return Err("Host snapshot delta exceeds limit".into()); }
    let runtime = manager.runtime(&app).await?;
    // Le radici sono un aiuto al confinamento, non una condizione per
    // pubblicare: un errore qui non deve impedire allo snapshot di arrivare
    // alle altre macchine (S3-06). Le radici scartate sono gia' nel log.
    if let Err(error) = runtime.roots.write().update(&state) {
        crate::studio_log::info("link", format!("Radici dello snapshot non aggiornate: {error}"));
    }
    let published = PublishedState {
        full: Arc::new(state),
        seq: seq.unwrap_or(0),
        hash: hash.unwrap_or_default(),
        base_hash: base_hash.unwrap_or_default(),
        delta: delta.map(Arc::new),
    };
    runtime.snapshot.send_replace(Some(Arc::new(published)));
    Ok(())
}

pub(super) fn validate_json(text: &str) -> Result<(), String> {
    let mut deserializer = serde_json::Deserializer::from_str(text);
    serde::de::IgnoredAny::deserialize(&mut deserializer).map_err(|error| error.to_string())?;
    deserializer.end().map_err(|error| error.to_string())
}

/// Forma ridotta dello snapshot per una macchina con versione incompatibile
/// (R-MI-10): separata dal `Runtime` per essere provata senza Tauri. Esclude
/// lo stato operativo (corsie, task, sessioni) ma conserva l'identita' della
/// macchina e l'elenco dei progetti, cosi' la finestra puo' materializzare la
/// tessera e mostrare «aggiorna Studio».
fn reduced_snapshot(machine_id: &str, machine_name: &str, snapshot: &str) -> Result<String, String> {
    let full: Value = serde_json::from_str(snapshot).map_err(|error| error.to_string())?;
    let projects = full.get("projects").and_then(Value::as_array).map(|projects| {
        projects.iter().map(|project| {
            let id = project.get("id").cloned().unwrap_or(Value::Null);
            let name = project.get("name").cloned().unwrap_or(Value::Null);
            let canonical = project.get("canonicalProjectPath").cloned().unwrap_or(Value::Null);
            let repo = project.get("repo").cloned().unwrap_or(Value::Null);
            let lane = project.get("lane").cloned().unwrap_or(Value::Null);
            json!({
                "id": id,
                "name": name,
                "canonicalProjectPath": canonical,
                "repo": repo,
                "branch": lane.get("branch").cloned().unwrap_or(Value::Null),
            })
        }).collect::<Vec<Value>>()
    }).unwrap_or_default();
    Ok(json!({
        "version": 1,
        "reduced": true,
        // Lo stesso valore dello snapshot pieno: la finestra lo usa per sapere
        // con che separatori leggere i percorsi della macchina.
        "platform": full.get("platform").cloned().unwrap_or(Value::Null),
        "machineId": machine_id,
        "machineName": machine_name,
        "studioVersion": VERSION,
        "projectRoot": full.get("projectRoot").cloned().unwrap_or(Value::Null),
        "projects": projects,
    }).to_string())
}

impl Runtime {
    pub(super) async fn serve_host_state(&self, connection: &Connection, send: &mut iroh::endpoint::SendStream, generation: u64) -> Result<(), String> {
        let peer = connection.remote_id().to_string();
        // R-MI-10: con versione incompatibile lo snapshot pieno non passa, ma
        // la finestra deve comunque materializzare la tessera e mostrare
        // «aggiorna Studio». Qui si decide una volta per tutte la forma da
        // servire: ridotta se il peer non e' compatibile, piena altrimenti.
        let mut state = self.snapshot.subscribe();
        let mut events = self.events.subscribe();
        let mut send_state = true;
        // Ultimo stato spedito su questa sottoscrizione (PERF-029): un delta
        // vale solo se parte proprio da qui.
        let mut last_sent: Option<(u64, String)> = None;
        loop {
            // Controllo di vita e di abbinamento (senza versione: lo snapshot
            // ridotto deve arrivare anche a una macchina da aggiornare, R-MI-10).
            if generation != self.generation.load(Ordering::SeqCst) { return Err("Obsolete connection".into()); }
            self.authorize_scope(&peer, "link_host_snapshot")?;
            // Un collegamento che diventa compatibile a meta' (aggiornamento
            // completato) passa allo snapshot pieno al giro successivo.
            // `git_events` dice se questo abbonato ha negoziato gli annunci
            // (PF-L1, PF-L3): a una macchina vecchia `git://state` non si manda
            // nemmeno, perche' risponderebbe «Unknown host event» e perderebbe
            // l'intera sottoscrizione, file e anteprime comprese (R-MI-10).
            let (now_reduced, git_events, wants_delta) = self.connections.lock().get(&peer).map_or((true, false, false), |entry| {
                (
                    !versions_compatible(&entry.version, VERSION),
                    self.announces(entry),
                    // `Legacy::LinkDelta` riporta al percorso di prima: stato
                    // intero anche verso un peer che sa leggere i delta.
                    super::subscriber_wants_delta(
                        &entry.capabilities,
                        &entry.version,
                        crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkDelta),
                    ),
                )
            });
            if send_state {
                let current = state.borrow_and_update().clone();
                if let Some(current) = current {
                    if now_reduced {
                        let payload = self.reduced_snapshot(current.full.as_str())?;
                        send_json(send, &Reply::Json { len: payload.len() }).await?;
                        send.write_all(payload.as_bytes()).await.map_err(|error| error.to_string())?;
                        last_sent = None;
                    } else {
                        let use_delta = state_reply_uses_delta(
                            wants_delta,
                            last_sent.as_ref().map(|(seq, hash)| (*seq, hash.as_str())),
                            current.seq,
                            &current.hash,
                            &current.base_hash,
                            current.delta.is_some(),
                        );
                        let payload: Arc<String> = if use_delta {
                            current.delta.clone().unwrap_or_else(|| current.full.clone())
                        } else {
                            current.full.clone()
                        };
                        let reply = if use_delta {
                            Reply::StateDelta { len: payload.len() }
                        } else if wants_delta && current.seq > 0 && !current.hash.is_empty() {
                            Reply::StateFull { len: payload.len(), seq: current.seq, hash: current.hash.clone() }
                        } else {
                            Reply::Json { len: payload.len() }
                        };
                        send_json(send, &reply).await?;
                        send.write_all(payload.as_bytes()).await.map_err(|error| error.to_string())?;
                        last_sent = if current.seq > 0 && !current.hash.is_empty() {
                            Some((current.seq, current.hash.clone()))
                        } else { None };
                    }
                }
            }
            send_state = false;
            tokio::select! {
                _ = connection.closed() => break,
                _ = send.stopped() => break,
                result = state.changed() => {
                    if result.is_err() { break; }
                    send_state = true;
                },
                event = events.recv() => {
                    // Con versione incompatibile lo snapshot e' ridotto e non
                    // porta stato operativo: gli eventi dal vivo non si
                    // servono ne' si autorizzano (il controllo di versione li
                    // rifiuterebbe comunque).
                    if now_reduced {
                        continue;
                    }
                    self.authorize(&peer, "link_host_snapshot", generation)?;
                    match event {
                        // Un evento Git verso una macchina che non ha negoziato
                        // gli annunci la farebbe uscire dalla sottoscrizione.
                        Ok(event) if event.name == GIT_STATE_EVENT && !git_events => continue,
                        Ok(event) => {
                            send_json(send, &Reply::Event {
                                event: std::borrow::Cow::Borrowed(event.name), len: event.payload.len()
                            }).await?;
                            send.write_all(event.payload.as_bytes()).await.map_err(|error| error.to_string())?;
                        },
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                            send_json(send, &Reply::Resync).await?;
                            send_state = true;
                            // Dopo un buco la base del delta non e' piu' certa.
                            last_sent = None;
                        },
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                },
            }
        }
        Ok(())
    }

    /// Snapshot ridotto per una macchina con versione incompatibile (R-MI-10):
    /// solo identita', versione, piattaforma e l'elenco dei progetti con nome,
    /// percorso e repository, senza stato operativo. Il frontend lo riconosce
    /// da `"reduced": true` e mostra «aggiorna Studio» invece di provare ad
    /// aprire il progetto. Nessuna operazione di progetto resta consentita:
    /// il controllo di versione in `authorize` le rifiuta comunque.
    fn reduced_snapshot(&self, snapshot: &str) -> Result<String, String> {
        let name = self.config.lock().name.clone();
        reduced_snapshot(&self.id, &name, snapshot)
    }

    pub(super) async fn watch_peer_state(&self, connection: Connection) -> Result<(), String> {
        loop {
            if connection.close_reason().is_some() { return Ok(()); }
            if let Err(error) = self.watch_peer_state_once(&connection).await {
                crate::studio_log::info("link", format!("Ripresa stato {}: {error}", connection.remote_id()));
            }
            tokio::select! {
                _ = connection.closed() => return Ok(()),
                _ = tokio::time::sleep(Duration::from_secs(1)) => {},
            }
        }
    }

    async fn watch_peer_state_once(&self, connection: &Connection) -> Result<(), String> {
        let peer = connection.remote_id().to_string();
        let (mut send, mut recv) = connection.open_bi().await.map_err(|error| error.to_string())?;
        send_json(&mut send, &Operation::WatchState).await?;
        send.finish().map_err(|error| error.to_string())?;
        let machine_json = serde_json::to_string(&peer).map_err(|error| error.to_string())?;
        let mut first_state = true;
        loop {
            let reply: Reply = read_json(&mut recv).await?;
            let (len, meta) = match reply {
                Reply::Event { event, len } => {
                    if !HOST_EVENTS.contains(&event.as_ref()) { return Err("Unknown host event".into()); }
                    let bytes = read_body(&mut recv, len).await?;
                    let payload = String::from_utf8(bytes).map_err(|error| error.to_string())?;
                    validate_json(&payload)?;
                    if SURFACE_EVENTS.contains(&event.as_ref()) {
                        // R-MI-77: la finestra riceve il nome della macchina
                        // insieme al payload e rimappa `project_id` sulla copia
                        // giusta prima di instradare l'apertura.
                        let surface = surface_event_json(&peer, event.as_ref(), &payload)?;
                        self.app.emit_str_to("main", "link:surface-event", surface)
                            .map_err(|error| error.to_string())?;
                    }
                    // PF-L2: lo stato Git arriva sulla stessa rotta del battito
                    // (`link:git-heads`), cosi' chi tiene lo specchio delle cime
                    // ha una sottoscrizione sola per tutte le macchine. La
                    // radice l'ha gia' confinata l'host.
                    let git_root = if event.as_ref() == GIT_STATE_EVENT
                        && !crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkPush) {
                        serde_json::from_str::<Value>(&payload).ok()
                            .and_then(|value| value.get("root").and_then(Value::as_str).map(str::to_owned))
                    } else { None };
                    self.app.emit_str_to("main", &format!("link:event:{peer}:{event}"), payload)
                        .map_err(|error| error.to_string())?;
                    if let Some(root) = git_root {
                        let _ = self.app.emit_to("main", "link:git-heads", json!({ "machine": peer, "root": root }));
                    }
                    continue;
                },
                Reply::Resync => {
                    self.app.emit_to("main", &format!("link:resync:{peer}"), ())
                        .map_err(|error| error.to_string())?;
                    // PF-L3: dopo una ripresa non si sa cosa si e' perso, quindi
                    // le cime di quella macchina si rileggono tutte una volta
                    // (senza radice: la finestra le prende tutte).
                    if !crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkPush) {
                        let _ = self.app.emit_to("main", "link:git-heads", json!({ "machine": peer }));
                    }
                    continue;
                },
                Reply::StateDelta { len } => {
                    // PERF-029: solo le parti cambiate. Il corpo e' JSON
                    // generato dall'host e validato prima di entrare nel
                    // trasporto WebView; lo stato pieno lo ricostruisce la
                    // finestra, che chiede un pieno se la base non combacia.
                    let bytes = read_body(&mut recv, len).await?;
                    let delta = String::from_utf8(bytes).map_err(|error| error.to_string())?;
                    validate_json(&delta)?;
                    let connections = self.connections.lock();
                    if !connections.get(&peer).is_some_and(|entry| entry.connection.stable_id() == connection.stable_id()) {
                        return Ok(());
                    }
                    drop(connections);
                    let mut payload = String::with_capacity(machine_json.len() + delta.len() + 16);
                    payload.push_str("{\"machine\":");
                    payload.push_str(&machine_json);
                    payload.push_str(",\"delta\":");
                    payload.push_str(&delta);
                    payload.push('}');
                    self.app.emit_str_to("main", "link:host_state_delta", payload).map_err(|error| error.to_string())?;
                    continue;
                },
                Reply::Json { len } => (len, None),
                Reply::StateFull { len, seq, hash } => (len, Some((seq, hash))),
                _ => return Err("Host state subscription was refused".into()),
            };
            let bytes = read_body(&mut recv, len).await?;
            let state = Arc::new(String::from_utf8(bytes).map_err(|error| error.to_string())?);
            // emit_str_to inserisce JSON nel trasporto WebView: dati del peer
            // non validati diventerebbero codice anziche' una semplice notifica.
            validate_json(&state)?;
            let mut payload = String::with_capacity(machine_json.len() + state.len() + 80);
            payload.push_str("{\"machine\":");
            payload.push_str(&machine_json);
            if let Some((seq, hash)) = &meta {
                payload.push_str(&format!(",\"seq\":{seq},\"hash\":{}", serde_json::to_string(hash).map_err(|error| error.to_string())?));
            }
            payload.push_str(",\"state\":");
            payload.push_str(&state);
            payload.push('}');
            // Una connessione sostituita puo' avere gia' letto l'ultimo frame.
            // Ordina controllo e pubblicazione rispetto a register sullo stesso peer.
            let connections = self.connections.lock();
            if !connections.get(&peer).is_some_and(|entry| entry.connection.stable_id() == connection.stable_id()) {
                return Ok(());
            }
            self.peer_states.lock().insert(peer.clone(), state);
            self.app.emit_str_to("main", "link:host_state", payload).map_err(|error| error.to_string())?;
            drop(connections);
            if first_state {
                first_state = false;
                self.app.emit_to("main", &format!("link:resync:{peer}"), ())
                    .map_err(|error| error.to_string())?;
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn link_host_states(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<Response, String> {
    let runtime = manager.runtime(&app).await?;
    let states = runtime.peer_states.lock();
    let mut bytes = Vec::with_capacity(states.values().map(|state| state.len() + 80).sum::<usize>() + 2);
    bytes.push(b'{');
    for (index, (peer, state)) in states.iter().enumerate() {
        if index > 0 { bytes.push(b','); }
        serde_json::to_writer(&mut bytes, peer).map_err(|error| error.to_string())?;
        bytes.push(b':');
        bytes.extend_from_slice(state.as_bytes());
    }
    bytes.push(b'}');
    Ok(Response::new(InvokeResponseBody::Json(String::from_utf8(bytes).map_err(|error| error.to_string())?)))
}

#[cfg(test)]
mod tests {
    use super::*;
    /// PERF-029: un peer vecchio riceve sempre lo stato pieno; uno capace
    /// riceve il delta solo se parte dall'ultimo stato che ha ricevuto. Un
    /// passaggio perso (sequenza o impronta diverse) torna al pieno.
    #[test]
    fn state_delta_only_for_capable_peers_on_a_contiguous_base() {
        assert!(!state_reply_uses_delta(false, Some((1, "aaaa")), 2, "bbbb", "aaaa", true), "peer vecchio: sempre pieno");
        assert!(state_reply_uses_delta(true, Some((1, "aaaa")), 2, "bbbb", "aaaa", true), "delta contiguo");
        assert!(!state_reply_uses_delta(true, None, 2, "bbbb", "aaaa", true), "prima sottoscrizione: pieno");
        assert!(!state_reply_uses_delta(true, Some((1, "aaaa")), 3, "cccc", "bbbb", true), "sequenza saltata: pieno");
        assert!(!state_reply_uses_delta(true, Some((1, "aaaa")), 2, "bbbb", "cccc", true), "base diversa: pieno");
        assert!(!state_reply_uses_delta(true, Some((1, "aaaa")), 2, "bbbb", "aaaa", false), "senza delta pubblicato: pieno");
        assert!(!state_reply_uses_delta(true, Some((1, "aaaa")), 0, "", "", true), "senza sequenza: pieno");
    }

    #[test]
    fn timed_out_action_no_longer_accepts_a_late_confirmation() {
        let actions = Mutex::new(HashMap::new());
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        actions.lock().insert("start".into(), PendingAction { result: tx, peer: Some("pc".into()) });
        let guard = ActionGuard { actions: &actions, id: "start" };
        drop(guard);
        assert!(actions.lock().remove("start").is_none());
        assert_eq!(rx.try_recv(), Err(tokio::sync::oneshot::error::TryRecvError::Closed));
    }

    #[test]
    fn peer_state_cannot_escape_the_json_event_payload() {
        assert!(validate_json(r#"{"name":"a 'quoted' project","path":"C:\\work"}"#).is_ok());
        for text in [r#"{}); window.__TAURI_INTERNALS__.invoke("pty_open", {}); ("#,
            "{} {}", "{\"value\":undefined}", "{\"value\":NaN}", "/*not JSON*/{}"] {
            assert!(validate_json(text).is_err(), "{text}");
        }
    }
    /// RV11-19: una revoca arrivata mentre il comando era gia' in volo deve
    /// fermare la finestra prima del passo irreversibile. La voce del peer
    /// revocato sparisce (quindi `command_alive` dice falso) e chi aspetta
    /// riceve subito un esito invece di restare appeso alla scadenza.
    #[test]
    fn a_revoked_peer_stops_every_action_already_delivered_to_the_window() {
        let mut actions = std::collections::HashMap::new();
        let (mac_tx, mut mac_rx) = tokio::sync::oneshot::channel();
        let (pc_tx, mut pc_rx) = tokio::sync::oneshot::channel();
        let (local_tx, _local_rx) = tokio::sync::oneshot::channel();
        actions.insert("a1".into(), PendingAction { result: mac_tx, peer: Some("mac".into()) });
        actions.insert("a2".into(), PendingAction { result: pc_tx, peer: Some("pc".into()) });
        actions.insert("a3".into(), PendingAction { result: local_tx, peer: None });

        assert!(pending_alive(Some("mac"), |peer| peer == "mac"));
        assert!(pending_alive(None, |_| false), "la finestra locale non ha un peer da revocare");
        assert_eq!(cancel_peer_actions(&mut actions, "mac"), 1);
        assert!(!actions.contains_key("a1"));
        assert_eq!(mac_rx.try_recv().unwrap().unwrap_err(), json!(PAIRING_REVOKED));
        assert!(!pending_alive(Some("mac"), |_| false), "revocato: la finestra non deve eseguire");
        assert!(actions.contains_key("a2") && actions.contains_key("a3"), "gli altri comandi restano");
        assert!(pc_rx.try_recv().is_err());
    }

    #[test]
    fn unknown_actions_are_not_implicitly_granted() {
        assert!(action_permission("plugin:shell|execute").is_err());
        assert_eq!(action_permission("get_task").unwrap(), "read");
        assert_eq!(action_permission("run_task").unwrap(), "agents");
        assert_eq!(action_permission("create_project").unwrap(), "files");
    }

    #[test]
    fn shared_file_events_do_not_reveal_paths_outside_projects() {
        let temp = std::env::temp_dir().join(format!("studio-events-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp).unwrap();
        let mut roots = super::super::access::Roots::default();
        roots.update(&json!({ "projectRoot": temp, "projects": [], "lanes": [] }).to_string()).unwrap();
        let changed = json!({ "path": temp.join("changed.txt") }).to_string();
        assert_eq!(shared_event("studio://file-changed", &changed, &roots).unwrap().payload, changed);
        let private = json!({ "path": temp.parent().unwrap().join("private.txt") }).to_string();
        assert!(shared_event("studio://file-changed", &private, &roots).is_err());
        assert!(shared_event("studio://file-changed", "{}", &roots).is_err());
        assert!(shared_event("auth:secret", &changed, &roots).is_err());
        assert!(shared_event("lab://changed", "{}); alert(1)", &roots).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn a_shared_preview_stays_inside_the_project_roots() {
        let temp = std::env::temp_dir().join(format!("studio-preview-event-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp).unwrap();
        let mut roots = super::super::access::Roots::default();
        roots.update(&json!({ "projectRoot": temp, "projects": [], "lanes": [] }).to_string()).unwrap();
        // R-MI-77: senza `preview://new` nell'allowlist l'anteprima prodotta
        // sull'altra macchina non arrivava mai alla finestra in uso.
        let accepted = json!({
            "id": "prev-1",
            "file_path": "proto/card.html",
            "cwd": temp.to_string_lossy(),
            "session_id": "sess-1",
            "project_id": "p1"
        }).to_string();
        assert_eq!(shared_event("preview://new", &accepted, &roots).unwrap().payload, accepted);
        // La cartella della corsia che esegue e' un percorso come gli altri:
        // fuori dalle radici il peer non puo' far leggere file alla finestra.
        let outside = json!({
            "id": "prev-2",
            "file_path": "proto/card.html",
            "cwd": temp.parent().unwrap().to_string_lossy()
        }).to_string();
        assert!(shared_event("preview://new", &outside, &roots).is_err());
        let absolute = json!({
            "id": "prev-3",
            "file_path": temp.parent().unwrap().join("private.html").to_string_lossy(),
            "cwd": temp.to_string_lossy()
        }).to_string();
        assert!(shared_event("preview://new", &absolute, &roots).is_err());
        let no_file = json!({ "id": "prev-4", "cwd": temp.to_string_lossy() }).to_string();
        assert!(shared_event("preview://new", &no_file, &roots).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }

    /// PF-L2: lo stato Git attraversa il link solo per una radice dichiarata
    /// e con la forma che il frontend sa leggere. Senza radici (o con un
    /// percorso fuori) l'evento non parte: un peer non deve poter far
    /// parlare la macchina di cartelle che non sono progetti aperti.
    #[test]
    fn design_surface_events_cross_the_link_without_local_paths() {
        let temp = std::env::temp_dir().join(format!("studio-design-event-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp).unwrap();
        let mut roots = super::super::access::Roots::default();
        roots.update(&json!({ "projectRoot": temp, "projects": [], "lanes": [] }).to_string()).unwrap();
        let note = json!({
            "id": "prev-d1",
            "title": "Studio Design · Coda",
            "file_path": "",
            "cwd": temp.to_string_lossy(),
            "session_id": "sess-1",
            "lane_id": "main",
            "project_id": "p1",
            "snapshot": false,
            "design_id": "coda",
            "render": false,
            "tool_call_id": "call-1"
        }).to_string();
        let accepted = shared_event("preview://new", &note, &roots).unwrap();
        let value: Value = serde_json::from_str(&accepted.payload).unwrap();
        assert_eq!(value.get("design_id"), Some(&json!("coda")));
        assert_eq!(value.get("project_id"), Some(&json!("p1")));
        assert!(value.get("cwd").is_none(), "nessun percorso locale verso il peer");
        assert!(value.get("file_path").is_none(), "nessun percorso locale verso il peer");
        // Lo snapshot arriva dalla cartella render di Studio (fuori dai
        // progetti) ma porta solo identificatori: passa senza aprire radici.
        let snapshot = json!({
            "id": "prev-d2",
            "title": "Studio Design · Coda",
            "file_path": "frame.html",
            "cwd": temp.parent().unwrap().join("render/coda").to_string_lossy(),
            "session_id": "sess-1",
            "lane_id": "main",
            "project_id": "p1",
            "snapshot": true,
            "design_id": "coda",
            "render": true
        }).to_string();
        let accepted = shared_event("preview://new", &snapshot, &roots).unwrap();
        let value: Value = serde_json::from_str(&accepted.payload).unwrap();
        assert_eq!(value.get("design_id"), Some(&json!("coda")));
        assert!(value.get("cwd").is_none() && value.get("file_path").is_none());
        assert!(shared_event("preview://new", &json!({ "id": "prev-d3", "file_path": "", "design_id": "../etc" }).to_string(), &roots).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn the_git_state_event_stays_inside_the_declared_roots() {
        let temp = std::env::temp_dir().join(format!("studio-git-state-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp).unwrap();
        let roots = super::access::Roots::for_tests(
            vec![temp.to_string_lossy().into_owned()],
            vec![temp.canonicalize().unwrap()],
        );
        let inside = json!({ "root": temp.to_string_lossy(), "generation": 7 }).to_string();
        let accepted = shared_event(GIT_STATE_EVENT, &inside, &roots).unwrap();
        assert_eq!(accepted.name, "git://state");
        assert_eq!(accepted.payload, inside);
        // Una cartella fuori dalle radici e' un rifiuto, come per gli altri
        // eventi che portano un percorso.
        let outside = json!({ "root": temp.parent().unwrap().to_string_lossy(), "generation": 1 }).to_string();
        assert!(shared_event(GIT_STATE_EVENT, &outside, &roots).is_err());
        // Senza radice l'evento non dice niente: la finestra non saprebbe
        // quale progetto aggiornare.
        assert!(shared_event(GIT_STATE_EVENT, &json!({ "generation": 1 }).to_string(), &roots).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn a_surface_event_carries_the_machine_and_the_payload_as_a_value() {
        let payload = json!({ "id": "prev-1", "project_id": "p1", "lane_id": "main" }).to_string();
        let wrapped = surface_event_json("macbook", "preview://new", &payload).unwrap();
        let value: Value = serde_json::from_str(&wrapped).unwrap();
        assert_eq!(value.get("machine"), Some(&json!("macbook")));
        assert_eq!(value.get("event"), Some(&json!("preview://new")));
        // Il payload resta un oggetto: la finestra lo instrada senza riparsarlo
        // da una stringa (e senza fidarsi di una stringa costruita a mano).
        assert_eq!(value.get("payload").and_then(|p| p.get("project_id")), Some(&json!("p1")));
    }

    #[test]
    fn the_remote_event_allowlist_matches_the_frontend() {
        // F18: l'allowlist vive qui e in `REMOTE_EVENTS`. Se una delle due
        // cresce da sola, l'evento sparisce in silenzio dall'altra macchina.
        let frontend = include_str!("../../../src/lib/backend/projectScope.ts");
        let mut declared: Vec<&str> = frontend
            .lines()
            .filter_map(|line| line.trim().strip_prefix('\''))
            .filter_map(|rest| rest.split_once("': true").map(|(name, _)| name))
            .collect();
        let mut rust: Vec<&str> = HOST_EVENTS.to_vec();
        declared.sort_unstable();
        rust.sort_unstable();
        assert_eq!(declared, rust, "REMOTE_EVENTS e HOST_EVENTS devono coincidere");

        // Lo stesso per il sottoinsieme degli eventi che aprono un pannello:
        // `SURFACE_EVENTS` decide cosa riceve `link:surface-event`.
        let surfaces = include_str!("../../../src/lib/remote/surfaceEvents.ts");
        let declared_surface = surfaces
            .lines()
            .find(|line| line.trim_start().starts_with("export const SURFACE_EVENTS"))
            .expect("SURFACE_EVENTS non trovato in remote/surfaceEvents.ts");
        let mut frontend_surface: Vec<&str> = declared_surface.split('\'').skip(1).step_by(2).collect();
        let mut rust_surface: Vec<&str> = SURFACE_EVENTS.to_vec();
        frontend_surface.sort_unstable();
        rust_surface.sort_unstable();
        assert_eq!(frontend_surface, rust_surface, "SURFACE_EVENTS deve coincidere col frontend");
        for name in SURFACE_EVENTS {
            assert!(HOST_EVENTS.contains(&name), "{name} apre un pannello e deve attraversare il link");
        }
    }

    #[test]
    fn a_reduced_snapshot_carries_identity_and_projects_without_operational_state() {
        let full = json!({
            "version": 1,
            "platform": "macos",
            "projectRoot": "/Users/maurizio/dev",
            "projects": [
                { "id": "p1", "name": "OMP Studio", "canonicalProjectPath": "/Users/maurizio/dev/omp", "repo": "owner/omp", "lane": { "branch": "main" }, "autoDispatch": true },
                { "id": "p2", "name": "Sito", "canonicalProjectPath": null, "repo": null, "lane": {} }
            ],
            "lanes": [{ "projectId": "p1" }],
            "tasks": [{ "id": "t1" }],
            "sessions": [{ "projectId": "p1" }],
            "state": { "activeProjectId": "p1" }
        }).to_string();
        let reduced = reduced_snapshot("mac-id", "MacBook", &full).unwrap();
        let value: Value = serde_json::from_str(&reduced).unwrap();
        assert_eq!(value.get("reduced"), Some(&json!(true)));
        assert_eq!(value.get("machineId"), Some(&json!("mac-id")));
        assert_eq!(value.get("machineName"), Some(&json!("MacBook")));
        assert_eq!(value.get("studioVersion"), Some(&json!(VERSION)));
        assert_eq!(value.get("platform"), Some(&json!("macos")));
        assert_eq!(value.get("projectRoot"), Some(&json!("/Users/maurizio/dev")));
        let projects = value.get("projects").and_then(Value::as_array).unwrap();
        assert_eq!(projects.len(), 2);
        assert_eq!(projects[0].get("id"), Some(&json!("p1")));
        assert_eq!(projects[0].get("name"), Some(&json!("OMP Studio")));
        assert_eq!(projects[0].get("canonicalProjectPath"), Some(&json!("/Users/maurizio/dev/omp")));
        assert_eq!(projects[0].get("repo"), Some(&json!("owner/omp")));
        assert_eq!(projects[0].get("branch"), Some(&json!("main")));
        // Nessuno stato operativo nel ridotto: niente lanes/tasks/sessions/state.
        assert!(value.get("lanes").is_none());
        assert!(value.get("tasks").is_none());
        assert!(value.get("sessions").is_none());
        assert!(value.get("state").is_none());
    }
}
