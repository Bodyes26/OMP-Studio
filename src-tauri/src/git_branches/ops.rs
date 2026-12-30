//! Mutazioni dei rami: checkout, creazione, rinomina, eliminazione, base,
//! commit e merge.
//!
//! Ogni mutazione ripete le guardie nel backend (RAM-004): la UI puo' aver
//! deciso il fallback worktree su uno stato vecchio di qualche centinaio di
//! millisecondi, e un checkout sotto un dev server o sopra un albero sporco
//! perderebbe lavoro.

use std::path::{Path, PathBuf};
use std::process::Output;

use super::error::{
    looks_like_hook_failure, looks_like_index_lock, looks_like_overwrite_refusal, output_detail,
    GitOpError, GitOpErrorCode,
};
use super::overview;
use super::{
    blocking_processes, conflict_paths, current_branch, git_dir, has_head, is_ancestor,
    operation_at, porcelain_status, ref_exists, repo_root, require_success, rev_parse, run_git,
    run_git_with_timeout, same_path, stdout_text, worktrees, GitOperation, TempMessageFile,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MergeMode {
    Ff,
    Merge,
    Squash,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    pub sha: String,
    pub short: String,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    pub result: MergeOutcome,
    pub sha: Option<String>,
    pub conflicts: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MergeOutcome {
    Merged,
    FastForward,
    UpToDate,
    Conflict,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchDeleteResult {
    pub deleted_local: bool,
    pub deleted_remote: bool,
    pub remote_error: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationState {
    pub operation: Option<GitOperation>,
    pub conflicts: Vec<String>,
}

// ---------------------------------------------------------------------------
// Guardie comuni
// ---------------------------------------------------------------------------

/// Copia principale del clone: la prima voce di `worktree list`.
pub(crate) fn primary_root(root: &Path) -> Result<PathBuf, GitOpError> {
    Ok(worktrees(root)?
        .into_iter()
        .next()
        .map(|entry| entry.path)
        .unwrap_or_else(|| root.to_path_buf()))
}

fn dirty_error(files: &[String]) -> GitOpError {
    GitOpError::with_detail(
        GitOpErrorCode::Dirty,
        crate::tr!(
            "La copia principale ha modifiche non committate",
            "The primary checkout has uncommitted changes"
        ),
        files.iter().take(10).cloned().collect::<Vec<_>>().join("\n"),
    )
}

fn busy_error(labels: &[String]) -> GitOpError {
    GitOpError::with_detail(
        GitOpErrorCode::BusyProcess,
        crate::tr!(
            "Nella copia principale c'e' un processo in esecuzione",
            "A process is running in the primary checkout"
        ),
        labels.join("\n"),
    )
}

fn operation_error(operation: GitOperation) -> GitOpError {
    GitOpError::with_detail(
        GitOpErrorCode::OperationInProgress,
        crate::tr!(
            "C'e' un'operazione Git in corso",
            "A Git operation is in progress"
        ),
        format!("{operation:?}"),
    )
}

fn unborn_error() -> GitOpError {
    GitOpError::new(
        GitOpErrorCode::Unborn,
        crate::tr!(
            "Il repository non ha ancora commit",
            "The repository has no commit yet"
        ),
    )
}

/// Guardie di RAM-004, ricontrollate prima di ogni checkout nella copia
/// principale. `target` esclude il ramo che si sta gia' aprendo.
fn ensure_checkout_safe(primary: &Path, target: Option<&str>) -> Result<(), GitOpError> {
    if !has_head(primary) {
        return Err(unborn_error());
    }
    if let Some(operation) = super::operation_in(primary) {
        return Err(operation_error(operation));
    }
    let dirty = porcelain_status(primary, false)?;
    if !dirty.is_empty() {
        return Err(dirty_error(&dirty));
    }
    let busy = blocking_processes(primary);
    if !busy.is_empty() {
        return Err(busy_error(&busy));
    }
    if let Some(target) = target {
        for entry in worktrees(primary)? {
            if entry.branch.as_deref() == Some(target) && !same_path(&entry.path, primary) {
                return Err(GitOpError::with_detail(
                    GitOpErrorCode::CheckedOutElsewhere,
                    crate::tr!(
                        "Il ramo e' gia' in checkout in un'altra cartella",
                        "The branch is already checked out in another folder"
                    ),
                    super::path_string(&entry.path),
                ));
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Checkout / creazione / rinomina / eliminazione / tracking
// ---------------------------------------------------------------------------

pub(crate) fn switch_branch(project_path: &str, branch: &str) -> Result<(), GitOpError> {
    let project = Path::new(project_path);
    let root = repo_root(project)?;
    let primary = primary_root(&root)?;
    let branch = branch.trim();
    if branch.is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::InvalidName,
            crate::tr!("Nome del ramo mancante", "Missing branch name"),
        ));
    }
    if stable_name_invalid(&root, branch)? {
        return Err(GitOpError::new(
            GitOpErrorCode::InvalidName,
            crate::tr!("Nome del ramo non valido", "Invalid branch name"),
        ));
    }
    super::ensure_branch_exists(&root, branch)?;
    if current_branch(&primary).as_deref() == Some(branch) {
        return Ok(());
    }
    ensure_checkout_safe(&primary, Some(branch))?;
    let output = run_git(&primary, &["checkout", branch])?;
    if !output.status.success() {
        return Err(map_checkout_failure(&output));
    }
    crate::git_state::invalidate(&root);
    Ok(())
}

fn map_checkout_failure(output: &Output) -> GitOpError {
    let detail = output_detail(output);
    if looks_like_index_lock(&detail) {
        return GitOpError::index_locked();
    }
    if looks_like_overwrite_refusal(&detail) {
        return GitOpError::with_detail(
            GitOpErrorCode::Dirty,
            crate::tr!(
                "Il checkout sovrascriverebbe modifiche locali",
                "The checkout would overwrite local changes"
            ),
            detail,
        );
    }
    if looks_like_hook_failure(&detail) {
        return GitOpError::with_detail(
            GitOpErrorCode::HookFailed,
            crate::tr!("Un hook Git ha bloccato il checkout", "A Git hook blocked the checkout"),
            detail,
        );
    }
    GitOpError::with_detail(
        GitOpErrorCode::Git,
        crate::tr!("Il checkout non e' riuscito", "The checkout failed"),
        detail,
    )
}

pub(crate) fn create_branch(
    project_path: &str,
    name: &str,
    start_point: Option<&str>,
    checkout: bool,
) -> Result<(), GitOpError> {
    let root = repo_root(Path::new(project_path))?;
    let name = name.trim();
    if stable_name_invalid(&root, name)? {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::InvalidName,
            crate::tr!("Nome del ramo non valido", "Invalid branch name"),
            name.to_string(),
        ));
    }
    if ref_exists(&root, &format!("refs/heads/{name}")) {
        return Err(GitOpError::new(
            GitOpErrorCode::AlreadyExists,
            crate::tr!("Esiste gia' un ramo con questo nome", "A branch with this name already exists"),
        ));
    }
    if let Some(start) = start_point.filter(|value| !value.trim().is_empty()) {
        if rev_parse(&root, &format!("{}^{{commit}}", start.trim())).is_none() {
            return Err(GitOpError::with_detail(
                GitOpErrorCode::NotFound,
                crate::tr!(
                    "Il punto di partenza non esiste",
                    "The starting point does not exist"
                ),
                start.to_string(),
            ));
        }
    }
    if checkout {
        let primary = primary_root(&root)?;
        ensure_checkout_safe(&primary, Some(name))?;
        let mut args: Vec<&str> = vec!["checkout", "-b", name];
        if let Some(start) = start_point.filter(|value| !value.trim().is_empty()) {
            args.push(start.trim());
        }
        let output = run_git(&primary, &args)?;
        if !output.status.success() {
            return Err(map_checkout_failure(&output));
        }
    } else {
        let mut args: Vec<&str> = vec!["branch", name];
        if let Some(start) = start_point.filter(|value| !value.trim().is_empty()) {
            args.push(start.trim());
        }
        let output = run_git(&root, &args)?;
        if !output.status.success() {
            return Err(GitOpError::output(
                crate::tr!("Il ramo non e' stato creato", "The branch was not created"),
                &output,
            ));
        }
    }
    crate::git_state::invalidate(&root);
    Ok(())
}

/// `git check-ref-format --branch` accetta anche forme che git stesso rifiuta
/// come nome di un nuovo ramo (es. `@{-1}`): la verifica resta quella di git,
/// qui si scartano solo i casi vuoti o con caratteri di controllo.
fn stable_name_invalid(root: &Path, name: &str) -> Result<bool, GitOpError> {
    if name.is_empty() || name.starts_with('-') || name.contains('\0') || name.contains('\n') {
        return Ok(true);
    }
    let output = run_git(root, &["check-ref-format", "--branch", name])?;
    Ok(!output.status.success())
}

pub(crate) fn rename_branch(project_path: &str, from: &str, to: &str) -> Result<(), GitOpError> {
    let root = repo_root(Path::new(project_path))?;
    let from = from.trim();
    let to = to.trim();
    super::ensure_branch_exists(&root, from)?;
    if stable_name_invalid(&root, to)? {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::InvalidName,
            crate::tr!("Nome del ramo non valido", "Invalid branch name"),
            to.to_string(),
        ));
    }
    if ref_exists(&root, &format!("refs/heads/{to}")) {
        return Err(GitOpError::new(
            GitOpErrorCode::AlreadyExists,
            crate::tr!("Esiste gia' un ramo con questo nome", "A branch with this name already exists"),
        ));
    }
    let output = run_git(&root, &["branch", "-m", from, to])?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!("Il ramo non e' stato rinominato", "The branch was not renamed"),
            &output,
        ));
    }
    // `git branch -m` migra anche `branch.<nome>.*`: la base e la ricevuta
    // Studio seguono il ramo senza doverle riscrivere.
    crate::git_state::invalidate(&root);
    for entry in worktrees(&root).unwrap_or_default() {
        crate::git_state::invalidate(&entry.path);
    }
    Ok(())
}

pub(crate) fn delete_branch(
    project_path: &str,
    name: &str,
    force: bool,
    remote: Option<&str>,
    discard_ignored: bool,
) -> Result<BranchDeleteResult, GitOpError> {
    let project = Path::new(project_path);
    let root = repo_root(project)?;
    let name = name.trim();
    super::ensure_branch_exists(&root, name)?;
    let protected = |reason: &str, detail: Option<String>| {
        GitOpError::with_detail(
            GitOpErrorCode::Protected,
            crate::tr!(
                "Questo ramo non si puo' eliminare",
                "This branch cannot be deleted"
            ),
            format!("{reason}{}", detail.map(|d| format!(": {d}")).unwrap_or_default()),
        )
    };

    let view = overview::build(&root, project, false)?;
    if view.default_branch.as_deref() == Some(name) {
        return Err(protected(
            crate::tr!("e' il ramo di default", "it is the default branch"),
            None,
        ));
    }
    let info = view.branches.iter().find(|info| info.name == name);
    let occupied = info.and_then(|info| info.worktree_path.as_deref());
    // Orfano esterno: Git lo marca prunable, non e' bloccato e la cartella non
    // esiste piu'. Si puo' togliere la sola registrazione, piu' avanti e solo
    // dopo i controlli di integrazione, come per una corsia di Studio.
    let orphan_registration = occupied.filter(|path| {
        !same_path(&root, Path::new(path))
            && info.is_some_and(|info| {
                crate::projects::worktrees::worktree_orphan_removable(
                    info.prunable_reason.as_deref(),
                    info.locked_reason.as_deref(),
                    Path::new(path),
                )
            })
    });
    if let Some(path) = occupied {
        if orphan_registration.is_none()
            && (!info.is_some_and(|b| !b.is_primary && b.studio.managed && !b.studio.adopted)
                || same_path(&root, Path::new(path)))
        {
            return Err(protected(
                crate::tr!("e' in checkout in una cartella", "it is checked out in a folder"),
                Some(path.to_string()),
            ));
        }
    }
    let reference = info
        .and_then(|info| info.base_ref.clone())
        .or_else(|| info.and_then(|info| info.upstream.clone()))
        .or_else(|| view.default_branch.clone());
    let reference_ref = reference
        .as_deref()
        .map(|reference| qualify_ref(&view, reference));
    // La ricevuta di integrazione di Studio (squash/merge_into) e' una prova
    // esplicita solo finche' il commit integrato e' ancora contenuto nel
    // target: un reset o una riscrittura del target la rendono falsa.
    let receipt_target_ref = info
        .and_then(|info| {
            info.studio
                .integrated_target
                .as_deref()
                .or(info.studio.target_branch.as_deref())
        })
        .map(|target| qualify_ref(&view, target))
        .filter(|target| target.starts_with("refs/"))
        .or_else(|| reference_ref.clone());
    let receipt = info
        .and_then(|info| info.studio.integrated_commit.as_deref())
        .is_some_and(|commit| {
            receipt_target_ref
                .as_deref()
                .is_some_and(|target| is_ancestor(&root, commit, target).unwrap_or(false))
        });

    if !force && !receipt {
        if let (Some(_), Some(reference_ref)) = (reference.as_deref(), reference_ref.as_deref()) {
            // Sempre `refs/heads/<nome>`: un tag omonimo non deve far credere
            // integrato un ramo che non lo e'.
            let merged = same_tip(&root, name, reference_ref)
                || is_ancestor(&root, &format!("refs/heads/{name}"), reference_ref)
                    .unwrap_or(false);
            if !merged {
                let count = unmerged_count(&root, name, reference_ref);
                return Err(GitOpError::with_detail(
                    GitOpErrorCode::NotMerged,
                    crate::tr!(
                        "Il ramo ha commit non integrati",
                        "The branch has unmerged commits"
                    ),
                    count,
                ));
            }
        }
    }

    // Una corsia chiusa puo' non essere piu' nello store, ma occupare ancora
    // il ramo in Git. Liberarla solo dopo aver verificato l'integrazione.
    if let Some(path) = occupied {
        if !force && !receipt && reference_ref.is_none() {
            return Err(protected(
                crate::tr!("integrazione non verificabile", "cannot verify integration"),
                Some(path.to_string()),
            ));
        }
        if orphan_registration.is_some() {
            crate::projects::worktrees::remove_orphan_worktree_registration(
                &root,
                Path::new(path),
            )
            .map_err(worktree_failure)?;
        } else {
            if let Some(operation) = operation_at(&git_dir(Path::new(path))?) {
                return Err(operation_error(operation));
            }
            crate::projects::worktrees::remove_branch_checkout(
                project_path,
                path,
                name,
                discard_ignored,
            )
            .map_err(|err| GitOpError {
                code: if err.code
                    == crate::projects::worktrees::WorktreeErrorCode::IgnoredFiles
                {
                    GitOpErrorCode::IgnoredFiles
                } else {
                    GitOpErrorCode::Protected
                },
                message: err.message,
                detail: err.detail,
            })?;
        }
    }

    // Verificato l'integrazione nella base (o presente la ricevuta), `-D` e'
    // sicuro; senza riferimento si lascia decidere a `-d`, che rifiuta un ramo
    // non fuso in HEAD.
    let flag = if force || receipt || reference_ref.is_some() { "-D" } else { "-d" };
    let output = run_git(&root, &["branch", flag, name])?;
    if !output.status.success() {
        let detail = output_detail(&output);
        if detail.to_ascii_lowercase().contains("not fully merged") {
            let count = reference
                .as_deref()
                .map(|reference| unmerged_count(&root, name, reference))
                .unwrap_or_default();
            return Err(GitOpError::with_detail(
                GitOpErrorCode::NotMerged,
                crate::tr!(
                    "Il ramo ha commit non integrati",
                    "The branch has unmerged commits"
                ),
                count,
            ));
        }
        if looks_like_index_lock(&detail) {
            return Err(GitOpError::index_locked());
        }
        return Err(GitOpError::output(
            crate::tr!("Il ramo non e' stato eliminato", "The branch was not deleted"),
            &output,
        ));
    }

    let mut deleted_remote = false;
    let mut remote_error = None;
    if let Some(requested) = remote.map(str::trim).filter(|value| !value.is_empty()) {
        // Dopo una rinomina l'upstream indica il nome vero sul remote; senza,
        // si cancellerebbe un ramo che non esiste o che non e' nostro.
        let upstream = info.and_then(|info| info.upstream.clone());
        let (remote_name, remote_branch) = match upstream
            .as_deref()
            .and_then(|upstream| upstream.split_once('/'))
        {
            Some((remote, branch)) => (remote.to_string(), branch.to_string()),
            None => (requested.to_string(), name.to_string()),
        };
        // Lease sul commit remoto noto: non si distruggono commit che altri
        // hanno spinto dopo l'ultimo fetch.
        let known_tip = rev_parse(
            &root,
            &format!("refs/remotes/{remote_name}/{remote_branch}"),
        );
        let mut args: Vec<String> = vec!["push".to_string()];
        if let Some(tip) = known_tip.as_deref() {
            args.push(format!(
                "--force-with-lease=refs/heads/{remote_branch}:{tip}"
            ));
        }
        args.push(remote_name);
        args.push("--delete".to_string());
        args.push(remote_branch);
        let mut command = super::git_command(&root);
        command.args(&args);
        match crate::github::auth::capture_with_timeout(&mut command, crate::git_env::NETWORK_TIMEOUT) {
            Ok(Some(output)) if output.status.success() => deleted_remote = true,
            Ok(Some(output)) => {
                // Il ramo locale e' gia' stato eliminato: la cancellazione
                // remota fallita non annulla il risultato, lo dichiara.
                remote_error = Some(output_detail(&output));
            }
            Ok(None) => {
                remote_error = Some(crate::tr!(
                    "Il remote non ha risposto in tempo",
                    "The remote did not respond in time"
                ).to_string());
            }
            Err(error) => remote_error = Some(error.to_string()),
        }
    }

    crate::git_state::invalidate(&root);
    Ok(BranchDeleteResult {
        deleted_local: true,
        deleted_remote,
        remote_error,
    })
}

fn same_tip(root: &Path, branch: &str, reference_ref: &str) -> bool {
    rev_parse(root, &format!("refs/heads/{branch}")) == rev_parse(root, reference_ref)
}

/// Ref completa per un riferimento dell'overview: la base puo' essere un ramo
/// locale o `remote/nome`.
fn qualify_ref(view: &overview::BranchOverview, reference: &str) -> String {
    if reference.starts_with("refs/") {
        return reference.to_string();
    }
    if view.branches.iter().any(|info| info.name == reference) {
        format!("refs/heads/{reference}")
    } else if view
        .remote_branches
        .iter()
        .any(|info| info.ref_name == reference)
    {
        format!("refs/remotes/{reference}")
    } else {
        reference.to_string()
    }
}

fn unmerged_count(root: &Path, branch: &str, reference: &str) -> String {
    run_git(
        root,
        &[
            "rev-list",
            "--count",
            &format!("{reference}..refs/heads/{branch}"),
        ],
    )
    .ok()
    .map(|output| stdout_text(&output).trim().to_string())
    .filter(|value| !value.is_empty())
    .unwrap_or_else(|| "0".to_string())
}

pub(crate) fn track_branch(project_path: &str, remote_ref: &str) -> Result<String, GitOpError> {
    let root = repo_root(Path::new(project_path))?;
    let remote_ref = remote_ref.trim();
    let Some((_remote, name)) = remote_ref.split_once('/') else {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NotFound,
            crate::tr!("Ramo remoto non valido", "Invalid remote branch"),
            remote_ref.to_string(),
        ));
    };
    if !ref_exists(&root, &format!("refs/remotes/{remote_ref}")) {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NotFound,
            crate::tr!("Il ramo remoto non esiste", "The remote branch does not exist"),
            remote_ref.to_string(),
        ));
    }
    if ref_exists(&root, &format!("refs/heads/{name}")) {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::AlreadyExists,
            crate::tr!("Esiste gia' un ramo locale con questo nome", "A local branch with this name already exists"),
            name.to_string(),
        ));
    }
    let output = run_git(&root, &["branch", "--track", name, remote_ref])?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!("Il ramo locale non e' stato creato", "The local branch was not created"),
            &output,
        ));
    }
    crate::git_state::invalidate(&root);
    Ok(name.to_string())
}

pub(crate) fn set_base(
    project_path: &str,
    branch: &str,
    base_ref: Option<&str>,
) -> Result<(), GitOpError> {
    let root = repo_root(Path::new(project_path))?;
    let branch = branch.trim();
    super::ensure_branch_exists(&root, branch)?;
    let key = format!("branch.{branch}.ompStudioBaseRef");
    match base_ref.map(str::trim).filter(|value| !value.is_empty()) {
        Some(base) => {
            if !ref_exists(&root, &format!("refs/heads/{base}"))
                && !ref_exists(&root, &format!("refs/remotes/{base}"))
            {
                return Err(GitOpError::with_detail(
                    GitOpErrorCode::NotFound,
                    crate::tr!("La base indicata non esiste", "The requested base does not exist"),
                    base.to_string(),
                ));
            }
            let output = run_git(
                &root,
                &["config", "--local", "--replace-all", &key, base],
            )?;
            require_success(
                output,
                "La base del ramo non e' stata salvata",
                "The branch base was not saved",
            )?;
        }
        None => {
            let output = run_git(&root, &["config", "--local", "--unset-all", &key])?;
            // Codice 5: chiave assente, cioe' gia' senza override.
            if !output.status.success() && output.status.code() != Some(5) {
                return Err(GitOpError::output(
                    crate::tr!("La base del ramo non e' stata rimossa", "The branch base was not removed"),
                    &output,
                ));
            }
        }
    }
    crate::git_state::invalidate(&root);
    Ok(())
}

// ---------------------------------------------------------------------------
// Commit semplice (RAM-010)
// ---------------------------------------------------------------------------

pub(crate) fn commit(
    workspace_path: &str,
    message: &str,
    exclude: &[String],
) -> Result<CommitResult, GitOpError> {
    let workspace = Path::new(workspace_path);
    let root = repo_root(workspace)?;
    let message = message.trim();
    if message.is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!("Il messaggio di commit e' vuoto", "The commit message is empty"),
        ));
    }
    // Nessun commit con percorsi non risolti, anche senza merge/rebase in
    // corso: dopo un autostash conflittuale git lascia un indice `UU` e un
    // `commit -A` committerebbe i marcatori di conflitto.
    let unmerged = conflict_paths(workspace)?;
    if !unmerged.is_empty() {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::Conflict,
            crate::tr!(
                "Ci sono file in conflitto da risolvere",
                "There are conflicted files to resolve"
            ),
            unmerged.join("\n"),
        ));
    }
    let dir = git_dir(workspace)?;
    match operation_at(&dir) {
        // Una merge in corso si conclude proprio con questo commit (RAM-014).
        Some(GitOperation::Merge) => {}
        Some(operation) => return Err(operation_error(operation)),
        None => {}
    }

    // Le esclusioni sono relative alla RADICE del repository, come i percorsi
    // di `git status`; add e reset girano dalla radice cosi' il commit prende
    // tutto il repository, non solo la sottocartella aperta.
    let excluded =
        super::expand_rename_excludes(&root, &resolve_excludes(&root, exclude));
    let mut add_args: Vec<String> = vec!["add".to_string(), "-A".to_string(), "--".to_string(), ".".to_string()];
    for path in &excluded {
        add_args.push(format!(":(top,exclude,literal){path}"));
    }
    let add_refs: Vec<&str> = add_args.iter().map(String::as_str).collect();
    run_index_retry(&root, &add_refs, "L'indice Git non accetta le modifiche")?;

    if !excluded.is_empty() {
        let mut reset_args: Vec<String> = vec!["reset".to_string(), "-q".to_string(), "--".to_string()];
        for path in &excluded {
            reset_args.push(format!(":(top,literal){path}"));
        }
        let reset_refs: Vec<&str> = reset_args.iter().map(String::as_str).collect();
        run_index_retry(&root, &reset_refs, "La lista dei file esclusi non e' stata applicata")?;
    }

    if !has_staged_changes(&root)? {
        return Err(GitOpError::new(
            GitOpErrorCode::NothingToCommit,
            crate::tr!("Non c'e' nulla da committare", "There is nothing to commit"),
        ));
    }

    let message_file = TempMessageFile::write(message)?;
    let mut path_arg = message_file.path().to_string_lossy().to_string();
    // Su Windows un percorso con spazi e' comunque un singolo argomento.
    if path_arg.is_empty() {
        path_arg = ".".to_string();
    }
    let commit_args = ["commit", "-F", path_arg.as_str()];
    let output = retry_locked(&root, &commit_args)?;
    if !output.status.success() {
        return Err(map_commit_failure(&root, &output));
    }
    let sha = rev_parse(&root, "HEAD").ok_or_else(|| {
        GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!("Il commit non e' stato creato", "The commit was not created"),
        )
    })?;
    let short = run_git(&root, &["rev-parse", "--short", "HEAD"])
        .ok()
        .map(|output| stdout_text(&output).trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| sha.chars().take(7).collect());
    crate::git_state::invalidate(&root);
    Ok(CommitResult { sha, short })
}

fn has_staged_changes(root: &Path) -> Result<bool, GitOpError> {
    if !has_head(root) {
        let output = run_git(root, &["ls-files", "-z"])?;
        if !output.status.success() {
            return Err(GitOpError::output(
                crate::tr!("Impossibile leggere l'indice Git", "Cannot read the Git index"),
                &output,
            ));
        }
        return Ok(output.stdout.iter().any(|byte| *byte != 0));
    }
    let output = run_git(root, &["diff", "--cached", "--quiet"])?;
    if output.status.success() {
        return Ok(false);
    }
    if output.status.code() == Some(1) {
        return Ok(true);
    }
    Err(GitOpError::output(
        crate::tr!("Impossibile leggere l'indice Git", "Cannot read the Git index"),
        &output,
    ))
}

fn run_index_retry(cwd: &Path, args: &[&str], message_it: &str) -> Result<(), GitOpError> {
    let output = retry_locked(cwd, args)?;
    require_success(
        output,
        message_it,
        "Git did not accept the working tree changes",
    )?;
    Ok(())
}

/// Tre tentativi con attesa crescente: `index.lock` e' quasi sempre un altro
/// comando dello stesso Studio appena concluso (turn commit, watcher).
fn retry_locked(cwd: &Path, args: &[&str]) -> Result<Output, GitOpError> {
    for attempt in 0..3 {
        let output = run_git_with_timeout(cwd, args, crate::git_env::LOCAL_HOOK_TIMEOUT)?;
        if output.status.success() {
            return Ok(output);
        }
        let detail = output_detail(&output);
        if !looks_like_index_lock(&detail) {
            return Ok(output);
        }
        if attempt < 2 {
            std::thread::sleep(std::time::Duration::from_millis(120 * (attempt as u64 + 1)));
        }
    }
    Err(GitOpError::index_locked())
}

fn map_commit_failure(root: &Path, output: &Output) -> GitOpError {
    let detail = output_detail(output);
    if looks_like_index_lock(&detail) {
        return GitOpError::index_locked();
    }
    if looks_like_hook_failure(&detail) || has_executable_hook(root) {
        return GitOpError::with_detail(
            GitOpErrorCode::HookFailed,
            crate::tr!("Un hook Git ha bloccato il commit", "A Git hook blocked the commit"),
            detail,
        );
    }
    GitOpError::with_detail(
        GitOpErrorCode::Git,
        crate::tr!("Il commit non e' riuscito", "The commit failed"),
        detail,
    )
}

/// Un hook che rifiuta esce senza dire «hook»: la sola prova e' che ne esista
/// uno eseguibile per questo commit. Non si disattiva nulla: la firma e gli
/// hook configurati dall'utente restano rispettati (RAM-010).
fn has_executable_hook(root: &Path) -> bool {
    let output = match run_git(root, &["rev-parse", "--git-path", "hooks"]) {
        Ok(output) if output.status.success() => output,
        _ => return false,
    };
    let dir = PathBuf::from(stdout_text(&output).trim());
    let dir = if dir.is_absolute() { dir } else { root.join(dir) };
    for name in ["pre-commit", "commit-msg", "prepare-commit-msg"] {
        let path = dir.join(name);
        if !path.is_file() {
            continue;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = std::fs::metadata(&path) {
                if meta.permissions().mode() & 0o111 != 0 {
                    return true;
                }
            }
        }
        #[cfg(not(unix))]
        {
            return true;
        }
    }
    false
}

/// Percorsi esclusi in forma relativa alla radice del repository (la stessa
/// forma di `git status --porcelain`). Un percorso assoluto viene accettato
/// solo se sta dentro il repository.
fn resolve_excludes(root: &Path, exclude: &[String]) -> Vec<String> {
    let root_normalized = normalize_lexical(&root.canonicalize().unwrap_or_else(|_| root.to_path_buf()));
    let mut resolved = Vec::new();
    for entry in exclude {
        let trimmed = entry.trim();
        if trimmed.is_empty() {
            continue;
        }
        let candidate = if Path::new(trimmed).is_absolute() {
            PathBuf::from(trimmed)
        } else {
            root_normalized.join(trimmed)
        };
        let candidate = normalize_lexical(&candidate);
        if let Ok(relative) = candidate.strip_prefix(&root_normalized) {
            let text = relative
                .components()
                .map(|component| component.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/");
            if !text.is_empty() {
                resolved.push(text);
            }
        }
    }
    resolved
}

fn normalize_lexical(path: &Path) -> PathBuf {
    let mut output = PathBuf::new();
    for component in path.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                let _ = output.pop();
            }
            other => output.push(other.as_os_str()),
        }
    }
    output
}

// ---------------------------------------------------------------------------
// Stato dell'operazione, continua, annulla (RAM-011)
// ---------------------------------------------------------------------------

pub(crate) fn operation_state(workspace_path: &str) -> Result<OperationState, GitOpError> {
    let workspace = Path::new(workspace_path);
    let dir = git_dir(workspace)?;
    Ok(OperationState {
        operation: operation_at(&dir),
        conflicts: conflict_paths(workspace)?,
    })
}

/// Squash in corso: SQUASH_MSG senza MERGE_HEAD. Il messaggio del commit e'
/// quello preparato da `git merge --squash`.
fn squash_message(git_dir: &Path) -> Option<PathBuf> {
    let path = git_dir.join("SQUASH_MSG");
    (path.is_file() && !git_dir.join("MERGE_HEAD").exists()).then_some(path)
}

fn continue_args(operation: GitOperation) -> Option<&'static [&'static str]> {
    match operation {
        GitOperation::Merge => Some(&["-c", "core.editor=true", "merge", "--continue"]),
        GitOperation::Rebase => Some(&["-c", "core.editor=true", "rebase", "--continue"]),
        GitOperation::CherryPick => Some(&["-c", "core.editor=true", "cherry-pick", "--continue"]),
        GitOperation::Revert => Some(&["-c", "core.editor=true", "revert", "--continue"]),
        GitOperation::Bisect => None,
    }
}

fn abort_args(operation: GitOperation) -> &'static [&'static str] {
    match operation {
        GitOperation::Merge => &["merge", "--abort"],
        GitOperation::Rebase => &["rebase", "--abort"],
        GitOperation::CherryPick => &["cherry-pick", "--abort"],
        GitOperation::Revert => &["revert", "--abort"],
        GitOperation::Bisect => &["bisect", "reset"],
    }
}

fn has_conflict_markers(root: &Path, repo_relative: &str) -> bool {
    let path = root.join(repo_relative);
    let Ok(file) = std::fs::File::open(&path) else {
        // File sparito: la cancellazione e' una risoluzione valida.
        return false;
    };
    // Streaming fino a EOF: un file grande non deve nascondere un conflitto
    // oltre il primo blocco letto. Solo apertura e chiusura sono marcatori
    // inequivocabili: `=======` da solo e' anche una sottolineatura Markdown
    // (setext) che l'utente puo' aver scritto risolvendo il conflitto.
    let mut reader = std::io::BufReader::new(file);
    let mut line = Vec::new();
    loop {
        line.clear();
        match std::io::BufRead::read_until(&mut reader, b'\n', &mut line) {
            Ok(0) => return false,
            Ok(_) => {}
            Err(_) => return true,
        }
        let content = line.strip_suffix(b"\n").unwrap_or(&line);
        let content = content.strip_suffix(b"\r").unwrap_or(content);
        if content.starts_with(b"<<<<<<<") || content.starts_with(b">>>>>>>") {
            return true;
        }
    }
}

/// Mette in stage solo i conflitti senza marcatori. Restituisce quelli che
/// hanno ancora bisogno di una scelta dell'utente.
fn stage_resolved_conflicts(
    root: &Path,
    conflicts: &[String],
) -> Result<Vec<String>, GitOpError> {
    let mut remaining = Vec::new();
    let mut stage = Vec::new();
    for path in conflicts {
        if has_conflict_markers(root, path) {
            remaining.push(path.clone());
        } else {
            stage.push(path.clone());
        }
    }
    if !stage.is_empty() {
        let mut args: Vec<String> = vec![
            "add".to_string(),
            "-A".to_string(),
            "--".to_string(),
        ];
        for path in &stage {
            args.push(format!(":(top,literal){path}"));
        }
        let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let output = retry_locked(root, &arg_refs)?;
        if !output.status.success() {
            return Err(GitOpError::output(
                crate::tr!(
                    "I file risolti non sono stati messi in stage",
                    "The resolved files were not staged"
                ),
                &output,
            ));
        }
    }
    Ok(remaining)
}

pub(crate) fn operation_continue(workspace_path: &str) -> Result<OperationState, GitOpError> {
    let workspace = Path::new(workspace_path);
    let state = operation_state(workspace_path)?;
    let Some(operation) = state.operation else {
        return Ok(state);
    };
    let root = repo_root(workspace)?;
    // I file che l'utente ha risolto nell'editor non contengono piu'
    // marcatori: vanno messi in stage, altrimenti `--continue` fallirebbe per
    // sempre (nessun altro comando li stagia).
    let remaining = stage_resolved_conflicts(&root, &state.conflicts)?;
    if !remaining.is_empty() {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::Conflict,
            crate::tr!(
                "Ci sono file in conflitto da risolvere",
                "There are conflicted files to resolve"
            ),
            remaining.join("\n"),
        ));
    }
    let dir = git_dir(workspace)?;
    let squash = (operation == GitOperation::Merge)
        .then(|| squash_message(&dir))
        .flatten();
    let output = if let Some(message) = squash.as_ref() {
        // Conflitti di squash risolti: il commit prende il messaggio che git
        // aveva preparato (SQUASH_MSG), come farebbe `git commit` a mano.
        let path_arg = super::path_string(message);
        run_git_with_timeout(
            workspace,
            &["commit", "-F", &path_arg],
            crate::git_env::LOCAL_HOOK_TIMEOUT,
        )?
    } else {
        let Some(args) = continue_args(operation) else {
            return Err(GitOpError::new(
                GitOpErrorCode::Unsupported,
                crate::tr!(
                    "Il bisect non ha un'operazione da continuare",
                    "Bisect has no operation to continue"
                ),
            ));
        };
        run_git_with_timeout(workspace, args, crate::git_env::LOCAL_HOOK_TIMEOUT)?
    };
    if !output.status.success() {
        return Err(map_commit_failure(&root, &output));
    }
    if let Some(message) = squash.as_ref() {
        // `git commit` consuma SQUASH_MSG; se un hook lo ha lasciato, non deve
        // continuare a sembrare un'operazione in corso.
        let _ = std::fs::remove_file(message);
    }
    crate::git_state::invalidate(&root);
    operation_state(workspace_path)
}

pub(crate) fn operation_abort(workspace_path: &str) -> Result<OperationState, GitOpError> {
    let workspace = Path::new(workspace_path);
    let state = operation_state(workspace_path)?;
    let Some(operation) = state.operation else {
        return Ok(state);
    };
    let dir = git_dir(workspace)?;
    let squash = (operation == GitOperation::Merge)
        .then(|| squash_message(&dir))
        .flatten();
    let output = if squash.is_some() {
        // `reset --merge` (equivalentemente `--keep`) riporta indice e file
        // toccati dal merge allo stato di HEAD lasciando intatte le modifiche
        // locali non toccate: `merge --abort` non esiste per lo squash.
        run_git(workspace, &["reset", "--merge"])?
    } else {
        run_git(workspace, abort_args(operation))?
    };
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "L'operazione non e' stata annullata",
                "The operation was not aborted"
            ),
            &output,
        ));
    }
    if let Some(message) = squash.as_ref() {
        let _ = std::fs::remove_file(message);
    }
    crate::git_state::invalidate(&repo_root(workspace).unwrap_or_else(|_| workspace.to_path_buf()));
    operation_state(workspace_path)
}

// ---------------------------------------------------------------------------
// Merge (RAM-014)
// ---------------------------------------------------------------------------

fn worktree_failure(error: crate::projects::worktrees::WorktreeError) -> GitOpError {
    let code = match error.code {
        crate::projects::worktrees::WorktreeErrorCode::GitCommandFailed => GitOpErrorCode::Git,
        _ => GitOpErrorCode::Dirty,
    };
    GitOpError {
        code,
        message: error.message,
        detail: error.detail,
    }
}

fn rebase_head_name(git_dir: &Path) -> Option<String> {
    for sub in ["rebase-merge", "rebase-apply"] {
        if let Ok(text) = std::fs::read_to_string(git_dir.join(sub).join("head-name")) {
            let name = text.trim().to_string();
            if !name.is_empty() {
                return Some(name);
            }
        }
    }
    None
}

/// Nessuna mutazione mentre un'operazione Git e' in corso sul ramo target:
/// un'operazione in una corsia estranea non blocca il merge (RAM-016).
fn ensure_no_operation_on_target(root: &Path, target: &str) -> Result<(), GitOpError> {
    let target_ref = format!("refs/heads/{target}");
    for entry in worktrees(root)? {
        let dir = match git_dir(&entry.path) {
            Ok(dir) => dir,
            Err(_) => continue,
        };
        let on_target = entry.branch.as_deref() == Some(target)
            || rebase_head_name(&dir).as_deref() == Some(target_ref.as_str());
        if on_target {
            if let Some(operation) = super::operation_at(&dir) {
                return Err(operation_error(operation));
            }
        }
    }
    Ok(())
}

fn ensure_no_ignored_overwrite(root: &Path, old: &str, new: &str) -> Result<(), GitOpError> {
    crate::projects::worktrees::ensure_no_ignored_overwrite_between(root, old, new)
        .map_err(worktree_failure)
}

pub(crate) fn merge_into(
    project_path: &str,
    source: &str,
    target: &str,
    mode: MergeMode,
    message: Option<&str>,
) -> Result<MergeResult, GitOpError> {
    let root = repo_root(Path::new(project_path))?;
    let source = source.trim();
    let mut target = target.trim().to_string();
    if !ref_exists(&root, &format!("refs/heads/{source}")) {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NotFound,
            crate::tr!("Il ramo sorgente non esiste", "The source branch does not exist"),
            source.to_string(),
        ));
    }
    if !ref_exists(&root, &format!("refs/heads/{target}")) {
        // La base mostrata dalla pill e' spesso `origin/main` (upstream diverso
        // dal ramo): il merge locale va sul ramo locale omonimo, mai su un ref
        // remoto che non si puo' muovere.
        if let Some((_remote, local)) = target.split_once('/') {
            let local = local.to_string();
            if ref_exists(&root, &format!("refs/heads/{local}")) {
                target = local;
            } else {
                return Err(GitOpError::with_detail(
                    GitOpErrorCode::Unsupported,
                    crate::tr!(
                        "La base esiste solo sul remote: fai prima pull o checkout",
                        "The base exists only on the remote: pull or check it out first"
                    ),
                    target,
                ));
            }
        } else {
            return Err(GitOpError::with_detail(
                GitOpErrorCode::NotFound,
                crate::tr!("Il ramo di destinazione non esiste", "The target branch does not exist"),
                target,
            ));
        }
    }
    if source == target {
        return Err(GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!("Sorgente e destinazione coincidono", "Source and target are the same branch"),
        ));
    }
    ensure_no_operation_on_target(&root, &target)?;
    let source_tip = rev_parse(&root, &format!("refs/heads/{source}")).ok_or_else(|| {
        GitOpError::new(GitOpErrorCode::Git, crate::tr!("Ramo sorgente illeggibile", "Unreadable source branch"))
    })?;
    let old_target = rev_parse(&root, &format!("refs/heads/{target}")).ok_or_else(|| {
        GitOpError::new(GitOpErrorCode::Git, crate::tr!("Ramo di destinazione illeggibile", "Unreadable target branch"))
    })?;

    // Il target che contiene gia' la sorgente non ha nulla da integrare.
    if old_target == source_tip || is_ancestor(&root, &source_tip, &old_target)? {
        return Ok(MergeResult {
            result: MergeOutcome::UpToDate,
            sha: Some(old_target),
            conflicts: Vec::new(),
        });
    }

    let checkout = worktrees(&root)?
        .into_iter()
        .find(|entry| entry.branch.as_deref() == Some(target.as_str()));
    if let Some(entry) = checkout.as_ref() {
        // Solo i file tracciati: `read-tree -m -u` rifiuta da solo di
        // sovrascrivere un non tracciato, e un file di troppo nel checkout non
        // deve bloccare il merge.
        let dirty = porcelain_status(&entry.path, false)?;
        if !dirty.is_empty() {
            return Err(dirty_error(&dirty));
        }
    }

    if mode == MergeMode::Ff {
        if !is_ancestor(&root, &old_target, &source_tip)? {
            return Err(GitOpError::new(
                GitOpErrorCode::Diverged,
                crate::tr!(
                    "Il ramo non puo' avanzare in fast-forward",
                    "The branch cannot fast-forward"
                ),
            ));
        }
        if let Some(entry) = checkout.as_ref() {
            ensure_no_ignored_overwrite(&entry.path, &old_target, &source_tip)?;
        }
        ensure_no_operation_on_target(&root, &target)?;
        move_target(&root, &target, &source_tip, &old_target)?;
        if let Some(entry) = checkout.as_ref() {
            if let Err(error) = sync_checkout(&entry.path, &target, &old_target, &source_tip) {
                let _ = run_git(
                    &root,
                    &["update-ref", &format!("refs/heads/{target}"), &old_target, &source_tip],
                );
                return Err(error);
            }
            crate::git_state::invalidate(&entry.path);
        }
        write_receipt(&root, source, &source_tip, &source_tip, "fast_forward", &target)?;
        crate::git_state::invalidate(&root);
        return Ok(MergeResult {
            result: MergeOutcome::FastForward,
            sha: Some(source_tip),
            conflicts: Vec::new(),
        });
    }

    let output = run_git(
        &root,
        &[
            "merge-tree",
            "--write-tree",
            "--name-only",
            "-z",
            &format!("refs/heads/{target}"),
            &format!("refs/heads/{source}"),
        ],
    )?;
    if !output.status.success() {
        let detail = output_detail(&output);
        if output.status.code() == Some(1) {
            let conflicts = merge_tree_conflicts(&output.stdout);
            return Ok(MergeResult {
                result: MergeOutcome::Conflict,
                sha: None,
                conflicts,
            });
        }
        if detail.contains("unknown option") || detail.contains("usage: git merge-tree") {
            return Err(GitOpError::with_detail(
                GitOpErrorCode::Unsupported,
                crate::tr!(
                    "Serve Git 2.38 o successivo per il merge senza checkout",
                    "Git 2.38 or later is required to merge without checkout"
                ),
                detail,
            ));
        }
        return Err(GitOpError::output(
            crate::tr!("Il merge non e' stato calcolato", "The merge could not be computed"),
            &output,
        ));
    }
    let Some(tree) = merge_tree_tree(&output.stdout) else {
        return Err(GitOpError::output(
            crate::tr!("Git non ha restituito l'albero del merge", "Git did not return the merge tree"),
            &output,
        ));
    };

    let default_message = if mode == MergeMode::Squash {
        format!("Squash merge '{source}' into {target}")
    } else {
        format!("Merge branch '{source}' into {target}")
    };
    let message = message
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or(default_message);
    let message_file = TempMessageFile::write(&message)?;
    let path_arg = message_file.path().to_string_lossy().to_string();
    // La firma segue la configurazione dell'utente (`commit.gpgSign`):
    // `commit-tree` non la applica da solo e un merge non firmato su un ramo
    // protetto verrebbe rifiutato al push.
    let signing = signing_enabled(&root);
    let mut args: Vec<String> = vec!["commit-tree".to_string()];
    if signing {
        args.push("-S".to_string());
    }
    args.push(tree);
    args.push("-F".to_string());
    args.push(path_arg);
    let parents: Vec<&str> = if mode == MergeMode::Squash {
        vec![&old_target]
    } else {
        vec![&old_target, &source_tip]
    };
    for parent in parents {
        args.push("-p".to_string());
        args.push(parent.to_string());
    }
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let commit_output = run_git(&root, &arg_refs)?;
    if !commit_output.status.success() {
        let detail = output_detail(&commit_output);
        let lower = detail.to_ascii_lowercase();
        if signing && (lower.contains("gpg") || lower.contains("sign")) {
            return Err(GitOpError::with_detail(
                GitOpErrorCode::HookFailed,
                crate::tr!(
                    "La firma del commit di merge non e' riuscita",
                    "Signing the merge commit failed"
                ),
                detail,
            ));
        }
        return Err(GitOpError::with_detail(
            GitOpErrorCode::Git,
            crate::tr!("Il commit di merge non e' stato creato", "The merge commit was not created"),
            detail,
        ));
    }
    let new_commit = stdout_text(&commit_output).trim().to_string();
    if new_commit.is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!("Il commit di merge non e' valido", "The merge commit is not valid"),
        ));
    }
    if let Some(entry) = checkout.as_ref() {
        ensure_no_ignored_overwrite(&entry.path, &old_target, &new_commit)?;
    }
    ensure_no_operation_on_target(&root, &target)?;
    move_target(&root, &target, &new_commit, &old_target)?;
    if let Some(entry) = checkout.as_ref() {
        if let Err(error) = sync_checkout(&entry.path, &target, &old_target, &new_commit) {
            // Il ref era gia' avanzato: si riporta indietro per non lasciare la
            // destinazione su un commit che il suo checkout non ha.
            let _ = run_git(
                &root,
                &["update-ref", &format!("refs/heads/{target}"), &old_target, &new_commit],
            );
            return Err(error);
        }
        crate::git_state::invalidate(&entry.path);
    }
    let strategy = if mode == MergeMode::Squash { "squash" } else { "merge" };
    write_receipt(&root, source, &new_commit, &source_tip, strategy, &target)?;
    crate::git_state::invalidate(&root);
    Ok(MergeResult {
        result: MergeOutcome::Merged,
        sha: Some(new_commit),
        conflicts: Vec::new(),
    })
}

/// Ricevuta di integrazione, la stessa che scrive `lane_integrate`: e' cio'
/// che rende eliminabile un ramo squash-ato (non e' un antenato della base).
fn write_receipt(
    root: &Path,
    branch: &str,
    commit: &str,
    source_tip: &str,
    strategy: &str,
    target: &str,
) -> Result<(), GitOpError> {
    for (key, value) in [
        ("ompStudioIntegratedCommit", commit),
        ("ompStudioIntegratedSource", source_tip),
        ("ompStudioIntegratedStrategy", strategy),
        ("ompStudioIntegratedTarget", target),
    ] {
        let full = format!("branch.{branch}.{key}");
        let output = run_git(
            root,
            &["config", "--local", "--replace-all", &full, value],
        )?;
        if !output.status.success() {
            return Err(GitOpError::output(
                crate::tr!(
                    "La ricevuta di integrazione non e' stata scritta",
                    "The integration receipt was not written"
                ),
                &output,
            ));
        }
    }
    Ok(())
}

fn signing_enabled(root: &Path) -> bool {
    run_git(root, &["config", "--bool", "--get", "commit.gpgsign"])
        .ok()
        .filter(|output| output.status.success())
        .map(|output| stdout_text(&output).trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

fn move_target(root: &Path, target: &str, new: &str, old: &str) -> Result<(), GitOpError> {
    let reference = format!("refs/heads/{target}");
    let output = run_git(root, &["update-ref", &reference, new, old])?;
    if !output.status.success() {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::Diverged,
            crate::tr!(
                "Il ramo di destinazione e' cambiato durante il merge",
                "The target branch moved during the merge"
            ),
            output_detail(&output),
        ));
    }
    Ok(())
}

/// Allinea il checkout che ha il target in HEAD: ref gia' mossa, quindi basta
/// portare indice e working tree al nuovo albero senza toccare HEAD.
fn sync_checkout(
    path: &Path,
    target: &str,
    old: &str,
    new: &str,
) -> Result<(), GitOpError> {
    if current_branch(path).as_deref() != Some(target) {
        return Err(GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!(
                "Il checkout non e' piu' sul ramo di destinazione",
                "The checkout is no longer on the target branch"
            ),
        ));
    }
    let output = run_git(path, &["read-tree", "-m", "-u", old, new])?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Il checkout del ramo di destinazione non e' stato aggiornato",
                "The target branch checkout was not updated"
            ),
            &output,
        ));
    }
    if rev_parse(path, "HEAD").as_deref() != Some(new) {
        return Err(GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!(
                "Il checkout della destinazione non coincide con il commit atteso",
                "The target checkout does not match the expected commit"
            ),
        ));
    }
    Ok(())
}

fn merge_tree_tree(bytes: &[u8]) -> Option<String> {
    let first = bytes.split(|byte| *byte == 0).next()?;
    let text = String::from_utf8_lossy(first).trim().to_string();
    let hex = text.chars().all(|c| c.is_ascii_hexdigit());
    (hex && (text.len() == 40 || text.len() == 64)).then_some(text)
}

/// Con `--name-only -z` i nomi in conflitto seguono l'albero e sono terminati
/// da un token vuoto.
fn merge_tree_conflicts(bytes: &[u8]) -> Vec<String> {
    let mut tokens = bytes.split(|byte| *byte == 0).skip(1);
    let mut conflicts = Vec::new();
    for token in tokens.by_ref() {
        let text = String::from_utf8_lossy(token).to_string();
        if text.is_empty() {
            break;
        }
        conflicts.push(text);
    }
    conflicts
}

pub(crate) fn merge_in_place(
    workspace_path: &str,
    other: &str,
    mode: MergeMode,
) -> Result<MergeResult, GitOpError> {
    let workspace = Path::new(workspace_path);
    let root = repo_root(workspace)?;
    let other = other.trim();
    let current = current_branch(workspace).ok_or_else(|| {
        GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!("HEAD e' staccato", "HEAD is detached"),
        )
    })?;
    if other == current {
        return Err(GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!("Non si puo' fondere un ramo con se stesso", "A branch cannot be merged with itself"),
        ));
    }
    let other_sha = rev_parse(workspace, &format!("{other}^{{commit}}")).ok_or_else(|| {
        GitOpError::with_detail(
            GitOpErrorCode::NotFound,
            crate::tr!("Il ramo da fondere non esiste", "The branch to merge does not exist"),
            other.to_string(),
        )
    })?;
    if let Some(operation) = super::operation_in(workspace) {
        return Err(operation_error(operation));
    }
    let head = rev_parse(workspace, "HEAD").ok_or_else(unborn_error)?;
    if head == other_sha || is_ancestor(workspace, &other_sha, &head)? {
        return Ok(MergeResult {
            result: MergeOutcome::UpToDate,
            sha: Some(head),
            conflicts: Vec::new(),
        });
    }

    let (result, conflicts) = match mode {
        MergeMode::Ff => {
            let output = run_git(workspace, &["merge", "--ff-only", other])?;
            if !output.status.success() {
                let detail = output_detail(&output);
                if detail.to_ascii_lowercase().contains("fast-forward") {
                    return Err(GitOpError::new(
                        GitOpErrorCode::Diverged,
                        crate::tr!(
                            "Il ramo non puo' avanzare in fast-forward",
                            "The branch cannot fast-forward"
                        ),
                    ));
                }
                return Err(GitOpError::output(
                    crate::tr!("Il fast-forward non e' riuscito", "The fast-forward failed"),
                    &output,
                ));
            }
            (MergeOutcome::FastForward, Vec::new())
        }
        MergeMode::Merge => {
            let output = run_git_with_timeout(
                workspace,
                &["merge", "--no-edit", other],
                crate::git_env::LOCAL_HOOK_TIMEOUT,
            )?;
            if output.status.success() {
                (MergeOutcome::Merged, Vec::new())
            } else {
                let conflicts = conflict_paths(workspace)?;
                if conflicts.is_empty() {
                    return Err(GitOpError::output(
                        crate::tr!("Il merge non e' riuscito", "The merge failed"),
                        &output,
                    ));
                }
                (MergeOutcome::Conflict, conflicts)
            }
        }
        MergeMode::Squash => {
            let output = run_git_with_timeout(
                workspace,
                &["merge", "--squash", other],
                crate::git_env::LOCAL_HOOK_TIMEOUT,
            )?;
            if !output.status.success() {
                let conflicts = conflict_paths(workspace)?;
                if conflicts.is_empty() {
                    return Err(GitOpError::output(
                        crate::tr!("Lo squash non e' riuscito", "The squash failed"),
                        &output,
                    ));
                }
                crate::git_state::invalidate(&root);
                return Ok(MergeResult {
                    result: MergeOutcome::Conflict,
                    sha: None,
                    conflicts,
                });
            }
            // Squash senza modifiche (es. un commit vuoto): non c'e' nulla da
            // committare, e senza questo controllo il fallimento verrebbe
            // scambiato per un hook e SQUASH_MSG resterebbe, mostrando un
            // merge in corso che non esiste.
            if !has_staged_changes(&root)? {
                if let Ok(dir) = git_dir(workspace) {
                    let _ = std::fs::remove_file(dir.join("SQUASH_MSG"));
                }
                crate::git_state::invalidate(&root);
                return Ok(MergeResult {
                    result: MergeOutcome::UpToDate,
                    sha: rev_parse(workspace, "HEAD"),
                    conflicts: Vec::new(),
                });
            }
            let message_file = TempMessageFile::write(&format!("Squash merge '{other}'"))?;
            let path_arg = message_file.path().to_string_lossy().to_string();
            let commit_output =
                run_git_with_timeout(workspace, &["commit", "-F", &path_arg], crate::git_env::LOCAL_HOOK_TIMEOUT)?;
            if !commit_output.status.success() {
                return Err(map_commit_failure(&root, &commit_output));
            }
            (MergeOutcome::Merged, Vec::new())
        }
    };

    crate::git_state::invalidate(&root);
    let sha = rev_parse(workspace, "HEAD");
    Ok(MergeResult {
        result,
        sha,
        conflicts,
    })
}
