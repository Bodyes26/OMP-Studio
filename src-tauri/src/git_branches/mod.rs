//! Comandi Git per ramo (registro `docs/requisiti/rami.md`).
//!
//! Un ramo e' l'identita' (pill), una cartella e' dove quel ramo e' in
//! checkout. Il modulo espone letture in blocco (una pill per ramo) e
//! mutazioni sempre guardate: nessun `--force`, nessuno stash, nessun prompt
//! su terminale (RAM-004, RAM-016).

pub mod commands;
pub mod panel;
pub(crate) mod diff;
pub(crate) mod error;
pub(crate) mod ops;
pub(crate) mod overview;
pub(crate) mod remote_ops;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};
use std::process::Output;
use std::time::Duration;

use crate::git_env;

pub(crate) use error::{output_detail, GitOpError, GitOpErrorCode};

/// Operazione Git in corso. Il contratto frontend usa il trattino per
/// `cherry-pick`, che `rename_all` non produrrebbe.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum GitOperation {
    #[serde(rename = "merge")]
    Merge,
    #[serde(rename = "rebase")]
    Rebase,
    #[serde(rename = "cherry-pick")]
    CherryPick,
    #[serde(rename = "revert")]
    Revert,
    #[serde(rename = "bisect")]
    Bisect,
}

/// Esegue git con l'ambiente pulito, in inglese, senza prompt di terminale.
pub(crate) fn git_command(cwd: &Path) -> std::process::Command {
    let mut command = git_env::command(cwd);
    git_env::english(&mut command);
    git_env::no_terminal_prompt(&mut command);
    command
}

fn capture(
    mut command: std::process::Command,
    timeout: Duration,
) -> Result<Output, GitOpError> {
    match crate::github::auth::capture_with_timeout(&mut command, timeout) {
        Ok(Some(output)) => Ok(output),
        Ok(None) => Err(GitOpError::timeout(crate::tr!(
            "Il comando Git non ha risposto in tempo",
            "The Git command did not respond in time"
        ))),
        Err(error) => Err(GitOpError::spawn(&error)),
    }
}

pub(crate) fn run_git(cwd: &Path, args: &[&str]) -> Result<Output, GitOpError> {
    let mut command = git_command(cwd);
    command.args(args);
    capture(command, git_env::LOCAL_HOOK_TIMEOUT)
}

/// Comando locale con scadenza esplicita (hook di commit/checkout).
pub(crate) fn run_git_with_timeout(
    cwd: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<Output, GitOpError> {
    let mut command = git_command(cwd);
    command.args(args);
    capture(command, timeout)
}

pub(crate) fn stdout_text(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).to_string()
}

/// Radice del repository che contiene il percorso del progetto. Il progetto
/// puo' stare in una sottocartella (RAM-016) e allora i percorsi vanno
/// riportati relativi alla sua cartella.
pub(crate) fn repo_root(project_path: &Path) -> Result<PathBuf, GitOpError> {
    let output = run_git(project_path, &["rev-parse", "--show-toplevel"])?;
    if !output.status.success() {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NotFound,
            crate::tr!(
                "La cartella non e' un repository git",
                "The folder is not a git repository"
            ),
            output_detail(&output),
        ));
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if value.is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::NotFound,
            crate::tr!(
                "La cartella non e' un repository git",
                "The folder is not a git repository"
            ),
        ));
    }
    Ok(PathBuf::from(value))
}

pub(crate) fn git_dir(cwd: &Path) -> Result<PathBuf, GitOpError> {
    let output = run_git(cwd, &["rev-parse", "--absolute-git-dir"])?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!("Repository non leggibile", "Repository not readable"),
            &output,
        ));
    }
    Ok(PathBuf::from(
        String::from_utf8_lossy(&output.stdout).trim(),
    ))
}

pub(crate) fn has_head(cwd: &Path) -> bool {
    run_git(cwd, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
        .map(|output| output.status.success())
        .unwrap_or(false)
}

pub(crate) fn rev_parse(cwd: &Path, rev: &str) -> Option<String> {
    let output = run_git(cwd, &["rev-parse", "--verify", "--quiet", rev]).ok()?;
    if !output.status.success() {
        return None;
    }
    let value = stdout_text(&output).trim().to_string();
    (!value.is_empty()).then_some(value)
}

pub(crate) fn ref_exists(cwd: &Path, reference: &str) -> bool {
    run_git(cwd, &["show-ref", "--verify", "--quiet", reference])
        .map(|output| output.status.success())
        .unwrap_or(false)
}

pub(crate) fn ensure_branch_exists(root: &Path, branch: &str) -> Result<(), GitOpError> {
    if ref_exists(root, &format!("refs/heads/{branch}")) {
        return Ok(());
    }
    Err(GitOpError::with_detail(
        GitOpErrorCode::NotFound,
        crate::tr!("Il ramo non esiste", "The branch does not exist"),
        branch.to_string(),
    ))
}

pub(crate) fn current_branch(cwd: &Path) -> Option<String> {
    let output = run_git(cwd, &["symbolic-ref", "--quiet", "--short", "HEAD"]).ok()?;
    if !output.status.success() {
        return None;
    }
    let value = stdout_text(&output).trim().to_string();
    (!value.is_empty()).then_some(value)
}

/// Direttorio git del checkout che contiene `cwd`; per un worktree e' la sua
/// cartella in `.git/worktrees/<nome>`, dove git scrive MERGE_HEAD e i rebase.
pub(crate) fn operation_at(git_dir: &Path) -> Option<GitOperation> {
    if git_dir.join("rebase-merge").is_dir() || git_dir.join("rebase-apply").is_dir() {
        return Some(GitOperation::Rebase);
    }
    if git_dir.join("MERGE_HEAD").exists() {
        return Some(GitOperation::Merge);
    }
    // `git merge --squash` non crea MERGE_HEAD: lascia SQUASH_MSG finche' il
    // commit non lo consuma. Senza questo caso un conflitto di squash
    // sembrerebbe un semplice albero sporco, senza «Continua»/«Annulla».
    if git_dir.join("SQUASH_MSG").exists() {
        return Some(GitOperation::Merge);
    }
    if git_dir.join("CHERRY_PICK_HEAD").exists() {
        return Some(GitOperation::CherryPick);
    }
    if git_dir.join("REVERT_HEAD").exists() {
        return Some(GitOperation::Revert);
    }
    if git_dir.join("BISECT_LOG").exists() {
        return Some(GitOperation::Bisect);
    }
    None
}

pub(crate) fn operation_in(cwd: &Path) -> Option<GitOperation> {
    git_dir(cwd).ok().and_then(|dir| operation_at(&dir))
}

pub(crate) fn conflict_paths(cwd: &Path) -> Result<Vec<String>, GitOpError> {
    let output = run_git(
        cwd,
        &["diff", "--no-relative", "--name-only", "--diff-filter=U", "-z"],
    )?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Impossibile leggere i file in conflitto",
                "Cannot read the conflicted files"
            ),
            &output,
        ));
    }
    Ok(output
        .stdout
        .split(|byte| *byte == 0)
        .map(|raw| String::from_utf8_lossy(raw).to_string())
        .filter(|path| !path.is_empty())
        .collect())
}

pub(crate) fn is_ancestor(cwd: &Path, ancestor: &str, descendant: &str) -> Result<bool, GitOpError> {
    let output = run_git(
        cwd,
        &["merge-base", "--is-ancestor", ancestor, descendant],
    )?;
    if output.status.success() {
        return Ok(true);
    }
    if output.status.code() == Some(1) {
        return Ok(false);
    }
    Err(GitOpError::output(
        crate::tr!(
            "Impossibile confrontare i commit",
            "Cannot compare the commits"
        ),
        &output,
    ))
}

pub(crate) fn porcelain_status(cwd: &Path, untracked: bool) -> Result<Vec<String>, GitOpError> {
    let args: &[&str] = if untracked {
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"]
    } else {
        &["status", "--porcelain=v1", "-z", "--untracked-files=no"]
    };
    let output = run_git(cwd, args)?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Impossibile leggere lo stato del checkout",
                "Cannot read the checkout status"
            ),
            &output,
        ));
    }
    // `-z` separa i record con NUL; una rinomina occupa due record (stato,
    // percorso nuovo, percorso vecchio). Per la guardia contano solo i percorsi
    // nuovi, quindi si tiene il primo di ogni record.
    Ok(output
        .stdout
        .split(|byte| *byte == 0)
        .map(|raw| String::from_utf8_lossy(raw).to_string())
        .filter(|entry| entry.len() > 3)
        .collect())
}

#[derive(Clone, Debug)]
pub(crate) struct WorktreeEntry {
    pub path: PathBuf,
    pub branch: Option<String>,
    pub detached: bool,
    pub locked: Option<String>,
    pub prunable: Option<String>,
}

/// Legge `git worktree list --porcelain`: con `-z` i campi sono separati da
/// NUL, senza `-z` da righe; un campo vuoto chiude il record.
fn parse_worktree_entries(stdout: &[u8], nul: bool) -> Vec<WorktreeEntry> {
    let mut entries: Vec<WorktreeEntry> = Vec::new();
    let mut current: Option<WorktreeEntry> = None;
    let fields: Vec<&[u8]> = if nul {
        stdout.split(|byte| *byte == 0).collect()
    } else {
        stdout.split(|byte| *byte == b'\n').collect()
    };
    for raw in fields {
        let field = if nul {
            raw
        } else {
            raw.strip_suffix(b"\r").unwrap_or(raw)
        };
        if field.is_empty() {
            if let Some(entry) = current.take() {
                entries.push(entry);
            }
            continue;
        }
        if let Some(rest) = field.strip_prefix(b"worktree ") {
            if let Some(entry) = current.take() {
                entries.push(entry);
            }
            current = Some(WorktreeEntry {
                path: PathBuf::from(String::from_utf8_lossy(rest).to_string()),
                branch: None,
                detached: false,
                locked: None,
                prunable: None,
            });
            continue;
        }
        let Some(entry) = current.as_mut() else {
            continue;
        };
        let line = String::from_utf8_lossy(field);
        let line = line.trim_end_matches(['\r', '\n']);
        if line == "detached" {
            entry.detached = true;
        } else if let Some(rest) = line.strip_prefix("branch refs/heads/") {
            entry.branch = Some(rest.to_string());
        } else if let Some(rest) = line.strip_prefix("locked") {
            entry.locked = Some(rest.trim().to_string());
        } else if let Some(rest) = line.strip_prefix("prunable") {
            entry.prunable = Some(rest.trim().to_string());
        }
    }
    if let Some(entry) = current.take() {
        entries.push(entry);
    }
    entries
}

/// Prima voce di `git worktree list`: la copia principale del clone.
pub(crate) fn worktrees(cwd: &Path) -> Result<Vec<WorktreeEntry>, GitOpError> {
    // `-z` esiste da Git 2.36: sui Git precedenti si ripiega sulle righe.
    let output = run_git(cwd, &["worktree", "list", "--porcelain", "-z"])?;
    if output.status.success() {
        return Ok(parse_worktree_entries(&output.stdout, true));
    }
    let fallback = run_git(cwd, &["worktree", "list", "--porcelain"])?;
    if !fallback.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Impossibile leggere i worktree del repository",
                "Cannot read the repository worktrees"
            ),
            &fallback,
        ));
    }
    Ok(parse_worktree_entries(&fallback.stdout, false))
}

/// Aggiunge alle esclusioni l'altra estremita' di una rinomina: escludere
/// `b.txt` dopo `git mv a.txt b.txt` deve escludere anche `a.txt`, altrimenti
/// diff e commit registrano la cancellazione del vecchio percorso.
pub(crate) fn expand_rename_excludes(root: &Path, excluded: &[String]) -> Vec<String> {
    let mut expanded = excluded.to_vec();
    if excluded.is_empty() {
        return expanded;
    }
    let output = match run_git(root, &["diff", "HEAD", "-M", "--name-status", "-z"]) {
        Ok(output) if output.status.success() => output,
        _ => return expanded,
    };
    let mut parts = output.stdout.split(|byte| *byte == 0);
    let mut renames: Vec<(String, String)> = Vec::new();
    while let Some(status) = parts.next() {
        if status.is_empty() {
            continue;
        }
        let kind = String::from_utf8_lossy(status).chars().next().unwrap_or(' ');
        let Some(first) = parts.next() else {
            break;
        };
        let first = String::from_utf8_lossy(first).replace('\\', "/");
        if kind == 'R' || kind == 'C' {
            let Some(second) = parts.next() else {
                break;
            };
            let second = String::from_utf8_lossy(second).replace('\\', "/");
            if kind == 'R' && !first.is_empty() && !second.is_empty() {
                renames.push((first, second));
            }
            continue;
        }
    }
    let mut changed = true;
    while changed {
        changed = false;
        for (old, new) in &renames {
            let has_old = expanded.iter().any(|path| path == old);
            let has_new = expanded.iter().any(|path| path == new);
            if has_old && !has_new {
                expanded.push(new.clone());
                changed = true;
            } else if has_new && !has_old {
                expanded.push(old.clone());
                changed = true;
            }
        }
    }
    expanded
}

pub(crate) fn path_string(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    text.strip_prefix(r"\\?\UNC\")
        .map(|rest| format!(r"\\{rest}"))
        .or_else(|| text.strip_prefix(r"\\?\").map(str::to_string))
        .unwrap_or(text)
}

pub(crate) fn same_path(a: &Path, b: &Path) -> bool {
    let left = a.canonicalize().unwrap_or_else(|_| a.to_path_buf());
    let right = b.canonicalize().unwrap_or_else(|_| b.to_path_buf());
    if left == right {
        return true;
    }
    // Su Windows e macOS il filesystem non distingue le maiuscole.
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        let normalize = |path: &Path| {
            path_string(path)
                .replace('\\', "/")
                .to_lowercase()
        };
        normalize(&left) == normalize(&right)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        false
    }
}

/// Percorso del progetto dentro il repository ('' se coincide con la radice).
///
/// PERF-020: i due percorsi si risolvono con `canonicalize`, che risolve anche
/// maiuscole e link come fa git; cosi' non serve un processo. Il vecchio
/// `rev-parse --show-prefix` resta il ripiego.
pub(crate) fn project_subpath(root: &Path, project_path: &Path) -> String {
    if let (Ok(root_real), Ok(project_real)) = (root.canonicalize(), project_path.canonicalize()) {
        if let Ok(relative) = project_real.strip_prefix(&root_real) {
            return relative
                .components()
                .map(|component| component.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/");
        }
    }
    if let Ok(output) = run_git(project_path, &["rev-parse", "--show-prefix"]) {
        if output.status.success() {
            let value = stdout_text(&output);
            let trimmed = value.trim().trim_end_matches('/').trim_end_matches('\\');
            return trimmed.to_string();
        }
    }
    let root_canonical = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let project_canonical = project_path
        .canonicalize()
        .unwrap_or_else(|_| project_path.to_path_buf());
    match project_canonical.strip_prefix(&root_canonical) {
        Ok(relative) => relative
            .components()
            .map(|component| component.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/"),
        Err(_) => String::new(),
    }
}

/// Percorso relativo al repository -> relativo al progetto. `outside` e' vero
/// quando il file sta fuori dalla sottocartella aperta (RAM-008).
pub(crate) fn project_relative(repo_relative: &str, subpath: &str) -> (String, bool) {
    let normalized = repo_relative.replace('\\', "/");
    if subpath.is_empty() {
        return (normalized, false);
    }
    let prefix = format!("{subpath}/");
    match normalized.strip_prefix(&prefix) {
        Some(rest) => (rest.to_string(), false),
        None => (normalized, true),
    }
}

/// Esegue git e pretende il successo, riportando stdout/stderr nel dettaglio.
pub(crate) fn require_success(
    output: Output,
    message_it: &str,
    message_en: &str,
) -> Result<Output, GitOpError> {
    if output.status.success() {
        return Ok(output);
    }
    Err(GitOpError::output(crate::tr!(message_it, message_en), &output))
}

/// Configurazione Studio del ramo, letta dalla config locale del clone.
#[derive(Clone, Debug, Default)]
pub(crate) struct StudioConfig {
    pub managed: bool,
    pub adopted: bool,
    pub lane_id: Option<String>,
    pub base_commit: Option<String>,
    pub target_branch: Option<String>,
    /// Override della base scelto dall'utente (RAM-007).
    pub base_ref: Option<String>,
    /// Ricevuta di integrazione (squash/merge registrato da Studio).
    pub integrated_commit: Option<String>,
    pub integrated_source: Option<String>,
    /// Target reale della ricevuta, distinto dal target registrato della corsia.
    pub integrated_target: Option<String>,
}

/// Tutte le chiavi `branch.<nome>.ompStudio*` in un solo processo: con 300
/// rami non si puo' lanciare un `git config` per ramo.
pub(crate) fn studio_config(root: &Path) -> Result<std::collections::HashMap<String, StudioConfig>, GitOpError> {
    let output = run_git(
        root,
        &[
            "config",
            "--local",
            "-z",
            "--get-regexp",
            r"^branch\..*\.ompstudio",
        ],
    )?;
    let mut map: std::collections::HashMap<String, StudioConfig> = std::collections::HashMap::new();
    if output.status.code() == Some(1) || !output.status.success() {
        // Nessuna chiave configurata: non e' un errore, e' il caso normale.
        return Ok(map);
    }
    for raw in output.stdout.split(|byte| *byte == 0) {
        let text = String::from_utf8_lossy(raw);
        let (key, value) = text.split_once('\n').unwrap_or((text.as_ref(), ""));
        let Some((branch, variable)) = key
            .strip_prefix("branch.")
            .and_then(|rest| rest.rsplit_once('.'))
        else {
            continue;
        };
        let value = value.trim().to_string();
        let entry = map.entry(branch.to_string()).or_default();
        // Con piu' valori vince l'ultimo, come `git config --get`.
        match variable.to_ascii_lowercase().as_str() {
            "ompstudiomanaged" => entry.managed = value.eq_ignore_ascii_case("true"),
            "ompstudioadopted" => entry.adopted = value.eq_ignore_ascii_case("true"),
            "ompstudiolaneid" => entry.lane_id = Some(value),
            "ompstudiobasecommit" => entry.base_commit = Some(value),
            "ompstudiotargetbranch" => entry.target_branch = Some(value),
            "ompstudiobaseref" => entry.base_ref = Some(value),
            "ompstudiointegratedcommit" => entry.integrated_commit = Some(value),
            "ompstudiointegratedsource" => entry.integrated_source = Some(value),
            "ompstudiointegratedtarget" => entry.integrated_target = Some(value),
            _ => {}
        }
    }
    Ok(map)
}

/// Vero se il processo `pid` (shell di un terminale) ha figli vivi: un
/// terminale aperto ma inattivo non deve impedire il checkout, un dev server
/// avviato dentro si' (RAM-004).
#[cfg(not(target_os = "windows"))]
pub(crate) fn process_has_live_children(pid: Option<u32>) -> bool {
    let Some(pid) = pid else {
        return false;
    };
    let output = std::process::Command::new("ps")
        .args(["-A", "-o", "pid=,ppid=,stat="])
        .output();
    let Ok(output) = output else {
        return true;
    };
    if !output.status.success() {
        return true;
    }
    let wanted = pid.to_string();
    String::from_utf8_lossy(&output.stdout).lines().any(|line| {
        let mut fields = line.split_whitespace();
        let _own = fields.next();
        let parent = fields.next();
        let state = fields.next();
        parent == Some(wanted.as_str()) && state.is_some_and(|state| !state.starts_with('Z'))
    })
}

#[cfg(target_os = "windows")]
pub(crate) fn process_has_live_children(pid: Option<u32>) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    let Some(pid) = pid else {
        return false;
    };
    // Istantanea dei processi in-process: `wmic` non esiste piu' su Windows 11
    // recente e PowerShell e' vietato sulla workstation (AGENTS.md).
    // SAFETY: chiamate Win32 con struttura inizializzata e handle chiuso.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            // Elenco non leggibile: prudenza, il terminale conta come occupato.
            return true;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut busy = false;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            if entry.th32ParentProcessID == pid {
                let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase();
                // Helper permanenti di shell e terminale: non sono lavoro dell'utente.
                if !["conhost", "openconsole", "gitstatusd", "winpty", "gpg-agent"]
                    .iter()
                    .any(|helper| name.contains(helper))
                {
                    busy = true;
                    break;
                }
            }
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
        busy
    }
}

/// Terminale con un comando in primo piano.
///
/// Su Unix conta il process group in foreground (`tpgid` diverso dal gruppo
/// della shell): un `gitstatusd` o un helper async in background tiene un figlio
/// vivo per sempre e non deve obbligare al worktree a ogni clic.
#[cfg(not(target_os = "windows"))]
pub(crate) fn terminal_foreground_busy(pid: Option<u32>) -> bool {
    let Some(pid) = pid else {
        return false;
    };
    let output = std::process::Command::new("ps")
        .args(["-A", "-o", "pid=,pgid=,tpgid=,stat="])
        .output();
    let Ok(output) = output else {
        return true;
    };
    if !output.status.success() {
        return process_has_live_children(Some(pid));
    }
    let wanted = pid.to_string();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let mut fields = line.split_whitespace();
        let (Some(own), Some(pgid), Some(tpgid), Some(state)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        if own != wanted {
            continue;
        }
        if state.starts_with('Z') {
            return false;
        }
        if let (Ok(pgid), Ok(tpgid)) = (pgid.parse::<i64>(), tpgid.parse::<i64>()) {
            // tpgid -1: nessun terminale di controllo.
            if tpgid > 0 && tpgid != pgid {
                return true;
            }
        }
    }
    // PID non piu' presente: il registro lo potera' da solo.
    false
}

/// Windows non ha `tpgid`: un comando in primo piano e' un figlio vivo, con
/// gli stessi helper di background esclusi da `process_has_live_children`.
#[cfg(target_os = "windows")]
pub(crate) fn terminal_foreground_busy(pid: Option<u32>) -> bool {
    process_has_live_children(pid)
}

/// Processi registrati vivi dentro la copia principale che impediscono un
/// checkout (RAM-004).
pub(crate) fn blocking_processes(primary_root: &Path) -> Vec<String> {
    crate::process_tree::lane_processes_under(primary_root)
        .into_iter()
        .filter(|process| match process.kind {
            // Un terminale blocca solo se sta eseguendo qualcosa in primo piano.
            crate::process_tree::LaneProcessKind::Terminal => {
                terminal_foreground_busy(process.pid)
            }
            // Un agente fermo non scrive nel checkout: blocca solo mentre ha
            // comandi figli vivi (il turno in corso).
            crate::process_tree::LaneProcessKind::Agent => {
                process_has_live_children(process.pid)
            }
        })
        .map(|process| {
            let label = process.label.trim().to_string();
            let lane = process.lane_id.trim().to_string();
            if label.is_empty() {
                lane
            } else {
                format!("{label} ({lane})")
            }
        })
        .collect()
}

/// Scrive il messaggio su un file temporaneo: `git commit -F -` avrebbe
/// bisogno di stdin, ma `capture_with_timeout` lo chiude di proposito.
pub(crate) struct TempMessageFile {
    path: PathBuf,
}

impl TempMessageFile {
    pub fn write(message: &str) -> Result<Self, GitOpError> {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "omp-studio-msg-{}-{unique}.txt",
            std::process::id()
        ));
        std::fs::write(&path, message.as_bytes()).map_err(|error| {
            GitOpError::with_detail(
                GitOpErrorCode::Git,
                crate::tr!(
                    "Impossibile preparare il messaggio di commit",
                    "Cannot prepare the commit message"
                ),
                error.to_string(),
            )
        })?;
        Ok(Self { path })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempMessageFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}
