//! Stato Git per repository, aggiornato da eventi (PF-G1, PF-G2, PF-Q1).
//!
//! Un solo stato per repository invece di quattro letture indipendenti (barra
//! superiore, pannello Git, albero file, statistiche del diff): la lettura
//! combinata costa quattro processi, viene condivisa da tutti i chiamanti nello
//! stesso istante (single-flight), resta in cache finche' il watcher non vede
//! un cambiamento e ha una generazione numerata.
//!
//! Il watcher osserva la cartella Git risolta (HEAD, index, refs/**, packed-refs,
//! MERGE_HEAD, rebase-*) e l'albero di lavoro (saltando i percorsi ignorati da
//! `.gitignore`, come `file_watch.rs` salta i file che nessuno guarda). Un
//! cambiamento, dopo 200 ms di quiete, invalida lo stato ed emette
//! `git://state` con `{ root, generation }`: i poll del frontend diventano un
//! controllo di sicurezza, non il modo normale di accorgersi dei cambiamenti.
//!
//! Contratto C1 con il collegamento: `subscribe()` consegna gli stessi eventi
//! alla gemella, `heads_fingerprint()` e' l'impronta di 16 caratteri esadecimali
//! delle cime locali, `snapshot()` restituisce tutto cio' che dava
//! `git_upstream_status` piu' cime e generazione.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use notify::Watcher;
use serde::{Deserialize, Serialize};

use crate::github::copies::BranchHead;
use crate::github::sync::CommitSummary;
use crate::projects::{GitDiffStats, NumStat};

pub const EVENT: &str = "git://state";

// Contatore dei processi `git` lanciati dalle letture di questo modulo e da
// `projects::run_git`: serve al budget di PERF-003 e vale solo nei test.
// E' per thread perche' i test girano in parallelo: un contatore condiviso
// misurerebbe i processi degli altri test.
#[cfg(test)]
thread_local! {
    static GIT_SPAWNS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

pub(crate) fn note_spawn() {
    #[cfg(test)]
    GIT_SPAWNS.with(|spawns| spawns.set(spawns.get() + 1));
}

#[cfg(test)]
pub(crate) fn spawn_count() -> u64 {
    GIT_SPAWNS.with(std::cell::Cell::get)
}
const DEBOUNCE: Duration = Duration::from_millis(200);
/// Eta' massima della cache anche con il watcher acceso: se un evento va perso,
/// il controllo di sicurezza (5 minuti) la trova scaduta e rilegge.
const CACHE_MAX_AGE: Duration = Duration::from_secs(60);
const CHANNEL_CAPACITY: usize = 64;
/// Tetto delle cartelle dell'albero osservate una per una (D-R5). Oltre, una
/// watch per cartella costa troppi handle (kqueue, inotify, FSEvents che
/// riavvia lo stream a ogni registrazione): il repository passa in modalita'
/// degradata, con letture fresche e controllo ravvicinato dal frontend.
const WATCH_DIR_CAP: usize = 4096;
/// Le cartelle nuove si registrano a gruppi: una raffica (checkout, `npm
/// install`) diventa un solo giro invece di uno per cartella (RV11-04).
const NEW_DIRS_DEBOUNCE: Duration = Duration::from_millis(250);
/// Massimo di percorsi per una sola richiesta d'impronta (RV11-03).
const MAX_FINGERPRINT_BATCH: usize = 256;

/// Payload di `git://state` (contratto C1). `source` dice se il cambiamento e'
/// arrivato dalla cartella Git (commit, add, checkout) o dall'albero di
/// lavoro: chi reagisce puo' risparmiare le letture che non cambiano.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStateEvent {
    pub root: String,
    pub generation: u64,
    #[serde(default)]
    pub source: String,
}

/// Stato completo di un repository: tutto `git_upstream_status` piu' cime,
/// generazione e le letture che prima erano comandi separati.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStateSnapshot {
    pub root: String,
    pub generation: u64,
    pub is_git: bool,
    pub branch: String,
    pub upstream: Option<String>,
    #[serde(default)]
    pub upstream_gone: bool,
    pub ahead: u32,
    pub behind: u32,
    pub incoming_commits: Vec<CommitSummary>,
    pub outgoing_commits: Vec<CommitSummary>,
    pub has_uncommitted: bool,
    pub repo_slug: Option<String>,
    pub root_commit: Option<String>,
    pub head_commit: Option<String>,
    pub changed_files: u32,
    pub heads: Vec<BranchHead>,
    /// Impronta delle cime locali (16 esadecimali): viaggia nel battito della
    /// gemella (D-P3) e distingue «niente e' cambiato» da «rileggi».
    pub heads_fingerprint: Option<String>,
    /// Impronta di refs, FETCH_HEAD, config e HEAD: distingue un cambio di
    /// remote/base/rif remoti da una semplice scrittura nell'albero (PERF-020).
    #[serde(default)]
    pub refs_fingerprint: Option<String>,
    pub diff_stats: GitDiffStats,
    /// Stato per percorso, come `project_git_status` (`U`, `M`, `A`, `D`, `R`,
    /// `C`): l'albero file lo usa per le decorazioni.
    pub statuses: HashMap<String, String>,
    /// Percorsi ignorati, come `project_git_ignored`: `--directory` riduce una
    /// cartella ignorata a una voce sola.
    pub ignored: Vec<String>,
    /// Righe per file del working tree, come `git_working_numstat`.
    pub numstat: HashMap<String, NumStat>,
}

impl GitStateSnapshot {
    fn empty(root: &str, generation: u64) -> Self {
        Self {
            root: root.to_string(),
            generation,
            is_git: false,
            branch: String::new(),
            upstream: None,
            upstream_gone: false,
            ahead: 0,
            behind: 0,
            incoming_commits: Vec::new(),
            outgoing_commits: Vec::new(),
            has_uncommitted: false,
            repo_slug: None,
            root_commit: None,
            head_commit: None,
            changed_files: 0,
            heads: Vec::new(),
            heads_fingerprint: None,
            refs_fingerprint: None,
            diff_stats: GitDiffStats::default(),
            statuses: HashMap::new(),
            ignored: Vec::new(),
            numstat: HashMap::new(),
        }
    }
}

/// Una voce per repository: contatore di generazione, cache dello stato e
/// cancello della lettura singola.
struct RepoEntry {
    path: PathBuf,
    root: String,
    generation: AtomicU64,
    /// La cache vale solo mentre un watcher e' davvero acceso (P0-2): senza
    /// eventi nessuno la invaliderebbe, e i peer leggerebbero dati fermi.
    watched: std::sync::atomic::AtomicBool,
    /// Albero di lavoro oltre il tetto di cartelle: niente eventi
    /// dell'albero, quindi niente cache (D-R5).
    tree_degraded: std::sync::atomic::AtomicBool,
    cache: Mutex<Option<(u64, Instant, Arc<GitStateSnapshot>)>>,
    read_gate: Mutex<()>,
    /// Numero della lettura che inizia sotto `read_gate` (PERF-020): una
    /// forzata riusa un esito solo se la lettura e' partita dopo la richiesta.
    read_started: AtomicU64,
    /// Forzate arrivate e non ancora servite: la prossima lettura alza la
    /// generazione una volta sola e le serve tutte.
    pending_force: AtomicU64,
    /// Richieste ferme sul cancello: lo snapshot dell'ultima lettura si tiene
    /// solo finche' qualcuno puo' riusarlo (PERF-020).
    waiting: AtomicU64,
    /// Sequenza dell'ultima lettura riuscita, tenuta anche senza snapshot.
    last_seq: AtomicU64,
    /// Esito dell'ultima lettura riuscita, finche' ci sono chiamanti in attesa.
    last_read: Mutex<Option<Arc<GitStateSnapshot>>>,
    watch: Mutex<Option<WatchHandle>>,
}

impl RepoEntry {
    fn new(path: &Path) -> Self {
        Self {
            path: path.to_path_buf(),
            root: path.to_string_lossy().to_string(),
            generation: AtomicU64::new(0),
            watched: std::sync::atomic::AtomicBool::new(false),
            tree_degraded: std::sync::atomic::AtomicBool::new(false),
            cache: Mutex::new(None),
            read_gate: Mutex::new(()),
            read_started: AtomicU64::new(0),
            pending_force: AtomicU64::new(0),
            waiting: AtomicU64::new(0),
            last_seq: AtomicU64::new(0),
            last_read: Mutex::new(None),
            watch: Mutex::new(None),
        }
    }

    fn bump(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn invalidate(&self) {
        *self.cache.lock().unwrap_or_else(|poison| poison.into_inner()) = None;
        // Lo snapshot tenuto per chi aspettava non serve piu': la sequenza
        // resta, cosi' chi arriva dopo non lo crede valido (PERF-020).
        *self.last_read.lock().unwrap_or_else(|poison| poison.into_inner()) = None;
    }

    /// Esito dell'ultima lettura riuscita, se e' partita dopo `since`: una
    /// forzata arrivata prima di quella lettura la puo' riusare (PERF-020).
    fn reusable_since(&self, since: u64) -> Option<Arc<GitStateSnapshot>> {
        if self.last_seq.load(Ordering::SeqCst) <= since {
            return None;
        }
        let last = self.last_read.lock().unwrap_or_else(|poison| poison.into_inner());
        last.clone()
    }

    /// Libera lo snapshot tenuto per il riuso appena nessuno aspetta piu':
    /// resta solo la sequenza, cosi' il registro non trattiene lo stato.
    fn forget_snapshot_if_idle(&self) {
        if self.waiting.load(Ordering::SeqCst) == 0 {
            *self.last_read.lock().unwrap_or_else(|poison| poison.into_inner()) = None;
        }
    }

    /// Cache valida solo con il watcher acceso, senza l'interruttore legacy e
    /// entro l'eta' massima: altrimenti ogni lettura e' fresca (P0-1/P0-2).
    fn cached(&self) -> Option<Arc<GitStateSnapshot>> {
        if !cache_allowed(
            self.watched.load(Ordering::SeqCst) && !self.tree_degraded.load(Ordering::SeqCst),
            crate::perf_flags::legacy(crate::perf_flags::Legacy::GitWatch),
        ) {
            return None;
        }
        let generation = self.generation.load(Ordering::SeqCst);
        let cache = self.cache.lock().unwrap_or_else(|poison| poison.into_inner());
        match cache.as_ref() {
            Some((cached_generation, taken, snapshot))
                if *cached_generation == generation && taken.elapsed() < CACHE_MAX_AGE =>
            {
                Some(snapshot.clone())
            }
            _ => None,
        }
    }
}

/// Condizione unica per servire la cache: watcher vivo e nessun ritorno al
/// percorso vecchio. Con `GitWatch` acceso il comportamento deve essere quello
/// di prima, cioe' una lettura fresca a ogni chiamata (P0-2).
fn cache_allowed(watched: bool, legacy_git_watch: bool) -> bool {
    watched && !legacy_git_watch
}

static REGISTRY: LazyLock<Mutex<HashMap<String, Arc<RepoEntry>>>> = LazyLock::new(Default::default);
static EVENTS: LazyLock<tokio::sync::broadcast::Sender<GitStateEvent>> =
    LazyLock::new(|| tokio::sync::broadcast::channel(CHANNEL_CAPACITY).0);

/// Eventi dello stato Git per chi li consuma in Rust (contratto C1: il
/// collegamento li inoltra alla gemella). Chi non c'e' ancora non e' un
/// errore: in questo modulo l'emissione verso la WebView non dipende da lui.
#[allow(dead_code)]
pub fn subscribe() -> tokio::sync::broadcast::Receiver<GitStateEvent> {
    EVENTS.subscribe()
}

/// La chiave di un repository: percorso normalizzato (cassa e separatori),
/// cosi' `C:\dev\OMP` e `c:/dev/omp` sono la stessa voce su Windows.
fn registry_key(path: &Path) -> String {
    crate::file_watch::normalize_for_compare(path)
}

fn entry_for(path: &Path) -> Arc<RepoEntry> {
    let key = registry_key(path);
    let mut registry = REGISTRY.lock().unwrap_or_else(|poison| poison.into_inner());
    registry.entry(key).or_insert_with(|| Arc::new(RepoEntry::new(path))).clone()
}

// ---------- Percorsi Git, senza processi ----------

/// Cartella Git risolta di un percorso: gestisce il `.git` file dei worktree
/// (`gitdir: ...`) e il `commondir` che punta alla cartella condivisa. E' la
/// base di ogni impronta: con il percorso della sola cartella di lavoro, nei
/// worktree `.git` e' un file e l'impronta restava a zero.
#[derive(Clone, Debug)]
pub(crate) struct GitPaths {
    pub git_dir: PathBuf,
    pub common_dir: PathBuf,
    pub work_tree: Option<PathBuf>,
}

fn read_gitdir_file(path: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(path).ok()?;
    let target = text.trim().strip_prefix("gitdir:")?.trim().to_string();
    if target.is_empty() {
        return None;
    }
    let target = PathBuf::from(target);
    Some(if target.is_absolute() {
        target
    } else {
        path.parent()?.join(target)
    })
}

fn common_dir_of(git_dir: &Path) -> PathBuf {
    if let Ok(text) = std::fs::read_to_string(git_dir.join("commondir")) {
        let relative = text.trim();
        if !relative.is_empty() {
            let relative = PathBuf::from(relative);
            return if relative.is_absolute() {
                relative
            } else {
                git_dir.join(relative)
            };
        }
    }
    git_dir.to_path_buf()
}

pub(crate) fn git_paths(root: &Path) -> Option<GitPaths> {
    let dot_git = root.join(".git");
    let (git_dir, work_tree) = if dot_git.is_dir() {
        (dot_git, Some(root.to_path_buf()))
    } else if dot_git.is_file() {
        (read_gitdir_file(&dot_git)?, Some(root.to_path_buf()))
    } else {
        // Non e' la radice del repository: come `git`, si risale (gix) e si
        // ripiega sulla CLI se nemmeno quello risponde.
        let common = crate::git_read::common_dir(root)
            .or_else(|| git_cli_path(root, &["rev-parse", "--path-format=absolute", "--git-common-dir"]))?;
        let git_dir = crate::git_read::open_git_dir(root).unwrap_or_else(|| common.clone());
        // gix risolve la radice in processo; niente CLI a ogni snapshot da una
        // sottocartella (PERF-020).
        let work_tree = crate::git_read::work_tree_root(root);
        (git_dir, work_tree)
    };
    let common_dir = common_dir_of(&git_dir);
    Some(GitPaths { git_dir, common_dir, work_tree })
}

/// Unico punto da cui questo modulo lancia `git` (watcher e poll del frontend):
/// `git_env` toglie gli override ereditati e nasconde la console su Windows.
fn git_output(root: &Path, args: &[&str]) -> Option<std::process::Output> {
    note_spawn();
    let mut cmd = crate::git_env::command(root);
    cmd.args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .stdin(std::process::Stdio::null());
    cmd.output().ok()
}

fn git_cli_path(root: &Path, args: &[&str]) -> Option<PathBuf> {
    let out = git_output(root, args)?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!text.is_empty()).then(|| PathBuf::from(text))
}

// ---------- Identita' del repository (PF-Q1) ----------

/// Quanto vale una voce senza che nessuno la rinfreschi. Il piano chiede dieci
/// minuti: l'identita' cambia quando cambia origin, un clone diventa shallow o
/// arriva un primo commit, cioe' quasi mai.
const IDENTITY_TTL: Duration = Duration::from_secs(600);
const IDENTITY_CAP: usize = 128;

#[derive(Clone)]
struct IdentityEntry {
    stamp: [u128; 6],
    taken: Instant,
    identity: (Option<String>, Option<String>),
}

static IDENTITY_CACHE: LazyLock<Mutex<HashMap<String, IdentityEntry>>> = LazyLock::new(Default::default);

/// Impronta dei file che cambiano l'identita': mtime in nanosecondi epoch di
/// configurazione, shallow, HEAD, packed-refs e cartella dei rif.
fn identity_stamp(paths: &GitPaths) -> [u128; 6] {
    let nanos = |file: PathBuf| {
        std::fs::metadata(file)
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|since| since.as_nanos())
            .unwrap_or(0)
    };
    [
        nanos(paths.common_dir.join("config")),
        nanos(paths.common_dir.join("shallow")),
        nanos(paths.git_dir.join("HEAD")),
        nanos(paths.common_dir.join("packed-refs")),
        nanos(paths.common_dir.join("refs")),
        nanos(paths.common_dir.join("refs/heads")),
    ]
}

/// `owner/repo` in minuscolo quando l'origin e' GitHub, altrimenti il primo
/// commit (R-MI-12). Cache di dieci minuti con l'impronta della cartella Git
/// risolta come chiave di validita'.
pub fn identity(root: &Path) -> (Option<String>, Option<String>) {
    let Some(paths) = git_paths(root) else {
        return (None, None);
    };
    identity_with_paths(root, &paths)
}

fn identity_with_paths(root: &Path, paths: &GitPaths) -> (Option<String>, Option<String>) {
    let key = registry_key(root);
    let stamp = identity_stamp(paths);
    if let Some(entry) = IDENTITY_CACHE
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .get(&key)
        .cloned()
    {
        if entry.stamp == stamp && entry.taken.elapsed() < IDENTITY_TTL {
            return entry.identity;
        }
    }
    let identity = identity_read(root, paths);
    let mut cache = IDENTITY_CACHE.lock().unwrap_or_else(|poison| poison.into_inner());
    if cache.len() >= IDENTITY_CAP {
        cache.clear();
    }
    cache.insert(key, IdentityEntry { stamp, taken: Instant::now(), identity: identity.clone() });
    identity
}

fn identity_read(root: &Path, paths: &GitPaths) -> (Option<String>, Option<String>) {
    // L'origin si legge con gix (applica `url.*.insteadOf` come git) e, se
    // gix non risponde o l'interruttore `Gix` e' acceso, con la CLI. Niente
    // parsing a mano della configurazione: ignorava le riscritture degli URL.
    // Un repository senza origin e' una risposta certa di gix: niente
    // `git remote get-url` a ogni commit (RV11-09, PF-Q1).
    let url = crate::git_read::remote_url(root, "origin").unwrap_or_else(|| git_remote_url(root));
    let repo_slug = url
        .as_deref()
        .and_then(crate::github::repos::parse_github_url)
        .map(|(owner, repo)| format!("{}/{}", owner.to_lowercase(), repo.to_lowercase()));

    // Su un clone shallow il confine non e' la radice vera: due cloni con
    // profondita' diverse otterrebbero identita' diverse (M3).
    let shallow = crate::git_read::is_shallow(root)
        .unwrap_or_else(|| paths.common_dir.join("shallow").is_file());
    let root_commit = if shallow { None } else { root_commit(root) };

    (repo_slug, root_commit)
}

/// Primo commit raggiungibile da HEAD: gix in processo, CLI solo se la storia
/// ha piu' radici (dove l'ordine di `rev-list` non e' ricostruibile).
fn root_commit(root: &Path) -> Option<String> {
    if let Some(commit) = crate::git_read::root_commit(root) {
        return Some(commit);
    }
    let out = git_output(root, &["rev-list", "--max-parents=0", "HEAD"])?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .next()
        .map(|line| line.trim().to_owned())
        .filter(|commit| !commit.is_empty())
}

fn git_remote_url(root: &Path) -> Option<String> {
    let out = git_output(root, &["remote", "get-url", "origin"])?;
    if !out.status.success() {
        return None;
    }
    let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!url.is_empty()).then_some(url)
}

// ---------- Impronta delle cime (contratto C1) ----------

/// 16 caratteri esadecimali: hash di `refname objectname` ordinati dei soli
/// branch locali, lo stesso insieme che restituisce `copy_sync_heads` (C3).
pub fn heads_fingerprint(root: &Path) -> Option<String> {
    let heads = local_heads(root)?;
    let mut text = String::new();
    for (name, commit) in heads {
        text.push_str(&name);
        text.push(' ');
        text.push_str(&commit);
        text.push('\n');
    }
    Some(fingerprint_of(&text))
}

fn local_heads(root: &Path) -> Option<Vec<(String, String)>> {
    if let Some(heads) = crate::git_read::local_heads(root) {
        return Some(heads);
    }
    let out = git_output(root, &["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"])?;
    if !out.status.success() {
        return None;
    }
    let mut heads: Vec<(String, String)> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let (commit, name) = line.split_once(' ')?;
            Some((name.strip_prefix("refs/heads/")?.to_owned(), commit.to_owned()))
        })
        .collect();
    heads.sort_by(|a, b| a.0.cmp(&b.0));
    Some(heads)
}

fn fingerprint_of(text: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(text.as_bytes());
    digest[..8].iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Costo di una lettura (`cache-hit`/`cache-miss`) per il rapporto di PF-0.2:
/// il numero di processi git sparisce solo se la cache serve davvero.
fn trace_cache(hit: bool, root: &Path) {
    crate::perf_trace::record(
        "git",
        if hit { "git-state cache-hit" } else { "git-state cache-miss" },
        Duration::ZERO,
    );
    if !hit {
        crate::perf_trace::record("git", &format!("git-state read {}", root.display()), Duration::ZERO);
    }
}

// ---------- Stato con lettura singola e cache (PF-G1) ----------

/// Stato del repository: dalla cache quando la generazione non e' cambiata,
/// altrimenti una sola lettura per tutti i chiamanti nello stesso istante.
pub fn snapshot_blocking(root: &Path, force: bool) -> Result<GitStateSnapshot, String> {
    let entry = entry_for(root);
    let must_refresh = force || crate::perf_flags::legacy(crate::perf_flags::Legacy::GitWatch);
    if must_refresh {
        // La forzata chiede uno stato letto da qui in avanti: la prossima
        // lettura che parte alza la generazione e serve tutte le forzate in
        // attesa, senza una lettura per richiesta (PERF-020).
        entry.pending_force.fetch_add(1, Ordering::SeqCst);
    }
    if !must_refresh {
        if let Some(snapshot) = entry.cached() {
            trace_cache(true, root);
            return Ok((*snapshot).clone());
        }
    }
    // Si conta l'attesa prima di leggere la sequenza: chi legge un numero
    // minore della lettura che parte dopo e' gia' contato, quindi lo snapshot
    // resta finche' non lo prende.
    entry.waiting.fetch_add(1, Ordering::SeqCst);
    // Numero dell'ultima lettura partita: una lettura con numero maggiore e'
    // partita dopo questa richiesta e il suo esito si puo' riusare.
    let request_seq = entry.read_started.load(Ordering::SeqCst);
    let _span = crate::perf_trace::span("git", format!("git-state {}", root.display()));
    let gate = entry.read_gate.lock().unwrap_or_else(|poison| poison.into_inner());
    entry.waiting.fetch_sub(1, Ordering::SeqCst);
    if !must_refresh {
        if let Some(snapshot) = entry.cached() {
            trace_cache(true, root);
            entry.forget_snapshot_if_idle();
            return Ok((*snapshot).clone());
        }
    } else if let Some(snapshot) = entry.reusable_since(request_seq) {
        // La lettura e' partita dopo la richiesta: riflette il disco da quel
        // momento in poi, quindi la forzata la riusa invece di rileggere.
        trace_cache(true, root);
        entry.forget_snapshot_if_idle();
        return Ok((*snapshot).clone());
    }
    // Sotto il cancello: il numero serve a distinguere le letture iniziate
    // dopo le forzate in attesa da quelle gia' in corso prima.
    let read_seq = entry.read_started.fetch_add(1, Ordering::SeqCst) + 1;
    // Una lettura nuova rende obsoleto l'esito precedente tenuto per il riuso.
    *entry.last_read.lock().unwrap_or_else(|poison| poison.into_inner()) = None;
    if entry.pending_force.swap(0, Ordering::SeqCst) > 0 {
        // Una sola lettura nuova per tutte le forzate in attesa (P0-1).
        entry.bump();
        entry.invalidate();
    }
    // La generazione si legge prima: se il watcher scatta durante la lettura
    // la cache resta legata alla generazione vecchia e la prossima richiesta
    // rilegge, invece di servire uno stato gia' superato.
    let generation = entry.generation.load(Ordering::SeqCst);
    let snapshot = read_snapshot(root, generation).map_err(|error| {
        crate::tr!(
            format!("Lettura dello stato Git non riuscita: {error}"),
            format!("Reading the Git state failed: {error}")
        )
    })?;
    trace_cache(false, root);
    let stored = Arc::new(snapshot.clone());
    *entry.cache.lock().unwrap_or_else(|poison| poison.into_inner()) =
        Some((generation, Instant::now(), stored.clone()));
    entry.last_seq.store(read_seq, Ordering::SeqCst);
    // Lo snapshot serve solo a chi sta gia' aspettando il cancello: senza
    // attese resta la sola sequenza e il registro non trattiene lo stato.
    let keep = entry.waiting.load(Ordering::SeqCst) > 0;
    *entry.last_read.lock().unwrap_or_else(|poison| poison.into_inner()) =
        keep.then_some(stored);
    drop(gate);
    Ok(snapshot)
}

/// Letture `git` contemporanee sulla stessa cartella, nell'ordine dato. Sono
/// tutte di sola lettura e senza lock (`GIT_OPTIONAL_LOCKS=0`); `None` salta
/// la voce senza avviare nulla.
fn run_git_together<const N: usize>(
    root: &str,
    commands: [Option<&[&str]>; N],
) -> [Option<Vec<u8>>; N] {
    std::thread::scope(|scope| {
        let workers = commands.map(|command| {
            command.map(|args| scope.spawn(move || crate::projects::run_git(root, args)))
        });
        workers.map(|worker| {
            let worker = worker?;
            // Il contatore dei test e' per thread: il processo lanciato dal
            // thread di appoggio conta per chi ha chiesto la lettura.
            #[cfg(test)]
            note_spawn();
            worker.join().unwrap_or(None)
        })
    })
}

/// La cartella e' la radice dell'albero di lavoro, non una sua sottocartella.
fn is_work_tree_root(root: &Path) -> bool {
    root.join(".git").exists()
}

/// Percorsi non tracciati di `status --porcelain -u -z`, nella forma di
/// `ls-files --others -z`.
fn untracked_of_status_v1(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut entries = raw.split(|byte| *byte == 0);
    while let Some(entry) = entries.next() {
        if entry.len() < 4 {
            continue;
        }
        if entry[0] == b'?' {
            out.extend_from_slice(&entry[3..]);
            out.push(0);
        } else if matches!(entry[0], b'R' | b'C') || matches!(entry[1], b'R' | b'C') {
            // Il nome di partenza di una rinomina e' un segmento a parte.
            entries.next();
        }
    }
    out
}

fn read_snapshot(root: &Path, generation: u64) -> Result<GitStateSnapshot, String> {
    let root_text = root.to_string_lossy().to_string();
    if !root.exists() {
        return Err(crate::tr!(
            format!("Percorso '{}' non trovato", root_text),
            format!("Path '{}' not found", root_text)
        ));
    }

    // PERF-028: la lettura in processo copre branch, stato, ignorati, diff e
    // commit con una sola passeggiata; se il repository usa meccanismi che
    // lasciamo alla CLI (sottomoduli, autocrlf, ...) si segue il percorso qui
    // sotto, comando per comando.
    if let Some(facts) = crate::git_read::snapshot_facts(root) {
        return Ok(snapshot_from_facts(root, &root_text, generation, facts));
    }

    // Letture indipendenti fra loro, lanciate insieme (PERF-020): in fila
    // costavano la somma dei processi, cosi' costano il piu' lento.
    // Lo stato v2 porta branch, upstream, ahead/behind, HEAD e modifiche;
    // `-z` toglie le virgolette dai nomi. Da una sottocartella `status` guarda
    // l'intero repository, quindi `ls-files --others` parte insieme a loro.
    let root_is_work_tree = is_work_tree_root(root);
    const UNTRACKED_OTHERS: &[&str] = &["ls-files", "--others", "--exclude-standard", "-z"];
    let [status_out, statuses_out, diff, ignored, others_out] = run_git_together(
        &root_text,
        [
            Some(&["status", "--porcelain=v2", "--branch", "-z"][..]),
            Some(&["status", "--porcelain", "-u", "-z"][..]),
            Some(&["diff", "HEAD", "--numstat", "-M"][..]),
            Some(crate::projects::IGNORED_ARGS),
            (!root_is_work_tree).then_some(UNTRACKED_OTHERS),
        ],
    );
    let Some(status_out) = status_out else {
        return Ok(GitStateSnapshot::empty(&root_text, generation));
    };

    let status = parse_status_v2(&status_out);
    // P0-4: le decorazioni e le righe del pannello venivano da
    // `status --porcelain -u -z`, che elenca ogni file non tracciato (e
    // `-u` scavalca `status.showUntrackedFiles=no`). Lo stato v2 sopra
    // raggruppa una cartella nuova in una voce sola: non basta piu' per la
    // mappa, quindi la mappa si legge con lo stesso comando di prima.
    let statuses = statuses_out
        .as_deref()
        .map(crate::projects::parse_status_v1_map)
        .unwrap_or_default();
    let mut snapshot = GitStateSnapshot {
        root: root_text.clone(),
        generation,
        is_git: true,
        branch: status.branch,
        upstream: status.upstream,
        upstream_gone: status.upstream_gone,
        ahead: status.ahead,
        behind: status.behind,
        incoming_commits: Vec::new(),
        outgoing_commits: Vec::new(),
        has_uncommitted: status.has_uncommitted,
        repo_slug: None,
        root_commit: None,
        head_commit: status.head_commit,
        changed_files: status.changed_files,
        heads: Vec::new(),
        heads_fingerprint: None,
        refs_fingerprint: None,
        diff_stats: GitDiffStats { is_repo: true, ..GitDiffStats::default() },
        statuses,
        ignored: Vec::new(),
        numstat: HashMap::new(),
    };

    // Commit in arrivo e in partenza: solo quando ce ne sono, come oggi.
    if snapshot.upstream.is_some() {
        let format_arg = "--pretty=format:%H\u{1f}%h\u{1f}%s\u{1f}%an\u{1f}%ar";
        if snapshot.behind > 0 {
            if let Some(raw) = crate::projects::run_git(&root_text, &["log", format_arg, "HEAD..@{u}", "-n", "10"]) {
                snapshot.incoming_commits = crate::github::sync::parse_commit_log(&String::from_utf8_lossy(&raw));
            }
        }
        if snapshot.ahead > 0 {
            if let Some(raw) = crate::projects::run_git(&root_text, &["log", format_arg, "@{u}..HEAD", "-n", "10"]) {
                snapshot.outgoing_commits = crate::github::sync::parse_commit_log(&String::from_utf8_lossy(&raw));
            }
        }
    }

    // Differenze rispetto a HEAD: stesso comando e stesso parser di
    // `git_diff_stats`, con i file non tracciati contati uno per uno. Alla
    // radice dell'albero `status -u` li elenca gia' tutti; da una sottocartella
    // `status` guarda l'intero repository e serve `ls-files`, che ne resta
    // dentro. Se la forma v1 non risponde si ripiega su `ls-files`.
    let untracked = if root_is_work_tree {
        match statuses_out.as_deref() {
            Some(raw) => Some(untracked_of_status_v1(raw)),
            None => crate::projects::run_git(&root_text, UNTRACKED_OTHERS),
        }
    } else {
        others_out
    };
    if let Some(diff) = diff.as_deref() {
        snapshot.diff_stats = crate::projects::parse_git_diff_stats(diff);
    } else {
        // `diff HEAD` fallisce su un repository senza commit: e' comunque un
        // repository, come diceva `rev-parse --is-inside-work-tree`.
        let inside = crate::git_read::is_inside_work_tree(root).unwrap_or(true);
        snapshot.diff_stats = GitDiffStats { is_repo: inside, ..GitDiffStats::default() };
    }
    if let Some(untracked) = untracked.as_deref() {
        crate::projects::add_untracked_diff_stats(&mut snapshot.diff_stats, &root_text, untracked);
    }
    if let Some(diff) = diff.as_deref() {
        snapshot.numstat = crate::projects::parse_numstat_map(diff);
    }
    snapshot.ignored = ignored.as_deref().map(crate::projects::parse_ignored).unwrap_or_default();

    finish_snapshot(&mut snapshot, root);
    Ok(snapshot)
}

/// Costruisce lo snapshot dalle letture in processo (PERF-028). Ogni
/// sotto-lettura che gix non sa replicare identica ripiega sul proprio
/// comando CLI: mai un valore diverso da quello di prima.
fn snapshot_from_facts(
    root: &Path,
    root_text: &str,
    generation: u64,
    facts: crate::git_read::SnapshotFacts,
) -> GitStateSnapshot {
    let root_is_work_tree = is_work_tree_root(root);
    let mut snapshot = GitStateSnapshot {
        root: root_text.to_string(),
        generation,
        is_git: true,
        branch: facts.branch,
        upstream: facts.upstream,
        upstream_gone: facts.upstream_gone,
        ahead: facts.ahead,
        behind: facts.behind,
        incoming_commits: Vec::new(),
        outgoing_commits: Vec::new(),
        has_uncommitted: facts.has_uncommitted,
        repo_slug: None,
        root_commit: None,
        head_commit: facts.head_commit,
        changed_files: facts.changed_files,
        heads: Vec::new(),
        heads_fingerprint: None,
        refs_fingerprint: None,
        diff_stats: GitDiffStats { is_repo: true, ..GitDiffStats::default() },
        statuses: facts.statuses,
        ignored: facts.ignored,
        numstat: HashMap::new(),
    };

    // Commit in arrivo e in partenza: solo quando ce ne sono, come oggi.
    if snapshot.upstream.is_some() {
        let format_arg = "--pretty=format:%H\u{1f}%h\u{1f}%s\u{1f}%an\u{1f}%ar";
        if snapshot.behind > 0 {
            match facts.incoming {
                Some(list) => snapshot.incoming_commits = list,
                None => {
                    if let Some(raw) =
                        crate::projects::run_git(root_text, &["log", format_arg, "HEAD..@{u}", "-n", "10"])
                    {
                        snapshot.incoming_commits =
                            crate::github::sync::parse_commit_log(&String::from_utf8_lossy(&raw));
                    }
                }
            }
        }
        if snapshot.ahead > 0 {
            match facts.outgoing {
                Some(list) => snapshot.outgoing_commits = list,
                None => {
                    if let Some(raw) =
                        crate::projects::run_git(root_text, &["log", format_arg, "@{u}..HEAD", "-n", "10"])
                    {
                        snapshot.outgoing_commits =
                            crate::github::sync::parse_commit_log(&String::from_utf8_lossy(&raw));
                    }
                }
            }
        }
    }

    // Differenze rispetto a HEAD: alla radice dell'albero i non tracciati
    // vengono da `status -u`; da una sottocartella da `ls-files`, che resta
    // dentro la cartella. Se gix non sa dare il diff identico si lancia solo
    // `diff HEAD`, non anche gli altri comandi.
    let untracked_list = if root_is_work_tree { facts.untracked_repo } else { facts.untracked_cwd };
    let untracked = crate::projects::nul_separated(&untracked_list);
    match facts.diff {
        Some(diff) => {
            snapshot.diff_stats = diff.stats;
            snapshot.numstat = diff.numstat;
        }
        None => match crate::projects::run_git(root_text, &["diff", "HEAD", "--numstat", "-M"]) {
            Some(raw) => {
                snapshot.diff_stats = crate::projects::parse_git_diff_stats(&raw);
                snapshot.numstat = crate::projects::parse_numstat_map(&raw);
            }
            None => {
                // `diff HEAD` fallisce su un repository senza commit: e' comunque
                // un repository, come diceva `rev-parse --is-inside-work-tree`.
                let inside = crate::git_read::is_inside_work_tree(root).unwrap_or(true);
                snapshot.diff_stats = GitDiffStats { is_repo: inside, ..GitDiffStats::default() };
            }
        },
    }
    crate::projects::add_untracked_diff_stats(&mut snapshot.diff_stats, root_text, &untracked);

    finish_snapshot(&mut snapshot, root);
    snapshot
}

/// Coda comune dello snapshot: cime dei branch, impronte e identita'.
fn finish_snapshot(snapshot: &mut GitStateSnapshot, root: &Path) {
    let heads = local_heads(root).unwrap_or_default();
    let mut fingerprint_text = String::new();
    for (name, commit) in &heads {
        fingerprint_text.push_str(name);
        fingerprint_text.push(' ');
        fingerprint_text.push_str(commit);
        fingerprint_text.push('\n');
    }
    snapshot.heads = heads
        .into_iter()
        .map(|(name, commit)| BranchHead { name, commit })
        .collect();
    snapshot.heads_fingerprint = Some(fingerprint_of(&fingerprint_text));

    // Un solo `git_paths` per snapshot: identita' e impronta di refs/config
    // riusano la stessa risoluzione in processo (PERF-020).
    let paths = git_paths(root);
    let (repo_slug, root_commit) = paths
        .as_ref()
        .map(|paths| identity_with_paths(root, paths))
        .unwrap_or((None, None));
    snapshot.repo_slug = repo_slug;
    snapshot.root_commit = root_commit;
    snapshot.refs_fingerprint = paths.as_ref().and_then(refs_fingerprint_with);
}

/// Invalida lo stato dopo una scrittura Git (fetch, pull, push, commit,
/// avanzamento delle copie): la prossima lettura rilegge invece di servire la
/// cache. Il watcher lo farebbe da solo, ma in un test o prima che il watcher
/// sia acceso il repository cambierebbe sotto una cache ferma (PF-G1).
pub fn invalidate(root: &Path) {
    let entry = entry_for(root);
    let generation = entry.bump();
    entry.invalidate();
    let _ = EVENTS.send(GitStateEvent { root: entry.root.clone(), generation, source: "write".to_string() });
}

/// Stato del repository. Contratto C1: stessa forma per il collegamento.
pub async fn snapshot(root: &Path) -> Result<GitStateSnapshot, String> {
    snapshot_with(root, false).await
}

/// Lettura che ignora la cache e rilegge: controllo di sicurezza, rientro a
/// fuoco, gesto manuale (P0-1).
pub async fn snapshot_with(root: &Path, force: bool) -> Result<GitStateSnapshot, String> {
    let path = root.to_path_buf();
    tokio::task::spawn_blocking(move || snapshot_blocking(&path, force))
        .await
        .map_err(|error| {
            crate::tr!(
                format!("Lettura dello stato Git interrotta: {error}"),
                format!("Reading the Git state was interrupted: {error}")
            )
        })?
}

#[derive(Default)]
pub(crate) struct StatusRead {
    branch: String,
    upstream: Option<String>,
    /// L'upstream e' configurato ma il suo rif non esiste piu' (branch
    /// cancellato sul remoto): porcelain v2 omette `branch.ab`, e senza questo
    /// flag la UI mostrava «Aggiornato» (P1-2).
    upstream_gone: bool,
    ahead: u32,
    behind: u32,
    head_commit: Option<String>,
    has_uncommitted: bool,
    changed_files: u32,
}

/// `status --porcelain=v2 --branch -z`, campo per campo come le due letture di
/// oggi (`git_upstream_status` e `project_git_status`): le righe `#` passano
/// dal parser esistente, il resto diventa la mappa per percorso.
pub(crate) fn parse_status_v2(raw: &[u8]) -> StatusRead {
    let mut headers = String::new();
    let mut has_uncommitted = false;
    let mut changed_files = 0u32;

    let mut skip_renamed_origin = false;
    for chunk in raw.split(|byte| *byte == 0) {
        if chunk.is_empty() {
            continue;
        }
        if skip_renamed_origin {
            // Il vecchio nome di una rinomina (secondo campo di `2 ...`).
            skip_renamed_origin = false;
            continue;
        }
        let Ok(entry) = std::str::from_utf8(chunk) else { continue };
        let entry = entry.trim_start_matches('\n');
        if entry.is_empty() {
            continue;
        }
        let kind = entry.as_bytes()[0] as char;
        if kind == '#' {
            headers.push_str(entry);
            headers.push('\n');
            continue;
        }
        has_uncommitted = true;
        changed_files = changed_files.saturating_add(1);
        // Solo i campi che servono al conteggio: la mappa per percorso viene
        // dalla forma v1 (P0-4). Una rinomina porta un secondo segmento.
        skip_renamed_origin = kind == '2';
    }

    let info = crate::github::sync::parse_porcelain_v2_branch(&headers);
    StatusRead {
        branch: info.branch,
        upstream: info.upstream,
        upstream_gone: info.upstream_gone,
        ahead: info.ahead,
        behind: info.behind,
        head_commit: info.head_commit,
        has_uncommitted,
        changed_files,
    }
}

// ---------- Impronta dei file Git (controllo di sicurezza, PF-G2) ----------

/// Impronta dei file Git risolta senza processi: mtime e dimensione di
/// configurazione, HEAD, index, FETCH_HEAD, packed-refs e rif locali e
/// remoti. Il poll dei progetti non attivi la confronta e lancia una lettura
/// solo se e' cambiata: senza `refs/remotes` e `FETCH_HEAD` un fetch fatto
/// fuori da Studio non la muoveva (RV11-02).
pub fn fingerprint(root: &Path) -> Option<String> {
    let paths = git_paths(root)?;
    let mut files = vec![
        paths.git_dir.join("HEAD"),
        paths.git_dir.join("index"),
        paths.git_dir.join("MERGE_HEAD"),
        paths.git_dir.join("FETCH_HEAD"),
        paths.common_dir.join("config"),
        paths.common_dir.join("packed-refs"),
    ];
    for dir in [
        paths.git_dir.join("rebase-merge"),
        paths.git_dir.join("rebase-apply"),
        paths.common_dir.join("refs/heads"),
        paths.common_dir.join("refs/remotes"),
    ] {
        // Ricorsivo: un ramo `feature/x` vive in una sottocartella, e la data
        // della cartella non cambia quando il suo file viene riscritto.
        let start = files.len();
        collect_files(&dir, &mut files);
        files[start..].sort();
    }
    Some(stamp_files(&files))
}

/// Impronta dei soli cambi che spostano overview/config/rif: config, rif
/// locali e remoti, packed-refs, FETCH_HEAD, HEAD e stato di merge/rebase.
/// L'indice e l'albero di lavoro restano fuori: una raffica di scritture ai
/// file non deve costare una rilettura dell'overview (PERF-020).
fn refs_fingerprint_with(paths: &GitPaths) -> Option<String> {
    let mut files = vec![
        paths.git_dir.join("HEAD"),
        paths.git_dir.join("MERGE_HEAD"),
        paths.git_dir.join("CHERRY_PICK_HEAD"),
        paths.git_dir.join("REVERT_HEAD"),
        paths.git_dir.join("REBASE_HEAD"),
        paths.git_dir.join("FETCH_HEAD"),
        paths.common_dir.join("config"),
        paths.common_dir.join("packed-refs"),
    ];
    let worktrees = paths.common_dir.join("worktrees");
    if let Ok(entries) = std::fs::read_dir(&worktrees) {
        let mut extra = Vec::new();
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            for name in ["HEAD", "gitdir", "locked"] {
                let file = dir.join(name);
                if file.exists() {
                    extra.push(file);
                }
            }
        }
        extra.sort();
        files.extend(extra);
    }
    for dir in [
        paths.git_dir.join("rebase-merge"),
        paths.git_dir.join("rebase-apply"),
        paths.common_dir.join("refs/heads"),
        paths.common_dir.join("refs/remotes"),
        paths.common_dir.join("reftable"),
    ] {
        let start = files.len();
        collect_files(&dir, &mut files);
        files[start..].sort();
    }
    Some(stamp_files(&files))
}

/// Impronta di data e dimensione dei file, nell'ordine ricevuto.
fn stamp_files(files: &[PathBuf]) -> String {
    let mut text = String::new();
    for path in files {
        let meta = std::fs::metadata(path).ok();
        let modified = meta
            .as_ref()
            .and_then(|meta| meta.modified().ok())
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|since| since.as_nanos())
            .unwrap_or(0);
        let len = meta.map(|meta| meta.len()).unwrap_or(0);
        text.push_str(&format!("{} {modified} {len}\n", path.to_string_lossy()));
    }
    fingerprint_of(&text)
}

fn collect_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, out);
        } else {
            out.push(path);
        }
    }
}

/// Salute del watcher di un repository, come la vede il controllo di
/// sicurezza (RV11-02): con un watcher morto o degradato l'impronta da sola
/// non basta, perche' non copre l'albero di lavoro.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WatchHealth {
    /// Nessun watcher acceso su questa macchina.
    None,
    Live,
    /// Cartella Git osservata, albero di lavoro oltre il tetto (D-R5).
    Degraded,
    /// Il watcher era acceso e si e' fermato (errore, cartella rinominata).
    Dead,
}

fn watch_health(root: &Path) -> WatchHealth {
    let entry = REGISTRY
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .get(&registry_key(root))
        .cloned();
    let Some(entry) = entry else { return WatchHealth::None };
    let guard = entry.watch.lock().unwrap_or_else(|poison| poison.into_inner());
    match guard.as_ref() {
        None => WatchHealth::None,
        Some(handle) if handle.task.is_finished() || !entry.watched.load(Ordering::SeqCst) => WatchHealth::Dead,
        Some(_) if entry.tree_degraded.load(Ordering::SeqCst) => WatchHealth::Degraded,
        Some(_) => WatchHealth::Live,
    }
}

/// Una voce della risposta di `git_state_fingerprints`.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FingerprintReport {
    pub fingerprint: Option<String>,
    pub watcher: WatchHealth,
}

fn fingerprint_report(root: &Path) -> FingerprintReport {
    FingerprintReport { fingerprint: fingerprint(root), watcher: watch_health(root) }
}

/// Impronta dei file Git con la salute del watcher, per il battito del
/// collegamento (RV11-03): cambia con un commit, un fetch, un checkout o
/// quando il watcher dell'host muore o si degrada, e la gemella rilegge solo
/// allora, senza richieste periodiche.
pub fn beat_state(root: &Path) -> Option<String> {
    let health = match watch_health(root) {
        WatchHealth::None => "none",
        WatchHealth::Live => "live",
        WatchHealth::Degraded => "degraded",
        WatchHealth::Dead => "dead",
    };
    fingerprint(root).map(|fingerprint| format!("{fingerprint}:{health}"))
}

// ---------- Watcher (PF-G2) ----------

struct WatchHandle {
    _watcher: notify::RecommendedWatcher,
    task: tokio::task::JoinHandle<()>,
    stop: Option<tokio::sync::oneshot::Sender<()>>,
}

impl Drop for WatchHandle {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        self.task.abort();
    }
}

/// Percorso confrontabile con quelli che notify consegna: senza il prefisso
/// `\\?\` di Windows (canonicalize lo aggiunge, `ReadDirectoryChangesW` no).
fn watch_path(path: &Path) -> String {
    crate::file_watch::normalize_for_compare(path)
}

/// Forme sotto cui la stessa cartella puo' comparire: quella data, quella
/// canonica e quella senza prefisso UNC (P2-8).
fn path_forms(path: &Path) -> Vec<String> {
    let mut forms = vec![watch_path(path)];
    let stripped = crate::file_watch::strip_unc_prefix(path);
    forms.push(watch_path(&stripped));
    if let Ok(canonical) = path.canonicalize() {
        forms.push(watch_path(&canonical));
        forms.push(watch_path(&crate::file_watch::strip_unc_prefix(&canonical)));
    }
    forms.sort();
    forms.dedup();
    forms
}

struct IgnoreRules {
    rules: Vec<IgnoreRule>,
}

struct IgnoreRule {
    matcher: globset::GlobMatcher,
    negated: bool,
    dir_only: bool,
    anchored: bool,
}

impl IgnoreRules {
    fn load(paths: &GitPaths) -> Self {
        let mut rules = Vec::new();
        let mut files = vec![paths.common_dir.join("info/exclude")];
        if let Some(root) = paths.work_tree.as_ref() {
            // `.gitignore` alla radice e nelle cartelle di primo livello: le
            // regole annidate piu' profonde non valgono il costo di una
            // scansione completa, e la sicurezza dei 5 minuti le copre.
            files.push(root.join(".gitignore"));
            if let Ok(entries) = std::fs::read_dir(root) {
                for entry in entries.flatten() {
                    let candidate = entry.path().join(".gitignore");
                    if candidate.is_file() {
                        files.push(candidate);
                    }
                }
            }
        }
        for file in files {
            let Ok(text) = std::fs::read_to_string(&file) else { continue };
            // Le regole di una cartella di primo livello valgono solo li' dentro.
            let base = paths
                .work_tree
                .as_ref()
                .filter(|_| file.ends_with(".gitignore"))
                .and_then(|root| file.parent()?.strip_prefix(root).ok())
                .map(|dir| dir.to_string_lossy().replace('\\', "/"))
                .filter(|dir| !dir.is_empty())
                .map(|dir| format!("{}/", globset::escape(&dir)))
                .unwrap_or_default();
            for line in text.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                let negated = line.starts_with('!');
                let dir_only = line.ends_with('/');
                let core = line.trim_start_matches('!').trim_end_matches('/');
                // Uno `/` iniziale ancora la regola: `/lab` non e' `src/lib/lab`.
                let anchored = core.contains('/');
                let pattern = core.trim_start_matches('/');
                if pattern.is_empty() {
                    continue;
                }
                let glob = if anchored { format!("{base}{pattern}") } else { format!("{base}**/{pattern}") };
                if let Ok(glob) = globset::GlobBuilder::new(&glob)
                    .literal_separator(false)
                    .backslash_escape(true)
                    .build()
                {
                    rules.push(IgnoreRule { matcher: glob.compile_matcher(), negated, dir_only, anchored });
                }
            }
        }
        Self { rules }
    }

    /// Vero se il percorso (o una sua cartella genitore) e' ignorato, come fa
    /// git con `/target` e `node_modules/`: non basta il percorso esatto (P2-6).
    fn is_ignored(&self, root: &Path, path: &Path) -> bool {
        let relative = path.strip_prefix(root).unwrap_or(path);
        let text = relative.to_string_lossy().replace('\\', "/");
        let text = text.trim_start_matches('/');
        if text.is_empty() {
            return false;
        }
        if text.split('/').any(|part| part == ".git") {
            return true;
        }
        let mut ignored = false;
        let mut prefix = String::new();
        for component in text.split('/') {
            if !prefix.is_empty() {
                prefix.push('/');
            }
            prefix.push_str(component);
            let is_dir = prefix.len() < text.len() || path.is_dir();
            for rule in &self.rules {
                if rule.dir_only && !is_dir {
                    continue;
                }
                if rule.matcher.is_match(&prefix) || (!rule.anchored && component_matches(rule, component)) {
                    ignored = !rule.negated;
                }
            }
        }
        ignored
    }
}

fn component_matches(rule: &IgnoreRule, component: &str) -> bool {
    rule.matcher.is_match(component)
}

/// Cartelle da osservare a partire da `start` (la radice, o una cartella
/// appena comparsa): ricorsione a mano, saltando quelle ignorate. notify su
/// Linux crea una watch per OGNI sottocartella, comprese `node_modules` e
/// `target`: un progetto solo esaurisce `max_user_watches` e rompe anche gli
/// altri watcher (P2-10). Cosi' il filtro agisce prima di registrare.
/// `None` appena si supera `limit`: la visita non prosegue oltre il tetto.
fn collect_watch_dirs(root: &Path, start: &Path, rules: &IgnoreRules, limit: usize) -> Option<Vec<PathBuf>> {
    if rules.is_ignored(root, start) {
        return Some(Vec::new());
    }
    let mut dirs = vec![start.to_path_buf()];
    let mut index = 0;
    while index < dirs.len() {
        let dir = dirs[index].clone();
        index += 1;
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() || rules.is_ignored(root, &path) {
                continue;
            }
            dirs.push(path);
            if dirs.len() > limit {
                return None;
            }
        }
    }
    Some(dirs)
}

/// Albero di lavoro osservato cartella per cartella (RV11-04): l'insieme
/// delle cartelle gia' registrate evita di rivisitare l'albero intero e di
/// registrare di nuovo tutto a ogni cartella nuova.
struct TreeWatch {
    watcher: notify::RecommendedWatcher,
    observed: HashSet<PathBuf>,
}

impl TreeWatch {
    /// Registra le cartelle non ancora osservate; `false` se si supera il tetto.
    fn add(&mut self, dirs: Vec<PathBuf>) -> bool {
        for dir in dirs {
            if self.observed.contains(&dir) {
                continue;
            }
            if self.observed.len() >= WATCH_DIR_CAP {
                return false;
            }
            // Una cartella sparita nel frattempo non e' un errore del watcher.
            if self.watcher.watch(&dir, notify::RecursiveMode::NonRecursive).is_ok() {
                self.observed.insert(dir);
            }
        }
        true
    }

    /// Una cartella rimossa esce dall'insieme con le sue figlie: se ricompare
    /// va registrata di nuovo.
    fn forget(&mut self, gone: &Path) {
        let removed: Vec<PathBuf> = self.observed.iter().filter(|path| path.starts_with(gone)).cloned().collect();
        for path in removed {
            let _ = self.watcher.unwatch(&path);
            self.observed.remove(&path);
        }
    }
}

/// Albero oltre il tetto (D-R5): niente piu' eventi dell'albero, quindi la
/// cache non vale piu' e il frontend controlla il progetto ogni minuto.
fn degrade(entry: &RepoEntry) {
    if !entry.tree_degraded.swap(true, Ordering::SeqCst) {
        crate::studio_log::info(
            "git_state",
            format!(
                "albero di lavoro oltre {WATCH_DIR_CAP} cartelle osservabili per {}: modalita' degradata",
                entry.root
            ),
        );
    }
    entry.invalidate();
}

enum WatchMessage {
    Git,
    Worktree,
    NewDirs(Vec<PathBuf>),
    Gone(Vec<PathBuf>),
    Error,
}

fn current_health(entry: &RepoEntry) -> WatchHealth {
    if entry.tree_degraded.load(Ordering::SeqCst) {
        WatchHealth::Degraded
    } else {
        WatchHealth::Live
    }
}

/// Avvia (una sola volta per repository) il watcher della cartella Git e
/// dell'albero di lavoro. `app` serve solo a emettere `git://state` verso la
/// WebView: senza (test, collegamento) restano gli eventi in processo.
pub fn watch(root: &Path, app: Option<tauri::AppHandle>) -> Result<WatchHealth, String> {
    let entry = entry_for(root);
    let mut guard = entry.watch.lock().unwrap_or_else(|poison| poison.into_inner());
    if guard.as_ref().is_some_and(|handle| !handle.task.is_finished())
        && entry.watched.load(Ordering::SeqCst)
    {
        return Ok(current_health(&entry));
    }
    drop(guard.take());
    entry.tree_degraded.store(false, Ordering::SeqCst);
    let paths = git_paths(root).ok_or_else(|| {
        crate::tr!("Il percorso non e' un repository Git", "The path is not a Git repository").to_string()
    })?;

    let (tx_events, mut rx_events) = tokio::sync::mpsc::unbounded_channel::<WatchMessage>();
    let (stop_tx, mut stop_rx) = tokio::sync::oneshot::channel::<()>();

    let git_forms = path_forms(&paths.git_dir);
    let common_forms = path_forms(&paths.common_dir);
    let tx_git = tx_events.clone();
    let git_watcher_error = Arc::new(Mutex::new(None::<String>));
    let error_slot = git_watcher_error.clone();
    let mut watcher = notify::RecommendedWatcher::new(
        move |result: Result<notify::Event, notify::Error>| {
            let event = match result {
                Ok(event) => event,
                Err(error) => {
                    // Un watcher morto (cartella rinominata, handle chiuso) non
                    // deve lasciare la cache ferma: si segnala e si smette di
                    // servire lo stato dalla cache (P2-9).
                    *error_slot.lock().unwrap_or_else(|poison| poison.into_inner()) = Some(error.to_string());
                    let _ = tx_git.send(WatchMessage::Error);
                    return;
                }
            };
            if !crate::file_watch::is_change_event(&event.kind) {
                return;
            }
            if event
                .paths
                .iter()
                .any(|path| is_git_state_path(&git_forms, &common_forms, path))
            {
                let _ = tx_git.send(WatchMessage::Git);
            }
        },
        notify::Config::default(),
    )
    .map_err(|error| format!("git watcher: {error}"))?;

    // La registrazione non e' silenziosa: un errore riporta indietro, cosi' il
    // frontend non crede di avere eventi che non arriveranno (P2-9).
    watcher
        .watch(&paths.git_dir, notify::RecursiveMode::Recursive)
        .map_err(|error| format!("git watcher {}: {error}", paths.git_dir.display()))?;
    if paths.common_dir != paths.git_dir {
        watcher
            .watch(&paths.common_dir, notify::RecursiveMode::Recursive)
            .map_err(|error| format!("git watcher {}: {error}", paths.common_dir.display()))?;
    }

    let ignored = Arc::new(Mutex::new(IgnoreRules::load(&paths)));
    let work_tree = paths.work_tree.clone();
    let mut tree_watch = None;
    if let Some(work_tree) = work_tree.clone() {
        let rules = ignored.lock().unwrap_or_else(|poison| poison.into_inner());
        let dirs = collect_watch_dirs(&work_tree, &work_tree, &rules, WATCH_DIR_CAP);
        drop(rules);
        match dirs {
            None => degrade(&entry),
            Some(dirs) => {
                let root_for_ignore = work_tree.clone();
                let ignored_for_cb = ignored.clone();
                let tx_tree = tx_events.clone();
                let mut tree = notify::RecommendedWatcher::new(
                    move |result: Result<notify::Event, notify::Error>| {
                        let event = match result {
                            Ok(event) => event,
                            Err(_) => {
                                let _ = tx_tree.send(WatchMessage::Error);
                                return;
                            }
                        };
                        if !crate::file_watch::is_change_event(&event.kind) {
                            return;
                        }
                        let rules = ignored_for_cb.lock().unwrap_or_else(|poison| poison.into_inner());
                        let relevant: Vec<&PathBuf> =
                            event.paths.iter().filter(|path| !rules.is_ignored(&root_for_ignore, path)).collect();
                        drop(rules);
                        if relevant.is_empty() {
                            return;
                        }
                        let _ = tx_tree.send(WatchMessage::Worktree);
                        // Le cartelle nuove e quelle sparite le gestisce il
                        // task (gli serve il watcher, che vive li').
                        if !matches!(
                            event.kind,
                            notify::EventKind::Create(_)
                                | notify::EventKind::Remove(_)
                                | notify::EventKind::Modify(notify::event::ModifyKind::Name(_))
                        ) {
                            return;
                        }
                        let mut new_dirs = Vec::new();
                        let mut gone = Vec::new();
                        for path in relevant {
                            if path.is_dir() {
                                new_dirs.push(path.clone());
                            } else if !path.exists() {
                                gone.push(path.clone());
                            }
                        }
                        if !gone.is_empty() {
                            let _ = tx_tree.send(WatchMessage::Gone(gone));
                        }
                        if !new_dirs.is_empty() {
                            let _ = tx_tree.send(WatchMessage::NewDirs(new_dirs));
                        }
                    },
                    notify::Config::default(),
                )
                .map_err(|error| format!("git worktree watcher: {error}"))?;
                let mut observed = HashSet::with_capacity(dirs.len());
                for dir in dirs {
                    tree.watch(&dir, notify::RecursiveMode::NonRecursive)
                        .map_err(|error| format!("git worktree watcher {}: {error}", dir.display()))?;
                    observed.insert(dir);
                }
                tree_watch = Some(TreeWatch { watcher: tree, observed });
            }
        }
    }

    let entry_clone = entry.clone();
    let root_text = entry.root.clone();
    let app_handle = app;
    let ignored_for_task = ignored.clone();
    let work_tree_for_task = work_tree.clone();
    let error_slot = git_watcher_error.clone();
    entry.watched.store(true, Ordering::SeqCst);
    let health = current_health(&entry);
    // Il watcher dell'albero vive nel task (serve a registrare le cartelle
    // nuove): muore con lui, quando la corsia o il progetto si chiudono.
    let task = tokio::spawn(async move {
        use tokio::time::Instant as TokioInstant;
        let mut pending_git = false;
        let mut pending_tree = false;
        let mut last_fire = TokioInstant::now() - DEBOUNCE;
        let mut last_ignored_reload = Instant::now();
        let mut pending_dirs: Vec<PathBuf> = Vec::new();
        let mut dirs_due: Option<TokioInstant> = None;
        let mut dead = false;
        macro_rules! fire {
            () => {{
                let source = if pending_git { "git" } else { "worktree" };
                pending_git = false;
                pending_tree = false;
                last_fire = TokioInstant::now();
                let generation = entry_clone.bump();
                entry_clone.invalidate();
                let event = GitStateEvent {
                    root: root_text.clone(),
                    generation,
                    source: source.to_string(),
                };
                let _ = EVENTS.send(event.clone());
                if let Some(app) = app_handle.as_ref() {
                    use tauri::Emitter;
                    let _ = app.emit(EVENT, event);
                }
            }};
        }
        loop {
            // Fronte di salita: il primo cambiamento dopo una pausa esce
            // subito; gli altri si fondono in un solo evento ogni 200 ms. Il
            // vecchio debounce «solo dopo la quiete» non produceva nulla
            // durante una raffica (merge, build) e il limite di 300 ms non
            // poteva reggere (PF-G2).
            if (pending_git || pending_tree) && last_fire.elapsed() >= DEBOUNCE {
                fire!();
            }
            if dead {
                break;
            }
            tokio::select! {
                _ = &mut stop_rx => break,
                message = rx_events.recv() => match message {
                    Some(WatchMessage::Git) => pending_git = true,
                    Some(WatchMessage::Worktree) => pending_tree = true,
                    Some(WatchMessage::NewDirs(dirs)) => {
                        if tree_watch.is_some() {
                            pending_dirs.extend(dirs);
                            dirs_due.get_or_insert_with(|| TokioInstant::now() + NEW_DIRS_DEBOUNCE);
                        }
                    }
                    Some(WatchMessage::Gone(paths)) => {
                        if let Some(tree) = tree_watch.as_mut() {
                            for path in &paths {
                                tree.forget(path);
                            }
                        }
                    }
                    Some(WatchMessage::Error) => dead = true,
                    None => break,
                },
                // Attesa del fronte di discesa: dopo 200 ms dall'ultimo evento
                // gia' emesso si emette il residuo accumulato.
                _ = tokio::time::sleep_until(last_fire + DEBOUNCE), if pending_git || pending_tree => {}
                _ = tokio::time::sleep_until(dirs_due.unwrap_or_else(TokioInstant::now)), if dirs_due.is_some() => {
                    dirs_due = None;
                    let batch = std::mem::take(&mut pending_dirs);
                    if let (Some(tree), Some(work_tree)) = (tree_watch.as_mut(), work_tree_for_task.as_ref()) {
                        if last_ignored_reload.elapsed() > Duration::from_secs(2) {
                            last_ignored_reload = Instant::now();
                            if let Some(paths) = git_paths(&entry_clone.path) {
                                let mut rules = ignored_for_task.lock().unwrap_or_else(|poison| poison.into_inner());
                                *rules = IgnoreRules::load(&paths);
                            }
                        }
                        let mut overflow = false;
                        for dir in batch {
                            if tree.observed.contains(&dir) {
                                continue;
                            }
                            // Il lock delle regole si rilascia prima di `watch`:
                            // puo' attendere il thread di notify, che usa le
                            // stesse regole nel callback.
                            let found = {
                                let rules = ignored_for_task.lock().unwrap_or_else(|poison| poison.into_inner());
                                collect_watch_dirs(work_tree, &dir, &rules, WATCH_DIR_CAP)
                            };
                            if !found.is_some_and(|found| tree.add(found)) {
                                overflow = true;
                                break;
                            }
                            // I file scritti prima della registrazione non
                            // danno eventi: una rilettura li prende.
                            pending_tree = true;
                        }
                        if overflow {
                            tree_watch = None;
                            degrade(&entry_clone);
                            pending_tree = true;
                        }
                    }
                }
            }
        }
        // Watcher finito (errore o cartella rimossa): le letture successive
        // rileggono fresche finche' qualcuno non lo riarma.
        entry_clone.watched.store(false, Ordering::SeqCst);
        entry_clone.invalidate();
        if let Some(error) = error_slot.lock().unwrap_or_else(|poison| poison.into_inner()).take() {
            crate::studio_log::info("git_state", format!("watcher fermato per {}: {error}", entry_clone.root));
        }
    });

    *guard = Some(WatchHandle {
        _watcher: watcher,
        task,
        stop: Some(stop_tx),
    });
    Ok(health)
}


/// File della cartella Git che cambiano lo stato: HEAD, index, refs, il
/// pacchetto dei rif, un merge o un rebase in corso, la configurazione.
fn is_git_state_path(git_forms: &[String], common_forms: &[String], path: &Path) -> bool {
    let text = watch_path(path);
    let mut relative = None;
    for form in git_forms.iter().chain(common_forms.iter()) {
        if let Some(rest) = text.strip_prefix(form.as_str()) {
            relative = Some(rest.trim_start_matches('/'));
            break;
        }
    }
    let Some(relative) = relative else {
        // Fallback: la parte dopo il primo `.git/` della forma normalizzata.
        return text
            .split("/.git/")
            .nth(1)
            .is_some_and(relative_looks_like_state);
    };
    relative_looks_like_state(relative)
}

fn relative_looks_like_state(relative: &str) -> bool {
    let mut parts = relative.split('/').filter(|part| !part.is_empty());
    let Some(top) = parts.next() else {
        return true;
    };
    // Su Windows `normalize_for_compare` porta tutto in minuscolo: i nomi si
    // confrontano senza cassa, o `HEAD` e `MERGE_HEAD` non scatterebbero mai
    // (RV11-01).
    let is = |name: &str, candidates: &[&str]| candidates.iter().any(|candidate| name.eq_ignore_ascii_case(candidate));
    // `worktrees/<nome>/HEAD` e' l'HEAD di una corsia.
    if top.eq_ignore_ascii_case("worktrees") {
        return parts
            .next_back()
            .is_some_and(|name| is(name, &["HEAD", "index", "MERGE_HEAD", "commondir"]));
    }
    is(
        top,
        &[
            "refs", "reftable", "HEAD", "index", "packed-refs", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD",
            "REBASE_HEAD", "config", "shallow", "rebase-merge", "rebase-apply",
        ],
    )
}

// ---------- Comandi ----------

/// Stato unico del repository (PF-G1): lo leggono barra superiore, pannello
/// Git, albero file e statistiche del diff.
#[tauri::command]
pub async fn git_state_snapshot(project_path: String) -> Result<GitStateSnapshot, String> {
    snapshot(Path::new(&project_path)).await
}

/// Rilettura forzata: controllo di sicurezza, rientro a fuoco, gesto manuale.
/// Alza la generazione prima di leggere, cosi' nessuna cache la intercetta.
#[tauri::command]
pub async fn git_state_refresh(project_path: String) -> Result<GitStateSnapshot, String> {
    snapshot_with(Path::new(&project_path), true).await
}

/// Accende il watcher del repository: da qui in poi `git://state` racconta i
/// cambiamenti e i poll sono solo un controllo di sicurezza (PF-G2). La
/// risposta dice se l'albero di lavoro e' osservato (`live`) o oltre il
/// tetto (`degraded`, D-R5).
#[tauri::command]
pub async fn git_state_watch(app: tauri::AppHandle, project_path: String) -> Result<WatchHealth, String> {
    let path = PathBuf::from(&project_path);
    tokio::task::spawn_blocking(move || watch(&path, Some(app)))
        .await
        .map_err(|error| format!("git_state_watch: {error}"))?
}

/// Spegne il watcher di un progetto chiuso o di una corsia rimossa: le
/// handle di sistema non devono accumularsi (PF-G2).
#[tauri::command]
pub async fn git_state_unwatch(project_path: String) -> Result<(), String> {
    let entry = entry_for(Path::new(&project_path));
    let handle = entry.watch.lock().unwrap_or_else(|poison| poison.into_inner()).take();
    entry.watched.store(false, Ordering::SeqCst);
    entry.tree_degraded.store(false, Ordering::SeqCst);
    entry.invalidate();
    drop(handle);
    Ok(())
}

/// Impronta dei file Git senza processi, per il controllo di sicurezza dei
/// progetti di una gemella senza `git-state-beat/1`: con un watcher morto o
/// degradato l'impronta cambia a ogni chiamata, cosi' chi la confronta
/// rilegge lo stato (RV11-02).
#[tauri::command]
pub async fn git_state_fingerprint(project_path: String) -> Result<Option<String>, String> {
    let path = PathBuf::from(&project_path);
    tokio::task::spawn_blocking(move || {
        let report = fingerprint_report(&path);
        match report.watcher {
            WatchHealth::Dead | WatchHealth::Degraded => report.fingerprint.map(|fingerprint| {
                let nonce = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|since| since.as_nanos())
                    .unwrap_or(0);
                format!("{fingerprint}~{nonce}")
            }),
            WatchHealth::None | WatchHealth::Live => report.fingerprint,
        }
    })
    .await
    .map_err(|error| format!("git_state_fingerprint: {error}"))
}

/// Impronte dei repository locali in una sola chiamata, con la salute del
/// watcher (RV11-02). Le gemelle non la usano: per loro l'impronta viaggia
/// nel battito (`beat_state`, RV11-03).
#[tauri::command]
pub async fn git_state_fingerprints(project_paths: Vec<String>) -> Result<Vec<FingerprintReport>, String> {
    if project_paths.len() > MAX_FINGERPRINT_BATCH {
        return Err(format!("git_state_fingerprints: piu' di {MAX_FINGERPRINT_BATCH} percorsi"));
    }
    tokio::task::spawn_blocking(move || {
        project_paths.iter().map(|path| fingerprint_report(Path::new(path))).collect()
    })
    .await
    .map_err(|error| format!("git_state_fingerprints: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_fs::git;
    use std::process::Command;

    fn merge_conflict(root: &Path, branch: &str) {
        let mut cmd = Command::new("git");
        cmd.current_dir(root).args(["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "merge", "--no-edit", branch]);
        crate::git_env::sanitize(&mut cmd);
        let out = cmd.output().unwrap();
        assert_eq!(
            out.status.code(), Some(1),
            "merge {branch}: {}", String::from_utf8_lossy(&out.stderr)
        );
        assert!(root.join(".git/MERGE_HEAD").is_file());
    }

    fn temp(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("git-state-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn init(root: &Path) {
        git(root, &["init", "-q", "--initial-branch=main"]);
        std::fs::write(root.join("a.txt"), "uno\n").unwrap();
        git(root, &["add", "a.txt"]);
        git(
            root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "primo"],
        );
    }

    /// Costruisce un repository con tutti i casi che il piano chiede di
    /// verificare: rinomina, file nuovo, file ignorato, branch con maiuscole.
    fn populated(name: &str) -> PathBuf {
        let root = temp(name);
        init(&root);
        std::fs::write(root.join("b.txt"), "due\n").unwrap();
        git(&root, &["add", "b.txt"]);
        git(&root, &["mv", "a.txt", "a-renamed.txt"]);
        git(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "secondo"],
        );
        std::fs::write(root.join(".gitignore"), "ignored.txt\n").unwrap();
        std::fs::write(root.join("ignored.txt"), "non conta\n").unwrap();
        std::fs::write(root.join("a-renamed.txt"), "uno modificato\n").unwrap();
        std::fs::write(root.join("nuovo.txt"), "riga uno\nriga due\n").unwrap();
        // Cartella nuova con due file: la forma v2 la raggrupperebbe in una
        // voce sola, le decorazioni devono elencare entrambi (P0-4).
        std::fs::create_dir_all(root.join("cartella-nuova")).unwrap();
        std::fs::write(root.join("cartella-nuova/a.txt"), "a\n").unwrap();
        std::fs::write(root.join("cartella-nuova/b.txt"), "b\n").unwrap();
        // Un branch con maiuscole (R-MI-35): su un filesystem che ignora la
        // cassa non se ne possono avere due che differiscono solo per quella.
        git(&root, &["branch", "Feature"]);
        root
    }

    /// PF-G1 / PERF-001: lo stato unico deve coincidere campo per campo con i
    /// comandi che sostituisce, sullo stesso repository.
    #[test]
    fn lo_stato_unico_coincide_con_i_comandi_attuali() {
        let root = populated("equivalenza");
        let snapshot = snapshot_blocking(&root, false).unwrap();

        let diff = crate::projects::git_diff_stats_for_test(root.to_str().unwrap());
        assert_eq!(snapshot.diff_stats, diff);

        let statuses = crate::projects::project_git_status_for_test(root.to_str().unwrap()).statuses;
        assert_eq!(snapshot.statuses, statuses);

        let ignored = crate::projects::git_ignored_sync(root.to_str().unwrap());
        assert_eq!(snapshot.ignored, ignored);

        let numstat = crate::projects::git_working_numstat_for_test(root.to_str().unwrap());
        assert_eq!(snapshot.numstat.len(), numstat.len());
        for (path, value) in numstat {
            assert_eq!(snapshot.numstat.get(&path).map(|entry| (entry.insertions, entry.deletions)), Some((value.insertions, value.deletions)));
        }

        let heads = crate::github::copies::heads_for_test(&root).unwrap();
        assert_eq!(snapshot.heads.len(), heads.len());
        for (expected, actual) in heads.iter().zip(snapshot.heads.iter()) {
            assert_eq!((&actual.name, &actual.commit), (&expected.name, &expected.commit));
        }
        assert_eq!(snapshot.heads_fingerprint, crate::git_state::heads_fingerprint(&root));

        let _ = std::fs::remove_dir_all(&root);
    }

    /// PERF-020: i non tracciati si ricavano da `status -u` invece che da un
    /// `ls-files` in piu'. Cartelle nuove annidate, un repository dentro
    /// l'altro, rinomine e nomi con spazi e accenti danno le stesse
    /// statistiche; da una sottocartella resta il conteggio della sola cartella.
    #[test]
    fn i_non_tracciati_dallo_stato_coincidono_con_ls_files() {
        let root = populated("non-tracciati-ls");
        std::fs::create_dir_all(root.join("nuova/dentro")).unwrap();
        std::fs::write(root.join("nuova/dentro/uno.txt"), "a\nb\n").unwrap();
        std::fs::write(root.join("nuova/con spazio è.txt"), "a\n").unwrap();
        let nested = root.join("annidato");
        std::fs::create_dir_all(&nested).unwrap();
        git(&nested, &["init", "-q"]);
        std::fs::write(nested.join("x.txt"), "x\n").unwrap();
        std::fs::write(root.join("da-rinominare.txt"), "1\n2\n3\n4\n5\n").unwrap();
        git(&root, &["add", "da-rinominare.txt"]);
        git(&root, &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-qm", "base"]);
        git(&root, &["mv", "da-rinominare.txt", "rinominato.txt"]);

        for dir in [root.clone(), root.join("nuova")] {
            let snapshot = snapshot_blocking(&dir, true).unwrap();
            let diff = crate::projects::git_diff_stats_for_test(dir.to_str().unwrap());
            assert_eq!(snapshot.diff_stats, diff, "{}", dir.display());
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// HEAD staccato, merge in corso e repository senza commit: gli stessi
    /// campi delle letture di oggi, senza processi in piu'.
    #[test]
    fn lo_stato_unico_regge_staccato_merge_e_repo_vuoto() {
        let root = populated("casi");
        git(&root, &["checkout", "-q", "Feature"]);
        git(&root, &["checkout", "-q", "--detach", "HEAD"]);
        let snapshot = snapshot_blocking(&root, false).unwrap();
        assert_eq!(snapshot.branch, "(detached)");
        assert!(snapshot.head_commit.is_some());
        assert_eq!(
            snapshot.statuses,
            crate::projects::project_git_status_for_test(root.to_str().unwrap()).statuses
        );

        // Merge in corso con conflitto.
        git(&root, &["checkout", "-q", "main"]);
        std::fs::write(root.join("conflitto.txt"), "main\n").unwrap();
        git(&root, &["add", "conflitto.txt"]);
        git(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "main"],
        );
        git(&root, &["checkout", "-q", "Feature"]);
        std::fs::write(root.join("conflitto.txt"), "feature\n").unwrap();
        git(&root, &["add", "conflitto.txt"]);
        git(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "feature"],
        );
        merge_conflict(&root, "main");
        // Il watcher alzerebbe la generazione: qui si simula, perche' il test
        // non ha una WebView e nessuna watch e' accesa.
        invalidate(&root);
        let merging = snapshot_blocking(&root, false).unwrap();
        assert!(merging.has_uncommitted);
        assert_eq!(
            merging.statuses,
            crate::projects::project_git_status_for_test(root.to_str().unwrap()).statuses,
            "merge in corso: stesse decorazioni"
        );
        git(&root, &["merge", "--abort"]);

        invalidate(&root);
        let empty = temp("vuoto");
        git(&empty, &["init", "-q", "--initial-branch=main"]);
        let empty_status = snapshot_blocking(&empty, false).unwrap();
        assert!(empty_status.is_git);
        assert_eq!(
            empty_status.diff_stats,
            crate::projects::git_diff_stats_for_test(empty.to_str().unwrap())
        );
        assert_eq!(
            empty_status.statuses,
            crate::projects::project_git_status_for_test(empty.to_str().unwrap()).statuses
        );

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&empty);
    }

    fn write_bytes(root: &Path, rel: &str, bytes: &[u8]) {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, bytes).unwrap();
    }

    fn commit_at(root: &Path, date: &str, message: &str) {
        let mut cmd = Command::new("git");
        cmd.current_dir(root)
            .args(["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", message])
            .env("GIT_AUTHOR_DATE", date)
            .env("GIT_COMMITTER_DATE", date);
        crate::git_env::sanitize(&mut cmd);
        let out = cmd.output().unwrap();
        assert!(out.status.success(), "commit '{message}': {}", String::from_utf8_lossy(&out.stderr));
    }

    fn assert_commit_summaries(
        actual: &[crate::github::sync::CommitSummary],
        expected: &[crate::github::sync::CommitSummary],
    ) {
        assert_eq!(actual.len(), expected.len(), "numero di commit");
        for (got, want) in actual.iter().zip(expected) {
            assert_eq!(
                (&got.hash, &got.short_hash, &got.subject, &got.author, &got.date),
                (&want.hash, &want.short_hash, &want.subject, &want.author, &want.date),
            );
        }
    }

    /// PERF-028: ogni campo dello snapshot deve coincidere con quello che
    /// danno i comandi CLI di prima; per i casi comuni la lettura in processo
    /// non deve lanciare nessun processo `git`.
    fn assert_snapshot_matches_cli(root: &Path, zero_spawns: bool) -> GitStateSnapshot {
        let root_text = root.to_string_lossy().to_string();
        // Riferimenti CLI, calcolati prima della misura dei processi.
        let raw_v2 = crate::projects::run_git(&root_text, &["status", "--porcelain=v2", "--branch", "-z"])
            .unwrap_or_default();
        let cli_v2 = parse_status_v2(&raw_v2);
        let raw_v1 = crate::projects::run_git(&root_text, &["status", "--porcelain", "-u", "-z"]).unwrap_or_default();
        let cli_statuses = crate::projects::parse_status_v1_map(&raw_v1);
        let raw_ignored =
            crate::projects::run_git(&root_text, crate::projects::IGNORED_ARGS).unwrap_or_default();
        let cli_ignored = crate::projects::parse_ignored(&raw_ignored);
        let raw_diff = crate::projects::run_git(&root_text, &["diff", "HEAD", "--numstat", "-M"]);
        let cli_numstat = raw_diff
            .as_deref()
            .map(crate::projects::parse_numstat_map)
            .unwrap_or_default();
        let mut cli_diff = match raw_diff.as_deref() {
            Some(raw) => crate::projects::parse_git_diff_stats(raw),
            None => {
                let inside = crate::projects::run_git(&root_text, &["rev-parse", "--is-inside-work-tree"])
                    .is_some_and(|out| out.trim_ascii() == b"true");
                if !inside {
                    GitDiffStats::default()
                } else {
                    GitDiffStats { is_repo: true, ..GitDiffStats::default() }
                }
            }
        };
        if raw_diff.is_some() || cli_diff.is_repo {
            if let Some(raw) = crate::projects::run_git(
                &root_text,
                &["ls-files", "--others", "--exclude-standard", "-z"],
            ) {
                crate::projects::add_untracked_diff_stats(&mut cli_diff, &root_text, &raw);
            }
        }
        let format_arg = "--pretty=format:%H\u{1f}%h\u{1f}%s\u{1f}%an\u{1f}%ar";
        let cli_incoming = if cli_v2.upstream.is_some() && cli_v2.behind > 0 {
            crate::projects::run_git(&root_text, &["log", format_arg, "HEAD..@{u}", "-n", "10"])
                .map(|raw| crate::github::sync::parse_commit_log(&String::from_utf8_lossy(&raw)))
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        let cli_outgoing = if cli_v2.upstream.is_some() && cli_v2.ahead > 0 {
            crate::projects::run_git(&root_text, &["log", format_arg, "@{u}..HEAD", "-n", "10"])
                .map(|raw| crate::github::sync::parse_commit_log(&String::from_utf8_lossy(&raw)))
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        // L'identita' del repository ha una cache sua, di dieci minuti, e senza
        // commit passa da `rev-list`: non fa parte della lettura di stato.
        let _ = identity(root);
        let baseline = spawn_count();
        let snapshot = snapshot_blocking(root, true).unwrap();
        if zero_spawns {
            assert_eq!(spawn_count(), baseline, "lettura in processo senza processi git");
        }
        assert!(snapshot.is_git);
        assert_eq!(snapshot.branch, cli_v2.branch);
        assert_eq!(snapshot.upstream, cli_v2.upstream);
        assert_eq!(snapshot.upstream_gone, cli_v2.upstream_gone);
        assert_eq!((snapshot.ahead, snapshot.behind), (cli_v2.ahead, cli_v2.behind));
        assert_eq!(snapshot.head_commit, cli_v2.head_commit);
        assert_eq!(snapshot.has_uncommitted, cli_v2.has_uncommitted);
        assert_eq!(snapshot.changed_files, cli_v2.changed_files);
        assert_commit_summaries(&snapshot.incoming_commits, &cli_incoming);
        assert_commit_summaries(&snapshot.outgoing_commits, &cli_outgoing);
        assert_eq!(snapshot.statuses, cli_statuses);
        assert_eq!(snapshot.ignored, cli_ignored);
        assert_eq!(snapshot.diff_stats, cli_diff);
        assert_eq!(snapshot.numstat.len(), cli_numstat.len());
        for (path, expected) in cli_numstat {
            let actual = snapshot.numstat.get(&path).unwrap_or_else(|| panic!("numstat mancante: {path}"));
            assert_eq!(
                (actual.insertions, actual.deletions),
                (expected.insertions, expected.deletions),
                "numstat {path}"
            );
        }
        snapshot
    }

    /// PERF-028: stato, diff e file ignorati coincidono con la CLI su tutti i
    /// casi comuni, senza lanciare processi.
    #[test]
    fn gix_e_cli_coincidono_su_stato_diff_e_ignorati() {
        // Pulito.
        let clean = temp("perf-028-clean");
        init(&clean);
        assert_snapshot_matches_cli(&clean, true);
        let _ = std::fs::remove_dir_all(&clean);

        // Modificato in parte in stage e in parte no.
        let modified = temp("perf-028-modified");
        init(&modified);
        write_bytes(&modified, "a.txt", b"uno\ndue\n");
        git(&modified, &["add", "a.txt"]);
        write_bytes(&modified, "a.txt", b"uno\ndue\ntre\n");
        assert_snapshot_matches_cli(&modified, true);
        let _ = std::fs::remove_dir_all(&modified);

        // Aggiunto in stage.
        let added = temp("perf-028-added");
        init(&added);
        write_bytes(&added, "nuovo.txt", b"nuovo\n");
        git(&added, &["add", "nuovo.txt"]);
        assert_snapshot_matches_cli(&added, true);
        let _ = std::fs::remove_dir_all(&added);

        // Cancellato.
        let deleted = temp("perf-028-deleted");
        init(&deleted);
        std::fs::remove_file(deleted.join("a.txt")).unwrap();
        assert_snapshot_matches_cli(&deleted, true);
        let _ = std::fs::remove_dir_all(&deleted);

        // Rinomina in stage con modifica.
        let renamed = temp("perf-028-rename");
        init(&renamed);
        git(&renamed, &["mv", "a.txt", "rinominato.txt"]);
        write_bytes(&renamed, "rinominato.txt", b"uno\ndue\n");
        assert_snapshot_matches_cli(&renamed, true);
        let _ = std::fs::remove_dir_all(&renamed);

        // Cartelle non tracciate annidate con spazi e accenti.
        let untracked = temp("perf-028-untracked");
        init(&untracked);
        write_bytes(&untracked, "nuova cartella/sotto è/con spazio è.txt", b"x\n");
        write_bytes(&untracked, "nuova cartella/altro.txt", b"y\n");
        write_bytes(&untracked, "nuovo.txt", b"z\n");
        assert_snapshot_matches_cli(&untracked, true);
        let _ = std::fs::remove_dir_all(&untracked);

        // Cartella ignorata e file ignorato.
        let ignored = temp("perf-028-ignored");
        init(&ignored);
        write_bytes(&ignored, ".gitignore", b"ignorata/\n*.log\n");
        write_bytes(&ignored, "ignorata/a/b.txt", b"i\n");
        write_bytes(&ignored, "x.log", b"l\n");
        assert_snapshot_matches_cli(&ignored, true);
        let _ = std::fs::remove_dir_all(&ignored);

        // File binario modificato.
        let binary = temp("perf-028-binary");
        init(&binary);
        write_bytes(&binary, "bin.dat", b"\x00\x01\x02");
        git(&binary, &["add", "bin.dat"]);
        git(
            &binary,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "bin"],
        );
        write_bytes(&binary, "bin.dat", b"\x00\x01\x03\x04");
        assert_snapshot_matches_cli(&binary, true);
        let _ = std::fs::remove_dir_all(&binary);
    }

    /// PERF-028: branch, upstream, commit in arrivo/partenza, worktree
    /// collegato, sottocartella, conflitto e repository senza commit
    /// coincidono con la CLI, senza processi.
    #[test]
    fn gix_e_cli_coincidono_su_branch_commit_worktree_e_conflitti() {
        // HEAD staccato.
        let detached = temp("perf-028-detached");
        init(&detached);
        git(&detached, &["checkout", "-q", "--detach", "HEAD"]);
        write_bytes(&detached, "a.txt", b"uno\ndue\n");
        assert_snapshot_matches_cli(&detached, true);
        let _ = std::fs::remove_dir_all(&detached);

        // Nessun commit.
        let unborn = temp("perf-028-unborn");
        git(&unborn, &["init", "-q", "--initial-branch=main"]);
        write_bytes(&unborn, "nuovo.txt", b"nuovo\n");
        git(&unborn, &["add", "nuovo.txt"]);
        write_bytes(&unborn, "non.txt", b"non\n");
        assert_snapshot_matches_cli(&unborn, true);
        let _ = std::fs::remove_dir_all(&unborn);

        // Upstream avanti e indietro, con date fisse per il testo relativo.
        let upstream = temp("perf-028-upstream");
        init(&upstream);
        git(&upstream, &["checkout", "-q", "-b", "remoto"]);
        write_bytes(&upstream, "r.txt", b"remoto\n");
        git(&upstream, &["add", "r.txt"]);
        commit_at(&upstream, "2020-01-02T12:00:00Z", "commit remoto");
        let remote_commit = git(&upstream, &["rev-parse", "HEAD"]);
        git(&upstream, &["checkout", "-q", "main"]);
        write_bytes(&upstream, "l.txt", b"locale\n");
        git(&upstream, &["add", "l.txt"]);
        commit_at(&upstream, "2020-06-02T12:00:00Z", "commit locale");
        git(&upstream, &["remote", "add", "origin", "https://example.invalid/repo.git"]);
        git(&upstream, &["config", "branch.main.remote", "origin"]);
        git(&upstream, &["config", "branch.main.merge", "refs/heads/main"]);
        git(&upstream, &["update-ref", "refs/remotes/origin/main", &remote_commit]);
        git(&upstream, &["branch", "-q", "-D", "remoto"]);
        assert_snapshot_matches_cli(&upstream, true);
        let _ = std::fs::remove_dir_all(&upstream);

        // Upstream configurato ma rif remoto assente.
        let gone = temp("perf-028-gone");
        init(&gone);
        git(&gone, &["remote", "add", "origin", "https://example.invalid/repo.git"]);
        git(&gone, &["config", "branch.main.remote", "origin"]);
        git(&gone, &["config", "branch.main.merge", "refs/heads/main"]);
        assert_snapshot_matches_cli(&gone, true);
        let _ = std::fs::remove_dir_all(&gone);

        // Worktree collegato con una modifica locale.
        let worktree = temp("perf-028-worktree");
        init(&worktree);
        let lane = std::env::temp_dir().join(format!("git-state-perf-028-lane-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&lane);
        git(&worktree, &["worktree", "add", "-q", lane.to_str().unwrap(), "-b", "lane"]);
        write_bytes(&lane, "a.txt", b"uno\nlane\n");
        assert_snapshot_matches_cli(&lane, true);
        let _ = std::fs::remove_dir_all(&worktree);
        let _ = std::fs::remove_dir_all(&lane);

        // Cartella del progetto dentro una sottocartella del repository.
        let subroot = temp("perf-028-subroot");
        init(&subroot);
        write_bytes(&subroot, "sub/c.txt", b"c\n");
        write_bytes(&subroot, "sub/.gitignore", b"ign/\n");
        git(&subroot, &["add", "sub/c.txt", "sub/.gitignore"]);
        git(
            &subroot,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "sub"],
        );
        write_bytes(&subroot, "sub/c.txt", b"c\nmod\n");
        write_bytes(&subroot, "sub/u.txt", b"u\n");
        write_bytes(&subroot, "sub/ign/i.txt", b"i\n");
        assert_snapshot_matches_cli(&subroot.join("sub"), true);
        let _ = std::fs::remove_dir_all(&subroot);

        // Merge in conflitto.
        let conflict = temp("perf-028-conflict");
        init(&conflict);
        git(&conflict, &["checkout", "-q", "-b", "ramo"]);
        write_bytes(&conflict, "a.txt", b"ramo\n");
        git(&conflict, &["add", "a.txt"]);
        git(
            &conflict,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "ramo"],
        );
        git(&conflict, &["checkout", "-q", "main"]);
        write_bytes(&conflict, "a.txt", b"principale\n");
        git(&conflict, &["add", "a.txt"]);
        git(
            &conflict,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "principale"],
        );
        merge_conflict(&conflict, "ramo");
        assert_snapshot_matches_cli(&conflict, true);
        let _ = std::fs::remove_dir_all(&conflict);
    }

    /// PERF-028: con `core.autocrlf` la lettura resta in processo; un file
    /// CRLF su disco con blob LF e nessuna modifica e' pulito, e una modifica
    /// CRLF da gli stessi conteggi della CLI.
    #[test]
    fn con_autocrlf_la_lettura_resta_in_processo() {
        let root = temp("perf-028-autocrlf");
        git(&root, &["init", "-q", "--initial-branch=main"]);
        git(&root, &["config", "core.autocrlf", "true"]);
        write_bytes(&root, "a.txt", b"uno\r\ndue\r\n");
        git(&root, &["add", "a.txt"]);
        commit_at(&root, "2025-01-01T12:00:00Z", "base");
        let clean = assert_snapshot_matches_cli(&root, true);
        assert!(clean.statuses.is_empty(), "CRLF con blob LF e' pulito: {:?}", clean.statuses);
        assert!(clean.numstat.is_empty());

        write_bytes(&root, "a.txt", b"uno\r\ndue\r\ntre\r\n");
        assert_snapshot_matches_cli(&root, true);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// PERF-028: profilo predefinito di Git for Windows (`autocrlf`,
    /// `symlinks=false`, `filemode=false`, `ignorecase`, `fscache`,
    /// `longpaths`) con CRLF, accenti, rinomina, non tracciati, ignorata e
    /// upstream avanti/indietro: uguaglianza campo per campo e zero processi.
    #[test]
    fn profilo_windows_coincide_con_la_cli_senza_processi() {
        let root = temp("perf-028-windows");
        git(&root, &["init", "-q", "--initial-branch=main"]);
        for (key, value) in [
            ("core.autocrlf", "true"),
            ("core.symlinks", "false"),
            ("core.filemode", "false"),
            ("core.ignorecase", "true"),
            ("core.fscache", "true"),
            ("core.longpaths", "true"),
        ] {
            git(&root, &["config", key, value]);
        }
        write_bytes(&root, "pagina è.txt", b"uno\r\ndue\r\n");
        write_bytes(&root, "altro è.txt", b"alfa\r\nbeta\r\n");
        write_bytes(&root, "vecchio.txt", b"base\n");
        write_bytes(&root, ".gitignore", b"ignorata/\n");
        git(&root, &["add", "."]);
        commit_at(&root, "2025-01-01T12:00:00Z", "base");

        // Commit remoto e locale con date fisse: upstream avanti e indietro.
        git(&root, &["checkout", "-q", "-b", "remoto"]);
        write_bytes(&root, "remoto.txt", b"r\n");
        git(&root, &["add", "remoto.txt"]);
        commit_at(&root, "2025-01-02T12:00:00Z", "remoto");
        let remote_commit = git(&root, &["rev-parse", "HEAD"]);
        git(&root, &["checkout", "-q", "main"]);
        write_bytes(&root, "locale.txt", b"l\n");
        git(&root, &["add", "locale.txt"]);
        commit_at(&root, "2025-03-02T12:00:00Z", "locale");
        git(&root, &["remote", "add", "origin", "https://example.invalid/repo.git"]);
        git(&root, &["config", "branch.main.remote", "origin"]);
        git(&root, &["config", "branch.main.merge", "refs/heads/main"]);
        git(&root, &["update-ref", "refs/remotes/origin/main", &remote_commit]);
        git(&root, &["branch", "-q", "-D", "remoto"]);

        // Modifiche: rinomina in stage con accento, CRLF modificato,
        // cartella annidata non tracciata e cartella ignorata.
        git(&root, &["mv", "vecchio.txt", "nuovo è.txt"]);
        write_bytes(&root, "altro è.txt", b"alfa\r\nbeta\r\ngamma\r\n");
        write_bytes(&root, "cartella/sub/non tracciato.txt", b"x\n");
        write_bytes(&root, "ignorata/i.txt", b"i\n");

        let snapshot = assert_snapshot_matches_cli(&root, true);
        assert_eq!(snapshot.statuses.get("nuovo è.txt").map(String::as_str), Some("R"));
        assert_eq!(snapshot.statuses.get("altro è.txt").map(String::as_str), Some("M"));
        assert!(!snapshot.statuses.contains_key("pagina è.txt"), "CRLF invariato resta pulito");
        assert!(snapshot.ignored.iter().any(|path| path == "ignorata"));
        assert_eq!(snapshot.upstream.as_deref(), Some("origin/main"));
        assert_eq!((snapshot.ahead, snapshot.behind), (1, 1));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Una cartella con solo file ignorati: git elenca anche il contenuto, gix
    /// la riassume. L'albero deve ricevere lo stesso elenco da entrambi.
    #[test]
    fn cartelle_con_soli_file_ignorati_coincidono_con_la_cli() {
        let root = temp("perf-028-ignorati");
        init(&root);
        write_bytes(&root, ".gitignore", b"*.log\n/gen/schemas\nbuild/\n");
        for path in [
            "x/1.log", "x/2.log", "a/b/c/z.log", "misti/1.log", "misti/n.txt",
            "gen/schemas/sub/f", "gen2/build/o/f", "tra/solo/q.log",
        ] {
            write_bytes(&root, path, b"1\n");
        }
        write_bytes(&root, "tra/tracciato.txt", b"1\n");
        git(&root, &["add", "tra/tracciato.txt", ".gitignore"]);
        let snapshot = assert_snapshot_matches_cli(&root, true);
        assert_eq!(snapshot.ignored, ["a", "gen", "gen2", "misti/1.log", "tra/solo", "x"]);
        // Dalla cartella tutta ignorata risponde la CLI, con gli stessi dati.
        assert_snapshot_matches_cli(&root.join("x"), false);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Misura su un repository vero (questo), da lanciare a mano o nel cloud:
    /// PERF-028 esiste per Windows, dove ogni avvio di `git.exe` viene
    /// ispezionato, e il guadagno si vede solo li'. I tempi valgono con le
    /// ottimizzazioni (`CARGO_PROFILE_DEV_OPT_LEVEL=2`): senza, gix e' circa
    /// dieci volte piu' lento.
    #[test]
    #[ignore = "misura: cargo test tempi_delle_letture -- --ignored --nocapture"]
    fn tempi_delle_letture_su_questo_repository() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let root_text = root.to_string_lossy().to_string();
        assert_snapshot_matches_cli(root, true);
        let median = |mut samples: Vec<Duration>| {
            samples.sort();
            samples[samples.len() / 2]
        };
        let mut in_process = Vec::new();
        let mut cli = Vec::new();
        for _ in 0..7 {
            let start = Instant::now();
            let facts = crate::git_read::snapshot_facts(root).expect("lettura in processo");
            in_process.push(start.elapsed());
            drop(facts);
            let start = Instant::now();
            run_git_together(
                &root_text,
                [
                    Some(&["status", "--porcelain=v2", "--branch", "-z"][..]),
                    Some(&["status", "--porcelain", "-u", "-z"][..]),
                    Some(&["diff", "HEAD", "--numstat", "-M"][..]),
                    Some(crate::projects::IGNORED_ARGS),
                ],
            );
            cli.push(start.elapsed());
        }
        println!("PERF-028 in processo {:?}, quattro processi git insieme {:?}", median(in_process), median(cli));
    }

    /// PF-Q1: l'identita' si aggiorna quando cambia origin o arriva un primo
    /// commit, e nei worktree (dove `.git` e' un file) non resta vuota.
    #[test]
    fn identita_aggiornata_dopo_origin_e_nei_worktree() {
        let root = temp("identita");
        git(&root, &["init", "-q", "--initial-branch=main"]);
        assert_eq!(identity(&root), (None, None), "nessun commit: nessuna radice");

        std::fs::write(root.join("a.txt"), "uno\n").unwrap();
        git(&root, &["add", "a.txt"]);
        git(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "primo"],
        );
        // L'impronta cambia insieme al primo commit: la cache non resta ferma.
        let (_, root_commit) = identity(&root);
        assert_eq!(root_commit, Some(git_out(&root, &["rev-list", "--max-parents=0", "HEAD"])));

        git(&root, &["remote", "add", "origin", "https://github.com/Owner/Repo.git"]);
        let (slug, _) = identity(&root);
        assert_eq!(slug.as_deref(), Some("owner/repo"));

        let lane = std::env::temp_dir().join(format!("git-state-lane-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&lane);
        git(&root, &["worktree", "add", "-q", lane.to_str().unwrap(), "-b", "lane"]);
        assert!(lane.join(".git").is_file());
        let (lane_slug, lane_root) = identity(&lane);
        assert_eq!(lane_slug.as_deref(), Some("owner/repo"), "worktree: stessa identita'");
        assert_eq!(lane_root, root_commit);

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&lane);
    }

    /// Simula un watcher acceso senza avviarlo davvero (le cache si servono
    /// solo con un watcher vivo, P0-2).
    fn mark_watched(root: &Path) {
        entry_for(root).watched.store(true, Ordering::SeqCst);
    }

    #[test]
    fn la_cache_vale_solo_con_watcher_e_senza_gitwatch() {
        assert!(cache_allowed(true, false));
        assert!(!cache_allowed(false, false), "senza watcher nessuno invaliderebbe");
        assert!(!cache_allowed(true, true), "legacy GitWatch: letture fresche");
        assert!(!cache_allowed(false, true));
    }

    /// Simula l'invalidazione del watcher: generazione nuova e cache vuota.
    fn invalidate(root: &Path) {
        let entry = entry_for(root);
        entry.bump();
        entry.invalidate();
    }

    fn git_out(dir: &Path, args: &[&str]) -> String {
        let mut cmd = Command::new("git");
        cmd.current_dir(dir).args(args).env("GIT_OPTIONAL_LOCKS", "0");
        crate::git_env::sanitize(&mut cmd);
        let out = cmd.output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// L'impronta delle cime segue i rif locali e non le altre macchine.
    #[test]
    fn impronta_delle_cime_cambia_con_i_rif_locali() {
        let root = temp("impronta");
        init(&root);
        let before = heads_fingerprint(&root).unwrap();
        assert_eq!(before.len(), 16);
        assert_eq!(heads_fingerprint(&root).unwrap(), before);

        git(&root, &["branch", "nuovo"]);
        let after = heads_fingerprint(&root).unwrap();
        assert_ne!(before, after);
        assert!(!after.is_empty());
        assert_eq!(Some(after), snapshot_blocking(&root, false).unwrap().heads_fingerprint);

        let _ = std::fs::remove_dir_all(&root);
    }

    /// L'impronta dei file cambia quando cambia HEAD, senza processi.
    #[test]
    fn impronta_dei_file_segue_head() {
        let root = temp("file-impronta");
        init(&root);
        let before = fingerprint(&root).unwrap();
        std::fs::write(root.join("a.txt"), "due\n").unwrap();
        git(&root, &["add", "a.txt"]);
        git(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "secondo"],
        );
        assert_ne!(before, fingerprint(&root).unwrap());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// PERF-020: lo snapshot tenuto per il riuso resta solo finche' qualcuno
    /// aspetta il cancello, e l'invalidazione lo libera subito.
    #[test]
    fn lo_snapshot_in_attesa_di_riuso_si_libera() {
        let root = populated("riuso");
        let entry = entry_for(&root);
        entry.waiting.store(1, Ordering::SeqCst);
        let _ = snapshot_blocking(&root, true).unwrap();
        assert!(entry.last_read.lock().unwrap().is_some(), "un atteso puo' riusarlo");
        let seq = entry.last_seq.load(Ordering::SeqCst);
        assert!(seq > 0);
        entry.waiting.store(0, Ordering::SeqCst);
        entry.forget_snapshot_if_idle();
        assert!(entry.last_read.lock().unwrap().is_none(), "senza attese si libera");
        assert_eq!(entry.last_seq.load(Ordering::SeqCst), seq, "resta la sequenza");

        entry.waiting.store(1, Ordering::SeqCst);
        let _ = snapshot_blocking(&root, true).unwrap();
        assert!(entry.last_read.lock().unwrap().is_some());
        entry.waiting.store(0, Ordering::SeqCst);
        invalidate(&root);
        assert!(entry.last_read.lock().unwrap().is_none(), "l'invalidazione libera lo snapshot");
        assert!(entry.last_seq.load(Ordering::SeqCst) > seq);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// PF-015 / PERF-003: con il watcher acceso un'ora simulata a riposo non
    /// lancia nessun processo `git`. Le letture successive alla prima sono
    /// tutte cache-hit finché la generazione non cambia; un cambiamento vero
    /// costa una lettura e poi torna a zero.
    #[test]
    fn un_ora_a_riposo_non_lancia_processi_git() {
        let root = populated("riposo");
        // Scenario di PERF-003: repository osservato (il watcher si simula, qui
        // non c'e' una WebView a cui emettere).
        mark_watched(&root);
        // Prima lettura: il costo che il watcher paga una volta sola.
        let first = snapshot_blocking(&root, false).unwrap();
        let baseline = spawn_count();

        // Sessanta controlli di sicurezza: cinque ore al ritmo di uno ogni
        // cinque minuti, dieci ore se il ritmo fosse di dieci minuti.
        for _ in 0..60 {
            let cached = snapshot_blocking(&root, false).unwrap();
            assert_eq!(cached.generation, first.generation);
            assert_eq!(cached.head_commit, first.head_commit);
        }
        assert_eq!(spawn_count(), baseline, "a riposo nessun processo git");

        // Un cambiamento: il watcher alza la generazione e svuota la cache.
        std::fs::write(root.join("nuovo-dopo.txt"), "x\n").unwrap();
        let entry = entry_for(&root);
        entry.bump();
        entry.invalidate();
        let refreshed = snapshot_blocking(&root, false).unwrap();
        assert_eq!(refreshed.head_commit, first.head_commit);
        assert_eq!(
            refreshed.changed_files,
            first.changed_files + 1,
            "il file nuovo compare senza riavvii"
        );
        let after_change = spawn_count();
        assert_eq!(after_change, baseline, "un cambiamento vero si rilegge in processo (PERF-028)");
        for _ in 0..60 {
            let _ = snapshot_blocking(&root, false).unwrap();
        }
        assert_eq!(spawn_count(), after_change, "poi di nuovo silenzio");

        // L'impronta dei file non lancia processi (controllo di sicurezza dei
        // progetti non attivi).
        for _ in 0..600 {
            let _ = fingerprint(&root);
        }
        assert_eq!(spawn_count(), after_change);

        entry_for(&root).watched.store(false, Ordering::SeqCst);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// P0-1: con un watcher acceso la cache serve, ma una rilettura forzata
    /// (controllo di sicurezza, fuoco, gesto) vede un cambiamento avvenuto
    /// senza evento.
    #[test]
    fn la_rilettura_forzata_batte_la_cache() {
        let root = populated("forzata");
        mark_watched(&root);
        let first = snapshot_blocking(&root, false).unwrap();
        let cached = snapshot_blocking(&root, false).unwrap();
        assert_eq!(cached.generation, first.generation);

        // Cambiamento esterno senza evento (watcher che ha perso il giro).
        std::fs::write(root.join("nuovo-senza-evento.txt"), "x\n").unwrap();
        let stale = snapshot_blocking(&root, false).unwrap();
        assert_eq!(stale.changed_files, first.changed_files, "la cache resta finche' non la si batte");

        let fresh = snapshot_blocking(&root, true).unwrap();
        assert_eq!(fresh.changed_files, first.changed_files + 1, "la rilettura forzata vede il file");
        assert!(fresh.generation > first.generation, "force alza la generazione");
        entry_for(&root).watched.store(false, Ordering::SeqCst);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// P0-2: senza watcher nessuna cache; con l'interruttore `gitWatch` acceso
    /// il comportamento e' quello di prima (letture sempre fresche).
    #[test]
    fn senza_watcher_o_con_gitwatch_nessuna_cache() {
        let root = populated("senza-watcher");
        let first = snapshot_blocking(&root, false).unwrap();
        std::fs::write(root.join("altro-senza-watcher.txt"), "x\n").unwrap();
        let second = snapshot_blocking(&root, false).unwrap();
        assert_eq!(
            second.changed_files,
            first.changed_files + 1,
            "senza watcher la lettura e' sempre fresca"
        );

        // Con un watcher vivo la cache torna a servire, ma solo entro l'eta'
        // massima: il controllo di sicurezza usa `force` e rilegge (vedi il
        // test `la_rilettura_forzata_batte_la_cache`). Con `GitWatch` acceso
        // `cache_allowed` e' falso: comportamento identico a prima.
        mark_watched(&root);
        let cached = snapshot_blocking(&root, false).unwrap();
        assert_eq!(cached.generation, second.generation);
        entry_for(&root).watched.store(false, Ordering::SeqCst);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// P0-4: le decorazioni elencano ogni file non tracciato anche dentro una
    /// cartella nuova, e `-u` scavalca `status.showUntrackedFiles=no` come
    /// faceva `project_git_status`.
    #[test]
    fn i_file_non_tracciati_in_una_cartella_nuova_restano_visibili() {
        let root = populated("non-tracciati");
        let snapshot = snapshot_blocking(&root, false).unwrap();
        assert_eq!(
            snapshot.statuses.get("cartella-nuova/a.txt").map(String::as_str),
            Some("U")
        );
        assert_eq!(
            snapshot.statuses.get("cartella-nuova/b.txt").map(String::as_str),
            Some("U")
        );
        assert!(!snapshot.statuses.contains_key("cartella-nuova/"));
        assert_eq!(
            snapshot.statuses,
            crate::projects::project_git_status_for_test(root.to_str().unwrap()).statuses,
            "stesse decorazioni del comando di prima"
        );

        // `showUntrackedFiles=no` non nasconde le decorazioni: `-u` lo scavalca.
        git(&root, &["config", "status.showUntrackedFiles", "no"]);
        invalidate(&root);
        let hidden_config = snapshot_blocking(&root, false).unwrap();
        assert_eq!(
            hidden_config.statuses.get("cartella-nuova/a.txt").map(String::as_str),
            Some("U")
        );
        let upstream = crate::github::sync::upstream_status_blocking(root.to_str().unwrap()).unwrap();
        assert_eq!(hidden_config.changed_files, upstream.changed_files, "conteggi come prima");
        assert_eq!(
            hidden_config.statuses,
            crate::projects::project_git_status_for_test(root.to_str().unwrap()).statuses
        );
        git(&root, &["config", "--unset", "status.showUntrackedFiles"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Il budget dell'evento: 300 ms (200 di debounce piu' la latenza del
    /// watcher di sistema, misurata 15-20 ms su macOS). Su Windows
    /// `ReadDirectoryChangesW` consegna con piu' ritardo e le consegne possono
    /// accodarsi: li' il tetto e' 600 ms, comunque sotto il secondo di PERF-003.
    #[cfg(not(windows))]
    const EVENT_BUDGET: Duration = Duration::from_millis(300);
    #[cfg(windows)]
    const EVENT_BUDGET: Duration = Duration::from_millis(600);

    /// PF-G2: commit, checkout, `add`, file nuovo e merge in corso producono
    /// `git://state` entro il budget; a riposo non arriva niente.
    #[test]
    fn il_watcher_annuncia_i_cambiamenti_entro_300_ms() {
        let root = populated("watcher");
        let event_root = entry_for(&root).root.clone();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            watch(&root, None).expect("watcher");
            let mut events = subscribe();
            // Assestamento: gli eventi generati dall'avvio del watcher non
            // contano come cambiamenti.
            drain(&mut events).await;

            // 1. File nuovo.
            std::fs::write(root.join("watcher-nuovo.txt"), "x\n").unwrap();
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "file nuovo");

            // Una cartella comparsa dopo l'avvio deve ricevere un proprio
            // watcher senza bloccare il thread che consegna le notifiche.
            let subfolder = root.join("watcher-sottocartella");
            std::fs::create_dir(&subfolder).unwrap();
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "cartella nuova");
            drain(&mut events).await;
            std::fs::write(subfolder.join("secondo.txt"), "y\n").unwrap();
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "file nella cartella nuova");

            // 2. `git add`.
            git(&root, &["add", "watcher-nuovo.txt"]);
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "add");

            // 3. Commit.
            git(
                &root,
                &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "watcher"],
            );
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "commit");

            // 4. Checkout di un altro branch.
            git(&root, &["checkout", "-q", "Feature"]);
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "checkout");

            // 5. Merge in corso con conflitto: nasce MERGE_HEAD. Serve una
            // divergenza vera: due commit che toccano lo stesso file.
            git(&root, &["checkout", "-q", "-b", "watcher-merge"]);
            std::fs::write(root.join("merge.txt"), "merge\n").unwrap();
            git(&root, &["add", "merge.txt"]);
            git(
                &root,
                &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "merge"],
            );
            git(&root, &["checkout", "-q", "main"]);
            std::fs::write(root.join("merge.txt"), "principale\n").unwrap();
            git(&root, &["add", "merge.txt"]);
            git(
                &root,
                &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "principale"],
            );
            drain(&mut events).await;
            merge_conflict(&root, "watcher-merge");
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "merge in corso");
            git(&root, &["merge", "--abort"]);
            assert!(next_event_within(&mut events, &event_root, EVENT_BUDGET).await, "annullamento del merge");

            // 6. A riposo nessun evento.
            drain(&mut events).await;
            assert!(
                !next_event_within(&mut events, &event_root, Duration::from_millis(700)).await,
                "a riposo nessun evento del repository osservato",
            );
        });
        // Spegne il watcher prima di far cadere il runtime: il task tiene i
        // watcher di sistema e il runtime non deve restare appeso al loro
        // thread di consegna (in produzione lo fa `git_state_unwatch`).
        let handle = entry_for(&root)
            .watch
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .take();
        drop(handle);
        let _ = std::fs::remove_dir_all(&root);
    }

    async fn next_event_within(
        events: &mut tokio::sync::broadcast::Receiver<GitStateEvent>,
        root: &str,
        timeout: Duration,
    ) -> bool {
        tokio::time::timeout(timeout, async {
            loop {
                match events.recv().await {
                    Ok(event) if event.root == root => return true,
                    Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => return false,
                }
            }
        })
        .await
        .unwrap_or(false)
    }

    /// Svuota la coda degli eventi gia' maturati.
    async fn drain(events: &mut tokio::sync::broadcast::Receiver<GitStateEvent>) {
        tokio::time::sleep(Duration::from_millis(350)).await;
        while events.try_recv().is_ok() {}
    }

    /// `status --porcelain=v2 -z`: testate e conteggi restano quelli di
    /// `git_upstream_status`; la mappa per percorso arriva dalla forma v1,
    /// la stessa del vecchio `project_git_status` (P0-4).
    #[test]
    fn testate_e_conteggi_dalla_forma_v2() {
        let raw = b"# branch.oid abc\x00# branch.head main\x001 .M N... 100644 100644 100644 abc abc file.txt\x002 R. N... 100644 100644 100644 abc abc R100 nuovo.txt\x00vecchio.txt\x00? non-tracciato\x00u UU N... 100644 100644 100644 100644 a b c conflitto.txt\x00";
        let status = parse_status_v2(raw);
        assert_eq!(status.branch, "main");
        assert_eq!(status.head_commit.as_deref(), Some("abc"));
        assert_eq!(status.changed_files, 4, "la rinomina conta una volta");
        assert!(status.has_uncommitted);
    }

    /// RV11-01: su Windows `normalize_for_compare` porta i percorsi in
    /// minuscolo; HEAD e i file di merge devono essere riconosciuti lo stesso.
    #[test]
    fn i_file_di_stato_si_riconoscono_senza_cassa() {
        for relative in [
            "HEAD", "head", "MERGE_HEAD", "merge_head", "cherry_pick_head", "rebase_head", "revert_head",
            "worktrees/corsia/head", "worktrees/Corsia/MERGE_HEAD", "Refs/heads/main", "index",
        ] {
            assert!(relative_looks_like_state(relative), "{relative}");
        }
        for relative in ["objects/ab/cdef", "logs/HEAD", "description", "worktrees/corsia/logs"] {
            assert!(!relative_looks_like_state(relative), "{relative}");
        }
    }

    /// RV11-02: un fetch fatto fuori da Studio (`refs/remotes`, `FETCH_HEAD`)
    /// e un ramo annidato riscritto cambiano l'impronta.
    #[test]
    fn l_impronta_segue_fetch_e_rami_annidati() {
        let root = temp("impronta-remoti");
        init(&root);
        let head = git_out(&root, &["rev-parse", "HEAD"]);
        let before = fingerprint(&root).unwrap();
        git(&root, &["update-ref", "refs/remotes/origin/main", &head]);
        let fetched = fingerprint(&root).unwrap();
        assert_ne!(before, fetched, "refs/remotes");
        std::fs::write(root.join(".git/FETCH_HEAD"), format!("{head}\t\tbranch 'main'\n")).unwrap();
        let fetch_head = fingerprint(&root).unwrap();
        assert_ne!(fetched, fetch_head, "FETCH_HEAD");

        git(&root, &["branch", "feature/annidato"]);
        let nested = fingerprint(&root).unwrap();
        std::fs::write(root.join("a.txt"), "due\n").unwrap();
        git(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-am", "secondo"],
        );
        let after_commit = fingerprint(&root).unwrap();
        git(&root, &["update-ref", "refs/heads/feature/annidato", "HEAD"]);
        assert_ne!(nested, after_commit);
        assert_ne!(after_commit, fingerprint(&root).unwrap(), "ramo annidato riscritto");
        let _ = std::fs::remove_dir_all(&root);
    }

    fn refs_fingerprint(root: &Path) -> Option<String> {
        refs_fingerprint_with(&git_paths(root)?)
    }

    #[test]
    fn impronta_rif_copre_le_corsie_mai_aperte() {
        let root = temp("rif-corsie");
        init(&root);
        let worktree = temp("rif-corsie-wt");
        let _ = std::fs::remove_dir_all(&worktree);
        git(
            &root,
            &["worktree", "add", "-q", "-b", "corsia", worktree.to_string_lossy().as_ref()],
        );
        let before = refs_fingerprint(&root).unwrap();
        let worktrees = root.join(".git/worktrees");
        let dir = std::fs::read_dir(&worktrees)
            .unwrap()
            .flatten()
            .next()
            .unwrap()
            .path();
        std::fs::write(dir.join("locked"), "in uso\n").unwrap();
        let locked = refs_fingerprint(&root).unwrap();
        assert_ne!(before, locked, "locked della corsia");
        std::fs::write(dir.join("HEAD"), "ref: refs/heads/altra\n").unwrap();
        assert_ne!(locked, refs_fingerprint(&root).unwrap(), "HEAD della corsia");

        // Formato reftable: un ramo nuovo vive sotto common_dir/reftable.
        let before_reftable = refs_fingerprint(&root).unwrap();
        std::fs::create_dir_all(root.join(".git/reftable")).unwrap();
        std::fs::write(root.join(".git/reftable/tables.list"), "tabella\n").unwrap();
        assert_ne!(before_reftable, refs_fingerprint(&root).unwrap(), "reftable");

        // Da una sottocartella l'impronta non deve lanciare processi git.
        let sub = root.join("sotto");
        std::fs::create_dir_all(sub.join("dir")).unwrap();
        let before_spawns = spawn_count();
        for _ in 0..3 {
            assert!(refs_fingerprint(&sub).is_some());
        }
        assert_eq!(spawn_count(), before_spawns, "sottocartella senza processi");

        let _ = std::fs::remove_dir_all(&worktree);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// RV11-02: la salute del watcher distingue acceso, fermo e assente, e
    /// con un watcher fermo l'impronta singola cambia a ogni chiamata.
    #[test]
    fn la_salute_del_watcher_distingue_vivo_fermo_e_assente() {
        let root = populated("salute");
        assert_eq!(watch_health(&root), WatchHealth::None);
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            assert_eq!(watch(&root, None).unwrap(), WatchHealth::Live);
            assert_eq!(watch_health(&root), WatchHealth::Live);
            assert!(beat_state(&root).unwrap().ends_with(":live"));
            let path = root.to_string_lossy().to_string();
            let live = git_state_fingerprint(path.clone()).await.unwrap();
            assert_eq!(live, git_state_fingerprint(path.clone()).await.unwrap(), "watcher vivo: impronta stabile");

            entry_for(&root).watched.store(false, Ordering::SeqCst);
            assert_eq!(watch_health(&root), WatchHealth::Dead);
            assert!(beat_state(&root).unwrap().ends_with(":dead"));
            let first = git_state_fingerprint(path.clone()).await.unwrap();
            assert_ne!(first, git_state_fingerprint(path.clone()).await.unwrap(), "watcher fermo: si rilegge");

            git_state_unwatch(path).await.unwrap();
            assert_eq!(watch_health(&root), WatchHealth::None);
        });
        let _ = std::fs::remove_dir_all(&root);
    }

    /// RV11-04 / D-R5: la visita si ferma al tetto, e un albero oltre il tetto
    /// mette il repository in modalita' degradata senza errore e senza cache.
    #[test]
    fn oltre_il_tetto_di_cartelle_il_watcher_si_degrada() {
        let root = populated("tetto");
        let rules = IgnoreRules::load(&git_paths(&root).unwrap());
        for index in 0..12 {
            std::fs::create_dir_all(root.join(format!("piccola/{index}"))).unwrap();
        }
        assert!(collect_watch_dirs(&root, &root.join("piccola"), &rules, 5).is_none());
        assert_eq!(collect_watch_dirs(&root, &root.join("piccola"), &rules, 20).map(|dirs| dirs.len()), Some(13));

        for index in 0..WATCH_DIR_CAP {
            std::fs::create_dir_all(root.join(format!("grande/{index}"))).unwrap();
        }
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            assert_eq!(watch(&root, None).unwrap(), WatchHealth::Degraded);
            assert_eq!(watch_health(&root), WatchHealth::Degraded);
            let _ = snapshot_blocking(&root, false).unwrap();
            assert!(entry_for(&root).cached().is_none(), "senza eventi dell'albero nessuna cache");
            git_state_unwatch(root.to_string_lossy().to_string()).await.unwrap();
        });
        let _ = std::fs::remove_dir_all(&root);
    }

    /// RV11-04: le cartelle gia' osservate non si registrano di nuovo e una
    /// cartella rimossa esce dall'insieme con le figlie.
    #[test]
    fn le_cartelle_osservate_si_registrano_una_volta() {
        let root = temp("osservate");
        let dirs: Vec<PathBuf> = (0..200).map(|index| root.join(format!("d{index}"))).collect();
        for dir in &dirs {
            std::fs::create_dir_all(dir.join("figlia")).unwrap();
        }
        let watcher = notify::recommended_watcher(|_: notify::Result<notify::Event>| {}).unwrap();
        let mut tree = TreeWatch { watcher, observed: HashSet::new() };
        assert!(tree.add(dirs.clone()));
        assert_eq!(tree.observed.len(), 200);
        assert!(tree.add(dirs.clone()));
        assert_eq!(tree.observed.len(), 200, "nessuna registrazione doppia");
        assert!(tree.add(vec![dirs[0].join("figlia")]));
        tree.forget(&dirs[0]);
        assert!(!tree.observed.contains(&dirs[0]));
        assert!(!tree.observed.contains(&dirs[0].join("figlia")));
        assert_eq!(tree.observed.len(), 199);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// RV11-09: un repository senza origin non lancia `git remote get-url`
    /// a ogni lettura dell'identita'; con origin la legge dalla config.
    #[test]
    fn l_identita_senza_origin_non_lancia_processi() {
        let root = temp("senza-origin");
        init(&root);
        let paths = git_paths(&root).unwrap();
        let before = spawn_count();
        let (slug, root_commit) = identity_read(&root, &paths);
        assert_eq!(slug, None);
        assert!(root_commit.is_some());
        assert_eq!(spawn_count(), before, "nessun processo git");

        git(&root, &["remote", "add", "origin", "https://github.com/Prova/Repo.git"]);
        let before = spawn_count();
        assert_eq!(identity_read(&root, &paths).0.as_deref(), Some("prova/repo"));
        assert_eq!(spawn_count(), before);
        let _ = std::fs::remove_dir_all(&root);
    }
}
