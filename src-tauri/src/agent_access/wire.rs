//! Scambio comune ai trasporti dell'accesso agenti: una riga JSON in entrata,
//! una in uscita, con i limiti di tempo e di dimensione.

use std::time::Duration;

use tokio::io::{
    AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader,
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

fn challenge_request(line: &[u8]) -> Option<(String, String)> {
    let value: serde_json::Value = serde_json::from_slice(line).ok()?;
    let map = value.as_object()?;
    if map.contains_key("token") || !map.contains_key("challenge") {
        return None;
    }
    let text = |key: &str| {
        map.get(key)
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string()
    };
    Some((text("clientId"), text("challenge")))
}

async fn read_line<R: AsyncBufRead + Unpin>(reader: &mut R) -> Result<Vec<u8>, String> {
    let mut line = Vec::new();
    let mut limited = tokio::io::AsyncReadExt::take(&mut *reader, MAX_REQUEST_BYTES as u64 + 1);
    match tokio::time::timeout(READ_TIMEOUT, limited.read_until(b'\n', &mut line)).await {
        Err(_) => Err("request timeout".into()),
        Ok(Err(error)) => Err(error.to_string()),
        Ok(Ok(_)) => Ok(line),
    }
}

pub(super) async fn exchange<S: AsyncRead + AsyncWrite + Unpin>(
    stream: S,
    access: &AgentAccess,
) -> Result<(), String> {
    let (read_half, mut write_half) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half);
    let first = read_line(&mut reader).await?;
    let response = if let Some((client_id, challenge)) = challenge_request(&first) {
        // Sfida d'identita' (R-AGA-13): il server dimostra di conoscere
        // l'impronta del token; solo dopo l'adapter manda la richiesta vera.
        let reply = access.challenge_reply(&client_id, &challenge);
        let bytes = serde_json::to_vec(&reply).map_err(|error| error.to_string())?;
        write_line(&mut write_half, bytes, WRITE_TIMEOUT).await?;
        let second = read_line(&mut reader).await?;
        if second.len() > MAX_REQUEST_BYTES {
            access.reply(
                None,
                Err(AccessError::none("invalid_request", "Request too large")),
            )
        } else {
            access.handle_line(&second).await
        }
    } else if first.len() > MAX_REQUEST_BYTES {
        access.reply(
            None,
            Err(AccessError::none("invalid_request", "Request too large")),
        )
    } else {
        access.handle_line(&first).await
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

async fn write_line<W: AsyncWrite + Unpin>(
    writer: &mut W,
    mut bytes: Vec<u8>,
    deadline: Duration,
) -> Result<(), String> {
    bytes.push(b'\n');
    tokio::time::timeout(deadline, writer.write_all(&bytes))
        .await
        .map_err(|_| "response write timeout".to_string())?
        .map_err(|error| error.to_string())
}

/// Una riga di risposta con scadenza: un client che non legge perde la
/// risposta, ma non tiene occupata la connessione (e il suo posto) per sempre.
pub(super) async fn write_response<W: AsyncWrite + Unpin>(
    writer: &mut W,
    bytes: Vec<u8>,
    deadline: Duration,
) -> Result<(), String> {
    write_line(writer, bytes, deadline).await?;
    tokio::time::timeout(deadline, writer.shutdown())
        .await
        .map_err(|_| "response write timeout".to_string())?
        .map_err(|error| error.to_string())
}
