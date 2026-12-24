//! Osservatore nativo degli eventi di progetto, filesystem e Git per OMP Studio.
//! Implementa la specifica AUT-004, AUT-007, AUT-008, AUT-013, AUT-016, AUT-017, AUT-018, AUT-075, AUT-095.
//!
//! Fornisce a NativeCore il rilevamento in tempo reale di:
//! - Modifiche file ricorsive su radici approvate (notify) con filtri glob e quiete configurabile;
//! - Transizioni Git locali (commit, cambio branch, dirty, clean) senza interazioni remote;
//! - Protezione da symlink escape e percorsi di rete non supportati;
//! - Soppressione percorsi attivi e riallineamento anti-autociclo;
//! - Tracciamento dell'attività locale per i filtri di ammissione.

use super::model::{AutomationDefinition, AutomationEvent, AutomationProject};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};

/// Callback che sveglia il motore quando arriva un evento o un risultato git (PERF-020).
pub(crate) type WakeFn = Arc<dyn Fn() + Send + Sync>;

/// Lavoro affidato all'unico worker Git persistente (PERF-020).
struct GitJob {
    project_path: PathBuf,
    last_commit: Option<String>,
    generation: u64,
}

/// Intervallo di polling Git di sicurezza ridotto a 1 minuto (quando non vi sono eventi filesystem su .git o in worktree con gitdir esterno).
const GIT_POLL_INTERVAL_MS: i64 = 60_000;

/// Timeout massimo per un singolo comando Git locale in lettura.
const GIT_COMMAND_TIMEOUT: Duration = Duration::from_millis(2000);

/// Preset predefiniti di esclusione (AUT-095): modificabili o sovrascrivibili via trigger.
const DEFAULT_EXCLUDE_PATTERNS: &[&str] = &[
    "**/.git/**",
    "**/node_modules/**",
    ".git/**",
    "node_modules/**",
    ".git",
    "node_modules",
];

/// Stato interno per il debounce e raggruppamento delle modifiche file (AUT-018).
#[derive(Debug, Clone)]
struct PendingFileBurst {
    definition_id: String,
    project_path: Option<String>,
    first_event_at_ms: i64,
    last_event_at_ms: i64,
    paths: HashSet<String>,
    changes: HashSet<String>,
    quiet_ms: i64,
    max_wait_ms: i64,
}

/// Stato Git memorizzato per singolo progetto per tracciare transizioni ed evitare replay.
#[derive(Debug, Clone)]
struct ProjectGitState {
    last_commit: Option<String>,
    last_branch: Option<String>,
    last_is_dirty: Option<bool>,
    baseline_initialized: bool,
    in_flight: bool,
    needs_check: bool,
    last_poll_ms: i64,
    /// Cambia quando l'osservazione riparte: i risultati in volo piu' vecchi
    /// vengono scartati invece di ripristinare la baseline vecchia (PERF-020).
    generation: u64,
}

/// Esito di una lettura Git in background per evitare blocchi dell'engine (AUT-013).
#[derive(Debug)]
struct GitPollResult {
    project_path: PathBuf,
    commit: Option<String>,
    branch: Option<String>,
    is_dirty: bool,
    commit_msg: Option<String>,
    error: Option<String>,
    generation: u64,
}

/// Metadati di una radice approvata e monitorata dal file watcher.
#[derive(Debug, Clone)]
struct WatchedRoot {
    raw_path: PathBuf,
    canonical_path: PathBuf,
}

/// Evento osservato dal motore nativo, opzionalmente attribuito a una specifica definizione (AUT-004, AUT-018).
#[derive(Debug, Clone)]
pub struct ObservedAutomationEvent {
    pub automation_id: Option<String>,
    pub event: AutomationEvent,
}

/// Osservatore principale di eventi filesystem, Git e attività per il motore di automazioni.
pub struct Observer {
    watcher: Option<RecommendedWatcher>,
    file_rx: Receiver<Result<notify::Event, notify::Error>>,
    git_tx: Sender<GitPollResult>,
    git_rx: Receiver<GitPollResult>,
    /// Canale verso l'unico worker Git, creato al primo bisogno (PERF-020).
    git_jobs: Option<Sender<GitJob>>,
    /// Progetti richiesti dalle definizioni abilitate con trigger Git (PERF-020).
    git_observed: HashSet<PathBuf>,
    waker_slot: Arc<StdMutex<Option<WakeFn>>>,
    watched_roots: HashMap<PathBuf, WatchedRoot>,
    git_states: HashMap<PathBuf, ProjectGitState>,
    activity_ledger: HashMap<PathBuf, i64>,
    suppressed_paths: HashSet<PathBuf>,
    known_projects: HashMap<String, AutomationProject>,
    definitions: Vec<AutomationDefinition>,
    pending_file_bursts: HashMap<String, PendingFileBurst>,
    queued_lifecycle_events: Vec<ObservedAutomationEvent>,
    studio_started_emitted: bool,
    errors: HashSet<String>,
    #[cfg(test)]
    git_dispatched: usize,
}
impl Observer {
    /// Inizializza un nuovo Observer configurando i canali asincroni e il watcher di sistema.
    pub fn new() -> Self {
        let (file_tx, file_rx) = channel();
        let mut errors = HashSet::new();
        let waker_slot: Arc<StdMutex<Option<WakeFn>>> = Arc::new(StdMutex::new(None));
        let waker_for_watcher = Arc::clone(&waker_slot);

        let watcher =
            match notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
                // Linux inotify notifica anche gli ACCESSI in lettura: `git status`
                // apre `.git` e senza questo filtro si riattivava da solo in loop.
                if let Ok(event) = &res {
                    if is_access_event(&event.kind) {
                        return;
                    }
                }
                let _ = file_tx.send(res);
                // Sveglia subito il motore: senza, l'evento resterebbe nel canale
                // fino alla scadenza del prossimo timer (PERF-020).
                let waker = waker_for_watcher
                    .lock()
                    .ok()
                    .and_then(|slot| slot.clone());
                if let Some(wake) = waker {
                    wake();
                }
            }) {
                Ok(w) => Some(w),
                Err(e) => {
                    errors.insert(crate::tr!(
                        format!("Inizializzazione watcher filesystem fallita: {e}"),
                        format!("Filesystem watcher initialization failed: {e}")
                    ));
                    None
                }
            };

        let (git_tx, git_rx) = channel();

        Self {
            watcher,
            file_rx,
            git_tx,
            git_rx,
            git_jobs: None,
            git_observed: HashSet::new(),
            waker_slot,
            watched_roots: HashMap::new(),
            git_states: HashMap::new(),
            activity_ledger: HashMap::new(),
            suppressed_paths: HashSet::new(),
            known_projects: HashMap::new(),
            definitions: Vec::new(),
            pending_file_bursts: HashMap::new(),
            queued_lifecycle_events: Vec::new(),
            studio_started_emitted: false,
            errors,
            #[cfg(test)]
            git_dispatched: 0,
        }
    }

    /// Registra la funzione con cui svegliare il motore a eventi o risultati Git.
    pub(crate) fn set_waker(&mut self, waker: WakeFn) {
        if let Ok(mut slot) = self.waker_slot.lock() {
            *slot = Some(waker);
        }
    }

    #[cfg(test)]
    pub fn dispatched_git_checks(&self) -> usize {
        self.git_dispatched
    }

    /// Aggiorna l'insieme dei progetti, definizioni attive e percorsi soppressi.
    /// Riallinea i watcher approvati, gestisce l'apertura progetti e previene cicli.
    pub fn update(
        &mut self,
        projects: &[AutomationProject],
        definitions: &[AutomationDefinition],
        suppressed_paths: &[String],
    ) {
        // 1. Aggiorna i percorsi soppressi correnti e riallinea quelli rilasciati (AUT-017)
        let new_suppressed: HashSet<PathBuf> = suppressed_paths.iter().map(PathBuf::from).collect();
        for previously_suppressed in &self.suppressed_paths {
            if !new_suppressed.contains(previously_suppressed) {
                // Percorso appena uscito dalla soppressione: riallinea il baseline per non generare eventi sui suoi output
                if let Some(git_state) = self.git_states.get_mut(previously_suppressed) {
                    git_state.needs_check = true;
                    git_state.baseline_initialized = false;
                }
            }
        }
        self.suppressed_paths = new_suppressed;

        // 2. Rileva apertura progetti per il trigger 'projectOpened'
        let mut current_known = HashMap::new();
        for proj in projects {
            let path_buf = PathBuf::from(&proj.path);
            let was_open = self
                .known_projects
                .get(&proj.id)
                .map(|p| p.open)
                .unwrap_or(false);
            if proj.open && !was_open {
                // Progetto appena aperto: emetti se vi sono definizioni interessate
                for def in definitions {
                    if def.state != "enabled" {
                        continue;
                    }
                    for trig in &def.triggers {
                        if trig.kind == "projectOpened"
                            && definition_targets_project(def, &proj.path)
                        {
                            self.queued_lifecycle_events.push(ObservedAutomationEvent {
                                automation_id: Some(def.id.clone()),
                                event: AutomationEvent {
                                    kind: "projectOpened".to_string(),
                                    at: now_millis(),
                                    project_path: Some(proj.path.clone()),
                                    paths: vec![],
                                    branch: None,
                                    commit: None,
                                    origin: Some("interactive".to_string()),
                                    detail: Some(crate::tr!(
                                        format!("Apertura del progetto {}", proj.name),
                                        format!("Project {} opened", proj.name)
                                    )),
                                },
                            });
                        }
                    }
                }
            }
            current_known.insert(proj.id.clone(), proj.clone());

            // Assicura la presenza nello stato Git
                self.git_states
                .entry(path_buf)
                .or_insert_with(|| ProjectGitState {
                    last_commit: None,
                    last_branch: None,
                    last_is_dirty: None,
                    baseline_initialized: false,
                    in_flight: false,
                    needs_check: true,
                    last_poll_ms: 0,
                    generation: 0,
                });
        }
        self.known_projects = current_known;

        // 3. Salva le definizioni abilitate e pulisci burst obsoleti
        self.definitions = definitions
            .iter()
            .filter(|d| d.state == "enabled")
            .cloned()
            .collect();

        let active_def_ids: HashSet<String> =
            self.definitions.iter().map(|d| d.id.clone()).collect();
        self.pending_file_bursts
            .retain(|_k, burst| active_def_ids.contains(&burst.definition_id));

        // PERF-020: si osservano solo i progetti chiesti da definizioni git
        // attive; senza definizioni git non si avvia alcun processo.
        let mut git_observed = HashSet::new();
        for def in &self.definitions {
            let has_git_trigger = def.triggers.iter().any(|trig| {
                matches!(
                    trig.kind.as_str(),
                    "gitCommit" | "gitBranch" | "gitDirty" | "gitClean"
                )
            });
            // Un filtro `activity` si alimenta anche dalle transizioni dirty
            // del polling git: senza trigger git/file va comunque osservato.
            let has_activity_filter = def
                .targets
                .filters
                .iter()
                .any(|filter| filter.kind == "activity");
            if !has_git_trigger && !has_activity_filter {
                continue;
            }
            if def.targets.project_paths.is_empty() {
                for p in projects {
                    git_observed.insert(PathBuf::from(&p.path));
                }
            } else {
                for p in projects {
                    let project_norm = super::engine::normalize_project_path(&p.path);
                    if def
                        .targets
                        .project_paths
                        .iter()
                        .any(|tp| super::engine::normalize_project_path(tp) == project_norm)
                    {
                        git_observed.insert(PathBuf::from(&p.path));
                    }
                }
            }
        }
        // Se un progetto smette di essere osservato, la sua vecchia baseline
        // non vale piu': al prossimo riavvio si riparte da zero e i risultati
        // ancora in volo vengono scartati (PERF-020).
        let ended: Vec<PathBuf> = self
            .git_observed
            .difference(&git_observed)
            .cloned()
            .collect();
        for path in ended {
            if let Some(state) = self.git_states.get_mut(&path) {
                reset_git_state(state);
            }
        }
        self.git_observed = git_observed;

        // 4. Calcola le radici locali approvate da monitorare
        let mut required_roots: HashSet<PathBuf> = HashSet::new();

        for def in &self.definitions {
            for trig in &def.triggers {
                if trig.kind == "file" {
                    if !trig.roots.is_empty() {
                        for r in &trig.roots {
                            required_roots.insert(PathBuf::from(r));
                        }
                    } else if !def.targets.project_paths.is_empty() {
                        for p in &def.targets.project_paths {
                            required_roots.insert(PathBuf::from(p));
                        }
                    } else {
                        for p in projects {
                            required_roots.insert(PathBuf::from(&p.path));
                        }
                    }
                }
            }
        }
        required_roots.extend(self.git_observed.iter().cloned());

        self.synchronize_watched_roots(required_roots);
    }

    /// Raccoglie ed emette gli eventi pronti nell'istante temporale specificato.
    /// Non blocca indefinitamente il thread chiamante.
    pub fn poll(&mut self, now_ms: i64) -> Vec<ObservedAutomationEvent> {
        let mut emitted_events = Vec::new();

        // 1. Emetti 'studioStarted' al primo tick se presente
        if !self.studio_started_emitted {
            self.studio_started_emitted = true;
            for def in &self.definitions {
                for trig in &def.triggers {
                    if trig.kind == "studioStarted" {
                        emitted_events.push(ObservedAutomationEvent {
                            automation_id: Some(def.id.clone()),
                            event: AutomationEvent {
                                kind: "studioStarted".to_string(),
                                at: now_ms,
                                project_path: None,
                                paths: vec![],
                                branch: None,
                                commit: None,
                                origin: Some("interactive".to_string()),
                                detail: Some(
                                    crate::tr!(
                                        "Avvio della sessione di OMP Studio",
                                        "OMP Studio session started"
                                    )
                                    .to_string(),
                                ),
                            },
                        });
                    }
                }
            }
        }

        // 2. Accoda eventi di ciclo di vita raccolti durante l'update
        emitted_events.append(&mut self.queued_lifecycle_events);

        // 3. Elabora eventi filesystem pendenti dal canale notify
        self.drain_filesystem_events(now_ms);

        // 4. Elabora i risultati dei controlli Git asincroni completati
        self.drain_git_results(now_ms, &mut emitted_events);

        // 5. Pianifica nuovi controlli Git se necessari
        self.schedule_git_checks(now_ms);

        // 6. Rilascia i burst di file che hanno raggiunto la quiete o il tempo massimo di attesa (AUT-018)
        self.flush_file_bursts(now_ms, &mut emitted_events);

        emitted_events
    }

    /// Verifica lo stato dirty attuale di un progetto monitorato (AUT-007).
    pub fn is_dirty(&self, project_path: &str) -> Option<bool> {
        let p = Path::new(project_path);
        if let Some(state) = self.git_states.get(p) {
            if let Some(dirty) = state.last_is_dirty {
                return Some(dirty);
            }
        }

        // Se non ancora pronto, effettua una verifica bounded diretta
        if p.exists() && !is_network_path(p) {
            if let Ok(out) =
                run_git_bounded(p, &["status", "--porcelain"], Duration::from_millis(1500))
            {
                if out.status.success() {
                    let s = String::from_utf8_lossy(&out.stdout);
                    let dirty = s.lines().any(|l| !l.trim().is_empty());
                    return Some(dirty);
                }
            }
        }
        None
    }

    /// Determina se vi e' stata attivita' locale nel progetto dal momento `since_ms` (AUT-007).
    /// Il lavoro gia' committato non scompare dal filtro attivita'.
    pub fn has_local_activity(&self, project_path: &str, since_ms: i64) -> bool {
        let p = Path::new(project_path);
        if let Some(&activity_time) = self.activity_ledger.get(p) {
            if activity_time >= since_ms {
                return true;
            }
        }

        // Controlla anche la presenza di commit locali recenti nel periodo
        self.has_commits_since(project_path, since_ms, &[])
    }

    /// Verifica la presenza di commit locali dal momento `since_ms`, con eventuale filtro autori (AUT-007).
    pub fn has_commits_since(&self, project_path: &str, since_ms: i64, authors: &[String]) -> bool {
        let p = Path::new(project_path);
        if !p.exists() || is_network_path(p) {
            return false;
        }

        let since_secs = (since_ms / 1000).max(0);
        let since_arg = format!("--since={since_secs}");
        let args = ["log", &since_arg, "--format=%an"];

        let output = match run_git_bounded(p, &args, GIT_COMMAND_TIMEOUT) {
            Ok(out) if out.status.success() => out,
            _ => return false,
        };

        let stdout = String::from_utf8_lossy(&output.stdout);
        let commit_authors: Vec<&str> = stdout
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();

        if commit_authors.is_empty() {
            return false;
        }

        if authors.is_empty() {
            return true;
        }

        for ca in commit_authors {
            for a in authors {
                if ca.eq_ignore_ascii_case(a.trim()) {
                    return true;
                }
            }
        }

        false
    }

    /// Restituisce la lista degli errori correnti di monitoraggio (AUT-075).
    pub fn monitoring_errors(&self) -> Vec<String> {
        let mut errs: Vec<String> = self.errors.iter().cloned().collect();
        errs.sort();
        errs
    }

    /// Rimuove la soppressione su un percorso e riallinea il baseline senza generare falsi eventi (AUT-017).
    pub fn clear_suppression(&mut self, path: &str) {
        let p = PathBuf::from(path);
        self.suppressed_paths.remove(&p);

        if let Some(state) = self.git_states.get_mut(&p) {
            state.baseline_initialized = false;
            state.in_flight = false;
            state.needs_check = true;
            state.last_poll_ms = 0;
        }

        // Elimina eventuali burst parziali registrati sul percorso soppresso
        self.pending_file_bursts.retain(|_k, burst| {
            if let Some(proj) = &burst.project_path {
                proj != path
            } else {
                true
            }
        });
    }

    /// Restituisce il branch attualmente noto per il progetto.
    pub fn current_branch(&self, project_path: &str) -> Option<String> {
        self.git_states
            .get(Path::new(project_path))
            .and_then(|s| s.last_branch.clone())
    }

    /// Legge il branch al momento dell'ammissione senza dipendere dal polling
    /// Git (PERF-020): le automazioni a calendario con vincolo di ramo non
    /// hanno necessariamente un trigger git.
    pub fn current_branch_now(&self, project_path: &str) -> Option<String> {
        branch_at(project_path)
    }

    /// Restituisce l'hash del commit attualmente noto per il progetto.
    pub fn current_commit(&self, project_path: &str) -> Option<String> {
        self.git_states
            .get(Path::new(project_path))
            .and_then(|s| s.last_commit.clone())
    }

    // --- Helper interni ---

    /// Sincronizza i percorsi osservati da notify con l'insieme approvato corrente.
    fn synchronize_watched_roots(&mut self, required_roots: HashSet<PathBuf>) {
        let watcher = match self.watcher.as_mut() {
            Some(w) => w,
            None => return,
        };

        // Rimuovi radici non piu' richieste
        let current_roots: Vec<PathBuf> = self.watched_roots.keys().cloned().collect();
        for r in current_roots {
            if !required_roots.contains(&r) {
                let _ = watcher.unwatch(&r);
                self.watched_roots.remove(&r);
            }
        }

        // Aggiungi nuove radici validate
        for r in required_roots {
            if self.watched_roots.contains_key(&r) {
                continue;
            }

            // Escludi cartelle di rete (AUT-016)
            if is_network_path(&r) {
                self.errors.insert(crate::tr!(
                    format!(
                        "Cartella di rete non supportata come sorgente eventi: {}",
                        r.display()
                    ),
                    format!(
                        "Network folder not supported as an event source: {}",
                        r.display()
                    )
                ));
                continue;
            }

            if !r.exists() {
                self.errors.insert(crate::tr!(
                    format!("Percorso approvato non trovato su disco: {}", r.display()),
                    format!("Approved path not found on disk: {}", r.display())
                ));
                continue;
            }

            let canonical = match std::fs::canonicalize(&r) {
                Ok(c) => c,
                Err(e) => {
                    self.errors.insert(crate::tr!(
                        format!("Risoluzione canonica di {} fallita: {e}", r.display()),
                        format!("Canonical resolution of {} failed: {e}", r.display())
                    ));
                    continue;
                }
            };

            match watcher.watch(&r, RecursiveMode::Recursive) {
                Ok(_) => {
                    self.watched_roots.insert(
                        r.clone(),
                        WatchedRoot {
                            raw_path: r,
                            canonical_path: canonical,
                        },
                    );
                }
                Err(e) => {
                    self.errors.insert(crate::tr!(
                        format!("Avvio monitoraggio su {} fallito: {e}", r.display()),
                        format!("Starting watch on {} failed: {e}", r.display())
                    ));
                }
            }
        }
    }

    /// Drena e analizza gli eventi dal file watcher.
    fn drain_filesystem_events(&mut self, now_ms: i64) {
        while let Ok(msg) = self.file_rx.try_recv() {
            let event = match msg {
                Ok(ev) => ev,
                Err(e) => {
                    self.errors.insert(crate::tr!(
                        format!("Errore dal watcher di sistema: {e}"),
                        format!("Error from the system watcher: {e}")
                    ));
                    continue;
                }
            };

            if is_access_event(&event.kind) {
                continue;
            }
            let change_type = classify_notify_kind(&event.kind);

            for path in event.paths {
                // Escludi percorsi di rete o soppressi (AUT-017)
                if is_network_path(&path) || is_path_suppressed(&path, &self.suppressed_paths) {
                    continue;
                }

                // Trova la radice approvata di appartenenza
                let root_entry = self.watched_roots.values().find(|entry| {
                    path.starts_with(&entry.raw_path) || path.starts_with(&entry.canonical_path)
                });

                let root = match root_entry {
                    Some(r) => r,
                    None => continue,
                };

                // Protezione contro symlink escape (AUT-095)
                if check_symlink_escape(&path, &root.canonical_path, &root.raw_path) {
                    continue;
                }

                let norm_rel = calculate_relative_path(&path, &root.raw_path);

                // Se la modifica e' interna a .git, risveglia il controllo Git per il progetto senza emettere eventi file
                if is_git_internal_path(&norm_rel) {
                    if let Some(git_state) = self.git_states.get_mut(&root.raw_path) {
                        git_state.needs_check = true;
                    }
                    continue;
                }

                // Aggiorna l'attivita' locale rilevata sul progetto (AUT-007)
                self.activity_ledger.insert(root.raw_path.clone(), now_ms);

                // Distribuisci l'evento ai trigger file compatibili delle definizioni abilitate
                for def in &self.definitions {
                    for trig in &def.triggers {
                        if trig.kind != "file" {
                            continue;
                        }

                        // Se il trigger specifica radici esplicite (anche esterne autorizzate), verifica corrispondenza
                        let matches_scope = if !trig.roots.is_empty() {
                            trig.roots.iter().any(|r| {
                                normalize_path_for_compare(Path::new(r))
                                    == normalize_path_for_compare(&root.raw_path)
                            })
                        } else {
                            definition_targets_project(def, &root.raw_path.to_string_lossy())
                        };

                        if !matches_scope {
                            continue;
                        }

                        // Verifica filtro change tipo (create, modify, remove)
                        if !trig.changes.is_empty()
                            && !trig.changes.iter().any(|c| c == change_type)
                        {
                            continue;
                        }

                        // Verifica pattern di esclusione (AUT-095)
                        let is_excluded = if trig.exclude_patterns.is_empty() {
                            matches_any_pattern(&norm_rel, DEFAULT_EXCLUDE_PATTERNS)
                        } else {
                            trig.exclude_patterns
                                .iter()
                                .any(|pat| glob_match(pat, &norm_rel))
                        };

                        if is_excluded {
                            continue;
                        }

                        // Verifica pattern di inclusione
                        if !trig.include_patterns.is_empty() {
                            let is_included = trig
                                .include_patterns
                                .iter()
                                .any(|pat| glob_match(pat, &norm_rel));
                            if !is_included {
                                continue;
                            }
                        }

                        // Registra o accoda nel burst di eventi pendenti per applicare quiete e max wait (AUT-018)
                        let burst_key =
                            format!("{}:{}:{}", def.id, trig.id, root.raw_path.display());
                        let quiet_ms = (def.policy.file_quiet_seconds as i64 * 1000).max(500);
                        let max_wait_ms =
                            (def.policy.file_max_wait_seconds as i64 * 1000).max(quiet_ms);

                        let burst =
                            self.pending_file_bursts
                                .entry(burst_key)
                                .or_insert_with(|| PendingFileBurst {
                                    definition_id: def.id.clone(),
                                    project_path: Some(root.raw_path.to_string_lossy().to_string()),
                                    first_event_at_ms: now_ms,
                                    last_event_at_ms: now_ms,
                                    paths: HashSet::new(),
                                    changes: HashSet::new(),
                                    quiet_ms,
                                    max_wait_ms,
                                });

                        burst.last_event_at_ms = now_ms;
                        burst.paths.insert(norm_rel.clone());
                        burst.changes.insert(change_type.to_string());
                    }
                }
            }
        }
    }

    /// Elabora i risultati dei controlli Git asincroni.
    fn drain_git_results(
        &mut self,
        now_ms: i64,
        emitted_events: &mut Vec<ObservedAutomationEvent>,
    ) {
        while let Ok(res) = self.git_rx.try_recv() {
            let state = match self.git_states.get_mut(&res.project_path) {
                Some(s) => s,
                None => continue,
            };
            // Risultato di un'osservazione chiusa nel frattempo: scartato.
            if state.generation != res.generation {
                continue;
            }

            state.in_flight = false;

            if let Some(err) = res.error {
                self.errors.insert(crate::tr!(
                    format!("Git check {} fallito: {err}", res.project_path.display()),
                    format!("Git check {} failed: {err}", res.project_path.display())
                ));
                continue;
            }

            // Se il progetto e' soppresso (esecuzioni automazione attive), riallinea silenziosamente (AUT-017)
            if is_path_suppressed(&res.project_path, &self.suppressed_paths) {
                state.last_commit = res.commit;
                state.last_branch = res.branch;
                state.last_is_dirty = Some(res.is_dirty);
                continue;
            }

            // Baseline iniziale all'avvio: nessun replay di eventi avvenuti mentre l'app era spenta (AUT-075)
            if !state.baseline_initialized {
                state.last_commit = res.commit;
                state.last_branch = res.branch;
                state.last_is_dirty = Some(res.is_dirty);
                state.baseline_initialized = true;
                continue;
            }

            let proj_path_str = res.project_path.to_string_lossy().to_string();

            // 1. Nuovo commit locale (AUT-013) - emesso globalmente per il progetto (None)
            if let (Some(new_c), Some(old_c)) = (&res.commit, &state.last_commit) {
                if new_c != old_c && !new_c.is_empty() {
                    self.activity_ledger
                        .insert(res.project_path.clone(), now_ms);

                    emitted_events.push(ObservedAutomationEvent {
                        automation_id: None,
                        event: AutomationEvent {
                            kind: "gitCommit".to_string(),
                            at: now_ms,
                            project_path: Some(proj_path_str.clone()),
                            paths: vec![],
                            branch: res.branch.clone(),
                            commit: Some(new_c.clone()),
                            origin: Some("external".to_string()),
                            detail: res.commit_msg.clone(),
                        },
                    });
                }
            }

            // 2. Cambio branch (AUT-013) - emesso globalmente per il progetto (None)
            if let (Some(new_b), Some(old_b)) = (&res.branch, &state.last_branch) {
                if new_b != old_b && !new_b.is_empty() {
                    self.activity_ledger
                        .insert(res.project_path.clone(), now_ms);

                    emitted_events.push(ObservedAutomationEvent {
                        automation_id: None,
                        event: AutomationEvent {
                            kind: "gitBranch".to_string(),
                            at: now_ms,
                            project_path: Some(proj_path_str.clone()),
                            paths: vec![],
                            branch: Some(new_b.clone()),
                            commit: res.commit.clone(),
                            origin: Some("external".to_string()),
                            detail: Some(crate::tr!(
                                format!("Cambio branch verso {new_b}"),
                                format!("Branch switched to {new_b}")
                            )),
                        },
                    });
                }
            }

            // 3. Transizioni dirty / clean (AUT-013) - emesse globalmente per il progetto (None)
            if let Some(old_dirty) = state.last_is_dirty {
                if old_dirty != res.is_dirty {
                    self.activity_ledger
                        .insert(res.project_path.clone(), now_ms);

                    let trig_kind = if res.is_dirty { "gitDirty" } else { "gitClean" };
                    let detail_msg = if res.is_dirty {
                        crate::tr!(
                            "Modifiche non salvate rilevate nel working tree",
                            "Uncommitted changes detected in the working tree"
                        )
                    } else {
                        crate::tr!(
                            "Working tree ritornato allo stato pulito",
                            "Working tree back to a clean state"
                        )
                    };

                    emitted_events.push(ObservedAutomationEvent {
                        automation_id: None,
                        event: AutomationEvent {
                            kind: trig_kind.to_string(),
                            at: now_ms,
                            project_path: Some(proj_path_str.clone()),
                            paths: vec![],
                            branch: res.branch.clone(),
                            commit: res.commit.clone(),
                            origin: Some("external".to_string()),
                            detail: Some(detail_msg.to_string()),
                        },
                    });
                }
            }

            state.last_commit = res.commit;
            state.last_branch = res.branch;
            state.last_is_dirty = Some(res.is_dirty);
        }
    }

    /// Avvia letture Git sull'unico worker persistente per i progetti osservati.
    fn schedule_git_checks(&mut self, now_ms: i64) {
        let observed: Vec<PathBuf> = self.git_observed.iter().cloned().collect();
        for path in observed {
            let job = {
                let Some(state) = self.git_states.get_mut(&path) else {
                    continue;
                };
                if state.in_flight {
                    continue;
                }
                let interval_elapsed = now_ms - state.last_poll_ms >= GIT_POLL_INTERVAL_MS;
                if !(state.needs_check || interval_elapsed) {
                    continue;
                }
                GitJob {
                    project_path: path.clone(),
                    last_commit: state.last_commit.clone(),
                    generation: state.generation,
                }
            };

            self.ensure_git_worker();
            let send_result = match &self.git_jobs {
                Some(tx) => tx.send(job).map_err(|_| {
                    crate::tr!(
                        "Worker Git non disponibile",
                        "Git worker is not available"
                    )
                    .to_string()
                }),
                None => Err(crate::tr!(
                    "Worker Git non avviato",
                    "Git worker could not start"
                )
                .to_string()),
            };
            match send_result {
                Ok(()) => {
                    crate::git_state::note_spawn();
                    if let Some(state) = self.git_states.get_mut(&path) {
                        state.in_flight = true;
                        state.last_poll_ms = now_ms;
                        // Azzerato al lancio: un evento .git arrivato durante il
                        // controllo resta cosi' come richiesta di un altro giro.
                        state.needs_check = false;
                    }
                    #[cfg(test)]
                    {
                        self.git_dispatched += 1;
                    }
                }
                Err(error) => {
                    if let Some(state) = self.git_states.get_mut(&path) {
                        state.in_flight = false;
                        state.last_poll_ms = now_ms;
                        state.needs_check = false;
                    }
                    self.errors.insert(crate::tr!(
                        format!("Avvio controllo Git fallito: {error}"),
                        format!("Starting the Git check failed: {error}")
                    ));
                }
            }
        }
    }

    /// Avvia una sola volta il worker Git persistente (PERF-020).
    fn ensure_git_worker(&mut self) {
        if self.git_jobs.is_some() {
            return;
        }
        let (jobs_tx, jobs_rx) = channel::<GitJob>();
        let result_tx = self.git_tx.clone();
        let waker_slot = Arc::clone(&self.waker_slot);
        let spawned = std::thread::Builder::new()
            .name("omp-git-observer".to_string())
            .spawn(move || {
                while let Ok(job) = jobs_rx.recv() {
                    let result = check_git_project(
                        &job.project_path,
                        job.last_commit.as_deref(),
                        job.generation,
                    );
                    let _ = result_tx.send(result);
                    let waker = waker_slot.lock().ok().and_then(|slot| slot.clone());
                    if let Some(wake) = waker {
                        wake();
                    }
                }
            });
        match spawned {
            Ok(_) => self.git_jobs = Some(jobs_tx),
            Err(e) => {
                self.errors.insert(crate::tr!(
                    format!("Creazione worker Git fallita: {e}"),
                    format!("Creating the Git worker thread failed: {e}")
                ));
            }
        }
    }

    /// Prossima scadenza dell'osservatore (controlli Git e burst file) per il risveglio (PERF-020).
    pub fn next_wake_ms(&self, now_ms: i64) -> Option<i64> {
        let mut next: Option<i64> = None;
        let mut consider = |instant: i64| {
            next = Some(next.map_or(instant, |current| current.min(instant)));
        };
        for path in &self.git_observed {
            let Some(state) = self.git_states.get(path) else {
                continue;
            };
            if state.in_flight {
                continue;
            }
            let due = state.last_poll_ms + GIT_POLL_INTERVAL_MS;
            consider(if state.needs_check { now_ms } else { due });
        }
        for burst in self.pending_file_bursts.values() {
            let quiet_due = burst.last_event_at_ms + burst.quiet_ms;
            let max_due = burst.first_event_at_ms + burst.max_wait_ms;
            consider(quiet_due.min(max_due));
        }
        next
    }

    /// Rilascia gli eventi file pendenti che hanno concluso la quiete o superato il tempo massimo di attesa.
    fn flush_file_bursts(
        &mut self,
        now_ms: i64,
        emitted_events: &mut Vec<ObservedAutomationEvent>,
    ) {
        let mut ready_keys = Vec::new();

        for (key, burst) in &self.pending_file_bursts {
            let quiet_elapsed = now_ms - burst.last_event_at_ms >= burst.quiet_ms;
            let max_wait_elapsed = now_ms - burst.first_event_at_ms >= burst.max_wait_ms;

            if quiet_elapsed || max_wait_elapsed {
                ready_keys.push(key.clone());
            }
        }

        for key in ready_keys {
            if let Some(burst) = self.pending_file_bursts.remove(&key) {
                let mut sorted_paths: Vec<String> = burst.paths.into_iter().collect();
                sorted_paths.sort();

                let count = sorted_paths.len();
                let detail = if count == 1 {
                    crate::tr!(
                        format!("Rilevata modifica sul file {}", sorted_paths[0]),
                        format!("Change detected in file {}", sorted_paths[0])
                    )
                } else {
                    crate::tr!(
                        format!("Rilevate modifiche raggruppate su {count} file"),
                        format!("Grouped changes detected in {count} files")
                    )
                };

                emitted_events.push(ObservedAutomationEvent {
                    automation_id: Some(burst.definition_id),
                    event: AutomationEvent {
                        kind: "file".to_string(),
                        at: burst.first_event_at_ms,
                        project_path: burst.project_path,
                        paths: sorted_paths,
                        branch: None,
                        commit: None,
                        origin: Some("external".to_string()),
                        detail: Some(detail),
                    },
                });
            }
        }
    }
}

impl Default for Observer {
    fn default() -> Self {
        Self::new()
    }
}

/// Azzera un'osservazione Git per far ripartire la baseline da zero (PERF-020).
fn reset_git_state(state: &mut ProjectGitState) {
    state.last_commit = None;
    state.last_branch = None;
    state.last_is_dirty = None;
    state.baseline_initialized = false;
    state.in_flight = false;
    state.needs_check = true;
    state.last_poll_ms = 0;
    state.generation = state.generation.wrapping_add(1);
}

/// Branch corrente in sola lettura, in-process con gix e ripiego CLI bounded.
fn branch_at(project_path: &str) -> Option<String> {
    let path = Path::new(project_path);
    if !path.exists() || is_network_path(path) {
        return None;
    }
    if let Some(branch) = crate::git_read::head_branch(path) {
        if branch.is_empty() || branch == "HEAD" {
            return None;
        }
        return Some(branch);
    }
    match run_git_bounded(
        path,
        &["rev-parse", "--abbrev-ref", "HEAD"],
        Duration::from_millis(1500),
    ) {
        Ok(out) if out.status.success() => {
            let branch = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if branch.is_empty() || branch == "HEAD" {
                None
            } else {
                Some(branch)
            }
        }
        _ => None,
    }
}

// --- Funzioni di utilità e controlli di sicurezza ---

/// Determina se un percorso risiede su una condivisione di rete (AUT-016).
fn is_network_path(p: &Path) -> bool {
    let s = p.to_string_lossy();
    s.starts_with(r"\\") || s.starts_with("//") || s.starts_with(r"\\?\UNC\")
}

/// Rileva se un symlink o giunzione punta all'esterno della radice approvata (AUT-095).
fn check_symlink_escape(path: &Path, canonical_root: &Path, raw_root: &Path) -> bool {
    if let Ok(canon) = std::fs::canonicalize(path) {
        if !canon.starts_with(canonical_root) {
            return true;
        }
    } else if !path.starts_with(raw_root) {
        return true;
    }
    false
}

/// Normalizza il percorso relativo eliminando separatori iniziali e uniformando a '/'.
fn calculate_relative_path(path: &Path, root: &Path) -> String {
    let rel = path.strip_prefix(root).unwrap_or(path);
    rel.to_string_lossy()
        .replace('\\', "/")
        .trim_start_matches('/')
        .to_string()
}

/// Rileva se il percorso e' interno alla directory di controllo versione .git.
fn is_git_internal_path(rel_path: &str) -> bool {
    rel_path == ".git"
        || rel_path.starts_with(".git/")
        || rel_path.contains("/.git/")
        || rel_path.ends_with("/.git")
}

/// Verifica se un percorso e' attualmente soppresso per prevenire auto-attivazioni (AUT-017).
fn is_path_suppressed(path: &Path, suppressed: &HashSet<PathBuf>) -> bool {
    if suppressed.is_empty() {
        return false;
    }
    let norm = normalize_path_for_compare(path);
    for s in suppressed {
        let s_norm = normalize_path_for_compare(s);
        if norm == s_norm
            || norm.starts_with(&format!("{s_norm}/"))
            || s_norm.starts_with(&format!("{norm}/"))
        {
            return true;
        }
    }
    false
}

/// Normalizzazione per confronto (case-insensitive su Windows).
fn normalize_path_for_compare(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    #[cfg(target_os = "windows")]
    {
        s.to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        s
    }
}

/// Gli accessi in lettura non sono modifiche: inotify li emette anche quando
/// `git status` apre `.git`, cosa che riattiverebbe il polling in loop.
fn is_access_event(kind: &EventKind) -> bool {
    matches!(kind, EventKind::Access(_))
}

/// Classifica il tipo di modifica dal notify::EventKind.
fn classify_notify_kind(kind: &EventKind) -> &'static str {
    match kind {
        EventKind::Create(_) => "create",
        EventKind::Modify(_) => "modify",
        EventKind::Remove(_) => "remove",
        _ => "modify",
    }
}

/// Verifica se una definizione si applica a un dato percorso di progetto.
fn definition_targets_project(def: &AutomationDefinition, project_path: &str) -> bool {
    let norm_proj = normalize_path_for_compare(Path::new(project_path));

    for ex in &def.targets.exclude_paths {
        if normalize_path_for_compare(Path::new(ex)) == norm_proj {
            return false;
        }
    }

    if !def.targets.project_paths.is_empty() {
        return def
            .targets
            .project_paths
            .iter()
            .any(|p| normalize_path_for_compare(Path::new(p)) == norm_proj);
    }

    true
}

/// Restituisce il timestamp unix corrente in millisecondi.
fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// --- Esecuzione comandi Git sicura e bounded (AUT-013) ---

/// Esegue un comando Git in sola lettura con timeout rigoroso, senza shell o PowerShell.
fn run_git_bounded(
    cwd: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<std::process::Output, String> {
    crate::git_state::note_spawn();
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = crate::git_env::command(cwd);
    cmd.args(args);
    crate::git_env::no_prompt_at_all(&mut cmd);
    crate::git_env::english(&mut cmd);
    if matches!(args.first().copied(), Some("status" | "log")) {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }

    let mut child = cmd
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| {
            crate::tr!(
                format!("Avvio di git fallito in {}: {e}", cwd.display()),
                format!("Starting git failed in {}: {e}", cwd.display())
            )
        })?;

    // Le pipe vanno lette mentre il figlio lavora: con stdout oltre il buffer
    // (~64 KB, es. status porcelain v2) il figlio si bloccherebbe in scrittura
    // fino al timeout.
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();
    let stdout_reader = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        if let Some(pipe) = stdout_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buffer);
        }
        buffer
    });
    let stderr_reader = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        if let Some(pipe) = stderr_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buffer);
        }
        buffer
    });

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let stdout = stdout_reader.join().unwrap_or_default();
                let stderr = stderr_reader.join().unwrap_or_default();
                return Ok(std::process::Output {
                    status,
                    stdout,
                    stderr,
                });
            }
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_reader.join();
                    let _ = stderr_reader.join();
                    return Err(crate::tr!(
                        format!("Timeout su git {:?}", args),
                        format!("Timeout on git {:?}", args)
                    ));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout_reader.join();
                let _ = stderr_reader.join();
                return Err(crate::tr!(
                    format!("Errore nel monitoraggio del processo git: {e}"),
                    format!("Error monitoring the git process: {e}")
                ));
            }
        }
    }
}

/// Estrae commit, branch e stato dirty da `git status --porcelain=v2 --branch -z`.
fn parse_status_v2(stdout: &[u8]) -> (Option<String>, Option<String>, bool) {
    let mut commit = None;
    let mut head: Option<String> = None;
    let mut dirty = false;
    for record in stdout.split(|byte| *byte == 0) {
        if record.is_empty() {
            continue;
        }
        if let Some(rest) = record.strip_prefix(b"# branch.oid ") {
            let value = String::from_utf8_lossy(rest).trim().to_string();
            if !value.is_empty() && value != "(initial)" {
                commit = Some(value);
            }
            continue;
        }
        if let Some(rest) = record.strip_prefix(b"# branch.head ") {
            head = Some(String::from_utf8_lossy(rest).trim().to_string());
            continue;
        }
        if record.starts_with(b"#") {
            continue;
        }
        dirty = true;
    }
    // Stessa semantica di `rev-parse --abbrev-ref HEAD`: staccato, sconosciuto
    // o repository senza commit non hanno un branch corrente.
    let branch = match head.as_deref() {
        Some("(detached)") | Some("(unknown)") | Some("") | None => None,
        Some(_) if commit.is_none() => None,
        Some(name) => Some(name.to_string()),
    };
    (commit, branch, dirty)
}

/// Ispezione completa ma veloce dello stato locale Git di un progetto.
/// PERF-020: un solo `status --porcelain=v2 --branch -z` e `log -1` solo se
/// l'HEAD e' cambiato rispetto all'ultima osservazione.
fn check_git_project(
    project_path: &Path,
    previous_commit: Option<&str>,
    generation: u64,
) -> GitPollResult {
    let (commit, branch, is_dirty, status_err) = match run_git_bounded(
        project_path,
        &["status", "--porcelain=v2", "--branch", "-z"],
        GIT_COMMAND_TIMEOUT,
    ) {
        Ok(out) if out.status.success() => {
            let (commit, branch, dirty) = parse_status_v2(&out.stdout);
            (commit, branch, dirty, None)
        }
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            (None, None, false, Some(err))
        }
        Err(e) => (None, None, false, Some(e)),
    };

    let commit_msg = if previous_commit.is_some()
        && commit.is_some()
        && commit.as_deref() != previous_commit
    {
        // Con scadenza: l'unico worker non puo' restare bloccato su log.
        match run_git_bounded(
            project_path,
            &["log", "-1", "--format=%s"],
            GIT_COMMAND_TIMEOUT,
        ) {
            Ok(out) if out.status.success() => {
                let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                (!text.is_empty()).then_some(text)
            }
            _ => None,
        }
    } else {
        None
    };

    GitPollResult {
        project_path: project_path.to_path_buf(),
        commit,
        branch,
        is_dirty,
        commit_msg,
        error: status_err,
        generation,
    }
}

// --- Matching pattern Glob autonomo e robusto (AUT-095) ---

/// Verifica se un percorso soddisfa almeno uno dei pattern forniti.
fn matches_any_pattern(path: &str, patterns: &[&str]) -> bool {
    patterns.iter().any(|pat| glob_match(pat, path))
}

/// Motore glob ricorsivo per '*' (singolo segmento), '**' (segmenti multipli) e '?'.
pub fn glob_match(pattern: &str, path: &str) -> bool {
    let p_norm = path.replace('\\', "/").trim_matches('/').to_string();
    let pat_norm = pattern.replace('\\', "/").trim_matches('/').to_string();

    #[cfg(target_os = "windows")]
    let (p_norm, pat_norm) = (p_norm.to_lowercase(), pat_norm.to_lowercase());

    // Se il pattern non contiene '/' ed e' semplice (es. "*.ts" o "README.md"), verifica l'ultimo segmento
    if !pat_norm.contains('/') && pat_norm != "**" {
        let last_segment = p_norm.rsplit('/').next().unwrap_or(&p_norm);
        return match_wildcard(pat_norm.as_bytes(), last_segment.as_bytes());
    }

    let pat_segs: Vec<&str> = pat_norm.split('/').filter(|s| !s.is_empty()).collect();
    let text_segs: Vec<&str> = p_norm.split('/').filter(|s| !s.is_empty()).collect();

    match_segments(&pat_segs, &text_segs)
}

/// Confronto ricorsivo per segmenti di percorso.
fn match_segments(pat_segs: &[&str], text_segs: &[&str]) -> bool {
    if pat_segs.is_empty() {
        return text_segs.is_empty();
    }

    if pat_segs[0] == "**" {
        for i in 0..=text_segs.len() {
            if match_segments(&pat_segs[1..], &text_segs[i..]) {
                return true;
            }
        }
        return false;
    }

    if text_segs.is_empty() {
        return false;
    }

    if match_wildcard(pat_segs[0].as_bytes(), text_segs[0].as_bytes()) {
        return match_segments(&pat_segs[1..], &text_segs[1..]);
    }

    false
}

/// Wildcard matcher standard per singolo segmento di caratteri.
fn match_wildcard(pat: &[u8], text: &[u8]) -> bool {
    let mut p = 0;
    let mut t = 0;
    let mut star_p = None;
    let mut star_t = None;

    while t < text.len() {
        if p < pat.len() && (pat[p] == text[t] || pat[p] == b'?') {
            p += 1;
            t += 1;
        } else if p < pat.len() && pat[p] == b'*' {
            star_p = Some(p);
            p += 1;
            star_t = Some(t);
        } else if let (Some(sp), Some(st)) = (star_p, star_t) {
            p = sp + 1;
            t = st + 1;
            star_t = Some(t);
        } else {
            return false;
        }
    }

    while p < pat.len() && pat[p] == b'*' {
        p += 1;
    }

    p == pat.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git_in(cwd: &Path, args: &[&str]) -> String {
        let mut command = std::process::Command::new("git");
        command.current_dir(cwd).args(args);
        crate::git_env::sanitize(&mut command);
        let output = command.output().expect("git disponibile nei test");
        assert!(
            output.status.success(),
            "git {:?}: {}",
            args,
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    fn temp_repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "omp-events-{}-{}-{}",
            name,
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        git_in(&dir, &["init", "-q"]);
        git_in(&dir, &["config", "user.email", "test@example.invalid"]);
        git_in(&dir, &["config", "user.name", "Test"]);
        std::fs::write(dir.join("a.txt"), "uno\n").unwrap();
        git_in(&dir, &["add", "a.txt"]);
        git_in(&dir, &["commit", "-q", "-m", "uno"]);
        dir
    }

    fn git_definition(project_path: &str) -> AutomationDefinition {
        serde_json::from_value(serde_json::json!({
            "id": "g",
            "revision": 1,
            "name": "g",
            "state": "enabled",
            "action": { "kind": "prompt", "prompt": "x" },
            "targets": { "source": "selected", "projectPaths": [project_path] },
            "triggers": [{ "id": "t", "kind": "gitCommit" }],
            "policy": { "timezone": "UTC" },
            "createdAt": 0,
            "updatedAt": 0
        }))
        .unwrap()
    }

    fn poll_until(
        observer: &mut Observer,
        timeout_ms: u64,
        mut ready: impl FnMut(&Observer) -> bool,
    ) -> Vec<ObservedAutomationEvent> {
        let mut events = Vec::new();
        let deadline = Instant::now() + Duration::from_millis(timeout_ms);
        loop {
            events.extend(observer.poll(now_millis()));
            if ready(observer) {
                return events;
            }
            assert!(Instant::now() < deadline, "timeout in attesa del controllo git");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn senza_definizioni_git_non_avvia_processi() {
        let mut observer = Observer::new();
        let projects = vec![AutomationProject {
            id: "perf020".to_string(),
            path: "/cartella/fittizia/perf020".to_string(),
            name: "perf020".to_string(),
            open: true,
            workspace_paths: Vec::new(),
        }];
        let baseline = crate::git_state::spawn_count();
        observer.update(&projects, &[], &[]);
        let _ = observer.poll(1_000);
        let _ = observer.poll(61_000);
        std::thread::sleep(Duration::from_millis(20));
        assert_eq!(observer.dispatched_git_checks(), 0);
        assert_eq!(
            crate::git_state::spawn_count(),
            baseline,
            "a riposo senza definizioni git non parte alcun processo"
        );
    }

    #[test]
    fn eventi_di_accesso_ignorati() {
        assert!(is_access_event(&EventKind::Access(
            notify::event::AccessKind::Any
        )));
        assert!(!is_access_event(&EventKind::Modify(
            notify::event::ModifyKind::Any
        )));
    }

    #[test]
    fn filtro_activity_osserva_il_progetto_senza_trigger_git() {
        let project_path = "/cartella/fittizia/activity".to_string();
        let projects = vec![AutomationProject {
            id: "p".to_string(),
            path: project_path.clone(),
            name: "p".to_string(),
            open: true,
            workspace_paths: Vec::new(),
        }];
        let definition: AutomationDefinition = serde_json::from_value(serde_json::json!({
            "id": "cal",
            "revision": 1,
            "name": "cal",
            "state": "enabled",
            "action": { "kind": "prompt", "prompt": "x" },
            "targets": {
                "source": "selected",
                "projectPaths": [project_path],
                "filters": [{ "kind": "activity", "period": "today" }]
            },
            "triggers": [{ "id": "t", "kind": "daily", "time": "09:00" }],
            "policy": { "timezone": "UTC" },
            "createdAt": 0,
            "updatedAt": 0
        }))
        .unwrap();
        let mut observer = Observer::new();
        observer.update(&projects, &[definition], &[]);
        let _ = observer.poll(now_millis());
        assert_eq!(
            observer.dispatched_git_checks(),
            1,
            "il progetto con filtro activity viene osservato"
        );
    }

    #[test]
    fn ramo_letto_al_momento_senza_polling_git() {
        let dir = temp_repo("branch");
        let project_path = dir.to_string_lossy().to_string();
        let initial = git_in(&dir, &["branch", "--show-current"]);
        let projects = vec![AutomationProject {
            id: "p".to_string(),
            path: project_path.clone(),
            name: "p".to_string(),
            open: true,
            workspace_paths: Vec::new(),
        }];
        let mut observer = Observer::new();
        observer.update(&projects, &[], &[]);
        assert_eq!(observer.current_branch(&project_path), None);
        assert_eq!(observer.current_branch_now(&project_path), Some(initial));
        git_in(&dir, &["checkout", "-q", "-b", "alt"]);
        assert_eq!(
            observer.current_branch_now(&project_path),
            Some("alt".to_string())
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn status_oltre_la_pipe_non_scade() {
        let dir = temp_repo("pipe");
        for index in 0..1_600 {
            let name = format!("file-{index:05}-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.txt");
            std::fs::write(dir.join(name), "x").unwrap();
        }
        let output = run_git_bounded(
            &dir,
            &["status", "--porcelain=v2", "--branch", "-z"],
            Duration::from_secs(5),
        )
        .expect("git status non deve scadere leggendo stdout");
        assert!(output.status.success());
        assert!(
            output.stdout.len() > 64 * 1024,
            "output atteso oltre 64 KB, ricevuti {}",
            output.stdout.len()
        );
        let (_, _, dirty) = parse_status_v2(&output.stdout);
        assert!(dirty);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn riavvio_osservazione_git_riparte_da_baseline_e_scarta_in_volo() {
        let dir = temp_repo("baseline");
        let project_path = dir.to_string_lossy().to_string();
        let projects = vec![AutomationProject {
            id: "p".to_string(),
            path: project_path.clone(),
            name: "p".to_string(),
            open: true,
            workspace_paths: Vec::new(),
        }];
        let definition = git_definition(&project_path);
        let mut observer = Observer::new();

        // Un risultato in volo all'uscita dall'osservazione non deve
        // ripristinare la baseline vecchia.
        observer.update(&projects, std::slice::from_ref(&definition), &[]);
        let _ = observer.poll(now_millis());
        observer.update(&projects, &[], &[]);
        std::thread::sleep(Duration::from_millis(120));
        let _ = observer.poll(now_millis());
        assert_eq!(
            observer.current_commit(&project_path),
            None,
            "risultato in volo scartato dopo la fine dell'osservazione"
        );

        // Prima osservazione dopo la riabilitazione: baseline, nessun replay.
        observer.update(&projects, std::slice::from_ref(&definition), &[]);
        let events = poll_until(&mut observer, 3_000, |obs| {
            obs.current_commit(&project_path).is_some()
        });
        assert!(events.iter().all(|event| event.event.kind != "gitCommit"));
        observer.update(&projects, &[], &[]);
        std::fs::write(dir.join("b.txt"), "due\n").unwrap();
        git_in(&dir, &["add", "b.txt"]);
        git_in(&dir, &["commit", "-q", "-m", "due"]);
        observer.update(&projects, std::slice::from_ref(&definition), &[]);
        let events = poll_until(&mut observer, 3_000, |obs| {
            obs.current_commit(&project_path).is_some()
        });
        assert!(
            events.iter().all(|event| event.event.kind != "gitCommit"),
            "nessun evento retroattivo contro una baseline precedente"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
