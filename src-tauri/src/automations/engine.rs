use crate::automations::calendar;
use crate::automations::events::Observer;
use crate::automations::model::*;
use crate::automations::quota;
use crate::automations::runner::{self, CommandOutcome, CommandRequest};
use crate::automations::secrets;
use crate::automations::storage::{chrono_now_ms, uuid_v4, Storage};

use parking_lot::{Condvar, Mutex, RwLock};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Risveglio del thread di tick su cambio o scadenza (PERF-020): sostituisce
/// il risveglio fisso ogni secondo che interrogava SQLite anche a riposo.
pub(crate) struct WakeSignal {
    generation: Mutex<u64>,
    condvar: Condvar,
}

impl WakeSignal {
    fn new() -> Self {
        Self {
            generation: Mutex::new(0),
            condvar: Condvar::new(),
        }
    }

    pub(crate) fn notify(&self) {
        let mut generation = self.generation.lock();
        *generation = generation.wrapping_add(1);
        self.condvar.notify_all();
    }

    fn generation(&self) -> u64 {
        *self.generation.lock()
    }

    fn wait_for_change(&self, observed: u64, timeout: Duration) {
        if timeout.is_zero() {
            return;
        }
        let mut generation = self.generation.lock();
        if *generation != observed {
            return;
        }
        self.condvar.wait_for(&mut generation, timeout);
    }
}

/// Cap delle automazioni AI concorrenti. Non dipende dalle corsie aperte:
/// il vecchio `maxAgentCount` era il soft-cap delle corsie, rimosso (RAM-002).
const AUTOMATION_GLOBAL_AI_CAP: usize = 2;

pub struct Engine {
    app: AppHandle,
    storage: Arc<Storage>,
    context: Arc<RwLock<AutomationContext>>,
    context_ready: Arc<AtomicBool>,
    observer: Arc<Mutex<Option<Observer>>>,
    running_commands: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    running_ai_executions: Arc<Mutex<std::collections::HashSet<String>>>,
    needs_input_executions: Arc<Mutex<std::collections::HashSet<String>>>,
    project_locks: Arc<Mutex<HashMap<String, String>>>,
    pending_ai_requests: Arc<Mutex<HashMap<String, AutomationAiRequest>>>,
    pending_project_requests: Arc<Mutex<HashMap<String, AutomationProjectRequest>>>,
    notification_history: Arc<Mutex<HashMap<(String, String), i64>>>,
    last_trigger_check_ms: Arc<Mutex<HashMap<String, i64>>>,
    last_retention_check_ms: Arc<Mutex<i64>>,
    active_titles: Arc<Mutex<std::collections::HashSet<String>>>,
    current_host_epoch: Arc<Mutex<Option<String>>>,
    monitoring_since: i64,
    stop_flag: Arc<AtomicBool>,
    wake: Arc<WakeSignal>,
    /// Prima scadenza utile osservata dall'ultimo tick; `i64::MAX` = nessuna.
    next_wake_ms: Arc<AtomicI64>,
    /// Almeno una definizione abilitata: limita l'attesa per non perdere
    /// scadenze dopo sospensione o salto dell'orologio (PERF-020).
    has_enabled_definitions: AtomicBool,
}

impl Engine {
    pub fn new(
        app: AppHandle,
        db_path: PathBuf,
        outputs_dir: PathBuf,
    ) -> Result<Arc<Self>, String> {
        let storage = Arc::new(Storage::open(&db_path, &outputs_dir)?);
        // All'avvio il WAL di una sessione precedente viene ricondotto nel file
        // principale: senza, restava li' a crescere fra un avvio e l'altro (S9-08).
        if let Err(e) = storage.wal_checkpoint_truncate() {
            println!("[automations] Checkpoint WAL all'avvio non riuscito: {}", e);
        }

        // Crash recovery: riconcilia occorrenze rimaste aperte (AUT-046, AUT-106)
        let suspended = storage.reconcile_crash()?;
        if !suspended.is_empty() {
            println!(
                "[automations] Crash recovery: sospese {} automazioni con esito non verificato",
                suspended.len()
            );
        }

        let now = chrono_now_ms();
        let initial_reqs = storage.get_project_requests()?;
        let mut req_map = HashMap::new();
        for r in initial_reqs {
            req_map.insert(r.request_id.clone(), r);
        }

        let engine = Arc::new(Self {
            app,
            storage,
            context: Arc::new(RwLock::new(AutomationContext::default())),
            context_ready: Arc::new(AtomicBool::new(false)),
            observer: Arc::new(Mutex::new(Some(Observer::new()))),
            running_commands: Arc::new(Mutex::new(HashMap::new())),
            running_ai_executions: Arc::new(Mutex::new(std::collections::HashSet::new())),
            needs_input_executions: Arc::new(Mutex::new(std::collections::HashSet::new())),
            project_locks: Arc::new(Mutex::new(HashMap::new())),
            pending_ai_requests: Arc::new(Mutex::new(HashMap::new())),
            pending_project_requests: Arc::new(Mutex::new(req_map)),
            notification_history: Arc::new(Mutex::new(HashMap::new())),
            last_trigger_check_ms: Arc::new(Mutex::new(HashMap::new())),
            last_retention_check_ms: Arc::new(Mutex::new(0)),
            active_titles: Arc::new(Mutex::new(std::collections::HashSet::new())),
            current_host_epoch: Arc::new(Mutex::new(None)),
            monitoring_since: now,
            stop_flag: Arc::new(AtomicBool::new(false)),
            wake: Arc::new(WakeSignal::new()),
            next_wake_ms: Arc::new(AtomicI64::new(i64::MAX)),
            has_enabled_definitions: AtomicBool::new(false),
        });

        {
            let wake = Arc::clone(&engine.wake);
            if let Some(observer) = engine.observer.lock().as_mut() {
                observer.set_waker(Arc::new(move || wake.notify()));
            }
        }
        engine.start_tick_loop();
        // Prima valutazione di quota a cache fredda: la rilettura di
        // `omp usage` parte alla prima composer pronta (PF-A3), cosi' non
        // compete con l'apertura della sessione e il primo tick non aspetta
        // comunque un processo esterno (S9-04).
        quota::request_usage_refresh_when_ready();
        Ok(engine)
    }

    pub fn shutdown(&self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        self.wake.notify();

        // 1. Segnala ai comandi in corso
        let runners = self.running_commands.lock().clone();
        for (_, cancel) in runners {
            cancel.store(true, Ordering::SeqCst);
        }

        // 2. Chiudi selettivamente l'albero processi di tutte le sessioni AI
        let ai_pending = self.pending_ai_requests.lock().clone();
        for (exec_id, _) in ai_pending {
            crate::rpc::close_automation_execution(&self.app, &exec_id);
        }

        self.running_commands.lock().clear();
        self.running_ai_executions.lock().clear();
        self.needs_input_executions.lock().clear();
        self.pending_ai_requests.lock().clear();
        self.project_locks.lock().clear();
    }

    pub fn app(&self) -> &AppHandle {
        &self.app
    }

    pub fn active_count(&self) -> usize {
        let cmd_count = self.running_commands.lock().len();
        let ai_running = self.running_ai_executions.lock().len();
        let ai_needs_input = self.needs_input_executions.lock().len();
        let title_count = self.active_titles.lock().len();
        cmd_count + ai_running + ai_needs_input + title_count
    }

    pub fn claim_title_slot(&self, id: &str) -> bool {
        let ctx = self.context.read().clone();

        // Precedenza automazioni personali: i titoli attendono solo se ci sono occorrenze AI ammissibili ORA
        let automation_waiting = self
            .storage
            .get_occurrences(20)
            .map(|occs| {
                occs.iter()
                    .any(|o| o.state == "waiting" && self.is_occurrence_admissible_now(o, &ctx))
            })
            .unwrap_or(false);

        let active_ai = self.running_ai_executions.lock().len();
        let mut titles = self.active_titles.lock();
        if !title_slot_admissible(active_ai, titles.len(), automation_waiting) {
            return false;
        }

        titles.insert(id.to_string());
        drop(titles);

        self.emit_changed();
        true
    }

    fn is_occurrence_admissible_now(
        &self,
        occ: &AutomationOccurrence,
        ctx: &AutomationContext,
    ) -> bool {
        if let AutomationAction::Prompt(pa) = &occ.definition.action {
            if !quota::evaluate(&pa.model, &occ.definition.policy.quota).allowed {
                return false;
            }
            // Verifica branch se vincolato: un ramo illeggibile non e' un
            // permesso, quindi il vincolo fallisce chiuso (AUT-022, AUT-032).
            if !occ.definition.branches.is_empty() {
                let obs_guard = self.observer.lock();
                for t in &occ.targets {
                    let current = obs_guard
                        .as_ref()
                        .and_then(|obs| obs.current_branch_now(&t.path));
                    if !branch_constraint_matches(&occ.definition.branches, current.as_deref()) {
                        return false;
                    }
                }
            }
            // Verifica disponibilità lock sui target, con le stesse chiavi
            // dell'acquisizione: il percorso canonico puo' differire da quello
            // del target e controllarne una sola lasciava passare un progetto
            // gia' occupato (S9-02).
            let keys = self.project_lock_keys(&occ.targets);
            let locks = self.project_locks.lock();
            for key in &keys {
                if locks.contains_key(key)
                    || ctx
                        .busy_paths
                        .iter()
                        .any(|bp| normalize_project_path(bp) == *key)
                {
                    return false;
                }
            }
            true
        } else {
            false
        }
    }

    pub fn release_title_slot(&self, id: &str) {
        let removed = self.active_titles.lock().remove(id);
        if removed {
            self.emit_changed();
        }
    }

    pub fn interactive_active_count(&self) -> usize {
        self.context.read().interactive_agent_count
    }

    pub fn update_context(&self, ctx: AutomationContext) -> Result<(), String> {
        // Salva i progetti registrati propagando l'errore SQLite
        self.storage.save_registered_projects(&ctx.projects)?;

        {
            let mut w = self.context.write();
            *w = ctx;
        }

        self.context_ready.store(true, Ordering::SeqCst);
        self.update_observer_targets();
        self.emit_changed();
        Ok(())
    }

    pub fn refresh_observer_targets(&self) {
        self.update_observer_targets();
    }

    pub fn notify_changed(&self) {
        self.emit_changed();
    }

    pub fn wake(&self) {
        self.wake.notify();
    }

    fn update_observer_targets(&self) {
        let definitions = self.storage.get_definitions().unwrap_or_default();
        self.has_enabled_definitions.store(
            definitions.iter().any(|def| def.state == "enabled"),
            Ordering::SeqCst,
        );
        let registered = self.storage.get_registered_projects().unwrap_or_default();
        let suppressed: Vec<String> = self.project_locks.lock().keys().cloned().collect();

        let mut obs_guard = self.observer.lock();
        if let Some(obs) = obs_guard.as_mut() {
            obs.update(&registered, &definitions, &suppressed);
        }
    }

    fn schedule_wake(&self, at_ms: i64) {
        if at_ms <= 0 {
            return;
        }
        let mut current = self.next_wake_ms.load(Ordering::SeqCst);
        while at_ms < current {
            match self.next_wake_ms.compare_exchange(
                current,
                at_ms,
                Ordering::SeqCst,
                Ordering::SeqCst,
            ) {
                Ok(_) => break,
                Err(actual) => current = actual,
            }
        }
    }

    fn next_wait(&self, now_ms: i64) -> Duration {
        let next = self.next_wake_ms.load(Ordering::SeqCst);
        let computed = if next == i64::MAX {
            Duration::from_secs(3600)
        } else {
            let delta = next.saturating_sub(now_ms);
            if delta <= 0 {
                Duration::from_millis(1)
            } else {
                Duration::from_millis(delta as u64)
            }
        };
        cap_wait(computed, self.has_enabled_definitions.load(Ordering::SeqCst))
    }

    fn start_tick_loop(self: &Arc<Self>) {
        let engine = Arc::clone(self);
        std::thread::spawn(move || {
            let mut last_finished: Option<Instant> = None;
            while !engine.stop_flag.load(Ordering::SeqCst) {
                // Mai piu' di un tick al secondo anche con molti eventi file.
                let spacing = remaining_tick_delay(last_finished, Instant::now());
                if !spacing.is_zero() {
                    std::thread::sleep(spacing);
                    if engine.stop_flag.load(Ordering::SeqCst) {
                        break;
                    }
                }
                let observed = engine.wake.generation();
                let now = chrono_now_ms();
                engine.tick(now);
                last_finished = Some(Instant::now());
                if engine.stop_flag.load(Ordering::SeqCst) {
                    break;
                }
                let wait = engine.next_wait(chrono_now_ms());
                engine.wake.wait_for_change(observed, wait);
            }
        });
    }

    pub fn tick(&self, now_ms: i64) {
        // NON avviare tick/calendario/eventi prima che il primo context sia pronto dall'host
        if !self.context_ready.load(Ordering::SeqCst) {
            return;
        }
        self.next_wake_ms.store(i64::MAX, Ordering::SeqCst);
        let last_retention = *self.last_retention_check_ms.lock();
        if now_ms - last_retention > 3_600_000 {
            *self.last_retention_check_ms.lock() = now_ms;
            let settings = self.storage.get_settings();
            self.storage
                .cleanup_retention(settings.retention_days, settings.output_total_bytes);
            // Una volta all'ora il WAL torna nel file principale: senza
            // checkpoint il `-wal` cresceva senza limite (S9-08).
            if let Err(e) = self.storage.wal_checkpoint_truncate() {
                crate::studio_log::log(crate::studio_log::Level::Warn, "automations", e);
            }
        }
        let retained_at = *self.last_retention_check_ms.lock();
        self.schedule_wake(retained_at.saturating_add(3_600_001));

        // 2. Poll eventi dall'Observer (Git, file, agente, studio)
        self.poll_observer_events(now_ms);
        let observer_next = {
            let obs_guard = self.observer.lock();
            obs_guard
                .as_ref()
                .and_then(|obs| obs.next_wake_ms(now_ms))
        };
        if let Some(due) = observer_next {
            self.schedule_wake(due);
        }

        // 3. Valutazione trigger a calendario / intervalli
        self.evaluate_calendar_triggers(now_ms);

        // 4. Controllo scadenze waiting e human input
        self.evaluate_deadlines_and_timeouts(now_ms);

        // 5. Ammissione ed esecuzione lavori in waiting
        self.dispatch_waiting_executions(now_ms);

        // 6. AUT-078: avviso in-run se la riserva quota viene attraversata senza stop (dedup 5min)
        if let Ok(occurrences) = self.storage.get_occurrences(20) {
            for occ in occurrences {
                if occ.state == "running" {
                    if let AutomationAction::Prompt(pa) = &occ.definition.action {
                        let q_eval = quota::evaluate(&pa.model, &occ.definition.policy.quota);
                        // `unknown` = dati di consumo assenti, non riserva
                        // attraversata: avvisare qui era un falso positivo ogni
                        // volta che la cache scadeva (AUT-078).
                        if quota::crossed_reserve(&q_eval) {
                            self.send_notification(
                                &occ.automation_id,
                                &occ.name,
                                crate::tr!(
                                    "Riserva quota attraversata (AUT-078)",
                                    "Quota reserve crossed (AUT-078)"
                                ),
                                &crate::tr!(
                                    format!("Durante l'esecuzione, la riserva per il modello '{}' è scesa sotto la soglia richiesta.", pa.model),
                                    format!("During the run, the reserve for model '{}' dropped below the required threshold.", pa.model)
                                ),
                                "quota_crossed_inrun",
                            );
                        }
                        // Anche senza attraversamento ora, rivaluta al
                        // prossimo rinnovo/retry (PERF-020).
                        self.schedule_wake(quota::next_recheck_at(
                            &pa.model,
                            &q_eval,
                            now_ms,
                        ));
                    }
                }
            }
        }
    }

    fn poll_observer_events(&self, now_ms: i64) {
        let events = {
            let mut obs_guard = self.observer.lock();
            if let Some(obs) = obs_guard.as_mut() {
                obs.poll(now_ms)
            } else {
                Vec::new()
            }
        };

        if events.is_empty() {
            return;
        }

        let definitions = match self.storage.get_definitions() {
            Ok(d) => d,
            Err(e) => {
                eprintln!("[automations] Errore lettura definizioni SQLite: {}", e);
                return;
            }
        };
        for obs_ev in events {
            if let Some(target_def_id) = &obs_ev.automation_id {
                if let Some(def) = definitions.iter().find(|d| &d.id == target_def_id) {
                    if def.state == "enabled" {
                        let _ = self.enqueue_occurrence(def, obs_ev.event, now_ms);
                    }
                }
            } else {
                for def in definitions_for_event(&definitions, &obs_ev.event) {
                    let _ = self.enqueue_occurrence(def, obs_ev.event.clone(), now_ms);
                }
            }
        }
    }
}

/// Definizioni attive che un evento deve accodare. Unico filtro per observer ed
/// eventi dal frontend: senza, un `agentFinished` qualsiasi accodava anche le
/// automazioni a calendario o di altri progetti.
pub fn definitions_for_event<'a>(
    definitions: &'a [AutomationDefinition],
    event: &'a AutomationEvent,
) -> impl Iterator<Item = &'a AutomationDefinition> + 'a {
    definitions
        .iter()
        .filter(move |def| def.state == "enabled" && event_matches_definition(event, def))
}

fn event_matches_definition(event: &AutomationEvent, def: &AutomationDefinition) -> bool {
    for trigger in &def.triggers {
        if trigger.kind != event.kind {
            continue;
        }

        // Match percorsi per eventi file e git:
        // Non imporre event.project_path == action target su trigger file autorizzati (possono osservare cartelle esterne)
        if trigger.kind != "file" {
            if let Some(p_path) = &event.project_path {
                let targets = &def.targets;
                let matches_target = targets.project_paths.is_empty()
                    || targets
                        .project_paths
                        .iter()
                        .any(|tp| normalize_project_path(tp) == normalize_project_path(p_path));
                if !matches_target {
                    continue;
                }
            }
        }

        // Match branch per eventi git
        if let Some(ev_branch) = &event.branch {
            if !trigger.branches.is_empty() && !trigger.branches.iter().any(|b| b == ev_branch) {
                continue;
            }
        }

        return true;
    }
    false
}

impl Engine {
    fn evaluate_calendar_triggers(&self, now_ms: i64) {
        let definitions = match self.storage.get_definitions() {
            Ok(d) => d,
            Err(e) => {
                eprintln!("[automations] Errore lettura definizioni SQLite: {}", e);
                return;
            }
        };
        let mut last_checks = self.last_trigger_check_ms.lock();

        for def in &definitions {
            if def.state != "enabled" {
                continue;
            }

            let last_check = last_checks.get(&def.id).copied().unwrap_or(def.created_at);

            for trigger in &def.triggers {
                if trigger.kind == "manual"
                    || trigger.kind == "gitCommit"
                    || trigger.kind == "gitBranch"
                    || trigger.kind == "gitDirty"
                    || trigger.kind == "gitClean"
                    || trigger.kind == "file"
                    || trigger.kind == "agentFinished"
                    || trigger.kind == "agentQuota"
                    || trigger.kind == "agentError"
                    || trigger.kind == "studioStarted"
                    || trigger.kind == "projectOpened"
                {
                    continue;
                }

                // Trova ultima occorrenza terminata per afterFinish (AUT-037)
                let last_finished = if trigger.kind == "afterFinish" {
                    self.storage
                        .get_occurrences(10)
                        .ok()
                        .and_then(|occs| {
                            occs.into_iter()
                                .find(|o| o.automation_id == def.id && o.state == "completed")
                        })
                        .and_then(|o| o.executions.into_iter().next())
                        .and_then(|e| e.finished_at)
                } else {
                    None
                };

                let occs = calendar::next_occurrences(
                    trigger,
                    &def.policy.timezone,
                    last_check,
                    1,
                    def.created_at,
                    last_finished,
                );

                if let Ok(nexts) = occs {
                    if let Some(&sched_at) = nexts.first() {
                        if sched_at <= now_ms {
                            // Controllo scadenza persa (AUT-009, AUT-040)
                            let wait_limit_ms = (def.policy.max_wait_minutes as i64) * 60_000;
                            if now_ms - sched_at > wait_limit_ms {
                                match def.policy.missed.as_str() {
                                    "notify" => {
                                        self.send_notification(
                                            &def.id,
                                            &def.name,
                                            crate::tr!("Scadenza persa", "Missed deadline"),
                                            &crate::tr!(
                                                format!(
                                                    "L'automazione '{}' ha saltato la scadenza prevista per superamento del tempo massimo.",
                                                    def.name
                                                ),
                                                format!(
                                                    "Automation '{}' skipped its scheduled deadline because the maximum wait time was exceeded.",
                                                    def.name
                                                )
                                            ),
                                            "missed",
                                        );
                                    }
                                    "recover" => {
                                        let recovery_limit =
                                            (def.policy.recovery_minutes as i64) * 60_000;
                                        if now_ms - sched_at <= recovery_limit {
                                            let ev = AutomationEvent {
                                                kind: trigger.kind.clone(),
                                                at: sched_at,
                                                project_path: None,
                                                paths: Vec::new(),
                                                branch: None,
                                                commit: None,
                                                origin: Some("automation".to_string()),
                                                detail: Some(
                                                    crate::tr!(
                                                        "Recupero scadenza persa",
                                                        "Missed deadline recovery"
                                                    )
                                                    .to_string(),
                                                ),
                                            };
                                            let _ = self.enqueue_occurrence(def, ev, sched_at);
                                        }
                                    }
                                    _ => {} // "ignore"
                                }
                            } else {
                                let ev = AutomationEvent {
                                    kind: trigger.kind.clone(),
                                    at: sched_at,
                                    project_path: None,
                                    paths: Vec::new(),
                                    branch: None,
                                    commit: None,
                                    origin: Some("automation".to_string()),
                                    detail: None,
                                };
                                let _ = self.enqueue_occurrence(def, ev, sched_at);
                            }
                            // Prossima scadenza dopo questa: il thread dorme
                            // fino ad allora invece di interrogare ogni secondo.
                            if let Ok(future) = calendar::next_occurrences(
                                trigger,
                                &def.policy.timezone,
                                now_ms,
                                1,
                                def.created_at,
                                last_finished,
                            ) {
                                if let Some(&next_at) = future.first() {
                                    self.schedule_wake(next_at);
                                }
                            }
                        } else {
                            self.schedule_wake(sched_at);
                        }
                    }
                }
            }

            last_checks.insert(def.id.clone(), now_ms);
        }
    }

    pub fn enqueue_occurrence(
        &self,
        def: &AutomationDefinition,
        event: AutomationEvent,
        scheduled_at: i64,
    ) -> Result<AutomationOccurrence, String> {
        let now = chrono_now_ms();
        let existing_runs = self.storage.get_occurrences(20)?;

        // Controllo overlap / coalesce (AUT-011, AUT-019, AUT-040)
        let active_run = existing_runs.iter().find(|o| {
            o.automation_id == def.id
                && (o.state == "running" || o.state == "waiting" || o.state == "needsInput")
        });

        if let Some(existing) = active_run {
            if def.policy.overlap == "skip" {
                return Ok(existing.clone());
            }

            // Coalesce: se c'e' gia' una waiting, aggiungi il motivo senza prolungare la scadenza
            if existing.state == "waiting" {
                let mut updated = existing.clone();
                updated.reasons.push(event);
                self.storage.save_occurrence(&updated)?;
                self.emit_changed();
                return Ok(updated);
            }

            // Se e' in running, controlla se c'e' gia' una pending waiting accodata
            let already_pending = existing_runs
                .iter()
                .find(|o| o.automation_id == def.id && o.state == "waiting");
            if let Some(pending) = already_pending {
                let mut updated = pending.clone();
                updated.reasons.push(event);
                self.storage.save_occurrence(&updated)?;
                self.emit_changed();
                return Ok(updated);
            }
        }

        // Risolvi i destinatari congelati per questa occorrenza (AUT-072, AUT-073)
        let obs_guard = self.observer.lock();
        let targets = self.resolve_targets(
            &def.targets,
            obs_guard.as_ref(),
            scheduled_at,
            &def.policy.timezone,
        );
        drop(obs_guard);

        // Se l'insieme dei destinatari e' vuoto: chiude senza eseguire (AUT-087)
        if targets.is_empty() {
            let occ = AutomationOccurrence {
                id: uuid_v4(),
                automation_id: def.id.clone(),
                revision: def.revision,
                name: def.name.clone(),
                scheduled_at,
                created_at: now,
                deadline: scheduled_at + (def.policy.max_wait_minutes as i64) * 60_000,
                state: "completed".to_string(),
                reasons: vec![event],
                targets: Vec::new(),
                executions: Vec::new(),
                definition: def.clone(),
                acknowledged: true,
                requires_review: false,
            };
            self.storage.save_occurrence(&occ)?;
            self.emit_changed();
            return Ok(occ);
        }

        let run_id = uuid_v4();
        let mut executions = Vec::new();

        if def.targets.mode == "aggregate" {
            executions.push(AutomationExecution {
                id: uuid_v4(),
                run_id: run_id.clone(),
                targets: targets.clone(),
                state: "waiting".to_string(),
                reason: None,
                started_at: None,
                finished_at: None,
                exit_code: None,
                model: None,
                session_id: None,
                result: None,
                question: None,
                human_deadline: None,
                active_duration_ms: 0,
                active_since: None,
                output_truncated: false,
            });
        } else {
            for target in &targets {
                executions.push(AutomationExecution {
                    id: uuid_v4(),
                    run_id: run_id.clone(),
                    targets: vec![target.clone()],
                    state: "waiting".to_string(),
                    reason: None,
                    started_at: None,
                    finished_at: None,
                    exit_code: None,
                    model: None,
                    session_id: None,
                    result: None,
                    question: None,
                    human_deadline: None,
                    active_duration_ms: 0,
                    active_since: None,
                    output_truncated: false,
                });
            }
        }

        let occ = AutomationOccurrence {
            id: run_id,
            automation_id: def.id.clone(),
            revision: def.revision,
            name: def.name.clone(),
            scheduled_at,
            created_at: now,
            deadline: scheduled_at + (def.policy.max_wait_minutes as i64) * 60_000,
            state: "waiting".to_string(),
            reasons: vec![event],
            targets,
            executions,
            definition: def.clone(),
            acknowledged: false,
            requires_review: false,
        };

        self.storage.save_occurrence(&occ)?;
        self.emit_changed();
        Ok(occ)
    }

    fn evaluate_deadlines_and_timeouts(&self, now_ms: i64) {
        let occurrences = match self.storage.get_occurrences(50) {
            Ok(o) => o,
            Err(_) => return,
        };
        for mut occ in occurrences {
            if occ.state == "waiting" {
                if now_ms > occ.deadline {
                    // Timeout attesa risorsa o progetto (AUT-010, AUT-040)
                    for exec in &mut occ.executions {
                        if exec.state == "waiting" {
                            exec.state = "skipped".to_string();
                            exec.reason = Some(
                                crate::tr!(
                                    "Attesa massima superata (risorse o progetti occupati)",
                                    "Maximum wait exceeded (busy resources or projects)"
                                )
                                .to_string(),
                            );
                            exec.finished_at = Some(now_ms);
                        }
                    }
                    occ.state = "skipped".to_string();
                    let _ = self.storage.save_occurrence(&occ);
                    self.send_notification(
                        &occ.automation_id,
                        &occ.name,
                        crate::tr!("Attesa scaduta", "Wait expired"),
                        &crate::tr!(
                            format!("L'automazione '{}' e' stata saltata per superamento del tempo massimo di attesa.", occ.name),
                            format!("Automation '{}' was skipped because the maximum wait time was exceeded.", occ.name)
                        ),
                        "timeout",
                    );
                    self.emit_changed();
                } else {
                    self.schedule_wake(occ.deadline.saturating_add(1));
                }
            } else if occ.state == "needsInput" {
                // Timeout attesa risposta umana (AUT-044)
                let limit_ms = (occ.definition.policy.human_wait_minutes as i64) * 60_000;
                for exec in &occ.executions {
                    if exec.state == "needsInput" {
                        let deadline_at = if let Some(h_dead) = exec.human_deadline {
                            Some(h_dead)
                        } else {
                            exec.started_at.map(|started| started + limit_ms)
                        };
                        let is_expired = deadline_at.is_some_and(|at| now_ms > at);

                        if is_expired {
                            crate::rpc::close_automation_execution(&self.app, &exec.id);
                            self.needs_input_executions.lock().remove(&exec.id);
                            self.pending_ai_requests.lock().remove(&exec.id);
                            self.release_project_locks(&exec.id);

                            let update = AutomationAiUpdate {
                                execution_id: exec.id.clone(),
                                state: "timeout".to_string(),
                                session_id: None,
                                model: None,
                                result: None,
                                question: None,
                                reason: Some(
                                    crate::tr!(
                                        "Tempo di risposta umana scaduto (AUT-044)",
                                        "Human reply time expired (AUT-044)"
                                    )
                                    .to_string(),
                                ),
                            };
                            let _ = self.storage.set_execution_update(&update, None);
                            self.send_notification(
                                &occ.automation_id,
                                &occ.name,
                                crate::tr!("Risposta scaduta", "Reply expired"),
                                &crate::tr!(
                                    format!("L'attesa per l'automazione '{}' e' scaduta senza risposta.", occ.name),
                                    format!("The wait for automation '{}' expired without an answer.", occ.name)
                                ),
                                "timeout",
                            );
                            self.emit_changed();
                        } else if let Some(at) = deadline_at {
                            self.schedule_wake(at.saturating_add(1));
                        }
                    }
                }
            } else if occ.state == "running" {
                // Timeout attivo esecuzione AI (AUT-043)
                if matches!(occ.definition.action, AutomationAction::Prompt(_)) {
                    let timeout_limit_ms = (occ.definition.policy.timeout_minutes as i64) * 60_000;
                    for exec in &occ.executions {
                        if exec.state == "running" {
                            let total_active_ms = exec.active_duration_ms as i64
                                + exec.active_since.map(|s| (now_ms - s).max(0)).unwrap_or(0);
                            if total_active_ms > timeout_limit_ms {
                                crate::rpc::close_automation_execution(&self.app, &exec.id);
                                self.running_ai_executions.lock().remove(&exec.id);
                                self.pending_ai_requests.lock().remove(&exec.id);
                                self.release_project_locks(&exec.id);

                                let update = AutomationAiUpdate {
                                    execution_id: exec.id.clone(),
                                    state: "timeout".to_string(),
                                    session_id: None,
                                    model: None,
                                    result: None,
                                    question: None,
                                    reason: Some(
                                        crate::tr!(
                                            "Timeout esecuzione AI superato (AUT-043)",
                                            "AI execution timeout exceeded (AUT-043)"
                                        )
                                        .to_string(),
                                    ),
                                };
                                let _ = self.storage.set_execution_update(&update, None);
                                self.send_notification(
                                    &occ.automation_id,
                                    &occ.name,
                                    crate::tr!("Timeout esecuzione", "Execution timeout"),
                                    &crate::tr!(
                                        format!("L'automazione AI '{}' ha superato il tempo massimo di attività.", occ.name),
                                        format!("AI automation '{}' exceeded the maximum activity time.", occ.name)
                                    ),
                                    "timeout",
                                );
                                self.emit_changed();
                            } else if let Some(since) = exec.active_since {
                                // Limite attivo superato quando now > since +
                                // timeout - active_duration; allo scoccare si
                                // risveglia il tick senza polling a vuoto.
                                let due = since.saturating_add(
                                    timeout_limit_ms - exec.active_duration_ms as i64,
                                );
                                self.schedule_wake(due.saturating_add(1));
                            }
                        }
                    }
                }
            }
        }
    }

    pub fn canonical_root_for_path(&self, path: &str) -> String {
        let norm_path = normalize_project_path(path);
        let ctx = self.context.read();
        for p in &ctx.projects {
            if normalize_project_path(&p.path) == norm_path {
                return p.path.clone();
            }
            for wp in &p.workspace_paths {
                if normalize_project_path(wp) == norm_path {
                    return p.path.clone();
                }
            }
        }
        drop(ctx);

        if let Ok(registered) = self.storage.get_registered_projects() {
            for p in registered {
                if normalize_project_path(&p.path) == norm_path {
                    return p.path.clone();
                }
                for wp in &p.workspace_paths {
                    if normalize_project_path(wp) == norm_path {
                        return p.path.clone();
                    }
                }
            }
        }

        path.to_string()
    }

    /// Chiavi esatte che l'acquisizione inserisce per i target dati: percorso
    /// canonico normalizzato e, se diverso, percorso del target. Il rilascio le
    /// riusa cosi' come sono: ricalcolarle a fine esecuzione poteva dare un
    /// percorso canonico diverso e lasciare il progetto occupato (S9-02).
    fn project_lock_keys(&self, targets: &[ResolvedAutomationTarget]) -> Vec<String> {
        let mut keys: Vec<String> = Vec::with_capacity(targets.len() * 2);
        for t in targets {
            let canonical = self.canonical_root_for_path(&t.path);
            let canonical_norm = normalize_project_path(&canonical);
            let norm = normalize_project_path(&t.path);

            if !keys.contains(&canonical_norm) {
                keys.push(canonical_norm.clone());
            }
            if canonical_norm != norm && !keys.contains(&norm) {
                keys.push(norm);
            }
        }
        keys
    }

    fn try_acquire_project_locks(
        &self,
        targets: &[ResolvedAutomationTarget],
        exec_id: &str,
        ctx: &AutomationContext,
    ) -> bool {
        let keys = self.project_lock_keys(targets);
        try_acquire_lock_keys(&self.project_locks, &keys, exec_id, &ctx.busy_paths)
    }

    fn release_project_locks(&self, exec_id: &str) {
        // Rilascia tutto cio' che questa esecuzione possiede, senza ricalcolare
        // le chiavi: il percorso canonico puo' essere cambiato nel frattempo e
        // una chiave ricalcolata non sarebbe quella inserita (S9-02).
        self.project_locks.lock().retain(|_, owner| owner != exec_id);
    }

    pub fn is_project_locked(&self, path: &str, excluding_execution: Option<&str>) -> bool {
        let canonical = self.canonical_root_for_path(path);
        let canonical_norm = normalize_project_path(&canonical);
        let norm = normalize_project_path(path);

        let locks = self.project_locks.lock();
        locks
            .get(&canonical_norm)
            .or_else(|| locks.get(&norm))
            .is_some_and(|owner| lock_owner_blocks(owner, excluding_execution))
    }

    pub fn interactive_admission(&self, path: &str) -> Result<(), String> {
        let canonical = self.canonical_root_for_path(path);
        let canonical_norm = normalize_project_path(&canonical);
        let norm = normalize_project_path(path);

        let mut locks = self.project_locks.lock();
        if let Some(owner) = locks.get(&canonical_norm).or_else(|| locks.get(&norm)) {
            if owner != INTERACTIVE_LOCK_OWNER {
                return Err(crate::tr!(
                    format!(
                        "Progetto '{}' occupato dall'automazione attiva '{}' (AUT-042)",
                        canonical, owner
                    ),
                    format!(
                        "Project '{}' is busy with the active automation '{}' (AUT-042)",
                        canonical, owner
                    )
                ));
            }
        } else {
            locks.insert(canonical_norm.clone(), INTERACTIVE_LOCK_OWNER.to_string());
            if canonical_norm != norm {
                locks.insert(norm, INTERACTIVE_LOCK_OWNER.to_string());
            }
        }
        Ok(())
    }

    pub fn release_interactive_admission(&self, path: &str) {
        let canonical = self.canonical_root_for_path(path);
        let canonical_norm = normalize_project_path(&canonical);
        let norm = normalize_project_path(path);

        let mut locks = self.project_locks.lock();
        if locks
            .get(&canonical_norm)
            .is_some_and(|o| o == INTERACTIVE_LOCK_OWNER)
        {
            locks.remove(&canonical_norm);
        }
        if locks
            .get(&norm)
            .is_some_and(|o| o == INTERACTIVE_LOCK_OWNER)
        {
            locks.remove(&norm);
        }
        drop(locks);
        // Il progetto torna libero: le occorrenze in attesa ripartono subito
        // senza aspettare un timer (PERF-020).
        self.wake.notify();
    }

    pub fn project_path_for_id(&self, project_id: &str) -> Option<String> {
        let ctx = self.context.read();
        for p in &ctx.projects {
            if p.id == project_id {
                return Some(p.path.clone());
            }
        }
        drop(ctx);

        if let Ok(registered) = self.storage.get_registered_projects() {
            for p in registered {
                if p.id == project_id {
                    return Some(p.path);
                }
            }
        }

        None
    }

    pub fn request_project_operation(
        &self,
        operation: &str,
        path: &str,
        execution_id: Option<&str>,
    ) -> Result<AutomationProjectRequest, String> {
        if operation != "open" && operation != "close" {
            return Err(crate::tr!(
                format!(
                    "Operazione '{}' non valida. Usa 'open' o 'close'.",
                    operation
                ),
                format!("Invalid operation '{}'. Use 'open' or 'close'.", operation)
            ));
        }

        let is_locked = self.is_project_locked(path, None);
        // AUT-091: Propria close deferita fino ad esecuzione conclusa, esito salvato e lock libero
        let status = if operation == "close" && is_locked {
            "deferred".to_string()
        } else {
            "requested".to_string()
        };

        let req = AutomationProjectRequest {
            request_id: uuid_v4(),
            operation: operation.to_string(),
            path: path.to_string(),
            execution_id: execution_id.map(str::to_string),
            status,
            created_at: chrono_now_ms(),
        };

        self.storage.save_project_request(&req)?;
        self.pending_project_requests
            .lock()
            .insert(req.request_id.clone(), req.clone());

        let _ = self.app.emit("automations://project-request", &req);
        self.emit_changed();
        Ok(req)
    }

    pub fn resolve_project_request(
        &self,
        request_id: &str,
        ok: bool,
        _detail: Option<&str>,
    ) -> Result<(), String> {
        let req = self
            .pending_project_requests
            .lock()
            .remove(request_id)
            .ok_or_else(|| {
                crate::tr!(
                    format!("Richiesta progetto '{}' non trovata", request_id),
                    format!("Project request '{}' not found", request_id)
                )
            })?;

        let _ = self.storage.delete_project_request(request_id);

        if ok {
            let is_open = req.operation == "open";
            self.storage.set_project_open(&req.path, is_open);

            let mut ctx = self.context.write();
            let norm = normalize_project_path(&req.path);
            for p in &mut ctx.projects {
                if normalize_project_path(&p.path) == norm {
                    p.open = is_open;
                }
            }
        }

        self.emit_changed();
        Ok(())
    }

    pub fn get_pending_project_requests(&self) -> Vec<AutomationProjectRequest> {
        self.pending_project_requests
            .lock()
            .values()
            .cloned()
            .collect()
    }

    fn check_deferred_project_requests(&self, released_paths: &[String]) {
        let mut to_emit = Vec::new();
        {
            let mut reqs = self.pending_project_requests.lock();
            for req in reqs.values_mut() {
                if req.status == "deferred" && req.operation == "close" {
                    let req_norm = normalize_project_path(&req.path);
                    if released_paths
                        .iter()
                        .any(|rp| normalize_project_path(rp) == req_norm)
                        && !self.is_project_locked(&req.path, None)
                    {
                        req.status = "requested".to_string();
                        let _ = self.storage.save_project_request(req);
                        to_emit.push(req.clone());
                    }
                }
            }
        }

        for req in to_emit {
            let _ = self.app.emit("automations://project-request", &req);
        }
    }

    pub fn resume_admission(&self, execution_id: &str) -> Result<bool, String> {
        let occurrences = self.storage.get_occurrences(50)?;
        let mut target_occ = None;
        for occ in occurrences {
            if occ.executions.iter().any(|e| e.id == execution_id) {
                target_occ = Some(occ);
                break;
            }
        }

        let mut occ = target_occ.ok_or_else(|| {
            crate::tr!(
                format!("Esecuzione '{}' non trovata", execution_id),
                format!("Execution '{}' not found", execution_id)
            )
        })?;
        {
            let exec = occ
                .executions
                .iter()
                .find(|e| e.id == execution_id)
                .ok_or_else(|| {
                    crate::tr!(
                        format!("Esecuzione '{}' non trovata nell'occorrenza", execution_id),
                        format!("Execution '{}' not found in the occurrence", execution_id)
                    )
                })?;
            // Un prompt o un retry di un'esecuzione gia' in corso: slot, quota e
            // lock sono suoi, non c'e' nulla da riacquisire.
            if exec.state == "running" {
                return Ok(true);
            }
            if exec.state != "needsInput" {
                return Err(crate::tr!(
                    format!(
                        "L'esecuzione '{}' non e' in attesa di input (stato: {})",
                        execution_id, exec.state
                    ),
                    format!(
                        "Execution '{}' is not waiting for input (state: {})",
                        execution_id, exec.state
                    )
                ));
            }
        }

        let ctx = self.context.read().clone();

        // 1. Precedenza interattiva (AUT-041). Nessun cap di agenti di
        // prodotto (RAM-002): conta solo una persona in attesa davanti a Studio.
        if ctx.interactive_waiting {
            return Ok(false);
        }

        // 2. Cap globale AI delle automazioni (AUT-041, AUT-044), indipendente
        // dal numero di corsie aperte.
        let global_ai_cap = AUTOMATION_GLOBAL_AI_CAP;
        let total_ai_usage = ctx.interactive_agent_count
            + self.running_ai_executions.lock().len()
            + self.active_titles.lock().len();
        if total_ai_usage >= global_ai_cap {
            return Ok(false);
        }
        // 3. Verifica quota pre-ripresa (AUT-032, AUT-078)
        if let AutomationAction::Prompt(pa) = &occ.definition.action {
            let q_eval = quota::evaluate(&pa.model, &occ.definition.policy.quota);
            if !q_eval.allowed {
                return Ok(false);
            }
        }

        // Ammissione concessa: riacquisisce lo slot AI e rimette stato a running
        let targets = {
            let exec = occ
                .executions
                .iter_mut()
                .find(|e| e.id == execution_id)
                .ok_or_else(|| {
                    crate::tr!(
                        format!("Esecuzione '{}' non trovata nell'occorrenza", execution_id),
                        format!("Execution '{}' not found in the occurrence", execution_id)
                    )
                })?;
            exec.state = "running".to_string();
            exec.question = None;
            exec.targets.clone()
        };
        occ.recompute_state();
        self.storage.save_occurrence(&occ)?;

        let cwd = targets
            .first()
            .map(|t| t.path.clone())
            .unwrap_or_else(|| occ.definition.targets.cwd.clone());
        let ai_req = AutomationAiRequest {
            execution_id: execution_id.to_string(),
            run_id: occ.id.clone(),
            definition: occ.definition.clone(),
            targets,
            context_path: std::env::temp_dir()
                .join(format!("omp-auto-ai-ctx-{}.json", execution_id))
                .to_string_lossy()
                .to_string(),
            cwd,
        };
        self.pending_ai_requests
            .lock()
            .insert(execution_id.to_string(), ai_req);
        self.needs_input_executions.lock().remove(execution_id);
        self.running_ai_executions
            .lock()
            .insert(execution_id.to_string());

        self.emit_changed();
        Ok(true)
    }

    pub fn resume_release(&self, execution_id: &str) -> Result<(), String> {
        self.pending_ai_requests.lock().remove(execution_id);
        self.running_ai_executions.lock().remove(execution_id);

        let occurrences = self.storage.get_occurrences(50)?;
        for mut occ in occurrences {
            if let Some(exec) = occ.executions.iter_mut().find(|e| e.id == execution_id) {
                if exec.state == "running" {
                    exec.state = "needsInput".to_string();
                    occ.recompute_state();
                    self.storage.save_occurrence(&occ)?;
                    self.needs_input_executions
                        .lock()
                        .insert(execution_id.to_string());
                    self.emit_changed();
                    break;
                }
            }
        }
        Ok(())
    }

    pub fn is_execution_terminal(&self, execution_id: &str) -> bool {
        if let Ok(occs) = self.storage.get_occurrences(50) {
            for occ in occs {
                if let Some(exec) = occ.executions.iter().find(|e| e.id == execution_id) {
                    return exec.state == "completed"
                        || exec.state == "error"
                        || exec.state == "timeout"
                        || exec.state == "interrupted"
                        || exec.state == "superseded"
                        || exec.state == "skipped";
                }
            }
        }
        false
    }

    pub fn host_handshake(&self, host_epoch: &str) -> Result<Vec<String>, String> {
        let mut epoch_guard = self.current_host_epoch.lock();
        let mut reconciled = Vec::new();

        let needs_reconcile = match epoch_guard.as_deref() {
            Some(prev) => prev != host_epoch,
            None => true,
        };

        if needs_reconcile {
            let occurrences = self.storage.get_occurrences(50)?;
            for mut occ in occurrences {
                let mut changed = false;
                for exec in &mut occ.executions {
                    if exec.state == "running" || exec.state == "needsInput" {
                        exec.state = "unknown".to_string();
                        exec.reason = Some(
                            crate::tr!(
                            "Host UI riavviato (nuova host_epoch): esito non verificato (AUT-046)",
                            "UI host restarted (new host_epoch): outcome not verified (AUT-046)"
                        )
                            .to_string(),
                        );
                        exec.finished_at = Some(chrono_now_ms());
                        self.release_project_locks(&exec.id);
                        reconciled.push(exec.id.clone());
                        changed = true;
                    }
                }

                if changed {
                    occ.recompute_state();
                    occ.requires_review = true;
                    let _ = self.storage.save_occurrence(&occ);
                    let _ = self
                        .storage
                        .set_definition_state(&occ.automation_id, "suspended");
                }
            }

            self.pending_ai_requests.lock().clear();
        }

        *epoch_guard = Some(host_epoch.to_string());
        drop(epoch_guard);

        self.emit_changed();
        Ok(reconciled)
    }

    fn dispatch_waiting_executions(&self, now_ms: i64) {
        let settings = self.storage.get_settings();
        let ctx = self.context.read().clone();

        // Controllo priorita' interattivo (AUT-041)
        let interactive_blocked = ctx.interactive_waiting;

        let mut active_cmds = self.running_commands.lock().len();

        let mut occurrences = match self.storage.get_occurrences(50) {
            Ok(o) => o,
            Err(e) => {
                eprintln!(
                    "[automations] Impossibile recuperare occorrenze SQLite: {}",
                    e
                );
                return;
            }
        };
        // Ordina per scheduled_at ASC (AUT-103: FIFO fra ammesse)
        occurrences.sort_by_key(|o| o.scheduled_at);

        for mut occ in occurrences {
            if occ.state != "waiting" && occ.state != "running" {
                continue;
            }

            // Ultima difesa (AUT-068, AUT-046): una definizione eliminata,
            // disattivata, archiviata o sospesa non puo' avviare altre
            // esecuzioni. L'avvio manuale esplicito resta l'eccezione.
            let definition = self.storage.get_definition(&occ.automation_id);
            if !dispatch_definition_allows(definition.as_ref(), &occ) {
                let reason = crate::tr!(
                    "Automazione disattivata, archiviata o eliminata",
                    "Automation disabled, archived or deleted"
                );
                if interrupt_waiting_executions_in(&mut occ, reason) {
                    let _ = self.storage.save_occurrence(&occ);
                    self.emit_changed();
                }
                continue;
            }

            let mut occ_changed = false;
            let mut commands_to_spawn = Vec::new();

            for exec_idx in 0..occ.executions.len() {
                if occ.executions[exec_idx].state != "waiting" {
                    continue;
                }

                match &occ.definition.action {
                    AutomationAction::Command(ca) => {
                        if active_cmds >= settings.max_commands as usize {
                            continue;
                        }

                        // Verifica policy script e hash (AUT-036) prima di
                        // prendere il lock: un rifiuto non deve lasciare il
                        // progetto occupato (S9-01). Le chiavi si calcolano qui
                        // e si passano al thread del comando: il rilascio riusa
                        // le stesse, anche se il percorso canonico cambia (S9-02).
                        let exec_id = occ.executions[exec_idx].id.clone();
                        let lock_keys = self.project_lock_keys(&occ.executions[exec_idx].targets);
                        let script_error = if ca.script_policy == "review" {
                            self.check_script_approval(ca)
                        } else {
                            None
                        };
                        let admitted = match admit_command(
                            &self.project_locks,
                            lock_keys,
                            &exec_id,
                            &ctx.busy_paths,
                            script_error,
                        ) {
                            CommandAdmission::Admitted(keys) => keys,
                            CommandAdmission::ScriptRejected(reason) => {
                                occ.executions[exec_idx].state = "error".to_string();
                                occ.executions[exec_idx].reason = Some(reason);
                                occ.executions[exec_idx].finished_at = Some(now_ms);
                                occ_changed = true;
                                continue;
                            }
                            CommandAdmission::LockBusy => continue,
                        };

                        occ.executions[exec_idx].state = "running".to_string();
                        occ.executions[exec_idx].started_at = Some(now_ms);
                        occ.state = "running".to_string();
                        occ_changed = true;
                        // Anche il conteggio locale cresce: piu' comandi dello
                        // stesso tick altrimenti superano `max_commands` (S9-07).
                        active_cmds += 1;

                        commands_to_spawn.push((exec_idx, admitted));
                    }
                    AutomationAction::Prompt(pa) => {
                        let global_ai_cap = AUTOMATION_GLOBAL_AI_CAP;
                        let running_ai = self.running_ai_executions.lock().len();
                        let total_ai_usage = ctx.interactive_agent_count
                            + running_ai
                            + self.active_titles.lock().len();
                        if interactive_blocked
                            || running_ai >= settings.max_ai as usize
                            || total_ai_usage >= global_ai_cap
                        {
                            continue;
                        }

                        // Verifica branch se specificato: lettura puntuale, le
                        // definizioni senza trigger git non hanno polling (PERF-020).
                        // Un ramo illeggibile fallisce chiuso (AUT-022, AUT-032).
                        if !occ.definition.branches.is_empty() {
                            let obs_guard = self.observer.lock();
                            let mut branch_mismatch = false;
                            for t in &occ.executions[exec_idx].targets {
                                let current = obs_guard
                                    .as_ref()
                                    .and_then(|obs| obs.current_branch_now(&t.path));
                                if !branch_constraint_matches(
                                    &occ.definition.branches,
                                    current.as_deref(),
                                ) {
                                    branch_mismatch = true;
                                    break;
                                }
                            }
                            drop(obs_guard);
                            if branch_mismatch {
                                continue;
                            }
                        }

                        // Verifica quote native (AUT-030, AUT-031, AUT-032, AUT-076)
                        let q_eval = quota::evaluate(&pa.model, &occ.definition.policy.quota);
                        if !q_eval.allowed {
                            // Rivaluta al prossimo rinnovo o retry, non alla
                            // scadenza dell'occorrenza (PERF-020).
                            self.schedule_wake(quota::next_recheck_at(
                                &pa.model,
                                &q_eval,
                                now_ms,
                            ));
                            continue;
                        }

                        let exec_id = occ.executions[exec_idx].id.clone();
                        // Acquisizione atomica all-or-none
                        if !self.try_acquire_project_locks(
                            &occ.executions[exec_idx].targets,
                            &exec_id,
                            &ctx,
                        ) {
                            continue;
                        }

                        occ.executions[exec_idx].state = "running".to_string();
                        occ.executions[exec_idx].started_at = Some(now_ms);
                        occ.executions[exec_idx].active_since = Some(now_ms);
                        occ.state = "running".to_string();
                        occ_changed = true;
                        let timeout_ms =
                            (occ.definition.policy.timeout_minutes as i64) * 60_000;
                        self.schedule_wake(
                            now_ms.saturating_add(timeout_ms).saturating_add(1),
                        );

                        self.running_ai_executions.lock().insert(exec_id.clone());
                        self.spawn_ai_execution(
                            &occ.definition,
                            &occ.executions[exec_idx],
                            &occ.id,
                        );
                    }
                }
            }

            if occ_changed {
                occ.recompute_state();
                let _ = self.storage.save_occurrence(&occ);
                self.emit_changed();
            }

            // I comandi partono dopo il salvataggio: l'esito di uno rapidissimo,
            // o un segreto non leggibile, non viene riscritto con `running`.
            if let AutomationAction::Command(ca) = &occ.definition.action {
                for (exec_idx, admitted) in commands_to_spawn {
                    self.spawn_command_execution(
                        &occ.definition,
                        ca,
                        &occ.executions[exec_idx],
                        &occ.id,
                        admitted,
                    );
                }
            }
        }
    }

    fn check_script_approval(&self, ca: &CommandAction) -> Option<String> {
        for file in &ca.watched_files {
            let p = Path::new(file);
            if !p.exists() {
                return Some(crate::tr!(
                    format!("File sorvegliato '{}' non trovato", file),
                    format!("Watched file '{}' not found", file)
                ));
            }
            if let Ok(hash) = hash_file(p) {
                if let Some(approved) = ca.approved_files.get(file) {
                    if &hash != approved {
                        return Some(crate::tr!(
                            format!(
                                "Il file script '{}' e' stato modificato e richiede revisione (AUT-036).",
                                file
                            ),
                            format!(
                                "Script file '{}' changed and needs review (AUT-036).",
                                file
                            )
                        ));
                    }
                } else {
                    return Some(crate::tr!(
                        format!("Il file script '{}' non ha un hash approvato.", file),
                        format!("Script file '{}' has no approved hash.", file)
                    ));
                }
            }
        }
        None
    }

    fn spawn_command_execution(
        &self,
        def: &AutomationDefinition,
        ca: &CommandAction,
        exec: &AutomationExecution,
        run_id: &str,
        lock_keys: Vec<String>,
    ) {
        let execution_id = exec.id.clone();
        let run_id = run_id.to_string();
        let automation_id = def.id.clone();
        let automation_name = def.name.clone();
        let targets = exec.targets.clone();
        let storage = Arc::clone(&self.storage);
        let app = self.app.clone();
        let engine_locks = Arc::clone(&self.project_locks);
        let engine_running = Arc::clone(&self.running_commands);
        let pending_project_reqs = Arc::clone(&self.pending_project_requests);
        let wake = Arc::clone(&self.wake);

        // Risolvi cwd esplicita (AUT-024)
        let cwd_path = if let Some(first) = targets.first() {
            PathBuf::from(&first.path)
        } else if !def.targets.cwd.is_empty() {
            PathBuf::from(&def.targets.cwd)
        } else {
            std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
        };

        // Prepara file di contesto OMP_AUTOMATION_CONTEXT (AUT-074)
        let ctx_path = std::env::temp_dir().join(format!("omp-auto-ctx-{}.json", execution_id));
        let ctx_json = serde_json::json!({
            "executionId": execution_id,
            "runId": run_id,
            "automationId": automation_id,
            "automationName": automation_name,
            "targets": targets,
            "action": ca,
        });
        let _ = fs::write(&ctx_path, ctx_json.to_string());

        // Risolvi segreti dal vault OS (AUT-048, AUT-083)
        let mut env = ca.environment.clone();
        let mut secret_err = None;
        for (k, sec_id) in &ca.secret_refs {
            match secrets::get(sec_id) {
                Ok(val) => {
                    env.insert(k.clone(), val);
                }
                Err(e) => {
                    secret_err = Some(crate::tr!(
                        format!("Segreto '{}' non accessibile nel vault: {}", sec_id, e),
                        format!("Secret '{}' not accessible in the vault: {}", sec_id, e)
                    ));
                    break;
                }
            }
        }

        if let Some(err_msg) = secret_err {
            // Rilascio con le stesse chiavi dell'acquisizione: il percorso grezzo
            // non e' una chiave del lock (S9-02). Solo quelle ancora intestate a
            // questa esecuzione, per non togliere il lock a chi l'ha gia' preso.
            release_owned_lock_keys(&engine_locks, &lock_keys, &execution_id);
            let _ = fs::remove_file(&ctx_path);

            let update = AutomationAiUpdate {
                execution_id: execution_id.clone(),
                state: "error".to_string(),
                session_id: None,
                model: None,
                result: None,
                question: None,
                reason: Some(err_msg),
            };
            let _ = storage.set_execution_update(&update, None);
            let _ = app.emit("automations://changed", ());
            wake.notify();
            return;
        }

        let cancel_flag = Arc::new(AtomicBool::new(false));
        engine_running
            .lock()
            .insert(execution_id.clone(), Arc::clone(&cancel_flag));

        let settings = storage.get_settings();
        let max_output_bytes = settings.output_per_run_bytes;
        let notify_success = def.policy.notify_success;
        let timeout_secs = def.policy.timeout_minutes * 60;

        let request = CommandRequest {
            cwd: cwd_path,
            action: serde_json::to_value(ca).unwrap_or_default(),
            environment: env,
            timeout: Duration::from_secs(timeout_secs),
            context_path: ctx_path.clone(),
        };

        std::thread::spawn(move || {
            let storage_for_cb = Arc::clone(&storage);
            let eid_for_cb = execution_id.clone();

            let on_output = move |chunk: &str, _is_stderr: bool| {
                let _ = storage_for_cb.append_output(&eid_for_cb, chunk, max_output_bytes);
            };

            let outcome = runner::execute(&request, &cancel_flag, &on_output).unwrap_or_else(|e| {
                CommandOutcome {
                    state: "error".to_string(),
                    exit_code: Some(1),
                    detail: Some(e),
                }
            });

            let _ = fs::remove_file(&ctx_path);
            engine_running.lock().remove(&execution_id);
            release_owned_lock_keys(&engine_locks, &lock_keys, &execution_id);

            // Controlla richieste di chiusura progetto differite (AUT-091)
            let mut reqs = pending_project_reqs.lock();
            for req in reqs.values_mut() {
                if req.status == "deferred" && req.operation == "close" {
                    let req_norm = normalize_project_path(&req.path);
                    if targets
                        .iter()
                        .any(|t| normalize_project_path(&t.path) == req_norm)
                    {
                        req.status = "requested".to_string();
                        let _ = storage.save_project_request(req);
                        let _ = app.emit("automations://project-request", &*req);
                    }
                }
            }
            drop(reqs);

            let update = AutomationAiUpdate {
                execution_id: execution_id.clone(),
                state: outcome.state.clone(),
                session_id: None,
                model: None,
                result: outcome.detail.clone(),
                question: None,
                reason: outcome.detail.clone(),
            };
            let _ = storage.set_execution_update(&update, None);

            if outcome.state != "completed" || notify_success {
                let title = if outcome.state == "completed" {
                    crate::tr!(
                        format!("Automazione '{}' completata", automation_name),
                        format!("Automation '{}' completed", automation_name)
                    )
                } else {
                    crate::tr!(
                        format!("Automazione '{}' fallita", automation_name),
                        format!("Automation '{}' failed", automation_name)
                    )
                };
                let body = outcome.detail.unwrap_or_default();
                let _ = app.emit(
                    "automations://notification",
                    serde_json::json!({
                        "runId": run_id,
                        "automationId": automation_id,
                        "title": title,
                        "body": body,
                    }),
                );
            }

            let _ = app.emit("automations://changed", ());
            // Il completamento puo' sbloccare occorrenze in attesa o far
            // scadere subito un timeout: il tick va risvegliato (PERF-020).
            wake.notify();
        });
    }

    fn spawn_ai_execution(
        &self,
        def: &AutomationDefinition,
        exec: &AutomationExecution,
        run_id: &str,
    ) {
        let execution_id = exec.id.clone();
        let targets = exec.targets.clone();

        let cwd = if let Some(first) = targets.first() {
            first.path.clone()
        } else if !def.targets.cwd.is_empty() {
            def.targets.cwd.clone()
        } else {
            std::env::current_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()
        };

        let ctx_path = std::env::temp_dir()
            .join(format!("omp-auto-ai-ctx-{}.json", execution_id))
            .to_string_lossy()
            .to_string();

        let ai_req = AutomationAiRequest {
            execution_id: execution_id.clone(),
            run_id: run_id.to_string(),
            definition: def.clone(),
            targets,
            context_path: ctx_path,
            cwd,
        };

        // Mantieni la richiesta pending rileggibile per l'host UI (AUT-025, contratto riga 10)
        self.pending_ai_requests
            .lock()
            .insert(execution_id.clone(), ai_req.clone());
        self.running_ai_executions
            .lock()
            .insert(execution_id.clone());

        let _ = self.app.emit("automations://ai-request", &ai_req);
        self.emit_changed();
    }

    pub fn handle_ai_update(
        &self,
        update: AutomationAiUpdate,
    ) -> Result<AutomationOccurrence, String> {
        let is_terminal = update.state == "completed"
            || update.state == "error"
            || update.state == "timeout"
            || update.state == "interrupted"
            || update.state == "skipped";

        if is_terminal {
            self.running_ai_executions
                .lock()
                .remove(&update.execution_id);
            self.needs_input_executions
                .lock()
                .remove(&update.execution_id);
            self.pending_ai_requests.lock().remove(&update.execution_id);
        } else if update.state == "needsInput" {
            self.running_ai_executions
                .lock()
                .remove(&update.execution_id);
            self.needs_input_executions
                .lock()
                .insert(update.execution_id.clone());
        } else if update.state == "running" {
            self.needs_input_executions
                .lock()
                .remove(&update.execution_id);
            self.running_ai_executions
                .lock()
                .insert(update.execution_id.clone());
        }

        // La scadenza della risposta umana e' quella della regola (AUT-044).
        let human_wait_minutes = if update.state == "needsInput" {
            self.storage
                .get_occurrences(50)?
                .into_iter()
                .find(|occ| occ.executions.iter().any(|e| e.id == update.execution_id))
                .map(|occ| occ.definition.policy.human_wait_minutes)
        } else {
            None
        };
        let occ = self
            .storage
            .set_execution_update(&update, human_wait_minutes)?;

        // Se terminale, rilascia i lock sui target dell'esecuzione
        if is_terminal {
            if let Some(exec) = occ.executions.iter().find(|e| e.id == update.execution_id) {
                self.release_project_locks(&exec.id);
                let paths: Vec<String> = exec.targets.iter().map(|t| t.path.clone()).collect();
                self.check_deferred_project_requests(&paths);
            }
        }

        // Se l'AI richiede input umano, invia notifica (AUT-028, AUT-053)
        if update.state == "needsInput" {
            let question = update.question.clone().unwrap_or_else(|| {
                crate::tr!("Richiesta risposta utente", "User reply requested").to_string()
            });
            self.send_notification(
                &occ.automation_id,
                &occ.name,
                crate::tr!("Chiede risposta", "Waiting for a reply"),
                &question,
                "input",
            );
        }

        self.emit_changed();
        Ok(occ)
    }

    pub fn get_pending_ai_requests(&self) -> Vec<AutomationAiRequest> {
        self.pending_ai_requests.lock().values().cloned().collect()
    }

    pub fn cancel(&self, run_id: &str, execution_id: Option<&str>) -> Result<(), String> {
        let occ = self.storage.get_occurrence(run_id).ok_or_else(|| {
            crate::tr!(
                format!("Occorrenza '{}' non trovata", run_id),
                format!("Occurrence '{}' not found", run_id)
            )
        })?;

        for exec in &occ.executions {
            if let Some(eid) = execution_id {
                if exec.id != eid {
                    continue;
                }
            }

            if exec.state == "running" || exec.state == "waiting" || exec.state == "needsInput" {
                if let Some(cancel) = self.running_commands.lock().get(&exec.id) {
                    cancel.store(true, Ordering::SeqCst);
                } else {
                    crate::rpc::close_automation_execution(&self.app, &exec.id);
                    self.running_ai_executions.lock().remove(&exec.id);
                    self.needs_input_executions.lock().remove(&exec.id);
                    self.pending_ai_requests.lock().remove(&exec.id);
                    self.release_project_locks(&exec.id);

                    let update = AutomationAiUpdate {
                        execution_id: exec.id.clone(),
                        state: "interrupted".to_string(),
                        session_id: None,
                        model: None,
                        result: Some(
                            crate::tr!("Interrotto dall'utente", "Interrupted by the user")
                                .to_string(),
                        ),
                        question: None,
                        reason: Some(
                            crate::tr!("Interrotto dall'utente", "Interrupted by the user")
                                .to_string(),
                        ),
                    };
                    let _ = self.storage.set_execution_update(&update, None);
                }
            }
        }

        self.emit_changed();
        Ok(())
    }

    pub fn extend_human_wait(
        &self,
        _run_id: &str,
        execution_id: &str,
        minutes: u64,
    ) -> Result<i64, String> {
        let new_deadline = self.storage.extend_human_wait(execution_id, minutes)?;
        self.emit_changed();
        Ok(new_deadline)
    }

    pub fn run_now(
        &self,
        id: &str,
        target_paths: Option<Vec<String>>,
    ) -> Result<AutomationOccurrence, String> {
        let mut def = self.storage.get_definition(id).ok_or_else(|| {
            crate::tr!(
                format!("Automazione '{}' non trovata", id),
                format!("Automation '{}' not found", id)
            )
        })?;

        if let Some(tp) = target_paths {
            def.targets.project_paths = tp;
            def.targets.source = "selected".to_string();
        }

        let now = chrono_now_ms();
        let ev = AutomationEvent {
            kind: "manual".to_string(),
            at: now,
            project_path: None,
            paths: Vec::new(),
            branch: None,
            commit: None,
            origin: Some("interactive".to_string()),
            detail: Some(
                crate::tr!("Avvio manuale utente", "Manual start by the user").to_string(),
            ),
        };

        self.enqueue_occurrence(&def, ev, now)
    }

    pub fn preview(&self, def: &AutomationDefinition) -> Result<AutomationPreview, String> {
        let now = chrono_now_ms();
        let obs_guard = self.observer.lock();
        let targets =
            self.resolve_targets(&def.targets, obs_guard.as_ref(), now, &def.policy.timezone);
        let mut issues = Vec::new();

        if let Some(obs) = obs_guard.as_ref() {
            issues.extend(obs.monitoring_errors());
        }
        drop(obs_guard);

        if targets.is_empty() {
            issues.push(
                crate::tr!(
                    "Nessun destinatario risolto con la configurazione attuale.",
                    "No recipient resolved with the current configuration."
                )
                .to_string(),
            );
        }

        // Valida trigger e calcola prossime esecuzioni (AUT-039)
        let mut next_runs = Vec::new();
        let now = chrono_now_ms();
        for trig in &def.triggers {
            if let Err(e) = calendar::validate_trigger(trig, &def.policy.timezone) {
                issues.push(crate::tr!(
                    format!("Trigger non valido: {}", e),
                    format!("Invalid trigger: {}", e)
                ));
            } else if let Ok(occs) =
                calendar::next_occurrences(trig, &def.policy.timezone, now, 5, def.created_at, None)
            {
                next_runs.extend(occs);
            }
        }
        next_runs.sort();
        next_runs.truncate(5);

        // Calcola hash file e verifica compatibilita' OS
        let mut file_hashes = HashMap::new();
        if let AutomationAction::Command(ca) = &def.action {
            let current_os = current_platform();
            if !ca.platforms.is_empty() && !ca.platforms.iter().any(|p| p == current_os) {
                issues.push(crate::tr!(
                    format!(
                        "Questa automazione e' configurata per [{}] ma il sistema operativo attuale e' {}.",
                        ca.platforms.join(", "),
                        current_os
                    ),
                    format!(
                        "This automation is configured for [{}] but the current operating system is {}.",
                        ca.platforms.join(", "),
                        current_os
                    )
                ));
            }

            for file in &ca.watched_files {
                let p = Path::new(file);
                if p.exists() {
                    if let Ok(h) = hash_file(p) {
                        file_hashes.insert(file.clone(), h);
                    }
                } else {
                    issues.push(crate::tr!(
                        format!("File '{}' non trovato.", file),
                        format!("File '{}' not found.", file)
                    ));
                }
            }

            for (sec_name, sec_id) in &ca.secret_refs {
                match secrets::exists(sec_id) {
                    Ok(true) => {}
                    _ => issues.push(crate::tr!(
                        format!(
                            "Segreto '{}' (ID: {}) non trovato nel vault OS (AUT-083).",
                            sec_name, sec_id
                        ),
                        format!(
                            "Secret '{}' (ID: {}) not found in the OS vault (AUT-083).",
                            sec_name, sec_id
                        )
                    )),
                }
            }
        }

        Ok(AutomationPreview {
            targets,
            next_runs,
            issues,
            file_hashes,
        })
    }

    pub fn export_definitions(&self, ids: &[String]) -> Result<String, String> {
        let mut defs = Vec::new();
        for id in ids {
            if let Some(def) = self.storage.get_definition(id) {
                // AUT-048, AUT-064: export ordinario senza valori segreti o cronologia
                defs.push(def);
            }
        }
        serde_json::to_string_pretty(&defs).map_err(|e| {
            crate::tr!(
                format!("Errore serializzazione export: {}", e),
                format!("Export serialization error: {}", e)
            )
        })
    }

    pub fn import_definitions(&self, json_str: &str) -> Result<Vec<AutomationDraft>, String> {
        // Supporta sia array di definizioni che singola definizione
        let parsed_defs: Vec<AutomationDefinition> =
            if let Ok(arr) = serde_json::from_str::<Vec<AutomationDefinition>>(json_str) {
                arr
            } else if let Ok(single) = serde_json::from_str::<AutomationDefinition>(json_str) {
                vec![single]
            } else {
                return Err(crate::tr!(
                    "Formato JSON non valido per l'importazione di definizioni.",
                    "Invalid JSON format for importing definitions."
                )
                .to_string());
            };

        let now = chrono_now_ms();
        let mut drafts = Vec::new();

        for mut def in parsed_defs {
            // AUT-064: Import come bozza disattivata, revisione esplicita richiesta
            def.id = uuid_v4();
            def.revision = 0;
            def.state = "draft".to_string();
            def.created_at = now;
            def.updated_at = now;
            def.origin = "import".to_string();

            let draft = AutomationDraft {
                id: uuid_v4(),
                definition: def,
                base_revision: None,
                conversation: Vec::new(),
                created_at: now,
                updated_at: now,
                source: "import".to_string(),
            };

            self.storage.save_draft(&draft)?;
            drafts.push(draft);
        }

        self.emit_changed();
        Ok(drafts)
    }

    pub fn get_snapshot(&self) -> AutomationSnapshot {
        let mut errors = Vec::new();
        let obs_guard = self.observer.lock();
        if let Some(obs) = obs_guard.as_ref() {
            errors.extend(obs.monitoring_errors());
        }
        drop(obs_guard);

        let definitions = match self.storage.get_definitions() {
            Ok(d) => d,
            Err(e) => {
                errors.push(crate::tr!(
                    format!("Database definizioni non accessibile: {}", e),
                    format!("Definitions database not accessible: {}", e)
                ));
                Vec::new()
            }
        };
        let drafts = match self.storage.get_drafts() {
            Ok(d) => d,
            Err(e) => {
                errors.push(crate::tr!(
                    format!("Database bozze non accessibile: {}", e),
                    format!("Drafts database not accessible: {}", e)
                ));
                Vec::new()
            }
        };
        let runs = match self.storage.get_occurrences(50) {
            Ok(r) => r,
            Err(e) => {
                errors.push(crate::tr!(
                    format!("Database cronologia non accessibile: {}", e),
                    format!("History database not accessible: {}", e)
                ));
                Vec::new()
            }
        };
        let registered = match self.storage.get_registered_projects() {
            Ok(p) => p,
            Err(e) => {
                errors.push(crate::tr!(
                    format!("Database progetti registrati non accessibile: {}", e),
                    format!("Registered projects database not accessible: {}", e)
                ));
                Vec::new()
            }
        };
        let settings = self.storage.get_settings();

        let now = chrono_now_ms();
        let mut next_runs = HashMap::new();
        for def in &definitions {
            if def.state == "enabled" {
                let mut earliest: Option<i64> = None;
                for trig in &def.triggers {
                    if let Ok(occs) = calendar::next_occurrences(
                        trig,
                        &def.policy.timezone,
                        now,
                        1,
                        def.created_at,
                        None,
                    ) {
                        if let Some(&t) = occs.first() {
                            earliest = Some(earliest.map_or(t, |e| e.min(t)));
                        }
                    }
                }
                next_runs.insert(def.id.clone(), earliest);
            } else {
                next_runs.insert(def.id.clone(), None);
            }
        }

        AutomationSnapshot {
            definitions,
            drafts,
            runs,
            settings,
            projects: registered,
            monitoring_since: self.monitoring_since,
            errors,
            next_runs,
            project_requests: self.get_pending_project_requests(),
        }
    }

    fn resolve_targets(
        &self,
        targets: &AutomationTargets,
        observer: Option<&Observer>,
        original_instant_ms: i64,
        timezone: &str,
    ) -> Vec<ResolvedAutomationTarget> {
        let mut candidates = Vec::new();
        let registered = self.storage.get_registered_projects().unwrap_or_default();
        let ctx = self.context.read().clone();

        match targets.source.as_str() {
            "selected" => {
                for p_str in &targets.project_paths {
                    let p = Path::new(p_str);
                    let name = p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| p_str.clone());
                    candidates.push(ResolvedAutomationTarget {
                        key: p_str.clone(),
                        project_id: registered
                            .iter()
                            .find(|rp| rp.path == *p_str)
                            .map(|rp| rp.id.clone()),
                        path: p_str.clone(),
                        name,
                        kind: "project".to_string(),
                    });
                }
            }
            "open" => {
                for rp in &ctx.projects {
                    if rp.open {
                        candidates.push(ResolvedAutomationTarget {
                            key: rp.path.clone(),
                            project_id: Some(rp.id.clone()),
                            path: rp.path.clone(),
                            name: rp.name.clone(),
                            kind: "project".to_string(),
                        });
                    }
                }
            }
            "registered" => {
                for rp in &registered {
                    candidates.push(ResolvedAutomationTarget {
                        key: rp.path.clone(),
                        project_id: Some(rp.id.clone()),
                        path: rp.path.clone(),
                        name: rp.name.clone(),
                        kind: "project".to_string(),
                    });
                }
            }
            "studio" => {
                candidates.push(ResolvedAutomationTarget {
                    key: "studio".to_string(),
                    project_id: None,
                    path: std::env::current_dir()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_else(|_| ".".to_string()),
                    name: "OMP Studio".to_string(),
                    kind: "studio".to_string(),
                });
            }
            "directory" => {
                let dir_paths = if !targets.project_paths.is_empty() {
                    &targets.project_paths
                } else if !targets.cwd.is_empty() {
                    std::slice::from_ref(&targets.cwd)
                } else {
                    &targets.project_paths
                };
                for d in dir_paths {
                    let p = Path::new(d);
                    let name = p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| d.clone());
                    candidates.push(ResolvedAutomationTarget {
                        key: d.clone(),
                        project_id: None,
                        path: d.clone(),
                        name,
                        kind: "directory".to_string(),
                    });
                }
            }
            _ => {}
        }

        candidates.retain(|c| !targets.exclude_paths.iter().any(|ex| ex == &c.path));

        // Inclusione studio se richiesta
        if targets.include_studio && !candidates.iter().any(|c| c.kind == "studio") {
            candidates.push(ResolvedAutomationTarget {
                key: "studio".to_string(),
                project_id: None,
                path: std::env::current_dir()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|_| ".".to_string()),
                name: "OMP Studio".to_string(),
                kind: "studio".to_string(),
            });
        }

        // Applicazione filtri di target (AUT-007, AUT-073)
        if !targets.filters.is_empty() {
            candidates.retain(|c| {
                if c.kind != "project" {
                    return true;
                }
                for f in &targets.filters {
                    let passed = match f.kind.as_str() {
                        "dirty" => observer.and_then(|o| o.is_dirty(&c.path)).unwrap_or(false),
                        "activity" => {
                            let cutoff =
                                filter_period_cutoff(&f.period, original_instant_ms, timezone);
                            observer
                                .map(|o| o.has_local_activity(&c.path, cutoff))
                                .unwrap_or(false)
                        }
                        "commit" => {
                            let cutoff =
                                filter_period_cutoff(&f.period, original_instant_ms, timezone);
                            observer
                                .map(|o| o.has_commits_since(&c.path, cutoff, &f.authors))
                                .unwrap_or(false)
                        }
                        _ => true,
                    };
                    if !passed {
                        return false;
                    }
                }
                true
            });
        }

        candidates
    }

    fn send_notification(
        &self,
        automation_id: &str,
        automation_name: &str,
        title: &str,
        body: &str,
        issue_key: &str,
    ) {
        let now = chrono_now_ms();
        let mut history = self.notification_history.lock();
        let key = (automation_id.to_string(), issue_key.to_string());

        // Raggruppamento notifiche: max 1 notifica per regola ogni 5 minuti per lo stesso motivo (AUT-053, AUT-102)
        if let Some(&last) = history.get(&key) {
            if now - last < 5 * 60_000 {
                return;
            }
        }
        history.insert(key, now);

        let _ = self.app.emit(
            "automations://notification",
            serde_json::json!({
                "automationId": automation_id,
                "automationName": automation_name,
                "title": title,
                "body": body,
            }),
        );
    }

    fn emit_changed(&self) {
        let _ = self.app.emit("automations://changed", ());
        self.wake.notify();
    }

    pub fn storage(&self) -> &Storage {
        &self.storage
    }
}

/// Intervallo minimo fra la fine di un tick e l'inizio del successivo: gli
/// eventi file non devono moltiplicare i tick oltre la cadenza di prima.
const MIN_TICK_INTERVAL: Duration = Duration::from_secs(1);

fn remaining_tick_delay(last_finished: Option<Instant>, now: Instant) -> Duration {
    match last_finished {
        Some(finished) => MIN_TICK_INTERVAL.saturating_sub(now.saturating_duration_since(finished)),
        None => Duration::ZERO,
    }
}

/// Limite all'attesa del thread di tick quando esiste almeno una definizione
/// abilitata: un salto dell'orologio o una sospensione non devono rimandare
/// una scadenza calendariale di un'ora (PERF-020).
const MAX_WAIT_WITH_DEFINITIONS: Duration = Duration::from_secs(15);

fn cap_wait(computed: Duration, has_enabled_definitions: bool) -> Duration {
    if has_enabled_definitions && computed > MAX_WAIT_WITH_DEFINITIONS {
        MAX_WAIT_WITH_DEFINITIONS
    } else {
        computed
    }
}

fn filter_period_cutoff(period: &str, original_instant_ms: i64, timezone: &str) -> i64 {
    match period {
        "today" => {
            // AUT-073: riferito all'istante originale nel fuso della regola
            if let Ok(tz) = calendar::parse_timezone(timezone) {
                if let Some(dt) = chrono::DateTime::from_timestamp_millis(original_instant_ms) {
                    let local = dt.with_timezone(&tz);
                    if let Some(start_of_day) = local.date_naive().and_hms_opt(0, 0, 0) {
                        use chrono::TimeZone;
                        if let Some(sod_dt) = tz.from_local_datetime(&start_of_day).single() {
                            return sod_dt.timestamp_millis();
                        }
                    }
                }
            }
            (original_instant_ms / 86_400_000) * 86_400_000
        }
        "7d" => original_instant_ms - 7 * 86_400_000,
        _ => original_instant_ms - 86_400_000,
    }
}

pub fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| {
        crate::tr!(
            format!("Apertura file per hash: {}", e),
            format!("Opening file for hashing: {}", e)
        )
    })?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 8192];
    loop {
        let n = file.read(&mut buffer).map_err(|e| {
            crate::tr!(
                format!("Lettura file per hash: {}", e),
                format!("Reading file for hashing: {}", e)
            )
        })?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    let result = hasher.finalize();
    Ok(format!("{:x}", result))
}

pub fn current_platform() -> &'static str {
    #[cfg(target_os = "windows")]
    return "windows";
    #[cfg(target_os = "macos")]
    return "macos";
    #[cfg(target_os = "linux")]
    return "linux";
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    return "unknown";
}

pub fn normalize_project_path(path: &str) -> String {
    let normalized = path.replace('\\', "/");
    let trimmed = normalized.trim_end_matches('/');
    #[cfg(target_os = "windows")]
    {
        trimmed.to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        trimmed.to_string()
    }
}

/// Proprietario del segnaposto che una sessione interattiva (chat o terminale)
/// mette in `project_locks`: serve solo a tenere lo scheduler lontano dal
/// progetto mentre l'utente ci lavora.
const INTERACTIVE_LOCK_OWNER: &str = "interactive";

/// Dice se il proprietario di un lock rende il progetto occupato (AUT-042).
///
/// Il segnaposto interattivo non conta: e' l'utente stesso, e trattarlo come
/// automazione bloccava pull, salvataggi e cambi di branch con una chat aperta
/// sul progetto, senza alcuna automazione in esecuzione.
fn lock_owner_blocks(owner: &str, excluding_execution: Option<&str>) -> bool {
    owner != INTERACTIVE_LOCK_OWNER && Some(owner) != excluding_execution
}

/// Esito dell'ammissione di un comando di automazione (S9-01).
enum CommandAdmission {
    /// Policy script non soddisfatta con hash approvato: nessun lock preso.
    ScriptRejected(String),
    /// Progetto gia' occupato o in uso da una sessione interattiva.
    LockBusy,
    /// Ammessa: i lock sono acquisiti con esattamente queste chiavi.
    Admitted(Vec<String>),
}

/// Decide l'ammissione di un comando e, solo se ammesso, prende i lock.
///
/// L'ordine e' vincolante: la verifica della policy script viene prima
/// dell'acquisizione, cosi' un rifiuto non lascia il progetto occupato, e
/// l'acquisizione avviene una volta sola (S9-01). Le chiavi restituite sono
/// quelle da passare al rilascio (S9-02).
fn admit_command(
    locks: &Mutex<HashMap<String, String>>,
    keys: Vec<String>,
    exec_id: &str,
    busy_paths: &[String],
    script_error: Option<String>,
) -> CommandAdmission {
    if let Some(error) = script_error {
        return CommandAdmission::ScriptRejected(error);
    }
    if try_acquire_lock_keys(locks, &keys, exec_id, busy_paths) {
        CommandAdmission::Admitted(keys)
    } else {
        CommandAdmission::LockBusy
    }
}

/// Acquisizione all-or-none delle chiavi di progetto (AUT-042, AUT-012).
///
/// Vive fuori da `Engine` perche' e' l'unico pezzo di logica dei lock che si puo'
/// provare senza un `AppHandle`: i test verificano che le chiavi inserite siano
/// esattamente quelle che il rilascio rimuove (S9-01, S9-02).
fn try_acquire_lock_keys(
    locks: &Mutex<HashMap<String, String>>,
    keys: &[String],
    exec_id: &str,
    busy_paths: &[String],
) -> bool {
    let mut guard = locks.lock();
    for key in keys {
        if guard.contains_key(key)
            || busy_paths
                .iter()
                .any(|bp| normalize_project_path(bp) == *key)
        {
            return false;
        }
    }

    for key in keys {
        guard.insert(key.clone(), exec_id.to_string());
    }
    true
}

/// Un vincolo di ramo ammette l'avvio solo con un ramo leggibile e presente
/// nell'elenco; l'assenza di lettura non diventa un permesso (AUT-022, AUT-032).
fn branch_constraint_matches(branches: &[String], current: Option<&str>) -> bool {
    if branches.is_empty() {
        return true;
    }
    match current {
        Some(curr) => branches.iter().any(|b| b == curr),
        None => false,
    }
}

/// Un'occorrenza nasce da un avvio manuale esplicito dell'utente (`run_now`):
/// quello puo' partire anche se la regola non e' abilitata (AUT-068).
fn occurrence_is_manual_run(occ: &AutomationOccurrence) -> bool {
    occ.reasons
        .iter()
        .any(|event| event.kind == "manual" && event.origin.as_deref() == Some("interactive"))
}

/// Il dispatch rilegge la definizione: deve esistere ed essere abilitata,
/// salvo l'avvio manuale esplicito (AUT-068, AUT-046).
fn dispatch_definition_allows(
    definition: Option<&AutomationDefinition>,
    occ: &AutomationOccurrence,
) -> bool {
    if occurrence_is_manual_run(occ) {
        return true;
    }
    matches!(definition, Some(def) if def.state == "enabled")
}

/// Segna come interrotte le esecuzioni in attesa di un'occorrenza, gia'
/// avviata o meno, fermo restando cio' che e' gia' in corso (AUT-068).
fn interrupt_waiting_executions_in(occ: &mut AutomationOccurrence, reason: &str) -> bool {
    let mut changed = false;
    if occ.state == "waiting" {
        occ.state = "interrupted".to_string();
        changed = true;
    }
    for exec in &mut occ.executions {
        if exec.state == "waiting" {
            exec.state = "interrupted".to_string();
            exec.reason = Some(reason.to_string());
            changed = true;
        }
    }
    if changed && !occ.executions.is_empty() {
        occ.recompute_state();
    }
    changed
}

/// Segna come interrotte le esecuzioni in attesa di tutte le occorrenze di
/// una definizione disattivata, archiviata o eliminata (AUT-068). Restituisce
/// gli id delle occorrenze modificate, da salvare. Estratta dal comando
/// `automations_set_state` per poterla provare senza `AppHandle`.
pub(crate) fn interrupt_pending_occurrences(
    runs: &mut [AutomationOccurrence],
    automation_id: &str,
) -> Vec<String> {
    let reason = crate::tr!(
        "Automazione disattivata, archiviata o eliminata",
        "Automation disabled, archived or deleted"
    );
    let mut changed = Vec::new();
    for r in runs.iter_mut() {
        if r.automation_id != automation_id {
            continue;
        }
        if interrupt_waiting_executions_in(r, reason) {
            changed.push(r.id.clone());
        }
    }
    changed
}

#[cfg(test)]
fn release_lock_keys(locks: &Mutex<HashMap<String, String>>, keys: &[String]) {
    let mut guard = locks.lock();
    for key in keys {
        guard.remove(key);
    }
}

/// Rilascia solo le chiavi ancora intestate a questa esecuzione: se nel
/// frattempo il progetto e' passato a un'altra esecuzione, il suo lock resta.
/// Serve al thread del comando, che chiude per ultimo e puo' arrivare in ritardo
/// rispetto a un annullamento gia' registrato altrove.
fn release_owned_lock_keys(
    locks: &Mutex<HashMap<String, String>>,
    keys: &[String],
    exec_id: &str,
) {
    let mut guard = locks.lock();
    for key in keys {
        if guard.get(key).is_some_and(|owner| owner == exec_id) {
            guard.remove(key);
        }
    }
}

/// Regola di ammissione di un titolo AI (AUT-041 rivisto il 2026-10-30).
///
/// Gli agenti interattivi non contano: un titolo e' una sola chiamata breve a
/// un modello leggero, e con due corsie al lavoro, la situazione normale, il
/// cap agenti lo teneva in attesa finche' una non si fermava. Restano i titoli
/// seriali, la precedenza delle automazioni AI personali e il loro cap.
fn title_slot_admissible(
    active_ai: usize,
    active_titles: usize,
    automation_waiting: bool,
) -> bool {
    if active_titles > 0 || automation_waiting {
        return false;
    }
    let global_ai_cap = AUTOMATION_GLOBAL_AI_CAP;
    active_ai + active_titles < global_ai_cap
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intervallo_minimo_fra_due_tick() {
        let base = Instant::now();
        assert_eq!(remaining_tick_delay(None, base), Duration::ZERO);
        assert_eq!(
            remaining_tick_delay(Some(base), base + Duration::from_millis(300)),
            Duration::from_millis(700)
        );
        assert_eq!(
            remaining_tick_delay(Some(base), base + Duration::from_secs(2)),
            Duration::ZERO
        );
    }

    #[test]
    fn attesa_limitata_con_definizioni_abilitate() {
        let hour = Duration::from_secs(3600);
        assert_eq!(cap_wait(hour, true), MAX_WAIT_WITH_DEFINITIONS);
        assert_eq!(cap_wait(hour, false), hour);
        let short = Duration::from_secs(5);
        assert_eq!(cap_wait(short, true), short);
    }

    #[test]
    fn titolo_ammesso_senza_altri_titoli() {
        assert!(title_slot_admissible(0, 0, false));
    }

    #[test]
    fn titoli_seriali_e_dopo_le_automazioni_ai() {
        assert!(!title_slot_admissible(0, 1, false));
        assert!(!title_slot_admissible(0, 0, true));
        assert!(!title_slot_admissible(2, 0, false));
        assert!(title_slot_admissible(1, 0, false));
    }

    #[test]
    fn segnaposto_interattivo_non_occupa_il_progetto() {
        assert!(!lock_owner_blocks(INTERACTIVE_LOCK_OWNER, None));
        assert!(!lock_owner_blocks(INTERACTIVE_LOCK_OWNER, Some("exec-1")));
    }

    #[test]
    fn esecuzione_automazione_occupa_tranne_per_se_stessa() {
        assert!(lock_owner_blocks("exec-1", None));
        assert!(lock_owner_blocks("exec-1", Some("exec-2")));
        assert!(!lock_owner_blocks("exec-1", Some("exec-1")));
    }

    fn chiavi(paths: &[&str]) -> Vec<String> {
        paths.iter().map(|p| p.to_string()).collect()
    }

    #[test]
    fn rifiuto_della_policy_script_non_lascia_il_progetto_occupato() {
        // S9-01: la review fallita non deve acquisire il lock, altrimenti il
        // progetto resta bloccato per tutta la sessione.
        let locks: Mutex<HashMap<String, String>> = Mutex::new(HashMap::new());
        let esito = admit_command(
            &locks,
            chiavi(&["c:/repo"]),
            "exec-1",
            &[],
            Some("script modificato".to_string()),
        );
        assert!(matches!(esito, CommandAdmission::ScriptRejected(_)));
        assert!(locks.lock().is_empty(), "nessun lock dopo il rifiuto");
    }

    #[test]
    fn ammissione_acquisisce_e_il_rilascio_usa_le_stesse_chiavi() {
        // S9-02: rilasciare le chiavi dell'acquisizione svuota il registro anche
        // quando percorso canonico e percorso del target sono diversi.
        let locks: Mutex<HashMap<String, String>> = Mutex::new(HashMap::new());
        let esito = admit_command(
            &locks,
            chiavi(&["c:/repo", "c:/repo/sotto"]),
            "exec-1",
            &[],
            None,
        );
        let CommandAdmission::Admitted(acquisite) = esito else {
            panic!("ammissione attesa");
        };
        assert_eq!(locks.lock().len(), 2, "entrambe le chiavi sono occupate");

        release_lock_keys(&locks, &acquisite);
        assert!(locks.lock().is_empty(), "il progetto torna libero");
    }

    #[test]
    fn progetto_occupato_non_viene_riassegnato() {
        // Due comandi dello stesso tick sullo stesso progetto: il secondo trova
        // il lock del primo (AUT-042) e non deve contarli entrambi (S9-07).
        let locks: Mutex<HashMap<String, String>> = Mutex::new(HashMap::new());
        let keys = chiavi(&["c:/repo"]);
        assert!(try_acquire_lock_keys(&locks, &keys, "exec-1", &[]));
        assert!(!try_acquire_lock_keys(&locks, &keys, "exec-2", &[]));
        assert_eq!(
            locks.lock().get("c:/repo").map(String::as_str),
            Some("exec-1")
        );
    }

    #[test]
    fn percorso_occupato_da_una_sessione_interattiva_blocca() {
        let locks: Mutex<HashMap<String, String>> = Mutex::new(HashMap::new());
        let keys = chiavi(&["c:/repo"]);
        assert!(!try_acquire_lock_keys(
            &locks,
            &keys,
            "exec-1",
            &["c:/repo/".to_string()]
        ));
        assert!(locks.lock().is_empty());
    }

    #[test]
    fn un_rilascio_in_ritardo_non_toglie_il_lock_a_un_altra_esecuzione() {
        // Il thread del comando chiude per ultimo: se nel frattempo il progetto
        // e' passato a un'altra esecuzione, il suo lock deve restare (S9-02).
        let locks: Mutex<HashMap<String, String>> = Mutex::new(HashMap::new());
        let keys = chiavi(&["c:/repo"]);
        assert!(try_acquire_lock_keys(&locks, &keys, "exec-1", &[]));
        release_lock_keys(&locks, &keys);
        assert!(try_acquire_lock_keys(&locks, &keys, "exec-2", &[]));

        release_owned_lock_keys(&locks, &keys, "exec-1");
        assert_eq!(
            locks.lock().get("c:/repo").map(String::as_str),
            Some("exec-2"),
            "il lock della nuova esecuzione resta"
        );
    }

    fn definition(id: &str, triggers: &str, project_paths: &str) -> AutomationDefinition {
        serde_json::from_str(&format!(
            r#"{{"id":"{id}","revision":1,"name":"{id}","state":"enabled",
            "action":{{"kind":"prompt","prompt":"x"}},
            "targets":{{"source":"selected","projectPaths":{project_paths}}},
            "triggers":{triggers},"policy":{{"timezone":"Europe/Rome"}},
            "createdAt":0,"updatedAt":0}}"#
        ))
        .unwrap()
    }

    fn agent_event(kind: &str, project: &str) -> AutomationEvent {
        AutomationEvent {
            kind: kind.to_string(),
            at: 0,
            project_path: Some(project.to_string()),
            paths: Vec::new(),
            branch: None,
            commit: None,
            origin: Some("interactive".to_string()),
            detail: None,
        }
    }

    #[test]
    fn evento_agente_accoda_solo_le_definizioni_col_suo_trigger_e_progetto() {
        let mut disabled = definition("spenta", r#"[{"id":"t","kind":"agentFinished"}]"#, "[]");
        disabled.state = "disabled".to_string();
        let definitions = vec![
            definition(
                "calendario",
                r#"[{"id":"t","kind":"calendar","time":"09:00"}]"#,
                "[]",
            ),
            definition(
                "altro-progetto",
                r#"[{"id":"t","kind":"agentFinished"}]"#,
                r#"["C:/repo/altro"]"#,
            ),
            definition("errori", r#"[{"id":"t","kind":"agentError"}]"#, "[]"),
            disabled,
            definition(
                "giusta",
                r#"[{"id":"t","kind":"agentFinished"}]"#,
                r#"["C:/repo/studio"]"#,
            ),
            definition(
                "ogni-progetto",
                r#"[{"id":"t","kind":"agentFinished"}]"#,
                "[]",
            ),
        ];
        let event = agent_event("agentFinished", "C:/repo/studio");
        let ids: Vec<&str> = definitions_for_event(&definitions, &event)
            .map(|d| d.id.as_str())
            .collect();
        assert_eq!(ids, ["giusta", "ogni-progetto"]);
    }

    #[test]
    fn disattivare_la_regola_annulla_le_esecuzioni_in_attesa() {
        let execution = |id: &str, state: &str| AutomationExecution {
            id: id.to_string(),
            run_id: "run-a".to_string(),
            targets: Vec::new(),
            state: state.to_string(),
            reason: None,
            started_at: (state == "running").then_some(1),
            finished_at: None,
            exit_code: None,
            model: None,
            session_id: None,
            result: None,
            question: None,
            output_truncated: false,
            active_duration_ms: 0,
            active_since: None,
            human_deadline: None,
        };
        let mut runs = vec![AutomationOccurrence {
            id: "run-a".to_string(),
            automation_id: "auto-1".to_string(),
            revision: 1,
            name: "auto".to_string(),
            scheduled_at: 1,
            created_at: 1,
            deadline: 0,
            state: "running".to_string(),
            reasons: Vec::new(),
            targets: Vec::new(),
            executions: vec![
                execution("exec-a", "running"),
                execution("exec-b", "waiting"),
            ],
            definition: definition("auto-1", "[]", "[]"),
            acknowledged: false,
            requires_review: false,
        }];

        let changed = interrupt_pending_occurrences(&mut runs, "auto-1");
        assert_eq!(changed, vec!["run-a".to_string()]);
        assert_eq!(
            runs[0].executions[0].state, "running",
            "l'esecuzione gia' attiva resta visibile (AUT-068)"
        );
        assert_eq!(
            runs[0].executions[1].state, "interrupted",
            "disattivare la regola deve annullare l'esecuzione in attesa dentro un'occorrenza gia' running"
        );
        assert!(runs[0].executions[1].reason.is_some());
    }

    #[test]
    fn eliminare_la_regola_annulla_occorrenze_ed_esecuzioni_in_attesa() {
        let mut runs = vec![
            AutomationOccurrence {
                id: "run-attesa".to_string(),
                automation_id: "auto-1".to_string(),
                revision: 1,
                name: "auto".to_string(),
                scheduled_at: 2,
                created_at: 2,
                deadline: 0,
                state: "waiting".to_string(),
                reasons: Vec::new(),
                targets: Vec::new(),
                executions: vec![AutomationExecution {
                    id: "exec-attesa".to_string(),
                    run_id: "run-attesa".to_string(),
                    targets: Vec::new(),
                    state: "waiting".to_string(),
                    reason: None,
                    started_at: None,
                    finished_at: None,
                    exit_code: None,
                    model: None,
                    session_id: None,
                    result: None,
                    question: None,
                    output_truncated: false,
                    active_duration_ms: 0,
                    active_since: None,
                    human_deadline: None,
                }],
                definition: definition("auto-1", "[]", "[]"),
                acknowledged: false,
                requires_review: false,
            },
            AutomationOccurrence {
                id: "run-altra".to_string(),
                automation_id: "auto-2".to_string(),
                revision: 1,
                name: "altra".to_string(),
                scheduled_at: 3,
                created_at: 3,
                deadline: 0,
                state: "waiting".to_string(),
                reasons: Vec::new(),
                targets: Vec::new(),
                executions: Vec::new(),
                definition: definition("auto-2", "[]", "[]"),
                acknowledged: false,
                requires_review: false,
            },
        ];

        let changed = interrupt_pending_occurrences(&mut runs, "auto-1");
        assert_eq!(changed, vec!["run-attesa".to_string()]);
        assert_eq!(runs[0].state, "interrupted");
        assert_eq!(runs[0].executions[0].state, "interrupted");
        assert!(runs[0].executions[0].reason.is_some());
        assert_eq!(runs[1].state, "waiting", "le occorrenze di altre regole restano");
    }

    #[test]
    fn il_dispatch_richiede_una_definizione_attiva_tranne_l_avvio_manuale() {
        let mut def = definition("auto-1", "[]", "[]");
        let mut occ = AutomationOccurrence {
            id: "run-1".to_string(),
            automation_id: "auto-1".to_string(),
            revision: 1,
            name: "auto".to_string(),
            scheduled_at: 1,
            created_at: 1,
            deadline: 0,
            state: "waiting".to_string(),
            reasons: Vec::new(),
            targets: Vec::new(),
            executions: Vec::new(),
            definition: def.clone(),
            acknowledged: false,
            requires_review: false,
        };
        assert!(dispatch_definition_allows(Some(&def), &occ));
        assert!(!dispatch_definition_allows(None, &occ));
        def.state = "disabled".to_string();
        assert!(!dispatch_definition_allows(Some(&def), &occ));
        def.state = "suspended".to_string();
        assert!(!dispatch_definition_allows(Some(&def), &occ));

        occ.reasons.push(AutomationEvent {
            kind: "manual".to_string(),
            at: 1,
            project_path: None,
            paths: Vec::new(),
            branch: None,
            commit: None,
            origin: Some("interactive".to_string()),
            detail: None,
        });
        assert!(
            dispatch_definition_allows(Some(&def), &occ),
            "l'avvio manuale esplicito non dipende dallo stato della regola"
        );
        assert!(dispatch_definition_allows(None, &occ));
    }

    #[test]
    fn il_vincolo_di_ramo_fallisce_chiuso_senza_lettura() {
        let main = vec!["main".to_string()];
        assert!(branch_constraint_matches(&main, Some("main")));
        assert!(!branch_constraint_matches(&main, Some("dev")));
        assert!(
            !branch_constraint_matches(&main, None),
            "un ramo illeggibile non deve ammettere l'esecuzione"
        );
        assert!(branch_constraint_matches(&[], None));
    }
}
