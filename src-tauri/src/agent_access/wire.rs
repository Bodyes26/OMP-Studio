//! Scambio comune ai trasporti dell'accesso agenti: una riga JSON in entrata,
//! una in uscita, con i limiti di tempo e di dimensione.

use std::time::Duration;

use tokio::io::{
    AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader,
};

use super::{AccessError, AgentAccess, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES};

/// Tempo massimo per ricevere la riga di richiesta.
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// Tempo massimo per consegnare la risposta: un client che non legge non
/// tiene occupata una connessione per sempre.
pub(super) const WRITE_TIMEOUT: Duration = Duration::from_secs(30);
/// Connessioni servite insieme; oltre si risponde subito `not_ready`.
pub(super) const MAX_CONNECTIONS: usize = 32;
/// Pausa dopo un errore di `accept` (es. descrittori esauriti), per non girare a vuoto.
pub(super) const ACCEPT_ERROR_PAUSE: Duration = Duration::from_millis(100);

/// Troppe connessioni insieme: risposta immediata invece di una coda senza
/// fondo; il client riprova come per una finestra non pronta.
pub(super) async fn refuse_busy<S: AsyncWrite + Unpin>(mut stream: S, access: &AgentAccess) {
    let busy = access.reply(
        None,
        Err(AccessError::none(
            "not_ready",
            "Too many agent connections at once; retry shortly",
        )),
    );
    if let Ok(bytes) = serde_json::to_vec(&busy) {
        let _ = write_response(&mut stream, bytes, WRITE_TIMEOUT).await;
    }
}

pub(super) async fn exchange<S: AsyncRead + AsyncWrite + Unpin>(
    stream: S,
    access: &AgentAccess,
) -> Result<(), String> {
    let (read_half, mut write_half) = tokio::io::split(stream);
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
