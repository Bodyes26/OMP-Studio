use parking_lot::Mutex;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::path::PathBuf;
use std::process::Command;
use std::sync::LazyLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::command;
fn get_user_home() -> Option<String> {
    if let Ok(home) = std::env::var("HOME") {
        if !home.is_empty() {
            return Some(home);
        }
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        if !home.is_empty() {
            return Some(home);
        }
    }
    None
}

fn get_db_path(db_name: &str) -> Option<PathBuf> {
    if db_name != "stats.db" && db_name != "autoqa.db" {
        let mut path = agent_dir()?;
        path.push(db_name);
        Some(path)
    } else {
        let home = get_user_home()?;
        let mut path = PathBuf::from(home);
        path.push(".omp");
        path.push(db_name);
        Some(path)
    }
}

pub(crate) fn open_readonly_db(db_name: &str) -> Result<Connection, String> {
    let path = get_db_path(db_name).ok_or_else(|| {
        crate::tr!(
            format!("Percorso db {} non risolvibile", db_name),
            format!("Database path {} could not be resolved", db_name)
        )
    })?;
    if !path.exists() {
        return Err(crate::tr!(
            format!("File db {} non esiste", path.display()),
            format!("Database file {} does not exist", path.display())
        ));
    }
    let conn = Connection::open_with_flags(
        &path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| {
        crate::tr!(
            format!("Apertura del database {} non riuscita: {}", db_name, e),
            format!("Cannot open db {}: {}", db_name, e)
        )
    })?;

    conn.execute_batch(
        "PRAGMA query_only = ON;
         PRAGMA busy_timeout = 3000;",
    )
    .map_err(|e| e.to_string())?;

    Ok(conn)
}

/// I percorsi noti in cui un'installazione di `omp` puo' trovarsi, in ordine
/// di preferenza. Elencati una volta sola: `get_omp_binary` sceglie il primo
/// **che risponde a `--version`**, mentre il setup grafico deve poter guardare
/// anche quelli che esistono come collegamento rotto (vedi
/// `crate::setup::omp_broken_candidate`).
pub fn omp_binary_candidates() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let Some(local_app_data) = std::env::var("LOCALAPPDATA").ok().filter(|v| !v.is_empty())
        else {
            return Vec::new();
        };
        vec![PathBuf::from(local_app_data).join("omp").join("omp.exe")]
    }
    #[cfg(not(target_os = "windows"))]
    {
        let Some(home) = std::env::var("HOME").ok().filter(|v| !v.is_empty()) else {
            return Vec::new();
        };
        vec![
            PathBuf::from(&home).join(".bun").join("bin").join("omp"),
            PathBuf::from(&home).join(".omp").join("bin").join("omp"),
            PathBuf::from(&home).join(".local").join("bin").join("omp"),
            PathBuf::from(&home).join(".cargo").join("bin").join("omp"),
            PathBuf::from("/usr/local/bin/omp"),
            PathBuf::from("/opt/homebrew/bin/omp"),
        ]
    }
}

/// Primo candidato che esiste davvero. `Path::exists` segue i collegamenti,
/// quindi un symlink rotto viene saltato: e' quello che rende una riparazione
/// in `~/.omp/bin` sufficiente anche con un vecchio `~/.bun/bin/omp` orfano.
pub fn first_existing_candidate(candidates: &[PathBuf]) -> Option<&Path> {
    candidates
        .iter()
        .find(|path| path.exists())
        .map(PathBuf::as_path)
}

/// Candidati che non hanno risposto a `--version`, con mtime e dimensione del
/// file al momento del tentativo. `read_omp_version` mette in cache solo i
/// successi: senza questa, con un vecchio `~/.bun/bin/omp` rotto ogni
/// `get_omp_binary` (RPC, PTY, comandi) lo rilanciasse sotto `SPAWN_LOCK`, fino
/// a cinque secondi per volta. Un file riparato cambia mtime o dimensione e
/// torna a essere provato; installazione e aggiornamento azzerano anche questa.
type FailedOmpCandidates = HashMap<PathBuf, (Option<SystemTime>, u64)>;
static FAILED_OMP_CANDIDATES: LazyLock<Mutex<FailedOmpCandidates>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn candidate_stat(binary: &Path) -> Option<(Option<SystemTime>, u64)> {
    let metadata = std::fs::metadata(binary).ok()?;
    Some((metadata.modified().ok(), metadata.len()))
}

fn candidate_known_failed(binary: &Path) -> bool {
    let canonical = canonicalize_binary(binary);
    let Some(stat) = candidate_stat(&canonical) else {
        return false;
    };
    FAILED_OMP_CANDIDATES.lock().get(&canonical) == Some(&stat)
}

fn remember_failed_candidate(binary: &Path) {
    let canonical = canonicalize_binary(binary);
    if let Some(stat) = candidate_stat(&canonical) {
        FAILED_OMP_CANDIDATES.lock().insert(canonical, stat);
    }
}

fn forget_failed_candidate(binary: &Path) {
    let canonical = canonicalize_binary(binary);
    FAILED_OMP_CANDIDATES.lock().remove(&canonical);
}

/// `true` se il candidato risponde a `--version`; i fallimenti si ricordano per
/// (percorso canonico, mtime, dimensione), cosi' un binario che e' ancora lo
/// stesso non viene rilanciato a ogni ricerca.
fn candidate_answers_version(path: &Path) -> bool {
    if candidate_known_failed(path) {
        return false;
    }
    if crate::setup::read_omp_version(path).is_some() {
        forget_failed_candidate(path);
        return true;
    }
    remember_failed_candidate(path);
    false
}

pub fn get_omp_binary() -> String {
    let candidates = omp_binary_candidates();
    // Un vecchio `~/.bun/bin/omp` che esiste ma non parte non deve nascondere
    // l'installazione sana in `~/.omp/bin`: si sceglie chi risponde davvero.
    if let Some(path) = resolve_omp_binary(&candidates, candidate_answers_version) {
        return path.to_string_lossy().to_string();
    }
    #[cfg(target_os = "windows")]
    {
        "omp.exe".to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        "omp".to_string()
    }
}

/// Binario di `omp` per le aperture di sessione (PF-A2).
///
/// `get_omp_binary` percorre i candidati e prova `--version` su ognuno: a ogni
/// `rpc_open` erano un paio di `stat` e un processo prima ancora di avviare la
/// sessione. Qui il risultato vale per l'avvio; `run_omp_update` lo dimentica,
/// perche' da li' in poi il binario puo' essere un altro.
static OMP_BINARY_FOR_OPEN: LazyLock<Mutex<Option<String>>> = LazyLock::new(|| Mutex::new(None));

pub fn omp_binary_for_open() -> String {
    if let Some(cached) = OMP_BINARY_FOR_OPEN.lock().clone() {
        // Il binario scelto puo' essere sparito o sostituito (aggiornamento
        // esterno, cartella spostata): si riparte dalla ricerca solo se il
        // percorso non e' piu' quello verificato.
        if std::path::Path::new(&cached).is_file() {
            return cached;
        }
        *OMP_BINARY_FOR_OPEN.lock() = None;
    }
    // Si mette in cache solo un candidato **verificato** (risponde a
    // `--version`): il ripiego `"omp"` o un'installazione rotta non devono
    // restare al posto di quella sana che l'installazione ha appena creato.
    // `resolve_omp_binary` ripiega sul primo candidato esistente anche se non
    // risponde: quello non va in cache. Qui si prende solo chi supera davvero
    // `--version`; senza nessuno, niente cache e la prossima apertura cerca di
    // nuovo, come prima.
    let candidates = omp_binary_candidates();
    if let Some(verified) = candidates
        .iter()
        .find(|path| path.exists() && candidate_answers_version(path))
    {
        let path = verified.to_string_lossy().to_string();
        *OMP_BINARY_FOR_OPEN.lock() = Some(path.clone());
        return path;
    }
    get_omp_binary()
}

/// Dimentica il binario scelto per le aperture (dopo un aggiornamento di omp,
/// che puo' aver cambiato quale installazione risponde).
pub fn invalidate_omp_binary() {
    *OMP_BINARY_FOR_OPEN.lock() = None;
}

/// Candidato scelto fra quelli noti: il primo che `runnable` accetta, altrimenti
/// il primo esistente. Il ripiego serve alla diagnosi: un file che c'e' ma non
/// risponde a `--version` e' un'installazione rotta (`NotRunnable`), non
/// un'assenza, e il passo Motore deve poter offrire «Ripara».
pub(crate) fn resolve_omp_binary(
    candidates: &[PathBuf],
    runnable: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    if let Some(path) = candidates
        .iter()
        .find(|path| path.exists() && runnable(path))
    {
        return Some(path.clone());
    }
    first_existing_candidate(candidates).map(Path::to_path_buf)
}

// --- Igiene dei log di `omp` ---
//
// `omp` apre un log per processo, `omp.<data>.<pid>.log`, e il suo prune
// interno (retention cinque giorni) salta i file il cui PID risulta ancora
// vivo: con migliaia di processi brevi al giorno il PID di un file vecchio e'
// quasi sempre stato riciclato, quindi quei file restano sul disco per sempre.
// In piu' quel prune e' un `setImmediate` senza `ref`, che un processo appena
// avviato e subito uscito non esegue nemmeno. Ogni interrogazione breve di
// Studio (`usage --json`, `models --json`, `--version`, `update --check`)
// lasciava cosi' un file orfano a testa. Studio cancella il log del processo
// figlio che ha generato lui e, all'avvio, i file che `omp` considera scaduti.

/// Retention dei log dichiarata da `omp`.
const OMP_LOG_RETENTION: Duration = Duration::from_secs(5 * 24 * 60 * 60);

/// Radice di configurazione di `omp`: `~/.omp`, spostata da `PI_CONFIG_DIR` e
/// annidata in `profiles/<nome>` quando e' attivo un profilo.
fn omp_config_root() -> Option<PathBuf> {
    let mut root = match std::env::var("PI_CONFIG_DIR") {
        Ok(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => {
            let mut path = PathBuf::from(get_user_home()?);
            path.push(".omp");
            path
        }
    };
    let profile = std::env::var("PI_PROFILE")
        .ok()
        .or_else(|| std::env::var("OMP_PROFILE").ok())
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty());
    if let Some(profile) = profile {
        root.push("profiles");
        root.push(profile);
    }
    Some(root)
}

fn omp_logs_dir() -> Option<PathBuf> {
    let mut path = omp_config_root()?;
    path.push("logs");
    Some(path)
}

/// PID scritto nel nome di un log (`omp.<data>.<pid>.log`, con eventuale
/// suffisso numerico di rotazione) o del suo file di audit
/// (`.omp.<pid>-audit.json`). Qualunque altro nome resta fuori, compresi i log
/// storici senza PID (`omp.<data>.log.gz`).
fn omp_log_pid(name: &str) -> Option<u32> {
    if let Some(rest) = name.strip_prefix(".omp.") {
        return rest.strip_suffix("-audit.json")?.parse().ok();
    }
    let mut parts = name.split('.');
    if parts.next()? != "omp" {
        return None;
    }
    let date = parts.next()?;
    if date.len() != 10 || date.bytes().any(|b| !(b.is_ascii_digit() || b == b'-')) {
        return None;
    }
    let pid: u32 = parts.next()?.parse().ok()?;
    if parts.next()? != "log" {
        return None;
    }
    match parts.next() {
        None => Some(pid),
        Some(rotation)
            if !rotation.is_empty()
                && rotation.bytes().all(|b| b.is_ascii_digit())
                && parts.next().is_none() =>
        {
            Some(pid)
        }
        _ => None,
    }
}

/// Cancella log e audit del figlio appena terminato. Il confronto con
/// l'istante di avvio evita di toccare il file di un processo precedente che
/// aveva lo stesso PID, poi riciclato dal sistema.
fn discard_child_log(pid: u32, spawned_at: SystemTime) {
    let Some(dir) = omp_logs_dir() else {
        return;
    };
    discard_child_log_in(&dir, pid, spawned_at);
}

fn discard_child_log_in(dir: &Path, pid: u32, spawned_at: SystemTime) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let pid_str = pid.to_string();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        // Evitiamo parsing o chiamate a metadata() se il nome non contiene
        // neppure la stringa del PID del figlio appena terminato.
        if !name.contains(&pid_str) {
            continue;
        }
        if omp_log_pid(name) != Some(pid) {
            continue;
        }
        let nostro = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .map(|modified| modified + Duration::from_secs(2) >= spawned_at)
            .unwrap_or(false);
        if !nostro {
            continue;
        }
        let _ = std::fs::remove_file(entry.path());
    }
}

/// Esegue una interrogazione breve a `omp` catturandone lo stdout e rimuove il
/// log per-PID che il figlio ha lasciato dietro di se'.
///
/// La scadenza e' obbligatoria (S8-04): `omp usage` va in rete e puo' restare
/// appeso per sempre. Chi lo chiama tiene lock seriali (USAGE_FETCH,
/// SPAWN_LOCK, AUTH_CHECK_LOCK): senza scadenza un solo figlio piantato
/// fermerebbe ogni lettura di quota, ogni verifica versione e lo scheduler
/// delle automazioni. Alla scadenza il figlio viene ucciso e raccolto, cosi'
/// non resta ne' un processo ne' uno zombie.
pub(crate) fn omp_capture(cmd: Command) -> std::io::Result<std::process::Output> {
    omp_capture_with_timeout(cmd, OMP_CAPTURE_TIMEOUT)
}

/// Scadenza predefinita: `omp usage` dura 2,1-2,35 s quando la rete risponde,
/// `omp --version` pochi millisecondi.
pub(crate) const OMP_CAPTURE_TIMEOUT: Duration = Duration::from_secs(20);

pub(crate) fn omp_capture_with_timeout(
    mut cmd: Command,
    timeout: Duration,
) -> std::io::Result<std::process::Output> {
    // `spawn` eredita gli stream, a differenza di `output`: senza queste tre
    // righe lo stdout del figlio finirebbe su quello di Studio e il chiamante
    // leggerebbe un buffer vuoto.
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let spawned_at = SystemTime::now();
    let child = cmd.spawn()?;
    let pid = child.id();
    // RV-U5: su Windows `omp` parte come `cmd.exe /c omp ...`, quindi uccidere
    // alla scadenza il solo figlio lasciava vivo il processo `omp` vero, un
    // orfano per ogni timeout. Il Job Object li chiude tutti insieme.
    // L'associazione puo' fallire (processo gia' in un altro job): in quel caso
    // resta la terminazione dell'albero con `taskkill` fatta da
    // `kill_process_tree`.
    #[cfg(target_os = "windows")]
    let job = crate::process_tree::WindowsJob::create_for_process(pid).ok();
    let output = wait_with_output_deadline(child, timeout, #[cfg(target_os = "windows")] job.as_ref());
    discard_child_log(pid, spawned_at);
    output
}

/// Lettore di uno dei due flussi del figlio: accumula e riconsegna al canale.
fn spawn_reader(
    mut stream: Box<dyn std::io::Read + Send>,
    is_stdout: bool,
    tx: &std::sync::mpsc::Sender<(bool, Vec<u8>)>,
) -> std::thread::JoinHandle<()> {
    use std::io::Read as _;
    let tx = tx.clone();
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stream.read_to_end(&mut buffer);
        let _ = tx.send((is_stdout, buffer));
    })
}

/// Attende la fine del figlio con una scadenza, raccogliendone l'output.
///
/// I lettori di stdout/stderr girano in thread propri: `wait_with_output`
/// bloccherebbe il chiamante senza modo di interromperlo. Alla scadenza si
/// uccide il figlio e si attende la sua raccolta: nessuno zombie.
fn wait_with_output_deadline(
    mut child: std::process::Child,
    timeout: Duration,
    #[cfg(target_os = "windows")] job: Option<&crate::process_tree::WindowsJob>,
) -> std::io::Result<std::process::Output> {
    use std::sync::mpsc::channel;

    let (tx, rx) = channel::<(bool, Vec<u8>)>();
    let mut readers = Vec::with_capacity(2);
    if let Some(stdout) = child.stdout.take() {
        readers.push(spawn_reader(Box::new(stdout), true, &tx));
    }
    if let Some(stderr) = child.stderr.take() {
        readers.push(spawn_reader(Box::new(stderr), false, &tx));
    }
    drop(tx);

    let deadline = std::time::Instant::now() + timeout;
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if std::time::Instant::now() >= deadline {
            let pid = child.id();
            #[cfg(not(target_os = "windows"))]
            let _ = pid;
            // Su Unix il figlio e' un `sh -c` che di solito ha gia' fatto
            // `exec`: `kill` basta. Su Windows `cmd.exe` resta il padre dei
            // nipoti, quindi si abbatte l'intero albero (RV-U5).
            #[cfg(target_os = "windows")]
            crate::process_tree::kill_process_tree(Some(pid), job);
            #[cfg(not(target_os = "windows"))]
            let _ = child.kill();
            // La raccolta e' obbligatoria: senza `wait` il figlio resta zombie.
            let _ = child.wait();
            // I lettori non si attendono: se un nipote ha ereditato le pipe,
            // resterebbero bloccati e la scadenza non varrebbe piu'. Escono da
            // soli appena le pipe si chiudono.
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                crate::tr!(
                    format!("comando scaduto dopo {} s", timeout.as_secs()),
                    format!("command timed out after {}s", timeout.as_secs())
                ),
            ));
        }
        std::thread::sleep(Duration::from_millis(25));
    };
    for reader in readers {
        let _ = reader.join();
    }
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    while let Ok((is_stdout, bytes)) = rx.try_recv() {
        if is_stdout {
            stdout = bytes;
        } else {
            stderr = bytes;
        }
    }
    Ok(std::process::Output { status, stdout, stderr })
}

/// Ripassata all'avvio sui log che `omp` considera scaduti ma non riconosce
/// piu' come propri per il riciclo dei PID. Un file ancora aperto da un
/// processo vivo non viene cancellato: l'handle lo protegge e l'errore viene
/// ignorato.
pub fn sweep_stale_logs() {
    let Some(dir) = omp_logs_dir() else {
        return;
    };
    sweep_stale_logs_in(&dir, SystemTime::now());
}

fn sweep_stale_logs_in(dir: &Path, now: SystemTime) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if omp_log_pid(name).is_none() {
            continue;
        }
        let Ok(modified) = entry.metadata().and_then(|meta| meta.modified()) else {
            continue;
        };
        let Ok(age) = now.duration_since(modified) else {
            continue;
        };
        if age > OMP_LOG_RETENTION {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Nome del tema che Studio scrive e possiede. NON deve coincidere con uno dei
/// 100 temi builtin di `omp`: per un nome builtin `loadThemeJson` restituisce
/// sempre l'oggetto compilato nel binario e il file su disco viene ignorato,
/// watcher compreso (packages/coding-agent/src/modes/theme/theme.ts:2026-2030).
pub const STUDIO_THEME_NAME: &str = "omp-studio";

/// `~/.omp/agent`, rilocabile con `PI_CODING_AGENT_DIR` come fa `omp`.
pub fn agent_dir() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("PI_CODING_AGENT_DIR") {
        if !dir.is_empty() {
            return Some(PathBuf::from(dir));
        }
    }
    let home = get_user_home()?;
    let mut path = PathBuf::from(home);
    path.push(".omp");
    path.push("agent");
    Some(path)
}

/// L'unico file che Studio scrive dentro `~/.omp` (vedi docs/DECISIONS.md).
pub fn studio_theme_file() -> Option<PathBuf> {
    let mut path = agent_dir()?;
    path.push("themes");
    path.push(format!("{}.json", STUDIO_THEME_NAME));
    Some(path)
}

/// Scrive il tema selezionato come tema custom di `omp`. Le sessioni lanciate
/// da Studio hanno `theme.dark` e `theme.light` puntati al tema scritto da
/// `theme_apply` nell'overlay, quindi ogni modalita' della TUI usa la stessa
/// scelta.
fn theme_apply_sync(theme: serde_json::Value) -> Result<(), String> {
    let path = studio_theme_file().ok_or_else(|| {
        crate::tr!(
            "Impossibile risolvere ~/.omp/agent",
            "Could not resolve ~/.omp/agent"
        )
        .to_string()
    })?;
    let dir = path.parent().ok_or_else(|| {
        crate::tr!(
            "Percorso tema senza cartella",
            "Theme path has no parent folder"
        )
        .to_string()
    })?;
    std::fs::create_dir_all(dir).map_err(|e| {
        crate::tr!(
            format!("Cartella temi: {}", e),
            format!("Themes folder: {}", e)
        )
    })?;

    let mut theme = theme;
    let obj = theme.as_object_mut().ok_or_else(|| {
        crate::tr!(
            "Il tema non e' un oggetto JSON",
            "The theme is not a JSON object"
        )
        .to_string()
    })?;
    obj.insert(
        "name".into(),
        serde_json::Value::String(STUDIO_THEME_NAME.into()),
    );
    obj.remove("$schema");

    let body = serde_json::to_string_pretty(&theme).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| {
        crate::tr!(
            format!("Scrittura tema: {}", e),
            format!("Writing the theme: {}", e)
        )
    })
}

#[command]
pub async fn theme_apply(theme: serde_json::Value) -> Result<(), String> {
    tokio::task::spawn_blocking(move || theme_apply_sync(theme))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task theme_apply: {}", e),
                format!("theme_apply task: {}", e)
            )
        })?
}

/// Il tema attivo nella configurazione dell'utente (`theme.dark` di
/// `config.yml`), letto per far partire Studio con l'aspetto che l'utente ha
/// gia' scelto in `omp`. Se `theme.dark` non e' presente, usa `theme.light`
/// come fallback.
fn omp_user_theme_sync() -> Result<Option<String>, String> {
    let mut path = agent_dir().ok_or_else(|| {
        crate::tr!(
            "Impossibile risolvere ~/.omp/agent",
            "Could not resolve ~/.omp/agent"
        )
        .to_string()
    })?;
    path.push("config.yml");
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Ok(None);
    };

    let mut in_theme = false;
    let mut dark = None;
    let mut light = None;
    for line in text.lines() {
        if !line.starts_with([' ', '\t']) {
            in_theme = line.trim_end() == "theme:";
            continue;
        }
        if !in_theme {
            continue;
        }
        if let Some(value) = line.trim().strip_prefix("dark:") {
            let name = value.trim().trim_matches(['"', '\'']).to_string();
            if !name.is_empty() {
                dark = Some(name);
            }
        } else if let Some(value) = line.trim().strip_prefix("light:") {
            let name = value.trim().trim_matches(['"', '\'']).to_string();
            if !name.is_empty() {
                light = Some(name);
            }
        }
    }
    Ok(dark.or(light))
}

#[command]
pub async fn omp_user_theme() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(omp_user_theme_sync)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task omp_user_theme: {}", e),
                format!("omp_user_theme task: {}", e)
            )
        })?
}

#[derive(Serialize)]
pub struct UsageReport {
    raw_json: serde_json::Value,
}

fn usage_snapshot_sync() -> Result<UsageReport, String> {
    let omp_path = get_omp_binary();

    let mut cmd = Command::new(&omp_path);
    cmd.arg("usage").arg("--json");

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _span = crate::perf_trace::span(
        "poll",
        crate::perf_trace::command_label(&omp_path, ["usage", "--json"]),
    );
    let output = omp_capture(cmd).map_err(|e| e.to_string())?;
    if output.status.success() {
        let json_str = String::from_utf8_lossy(&output.stdout);
        let parsed: serde_json::Value =
            serde_json::from_str(&json_str).map_err(|e| e.to_string())?;
        Ok(UsageReport { raw_json: parsed })
    } else {
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
}

/// Le finestre di Studio chiedono la quota con timer propri e quasi
/// sincronizzati: senza cache condivisa ogni finestra genera un processo
/// `omp usage` a testa, cioe' un log per PID e una riga in `usage_history` del
/// database di `omp` per finestra.
///
/// PF-Q2: il valore vive quanto il giro del poll (`quota.svelte.ts`,
/// `QUOTA_POLL_MS` = 90 s). Con un TTL piu' corto del poll ogni giro trovava
/// la cache scaduta e spawnava comunque; con un TTL piu' lungo il popover
/// mostrava il valore del giro precedente. Il pulsante di aggiornamento
/// manuale (`force`) ha un pavimento di dieci secondi; la fine di un turno
/// passa `invalidate` e rilegge subito.
static USAGE_CACHE: LazyLock<Mutex<Option<(Instant, serde_json::Value)>>> =
    LazyLock::new(|| Mutex::new(None));
/// Un solo processo `omp usage` per volta, condiviso da `usage_snapshot` e
/// `usage_reset_list`: le due letture partono insieme dal frontend e senza un
/// solo giro single-flight potevano essere due processi contemporanei (PF-Q2).
static USAGE_FETCH: LazyLock<tokio::sync::Mutex<()>> =
    LazyLock::new(|| tokio::sync::Mutex::new(()));
pub(crate) const USAGE_CACHE_TTL: Duration = Duration::from_secs(90);
const USAGE_FORCE_FLOOR: Duration = Duration::from_secs(10);
/// I reset salvati cambiano solo dopo un riscatto o fuori da Studio: PERF-020
/// li tiene in cache molto piu' a lungo del consumo, che cambia a ogni turno.
pub(crate) const USAGE_RESET_CACHE_TTL: Duration = Duration::from_secs(1800);

/// Istante dell'ultima invalidazione (fine di un turno). Una lettura partita
/// **prima** e finita dopo scrive in cache un campione vecchio: le voci si
/// timbrano con l'istante di partenza della lettura, e quelle precedenti
/// all'invalidazione non valgono piu' (PF-Q2).
static USAGE_INVALIDATED_AT: LazyLock<Mutex<Option<Instant>>> = LazyLock::new(|| Mutex::new(None));
/// Invalidazione separata dei reset: la fine di un turno non li tocca (PERF-020).
static USAGE_RESET_INVALIDATED_AT: LazyLock<Mutex<Option<Instant>>> =
    LazyLock::new(|| Mutex::new(None));

/// Scarta il valore di consumo in cache: la lettura successiva spawna `omp usage`.
/// I reset restano validi: non cambiano perche' e' finito un turno (PERF-020).
pub fn invalidate_usage_cache() {
    *USAGE_INVALIDATED_AT.lock() = Some(Instant::now());
    *USAGE_CACHE.lock() = None;
}

/// Scarta l'elenco dei reset salvati (riscatto o aggiornamento esplicito).
pub fn invalidate_usage_reset_cache() {
    *USAGE_RESET_INVALIDATED_AT.lock() = Some(Instant::now());
    *USAGE_RESET_CACHE.lock() = None;
}

/// Voce valida: dentro l'eta' massima e non precedente all'ultima invalidazione.
fn usage_entry_fresh(at: Instant, max_age: Duration) -> bool {
    let invalidated = *USAGE_INVALIDATED_AT.lock();
    at.elapsed() <= max_age && invalidated.is_none_or(|cut| at >= cut)
}

/// Come `usage_entry_fresh`, sul timestamp di invalidazione dei reset.
fn reset_entry_fresh(at: Instant, max_age: Duration) -> bool {
    let invalidated = *USAGE_RESET_INVALIDATED_AT.lock();
    at.elapsed() <= max_age && invalidated.is_none_or(|cut| at >= cut)
}

fn cached_usage(max_age: Duration) -> Option<serde_json::Value> {
    let guard = USAGE_CACHE.lock();
    let (at, value) = guard.as_ref()?;
    usage_entry_fresh(*at, max_age).then(|| value.clone())
}

/// Rapporto usage condiviso con lo scheduler delle automazioni (PERF-020):
/// stesse voci di `usage_snapshot`, con l'eta' per distinguere fresco e stantio.
pub(crate) fn shared_usage_with_age(
    max_age: Duration,
) -> Option<(Duration, serde_json::Value)> {
    let guard = USAGE_CACHE.lock();
    let (at, value) = guard.as_ref()?;
    let age = at.elapsed();
    (age <= max_age && usage_entry_fresh(*at, max_age)).then(|| (age, value.clone()))
}

/// Voce grezza della cache condivisa, con `valida=false` se precede l'ultima
/// invalidazione; serve al ripiego dell'ultimo dato noto delle automazioni.
pub(crate) fn shared_usage_raw_entry() -> Option<(Duration, serde_json::Value, bool)> {
    let guard = USAGE_CACHE.lock();
    let (at, value) = guard.as_ref()?;
    let invalidated = *USAGE_INVALIDATED_AT.lock();
    Some((
        at.elapsed(),
        value.clone(),
        invalidated.is_none_or(|cut| *at >= cut),
    ))
}

thread_local! {
    /// Istante iniziale della lettura in corso: `observe_usage` ripubblica la
    /// cache tramite questo, non con l'ora di completamento (PERF-020).
    static USAGE_SAMPLE_INSTANT: std::cell::Cell<Option<Instant>> =
        const { std::cell::Cell::new(None) };
}

pub(crate) fn current_sample_instant() -> Option<Instant> {
    USAGE_SAMPLE_INSTANT.with(|cell| cell.get())
}

/// Pubblica un rapporto con l'istante iniziale del campione, se in corso.
pub(crate) fn store_observed_usage(value: serde_json::Value) {
    let at = current_sample_instant().unwrap_or_else(Instant::now);
    *USAGE_CACHE.lock() = Some((at, value));
}

/// Rilegge il consumo con la stessa pipeline di `usage_snapshot` (fonti
/// aggiuntive, `resetSettings`, `observe_usage`) sotto `USAGE_FETCH`.
pub(crate) async fn refresh_shared_usage_snapshot(
    max_age: Duration,
) -> Option<serde_json::Value> {
    let _serializzato = USAGE_FETCH.lock().await;
    if let Some(raw_json) = cached_usage(max_age) {
        return Some(raw_json);
    }
    match fetch_and_publish_usage_locked().await {
        Ok(report) => Some(report.raw_json),
        Err(_) => None,
    }
}

#[cfg(test)]
pub(crate) fn set_shared_usage_for_test(at: Instant, value: serde_json::Value) {
    *USAGE_INVALIDATED_AT.lock() = None;
    *USAGE_CACHE.lock() = Some((at, value));
}

#[cfg(test)]
pub(crate) fn clear_shared_usage_for_test() {
    *USAGE_INVALIDATED_AT.lock() = None;
    *USAGE_CACHE.lock() = None;
}

async fn fetch_and_publish_usage_locked() -> Result<UsageReport, String> {
    // Timbro di partenza: se un turno finisce durante la lettura, la voce
    // risulta precedente all'invalidazione e non si riusa.
    let sampled_at = Instant::now();
    let mut report = tokio::task::spawn_blocking(usage_snapshot_sync)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task usage_snapshot: {}", e),
                format!("usage_snapshot task: {}", e)
            )
        })??;
    let extra = extra_usage_reports().await;
    merge_extra_reports(&mut report.raw_json, extra, now_ms());
    if let Some(obj) = report.raw_json.as_object_mut() {
        obj.insert("resetSettings".to_string(), read_reset_settings_sync());
    }
    let previous_instant = USAGE_SAMPLE_INSTANT.with(|cell| cell.replace(Some(sampled_at)));
    crate::provider_auth::observe_usage(&report.raw_json);
    USAGE_SAMPLE_INSTANT.with(|cell| cell.set(previous_instant));
    crate::provider_auth::check_commandcode_if_due().await;
    *USAGE_CACHE.lock() = Some((sampled_at, report.raw_json.clone()));
    crate::automations::wake_engine();
    Ok(report)
}

/// Le sorgenti di quota aggiuntive (sotto) si fondono qui: il popover mostra
/// qualunque provider trovi in `reports[]`, senza conoscerne nessuno.
#[command]
pub async fn usage_snapshot(force: bool, invalidate: Option<bool>) -> Result<UsageReport, String> {
    let max_age = if force {
        USAGE_FORCE_FLOOR
    } else {
        USAGE_CACHE_TTL
    };
    // PF-Q2: dopo la fine di un turno il valore puo' essere cambiato senza che
    // il giro del poll sia passato; chi lo sa lo dice invece di aspettare.
    if invalidate.unwrap_or(false) {
        invalidate_usage_cache();
    }
    if let Some(raw_json) = cached_usage(max_age) {
        return Ok(UsageReport { raw_json });
    }

    let _serializzato = USAGE_FETCH.lock().await;
    // Dopo l'attesa il dato puo' essere gia' arrivato da chi era davanti.
    if let Some(raw_json) = cached_usage(max_age) {
        return Ok(UsageReport { raw_json });
    }

    fetch_and_publish_usage_locked().await
}

// --- Reset di rate limit salvati (Codex e Claude, omp 18.9+) ---
//
// In omp 18.9.0 il protocollo RPC non espone comandi dedicati per elencare o
// riscattare i reset salvati; la superficie strutturata ufficiale e' la CLI
// `omp usage reset --json` (sola lettura) e `omp usage reset <provider>/<id>`
// (riscatto protetto da file lock cross-processo). Studio invoca il binario
// direttamente con argomenti separati senza passare da alcuna shell.

static USAGE_RESET_CACHE: LazyLock<Mutex<Option<(Instant, serde_json::Value)>>> =
    LazyLock::new(|| Mutex::new(None));

fn cached_usage_resets(max_age: Duration) -> Option<serde_json::Value> {
    let guard = USAGE_RESET_CACHE.lock();
    let (at, value) = guard.as_ref()?;
    reset_entry_fresh(*at, max_age).then(|| value.clone())
}

fn yaml_auto_redeem_opt(
    root: &serde_yaml::Value,
    section: &str,
    field: &str,
) -> Option<&'static str> {
    let dotted = format!("{}.{}", section, field);
    let val = root
        .get(section)
        .and_then(|s| s.get(field))
        .or_else(|| root.get(dotted.as_str()));
    match val {
        Some(serde_yaml::Value::Bool(true)) => Some("yes"),
        Some(serde_yaml::Value::Bool(false)) => Some("no"),
        Some(serde_yaml::Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "yes" | "true" => Some("yes"),
            "no" | "false" => Some("no"),
            _ => Some("unset"),
        },
        Some(_) => Some("unset"),
        None => None,
    }
}

fn yaml_u64_field(
    root: &serde_yaml::Value,
    section: &str,
    field: &str,
    default: u64,
) -> u64 {
    let dotted = format!("{}.{}", section, field);
    let val = root
        .get(section)
        .and_then(|s| s.get(field))
        .or_else(|| root.get(dotted.as_str()));
    val.and_then(|v| v.as_u64()).unwrap_or(default)
}

fn parse_provider_reset_policy(root: &serde_yaml::Value, section: &str) -> serde_json::Value {
    let legacy_auto = yaml_auto_redeem_opt(root, section, "autoRedeem");
    // Chiavi per-finestra introdotte in omp 18.18.7.
    // La chiave legacy migra sulle finestre 5h e weekly; fable e' nuova e resta unset se non impostata.
    let auto_5h = yaml_auto_redeem_opt(root, section, "autoRedeem5h")
        .or(legacy_auto)
        .unwrap_or("unset");
    let auto_weekly = yaml_auto_redeem_opt(root, section, "autoRedeemWeekly")
        .or(legacy_auto)
        .unwrap_or("unset");

    let mut by_window = serde_json::Map::new();
    by_window.insert("5h".to_string(), serde_json::Value::String(auto_5h.to_string()));
    by_window.insert("weekly".to_string(), serde_json::Value::String(auto_weekly.to_string()));

    let auto_fable = if section == "claudeResets" {
        let val = yaml_auto_redeem_opt(root, section, "autoRedeemFable").unwrap_or("unset");
        by_window.insert("fable".to_string(), serde_json::Value::String(val.to_string()));
        Some(val)
    } else {
        None
    };

    // Riepilogo derivato per retrocompatibilita': 'yes' se tutte le finestre sono yes,
    // 'no' se tutte sono no, oppure il valore legacy esplicito quando le chiavi nuove mancano.
    let auto_redeem = if let Some(legacy) = legacy_auto {
        if yaml_auto_redeem_opt(root, section, "autoRedeem5h").is_none()
            && yaml_auto_redeem_opt(root, section, "autoRedeemWeekly").is_none()
        {
            legacy
        } else if auto_5h == "yes" && auto_weekly == "yes" && auto_fable.unwrap_or("yes") == "yes" {
            "yes"
        } else if auto_5h == "no" && auto_weekly == "no" && auto_fable.unwrap_or("no") == "no" {
            "no"
        } else {
            "unset"
        }
    } else if auto_5h == "yes" && auto_weekly == "yes" && auto_fable.unwrap_or("yes") == "yes" {
        "yes"
    } else if auto_5h == "no" && auto_weekly == "no" && auto_fable.unwrap_or("no") == "no" {
        "no"
    } else {
        "unset"
    };

    let min_blocked_minutes = yaml_u64_field(root, section, "minBlockedMinutes", 60);
    let keep_credits = yaml_u64_field(root, section, "keepCredits", 0);
    let salvage_horizon_hours = yaml_u64_field(root, section, "salvageHorizonHours", 12);
    serde_json::json!({
        "autoRedeem": auto_redeem,
        "autoRedeemByWindow": by_window,
        "minBlockedMinutes": min_blocked_minutes,
        "keepCredits": keep_credits,
        "salvageHorizonHours": salvage_horizon_hours,
    })
}

/// Estrae le politiche `codexResets.*` e `claudeResets.*` da `config.yml`,
/// tollerando sia la forma annidata sia le chiavi puntate e il booleano legacy.
fn parse_reset_settings_yaml(text: &str) -> serde_json::Value {
    let root = serde_yaml::from_str::<serde_yaml::Value>(text)
        .unwrap_or(serde_yaml::Value::Null);
    serde_json::json!({
        "openai-codex": parse_provider_reset_policy(&root, "codexResets"),
        "anthropic": parse_provider_reset_policy(&root, "claudeResets"),
    })
}

fn read_reset_settings_sync() -> serde_json::Value {
    let Some(mut path) = agent_dir() else {
        return parse_reset_settings_yaml("");
    };
    path.push("config.yml");
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    parse_reset_settings_yaml(&text)
}

/// Vero se omp puo' riscattare automaticamente almeno una finestra: a fine
/// turno l'elenco dei reset in cache puo' essere cambiato da solo.
fn auto_redeem_enabled(reset_settings: &serde_json::Value) -> bool {
    let Some(providers) = reset_settings.as_object() else {
        return false;
    };
    for policy in providers.values() {
        if policy.get("autoRedeem").and_then(|value| value.as_str()) == Some("yes") {
            return true;
        }
        if policy
            .get("autoRedeemByWindow")
            .and_then(|value| value.as_object())
            .is_some_and(|windows| {
                windows
                    .values()
                    .any(|value| value.as_str() == Some("yes"))
            })
        {
            return true;
        }
    }
    false
}

fn should_invalidate_resets(
    force: bool,
    invalidate: Option<bool>,
    reset_settings: &serde_json::Value,
) -> bool {
    if invalidate.unwrap_or(false) {
        return true;
    }
    // Il fine turno arriva come `force=true, invalidate=false`: i reset vanno
    // riletti solo se omp ha il riscatto automatico attivo (PERF-020).
    force && invalidate != Some(true) && auto_redeem_enabled(reset_settings)
}

/// Valida e normalizza il target `<provider>/<credentialId>[:<creditId>]` prima
/// di passarlo a `omp usage reset <target>`. Accetta solo provider Codex/Claude,
/// un ID numerico intero e un credito senza metacaratteri, impedendo qualsiasi
/// iniezione di flag o target invalidi. Il credito resta com'e': omp lo confronta
/// distinguendo maiuscole e minuscole.
fn validate_reset_target(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let Some((raw_provider, raw_id)) = trimmed.split_once('/') else {
        return Err(crate::tr!(
            "Target reset non valido: usa il formato <provider>/<credential-id>",
            "Invalid reset target: use the format <provider>/<credential-id>"
        )
        .to_string());
    };
    let provider = match raw_provider.trim().to_ascii_lowercase().as_str() {
        "openai-codex" | "codex" => "openai-codex",
        "anthropic" | "claude" => "anthropic",
        other => {
            return Err(crate::tr!(
                format!(
                    "Provider reset non supportato: '{}'. Usa openai-codex o anthropic.",
                    other
                ),
                format!(
                    "Unsupported reset provider: '{}'. Use openai-codex or anthropic.",
                    other
                )
            ))
        }
    };
    let (id_str, credit_id) = match raw_id.split_once(':') {
        Some((id, credit)) => (id.trim(), Some(credit.trim())),
        None => (raw_id.trim(), None),
    };
    if credit_id.is_some_and(|credit| {
        credit.is_empty()
            || credit.len() > 128
            || !credit
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
    }) {
        return Err(crate::tr!(
            format!("ID del reset non valido in '{}'.", trimmed),
            format!("Invalid reset ID in '{}'.", trimmed)
        ));
    }
    if id_str.is_empty()
        || id_str.len() > 12
        || !id_str.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(crate::tr!(
            format!(
                "ID credenziale non valido in '{}': deve essere il numero elencato da omp usage reset.",
                trimmed
            ),
            format!(
                "Invalid credential ID in '{}': it must be the number listed by omp usage reset.",
                trimmed
            )
        ));
    }
    let cred_id: u64 = id_str.parse().map_err(|_| {
        crate::tr!(
            "ID credenziale fuori intervallo",
            "Credential ID out of range"
        )
        .to_string()
    })?;
    Ok(match credit_id {
        Some(credit) => format!("{}/{}:{}", provider, cred_id, credit),
        None => format!("{}/{}", provider, cred_id),
    })
}

/// Prima di omp 19.8.10 il suffisso `:<creditId>` non esiste e l'account non
/// verrebbe trovato: si toglie, e omp spende il reset offerto dal server, lo
/// stesso che Studio mostra. Con una versione illeggibile il target resta
/// intero: al peggio omp lo rifiuta senza spendere nulla.
fn reset_target_for_version(target: &str, version: Option<&str>) -> String {
    let predates_credit_ids = version
        .and_then(|v| semver::Version::parse(v.trim()).ok())
        .is_some_and(|v| v < semver::Version::new(19, 8, 10));
    match target.split_once(':') {
        Some((account, _)) if predates_credit_ids => account.to_string(),
        _ => target.to_string(),
    }
}

fn strip_ansi_codes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            if chars.peek() == Some(&'[') {
                let _ = chars.next();
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(ch);
    }
    out
}

fn usage_reset_list_sync() -> Result<UsageReport, String> {
    let omp_path = get_omp_binary();

    let mut cmd = Command::new(&omp_path);
    cmd.arg("usage").arg("reset").arg("--json");

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _span = crate::perf_trace::span(
        "poll",
        crate::perf_trace::command_label(&omp_path, ["usage", "reset", "--json"]),
    );
    let output = omp_capture(cmd).map_err(|e| e.to_string())?;
    if output.status.success() {
        let json_str = String::from_utf8_lossy(&output.stdout);
        let mut parsed: serde_json::Value =
            serde_json::from_str(&json_str).map_err(|e| e.to_string())?;
        if let Some(obj) = parsed.as_object_mut() {
            obj.insert("resetSettings".to_string(), read_reset_settings_sync());
        }
        Ok(UsageReport { raw_json: parsed })
    } else {
        Err(strip_ansi_codes(&String::from_utf8_lossy(&output.stderr))
            .trim()
            .to_string())
    }
}

#[command]
pub async fn usage_reset_list(force: bool, invalidate: Option<bool>) -> Result<UsageReport, String> {
    // PERF-020: i reset non cambiano a ogni fine turno, ma con il riscatto
    // automatico di omp possono cambiare da soli: in quel caso si invalidano.
    let reset_settings = read_reset_settings_sync();
    if should_invalidate_resets(force, invalidate, &reset_settings) {
        invalidate_usage_reset_cache();
    }
    let max_age = USAGE_RESET_CACHE_TTL;
    if let Some(mut raw_json) = cached_usage_resets(max_age) {
        // Le impostazioni di riscatto arrivano fresche, non dalla cache vecchia.
        if let Some(obj) = raw_json.as_object_mut() {
            obj.insert("resetSettings".to_string(), reset_settings);
        }
        return Ok(UsageReport { raw_json });
    }

    // PF-Q2: stesso giro single-flight di `usage_snapshot` (le due letture
    // partono insieme): un solo `omp usage` per volta, mai due processi.
    let _serializzato = USAGE_FETCH.lock().await;
    if let Some(mut raw_json) = cached_usage_resets(max_age) {
        if let Some(obj) = raw_json.as_object_mut() {
            obj.insert("resetSettings".to_string(), reset_settings);
        }
        return Ok(UsageReport { raw_json });
    }

    let sampled_at = Instant::now();
    let report = tokio::task::spawn_blocking(usage_reset_list_sync)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task usage_reset_list: {}", e),
                format!("usage_reset_list task: {}", e)
            )
        })??;
    *USAGE_RESET_CACHE.lock() = Some((sampled_at, report.raw_json.clone()));
    Ok(report)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageResetRedeemResult {
    pub ok: bool,
    pub target: String,
    pub message: String,
}

fn usage_reset_redeem_sync(canonical_target: String) -> Result<UsageResetRedeemResult, String> {
    let omp_path = get_omp_binary();
    let canonical_target = if canonical_target.contains(':') {
        let version = crate::setup::read_omp_version(Path::new(&omp_path));
        reset_target_for_version(&canonical_target, version.as_deref())
    } else {
        canonical_target
    };

    let mut cmd = Command::new(&omp_path);
    cmd.arg("usage").arg("reset").arg(&canonical_target);

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _span = crate::perf_trace::span(
        "action",
        crate::perf_trace::command_label(&omp_path, ["usage", "reset", canonical_target.as_str()]),
    );
    let output = omp_capture(cmd).map_err(|e| e.to_string())?;
    let stdout = strip_ansi_codes(&String::from_utf8_lossy(&output.stdout))
        .trim()
        .to_string();
    let stderr = strip_ansi_codes(&String::from_utf8_lossy(&output.stderr))
        .trim()
        .to_string();
    let ok = output.status.success();
    let message = if ok {
        if stdout.is_empty() { stderr } else { stdout }
    } else if stderr.is_empty() {
        stdout
    } else {
        stderr
    };
    Ok(UsageResetRedeemResult {
        ok,
        target: canonical_target,
        message,
    })
}

#[command]
pub async fn usage_reset_redeem(target: String) -> Result<UsageResetRedeemResult, String> {
    let canonical = validate_reset_target(&target)?;
    let result = tokio::task::spawn_blocking(move || usage_reset_redeem_sync(canonical))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task usage_reset_redeem: {}", e),
                format!("usage_reset_redeem task: {}", e)
            )
        })??;
    // Svuota subito entrambe le cache cosi' il refresh immediatamente successivo
    // legge le quote e il saldo reset aggiornati senza aspettare USAGE_FORCE_FLOOR.
    invalidate_usage_cache();
    invalidate_usage_reset_cache();
    Ok(result)
 }

// --- Sorgenti di quota aggiuntive ---
//
// `omp usage --json` non carica ne' estensioni ne' plugin: il suo percorso CLI
// istanzia un `ModelRegistry` nudo (upstream
// `packages/coding-agent/src/cli/usage-cli.ts:1102`), quindi un provider
// aggiunto da un plugin resta senza report anche quando l'API per leggerne la
// quota esiste. Studio non conosce nessun provider in particolare: esegue il
// comando che l'utente dichiara e si aspetta sullo stdout la stessa forma di
// `omp usage --json`. Cartella assente o vuota: comportamento identico a prima.

const USAGE_SOURCE_TIMEOUT_DEFAULT: u64 = 15;
const USAGE_SOURCE_TIMEOUT_MAX: u64 = 60;
/// Oltre questa soglia lo stdout non e' un report di quota ma un incidente.
const USAGE_SOURCE_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Descrittore in `%LOCALAPPDATA%/omp-studio/usage-sources/<nome>.json`
/// (`~/.omp-studio/usage-sources` altrove).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UsageSourceSpec {
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    timeout_sec: Option<u64>,
    #[serde(default = "usage_source_default_enabled")]
    enabled: bool,
}

fn usage_source_default_enabled() -> bool {
    true
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn usage_sources_dir() -> Option<PathBuf> {
    let base = if cfg!(target_os = "windows") {
        std::env::var("LOCALAPPDATA")
            .ok()
            .filter(|v| !v.trim().is_empty())?
    } else {
        std::env::var("HOME")
            .ok()
            .filter(|v| !v.trim().is_empty())?
    };
    Some(
        PathBuf::from(base)
            .join(if cfg!(target_os = "windows") {
                "omp-studio"
            } else {
                ".omp-studio"
            })
            .join("usage-sources"),
    )
}

/// Descrittori validi, in ordine di nome file: un JSON malformato viene
/// ignorato senza toccare gli altri.
fn usage_source_specs() -> Vec<(String, UsageSourceSpec)> {
    let Some(dir) = usage_sources_dir() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };

    let mut specs: Vec<(String, UsageSourceSpec)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        match serde_json::from_str::<UsageSourceSpec>(&text) {
            Ok(spec) if spec.enabled => {
                let name = path
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                specs.push((name, spec));
            }
            Ok(_) => {}
            Err(e) => eprintln!("[usage-source] {} non valido: {}", path.display(), e),
        }
    }
    specs.sort_by(|a, b| a.0.cmp(&b.0));
    specs
}

/// Accetta le tre forme che una sorgente puo' emettere: `{"reports":[…]}`,
/// un array di report, o un singolo report. Scarta tutto cio' che non ha un
/// `provider` non vuoto.
fn reports_from_source_output(stdout: &[u8]) -> Vec<serde_json::Value> {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(stdout) else {
        return Vec::new();
    };
    let candidates = match value {
        serde_json::Value::Array(items) => items,
        serde_json::Value::Object(mut map) => match map.remove("reports") {
            Some(serde_json::Value::Array(items)) => items,
            _ => vec![serde_json::Value::Object(map)],
        },
        _ => return Vec::new(),
    };
    candidates
        .into_iter()
        .filter(|item| {
            item.get("provider")
                .and_then(|p| p.as_str())
                .is_some_and(|p| !p.trim().is_empty())
        })
        .collect()
}

/// I report di `omp usage` vincono: una sorgente aggiuntiva non puo' oscurare
/// un provider che ha gia' dati reali.
fn merge_extra_reports(
    snapshot: &mut serde_json::Value,
    extra: Vec<serde_json::Value>,
    now_ms: u64,
) {
    if extra.is_empty() {
        return;
    }
    let Some(root) = snapshot.as_object_mut() else {
        return;
    };
    let list = root
        .entry("reports")
        .or_insert_with(|| serde_json::Value::Array(Vec::new()));
    let Some(list) = list.as_array_mut() else {
        return;
    };

    let mut seen: HashSet<String> = list
        .iter()
        .filter_map(|r| r.get("provider").and_then(|p| p.as_str()))
        .map(|p| p.trim().to_lowercase())
        .collect();

    for mut report in extra {
        let provider = report
            .get("provider")
            .and_then(|p| p.as_str())
            .unwrap_or_default()
            .trim()
            .to_lowercase();
        if provider.is_empty() || !seen.insert(provider) {
            continue;
        }
        if let Some(obj) = report.as_object_mut() {
            obj.entry("fetchedAt")
                .or_insert_with(|| serde_json::Value::from(now_ms));
        }
        list.push(report);
    }
}

async fn run_usage_source(name: &str, spec: &UsageSourceSpec) -> Vec<serde_json::Value> {
    let mut cmd = tokio::process::Command::new(&spec.command);
    cmd.args(&spec.args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if let Some(cwd) = &spec.cwd {
        cmd.current_dir(cwd);
    }

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let limit = Duration::from_secs(
        spec.timeout_sec
            .unwrap_or(USAGE_SOURCE_TIMEOUT_DEFAULT)
            .clamp(1, USAGE_SOURCE_TIMEOUT_MAX),
    );

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            eprintln!(
                "[usage-source {}] avvio di `{}` fallito: {}",
                name, spec.command, e
            );
            return Vec::new();
        }
    };

    let mut stdout_buf = Vec::new();
    let mut stderr_buf = Vec::new();

    let read_future = async {
        use tokio::io::AsyncReadExt;
        if let Some(mut stdout) = child.stdout.take() {
            let mut handle = (&mut stdout).take(USAGE_SOURCE_MAX_BYTES as u64 + 1);
            let _ = handle.read_to_end(&mut stdout_buf).await;
        }
        if let Some(mut stderr) = child.stderr.take() {
            let mut handle = (&mut stderr).take(16 * 1024);
            let _ = handle.read_to_end(&mut stderr_buf).await;
        }
        child.wait().await
    };

    match tokio::time::timeout(limit, read_future).await {
        Ok(Ok(status)) if status.success() && stdout_buf.len() <= USAGE_SOURCE_MAX_BYTES => {
            let reports = reports_from_source_output(&stdout_buf);
            if reports.is_empty() {
                eprintln!(
                    "[usage-source {}] nessun report riconosciuto sullo stdout",
                    name
                );
            }
            reports
        }
        Ok(Ok(status)) => {
            eprintln!(
                "[usage-source {}] uscita {:?}, {} byte di stdout: {}",
                name,
                status.code(),
                stdout_buf.len(),
                String::from_utf8_lossy(&stderr_buf).trim()
            );
            Vec::new()
        }
        Ok(Err(e)) => {
            eprintln!(
                "[usage-source {}] errore durante l'esecuzione di `{}`: {}",
                name, spec.command, e
            );
            Vec::new()
        }
        Err(_) => {
            eprintln!("[usage-source {}] scaduto dopo {:?}", name, limit);
            Vec::new()
        }
    }
}

async fn extra_usage_reports() -> Vec<serde_json::Value> {
    let specs = tokio::task::spawn_blocking(usage_source_specs)
        .await
        .unwrap_or_default();
    let mut reports = Vec::new();
    for (name, spec) in &specs {
        reports.extend(run_usage_source(name, spec).await);
    }
    reports
}

const SESSION_TAIL_BYTES: u64 = 256 * 1024;
const ACTIVE_SESSION_MAX_AGE: Duration = Duration::from_secs(120);

fn read_session_tail(path: &Path, length: u64) -> std::io::Result<(String, bool)> {
    let tail_length = length.min(SESSION_TAIL_BYTES);
    let tail_start = length - tail_length;
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(tail_start))?;

    // La coda da 256 KiB evita di rileggere file da molti MB a ogni apertura del popover.
    let mut bytes = Vec::with_capacity(tail_length as usize);
    let mut tail = file.take(tail_length);
    tail.read_to_end(&mut bytes)?;

    Ok((String::from_utf8_lossy(&bytes).into_owned(), tail_start > 0))
}

/// Estrae provider e model piu' recenti e l'ultimo hash `credential_pin` per ciascun provider
/// presente nella coda del transcript.
fn tail_providers_and_pins(
    jsonl_tail: &str,
    starts_mid_line: bool,
) -> (Option<(String, String)>, HashMap<String, String>) {
    let mut lines = jsonl_tail.lines();
    if starts_mid_line {
        lines.next();
    }

    let mut provider_and_model = None;
    let mut pins = HashMap::<String, String>::new();

    for line in lines.rev() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let event_type = value.get("type").and_then(|t| t.as_str());

        // Record credential_pin: in scansione inversa il primo record incontrato
        // per un dato provider e' l'ultimo in ordine cronologico di file.
        if event_type == Some("credential_pin") {
            if let (Some(provider), Some(hash)) = (
                value.get("provider").and_then(|p| p.as_str()),
                value.get("hash").and_then(|h| h.as_str()),
            ) {
                if !provider.is_empty() && !hash.is_empty() {
                    pins.entry(provider.to_string())
                        .or_insert_with(|| hash.to_string());
                }
            }
            continue;
        }

        if provider_and_model.is_none() {
            if event_type == Some("model_change") {
                if let (Some(provider), Some(model)) = (
                    value.get("provider").and_then(|p| p.as_str()),
                    value.get("model").and_then(|m| m.as_str()),
                ) {
                    provider_and_model = Some((provider.to_string(), model.to_string()));
                }
                continue;
            }

            if event_type == Some("message") {
                let Some(message) = value.get("message") else {
                    continue;
                };
                if message.get("role").and_then(|r| r.as_str()) != Some("assistant") {
                    continue;
                }

                let Some(provider) = message.get("provider").and_then(|p| p.as_str()) else {
                    continue;
                };
                let Some(model) = message.get("model").and_then(|m| m.as_str()) else {
                    continue;
                };

                provider_and_model = Some((provider.to_string(), model.to_string()));
            }
        }
    }

    (provider_and_model, pins)
}

/// Vero quando la sessione ha un transcript su disco.
///
/// `omp --resume <id>` cerca il file della sessione: una sessione senza
/// messaggi non ne ha ancora uno (lo scrive col primo messaggio), quindi il
/// resume esce con «Session not found» e la superficie resta senza agente.
/// Il breadcrumb non basta a distinguerli: il marcatore `fresh` manca su molti
/// breadcrumb il cui `.jsonl` non esiste comunque.
fn transcript_exists_in(sessions_root: &Path, session_id: &str) -> bool {
    if session_id.is_empty() {
        return false;
    }
    let Ok(folders) = std::fs::read_dir(sessions_root) else {
        return false;
    };
    for folder in folders.flatten() {
        let Ok(files) = std::fs::read_dir(folder.path()) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            // Nome file: `<timestamp>_<sessionId>.jsonl`. `--resume` accetta
            // anche un prefisso dell'id, quindi il confronto lo ammette.
            let candidate = stem.rsplit('_').next().unwrap_or(stem);
            if candidate.starts_with(session_id) {
                return true;
            }
        }
    }
    false
}

pub fn session_transcript_exists(session_id: &str) -> bool {
    let Some(agent) = agent_dir() else {
        return false;
    };
    transcript_exists_in(&agent.join("sessions"), session_id)
}

/// Tipo della voce senza una `stat` in piu': `file_type()` arriva gia' dalla
/// lettura della cartella (d_type su macOS/Linux, FindNextFile su Windows).
/// Solo i link simbolici si risolvono, come facevano `is_file`/`is_dir`.
fn entry_kind(entry: &std::fs::DirEntry) -> (bool, bool) {
    match entry.file_type() {
        Ok(kind) if !kind.is_symlink() => (kind.is_file(), kind.is_dir()),
        _ => {
            let path = entry.path();
            (path.is_file(), path.is_dir())
        }
    }
}

fn is_jsonl(path: &Path) -> bool {
    path.extension().and_then(|ext| ext.to_str()) == Some("jsonl")
}

fn collect_subagent_sessions(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let (is_file, is_dir) = entry_kind(&entry);
        let path = entry.path();
        if is_file {
            if is_jsonl(&path) {
                out.push(path);
            }
        } else if is_dir {
            collect_subagent_sessions(&path, depth + 1, out);
        }
    }
}

fn provider_host(breadcrumb_name: &str) -> &'static str {
    if breadcrumb_name.starts_with("wt-0MP57UD10-") {
        "OMP Studio"
    } else if breadcrumb_name.starts_with("wt-") {
        "Windows Terminal"
    } else if breadcrumb_name.starts_with("pts-") {
        crate::tr!("Terminale", "Terminal")
    } else if breadcrumb_name.starts_with("tmux-") {
        "tmux"
    } else if breadcrumb_name.starts_with("zellij-") {
        "Zellij"
    } else if breadcrumb_name.starts_with("kitty-") {
        "Kitty"
    } else if breadcrumb_name.starts_with("wezterm-") {
        "WezTerm"
    } else if breadcrumb_name.starts_with("cmux-") {
        "cmux"
    } else if breadcrumb_name.starts_with("apple-") {
        "Terminal.app"
    } else {
        crate::tr!("Sconosciuto", "Unknown")
    }
}

fn project_from_cwd(cwd: &str) -> String {
    let Some(project) = cwd.rsplit(['\\', '/']).find(|segment| !segment.is_empty()) else {
        return String::new();
    };

    if project.ends_with(':') {
        String::new()
    } else {
        project.to_string()
    }
}

#[derive(Serialize)]
pub struct ProviderHost {
    pub provider: String,
    pub model: String,
    pub host: String,
    pub project: String,
    pub project_path: String,
    pub last_active_ms: i64,
    pub credential_pin: Option<String>,
}

fn provider_hosts_sync() -> Result<Vec<ProviderHost>, String> {
    let Some(mut terminal_sessions) = agent_dir() else {
        return Ok(Vec::new());
    };
    terminal_sessions.push("terminal-sessions");

    let entries = match std::fs::read_dir(&terminal_sessions) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(crate::tr!(
                format!("Lettura sessioni terminale: {}", error),
                format!("Reading terminal sessions: {}", error)
            ))
        }
    };

    let mut hosts = HashMap::<(String, String, Option<String>), ProviderHost>::new();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let is_file = match entry.file_type() {
            Ok(file_type) => file_type.is_file(),
            Err(_) => false,
        };
        if !is_file {
            continue;
        }

        let breadcrumb_name = entry.file_name().to_string_lossy().into_owned();
        let is_studio_breadcrumb = breadcrumb_name.starts_with("wt-0MP57UD10-");
        let breadcrumb = match std::fs::read_to_string(entry.path()) {
            Ok(breadcrumb) => breadcrumb,
            Err(_) => continue,
        };
        let mut lines = breadcrumb.trim().split('\n');
        let Some(cwd) = lines.next() else {
            if is_studio_breadcrumb {
                let _ = std::fs::remove_file(entry.path());
            }
            continue;
        };
        let Some(jsonl_path) = lines.next() else {
            if is_studio_breadcrumb {
                let _ = std::fs::remove_file(entry.path());
            }
            continue;
        };
        if lines
            .next()
            .is_some_and(|line| line.trim_end_matches('\r') == "fresh")
        {
            continue;
        }

        let session_path = PathBuf::from(jsonl_path.trim_end_matches('\r'));
        if !session_path.exists() {
            if is_studio_breadcrumb {
                let _ = std::fs::remove_file(entry.path());
            }
            continue;
        }

        let mut session_files = vec![session_path.clone()];
        let subagents_dir = session_path.with_extension("");
        if subagents_dir.is_dir() {
            collect_subagent_sessions(&subagents_dir, 0, &mut session_files);
        }

        let project_path = cwd.trim_end_matches('\r').to_string();
        let project_name = project_from_cwd(&project_path);
        let host_name = provider_host(&breadcrumb_name).to_string();

        for file_path in session_files {
            let metadata = match std::fs::metadata(&file_path) {
                Ok(metadata) => metadata,
                Err(_) => continue,
            };
            let modified = match metadata.modified() {
                Ok(modified) => modified,
                Err(_) => continue,
            };

            // Una sessione ferma oltre 2 minuti non consuma quota adesso.
            let age = match SystemTime::now().duration_since(modified) {
                Ok(age) => age,
                Err(_) => Duration::ZERO,
            };
            if age > ACTIVE_SESSION_MAX_AGE {
                if is_studio_breadcrumb {
                    let _ = std::fs::remove_file(entry.path());
                }
                continue;
            }
            let last_active_ms = match modified.duration_since(UNIX_EPOCH) {
                Ok(duration) => duration.as_millis().min(i64::MAX as u128) as i64,
                Err(_) => continue,
            };

            let (tail, starts_mid_line) = match read_session_tail(&file_path, metadata.len()) {
                Ok(tail) => tail,
                Err(_) => continue,
            };

            let (provider_model, pins) = tail_providers_and_pins(&tail, starts_mid_line);
            if let Some((provider, model)) = provider_model {
                // Il pin vive solo nel file di questa sessione: omp lega l'account
                // alla sessione, quindi quello di un'altra sessione dello stesso
                // progetto puo' essere un altro account. Se il record e' fuori dalla
                // coda si legge il file intero invece di ereditarlo da altre sessioni.
                let credential_pin = pins.get(&provider).cloned().or_else(|| {
                    if starts_mid_line {
                        extract_credential_pins_from_file(&file_path).remove(&provider)
                    } else {
                        None
                    }
                });
                // Due sessioni dello stesso progetto possono usare account diversi:
                // la chiave include il pin, cosi' il popover attribuisce ciascuna
                // all'account giusto. A parita' di chiave resta la piu' recente.
                let dedupe_key = (project_path.clone(), provider.clone(), credential_pin.clone());
                let candidate = ProviderHost {
                    provider,
                    model,
                    host: host_name.clone(),
                    project: project_name.clone(),
                    project_path: project_path.clone(),
                    last_active_ms,
                    credential_pin,
                };

                if hosts
                    .get(&dedupe_key)
                    .is_some_and(|existing| existing.last_active_ms >= candidate.last_active_ms)
                {
                    continue;
                }
                hosts.insert(dedupe_key, candidate);
            }
        }
    }
    let mut hosts = hosts.into_values().collect::<Vec<_>>();
    hosts.sort_by_key(|right| std::cmp::Reverse(right.last_active_ms));
    Ok(hosts)
}
#[command]
pub async fn provider_hosts() -> Result<Vec<ProviderHost>, String> {
    tokio::task::spawn_blocking(provider_hosts_sync)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task provider_hosts: {}", e),
                format!("provider_hosts task: {}", e)
            )
        })?
}

pub use crate::session_index::SessionEntry;
use crate::session_index::{matches_query, normalize_path_for_compare, truncate_title};
#[cfg(test)]
use crate::session_index::{session_folder_might_match, SessionIndex};
#[cfg(test)]
use std::sync::Arc;
/// Quante sessioni tornano al massimo alla GUI.
const SESSION_LIST_LIMIT: usize = 50;

#[cfg(test)]
pub(crate) struct SessionTitles {
    pub omp: HashMap<String, String>,
    pub studio: HashMap<String, String>,
}

#[cfg(test)]
fn scan_sessions_in(
    sessions_root: &Path,
    project_path: &str,
    query: Option<&str>,
    titles: &SessionTitles,
) -> Vec<SessionEntry> {
    static TEST_INDEX: LazyLock<Mutex<Option<Arc<SessionIndex>>>> = LazyLock::new(|| Mutex::new(None));
    let index = {
        let mut guard = TEST_INDEX.lock();
        if guard.is_none() {
            *guard = Some(Arc::new(SessionIndex::open_in_memory().unwrap()));
        }
        guard.as_ref().unwrap().clone()
    };

    {
        let conn = index.conn().lock().unwrap();
        let _ = conn.execute("UPDATE sessions SET omp_title = NULL, studio_title = NULL;", []);
    }
    for (id, t) in &titles.omp {
        let conn = index.conn().lock().unwrap();
        let _ = conn.execute(
            "INSERT INTO sessions (session_id, path, project_path, normalized_project_path, mtime, size, omp_title, created_at)
             VALUES (?1, '', '', '', 0, 0, ?2, 0)
             ON CONFLICT(session_id) DO UPDATE SET omp_title = excluded.omp_title;",
            rusqlite::params![id, t],
        );
    }
    for (id, t) in &titles.studio {
        let conn = index.conn().lock().unwrap();
        let _ = conn.execute(
            "INSERT INTO sessions (session_id, path, project_path, normalized_project_path, mtime, size, studio_title, created_at)
             VALUES (?1, '', '', '', 0, 0, ?2, 0)
             ON CONFLICT(session_id) DO UPDATE SET studio_title = excluded.studio_title;",
            rusqlite::params![id, t],
        );
    }

    let _ = index.sync_project_files(sessions_root, project_path);
    index.list_for_project(project_path, query).unwrap_or_default()
}

fn sessions_list_sync(
    app: tauri::AppHandle,
    project_path: String,
    fresh: bool,
) -> Result<Vec<SessionEntry>, String> {
    let index = crate::session_index::get_session_index(&app)?;

    if let Some(agent) = agent_dir() {
        let sessions_dir = agent.join("sessions");
        crate::session_index::sync_project_files_coalesced(&index, &sessions_dir, &project_path, fresh);
    }

    let mut sessions = index.list_for_project(&project_path, None)?;

    let conn = open_readonly_db("history.db").ok();
    if let Some(conn) = &conn {
        let path_backslash = project_path.replace('/', "\\");
        let path_slash = project_path.replace('\\', "/");
        let target_norm = normalize_path_for_compare(&project_path);

        if let Ok(mut stmt) = conn.prepare(
            "SELECT session_id, prompt, MIN(created_at) as created_at 
             FROM history 
             WHERE (cwd = ?1 OR cwd = ?2 OR replace(cwd, '\\', '/') = ?3) AND prompt NOT LIKE '/%' 
             GROUP BY session_id 
             ORDER BY created_at DESC 
             LIMIT 50",
        ) {
            let mut seen: HashSet<String> = sessions.iter().map(|s| s.id.clone()).collect();
            if let Ok(iter) = stmt.query_map(rusqlite::params![path_backslash, path_slash, target_norm], |row| {
                let id: String = row.get(0)?;
                let prompt: String = row.get(1)?;
                let created_at: i64 = row.get(2)?;
                Ok((id, prompt, created_at))
            }) {
                let rows: Vec<(String, String, i64)> = iter
                    .flatten()
                    .filter(|(id, _, _)| !seen.contains(id))
                    .collect();
                // PF-Q8: `history.db` e l'indice sono due file SQLite distinti;
                // il titolo di tutte le sessioni nuove si chiede in una sola
                // query invece di una `get_title_for_session` per riga.
                let ids: Vec<String> = rows.iter().map(|(id, _, _)| id.clone()).collect();
                let titles = index.titles_for(&ids);
                for (id, prompt, created_at) in rows {
                    seen.insert(id.clone());
                    sessions.push(SessionEntry {
                        title: titles.get(&id).cloned(),
                        id,
                        prompt: truncate_title(&prompt),
                        created_at,
                    });
                }
            }
        }
    }

    sessions.sort_by_key(|b| std::cmp::Reverse(b.created_at));
    sessions.truncate(SESSION_LIST_LIMIT);

    Ok(sessions)
}

#[command]
pub async fn sessions_list(
    app: tauri::AppHandle,
    project_path: String,
    fresh: Option<bool>,
) -> Result<Vec<SessionEntry>, String> {
    tokio::task::spawn_blocking(move || sessions_list_sync(app, project_path, fresh.unwrap_or(false)))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task sessions_list: {}", e),
                format!("sessions_list task: {}", e)
            )
        })?
}

pub fn sanitize_fts_query(query: &str) -> String {
    // Rimuove o raddoppia i doppi apici e racchiude tra virgolette per evitare errori di sintassi FTS
    let escaped = query.replace('"', "\"\"");
    format!("\"{}\"", escaped)
}

fn sessions_search_sync(
    app: tauri::AppHandle,
    query: String,
    project_path: Option<String>,
) -> Result<Vec<SessionEntry>, String> {
    let index = crate::session_index::get_session_index(&app)?;
    let trimmed_query = query.trim().to_string();

    if let (Some(path), Some(agent)) = (&project_path, agent_dir()) {
        crate::session_index::sync_project_files_coalesced(&index, &agent.join("sessions"), path, false);
    }

    let mut sessions = if let Some(path) = &project_path {
        index.list_for_project(path, Some(&trimmed_query))?
    } else {
        index.search_all(&trimmed_query)?
    };

    let conn = open_readonly_db("history.db").ok();
    if !trimmed_query.is_empty() {
        if let Some(conn) = &conn {
            let fts_query = sanitize_fts_query(&trimmed_query);
            let sql = if project_path.is_some() {
                "SELECT h.session_id, h.prompt, h.created_at 
                 FROM history_fts f 
                 JOIN history h ON f.rowid = h.id 
                 WHERE history_fts MATCH ?1 AND (h.cwd = ?2 OR h.cwd = ?3 OR replace(h.cwd, '\\', '/') = ?4) 
                 GROUP BY h.session_id 
                 ORDER BY h.created_at DESC LIMIT 50"
            } else {
                "SELECT h.session_id, h.prompt, h.created_at 
                 FROM history_fts f 
                 JOIN history h ON f.rowid = h.id 
                 WHERE history_fts MATCH ?1 
                 GROUP BY h.session_id 
                 ORDER BY h.created_at DESC LIMIT 50"
            };

            let mut seen: HashSet<String> = sessions.iter().map(|s| s.id.clone()).collect();
            let query_lower = trimmed_query.to_lowercase();

            if let Ok(mut stmt) = conn.prepare(sql) {
                let to_entry = |row: &rusqlite::Row| -> rusqlite::Result<(String, String, i64)> {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?))
                };
                let res: Vec<(String, String, i64)> = if let Some(path) = &project_path {
                    let path_backslash = path.replace('/', "\\");
                    let path_slash = path.replace('\\', "/");
                    let target_norm = normalize_path_for_compare(path);
                    stmt.query_map(rusqlite::params![fts_query, path_backslash, path_slash, target_norm], to_entry)
                        .map(|it| it.flatten().collect())
                        .unwrap_or_default()
                } else {
                    stmt.query_map([&fts_query], to_entry)
                        .map(|it| it.flatten().collect())
                        .unwrap_or_default()
                };

                // PF-Q8: stesso batch di una sola query di `sessions_list`.
                let fresh: Vec<String> = res
                    .iter()
                    .filter(|(id, _, _)| !seen.contains(id))
                    .map(|(id, _, _)| id.clone())
                    .collect();
                let titles = index.titles_for(&fresh);
                for (id, prompt, created_at) in res {
                    if !seen.contains(&id) {
                        let entry = SessionEntry {
                            title: titles.get(&id).cloned(),
                            id: id.clone(),
                            prompt: truncate_title(&prompt),
                            created_at,
                        };
                        if matches_query(&entry, &query_lower) {
                            seen.insert(id);
                            sessions.push(entry);
                        }
                    }
                }
            }
        }
    }

    sessions.sort_by_key(|b| std::cmp::Reverse(b.created_at));
    sessions.truncate(SESSION_LIST_LIMIT);

    Ok(sessions)
}

#[command]
pub async fn sessions_search(
    app: tauri::AppHandle,
    query: String,
    project_path: Option<String>,
) -> Result<Vec<SessionEntry>, String> {
    tokio::task::spawn_blocking(move || sessions_search_sync(app, query, project_path))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task sessions_search: {}", e),
                format!("sessions_search task: {}", e)
            )
        })?
}

/// Estrae tutti i record `credential_pin` da un file di sessione JSONL.
///
/// I record successivi sovrascrivono i precedenti in modo che per ogni provider
/// vinca l'hash del record piu' recente in ordine cronologico di file.
/// Errori di I/O o JSON malformato vengono assorbiti restituendo una mappa vuota.
fn extract_credential_pins_from_file(path: &Path) -> HashMap<String, String> {
    let mut pins = HashMap::new();
    let Ok(file) = File::open(path) else {
        return pins;
    };
    let reader = BufReader::new(file);
    for line in reader.lines().map_while(Result::ok) {
        // Filtro testuale prima del parse: i pin sono pochi record in transcript
        // che arrivano a decine di MB, e il file si rilegge a ogni fine turno.
        if !line.contains("\"credential_pin\"") {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        if val.get("type").and_then(|t| t.as_str()) == Some("credential_pin") {
            if let (Some(provider), Some(hash)) = (
                val.get("provider").and_then(|p| p.as_str()),
                val.get("hash").and_then(|h| h.as_str()),
            ) {
                if !provider.is_empty() && !hash.is_empty() {
                    pins.insert(provider.to_string(), hash.to_string());
                }
            }
        }
    }
    pins
}

/// Localizza un file di sessione dato il suo id (UUID o prefisso) o nome file,
/// cercando nelle cartelle progetto e nelle relative sottocartelle subagenti.
///
/// Prima i transcript principali (un livello per cartella progetto), poi le
/// sottocartelle subagenti: una sessione principale si trova senza scendere
/// nelle centinaia di cartelle degli artefatti, il caso di gran lunga piu'
/// frequente. Un match esatto vince sempre su un prefisso; a parita' vince il
/// transcript principale.
pub(crate) fn find_session_file_in(sessions_root: &Path, session_id: &str) -> Option<PathBuf> {
    let clean_id = session_id
        .trim()
        .strip_suffix(".jsonl")
        .unwrap_or_else(|| session_id.trim());

    if clean_id.is_empty() {
        return None;
    }

    // Nome file principale: `<timestamp>_<sessionId>.jsonl`. Some(true) = match
    // esatto (UUID o stem intero), Some(false) = prefisso (resume abbreviato).
    let classify = |path: &Path| -> Option<bool> {
        let stem = path.file_stem().and_then(|s| s.to_str())?;
        let candidate_id = stem.rsplit('_').next().unwrap_or(stem);
        if candidate_id.eq_ignore_ascii_case(clean_id) || stem.eq_ignore_ascii_case(clean_id) {
            Some(true)
        } else if candidate_id.starts_with(clean_id) || stem.starts_with(clean_id) {
            Some(false)
        } else {
            None
        }
    };

    let mut prefix_match = None;
    let mut subdirs = Vec::new();
    for folder in std::fs::read_dir(sessions_root).ok()?.flatten() {
        if !entry_kind(&folder).1 {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(folder.path()) else {
            continue;
        };
        for entry in entries.flatten() {
            let (is_file, is_dir) = entry_kind(&entry);
            let path = entry.path();
            if is_dir {
                subdirs.push(path);
            } else if is_file && is_jsonl(&path) {
                match classify(&path) {
                    Some(true) => return Some(path),
                    Some(false) if prefix_match.is_none() => prefix_match = Some(path),
                    _ => {}
                }
            }
        }
    }

    for dir in subdirs {
        let mut jsonl_files = Vec::new();
        collect_subagent_sessions(&dir, 1, &mut jsonl_files);
        for path in jsonl_files {
            match classify(&path) {
                Some(true) => return Some(path),
                Some(false) if prefix_match.is_none() => prefix_match = Some(path),
                _ => {}
            }
        }
    }

    prefix_match
}

/// Localizza il percorso del file di sessione accettando sia un percorso esistente
/// (assoluto o relativo) sia l'id di sessione.
fn find_session_path(session_id: &str) -> Option<PathBuf> {
    let trimmed = session_id.trim();
    if trimmed.is_empty() {
        return None;
    }

    let direct = Path::new(trimmed);
    if direct.is_file() {
        return Some(direct.to_path_buf());
    }

    let sessions_root = agent_dir()?.join("sessions");
    find_session_file_in(&sessions_root, trimmed)
}

fn session_credential_pins_sync(session_id: &str) -> HashMap<String, String> {
    let Some(path) = find_session_path(session_id) else {
        return HashMap::new();
    };
    extract_credential_pins_from_file(&path)
}

/// Restituisce la mappa provider -> hash dei pin credenziale per la sessione indicata.
/// Accetta sia l'UUID di sessione sia un percorso file. Non fallisce mai.
#[command]
pub async fn session_credential_pins(session_id: String) -> HashMap<String, String> {
    tokio::task::spawn_blocking(move || session_credential_pins_sync(&session_id))
        .await
        .unwrap_or_default()
}

/// Legge il ramo attivo del transcript, eventualmente solo dalla coda.
///
/// PF-S1: alla ripresa l'interfaccia mostra subito gli ultimi messaggi presi
/// dal file invece di aspettare l'avvio di omp. `tail` limita la lettura agli
/// ultimi byte del JSONL (la coda del file, non l'intero transcript) e tiene
/// gli ultimi `tail` messaggi del ramo attivo: gli stessi id che arriveranno
/// da `get_messages_page`, cosi' la trascrizione provvisoria si sostituisce
/// senza rimappare la vista.
fn read_session_messages_window(
    file_path: &Path,
    project_path: &str,
    session_id: &str,
    known_worktree_paths: &[String],
    tail: Option<usize>,
) -> Result<Vec<serde_json::Value>, String> {

    let Some(info) = crate::session_index::parse_session_file(file_path) else {
        return Err(crate::tr!(
            "Impossibile leggere l'intestazione della sessione",
            "Could not read the session header"
        )
        .to_string());
    };

    // Controllo rigoroso di autorizzazione sul percorso canonico e worktree
    let header_cwd_norm = normalize_path_for_compare(&info.project_path);
    let project_path_norm = normalize_path_for_compare(project_path);
    let mut authorized = header_cwd_norm == project_path_norm;

    if !authorized {
        for wt in known_worktree_paths {
            if header_cwd_norm == normalize_path_for_compare(wt) {
                authorized = true;
                break;
            }
        }
    }

    if !authorized {
        if let Ok(conn) = open_readonly_db("history.db") {
            let path_backslash = project_path.replace('/', "\\");
            let path_slash = project_path.replace('\\', "/");
            let target_norm = normalize_path_for_compare(project_path);
            if let Ok(mut stmt) = conn.prepare(
                "SELECT 1 FROM history WHERE session_id = ?1 AND (cwd = ?2 OR cwd = ?3 OR replace(cwd, '\\', '/') = ?4) LIMIT 1",
            ) {
                if stmt
                    .exists(rusqlite::params![session_id, path_backslash, path_slash, target_norm])
                    .unwrap_or(false)
                {
                    authorized = true;
                }
            }
            if !authorized {
                for wt in known_worktree_paths {
                    let wt_backslash = wt.replace('/', "\\");
                    let wt_slash = wt.replace('\\', "/");
                    let wt_norm = normalize_path_for_compare(wt);
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT 1 FROM history WHERE session_id = ?1 AND (cwd = ?2 OR cwd = ?3 OR replace(cwd, '\\', '/') = ?4) LIMIT 1",
                    ) {
                        if stmt
                            .exists(rusqlite::params![session_id, wt_backslash, wt_slash, wt_norm])
                            .unwrap_or(false)
                        {
                            authorized = true;
                            break;
                        }
                    }
                }
            }
        }
    }

    if !authorized {
        return Err(crate::tr!(
            format!(
                "Accesso negato: la sessione '{}' non appartiene al progetto '{}'",
                session_id, project_path
            ),
            format!(
                "Access denied: session '{}' does not belong to project '{}'",
                session_id, project_path
            )
        ));
    }

    // Due sorgenti per lo stesso parser, senza raccogliere il file intero in
    // memoria: la coda (PF-S1) legge solo gli ultimi byte, la lettura completa
    // scorre il file una riga alla volta come prima.
    let length = std::fs::metadata(file_path).map(|meta| meta.len()).unwrap_or(0);
    #[allow(unused_assignments)]
    let mut tail_text = String::new();
    // Le righe sono `Result`: un errore di lettura (I/O, UTF-8 non valido)
    // della lettura completa torna al chiamante come prima, non si salta.
    let mut lines: Box<dyn Iterator<Item = std::io::Result<String>>> = match tail {
        Some(_) => {
            let (text, starts_mid_line) = read_session_tail(file_path, length).map_err(|e| {
                crate::tr!(
                    format!("Lettura della coda del transcript fallita: {}", e),
                    format!("Reading the transcript tail failed: {}", e)
                )
            })?;
            tail_text = text;
            let mut iter = tail_text.lines();
            if starts_mid_line {
                // La prima riga della finestra puo' essere tagliata a meta'.
                iter.next();
            }
            Box::new(iter.map(|line| Ok(line.to_string())))
        }
        None => {
            let file = File::open(file_path).map_err(|e| {
                crate::tr!(
                    format!("Apertura del file di sessione fallita: {}", e),
                    format!("Opening the session file failed: {}", e)
                )
            })?;
            Box::new(BufReader::new(file).lines())
        }
    };

    let mut nodes: HashMap<String, (Option<String>, serde_json::Value)> = HashMap::new();
    let mut last_id: Option<String> = None;
    let mut fallback_linear: Vec<serde_json::Value> = Vec::new();

    for line in lines.by_ref() {
        let line = line.map_err(|e| {
            crate::tr!(
                format!("Errore di lettura del transcript: {}", e),
                format!("Error reading the transcript: {}", e)
            )
        })?;
        let trimmed_line = line.trim();
        if trimmed_line.is_empty() {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed_line) else {
            // Righe incomplete a fine file possono capitare durante la scrittura di omp
            continue;
        };

        let node_id = val.get("id").and_then(|i| i.as_str()).map(|s| s.to_string());
        if let Some(id_str) = node_id {
            let parent_id = val.get("parentId").and_then(|p| p.as_str()).map(|s| s.to_string());
            last_id = Some(id_str.clone());
            nodes.insert(id_str, (parent_id, val));
        } else {
            fallback_linear.push(val);
        }
    }

    // Ricostruzione del ramo attivo risalendo da last_id lungo parentId
    let mut active_path = Vec::new();
    if let Some(tip) = last_id {
        let mut curr = Some(tip);
        let mut visited = HashSet::new();
        while let Some(id) = curr {
            if !visited.insert(id.clone()) {
                break; // Protezione da cicli accidentali
            }
            active_path.push(id.clone());
            curr = nodes.get(&id).and_then(|(p, _)| p.clone());
        }
        active_path.reverse();
    }

    let mut messages = Vec::new();
    for id in active_path {
        if let Some((_, val)) = nodes.remove(&id) {
            let (msg_type, mut val_map) = match val {
                serde_json::Value::Object(map) => {
                    let t = map.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string();
                    (t, map)
                }
                _ => ("".to_string(), serde_json::Map::new()),
            };

            if msg_type == "message" {
                let mut msg_obj = match val_map.remove("message") {
                    Some(serde_json::Value::Object(map)) => map,
                    _ => serde_json::Map::new(),
                };
                if !msg_obj.contains_key("id") {
                    msg_obj.insert("id".to_string(), serde_json::Value::String(id));
                }
                if !msg_obj.contains_key("timestamp") {
                    if let Some(ts_val) = val_map.remove("timestamp") {
                        msg_obj.insert("timestamp".to_string(), ts_val);
                    }
                }
                messages.push(serde_json::Value::Object(msg_obj));
            } else if msg_type == "compaction" || msg_type == "custom" {
                messages.push(serde_json::Value::Object(val_map));
            }
        }
    }

    if messages.is_empty() && !fallback_linear.is_empty() {
        for mut val in fallback_linear {
            if val.get("type").and_then(|t| t.as_str()) == Some("message") {
                if let Some(msg_obj) = val.get_mut("message") {
                    messages.push(msg_obj.take());
                }
            }
        }
    }

    if let Some(limit) = tail {
        if messages.len() > limit {
            messages.drain(..messages.len() - limit);
        }
    }

    Ok(messages)
}

fn read_historical_session_messages_sync(
    _app: tauri::AppHandle,
    project_path: String,
    session_id: String,
    known_worktree_paths: Vec<String>,
    tail: Option<usize>,
) -> Result<Vec<serde_json::Value>, String> {
    let trimmed_id = session_id.trim();
    if trimmed_id.is_empty() {
        return Err(crate::tr!(
            "L'ID della sessione non può essere vuoto",
            "Session ID cannot be empty"
        )
        .to_string());
    }
    if trimmed_id.contains('/') || trimmed_id.contains('\\') || trimmed_id.contains("..") {
        return Err(crate::tr!(
            "Formato dell'ID sessione non valido",
            "Invalid session ID format"
        )
        .to_string());
    }

    let Some(agent) = agent_dir() else {
        return Err(crate::tr!(
            "Impossibile trovare la cartella dell'agente",
            "Could not locate agent directory"
        )
        .to_string());
    };
    let sessions_root = agent.join("sessions");
    let Some(file_path) = find_session_file_in(&sessions_root, trimmed_id) else {
        return Err(crate::tr!(
            format!("Transcript della sessione non trovato per l'id '{}'", trimmed_id),
            format!("Session transcript not found for id '{}'", trimmed_id)
        ));
    };

    read_session_messages_window(
        &file_path,
        &project_path,
        trimmed_id,
        &known_worktree_paths,
        tail,
    )
}

/// Recupero in sola lettura dello storico dei messaggi di una sessione persistita.
/// Verifica che la sessione appartenga al progetto indicato prima di leggerla.
#[command]
pub async fn read_historical_session_messages(
    app: tauri::AppHandle,
    project_path: String,
    session_id: String,
    known_worktree_paths: Vec<String>,
    tail: Option<usize>,
) -> Result<Vec<serde_json::Value>, String> {
    tokio::task::spawn_blocking(move || {
        read_historical_session_messages_sync(app, project_path, session_id, known_worktree_paths, tail)
    })
    .await
    .map_err(|e| {
            crate::tr!(
                format!("Task read_historical_session_messages: {}", e),
                format!("read_historical_session_messages task: {}", e)
            )
        })?
}

/// Versioni di omp in cache, per binario e mtime. Una cache globale senza chiave
/// restava valida anche dopo che omp era stato sostituito (aggiornamento esterno,
/// altro percorso nel PATH) e mostrava la versione vecchia.
type OmpVersionCache = HashMap<PathBuf, (Option<SystemTime>, String)>;
static CACHED_OMP_VERSION: LazyLock<Mutex<OmpVersionCache>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) fn canonicalize_binary(binary: &Path) -> PathBuf {
    let resolved = if binary.is_absolute() {
        binary.to_path_buf()
    } else if let Some(found) = crate::path_lookup::which(binary.to_string_lossy().as_ref()) {
        found
    } else {
        binary.to_path_buf()
    };
    std::fs::canonicalize(&resolved).unwrap_or(resolved)
}

fn binary_mtime(binary: &Path) -> Option<SystemTime> {
    std::fs::metadata(binary).and_then(|m| m.modified()).ok()
}

/// Invalida la versione omp memorizzata nella cache (es. dopo installazione o aggiornamento).
pub fn invalidate_cached_omp_version() {
    CACHED_OMP_VERSION.lock().clear();
    // Anche i fallimenti: il binario appena scritto va riprovato subito.
    FAILED_OMP_CANDIDATES.lock().clear();
}

/// Versione in cache per `binary`, solo se il file e' ancora quello (stesso mtime).
/// Utilizza il percorso canonico del file per evitare chiavi duplicate dovute a
/// symlink, percorsi relativi o invocazioni con nome nudo dal PATH.
pub fn get_cached_omp_version_for(binary: &Path) -> Option<String> {
    let canonical = canonicalize_binary(binary);
    let modified = binary_mtime(&canonical);
    CACHED_OMP_VERSION
        .lock()
        .get(&canonical)
        .filter(|(cached_mtime, _)| *cached_mtime == modified)
        .map(|(_, version)| version.clone())
}

/// Salva la versione letta da `binary`. Da chiamare solo con un `--version`
/// terminato con exit 0: un errore non deve restare in cache come versione.
pub fn set_cached_omp_version_for(binary: &Path, version: String) {
    let canonical = canonicalize_binary(binary);
    let modified = binary_mtime(&canonical);
    CACHED_OMP_VERSION
        .lock()
        .insert(canonical, (modified, version));
}

pub fn get_omp_version_sync() -> Result<String, String> {
    let omp_path = get_omp_binary();
    crate::setup::read_omp_version(Path::new(&omp_path))
        .ok_or_else(|| "Unable to parse version".to_string())
}

#[command]
pub async fn get_omp_version() -> Result<String, String> {
    tokio::task::spawn_blocking(get_omp_version_sync)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task get_omp_version: {}", e),
                format!("get_omp_version task: {}", e)
            )
        })?
}
#[derive(Serialize)]
pub struct OmpUpdateCheck {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub message: String,
}

/// Rimuove sequenze di escape ANSI (es. colori picocolors/chalk) da una stringa
fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if let Some(&'[') = chars.peek() {
                chars.next();
                while let Some(&next) = chars.peek() {
                    chars.next();
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
                continue;
            }
        }
        out.push(c);
    }
    out
}

/// Analizza l'output del comando `omp update --check`
pub fn parse_omp_update_check(
    stdout: &str,
    stderr: &str,
    exit_success: bool,
    fallback_current_version: &str,
) -> Result<OmpUpdateCheck, String> {
    let clean_stdout = strip_ansi(stdout);
    let clean_stderr = strip_ansi(stderr);
    let combined = format!("{}\n{}", clean_stdout, clean_stderr)
        .trim()
        .to_string();
    let lower = combined.to_lowercase();

    // Se il processo e' fallito o l'output segnala un errore esplicito, riportiamo l'errore
    if !exit_success || lower.contains("failed to check for updates") {
        let err_msg = if !combined.is_empty() {
            combined
        } else {
            crate::tr!(
                "Controllo aggiornamenti OMP fallito senza output",
                "OMP update check failed without output"
            )
            .to_string()
        };
        return Err(err_msg);
    }

    // Estrazione versione corrente da "Current version: <ver>" se presente
    let mut current_version = fallback_current_version.to_string();
    for line in combined.lines() {
        let trimmed_line = line.trim();
        if let Some(idx) = trimmed_line.to_lowercase().find("current version:") {
            let ver_part = trimmed_line[idx + "current version:".len()..].trim();
            let candidate = ver_part
                .split_whitespace()
                .next()
                .unwrap_or("")
                .trim_start_matches('v');
            if !candidate.is_empty() {
                current_version = candidate.to_string();
                break;
            }
        }
    }

    // Caso 1: OMP e' gia' aggiornato ("Already up to date")
    if lower.contains("already up to date") {
        return Ok(OmpUpdateCheck {
            has_update: false,
            current_version: current_version.clone(),
            latest_version: current_version,
            message: combined,
        });
    }

    // Caso 2: Rilevamento nuova versione disponibile
    let mut has_update = false;
    let mut latest_version = String::new();

    for line in combined.lines() {
        let trimmed_line = line.trim();
        let lower_line = trimmed_line.to_lowercase();

        // Pattern: "New version available: 18.0.5"
        if let Some(idx) = lower_line.find("new version available:") {
            has_update = true;
            let ver_part = trimmed_line[idx + "new version available:".len()..].trim();
            if let Some(candidate) = ver_part.split_whitespace().next() {
                latest_version = candidate.trim_start_matches('v').to_string();
            }
            break;
        }

        // Pattern: "Update available: 18.0.5" o "Update available"
        if let Some(idx) = lower_line.find("update available") {
            has_update = true;
            let after = trimmed_line[idx + "update available".len()..]
                .trim_start_matches(':')
                .trim();
            if let Some((_, right)) = after.split_once("->") {
                if let Some(candidate) = right.split_whitespace().next() {
                    latest_version = candidate.trim_start_matches('v').to_string();
                }
            } else if let Some(candidate) = after.split_whitespace().next() {
                latest_version = candidate.trim_start_matches('v').to_string();
            }
            break;
        }

        // Pattern: "Switching to canary 18.1.0"
        if let Some(idx) = lower_line.find("switching to") {
            has_update = true;
            let after = trimmed_line[idx + "switching to".len()..].trim();
            for token in after.split_whitespace() {
                if token.chars().any(|c| c.is_ascii_digit()) {
                    latest_version = token.trim_start_matches('v').to_string();
                    break;
                }
            }
            break;
        }

        // Pattern con frecce "-->" o "->"
        if trimmed_line.contains("-->") || trimmed_line.contains("->") {
            has_update = true;
            let right = if let Some((_, r)) = trimmed_line.split_once("-->") {
                r
            } else if let Some((_, r)) = trimmed_line.split_once("->") {
                r
            } else {
                ""
            };
            if let Some(candidate) = right.split_whitespace().next() {
                latest_version = candidate.trim_start_matches('v').to_string();
            }
            break;
        }
    }

    // Se non identificato riga per riga ma contiene "new version" o "update available"
    if !has_update && (lower.contains("new version") || lower.contains("update available")) {
        has_update = true;
    }

    Ok(OmpUpdateCheck {
        has_update,
        current_version,
        latest_version,
        message: combined,
    })
}

fn check_omp_update_sync() -> Result<OmpUpdateCheck, String> {
    let omp_path = get_omp_binary();
    let mut cmd = Command::new(&omp_path);
    cmd.arg("update").arg("--check");
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _span = crate::perf_trace::span(
        "boot",
        crate::perf_trace::command_label(&omp_path, ["update", "--check"]),
    );
    let current_version = get_omp_version_sync().unwrap_or_else(|_| "unknown".to_string());

    let output = omp_capture(cmd).map_err(|e| {
        crate::tr!(
            format!("Impossibile verificare aggiornamenti OMP: {}", e),
            format!("Could not check for OMP updates: {}", e)
        )
    })?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    parse_omp_update_check(&stdout, &stderr, output.status.success(), &current_version)
}

#[command]
pub async fn check_omp_update() -> Result<OmpUpdateCheck, String> {
    tokio::task::spawn_blocking(check_omp_update_sync)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task check_omp_update: {}", e),
                format!("check_omp_update task: {}", e)
            )
        })?
}

/// Un solo `omp update` per volta sullo stesso binario, da qualunque percorso
/// arrivi (locale, remoto o `withOmp`): due processi contemporanei si pestano
/// i piedi, su Windows il secondo fallisce per il file in uso. Il secondo
/// chiamante aspetta il primo invece di avviarne un altro.
static OMP_UPDATE_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

fn run_omp_update_sync() -> Result<String, String> {
    let _guard = OMP_UPDATE_LOCK.lock();
    let omp_path = get_omp_binary();
    let mut cmd = Command::new(&omp_path);
    cmd.arg("update");
    // `omp update` ritrova il proprio binario cercando `omp` nel PATH. Lanciata
    // da Finder/Dock su macOS l'app eredita solo /usr/bin:/bin e l'update
    // fallisce con "Could not resolve omp binary path in PATH": ci mettiamo
    // davanti la cartella del binario che stiamo eseguendo.
    if let Some(dir) = Path::new(&omp_path).parent().filter(|d| !d.as_os_str().is_empty()) {
        let mut paths = vec![dir.to_path_buf()];
        if let Some(current) = std::env::var_os("PATH") {
            paths.extend(std::env::split_paths(&current));
        }
        if let Ok(joined) = std::env::join_paths(paths) {
            cmd.env("PATH", joined);
        }
    }
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _span = crate::perf_trace::span(
        "boot",
        crate::perf_trace::command_label(&omp_path, ["update"]),
    );
    let output = cmd
        .output()
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile eseguire l'aggiornamento di OMP: {}", e),
                format!("Could not run the OMP update: {}", e)
            )
        })?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{}\n{}", stdout, stderr);
    let cleaned = strip_ansi(&combined).trim().to_string();

    if output.status.success() {
        // La versione su disco e' cambiata: invalidiamo le cache per rileggerle fresche.
        invalidate_cached_omp_version();
        invalidate_cached_omp_changelog();
        // PF-A2: solo dopo un aggiornamento riuscito il binario delle aperture
        // puo' essere un altro (prima si svuotava anche a update fallito, e un
        // `rpc_open` concorrente rimetteva in cache il vecchio percorso).
        invalidate_omp_binary();
        Ok(cleaned)
    } else {
        let msg = if !cleaned.is_empty() {
            cleaned
        } else {
            crate::tr!(
                format!(
                    "Aggiornamento OMP fallito con codice {:?}",
                    output.status.code()
                ),
                format!(
                    "OMP update failed with code {:?}",
                    output.status.code()
                )
            )
        };
        Err(msg)
    }
}

#[command]
pub async fn run_omp_update() -> Result<String, String> {
    tokio::task::spawn_blocking(run_omp_update_sync)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task run_omp_update: {}", e),
                format!("run_omp_update task: {}", e)
            )
        })?
}

/// `omp update` chiesto da un'altra macchina (R-MI-69): chi l'ha chiesto legge
/// la fase per mostrarla. La aggiorna la finestra di questa macchina, che sa
/// quando e' libera e quindi quando riavviare (R-MI-70).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteOmpUpdateStatus {
    pub requested_by: String,
    /// `starting`, `updating`, `waiting`, `restarting`, `failed`, `cancelled`.
    pub phase: String,
    #[serde(default)]
    pub waiting_for: Vec<String>,
    pub error: Option<String>,
    /// Quando la fase e' cambiata l'ultima volta. Non esce nel JSON: serve
    /// solo a far scadere una fase rimasta appesa, che altrimenti rifiuterebbe
    /// ogni richiesta successiva fino al riavvio (RV-U2, R-MI-69).
    #[serde(skip)]
    pub changed_at: Option<Instant>,
}

static REMOTE_OMP_UPDATE: Mutex<Option<RemoteOmpUpdateStatus>> = Mutex::new(None);

/// Oltre questo tempo una fase non terminale non blocca piu' un nuovo avvio.
/// Lo stato resta appeso se l'evento `omp-update:remote-install` parte senza
/// ascoltatori (nessuna finestra aperta), se la WebView si ricarica durante
/// l'aggiornamento o se il riavvio chiesto non avviene entro dieci secondi.
const REMOTE_OMP_UPDATE_STALE: Duration = Duration::from_secs(15 * 60);

/// Fasi dopo le quali una nuova richiesta e' ammessa: `failed` per un errore,
/// `cancelled` quando chi doveva aggiornare ha rinunciato.
fn remote_omp_phase_is_terminal(phase: &str) -> bool {
    matches!(phase, "failed" | "cancelled")
}

/// Prende il posto dell'aggiornamento remoto: uno solo per volta, perche' due
/// `omp update` contemporanei sullo stesso binario si pestano i piedi.
fn claim_remote_omp_update(
    slot: &mut Option<RemoteOmpUpdateStatus>,
    requested_by: &str,
    now: Instant,
) -> Result<(), String> {
    let busy = slot.as_ref().is_some_and(|status| {
        !remote_omp_phase_is_terminal(&status.phase)
            && status
                .changed_at
                .is_none_or(|changed| now.duration_since(changed) < REMOTE_OMP_UPDATE_STALE)
    });
    if busy {
        return Err("An omp update is already in progress on this machine".into());
    }
    *slot = Some(RemoteOmpUpdateStatus {
        requested_by: requested_by.to_owned(),
        phase: "starting".into(),
        waiting_for: Vec::new(),
        error: None,
        changed_at: Some(now),
    });
    Ok(())
}

#[command]
pub fn omp_update_remote_start(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    use tauri::Emitter;
    let requested_by = request
        .headers()
        .get("x-studio-authenticated-peer")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
        .ok_or("Remote omp updates can only be requested by another machine")?;
    claim_remote_omp_update(&mut REMOTE_OMP_UPDATE.lock(), &requested_by, Instant::now())?;
    if let Err(error) = app.emit(
        "omp-update:remote-install",
        serde_json::json!({ "requestedBy": requested_by }),
    ) {
        *REMOTE_OMP_UPDATE.lock() = None;
        return Err(error.to_string());
    }
    Ok(())
}

#[command]
pub fn omp_update_remote_status() -> Option<RemoteOmpUpdateStatus> {
    REMOTE_OMP_UPDATE.lock().clone()
}

/// La finestra riporta la fase; senza una richiesta remota in corso non fa nulla.
#[command]
pub fn omp_update_remote_report(phase: String, waiting_for: Vec<String>, error: Option<String>) {
    if let Some(status) = REMOTE_OMP_UPDATE.lock().as_mut() {
        status.phase = phase;
        status.waiting_for = waiting_for;
        status.error = error;
        status.changed_at = Some(Instant::now());
    }
}

#[cfg(test)]
mod remote_omp_update_tests {
    use super::*;

    #[test]
    fn una_sola_richiesta_remota_per_volta() {
        let mut slot = None;
        let now = Instant::now();
        assert!(claim_remote_omp_update(&mut slot, "mac", now).is_ok());
        assert!(claim_remote_omp_update(&mut slot, "win", now).is_err());
        assert_eq!(slot.as_ref().map(|s| s.requested_by.as_str()), Some("mac"));
        slot.as_mut().unwrap().phase = "failed".into();
        assert!(claim_remote_omp_update(&mut slot, "win", now).is_ok());
        assert_eq!(slot.as_ref().map(|s| s.requested_by.as_str()), Some("win"));
    }

    /// RV-U2: una fase rimasta appesa (`starting`, `restarting`) non deve
    /// rifiutare per sempre un nuovo aggiornamento remoto.
    #[test]
    fn una_fase_appesa_scade_e_lascia_ripartire() {
        let mut slot = None;
        let start = Instant::now();
        claim_remote_omp_update(&mut slot, "mac", start).unwrap();
        slot.as_mut().unwrap().phase = "restarting".into();
        // Appena prima della scadenza: la richiesta e' ancora in corso.
        assert!(claim_remote_omp_update(&mut slot, "win", start + REMOTE_OMP_UPDATE_STALE - Duration::from_secs(1)).is_err());
        // Oltre la scadenza: si riparte, e lo stato e' della nuova macchina.
        assert!(claim_remote_omp_update(&mut slot, "win", start + REMOTE_OMP_UPDATE_STALE + Duration::from_secs(1)).is_ok());
        assert_eq!(slot.as_ref().map(|s| s.requested_by.as_str()), Some("win"));
        assert_eq!(slot.as_ref().map(|s| s.phase.as_str()), Some("starting"));
    }

    /// U6: il frontend riporta `waiting` a ogni giro. Finche' i riscontri
    /// arrivano, una macchina occupata resta occupata anche oltre i quindici
    /// minuti: una seconda richiesta deve essere rifiutata, non sovrapporsi.
    #[test]
    fn il_battito_di_attesa_tiene_occupata_la_macchina() {
        let mut slot = None;
        let start = Instant::now();
        claim_remote_omp_update(&mut slot, "mac", start).unwrap();
        slot.as_mut().unwrap().phase = "waiting".into();
        // Sedici minuti di attesa, con un riscontro ogni cinque secondi.
        let mut now = start;
        while now < start + Duration::from_secs(16 * 60) {
            now += Duration::from_secs(5);
            slot.as_mut().unwrap().changed_at = Some(now);
        }
        assert!(claim_remote_omp_update(&mut slot, "win", now).is_err());
        assert_eq!(slot.as_ref().map(|s| s.requested_by.as_str()), Some("mac"));
    }

    /// `cancelled` e' terminale come `failed`: senza, la rinuncia di chi doveva
    /// aggiornare restava appesa quindici minuti.
    #[test]
    fn le_fasi_terminali_non_bloccano_una_nuova_richiesta() {
        for phase in ["failed", "cancelled"] {
            let mut slot = None;
            let start = Instant::now();
            claim_remote_omp_update(&mut slot, "mac", start).unwrap();
            slot.as_mut().unwrap().phase = phase.into();
            assert!(claim_remote_omp_update(&mut slot, "win", start).is_ok(), "{phase}");
        }
        assert!(!remote_omp_phase_is_terminal("starting"));
        assert!(!remote_omp_phase_is_terminal("restarting"));
    }
}

/// Rappresentazione semver semplice per confrontare versioni di omp e changelog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct SemVer {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
}

impl SemVer {
    pub fn parse(s: &str) -> Option<Self> {
        let clean = s.trim().trim_start_matches("omp/").trim_start_matches('v');
        let mut parts = clean.split('.');
        let major = parts.next()?.parse().ok()?;
        let minor = parts.next()?.parse().ok()?;
        let patch_part = parts.next()?.split(['-', '+', ' ']).next()?;
        let patch = patch_part.parse().ok()?;
        Some(SemVer { major, minor, patch })
    }
}

/// Singola voce di changelog estratta dal file Markdown con conteggio modifiche.
#[derive(Debug, Clone)]
pub struct ParsedChangelogEntry {
    pub ver: SemVer,
    pub content: String,
    pub change_count: usize,
}

/// Analizza il testo markdown del changelog ed estrae le versioni con le relative modifiche.
/// Allineato alla logica di parsing di omp upstream (packages/coding-agent/src/utils/changelog.ts).
pub fn parse_changelog_entries(text: &str) -> Vec<ParsedChangelogEntry> {
    let mut entries = Vec::new();
    let mut current_ver: Option<SemVer> = None;
    let mut current_lines = Vec::new();

    let finish_entry = |entries: &mut Vec<ParsedChangelogEntry>,
                        ver: Option<SemVer>,
                        lines: &[String]| {
        if let Some(v) = ver {
            let mut changes = 0;
            let mut in_category = false;
            for line in lines {
                let trimmed = line.trim();
                if trimmed.starts_with("### ") {
                    in_category = true;
                } else if trimmed.starts_with("## ") {
                    in_category = false;
                } else if in_category && (trimmed.starts_with("- ") || trimmed.starts_with("* ")) {
                    changes += 1;
                }
            }
            entries.push(ParsedChangelogEntry {
                ver: v,
                content: lines.join("\n").trim().to_string(),
                change_count: changes,
            });
        }
    };

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("## ") {
            let after_prefix = trimmed.trim_start_matches("##").trim();
            let ver_candidate = after_prefix
                .trim_start_matches('[')
                .split([']', ' ', '-'])
                .next()
                .unwrap_or("");
            if let Some(parsed) = SemVer::parse(ver_candidate) {
                finish_entry(&mut entries, current_ver, &current_lines);
                current_ver = Some(parsed);
                current_lines = vec![line.to_string()];
                continue;
            }
        }
        if current_ver.is_some() {
            current_lines.push(line.to_string());
        }
    }

    finish_entry(&mut entries, current_ver, &current_lines);
    entries
}

/// Stato del changelog per il frontend di Studio.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OmpChangelogStatus {
    pub has_unseen: bool,
    pub current_version: String,
    pub last_seen_version: Option<String>,
    pub change_count: usize,
    pub release_count: usize,
    pub unseen_markdown: String,
    pub full_markdown: String,
}

/// Percorso del file marker ~/.omp/agent/last-changelog-version condiviso con omp TUI.
pub fn last_changelog_version_file() -> Option<PathBuf> {
    let mut path = agent_dir()?;
    path.push("last-changelog-version");
    Some(path)
}

fn read_last_changelog_version() -> Option<String> {
    let path = last_changelog_version_file()?;
    std::fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn write_last_changelog_version(version: &str) -> Result<(), String> {
    let path = last_changelog_version_file().ok_or_else(|| {
        crate::tr!(
            "Impossibile trovare directory ~/.omp/agent",
            "Could not find the ~/.omp/agent directory"
        )
        .to_string()
    })?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path, version.trim())
        .map_err(|e| {
        crate::tr!(
            format!("Scrittura last-changelog-version: {}", e),
            format!("Writing last-changelog-version: {}", e)
        )
    })
}

type ChangelogCacheKey = (PathBuf, Option<SystemTime>);
static CACHED_CHANGELOG_TEXT: LazyLock<Mutex<Option<(ChangelogCacheKey, String)>>> =
    LazyLock::new(|| Mutex::new(None));

pub fn invalidate_cached_omp_changelog() {
    *CACHED_CHANGELOG_TEXT.lock() = None;
}

/// Esegue omp in modalita' RPC per estrarre il changelog incorporato nel binario.
/// L'output viene memorizzato nella cache in RAM e invalidato all'aggiornamento.
fn fetch_omp_changelog_sync() -> Result<String, String> {
    let omp_path = get_omp_binary();
    let omp_path_buf = PathBuf::from(&omp_path);
    let mtime = binary_mtime(&omp_path_buf);
    let cache_key = (omp_path_buf, mtime);

    if let Some((cached_key, cached_text)) = CACHED_CHANGELOG_TEXT.lock().as_ref() {
        if *cached_key == cache_key {
            return Ok(cached_text.clone());
        }
    }

    let mut cmd = Command::new(&omp_path);
    cmd.arg("--mode").arg("rpc");
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());

    let spawned_at = SystemTime::now();
    let mut child = cmd.spawn().map_err(|e| {
        crate::tr!(
            format!("Spawn omp rpc: {}", e),
            format!("Spawn of omp rpc: {}", e)
        )
    })?;
    let pid = child.id();

    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        let _ = stdin.write_all(b"{\"type\":\"prompt\",\"message\":\"/changelog full\"}\n");
        let _ = stdin.flush();
    }

    let mut changelog_text = String::new();
    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&line) {
                if val.get("type").and_then(|t| t.as_str()) == Some("command_output") {
                    if let Some(text) = val.get("text").and_then(|t| t.as_str()) {
                        changelog_text = text.to_string();
                        break;
                    }
                }
            }
        }
    }

    let _ = child.kill();
    let _ = child.wait();
    discard_child_log(pid, spawned_at);

    if changelog_text.is_empty() {
        return Err(crate::tr!(
            "Nessun output changelog ricevuto da omp",
            "No changelog output received from omp"
        ).to_string());
    }

    *CACHED_CHANGELOG_TEXT.lock() = Some((cache_key, changelog_text.clone()));
    Ok(changelog_text)
}

/// Calcola lo stato del changelog verificando la versione vista e contando le novita'.
/// PERF-020: il markdown completo viaggia solo se il chiamante lo chiede.
fn get_omp_changelog_status_sync_with_full(include_full: bool) -> Result<OmpChangelogStatus, String> {
    let current_raw = get_omp_version_sync().unwrap_or_else(|_| "unknown".to_string());
    let current_ver_clean = current_raw
        .trim_start_matches("omp/")
        .trim_start_matches('v')
        .to_string();
    let current_parsed = SemVer::parse(&current_ver_clean);

    let last_seen_raw = read_last_changelog_version();
    let last_seen_parsed = last_seen_raw.as_deref().and_then(SemVer::parse);

    // Se il marker non esiste ancora (primo avvio assoluto su una nuova macchina),
    // inizializziamo con la versione corrente senza notificare (comportamento identico a TUI).
    if last_seen_raw.is_none() {
        if let Some(cur) = &current_parsed {
            let _ = write_last_changelog_version(&format!("{}.{}.{}", cur.major, cur.minor, cur.patch));
        }
        return Ok(OmpChangelogStatus {
            has_unseen: false,
            current_version: current_ver_clean,
            last_seen_version: None,
            change_count: 0,
            release_count: 0,
            unseen_markdown: String::new(),
            full_markdown: String::new(),
        });
    }

    let last_seen_str = last_seen_raw.clone().unwrap_or_default();

    // Se la versione vista e' uguale o superiore a quella corrente, nessun nuovo changelog.
    if let (Some(cur), Some(last)) = (current_parsed, last_seen_parsed) {
        if cur <= last {
            return Ok(OmpChangelogStatus {
                has_unseen: false,
                current_version: current_ver_clean,
                last_seen_version: Some(last_seen_str),
                change_count: 0,
                release_count: 0,
                unseen_markdown: String::new(),
                full_markdown: String::new(),
            });
        }
    } else if last_seen_str == current_ver_clean {
        return Ok(OmpChangelogStatus {
            has_unseen: false,
            current_version: current_ver_clean,
            last_seen_version: Some(last_seen_str),
            change_count: 0,
            release_count: 0,
            unseen_markdown: String::new(),
            full_markdown: String::new(),
        });
    }

    // Ci sono modifiche non viste: leggiamo il changelog da omp.
    let full_text = fetch_omp_changelog_sync().unwrap_or_default();
    let entries = parse_changelog_entries(&full_text);

    let mut unseen_entries = Vec::new();
    let mut total_changes = 0;

    for entry in &entries {
        let is_unseen = match (last_seen_parsed, current_parsed) {
            (Some(last), Some(cur)) => entry.ver > last && entry.ver <= cur,
            (Some(last), None) => entry.ver > last,
            _ => true,
        };
        if is_unseen {
            total_changes += entry.change_count;
            unseen_entries.push(entry);
        }
    }

    // Ordine dal piu' recente al meno recente
    unseen_entries.sort_by_key(|b| std::cmp::Reverse(b.ver));

    let unseen_markdown = unseen_entries
        .iter()
        .map(|e| e.content.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");

    let release_count = unseen_entries.len();
    let has_unseen = release_count > 0;

    Ok(OmpChangelogStatus {
        has_unseen,
        current_version: current_ver_clean,
        last_seen_version: Some(last_seen_str),
        change_count: total_changes,
        release_count,
        unseen_markdown,
        full_markdown: if include_full { full_text } else { String::new() },
    })
}

/// Aggiorna il marker ~/.omp/agent/last-changelog-version alla versione indicata o corrente.
pub fn mark_omp_changelog_seen_sync(target_version: Option<String>) -> Result<(), String> {
    let ver = match target_version {
        Some(v) => v,
        None => get_omp_version_sync().unwrap_or_default(),
    };
    if ver.is_empty() {
        return Err(crate::tr!(
            "Versione non valida",
            "Invalid version"
        ).to_string());
    }
    let clean = ver.trim_start_matches("omp/").trim_start_matches('v').to_string();
    write_last_changelog_version(&clean)
}

/// Compatibilita' per chi legge lo stato completo senza argomenti.
pub fn get_omp_changelog_status_sync() -> Result<OmpChangelogStatus, String> {
    get_omp_changelog_status_sync_with_full(true)
}

#[command]
pub async fn get_omp_changelog_status(full: Option<bool>) -> Result<OmpChangelogStatus, String> {
    let include_full = full.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        if include_full {
            get_omp_changelog_status_sync()
        } else {
            get_omp_changelog_status_sync_with_full(false)
        }
    })
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task get_omp_changelog_status: {}", e),
                format!("get_omp_changelog_status task: {}", e)
            )
        })?
}

#[command]
pub async fn mark_omp_changelog_seen(version: Option<String>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || mark_omp_changelog_seen_sync(version))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task mark_omp_changelog_seen: {}", e),
                format!("mark_omp_changelog_seen task: {}", e)
            )
        })?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// U4: un binario che esiste ma non parte (vecchio `~/.bun/bin/omp`) non
    /// deve nascondere quello sano riparato in `~/.omp/bin`.
    #[cfg(unix)]
    #[test]
    fn sceglie_il_primo_candidato_che_risponde_a_version() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "omp-studio-resolve-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        // Il primo esiste ma non e' eseguibile: un file di testo, non un binario.
        let rotto = dir.join("omp");
        std::fs::write(&rotto, "#!/bin/sh\necho omp/18.18.3\n").unwrap();
        std::fs::set_permissions(&rotto, std::fs::Permissions::from_mode(0o644)).unwrap();

        let sano = dir.join("omp-sano");
        std::fs::write(&sano, "#!/bin/sh\necho omp/18.18.3\n").unwrap();
        std::fs::set_permissions(&sano, std::fs::Permissions::from_mode(0o755)).unwrap();

        let candidates = vec![rotto.clone(), sano.clone()];
        assert_eq!(
            resolve_omp_binary(&candidates, |path| crate::setup::read_omp_version(path).is_some()),
            Some(sano.clone()),
            "vince il primo che risponde a --version, non il primo esistente"
        );

        // Nessuno risponde: resta il primo esistente, cosi' la diagnosi puo'
        // chiamarlo `NotRunnable` invece di dire «non installato».
        let candidates = vec![rotto.clone(), dir.join("assente")];
        assert_eq!(
            resolve_omp_binary(&candidates, |path| crate::setup::read_omp_version(path).is_some()),
            Some(rotto.clone())
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// U4: un candidato che non risponde non deve essere rilanciato a ogni
    /// `get_omp_binary` (RPC, PTY, comandi: ventuno punti di chiamata). Con il
    /// vecchio `~/.bun/bin/omp` orfano erano fino a cinque secondi sotto
    /// `SPAWN_LOCK` per ogni ricerca.
    #[cfg(unix)]
    #[test]
    fn un_candidato_rotto_non_viene_rilanciato_a_ogni_ricerca() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "omp-studio-failed-cache-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let counter = dir.join("prove");
        let rotto = dir.join("omp");
        let scrivi = |testo: &str| {
            std::fs::write(&rotto, testo).unwrap();
            std::fs::set_permissions(&rotto, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        scrivi(&format!(
            "#!/bin/sh\necho x >> '{}'\nexit 1\n",
            counter.display()
        ));
        let prove = || {
            std::fs::read_to_string(&counter)
                .map(|testo| testo.lines().count())
                .unwrap_or(0)
        };

        assert!(!candidate_answers_version(&rotto));
        assert_eq!(prove(), 1, "il primo tentativo lancia il binario");
        // Stesso file (mtime e dimensione invariati): nessun nuovo processo.
        assert!(!candidate_answers_version(&rotto));
        assert_eq!(prove(), 1);

        // Il file cambia (riparato o sostituito): si riprova una volta.
        scrivi(&format!(
            "#!/bin/sh\necho x >> '{}'\nexit 1\n# changed\n",
            counter.display()
        ));
        assert!(!candidate_answers_version(&rotto));
        assert_eq!(prove(), 2);

        // Installazione o aggiornamento azzerano la cache esplicitamente.
        crate::omp_ops::invalidate_cached_omp_version();
        assert!(!candidate_answers_version(&rotto));
        assert_eq!(prove(), 3);

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// S8-04: un figlio che non esce non deve tenere il chiamante (e i suoi
    /// lock seriali) per sempre. Alla scadenza si uccide e si raccoglie.
    #[cfg(unix)]
    #[test]
    fn omp_capture_uccide_e_raccoglie_il_figlio_che_scade() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 30"]);
        let started = Instant::now();
        let error = omp_capture_with_timeout(cmd, Duration::from_millis(200))
            .expect_err("il figlio non esce entro la scadenza");
        assert_eq!(error.kind(), std::io::ErrorKind::TimedOut);
        assert!(
            started.elapsed() < Duration::from_secs(4),
            "la scadenza deve valere, non l'attesa del figlio"
        );
    }

    #[cfg(unix)]
    #[test]
    fn omp_capture_restituisce_stdout_e_stderr_di_un_figlio_breve() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "echo fuori; echo errore >&2; exit 3"]);
        let output = omp_capture_with_timeout(cmd, Duration::from_secs(10))
            .expect("il comando termina da solo");
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "fuori");
        assert_eq!(String::from_utf8_lossy(&output.stderr).trim(), "errore");
        assert_eq!(output.status.code(), Some(3));
    }

    #[test]
    fn semver_parse_e_confronto() {
        let v1 = SemVer::parse("18.6.0").unwrap();
        let v2 = SemVer::parse("v18.7.0").unwrap();
        let v3 = SemVer::parse("omp/18.7.0").unwrap();
        let v4 = SemVer::parse("18.6.2-beta").unwrap();

        assert_eq!(v1, SemVer { major: 18, minor: 6, patch: 0 });
        assert_eq!(v2, SemVer { major: 18, minor: 7, patch: 0 });
        assert_eq!(v2, v3);
        assert_eq!(v4, SemVer { major: 18, minor: 6, patch: 2 });
        assert!(v2 > v1);
        assert!(v4 > v1);
        assert!(v2 > v4);
    }

    #[test]
    fn parse_changelog_entries_estrae_versioni_e_modifiche() {
        let markdown = r#"
# Changelog

## [18.7.0] - 2026-10-07

### Added
- Feature one
- Feature two

### Fixed
- Bug fix one

## [18.6.0] - 2026-10-01

### Changed
- Change one
"#;
        let entries = parse_changelog_entries(markdown);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].ver, SemVer { major: 18, minor: 7, patch: 0 });
        assert_eq!(entries[0].change_count, 3);
        assert_eq!(entries[1].ver, SemVer { major: 18, minor: 6, patch: 0 });
        assert_eq!(entries[1].change_count, 1);
    }

    #[test]
    fn accetta_le_tre_forme_di_output_di_una_sorgente() {
        let wrapped = br#"{"reports":[{"provider":"acme","limits":[]}]}"#;
        let bare_array = br#"[{"provider":"acme"},{"limits":[]}]"#;
        let single = br#"{"provider":"acme","fetchedAt":7}"#;

        assert_eq!(reports_from_source_output(wrapped).len(), 1);
        // Il secondo elemento non ha `provider`: scartato.
        assert_eq!(reports_from_source_output(bare_array).len(), 1);
        assert_eq!(reports_from_source_output(single).len(), 1);

        assert!(reports_from_source_output(b"non json").is_empty());
        assert!(reports_from_source_output(br#"{"provider":"  "}"#).is_empty());
        assert!(reports_from_source_output(b"42").is_empty());
    }

    #[test]
    fn riconosce_solo_i_log_per_pid_di_omp() {
        assert_eq!(omp_log_pid("omp.2026-09-16.9896.log"), Some(9896));
        // Rotazione: stesso PID, indice numerico in coda.
        assert_eq!(omp_log_pid("omp.2026-09-16.9896.log.2"), Some(9896));
        assert_eq!(omp_log_pid(".omp.9896-audit.json"), Some(9896));

        // Log storici senza PID, archivi compressi e file di altri: intoccabili.
        assert_eq!(omp_log_pid("omp.2026-07-17.log.gz"), None);
        assert_eq!(omp_log_pid("omp.2026-09-16.9896.log.gz"), None);
        assert_eq!(omp_log_pid("native-panic-1-2.log"), None);
        assert_eq!(omp_log_pid("http-42-requests"), None);
        assert_eq!(omp_log_pid("omp.log"), None);
        assert_eq!(omp_log_pid(".omp.9896-audit.json.bak"), None);
    }

    /// Cancellare il file sbagliato qui vuol dire perdere diagnostica di un
    /// processo vivo: il perimetro va verificato nome per nome.
    #[test]
    fn cancella_solo_i_file_del_figlio_appena_terminato() {
        let dir = std::env::temp_dir().join(format!("omp-studio-log-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("cartella di prova");
        let scrivi = |nome: &str| {
            let path = dir.join(nome);
            std::fs::write(&path, b"x").expect("file di prova");
            path
        };

        let nostro = scrivi("omp.2026-09-16.4242.log");
        let nostra_rotazione = scrivi("omp.2026-09-16.4242.log.1");
        let nostro_audit = scrivi(".omp.4242-audit.json");
        let altro_processo = scrivi("omp.2026-09-16.4343.log");
        let senza_pid = scrivi("omp.2026-09-16.log.gz");

        // Un file del PID riciclato, scritto prima del nostro avvio: non e' nostro.
        let riciclato = scrivi("omp.2026-09-10.4242.log");
        let vecchio = SystemTime::now() - Duration::from_secs(6 * 24 * 60 * 60);
        filetime_set(&riciclato, vecchio);

        discard_child_log_in(&dir, 4242, SystemTime::now() - Duration::from_secs(1));

        assert!(!nostro.exists(), "il log del figlio resta sul disco");
        assert!(!nostra_rotazione.exists(), "la rotazione resta sul disco");
        assert!(!nostro_audit.exists(), "l'audit del figlio resta sul disco");
        assert!(altro_processo.exists(), "cancellato il log di un altro PID");
        assert!(senza_pid.exists(), "cancellato un archivio senza PID");
        assert!(riciclato.exists(), "cancellato il log di un PID riciclato");

        // La ripassata all'avvio prende solo cio' che ha superato la retention.
        sweep_stale_logs_in(&dir, SystemTime::now());
        assert!(!riciclato.exists(), "il file scaduto non e' stato raccolto");
        assert!(
            altro_processo.exists(),
            "raccolto un file ancora nella finestra"
        );
        assert!(senza_pid.exists(), "raccolto un archivio senza PID");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Invecchia un file di prova riportando indietro il suo mtime.
    fn filetime_set(path: &Path, when: SystemTime) {
        let file = File::options()
            .write(true)
            .open(path)
            .expect("apertura file di prova");
        file.set_modified(when).expect("mtime file di prova");
    }

    #[test]
    fn fonde_le_sorgenti_senza_oscurare_i_report_di_omp() {
        let mut snapshot = serde_json::json!({
            "generatedAt": 1,
            "reports": [{ "provider": "anthropic", "limits": [] }]
        });
        let extra = reports_from_source_output(
            br#"[{"provider":"Anthropic","limits":[{"id":"falso"}]},{"provider":"commandcode","limits":[]}]"#,
        );

        merge_extra_reports(&mut snapshot, extra, 1234);

        let reports = snapshot["reports"].as_array().expect("array di report");
        assert_eq!(reports.len(), 2, "il duplicato di anthropic va scartato");
        assert_eq!(reports[0]["provider"], "anthropic");
        assert!(reports[0]["limits"].as_array().unwrap().is_empty());
        assert_eq!(reports[1]["provider"], "commandcode");
        // `fetchedAt` assente nella sorgente: lo timbra Studio.
        assert_eq!(reports[1]["fetchedAt"], 1234);
    }

    #[test]
    fn preserva_il_fetched_at_dichiarato_e_crea_reports_se_manca() {
        let mut snapshot = serde_json::json!({ "generatedAt": 1 });
        let extra = reports_from_source_output(br#"{"provider":"acme","fetchedAt":99}"#);

        merge_extra_reports(&mut snapshot, extra, 1234);

        let reports = snapshot["reports"].as_array().expect("array di report");
        assert_eq!(reports.len(), 1);
        assert_eq!(reports[0]["fetchedAt"], 99);
    }

    #[test]
    fn estrae_ultimo_provider_dalla_coda() {
        let tail = r#"
{"type":"message","message":{"role":"assistant","provider":"openai-codex","model":"gpt-5.6-terra"}}
{"type":"message","message":{"role":"assistant","provider":"anthropic","model":"claude-opus-4-8"}}
{"type":"message","message":{"role":"assistant","provider":"google-antigravity","model":"gemini-3.7-flash"}}
"#;
        let provider = tail_providers_and_pins(tail, false).0;
        assert_eq!(
            provider,
            Some((
                "google-antigravity".to_string(),
                "gemini-3.7-flash".to_string()
            ))
        );
    }

    #[test]
    fn riconosce_le_sessioni_con_transcript_su_disco() {
        let root = std::env::temp_dir().join(format!(
            "omp-studio-sessions-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let progetto = root.join("-source-repos-app");
        std::fs::create_dir_all(&progetto).unwrap();
        std::fs::write(
            progetto.join("2026-08-28T07-24-00-669Z_01a04741-0d1d-73fa-8437-7b15b016d35c.jsonl"),
            "{}\n",
        )
        .unwrap();
        // Il breadcrumb di una sessione senza messaggi punta a un file che non
        // esiste: nessun `.jsonl`, nessun resume possibile.
        std::fs::write(progetto.join("note.txt"), "non e' un transcript").unwrap();

        assert!(transcript_exists_in(
            &root,
            "01a04741-0d1d-73fa-8437-7b15b016d35c"
        ));
        // `--resume` accetta anche il prefisso dell'id.
        assert!(transcript_exists_in(&root, "01a04741"));
        assert!(!transcript_exists_in(
            &root,
            "01a0473c-187f-74fa-8ac2-f34e6b11fa91"
        ));
        assert!(!transcript_exists_in(&root, ""));
        assert!(!transcript_exists_in(&root.join("inesistente"), "01a04741"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn estrae_model_change_recente() {
        let tail = r#"
{"type":"message","message":{"role":"assistant","provider":"openai-codex","model":"gpt-5.6-terra"}}
{"type":"model_change","provider":"google-antigravity","model":"gemini-3.7-flash"}
"#;
        let provider = tail_providers_and_pins(tail, false).0;
        assert_eq!(
            provider,
            Some((
                "google-antigravity".to_string(),
                "gemini-3.7-flash".to_string()
            ))
        );
    }

    #[test]
    fn restituisce_none_senza_messaggi_assistant() {
        let tail = r#"
{"type":"message","message":{"role":"user","content":"ciao"}}
{"type":"custom","customType":"notice","data":{}}
"#;
        let provider = tail_providers_and_pins(tail, false).0;
        assert_eq!(provider, None);
    }

    #[test]
    fn test_parse_omp_update_check_con_nuova_versione() {
        let stdout = "Current version: 18.0.4\nNew version available: 18.0.5\n";
        let res = parse_omp_update_check(stdout, "", true, "18.0.4").expect("parsing riuscito");
        assert!(res.has_update);
        assert_eq!(res.current_version, "18.0.4");
        assert_eq!(res.latest_version, "18.0.5");
    }

    #[test]
    fn test_parse_omp_update_check_con_ansi() {
        let stdout = "\x1b[2mCurrent version: 18.0.4\x1b[22m\n\x1b[36mNew version available: 18.0.5\x1b[39m\n";
        let res = parse_omp_update_check(stdout, "", true, "18.0.4").expect("parsing riuscito");
        assert!(res.has_update);
        assert_eq!(res.current_version, "18.0.4");
        assert_eq!(res.latest_version, "18.0.5");
    }

    #[test]
    fn test_parse_omp_update_check_gia_aggiornato() {
        let stdout = "\u{2714} Already up to date\n";
        let res = parse_omp_update_check(stdout, "", true, "18.0.4").expect("parsing riuscito");
        assert!(!res.has_update);
        assert_eq!(res.current_version, "18.0.4");
    }

    #[test]
    fn test_parse_omp_update_check_switching_canary() {
        let stdout =
            "Current version: 18.0.4\nSwitching to canary 18.1.0 (downgrade from 18.0.4)\n";
        let res = parse_omp_update_check(stdout, "", true, "18.0.4").expect("parsing riuscito");
        assert!(res.has_update);
        assert_eq!(res.latest_version, "18.1.0");
    }

    #[test]
    fn test_parse_omp_update_check_fallito() {
        let stderr = "Failed to check for updates: network timeout\n";
        let res = parse_omp_update_check("", stderr, false, "18.0.4");
        assert!(res.is_err());
    }

    #[test]
    fn test_sanitize_fts_query_evita_caratteri_speciali() {
        let q = sanitize_fts_query("errore: \"crash\" (subito)");
        assert_eq!(q, "\"errore: \"\"crash\"\" (subito)\"");

        let simple = sanitize_fts_query("ricerca");
        assert_eq!(simple, "\"ricerca\"");
    }

    #[test]
    fn test_sqlite_readonly_impedisce_scritture() {
        let temp_dir = std::env::temp_dir();
        let unique_name = format!(
            "test_omp_readonly_{}_{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        let db_path = temp_dir.join(unique_name);
        let _ = std::fs::remove_file(&db_path);

        // Crea db di test iniziale
        {
            let conn = Connection::open(&db_path).expect("creazione db test");
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS test (id INTEGER PRIMARY KEY, val TEXT);
                 INSERT INTO test (val) VALUES ('valore iniziale');",
            )
            .expect("setup tabelle");
        }

        // Apre con le modalita' read-only di open_readonly_db
        let conn = Connection::open_with_flags(
            &db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .expect("apertura readonly");
        conn.execute_batch("PRAGMA query_only = ON; PRAGMA busy_timeout = 3000;")
            .expect("pragma setup");

        // Verifica che la lettura funzioni
        let val: String = conn
            .query_row("SELECT val FROM test WHERE id = 1", [], |r| r.get(0))
            .expect("lettura consentita");
        assert_eq!(val, "valore iniziale");

        // Verifica che qualsiasi scrittura fallisca categoricamente (read-only)
        let write_result = conn.execute("INSERT INTO test (val) VALUES ('tentativo write')", []);
        assert!(
            write_result.is_err(),
            "La scrittura su db readonly DEVE fallire"
        );

        let update_result = conn.execute("UPDATE test SET val = 'modificato' WHERE id = 1", []);
        assert!(
            update_result.is_err(),
            "L'update su db readonly DEVE fallire"
        );

        // Pulizia
        let _ = std::fs::remove_file(db_path);
    }

    #[test]
    fn elenca_solo_le_sessioni_del_progetto_richiesto() {
        let root = std::env::temp_dir().join(format!(
            "omp-studio-scan-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let mio = root.join("-source-repos-app");
        let altro = root.join("-source-repos-altro");
        std::fs::create_dir_all(&mio).unwrap();
        std::fs::create_dir_all(&altro).unwrap();

        // Titolo dal primo prompt: l'intestazione lo ha vuoto.
        std::fs::write(
            mio.join("2026-08-28T07-24-00-669Z_aaa.jsonl"),
            concat!(
                "{\"type\":\"title\",\"title\":\"\"}\n",
                "{\"type\":\"session\",\"id\":\"aaa\",\"cwd\":\"C:\\\\repos\\\\app\"}\n",
                "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"prima domanda\"}}\n",
            ),
        )
        .unwrap();
        // Titolo nell'intestazione: nessuna lettura oltre.
        std::fs::write(
            mio.join("2026-08-28T08-24-00-669Z_bbb.jsonl"),
            concat!(
                "{\"type\":\"title\",\"title\":\"Titolo scritto\"}\n",
                "{\"type\":\"session\",\"id\":\"bbb\",\"cwd\":\"c:/repos/app/\"}\n",
            ),
        )
        .unwrap();
        // Altro progetto: va scartato sulla sola intestazione.
        std::fs::write(
            altro.join("2026-08-28T09-24-00-669Z_ccc.jsonl"),
            "{\"type\":\"session\",\"id\":\"ccc\",\"cwd\":\"C:\\\\repos\\\\altro\"}\n",
        )
        .unwrap();

        let titles = SessionTitles {
            omp: HashMap::from([("aaa".to_string(), "Titolo dal database".to_string())]),
            studio: HashMap::from([
                ("aaa".to_string(), "Titolo di Studio A".to_string()),
                ("bbb".to_string(), "Titolo di Studio B".to_string()),
            ]),
        };

        let trovate = scan_sessions_in(&root, "C:\\repos\\app", None, &titles);
        let ids: Vec<&str> = trovate.iter().map(|s| s.id.as_str()).collect();
        assert!(ids.contains(&"aaa"), "sessione del progetto assente");
        assert!(ids.contains(&"bbb"), "sessione del progetto assente");
        assert!(
            !ids.contains(&"ccc"),
            "sessione di un altro progetto inclusa"
        );

        // Il titolo di omp (indice, poi intestazione) vince su quello di Studio;
        // il primo messaggio arriva comunque, per la seconda riga.
        let aaa = trovate.iter().find(|s| s.id == "aaa").unwrap();
        assert_eq!(aaa.title.as_deref(), Some("Titolo dal database"));
        assert_eq!(aaa.prompt, "prima domanda");
        let bbb = trovate.iter().find(|s| s.id == "bbb").unwrap();
        assert_eq!(bbb.title.as_deref(), Some("Titolo scritto"));
        assert_eq!(bbb.prompt, "");

        // Senza titolo di omp vale quello generato da Studio; senza nessuno dei
        // due il titolo manca e la GUI mostra il primo messaggio.
        let solo_studio = SessionTitles { omp: HashMap::new(), studio: titles.studio.clone() };
        let aaa = scan_sessions_in(&root, "C:\\repos\\app", None, &solo_studio)
            .into_iter()
            .find(|s| s.id == "aaa")
            .unwrap();
        assert_eq!(aaa.title.as_deref(), Some("Titolo di Studio A"));
        let nessuno = SessionTitles { omp: HashMap::new(), studio: HashMap::new() };
        let aaa = scan_sessions_in(&root, "C:\\repos\\app", None, &nessuno)
            .into_iter()
            .find(|s| s.id == "aaa")
            .unwrap();
        assert_eq!(aaa.title, None);

        // La ricerca guarda titolo e primo messaggio.
        let cercate = scan_sessions_in(&root, "C:\\repos\\app", Some("scritto"), &titles);
        assert_eq!(cercate.len(), 1);
        assert_eq!(cercate[0].id, "bbb");
        let cercate = scan_sessions_in(&root, "C:\\repos\\app", Some("domanda"), &titles);
        assert_eq!(cercate.len(), 1);
        assert_eq!(cercate[0].id, "aaa");

        // omp riscrive il titolo sul posto (set_session_name). PF-A4: la
        // sincronizzazione in linea riapre una cartella solo quando il suo
        // mtime cambia; un file modificato dentro una cartella invariata lo
        // riprende il refresh di fondo (che il test simula toccando la
        // cartella), non la lettura che disegna lo storico.
        let aaa_path = mio.join("2026-08-28T07-24-00-669Z_aaa.jsonl");
        std::fs::write(
            &aaa_path,
            concat!(
                "{\"type\":\"title\",\"title\":\"Titolo arrivato dopo\"}\n",
                "{\"type\":\"session\",\"id\":\"aaa\",\"cwd\":\"C:\\\\repos\\\\app\"}\n",
                "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"prima domanda\"}}\n",
            ),
        )
        .unwrap();
        std::fs::File::options()
            .write(true)
            .open(&aaa_path)
            .unwrap()
            .set_modified(SystemTime::now() + Duration::from_secs(5))
            .unwrap();
        // La cartella non e' cambiata ma il file si': il titolo arriva alla
        // lettura successiva (i metadati per file si ricontrollano sempre).
        let aaa = scan_sessions_in(&root, "C:\\repos\\app", None, &nessuno)
            .into_iter()
            .find(|s| s.id == "aaa")
            .unwrap();
        assert_eq!(aaa.title.as_deref(), Some("Titolo arrivato dopo"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_session_folder_might_match_vari_percorsi() {
        assert!(session_folder_might_match(
            "-source-repos-omp-studio-app",
            "C:\\Users\\utente\\source\\repos\\omp-studio-app"
        ));
        assert!(!session_folder_might_match(
            "-source-repos-AreaIT",
            "C:\\Users\\utente\\source\\repos\\omp-studio-app"
        ));
        assert!(session_folder_might_match("--C--tmp--", "C:\\tmp"));
        assert!(session_folder_might_match("--C--tmp-omp-probe--", "C:\\tmp\\omp-probe"));
        assert!(session_folder_might_match(
            "-source-repos-app",
            "C:\\repos\\app"
        ));
        assert!(!session_folder_might_match(
            "-source-repos-altro",
            "C:\\repos\\app"
        ));
    }

    #[test]
    fn estrae_provider_e_credential_pins_dalla_coda() {
        let tail = r#"
{"type":"credential_pin","provider":"anthropic","hash":"vecchio_hash_anthropic"}
{"type":"credential_pin","provider":"google-antigravity","hash":"hash_google"}
{"type":"message","message":{"role":"assistant","provider":"anthropic","model":"claude-opus-4-8"}}
{"type":"credential_pin","provider":"anthropic","hash":"ultimo_hash_anthropic"}
"#;
        let (provider_model, pins) = tail_providers_and_pins(tail, false);
        assert_eq!(
            provider_model,
            Some(("anthropic".to_string(), "claude-opus-4-8".to_string()))
        );
        // Vince l'ultimo hash in ordine cronologico per anthropic
        assert_eq!(
            pins.get("anthropic"),
            Some(&"ultimo_hash_anthropic".to_string())
        );
        assert_eq!(
            pins.get("google-antigravity"),
            Some(&"hash_google".to_string())
        );
        assert_eq!(pins.get("openai"), None);
    }

    #[test]
    fn estrae_credential_pins_da_file_completo() {
        let root = std::env::temp_dir().join(format!(
            "omp-studio-pins-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();

        let session_file = root.join("test_session.jsonl");
        let content = r#"{"type":"session","id":"test-123"}
riga_non_json_che_viene_ignorata
{"type":"credential_pin","provider":"anthropic","hash":"hash_iniziale"}
{"type":"message","message":{"role":"user","content":"ciao"}}
{"type":"credential_pin","provider":"anthropic","hash":"hash_finale"}
{"type":"credential_pin","provider":"google-antigravity","hash":"hash_google_1"}
"#;
        std::fs::write(&session_file, content).unwrap();

        let pins = extract_credential_pins_from_file(&session_file);
        assert_eq!(pins.get("anthropic"), Some(&"hash_finale".to_string()));
        assert_eq!(
            pins.get("google-antigravity"),
            Some(&"hash_google_1".to_string())
        );
        assert_eq!(pins.get("inesistente"), None);

        // File inesistente ritorna mappa vuota senza panico
        let vuoto = extract_credential_pins_from_file(&root.join("inesistente.jsonl"));
        assert!(vuoto.is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn localizza_file_di_sessione_per_id_o_stem() {
        let root = std::env::temp_dir().join(format!(
            "omp-studio-find-session-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let progetto = root.join("-progetto-test");
        std::fs::create_dir_all(&progetto).unwrap();

        let file_path =
            progetto.join("2026-09-03T11-43-37-905Z_01a06714-e5b1-72c7-a3ae-821a3ab0a29f.jsonl");
        std::fs::write(&file_path, "{}\n").unwrap();

        // 1. Ricerca tramite UUID esatto
        let trovato_uuid = find_session_file_in(&root, "01a06714-e5b1-72c7-a3ae-821a3ab0a29f");
        assert_eq!(trovato_uuid, Some(file_path.clone()));

        // 2. Ricerca tramite stem completo (con o senza .jsonl)
        let trovato_stem = find_session_file_in(
            &root,
            "2026-09-03T11-43-37-905Z_01a06714-e5b1-72c7-a3ae-821a3ab0a29f.jsonl",
        );
        assert_eq!(trovato_stem, Some(file_path.clone()));

        // 3. Ricerca tramite prefisso UUID
        let trovato_prefisso = find_session_file_in(&root, "01a06714");
        assert_eq!(trovato_prefisso, Some(file_path.clone()));

        // 4. Sessione inesistente o vuota
        assert_eq!(find_session_file_in(&root, "inesistente"), None);
        assert_eq!(find_session_file_in(&root, ""), None);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cache_versione_legata_a_binario_e_mtime() {
        let dir = std::env::temp_dir().join(format!(
            "omp-studio-omp-version-cache-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let bin = dir.join("omp-finto");
        std::fs::write(&bin, "v1").unwrap();

        set_cached_omp_version_for(&bin, "1.0.0".to_string());
        assert_eq!(get_cached_omp_version_for(&bin).as_deref(), Some("1.0.0"));
        // Un altro binario non eredita la versione.
        assert_eq!(get_cached_omp_version_for(&dir.join("altro-omp")), None);

        // Binario sostituito (nuovo mtime): la cache non vale piu'.
        std::fs::File::options()
            .write(true)
            .open(&bin)
            .unwrap()
            .set_modified(SystemTime::now() + Duration::from_secs(60))
            .unwrap();
        assert_eq!(get_cached_omp_version_for(&bin), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn session_folder_formato_ignoto_nel_dubbio_true() {
        // Nessuna codifica nota: non si puo' escludere.
        let progetto = "C:\\repos\\app";
        assert!(session_folder_might_match("cartella-qualsiasi", progetto));
        assert!(session_folder_might_match("home-corto", progetto));
        // Codifiche note che non corrispondono: si esclude.
        assert!(!session_folder_might_match("--D--altro--", progetto));
        let legacy = format!("home-altro-{}", "a".repeat(64));
        assert!(!session_folder_might_match(&legacy, progetto));
    }

    #[test]
    fn valida_target_reset_usage() {
        assert_eq!(
            validate_reset_target("openai-codex/5").as_deref(),
            Ok("openai-codex/5")
        );
        assert_eq!(
            validate_reset_target("  codex/12 ").as_deref(),
            Ok("openai-codex/12")
        );
        assert_eq!(
            validate_reset_target("anthropic/10").as_deref(),
            Ok("anthropic/10")
        );
        assert_eq!(
            validate_reset_target("Claude/0").as_deref(),
            Ok("anthropic/0")
        );

        // Rifiuta active (non supportato fuori sessione su CLI), provider ignoti e metacaratteri
        assert!(validate_reset_target("anthropic/active").is_err());
        assert!(validate_reset_target("google/5").is_err());
        assert!(validate_reset_target("openai-codex/5;rm").is_err());
        assert!(validate_reset_target("openai-codex/-1").is_err());
        assert!(validate_reset_target("openai-codex/").is_err());
        assert!(validate_reset_target("5").is_err());

        // Credito nominato (omp 19.8.10): maiuscole conservate, niente vuoti o metacaratteri
        assert_eq!(
            validate_reset_target("claude/10:Full-reset_2612").as_deref(),
            Ok("anthropic/10:Full-reset_2612")
        );
        assert!(validate_reset_target("anthropic/10:").is_err());
        assert!(validate_reset_target("anthropic/:full").is_err());
        assert!(validate_reset_target("anthropic/10:full;rm").is_err());
        assert!(validate_reset_target("anthropic/10:full reset").is_err());
    }

    #[test]
    fn target_reset_senza_credito_per_omp_vecchi() {
        let target = "anthropic/10:full-1";
        assert_eq!(reset_target_for_version(target, Some("19.8.9")), "anthropic/10");
        assert_eq!(reset_target_for_version(target, Some("19.8.10")), target);
        assert_eq!(reset_target_for_version(target, None), target);
        assert_eq!(
            reset_target_for_version("anthropic/10", Some("19.8.9")),
            "anthropic/10"
        );
    }

    #[test]
    fn interpreta_impostazioni_reset_da_yaml() {
        let vuoto = parse_reset_settings_yaml("");
        assert_eq!(vuoto["openai-codex"]["autoRedeem"], "unset");
        assert_eq!(vuoto["openai-codex"]["autoRedeemByWindow"]["5h"], "unset");
        assert_eq!(vuoto["openai-codex"]["autoRedeemByWindow"]["weekly"], "unset");
        assert_eq!(vuoto["openai-codex"]["salvageHorizonHours"], 12);
        assert_eq!(vuoto["anthropic"]["autoRedeem"], "unset");
        assert_eq!(vuoto["anthropic"]["autoRedeemByWindow"]["5h"], "unset");
        assert_eq!(vuoto["anthropic"]["autoRedeemByWindow"]["weekly"], "unset");
        assert_eq!(vuoto["anthropic"]["autoRedeemByWindow"]["fable"], "unset");

        let annidato = parse_reset_settings_yaml(
            "codexResets:\n  autoRedeem: yes\n  keepCredits: 1\n  salvageHorizonHours: 24\nclaudeResets:\n  autoRedeem: false\n",
        );
        assert_eq!(annidato["openai-codex"]["autoRedeem"], "yes");
        assert_eq!(annidato["openai-codex"]["autoRedeemByWindow"]["5h"], "yes");
        assert_eq!(annidato["openai-codex"]["autoRedeemByWindow"]["weekly"], "yes");
        assert_eq!(annidato["openai-codex"]["keepCredits"], 1);
        assert_eq!(annidato["openai-codex"]["salvageHorizonHours"], 24);
        assert_eq!(annidato["anthropic"]["autoRedeem"], "no");
        assert_eq!(annidato["anthropic"]["autoRedeemByWindow"]["5h"], "no");
        assert_eq!(annidato["anthropic"]["autoRedeemByWindow"]["weekly"], "no");
        assert_eq!(annidato["anthropic"]["autoRedeemByWindow"]["fable"], "unset");

        let puntato = parse_reset_settings_yaml(
            "\"codexResets.autoRedeem\": no\n\"claudeResets.autoRedeem\": true\n",
        );
        assert_eq!(puntato["openai-codex"]["autoRedeem"], "no");
        assert_eq!(puntato["openai-codex"]["autoRedeemByWindow"]["5h"], "no");
        assert_eq!(puntato["openai-codex"]["autoRedeemByWindow"]["weekly"], "no");
        assert_eq!(puntato["anthropic"]["autoRedeem"], "yes");
        assert_eq!(puntato["anthropic"]["autoRedeemByWindow"]["5h"], "yes");
        assert_eq!(puntato["anthropic"]["autoRedeemByWindow"]["weekly"], "yes");
        assert_eq!(puntato["anthropic"]["autoRedeemByWindow"]["fable"], "unset");

        let per_finestra = parse_reset_settings_yaml(
            "codexResets:\n  autoRedeem5h: yes\n  autoRedeemWeekly: no\nclaudeResets:\n  autoRedeem5h: no\n  autoRedeemWeekly: yes\n  autoRedeemFable: yes\n",
        );
        assert_eq!(per_finestra["openai-codex"]["autoRedeemByWindow"]["5h"], "yes");
        assert_eq!(per_finestra["openai-codex"]["autoRedeemByWindow"]["weekly"], "no");
        assert_eq!(per_finestra["openai-codex"]["autoRedeem"], "unset");
        assert_eq!(per_finestra["anthropic"]["autoRedeemByWindow"]["5h"], "no");
        assert_eq!(per_finestra["anthropic"]["autoRedeemByWindow"]["weekly"], "yes");
        assert_eq!(per_finestra["anthropic"]["autoRedeemByWindow"]["fable"], "yes");
        assert_eq!(per_finestra["anthropic"]["autoRedeem"], "unset");

        let per_finestra_puntato = parse_reset_settings_yaml(
            "\"codexResets.autoRedeem5h\": true\n\"codexResets.autoRedeemWeekly\": false\n\"claudeResets.autoRedeemFable\": true\n",
        );
        assert_eq!(per_finestra_puntato["openai-codex"]["autoRedeemByWindow"]["5h"], "yes");
        assert_eq!(per_finestra_puntato["openai-codex"]["autoRedeemByWindow"]["weekly"], "no");
        assert_eq!(per_finestra_puntato["anthropic"]["autoRedeemByWindow"]["fable"], "yes");
    }

    #[test]
    fn test_read_historical_session_cross_project_denial() {
        let temp_dir = std::env::temp_dir().join(format!("omp-test-cross-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);
        let session_file = temp_dir.join("test_session.jsonl");

        let content = "{\"type\":\"session\",\"version\":3,\"id\":\"s-100\",\"cwd\":\"/Users/dev/other-project\"}\n{\"type\":\"message\",\"id\":\"m1\",\"parentId\":null,\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"hello\"}]}}\n";
        std::fs::write(&session_file, content).unwrap();

        let res = read_session_messages_window(
            &session_file,
            "/Users/dev/my-project",
            "s-100",
            &[],
            None,
        );
        assert!(res.is_err());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_read_historical_session_branches() {
        let temp_dir = std::env::temp_dir().join(format!("omp-test-branch-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);
        let session_file = temp_dir.join("test_branch.jsonl");

        // Simula una sessione con una ramificazione (turn rigenerato):
        // m1 (root) -> m2a (abbandonata)
        //          \-> m2b (attiva) -> m3b (attiva, tip)
        let content = "{\"type\":\"session\",\"version\":3,\"id\":\"s-200\",\"cwd\":\"/Users/dev/my-project\"}\n{\"type\":\"message\",\"id\":\"m1\",\"parentId\":null,\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"start\"}]}}\n{\"type\":\"message\",\"id\":\"m2a\",\"parentId\":\"m1\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"abandoned reply\"}]}}\n{\"type\":\"message\",\"id\":\"m2b\",\"parentId\":\"m1\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"active reply\"}]}}\n{\"type\":\"message\",\"id\":\"m3b\",\"parentId\":\"m2b\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"followup\"}]}}\n";
        std::fs::write(&session_file, content).unwrap();

        let res = read_session_messages_window(
            &session_file,
            "/Users/dev/my-project",
            "s-200",
            &[],
            None,
        );
        assert!(res.is_ok());
        let messages = res.unwrap();
        assert_eq!(messages.len(), 3);
        assert_eq!(messages[0]["id"], "m1");
        assert_eq!(messages[1]["id"], "m2b");
        assert_eq!(messages[2]["id"], "m3b");
        assert!(!messages.iter().any(|m| m["id"] == "m2a"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_read_historical_session_authorized_worktree() {
        let temp_dir = std::env::temp_dir().join(format!("omp-test-wt-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);
        let session_file = temp_dir.join("test_wt.jsonl");

        let content = "{\"type\":\"session\",\"version\":3,\"id\":\"s-300\",\"cwd\":\"/Users/dev/my-project/.omp/worktrees/feat\"}\n{\"type\":\"message\",\"id\":\"m1\",\"parentId\":null,\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"worktree task\"}]}}\n";
        std::fs::write(&session_file, content).unwrap();

        let res = read_session_messages_window(
            &session_file,
            "/Users/dev/my-project",
            "s-300",
            &["/Users/dev/my-project/.omp/worktrees/feat".to_string()],
            None,
        );
        assert!(res.is_ok());
        let messages = res.unwrap();
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0]["id"], "m1");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn la_coda_del_transcript_e_un_suffisso_della_lettura_completa() {
        // PF-S1: la trascrizione provvisoria dalla coda del JSONL deve
        // contenere le stesse voci (stessi id) della trascrizione di omp, in
        // coda a quelle gia' lette per intero. Il caso di prova ha uno
        // strumento, una diramazione fuori dal ramo attivo e una compattazione.
        let temp_dir = std::env::temp_dir().join(format!("omp_tail_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);
        let file = temp_dir.join("s-tail.jsonl");
        let content = concat!(
            "{\"type\":\"session\",\"id\":\"s-tail\",\"cwd\":\"/repo/demo\"}\n",
            "{\"type\":\"message\",\"id\":\"m1\",\"parentId\":null,\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"uno\"}]}}\n",
            "{\"type\":\"message\",\"id\":\"m2\",\"parentId\":\"m1\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"due\"}],\"toolCalls\":[{\"id\":\"t1\",\"toolName\":\"bash\"}]}}\n",
            "{\"type\":\"message\",\"id\":\"m2b\",\"parentId\":\"m1\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"diramazione\"}]}}\n",
            "{\"type\":\"message\",\"id\":\"m3\",\"parentId\":\"m2\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"tre\"}]}}\n",
            "{\"type\":\"compaction\",\"id\":\"c1\",\"parentId\":\"m3\",\"summary\":\"riassunto\"}\n",
            "{\"type\":\"message\",\"id\":\"m4\",\"parentId\":\"c1\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"quattro\"}]}}\n",
        );
        std::fs::write(&file, content).unwrap();

        let full = read_session_messages_window(&file, "/repo/demo", "s-tail", &[], None).unwrap();
        // Ramo attivo: m1, m2 (con lo strumento), la compattazione e m4. La
        // diramazione m2b resta fuori.
        assert_eq!(full.len(), 5, "ramo attivo: {full:?}");
        let tail = read_session_messages_window(&file, "/repo/demo", "s-tail", &[], Some(2)).unwrap();
        assert_eq!(tail.len(), 2, "coda: {tail:?}");
        let full_ids: Vec<_> = full.iter().filter_map(|m| m.get("id").and_then(|i| i.as_str())).collect();
        let tail_ids: Vec<_> = tail.iter().filter_map(|m| m.get("id").and_then(|i| i.as_str())).collect();
        assert_eq!(tail_ids, full_ids[full_ids.len() - 2..].to_vec());
        assert_eq!(tail[tail.len() - 1], full[full.len() - 1]);
        // La diramazione fuori dal ramo attivo non entra in nessuna delle due.
        assert!(!full_ids.contains(&"m2b") && !tail_ids.contains(&"m2b"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn i_reset_si_invalidano_a_fine_turno_solo_con_riscatto_automatico() {
        let enabled = parse_reset_settings_yaml("claudeResets:\n  autoRedeem5h: yes\n");
        let disabled = parse_reset_settings_yaml("");
        assert!(should_invalidate_resets(true, Some(false), &enabled));
        assert!(!should_invalidate_resets(true, Some(false), &disabled));
        assert!(should_invalidate_resets(false, Some(true), &disabled));
        assert!(!should_invalidate_resets(false, Some(false), &enabled));
    }

    #[test]
    fn la_cache_di_quota_scade_si_invalida_e_scarta_letture_partite_prima() {
        // PF-Q2: il TTL e' quello del poll (90 s). Un valore piu' vecchio non si
        // serve; la fine di un turno lo scarta comunque.
        let value = serde_json::json!({ "reports": [] });
        *USAGE_CACHE.lock() = Some((Instant::now() - Duration::from_secs(91), value.clone()));
        assert!(cached_usage(USAGE_CACHE_TTL).is_none(), "91 s sono oltre il TTL");

        *USAGE_CACHE.lock() = Some((Instant::now(), value.clone()));
        assert!(cached_usage(USAGE_CACHE_TTL).is_some());

        invalidate_usage_cache();
        assert!(cached_usage(USAGE_CACHE_TTL).is_none());

        // Un solo test per la cache globale (i test girano in parallelo).
        // Lettura partita, turno finito (invalidazione) mentre il processo
        // gira, poi la lettura scrive in cache: il campione e' precedente al
        // turno e non deve servire chi ha chiesto dopo.
        let sampled_at = Instant::now();
        std::thread::sleep(Duration::from_millis(5));
        invalidate_usage_cache();
        *USAGE_CACHE.lock() = Some((sampled_at, serde_json::json!({ "vecchio": true })));
        assert!(cached_usage(USAGE_CACHE_TTL).is_none(), "campione precedente all'invalidazione");

        // Una lettura partita dopo l'invalidazione vale.
        let after = Instant::now();
        *USAGE_CACHE.lock() = Some((after, serde_json::json!({ "nuovo": true })));
        assert_eq!(cached_usage(USAGE_CACHE_TTL), Some(serde_json::json!({ "nuovo": true })));

        // `observe_usage` durante una lettura partita prima di un turno non
        // ripubblica con l'ora di completamento: resta timbrata all'inizio.
        let sampled_before_turn = Instant::now();
        std::thread::sleep(Duration::from_millis(5));
        invalidate_usage_cache();
        let previous = USAGE_SAMPLE_INSTANT.with(|cell| cell.replace(Some(sampled_before_turn)));
        store_observed_usage(serde_json::json!({ "vecchio": "observe" }));
        USAGE_SAMPLE_INSTANT.with(|cell| cell.set(previous));
        assert!(
            cached_usage(USAGE_CACHE_TTL).is_none(),
            "campione iniziato prima del turno scartato anche via observe_usage"
        );
        *USAGE_CACHE.lock() = None;
        *USAGE_INVALIDATED_AT.lock() = None;
    }

    #[test]
    fn la_lettura_completa_riporta_un_errore_utf8_invece_di_saltare() {
        // La lettura completa dello storico riporta gli errori di riga come
        // prima: un byte non UTF-8 a meta' file non diventa un transcript
        // troncato in silenzio.
        let temp_dir = std::env::temp_dir().join(format!("omp_utf8_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);
        let file = temp_dir.join("s-utf8.jsonl");
        let mut bytes = b"{\"type\":\"session\",\"id\":\"s-utf8\",\"cwd\":\"/repo/demo\"}\n".to_vec();
        bytes.extend_from_slice(b"{\"type\":\"message\",\"id\":\"m1\",\"parentId\":null,\"message\":{\"role\":\"user\",\"content\":\"ok\"}}\n");
        bytes.extend_from_slice(&[0xff, 0xfe, b'\n']);
        bytes.extend_from_slice(b"{\"type\":\"message\",\"id\":\"m2\",\"parentId\":\"m1\",\"message\":{\"role\":\"user\",\"content\":\"dopo\"}}\n");
        std::fs::write(&file, bytes).unwrap();

        let result = read_session_messages_window(&file, "/repo/demo", "s-utf8", &[], None);
        assert!(result.is_err(), "una riga non UTF-8 deve essere un errore: {result:?}");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
