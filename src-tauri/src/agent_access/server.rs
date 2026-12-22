//! Socket Unix dell'accesso agenti (R-AGA-02).
//!
//! Una richiesta per connessione: una riga JSON in entrata, una riga JSON in
//! uscita, poi la connessione si chiude. Il client non resta mai appeso alla
//! durata di un lavoro (R-AGA-14): chi vuole sapere come va lo chiede di nuovo.

use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::net::{UnixListener, UnixStream};
use tokio::sync::Semaphore;

pub(super) use super::wire::MAX_CONNECTIONS;
use super::wire::{exchange, refuse_busy, ACCEPT_ERROR_PAUSE};
#[cfg(test)]
pub(super) use super::wire::write_response;
use super::AgentAccess;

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
                connections.spawn(async move { refuse_busy(stream, &access).await });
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
    exchange(stream, access).await
}
