//! Gestione e terminazione ricorsiva dell'albero dei processi per PTY e RPC,
//! piu' il registro di proprieta' dei processi per corsia (Gate R27 / PLAN W11).
//!
//! Assicura che su Windows (tramite Windows Job Object e taskkill) e su macOS/POSIX
//! (tramite segnali di processo e process group) la terminazione forzata abbatta
//! ricorsivamente l'intero albero dei processi figli (bash, nodemon, server dev, dotnet).
//!
//! Il registro sotto (`LaneProcessRegistry`) associa ogni albero avviato da una
//! sessione PTY o RPC alla corsia che lo ha chiesto. Non e' un supervisore
//! separato: ogni voce porta con se' il controllo della sessione che l'ha
//! creata, quindi Studio puo' fermare solo cio' che possiede e non deve mai
//! cercare PID per nome ne' indovinare chi sia il padrone di un processo.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::{SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::Serialize;

#[cfg(target_os = "windows")]
pub struct WindowsJob {
    handle: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(target_os = "windows")]
unsafe impl Send for WindowsJob {}
#[cfg(target_os = "windows")]
unsafe impl Sync for WindowsJob {}

#[cfg(target_os = "windows")]
impl WindowsJob {
    pub fn create_for_process(pid: u32) -> Result<Self, String> {
        use windows_sys::Win32::Foundation::{CloseHandle, FALSE};
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
        };

        unsafe {
            let job_handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job_handle.is_null() {
                return Err(crate::tr!(
            "Creazione Job Object fallita",
            "Job Object creation failed"
        ).to_string());
            }

            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            let res = SetInformationJobObject(
                job_handle,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if res == 0 {
                CloseHandle(job_handle);
                return Err(crate::tr!(
            "Configurazione Job Object (KILL_ON_JOB_CLOSE) fallita",
            "Job Object configuration (KILL_ON_JOB_CLOSE) failed"
        ).to_string());
            }

            let proc_handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, FALSE, pid);
            if proc_handle.is_null() {
                CloseHandle(job_handle);
                return Err(crate::tr!(
                    format!("Apertura processo PID {} fallita", pid),
                    format!("Opening PID {} failed", pid)
                ));
            }

            let assign_res = AssignProcessToJobObject(job_handle, proc_handle);
            CloseHandle(proc_handle);

            if assign_res == 0 {
                CloseHandle(job_handle);
                return Err(crate::tr!(
                    format!("Assegnazione processo {} al Job Object fallita", pid),
                    format!("Assigning process {} to the Job Object failed", pid)
                ));
            }

            Ok(Self { handle: job_handle })
        }
    }

    pub fn terminate(&self) {
        use windows_sys::Win32::System::JobObjects::TerminateJobObject;
        unsafe {
            if !self.handle.is_null() {
                let _ = TerminateJobObject(self.handle, 1);
            }
        }
    }

    /// Tempo CPU totale (utente + kernel, unita' da 100 ns) dei processi del
    /// job, vivi e terminati, e numero di processi ancora attivi. Serve alla
    /// diagnosi di un agente che non risponde: due campioni distinguono un
    /// ciclo che brucia CPU da un'attesa ferma, e i processi attivi oltre a
    /// omp indicano un tool figlio ancora in corso.
    pub fn accounting(&self) -> Option<(u64, u32)> {
        use windows_sys::Win32::System::JobObjects::{
            JobObjectBasicAccountingInformation, QueryInformationJobObject,
            JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
        };
        if self.handle.is_null() {
            return None;
        }
        unsafe {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
            let ok = QueryInformationJobObject(
                self.handle,
                JobObjectBasicAccountingInformation,
                &mut info as *mut _ as *mut _,
                std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                std::ptr::null_mut(),
            );
            if ok == 0 {
                return None;
            }
            let cpu = (info.TotalUserTime as u64).saturating_add(info.TotalKernelTime as u64);
            Some((cpu, info.ActiveProcesses))
        }
    }
}

#[cfg(target_os = "windows")]
impl Drop for WindowsJob {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::CloseHandle;
        unsafe {
            if !self.handle.is_null() {
                CloseHandle(self.handle);
            }
        }
    }
}

/// Vero quando il Job Object non ha piu' processi attivi. `TerminateJobObject`
/// e' asincrono: finche' il conteggio non scende a zero i file aperti dai
/// processi dell'albero restano bloccati e `git worktree remove` si fermerebbe
/// a meta' cartella. Senza job (associazione fallita) non c'e' nulla da attendere.
#[cfg(target_os = "windows")]
pub fn job_drained(job: Option<&WindowsJob>) -> bool {
    job.and_then(WindowsJob::accounting)
        .is_none_or(|(_, active)| active == 0)
}

#[cfg(not(target_os = "windows"))]
fn send_signal(signal: &str, target: &str) -> bool {
    // Il `--` e' necessario: il `kill` di procps (Linux) senza separatore
    // interpreta `-PID` in modo diverso e termina il chiamante stesso.
    std::process::Command::new("kill")
        .args([signal, "--", target])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

/// Vero finche' il process group `pgid` contiene almeno un processo che non
/// e' uno zombie. `kill -0` da solo non basta: il leader e' figlio di Studio e
/// resta zombie finche' la sessione non lo raccoglie con `wait`, quindi il
/// gruppo sembrerebbe vivo per tutta l'attesa.
///
/// Non si usa `ps -g`: su BSD `-g` chiede il gruppo, su procps seleziona per
/// *sessione* o gruppo effettivo, e li' un gruppo nuovo (il figlio fa
/// `process_group(0)` senza `setsid`) verrebbe dichiarato vuoto e ucciso senza
/// attesa. Si tiene l'elenco completo, che costa ~10 ms, e si alza la cadenza
/// del chiamante (S8-18): 30 giri da 50 ms erano 30 `ps` per albero.
#[cfg(not(target_os = "windows"))]
pub fn process_group_alive(pgid: u32) -> bool {
    if !send_signal("-0", &format!("-{}", pgid)) {
        return false;
    }
    let output = match std::process::Command::new("ps")
        .args(["-A", "-o", "pgid=,stat="])
        .stderr(std::process::Stdio::null())
        .output()
    {
        Ok(output) if output.status.success() => output,
        // Senza `ps` si resta prudenti: il gruppo risponde a `kill -0`.
        _ => return true,
    };
    let wanted = pgid.to_string();
    String::from_utf8_lossy(&output.stdout).lines().any(|line| {
        let mut fields = line.split_whitespace();
        fields.next() == Some(wanted.as_str())
            && fields.next().is_some_and(|stat| !stat.starts_with('Z'))
    })
}

/// Tempo concesso all'albero per uscire con SIGTERM prima del SIGKILL: abbastanza
/// per chiudere file e socket, poco per chi chiude una sessione e aspetta.
#[cfg(not(target_os = "windows"))]
const GROUP_TERM_GRACE: std::time::Duration = std::time::Duration::from_millis(1500);

/// SIGTERM e SIGHUP al gruppo, attesa breve, poi SIGKILL. Restituisce false se
/// il gruppo non esisteva.
#[cfg(not(target_os = "windows"))]
fn terminate_group(pgid: u32) -> bool {
    let group = format!("-{}", pgid);
    if !send_signal("-TERM", &group) {
        return false;
    }
    // SIGHUP e' cio' che riceverebbe chiudendo il terminale: una shell
    // interattiva ignora SIGTERM ma con SIGHUP lo inoltra ai propri job
    // (che con il job control vivono in gruppi propri) ed esce.
    let _ = send_signal("-HUP", &group);
    let deadline = std::time::Instant::now() + GROUP_TERM_GRACE;
    // Cadenza di 100 ms, non 50 (S8-18): ogni giro e' un `kill -0` piu' uno
    // `ps` completo, e la grazia dura 1,5 s. La reattivita' persa e' 50 ms su
    // una chiusura che ne impiega comunque centinaia.
    while process_group_alive(pgid) && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = send_signal("-KILL", &group);
    true
}

/// Leader gia' raccolto (`try_wait`): il suo PID puo' essere stato riusato, ma
/// il PGID no finche' il gruppo ha membri (POSIX). Se nel gruppo resta qualcosa
/// di vivo (un server avviato in background dall'agente) va terminato lo
/// stesso, segnalando solo il gruppo e mai il PID.
#[cfg(not(target_os = "windows"))]
pub fn kill_orphaned_group(pgid: u32) {
    if process_group_alive(pgid) {
        terminate_group(pgid);
    }
}

/// Abbattimento ricorsivo e forzato dell'albero dei processi (SIGKILL / Job Object terminate / taskkill).
///
/// Su Unix `pid` deve essere il leader del proprio process group (`setsid` del
/// PTY, `process_group(0)` di RPC e sync): il segnale va a `-pid`, cioe' a tutto
/// il gruppo, nipoti compresi.
pub fn kill_process_tree(pid: Option<u32>, #[cfg(target_os = "windows")] job: Option<&WindowsJob>) {
    #[cfg(target_os = "windows")]
    {
        // 1. Termina l'intero Windows Job Object: il kernel uccide ricorsivamente
        // tutti i processi child e grandchild (PowerShell, omp, bash, node, dotnet, ecc.)
        if let Some(j) = job {
            j.terminate();
        }
        // 2. Ridondanza di sicurezza: taskkill /F /T per garantire la pulizia
        // anche in caso di processi dissociati
        if let Some(p) = pid {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/T", "/PID", &p.to_string()])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(p) = pid {
            terminate_group(p);
            // PID singolo, per un processo che non e' leader del proprio gruppo.
            // Nessun `pkill -P` dopo: morto il padre, i figli passano a init e
            // non sarebbero piu' trovati per PPID.
            let _ = send_signal("-KILL", &p.to_string());
        }
    }
}

// ---------------------------------------------------------------------------
// Registro di proprieta' dei processi per corsia (PLAN W11)
// ---------------------------------------------------------------------------

/// Corsia implicita quando il frontend non ne indica una: il progetto sta
/// lavorando sulla Principale, non su un worktree sorella.
pub const MAIN_LANE_ID: &str = "main";

/// Chi ha avviato l'albero. Insieme all'id della sessione forma la chiave di
/// proprieta': un processo non registrato non viene mai toccato.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LaneProcessKind {
    /// Sessione PTY: shell della corsia e tutto cio' che vi si avvia dentro
    /// (`dotnet watch`, `npm run dev`, IIS Express).
    Terminal,
    /// Sessione agente `omp --mode rpc-ui` della corsia.
    Agent,
}

/// Controllo dell'albero posseduto, implementato dalla sessione che lo ha
/// avviato. Il registro non apre handle propri e non conosce i PID figli:
/// delega alla sessione, che gia' possiede Job Object e `Child`.
pub trait LaneProcessControl: Send + Sync {
    /// Vero finche' il processo radice non e' uscito.
    fn is_alive(&self) -> bool;
    /// Abbatte l'albero e attende l'uscita. Deve essere idempotente.
    fn stop_and_wait(&self);
    /// Vero quando, dopo l'arresto, nessun processo dell'albero e' ancora in
    /// uscita (Job Object vuoto su Windows, process group vuoto su Unix). Il
    /// processo radice puo' essere gia' raccolto mentre un nipote sta ancora
    /// chiudendo i propri file.
    fn tree_drained(&self) -> bool {
        true
    }
}

struct LaneProcessEntry {
    project_id: String,
    lane_id: String,
    workspace_root: PathBuf,
    pid: Option<u32>,
    label: String,
    started_at_ms: u64,
    control: Arc<dyn LaneProcessControl>,
    /// Fermato, ma con discendenti ancora vivi: resta in elenco finche' l'albero
    /// non e' vuoto, o un secondo tentativo cancellerebbe la cartella sotto di loro.
    draining: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaneProcessInfo {
    pub kind: LaneProcessKind,
    pub owner_id: u64,
    pub project_id: String,
    pub lane_id: String,
    pub workspace_root: String,
    pub pid: Option<u32>,
    pub label: String,
    pub started_at_ms: u64,
}

/// Esito di un arresto mirato. `remaining` non e' un dettaglio: finche' non e'
/// vuoto la rimozione del worktree resta bloccata.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaneProcessStopReport {
    pub stopped: Vec<LaneProcessInfo>,
    pub remaining: Vec<LaneProcessInfo>,
}

pub struct LaneProcessRegistration {
    pub kind: LaneProcessKind,
    pub owner_id: u64,
    pub project_id: String,
    pub lane_id: String,
    pub workspace_root: String,
    pub pid: Option<u32>,
    pub label: String,
    pub control: Arc<dyn LaneProcessControl>,
}

type RegistryKey = (LaneProcessKind, u64);

static LANE_PROCESSES: LazyLock<Mutex<HashMap<RegistryKey, LaneProcessEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|delta| delta.as_millis() as u64)
        .unwrap_or(0)
}

/// Forma confrontabile di un percorso: niente prefisso verbatim di Windows,
/// separatori uniformi e confronto senza distinzione di maiuscole dove il
/// filesystem non la fa.
fn comparable_components(path: &Path) -> Vec<String> {
    let raw = path.to_string_lossy();
    let raw: &str = raw.as_ref();
    #[cfg(target_os = "windows")]
    let raw = raw
        .strip_prefix(r"\\?\UNC\")
        .map(|rest| format!(r"\\{}", rest))
        .unwrap_or_else(|| raw.strip_prefix(r"\\?\").unwrap_or(raw).to_string());
    #[cfg(not(target_os = "windows"))]
    let raw = raw.to_string();

    Path::new(&raw)
        .components()
        .map(|component| {
            let value = component.as_os_str().to_string_lossy().to_string();
            if cfg!(target_os = "windows") {
                value.to_ascii_lowercase()
            } else {
                value
            }
        })
        .collect()
}

/// Vero quando `candidate` e' la radice stessa o vi sta dentro. Il confronto e'
/// per componenti: `C:\repos\progetto2` non e' dentro `C:\repos\progetto`.
fn is_within(root: &Path, candidate: &Path) -> bool {
    let root = comparable_components(root);
    let candidate = comparable_components(candidate);
    if root.is_empty() || root.len() > candidate.len() {
        return false;
    }
    root.iter().zip(candidate.iter()).all(|(a, b)| a == b)
}

/// Radice memorizzata: canonicalizzata quando possibile, cosi' un `cwd`
/// relativo o con junction resta confrontabile con il percorso del worktree.
fn normalize_root(raw: &str) -> PathBuf {
    let path = PathBuf::from(raw);
    path.canonicalize().unwrap_or(path)
}

fn entry_info(key: &RegistryKey, entry: &LaneProcessEntry) -> LaneProcessInfo {
    LaneProcessInfo {
        kind: key.0,
        owner_id: key.1,
        project_id: entry.project_id.clone(),
        lane_id: entry.lane_id.clone(),
        workspace_root: entry.workspace_root.to_string_lossy().to_string(),
        pid: entry.pid,
        label: entry.label.clone(),
        started_at_ms: entry.started_at_ms,
    }
}

/// Registra l'albero appena avviato. Senza id di progetto non c'e' proprieta'
/// da tracciare (Laboratorio, prototipi): la voce non viene creata.
pub fn register_lane_process(registration: LaneProcessRegistration) {
    let project_id = registration.project_id.trim().to_string();
    if project_id.is_empty() {
        return;
    }
    let lane_id = {
        let trimmed = registration.lane_id.trim();
        if trimmed.is_empty() {
            MAIN_LANE_ID.to_string()
        } else {
            trimmed.to_string()
        }
    };
    let entry = LaneProcessEntry {
        project_id,
        lane_id,
        workspace_root: normalize_root(&registration.workspace_root),
        pid: registration.pid,
        label: registration.label,
        started_at_ms: now_ms(),
        control: registration.control,
        draining: false,
    };
    LANE_PROCESSES
        .lock()
        .insert((registration.kind, registration.owner_id), entry);
}

pub fn unregister_lane_process(kind: LaneProcessKind, owner_id: u64) {
    LANE_PROCESSES.lock().remove(&(kind, owner_id));
}

/// Voci ancora vive, ordinate in modo deterministico. Le voci di processi
/// gia' usciti vengono potate qui: nessun indicatore fantasma sulla corsia.
/// `is_alive` usa `try_wait`, che raccoglie il figlio uscito: da quel momento
/// il suo PID puo' essere riusato, e le sessioni non lo segnalano piu'.
fn snapshot(filter: impl Fn(&LaneProcessEntry) -> bool) -> Vec<LaneProcessInfo> {
    let mut registry = LANE_PROCESSES.lock();
    registry.retain(|_, entry| entry.control.is_alive() || (entry.draining && !entry.control.tree_drained()));
    let mut list: Vec<LaneProcessInfo> = registry
        .iter()
        .filter(|(_, entry)| filter(entry))
        .map(|(key, entry)| entry_info(key, entry))
        .collect();
    list.sort_by(|a, b| {
        a.started_at_ms
            .cmp(&b.started_at_ms)
            .then(a.owner_id.cmp(&b.owner_id))
    });
    list
}

#[cfg(test)]
pub fn lane_processes_for(project_id: &str, lane_id: &str) -> Vec<LaneProcessInfo> {
    snapshot(|entry| entry.project_id == project_id && entry.lane_id == lane_id)
}

pub fn lane_processes() -> Vec<LaneProcessInfo> {
    snapshot(|_| true)
}

/// Processi vivi radicati dentro `root`: e' il controllo pre-cleanup del
/// worktree, e vale anche per un `cwd` in una sottocartella.
pub fn lane_processes_under(root: &Path) -> Vec<LaneProcessInfo> {
    snapshot(|entry| is_within(root, &entry.workspace_root))
}

/// Intervallo di controllo mentre si attende lo svuotamento degli alberi.
const DRAIN_POLL: std::time::Duration = std::time::Duration::from_millis(100);

fn stop_matching(
    filter: impl Fn(&LaneProcessEntry) -> bool,
    drain_timeout: Option<std::time::Duration>,
) -> LaneProcessStopReport {
    // Il lock del registro non viene mai tenuto durante l'arresto: la sessione
    // che sta uscendo si deregistra da sola e richiederebbe lo stesso lock.
    let targets: Vec<(RegistryKey, Arc<dyn LaneProcessControl>, LaneProcessInfo)> = {
        let registry = LANE_PROCESSES.lock();
        registry
            .iter()
            .filter(|(_, entry)| filter(entry))
            .map(|(key, entry)| (*key, entry.control.clone(), entry_info(key, entry)))
            .collect()
    };

    let mut report = LaneProcessStopReport::default();
    let mut draining: Vec<(RegistryKey, Arc<dyn LaneProcessControl>, LaneProcessInfo)> = Vec::new();
    for (key, control, info) in targets {
        control.stop_and_wait();
        if control.is_alive() {
            report.remaining.push(info);
        } else {
            LANE_PROCESSES.lock().remove(&key);
            draining.push((key, control, info));
        }
    }

    let Some(timeout) = drain_timeout else {
        report
            .stopped
            .extend(draining.into_iter().map(|(_, _, info)| info));
        return report;
    };
    // La radice e' uscita, ma un nipote puo' essere ancora in chiusura: chi deve
    // cancellare la cartella aspetta che l'albero sia vuoto. Allo scadere chi e'
    // ancora vivo finisce in `remaining` e la rimozione resta bloccata, invece
    // di lasciare una cartella cancellata a meta'.
    let deadline = std::time::Instant::now() + timeout;
    loop {
        draining.retain(|(_, control, info)| {
            if control.tree_drained() {
                report.stopped.push(info.clone());
                false
            } else {
                true
            }
        });
        if draining.is_empty() || std::time::Instant::now() >= deadline {
            break;
        }
        std::thread::sleep(DRAIN_POLL);
    }
    let mut registry = LANE_PROCESSES.lock();
    for (key, control, info) in draining {
        registry.insert(key, LaneProcessEntry {
            project_id: info.project_id.clone(),
            lane_id: info.lane_id.clone(),
            workspace_root: PathBuf::from(&info.workspace_root),
            pid: info.pid,
            label: info.label.clone(),
            started_at_ms: info.started_at_ms,
            control,
            draining: true,
        });
        report.remaining.push(info);
    }
    report
}

/// Arresta i soli processi della corsia indicata. Principale e le altre corsie
/// non vengono mai toccate: il filtro e' sull'identita' registrata, non sul
/// nome del processo.
pub fn stop_lane_processes(project_id: &str, lane_id: &str) -> LaneProcessStopReport {
    stop_matching(
        |entry| entry.project_id == project_id && entry.lane_id == lane_id,
        None,
    )
}

/// Arresto mirato per il cleanup di un worktree: tutto e solo cio' che Studio
/// ha avviato dentro quella radice. Attende fino a `drain_timeout` che gli
/// alberi arrestati non abbiano piu' processi attivi.
pub fn stop_lane_processes_under(
    root: &Path,
    drain_timeout: std::time::Duration,
) -> LaneProcessStopReport {
    stop_matching(
        |entry| is_within(root, &entry.workspace_root),
        Some(drain_timeout),
    )
}

#[tauri::command]
pub async fn lane_processes_list() -> Result<Vec<LaneProcessInfo>, String> {
    Ok(lane_processes())
}

#[tauri::command]
pub async fn lane_processes_stop(
    project_id: String,
    lane_id: String,
) -> Result<LaneProcessStopReport, String> {
    tokio::task::spawn_blocking(move || stop_lane_processes(&project_id, &lane_id))
        .await
        .map_err(|error| {
            crate::tr!(
                format!("Arresto dei processi della corsia: {}", error),
                format!("Stopping the lane processes: {}", error)
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_kill_process_tree_termina_processo() {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let mut child = std::process::Command::new("cmd")
                .args(["/c", "timeout", "/t", "10"])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("avvio child cmd");

            let pid = child.id();
            let job = WindowsJob::create_for_process(pid).ok();
            kill_process_tree(Some(pid), job.as_ref());
            let status = child.wait().expect("wait su child");
            assert!(!status.success());
        }

        #[cfg(not(target_os = "windows"))]
        {
            let mut child = std::process::Command::new("sleep")
                .arg("10")
                .spawn()
                .expect("avvio child sleep");
            let pid = child.id();
            kill_process_tree(Some(pid));
            let status = child.wait().expect("wait su child");
            assert!(!status.success());
        }
    }

    /// Processo innocuo di prova, posseduto dal test come una sessione
    /// possiede il proprio albero.
    struct OwnedChild {
        child: Mutex<std::process::Child>,
        pid: u32,
    }

    impl OwnedChild {
        fn spawn() -> Arc<Self> {
            #[cfg(target_os = "windows")]
            let child = {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x08000000;
                // Vita lunga rispetto a taskkill, che su Windows puo' impiegare
                // decine di secondi: il processo non deve uscire da solo.
                std::process::Command::new("cmd")
                    .args(["/c", "ping", "-n", "600", "127.0.0.1"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdout(std::process::Stdio::null())
                    .spawn()
                    .expect("avvio processo di prova")
            };
            #[cfg(not(target_os = "windows"))]
            let child = std::process::Command::new("sleep")
                .arg("600")
                .spawn()
                .expect("avvio processo di prova");

            let pid = child.id();
            Arc::new(Self {
                child: Mutex::new(child),
                pid,
            })
        }
    }

    impl LaneProcessControl for OwnedChild {
        fn is_alive(&self) -> bool {
            self.child
                .lock()
                .try_wait()
                .map(|status| status.is_none())
                .unwrap_or(false)
        }

        fn stop_and_wait(&self) {
            #[cfg(target_os = "windows")]
            kill_process_tree(Some(self.pid), None);
            #[cfg(not(target_os = "windows"))]
            kill_process_tree(Some(self.pid));
            let mut child = self.child.lock();
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn temp_root(name: &str) -> PathBuf {
        let mut root = std::env::temp_dir();
        root.push(format!("omp-studio-w11-{}-{}", name, std::process::id()));
        std::fs::create_dir_all(&root).expect("creazione radice di prova");
        root.canonicalize().unwrap_or(root)
    }

    fn register(owner_id: u64, project: &str, lane: &str, root: &Path, control: Arc<OwnedChild>) {
        register_lane_process(LaneProcessRegistration {
            kind: LaneProcessKind::Terminal,
            owner_id,
            project_id: project.to_string(),
            lane_id: lane.to_string(),
            workspace_root: root.to_string_lossy().to_string(),
            pid: Some(control.pid),
            label: "Terminale".to_string(),
            control,
        });
    }

    #[test]
    fn test_is_within_confronta_per_componenti() {
        let root = Path::new("C:/repos/progetto");
        assert!(is_within(root, Path::new("C:/repos/progetto")));
        assert!(is_within(root, Path::new("C:/repos/progetto/src/lib")));
        // Prefisso testuale ma cartella diversa: non deve mai combaciare.
        assert!(!is_within(root, Path::new("C:/repos/progetto2")));
        assert!(!is_within(root, Path::new("C:/repos")));
    }

    #[test]
    fn w11_processi_confinati_alla_corsia_che_li_ha_avviati() {
        let project = "proj-confine";
        let lane_root = temp_root("lane");
        let main_root = temp_root("main");
        let lane_child = OwnedChild::spawn();
        let main_child = OwnedChild::spawn();
        register(9001, project, "wt-1", &lane_root, lane_child.clone());
        register(9002, project, MAIN_LANE_ID, &main_root, main_child.clone());

        assert_eq!(lane_processes_for(project, "wt-1").len(), 1);
        assert_eq!(lane_processes_for(project, MAIN_LANE_ID).len(), 1);
        let under_lane = lane_processes_under(&lane_root);
        assert_eq!(under_lane.len(), 1);
        assert_eq!(under_lane[0].lane_id, "wt-1");
        assert_eq!(under_lane[0].pid, Some(lane_child.pid));

        // Arresto della sola corsia: la Principale resta viva.
        let report = stop_lane_processes(project, "wt-1");
        assert_eq!(report.stopped.len(), 1);
        assert!(report.remaining.is_empty());
        assert!(!lane_child.is_alive());
        assert!(main_child.is_alive());
        assert!(lane_processes_for(project, "wt-1").is_empty());
        assert_eq!(lane_processes_for(project, MAIN_LANE_ID).len(), 1);
        assert!(lane_processes_under(&lane_root).is_empty());

        let report = stop_lane_processes_under(&main_root, std::time::Duration::from_secs(5));
        assert_eq!(report.stopped.len(), 1);
        assert!(!main_child.is_alive());
        assert!(lane_processes_for(project, MAIN_LANE_ID).is_empty());

        let _ = std::fs::remove_dir_all(&lane_root);
        let _ = std::fs::remove_dir_all(&main_root);
    }

    /// Radice gia' uscita ma albero non ancora vuoto (un nipote che chiude i
    /// file): la rimozione deve attendere e, allo scadere, restare bloccata.
    struct SlowDrain {
        drained_after: std::time::Instant,
    }

    impl LaneProcessControl for SlowDrain {
        fn is_alive(&self) -> bool {
            false
        }
        fn stop_and_wait(&self) {}
        fn tree_drained(&self) -> bool {
            std::time::Instant::now() >= self.drained_after
        }
    }

    fn register_control(owner_id: u64, root: &Path, control: Arc<dyn LaneProcessControl>) {
        // Inserimento diretto: `is_alive` falso farebbe potare la voce dallo
        // snapshot, ma l'arresto lavora sulla mappa e non passa da li'.
        LANE_PROCESSES.lock().insert(
            (LaneProcessKind::Terminal, owner_id),
            LaneProcessEntry {
                project_id: "proj-drain".to_string(),
                lane_id: "wt-drain".to_string(),
                workspace_root: root.to_path_buf(),
                pid: None,
                label: "Terminale".to_string(),
                started_at_ms: now_ms(),
                control,
                draining: false,
            },
        );
    }

    #[test]
    fn w11_attende_lo_svuotamento_dell_albero_prima_di_liberare_la_corsia() {
        let root = temp_root("drain-ok");
        register_control(
            9201,
            &root,
            Arc::new(SlowDrain {
                drained_after: std::time::Instant::now() + std::time::Duration::from_millis(300),
            }),
        );
        let started = std::time::Instant::now();
        let report = stop_lane_processes_under(&root, std::time::Duration::from_secs(5));
        assert!(started.elapsed() >= std::time::Duration::from_millis(300));
        assert_eq!(report.stopped.len(), 1);
        assert!(report.remaining.is_empty());

        let stuck_root = temp_root("drain-stuck");
        register_control(
            9202,
            &stuck_root,
            Arc::new(SlowDrain {
                drained_after: std::time::Instant::now() + std::time::Duration::from_secs(3600),
            }),
        );
        let report = stop_lane_processes_under(&stuck_root, std::time::Duration::from_millis(300));
        assert!(report.stopped.is_empty());
        assert_eq!(report.remaining.len(), 1);

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&stuck_root);
    }

    /// Un processo e' "vivo" se esiste e non e' uno zombie: nel container di
    /// test init potrebbe non raccogliere subito gli orfani.
    #[cfg(not(target_os = "windows"))]
    fn pid_running(pid: u32) -> bool {
        std::process::Command::new("ps")
            .args(["-o", "stat=", "-p", &pid.to_string()])
            .output()
            .map(|output| {
                let stat = String::from_utf8_lossy(&output.stdout).trim().to_string();
                !stat.is_empty() && !stat.starts_with('Z')
            })
            .unwrap_or(false)
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn kill_process_tree_abbatte_anche_i_nipoti_del_gruppo() {
        use std::io::BufRead;
        use std::os::unix::process::CommandExt;

        let mut child = std::process::Command::new("sh")
            .args(["-c", "sleep 60 & echo $!; wait"])
            .stdout(std::process::Stdio::piped())
            .process_group(0)
            .spawn()
            .expect("avvio sh di prova");
        let mut line = String::new();
        std::io::BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .expect("PID del nipote");
        let grandchild: u32 = line.trim().parse().expect("PID numerico");
        assert!(pid_running(grandchild));
        assert!(process_group_alive(child.id()));

        kill_process_tree(Some(child.id()));
        let _ = child.wait();

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while pid_running(grandchild) && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(!pid_running(grandchild), "il nipote sleep e' sopravvissuto");
        assert!(!process_group_alive(child.id()));
    }

    #[test]
    fn test_voci_morte_potate_dallo_snapshot() {
        let project = "proj-potatura";
        let root = temp_root("potatura");
        let child = OwnedChild::spawn();
        register(9101, project, "wt-9", &root, child.clone());
        assert_eq!(lane_processes_for(project, "wt-9").len(), 1);

        child.stop_and_wait();
        assert!(lane_processes_for(project, "wt-9").is_empty());
        assert!(lane_processes_under(&root).is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }
}
