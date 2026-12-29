//! Cosa sta facendo una sessione aperta da un'altra macchina, visto dalla
//! macchina che possiede il progetto (R-MI-18).
//!
//! Perche' serve: la finestra del proprietario ricava lo stato della corsia da
//! `sessionRegistry`, cioè dalle sessioni aperte *da lei*. La sessione che
//! arriva dal collegamento vive nel backend, quindi quella finestra la ignorava
//! e mostrava il progetto fermo mentre l'agente lavorava. Il rischio non è
//! solo l'etichetta: la coda automatica vede la Principale libera e avvia un
//! secondo lavoro sopra il primo.
//!
//! Perche' qui e non nel frontend: i frame passano già da `Outbox::deliver`,
//! quindi riconoscere l'inizio e la fine di un turno costa un confronto del
//! tipo per frame. Ricostruire il transcript in locale per saperne lo
//! stato sarebbe un secondo riduttore da tenere allineato, e iscriversi al
//! processo con una sessione locale rischierebbe di avviarne uno nuovo quando
//! l'altro è già finito.
//!
//! Una vista aperta e ferma non occupa la corsia: contano il run, una domanda in
//! attesa, un messaggio appena partito e i secondi dopo la fine di un turno, in
//! cui può arrivare l'invio successivo.
//!
//! Si pubblica solo un riepilogo per progetto e corsia. Nient'altro esce dal
//! backend.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use parking_lot::Mutex;
use serde::Serialize;
use serde_json::Value;

use crate::rpc::hub::{question_change, QuestionChange};

/// Attesa del run dopo un messaggio: come `AWAITING_RUN_TIMEOUT_MS` nel frontend.
const SENT_HOLD_MS: u64 = 30_000;
/// Dopo la fine di un turno l'altra macchina può mandare subito il successivo.
const SETTLED_HOLD_MS: u64 = 5_000;

/// Una corsia con una sessione aperta da un'altra macchina.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LaneActivity {
    pub project_id: String,
    pub lane_id: String,
    /// Un run è vivo: fra `agent_start` e la sua fine.
    pub working: bool,
    /// Una domanda dell'agente aspetta risposta.
    pub question: bool,
    /// Epoch ms fino a cui la corsia resta impegnata anche senza un run vivo.
    pub held_until: Option<u64>,
    pub peer_ids: Vec<String>,
}

/// Riepilogo letto dalla finestra proprietaria.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LinkActivitySnapshot {
    pub revision: u64,
    pub lanes: Vec<LaneActivity>,
}

#[derive(Default)]
struct Entry {
    /// Conta i flussi per macchina senza sommare più osservatori dello stesso peer.
    views: HashMap<String, u32>,
    working: bool,
    questions: HashSet<String>,
    /// Scadenza dell'attesa di un messaggio partito e non ancora diventato run.
    sent_until: Option<u64>,
    /// Scadenza della riserva dopo la fine di un turno.
    settled_until: Option<u64>,
    /// Il processo è finito (`studio_exit`): la voce si toglie.
    ended: bool,
}

#[derive(Default)]
pub(crate) struct Activity {
    /// Chiave: `projectId\0laneId`. Ordine di inserimento stabile per la
    /// pubblicazione, così un aggiornamento non cambia l'ordine nella UI.
    lanes: Mutex<HashMap<String, Entry>>,
    /// Cresce a ogni cambiamento: il frontend scarta i riepiloghi vecchi
    /// arrivati in ritardo, come fa con le generazioni di sessione.
    revision: AtomicU64,
}

impl Activity {
    pub(crate) fn revision(&self) -> u64 {
        self.revision.load(Ordering::SeqCst)
    }

    /// Riepilogo corrente, in ordine stabile di chiave.
    pub(crate) fn snapshot(&self) -> Vec<LaneActivity> {
        let lanes = self.lanes.lock();
        let mut out: Vec<LaneActivity> = lanes
            .iter()
            .filter(|(_, entry)| !entry.ended)
            .map(|(key, entry)| {
                let (project_id, lane_id) = split(key);
                let mut peer_ids: Vec<_> = entry.views.keys().cloned().collect();
                peer_ids.sort_unstable();
                LaneActivity {
                    project_id: project_id.to_owned(),
                    lane_id: lane_id.to_owned(),
                    working: entry.working,
                    question: !entry.questions.is_empty(),
                    held_until: entry.sent_until.max(entry.settled_until),
                    peer_ids,
                }
            })
            .collect();
        out.sort_by(|a, b| (a.project_id.as_str(), a.lane_id.as_str()).cmp(&(b.project_id.as_str(), b.lane_id.as_str())));
        out
    }

    /// Una superficie remota ha aperto (o ripreso) una sessione.
    pub(crate) fn attach(&self, project: &str, lane: &str, peer_id: &str) {
        let key = key(project, lane);
        let mut lanes = self.lanes.lock();
        let entry = lanes.entry(key).or_default();
        if let Some(views) = entry.views.get_mut(peer_id) {
            *views = views.saturating_add(1);
        } else {
            entry.views.insert(peer_id.to_owned(), 1);
        }
        entry.ended = false;
        self.revision.fetch_add(1, Ordering::SeqCst);
    }

    /// La superficie si è staccata. Quando l'ultima se ne va, la voce sparisce:
    /// nessuno sta più lavorando su quella corsia da fuori.
    pub(crate) fn detach(&self, project: &str, lane: &str, peer_id: &str) {
        let key = key(project, lane);
        let mut lanes = self.lanes.lock();
        let Some(entry) = lanes.get_mut(&key) else { return };
        let Some(views) = entry.views.get_mut(peer_id) else { return };
        *views -= 1;
        if *views == 0 { entry.views.remove(peer_id); }
        let gone = entry.views.is_empty() || entry.ended;
        if gone {
            lanes.remove(&key);
        }
        self.revision.fetch_add(1, Ordering::SeqCst);
    }

    /// Stacca tutte le superfici di una macchina, qualunque corsia guardino.
    ///
    /// Serve alla chiusura della connessione: le guardie delle singole
    /// superfici si rilasciano quando il loro flusso finisce, ma se un flusso
    /// resta appeso per una ragione che non conosciamo la corsia rimarrebbe
    /// «occupata da fuori» e la coda della macchina proprietaria non
    /// partirebbe piu'. Con questo la connessione chiusa non lascia residui.
    pub(crate) fn detach_peer(&self, peer_id: &str) {
        let mut lanes = self.lanes.lock();
        let mut touched = false;
        lanes.retain(|_, entry| {
            if entry.views.remove(peer_id).is_some() { touched = true; }
            !(entry.views.is_empty() || entry.ended)
        });
        if touched { self.revision.fetch_add(1, Ordering::SeqCst); }
    }

    /// Allinea la voce allo stato vero del processo appena agganciato: chi
    /// arriva a metà turno non rivede `agent_start`, e la corsia sembrerebbe
    /// ferma mentre l'agente lavora.
    pub(crate) fn seed(&self, project: &str, lane: &str, working: bool, questions: Vec<String>) {
        let mut lanes = self.lanes.lock();
        let Some(entry) = lanes.get_mut(&key(project, lane)) else { return };
        entry.working = working;
        entry.questions = questions.into_iter().collect();
        self.revision.fetch_add(1, Ordering::SeqCst);
    }

    /// L'altra macchina ha mandato un messaggio: il run sta per partire.
    pub(crate) fn sent(&self, project: &str, lane: &str, now: u64) -> bool {
        let mut lanes = self.lanes.lock();
        let Some(entry) = lanes.get_mut(&key(project, lane)) else { return false };
        entry.sent_until = Some(now + SENT_HOLD_MS);
        self.revision.fetch_add(1, Ordering::SeqCst);
        true
    }

    /// L'invio è stato rifiutato: nessun run da aspettare.
    pub(crate) fn unsent(&self, project: &str, lane: &str) {
        let mut lanes = self.lanes.lock();
        let Some(entry) = lanes.get_mut(&key(project, lane)) else { return };
        if entry.sent_until.take().is_some() { self.revision.fetch_add(1, Ordering::SeqCst); }
    }

    /// Osserva un frame già riconosciuto da `watched`. Dice se il riepilogo è
    /// cambiato e va pubblicato.
    pub(crate) fn observe(&self, project: &str, lane: &str, kind: &str, frame: &str, now: u64) -> FrameEffect {
        let mut lanes = self.lanes.lock();
        let Some(entry) = lanes.get_mut(&key(project, lane)) else { return FrameEffect::Unchanged };
        let effect = match kind {
            "agent_start" => {
                let changed = !entry.working || entry.sent_until.is_some();
                entry.working = true;
                entry.sent_until = None;
                if changed { FrameEffect::Working } else { FrameEffect::Unchanged }
            }
            "agent_end" if entry.working && is_terminal_end(frame) => {
                // `sent_until` resta: il messaggio può essere partito mentre
                // questo turno finiva, e il suo run deve ancora cominciare.
                entry.working = false;
                entry.settled_until = Some(now + SETTLED_HOLD_MS);
                FrameEffect::Idle
            }
            // Turno chiuso o messaggio concluso senza run (comando locale).
            "session_settled" | "prompt_result"
                if entry.sent_until.is_some() || (kind == "session_settled" && entry.working) =>
            {
                if kind == "session_settled" { entry.working = false; }
                entry.sent_until = None;
                entry.settled_until = Some(now + SETTLED_HOLD_MS);
                FrameEffect::Idle
            }
            "studio_exit" => {
                entry.ended = true;
                entry.working = false;
                FrameEffect::Ended
            }
            // «Nuova chat» da un'altra finestra: il processo di prima non
            // manderà la fine del suo turno né chiuderà le sue domande.
            "studio_rebind" => {
                entry.working = false;
                entry.questions.clear();
                entry.sent_until = None;
                entry.settled_until = None;
                FrameEffect::Idle
            }
            "studio_session_changed" if !entry.questions.is_empty() => {
                entry.questions.clear();
                FrameEffect::Question
            }
            "extension_ui_request" => {
                let changed = match question_change(frame) {
                    Some(QuestionChange::Asked(id)) => entry.questions.insert(id),
                    // Dopo la risposta l'agente riprende: come a fine turno, un attimo di riserva.
                    Some(QuestionChange::Closed(id)) if entry.questions.remove(&id) => {
                        entry.settled_until = Some(now + SETTLED_HOLD_MS);
                        true
                    }
                    _ => false,
                };
                if changed { FrameEffect::Question } else { FrameEffect::Unchanged }
            }
            _ => FrameEffect::Unchanged,
        };
        if effect != FrameEffect::Unchanged { self.revision.fetch_add(1, Ordering::SeqCst); }
        effect
    }
}

/// I soli frame che `observe` deve leggere. Il tipo arriva dal distributore:
/// i frame scritti da Studio hanno le chiavi in ordine alfabetico e un
/// confronto sull'inizio del JSON non li riconosceva.
pub(crate) fn watched(kind: &str) -> Option<&'static str> {
    [
        "agent_start", "agent_end", "session_settled", "prompt_result", "studio_exit",
        "studio_rebind", "studio_session_changed", "extension_ui_request",
    ].into_iter().find(|watched| *watched == kind)
}

/// Sessione a cui un `rpc_send` consegna un messaggio che farà partire un run.
pub(crate) fn prompt_target(args: &Value) -> Option<u64> {
    let line = serde_json::from_str::<Value>(args.get("line")?.as_str()?).ok()?;
    matches!(line.get("type")?.as_str()?, "prompt" | "steer" | "follow_up" | "retry")
        .then(|| args.get("rpcId")?.as_u64()).flatten()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FrameEffect {
    Unchanged,
    Working,
    Idle,
    Question,
    Ended,
}

/// `agent_end` è terminale quando lo dice (`isTerminal`) o quando non porta
/// l'indicazione della pausa: uno yield con lavoro in background non chiude il
/// run, e senza questo una corsia con un subagente asincrono sembrerebbe ferma.
fn is_terminal_end(frame: &str) -> bool {
    let Ok(value) = serde_json::from_str::<Value>(frame) else { return true };
    value.get("isTerminal").and_then(Value::as_bool).unwrap_or(true)
}

fn key(project: &str, lane: &str) -> String {
    // `\0` non può comparire in un id di progetto o di corsia.
    format!("{project}\0{lane}")
}

fn split(key: &str) -> (&str, &str) {
    key.split_once('\0').unwrap_or((key, "main"))
}

pub(crate) type SharedActivity = Arc<Activity>;

#[cfg(test)]
mod tests {
    use super::*;

    /// Come `Outbox`: il tipo del frame decide se va osservato.
    fn observe_at(activity: &Activity, lane: &str, frame: &str, now: u64) -> FrameEffect {
        let kind = serde_json::from_str::<Value>(frame).ok()
            .and_then(|value| value.get("type")?.as_str().map(str::to_owned)).unwrap_or_default();
        watched(&kind).map_or(FrameEffect::Unchanged, |kind| activity.observe("p", lane, kind, frame, now))
    }
    fn observe(activity: &Activity, lane: &str, frame: &str) -> FrameEffect {
        observe_at(activity, lane, frame, 0)
    }

    #[test]
    fn una_corsia_resta_nel_riepilogo_finche_una_superficie_la_guarda() {
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        activity.attach("p", "main", "mac");
        assert_eq!(activity.snapshot(), vec![LaneActivity { project_id: "p".into(), lane_id: "main".into(), working: false, question: false, held_until: None, peer_ids: vec!["mac".into()] }]);
        activity.detach("p", "main", "mac");
        assert_eq!(activity.snapshot().len(), 1, "la seconda superficie tiene viva la corsia");
        activity.detach("p", "main", "mac");
        assert!(activity.snapshot().is_empty());
    }

    #[test]
    fn il_run_si_apre_su_agent_start_e_si_chiude_solo_col_terminale() {
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        assert_eq!(observe(&activity, "main", r#"{"type":"agent_start"}"#), FrameEffect::Working);
        assert!(activity.snapshot()[0].working);
        assert_eq!(
            observe(&activity, "main", r#"{"type":"agent_end","isTerminal":false}"#),
            FrameEffect::Unchanged,
            "uno yield con lavoro in background non chiude il run"
        );
        assert!(activity.snapshot()[0].working);
        assert_eq!(observe(&activity, "main", r#"{"type":"agent_end","isTerminal":true}"#), FrameEffect::Idle);
        assert!(!activity.snapshot()[0].working);
    }

    #[test]
    fn session_settled_e_uno_yield_senza_indicazione_chiudono_il_run() {
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        observe(&activity, "main", r#"{"type":"agent_start"}"#);
        assert_eq!(observe(&activity, "main", r#"{"type":"session_settled"}"#), FrameEffect::Idle);

        observe(&activity, "main", r#"{"type":"agent_start"}"#);
        assert_eq!(observe(&activity, "main", r#"{"type":"agent_end"}"#), FrameEffect::Idle);
    }

    #[test]
    fn i_delta_e_i_frame_ignoti_non_cambiano_nulla() {
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        for frame in [
            r#"{"type":"studio_delta","kind":"text","contentIndex":0,"delta":"x"}"#,
            r#"{"type":"message_update"}"#,
            "non json",
        ] {
            assert_eq!(observe(&activity, "main", frame), FrameEffect::Unchanged);
        }
        assert!(!activity.snapshot()[0].working);
    }

    #[test]
    fn un_processo_uscito_libera_subito_la_corsia() {
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        observe(&activity, "main", r#"{"type":"agent_start"}"#);
        assert_eq!(observe(&activity, "main", r#"{"type":"studio_exit","code":0}"#), FrameEffect::Ended);
        assert!(activity.snapshot().is_empty(), "una voce terminata non resta appesa");
    }

    #[test]
    fn la_chiusura_di_una_connessione_stacca_tutte_le_sue_corsie() {
        // D8/R-MI-18: un peer che sparisce senza chiudere i flussi lasciava le
        // corsie «occupate da fuori». `detach_peer` e' la rete di sicurezza
        // della chiusura della connessione, e non tocca le altre macchine.
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        activity.attach("p", "wt-1", "mac");
        activity.attach("p", "main", "pc");
        assert_eq!(activity.snapshot().len(), 2);
        activity.detach_peer("mac");
        let lanes = activity.snapshot();
        assert_eq!(lanes.len(), 1, "la corsia guardata solo dal Mac sparisce");
        assert_eq!(lanes[0].lane_id, "main");
        assert_eq!(lanes[0].peer_ids, vec!["pc".to_string()], "il PC resta");
    }

    #[test]
    fn detach_peer_non_tocca_una_macchina_che_non_guarda_nulla() {
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        let revision = activity.revision();
        activity.detach_peer("pc");
        assert_eq!(activity.revision(), revision, "nessun cambiamento, nessuna revisione nuova");
        assert_eq!(activity.snapshot().len(), 1);
    }

    #[test]
    fn una_corsia_remota_non_confonde_le_altre() {
        let activity = Activity::default();
        activity.attach("p", "main", "mac");
        activity.attach("p", "wt-1", "mac");
        observe(&activity, "wt-1", r#"{"type":"agent_start"}"#);
        let lanes = activity.snapshot();
        assert_eq!(lanes.len(), 2);
        assert!(!lanes[0].working, "la Principale non lavora");
        assert!(lanes[1].working, "la corsia wt-1 sì");
    }

    #[test]
    fn una_vista_ferma_non_impegna_la_corsia_nemmeno_riaprendola() {
        let activity = Activity::default();
        for _ in 0..3 {
            activity.attach("p", "main", "pc");
            let lane = activity.snapshot().remove(0);
            assert!(!lane.working && !lane.question && lane.held_until.is_none());
            activity.detach("p", "main", "pc");
        }
    }

    #[test]
    fn un_messaggio_partito_e_la_fine_del_turno_tengono_la_corsia() {
        let activity = Activity::default();
        activity.attach("p", "main", "pc");
        assert!(activity.sent("p", "main", 1_000));
        assert_eq!(activity.snapshot()[0].held_until, Some(1_000 + SENT_HOLD_MS));
        observe_at(&activity, "main", r#"{"type":"agent_start"}"#, 1_500);
        assert!(activity.snapshot()[0].working);
        assert_eq!(activity.snapshot()[0].held_until, None);
        // Il messaggio successivo parte mentre il turno sta finendo.
        activity.sent("p", "main", 1_900);
        observe_at(&activity, "main", r#"{"type":"agent_end"}"#, 2_000);
        assert!(!activity.snapshot()[0].working);
        assert_eq!(activity.snapshot()[0].held_until, Some(1_900 + SENT_HOLD_MS));
        // Concluso senza un altro run: resta solo la riserva breve.
        observe_at(&activity, "main", r#"{"type":"session_settled"}"#, 3_000);
        assert_eq!(activity.snapshot()[0].held_until, Some(3_000 + SETTLED_HOLD_MS));
    }

    #[test]
    fn un_invio_rifiutato_non_tiene_la_corsia() {
        let activity = Activity::default();
        assert!(!activity.sent("p", "main", 1_000), "senza una vista non c'e' nulla da segnare");
        activity.attach("p", "main", "pc");
        activity.sent("p", "main", 1_000);
        activity.unsent("p", "main");
        assert_eq!(activity.snapshot()[0].held_until, None);
    }

    #[test]
    fn una_domanda_impegna_la_corsia_fino_alla_risposta() {
        let activity = Activity::default();
        activity.attach("p", "main", "pc");
        assert_eq!(observe(&activity, "main", r#"{"type":"extension_ui_request","id":"s","method":"setStatus","statusKey":"x"}"#), FrameEffect::Unchanged);
        assert_eq!(observe(&activity, "main", r#"{"type":"extension_ui_request","id":"q1","method":"input"}"#), FrameEffect::Question);
        assert!(activity.snapshot()[0].question);
        // La chiusura la scrive Studio, con le chiavi in ordine alfabetico.
        let closed = serde_json::json!({ "type": "extension_ui_request", "id": "x", "method": "cancel", "targetId": "q1" }).to_string();
        assert_eq!(observe(&activity, "main", &closed), FrameEffect::Question);
        assert!(!activity.snapshot()[0].question);
    }

    #[test]
    fn chi_si_aggancia_a_meta_turno_trova_la_corsia_impegnata() {
        let activity = Activity::default();
        activity.attach("p", "main", "pc");
        activity.seed("p", "main", true, vec!["q1".into()]);
        assert!(activity.snapshot()[0].working && activity.snapshot()[0].question);
        // «Nuova chat»: del processo di prima non resta nulla.
        let rebind = serde_json::json!({ "type": "studio_rebind", "rpcId": 2 }).to_string();
        observe(&activity, "main", &rebind);
        let lane = activity.snapshot().remove(0);
        assert!(!lane.working && !lane.question && lane.held_until.is_none());
    }

    #[test]
    fn l_uscita_scritta_da_studio_libera_la_corsia() {
        let activity = Activity::default();
        activity.attach("p", "main", "pc");
        observe(&activity, "main", r#"{"type":"agent_start"}"#);
        let exit = serde_json::json!({ "type": "studio_exit", "rpcId": 1, "code": null, "stderr": [] }).to_string();
        assert_eq!(observe(&activity, "main", &exit), FrameEffect::Ended);
        assert!(activity.snapshot().is_empty());
    }

    #[test]
    fn solo_i_messaggi_annunciano_un_run() {
        let args = |line: &str| serde_json::json!({ "rpcId": 7, "line": line });
        assert_eq!(prompt_target(&args(r#"{"type":"prompt","message":"x"}"#)), Some(7));
        assert_eq!(prompt_target(&args(r#"{"type":"get_state"}"#)), None);
        assert_eq!(prompt_target(&args("rotto")), None);
    }
}
