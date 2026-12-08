//! Socket Unix dell'accesso agenti (R-AGA-02).
//!
//! Una richiesta per connessione: una riga JSON in entrata, una riga JSON in
//! uscita, poi la connessione si chiude. Il client non resta mai appeso alla
//! durata di un lavoro (R-AGA-14): chi vuole sapere come va lo chiede di nuovo.

use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

use super::{AgentAccess, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES};

/// Tempo massimo per ricevere la riga di richiesta.
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// `sun_path` su macOS e' di 104 byte (108 su Linux), terminatore compreso.
const MAX_SOCKET_PATH: usize = 103;

pub struct ServerHandle {
    task: tauri::async_runtime::JoinHandle<()>,
    path: PathBuf,
}

impl ServerHandle {
    /// Smette di accettare e toglie il socket: chi si collega dopo trova
    /// Studio «non disponibile», come ad app chiusa (R-AGA-01).
    pub fn stop(self) {
        self.task.abort();
        remove_socket(&self.path);
    }
}

fn remove_socket(path: &Path) {
    if let Ok(meta) = std::fs::symlink_metadata(path) {
        if meta.file_type().is_socket() {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Un socket rimasto da un'esecuzione chiusa male si toglie; uno vivo (un
/// altro processo che risponde) no, e nemmeno un file di altro tipo.
fn clear_stale_socket(path: &Path) -> Result<(), String> {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return Ok(());
    };
    if !meta.file_type().is_socket() {
        return Err(format!("{} exists and is not a socket", path.display()));
    }
    if std::os::unix::net::UnixStream::connect(path).is_ok() {
        return Err(format!(
            "{} is already served by another process",
            path.display()
        ));
    }
    std::fs::remove_file(path).map_err(|error| format!("{}: {error}", path.display()))
}

pub fn start(access: Arc<AgentAccess>, path: PathBuf) -> Result<ServerHandle, String> {
    if path.as_os_str().len() > MAX_SOCKET_PATH {
        return Err(format!("Socket path too long: {}", path.display()));
    }
    clear_stale_socket(&path)?;
    // Il bind va fatto dentro il runtime: il listener si registra nel reactor
    // di tokio del thread che lo crea.
    let std_listener = std::os::unix::net::UnixListener::bind(&path)
        .map_err(|error| format!("{}: {error}", path.display()))?;
    super::restrict(&path, 0o600);
    std_listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    // Proprietario della cartella dati: solo lo stesso utente puo' parlare
    // con Studio, anche se i permessi del socket venissero allargati.
    let owner_uid = std::fs::metadata(path.parent().unwrap_or(Path::new("/")))
        .map(|meta| meta.uid())
        .map_err(|error| error.to_string())?;
    let task = tauri::async_runtime::spawn(async move {
        let listener = match UnixListener::from_std(std_listener) {
            Ok(listener) => listener,
            Err(error) => {
                crate::studio_log::warn("agent-access", format!("Socket non registrato: {error}"));
                return;
            }
        };
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let access = access.clone();
            tokio::spawn(async move {
                if let Err(error) = serve(stream, &access, owner_uid).await {
                    crate::studio_log::info("agent-access", format!("Connessione chiusa: {error}"));
                }
            });
        }
    });
    Ok(ServerHandle { task, path })
}

async fn serve(stream: UnixStream, access: &AgentAccess, owner_uid: u32) -> Result<(), String> {
    let peer = stream.peer_cred().map_err(|error| error.to_string())?;
    if peer.uid() != owner_uid {
        return Err(format!("peer uid {} refused", peer.uid()));
    }
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half).take(MAX_REQUEST_BYTES as u64 + 1);
    let mut line = Vec::new();
    let read = tokio::time::timeout(READ_TIMEOUT, reader.read_until(b'\n', &mut line)).await;
    let response = match read {
        Err(_) => return Err("request timeout".into()),
        Ok(Err(error)) => return Err(error.to_string()),
        Ok(Ok(_)) if line.len() > MAX_REQUEST_BYTES => serde_json::json!({
            "v": super::PROTOCOL_VERSION, "ok": false,
            "error": { "code": "invalid_request", "message": "Request too large", "outcome": "none" }
        }),
        Ok(Ok(_)) => access.handle_line(&line).await,
    };
    let mut bytes = serde_json::to_vec(&response).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        bytes = serde_json::to_vec(&serde_json::json!({
            "v": super::PROTOCOL_VERSION, "ok": false, "hostId": access.host_id(),
            "error": { "code": "failed", "message": "Response exceeds the size limit", "outcome": "unknown" }
        }))
        .map_err(|error| error.to_string())?;
    }
    bytes.push(b'\n');
    write_half
        .write_all(&bytes)
        .await
        .map_err(|error| error.to_string())?;
    write_half
        .shutdown()
        .await
        .map_err(|error| error.to_string())
}
