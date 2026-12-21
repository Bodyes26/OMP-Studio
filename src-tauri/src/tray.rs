//! Vassoio temporaneo fra macchine (R-MI-98, S72).
//!
//! Il mittente copia i byte all'invio e li manda alla macchina destinataria,
//! che li tiene in memoria per al massimo 30 minuti e 25 MB complessivi. Il
//! contenuto non tocca mai un repository: il destinatario puo' ritirarlo,
//! salvarlo in una cartella scelta da lui (mai sovrascrivendo) o allegarlo
//! esplicitamente alla chat. Annullamento e scadenza liberano lo spazio.
//!
//! La logica pura (`TrayStore`) e' separata dai comandi Tauri e dal
//! collegamento, cosi' limiti, scadenza e permessi si provano senza rete.

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter};

/// Tetto complessivo del vassoio su ogni macchina (contenuti in arrivo piu'
/// invii ancora in attesa).
pub const TRAY_MAX_BYTES: usize = 25 * 1024 * 1024;
/// Scadenza di ogni contenuto, dall'invio o dal ritiro.
pub const TRAY_TTL_MS: u64 = 30 * 60 * 1000;

const HEADER_DESTINATION: &str = "x-studio-tray-destination";
const HEADER_NAME: &str = "x-studio-tray-name";
const HEADER_KIND: &str = "x-studio-tray-kind";
const HEADER_MIME: &str = "x-studio-tray-mime";
const AUTHENTICATED_PEER_HEADER: &str = "x-studio-authenticated-peer";

struct TrayMetadata<'a> {
    name: &'a str,
    kind: &'a str,
    mime_type: &'a str,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrayItemView {
    pub id: String,
    /// `incoming` per un contenuto ricevuto, `outgoing` per un invio in attesa.
    pub direction: String,
    /// Mittente per gli arrivi, destinatario per gli invii.
    pub peer_id: String,
    pub name: String,
    /// `file`, `snippet` o `photo`.
    pub kind: String,
    pub mime_type: String,
    pub size: u64,
    pub created_at: u64,
    pub expires_at: u64,
    /// `pending` o `taken` (solo per gli arrivi).
    pub status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TraySnapshot {
    pub items: Vec<TrayItemView>,
    pub total_bytes: u64,
    pub max_bytes: u64,
    pub ttl_ms: u64,
    pub now: u64,
}

struct Incoming {
    view: TrayItemView,
    sender_id: String,
    bytes: Vec<u8>,
}

#[derive(Clone)]
struct Outgoing {
    view: TrayItemView,
    recipient_id: String,
}

/// Stato del vassoio di questa macchina. Tutti i metodi prendono `now` per
/// essere deterministici nei test; nessuno tocca disco o rete.
#[derive(Default)]
pub struct TrayStore {
    incoming: HashMap<String, Incoming>,
    outgoing: HashMap<String, Outgoing>,
}

impl TrayStore {
    fn purge(&mut self, now: u64) {
        self.incoming.retain(|_, item| item.view.expires_at > now);
        self.outgoing.retain(|_, item| item.view.expires_at > now);
    }

    fn used_bytes(&self) -> usize {
        let incoming: usize = self.incoming.values().map(|item| item.bytes.len()).sum();
        // Un invio in attesa occupa la sua dimensione nel tetto anche se i byte
        // vivono gia' sull'altra macchina: il vassoio resta «25 MB complessivi».
        let outgoing: usize = self.outgoing.values().map(|item| item.view.size as usize).sum();
        incoming + outgoing
    }

    pub fn snapshot(&mut self, now: u64) -> TraySnapshot {
        self.purge(now);
        let mut items: Vec<TrayItemView> = self
            .incoming
            .values()
            .map(|item| item.view.clone())
            .chain(self.outgoing.values().map(|item| item.view.clone()))
            .collect();
        items.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.id.cmp(&b.id)));
        TraySnapshot {
            items,
            total_bytes: self.used_bytes() as u64,
            max_bytes: TRAY_MAX_BYTES as u64,
            ttl_ms: TRAY_TTL_MS,
            now,
        }
    }

    /// Controlla che ci sia posto per un nuovo contenuto prima di partire in rete.
    pub fn can_reserve(&mut self, size: usize, now: u64) -> Result<(), String> {
        self.purge(now);
        if size == 0 {
            return Err("tray_empty".into());
        }
        if size > TRAY_MAX_BYTES {
            return Err("tray_too_large".into());
        }
        if self.used_bytes() + size > TRAY_MAX_BYTES {
            return Err("tray_full".into());
        }
        Ok(())
    }

    fn put(
        &mut self,
        sender_id: &str,
        id: &str,
        TrayMetadata { name, kind, mime_type }: TrayMetadata<'_>,
        bytes: Vec<u8>,
        now: u64,
    ) -> Result<TrayItemView, String> {
        if !valid_peer(sender_id) {
            return Err("tray_unauthenticated".into());
        }
        if !valid_id(id) {
            return Err("tray_invalid_id".into());
        }
        let kind = validate_kind(kind)?;
        let name = sanitize_item_name(name)?;
        let mime_type = sanitize_mime(mime_type);
        self.can_reserve(bytes.len(), now)?;
        self.purge(now);
        if self.incoming.contains_key(id) || self.outgoing.contains_key(id) {
            return Err("tray_duplicate".into());
        }
        let size = bytes.len() as u64;
        let view = TrayItemView {
            id: id.to_owned(),
            direction: "incoming".into(),
            peer_id: sender_id.to_owned(),
            name,
            kind: kind.to_owned(),
            mime_type,
            size,
            created_at: now,
            expires_at: now.saturating_add(TRAY_TTL_MS),
            status: "pending".into(),
        };
        self.incoming.insert(
            id.to_owned(),
            Incoming {
                view: view.clone(),
                sender_id: sender_id.to_owned(),
                bytes,
            },
        );
        Ok(view)
    }

    fn add_outgoing(
        &mut self,
        recipient_id: &str,
        id: &str,
        TrayMetadata { name, kind, mime_type }: TrayMetadata<'_>,
        size: usize,
        now: u64,
    ) -> Result<TrayItemView, String> {
        if !valid_peer(recipient_id) {
            return Err("tray_invalid_destination".into());
        }
        if !valid_id(id) {
            return Err("tray_invalid_id".into());
        }
        let kind = validate_kind(kind)?;
        let name = sanitize_item_name(name)?;
        let mime_type = sanitize_mime(mime_type);
        self.can_reserve(size, now)?;
        self.purge(now);
        if self.incoming.contains_key(id) || self.outgoing.contains_key(id) {
            return Err("tray_duplicate".into());
        }
        let view = TrayItemView {
            id: id.to_owned(),
            direction: "outgoing".into(),
            peer_id: recipient_id.to_owned(),
            name,
            kind: kind.to_owned(),
            mime_type,
            size: size as u64,
            created_at: now,
            expires_at: now.saturating_add(TRAY_TTL_MS),
            status: "pending".into(),
        };
        self.outgoing.insert(
            id.to_owned(),
            Outgoing { view: view.clone(), recipient_id: recipient_id.to_owned() },
        );
        Ok(view)
    }

    /// Ritira un contenuto: i byte tornano una sola volta al chiamante ma la
    /// voce resta `taken` fino a scadenza, cosi' puo' essere salvata o allegata.
    pub fn take(&mut self, id: &str, now: u64) -> Result<(Vec<u8>, TrayItemView), String> {
        self.purge(now);
        let item = self.incoming.get_mut(id).ok_or_else(|| "tray_missing".to_string())?;
        if item.view.status == "pending" {
            item.view.status = "taken".into();
        }
        Ok((item.bytes.clone(), item.view.clone()))
    }

    pub fn outgoing_target(&mut self, id: &str, now: u64) -> Result<String, String> {
        self.purge(now);
        self.outgoing
            .get(id)
            .map(|item| item.recipient_id.clone())
            .ok_or_else(|| "tray_missing".to_string())
    }

    pub fn remove_outgoing(&mut self, id: &str) -> Result<TrayItemView, String> {
        self.outgoing.remove(id).map(|item| item.view).ok_or_else(|| "tray_missing".to_string())
    }

    /// Il mittente annulla il proprio invio: solo chi l'ha mandato e solo
    /// finche' il destinatario non l'ha ritirato. Dopo il ritiro il contenuto
    /// appartiene al destinatario fino a scadenza.
    pub fn cancel_incoming(&mut self, sender_id: &str, id: &str, now: u64) -> Result<TrayItemView, String> {
        self.purge(now);
        match self.incoming.get(id) {
            Some(item) if item.sender_id == sender_id && item.view.status == "pending" => {}
            Some(item) if item.sender_id == sender_id => return Err("tray_taken".into()),
            _ => return Err("tray_missing".into()),
        }
        self.incoming.remove(id).map(|item| item.view).ok_or_else(|| "tray_missing".to_string())
    }

    /// Esito comunicato dal destinatario al mittente: toglie l'invio in attesa
    /// solo se arriva proprio dalla macchina a cui era destinato.
    pub fn outcome(&mut self, recipient_id: &str, id: &str, _status: &str, now: u64) -> Result<(), String> {
        self.purge(now);
        let allowed = self.outgoing.get(id).is_some_and(|item| item.recipient_id == recipient_id);
        if !allowed {
            return Err("tray_missing".into());
        }
        self.outgoing.remove(id);
        Ok(())
    }

    /// Byte e nome per il salvataggio esplicito, senza consumare la voce.
    pub fn save_source(&mut self, id: &str, now: u64) -> Result<(Vec<u8>, String), String> {
        self.purge(now);
        let item = self.incoming.get(id).ok_or_else(|| "tray_missing".to_string())?;
        Ok((item.bytes.clone(), item.view.name.clone()))
    }

    /// Toglie un arrivo (salvato, allegato o scartato) e restituisce il mittente.
    pub fn remove_incoming(&mut self, id: &str, now: u64) -> Result<(String, TrayItemView), String> {
        self.purge(now);
        self.incoming
            .remove(id)
            .map(|item| (item.sender_id, item.view))
            .ok_or_else(|| "tray_missing".to_string())
    }
}

fn valid_peer(id: &str) -> bool {
    let id = id.trim();
    !id.is_empty() && id.len() <= 256 && !id.chars().any(|c| c.is_control())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn validate_kind(kind: &str) -> Result<&'static str, String> {
    match kind.trim() {
        "file" => Ok("file"),
        "snippet" => Ok("snippet"),
        "photo" => Ok("photo"),
        _ => Err("tray_invalid_kind".into()),
    }
}

fn sanitize_mime(mime: &str) -> String {
    let clean: String = mime
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect();
    if clean.is_empty() {
        "application/octet-stream".into()
    } else {
        clean
    }
}

/// Nome mostrato e usato per il salvataggio: mai separatori, `..` o controli.
pub(crate) fn sanitize_item_name(name: &str) -> Result<String, String> {
    let clean: String = name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(160)
        .collect();
    if clean.is_empty() || clean == "." || clean == ".." {
        return Err("tray_invalid_name".into());
    }
    if clean.contains('/') || clean.contains('\\') || clean.contains('\0') || clean.contains(':') {
        return Err("tray_invalid_name".into());
    }
    Ok(clean)
}

fn sanitize_save_name(name: &str) -> Result<String, String> {
    sanitize_item_name(name)
}

/// Scrive i byte solo se il file non esiste: nessuna sovrascrittura silenziosa.
fn save_new_file(directory: &Path, file_name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let name = sanitize_save_name(file_name)?;
    let meta = fs::metadata(directory).map_err(|_| "tray_invalid_destination".to_string())?;
    if !meta.is_dir() {
        return Err("tray_invalid_destination".into());
    }
    let base = directory
        .canonicalize()
        .map_err(|_| "tray_invalid_destination".to_string())?;
    let target = base.join(&name);
    if target.parent() != Some(base.as_path()) {
        return Err("tray_invalid_name".into());
    }
    let mut file = match OpenOptions::new().write(true).create_new(true).open(&target) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => return Err("tray_exists".into()),
        Err(error) => return Err(format!("tray_save_failed:{error}")),
    };
    if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&target);
        return Err(format!("tray_save_failed:{error}"));
    }
    Ok(target)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| u64::try_from(duration.as_millis()).ok())
        .unwrap_or(0)
}

static TRAY: LazyLock<Mutex<TrayStore>> = LazyLock::new(|| Mutex::new(TrayStore::default()));

fn emit_changed(app: &AppHandle) {
    let _ = app.emit_to("main", "tray:changed", ());
}

fn authenticated_peer(request: &Request<'_>) -> Result<String, String> {
    request
        .headers()
        .get(AUTHENTICATED_PEER_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "tray_unauthenticated".to_string())
}

fn percent_decode(raw: &str) -> Result<String, String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return Err("tray_invalid_header".into());
            }
            let high = (bytes[index + 1] as char).to_digit(16).ok_or_else(|| "tray_invalid_header".to_string())?;
            let low = (bytes[index + 2] as char).to_digit(16).ok_or_else(|| "tray_invalid_header".to_string())?;
            out.push((high * 16 + low) as u8);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "tray_invalid_header".into())
}

fn header_value(request: &Request<'_>, name: &str) -> Result<String, String> {
    let raw = request
        .headers()
        .get(name)
        .ok_or_else(|| "tray_invalid_header".to_string())?
        .to_str()
        .map_err(|_| "tray_invalid_header".to_string())?;
    percent_decode(raw)
}

fn header_plain(request: &Request<'_>, name: &str) -> Result<String, String> {
    let value = request
        .headers()
        .get(name)
        .ok_or_else(|| "tray_invalid_header".to_string())?
        .to_str()
        .map_err(|_| "tray_invalid_header".to_string())?
        .trim();
    if value.is_empty() {
        return Err("tray_invalid_header".into());
    }
    Ok(value.to_owned())
}

fn json_body(request: &Request<'_>) -> Result<Value, String> {
    match request.body() {
        InvokeBody::Json(value) => Ok(value.clone()),
        _ => Err("tray_body_expected".into()),
    }
}

fn spawn_outcome(app: AppHandle, peer_id: String, id: String, status: &'static str) {
    tokio::spawn(async move {
        let _ = crate::link::call_peer(&app, &peer_id, "tray_outcome", &json!({ "id": id, "status": status })).await;
    });
}

/// Invio locale (IPC grezzo): corpo = byte del contenuto; header percent-encoded
/// per destinazione, nome, tipo e MIME. I byte vengono copiati subito e
/// spediti alla macchina destinataria; qui resta solo la voce in attesa.
#[tauri::command]
pub async fn tray_send(app: AppHandle, request: Request<'_>) -> Result<TrayItemView, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("tray_body_expected".into());
    };
    let destination = percent_decode(header_plain(&request, HEADER_DESTINATION)?.as_str())?;
    let name = header_value(&request, HEADER_NAME)?;
    let kind = header_value(&request, HEADER_KIND)?;
    let mime_type = header_value(&request, HEADER_MIME)?;
    let size = bytes.len();
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();

    // Il controllo locale vale prima della rete; quello dell'arrivo resta
    // l'autorita' sul tetto della macchina destinataria.
    {
        let mut store = TRAY.lock();
        store.can_reserve(size, now)?;
        
    }
    let payload = json!({
        "id": id,
        "name": name,
        "kind": kind,
        "mimeType": mime_type,
        "size": size,
        "dataBase64": STANDARD.encode(bytes),
    });
    let reply = crate::link::call_peer(&app, &destination, "tray_put", &payload).await?;
    let remote = match reply {
        crate::link::PeerBody::Json(value) => value,
        _ => return Err("tray_bad_reply".into()),
    };
    let remote_view: TrayItemView = serde_json::from_value(remote).map_err(|_| "tray_bad_reply".to_string())?;
    if remote_view.id != id || remote_view.size != size as u64 {
        return Err("tray_bad_reply".into());
    }
    let added = {
        let mut store = TRAY.lock();
        store.add_outgoing(&destination, &id, TrayMetadata { name: &name, kind: &kind, mime_type: &mime_type }, size, now)
    };
    match added {
        Ok(view) => {
            emit_changed(&app);
            Ok(view)
        }
        Err(error) => {
            // Un invio concorrente puo' aver riempito il vassoio fra il
            // controllo e la risposta dell'altra macchina: si annulla la copia
            // remota invece di lasciarla senza traccia locale.
            let _ = crate::link::call_peer(&app, &destination, "tray_cancel_incoming", &json!({ "id": id })).await;
            Err(error)
        }
    }
}

/// Arrivo da un peer autenticato (`routed` + `files`): la macchina che riceve
/// tiene i byte in memoria e avvisa la propria finestra.
#[tauri::command]
pub async fn tray_put(app: AppHandle, request: Request<'_>) -> Result<TrayItemView, String> {
    let sender = authenticated_peer(&request)?;
    let value = json_body(&request)?;
    let id = value.get("id").and_then(Value::as_str).ok_or_else(|| "tray_invalid_id".to_string())?;
    let name = value.get("name").and_then(Value::as_str).ok_or_else(|| "tray_invalid_name".to_string())?;
    let kind = value.get("kind").and_then(Value::as_str).ok_or_else(|| "tray_invalid_kind".to_string())?;
    let mime_type = value.get("mimeType").and_then(Value::as_str).unwrap_or("application/octet-stream");
    let declared = value.get("size").and_then(Value::as_u64).ok_or_else(|| "tray_invalid_size".to_string())?;
    let encoded = value.get("dataBase64").and_then(Value::as_str).ok_or_else(|| "tray_invalid_data".to_string())?;
    let bytes = STANDARD.decode(encoded).map_err(|_| "tray_invalid_data".to_string())?;
    if declared != bytes.len() as u64 {
        return Err("tray_invalid_size".into());
    }
    let item = {
        let mut store = TRAY.lock();
        store.put(&sender, id, TrayMetadata { name, kind, mime_type }, bytes, now_ms())?
    };
    emit_changed(&app);
    Ok(item)
}

/// Annullamento chiesto dal mittente prima del ritiro (`routed` + `read`): la
/// voce esiste solo se il peer autenticato e' proprio chi l'ha inviata.
#[tauri::command]
pub async fn tray_cancel_incoming(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let sender = authenticated_peer(&request)?;
    let value = json_body(&request)?;
    let id = value.get("id").and_then(Value::as_str).ok_or_else(|| "tray_invalid_id".to_string())?;
    {
        let mut store = TRAY.lock();
        store.cancel_incoming(&sender, id, now_ms())?;
    }
    emit_changed(&app);
    Ok(())
}

/// Esito comunicato dal destinatario al mittente (`routed` + `read`): toglie
/// l'invio in attesa solo se arriva dalla macchina a cui era destinato.
#[tauri::command]
pub async fn tray_outcome(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let recipient = authenticated_peer(&request)?;
    let value = json_body(&request)?;
    let id = value.get("id").and_then(Value::as_str).ok_or_else(|| "tray_invalid_id".to_string())?;
    let status = value.get("status").and_then(Value::as_str).unwrap_or("taken");
    {
        let mut store = TRAY.lock();
        store.outcome(&recipient, id, status, now_ms())?;
    }
    emit_changed(&app);
    Ok(())
}

/// Fotografia del vassoio locale: arrivi ancora disponibili e invii in attesa.
#[tauri::command]
pub fn tray_snapshot() -> TraySnapshot {
    let mut store = TRAY.lock();
    store.snapshot(now_ms())
}

/// Ritiro locale: restituisce i byte grezzi e segna la voce come `taken`.
#[tauri::command]
pub async fn tray_take(app: AppHandle, id: String) -> Result<Response, String> {
    let (bytes, view) = {
        let mut store = TRAY.lock();
        store.take(&id, now_ms())?
    };
    emit_changed(&app);
    // Il mittente sa che il contenuto e' stato ritirato; se non risponde,
    // l'invio scade da solo. Il ritiro e' idempotente, quindi un secondo
    // ritiro per l'anteprima produce solo un esito gia' risolto.
    spawn_outcome(app, view.peer_id.clone(), view.id.clone(), "taken");
    Ok(Response::new(bytes))
}

/// Salvataggio esplicito in una cartella scelta dall'utente: nessuna
/// sovrascrittura, nessuna scrittura nel repository se non la sceglie lui.
#[tauri::command]
pub async fn tray_save(app: AppHandle, id: String, directory: String, file_name: String) -> Result<String, String> {
    let now = now_ms();
    let (bytes, _default_name) = {
        let mut store = TRAY.lock();
        store.save_source(&id, now)?
    };
    let saved = save_new_file(Path::new(directory.trim()), file_name.trim(), &bytes)?;
    let (sender, removed) = {
        let mut store = TRAY.lock();
        store.remove_incoming(&id, now)?
    };
    emit_changed(&app);
    spawn_outcome(app, sender, removed.id, "saved");
    Ok(saved.to_string_lossy().to_string())
}

/// Il destinatario ha allegato esplicitamente il contenuto alla chat: la voce
/// esce dal vassoio e il mittente riceve l'esito.
#[tauri::command]
pub async fn tray_attached(app: AppHandle, id: String) -> Result<(), String> {
    let now = now_ms();
    let (sender, removed) = {
        let mut store = TRAY.lock();
        store.remove_incoming(&id, now)?
    };
    emit_changed(&app);
    spawn_outcome(app, sender, removed.id, "attached");
    Ok(())
}

/// Il destinatario scarta un arrivo (o annulla un ritiro gia' fatto).
#[tauri::command]
pub async fn tray_discard(app: AppHandle, id: String) -> Result<(), String> {
    let now = now_ms();
    let (sender, removed) = {
        let mut store = TRAY.lock();
        store.remove_incoming(&id, now)?
    };
    emit_changed(&app);
    spawn_outcome(app, sender, removed.id, "cancelled");
    Ok(())
}

/// Annullamento locale di un proprio invio ancora in attesa. Se l'altra
/// macchina non e' raggiungibile la voce resta: non si finge un annullamento.
#[tauri::command]
pub async fn tray_cancel(app: AppHandle, id: String) -> Result<(), String> {
    let recipient = {
        let mut store = TRAY.lock();
        store.outgoing_target(&id, now_ms())?
    };
    match crate::link::call_peer(&app, &recipient, "tray_cancel_incoming", &json!({ "id": id })).await {
        Ok(_) => {}
        Err(error) if error == "tray_missing" || error == "tray_expired" => {}
        Err(error) => return Err(error),
    }
    {
        let mut store = TRAY.lock();
        let _ = store.remove_outgoing(&id);
    }
    emit_changed(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(store: &mut TrayStore, sender: &str, id: &str, bytes: Vec<u8>, now: u64) -> Result<TrayItemView, String> {
        store.put(sender, id, TrayMetadata { name: "app.css", kind: "file", mime_type: "text/css" }, bytes, now)
    }

    #[test]
    fn content_is_copied_at_send_and_taken_unchanged() {
        let mut store = TrayStore::default();
        let original = b"prima versione\n".to_vec();
        let view = put(&mut store, "mac", "id-1", original.clone(), 1_000).unwrap();
        assert_eq!(view.size, original.len() as u64);
        let (bytes, taken) = store.take("id-1", 2_000).unwrap();
        assert_eq!(bytes, original);
        assert_eq!(taken.status, "taken");
        // Ritiro idempotente finche' la voce non scade.
        let (again, _) = store.take("id-1", 3_000).unwrap();
        assert_eq!(again, original);
    }

    #[test]
    fn exact_limit_is_accepted_and_one_byte_more_is_refused() {
        let mut store = TrayStore::default();
        let exact = vec![7u8; TRAY_MAX_BYTES];
        assert!(put(&mut store, "mac", "max", exact, 10).is_ok());
        // Un secondo contenuto, anche minimo, supera il tetto complessivo.
        assert_eq!(put(&mut store, "mac", "over", vec![1], 10).unwrap_err(), "tray_full");
        let mut fresh = TrayStore::default();
        let over = vec![7u8; TRAY_MAX_BYTES + 1];
        assert_eq!(put(&mut fresh, "mac", "over", over, 10).unwrap_err(), "tray_too_large");
    }

    #[test]
    fn a_taken_item_still_occupies_space_until_it_expires_or_is_saved() {
        let mut store = TrayStore::default();
        assert!(put(&mut store, "mac", "one", vec![1; TRAY_MAX_BYTES], 0).is_ok());
        let _ = store.take("one", 1).unwrap();
        assert_eq!(put(&mut store, "mac", "two", vec![1], 1).unwrap_err(), "tray_full");
        // Dopo la scadenza lo spazio torna disponibile.
        assert!(put(&mut store, "mac", "two", vec![1], TRAY_TTL_MS).is_ok());
    }

    #[test]
    fn expiry_is_thirty_minutes_and_happens_without_reading_content() {
        let mut store = TrayStore::default();
        put(&mut store, "mac", "id-1", b"ciao".to_vec(), 100).unwrap();
        let before = store.snapshot(100 + TRAY_TTL_MS - 1);
        assert_eq!(before.items.len(), 1);
        assert_eq!(before.items[0].expires_at, 100 + TRAY_TTL_MS);
        let at = store.snapshot(100 + TRAY_TTL_MS);
        assert!(at.items.is_empty());
        assert_eq!(at.total_bytes, 0);
        assert_eq!(store.take("id-1", 100 + TRAY_TTL_MS).unwrap_err(), "tray_missing");
    }

    #[test]
    fn only_the_sender_can_cancel_its_own_incoming_item() {
        let mut store = TrayStore::default();
        put(&mut store, "mac", "id-1", b"ciao".to_vec(), 10).unwrap();
        assert_eq!(store.cancel_incoming("pc", "id-1", 20).unwrap_err(), "tray_missing");
        assert_eq!(store.cancel_incoming("mac", "id-1", 20).unwrap().id, "id-1");
        assert_eq!(store.take("id-1", 20).unwrap_err(), "tray_missing");

        // Dopo il ritiro l'annullamento del mittente non tocca piu' il contenuto.
        put(&mut store, "mac", "id-2", b"ciao".to_vec(), 30).unwrap();
        store.take("id-2", 31).unwrap();
        assert_eq!(store.cancel_incoming("mac", "id-2", 32).unwrap_err(), "tray_taken");
        assert_eq!(store.take("id-2", 32).unwrap().0, b"ciao");
    }

    #[test]
    fn an_outgoing_item_is_removed_only_by_its_recipient_outcome_or_cancel() {
        let mut store = TrayStore::default();
        store.add_outgoing("pc", "id-1", TrayMetadata { name: "app.css", kind: "file", mime_type: "text/css" }, 12, 10).unwrap();
        assert_eq!(store.outcome("mac", "id-1", "taken", 20).unwrap_err(), "tray_missing");
        assert_eq!(store.outgoing_target("id-1", 20).unwrap(), "pc");
        store.outcome("pc", "id-1", "taken", 30).unwrap();
        assert_eq!(store.outgoing_target("id-1", 30).unwrap_err(), "tray_missing");
        store.add_outgoing("pc", "id-2", TrayMetadata { name: "app.css", kind: "file", mime_type: "text/css" }, 12, 10).unwrap();
        assert_eq!(store.remove_outgoing("id-2").unwrap().id, "id-2");
    }

    #[test]
    fn sending_and_receiving_share_the_same_total_cap() {
        let mut store = TrayStore::default();
        store.add_outgoing("pc", "out", TrayMetadata { name: "a.txt", kind: "file", mime_type: "text/plain" }, TRAY_MAX_BYTES, 1).unwrap();
        assert_eq!(put(&mut store, "mac", "in", vec![1], 2).unwrap_err(), "tray_full");
    }

    #[test]
    fn file_snippet_and_photo_are_all_accepted() {
        let mut store = TrayStore::default();
        let file = store.put("mac", "f", TrayMetadata { name: "app.css", kind: "file", mime_type: "text/css" }, b"a{}".to_vec(), 1).unwrap();
        let snippet = store.put("mac", "s", TrayMetadata { name: "nota.txt", kind: "snippet", mime_type: "text/plain" }, b"ciao".to_vec(), 1).unwrap();
        let photo = store.put("mac", "p", TrayMetadata { name: "foto.png", kind: "photo", mime_type: "image/png" }, vec![0x89, b'P', b'N', b'G'], 1).unwrap();
        assert_eq!((file.kind.as_str(), snippet.kind.as_str(), photo.kind.as_str()), ("file", "snippet", "photo"));
        assert_eq!(store.snapshot(2).items.len(), 3);
    }

    #[test]
    fn kinds_names_and_duplicate_ids_are_validated() {
        let mut store = TrayStore::default();
        assert_eq!(store.put("mac", "a", TrayMetadata { name: "x", kind: "video", mime_type: "video/mp4" }, vec![1], 1).unwrap_err(), "tray_invalid_kind");
        assert_eq!(store.put("mac", "b", TrayMetadata { name: "../x", kind: "file", mime_type: "text/plain" }, vec![1], 1).unwrap_err(), "tray_invalid_name");
        assert_eq!(store.put("mac", "c", TrayMetadata { name: "x", kind: "file", mime_type: "text/plain" }, vec![], 1).unwrap_err(), "tray_empty");
        store.put("mac", "d", TrayMetadata { name: "nota.txt", kind: "snippet", mime_type: "text/plain" }, b"ciao".to_vec(), 1).unwrap();
        assert_eq!(store.put("mac", "d", TrayMetadata { name: "nota.txt", kind: "snippet", mime_type: "text/plain" }, b"ciao".to_vec(), 2).unwrap_err(), "tray_duplicate");
        assert_eq!(store.put("", "e", TrayMetadata { name: "nota.txt", kind: "snippet", mime_type: "text/plain" }, b"ciao".to_vec(), 2).unwrap_err(), "tray_unauthenticated");
    }

    #[test]
    fn save_never_overwrites_an_existing_file() {
        let dir = std::env::temp_dir().join(format!("studio-tray-save-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let saved = save_new_file(&dir, "nota.txt", b"prima").unwrap();
        assert_eq!(fs::read(&saved).unwrap(), b"prima");
        assert_eq!(save_new_file(&dir, "nota.txt", b"seconda").unwrap_err(), "tray_exists");
        assert_eq!(fs::read(&saved).unwrap(), b"prima");
        assert_eq!(save_new_file(&dir, "sotto/nota.txt", b"x").unwrap_err(), "tray_invalid_name");
        assert_eq!(save_new_file(&dir, "..", b"x").unwrap_err(), "tray_invalid_name");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_saved_item_leaves_the_tray_and_keeps_the_new_file() {
        let dir = std::env::temp_dir().join(format!("studio-tray-flow-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let mut store = TrayStore::default();
        put(&mut store, "mac", "id-1", b"contenuto".to_vec(), 1).unwrap();
        let (bytes, name) = store.save_source("id-1", 2).unwrap();
        let path = save_new_file(&dir, &name, &bytes).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"contenuto");
        let (sender, removed) = store.remove_incoming("id-1", 3).unwrap();
        assert_eq!(sender, "mac");
        assert_eq!(removed.id, "id-1");
        assert!(store.snapshot(3).items.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
