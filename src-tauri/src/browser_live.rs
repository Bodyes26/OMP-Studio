//! S40 — Browser Live: stream binario loopback e backpressure per Browser Studio.
//!
//! Questo modulo gestisce il canale live autenticato lato backend Studio:
//! - Connessione WebSocket strettamente su loopback (`127.0.0.1`, `localhost`, `[::1]`);
//! - Riscatto del ticket monouso con token segreto;
//! - Decodifica dei frame binari ad alta frequenza nel formato BLF1;
//! - Gestione backpressure lato client con invio deterministico degli ack;
//! - Inoltro dei frame e degli stati della tab a Svelte tramite `tauri::ipc::Channel`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

pub const BLF1_MAGIC: &[u8; 4] = b"BLF1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSessionIdentity {
    pub project_id: String,
    pub chat_session_id: String,
    pub browser_session_id: String,
    pub tab_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lane_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserFrameMeta {
    pub sequence: u64,
    pub browser_session_id: String,
    pub tab_id: String,
    pub timestamp_ms: f64,
    pub viewport_width: f64,
    pub viewport_height: f64,
    pub device_scale_factor: f64,
    pub scroll_x: f64,
    pub scroll_y: f64,
    pub control_epoch: u64,
    pub privacy: String,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum BrowserLiveEvent {
    #[serde(rename = "connecting")]
    Connecting,
    #[serde(rename = "connected")]
    Connected {
        identity: BrowserSessionIdentity,
        state: serde_json::Value,
    },
    #[serde(rename = "frame")]
    Frame {
        meta: BrowserFrameMeta,
        image_base64: String,
    },
    #[serde(rename = "tab_state")]
    TabState { state: serde_json::Value },
    #[serde(rename = "closed")]
    Closed {
        identity: BrowserSessionIdentity,
        reason: String,
    },
    #[serde(rename = "error")]
    Error { code: String, message: String },
    #[serde(rename = "inspected_element")]
    InspectedElement { element: serde_json::Value },
    #[serde(rename = "console_entry")]
    ConsoleEntry { entry: serde_json::Value },
    #[serde(rename = "network_entry")]
    NetworkEntry { entry: serde_json::Value },
    #[serde(rename = "network_body_response")]
    NetworkBodyResponse {
        request_id: String,
        body: Option<String>,
        error: Option<String>,
    },
    #[serde(rename = "action_entry")]
    ActionEntry { entry: serde_json::Value },
    #[serde(rename = "dialog_state")]
    DialogState { dialog: serde_json::Value },
    #[serde(rename = "download_state")]
    DownloadState { download: serde_json::Value },
    #[serde(rename = "file_chooser_state")]
    FileChooserState { chooser: serde_json::Value },
    /// Richiesta nata da un `<input type=file>`: la finestra mostra il pannello
    /// con lo sfogliatore di Studio invece del selettore del sistema.
    #[serde(rename = "upload_request")]
    #[serde(rename_all = "camelCase")]
    UploadRequest {
        session_id: u64,
        chooser_id: String,
        /// Origine della pagina che ha chiesto il file (credenziali rimosse).
        origin: String,
        /// Tipi accettati dichiarati dalla pagina; vuoto quando non li dice.
        accept: Vec<String>,
        multiple: bool,
    },
    #[serde(rename = "capability_state")]
    CapabilityState { capability: serde_json::Value },
    #[serde(rename = "recording_state")]
    RecordingState { recording: serde_json::Value },
    #[serde(rename = "disconnected")]
    Disconnected,
}

/// Richiesta di caricamento in attesa di risposta per una vista del browser.
///
/// Il percorso del filesystem entra nel canale live soltanto da qui: la pagina
/// apre il file input, il backend registra la richiesta, l'utente sceglie nello
/// sfogliatore di Studio e la risposta costruisce `authorize_upload`. Nessun
/// comando concede accesso generico al filesystem al browser gestito.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadRequest {
    pub session_id: u64,
    pub chooser_id: String,
    pub origin: String,
    pub accept: Vec<String>,
    pub multiple: bool,
}

/// Una sola richiesta per vista: una navigazione o un nuovo file input
/// sostituiscono quella precedente, che viene annullata verso la pagina.
#[derive(Default)]
pub struct UploadRegistry {
    pending: Mutex<HashMap<u64, UploadRequest>>,
}

impl UploadRegistry {
    /// Registra la richiesta e restituisce quella che occupava lo stesso posto.
    pub fn insert(&self, request: UploadRequest) -> Option<UploadRequest> {
        self.pending.lock().insert(request.session_id, request)
    }

    /// Ritira la richiesta solo se appartiene davvero a quella vista e a quel
    /// chooser: un id sconosciuto o la vista sbagliata non chiudono nulla.
    pub fn take(&self, session_id: u64, chooser_id: &str) -> Result<UploadRequest, String> {
        let mut pending = self.pending.lock();
        let Some(request) = pending.remove(&session_id) else {
            return Err(crate::tr!(
                "Nessuna richiesta di caricamento in attesa per questa vista",
                "No upload request is pending for this view"
            )
            .to_string());
        };
        if request.chooser_id != chooser_id {
            pending.insert(session_id, request);
            return Err(crate::tr!(
                format!(
                    "Il chooser '{}' non appartiene a questa richiesta",
                    chooser_id
                ),
                format!("Chooser '{}' does not belong to this request", chooser_id)
            )
            .to_string());
        }
        Ok(request)
    }

    /// Scarta la richiesta quando la pagina l'ha chiusa da sola.
    pub fn drop_chooser(&self, session_id: u64, chooser_id: &str) {
        let mut pending = self.pending.lock();
        if pending
            .get(&session_id)
            .map(|request| request.chooser_id == chooser_id)
            .unwrap_or(false)
        {
            pending.remove(&session_id);
        }
    }

    pub fn remove(&self, session_id: u64) -> Option<UploadRequest> {
        self.pending.lock().remove(&session_id)
    }
}

/// Tipi accettati dichiarati dalla pagina, gia' ripuliti per la finestra.
pub fn chooser_accept(chooser: &serde_json::Value) -> Vec<String> {
    for key in ["accept", "acceptTypes", "acceptedTypes"] {
        let list: Vec<String> = match chooser.get(key) {
            Some(serde_json::Value::Array(items)) => items
                .iter()
                .filter_map(|item| item.as_str())
                .map(str::to_owned)
                .collect(),
            Some(serde_json::Value::String(text)) => text
                .split(',')
                .map(str::trim)
                .filter(|part| !part.is_empty())
                .map(str::to_owned)
                .collect(),
            _ => Vec::new(),
        };
        if !list.is_empty() {
            return list
                .into_iter()
                .take(16)
                .map(|value| {
                    let trimmed: String = value.chars().take(200).collect();
                    redact_sensitive_string(&trimmed)
                })
                .collect();
        }
    }
    Vec::new()
}

/// Origine della pagina che ha chiesto il file, con le credenziali tolte.
pub fn chooser_origin(chooser: &serde_json::Value) -> Option<String> {
    for key in ["origin", "url"] {
        if let Some(text) = chooser.get(key).and_then(|value| value.as_str()) {
            if !text.trim().is_empty() {
                return Some(redact_sensitive_string(&redact_url_credentials(text)));
            }
        }
    }
    None
}

fn tab_state_url(state: &serde_json::Value) -> Option<String> {
    state
        .get("url")
        .and_then(|url| url.as_str())
        .filter(|url| !url.trim().is_empty())
        .map(str::to_owned)
}

/// Messaggio che chiude il chooser: elenco vuoto = annullamento, altrimenti
/// autorizzazione dei soli percorsi assoluti scelti dall'utente.
pub fn upload_reply(
    request: &UploadRequest,
    paths: Vec<String>,
) -> Result<(serde_json::Value, usize), String> {
    let paths: Vec<String> = paths
        .into_iter()
        .map(|path| path.trim().to_string())
        .filter(|path| !path.is_empty())
        .collect();
    if paths.is_empty() {
        return Ok((
            serde_json::json!({ "type": "cancel_file_chooser", "chooserId": request.chooser_id }),
            0,
        ));
    }
    if paths.len() > 1 && !request.multiple {
        return Err(crate::tr!(
            "La pagina accetta un solo file",
            "The page accepts a single file"
        )
        .to_string());
    }
    for path in &paths {
        if path.trim().is_empty() || !std::path::Path::new(path).is_absolute() {
            return Err(crate::tr!(
                format!("Percorso non assoluto rifiutato: {}", path),
                format!("Non-absolute path refused: {}", path)
            )
            .to_string());
        }
    }
    let count = paths.len();
    Ok((
        serde_json::json!({
            "type": "authorize_upload",
            "chooserId": request.chooser_id,
            "paths": paths,
        }),
        count,
    ))
}

/// Decodifica un messaggio binario WebSocket nel formato BLF1.
pub fn decode_binary_frame(data: &[u8]) -> Option<(BrowserFrameMeta, Vec<u8>)> {
    if data.len() < 8 {
        return None;
    }
    if &data[0..4] != BLF1_MAGIC {
        return None;
    }
    let meta_len = u32::from_be_bytes([data[4], data[5], data[6], data[7]]) as usize;
    if 8 + meta_len > data.len() {
        return None;
    }
    let meta_bytes = &data[8..8 + meta_len];
    let meta: BrowserFrameMeta = serde_json::from_slice(meta_bytes).ok()?;
    let image_bytes = data[8 + meta_len..].to_vec();
    Some((meta, image_bytes))
}

/// Codifica un messaggio binario nel formato BLF1.
pub fn encode_binary_frame(meta: &BrowserFrameMeta, image: &[u8]) -> Option<Vec<u8>> {
    let meta_bytes = serde_json::to_vec(meta).ok()?;
    let meta_len = meta_bytes.len() as u32;
    let total_len = 8 + meta_bytes.len() + image.len();
    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(BLF1_MAGIC);
    out.extend_from_slice(&meta_len.to_be_bytes());
    out.extend_from_slice(&meta_bytes);
    out.extend_from_slice(image);
    Some(out)
}

/// Valida che l'endpoint sia strettamente un WebSocket non cifrato su loopback.
pub fn is_loopback_endpoint(endpoint: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(endpoint) else {
        return false;
    };
    if url.scheme() != "ws" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    host == "127.0.0.1" || host == "localhost" || host == "[::1]" || host == "::1"
}

/// Rimuove credenziali da un URL (user:pass@ -> [REDACTED]@)
pub fn redact_url_credentials(url_str: &str) -> String {
    if !url_str.contains('@') || !url_str.contains("://") {
        return url_str.to_string();
    }
    if let Ok(mut parsed) = reqwest::Url::parse(url_str) {
        if !parsed.username().is_empty() || parsed.password().is_some() {
            let _ = parsed.set_username("[REDACTED]");
            let _ = parsed.set_password(None);
            return parsed.to_string().replace("%5BREDACTED%5D@", "[REDACTED]@");
        }
    }
    if let Some(idx_proto) = url_str.find("://") {
        let after_proto = &url_str[idx_proto + 3..];
        if let Some(idx_at) = after_proto.find('@') {
            return format!(
                "{}://[REDACTED]@{}",
                &url_str[..idx_proto],
                &after_proto[idx_at + 1..]
            );
        }
    }
    url_str.to_string()
}

/// Maschera token, password e authorization headers in stringhe arbitrarie.
///
/// La ricerca di `bearer ` e' case-insensitive ASCII e lavora sugli stessi byte
/// che vengono affettati: calcolare l'indice su `to_lowercase()` lo disallinea
/// per i caratteri la cui minuscola cambia lunghezza (`U+0130` -> `i` + `U+0307`)
/// e qui il testo arriva dalla pagina remota (dialoghi, console, rete), quindi
/// un `alert()` costruito ad arte diventerebbe un panic e - con `panic = "abort"`
/// nel profilo release - la terminazione dell'intero processo Studio.
pub fn redact_sensitive_string(text: &str) -> String {
    const NEEDLE: &[u8] = b"bearer ";
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;

    while cursor < bytes.len() {
        let Some(offset) = bytes[cursor..]
            .windows(NEEDLE.len())
            .position(|window| window.eq_ignore_ascii_case(NEEDLE))
        else {
            break;
        };
        // I sette byte riconosciuti sono ASCII: nessun byte di continuazione
        // UTF-8 puo' valere come lettera ASCII, quindi gli estremi calcolati
        // cadono sempre su un confine di carattere.
        let prefix_end = cursor + offset + NEEDLE.len();
        let token_end = text[prefix_end..]
            .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
            .map_or(text.len(), |idx| prefix_end + idx);

        out.push_str(&text[cursor..prefix_end]);
        if token_end > prefix_end {
            out.push_str("[REDACTED]");
        }
        cursor = token_end;
    }

    out.push_str(&text[cursor..]);
    redact_url_credentials(&out)
}

/// Sanitizza il JSON dello stato tab rimuovendo credenziali dagli URL
pub fn sanitize_tab_state(state: &mut serde_json::Value) {
    if let Some(obj) = state.as_object_mut() {
        if let Some(url_val) = obj.get_mut("url") {
            if let Some(url_str) = url_val.as_str() {
                *url_val = serde_json::Value::String(redact_url_credentials(url_str));
            }
        }
    }
}

const SENSITIVE_HEADERS: &[&str] = &[
    "authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "proxy-authorization",
    "sec-websocket-key",
    "x-auth-token",
];

/// Sanitizza il JSON di un log console mascherando segreti, token e credenziali
pub fn sanitize_console_entry(entry: &mut serde_json::Value) {
    if let Some(obj) = entry.as_object_mut() {
        if let Some(text_val) = obj.get_mut("text") {
            if let Some(text_str) = text_val.as_str() {
                *text_val = serde_json::Value::String(redact_sensitive_string(text_str));
            }
        }
        if let Some(url_val) = obj.get_mut("url") {
            if let Some(url_str) = url_val.as_str() {
                *url_val = serde_json::Value::String(redact_url_credentials(url_str));
            }
        }
        if let Some(stack_val) = obj.get_mut("stackTrace") {
            if let Some(stack_str) = stack_val.as_str() {
                *stack_val = serde_json::Value::String(redact_sensitive_string(stack_str));
            }
        }
    }
}

/// Sanitizza il JSON di una richiesta/risposta di rete mascherando URL, header e secret
pub fn sanitize_network_entry(entry: &mut serde_json::Value) {
    if let Some(obj) = entry.as_object_mut() {
        if let Some(url_val) = obj.get_mut("url") {
            if let Some(url_str) = url_val.as_str() {
                *url_val = serde_json::Value::String(redact_url_credentials(url_str));
            }
        }
        if let Some(headers_val) = obj.get_mut("headers") {
            if let Some(headers_obj) = headers_val.as_object_mut() {
                for (key, val) in headers_obj.iter_mut() {
                    let lower_key = key.to_lowercase();
                    if SENSITIVE_HEADERS.contains(&lower_key.as_str()) {
                        *val = serde_json::Value::String("[REDACTED]".to_string());
                    }
                }
            }
        }
        if let Some(err_val) = obj.get_mut("errorText") {
            if let Some(err_str) = err_val.as_str() {
                *err_val = serde_json::Value::String(redact_sensitive_string(err_str));
            }
        }
        if let Some(body_val) = obj.get_mut("body") {
            if let Some(body_str) = body_val.as_str() {
                *body_val = serde_json::Value::String(redact_sensitive_string(body_str));
            }
        }
    }
}

/// Sanitizza il JSON di una voce timeline azioni
pub fn sanitize_action_entry(entry: &mut serde_json::Value) {
    if let Some(obj) = entry.as_object_mut() {
        if let Some(label_val) = obj.get_mut("label") {
            if let Some(label_str) = label_val.as_str() {
                *label_val = serde_json::Value::String(redact_sensitive_string(label_str));
            }
        }
        if let Some(det_val) = obj.get_mut("details") {
            if let Some(det_str) = det_val.as_str() {
                *det_val = serde_json::Value::String(redact_sensitive_string(det_str));
            }
        }
    }
}

/// Sanitizza il JSON di un elemento ispezionato
pub fn sanitize_inspected_element(element: &mut serde_json::Value) {
    if let Some(obj) = element.as_object_mut() {
        if let Some(text_val) = obj.get_mut("text") {
            if let Some(text_str) = text_val.as_str() {
                *text_val = serde_json::Value::String(redact_sensitive_string(text_str));
            }
        }
        if let Some(acc_val) = obj.get_mut("accessibleName") {
            if let Some(acc_str) = acc_val.as_str() {
                *acc_val = serde_json::Value::String(redact_sensitive_string(acc_str));
            }
        }
    }
}

/// Applica una redazione a ogni campo testuale indicato di un oggetto JSON.
fn redact_fields(value: &mut serde_json::Value, fields: &[&str], strip_credentials: bool) {
    let Some(obj) = value.as_object_mut() else {
        return;
    };
    for field in fields {
        let Some(field_val) = obj.get_mut(*field) else {
            continue;
        };
        let Some(text) = field_val.as_str() else {
            continue;
        };
        let cleaned = if strip_credentials {
            redact_sensitive_string(&redact_url_credentials(text))
        } else {
            redact_sensitive_string(text)
        };
        *field_val = serde_json::Value::String(cleaned);
    }
}

/// Sanitizza lo stato di un dialogo JS: il testo lo controlla la pagina.
pub fn sanitize_dialog_state(dialog: &mut serde_json::Value) {
    redact_fields(dialog, &["url"], true);
    redact_fields(
        dialog,
        &["message", "defaultPrompt", "promptText", "error"],
        false,
    );
}

/// Sanitizza lo stato di un download: URL e nome file arrivano dalla pagina.
pub fn sanitize_download_state(download: &mut serde_json::Value) {
    redact_fields(download, &["url", "origin"], true);
    redact_fields(download, &["suggestedFilename", "error"], false);
}

/// Sanitizza lo stato di un selettore file: restano solo i nomi base.
pub fn sanitize_file_chooser_state(chooser: &mut serde_json::Value) {
    redact_fields(chooser, &["origin", "url"], true);
    redact_fields(chooser, &["error"], false);
}

/// Sanitizza lo stato di una capability: l'origine arriva dalla pagina.
pub fn sanitize_capability_state(capability: &mut serde_json::Value) {
    redact_fields(capability, &["origin"], true);
    redact_fields(capability, &["error"], false);
}

/// Sanitizza lo stato di una registrazione locale.
pub fn sanitize_recording_state(recording: &mut serde_json::Value) {
    redact_fields(recording, &["error"], false);
}

/// Distingue gli errori che invalidano il canale da quelli della singola azione.
///
/// Un `DIALOG_ALREADY_SETTLED` o un `DOWNLOAD_NOT_ALLOWED` riguardano il comando
/// appena inviato: chiudere il loop su questi codici abbatterebbe lo stream e
/// costringerebbe a un giro completo di riconnessione con ticket nuovo.
pub fn is_fatal_error_code(code: &str) -> bool {
    matches!(
        code,
        "BROWSER_LIVE_UNAVAILABLE"
            | "BROWSER_LIVE_NOT_NEGOTIATED"
            | "TICKET_INVALID"
            | "TICKET_EXPIRED"
            | "TICKET_ALREADY_REDEEMED"
            | "TICKET_IDENTITY_MISMATCH"
            | "ENDPOINT_NOT_LOOPBACK"
            | "SESSION_NOT_FOUND"
            | "TAB_NOT_FOUND"
            | "RELAY_REVOKED"
            | "STREAM_ERROR"
    )
}

struct ActiveSession {
    stop_tx: oneshot::Sender<()>,
    msg_tx: mpsc::Sender<Message>,
    /// Finestra che ha aperto il canale: alla sua ricarica il `Channel` muore.
    owner: String,
}

pub struct BrowserLiveManager {
    sessions: Arc<Mutex<HashMap<u64, ActiveSession>>>,
    next_id: AtomicU64,
    uploads: Arc<UploadRegistry>,
}

impl Default for BrowserLiveManager {
    fn default() -> Self {
        Self::new()
    }
}

impl BrowserLiveManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            uploads: Arc::new(UploadRegistry::default()),
        }
    }

    pub fn send_message(&self, session_id: u64, msg: Message) -> Result<(), String> {
        let lock = self.sessions.lock();
        if let Some(session) = lock.get(&session_id) {
            session.msg_tx.try_send(msg).map_err(|e| {
                crate::tr!(
                    format!("Invio messaggio fallito: {}", e),
                    format!("Sending the message failed: {}", e)
                )
            })?;
            Ok(())
        } else {
            Err(crate::tr!(
                format!("Sessione live {} non trovata", session_id),
                format!("Live session {} not found", session_id)
            ))
        }
    }

    /// Chiude i canali live aperti da una WebView che si sta ricaricando
    /// (S8-12): il suo `Channel` non ha piu' nessuno in ascolto.
    pub fn detach_window(&self, label: &str) -> usize {
        let mut lock = self.sessions.lock();
        let ids: Vec<u64> = lock
            .iter()
            .filter(|(_, session)| session.owner == label)
            .map(|(id, _)| *id)
            .collect();
        for id in &ids {
            if let Some(session) = lock.remove(id) {
                let _ = session.stop_tx.send(());
            }
            self.uploads.remove(*id);
        }
        ids.len()
    }
}

/// Connette Studio al canale loopback live della tab specificata usando il ticket monouso.
#[tauri::command]
pub async fn browser_live_connect(
    _app: AppHandle,
    endpoint: String,
    token: String,
    identity: BrowserSessionIdentity,
    on_event: Channel<BrowserLiveEvent>,
    webview: tauri::Webview,
    manager: State<'_, BrowserLiveManager>,
) -> Result<u64, String> {
    if !is_loopback_endpoint(&endpoint) {
        return Err(crate::tr!(
            format!("Endpoint non loopback rifiutato: {}", endpoint),
            format!("Non-loopback endpoint refused: {}", endpoint)
        ));
    }

    let session_id = manager.next_id.fetch_add(1, Ordering::SeqCst);
    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
    let (msg_tx, mut msg_rx) = mpsc::channel::<Message>(128);

    {
        let mut lock = manager.sessions.lock();
        if lock.len() >= 32 {
            return Err(crate::tr!(
                "Limite massimo di 32 sessioni live simultanee raggiunto",
                "Maximum of 32 simultaneous live sessions reached"
            )
            .to_string());
        }
        lock.insert(session_id, ActiveSession { stop_tx, msg_tx, owner: webview.label().to_owned() });
    }

    let _ = on_event.send(BrowserLiveEvent::Connecting);

    let identity_clone = identity.clone();
    let sessions_map = manager.sessions.clone();
    let uploads_map = manager.uploads.clone();

    tokio::spawn(async move {
        // Ultima URL vista sul canale: l'origine della richiesta di caricamento
        // la usa quando il chooser non la dichiara da solo.
        let mut current_url = String::new();
        let connect_result = connect_async(&endpoint).await;
        let (mut ws_stream, _) = match connect_result {
            Ok(pair) => pair,
            Err(err) => {
                let _ = on_event.send(BrowserLiveEvent::Error {
                    code: "BROWSER_LIVE_UNAVAILABLE".to_string(),
                    message: redact_sensitive_string(&crate::tr!(
                        format!("Connessione WebSocket fallita: {}", err),
                        format!("WebSocket connection failed: {}", err)
                    )),
                });
                let _ = on_event.send(BrowserLiveEvent::Disconnected);
                sessions_map.lock().remove(&session_id);
                return;
            }
        };

        // Invia riscatto del ticket monouso
        let redeem_msg = serde_json::json!({
            "type": "redeem",
            "token": token,
            "identity": identity_clone
        });
        if let Err(err) = ws_stream
            .send(Message::Text(redeem_msg.to_string().into()))
            .await
        {
            let _ = on_event.send(BrowserLiveEvent::Error {
                code: "TICKET_INVALID".to_string(),
                message: redact_sensitive_string(&crate::tr!(
                    format!("Invio ticket fallito: {}", err),
                    format!("Sending the ticket failed: {}", err)
                )),
            });
            let _ = on_event.send(BrowserLiveEvent::Disconnected);
            sessions_map.lock().remove(&session_id);
            return;
        }

        loop {
            tokio::select! {
                _ = &mut stop_rx => {
                    let _ = ws_stream.close(None).await;
                    break;
                }
                Some(outbound) = msg_rx.recv() => {
                    if let Err(err) = ws_stream.send(outbound).await {
                        let _ = on_event.send(BrowserLiveEvent::Error {
                            code: "STREAM_ERROR".to_string(),
                            message: redact_sensitive_string(&crate::tr!(
                                format!("Errore invio messaggio client: {}", err),
                                format!("Error sending the client message: {}", err)
                            )),
                        });
                        break;
                    }
                }
                msg_opt = ws_stream.next() => {
                    let Some(msg_res) = msg_opt else {
                        break;
                    };
                    let msg = match msg_res {
                        Ok(m) => m,
                        Err(err) => {
                            let _ = on_event.send(BrowserLiveEvent::Error {
                                code: "STREAM_ERROR".to_string(),
                                message: redact_sensitive_string(&crate::tr!(
                                    format!("Errore stream WebSocket: {}", err),
                                    format!("WebSocket stream error: {}", err)
                                )),
                            });
                            break;
                        }
                    };

                    match msg {
                        Message::Binary(bin) => {
                            if let Some((meta, image_bytes)) = decode_binary_frame(&bin) {
                                let seq = meta.sequence;
                                let image_base64 = base64::engine::general_purpose::STANDARD.encode(&image_bytes);
                                let _ = on_event.send(BrowserLiveEvent::Frame { meta, image_base64 });

                                // Backpressure: invia ack al runtime per segnalare ricezione
                                let ack_msg = serde_json::json!({
                                    "type": "ack",
                                    "sequence": seq
                                });
                                let _ = ws_stream.send(Message::Text(ack_msg.to_string().into())).await;
                            }
                        }
                        Message::Text(text) => {
                            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                                if let Some(kind) = val.get("type").and_then(|t| t.as_str()) {
                                    match kind {
                                        "redeemed" => {
                                            let identity_val: BrowserSessionIdentity = val.get("identity")
                                                .and_then(|id| serde_json::from_value(id.clone()).ok())
                                                .unwrap_or_else(|| identity_clone.clone());
                                            let mut state_val = val.get("state").cloned().unwrap_or(serde_json::Value::Null);
                                            sanitize_tab_state(&mut state_val);
                                            if let Some(url) = tab_state_url(&state_val) {
                                                current_url = url;
                                            }
                                            let _ = on_event.send(BrowserLiveEvent::Connected {
                                                identity: identity_val,
                                                state: state_val,
                                            });
                                        }
                                        "tab_state" => {
                                            if let Some(mut state) = val.get("state").cloned() {
                                                sanitize_tab_state(&mut state);
                                                if let Some(url) = tab_state_url(&state) {
                                                    // Navigare altrove chiude la richiesta: la
                                                    // pagina che ha aperto il file input non c'e'
                                                    // piu', quindi il chooser va annullato.
                                                    if !current_url.is_empty() && url != current_url {
                                                        if let Some(pending) = uploads_map.remove(session_id) {
                                                            let cancel = serde_json::json!({
                                                                "type": "cancel_file_chooser",
                                                                "chooserId": pending.chooser_id,
                                                            });
                                                            let _ = ws_stream
                                                                .send(Message::Text(cancel.to_string().into()))
                                                                .await;
                                                        }
                                                    }
                                                    current_url = url;
                                                }
                                                let _ = on_event.send(BrowserLiveEvent::TabState { state });
                                            }
                                        }
                                        "closed" => {
                                            let id: BrowserSessionIdentity = val.get("identity")
                                                .and_then(|i| serde_json::from_value(i.clone()).ok())
                                                .unwrap_or_else(|| identity_clone.clone());
                                            let reason = val.get("reason").and_then(|r| r.as_str()).unwrap_or("closed").to_string();
                                            let safe_reason = redact_sensitive_string(&reason);
                                            let _ = on_event.send(BrowserLiveEvent::Closed { identity: id, reason: safe_reason });
                                            break;
                                        }
                                        "error" => {
                                            let code = val.get("code").and_then(|c| c.as_str()).unwrap_or("ERROR").to_string();
                                            let message = val.get("message").and_then(|m| m.as_str()).unwrap_or("").to_string();
                                            let safe_message = redact_sensitive_string(&message);
                                            let fatal = is_fatal_error_code(&code);
                                            let _ = on_event.send(BrowserLiveEvent::Error { code, message: safe_message });
                                            if fatal {
                                                break;
                                            }
                                        }
                                        "inspected_element" => {
                                            if let Some(mut el) = val.get("element").cloned() {
                                                sanitize_inspected_element(&mut el);
                                                let _ = on_event.send(BrowserLiveEvent::InspectedElement { element: el });
                                            }
                                        }
                                        "console_entry" => {
                                            if let Some(mut entry) = val.get("entry").cloned() {
                                                sanitize_console_entry(&mut entry);
                                                let _ = on_event.send(BrowserLiveEvent::ConsoleEntry { entry });
                                            }
                                        }
                                        "network_entry" => {
                                            if let Some(mut entry) = val.get("entry").cloned() {
                                                sanitize_network_entry(&mut entry);
                                                let _ = on_event.send(BrowserLiveEvent::NetworkEntry { entry });
                                            }
                                        }
                                        "network_body_response" => {
                                            let req_id = val.get("requestId").and_then(|r| r.as_str()).unwrap_or("").to_string();
                                            let body = val.get("body").and_then(|b| b.as_str()).map(redact_sensitive_string);
                                            let error = val.get("error").and_then(|e| e.as_str()).map(redact_sensitive_string);
                                            let _ = on_event.send(BrowserLiveEvent::NetworkBodyResponse {
                                                request_id: req_id,
                                                body,
                                                error,
                                            });
                                        }
                                        "action_entry" => {
                                            if let Some(mut entry) = val.get("entry").cloned() {
                                                sanitize_action_entry(&mut entry);
                                                let _ = on_event.send(BrowserLiveEvent::ActionEntry { entry });
                                            }
                                        }
                                        "dialog_state" => {
                                            if let Some(mut dialog) = val.get("dialog").cloned() {
                                                sanitize_dialog_state(&mut dialog);
                                                let _ = on_event.send(BrowserLiveEvent::DialogState { dialog });
                                            }
                                        }
                                        "download_state" => {
                                            if let Some(mut download) = val.get("download").cloned() {
                                                sanitize_download_state(&mut download);
                                                let _ = on_event.send(BrowserLiveEvent::DownloadState { download });
                                            }
                                        }
                                        "file_chooser_state" => {
                                            if let Some(mut chooser) = val.get("chooser").cloned() {
                                                sanitize_file_chooser_state(&mut chooser);
                                                let chooser_id = chooser
                                                    .get("chooserId")
                                                    .and_then(|id| id.as_str())
                                                    .unwrap_or_default()
                                                    .to_string();
                                                let status = chooser
                                                    .get("status")
                                                    .and_then(|status| status.as_str())
                                                    .unwrap_or_default();
                                                if !chooser_id.is_empty() && status == "pending-choice" {
                                                    let request = UploadRequest {
                                                        session_id,
                                                        origin: chooser_origin(&chooser)
                                                            .unwrap_or_else(|| current_url.clone()),
                                                        accept: chooser_accept(&chooser),
                                                        multiple: chooser
                                                            .get("mode")
                                                            .and_then(|mode| mode.as_str())
                                                            == Some("multiple"),
                                                        chooser_id: chooser_id.clone(),
                                                    };
                                                    // La vista tiene una sola richiesta: la
                                                    // precedente, se diversa, si annulla.
                                                    let previous = uploads_map.insert(request.clone());
                                                    let replaced = previous
                                                        .as_ref()
                                                        .filter(|old| old.chooser_id != request.chooser_id);
                                                    if let Some(old) = replaced {
                                                        let cancel = serde_json::json!({
                                                            "type": "cancel_file_chooser",
                                                            "chooserId": old.chooser_id,
                                                        });
                                                        let _ = ws_stream
                                                            .send(Message::Text(cancel.to_string().into()))
                                                            .await;
                                                    }
                                                    if previous
                                                        .as_ref()
                                                        .map(|old| old.chooser_id != request.chooser_id)
                                                        .unwrap_or(true)
                                                    {
                                                        let _ = on_event.send(BrowserLiveEvent::UploadRequest {
                                                            session_id: request.session_id,
                                                            chooser_id: request.chooser_id,
                                                            origin: request.origin,
                                                            accept: request.accept,
                                                            multiple: request.multiple,
                                                        });
                                                    }
                                                } else if !chooser_id.is_empty() {
                                                    uploads_map.drop_chooser(session_id, &chooser_id);
                                                }
                                                let _ = on_event.send(BrowserLiveEvent::FileChooserState { chooser });
                                            }
                                        }
                                        "capability_state" => {
                                            if let Some(mut capability) = val.get("capability").cloned() {
                                                sanitize_capability_state(&mut capability);
                                                let _ = on_event.send(BrowserLiveEvent::CapabilityState { capability });
                                            }
                                        }
                                        "recording_state" => {
                                            if let Some(mut recording) = val.get("recording").cloned() {
                                                sanitize_recording_state(&mut recording);
                                                let _ = on_event.send(BrowserLiveEvent::RecordingState { recording });
                                            }
                                        }
                                        "pong" => {}
                                        _ => {}
                                    }
                                }
                            }
                        }
                        Message::Close(_) => {
                            break;
                        }
                        _ => {}
                    }
                }
            }
        }

        sessions_map.lock().remove(&session_id);
        uploads_map.remove(session_id);
        let _ = on_event.send(BrowserLiveEvent::Disconnected);
    });

    Ok(session_id)
}

/// Messaggi che possono nascere solo qui nel backend, mai nel webview.
///
/// `authorize_upload` porta percorsi del filesystem: l'unico produttore
/// legittimo e' `browser_live_pick_upload_files`, dopo che l'utente ha scelto
/// nello sfogliatore agganciato alla vista browser. Accettarlo dal webview
/// renderebbe falsa quella garanzia.
const BACKEND_ONLY_MESSAGE_TYPES: &[&str] = &["authorize_upload"];

/// Invia un messaggio di controllo JSON al server live (takeover, input, return_control, set_privacy, etc.).
#[tauri::command]
pub async fn browser_live_send_message(
    session_id: u64,
    message: serde_json::Value,
    manager: State<'_, BrowserLiveManager>,
) -> Result<(), String> {
    if let Some(kind) = message.get("type").and_then(|t| t.as_str()) {
        if BACKEND_ONLY_MESSAGE_TYPES.contains(&kind) {
            return Err(crate::tr!(
                format!("Messaggio '{kind}' consentito solo allo sfogliatore di Studio"),
                format!("Message '{kind}' is only allowed from the Studio file browser")
            ));
        }
    }
    manager.send_message(session_id, Message::Text(message.to_string().into()))
}

/// Chiude la richiesta di caricamento con i percorsi scelti nello sfogliatore.
///
/// Il selettore del sistema non si apre piu': la finestra mostra il pannello
/// agganciato alla vista browser, e qui arrivano solo i percorsi che l'utente
/// ha scelto. Il messaggio `authorize_upload` nasce in questo comando, quindi
/// l'unico punto in cui un percorso del filesystem entra nel canale live resta
/// la scelta esplicita dell'utente; nessun comando concede accesso generico al
/// filesystem al browser gestito. Elenco vuoto = Annulla: il chooser della
/// pagina si chiude con zero file invece di restare pendente.
#[tauri::command]
pub fn browser_live_pick_upload_files(
    session_id: u64,
    chooser_id: String,
    paths: Vec<String>,
    manager: State<'_, BrowserLiveManager>,
) -> Result<usize, String> {
    let request = manager.uploads.take(session_id, &chooser_id)?;
    let (message, count) = match upload_reply(&request, paths) {
        Ok(reply) => reply,
        Err(error) => {
            // Risposta rifiutata: la richiesta resta aperta per riprovare.
            manager.uploads.insert(request);
            return Err(error);
        }
    };
    manager.send_message(session_id, Message::Text(message.to_string().into()))?;
    Ok(count)
}

/// Disconnette un canale live attivo.
#[tauri::command]
pub async fn browser_live_disconnect(
    session_id: u64,
    manager: State<'_, BrowserLiveManager>,
) -> Result<(), String> {
    if let Some(session) = manager.sessions.lock().remove(&session_id) {
        let _ = session.stop_tx.send(());
    }
    manager.uploads.remove(session_id);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_loopback_endpoint_validation() {
        assert!(is_loopback_endpoint("ws://127.0.0.1:54321/browser-live"));
        assert!(is_loopback_endpoint("ws://localhost:54321/browser-live"));
        assert!(is_loopback_endpoint("ws://[::1]:54321/browser-live"));

        assert!(!is_loopback_endpoint("wss://127.0.0.1:54321/browser-live"));
        assert!(!is_loopback_endpoint("ws://192.168.1.5:54321/browser-live"));
        assert!(!is_loopback_endpoint("ws://example.com/browser-live"));
        assert!(!is_loopback_endpoint("http://127.0.0.1:54321/browser-live"));
        assert!(!is_loopback_endpoint("invalid"));
    }

    #[test]
    fn test_binary_frame_roundtrip() {
        let meta = BrowserFrameMeta {
            sequence: 1,
            browser_session_id: "managed-proj".to_string(),
            tab_id: "chat-1::main".to_string(),
            timestamp_ms: 1725350000000.0,
            viewport_width: 1280.0,
            viewport_height: 800.0,
            device_scale_factor: 1.0,
            scroll_x: 0.0,
            scroll_y: 0.0,
            control_epoch: 0,
            privacy: "normal".to_string(),
            mime_type: "image/jpeg".to_string(),
        };
        let image = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46];

        let encoded = encode_binary_frame(&meta, &image).expect("encoding failed");
        assert!(encoded.len() > image.len() + 8);

        let (decoded_meta, decoded_image) = decode_binary_frame(&encoded).expect("decoding failed");
        assert_eq!(decoded_meta, meta);
        assert_eq!(decoded_image, image);
    }

    #[test]
    fn test_binary_frame_corrupt_magic() {
        let data = vec![0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
        assert!(decode_binary_frame(&data).is_none());
    }

    #[test]
    fn test_manager_send_message_lifecycle() {
        let manager = BrowserLiveManager::new();
        // Session not found error
        let res = manager.send_message(999, Message::Text("{\"type\":\"ping\"}".into()));
        assert!(res.is_err());

        // Register mock session
        let (stop_tx, _) = oneshot::channel::<()>();
        let (msg_tx, mut msg_rx) = mpsc::channel::<Message>(128);
        manager
            .sessions
            .lock()
            .insert(1, ActiveSession { stop_tx, msg_tx, owner: "main".into() });

        let send_res = manager.send_message(
            1,
            Message::Text("{\"type\":\"takeover\",\"expectedEpoch\":0}".into()),
        );
        assert!(send_res.is_ok());

        let received = msg_rx.try_recv().expect("message should be in channel");
        match received {
            Message::Text(t) => assert!(t.contains("takeover")),
            _ => panic!("Expected text message"),
        }

        // Alla ricarica della finestra il canale va chiuso: il `Channel` di
        // quella WebView non ha piu' nessuno in ascolto (S8-12).
        assert_eq!(manager.detach_window("main"), 1);
        assert_eq!(manager.detach_window("main"), 0);
        assert!(manager.send_message(1, Message::Text("{}".into())).is_err());
    }

    fn pending_upload(session_id: u64, chooser_id: &str, multiple: bool) -> UploadRequest {
        UploadRequest {
            session_id,
            chooser_id: chooser_id.to_string(),
            origin: "http://localhost:5173".to_string(),
            accept: vec![".pdf".to_string()],
            multiple,
        }
    }

    fn absolute_path(name: &str) -> String {
        std::env::temp_dir()
            .join(name)
            .to_string_lossy()
            .to_string()
    }

    #[test]
    fn upload_empty_answer_completes_chooser_with_no_files() {
        let registry = UploadRegistry::default();
        registry.insert(pending_upload(7, "chooser-1", false));
        let request = registry.take(7, "chooser-1").expect("richiesta in attesa");

        let (message, count) = upload_reply(&request, Vec::new()).expect("risposta valida");
        assert_eq!(count, 0);
        assert_eq!(message["type"], "cancel_file_chooser");
        assert_eq!(message["chooserId"], "chooser-1");

        // Una seconda risposta non trova piu' nulla: il chooser e' gia' chiuso.
        assert!(registry.take(7, "chooser-1").is_err());
    }

    #[test]
    fn upload_multiple_answer_authorizes_every_chosen_path() {
        let registry = UploadRegistry::default();
        registry.insert(pending_upload(7, "chooser-2", true));
        let request = registry.take(7, "chooser-2").expect("richiesta in attesa");
        let paths = vec![absolute_path("fattura.pdf"), absolute_path("logo.pdf")];

        let (message, count) = upload_reply(&request, paths.clone()).expect("risposta valida");
        assert_eq!(count, 2);
        assert_eq!(message["type"], "authorize_upload");
        assert_eq!(message["chooserId"], "chooser-2");
        assert_eq!(message["paths"], serde_json::json!(paths));
    }

    #[test]
    fn upload_single_chooser_refuses_more_than_one_path() {
        let request = pending_upload(7, "chooser-3", false);
        let paths = vec![absolute_path("a.pdf"), absolute_path("b.pdf")];
        assert!(upload_reply(&request, paths).is_err());
    }

    #[test]
    fn upload_unknown_chooser_id_is_rejected() {
        let registry = UploadRegistry::default();
        registry.insert(pending_upload(7, "chooser-4", false));

        assert!(registry.take(7, "chooser-unknown").is_err());
        // Il rifiuto non consuma la richiesta vera.
        assert!(registry.take(7, "chooser-4").is_ok());
    }

    #[test]
    fn upload_answer_for_another_session_is_rejected() {
        let registry = UploadRegistry::default();
        registry.insert(pending_upload(7, "chooser-5", false));

        assert!(registry.take(8, "chooser-5").is_err());
        // La vista giusta conserva la sua richiesta.
        assert!(registry.take(7, "chooser-5").is_ok());
    }

    #[test]
    fn upload_registry_keeps_one_request_per_view() {
        let registry = UploadRegistry::default();
        assert!(registry.insert(pending_upload(7, "first", false)).is_none());
        let previous = registry.insert(pending_upload(7, "second", true));
        assert_eq!(
            previous.map(|request| request.chooser_id),
            Some("first".into())
        );
        assert!(registry.take(7, "first").is_err());
        assert!(registry.take(7, "second").is_ok());
    }

    #[test]
    fn upload_chooser_origin_and_accept_are_sanitized() {
        let chooser = serde_json::json!({
            "origin": "https://user:SuperSecretPassword@example.com/api?token=1",
            "accept": [".pdf", "image/*"],
        });
        let origin = chooser_origin(&chooser).expect("origine presente");
        assert!(!origin.contains("SuperSecretPassword"));
        assert!(origin.contains("example.com"));
        assert_eq!(chooser_accept(&chooser), vec![".pdf", "image/*"]);
    }

    #[test]
    fn upload_relative_path_is_rejected() {
        let request = pending_upload(7, "chooser-6", true);
        assert!(upload_reply(&request, vec!["documenti/fattura.pdf".to_string()]).is_err());
    }

    #[test]
    fn upload_request_event_ids_are_camel_case() {
        let event = BrowserLiveEvent::UploadRequest {
            session_id: 3,
            chooser_id: "chooser-7".to_string(),
            origin: "http://localhost:5173".to_string(),
            accept: vec![".pdf".to_string()],
            multiple: false,
        };
        let value = serde_json::to_value(&event).expect("evento serializzabile");
        assert_eq!(value["type"], "upload_request");
        assert_eq!(value["sessionId"], 3);
        assert_eq!(value["chooserId"], "chooser-7");
        assert_eq!(value["accept"], serde_json::json!([".pdf"]));
        assert_eq!(value["multiple"], false);
    }

    #[test]
    fn test_redact_url_credentials() {
        let url = "https://user:SuperSecretPassword@example.com/api?query=1";
        let clean = redact_url_credentials(url);
        assert!(!clean.contains("SuperSecretPassword"));
        assert!(clean.contains("[REDACTED]"));
        assert!(clean.contains("example.com"));
    }

    #[test]
    fn test_redact_sensitive_string() {
        let text = "Failed to fetch: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyz from server";
        let clean = redact_sensitive_string(text);
        assert!(!clean.contains("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"));
        assert!(clean.contains("Bearer [REDACTED]"));
    }

    #[test]
    fn redazione_maschera_tutti_i_token_bearer_della_stringa() {
        let text = "Authorization: Bearer AAA111 poi retry con bearer BBB222 e fine";
        let clean = redact_sensitive_string(text);
        assert!(!clean.contains("AAA111"), "primo token in chiaro: {clean}");
        assert!(
            !clean.contains("BBB222"),
            "secondo token in chiaro: {clean}"
        );
        assert!(clean.contains("Bearer [REDACTED]"));
        assert!(clean.contains("bearer [REDACTED]"));
    }

    #[test]
    fn redazione_non_va_in_panic_su_maiuscole_unicode_dalla_pagina() {
        // `alert("\u{0130} Bearer ")`: la minuscola di U+0130 occupa un byte in
        // piu', quindi un indice calcolato sulla stringa minuscola cadrebbe
        // fuori dai limiti di quella originale.
        let mut dialog = serde_json::json!({
            "message": "\u{0130} Bearer ",
            "promptText": "\u{1E9E} bearer segreto",
        });
        sanitize_dialog_state(&mut dialog);
        assert_eq!(dialog["message"], "\u{0130} Bearer ");
        assert_eq!(dialog["promptText"], "\u{1E9E} bearer [REDACTED]");
    }

    #[test]
    fn test_sanitize_console_entry() {
        let mut entry = serde_json::json!({
            "id": "c1",
            "level": "error",
            "text": "Auth error with Bearer secret-token-12345",
            "url": "https://admin:pass123@app.local/bundle.js",
            "stackTrace": "Error: Bearer secret-token-12345\n at https://admin:pass123@app.local/bundle.js:12"
        });
        sanitize_console_entry(&mut entry);
        assert_eq!(entry["text"], "Auth error with Bearer [REDACTED]");
        assert_eq!(entry["url"], "https://[REDACTED]@app.local/bundle.js");
        assert!(entry["stackTrace"]
            .as_str()
            .unwrap()
            .contains("Bearer [REDACTED]"));
        assert!(entry["stackTrace"]
            .as_str()
            .unwrap()
            .contains("[REDACTED]@app.local"));
    }

    #[test]
    fn test_sanitize_network_entry() {
        let mut entry = serde_json::json!({
            "id": "n1",
            "url": "https://user:pass@api.test/v1/auth",
            "headers": {
                "Authorization": "Bearer token123",
                "Cookie": "session=secret",
                "Content-Type": "application/json"
            },
            "errorText": "Connection refused: Bearer errortoken",
            "body": "{\"secret\": \"Bearer bodytoken\"}"
        });
        sanitize_network_entry(&mut entry);
        assert_eq!(entry["url"], "https://[REDACTED]@api.test/v1/auth");
        assert_eq!(entry["headers"]["Authorization"], "[REDACTED]");
        assert_eq!(entry["headers"]["Cookie"], "[REDACTED]");
        assert_eq!(entry["headers"]["Content-Type"], "application/json");
        assert_eq!(entry["errorText"], "Connection refused: Bearer [REDACTED]");
        assert_eq!(entry["body"], "{\"secret\": \"Bearer [REDACTED]\"}");
    }

    #[test]
    fn test_sanitize_inspected_element() {
        let mut el = serde_json::json!({
            "tag": "button",
            "accessibleName": "Login with Bearer secret-token",
            "text": "User token: Bearer user-token"
        });
        sanitize_inspected_element(&mut el);
        assert_eq!(el["accessibleName"], "Login with Bearer [REDACTED]");
        assert_eq!(el["text"], "User token: Bearer [REDACTED]");
    }

    #[test]
    fn errori_per_azione_non_chiudono_il_canale_live() {
        // Il rifiuto di una singola azione non invalida ticket ne' stream.
        for code in [
            "DIALOG_ALREADY_SETTLED",
            "DIALOG_NOT_FOUND",
            "DOWNLOAD_NOT_ALLOWED",
            "UPLOAD_NOT_AUTHORIZED",
            "CONTROL_INTERRUPTED",
            "ORIGIN_NOT_ALLOWED",
            "RECORDING_NOT_ACTIVE",
        ] {
            assert!(
                !is_fatal_error_code(code),
                "{code} non deve chiudere il canale"
            );
        }
        for code in [
            "TICKET_EXPIRED",
            "TICKET_INVALID",
            "SESSION_NOT_FOUND",
            "RELAY_REVOKED",
        ] {
            assert!(is_fatal_error_code(code), "{code} deve chiudere il canale");
        }
    }
}
