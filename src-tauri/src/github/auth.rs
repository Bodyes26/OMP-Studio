use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubAuthStatus {
    pub installed: bool,
    pub authenticated: bool,
    pub username: Option<String>,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    pub method: String,   // "gh_cli" | "token" | "none"
    pub protocol: String, // "https" | "ssh"
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct SavedGithubConfig {
    pub token: Option<String>,
    pub protocol: Option<String>,
    /// L'utente ha scelto «Disconnetti solo Studio» mentre era collegato via gh:
    /// Studio non usa la GitHub CLI finche' non la ricollega esplicitamente.
    /// Senza questo flag il login di gh, ancora valido, riconnetterebbe Studio
    /// al controllo successivo e la disconnessione non avrebbe effetto.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gh_cli_disabled: Option<bool>,
}

fn github_config_path() -> Option<PathBuf> {
    crate::omp_ops::agent_dir().map(|dir| dir.join("github.json"))
}

pub fn get_saved_token() -> Option<String> {
    let path = github_config_path()?;
    if !path.exists() {
        return None;
    }
    let content = std::fs::read_to_string(path).ok()?;
    let cfg: SavedGithubConfig = serde_json::from_str(&content).ok()?;
    cfg.token.filter(|t| !t.trim().is_empty())
}

fn read_saved_config() -> SavedGithubConfig {
    github_config_path()
        .filter(|path| path.exists())
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default()
}

/// Vero se l'utente ha scollegato Studio dalla GitHub CLI (vedi SavedGithubConfig).
pub fn gh_cli_disabled() -> bool {
    read_saved_config().gh_cli_disabled.unwrap_or(false)
}

/// gh da usare per le operazioni autenticate (elenco repo, creazione, Actions):
/// nessuno se l'utente ha scollegato Studio dalla GitHub CLI.
pub fn find_authorized_gh_binary() -> Option<PathBuf> {
    if gh_cli_disabled() {
        return None;
    }
    find_gh_binary()
}

fn set_gh_cli_disabled(disabled: bool) -> Result<(), String> {
    let path = github_config_path().ok_or_else(|| {
        crate::tr!(
            "Cartella agent_dir non trovata",
            "agent_dir folder not found"
        )
        .to_string()
    })?;
    update_config_at(&path, |cfg| {
        cfg.gh_cli_disabled = if disabled { Some(true) } else { None };
    })
}

pub fn save_token(token: Option<String>, protocol: Option<String>) -> Result<(), String> {
    let path = github_config_path().ok_or_else(|| {
        crate::tr!(
            "Cartella agent_dir non trovata",
            "agent_dir folder not found"
        )
        .to_string()
    })?;
    save_token_at(&path, token, protocol)
}

/// Il file contiene un PAT: va scritto in modo atomico (un'interruzione non deve
/// lasciare un JSON troncato che fa sparire il token) e leggibile solo dal
/// proprietario. `atomic_write` copia i permessi della destinazione esistente,
/// quindi un vecchio file 0644 va ristretto prima dello scambio.
fn save_token_at(
    path: &Path,
    token: Option<String>,
    protocol: Option<String>,
) -> Result<(), String> {
    update_config_at(path, |cfg| {
        cfg.token = token;
        if protocol.is_some() {
            cfg.protocol = protocol;
        }
    })
}

fn update_config_at(
    path: &Path,
    change: impl FnOnce(&mut SavedGithubConfig),
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut cfg = if path.exists() {
        let content = std::fs::read_to_string(path).unwrap_or_default();
        serde_json::from_str::<SavedGithubConfig>(&content).unwrap_or_default()
    } else {
        SavedGithubConfig::default()
    };
    change(&mut cfg);
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| {
        crate::tr!(
            format!("Serializzazione config GitHub: {e}"),
            format!("GitHub config serialization: {e}")
        )
    })?;
    restrict_token_file_permissions(path)?;
    crate::fs_atomic::atomic_write(path, json.as_bytes()).map_err(|e| {
        crate::tr!(
            format!("Scrittura github.json: {e}"),
            format!("Writing github.json: {e}")
        )
    })?;
    restrict_token_file_permissions(path)?;
    Ok(())
}

#[cfg(unix)]
fn restrict_token_file_permissions(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    match std::fs::metadata(path) {
        Ok(meta) if meta.permissions().mode() & 0o777 != 0o600 => {
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)).map_err(|e| {
                crate::tr!(
                    format!("Permessi github.json: {e}"),
                    format!("github.json permissions: {e}")
                )
            })
        }
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(crate::tr!(
            format!("Permessi github.json: {e}"),
            format!("github.json permissions: {e}")
        )),
    }
}

#[cfg(not(unix))]
fn restrict_token_file_permissions(_path: &Path) -> Result<(), String> {
    // Su Windows il profilo utente e' gia' protetto dalle ACL ereditate.
    Ok(())
}

/// Cache del percorso di `gh`: la ricerca puo' lanciare `where`/`which` e perfino
/// una shell di login, troppo costosa per ogni polling di stato. Un risultato
/// positivo vale finche' il file esiste; uno negativo scade dopo un minuto, cosi'
/// un'installazione manuale di gh viene vista senza riavviare Studio.
static GH_BINARY_CACHE: Mutex<Option<(Option<PathBuf>, Instant)>> = Mutex::new(None);
const GH_MISSING_TTL: Duration = Duration::from_secs(60);

/// Risolve il binario `gh` sul sistema (con cache, vedi `GH_BINARY_CACHE`).
pub fn find_gh_binary() -> Option<PathBuf> {
    if let Ok(cache) = GH_BINARY_CACHE.lock() {
        match cache.as_ref() {
            Some((Some(path), _)) if path.exists() => return Some(path.clone()),
            Some((None, at)) if at.elapsed() < GH_MISSING_TTL => return None,
            _ => {}
        }
    }
    let found = resolve_gh_binary();
    if let Ok(mut cache) = GH_BINARY_CACHE.lock() {
        *cache = Some((found.clone(), Instant::now()));
    }
    found
}

/// Dimentica il percorso di `gh` memorizzato (dopo un'installazione o una rimozione).
pub fn invalidate_gh_binary_cache() {
    if let Ok(mut cache) = GH_BINARY_CACHE.lock() {
        *cache = None;
    }
}

/// Esegue un lavoro bloccante (processi esterni) fuori dal runtime async, per non
/// fermare gli altri comandi Tauri mentre gh o git rispondono.
pub(crate) async fn run_blocking<T, F>(job: F) -> Result<T, String>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(job).await.map_err(|e| {
        crate::tr!(
            format!("Attivita' in background interrotta: {e}"),
            format!("Background activity interrupted: {e}")
        )
    })
}

/// Tempo massimo concesso a una interrogazione a `git`/`gh` (S9-09). Senza
/// limite un processo appeso su rete teneva occupato per sempre il thread del
/// pool `spawn_blocking` e con esso lo stato di autenticazione o degli Actions.
pub(crate) const GIT_GH_TIMEOUT: Duration = Duration::from_secs(20);

/// L'installazione della CLI (winget/brew) puo' durare minuti: il limite serve
/// solo a non tenere un thread per sempre se il gestore di pacchetti si blocca.
#[cfg(any(target_os = "windows", target_os = "macos"))]
const INSTALL_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// Esegue un processo esterno con un limite di tempo e ne abbatte l'albero allo
/// scadere.
///
/// `Ok(None)` significa «scaduto»: il processo e' stato terminato e raccolto,
/// quindi non resta nessuno zombie. `Ok(Some(output))` e' il processo concluso.
/// Senza limite un `git`/`gh` appeso su rete teneva occupato per sempre il thread
/// del pool `spawn_blocking` (S9-09).
pub(crate) fn capture_with_timeout(
    cmd: &mut Command,
    timeout: Duration,
) -> std::io::Result<Option<std::process::Output>> {
    use std::io::Read;

    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }

    let mut child = cmd.spawn()?;
    let pid = child.id();
    // Su Windows l'appartenenza al Job Object e' cio' che permette di abbattere
    // anche i nipoti quando il figlio e' un launcher.
    #[cfg(target_os = "windows")]
    let _job = crate::process_tree::WindowsJob::create_for_process(pid).ok();

    // Le pipe si drenano su thread dedicati: riempiendosi bloccherebbero il
    // figlio prima ancora che la scadenza potesse scattare.
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();
    let stdout_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(pipe) = stdout_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });
    let stderr_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(pipe) = stderr_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    kill_child_tree(&mut child, pid);
                    break None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                kill_child_tree(&mut child, pid);
                break None;
            }
        }
    };

    let stdout = stdout_reader.join().unwrap_or_default();
    let stderr = stderr_reader.join().unwrap_or_default();
    Ok(status.map(|status| std::process::Output {
        status,
        stdout,
        stderr,
    }))
}

fn kill_child_tree(child: &mut std::process::Child, pid: u32) {
    #[cfg(target_os = "windows")]
    crate::process_tree::kill_process_tree(Some(pid), None);
    #[cfg(not(target_os = "windows"))]
    crate::process_tree::kill_process_tree(Some(pid));
    let _ = child.kill();
    let _ = child.wait();
}
fn resolve_gh_binary() -> Option<PathBuf> {    #[cfg(target_os = "windows")]
    {
        let candidate = PathBuf::from(r"C:\Program Files\GitHub CLI\gh.exe");
        if candidate.exists() {
            return Some(candidate);
        }
        if let Some(path) = crate::path_lookup::which("gh.exe") {
            return Some(path);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        // Le app GUI su macOS/Linux partono con PATH minimale (senza Homebrew):
        // `which gh` da solo non trova mai gh installato con brew.
        for p in [
            "/opt/homebrew/bin/gh",
            "/usr/local/bin/gh",
            "/opt/local/bin/gh",
            "/usr/bin/gh",
            "/home/linuxbrew/.linuxbrew/bin/gh",
        ] {
            let candidate = PathBuf::from(p);
            if candidate.exists() {
                return Some(candidate);
            }
        }
        if let Some(home) = std::env::var_os("HOME") {
            let candidate = PathBuf::from(home).join(".local/bin/gh");
            if candidate.exists() {
                return Some(candidate);
            }
        }
        if let Some(path) = crate::path_lookup::which("gh") {
            return Some(path);
        }
        // Ultimo tentativo: shell di login dell'utente (legge il suo PATH reale).
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let mut probe = Command::new(shell);
        probe.args(["-lc", "command -v gh"]);
        if let Ok(Some(out)) = capture_with_timeout(&mut probe, GIT_GH_TIMEOUT) {
            if out.status.success() {
                let txt = String::from_utf8_lossy(&out.stdout);
                if let Some(last) = txt.lines().map(str::trim).rfind(|l| l.starts_with('/')) {
                    return Some(PathBuf::from(last));
                }
            }
        }
    }

    None
}

/// Controlla se `gh` è autenticato eseguendo `gh auth status`.
fn check_gh_cli_status(gh_path: &Path) -> (bool, Option<String>, String) {
    let mut cmd = Command::new(gh_path);
    cmd.args(["auth", "status", "--hostname", "github.com"]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let Ok(Some(out)) = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT) else {
        return (false, None, "https".to_string());
    };

    let mut full_output = String::from_utf8_lossy(&out.stdout).to_string();
    full_output.push_str(&String::from_utf8_lossy(&out.stderr));

    parse_gh_auth_status(out.status.success(), &full_output)
}

/// Estrae l'utente dalle righe "Logged in to github.com account X" (gh >= 2.40)
/// o "Logged in to github.com as X" (gh precedenti).
fn logged_in_user(line: &str) -> Option<String> {
    let idx = line.find("Logged in to github.com")?;
    let rest = &line[idx + "Logged in to github.com".len()..];
    let rest = rest.trim_start();
    let rest = rest
        .strip_prefix("account ")
        .or_else(|| rest.strip_prefix("as "))?;
    let user = rest
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_matches(|c: char| c == '(' || c == ')' || c == '\'' || c == '"' || c == ',');
    (!user.is_empty()).then(|| user.to_string())
}

/// Interpreta l'output di `gh auth status`. Autenticato solo con exit 0: con un
/// token scaduto gh stampa comunque "Failed to log in to github.com account X",
/// e il vecchio parser prendeva X per un login riuscito. Con piu' account vince
/// quello marcato "Active account: true".
fn parse_gh_auth_status(success: bool, output: &str) -> (bool, Option<String>, String) {
    let mut first_user: Option<String> = None;
    let mut active_user: Option<String> = None;
    let mut last_user: Option<String> = None;
    let mut protocol = "https".to_string();
    let mut active_protocol: Option<String> = None;
    let mut in_active = false;

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.contains("Failed to log in") {
            last_user = None;
            in_active = false;
            continue;
        }
        if let Some(user) = logged_in_user(trimmed) {
            if first_user.is_none() {
                first_user = Some(user.clone());
            }
            last_user = Some(user);
            in_active = false;
            continue;
        }
        if trimmed.contains("Active account: true") && last_user.is_some() {
            active_user = last_user.clone();
            in_active = true;
            continue;
        }
        let legacy_protocol = trimmed.contains("configured to use") && trimmed.ends_with("protocol.");
        if trimmed.contains("Git operations protocol:") || legacy_protocol {
            let value = if trimmed.to_lowercase().contains("ssh") {
                "ssh"
            } else {
                "https"
            };
            if in_active {
                active_protocol = Some(value.to_string());
            } else if last_user.is_some() && active_user.is_none() {
                protocol = value.to_string();
            }
        }
    }
    if let Some(value) = active_protocol {
        protocol = value;
    }

    if !success {
        return (false, None, protocol);
    }
    (true, active_user.or(first_user), protocol)
}

#[derive(Deserialize)]
struct GithubUserApi {
    login: String,
    name: Option<String>,
    avatar_url: Option<String>,
}

/// Client HTTP verso GitHub; `None` lascia la richiesta senza scadenza.
pub(super) fn http_client(timeout: Option<Duration>) -> reqwest::Result<reqwest::Client> {
    let builder = reqwest::Client::builder().user_agent("OMP-Studio");
    match timeout {
        Some(timeout) => builder.timeout(timeout),
        None => builder,
    }
    .build()
}

/// Credenziale gia' configurata in Studio per l'API di github.com: il token
/// salvato, altrimenti quello di gh se l'utente non l'ha scollegata.
pub(crate) async fn api_credential() -> Option<String> {
    run_blocking(|| {
        get_saved_token().map(|token| token.trim().to_string()).or_else(|| {
            let mut cmd = Command::new(find_authorized_gh_binary()?);
            cmd.args(["auth", "token", "--hostname", "github.com"]);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT).ok()??;
            let token = String::from_utf8(out.stdout).ok()?.trim().to_string();
            (out.status.success() && !token.is_empty()).then_some(token)
        })
    })
    .await
    .ok()
    .flatten()
}

/// GET autenticata verso l'API di GitHub.
pub(super) async fn api_get(url: &str, token: &str) -> Result<reqwest::Response, String> {
    http_client(None)
        .map_err(|e| e.to_string())?
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Richiesta API GitHub fallita: {e}"),
                format!("GitHub API request failed: {e}")
            )
        })
}

/// Stato di un collegamento fatto con un token personale.
async fn token_status(user: GithubUserApi) -> Result<GithubAuthStatus, String> {
    Ok(GithubAuthStatus {
        installed: run_blocking(find_gh_binary).await?.is_some(),
        authenticated: true,
        username: Some(user.login),
        name: user.name,
        avatar_url: user.avatar_url,
        method: "token".to_string(),
        protocol: "https".to_string(),
        error: None,
    })
}

/// Valida un Personal Access Token interrogando GitHub API.
async fn validate_github_token(token: &str) -> Result<GithubUserApi, String> {
    let res = api_get("https://api.github.com/user", token).await?;

    if !res.status().is_success() {
        return Err(crate::tr!(
            format!("Token GitHub non valido (HTTP {})", res.status()),
            format!("Invalid GitHub token (HTTP {})", res.status())
        ));
    }

    let user: GithubUserApi = res
        .json()
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Parsing risposta utente GitHub: {e}"),
                format!("Parsing the GitHub user response: {e}")
            )
        })?;

    Ok(user)
}

#[tauri::command]
pub async fn github_get_status() -> Result<GithubAuthStatus, String> {
    let saved_token = get_saved_token();

    if let Some(token) = &saved_token {
        match validate_github_token(token).await {
            Ok(user) => return token_status(user).await,
            Err(err) => {
                if run_blocking(find_gh_binary).await?.is_none() {
                    return Ok(GithubAuthStatus {
                        installed: false,
                        authenticated: false,
                        username: None,
                        name: None,
                        avatar_url: None,
                        method: "token".to_string(),
                        protocol: "https".to_string(),
                        error: Some(err),
                    });
                }
            }
        }
    }

    // 2. Controllo gh CLI (processi esterni: fuori dal runtime async), salvo
    //    che l'utente abbia scollegato Studio dalla CLI.
    if gh_cli_disabled() {
        return Ok(GithubAuthStatus {
            installed: run_blocking(find_gh_binary).await?.is_some(),
            authenticated: false,
            username: None,
            name: None,
            avatar_url: None,
            method: "none".to_string(),
            protocol: "https".to_string(),
            error: None,
        });
    }
    if let Some(status) = run_blocking(github_status_from_gh_cli).await? {
        return Ok(status);
    }

    Ok(GithubAuthStatus {
        installed: false,
        authenticated: false,
        username: None,
        name: None,
        avatar_url: None,
        method: "none".to_string(),
        protocol: "https".to_string(),
        error: None,
    })
}

/// Stato ricavato da gh CLI; None se gh non e' installata.
fn github_status_from_gh_cli() -> Option<GithubAuthStatus> {
    let gh_path = find_gh_binary()?;
    let (authenticated, username, protocol) = check_gh_cli_status(&gh_path);
    let mut avatar_url = None;
    let mut name = None;

    if authenticated && username.is_some() {
        let mut cmd = Command::new(&gh_path);
        cmd.args([
            "api",
            "user",
            "--jq",
            "{login: .login, name: .name, avatar_url: .avatar_url}",
        ]);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        if let Ok(Some(out)) = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT) {
            if out.status.success() {
                #[derive(Deserialize)]
                struct BriefUser {
                    name: Option<String>,
                    avatar_url: Option<String>,
                }
                if let Ok(b) = serde_json::from_slice::<BriefUser>(&out.stdout) {
                    name = b.name;
                    avatar_url = b.avatar_url;
                }
            }
        }
    }

    Some(GithubAuthStatus {
        installed: true,
        authenticated,
        username,
        name,
        avatar_url,
        method: if authenticated {
            "gh_cli".to_string()
        } else {
            "none".to_string()
        },
        protocol,
        error: None,
    })
}

/// Ricollega Studio alla GitHub CLI dopo un «Disconnetti solo Studio».
#[tauri::command]
pub async fn github_use_gh_cli() -> Result<GithubAuthStatus, String> {
    set_gh_cli_disabled(false)?;
    github_get_status().await
}

#[tauri::command]
pub async fn github_set_token(token: String) -> Result<GithubAuthStatus, String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        save_token(None, None)?;
        return github_get_status().await;
    }

    let user = validate_github_token(trimmed).await?;
    save_token(Some(trimmed.to_string()), Some("https".to_string()))?;

    token_status(user).await
}

/// Disconnette Studio da GitHub: cancella sempre e solo il PAT salvato da Studio.
/// `gh auth logout` tocca il login globale della GitHub CLI, condiviso con il
/// terminale e con altri strumenti: si esegue solo se l'utente lo chiede
/// esplicitamente (`alsoGhCli`).
#[tauri::command]
pub async fn github_logout(also_gh_cli: Option<bool>) -> Result<(), String> {
    // Con un PAT salvato Studio era collegato tramite token: gh non c'entra e
    // non va disattivato (un `gh auth login` successivo deve funzionare subito).
    let was_using_gh = get_saved_token().is_none();
    save_token(None, None)?;
    let also_gh_cli = also_gh_cli.unwrap_or(false);
    // «Solo Studio»: gh resta collegato per il terminale ma Studio smette di usarlo.
    // Con gh disconnesso il flag non serve: un nuovo `gh auth login` vale di nuovo.
    if was_using_gh {
        set_gh_cli_disabled(!also_gh_cli)?;
    }

    if also_gh_cli {
        run_blocking(|| -> Result<(), String> {
            let Some(gh_path) = find_gh_binary() else {
                return Ok(());
            };
            let mut cmd = Command::new(gh_path);
            cmd.args(["auth", "logout", "-h", "github.com"]);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT)
                .map_err(|e| {
                    crate::tr!(
                        format!("Avvio gh auth logout fallito: {e}"),
                        format!("Starting gh auth logout failed: {e}")
                    )
                })?
                .ok_or_else(|| {
                    crate::tr!(
                        format!(
                            "gh auth logout non ha risposto entro {} secondi",
                            GIT_GH_TIMEOUT.as_secs()
                        ),
                        format!(
                            "gh auth logout did not answer within {} seconds",
                            GIT_GH_TIMEOUT.as_secs()
                        )
                    )
                })?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                // gh risponde con errore anche se non c'era nessun login: non e' un fallimento.
                if !err.to_lowercase().contains("not logged in") {
                    return Err(crate::tr!(
                        format!("Disconnessione della GitHub CLI non riuscita: {err}"),
                        format!("Signing out of the GitHub CLI failed: {err}")
                    ));
                }
            }
            Ok(())
        })
        .await??;
    }

    Ok(())
}

#[tauri::command]
pub async fn github_install_cli() -> Result<String, String> {
    let result = install_gh_cli().await;
    // Anche un'installazione fallita puo' aver lasciato gh sul disco: si ricerca da capo.
    invalidate_gh_binary_cache();
    result
}

async fn install_gh_cli() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(|| {
            let mut cmd = Command::new("winget");
            cmd.args([
                "install",
                "--id",
                "GitHub.cli",
                "-e",
                "--accept-source-agreements",
                "--accept-package-agreements",
                "--silent",
            ]);
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = capture_with_timeout(&mut cmd, INSTALL_TIMEOUT)
                .map_err(|e| {
                    crate::tr!(
                        format!("Avvio winget fallito: {e}"),
                        format!("Starting winget failed: {e}")
                    )
                })?
                .ok_or_else(|| {
                    crate::tr!(
                        format!(
                            "winget non ha risposto entro {} secondi",
                            INSTALL_TIMEOUT.as_secs()
                        ),
                        format!(
                            "winget did not answer within {} seconds",
                            INSTALL_TIMEOUT.as_secs()
                        )
                    )
                })?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                let stdout = String::from_utf8_lossy(&out.stdout);
                return Err(crate::tr!(
                    format!("Installazione fallita: {err} {stdout}"),
                    format!("Installation failed: {err} {stdout}")
                ));
            }
            Ok(crate::tr!(
                "GitHub CLI installata con successo",
                "GitHub CLI installed successfully"
            )
            .to_string())
        })
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Installazione interrotta: {e}"),
                format!("Installation interrupted: {e}")
            )
        })?
    }

    #[cfg(target_os = "macos")]
    {
        tokio::task::spawn_blocking(|| {
            let brew = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]
                .iter()
                .map(PathBuf::from)
                .find(|p| p.exists())
                .ok_or_else(|| {
                    crate::tr!(
                        "Homebrew non trovato. Installalo da https://brew.sh oppure scarica gh da https://cli.github.com",
                        "Homebrew not found. Install it from https://brew.sh or download gh from https://cli.github.com"
                    )
                    .to_string()
                })?;
            let mut brew_cmd = Command::new(&brew);
            brew_cmd
                .args(["install", "gh"])
                .env("HOMEBREW_NO_AUTO_UPDATE", "1")
                .env("NONINTERACTIVE", "1");
            let out = capture_with_timeout(&mut brew_cmd, INSTALL_TIMEOUT)
                .map_err(|e| {
                    crate::tr!(
                        format!("Avvio brew fallito: {e}"),
                        format!("Starting brew failed: {e}")
                    )
                })?
                .ok_or_else(|| {
                    crate::tr!(
                        format!(
                            "brew non ha risposto entro {} secondi",
                            INSTALL_TIMEOUT.as_secs()
                        ),
                        format!(
                            "brew did not answer within {} seconds",
                            INSTALL_TIMEOUT.as_secs()
                        )
                    )
                })?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(crate::tr!(
                    format!("Installazione fallita: {err}"),
                    format!("Installation failed: {err}")
                ));
            }
            Ok(crate::tr!(
                "GitHub CLI installata con successo",
                "GitHub CLI installed successfully"
            )
            .to_string())
        })
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Installazione interrotta: {e}"),
                format!("Installation interrupted: {e}")
            )
        })?
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Err(crate::tr!(
            "Su Linux installa gh con il gestore di pacchetti di sistema (vedi https://cli.github.com).",
            "On Linux install gh with the system package manager (see https://cli.github.com)."
        )
        .to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GH_OK: &str = "github.com\n  \u{2713} Logged in to github.com account Bodyes26 (keyring)\n  - Active account: true\n  - Git operations protocol: ssh\n  - Token: gho_************************************\n  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'\n";

    const GH_FAILED: &str = "github.com\n  X Failed to log in to github.com account Bodyes26 (keyring)\n  - Active account: true\n  - The token in keyring is invalid.\n  - To re-authenticate, run: gh auth login -h github.com\n  - To forget about this account, run: gh auth logout -h github.com -u Bodyes26\n";

    const GH_MULTI: &str = "github.com\n  \u{2713} Logged in to github.com account lavoro (keyring)\n  - Active account: false\n  - Git operations protocol: https\n  - Token: gho_***\n\n  \u{2713} Logged in to github.com account personale (keyring)\n  - Active account: true\n  - Git operations protocol: ssh\n  - Token: gho_***\n";

    const GH_LEGACY: &str = "github.com\n  \u{2713} Logged in to github.com as octocat (/home/u/.config/gh/hosts.yml)\n  \u{2713} Git operations for github.com configured to use https protocol.\n  \u{2713} Token: *******************\n";

    #[test]
    fn gh_status_successo_legge_utente_e_protocollo() {
        let (auth, user, protocol) = parse_gh_auth_status(true, GH_OK);
        assert!(auth);
        assert_eq!(user.as_deref(), Some("Bodyes26"));
        assert_eq!(protocol, "ssh");
    }

    #[test]
    fn gh_status_failed_to_log_in_non_e_autenticato() {
        // Il vecchio parser prendeva l'utente da "account X" e dichiarava il login riuscito.
        let (auth, user, _) = parse_gh_auth_status(false, GH_FAILED);
        assert!(!auth);
        assert_eq!(user, None);
        // Anche con exit 0 una riga "Failed to log in" non fornisce un utente.
        let (_, user, _) = parse_gh_auth_status(true, GH_FAILED);
        assert_eq!(user, None);
    }

    #[test]
    fn gh_status_exit_non_zero_non_e_autenticato() {
        let (auth, user, _) = parse_gh_auth_status(false, GH_OK);
        assert!(!auth);
        assert_eq!(user, None);
    }

    #[test]
    fn gh_status_piu_account_usa_quello_attivo() {
        let (auth, user, protocol) = parse_gh_auth_status(true, GH_MULTI);
        assert!(auth);
        assert_eq!(user.as_deref(), Some("personale"));
        assert_eq!(protocol, "ssh");
    }

    #[test]
    fn gh_status_formato_legacy() {
        let (auth, user, protocol) = parse_gh_auth_status(true, GH_LEGACY);
        assert!(auth);
        assert_eq!(user.as_deref(), Some("octocat"));
        assert_eq!(protocol, "https");
    }

    /// L'avatar dell'account (`avatar_url`) arriva da avatars.githubusercontent.com:
    /// senza la voce in img-src la CSP lo blocca e l'immagine resta vuota.
    #[test]
    fn csp_consente_gli_avatar_github() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        for key in ["csp", "devCsp"] {
            let csp = conf["app"]["security"][key].as_str().unwrap();
            let img_src = csp
                .split(';')
                .map(str::trim)
                .find(|d| d.starts_with("img-src"))
                .unwrap();
            assert!(
                img_src.contains("https://avatars.githubusercontent.com"),
                "{key}: {img_src}"
            );
        }
    }

    #[test]
    fn flag_gh_disabilitato_si_conserva_con_il_token() {
        let dir = std::env::temp_dir().join(format!(
            "omp-studio-gh-flag-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("github.json");

        update_config_at(&path, |cfg| cfg.gh_cli_disabled = Some(true)).unwrap();
        save_token_at(&path, None, None).unwrap();
        let saved: SavedGithubConfig =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(saved.gh_cli_disabled, Some(true));

        update_config_at(&path, |cfg| cfg.gh_cli_disabled = None).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("gh_cli_disabled"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn token_salvato_atomico_con_permessi_0600() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!(
            "omp-studio-gh-token-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("github.json");
        // File preesistente leggibile da tutti: va ristretto.
        std::fs::write(&path, "{\"protocol\":\"ssh\"}").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();

        save_token_at(&path, Some("ghp_segreto".to_string()), None).unwrap();

        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let saved: SavedGithubConfig =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(saved.token.as_deref(), Some("ghp_segreto"));
        assert_eq!(saved.protocol.as_deref(), Some("ssh"));
        let leftovers = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .count();
        assert_eq!(leftovers, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
