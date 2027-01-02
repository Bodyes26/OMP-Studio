//! Server HTTP bridge loopback per la gestione delle corsie da parte degli agenti.
//!
//! Espone un router minimale su `127.0.0.1:<port>` riservato ai processi figli
//! (estensione `studio-lanes.ts`, tool `corsia_*`):
//! `POST /v1/corsie/{avvia,stato,risultato,integra,chiudi,scarta,consegna,fatto,proponi,revisione}`.
//! `POST /v1/lane/integrate` resta come alias retrocompatibile di `integra`.
//! L'autenticazione avviene tramite token per-sessione confrontato in tempo
//! costante; il proprietario del token decide i permessi: un agente dentro una
//! corsia puo' solo dire `fatto` e leggere lo `stato`, mai aprire o chiudere
//! corsie (una corsia non genera corsie).

use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, OnceLock};
use std::time::{Duration, SystemTime};

use parking_lot::Mutex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

/// Informazioni sul proprietario di un token emesso (sessione agente o PTY).
#[derive(Clone, Debug)]
pub struct BridgeOwner {
    pub owner_kind: String, // "agent" | "terminal"
    pub owner_id: u64,
    pub project_id: Option<String>,
    pub lane_id: Option<String>,
    pub cwd: String,
}

/// Verbo richiesto al bridge. Studio fa il "come": l'agente nomina solo cosa vuole.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CorsiaRoute {
    Avvia,
    Stato,
    Risultato,
    Integra,
    Chiudi,
    Scarta,
    Consegna,
    Fatto,
    Proponi,
    Revisione,
}

impl CorsiaRoute {
    pub const ALL: [CorsiaRoute; 10] = [
        CorsiaRoute::Avvia,
        CorsiaRoute::Stato,
        CorsiaRoute::Risultato,
        CorsiaRoute::Integra,
        CorsiaRoute::Chiudi,
        CorsiaRoute::Scarta,
        CorsiaRoute::Consegna,
        CorsiaRoute::Fatto,
        CorsiaRoute::Proponi,
        CorsiaRoute::Revisione,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            CorsiaRoute::Avvia => "avvia",
            CorsiaRoute::Stato => "stato",
            CorsiaRoute::Risultato => "risultato",
            CorsiaRoute::Integra => "integra",
            CorsiaRoute::Chiudi => "chiudi",
            CorsiaRoute::Scarta => "scarta",
            CorsiaRoute::Consegna => "consegna",
            CorsiaRoute::Fatto => "fatto",
            CorsiaRoute::Proponi => "proponi",
            CorsiaRoute::Revisione => "revisione",
        }
    }

    /// Percorso HTTP -> verbo. Il secondo valore segnala l'alias storico
    /// `/v1/lane/integrate`, il cui corpo usa ancora `laneId`/`message`.
    pub fn from_path(path: &str) -> Option<(CorsiaRoute, bool)> {
        let path = path.split('?').next().unwrap_or_default();
        let path = path.trim_end_matches('/');
        if path == "/v1/lane/integrate" {
            return Some((CorsiaRoute::Integra, true));
        }
        let verb = path.strip_prefix("/v1/corsie/")?;
        CorsiaRoute::ALL
            .into_iter()
            .find(|route| route.as_str() == verb)
            .map(|route| (route, false))
    }

    /// Dentro una corsia l'agente segnala la fine del lavoro e legge lo stato:
    /// creare, integrare o scartare corsie resta alla Principale.
    pub fn allowed_inside_lane(self) -> bool {
        matches!(self, CorsiaRoute::Stato | CorsiaRoute::Fatto)
    }

    /// Campo testuale obbligatorio del corpo, se il verbo ne ha uno.
    /// `integra` accetta la corsia implicita (una sola aperta): la sceglie Studio.
    pub fn required_field(self) -> Option<&'static str> {
        match self {
            CorsiaRoute::Avvia => Some("obiettivo"),
            CorsiaRoute::Stato => None,
            CorsiaRoute::Risultato | CorsiaRoute::Chiudi | CorsiaRoute::Scarta => Some("corsia"),
            CorsiaRoute::Integra => Some("messaggio"),
            CorsiaRoute::Consegna => Some("prototipo"),
            CorsiaRoute::Fatto => Some("riassunto"),
            CorsiaRoute::Proponi => Some("motivo"),
            CorsiaRoute::Revisione => Some("prototipo"),
        }
    }

    /// Attesa massima della risposta del frontend. `proponi` aspetta un clic
    /// dell'utente, che puo' essere lontano dalla tastiera: tre minuti
    /// farebbero fallire la proposta mentre la card e' ancora a schermo.
    pub fn response_timeout(self) -> Duration {
        if self.waits_for_user() {
            Duration::from_secs(30 * 60)
        } else {
            Duration::from_secs(180)
        }
    }

    /// Verbi che si chiudono solo con un clic dell'utente in Studio.
    pub fn waits_for_user(self) -> bool {
        matches!(self, CorsiaRoute::Proponi | CorsiaRoute::Revisione)
    }
}

/// Vero se il token appartiene a un agente dentro una corsia secondaria
/// (worktree o Laboratorio). Una sessione senza corsia e' la Principale.
pub fn owner_inside_lane(owner: &BridgeOwner) -> bool {
    owner
        .lane_id
        .as_deref()
        .map(str::trim)
        .is_some_and(|lane| !lane.is_empty() && lane != "main")
}

/// Route supportate per gli endpoint delle automazioni di Studio (/v1/automations/{action}).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AutomationRoute {
    List,
    Get,
    Runs,
    ProposeCreate,
    ProposeUpdate,
    Projects,
    Event,
}

impl AutomationRoute {

    pub fn as_str(self) -> &'static str {
        match self {
            AutomationRoute::List => "list",
            AutomationRoute::Get => "get",
            AutomationRoute::Runs => "runs",
            AutomationRoute::ProposeCreate => "propose_create",
            AutomationRoute::ProposeUpdate => "propose_update",
            AutomationRoute::Projects => "projects",
            AutomationRoute::Event => "event",
        }
    }

    pub fn from_action(action: &str) -> Option<AutomationRoute> {
        match action {
            "list" => Some(AutomationRoute::List),
            "get" => Some(AutomationRoute::Get),
            "runs" => Some(AutomationRoute::Runs),
            "propose_create" => Some(AutomationRoute::ProposeCreate),
            "propose_update" => Some(AutomationRoute::ProposeUpdate),
            "projects" => Some(AutomationRoute::Projects),
            "event" => Some(AutomationRoute::Event),
            _ => None,
        }
    }
}

/// Verbi di «Esegui su macchina» (R-MI-36): `/v1/macchine/{verbo}`. Li gestisce
/// Rust direttamente, senza passare dalla finestra: i job vivono in
/// `link::exec` e devono restare vivi anche con la finestra ricaricata.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MachineRoute {
    Elenco,
    Pronta,
    Esegui,
    Stato,
    Risultato,
    Annulla,
    /// Domanda all'utente nella finestra di Studio quando la build
    /// distribuita non trova l'altra macchina (R-MI-37).
    Chiedi,
    /// Fine della Nightly distribuita: proposta «Aggiorna entrambe» (R-MI-38).
    Aggiorna,
}

impl MachineRoute {
    pub fn from_path(path: &str) -> Option<MachineRoute> {
        match path.strip_prefix("/v1/macchine/")? {
            "elenco" => Some(MachineRoute::Elenco),
            "pronta" => Some(MachineRoute::Pronta),
            "esegui" => Some(MachineRoute::Esegui),
            "stato" => Some(MachineRoute::Stato),
            "risultato" => Some(MachineRoute::Risultato),
            "annulla" => Some(MachineRoute::Annulla),
            "chiedi" => Some(MachineRoute::Chiedi),
            "aggiorna" => Some(MachineRoute::Aggiorna),
            _ => None,
        }
    }

    fn required_field(self) -> Option<&'static str> {
        match self {
            MachineRoute::Elenco | MachineRoute::Chiedi => None,
            MachineRoute::Pronta => Some("piattaforma"),
            MachineRoute::Aggiorna => Some("versione"),
            MachineRoute::Esegui => Some("comando"),
            MachineRoute::Stato | MachineRoute::Risultato | MachineRoute::Annulla => Some("job"),
        }
    }
}

/// Destinazione della richiesta HTTP instradata dal bridge: corsia o automazione.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BridgeRouteTarget {
    Corsia(CorsiaRoute),
    Automation(AutomationRoute),
    Machine(MachineRoute),
}

/// Payload dell'evento Tauri emesso verso il frontend quando arriva una richiesta HTTP valida.
/// `lane_id` e `message` restano per i lettori dell'alias storico; il router usa `route` e `body`.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LaneBridgeRequestEvent {
    pub request_id: String,
    pub route: String,
    pub owner_kind: String,
    pub owner_id: u64,
    pub project_id: Option<String>,
    pub caller_lane_id: Option<String>,
    pub cwd: String,
    pub lane_id: Option<String>,
    pub message: String,
    pub body: serde_json::Value,
}

static BRIDGE_PORT: OnceLock<u16> = OnceLock::new();
static TOKENS: LazyLock<Mutex<HashMap<String, BridgeOwner>>> = LazyLock::new(Default::default);
static PENDING_REQUESTS: LazyLock<Mutex<HashMap<String, oneshot::Sender<serde_json::Value>>>> =
    LazyLock::new(Default::default);

static TOKEN_COUNTER: AtomicU64 = AtomicU64::new(1);
static REQ_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Genera un token crittograficamente resistente di 256 bit in formato esadecimale (64 caratteri).
fn generate_token_256() -> String {
    let mut hasher = Sha256::new();
    for _ in 0..4 {
        let s = RandomState::new();
        let mut h = s.build_hasher();
        h.write_u64(TOKEN_COUNTER.fetch_add(1, Ordering::Relaxed));
        let finish = h.finish();
        hasher.update(finish.to_le_bytes());
    }
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    hasher.update(now.as_nanos().to_le_bytes());
    let pid = std::process::id();
    hasher.update(pid.to_le_bytes());
    let result = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in result {
        use std::fmt::Write;
        let _ = write!(hex, "{:02x}", b);
    }
    hex
}

/// Cerca il proprietario del token confrontando tutti i token attivi in tempo costante.
fn lookup_token(incoming: &str) -> Option<BridgeOwner> {
    let tokens = TOKENS.lock();
    let incoming_bytes = incoming.as_bytes();
    let mut matched_owner = None;
    for (tok, owner) in tokens.iter() {
        if crate::agent_access::constant_time_eq(tok.as_bytes(), incoming_bytes) {
            matched_owner = Some(owner.clone());
        }
    }
    matched_owner
}

/// Genera un identificativo univoco per la richiesta di integrazione.
fn generate_request_id() -> String {
    let counter = REQ_COUNTER.fetch_add(1, Ordering::Relaxed);
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    format!("req_{}_{}", now, counter)
}

/// Emette un nuovo token per una sessione Studio.
/// Restituisce `Some((url, token))` se il listener HTTP e' attivo, altrimenti `None`.
pub fn issue_token(owner: BridgeOwner) -> Option<(String, String)> {
    let port = *BRIDGE_PORT.get()?;
    let token = generate_token_256();
    let url = format!("http://127.0.0.1:{}", port);
    TOKENS.lock().insert(token.clone(), owner);
    Some((url, token))
}

/// Revoca tutti i token appartenenti al proprietario indicato (es. alla chiusura del processo).
pub fn revoke_owner(owner_kind: &str, owner_id: u64) {
    let mut tokens = TOKENS.lock();
    tokens.retain(|_, owner| !(owner.owner_kind == owner_kind && owner.owner_id == owner_id));
    drop(tokens);
    // I job remoti lanciati dalla sessione che se ne va si fermano (R-MI-36).
    crate::link::exec::owner_gone(owner_kind, owner_id);
}

/// Comando Tauri invocato dal frontend quando la richiesta e' stata gestita.
/// Risolve il canale oneshot associato alla richiesta HTTP in attesa.
#[tauri::command]
pub async fn lane_bridge_respond(
    request_id: String,
    response: serde_json::Value,
) -> Result<(), String> {
    let sender = PENDING_REQUESTS.lock().remove(&request_id);
    // Un invio fallito vuol dire che chi aspettava se n'e' appena andato: per
    // il frontend e' come una richiesta scaduta, non una consegna.
    if sender.is_some_and(|tx| tx.send(response).is_ok()) {
        return Ok(());
    }
    Err(crate::tr!(
        format!("Richiesta bridge '{}' non trovata o gia' scaduta", request_id),
        format!("Bridge request '{}' not found or already expired", request_id)
    ))
}

/// Com'e' finita l'attesa della risposta del frontend.
#[derive(Debug, PartialEq)]
enum BridgeOutcome {
    Answered(serde_json::Value),
    /// Il frontend ha lasciato cadere la richiesta.
    Dropped,
    TimedOut,
    /// Chi chiedeva ha chiuso la connessione: tool annullato, job fermato o
    /// processo omp terminato. Nessuno leggerebbe piu' la risposta.
    CallerGone,
}

/// Aspetta la risposta del frontend sorvegliando la connessione: senza, una
/// chiamata annullata lasciava la scheda aperta fino al timeout e il clic
/// dell'utente cadeva nel vuoto.
async fn wait_for_answer<R: tokio::io::AsyncRead + Unpin>(
    caller: &mut R,
    answer: oneshot::Receiver<serde_json::Value>,
    limit: Duration,
) -> BridgeOutcome {
    let caller_gone = async {
        let mut extra = [0u8; 64];
        // Byte oltre il corpo dichiarato si ignorano: conta solo la chiusura.
        while matches!(caller.read(&mut extra).await, Ok(read) if read > 0) {}
    };
    tokio::select! {
        biased;
        value = answer => value.map_or(BridgeOutcome::Dropped, BridgeOutcome::Answered),
        _ = caller_gone => BridgeOutcome::CallerGone,
        _ = tokio::time::sleep(limit) => BridgeOutcome::TimedOut,
    }
}

/// Testo per l'agente quando l'attesa scade. Dove serviva un clic deve essere
/// chiaro che il silenzio non vale come consenso.
fn timeout_text(route: CorsiaRoute) -> &'static str {
    if route.waits_for_user() {
        crate::tr!(
            "L'utente non ha scelto entro 30 minuti: la richiesta e' scaduta e Studio l'ha tolta dallo schermo. Non vale come consenso: non eseguire l'operazione e riferisci all'utente",
            "The user did not choose within 30 minutes: the request expired and Studio removed it from the screen. This is not consent: do not run the operation and report back to the user"
        )
    } else {
        crate::tr!("Studio non ha risposto in tempo", "Studio did not answer in time")
    }
}

/// Invia una risposta HTTP/1.1 con Content-Type: application/json e Connection: close.
async fn send_response(
    stream: &mut TcpStream,
    status_code: u16,
    reason: &str,
    body: &serde_json::Value,
) -> Result<(), std::io::Error> {
    let body_bytes = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let response = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        status_code,
        reason,
        body_bytes.len()
    );
    stream.write_all(response.as_bytes()).await?;
    stream.write_all(&body_bytes).await?;
    stream.flush().await?;
    Ok(())
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// Rifiuto HTTP: codice, frase di stato e testo per il tool.
type Rejection = (u16, &'static str, String);

fn rejection(code: u16, reason: &'static str, text: impl Into<String>) -> Rejection {
    (code, reason, text.into())
}

/// Richiesta autenticata, autorizzata e gia' validata.
struct BridgeRequest {
    owner: BridgeOwner,
    target: BridgeRouteTarget,
    /// Corpo normalizzato: l'alias storico viene riscritto con i nomi italiani.
    body: serde_json::Map<String, serde_json::Value>,
}

impl BridgeRequest {
    fn text(&self, field: &str) -> Option<String> {
        self.body
            .get(field)
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    }
}

/// Permesso del proprietario del token sul verbo corsia richiesto.
fn authorize(route: CorsiaRoute, owner: &BridgeOwner) -> Result<(), Rejection> {
    if owner_inside_lane(owner) && !route.allowed_inside_lane() {
        return Err(rejection(
            403,
            "Forbidden",
            crate::tr!(
                format!(
                    "Dentro una corsia sono ammessi solo corsia_fatto e corsia_stato: '{}' spetta alla Principale",
                    route.as_str()
                ),
                format!(
                    "Inside a lane only corsia_fatto and corsia_stato are allowed: '{}' belongs to the main lane",
                    route.as_str()
                )
            ),
        ));
    }
    Ok(())
}

/// Permesso del proprietario del token per consultare o proporre automazioni.
/// Principale abilitata e normali agenti autorizzati; no sessioni Lab e no helper readonly.
fn authorize_automations(owner: &BridgeOwner) -> Result<(), Rejection> {
    if let Some(lane) = &owner.lane_id {
        let trimmed = lane.trim();
        if trimmed.starts_with("lab-") || trimmed == "lab" {
            return Err(rejection(
                403,
                "Forbidden",
                crate::tr!(
                    "Le sessioni del Laboratorio non hanno accesso alle automazioni di Studio",
                    "Lab sessions cannot access Studio automations"
                ),
            ));
        }
    }
    if owner.owner_kind == "automation_readonly" || owner.owner_kind == "readonly" {
        return Err(rejection(
            403,
            "Forbidden",
            crate::tr!(
                    "Gli agenti readonly o helper non possono gestire le automazioni di Studio",
                    "Read-only or helper agents cannot manage Studio automations"
                ),
        ));
    }
    Ok(())
}

/// «Esegui su macchina» e' per agenti e terminali di Studio: non per il
/// Laboratorio (il suo agente vive in un prototipo isolato) ne' per gli
/// helper in sola lettura, che non devono eseguire nulla.
fn authorize_machines(owner: &BridgeOwner) -> Result<(), Rejection> {
    let lab = owner.lane_id.as_deref().map(str::trim).is_some_and(|lane| lane == "lab" || lane.starts_with("lab-"));
    if lab || !matches!(owner.owner_kind.as_str(), "agent" | "terminal") {
        return Err(rejection(
            403,
            "Forbidden",
            crate::tr!(
                "Esegui su macchina e' disponibile solo agli agenti e ai terminali di Studio",
                "Run on machine is only available to Studio agents and terminals"
            ),
        ));
    }
    Ok(())
}

/// Legge header e corpo di una sola richiesta. Il timeout copre l'intera
/// lettura: un client lento dopo gli header non tiene aperta la connessione.
async fn read_request(stream: &mut TcpStream) -> Result<BridgeRequest, Rejection> {
    const HEADER_LIMIT: usize = 16 * 1024;
    const BODY_LIMIT: usize = 64 * 1024;

    let mut buffer = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        if let Some(position) = find_subslice(&buffer, b"\r\n\r\n") {
            break position;
        }
        if buffer.len() > HEADER_LIMIT {
            return Err(rejection(
                431,
                "Request Header Fields Too Large",
                crate::tr!("Header HTTP oltre 16 KiB", "HTTP headers over 16 KiB"),
            ));
        }
        let read = stream
            .read(&mut chunk)
            .await
            .map_err(|error| rejection(400, "Bad Request", error.to_string()))?;
        if read == 0 {
            return Err(rejection(
                400,
                "Bad Request",
                crate::tr!("Richiesta HTTP incompleta", "Incomplete HTTP request"),
            ));
        }
        buffer.extend_from_slice(&chunk[..read]);
    };

    let head = std::str::from_utf8(&buffer[..header_end])
        .map_err(|_| {
            rejection(
                400,
                "Bad Request",
                crate::tr!("Header HTTP non UTF-8", "HTTP header is not UTF-8"),
            )
        })?;
    let mut lines = head.split("\r\n");
    let mut request_line = lines.next().unwrap_or_default().split_whitespace();
    let (method, path) = (
        request_line.next().unwrap_or_default(),
        request_line.next().unwrap_or_default(),
    );
    let clean_path = path.split('?').next().unwrap_or_default().trim_end_matches('/');
    let (target, legacy) = if let Some((c_route, leg)) = CorsiaRoute::from_path(path) {
        (BridgeRouteTarget::Corsia(c_route), leg)
    } else if let Some(m_route) = MachineRoute::from_path(clean_path) {
        (BridgeRouteTarget::Machine(m_route), false)
    } else if let Some(action) = clean_path.strip_prefix("/v1/automations/") {
        match action {
            "activate" | "run" | "disable" | "enable" | "delete" | "cancel" | "acknowledge" | "set_state" => {
                return Err(rejection(
                    403,
                    "Forbidden",
                    crate::tr!(
                        format!(
                            "Azione automazione '{action}' negata: gli agenti possono solo consultare o proporre bozze con revisione utente"
                        ),
                        format!(
                            "Automation action '{action}' denied: agents can only read or propose drafts for user review"
                        )
                    ),
                ));
            }
            _ => {
                if let Some(a_route) = AutomationRoute::from_action(action) {
                    (BridgeRouteTarget::Automation(a_route), false)
                } else {
                    return Err(rejection(
                        404,
                        "Not Found",
                        crate::tr!(
                            format!("Percorso automazione '/v1/automations/{action}' non valido"),
                            format!("Invalid automation path '/v1/automations/{action}'")
                        ),
                    ));
                }
            }
        }
    } else {
        return Err(rejection(
            404,
            "Not Found",
            crate::tr!(
                format!("Percorso '{path}' non trovato"),
                format!("Path '{path}' not found")
            ),
        ));
    };
    if method != "POST" && method != "GET" {
        return Err(rejection(
            405,
            "Method Not Allowed",
            crate::tr!("Usare POST o GET", "Use POST or GET"),
        ));
    }

    let mut content_length = None;
    let mut token = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim();
        if name.trim().eq_ignore_ascii_case("content-length") {
            content_length = value.parse::<usize>().ok();
        } else if name.trim().eq_ignore_ascii_case("authorization") {
            token = value
                .split_once(' ')
                .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
                .map(|(_, credential)| credential.trim().to_string());
        }
    }
    let owner = token.as_deref().and_then(lookup_token).ok_or_else(|| {
        rejection(
            401,
            "Unauthorized",
            crate::tr!(
                "Token del bridge assente, non valido o revocato",
                "Bridge token missing, invalid or revoked"
            ),
        )
    })?;

    match target {
        BridgeRouteTarget::Corsia(route) => {
            authorize(route, &owner)?;
        }
        BridgeRouteTarget::Automation(_) => {
            authorize_automations(&owner)?;
        }
        BridgeRouteTarget::Machine(_) => {
            authorize_machines(&owner)?;
        }
    }

    let length = match content_length {
        Some(len) => len,
        None if method == "GET" => 0,
        None if matches!(target, BridgeRouteTarget::Automation(_) | BridgeRouteTarget::Machine(MachineRoute::Elenco)) => 0,
        None => {
            return Err(rejection(
                411,
                "Length Required",
                crate::tr!(
                    "Header Content-Length obbligatorio",
                    "Content-Length header required"
                ),
            ));
        }
    };

    if length > BODY_LIMIT {
        return Err(rejection(
            413,
            "Payload Too Large",
            crate::tr!("Corpo oltre 64 KiB", "Body over 64 KiB"),
        ));
    }

    let mut fields = serde_json::Map::new();
    if length > 0 {
        let mut body = buffer.split_off(header_end + 4);
        while body.len() < length {
            let read = stream
                .read(&mut chunk)
                .await
                .map_err(|error| rejection(400, "Bad Request", error.to_string()))?;
            if read == 0 {
                return Err(rejection(
                    400,
                    "Bad Request",
                    crate::tr!(
                        "Corpo piu' corto di Content-Length",
                        "Body shorter than Content-Length"
                    ),
                ));
            }
            body.extend_from_slice(&chunk[..read]);
        }
        body.truncate(length);

        if !body.iter().all(|b| b.is_ascii_whitespace()) {
            let json: serde_json::Value = serde_json::from_slice(&body).map_err(|_| {
                rejection(
                    400,
                    "Bad Request",
                    crate::tr!(
                        "Il corpo non e' JSON valido",
                        "The body is not valid JSON"
                    ),
                )
            })?;
            let serde_json::Value::Object(map) = json else {
                return Err(rejection(
                    400,
                    "Bad Request",
                    crate::tr!(
                        "Il corpo deve essere un oggetto JSON",
                        "The body must be a JSON object"
                    ),
                ));
            };
            fields = map;
        }
    }

    if legacy {
        // `/v1/lane/integrate` parlava inglese: si traduce una volta qui, cosi'
        // il frontend conosce un solo vocabolario.
        if let Some(message) = fields.remove("message") {
            fields.entry("messaggio".to_string()).or_insert(message);
        }
        if let Some(lane) = fields.remove("laneId") {
            fields.entry("corsia".to_string()).or_insert(lane);
        }
    }

    let request = BridgeRequest {
        owner,
        target,
        body: fields,
    };

    let required_field = match target {
        BridgeRouteTarget::Corsia(route) => route.required_field(),
        BridgeRouteTarget::Machine(route) => route.required_field(),
        BridgeRouteTarget::Automation(_) => None,
    };
    if let Some(field) = required_field.filter(|field| request.text(field).is_none()) {
        return Err(rejection(
            400,
            "Bad Request",
            crate::tr!(
                format!("Campo '{field}' obbligatorio"),
                format!("Field '{field}' required")
            ),
        ));
    }

    match target {
        BridgeRouteTarget::Corsia(_) | BridgeRouteTarget::Machine(_) => {}
        BridgeRouteTarget::Automation(route) => {
            match route {
                AutomationRoute::Get => {
                    if request.text("id").is_none() {
                        return Err(rejection(
                            400,
                            "Bad Request",
                            crate::tr!(
                                "Campo 'id' obbligatorio per get",
                                "Field 'id' required for get"
                            ),
                        ));
                    }
                }
                AutomationRoute::ProposeUpdate => {
                    if request.text("id").is_none() {
                        return Err(rejection(
                            400,
                            "Bad Request",
                            crate::tr!(
                                "Campo 'id' obbligatorio per propose_update",
                                "Field 'id' required for propose_update"
                            ),
                        ));
                    }
                }
                AutomationRoute::ProposeCreate => {
                    if request.text("name").is_none()
                        && !request.body.contains_key("action")
                        && request.text("prompt").is_none()
                        && request.text("command").is_none()
                        && request.text("message").is_none()
                    {
                        return Err(rejection(
                            400,
                            "Bad Request",
                            crate::tr!(
                                "propose_create richiede almeno name, prompt, command, action o message",
                                "propose_create requires at least name, prompt, command, action or message"
                            ),
                        ));
                    }
                }
                AutomationRoute::Projects => {
                    let op = request.text("operation");
                    if let Some(op_str) = op.as_deref() {
                        if (op_str == "open" || op_str == "close") && request.text("path").is_none() {
                            return Err(rejection(
                                400,
                                "Bad Request",
                                crate::tr!(
                                    "Campo 'path' obbligatorio per le operazioni 'open' o 'close' sui progetti",
                                    "Field 'path' required for the 'open' and 'close' project operations"
                                ),
                            ));
                        }
                    }
                }
                AutomationRoute::Event => {
                    // Solo terminal / processo interattivo reale per emettere eventi agente (AUT-014)
                    if request.owner.owner_kind != "terminal" && request.owner.owner_kind != "agent" {
                        return Err(rejection(
                            403,
                            "Forbidden",
                            crate::tr!(
                                "Solo i processi terminali/agente possono emettere eventi agente (AUT-014)",
                                "Only terminal/agent processes can emit agent events (AUT-014)"
                            ),
                        ));
                    }
                    if request.text("kind").is_none() {
                        return Err(rejection(
                            400,
                            "Bad Request",
                            crate::tr!(
                                "Campo 'kind' obbligatorio per l'endpoint event (AUT-014)",
                                "Field 'kind' required for the event endpoint (AUT-014)"
                            ),
                        ));
                    }
                }
                _ => {}
            }
        }
    }
    Ok(request)
}

/// Esegue un verbo di «Esegui su macchina» per il proprietario del token.
/// Gli script (terminale) tengono vivo il job interrogando `stato`; gli
/// agenti no: il loro job si ferma con la sessione (`revoke_owner`).
async fn handle_machine(
    app: &AppHandle,
    route: MachineRoute,
    owner: &BridgeOwner,
    body: &serde_json::Map<String, serde_json::Value>,
) -> (u16, &'static str, serde_json::Value) {
    use crate::link::exec;
    let text = |field: &str| body.get(field).and_then(|value| value.as_str()).map(str::trim).filter(|value| !value.is_empty()).map(str::to_owned);
    let job_owner = exec::JobOwner { kind: owner.owner_kind.clone(), id: owner.owner_id };
    let failure = |error: String| (400, "Bad Request", serde_json::json!({ "ok": false, "text": error }));
    match route {
        MachineRoute::Elenco => match exec::machines(app).await {
            Ok(machines) => {
                let lines: Vec<String> = machines.iter().map(|machine| format!("- {} ({})", machine.name,
                    if machine.online { crate::tr!("in linea", "online") } else { crate::tr!("non raggiungibile", "unreachable") })).collect();
                let text = if lines.is_empty() {
                    crate::tr!("Nessuna altra macchina abbinata", "No other paired machine").to_string()
                } else { lines.join("\n") };
                (200, "OK", serde_json::json!({ "ok": true, "text": text, "details": { "machines": machines } }))
            }
            Err(error) => failure(error),
        },
        MachineRoute::Pronta => {
            let Some(machine) = text("macchina") else { return failure("Missing machine".into()); };
            let platform = text("piattaforma").unwrap_or_default();
            match exec::check_nightly_ready(app, std::path::PathBuf::from(&owner.cwd), &machine, &platform).await {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true })),
                Err(error) => failure(error),
            }
        }
        MachineRoute::Esegui => {
            let artifacts = body.get("artefatti").and_then(|value| value.as_array())
                .map(|values| values.iter().filter_map(|value| value.as_str().map(str::to_owned)).collect())
                .unwrap_or_default();
            let request = exec::StartLocal {
                machine: text("macchina"),
                cwd: std::path::PathBuf::from(&owner.cwd),
                command: text("comando").unwrap_or_default(),
                artifacts,
                owner: Some(job_owner),
                // Il guinzaglio (job fermato se chi chiede smette di
                // interrogare) vale di base per i terminali; uno script
                // lanciato da un agente lo chiede esplicitamente.
                leased: body.get("guinzaglio").and_then(|value| value.as_bool()).unwrap_or(owner.owner_kind == "terminal"),
                expected_commit: text("commit"),
            };
            match exec::start_local(app, request).await {
                Ok(job) => match exec::status_local(&job, None, Some(0)) {
                    Ok(status) => (200, "OK", serde_json::json!({
                        "ok": true,
                        "text": crate::tr!(format!("Job {job} avviato su {}", status.machine), format!("Job {job} started on {}", status.machine)),
                        "details": { "job": job, "machine": status.machine, "commit": status.commit },
                    })),
                    Err(error) => failure(error),
                },
                Err(error) => failure(error),
            }
        }
        MachineRoute::Stato => {
            let offset = body.get("offset").and_then(|value| value.as_u64());
            match exec::status_local(&text("job").unwrap_or_default(), Some(&job_owner), offset) {
                Ok(status) => (200, "OK", serde_json::json!({ "ok": true, "text": exec::describe(&status), "details": status })),
                Err(error) => failure(error),
            }
        }
        MachineRoute::Risultato => {
            let wait = body.get("attesaSecondi").and_then(|value| value.as_u64()).unwrap_or(1800).min(4 * 3600);
            let destination = text("destinazione").map(std::path::PathBuf::from);
            match exec::result_local(app, &text("job").unwrap_or_default(), Some(&job_owner), destination, Duration::from_secs(wait)).await {
                Ok(result) => {
                    let mut text = exec::describe(&result.status);
                    if !result.files.is_empty() { text.push_str(&format!("\n{}", result.files.join("\n"))); }
                    (200, "OK", serde_json::json!({ "ok": true, "text": text, "details": result }))
                }
                Err(error) => failure(error),
            }
        }
        MachineRoute::Annulla => match exec::cancel_local(&text("job").unwrap_or_default(), Some(&job_owner)) {
            Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "text": crate::tr!("Annullamento richiesto", "Cancellation requested") })),
            Err(error) => failure(error),
        },
        MachineRoute::Aggiorna => {
            let machines: Vec<String> = body.get("macchine").and_then(|value| value.as_array())
                .map(|values| values.iter().filter_map(|value| value.as_str().map(str::to_owned)).collect())
                .unwrap_or_default();
            let payload = serde_json::json!({ "version": text("versione"), "machines": machines });
            match app.emit("link:update-both", &payload) {
                Ok(()) => (200, "OK", serde_json::json!({ "ok": true, "text": crate::tr!("Proposta mostrata in Studio", "Proposal shown in Studio") })),
                Err(error) => failure(error.to_string()),
            }
        }
        MachineRoute::Chiedi => {
            // La finestra mostra la domanda e risponde con
            // `lane_bridge_respond`, da sola dopo 10 secondi (R-MI-37). Un
            // giorno e' solo il limite per una finestra che non risponde.
            let request_id = generate_request_id();
            let (tx, rx) = oneshot::channel::<serde_json::Value>();
            PENDING_REQUESTS.lock().insert(request_id.clone(), tx);
            let payload = serde_json::json!({ "requestId": request_id, "body": body });
            if let Err(error) = app.emit("link:exec-ask", &payload) {
                PENDING_REQUESTS.lock().remove(&request_id);
                return failure(error.to_string());
            }
            let outcome = tokio::time::timeout(Duration::from_secs(24 * 3600), rx).await;
            PENDING_REQUESTS.lock().remove(&request_id);
            match outcome {
                Ok(Ok(answer)) => (200, "OK", serde_json::json!({ "ok": true, "text": answer.get("scelta").and_then(|value| value.as_str()).unwrap_or(""), "details": answer })),
                _ => failure(crate::tr!("Nessuna risposta dalla finestra di Studio", "No answer from the Studio window").to_string()),
            }
        }
    }
}

/// Gestisce una singola connessione HTTP.
async fn handle_connection(mut stream: TcpStream, app: AppHandle) -> Result<(), std::io::Error> {
    let request = match tokio::time::timeout(Duration::from_secs(10), read_request(&mut stream))
        .await
    {
        Ok(Ok(request)) => request,
        Ok(Err((code, reason, text))) => {
            return send_response(
                &mut stream,
                code,
                reason,
                &serde_json::json!({ "ok": false, "text": text }),
            )
            .await;
        }
        Err(_) => {
            let body = serde_json::json!({
                "ok": false,
                "text": crate::tr!(
                    "Timeout nella lettura della richiesta",
                    "Timeout while reading the request"
                )
            });
            return send_response(&mut stream, 408, "Request Timeout", &body).await;
        }
    };

    match request.target {
        BridgeRouteTarget::Corsia(route) => {
            let request_id = generate_request_id();
            let (tx, rx) = oneshot::channel::<serde_json::Value>();
            PENDING_REQUESTS.lock().insert(request_id.clone(), tx);

            let lane_id = request.text("corsia");
            let message = request.text("messaggio").unwrap_or_default();
            let event_payload = LaneBridgeRequestEvent {
                request_id: request_id.clone(),
                route: route.as_str().to_string(),
                owner_kind: request.owner.owner_kind,
                owner_id: request.owner.owner_id,
                project_id: request.owner.project_id,
                caller_lane_id: request.owner.lane_id,
                cwd: request.owner.cwd,
                lane_id,
                message,
                body: serde_json::Value::Object(request.body),
            };
            if let Err(error) = app.emit("lane-bridge://request", &event_payload) {
                PENDING_REQUESTS.lock().remove(&request_id);
                let body = serde_json::json!({
                    "ok": false,
                    "text": crate::tr!(
                        format!("Studio non ha ricevuto la richiesta: {error}"),
                        format!("Studio did not receive the request: {error}")
                    )
                });
                return send_response(&mut stream, 500, "Internal Server Error", &body).await;
            }

            // Il frontend risponde sempre con `lane_bridge_respond`; il timeout copre
            // solo una finestra ricaricata o bloccata (o, per `proponi`, un utente assente).
            let outcome = wait_for_answer(&mut stream, rx, route.response_timeout()).await;
            PENDING_REQUESTS.lock().remove(&request_id);
            if matches!(outcome, BridgeOutcome::TimedOut | BridgeOutcome::CallerGone) {
                // La scheda ancora a schermo non ha piu' nessuno che ascolta il clic.
                let _ = app.emit("lane-bridge://closed", serde_json::json!({ "requestId": request_id }));
            }
            match outcome {
                BridgeOutcome::Answered(value) => send_response(&mut stream, 200, "OK", &value).await,
                BridgeOutcome::CallerGone => Ok(()),
                BridgeOutcome::Dropped => {
                    let body = serde_json::json!({
                        "ok": false,
                        "text": crate::tr!(
                            "Studio ha chiuso la richiesta senza esito",
                            "Studio closed the request without a result"
                        )
                    });
                    send_response(&mut stream, 500, "Internal Server Error", &body).await
                }
                BridgeOutcome::TimedOut => {
                    let body = serde_json::json!({ "ok": false, "text": timeout_text(route) });
                    send_response(&mut stream, 504, "Gateway Timeout", &body).await
                }
            }
        }
        BridgeRouteTarget::Machine(route) => {
            let (code, reason, body) = handle_machine(&app, route, &request.owner, &request.body).await;
            send_response(&mut stream, code, reason, &body).await
        }
        BridgeRouteTarget::Automation(route) => {
            let action = route.as_str();
            let body_val = serde_json::Value::Object(request.body);
            match crate::automations::agent_request(&request.owner, action, body_val) {
                Ok(result_value) => {
                    send_response(&mut stream, 200, "OK", &result_value).await
                }
                Err(err_msg) => {
                    let err_body = serde_json::json!({
                        "ok": false,
                        "text": err_msg,
                        "details": {
                            "action": action
                        }
                    });
                    send_response(&mut stream, 400, "Bad Request", &err_body).await
                }
            }
        }
    }
}

/// Avvia il server bridge HTTP loopback su 127.0.0.1:0 in un task asincrono dedicato.
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind("127.0.0.1:0").await {
            Ok(l) => l,
            Err(e) => {
                eprintln!(
                    "[LaneBridge] Impossibile avviare listener TCP su 127.0.0.1:0: {}",
                    e
                );
                return;
            }
        };

        let port = match listener.local_addr() {
            Ok(addr) => addr.port(),
            Err(e) => {
                eprintln!("[LaneBridge] Impossibile determinare porta locale: {}", e);
                return;
            }
        };

        let _ = BRIDGE_PORT.set(port);

        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let app_clone = app.clone();
                    tokio::spawn(async move {
                        let _ = handle_connection(stream, app_clone).await;
                    });
                }
                Err(e) => {
                    eprintln!("[LaneBridge] Errore accept listener: {}", e);
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Scrive `raw` su una connessione loopback reale e legge la richiesta
    /// dal lato server con lo stesso parser del bridge.
    async fn parse(raw: String) -> Result<BridgeRequest, Rejection> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let client = tokio::spawn(async move {
            let mut stream = TcpStream::connect(address).await.unwrap();
            stream.write_all(raw.as_bytes()).await.unwrap();
            stream
        });
        let (mut server, _) = listener.accept().await.unwrap();
        let _client = client.await.unwrap();
        read_request(&mut server).await
    }

    fn post(path: &str, token: &str, body: &str) -> String {
        format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    fn request(token: &str, body: &str) -> String {
        post("/v1/lane/integrate", token, body)
    }

    fn owner(owner_id: u64, lane: Option<&str>) -> BridgeOwner {
        BridgeOwner {
            owner_kind: "agent".to_string(),
            owner_id,
            project_id: Some("progetto".to_string()),
            lane_id: lane.map(str::to_string),
            cwd: "C:/repo".to_string(),
        }
    }

    fn register(owner_id: u64, lane: Option<&str>) -> String {
        let token = generate_token_256();
        TOKENS.lock().insert(token.clone(), owner(owner_id, lane));
        token
    }

    fn code(result: Result<BridgeRequest, Rejection>) -> Option<u16> {
        result.err().map(|(code, _, _)| code)
    }

    /// Coppia di socket loopback veri: (lato di chi chiede, lato del bridge).
    async fn sockets() -> (TcpStream, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
        let (server, _) = listener.accept().await.unwrap();
        (client, server)
    }

    #[tokio::test]
    async fn la_chiamata_annullata_chiude_subito_l_attesa() {
        let (mut client, mut server) = sockets().await;
        let (tx, rx) = oneshot::channel();
        // Byte in piu' non valgono come chiusura: solo la connessione chiusa.
        client.write_all(b"\r\n").await.unwrap();
        let waiting = tokio::spawn(async move {
            wait_for_answer(&mut server, rx, Duration::from_secs(30)).await
        });
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(!waiting.is_finished(), "con la connessione aperta si aspetta ancora");
        drop(client);
        assert_eq!(waiting.await.unwrap(), BridgeOutcome::CallerGone);
        // Il clic arrivato dopo non risulta consegnato.
        assert!(tx.send(serde_json::json!({ "ok": true })).is_err());
    }

    #[tokio::test]
    async fn la_risposta_arriva_e_il_silenzio_scade() {
        let (_client, mut server) = sockets().await;
        let (tx, rx) = oneshot::channel();
        tx.send(serde_json::json!({ "ok": true })).unwrap();
        assert_eq!(
            wait_for_answer(&mut server, rx, Duration::from_secs(30)).await,
            BridgeOutcome::Answered(serde_json::json!({ "ok": true }))
        );
        let (_tx, rx) = oneshot::channel();
        assert_eq!(
            wait_for_answer(&mut server, rx, Duration::from_millis(20)).await,
            BridgeOutcome::TimedOut
        );
    }

    #[tokio::test]
    async fn rispondere_a_chi_se_n_e_andato_e_un_errore() {
        let (tx, rx) = oneshot::channel();
        PENDING_REQUESTS.lock().insert("req_sparito".into(), tx);
        drop(rx);
        assert!(lane_bridge_respond("req_sparito".into(), serde_json::json!({})).await.is_err());
    }

    #[tokio::test]
    async fn alias_storico_restituisce_proprietario_e_corsia_tradotti() {
        let token = register(9101, Some("main"));
        let parsed = parse(request(
            &token,
            r#"{"laneId":"wt2","message":"Preavviso 6 mesi"}"#,
        ))
        .await
        .unwrap_or_else(|(code, _, text)| panic!("{code}: {text}"));
        assert_eq!(parsed.owner.owner_id, 9101);
        assert_eq!(parsed.target, BridgeRouteTarget::Corsia(CorsiaRoute::Integra));
        assert_eq!(parsed.text("corsia").as_deref(), Some("wt2"));
        assert_eq!(
            parsed.text("messaggio").as_deref(),
            Some("Preavviso 6 mesi")
        );
        assert!(parsed.body.get("laneId").is_none());
        revoke_owner("agent", 9101);
    }

    #[tokio::test]
    async fn token_revocato_o_ignoto_viene_rifiutato() {
        let token = register(9102, None);
        revoke_owner("agent", 9102);
        let revoked = parse(request(&token, r#"{"message":"x"}"#)).await;
        assert_eq!(code(revoked), Some(401));
        let unknown = parse(request("0000", r#"{"message":"x"}"#)).await;
        assert_eq!(code(unknown), Some(401));
    }

    #[tokio::test]
    async fn messaggio_vuoto_e_percorso_sbagliato_vengono_rifiutati() {
        let token = register(9103, None);
        let empty = parse(request(&token, r#"{"message":"  "}"#)).await;
        assert_eq!(code(empty), Some(400));
        let wrong = parse(post("/v1/altro", &token, "{}")).await;
        assert_eq!(code(wrong), Some(404));
        let unknown_verb = parse(post("/v1/corsie/merge", &token, "{}")).await;
        assert_eq!(code(unknown_verb), Some(404));
        let not_object = parse(post("/v1/corsie/stato", &token, "[]")).await;
        assert_eq!(code(not_object), Some(400));
        revoke_owner("agent", 9103);
    }

    #[test]
    fn ogni_verbo_ha_il_suo_percorso() {
        for route in CorsiaRoute::ALL {
            let path = format!("/v1/corsie/{}", route.as_str());
            assert_eq!(CorsiaRoute::from_path(&path), Some((route, false)));
            assert_eq!(
                CorsiaRoute::from_path(&format!("{path}/")),
                Some((route, false))
            );
        }
        assert_eq!(
            CorsiaRoute::from_path("/v1/lane/integrate"),
            Some((CorsiaRoute::Integra, true))
        );
        assert_eq!(CorsiaRoute::from_path("/v1/corsie/"), None);
        assert_eq!(CorsiaRoute::from_path("/v1/corsie/avvia/extra"), None);
    }

    #[tokio::test]
    async fn la_principale_puo_usare_tutti_i_verbi() {
        let token = register(9104, Some("main"));
        let parsed = parse(post(
            "/v1/corsie/avvia",
            &token,
            r#"{"obiettivo":"Rifai il login","tipo":"worktree"}"#,
        ))
        .await
        .unwrap_or_else(|(code, _, text)| panic!("{code}: {text}"));
        assert_eq!(parsed.target, BridgeRouteTarget::Corsia(CorsiaRoute::Avvia));
        assert_eq!(parsed.text("obiettivo").as_deref(), Some("Rifai il login"));
        assert_eq!(parsed.text("tipo").as_deref(), Some("worktree"));

        let stato = parse(post("/v1/corsie/stato", &token, "{}")).await;
        assert!(stato.is_ok());
        let proponi = parse(post(
            "/v1/corsie/proponi",
            &token,
            r#"{"motivo":"rm -rf dist"}"#,
        ))
        .await;
        assert!(proponi.is_ok());
        revoke_owner("agent", 9104);

        // Una sessione senza corsia (terminale della Principale) vale come Principale.
        let token = register(9105, None);
        let integra = parse(post(
            "/v1/corsie/integra",
            &token,
            r#"{"corsia":"wt1","messaggio":"Fix"}"#,
        ))
        .await;
        assert!(integra.is_ok());
        revoke_owner("agent", 9105);
    }

    #[tokio::test]
    async fn dentro_una_corsia_solo_fatto_e_stato() {
        let token = register(9106, Some("wt1"));
        let fatto = parse(post(
            "/v1/corsie/fatto",
            &token,
            r#"{"riassunto":"Login rifatto, test verdi"}"#,
        ))
        .await;
        assert!(fatto.is_ok());
        let stato = parse(post("/v1/corsie/stato", &token, "{}")).await;
        assert!(stato.is_ok());

        for verb in [
            "avvia",
            "integra",
            "chiudi",
            "scarta",
            "consegna",
            "proponi",
            "revisione",
            "risultato",
        ] {
            let denied = parse(post(
                &format!("/v1/corsie/{verb}"),
                &token,
                r#"{"obiettivo":"x","corsia":"wt2","messaggio":"x","prototipo":"p","motivo":"x"}"#,
            ))
            .await;
            assert_eq!(code(denied), Some(403), "verbo {verb}");
        }
        // Neppure l'alias storico apre una scappatoia: una corsia non si integra da sola.
        let legacy = parse(request(&token, r#"{"message":"x"}"#)).await;
        assert_eq!(code(legacy), Some(403));
        revoke_owner("agent", 9106);
    }

    #[tokio::test]
    async fn campi_obbligatori_per_verbo() {
        let token = register(9107, Some("main"));
        for route in CorsiaRoute::ALL {
            let Some(field) = route.required_field() else {
                continue;
            };
            let path = format!("/v1/corsie/{}", route.as_str());
            let missing = parse(post(&path, &token, r#"{"altro":"x"}"#)).await;
            assert_eq!(code(missing), Some(400), "verbo {}", route.as_str());
            let blank = parse(post(&path, &token, &format!(r#"{{"{field}":"   "}}"#))).await;
            assert_eq!(code(blank), Some(400), "verbo {}", route.as_str());
            let ok = parse(post(&path, &token, &format!(r#"{{"{field}":"valore"}}"#))).await;
            assert!(ok.is_ok(), "verbo {}", route.as_str());
        }
        revoke_owner("agent", 9107);
    }

    #[test]
    fn proponi_e_revisione_aspettano_l_utente_piu_a_lungo() {
        assert!(CorsiaRoute::Proponi.response_timeout() >= Duration::from_secs(600));
        assert!(CorsiaRoute::Revisione.response_timeout() >= Duration::from_secs(600));
        assert_eq!(
            CorsiaRoute::Integra.response_timeout(),
            Duration::from_secs(180)
        );
        assert!(!owner_inside_lane(&owner(1, None)));
        assert!(!owner_inside_lane(&owner(1, Some("main"))));
        assert!(!owner_inside_lane(&owner(1, Some("  "))));
        assert!(owner_inside_lane(&owner(1, Some("lab-p-20260101-abc"))));
    }
}
