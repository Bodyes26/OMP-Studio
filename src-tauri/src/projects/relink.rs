//! Ricollegamento di un progetto spostato (R-MI-100).
//!
//! Solo lettura: cerca possibili cartelle di progetto tra le cartelle gia'
//! note a Studio e le radici indicate dall'utente, e riporta l'identita' git
//! di ciascuna (repository, primo commit, ramo, commit corrente). Non scrive
//! nel repository, non tocca le sessioni di omp e non contatta altre macchine:
//! il confronto con l'identita' attesa e la conferma vivono nella finestra.

use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;

/// Profondita' massima sotto una radice indicata.
const MAX_DEPTH: usize = 4;
/// Tetto complessivo di cartelle visitate in una ricerca.
const MAX_ENTRIES: usize = 8000;

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".cache",
    ".svelte-kit",
    ".next",
    ".nuxt",
    ".idea",
    ".vs",
    "bin",
    "obj",
    "packages",
    "Library",
    "AppData",
];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelinkCandidate {
    pub path: String,
    pub name: String,
    pub repo_slug: Option<String>,
    pub root_commit: Option<String>,
    pub branch: Option<String>,
    pub head_commit: Option<String>,
    pub source: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelinkScan {
    pub candidates: Vec<RelinkCandidate>,
    pub scanned: usize,
    pub truncated: bool,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct RelinkScanRequest {
    #[serde(default)]
    pub known_folders: Vec<String>,
    #[serde(default)]
    pub roots: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPathCheck {
    pub path: String,
    pub exists: bool,
    pub is_dir: bool,
}

/// Vero se `path` e' la radice di un repository git (cartella o worktree).
fn is_repo_dir(path: &Path) -> bool {
    fs::symlink_metadata(path.join(".git")).is_ok()
}

fn normalize_key(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase()
}

fn git_text(root: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = crate::git_env::command(root);
    cmd.args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

fn branch_of(root: &Path) -> Option<String> {
    let name = git_text(root, &["symbolic-ref", "--short", "-q", "HEAD"])
        .or_else(|| git_text(root, &["rev-parse", "--abbrev-ref", "HEAD"]))?;
    if name == "HEAD" || name.eq_ignore_ascii_case("(detached)") {
        None
    } else {
        Some(name)
    }
}

fn probe_candidate(path: &Path, source: &str) -> Option<RelinkCandidate> {
    if !path.is_dir() || !is_repo_dir(path) {
        return None;
    }
    let (repo_slug, root_commit) = crate::git_state::identity(path);
    let branch = branch_of(path);
    let head_commit = git_text(path, &["rev-parse", "--verify", "HEAD"]);
    if repo_slug.is_none() && root_commit.is_none() && head_commit.is_none() {
        return None;
    }
    let display = crate::projects::browse::display_path(path);
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| display.clone());
    Some(RelinkCandidate {
        path: display,
        name,
        repo_slug,
        root_commit,
        branch,
        head_commit,
        source: source.to_string(),
    })
}

fn add_candidate(
    dir: &Path,
    source: &str,
    seen: &mut HashSet<String>,
    out: &mut Vec<RelinkCandidate>,
) {
    let canonical = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let key = normalize_key(&canonical);
    if !seen.insert(key) {
        return;
    }
    if let Some(candidate) = probe_candidate(&canonical, source) {
        out.push(candidate);
    }
}

fn scan_relink_blocking(request: RelinkScanRequest) -> RelinkScan {
    let mut seen = HashSet::new();
    let mut candidates = Vec::new();

    for folder in request.known_folders {
        let trimmed = folder.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        if path.is_dir() && is_repo_dir(&path) {
            add_candidate(&path, "known", &mut seen, &mut candidates);
        }
    }

    let mut scanned = 0usize;
    let mut truncated = false;

    'roots: for root_text in request.roots {
        let trimmed = root_text.trim();
        if trimmed.is_empty() {
            continue;
        }
        let root = PathBuf::from(trimmed);
        if !root.is_dir() {
            continue;
        }
        let root = fs::canonicalize(&root).unwrap_or(root);
        if is_repo_dir(&root) {
            scanned = scanned.saturating_add(1);
            add_candidate(&root, "root", &mut seen, &mut candidates);
            continue;
        }
        let mut visited = HashSet::new();
        visited.insert(normalize_key(&root));
        let mut queue = VecDeque::new();
        queue.push_back((root, 0usize));
        while let Some((dir, depth)) = queue.pop_front() {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                if scanned >= MAX_ENTRIES {
                    truncated = true;
                    break 'roots;
                }
                let Ok(file_type) = entry.file_type() else {
                    continue;
                };
                // I collegamenti simbolici non si seguono: un ciclo o una
                // cartella di sistema non deve entrare nella ricerca.
                if file_type.is_symlink() || !file_type.is_dir() {
                    continue;
                }
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with('.') || SKIP_DIRS.iter().any(|skip| skip.eq_ignore_ascii_case(name.as_ref())) {
                    continue;
                }
                let child = entry.path();
                scanned = scanned.saturating_add(1);
                if is_repo_dir(&child) {
                    add_candidate(&child, "root", &mut seen, &mut candidates);
                    continue;
                }
                if depth + 1 >= MAX_DEPTH {
                    continue;
                }
                let Ok(canonical) = fs::canonicalize(&child) else {
                    continue;
                };
                if visited.insert(normalize_key(&canonical)) {
                    queue.push_back((canonical, depth + 1));
                }
            }
        }
    }

    RelinkScan {
        candidates,
        scanned,
        truncated,
    }
}

/// Cerca candidati di ricollegamento (R-MI-100) soltanto nelle cartelle note
/// e sotto le radici indicate. Sola lettura, nessuna scrittura sul disco.
#[tauri::command]
pub async fn project_relink_scan(request: RelinkScanRequest) -> Result<RelinkScan, String> {
    tokio::task::spawn_blocking(move || scan_relink_blocking(request))
        .await
        .map_err(|error| format!("project_relink_scan: {error}"))
}

/// Verifica in sola lettura quali percorsi locali esistono ancora, per la UI
/// dei progetti mancanti (R-MI-100).
#[tauri::command]
pub async fn project_paths_check(paths: Vec<String>) -> Result<Vec<ProjectPathCheck>, String> {
    tokio::task::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|path| {
                let trimmed = path.trim();
                let target = Path::new(trimmed);
                match fs::metadata(target) {
                    Ok(meta) => ProjectPathCheck {
                        path: path.clone(),
                        exists: true,
                        is_dir: meta.is_dir(),
                    },
                    Err(_) => ProjectPathCheck {
                        path: path.clone(),
                        exists: false,
                        is_dir: false,
                    },
                }
            })
            .collect()
    })
    .await
    .map_err(|error| format!("project_paths_check: {error}"))
}

#[cfg(test)]
mod tests {
    use super::{project_paths_check, scan_relink_blocking, RelinkScanRequest};

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "omp-studio-relink-{}-{}-{}",
            label,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn git(dir: &std::path::Path, args: &[&str]) -> String {
        let mut cmd = crate::git_env::command(dir);
        cmd.args(args)
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("LC_ALL", "C")
            .stdin(std::process::Stdio::null());
        let out = cmd.output().unwrap();
        assert!(
            out.status.success(),
            "git {:?} fallito: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn init_repo(dir: &std::path::Path) -> (String, String) {
        std::fs::create_dir_all(dir).unwrap();
        git(dir, &["init", "-q"]);
        git(dir, &["symbolic-ref", "HEAD", "refs/heads/main"]);
        std::fs::write(dir.join("file.txt"), "contenuto\n").unwrap();
        git(dir, &["add", "file.txt"]);
        git(
            dir,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-q",
                "-m",
                "primo",
            ],
        );
        let head = git(dir, &["rev-parse", "HEAD"]);
        (head, "main".to_string())
    }

    #[test]
    fn cerca_solo_tra_cartelle_note_e_radici_indicate() {
        let base = temp_dir("scope");
        let known = base.join("known-repo");
        let root = base.join("radice");
        let nested = root.join("uno").join("due").join("repo");
        let sibling = base.join("fuori").join("altro-repo");
        init_repo(&known);
        init_repo(&nested);
        init_repo(&sibling);
        std::fs::create_dir_all(root.join(".nascosta")).unwrap();
        init_repo(&root.join(".nascosta").join("repo"));
        std::fs::create_dir_all(root.join("node_modules")).unwrap();
        init_repo(&root.join("node_modules").join("repo"));

        let scan = scan_relink_blocking(RelinkScanRequest {
            known_folders: vec![known.to_string_lossy().to_string()],
            roots: vec![root.to_string_lossy().to_string()],
        });
        let paths: Vec<String> = scan.candidates.iter().map(|c| c.path.clone()).collect();
        assert!(paths.iter().any(|p| p.ends_with("/known-repo")), "{paths:?}");
        assert!(paths.iter().any(|p| p.ends_with("/uno/due/repo")), "{paths:?}");
        assert!(!paths.iter().any(|p| p.ends_with("/altro-repo")), "fuori dalle radici: {paths:?}");
        assert!(!paths.iter().any(|p| p.contains(".nascosta")), "cartelle nascoste: {paths:?}");
        assert!(!paths.iter().any(|p| p.contains("node_modules")), "cartelle ignorate: {paths:?}");
        assert_eq!(scan.scanned > 0, true);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn oltre_la_profondita_massima_non_cerca() {
        let base = temp_dir("depth");
        let root = base.join("radice");
        let deep = root.join("a").join("b").join("c").join("d").join("e").join("repo");
        init_repo(&deep);
        let scan = scan_relink_blocking(RelinkScanRequest {
            known_folders: vec![],
            roots: vec![root.to_string_lossy().to_string()],
        });
        assert!(scan.candidates.is_empty(), "troppo in profondita': {:?}", scan.candidates);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn riporta_identita_ramo_e_commit_senza_modificare_il_repository() {
        let base = temp_dir("identity");
        let repo = base.join("repo");
        let (head, branch) = init_repo(&repo);
        git(&repo, &["remote", "add", "origin", "https://github.com/Bodyes26/OMP-Studio.git"]);
        let before = git(&repo, &["status", "--porcelain"]);
        let scan = scan_relink_blocking(RelinkScanRequest {
            known_folders: vec![repo.to_string_lossy().to_string()],
            roots: vec![],
        });
        let candidate = scan.candidates.first().expect("candidato trovato");
        assert_eq!(candidate.repo_slug.as_deref(), Some("bodyes26/omp-studio"));
        assert_eq!(candidate.root_commit.as_deref(), Some(head.as_str()));
        assert_eq!(candidate.head_commit.as_deref(), Some(head.as_str()));
        assert_eq!(candidate.branch.as_deref(), Some(branch.as_str()));
        // Nessuna scrittura: niente `.omp`, niente modifiche, HEAD invariato.
        assert!(!repo.join(".omp").exists(), "la ricerca non deve creare cartelle");
        assert_eq!(git(&repo, &["status", "--porcelain"]), before);
        assert_eq!(git(&repo, &["rev-parse", "HEAD"]), head);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn due_cloni_hanno_la_stessa_identita_ma_il_commit_distingue_le_copie() {
        let base = temp_dir("clones");
        let prima = base.join("prima");
        let seconda = base.join("seconda");
        init_repo(&prima);
        git(&base, &["clone", "-q", prima.to_string_lossy().as_ref(), seconda.to_string_lossy().as_ref()]);
        let a = scan_relink_blocking(RelinkScanRequest {
            known_folders: vec![prima.to_string_lossy().to_string()],
            roots: vec![],
        });
        let b = scan_relink_blocking(RelinkScanRequest {
            known_folders: vec![seconda.to_string_lossy().to_string()],
            roots: vec![],
        });
        let a = a.candidates.first().unwrap();
        let b = b.candidates.first().unwrap();
        assert_eq!(a.root_commit, b.root_commit);
        assert_eq!(a.head_commit, b.head_commit);
        // Nuovo commit solo nel secondo clone: stesso repository, commit diverso.
        std::fs::write(seconda.join("altro.txt"), "x\n").unwrap();
        git(&seconda, &["add", "altro.txt"]);
        git(
            &seconda,
            &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "secondo"],
        );
        let c = scan_relink_blocking(RelinkScanRequest {
            known_folders: vec![seconda.to_string_lossy().to_string()],
            roots: vec![],
        });
        let c = c.candidates.first().unwrap();
        assert_ne!(a.head_commit, c.head_commit);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn controllo_esistenza_solo_lettura() {
        let base = temp_dir("check");
        let exists = base.join("presente");
        std::fs::create_dir_all(&exists).unwrap();
        let missing = base.join("mancante");
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let checks = runtime
            .block_on(project_paths_check(vec![
                exists.to_string_lossy().to_string(),
                missing.to_string_lossy().to_string(),
            ]))
            .unwrap();
        assert_eq!(checks.len(), 2);
        assert!(checks[0].exists && checks[0].is_dir);
        assert!(!checks[1].exists && !checks[1].is_dir);
        let _ = std::fs::remove_dir_all(&base);
    }
}
