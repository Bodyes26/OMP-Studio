use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Output};
use std::sync::{LazyLock, Mutex};
use tauri::command;

const WORKTREE_PREFIX: &str = ".omp-wt-";
const LANE_BRANCH_PREFIX: &str = "omp/lane-";

static WORKTREE_MUTATION_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

/// Chiave della config del branch di corsia con i file copiati via allowlist:
/// copie locali (Parametri.ini, .env) che non devono finire nei commit della
/// corsia ne' rendere "sporca" la sua rimozione.
const ALLOWLIST_KEY: &str = "ompStudioAllowlist";

/// Serializza le mutazioni dei worktree. Un panic in un'operazione precedente
/// avvelena il mutex ma non lo stato Git, che ogni operazione rilegge da capo:
/// si recupera il lock invece di bloccare corsie e integrazioni fino al riavvio.
/// Errore comune ai comandi rifiutati perche' un'automazione sta usando il progetto.
fn project_locked_error(project_path: &str) -> WorktreeError {
    WorktreeError::new(
        WorktreeErrorCode::WorktreeLocked,
        crate::tr!(
            format!(
                "Operazione non consentita: il progetto '{}' e' attualmente occupato da un'automazione attiva (AUT-042)",
                project_path
            ),
            format!(
                "Operation not allowed: project '{}' is currently busy with a running automation (AUT-042)",
                project_path
            )
        ),
    )
}

/// Come `project_locked_error`, per il percorso che puo' essere un worktree.
fn project_or_worktree_locked_error() -> WorktreeError {
    WorktreeError::new(
        WorktreeErrorCode::WorktreeLocked,
        crate::tr!(
            "Operazione non consentita: il progetto o worktree e' attualmente occupato da un'automazione attiva (AUT-042)",
            "Operation not allowed: the project or worktree is currently busy with a running automation (AUT-042)"
        ),
    )
}

fn worktree_mutation_lock() -> std::sync::MutexGuard<'static, ()> {
    WORKTREE_MUTATION_LOCK
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
}

/// Versione di Git installata `(major, minor, patch)`, letta una sola volta
/// per esecuzione. `None` se Git manca o stampa una versione illeggibile.
pub fn git_version() -> Option<(u32, u32, u32)> {
    static VERSION: std::sync::OnceLock<Option<(u32, u32, u32)>> = std::sync::OnceLock::new();
    *VERSION.get_or_init(|| {
        let mut command = Command::new("git");
        command.arg("--version");
        crate::git_env::sanitize(&mut command);
        let output = command.output().ok()?;
        if !output.status.success() {
            return None;
        }
        parse_git_version(&String::from_utf8_lossy(&output.stdout))
    })
}

/// `git version 2.43.0`, `git version 2.45.1.windows.1`,
/// `git version 2.39.3 (Apple Git-146)`: contano solo i primi tre numeri.
fn parse_git_version(text: &str) -> Option<(u32, u32, u32)> {
    let version = text.trim().strip_prefix("git version ")?;
    let mut numbers = version
        .split(|c: char| c == '.' || c.is_whitespace())
        .map(|part| part.parse::<u32>().ok());
    let major = numbers.next()??;
    let minor = numbers.next()??;
    let patch = numbers.next().flatten().unwrap_or(0);
    Some((major, minor, patch))
}

mod lane_closure;
mod lane_integrate;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WorktreeErrorCode {
    InvalidPath,
    PathTraversal,
    NotGitRepository,
    GitUnavailable,
    NoCommits,
    DetachedHead,
    InvalidBaseCommit,
    InvalidTargetBranch,
    InvalidLaneId,
    PathCollision,
    BranchCollision,
    MissingProjectSubpath,
    UnmanagedWorktree,
    UnsafeWorktreePath,
    ProcessesActive,
    DirtyWorktree,
    /// File ignorati che la rimozione cancellerebbe e che non sono copie
    /// locali dell'allowlist ne' output rigenerabili.
    IgnoredFiles,
    TargetDirty,
    TargetMoved,
    CheckoutMismatch,
    ConflictsPresent,
    /// Merge, rebase, cherry-pick, revert o bisect gia' in corso: la pipeline
    /// non sovrascrive il lavoro dell'utente.
    OperationInProgress,
    LaneDivergedAfterIntegrate,
    MessageInvalid,
    ConfirmationRequired,
    CheckoutSyncFailed,
    WorktreeLocked,
    WorktreeInUse,
    GitCommandFailed,
    MetadataCleanupFailed,
    GitTooOld,
    Internal,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeError {
    pub code: WorktreeErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl WorktreeError {
    fn new(code: WorktreeErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            detail: None,
        }
    }

    fn with_detail(
        code: WorktreeErrorCode,
        message: impl Into<String>,
        detail: impl Into<String>,
    ) -> Self {
        let detail = detail.into();
        Self {
            code,
            message: message.into(),
            detail: (!detail.is_empty()).then_some(detail),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RepositoryHeadState {
    Attached,
    Detached,
    Unborn,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryInspection {
    pub repository_root: String,
    pub opened_path: String,
    pub relative_subpath: String,
    pub worktree_parent: String,
    pub repository_name: String,
    pub head_state: RepositoryHeadState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head_commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_branch: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub worktree_path: String,
    pub workspace_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    pub detached: bool,
    pub is_current: bool,
    pub managed_by_studio: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lane_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locked_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prunable_reason: Option<String>,
    #[serde(default)]
    pub adopted: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BranchKind {
    Local,
    Remote,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchEntry {
    pub name: String,
    pub kind: BranchKind,
    pub checked_out_path: Option<String>,
    pub is_primary_checkout: bool,
    pub managed_lane_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchListOutcome {
    pub primary_branch: String,
    pub branches: Vec<BranchEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListBranchesArgs {
    pub project_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AttachWorktreeArgs {
    pub project_path: String,
    pub branch: String,
    pub lane_id: String,
    pub kind: BranchKind,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InspectWorktreeArgs {
    pub project_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateWorktreeArgs {
    pub project_path: String,
    pub lane_id: String,
    pub base_commit: String,
    pub target_branch: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListWorktreesArgs {
    pub project_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoveWorktreeArgs {
    pub project_path: String,
    pub worktree_path: String,
    /// Arresta prima i processi che Studio ha avviato dentro il worktree.
    /// Senza questo consenso esplicito la rimozione viene rifiutata: e' la
    /// scelta "Arresta processi e rimuovi" dell'interfaccia, mai un default.
    #[serde(default)]
    pub stop_processes: bool,
    /// Consenso esplicito a eliminare i file ignorati elencati da un rifiuto
    /// `IgnoredFiles`: un peer che non conosce il campo lo lascia falso.
    #[serde(default)]
    pub discard_ignored: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCommitInfo {
    pub hash: String,
    pub short: String,
    pub author: String,
    pub time: i64,
    pub subject: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFileDiff {
    pub path: String,
    pub status: String,
    pub additions: u64,
    pub deletions: u64,
    pub is_untracked: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeReviewInspection {
    pub target_branch: String,
    pub target_sha: String,
    pub base_sha: String,
    pub current_sha: String,
    pub drift_ahead: u32,
    pub drift_behind: u32,
    pub is_target_dirty: bool,
    pub target_dirty_files: Vec<String>,
    pub is_lane_dirty: bool,
    pub lane_dirty_files: Vec<String>,
    pub is_target_checked_out: bool,
    pub has_unresolved_conflicts: bool,
    pub commits: Vec<ReviewCommitInfo>,
    pub files: Vec<ReviewFileDiff>,
    pub total_additions: u64,
    pub total_deletions: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorktreeReviewInspectArgs {
    pub project_path: String,
    pub worktree_path: String,
    #[serde(default)]
    pub target_branch: Option<String>,
}

#[derive(Clone, Debug)]
pub(crate) struct RepositoryContext {
    pub(crate) opened_path: PathBuf,
    pub(crate) repository_root: PathBuf,
    pub(crate) relative_subpath: PathBuf,
    pub(crate) parent: PathBuf,
    pub(crate) repository_name: String,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct PorcelainWorktree {
    pub(crate) path: PathBuf,
    pub(crate) commit: Option<String>,
    pub(crate) branch: Option<String>,
    pub(crate) detached: bool,
    pub(crate) locked_reason: Option<String>,
    pub(crate) prunable_reason: Option<String>,
}

fn git_args(args: &[&str]) -> Vec<OsString> {
    args.iter().map(OsString::from).collect()
}

fn run_git(cwd: &Path, args: &[OsString]) -> Result<Output, WorktreeError> {
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    // `git_env` toglie gli override ereditati (`GIT_DIR` e simili) e nasconde la
    // console su Windows: senza, un hook o un terminale che lancia Studio
    // facevano scrivere ogni comando nel repository sbagliato (P0-1).
    let mut command = crate::git_env::command(cwd);
    command.args(args);
    // Senza TTY git aspetterebbe per sempre credenziali che nessuno puo'
    // inserire; le catture di output non hanno un terminale.
    crate::git_env::no_terminal_prompt(&mut command);
    command.output().map_err(|error| {
        WorktreeError::with_detail(
            WorktreeErrorCode::GitUnavailable,
            crate::tr!("Git non e' disponibile", "Git is not available"),
            error.to_string(),
        )
    })
}

/// Come `run_git`, ma con la scadenza dei comandi che possono eseguire un hook
/// dell'utente (`worktree add`, `checkout`): un hook appeso non deve tenere il
/// lock globale delle mutazioni worktree all'infinito (P0-3).
fn run_git_with_timeout(cwd: &Path, args: &[OsString]) -> Result<Output, WorktreeError> {
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut command = crate::git_env::command(cwd);
    command.args(args);
    crate::git_env::no_terminal_prompt(&mut command);
    let timeout = crate::git_env::LOCAL_HOOK_TIMEOUT;
    match crate::github::auth::capture_with_timeout(&mut command, timeout) {
        Ok(Some(output)) => Ok(output),
        Ok(None) => Err(WorktreeError::new(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!(
                format!(
                    "Git non ha risposto entro {} secondi: un hook del repository o una richiesta di credenziali e' rimasto appeso",
                    timeout.as_secs()
                ),
                format!(
                    "Git did not answer within {} seconds: a repository hook or a credential request was stuck",
                    timeout.as_secs()
                )
            ),
        )),
        Err(error) => Err(WorktreeError::with_detail(
            WorktreeErrorCode::GitUnavailable,
            crate::tr!("Git non e' disponibile", "Git is not available"),
            error.to_string(),
        )),
    }
}

fn output_detail(output: &Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !stderr.is_empty() {
        return stderr;
    }
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn require_git(
    cwd: &Path,
    args: &[OsString],
    code: WorktreeErrorCode,
    message: impl Into<String>,
) -> Result<Output, WorktreeError> {
    reject_failed(run_git(cwd, args)?, code, message)
}

/// Variante con scadenza per i comandi che eseguono hook dell'utente.
fn require_git_with_timeout(
    cwd: &Path,
    args: &[OsString],
    code: WorktreeErrorCode,
    message: impl Into<String>,
) -> Result<Output, WorktreeError> {
    reject_failed(run_git_with_timeout(cwd, args)?, code, message)
}

fn reject_failed(
    output: Output,
    code: WorktreeErrorCode,
    message: impl Into<String>,
) -> Result<Output, WorktreeError> {
    if output.status.success() {
        Ok(output)
    } else {
        Err(WorktreeError::with_detail(
            code,
            message,
            output_detail(&output),
        ))
    }
}

fn path_string(path: &Path) -> Result<String, WorktreeError> {
    let raw = path.to_str().ok_or_else(|| {
        WorktreeError::new(
            WorktreeErrorCode::InvalidPath,
            crate::tr!("Il percorso contiene caratteri non rappresentabili", "The path contains characters that cannot be represented"),
        )
    })?;

    #[cfg(target_os = "windows")]
    {
        if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
            return Ok(format!(r"\\{}", rest));
        }
        if let Some(rest) = raw.strip_prefix(r"\\?\") {
            return Ok(rest.to_string());
        }
    }

    Ok(raw.to_string())
}

fn git_path_arg(path: &Path) -> OsString {
    #[cfg(target_os = "windows")]
    {
        path_string(path)
            .map(OsString::from)
            .unwrap_or_else(|_| path.as_os_str().to_owned())
    }
    #[cfg(not(target_os = "windows"))]
    {
        path.as_os_str().to_owned()
    }
}

fn same_path(left: &Path, right: &Path) -> bool {
    // Prima si risolvono link e forme alternative (`/tmp` contro
    // `/private/tmp` su macOS): un worktree elencato da Git con una forma
    // diversa da quella registrata da Studio sembrava sparito e apertura e
    // chiusura rifiutavano la cartella giusta.
    if left == right {
        return true;
    }
    // Anche macOS puo' usare un volume case-sensitive. Non unificare due
    // cartelle diverse abbassando il case prima di una rimozione.
    matches!((left.canonicalize(), right.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// Un rifiuto di scrittura nella cartella di destinazione e' quasi sempre un
/// problema di autorizzazioni (genitore in sola lettura, sandbox macOS, volume
/// di rete): il dettaglio di git da solo non dice quale cartella concedere.
/// Il codice resta quello di git, cambia il messaggio.
fn explain_destination_failure(error: WorktreeError, destination: &Path) -> WorktreeError {
    let detail = error.detail.clone().unwrap_or_default().to_ascii_lowercase();
    let denied = [
        "permission denied",
        "access is denied",
        "accesso negato",
        "operation not permitted",
        "not permitted",
    ]
    .iter()
    .any(|needle| detail.contains(needle));
    if !denied {
        return error;
    }
    let folder = destination.parent().unwrap_or(destination);
    WorktreeError::with_detail(
        error.code,
        crate::tr!(
            format!(
                "Non c'e' il permesso di creare il worktree accanto al repository ({}): concedi la scrittura alla cartella o sposta il progetto",
                folder.display()
            ),
            format!(
                "No permission to create the worktree next to the repository ({}): allow writing to the folder or move the project",
                folder.display()
            )
        ),
        error.detail.unwrap_or_default(),
    )
}

/// `label_it`/`label_en` sono l'etichetta del percorso nelle due lingue: il
/// messaggio finisce nella card della corsia e deve seguirla.
fn canonical_directory(
    path: &Path,
    label_it: &str,
    label_en: &str,
) -> Result<PathBuf, WorktreeError> {
    let canonical = path.canonicalize().map_err(|error| {
        WorktreeError::with_detail(
            WorktreeErrorCode::InvalidPath,
            crate::tr!(
                format!("{} non valido", label_it),
                format!("Invalid {}", label_en)
            ),
            error.to_string(),
        )
    })?;
    if !canonical.is_dir() {
        return Err(WorktreeError::new(
            WorktreeErrorCode::InvalidPath,
            crate::tr!(
                format!("{} non e' una cartella", label_it),
                format!("{} is not a folder", label_en)
            ),
        ));
    }
    Ok(canonical)
}

fn discover_repository(project_path: &str) -> Result<RepositoryContext, WorktreeError> {
    let trimmed = project_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(WorktreeError::new(
            WorktreeErrorCode::InvalidPath,
            crate::tr!("Percorso progetto non valido", "Invalid project path"),
        ));
    }

    let opened_path = canonical_directory(Path::new(trimmed), "Percorso progetto", "project path")?;
    let output = run_git(&opened_path, &git_args(&["rev-parse", "--show-toplevel"]))?;
    if !output.status.success() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::NotGitRepository,
            crate::tr!("Il percorso non appartiene a un repository Git", "The path does not belong to a Git repository"),
            output_detail(&output),
        ));
    }

    let root_text = String::from_utf8(output.stdout)
        .map_err(|error| {
            WorktreeError::with_detail(
                WorktreeErrorCode::InvalidPath,
                crate::tr!("Git ha restituito una radice repository non valida", "Git returned an invalid repository root"),
                error.to_string(),
            )
        })?
        .trim()
        .to_string();
    let repository_root = canonical_directory(Path::new(&root_text), "Radice repository", "repository root")?;
    let relative_subpath = opened_path
        .strip_prefix(&repository_root)
        .map_err(|_| {
            WorktreeError::new(
                WorktreeErrorCode::UnsafeWorktreePath,
                crate::tr!("Il percorso aperto non e' contenuto nella radice Git canonica", "The opened path is not inside the canonical Git root"),
            )
        })?
        .to_path_buf();
    let parent = repository_root
        .parent()
        .ok_or_else(|| {
            WorktreeError::new(
                WorktreeErrorCode::UnsafeWorktreePath,
                crate::tr!("La radice Git non ha una cartella genitore consentita", "The Git root has no allowed parent folder"),
            )
        })?
        .canonicalize()
        .map_err(|error| {
            WorktreeError::with_detail(
                WorktreeErrorCode::InvalidPath,
                crate::tr!("Cartella genitore del repository non valida", "Invalid repository parent folder"),
                error.to_string(),
            )
        })?;
    let repository_name = repository_root
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .ok_or_else(|| {
            WorktreeError::new(
                WorktreeErrorCode::InvalidPath,
                crate::tr!("Il repository non ha un nome utilizzabile", "The repository has no usable name"),
            )
        })?
        .to_string();

    Ok(RepositoryContext {
        opened_path,
        repository_root,
        relative_subpath,
        parent,
        repository_name,
    })
}

fn optional_git_line(cwd: &Path, args: &[&str]) -> Result<Option<String>, WorktreeError> {
    let output = run_git(cwd, &git_args(args))?;
    if !output.status.success() {
        return Ok(None);
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok((!value.is_empty()).then_some(value))
}

fn inspect_sync_with_context(context: &RepositoryContext) -> Result<RepositoryInspection, WorktreeError> {
    let current_branch = optional_git_line(
        &context.repository_root,
        &["symbolic-ref", "--quiet", "--short", "HEAD"],
    )?;
    let head_commit = optional_git_line(
        &context.repository_root,
        &["rev-parse", "--verify", "HEAD^{commit}"],
    )?;
    let head_state = match (&head_commit, &current_branch) {
        (Some(_), Some(_)) => RepositoryHeadState::Attached,
        (Some(_), None) => RepositoryHeadState::Detached,
        (None, _) => RepositoryHeadState::Unborn,
    };

    Ok(RepositoryInspection {
        repository_root: path_string(&context.repository_root)?,
        opened_path: path_string(&context.opened_path)?,
        relative_subpath: path_string(&context.relative_subpath)?,
        worktree_parent: path_string(&context.parent)?,
        repository_name: context.repository_name.clone(),
        head_state,
        head_commit,
        current_branch,
    })
}

fn inspect_sync(project_path: &str) -> Result<RepositoryInspection, WorktreeError> {
    let context = discover_repository(project_path)?;
    inspect_sync_with_context(&context)
}

fn ensure_repository_has_commit(context: &RepositoryContext) -> Result<(), WorktreeError> {
    let output = require_git(
        &context.repository_root,
        &git_args(&["rev-list", "--all", "--max-count=1"]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile verificare i commit del repository", "Cannot verify the repository commits"),
    )?;
    if output.stdout.iter().all(u8::is_ascii_whitespace) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::NoCommits,
            crate::tr!("Il repository non contiene ancora alcun commit", "The repository has no commits yet"),
        ));
    }
    Ok(())
}

fn validate_lane_id(lane_id: &str) -> Result<&str, WorktreeError> {
    let lane_id = lane_id.trim();
    let valid = !lane_id.is_empty()
        && lane_id.len() <= 40
        && lane_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        && lane_id
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && lane_id
            .as_bytes()
            .last()
            .is_some_and(u8::is_ascii_alphanumeric);
    if !valid {
        return Err(WorktreeError::new(
            WorktreeErrorCode::InvalidLaneId,
            crate::tr!("L'identificatore corsia deve contenere 1-40 caratteri ASCII alfanumerici, '-' o '_'", "The lane id must be 1-40 alphanumeric ASCII characters, '-' or '_'"),
        ));
    }
    Ok(lane_id)
}

fn repository_slug(name: &str) -> String {
    let mut slug = String::with_capacity(name.len().min(32));
    let mut separator = false;
    for byte in name.bytes() {
        if slug.len() >= 32 {
            break;
        }
        if byte.is_ascii_alphanumeric() {
            slug.push((byte as char).to_ascii_lowercase());
            separator = false;
        } else if !separator && !slug.is_empty() {
            slug.push('-');
            separator = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        "repo".to_string()
    } else {
        slug
    }
}

fn validate_base_commit(context: &RepositoryContext, value: &str) -> Result<String, WorktreeError> {
    let value = value.trim();
    if !matches!(value.len(), 40 | 64) || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::InvalidBaseCommit,
            crate::tr!("Il commit base deve essere uno SHA completo esplicito", "The base commit must be an explicit full SHA"),
        ));
    }
    let revision = format!("{}^{{commit}}", value);
    let output = require_git(
        &context.repository_root,
        &[
            OsString::from("rev-parse"),
            OsString::from("--verify"),
            OsString::from(revision),
        ],
        WorktreeErrorCode::InvalidBaseCommit,
        crate::tr!("Il commit base non esiste nel repository", "The base commit does not exist in the repository"),
    )?;
    let resolved = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !resolved.eq_ignore_ascii_case(value) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::InvalidBaseCommit,
            crate::tr!("Il commit base non corrisponde allo SHA esplicito richiesto", "The base commit does not match the requested explicit SHA"),
        ));
    }
    Ok(resolved)
}

/// Base da registrare quando si RIAPRE una corsia Studio: quella originale,
/// non il tip attuale. Registrare il tip farebbe credere a Studio che il ramo
/// non porti lavoro proprio e la eliminazione potrebbe ripiegare su `-D`
/// sopra commit mai integrati.
fn reopen_base_commit(
    context: &RepositoryContext,
    branch: &str,
    worktree: &Path,
    target_branch: &str,
) -> Result<String, WorktreeError> {
    if let Some(base) = config_get(context, branch, "ompStudioBaseCommit")?
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
    {
        let output = run_git(
            &context.repository_root,
            &[
                OsString::from("rev-parse"),
                OsString::from("--verify"),
                OsString::from("--quiet"),
                OsString::from(format!("{base}^{{commit}}")),
            ],
        )?;
        if output.status.success() {
            let resolved = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !resolved.is_empty() {
                return Ok(resolved);
            }
        }
    }
    // Base assente o non piu' risolvibile: il punto di fusione con il target
    // rende visibile ogni commit proprio del ramo.
    let target = format!("refs/heads/{target_branch}");
    let merge_base = run_git(
        worktree,
        &[OsString::from("merge-base"), OsString::from(&target), OsString::from("HEAD")],
    )?;
    if merge_base.status.success() {
        let resolved = String::from_utf8_lossy(&merge_base.stdout).trim().to_string();
        if !resolved.is_empty() {
            return Ok(resolved);
        }
    }
    let tip = run_git(
        &context.repository_root,
        &[
            OsString::from("rev-parse"),
            OsString::from("--verify"),
            OsString::from(&target),
        ],
    )?;
    if tip.status.success() {
        let resolved = String::from_utf8_lossy(&tip.stdout).trim().to_string();
        if !resolved.is_empty() {
            return Ok(resolved);
        }
    }
    resolve_head_commit(worktree)
}

fn resolve_head_commit(cwd: &Path) -> Result<String, WorktreeError> {
    let output = require_git(
        cwd,
        &git_args(&["rev-parse", "--verify", "HEAD^{commit}"]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile determinare il commit HEAD", "Cannot determine the HEAD commit"),
    )?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn validate_target_branch(
    context: &RepositoryContext,
    value: &str,
) -> Result<String, WorktreeError> {
    let value = value.trim();
    if value.is_empty() || value.starts_with('-') || value.starts_with("refs/") {
        return Err(WorktreeError::new(
            WorktreeErrorCode::InvalidTargetBranch,
            crate::tr!("Il branch target deve essere il nome breve di un branch locale", "The target branch must be the short name of a local branch"),
        ));
    }
    require_git(
        &context.repository_root,
        &[
            OsString::from("check-ref-format"),
            OsString::from("--branch"),
            OsString::from(value),
        ],
        WorktreeErrorCode::InvalidTargetBranch,
        crate::tr!("Nome del branch target non valido", "Invalid target branch name"),
    )?;
    let revision = format!("refs/heads/{}^{{commit}}", value);
    require_git(
        &context.repository_root,
        &[
            OsString::from("rev-parse"),
            OsString::from("--verify"),
            OsString::from(revision),
        ],
        WorktreeErrorCode::InvalidTargetBranch,
        crate::tr!("Il branch target locale non esiste o non contiene commit", "The local target branch does not exist or has no commits"),
    )?;
    Ok(value.to_string())
}

/// Percorso da byte grezzi di git: su Unix si conservano i byte (un percorso
/// non-UTF-8 resta il percorso vero), altrove si perde il minimo.
fn git_path_bytes(bytes: &[u8]) -> PathBuf {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        PathBuf::from(std::ffi::OsStr::from_bytes(bytes))
    }
    #[cfg(not(unix))]
    {
        PathBuf::from(String::from_utf8_lossy(bytes).to_string())
    }
}

/// `git worktree list --porcelain`: con `-z` ogni attributo e' un campo
/// terminato da NUL e un NUL in piu' chiude il record; senza `-z` i campi sono
/// righe. Si legge sui byte e non su una `String`: un percorso non-UTF-8 non
/// deve far cadere l'intero elenco — la barra corsie resterebbe in errore per
/// un worktree che non c'entra (P1-9).
fn parse_porcelain(stdout: &[u8], nul: bool) -> Result<Vec<PorcelainWorktree>, WorktreeError> {
    let mut worktrees = Vec::new();
    let mut current: Option<PorcelainWorktree> = None;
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
                worktrees.push(entry);
            }
            continue;
        }
        if let Some(path) = field.strip_prefix(b"worktree ") {
            if let Some(entry) = current.take() {
                worktrees.push(entry);
            }
            current = Some(PorcelainWorktree {
                path: git_path_bytes(path),
                ..PorcelainWorktree::default()
            });
            continue;
        }
        let Some(entry) = current.as_mut() else {
            return Err(WorktreeError::new(
                WorktreeErrorCode::GitCommandFailed,
                crate::tr!("Formato porcelain dei worktree inatteso", "Unexpected worktree porcelain format"),
            ));
        };
        let text = String::from_utf8_lossy(field);
        let line = text.trim_end_matches(['\r', '\n']);
        if let Some(commit) = line.strip_prefix("HEAD ") {
            if !commit.bytes().all(|byte| byte == b'0') {
                entry.commit = Some(commit.to_string());
            }
        } else if let Some(branch) = line.strip_prefix("branch refs/heads/") {
            entry.branch = Some(branch.to_string());
        } else if line == "detached" {
            entry.detached = true;
        } else if let Some(reason) = line.strip_prefix("locked") {
            entry.locked_reason = Some(reason.trim().to_string());
        } else if let Some(reason) = line.strip_prefix("prunable") {
            entry.prunable_reason = Some(reason.trim().to_string());
        }
    }
    if let Some(entry) = current {
        worktrees.push(entry);
    }
    if worktrees
        .iter()
        .any(|entry| entry.path.as_os_str().is_empty())
    {
        return Err(WorktreeError::new(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Git ha restituito un worktree senza percorso", "Git returned a worktree with no path"),
        ));
    }
    Ok(worktrees)
}

fn porcelain_worktrees(
    context: &RepositoryContext,
) -> Result<Vec<PorcelainWorktree>, WorktreeError> {
    // `-z` esiste da Git 2.36: sui Git precedenti si ripiega sulle righe.
    let output = run_git(
        &context.repository_root,
        &git_args(&["worktree", "list", "--porcelain", "-z"]),
    )?;
    if output.status.success() {
        return parse_porcelain(&output.stdout, true);
    }
    let fallback = run_git(
        &context.repository_root,
        &git_args(&["worktree", "list", "--porcelain"]),
    )?;
    if !fallback.status.success() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile elencare i worktree Git", "Cannot list the Git worktrees"),
            output_detail(&fallback),
        ));
    }
    parse_porcelain(&fallback.stdout, false)
}

fn branch_config_key(branch: &str, suffix: &str) -> String {
    format!("branch.{}.{}", branch, suffix)
}

pub(crate) fn config_get(
    context: &RepositoryContext,
    branch: &str,
    suffix: &str,
) -> Result<Option<String>, WorktreeError> {
    let key = branch_config_key(branch, suffix);
    let output = run_git(
        &context.repository_root,
        &[
            OsString::from("config"),
            OsString::from("--local"),
            OsString::from("--get"),
            OsString::from(key),
        ],
    )?;
    if output.status.success() {
        let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Ok(Some(value));
    }
    if output.status.code() == Some(1) {
        return Ok(None);
    }
    Err(WorktreeError::with_detail(
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile leggere la registrazione Studio del worktree", "Cannot read the Studio worktree registration"),
        output_detail(&output),
    ))
}

pub(crate) fn config_set(
    context: &RepositoryContext,
    branch: &str,
    suffix: &str,
    value: &str,
) -> Result<(), WorktreeError> {
    let key = branch_config_key(branch, suffix);
    require_git(
        &context.repository_root,
        &[
            OsString::from("config"),
            OsString::from("--local"),
            OsString::from(key),
            OsString::from(value),
        ],
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile registrare i metadati Studio del worktree", "Cannot record the Studio worktree metadata"),
    )?;
    Ok(())
}

pub(crate) fn config_unset(context: &RepositoryContext, branch: &str, suffix: &str) {
    let key = branch_config_key(branch, suffix);
    let _ = run_git(
        &context.repository_root,
        &[
            OsString::from("config"),
            OsString::from("--local"),
            OsString::from("--unset-all"),
            OsString::from(key),
        ],
    );
}

pub(crate) fn clear_registration(context: &RepositoryContext, branch: &str) {
    for suffix in [
        "ompStudioManaged",
        "ompStudioLaneId",
        "ompStudioBaseCommit",
        "ompStudioTargetBranch",
        "ompStudioWorktree",
        "ompStudioAdopted",
        "ompStudioIntegratedCommit",
        "ompStudioIntegratedSource",
        "ompStudioIntegratedStrategy",
        "ompStudioIntegratedTarget",
        ALLOWLIST_KEY,
    ] {
        config_unset(context, branch, suffix);
    }
}

/// Percorsi (relativi, con `/`) copiati nella corsia via allowlist.
fn allowlist_paths(
    context: &RepositoryContext,
    branch: &str,
) -> Result<Vec<String>, WorktreeError> {
    let key = branch_config_key(branch, ALLOWLIST_KEY);
    let output = run_git(
        &context.repository_root,
        &[
            OsString::from("config"),
            OsString::from("--local"),
            OsString::from("-z"),
            OsString::from("--get-all"),
            OsString::from(key),
        ],
    )?;
    if output.status.code() == Some(1) {
        return Ok(Vec::new());
    }
    if !output.status.success() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile leggere i file locali copiati nella corsia", "Cannot read the local files copied into the lane"),
            output_detail(&output),
        ));
    }
    let mut paths: Vec<String> = Vec::new();
    for raw in output.stdout.split(|byte| *byte == 0) {
        let value = String::from_utf8_lossy(raw).trim().to_string();
        if !value.is_empty() && !paths.contains(&value) {
            paths.push(value);
        }
    }
    Ok(paths)
}

/// Aggiunge alla config del branch i percorsi appena copiati, una voce per
/// percorso (`--add`, argv separati: spazi e caratteri speciali non passano
/// mai da una shell).
fn record_allowlist_paths(
    context: &RepositoryContext,
    branch: &str,
    copied: &[String],
) -> Result<(), WorktreeError> {
    if copied.is_empty() {
        return Ok(());
    }
    let known = allowlist_paths(context, branch)?;
    let key = branch_config_key(branch, ALLOWLIST_KEY);
    for path in copied {
        if known.contains(path) {
            continue;
        }
        require_git(
            &context.repository_root,
            &[
                OsString::from("config"),
                OsString::from("--local"),
                OsString::from("--add"),
                OsString::from(&key),
                OsString::from(path),
            ],
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile registrare i file locali copiati nella corsia", "Cannot record the local files copied into the lane"),
        )?;
    }
    Ok(())
}

/// Voce di `git status --porcelain=v1 -z`: stato a due lettere e percorso.
fn porcelain_status_entries(raw: &[u8]) -> Vec<(String, String)> {
    let mut entries = Vec::new();
    let mut parts = raw.split(|byte| *byte == 0);
    while let Some(entry) = parts.next() {
        if entry.len() < 4 {
            continue;
        }
        let status = String::from_utf8_lossy(&entry[..2]).into_owned();
        let path = String::from_utf8_lossy(&entry[3..]).replace('\\', "/");
        // Rinomine e copie occupano due voci: la seconda e' l'origine.
        if status.starts_with('R') || status.starts_with('C') {
            parts.next();
        }
        entries.push((status, path));
    }
    entries
}

/// Modifiche del worktree che ne impediscono la rimozione: tutto tranne i file
/// non tracciati che Studio stesso vi ha copiato via allowlist.
fn blocking_changes(worktree: &Path, allowlisted: &[String]) -> Result<Vec<String>, WorktreeError> {
    let status = require_git(
        worktree,
        &git_args(&["status", "--porcelain=v1", "--untracked-files=all", "-z"]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile verificare lo stato del worktree", "Cannot verify the worktree status"),
    )?;
    Ok(porcelain_status_entries(&status.stdout)
        .into_iter()
        .filter(|(status, path)| {
            !(status == "??"
                && allowlisted
                    .iter()
                    .any(|allowed| lane_integrate::paths_match(allowed, path)))
        })
        .map(|(_, path)| path)
        .collect())
}

/// Registrazione Studio di un branch, letta dalla config locale.
#[derive(Clone, Debug, Default)]
pub(crate) struct BranchRegistration {
    pub(crate) managed: Option<String>,
    pub(crate) lane_id: Option<String>,
    pub(crate) base_commit: Option<String>,
    pub(crate) target_branch: Option<String>,
    pub(crate) worktree: Option<String>,
    pub(crate) adopted: Option<String>,
}

/// Tutte le registrazioni Studio con un solo `git config`: `worktree_list` ne
/// avrebbe altrimenti lanciati cinque per ogni worktree. Le chiavi tornano con
/// il nome della variabile in minuscolo e il nome del branch intatto.
pub(crate) fn branch_registrations(
    context: &RepositoryContext,
) -> Result<std::collections::HashMap<String, BranchRegistration>, WorktreeError> {
    let output = run_git(
        &context.repository_root,
        &git_args(&[
            "config",
            "--local",
            "-z",
            "--get-regexp",
            r"^branch\..*\.ompstudio",
        ]),
    )?;
    let mut registrations: std::collections::HashMap<String, BranchRegistration> =
        std::collections::HashMap::new();
    if output.status.code() == Some(1) {
        return Ok(registrations);
    }
    if !output.status.success() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile leggere la registrazione Studio del worktree", "Cannot read the Studio worktree registration"),
            output_detail(&output),
        ));
    }
    for raw in output.stdout.split(|byte| *byte == 0) {
        let text = String::from_utf8_lossy(raw);
        // Con `-z` ogni voce e' "chiave\nvalore".
        let (key, value) = text.split_once('\n').unwrap_or((text.as_ref(), ""));
        let Some((branch, variable)) = key
            .strip_prefix("branch.")
            .and_then(|rest| rest.rsplit_once('.'))
        else {
            continue;
        };
        let value = Some(value.trim().to_string());
        let entry = registrations.entry(branch.to_string()).or_default();
        // Con piu' valori vince l'ultimo, come `git config --get`.
        match variable {
            "ompstudiomanaged" => entry.managed = value,
            "ompstudiolaneid" => entry.lane_id = value,
            "ompstudiobasecommit" => entry.base_commit = value,
            "ompstudiotargetbranch" => entry.target_branch = value,
            "ompstudioworktree" => entry.worktree = value,
            "ompstudioadopted" => entry.adopted = value,
            _ => {}
        }
    }
    Ok(registrations)
}

fn registered_values_from(
    registration: Option<&BranchRegistration>,
    actual_path: &Path,
) -> RegisteredWorktreeValues {
    let Some(registration) = registration else {
        return (false, None, None, None);
    };
    let marked = registration
        .managed
        .as_deref()
        .is_some_and(|value| value.eq_ignore_ascii_case("true"));
    let path_matches = registration
        .worktree
        .as_deref()
        .map(Path::new)
        .is_some_and(|registered| same_path(registered, actual_path));
    (
        marked && path_matches,
        registration.lane_id.clone(),
        registration.base_commit.clone(),
        registration.target_branch.clone(),
    )
}

/// Branch di corsia registrato da Studio per la cartella `root`: la prova che
/// una cartella che Git non elenca piu' (o che non esiste piu') era davvero un
/// worktree di Studio. Bastano il namespace dei nomi, il branch di corsia e la
/// registrazione che punta proprio a `root`: l'id corsia nella cartella puo'
/// essere quello vecchio dopo una riapertura (RAM-020).
fn registration_for_root(
    context: &RepositoryContext,
    root: &Path,
) -> Result<Option<String>, WorktreeError> {
    if !is_studio_worktree_name(context, root) {
        return Ok(None);
    }
    for (branch, registration) in branch_registrations(context)? {
        let (managed, _, _, _) = registered_values_from(Some(&registration), root);
        // Un ramo creato da Studio e poi rinominato resta di Studio; quello
        // adottato e' dell'utente e la sua cartella persa non si tocca.
        let adopted = registration
            .adopted
            .as_deref()
            .is_some_and(|value| value.eq_ignore_ascii_case("true"));
        if managed && !adopted {
            return Ok(Some(branch));
        }
    }
    Ok(None)
}

fn register_worktree(
    context: &RepositoryContext,
    branch: &str,
    lane_id: &str,
    base_commit: &str,
    target_branch: &str,
    worktree_path: &Path,
) -> Result<(), WorktreeError> {
    config_set(context, branch, "ompStudioManaged", "true")?;
    config_set(context, branch, "ompStudioLaneId", lane_id)?;
    config_set(context, branch, "ompStudioBaseCommit", base_commit)?;
    config_set(context, branch, "ompStudioTargetBranch", target_branch)?;
    config_set(
        context,
        branch,
        "ompStudioWorktree",
        &path_string(worktree_path)?,
    )?;
    Ok(())
}

type RegisteredWorktreeValues = (bool, Option<String>, Option<String>, Option<String>);

fn registered_values(
    context: &RepositoryContext,
    branch: &str,
    actual_path: &Path,
) -> Result<RegisteredWorktreeValues, WorktreeError> {
    let marked = config_get(context, branch, "ompStudioManaged")?
        .is_some_and(|value| value.eq_ignore_ascii_case("true"));
    let lane_id = config_get(context, branch, "ompStudioLaneId")?;
    let base_commit = config_get(context, branch, "ompStudioBaseCommit")?;
    let target_branch = config_get(context, branch, "ompStudioTargetBranch")?;
    let registered_path = config_get(context, branch, "ompStudioWorktree")?;
    let path_matches = registered_path
        .as_deref()
        .map(Path::new)
        .is_some_and(|registered| same_path(registered, actual_path));
    Ok((marked && path_matches, lane_id, base_commit, target_branch))
}

fn worktree_info(
    context: &RepositoryContext,
    registrations: &std::collections::HashMap<String, BranchRegistration>,
    raw: PorcelainWorktree,
) -> Result<WorktreeInfo, WorktreeError> {
    let canonical_path = raw.path.canonicalize().unwrap_or_else(|_| raw.path.clone());
    let workspace_path = canonical_path.join(&context.relative_subpath);
    let (managed_by_studio, lane_id, base_commit, target_branch) = match raw.branch.as_deref() {
        Some(branch) => registered_values_from(registrations.get(branch), &canonical_path),
        None => (false, None, None, None),
    };
    let adopted = match raw.branch.as_deref() {
        Some(branch) => registrations
            .get(branch)
            .and_then(|reg| reg.adopted.as_deref())
            .is_some_and(|value| value.eq_ignore_ascii_case("true")),
        None => false,
    };

    Ok(WorktreeInfo {
        worktree_path: path_string(&canonical_path)?,
        workspace_path: path_string(&workspace_path)?,
        commit: raw.commit,
        branch: raw.branch,
        detached: raw.detached,
        is_current: same_path(&canonical_path, &context.repository_root),
        managed_by_studio,
        lane_id,
        base_commit,
        target_branch,
        locked_reason: raw.locked_reason,
        prunable_reason: raw.prunable_reason,
        adopted,
    })
}

fn spawn_join<T>(
    result: std::thread::Result<Result<T, WorktreeError>>,
) -> Result<T, WorktreeError> {
    match result {
        Ok(inner) => inner,
        Err(_) => Err(WorktreeError::new(
            WorktreeErrorCode::Internal,
            crate::tr!(
                "Lettura Git in parallelo interrotta",
                "Parallel Git read interrupted"
            ),
        )),
    }
}

fn list_sync(project_path: &str) -> Result<Vec<WorktreeInfo>, WorktreeError> {
    let context = discover_repository(project_path)?;
    // PERF-020: le tre letture indipendenti partono insieme invece di
    // sommarsi in serie; gli errori restano nell'ordine di prima.
    let (commit_check, registrations_result, worktrees_result) = std::thread::scope(|scope| {
        let commit_check = scope.spawn(|| ensure_repository_has_commit(&context));
        let registrations = scope.spawn(|| branch_registrations(&context));
        let worktrees = scope.spawn(|| porcelain_worktrees(&context));
        (commit_check.join(), registrations.join(), worktrees.join())
    });
    spawn_join(commit_check)?;
    let registrations = spawn_join(registrations_result)?;
    let worktrees = spawn_join(worktrees_result)?;
    worktrees
        .into_iter()
        .map(|raw| worktree_info(&context, &registrations, raw))
        .collect()
}

fn list_branches_sync(args: ListBranchesArgs) -> Result<BranchListOutcome, WorktreeError> {
    let context = discover_repository(&args.project_path)?;
    // PERF-020: sei letture indipendenti in parallelo al posto di una catena
    // seriale; la precedenza degli errori resta quella sequenziale.
    let (commit_check, inspection_result, worktrees_result, registrations_result, local_result, remote_result) =
        std::thread::scope(|scope| {
            let commit_check = scope.spawn(|| ensure_repository_has_commit(&context));
            let inspection = scope.spawn(|| inspect_sync_with_context(&context));
            let worktrees = scope.spawn(|| porcelain_worktrees(&context));
            let registrations = scope.spawn(|| branch_registrations(&context));
            let local = scope.spawn(|| {
                require_git(
                    &context.repository_root,
                    &git_args(&["for-each-ref", "--format=%(refname)", "refs/heads"]),
                    WorktreeErrorCode::GitCommandFailed,
                    crate::tr!(
                        "Impossibile elencare i branch locali",
                        "Cannot list the local branches"
                    ),
                )
            });
            let remote = scope.spawn(|| {
                run_git(
                    &context.repository_root,
                    &git_args(&["for-each-ref", "--format=%(refname)", "refs/remotes"]),
                )
            });
            (
                commit_check.join(),
                inspection.join(),
                worktrees.join(),
                registrations.join(),
                local.join(),
                remote.join(),
            )
        });
    spawn_join(commit_check)?;
    let inspection = spawn_join(inspection_result)?;
    let worktrees = spawn_join(worktrees_result)?;
    let registrations = spawn_join(registrations_result)?;
    let local_output = spawn_join(local_result)?;
    let remote_output = spawn_join(remote_result)?;
    let primary_branch = inspection
        .current_branch
        .clone()
        .unwrap_or_else(|| "main".to_string());
    let local_text = String::from_utf8_lossy(&local_output.stdout);
    // Ref completa e non `:short`: con un tag omonimo `:short` stampa
    // `heads/<ramo>` e il ramo non si apre piu'.
    let local_names: Vec<String> = local_text
        .lines()
        .filter_map(|line| line.trim_end_matches('\r').trim().strip_prefix("refs/heads/"))
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .collect();

    // Branch remoti di OGNI remote: il nome del remote non e' un dettaglio del
    // provider (origin puo' essere GitLab, un server aziendale o un percorso
    // locale). Fissare `refs/remotes/origin` rendeva invisibili e non apribili
    // i rami degli altri remote.
    let remote_names: Vec<String> = {
        // Ref completa e non `:short`: con un locale che contiene `/` il nome
        // abbreviato diventerebbe ambiguo (`remotes/upstream/x`).
        if !remote_output.status.success() {
            Vec::new()
        } else {
            let text = String::from_utf8_lossy(&remote_output.stdout);
            text.lines()
                .filter_map(|line| {
                    line.trim_end_matches('\r')
                        .trim()
                        .strip_prefix("refs/remotes/")
                })
                .filter_map(|name| {
                    let (remote, short) = name.split_once('/')?;
                    if remote.is_empty() || short.is_empty() || short == "HEAD" {
                        return None;
                    }
                    // Un ramo remoto coperto da un ramo locale omonimo non e'
                    // una cosa da aprire: il locale e' gia' quello.
                    if local_names.iter().any(|local| local == short) {
                        return None;
                    }
                    Some(name.to_string())
                })
                .collect()
        }
    };

    let mut branches = Vec::new();

    for name in local_names {
        let wt = worktrees
            .iter()
            .find(|entry| entry.branch.as_deref() == Some(&name));
        let (checked_out_path, is_primary_checkout) = match wt {
            Some(entry) => {
                let canon = entry.path.canonicalize().unwrap_or_else(|_| entry.path.clone());
                let is_primary = same_path(&canon, &context.repository_root);
                (Some(path_string(&canon)?), is_primary)
            }
            None => (None, false),
        };
        let managed_lane_id = registrations.get(&name).and_then(|reg| {
            if reg.managed.as_deref().is_some_and(|v| v.eq_ignore_ascii_case("true")) {
                reg.lane_id.clone()
            } else {
                None
            }
        });

        branches.push(BranchEntry {
            name,
            kind: BranchKind::Local,
            checked_out_path,
            is_primary_checkout,
            managed_lane_id,
        });
    }

    for name in remote_names {
        branches.push(BranchEntry {
            name,
            kind: BranchKind::Remote,
            checked_out_path: None,
            is_primary_checkout: false,
            managed_lane_id: None,
        });
    }

    Ok(BranchListOutcome {
        primary_branch,
        branches,
    })
}

fn branch_exists(context: &RepositoryContext, branch: &str) -> Result<bool, WorktreeError> {
    let reference = format!("refs/heads/{}", branch);
    let output = run_git(
        &context.repository_root,
        &[
            OsString::from("show-ref"),
            OsString::from("--verify"),
            OsString::from("--quiet"),
            OsString::from(reference),
        ],
    )?;
    match output.status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile verificare la collisione del branch corsia", "Cannot check the lane branch collision"),
            output_detail(&output),
        )),
    }
}

/// Cartella di una corsia nuova; errore se la destinazione esiste gia'.
fn lane_worktree_path(context: &RepositoryContext, lane_id: &str) -> Result<PathBuf, WorktreeError> {
    let path = context.parent.join(format!(
        "{}{}-{}",
        WORKTREE_PREFIX,
        repository_slug(&context.repository_name),
        lane_id
    ));
    if path.symlink_metadata().is_ok() {
        return Err(WorktreeError::new(
            WorktreeErrorCode::PathCollision,
            crate::tr!(
                format!("La destinazione '{}' esiste gia'", path_string(&path)?),
                format!("The destination '{}' already exists", path_string(&path)?)
            ),
        ));
    }
    Ok(path)
}

/// Percorso canonico del worktree appena creato. Se non e' dove Studio lo ha
/// chiesto, `rollback` lo toglie e l'operazione fallisce.
fn canonical_created_worktree(
    context: &RepositoryContext,
    path: &Path,
    rollback: impl Fn(&Path),
) -> Result<PathBuf, WorktreeError> {
    let canonical_path = path.canonicalize().map_err(|error| {
        rollback(path);
        WorktreeError::with_detail(
            WorktreeErrorCode::InvalidPath,
            crate::tr!("Il worktree creato non e' canonicalizzabile", "The created worktree cannot be canonicalized"),
            error.to_string(),
        )
    })?;
    if !same_path(canonical_path.parent().unwrap_or(&canonical_path), &context.parent) {
        rollback(&canonical_path);
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnsafeWorktreePath,
            crate::tr!("Git ha creato il worktree fuori dal parent consentito", "Git created the worktree outside the allowed parent"),
        ));
    }
    Ok(canonical_path)
}

/// Worktree orfano che si puo' liberare senza toccare file: Git lo marca
/// prunable, non e' bloccato e la cartella non esiste davvero. Una cartella
/// ancora presente (per esempio con il solo `.git` mancante) non si tocca:
/// cancellarla perderebbe eventuali file locali.
pub(crate) fn worktree_orphan_removable(
    prunable: Option<&str>,
    locked: Option<&str>,
    path: &Path,
) -> bool {
    prunable.is_some() && locked.is_none() && fs::symlink_metadata(path).is_err()
}

/// Toglie la sola registrazione di un worktree orfano. `git worktree remove`
/// su una cartella gia' sparita pulisce solo i metadati; mai `git worktree
/// prune`, che rimuoverebbe anche gli altri orfani del repository.
pub(crate) fn remove_orphan_worktree_registration(
    root: &Path,
    worktree_path: &Path,
) -> Result<(), WorktreeError> {
    require_git(
        root,
        &[
            OsString::from("worktree"),
            OsString::from("remove"),
            OsString::from("--"),
            git_path_arg(worktree_path),
        ],
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!(
            "Git non ha rimosso la registrazione del worktree orfano",
            "Git did not remove the orphan worktree registration"
        ),
    )?;
    Ok(())
}

/// `git worktree remove` senza `--force`, poi la pulizia dei registri; `refusal`
/// e' il messaggio quando Git rifiuta.
fn git_remove_worktree(context: &RepositoryContext, path: &Path, refusal: &str) -> Result<(), WorktreeError> {
    let output = run_git(
        &context.repository_root,
        &[
            OsString::from("worktree"),
            OsString::from("remove"),
            OsString::from("--"),
            git_path_arg(path),
        ],
    )?;
    if !output.status.success() {
        let detail = output_detail(&output);
        let lower = detail.to_ascii_lowercase();
        let code = if lower.contains("lock")
            || lower.contains("in use")
            || lower.contains("permission denied")
            || lower.contains("accesso negato")
        {
            WorktreeErrorCode::WorktreeInUse
        } else {
            WorktreeErrorCode::GitCommandFailed
        };
        return Err(WorktreeError::with_detail(code, refusal, detail));
    }
    prune_worktrees(context)
}

fn rollback_create(context: &RepositoryContext, path: &Path, branch: &str, base_commit: &str) {
    let _ = run_git(
        &context.repository_root,
        &[
            OsString::from("worktree"),
            OsString::from("remove"),
            OsString::from("--"),
            git_path_arg(path),
        ],
    );
    clear_registration(context, branch);
    let reference = format!("refs/heads/{}", branch);
    let _ = run_git(
        &context.repository_root,
        &[
            OsString::from("update-ref"),
            OsString::from("-d"),
            OsString::from(reference),
            OsString::from(base_commit),
        ],
    );
}

fn create_sync(args: CreateWorktreeArgs) -> Result<WorktreeInfo, WorktreeError> {
    let _mutation = worktree_mutation_lock();
    let context = discover_repository(&args.project_path)?;
    ensure_repository_has_commit(&context)?;
    let inspection = inspect_sync_with_context(&context)?;
    // Il target e' esplicito e validato piu' sotto: un checkout principale
    // staccato non impedisce di lavorare in una corsia isolata (RAM-020).
    if inspection.head_state == RepositoryHeadState::Unborn {
        return Err(WorktreeError::new(
            WorktreeErrorCode::NoCommits,
            crate::tr!("Il repository non contiene ancora alcun commit", "The repository has no commits yet"),
        ));
    }

    let lane_id = validate_lane_id(&args.lane_id)?.to_string();
    let base_commit = validate_base_commit(&context, &args.base_commit)?;
    let target_branch = validate_target_branch(&context, &args.target_branch)?;
    let branch = format!("{}{}", LANE_BRANCH_PREFIX, lane_id);
    require_git(
        &context.repository_root,
        &[
            OsString::from("check-ref-format"),
            OsString::from("--branch"),
            OsString::from(&branch),
        ],
        WorktreeErrorCode::InvalidLaneId,
        crate::tr!("L'identificatore corsia genera un branch Git non valido", "The lane id produces an invalid Git branch"),
    )?;

    let path = lane_worktree_path(&context, &lane_id)?;
    if branch_exists(&context, &branch)? {
        return Err(WorktreeError::new(
            WorktreeErrorCode::BranchCollision,
            crate::tr!(
                format!("Il branch '{}' esiste gia'", branch),
                format!("Branch '{}' already exists", branch)
            ),
        ));
    }
    if porcelain_worktrees(&context)?
        .iter()
        .any(|worktree| same_path(&worktree.path, &path))
    {
        return Err(WorktreeError::new(
            WorktreeErrorCode::PathCollision,
            crate::tr!("La destinazione e' gia' registrata da Git come worktree", "The destination is already registered by Git as a worktree"),
        ));
    }

    // `worktree add` esegue `post-checkout`: un hook lento non deve tenere il
    // lock globale delle mutazioni (P0-3).
    require_git_with_timeout(
        &context.repository_root,
        &[
            OsString::from("worktree"),
            OsString::from("add"),
            OsString::from("-b"),
            OsString::from(&branch),
            git_path_arg(&path),
            OsString::from(&base_commit),
        ],
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Git non ha creato il worktree", "Git did not create the worktree"),
    )
    .map_err(|error| explain_destination_failure(error, &path))?;

    let canonical_path = canonical_created_worktree(&context, &path, |path| {
        rollback_create(&context, path, &branch, &base_commit)
    })?;
    let workspace_path = canonical_path.join(&context.relative_subpath);
    if !workspace_path.is_dir() {
        rollback_create(&context, &canonical_path, &branch, &base_commit);
        return Err(WorktreeError::new(
            WorktreeErrorCode::MissingProjectSubpath,
            crate::tr!("Il commit base non contiene la sottocartella aperta in Studio", "The base commit does not contain the folder opened in Studio"),
        ));
    }
    if let Err(error) = register_worktree(
        &context,
        &branch,
        &lane_id,
        &base_commit,
        &target_branch,
        &canonical_path,
    ) {
        rollback_create(&context, &canonical_path, &branch, &base_commit);
        return Err(error);
    }

    Ok(WorktreeInfo {
        worktree_path: path_string(&canonical_path)?,
        workspace_path: path_string(&workspace_path)?,
        commit: Some(base_commit.clone()),
        branch: Some(branch),
        detached: false,
        is_current: false,
        managed_by_studio: true,
        lane_id: Some(lane_id),
        base_commit: Some(base_commit),
        target_branch: Some(target_branch),
        locked_reason: None,
        prunable_reason: None,
        adopted: false,
    })
}

/// `remote/nome` -> `(remote, nome)` sui remote davvero configurati.
///
/// Il nome del remote non e' per forza `origin`: un repository puo' venire da
/// GitLab, da un server aziendale o da una cartella locale, e il remote puo'
/// chiamarsi `upstream`. Fissare `origin/` rendeva non apribili i rami degli
/// altri remote. Con piu' prefissi possibili vince il piu' lungo.
fn split_remote_branch(
    context: &RepositoryContext,
    branch: &str,
) -> Result<(String, String), WorktreeError> {
    let output = require_git(
        &context.repository_root,
        &git_args(&["remote"]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile leggere i remote del repository", "Cannot read the repository remotes"),
    )?;
    let mut candidate: Option<(String, String)> = None;
    for remote in String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .filter(|remote| !remote.is_empty())
    {
        let prefix = format!("{remote}/");
        let Some(short) = branch.strip_prefix(&prefix).filter(|short| !short.is_empty()) else {
            continue;
        };
        let longer = candidate
            .as_ref()
            .map(|(best, _)| remote.len() > best.len())
            .unwrap_or(true);
        if longer {
            candidate = Some((remote.to_string(), short.to_string()));
        }
    }
    let Some((remote, short)) = candidate else {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::InvalidPath,
            crate::tr!("Ramo remoto non valido", "Invalid remote branch"),
            branch.to_string(),
        ));
    };
    let reference = format!("refs/remotes/{remote}/{short}");
    let exists = run_git(
        &context.repository_root,
        &[
            OsString::from("show-ref"),
            OsString::from("--verify"),
            OsString::from("--quiet"),
            OsString::from(&reference),
        ],
    )?;
    if !exists.status.success() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::InvalidPath,
            crate::tr!("Il ramo remoto non esiste", "The remote branch does not exist"),
            format!("{remote}/{short}"),
        ));
    }
    Ok((remote, short))
}

/// Annulla una `worktree add` fallita: rimuove il worktree e, solo se il
/// ramo e' stato creato in questa chiamata e ha ancora il tip atteso, lo
/// elimina con `update-ref -d`.
fn rollback_attach_worktree(
    context: &RepositoryContext,
    path: &Path,
    created_branch: Option<(&str, Option<&str>)>,
) {
    let _ = run_git(
        &context.repository_root,
        &[
            OsString::from("worktree"),
            OsString::from("remove"),
            OsString::from("--force"),
            git_path_arg(path),
        ],
    );
    let _ = prune_worktrees(context);
    if let Some((branch, Some(tip))) = created_branch {
        let reference = format!("refs/heads/{branch}");
        let _ = run_git(
            &context.repository_root,
            &[
                OsString::from("update-ref"),
                OsString::from("-d"),
                OsString::from(&reference),
                OsString::from(tip),
            ],
        );
    }
}

fn attach_sync(args: AttachWorktreeArgs) -> Result<WorktreeInfo, WorktreeError> {
    let _mutation = worktree_mutation_lock();
    let context = discover_repository(&args.project_path)?;
    ensure_repository_has_commit(&context)?;
    let inspection = inspect_sync_with_context(&context)?;
    if inspection.head_state == RepositoryHeadState::Unborn {
        return Err(WorktreeError::new(
            WorktreeErrorCode::NoCommits,
            crate::tr!("Il repository non contiene ancora alcun commit", "The repository has no commits yet"),
        ));
    }

    let lane_id = validate_lane_id(&args.lane_id)?.to_string();

    // Il ramo remoto porta il nome del SUO remote, non sempre `origin/`.
    let remote_target = match args.kind {
        BranchKind::Remote => Some(split_remote_branch(&context, args.branch.trim())?),
        BranchKind::Local => None,
    };
    let local_branch = match &remote_target {
        Some((_, short)) => short.clone(),
        None => args.branch.clone(),
    };

    let registrations = branch_registrations(&context)?;
    let registration = registrations.get(&local_branch);
    let registered_managed = registration
        .and_then(|reg| reg.managed.as_deref())
        .is_some_and(|value| value.eq_ignore_ascii_case("true"));
    let registered_adopted = registration
        .and_then(|reg| reg.adopted.as_deref())
        .is_some_and(|value| value.eq_ignore_ascii_case("true"));
    let registered_path = registration
        .and_then(|reg| reg.worktree.as_deref())
        .map(Path::new);

    // Target dell'integrazione: per una corsia Studio gia' registrata vale
    // quello originale (la copia principale puo' nel frattempo essere passata
    // su un altro ramo); altrimenti il ramo della copia principale, poi quello
    // registrato e infine il ramo convenzionale. Con HEAD staccato non si
    // rifiuta a priori: si usa il target registrato (RAM-020).
    let registered_target = config_get(&context, &local_branch, "ompStudioTargetBranch")?
        .filter(|value| branch_exists(&context, value).unwrap_or(false));
    let stored_target = if registered_managed {
        registered_target.clone()
    } else {
        None
    };
    let target_candidate = stored_target
        .or_else(|| inspection.current_branch.clone())
        .or(registered_target)
        .or_else(|| {
            ["main", "master", "trunk", "develop"]
                .into_iter()
                .find(|name| branch_exists(&context, name).unwrap_or(false))
                .map(str::to_string)
        })
        .ok_or_else(|| {
            WorktreeError::new(
                WorktreeErrorCode::DetachedHead,
                crate::tr!(
                    "Il repository e' in detached HEAD e non ha un ramo target: seleziona o crea un ramo prima di aprire la corsia",
                    "The repository is in detached HEAD and has no target branch: select or create a branch before opening the lane"
                ),
            )
        })?;
    let target_branch = validate_target_branch(&context, &target_candidate)?;

    require_git(
        &context.repository_root,
        &[
            OsString::from("check-ref-format"),
            OsString::from("--branch"),
            OsString::from(&local_branch),
        ],
        WorktreeErrorCode::InvalidLaneId,
        crate::tr!("Il nome del branch non e' un ref Git valido", "The branch name is not a valid Git ref"),
    )?;

    if local_branch == target_branch {
        return Err(WorktreeError::new(
            WorktreeErrorCode::WorktreeInUse,
            crate::tr!("Impossibile adottare il branch principale del repository", "Cannot adopt the main branch of the repository"),
        ));
    }

    if inspection.current_branch.as_deref() == Some(&local_branch) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::WorktreeInUse,
            crate::tr!("Il branch e' gia' aperto nel checkout principale", "The branch is already open in the main checkout"),
        ));
    }

    let worktrees = porcelain_worktrees(&context)?;
    let existing_wt = worktrees
        .into_iter()
        .find(|wt| wt.branch.as_deref() == Some(&local_branch));
    let existing_canonical = existing_wt
        .as_ref()
        .map(|wt| wt.path.canonicalize().unwrap_or_else(|_| wt.path.clone()));

    if registered_managed {
        // Riapertura di una corsia Studio rimasta senza voce nello store: il
        // worktree esiste ancora e il branch e' suo. Si riusa, non si rifiuta
        // (RAM-020: riaprire senza perdere file). Il conflitto resta vero solo
        // se la registrazione punta a un'ALTRA cartella ancora esistente:
        // sono due copie fisiche dello stesso ramo e adottarne una
        // distruggerebbe il lavoro dell'altra.
        if let (Some(registered), Some(existing)) = (registered_path, existing_canonical.as_deref())
        {
            if registered.exists() && !same_path(registered, existing) {
                return Err(WorktreeError::new(
                    WorktreeErrorCode::BranchCollision,
                    crate::tr!(
                        format!("Il branch '{}' e' gia' gestito da un altro worktree Studio", local_branch),
                        format!("Branch '{}' is already managed by another Studio worktree", local_branch)
                    ),
                ));
            }
        }
    }

    if let Some(existing) = existing_wt {
        // Adozione in-place di un worktree gia' presente (Studio o esterno)
        let canonical_path = existing.path.canonicalize().unwrap_or_else(|_| existing.path.clone());
        if same_path(&canonical_path, &context.repository_root) {
            return Err(WorktreeError::new(
                WorktreeErrorCode::WorktreeInUse,
                crate::tr!("Il branch e' aperto nel checkout principale", "The branch is open in the main checkout"),
            ));
        }
        let workspace_path = canonical_path.join(&context.relative_subpath);
        if !workspace_path.is_dir() {
            return Err(WorktreeError::new(
                WorktreeErrorCode::MissingProjectSubpath,
                crate::tr!("Il worktree esistente non contiene la sottocartella aperta in Studio", "The existing worktree does not contain the folder opened in Studio"),
            ));
        }
        let base_commit = if registered_managed {
            reopen_base_commit(&context, &local_branch, &canonical_path, &target_branch)?
        } else {
            resolve_head_commit(&canonical_path)?
        };
        register_worktree(
            &context,
            &local_branch,
            &lane_id,
            &base_commit,
            &target_branch,
            &canonical_path,
        )?;
        // Un worktree creato da Studio resta suo (non «adottato»: liberarlo in
        // sicurezza alla chiusura); un worktree esterno diventa adottato.
        let adopted = registered_adopted || !registered_managed;
        if adopted {
            config_set(&context, &local_branch, "ompStudioAdopted", "true")?;
        }

        Ok(WorktreeInfo {
            worktree_path: path_string(&canonical_path)?,
            workspace_path: path_string(&workspace_path)?,
            commit: Some(base_commit.clone()),
            branch: Some(local_branch),
            detached: false,
            is_current: false,
            managed_by_studio: true,
            lane_id: Some(lane_id),
            base_commit: Some(base_commit),
            target_branch: Some(target_branch),
            locked_reason: existing.locked_reason,
            prunable_reason: existing.prunable_reason,
            adopted,
        })
    } else {
        // Creazione di un nuovo worktree isolato sotto context.parent
        let path = lane_worktree_path(&context, &lane_id)?;

        match args.kind {
            BranchKind::Local => {
                if !branch_exists(&context, &local_branch)? {
                    return Err(WorktreeError::new(
                        WorktreeErrorCode::InvalidPath,
                        crate::tr!(
                            format!("Il branch locale '{}' non esiste", local_branch),
                            format!("Local branch '{}' does not exist", local_branch)
                        ),
                    ));
                }
                require_git_with_timeout(
                    &context.repository_root,
                    &[
                        OsString::from("worktree"),
                        OsString::from("add"),
                        git_path_arg(&path),
                        OsString::from(&local_branch),
                    ],
                    WorktreeErrorCode::GitCommandFailed,
                    crate::tr!("Git non ha creato il worktree per il branch locale", "Git did not create the worktree for the local branch"),
                )
                .map_err(|error| explain_destination_failure(error, &path))?;
            }
            BranchKind::Remote => {
                if branch_exists(&context, &local_branch)? {
                    return Err(WorktreeError::new(
                        WorktreeErrorCode::BranchCollision,
                        crate::tr!(
                            format!("Il branch locale '{}' esiste gia'", local_branch),
                            format!("Local branch '{}' already exists", local_branch)
                        ),
                    ));
                }
                let Some((remote, short)) = remote_target.as_ref() else {
                    return Err(WorktreeError::new(
                        WorktreeErrorCode::InvalidPath,
                        crate::tr!("Ramo remoto non valido", "Invalid remote branch"),
                    ));
                };
                // Ref completa: un tag omonimo non deve mai essere scambiato
                // per il ramo remoto.
                let reference = format!("refs/remotes/{remote}/{short}");
                require_git_with_timeout(
                    &context.repository_root,
                    &[
                        OsString::from("worktree"),
                        OsString::from("add"),
                        OsString::from("--track"),
                        OsString::from("-b"),
                        OsString::from(&local_branch),
                        git_path_arg(&path),
                        OsString::from(&reference),
                    ],
                    WorktreeErrorCode::GitCommandFailed,
                    crate::tr!("Git non ha creato il worktree per il branch remoto", "Git did not create the worktree for the remote branch"),
                )
                .map_err(|error| explain_destination_failure(error, &path))?;
            }
        }

        // Solo un ramo remoto crea qui un nuovo ramo locale: in caso di errore
        // successivo va rimosso anche quello, se punta ancora al commit creato.
        let created_branch: Option<(String, Option<String>)> =
            if args.kind == BranchKind::Remote {
                let tip = run_git(
                    &context.repository_root,
                    &[
                        OsString::from("rev-parse"),
                        OsString::from("--verify"),
                        OsString::from(format!("refs/heads/{local_branch}")),
                    ],
                )
                .ok()
                .filter(|output| output.status.success())
                .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
                .filter(|tip| !tip.is_empty());
                Some((local_branch.clone(), tip))
            } else {
                None
            };
        let created_ref = created_branch
            .as_ref()
            .map(|(branch, tip)| (branch.as_str(), tip.as_deref()));
        // Una registrazione rimasta a meta' farebbe sembrare di Studio un ramo
        // che non lo e' al tentativo seguente.
        let drop_partial_registration = || {
            if !registered_managed {
                clear_registration(&context, &local_branch);
            }
        };

        let canonical_path = canonical_created_worktree(&context, &path, |path| {
            rollback_attach_worktree(&context, path, created_ref)
        })?;

        let workspace_path = canonical_path.join(&context.relative_subpath);
        if !workspace_path.is_dir() {
            rollback_attach_worktree(&context, &canonical_path, created_ref);
            return Err(WorktreeError::new(
                WorktreeErrorCode::MissingProjectSubpath,
                crate::tr!("Il branch non contiene la sottocartella aperta in Studio", "The branch does not contain the folder opened in Studio"),
            ));
        }

        let base_commit = match if registered_managed {
            reopen_base_commit(&context, &local_branch, &canonical_path, &target_branch)
        } else {
            resolve_head_commit(&canonical_path)
        } {
            Ok(value) => value,
            Err(error) => {
                rollback_attach_worktree(&context, &canonical_path, created_ref);
                return Err(error);
            }
        };
        if let Err(error) = register_worktree(
            &context,
            &local_branch,
            &lane_id,
            &base_commit,
            &target_branch,
            &canonical_path,
        ) {
            rollback_attach_worktree(&context, &canonical_path, created_ref);
            drop_partial_registration();
            return Err(error);
        }
        let adopted = registered_adopted || !registered_managed;
        if adopted {
            if let Err(error) = config_set(&context, &local_branch, "ompStudioAdopted", "true") {
                rollback_attach_worktree(&context, &canonical_path, created_ref);
                drop_partial_registration();
                return Err(error);
            }
        }

        let worktree_text = match path_string(&canonical_path) {
            Ok(value) => value,
            Err(error) => {
                rollback_attach_worktree(&context, &canonical_path, created_ref);
                drop_partial_registration();
                return Err(error);
            }
        };
        let workspace_text = match path_string(&workspace_path) {
            Ok(value) => value,
            Err(error) => {
                rollback_attach_worktree(&context, &canonical_path, created_ref);
                drop_partial_registration();
                return Err(error);
            }
        };
        Ok(WorktreeInfo {
            worktree_path: worktree_text,
            workspace_path: workspace_text,
            commit: Some(base_commit.clone()),
            branch: Some(local_branch),
            detached: false,
            is_current: false,
            managed_by_studio: true,
            lane_id: Some(lane_id),
            base_commit: Some(base_commit),
            target_branch: Some(target_branch),
            locked_reason: None,
            prunable_reason: None,
            adopted,
        })
    }
}

fn has_parent_component(path: &Path) -> bool {
    path.components()
        .any(|component| component == Component::ParentDir)
}

/// Worktree registrato da Studio, validato per ogni operazione che ci scrive
/// dentro o lo rimuove: percorso assoluto, senza traversal, fratello diretto
/// del repository, noto a Git e marcato dalla registrazione di Studio.
pub(crate) fn resolve_managed_worktree(
    context: &RepositoryContext,
    supplied_path: &str,
) -> Result<(PathBuf, PorcelainWorktree), WorktreeError> {
    let supplied = validate_supplied_path(supplied_path)?;
    let supplied_canonical = canonical_directory(supplied, "Percorso worktree", "worktree path")?;
    let worktrees = porcelain_worktrees(context)?;
    let entry = worktrees
        .into_iter()
        .filter_map(|wt| {
            let wt_canon = wt.path.canonicalize().unwrap_or_else(|_| wt.path.clone());
            (same_path(&wt_canon, &supplied_canonical) || supplied_canonical.starts_with(&wt_canon))
                .then(|| (wt_canon.components().count(), wt))
        })
        // Un worktree puo' stare dentro il checkout principale: vale il piu' vicino.
        .max_by_key(|(depth, _)| *depth)
        .map(|(_, wt)| wt)
        .ok_or_else(not_listed_error)?;

    let canonical_path = entry.path.canonicalize().unwrap_or_else(|_| entry.path.clone());
    if same_path(&canonical_path, &context.repository_root) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnmanagedWorktree,
            crate::tr!("Il checkout principale non e' una corsia", "The main checkout is not a lane"),
        ));
    }
    let _lane_id = managed_lane_id(context, &canonical_path, &entry)?;
    let branch = entry.branch.as_deref().unwrap_or_default();
    let is_adopted = config_get(context, branch, "ompStudioAdopted")?
        .is_some_and(|v| v.eq_ignore_ascii_case("true"));

    if !is_adopted {
        // Lo spazio dei nomi Studio, non l'id corsia esatto: dopo una
        // riapertura (RAM-020) la cartella conserva l'id con cui era nata,
        // mentre la registrazione porta il nuovo. Pretendere l'uguaglianza
        // rendeva il worktree riaperto impossibile da chiudere.
        if !is_studio_worktree_name(context, &canonical_path) {
            return Err(WorktreeError::new(
                WorktreeErrorCode::UnsafeWorktreePath,
                crate::tr!("Il nome del worktree non corrisponde alla registrazione Studio", "The worktree name does not match the Studio registration"),
            ));
        }
        if !canonical_path
            .parent()
            .is_some_and(|parent| same_path(parent, &context.parent))
        {
            return Err(WorktreeError::new(
                WorktreeErrorCode::UnsafeWorktreePath,
                crate::tr!("Il worktree non e' un fratello diretto del repository", "The worktree is not a direct sibling of the repository"),
            ));
        }
    }
    Ok((canonical_path, entry))
}

/// Nome nel namespace dei worktree creati da Studio (`.omp-wt-<repo>-...`),
/// senza pretendere l'id corsia corrente: la cartella nata con un id resta
/// valida quando la corsia viene riaperta con un id nuovo.
fn is_studio_worktree_name(context: &RepositoryContext, path: &Path) -> bool {
    let prefix = format!(
        "{}{}-",
        WORKTREE_PREFIX,
        repository_slug(&context.repository_name)
    );
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.len() > prefix.len() && name.starts_with(&prefix))
}

fn not_listed_error() -> WorktreeError {
    WorktreeError::new(
        WorktreeErrorCode::UnmanagedWorktree,
        crate::tr!("Il percorso non e' registrato da Git come worktree del repository", "Git does not list the path as a worktree of the repository"),
    )
}

fn listed_worktree(
    context: &RepositoryContext,
    root: &Path,
) -> Result<Option<PorcelainWorktree>, WorktreeError> {
    Ok(porcelain_worktrees(context)?
        .into_iter()
        .find(|entry| same_path(&entry.path, root)))
}

/// Worktree elencato da Git che contiene `supplied` (la radice o la
/// sottocartella del workspace aperto). Serve a distinguere un worktree
/// esterno, che l'utente puo' chiudere, da una cartella qualsiasi, che non si
/// tocca mai.
fn listed_worktree_for_supplied(
    context: &RepositoryContext,
    supplied: &str,
) -> Result<Option<(PathBuf, PorcelainWorktree)>, WorktreeError> {
    let supplied = validate_supplied_path(supplied)?;
    let supplied_canonical = canonical_directory(supplied, "Percorso worktree", "worktree path")?;
    for entry in porcelain_worktrees(context)? {
        let canonical = entry
            .path
            .canonicalize()
            .unwrap_or_else(|_| entry.path.clone());
        if canonical == supplied_canonical
            || (!context.relative_subpath.as_os_str().is_empty()
                && canonical.join(&context.relative_subpath) == supplied_canonical)
        {
            return Ok(Some((canonical, entry)));
        }
    }
    Ok(None)
}

fn managed_lane_id(
    context: &RepositoryContext,
    root: &Path,
    entry: &PorcelainWorktree,
) -> Result<String, WorktreeError> {
    let branch = entry.branch.as_deref().ok_or_else(|| {
        WorktreeError::new(
            WorktreeErrorCode::UnmanagedWorktree,
            crate::tr!("Un worktree detached non e' gestito da Studio", "A detached worktree is not managed by Studio"),
        )
    })?;
    let (managed, lane_id, _, _) = registered_values(context, branch, root)?;
    if !managed {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnmanagedWorktree,
            crate::tr!("Il worktree non risulta creato e registrato da Studio", "The worktree is not created and registered by Studio"),
        ));
    }
    lane_id.ok_or_else(|| {
        WorktreeError::new(
            WorktreeErrorCode::UnmanagedWorktree,
            crate::tr!("La registrazione Studio non contiene l'identificatore corsia", "The Studio registration does not contain the lane id"),
        )
    })
}

fn validate_supplied_path(supplied_path: &str) -> Result<&Path, WorktreeError> {
    let supplied = Path::new(supplied_path.trim());
    if !supplied.is_absolute() {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnsafeWorktreePath,
            crate::tr!("L'operazione richiede un percorso worktree assoluto", "This operation requires an absolute worktree path"),
        ));
    }
    if has_parent_component(supplied) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::PathTraversal,
            crate::tr!("Il percorso worktree contiene traversal '..'", "The worktree path contains a .. traversal"),
        ));
    }
    Ok(supplied)
}

/// Radice canonica, esistente e confinata del worktree indicato: fratello
/// diretto del repository, raggiunto senza link ne' traversal. Non dice
/// ancora nulla sulla registrazione in Git o in Studio.
fn confined_lane_root(
    context: &RepositoryContext,
    supplied_path: &str,
) -> Result<PathBuf, WorktreeError> {
    let supplied = validate_supplied_path(supplied_path)?;
    let metadata = fs::symlink_metadata(supplied).map_err(|error| {
        WorktreeError::with_detail(
            WorktreeErrorCode::InvalidPath,
            crate::tr!("Il worktree indicato non esiste", "The specified worktree does not exist"),
            error.to_string(),
        )
    })?;
    if metadata.file_type().is_symlink() {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnsafeWorktreePath,
            crate::tr!("Link e junction non sono percorsi worktree consentiti", "Links and junctions are not allowed worktree paths"),
        ));
    }
    // Il frontend passa il workspace operativo della corsia, che per un progetto
    // aperto in una sottocartella sta dentro il worktree: si risale alla radice
    // fratella del repository. Traversal e link sono gia' stati rifiutati sopra.
    let supplied_canonical = canonical_directory(supplied, "Percorso worktree", "worktree path")?;
    let canonical_path = supplied_canonical
        .ancestors()
        .find(|candidate| {
            candidate
                .parent()
                .is_some_and(|parent| same_path(parent, &context.parent))
        })
        .map(Path::to_path_buf)
        .unwrap_or(supplied_canonical);
    if same_path(&canonical_path, &context.repository_root)
        || !canonical_path
            .parent()
            .is_some_and(|parent| same_path(parent, &context.parent))
    {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnsafeWorktreePath,
            crate::tr!("Il worktree non e' un fratello diretto del repository", "The worktree is not a direct sibling of the repository"),
        ));
    }
    Ok(canonical_path)
}

/// Riepilogo leggibile dei processi che bloccano il cleanup: serve all'utente
/// per riconoscere cosa sta ancora girando, non a Studio per decidere.
fn describe_processes(processes: &[crate::process_tree::LaneProcessInfo]) -> String {
    processes
        .iter()
        .map(|process| match process.pid {
            Some(pid) => format!("{} (PID {})", process.label, pid),
            None => process.label.clone(),
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// Tempo concesso agli alberi di processi della corsia per svuotarsi dopo
/// l'arresto, prima di toccare la cartella: su Windows un processo in chiusura
/// tiene ancora lock sui file e `git worktree remove` si fermerebbe a meta'.
const LANE_PROCESS_DRAIN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// Pre-cleanup (PLAN W11): un worktree con processi vivi non si rimuove.
/// Git cancellerebbe file sotto i piedi di `dotnet watch` o di IIS Express,
/// e su Windows il primo file lockato lascerebbe la cartella a meta'.
/// Restituisce `true` quando ha arrestato qualcosa.
fn stop_or_refuse_processes(root: &Path, stop_processes: bool) -> Result<bool, WorktreeError> {
    let live = crate::process_tree::lane_processes_under(root);
    if live.is_empty() {
        return Ok(false);
    }
    if !stop_processes {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::ProcessesActive,
            crate::tr!("Il worktree ha processi attivi avviati da Studio e non verra' rimosso", "The worktree has active processes started by Studio and will not be removed"),
            describe_processes(&live),
        ));
    }
    let report = crate::process_tree::stop_lane_processes_under(root, LANE_PROCESS_DRAIN_TIMEOUT);
    if !report.remaining.is_empty() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::ProcessesActive,
            crate::tr!("Alcuni processi della corsia non si sono arrestati: rimozione annullata", "Some lane processes did not stop: removal cancelled"),
            describe_processes(&report.remaining),
        ));
    }
    Ok(true)
}

/// Nomi di file o cartelle ignorate che non sono dati dell'utente: cache,
/// metadati e ambienti locali rigenerabili. Valgono solo per il controllo dei
/// file ignorati alla rimozione, non per l'allowlist o lo scan del profilo.
const TOLERATED_IGNORED_NAMES: &[&str] = &[
    ".DS_Store",
    "Thumbs.db",
    "desktop.ini",
    "__pycache__",
    ".pytest_cache",
    ".venv",
    ".turbo",
    ".vite",
    ".astro",
    ".cache",
    ".gradle",
];

fn is_tolerated_ignored_component(name: &str) -> bool {
    TOLERATED_IGNORED_NAMES
        .iter()
        .any(|candidate| name.eq_ignore_ascii_case(candidate))
}

/// `packages` e' rigenerabile solo quando l'intera cartella `packages/` e' la
/// voce ignorata: un `packages/app/.env` e' lavoro locale da non perdere.
fn is_regenerable_ignored_path(path: &str, directory_entry: bool) -> bool {
    let components: Vec<&str> = path.split('/').collect();
    for (index, component) in components.iter().enumerate() {
        if component.eq_ignore_ascii_case("packages") {
            if directory_entry && index + 1 == components.len() {
                return true;
            }
            continue;
        }
        if is_generated_directory(component) {
            return true;
        }
    }
    false
}

fn ensure_clean_for_removal(root: &Path, allowlisted: &[String]) -> Result<(), WorktreeError> {
    if blocking_changes(root, allowlisted)?.is_empty() {
        Ok(())
    } else {
        Err(WorktreeError::new(
            WorktreeErrorCode::DirtyWorktree,
            crate::tr!("Il worktree contiene modifiche o file non tracciati e non verra' rimosso", "The worktree has changes or untracked files and will not be removed"),
        ))
    }
}

/// Una cartella generata si dichiara da sola con un `.gitignore` a `*` che
/// ignora anche se stesso (paraglide, inlang, pytest). Con `!.gitignore` e'
/// invece una cartella tenuta dal progetto per file locali: non basta.
fn declares_itself_generated(root: &Path, path: &str) -> bool {
    let target = root.join(path);
    let mut current = Some(target.as_path());
    while let Some(dir) = current.filter(|dir| *dir != root && dir.starts_with(root)) {
        if let Ok(rules) = std::fs::read_to_string(dir.join(".gitignore")) {
            let mut lines = rules.lines().map(str::trim);
            if lines.clone().any(|line| line == "*") && !lines.any(|line| line == "!.gitignore") {
                return true;
            }
        }
        current = dir.parent();
    }
    false
}

/// Oltre questi tetti il confronto non vale l'attesa: si chiede all'utente.
const MAX_IDENTICAL_FILES: usize = 500;
const MAX_IDENTICAL_FILE_BYTES: u64 = 4 * 1024 * 1024;

/// La copia principale conserva gia' gli stessi byte: rimuovere la corsia non
/// perde nulla. Un collegamento, un file illeggibile o diverso vale come perdita.
fn identical_in_primary(primary: &Path, root: &Path, path: &str) -> bool {
    let mut pending = vec![PathBuf::from(path)];
    let mut seen = 0usize;
    while let Some(relative) = pending.pop() {
        let local = root.join(&relative);
        let Ok(meta) = std::fs::symlink_metadata(&local) else { return false };
        if meta.is_dir() {
            let Ok(entries) = std::fs::read_dir(&local) else { return false };
            for entry in entries {
                let Ok(entry) = entry else { return false };
                pending.push(relative.join(entry.file_name()));
            }
            continue;
        }
        seen += 1;
        if !meta.is_file() || seen > MAX_IDENTICAL_FILES || meta.len() > MAX_IDENTICAL_FILE_BYTES {
            return false;
        }
        let other = primary.join(&relative);
        if !std::fs::symlink_metadata(&other).is_ok_and(|other| other.is_file() && other.len() == meta.len()) {
            return false;
        }
        match (std::fs::read(&local), std::fs::read(&other)) {
            (Ok(a), Ok(b)) if a == b => {}
            _ => return false,
        }
    }
    true
}

/// Cartella della copia principale, se il repository ne ha una e non e' `root`.
fn primary_checkout_of(root: &Path) -> Option<PathBuf> {
    let output = run_git(
        root,
        &git_args(&["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    )
    .ok()
    .filter(|output| output.status.success())?;
    let common = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    if common.file_name()? != ".git" {
        return None;
    }
    let primary = common.parent()?.canonicalize().ok()?;
    (root.canonicalize().ok()? != primary).then_some(primary)
}

/// File locali che la rimozione cancellerebbe: quelli ignorati e le copie
/// dell'allowlist non tracciate. Non contano gli output rigenerabili, i nomi
/// tollerati e i file identici a quelli della copia principale (RAM-015/016).
fn unexpected_ignored_files(
    root: &Path,
    allowlisted: &[String],
) -> Result<Vec<String>, WorktreeError> {
    let output = require_git(
        root,
        &git_args(&["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile controllare i file ignorati", "Cannot check ignored files"),
    )?;
    let primary = std::cell::LazyCell::new(|| primary_checkout_of(root));
    // Una copia dell'allowlist puo' essere stata modificata nella corsia.
    let mut blocked: Vec<String> = if allowlisted.is_empty() {
        Vec::new()
    } else {
        blocking_changes(root, &[])?
            .into_iter()
            .filter(|path| {
                allowlisted.iter().any(|allowed| lane_integrate::paths_match(allowed, path))
                    && !primary.as_deref().is_some_and(|primary| identical_in_primary(primary, root, path))
            })
            .collect()
    };
    for raw in output.stdout.split(|byte| *byte == 0) {
        if raw.is_empty() {
            continue;
        }
        let entry = String::from_utf8_lossy(raw).replace('\\', "/");
        let directory_entry = entry.ends_with('/');
        let path = entry.strip_suffix('/').unwrap_or(&entry);
        if path.is_empty() {
            continue;
        }
        let tolerated = path
            .split('/')
            .any(is_tolerated_ignored_component);
        if tolerated
            || is_regenerable_ignored_path(path, directory_entry)
            || declares_itself_generated(root, path)
            || primary.as_deref().is_some_and(|primary| identical_in_primary(primary, root, path))
        {
            continue;
        }
        if !blocked
            .iter()
            .any(|existing| lane_integrate::paths_match(existing, &entry))
        {
            blocked.push(entry.clone());
        }
    }
    Ok(blocked)
}

fn ensure_no_unexpected_ignored(
    root: &Path,
    allowlisted: &[String],
    discard_ignored: bool,
) -> Result<(), WorktreeError> {
    if discard_ignored {
        return Ok(());
    }
    let files = unexpected_ignored_files(root, allowlisted)?;
    if files.is_empty() {
        return Ok(());
    }
    let mut listed = files.iter().take(10).cloned().collect::<Vec<_>>().join(", ");
    if files.len() > 10 {
        listed.push_str(&crate::tr!(
            format!(" (e altri {})", files.len() - 10),
            format!(" (and {} more)", files.len() - 10)
        ));
    }
    Err(WorktreeError::with_detail(
        WorktreeErrorCode::IgnoredFiles,
        crate::tr!(
            format!("Il worktree contiene file ignorati che verrebbero persi: {listed}. Spostali prima di chiuderlo o eliminare il ramo"),
            format!("The worktree contains ignored files that would be lost: {listed}. Move them before closing it or deleting the branch")
        ),
        files.join("\n"),
    ))
}

/// Controlli comuni prima di rimuovere un worktree: modifiche locali e file
/// ignorati che `git worktree remove` cancellerebbe.
fn ensure_removable(
    root: &Path,
    allowlisted: &[String],
    discard_ignored: bool,
) -> Result<(), WorktreeError> {
    ensure_clean_for_removal(root, allowlisted)?;
    ensure_no_unexpected_ignored(root, allowlisted, discard_ignored)
}

/// Toglie le copie locali dell'allowlist ancora non tracciate: per Git sono
/// file non tracciati e `git worktree remove` (senza `--force`) rifiuterebbe
/// la cartella. Sono copie dei file del checkout principale, che resta intatto.
fn remove_allowlist_copies(root: &Path, allowlisted: &[String]) -> Result<(), WorktreeError> {
    let status = require_git(
        root,
        &git_args(&["status", "--porcelain=v1", "--untracked-files=all", "-z"]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile verificare lo stato del worktree", "Cannot verify the worktree status"),
    )?;
    for (status, path) in porcelain_status_entries(&status.stdout) {
        if status != "??"
            || !allowlisted
                .iter()
                .any(|allowed| lane_integrate::paths_match(allowed, &path))
        {
            continue;
        }
        let Ok((_, parts)) = normalize_allowlist_path(&path) else {
            continue;
        };
        let mut target = root.to_path_buf();
        for part in &parts {
            target.push(part);
        }
        let is_file = fs::symlink_metadata(&target)
            .is_ok_and(|metadata| metadata.is_file() || metadata.file_type().is_symlink());
        if !is_file {
            continue;
        }
        fs::remove_file(&target).map_err(|error| {
            WorktreeError::with_detail(
                WorktreeErrorCode::WorktreeInUse,
                crate::tr!(
                    format!(
                        "Il file locale '{}' della corsia non e' stato rimosso: chiudi i programmi che lo usano e riprova",
                        path
                    ),
                    format!(
                        "The lane local file '{}' was not removed: close the programs using it and retry",
                        path
                    )
                ),
                error.to_string(),
            )
        })?;
    }
    Ok(())
}

fn prune_worktrees(context: &RepositoryContext) -> Result<(), WorktreeError> {
    require_git(
        &context.repository_root,
        &git_args(&["worktree", "prune"]),
        WorktreeErrorCode::MetadataCleanupFailed,
        crate::tr!("Il worktree e' stato rimosso, ma Git non ha pulito i metadati obsoleti", "The worktree was removed, but Git did not clean the stale metadata"),
    )?;
    Ok(())
}

/// Radice `.omp-wt-<repo>-*` fratella del repository per un percorso che non
/// esiste piu'. Il primo antenato esistente viene canonicalizzato, cosi' un
/// prefisso con link (`/var` su macOS) torna confrontabile con il genitore.
fn missing_lane_root(context: &RepositoryContext, supplied: &Path) -> Option<PathBuf> {
    let mut existing = supplied;
    let mut missing = Vec::new();
    while fs::symlink_metadata(existing).is_err() {
        missing.push(existing.file_name()?.to_owned());
        existing = existing.parent()?;
    }
    let mut resolved = existing
        .canonicalize()
        .unwrap_or_else(|_| existing.to_path_buf());
    for name in missing.iter().rev() {
        resolved.push(name);
    }
    let prefix = format!(
        "{}{}-",
        WORKTREE_PREFIX,
        repository_slug(&context.repository_name)
    );
    resolved
        .ancestors()
        .find(|candidate| {
            candidate
                .parent()
                .is_some_and(|parent| same_path(parent, &context.parent))
        })
        .filter(|root| {
            !same_path(root, &context.repository_root)
                && root
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with(&prefix) && name.len() > prefix.len())
        })
        .map(Path::to_path_buf)
}

/// Corsia zombie: la cartella non esiste piu' (cancellata a mano, o rimossa da
/// un tentativo precedente). Se Git la registra ancora si potano i metadati; se
/// non la conosce piu' la rimozione e' gia' avvenuta e il ritentativo riesce.
fn remove_missing_worktree(
    context: &RepositoryContext,
    root: &Path,
    stop_processes: bool,
) -> Result<(), WorktreeError> {
    let Some(entry) = listed_worktree(context, root)? else {
        return prune_worktrees(context);
    };
    managed_lane_id(context, root, &entry)?;
    if !is_studio_worktree_name(context, root) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnsafeWorktreePath,
            crate::tr!("Il nome del worktree non corrisponde alla registrazione Studio", "The worktree name does not match the Studio registration"),
        ));
    }
    if entry.locked_reason.is_some() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::WorktreeLocked,
            crate::tr!("Il worktree e' bloccato da Git e non puo' essere rimosso", "The worktree is locked by Git and cannot be removed"),
            entry.locked_reason.unwrap_or_default(),
        ));
    }
    stop_or_refuse_processes(root, stop_processes)?;
    prune_worktrees(context)?;
    if listed_worktree(context, root)?.is_some() {
        return Err(WorktreeError::new(
            WorktreeErrorCode::MetadataCleanupFailed,
            crate::tr!("La cartella della corsia non esiste piu', ma Git la registra ancora come worktree", "The lane folder no longer exists, but Git still lists it as a worktree"),
        ));
    }
    Ok(())
}

/// Cartella di corsia ancora su disco ma non piu' elencata da Git: succede
/// quando `git worktree remove` fallisce a meta' (un file bloccato su Windows)
/// perche' Git toglie comunque i propri metadati. Si rimuove solo se la
/// registrazione Studio nella config del branch la riconosce come corsia.
/// Vero se `root/.git` e' una cartella (un repository vero) o un file
/// `gitdir: <percorso>` che punta a una gitdir ancora esistente: in entrambi i
/// casi la cartella non e' un residuo da cancellare.
fn still_linked_to_git(root: &Path) -> bool {
    let marker = root.join(".git");
    let Ok(metadata) = fs::symlink_metadata(&marker) else {
        return false;
    };
    if metadata.is_dir() {
        return true;
    }
    let Ok(content) = fs::read_to_string(&marker) else {
        return true;
    };
    let Some(target) = content.trim().strip_prefix("gitdir:") else {
        return true;
    };
    let target = Path::new(target.trim());
    let target = if target.is_absolute() {
        target.to_path_buf()
    } else {
        root.join(target)
    };
    target.exists()
}

fn remove_orphan_folder(
    context: &RepositoryContext,
    root: &Path,
    stop_processes: bool,
) -> Result<(), WorktreeError> {
    if registration_for_root(context, root)?.is_none() {
        return Err(not_listed_error());
    }
    // `confined_lane_root` ha gia' escluso link e junction sul percorso dato;
    // la radice stessa viene ricontrollata subito prima di cancellare.
    let is_plain_directory = fs::symlink_metadata(root)
        .is_ok_and(|metadata| metadata.is_dir() && !metadata.file_type().is_symlink());
    if !is_plain_directory {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnsafeWorktreePath,
            crate::tr!("Link e junction non sono percorsi worktree consentiti", "Links and junctions are not allowed worktree paths"),
        ));
    }
    if still_linked_to_git(root) {
        // Git non la elenca ma il collegamento e' intatto: piu' probabile un
        // confronto di percorsi mancato (junction, subst, nomi 8.3) che una
        // cartella orfana. Cancellarla perderebbe modifiche non committate.
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnmanagedWorktree,
            crate::tr!("La cartella della corsia e' ancora collegata a Git: rimuovila con git worktree remove o riprova dopo git worktree prune", "The lane folder is still attached to Git: remove it with git worktree remove or retry after git worktree prune"),
        ));
    }
    stop_or_refuse_processes(root, stop_processes)?;
    fs::remove_dir_all(root).map_err(|error| {
        WorktreeError::with_detail(
            WorktreeErrorCode::WorktreeInUse,
            crate::tr!("La cartella residua della corsia non e' stata rimossa del tutto: chiudi i programmi che ne usano i file e riprova", "The leftover lane folder was not fully removed: close the programs using its files and retry"),
            error.to_string(),
        )
    })?;
    prune_worktrees(context)
}

/// Chiusura di un worktree esterno elencato da Git: rimuove la sola cartella,
/// pulita, senza toccare il branch (i commit restano nel repository comune) e
/// senza scrivere metadati Studio. Modifiche, file non tracciati e file
/// ignorati bloccano la chiusura: chiudere non deve mai significare perdere
/// file.
fn remove_external_worktree(
    context: &RepositoryContext,
    root: PathBuf,
    entry: PorcelainWorktree,
    stop_processes: bool,
    discard_ignored: bool,
) -> Result<(), WorktreeError> {
    if same_path(&root, &context.repository_root) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::UnmanagedWorktree,
            crate::tr!("Il checkout principale non e' un worktree da chiudere", "The main checkout is not a worktree to close"),
        ));
    }
    if entry.locked_reason.is_some() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::WorktreeLocked,
            crate::tr!("Il worktree e' bloccato da Git e non puo' essere rimosso", "The worktree is locked by Git and cannot be removed"),
            entry.locked_reason.unwrap_or_default(),
        ));
    }
    if entry.branch.is_none() {
        return Err(not_listed_error());
    }
    // `git status` non elenca i file ignorati, ma `worktree remove` li
    // cancella insieme alla cartella: vanno spostati prima, come per la
    // liberazione di un ramo.
    ensure_removable(&root, &[], discard_ignored)?;
    if stop_or_refuse_processes(&root, stop_processes)? {
        // Ricontrolla anche gli ignorati scritti alla chiusura del processo.
        return remove_external_worktree(context, root, entry, false, discard_ignored);
    }
    git_remove_worktree(
        context,
        &root,
        crate::tr!("Git ha rifiutato la chiusura sicura del worktree; nessun --force e' stato usato", "Git refused the safe worktree close; no --force was used"),
    )
}

/// Controlla che l'aggiornamento del checkout da `from` a `to` non sovrascriva
/// file ignorati: e' la stessa verifica usata dalla pipeline delle corsie.
pub(crate) fn ensure_no_ignored_overwrite_between(
    root: &Path,
    from: &str,
    to: &str,
) -> Result<(), WorktreeError> {
    let changed = lane_integrate::diff_name_only_z(root, from, to)?;
    lane_integrate::ensure_no_ignored_overwrite(root, &changed)
}

/// Senza una corsia aperta non c'e' consenso a fermare processi, eliminare
/// copie locali o ripulire cartelle non piu' registrate.
pub(crate) fn remove_branch_checkout(
    project: &str,
    path: &str,
    branch: &str,
    discard_ignored: bool,
) -> Result<(), WorktreeError> {
    let _mutation = worktree_mutation_lock();
    if crate::automations::is_project_locked(project, None)
        || crate::automations::is_project_locked(path, None)
    {
        return Err(project_or_worktree_locked_error());
    }
    let context = discover_repository(project)?;
    let (root, entry) = resolve_managed_worktree(&context, path)?;
    if entry.branch.as_deref() != Some(branch)
        || config_get(&context, branch, "ompStudioAdopted")?
            .is_some_and(|v| v.eq_ignore_ascii_case("true"))
    {
        return Err(not_listed_error());
    }
    // Le copie locali dell'allowlist sono copie dei file della copia
    // principale: vanno passate alla rimozione, che le toglie prima di Git.
    let allowlisted = allowlist_paths(&context, branch)?;
    remove_registered(
        &context,
        root,
        entry,
        false,
        &allowlisted,
        discard_ignored,
    )
}

fn remove_sync(args: RemoveWorktreeArgs) -> Result<(), WorktreeError> {
    let _mutation = worktree_mutation_lock();
    let context = discover_repository(&args.project_path)?;
    ensure_repository_has_commit(&context)?;
    let supplied = validate_supplied_path(&args.worktree_path)?;

    let worktree_path = if fs::symlink_metadata(supplied).is_err() {
        let Some(root) = missing_lane_root(&context, supplied) else {
            return Err(WorktreeError::new(
                WorktreeErrorCode::InvalidPath,
                crate::tr!("Il worktree indicato non esiste", "The specified worktree does not exist"),
            ));
        };
        if fs::symlink_metadata(&root).is_err() {
            return remove_missing_worktree(&context, &root, args.stop_processes);
        }
        // Manca solo la sottocartella del workspace: si rimuove la radice.
        path_string(&root)?
    } else {
        args.worktree_path.clone()
    };

    let (canonical_path, entry) = match resolve_managed_worktree(&context, &worktree_path) {
        Ok(resolved) => resolved,
        Err(err) => {
            // Worktree elencato da Git ma senza registrazione Studio: e' un
            // worktree esterno e chiuderlo non richiede GitHub. Si rimuove
            // solo la cartella pulita; branch e file locali restano intatti
            // (RAM-020).
            if let Some((root, entry)) =
                listed_worktree_for_supplied(&context, &worktree_path)?
            {
                let managed = match entry.branch.as_deref() {
                    Some(branch) => config_get(&context, branch, "ompStudioManaged")?
                        .is_some_and(|value| value.eq_ignore_ascii_case("true")),
                    None => false,
                };
                if !managed {
                    return remove_external_worktree(
                        &context,
                        root,
                        entry,
                        args.stop_processes,
                        args.discard_ignored,
                    );
                }
            }
            if let Ok(root) = confined_lane_root(&context, &worktree_path) {
                if listed_worktree(&context, &root)?.is_none() {
                    return remove_orphan_folder(&context, &root, args.stop_processes);
                }
            }
            return Err(err);
        }
    };
    let allowlisted = match entry.branch.as_deref() {
        Some(branch) => allowlist_paths(&context, branch)?,
        None => Vec::new(),
    };
    remove_registered(
        &context,
        canonical_path,
        entry,
        args.stop_processes,
        &allowlisted,
        args.discard_ignored,
    )
}

fn remove_registered(
    context: &RepositoryContext,
    canonical_path: PathBuf,
    entry: PorcelainWorktree,
    stop_processes: bool,
    allowlisted: &[String],
    discard_ignored: bool,
) -> Result<(), WorktreeError> {
    if entry.locked_reason.is_some() {
        return Err(WorktreeError::with_detail(
            WorktreeErrorCode::WorktreeLocked,
            crate::tr!("Il worktree e' bloccato da Git e non puo' essere rimosso", "The worktree is locked by Git and cannot be removed"),
            entry.locked_reason.unwrap_or_default(),
        ));
    }
    if stop_processes {
        // Prima il controllo delle modifiche: fermare i processi per poi
        // rifiutare la rimozione interromperebbe il lavoro dell'utente per nulla.
        ensure_removable(&canonical_path, allowlisted, discard_ignored)?;
        if stop_or_refuse_processes(&canonical_path, true)? {
            // I processi appena fermati potevano aver scritto ancora qualcosa.
            ensure_removable(&canonical_path, allowlisted, discard_ignored)?;
        }
    } else {
        stop_or_refuse_processes(&canonical_path, false)?;
        ensure_removable(&canonical_path, allowlisted, discard_ignored)?;
    }
    if !allowlisted.is_empty() {
        remove_allowlist_copies(&canonical_path, allowlisted)?;
    }

    git_remove_worktree(
        context,
        &canonical_path,
        crate::tr!("Git ha rifiutato la rimozione sicura del worktree; nessun --force e' stato usato", "Git refused the safe worktree removal; no --force was used"),
    )
}

// ---------------------------------------------------------------------------
// Profilo worktree: rilevamento stack e file locali non versionati (PLAN W10)
// ---------------------------------------------------------------------------

/// Cartelle rigenerabili da build o restore. Non vengono attraversate dallo
/// scan, non finiscono mai nell'allowlist e non vengono mai collegate con
/// junction: MSBuild e i runtime .NET tengono lock esclusivi sui loro file.
const GENERATED_DIRECTORIES: &[&str] = &[
    "bin",
    "obj",
    ".vs",
    "packages",
    "node_modules",
    "dist",
    "build",
    "out",
    ".svelte-kit",
    "target",
    ".next",
    "TestResults",
    "coverage",
];

const MAX_SCAN_DEPTH: usize = 5;
const MAX_SCAN_ENTRIES: usize = 20_000;
const MAX_PACKAGES_ENTRIES: usize = 60_000;
const MANIFEST_READ_LIMIT: u64 = 256 * 1024;
const MAX_CANDIDATE_BYTES: u64 = 64 * 1024;
const MAX_CANDIDATE_DEPTH: usize = 3;
const MAX_CANDIDATES: usize = 64;
const MAX_ALLOWLIST_BYTES: u64 = 256 * 1024;
const MAX_ALLOWLIST_DEPTH: usize = 8;
const MAX_PACKAGE_JSON_DEPENDENCIES: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ManifestKind {
    Solution,
    CsProject,
    VbProject,
    FsProject,
    PackagesConfig,
    PackageJson,
    ViteConfig,
    SvelteConfig,
    WebConfig,
    GlobalJson,
    NugetConfig,
    DirectoryPackagesProps,
    IndexHtml,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestEntry {
    pub relative_path: String,
    /// Cartella del manifesto relativa alla radice, stringa vuota per la radice.
    pub directory: String,
    pub kind: ManifestKind,
    /// Progetti MSBuild: `true` con attributo `Sdk`, `false` in formato legacy.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sdk_style: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub package_reference: Option<bool>,
    pub target_frameworks: Vec<String>,
    pub dependencies: Vec<String>,
}

/// Regola che ha proposto un file locale. Nessuna regola autorizza la copia:
/// serve solo a spiegare all'utente perche' il file e' stato mostrato.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CandidateRule {
    DotEnv,
    IniFile,
    LocalSettings,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UntrackedCandidate {
    pub relative_path: String,
    pub bytes: u64,
    pub ignored: bool,
    pub rule: CandidateRule,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackagesDirectory {
    pub relative_path: String,
    pub bytes: u64,
    pub file_count: u64,
    pub truncated: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NativeCacheKind {
    Nuget,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCacheInfo {
    pub kind: NativeCacheKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub available: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeProfileScan {
    pub repository_root: String,
    pub manifests: Vec<ManifestEntry>,
    pub untracked_candidates: Vec<UntrackedCandidate>,
    pub generated_directories: Vec<String>,
    pub packages_directories: Vec<PackagesDirectory>,
    pub native_caches: Vec<NativeCacheInfo>,
    /// `true` quando lo scan ha toccato i propri limiti di profondita' o
    /// numero di voci: il profilo resta valido ma non esaustivo.
    pub truncated: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AllowlistCopyStatus {
    Copied,
    AlreadyPresent,
    SourceMissing,
    Rejected,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AllowlistCopyOutcome {
    pub relative_path: String,
    pub status: AllowlistCopyStatus,
    pub bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProfileScanArgs {
    pub project_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyAllowlistArgs {
    pub project_path: String,
    pub worktree_path: String,
    pub files: Vec<String>,
}

fn is_generated_directory(name: &str) -> bool {
    GENERATED_DIRECTORIES
        .iter()
        .any(|candidate| name.eq_ignore_ascii_case(candidate))
}

fn is_skipped_directory(name: &str) -> bool {
    name.eq_ignore_ascii_case(".git") || is_generated_directory(name)
}

/// Percorso relativo con separatore `/`: e' la forma persistita nel profilo,
/// identica su Windows e POSIX.
fn relative_slash_path(root: &Path, path: &Path) -> Result<String, WorktreeError> {
    let relative = path.strip_prefix(root).map_err(|_| {
        WorktreeError::new(
            WorktreeErrorCode::UnsafeWorktreePath,
            crate::tr!("Il percorso analizzato non e' contenuto nella radice del repository", "The analysed path is not inside the repository root"),
        )
    })?;
    let mut parts = Vec::new();
    for component in relative.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_string_lossy().into_owned()),
            _ => {
                return Err(WorktreeError::new(
                    WorktreeErrorCode::PathTraversal,
                    crate::tr!("Il percorso analizzato contiene componenti non consentiti", "The analysed path contains disallowed components"),
                ))
            }
        }
    }
    Ok(parts.join("/"))
}

fn manifest_kind(file_name: &str) -> Option<ManifestKind> {
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".sln") {
        return Some(ManifestKind::Solution);
    }
    if lower.ends_with(".csproj") {
        return Some(ManifestKind::CsProject);
    }
    if lower.ends_with(".vbproj") {
        return Some(ManifestKind::VbProject);
    }
    if lower.ends_with(".fsproj") {
        return Some(ManifestKind::FsProject);
    }
    if lower.starts_with("vite.config.") {
        return Some(ManifestKind::ViteConfig);
    }
    if lower.starts_with("svelte.config.") {
        return Some(ManifestKind::SvelteConfig);
    }
    match lower.as_str() {
        "packages.config" => Some(ManifestKind::PackagesConfig),
        "package.json" => Some(ManifestKind::PackageJson),
        "web.config" => Some(ManifestKind::WebConfig),
        "global.json" => Some(ManifestKind::GlobalJson),
        "nuget.config" => Some(ManifestKind::NugetConfig),
        "directory.packages.props" => Some(ManifestKind::DirectoryPackagesProps),
        "index.html" => Some(ManifestKind::IndexHtml),
        _ => None,
    }
}

fn read_head(path: &Path, limit: u64) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let mut buffer = Vec::new();
    file.take(limit).read_to_end(&mut buffer).ok()?;
    Some(String::from_utf8_lossy(&buffer).into_owned())
}

/// Testo interno dei tag richiesti. `lower` conserva gli offset di `content`
/// perche' `to_ascii_lowercase` tocca solo i byte ASCII.
fn xml_inner_values(content: &str, lower: &str, tag: &str) -> Vec<String> {
    let open = format!("<{}", tag);
    let close = format!("</{}>", tag);
    let mut values = Vec::new();
    let mut cursor = 0usize;
    while let Some(found) = lower[cursor..].find(&open) {
        let start = cursor + found;
        let Some(tag_end) = lower[start..].find('>') else {
            break;
        };
        let value_start = start + tag_end + 1;
        let Some(value_end) = lower[value_start..].find(&close) else {
            cursor = value_start;
            continue;
        };
        let raw = content[value_start..value_start + value_end].trim();
        if !raw.is_empty() && !raw.contains('<') {
            values.push(raw.to_string());
        }
        cursor = value_start + value_end;
    }
    values
}

fn msbuild_evidence(content: &str) -> (Option<bool>, Option<bool>, Vec<String>) {
    let lower = content.to_ascii_lowercase();
    let sdk_style = lower.find("<project").map(|start| {
        let end = lower[start..].find('>').map_or(lower.len(), |o| start + o);
        lower[start..end].contains("sdk=")
    });
    let package_reference = Some(lower.contains("<packagereference"));
    let mut frameworks = Vec::new();
    for tag in [
        "targetframework",
        "targetframeworks",
        "targetframeworkversion",
    ] {
        for value in xml_inner_values(content, &lower, tag) {
            for piece in value.split(';') {
                let piece = piece.trim();
                if !piece.is_empty() && !frameworks.iter().any(|f| f == piece) {
                    frameworks.push(piece.to_string());
                }
            }
        }
    }
    (sdk_style, package_reference, frameworks)
}

fn package_json_dependencies(content: &str) -> Vec<String> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(content) else {
        return Vec::new();
    };
    let mut names = Vec::new();
    for section in ["dependencies", "devDependencies"] {
        let Some(map) = value.get(section).and_then(|entry| entry.as_object()) else {
            continue;
        };
        for key in map.keys() {
            if names.len() >= MAX_PACKAGE_JSON_DEPENDENCIES {
                break;
            }
            if !names.iter().any(|name| name == key) {
                names.push(key.clone());
            }
        }
    }
    names.sort();
    names
}

fn manifest_entry(
    root: &Path,
    path: &Path,
    kind: ManifestKind,
) -> Result<ManifestEntry, WorktreeError> {
    let relative_path = relative_slash_path(root, path)?;
    let directory = relative_path
        .rsplit_once('/')
        .map(|(parent, _)| parent.to_string())
        .unwrap_or_default();
    let mut entry = ManifestEntry {
        relative_path,
        directory,
        kind,
        sdk_style: None,
        package_reference: None,
        target_frameworks: Vec::new(),
        dependencies: Vec::new(),
    };
    match kind {
        ManifestKind::CsProject | ManifestKind::VbProject | ManifestKind::FsProject => {
            if let Some(content) = read_head(path, MANIFEST_READ_LIMIT) {
                let (sdk_style, package_reference, frameworks) = msbuild_evidence(&content);
                entry.sdk_style = sdk_style;
                entry.package_reference = package_reference;
                entry.target_frameworks = frameworks;
            }
        }
        ManifestKind::PackageJson => {
            if let Some(content) = read_head(path, MANIFEST_READ_LIMIT) {
                entry.dependencies = package_json_dependencies(&content);
            }
        }
        _ => {}
    }
    Ok(entry)
}

/// Stima limitata del peso di una cartella `packages/`: serve solo ad avvisare
/// l'utente del costo su disco di un restore `packages.config`.
fn estimate_packages_directory(
    root: &Path,
    path: &Path,
) -> Result<PackagesDirectory, WorktreeError> {
    let relative_path = relative_slash_path(root, path)?;
    let mut bytes = 0u64;
    let mut file_count = 0u64;
    let mut budget = MAX_PACKAGES_ENTRIES;
    let mut truncated = false;
    let mut stack = vec![path.to_path_buf()];
    while let Some(directory) = stack.pop() {
        let Ok(entries) = fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries.flatten() {
            if budget == 0 {
                truncated = true;
                break;
            }
            budget -= 1;
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                stack.push(entry.path());
            } else if file_type.is_file() {
                file_count += 1;
                if let Ok(metadata) = entry.metadata() {
                    bytes += metadata.len();
                }
            }
        }
    }
    Ok(PackagesDirectory {
        relative_path,
        bytes,
        file_count,
        truncated,
    })
}

/// Regole di proposta dei file locali. Deliberatamente strette: un file fuori
/// da queste forme non viene nemmeno mostrato, e nessuna di esse basta a
/// copiarlo senza il consenso esplicito dell'utente.
fn candidate_rule(file_name: &str) -> Option<CandidateRule> {
    const LOCAL_SETTINGS: &[&str] = &[
        "secrets.json",
        "local.settings.json",
        "appsettings.local.json",
        "appsettings.development.json",
        "connectionstrings.config",
        ".npmrc",
    ];
    let lower = file_name.to_ascii_lowercase();
    if lower == ".env" || lower.starts_with(".env.") {
        return Some(CandidateRule::DotEnv);
    }
    if lower.ends_with(".ini") {
        return Some(CandidateRule::IniFile);
    }
    if LOCAL_SETTINGS.contains(&lower.as_str())
        || lower.ends_with(".local.json")
        || lower.ends_with(".local.config")
    {
        return Some(CandidateRule::LocalSettings);
    }
    None
}

fn untracked_candidates(
    context: &RepositoryContext,
) -> Result<Vec<UntrackedCandidate>, WorktreeError> {
    let output = require_git(
        &context.repository_root,
        &git_args(&[
            "status",
            "--porcelain=v1",
            "--untracked-files=all",
            "--ignored=traditional",
            "-z",
        ]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile elencare i file locali non versionati", "Cannot list the local unversioned files"),
    )?;

    let mut candidates: Vec<UntrackedCandidate> = Vec::new();
    let mut entries = output.stdout.split(|byte| *byte == 0);
    while let Some(raw) = entries.next() {
        if raw.len() < 4 {
            continue;
        }
        let index = raw[0];
        let worktree = raw[1];
        // Rinomine e copie occupano due voci: la seconda e' il percorso di origine.
        if matches!(index, b'R' | b'C') || matches!(worktree, b'R' | b'C') {
            entries.next();
        }
        let ignored = index == b'!' && worktree == b'!';
        if !ignored && !(index == b'?' && worktree == b'?') {
            continue;
        }
        let path = String::from_utf8_lossy(&raw[3..]).trim().to_string();
        if path.is_empty() || path.ends_with('/') {
            continue;
        }
        let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
        if parts.is_empty() || parts.len() > MAX_CANDIDATE_DEPTH {
            continue;
        }
        if parts
            .iter()
            .any(|part| is_skipped_directory(part) || *part == ".." || *part == ".")
        {
            continue;
        }
        let Some(rule) = candidate_rule(parts[parts.len() - 1]) else {
            continue;
        };
        let mut absolute = context.repository_root.clone();
        for part in &parts {
            absolute.push(part);
        }
        let Ok(metadata) = fs::symlink_metadata(&absolute) else {
            continue;
        };
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            continue;
        }
        let bytes = metadata.len();
        if bytes > MAX_CANDIDATE_BYTES {
            continue;
        }
        candidates.push(UntrackedCandidate {
            relative_path: parts.join("/"),
            bytes,
            ignored,
            rule,
        });
    }

    candidates.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    candidates.dedup_by(|left, right| left.relative_path == right.relative_path);
    candidates.truncate(MAX_CANDIDATES);
    Ok(candidates)
}

fn home_directory() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("USERPROFILE").map(PathBuf::from)
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
}

/// Cache globale NuGet: con `PackageReference` il restore la riusa e il
/// worktree non duplica un solo byte di pacchetti.
fn nuget_cache() -> NativeCacheInfo {
    let configured = std::env::var_os("NUGET_PACKAGES")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty());
    let path = configured.or_else(|| home_directory().map(|home| home.join(".nuget/packages")));
    let available = path.as_deref().is_some_and(Path::is_dir);
    NativeCacheInfo {
        kind: NativeCacheKind::Nuget,
        path: path.as_deref().and_then(|value| path_string(value).ok()),
        available,
    }
}

fn scan_sync(project_path: &str) -> Result<WorktreeProfileScan, WorktreeError> {
    let context = discover_repository(project_path)?;
    let root = context.repository_root.clone();

    let mut manifests: Vec<ManifestEntry> = Vec::new();
    let mut generated_directories: Vec<String> = Vec::new();
    let mut packages_directories: Vec<PackagesDirectory> = Vec::new();
    let mut truncated = false;
    let mut budget = MAX_SCAN_ENTRIES;
    let mut stack = vec![(root.clone(), 0usize)];

    while let Some((directory, depth)) = stack.pop() {
        let Ok(entries) = fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries.flatten() {
            if budget == 0 {
                truncated = true;
                break;
            }
            budget -= 1;
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            // Junction e symlink non vengono mai seguiti: un worktree .NET
            // deve restare fisicamente separato.
            if file_type.is_symlink() {
                continue;
            }
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if file_type.is_dir() {
                if is_generated_directory(&name) {
                    if name.eq_ignore_ascii_case("packages") {
                        packages_directories.push(estimate_packages_directory(&root, &path)?);
                    }
                    generated_directories.push(relative_slash_path(&root, &path)?);
                    continue;
                }
                if name.eq_ignore_ascii_case(".git") {
                    continue;
                }
                if depth < MAX_SCAN_DEPTH {
                    stack.push((path, depth + 1));
                } else {
                    truncated = true;
                }
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            if let Some(kind) = manifest_kind(&name) {
                manifests.push(manifest_entry(&root, &path, kind)?);
            }
        }
    }

    manifests.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    generated_directories.sort();
    generated_directories.dedup();
    packages_directories.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));

    Ok(WorktreeProfileScan {
        repository_root: path_string(&root)?,
        manifests,
        untracked_candidates: untracked_candidates(&context)?,
        generated_directories,
        packages_directories,
        native_caches: vec![nuget_cache()],
        truncated,
    })
}

/// Normalizza un percorso dell'allowlist. Restituisce la forma canonica con
/// separatore `/` e i segmenti da unire, oppure il motivo del rifiuto.
fn normalize_allowlist_path(raw: &str) -> Result<(String, Vec<String>), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(crate::tr!("Percorso vuoto o non valido", "Empty or invalid path").to_string());
    }
    if Path::new(trimmed).is_absolute() || trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return Err(crate::tr!("Sono ammessi solo percorsi relativi alla radice del repository", "Only paths relative to the repository root are allowed").to_string());
    }
    if trimmed.len() > 1 && trimmed.as_bytes()[1] == b':' {
        return Err(crate::tr!("Sono ammessi solo percorsi relativi alla radice del repository", "Only paths relative to the repository root are allowed").to_string());
    }
    let parts: Vec<String> = trimmed
        .split(['/', '\\'])
        .filter(|part| !part.is_empty())
        .map(|part| part.to_string())
        .collect();
    if parts.is_empty() || parts.len() > MAX_ALLOWLIST_DEPTH {
        return Err(crate::tr!("Percorso non consentito", "Path not allowed").to_string());
    }
    if parts.iter().any(|part| part == ".." || part == ".") {
        return Err(crate::tr!("Il percorso contiene traversal", "The path contains traversal").to_string());
    }
    if parts.iter().any(|part| is_skipped_directory(part)) {
        return Err(crate::tr!("Le cartelle generate non vengono mai copiate", "Generated folders are never copied").to_string());
    }
    Ok((parts.join("/"), parts))
}

fn apply_allowlist_sync(
    args: ApplyAllowlistArgs,
) -> Result<Vec<AllowlistCopyOutcome>, WorktreeError> {
    let context = discover_repository(&args.project_path)?;
    // La corsia registra il proprio `workspacePath`, che per un progetto in
    // sottocartella non coincide con la radice del worktree: Git risolve la
    // radice reale prima delle validazioni di sicurezza.
    let workspace = Path::new(args.worktree_path.trim());
    if has_parent_component(workspace) {
        return Err(WorktreeError::new(
            WorktreeErrorCode::PathTraversal,
            crate::tr!("Il percorso worktree contiene traversal '..'", "The worktree path contains a .. traversal"),
        ));
    }
    let canonical_workspace = canonical_directory(workspace, "Percorso worktree", "worktree path")?;
    let toplevel = require_git(
        &canonical_workspace,
        &git_args(&["rev-parse", "--show-toplevel"]),
        WorktreeErrorCode::UnmanagedWorktree,
        crate::tr!("Il percorso della corsia non appartiene a un worktree Git", "The lane path does not belong to a Git worktree"),
    )?;
    let toplevel_text = String::from_utf8_lossy(&toplevel.stdout).trim().to_string();
    let (worktree_root, entry) = resolve_managed_worktree(&context, &toplevel_text)?;

    let mut outcomes = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for raw in &args.files {
        let (relative_path, parts) = match normalize_allowlist_path(raw) {
            Ok(value) => value,
            Err(reason) => {
                outcomes.push(AllowlistCopyOutcome {
                    relative_path: raw.trim().to_string(),
                    status: AllowlistCopyStatus::Rejected,
                    bytes: 0,
                    reason: Some(reason),
                });
                continue;
            }
        };
        if seen.contains(&relative_path) {
            continue;
        }
        seen.push(relative_path.clone());

        let mut source = context.repository_root.clone();
        let mut destination = worktree_root.clone();
        for part in &parts {
            source.push(part);
            destination.push(part);
        }

        // Una cartella intermedia che e' un link porterebbe fuori dalla radice.
        let escapes = |root: &Path, target: &Path| {
            target.ancestors().skip(1).take_while(|dir| *dir != root).any(|dir| {
                fs::symlink_metadata(dir).is_ok_and(|meta| !meta.is_dir())
            })
        };
        if escapes(&context.repository_root, &source) || escapes(&worktree_root, &destination) {
            outcomes.push(AllowlistCopyOutcome {
                relative_path,
                status: AllowlistCopyStatus::Rejected,
                bytes: 0,
                reason: Some(crate::tr!(
                    "Il percorso passa da un collegamento",
                    "The path goes through a link"
                ).to_string()),
            });
            continue;
        }

        let metadata = match fs::symlink_metadata(&source) {
            Ok(metadata) => metadata,
            Err(_) => {
                outcomes.push(AllowlistCopyOutcome {
                    relative_path,
                    status: AllowlistCopyStatus::SourceMissing,
                    bytes: 0,
                    reason: None,
                });
                continue;
            }
        };
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            outcomes.push(AllowlistCopyOutcome {
                relative_path,
                status: AllowlistCopyStatus::Rejected,
                bytes: 0,
                reason: Some(crate::tr!("Solo i file regolari vengono copiati", "Only regular files are copied").to_string()),
            });
            continue;
        }
        let bytes = metadata.len();
        if bytes > MAX_ALLOWLIST_BYTES {
            outcomes.push(AllowlistCopyOutcome {
                relative_path,
                status: AllowlistCopyStatus::Rejected,
                bytes,
                reason: Some(crate::tr!(
                    format!(
                        "Il file supera il limite di {} KiB previsto per i file locali",
                        MAX_ALLOWLIST_BYTES / 1024
                    ),
                    format!(
                        "The file exceeds the {} KiB limit for local files",
                        MAX_ALLOWLIST_BYTES / 1024
                    )
                )),
            });
            continue;
        }
        if destination.exists() {
            outcomes.push(AllowlistCopyOutcome {
                relative_path,
                status: AllowlistCopyStatus::AlreadyPresent,
                bytes,
                reason: None,
            });
            continue;
        }

        let contents = match fs::read(&source) {
            Ok(contents) => contents,
            Err(error) => {
                outcomes.push(AllowlistCopyOutcome {
                    relative_path,
                    status: AllowlistCopyStatus::Rejected,
                    bytes,
                    reason: Some(error.to_string()),
                });
                continue;
            }
        };
        if let Some(parent) = destination.parent() {
            if let Err(error) = fs::create_dir_all(parent) {
                outcomes.push(AllowlistCopyOutcome {
                    relative_path,
                    status: AllowlistCopyStatus::Rejected,
                    bytes,
                    reason: Some(error.to_string()),
                });
                continue;
            }
        }
        // Scrittura atomica: il worktree non vede mai un file a meta'.
        match crate::fs_atomic::atomic_write(&destination, &contents) {
            Ok(()) => outcomes.push(AllowlistCopyOutcome {
                relative_path,
                status: AllowlistCopyStatus::Copied,
                bytes,
                reason: None,
            }),
            Err(error) => outcomes.push(AllowlistCopyOutcome {
                relative_path,
                status: AllowlistCopyStatus::Rejected,
                bytes,
                reason: Some(error),
            }),
        }
    }

    // Le copie sono configurazione locale (Parametri.ini, .env): restano
    // registrate sul branch della corsia, cosi' il commit automatico
    // dell'integrazione le esclude e la rimozione non le scambia per lavoro.
    // Anche le copie gia' presenti e non tracciate: corsie create prima di
    // questa registrazione hanno il file ma non la voce in config.
    let mut copied: Vec<String> = Vec::new();
    for outcome in &outcomes {
        let record = match outcome.status {
            AllowlistCopyStatus::Copied => true,
            AllowlistCopyStatus::AlreadyPresent => {
                let tracked = require_git(
                    &worktree_root,
                    &[
                        OsString::from("ls-files"),
                        OsString::from("-z"),
                        OsString::from("--"),
                        OsString::from(format!(":(literal){}", outcome.relative_path)),
                    ],
                    WorktreeErrorCode::GitCommandFailed,
                    crate::tr!("Impossibile verificare i file locali della corsia", "Cannot verify the local files of the lane"),
                )?;
                tracked.stdout.is_empty()
            }
            _ => false,
        };
        if record {
            copied.push(outcome.relative_path.clone());
        }
    }
    if let Some(branch) = entry.branch.as_deref() {
        record_allowlist_paths(&context, branch, &copied)?;
    }

    Ok(outcomes)
}

fn parse_porcelain_z_dirty_files(raw: &[u8]) -> Vec<String> {
    let mut files = Vec::new();
    let mut parts = raw.split(|b| *b == 0);
    while let Some(entry) = parts.next() {
        if entry.is_empty() {
            continue;
        }
        // A byte: un nome non UTF-8 conta lo stesso, e l'origine di una
        // rinomina va consumata comunque.
        if entry.len() > 3 {
            files.push(String::from_utf8_lossy(&entry[3..]).replace('\\', "/"));
            if matches!(entry[0], b'R' | b'C') {
                if let Some(origin) = parts.next().filter(|origin| !origin.is_empty()) {
                    files.push(String::from_utf8_lossy(origin).replace('\\', "/"));
                }
            }
        }
    }
    files
}

fn inspect_review_sync(
    args: WorktreeReviewInspectArgs,
) -> Result<WorktreeReviewInspection, WorktreeError> {
    let context = discover_repository(&args.project_path)?;
    let (canonical_worktree, porcelain_entry) =
        resolve_managed_worktree(&context, &args.worktree_path)?;

    let (_managed, _lane_id, registered_base_commit, registered_target_branch) =
        match porcelain_entry.branch.as_deref() {
            Some(branch) => registered_values(&context, branch, &canonical_worktree)?,
            None => (false, None, None, None),
        };

    let target_branch = match args
        .target_branch
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        Some(tb) => tb.trim().to_string(),
        None => match registered_target_branch.as_deref() {
            Some(tb) => tb.to_string(),
            None => "main".to_string(),
        },
    };

    let target_sha = {
        let out = run_git(
            &context.repository_root,
            &git_args(&[
                "rev-parse",
                "--verify",
                &format!("refs/heads/{}", target_branch),
            ]),
        );
        match out {
            Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).trim().to_string(),
            _ => {
                let fallback = run_git(
                    &context.repository_root,
                    &git_args(&["rev-parse", "--verify", &target_branch]),
                );
                match fallback {
                    Ok(f) if f.status.success() => {
                        String::from_utf8_lossy(&f.stdout).trim().to_string()
                    }
                    _ => {
                        return Err(WorktreeError::with_detail(
                            WorktreeErrorCode::InvalidTargetBranch,
                            crate::tr!(
                                format!("Branch di destinazione '{}' non trovato", target_branch),
                                format!("Target branch '{}' not found", target_branch)
                            ),
                            "",
                        ));
                    }
                }
            }
        }
    };

    let current_sha = {
        let out = require_git(
            &canonical_worktree,
            &git_args(&["rev-parse", "--verify", "HEAD"]),
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile determinare HEAD della corsia", "Cannot determine the lane HEAD"),
        )?;
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    };

    let base_sha = {
        let merge_base = run_git(
            &canonical_worktree,
            &git_args(&[
                "merge-base",
                &format!("refs/heads/{}", target_branch),
                "HEAD",
            ]),
        );
        match merge_base {
            Ok(m) if m.status.success() => {
                let sha = String::from_utf8_lossy(&m.stdout).trim().to_string();
                // SHA-1 e SHA-256: un repository con oggetti a 64 esadecimali
                // avrebbe scartato il merge-base vero e il diff della corsia
                // sarebbe partito da una base sbagliata (P1-10).
                if matches!(sha.len(), 40 | 64) && sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                    sha
                } else {
                    registered_base_commit
                        .clone()
                        .unwrap_or_else(|| target_sha.clone())
                }
            }
            _ => registered_base_commit
                .clone()
                .unwrap_or_else(|| target_sha.clone()),
        }
    };

    // Invocazioni Git indipendenti eseguite in parallelo via std::thread::scope
    // per minimizzare la latenza complessiva delle letture del review.
    let (
        drift,
        target_dirty_files_res,
        lane_dirty_files_res,
        target_attached_branch_res,
        lane_unmerged_res,
        target_unmerged_res,
        commits,
        status_out,
        numstat_out,
        untracked_out,
    ) = std::thread::scope(|s| {
        let t_drift = s.spawn(|| {
            let out = run_git(
                &canonical_worktree,
                &git_args(&[
                    "rev-list",
                    "--left-right",
                    "--count",
                    &format!("refs/heads/{}...HEAD", target_branch),
                ]),
            );
            match out {
                Ok(o) if o.status.success() => {
                    let txt = String::from_utf8_lossy(&o.stdout);
                    let mut parts = txt.split_whitespace();
                    let ahead = parts
                        .next()
                        .and_then(|s| s.parse::<u32>().ok())
                        .unwrap_or(0);
                    let behind = parts
                        .next()
                        .and_then(|s| s.parse::<u32>().ok())
                        .unwrap_or(0);
                    (ahead, behind)
                }
                _ => (0, 0),
            }
        });

        let t_target_dirty = s.spawn(|| lane_integrate::porcelain_files(&context.repository_root));
        let t_lane_dirty = s.spawn(|| lane_integrate::porcelain_files(&canonical_worktree));
        let t_target_attached = s.spawn(|| lane_integrate::attached_branch(&context.repository_root));
        let t_lane_unmerged = s.spawn(|| lane_integrate::unmerged_paths(&canonical_worktree));
        let t_target_unmerged = s.spawn(|| lane_integrate::unmerged_paths(&context.repository_root));

        let t_commits = s.spawn(|| {
            let sep = '\u{1f}';
            let fmt = format!("%H{sep}%h{sep}%an{sep}%at{sep}%s");
            let log_out = run_git(
                &canonical_worktree,
                &git_args(&[
                    "log",
                    &format!("--pretty=format:{}", fmt),
                    &format!("refs/heads/{}..HEAD", target_branch),
                ]),
            );
            let mut list = Vec::new();
            if let Ok(o) = log_out {
                if o.status.success() {
                    for line in String::from_utf8_lossy(&o.stdout).lines() {
                        if line.trim().is_empty() {
                            continue;
                        }
                        let parts: Vec<&str> = line.split(sep).collect();
                        if parts.len() >= 5 {
                            list.push(ReviewCommitInfo {
                                hash: parts[0].to_string(),
                                short: parts[1].to_string(),
                                author: parts[2].to_string(),
                                time: parts[3].parse::<i64>().unwrap_or(0),
                                subject: parts[4].to_string(),
                            });
                        }
                    }
                }
            }
            list
        });

        let t_status = s.spawn(|| {
            run_git(
                &canonical_worktree,
                &git_args(&[
                    "-c",
                    "core.quotepath=false",
                    "diff",
                    &base_sha,
                    "--name-status",
                    "-M",
                ]),
            )
        });

        let t_numstat = s.spawn(|| {
            run_git(
                &canonical_worktree,
                &git_args(&[
                    "-c",
                    "core.quotepath=false",
                    "diff",
                    &base_sha,
                    "--numstat",
                    "-M",
                ]),
            )
        });

        let t_untracked = s.spawn(|| {
            run_git(
                &canonical_worktree,
                &git_args(&["ls-files", "--others", "--exclude-standard", "-z"]),
            )
        });

        (
            t_drift.join().unwrap(),
            t_target_dirty.join().unwrap(),
            t_lane_dirty.join().unwrap(),
            t_target_attached.join().unwrap(),
            t_lane_unmerged.join().unwrap(),
            t_target_unmerged.join().unwrap(),
            t_commits.join().unwrap(),
            t_status.join().unwrap(),
            t_numstat.join().unwrap(),
            t_untracked.join().unwrap(),
        )
    });

    let (drift_ahead, drift_behind) = drift;
    let target_dirty_files = target_dirty_files_res?;
    let is_target_dirty = !target_dirty_files.is_empty();
    let lane_dirty_files = lane_dirty_files_res?;
    let is_lane_dirty = !lane_dirty_files.is_empty();
    let is_target_checked_out = target_attached_branch_res?.as_deref() == Some(target_branch.as_str());
    let has_unresolved_conflicts = !lane_unmerged_res?.is_empty() || !target_unmerged_res?.is_empty();

    let (files, total_additions, total_deletions) = {
        let mut diff_files: std::collections::BTreeMap<String, ReviewFileDiff> =
            std::collections::BTreeMap::new();

        if let (Ok(s_out), Ok(n_out)) = (status_out, numstat_out) {
            if s_out.status.success() && n_out.status.success() {
                let merged = super::merge_name_status_numstat(&s_out.stdout, &n_out.stdout);
                for entry in merged {
                    let additions = entry.insertions.unwrap_or(0) as u64;
                    let deletions = entry.deletions.unwrap_or(0) as u64;
                    diff_files.insert(
                        entry.path.clone(),
                        ReviewFileDiff {
                            path: entry.path,
                            status: entry.status,
                            additions,
                            deletions,
                            is_untracked: false,
                        },
                    );
                }
            }
        }

        if let Ok(untracked_out) = untracked_out {
            if untracked_out.status.success() {
                for raw_path in untracked_out
                    .stdout
                    .split(|b| *b == 0)
                    .filter(|b| !b.is_empty())
                {
                    if let Ok(rel) = std::str::from_utf8(raw_path) {
                        let normalized = rel.replace('\\', "/");
                        let full_path = canonical_worktree.join(rel);
                        let additions = super::count_untracked_text_lines(&full_path).unwrap_or(0);
                        diff_files.insert(
                            normalized.clone(),
                            ReviewFileDiff {
                                path: normalized,
                                status: "A".to_string(),
                                additions,
                                deletions: 0,
                                is_untracked: true,
                            },
                        );
                    }
                }
            }
        }

        let mut total_add = 0_u64;
        let mut total_del = 0_u64;
        let list: Vec<ReviewFileDiff> = diff_files
            .into_values()
            .inspect(|f| {
                total_add = total_add.saturating_add(f.additions);
                total_del = total_del.saturating_add(f.deletions);
            })
            .collect();

        (list, total_add, total_del)
    };

    Ok(WorktreeReviewInspection {
        target_branch,
        target_sha,
        base_sha,
        current_sha,
        drift_ahead,
        drift_behind,
        is_target_dirty,
        target_dirty_files,
        is_lane_dirty,
        lane_dirty_files,
        is_target_checked_out,
        has_unresolved_conflicts,
        commits,
        files,
        total_additions,
        total_deletions,
    })
}

fn task_join_error(operation: &str, error: tokio::task::JoinError) -> WorktreeError {
    WorktreeError::with_detail(
        WorktreeErrorCode::Internal,
        format!("Task {} interrotto", operation),
        error.to_string(),
    )
}

#[command]
pub async fn worktree_inspect(
    args: InspectWorktreeArgs,
) -> Result<RepositoryInspection, WorktreeError> {
    tokio::task::spawn_blocking(move || inspect_sync(&args.project_path))
        .await
        .map_err(|error| task_join_error("worktree_inspect", error))?
}

#[command]
pub async fn worktree_create(args: CreateWorktreeArgs) -> Result<WorktreeInfo, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || create_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_create", error))?
}

#[command]
pub async fn worktree_list(args: ListWorktreesArgs) -> Result<Vec<WorktreeInfo>, WorktreeError> {
    tokio::task::spawn_blocking(move || list_sync(&args.project_path))
        .await
        .map_err(|error| task_join_error("worktree_list", error))?
}

#[command]
pub async fn worktree_remove(args: RemoveWorktreeArgs) -> Result<(), WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None)
        || crate::automations::is_project_locked(&args.worktree_path, None)
    {
        return Err(project_or_worktree_locked_error());
    }
    tokio::task::spawn_blocking(move || remove_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_remove", error))?
}

#[command]
pub async fn worktree_profile_scan(
    args: ProfileScanArgs,
) -> Result<WorktreeProfileScan, WorktreeError> {
    tokio::task::spawn_blocking(move || scan_sync(&args.project_path))
        .await
        .map_err(|error| task_join_error("worktree_profile_scan", error))?
}

#[command]
pub async fn worktree_apply_allowlist(
    args: ApplyAllowlistArgs,
) -> Result<Vec<AllowlistCopyOutcome>, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || apply_allowlist_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_apply_allowlist", error))?
}

#[command]
pub async fn worktree_review_inspect(
    args: WorktreeReviewInspectArgs,
) -> Result<WorktreeReviewInspection, WorktreeError> {
    tokio::task::spawn_blocking(move || inspect_review_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_review_inspect", error))?
}

#[command]
pub async fn worktree_land(
    args: lane_integrate::WorktreeLandArgs,
) -> Result<lane_integrate::WorktreeLandOutcome, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None)
        || crate::automations::is_project_locked(&args.worktree_path, None)
    {
        return Err(project_or_worktree_locked_error());
    }
    tokio::task::spawn_blocking(move || lane_integrate::land_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_land", error))?
}

#[command]
pub async fn worktree_undo_land(
    args: lane_integrate::WorktreeUndoLandArgs,
) -> Result<lane_integrate::WorktreeUndoLandOutcome, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || lane_integrate::undo_land_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_undo_land", error))?
}
#[command]
pub async fn worktree_delete_lane_branch(
    args: lane_integrate::DeleteLaneBranchArgs,
) -> Result<(), WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || lane_integrate::delete_lane_branch_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_delete_lane_branch", error))?
}

/// Commit e file del branch di corsia che eliminarlo farebbe perdere: serve
/// alla conferma "scarta il lavoro non integrato". Sola lettura.
#[command]
pub async fn worktree_lane_unintegrated_summary(
    args: lane_integrate::LaneBranchQueryArgs,
) -> Result<lane_integrate::LaneUnintegratedSummary, WorktreeError> {
    tokio::task::spawn_blocking(move || lane_integrate::lane_unintegrated_summary_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_lane_unintegrated_summary", error))?
}

/// Esiste il branch della corsia, ed e' integrato? Sola lettura: all'avvio
/// riconcilia le corsie rimaste in stato `integrating`.
#[command]
pub async fn worktree_lane_integration_state(
    args: lane_integrate::LaneBranchQueryArgs,
) -> Result<lane_integrate::LaneIntegrationState, WorktreeError> {
    tokio::task::spawn_blocking(move || lane_integrate::lane_integration_state_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_lane_integration_state", error))?
}

#[command]
pub async fn worktree_list_branches(
    args: ListBranchesArgs,
) -> Result<BranchListOutcome, WorktreeError> {
    tokio::task::spawn_blocking(move || list_branches_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_list_branches", error))?
}

#[command]
pub async fn worktree_attach_branch(
    args: AttachWorktreeArgs,
) -> Result<WorktreeInfo, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || attach_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_attach_branch", error))?
}

#[command]
pub async fn worktree_close_branch(args: lane_closure::CloseBranchArgs) -> Result<lane_closure::ClosedBranch, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || lane_closure::close_branch_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_close_branch", error))?
}

#[command]
pub async fn worktree_closed_restore(args: lane_closure::ClosedBranchArgs) -> Result<lane_closure::RestoredBranch, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || lane_closure::restore_closed_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_closed_restore", error))?
}

#[command]
pub async fn worktree_closed_undo(args: lane_closure::UndoClosedArgs) -> Result<lane_closure::RestoredBranch, WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || lane_closure::undo_closed_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_closed_undo", error))?
}

#[command]
pub async fn worktree_closed_delete_remote(args: lane_closure::ClosedRemoteArgs) -> Result<(), WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || lane_closure::delete_closed_remote_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_closed_delete_remote", error))?
}

#[command]
pub async fn worktree_republish_branch(args: lane_closure::RepublishArgs) -> Result<(), WorktreeError> {
    if crate::automations::is_project_locked(&args.project_path, None) {
        return Err(project_locked_error(&args.project_path));
    }
    tokio::task::spawn_blocking(move || lane_closure::republish_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_republish_branch", error))?
}

#[command]
pub async fn worktree_commit_contained(args: lane_closure::CommitContainedArgs) -> Result<bool, WorktreeError> {
    tokio::task::spawn_blocking(move || lane_closure::commit_contained_sync(args))
        .await
        .map_err(|error| task_join_error("worktree_commit_contained", error))?
}

#[command]
pub async fn worktree_closed_list(args: ListWorktreesArgs) -> Result<Vec<lane_closure::ClosedBranch>, WorktreeError> {
    tokio::task::spawn_blocking(move || lane_closure::closed_branches_sync(&args.project_path))
        .await
        .map_err(|error| task_join_error("worktree_closed_list", error))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::process_tree::LaneProcessControl;
    use crate::test_fs::{copy_dir_all, loose_head};
    use lane_integrate::WorktreeLandOutcome;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::LazyLock;

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct SeedRepository {
        root: PathBuf,
        commit: Option<String>,
        bare_remote: Option<PathBuf>,
    }

    static SEED_WITH_COMMIT: LazyLock<SeedRepository> = LazyLock::new(|| create_seed_repository(true));
    static SEED_UNBORN: LazyLock<SeedRepository> = LazyLock::new(|| create_seed_repository(false));
    static SEED_WITH_REMOTE: LazyLock<SeedRepository> = LazyLock::new(create_seed_repository_with_remote);
    struct TestRepository {
        container: PathBuf,
        root: PathBuf,
        nested: PathBuf,
        commit: Option<String>,
    }

    impl Drop for TestRepository {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.container);
        }
    }

    fn test_git(cwd: &Path, args: &[&str]) -> Output {
        let mut command = Command::new("git");
        command.current_dir(cwd).args(args);
        crate::git_env::sanitize(&mut command);
        let output = command
            .output()
            .expect("git deve essere disponibile nei test");
        assert!(
            output.status.success(),
            "git {:?}: {}",
            args,
            output_detail(&output)
        );
        output
    }

    // Scrive la configurazione Git in batch nel file `.git/config` per evitare
    // processi separati e disabilitare l'auto-maintenance ereditata anche dalle chiamate reali.
    fn write_fixture_git_config(git_dir: &Path) {
        let config_path = git_dir.join("config");
        let extra = "\n[user]\n\tname = OMP Studio Test\n\temail = studio-test@example.invalid\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n[tag]\n\tgpgsign = false\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n";
        let mut current = fs::read_to_string(&config_path).unwrap_or_default();
        current.push_str(extra);
        fs::write(&config_path, current).expect("impossibile scrivere la configurazione git del fixture");
    }

    fn add_remote(repo_root: &Path, name: &str, url: &str) {
        let config_path = repo_root.join(".git").join("config");
        let mut current = fs::read_to_string(&config_path).unwrap_or_default();
        let normalized_url = url.replace('\\', "/").replace('"', "\\\"");
        let section_header = format!("[remote \"{name}\"]");
        if let Some(pos) = current.find(&section_header) {
            let next_section = current[pos + 1..].find('[').map(|p| pos + 1 + p).unwrap_or(current.len());
            current.replace_range(pos..next_section, "");
        }
        current.push_str(&format!(
            "\n[remote \"{name}\"]\n\turl = \"{normalized_url}\"\n\tfetch = +refs/heads/*:refs/remotes/{name}/*\n"
        ));
        fs::write(&config_path, current).expect("scrittura remote config");
    }

    fn fast_rev_parse_head(cwd: &Path) -> Option<String> {
        let dot_git = cwd.join(".git");
        if dot_git.is_dir() {
            return loose_head(&dot_git);
        } else if dot_git.is_file() {
            let content = fs::read_to_string(&dot_git).ok()?;
            if let Some(gd) = content.trim().strip_prefix("gitdir: ") {
                let gd_trimmed = gd.trim();
                let raw_path = Path::new(gd_trimmed);
                let wt_gitdir = if raw_path.is_absolute() {
                    raw_path.to_path_buf()
                } else {
                    cwd.join(raw_path)
                };
                let head_file = wt_gitdir.join("HEAD");
                if let Ok(head) = fs::read_to_string(head_file) {
                    let trimmed = head.trim();
                    if trimmed.len() == 40 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
                        return Some(trimmed.to_string());
                    }
                    if let Some(ref_rel) = trimmed.strip_prefix("ref: ") {
                        let commondir_file = wt_gitdir.join("commondir");
                        if let Ok(cd) = fs::read_to_string(commondir_file) {
                            let cd_trimmed = cd.trim();
                            let p = Path::new(cd_trimmed);
                            let common = if p.is_absolute() {
                                p.to_path_buf()
                            } else {
                                wt_gitdir.join(p)
                            };
                            let ref_path = common.join(ref_rel.trim());
                            if let Ok(c) = fs::read_to_string(ref_path) {
                                let sha = c.trim();
                                if sha.len() == 40 && sha.chars().all(|c| c.is_ascii_hexdigit()) {
                                    return Some(sha.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
        None
    }

    fn sha_of(cwd: &Path) -> String {
        if let Some(sha) = fast_rev_parse_head(cwd) {
            return sha;
        }
        String::from_utf8_lossy(&test_git(cwd, &["rev-parse", "HEAD"]).stdout)
            .trim()
            .to_string()
    }

    fn get_seed_repository(with_commit: bool) -> &'static SeedRepository {
        if with_commit {
            &SEED_WITH_COMMIT
        } else {
            &SEED_UNBORN
        }
    }

    /// Cartella temporanea vuota, riservata a questo processo di test.
    fn fresh_container(label: &str) -> PathBuf {
        let container = std::env::temp_dir().join(format!("omp-studio-worktrees-{}-{label}", std::process::id()));
        let _ = fs::remove_dir_all(&container);
        fs::create_dir_all(&container).expect("creazione container test");
        container
    }

    fn create_seed_repository(with_commit: bool) -> SeedRepository {
        let seed_container = fresh_container(if with_commit { "seed-committed" } else { "seed-unborn" });
        let root = seed_container.join("Repo Con Spazi");
        fs::create_dir_all(&root).expect("creazione seed root");
        test_git(&root, &["-c", "init.defaultRefFormat=files", "init", "--initial-branch=main", "--object-format=sha1"]);
        write_fixture_git_config(&root.join(".git"));
        let nested = root.join("cartella con spazi");
        fs::create_dir_all(&nested).expect("creazione seed nested");

        let commit = if with_commit {
            fs::write(nested.join("tracked.txt"), "contenuto\n")
                .expect("scrittura tracked.txt seed");
            test_git(&root, &["add", "."]);
            test_git(&root, &["commit", "-m", "commit iniziale"]);
            Some(sha_of(&root))
        } else {
            None
        };

        SeedRepository {
            root,
            commit,
            bare_remote: None,
        }
    }

    fn create_seed_repository_with_remote() -> SeedRepository {
        let seed_container = fresh_container("seed-with-remote");

        let remote_bare = seed_container.join("bare_remote.git");
        test_git(
            &seed_container,
            &[
                "-c",
                "init.defaultRefFormat=files",
                "init",
                "--bare",
                "--initial-branch=main",
                "--object-format=sha1",
                "bare_remote.git",
            ],
        );
        write_fixture_git_config(&remote_bare);

        let root = seed_container.join("Repo Con Spazi");
        fs::create_dir_all(&root).expect("creazione seed root with remote");
        test_git(
            &root,
            &[
                "-c",
                "init.defaultRefFormat=files",
                "init",
                "--initial-branch=main",
                "--object-format=sha1",
            ],
        );
        write_fixture_git_config(&root.join(".git"));
        let bare_str = path_string(&remote_bare).unwrap();
        add_remote(&root, "origin", &bare_str);

        let nested = root.join("cartella con spazi");
        fs::create_dir_all(&nested).expect("creazione seed nested with remote");

        fs::write(nested.join("tracked.txt"), "contenuto\n")
            .expect("scrittura tracked.txt seed with remote");
        test_git(&root, &["add", "."]);
        test_git(&root, &["commit", "-m", "commit iniziale"]);
        test_git(&root, &["push", "-u", "origin", "main"]);

        let commit = sha_of(&root);

        SeedRepository {
            root,
            commit: Some(commit),
            bare_remote: Some(remote_bare),
        }
    }

    fn repository(with_commit: bool) -> TestRepository {
        let seed = get_seed_repository(with_commit);
        let container = fresh_container(&TEST_COUNTER.fetch_add(1, Ordering::Relaxed).to_string());
        let root = container.join("Repo Con Spazi");
        copy_dir_all(&seed.root, &root).expect("copia isolata del seed repo");
        let nested = root.join("cartella con spazi");

        TestRepository {
            container,
            root,
            nested,
            commit: seed.commit.clone(),
        }
    }

    fn repository_with_remote() -> TestRepository {
        let seed = &*SEED_WITH_REMOTE;
        let container = fresh_container(&TEST_COUNTER.fetch_add(1, Ordering::Relaxed).to_string());

        let remote_bare = container.join("bare_remote.git");
        copy_dir_all(seed.bare_remote.as_ref().unwrap(), &remote_bare)
            .expect("copia isolata remote_bare");

        let root = container.join("Repo Con Spazi");
        copy_dir_all(&seed.root, &root).expect("copia isolata del seed repo with remote");

        let remote_str = path_string(&remote_bare).unwrap();
        add_remote(&root, "origin", &remote_str);

        let nested = root.join("cartella con spazi");

        TestRepository {
            container,
            root,
            nested,
            commit: seed.commit.clone(),
        }
    }

    fn create_test_branch(cwd: &Path, name: &str) {
        let head_sha = sha_of(cwd);
        let branch_ref = cwd.join(".git").join("refs").join("heads").join(name);
        fs::create_dir_all(branch_ref.parent().unwrap()).unwrap();
        fs::write(branch_ref, format!("{}\n", head_sha)).unwrap();
    }

    fn create_remote_branch(repo: &TestRepository, remote_bare_name: &str, branch: &str, sha: &str) {
        create_remote_branch_in(repo, "origin", remote_bare_name, branch, sha);
    }

    /// Crea il ramo nel bare e il ref di tracking del remote indicato: un
    /// repository puo' avere piu' remote e non devono chiamarsi `origin`.
    fn create_remote_branch_in(
        repo: &TestRepository,
        remote: &str,
        remote_bare_name: &str,
        branch: &str,
        sha: &str,
    ) {
        let bare = repo.container.join(remote_bare_name);
        let bare_ref = bare.join("refs").join("heads").join(branch);
        fs::create_dir_all(bare_ref.parent().unwrap()).unwrap();
        fs::write(bare_ref, format!("{}\n", sha)).unwrap();

        let tracking_ref = repo
            .root
            .join(".git")
            .join("refs")
            .join("remotes")
            .join(remote)
            .join(branch);
        fs::create_dir_all(tracking_ref.parent().unwrap()).unwrap();
        fs::write(tracking_ref, format!("{}\n", sha)).unwrap();
    }

    /// Secondo remote bare dentro il container del test, con URL locale (un
    /// server non GitHub si comporta allo stesso modo davanti a Git).
    fn add_bare_remote(repo: &TestRepository, name: &str) -> PathBuf {
        let bare_name = format!("{}_{}.git", name, "remote");
        test_git(
            &repo.container,
            &[
                "-c",
                "init.defaultRefFormat=files",
                "init",
                "--bare",
                "--initial-branch=main",
                "--object-format=sha1",
                &bare_name,
            ],
        );
        let bare = repo.container.join(&bare_name);
        add_remote(&repo.root, name, &path_string(&bare).unwrap());
        bare
    }

    fn create_args(repo: &TestRepository, lane_id: &str) -> CreateWorktreeArgs {
        CreateWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            lane_id: lane_id.to_string(),
            base_commit: repo.commit.clone().unwrap(),
            target_branch: "main".to_string(),
        }
    }

    #[test]
    fn crea_elenca_e_rimuove_un_worktree_fratello_da_una_sottocartella() {
        let repo = repository(true);
        let inspection = inspect_sync(&path_string(&repo.nested).unwrap()).unwrap();
        assert_eq!(inspection.head_state, RepositoryHeadState::Attached);
        assert_eq!(inspection.relative_subpath, "cartella con spazi");

        let created = create_sync(create_args(&repo, "lane-01")).unwrap();
        assert_eq!(created.branch.as_deref(), Some("omp/lane-lane-01"));
        assert_eq!(created.target_branch.as_deref(), Some("main"));
        assert!(created.managed_by_studio);
        assert!(Path::new(&created.worktree_path)
            .file_name()
            .is_some_and(|name| name == ".omp-wt-repo-con-spazi-lane-01"));
        assert!(created.workspace_path.ends_with("cartella con spazi"));

        let listed = list_sync(&path_string(&repo.nested).unwrap()).unwrap();
        let lane = listed
            .iter()
            .find(|entry| entry.branch.as_deref() == Some("omp/lane-lane-01"))
            .unwrap();
        assert!(lane.managed_by_studio);
        assert_eq!(lane.base_commit, repo.commit);
        assert_eq!(lane.target_branch.as_deref(), Some("main"));

        let collision = create_sync(create_args(&repo, "lane-01")).unwrap_err();
        assert_eq!(collision.code, WorktreeErrorCode::PathCollision);

        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
        assert!(!Path::new(&created.worktree_path).exists());
    }

    #[test]
    fn eliminazione_ramo_senza_corsia_preserva_file_locali_e_libera_il_checkout_pulito() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "wt-2")).unwrap();
        let root = Path::new(&created.worktree_path);
        let project = path_string(&repo.nested).unwrap();
        let delete = |force| crate::git_branches::ops::delete_branch(
            &project, "omp/lane-wt-2", force, None, false,
        );
        let local = root.join("prova.html");
        fs::write(&local, "locale").unwrap();
        let dirty = delete(true).unwrap_err();
        assert_eq!(dirty.code, crate::git_branches::GitOpErrorCode::Protected);
        assert_eq!(fs::read_to_string(&local).unwrap(), "locale");
        fs::write(repo.root.join(".git/info/exclude"), "prova.html\n").unwrap();
        let ignored = delete(true).unwrap_err();
        assert_eq!(ignored.code, crate::git_branches::GitOpErrorCode::IgnoredFiles);
        assert!(ignored.detail.unwrap_or_default().contains("prova.html"));
        assert_eq!(fs::read_to_string(&local).unwrap(), "locale");
        fs::remove_file(local).unwrap();
        assert!(delete(false).unwrap().deleted_local);
        assert!(!root.exists());
        assert!(!crate::git_branches::ref_exists(&repo.root, "refs/heads/omp/lane-wt-2"));
    }

    #[test]
    fn rifiuta_traversal_path_non_registrati_e_worktree_sporchi() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "safe-02")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        let dirty_file = worktree.join("non-tracciato.txt");
        fs::write(&dirty_file, "da conservare").unwrap();

        let dirty = remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap_err();
        assert_eq!(dirty.code, WorktreeErrorCode::DirtyWorktree);
        assert!(dirty_file.exists());

        let arbitrary = repo.container.join(".omp-wt-repo-con-spazi-arbitrario");
        fs::create_dir_all(&arbitrary).unwrap();
        let unmanaged = remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: path_string(&arbitrary).unwrap(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap_err();
        assert_eq!(unmanaged.code, WorktreeErrorCode::UnmanagedWorktree);
        assert!(arbitrary.exists());

        let traversal = format!(
            "{}{}..{}{}",
            created.worktree_path,
            std::path::MAIN_SEPARATOR,
            std::path::MAIN_SEPARATOR,
            worktree.file_name().unwrap().to_string_lossy()
        );
        let traversal_error = remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: traversal,
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap_err();
        assert_eq!(traversal_error.code, WorktreeErrorCode::PathTraversal);
        assert!(worktree.exists());

        fs::remove_file(dirty_file).unwrap();
        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path,
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
    }

    /// Processo di prova posseduto dal test: nessun PID reale, la stessa
    /// interfaccia di proprieta' che usano PTY e RPC.
    struct FakeLaneProcess {
        alive: std::sync::atomic::AtomicBool,
    }

    impl FakeLaneProcess {
        fn new() -> std::sync::Arc<Self> {
            std::sync::Arc::new(Self {
                alive: std::sync::atomic::AtomicBool::new(true),
            })
        }
    }

    impl crate::process_tree::LaneProcessControl for FakeLaneProcess {
        fn is_alive(&self) -> bool {
            self.alive.load(Ordering::Relaxed)
        }

        fn stop_and_wait(&self) {
            self.alive.store(false, Ordering::Relaxed);
        }
    }

    fn register_fake(
        owner_id: u64,
        project: &str,
        lane: &str,
        root: &Path,
        control: std::sync::Arc<FakeLaneProcess>,
    ) {
        crate::process_tree::register_lane_process(crate::process_tree::LaneProcessRegistration {
            kind: crate::process_tree::LaneProcessKind::Terminal,
            owner_id,
            project_id: project.to_string(),
            lane_id: lane.to_string(),
            workspace_root: path_string(root).unwrap(),
            pid: Some(4242),
            label: "Terminale".to_string(),
            control,
        });
    }

    #[test]
    fn w11_blocca_la_rimozione_finche_la_corsia_ha_processi_attivi() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "proc-11")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);

        let lane_process = FakeLaneProcess::new();
        let main_process = FakeLaneProcess::new();
        register_fake(
            7701,
            "proj-w11",
            "wt-proc-11",
            &worktree,
            lane_process.clone(),
        );
        register_fake(7702, "proj-w11", "main", &repo.root, main_process.clone());

        // Senza consenso esplicito la rimozione e' rifiutata e non tocca nulla.
        let blocked = remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap_err();
        assert_eq!(blocked.code, WorktreeErrorCode::ProcessesActive);
        assert!(blocked.detail.unwrap_or_default().contains("PID 4242"));
        assert!(worktree.exists());
        assert!(lane_process.is_alive());

        // "Arresta processi e rimuovi": ferma solo cio' che gira nel worktree.
        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: true,
            discard_ignored: false,
        })
        .unwrap();
        assert!(!worktree.exists());
        assert!(!lane_process.is_alive());
        assert!(main_process.is_alive());
        assert_eq!(
            crate::process_tree::lane_processes_for("proj-w11", "main").len(),
            1
        );

        crate::process_tree::unregister_lane_process(
            crate::process_tree::LaneProcessKind::Terminal,
            7702,
        );
    }

    #[test]
    fn distingue_repository_non_git_unborn_e_detached() {
        let not_git = std::env::temp_dir().join(format!(
            "omp-studio-not-git-{}-{}",
            std::process::id(),
            TEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&not_git);
        fs::create_dir_all(&not_git).unwrap();
        let not_git_error = inspect_sync(&path_string(&not_git).unwrap()).unwrap_err();
        assert_eq!(not_git_error.code, WorktreeErrorCode::NotGitRepository);
        fs::remove_dir_all(not_git).unwrap();

        let unborn = repository(false);
        let inspection = inspect_sync(&path_string(&unborn.root).unwrap()).unwrap();
        assert_eq!(inspection.head_state, RepositoryHeadState::Unborn);
        let list_error = list_sync(&path_string(&unborn.root).unwrap()).unwrap_err();
        assert_eq!(list_error.code, WorktreeErrorCode::NoCommits);

        let detached = repository(true);
        test_git(&detached.root, &["checkout", "--detach"]);
        let inspection = inspect_sync(&path_string(&detached.root).unwrap()).unwrap();
        assert_eq!(inspection.head_state, RepositoryHeadState::Detached);
        // Il target e' esplicito: una copia principale staccata non impedisce
        // di creare una corsia isolata (RAM-020).
        let created = create_sync(create_args(&detached, "detached-03")).unwrap();
        assert_eq!(created.branch.as_deref(), Some("omp/lane-detached-03"));
        assert!(Path::new(&created.worktree_path).exists());
        let mut bogus = create_args(&detached, "detached-04");
        bogus.target_branch = "inesistente".to_string();
        let create_error = create_sync(bogus).unwrap_err();
        assert_eq!(create_error.code, WorktreeErrorCode::InvalidTargetBranch);

        // Senza target esplicito ne' ramo convenzionale l'apertura resta un
        // errore dichiarato, non un target inventato.
        let lone = repository(true);
        create_test_branch(&lone.root, "feat-solo");
        test_git(&lone.root, &["checkout", "--detach"]);
        test_git(&lone.root, &["branch", "-D", "main"]);
        let errors = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&lone.root).unwrap(),
            branch: "feat-solo".to_string(),
            lane_id: "detached-05".to_string(),
            kind: BranchKind::Local,
        })
        .unwrap_err();
        assert_eq!(errors.code, WorktreeErrorCode::DetachedHead);
    }

    fn write_file(path: &Path, contents: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    /// Repository misto: progetto .NET Framework legacy con `packages.config`,
    /// frontend Vite/Svelte, cartelle rigenerabili e file locali non versionati.
    fn mixed_stack_repository() -> TestRepository {
        let repo = repository(true);
        write_file(
            &repo.root.join("Legacy/Legacy.vbproj"),
            "<Project ToolsVersion=\"15.0\">\n  <PropertyGroup>\n    <TargetFrameworkVersion>v4.6.2</TargetFrameworkVersion>\n  </PropertyGroup>\n</Project>\n",
        );
        write_file(
            &repo.root.join("Legacy/packages.config"),
            "<packages><package id=\"Newtonsoft.Json\" version=\"13.0.1\" /></packages>\n",
        );
        write_file(&repo.root.join("Legacy/Web.config"), "<configuration />\n");
        write_file(&repo.root.join("Legacy/bin/Legacy.dll"), "binario");
        write_file(&repo.root.join("Legacy/obj/Debug/temp.cache"), "cache");
        write_file(
            &repo
                .root
                .join("packages/Newtonsoft.Json.13.0.1/lib/net45/lib.dll"),
            &"x".repeat(2048),
        );
        write_file(
            &repo.root.join("frontend/package.json"),
            "{\"dependencies\":{\"svelte\":\"^5.0.0\"},\"devDependencies\":{\"vite\":\"^5.0.0\"}}",
        );
        write_file(
            &repo.root.join("frontend/vite.config.ts"),
            "export default {};\n",
        );
        write_file(
            &repo.root.join("frontend/node_modules/left-pad/index.js"),
            "module.exports = 1;",
        );
        write_file(
            &repo.root.join(".gitignore"),
            "bin/\nobj/\npackages/\nnode_modules/\n.env\n",
        );
        write_file(
            &repo.root.join("Parametri.ini"),
            "[db]\nserver=piesqlsrv01\n",
        );
        write_file(
            &repo.root.join("frontend/.env"),
            "VITE_API=http://localhost\n",
        );
        write_file(&repo.root.join("dump.ini"), &"y".repeat(128 * 1024));
        write_file(&repo.root.join("uno/due/tre/secrets.json"), "{}");
        repo
    }

    #[test]
    fn profila_stack_misto_con_evidenza_e_propone_solo_i_file_locali_piccoli() {
        let repo = mixed_stack_repository();
        let scan = scan_sync(&path_string(&repo.root).unwrap()).unwrap();

        let vbproj = scan
            .manifests
            .iter()
            .find(|entry| entry.relative_path == "Legacy/Legacy.vbproj")
            .expect("il progetto legacy deve essere rilevato");
        assert_eq!(vbproj.kind, ManifestKind::VbProject);
        assert_eq!(vbproj.sdk_style, Some(false));
        assert_eq!(vbproj.package_reference, Some(false));
        assert_eq!(vbproj.target_frameworks, vec!["v4.6.2".to_string()]);
        assert_eq!(vbproj.directory, "Legacy");

        let package_json = scan
            .manifests
            .iter()
            .find(|entry| entry.relative_path == "frontend/package.json")
            .expect("il manifesto Node deve essere rilevato");
        assert_eq!(
            package_json.dependencies,
            vec!["svelte".to_string(), "vite".to_string()]
        );
        assert!(scan
            .manifests
            .iter()
            .any(|entry| entry.kind == ManifestKind::PackagesConfig));
        assert!(scan
            .manifests
            .iter()
            .any(|entry| entry.kind == ManifestKind::ViteConfig));
        assert!(scan
            .manifests
            .iter()
            .any(|entry| entry.kind == ManifestKind::WebConfig));

        for expected in [
            "Legacy/bin",
            "Legacy/obj",
            "packages",
            "frontend/node_modules",
        ] {
            assert!(
                scan.generated_directories.iter().any(|dir| dir == expected),
                "cartella generata assente: {} in {:?}",
                expected,
                scan.generated_directories
            );
        }
        // Nessun manifesto viene letto dentro le cartelle rigenerabili.
        assert!(!scan
            .manifests
            .iter()
            .any(|entry| entry.relative_path.contains("node_modules")
                || entry.relative_path.contains("/bin/")));

        let packages = scan
            .packages_directories
            .iter()
            .find(|entry| entry.relative_path == "packages")
            .expect("la cartella packages deve essere stimata");
        assert!(packages.bytes >= 2048);
        assert_eq!(packages.file_count, 1);

        let candidates: Vec<&str> = scan
            .untracked_candidates
            .iter()
            .map(|candidate| candidate.relative_path.as_str())
            .collect();
        assert_eq!(candidates, vec!["Parametri.ini", "frontend/.env"]);
        let parametri = &scan.untracked_candidates[0];
        assert_eq!(parametri.rule, CandidateRule::IniFile);
        assert!(!parametri.ignored);
        assert!(scan.untracked_candidates[1].ignored);
        assert_eq!(scan.native_caches.len(), 1);
        assert_eq!(scan.native_caches[0].kind, NativeCacheKind::Nuget);
    }

    #[test]
    fn copia_nel_worktree_solo_i_percorsi_consentiti() {
        let repo = mixed_stack_repository();
        let created = create_sync(create_args(&repo, "profile-10")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);

        let outcomes = apply_allowlist_sync(ApplyAllowlistArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            files: vec![
                "Parametri.ini".to_string(),
                "../fuga.txt".to_string(),
                "Legacy/bin/Legacy.dll".to_string(),
                "assente.ini".to_string(),
            ],
        })
        .unwrap();

        assert_eq!(outcomes[0].status, AllowlistCopyStatus::Copied);
        assert_eq!(outcomes[1].status, AllowlistCopyStatus::Rejected);
        assert_eq!(outcomes[2].status, AllowlistCopyStatus::Rejected);
        assert_eq!(outcomes[3].status, AllowlistCopyStatus::SourceMissing);

        let copied = worktree.join("Parametri.ini");
        assert_eq!(
            fs::read_to_string(&copied).unwrap(),
            fs::read_to_string(repo.root.join("Parametri.ini")).unwrap()
        );
        assert!(!worktree.join("Legacy/bin/Legacy.dll").exists());

        let repeated = apply_allowlist_sync(ApplyAllowlistArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            files: vec!["Parametri.ini".to_string()],
        })
        .unwrap();
        assert_eq!(repeated[0].status, AllowlistCopyStatus::AlreadyPresent);

        let estraneo = repo.container.join(".omp-wt-repo-con-spazi-estraneo");
        fs::create_dir_all(&estraneo).unwrap();
        let error = apply_allowlist_sync(ApplyAllowlistArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: path_string(&estraneo).unwrap(),
            files: vec!["Parametri.ini".to_string()],
        })
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::UnmanagedWorktree);
        assert!(!estraneo.join("Parametri.ini").exists());
    }

    #[test]
    fn review_inspect_non_muta_il_target() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "lane-review")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);

        fs::write(worktree.join("lane-file.txt"), "riga 1\nriga 2\n").unwrap();
        test_git(&worktree, &["add", "lane-file.txt"]);
        test_git(&worktree, &["commit", "-m", "aggiunto file corsia"]);

        fs::write(
            worktree.join("untracked-lane.txt"),
            "nuova riga untracked\n",
        )
        .unwrap();

        fs::write(
            repo.root.join("dirty-target.txt"),
            "modifica utente target\n",
        )
        .unwrap();

        let inspection = inspect_review_sync(WorktreeReviewInspectArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            target_branch: Some("main".to_string()),
        })
        .unwrap();

        assert_eq!(inspection.target_branch, "main");
        assert!(inspection.is_target_dirty, "Target deve risultare dirty");
        assert!(
            inspection
                .target_dirty_files
                .iter()
                .any(|f| f.ends_with("dirty-target.txt")),
            "dirty-target.txt deve comparire nei file dirty del target"
        );
        assert_eq!(inspection.commits.len(), 1);
        assert_eq!(inspection.commits[0].subject, "aggiunto file corsia");

        let tracked_diff = inspection
            .files
            .iter()
            .find(|f| f.path.ends_with("lane-file.txt"))
            .expect("lane-file.txt deve essere presente nel diff");
        assert_eq!(tracked_diff.additions, 2);
        assert!(!tracked_diff.is_untracked);

        let untracked_diff = inspection
            .files
            .iter()
            .find(|f| f.path.ends_with("untracked-lane.txt"))
            .expect("untracked-lane.txt deve essere presente nel diff");
        assert_eq!(untracked_diff.additions, 1);
        assert!(untracked_diff.is_untracked);

        assert!(repo.root.join("dirty-target.txt").exists());
        assert!(!repo.root.join("lane-file.txt").exists());
        assert!(!repo.root.join("untracked-lane.txt").exists());
    }


    /// P0-1: `GIT_DIR`/`GIT_WORK_TREE` ereditati dal processo padre (un hook,
    /// un terminale che lancia Studio) non devono spostare un comando git su
    /// un altro repository. Si impostano sul `Command`, come li erediterebbe
    /// il figlio, e `sanitize` deve toglierli.
    #[test]
    fn git_dir_ereditato_non_cambia_repository() {
        let repo = repository(true);
        let other = repository(true);
        let expected = String::from_utf8_lossy(
            &test_git(&repo.root, &["rev-parse", "--show-toplevel"]).stdout,
        )
        .trim()
        .to_string();

        let mut command = Command::new("git");
        command
            .current_dir(&repo.root)
            .args(["rev-parse", "--show-toplevel"])
            .env("GIT_DIR", other.root.join(".git"))
            .env("GIT_WORK_TREE", &other.root);
        crate::git_env::sanitize(&mut command);
        let out = command.output().expect("git nei test");
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert_eq!(
            String::from_utf8_lossy(&out.stdout).trim(),
            expected,
            "GIT_DIR ereditato ha spostato il comando sul repository sbagliato"
        );
    }

    /// P0-2: con un rebase a meta' nella corsia (o un merge nel checkout
    /// principale) la pipeline non deve committare ne' spostare il target.
    #[test]
    fn integrazione_rifiutata_con_operazione_in_corso() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "rb02")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "nota-rb.txt", "corsia\n", "lavoro corsia");
        let target_before = sha_of(&repo.root);

        let rebase_dir = crate::github::copies::git_path(&worktree, "rebase-merge")
            .expect("percorso rebase-merge della corsia");
        fs::create_dir_all(&rebase_dir).unwrap();
        let error = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "rb02",
            "Obiettivo",
        ))
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::OperationInProgress);
        assert_eq!(sha_of(&repo.root), target_before, "il target non deve muoversi");
        assert!(!repo.root.join("nota-rb.txt").exists());
        fs::remove_dir_all(&rebase_dir).unwrap();

        let merge_head = crate::github::copies::git_path(&repo.root, "MERGE_HEAD")
            .expect("percorso MERGE_HEAD del checkout principale");
        fs::write(&merge_head, format!("{target_before}\n")).unwrap();
        let error = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "rb02",
            "Obiettivo",
        ))
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::OperationInProgress);
        assert_eq!(sha_of(&repo.root), target_before, "il target non deve muoversi");
        let _ = fs::remove_file(&merge_head);
    }

    fn subjects_of(cwd: &Path) -> Vec<String> {
        String::from_utf8_lossy(&test_git(cwd, &["log", "--format=%s"]).stdout)
            .lines()
            .map(str::to_string)
            .filter(|line| !line.is_empty())
            .collect()
    }

    fn commit_file(cwd: &Path, relative: &str, contents: &str, message: &str) {
        let path = cwd.join(relative);
        fs::write(&path, contents).unwrap();
        test_git(cwd, &["add", "--", relative]);
        test_git(cwd, &["commit", "-m", message]);
    }

    fn land_request(
        repo: &TestRepository,
        worktree: &str,
        lane_id: &str,
        message: &str,
    ) -> lane_integrate::WorktreeLandArgs {
        lane_integrate::WorktreeLandArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: worktree.to_string(),
            lane_id: lane_id.to_string(),
            target_branch: Some("main".to_string()),
            message: message.to_string(),
            exempt_owners: Vec::new(),
        }
    }

    #[test]
    fn squash_crea_un_commit_e_il_ritento_non_ne_crea_un_altro() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "sq13")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "nota.txt", "dalla corsia\n", "lavoro corsia");
        let lane = sha_of(&worktree);
        let before = subjects_of(&repo.root);

        let first = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "sq13",
            "Obiettivo della corsia",
        ))
        .unwrap();
        let commit = match first {
            WorktreeLandOutcome::Integrated { commit, .. } => commit,
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        };
        assert_eq!(sha_of(&repo.root), commit);
        let blob = test_git(&repo.root, &["show", "HEAD:nota.txt"]);
        assert_eq!(String::from_utf8_lossy(&blob.stdout), "dalla corsia\n");
        let log = test_git(&repo.root, &["log", "-1", "--format=%B"]);
        let body = String::from_utf8_lossy(&log.stdout);
        assert!(body.contains("Obiettivo della corsia"));
        assert!(body.contains(&format!("OMP-Lane-Head: {lane}")));
        assert_eq!(subjects_of(&repo.root).len(), before.len() + 1);
        assert!(worktree.join("nota.txt").exists());

        let again = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "sq13",
            "Obiettivo della corsia",
        ))
        .unwrap();
        match again {
            WorktreeLandOutcome::AlreadyIntegrated {
                commit: again_commit,
                ..
            } => {
                assert_eq!(again_commit, commit);
            }
            other => panic!("Atteso AlreadyIntegrated, ottenuto {:?}", other),
        }
        assert_eq!(subjects_of(&repo.root).len(), before.len() + 1);

        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
        assert!(!worktree.exists());
        assert!(branch_exists(
            &discover_repository(&path_string(&repo.root).unwrap()).unwrap(),
            "omp/lane-sq13"
        )
        .unwrap());

        let refused =
            lane_integrate::delete_lane_branch_sync(lane_integrate::DeleteLaneBranchArgs {
                project_path: path_string(&repo.root).unwrap(),
                lane_id: "sq13".to_string(),
                confirm: false,
                discard_unintegrated: false,
            })
            .unwrap_err();
        assert_eq!(refused.code, WorktreeErrorCode::ConfirmationRequired);
        assert!(branch_exists(
            &discover_repository(&path_string(&repo.root).unwrap()).unwrap(),
            "omp/lane-sq13"
        )
        .unwrap());

        lane_integrate::delete_lane_branch_sync(lane_integrate::DeleteLaneBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: "sq13".to_string(),
            confirm: true,
            discard_unintegrated: false,
        })
        .unwrap();
        assert!(!branch_exists(
            &discover_repository(&path_string(&repo.root).unwrap()).unwrap(),
            "omp/lane-sq13"
        )
        .unwrap());
        assert_eq!(sha_of(&repo.root), commit);
    }

    #[test]
    fn rifiuta_messaggio_vuoto_e_branch_non_integrato() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "dy13")).unwrap();
        let target = sha_of(&repo.root);

        let empty =
            lane_integrate::land_sync(land_request(&repo, &created.worktree_path, "dy13", "   "))
                .unwrap_err();
        assert_eq!(empty.code, WorktreeErrorCode::MessageInvalid);
        assert_eq!(sha_of(&repo.root), target);

        let unknown =
            lane_integrate::delete_lane_branch_sync(lane_integrate::DeleteLaneBranchArgs {
                project_path: path_string(&repo.root).unwrap(),
                lane_id: "dy13".to_string(),
                confirm: true,
                discard_unintegrated: false,
            })
            .unwrap_err();
        assert_eq!(unknown.code, WorktreeErrorCode::WorktreeInUse);
        assert!(branch_exists(
            &discover_repository(&path_string(&repo.root).unwrap()).unwrap(),
            "omp/lane-dy13"
        )
        .unwrap());
    }

    #[test]
    fn land_con_modifiche_non_committate_e_target_avanzato_integra_e_ritento_idempotente() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "ln01")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        fs::write(
            worktree.join("lane-uncommitted.txt"),
            "dalla corsia uncommitted\n",
        )
        .unwrap();
        commit_file(
            &repo.root,
            "target-file.txt",
            "dal target\n",
            "target commit",
        );
        let target_sha_before = sha_of(&repo.root);
        let before_subjects = subjects_of(&repo.root);

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "ln01",
            "Integrazione ln01",
        ))
        .unwrap();

        let (commit, previous_target, files) = match outcome {
            WorktreeLandOutcome::Integrated {
                commit,
                previous_target,
                files,
                ..
            } => (commit, previous_target, files),
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        };

        assert_eq!(previous_target, target_sha_before);
        assert_eq!(sha_of(&repo.root), commit);
        assert_eq!(
            fs::read_to_string(repo.root.join("target-file.txt")).unwrap(),
            "dal target\n"
        );
        assert_eq!(
            fs::read_to_string(repo.root.join("lane-uncommitted.txt")).unwrap(),
            "dalla corsia uncommitted\n"
        );
        assert_eq!(subjects_of(&repo.root).len(), before_subjects.len() + 1);
        let log = test_git(&repo.root, &["log", "-1", "--format=%B"]);
        let body = String::from_utf8_lossy(&log.stdout);
        assert!(body.contains("OMP-Lane-Head:"));
        assert!(body.contains("OMP-Lane-Id: ln01"));
        assert!(files.iter().any(|f| f.ends_with("lane-uncommitted.txt")));

        // Ritento -> already_integrated
        let again = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "ln01",
            "Integrazione ln01",
        ))
        .unwrap();
        match again {
            WorktreeLandOutcome::AlreadyIntegrated {
                commit: again_commit,
                ..
            } => {
                assert_eq!(again_commit, commit);
            }
            other => panic!("Atteso AlreadyIntegrated, ottenuto {:?}", other),
        }
        assert_eq!(subjects_of(&repo.root).len(), before_subjects.len() + 1);
    }

    #[test]
    fn land_con_conflitto_ritorna_conflitti_e_dopo_risoluzione_integra() {
        let repo = repository(true);
        commit_file(&repo.root, "shared.txt", "riga base\n", "base shared");
        let created = create_sync(create_args(&repo, "cf02")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);

        commit_file(
            &repo.root,
            "shared.txt",
            "modifica target\n",
            "target modifica shared",
        );
        let target_sha_before = sha_of(&repo.root);

        commit_file(
            &worktree,
            "shared.txt",
            "modifica corsia\n",
            "lane modifica shared",
        );

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "cf02",
            "Merge conflitto",
        ))
        .unwrap();

        match outcome {
            WorktreeLandOutcome::Conflicts { files, .. } => {
                assert!(files.iter().any(|f| f.ends_with("shared.txt")));
            }
            other => panic!("Atteso Conflicts, ottenuto {:?}", other),
        }

        assert_eq!(sha_of(&repo.root), target_sha_before);
        assert_eq!(
            fs::read_to_string(repo.root.join("shared.txt")).unwrap(),
            "modifica target\n"
        );
        assert!(!lane_integrate::unmerged_paths(&worktree)
            .unwrap()
            .is_empty());
        assert!(fs::read_to_string(worktree.join("shared.txt"))
            .unwrap()
            .contains("<<<<<<<"));

        // Risoluzione conflitto (modifica file + git add, senza commit)
        fs::write(worktree.join("shared.txt"), "modifica risolta insieme\n").unwrap();
        test_git(&worktree, &["add", "shared.txt"]);

        let resolved = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "cf02",
            "Risolto conflitto",
        ))
        .unwrap();

        match resolved {
            WorktreeLandOutcome::Integrated { commit, .. } => {
                assert_eq!(sha_of(&repo.root), commit);
                assert_eq!(
                    fs::read_to_string(repo.root.join("shared.txt")).unwrap(),
                    "modifica risolta insieme\n"
                );
            }
            other => panic!("Atteso Integrated dopo risoluzione, ottenuto {:?}", other),
        }
    }

    #[test]
    fn land_con_target_sporco_su_file_disgiunto_preserva_modifica_locale() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "cl03")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);

        commit_file(
            &worktree,
            "lane-feature.txt",
            "feature dalla corsia\n",
            "feature corsia",
        );
        fs::write(
            repo.root.join("target-dirty-local.txt"),
            "modifica locale target non committata\n",
        )
        .unwrap();

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "cl03",
            "Integra feature",
        ))
        .unwrap();

        match outcome {
            WorktreeLandOutcome::Integrated { commit, .. } => {
                assert_eq!(sha_of(&repo.root), commit);
            }
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        }

        assert!(repo.root.join("target-dirty-local.txt").exists());
        assert_eq!(
            fs::read_to_string(repo.root.join("target-dirty-local.txt")).unwrap(),
            "modifica locale target non committata\n"
        );
        assert_eq!(
            fs::read_to_string(repo.root.join("lane-feature.txt")).unwrap(),
            "feature dalla corsia\n"
        );
    }

    #[test]
    fn land_con_target_sporco_su_stesso_file_va_in_coda_senza_modificare_target() {
        let repo = repository(true);
        commit_file(
            &repo.root,
            "shared-file.txt",
            "iniziale\n",
            "commit iniziale shared",
        );
        // Base = HEAD attuale: con il commit iniziale il file nascerebbe su
        // entrambi i lati (add/add) e l'esito sarebbe un conflitto, non la coda.
        let mut args = create_args(&repo, "ov04");
        args.base_commit = sha_of(&repo.root);
        let created = create_sync(args).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);

        commit_file(
            &worktree,
            "shared-file.txt",
            "cambiato in corsia\n",
            "corsia update shared",
        );
        let target_sha_before = sha_of(&repo.root);
        fs::write(repo.root.join("shared-file.txt"), "sporco sul target\n").unwrap();

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "ov04",
            "Tentativo overlap",
        ))
        .unwrap();

        match outcome {
            WorktreeLandOutcome::Queued { reason, files } => {
                assert_eq!(reason, "target_overlap");
                assert!(files.iter().any(|f| f.ends_with("shared-file.txt")));
            }
            other => panic!("Atteso Queued per target_overlap, ottenuto {:?}", other),
        }

        assert_eq!(sha_of(&repo.root), target_sha_before);
        assert_eq!(
            fs::read_to_string(repo.root.join("shared-file.txt")).unwrap(),
            "sporco sul target\n"
        );
    }

    #[test]
    fn undo_land_ripristina_target_preserva_sporco_e_crea_branch_restored() {
        let repo = repository(true);
        let target_init = sha_of(&repo.root);
        let created = create_sync(create_args(&repo, "un05")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);

        commit_file(
            &worktree,
            "da-annullare.txt",
            "lavoro corsia\n",
            "lavoro corsia",
        );

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "un05",
            "Commit da annullare",
        ))
        .unwrap();

        let (commit, previous_target) = match outcome {
            WorktreeLandOutcome::Integrated {
                commit,
                previous_target,
                ..
            } => (commit, previous_target),
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        };
        assert_eq!(previous_target, target_init);
        assert_eq!(sha_of(&repo.root), commit);

        fs::write(repo.root.join("disjoint-local.txt"), "non toccato\n").unwrap();

        let undo_args = lane_integrate::WorktreeUndoLandArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: "un05".to_string(),
            target_branch: "main".to_string(),
            commit: commit.clone(),
            previous_target: previous_target.clone(),
        };
        let undo_outcome = lane_integrate::undo_land_sync(undo_args).unwrap();

        assert_eq!(undo_outcome.target_branch, "main");
        assert_eq!(undo_outcome.head, previous_target);
        assert_eq!(undo_outcome.restored_branch, "omp/restored-un05");
        assert_eq!(sha_of(&repo.root), previous_target);
        assert!(!repo.root.join("da-annullare.txt").exists());
        assert_eq!(
            fs::read_to_string(repo.root.join("disjoint-local.txt")).unwrap(),
            "non toccato\n"
        );

        let restored_sha = String::from_utf8_lossy(
            &test_git(&repo.root, &["rev-parse", "refs/heads/omp/restored-un05"]).stdout,
        )
        .trim()
        .to_string();
        assert_eq!(restored_sha, commit);

        // Con un commit successivo sul target -> TargetMoved
        commit_file(&repo.root, "nuovo.txt", "nuovo target\n", "nuovo commit");
        let moved_err = lane_integrate::undo_land_sync(lane_integrate::WorktreeUndoLandArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: "un05".to_string(),
            target_branch: "main".to_string(),
            commit: commit.clone(),
            previous_target,
        })
        .unwrap_err();
        assert_eq!(moved_err.code, WorktreeErrorCode::TargetMoved);
    }

    #[test]
    fn land_su_branch_assente_fallisce_con_invalid_target_branch() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "ms13")).unwrap();
        let mut req = land_request(&repo, &created.worktree_path, "ms13", "test");
        req.target_branch = Some("inesistente".to_string());
        let err = lane_integrate::land_sync(req).unwrap_err();
        assert_eq!(err.code, WorktreeErrorCode::InvalidTargetBranch);
    }

    #[test]
    fn integra_e_chiude_due_lavori_paralleli_con_origin_non_github() {
        let repo = repository_with_remote();
        let start = |id| {
            let mut args = create_args(&repo, id);
            args.project_path = path_string(&repo.root).unwrap();
            create_sync(args).unwrap()
        };
        let a = start("job-a");
        let b = start("job-b");
        for (lane, name) in [(&a, "a.txt"), (&b, "b.txt")] {
            fs::write(Path::new(&lane.worktree_path).join(name), name).unwrap();
            assert!(!repo.root.join(name).exists());
        }
        for (lane, id, name) in [(&a, "job-a", "a.txt"), (&b, "job-b", "b.txt")] {
            let outcome = lane_integrate::land_sync(land_request(
                &repo, &lane.worktree_path, id, "Integra lavoro",
            )).unwrap();
            assert!(matches!(outcome, WorktreeLandOutcome::Integrated { .. }));
            remove_sync(remove_request(&repo, &lane.workspace_path)).unwrap();
            lane_integrate::delete_lane_branch_sync(delete_branch_request(&repo, id, true, false))
                .unwrap();
            assert!(!Path::new(&lane.worktree_path).exists());
            assert!(!lane_branch_exists(&repo, &format!("omp/lane-{id}")));
            assert_eq!(fs::read_to_string(repo.root.join(name)).unwrap(), name);
            if id == "job-a" {
                assert!(!repo.root.join("b.txt").exists());
                assert_eq!(
                    fs::read_to_string(Path::new(&b.worktree_path).join("b.txt")).unwrap(),
                    "b.txt"
                );
            }
        }
        assert_eq!(fs::read_to_string(repo.root.join("a.txt")).unwrap(), "a.txt");
    }

    /// Due worktree vivi insieme: file distinti, main pulito, niente junction
    /// su bin/packages, scan che distingue PackageReference da packages.config,
    /// e un worktree cancellato a mano che Git marca prunable senza toccare l'altro.
    #[test]
    fn due_worktree_concorrenti_isolano_i_file_e_distinguono_i_profili_dotnet() {
        let repo = repository(true);
        write_file(
            &repo.root.join("Sdk/Sdk.csproj"),
            "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include=\"Newtonsoft.Json\" Version=\"13.0.3\" />\n  </ItemGroup>\n</Project>\n",
        );
        write_file(
            &repo.root.join("Legacy/Legacy.vbproj"),
            "<Project ToolsVersion=\"15.0\">\n  <PropertyGroup>\n    <TargetFrameworkVersion>v4.6.2</TargetFrameworkVersion>\n  </PropertyGroup>\n</Project>\n",
        );
        write_file(
            &repo.root.join("Legacy/packages.config"),
            "<packages><package id=\"Newtonsoft.Json\" version=\"13.0.1\" /></packages>\n",
        );
        write_file(
            &repo.root.join(".gitignore"),
            "bin/\nobj/\npackages/\nnode_modules/\n",
        );
        test_git(&repo.root, &["add", "."]);
        test_git(&repo.root, &["commit", "-m", "profili dotnet"]);
        write_file(&repo.root.join("Legacy/bin/Legacy.dll"), "binario-main");
        write_file(
            &repo.root.join("packages/Newtonsoft.Json.13.0.1/lib.dll"),
            "pkg",
        );
        let head = sha_of(&repo.root);
        let mut args_a = create_args(&repo, "lane-a");
        args_a.base_commit = head.clone();
        let mut args_b = create_args(&repo, "lane-b");
        args_b.base_commit = head.clone();

        let created_a = create_sync(args_a).unwrap();
        let created_b = create_sync(args_b).unwrap();
        let path_a = PathBuf::from(&created_a.worktree_path);
        let path_b = PathBuf::from(&created_b.worktree_path);
        assert_ne!(created_a.worktree_path, created_b.worktree_path);
        assert_eq!(
            path_a.file_name().and_then(|name| name.to_str()),
            Some(".omp-wt-repo-con-spazi-lane-a")
        );
        assert_eq!(
            path_b.file_name().and_then(|name| name.to_str()),
            Some(".omp-wt-repo-con-spazi-lane-b")
        );
        // temp_dir() puo' essere il nome 8.3 (MAURIZ~1) mentre il worktree
        // canonico usa il nome lungo: si confronta la stessa directory finale.
        let parent_repo = repo.root.parent().unwrap().canonicalize().unwrap();
        assert!(same_path(
            &path_a.parent().unwrap().canonicalize().unwrap(),
            &parent_repo
        ));
        assert!(same_path(
            &path_b.parent().unwrap().canonicalize().unwrap(),
            &parent_repo
        ));

        fs::write(path_a.join("solo-a.txt"), "corsia A\n").unwrap();
        fs::write(path_b.join("solo-b.txt"), "corsia B\n").unwrap();
        assert!(!repo.root.join("solo-a.txt").exists());
        assert!(!repo.root.join("solo-b.txt").exists());
        assert!(!path_a.join("solo-b.txt").exists());
        assert!(!path_b.join("solo-a.txt").exists());
        assert!(repo.root.join("Legacy/bin/Legacy.dll").exists());
        assert!(!path_a.join("Legacy/bin").exists());
        assert!(!path_b.join("packages").exists());
        assert!(
            !fs::symlink_metadata(repo.root.join("Legacy/bin/Legacy.dll"))
                .unwrap()
                .file_type()
                .is_symlink()
        );

        let scan = scan_sync(&path_string(&repo.root).unwrap()).unwrap();
        let sdk = scan
            .manifests
            .iter()
            .find(|entry| entry.relative_path == "Sdk/Sdk.csproj")
            .expect("il progetto SDK deve essere rilevato");
        assert_eq!(sdk.sdk_style, Some(true));
        assert_eq!(sdk.package_reference, Some(true));
        assert!(sdk
            .target_frameworks
            .iter()
            .any(|framework| framework == "net8.0"));
        let legacy = scan
            .manifests
            .iter()
            .find(|entry| entry.relative_path == "Legacy/Legacy.vbproj")
            .expect("il progetto legacy deve essere rilevato");
        assert_eq!(legacy.sdk_style, Some(false));
        assert_eq!(legacy.package_reference, Some(false));
        assert!(scan
            .manifests
            .iter()
            .any(|entry| entry.kind == ManifestKind::PackagesConfig));

        let listed = list_sync(&path_string(&repo.nested).unwrap()).unwrap();
        assert!(listed.iter().any(|entry| {
            entry.lane_id.as_deref() == Some("lane-a")
                && entry.managed_by_studio
                && entry.prunable_reason.is_none()
        }));
        assert!(listed.iter().any(|entry| {
            entry.lane_id.as_deref() == Some("lane-b") && entry.managed_by_studio
        }));

        fs::remove_dir_all(&path_b).unwrap();
        let after = list_sync(&path_string(&repo.root).unwrap()).unwrap();
        let gone = after
            .iter()
            .find(|entry| entry.lane_id.as_deref() == Some("lane-b"))
            .expect("il worktree cancellato resta elencato come prunable");
        assert!(
            gone.prunable_reason
                .as_deref()
                .is_some_and(|reason| !reason.is_empty()),
            "atteso prunable, ottenuto {:?}",
            gone.prunable_reason
        );
        let alive = after
            .iter()
            .find(|entry| entry.lane_id.as_deref() == Some("lane-a"))
            .unwrap();
        assert!(alive.prunable_reason.is_none());
        assert!(path_a.join("solo-a.txt").exists());
        assert_eq!(sha_of(&repo.root), head);
        let status =
            String::from_utf8_lossy(&test_git(&repo.root, &["status", "--porcelain"]).stdout)
                .to_string();
        assert!(!status.contains("solo-a"));
        assert!(!status.contains("solo-b"));
        assert!(!status.contains("Sdk.csproj"));

        // Il frontend passa il workspace operativo (sottocartella del worktree):
        // la rimozione deve risalire alla radice fratella, non rifiutarla.
        fs::remove_file(path_a.join("solo-a.txt")).unwrap();
        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created_a.workspace_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
        assert!(!path_a.exists());
    }

    fn delete_branch_request(
        repo: &TestRepository,
        lane_id: &str,
        confirm: bool,
        discard_unintegrated: bool,
    ) -> lane_integrate::DeleteLaneBranchArgs {
        lane_integrate::DeleteLaneBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: lane_id.to_string(),
            confirm,
            discard_unintegrated,
        }
    }

    fn lane_query(repo: &TestRepository, lane_id: &str) -> lane_integrate::LaneBranchQueryArgs {
        lane_integrate::LaneBranchQueryArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: lane_id.to_string(),
        }
    }

    fn lane_branch_exists(repo: &TestRepository, branch: &str) -> bool {
        branch_exists(
            &discover_repository(&path_string(&repo.root).unwrap()).unwrap(),
            branch,
        )
        .unwrap()
    }

    fn remove_request(repo: &TestRepository, path: &str) -> RemoveWorktreeArgs {
        RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: path.to_string(),
            stop_processes: false,
            discard_ignored: false,
        }
    }

    fn close_request(repo: &TestRepository, branch: &str, reason: lane_closure::CloseReason) -> lane_closure::CloseBranchArgs {
        let tip = String::from_utf8_lossy(&test_git(&repo.root, &["rev-parse", branch]).stdout).trim().to_string();
        lane_closure::CloseBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            branch: branch.to_string(),
            expected_tip: tip,
            title: "Login AD".to_string(),
            reason,
            commit: None,
            previous_target: None,
            stop_processes: false,
        }
    }

    /// Ramo nato da Studio, rinominato, con un file ignorato che Git non salva,
    /// unito e chiuso: e' il giro completo che l'utente fa ogni volta.
    fn landed_and_closed(repo: &TestRepository, lane: &str) -> (lane_closure::ClosedBranch, String) {
        fs::write(repo.root.join(".gitignore"), "*.locale\n").unwrap();
        test_git(&repo.root, &["add", ".gitignore"]);
        test_git(&repo.root, &["commit", "-m", "ignora"]);
        let mut args = create_args(repo, lane);
        args.base_commit = sha_of(&repo.root);
        let created = create_sync(args).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        test_git(&repo.root, &["branch", "-m", created.branch.as_deref().unwrap(), "login-ad"]);
        fs::write(worktree.join("login.txt"), "accesso\n").unwrap();
        fs::write(worktree.join("note.locale"), "solo qui\n").unwrap();
        let outcome = lane_integrate::land_sync(land_request(repo, &created.worktree_path, lane, "Login AD")).unwrap();
        let WorktreeLandOutcome::Integrated { commit, previous_target, .. } = outcome else {
            panic!("atteso Integrated");
        };
        let mut request = close_request(repo, "login-ad", lane_closure::CloseReason::Integrated);
        request.commit = Some(commit);
        request.previous_target = Some(previous_target);
        let closed = lane_closure::close_branch_sync(request).unwrap();
        assert!(!worktree.exists());
        assert!(!lane_branch_exists(repo, "login-ad"));
        (closed, created.worktree_path)
    }

    #[test]
    fn chiusura_conserva_i_file_locali_e_annulla_riporta_tutto() {
        let repo = repository(true);
        let (closed, worktree) = landed_and_closed(&repo, "cl01");
        assert_eq!(closed.files, vec!["note.locale".to_string()]);
        let listed = lane_closure::closed_branches_sync(&path_string(&repo.root).unwrap()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].branch, "login-ad");

        let restored = lane_closure::undo_closed_sync(lane_closure::UndoClosedArgs {
            project_path: path_string(&repo.root).unwrap(),
            id: closed.id.clone(),
            revert: false,
        })
        .unwrap();
        assert_eq!(restored.branch, "login-ad");
        assert_eq!(restored.worktree.unwrap().lane_id.as_deref(), Some("cl01"));
        assert!(!repo.root.join("login.txt").exists());
        assert_eq!(fs::read_to_string(Path::new(&worktree).join("note.locale")).unwrap(), "solo qui\n");
        assert_eq!(fs::read_to_string(Path::new(&worktree).join("login.txt")).unwrap(), "accesso\n");
        assert_eq!(sha_of(&repo.root), closed.previous_target.unwrap());
        assert!(!lane_branch_exists(&repo, "omp/restored-cl01"));
        assert!(lane_closure::closed_branches_sync(&path_string(&repo.root).unwrap()).unwrap().is_empty());
    }

    #[test]
    fn annulla_con_main_avanti_toglie_solo_quel_ramo_e_si_puo_riunire() {
        let repo = repository(true);
        let (closed, worktree) = landed_and_closed(&repo, "cl02");
        commit_file(&repo.root, "dopo.txt", "altro\n", "lavoro dopo");
        let undo = |revert| lane_closure::undo_closed_sync(lane_closure::UndoClosedArgs {
            project_path: path_string(&repo.root).unwrap(),
            id: closed.id.clone(),
            revert,
        });
        assert_eq!(undo(false).unwrap_err().code, WorktreeErrorCode::TargetMoved);
        assert!(!lane_branch_exists(&repo, "login-ad"));
        undo(true).unwrap();
        assert!(!repo.root.join("login.txt").exists());
        assert!(repo.root.join("dopo.txt").exists());
        let again = lane_integrate::land_sync(land_request(&repo, &worktree, "cl02", "Login AD")).unwrap();
        assert!(matches!(again, WorktreeLandOutcome::Integrated { .. }));
        assert!(repo.root.join("login.txt").exists());
    }

    #[test]
    fn chiusura_rifiuta_lavoro_arrivato_dopo_e_modifiche_non_salvate() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "cl03")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        let branch = created.branch.unwrap();
        let stale = close_request(&repo, &branch, lane_closure::CloseReason::Deleted);
        commit_file(&worktree, "nuovo.txt", "x\n", "arrivato dopo");
        assert_eq!(lane_closure::close_branch_sync(stale).unwrap_err().code, WorktreeErrorCode::LaneDivergedAfterIntegrate);
        fs::write(worktree.join("sporco.txt"), "x\n").unwrap();
        let dirty = close_request(&repo, &branch, lane_closure::CloseReason::Deleted);
        assert_eq!(lane_closure::close_branch_sync(dirty).unwrap_err().code, WorktreeErrorCode::DirtyWorktree);
        assert!(worktree.join("sporco.txt").exists());
        assert!(lane_closure::closed_branches_sync(&path_string(&repo.root).unwrap()).unwrap().is_empty());
    }

    #[test]
    fn chiusura_rimuove_la_registrazione_di_un_worktree_esterno_orfano_senza_toccare_gli_altri() {
        let repo = repository(true);
        let orphan = repo.container.join("worktree orfano");
        let other = repo.container.join("altro orfano");
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "ext-close",
                &path_string(&orphan).unwrap(),
            ],
        );
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "ext-keep",
                &path_string(&other).unwrap(),
            ],
        );
        fs::remove_dir_all(&orphan).unwrap();
        fs::remove_dir_all(&other).unwrap();

        let closed = lane_closure::close_branch_sync(close_request(
            &repo,
            "ext-close",
            lane_closure::CloseReason::Deleted,
        ))
        .unwrap();
        assert!(!lane_branch_exists(&repo, "ext-close"));
        let listed =
            lane_closure::closed_branches_sync(&path_string(&repo.root).unwrap()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, closed.id);

        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        let remaining = porcelain_worktrees(&context).unwrap();
        assert!(
            !remaining
                .iter()
                .any(|entry| entry.path.file_name() == orphan.file_name()),
            "la registrazione del worktree orfano deve sparire"
        );
        let still_there = remaining
            .iter()
            .find(|entry| entry.branch.as_deref() == Some("ext-keep"))
            .expect("il secondo orfano resta registrato");
        assert!(still_there.prunable_reason.is_some());

        let restored = lane_closure::restore_closed_sync(lane_closure::ClosedBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            id: closed.id.clone(),
        })
        .unwrap();
        assert_eq!(restored.branch, "ext-close");
        assert!(lane_branch_exists(&repo, "ext-close"));
        assert!(lane_closure::closed_branches_sync(&path_string(&repo.root).unwrap())
            .unwrap()
            .is_empty());
    }

    #[test]
    fn chiusura_rifiuta_un_worktree_bloccato_anche_se_la_cartella_manca() {
        let repo = repository(true);
        let locked = repo.container.join("worktree bloccato");
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "ext-locked",
                &path_string(&locked).unwrap(),
            ],
        );
        test_git(
            &repo.root,
            &[
                "worktree",
                "lock",
                "--reason",
                "riserva",
                &path_string(&locked).unwrap(),
            ],
        );
        fs::remove_dir_all(&locked).unwrap();

        let error = lane_closure::close_branch_sync(close_request(
            &repo,
            "ext-locked",
            lane_closure::CloseReason::Deleted,
        ))
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::WorktreeLocked);
        assert_eq!(error.detail.as_deref(), Some("riserva"));
        assert!(lane_branch_exists(&repo, "ext-locked"));
        assert!(lane_closure::closed_branches_sync(&path_string(&repo.root).unwrap())
            .unwrap()
            .is_empty());
        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        let entry = porcelain_worktrees(&context)
            .unwrap()
            .into_iter()
            .find(|entry| entry.branch.as_deref() == Some("ext-locked"))
            .expect("la registrazione resta");
        assert_eq!(entry.locked_reason.as_deref(), Some("riserva"));
    }

    #[test]
    fn chiusura_fallita_annulla_archivio_e_riporta_stderr_di_git() {
        let repo = repository(true);
        let prunable = repo.container.join("worktree senza git");
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "ext-prunable",
                &path_string(&prunable).unwrap(),
            ],
        );
        // La cartella esiste ancora ma il suo `.git` no: Git la dice prunable
        // e rifiuta di eliminare il ramo. Non deve sparire nessun file.
        fs::remove_file(prunable.join(".git")).unwrap();

        let error = lane_closure::close_branch_sync(close_request(
            &repo,
            "ext-prunable",
            lane_closure::CloseReason::Deleted,
        ))
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::GitCommandFailed);
        let detail = error.detail.expect("stderr di git nel dettaglio");
        assert!(
            detail.contains("ext-prunable"),
            "dettaglio inatteso: {detail}"
        );
        assert!(prunable.exists(), "la cartella esistente non va cancellata");
        assert!(lane_branch_exists(&repo, "ext-prunable"));
        assert!(lane_closure::closed_branches_sync(&path_string(&repo.root).unwrap())
            .unwrap()
            .is_empty());
        let refs = String::from_utf8_lossy(
            &test_git(&repo.root, &["for-each-ref", "refs/studio/closed"]).stdout,
        )
        .to_string();
        assert!(refs.trim().is_empty(), "ref rimasto: {refs}");
        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        let entry = porcelain_worktrees(&context)
            .unwrap()
            .into_iter()
            .find(|entry| entry.branch.as_deref() == Some("ext-prunable"))
            .expect("la registrazione resta perche' la cartella esiste");
        assert!(entry.prunable_reason.is_some());
    }

    #[test]
    fn ripristino_di_un_ramo_eliminato_senza_unire_e_nome_gia_preso() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "cl04")).unwrap();
        let branch = created.branch.unwrap();
        commit_file(Path::new(&created.worktree_path), "mai-unito.txt", "x\n", "mai unito");
        let closed = lane_closure::close_branch_sync(close_request(&repo, &branch, lane_closure::CloseReason::Deleted)).unwrap();
        test_git(&repo.root, &["branch", &branch]);
        let restored = lane_closure::restore_closed_sync(lane_closure::ClosedBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            id: closed.id,
        })
        .unwrap();
        assert_eq!(restored.branch, format!("{branch}-2"));
        assert_eq!(restored.tip, closed.tip);
        assert!(Path::new(&restored.worktree.unwrap().worktree_path).join("mai-unito.txt").exists());
    }

    #[test]
    fn copia_remota_si_elimina_solo_se_identica_e_si_ripubblica() {
        let repo = repository_with_remote();
        let created = create_sync(create_args(&repo, "cl05")).unwrap();
        let branch = created.branch.unwrap();
        commit_file(Path::new(&created.worktree_path), "a.txt", "a\n", "a");
        test_git(&repo.root, &["push", "origin", &branch]);
        let closed = lane_closure::close_branch_sync(close_request(&repo, &branch, lane_closure::CloseReason::Deleted)).unwrap();
        let remote_tip = || String::from_utf8_lossy(&test_git(&repo.root, &["ls-remote", "origin", &format!("refs/heads/{branch}")]).stdout).trim().to_string();
        let delete = |id: &str| lane_closure::delete_closed_remote_sync(lane_closure::ClosedRemoteArgs {
            project_path: path_string(&repo.root).unwrap(),
            id: id.to_string(),
            remote: "origin".to_string(),
            branch: branch.clone(),
            tip: None,
        });
        // Qualcuno ha pubblicato altro lavoro sullo stesso ramo: non si tocca.
        test_git(&repo.root, &["push", "--force", "origin", &format!("HEAD:refs/heads/{branch}")]);
        assert!(delete(&closed.id).is_err());
        assert!(!remote_tip().is_empty());
        test_git(&repo.root, &["push", "--force", "origin", &format!("{}:refs/heads/{branch}", closed.tip)]);
        delete(&closed.id).unwrap();
        assert!(remote_tip().is_empty());

        let restored = lane_closure::restore_closed_sync(lane_closure::ClosedBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            id: closed.id,
        })
        .unwrap();
        let remote = restored.remote.expect("copia remota ricordata");
        lane_closure::republish_sync(lane_closure::RepublishArgs {
            project_path: path_string(&repo.root).unwrap(),
            remote: remote.remote,
            remote_branch: remote.branch,
            branch: restored.branch,
        })
        .unwrap();
        assert!(remote_tip().starts_with(&closed.tip));
    }

    #[test]
    fn versione_git_letta_da_formati_diversi() {
        assert_eq!(parse_git_version("git version 2.43.0\n"), Some((2, 43, 0)));
        assert_eq!(
            parse_git_version("git version 2.45.1.windows.1"),
            Some((2, 45, 1))
        );
        assert_eq!(
            parse_git_version("git version 2.39.3 (Apple Git-146)"),
            Some((2, 39, 3))
        );
        assert_eq!(parse_git_version("git version 2.38"), Some((2, 38, 0)));
        assert_eq!(parse_git_version("non e' git"), None);
        assert!(git_version().is_some());
    }

    /// Corsia zombie: cartella cancellata a mano. La rimozione pota i metadati
    /// invece di fallire con "Il worktree indicato non esiste", e il
    /// ritentativo (cartella e metadati gia' spariti) riesce di nuovo.
    #[test]
    fn rimozione_idempotente_con_cartella_gia_sparita() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "zb01")).unwrap();
        fs::remove_dir_all(&created.worktree_path).unwrap();

        // Il frontend passa il workspace (sottocartella), anch'esso sparito.
        remove_sync(remove_request(&repo, &created.workspace_path)).unwrap();
        let listed = list_sync(&path_string(&repo.root).unwrap()).unwrap();
        assert!(!listed
            .iter()
            .any(|entry| entry.lane_id.as_deref() == Some("zb01")));

        remove_sync(remove_request(&repo, &created.workspace_path)).unwrap();
        remove_sync(remove_request(&repo, &created.worktree_path)).unwrap();

        // Un percorso inesistente fuori dalle corsie resta un errore.
        let outside = repo.container.join("non-una-corsia");
        let error =
            remove_sync(remove_request(&repo, &path_string(&outside).unwrap())).unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::InvalidPath);
    }

    /// Caso inverso: `git worktree remove` fallito a meta' toglie comunque i
    /// metadati di Git e lascia la cartella. Se la registrazione Studio la
    /// riconosce, la rimozione la cancella invece di dire UnmanagedWorktree.
    #[test]
    fn rimuove_la_cartella_residua_non_piu_elencata_da_git() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "zb02")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        // Metadati del worktree nella gitdir comune: e' cio' che Git toglie
        // anche quando la cancellazione della cartella fallisce.
        let gitfile = fs::read_to_string(worktree.join(".git")).unwrap();
        let admin = PathBuf::from(gitfile.trim().strip_prefix("gitdir: ").unwrap());
        fs::remove_dir_all(&admin).unwrap();
        fs::write(worktree.join("residuo.txt"), "file rimasto bloccato\n").unwrap();
        assert!(!list_sync(&path_string(&repo.root).unwrap())
            .unwrap()
            .iter()
            .any(|entry| entry.lane_id.as_deref() == Some("zb02")));

        remove_sync(remove_request(&repo, &created.worktree_path)).unwrap();
        assert!(!worktree.exists());
        // Ritentativo dopo il successo.
        remove_sync(remove_request(&repo, &created.worktree_path)).unwrap();
    }

    #[test]
    fn una_cartella_ancora_collegata_a_git_non_e_un_residuo() {
        let base = std::env::temp_dir().join(format!(
            "omp-wt-linked-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let admin = base.join("admin");
        let root = base.join("corsia");
        fs::create_dir_all(&admin).unwrap();
        fs::create_dir_all(&root).unwrap();
        // Nessun .git: residuo.
        assert!(!still_linked_to_git(&root));
        // .git che punta a una gitdir esistente: worktree vivo.
        fs::write(root.join(".git"), format!("gitdir: {}\n", admin.display())).unwrap();
        assert!(still_linked_to_git(&root));
        // Gitdir sparita: residuo.
        fs::remove_dir_all(&admin).unwrap();
        assert!(!still_linked_to_git(&root));
        // .git cartella: repository vero.
        fs::remove_file(root.join(".git")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        assert!(still_linked_to_git(&root));
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn elimina_il_branch_di_una_corsia_senza_commit_propri_senza_flag() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "nb01")).unwrap();
        remove_sync(remove_request(&repo, &created.worktree_path)).unwrap();

        let summary =
            lane_integrate::lane_unintegrated_summary_sync(lane_query(&repo, "nb01")).unwrap();
        assert_eq!(
            summary,
            lane_integrate::LaneUnintegratedSummary {
                branch_exists: true,
                integrated: false,
                commits: 0,
                files: 0,
            }
        );

        lane_integrate::delete_lane_branch_sync(delete_branch_request(&repo, "nb01", true, false))
            .unwrap();
        assert!(!lane_branch_exists(&repo, "omp/lane-nb01"));
        // Ritentativo: branch gia' sparito.
        lane_integrate::delete_lane_branch_sync(delete_branch_request(&repo, "nb01", true, false))
            .unwrap();
        let state = lane_integrate::lane_integration_state_sync(lane_query(&repo, "nb01")).unwrap();
        assert!(!state.branch_exists);
        assert!(!state.integrated);
    }

    #[test]
    fn branch_con_commit_non_integrati_richiede_il_consenso_a_scartarli() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "nb02")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "lavoro.txt", "da non perdere\n", "lavoro corsia");
        commit_file(&worktree, "altro.txt", "ancora\n", "altro lavoro");
        remove_sync(remove_request(&repo, &created.worktree_path)).unwrap();

        let summary =
            lane_integrate::lane_unintegrated_summary_sync(lane_query(&repo, "nb02")).unwrap();
        assert!(summary.branch_exists);
        assert!(!summary.integrated);
        assert_eq!(summary.commits, 2);
        assert_eq!(summary.files, 2);

        let refused = lane_integrate::delete_lane_branch_sync(delete_branch_request(
            &repo, "nb02", true, false,
        ))
        .unwrap_err();
        assert_eq!(refused.code, WorktreeErrorCode::ConfirmationRequired);
        assert!(lane_branch_exists(&repo, "omp/lane-nb02"));

        // Il flag da solo non basta: serve anche la conferma.
        let unconfirmed = lane_integrate::delete_lane_branch_sync(delete_branch_request(
            &repo, "nb02", false, true,
        ))
        .unwrap_err();
        assert_eq!(unconfirmed.code, WorktreeErrorCode::ConfirmationRequired);
        assert!(lane_branch_exists(&repo, "omp/lane-nb02"));

        lane_integrate::delete_lane_branch_sync(delete_branch_request(&repo, "nb02", true, true))
            .unwrap();
        assert!(!lane_branch_exists(&repo, "omp/lane-nb02"));
    }

    #[test]
    fn branch_gia_contenuto_nel_target_si_elimina_senza_flag() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "nb03")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "unito.txt", "unito a mano\n", "lavoro unito");
        remove_sync(remove_request(&repo, &created.worktree_path)).unwrap();
        test_git(&repo.root, &["merge", "--ff-only", "omp/lane-nb03"]);

        lane_integrate::delete_lane_branch_sync(delete_branch_request(&repo, "nb03", true, false))
            .unwrap();
        assert!(!lane_branch_exists(&repo, "omp/lane-nb03"));
    }

    #[test]
    fn stato_di_integrazione_e_riepilogo_dopo_lo_squash() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "st01")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "nota.txt", "integrata\n", "lavoro corsia");
        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "st01",
            "Integrazione st01",
        ))
        .unwrap();
        assert!(matches!(outcome, WorktreeLandOutcome::Integrated { .. }));

        let state = lane_integrate::lane_integration_state_sync(lane_query(&repo, "st01")).unwrap();
        assert!(state.branch_exists);
        assert!(state.integrated);
        let summary =
            lane_integrate::lane_unintegrated_summary_sync(lane_query(&repo, "st01")).unwrap();
        assert!(summary.integrated);
        assert_eq!((summary.commits, summary.files), (0, 0));

        // Lavoro nuovo dopo lo squash: conta solo cio' che segue la ricevuta.
        commit_file(&worktree, "dopo.txt", "dopo\n", "lavoro successivo");
        let summary =
            lane_integrate::lane_unintegrated_summary_sync(lane_query(&repo, "st01")).unwrap();
        assert!(!summary.integrated);
        assert_eq!((summary.commits, summary.files), (1, 1));
        let state = lane_integrate::lane_integration_state_sync(lane_query(&repo, "st01")).unwrap();
        assert!(!state.integrated);
    }

    /// Parametri.ini non ignorato, copiato via allowlist: non entra nel commit
    /// della corsia ne' nello squash, e da solo non rende la corsia "sporca".
    #[test]
    fn file_allowlist_fuori_dal_commit_e_non_blocca_la_rimozione() {
        let repo = mixed_stack_repository();
        let created = create_sync(create_args(&repo, "al01")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        let outcomes = apply_allowlist_sync(ApplyAllowlistArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            files: vec!["Parametri.ini".to_string()],
        })
        .unwrap();
        assert_eq!(outcomes[0].status, AllowlistCopyStatus::Copied);
        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert_eq!(
            allowlist_paths(&context, "omp/lane-al01").unwrap(),
            vec!["Parametri.ini".to_string()]
        );

        fs::write(worktree.join("lavoro.txt"), "dalla corsia\n").unwrap();
        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "al01",
            "Integrazione con file locali",
        ))
        .unwrap();
        let (commit, files) = match outcome {
            WorktreeLandOutcome::Integrated { commit, files, .. } => (commit, files),
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        };
        assert!(files.iter().any(|file| file == "lavoro.txt"));
        assert!(!files.iter().any(|file| file == "Parametri.ini"));
        let squash_files = String::from_utf8_lossy(
            &test_git(&repo.root, &["show", "--name-only", "--format=", &commit]).stdout,
        )
        .to_string();
        assert!(!squash_files.contains("Parametri.ini"));
        let lane_tree = String::from_utf8_lossy(
            &test_git(&worktree, &["ls-tree", "-r", "--name-only", "HEAD"]).stdout,
        )
        .to_string();
        assert!(!lane_tree.contains("Parametri.ini"));
        assert!(worktree.join("Parametri.ini").exists());
        // L'originale nel checkout principale non e' stato toccato.
        assert_eq!(
            fs::read_to_string(repo.root.join("Parametri.ini")).unwrap(),
            "[db]\nserver=piesqlsrv01\n"
        );

        // Ritento: la copia locale non conta come lavoro nuovo.
        let again = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "al01",
            "Integrazione con file locali",
        ))
        .unwrap();
        assert!(matches!(
            again,
            WorktreeLandOutcome::AlreadyIntegrated { .. }
        ));

        remove_sync(remove_request(&repo, &created.worktree_path)).unwrap();
        assert!(!worktree.exists());
    }

    /// RAM-015/016: una copia locale modificata nella corsia non sparisce senza
    /// una conferma, che la copia sia ignorata o no.
    #[test]
    fn copia_allowlist_modificata_chiede_conferma_prima_della_rimozione() {
        let repo = mixed_stack_repository();
        let created = create_sync(create_args(&repo, "al02")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        apply_allowlist_sync(ApplyAllowlistArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            files: vec!["Parametri.ini".to_string()],
        })
        .unwrap();
        fs::write(worktree.join("Parametri.ini"), "[db]\nserver=mio\n").unwrap();

        let error = remove_sync(remove_request(&repo, &created.worktree_path)).unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::IgnoredFiles);
        assert_eq!(error.detail.as_deref(), Some("Parametri.ini"));
        assert!(worktree.join("Parametri.ini").exists());

        let mut request = remove_request(&repo, &created.worktree_path);
        request.discard_ignored = true;
        remove_sync(request).unwrap();
        assert!(!worktree.exists());
    }

    /// Un `secret.json` ignorato in locale nel checkout principale e
    /// versionato dalla corsia: `reset --hard` lo sovrascriverebbe in silenzio.
    #[test]
    fn integrazione_rifiutata_se_sovrascriverebbe_file_ignorati_del_target() {
        let repo = repository(true);
        let exclude = repo.root.join(".git").join("info").join("exclude");
        fs::create_dir_all(exclude.parent().unwrap()).unwrap();
        fs::write(&exclude, "secret.json\n").unwrap();
        fs::write(repo.root.join("secret.json"), "{\"locale\":true}\n").unwrap();
        let created = create_sync(create_args(&repo, "ig01")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        fs::write(worktree.join("secret.json"), "{\"corsia\":true}\n").unwrap();
        test_git(&worktree, &["add", "-f", "secret.json"]);
        test_git(&worktree, &["commit", "-m", "versiona secret.json"]);
        let target_before = sha_of(&repo.root);

        let error = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "ig01",
            "Integrazione con file ignorato",
        ))
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::TargetDirty);
        assert!(error.message.contains("secret.json"), "{}", error.message);
        assert_eq!(sha_of(&repo.root), target_before);
        assert_eq!(
            fs::read_to_string(repo.root.join("secret.json")).unwrap(),
            "{\"locale\":true}\n"
        );
    }

    /// Ripristino del checkout dopo un aggiornamento interrotto a meta': i
    /// percorsi dell'aggiornamento tornano al commit voluto, i file sporchi
    /// disgiunti dell'utente restano.
    #[test]
    fn ripristino_del_checkout_interrotto_a_meta() {
        let repo = repository(true);
        commit_file(&repo.root, "f1.txt", "v1\n", "f1 v1");
        fs::create_dir_all(repo.root.join("d")).unwrap();
        commit_file(&repo.root, "d/f2.txt", "resta\n", "f2");
        let old = sha_of(&repo.root);
        commit_file(&repo.root, "f1.txt", "v2\n", "f1 v2");
        commit_file(&repo.root, "nuovo.txt", "nuovo\n", "nuovo");
        commit_file(&repo.root, "conf.ini", "della corsia\n", "conf");
        test_git(&repo.root, &["rm", "-q", "d/f2.txt"]);
        test_git(&repo.root, &["commit", "-m", "via f2"]);
        let new = sha_of(&repo.root);
        test_git(&repo.root, &["reset", "--hard", "-q", &old]);

        // Stato "a meta'": ref e indice su old, alcuni file gia' scritti da new.
        fs::write(repo.root.join("f1.txt"), "v2\n").unwrap();
        fs::write(repo.root.join("nuovo.txt"), "nuovo\n").unwrap();
        fs::remove_file(repo.root.join("d/f2.txt")).unwrap();
        fs::write(repo.root.join("locale.txt"), "lavoro utente\n").unwrap();
        // File locale dell'utente che l'aggiornamento non e' riuscito a
        // sovrascrivere: era sporco prima, il ripristino non deve cancellarlo.
        fs::write(repo.root.join("conf.ini"), "dell'utente\n").unwrap();

        let dirty_before = vec!["locale.txt".to_string(), "conf.ini".to_string()];
        lane_integrate::restore_checkout_for_tests(&repo.root, &dirty_before, &new, &old).unwrap();
        assert_eq!(
            fs::read_to_string(repo.root.join("conf.ini")).unwrap(),
            "dell'utente\n"
        );
        assert_eq!(
            fs::read_to_string(repo.root.join("f1.txt")).unwrap(),
            "v1\n"
        );
        assert!(!repo.root.join("nuovo.txt").exists());
        assert_eq!(
            fs::read_to_string(repo.root.join("d/f2.txt")).unwrap(),
            "resta\n"
        );
        assert_eq!(
            fs::read_to_string(repo.root.join("locale.txt")).unwrap(),
            "lavoro utente\n"
        );
        let status =
            String::from_utf8_lossy(&test_git(&repo.root, &["status", "--porcelain"]).stdout)
                .to_string();
        let mut lines: Vec<&str> = status.lines().map(str::trim).collect();
        lines.sort_unstable();
        assert_eq!(lines, vec!["?? conf.ini", "?? locale.txt"]);

        // Checkout pulito prima: si torna indietro con reset --hard.
        fs::remove_file(repo.root.join("locale.txt")).unwrap();
        fs::remove_file(repo.root.join("conf.ini")).unwrap();
        fs::write(repo.root.join("f1.txt"), "v2\n").unwrap();
        lane_integrate::restore_checkout_for_tests(&repo.root, &[], &new, &old).unwrap();
        assert_eq!(
            fs::read_to_string(repo.root.join("f1.txt")).unwrap(),
            "v1\n"
        );
        assert!(test_git(&repo.root, &["status", "--porcelain"])
            .stdout
            .is_empty());
    }

    /// L'annullamento sposta il ref solo al genitore diretto dello squash.
    #[test]
    fn undo_rifiuta_un_target_precedente_che_non_e_il_genitore() {
        let repo = repository(true);
        let first = sha_of(&repo.root);
        commit_file(&repo.root, "base.txt", "base\n", "secondo commit");
        let created = create_sync(create_args(&repo, "un06")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "lavoro.txt", "corsia\n", "lavoro");
        let commit = match lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "un06",
            "Integrazione un06",
        ))
        .unwrap()
        {
            WorktreeLandOutcome::Integrated { commit, .. } => commit,
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        };

        let error = lane_integrate::undo_land_sync(lane_integrate::WorktreeUndoLandArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: "un06".to_string(),
            target_branch: "main".to_string(),
            commit: commit.clone(),
            previous_target: first,
        })
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::TargetMoved);
        assert_eq!(sha_of(&repo.root), commit);
        assert!(repo.root.join("base.txt").exists());
    }

    /// Con l'arresto richiesto, un worktree sporco viene rifiutato prima di
    /// fermare i processi: il lavoro in corso non si interrompe per nulla.
    #[test]
    fn worktree_sporco_rifiutato_prima_di_fermare_i_processi() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "pr12")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        fs::write(worktree.join("in-corso.txt"), "non salvato\n").unwrap();
        let process = FakeLaneProcess::new();
        register_fake(7712, "proj-pr12", "wt-pr12", &worktree, process.clone());

        let error = remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: true,
            discard_ignored: false,
        })
        .unwrap_err();
        assert_eq!(error.code, WorktreeErrorCode::DirtyWorktree);
        assert!(process.is_alive());
        assert!(worktree.exists());

        crate::process_tree::unregister_lane_process(
            crate::process_tree::LaneProcessKind::Terminal,
            7712,
        );
    }

    #[test]
    fn attach_ramo_locale_esistente() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-x");
        let args = AttachWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            branch: "feat-x".to_string(),
            lane_id: "at01".to_string(),
            kind: BranchKind::Local,
        };
        let created = attach_sync(args).unwrap();
        assert!(created.adopted);
        assert_eq!(created.branch.as_deref(), Some("feat-x"));
        assert_eq!(created.target_branch.as_deref(), Some("main"));
        assert!(created.managed_by_studio);
        assert!(created.worktree_path.contains(".omp-wt-repo-con-spazi-at01"));
        assert!(Path::new(&created.worktree_path).exists());

        let context = discover_repository(&path_string(&repo.nested).unwrap()).unwrap();
        assert_eq!(
            config_get(&context, "feat-x", "ompStudioAdopted").unwrap().as_deref(),
            Some("true")
        );
        assert_eq!(
            config_get(&context, "feat-x", "ompStudioLaneId").unwrap().as_deref(),
            Some("at01")
        );
    }

    #[test]
    fn attach_ramo_solo_remoto_crea_tracking() {
        let repo = repository_with_remote();
        let commit = repo.commit.clone().unwrap();
        create_remote_branch(&repo, "bare_remote.git", "feat-remote", &commit);
        let args = AttachWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            branch: "origin/feat-remote".to_string(),
            lane_id: "at02".to_string(),
            kind: BranchKind::Remote,
        };
        let created = attach_sync(args).unwrap();
        assert!(created.adopted);
        assert_eq!(created.branch.as_deref(), Some("feat-remote"));
        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert!(branch_exists(&context, "feat-remote").unwrap());
        assert!(Path::new(&created.worktree_path).exists());
    }

    #[test]
    fn adozione_in_place_worktree_esterno() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-ext");
        let ext_dir = repo.container.join("external-wt");
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                path_string(&ext_dir).unwrap().as_str(),
                "feat-ext",
            ],
        );

        let args = AttachWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            branch: "feat-ext".to_string(),
            lane_id: "at03".to_string(),
            kind: BranchKind::Local,
        };
        let created = attach_sync(args).unwrap();
        assert!(created.adopted);
        assert_eq!(created.branch.as_deref(), Some("feat-ext"));
        // canonicalize su entrambi i lati: su Windows aggiunge il prefisso `\\?\`
        // che il percorso restituito alla UI giustamente non ha.
        assert_eq!(
            Path::new(&created.worktree_path).canonicalize().unwrap(),
            ext_dir.canonicalize().unwrap()
        );

        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
        assert!(!ext_dir.exists());

        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert!(branch_exists(&context, "feat-ext").unwrap());
    }

    #[test]
    fn land_corsia_adottata_fast_forward() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-ff");
        let created = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            branch: "feat-ff".to_string(),
            lane_id: "at04".to_string(),
            kind: BranchKind::Local,
        })
        .unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "ff1.txt", "1\n", "feat commit 1");
        commit_file(&worktree, "ff2.txt", "2\n", "feat commit 2");
        let lane_tip = sha_of(&worktree);

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "at04",
            "integrazione ff",
        ))
        .unwrap();
        let commit = match outcome {
            WorktreeLandOutcome::Integrated { commit, .. } => commit,
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        };
        assert_eq!(commit, lane_tip);
        assert_eq!(sha_of(&repo.root), lane_tip);
        assert!(repo.root.join("ff1.txt").exists());
        assert!(repo.root.join("ff2.txt").exists());

        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
        lane_integrate::delete_lane_branch_sync(lane_integrate::DeleteLaneBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: "at04".to_string(),
            confirm: true,
            discard_unintegrated: false,
        })
        .unwrap();
        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert!(!branch_exists(&context, "feat-ff").unwrap());
    }

    #[test]
    fn land_corsia_adottata_true_merge_commit() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-merge");
        let created = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            branch: "feat-merge".to_string(),
            lane_id: "at05".to_string(),
            kind: BranchKind::Local,
        })
        .unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "lane-work.txt", "lane\n", "lane work");
        let lane_tip = sha_of(&worktree);

        commit_file(&repo.root, "main-work.txt", "main\n", "main divergent work");
        let main_tip = sha_of(&repo.root);

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "at05",
            "integrazione merge",
        ))
        .unwrap();
        let (merge_commit, prev_target) = match outcome {
            WorktreeLandOutcome::Integrated {
                commit,
                previous_target,
                ..
            } => (commit, previous_target),
            other => panic!("Atteso Integrated, ottenuto {:?}", other),
        };
        assert_eq!(prev_target, main_tip);
        assert_ne!(merge_commit, lane_tip);
        assert_ne!(merge_commit, main_tip);

        let parents_raw = String::from_utf8_lossy(
            &test_git(
                &repo.root,
                &["log", "-1", "--format=%P", &merge_commit],
            )
            .stdout,
        )
        .trim()
        .to_string();
        let parents: Vec<&str> = parents_raw.split_whitespace().collect();
        assert_eq!(parents.len(), 2);
        assert_eq!(parents[0], main_tip);
        assert_eq!(parents[1], lane_tip);

        let log_out = test_git(
            &repo.root,
            &["log", "-1", "--format=%B", &merge_commit],
        );
        let body = String::from_utf8_lossy(&log_out.stdout);
        assert!(body.contains("OMP-Lane-Id: at05"));
        assert!(repo.root.join("lane-work.txt").exists());
        assert!(repo.root.join("main-work.txt").exists());
    }

    #[test]
    fn scarta_corsia_adottata_mantiene_il_branch() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-disc");
        let created = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            branch: "feat-disc".to_string(),
            lane_id: "at06".to_string(),
            kind: BranchKind::Local,
        })
        .unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(
            &worktree,
            "non-integrato.txt",
            "perso?\n",
            "commit non integrato",
        );

        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: created.worktree_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
        assert!(!worktree.exists());

        let refused = lane_integrate::delete_lane_branch_sync(
            lane_integrate::DeleteLaneBranchArgs {
                project_path: path_string(&repo.root).unwrap(),
                lane_id: "at06".to_string(),
                confirm: true,
                discard_unintegrated: false,
            },
        )
        .unwrap_err();
        assert_eq!(refused.code, WorktreeErrorCode::ConfirmationRequired);

        lane_integrate::delete_lane_branch_sync(lane_integrate::DeleteLaneBranchArgs {
            project_path: path_string(&repo.root).unwrap(),
            lane_id: "at06".to_string(),
            confirm: true,
            discard_unintegrated: true,
        })
        .unwrap();

        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert!(
            branch_exists(&context, "feat-disc").unwrap(),
            "Il branch Git non deve mai essere cancellato allo scarto"
        );
    }

    #[test]
    fn integra_ramo_adottato_senza_programmare_eliminazioni_remote() {
        let repo = repository_with_remote();
        let commit = repo.commit.clone().unwrap();
        create_test_branch(&repo.root, "feat-del");
        create_remote_branch(&repo, "bare_remote.git", "feat-del", &commit);
        let created = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            branch: "feat-del".to_string(),
            lane_id: "at07".to_string(),
            kind: BranchKind::Local,
        })
        .unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        commit_file(&worktree, "del.txt", "data\n", "del commit");

        let outcome = lane_integrate::land_sync(land_request(
            &repo,
            &created.worktree_path,
            "at07",
            "land del",
        ))
        .unwrap();
        assert!(matches!(outcome, WorktreeLandOutcome::Integrated { .. }));
        let pending = run_git(
            &repo.root,
            &git_args(&["config", "--local", "--get-all", "omp-studio.pendingRemoteDelete"]),
        ).unwrap();
        assert_eq!(pending.status.code(), Some(1));
        assert!(lane_branch_exists(&repo, "feat-del"));
    }

    #[test]
    fn list_branches_elenca_locali_e_remoti() {
        let repo = repository_with_remote();
        let commit = repo.commit.clone().unwrap();
        create_test_branch(&repo.root, "local-only");
        create_remote_branch(&repo, "bare_remote.git", "remote-only", &commit);
        let outcome = list_branches_sync(ListBranchesArgs {
            project_path: path_string(&repo.root).unwrap(),
        })
        .unwrap();

        assert_eq!(outcome.primary_branch, "main");
        let main_entry = outcome.branches.iter().find(|b| b.name == "main").unwrap();
        assert_eq!(main_entry.kind, BranchKind::Local);
        assert!(main_entry.is_primary_checkout);
        assert!(main_entry.checked_out_path.is_some());

        let local_entry = outcome.branches.iter().find(|b| b.name == "local-only").unwrap();
        assert_eq!(local_entry.kind, BranchKind::Local);
        assert!(!local_entry.is_primary_checkout);
        assert!(local_entry.checked_out_path.is_none());

        let remote_entry = outcome
            .branches
            .iter()
            .find(|b| b.name == "origin/remote-only")
            .unwrap();
        assert_eq!(remote_entry.kind, BranchKind::Remote);
        assert!(remote_entry.checked_out_path.is_none());
    }

    #[test]
    fn elenca_i_rami_remoti_di_ogni_remote_non_solo_origin() {
        let repo = repository_with_remote();
        let commit = repo.commit.clone().unwrap();
        add_bare_remote(&repo, "upstream");
        create_remote_branch_in(&repo, "upstream", "upstream_remote.git", "solo-upstream", &commit);
        create_remote_branch(&repo, "bare_remote.git", "solo-origin", &commit);

        let outcome = list_branches_sync(ListBranchesArgs {
            project_path: path_string(&repo.root).unwrap(),
        })
        .unwrap();

        let upstream = outcome
            .branches
            .iter()
            .find(|entry| entry.name == "upstream/solo-upstream")
            .expect("il ramo del remote non origin deve comparire");
        assert_eq!(upstream.kind, BranchKind::Remote);
        let origin = outcome
            .branches
            .iter()
            .find(|entry| entry.name == "origin/solo-origin")
            .expect("il ramo di origin deve restare elencato");
        assert_eq!(origin.kind, BranchKind::Remote);
        assert!(!outcome
            .branches
            .iter()
            .any(|entry| entry.name.ends_with("/HEAD")));
    }

    #[test]
    fn attach_ramo_remoto_di_remote_non_origin_crea_tracking() {
        let repo = repository_with_remote();
        let commit = repo.commit.clone().unwrap();
        add_bare_remote(&repo, "upstream");
        create_remote_branch_in(&repo, "upstream", "upstream_remote.git", "feat-up", &commit);

        let created = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            branch: "upstream/feat-up".to_string(),
            lane_id: "at08".to_string(),
            kind: BranchKind::Remote,
        })
        .unwrap();

        assert_eq!(created.branch.as_deref(), Some("feat-up"));
        assert!(Path::new(&created.worktree_path).exists());
        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert!(branch_exists(&context, "feat-up").unwrap());
        let remote = test_git(&repo.root, &["config", "--get", "branch.feat-up.remote"]);
        assert_eq!(String::from_utf8_lossy(&remote.stdout).trim(), "upstream");
        let merge = test_git(&repo.root, &["config", "--get", "branch.feat-up.merge"]);
        assert_eq!(
            String::from_utf8_lossy(&merge.stdout).trim(),
            "refs/heads/feat-up"
        );
    }

    #[test]
    fn riapertura_di_worktree_studio_senza_corsia_e_poi_chiusura() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "rp01")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        assert!(worktree.exists());
        // Lavoro proprio della corsia, non integrato nella base.
        commit_file(&worktree, "lavoro-corsia.txt", "non integrato\n", "lavoro corsia");
        // Nel frattempo la copia principale e' passata su un altro ramo: il
        // target originale della corsia non deve cambiare in silenzio.
        test_git(&repo.root, &["checkout", "-q", "-b", "sviluppo"]);

        // Lo store delle corsie ha perso la voce: la pill del ramo riapre il
        // worktree esistente con un id nuovo invece di rifiutare con
        // BranchCollision.
        let reopened = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            branch: "omp/lane-rp01".to_string(),
            lane_id: "rp02".to_string(),
            kind: BranchKind::Local,
        })
        .unwrap();

        assert_eq!(reopened.worktree_path, created.worktree_path);
        assert_eq!(reopened.lane_id.as_deref(), Some("rp02"));
        assert!(!reopened.adopted, "un worktree Studio non diventa adottato");
        // La base resta quella di creazione, non il tip con il commit nuovo:
        // registrare il tip farebbe credere che la corsia non abbia lavoro.
        assert_eq!(reopened.base_commit.as_deref(), repo.commit.as_deref());
        assert_eq!(
            reopened.target_branch.as_deref(),
            Some("main"),
            "il target registrato vince sul ramo corrente della copia principale"
        );
        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert_eq!(
            config_get(&context, "omp/lane-rp01", "ompStudioLaneId")
                .unwrap()
                .as_deref(),
            Some("rp02")
        );

        // La chiusura passa dal nome con l'id VECCHIO della cartella: non deve
        // essere scambiata per un worktree estraneo.
        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.nested).unwrap(),
            worktree_path: reopened.workspace_path.clone(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();
        assert!(!worktree.exists());
        assert!(
            branch_exists(&context, "omp/lane-rp01").unwrap(),
            "chiudere il worktree non elimina il branch"
        );

        // Il commit proprio non integrato non si elimina senza consenso
        // esplicito, nemmeno dopo una riapertura.
        let refused = lane_integrate::delete_lane_branch_sync(
            lane_integrate::DeleteLaneBranchArgs {
                project_path: path_string(&repo.root).unwrap(),
                lane_id: "rp02".to_string(),
                confirm: true,
                discard_unintegrated: false,
            },
        )
        .unwrap_err();
        assert_eq!(refused.code, WorktreeErrorCode::ConfirmationRequired);
    }

    #[test]
    fn chiude_un_worktree_esterno_pulito_senza_toccare_il_branch() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-ext");
        let external = repo.container.join("worktree-esterno");
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                path_string(&external).unwrap().as_str(),
                "feat-ext",
            ],
        );

        let context = discover_repository(&path_string(&repo.root).unwrap()).unwrap();
        assert_eq!(
            config_get(&context, "feat-ext", "ompStudioManaged").unwrap(),
            None,
            "un worktree esterno non e' registrato da Studio"
        );
        let child = external.join("sottocartella");
        fs::create_dir(&child).unwrap();
        assert!(remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: path_string(&child).unwrap(),
            stop_processes: false,
            discard_ignored: false,
        }).is_err());
        assert!(external.is_dir());

        remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: path_string(&external).unwrap(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap();

        assert!(!external.exists());
        assert!(
            branch_exists(&context, "feat-ext").unwrap(),
            "il branch del worktree esterno resta intatto"
        );
    }

    #[test]
    fn non_chiude_un_worktree_esterno_con_file_locali() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-ext-dirty");
        let external = repo.container.join("worktree-esterno-sporco");
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                path_string(&external).unwrap().as_str(),
                "feat-ext-dirty",
            ],
        );

        let untracked = external.join("appunti.txt");
        fs::write(&untracked, "da conservare").unwrap();
        let blocked = remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: path_string(&external).unwrap(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap_err();
        assert_eq!(blocked.code, WorktreeErrorCode::DirtyWorktree);
        assert!(untracked.exists(), "nessun file locale viene eliminato");

        fs::remove_file(&untracked).unwrap();
        let exclude = repo.root.join(".git").join("info").join("exclude");
        let mut current = fs::read_to_string(&exclude).unwrap_or_default();
        current.push_str("ignorato.txt\n");
        fs::write(&exclude, current).unwrap();
        let ignored = external.join("ignorato.txt");
        fs::write(&ignored, "ignorato ma locale").unwrap();
        let blocked = remove_sync(RemoveWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            worktree_path: path_string(&external).unwrap(),
            stop_processes: false,
            discard_ignored: false,
        })
        .unwrap_err();
        assert_eq!(blocked.code, WorktreeErrorCode::IgnoredFiles);
        assert!(blocked.detail.unwrap_or_default().contains("ignorato.txt"));
        assert!(ignored.exists(), "nessun file ignorato viene eliminato");
    }

    #[test]
    fn apre_e_crea_worktree_anche_con_copia_principale_staccata() {
        let repo = repository(true);
        create_test_branch(&repo.root, "feat-det");
        let external = repo.container.join("worktree-staccato");
        test_git(
            &repo.root,
            &[
                "worktree",
                "add",
                path_string(&external).unwrap().as_str(),
                "feat-det",
            ],
        );
        test_git(&repo.root, &["checkout", "--detach"]);

        let attached = attach_sync(AttachWorktreeArgs {
            project_path: path_string(&repo.root).unwrap(),
            branch: "feat-det".to_string(),
            lane_id: "at09".to_string(),
            kind: BranchKind::Local,
        })
        .unwrap();
        assert_eq!(attached.branch.as_deref(), Some("feat-det"));
        assert!(attached.adopted);
        assert_eq!(attached.target_branch.as_deref(), Some("main"));

        // Anche la creazione ha un target esplicito: HEAD staccato non basta
        // per rifiutare una corsia isolata.
        let created = create_sync(create_args(&repo, "det01")).unwrap();
        assert_eq!(created.branch.as_deref(), Some("omp/lane-det01"));
        assert!(Path::new(&created.worktree_path).exists());
    }

    #[test]
    fn stesso_percorso_accetta_forme_equivalenti() {
        // Un percorso che non esiste non viene canonicalizzato: il confronto
        // resta letterale e non inventa uguaglianze.
        assert!(!same_path(
            Path::new("/percorso/inesistente-a"),
            Path::new("/percorso/inesistente-b")
        ));
        #[cfg(target_os = "macos")]
        {
            // `/tmp` e' un link a `/private/tmp`: git puo' restituire l'una o
            // l'altra forma per lo stesso worktree.
            assert!(same_path(Path::new("/tmp"), Path::new("/private/tmp")));
        }
    }

    #[test]
    fn errore_di_permesso_nella_destinazione_spiega_la_cartella() {
        let denied = WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Git non ha creato il worktree", "Git did not create the worktree"),
            "fatal: could not create work tree dir: Permission denied",
        );
        let mapped = explain_destination_failure(denied, Path::new("/tmp/genitore/.omp-wt-x"));
        assert_eq!(mapped.code, WorktreeErrorCode::GitCommandFailed);
        assert!(
            mapped.message.contains("/tmp/genitore"),
            "il messaggio deve dire quale cartella non e' scrivibile: {}",
            mapped.message
        );

        let other = WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Git non ha creato il worktree", "Git did not create the worktree"),
            "fatal: some other failure",
        );
        let untouched = explain_destination_failure(other, Path::new("/tmp/genitore/.omp-wt-x"));
        assert!(!untouched.message.contains("/tmp/genitore"));
    }

    #[test]
    fn chiusura_rifiuta_ignorati_fuori_allowlist_e_tollera_i_generati() {
        let repo = repository(true);
        let created = create_sync(create_args(&repo, "ig02")).unwrap();
        let worktree = PathBuf::from(&created.worktree_path);
        fs::write(repo.root.join(".git/info/exclude"), ".env\n").unwrap();
        let ignored = worktree.join(".env");
        fs::write(&ignored, "SEGRETO=1\n").unwrap();

        let result = remove_sync(remove_request(&repo, &created.worktree_path));
        assert!(
            matches!(&result, Err(error) if error.code == WorktreeErrorCode::IgnoredFiles),
            "la chiusura della corsia deve rifiutarsi di cancellare un file ignorato non in allowlist, ottenuto {result:?}"
        );
        let error = result.unwrap_err();
        assert!(error.message.contains(".env"));
        assert_eq!(error.detail.as_deref(), Some(".env"));
        assert_eq!(
            fs::read_to_string(&ignored).unwrap(),
            "SEGRETO=1\n",
            "il file ignorato deve restare nel worktree"
        );

        // `packages` non e' rigenerabile quando la voce ignorata e' un file al
        // suo interno: in un monorepo `packages/app/.env` e' lavoro locale.
        fs::remove_file(&ignored).unwrap();
        let nested = worktree.join("packages").join("app").join(".env");
        fs::create_dir_all(nested.parent().unwrap()).unwrap();
        fs::write(&nested, "SEGRETO=2\n").unwrap();
        let result = remove_sync(remove_request(&repo, &created.worktree_path));
        assert!(
            matches!(&result, Err(error) if error.code == WorktreeErrorCode::IgnoredFiles),
            "packages/app/.env non e' un output rigenerabile, ottenuto {result:?}"
        );
        assert!(nested.exists());

        // Col consenso esplicito il file ignorato viene eliminato con la corsia.
        let discard = RemoveWorktreeArgs {
            discard_ignored: true,
            ..remove_request(&repo, &created.worktree_path)
        };
        remove_sync(discard).unwrap();
        assert!(!worktree.exists());

        // Casse tollerate e cartelle rigenerabili (anche `packages/` intera)
        // non bloccano la chiusura.
        let next = create_sync(create_args(&repo, "ig03")).unwrap();
        let next_worktree = PathBuf::from(&next.worktree_path);
        fs::write(
            repo.root.join(".git/info/exclude"),
            ".DS_Store\n.venv/\nnode_modules/\npackages/\n",
        )
        .unwrap();
        for relative in [
            ".DS_Store",
            ".venv/lib/python",
            "node_modules/pkg/index.js",
            "packages/app/index.js",
        ] {
            let path = next_worktree.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "generato\n").unwrap();
        }
        remove_sync(remove_request(&repo, &next.worktree_path)).unwrap();
        assert!(
            !next_worktree.exists(),
            "casse tollerate e cartelle rigenerabili non devono bloccare la chiusura"
        );

        // Una cartella con `.gitignore` a `*` si dichiara generata; un file
        // uguale a quello della copia principale non e' una perdita.
        fs::write(repo.root.join(".git/info/exclude"), "locale.cfg\ntenuta/dato\n").unwrap();
        fs::write(repo.root.join("locale.cfg"), "uguale\n").unwrap();
        let last = create_sync(create_args(&repo, "ig04")).unwrap();
        let last_worktree = PathBuf::from(&last.worktree_path);
        fs::create_dir_all(last_worktree.join("generata")).unwrap();
        fs::write(last_worktree.join("generata/.gitignore"), "*\n").unwrap();
        fs::write(last_worktree.join("generata/messaggi.js"), "x\n").unwrap();
        fs::write(last_worktree.join("locale.cfg"), "cambiato\n").unwrap();
        let changed = remove_sync(remove_request(&repo, &last.worktree_path)).unwrap_err();
        assert_eq!(changed.detail.as_deref(), Some("locale.cfg"));
        fs::write(last_worktree.join("locale.cfg"), "uguale\n").unwrap();
        remove_sync(remove_request(&repo, &last.worktree_path)).unwrap();
        assert!(!last_worktree.exists());
        assert_eq!(fs::read_to_string(repo.root.join("locale.cfg")).unwrap(), "uguale\n");

        // `*` con `!.gitignore` e' una cartella tenuta dal progetto: blocca.
        assert!(!{
            let kept = repo.root.join("tenuta");
            fs::create_dir_all(&kept).unwrap();
            fs::write(kept.join(".gitignore"), "*\n!.gitignore\n").unwrap();
            declares_itself_generated(&repo.root, "tenuta/dato")
        });
    }
}
