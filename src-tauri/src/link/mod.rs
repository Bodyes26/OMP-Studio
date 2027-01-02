//! Collegamento nativo fra istanze: relay proprio, identita' persistenti e ACL.
mod audit;
pub(crate) mod exec;
pub(crate) mod forward;
pub(crate) mod omp_settings;
mod catalog;
mod config;
mod protocol;
mod access;
mod activity;
mod guard;
mod relay;
mod depot;
mod direct;
mod discovery;
pub(crate) mod server_setup;
pub(crate) mod streams;
pub(crate) mod host;

use std::{collections::HashMap, future::Future, sync::{Arc, atomic::{AtomicU64, Ordering}}, time::{Duration, Instant, SystemTime}};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use iroh::{Endpoint, RelayMode, RelayUrl, endpoint::{Connection, presets}, tls::CaTlsConfig};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody, Request, Response};
use config::{Address, Config, Peer};
use protocol::{Hello, HeadsAnnounce, Operation, Reply, ALPN, CAPABILITY_GIT_STATE, CAPABILITY_GIT_STATE_BEAT, CAPABILITY_GIT_PANEL, CAPABILITY_STATE_DELTA, PROTOCOL, MAX_BODY, read_body, read_json, send_json};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(300);
/// Scadenza breve per gli avvii che l'utente sta guardando partire (MI-12,
/// R-MI-76): un `run_task` o una conferma non possono tenere la finestra
/// cinque minuti senza dire nulla. Git, aggiornamenti e nightly, che possono
/// davvero durare, restano su `REQUEST_TIMEOUT`.
const ACTION_TIMEOUT: Duration = Duration::from_secs(60);

/// Codici stabili degli errori del collegamento (R-MI-79). La finestra li
/// traduce con `linkErrorText` e ci mette il nome della macchina: il testo
/// inglese del backend non deve arrivare all'utente. Il codice resta nel log
/// e sul filo, dove dice esattamente che cosa e' successo.
pub(crate) const LINK_DISABLED: &str = "link_disabled";
pub(crate) const PAIRING_REVOKED: &str = "pairing_revoked";
pub(crate) const VERSION_INCOMPATIBLE: &str = "version_incompatible";
pub(crate) const TIMEOUT_UNKNOWN_OUTCOME: &str = "timeout_unknown_outcome";
pub(crate) const MACHINE_UNREACHABLE: &str = "machine_unreachable";
/// La macchina non ha risposto entro la scadenza di una lettura (R-MI-83,
/// D-TM1) o la sonda ha trovato il peer morto (R-MI-90). La finestra lo
/// traduce con «‹macchina› non risponde» e propone «Riprova».
pub(crate) const LINK_NOT_RESPONDING: &str = "link_not_responding";

/// Intestazioni del contratto fra finestra e collegamento (TM-2, TM-11).
/// `x-studio-deadline-ms` e' la scadenza che la finestra chiede per una
/// lettura; `x-studio-priority: background` dichiara una chiamata di fondo,
/// che sull'host non prende i posti dei gesti.
const DEADLINE_HEADER: &str = "x-studio-deadline-ms";
const PRIORITY_HEADER: &str = "x-studio-priority";
const PRIORITY_BACKGROUND: &str = "background";

/// Permesso mancante, con l'ambito (`agents`, `files`, `terminal`, `read`):
/// la finestra sa dire quale accendere e in che scheda.
pub(crate) fn permission_denied(scope: &str) -> String {
    format!("permission_denied:{scope}")
}

/// Percorso fuori dalle radici, con la chiave che lo ha portato: il dettaglio
/// serve a chi legge il log, non all'utente, che riceve una frase tradotta.
pub(crate) fn path_outside_roots(key: &str) -> String {
    format!("path_outside_roots:{key}")
}

/// Scadenza di un comando remoto per tipo (MI-12): breve per gli avvii,
/// lunga per tutto il resto.
fn command_timeout(command: &str) -> Duration {
    match command {
        "run_task" | "respond_dispatch" => ACTION_TIMEOUT,
        // S69, R-MI-94: lo scambio dei reclami precede l'avvio vero e non
        // deve tenere l'utente in attesa cinque minuti su un peer bloccato.
        "execution_guard" => Duration::from_secs(5),
        _ => REQUEST_TIMEOUT,
    }
}

/// Scadenza di un `link_invoke`: per `link_host_action` il comando vero e'
/// dentro il corpo (`command.kind`), quindi la scelta guarda li'. Senza corpo
/// leggibile resta la scadenza lunga, che non interrompe un trasferimento.
fn invoke_timeout(command: &str, body: &[u8]) -> Duration {
    if command == "link_host_action" {
        if let Ok(value) = serde_json::from_slice::<Value>(body) {
            let kind = value.get("command").unwrap_or(&value).get("kind").and_then(Value::as_str);
            if let Some(kind) = kind { return command_timeout(kind); }
        }
    }
    command_timeout(command)
}

/// Scadenza effettiva di un `link_invoke` (R-MI-83, TM-2): quella chiesta
/// dalla finestra per una lettura se piu' stretta, altrimenti quella del
/// comando. Il secondo valore dice se a scadere e' stata la lettura: solo
/// allora l'esito noto e' «non risponde», per le azioni lunghe resta «esito
/// ignoto» com'era prima.
///
/// Per `link_host_action` l'involucro e' Lettura nel catalogo, ma il comando
/// vero e' `command.kind`: una scadenza da lettura non deve accorciare un
/// avvio o un trasferimento che l'utente sta guardando.
fn link_deadline(command: &str, body: &[u8], header: Option<Duration>) -> (Duration, bool) {
    let base = invoke_timeout(command, body);
    let Some(limit) = header.filter(|limit| *limit < base) else { return (base, false); };
    if command == "link_host_action" && !host::is_read_action(body) { return (base, false); }
    (limit, true)
}

/// Codice d'errore quando una scadenza scatta: se era la lettura chiesta
/// dalla finestra l'esito noto e' «non risponde», per le azioni lunghe resta
/// «esito ignoto» (R-MI-83, R-MI-79).
fn deadline_error(read_deadline: bool) -> &'static str {
    if read_deadline { LINK_NOT_RESPONDING } else { TIMEOUT_UNKNOWN_OUTCOME }
}

/// Millisecondi di scadenza da `x-studio-deadline-ms`. Un valore assente o
/// illeggibile lascia la scadenza del comando: mai zero, che scadrebbe prima
/// ancora di partire.
fn deadline_header(headers: &HashMap<String, String>) -> Option<Duration> {
    headers.get(DEADLINE_HEADER)?.trim().parse::<u64>().ok()
        .filter(|ms| *ms > 0).map(Duration::from_millis)
}

/// Una chiamata di fondo si dichiara con l'intestazione (TM-11, R-MI-89).
fn is_background(headers: &HashMap<String, String>) -> bool {
    headers.get(PRIORITY_HEADER).is_some_and(|value| value.trim().eq_ignore_ascii_case(PRIORITY_BACKGROUND))
}

/// Intestazione che porta l'identita' autenticata di chi chiama: la scrive
/// solo l'host. Un peer che la manda (in qualunque grafia) sta cercando di
/// impersonare un'altra macchina, e viene scartata prima dell'inserimento
/// (F11-L1, R-MI-16). Le altre intestazioni del peer non si toccano: alcune
/// servono davvero, come `x-omp-session-key` e `x-omp-file-name` degli
/// allegati della chat (`stage_chat_attachment`).
const AUTHENTICATED_PEER_HEADER: &str = "x-studio-authenticated-peer";

/// Quello che arriva al comando: gli header del peer tranne l'identita'
/// autenticata, con i nomi in minuscolo (HTTP non distingue le maiuscole).
/// Due nomi che si normalizzano allo stesso header sono un doppione: valori
/// diversi per lo stesso nome non hanno un significato unico, quindi si
/// rifiutano.
fn peer_headers(headers: HashMap<String, String>) -> Result<HashMap<String, String>, String> {
    let mut kept = HashMap::new();
    for (name, value) in headers {
        let name = name.to_ascii_lowercase();
        if name == AUTHENTICATED_PEER_HEADER { continue; }
        if kept.insert(name.clone(), value).is_some() { return Err(format!("Duplicate link header: {name}")); }
    }
    Ok(kept)
}

/// Riga `link` di `perf_trace` con esito (R-MI-82, TM-1): la durata da sola
/// non dice se la macchina ha risposto, e un errore a 15 s e un successo a
/// 15 s sono due storie diverse. La guardia scrive anche quando la chiamata
/// viene abbandonata (finestra chiusa, scadenza), con l'esito `interrupted`.
struct LinkTrace {
    label: String,
    started: Instant,
    outcome: String,
}

impl LinkTrace {
    fn new(label: impl Into<String>) -> Self {
        Self { label: label.into(), started: Instant::now(), outcome: "interrupted".into() }
    }

    fn done(&mut self, outcome: impl Into<String>) {
        self.outcome = outcome.into();
    }
}

impl Drop for LinkTrace {
    fn drop(&mut self) {
        crate::perf_trace::record("link", &format!("{} outcome={}", self.label, self.outcome), self.started.elapsed());
    }
}

/// Codice breve per la traccia: `ok` oppure il codice stabile dell'errore,
/// senza il resto del messaggio che resta nel log del collegamento.
fn trace_outcome(error: Option<&str>) -> String {
    match error {
        None => "ok".into(),
        Some(text) => {
            let code = text.lines().next().unwrap_or("error").split_whitespace().next().unwrap_or("error");
            format!("error:{code}")
        }
    }
}

/// Giro del battito che tiene accese le connessioni e chiude i peer morti.
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(10);
/// Oltre questo tempo un Ping senza risposta conta come fallito. Largo: su un
/// relay occupato da un pacchetto git grande la risposta puo' tardare, e
/// chiudere la connessione interromperebbe proprio quel trasferimento.
const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(10);
/// Fallimenti consecutivi che chiudono la connessione: un peer spento risulta
/// offline entro circa un minuto, uno lento non viene staccato per un picco.
const HEARTBEAT_MAX_FAILURES: u8 = 3;
/// Giro del controllo di connessione: diala i peer offline e si accorge del
/// risveglio del sistema (R-MI-90).
const RECONNECT_INTERVAL: Duration = Duration::from_secs(5);
/// Un salto dell'orologio di parete cosi' piu' lungo del giro significa che il
/// sistema e' stato sospeso: `Instant` su macOS si ferma durante la
/// sospensione, quindi il confronto si fa sull'epoch (R-MI-90).
const WAKE_JUMP_FACTOR: u64 = 4;
/// Dopo quanto un gesto senza risposta fa partire una sonda (R-MI-90).
const STALL_PROBE_AFTER: Duration = Duration::from_secs(3);
/// Scadenza della sonda: 3 + 3 = 6 s, il peer morto e' chiuso «in pochi
/// secondi» invece dei tre battiti da dieci.
const STALL_PROBE_TIMEOUT: Duration = Duration::from_secs(3);

/// Sonda di una connessione che non risponde a un gesto (R-MI-90): un Ping
/// con scadenza breve. `false` significa peer morto o connessione gia' chiusa.
async fn probe_connection(connection: &Connection) -> bool {
    let ping = async {
        let (mut send, mut recv) = connection.open_bi().await.map_err(|error| error.to_string())?;
        send_json(&mut send, &Operation::Ping).await?;
        send.finish().map_err(|error| error.to_string())?;
        Ok::<bool, String>(matches!(read_json::<Reply>(&mut recv).await?, Reply::Pong))
    };
    matches!(tokio::time::timeout(STALL_PROBE_TIMEOUT, ping).await, Ok(Ok(true)))
}

/// Orologio del battito (PF-L3, R-MI-90): un colpo ogni HEARTBEAT_INTERVAL
/// esatto, il primo dopo un intervallo. Con `Delay` un giro piu' lungo
/// dell'intervallo sposta i successivi invece di farne partire due di fila;
/// un giro normale non allunga la cadenza (prima: pausa + lavoro = 20 s).
fn heartbeat_ticker() -> tokio::time::Interval {
    let mut ticker = tokio::time::interval_at(tokio::time::Instant::now() + HEARTBEAT_INTERVAL, HEARTBEAT_INTERVAL);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ticker
}

/// Un battito verso una macchina (PF-L3). `announced` vuoto manda il `Ping`
/// di sempre, che anche un peer vecchio sa leggere (R-MI-10).
async fn ping_peer(connection: &Connection, announced: Option<(Vec<HeadsAnnounce>, u32)>) -> Result<(), String> {
    let (mut send, mut recv) = connection.open_bi().await.map_err(|error| error.to_string())?;
    match announced {
        Some((heads, rotation)) if !heads.is_empty() => {
            send_json(&mut send, &Operation::PingHeads { heads, rotation }).await?;
        }
        _ => send_json(&mut send, &Operation::Ping).await?,
    }
    send.finish().map_err(|error| error.to_string())?;
    match read_json::<Reply>(&mut recv).await? {
        Reply::Pong | Reply::PongHeads => Ok(()),
        Reply::Error { error } => Err(format!("Ping refused: {error}")),
        _ => Err("Unexpected ping reply".into()),
    }
}

/// Sonda gia' preparata, per le chiamate che non sono gesti.
type ProbeFuture = std::pin::Pin<Box<dyn Future<Output = bool> + Send>>;

/// Attende una risposta; se e' un gesto e tarda oltre `STALL_PROBE_AFTER`,
/// sonda il peer. Quando la sonda fallisce la risposta e' `link_not_responding`
/// e il chiamante chiude la connessione (R-MI-90); se il peer risponde la
/// chiamata continua ad aspettare, perche' il ritardo non era suo.
async fn await_with_stall_probe<T>(
    work: impl Future<Output = Result<T, String>>,
    probe: Option<ProbeFuture>,
) -> Result<T, String> {
    let Some(probe) = probe else { return work.await; };
    tokio::pin!(work);
    tokio::select! {
        result = &mut work => result,
        _ = tokio::time::sleep(STALL_PROBE_AFTER) => {
            if !probe.await { return Err(LINK_NOT_RESPONDING.into()); }
            work.await
        }
    }
}

/// Salto dell'orologio di parete molto piu' lungo del giro: sospensione del
/// sistema, quindi le connessioni di prima sono morte (R-MI-90). Separata per
/// essere provata senza rete.
fn wall_clock_jumped(previous_ms: u64, now_ms: u64, interval: Duration) -> bool {
    now_ms.saturating_sub(previous_ms) > interval.as_millis() as u64 * WAKE_JUMP_FACTOR
}

/// Attesa dopo un `Config::load` fallito (S2-10): basta a non riproporre un
/// dialogo del portachiavi a ogni comando, corta abbastanza perche' «Riprova»
/// dall'interfaccia abbia effetto.
const LOAD_RETRY: Duration = Duration::from_secs(10);
/// Intervallo minimo fra due scritture di `lastSeen` su `instances.json`
/// (S2-14): R-MI-29 chiede la granularita' del giorno, non del minuto.
const PEER_SEEN_PERSIST_MS: u64 = 5 * 60 * 1000;
/// Ogni quanto si scrive una riga con i conteggi dei comandi remoti invece di
/// una riga per comando (S2-07, S2-15, PF-Q10). Il log ruota a 4 MB: una riga
/// INFO per ogni `get_omp_version`, `rpc_send` o `write_queue` lo riempiva in
/// tre giorni — 46.842 righe `link` in dodici avvii — e nascondeva gli errori.
/// Un minuto tiene la traccia leggibile senza perdersi un comando; il registro
/// delle azioni (R-MI-39) resta il posto dove vedere gli effetti.
const LOG_SUMMARY_INTERVAL: Duration = Duration::from_secs(60);
/// Righe del riepilogo: i comandi piu' frequenti, non tutti.
const LOG_SUMMARY_LINES: usize = 16;
/// Radici annunciate in un battito (PF-L3): i progetti e le corsie aperte sono
/// decine; oltre, l'impronta smetterebbe di essere un messaggio piccolo e la
/// finestra ruota (nessuna radice resta senza recupero).
const MAX_ANNOUNCED_ROOTS: usize = 64;
/// Limiti di una voce ricevuta: una macchina abbinata sceglie le stringhe che
/// manda, e la mappa delle impronte non deve poter crescere a piacere.
const MAX_ANNOUNCED_ROOT_LEN: usize = 4096;
const MAX_FINGERPRINT_LEN: usize = 64;
/// Battiti massimi di un giro della finestra: 64 x 16 radici per macchina.
const MAX_ANNOUNCE_ROTATION: u32 = 16;

/// Riga del riepilogo dei comandi remoti (PF-Q10): i piu' frequenti per primi,
/// cosi' un log troncato dice comunque i principali. `None` quando non c'e'
/// niente da dire (nessun comando nel minuto).
fn summarize_commands(mut summary: Vec<(String, u64)>) -> Option<String> {
    if summary.is_empty() { return None; }
    summary.sort_by_key(|(key, count)| (std::cmp::Reverse(*count), key.clone()));
    summary.truncate(LOG_SUMMARY_LINES);
    Some(summary.into_iter().map(|(key, count)| format!("{key} {count}x")).collect::<Vec<_>>().join(", "))
}

/// Radici da annunciare nel battito (PF-L3): solo repository, e oltre il tetto
/// una finestra che ruota.
///
/// Fra le radici dichiarate c'e' anche la cartella che contiene i progetti: non
/// e' un repository, e chiederne l'impronta costerebbe un processo `git` a ogni
/// battito (PERF-003 vuole al massimo uno al minuto in tutto). La rotazione
/// evita che un progetto oltre la sessantaquattresima voce resti per sempre
/// senza recupero (la sua gemella non lo polla piu', perche' la capacita' e'
/// negoziata).
///
/// `is_repo` decide se una radice sta in un repository: in produzione e'
/// `gix::discover` (nessun processo), cosi' anche un progetto che e' una
/// sottocartella di un repository viene annunciato. Restituisce la finestra
/// di questo battito e quanti battiti servono per un giro completo.
fn announce_roots(roots: &mut Vec<String>, cursor: &AtomicU64, is_repo: impl Fn(&str) -> bool) -> (Vec<String>, u32) {
    roots.sort_unstable();
    roots.dedup();
    roots.retain(|root| is_repo(root));
    if roots.is_empty() { return (Vec::new(), 1); }
    if roots.len() <= MAX_ANNOUNCED_ROOTS { return (roots.clone(), 1); }
    let rotation = roots.len().div_ceil(MAX_ANNOUNCED_ROOTS) as u32;
    let start = (cursor.fetch_add(MAX_ANNOUNCED_ROOTS as u64, Ordering::Relaxed) as usize) % roots.len();
    (roots.iter().cycle().skip(start).take(MAX_ANNOUNCED_ROOTS).cloned().collect(), rotation)
}

/// Specchio delle impronte annunciate dalle altre macchine (PF-L3): per ogni
/// radice l'ultima impronta e il battito in cui e' arrivata. `states` tiene
/// l'impronta dei file Git del battito (RV11-03), con le stesse chiavi.
#[derive(Default)]
struct AnnouncedHeads {
    entries: HashMap<String, (String, u64)>,
    states: HashMap<String, String>,
    beats: HashMap<String, u64>,
}

impl AnnouncedHeads {
    /// Dimentica una macchina (riconnessione): il primo battito dopo fa
    /// rileggere le cime una volta, invece di fidarsi di prima.
    fn forget(&mut self, machine: &str) {
        let prefix = format!("{machine}\u{0}");
        self.entries.retain(|key, _| !key.starts_with(&prefix));
        self.states.retain(|key, _| !key.starts_with(&prefix));
        self.beats.remove(machine);
    }
}

/// Radici la cui impronta dei file Git e' cambiata nel battito (RV11-03): il
/// controllo di sicurezza di quei progetti. Va chiamata dopo
/// `announced_changes`, che ha gia' potato le radici uscite dal giro; una
/// radice vista per la prima volta conta come cambiata (riconnessione).
fn announced_state_changes(known: &mut AnnouncedHeads, machine: &str, heads: &[HeadsAnnounce]) -> Vec<String> {
    let prefix = format!("{machine}\u{0}");
    let mut changed = Vec::new();
    for announce in heads.iter().take(MAX_ANNOUNCED_ROOTS) {
        let Some(state) = announce.state.as_ref() else { continue };
        if announce.root.is_empty() || announce.root.len() > MAX_ANNOUNCED_ROOT_LEN
            || state.len() > MAX_FINGERPRINT_LEN { continue; }
        let key = format!("{prefix}{}", announce.root);
        if known.states.get(&key) != Some(state) {
            changed.push(announce.root.clone());
            known.states.insert(key, state.clone());
        }
    }
    let entries = &known.entries;
    known.states.retain(|key, _| !key.starts_with(&prefix) || entries.contains_key(key));
    changed
}

/// L'host manda `git://state` a questa connessione? Serve la capacita'
/// negoziata **e** una versione compatibile: a una macchina da aggiornare si
/// serve solo lo snapshot ridotto, e un nome d'evento che non conosce le
/// farebbe perdere l'intera sottoscrizione (R-MI-10).
fn subscriber_wants_git_events(capabilities: &[String], version: &str) -> bool {
    capabilities.iter().any(|capability| capability == CAPABILITY_GIT_STATE)
        && versions_compatible(version, VERSION)
}

/// L'host manda lo stato desktop per differenze a questa connessione
/// (PERF-029)? Serve la capacita' negoziata, una versione compatibile e
/// nessun ritorno al percorso vecchio: a una macchina vecchia o con
/// `Legacy::LinkDelta` resta lo snapshot intero (R-MI-10).
fn subscriber_wants_delta(capabilities: &[String], version: &str, legacy: bool) -> bool {
    !legacy
        && versions_compatible(version, VERSION)
        && capabilities.iter().any(|capability| capability == CAPABILITY_STATE_DELTA)
}

/// Capacita' annunciate all'hello (PF-L1, PERF-029). Separate dal `Runtime`
/// per provare gli interruttori legacy senza avviare il collegamento.
fn hello_capabilities(legacy_push: bool, legacy_delta: bool) -> Vec<String> {
    // D-P5: con `linkPush` acceso non si annuncia nulla di nuovo, ne' in
    // uscita ne' in entrata (R-MI-10).
    if legacy_push { return vec!["lane-visibility/1".to_owned()]; }
    let mut capabilities = vec![CAPABILITY_GIT_STATE.to_owned(), CAPABILITY_GIT_STATE_BEAT.to_owned()];
    if !legacy_delta { capabilities.push(CAPABILITY_STATE_DELTA.to_owned()); }
    capabilities.push(CAPABILITY_GIT_PANEL.to_owned());
    capabilities.push("lane-visibility/1".to_owned());
    capabilities
}

/// Impronte annunciate da un peer (PF-L3): aggiorna lo specchio per macchina e
/// restituisce le radici la cui impronta e' cambiata. Separata dal `Runtime`
/// per provare «annuncio perso -> una sola rilettura» senza rete.
fn announced_changes(known: &mut AnnouncedHeads, machine: &str, heads: &[HeadsAnnounce], rotation: u32) -> Vec<String> {
    let prefix = format!("{machine}\u{0}");
    let beat = {
        let counter = known.beats.entry(machine.to_owned()).or_insert(0);
        *counter += 1;
        *counter
    };
    let mut changed = Vec::new();
    for announce in heads.iter().take(MAX_ANNOUNCED_ROOTS) {
        // Una voce fuori misura non e' un annuncio: si scarta invece di
        // trattenerla (la lista arriva da un'altra macchina).
        if announce.root.is_empty() || announce.root.len() > MAX_ANNOUNCED_ROOT_LEN
            || announce.fingerprint.len() > MAX_FINGERPRINT_LEN { continue; }
        let key = format!("{prefix}{}", announce.root);
        let same = known.entries.get(&key).is_some_and(|(fingerprint, _)| *fingerprint == announce.fingerprint);
        if !same { changed.push(announce.root.clone()); }
        known.entries.insert(key, (announce.fingerprint.clone(), beat));
    }
    // Una radice esce dallo specchio solo se manca da un giro completo della
    // finestra: uscire dalla finestra di questo battito non e' un cambio, e
    // trattarlo cosi' farebbe rileggere a ogni giro ogni radice oltre il tetto.
    // Il giro dichiarato ha un tetto, cosi' la mappa resta limitata.
    let keep = u64::from(rotation.clamp(1, MAX_ANNOUNCE_ROTATION));
    known.entries.retain(|key, (_, seen)| !key.starts_with(&prefix) || beat.saturating_sub(*seen) <= keep);
    changed
}
/// Frequenza del controllo di raggiungibilita' del relay (R-MI-30): ogni 30 s
/// quando il collegamento e' acceso, e a ogni cambio di stato della config.
const RELAY_CHECK_INTERVAL: Duration = Duration::from_secs(30);

/// Versione stabile di confronto: `major.minor.patch` senza suffissi prerelease.
///
/// Le nightly restano sullo stesso codice e differiscono solo per il numero di
/// build: `1.10.1-nightly.1794865373032` e `1.10.1-nightly.1795999999999` sono
/// la stessa build logica e devono potersi collegare (R-MI-10). Confrontare la
/// stringa intera le farebbe sembrare incompatibili e le due finestre si
/// bloccherebbero a vicenda senza motivo. Il cambio di protocollo resta il
/// vero spartiacque: `PROTOCOL` coincide e la base stabile coincide.
fn stable_version(version: &str) -> &str {
    match version.split_once('-') {
        Some((base, _suffix)) => base,
        None => version,
    }
}

/// Due istanze si capiscono se il protocollo coincide e la base stabile
/// (major.minor.patch) coincide. Il campo `protocol` e' gia' nell'hello.
fn versions_compatible(a: &str, b: &str) -> bool {
    stable_version(a) == stable_version(b)
}

/// Comandi ammessi anche verso una macchina con versione incompatibile:
/// servono ad aggiornarla (R-MI-10, R-MI-38). Stesso elenco di
/// `UPDATE_COMMANDS` in `src/lib/backend/ipc.ts`. Il download e l'installazione
/// partono soltanto sulla macchina che ha verificato la release.
const UPDATE_COMMANDS: &[&str] = &[
    "get_studio_version", "check_studio_update", "studio_update_remote_start",
    "studio_update_remote_status",
];

/// Conta un fallimento del battito per un peer e dice se la connessione va
/// chiusa (`HEARTBEAT_MAX_FAILURES` di fila). Separata da `Runtime` per
/// essere provata senza rete; il successo azzera il contatore.
fn register_heartbeat_failure(failures: &mut HashMap<String, u8>, peer: &str) -> bool {
    let count = failures.entry(peer.to_owned()).and_modify(|count| *count = count.saturating_add(1)).or_insert(1);
    if *count >= HEARTBEAT_MAX_FAILURES {
        failures.remove(peer);
        true
    } else {
        false
    }
}

/// Millisecondi epoch correnti; `0` se l'orologio e' precedente all'epoch
/// (impossibile in pratica, ma mai fallire l'hello per questo).
pub(crate) fn epoch_ms() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64).unwrap_or(0)
}

#[derive(Default)]
pub(crate) struct LinkManager {
    runtime: tokio::sync::Mutex<Option<Arc<Runtime>>>,
    /// Lo stesso runtime in uno slot leggibile senza il mutex async (RV-L6,
    /// C1). `detach_window` gira da `on_page_load`, cioe' mentre un comando
    /// puo' tenere il mutex dell'inizializzazione: con `try_lock` la
    /// ricarica della finestra non staccava le sottoscrizioni remote e
    /// lasciava un consumatore registrato sull'host per sempre.
    live_runtime: parking_lot::RwLock<Option<Arc<Runtime>>>,
    configuration_gate: tokio::sync::Mutex<()>,
    // Il deposito corto si ritira una volta sola: conserva il codice completo
    // solo mentre la finestra chiede conferma per il cambio di relay.
    pair_relay_confirmation: Mutex<Option<RelayConfirmation>>,
    /// Chiave della macchina sparita dal portachiavi (R-MI-43): lo stato lo
    /// dice alla finestra invece di un errore generico.
    key_missing: std::sync::atomic::AtomicBool,
    /// Ultimo errore di `Config::load` e fino a quando non si riprova
    /// (S2-10): senza, ogni comando successivo rileggeva il portachiavi.
    load_error: Mutex<Option<String>>,
    load_retry_at: Mutex<Option<Instant>>,
}

struct Connected {
    connection: Connection,
    version: String,
    canonical: bool,
    /// Capacita' annunciate all'hello (PF-L1): senza `git-state/1` si
    /// continua a chiedere le cime come oggi (R-MI-10).
    capabilities: Vec<String>,
}
struct Invitation {
    token: String,
    expires: Instant,
}

struct RelayConfirmation {
    short_code: String,
    full_code: String,
    expires: Instant,
}

/// Richiesta di abbinamento in rete locale in attesa di risposta (R-MI-54,
/// D-F1). Una richiesta rifiutata o scaduta viene tolta senza lasciare stato:
/// nessun peer scritto, nessun invito consumato.
struct PendingPair {
    /// La conferma dell'utente su questa macchina: `true`/`false` dal
    /// percorso che mostra le sei cifre (in arrivo o in uscita).
    answer: Option<tokio::sync::oneshot::Sender<bool>>,
    expires: Instant,
}

/// Toglie la richiesta da `pairs` all'uscita, anche quando la connessione
/// cade a meta' (RV-L2, R-MI-54).
///
/// Prima la rimozione era una riga dopo l'attesa: se il `future` veniva
/// abbandonato perche' l'altra macchina aveva chiuso il collegamento, la voce
/// restava per sempre e la finestra continuava a mostrare la conferma per una
/// richiesta che non poteva piu' rispondere.
struct PendingPairGuard<'a> {
    pairs: &'a Mutex<HashMap<String, PendingPair>>,
    request_id: String,
}

impl Drop for PendingPairGuard<'_> {
    fn drop(&mut self) {
        self.pairs.lock().remove(&self.request_id);
    }
}

/// Attesa della risposta dell'utente, con il timeout della conferma a sei
/// cifre. La scadenza e' un parametro (e non `PAIR_TIMEOUT` letto dentro)
/// perche' il test possa provarla senza aspettare due minuti: il difetto
/// RV-L2 era proprio un timeout sbagliato, non la durata.
async fn await_pair_answer(answer: &mut std::pin::Pin<Box<tokio::sync::oneshot::Receiver<bool>>>, limit: Duration) -> bool {
    tokio::time::timeout(limit, answer.as_mut())
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(false)
}

/// Posti dei comandi che arrivano da un'altra macchina, divisi per priorita'
/// (TM-11, R-MI-89): una sincronizzazione grande o un controllo di quota non
/// devono occupare tutti i posti e far aspettare il clic di qualcuno. Otto
/// posti per i gesti (come prima) e quattro per il fondo, che non toglie mai
/// un posto a un gesto.
struct RequestPools {
    gesture: tokio::sync::Semaphore,
    background: tokio::sync::Semaphore,
}

impl RequestPools {
    fn new() -> Self {
        Self { gesture: tokio::sync::Semaphore::new(8), background: tokio::sync::Semaphore::new(4) }
    }

    async fn acquire(&self, background: bool) -> Result<tokio::sync::SemaphorePermit<'_>, String> {
        let pool = if background { &self.background } else { &self.gesture };
        pool.acquire().await.map_err(|_| "Remote command service is closed".to_string())
    }
}

/// Scrittura della configurazione viva (F11-L4): sotto `save_gate` si
/// rilegge lo stato e si salva quello, mai uno snapshot letto prima. Separata
/// da `Runtime` per provarla senza Tauri ne' portachiavi.
fn save_current(path: &std::path::Path, gate: &Mutex<()>, config: &Mutex<Config>) -> Result<(), String> {
    let _writing = gate.lock();
    let snapshot = config.lock().clone();
    let result = snapshot.save(path);
    if let Err(error) = &result {
        crate::studio_log::info("link", format!("Salvataggio instances.json: {error}"));
    }
    result
}

struct Runtime {
    app: tauri::AppHandle,
    id: String,
    /// Identita' di questo runtime, nuova a ogni avvio dell'app (S1-rpc-03):
    /// viaggia in `Reply::Opened`, cosi' il viewer sa che gli id numerici
    /// dell'host non valgono piu' e non prova a riagganciarsi per numero.
    instance: String,
    path: std::path::PathBuf,
    config: Mutex<Config>,
    endpoint: Mutex<Option<Endpoint>>,
    connections: Mutex<HashMap<String, Connected>>,
    invitation: Mutex<Option<Invitation>>,
    streams: Mutex<HashMap<String, Arc<streams::Subscription>>>,
    generation: AtomicU64,
    /// Posti dei comandi in arrivo, separati per priorita' (TM-11, R-MI-89).
    requests: RequestPools,
    stream_slots: tokio::sync::Semaphore,
    connecting: Mutex<std::collections::HashSet<String>>,
    /// Ultimo battito riuscito per peer: dice a `reconnect_now` quali
    /// connessioni riprovare con un Ping, senza farlo a ogni ritorno in primo
    /// piano (R-MI-90).
    heartbeats: Mutex<HashMap<String, Instant>>,
    actions: Mutex<HashMap<String, host::PendingAction>>,
    snapshot: tokio::sync::watch::Sender<Option<Arc<host::PublishedState>>>,
    events: tokio::sync::broadcast::Sender<Arc<host::HostEvent>>,
    peer_states: Mutex<HashMap<String, Arc<String>>>,
    /// Ultima impronta delle cime annunciata da ogni peer per radice
    /// (PF-L3), chiave `<macchina>\u{0}<radice>`: se il battito ne porta una
    /// diversa, l'annuncio dell'altra macchina e' andato perso e la finestra
    /// rilegge le cime una volta.
    announced_heads: Mutex<AnnouncedHeads>,
    /// Posizione della finestra di radici annunciate nel battito (PF-L3):
    /// oltre il tetto si ruota, cosi' nessun progetto resta senza recupero.
    announce_cursor: AtomicU64,
    roots: parking_lot::RwLock<access::Roots>,
    /// Ultimo esito del controllo di raggiungibilita' del relay (R-MI-30).
    /// `None` finche' non c'e' stato un controllo (es. collegamento spento).
    relay_reachable: Mutex<Option<bool>>,
    relay_check: tokio::sync::Notify,
    /// Cosa stanno facendo le sessioni aperte da un'altra macchina (R-MI-18).
    pub(crate) activity: activity::SharedActivity,
    /// Reclami di esecuzione per progetto e ramo, locali e dei peer (S69,
    /// R-MI-94). Vive qui per essere serializzato su un lock solo.
    guard: guard::ExecutionGuard,
    /// Macchine viste in rete locale, solo mentre la scoperta e' accesa
    /// (R-MI-54). Annuncio e ascolto vivono dentro `discovery`.
    discovery: Mutex<Option<discovery::Session>>,
    /// Richieste di abbinamento in rete locale in attesa (R-MI-54), per id.
    pairs: Mutex<HashMap<String, PendingPair>>,
    /// Relay con cui l'endpoint vivo e' stato costruito: vuoto quando la
    /// scoperta in rete locale ha acceso un endpoint senza relay (R-MI-54).
    /// Serve a capire che un codice con relay richiede di ripartire.
    endpoint_relay: Mutex<String>,
    /// Serializza la costruzione dell'endpoint (S2-17): `link_discovery_start`
    /// e `devices_set_server` non passano da `configuration_gate`, e due
    /// `bind()` concorrenti lasciavano vivo un secondo endpoint con la stessa
    /// `generation`.
    start_gate: tokio::sync::Mutex<()>,
    /// Ultimo stato emesso su `link:status` (S2-03): il giro di riconnessione
    /// gira ogni 5 s anche quando nulla cambia, e ogni emissione faceva
    /// ripartire tutti gli effetti della finestra.
    last_status: Mutex<Option<String>>,
    /// Righe di log gia' contate per (peer, comando), scritte in un riepilogo
    /// ogni `LINK_LOG_SUMMARY_INTERVAL` (S2-07, S2-15).
    log_counts: Mutex<HashMap<String, u64>>,
    log_summary_at: Mutex<Instant>,
    /// Un salvataggio di `instances.json` alla volta, ma fuori dal lock della
    /// config (S2-14).
    save_gate: Mutex<()>,
    /// Quando `lastSeen` di ogni peer e' stato scritto su disco l'ultima volta
    /// (S2-14): in memoria cambia a ogni battito, il file ogni qualche minuto.
    last_persisted_seen: Mutex<HashMap<String, u64>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LinkStatus {
    enabled: bool,
    name: String,
    machine_id: String,
    platform: &'static str,
    relay_url: String,
    has_relay_token: bool,
    /// Esito del controllo di raggiungibilita' del relay (R-MI-30): `null`
    /// finche' non c'e' stato un controllo, poi `true`/`false`.
    relay_reachable: Option<bool>,
    peers: Vec<PeerStatus>,
    /// La chiave della macchina non c'e' piu' nel portachiavi (R-MI-43).
    key_missing: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PeerStatus {
    id: String,
    name: String,
    permissions: catalog::Permissions,
    online: bool,
    compatible: bool,
    version: Option<String>,
    /// Capacita' annunciate dalla macchina (PF-L1): la finestra le usa per
    /// smettere di chiedere le cime quando l'altra lato sa annunciarle.
    capabilities: Vec<String>,
    route: Option<&'static str>,
    latency_ms: Option<f64>,
    last_seen: Option<u64>,
}

impl LinkManager {
    /// Stacca le superfici remote di una finestra che si ricarica (S1-rpc-02,
    /// C1). Il `Runtime` esiste solo dopo l'inizializzazione del collegamento:
    /// prima non c'e' nessuna iscrizione da staccare.
    pub(crate) fn detach_window(&self, label: &str) {
        // Slot sincrono (RV-L6): leggere il mutex async qui poteva fallire
        // proprio durante una ricarica, lasciando le superfici remote aperte.
        let runtime = self.live_runtime.read().clone();
        if let Some(runtime) = runtime { runtime.detach_window(label); }
    }

    /// Radici dei progetti pubblicate dalla finestra, per lo sfogliatore
    /// (`fs_browse`). Non avvia il collegamento: senza runtime non c'e' uno
    /// snapshot pubblicato, quindi nemmeno una scorciatoia da mostrare.
    pub(crate) fn browse_roots(&self) -> Vec<std::path::PathBuf> {
        let runtime = self.live_runtime.read().clone();
        runtime.map(|runtime| runtime.roots.read().canonical()).unwrap_or_default()
    }

    /// Permesso File del peer e radici per lo sfogliatore (D-C5). Il comando
    /// arriva solo dal runtime del collegamento: senza runtime o senza peer
    /// abbinato non c'e' una macchina da servire.
    pub(crate) fn browse_access(&self, peer: &str) -> Result<(bool, Vec<std::path::PathBuf>), String> {
        let runtime = self.live_runtime.read().clone().ok_or("Session link is not ready")?;
        let files = {
            let config = runtime.config.lock();
            config.peers.get(peer).ok_or(PAIRING_REVOKED)?.permissions.files
        };
        let roots = runtime.roots.read().canonical();
        Ok((files, roots))
    }

    async fn runtime(&self, app: &tauri::AppHandle) -> Result<Arc<Runtime>, String> {        let mut guard = self.runtime.lock().await;
        if let Some(runtime) = guard.as_ref() { return Ok(runtime.clone()); }
        let path = config::path(app)?;
        // `Config::load` legge il portachiavi di sistema, che puo' aprire un
        // dialogo e bloccare a lungo: sul worker tokio fermerebbe ogni altro
        // comando async, questo compreso (S2-10). L'esito negativo si ricorda
        // con un backoff: senza, ogni chiamata successiva rileggeva il
        // portachiavi e riproponeva il dialogo.
        if let Some(until) = *self.load_retry_at.lock() {
            if Instant::now() < until { return Err(self.load_error.lock().clone().unwrap_or_else(|| "Link startup failed".into())); }
        }
        let load_path = path.clone();
        let loaded = tokio::task::spawn_blocking(move || Config::load(&load_path))
            .await.map_err(|error| error.to_string())?;
        let config = match loaded {
            Ok(config) => {
                self.key_missing.store(false, Ordering::SeqCst);
                *self.load_error.lock() = None;
                *self.load_retry_at.lock() = None;
                config
            }
            Err(error) => {
                self.key_missing.store(config::key_missing(&path), Ordering::SeqCst);
                // Dieci secondi: abbastanza per non riproporre un dialogo a
                // ogni comando, poco perche' "Riprova" dall'interfaccia
                // (`link_reset_identity`, `link_configure`) abbia effetto.
                *self.load_error.lock() = Some(error.clone());
                *self.load_retry_at.lock() = Some(Instant::now() + LOAD_RETRY);
                return Err(error);
            }
        };
        let id = config.secret()?.public().to_string();
        let runtime = Arc::new(Runtime {
            app: app.clone(), path, config: Mutex::new(config), endpoint: Mutex::new(None),
            id,
            instance: uuid::Uuid::new_v4().to_string(),
            connections: Mutex::new(HashMap::new()), invitation: Mutex::new(None), generation: AtomicU64::new(0),
            streams: Mutex::new(HashMap::new()),
            requests: RequestPools::new(),
            stream_slots: tokio::sync::Semaphore::new(128),
            connecting: Mutex::new(std::collections::HashSet::new()),
            heartbeats: Mutex::new(HashMap::new()),
            actions: Mutex::new(HashMap::new()),
            snapshot: tokio::sync::watch::channel(None).0,
            events: tokio::sync::broadcast::channel(64).0,
            peer_states: Mutex::new(HashMap::new()),
            announced_heads: Mutex::new(AnnouncedHeads::default()),
            announce_cursor: AtomicU64::new(0),
            roots: parking_lot::RwLock::new(access::Roots::default()),
            relay_reachable: Mutex::new(None),
            relay_check: tokio::sync::Notify::new(),
            activity: Arc::new(activity::Activity::default()),
            guard: guard::ExecutionGuard::default(),
            discovery: Mutex::new(None),
            pairs: Mutex::new(HashMap::new()),
            endpoint_relay: Mutex::new(String::new()),
            start_gate: tokio::sync::Mutex::new(()),
            last_status: Mutex::new(None),
            log_counts: Mutex::new(HashMap::new()),
            log_summary_at: Mutex::new(Instant::now()),
            save_gate: Mutex::new(()),
            last_persisted_seen: Mutex::new(HashMap::new()),
        });
        *guard = Some(runtime.clone());
        // Lo slot sincrono vede il runtime prima dell'avvio: `detach_window`
        // puo' arrivare in qualunque momento e non deve trovarlo vuoto.
        *self.live_runtime.write() = Some(runtime.clone());
        runtime.listen_host_events();
        runtime.start().await?;
        Ok(runtime)
    }
}

impl Runtime {
    /// Azione `execution_guard` (S69, R-MI-94): il registro vive qui, non
    /// nella finestra. Le richieste di un peer usano l'id autenticato come
    /// proprietario dei reclami; la finestra locale passa `peer = None`.
    pub(super) fn guard_action(&self, peer: Option<&str>, command: &Value) -> Result<Value, String> {
        let action = command.get("action").cloned().unwrap_or_else(|| json!({}));
        let snapshot = match peer {
            Some(id) => self.guard.apply_peer(id, &action)?,
            None => self.guard.apply_local(&self.id, &action)?,
        };
        // `from` dice chi ha provocato l'aggiornamento: la finestra usa
        // l'id del peer per rimpiazzare i suoi reclami, senza scambiarli con
        // quelli di altre macchine.
        let event = json!({ "from": peer.unwrap_or("local"), "snapshot": &snapshot });
        let _ = self.app.emit_to("main", "link:execution-guard", event);
        serde_json::to_value(snapshot).map_err(|error| error.to_string())
    }

    fn status(&self) -> Result<LinkStatus, String> {
        let config = self.config.lock();
        let connections = self.connections.lock();
        let peers = config.peers.iter().map(|(id, peer)| {
            let connected = connections.get(id).filter(|entry| entry.connection.close_reason().is_none());
            let (route, latency_ms) = connected.map_or((None, None), |entry| {
                let paths = entry.connection.paths();
                let Some(path) = paths.iter().find(|path| path.is_selected()) else { return (None, None); };
                // Passi di 10 ms: il confronto fra due stati deve vedere la
                // stessa latenza quando non e' cambiata in modo percepibile
                // (S2-03).
                let latency = entry.connection.rtt(path.id())
                    .map(|duration| (duration.as_secs_f64() * 100.0).round() / 100.0);
                (Some(if path.is_ip() { "direct" } else { "relay" }), latency)
            });
            PeerStatus {
                id: id.clone(), name: peer.name.clone(), permissions: peer.permissions,
                online: connected.is_some(), compatible: connected.is_none_or(|entry| versions_compatible(&entry.version, VERSION)),
                version: connected.map(|entry| entry.version.clone()),
                capabilities: connected.map(|entry| entry.capabilities.clone()).unwrap_or_default(),
                route, latency_ms,
                last_seen: peer.last_seen,
            }
        }).collect();
        Ok(LinkStatus { enabled: config.enabled, name: config.name.clone(), machine_id: self.id.clone(),
            platform: std::env::consts::OS,
            relay_url: config.relay_url.clone(), has_relay_token: !config.relay_token.is_empty(),
            relay_reachable: *self.relay_reachable.lock(), peers, key_missing: false })
    }

    /// Emissione dello stato alle finestre. Il giro di riconnessione la chiama
    /// ogni 5 s, ma quasi sempre non e' cambiato niente: emetterla lo stesso
    /// faceva ripartire tutti gli effetti della finestra e, per uno di loro, un
    /// `get_omp_version` verso ogni peer (S2-03, S3-link-front-01/-02).
    /// La latenza entra nello stato arrotondata a passi di 10 ms: cambia a ogni
    /// giro di qualche frazione di ms, e da sola non e' una notizia.
    fn changed(&self) {
        let Ok(status) = self.status() else { return };
        let Ok(serialized) = serde_json::to_string(&status) else { return };
        {
            let mut last = self.last_status.lock();
            if last.as_deref() == Some(serialized.as_str()) { return; }
            *last = Some(serialized);
        }
        let _ = self.app.emit("link:status", &status);
    }

    async fn start(self: &Arc<Self>) -> Result<(), String> {
        self.start_with(false).await
    }

    /// `start` con `force` per la sola scoperta in rete locale (R-MI-54): il
    /// percorso «Aggiungi dispositivo» deve funzionare anche a collegamento
    /// spento e senza relay, altrimenti la prima macchina non potrebbe
    /// abbinarne nessuna.
    async fn start_with(self: &Arc<Self>, force: bool) -> Result<(), String> {
        // Due avvii concorrenti costruivano due endpoint con la stessa
        // `generation` (S2-17): accept, battito e giro di connessione
        // duplicati. Qui si serializza l'intera costruzione.
        let _starting = self.start_gate.lock().await;
        let (enabled, relay_url, token, secret) = {
            let config = self.config.lock();
            (config.enabled, config.relay_url.clone(), config.relay_token.clone(), config.secret()?)
        };
        if !enabled && !force {
            // Collegamento spento: nessun relay da verificare (R-MI-30).
            *self.relay_reachable.lock() = None;
            return Ok(());
        }
        if self.endpoint.lock().is_some() { return Ok(()); }
        // R-MI-54: il percorso «Aggiungi dispositivo › rete locale» deve
        // funzionare anche prima che esista un relay configurato. Senza
        // indirizzo l'endpoint non usa relay (solo via diretta); appena il
        // codice ne adotta uno, `start` viene richiamato con l'indirizzo.
        let relay_mode = if relay_url.trim().is_empty() {
            RelayMode::Disabled
        } else {
            let url: RelayUrl = relay_url.parse().map_err(|_| "Invalid iroh relay URL")?;
            let mut relay_map = RelayMode::custom([url]).relay_map();
            if !token.is_empty() { relay_map = relay_map.with_auth_token(token); }
            RelayMode::Custom(relay_map)
        };
        let endpoint = Endpoint::builder(presets::Minimal)
            .secret_key(secret).relay_mode(relay_mode)
            .ca_tls_config(CaTlsConfig::system())
            // L'ALPN dell'abbinamento in rete locale resta registrato sempre;
            // accettarlo richiede pero' la scoperta accesa (vedi `accept_pair`).
            .alpns(vec![ALPN.to_vec(), discovery::PAIR_ALPN.to_vec()])
            .bind().await.map_err(|error| format!("Starting instance link: {error}"))?;
        *self.endpoint.lock() = Some(endpoint.clone());
        *self.endpoint_relay.lock() = relay_url.trim().to_owned();
        let generation = self.generation.load(Ordering::SeqCst);
        let runtime = self.clone();
        let accepting = endpoint.clone();
        tauri::async_runtime::spawn(async move {
            while let Some(incoming) = accepting.accept().await {
                let runtime = runtime.clone();
                tauri::async_runtime::spawn(async move {
                    // RV-L2: `CONNECT_TIMEOUT` copre solo l'handshake QUIC e
                    // ALPN, cioe' quello che una controparte lenta o ostile
                    // puo' tirare per le lunghe. L'abbinamento in rete locale
                    // ha bisogno di due minuti (`discovery::PAIR_TIMEOUT`):
                    // chiuderlo dopo 20 s rendeva inutile la conferma a sei
                    // cifre, che richiede di camminare fino all'altra macchina.
                    let handshake = tokio::time::timeout(CONNECT_TIMEOUT, async {
                        let connection = incoming.await.map_err(|error| error.to_string())?;
                        Ok::<_, String>((connection.alpn() == discovery::PAIR_ALPN, connection))
                    }).await;
                    let (pairing, connection) = match handshake {
                        Ok(Ok(handshake)) => handshake,
                        Ok(Err(error)) => {
                            crate::studio_log::info("link", format!("Collegamento rifiutato: {error}"));
                            return;
                        }
                        Err(_) => {
                            // Solo l'handshake e' a tempo: un peer lento o
                            // ostile non deve tenere aperto un `accept`.
                            crate::studio_log::info("link", "Collegamento rifiutato: connessione scaduta");
                            return;
                        }
                    };
                    let outcome = if pairing {
                        runtime.accept_pair(connection).await
                    } else {
                        runtime.accept(connection, generation).await
                    };
                    if let Err(error) = outcome {
                        crate::studio_log::info("link", format!("Collegamento rifiutato: {error}"));
                    }
                });
            }
        });
        // RV-L7: con il collegamento spento l'endpoint esiste solo per la
        // scoperta in rete locale. Il giro di riconnessione continuava invece
        // a chiamare ogni peer abbinato ogni 5 s: le altre macchine vedevano
        // questa comparire e sparire, e `authorize_hello` rifiutava ogni volta
        // con `link_disabled`.
        if enabled {
            let runtime = self.clone();
            tauri::async_runtime::spawn(async move {
                let mut last_wall = epoch_ms();
                loop {
                    if runtime.generation.load(Ordering::SeqCst) != generation { break; }
                    let own_id = endpoint.id().to_string();
                    // Solo il lato con l'id minore diala: due diali simultanei
                    // sarebbero due connessioni da chiudere (il giro nudge,
                    // sotto, e' l'eccezione spiegata in `reconnect_now`).
                    let peers: Vec<Address> = runtime.config.lock().peers.values()
                        .filter(|peer| own_id < peer.address.id)
                        .map(|peer| peer.address.clone()).collect();
                    for address in peers {
                        if runtime.live_connection(&address.id).is_some() { continue; }
                        runtime.dial(&endpoint, address, generation);
                    }
                    runtime.changed();
                    tokio::time::sleep(RECONNECT_INTERVAL).await;
                    if runtime.generation.load(Ordering::SeqCst) != generation { break; }
                    // R-MI-90: dopo una sospensione del sistema le connessioni
                    // di prima sono morte ma nessuno se n'e' accorto. Il salto
                    // dell'orologio di parete lo dice; si diala e si sonda
                    // subito, senza aspettare il giro dei battiti.
                    let wall = epoch_ms();
                    if wall_clock_jumped(last_wall, wall, RECONNECT_INTERVAL) {
                        crate::studio_log::info("link", "Risveglio del sistema: riconnessione immediata");
                        runtime.reconnect_now(true);
                    }
                    last_wall = wall;
                }
            });
        }
        // Raggiungibilita' del relay (R-MI-30): un controllo subito all'avvio
        // e poi ogni RELAY_CHECK_INTERVAL. L'esito e' nello stato e la
        // WebView lo legge con `link_status`; cambiamenti intermedi arrivano
        // con `link:status` da `changed()`. Col collegamento spento non c'e'
        // un relay da verificare (RV-L7): lo stato resta `null`.
        if !enabled { return Ok(()); }
        let runtime = self.clone();
        tauri::async_runtime::spawn(async move {
            let client = reqwest::Client::new();
            loop {
                if runtime.generation.load(Ordering::SeqCst) != generation { break; }
                let url = runtime.config.lock().relay_url.clone();
                let reached = relay::relay_reachable(&client, &url).await;
                if runtime.generation.load(Ordering::SeqCst) != generation { break; }
                *runtime.relay_reachable.lock() = reached;
                runtime.changed();
                tokio::select! {
                    _ = tokio::time::sleep(RELAY_CHECK_INTERVAL) => {},
                    _ = runtime.relay_check.notified() => {},
                }
            }
        });
        // Battito verso i peer collegati: un Ping ogni HEARTBEAT_INTERVAL,
        // HEARTBEAT_TIMEOUT per la risposta, due fallimenti di fila chiudono
        // la connessione cosi' `link:status` passa offline in pochi secondi
        // invece di aspettare i timeout di iroh. Col collegamento spento non
        // c'e' nessuna connessione da tenere viva, e si esce prima (RV-L7).
        let runtime = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut failures: HashMap<String, u8> = HashMap::new();
            // Cadenza fissa di HEARTBEAT_INTERVAL (PF-L3 «entro 10 s»): un
            // intervallo, non una pausa dopo il lavoro, cosi' il giro non si
            // allunga del tempo speso ad aspettare i peer. Il primo battito e'
            // dopo un intervallo, come prima; un giro lungo sposta i successivi
            // invece di farne partire due di fila.
            let mut ticker = heartbeat_ticker();
            loop {
                if runtime.generation.load(Ordering::SeqCst) != generation { break; }
                ticker.tick().await;
                if runtime.generation.load(Ordering::SeqCst) != generation { break; }
                // Un peer lento non deve ritardare il battito degli altri: si
                // parte tutti insieme, ognuno con la sua scadenza.
                let connected: Vec<(Connection, bool)> = runtime.connections.lock()
                    .values().filter(|entry| entry.connection.close_reason().is_none())
                    .map(|entry| (entry.connection.clone(), runtime.announces(entry)))
                    .collect();
                // Le impronte si calcolano una volta per giro, non per peer
                // (PF-L3): sono le stesse per tutte le macchine abbinate.
                let mut heads: Option<(Vec<HeadsAnnounce>, u32)> = None;
                let mut pings = Vec::with_capacity(connected.len());
                for (connection, announces) in connected {
                    let announced = if announces {
                        Some(heads.get_or_insert_with(|| runtime.local_heads()).clone())
                    } else { None };
                    pings.push(tauri::async_runtime::spawn(async move {
                        let peer = connection.remote_id().to_string();
                        let outcome = tokio::time::timeout(HEARTBEAT_TIMEOUT, ping_peer(&connection, announced)).await;
                        (peer, connection, outcome)
                    }));
                }
                for ping in pings {
                    let Ok((peer, connection, outcome)) = ping.await else { continue };
                    match outcome {
                        Ok(Ok(())) => {
                            failures.remove(&peer);
                            runtime.heartbeats.lock().insert(peer.clone(), Instant::now());
                            // Un minuto basta per datare il contatto senza
                            // riscrivere il config a ogni battito.
                            let _ = runtime.touch_peer(&peer);
                        }
                        _ => runtime.note_heartbeat_failure(&mut failures, &peer, &connection),
                    }
                }
            }
        });
        Ok(())
    }

    /// Registra un fallimento del battito e chiude la connessione al secondo
    /// consecutivo: a quel punto il giro di riconnessione la ristabilisce
    /// rapidamente, ma `link:status` smette di mostrare online un peer morto.
    fn note_heartbeat_failure(&self, failures: &mut HashMap<String, u8>, peer: &str, connection: &Connection) {
        if register_heartbeat_failure(failures, peer) {
            connection.close(0u32.into(), b"heartbeat timeout");
            self.heartbeats.lock().remove(peer);
            self.changed();
        }
    }

    /// Un tentativo di connessione, senza doppioni: `connecting` impedisce due
    /// diali verso lo stesso peer e `register` chiude il doppione che dovesse
    /// comunque arrivare da entrambi i lati.
    fn dial(self: &Arc<Self>, endpoint: &Endpoint, address: Address, generation: u64) {
        if !self.connecting.lock().insert(address.id.clone()) { return; }
        let runtime = self.clone();
        let endpoint = endpoint.clone();
        tauri::async_runtime::spawn(async move {
            let _ = tokio::time::timeout(CONNECT_TIMEOUT, runtime.connect(&endpoint, &address, None, generation)).await;
            runtime.connecting.lock().remove(&address.id);
        });
    }

    /// Riconnessione immediata (R-MI-90): la chiede il risveglio del sistema,
    /// `link_reconnect_now` (finestra in primo piano, rete tornata) e la scheda
    /// che si rivede.
    ///
    /// Il dialogo puo' partire da entrambi i lati. Il giro periodico usa la
    /// regola `own_id < peer.id` per non dialare in due, ma dopo una
    /// sospensione il lato che si sveglia per primo puo' essere quello con
    /// l'id maggiore: aspettare l'altro vorrebbe dire restare offline finche'
    /// quello non si sveglia. Non restano doppioni perche' `register` tiene la
    /// connessione canonica e chiude l'altra, e `connecting` ferma i diali
    /// ripetuti dello stesso lato.
    ///
    /// `force` sonda anche le connessioni che sembrano fresche: dopo una
    /// sospensione `Instant` non e' avanzato (su macOS si ferma), quindi il
    /// battito sembra appena avvenuto mentre il peer non c'e' piu'.
    fn reconnect_now(self: &Arc<Self>, force: bool) {
        let Some(endpoint) = self.endpoint.lock().clone() else { return; };
        let generation = self.generation.load(Ordering::SeqCst);
        let peers: Vec<Address> = self.config.lock().peers.values().map(|peer| peer.address.clone()).collect();
        let now = Instant::now();
        for address in peers {
            let Some(connection) = self.live_connection(&address.id) else {
                self.dial(&endpoint, address, generation);
                continue;
            };
            let stale = force || self.heartbeats.lock().get(&address.id)
                .is_none_or(|at| now.saturating_duration_since(*at) > HEARTBEAT_INTERVAL);
            if !stale { continue; }
            // Una connessione che non risponde alla sonda si chiude: lo stato
            // passa offline e il giro periodico la ristabilisce.
            let runtime = self.clone();
            tauri::async_runtime::spawn(async move {
                if probe_connection(&connection).await {
                    runtime.heartbeats.lock().insert(address.id, Instant::now());
                } else {
                    connection.close(0u32.into(), b"not responding");
                    runtime.heartbeats.lock().remove(&address.id);
                    runtime.changed();
                }
            });
        }
    }

    async fn stop(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.relay_check.notify_one();
        *self.relay_reachable.lock() = None;
        self.invitation.lock().take();
        self.pairs.lock().clear();
        // L'annuncio in rete locale segue l'endpoint: senza endpoint non c'e'
        // niente da scoprire, e la sessione cadrebbe comunque.
        if let Some(session) = self.discovery.lock().take() { session.shutdown(); }
        let connections = std::mem::take(&mut *self.connections.lock());
        for (_, connected) in connections { connected.connection.close(0u32.into(), b"configuration changed"); }
        self.heartbeats.lock().clear();
        let endpoint = self.endpoint.lock().take();
        *self.endpoint_relay.lock() = String::new();
        if let Some(endpoint) = endpoint { endpoint.close().await; }
    }

    fn hello(&self, pairing: Option<String>) -> Result<Hello, String> {
        let endpoint = self.endpoint.lock().clone().ok_or(LINK_DISABLED)?;
        let config = self.config.lock();
        Ok(Hello { protocol: PROTOCOL, version: VERSION.into(), name: config.name.clone(),
            address: Address::from_endpoint(endpoint.addr(), &config.relay_url), pairing,
            // PF-L1: la capacita' si annuncia sempre; e' chi riceve a decidere
            // se usarla. Un peer piu' vecchio la ignora (R-MI-10).
            // `perfLegacy.linkPush` (D-P5) la toglie del tutto: con il
            // percorso vecchio non si deve vedere nessun traffico nuovo, ne'
            // in uscita ne' in entrata. Senza annunci non c'e' battito con le
            // impronte, quindi niente `git-state-beat/1` (RV11-03).
            capabilities: hello_capabilities(
                crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkPush),
                crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkDelta),
            ) })
    }

    fn authorize_hello(&self, connection: &Connection, hello: &Hello, generation: u64, initiated_pairing: bool) -> Result<(), String> {
        if generation != self.generation.load(Ordering::SeqCst) { return Err("Obsolete connection".into()); }
        if hello.protocol != PROTOCOL { return Err(VERSION_INCOMPATIBLE.into()); }
        let id = connection.remote_id().to_string();
        if hello.address.id != id { return Err("Endpoint identity mismatch".into()); }
        let now = epoch_ms();
        let mut config = self.config.lock();
        if !config.enabled { return Err(LINK_DISABLED.into()); }
        hello.address.endpoint(&config.relay_url)?;
        let mut changed = false;
        if !config.peers.contains_key(&id) {
            if !initiated_pairing {
                let mut invitation = self.invitation.lock();
                let valid = invitation.as_ref().is_some_and(|entry| entry.expires > Instant::now()
                    && hello.pairing.as_deref() == Some(entry.token.as_str()));
                if !valid { return Err("Device is not paired, or pairing code expired".into()); }
                invitation.take();
            }
            if !versions_compatible(&hello.version, VERSION) { return Err(VERSION_INCOMPATIBLE.into()); }
            config.peers.insert(id.clone(), Peer { name: hello.name.clone(), address: hello.address.clone(), permissions: catalog::Permissions::default(), last_seen: Some(now) });
            changed = true;
        } else if let Some(peer) = config.peers.get_mut(&id) {
            // Gli indirizzi diretti cambiano con la rete, l'identita' resta la chiave QUIC.
            peer.address = hello.address.clone();
            peer.name = hello.name.clone();
            peer.last_seen = Some(now);
            changed = true;
        }
        // Il lock si lascia prima di scrivere (S2-14): lo stesso `config` lo
        // prendono `authorize` a ogni frame e `status()` ogni giro, e l'fsync
        // di `instances.json` li faceva aspettare.
        drop(config);
        if changed { let _ = self.persist(); }
        Ok(())
    }

    /// Il battito persiste al massimo ogni qualche minuto per peer: a R-MI-29
    /// basta la granularita' del giorno (S2-14). `lastSeen` in memoria cambia a
    /// ogni battito, il file no.
    fn touch_peer(&self, id: &str) -> Result<(), String> {
        let now = epoch_ms();
        if self.last_persisted_seen.lock().get(id).is_some_and(|last| now.saturating_sub(*last) < PEER_SEEN_PERSIST_MS) {
            return Ok(());
        }
        let mut config = self.config.lock();
        let Some(peer) = config.peers.get_mut(id) else { return Ok(()) };
        peer.last_seen = Some(now);
        drop(config);
        self.last_persisted_seen.lock().insert(id.to_owned(), now);
        self.persist()
    }

    /// Scrittura di `instances.json` fuori dal lock della config, una alla
    /// volta (S2-14) e sempre dallo stato vivo (F11-L4): sotto `save_gate` si
    /// rilegge la configurazione e si salva quella. Lo snapshot che il
    /// chiamante aveva in mano non si usa: fra il drop del lock e la
    /// scrittura una revoca o un permesso tolto possono aver cambiato lo
    /// stato, e il file vecchio li riportava in vita.
    fn persist(&self) -> Result<(), String> {
        save_current(&self.path, &self.save_gate, &self.config)
    }

    /// Regola pura della revoca propagata (R-MI-34): chi riceve accetta solo
    /// da un peer abbinato, non revoca se stesso ne' il mittente. Separata
    /// per essere provata senza rete ne' stato.
    fn accept_propagated_revoke(from_peer: &str, self_id: &str, target: &str, from_is_paired: bool) -> bool {
        from_is_paired && target != self_id && target != from_peer
    }

    /// Revoca un peer applicando la regola, anche quando l'operazione arriva
    /// da un'altra macchina abbinata.
    fn propagated_revoke(&self, from_peer: &str, target: &str) -> Result<(), String> {
        let mut config = self.config.lock();
        // Solo una macchina con Agenti o Terminale (che equivale gia' a una
        // shell, R-MI-09) puo' far revocare altre macchine: con la sola Lettura
        // un portatile rubato staccherebbe fra loro tutte le altre.
        let paired = config.enabled && config.peers.get(from_peer)
            .is_some_and(|peer| !peer.permissions.confines_paths());
        if !Self::accept_propagated_revoke(from_peer, &self.id, target, paired) {
            return Err(crate::tr!("Revoca propagata non consentita", "Propagated revocation is not allowed").into());
        }
        {
            let mut updated = config.clone();
            updated.peers.remove(target);
            *config = updated;
        }
        drop(config);
        self.persist()?;
        if let Some(connected) = self.connections.lock().remove(target) {
            connected.connection.close(1u32.into(), b"pairing revoked");
        }
        // Anche chi ha revocato qui deve fermare le azioni gia' consegnate
        // alla finestra di quella macchina (RV11-19), non solo l'host che
        // riceve la propagazione.
        self.cancel_actions_for_peer(target);
        self.peer_states.lock().remove(target);
        self.heartbeats.lock().remove(target);
        // F11-E4: i percorsi osservati per conto della macchina revocata non
        // servono piu' a nessuno.
        crate::file_watch::detach_peer(&self.app, target);
        self.changed();
        Ok(())
    }

    /// La propagazione precede la revoca locale. Le macchine spente non
    /// ricevono la richiesta; i fallimenti in linea sono riferiti alla UI.
    async fn revoke(&self, machine: &str, everywhere: bool) -> Result<(), String> {
        let mut failed = Vec::new();
        if everywhere {
            let connections: Vec<Connection> = self.connections.lock()
                .values().filter(|entry| entry.connection.close_reason().is_none())
                .map(|entry| entry.connection.clone()).collect();
            for connection in connections {
                let peer = connection.remote_id().to_string();
                if peer == machine { continue; }
                let send = async {
                    let (mut send, mut recv) = connection.open_bi().await.map_err(|error| error.to_string())?;
                    send_json(&mut send, &Operation::Revoke { id: machine.to_owned() }).await?;
                    send.finish().map_err(|error| error.to_string())?;
                    match read_json::<Reply>(&mut recv).await? {
                        Reply::Pong => Ok(()),
                        Reply::Error { error } => Err(format!("Propagation refused: {error}")),
                        _ => Err("Unexpected propagation reply".into()),
                    }
                };
                if let Err(error) = tokio::time::timeout(CONNECT_TIMEOUT, send).await.unwrap_or(Err("Propagation timed out".into())) {
                    failed.push(format!("{peer}: {error}"));
                }
            }
        }
        {
            let mut config = self.config.lock();
            let mut updated = config.clone();
            updated.peers.remove(machine);
            *config = updated;
        }
        self.persist()?;
        if let Some(connected) = self.connections.lock().remove(machine) {
            connected.connection.close(1u32.into(), b"pairing revoked");
        }
        self.cancel_actions_for_peer(machine);
        self.peer_states.lock().remove(machine);
        self.heartbeats.lock().remove(machine);
        // F11-E4: stessa pulizia della revoca propagata, per chi revoca qui.
        crate::file_watch::detach_peer(&self.app, machine);
        if !failed.is_empty() {
            return Err(crate::tr!(
                format!("Revoca locale completata, ma non su tutte le macchine: {}", failed.join("; ")),
                format!("Local revocation completed, but not on all machines: {}", failed.join("; "))
            ));
        }
        Ok(())
    }

    /// Scrive un peer appena abbinato (R-MI-54). I permessi restano quelli
    /// gia' scelti dall'utente; per una macchina nuova valgono quelli iniziali
    /// di R-MI-09 (`Permissions::default`).
    fn add_peer(&self, peer: Peer) -> Result<(), String> {
        let mut config = self.config.lock();
        let mut updated = config.clone();
        // Un abbinamento in rete locale aggiorna l'indirizzo ma non i permessi
        // gia' scelti: quelli sono dell'utente (R-MI-09), non del trasporto.
        let previous = updated.peers.get(peer.address.id.as_str()).map(|existing| existing.permissions);
        let mut peer = peer;
        if let Some(permissions) = previous { peer.permissions = permissions; }
        updated.peers.insert(peer.address.id.clone(), peer);
        // Un abbinamento esplicito accende il collegamento: `authorize_hello`
        // rifiuta i peer quando e' spento, quindi senza questo le due macchine
        // risulterebbero abbinate ma mai collegate (R-MI-09, R-MI-54).
        updated.enabled = true;
        *config = updated;
        drop(config);
        self.persist()?;
        self.changed();
        Ok(())
    }

    /// Lato di chi riceve una richiesta di abbinamento in rete locale: mostra
    /// la conferma, risponde, e scrive il peer solo quando l'accettazione
    /// dell'utente e la conferma delle stesse cifre dall'altra macchina
    /// concordano (R-MI-54, D-F1).
    async fn accept_pair(self: &Arc<Self>, connection: Connection) -> Result<(), String> {
        let open = self.discovery.lock().is_some();
        if !open {
            connection.close(1u32.into(), b"pairing is not open");
            return Err("Local network discovery is not running".into());
        }
        let (mut send, mut recv) = connection.accept_bi().await.map_err(|error| error.to_string())?;
        let request: discovery::PairRequest = read_json(&mut recv).await?;
        let reply = |accept: bool, name: &str| discovery::PairReply { accept, name: name.to_owned(), version: VERSION.into() };
        let remote = connection.remote_id().to_string();
        let sas = discovery::sas(&self.id, &remote, &request.nonce);
        // Le due macchine devono leggere lo stesso numero: se il nonce non
        // torna, la richiesta non e' quella che l'altra schermata mostra.
        let admission = lan_admission(
            open, request.protocol, versions_compatible(&request.version, VERSION),
            request.address.id == remote, remote == self.id, sas == request.sas,
        );
        if let Err(refused) = admission {
            let name = self.config.lock().name.clone();
            send_json(&mut send, &reply(false, &name)).await?;
            let _ = send.finish();
            return Err(match refused {
                LanAdmission::Incompatible if request.protocol != PROTOCOL => VERSION_INCOMPATIBLE.into(),
                LanAdmission::Incompatible => VERSION_INCOMPATIBLE.to_string(),
                LanAdmission::IdentityMismatch => "Endpoint identity mismatch".into(),
                LanAdmission::SelfPair => "Cannot pair Studio with itself".into(),
                LanAdmission::ConfirmationMismatch => "Pairing confirmation does not match".into(),
                LanAdmission::DiscoveryClosed | LanAdmission::AwaitingAnswer => "Local network discovery is not running".into(),
            });
        }
        let request_id = uuid::Uuid::new_v4().simple().to_string();
        let (answer_tx, answer_rx) = tokio::sync::oneshot::channel();
        self.pairs.lock().insert(request_id.clone(), PendingPair {
            answer: Some(answer_tx), expires: Instant::now() + discovery::PAIR_TIMEOUT,
        });
        let prompt = discovery::PairPrompt {
            request_id: request_id.clone(), peer_id: remote.clone(), name: request.name.clone(),
            sas, direction: "incoming",
        };
        let _ = self.app.emit("link:pair_request", &prompt);
        // La guardia toglie la richiesta anche se questa funzione viene
        // abbandonata prima della risposta (connessione caduta, endpoint
        // fermato): senza, la voce restava per sempre.
        let _pending = PendingPairGuard { pairs: &self.pairs, request_id: request_id.clone() };
        let mut answer = Box::pin(answer_rx);
        // D-F1: si aspetta in corsa il consenso locale e l'annullamento
        // dell'altra macchina. Se l'altra chiude la richiesta, il dialogo qui
        // sparisce subito invece di restare due minuti su una richiesta che
        // non esiste piu'.
        let first = tokio::time::timeout(discovery::PAIR_TIMEOUT, race_pair(&mut answer, async {
            read_json::<discovery::PairConfirm>(&mut recv).await.ok()
        })).await.unwrap_or(PairEvent::Closed);
        let (accepted, confirmed) = match first {
            PairEvent::Local(accepted) => (accepted, None),
            PairEvent::Remote(confirm) if confirm.confirm => {
                // L'altra ha gia' confermato: resta solo il consenso locale.
                let accepted = await_pair_answer(&mut answer, discovery::PAIR_TIMEOUT).await;
                (accepted, Some(true))
            }
            // Annullamento dell'altra macchina o flusso chiuso: il dialogo si
            // chiude e non si risponde nulla.
            PairEvent::Remote(_) | PairEvent::Closed => {
                let _ = self.app.emit("link:pair_result", &json!({ "requestId": request_id, "ok": false }));
                return Ok(());
            }
        };
        let name = self.config.lock().name.clone();
        send_json(&mut send, &reply(accepted, &name)).await?;
        let _ = send.finish();
        // Rifiuto o silenzio: nessun peer scritto, nessun invito consumato.
        if !lan_pair_writes_peer(&LanAdmission::AwaitingAnswer, accepted) { return Ok(()); }
        // D-F1: il peer si scrive solo quando anche chi ha scelto conferma le
        // stesse cifre. Se la conferma e' gia' arrivata prima del consenso
        // locale non se ne legge una seconda; altrimenti arriva dopo la
        // nostra risposta, sullo stesso flusso.
        let confirmed = match confirmed {
            Some(value) => Some(value),
            None => tokio::time::timeout(discovery::PAIR_TIMEOUT, read_json::<discovery::PairConfirm>(&mut recv)).await
                .ok().and_then(Result::ok).map(|confirm| confirm.confirm),
        };
        if !discovery::pair_confirms_peer(confirmed) { return Ok(()); }
        self.add_peer(Peer {
            name: request.name.clone(), address: request.address.clone(),
            permissions: catalog::Permissions::default(), last_seen: Some(epoch_ms()),
        })?;
        Ok(())
    }

    /// Lato di chi sceglie una macchina in rete locale (R-MI-54, D-F1):
    /// propone l'abbinamento, mostra le stesse cifre dell'altra schermata e
    /// aspetta la conferma locale oltre alla risposta; senza il si' di
    /// entrambe non scrive nulla.
    async fn pair_lan(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let endpoint = self.endpoint.lock().clone().ok_or("Enable instance control first")?;
        let discovered = {
            let guard = self.discovery.lock();
            let session = guard.as_ref().ok_or("Local network discovery is not running")?;
            let found = session.peers.lock().get(id).cloned();
            found.ok_or("That machine is no longer on the local network")?
        };
        let address = discovered.endpoint_addr()?;
        let nonce = uuid::Uuid::new_v4().simple().to_string();
        let sas = discovery::sas(&self.id, id, &nonce);
        let own = self.hello(None)?;
        let request = discovery::PairRequest {
            protocol: PROTOCOL, version: VERSION.into(), name: own.name.clone(),
            address: own.address, nonce, sas: sas.clone(),
        };
        let request_id = uuid::Uuid::new_v4().simple().to_string();
        // D-F1: anche chi sceglie ha un canale di risposta, quello della
        // propria schermata. Prima qui non c'era e la conferma esisteva solo
        // sull'altra macchina.
        let (answer_tx, answer_rx) = tokio::sync::oneshot::channel();
        self.pairs.lock().insert(request_id.clone(), PendingPair {
            answer: Some(answer_tx), expires: Instant::now() + discovery::PAIR_TIMEOUT,
        });
        let _pending = PendingPairGuard { pairs: &self.pairs, request_id: request_id.clone() };
        let prompt = discovery::PairPrompt {
            request_id: request_id.clone(), peer_id: id.to_owned(), name: discovered.name.clone(),
            sas, direction: "outgoing",
        };
        let _ = self.app.emit("link:pair_request", &prompt);
        let mut answer = Box::pin(answer_rx);
        let exchange = async {
            let connection = endpoint.connect(address, discovery::PAIR_ALPN).await.map_err(|error| error.to_string())?;
            let (mut send, mut recv) = connection.open_bi().await.map_err(|error| error.to_string())?;
            send_json(&mut send, &request).await?;
            let name_of = |reply: &discovery::PairReply| if reply.name.trim().is_empty() { discovered.name.clone() } else { reply.name.clone() };
            // D-F1: chi arriva prima, la risposta dell'altra macchina o il si'
            // locale. Un rifiuto remoto chiude subito questa scheda; un no
            // locale parte subito verso l'altra macchina. La prima corsa ha
            // il tempo della conferma: la scheda non resta li' per sempre.
            let first = tokio::time::timeout(discovery::PAIR_TIMEOUT, race_pair(&mut answer,
                async { read_json::<discovery::PairReply>(&mut recv).await.ok() })).await
                .unwrap_or(PairEvent::Closed);
            match first {
                PairEvent::Closed => Err(crate::tr!("Nessuna risposta dall'altra macchina", "The other machine did not answer").to_string()),
                PairEvent::Remote(reply) => {
                    if !reply.accept {
                        let _ = send_json(&mut send, &discovery::PairConfirm { confirm: false }).await;
                        let _ = send.finish();
                        return Err(crate::tr!("L'altra macchina ha rifiutato l'abbinamento", "The other machine declined the pairing").to_string());
                    }
                    if !versions_compatible(&reply.version, VERSION) { return Err(VERSION_INCOMPATIBLE.into()); }
                    let confirmed = await_pair_answer(&mut answer, discovery::PAIR_TIMEOUT).await;
                    let _ = send_json(&mut send, &discovery::PairConfirm { confirm: confirmed }).await;
                    let _ = send.finish();
                    if !lan_pair_commits(reply.accept, confirmed) {
                        return Err(crate::tr!("Le cifre non sono state confermate su questa macchina", "The digits were not confirmed on this machine").to_string());
                    }
                    self.add_peer(Peer {
                        name: name_of(&reply), address: discovered.address(),
                        permissions: catalog::Permissions::default(), last_seen: Some(epoch_ms()),
                    })?;
                    Ok(())
                }
                PairEvent::Local(confirmed) => {
                    // Il no locale e' l'annullamento per l'altra macchina, e
                    // parte senza aspettare la sua risposta.
                    let _ = send_json(&mut send, &discovery::PairConfirm { confirm: confirmed }).await;
                    let _ = send.finish();
                    if !confirmed {
                        return Err(crate::tr!("Le cifre non sono state confermate su questa macchina", "The digits were not confirmed on this machine").to_string());
                    }
                    let reply = tokio::time::timeout(discovery::PAIR_TIMEOUT, read_json::<discovery::PairReply>(&mut recv)).await
                        .map_err(|_| crate::tr!("Nessuna risposta dall'altra macchina", "The other machine did not answer").to_string())??;
                    if !reply.accept {
                        return Err(crate::tr!("L'altra macchina ha rifiutato l'abbinamento", "The other machine declined the pairing").to_string());
                    }
                    if !versions_compatible(&reply.version, VERSION) { return Err(VERSION_INCOMPATIBLE.into()); }
                    self.add_peer(Peer {
                        name: name_of(&reply), address: discovered.address(),
                        permissions: catalog::Permissions::default(), last_seen: Some(epoch_ms()),
                    })?;
                    Ok(())
                }
            }
        };
        // Le attese sono al massimo due (la prima corsa e la seconda), quindi
        // il tetto esterno copre entrambe piu' l'aggancio: serve solo a non
        // restare appesi su un trasporto che non risponde.
        let outcome = tokio::time::timeout(CONNECT_TIMEOUT + discovery::PAIR_TIMEOUT * 2, exchange).await
            .unwrap_or_else(|_| Err(crate::tr!("Nessuna risposta dall'altra macchina", "The other machine did not answer").to_string()));
        let _ = self.app.emit("link:pair_result", &json!({
            "requestId": request_id, "ok": outcome.is_ok(),
            "error": outcome.as_ref().err().cloned(),
        }));
        outcome
    }

    fn register(self: &Arc<Self>, connection: Connection, version: String, capabilities: Vec<String>, generation: u64, outgoing: bool) {
        let id = connection.remote_id().to_string();
        if generation != self.generation.load(Ordering::SeqCst) { connection.close(0u32.into(), b"obsolete"); return; }
        let canonical = outgoing == (self.id.as_str() < id.as_str());
        {
            let mut connections = self.connections.lock();
            if let Some(current) = connections.get(&id).filter(|entry| entry.connection.close_reason().is_none()) {
                if current.canonical || !canonical {
                    connection.close(0u32.into(), b"duplicate connection");
                    return;
                }
                current.connection.close(0u32.into(), b"preferred connection");
            }
            connections.insert(id.clone(), Connected { connection: connection.clone(), version, canonical, capabilities });
        }
        // La connessione appena aperta e' viva: nessun nudge la risonda
        // subito (R-MI-90).
        self.heartbeats.lock().insert(id.clone(), Instant::now());
        // Specchio delle impronte di questa macchina azzerato (PF-L3): dopo
        // una riconnessione il primo battito fa rileggere le cime una volta,
        // invece di fidarsi di quello che si sapeva prima.
        self.announced_heads.lock().forget(&id);
        self.relay_check.notify_one();
        self.changed();
        let watch_runtime = self.clone();
        let watch_connection = connection.clone();
        tauri::async_runtime::spawn(async move {
            let _ = watch_runtime.watch_peer_state(watch_connection).await;
        });
        let runtime = self.clone();
        let peer = id;
        tauri::async_runtime::spawn(async move {
            while let Ok((send, recv)) = connection.accept_bi().await {
                let runtime = runtime.clone();
                let connection = connection.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = runtime.serve(&connection, send, recv, generation).await;
                });
            }
            // R-MI-18: una connessione chiusa non deve lasciare una corsia
            // «occupata da fuori». Le guardie dei flussi si rilasciano da sole,
            // ma qui si toglie l'intera macchina: una superficie appesa non
            // tiene bloccata la coda della macchina proprietaria.
            //
            // Solo se questa e' ancora la connessione registrata: quando una
            // nuova la sostituisce, le viste sono gia' della nuova e toglierle
            // qui libererebbe una corsia che qualcuno sta ancora guardando.
            let current = runtime.connections.lock().get(&peer)
                .is_some_and(|entry| entry.connection.stable_id() == connection.stable_id());
            if current {
                runtime.activity.detach_peer(&peer);
                streams::publish_activity(&runtime.app, &runtime.activity);
            }
            runtime.relay_check.notify_one();
            runtime.changed();
        });
    }

    async fn accept(self: &Arc<Self>, connection: Connection, generation: u64) -> Result<(), String> {
        let (mut send, mut recv) = connection.accept_bi().await.map_err(|error| error.to_string())?;
        let hello: Hello = read_json(&mut recv).await?;
        if let Err(error) = self.authorize_hello(&connection, &hello, generation, false) {
            send_json(&mut send, &Reply::Error { error: json!(error) }).await?;
            let _ = send.finish();
            connection.close(1u32.into(), b"not authorized");
            return Err(error);
        }
        send_json(&mut send, &self.hello(None)?).await?;
        send.finish().map_err(|error| error.to_string())?;
        self.register(connection, hello.version, hello.capabilities, generation, false);
        Ok(())
    }

    async fn connect(self: &Arc<Self>, endpoint: &Endpoint, address: &Address, token: Option<String>, generation: u64) -> Result<(), String> {
        let relay = self.config.lock().relay_url.clone();
        let connection = endpoint.connect(address.endpoint(&relay)?, ALPN).await.map_err(|error| error.to_string())?;
        let (mut send, mut recv) = connection.open_bi().await.map_err(|error| error.to_string())?;
        let pairing = token.is_some();
        send_json(&mut send, &self.hello(token)?).await?;
        send.finish().map_err(|error| error.to_string())?;
        let hello: Hello = read_json(&mut recv).await?;
        self.authorize_hello(&connection, &hello, generation, pairing)?;
        self.register(connection, hello.version, hello.capabilities, generation, true);
        Ok(())
    }

    fn live_connection(&self, id: &str) -> Option<Connection> {
        self.connections.lock().get(id).filter(|entry| entry.connection.close_reason().is_none()).map(|entry| entry.connection.clone())
    }

    /// Impronte delle cime delle radici di questa macchina (PF-L3): un hash
    /// corto per progetto, calcolato in processo.
    ///
    /// La chiave e' il percorso **dichiarato** dalla finestra (lo stesso che
    /// finisce nello snapshot, senza il prefisso `\\?\` che Windows aggiunge
    /// a `canonicalize`): e' quello che l'altra macchina confronta con la
    /// propria copia. Solo repository: fra le radici c'e' anche la cartella che
    /// contiene i progetti, e chiederne l'impronta a ogni battito costerebbe un
    /// processo `git` in piu' per un dato che nessuno usa (PERF-003). Oltre il
    /// tetto la finestra ruota, cosi' nessuna radice resta senza recupero.
    fn local_heads(&self) -> (Vec<HeadsAnnounce>, u32) {
        if crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkPush) { return (Vec::new(), 1); }
        let mut roots: Vec<String> = self.roots.read().declared();
        let (window, rotation) = announce_roots(&mut roots, &self.announce_cursor, |root| {
            crate::git_read::open_git_dir(std::path::Path::new(root)).is_some()
        });
        let heads = window.into_iter().filter_map(|root| {
            let path = std::path::Path::new(&root);
            let fingerprint = crate::git_state::heads_fingerprint(path)?;
            let state = crate::git_state::beat_state(path);
            Some(HeadsAnnounce { root, fingerprint, state })
        }).collect();
        (heads, rotation)
    }

    /// Questa connessione riceve gli annunci delle cime (PF-L3)? Serve anche
    /// all'host, che filtra `git://state` per abbonato: una macchina che non
    /// conosce la capacita' risponderebbe «Unknown host event» e perderebbe
    /// l'intera sottoscrizione (R-MI-10). Il controllo di versione vale anche
    /// qui: a una macchina da aggiornare si serve solo lo snapshot ridotto.
    fn announces(&self, entry: &Connected) -> bool {
        if crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkPush) { return false; }
        subscriber_wants_git_events(&entry.capabilities, &entry.version)
    }

    /// Registra le impronte annunciate da un peer e restituisce le radici la
    /// cui impronta e' cambiata (PF-L3): quelle che la finestra rilegge una
    /// volta sola. Un annuncio perso lascia qui l'impronta vecchia, quindi il
    /// battito successivo la fa scattare entro dieci secondi.
    fn note_announced_heads(&self, machine: &str, heads: &[HeadsAnnounce], rotation: u32) -> Vec<String> {
        if crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkPush) { return Vec::new(); }
        let mut known = self.announced_heads.lock();
        let changed = announced_changes(&mut known, machine, heads, rotation);
        let states = announced_state_changes(&mut known, machine, heads);
        drop(known);
        for root in &changed {
            let _ = self.app.emit_to("main", "link:git-heads", json!({ "machine": machine, "root": root }));
        }
        // Controllo di sicurezza dei progetti di quella macchina senza
        // richieste: la barra rilegge solo le radici cambiate (RV11-03).
        for root in &states {
            let _ = self.app.emit_to("main", "link:git-state-beat", json!({ "machine": machine, "root": root }));
        }
        changed
    }

    /// Ambito del comando secondo i permessi del peer, senza il controllo di
    /// versione: serve a `serve_request`, che valida la versione solo per i
    /// comandi effettivamente instradati e lascia passare lo snapshot ridotto
    /// di una macchina da aggiornare (R-MI-10).
    fn authorize_scope(&self, id: &str, command: &str) -> Result<&'static str, String> {
        let config = self.config.lock();
        if !config.enabled { return Err(LINK_DISABLED.into()); }
        let peer = config.peers.get(id).ok_or(PAIRING_REVOKED)?;
        peer.permissions.authorize(command)
    }

    fn authorize(&self, id: &str, command: &str, generation: u64) -> Result<&'static str, String> {
        if generation != self.generation.load(Ordering::SeqCst) { return Err("Obsolete connection".into()); }
        let scope = self.authorize_scope(id, command)?;
        let compatible = self.connections.lock().get(id).is_some_and(|entry| versions_compatible(&entry.version, VERSION));
        if !compatible && !UPDATE_COMMANDS.contains(&command) {
            return Err(VERSION_INCOMPATIBLE.into());
        }
        Ok(scope)
    }

    /// Confinamento dei percorsi delle azioni host (M11): `link_host_action`
    /// gira nella finestra del proprietario, ma `projectPath`/`projectId`/
    /// `path` arrivano dal peer e qui vengono validati prima di emettere
    /// `link:command`. I percorsi espliciti si confinano alle radici
    /// dichiarate; gli id di progetto devono esistere fra i progetti noti
    /// all'host (quelli pubblicati nello snapshot, R-MI-04).
    fn authorize_host_action(&self, command: &Value) -> Result<(), String> {
        // Il comando arriva come `link_host_action` con il corpo
        // `{ "command": { "kind": ... } }`: la forma diretta della WebView e'
        // il solo oggetto RemoteCommand, quella instradata lo avvolge nel
        // campo `command`.
        let command = command.get("command").unwrap_or(command);
        let kind = command.get("kind").and_then(Value::as_str).ok_or("Missing host action kind")?;
        let roots = self.roots.read();
        match kind {
            // Percorso esplicito di una copia: deve stare nelle radici
            // dichiarate dell'host, come qualunque altra lettura/scrittura.
            // Con la coda la cartella puo' pero' essere quella di un progetto
            // chiuso su questa macchina (S3-06): un `projectId` noto all'host
            // basta, perche' il task deve poter restare in attesa (R-MI-15).
            "read_queue" | "write_queue" => {
                let id = command.get("projectId").and_then(Value::as_str).unwrap_or("");
                if !id.is_empty() && self.require_known_project(id).is_ok() { Ok(()) }
                else { self.check_host_path(&roots, command, "projectPath", kind) }
            }
            // `open_project` non si confina: richiede Agenti, cioe' una shell
            // sulla macchina, e i progetti noti ma chiusi possono stare fuori
            // dalla radice dei progetti (R-MI-04).
            // Id locale all'host: deve essere un progetto noto a questa
            // macchina, non un id arbitrario inventato dal peer.
            "lane_action" | "set_auto_dispatch" | "close_project" => {
                let id = command.get("projectId").and_then(Value::as_str).unwrap_or("");
                self.require_known_project(id)
            }
            // `create_project` prende `name`, non un percorso: il frontend
            // crea sempre sotto la radice dei progetti dell'host.
            "create_project" => Ok(()),
            // Le altre azioni (agenti) riguardano un progetto aperto: se
            // portano un `projectId` deve essere noto a questa macchina.
            _ => {
                if let Some(id) = command.get("projectId").and_then(Value::as_str) {
                    self.require_known_project(id)?;
                }
                Ok(())
            }
        }
    }

    fn check_host_path(&self, roots: &access::Roots, command: &Value, key: &str, kind: &str) -> Result<(), String> {
        let path = command.get(key).and_then(Value::as_str).filter(|path| !path.is_empty())
            .ok_or_else(|| format!("Missing {key} in {kind}"))?;
        roots.authorize(&format!("host_action:{kind}"), &json!({ key: path }))
    }

    /// Conteggio dei comandi serviti a un peer, scritto come riepilogo una
    /// volta al minuto (S2-07, S2-15, PF-Q10). Una riga `INFO` per comando
    /// riempiva `studio.log` (46.842 righe `link` in dodici avvii, quasi
    /// tutte `rpc_send` e simili) e le rotazioni portavano via gli errori.
    /// Il `*` segna i comandi che cambiano qualcosa o eseguono: quelli hanno
    /// comunque la loro riga nel registro delle azioni (R-MI-39), quindi qui
    /// basta sapere quante volte sono passati.
    fn log_command(&self, peer_name: &str, command: &str, permission: &str) {
        let marker = if matches!(permission, "read" | "local") { "" } else { " *" };
        let mut counts = self.log_counts.lock();
        *counts.entry(format!("{peer_name}: {command}{marker}")).or_insert(0) += 1;
        let mut at = self.log_summary_at.lock();
        if at.elapsed() < LOG_SUMMARY_INTERVAL { return; }
        *at = Instant::now();
        let summary: Vec<(String, u64)> = counts.drain().collect();
        drop(counts);
        if let Some(line) = summarize_commands(summary) {
            crate::studio_log::info("link", format!("comandi remoti: {line}"));
        }
    }

    /// `projectId` di un'azione host deve corrispondere a un progetto che
    /// questa macchina conosce. L'elenco e' quello che la finestra del
    /// proprietario pubblica nello snapshot: il peer conosce gli id solo
    /// perche' glieli ha dati lo snapshot, quindi se non c'e' piu' il
    /// progetto non e' piu' utilizzabile.
    fn require_known_project(&self, id: &str) -> Result<(), String> {
        if id.is_empty() { return Err("Missing project id".into()); }
        let Some(snapshot) = self.snapshot.borrow().clone() else {
            return Err("Host window has not published its projects yet".into());
        };
        let parsed: Value = serde_json::from_str(snapshot.full.as_str()).map_err(|error| error.to_string())?;
        let known = parsed.get("projects").and_then(Value::as_array).is_some_and(|projects| {
            projects.iter().any(|project| project.get("id").and_then(Value::as_str) == Some(id))
        });
        if known { Ok(()) } else { Err(format!("Unknown project on this machine: {id}")) }
    }
    /// Toglie da una risposta JSON i campi che non devono uscire verso un'altra
    /// macchina (RV-L1, R-MI-09).
    ///
    /// Serve in aggiunta all'ambito del catalogo: `get_custom_providers` ha
    /// bisogno di Agenti perche' risponde con le chiavi API dei provider
    /// scritti a mano in `models.json`, ma Agenti non e' una sandbox: un peer
    /// con quel permesso le leggerebbe in chiaro. Qui la chiave sparisce e
    /// resta solo `hasApiKey`, che basta alla finestra per mostrare «chiave
    /// impostata» senza poterla rubare.
    fn redact_for_peer(command: &str, value: &mut Value) {
        if command != "get_custom_providers" { return; }
        let Some(providers) = value.get_mut("providers").and_then(Value::as_object_mut) else { return };
        for provider in providers.values_mut() {
            let Some(provider) = provider.as_object_mut() else { continue };
            let had_key = provider.remove("apiKey").is_some_and(|key| key.as_str().is_some_and(|key| !key.trim().is_empty()));
            provider.insert("hasApiKey".into(), Value::Bool(had_key));
        }
    }

/// Registra un'azione di un peer che cambia qualcosa o esegue
    /// (R-MI-39). `permission` e' l'ambito del comando: le letture non
    /// entrano nel registro.
    fn audit(&self, machine: &str, permission: &str, action: &str, args: &Value) {
        if matches!(permission, "read" | "local") || audit::is_noise(action) { return; }
        // `rpc_send` e' il canale di ogni comando della chat: le letture di
        // stato (`get_state`, `set_steering_mode`, ...) non sono azioni, solo
        // prompt, steer, follow_up, abort e risposte UI lo sono (S2-15).
        if action == "rpc_send" && !audit::rpc_send_is_action(args) { return; }
        let Some(machine_name) = self.config.lock().peers.get(machine).map(|peer| peer.name.clone()) else { return };
        let snapshot = self.snapshot.borrow().clone()
            .and_then(|snapshot| serde_json::from_str::<Value>(snapshot.full.as_str()).ok());
        let (project_id, project_name) = audit::resolve_project(snapshot.as_ref(), args);
        audit::record(&self.app, audit::Entry {
            at: epoch_ms(), machine_id: machine.to_owned(), machine_name, action: action.to_owned(), project_id, project_name,
        });
    }

    async fn serve(&self, connection: &Connection, mut send: iroh::endpoint::SendStream, mut recv: iroh::endpoint::RecvStream, generation: u64) -> Result<(), String> {
        if let Err(error) = self.serve_request(connection, &mut send, &mut recv, generation).await {
            send_json(&mut send, &Reply::Error { error: json!(error) }).await?;
        }
        send.finish().map_err(|error| error.to_string())
    }

    async fn serve_request(&self, connection: &Connection, send: &mut iroh::endpoint::SendStream, recv: &mut iroh::endpoint::RecvStream, generation: u64) -> Result<(), String> {
        let operation: Operation = tokio::time::timeout(CONNECT_TIMEOUT, read_json(recv)).await
            .map_err(|_| "Reading remote request timed out")??;
        let machine = connection.remote_id().to_string();
        match operation {
            Operation::Ping => {
                // Il battito verifica solo che la connessione sia viva.
                // `get_studio_version` e' esente dal controllo di versione,
                // quindi anche un peer incompatibile risponde e la finestra
                // continua a mostrare «aggiorna Studio» (R-MI-10).
                self.authorize(&machine, "get_studio_version", generation)?;
                send_json(send, &Reply::Pong).await?;
            }
            Operation::PingHeads { heads, rotation } => {
                // PF-L3: le impronte delle cime dell'altra macchina. Non si
                // legge niente per rispondere: la finestra rilegge solo le
                // radici la cui impronta e' cambiata rispetto allo specchio.
                self.authorize(&machine, "get_studio_version", generation)?;
                self.note_announced_heads(&machine, &heads, rotation);
                send_json(send, &Reply::PongHeads).await?;
            }
            Operation::Revoke { id } => {
                // Revoca propagata (R-MI-34): si accetta solo da un peer
                // abbinato (non si arriva qui altrimenti, `authorize` lo
                // controlla), mai il proprio id ne' quello del mittente.
                self.authorize(&machine, "get_studio_version", generation)?;
                self.propagated_revoke(&machine, &id)?;
                self.audit(&machine, "agents", "revoke", &json!({}));
                send_json(send, &Reply::Pong).await?;
            }
            Operation::WatchState => {
                let _slot = self.stream_slots.try_acquire().map_err(|_| "Too many remote surfaces")?;
                self.serve_host_state(connection, send, generation).await?;
            }
            Operation::Forward { port, project, probe } => {
                let _slot = self.stream_slots.try_acquire().map_err(|_| "Too many remote surfaces")?;
                self.serve_forward(&machine, port, &project, probe, generation, (send, recv)).await?;
            }
            Operation::Open { command, args, consumer, session_id, after } => {
                let _slot = self.stream_slots.try_acquire().map_err(|_| "Too many remote surfaces")?;
                self.open_stream(connection, command, args, consumer, session_id, after, send, generation).await?;
            }
            Operation::Invoke { command, headers, body_len, raw, consumer } => {
                // F11-L1: degli header del peer restano solo i due ammessi,
                // cosi' l'identita' autenticata piu' sotto e' l'unica che i
                // comandi possono leggere.
                let mut headers = peer_headers(headers)?;
                // TM-11 (R-MI-89): il fondo ha posti suoi, cosi' una
                // sincronizzazione grande non fa aspettare un clic. L'attesa
                // del posto si misura a parte dall'esecuzione: la prima dice
                // quanto e' occupata la macchina, la seconda quanto costa il
                // comando (TM-1, R-MI-82).
                let background = is_background(&headers);
                let queued = Instant::now();
                let _slot = self.requests.acquire(background).await?;
                crate::perf_trace::record("link", &format!(
                    "host queue machine={machine} command={command} priority={}",
                    if background { "background" } else { "gesture" }
                ), queued.elapsed());
                // L'ambito si decide subito: un comando sconosciuto o non
                // permesso non deve nemmeno leggere il corpo. La versione si
                // controlla dopo, solo per i comandi che verranno davvero
                // eseguiti: lo snapshot ridotto di una macchina da aggiornare
                // deve arrivare comunque (R-MI-10).
                let scope = self.authorize_scope(&machine, &command)?;
                let body = tokio::time::timeout(CONNECT_TIMEOUT, read_body(recv, body_len)).await
                    .map_err(|_| "Reading remote request body timed out")??;
                // Confinamento dei percorsi (A5): solo per i peer senza Agenti
                // ne' Terminale, e allora per ogni comando (vedi
                // `Permissions::confines_paths`). Il controllo legge solo
                // corpi JSON: un Raw lo scavalcherebbe e porterebbe argomenti
                // non ispezionabili dentro un comando che scrive sui progetti.
                let confined = self.config.lock().peers.get(&machine)
                    .ok_or(PAIRING_REVOKED)?.permissions.confines_paths();
                if raw && confined {
                    return Err("Binary request bodies are not allowed for a confined peer".into());
                }
                let body = if raw { InvokeBody::Raw(body) } else {
                    InvokeBody::Json(serde_json::from_slice(&body).map_err(|error| error.to_string())?)
                };
                if confined {
                    if let InvokeBody::Json(args) = &body {
                        self.roots.read().authorize(&command, args)?;
                    }
                }
                // Le azioni host girano nella finestra del proprietario ma
                // prendono `projectPath`/`projectId`/`path` dal peer (M11):
                // qui si validano contro le radici e i progetti noti
                // all'host, prima che il frontend le esegua.
                if command == "link_host_action" {
                    if let InvokeBody::Json(args) = &body {
                        self.authorize_host_action(args)?;
                    }
                }
                // I canali di streaming hanno un protocollo dedicato: non si
                // trasformano mai in Channel della WebView della macchina host.
                if scope == "stream" { return Err("Streaming command requires a stream subscription".into()); }
                // Il controllo di versione resta qui: l'esecuzione vera e'
                // solo per i comandi compatibili (R-MI-10).
                let permission = self.authorize(&machine, &command, generation).map(|_| catalog::permission(&command).unwrap_or("read"))?;
                headers.insert(AUTHENTICATED_PEER_HEADER.into(), machine.clone());
                let name = self.config.lock().peers.get(&machine).ok_or(PAIRING_REVOKED)?.name.clone();
                // Una riga per comando che cambia qualcosa; le letture (che
                // sono la grande maggioranza: `get_omp_version`,
                // `git_upstream_status`, ...) vanno contate e riassunte ogni
                // dieci minuti, altrimenti il log ruota ogni tre giorni e
                // perde gli errori (S2-07, S2-15).
                self.log_command(&name, &command, permission);
                // Le azioni host (`link_host_action`, Lettura nel catalogo)
                // si registrano in `host_action` col loro `kind` e il loro ambito.
                if let InvokeBody::Json(args) = &body { self.audit(&machine, permission, &command, args); }
                else { self.audit(&machine, permission, &command, &json!({})); }
                // La scadenza che la finestra chiede per una lettura vale
                // anche qui (R-MI-83): una chiamata gia' abbandonata dal
                // chiamante non deve tenere il posto e il flusso aperti. Per
                // `link_host_action` la scadenza da lettura non accorcia un
                // avvio o un trasferimento: il comando vero e' `command.kind`.
                let honoured = match &body {
                    InvokeBody::Json(args) if command == "link_host_action" => host::is_read_action_value(args),
                    _ => true,
                };
                let base = command_timeout(&command);
                let (exec_timeout, short_deadline) = match deadline_header(&headers).filter(|_| honoured) {
                    Some(limit) if limit < base => (limit, true),
                    _ => (base, false),
                };
                let mut trace = LinkTrace::new(format!("host exec machine={machine} command={command}"));
                let response = if matches!(command.as_str(), "rpc_close" | "pty_close" | "pty_resize") {
                    let token = consumer.ok_or("Surface subscription is missing")?;
                    let owner = format!("link:{}:{token}", connection.remote_id());
                    let InvokeBody::Json(args) = body else { return Err("Invalid surface command body".into()); };
                    let result = match command.as_str() {
                        "rpc_close" => {
                            let id = args.get("rpcId").and_then(Value::as_u64).ok_or("Missing RPC id")?;
                            crate::rpc::close_session(&self.app.state::<crate::rpc::RpcManager>(), id, &owner,
                                args.get("replacing").and_then(Value::as_bool).unwrap_or(false)).await
                        }
                        "pty_close" => {
                            let id = args.get("ptyId").and_then(Value::as_u64).ok_or("Missing terminal id")?;
                            crate::pty::close_session(&self.app.state::<crate::pty::PtyManager>(), id, &owner).await
                        }
                        _ => {
                            let id = args.get("ptyId").and_then(Value::as_u64).ok_or("Missing terminal id")?;
                            let dimension = |key| args.get(key).and_then(Value::as_u64)
                                .and_then(|value| u16::try_from(value).ok()).filter(|value| *value != 0)
                                .ok_or_else(|| "Invalid terminal dimensions".to_string());
                            crate::pty::resize_session(&self.app.state::<crate::pty::PtyManager>(), id, &owner,
                                dimension("cols")?, dimension("rows")?)
                        }
                    };
                    InvokeResponse::from(result)
                } else if scope == "routed" {
                    // PF-L4: una lettura che vive in Rust non passa dalla
                    // WebView dell'host. Autorizzazione, confinamento e
                    // versione sono gia' stati controllati qui sopra, con le
                    // stesse funzioni del percorso di sempre: qui cambia solo
                    // chi esegue.
                    let direct_handler = match &body {
                        InvokeBody::Json(value) if permission == "read" => direct::handler(&command, value),
                        _ => None,
                    };
                    match direct_handler {
                        Some(handler) => {
                            let args = match body {
                                InvokeBody::Json(value) => value,
                                _ => Value::Null,
                            };
                            let result = match tokio::time::timeout(exec_timeout, handler(self.app.clone(), args)).await {
                                Ok(result) => result,
                                Err(_) => Err(Value::String(deadline_error(short_deadline).to_string())),
                            };
                            InvokeResponse::from(result)
                        }
                        None => {
                            // R-MI-18: dal messaggio al primo `agent_start` passa del
                            // tempo, e la coda di questa macchina non deve partire in mezzo.
                            let prompted = match &body {
                                InvokeBody::Json(args) if command == "rpc_send" => activity::prompt_target(args)
                                    .and_then(|id| self.app.state::<crate::rpc::RpcManager>().lane_of(id))
                                    .filter(|(project, lane)| self.activity.sent(project, lane, epoch_ms())),
                                _ => None,
                            };
                            if prompted.is_some() { streams::publish_activity(&self.app, &self.activity); }
                            let response = tokio::time::timeout(exec_timeout, dispatch(&self.app, command.clone(), body, headers)).await
                                .map_err(|_| deadline_error(short_deadline).to_string())??;
                            if let (Some((project, lane)), InvokeResponse::Err(_)) = (&prompted, &response) {
                                self.activity.unsent(project, lane);
                                streams::publish_activity(&self.app, &self.activity);
                            }
                            response
                        }
                    }
                } else {
                    tokio::time::timeout(exec_timeout, dispatch(&self.app, command.clone(), body, headers)).await
                        .map_err(|_| deadline_error(short_deadline).to_string())??
                };
                trace.done(trace_outcome(match &response {
                    InvokeResponse::Err(error) => Some(error.0.as_str().unwrap_or("error")),
                    InvokeResponse::Ok(_) => None,
                }));
                match response {
                    InvokeResponse::Ok(InvokeResponseBody::Json(mut value)) => {
                        // RV-L1: le credenziali non escono verso un'altra
                        // macchina, qualunque sia il suo permesso.
                        if let Ok(mut json) = serde_json::from_str::<Value>(&value) {
                            Self::redact_for_peer(&command, &mut json);
                            if let Ok(redacted) = serde_json::to_string(&json) { value = redacted; }
                        }
                        if value.len() > MAX_BODY { return Err("Link response exceeds limit".into()); }
                        send_json(send, &Reply::Json { len: value.len() }).await?;
                        send.write_all(value.as_bytes()).await.map_err(|error| error.to_string())?;
                    }
                    InvokeResponse::Ok(InvokeResponseBody::Raw(bytes)) => {
                        if bytes.len() > MAX_BODY { return Err("Link response exceeds limit".into()); }
                        send_json(send, &Reply::Raw { len: bytes.len() }).await?;
                        send.write_all(&bytes).await.map_err(|error| error.to_string())?;
                    }
                    InvokeResponse::Err(error) => send_json(send, &Reply::Error { error: error.0 }).await?,
                }
            }
        }
        Ok(())
    }

    /// Chiamata instradata chiesta dalla finestra (TM-1, R-MI-82): la traccia
    /// porta macchina, comando, durata ed esito, anche quando la chiamata
    /// viene abbandonata a meta' (scadenza, finestra chiusa).
    async fn invoke(&self, machine: &str, window: &str, command: String, body: Vec<u8>, raw: bool, headers: HashMap<String, String>) -> Result<Response, Value> {
        let mut trace = LinkTrace::new(format!("invoke machine={machine} command={command}"));
        let result = self.invoke_inner(machine, window, &command, body, raw, headers).await;
        trace.done(trace_outcome(result.as_ref().err().map(|error| error.as_str().unwrap_or("error"))));
        result
    }

    /// Attende la risposta a una chiamata aperta; per un gesto che tarda
    /// sonda la connessione (R-MI-90). Se la sonda trova il peer morto chiude
    /// il collegamento: le altre chiamate in volo verso la stessa macchina si
    /// arrendono subito con `link_not_responding` e lo stato passa offline,
    /// invece di aspettare la scadenza lunga del comando.
    async fn await_reply(&self, machine: &str, connection: &Connection, work: impl Future<Output = Result<Reply, String>>, background: bool) -> Result<Reply, String> {
        let probe: Option<ProbeFuture> = if background { None } else {
            let connection = connection.clone();
            // Su un relay occupato da un pacchetto grande il Pong puo' tardare
            // oltre la scadenza: se intanto dalla connessione arrivano byte il
            // peer e' vivo, e chiuderla interromperebbe proprio il trasferimento.
            Some(Box::pin(async move {
                let received = connection.stats().udp_rx.bytes;
                probe_connection(&connection).await || connection.stats().udp_rx.bytes > received
            }))
        };
        let result = await_with_stall_probe(work, probe).await;
        let result = result.map_err(|error| self.transport_error(machine, error));
        if result.as_ref().err().is_some_and(|error| error == LINK_NOT_RESPONDING) {
            connection.close(0u32.into(), b"not responding");
            self.changed();
        }
        result
    }

    /// Errore di trasporto: se la connessione non c'e' piu' la frase giusta e'
    /// «non risponde» (R-MI-90), anche per le chiamate in volo quando la sonda
    /// ha chiuso il collegamento. L'utente non deve leggere un errore di iroh
    /// al posto di «‹macchina› non risponde».
    fn transport_error(&self, machine: &str, error: impl Into<String>) -> String {
        if self.live_connection(machine).is_none() { LINK_NOT_RESPONDING.into() } else { error.into() }
    }

    async fn invoke_inner(&self, machine: &str, window: &str, command: &str, body: Vec<u8>, raw: bool, headers: HashMap<String, String>) -> Result<Response, Value> {
        if body.len() > MAX_BODY { return Err(json!("Link body exceeds limit")); }
        let background = is_background(&headers);
        let consumer = if matches!(command, "rpc_close" | "pty_close" | "pty_resize") {
            let args: Value = serde_json::from_slice(&body).map_err(|error| json!(error.to_string()))?;
            let id = args.get(if command == "rpc_close" { "rpcId" } else { "ptyId" }).and_then(Value::as_u64)
                .ok_or_else(|| json!("Missing surface id"))?;
            let streams = self.streams.lock();
            let subscription = streams.values().filter(|stream| stream.machine == machine && stream.window == window
                && stream.id.load(Ordering::SeqCst) == id
                && ((command == "rpc_close") != (stream.command == "pty_open")))
                // Piu' sottoscrizioni omonime (una sopravvissuta a una
                // ricarica): si chiude quella viva, cioe' la piu' recente
                // (S1-rpc-02).
                .max_by_key(|stream| stream.sequence)
                .ok_or_else(|| json!("Surface subscription is unavailable"))?;
            let token = subscription.token.lock().clone();
            if command != "pty_resize" { subscription.close(); }
            Some(token)
        } else { None };
        let connection = self.live_connection(machine).ok_or_else(|| json!(MACHINE_UNREACHABLE))?;
        // PF-0.3: le fasi della chiamata si misurano separate, altrimenti i
        // 933 ms di un `git_upstream_status` remoto (p95 3,1 s) restano un
        // numero unico e non si sa se sono trasporto, attesa o esecuzione.
        let phase = Instant::now();
        let (mut send, mut recv) = connection.open_bi().await
            .map_err(|error| json!(self.transport_error(machine, error.to_string())))?;
        crate::perf_trace::record("link", &format!("phase open_bi machine={machine} command={command}"), phase.elapsed());
        let phase = Instant::now();
        send_json(&mut send, &Operation::Invoke { command: command.to_owned(), headers, body_len: body.len(), raw, consumer }).await
            .map_err(|error| json!(self.transport_error(machine, error)))?;
        send.write_all(&body).await.map_err(|error| json!(self.transport_error(machine, error.to_string())))?;
        send.finish().map_err(|error| json!(self.transport_error(machine, error.to_string())))?;
        crate::perf_trace::record("link", &format!("phase send machine={machine} command={command}"), phase.elapsed());
        let phase = Instant::now();
        let reply = self.await_reply(machine, &connection, async { read_json::<Reply>(&mut recv).await }, background).await
            .map_err(|error| json!(error))?;
        crate::perf_trace::record("link", &format!("phase first_byte machine={machine} command={command}"), phase.elapsed());
        let phase = Instant::now();
        let result = match reply {
            Reply::Json { len } => {
                let bytes = read_body(&mut recv, len).await
                    .map_err(|error| json!(self.transport_error(machine, error)))?;
                let value = String::from_utf8(bytes).map_err(|error| json!(error.to_string()))?;
                Ok(Response::new(InvokeResponseBody::Json(value)))
            }
            Reply::Raw { len } => Ok(Response::new(read_body(&mut recv, len).await
                .map_err(|error| json!(self.transport_error(machine, error)))?)),
            Reply::Error { error } => Err(error),
            _ => Err(json!("Unexpected remote command response")),
        };
        crate::perf_trace::record("link", &format!("phase body machine={machine} command={command}"), phase.elapsed());
        result
    }
}

/// Risposta di un comando chiesto da Rust a un'altra macchina.
pub(crate) enum PeerBody {
    Json(Value),
    Raw(Vec<u8>),
}

/// Chiede un comando del catalogo a una macchina abbinata senza passare dalla
/// WebView: la sincronizzazione delle copie (R-MI-26) sposta pacchetti git
/// fino a decine di MB, che non devono attraversare due volte il ponte IPC.
/// L'altra macchina applica gli stessi permessi di una richiesta della finestra.
pub(crate) async fn call_peer(app: &tauri::AppHandle, machine: &str, command: &str, args: &Value) -> Result<PeerBody, String> {
    call_peer_with_timeout(app, machine, command, args, REQUEST_TIMEOUT).await
}

/// Come `call_peer`, con un timeout per chiamata (B3). I pacchetti git grandi
/// su un relay lento superavano i 300s fissi e bloccavano il giro successivo;
/// chi conosce il costo della chiamata puo' chiedere un tetto piu' largo.
pub(crate) async fn call_peer_with_timeout(app: &tauri::AppHandle, machine: &str, command: &str, args: &Value, timeout: Duration) -> Result<PeerBody, String> {
    call_peer_inner(app, machine, command, args, timeout, false).await
}

/// Come `call_peer`, dichiarata di fondo (TM-11, R-MI-89): la
/// sincronizzazione delle copie e i suoi pezzi non devono togliere posti a un
/// clic dell'utente, e non vengono sondati mentre il relay e' occupato
/// (TM-13).
pub(crate) async fn call_peer_background(app: &tauri::AppHandle, machine: &str, command: &str, args: &Value) -> Result<PeerBody, String> {
    call_peer_inner(app, machine, command, args, REQUEST_TIMEOUT, true).await
}

/// Come `call_peer_background`, con un tetto per chiamata: un pacchetto git
/// grande su un relay lento supera i 300 s fissi e bloccherebbe il giro
/// successivo (B3).
pub(crate) async fn call_peer_background_with_timeout(app: &tauri::AppHandle, machine: &str, command: &str, args: &Value, timeout: Duration) -> Result<PeerBody, String> {
    call_peer_inner(app, machine, command, args, timeout, true).await
}

/// Chiamata host-to-host con traccia `link` (TM-1, R-MI-82): macchina,
/// comando, durata ed esito; `background` decide la priorita' sull'host e se
/// la chiamata va sondata quando tarda (R-MI-90).
async fn call_peer_inner(app: &tauri::AppHandle, machine: &str, command: &str, args: &Value, timeout: Duration, background: bool) -> Result<PeerBody, String> {
    let mut trace = LinkTrace::new(format!("call_peer machine={machine} command={command}"));
    let result = call_peer_body(app, machine, command, args, timeout, background).await;
    trace.done(trace_outcome(result.as_ref().err().map(String::as_str)));
    result
}

async fn call_peer_body(app: &tauri::AppHandle, machine: &str, command: &str, args: &Value, timeout: Duration, background: bool) -> Result<PeerBody, String> {
    let runtime = app.state::<LinkManager>().runtime(app).await?;
    let body = serde_json::to_vec(args).map_err(|error| error.to_string())?;
    if body.len() > MAX_BODY { return Err("Link body exceeds limit".into()); }
    let mut headers = HashMap::new();
    if background { headers.insert(PRIORITY_HEADER.to_owned(), PRIORITY_BACKGROUND.to_owned()); }
    let request = async {
        let connection = runtime.live_connection(machine).ok_or(MACHINE_UNREACHABLE)?;
        // PF-0.3: le stesse fasi della chiamata della finestra, perche' e' da
        // qui che partono `copy_sync_heads` e le sincronizzazioni.
        let phase = Instant::now();
        let (mut send, mut recv) = connection.open_bi().await
            .map_err(|error| runtime.transport_error(machine, error.to_string()))?;
        crate::perf_trace::record("link", &format!("phase open_bi machine={machine} command={command}"), phase.elapsed());
        let phase = Instant::now();
        send_json(&mut send, &Operation::Invoke {
            command: command.to_owned(), headers, body_len: body.len(), raw: false, consumer: None,
        }).await.map_err(|error| runtime.transport_error(machine, error))?;
        send.write_all(&body).await.map_err(|error| runtime.transport_error(machine, error.to_string()))?;
        send.finish().map_err(|error| runtime.transport_error(machine, error.to_string()))?;
        crate::perf_trace::record("link", &format!("phase send machine={machine} command={command}"), phase.elapsed());
        let phase = Instant::now();
        let reply = runtime.await_reply(machine, &connection, async { read_json::<Reply>(&mut recv).await }, background).await?;
        crate::perf_trace::record("link", &format!("phase first_byte machine={machine} command={command}"), phase.elapsed());
        let phase = Instant::now();
        let result = match reply {
            Reply::Json { len } => serde_json::from_slice(&read_body(&mut recv, len).await
                .map_err(|error| runtime.transport_error(machine, error))?)
                .map(PeerBody::Json).map_err(|error| error.to_string()),
            Reply::Raw { len } => Ok(PeerBody::Raw(read_body(&mut recv, len).await
                .map_err(|error| runtime.transport_error(machine, error))?)),
            Reply::Error { error } => Err(error.as_str().map(str::to_owned).unwrap_or_else(|| error.to_string())),
            _ => Err("Unexpected remote command response".to_string()),
        };
        crate::perf_trace::record("link", &format!("phase body machine={machine} command={command}"), phase.elapsed());
        result
    };
    tokio::time::timeout(timeout, request).await.map_err(|_| TIMEOUT_UNKNOWN_OUTCOME.to_string())?
}

async fn dispatch(app: &tauri::AppHandle, command: String, body: InvokeBody, headers: HashMap<String, String>) -> Result<InvokeResponse, String> {
    // PF-0.3: il giro nella WebView si misura a parte dall'esecuzione del
    // comando (che e' l'attesa di `rx`): una lettura lenta dell'host e una
    // consegna lenta alla finestra sono due problemi diversi.
    let phase = Instant::now();
    let webview = crate::main_window::webview(app).ok_or("Host Studio window is unavailable")?;
    let url = webview.url().map_err(|error| error.to_string())?;
    let mut request_headers = tauri::http::HeaderMap::new();
    for (name, value) in headers {
        let name = tauri::http::header::HeaderName::from_bytes(name.as_bytes()).map_err(|error| error.to_string())?;
        let value = tauri::http::header::HeaderValue::from_str(&value).map_err(|error| error.to_string())?;
        // F11-L1: `HeaderName` non distingue le maiuscole, quindi due nomi
        // diversi solo per la grafia finirebbero sullo stesso header e
        // l'ultimo vincerebbe in silenzio. Un doppione si rifiuta.
        if request_headers.insert(name.clone(), value).is_some() {
            return Err(format!("Duplicate link header: {name}"));
        }
    }
    let label = format!("host dispatch command={command}");
    let request = tauri::webview::InvokeRequest { cmd: command, callback: CallbackFn(0), error: CallbackFn(0),
        url, body, headers: request_headers, invoke_key: app.invoke_key().to_owned() };
    let (tx, rx) = tokio::sync::oneshot::channel();
    webview.on_message(request, Box::new(move |_, _, response, _, _| { let _ = tx.send(response); }));
    crate::perf_trace::record("link", &label, phase.elapsed());
    rx.await.map_err(|_| "Host command response was interrupted".to_owned())
}

/// Codice di abbinamento (R-MI-16, R-MI-53): porta l'identita' e gli
/// indirizzi della macchina, il token monouso dell'invito e, se c'e', il
/// token del relay iroh, cosi' una macchina nuova non deve configurare nulla.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairingCode {
    protocol: u32,
    address: Address,
    token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    relay_token: Option<String>,
}

/// Cosa fare col relay del codice rispetto a quello configurato qui
/// (R-MI-53). Separata dal resto per essere provata senza rete.
#[derive(Debug, PartialEq, Eq)]
enum RelayPlan {
    /// Stesso relay: si procede.
    Same,
    /// Questa macchina non ha ancora un relay, oppure l'utente ha scelto di
    /// sostituirlo: si adotta quello del codice (con il suo token).
    Adopt,
    /// Relay diverso e nessuna scelta esplicita: l'errore dice quale sarebbe.
    Mismatch,
}

/// Ammissione di una richiesta di abbinamento in rete locale (R-MI-54),
/// separata dalla rete per essere provata da sola: dice se la richiesta puo'
/// arrivare all'utente, e se alla fine il peer va scritto. `accepted` e' la
/// risposta dell'utente; senza di essa non si scrive nulla.
#[derive(Debug, PartialEq, Eq)]
enum LanAdmission {
    /// Il percorso non e' aperto: la macchina non si annuncia ne' si abbina.
    DiscoveryClosed,
    /// Protocollo o versione non compatibili.
    Incompatible,
    /// La chiave del richiedente non corrisponde all'identita' della connessione.
    IdentityMismatch,
    /// La macchina ha provato ad abbinarsi con se stessa.
    SelfPair,
    /// Le due schermate non mostrano lo stesso numero: la richiesta non e' quella.
    ConfirmationMismatch,
    /// In attesa della risposta dell'utente.
    AwaitingAnswer,
}

fn lan_admission(discovery_open: bool, protocol: u32, compatible: bool, same_identity: bool, same_machine: bool, sas_matches: bool) -> Result<LanAdmission, LanAdmission> {
    if !discovery_open { return Err(LanAdmission::DiscoveryClosed); }
    if protocol != PROTOCOL || !compatible { return Err(LanAdmission::Incompatible); }
    if !same_identity { return Err(LanAdmission::IdentityMismatch); }
    if same_machine { return Err(LanAdmission::SelfPair); }
    if !sas_matches { return Err(LanAdmission::ConfirmationMismatch); }
    Ok(LanAdmission::AwaitingAnswer)
}

/// Un abbinamento in rete locale scrive il peer solo con l'accettazione
/// dell'utente: rifiuto o silenzio non lasciano stato (R-MI-54).
fn lan_pair_writes_peer(admission: &LanAdmission, accepted: bool) -> bool {
    matches!(admission, LanAdmission::AwaitingAnswer) && accepted
}

/// D-F1: chi avvia scrive il peer solo quando l'altra macchina ha accettato
/// e l'utente qui ha confermato le stesse cifre. La risposta `accept` da sola
/// non basta: era il difetto, perche' la scelta mostrava le cifre ma non
/// chiedeva mai un si'.
fn lan_pair_commits(remote_accepted: bool, local_confirmed: bool) -> bool {
    remote_accepted && local_confirmed
}

/// Prima cosa che arriva durante un abbinamento (D-F1): il consenso locale,
/// un messaggio dell'altra macchina, o la sua chiusura.
#[derive(Debug)]
enum PairEvent<Remote> {
    Local(bool),
    Remote(Remote),
    Closed,
}

/// Attende in corsa il consenso locale e il prossimo messaggio dell'altra
/// macchina. Separata dal flusso perche' e' la parte che decide se una
/// schermata resta appesa: un annullamento deve chiudere l'altra subito,
/// senza aspettare che qualcuno prema un pulsante.
async fn race_pair<Remote>(
    answer: &mut std::pin::Pin<Box<tokio::sync::oneshot::Receiver<bool>>>,
    remote: impl Future<Output = Option<Remote>>,
) -> PairEvent<Remote> {
    tokio::select! {
        local = answer.as_mut() => PairEvent::Local(local.unwrap_or(false)),
        remote = remote => match remote {
            Some(value) => PairEvent::Remote(value),
            None => PairEvent::Closed,
        },
    }
}

/// Origine di relay confrontabile: uno slash finale di troppo non e' un
/// relay diverso (i file vecchi non lo normalizzavano sempre).
fn relay_origin(url: &str) -> &str {
    url.trim().trim_end_matches('/')
}

fn relay_plan(local: &str, from_code: &str, adopt: bool) -> Result<RelayPlan, String> {
    let code_relay = relay_origin(from_code);
    if code_relay.is_empty() { return Err("Pairing code has no relay".into()); }
    let local = relay_origin(local);
    if local.is_empty() { return Ok(RelayPlan::Adopt); }
    if local == code_relay { return Ok(RelayPlan::Same); }
    if adopt { return Ok(RelayPlan::Adopt); }
    Ok(RelayPlan::Mismatch)
}

/// Esito del codice di abbinamento per la finestra (R-MI-53, R-MI-55).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PairingCodeView {
    /// Codice completo, sempre copiabile.
    code: String,
    /// `XXXX-XXXX` quando il server di Remote e' configurato e il deposito
    /// e' riuscito; `null` altrimenti.
    short_code: Option<String>,
    /// Scadenza in millisecondi epoch.
    expires_at: u64,
}

#[tauri::command]
pub(crate) async fn link_status(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<LinkStatus, String> {
    match manager.runtime(&app).await {
        Ok(runtime) => runtime.status(),
        // Senza chiave non c'e' runtime: la finestra riceve uno stato che
        // propone le tre uscite di R-MI-43 invece di un errore.
        Err(_) if manager.key_missing.load(Ordering::SeqCst) => Ok(LinkStatus {
            enabled: false, name: String::new(), machine_id: String::new(), platform: std::env::consts::OS,
            relay_url: String::new(), has_relay_token: false, relay_reachable: None, peers: Vec::new(), key_missing: true,
        }),
        Err(error) => Err(error),
    }
}

/// «Crea una nuova identita'» (R-MI-43): solo da qui, su scelta esplicita.
#[tauri::command]
pub(crate) async fn link_reset_identity(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<LinkStatus, String> {
    let _configuration = manager.configuration_gate.lock().await;
    if !manager.key_missing.load(Ordering::SeqCst) {
        return Err("The machine key is not missing".into());
    }
    config::reset_identity(&config::path(&app)?)?;
    manager.runtime(&app).await?.status()
}

/// Corsie occupate da sessioni aperte su un'altra macchina (R-MI-18).
///
/// La finestra del proprietario non ha queste sessioni in `sessionRegistry`
/// (vivono nel backend), quindi senza questo riepilogo le vedeva ferme e la
/// coda poteva avviare un secondo lavoro sopra il primo. Il numero di
/// revisione è il seme con cui la finestra scarta un riepilogo arrivato in
/// ritardo, come fa con le generazioni di sessione.
#[tauri::command]
pub(crate) async fn link_activity(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<activity::LinkActivitySnapshot, String> {
    let runtime = manager.runtime(&app).await?;
    Ok(activity::LinkActivitySnapshot {
        revision: runtime.activity.revision(),
        lanes: runtime.activity.snapshot(),
    })
}

/// Registro delle azioni remote di questa macchina (R-MI-39). Nel catalogo
/// e' Lettura e instradabile: un'altra macchina abbinata consulta cosa e'
/// stato fatto qui, filtrando per macchina e progetto.
#[tauri::command]
pub(crate) async fn link_audit(app: tauri::AppHandle, machine_id: Option<String>, project_id: Option<String>) -> Result<Vec<audit::Entry>, String> {
    let path = audit::path(&app)?;
    tokio::task::spawn_blocking(move || audit::query(&path, machine_id.as_deref(), project_id.as_deref(), epoch_ms()))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn link_configure(app: tauri::AppHandle, enabled: bool, name: String, relay_url: String, relay_token: Option<String>, manager: tauri::State<'_, LinkManager>) -> Result<LinkStatus, String> {
    let _configuration = manager.configuration_gate.lock().await;
    let runtime = manager.runtime(&app).await?;
    let relay_url = if enabled || !relay_url.trim().is_empty() { config::validate_relay(&relay_url)? } else { String::new() };
    let name = name.trim();
    if name.is_empty() || name.len() > 128 { return Err("Machine name must contain 1–128 bytes".into()); }
    {
        let mut config = runtime.config.lock();
        let mut updated = config.clone();
        updated.enabled = enabled; updated.name = name.into(); updated.relay_url = relay_url;
        if let Some(token) = relay_token { updated.relay_token = token; }
        *config = updated;
    }
    runtime.persist()?;
    runtime.stop().await;
    runtime.start().await?;
    runtime.changed();
    runtime.status()
}

/// Relay di Studio Remote configurato, con la credenziale dell'host, se c'e'
/// (R-MI-55): serve a depositare il codice corto e a chiedere il relay iroh.
fn remote_host(credential: Option<String>, relay_url: Option<String>) -> Option<(String, String)> {
    match (credential, relay_url) {
        (Some(credential), Some(relay_url)) if !credential.trim().is_empty() && !relay_url.trim().is_empty() =>
            Some((relay_url, credential)),
        _ => None,
    }
}

#[tauri::command]
pub(crate) async fn link_pairing_code(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<PairingCodeView, String> {
    let runtime = manager.runtime(&app).await?;
    // Generare un invito è un'accensione esplicita: un endpoint forzato
    // per la sola scoperta altrimenti rifiuta l'hello del nuovo computer.
    {
        let _configuration = manager.configuration_gate.lock().await;
        let changed = {
            let mut config = runtime.config.lock();
            if config.relay_url.trim().is_empty() {
                return Err(crate::tr!(
                    "Per un codice di abbinamento serve il relay: configuralo, oppure usa «rete locale»",
                    "A pairing code needs the relay: configure it, or use «local network»"
                ).into());
            }
            if config.enabled { false } else {
                config.enabled = true;
                true
            }
        };
        if changed { runtime.persist()?; }
        if changed || runtime.endpoint.lock().is_none() || runtime.endpoint_relay.lock().trim().is_empty() {
            runtime.stop().await;
            runtime.start().await?;
            runtime.changed();
        }
    }
    let hello = runtime.hello(None)?;
    let relay_token = { let config = runtime.config.lock(); config.relay_token.clone() };
    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let expires = Instant::now() + Duration::from_secs(600);
    let code = PairingCode {
        protocol: PROTOCOL, address: hello.address, token: token.clone(),
        relay_token: (!relay_token.is_empty()).then_some(relay_token),
    };
    *runtime.invitation.lock() = Some(Invitation { token, expires });
    let full = format!("studio1:{}", URL_SAFE_NO_PAD.encode(serde_json::to_vec(&code).map_err(|error| error.to_string())?));
    let expires_at = epoch_ms() + 600_000;
    // R-MI-55: con Studio Remote configurato il codice corto esiste, ma il
    // codice completo resta disponibile per chi non usa Remote.
    let remote = app.try_state::<crate::remote::RemoteManager>().map(|manager| {
        let config = manager.ctx.config.lock();
        (config.relay_url.clone(), config.credential.clone())
    });
    let short_code = match remote.and_then(|(relay, credential)| remote_host(credential, relay)) {
        Some((relay, credential)) => {
            let short = depot::generate_short_code();
            match depot::deposit(&relay, &credential, &short, &full).await {
                Ok(_) => Some(depot::format_short_code(&short)),
                Err(error) => {
                    crate::studio_log::info("link", format!("Deposito del codice corto non riuscito: {error}"));
                    None
                }
            }
        }
        None => None,
    };
    Ok(PairingCodeView { code: full, short_code, expires_at })
}

/// Codice completo da un codice corto: ritiro unico dal relay di Remote
/// configurato, decifrato con la chiave ricavata dal codice (R-MI-55).
async fn withdraw_short_code(app: &tauri::AppHandle, short: &str, server: Option<&str>) -> Result<String, String> {
    let relay = match server {
        Some(url) => crate::remote::config::validate_and_normalize_relay_url(url)?.http_url,
        None => {
            let manager = app.try_state::<crate::remote::RemoteManager>()
                .ok_or_else(|| crate::tr!("Modulo di controllo remoto non inizializzato", "Remote control module not initialized").to_string())?;
            let configured = manager.ctx.config.lock().relay_url.clone();
            configured.ok_or_else(|| crate::tr!(
                "Per un codice corto serve il server di Studio Remote configurato",
                "A short code requires the Studio Remote server to be configured"
            ).to_string())?
        }
    };
    depot::withdraw(&relay, short).await
}

#[tauri::command]
pub(crate) async fn link_pair(app: tauri::AppHandle, code: String, adopt_relay: Option<bool>, server: Option<String>, progress: tauri::ipc::Channel<&'static str>, manager: tauri::State<'_, LinkManager>) -> Result<LinkStatus, String> {
    if code.len() > 16384 { return Err("Pairing code is too long".into()); }
    let trimmed = code.trim();
    let adopt = adopt_relay.unwrap_or(false);
    let notify = |stage| {
        let _ = progress.send(stage);
    };
    let waiting = manager.pair_relay_confirmation.lock().take();
    let mut short_code = None;
    // Codice corto (R-MI-55): lo si ritira una volta sola e si prosegue col
    // codice completo che conteneva.
    let full = match trimmed.strip_prefix("studio1:") {
        Some(_) => trimmed.to_owned(),
        None => {
            let short = depot::normalize_short_code(trimmed)
                .ok_or_else(|| crate::tr!("Codice di abbinamento non valido", "Invalid pairing code").to_string())?;
            short_code = Some(short.clone());
            match waiting {
                Some(pending) if adopt && pending.short_code == short && pending.expires > Instant::now() => pending.full_code,
                _ => {
                    notify("server");
                    withdraw_short_code(&app, &short, server.as_deref()).await?
                }
            }
        }
    };
    let encoded = full.strip_prefix("studio1:").ok_or("Invalid pairing code")?;
    let code: PairingCode = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(encoded).map_err(|_| "Invalid pairing code")?).map_err(|_| "Invalid pairing code")?;
    if code.protocol != PROTOCOL { return Err("Incompatible pairing code".into()); }
    let runtime = manager.runtime(&app).await?;
    // R-MI-53: su una macchina non configurata il relay e il token arrivano
    // dal codice; con un relay diverso si chiede prima all'utente.
    let local_relay = runtime.config.lock().relay_url.clone();
    notify("configuration");
    match relay_plan(&local_relay, &code.address.relay, adopt)? {
        RelayPlan::Mismatch => {
            if let Some(short) = short_code {
                *manager.pair_relay_confirmation.lock() = Some(RelayConfirmation {
                    short_code: short, full_code: full, expires: Instant::now() + Duration::from_secs(600),
                });
            }
            return Err(format!("relay_mismatch:{}", code.address.relay.trim()));
        }
        RelayPlan::Adopt => {
            let _configuration = manager.configuration_gate.lock().await;
            {
                let mut config = runtime.config.lock();
                let mut updated = config.clone();
                updated.relay_url = config::validate_relay(&code.address.relay)?;
                updated.relay_token = code.relay_token.clone().unwrap_or_default();
                updated.enabled = true;
                *config = updated;
            }
            runtime.persist()?;
            runtime.stop().await;
            runtime.start().await?;
            runtime.changed();
        }
        RelayPlan::Same => {
            // Endpoint spento o collegamento da accendere: il codice porta
            // tutto il necessario, non serve un salvataggio a parte.
            let _configuration = manager.configuration_gate.lock().await;
            let needs_start = {
                let config = runtime.config.lock();
                // Un endpoint acceso dalla sola scoperta in rete locale non ha
                // relay: il codice ne porta uno, va costruito da capo (R-MI-54).
                let live_without_relay = runtime.endpoint.lock().is_some()
                    && runtime.endpoint_relay.lock().trim().is_empty();
                runtime.endpoint.lock().is_none()
                    || live_without_relay
                    || (!config.enabled && !config.relay_url.trim().is_empty())
            };
            if needs_start {
                {
                    let mut config = runtime.config.lock();
                    let mut updated = config.clone();
                    updated.enabled = true;
                    // Un token locale assente si prende dal codice: e' il caso
                    // della macchina che ha gia' l'indirizzo ma non il token.
                    if updated.relay_token.is_empty() {
                        if let Some(token) = code.relay_token.clone() { updated.relay_token = token; }
                    }
                    *config = updated;
                }
                runtime.persist()?;
                runtime.stop().await;
                runtime.start().await?;
                runtime.changed();
            }
        }
    }
    let endpoint = runtime.endpoint.lock().clone().ok_or("Enable instance control first")?;
    if code.address.id == endpoint.id().to_string() { return Err("Cannot pair Studio with itself".into()); }
    let generation = runtime.generation.load(Ordering::SeqCst);
    notify("peer");
    tokio::time::timeout(CONNECT_TIMEOUT, runtime.connect(&endpoint, &code.address, Some(code.token), generation)).await
        .map_err(|_| "Pairing timed out")??;
    runtime.status()
}

#[tauri::command]
pub(crate) async fn link_discovery_start(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<(), String> {
    let runtime = manager.runtime(&app).await?;
    if runtime.discovery.lock().is_some() { return Ok(()); }
    // R-MI-54: la scoperta accende anche un endpoint senza relay; il
    // collegamento vero resta spento finché non c'è un relay da usare.
    if runtime.endpoint.lock().is_none() { runtime.start_with(true).await?; }
    let endpoint = runtime.endpoint.lock().clone().ok_or("Enable instance control first")?;
    let (name, platform) = { let config = runtime.config.lock(); (config.name.clone(), std::env::consts::OS) };
    let app = app.clone();
    let session = discovery::start(&endpoint, &name, platform, move |list| {
        let _ = app.emit("link:discovered", &list);
    })?;
    *runtime.discovery.lock() = Some(session);
    Ok(())
}

#[tauri::command]
pub(crate) async fn link_discovery_stop(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<(), String> {
    let runtime = manager.runtime(&app).await?;
    // Le richieste ancora in attesa non hanno piu' senso senza il percorso
    // aperto: chi aspettava riceve «nessuna risposta», non resta appesa.
    runtime.pairs.lock().clear();
    let session = runtime.discovery.lock().take();
    if let Some(endpoint) = runtime.endpoint.lock().clone() { discovery::stop(&endpoint); }
    if let Some(session) = session { session.shutdown(); }
    // RV-L7: se l'endpoint esisteva solo per la scoperta (collegamento
    // spento), ora non serve piu' a niente e resterebbe acceso fino al
    // riavvio. Fermarlo e' sicuro: `stop` incrementa la generazione, quindi
    // accept e battito si chiudono da soli.
    if !runtime.config.lock().enabled {
        runtime.stop().await;
        runtime.changed();
    }
    let _ = app.emit("link:discovered", &Vec::<discovery::DiscoveredView>::new());
    Ok(())
}

#[tauri::command]
pub(crate) async fn link_pair_lan(app: tauri::AppHandle, id: String, manager: tauri::State<'_, LinkManager>) -> Result<LinkStatus, String> {
    let runtime = manager.runtime(&app).await?;
    runtime.pair_lan(&id).await?;
    runtime.status()
}

#[tauri::command]
pub(crate) async fn link_pair_lan_answer(app: tauri::AppHandle, request_id: String, accept: bool, manager: tauri::State<'_, LinkManager>) -> Result<(), String> {
    let runtime = manager.runtime(&app).await?;
    let sender = {
        let mut pairs = runtime.pairs.lock();
        let pending = pairs.get_mut(&request_id).ok_or("Unknown pairing request")?;
        if pending.expires <= Instant::now() { pairs.remove(&request_id); return Err("Pairing request expired".into()); }
        pending.answer.take()
    };
    // D-F1: ogni richiesta ha un canale, quella in arrivo e quella in
    // uscita (la conferma delle cifre su questa macchina); `None` significa
    // che qualcuno ha gia' risposto.
    let Some(sender) = sender else { return Err("This pairing request has already been answered".into()); };
    sender.send(accept).map_err(|_| "Pairing request expired".to_string())?;
    let _ = app.emit("link:pair_result", &json!({ "requestId": request_id, "ok": accept }));
    Ok(())
}

/// Nome unico per computer e telefoni (R-MI-52): lo stesso valore in
/// `instances.json` e in `remote.json`.
#[tauri::command]
pub(crate) async fn devices_set_name(app: tauri::AppHandle, name: String, manager: tauri::State<'_, LinkManager>) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 128 { return Err("Machine name must contain 1–128 bytes".into()); }
    let name = name.to_owned();
    // remote.json prima: se il modulo non c'e' non c'e' niente da allineare.
    if app.try_state::<crate::remote::RemoteManager>().is_some() {
        crate::remote::remote_set_machine_name(app.clone(), name.clone()).await?;
    }
    let runtime = manager.runtime(&app).await?;
    {
        let mut config = runtime.config.lock();
        let mut updated = config.clone();
        updated.name = name;
        *config = updated;
    }
    runtime.persist()?;
    runtime.changed();
    Ok(())
}

/// Un solo «Server di collegamento» (R-MI-56): l'utente inserisce il relay
/// di Studio Remote e il server dichiara a chi si autentica il relay iroh.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DevicesServer {
    pub remote_relay: String,
    pub iroh_relay: Option<String>,
}

#[tauri::command]
pub(crate) async fn devices_set_server(app: tauri::AppHandle, url: String, manager: tauri::State<'_, LinkManager>) -> Result<DevicesServer, String> {
    let normalized = crate::remote::config::validate_and_normalize_relay_url(&url)?;
    let remote = app.try_state::<crate::remote::RemoteManager>()
        .ok_or_else(|| crate::tr!("Modulo di controllo remoto non inizializzato", "Remote control module not initialized").to_string())?;
    {
        let mut config = remote.ctx.config.lock();
        config.relay_url = Some(normalized.http_url.clone());
        crate::remote::config::save_config(&remote.config_path, &config)?;
    }
    {
        let mut status = remote.ctx.status.lock();
        status.relay_url = Some(normalized.http_url.clone());
    }
    remote.ctx.emit_status_update();
    // Una macchina gia' abbinata deve riconnettersi al nuovo server: senza
    // questo il cambio di indirizzo resterebbe solo scritto sul disco.
    let resume = { let config = remote.ctx.config.lock(); config.credential.is_some() && config.enabled };
    if resume { remote.restart_connection(); }
    // Endpoint autenticato del relay Bun: senza credenziale non c'e' nulla da
    // chiedere, e la UI mostra «Avanzate».
    let iroh_relay = {
        let credential = remote.ctx.config.lock().credential.clone();
        match credential {
            Some(credential) => crate::link::host_info(&remote.ctx.http_client, &normalized.http_url, &credential).await,
            None => None,
        }
    };
    // Se il server dichiara il relay iroh lo si adotta qui: l'utente non
    // digita due indirizzi.
    if let Some(dedicated) = &iroh_relay {
        if let Ok(valid) = config::validate_relay(dedicated) {
            let runtime = manager.runtime(&app).await?;
            let changed = {
                let mut config = runtime.config.lock();
                if config.relay_url == valid { false } else {
                    let mut updated = config.clone();
                    updated.relay_url = valid;
                    // Il token iroh viaggia col codice: qui non si inventa.
                    *config = updated;
                    true
                }
            };
            if changed {
                runtime.persist()?;
                runtime.stop().await; let _ = runtime.start().await; runtime.changed();
            }
        }
    }
    Ok(DevicesServer { remote_relay: normalized.http_url, iroh_relay })
}

/// Relay iroh dichiarato dal server di Studio Remote (R-MI-56), letto con
/// l'endpoint autenticato dell'host.
pub(crate) async fn host_info(client: &reqwest::Client, relay: &str, credential: &str) -> Option<String> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Info { iroh_relay: Option<String> }
    let response = client.get(format!("{relay}/v1/host/info"))
        .bearer_auth(credential)
        .timeout(Duration::from_secs(10))
        .send().await.ok()?;
    if !response.status().is_success() { return None; }
    let info: Info = response.json().await.ok()?;
    info.iroh_relay.filter(|value| !value.trim().is_empty())
}

/// Controllo remoto con relay e credenziale dell'host, se il computer e' abbinato.
fn paired_remote(
    app: &tauri::AppHandle,
) -> Result<(tauri::State<'_, crate::remote::RemoteManager>, String, String), String> {
    let remote = crate::remote::phone::remote_manager(app)?;
    let (relay, credential) = {
        let config = remote.ctx.config.lock();
        (config.relay_url.clone(), config.credential.clone())
    };
    let (relay, credential) = remote_host(credential, relay).ok_or_else(|| crate::tr!(
        "Questo computer non e' abbinato a un server di Studio Remote",
        "This computer is not paired with a Studio Remote server"
    ).to_string())?;
    Ok((remote, relay, credential))
}

/// Codice per un nuovo telefono (R-REM-25), generato dal desktop con la
/// credenziale dell'host.
#[tauri::command]
pub(crate) async fn remote_create_phone_code(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let (remote, relay, credential) = paired_remote(&app)?;
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Created { code: String, expires_at: Option<u64> }
    let response = remote.ctx.http_client.post(format!("{relay}/v1/host/codes"))
        .bearer_auth(&credential)
        .json(&json!({ "kind": "device" }))
        .timeout(Duration::from_secs(15))
        .send().await.map_err(|error| error.to_string())?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err(crate::tr!("Credenziale dell'host rifiutata dal relay", "Host credential rejected by the relay").into());
    }
    if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err(crate::tr!("Troppi codici attivi, attendi la scadenza", "Too many active codes, wait for one to expire").into());
    }
    if !response.status().is_success() {
        return Err(format!("The relay refused the phone code ({})", response.status()));
    }
    let created: Created = response.json().await.map_err(|error| error.to_string())?;
    Ok(json!({
        "code": created.code,
        "url": relay,
        "expiresAt": created.expires_at.unwrap_or_else(|| epoch_ms() + 600_000),
    }))
}

/// Revoca di un telefono abbinato al relay (R-MI-52: «per un telefono stato e
/// disconnessione»), autenticata con la credenziale dell'host.
#[tauri::command]
pub(crate) async fn remote_revoke_device(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let (remote, relay, credential) = paired_remote(&app)?;
    // Gli id dei dispositivi sono UUID generati dal relay: niente caratteri da
    // codificare, e un id che non lo fosse non deve finire nel percorso.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Invalid device id".into());
    }
    let response = remote.ctx.http_client
        .delete(format!("{relay}/v1/host/devices/{id}"))
        .bearer_auth(&credential)
        .timeout(Duration::from_secs(15))
        .send().await.map_err(|error| error.to_string())?;
    match response.status() {
        status if status.is_success() => Ok(()),
        reqwest::StatusCode::NOT_FOUND => Err(crate::tr!("Dispositivo non trovato", "Device not found").into()),
        reqwest::StatusCode::UNAUTHORIZED => Err(crate::tr!("Credenziale dell'host rifiutata dal relay", "Host credential rejected by the relay").into()),
        status => Err(format!("The relay refused the revocation ({status})")),
    }
}

/// Id della macchina locale (R-MI-48): chi unisce il diario si sceglie
/// confrontando questo id con quello del peer.
pub(crate) async fn local_machine_id(app: &tauri::AppHandle) -> Result<String, String> {
    Ok(app.state::<LinkManager>().runtime(app).await?.id.clone())
}

#[tauri::command]
pub(crate) async fn link_permissions(app: tauri::AppHandle, machine: String, permissions: catalog::Permissions, manager: tauri::State<'_, LinkManager>) -> Result<LinkStatus, String> {
    let runtime = manager.runtime(&app).await?;
    {
        let mut config = runtime.config.lock();
        let mut updated = config.clone();
        updated.peers.get_mut(&machine).ok_or("Unknown machine")?.permissions = permissions;
        *config = updated;
    }
    runtime.persist()?;
    if let Some(connected) = runtime.connections.lock().remove(&machine) {
        connected.connection.close(0u32.into(), b"permissions changed");
    }
    runtime.changed();
    runtime.status()
}

#[tauri::command]
pub(crate) async fn link_revoke(app: tauri::AppHandle, machine: String, everywhere: Option<bool>, manager: tauri::State<'_, LinkManager>) -> Result<LinkStatus, String> {
    let runtime = manager.runtime(&app).await?;
    let result = runtime.revoke(&machine, everywhere.unwrap_or(false)).await;
    runtime.changed();
    result?;
    runtime.status()
}

/// Riconnessione immediata chiesta dalla finestra (R-MI-90, TM-12): al
/// ritorno in primo piano, alla rete che torna, alla scheda che si rivede.
/// Non aspetta la rete: avvia i diali e torna, cosi' il gesto dell'utente non
/// paga un handshake. La finestra la limita a una ogni due secondi.
#[tauri::command]
pub(crate) async fn link_reconnect_now(app: tauri::AppHandle, manager: tauri::State<'_, LinkManager>) -> Result<(), String> {
    let runtime = manager.runtime(&app).await?;
    runtime.reconnect_now(false);
    Ok(())
}

#[tauri::command]
pub(crate) async fn link_invoke(app: tauri::AppHandle, webview: tauri::Webview, request: Request<'_>, manager: tauri::State<'_, LinkManager>) -> Result<Response, Value> {
    let (machine, command, body, raw, headers) = match request.body() {
        InvokeBody::Json(envelope) => {
            let machine = envelope.get("machine").and_then(Value::as_str).ok_or_else(|| json!("Missing target machine"))?.to_owned();
            let command = envelope.get("command").and_then(Value::as_str).ok_or_else(|| json!("Missing command"))?.to_owned();
            let body = serde_json::to_vec(envelope.get("args").unwrap_or(&json!({}))).map_err(|error| json!(error.to_string()))?;
            let headers: HashMap<String, String> = serde_json::from_value(envelope.get("headers").cloned().unwrap_or(json!({}))).map_err(|error| json!(error.to_string()))?;
            (machine, command, body, false, headers)
        }
        InvokeBody::Raw(bytes) => {
            let header = |name| request.headers().get(name).and_then(|value| value.to_str().ok()).map(str::to_owned).ok_or_else(|| json!("Missing link routing header"));
            let machine = header("x-studio-machine")?;
            let command = header("x-studio-command")?;
            let headers = request.headers().iter().filter(|(name, _)| !matches!(name.as_str(), "x-studio-machine" | "x-studio-command"))
                .map(|(name, value)| Ok((name.to_string(), value.to_str().map_err(|error| json!(error.to_string()))?.to_owned())))
                .collect::<Result<HashMap<_, _>, Value>>()?;
            (machine, command, bytes.clone(), true, headers)
        }
    };
    let runtime = manager.runtime(&app).await.map_err(Value::String)?;
    // MI-12 e R-MI-83: la scadenza e' la piu' stretta fra quella chiesta dalla
    // finestra (una lettura, 15 s) e quella del comando. Se a scadere e' la
    // lettura l'esito noto e' «non risponde»; per le azioni lunghe resta
    // «esito ignoto», com'era prima.
    let (timeout, read_deadline) = link_deadline(&command, &body, deadline_header(&headers));
    tokio::time::timeout(timeout, runtime.invoke(&machine, webview.label(), command, body, raw, headers)).await
        .map_err(|_| json!(deadline_error(read_deadline)))?
}

pub(crate) fn initialize(app: &tauri::AppHandle) {
    let app = app.clone();
    // RV-L4: gli artefatti di un job remoto (fino a 2 GiB) restavano per
    // sempre dopo un riavvio, perche' la sola pulizia era dentro `exec_start`
    // e guardava solo i job di questo avvio. La prima passata la fa
    // `exec_start`, questa copre l'avvio senza job e il giro orario.
    exec::start_orphan_cleanup(app.clone());
    tauri::async_runtime::spawn(async move {
        if let Err(error) = app.state::<LinkManager>().runtime(&app).await {
            crate::studio_log::info("link", format!("Collegamento fra istanze non avviato: {error}"));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_compatibility_ignores_nightly_build_suffix() {
        assert!(versions_compatible("1.10.1-nightly.1794865373032", "1.10.1-nightly.1795999999999"));
        assert!(versions_compatible("1.10.1", "1.10.1-nightly.123"));
        assert!(versions_compatible("1.10.1-nightly.123", "1.10.1"));
        // La CI riscrive CARGO_PKG_VERSION prima di eseguire i test.
        assert!(versions_compatible("1.10.1", "1.10.1"));
        assert!(!versions_compatible("1.9.0", "1.10.0"));
        assert!(!versions_compatible("1.10.0", "1.10.1"));
        assert!(!versions_compatible("2.0.0-nightly.1", "1.10.0-nightly.1"));
    }

    /// R-MI-79: i codici del collegamento sono stabili e portano con se' il
    /// dettaglio che serve alla finestra (ambito del permesso, chiave del
    /// percorso) senza testo inglese da mostrare.
    #[test]
    fn link_errors_expose_stable_codes() {
        assert_eq!(permission_denied("agents"), "permission_denied:agents");
        assert_eq!(permission_denied("files"), "permission_denied:files");
        assert_eq!(path_outside_roots("filePath"), "path_outside_roots:filePath");
        assert_eq!(LINK_DISABLED, "link_disabled");
        assert_eq!(PAIRING_REVOKED, "pairing_revoked");
        assert_eq!(VERSION_INCOMPATIBLE, "version_incompatible");
        assert_eq!(TIMEOUT_UNKNOWN_OUTCOME, "timeout_unknown_outcome");
        assert_eq!(MACHINE_UNREACHABLE, "machine_unreachable");
        assert_eq!(LINK_NOT_RESPONDING, "link_not_responding");
    }

    /// MI-12: gli avvii che l'utente guarda scadono entro un minuto; git,
    /// aggiornamenti e nightly restano sul tetto lungo. La scelta guarda il
    /// comando vero anche quando arriva dentro `link_host_action`.
    #[test]
    fn action_timeouts_are_short_only_for_observed_starts() {
        assert_eq!(command_timeout("run_task"), ACTION_TIMEOUT);
        assert_eq!(command_timeout("respond_dispatch"), ACTION_TIMEOUT);
        assert_eq!(command_timeout("git_sync_repo"), REQUEST_TIMEOUT);
        assert_eq!(command_timeout("exec_nightly_ready"), REQUEST_TIMEOUT);
        assert_eq!(command_timeout("studio_update_remote_start"), REQUEST_TIMEOUT);
        assert_eq!(ACTION_TIMEOUT.as_secs(), 60);

        let start = br#"{"command":{"kind":"run_task","projectId":"p1","taskId":"t1"}}"#;
        let dispatch = br#"{"command":{"kind":"respond_dispatch"}}"#;
        let git = br#"{"command":{"kind":"git_sync_repo"}}"#;
        assert_eq!(invoke_timeout("link_host_action", start), ACTION_TIMEOUT);
        assert_eq!(invoke_timeout("link_host_action", dispatch), ACTION_TIMEOUT);
        assert_eq!(invoke_timeout("link_host_action", git), REQUEST_TIMEOUT);
        // Un corpo illeggibile non accorcia un trasferimento.
        assert_eq!(invoke_timeout("link_host_action", b"not json"), REQUEST_TIMEOUT);
    }

    /// R-MI-83, D-TM1: una lettura instradata si arrende a 15 s, le azioni
    /// lunghe restano sulla loro classe. La scadenza breve vale per le
    /// letture, anche quando arrivano dentro `link_host_action`: un avvio o
    /// un trasferimento non si accorciano a 15 s.
    #[test]
    fn a_read_deadline_is_the_shorter_of_the_two() {
        let read = Some(Duration::from_millis(15_000));
        assert_eq!(link_deadline("git_upstream_status", b"{}", read), (Duration::from_secs(15), true));
        assert_eq!(link_deadline("git_sync_repo", b"{}", read), (Duration::from_secs(15), true));
        // Senza intestazione resta la scadenza del comando, e a scadere non
        // e' una lettura: l'esito resta «ignoto», non «non risponde».
        assert_eq!(link_deadline("git_upstream_status", b"{}", None), (REQUEST_TIMEOUT, false));
        assert_eq!(link_deadline("run_task", b"{}", None), (ACTION_TIMEOUT, false));

        let start = br#"{"command":{"kind":"run_task","projectId":"p1"}}"#;
        let git = br#"{"command":{"kind":"git_sync_repo"}}"#;
        let read_action = br#"{"command":{"kind":"get_task"}}"#;
        assert_eq!(link_deadline("link_host_action", start, read), (ACTION_TIMEOUT, false));
        assert_eq!(link_deadline("link_host_action", git, read), (REQUEST_TIMEOUT, false));
        assert_eq!(link_deadline("link_host_action", read_action, read), (Duration::from_secs(15), true));
        // Il codice d'errore dice quale scadenza ha ceduto (R-MI-83).
        assert_eq!(deadline_error(true), LINK_NOT_RESPONDING);
        assert_eq!(deadline_error(false), TIMEOUT_UNKNOWN_OUTCOME);
    }

    /// TM-2 e TM-11: le due intestazioni del contratto. Un valore assente,
    /// zero o illeggibile non accorcia niente e non rende di fondo un gesto.
    #[test]
    fn the_contract_headers_are_parsed_conservatively() {
        let mut headers = HashMap::new();
        assert_eq!(deadline_header(&headers), None);
        assert!(!is_background(&headers));
        headers.insert(DEADLINE_HEADER.into(), "15000".into());
        assert_eq!(deadline_header(&headers), Some(Duration::from_secs(15)));
        headers.insert(DEADLINE_HEADER.into(), "0".into());
        assert_eq!(deadline_header(&headers), None);
        headers.insert(DEADLINE_HEADER.into(), "soon".into());
        assert_eq!(deadline_header(&headers), None);
        headers.insert(PRIORITY_HEADER.into(), "background".into());
        assert!(is_background(&headers), "la priorita' non distingue le maiuscole");
        headers.insert(PRIORITY_HEADER.into(), "gesture".into());
        assert!(!is_background(&headers));
    }

    /// TM-11 (R-MI-89): i posti di fondo sono separati dai gesti. Con tutti e
    /// quattro i posti di fondo occupati un gesto passa lo stesso; un'altra
    /// chiamata di fondo invece aspetta, perche' non ruba un posto ai gesti.
    #[tokio::test(start_paused = true)]
    async fn a_gesture_call_is_served_while_the_background_pool_is_full() {
        let pools = RequestPools::new();
        let mut held = Vec::new();
        for _ in 0..4 { held.push(pools.acquire(true).await.unwrap()); }
        assert!(tokio::time::timeout(Duration::from_millis(50), pools.acquire(true)).await.is_err(),
            "il quinto fondo aspetta: i posti sono quattro");
        assert!(tokio::time::timeout(Duration::from_millis(50), pools.acquire(false)).await.is_ok(),
            "il gesto passa anche col fondo pieno");
        drop(held);
        assert!(tokio::time::timeout(Duration::from_millis(50), pools.acquire(true)).await.is_ok(),
            "liberato un posto di fondo, il fondo riparte");
    }

    /// R-MI-90: un gesto senza risposta sonda dopo 3 s; se la sonda fallisce
    /// si arrende con `link_not_responding`, entro 6 s in tutto. Una risposta
    /// che arriva prima non fa partire nessuna sonda, e il fondo non viene
    /// mai sondato.
    #[tokio::test(start_paused = true)]
    async fn a_stalled_gesture_gives_up_after_the_probe() {
        assert!(STALL_PROBE_AFTER + STALL_PROBE_TIMEOUT <= Duration::from_secs(6),
            "un peer morto si chiude in pochi secondi");
        let started = tokio::time::Instant::now();
        let work = async {
            tokio::time::sleep(Duration::from_secs(300)).await;
            Ok::<(), String>(())
        };
        let probe: ProbeFuture = Box::pin(async {
            tokio::time::sleep(STALL_PROBE_TIMEOUT).await;
            false
        });
        assert_eq!(await_with_stall_probe(work, Some(probe)).await, Err(LINK_NOT_RESPONDING.to_string()));
        assert_eq!(started.elapsed(), STALL_PROBE_AFTER + STALL_PROBE_TIMEOUT);
    }

    #[tokio::test(start_paused = true)]
    async fn a_quick_reply_and_the_background_traffic_are_never_probed() {
        let work = async {
            tokio::time::sleep(Duration::from_secs(2)).await;
            Ok::<u8, String>(1)
        };
        // Se la sonda partisse, il test fallirebbe: il future viene lasciato
        // in attesa e non arriva mai in fondo.
        let probe: ProbeFuture = Box::pin(async { panic!("una risposta arrivata non si sonda") });
        assert_eq!(await_with_stall_probe(work, Some(probe)).await, Ok(1));

        let background = async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            Ok::<u8, String>(2)
        };
        assert_eq!(await_with_stall_probe(background, None).await, Ok(2));
    }

    /// R-MI-90: dopo una sospensione l'orologio di parete salta molto piu' del
    /// giro; un orologio che torna indietro non e' un risveglio.
    #[test]
    fn a_long_wall_clock_jump_means_the_system_slept() {
        assert!(!wall_clock_jumped(1_000, 5_000, RECONNECT_INTERVAL));
        assert!(wall_clock_jumped(1_000, 61_000, RECONNECT_INTERVAL));
        assert!(!wall_clock_jumped(60_000, 1_000, RECONNECT_INTERVAL));
    }

    /// TM-1: la riga `link` porta l'esito in forma breve e stabile, cosi' il
    /// log si legge senza il resto del messaggio.
    #[test]
    fn the_link_trace_label_carries_the_outcome_code() {
        assert_eq!(trace_outcome(None), "ok");
        assert_eq!(trace_outcome(Some(LINK_NOT_RESPONDING)), "error:link_not_responding");
        assert_eq!(trace_outcome(Some("Connection lost\nmore detail")), "error:Connection");
    }

    /// R-MI-83: la scadenza breve vale per le letture, non per gli avvii che
    /// passano dallo stesso involucro `link_host_action`.
    #[test]
    fn only_read_host_actions_take_the_short_deadline() {
        assert!(host::is_read_action(br#"{"command":{"kind":"get_task"}}"#));
        assert!(!host::is_read_action(br#"{"command":{"kind":"run_task"}}"#));
        assert!(!host::is_read_action(br#"{"command":{"kind":"sconosciuta"}}"#));
        assert!(!host::is_read_action(b"not json"));
    }

    #[test]
    fn stable_version_strips_only_the_prerelease_suffix() {
        assert_eq!(stable_version("1.10.1-nightly.1794865373032"), "1.10.1");
        assert_eq!(stable_version("1.10.0"), "1.10.0");
        assert_eq!(stable_version("1.10.0-rc.1"), "1.10.0");
    }

    #[test]
    fn a_host_action_path_outside_the_roots_is_refused() {
        // La coda di una copia si legge e si scrive solo dentro le radici
        // dichiarate dall'host (M11): `write_queue` scriveva `.omp/tasks.json`
        // sotto qualunque percorso indicato dal peer.
        let temp = std::env::temp_dir().join(format!("studio-link-roots-{}", uuid::Uuid::new_v4()));
        let project = temp.join("project");
        let private = temp.join("private");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&private).unwrap();
        let mut roots = access::Roots::default();
        roots.update(&json!({ "projectRoot": project, "projects": [], "lanes": [] }).to_string()).unwrap();
        let refused = roots.authorize("host_action:write_queue", &json!({ "projectPath": private })).unwrap_err();
        assert!(refused.starts_with("path_outside_roots:"), "{refused}");
        assert!(roots.authorize("host_action:write_queue", &json!({ "projectPath": project })).is_ok());
        std::fs::remove_dir_all(temp).unwrap();
    }

    /// RV-L2: la conferma dell'abbinamento in rete locale arriva anche oltre i
    /// venti secondi dell'handshake. Prima tutto il gestore della connessione
    /// stava dentro `CONNECT_TIMEOUT` (20 s), quindi una risposta dopo — per
    /// esempio dopo aver camminato fino all'altra macchina — trovava il
    /// collegamento chiuso e la voce in `pairs` mai rimossa.
    #[tokio::test(start_paused = true)]
    async fn a_lan_pairing_answered_after_the_connect_timeout_still_counts() {
        let (tx, rx) = tokio::sync::oneshot::channel();
        // La risposta arriva dopo piu' di `CONNECT_TIMEOUT` ma entro
        // `PAIR_TIMEOUT`: deve valere.
        let answer = tokio::spawn(async move {
            tokio::time::sleep(CONNECT_TIMEOUT + Duration::from_secs(10)).await;
            let _ = tx.send(true);
        });
        let mut rx = Box::pin(rx);
        assert!(await_pair_answer(&mut rx, discovery::PAIR_TIMEOUT).await,
            "un si' dopo 30 s deve abbinare: CONNECT_TIMEOUT non vale per la conferma");
        answer.await.unwrap();

        // Senza risposta si scade al limite della conferma, non a quello
        // dell'handshake: il test finisce subito grazie al tempo fermo.
        let (_tx, rx) = tokio::sync::oneshot::channel::<bool>();
        let mut rx = Box::pin(rx);
        assert!(!await_pair_answer(&mut rx, discovery::PAIR_TIMEOUT).await);
        assert!(discovery::PAIR_TIMEOUT > CONNECT_TIMEOUT,
            "la conferma deve avere piu' tempo dell'handshake: era il difetto");
    }

    /// RV-L2: una richiesta abbandonata (connessione caduta, endpoint fermato)
    /// non deve restare in `pairs` per sempre.
    #[test]
    fn an_abandoned_pairing_request_is_removed_from_the_map() {
        let pairs: Mutex<HashMap<String, PendingPair>> = Mutex::new(HashMap::new());
        let (tx, _rx) = tokio::sync::oneshot::channel();
        pairs.lock().insert("r1".into(), PendingPair {
            answer: Some(tx), expires: Instant::now() + discovery::PAIR_TIMEOUT,
        });
        {
            let _guard = PendingPairGuard { pairs: &pairs, request_id: "r1".into() };
            assert_eq!(pairs.lock().len(), 1);
        }
        assert!(pairs.lock().is_empty(), "la guardia deve togliere la voce all'uscita");
    }

    /// F11-L1: un peer poteva mandare `x-studio-authenticated-peer` (in
    /// qualunque grafia) e il comando leggeva l'identita' che voleva lui.
    /// Si scarta solo quell'header: gli altri del peer servono davvero.
    #[test]
    fn a_peer_cannot_smuggle_an_authenticated_identity() {
        let mut headers = HashMap::new();
        headers.insert("X-Studio-Authenticated-Peer".into(), "altra-macchina".into());
        headers.insert("X-STUDIO-PRIORITY".into(), "background".into());
        headers.insert("X-Studio-Deadline-MS".into(), "15000".into());
        headers.insert("X-Omp-Session-Key".into(), "sessione-1".into());
        headers.insert("x-omp-file-name".into(), "grafico.png".into());
        let kept = peer_headers(headers).unwrap();
        assert!(!kept.keys().any(|name| name.contains("authenticated")), "l'identita' la mette l'host: {kept:?}");
        assert!(is_background(&kept), "la priorita' resta, senza badare alle maiuscole");
        assert_eq!(deadline_header(&kept), Some(Duration::from_secs(15)));
        // `stage_chat_attachment` le legge da qui: toglierle rompeva gli
        // allegati della chat da un'altra macchina.
        assert_eq!(kept.get("x-omp-session-key").map(String::as_str), Some("sessione-1"));
        assert_eq!(kept.get("x-omp-file-name").map(String::as_str), Some("grafico.png"));
        // Come fa `serve_request`: dopo il filtro l'identita' la scrive l'host,
        // quindi `exec_status`, `fs_browse` e gli altri leggono il mittente.
        let mut headers = kept;
        headers.insert(AUTHENTICATED_PEER_HEADER.into(), "mittente".into());
        assert_eq!(headers[AUTHENTICATED_PEER_HEADER], "mittente");
    }

    /// F11-L1: lo stesso header scritto due volte con grafie diverse non ha
    /// un valore unico, quindi si rifiuta invece di lasciar vincere l'ultimo.
    #[test]
    fn duplicate_peer_headers_are_refused_after_normalization() {
        let mut headers = HashMap::new();
        headers.insert("x-studio-deadline-ms".into(), "1000".into());
        headers.insert("X-Studio-Deadline-MS".into(), "2000".into());
        assert!(peer_headers(headers).is_err());
    }

    /// F11-L4: `instances.json` si scrive dallo stato vivo, non dallo
    /// snapshot che il chiamante aveva letto prima. Una revoca o un permesso
    /// tolto fra la lettura e la scrittura tornavano indietro dal file.
    #[test]
    fn saving_never_writes_an_older_configuration_over_a_newer_one() {
        fn config_with_peers(ids: &[&str]) -> Config {
            let peers: serde_json::Map<String, Value> = ids.iter().map(|id| (id.to_string(), json!({
                "name": *id,
                "address": { "id": id, "relay": "", "ips": [] },
                "permissions": { "agents": false, "files": false, "terminal": false },
            }))).collect();
            serde_json::from_value(json!({
                "enabled": true, "name": "mac", "relayUrl": "", "relayToken": "", "peers": peers,
            })).unwrap()
        }
        fn saved_config(path: &std::path::Path) -> Config {
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
        }
        let root = std::env::temp_dir().join(format!("omp-link-save-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("instances.json");
        let gate = Mutex::new(());
        let config = Mutex::new(config_with_peers(&["mac", "pc"]));
        // `touch_peer` prendeva lo snapshot sotto lock e lo scriveva dopo; la
        // revoca arrivata nel mezzo spariva dal file.
        let stale = config.lock().clone();
        assert!(stale.peers.contains_key("pc"));
        config.lock().peers.remove("pc");
        save_current(&path, &gate, &config).unwrap();
        let saved = saved_config(&path);
        assert!(!saved.peers.contains_key("pc"), "la macchina revocata resta revocata su disco");
        assert!(saved.peers.contains_key("mac"));

        // Stesso schema per un permesso tolto.
        config.lock().peers.get_mut("mac").unwrap().permissions.files = true;
        let stale = config.lock().clone();
        assert!(stale.peers["mac"].permissions.files);
        config.lock().peers.get_mut("mac").unwrap().permissions.files = false;
        save_current(&path, &gate, &config).unwrap();
        assert!(!saved_config(&path).peers["mac"].permissions.files, "il permesso tolto resta tolto su disco");
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// F11-L3 (D-F1): la risposta `accept` dell'altra macchina senza il si'
    /// locale non scrive il peer; la conferma serve su entrambe le schermate.
    #[test]
    fn a_lan_pairing_needs_the_confirmation_on_both_screens() {
        assert!(!lan_pair_commits(true, false), "senza il si' locale non si abbina: era il difetto");
        assert!(!lan_pair_commits(false, true));
        assert!(lan_pair_commits(true, true));
        // Lato che riceve: il peer si scrive solo con la conferma dell'altro.
        assert!(discovery::pair_confirms_peer(Some(true)));
        assert!(!discovery::pair_confirms_peer(None), "una conferma mai arrivata non abbina");
    }

    /// F11-L3 (D-F1): la corsa vera fra consenso locale e messaggio dell'altra
    /// macchina. Un annullamento remoto o la chiusura del flusso chiudono
    /// subito, senza aspettare che l'utente prema un pulsante; il consenso
    /// locale gia' dato vince senza aspettare l'altra macchina. Il resto del
    /// flusso (connessione iroh e `AppHandle` di Tauri) non e' costruibile in
    /// un test unitario, quindi qui si prova la parte che decide le attese.
    #[tokio::test]
    async fn a_remote_cancel_ends_the_pairing_before_the_local_answer() {
        let (_sender, receiver) = tokio::sync::oneshot::channel::<bool>();
        let mut answer = Box::pin(receiver);
        let event = tokio::time::timeout(Duration::from_secs(1), race_pair(&mut answer, async { Some(false) })).await
            .expect("l'annullamento non deve aspettare il consenso locale");
        assert!(matches!(event, PairEvent::Remote(false)));

        let event = tokio::time::timeout(Duration::from_secs(1), race_pair(&mut answer, async { None::<bool> })).await
            .expect("la chiusura del flusso non deve aspettare");
        assert!(matches!(event, PairEvent::Closed));

        let (sender, receiver) = tokio::sync::oneshot::channel::<bool>();
        sender.send(true).unwrap();
        let mut answer = Box::pin(receiver);
        let event = tokio::time::timeout(Duration::from_secs(1), race_pair(&mut answer, std::future::pending::<Option<bool>>())).await
            .expect("il consenso gia' arrivato non deve aspettare l'altra macchina");
        assert!(matches!(event, PairEvent::Local(true)));
    }

    /// F11-L3 (D-F1): il rifiuto locale viaggia all'altra macchina come
    /// secondo messaggio, e la sua assenza/negazione non scrive il peer.
    #[test]
    fn a_local_refusal_reaches_the_other_machine() {
        let refusal = discovery::PairConfirm { confirm: false };
        let wire = serde_json::to_vec(&refusal).unwrap();
        let read: discovery::PairConfirm = serde_json::from_slice(&wire).unwrap();
        assert!(!read.confirm);
        assert!(!discovery::pair_confirms_peer(Some(read.confirm)), "l'altro lato resta senza peer");
        let acceptance = discovery::PairConfirm { confirm: true };
        let read: discovery::PairConfirm = serde_json::from_slice(&serde_json::to_vec(&acceptance).unwrap()).unwrap();
        assert!(discovery::pair_confirms_peer(Some(read.confirm)));
    }

    /// RV-L1: `get_custom_providers` risponde con le chiavi API in chiaro, e
    /// lo faceva anche a una macchina abbinata. La chiave non esce mai: resta
    /// `hasApiKey`, che basta alla finestra per dire «chiave impostata».
    #[test]
    fn a_peer_never_receives_custom_provider_api_keys() {
        let mut response = json!({ "providers": {
            "mio": { "baseUrl": "https://llm.example/v1", "apiKey": "sk-segreta", "models": [] },
            "vuoto": { "baseUrl": "https://altro.example/v1", "models": [] },
            "spazi": { "baseUrl": "https://terzo.example/v1", "apiKey": "   ", "models": [] }
        }});
        Runtime::redact_for_peer("get_custom_providers", &mut response);
        let serialized = serde_json::to_string(&response).unwrap();
        assert!(!serialized.contains("sk-segreta"), "la chiave non deve uscire: {serialized}");
        let providers = response.get("providers").and_then(Value::as_object).unwrap();
        assert_eq!(providers["mio"]["hasApiKey"], json!(true));
        assert_eq!(providers["vuoto"]["hasApiKey"], json!(false));
        assert_eq!(providers["spazi"]["hasApiKey"], json!(false), "una chiave di soli spazi non e' una chiave");
        for provider in providers.values() {
            assert!(provider.get("apiKey").is_none());
        }
        // Ogni altro comando passa intatto.
        let mut other = json!({ "apiKey": "resta" });
        Runtime::redact_for_peer("get_model_config", &mut other);
        assert_eq!(other["apiKey"], json!("resta"));
    }

    /// RV-L1: il catalogo deve chiedere Agenti, non la Lettura (sempre
    /// concessa e non revocabile).
    #[test]
    fn reading_provider_credentials_requires_the_agents_scope() {
        assert_eq!(catalog::permission("get_custom_providers"), Some("agents"));
        let read_only = catalog::Permissions { agents: false, files: false, terminal: false };
        assert!(read_only.authorize("get_custom_providers").is_err());
    }

    #[test]
    fn heartbeat_closes_only_after_consecutive_failures() {
        // Regola senza rete: un successo azzera, solo
        // `HEARTBEAT_MAX_FAILURES` fallimenti di fila chiedono la chiusura.
        let mut failures: HashMap<String, u8> = HashMap::new();
        assert!(!register_heartbeat_failure(&mut failures, "peer"));
        failures.remove("peer");
        for _ in 1..HEARTBEAT_MAX_FAILURES {
            assert!(!register_heartbeat_failure(&mut failures, "peer"));
        }
        assert!(register_heartbeat_failure(&mut failures, "peer"));
        assert!(!failures.contains_key("peer"), "il contatore riparte dopo la chiusura");
    }

    #[test]
    fn propagated_revoke_requires_pairing_and_protects_receiver_and_sender() {
        assert!(Runtime::accept_propagated_revoke("mac", "pc", "laptop", true));
        assert!(!Runtime::accept_propagated_revoke("mac", "pc", "laptop", false));
        assert!(!Runtime::accept_propagated_revoke("mac", "pc", "pc", true));
        assert!(!Runtime::accept_propagated_revoke("mac", "pc", "mac", true));
    }

    #[test]
    fn a_new_machine_adopts_the_relay_from_the_code() {
        // R-MI-53: installazione nuova, il codice porta relay e token.
        let relay = "https://iroh-relay.myapollo.it/";
        assert_eq!(relay_plan("", relay, false).unwrap(), RelayPlan::Adopt);
        // Stesso relay (con o senza slash finale, che `validate_relay` normalizza): si prosegue.
        assert_eq!(relay_plan("https://iroh-relay.myapollo.it/", relay, false).unwrap(), RelayPlan::Same);
        // Relay diverso senza scelta: la finestra riceve l'indirizzo da proporre.
        assert_eq!(relay_plan("https://other.example/", relay, false).unwrap(), RelayPlan::Mismatch);
        // Relay diverso con `adoptRelay`: si sostituisce.
        assert_eq!(relay_plan("https://other.example/", relay, true).unwrap(), RelayPlan::Adopt);
        // Un codice senza relay non e' utilizzabile.
        assert!(relay_plan("", "  ", false).is_err());
    }

    #[test]
    fn the_full_code_carries_the_relay_token_and_a_short_code_is_never_one() {
        let code = PairingCode {
            protocol: PROTOCOL,
            address: Address { id: "mac".into(), relay: "https://iroh-relay.myapollo.it/".into(), ips: vec![] },
            token: "one-shot".into(),
            relay_token: Some("relay-secret".into()),
        };
        let encoded = format!("studio1:{}", URL_SAFE_NO_PAD.encode(serde_json::to_vec(&code).unwrap()));
        // R-MI-53: una macchina che non sa nulla ricava relay e token dal codice.
        let decoded: PairingCode = serde_json::from_slice(
            &URL_SAFE_NO_PAD.decode(encoded.trim_start_matches("studio1:")).unwrap()
        ).unwrap();
        assert_eq!(decoded.address.relay, code.address.relay);
        assert_eq!(decoded.relay_token.as_deref(), Some("relay-secret"));
        // Un codice completo non e' scambiato per un codice corto (R-MI-55).
        assert!(depot::normalize_short_code(&encoded).is_none());
    }

    #[test]
    fn a_lan_pairing_writes_the_peer_only_after_the_confirmation() {
        // R-MI-54: il rifiuto non lascia nulla, e senza accettazione la
        // richiesta non arriva nemmeno a scrivere.
        let ok = lan_admission(true, PROTOCOL, true, true, false, true).unwrap();
        assert_eq!(ok, LanAdmission::AwaitingAnswer);
        assert!(lan_pair_writes_peer(&ok, true), "accettata: il peer si scrive");
        assert!(!lan_pair_writes_peer(&ok, false), "rifiutata o scaduta: niente peer");
        for refused in [
            LanAdmission::DiscoveryClosed,
            LanAdmission::Incompatible,
            LanAdmission::IdentityMismatch,
            LanAdmission::SelfPair,
            LanAdmission::ConfirmationMismatch,
        ] {
            assert!(!lan_pair_writes_peer(&refused, true), "{refused:?}");
        }
    }

    #[test]
    fn lan_pairing_refuses_a_closed_path_or_a_mismatched_confirmation() {
        // Nessun annuncio fuori dal percorso: una richiesta che arriva lo
        // stesso viene rifiutata prima di mostrare qualcosa.
        assert_eq!(lan_admission(false, PROTOCOL, true, true, false, true), Err(LanAdmission::DiscoveryClosed));
        // Il numero mostrato deve essere lo stesso sulle due macchine.
        assert_eq!(lan_admission(true, PROTOCOL, true, true, false, false), Err(LanAdmission::ConfirmationMismatch));
        // Versione o protocollo diversi: si aggiorna prima.
        assert_eq!(lan_admission(true, PROTOCOL + 1, true, true, false, true), Err(LanAdmission::Incompatible));
        assert_eq!(lan_admission(true, PROTOCOL, false, true, false, true), Err(LanAdmission::Incompatible));
        // Una chiave che non corrisponde alla connessione non e' quella macchina.
        assert_eq!(lan_admission(true, PROTOCOL, true, false, false, true), Err(LanAdmission::IdentityMismatch));
        assert_eq!(lan_admission(true, PROTOCOL, true, true, true, true), Err(LanAdmission::SelfPair));
    }

    /// PF-L1: la capacita' viaggia nell'hello e un peer vecchio resta
    /// servito come oggi. L'hello di una versione precedente non ha il campo:
    /// deve leggersi come «nessuna capacita'», non come un errore di
    /// deserializzazione che bloccherebbe l'abbinamento (R-MI-10).
    /// PF-Q10: un comando non e' piu' una riga `INFO` a se': i conteggi si
    /// scrivono in una riga al minuto, i piu' frequenti per primi, e con un
    /// tetto alle voci. Il registro delle azioni (R-MI-39) resta la traccia
    /// degli effetti.
    #[test]
    fn the_command_summary_is_one_line_with_the_frequent_first() {
        let summary = summarize_commands(vec![
            ("PC: get_omp_version".into(), 40),
            ("PC: rpc_send *".into(), 300),
            ("PC: write_queue *".into(), 2),
        ])
        .unwrap();
        assert_eq!(summary, "PC: rpc_send * 300x, PC: get_omp_version 40x, PC: write_queue * 2x");
        assert!(summarize_commands(Vec::new()).is_none(), "un minuto di silenzio non scrive niente");
        let many: Vec<(String, u64)> = (0..40).map(|index| (format!("PC: comando{index}"), 1)).collect();
        assert_eq!(summarize_commands(many).unwrap().split(", ").count(), LOG_SUMMARY_LINES);
    }

    #[test]
    fn a_peer_without_capabilities_is_an_old_peer() {
        let old = r#"{"protocol":1,"version":"1.10.0","name":"PC","address":{"id":"abc","relay":"","ips":[]},"pairing":null}"#;
        let hello: Hello = serde_json::from_str(old).unwrap();
        assert!(hello.capabilities.is_empty(), "senza capacita' si resta sul percorso di oggi");
        let new = r#"{"protocol":1,"version":"1.12.0","name":"Mac","address":{"id":"abc","relay":"","ips":[]},"pairing":null,"capabilities":["git-state/1"]}"#;
        let hello: Hello = serde_json::from_str(new).unwrap();
        assert!(hello.capabilities.iter().any(|capability| capability == CAPABILITY_GIT_STATE));
        // Il Ping di sempre resta serializzato senza campi nuovi: un peer
        // vecchio non deve ricevere una forma che non sa leggere.
        assert_eq!(serde_json::to_string(&Operation::Ping).unwrap(), r#"{"op":"ping"}"#);
        assert_eq!(serde_json::to_string(&Reply::PongHeads).unwrap(), r#"{"kind":"pongHeads"}"#);
    }

    /// PF-L3: solo repository e nessuna radice lasciata fuori per sempre.
    /// La cartella che contiene i progetti non e' un repository: annunciarla
    /// vorrebbe dire un processo `git` a ogni battito per un dato inutile.
    #[test]
    fn only_repositories_are_announced_and_the_window_covers_everything() {
        // Il predicato vero e' `gix::discover`: qui un insieme fisso, cosi' la
        // regola della finestra si prova senza creare repository.
        let repos: std::collections::HashSet<String> = ["/r/progetto".to_string()].into();
        let mut roots = vec!["/r/contenitore".to_string(), "/r/progetto".to_string()];
        let cursor = AtomicU64::new(0);
        let (announced, rotation) = announce_roots(&mut roots, &cursor, |root| repos.contains(root));
        assert_eq!(announced, vec!["/r/progetto".to_string()]);
        assert_eq!(rotation, 1);

        // Oltre il tetto la finestra ruota: in `rotation` battiti tutte le
        // radici sono state annunciate almeno una volta.
        let total = MAX_ANNOUNCED_ROOTS + 5;
        let many: Vec<String> = (0..total).map(|index| format!("/r/progetto{index:03}")).collect();
        let cursor = AtomicU64::new(0);
        let mut seen: Vec<String> = Vec::new();
        let mut beats = 0;
        loop {
            let (window, rotation) = announce_roots(&mut many.clone(), &cursor, |_| true);
            assert_eq!(window.len(), MAX_ANNOUNCED_ROOTS);
            assert_eq!(rotation, 2);
            seen.extend(window);
            beats += 1;
            if beats == rotation { break; }
        }
        seen.sort_unstable();
        seen.dedup();
        assert_eq!(seen.len(), total, "nessuna radice resta senza annuncio in un giro");
    }

    /// P3 del riesame: un progetto che e' una sottocartella di un repository
    /// non ha un `.git` suo, ma `gix::discover` lo trova. Deve essere annunciato
    /// come ogni altro, altrimenti la sua gemella (che non lo polla piu')
    /// recupererebbe un annuncio perso solo col controllo completo.
    #[test]
    fn a_project_inside_a_repository_is_announced() {
        let temp = std::env::temp_dir().join(format!("studio-announce-sub-{}", uuid::Uuid::new_v4()));
        let sub = temp.join("pacchetti").join("sito");
        std::fs::create_dir_all(&sub).unwrap();
        let mut init_cmd = std::process::Command::new("git");
        init_cmd.args(["init", "-q"]).current_dir(&temp);
        crate::git_env::sanitize(&mut init_cmd);
        let status = init_cmd.status().unwrap();
        assert!(status.success());
        let outside = std::env::temp_dir().join(format!("studio-announce-none-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&outside).unwrap();
        let is_repo = |root: &str| crate::git_read::open_git_dir(std::path::Path::new(root)).is_some();
        let mut roots = vec![sub.to_string_lossy().into_owned(), outside.to_string_lossy().into_owned()];
        let (announced, _) = announce_roots(&mut roots, &AtomicU64::new(0), is_repo);
        assert_eq!(announced, vec![sub.to_string_lossy().into_owned()]);
        std::fs::remove_dir_all(temp).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }

    /// E del riesame: con piu' di 64 repository la finestra ruota, e uscire
    /// dalla finestra di un battito non e' un cambio. Senza il giro completo
    /// ogni radice che rientra sembrava nuova e partivano decine di letture al
    /// minuto a Studio fermo.
    #[test]
    fn a_rotating_window_does_not_look_like_a_change() {
        let mut known = AnnouncedHeads::default();
        let total = MAX_ANNOUNCED_ROOTS + 5;
        let all: Vec<HeadsAnnounce> = (0..total)
            .map(|index| HeadsAnnounce { root: format!("/r/p{index:03}"), fingerprint: format!("f{index}"), state: None })
            .collect();
        let window = |beat: usize| -> Vec<HeadsAnnounce> {
            all.iter().cycle().skip(beat * MAX_ANNOUNCED_ROOTS).take(MAX_ANNOUNCED_ROOTS).cloned().collect()
        };
        // Primo giro completo: ogni radice e' nuova una volta.
        let mut first: Vec<String> = Vec::new();
        for beat in 0..2 { first.extend(announced_changes(&mut known, "pc", &window(beat), 2)); }
        first.sort_unstable();
        first.dedup();
        assert_eq!(first.len(), total);
        // A riposo, per molti giri, nessun cambio: nessuna lettura.
        for beat in 2..40 {
            assert!(announced_changes(&mut known, "pc", &window(beat), 2).is_empty(), "battito {beat}");
        }
        // Una radice sparita dal repository esce dopo un giro intero.
        let shorter: Vec<HeadsAnnounce> = all[1..=MAX_ANNOUNCED_ROOTS].to_vec();
        for _ in 0..4 { let _ = announced_changes(&mut known, "pc", &shorter, 1); }
        assert!(!known.entries.contains_key("pc\u{0}/r/p000"), "la radice tolta non resta per sempre");
        // Il giro dichiarato ha un tetto: un peer non puo' gonfiare la mappa.
        let mut bounded = AnnouncedHeads::default();
        for beat in 0..200u64 {
            let heads = vec![HeadsAnnounce { root: format!("/r/x{beat}"), fingerprint: "f".into(), state: None }];
            let _ = announced_changes(&mut bounded, "pc", &heads, u32::MAX);
        }
        assert!(bounded.entries.len() <= MAX_ANNOUNCE_ROTATION as usize + 1);
    }

    /// PERF-029: il delta dello stato desktop si annuncia nell'hello e vale
    /// solo fra pari compatibili; un peer vecchio o `Legacy::LinkDelta`
    /// restano sullo stato intero.
    #[test]
    fn state_delta_is_negotiated_and_legacy_or_old_peers_keep_full_snapshots() {
        assert_eq!(CAPABILITY_STATE_DELTA, "state-delta/1");
        assert!(hello_capabilities(false, false).iter().any(|capability| capability == CAPABILITY_STATE_DELTA));
        assert!(!hello_capabilities(false, true).iter().any(|capability| capability == CAPABILITY_STATE_DELTA));
        assert!(!hello_capabilities(true, false).iter().any(|capability| capability == CAPABILITY_STATE_DELTA));
        let capable = vec![CAPABILITY_STATE_DELTA.to_string()];
        assert!(!subscriber_wants_delta(&[], VERSION, false), "peer vecchio: stato intero");
        assert!(subscriber_wants_delta(&capable, VERSION, false));
        assert!(!subscriber_wants_delta(&capable, "0.0.1", false), "versione incompatibile: snapshot ridotto");
        assert!(!subscriber_wants_delta(&capable, VERSION, true), "interruttore legacy: stato intero");
        assert!(!subscriber_wants_delta(&["altra/1".to_string()], VERSION, false));
    }

    /// L'host non manda `git://state` a una macchina che non ha negoziato gli
    /// annunci: quella risponderebbe «Unknown host event» e perderebbe tutta la
    /// sottoscrizione, file e anteprime comprese (R-MI-10).
    #[test]
    fn git_events_go_only_to_peers_that_negotiated_them() {
        let capable = vec![CAPABILITY_GIT_STATE.to_string()];
        assert!(!subscriber_wants_git_events(&[], VERSION), "una macchina vecchia non li riceve");
        assert!(subscriber_wants_git_events(&capable, VERSION));
        assert!(!subscriber_wants_git_events(&capable, "0.0.1"), "a una macchina da aggiornare solo lo snapshot ridotto");
        assert!(!subscriber_wants_git_events(&["altra/1".to_string()], VERSION));
    }

    /// PF-L3: un annuncio perso si recupera dal battito. La prima impronta
    /// arriva e non si sa niente: una lettura. Un'annunciata identica non
    /// costa niente; una diversa (l'annuncio dell'evento e' andato perso) fa
    /// rileggere una volta sola, poi lo specchio torna allineato.
    #[test]
    fn a_lost_announce_is_recovered_by_the_next_fingerprint() {
        let mut known = AnnouncedHeads::default();
        let heads = vec![HeadsAnnounce { root: "/progetti/uno".into(), fingerprint: "aaaa".into(), state: None }];
        assert_eq!(announced_changes(&mut known, "pc", &heads, 1), vec!["/progetti/uno".to_string()]);
        assert!(announced_changes(&mut known, "pc", &heads, 1).is_empty(), "stessa impronta, nessuna lettura");
        let moved = vec![HeadsAnnounce { root: "/progetti/uno".into(), fingerprint: "bbbb".into(), state: None }];
        assert_eq!(announced_changes(&mut known, "pc", &moved, 1), vec!["/progetti/uno".to_string()]);
        assert!(announced_changes(&mut known, "pc", &moved, 1).is_empty());
        // Lo stesso percorso su un'altra macchina e' un'altra copia.
        assert_eq!(announced_changes(&mut known, "mac", &moved, 1), vec!["/progetti/uno".to_string()]);
        // Dopo una riconnessione si rilegge una volta.
        known.forget("pc");
        assert_eq!(announced_changes(&mut known, "pc", &moved, 1), vec!["/progetti/uno".to_string()]);
    }

    /// RV11-03: l'impronta dei file Git nel battito fa rileggere solo le
    /// radici cambiate; un battito identico non costa niente, una radice che
    /// esce dal giro esce anche dallo specchio degli stati, e un peer vecchio
    /// (senza `state`) non produce controlli.
    #[test]
    fn the_beat_state_triggers_one_safety_read_per_change() {
        let mut known = AnnouncedHeads::default();
        let beat = |state: &str| vec![HeadsAnnounce { root: "/progetti/uno".into(), fingerprint: "aaaa".into(), state: Some(state.into()) }];
        let _ = announced_changes(&mut known, "pc", &beat("s1:live"), 1);
        assert_eq!(announced_state_changes(&mut known, "pc", &beat("s1:live")), vec!["/progetti/uno".to_string()]);
        for _ in 0..10 {
            let _ = announced_changes(&mut known, "pc", &beat("s1:live"), 1);
            assert!(announced_state_changes(&mut known, "pc", &beat("s1:live")).is_empty());
        }
        // Fetch sull'host: stesse cime locali, impronta dei file diversa.
        let _ = announced_changes(&mut known, "pc", &beat("s2:live"), 1);
        assert_eq!(announced_state_changes(&mut known, "pc", &beat("s2:live")), vec!["/progetti/uno".to_string()]);
        // Watcher dell'host morto: una rilettura, non una per battito.
        let _ = announced_changes(&mut known, "pc", &beat("s2:dead"), 1);
        assert_eq!(announced_state_changes(&mut known, "pc", &beat("s2:dead")).len(), 1);
        let _ = announced_changes(&mut known, "pc", &beat("s2:dead"), 1);
        assert!(announced_state_changes(&mut known, "pc", &beat("s2:dead")).is_empty());
        // Peer senza il campo: nessun controllo.
        let old = vec![HeadsAnnounce { root: "/progetti/due".into(), fingerprint: "bbbb".into(), state: None }];
        let _ = announced_changes(&mut known, "mac", &old, 1);
        assert!(announced_state_changes(&mut known, "mac", &old).is_empty());
        // La radice tolta dal giro esce anche dagli stati.
        for _ in 0..4 {
            let _ = announced_changes(&mut known, "pc", &[], 1);
            let _ = announced_state_changes(&mut known, "pc", &[]);
        }
        assert!(!known.states.contains_key("pc\u{0}/progetti/uno"));
    }

    /// C del riesame: il battito e' ogni HEARTBEAT_INTERVAL esatto, non
    /// intervallo + lavoro. Con il tempo finto di tokio: tre battiti in 30 s,
    /// anche se ogni giro spende 4 s ad aspettare un peer lento.
    #[tokio::test(start_paused = true)]
    async fn the_heartbeat_keeps_a_fixed_ten_second_cadence() {
        let start = tokio::time::Instant::now();
        let mut ticker = heartbeat_ticker();
        let mut beats = Vec::new();
        for _ in 0..3 {
            ticker.tick().await;
            beats.push(start.elapsed());
            tokio::time::sleep(Duration::from_secs(4)).await;
        }
        assert_eq!(beats, vec![Duration::from_secs(10), Duration::from_secs(20), Duration::from_secs(30)]);
    }

    #[test]
    fn update_commands_reach_a_machine_with_another_version() {
        // Ogni comando dell'elenco deve esistere davvero nel catalogo e
        // girare sull'altra macchina: un nome sbagliato bloccava il download.
        for command in UPDATE_COMMANDS {
            let permission = catalog::permission(command);
            assert!(permission.is_some_and(|permission| permission != "local"), "{command}");
        }
    }

    /// Comandi instradati che girano sul worker tokio di `dispatch`, quindi
    /// anche quelli **sincroni**, che in locale prendono il main thread.
    /// `dispatch` non li sposta sul main thread: un comando sincrono che
    /// tocca finestre, menu o tray lo farebbe da un thread sbagliato, che e'
    /// la classe del crash tao (S2-18). Oggi nessuno lo fa; questo test
    /// impedisce che ne compaia uno domani. Un comando che ne ha bisogno va
    /// reso `async` e spostato sul main thread, oppure aggiunto qui dopo la
    /// verifica.
    const ROUTED_SYNC_COMMANDS: &[(&str, &str)] = &[
        ("background_job_cancel", "task_title_ops.rs"),
        ("omp_sync_apply", "link/omp_settings.rs"),
        ("omp_sync_snapshot", "link/omp_settings.rs"),
        ("omp_update_remote_start", "omp_ops.rs"),
        ("omp_update_remote_status", "omp_ops.rs"),
        ("studio_update_remote_status", "studio_updater.rs"),
        ("system_idle_seconds", "system_idle.rs"),
    ];

    /// API che vanno chiamate solo dal main thread di Tauri.
    const MAIN_THREAD_APIS: &[&str] = &[
        "get_webview_window", "get_window(", "WebviewWindowBuilder", "MenuBuilder", "SubmenuBuilder",
        "MenuItemBuilder", "PredefinedMenuItem", "TrayIconBuilder", "show_main_window", "hide_main_window",
        "set_activation_policy", "set_focus(", "window.show(", "window.hide(",
    ];

    /// Corpo di `fn <name>` in `source`, dal `{` alla sua chiusura.
    fn function_body<'a>(source: &'a str, name: &str) -> Option<&'a str> {
        let needle = format!("fn {name}");
        let start = source.find(&needle)?;
        let open = start + source[start..].find('{')?;
        let mut depth = 0usize;
        for (offset, character) in source[open..].char_indices() {
            match character {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 { return Some(&source[open..open + offset]); }
                }
                _ => {}
            }
        }
        None
    }

    #[test]
    fn routed_synchronous_commands_do_not_touch_windows_menu_or_tray() {
        // Ogni nome deve esistere nel catalogo ed essere davvero instradato:
        // un comando `local` o sconosciuto sarebbe una lista inutile.
        for (command, _) in ROUTED_SYNC_COMMANDS {
            let scope = catalog::permission(command);
            assert!(scope.is_some(), "{command} non e' nel catalogo");
            assert_ne!(scope, Some("local"), "{command} non viene instradato");
        }
        for (command, file) in ROUTED_SYNC_COMMANDS {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join(file);
            let source = std::fs::read_to_string(&path)
                .unwrap_or_else(|error| panic!("{}: {error}", path.display()));
            let body = function_body(&source, command)
                .unwrap_or_else(|| panic!("{command} non trovato in {}", path.display()));
            // Deve restare sincrono (e' la ragione per cui sta in questa lista):
            // se qualcuno lo rende `async`, va tolto da qui.
            let declaration = &source[source.find(&format!("fn {command}")).unwrap()..];
            assert!(!declaration[..declaration.find('{').unwrap_or(declaration.len())].contains("async"),
                "{command} e' async: toglilo da ROUTED_SYNC_COMMANDS");
            for api in MAIN_THREAD_APIS {
                assert!(!body.contains(api), "{command} chiama {api} dal worker tokio di `dispatch`");
            }
        }
    }
}
