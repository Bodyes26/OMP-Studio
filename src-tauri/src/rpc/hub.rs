//! Distribuzione degli eventi di una sessione omp a piu' consumatori (Gate R49, MI02).
//!
//! Prima il lettore di stdout spediva ogni frame al solo `Channel` della
//! finestra che aveva aperto la sessione. Una seconda finestra non poteva
//! agganciarsi, e dopo una ricarica della WebView i frame finivano nel vuoto
//! mentre la finestra ricaricata avviava un secondo omp sullo stesso progetto.
//!
//! Qui ogni frame riceve un numero crescente, resta per un po' in una coda
//! limitata e va a tutti i consumatori iscritti. Chi si riaggancia indicando
//! l'ultimo numero visto riceve il seguito senza buchi ne' duplicati, se la
//! coda lo contiene ancora; altrimenti riparte dal frame `ready` e ricostruisce
//! lo stato chiedendolo a omp, come all'avvio.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tauri::ipc::{Channel, InvokeResponseBody};

use super::diag::SinkStats;

/// Tetti della coda di ripresa: bastano a coprire un collegamento caduto per
/// qualche minuto durante lo streaming senza tenere in memoria una sessione
/// intera. Un frame piu' grande del tetto non resta in coda: chi lo perde
/// riparte da `ready`.
const BACKLOG_MAX_BYTES: usize = 4 * 1024 * 1024;
const BACKLOG_MAX_FRAMES: usize = 4096;

/// Quanto una sessione resta viva senza consumatori. Dopo una ricarica della
/// finestra le superfici GUI si riaprono in pochi secondi e la riprendono;
/// oltre questo tempo nessuno la reclamera' piu' e il suo omp va chiuso.
pub(super) const ORPHAN_GRACE: Duration = Duration::from_secs(600);

/// Destinazione dei frame di una sessione. `false` quando non puo' piu'
/// riceverne: il distributore la toglie dagli iscritti.
pub(crate) trait FrameSink: Send {
    fn deliver(&mut self, seq: u64, kind: &str, frame: &str) -> bool;
    /// Come `deliver`, ma con il frame condiviso con la coda di ripresa: chi
    /// lo accoda (il collegamento) prende il riferimento invece di copiarlo.
    fn deliver_shared(&mut self, seq: u64, kind: &str, frame: &Arc<String>) -> bool {
        self.deliver(seq, kind, frame)
    }
    /// Solo la finestra locale riceve la bozza vocale, mai il collegamento.
    fn deliver_dictation(&mut self, _kind: &str, _frame: &str) -> bool { true }
    fn caught_up(&mut self, _seq: u64) -> bool { true }
    /// Contatori del `Channel` di questa superficie, quando ne ha uno: la
    /// diagnosi li legge per la finestra che la chiede.
    fn sink_stats(&self) -> Option<Arc<SinkStats>> { None }
}

/// Il `Channel` di una WebView. Il numero di sequenza non le serve: dopo una
/// ricarica il suo stato e' perso e si ricostruisce comunque da `ready`.
/// I contatori sono quelli del Channel di *questa* finestra: Tauri numera i
/// frame per Channel, e sommare piu' finestre falserebbe la diagnosi.
pub(crate) struct ChannelSink {
    channel: Channel<InvokeResponseBody>,
    stats: Arc<SinkStats>,
}

impl ChannelSink {
    pub(crate) fn new(channel: Channel<InvokeResponseBody>, stats: Arc<SinkStats>) -> Self {
        Self { channel, stats }
    }
}

impl FrameSink for ChannelSink {
    fn deliver(&mut self, _seq: u64, kind: &str, frame: &str) -> bool {
        self.stats.send(&self.channel, kind, frame.to_owned())
    }

    fn deliver_dictation(&mut self, kind: &str, frame: &str) -> bool {
        self.deliver(0, kind, frame)
    }

    fn sink_stats(&self) -> Option<Arc<SinkStats>> {
        Some(self.stats.clone())
    }
}

/// Punto da cui riprende un consumatore.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Resume {
    /// Consumatore senza stato: riceve `ready` e ricostruisce.
    Fresh,
    /// Ultimo numero ricevuto: riceve i frame successivi. La usa chi tiene il
    /// conto dei numeri, cioe' il collegamento fra istanze (MI06): una WebView
    /// ricaricata perde tutto e riparte sempre da `Fresh`.
    After(u64),
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Attached {
    pub consumer_id: u64,
    /// Vero se il consumatore ha ricevuto tutti i frame dopo quello indicato;
    /// falso se riparte da `ready` e deve ricostruire lo stato.
    pub continued: bool,
    pub last_seq: u64,
}

struct Backlogged {
    seq: u64,
    kind: Box<str>,
    frame: Arc<String>,
}

/// Traffico di una sessione dall'avvio: solo conteggi, mai contenuti.
/// `sent` conta una consegna per ogni consumatore, riprese comprese; la
/// dettatura resta fuori.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Traffic {
    pub frames: u64,
    pub bytes: u64,
    pub sent: u64,
    pub sent_bytes: u64,
}

struct Consumer {
    #[cfg_attr(not(test), allow(dead_code))]
    id: u64,
    /// Etichetta della WebView che si e' iscritta, se e' una WebView: alla
    /// sua ricarica l'iscrizione cade (`detach_owner`).
    owner: Option<String>,
    sink: Box<dyn FrameSink>,
}

struct HubInner {
    next_seq: u64,
    backlog: VecDeque<Backlogged>,
    backlog_bytes: usize,
    /// L'handshake del processo, emesso una sola volta: e' cio' da cui riparte
    /// un consumatore che non puo' riprendere dalla coda.
    ready: Option<(u64, Arc<String>)>,
    /// Stato pubblicato dalle estensioni (`setStatus`, `setWidget`): l'ultimo
    /// per chiave. Chi si aggancia dopo vede piano, obiettivo e loop correnti.
    retained: Vec<(String, u64, Arc<String>)>,
    /// Domande dell'agente ancora senza risposta (MI04, R-MI-07): chi si
    /// aggancia dopo le vede, la prima risposta le chiude per tutti.
    pending_ui: Vec<(String, u64, Arc<String>)>,
    answered_ui: VecDeque<String>,
    consumers: Vec<Consumer>,
    next_consumer_id: u64,
    orphaned_since: Option<Instant>,
    traffic: Traffic,
}

/// Esito della consegna di una risposta a una domanda dell'agente.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum UiClaim {
    /// Prima risposta: va a omp, le altre finestre chiudono la domanda.
    Accepted,
    /// Un'altra finestra ha gia' risposto: questa non deve arrivare a omp.
    AlreadyAnswered,
    /// Id mai visto (frame precedente all'aggancio o richiesta senza
    /// tracciamento): la risposta passa come prima.
    Unknown,
}

/// Metodi di `extension_ui_request` che non aspettano risposta.
const UI_METHODS_WITHOUT_ANSWER: &[&str] = &[
    "notify",
    "setStatus",
    "setWidget",
    "setTitle",
    "open_url",
    "set_editor_text",
    "cancel",
];
const ANSWERED_UI_KEPT: usize = 256;

#[derive(serde::Deserialize)]
struct UiRequestPeek {
    id: Option<String>,
    method: Option<String>,
    #[serde(rename = "targetId")]
    target_id: Option<String>,
    #[serde(rename = "statusKey")]
    status_key: Option<String>,
    #[serde(rename = "widgetKey")]
    widget_key: Option<String>,
}

pub(crate) struct SessionHub {
    inner: Mutex<HubInner>,
    response_gate: Mutex<()>,
    /// Un turno dell'agente e' in corso: fra `agent_start` e la sua fine.
    /// Lo legge la sincronizzazione delle copie (R-MI-27), che non deve
    /// muovere la cartella mentre l'agente ci lavora. Non e' il lock
    /// interattivo delle automazioni: quello resta preso per tutta la vita
    /// della sessione e bloccherebbe l'avanzamento per sempre.
    running: AtomicBool,
    /// Ultimo modello noto di questa sessione (FREE-015): `auto_retry_end` non
    /// porta il modello, e il guasto da segnalare e' quello in uso. Lo aggiorna
    /// `free_models::observe_frame` leggendo i pochi frame che lo nominano.
    active_model: Mutex<Option<String>>,
}

impl SessionHub {
    pub(crate) fn new() -> Self {
        Self {
            response_gate: Mutex::new(()),
            running: AtomicBool::new(false),
            active_model: Mutex::new(None),
            inner: Mutex::new(HubInner {
                next_seq: 1,
                backlog: VecDeque::new(),
                backlog_bytes: 0,
                ready: None,
                retained: Vec::new(),
                pending_ui: Vec::new(),
                answered_ui: VecDeque::new(),
                consumers: Vec::new(),
                next_consumer_id: 1,
                orphaned_since: Some(Instant::now()),
                traffic: Traffic::default(),
            }),
        }
    }

    /// Numera il frame, lo consegna a tutti gli iscritti e lo mette in coda.
    /// Consegna e coda stanno sotto lo stesso lock di `attach`: un consumatore
    /// che si aggancia vede ogni frame una volta sola.
    pub(crate) fn publish(&self, kind: &str, frame: String) {
        // Anche la risposta a dictation_stop contiene il testo. Nessuna copia
        // nella coda di ripresa e nessun buco nella sequenza dei peer.
        if kind.starts_with("dictation_") || kind.starts_with("response:dictation_") {
            let mut inner = self.inner.lock();
            inner.consumers.retain_mut(|consumer| consumer.sink.deliver_dictation(kind, &frame));
            if inner.consumers.is_empty() && inner.orphaned_since.is_none() {
                inner.orphaned_since = Some(Instant::now());
            }
            return;
        }
        self.track_run(kind, &frame);
        // FREE-015: ogni frame di ogni sessione passa di qui, quindi e' il posto
        // giusto per accorgersi di un modello del pool che fallisce. Il lock del
        // modello attivo si prende solo per i pochi tipi che lo possono cambiare.
        if crate::free_models::observes_kind(kind) {
            let mut active = self.active_model.lock();
            if let Some(model) = crate::free_models::observe_frame(kind, &frame, active.as_deref()) {
                *active = Some(model);
            }
        }
        // Allocazione del solo contatore: i byte restano quelli ricevuti.
        let frame = Arc::new(frame);
        // Il parse della domanda sta fuori dal lock dei consumatori.
        let ui = (kind == "extension_ui_request")
            .then(|| serde_json::from_str::<UiRequestPeek>(&frame).ok())
            .flatten();
        let mut inner = self.inner.lock();
        let seq = inner.next_seq;
        inner.next_seq += 1;

        inner
            .consumers
            .retain_mut(|consumer| consumer.sink.deliver_shared(seq, kind, &frame));
        if inner.consumers.is_empty() && inner.orphaned_since.is_none() {
            inner.orphaned_since = Some(Instant::now());
        }
        let len = frame.len() as u64;
        let delivered = inner.consumers.len() as u64;
        inner.traffic.frames += 1;
        inner.traffic.bytes += len;
        inner.traffic.sent += delivered;
        inner.traffic.sent_bytes += delivered * len;

        if kind == "ready" {
            inner.ready = Some((seq, frame.clone()));
        } else if let Some(peek) = ui {
            track_ui_request(&mut inner, seq, peek, &frame);
        }
        inner.backlog_bytes += frame.len();
        inner.backlog.push_back(Backlogged {
            seq,
            kind: kind.into(),
            frame,
        });
        while inner.backlog_bytes > BACKLOG_MAX_BYTES || inner.backlog.len() > BACKLOG_MAX_FRAMES {
            let Some(evicted) = inner.backlog.pop_front() else {
                break;
            };
            inner.backlog_bytes -= evicted.frame.len();
        }
    }

    /// Segue i confini del turno dai frame che passano comunque di qui. Un
    /// `agent_end` non terminale (yield con lavoro ancora da fare) lascia il
    /// turno aperto, come nel riepilogo di `link::activity`.
    fn track_run(&self, kind: &str, frame: &str) {
        match kind {
            "agent_start" => self.running.store(true, Ordering::Release),
            "agent_end" => {
                #[derive(serde::Deserialize)]
                struct AgentEndPeek {
                    #[serde(rename = "isTerminal")]
                    is_terminal: Option<bool>,
                }
                let terminal = serde_json::from_str::<AgentEndPeek>(frame)
                    .ok()
                    .and_then(|peek| peek.is_terminal)
                    .unwrap_or(true);
                if terminal { self.running.store(false, Ordering::Release); }
            }
            "session_settled" | "studio_exit" => self.running.store(false, Ordering::Release),
            _ => {}
        }
    }

    /// L'agente di questa sessione sta lavorando adesso.
    pub(crate) fn is_running(&self) -> bool {
        self.running.load(Ordering::Acquire)
    }

    /// Le domande dell'agente ancora senza risposta.
    pub(crate) fn pending_questions(&self) -> Vec<String> {
        self.inner.lock().pending_ui.iter().map(|(id, _, _)| id.clone()).collect()
    }

    /// Serializza le risposte fino alla scrittura effettiva: un rifiuto di
    /// ammissione o un errore di stdin non deve chiudere la domanda.
    pub(crate) fn answer_ui_request(
        &self,
        id: &str,
        send: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), serde_json::Value> {
        let _gate = self.response_gate.lock();
        if self.inner.lock().answered_ui.iter().any(|answered| answered == id) {
            return Err(serde_json::json!({
                "code": "ui_already_answered",
                "requestId": id,
                "message": crate::tr!(
                    "Questa domanda ha gia' ricevuto una risposta da un'altra finestra",
                    "This question was already answered from another window"
                ),
            }));
        }
        if !self.inner.lock().pending_ui.iter().any(|(pending, _, _)| pending == id) {
            return Err(serde_json::json!({
                "code": "ui_request_closed",
                "requestId": id,
                "message": crate::tr!(
                    "Questa domanda non e' piu' in attesa di risposta",
                    "This question is no longer waiting for an answer"
                ),
            }));
        }
        send().map_err(serde_json::Value::String)?;
        self.claim_ui_response(id);
        Ok(())
    }

    /// Registra la risposta di una finestra a una domanda dell'agente. Con
    /// `Accepted` le altre finestre ricevono la chiusura della domanda.
    fn claim_ui_response(&self, id: &str) -> UiClaim {
        let claim = {
            let mut inner = self.inner.lock();
            if let Some(index) = inner.pending_ui.iter().position(|(pending, _, _)| pending == id) {
                inner.pending_ui.remove(index);
                remember_answered(&mut inner, id);
                UiClaim::Accepted
            } else if inner.answered_ui.iter().any(|answered| answered == id) {
                UiClaim::AlreadyAnswered
            } else {
                remember_answered(&mut inner, id);
                UiClaim::Unknown
            }
        };
        if claim == UiClaim::Accepted {
            let closed = serde_json::json!({
                "type": "extension_ui_request",
                "id": format!("studio-answered-{id}"),
                "method": "cancel",
                "targetId": id,
                "answeredElsewhere": true,
            });
            self.publish("extension_ui_request", closed.to_string());
        }
        claim
    }

    /// Iscrive un consumatore. Con `Resume::After` riceve prima i frame persi,
    /// se la coda li contiene ancora tutti; altrimenti, come con `Fresh`,
    /// riceve il frame `ready` gia' emesso e da li' i frame nuovi.
    pub(crate) fn attach(
        &self,
        mut sink: Box<dyn FrameSink>,
        owner: Option<String>,
        resume: Resume,
    ) -> Result<Attached, String> {
        let mut inner = self.inner.lock();
        let last_seq = inner.next_seq - 1;
        let first_available = inner
            .backlog
            .front()
            .map_or(inner.next_seq, |frame| frame.seq);

        let (mut replayed, mut replayed_bytes) = (0u64, 0u64);
        let continued = match resume {
            Resume::After(seen) if seen <= last_seq && seen + 1 >= first_available => {
                for frame in inner.backlog.iter().filter(|frame| frame.seq > seen) {
                    if !sink.deliver_shared(frame.seq, &frame.kind, &frame.frame) {
                        return Err(attach_failed());
                    }
                    replayed += 1;
                    replayed_bytes += frame.frame.len() as u64;
                }
                true
            }
            _ => {
                if let Some((seq, frame)) = &inner.ready {
                    if !sink.deliver_shared(*seq, "ready", frame) {
                        return Err(attach_failed());
                    }
                    replayed += 1;
                    replayed_bytes += frame.len() as u64;
                }
                let mut retained = inner.retained.iter().peekable();
                let mut pending = inner.pending_ui.iter().peekable();
                loop {
                    let next = match (retained.peek(), pending.peek()) {
                        (Some(a), Some(b)) if a.1 <= b.1 => retained.next(),
                        (Some(_), Some(_)) | (None, Some(_)) => pending.next(),
                        (Some(_), None) => retained.next(),
                        (None, None) => break,
                    };
                    if let Some((_, seq, frame)) = next {
                        if !sink.deliver_shared(*seq, "extension_ui_request", frame) {
                            return Err(attach_failed());
                        }
                        replayed += 1;
                        replayed_bytes += frame.len() as u64;
                    }
                }
                false
            }
        };
        if !sink.caught_up(last_seq) {
            return Err(attach_failed());
        }
        inner.traffic.sent += replayed;
        inner.traffic.sent_bytes += replayed_bytes;

        let consumer_id = inner.next_consumer_id;
        inner.next_consumer_id += 1;
        inner.consumers.push(Consumer {
            id: consumer_id,
            owner,
            sink,
        });
        inner.orphaned_since = None;
        Ok(Attached {
            consumer_id,
            continued,
            last_seq,
        })
    }

    /// Uscita volontaria di un consumatore che resta in vita (collegamento
    /// fra istanze); la WebView esce con `detach_owner`. Oggi la esercita solo
    /// il test di ripresa: nessun percorso di produzione chiude un solo
    /// consumatore senza chiudere la superficie.
    #[cfg(test)]
    pub(crate) fn detach(&self, consumer_id: u64) -> bool {
        let mut inner = self.inner.lock();
        let before = inner.consumers.len();
        inner
            .consumers
            .retain(|consumer| consumer.id != consumer_id);
        let removed = inner.consumers.len() != before;
        if removed && inner.consumers.is_empty() {
            inner.orphaned_since = Some(Instant::now());
        }
        removed
    }

    /// Toglie le iscrizioni di una WebView che si sta ricaricando: il suo
    /// `Channel` non ha piu' nessuno in ascolto.
    pub(crate) fn detach_owner(&self, owner: &str) -> usize {
        let mut inner = self.inner.lock();
        let before = inner.consumers.len();
        inner
            .consumers
            .retain(|consumer| consumer.owner.as_deref() != Some(owner));
        let removed = before - inner.consumers.len();
        if removed > 0 && inner.consumers.is_empty() {
            inner.orphaned_since = Some(Instant::now());
        }
        removed
    }

    pub(crate) fn conversation_changed(&self, request_id: Option<&str>) {
        {
            let mut inner = self.inner.lock();
            inner.pending_ui.clear();
            inner.answered_ui.clear();
        }
        self.publish("studio_session_changed", serde_json::json!({
            "type": "studio_session_changed",
            "requestId": request_id,
        }).to_string());
    }

    pub(crate) fn is_orphaned(&self) -> bool {
        self.inner.lock().consumers.is_empty()
    }

    pub(crate) fn has_owner(&self, owner: &str) -> bool {
        self.inner
            .lock()
            .consumers
            .iter()
            .any(|consumer| consumer.owner.as_deref() == Some(owner))
    }

    /// Una finestra di un'altra macchina segue questa sessione.
    pub(crate) fn has_remote_owner(&self) -> bool {
        self.inner
            .lock()
            .consumers
            .iter()
            .any(|consumer| consumer.owner.as_deref().is_some_and(|owner| owner.starts_with("link:")))
    }

    /// Contatori del Channel iscritto con questa etichetta. `None` per una
    /// sessione vista solo dal collegamento (nessun Channel qui) o ripresa
    /// da un'altra finestra.
    pub(crate) fn sink_stats(&self, owner: &str) -> Option<Arc<SinkStats>> {
        self.inner
            .lock()
            .consumers
            .iter()
            .find(|consumer| consumer.owner.as_deref() == Some(owner))
            .and_then(|consumer| consumer.sink.sink_stats())
    }

    /// Toglie dagli iscritti tutti tranne `keep_out`: «Nuova chat» chiesta da
    /// una finestra porta con se' le altre sulla sessione che la sostituisce.
    pub(crate) fn take_consumers_except(
        &self,
        closer: &str,
    ) -> Vec<(Option<String>, Box<dyn FrameSink>)> {
        let mut inner = self.inner.lock();
        let consumers = std::mem::take(&mut inner.consumers);
        let mut taken = Vec::new();
        for consumer in consumers {
            if consumer.owner.as_deref() == Some(closer) {
                continue;
            }
            taken.push((consumer.owner, consumer.sink));
        }
        inner.orphaned_since = Some(Instant::now());
        taken
    }

    pub(crate) fn traffic(&self) -> Traffic {
        self.inner.lock().traffic
    }

    /// Da quanto la sessione e' senza consumatori, se lo e'.
    pub(crate) fn orphaned_for(&self, now: Instant) -> Option<Duration> {
        let inner = self.inner.lock();
        if !inner.consumers.is_empty() {
            return None;
        }
        inner
            .orphaned_since
            .map(|since| now.saturating_duration_since(since))
    }
}

fn remember_answered(inner: &mut HubInner, id: &str) {
    if inner.answered_ui.len() == ANSWERED_UI_KEPT {
        inner.answered_ui.pop_front();
    }
    inner.answered_ui.push_back(id.to_string());
}

/// Come una `extension_ui_request` cambia le domande in attesa.
pub(crate) enum QuestionChange {
    Asked(String),
    Closed(String),
}

pub(crate) fn question_change(frame: &str) -> Option<QuestionChange> {
    let peek = serde_json::from_str::<UiRequestPeek>(frame).ok()?;
    match peek.method.as_deref()? {
        "cancel" => peek.target_id.map(QuestionChange::Closed),
        method if UI_METHODS_WITHOUT_ANSWER.contains(&method) => None,
        _ => peek.id.map(QuestionChange::Asked),
    }
}

fn track_ui_request(inner: &mut HubInner, seq: u64, peek: UiRequestPeek, frame: &Arc<String>) {
    let Some(method) = peek.method.as_deref() else {
        return;
    };
    match method {
        "cancel" => {
            if let Some(target) = peek.target_id.as_deref() {
                inner.pending_ui.retain(|(id, _, _)| id != target);
            }
        }
        "setStatus" | "setWidget" => {
            let key = match (method, peek.status_key, peek.widget_key) {
                ("setStatus", Some(key), _) => format!("status:{key}"),
                ("setWidget", _, Some(key)) => format!("widget:{key}"),
                _ => return,
            };
            inner.retained.retain(|(retained, _, _)| retained != &key);
            inner.retained.push((key, seq, frame.clone()));
        }
        method if UI_METHODS_WITHOUT_ANSWER.contains(&method) => {}
        _ => {
            if let Some(id) = peek.id {
                inner.pending_ui.push((id, seq, frame.clone()));
            }
        }
    }
}

fn attach_failed() -> String {
    crate::tr!(
        "Il consumatore della sessione RPC non riceve i frame",
        "The RPC session consumer does not receive frames"
    )
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    type Received = Arc<Mutex<Vec<(u64, String)>>>;

    struct Recorder {
        received: Received,
        alive: Arc<std::sync::atomic::AtomicBool>,
    }

    impl FrameSink for Recorder {
        fn deliver(&mut self, seq: u64, _kind: &str, frame: &str) -> bool {
            if !self.alive.load(std::sync::atomic::Ordering::SeqCst) {
                return false;
            }
            self.received.lock().push((seq, frame.to_owned()));
            true
        }
    }

    fn recorder() -> (
        Box<dyn FrameSink>,
        Received,
        Arc<std::sync::atomic::AtomicBool>,
    ) {
        let received: Received = Arc::new(Mutex::new(Vec::new()));
        let alive = Arc::new(std::sync::atomic::AtomicBool::new(true));
        (
            Box::new(Recorder {
                received: received.clone(),
                alive: alive.clone(),
            }),
            received,
            alive,
        )
    }

    fn frames(received: &Received) -> Vec<String> {
        received
            .lock()
            .iter()
            .map(|(_, frame)| frame.clone())
            .collect()
    }

    #[test]
    fn la_dettatura_non_esce_sul_collegamento_ne_nella_ripresa() {
        let hub = SessionHub::new();
        let (peer, live, _) = recorder();
        hub.attach(peer, None, Resume::Fresh).unwrap();
        hub.publish("ready", "ready".into());
        let seq = live.lock().last().unwrap().0;
        hub.publish("dictation_levels", "volume".into());
        hub.publish("dictation_transcript", "bozza".into());
        hub.publish("response:dictation_stop#1", "testo".into());
        hub.publish("todo_updated", "attivita".into());
        let (again, replay, _) = recorder();
        assert!(hub.attach(again, None, Resume::After(seq)).unwrap().continued);
        assert_eq!(frames(&live), vec!["ready", "attivita"]);
        assert_eq!(*replay.lock(), vec![(seq + 1, "attivita".to_owned())]);
    }

    #[test]
    fn due_consumatori_ricevono_gli_stessi_frame_e_la_ripresa_non_lascia_buchi_ne_doppioni() {
        let hub = SessionHub::new();
        let (first, first_received, _) = recorder();
        let (second, second_received, _) = recorder();
        hub.attach(first, Some("main".into()), Resume::Fresh)
            .unwrap();
        hub.publish("ready", r#"{"type":"ready"}"#.into());
        let second_id = hub
            .attach(second, Some("remote".into()), Resume::Fresh)
            .unwrap()
            .consumer_id;

        hub.publish("message_start", "m1".into());
        hub.publish("message_update", "m2".into());
        let last_seen = second_received.lock().last().unwrap().0;
        assert!(hub.detach(second_id));

        // Il turno continua mentre il secondo consumatore e' scollegato.
        hub.publish("message_update", "m3".into());
        hub.publish("message_end", "m4".into());

        let (again, again_received, _) = recorder();
        let attached = hub
            .attach(again, Some("remote".into()), Resume::After(last_seen))
            .unwrap();
        assert!(attached.continued);
        hub.publish("agent_end", "m5".into());

        assert_eq!(
            frames(&first_received),
            vec![r#"{"type":"ready"}"#, "m1", "m2", "m3", "m4", "m5"]
        );
        assert_eq!(
            frames(&second_received),
            vec![r#"{"type":"ready"}"#, "m1", "m2"]
        );
        assert_eq!(frames(&again_received), vec!["m3", "m4", "m5"]);
        let seqs: Vec<u64> = again_received.lock().iter().map(|(seq, _)| *seq).collect();
        assert_eq!(seqs, vec![last_seen + 1, last_seen + 2, last_seen + 3]);
    }

    #[test]
    fn ripresa_oltre_la_coda_riparte_da_ready_e_chiede_la_ricostruzione() {
        let hub = SessionHub::new();
        hub.publish("ready", "ready".into());
        let big = "x".repeat(BACKLOG_MAX_BYTES / 2 + 1);
        hub.publish("message_end", big.clone());
        hub.publish("message_end", big.clone());
        hub.publish("message_end", big);

        let (sink, received, _) = recorder();
        let attached = hub.attach(sink, None, Resume::After(1)).unwrap();
        assert!(!attached.continued);
        assert_eq!(frames(&received), vec!["ready"]);

        hub.publish("agent_end", "dopo".into());
        assert_eq!(frames(&received), vec!["ready", "dopo"]);
    }

    #[test]
    fn la_ricarica_di_una_finestra_lascia_la_sessione_ai_consumatori_rimasti() {
        let hub = SessionHub::new();
        let (main, _, _) = recorder();
        let (remote, remote_received, _) = recorder();
        hub.attach(main, Some("main".into()), Resume::Fresh)
            .unwrap();
        hub.attach(remote, Some("remote".into()), Resume::Fresh)
            .unwrap();

        assert_eq!(hub.detach_owner("main"), 1);
        assert!(!hub.is_orphaned());
        hub.publish("message_end", "ancora".into());
        assert_eq!(frames(&remote_received), vec!["ancora"]);

        assert_eq!(hub.detach_owner("remote"), 1);
        assert!(hub.is_orphaned());
        assert!(hub.orphaned_for(Instant::now()).is_some());
    }

    #[test]
    fn un_consumatore_che_non_riceve_piu_viene_tolto_senza_fermare_gli_altri() {
        let hub = SessionHub::new();
        let (dead, _, dead_alive) = recorder();
        let (live, live_received, _) = recorder();
        hub.attach(dead, None, Resume::Fresh).unwrap();
        hub.attach(live, None, Resume::Fresh).unwrap();

        dead_alive.store(false, std::sync::atomic::Ordering::SeqCst);
        hub.publish("message_end", "uno".into());
        hub.publish("message_end", "due".into());

        assert_eq!(frames(&live_received), vec!["uno", "due"]);
        assert!(!hub.is_orphaned());
    }
    #[test]
    fn risposta_fallita_resta_visibile_e_puo_essere_ritentata() {
        let hub = SessionHub::new();
        let request = r#"{"type":"extension_ui_request","method":"input","id":"q1"}"#;
        hub.publish("extension_ui_request", request.into());
        assert!(hub.answer_ui_request("q1", || Err("stdin closed".into())).is_err());
        let (sink, received, _) = recorder();
        hub.attach(sink, None, Resume::Fresh).unwrap();
        assert_eq!(frames(&received), vec![request]);
        hub.answer_ui_request("q1", || Ok(())).unwrap();
        let (late, late_received, _) = recorder();
        hub.attach(late, None, Resume::Fresh).unwrap();
        assert!(frames(&late_received).is_empty());
        assert!(hub.answer_ui_request("q1", || panic!("duplicate write")).is_err());
    }

    #[test]
    fn due_risposte_concorrenti_scrivono_solo_la_prima() {
        let hub = Arc::new(SessionHub::new());
        hub.publish("extension_ui_request",
            r#"{"type":"extension_ui_request","method":"input","id":"q1"}"#.into());
        let writes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let barrier = Arc::new(std::sync::Barrier::new(3));
        let workers: Vec<_> = (0..2).map(|_| {
            let hub = hub.clone();
            let writes = writes.clone();
            let barrier = barrier.clone();
            std::thread::spawn(move || {
                barrier.wait();
                hub.answer_ui_request("q1", || {
                    writes.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    Ok(())
                })
            })
        }).collect();
        barrier.wait();
        let successes = workers.into_iter().map(|worker| worker.join().unwrap())
            .filter(Result::is_ok).count();
        assert_eq!(successes, 1);
        assert_eq!(writes.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    #[test]
    fn una_risposta_vecchia_non_torna_valida_quando_scade_la_memoria_degli_id_gia_risposti() {
        let hub = SessionHub::new();
        for index in 0..=ANSWERED_UI_KEPT {
            let id = format!("q{index}");
            hub.publish("extension_ui_request", serde_json::json!({
                "type": "extension_ui_request", "method": "input", "id": id,
            }).to_string());
            hub.answer_ui_request(&id, || Ok(())).unwrap();
        }
        let error = hub.answer_ui_request("q0", || panic!("stale answer was sent")).unwrap_err();
        assert_eq!(error["code"], "ui_request_closed");
    }

    #[test]
    fn il_traffico_conta_ogni_consegna_riprese_comprese_e_non_la_dettatura() {
        let hub = SessionHub::new();
        hub.publish("ready", "ready".into());
        let (first, _, _) = recorder();
        let (second, _, second_alive) = recorder();
        hub.attach(first, None, Resume::Fresh).unwrap();
        hub.attach(second, None, Resume::Fresh).unwrap();
        hub.publish("message_end", "uno".into());
        hub.publish("dictation_levels", "volume".into());
        second_alive.store(false, std::sync::atomic::Ordering::SeqCst);
        // La consegna rifiutata non conta.
        hub.publish("message_end", "due".into());
        assert_eq!(
            hub.traffic(),
            Traffic { frames: 3, bytes: 11, sent: 5, sent_bytes: 5 + 5 + 3 + 3 + 3 }
        );
    }

    #[test]
    fn il_turno_in_corso_segue_i_confini_del_run() {
        let hub = SessionHub::new();
        assert!(!hub.is_running());
        hub.publish("agent_start", r#"{"type":"agent_start"}"#.into());
        assert!(hub.is_running());
        // Uno yield con lavoro da fare non chiude il turno.
        hub.publish("agent_end", r#"{"type":"agent_end","isTerminal":false}"#.into());
        assert!(hub.is_running());
        hub.publish("agent_end", r#"{"type":"agent_end"}"#.into());
        assert!(!hub.is_running());
        hub.publish("agent_start", r#"{"type":"agent_start"}"#.into());
        hub.publish("studio_exit", r#"{"type":"studio_exit"}"#.into());
        assert!(!hub.is_running(), "il processo uscito non lavora piu'");
    }

}
