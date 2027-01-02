pub(crate) mod hub;

use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use std::thread;

use parking_lot::Mutex;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, Response};
use tauri::State;

#[cfg(target_os = "windows")]
pub use crate::process_tree::WindowsJob;

#[derive(Clone)]
pub struct PtySession {
    pub pty_id: u64,
    pub master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub child: Arc<Mutex<Box<dyn Child + Send + Sync>>>,
    pub pid: Option<u32>,
    #[cfg(target_os = "windows")]
    pub job: Option<Arc<WindowsJob>>,
    killed: Arc<AtomicBool>,
    pub cwd: String,
    pub project_id: Option<String>,
    lane_id: Option<String>,
    launch_args: Vec<String>,
    hub: Arc<hub::TerminalHub>,
}

impl PtySession {
    fn resize_physical(&self, cols: u16, rows: u16) -> Result<(), String> {
        self.master.lock().resize(PtySize { cols, rows, pixel_width: 0, pixel_height: 0 })
            .map_err(|error| error.to_string())
    }

    fn set_consumer_size(&self, owner: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.hub.set_size(owner, cols, rows, |cols, rows| self.resize_physical(cols, rows)).map(|_| ())
    }

    fn detach_consumer(&self, owner: &str) -> Result<(), String> {
        self.hub.detach_owner(owner, |cols, rows| self.resize_physical(cols, rows)).map(|_| ())
    }

    pub fn kill_tree(&self) {
        if self.killed.swap(true, Ordering::SeqCst) {
            return;
        }

        // Se il figlio e' gia' stato raccolto (lo fa anche `is_alive` del
        // registro corsie con `try_wait`), il suo PID e' tornato libero e
        // potrebbe appartenere a un processo estraneo: niente segnali per PID.
        // Il Job Object di Windows resta sicuro perche' e' un handle.
        let reaped = self.child.lock().try_wait().ok().flatten().is_some();
        let pid = if reaped { None } else { self.pid };
        #[cfg(not(target_os = "windows"))]
        if reaped {
            if let Some(pgid) = self.pid {
                crate::process_tree::kill_orphaned_group(pgid);
            }
        }
        #[cfg(target_os = "windows")]
        crate::process_tree::kill_process_tree(pid, self.job.as_deref());
        #[cfg(not(target_os = "windows"))]
        crate::process_tree::kill_process_tree(pid);

        // Il lock del figlio vive solo qui dentro: il registro delle corsie
        // interroga `is_alive` tenendo il proprio lock, e conservare i due
        // lock in ordine opposto sarebbe un abbraccio mortale.
        {
            let mut child = self.child.lock();
            let _ = child.kill();
            let _ = child.wait();
        }

        crate::process_tree::unregister_lane_process(
            crate::process_tree::LaneProcessKind::Terminal,
            self.pty_id,
        );
        crate::lane_bridge::revoke_owner("terminal", self.pty_id);
        remove_breadcrumb(self.pty_id);
    }
}

/// Proprieta' del terminale di corsia: il registro (PLAN W11) non apre handle
/// propri, chiede alla sessione che ha avviato l'albero.
impl crate::process_tree::LaneProcessControl for PtySession {
    fn is_alive(&self) -> bool {
        self.child
            .lock()
            .try_wait()
            .map(|status| status.is_none())
            .unwrap_or(false)
    }

    fn stop_and_wait(&self) {
        self.kill_tree();
    }

    fn tree_drained(&self) -> bool {
        #[cfg(target_os = "windows")]
        {
            crate::process_tree::job_drained(self.job.as_deref())
        }
        #[cfg(not(target_os = "windows"))]
        {
            // La shell del PTY e' leader di sessione e di gruppo (setsid di
            // portable-pty): il suo PID e' anche il PGID dell'albero.
            self.pid
                .is_none_or(|pid| !crate::process_tree::process_group_alive(pid))
        }
    }
}

/// Cita un argomento per il singolo passaggio di parsing di `cmd.exe`.
///
/// `portable-pty` cita gia' in stile MSVC chi contiene spazi: dentro quei
/// doppi apici i metacaratteri di `cmd` sono letterali. Chi non contiene
/// spazi passa invece nudo e va neutralizzato con il caret.
#[cfg(target_os = "windows")]
fn cmd_arg(s: &str) -> String {
    if s.is_empty() || s.contains(' ') || s.contains('\t') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if matches!(c, '&' | '|' | '<' | '>' | '^' | '(' | ')' | '!') {
            out.push('^');
        }
        out.push(c);
    }
    out
}

/// Cita un argomento per la riga di comando POSIX shell (single-quoted).
#[cfg(not(target_os = "windows"))]
fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// Prefisso dell'id di terminale che Studio si assegna. `omp` deriva l'id da
/// `WT_SESSION` (packages/tui/src/ttyid.ts) e scrive il breadcrumb
/// `~/.omp/agent/terminal-sessions/wt-<id>` con cwd e file di sessione: e' il
/// solo modo deterministico di sapere quale sessione gira in quale scheda.
/// Fingersi Windows Terminal abilita anche truecolor e gli hyperlink OSC 8.
pub const TERMINAL_ID_PREFIX: &str = "0MP57UD10";

/// Id di terminale per un PTY: stabile dentro l'esecuzione, riconoscibile
/// come nostro, mai in collisione con un UUID vero di Windows Terminal.
pub fn terminal_id(pty_id: u64) -> String {
    format!("{}-{:016}", TERMINAL_ID_PREFIX, pty_id)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySessionInfo {
    pub session_id: String,
    pub session_path: String,
    pub cwd: String,
    pub fresh: bool,
    pub model_selector: Option<String>,
    pub thinking_level: Option<String>,
}

fn session_id_from_path(path: &Path) -> Option<String> {
    let stem = path.file_stem()?.to_string_lossy();
    let session_id = stem
        .rsplit_once('_')
        .map_or(stem.as_ref(), |(_, suffix)| suffix);
    (!session_id.is_empty()).then(|| session_id.to_string())
}

fn read_session_configuration(path: &Path) -> (Option<String>, Option<String>) {
    const TAIL_BYTES: u64 = 128 * 1024;
    let Ok(mut file) = std::fs::File::open(path) else {
        return (None, None);
    };
    let Ok(length) = file.metadata().map(|metadata| metadata.len()) else {
        return (None, None);
    };
    let start = length.saturating_sub(TAIL_BYTES);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return (None, None);
    }
    let mut bytes = Vec::with_capacity((length - start) as usize);
    if file.read_to_end(&mut bytes).is_err() {
        return (None, None);
    }
    let tail = String::from_utf8_lossy(&bytes);
    let mut lines = tail.lines();
    if start > 0 {
        lines.next();
    }

    let mut model_selector = None;
    let mut thinking_level = None;
    for line in lines {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        match value.get("type").and_then(|kind| kind.as_str()) {
            Some("model_change") => {
                if let Some(model) = value.get("model").and_then(|model| model.as_str()) {
                    model_selector = Some(model.to_string());
                }
            }
            Some("thinking_level_change") => {
                if let Some(level) = value.get("thinkingLevel").and_then(|level| level.as_str()) {
                    thinking_level = Some(level.to_string());
                }
            }
            _ => {}
        }
    }
    (model_selector, thinking_level)
}

fn read_session_info(pty_id: u64) -> Result<Option<PtySessionInfo>, String> {
    let Some(mut breadcrumb) = crate::omp_ops::agent_dir() else {
        return Ok(None);
    };
    breadcrumb.push("terminal-sessions");
    breadcrumb.push(format!("wt-{}", terminal_id(pty_id)));

    let content = match std::fs::read_to_string(&breadcrumb) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(crate::tr!(
                format!("Lettura breadcrumb PTY: {}", error),
                format!("Reading PTY breadcrumb: {}", error)
            ))
        }
    };
    let mut lines = content.lines();
    let Some(cwd) = lines.next() else {
        return Ok(None);
    };
    let Some(session_path) = lines.next() else {
        return Ok(None);
    };
    let path = Path::new(session_path.trim_end_matches('\r'));
    let Some(session_id) = session_id_from_path(path) else {
        return Ok(None);
    };
    let fresh = lines
        .next()
        .is_some_and(|line| line.trim_end_matches('\r') == "fresh");
    let (model_selector, thinking_level) = read_session_configuration(path);

    Ok(Some(PtySessionInfo {
        session_id,
        session_path: path.to_string_lossy().into_owned(),
        cwd: cwd.trim_end_matches('\r').to_string(),
        fresh,
        model_selector,
        thinking_level,
    }))
}

#[tauri::command]
pub async fn pty_session_info(
    pty_id: u64,
    manager: State<'_, PtyManager>,
) -> Result<Option<PtySessionInfo>, String> {
    if !manager.sessions.lock().contains_key(&pty_id) {
        return Ok(None);
    }
    tokio::task::spawn_blocking(move || read_session_info(pty_id))
        .await
        .map_err(|error| crate::tr!(
            format!("Lettura sessione PTY: {}", error),
            format!("Reading PTY session: {}", error)
        ))?
}

/// Overlay di configurazione passato con `--config`: non tocca la config
/// dell'utente e vale solo per le sessioni lanciate da Studio.
/// `theme.dark`/`theme.light` puntano al tema scritto da `theme_apply`, e solo
/// se quel file esiste: un nome di tema inesistente farebbe ripiegare `omp`
/// sul tema builtin `dark`, cambiando l'aspetto della TUI dell'utente.
static LAST_OVERLAY: LazyLock<parking_lot::Mutex<Option<String>>> =
    LazyLock::new(|| parking_lot::Mutex::new(None));

fn write_overlay() -> std::path::PathBuf {
    let mut overlay_path = std::env::temp_dir();
    overlay_path.push("omp-studio-overlay.yml");

    let mut yml = String::from("tui:\n  titleState: true\n  hyperlinks: always\nask:\n  timeout: 0\n");
    if crate::omp_ops::studio_theme_file().is_some_and(|p| p.exists()) {
        yml.push_str("theme:\n  dark: ");
        yml.push_str(crate::omp_ops::STUDIO_THEME_NAME);
        yml.push_str("\n  light: ");
        yml.push_str(crate::omp_ops::STUDIO_THEME_NAME);
        yml.push('\n');
    }

    // Memoizzazione in memoria dell'ultimo contenuto scritto: evita I/O superfluo su ogni pty_open (PERF-16).
    let mut last = LAST_OVERLAY.lock();
    let needs_write =
        !matches!(last.as_deref(), Some(previous) if previous == yml && overlay_path.exists());
    if needs_write {
        if let Ok(mut f) = std::fs::File::create(&overlay_path) {
            let _ = f.write_all(yml.as_bytes());
            *last = Some(yml);
        }
    }
    overlay_path
}

/// Sorgente dell'estensione-ponte (tool `studio_diagram`). Inclusa nel
/// binario con `include_str!` dal repo: una sola verita', nessuna risorsa
/// Tauri da configurare.
pub const DIAGRAM_EXTENSION_TS: &str = include_str!("../../../extensions/studio-diagram.ts");
pub const TASKS_EXTENSION_TS: &str = include_str!("../../../extensions/studio-tasks.ts");
pub const LANES_EXTENSION_TS: &str = include_str!("../../../extensions/studio-lanes.ts");
/// Modalita' Piano della chat GUI (`/plan` intercettato da Studio). Nel PTY
/// resta inerte: l'estensione si attiva solo con `OMP_STUDIO_PLAN=gui` o
/// `--mode rpc-ui`, e nel Terminale vale il `/plan` nativo di omp.
pub const PLAN_EXTENSION_TS: &str = include_str!("../../../extensions/studio-plan.ts");
/// `/loop` della chat GUI (rpc-ui). Nel PTY viene caricata come le altre ma
/// resta inerte: nel Terminale vale il `/loop` nativo della TUI.
pub const LOOP_EXTENSION_TS: &str = include_str!("../../../extensions/studio-loop.ts");
/// Estensione dell'obiettivo guidato: proposte dell'agente con un turno a margine.
/// Caricata solo dalla chat GUI (`rpc_open`), non dal terminale.
pub const GOAL_EXTENSION_TS: &str = include_str!("../../../extensions/studio-goal.ts");
/// Tool `studio_headsup` (Gate R40): una frase di fine turno dall'agente.
pub const HEADSUP_EXTENSION_TS: &str = include_str!("../../../extensions/studio-headsup.ts");
/// Quota dei subagenti (SUB-010): riserva o domanda prima del lancio.
pub const QUOTA_EXTENSION_TS: &str = include_str!("../../../extensions/studio-quota.ts");
/// Tool `project_docs` e comando `/diario` (Gate R41): diario e documenti di progetto.
pub const DOCS_EXTENSION_TS: &str = include_str!("../../../extensions/studio-docs.ts");
/// Tool `studio_automations` (AUT-086 / AUT-106): gestione e bozze delle automazioni Studio.
pub const AUTOMATIONS_EXTENSION_TS: &str =
    include_str!("../../../extensions/studio-automations.ts");
/// Estensione ask HTML per RPC: dialoghi a modulo unico senza auto-invio.
/// Non caricata nel PTY nativo (vale l'ask nativo della TUI).
pub const ASK_EXTENSION_TS: &str = include_str!("../../../extensions/studio-ask.ts");
/// Strumenti di Studio Design (SD-002, SD-004, SD-013, SD-015). A differenza
/// delle altre e' un bundle: importa il nucleo di OpenPaper e src/lib/design,
/// e `npm run build:design` lo rigenera in extensions/dist/. Solo chat GUI.
pub const DESIGN_EXTENSION_JS: &str = include_str!("../../../extensions/dist/studio-design.js");
/// Passo dei comandi pesanti e promemoria di raggruppamento (PERF-023, PERF-025).
pub const PACE_EXTENSION_TS: &str = include_str!("../../../extensions/studio-pace.ts");

/// Unica direttiva aggiunta all'avvio: tenerla qui evita divergenze tra GUI,
/// Laboratorio e TUI senza salvarla nei messaggi o nel transcript.
pub const STUDIO_SYSTEM_PROMPT: &str = "Round-trip economy. Batch every already-identifiable independent read, grep, glob, and LSP call in one assistant response. For UI labels, visible text, quoted strings, and screenshot text, search the entire workspace for the most distinctive exact literal before opening files, then read only matching files and targeted line ranges. For screenshots, first extract the most distinctive visible text and run one literal workspace search. Handle a single-file or single-concern task directly; never delegate mere reading or file localization. Delegate only when there are at least two substantial independent workstreams; dispatch them together and continue useful direct work instead of polling. Perform one targeted verification after the final edit; repeat it only if it fails or you edit the code again, and check more deeply only for risky changes such as migrations or possible data loss. Never promise provider parallelism; use correct serial execution when parallel tool calls are unavailable. Delegate long mechanical work (renames, translations, repetitive edits, data collection) to the fastest available subagent type; never change the user's model. Do not repeat a check that is already green on files unchanged since it ran.";

/// Modalita' dei comandi pesanti scelta nelle impostazioni (PERF-023):
/// `auto`, `one`, `two` o `off`. Lo store del frontend scrive `settings.json`
/// nella cartella dati dell'app: si legge a ogni avvio di sessione, cosi' un
/// cambio in Impostazioni vale per le sessioni successive. Qualunque lettura
/// fallita riporta ad `auto`, il default sicuro.
pub fn heavy_command_mode() -> String {
    const MODES: [&str; 4] = ["auto", "one", "two", "off"];
    let Some(path) = settings_file() else {
        return "auto".to_string();
    };
    let Ok(text) = std::fs::read_to_string(path) else {
        return "auto".to_string();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return "auto".to_string();
    };
    let mode = value
        .pointer("/studioSettings/performance/heavyCommands")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("auto");
    if MODES.contains(&mode) {
        mode.to_string()
    } else {
        "auto".to_string()
    }
}

/// File delle impostazioni di Studio. Le sessioni lo ricevono in
/// `OMP_STUDIO_SETTINGS`: `studio-tasks.ts` vi legge le direttive dell'utente.
pub fn settings_file() -> Option<std::path::PathBuf> {
    settings_app_data_dir().map(|dir| dir.join("settings.json"))
}

/// Cartella dati dell'app dove `tauri-plugin-store` scrive `settings.json`.
#[cfg(target_os = "windows")]
fn settings_app_data_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("APPDATA").map(|base| std::path::PathBuf::from(base).join("sh.omp.studio"))
}

/// `~/Library/Application Support/sh.omp.studio` su macOS.
#[cfg(target_os = "macos")]
fn settings_app_data_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("HOME").map(|home| {
        std::path::PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("sh.omp.studio")
    })
}

/// `$XDG_DATA_HOME/sh.omp.studio`, altrimenti `~/.local/share/sh.omp.studio`.
#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
fn settings_app_data_dir() -> Option<std::path::PathBuf> {
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(std::path::PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME").map(|home| {
                std::path::PathBuf::from(home).join(".local").join("share")
            })
        })?;
    Some(base.join("sh.omp.studio"))
}

/// Costruisce il prompt di sistema completo per l'agente principale (RPC e PTY).
///
/// Combina `STUDIO_SYSTEM_PROMPT` con l'addendum per i prototipi del Laboratorio,
/// includendo il percorso assoluto reale dell'indice delle bozze se disponibile.
pub fn main_agent_system_prompt() -> String {
    let drafts_part = match crate::lab::paths::drafts_index_path() {
        Some(path) => format!("; free-idea drafts are listed in {}", path.display()),
        None => String::new(),
    };
    let addendum = format!(
        "OMP Studio Lab prototypes: prototypes built in the Studio Lab for this project are listed in .omp/lab/prototypes.json at the project root (it may be missing){}. Each entry has id, title, summary, status, dates, workspacePath and lastRevision. When the user refers to a Lab prototype, identify it by title, summary and dates (project index first, then drafts), read its sources from workspacePath and its history with git -C <workspacePath> log. Lab workspaces are read-only for you: never modify them. Implement the prototype in this project's own stack and conventions instead of copying the React code verbatim. If workspacePath does not exist on this machine, say so instead of guessing.",
        drafts_part
    );
    format!("{}\n\n{}", STUDIO_SYSTEM_PROMPT, addendum)
}

/// Cartella delle estensioni di Studio: `%LOCALAPPDATA%/omp-studio/extensions`
/// su Windows, `~/.omp-studio/extensions` altrove. Mai dentro `~/.omp`.
fn extensions_dir() -> Option<std::path::PathBuf> {
    static EXTENSIONS_DIR: LazyLock<Option<std::path::PathBuf>> = LazyLock::new(|| {
        let base = if cfg!(target_os = "windows") {
            std::env::var("LOCALAPPDATA").ok()?
        } else {
            std::env::var("HOME").ok()?
        };
        let dir = std::path::Path::new(&base)
            .join(if cfg!(target_os = "windows") {
                "omp-studio"
            } else {
                ".omp-studio"
            })
            .join("extensions");
        std::fs::create_dir_all(&dir).ok()?;
        Some(dir)
    });
    EXTENSIONS_DIR.clone()
}

static VERIFIED_EXTENSIONS: LazyLock<parking_lot::Mutex<HashSet<PathBuf>>> =
    LazyLock::new(|| parking_lot::Mutex::new(HashSet::new()));
/// Un solo scrittore delle estensioni alla volta (RV11-10): la preparazione
/// d'avvio e la prima apertura di una sessione le scrivono in parallelo.
static EXTENSION_WRITES: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// Estrae un'estensione inclusa nel binario e ritorna il percorso da passare
/// a omp con `-e`. Riscrive il file quando il sorgente incluso differisce
/// dalla copia su disco: aggiornando Studio si aggiornano le estensioni.
/// Memoizza per percorso entro il processo: dopo la prima verifica basta una
/// `stat` (esistenza e dimensione) invece di rileggere il file a ogni lancio.
/// La dimensione copre il caso di un'altra istanza di Studio (stabile e
/// nightly insieme) che riscrive la sua versione dell'estensione.
/// None = impossibile scrivere: le sessioni partono comunque, solo senza
/// quell'estensione.
pub fn write_extension(file_name: &str, source: &str) -> Option<String> {
    let path = extensions_dir()?.join(file_name);
    if VERIFIED_EXTENSIONS.lock().contains(&path)
        && std::fs::metadata(&path).is_ok_and(|m| m.len() == source.len() as u64)
    {
        return Some(path.to_string_lossy().to_string());
    }
    // Confronto e scrittura sotto lo stesso lock, e scrittura atomica: un omp
    // che parte nel frattempo legge la versione vecchia o la nuova, mai un
    // file troncato (RV11-10).
    let _writing = EXTENSION_WRITES.lock();
    let stale = match std::fs::read_to_string(&path) {
        Ok(existing) => existing != source,
        Err(_) => true,
    };
    if stale {
        crate::fs_atomic::atomic_write(&path, source.as_bytes()).ok()?;
    }
    {
        let mut guard = VERIFIED_EXTENSIONS.lock();
        guard.insert(path.clone());
    }
    Some(path.to_string_lossy().to_string())
}

/// Gestore dei terminali. Clonabile a costo di un conteggio: `pty_open` deve
/// poterlo portare dentro `spawn_blocking` (S8-06).
#[derive(Clone)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<u64, PtySession>>>,
    next_id: Arc<Mutex<u64>>,
    open_gate: Arc<Mutex<()>>,
}

/// Tetto d'attesa di `close_all` sul main thread (S8-07): oltre, la finestra
/// sembra bloccata. I thread di chiusura continuano da soli.
const CLOSE_ALL_BUDGET: std::time::Duration = std::time::Duration::from_millis(1500);

impl PtyManager {
    pub fn new() -> Self {
        let sessions: Arc<Mutex<HashMap<u64, PtySession>>> = Arc::new(Mutex::new(HashMap::new()));
        let weak = Arc::downgrade(&sessions);
        thread::Builder::new().name("pty-orphans".into()).spawn(move || loop {
            thread::sleep(std::time::Duration::from_secs(30));
            let Some(sessions) = weak.upgrade() else { break; };
            let expired = {
                let mut sessions = sessions.lock();
                let now = std::time::Instant::now();
                let ids: Vec<_> = sessions.iter().filter_map(|(id, session)| {
                    session.hub.orphaned_for(now).filter(|age| *age >= hub::ORPHAN_GRACE)
                        .map(|_| *id)
                }).collect();
                ids.into_iter().filter_map(|id| sessions.remove(&id)).collect::<Vec<_>>()
            };
            for session in expired {
                session.kill_tree();
            }
        }).expect("starting PTY orphan reaper");
        PtyManager {
            sessions,
            next_id: Arc::new(Mutex::new(1)),
            open_gate: Arc::new(Mutex::new(())),
        }
    }

    pub(crate) fn detach_window(&self, owner: &str) {
        for session in self.sessions.lock().values() {
            if let Err(error) = session.detach_consumer(owner) {
                crate::studio_log::info("pty", format!("Ridimensionamento dopo scollegamento: {error}"));
            }
        }
    }

    pub(crate) fn attach(
        &self,
        pty_id: u64,
        sink: Box<dyn hub::ByteSink>,
        owner: String,
        size: (u16, u16),
        after: Option<u64>,
    ) -> Result<(u64, bool), String> {
        let sessions = self.sessions.lock();
        let session = sessions.get(&pty_id).ok_or("Terminal session is unavailable")?;
        session.detach_consumer(&owner)?;
        let attached = session.hub.attach(sink, owner.clone(), Some(size), after)?;
        session.set_consumer_size(&owner, size.0, size.1)?;
        Ok(attached)
    }

    pub fn close_all(&self) {
        let sessions: Vec<(u64, PtySession)> = {
            let mut lock = self.sessions.lock();
            lock.drain().collect()
        };
        // In parallelo: su Unix ogni albero ha fino a 1.5 s per uscire con
        // SIGTERM prima del SIGKILL, e all'uscita dell'app le attese non devono
        // sommarsi una sessione dopo l'altra. L'attesa pero' ha un tetto
        // (S8-07): qui siamo sul main thread, dentro `Destroyed`/`Exit`, e una
        // finestra congelata per secondi sembra un blocco. Chi non e' uscito
        // entro il tetto resta in mano al proprio Job Object/PGID, che il
        // sistema raccoglie alla fine del processo.
        let handles: Vec<_> = sessions
            .into_iter()
            .map(|(pty_id, session)| {
                thread::spawn(move || {
                    session.kill_tree();
                    remove_breadcrumb(pty_id);
                })
            })
            .collect();
        let deadline = std::time::Instant::now() + CLOSE_ALL_BUDGET;
        while std::time::Instant::now() < deadline && handles.iter().any(|h| !h.is_finished()) {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        // `join` blocca solo i thread non ancora finiti: si raccolgono quelli
        // che ci sono, gli altri restano al sistema operativo.
        let remaining: Vec<_> = handles
            .into_iter()
            .filter_map(|handle| handle.is_finished().then_some(handle))
            .collect();
        for handle in remaining {
            let _ = handle.join();
        }
    }
}

// Nota: `PtyManager` non ha piu' `Drop`. E' clonabile (serve a `pty_open` per
// portarlo dentro `spawn_blocking`, S8-06) e un `Drop` su una copia temporanea
// chiuderebbe tutti i terminali. La chiusura all'uscita la fa `lib.rs`
// esplicitamente, in `Destroyed` e in `Exit`.

pub fn remove_breadcrumb(pty_id: u64) {
    if let Some(mut breadcrumb) = crate::omp_ops::agent_dir() {
        breadcrumb.push("terminal-sessions");
        breadcrumb.push(format!("wt-{}", terminal_id(pty_id)));
        let _ = std::fs::remove_file(breadcrumb);
    }
}

/// Toglie la coppia `--resume <id>` quando quella sessione non e' ripristinabile.
/// Il resto degli argomenti resta intatto, compreso un `--resume` valido.
fn drop_unresumable_resume(args: Vec<String>, resumable: impl Fn(&str) -> bool) -> Vec<String> {
    let mut kept = Vec::with_capacity(args.len());
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        if arg != "--resume" {
            kept.push(arg);
            continue;
        }
        match iter.next() {
            Some(session_id) if resumable(&session_id) => {
                kept.push(arg);
                kept.push(session_id);
            }
            // Sia l'id non ripristinabile sia un `--resume` senza valore
            // spariscono: in entrambi i casi omp uscirebbe subito.
            Some(_) | None => {}
        }
    }
    kept
}

/// Risolve la radice del progetto principale. Se `cwd` e' un worktree Git,
/// legge il puntatore `.git` fino alla radice del checkout principale.
pub fn resolve_project_root(cwd: &str) -> Option<String> {
    let mut dir = std::path::PathBuf::from(cwd);
    loop {
        let dot_git = dir.join(".git");
        if dot_git.is_dir() {
            return Some(dir.to_string_lossy().to_string());
        } else if dot_git.is_file() {
            if let Ok(content) = std::fs::read_to_string(&dot_git) {
                for line in content.lines() {
                    if let Some(gitdir_rel) = line.strip_prefix("gitdir:") {
                        let gitdir = dir.join(gitdir_rel.trim());
                        let commondir_file = gitdir.join("commondir");
                        if let Ok(common) = std::fs::read_to_string(commondir_file) {
                            let common_dir = gitdir.join(common.trim());
                            if let Ok(can) = common_dir.canonicalize() {
                                if let Some(parent) = can.parent() {
                                    return Some(parent.to_string_lossy().to_string());
                                }
                            }
                        }
                    }
                }
            }
            return Some(dir.to_string_lossy().to_string());
        }
        if !dir.pop() {
            break;
        }
    }
    None
}

#[tauri::command]
// La firma espone i parametri del comando IPC usati dal frontend.
#[allow(clippy::too_many_arguments)]
pub async fn pty_open(
    cwd: String,
    args: Vec<String>,
    cols: u16,
    rows: u16,
    lane_id: Option<String>,
    project_id: Option<String>,
    on_output: Channel<Response>,
    webview: tauri::Webview,
    manager: State<'_, PtyManager>,
) -> Result<u64, String> {
    let manager = manager.inner().clone();
    let owner = webview.label().to_owned();
    // `open_session` apre un PTY, scrive file e avvia un processo tenendo il
    // gate di apertura: lavoro bloccante, mai su un worker del runtime
    // (S8-06/S1-rpc-08).
    tokio::task::spawn_blocking(move || {
        open_session(
            &manager,
            OpenPtyArgs { cwd, args, cols, rows, lane_id, project_id },
            Box::new(hub::ChannelByteSink(on_output)),
            owner,
        )
    })
    .await
    .map_err(|error| crate::tr!(
        format!("Apertura del terminale interrotta: {}", error),
        format!("Opening the terminal was interrupted: {}", error)
    ))?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenPtyArgs {
    pub cwd: String,
    pub args: Vec<String>,
    pub cols: u16,
    pub rows: u16,
    pub lane_id: Option<String>,
    pub project_id: Option<String>,
}

pub(crate) fn open_session(
    manager: &PtyManager,
    args: OpenPtyArgs,
    sink: Box<dyn hub::ByteSink>,
    owner: String,
) -> Result<u64, String> {
    let OpenPtyArgs { cwd, mut args, cols, rows, lane_id, project_id } = args;
    if args.iter().any(|arg| arg == "--continue") && !crate::session_move::allow_implicit_resume(&cwd) {
        args.retain(|arg| arg != "--continue");
    }
    let arrival = args.windows(2).find(|pair| pair[0] == "--resume")
        .map(|pair| crate::session_move::moved_notice(&pair[1], &cwd)).transpose()?.flatten();
    let main_prompt = match arrival {
        Some(note) => format!("{}\n\n{note}", main_agent_system_prompt()),
        None => main_agent_system_prompt(),
    };
    let _opening = manager.open_gate.lock();
    if cols == 0 || rows == 0 {
        return Err("Terminal dimensions must be positive".into());
    }
    // Il setup e i terminali senza corsia restano indipendenti.
    if lane_id.is_some() && project_id.is_some() {
        let sessions = manager.sessions.lock();
        if let Some(session) = sessions.values().find(|session| {
            session.cwd == cwd && session.lane_id == lane_id
                && session.project_id == project_id && session.launch_args == args
                && !session.killed.load(Ordering::SeqCst)
                && !session.hub.has_owner(&owner)
                && session.child.lock().try_wait().ok().flatten().is_none()
        }) {
            session.hub.attach(sink, owner.clone(), Some((cols, rows)), None)?;
            session.set_consumer_size(&owner, cols, rows)?;
            return Ok(session.pty_id);
        }
    }
    let launch_args = args.clone();
    let hub = Arc::new(hub::TerminalHub::new(cols, rows));
    hub.attach(sink, owner, Some((cols, rows)), None)?;
    let pty_system = native_pty_system();

    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let omp_path = crate::omp_ops::get_omp_binary();
    let pty_id = {
        let mut id_guard = manager.next_id.lock();
        let id = *id_guard;
        *id_guard += 1;
        id
    };

    let overlay_path = write_overlay();
    // FREE-023: in un progetto escluso il ruolo `free` non vale nemmeno nel
    // terminale. La sovrapposizione e' un secondo `--config`, dopo quello del
    // tema: gli strati successivi vincono.
    let project_overlay = if cwd.is_empty() {
        None
    } else {
        crate::free_models::overlay_for_cwd(std::path::Path::new(&cwd))
    };

    // Estensione-ponte per la whiteboard dei diagrammi: vive nel repo di
    // Studio (risorsa inclusa nel binario, scritta accanto all'exe alla
    // prima apertura). Se il file non esiste ancora lo si estrae: nessuna
    // scrittura in ~/.omp, la copia sta in %LOCALAPPDATA%/omp-studio.
    let extension_arg = write_extension("studio-diagram.ts", DIAGRAM_EXTENSION_TS);
    let tasks_extension_arg = write_extension("studio-tasks.ts", TASKS_EXTENSION_TS);
    let lanes_extension_arg = write_extension("studio-lanes.ts", LANES_EXTENSION_TS);
    let plan_extension_arg = write_extension("studio-plan.ts", PLAN_EXTENSION_TS);
    let loop_extension_arg = write_extension("studio-loop.ts", LOOP_EXTENSION_TS);
    let headsup_extension_arg = write_extension("studio-headsup.ts", HEADSUP_EXTENSION_TS);
    let quota_extension_arg = write_extension("studio-quota.ts", QUOTA_EXTENSION_TS);
    let docs_extension_arg = write_extension("studio-docs.ts", DOCS_EXTENSION_TS);
    let automations_extension_arg =
        write_extension("studio-automations.ts", AUTOMATIONS_EXTENSION_TS);
    let pace_extension_arg = write_extension("studio-pace.ts", PACE_EXTENSION_TS);

    // Il `--resume` arriva dal frontend con l'id della sessione da cui si sta
    // passando: se quella sessione non ha ancora un transcript, omp esce con
    // «Session not found» e nel pannello resta la shell nuda invece del TUI.
    let args = drop_unresumable_resume(args, crate::omp_ops::session_transcript_exists);

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut launch_args = vec![
            omp_path.clone(),
            "--config".to_string(),
            overlay_path.to_string_lossy().to_string(),
            "--append-system-prompt".to_string(),
            main_prompt,
        ];
        if let Some(path) = &project_overlay {
            launch_args.push("--config".to_string());
            launch_args.push(path.to_string_lossy().to_string());
        }
        if let Some(ext) = &extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &tasks_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &lanes_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &plan_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &loop_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &headsup_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &quota_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &docs_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &automations_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        if let Some(ext) = &pace_extension_arg {
            launch_args.push("-e".to_string());
            launch_args.push(ext.clone());
        }
        launch_args.extend(args.iter().cloned());

        // `cmd.exe` costa ~45 ms contro i ~700 di PowerShell e con `/k`
        // lascia comunque una shell usabile quando `omp` esce. `start /b
        // /wait` mantiene il processo figlio nello stesso ConPTY, aspetta la
        // sua uscita e, soprattutto, evita il secondo parsing di `call`: un
        // percorso legale come `C:\R&D\omp.exe` conserva cosi' l'ampersand.
        //
        // `%` viene espanso da `cmd` persino dentro i doppi apici, mentre un
        // apice doppio non e' rappresentabile nella sua riga di comando. Per
        // quei soli argomenti patologici `omp` parte direttamente nel ConPTY,
        // con la citazione MSVC di `portable-pty`: si perde la shell residua
        // dopo l'uscita, non la correttezza. Niente PowerShell: su macchine
        // con Sophos il solo avvio termina il processo che lo lancia.
        if launch_args
            .iter()
            .any(|arg| arg.contains('%') || arg.contains('"'))
        {
            let mut c = CommandBuilder::new(&launch_args[0]);
            c.args(&launch_args[1..]);
            c
        } else {
            let mut c = CommandBuilder::new("cmd.exe");
            c.args(["/d", "/v:off", "/k", "start", "", "/b", "/wait"]);
            for arg in &launch_args {
                c.arg(cmd_arg(arg));
            }
            c
        }
    };

    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let default_shell = if cfg!(target_os = "macos") {
            "/bin/zsh"
        } else {
            "/bin/bash"
        };
        let shell = std::env::var("SHELL").unwrap_or_else(|_| default_shell.to_string());
        let mut c = CommandBuilder::new(&shell);
        let mut launch = if std::path::Path::new(&omp_path).exists() {
            let mut launch = format!(
                "{} --config {} --append-system-prompt {}",
                sh_quote(&omp_path),
                sh_quote(&overlay_path.to_string_lossy()),
                sh_quote(&main_prompt)
            );
            if let Some(path) = &project_overlay {
                launch.push_str(" --config ");
                launch.push_str(&sh_quote(&path.to_string_lossy()));
            }
            launch
        } else {
            format!("exec {} -l", sh_quote(&shell))
        };
        // Senza omp resta la sola shell: estensioni e argomenti sono suoi.
        if std::path::Path::new(&omp_path).exists() {
            for ext in [
                &extension_arg,
                &tasks_extension_arg,
                &lanes_extension_arg,
                &plan_extension_arg,
                &loop_extension_arg,
                &headsup_extension_arg,
                &quota_extension_arg,
                &docs_extension_arg,
                &automations_extension_arg,
                &pace_extension_arg,
            ]
            .into_iter()
            .flatten()
            {
                launch.push_str(" -e ");
                launch.push_str(&sh_quote(ext));
            }
            for arg in &args {
                launch.push(' ');
                launch.push_str(&sh_quote(arg));
            }
            launch.push_str(&format!("; exec {} -l", sh_quote(&shell)));
        }

        c.arg("-c");
        c.arg(&launch);
        c
    };
    cmd.cwd(&cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("OMP_STUDIO", "1");
    // Posti per i comandi pesanti degli agenti (PERF-023): letti a ogni
    // avvio di sessione, quindi un cambio in Impostazioni vale subito.
    cmd.env("OMP_STUDIO_HEAVY", heavy_command_mode());
    if let Some(path) = settings_file() {
        cmd.env("OMP_STUDIO_SETTINGS", path);
    }
    // Identifica il terminale per `omp`: senza, niente breadcrumb e nessun
    // modo di sapere quale sessione appartiene a questa scheda.
    cmd.env("WT_SESSION", terminal_id(pty_id));
    cmd.env("PI_FORCE_HYPERLINKS", "1");
    // Il wizard di primo avvio di `omp` non deve comparire in una scheda di
    // lavoro: lo esegue il modal di setup con `omp setup`, che forza le scene
    // e ignora questa variabile. Fuori da Studio l'onboarding nativo resta
    // intatto.
    cmd.env("OMP_SKIP_SETUP", "1");
    if let Some(lane) = &lane_id {
        cmd.env("OMP_LANE_ID", lane);
    }
    if let Some(proj) = &project_id {
        cmd.env("OMP_PROJECT_ID", proj);
    }
    if let Some(locale) = crate::desktop_presence::get_current_locale() {
        cmd.env("OMP_STUDIO_LOCALE", locale);
    }
    if let Some(root) = resolve_project_root(&cwd) {
        cmd.env("OMP_STUDIO_PROJECT_ROOT", root);
    }
    let bridge_creds = if let Some(project) = project_id
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        crate::lane_bridge::issue_token(crate::lane_bridge::BridgeOwner {
            owner_kind: "terminal".to_string(),
            owner_id: pty_id,
            project_id: Some(project.to_string()),
            lane_id: lane_id.clone().filter(|l| !l.trim().is_empty()),
            cwd: cwd.clone(),
        })
    } else {
        None
    };
    if let Some((url, token)) = &bridge_creds {
        cmd.env("OMP_STUDIO_BRIDGE_URL", url);
        cmd.env("OMP_STUDIO_BRIDGE_TOKEN", token);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let current_path = std::env::var("PATH").unwrap_or_default();
        if let Ok(home) = std::env::var("HOME") {
            let extra_paths = format!(
                "{}/.bun/bin:{}/.cargo/bin:{}/.local/bin:/opt/homebrew/bin:/usr/local/bin:{}",
                home, home, home, current_path
            );
            cmd.env("PATH", extra_paths);
        }
        cmd.env("FIG_DISABLE", "1");
    }
    let mut child = match pair.slave.spawn_command(cmd) {
        Ok(c) => c,
        Err(e) => {
            if bridge_creds.is_some() {
                crate::lane_bridge::revoke_owner("terminal", pty_id);
            }
            return Err(format!("spawn_command failed: {}", e));
        }
    };

    // Il figlio e' gia' vivo: se i canali del PTY non si aprono non resta
    // nessuno a possederlo, quindi va abbattuto qui insieme al token del ponte.
    let master_pty = pair.master;
    let channels = master_pty
        .try_clone_reader()
        .and_then(|reader| master_pty.take_writer().map(|writer| (reader, writer)));
    let (reader, writer) = match channels {
        Ok(channels) => channels,
        Err(error) => {
            #[cfg(target_os = "windows")]
            crate::process_tree::kill_process_tree(child.process_id(), None);
            #[cfg(not(target_os = "windows"))]
            crate::process_tree::kill_process_tree(child.process_id());
            let _ = child.kill();
            let _ = child.wait();
            if bridge_creds.is_some() {
                crate::lane_bridge::revoke_owner("terminal", pty_id);
            }
            return Err(error.to_string());
        }
    };

    let master_arc = Arc::new(Mutex::new(master_pty));
    let writer_arc = Arc::new(Mutex::new(writer));

    let pid = child.process_id();

    #[cfg(target_os = "windows")]
    let job = if let Some(proc_id) = pid {
        match WindowsJob::create_for_process(proc_id) {
            Ok(j) => Some(Arc::new(j)),
            Err(e) => {
                eprintln!(
                    "[PTY] Avviso: associazione Job Object fallita per PID {}: {}",
                    proc_id, e
                );
                None
            }
        }
    } else {
        None
    };

    let child = Arc::new(Mutex::new(child));
    let session = PtySession {
        pty_id,
        master: master_arc.clone(),
        writer: writer_arc.clone(),
        child: child.clone(),
        pid,
        #[cfg(target_os = "windows")]
        job,
        killed: Arc::new(AtomicBool::new(false)),
        cwd: cwd.clone(),
        project_id: project_id.clone(),
        lane_id: lane_id.clone(),
        launch_args,
        hub: hub.clone(),
    };

    manager.sessions.lock().insert(pty_id, session.clone());
    // Il flag serve al lettore per distinguere l'uscita spontanea dalla
    // chiusura richiesta: va preso prima che `session` finisca nel registro
    // delle corsie, che la consuma.
    let killed = session.killed.clone();

    // Proprieta' della corsia (PLAN W11): il terminale e tutto cio' che vi si
    // avvia dentro (`dotnet watch`, `npm run dev`, IIS Express) restano dentro
    // il Job Object di questa sessione e vengono attribuiti alla corsia che li
    // ha chiesti. Senza id di progetto non c'e' corsia da servire.
    if let Some(project) = project_id
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        crate::process_tree::register_lane_process(crate::process_tree::LaneProcessRegistration {
            kind: crate::process_tree::LaneProcessKind::Terminal,
            owner_id: pty_id,
            project_id: project.to_string(),
            lane_id: lane_id.clone().unwrap_or_default(),
            workspace_root: cwd.clone(),
            pid,
            label: crate::tr!("Terminale", "Terminal").to_string(),
            control: Arc::new(session),
        });
    }

    // Zero-latency coalescing (PERF-15):
    // Il thread lettore spinge i chunk letti su un canale mpsc in memoria.
    // Il thread forwarder si blocca con `recv()` sul primo chunk (zero latenza aggiunta
    // per singoli tasti o echo) e poi aggrega con `try_recv()` tutti i dati gia'
    // in coda (fino a 256 KiB) prima di emettere un singolo messaggio IPC `on_output.send(...)`.
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    let exit_child = child.clone();
    let exit_hub = hub.clone();
    let exit_sessions = manager.sessions.clone();

    thread::spawn(move || {
        const MAX_COALESCED_BYTES: usize = 256 * 1024;
        let mut pending: Option<Vec<u8>> = None;
        loop {
            let first = match pending.take() {
                Some(chunk) => chunk,
                None => match rx.recv() {
                    Ok(chunk) => chunk,
                    Err(_) => break,
                },
            };
            let mut total = first.len();
            let mut batch = vec![first];

            while total < MAX_COALESCED_BYTES {
                match rx.try_recv() {
                    Ok(next) => {
                        if total + next.len() > MAX_COALESCED_BYTES && total > 0 {
                            pending = Some(next);
                            break;
                        }
                        total += next.len();
                        batch.push(next);
                    }
                    Err(_) => break,
                }
            }

            // Niente merge in un buffer temporaneo: l'hub costruisce il solo
            // messaggio per il consumatore, e i pezzi restano quelli letti.
            hub.publish_chunks(batch);
        }
    });

    thread::spawn(move || {
        let mut buf = [0u8; 65536];
        let mut reader = reader;

        loop {
            match reader.read(&mut buf) {
                Ok(n) if n > 0 => {
                    if tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
                _ => break,
            }
        }

        // Il figlio e' uscito (EOF sul PTY): senza `pty_close` nessuno lo
        // raccoglierebbe, e la finestra aspetterebbe per sempre un terminale
        // morto. Si raccoglie e si annuncia l'uscita con il codice (S8-19).
        // `kill_tree` scrive `killed` prima di toccare il figlio: se e' gia'
        // stato chiamato, questo e' l'EOF di una chiusura richiesta e non
        // c'e' nulla da annunciare.
        //
        // L'EOF puo' precedere di qualche istante l'uscita del processo: si
        // aspetta un attimo per raccoglierlo e avere il codice vero. Se dopo
        // la grazia e' ancora vivo (ha chiuso il terminale ma continua), il
        // terminale e' comunque morto e lo si annuncia senza codice.
        let mut code = None;
        let grace = std::time::Instant::now() + std::time::Duration::from_millis(500);
        loop {
            // Il lock si prende e si rilascia a ogni giro: `kill_tree` lo
            // aspetta, e qui si dorme.
            let status = exit_child.lock().try_wait().ok().flatten();
            match status {
                Some(status) => {
                    code = Some(status.exit_code());
                    break;
                }
                None if std::time::Instant::now() < grace => {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                None => break,
            }
        }
        if !killed.load(Ordering::SeqCst) {
            exit_hub.publish_exit(code);
            crate::lane_bridge::revoke_owner("terminal", pty_id);
            // Il processo e' finito e nessuno chiamera' `pty_close`: senza
            // togliere la sessione, ogni terminale chiuso dal proprio comando
            // resterebbe nella mappa per tutta la vita di Studio. La mappa si
            // rilascia prima di `kill_tree`, che attende fino a un secondo e
            // mezzo l'uscita dell'albero: tenerla qui fermerebbe ogni altro
            // comando sui terminali.
            let removed = exit_sessions.lock().remove(&pty_id);
            if let Some(session) = removed {
                session.kill_tree();
            }
        }
    });
    Ok(pty_id)
}

#[tauri::command]
pub async fn pty_write(
    pty_id: u64,
    data: Vec<u8>,
    manager: State<'_, PtyManager>,
) -> Result<(), String> {
    // Controllo stop/interrupt (Ctrl-C = 0x03, Ctrl-D = 0x04, SIGQUIT = 0x1c) sempre consentito per arrestare lavori
    let is_stop_control =
        data.len() == 1 && (data[0] == 0x03 || data[0] == 0x04 || data[0] == 0x1c);

    let (writer, cwd, project_id) = {
        let sessions = manager.sessions.lock();
        let session = sessions
            .get(&pty_id)
            .ok_or_else(|| crate::tr!(
                format!("PTY {} non disponibile", pty_id),
                format!("PTY {} not available", pty_id)
            ))?;
        (
            session.writer.clone(),
            session.cwd.clone(),
            session.project_id.clone(),
        )
    };

    if !is_stop_control {
        // Risoluzione canonica della root di progetto via project_id autentico (AUT-042):
        // la cwd di un worktree fratello potrebbe differire dalla root canonica;
        // controlliamo e riserviamo la canonical root (con fallback a cwd per sessioni standalone).
        let target_path = project_id
            .as_deref()
            .and_then(crate::automations::project_path_for_id)
            .unwrap_or_else(|| cwd.clone());

        if !target_path.is_empty() {
            // AUT-042: Guardia per impedire input che avvii lavoro sul progetto riservato da automazioni
            if crate::automations::is_project_locked(&target_path, None) {
                return Err(crate::tr!(
                    format!(
                        "Progetto '{}' riservato da un'automazione in esecuzione: input interattivo bloccato (AUT-042)",
                        target_path
                    ),
                    format!(
                        "Project '{}' reserved by a running automation: interactive input blocked (AUT-042)",
                        target_path
                    )
                ));
            }

            // Se l'input invia un comando (Enter), acquisisce l'ammissione interattiva per evitare race con lo scheduler
            if data.contains(&b'\r') || data.contains(&b'\n') {
                if let Err(err) = crate::automations::interactive_admission_async(target_path.to_string()).await {
                    return Err(crate::tr!(
                        format!("Impossibile avviare il comando interattivo: {} (AUT-042)", err),
                        format!("Unable to start the interactive command: {} (AUT-042)", err)
                    ));
                }
            }
        }
    }

    tokio::task::spawn_blocking(move || {
        let mut writer = writer.lock();
        writer
            .write_all(&data)
            .map_err(|error| crate::tr!(
                format!("Scrittura PTY {}: {}", pty_id, error),
                format!("PTY {} write: {}", pty_id, error)
            ))?;
        writer
            .flush()
            .map_err(|error| crate::tr!(
                format!("Flush PTY {}: {}", pty_id, error),
                format!("PTY {} flush: {}", pty_id, error)
            ))
    })
    .await
    .map_err(|e| crate::tr!(format!("Task pty_write: {}", e), format!("Task pty_write: {}", e)))?
}
#[tauri::command]
pub async fn pty_resize(
    pty_id: u64,
    cols: u16,
    rows: u16,
    webview: tauri::Webview,
    manager: State<'_, PtyManager>,
) -> Result<(), String> {
    resize_session(&manager, pty_id, webview.label(), cols, rows)
}

pub(crate) fn resize_session(manager: &PtyManager, pty_id: u64, owner: &str, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = manager.sessions.lock();
    if let Some(session) = sessions.get(&pty_id) {
        if cols == 0 || rows == 0 {
            return Err("Terminal dimensions must be positive".into());
        }
        session.set_consumer_size(owner, cols, rows)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn pty_close(
    pty_id: u64,
    webview: tauri::Webview,
    manager: State<'_, PtyManager>,
) -> Result<(), String> {
    close_session(&manager, pty_id, webview.label()).await
}

pub(crate) async fn close_session(manager: &PtyManager, pty_id: u64, owner: &str) -> Result<(), String> {
    let session = {
        let mut sessions = manager.sessions.lock();
        let Some(session) = sessions.get(&pty_id) else { return Ok(()); };
        if !session.hub.has_owner(owner) { return Ok(()); }
        session.detach_consumer(owner)?;
        if !session.hub.is_orphaned() { return Ok(()); }
        sessions.remove(&pty_id)
    };
    tokio::task::spawn_blocking(move || {
        if let Some(session) = session {
            session.kill_tree();
        }
        crate::lane_bridge::revoke_owner("terminal", pty_id);
        remove_breadcrumb(pty_id);
    })
    .await
    .map_err(|e| crate::tr!(
        format!("Chiusura PTY {}: {}", pty_id, e),
        format!("Closing PTY {}: {}", pty_id, e)
    ))?;
    Ok(())
}

/// Termina forzatamente la sessione PTY e l'intero albero dei processi figli (SIGKILL/taskkill).
#[tauri::command]
pub async fn pty_force_kill(pty_id: u64, manager: State<'_, PtyManager>) -> Result<(), String> {
    // `remove`, non `get`: una sessione abbattuta non deve restare nella mappa,
    // dove `pty_write`/`pty_resize` continuerebbero a trovarla.
    let session = manager.sessions.lock().remove(&pty_id);
    let session = session.ok_or_else(|| crate::tr!(
        format!("Sessione PTY {} non trovata", pty_id),
        format!("PTY session {} not found", pty_id)
    ))?;
    tokio::task::spawn_blocking(move || {
        session.kill_tree();
        remove_breadcrumb(pty_id);
        crate::lane_bridge::revoke_owner("terminal", pty_id);
    })
    .await
    .map_err(|e| crate::tr!(
        format!("Terminazione forzata PTY {}: {}", pty_id, e),
        format!("Forced PTY {} termination: {}", pty_id, e)
    ))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn estrae_id_uuid_dal_nome_sessione_omp() {
        let path = Path::new(
            r"C:\Users\utente\.omp\agent\sessions\progetto\2026-08-24T06-25-03-854Z_01a03271-a569-7000-add2-1e09089f3e60.jsonl",
        );
        assert_eq!(
            session_id_from_path(path).as_deref(),
            Some("01a03271-a569-7000-add2-1e09089f3e60")
        );
    }

    #[test]
    fn legge_ultima_configurazione_dalla_coda_della_sessione() {
        let path = std::env::temp_dir().join(format!(
            "omp-studio-session-config-{}.jsonl",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);

        // Righe piu' vecchie della finestra di coda: la funzione legge gli
        // ultimi 128 KiB, quindi la configurazione iniziale di una sessione
        // lunghissima resta invisibile e vince quella recente.
        let mut content = String::new();
        content.push_str(
            "{\"type\":\"model_change\",\"model\":\"anthropic/claude-opus-5\"}\n\
             {\"type\":\"thinking_level_change\",\"thinkingLevel\":\"low\"}\n",
        );
        while content.len() < 200 * 1024 {
            content.push_str("{\"type\":\"message\",\"message\":{\"role\":\"user\"}}\n");
        }
        content.push_str(
            "{\"type\":\"model_change\",\"model\":\"openai-codex/gpt-5.6-sol\"}\n\
             {\"type\":\"thinking_level_change\",\"thinkingLevel\":\"high\"}\n\
             {\"type\":\"model_change\",\"model\":\"anthropic/claude-sonnet-5\"}\n",
        );
        std::fs::write(&path, &content).unwrap();

        let (model, thinking) = read_session_configuration(&path);
        assert_eq!(model.as_deref(), Some("anthropic/claude-sonnet-5"));
        assert_eq!(thinking.as_deref(), Some("high"));

        // File corto: nessuna riga viene scartata, la prima resta leggibile.
        std::fs::write(
            &path,
            "{\"type\":\"model_change\",\"model\":\"google/gemini-3.7-flash\"}\n",
        )
        .unwrap();
        let (model, thinking) = read_session_configuration(&path);
        assert_eq!(model.as_deref(), Some("google/gemini-3.7-flash"));
        assert_eq!(thinking, None);

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn tiene_il_resume_ripristinabile_e_scarta_gli_altri() {
        let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();

        assert_eq!(
            drop_unresumable_resume(
                args(&["--resume", "sessione-viva", "--cwd", "C:/p"]),
                |id| id == "sessione-viva"
            ),
            args(&["--resume", "sessione-viva", "--cwd", "C:/p"])
        );

        // Sessione senza transcript: resta il resto della riga di comando.
        assert_eq!(
            drop_unresumable_resume(
                args(&["--cwd", "C:/p", "--resume", "sessione-fresh"]),
                |_| { false }
            ),
            args(&["--cwd", "C:/p"])
        );

        // `--resume` in coda senza id: omp uscirebbe comunque.
        assert_eq!(
            drop_unresumable_resume(args(&["--cwd", "C:/p", "--resume"]), |_| true),
            args(&["--cwd", "C:/p"])
        );

        // Nessun `--resume`: argomenti invariati.
        assert_eq!(
            drop_unresumable_resume(args(&["-e", "ext.ts"]), |_| false),
            args(&["-e", "ext.ts"])
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn cmd_start_preserva_percorsi_quotati_e_metacaratteri() {
        use std::process::Command;

        assert_eq!(cmd_arg(r"C:\R&D\omp.exe"), r"C:\R^&D\omp.exe");
        assert_eq!(cmd_arg(r"C:\R&D space\omp.exe"), r"C:\R&D space\omp.exe");

        let dir =
            std::env::temp_dir().join(format!("omp-studio-cmd-R&D space-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("creazione cartella smoke cmd");
        let executable = dir.join("whoami.exe");
        let system_root = std::env::var_os("SystemRoot").expect("SystemRoot Windows");
        std::fs::copy(
            std::path::PathBuf::from(system_root)
                .join("System32")
                .join("whoami.exe"),
            &executable,
        )
        .expect("copia executable smoke cmd");

        let output = Command::new("cmd.exe")
            .args(["/d", "/v:off", "/c", "start", "", "/b", "/wait"])
            .arg(cmd_arg(&executable.to_string_lossy()))
            .output()
            .expect("avvio executable via cmd start");
        let _ = std::fs::remove_dir_all(&dir);

        assert!(
            output.status.success(),
            "cmd start fallito: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(!output.stdout.is_empty());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_job_creazione_e_terminazione_child_process() {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let mut child = Command::new("cmd")
            .args(["/c", "timeout", "/t", "10"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .expect("avvio child cmd");

        let pid = child.id();
        let job = WindowsJob::create_for_process(pid);
        assert!(job.is_ok(), "Job Object associato al child process");

        // Termina il Job Object e verifica che il processo sia stato terminato
        if let Ok(j) = job {
            j.terminate();
        }
        let status = child.wait().expect("wait su child");
        assert!(!status.success());
    }
}
