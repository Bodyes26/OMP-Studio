use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

use super::auth::{
    capture_with_timeout, find_authorized_gh_binary, get_saved_token, run_blocking, GIT_GH_TIMEOUT,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedGithubRemote {
    pub folder_name: String,
    pub path: String,
    pub repo_owner: String,
    pub repo_name: String,
    pub full_name: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubRemoteRepo {
    pub name: String,
    pub full_name: String,
    pub is_private: bool,
    pub description: Option<String>,
    pub url: String,
    pub ssh_url: Option<String>,
    pub default_branch: String,
    pub updated_at: String,
}

/// Estrae owner e nome repo da un URL GitHub (HTTPS o SSH).
pub fn parse_github_url(url: &str) -> Option<(String, String)> {
    let trimmed = url.trim().trim_end_matches(".git");
    // Formato SSH: git@github.com:owner/repo
    if let Some(idx) = trimmed.find("github.com:") {
        let path = &trimmed[idx + 11..];
        let mut parts = path.split('/');
        let owner = parts.next()?.trim();
        let repo = parts.next()?.trim();
        if !owner.is_empty() && !repo.is_empty() {
            return Some((owner.to_string(), repo.to_string()));
        }
    }
    // Formato HTTPS/SSH URL: https://github.com/owner/repo o ssh://git@github.com/owner/repo
    if let Some(idx) = trimmed.find("github.com/") {
        let path = &trimmed[idx + 11..];
        let mut parts = path.split('/');
        let owner = parts.next()?.trim();
        let repo = parts.next()?.trim();
        if !owner.is_empty() && !repo.is_empty() {
            return Some((owner.to_string(), repo.to_string()));
        }
    }
    None
}

/// Legge il remote "origin" da un file config Git.
fn read_remote_origin(git_config_path: &Path) -> Option<String> {
    let content = std::fs::read_to_string(git_config_path).ok()?;
    let mut in_remote_origin = false;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            in_remote_origin = trimmed.eq_ignore_ascii_case("[remote \"origin\"]");
            continue;
        }
        if in_remote_origin && trimmed.starts_with("url =") {
            let val = trimmed[5..].trim();
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

/// Rileva i repository collegati a GitHub scansionando le cartelle in `project_root`.
#[tauri::command]
pub async fn project_detect_github_remotes(
    project_root: String,
) -> Result<Vec<DetectedGithubRemote>, String> {
    tokio::task::spawn_blocking(move || {
        let root = PathBuf::from(&project_root);
        if !root.is_dir() {
            return Ok(Vec::new());
        }

        let entries = std::fs::read_dir(&root).map_err(|e| {
            crate::tr!(
                format!("Lettura cartella radice: {e}"),
                format!("Reading the root folder: {e}")
            )
        })?;

        let mut results = Vec::new();

        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let folder_name = entry.file_name().to_string_lossy().to_string();
            if folder_name.starts_with('.') {
                continue;
            }

            let git_dir = path.join(".git");
            let config_path = if git_dir.is_dir() {
                git_dir.join("config")
            } else if git_dir.is_file() {
                // Possibile worktree: legge 'gitdir: <path>'
                if let Ok(content) = std::fs::read_to_string(&git_dir) {
                    let trimmed = content.trim();
                    if let Some(rest) = trimmed.strip_prefix("gitdir:") {
                        let target = PathBuf::from(rest.trim());
                        let resolved = if target.is_absolute() {
                            target
                        } else {
                            path.join(target)
                        };
                        // La gitdir di un worktree non ha `config`: sta in quella comune.
                        match std::fs::read_to_string(resolved.join("commondir")) {
                            Ok(common) => resolved.join(common.trim()).join("config"),
                            Err(_) => resolved.join("config"),
                        }
                    } else {
                        continue;
                    }
                } else {
                    continue;
                }
            } else {
                continue;
            };

            if let Some(remote_url) = read_remote_origin(&config_path) {
                if let Some((owner, repo)) = parse_github_url(&remote_url) {
                    results.push(DetectedGithubRemote {
                        folder_name,
                        path: path.to_string_lossy().to_string(),
                        repo_owner: owner.clone(),
                        repo_name: repo.clone(),
                        full_name: format!("{owner}/{repo}"),
                        url: remote_url,
                    });
                }
            }
        }

        Ok(results)
    })
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Rilevamento dei remote interrotto: {e}"),
            format!("Remote detection interrupted: {e}")
        )
    })?
}

#[derive(Deserialize)]
struct GhCliRepo {
    name: String,
    #[serde(rename = "nameWithOwner")]
    name_with_owner: String,
    #[serde(rename = "isPrivate")]
    is_private: bool,
    description: Option<String>,
    url: String,
    #[serde(rename = "sshUrl")]
    ssh_url: Option<String>,
    #[serde(rename = "defaultBranchRef")]
    default_branch_ref: Option<GhBranchRef>,
    #[serde(rename = "updatedAt")]
    updated_at: Option<String>,
}

#[derive(Deserialize)]
struct GhBranchRef {
    name: String,
}

#[derive(Deserialize)]
struct GhApiRepo {
    name: String,
    full_name: String,
    private: bool,
    description: Option<String>,
    html_url: String,
    ssh_url: Option<String>,
    default_branch: Option<String>,
    updated_at: Option<String>,
}

/// Recupera l'elenco dei repository GitHub dell'utente.
#[tauri::command]
pub async fn github_list_remote_repos(limit: Option<u32>) -> Result<Vec<GithubRemoteRepo>, String> {
    let lim = limit.unwrap_or(100);

    // 1. Prova con gh CLI se disponibile (processo esterno: fuori dal runtime async)
    let from_gh = run_blocking(move || -> Option<Vec<GithubRemoteRepo>> {
        let gh_path = find_authorized_gh_binary()?;
        let mut cmd = Command::new(&gh_path);
        cmd.args([
            "repo",
            "list",
            "--limit",
            &lim.to_string(),
            "--json",
            "name,nameWithOwner,isPrivate,description,url,sshUrl,defaultBranchRef,updatedAt",
        ]);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT).ok()??;
        if !out.status.success() {
            return None;
        }
        let items = serde_json::from_slice::<Vec<GhCliRepo>>(&out.stdout).ok()?;
        Some(
            items
                .into_iter()
                .map(|r| GithubRemoteRepo {
                    name: r.name,
                    full_name: r.name_with_owner,
                    is_private: r.is_private,
                    description: r.description,
                    url: r.url,
                    ssh_url: r.ssh_url,
                    default_branch: r
                        .default_branch_ref
                        .map(|b| b.name)
                        .unwrap_or_else(|| "main".to_string()),
                    updated_at: r.updated_at.unwrap_or_default(),
                })
                .collect(),
        )
    })
    .await?;
    if let Some(mapped) = from_gh {
        return Ok(mapped);
    }

    // 2. Se gh CLI non ha risposto o non è presente, prova con token PAT salvato
    if let Some(token) = get_saved_token() {
        let client = reqwest::Client::builder()
            .user_agent("OMP-Studio")
            .build()
            .map_err(|e| e.to_string())?;

        let url = format!(
            "https://api.github.com/user/repos?per_page={}&sort=updated",
            lim.min(100)
        );
        let res = client
            .get(&url)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| {
                crate::tr!(
                    format!("Richiesta API GitHub fallita: {e}"),
                    format!("GitHub API request failed: {e}")
                )
            })?;

        if !res.status().is_success() {
            return Err(crate::tr!(
                format!("Errore API GitHub (HTTP {})", res.status()),
                format!("GitHub API error (HTTP {})", res.status())
            ));
        }

        let items: Vec<GhApiRepo> = res
            .json()
            .await
            .map_err(|e| {
                crate::tr!(
                    format!("Parsing risposta repository: {e}"),
                    format!("Parsing the repository response: {e}")
                )
            })?;

        let mapped = items
            .into_iter()
            .map(|r| GithubRemoteRepo {
                name: r.name,
                full_name: r.full_name,
                is_private: r.private,
                description: r.description,
                url: r.html_url,
                ssh_url: r.ssh_url,
                default_branch: r.default_branch.unwrap_or_else(|| "main".to_string()),
                updated_at: r.updated_at.unwrap_or_default(),
            })
            .collect();

        return Ok(mapped);
    }

    Err(crate::tr!(
        "Nessun account GitHub collegato (né GitHub CLI né Personal Access Token)",
        "No GitHub account connected (neither GitHub CLI nor a Personal Access Token)"
    )
    .to_string())
}

/// Clone in corso, per poterlo annullare (RV-G9/D7).
///
/// La scadenza fissa di 120 secondi non c'e' piu': un repository grande o una
/// linea lenta venivano uccisi a meta', e la cartella parziale che restava
/// faceva fallire ogni tentativo successivo con «esiste già». Ora il clone
/// dura quanto serve e si interrompe solo su richiesta dell'utente; in ogni
/// caso di errore la cartella che abbiamo creato noi si toglie.
static CLONE_CANCELS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(Default::default);

fn clone_cancel_flag(target: &str) -> Arc<AtomicBool> {
    let mut map = CLONE_CANCELS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    Arc::clone(map.entry(target.to_owned()).or_default())
}

fn forget_clone_cancel(target: &str) {
    let mut map = CLONE_CANCELS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    map.remove(target);
}

/// Chiede di fermare il clone verso `target_path`. Se non c'e' nessun clone in
/// corso la richiesta non fa niente: il pulsante e' comparso per un clone che
/// nel frattempo e' finito.
#[tauri::command]
pub async fn github_cancel_clone(target_path: String) -> Result<(), String> {
    let map = CLONE_CANCELS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(flag) = map.get(&target_path) {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

/// Attende la fine di `git clone` controllando la richiesta di annullamento.
/// Nessuna scadenza: il processo e' locale e l'utente ha il pulsante.
fn wait_clone(child: &mut std::process::Child, cancel: &AtomicBool) -> Option<std::process::ExitStatus> {
    loop {
        if cancel.load(Ordering::Acquire) {
            return None;
        }
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(100)),
            Err(_) => return None,
        }
    }
}

/// Clona un repository GitHub remoto in locale.
#[tauri::command]
pub async fn github_clone_repo(repo_url: String, target_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let target = PathBuf::from(&target_path);
        if target.exists() {
            return Err(crate::tr!(
                format!("La cartella di destinazione '{}' esiste già.", target_path),
                format!("The destination folder '{}' already exists.", target_path)
            ));
        }

        let cancel = clone_cancel_flag(&target_path);
        let mut cmd = Command::new("git");
        // `--` impedisce che un URL che inizia con '-' venga letto come opzione di git.
        cmd.args(["clone", "--progress", "--", &repo_url, &target_path]);
        cmd.stdin(std::process::Stdio::null());
        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());
        crate::git_env::sanitize(&mut cmd);
        // G5: come per il fetch in background di `sync.rs`, il clone guida un
        // proprio gruppo di processi. All'annullamento si abbatte l'albero
        // intero: `git-upload-pack` (o un helper ssh) non resta vivo a tenere
        // aperti i tubi dopo che git e' stato ucciso.
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        let spawned = cmd.spawn();
        let mut child = match spawned {
            Ok(child) => child,
            Err(e) => {
                forget_clone_cancel(&target_path);
                return Err(crate::tr!(
                    format!("Avvio git clone fallito: {e}"),
                    format!("Starting git clone failed: {e}")
                ));
            }
        };
        // Le pipe si drenano su thread dedicati: un clone molto grande
        // riempirebbe il buffer e bloccherebbe il figlio.
        //
        // G5: dopo un annullamento la lettura ha un tetto. Se un nipote
        // sopravvive al gruppo (o un helper non si lascia uccidere), i tubi
        // restano aperti e `join` aspetterebbe per sempre: il pulsante
        // «Annulla» non tornerebbe mai.
        use std::io::Read;
        let mut stdout_pipe = child.stdout.take();
        let mut stderr_pipe = child.stderr.take();
        let (stdout_tx, stdout_rx) = std::sync::mpsc::channel();
        let (stderr_tx, stderr_rx) = std::sync::mpsc::channel();
        let _stdout_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(pipe) = stdout_pipe.as_mut() { let _ = pipe.read_to_end(&mut buf); }
            let _ = stdout_tx.send(buf);
        });
        let _stderr_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(pipe) = stderr_pipe.as_mut() { let _ = pipe.read_to_end(&mut buf); }
            let _ = stderr_tx.send(buf);
        });

        let pid = child.id();
        #[cfg(target_os = "windows")]
        let job = crate::process_tree::WindowsJob::create_for_process(pid).ok();
        let status = wait_clone(&mut child, &cancel);
        if status.is_none() {
            // Annullato (o attesa fallita): l'albero si abbatte, non solo git.
            #[cfg(target_os = "windows")]
            crate::process_tree::kill_process_tree(Some(pid), job.as_ref());
            #[cfg(not(target_os = "windows"))]
            crate::process_tree::kill_process_tree(Some(pid));
            let _ = child.kill();
            let _ = child.wait();
        }
        const DRAIN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);
        let stdout = stdout_rx.recv_timeout(DRAIN_TIMEOUT).unwrap_or_default();
        let stderr = stderr_rx.recv_timeout(DRAIN_TIMEOUT).unwrap_or_default();
        forget_clone_cancel(&target_path);

        // RV-G9: la cartella parziale non deve restare. Era assente prima del
        // clone (controllato sopra), quindi tutto cio' che c'e' li' e' nostro.
        let cleanup = |target: &Path| {
            if target.exists() {
                let _ = std::fs::remove_dir_all(target);
            }
        };

        let Some(status) = status else {
            cleanup(&target);
            return Err(crate::tr!(
                "Clonazione annullata.",
                "Clone cancelled."
            )
            .to_string());
        };
        if !status.success() {
            let stderr = String::from_utf8_lossy(&stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&stdout).trim().to_string();
            cleanup(&target);
            let text = if !stderr.is_empty() { stderr } else { stdout };
            return Err(crate::tr!(
                format!("Clonazione fallita: {text}"),
                format!("Clone failed: {text}")
            ));
        }

        Ok(target_path)
    })
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Clonazione interrotta: {e}"),
            format!("Clone interrupted: {e}")
        )
    })?
}

/// Nome di repository accettato da GitHub. Il controllo sta anche qui, e non solo
/// in `project_create_new`, perche' il comando e' invocabile direttamente: un nome
/// che inizia con '-' finirebbe letto da gh come opzione.
fn validate_github_repo_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err(crate::tr!(
            "Il nome del repository è obbligatorio.",
            "The repository name is required."
        )
        .to_string());
    }
    if name.len() > 100 {
        return Err(crate::tr!(
            "Il nome del repository è troppo lungo (max 100 caratteri).",
            "The repository name is too long (max 100 characters)."
        )
        .to_string());
    }
    if name.starts_with('-') {
        return Err(crate::tr!(
            "Il nome del repository non può iniziare con un trattino.",
            "The repository name cannot start with a hyphen."
        )
        .to_string());
    }
    if name == "." || name == ".." {
        return Err(crate::tr!(
            "Nome del repository non valido.",
            "Invalid repository name."
        )
        .to_string());
    }
    if !name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(crate::tr!(
            "Il nome del repository può contenere solo lettere, numeri, trattino, underscore e punto.",
            "The repository name may contain only letters, digits, hyphens, underscores and dots."
        )
        .to_string());
    }
    Ok(())
}

/// Esito di `gh repo create`: il repository creato oppure lo stderr di gh.
enum GhCreateOutcome {
    Created(Result<GithubRemoteRepo, String>),
    Failed(String),
}

/// Risposta costruita dai dati noti quando `gh repo view` non risponde: il repo
/// esiste gia', ripiegare sul PAT tenterebbe di crearlo una seconda volta.
fn repo_from_known_data(
    owner: &str,
    name: &str,
    description: Option<String>,
    is_private: bool,
) -> GithubRemoteRepo {
    GithubRemoteRepo {
        name: name.to_string(),
        full_name: format!("{owner}/{name}"),
        is_private,
        description: description.filter(|d| !d.trim().is_empty()),
        url: format!("https://github.com/{owner}/{name}"),
        ssh_url: Some(format!("git@github.com:{owner}/{name}.git")),
        default_branch: "main".to_string(),
        updated_at: String::new(),
    }
}

/// Owner del repo appena creato: gh stampa l'URL su stdout; in mancanza si chiede
/// il login dell'utente a gh.
fn created_repo_owner(gh_path: &Path, create_stdout: &str) -> Option<String> {
    if let Some((owner, _)) = create_stdout.split_whitespace().find_map(parse_github_url) {
        return Some(owner);
    }
    let mut cmd = Command::new(gh_path);
    cmd.args(["api", "user", "--jq", ".login"]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT).ok()??;
    if !out.status.success() {
        return None;
    }
    let login = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!login.is_empty()).then_some(login)
}

fn gh_create_repo(
    gh_path: &Path,
    name: &str,
    description: Option<String>,
    is_private: bool,
    auto_init: bool,
) -> GhCreateOutcome {
    let mut cmd = Command::new(gh_path);
    cmd.args(["repo", "create"]);
    if is_private {
        cmd.arg("--private");
    } else {
        cmd.arg("--public");
    }
    if let Some(desc) = &description {
        if !desc.trim().is_empty() {
            cmd.args(["--description", desc.trim()]);
        }
    }
    if auto_init {
        cmd.arg("--add-readme");
    }
    // Il nome dopo `--`: mai interpretabile come opzione.
    cmd.args(["--", name]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = match capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT) {
        Ok(Some(out)) => out,
        Ok(None) => {
            return GhCreateOutcome::Failed(crate::tr!(
                format!(
                    "gh repo create non ha risposto entro {} secondi",
                    GIT_GH_TIMEOUT.as_secs()
                ),
                format!(
                    "gh repo create did not answer within {} seconds",
                    GIT_GH_TIMEOUT.as_secs()
                )
            ))
        }
        Err(e) => {
            return GhCreateOutcome::Failed(crate::tr!(
                format!("Avvio gh repo create fallito: {e}"),
                format!("Starting gh repo create failed: {e}")
            ))
        }
    };
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let detail = if stderr.is_empty() { stdout } else { stderr };
        return GhCreateOutcome::Failed(if detail.is_empty() {
            crate::tr!("gh repo create non riuscito", "gh repo create failed").to_string()
        } else {
            detail
        });
    }

    // Da qui il repo esiste: qualunque cosa succeda non si passa piu' al PAT.
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let owner = created_repo_owner(gh_path, &stdout);
    let target = owner
        .as_ref()
        .map(|o| format!("{o}/{name}"))
        .unwrap_or_else(|| name.to_string());

    let mut info_cmd = Command::new(gh_path);
    info_cmd.args([
        "repo",
        "view",
        &target,
        "--json",
        "name,nameWithOwner,isPrivate,description,url,sshUrl,defaultBranchRef",
    ]);
    #[cfg(target_os = "windows")]
    info_cmd.creation_flags(CREATE_NO_WINDOW);

    if let Ok(Some(info_out)) = capture_with_timeout(&mut info_cmd, GIT_GH_TIMEOUT) {
        if info_out.status.success() {
            if let Ok(r) = serde_json::from_slice::<GhCliRepo>(&info_out.stdout) {
                return GhCreateOutcome::Created(Ok(GithubRemoteRepo {
                    name: r.name,
                    full_name: r.name_with_owner,
                    is_private: r.is_private,
                    description: r.description,
                    url: r.url,
                    ssh_url: r.ssh_url,
                    default_branch: r
                        .default_branch_ref
                        .map(|b| b.name)
                        .unwrap_or_else(|| "main".to_string()),
                    updated_at: String::new(),
                }));
            }
        }
    }

    GhCreateOutcome::Created(match owner {
        Some(owner) => Ok(repo_from_known_data(&owner, name, description, is_private)),
        None => Err(crate::tr!(
            format!(
                "Il repository '{name}' è stato creato su GitHub, ma non è stato possibile leggerne i dati. Collegalo manualmente."
            ),
            format!(
                "Repository '{name}' was created on GitHub, but its data could not be read. Link it manually."
            )
        )),
    })
}

/// Crea un nuovo repository su GitHub.
pub async fn github_create_repo(
    name: String,
    description: Option<String>,
    is_private: bool,
    auto_init: bool,
) -> Result<GithubRemoteRepo, String> {
    let name = name.trim().to_string();
    validate_github_repo_name(&name)?;

    // Prova prima con gh CLI (processi esterni: fuori dal runtime async)
    let gh_outcome = {
        let name = name.clone();
        let description = description.clone();
        run_blocking(move || {
            find_authorized_gh_binary()
                .map(|gh_path| gh_create_repo(&gh_path, &name, description, is_private, auto_init))
        })
        .await?
    };
    let gh_error = match gh_outcome {
        Some(GhCreateOutcome::Created(result)) => return result,
        Some(GhCreateOutcome::Failed(stderr)) => Some(stderr),
        None => None,
    };

    // Fallback con token PAT (solo se gh manca o non ha creato nulla)
    let Some(token) = get_saved_token() else {
        return Err(match gh_error {
            Some(stderr) => crate::tr!(
                format!("Creazione del repository con GitHub CLI non riuscita: {stderr}"),
                format!("Creating the repository with the GitHub CLI failed: {stderr}")
            ),
            None => crate::tr!(
                "Impossibile creare il repository: nessun account GitHub collegato.",
                "Cannot create the repository: no GitHub account connected."
            )
            .to_string(),
        });
    };
    let with_gh_error = |message: String| match &gh_error {
        Some(stderr) => format!("{message}\nGitHub CLI: {stderr}"),
        None => message,
    };

    let client = reqwest::Client::builder()
        .user_agent("OMP-Studio")
        .build()
        .map_err(|e| e.to_string())?;

    let body = serde_json::json!({
        "name": name,
        "description": description.unwrap_or_default(),
        "private": is_private,
        "auto_init": auto_init,
    });

    let res = client
        .post("https://api.github.com/user/repos")
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            with_gh_error(crate::tr!(
                format!("Richiesta creazione repo GitHub fallita: {e}"),
                format!("GitHub repo creation request failed: {e}")
            ))
        })?;

    if !res.status().is_success() {
        let status = res.status();
        let detail = res
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| {
                v.get("message")
                    .and_then(|m| m.as_str())
                    .map(str::to_string)
            })
            .unwrap_or_default();
        return Err(with_gh_error(if detail.is_empty() {
            crate::tr!(
                format!("Creazione repo fallita (HTTP {status})"),
                format!("Repo creation failed (HTTP {status})")
            )
        } else {
            crate::tr!(
                format!("Creazione repo fallita (HTTP {status}): {detail}"),
                format!("Repo creation failed (HTTP {status}): {detail}")
            )
        }));
    }

    let r: GhApiRepo = res
        .json()
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Parsing risposta creazione: {e}"),
                format!("Parsing the creation response: {e}")
            )
        })?;

    Ok(GithubRemoteRepo {
        name: r.name,
        full_name: r.full_name,
        is_private: r.private,
        description: r.description,
        url: r.html_url,
        ssh_url: r.ssh_url,
        default_branch: r.default_branch.unwrap_or_else(|| "main".to_string()),
        updated_at: r.updated_at.unwrap_or_default(),
    })
}

/// Valida il nome di una nuova cartella progetto (e, se serve, di un repo GitHub).
fn validate_new_project_name(name: &str, for_github: bool) -> Result<(), String> {
    if name.is_empty() {
        return Err(crate::tr!(
            "Il nome del progetto è obbligatorio.",
            "The project name is required."
        )
        .to_string());
    }
    if name.len() > 100 {
        return Err(crate::tr!(
            "Il nome del progetto è troppo lungo (max 100 caratteri).",
            "The project name is too long (max 100 characters)."
        )
        .to_string());
    }
    if name == "." || name == ".." || name.starts_with('.') {
        return Err(crate::tr!(
            "Il nome non può iniziare con un punto.",
            "The name cannot start with a dot."
        )
        .to_string());
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Err(crate::tr!(
            "Il nome non può finire con punto o spazio.",
            "The name cannot end with a dot or a space."
        )
        .to_string());
    }
    if name.chars().any(|c| {
        matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()
    }) {
        return Err(crate::tr!(
            "Il nome contiene caratteri non validi per una cartella.",
            "The name contains characters that are not valid for a folder."
        )
        .to_string());
    }
    if for_github && name.starts_with('-') {
        return Err(crate::tr!(
            "Per GitHub il nome non può iniziare con un trattino.",
            "For GitHub the name cannot start with a hyphen."
        )
        .to_string());
    }
    if for_github
        && !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(crate::tr!(
            "Per GitHub il nome può contenere solo lettere, numeri, trattino, underscore e punto.",
            "For GitHub the name may contain only letters, digits, hyphens, underscores and dots."
        )
        .to_string());
    }
    Ok(())
}

/// Crea un nuovo progetto vuoto in `parent_dir/name`: cartella + `git init`.
/// Con `visibility` "public"/"private" crea prima il repo GitHub (così un errore
/// remoto non lascia cartelle a metà) e poi collega `origin`. Nessun commit
/// iniziale: il repo remoto resta vuoto finché l'utente non fa il primo push.
#[tauri::command]
pub async fn project_create_new(
    parent_dir: String,
    name: String,
    visibility: String,
    use_ssh: bool,
) -> Result<String, String> {
    let name = name.trim().to_string();
    let on_github = match visibility.as_str() {
        "local" => false,
        "public" | "private" => true,
        other => {
            return Err(crate::tr!(
                format!("Visibilità non valida: {other}"),
                format!("Invalid visibility: {other}")
            ))
        }
    };
    validate_new_project_name(&name, on_github)?;

    let parent = PathBuf::from(&parent_dir);
    if !parent.is_dir() {
        return Err(crate::tr!(
            format!("La cartella dei progetti '{parent_dir}' non esiste."),
            format!("The projects folder '{parent_dir}' does not exist.")
        ));
    }
    let target = parent.join(&name);
    if target.exists() {
        return Err(crate::tr!(
            format!("Esiste già '{}' in {parent_dir}.", name),
            format!("'{}' already exists in {parent_dir}.", name)
        ));
    }

    let remote_url = if on_github {
        let repo = github_create_repo(name.clone(), None, visibility == "private", false).await?;
        Some(match (use_ssh, repo.ssh_url) {
            (true, Some(ssh)) => ssh,
            _ => repo.url,
        })
    } else {
        None
    };

    tokio::task::spawn_blocking(move || {
        std::fs::create_dir(&target).map_err(|e| {
            crate::tr!(
                format!("Creazione cartella fallita: {e}"),
                format!("Creating the folder failed: {e}")
            )
        })?;

        let run_git = |args: &[&str]| -> Result<(), String> {
            let mut cmd = Command::new("git");
            cmd.arg("-C").arg(&target).args(args);
            crate::git_env::sanitize(&mut cmd);
            let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT)
                .map_err(|e| {
                    crate::tr!(
                        format!("Avvio git fallito: {e}"),
                        format!("Starting git failed: {e}")
                    )
                })?
                .ok_or_else(|| {
                    crate::tr!(
                        format!(
                            "git {} non ha risposto entro {} secondi",
                            args.first().copied().unwrap_or(""),
                            GIT_GH_TIMEOUT.as_secs()
                        ),
                        format!(
                            "git {} did not answer within {} seconds",
                            args.first().copied().unwrap_or(""),
                            GIT_GH_TIMEOUT.as_secs()
                        )
                    )
                })?;
            if out.status.success() {
                Ok(())
            } else {
                Err(crate::tr!(
                    format!(
                        "git {} fallito: {}",
                        args.first().copied().unwrap_or(""),
                        String::from_utf8_lossy(&out.stderr).trim()
                    ),
                    format!(
                        "git {} failed: {}",
                        args.first().copied().unwrap_or(""),
                        String::from_utf8_lossy(&out.stderr).trim()
                    )
                ))
            }
        };

        run_git(&["init", "-b", "main"])?;
        if let Some(url) = &remote_url {
            run_git(&["remote", "add", "origin", url])?;
        }
        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Creazione progetto interrotta: {e}"),
            format!("Project creation interrupted: {e}")
        )
    })?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_various_github_urls() {
        assert_eq!(
            parse_github_url("https://github.com/Bodyes26/OMP-Studio.git"),
            Some(("Bodyes26".to_string(), "OMP-Studio".to_string()))
        );
        assert_eq!(
            parse_github_url("https://github.com/owner/repo"),
            Some(("owner".to_string(), "repo".to_string()))
        );
        assert_eq!(
            parse_github_url("git@github.com:owner/my-repo.git"),
            Some(("owner".to_string(), "my-repo".to_string()))
        );
        assert_eq!(
            parse_github_url("ssh://git@github.com/owner/project"),
            Some(("owner".to_string(), "project".to_string()))
        );
        assert_eq!(parse_github_url("https://gitlab.com/owner/repo.git"), None);
    }

    #[test]
    fn validates_new_project_names() {
        assert!(validate_new_project_name("mio-progetto", true).is_ok());
        assert!(validate_new_project_name("Mio Progetto", false).is_ok());
        assert!(validate_new_project_name("Mio Progetto", true).is_err());
        assert!(validate_new_project_name("", false).is_err());
        assert!(validate_new_project_name("..", false).is_err());
        assert!(validate_new_project_name(".nascosto", false).is_err());
        assert!(validate_new_project_name("a/b", false).is_err());
        assert!(validate_new_project_name("a\\b", false).is_err());
        assert!(validate_new_project_name("-x", true).is_err());
    }

    #[test]
    fn validates_github_repo_names() {
        assert!(validate_github_repo_name("OMP-Studio").is_ok());
        assert!(validate_github_repo_name("my_repo.v2").is_ok());
        assert!(validate_github_repo_name("").is_err());
        assert!(validate_github_repo_name("-help").is_err());
        assert!(validate_github_repo_name("--public").is_err());
        assert!(validate_github_repo_name("a b").is_err());
        assert!(validate_github_repo_name("owner/repo").is_err());
        assert!(validate_github_repo_name("..").is_err());
        assert!(validate_github_repo_name("perché").is_err());
    }

    #[test]
    fn known_data_repo_points_to_github() {
        let repo = repo_from_known_data("octo", "nuovo", Some(" ".to_string()), true);
        assert_eq!(repo.full_name, "octo/nuovo");
        assert_eq!(repo.url, "https://github.com/octo/nuovo");
        assert_eq!(
            repo.ssh_url.as_deref(),
            Some("git@github.com:octo/nuovo.git")
        );
        assert!(repo.is_private);
        assert_eq!(repo.description, None);
    }

    #[test]
    fn owner_from_gh_create_stdout() {
        let stdout = "https://github.com/octo/nuovo\n";
        let owner = stdout
            .split_whitespace()
            .find_map(parse_github_url)
            .map(|(o, _)| o);
        assert_eq!(owner.as_deref(), Some("octo"));
    }

    /// Un exec subito dopo la scrittura dello script puo' fallire con ETXTBSY se un
    /// altro test fa fork nello stesso istante: si riprova qualche volta.
    #[cfg(unix)]
    fn create_with_fake(fake: &Path, name: &str, is_private: bool) -> GhCreateOutcome {
        for _ in 0..10 {
            match gh_create_repo(fake, name, None, is_private, false) {
                GhCreateOutcome::Failed(e) if e.contains("busy") => {
                    std::thread::sleep(std::time::Duration::from_millis(20))
                }
                other => return other,
            }
        }
        gh_create_repo(fake, name, None, is_private, false)
    }

    #[cfg(unix)]
    #[test]
    fn gh_create_failure_returns_stderr() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("omp-studio-fake-gh-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("gh");
        std::fs::write(
            &fake,
            "#!/bin/sh\necho 'GraphQL: Name already exists on this account' >&2\nexit 1\n",
        )
        .unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let outcome = create_with_fake(&fake, "doppio", true);
        let _ = std::fs::remove_dir_all(&dir);
        match outcome {
            GhCreateOutcome::Failed(stderr) => {
                assert!(stderr.contains("Name already exists"), "{stderr}")
            }
            GhCreateOutcome::Created(_) => panic!("gh fallito non deve risultare creato"),
        }
    }

    #[cfg(unix)]
    #[test]
    fn gh_create_success_with_failing_view_uses_known_data() {
        use std::os::unix::fs::PermissionsExt;
        let dir =
            std::env::temp_dir().join(format!("omp-studio-fake-gh-ok-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("gh");
        // create riesce e stampa l'URL; view fallisce.
        std::fs::write(
            &fake,
            "#!/bin/sh\nif [ \"$2\" = create ]; then echo https://github.com/octo/nuovo; exit 0; fi\nexit 1\n",
        )
        .unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let outcome = create_with_fake(&fake, "nuovo", false);
        let _ = std::fs::remove_dir_all(&dir);
        match outcome {
            GhCreateOutcome::Created(Ok(repo)) => {
                assert_eq!(repo.full_name, "octo/nuovo");
                assert_eq!(repo.url, "https://github.com/octo/nuovo");
                assert!(!repo.is_private);
            }
            GhCreateOutcome::Created(Err(e)) => panic!("dati noti attesi: {e}"),
            GhCreateOutcome::Failed(e) => panic!("create riuscito letto come fallito: {e}"),
        }
    }

    // ── RV-G9: clone senza scadenza fissa, cartella parziale rimossa ──────

    /// Un clone che fallisce non lascia la cartella: ogni tentativo successivo
    /// trovava «esiste già» e non ripartiva mai.
    #[tokio::test]
    async fn un_clone_fallito_non_lascia_la_cartella() {
        let root = std::env::temp_dir().join(format!(
            "studio-clone-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let target = root.join("destinazione");
        // Un URL che non esiste: git fallisce dopo aver creato la cartella.
        let error = github_clone_repo(
            root.join("non-esiste.git").to_string_lossy().to_string(),
            target.to_string_lossy().to_string(),
        )
        .await
        .expect_err("il clone doveva fallire");
        // Il messaggio e' localizzato: conta che sia l'errore del clone e non
        // «la cartella esiste gia'».
        assert!(
            error.contains("non-esiste.git"),
            "errore inatteso: {error}"
        );
        assert!(
            !error.contains("esiste già") && !error.contains("already exists"),
            "il secondo tentativo non deve fermarsi sulla cartella: {error}"
        );
        assert!(
            !target.exists(),
            "la cartella parziale e' rimasta: il secondo tentativo fallirebbe"
        );
        // Il secondo tentativo parte davvero (arriva di nuovo al clone, non a
        // «esiste già»).
        let again = github_clone_repo(
            root.join("non-esiste.git").to_string_lossy().to_string(),
            target.to_string_lossy().to_string(),
        )
        .await
        .expect_err("il clone doveva fallire ancora");
        assert!(again.contains("non-esiste.git"), "il secondo tentativo non ha clonato: {again}");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Un clone annullato dall'utente finisce subito, dice «annullata» e non
    /// lascia la cartella. Nessuna scadenza fissa: l'unica interruzione e'
    /// questa richiesta.
    #[tokio::test]
    async fn un_clone_annullato_pulisce_la_cartella() {
        let root = std::env::temp_dir().join(format!(
            "studio-clone-cancel-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&root).unwrap();
        // Sorgente locale vera: cosi' il clone arriva ad aprire la cartella,
        // che poi deve sparire. La richiesta di annullamento e' gia' alzata
        // quando parte, quindi l'esito e' deterministico e non dipende dalla
        // velocita' del disco.
        let source = root.join("sorgente.git");
        let target = root.join("destinazione");
        let target_str = target.to_string_lossy().to_string();
        let mut init_cmd = Command::new("git");
        init_cmd.args(["init", "-q", "--bare", "-b", "main", source.to_str().unwrap()]);
        crate::git_env::sanitize(&mut init_cmd);
        let init = init_cmd.output().unwrap();
        assert!(init.status.success());
        clone_cancel_flag(&target_str).store(true, Ordering::Release);

        let error = github_clone_repo(
            source.to_string_lossy().to_string(),
            target_str.clone(),
        )
        .await
        .expect_err("il clone doveva essere annullato");
        assert!(
            error.contains("annullata") || error.contains("cancelled"),
            "messaggio inatteso: {error}"
        );
        assert!(!target.exists(), "la cartella parziale e' rimasta");
        assert!(
            !CLONE_CANCELS.lock().unwrap().contains_key(&target_str),
            "la richiesta di annullamento non deve restare appesa"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// `wait_clone` risponde alla richiesta di annullamento: e' l'unica cosa
    /// che interrompe un clone, non c'e' piu' una scadenza fissa (D7).
    #[test]
    fn l_attesa_del_clone_risponde_all_annullamento() {
        // Un figlio portabile che resta in attesa leggendo stdin: `git
        // cat-file --batch` non esce finche' la pipe e' aperta, su ogni
        // sistema. `sleep` non esiste sotto `cmd`, quindi non andava bene.
        let mut cmd = Command::new("git");
        cmd.args(["cat-file", "--batch"])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        crate::git_env::sanitize(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let cancel = AtomicBool::new(true);
        assert!(wait_clone(&mut child, &cancel).is_none(), "l'annullamento deve interrompere");
        let _ = child.kill();
        let _ = child.wait();
    }

    /// G5: verso un server che accetta la connessione e non risponde, il clone
    /// resta appeso. L'annullamento deve farlo tornare entro pochi secondi —
    /// il gruppo di processi porta via anche l'helper di rete, che altrimenti
    /// terrebbe aperti i tubi — e la cartella parziale non deve restare.
    #[cfg(unix)]
    #[tokio::test]
    async fn l_annullamento_del_clone_torna_e_toglie_la_cartella_parziale() {
        use std::time::Duration;

        // Un server che accetta e non risponde: git resta nel saluto iniziale.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                std::thread::sleep(Duration::from_secs(20));
                drop(stream);
            }
        });

        let root = std::env::temp_dir().join(format!("studio-clone-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&root).unwrap();
        let target = root.join("clone");
        let target_str = target.to_string_lossy().to_string();
        let url = format!("http://127.0.0.1:{port}/repo.git");

        let clone = tokio::spawn(github_clone_repo(url, target_str.clone()));
        // Si aspetta che il clone sia registrato: annullarlo prima non
        // troverebbe il gettone e la richiesta andrebbe persa.
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while !CLONE_CANCELS.lock().unwrap().contains_key(&target_str) {
            assert!(std::time::Instant::now() < deadline, "il clone non e' partito");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        github_cancel_clone(target_str.clone()).await.unwrap();

        let result = tokio::time::timeout(Duration::from_secs(15), clone)
            .await
            .expect("il clone e' rimasto appeso dopo l'annullamento")
            .unwrap();
        let error = result.expect_err("il clone doveva essere annullato");
        assert!(
            error.contains("annullata") || error.contains("cancelled"),
            "messaggio inatteso: {error}"
        );
        assert!(!target.exists(), "la cartella parziale e' rimasta");
        assert!(
            !CLONE_CANCELS.lock().unwrap().contains_key(&target_str),
            "la richiesta di annullamento non deve restare appesa"
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
