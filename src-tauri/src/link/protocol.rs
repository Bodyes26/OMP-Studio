//! Messaggi incorniciati: i binari non passano da JSON/base64.
use std::collections::HashMap;
use iroh::endpoint::{RecvStream, SendStream};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use super::config::Address;

pub(crate) const ALPN: &[u8] = b"omp-studio/instances/1";
pub(crate) const PROTOCOL: u32 = 1;
const MAX_HEADER: usize = 1024 * 1024;
pub(crate) const MAX_BODY: usize = 64 * 1024 * 1024;

/// Capacita' annunciata all'hello: le cime delle copie viaggiano con gli
/// annunci e con un'impronta nel battito invece di essere chieste ogni dieci
/// secondi (PF-L1, PF-L3). Una macchina che non la annuncia continua a
/// ricevere i poll di oggi (R-MI-10).
pub(crate) const CAPABILITY_GIT_STATE: &str = "git-state/1";
/// Capacita' annunciata all'hello: il battito porta anche l'impronta dei
/// file Git e la salute del watcher di ogni radice, cosi' il controllo di
/// sicurezza dei progetti di questa macchina non costa richieste (RV11-03,
/// PERF-004).
pub(crate) const CAPABILITY_GIT_STATE_BEAT: &str = "git-state-beat/1";
/// Capacita' annunciata all'hello: lo stato desktop condiviso viaggia per
/// differenze dopo il primo stato pieno (PERF-029). Una macchina che non la
/// annuncia riceve sempre lo stato intero (R-MI-10).
pub(crate) const CAPABILITY_STATE_DELTA: &str = "state-delta/1";
/// Capacita' annunciata all'hello: l'host sa rispondere a `git_panel_read`, la
/// lettura unica del pannello Git (PERF-029). A una macchina vecchia si resta
/// sulle letture singole.
pub(crate) const CAPABILITY_GIT_PANEL: &str = "git-panel-read/1";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Hello {
    pub protocol: u32,
    pub version: String,
    pub name: String,
    pub address: Address,
    pub pairing: Option<String>,
    /// Assente da una macchina con una versione precedente: vuoto, cioe'
    /// nessuna capacita' nuova (R-MI-10).
    #[serde(default)]
    pub capabilities: Vec<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub(crate) enum Operation {
    Invoke { command: String, headers: HashMap<String, String>, body_len: usize, raw: bool, consumer: Option<String> },
    Open { command: String, args: Value, consumer: String, session_id: Option<u64>, after: Option<u64> },
    WatchState,
    Ping,
    /// Battito con l'impronta delle cime dei propri progetti (PF-L3). Solo
    /// verso una macchina che ha annunciato `git-state/1`: un peer vecchio
    /// non conosce questa variante e risponderebbe con un errore, chiudendo
    /// il collegamento (R-MI-10).
    /// `rotation` e' il numero di battiti in cui la finestra delle radici fa
    /// un giro completo (oltre il tetto per battito le radici ruotano): chi
    /// riceve toglie una radice solo se manca da un giro intero, mai perche'
    /// e' uscita dalla finestra di questo battito.
    PingHeads { heads: Vec<HeadsAnnounce>, #[serde(default = "one")] rotation: u32 },
    /// Revoca propagata (R-MI-34): una macchina abbinata chiede alle altre di
    /// revocare lo stesso id. Non viaggia mai come comando del catalogo: e'
    /// un messaggio del protocollo, accettato solo da un peer abbinato.
    Revoke { id: String },
    /// Inoltro di una porta di `localhost` dell'host (R-MI-40): dopo la
    /// risposta lo stream porta i byte di una connessione TCP nei due sensi.
    Forward { port: u16, project: String, probe: bool },
}

fn one() -> u32 { 1 }

/// Impronta corta delle cime di una radice (PF-L3): un hash delle coppie
/// `refname objectname`, cosi' un commit nuovo cambia la stringa e il
/// chiamante sa che deve rileggere, senza chiedere il dato.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HeadsAnnounce {
    pub root: String,
    pub fingerprint: String,
    /// Impronta dei file Git e salute del watcher (RV11-03). Assente dalle
    /// versioni precedenti, che a loro volta ignorano il campo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Reply {
    Json { len: usize },
    Raw { len: usize },
    Error { error: Value },
    Pong,
    /// Risposta a `PingHeads` (PF-L3). Le impronte le manda chi fa il battito:
    /// l'host non legge niente per rispondere, e ogni lato copre il proprio
    /// verso al proprio giro.
    PongHeads,
    /// Stato pieno con sequenza e impronta (PERF-029): viaggia solo verso un
    /// peer che ha annunciato `state-delta/1`, cosi' il delta successivo ha
    /// una base certa. Un peer vecchio continua a ricevere `Json`.
    StateFull { len: usize, seq: u64, hash: String },
    /// Solo le parti cambiate dello stato desktop (PERF-029). Stessa
    /// negoziazione di `StateFull`: un peer vecchio non lo riceve mai.
    StateDelta { len: usize },
    Event { event: std::borrow::Cow<'static, str>, len: usize },
    Resync,
    /// `instance` e' l'identita' dell'host, stabile per processo: se cambia,
    /// il runtime dell'altra macchina e' ripartito e gli id numerici delle sue
    /// sessioni non valgono piu' (S1-rpc-03).
    Opened { id: u64, continued: bool, #[serde(default)] instance: Option<String> },
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "frame", rename_all = "camelCase")]
pub(crate) enum StreamFrame {
    Rpc { seq: u64, len: usize },
    Rebind { id: u64, len: usize },
    Exit { seq: u64, len: usize },
    Bytes { offset: u64, len: usize },
    Snapshot { offset: u64, len: usize },
    Resize { cols: u16, rows: u16 },
    Cursor { seq: u64 },
    /// La coda dell'host ha scartato un frame per il tetto: il consumatore
    /// deve ripartire da capo invece di ricevere un flusso con un buco (B1).
    Resync,
}

pub(crate) async fn send_json<T: Serialize>(send: &mut SendStream, value: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_HEADER { return Err("Link header exceeds limit".into()); }
    send.write_all(&(bytes.len() as u32).to_be_bytes()).await.map_err(|error| error.to_string())?;
    send.write_all(&bytes).await.map_err(|error| error.to_string())
}

pub(crate) async fn read_json<T: DeserializeOwned>(recv: &mut RecvStream) -> Result<T, String> {
    let mut length = [0; 4];
    recv.read_exact(&mut length).await.map_err(|error| error.to_string())?;
    let length = u32::from_be_bytes(length) as usize;
    if length > MAX_HEADER { return Err("Link header exceeds limit".into()); }
    let mut bytes = vec![0; length];
    recv.read_exact(&mut bytes).await.map_err(|error| error.to_string())?;
    serde_json::from_slice(&bytes).map_err(|error| error.to_string())
}

pub(crate) async fn read_body(recv: &mut RecvStream, len: usize) -> Result<Vec<u8>, String> {
    if len > MAX_BODY { return Err("Link body exceeds limit".into()); }
    let mut body = vec![0; len];
    recv.read_exact(&mut body).await.map_err(|error| error.to_string())?;
    Ok(body)
}
