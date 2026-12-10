//! Socket Unix dell'accesso agenti (R-AGA-02).
//!
//! Una richiesta per connessione: una riga JSON in entrata, una riga JSON in
//! uscita, poi la connessione si chiude. Il client non resta mai appeso alla
//! durata di un lavoro (R-AGA-14): chi vuole sapere come va lo chiede di nuovo.

use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::Semaphore;

use super::{AccessError, AgentAccess, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES};

/// Tempo massimo per ricevere la riga di richiesta.
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// Tempo massimo per consegnare la risposta: un client che non legge non
/// tiene occupata una connessione per sempre.
pub(super) const WRITE_TIMEOUT: Duration = Duration::from_secs(30);
/// Connessioni servite insieme; oltre si risponde subito `not_ready`.
pub(super) const MAX_CONNECTIONS: usize = 32;
/// Pausa dopo un errore di `accept` (es. descrittori esauriti), per non girare a vuoto.
const ACCEPT_ERROR_PAUSE: Duration = Duration::from_millis(100);
/// `sun_path` su macOS e' di 104 byte (108 su Linux), terminatore compreso.
const MAX_SOCKET_PATH: usize = 103;

pub struct ServerHandle {
    task: tauri::async_runtime::JoinHandle<()>,
    path: PathBuf,
}

impl ServerHandle {
    /// Smette di accettare e toglie il socket: chi si collega dopo trova
    /// Studio «non disponibile», come ad app chiusa (R-AGA-01). Le
    /// connessioni ancora aperte vivono nel task e si chiudono con lui
    /// (RV11-19).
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
/// altro processo che risponde) no, e nemmeno un file di altro tipo. Solo
/// `ECONNREFUSED` prova che nessuno ascolta: con un altro errore (permessi,
/// risorse) il file resta e l'avvio fallisce con il motivo.
pub(super) fn clear_stale_socket(path: &Path) -> Result<(), String> {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return Ok(());
    };
    if !meta.file_type().is_socket() {
        return Err(format!("{} exists and is not a socket", path.display()));
    }
    match std::os::unix::net::UnixStream::connect(path) {
        Ok(_) => Err(format!(
            "{} is already served by another process",
            path.display()
        )),
        Err(error) if error.kind() == std::io::ErrorKind::ConnectionRefused => {
            std::fs::remove_file(path).map_err(|error| format!("{}: {error}", path.display()))
        }
        Err(error) => Err(format!(
            "{}: cannot tell whether the socket is stale: {error}",
            path.display()
        )),
    }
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
    // Un socket che non si riesce a restringere non resta in ascolto.
    if let Err(error) = super::restrict(&path, 0o600) {
        drop(std_listener);
        remove_socket(&path);
        return Err(error);
    }
    std_listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    // Proprietario della cartella dati: solo lo stesso utente puo' parlare
    // con Studio, anche se i permessi del socket venissero allargati.
    let owner_uid = std::fs::metadata(path.parent().unwrap_or(Path::new("/")))
        .map(|meta| meta.uid())
        .map_err(|error| error.to_string())?;
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let task = tauri::async_runtime::spawn(async move {
        let listener = match UnixListener::from_std(std_listener) {
            Ok(listener) => listener,
            Err(error) => {
                crate::studio_log::warn("agent-access", format!("Socket non registrato: {error}"));
                return;
            }
        };
        // Le connessioni appartengono al ciclo che le accetta: fermarlo
        // (spegnimento, uscita) le chiude tutte, comprese quelle che
        // aspettano la WebView (RV11-19).
        let mut connections = tokio::task::JoinSet::new();
        loop {
            while connections.try_join_next().is_some() {}
            let stream = match listener.accept().await {
                Ok((stream, _)) => stream,
                Err(_) => {
                    tokio::time::sleep(ACCEPT_ERROR_PAUSE).await;
                    continue;
                }
            };
            let access = access.clone();
            let Ok(slot) = slots.clone().try_acquire_owned() else {
                // Troppe connessioni insieme: risposta immediata invece di una
                // coda senza fondo; il client riprova come per una finestra non pronta.
                connections.spawn(async move {
                    let (_, mut write_half) = stream.into_split();
                    let busy = access.reply(
                        None,
                        Err(AccessError::none(
                            "not_ready",
                            "Too many agent connections at once; retry shortly",
                        )),
                    );
                    if let Ok(bytes) = serde_json::to_vec(&busy) {
                        let _ = write_response(&mut write_half, bytes, WRITE_TIMEOUT).await;
                    }
                });
                continue;
            };
            connections.spawn(async move {
                if let Err(error) = serve(stream, &access, owner_uid).await {
                    crate::studio_log::info("agent-access", format!("Connessione chiusa: {error}"));
                }
                drop(slot);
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
        Ok(Ok(_)) if line.len() > MAX_REQUEST_BYTES => access.reply(
            None,
            Err(AccessError::none("invalid_request", "Request too large")),
        ),
        Ok(Ok(_)) => access.handle_line(&line).await,
    };
    let mut bytes = serde_json::to_vec(&response).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        bytes = serde_json::to_vec(&access.reply(
            None,
            Err(AccessError::new(
                "failed",
                "Response exceeds the size limit",
                "unknown",
            )),
        ))
        .map_err(|error| error.to_string())?;
    }
    write_response(&mut write_half, bytes, WRITE_TIMEOUT).await
}

/// Una riga di risposta con scadenza: un client che non legge perde la
/// risposta, ma non tiene occupata la connessione (e il suo posto) per sempre.
pub(super) async fn write_response<W: AsyncWrite + Unpin>(
    writer: &mut W,
    mut bytes: Vec<u8>,
    deadline: Duration,
) -> Result<(), String> {
    bytes.push(b'\n');
    tokio::time::timeout(deadline, async {
        writer.write_all(&bytes).await?;
        writer.shutdown().await
    })
    .await
    .map_err(|_| "response write timeout".to_string())?
    .map_err(|error| error.to_string())
}
