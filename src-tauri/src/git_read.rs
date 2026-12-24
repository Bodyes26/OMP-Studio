//! Letture Git senza processo figlio (D-P1, PF-G4).
//!
//! Con Sophos ogni `git.exe` costa 150–320 ms su Windows contro i 15–40 ms del
//! Mac: le letture che ricorrono (cime delle branch per `copy_sync`, identita'
//! del repository, elenco dei rami) si fanno qui, in processo. Scritture,
//! fetch, merge e rebase restano sulla CLI, e la CLI resta anche il ripiego
//! quando `gix` non apre il repository (formato sconosciuto, permessi, cartella
//! che non e' un repository).
//!
//! L'interruttore `PerfLegacy::Gix` (D-P5) riporta ogni chiamante al comando
//! esterno di prima: le funzioni di questo modulo restituiscono `None` e chi
//! chiama usa la CLI.

use std::path::{Path, PathBuf};

/// Vero quando l'utente ha chiesto le letture con la CLI (`perfLegacy.gix`).
fn legacy() -> bool {
    crate::perf_flags::legacy(crate::perf_flags::Legacy::Gix)
}

/// Apre il repository come farebbe `git` lanciato in `path`: risale alle
/// cartelle genitore, risolve il `.git` file dei worktree e i bare repo.
fn open(path: &Path) -> Option<gix::Repository> {
    if legacy() {
        return None;
    }
    gix::discover(path).ok()
}

/// Cime dei soli branch locali, come `for-each-ref --format=%(objectname)
/// %(refname) refs/heads`: stesso insieme, stesso ordine di refname (le cime
/// sono la chiave della riconciliazione in `copy_sync`, C3).
pub(crate) fn local_heads(path: &Path) -> Option<Vec<(String, String)>> {
    let repo = open(path)?;
    let mut heads = Vec::new();
    for reference in repo.references().ok()?.local_branches().ok()? {
        let reference = reference.ok()?;
        let target = reference.target();
        let Some(id) = target.try_id() else { continue };
        let name = reference.name().shorten().to_string();
        heads.push((name, id.to_string()));
    }
    heads.sort_by(|a, b| a.0.cmp(&b.0));
    Some(heads)
}

/// `rev-parse --abbrev-ref HEAD`: il nome breve del branch, `HEAD` quando e'
/// staccato. `None` se il repository non si apre.
pub(crate) fn head_branch(path: &Path) -> Option<String> {
    let repo = open(path)?;
    let head = repo.head().ok()?;
    if let Some(name) = head.referent_name() {
        return Some(name.shorten().to_string());
    }
    Some("HEAD".to_string())
}

/// Radice dell'albero di lavoro, come `rev-parse --show-toplevel`: `None` se
/// gix non risponde o il repository e' nudo. Il percorso si risolve come git
/// (link e maiuscole reali), cosi' il valore coincide con quello della CLI.
pub(crate) fn work_tree_root(path: &Path) -> Option<PathBuf> {
    let repo = open(path)?;
    let workdir = repo.workdir()?.to_path_buf();
    Some(git_style_path(workdir.canonicalize().unwrap_or(workdir)))
}

/// Percorso con la forma dei comandi git: slash anche su Windows, senza il
/// prefisso UNC che `canonicalize` aggiunge.
#[cfg(windows)]
fn git_style_path(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    let stripped = text
        .strip_prefix(r"\\?\UNC\")
        .map(|rest| format!(r"\\{rest}"))
        .or_else(|| text.strip_prefix(r"\\?\").map(str::to_string))
        .unwrap_or_else(|| text.into_owned());
    PathBuf::from(stripped.replace('\\', "/"))
}

#[cfg(not(windows))]
fn git_style_path(path: PathBuf) -> PathBuf {
    path
}

/// `symbolic-ref --quiet --short HEAD` letto in processo: `Some(None)` per HEAD
/// staccato, `None` se gix non risponde e decide la CLI.
pub(crate) fn current_branch(path: &Path) -> Option<Option<String>> {
    let repo = open(path)?;
    let branch = repo
        .head()
        .ok()
        .and_then(|head| head.referent_name().map(|name| name.shorten().to_string()));
    Some(branch)
}

/// Vero se HEAD risolve a un commit, come `rev-parse --verify HEAD^{commit}`:
/// `None` se gix non risponde.
pub(crate) fn has_head(path: &Path) -> Option<bool> {
    let repo = open(path)?;
    let present = repo.head_commit().is_ok();
    Some(present)
}

/// Bersaglio di un rif simbolico, come `symbolic-ref --quiet <ref>`:
/// `Some(Some(nome))` se e' simbolico, `Some(None)` se manca o e' diretto,
/// `None` se gix non risponde.
pub(crate) fn symbolic_ref(path: &Path, reference: &str) -> Option<Option<String>> {
    let repo = open(path)?;
    let reference = match repo.try_find_reference(reference) {
        Ok(Some(reference)) => reference,
        Ok(None) => return Some(None),
        Err(_) => return None,
    };
    Some(reference.target().try_name().map(|name| name.to_string()))
}

/// `config user.email` letto dalla configurazione, senza processo:
/// `Some(None)` quando la chiave manca, `None` se gix non risponde.
pub(crate) fn user_email(path: &Path) -> Option<Option<String>> {
    let repo = open(path)?;
    let value = repo
        .config_snapshot()
        .string("user.email")
        .map(|text| text.to_string().trim().to_string())
        .filter(|text| !text.is_empty());
    Some(value)
}

/// `rev-parse --is-shallow-repository`. La cartella comune di gix puo' essere
/// relativa a `current_dir`, quindi il file `shallow` si risolve qui invece di
/// affidarsi a `Repository::is_shallow`, che lo cerca rispetto alla directory
/// del processo.
pub(crate) fn is_shallow(path: &Path) -> Option<bool> {
    let repo = open(path)?;
    let common = repo.common_dir();
    let dir = if common.is_absolute() {
        common.to_path_buf()
    } else {
        repo.current_dir().join(common)
    };
    let metadata = std::fs::metadata(dir.join("shallow")).ok();
    Some(metadata.is_some_and(|meta| meta.is_file() && meta.len() > 0))
}

/// `rev-parse --is-inside-work-tree`: `Some(false)` per un bare repo.
pub(crate) fn is_inside_work_tree(path: &Path) -> Option<bool> {
    Some(open(path)?.workdir().is_some())
}

/// `remote get-url <name>` letto dalla configurazione (nessun processo).
/// `Some(None)`: gix ha letto la configurazione e il remote non c'e';
/// `None`: gix non risponde, decide la CLI.
pub(crate) fn remote_url(path: &Path, name: &str) -> Option<Option<String>> {
    let repo = open(path)?;
    let key = format!("remote.{name}.url");
    Some(repo.config_snapshot().string(key.as_str()).map(|url| url.to_string()))
}

/// Cime di tutti i rif che viaggiano con le copie (`refs/heads`,
/// `refs/remotes`, `refs/studio`, `refs/tags`), deduplicate come
/// `for-each-ref --format=%(objectname)`: sono i «have» della negoziazione del
/// pacchetto. L'ordine non conta (lo dice `local_tips`), il tetto evita di
/// costruire liste enormi su repository con migliaia di tag.
pub(crate) fn local_tips(path: &Path, limit: usize) -> Option<Vec<String>> {
    let repo = open(path)?;
    let mut seen = std::collections::HashSet::new();
    let mut tips = Vec::new();
    for reference in repo.references().ok()?.all().ok()? {
        let reference = reference.ok()?;
        let Ok(name) = std::str::from_utf8(reference.name().as_bstr()) else {
            continue;
        };
        if !(name.starts_with("refs/heads/")
            || name.starts_with("refs/remotes/")
            || name.starts_with("refs/studio/")
            || name.starts_with("refs/tags/"))
        {
            continue;
        }
        let target = reference.target();
        let Some(id) = target.try_id() else { continue };
        if seen.insert(id.to_string()) {
            tips.push(id.to_string());
            if tips.len() >= limit {
                break;
            }
        }
    }
    Some(tips)
}

/// `rev-parse --path-format=absolute --git-common-dir`: la cartella Git
/// condivisa da tutte le corsie (RV-G8), assoluta come con git.
pub(crate) fn common_dir(path: &Path) -> Option<PathBuf> {
    let repo = open(path)?;
    let dir = repo.common_dir();
    Some(if dir.is_absolute() {
        dir.to_path_buf()
    } else {
        repo.current_dir().join(dir)
    })
}

/// Cartella Git risolta (`rev-parse --git-dir`): per un worktree e' la sua
/// cartella privata sotto `<comune>/worktrees/<nome>`.
pub(crate) fn open_git_dir(path: &Path) -> Option<PathBuf> {
    let repo = open(path)?;
    Some(repo.git_dir().to_path_buf())
}

/// Percorsi dei worktree registrati, principale incluso, come
/// `git worktree list`: serve alla lettura, non alla loro gestione (le
/// mutazioni restano sulla CLI).
#[allow(dead_code)] // usata dai test e disponibile alle letture dei worktree
pub(crate) fn worktree_paths(path: &Path) -> Option<Vec<PathBuf>> {
    let repo = open(path)?;
    let mut paths = Vec::new();
    for entry in repo.worktrees_including_main().ok()? {
        let entry = entry.ok()?;
        paths.push(entry.workdir().map(Path::to_path_buf).unwrap_or_else(|| entry.git_dir().to_path_buf()));
    }
    Some(paths)
}

/// Radice del primo commit raggiungibile da HEAD, come il primo hash di
/// `rev-list --max-parents=0 HEAD`.
///
/// Con piu' radici (storie unite senza antenato comune) l'ordine di
/// `rev-list` non e' ricostruibile: si restituisce `None` e chi chiama usa la
/// CLI, cosi' l'identita' non cambia su quei repository.
pub(crate) fn root_commit(path: &Path) -> Option<String> {
    let repo = open(path)?;
    let head = repo.head_id().ok()?;
    let mut roots = Vec::new();
    for info in head.ancestors().all().ok()? {
        let info = info.ok()?;
        if info.parent_ids.is_empty() {
            roots.push(info.id.to_string());
            if roots.len() > 1 {
                return None;
            }
        }
    }
    roots.pop()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn git(dir: &Path, args: &[&str]) -> String {
        let mut cmd = Command::new("git");
        cmd.current_dir(dir).args(args).env("GIT_OPTIONAL_LOCKS", "0");
        crate::git_env::sanitize(&mut cmd);
        let out = cmd.output().expect("git");
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn git_ok(dir: &Path, args: &[&str]) -> bool {
        let mut cmd = Command::new("git");
        cmd.current_dir(dir).args(args).env("GIT_OPTIONAL_LOCKS", "0");
        crate::git_env::sanitize(&mut cmd);
        cmd.output()
            .map(|out| out.status.success())
            .unwrap_or(false)
    }

    fn init_repo(root: &Path) {
        std::fs::create_dir_all(root).unwrap();
        assert!(git_ok(root, &["init", "-q", "--initial-branch=main"]));
        std::fs::write(root.join("a.txt"), "uno\n").unwrap();
        assert!(git_ok(root, &["add", "a.txt"]));
        assert!(git_ok(
            root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "primo"]
        ));
    }

    fn cli_heads(dir: &Path) -> Vec<(String, String)> {
        let raw = git(dir, &["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"]);
        let mut heads: Vec<(String, String)> = raw
            .lines()
            .filter_map(|line| {
                let (commit, name) = line.split_once(' ')?;
                Some((name.strip_prefix("refs/heads/")?.to_owned(), commit.to_owned()))
            })
            .collect();
        heads.sort_by(|a, b| a.0.cmp(&b.0));
        heads
    }

    /// PF-G4: la lettura in processo deve dare lo stesso risultato della CLI
    /// sugli stessi repository di prova, altrimenti il ripiego deve scattare.
    #[test]
    fn gix_e_cli_danno_le_stesse_cime() {
        let root = std::env::temp_dir().join(format!("git-read-heads-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        // Branch con maiuscole (R-MI-35) e branch impacchettate. Un secondo
        // branch `feature` non si crea su un filesystem che ignora la cassa:
        // la differenza di cassa vive fra macchine diverse.
        assert!(git_ok(&root, &["branch", "Feature"]));
        assert!(git_ok(&root, &["branch", "altro"]));
        assert!(git_ok(&root, &["pack-refs", "--all"]));
        assert_eq!(local_heads(&root).expect("gix"), cli_heads(&root));

        // Un worktree collegato ha le stesse cime della copia principale.
        let lane = std::env::temp_dir().join(format!("git-read-lane-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&lane);
        assert!(git_ok(&root, &["worktree", "add", "-q", lane.to_str().unwrap(), "-b", "lane"]));
        assert_eq!(local_heads(&lane).expect("gix worktree"), cli_heads(&root));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&lane);
    }

    /// Identita' e cartella comune: stessa risposta della CLI, worktree
    /// compreso (dove `.git` e' un file).
    #[test]
    fn gix_e_cli_danno_la_stessa_identita_e_cartella_comune() {
        let root = std::env::temp_dir().join(format!("git-read-ident-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        assert!(git_ok(&root, &["remote", "add", "origin", "https://github.com/Owner/Repo.git"]));

        assert_eq!(remote_url(&root, "origin").flatten().as_deref(), Some("https://github.com/Owner/Repo.git"));
        assert_eq!(Some("main".to_string()), head_branch(&root));
        assert_eq!(Some(false), is_shallow(&root));
        assert_eq!(Some(true), is_inside_work_tree(&root));
        let rest = git(&root, &["rev-parse", "--path-format=absolute", "--git-common-dir"]);
        assert_eq!(
            Some(PathBuf::from(&rest).canonicalize().unwrap()),
            common_dir(&root).map(|dir| dir.canonicalize().unwrap())
        );
        assert_eq!(Some(git(&root, &["rev-list", "--max-parents=0", "HEAD"])), root_commit(&root));

        let lane = std::env::temp_dir().join(format!("git-read-ident-lane-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&lane);
        assert!(git_ok(&root, &["worktree", "add", "-q", lane.to_str().unwrap(), "-b", "lane"]));
        assert_eq!(
            common_dir(&root).map(|dir| dir.canonicalize().unwrap()),
            common_dir(&lane).map(|dir| dir.canonicalize().unwrap()),
            "worktree: stessa cartella comune"
        );
        assert_eq!(Some("lane".to_string()), head_branch(&lane));
        // Elenco dei worktree come `git worktree list`: principale piu' corsia.
        let paths = worktree_paths(&root).expect("gix worktrees");
        let canonical = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        assert!(paths.iter().any(|path| canonical(path) == canonical(&root)));
        assert!(paths.iter().any(|path| canonical(path) == canonical(&lane)));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&lane);
    }

    /// PERF-020: le letture in processo che l'overview usa al posto dei
    /// processi git danno lo stesso risultato della CLI.
    #[test]
    fn gix_e_cli_danno_gli_stessi_dati_di_overview() {
        let root = std::env::temp_dir().join(format!("git-read-overview-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        std::fs::create_dir_all(root.join("sub")).unwrap();
        assert!(git_ok(&root, &["config", "user.email", "prova@example.com"]));
        assert!(git_ok(&root, &["remote", "add", "origin", "https://example.invalid/org/repo.git"]));
        assert!(git_ok(&root, &["update-ref", "refs/remotes/origin/main", "HEAD"]));
        assert!(git_ok(&root, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]));

        let toplevel = git(&root, &["rev-parse", "--show-toplevel"]);
        assert_eq!(
            work_tree_root(&root).map(|path| path.to_string_lossy().to_string()),
            Some(toplevel.clone())
        );
        assert_eq!(
            work_tree_root(&root.join("sub")).map(|path| path.to_string_lossy().to_string()),
            Some(toplevel),
            "sottocartella"
        );
        assert_eq!(Some(true), has_head(&root));
        assert_eq!(Some(Some("main".to_string())), current_branch(&root));
        assert_eq!(
            Some(Some("refs/heads/main".to_string())),
            symbolic_ref(&root, "HEAD")
        );
        assert_eq!(
            Some(Some("refs/remotes/origin/main".to_string())),
            symbolic_ref(&root, "refs/remotes/origin/HEAD")
        );
        assert_eq!(Some(None), symbolic_ref(&root, "refs/remotes/origin/mancante"));
        assert_eq!(Some(Some("prova@example.com".to_string())), user_email(&root));

        assert!(git_ok(&root, &["checkout", "-q", "--detach", "HEAD"]));
        assert_eq!(Some(None), current_branch(&root));
        assert_eq!(Some(true), has_head(&root));

        let empty = std::env::temp_dir().join(format!("git-read-empty-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&empty);
        std::fs::create_dir_all(&empty).unwrap();
        assert!(git_ok(&empty, &["init", "-q", "--initial-branch=main"]));
        assert_eq!(Some(false), has_head(&empty));
        assert_eq!(Some(Some("main".to_string())), current_branch(&empty));

        let plain = std::env::temp_dir().join(format!("git-read-plain-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&plain);
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(None, work_tree_root(&plain));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&empty);
        let _ = std::fs::remove_dir_all(&plain);
    }

    /// PF-G4: differenziale su un merge in corso (MERGE_HEAD) e su un
    /// sottomodulo (dove `.git` e' un file che punta in `.git/modules`).
    #[test]
    fn gix_e_cli_equivalenti_su_merge_e_sottomodulo() {
        let root = std::env::temp_dir().join(format!("git-read-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        assert!(git_ok(&root, &["checkout", "-q", "-b", "ramo"]));
        std::fs::write(root.join("a.txt"), "ramo\n").unwrap();
        assert!(git_ok(&root, &["add", "a.txt"]));
        assert!(git_ok(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "ramo"]
        ));
        assert!(git_ok(&root, &["checkout", "-q", "main"]));
        std::fs::write(root.join("a.txt"), "principale\n").unwrap();
        assert!(git_ok(&root, &["add", "a.txt"]));
        assert!(git_ok(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "principale"]
        ));
        let mut merge_cmd = Command::new("git");
        merge_cmd
            .current_dir(&root)
            .args(["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "merge", "--no-edit", "ramo"]);
        crate::git_env::sanitize(&mut merge_cmd);
        let merge = merge_cmd.output().unwrap();
        assert_eq!(
            merge.status.code(), Some(1),
            "merge in conflitto: {}", String::from_utf8_lossy(&merge.stderr)
        );
        assert!(root.join(".git/MERGE_HEAD").is_file());

        // In merge la cima e la cartella comune restano quelle di git.
        assert_eq!(local_heads(&root).expect("gix"), cli_heads(&root));
        assert_eq!(Some(git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])), head_branch(&root));
        assert_eq!(
            Some(PathBuf::from(git(&root, &["rev-parse", "--path-format=absolute", "--git-common-dir"])).canonicalize().unwrap()),
            common_dir(&root).map(|dir| dir.canonicalize().unwrap())
        );
        assert!(git_ok(&root, &["merge", "--abort"]));

        // Sottomodulo: `.git` e' un file, la cartella comune e' quella module.
        let sub = std::env::temp_dir().join(format!("git-read-submodule-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&sub);
        init_repo(&sub);
        std::fs::write(root.join("modulo.txt"), "x\n").unwrap();
        assert!(git_ok(&root, &["add", "modulo.txt"]));
        assert!(git_ok(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "modulo"]
        ));
        assert!(git_ok(
            &root,
            &[
                "-c", "protocol.file.allow=always",
                "submodule", "add", "-q", sub.to_str().unwrap(), "sottomodulo"
            ]
        ));
        let nested = root.join("sottomodulo");
        assert!(nested.join(".git").is_file(), "il sottomodulo ha un .git file");
        assert_eq!(local_heads(&nested).expect("gix submodule"), cli_heads(&sub));
        assert_eq!(Some(true), is_inside_work_tree(&nested));
        assert_eq!(
            Some(PathBuf::from(git(&nested, &["rev-parse", "--path-format=absolute", "--git-common-dir"])).canonicalize().unwrap().to_string_lossy().to_string()),
            common_dir(&nested).map(|dir| dir.canonicalize().unwrap().to_string_lossy().to_string())
        );

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&sub);
    }

    /// Cime per la negoziazione (PF-G4): stess'insieme della CLI, deduplicate,
    /// su branch, remoti, rif di Studio e tag.
    #[test]
    fn cime_per_la_negoziazione_come_for_each_ref() {
        let root = std::env::temp_dir().join(format!("git-read-tips-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        assert!(git_ok(&root, &["branch", "laterale"]));
        assert!(git_ok(&root, &["tag", "v1"]));
        let head = git(&root, &["rev-parse", "HEAD"]);
        assert!(git_ok(&root, &["update-ref", "refs/remotes/origin/main", &head]));
        assert!(git_ok(&root, &["update-ref", "refs/studio/mac/heads/main", &head]));

        let expected: std::collections::HashSet<String> = git(
            &root,
            &["for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes", "refs/studio", "refs/tags"],
        )
        .lines()
        .filter(|sha| !sha.is_empty())
        .map(str::to_owned)
        .collect();
        let actual: std::collections::HashSet<String> = local_tips(&root, 2000).expect("gix tips").into_iter().collect();
        assert_eq!(actual, expected);
        assert_eq!(local_tips(&root, 1).expect("tetto").len(), 1);

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Clone shallow: gix deve dire shallow come `rev-parse`.
    #[test]
    fn gix_riconosce_il_clone_shallow() {
        let origin = std::env::temp_dir().join(format!("git-read-shallow-src-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&origin);
        init_repo(&origin);
        std::fs::write(origin.join("a.txt"), "due\n").unwrap();
        assert!(git_ok(&origin, &["add", "a.txt"]));
        assert!(git_ok(
            &origin,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "secondo"]
        ));

        let clone = std::env::temp_dir().join(format!("git-read-shallow-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&clone);
        // `file://` forza il trasporto vero: un clone locale userebbe i
        // collegamenti e ignorerebbe `--depth`, senza creare `shallow`.
        let url = format!("file://{}", origin.display());
        assert!(git_ok(&origin, &["clone", "-q", "--depth=1", &url, clone.to_str().unwrap()]));
        assert!(clone.join(".git/shallow").is_file(), "il clone di prova e' shallow");
        assert_eq!(Some(true), is_shallow(&clone));

        let _ = std::fs::remove_dir_all(&origin);
        let _ = std::fs::remove_dir_all(&clone);
    }
}
