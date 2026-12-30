//! Chiusura e ripristino dei rami (RAM-036, RAM-037, RAM-038).
//!
//! Chiudere un ramo toglie cartella e ramo senza domande, quindi niente di cio'
//! che si toglie puo' andare perso: la cima resta raggiungibile da
//! `refs/studio/closed/<id>` (il gc di Git non la tocca), i file che Git non
//! conosce si spostano nell'archivio e la configurazione del ramo si conserva,
//! ricevuta di integrazione compresa. Tutto vive nella cartella Git comune del
//! repository: stesso disco, quindi spostare e' istantaneo anche con file
//! grandi. Dopo 30 giorni l'archivio si svuota da solo.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::lane_integrate::{
    clear_receipt, delete_branch, resolve_commit, revert_on_target, undo_land_sync,
    WorktreeUndoLandArgs,
};
use super::{
    allowlist_paths, branch_exists, branch_registrations, config_set,
    discover_repository, ensure_clean_for_removal, git_args, git_path_arg, is_studio_worktree_name,
    lane_worktree_path, output_detail, path_string, porcelain_worktrees,
    remove_orphan_worktree_registration, remove_registered, require_git,
    require_git_with_timeout, resolve_managed_worktree, run_git, same_path,
    stop_or_refuse_processes, unexpected_ignored_files, validate_lane_id, worktree_info,
    worktree_mutation_lock, worktree_orphan_removable, RepositoryContext, WorktreeError,
    WorktreeErrorCode, WorktreeInfo,
};

const RETENTION: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const REF_PREFIX: &str = "refs/studio/closed/";
const RECORD_FILE: &str = "record.json";
const FILES_DIR: &str = "files";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CloseReason {
    /// Unito nel ramo di destinazione.
    Integrated,
    /// Eliminato dall'utente senza unirlo.
    Deleted,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCopy {
    pub remote: String,
    pub branch: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedBranch {
    pub id: String,
    pub branch: String,
    pub lane_id: Option<String>,
    pub title: String,
    pub tip: String,
    pub target_branch: Option<String>,
    pub reason: CloseReason,
    /// Commit creato sul ramo di destinazione e cima precedente: servono ad annullare.
    pub commit: Option<String>,
    pub previous_target: Option<String>,
    /// Millisecondi Unix.
    pub closed_at: u64,
    /// File che Git non conosceva, spostati nell'archivio.
    pub files: Vec<String>,
    /// Copia remota eliminata insieme al ramo: annullando si ripubblica.
    #[serde(default)]
    pub remote: Option<RemoteCopy>,
    /// Il ramo aveva una sua cartella: ripristinandolo la si ricrea.
    had_worktree: bool,
    config: Vec<(String, String)>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CloseBranchArgs {
    pub project_path: String,
    pub branch: String,
    /// Cima che il chiamante ha verificato: commit arrivati dopo fermano tutto.
    pub expected_tip: String,
    pub title: String,
    pub reason: CloseReason,
    #[serde(default)]
    pub commit: Option<String>,
    #[serde(default)]
    pub previous_target: Option<String>,
    #[serde(default)]
    pub stop_processes: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClosedBranchArgs {
    pub project_path: String,
    pub id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UndoClosedArgs {
    pub project_path: String,
    pub id: String,
    /// Il ramo di destinazione e' andato avanti: toglie solo quelle modifiche.
    #[serde(default)]
    pub revert: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommitContainedArgs {
    pub project_path: String,
    pub commit: String,
    pub container: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClosedRemoteArgs {
    pub project_path: String,
    pub id: String,
    pub remote: String,
    pub branch: String,
    /// Cima remota che l'utente ha visto; assente = pretende quella unita.
    #[serde(default)]
    pub tip: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredBranch {
    pub branch: String,
    pub tip: String,
    pub worktree: Option<WorktreeInfo>,
    /// Copia remota da ripubblicare, se era stata eliminata con la chiusura.
    pub remote: Option<RemoteCopy>,
}

fn git_common_dir(root: &Path) -> Result<PathBuf, WorktreeError> {
    let output = require_git(
        root,
        &git_args(&["rev-parse", "--git-common-dir"]),
        WorktreeErrorCode::GitCommandFailed,
        crate::tr!("Impossibile trovare la cartella Git del progetto", "Cannot find the project Git folder"),
    )?;
    let path = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    Ok(if path.is_absolute() { path } else { root.join(path) })
}

fn archive_root(context: &RepositoryContext) -> Result<PathBuf, WorktreeError> {
    Ok(git_common_dir(&context.repository_root)?.join("omp-studio").join("closed"))
}

/// L'id entra in un percorso e in un ref: solo i caratteri che produciamo noi.
fn validate_id(id: &str) -> Result<&str, WorktreeError> {
    let valid = !id.is_empty()
        && id.len() <= 120
        && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    if valid {
        Ok(id)
    } else {
        Err(not_found())
    }
}

fn not_found() -> WorktreeError {
    WorktreeError::new(
        WorktreeErrorCode::InvalidPath,
        crate::tr!("Questo ramo chiuso non e' piu' disponibile", "This closed branch is no longer available"),
    )
}

fn io_error(message: &str, error: std::io::Error) -> WorktreeError {
    WorktreeError::with_detail(WorktreeErrorCode::WorktreeInUse, message, error.to_string())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

fn write_record(dir: &Path, record: &ClosedBranch) -> Result<(), WorktreeError> {
    let bytes = serde_json::to_vec_pretty(record).map_err(|error| {
        WorktreeError::with_detail(
            WorktreeErrorCode::Internal,
            crate::tr!("Impossibile conservare i dati del ramo", "Cannot keep the branch data"),
            error.to_string(),
        )
    })?;
    // Scrittura e rename: un arresto a meta' non lascia un record illeggibile.
    let temporary = dir.join("record.tmp");
    fs::write(&temporary, bytes)
        .and_then(|()| fs::rename(&temporary, dir.join(RECORD_FILE)))
        .map_err(|error| {
            io_error(crate::tr!("Impossibile conservare i dati del ramo", "Cannot keep the branch data"), error)
        })
}

fn read_record(dir: &Path) -> Option<ClosedBranch> {
    serde_json::from_slice(&fs::read(dir.join(RECORD_FILE)).ok()?).ok()
}

fn delete_ref(root: &Path, id: &str) {
    let _ = run_git(root, &git_args(&["update-ref", "-d", &format!("{REF_PREFIX}{id}")]));
}

/// Tutte le chiavi `branch.<nome>.*`, nell'ordine e con le ripetizioni del file.
fn branch_config(context: &RepositoryContext, branch: &str) -> Result<Vec<(String, String)>, WorktreeError> {
    let output = run_git(
        &context.repository_root,
        &git_args(&["config", "--local", "-z", "--get-regexp", r"^branch\."]),
    )?;
    let prefix = format!("branch.{branch}.");
    Ok(output
        .stdout
        .split(|byte| *byte == 0)
        .filter_map(|raw| {
            let text = String::from_utf8_lossy(raw);
            let (key, value) = text.split_once('\n')?;
            let suffix = key.strip_prefix(&prefix)?;
            // `branch.a.b.merge` appartiene al ramo `a.b`, non ad `a`.
            (!suffix.contains('.')).then(|| (suffix.to_string(), value.to_string()))
        })
        .collect())
}

fn safe_relative(path: &str) -> Option<PathBuf> {
    let relative = PathBuf::from(path.trim_end_matches('/'));
    let safe = !relative.as_os_str().is_empty()
        && relative.components().all(|part| matches!(part, Component::Normal(_)));
    safe.then_some(relative)
}

/// Sposta `files` da una radice all'altra. Un errore a meta' riporta indietro
/// cio' che era gia' stato spostato: mai file divisi fra due cartelle.
fn move_files(from: &Path, to: &Path, files: &[String]) -> Result<(), WorktreeError> {
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    for file in files {
        let Some(relative) = safe_relative(file) else { continue };
        let source = from.join(&relative);
        let target = to.join(&relative);
        if fs::symlink_metadata(&source).is_err() || fs::symlink_metadata(&target).is_ok() {
            continue;
        }
        let result = target
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|()| fs::rename(&source, &target));
        if let Err(error) = result {
            for (source, target) in moved.iter().rev() {
                let _ = fs::rename(target, source);
            }
            return Err(WorktreeError::with_detail(
                WorktreeErrorCode::WorktreeInUse,
                crate::tr!(
                    format!("Il file '{file}' e' in uso: chiudi il programma che lo tiene aperto e riprova"),
                    format!("The file '{file}' is in use: close the program holding it and retry")
                ),
                error.to_string(),
            ));
        }
        moved.push((source, target));
    }
    Ok(())
}

pub(crate) fn close_branch_sync(args: CloseBranchArgs) -> Result<ClosedBranch, WorktreeError> {
    let _lock = worktree_mutation_lock();
    let context = discover_repository(&args.project_path)?;
    let root = &context.repository_root;
    let branch = args.branch.trim();
    if !branch_exists(&context, branch)? {
        return Err(not_found());
    }
    let tip = resolve_commit(root, &format!("refs/heads/{branch}"))?;
    if tip != args.expected_tip.trim().to_ascii_lowercase() {
        return Err(WorktreeError::new(
            WorktreeErrorCode::LaneDivergedAfterIntegrate,
            crate::tr!("Il ramo ha ricevuto altro lavoro nel frattempo e resta aperto", "The branch received more work in the meantime and stays open"),
        ));
    }

    let worktree = porcelain_worktrees(&context)?
        .into_iter()
        .find(|entry| entry.branch.as_deref() == Some(branch));
    let mut orphan_registration: Option<PathBuf> = None;
    let managed = match &worktree {
        Some(entry) if same_path(&entry.path, root) => {
            return Err(WorktreeError::new(
                WorktreeErrorCode::WorktreeInUse,
                crate::tr!("Il ramo e' aperto nella copia principale", "The branch is open in the main copy"),
            ));
        }
        Some(entry) if entry.locked_reason.is_some() => {
            return Err(WorktreeError::with_detail(
                WorktreeErrorCode::WorktreeLocked,
                crate::tr!("La cartella del ramo e' bloccata da Git", "The branch folder is locked by Git"),
                entry.locked_reason.clone().unwrap_or_default(),
            ));
        }
        Some(entry) if entry.prunable_reason.is_some() => {
            // Orfano vero: la cartella non esiste piu', quindi l'unica cosa da
            // togliere e' la registrazione Git, piu' avanti e solo dopo gli
            // altri controlli. Se la cartella esiste ancora (manca solo `.git`)
            // non si tocca nulla e Git rifiutera' l'eliminazione del ramo.
            if worktree_orphan_removable(
                entry.prunable_reason.as_deref(),
                entry.locked_reason.as_deref(),
                &entry.path,
            ) {
                orphan_registration = Some(entry.path.clone());
            }
            None
        }
        Some(entry) => {
            let (path, entry) = resolve_managed_worktree(&context, &path_string(&entry.path)?)?;
            // Una cartella creata a mano fuori da Studio non e' nostra da togliere.
            if !is_studio_worktree_name(&context, &path) {
                return Err(WorktreeError::new(
                    WorktreeErrorCode::UnmanagedWorktree,
                    crate::tr!("La cartella di questo ramo non l'ha creata Studio e resta al suo posto", "Studio did not create this branch folder, so it stays in place"),
                ));
            }
            Some((path, entry))
        }
        None => None,
    };

    let registration = branch_registrations(&context)?.remove(branch).unwrap_or_default();
    let allowlisted = allowlist_paths(&context, branch)?;
    let mut files = Vec::new();
    if let Some((path, _)) = &managed {
        // Prima il controllo delle modifiche: fermare i processi per poi
        // rifiutare interromperebbe il lavoro per nulla.
        ensure_clean_for_removal(path, &allowlisted)?;
        if stop_or_refuse_processes(path, args.stop_processes)? {
            ensure_clean_for_removal(path, &allowlisted)?;
        }
        files = unexpected_ignored_files(path, &allowlisted)?;
    }

    let closed_at = now_ms();
    let label: String = registration
        .lane_id
        .as_deref()
        .unwrap_or("ramo")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(60)
        .collect();
    let record = ClosedBranch {
        id: format!("{label}-{closed_at}"),
        branch: branch.to_string(),
        lane_id: registration.lane_id,
        title: args.title.trim().to_string(),
        tip: tip.clone(),
        target_branch: registration.target_branch,
        reason: args.reason,
        commit: args.commit,
        previous_target: args.previous_target,
        closed_at,
        files,
        remote: None,
        had_worktree: managed.is_some(),
        config: branch_config(&context, branch)?,
    };
    let dir = archive_root(&context)?.join(&record.id);
    let stored = dir.join(FILES_DIR);
    fs::create_dir_all(&stored).map_err(|error| {
        io_error(crate::tr!("Impossibile creare l'archivio dei rami chiusi", "Cannot create the closed branches archive"), error)
    })?;
    let discard = || {
        delete_ref(root, &record.id);
        let _ = fs::remove_dir_all(&dir);
    };
    let archived = write_record(&dir, &record).and_then(|()| {
        require_git(
            root,
            &git_args(&["update-ref", &format!("{REF_PREFIX}{}", record.id), &tip, ""]),
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile conservare il ramo chiuso", "Cannot keep the closed branch"),
        )
        .map(|_| ())
    });
    if let Err(error) = archived {
        discard();
        return Err(error);
    }

    let mut removed_managed_folder = false;
    if let Some((path, entry)) = managed {
        if let Err(error) = move_files(&path, &stored, &record.files) {
            discard();
            return Err(error);
        }
        if let Err(error) = remove_registered(&context, path.clone(), entry, false, &allowlisted, true) {
            // Se i file non tornano al loro posto l'archivio resta: e' l'unica copia.
            if move_files(&stored, &path, &record.files).is_ok() {
                discard();
            }
            return Err(error);
        }
        removed_managed_folder = true;
    }
    if let Some(path) = &orphan_registration {
        if let Err(error) = remove_orphan_worktree_registration(root, path) {
            discard();
            return Err(error);
        }
    }
    if let Err(error) = delete_branch(&context, branch, true) {
        // L'archivio si annulla solo se non e' l'unica copia di file locali:
        // quando la cartella di Studio e' gia' stata rimossa con file spostati
        // qui, quei file devono restare.
        if !(removed_managed_folder && !record.files.is_empty()) {
            discard();
        }
        return Err(error);
    }
    crate::git_state::invalidate(root);
    Ok(record)
}

/// Rami chiusi ancora ripristinabili, dal piu' recente. Leggerli e' anche il
/// momento in cui si buttano quelli scaduti.
pub(crate) fn closed_branches_sync(project_path: &str) -> Result<Vec<ClosedBranch>, WorktreeError> {
    let context = discover_repository(project_path)?;
    let Ok(entries) = fs::read_dir(archive_root(&context)?) else {
        return Ok(Vec::new());
    };
    let oldest = now_ms().saturating_sub(RETENTION.as_millis() as u64);
    let mut records = Vec::new();
    for entry in entries.flatten() {
        let Some(record) = read_record(&entry.path()) else { continue };
        if record.closed_at < oldest {
            delete_ref(&context.repository_root, &record.id);
            let _ = fs::remove_dir_all(entry.path());
            continue;
        }
        records.push(record);
    }
    records.sort_by_key(|record| std::cmp::Reverse(record.closed_at));
    Ok(records)
}

fn load(context: &RepositoryContext, id: &str) -> Result<(PathBuf, ClosedBranch), WorktreeError> {
    let dir = archive_root(context)?.join(validate_id(id)?);
    let record = read_record(&dir).ok_or_else(not_found)?;
    Ok((dir, record))
}

pub(crate) fn restore_closed_sync(args: ClosedBranchArgs) -> Result<RestoredBranch, WorktreeError> {
    let _lock = worktree_mutation_lock();
    let context = discover_repository(&args.project_path)?;
    let root = &context.repository_root;
    let (dir, record) = load(&context, &args.id)?;

    let mut branch = record.branch.clone();
    let mut index = 2;
    while branch_exists(&context, &branch)? {
        branch = format!("{}-{index}", record.branch);
        index += 1;
    }
    require_git(
        root,
        &git_args(&["update-ref", &format!("refs/heads/{branch}"), &record.tip, ""]),
        WorktreeErrorCode::BranchCollision,
        crate::tr!("Impossibile ricreare il ramo", "Cannot recreate the branch"),
    )?;
    let undo_branch = || {
        let _ = delete_branch(&context, &branch, true);
    };
    for (key, value) in &record.config {
        let added = require_git(
            root,
            &git_args(&["config", "--local", "--add", &format!("branch.{branch}.{key}"), value]),
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Impossibile ripristinare i dati del ramo", "Cannot restore the branch data"),
        );
        if let Err(error) = added {
            undo_branch();
            return Err(error);
        }
    }

    let mut worktree = None;
    if record.had_worktree {
        let lane_id = validate_lane_id(record.lane_id.as_deref().unwrap_or("ramo"))?.to_string();
        let created = lane_worktree_path(&context, &lane_id)
            .or_else(|_| lane_worktree_path(&context, &format!("{lane_id}-{}", now_ms() % 1_000_000)))
            .and_then(|path| {
                require_git_with_timeout(
                    root,
                    &[
                        "worktree".into(),
                        "add".into(),
                        git_path_arg(&path),
                        branch.clone().into(),
                    ],
                    WorktreeErrorCode::GitCommandFailed,
                    crate::tr!("Impossibile ricreare la cartella del ramo", "Cannot recreate the branch folder"),
                )?;
                Ok(path.canonicalize().unwrap_or(path))
            });
        let path = match created {
            Ok(path) => path,
            Err(error) => {
                undo_branch();
                return Err(error);
            }
        };
        config_set(&context, &branch, "ompStudioWorktree", &path_string(&path)?)?;
        // Un file tenuto aperto non annulla il ripristino: resta nell'archivio,
        // che in quel caso non si cancella.
        let files_back = move_files(&dir.join(FILES_DIR), &path, &record.files).is_ok();
        let registrations = branch_registrations(&context)?;
        worktree = porcelain_worktrees(&context)?
            .into_iter()
            .find(|entry| entry.branch.as_deref() == Some(branch.as_str()))
            .map(|entry| worktree_info(&context, &registrations, entry))
            .transpose()?;
        if !files_back {
            crate::git_state::invalidate(root);
            return Ok(RestoredBranch { branch, tip: record.tip, worktree, remote: record.remote });
        }
    }
    delete_ref(root, &record.id);
    let _ = fs::remove_dir_all(&dir);
    crate::git_state::invalidate(root);
    Ok(RestoredBranch { branch, tip: record.tip, worktree, remote: record.remote })
}

/// Annulla unione e chiusura insieme. Se il ramo di destinazione e' andato
/// avanti risponde `target_moved` senza toccare niente; con `revert` aggiunge
/// un commit che toglie solo quelle modifiche.
pub(crate) fn undo_closed_sync(args: UndoClosedArgs) -> Result<RestoredBranch, WorktreeError> {
    let context = discover_repository(&args.project_path)?;
    let root = &context.repository_root;
    let (_, record) = load(&context, &args.id)?;
    let (Some(commit), Some(previous), Some(target)) =
        (&record.commit, &record.previous_target, &record.target_branch)
    else {
        return Err(not_found());
    };
    let moved = resolve_commit(root, &format!("refs/heads/{target}"))? != *commit;
    if moved && !args.revert {
        return Err(WorktreeError::new(
            WorktreeErrorCode::TargetMoved,
            crate::tr!(
                format!("{target} e' andato avanti dopo l'unione"),
                format!("{target} moved on after the merge")
            ),
        ));
    }
    if moved {
        // Prima il commit inverso: se non si puo' fare, il ramo resta chiuso.
        revert_on_target(&context, target, commit, previous, &record.title)?;
    }
    let restored = restore_closed_sync(ClosedBranchArgs {
        project_path: args.project_path.clone(),
        id: args.id,
    })?;
    if moved {
        // Il commit unito e' ancora sul ramo: senza togliere la ricevuta la
        // prossima unione direbbe «gia' unito».
        clear_receipt(&context, &restored.branch);
    } else {
        let undone = undo_land_sync(WorktreeUndoLandArgs {
            project_path: args.project_path,
            lane_id: record.lane_id.unwrap_or_default(),
            target_branch: target.clone(),
            commit: commit.clone(),
            previous_target: previous.clone(),
        })?;
        // Il ramo vero e' appena tornato: la copia di sicurezza e' superflua.
        let _ = delete_branch(&context, &undone.restored_branch, true);
    }
    crate::git_state::invalidate(root);
    Ok(restored)
}

/// `commit` e' gia' compreso in `container`? `false` anche se qui non esiste:
/// chi chiede sta per eliminare qualcosa e il dubbio vale come lavoro in piu'.
pub(crate) fn commit_contained_sync(args: CommitContainedArgs) -> Result<bool, WorktreeError> {
    let context = discover_repository(&args.project_path)?;
    let valid = |sha: &str| sha.len() >= 40 && sha.bytes().all(|byte| byte.is_ascii_hexdigit());
    if !valid(&args.commit) || !valid(&args.container) {
        return Ok(false);
    }
    let output = run_git(
        &context.repository_root,
        &git_args(&["merge-base", "--is-ancestor", &args.commit, &args.container]),
    )?;
    Ok(output.status.success())
}

fn network_push(root: &Path, args: &[String]) -> Result<(), WorktreeError> {
    let mut command = std::process::Command::new("git");
    command.current_dir(root).arg("push").args(args);
    crate::git_env::sanitize(&mut command);
    let message = crate::tr!("GitHub non ha accettato la modifica", "GitHub did not accept the change");
    match crate::github::auth::capture_with_timeout(&mut command, crate::git_env::NETWORK_TIMEOUT) {
        Ok(Some(output)) if output.status.success() => Ok(()),
        Ok(Some(output)) => Err(WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            message,
            output_detail(&output),
        )),
        Ok(None) => Err(WorktreeError::new(
            WorktreeErrorCode::GitCommandFailed,
            crate::tr!("Il remote non ha risposto in tempo", "The remote did not respond in time"),
        )),
        Err(error) => Err(WorktreeError::with_detail(
            WorktreeErrorCode::GitCommandFailed,
            message,
            error.to_string(),
        )),
    }
}

/// Elimina la copia remota di un ramo appena chiuso. Il lease sulla cima unita
/// fa rifiutare a Git l'eliminazione se la' c'e' qualunque commit in piu'.
pub(crate) fn delete_closed_remote_sync(args: ClosedRemoteArgs) -> Result<(), WorktreeError> {
    let context = discover_repository(&args.project_path)?;
    let (dir, mut record) = load(&context, &args.id)?;
    network_push(
        &context.repository_root,
        &[
            format!(
                "--force-with-lease=refs/heads/{}:{}",
                args.branch,
                args.tip.as_deref().unwrap_or(&record.tip)
            ),
            "--delete".to_string(),
            args.remote.clone(),
            args.branch.clone(),
        ],
    )?;
    record.remote = Some(RemoteCopy { remote: args.remote, branch: args.branch });
    write_record(&dir, &record)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepublishArgs {
    pub project_path: String,
    pub remote: String,
    pub remote_branch: String,
    pub branch: String,
}

/// Ripubblica un ramo ripristinato. Il lease vuoto pretende che la' non esista:
/// un ramo ricreato da altri con lo stesso nome non si sovrascrive.
pub(crate) fn republish_sync(args: RepublishArgs) -> Result<(), WorktreeError> {
    let context = discover_repository(&args.project_path)?;
    network_push(
        &context.repository_root,
        &[
            format!("--force-with-lease=refs/heads/{}:", args.remote_branch),
            "--set-upstream".to_string(),
            args.remote,
            format!("refs/heads/{}:refs/heads/{}", args.branch, args.remote_branch),
        ],
    )
}
