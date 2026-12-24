//! Test su repository git veri in cartelle temporanee: le guardie e i formati
//! di output di git sono l'oggetto del modulo, simularli non proverebbe nulla.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicU64, Ordering};

use super::diff::DiffFileStatus;
use super::error::GitOpErrorCode;
use super::ops::{self, MergeMode, MergeOutcome};
use super::overview::{self, BaseSource};
use super::remote_ops::{self, PullOutcome, PullStrategy, PushOutcome};
use super::{GitOperation};

static COUNTER: AtomicU64 = AtomicU64::new(0);

/// Cartella temporanea isolata: ogni test ha il proprio repository e non
/// tocca la configurazione globale della macchina.
pub(crate) struct Fixture {
    pub container: PathBuf,
    pub root: PathBuf,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.container);
    }
}

fn fixture(tag: &str) -> Fixture {
    let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
    let container = std::env::temp_dir().join(format!(
        "omp-studio-git-branches-{}-{sequence}-{tag}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&container);
    std::fs::create_dir_all(&container).expect("cartella temporanea");
    let root = container.join("Repo Di Prova");
    Fixture { container, root }
}

fn git_command(cwd: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(cwd)
        .args([
            "-c",
            "user.name=OMP Studio Test",
            "-c",
            "user.email=studio-test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "tag.gpgsign=false",
            "-c",
            "init.defaultBranch=main",
            "-c",
            "gc.auto=0",
            "-c",
            "maintenance.auto=false",
        ])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE");
    command
}

pub(crate) fn git_in(cwd: &Path, args: &[&str]) -> Output {
    let output = git_command(cwd, args)
        .output()
        .expect("git deve essere disponibile nei test");
    assert!(
        output.status.success(),
        "git {:?} in {}: {}",
        args,
        cwd.display(),
        String::from_utf8_lossy(&output.stderr)
    );
    output
}

fn git_out(cwd: &Path, args: &[&str]) -> Output {
    git_command(cwd, args)
        .output()
        .expect("git deve essere disponibile nei test")
}

fn text(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn write_file(root: &Path, relative: &str, content: &str) {
    let path = root.join(relative);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("cartella del file");
    }
    std::fs::write(path, content).expect("scrittura file");
}

fn commit_all(root: &Path, message: &str) {
    git_in(root, &["add", "-A"]);
    git_in(root, &["commit", "-q", "-m", message]);
}

fn init_repo(root: &Path, initial_branch: &str) {
    std::fs::create_dir_all(root).expect("cartella repository");
    git_in(root, &["init", "-q", &format!("--initial-branch={initial_branch}")]);
    append_repo_config(root);
}

/// Config locale esplicita: i comandi di produzione non ricevono `-c`, quindi
/// identita', hooksPath e firma devono stare nel repository.
fn append_repo_config(root: &Path) {
    let config = root.join(".git").join("config");
    let mut current = std::fs::read_to_string(&config).unwrap_or_default();
    current.push_str(
        "\n[user]\n\tname = OMP Studio Test\n\temail = studio-test@example.invalid\n\
         [commit]\n\tgpgsign = false\n[tag]\n\tgpgsign = false\n\
         [core]\n\thooksPath = .git/hooks\n\tautocrlf = false\n\
         [gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n",
    );
    std::fs::write(config, current).expect("configurazione git del repository");
}

fn init_bare(path: &Path) {
    std::fs::create_dir_all(path).expect("cartella remote");
    git_in(path, &["init", "-q", "--bare", "--initial-branch=main"]);
}

fn head(root: &Path) -> String {
    text(&git_in(root, &["rev-parse", "HEAD"]))
}

fn branch_tip(root: &Path, branch: &str) -> String {
    text(&git_in(root, &["rev-parse", &format!("refs/heads/{branch}")]))
}

fn error_code<T: std::fmt::Debug>(result: Result<T, super::GitOpError>) -> GitOpErrorCode {
    match result {
        Ok(value) => panic!("atteso un errore, ottenuto {value:?}"),
        Err(error) => error.code,
    }
}

fn current(root: &Path) -> String {
    text(&git_in(root, &["symbolic-ref", "--quiet", "--short", "HEAD"]))
}

fn path_str(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

#[test]
fn checkout_esterno_sposta_head_ma_non_il_worktree_delegato() {
    let fixture = fixture("agent-switch");
    let root = &fixture.root;
    init_repo(root, "main");
    write_file(root, "app/file.txt", "base\n");
    commit_all(root, "base");
    let app = root.join("app");
    let child = fixture.container.join("delegato");
    git_in(root, &["worktree", "add", "-q", "-b", "delegato", &path_str(&child)]);
    git_in(&app, &["branch", "feature"]);
    for name in ["main", "feature"] {
        if name == "feature" {
            git_in(&app, &["switch", "feature"]);
        }
        let view = overview::overview(&path_str(&app)).unwrap();
        assert_eq!(view.primary_branch.as_deref(), Some(name));
        assert_eq!(crate::git_state::snapshot_blocking(&app, true).unwrap().branch, name);
        assert_eq!(current(&child), "delegato");
    }
}

#[test]
fn overview_espone_default_upstream_sparito_e_worktree() {
    let fixture = fixture("overview");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    git_in(root, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(root, "tracked.txt", "contenuto\n");
    commit_all(root, "commit iniziale");
    git_in(root, &["push", "-q", "-u", "origin", "main"]);
    git_in(root, &["remote", "set-head", "origin", "-a"]);

    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "feature.txt", "uno\n");
    commit_all(root, "lavoro su feature");
    git_in(root, &["branch", "--set-upstream-to=origin/main", "feature"]);

    git_in(root, &["checkout", "-q", "-b", "gone", "main"]);
    git_in(root, &["push", "-q", "-u", "origin", "gone"]);
    git_in(root, &["push", "-q", "origin", "--delete", "gone"]);
    git_in(root, &["checkout", "-q", "main"]);

    let worktree_path = fixture.container.join("worktree-feature");
    git_in(
        root,
        &["worktree", "add", "-q", "-b", "in-worktree", &path_str(&worktree_path)],
    );

    let view = overview::overview(&path_str(root)).expect("overview");
    assert_eq!(view.default_branch.as_deref(), Some("main"));
    assert_eq!(view.primary_branch.as_deref(), Some("main"));
    assert!(!view.primary_detached);
    assert!(!view.unborn);
    assert_eq!(view.user_email.as_deref(), Some("studio-test@example.invalid"));
    assert_eq!(view.remotes.len(), 1);
    assert!(view.remotes[0].fetch_url.contains("remote.git"));

    let main = view.branches.iter().find(|b| b.name == "main").unwrap();
    assert!(main.is_default);
    assert!(main.is_primary);
    assert_eq!(main.base_ref, None);
    assert_eq!(main.base_source, BaseSource::None);

    let feature = view.branches.iter().find(|b| b.name == "feature").unwrap();
    assert_eq!(feature.upstream.as_deref(), Some("origin/main"));
    assert!(!feature.upstream_gone);
    // Un commit locale non ancora spinto: avanti di uno rispetto all'upstream.
    assert_eq!(feature.ahead, Some(1));
    assert_eq!(feature.base_ref.as_deref(), Some("origin/main"));
    assert_eq!(feature.base_source, BaseSource::Upstream);
    assert_eq!(feature.worktree_path, None);

    let gone = view.branches.iter().find(|b| b.name == "gone").unwrap();
    assert!(gone.upstream_gone);
    assert_eq!(gone.ahead, None);

    let in_worktree = view.branches.iter().find(|b| b.name == "in-worktree").unwrap();
    assert!(!in_worktree.is_primary);
    // macOS canonicalizza /var in /private/var: conta la cartella, non il
    // prefisso.
    assert!(in_worktree
        .worktree_path
        .as_deref()
        .unwrap_or_default()
        .ends_with("worktree-feature"));

    assert!(view
        .remote_branches
        .iter()
        .any(|b| b.ref_name == "origin/main"));
    assert!(view
        .remote_branches
        .iter()
        .all(|b| !b.ref_name.ends_with("/HEAD")));
}

/// PERF-020: le letture passate a gix o al calcolo in processo danno gli
/// stessi campi dei comandi git che l'overview usava prima.
#[test]
fn overview_in_processo_coincide_con_la_cli() {
    let fixture = fixture("overview-cli");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    let root = &fixture.root;
    init_repo(root, "main");
    write_file(root, "app/file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["remote", "add", "origin", &path_str(&bare)]);
    git_in(root, &["push", "-q", "-u", "origin", "main"]);
    git_in(root, &["remote", "set-head", "origin", "-a"]);

    let app = root.join("app");
    let view = overview::overview(&path_str(&app)).expect("overview");
    let cli = |args: &[&str]| text(&git_in(&app, args));
    assert_eq!(view.repo_root, cli(&["rev-parse", "--show-toplevel"]));
    assert_eq!(
        view.project_subpath,
        cli(&["rev-parse", "--show-prefix"]).trim_end_matches('/')
    );
    assert_eq!(view.default_branch.as_deref(), Some("main"));
    assert_eq!(view.primary_branch.as_deref(), Some("main"));
    assert!(!view.unborn);
    assert_eq!(
        view.user_email.as_deref(),
        Some(cli(&["config", "user.email"]).as_str())
    );
}

#[test]
fn overview_rileva_repository_senza_commit() {
    let fixture = fixture("unborn");
    init_repo(&fixture.root, "main");
    let view = overview::overview(&path_str(&fixture.root)).expect("overview");
    assert!(view.unborn);
    assert!(view.branches.is_empty());
    assert_eq!(view.default_branch.as_deref(), Some("main"));
}

#[test]
fn overview_rispetta_la_precedenza_della_base() {
    let fixture = fixture("base");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "develop"]);
    write_file(root, "develop.txt", "d\n");
    commit_all(root, "develop");
    git_in(root, &["checkout", "-q", "-b", "feature", "develop"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);

    let view = overview::overview(&path_str(root)).expect("overview");
    let feature = view.branches.iter().find(|b| b.name == "feature").unwrap();
    // Senza remote il default e' convenzionale (main).
    assert_eq!(feature.base_ref.as_deref(), Some("main"));
    assert_eq!(feature.base_source, BaseSource::Conventional);

    ops::set_base(&path_str(root), "feature", Some("develop")).expect("override");
    let view = overview::overview(&path_str(root)).expect("overview");
    let feature = view.branches.iter().find(|b| b.name == "feature").unwrap();
    assert_eq!(feature.base_ref.as_deref(), Some("develop"));
    assert_eq!(feature.base_source, BaseSource::Override);

    ops::set_base(&path_str(root), "feature", None).expect("override rimosso");
    let view = overview::overview(&path_str(root)).expect("overview");
    let feature = view.branches.iter().find(|b| b.name == "feature").unwrap();
    assert_eq!(feature.base_ref.as_deref(), Some("main"));
    assert_eq!(feature.base_source, BaseSource::Conventional);

    // Un ramo non puo' essere la base di se stesso.
    ops::set_base(&path_str(root), "feature", None).ok();
    let default = view.branches.iter().find(|b| b.name == "main").unwrap();
    assert_eq!(default.base_ref, None);
    assert_eq!(default.base_source, BaseSource::None);
}

#[test]
fn overview_ripiega_sul_ramo_della_copia_principale() {
    let fixture = fixture("primary-base");
    init_repo(&fixture.root, "z");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "topic"]);
    write_file(root, "topic.txt", "t\n");
    commit_all(root, "topic");
    git_in(root, &["checkout", "-q", "z"]);

    let view = overview::overview(&path_str(root)).expect("overview");
    assert_eq!(view.default_branch, None);
    let topic = view.branches.iter().find(|b| b.name == "topic").unwrap();
    assert_eq!(topic.base_ref.as_deref(), Some("z"));
    assert_eq!(topic.base_source, BaseSource::Primary);
}

#[test]
fn overview_con_300_rami_resta_sotto_due_secondi() {
    let fixture = fixture("perf");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    let tip = head(root);
    let heads = root.join(".git").join("refs").join("heads");
    std::fs::create_dir_all(&heads).expect("refs");
    for index in 0..300 {
        std::fs::write(heads.join(format!("rifiuto-{index:03}")), format!("{tip}\n"))
            .expect("ref sciolta");
    }
    let started = std::time::Instant::now();
    let view = overview::overview(&path_str(root)).expect("overview");
    let elapsed = started.elapsed();
    assert_eq!(view.branches.len(), 301);
    // Sui runner CI condivisi lo stesso percorso e' gia' arrivato a 1,03 s
    // con carico di altri test: il tetto lascia margine al rumore ma resta
    // molto sotto ai diversi secondi di un processo git per ramo.
    assert!(
        elapsed.as_millis() < 2000,
        "overview troppo lenta: {elapsed:?}"
    );
}

// ---------------------------------------------------------------------------
// Checkout / creazione / rinomina / eliminazione / base
// ---------------------------------------------------------------------------

#[test]
fn checkout_rifiutato_su_albero_sporco_o_ramo_occupato() {
    let fixture = fixture("switch");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "tracked.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["branch", "other"]);
    let worktree = fixture.container.join("altrove");
    git_in(root, &["worktree", "add", "-q", "-b", "occupato", &path_str(&worktree)]);

    write_file(root, "tracked.txt", "sporco\n");
    assert_eq!(
        error_code(ops::switch_branch(&path_str(root), "other")),
        GitOpErrorCode::Dirty
    );
    git_in(root, &["checkout", "--", "tracked.txt"]);

    let error = ops::switch_branch(&path_str(root), "occupato").unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::CheckedOutElsewhere);
    assert!(error.detail.unwrap_or_default().contains("altrove"));

    assert_eq!(
        error_code(ops::switch_branch(&path_str(root), "inesistente")),
        GitOpErrorCode::NotFound
    );

    ops::switch_branch(&path_str(root), "other").expect("checkout");
    assert_eq!(current(root), "other");
}

#[test]
fn creazione_e_rinomina_conservano_la_configurazione_studio() {
    let fixture = fixture("rename");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "tracked.txt", "base\n");
    commit_all(root, "base");

    assert_eq!(
        error_code(ops::create_branch(&path_str(root), "con spazio", None, false)),
        GitOpErrorCode::InvalidName
    );
    ops::create_branch(&path_str(root), "feature/x", Some("main"), false).expect("creazione");
    assert_eq!(
        error_code(ops::create_branch(&path_str(root), "feature/x", None, false)),
        GitOpErrorCode::AlreadyExists
    );

    git_in(root, &["config", "branch.feature/x.ompStudioBaseRef", "main"]);
    git_in(root, &["config", "branch.feature/x.ompStudioManaged", "true"]);

    ops::rename_branch(&path_str(root), "feature/x", "feature/y").expect("rinomina");
    let base = text(&git_in(root, &["config", "--get", "branch.feature/y.ompStudioBaseRef"]));
    assert_eq!(base, "main");
    let managed = text(&git_in(root, &["config", "--get", "branch.feature/y.ompStudioManaged"]));
    assert_eq!(managed, "true");
    assert!(git_out(root, &["rev-parse", "--verify", "refs/heads/feature/x"])
        .status
        .code()
        != Some(0));
}

#[test]
fn eliminazione_protegge_default_e_rami_occupati_e_conta_i_commit_non_integrati() {
    let fixture = fixture("delete");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    git_in(root, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(root, "tracked.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["push", "-q", "-u", "origin", "main"]);

    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);

    let error = ops::delete_branch(&path_str(root), "feature", false, None, false).unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::NotMerged);
    assert_eq!(error.detail.as_deref(), Some("1"));

    assert_eq!(
        error_code(ops::delete_branch(&path_str(root), "main", true, None, false)),
        GitOpErrorCode::Protected
    );

    let worktree = fixture.container.join("occupato");
    git_in(root, &["worktree", "add", "-q", "-b", "occupato", &path_str(&worktree)]);
    assert_eq!(
        error_code(ops::delete_branch(&path_str(root), "occupato", true, None, false)),
        GitOpErrorCode::Protected
    );

    let result = ops::delete_branch(&path_str(root), "feature", true, None, false).expect("force");
    assert!(result.deleted_local);
    assert!(!result.deleted_remote);
    assert!(result.remote_error.is_none());
    assert!(git_out(root, &["rev-parse", "--verify", "refs/heads/feature"])
        .status
        .code()
        != Some(0));

    // Pubblicato e poi eliminato anche sul remote.
    git_in(root, &["branch", "tmp", "main"]);
    git_in(root, &["push", "-q", "origin", "tmp"]);
    let result = ops::delete_branch(&path_str(root), "tmp", false, Some("origin"), false).expect("delete");
    assert!(result.deleted_local);
    assert!(result.deleted_remote, "remote_error: {:?}", result.remote_error);
    let listing = text(&git_in(&bare, &["for-each-ref", "--format=%(refname)", "refs/heads"]));
    assert!(!listing.contains("refs/heads/tmp"));
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

#[test]
fn diff_three_dot_con_rinomina_eliminazione_lavoro_e_non_tracciati() {
    let fixture = fixture("diff");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "root.txt", "radice\n");
    write_file(root, "app/a.txt", "uno\ndue\n");
    write_file(root, "app/c.txt", "c\n");
    write_file(root, "app/e.txt", "e\n");
    commit_all(root, "base");

    git_in(root, &["checkout", "-q", "-b", "feat"]);
    git_in(root, &["mv", "app/a.txt", "app/b.txt"]);
    git_in(root, &["rm", "-q", "app/c.txt"]);
    write_file(root, "app/d.txt", "nuovo\n");
    write_file(root, "root.txt", "radice cambiata\n");
    commit_all(root, "cambiamenti del ramo");
    git_in(root, &["checkout", "-q", "main"]);

    let worktree = fixture.container.join("feat-worktree");
    git_in(root, &["worktree", "add", "-q", &path_str(&worktree), "feat"]);
    write_file(&worktree, "app/e.txt", "e modificato\n");
    write_file(&worktree, "app/u.txt", "non\ntracciato\n");

    let project = root.join("app");
    let diff = super::diff::branch_diff(&path_str(&project), "feat", None, true).expect("diff");
    assert_eq!(diff.base_ref.as_deref(), Some("main"));
    assert!(diff.merge_base.is_some());
    assert_eq!(diff.ahead, 1);
    assert_eq!(diff.behind, 0);
    assert!(diff.unavailable.is_none());

    let by_path = |name: &str| {
        diff.files
            .iter()
            .find(|file| file.path == name)
            .unwrap_or_else(|| panic!("file {name} assente: {:?}", diff.files))
    };

    let renamed = by_path("b.txt");
    assert_eq!(renamed.status, DiffFileStatus::Renamed);
    assert_eq!(renamed.old_path.as_deref(), Some("a.txt"));
    assert!(renamed.committed);

    assert_eq!(by_path("c.txt").status, DiffFileStatus::Deleted);
    assert!(by_path("c.txt").deletions > 0);

    let added = by_path("d.txt");
    assert_eq!(added.status, DiffFileStatus::Added);
    assert!(added.committed);

    let working = by_path("e.txt");
    assert!(working.working);
    assert!(!working.committed);
    assert_eq!(working.status, DiffFileStatus::Modified);

    let untracked = by_path("u.txt");
    assert_eq!(untracked.status, DiffFileStatus::Untracked);
    assert!(untracked.working);
    assert_eq!(untracked.additions, 2);

    let outside = diff
        .files
        .iter()
        .find(|file| file.path == "root.txt")
        .expect("file fuori dalla sottocartella");
    assert!(outside.outside);

    assert!(diff.additions > 0);
}

#[test]
fn diff_senza_conflitti_restituisce_unavailable_non_un_errore() {
    let fixture = fixture("diff-unavailable");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    let diff = super::diff::branch_diff(&path_str(root), "main", Some("inesistente"), false)
        .expect("nessun errore");
    assert!(diff.unavailable.is_some());
    assert!(diff.files.is_empty());
}

// ---------------------------------------------------------------------------
// Commit
// ---------------------------------------------------------------------------

#[test]
fn commit_esclude_i_file_scelti_e_rispetta_gli_hook() {
    let fixture = fixture("commit");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "a.txt", "a\n");
    write_file(root, "b.txt", "b\n");
    commit_all(root, "base");

    write_file(root, "a.txt", "a cambiato\n");
    write_file(root, "b.txt", "b cambiato\n");
    let result = ops::commit(&path_str(root), "solo a", &["b.txt".to_string()]).expect("commit");
    assert_eq!(result.sha, head(root));
    let changed = text(&git_in(root, &["show", "--name-only", "--format=", "HEAD"]));
    assert!(changed.contains("a.txt"));
    assert!(!changed.contains("b.txt"));
    let status = text(&git_in(root, &["status", "--porcelain"]));
    assert!(status.contains("b.txt"));

    let error = ops::commit(&path_str(root), "niente", &["b.txt".to_string()]).unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::NothingToCommit);

    let hook = root.join(".git").join("hooks").join("pre-commit");
    std::fs::write(&hook, "#!/bin/sh\necho 'hook bloccante'\nexit 1\n").expect("hook");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = std::fs::metadata(&hook).unwrap().permissions();
        permissions.set_mode(0o755);
        std::fs::set_permissions(&hook, permissions).unwrap();
    }
    write_file(root, "b.txt", "b ancora\n");
    let error = ops::commit(&path_str(root), "con hook rotto", &[]).unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::HookFailed);
    assert!(error.detail.unwrap_or_default().contains("hook bloccante"));
}

// ---------------------------------------------------------------------------
// Pull / push
// ---------------------------------------------------------------------------

fn clone_from(bare: &Path, target: &Path) {
    git_in(
        bare.parent().unwrap(),
        &["clone", "-q", &path_str(bare), &path_str(target)],
    );
    append_repo_config(target);
}

#[test]
fn pull_fast_forward_divergenza_e_conflitto_di_rebase() {
    let fixture = fixture("pull");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let a = &fixture.root;
    git_in(a, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(a, "file.txt", "uno\n");
    commit_all(a, "base");
    git_in(a, &["push", "-q", "-u", "origin", "main"]);

    let b = fixture.container.join("clone-b");
    clone_from(&bare, &b);

    write_file(&b, "file.txt", "due\n");
    commit_all(&b, "da b");
    git_in(&b, &["push", "-q", "origin", "main"]);

    let result = remote_ops::pull(&path_str(a), PullStrategy::Ff).expect("pull ff");
    assert_eq!(result.result, PullOutcome::FastForward);
    assert_eq!(
        std::fs::read_to_string(a.join("file.txt")).unwrap().trim(),
        "due"
    );

    // Divergenza: locale avanti, remoto avanti -> nessuna mutazione.
    write_file(a, "file.txt", "tre-a\n");
    commit_all(a, "locale a");
    let local_head = head(a);
    write_file(&b, "file.txt", "tre-b\n");
    commit_all(&b, "remoto b");
    git_in(&b, &["push", "-q", "origin", "main"]);
    let result = remote_ops::pull(&path_str(a), PullStrategy::Ff).expect("pull divergente");
    assert_eq!(result.result, PullOutcome::Diverged);
    assert_eq!(result.ahead, 1);
    assert_eq!(result.behind, 1);
    assert_eq!(head(a), local_head);

    // Rebase con conflitto: l'operazione resta aperta e si annulla.
    assert_eq!(
        std::fs::read_to_string(a.join("file.txt")).unwrap().trim(),
        "tre-a"
    );
    let result = remote_ops::pull(&path_str(a), PullStrategy::Rebase).expect("pull rebase");
    assert_eq!(result.result, PullOutcome::Conflict);
    assert!(result.conflicts.iter().any(|path| path == "file.txt"));
    let state = ops::operation_state(&path_str(a)).expect("stato");
    assert_eq!(state.operation, Some(GitOperation::Rebase));
    let state = ops::operation_abort(&path_str(a)).expect("abort");
    assert_eq!(state.operation, None);
    assert_eq!(head(a), local_head);
}

#[test]
fn push_pubblica_imposta_upstream_e_riconosce_il_rifiuto_non_ff() {
    let fixture = fixture("push");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let a = &fixture.root;
    git_in(a, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(a, "file.txt", "base\n");
    commit_all(a, "base");
    git_in(a, &["push", "-q", "-u", "origin", "main"]);
    git_in(a, &["branch", "pub"]);

    let result = remote_ops::push(&path_str(a), "pub", None, true, false).expect("publish");
    assert_eq!(result.result, PushOutcome::Pushed);
    assert_eq!(result.upstream.as_deref(), Some("origin/pub"));
    let refs = text(&git_in(&bare, &["for-each-ref", "--format=%(refname)", "refs/heads"]));
    assert!(refs.contains("refs/heads/pub"));

    let result = remote_ops::push(&path_str(a), "pub", None, false, false).expect("push bis");
    assert_eq!(result.result, PushOutcome::UpToDate);

    // Un altro clone avanza `pub`: il push locale deve essere rifiutato.
    let b = fixture.container.join("clone-b");
    clone_from(&bare, &b);
    git_in(&b, &["checkout", "-q", "pub"]);
    write_file(&b, "pub.txt", "remoto\n");
    commit_all(&b, "remoto");
    git_in(&b, &["push", "-q", "origin", "pub"]);

    let worktree = fixture.container.join("pub-worktree");
    git_in(a, &["worktree", "add", "-q", &path_str(&worktree), "pub"]);
    write_file(&worktree, "pub.txt", "locale\n");
    commit_all(&worktree, "locale");

    let result = remote_ops::push(&path_str(a), "pub", Some("origin"), false, false)
        .expect("push rifiutato");
    assert_eq!(result.result, PushOutcome::RejectedNonFf);
    assert!(result.message.to_ascii_lowercase().contains("fetch first"));
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

#[test]
fn merge_into_fast_forward_squash_conflitto_e_checkout_allineato() {
    let fixture = fixture("merge-into");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "shared.txt", "base\n");
    commit_all(root, "base");

    git_in(root, &["checkout", "-q", "-b", "ff"]);
    write_file(root, "ff.txt", "ff\n");
    commit_all(root, "ff");
    git_in(root, &["checkout", "-q", "main"]);

    let result = ops::merge_into(&path_str(root), "ff", "main", MergeMode::Ff, None)
        .expect("fast-forward");
    assert_eq!(result.result, MergeOutcome::FastForward);
    assert_eq!(branch_tip(root, "main"), branch_tip(root, "ff"));
    assert!(root.join("ff.txt").exists());

    git_in(root, &["checkout", "-q", "-b", "squash-this"]);
    write_file(root, "squash.txt", "squash\n");
    commit_all(root, "squash");
    git_in(root, &["checkout", "-q", "main"]);
    let before = head(root);
    let result = ops::merge_into(
        &path_str(root),
        "squash-this",
        "main",
        MergeMode::Squash,
        Some("messaggio squash"),
    )
    .expect("squash");
    assert_eq!(result.result, MergeOutcome::Merged);
    assert_ne!(head(root), before);
    // Un solo genitore: e' un commit di squash, non un merge commit.
    let parents = text(&git_in(root, &["rev-list", "--parents", "-n", "1", "main"]));
    assert_eq!(parents.split_whitespace().count(), 2);
    assert!(root.join("squash.txt").exists());
    assert_eq!(
        text(&git_in(root, &["log", "-1", "--format=%s", "main"])),
        "messaggio squash"
    );

    // Conflitto: la destinazione non si muove.
    git_in(root, &["checkout", "-q", "-b", "c1"]);
    write_file(root, "shared.txt", "uno\n");
    commit_all(root, "c1");
    git_in(root, &["checkout", "-q", "-b", "c2", "main"]);
    write_file(root, "shared.txt", "due\n");
    commit_all(root, "c2");
    git_in(root, &["checkout", "-q", "main"]);
    let target_before = branch_tip(root, "c2");
    let result = ops::merge_into(&path_str(root), "c1", "c2", MergeMode::Merge, None)
        .expect("conflitto");
    assert_eq!(result.result, MergeOutcome::Conflict);
    assert!(result.conflicts.iter().any(|path| path == "shared.txt"));
    assert_eq!(branch_tip(root, "c2"), target_before);

    // Destinazione in checkout e sporca: rifiuto, nessuna mutazione.
    write_file(root, "squash.txt", "sporco\n");
    let error = ops::merge_into(&path_str(root), "c1", "main", MergeMode::Squash, None).unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::Dirty);
}

#[test]
fn merge_in_place_lascia_il_conflitto_da_risolvere_e_si_annulla() {
    let fixture = fixture("merge-in-place");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "shared.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "altro"]);
    write_file(root, "shared.txt", "altro\n");
    commit_all(root, "altro");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "shared.txt", "main\n");
    commit_all(root, "main");
    let main_tip = head(root);

    let result = ops::merge_in_place(&path_str(root), "altro", MergeMode::Merge)
        .expect("merge in place");
    assert_eq!(result.result, MergeOutcome::Conflict);
    assert!(result.conflicts.iter().any(|path| path == "shared.txt"));
    let state = ops::operation_state(&path_str(root)).expect("stato");
    assert_eq!(state.operation, Some(GitOperation::Merge));
    assert!(!state.conflicts.is_empty());

    assert_eq!(
        error_code(ops::operation_continue(&path_str(root))),
        GitOpErrorCode::Conflict
    );

    write_file(root, "shared.txt", "risolto\n");
    git_in(root, &["add", "shared.txt"]);
    let state = ops::operation_continue(&path_str(root)).expect("continue");
    assert_eq!(state.operation, None);
    let parents = text(&git_in(root, &["rev-list", "--parents", "-n", "1", "HEAD"]));
    assert_eq!(parents.split_whitespace().count(), 3);

    // Secondo conflitto, annullato.
    git_in(root, &["checkout", "-q", "-b", "altro2"]);
    write_file(root, "shared.txt", "altro2\n");
    commit_all(root, "altro2");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "shared.txt", "main2\n");
    commit_all(root, "main2");
    let tip_main2 = head(root);
    let result = ops::merge_in_place(&path_str(root), "altro2", MergeMode::Merge).expect("conflitto");
    assert_eq!(result.result, MergeOutcome::Conflict);
    let state = ops::operation_abort(&path_str(root)).expect("abort");
    assert_eq!(state.operation, None);
    assert_eq!(head(root), tip_main2);
    assert!(tip_main2 != main_tip);
}

#[test]
fn track_crea_un_ramo_locale_che_segue_il_remoto() {
    let fixture = fixture("track");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let a = &fixture.root;
    git_in(a, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(a, "file.txt", "base\n");
    commit_all(a, "base");
    git_in(a, &["push", "-q", "-u", "origin", "main"]);

    let b = fixture.container.join("clone-b");
    clone_from(&bare, &b);
    git_in(&b, &["checkout", "-q", "-b", "solo-remoto"]);
    write_file(&b, "remoto.txt", "r\n");
    commit_all(&b, "solo remoto");
    git_in(&b, &["push", "-q", "origin", "solo-remoto"]);
    git_in(a, &["fetch", "-q", "origin"]);

    let name = ops::track_branch(&path_str(a), "origin/solo-remoto").expect("track");
    assert_eq!(name, "solo-remoto");
    assert_eq!(
        text(&git_in(a, &["config", "--get", "branch.solo-remoto.remote"])),
        "origin"
    );
    assert_eq!(
        error_code(ops::track_branch(&path_str(a), "origin/solo-remoto")),
        GitOpErrorCode::AlreadyExists
    );
}

#[test]
fn pull_senza_upstream_lo_dichiara() {
    let fixture = fixture("no-upstream");
    init_repo(&fixture.root, "main");
    write_file(&fixture.root, "file.txt", "base\n");
    commit_all(&fixture.root, "base");
    git_in(&fixture.root, &["checkout", "-q", "-b", "locale"]);
    assert_eq!(
        error_code(remote_ops::pull(&path_str(&fixture.root), PullStrategy::Ff)),
        GitOpErrorCode::NoUpstream
    );
}

#[test]
fn i_codici_di_errore_rispettano_il_contratto_del_frontend() {
    use super::error::GitOpErrorCode as Code;
    for (code, expected) in [
        (Code::Dirty, "dirty"),
        (Code::OperationInProgress, "operation_in_progress"),
        (Code::BusyProcess, "busy_process"),
        (Code::CheckedOutElsewhere, "checked_out_elsewhere"),
        (Code::NotMerged, "not_merged"),
        (Code::NothingToCommit, "nothing_to_commit"),
        (Code::HookFailed, "hook_failed"),
        (Code::IndexLocked, "index_locked"),
        (Code::NoUpstream, "no_upstream"),
        (Code::NoRemote, "no_remote"),
        (Code::Rejected, "rejected"),
        (Code::Unsupported, "unsupported"),
        (Code::Git, "git"),
    ] {
        assert_eq!(serde_json::to_value(code).unwrap(), serde_json::json!(expected));
    }
    assert_eq!(
        serde_json::to_value(GitOperation::CherryPick).unwrap(),
        serde_json::json!("cherry-pick")
    );
    assert_eq!(
        serde_json::to_value(super::overview::BaseSource::Primary).unwrap(),
        serde_json::json!("primary")
    );
    assert_eq!(
        serde_json::to_value(MergeMode::Ff).unwrap(),
        serde_json::json!("ff")
    );
}

#[test]
fn squash_merge_in_place_si_continua_e_si_annulla_conservando_il_lavoro_estraneo() {
    let fixture = fixture("squash-in-place");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "shared.txt", "base\n");
    write_file(root, "keep.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "altro"]);
    write_file(root, "shared.txt", "altro\n");
    commit_all(root, "altro");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "shared.txt", "main\n");
    commit_all(root, "main");
    let main_tip = head(root);

    // Una modifica locale che il merge non tocca deve sopravvivere a Continue
    // e ad Annulla.
    write_file(root, "keep.txt", "mio\n");

    let result = ops::merge_in_place(&path_str(root), "altro", MergeMode::Squash)
        .expect("squash conflittuale");
    assert_eq!(result.result, MergeOutcome::Conflict);
    assert!(result.conflicts.iter().any(|path| path == "shared.txt"));

    let state = ops::operation_state(&path_str(root)).expect("stato");
    assert_eq!(state.operation, Some(GitOperation::Merge));
    assert!(state
        .conflicts
        .iter()
        .any(|path| path == "shared.txt"));
    assert_eq!(
        error_code(ops::operation_continue(&path_str(root))),
        GitOpErrorCode::Conflict
    );

    let state = ops::operation_abort(&path_str(root)).expect("annulla squash");
    assert_eq!(state.operation, None);
    assert_eq!(head(root), main_tip);
    assert_eq!(
        std::fs::read_to_string(root.join("shared.txt")).unwrap().trim(),
        "main"
    );
    assert_eq!(
        std::fs::read_to_string(root.join("keep.txt")).unwrap().trim(),
        "mio"
    );
    assert!(!root.join(".git").join("SQUASH_MSG").exists());

    // Stesso merge, questa volta risolto e continuato.
    let result = ops::merge_in_place(&path_str(root), "altro", MergeMode::Squash)
        .expect("squash conflittuale");
    assert_eq!(result.result, MergeOutcome::Conflict);
    write_file(root, "shared.txt", "risolto\n");
    git_in(root, &["add", "shared.txt"]);
    let state = ops::operation_continue(&path_str(root)).expect("continue squash");
    assert_eq!(state.operation, None);
    assert_ne!(head(root), main_tip);
    assert_eq!(
        std::fs::read_to_string(root.join("shared.txt")).unwrap().trim(),
        "risolto"
    );
    // Il messaggio e' quello preparato da `git merge --squash`.
    assert_eq!(
        text(&git_in(root, &["log", "-1", "--format=%s", "HEAD"])),
        "Squashed commit of the following:"
    );
    // Il commit ha preso solo l'indice: il file estraneo resta non committato.
    let status = text(&git_in(root, &["status", "--porcelain"]));
    assert!(status.contains("keep.txt"));
    assert!(!root.join(".git").join("SQUASH_MSG").exists());
}

// ---------------------------------------------------------------------------
// Review backend: ricevuta di merge, autostash, continue, esclusioni
// ---------------------------------------------------------------------------

#[test]
fn merge_into_squash_scrive_la_ricevuta_e_il_ramo_diventa_eliminabile() {
    let fixture = fixture("receipt");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);

    let result = ops::merge_into(&path_str(root), "feature", "main", MergeMode::Squash, None)
        .expect("squash");
    assert_eq!(result.result, MergeOutcome::Merged);
    let receipt = text(&git_in(
        root,
        &["config", "--get", "branch.feature.ompStudioIntegratedCommit"],
    ));
    assert_eq!(receipt, result.sha.clone().unwrap());
    assert_eq!(
        text(&git_in(root, &["config", "--get", "branch.feature.ompStudioIntegratedSource"])),
        branch_tip(root, "feature") // la sorgente e' il tip del ramo integrato
    );
    assert_eq!(
        text(&git_in(root, &["config", "--get", "branch.feature.ompStudioIntegratedTarget"])),
        "main"
    );
    assert!(
        !git_out(root, &["config", "--get", "branch.feature.ompStudioTargetBranch"])
            .status
            .success(),
        "merge_into non deve scrivere il target registrato della corsia"
    );

    // Senza il force: la ricevuta prova l'integrazione, il ramo non e' un
    // antenato della base (squash).
    let deleted = ops::delete_branch(&path_str(root), "feature", false, None, false).expect("delete");
    assert!(deleted.deleted_local);
    assert!(git_out(root, &["rev-parse", "--verify", "refs/heads/feature"])
        .status
        .code()
        != Some(0));
}

#[test]
fn la_ricevuta_non_autorizza_la_perdita_di_commit_successivi() {
    let fixture = fixture("stale-receipt");
    let root = &fixture.root;
    init_repo(root, "main");
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "file.txt", "prima\n");
    commit_all(root, "prima");
    git_in(root, &["checkout", "-q", "main"]);
    ops::merge_into(&path_str(root), "feature", "main", MergeMode::Squash, None).unwrap();
    git_in(root, &["checkout", "-q", "feature"]);
    write_file(root, "file.txt", "dopo\n");
    commit_all(root, "dopo");
    git_in(root, &["checkout", "-q", "main"]);
    let tip = branch_tip(root, "feature");
    let error = ops::delete_branch(&path_str(root), "feature", false, None, false).unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::NotMerged);
    assert_eq!(branch_tip(root, "feature"), tip);
}

#[test]
fn pull_rebase_con_autostash_conflittuale_lo_dichiara_e_commit_rifiuta_i_conflitti() {
    let fixture = fixture("autostash");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let a = &fixture.root;
    git_in(a, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(a, "file.txt", "uno\n");
    commit_all(a, "base");
    git_in(a, &["push", "-q", "-u", "origin", "main"]);

    let b = fixture.container.join("clone-b");
    clone_from(&bare, &b);
    write_file(&b, "file.txt", "due\n");
    commit_all(&b, "da b");
    git_in(&b, &["push", "-q", "origin", "main"]);

    write_file(a, "file.txt", "sporco\n");
    let result = remote_ops::pull(&path_str(a), PullStrategy::Rebase).expect("pull");
    assert_eq!(result.result, PullOutcome::Conflict);
    assert!(!result.conflicts.is_empty());
    assert!(result.detail.unwrap_or_default().contains("autostash"));
    // Nessuna operazione: Continue/Abort non possono risolvere; il commit deve
    // rifiutarsi di commettere i marcatori.
    assert_eq!(
        ops::operation_state(&path_str(a)).unwrap().operation,
        None
    );
    assert_eq!(
        error_code(ops::commit(&path_str(a), "mai", &[])),
        GitOpErrorCode::Conflict
    );
}

#[test]
fn continue_marca_i_file_risolti_nell_editor() {
    let fixture = fixture("continue");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "shared.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "altro"]);
    write_file(root, "shared.txt", "altro\n");
    commit_all(root, "altro");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "shared.txt", "main\n");
    commit_all(root, "main");

    let result = ops::merge_in_place(&path_str(root), "altro", MergeMode::Merge).expect("merge");
    assert_eq!(result.result, MergeOutcome::Conflict);
    // Marcatori ancora presenti: continue rifiuta.
    assert_eq!(
        error_code(ops::operation_continue(&path_str(root))),
        GitOpErrorCode::Conflict
    );
    // Risolto nell'editor, senza `git add`: continue stagia da solo.
    write_file(root, "shared.txt", "risolto\n");
    let state = ops::operation_continue(&path_str(root)).expect("continue");
    assert_eq!(state.operation, None);
    assert_eq!(
        std::fs::read_to_string(root.join("shared.txt")).unwrap().trim(),
        "risolto"
    );
    assert_eq!(current(root), "main");
}

#[test]
fn commit_con_esclusioni_relative_alla_radice_anche_da_una_sottocartella() {
    let fixture = fixture("exclude-root");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "app/a.txt", "a\n");
    write_file(root, "app/b.txt", "b\n");
    write_file(root, "root.txt", "r\n");
    commit_all(root, "base");

    write_file(root, "app/b.txt", "b cambiato\n");
    write_file(root, "root.txt", "r cambiato\n");
    // Il percorso e' quello di `git status`: relativo alla radice.
    ops::commit(
        &path_str(&root.join("app")),
        "senza b",
        &["app/b.txt".to_string()],
    )
    .expect("commit");
    let changed = text(&git_in(root, &["show", "--name-only", "--format=", "HEAD"]));
    assert!(changed.contains("root.txt"));
    assert!(!changed.contains("app/b.txt"));
    assert!(text(&git_in(root, &["status", "--porcelain"])).contains("app/b.txt"));
}

#[test]
fn merge_into_accetta_una_base_remota_solo_se_il_ramo_locale_esiste() {
    let fixture = fixture("remote-base");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    git_in(root, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["push", "-q", "-u", "origin", "main"]);
    git_in(root, &["checkout", "-q", "-b", "feature", "origin/main"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);

    let result = ops::merge_into(&path_str(root), "feature", "origin/main", MergeMode::Ff, None)
        .expect("merge su main locale");
    assert_eq!(result.result, MergeOutcome::FastForward);
    assert_eq!(branch_tip(root, "main"), branch_tip(root, "feature"));

    git_in(root, &["checkout", "-q", "-b", "fuori", "main"]);
    write_file(root, "fuori.txt", "f\n");
    commit_all(root, "fuori");
    git_in(root, &["checkout", "-q", "main"]);
    git_in(root, &["push", "-q", "origin", "fuori"]);
    git_in(root, &["branch", "-D", "fuori"]);
    git_in(root, &["fetch", "-q", "origin"]);
    assert_eq!(
        error_code(ops::merge_into(
            &path_str(root),
            "main",
            "origin/fuori",
            MergeMode::Merge,
            None
        )),
        GitOpErrorCode::Unsupported
    );
}

#[test]
fn delete_con_un_tag_omonimo_non_crede_integrato_il_ramo() {
    let fixture = fixture("tag-shadow");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "v2"]);
    write_file(root, "v2.txt", "lavoro\n");
    commit_all(root, "v2");
    git_in(root, &["checkout", "-q", "main"]);
    git_in(root, &["tag", "v2", "main"]);

    assert_eq!(
        error_code(ops::delete_branch(&path_str(root), "v2", false, None, false)),
        GitOpErrorCode::NotMerged
    );
}

#[test]
fn merge_into_non_e_bloccato_da_file_non_tracciati_nel_checkout() {
    let fixture = fixture("merge-untracked");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "appunti.txt", "non tracciato\n");

    let result = ops::merge_into(&path_str(root), "feature", "main", MergeMode::Ff, None)
        .expect("merge con file non tracciato");
    assert_eq!(result.result, MergeOutcome::FastForward);
    assert!(root.join("appunti.txt").exists());
    assert_eq!(
        std::fs::read_to_string(root.join("appunti.txt")).unwrap().trim(),
        "non tracciato"
    );
}

#[test]
fn delete_remoto_usa_il_nome_dell_upstream_dopo_la_rinomina() {
    let fixture = fixture("remote-delete");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    git_in(root, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["push", "-q", "-u", "origin", "main"]);
    git_in(root, &["branch", "originale"]);
    git_in(root, &["push", "-q", "-u", "origin", "originale"]);
    ops::rename_branch(&path_str(root), "originale", "nuovo").expect("rinomina");

    let result = ops::delete_branch(&path_str(root), "nuovo", false, Some("origin"), false)
        .expect("delete con remoto");
    assert!(result.deleted_local);
    assert!(result.deleted_remote, "remote_error: {:?}", result.remote_error);
    let refs = text(&git_in(&bare, &["for-each-ref", "--format=%(refname)"]));
    assert!(!refs.contains("refs/heads/originale"));
    assert!(!refs.contains("refs/heads/nuovo"));
}

#[test]
fn squash_senza_modifiche_e_up_to_date_e_non_lascia_lo_stato_aperto() {
    let fixture = fixture("squash-empty");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "vuoto"]);
    git_in(root, &["commit", "--allow-empty", "-q", "-m", "vuoto"]);
    git_in(root, &["checkout", "-q", "main"]);

    let result = ops::merge_in_place(&path_str(root), "vuoto", MergeMode::Squash).expect("squash");
    assert_eq!(result.result, MergeOutcome::UpToDate);
    assert_eq!(ops::operation_state(&path_str(root)).unwrap().operation, None);
    assert!(!root.join(".git").join("SQUASH_MSG").exists());
}

#[test]
fn pull_lo_dice_quando_l_upstream_e_stato_cancellato_dopo_il_fetch() {
    let fixture = fixture("pull-gone");
    let bare = fixture.container.join("remote.git");
    init_bare(&bare);
    init_repo(&fixture.root, "main");
    let a = &fixture.root;
    git_in(a, &["remote", "add", "origin", &path_str(&bare)]);
    write_file(a, "file.txt", "base\n");
    commit_all(a, "base");
    git_in(a, &["push", "-q", "-u", "origin", "main"]);
    git_in(a, &["checkout", "-q", "-b", "temp"]);
    write_file(a, "temp.txt", "t\n");
    commit_all(a, "temp");
    git_in(a, &["push", "-q", "-u", "origin", "temp"]);
    git_in(a, &["checkout", "-q", "main"]);

    git_in(a, &["checkout", "-q", "temp"]);
    let b = fixture.container.join("clone-b");
    clone_from(&bare, &b);
    git_in(&b, &["push", "-q", "origin", "--delete", "temp"]);
    // Il ref remoto locale di A e' ancora presente: lo pruning avviene nella
    // fetch della pull.
    assert!(git_out(a, &["rev-parse", "--verify", "refs/remotes/origin/temp"])
        .status
        .success());

    assert_eq!(
        error_code(remote_ops::pull(&path_str(a), PullStrategy::Ff)),
        GitOpErrorCode::NoUpstream
    );
}

#[test]
fn overview_toglie_le_credenziali_e_legge_i_remote_con_spazi() {
    let fixture = fixture("remotes");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    let spaced = fixture.container.join("Mr X").join("repo.git");
    init_bare(&spaced);
    git_in(root, &["remote", "add", "origin", &path_str(&spaced)]);
    git_in(
        root,
        &[
            "remote",
            "add",
            "credenziali",
            "https://utente:segreto@example.invalid/org/repo.git",
        ],
    );

    let view = overview::overview(&path_str(root)).expect("overview");
    let origin = view.remotes.iter().find(|r| r.name == "origin").unwrap();
    assert_eq!(origin.fetch_url, path_str(&spaced));
    assert!(origin.fetch_url.contains("Mr X"));
    let cred = view
        .remotes
        .iter()
        .find(|r| r.name == "credenziali")
        .unwrap();
    assert!(!cred.fetch_url.contains("segreto"));
    assert!(!cred.fetch_url.contains("utente"));
    assert_eq!(cred.fetch_url, "https://example.invalid/org/repo.git");
    assert_eq!(cred.host.as_deref(), Some("example.invalid"));
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
#[test]
fn project_subpath_tollera_la_differenza_di_maiuscole() {
    let fixture = fixture("case-prefix");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "App/file.txt", "base\n");
    commit_all(root, "base");
    let lower = root.join("app");
    let view = overview::overview(&path_str(&lower)).expect("overview");
    assert_eq!(view.project_subpath, "App");
}

#[test]
fn merge_into_rifiuta_se_sovrascriverebbe_file_ignorati_del_target() {
    let fixture = fixture("merge-ignored");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, ".gitignore", ".env\n");
    commit_all(root, "ignora .env");
    write_file(root, "base.txt", "base\n");
    commit_all(root, "base");

    // Il checkout principale ha un .env ignorato e non tracciato.
    write_file(root, ".env", "SEGRETO_LOCALE=1\n");

    // Il ramo feature versiona lo stesso percorso con force-add.
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, ".env", "DAL_RAMO=1\n");
    git_in(root, &["add", "-f", ".env"]);
    git_in(root, &["commit", "-q", "-m", "versiona .env"]);
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, ".env", "SEGRETO_LOCALE=1\n");

    let result = ops::merge_into(&path_str(root), "feature", "main", MergeMode::Merge, None);
    assert!(
        result.is_err(),
        "merge_into deve rifiutare prima di sovrascrivere .env ignorato nel target, ottenuto {result:?}: .env ora e' {:?}",
        std::fs::read_to_string(root.join(".env"))
    );
    assert_eq!(
        std::fs::read_to_string(root.join(".env")).unwrap(),
        "SEGRETO_LOCALE=1\n"
    );
}

#[test]
fn merge_into_rifiuta_con_un_operazione_git_in_corso() {
    let fixture = fixture("merge-operation");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "a.txt", "base\n");
    write_file(root, "b.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "other"]);
    write_file(root, "a.txt", "other\n");
    commit_all(root, "other");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "a.txt", "main\n");
    commit_all(root, "main");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "b.txt", "feature\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);
    let main_before = branch_tip(root, "main");

    // Rebase di main su other con conflitto: HEAD staccato e rebase in corso.
    let rebase = git_out(root, &["rebase", "other"]);
    assert!(
        !rebase.status.success(),
        "il rebase deve fermarsi sul conflitto: {}",
        String::from_utf8_lossy(&rebase.stderr)
    );
    let error = ops::merge_into(&path_str(root), "feature", "main", MergeMode::Merge, None)
        .unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::OperationInProgress);
    assert_eq!(
        branch_tip(root, "main"),
        main_before,
        "il ref target non deve muoversi con un rebase in corso"
    );
}

#[test]
fn ricevuta_non_valida_se_il_target_non_contiene_piu_il_commit_integrato() {
    let fixture = fixture("receipt-reset");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);
    let main_before = branch_tip(root, "main");
    let feature_tip = branch_tip(root, "feature");

    ops::merge_into(&path_str(root), "feature", "main", MergeMode::Squash, None)
        .expect("squash");
    assert_ne!(branch_tip(root, "main"), main_before);
    // Il target viene riportato indietro: la ricevuta non e' piu' una prova.
    git_in(root, &["update-ref", "refs/heads/main", &main_before]);

    let view = overview::overview(&path_str(root)).expect("overview");
    let feature = view.branches.iter().find(|b| b.name == "feature").unwrap();
    assert!(
        !feature.merged_into_base,
        "la ricevuta non deve valere dopo il reset del target"
    );
    assert!(feature.studio.integrated_commit.is_none());

    let error = ops::delete_branch(&path_str(root), "feature", false, None, false).unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::NotMerged);
    assert_eq!(branch_tip(root, "feature"), feature_tip);
}

#[test]
fn merge_manuale_non_cambia_il_target_registrato_della_corsia() {
    let fixture = fixture("receipt-target");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "file.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);
    git_in(root, &["config", "branch.feature.ompStudioTargetBranch", "develop"]);

    ops::merge_into(&path_str(root), "feature", "main", MergeMode::Ff, None)
        .expect("fast-forward");
    assert_eq!(
        text(&git_in(root, &["config", "--get", "branch.feature.ompStudioTargetBranch"])),
        "develop",
        "il target registrato della corsia resta develop"
    );
    assert_eq!(
        text(&git_in(root, &["config", "--get", "branch.feature.ompStudioIntegratedTarget"])),
        "main",
        "la ricevuta registra il target reale del merge"
    );
}

#[test]
fn merge_into_non_blocca_per_operazione_in_una_corsia_estranea() {
    let fixture = fixture("foreign-operation");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "a.txt", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "other"]);
    write_file(root, "a.txt", "other\n");
    commit_all(root, "other");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "a.txt", "main\n");
    commit_all(root, "main");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "feature.txt", "f\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);

    let foreign = fixture.container.join("corsia-estranea");
    git_in(
        root,
        &["worktree", "add", "-q", &path_str(&foreign), "other"],
    );
    // Rebase in conflitto nella corsia estranea: non riguarda il target main.
    let rebase = git_out(&foreign, &["rebase", "main"]);
    assert!(!rebase.status.success());

    let result = ops::merge_into(&path_str(root), "feature", "main", MergeMode::Ff, None)
        .expect("l'operazione in una corsia estranea non deve bloccare il merge");
    assert_eq!(result.result, MergeOutcome::FastForward);
    assert_eq!(
        std::fs::read_to_string(root.join("a.txt")).unwrap().trim(),
        "main"
    );
    assert!(root.join("feature.txt").exists());
}

#[test]
fn continua_rifiuta_un_conflitto_oltre_quattro_mib_in_fondo_al_file() {
    let fixture = fixture("conflict-big");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    let prefix = "riga di riempimento senza conflitto\n".repeat(125_000);
    write_file(root, "big.txt", &format!("{prefix}originale\n"));
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "big.txt", &format!("{prefix}feature\n"));
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "big.txt", &format!("{prefix}main\n"));
    commit_all(root, "main");
    let main_before = branch_tip(root, "main");

    let result = ops::merge_in_place(&path_str(root), "feature", MergeMode::Merge)
        .expect("merge conflittuale");
    assert_eq!(result.result, MergeOutcome::Conflict);
    assert!(result.conflicts.iter().any(|path| path == "big.txt"));
    assert!(
        std::fs::read_to_string(root.join("big.txt"))
            .unwrap()
            .contains("<<<<<<<"),
        "il blocco di conflitto deve stare oltre i primi 4 MiB"
    );

    let error = ops::operation_continue(&path_str(root)).unwrap_err();
    assert_eq!(error.code, GitOpErrorCode::Conflict);
    assert_eq!(
        branch_tip(root, "main"),
        main_before,
        "nessun commit con i marcatori di conflitto"
    );
}

#[test]
fn continua_non_scambia_una_sottolineatura_markdown_per_un_conflitto() {
    let fixture = fixture("conflict-markdown");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "README.md", "base\n");
    commit_all(root, "base");
    git_in(root, &["checkout", "-q", "-b", "feature"]);
    write_file(root, "README.md", "feature\n");
    commit_all(root, "feature");
    git_in(root, &["checkout", "-q", "main"]);
    write_file(root, "README.md", "main\n");
    commit_all(root, "main");

    let result = ops::merge_in_place(&path_str(root), "feature", MergeMode::Merge)
        .expect("merge conflittuale");
    assert_eq!(result.result, MergeOutcome::Conflict);
    let resolved = "Titolo\n=======\nqualcosa\n";
    write_file(root, "README.md", resolved);
    let state = ops::operation_continue(&path_str(root)).expect("continue");
    assert_eq!(state.operation, None);
    assert_eq!(
        std::fs::read_to_string(root.join("README.md")).unwrap(),
        resolved
    );
}

#[test]
fn commit_escludendo_una_rinomina_esclude_anche_il_vecchio_percorso() {
    let fixture = fixture("commit-rename-exclude");
    init_repo(&fixture.root, "main");
    let root = &fixture.root;
    write_file(root, "a.txt", "segreto-uno\nsegreto-due\n");
    write_file(root, "z.txt", "z\n");
    commit_all(root, "base");
    git_in(root, &["mv", "a.txt", "b.txt"]);
    write_file(root, "z.txt", "z cambiato\n");

    ops::commit(&path_str(root), "senza rinominato", &["b.txt".to_string()])
        .expect("commit con esclusione della rinomina");
    let tree = text(&git_in(root, &["ls-tree", "-r", "--name-only", "HEAD"]));
    assert!(tree.contains("a.txt"), "vecchio percorso ancora nel commit");
    assert!(!tree.contains("b.txt"), "il file escluso non entra nel commit");
    let changed = text(&git_in(root, &["show", "--name-only", "--format=", "HEAD"]));
    assert!(changed.contains("z.txt"));
    assert!(!changed.contains("a.txt"), "nessuna cancellazione di a.txt");
    let status = text(&git_in(root, &["status", "--porcelain"]));
    assert!(status.contains("b.txt"), "b.txt resta fuori dal commit");
    assert!(status.contains("a.txt"));
}
