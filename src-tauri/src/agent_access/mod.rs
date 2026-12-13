//! Accesso locale di agenti esterni a Studio (R-AGA-01…19, `docs/requisiti/accesso-agenti.md`).
//!
//! Un client MCP che gira sulla stessa macchina (per primo Hermes) parla con
//! Studio da un socket Unix nella cartella dati dell'app. Rust possiede
//! configurazione, identita' dei client, autenticazione, permessi e progetti
//! ammessi; la logica dei comandi resta nella WebView, che usa le stesse
//! azioni di coda, dispatcher, conferme e anteprime del resto dell'app.
//!
//! Perche' un canale a parte e non il bridge delle corsie o il relay: il
//! bridge emette token effimeri ai processi figli di Studio e il relay porta
//! i comandi del telefono; un client esterno ha bisogno di un'identita'
//! persistente e revocabile, con permessi suoi, e non deve ereditare ne' i
//! privilegi del telefono ne' quelli del collegamento fra computer.

// Senza socket Unix (Windows) il trasporto non esiste e la catena dei comandi
// resta senza chiamanti: il lint del codice morto bloccherebbe clippy con
// `-D warnings` nella build Windows, che qui e' voluta e dichiarata.
#![cfg_attr(not(unix), allow(dead_code))]

#[cfg(unix)]
mod server;
// Su Windows creare un client si rifiuta (`require_transport`): i test
// descrivono la funzione che esiste solo dove esiste il socket.
#[cfg(all(test, unix))]
mod tests;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// Versione del protocollo di linea fra adapter e Studio.
pub const PROTOCOL_VERSION: u32 = 1;
/// Evento verso la WebView con un comando autenticato e autorizzato.
pub const COMMAND_EVENT: &str = "agent-access://command";
/// Tetto della richiesta (prompt fino a 20 000 caratteri piu' margine).
pub const MAX_REQUEST_BYTES: usize = 256 * 1024;
/// Tetto della risposta: uno snapshot PNG e l'HTML statico ci stanno larghi.
pub const MAX_RESPONSE_BYTES: usize = 12 * 1024 * 1024;
const CONFIG_FILE: &str = "agent-access.json";
const SOCKET_FILE: &str = "studio.sock";
const CLIENTS_DIR: &str = "clients";
const MAX_CLIENTS: usize = 16;
const MAX_PROJECTS_PER_CLIENT: usize = 64;
/// Un id di progetto e' corto: oltre e' una richiesta sbagliata (RV11-24).
const MAX_PROJECT_ID_LEN: usize = 256;

/// Permesso di un client (R-AGA-04). `Manage` (aprire, riaprire, creare e
/// chiudere progetti) e' separato dall'ambito dei progetti: vedere tutti i
/// progetti non implica poterli gestire (R-AGA-21).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Read,
    Queue,
    Start,
    Present,
    Manage,
}

// L'aggiunta di permessi non invalida richieste gia' autorizzate con meno diritti.
fn retains_access(
    previous_scopes: &[Scope],
    previous_projects: &[String],
    previous_all: bool,
    current: &ClientRecord,
) -> bool {
    previous_scopes.iter().all(|scope| current.scopes.contains(scope))
        && (current.all_projects
            || (!previous_all && previous_projects.iter().all(|id| current.projects.contains(id))))
}

/// Identita' di un client registrata da Maurizio in Impostazioni.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClientRecord {
    pub id: String,
    pub name: String,
    /// Impronta SHA-256 (esadecimale) del token: il token non si conserva.
    pub token_hash: String,
    pub scopes: Vec<Scope>,
    /// Id dei progetti ammessi, cosi' come li usa Studio (R-AGA-05).
    pub projects: Vec<String>,
    /// «Tutti i progetti Studio, anche futuri» (R-AGA-20): alternativa
    /// esplicita all'elenco, che resta salvato per poterci tornare. Assente
    /// nei client creati prima: nessun client esistente si allarga da solo.
    #[serde(default)]
    pub all_projects: bool,
    pub created_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccessConfig {
    #[serde(default)]
    pub enabled: bool,
    /// Identita' stabile di questo host per i client (R-AGA-08).
    pub host_id: String,
    #[serde(default)]
    pub clients: Vec<ClientRecord>,
}

impl AccessConfig {
    fn fresh() -> Self {
        Self {
            enabled: false,
            host_id: uuid::Uuid::new_v4().to_string(),
            clients: Vec::new(),
        }
    }
}

/// Vista di un client per le Impostazioni: niente impronta, niente token.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientView {
    pub id: String,
    pub name: String,
    pub scopes: Vec<Scope>,
    pub projects: Vec<String>,
    pub all_projects: bool,
    pub created_at: u64,
    pub credential_path: String,
    pub last_used_at: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessStatus {
    /// `false` dove il trasporto locale non c'e' ancora (Windows, V1).
    pub supported: bool,
    pub enabled: bool,
    pub listening: bool,
    pub socket_path: String,
    pub host_id: String,
    pub last_error: Option<String>,
    pub clients: Vec<ClientView>,
}

/// Errore strutturato verso il client. `outcome` dice se Studio garantisce
/// che non e' successo niente (`none`) o se non lo sa (`unknown`, timeout).
#[derive(Clone, Debug, PartialEq)]
pub struct AccessError {
    pub code: &'static str,
    pub message: String,
    pub outcome: &'static str,
    /// Campi in piu' del contratto (`render`, `errors`, `preview`, `jobId`,
    /// `job`, ...) riportati dalla WebView: mai codice, messaggio o esito.
    pub details: serde_json::Map<String, Value>,
}

impl AccessError {
    fn none(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(code, message, "none")
    }

    fn new(code: &'static str, message: impl Into<String>, outcome: &'static str) -> Self {
        Self {
            code,
            message: message.into(),
            outcome,
            details: serde_json::Map::new(),
        }
    }

    fn to_json(&self) -> Value {
        let mut body = self.details.clone();
        body.insert("code".into(), json!(self.code));
        body.insert("message".into(), json!(self.message));
        body.insert("outcome".into(), json!(self.outcome));
        Value::Object(body)
    }
}

/// Operazioni accettate sul socket: solo queste, niente di generico (R-AGA-09).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Status,
    ListProjects,
    ListLanes,
    ListJobs,
    GetJob,
    Enqueue,
    Start,
    Abort,
    PresentPreview,
    PreviewSnapshot,
    SearchProjects,
    OpenProject,
    CreateProject,
    CloseProject,
}

/// Quanto conta il progetto per l'operazione.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ProjectRule {
    None,
    Optional,
    Required,
}

impl Op {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "status" => Self::Status,
            "list_projects" => Self::ListProjects,
            "list_lanes" => Self::ListLanes,
            "list_jobs" => Self::ListJobs,
            "get_job" => Self::GetJob,
            "enqueue" => Self::Enqueue,
            "start" => Self::Start,
            "abort" => Self::Abort,
            "present_preview" => Self::PresentPreview,
            "preview_snapshot" => Self::PreviewSnapshot,
            "search_projects" => Self::SearchProjects,
            "open_project" => Self::OpenProject,
            "create_project" => Self::CreateProject,
            "close_project" => Self::CloseProject,
            _ => return None,
        })
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::ListProjects => "list_projects",
            Self::ListLanes => "list_lanes",
            Self::ListJobs => "list_jobs",
            Self::GetJob => "get_job",
            Self::Enqueue => "enqueue",
            Self::Start => "start",
            Self::Abort => "abort",
            Self::PresentPreview => "present_preview",
            Self::PreviewSnapshot => "preview_snapshot",
            Self::SearchProjects => "search_projects",
            Self::OpenProject => "open_project",
            Self::CreateProject => "create_project",
            Self::CloseProject => "close_project",
        }
    }

    /// Permessi di cui basta averne uno. «Interrompi» vale per un lavoro in
    /// coda (`queue`) o partito (`start`): quale serve lo decide la WebView,
    /// che conosce lo stato del lavoro.
    fn scopes(self) -> &'static [Scope] {
        match self {
            Self::Status => &[],
            Self::ListProjects
            | Self::ListLanes
            | Self::ListJobs
            | Self::GetJob
            | Self::PreviewSnapshot
            | Self::SearchProjects => &[Scope::Read],
            Self::Enqueue => &[Scope::Queue],
            Self::Start => &[Scope::Start],
            Self::Abort => &[Scope::Queue, Scope::Start],
            Self::PresentPreview => &[Scope::Present],
            Self::OpenProject | Self::CreateProject | Self::CloseProject => &[Scope::Manage],
        }
    }

    fn project_rule(self) -> ProjectRule {
        match self {
            Self::Status | Self::ListProjects | Self::SearchProjects | Self::CreateProject => {
                ProjectRule::None
            }
            // Si apre per id di un progetto noto o per cartella della radice.
            Self::ListJobs | Self::OpenProject => ProjectRule::Optional,
            _ => ProjectRule::Required,
        }
    }

    /// Operazioni senza effetti: scadute, l'esito e' certamente «nessuno»
    /// e si possono ripetere (RV11-25).
    fn read_only(self) -> bool {
        matches!(
            self,
            Self::Status
                | Self::ListProjects
                | Self::ListLanes
                | Self::ListJobs
                | Self::GetJob
                | Self::PreviewSnapshot
                | Self::SearchProjects
        )
    }

    /// Attesa massima della risposta della WebView. L'avvio crea un worktree
    /// e apre la sessione; lo snapshot aspetta il render host, che serve una
    /// richiesta alla volta.
    pub fn timeout(self) -> Duration {
        Duration::from_secs(match self {
            Self::Status | Self::ListProjects | Self::ListLanes | Self::ListJobs => 10,
            Self::GetJob | Self::SearchProjects => 15,
            Self::Enqueue | Self::Abort | Self::OpenProject | Self::CloseProject => 30,
            Self::PresentPreview => 20,
            Self::PreviewSnapshot => 45,
            // `git init` nella radice dei progetti.
            Self::CreateProject => 60,
            Self::Start => 90,
        })
    }
}

/// Client autenticato, come lo vede la WebView.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Principal {
    pub id: String,
    pub name: String,
    pub scopes: Vec<Scope>,
    pub projects: Vec<String>,
    /// Ambito «tutti i progetti»: l'elenco non limita, il confinamento resta.
    pub all_projects: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandEvent {
    pub command_id: String,
    pub op: &'static str,
    pub args: Value,
    pub client: Principal,
    pub host_id: String,
}

/// Destinatario dei comandi: la finestra principale in produzione, un
/// finto frontend nei test.
pub trait Frontend: Send + Sync {
    fn emit_command(&self, event: &CommandEvent) -> Result<(), String>;
}

struct TauriFrontend(AppHandle);

impl Frontend for TauriFrontend {
    fn emit_command(&self, event: &CommandEvent) -> Result<(), String> {
        self.0
            .emit_to("main", COMMAND_EVENT, event)
            .map_err(|error| error.to_string())
    }
}

type PendingResult = Result<Value, Value>;

pub struct AgentAccess {
    dir: PathBuf,
    config: Mutex<AccessConfig>,
    frontend: Box<dyn Frontend>,
    frontend_ready: AtomicBool,
    /// Comandi consegnati alla WebView in attesa di risposta, con il client
    /// che li ha chiesti: una revoca chiude solo i suoi (RV11-19).
    pending: Mutex<HashMap<String, (String, oneshot::Sender<PendingResult>)>>,
    last_used: Mutex<HashMap<String, u64>>,
    last_error: Mutex<Option<String>>,
    #[cfg(unix)]
    server: Mutex<Option<server::ServerHandle>>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

/// Token a 256 bit: tre UUID v4 (366 bit casuali dal generatore del sistema,
/// via `getrandom`) compressi con SHA-256, cosi' lunghezza e formato restano
/// quelli dei token gia' emessi (RV11-26).
fn generate_token() -> String {
    let mut seed = Vec::with_capacity(48);
    for _ in 0..3 {
        seed.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    }
    hex(&Sha256::digest(&seed))
}

pub fn token_hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Permessi privati: un errore qui va riportato, non ignorato, perche'
/// socket, cartella e credenziali contano su questi bit (rilievo 16).
#[cfg(unix)]
fn restrict(path: &Path, mode: u32) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
        .map_err(|error| format!("{}: {error}", path.display()))
}

#[cfg(not(unix))]
fn restrict(_path: &Path, _mode: u32) -> Result<(), String> {
    Ok(())
}

fn ensure_private_dir(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|error| format!("{}: {error}", path.display()))?;
    restrict(path, 0o700)
}

/// Il socket locale esiste solo su unix: senza trasporto un token non
/// servirebbe a nessuno, e `restrict` non puo' dare al file credenziale i
/// permessi 0600 che lo proteggono. Creare o modificare un client si rifiuta
/// con lo stesso messaggio del server, invece di lasciare credenziali
/// inutilizzabili sul disco.
#[cfg(unix)]
fn require_transport() -> Result<(), String> {
	Ok(())
}

#[cfg(not(unix))]
fn require_transport() -> Result<(), String> {
	Err(crate::tr!(
		"L'accesso agenti locale non e' ancora disponibile su questo sistema".to_string(),
		"Local agent access is not available on this platform yet".to_string()
	))
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    crate::fs_atomic::atomic_write(path, bytes)?;
    restrict(path, 0o600)
}

fn validate_client_input(
    name: &str,
    scopes: &[Scope],
    projects: &[String],
) -> Result<(String, Vec<Scope>, Vec<String>), String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
        return Err(crate::tr!(
            "Nome del client non valido (1-64 caratteri)".to_string(),
            "Invalid client name (1-64 characters)".to_string()
        ));
    }
    let mut unique_scopes: Vec<Scope> = Vec::new();
    for scope in scopes {
        if !unique_scopes.contains(scope) {
            unique_scopes.push(*scope);
        }
    }
    if projects.len() > MAX_PROJECTS_PER_CLIENT {
        return Err(crate::tr!(
            "Troppi progetti per un client".to_string(),
            "Too many projects for one client".to_string()
        ));
    }
    let mut unique_projects: Vec<String> = Vec::new();
    for project in projects {
        let project = project.trim();
        if project.is_empty() || project.len() > 4096 {
            return Err(crate::tr!(
                "Progetto non valido".to_string(),
                "Invalid project".to_string()
            ));
        }
        if !unique_projects.iter().any(|known| known == project) {
            unique_projects.push(project.to_string());
        }
    }
    Ok((name.to_string(), unique_scopes, unique_projects))
}

impl AgentAccess {
    pub fn new(dir: PathBuf, frontend: Box<dyn Frontend>) -> Self {
        let config = Self::load_config(&dir);
        Self {
            dir,
            config: Mutex::new(config),
            frontend,
            frontend_ready: AtomicBool::new(false),
            pending: Mutex::new(HashMap::new()),
            last_used: Mutex::new(HashMap::new()),
            last_error: Mutex::new(None),
            #[cfg(unix)]
            server: Mutex::new(None),
        }
    }

    /// Un file illeggibile non accende niente: si riparte spenti, con un
    /// nuovo host id, e il file rotto resta da parte per diagnosi.
    fn load_config(dir: &Path) -> AccessConfig {
        let path = dir.join(CONFIG_FILE);
        match fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice::<AccessConfig>(&bytes) {
                Ok(config) if !config.host_id.trim().is_empty() => config,
                _ => {
                    let _ = fs::rename(&path, dir.join(format!("{CONFIG_FILE}.invalid")));
                    crate::studio_log::warn(
                        "agent-access",
                        "Configurazione illeggibile: accesso spento",
                    );
                    AccessConfig::fresh()
                }
            },
            Err(_) => AccessConfig::fresh(),
        }
    }

    fn save_config(&self, config: &AccessConfig) -> Result<(), String> {
        ensure_private_dir(&self.dir)?;
        let bytes = serde_json::to_vec_pretty(config).map_err(|error| error.to_string())?;
        write_private(&self.dir.join(CONFIG_FILE), &bytes)
    }

    pub fn socket_path(&self) -> PathBuf {
        self.dir.join(SOCKET_FILE)
    }

    fn credential_path(&self, client_id: &str) -> PathBuf {
        self.dir.join(CLIENTS_DIR).join(format!("{client_id}.json"))
    }

    pub fn host_id(&self) -> String {
        self.config.lock().host_id.clone()
    }

    pub fn status(&self) -> AccessStatus {
        let config = self.config.lock().clone();
        let last_used = self.last_used.lock().clone();
        AccessStatus {
            supported: cfg!(unix),
            enabled: config.enabled,
            listening: self.is_listening(),
            socket_path: self.socket_path().display().to_string(),
            host_id: config.host_id.clone(),
            last_error: self.last_error.lock().clone(),
            clients: config
                .clients
                .iter()
                .map(|client| ClientView {
                    id: client.id.clone(),
                    name: client.name.clone(),
                    scopes: client.scopes.clone(),
                    projects: client.projects.clone(),
                    all_projects: client.all_projects,
                    created_at: client.created_at,
                    credential_path: self.credential_path(&client.id).display().to_string(),
                    last_used_at: last_used.get(&client.id).copied(),
                })
                .collect(),
        }
    }

    #[cfg(unix)]
    fn is_listening(&self) -> bool {
        self.server.lock().is_some()
    }

    #[cfg(not(unix))]
    fn is_listening(&self) -> bool {
        false
    }

    pub fn set_frontend_ready(&self, ready: bool) {
        // Stesso lock di `dispatch`: un comando o vede la finestra non pronta,
        // o e' gia' fra i pendenti quando la ricarica li chiude (rilievo 18).
        let mut pending = self.pending.lock();
        self.frontend_ready.store(ready, Ordering::SeqCst);
        if !ready {
            // Una WebView che si ricarica non rispondera' piu' ai comandi
            // partiti prima: si chiudono subito invece di aspettare il timeout.
            for (_, (_, sender)) in pending.drain() {
                let _ = sender.send(Err(json!({
                    "code": "not_ready",
                    "message": "Studio window reloaded before answering; outcome unknown, read the job state again",
                    "outcome": "unknown"
                })));
            }
        }
    }

    /// Crea un client e scrive il file credenziale (0600) che l'adapter
    /// legge. Il token non torna mai alla WebView (R-AGA-03).
    pub fn create_client(
        &self,
        name: &str,
        scopes: &[Scope],
        projects: &[String],
        all_projects: bool,
    ) -> Result<ClientView, String> {
        require_transport()?;
        let (name, scopes, projects) = validate_client_input(name, scopes, projects)?;
        let mut config = self.config.lock();
        if config.clients.len() >= MAX_CLIENTS {
            return Err(crate::tr!(
                "Raggiunto il numero massimo di client".to_string(),
                "Maximum number of clients reached".to_string()
            ));
        }
        let id = format!("c-{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
        let token = generate_token();
        let record = ClientRecord {
            id: id.clone(),
            name: name.clone(),
            token_hash: token_hash(&token),
            scopes: scopes.clone(),
            projects: projects.clone(),
            all_projects,
            created_at: now_ms(),
        };
        ensure_private_dir(&self.dir)?;
        ensure_private_dir(&self.dir.join(CLIENTS_DIR))?;
        let credential = json!({
            "version": PROTOCOL_VERSION,
            "hostId": config.host_id,
            "socket": self.socket_path().display().to_string(),
            "clientId": id,
            "clientName": name,
            "token": token,
        });
        let credential_path = self.credential_path(&id);
        let bytes = serde_json::to_vec_pretty(&credential).map_err(|error| error.to_string())?;
        write_private(&credential_path, &bytes)?;
        let mut next = config.clone();
        next.clients.push(record.clone());
        if let Err(error) = self.save_config(&next) {
            let _ = fs::remove_file(&credential_path);
            return Err(error);
        }
        *config = next;
        crate::studio_log::info(
            "agent-access",
            format!("client creato: {} ({})", record.name, record.id),
        );
        Ok(ClientView {
            id: record.id,
            name: record.name,
            scopes: record.scopes,
            projects: record.projects,
            all_projects: record.all_projects,
            created_at: record.created_at,
            credential_path: credential_path.display().to_string(),
            last_used_at: None,
        })
    }

    pub fn update_client(
        &self,
        id: &str,
        scopes: &[Scope],
        projects: &[String],
        all_projects: bool,
    ) -> Result<(), String> {
        require_transport()?;
        let mut config = self.config.lock();
        let Some(index) = config.clients.iter().position(|client| client.id == id) else {
            return Err(crate::tr!(
                "Client non trovato".to_string(),
                "Client not found".to_string()
            ));
        };
        let (_, scopes, projects) =
            validate_client_input(&config.clients[index].name.clone(), scopes, projects)?;
        let widened = all_projects && !config.clients[index].all_projects;
        let mut next = config.clone();
        // Stessa identita' e stesso token: cambia solo cosa il client puo' fare.
        next.clients[index].scopes = scopes;
        next.clients[index].projects = projects;
        next.clients[index].all_projects = all_projects;
        self.save_config(&next)?;
        let name = next.clients[index].name.clone();
        let previous = &config.clients[index];
        let reduced = !retains_access(
            &previous.scopes,
            &previous.projects,
            previous.all_projects,
            &next.clients[index],
        );
        *config = next;
        if reduced {
            self.cancel_pending(Some(id));
        }
        drop(config);
        if widened {
            crate::studio_log::info(
                "agent-access",
                format!("client {name} ({id}): ambito esteso a tutti i progetti"),
            );
        }
        Ok(())
    }

    /// Revoca: via l'impronta e il file credenziale. Le richieste successive
    /// con quel token rispondono `unauthenticated` (R-AGA-03, R-AGA-07).
    pub fn revoke_client(&self, id: &str) -> Result<(), String> {
        let mut config = self.config.lock();
        let Some(index) = config.clients.iter().position(|client| client.id == id) else {
            return Err(crate::tr!(
                "Client non trovato".to_string(),
                "Client not found".to_string()
            ));
        };
        let mut next = config.clone();
        let removed = next.clients.remove(index);
        self.save_config(&next)?;
        *config = next;
        drop(config);
        let _ = fs::remove_file(self.credential_path(&removed.id));
        self.last_used.lock().remove(&removed.id);
        // Un comando gia' consegnato alla WebView non arriva al passo
        // irreversibile dopo la revoca (RV11-19).
        self.cancel_pending(Some(&removed.id));
        crate::studio_log::info(
            "agent-access",
            format!("client revocato: {} ({})", removed.name, removed.id),
        );
        Ok(())
    }

    pub fn set_enabled_flag(&self, enabled: bool) -> Result<(), String> {
        let mut config = self.config.lock();
        if config.enabled == enabled {
            return Ok(());
        }
        let mut next = config.clone();
        next.enabled = enabled;
        self.save_config(&next)?;
        *config = next;
        drop(config);
        if !enabled {
            self.cancel_pending(None);
        }
        Ok(())
    }

    /// Chiude i comandi in attesa (tutti, o quelli di un client): la WebView,
    /// che chiede `command_alive` prima di ogni passo irreversibile, si ferma;
    /// il client riceve un esito sconosciuto e rilegge lo stato (RV11-19).
    fn cancel_pending(&self, client: Option<&str>) {
        let mut pending = self.pending.lock();
        let cancelled: Vec<String> = pending
            .iter()
            .filter(|(_, (owner, _))| client.is_none_or(|client| owner == client))
            .map(|(id, _)| id.clone())
            .collect();
        for id in cancelled {
            if let Some((_, sender)) = pending.remove(&id) {
                let _ = sender.send(Err(json!({
                    "code": "studio_unavailable",
                    "message": "Agent access was disabled, revoked or restricted while the request was in flight; read the job state again",
                    "outcome": "unknown"
                })));
            }
        }
    }

    /// Il comando e' ancora atteso: accesso acceso e nessuna revoca nel
    /// frattempo. La WebView lo chiede prima di avviare, accodare o
    /// aprire/chiudere (RV11-19).
    pub fn command_alive(&self, command_id: &str) -> bool {
        self.config.lock().enabled && self.pending.lock().contains_key(command_id)
    }

    fn authenticate(&self, client_id: &str, token: &str) -> Option<Principal> {
        let config = self.config.lock();
        let incoming = token_hash(token);
        // Si confrontano tutte le impronte, sempre: il tempo non dice quale
        // client esiste.
        let mut found: Option<&ClientRecord> = None;
        for client in &config.clients {
            let same_hash = constant_time_eq(client.token_hash.as_bytes(), incoming.as_bytes());
            if same_hash && client.id == client_id {
                found = Some(client);
            }
        }
        found.map(|client| Principal {
            id: client.id.clone(),
            name: client.name.clone(),
            scopes: client.scopes.clone(),
            projects: client.projects.clone(),
            all_projects: client.all_projects,
        })
    }

    /// Una riga di richiesta: autentica, autorizza e consegna alla WebView.
    /// Ogni rifiuto avviene prima di qualsiasi effetto (R-AGA-07).
    pub async fn handle_line(&self, line: &[u8]) -> Value {
        let parsed: Result<Value, _> = serde_json::from_slice(line);
        let request = match parsed {
            Ok(Value::Object(map)) => map,
            _ => {
                return self.reply(
                    None,
                    Err(AccessError::none(
                        "invalid_request",
                        "Request must be a JSON object",
                    )),
                )
            }
        };
        let request_id = request
            .get("id")
            .and_then(Value::as_str)
            .map(str::to_string);
        let result = self.handle_request(&request).await;
        self.reply(request_id, result)
    }

    fn reply(&self, request_id: Option<String>, result: Result<Value, AccessError>) -> Value {
        let host_id = self.host_id();
        match result {
            Ok(data) => {
                json!({ "v": PROTOCOL_VERSION, "id": request_id, "ok": true, "hostId": host_id, "data": data })
            }
            Err(error) => {
                json!({ "v": PROTOCOL_VERSION, "id": request_id, "ok": false, "hostId": host_id, "error": error.to_json() })
            }
        }
    }

    async fn handle_request(
        &self,
        request: &serde_json::Map<String, Value>,
    ) -> Result<Value, AccessError> {
        let text = |key: &str| {
            request
                .get(key)
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string()
        };
        let client_id = text("clientId");
        let token = text("token");
        if client_id.is_empty() || token.is_empty() {
            return Err(AccessError::none("unauthenticated", "Missing credential"));
        }
        if !self.config.lock().enabled {
            // Il socket si chiude allo spegnimento; una connessione arrivata
            // nell'istante in mezzo non deve comunque passare.
            return Err(AccessError::none(
                "studio_unavailable",
                "Agent access is disabled in Studio",
            ));
        }
        let Some(principal) = self.authenticate(&client_id, &token) else {
            return Err(AccessError::none(
                "unauthenticated",
                "Credential unknown or revoked",
            ));
        };
        self.last_used.lock().insert(principal.id.clone(), now_ms());

        let op_name = text("op");
        let Some(op) = Op::parse(&op_name) else {
            return Err(AccessError::none(
                "unsupported",
                format!("Unknown operation '{op_name}'"),
            ));
        };
        let args = request.get("args").cloned().unwrap_or_else(|| json!({}));
        if !args.is_object() {
            return Err(AccessError::none(
                "invalid_request",
                "args must be an object",
            ));
        }
        let host_id = self.host_id();
        if let Some(asked) = args.get("hostId").and_then(Value::as_str) {
            if !asked.trim().is_empty() && asked.trim() != host_id {
                return Err(AccessError::none(
                    "wrong_host",
                    "This Studio is a different host; V1 never forwards work to another machine",
                ));
            }
        }
        let allowed = op.scopes();
        if !allowed.is_empty() && !allowed.iter().any(|scope| principal.scopes.contains(scope)) {
            self.audit(&principal, op, None, "forbidden");
            return Err(AccessError::none(
                "forbidden",
                format!("Client lacks the permission for '{}'", op.name()),
            ));
        }
        let project_owned = args
            .get("projectId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(str::to_string);
        // Il progetto finisce nel log di audit: niente caratteri di controllo
        // (righe finte, sequenze ANSI) e lunghezza da id (RV11-24).
        if project_owned
            .as_deref()
            .is_some_and(|id| id.len() > MAX_PROJECT_ID_LEN || id.chars().any(char::is_control))
        {
            return Err(AccessError::none("invalid_request", "Invalid projectId"));
        }
        let project = project_owned.as_deref();
        match (op.project_rule(), project) {
            (ProjectRule::Required, None) => {
                return Err(AccessError::none(
                    "invalid_request",
                    "projectId is required",
                ));
            }
            (ProjectRule::Required | ProjectRule::Optional, Some(project_id))
                if !principal.all_projects
                    && !principal
                        .projects
                        .iter()
                        .any(|allowed| allowed == project_id) =>
            {
                self.audit(&principal, op, Some(project_id), "project_not_allowed");
                return Err(AccessError::none(
                    "project_not_allowed",
                    "Project not enabled for this client in Studio",
                ));
            }
            _ => {}
        }
        // Un progetto nuovo non puo' stare in un elenco scelto prima: crearne
        // uno vale solo per l'ambito «tutti i progetti» (R-AGA-20).
        if op == Op::CreateProject && !principal.all_projects {
            self.audit(&principal, op, None, "project_not_allowed");
            return Err(AccessError::none(
                "project_not_allowed",
                "Creating projects needs the 'all Studio projects' scope for this client",
            ));
        }

        if op == Op::Status {
            return Ok(json!({
                "protocol": PROTOCOL_VERSION,
                "hostId": host_id,
                "platform": std::env::consts::OS,
                "frontendReady": self.frontend_ready.load(Ordering::SeqCst),
                "client": principal,
            }));
        }
        let result = self.dispatch(op, args, &principal, host_id).await;
        let outcome = match &result {
            Ok(_) => "ok".to_string(),
            Err(error) => error.code.to_string(),
        };
        self.audit(&principal, op, project, &outcome);
        result
    }

    fn audit(&self, principal: &Principal, op: Op, project: Option<&str>, outcome: &str) {
        // Mai prompt o token: solo chi, cosa, dove, esito (R-AGA-06).
        if matches!(
            op,
            Op::Status
                | Op::ListProjects
                | Op::ListLanes
                | Op::ListJobs
                | Op::GetJob
                | Op::SearchProjects
        ) && outcome == "ok"
        {
            return;
        }
        crate::studio_log::info(
            "agent-access",
            format!(
                "{} ({}) {} progetto={} esito={}",
                principal.name,
                principal.id,
                op.name(),
                project.unwrap_or("-"),
                outcome
            ),
        );
    }

    async fn dispatch(
        &self,
        op: Op,
        args: Value,
        principal: &Principal,
        host_id: String,
    ) -> Result<Value, AccessError> {
        let command_id = uuid::Uuid::new_v4().to_string();
        let (sender, receiver) = oneshot::channel();
        {
            // Ordine config -> pending come in update_client. Una restrizione fra
            // autenticazione e consegna non deve sfuggire a cancel_pending.
            let config = self.config.lock();
            if !config.enabled || !config.clients.iter().any(|client| {
                client.id == principal.id
                    && retains_access(&principal.scopes, &principal.projects, principal.all_projects, client)
            }) {
                return Err(AccessError::none(
                    "studio_unavailable",
                    "Agent access changed before dispatch; check permissions and retry",
                ));
            }
            let mut pending = self.pending.lock();
            if !self.frontend_ready.load(Ordering::SeqCst) {
                return Err(AccessError::none(
                    "not_ready",
                    "Studio window is not ready yet; retry shortly",
                ));
            }
            pending.insert(command_id.clone(), (principal.id.clone(), sender));
        }
        let event = CommandEvent {
            command_id: command_id.clone(),
            op: op.name(),
            args,
            client: principal.clone(),
            host_id,
        };
        if let Err(error) = self.frontend.emit_command(&event) {
            self.pending.lock().remove(&command_id);
            return Err(AccessError::none(
                "not_ready",
                format!("Studio window unavailable: {error}"),
            ));
        }
        match tokio::time::timeout(op.timeout(), receiver).await {
            Ok(Ok(Ok(data))) => Ok(data),
            Ok(Ok(Err(error))) => Err(frontend_error(error)),
            Ok(Err(_)) => Err(AccessError::new(
                "internal",
                "Studio dropped the request",
                "unknown",
            )),
            Err(_) => {
                self.pending.lock().remove(&command_id);
                // Una lettura scaduta non ha effetti: si puo' ripetere. Per
                // le altre l'esito e' sconosciuto (RV11-25).
                let outcome = if op.read_only() { "none" } else { "unknown" };
                let advice = if op.read_only() {
                    "retry"
                } else {
                    "read the state again (get_job/list_jobs) instead of retrying blindly"
                };
                Err(AccessError::new(
                    "timeout",
                    format!("Studio did not answer '{}' in time; {advice}", op.name()),
                    outcome,
                ))
            }
        }
    }

    /// Risposta della WebView a un comando ancora in attesa.
    pub fn complete(
        &self,
        command_id: &str,
        ok: bool,
        error: Option<Value>,
        data: Option<Value>,
    ) -> Result<(), String> {
        let (_, sender) = self
            .pending
            .lock()
            .remove(command_id)
            .ok_or_else(|| "Agent access command is no longer pending".to_string())?;
        let result = if ok {
            Ok(data.unwrap_or(Value::Null))
        } else {
            Err(error.unwrap_or_else(|| json!({ "code": "failed", "message": "Command failed" })))
        };
        let _ = sender.send(result);
        Ok(())
    }
}

/// Errore riportato dalla WebView: codice dalla lista nota, messaggio, esito
/// e i campi in piu' del contratto (stato del render, lavoro, domande).
fn frontend_error(error: Value) -> AccessError {
    const KNOWN: &[&str] = &[
        "not_found",
        "rejected",
        "failed",
        "unsupported",
        "forbidden",
        "project_not_allowed",
        "invalid_request",
        "not_ready",
        "studio_unavailable",
        "render_failed",
        "conflict",
    ];
    let code_text = error
        .get("code")
        .and_then(Value::as_str)
        .unwrap_or("failed");
    let code = KNOWN
        .iter()
        .copied()
        .find(|known| *known == code_text)
        .unwrap_or("failed");
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("Command failed")
        .to_string();
    let outcome = match error.get("outcome").and_then(Value::as_str) {
        Some("unknown") => "unknown",
        _ => "none",
    };
    let mut failure = AccessError::new(code, message, outcome);
    if let Value::Object(fields) = error {
        failure.details = fields
            .into_iter()
            .filter(|(key, _)| !matches!(key.as_str(), "code" | "message" | "outcome"))
            .collect();
    }
    failure
}

/// Stato gestito da Tauri.
pub struct AgentAccessState(pub Arc<AgentAccess>);

/// Avvio: legge la configurazione e, se l'accesso era acceso, riapre il socket.
pub fn init(app: &AppHandle) {
    let dir = match app.path().app_local_data_dir() {
        Ok(dir) => dir.join("agent-access"),
        Err(error) => {
            crate::studio_log::warn(
                "agent-access",
                format!("Cartella dati non disponibile: {error}"),
            );
            return;
        }
    };
    let access = Arc::new(AgentAccess::new(dir, Box::new(TauriFrontend(app.clone()))));
    app.manage(AgentAccessState(access.clone()));
    if access.config.lock().enabled {
        if let Err(error) = start_server(&access) {
            *access.last_error.lock() = Some(error.clone());
            crate::studio_log::warn("agent-access", format!("Socket non aperto: {error}"));
        }
    }
}

#[cfg(unix)]
fn start_server(access: &Arc<AgentAccess>) -> Result<(), String> {
    let mut slot = access.server.lock();
    if slot.is_some() {
        return Ok(());
    }
    ensure_private_dir(&access.dir)?;
    let handle = server::start(access.clone(), access.socket_path())?;
    *slot = Some(handle);
    *access.last_error.lock() = None;
    Ok(())
}

#[cfg(not(unix))]
fn start_server(_access: &Arc<AgentAccess>) -> Result<(), String> {
    Err(crate::tr!(
        "L'accesso agenti locale non e' ancora disponibile su questo sistema".to_string(),
        "Local agent access is not available on this platform yet".to_string()
    ))
}

#[cfg(unix)]
fn stop_server(access: &AgentAccess) {
    if let Some(handle) = access.server.lock().take() {
        handle.stop();
    }
}

#[cfg(not(unix))]
fn stop_server(_access: &AgentAccess) {}

/// Uscita di Studio: il socket sparisce come allo spegnimento, ma la
/// preferenza resta accesa e alla prossima apertura si riapre (rilievo 17).
pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<AgentAccessState>() {
        stop_server(&state.0);
    }
}

fn state<'a>(app: &'a AppHandle) -> Result<tauri::State<'a, AgentAccessState>, String> {
    app.try_state::<AgentAccessState>()
        .ok_or_else(|| "Agent access not initialised".to_string())
}

/// I comandi di Impostazioni valgono solo dalla finestra principale: la
/// capability `studio-app` copre anche il Companion (RV11-23).
fn main_window_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Only the main window manages agent access".into());
    }
    Ok(())
}

#[tauri::command]
pub fn agent_access_status(app: AppHandle, webview: tauri::Webview) -> Result<AccessStatus, String> {
    main_window_only(&webview)?;
    Ok(state(&app)?.0.status())
}

#[tauri::command]
pub fn agent_access_set_enabled(
    app: AppHandle,
    webview: tauri::Webview,
    enabled: bool,
) -> Result<AccessStatus, String> {
    main_window_only(&webview)?;
    let access = state(&app)?.0.clone();
    if enabled {
        start_server(&access)?;
        if let Err(error) = access.set_enabled_flag(true) {
            stop_server(&access);
            return Err(error);
        }
    } else {
        access.set_enabled_flag(false)?;
        stop_server(&access);
    }
    crate::studio_log::info(
        "agent-access",
        if enabled {
            "accesso acceso"
        } else {
            "accesso spento"
        },
    );
    Ok(access.status())
}

#[tauri::command]
pub fn agent_access_create_client(
    app: AppHandle,
    webview: tauri::Webview,
    name: String,
    scopes: Vec<Scope>,
    projects: Vec<String>,
    all_projects: bool,
) -> Result<ClientView, String> {
    main_window_only(&webview)?;
    state(&app)?
        .0
        .create_client(&name, &scopes, &projects, all_projects)
}

#[tauri::command]
pub fn agent_access_update_client(
    app: AppHandle,
    webview: tauri::Webview,
    id: String,
    scopes: Vec<Scope>,
    projects: Vec<String>,
    all_projects: bool,
) -> Result<AccessStatus, String> {
    main_window_only(&webview)?;
    let access = state(&app)?.0.clone();
    access.update_client(&id, &scopes, &projects, all_projects)?;
    Ok(access.status())
}

#[tauri::command]
pub fn agent_access_revoke_client(
    app: AppHandle,
    webview: tauri::Webview,
    id: String,
) -> Result<AccessStatus, String> {
    main_window_only(&webview)?;
    let access = state(&app)?.0.clone();
    access.revoke_client(&id)?;
    Ok(access.status())
}

/// Il comando consegnato e' ancora valido? La WebView lo chiede subito prima
/// del passo irreversibile (RV11-19).
#[tauri::command]
pub fn agent_access_command_alive(
    app: AppHandle,
    webview: tauri::Webview,
    command_id: String,
) -> Result<bool, String> {
    main_window_only(&webview)?;
    Ok(state(&app)?.0.command_alive(&command_id))
}

/// La finestra principale ha registrato il listener dei comandi.
#[tauri::command]
pub fn agent_access_frontend_ready(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Only the main window serves agent access".into());
    }
    state(&app)?.0.set_frontend_ready(true);
    Ok(())
}

#[tauri::command]
pub fn agent_access_command_result(
    app: AppHandle,
    webview: tauri::Webview,
    command_id: String,
    ok: bool,
    error: Option<Value>,
    data: Option<Value>,
) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Only the main window may answer agent access commands".into());
    }
    state(&app)?.0.complete(&command_id, ok, error, data)
}

/// La finestra principale si ricarica: fino al nuovo `frontend_ready` i
/// comandi rispondono `not_ready` invece di restare appesi.
pub fn detach_window(app: &AppHandle, label: &str) {
    if label != "main" {
        return;
    }
    if let Some(state) = app.try_state::<AgentAccessState>() {
        state.0.set_frontend_ready(false);
    }
}
