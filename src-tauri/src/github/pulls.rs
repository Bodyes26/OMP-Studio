//! Pull request e merge request sui forge remoti.
//!
//! GitHub e' l'unico provider con API complete (gh CLI o token Studio). GitLab,
//! Bitbucket, Azure DevOps e Gitea/Codeberg hanno solo la pagina «nuova PR» del
//! browser costruita dall'URL del remote: mantenere quattro integrazioni API
//! diverse costerebbe molto e un link corretto e' gia' utile.
//!
//! Tutte le operazioni di rete hanno un limite di tempo e nessun prompt: una
//! finestra di credenziali comparsa da sola bloccherebbe la UI per sempre.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::time::Duration;

use super::auth::{capture_with_timeout, find_authorized_gh_binary, get_saved_token};
use crate::git_branches::error::{GitOpError, GitOpErrorCode};

/// `gh` e' veloce ma va in rete: oltre questo limite il processo viene ucciso.
const GH_TIMEOUT: Duration = Duration::from_secs(20);
/// Creazione e merge della PR possono attendere la risposta di GitHub piu' a lungo.
const GH_WRITE_TIMEOUT: Duration = Duration::from_secs(60);
/// Il controllo «il ramo esiste sul remoto» e' una ls-remote.
const REMOTE_TIMEOUT: Duration = Duration::from_secs(60);
const API_TIMEOUT: Duration = Duration::from_secs(20);

/// Campi chiesti a `gh pr view`: la forma di `PrInfo` in `src/lib/git/api.ts`.
const GH_PR_FIELDS: &str = "number,url,title,state,isDraft,baseRefName,headRefName,headRefOid,mergeable,reviewDecision,statusCheckRollup,headRepositoryOwner";
/// Un ramo puo' avere piu' PR (anche di fork diversi): si leggono tutte le
/// prime pagine e si filtra per proprietario, non solo la prima restituita.
const GH_PR_LIST_LIMIT: &str = "50";

// ─── Errori ──────────────────────────────────────────────────────────────

// `GitOpError` e `GitOpErrorCode` vivono in `git_branches::error`: un solo tipo
// per tutti i comandi Git, cosi' la UI confronta i codici senza stringhe.

async fn blocking<T, F>(job: F) -> Result<T, GitOpError>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(job).await.map_err(|e| {
        GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!(
                format!("Attivita' in background interrotta: {e}"),
                format!("Background activity interrupted: {e}")
            ),
        )
    })
}

// ─── Provider e parsing dell'URL del remote ──────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    Github,
    Gitlab,
    Bitbucket,
    Azure,
    Gitea,
    Other,
}

impl Provider {
    fn code(self) -> &'static str {
        match self {
            Provider::Github => "github",
            Provider::Gitlab => "gitlab",
            Provider::Bitbucket => "bitbucket",
            Provider::Azure => "azure",
            Provider::Gitea => "gitea",
            Provider::Other => "other",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RemoteRepo {
    pub provider: Provider,
    /// Host minuscolo, senza porta (la porta vive in `port`).
    pub host: String,
    pub port: Option<u16>,
    /// Segmenti del percorso, senza `.git` e senza slash finali.
    pub segments: Vec<String>,
}

impl RemoteRepo {
    fn authority(&self) -> String {
        match self.port {
            Some(port) => format!("{}:{port}", self.host),
            None => self.host.clone(),
        }
    }

    /// `owner/repo` per i forge a due segmenti, percorso completo per GitLab,
    /// `org/project/repo` per Azure. `None` se la forma non e' riconoscibile.
    pub fn slug(&self) -> Option<String> {
        match self.provider {
            Provider::Github | Provider::Gitea | Provider::Bitbucket => {
                if self.segments.len() < 2 {
                    return None;
                }
                Some(format!("{}/{}", self.segments[0], self.segments[1]))
            }
            Provider::Gitlab => {
                if self.segments.len() < 2 {
                    return None;
                }
                Some(self.segments.join("/"))
            }
            Provider::Azure => {
                let (org, project, repo) = self.azure_parts()?;
                Some(format!("{org}/{project}/{repo}"))
            }
            Provider::Other => None,
        }
    }

    /// `(organizzazione, progetto, repository)` come li vuole Azure DevOps.
    fn azure_parts(&self) -> Option<(String, String, String)> {
        let segments = &self.segments;
        if let Some(pos) = segments.iter().position(|s| s == "_git") {
            if pos >= 2 {
                return Some((
                    segments[pos - 2].clone(),
                    segments[pos - 1].clone(),
                    segments.get(pos + 1)?.clone(),
                ));
            }
            // Forma `https://org.visualstudio.com/project/_git/repo`: il nome
            // dell'organizzazione sta nel sottodominio dell'host.
            if pos == 1 {
                let org = self.host.strip_suffix(".visualstudio.com")?;
                return Some((org.to_string(), segments[0].clone(), segments.get(2)?.clone()));
            }
            return None;
        }
        // SSH: `git@ssh.dev.azure.com:v3/org/project/repo`.
        if segments.len() == 4 && segments[0] == "v3" {
            return Some((segments[1].clone(), segments[2].clone(), segments[3].clone()));
        }
        None
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum RemoteUrl {
    /// Remote raggiungibile via web: si puo' costruire un link.
    Web(RemoteRepo),
    /// Percorso locale o `file://`: niente PR.
    Local,
}

/// Vero per i percorsi locali: `C:\...`, `C:/...`, `\\server\share`, `/tmp/x`.
fn is_local_path(raw: &str) -> bool {
    if raw.starts_with('/') || raw.starts_with("./") || raw.starts_with("../") {
        return true;
    }
    if raw.starts_with(".\\") || raw.starts_with("..\\") || raw.starts_with("\\\\") {
        return true;
    }
    let bytes = raw.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

/// Divide `host` e `host:porta`. `None` se l'autorita' e' malformata.
fn split_authority(authority: &str) -> Option<(String, Option<u16>)> {
    let authority = authority.trim();
    if authority.is_empty() {
        return None;
    }
    if let Some((host, port)) = authority.rsplit_once(':') {
        if host.is_empty() || port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let port: u16 = port.parse().ok()?;
        return Some((host.to_ascii_lowercase(), Some(port)));
    }
    Some((authority.to_ascii_lowercase(), None))
}

fn detect_provider(host: &str) -> Provider {
    let host = host.to_ascii_lowercase();
    if host == "github.com" || host.starts_with("github.") {
        Provider::Github
    } else if host == "gitlab.com" || host.starts_with("gitlab.") || host.contains(".gitlab.") {
        Provider::Gitlab
    } else if host == "bitbucket.org" || host.ends_with(".bitbucket.org") {
        Provider::Bitbucket
    } else if host == "dev.azure.com"
        || host.ends_with(".visualstudio.com")
        || host == "ssh.dev.azure.com"
        || host == "vs-ssh.visualstudio.com"
    {
        Provider::Azure
    } else if host == "codeberg.org" || host.contains("gitea") || host.contains("forgejo") {
        Provider::Gitea
    } else {
        Provider::Other
    }
}

fn valid_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && !segment.chars().any(|c| c.is_control())
}

/// Interpreta l'URL effettivo di un remote (`git remote get-url`, che applica
/// `url.*.insteadOf`): `https://`, `ssh://`, scp-like `git@host:path`, `file://`
/// e percorsi locali. Le credenziali nell'URL vengono scartate: finirebbero in
/// un link mostrato all'utente e nei log.
pub fn parse_remote_url(raw: &str) -> Option<RemoteUrl> {
    let mut trimmed = raw.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed = &trimmed[1..trimmed.len() - 1];
    }
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return None;
    }
    if trimmed.starts_with("file://") || is_local_path(trimmed) {
        return Some(RemoteUrl::Local);
    }

    let (authority, path) = if let Some(rest) = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .or_else(|| trimmed.strip_prefix("ssh://"))
        .or_else(|| trimmed.strip_prefix("git://"))
        .or_else(|| trimmed.strip_prefix("git+ssh://"))
    {
        let (authority, path) = rest.split_once('/')?;
        (authority, path)
    } else {
        // scp-like: `[user@]host:path`. La prima ':' separa host e percorso;
        // le unita' Windows sono gia' state escluse da `is_local_path`.
        let (authority, path) = trimmed.split_once(':')?;
        if authority.is_empty() || authority.contains('/') || path.is_empty() {
            return None;
        }
        (authority, path)
    };

    let authority = authority.rsplit_once('@').map(|(_, host)| host).unwrap_or(authority);
    let (host, port) = split_authority(authority)?;

    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let segments: Vec<String> = path
        .split('/')
        .filter(|part| !part.is_empty())
        .map(str::to_string)
        .collect();
    // Ogni forge ha almeno `owner/repo`: un URL con il solo proprietario non
    // identifica un repository e non deve produrre una capability.
    if segments.len() < 2 || !segments.iter().all(|s| valid_segment(s)) {
        return None;
    }

    let provider = detect_provider(&host);
    Some(RemoteUrl::Web(RemoteRepo { provider, host, port, segments }))
}

/// Codifica un pezzo di percorso o un nome di ramo per un URL. La barra dei
/// nomi `feature/x`, gli spazi e i caratteri non ASCII vanno codificati,
/// altrimenti il browser spezza il percorso e apre la pagina sbagliata.
fn encode_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        let c = *byte as char;
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
            out.push(c);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn encode_path(segments: &[String]) -> String {
    segments.iter().map(|s| encode_component(s)).collect::<Vec<_>>().join("/")
}

/// Pagina web «crea PR/MR» per ogni provider riconosciuto.
pub fn compare_url(remote: &RemoteRepo, base: &str, head: &str) -> Option<String> {
    let host = remote.authority();
    let base_enc = encode_component(base);
    let head_enc = encode_component(head);
    match remote.provider {
        Provider::Github => {
            let slug = remote.slug()?;
            Some(format!(
                "https://{host}/{}/compare/{base_enc}...{head_enc}?expand=1",
                encode_path(&slug.split('/').map(str::to_string).collect::<Vec<_>>())
            ))
        }
        Provider::Gitea => {
            let slug = remote.slug()?;
            Some(format!(
                "https://{host}/{}/compare/{base_enc}...{head_enc}",
                encode_path(&slug.split('/').map(str::to_string).collect::<Vec<_>>())
            ))
        }
        Provider::Gitlab => {
            if remote.segments.len() < 2 {
                return None;
            }
            let project = encode_path(&remote.segments);
            Some(format!(
                "https://{host}/{project}/-/merge_requests/new\
                 ?merge_request%5Bsource_branch%5D={head_enc}&merge_request%5Btarget_branch%5D={base_enc}"
            ))
        }
        Provider::Bitbucket => {
            if remote.segments.len() < 2 {
                return None;
            }
            let workspace = encode_component(&remote.segments[0]);
            let repo = encode_component(&remote.segments[1]);
            Some(format!(
                "https://{host}/{workspace}/{repo}/pull-requests/new?source={head_enc}&dest={base_enc}"
            ))
        }
        Provider::Azure => {
            let (org, project, repo) = remote.azure_parts()?;
            // Azure vuole i ref completi: `refs/heads/<ramo>`.
            let source = encode_component(&format!("refs/heads/{head}"));
            let target = encode_component(&format!("refs/heads/{base}"));
            Some(format!(
                "https://dev.azure.com/{}/{}/_git/{}/pullrequestcreate?sourceRef={source}&targetRef={target}",
                encode_component(&org),
                encode_component(&project),
                encode_component(&repo)
            ))
        }
        Provider::Other => None,
    }
}

// ─── Processi git/gh ─────────────────────────────────────────────────────

fn run_git(dir: &Path, args: &[&str], timeout: Duration) -> Option<Output> {
    let mut cmd = crate::git_env::command(dir);
    cmd.args(args);
    crate::git_env::english(&mut cmd);
    crate::git_env::no_prompt_at_all(&mut cmd);
    capture_with_timeout(&mut cmd, timeout).ok().flatten()
}

fn config_value(dir: &Path, key: &str) -> Option<String> {
    let out = run_git(dir, &["config", "--get", key], GH_TIMEOUT)?;
    if !out.status.success() {
        return None;
    }
    let value = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!value.is_empty()).then_some(value)
}

/// URL effettivo (con `insteadOf` applicato) del remote, preferendo quello di push.
fn remote_url(dir: &Path, name: &str) -> Option<String> {
    let push = run_git(dir, &["remote", "get-url", "--push", name], GH_TIMEOUT);
    let plain = run_git(dir, &["remote", "get-url", name], GH_TIMEOUT);
    for out in [push, plain].into_iter().flatten() {
        if out.status.success() {
            let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !url.is_empty() {
                return Some(url);
            }
        }
    }
    None
}

fn remote_repo(dir: &Path, name: &str) -> Option<RemoteRepo> {
    match parse_remote_url(&remote_url(dir, name)?)? {
        RemoteUrl::Web(repo) => Some(repo),
        RemoteUrl::Local => None,
    }
}

/// Il remote verso cui `branch` verrebbe pubblicata, con la precedenza di git:
/// `branch.<b>.pushRemote` > `remote.pushDefault` > `branch.<b>.remote` > `origin`.
fn push_remote_name(dir: &Path, branch: &str) -> String {
    config_value(dir, &format!("branch.{branch}.pushRemote"))
        .or_else(|| config_value(dir, "remote.pushDefault"))
        .or_else(|| config_value(dir, &format!("branch.{branch}.remote")))
        .unwrap_or_else(|| "origin".to_string())
}

fn push_repo(dir: &Path, branch: &str) -> Option<RemoteRepo> {
    remote_repo(dir, &push_remote_name(dir, branch))
}

/// Nomi dei remote configurati nel repository.
fn configured_remotes(dir: &Path) -> Vec<String> {
    run_git(dir, &["remote"], GH_TIMEOUT)
        .filter(|out| out.status.success())
        .map(|out| {
            String::from_utf8_lossy(&out.stdout)
                .lines()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn local_branch_exists(dir: &Path, branch: &str) -> bool {
    matches!(
        run_git(dir, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{branch}")], GH_TIMEOUT),
        Some(out) if out.status.success()
    )
}

/// Una base scelta come ref remoto (`origin/main`) non e' un ramo del
/// repository per GitHub: toglie il prefisso solo se quel remote esiste e
/// nessun ramo locale ha lo stesso nome completo. `origin/main` diventa
/// `main`, mentre un ramo locale `release/1.0` resta com'e'.
fn normalize_base(dir: &Path, base: &str) -> String {
    let trimmed = base.trim();
    if trimmed.is_empty() || local_branch_exists(dir, trimmed) {
        return trimmed.to_string();
    }
    let mut best: Option<&str> = None;
    for remote in configured_remotes(dir) {
        let Some(rest) = trimmed
            .strip_prefix(remote.as_str())
            .and_then(|rest| rest.strip_prefix('/'))
        else {
            continue;
        };
        if rest.is_empty() {
            continue;
        }
        if best.is_none_or(|current| rest.len() < current.len()) {
            best = Some(rest);
        }
    }
    match best {
        Some(rest) => rest.to_string(),
        None => trimmed.to_string(),
    }
}

fn gh_env(cmd: &mut Command) {
    // gh chiama git al nostro posto: senza `sanitize` un `GIT_DIR` ereditato
    // farebbe leggere a gh un repository diverso da quello della cartella.
    crate::git_env::sanitize(cmd);
    cmd.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .env("LC_ALL", "C");
}

/// Valore di `--repo` per gh: su GitHub Enterprise serve `HOST/owner/repo`,
/// altrimenti gh cercherebbe il repository su github.com.
fn repo_flag(repo: &RemoteRepo, slug: &str) -> String {
    if repo.host.eq_ignore_ascii_case("github.com") {
        slug.to_string()
    } else {
        format!("{}/{slug}", repo.host)
    }
}

/// `owner/repo` di un repository padre: solo caratteri ammessi da GitHub,
/// perche' lo slug finisce poi in URL dell'API e in `--repo`.
fn valid_parent_slug(value: &str) -> bool {
    let mut parts = value.split('/');
    let (Some(owner), Some(repo), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    [owner, repo].iter().all(|part| {
        valid_segment(part)
            && part.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.')
            })
    })
}

/// Chiede a gh se il repository e' un fork e qual e' il padre.
/// `Err(())` = la chiamata non ha risposto (gh assente o non autenticata).
fn gh_parent_slug(gh: &Path, dir: &Path, host: &str, slug: &str) -> Result<Option<String>, ()> {
    let mut cmd = Command::new(gh);
    cmd.current_dir(dir);
    cmd.args(["api", &format!("repos/{slug}"), "--jq", ".parent.full_name // empty"]);
    if !host.eq_ignore_ascii_case("github.com") {
        cmd.args(["--hostname", host]);
    }
    gh_env(&mut cmd);
    let out = capture_with_timeout(&mut cmd, GH_TIMEOUT).map_err(|_| ())?.ok_or(())?;
    if !out.status.success() {
        return Err(());
    }
    let parent = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok((!parent.is_empty()).then_some(parent))
}

async fn rest_parent_slug(slug: &str, token: &str) -> Option<String> {
    let client = http_client().ok()?;
    let response = client
        .get(format!("https://api.github.com/repos/{slug}"))
        .bearer_auth(token)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let value: serde_json::Value = response.json().await.ok()?;
    let parent = value.get("parent")?.get("full_name")?.as_str()?;
    Some(parent.to_string())
}

async fn parent_full_name(repo: &RemoteRepo, dir: &Path, slug: &str) -> Option<String> {
    if let Some(gh) = find_authorized_gh_binary() {
        let dir = dir.to_path_buf();
        let host = repo.host.clone();
        let slug = slug.to_string();
        if let Ok(Ok(parent)) = blocking(move || gh_parent_slug(&gh, &dir, &host, &slug)).await {
            // gh ha risposto: il risultato e' definitivo.
            return parent;
        }
    }
    if repo.host.eq_ignore_ascii_case("github.com") {
        if let Some(token) = get_saved_token() {
            return rest_parent_slug(slug, &token).await;
        }
    }
    None
}

/// Repository di base della PR, risolto una volta per status, create e merge.
///
/// Se il repository di push e' un fork il padre e' quello che ospita la PR
/// (campo `parent` di GitHub). Il nome del remote `upstream` non basta: non
/// tutti i fork lo configurano e a volte punta a un repository diverso.
async fn resolve_base_repo(repo: &RemoteRepo, dir: &Path) -> RemoteRepo {
    if repo.provider != Provider::Github {
        return repo.clone();
    }
    let Some(slug) = repo.slug() else { return repo.clone() };
    let Some(parent) = parent_full_name(repo, dir, &slug).await else { return repo.clone() };
    if !valid_parent_slug(&parent) {
        return repo.clone();
    }
    let segments: Vec<String> = parent.split('/').map(str::to_string).collect();
    RemoteRepo { provider: repo.provider, host: repo.host.clone(), port: repo.port, segments }
}

/// gh e' autenticata su questo host? Serve per riconoscere GitHub Enterprise
/// su un host che non contiene «github» nel nome.
fn gh_authenticated_for(host: &str) -> bool {
    let Some(gh) = find_authorized_gh_binary() else { return false };
    let mut cmd = Command::new(gh);
    cmd.args(["auth", "status", "--hostname", host]);
    gh_env(&mut cmd);
    matches!(capture_with_timeout(&mut cmd, GH_TIMEOUT), Ok(Some(out)) if out.status.success())
}

fn github_credentials_available(repo: &RemoteRepo) -> bool {
    if repo.host.eq_ignore_ascii_case("github.com") {
        find_authorized_gh_binary().is_some() || get_saved_token().is_some()
    } else {
        gh_authenticated_for(&repo.host)
    }
}

/// Provider effettivo e disponibilita' dell'API completa. Un host sconosciuto
/// diventa GitHub solo se `gh` e' autenticata proprio li'.
fn effective_provider(repo: &RemoteRepo) -> (Provider, bool) {
    match repo.provider {
        Provider::Github => (Provider::Github, github_credentials_available(repo)),
        Provider::Other if gh_authenticated_for(&repo.host) => (Provider::Github, true),
        other => (other, false),
    }
}

fn api_base(repo: &RemoteRepo) -> String {
    if repo.host.eq_ignore_ascii_case("github.com") {
        "https://api.github.com".to_string()
    } else {
        format!("https://{}/api/v3", repo.authority())
    }
}

/// Il token salvato in `github.json` vale solo per github.com: mandarlo a un
/// host GitHub Enterprise lo consegnerebbe a un server che non lo ha emesso.
fn studio_token_for(repo: &RemoteRepo) -> Option<String> {
    if repo.host.eq_ignore_ascii_case("github.com") {
        get_saved_token()
    } else {
        None
    }
}

fn http_client() -> Result<reqwest::Client, GitOpError> {
    reqwest::Client::builder()
        .user_agent("OMP-Studio")
        .timeout(API_TIMEOUT)
        .build()
        .map_err(|e| {
            GitOpError::new(
                GitOpErrorCode::Network,
                crate::tr!(format!("Client HTTP non disponibile: {e}"), format!("HTTP client unavailable: {e}")),
            )
        })
}

fn classify_network_error(stderr: &str) -> GitOpErrorCode {
    let text = stderr.to_ascii_lowercase();
    if text.contains("authentication failed")
        || text.contains("could not read username")
        || text.contains("terminal prompts disabled")
        || text.contains("permission denied (publickey)")
        || text.contains("host key verification failed")
        || text.contains("http 401")
        || text.contains("http 403")
        || text.contains("must be logged in")
        || text.contains("authentication")
    {
        GitOpErrorCode::Auth
    } else if text.contains("repository not found") || text.contains("http 404") || text.contains("not found") {
        GitOpErrorCode::NotFound
    } else if text.contains("rate limit") || text.contains("secondary rate") {
        GitOpErrorCode::Rejected
    } else {
        GitOpErrorCode::Network
    }
}

fn git_error(dir: &Path, args: &[&str], timeout: Duration) -> Result<Output, GitOpError> {
    match run_git(dir, args, timeout) {
        Some(out) if out.status.success() => Ok(out),
        Some(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Err(GitOpError::with_detail(
                classify_network_error(&stderr),
                crate::tr!("Operazione git sul remoto non riuscita", "Remote git operation failed"),
                if stderr.is_empty() { format!("git {}", args.join(" ")) } else { stderr },
            ))
        }
        None => Err(GitOpError::new(
            GitOpErrorCode::Timeout,
            crate::tr!(
                format!("git non ha risposto entro {} secondi", timeout.as_secs()),
                format!("git did not answer within {} seconds", timeout.as_secs())
            ),
        )),
    }
}

// ─── Tipi del contratto ──────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrCapability {
    pub provider: String,
    pub api: bool,
    pub compare_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrCheck {
    pub name: String,
    pub state: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrChecks {
    pub state: String,
    pub total: u32,
    pub passed: u32,
    pub failed: u32,
    pub pending: u32,
    pub items: Vec<PrCheck>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrInfo {
    pub number: u64,
    pub url: String,
    pub title: String,
    pub state: String,
    pub draft: bool,
    pub base_ref: String,
    pub head_ref: String,
    pub head_sha: Option<String>,
    pub mergeable: String,
    pub review_decision: Option<String>,
    pub checks: PrChecks,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrMergeResult {
    pub merged: bool,
    pub queued: bool,
    pub message: Option<String>,
}

// ─── Mapping gh / REST -> PrInfo ─────────────────────────────────────────

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct GhCheck {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    context: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    target_url: Option<String>,
    #[serde(default)]
    details_url: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct GhPrOwner {
    #[serde(default)]
    login: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GhPrView {
    number: u64,
    url: String,
    title: String,
    state: String,
    #[serde(default)]
    is_draft: bool,
    base_ref_name: String,
    head_ref_name: String,
    #[serde(default)]
    head_ref_oid: Option<String>,
    #[serde(default)]
    mergeable: Option<String>,
    #[serde(default)]
    review_decision: Option<String>,
    #[serde(default)]
    status_check_rollup: Option<Vec<GhCheck>>,
    #[serde(default)]
    head_repository_owner: Option<GhPrOwner>,
}

fn map_pr_state(state: &str) -> &'static str {
    match state.to_ascii_uppercase().as_str() {
        "MERGED" => "merged",
        "CLOSED" => "closed",
        _ => "open",
    }
}

fn map_mergeable(value: Option<&str>) -> &'static str {
    match value.map(str::to_ascii_uppercase).as_deref() {
        Some("MERGEABLE") => "mergeable",
        Some("CONFLICTING") => "conflicting",
        _ => "unknown",
    }
}

fn map_review_decision(value: Option<&str>) -> Option<String> {
    match value.map(str::to_ascii_uppercase).as_deref() {
        Some("APPROVED") => Some("approved".to_string()),
        Some("CHANGES_REQUESTED") => Some("changes_requested".to_string()),
        Some("REVIEW_REQUIRED") => Some("review_required".to_string()),
        _ => None,
    }
}

/// Stato di un singolo check: CheckRun usa `status`+`conclusion`, StatusContext
/// usa `state`. NON COMPLETED e PENDING/EXPECTED sono «in attesa», non errori.
fn check_state(status: Option<&str>, conclusion: Option<&str>, state: Option<&str>) -> &'static str {
    if let Some(status) = status {
        if !status.eq_ignore_ascii_case("COMPLETED") {
            return "pending";
        }
        return match conclusion.map(str::to_ascii_uppercase).as_deref() {
            Some("SUCCESS") => "success",
            Some("SKIPPED") | Some("NEUTRAL") | None => "none",
            Some(_) => "failure",
        };
    }
    match state.map(str::to_ascii_uppercase).as_deref() {
        Some("SUCCESS") => "success",
        Some("PENDING") | Some("EXPECTED") => "pending",
        Some("FAILURE") | Some("ERROR") => "failure",
        _ => "none",
    }
}

fn checks_summary(items: Vec<PrCheck>) -> PrChecks {
    let passed = items.iter().filter(|c| c.state == "success").count() as u32;
    let failed = items.iter().filter(|c| c.state == "failure").count() as u32;
    let pending = items.iter().filter(|c| c.state == "pending").count() as u32;
    let state = if failed > 0 {
        "failure"
    } else if pending > 0 {
        "pending"
    } else if passed > 0 {
        "success"
    } else {
        "none"
    };
    PrChecks { state: state.to_string(), total: items.len() as u32, passed, failed, pending, items }
}

fn gh_checks(items: Option<Vec<GhCheck>>) -> PrChecks {
    let mapped = items
        .unwrap_or_default()
        .into_iter()
        .map(|check| {
            let name = check
                .name
                .or(check.context)
                .unwrap_or_else(|| "check".to_string());
            let state = check_state(
                check.status.as_deref(),
                check.conclusion.as_deref(),
                check.state.as_deref(),
            );
            let url = check.details_url.or(check.target_url);
            PrCheck { name, state: state.to_string(), url }
        })
        .collect();
    checks_summary(mapped)
}

impl From<GhPrView> for PrInfo {
    fn from(view: GhPrView) -> Self {
        PrInfo {
            number: view.number,
            url: view.url,
            title: view.title,
            state: map_pr_state(&view.state).to_string(),
            draft: view.is_draft,
            base_ref: view.base_ref_name,
            head_ref: view.head_ref_name,
            head_sha: view.head_ref_oid,
            mergeable: map_mergeable(view.mergeable.as_deref()).to_string(),
            review_decision: map_review_decision(view.review_decision.as_deref()),
            checks: gh_checks(view.status_check_rollup),
        }
    }
}

/// Testo JSON di `gh pr view --json ...` -> `PrInfo`.
#[cfg(test)]
fn pr_info_from_gh_json(json: &str) -> Option<PrInfo> {
    serde_json::from_str::<GhPrView>(json).ok().map(PrInfo::from)
}

/// Sceglie fra le PR elencate da gh quella del ramo e del proprietario del
/// push: una PR omonima di un fork altrui non deve essere mostrata ne'
/// proposta per il merge. Preferisce la PR aperta e non ripiega mai su una PR
/// di un altro proprietario.
fn select_pr_for_head(list: Vec<GhPrView>, branch: &str, owner: &str) -> Option<PrInfo> {
    let own: Vec<GhPrView> = list
        .into_iter()
        .filter(|pr| {
            pr.head_ref_name == branch
                && pr
                    .head_repository_owner
                    .as_ref()
                    .and_then(|owner| owner.login.as_deref())
                    .is_some_and(|login| login.eq_ignore_ascii_case(owner))
        })
        .collect();
    let index = own
        .iter()
        .position(|pr| map_pr_state(&pr.state) == "open")
        .unwrap_or(0);
    own.into_iter().nth(index).map(PrInfo::from)
}

/// Testo JSON di `gh pr list --json ...` -> `PrInfo` della PR del ramo.
fn pr_info_from_gh_list(json: &str, branch: &str, owner: &str) -> Option<PrInfo> {
    let list: Vec<GhPrView> = serde_json::from_str(json).ok()?;
    select_pr_for_head(list, branch, owner)
}

#[derive(Debug, Deserialize, Default)]
struct RestPrRef {
    #[serde(rename = "ref", default)]
    name: String,
    #[serde(default)]
    sha: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RestPr {
    number: u64,
    html_url: String,
    title: String,
    state: String,
    #[serde(default)]
    draft: bool,
    base: RestPrRef,
    head: RestPrRef,
    #[serde(default)]
    mergeable: Option<bool>,
    #[serde(default)]
    merged_at: Option<String>,
}

impl RestPr {
    fn into_info(self, checks: PrChecks) -> PrInfo {
        let state = if self.merged_at.is_some() {
            "merged"
        } else {
            map_pr_state(&self.state)
        };
        let mergeable = match self.mergeable {
            Some(true) => "mergeable",
            Some(false) => "conflicting",
            None => "unknown",
        };
        PrInfo {
            number: self.number,
            url: self.html_url,
            title: self.title,
            state: state.to_string(),
            draft: self.draft,
            base_ref: self.base.name,
            head_ref: self.head.name,
            head_sha: self.head.sha,
            mergeable: mergeable.to_string(),
            review_decision: None,
            checks,
        }
    }
}

#[derive(Debug, Deserialize, Default)]
struct RestCheckRun {
    #[serde(default)]
    name: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    details_url: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct RestCheckRuns {
    #[serde(default)]
    check_runs: Vec<RestCheckRun>,
}

#[derive(Debug, Deserialize, Default)]
struct RestStatus {
    #[serde(default)]
    context: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    target_url: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct RestCombinedStatus {
    #[serde(default)]
    statuses: Vec<RestStatus>,
}

// ─── Contesto GitHub ─────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct GithubTarget {
    dir: PathBuf,
    branch: String,
    remote_name: String,
    repo: RemoteRepo,
}

/// Risolve il repository GitHub del ramo (provider effettivo). `None` per i
/// forge senza API e per i repository local-only.
fn github_target(dir: &Path, branch: &str) -> Option<GithubTarget> {
    if branch.trim().is_empty() {
        return None;
    }
    let remote_name = push_remote_name(dir, branch);
    let repo = remote_repo(dir, &remote_name)?;
    let (provider, _) = effective_provider(&repo);
    if provider != Provider::Github {
        return None;
    }
    let mut repo = repo;
    repo.provider = Provider::Github;
    Some(GithubTarget { dir: dir.to_path_buf(), branch: branch.trim().to_string(), remote_name, repo })
}

fn repo_for_merge(dir: &Path) -> Option<GithubTarget> {
    // Il repository di partenza e' `origin`; il padre di un fork lo risolve
    // `resolve_base_repo` interrogando GitHub, non il nome del remote.
    let mut repo = remote_repo(dir, "origin").or_else(|| {
        let out = run_git(dir, &["remote"], GH_TIMEOUT)?;
        if !out.status.success() {
            return None;
        }
        let first = String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())?
            .to_string();
        remote_repo(dir, &first)
    })?;
    let (provider, _) = effective_provider(&repo);
    if provider != Provider::Github {
        return None;
    }
    repo.provider = Provider::Github;
    Some(GithubTarget {
        dir: dir.to_path_buf(),
        branch: String::new(),
        remote_name: "origin".to_string(),
        repo,
    })
}

/// `owner` del repository su cui si apre la PR (quello del remote di push).
fn head_owner(repo: &RemoteRepo) -> Option<String> {
    repo.segments.first().cloned().filter(|owner| !owner.is_empty())
}

// ─── pr_capability ───────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrCapabilityArgs {
    pub project_path: String,
    pub branch: String,
    pub base: Option<String>,
}

#[tauri::command]
pub async fn pr_capability(args: PrCapabilityArgs) -> Result<PrCapability, GitOpError> {
    let dir = PathBuf::from(args.project_path.trim());
    if !dir.exists() {
        return Err(not_found_path(&args.project_path));
    }
    let branch = args.branch.trim().to_string();
    let base = args.base.map(|b| b.trim().to_string()).filter(|b| !b.is_empty());
    blocking(move || capability_sync(&dir, &branch, base.as_deref())).await?
}

fn capability_sync(dir: &Path, branch: &str, base: Option<&str>) -> Result<PrCapability, GitOpError> {
    // Senza un ramo la pagina «nuova PR» non avrebbe un ramo di origine.
    let Some(repo) = push_repo(dir, branch).filter(|_| !branch.trim().is_empty()) else {
        return Ok(PrCapability { provider: "other".to_string(), api: false, compare_url: None });
    };
    let (provider, api) = effective_provider(&repo);
    let mut effective = repo;
    effective.provider = provider;
    let base = base.map(|base| normalize_base(dir, base));
    let compare_url = base.as_deref().and_then(|base| compare_url(&effective, base, branch));
    Ok(PrCapability { provider: provider.code().to_string(), api, compare_url })
}

fn not_found_path(path: &str) -> GitOpError {
    GitOpError::new(
        GitOpErrorCode::NotFound,
        crate::tr!(format!("Percorso '{path}' non trovato"), format!("Path '{path}' not found")),
    )
}

// ─── pr_status ───────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrStatusArgs {
    pub project_path: String,
    pub branch: String,
}

/// Stato della PR del ramo. La lettura non e' un errore a vista: senza rete,
/// senza credenziali o senza PR risponde `null` e la UI mostra solo «Crea PR».
#[tauri::command]
pub async fn pr_status(args: PrStatusArgs) -> Result<Option<PrInfo>, GitOpError> {
    let dir = PathBuf::from(args.project_path.trim());
    if !dir.exists() {
        return Err(not_found_path(&args.project_path));
    }
    let branch = args.branch.trim().to_string();
    let Some(target) = blocking(move || github_target(&dir, &branch)).await? else {
        return Ok(None);
    };
    let base = resolve_base_repo(&target.repo, &target.dir).await;

    // 1. gh CLI (preferita: stato, draft, review e rollup arrivano insieme).
    let gh_target = target.clone();
    let gh_base = base.clone();
    if let Ok(Some(info)) = blocking(move || gh_pr_status(&gh_target, &gh_base)).await {
        return Ok(Some(info));
    }

    // 2. REST con il token di Studio (solo github.com, vedi `studio_token_for`).
    if let Some(token) = studio_token_for(&base) {
        if let Ok(Some(info)) = rest_pr_status(&target, &base, &token).await {
            return Ok(Some(info));
        }
    }
    Ok(None)
}

/// PR del ramo nel repository di base. Si usa `gh pr list --head <ramo>` e non
/// `gh pr view <ramo>`: `view` interpreta un nome di ramo fatto solo di cifre
/// come numero di PR e mostrerebbe la PR sbagliata.
fn gh_pr_status(target: &GithubTarget, base: &RemoteRepo) -> Option<PrInfo> {
    let gh = find_authorized_gh_binary()?;
    let slug = base.slug()?;
    let owner = head_owner(&target.repo)?;
    let mut cmd = Command::new(gh);
    cmd.current_dir(&target.dir);
    cmd.args(["pr", "list", "--head", &target.branch, "--state", "all", "--limit", GH_PR_LIST_LIMIT]);
    cmd.args(["--json", GH_PR_FIELDS, "--repo", &repo_flag(base, &slug)]);
    gh_env(&mut cmd);
    let out = capture_with_timeout(&mut cmd, GH_TIMEOUT).ok()??;
    if !out.status.success() {
        return None;
    }
    pr_info_from_gh_list(&String::from_utf8_lossy(&out.stdout), &target.branch, &owner)
}

async fn rest_pr_status(
    target: &GithubTarget,
    base: &RemoteRepo,
    token: &str,
) -> Result<Option<PrInfo>, GitOpError> {
    let Some(slug) = base.slug() else { return Ok(None) };
    let Some(owner) = head_owner(&target.repo) else { return Ok(None) };
    let client = http_client()?;
    let url = format!("{}/repos/{slug}/pulls", api_base(base));
    let response = client
        .get(&url)
        .bearer_auth(token)
        .query(&[("state", "all"), ("per_page", "10")])
        .query(&[("head", format!("{owner}:{}", target.branch))])
        .send()
        .await
        .map_err(|e| network_error(&e))?;
    if !response.status().is_success() {
        return Ok(None);
    }
    let pulls: Vec<RestPr> = match response.json().await {
        Ok(pulls) => pulls,
        Err(_) => return Ok(None),
    };
    // Preferisce la PR aperta; altrimenti la piu' recente restituita da GitHub.
    let index = pulls
        .iter()
        .position(|pr| pr.state.eq_ignore_ascii_case("open"))
        .unwrap_or(0);
    let Some(pr) = pulls.into_iter().nth(index) else { return Ok(None) };
    let sha = pr.head.sha.clone();
    let checks = rest_checks(&client, base, token, sha.as_deref()).await;
    Ok(Some(pr.into_info(checks)))
}

/// Stato dei check non verificabile: una lettura fallita non deve sembrare
/// verde ne' «nessun check», perche' il merge resterebbe abilitato.
fn checks_unknown() -> PrChecks {
    PrChecks { state: "unknown".to_string(), total: 0, passed: 0, failed: 0, pending: 0, items: Vec::new() }
}

async fn rest_checks(
    client: &reqwest::Client,
    repo: &RemoteRepo,
    token: &str,
    sha: Option<&str>,
) -> PrChecks {
    let Some(slug) = repo.slug() else { return checks_summary(Vec::new()) };
    rest_checks_for(client, &api_base(repo), &slug, token, sha).await
}

/// Dopo `<url>` nella testata `Link`, con `rel="next"`, c'e' la pagina
/// successiva; `None` se e' l'ultima o l'intestazione manca.
fn next_page_link(header: Option<&str>) -> Option<String> {
    let header = header?;
    for part in header.split(',') {
        let mut sections = part.split(';');
        let Some(target) = sections.next() else { continue };
        let Some(target) = target
            .trim()
            .strip_prefix('<')
            .and_then(|value| value.strip_suffix('>'))
        else {
            continue;
        };
        if sections.any(|attr| attr.trim() == "rel=\"next\"") {
            return Some(target.to_string());
        }
    }
    None
}

/// Legge tutte le pagine di un endpoint REST GitHub finche' c'e' un `next`.
/// Un errore di rete, HTTP o JSON e' un `Err`: chi chiama non puo' ricavarne
/// uno stato verde o vuoto.
async fn rest_get_pages<T: DeserializeOwned>(
    client: &reqwest::Client,
    token: &str,
    url: &str,
) -> Result<Vec<T>, ()> {
    let mut next = Some(format!("{url}?per_page=100"));
    let mut pages = Vec::new();
    let mut requested = 0u8;
    while let Some(page_url) = next.take() {
        requested += 1;
        // Difesa contro un header Link che rimanda alla stessa pagina.
        if requested > 20 {
            return Err(());
        }
        let response = client
            .get(&page_url)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|_| ())?;
        if !response.status().is_success() {
            return Err(());
        }
        let next_link = response
            .headers()
            .get("link")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| next_page_link(Some(value)));
        pages.push(response.json::<T>().await.map_err(|_| ())?);
        next = next_link;
    }
    Ok(pages)
}

async fn rest_checks_for(
    client: &reqwest::Client,
    api: &str,
    slug: &str,
    token: &str,
    sha: Option<&str>,
) -> PrChecks {
    let Some(sha) = sha.filter(|sha| !sha.is_empty()) else { return checks_summary(Vec::new()) };
    let mut items = Vec::new();

    let runs_url = format!("{api}/repos/{slug}/commits/{sha}/check-runs");
    let pages = match rest_get_pages::<RestCheckRuns>(client, token, &runs_url).await {
        Ok(pages) => pages,
        Err(()) => return checks_unknown(),
    };
    for page in pages {
        for run in page.check_runs {
            let state = check_state(Some(&run.status), run.conclusion.as_deref(), None);
            items.push(PrCheck { name: run.name, state: state.to_string(), url: run.details_url });
        }
    }

    let status_url = format!("{api}/repos/{slug}/commits/{sha}/status");
    let pages = match rest_get_pages::<RestCombinedStatus>(client, token, &status_url).await {
        Ok(pages) => pages,
        Err(()) => return checks_unknown(),
    };
    for page in pages {
        for status in page.statuses {
            let state = check_state(None, None, Some(&status.state));
            items.push(PrCheck { name: status.context, state: state.to_string(), url: status.target_url });
        }
    }

    checks_summary(items)
}

fn network_error(error: &reqwest::Error) -> GitOpError {
    GitOpError::new(
        GitOpErrorCode::Network,
        crate::tr!(
            format!("Richiesta a GitHub non riuscita: {error}"),
            format!("GitHub request failed: {error}")
        ),
    )
}

fn api_error(status: reqwest::StatusCode, body: &str) -> GitOpError {
    let code = match status.as_u16() {
        401 | 403 => GitOpErrorCode::Auth,
        404 => GitOpErrorCode::NotFound,
        405 | 409 | 422 => GitOpErrorCode::Rejected,
        429 => GitOpErrorCode::Rejected,
        _ => GitOpErrorCode::Network,
    };
    GitOpError::with_detail(
        code,
        crate::tr!(
            format!("GitHub ha risposto {}", status.as_u16()),
            format!("GitHub answered {}", status.as_u16())
        ),
        body.lines().next().unwrap_or("").trim().to_string(),
    )
}

// ─── pr_create ───────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrCreateArgs {
    pub project_path: String,
    pub branch: String,
    pub base: String,
    pub title: String,
    pub body: String,
    pub draft: bool,
}

#[derive(Debug, Clone)]
struct CreatePlan {
    target: GithubTarget,
    base_repo: RemoteRepo,
    base: String,
    head_owner: String,
    title: String,
    body: String,
    draft: bool,
}

#[tauri::command]
pub async fn pr_create(args: PrCreateArgs) -> Result<PrInfo, GitOpError> {
    let dir = PathBuf::from(args.project_path.trim());
    if !dir.exists() {
        return Err(not_found_path(&args.project_path));
    }
    let branch = args.branch.trim().to_string();
    if branch.is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::InvalidName,
            crate::tr!("Ramo di origine mancante", "Missing source branch"),
        ));
    }
    let base = args.base.trim().to_string();
    if base.is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::InvalidName,
            crate::tr!("Ramo di destinazione mancante", "Missing target branch"),
        ));
    }
    // Un titolo vuoto produrrebbe un errore di gh poco comprensibile: il nome
    // del ramo e' un ripiego sempre valido.
    let title = if args.title.trim().is_empty() { branch.clone() } else { args.title.trim().to_string() };
    let body = args.body;
    let draft = args.draft;

    let (target, head_owner, base) = blocking(move || {
        let (target, head_owner) = prepare_create(&dir, &branch)?;
        let base = normalize_base(&dir, &base);
        Ok::<_, GitOpError>((target, head_owner, base))
    })
    .await??;
    let base_repo = resolve_base_repo(&target.repo, &target.dir).await;
    let plan = CreatePlan { target, base_repo, base, head_owner, title, body, draft };

    if let Some(gh) = find_authorized_gh_binary() {
        let same_repo = plan.target.repo.slug() == plan.base_repo.slug()
            && plan.target.repo.host.eq_ignore_ascii_case(&plan.base_repo.host);
        let org_fork = if same_repo {
            false
        } else {
            let gh_for_check = gh.clone();
            let dir = plan.target.dir.clone();
            let host = plan.target.repo.host.clone();
            let owner = plan.head_owner.clone();
            blocking(move || owner_is_organization(&gh_for_check, &dir, &host, &owner))
                .await
                .unwrap_or(false)
        };
        // Per un fork di organizzazione `gh pr create --head org:ramo` non
        // funziona: con un token si passa direttamente all'API REST.
        if !(org_fork && studio_token_for(&plan.base_repo).is_some()) {
            let plan_for_gh = plan.clone();
            match blocking(move || gh_create(&gh, &plan_for_gh)).await {
                Ok(Ok(info)) => return Ok(info),
                // gh installata ma non autenticata: se c'e' il token si prova la API.
                Ok(Err(err)) if err.code == GitOpErrorCode::Auth => {}
                Ok(Err(err)) => return Err(err),
                Err(err) => return Err(err),
            }
        }
    }

    let token = studio_token_for(&plan.base_repo).ok_or_else(|| {
        GitOpError::new(
            GitOpErrorCode::Auth,
            crate::tr!(
                "GitHub non e' collegato: accedi per creare la PR",
                "GitHub is not connected: sign in to create the PR"
            ),
        )
    })?;
    rest_create(&plan, &token).await
}

/// Il proprietario e' un'organizzazione? `gh pr create --head` accetta solo
/// utenti nella forma `utente:ramo` per un fork di organizzazione (cli/cli#10093).
fn owner_is_organization(gh: &Path, dir: &Path, host: &str, owner: &str) -> bool {
    let mut cmd = Command::new(gh);
    cmd.current_dir(dir);
    cmd.args(["api", &format!("users/{owner}"), "--jq", ".type // empty"]);
    if !host.eq_ignore_ascii_case("github.com") {
        cmd.args(["--hostname", host]);
    }
    gh_env(&mut cmd);
    match capture_with_timeout(&mut cmd, GH_TIMEOUT) {
        Ok(Some(out)) if out.status.success() => {
            String::from_utf8_lossy(&out.stdout).trim().eq_ignore_ascii_case("organization")
        }
        _ => false,
    }
}

/// Valore di `--head` per `gh pr create`: quando repository di push e di base
/// coincidono basta il nome del ramo, perche' gh rifiuta `organizzazione:ramo`
/// sullo stesso repository (cli/cli#10093). Con un fork serve il proprietario.
fn head_arg(push: &RemoteRepo, base: &RemoteRepo, head_owner: &str, branch: &str) -> String {
    if push.slug() == base.slug() && push.host.eq_ignore_ascii_case(&base.host) {
        branch.to_string()
    } else {
        format!("{head_owner}:{branch}")
    }
}

fn prepare_create(dir: &Path, branch: &str) -> Result<(GithubTarget, String), GitOpError> {
    let Some(target) = github_target(dir, branch) else {
        return Err(GitOpError::new(
            GitOpErrorCode::Unsupported,
            crate::tr!(
                "Questo remote non supporta le PR da Studio: apri la pagina nel browser",
                "This remote does not support PRs from Studio: open the page in the browser"
            ),
        ));
    };
    let Some(owner) = head_owner(&target.repo) else {
        return Err(GitOpError::new(
            GitOpErrorCode::Unsupported,
            crate::tr!("Owner del repository non riconosciuto", "Repository owner not recognized"),
        ));
    };

    // Il ramo deve esistere sul remoto: `gh pr create --head` non fa push.
    let refspec = format!("refs/heads/{branch}");
    let out = git_error(
        dir,
        &["ls-remote", "--heads", &target.remote_name, &refspec],
        REMOTE_TIMEOUT,
    )?;
    if String::from_utf8_lossy(&out.stdout).trim().is_empty() {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NoUpstream,
            crate::tr!(
                format!("Il ramo '{branch}' non e' pubblicato sul remoto"),
                format!("Branch '{branch}' is not pushed to the remote")
            ),
            target.remote_name.clone(),
        ));
    }

    Ok((target, owner))
}

struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Corpo della PR su file temporaneo: `--body` in argv verrebbe troncato dal
/// limite di riga di comando di Windows e comparirebbe in `ps`.
fn write_body_file(body: &str) -> Result<TempFile, GitOpError> {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let path = std::env::temp_dir().join(format!("omp-pr-body-{}-{nanos}.md", std::process::id()));
    std::fs::write(&path, body).map_err(|e| {
        GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!(
                format!("Scrittura del corpo della PR fallita: {e}"),
                format!("Writing the PR body failed: {e}")
            ),
        )
    })?;
    Ok(TempFile(path))
}

fn gh_create(gh: &Path, plan: &CreatePlan) -> Result<PrInfo, GitOpError> {
    let Some(base_slug) = plan.base_repo.slug() else {
        return Err(GitOpError::new(
            GitOpErrorCode::Unsupported,
            crate::tr!("Nome del repository di base non riconosciuto", "Base repository name not recognized"),
        ));
    };
    let body_file = write_body_file(&plan.body)?;
    let mut cmd = Command::new(gh);
    cmd.current_dir(&plan.target.dir);
    cmd.args(["pr", "create", "--base", plan.base.as_str()]);
    let head = head_arg(&plan.target.repo, &plan.base_repo, &plan.head_owner, &plan.target.branch);
    cmd.args(["--head", head.as_str()]);
    cmd.args(["--title", plan.title.as_str(), "--body-file"]);
    cmd.arg(&body_file.0);
    // Il repository della PR e' sempre quello di base: con un fork non e'
    // quello di push e gh altrimenti aprirebbe la PR sul fork.
    let repo_arg = repo_flag(&plan.base_repo, &base_slug);
    cmd.args(["--repo", repo_arg.as_str()]);
    if plan.draft {
        cmd.arg("--draft");
    }
    gh_env(&mut cmd);

    let out = capture_with_timeout(&mut cmd, GH_WRITE_TIMEOUT).map_err(|e| {
        GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!(format!("Avvio di gh fallito: {e}"), format!("Starting gh failed: {e}")),
        )
    })?;
    let Some(out) = out else {
        return Err(GitOpError::new(
            GitOpErrorCode::Timeout,
            crate::tr!(
                "GitHub non ha risposto entro 60 secondi",
                "GitHub did not answer within 60 seconds"
            ),
        ));
    };
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if !out.status.success() {
        let text = format!("{stderr}\n{stdout}").to_ascii_lowercase();
        let code = if text.contains("already exists") {
            GitOpErrorCode::AlreadyExists
        } else if text.contains("head branch") && text.contains("not found") {
            GitOpErrorCode::NoUpstream
        } else {
            classify_network_error(&stderr)
        };
        return Err(GitOpError::with_detail(
            code,
            crate::tr!("Creazione della PR non riuscita", "Creating the PR failed"),
            if stderr.is_empty() { stdout.trim().to_string() } else { stderr },
        ));
    }

    // Stato completo subito dopo: la PR esiste, gh la sa gia' leggere nel
    // repository di base (che con un fork non e' quello di push).
    if let Some(info) = gh_pr_status(&plan.target, &plan.base_repo) {
        return Ok(info);
    }
    let (url, number) = parse_pr_url(&stdout).ok_or_else(|| {
        GitOpError::with_detail(
            GitOpErrorCode::Git,
            crate::tr!("Risposta di gh pr create non riconosciuta", "Unrecognized gh pr create answer"),
            stdout.trim().to_string(),
        )
    })?;
    Ok(PrInfo {
        number,
        url,
        title: plan.title.clone(),
        state: "open".to_string(),
        draft: plan.draft,
        base_ref: plan.base.clone(),
        head_ref: plan.target.branch.clone(),
        head_sha: None,
        mergeable: "unknown".to_string(),
        review_decision: None,
        checks: checks_summary(Vec::new()),
    })
}

fn parse_pr_url(text: &str) -> Option<(String, u64)> {
    for line in text.lines().rev() {
        let Some(idx) = line.find("http") else { continue };
        let url = line[idx..]
            .trim()
            .trim_end_matches(['.', ',', ')', '"', '\''])
            .to_string();
        if let Some((_, tail)) = url.rsplit_once("/pull/") {
            if let Ok(number) = tail.parse::<u64>() {
                return Some((url, number));
            }
        }
    }
    None
}

async fn rest_create(plan: &CreatePlan, token: &str) -> Result<PrInfo, GitOpError> {
    let Some(base_slug) = plan.base_repo.slug() else {
        return Err(GitOpError::new(
            GitOpErrorCode::Unsupported,
            crate::tr!("Nome del repository di base non riconosciuto", "Base repository name not recognized"),
        ));
    };
    let client = http_client()?;
    let response = client
        .post(format!("{}/repos/{base_slug}/pulls", api_base(&plan.base_repo)))
        .bearer_auth(token)
        .json(&serde_json::json!({
            "title": plan.title,
            "body": plan.body,
            "head": format!("{}:{}", plan.head_owner, plan.target.branch),
            "base": plan.base,
            "draft": plan.draft,
        }))
        .send()
        .await
        .map_err(|e| network_error(&e))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(api_error(status, &body));
    }
    let pr: RestPr = response.json().await.map_err(|e| network_error(&e))?;
    Ok(pr.into_info(checks_summary(Vec::new())))
}

// ─── pr_merge ────────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrMergeArgs {
    pub project_path: String,
    pub number: u64,
    pub method: String,
    pub head_sha: Option<String>,
}

#[tauri::command]
pub async fn pr_merge(args: PrMergeArgs) -> Result<PrMergeResult, GitOpError> {
    let dir = PathBuf::from(args.project_path.trim());
    if !dir.exists() {
        return Err(not_found_path(&args.project_path));
    }
    let method = match args.method.trim().to_ascii_lowercase().as_str() {
        "merge" => "merge",
        "squash" => "squash",
        "rebase" => "rebase",
        other => {
            return Err(GitOpError::new(
                GitOpErrorCode::Unsupported,
                crate::tr!(
                    format!("Strategia di merge '{other}' non valida"),
                    format!("Invalid merge method '{other}'")
                ),
            ))
        }
    }
    .to_string();
    let head_sha = args.head_sha.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let number = args.number;

    let target = blocking(move || repo_for_merge(&dir)).await?.ok_or_else(|| {
        GitOpError::new(
            GitOpErrorCode::Unsupported,
            crate::tr!(
                "Questo remote non supporta il merge delle PR da Studio",
                "This remote does not support PR merge from Studio"
            ),
        )
    })?;
    let base = resolve_base_repo(&target.repo, &target.dir).await;

    if let Some(gh) = find_authorized_gh_binary() {
        let target_for_gh = target.clone();
        let base_for_gh = base.clone();
        let method_for_gh = method.clone();
        let head_sha_for_gh = head_sha.clone();
        match blocking(move || {
            gh_merge(&gh, &target_for_gh, &base_for_gh, number, &method_for_gh, head_sha_for_gh.as_deref())
        })
        .await
        {
            Ok(Ok(result)) => return Ok(result),
            // gh installata ma non autenticata: se c'e' il token si prova la API.
            Ok(Err(err)) if err.code == GitOpErrorCode::Auth => {}
            Ok(Err(err)) => return Err(err),
            Err(err) => return Err(err),
        }
    }

    let token = studio_token_for(&base).ok_or_else(|| {
        GitOpError::new(
            GitOpErrorCode::Auth,
            crate::tr!(
                "GitHub non e' collegato: accedi per unire la PR",
                "GitHub is not connected: sign in to merge the PR"
            ),
        )
    })?;
    rest_merge(&base, &token, number, &method, head_sha.as_deref()).await
}

/// Stato della PR riletto dopo `gh pr merge`: con la merge queue di GitHub
/// `gh` esce con successo anche solo accodando la PR, quindi «unita» vale
/// solo se lo stato riletto e' davvero MERGED.
fn gh_pr_is_merged(gh: &Path, target: &GithubTarget, base: &RemoteRepo, number: u64) -> bool {
    #[derive(Deserialize)]
    struct PrState {
        state: String,
    }
    let Some(slug) = base.slug() else { return false };
    let mut cmd = Command::new(gh);
    cmd.current_dir(&target.dir);
    cmd.args(["pr", "view", &number.to_string(), "--repo", &repo_flag(base, &slug), "--json", "state"]);
    gh_env(&mut cmd);
    let Ok(Some(out)) = capture_with_timeout(&mut cmd, GH_TIMEOUT) else { return false };
    if !out.status.success() {
        return false;
    }
    serde_json::from_slice::<PrState>(&out.stdout)
        .map(|view| view.state.eq_ignore_ascii_case("MERGED"))
        .unwrap_or(false)
}

fn gh_merge(
    gh: &Path,
    target: &GithubTarget,
    base: &RemoteRepo,
    number: u64,
    method: &str,
    head_sha: Option<&str>,
) -> Result<PrMergeResult, GitOpError> {
    let Some(slug) = base.slug() else {
        return Err(GitOpError::new(
            GitOpErrorCode::Unsupported,
            crate::tr!("Nome del repository non riconosciuto", "Repository name not recognized"),
        ));
    };
    let mut cmd = Command::new(gh);
    cmd.current_dir(&target.dir);
    let flag = format!("--{method}");
    let repo_arg = repo_flag(base, &slug);
    cmd.args(["pr", "merge", &number.to_string(), "--repo", repo_arg.as_str(), &flag]);
    if let Some(sha) = head_sha {
        // Se qualcuno ha pushato nel frattempo il merge fallisce invece di
        // unire commit che l'utente non ha visto.
        cmd.args(["--match-head-commit", sha]);
    }
    // Niente `--delete-branch`: Studio chiede subito dopo se eliminare il ramo
    // (locale e, se scelto, remoto).
    gh_env(&mut cmd);

    let out = capture_with_timeout(&mut cmd, GH_WRITE_TIMEOUT).map_err(|e| {
        GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!(format!("Avvio di gh fallito: {e}"), format!("Starting gh failed: {e}")),
        )
    })?;
    let Some(out) = out else {
        return Err(GitOpError::new(
            GitOpErrorCode::Timeout,
            crate::tr!(
                "GitHub non ha risposto entro 60 secondi",
                "GitHub did not answer within 60 seconds"
            ),
        ));
    };
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if out.status.success() {
        let merged = gh_pr_is_merged(gh, target, base, number);
        return Ok(PrMergeResult {
            merged,
            queued: !merged,
            message: (!stdout.is_empty()).then_some(stdout),
        });
    }

    let text = format!("{stderr}\n{stdout}").to_ascii_lowercase();
    if text.contains("already merged") {
        return Ok(PrMergeResult {
            merged: true,
            queued: false,
            message: Some(crate::tr!("La PR era gia' unita", "The PR was already merged").to_string()),
        });
    }
    let code = if text.contains("protected branch") || text.contains("protected") {
        GitOpErrorCode::Protected
    } else if text.contains("not mergeable") || text.contains("conflict") {
        GitOpErrorCode::Conflict
    } else if text.contains("head commit") || text.contains("was modified") {
        GitOpErrorCode::Rejected
    } else {
        classify_network_error(&stderr)
    };
    Err(GitOpError::with_detail(
        code,
        crate::tr!("Merge della PR non riuscito", "Merging the PR failed"),
        if stderr.is_empty() { stdout } else { stderr },
    ))
}

async fn rest_merge(
    base: &RemoteRepo,
    token: &str,
    number: u64,
    method: &str,
    head_sha: Option<&str>,
) -> Result<PrMergeResult, GitOpError> {
    let Some(slug) = base.slug() else {
        return Err(GitOpError::new(
            GitOpErrorCode::Unsupported,
            crate::tr!("Nome del repository non riconosciuto", "Repository name not recognized"),
        ));
    };
    let client = http_client()?;
    let mut body = serde_json::json!({ "merge_method": method });
    if let Some(sha) = head_sha {
        body["sha"] = serde_json::Value::String(sha.to_string());
    }
    let response = client
        .put(format!("{}/repos/{slug}/pulls/{number}/merge", api_base(base)))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| network_error(&e))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    #[derive(Deserialize)]
    struct MergeAnswer {
        #[serde(default)]
        merged: bool,
        #[serde(default)]
        message: Option<String>,
    }
    let answer: MergeAnswer = serde_json::from_str(&text).unwrap_or(MergeAnswer { merged: false, message: None });
    if status.is_success() && answer.merged {
        return Ok(PrMergeResult { merged: true, queued: false, message: answer.message });
    }
    let message = answer.message.unwrap_or_else(|| text.lines().next().unwrap_or("").to_string());
    let lower = message.to_ascii_lowercase();
    let code = if status.as_u16() == 401 || status.as_u16() == 403 {
        GitOpErrorCode::Auth
    } else if status.as_u16() == 409 || lower.contains("conflict") {
        GitOpErrorCode::Conflict
    } else if lower.contains("protected") {
        GitOpErrorCode::Protected
    } else {
        GitOpErrorCode::Rejected
    };
    Err(GitOpError::with_detail(
        code,
        crate::tr!("Merge della PR non riuscito", "Merging the PR failed"),
        message,
    ))
}

// ─── Test ────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    fn web(url: &str) -> RemoteRepo {
        match parse_remote_url(url) {
            Some(RemoteUrl::Web(repo)) => repo,
            other => panic!("atteso remote web per {url}, ottenuto {other:?}"),
        }
    }

    #[test]
    fn parse_github_https_e_ssh() {
        for url in [
            "https://github.com/acme/widgets.git",
            "https://github.com/acme/widgets",
            "git@github.com:acme/widgets.git",
            "ssh://git@github.com/acme/widgets.git",
            "ssh://git@github.com:22/acme/widgets.git",
            "git://github.com/acme/widgets.git",
        ] {
            let repo = web(url);
            assert_eq!(repo.provider, Provider::Github, "{url}");
            assert_eq!(repo.slug().as_deref(), Some("acme/widgets"), "{url}");
        }
    }

    #[test]
    fn parse_scarta_le_credenziali_e_la_porta() {
        let repo = web("https://user:token@github.com/acme/widgets.git");
        assert_eq!(repo.host, "github.com");
        assert_eq!(repo.port, None);
        assert_eq!(repo.slug().as_deref(), Some("acme/widgets"));

        let repo = web("ssh://git@gitlab.example.com:2222/group/sub/proj.git");
        assert_eq!(repo.provider, Provider::Gitlab);
        assert_eq!(repo.port, Some(2222));
        assert_eq!(repo.slug().as_deref(), Some("group/sub/proj"));
    }

    #[test]
    fn parse_gitlab_annidato() {
        let repo = web("git@gitlab.com:group/sub/progetto.git");
        assert_eq!(repo.provider, Provider::Gitlab);
        assert_eq!(repo.segments, vec!["group", "sub", "progetto"]);
    }

    #[test]
    fn parse_bitbucket_e_gitea() {
        let repo = web("https://bitbucket.org/acme/widgets.git");
        assert_eq!(repo.provider, Provider::Bitbucket);
        assert_eq!(repo.slug().as_deref(), Some("acme/widgets"));

        let repo = web("git@codeberg.org:acme/widgets.git");
        assert_eq!(repo.provider, Provider::Gitea);
        assert_eq!(repo.slug().as_deref(), Some("acme/widgets"));
    }

    #[test]
    fn parse_azure_https_e_ssh() {
        let repo = web("https://dev.azure.com/acme/Progetto/_git/widgets");
        assert_eq!(repo.provider, Provider::Azure);
        assert_eq!(repo.azure_parts(), Some(("acme".into(), "Progetto".into(), "widgets".into())));

        let repo = web("git@ssh.dev.azure.com:v3/acme/Progetto/widgets");
        assert_eq!(repo.provider, Provider::Azure);
        assert_eq!(repo.azure_parts(), Some(("acme".into(), "Progetto".into(), "widgets".into())));

        let repo = web("https://acme.visualstudio.com/Progetto/_git/widgets");
        assert_eq!(repo.provider, Provider::Azure);
        assert_eq!(repo.azure_parts(), Some(("acme".into(), "Progetto".into(), "widgets".into())));

        let repo = web("https://token@dev.azure.com/acme/Progetto/_git/widgets");
        assert_eq!(repo.slug().as_deref(), Some("acme/Progetto/widgets"));
    }

    #[test]
    fn parse_local_only() {
        for url in ["file:///tmp/repo", "/tmp/repo", "C:\\repos\\x", "C:/repos/x", "\\\\server\\share"] {
            assert!(matches!(parse_remote_url(url), Some(RemoteUrl::Local)), "{url}");
        }
    }

    #[test]
    fn parse_rifiuta_percorsi_pericolosi() {
        assert!(parse_remote_url("https://github.com/../repo").is_none());
        assert!(parse_remote_url("https://github.com/acme/").is_none());
        assert!(parse_remote_url("").is_none());
    }

    #[test]
    fn compare_url_github_con_slash_e_unicode() {
        let repo = web("git@github.com:acme/widgets.git");
        let url = compare_url(&repo, "main", "feature/a-ç").unwrap();
        assert_eq!(
            url,
            "https://github.com/acme/widgets/compare/main...feature%2Fa-%C3%A7?expand=1"
        );
    }

    #[test]
    fn compare_url_gitlab_bitbucket_azure_gitea() {
        let gitlab = web("https://gitlab.com/group/sub/proj.git");
        assert_eq!(
            compare_url(&gitlab, "main", "feat/x").unwrap(),
            "https://gitlab.com/group/sub/proj/-/merge_requests/new\
             ?merge_request%5Bsource_branch%5D=feat%2Fx&merge_request%5Btarget_branch%5D=main"
        );

        let bitbucket = web("https://bitbucket.org/acme/widgets.git");
        assert_eq!(
            compare_url(&bitbucket, "main", "feat/x").unwrap(),
            "https://bitbucket.org/acme/widgets/pull-requests/new?source=feat%2Fx&dest=main"
        );

        let azure = web("https://dev.azure.com/acme/Progetto/_git/widgets");
        assert_eq!(
            compare_url(&azure, "main", "feat/x").unwrap(),
            "https://dev.azure.com/acme/Progetto/_git/widgets/pullrequestcreate\
             ?sourceRef=refs%2Fheads%2Ffeat%2Fx&targetRef=refs%2Fheads%2Fmain"
        );

        let gitea = web("https://codeberg.org/acme/widgets.git");
        assert_eq!(
            compare_url(&gitea, "main", "feat/x").unwrap(),
            "https://codeberg.org/acme/widgets/compare/main...feat%2Fx"
        );
    }

    #[test]
    fn compare_url_none_per_provider_sconosciuto() {
        let other = web("https://git.acme.internal/team/repo.git");
        assert_eq!(other.provider, Provider::Other);
        assert_eq!(compare_url(&other, "main", "feat"), None);
    }

    #[test]
    fn gh_json_diventa_pr_info() {
        let json = r#"{
          "number": 42,
          "url": "https://github.com/acme/widgets/pull/42",
          "title": "Aggiunge il login AD",
          "state": "OPEN",
          "isDraft": true,
          "baseRefName": "main",
          "headRefName": "feature/login",
          "headRefOid": "abc123",
          "mergeable": "CONFLICTING",
          "reviewDecision": "CHANGES_REQUESTED",
          "statusCheckRollup": [
            { "__typename": "CheckRun", "name": "build", "status": "COMPLETED", "conclusion": "SUCCESS", "detailsUrl": "https://ci/1" },
            { "__typename": "CheckRun", "name": "test", "status": "IN_PROGRESS", "conclusion": null },
            { "__typename": "StatusContext", "context": "lint", "state": "FAILURE", "targetUrl": "https://ci/3" },
            { "__typename": "CheckRun", "name": "docs", "status": "COMPLETED", "conclusion": "SKIPPED" }
          ]
        }"#;
        let info = pr_info_from_gh_json(json).expect("json valido");
        assert_eq!(info.number, 42);
        assert_eq!(info.state, "open");
        assert!(info.draft);
        assert_eq!(info.base_ref, "main");
        assert_eq!(info.head_ref, "feature/login");
        assert_eq!(info.head_sha.as_deref(), Some("abc123"));
        assert_eq!(info.mergeable, "conflicting");
        assert_eq!(info.review_decision.as_deref(), Some("changes_requested"));
        assert_eq!(info.checks.total, 4);
        assert_eq!(info.checks.passed, 1);
        assert_eq!(info.checks.failed, 1);
        assert_eq!(info.checks.pending, 1);
        assert_eq!(info.checks.state, "failure");
        assert_eq!(info.checks.items[0].url.as_deref(), Some("https://ci/1"));
    }

    #[test]
    fn gh_json_senza_check_e_mergeable_nullo() {
        let json = r#"{
          "number": 7, "url": "https://github.com/acme/widgets/pull/7", "title": "fix",
          "state": "MERGED", "isDraft": false, "baseRefName": "main", "headRefName": "fix",
          "headRefOid": null, "mergeable": "UNKNOWN", "reviewDecision": null,
          "statusCheckRollup": null
        }"#;
        let info = pr_info_from_gh_json(json).unwrap();
        assert_eq!(info.state, "merged");
        assert_eq!(info.mergeable, "unknown");
        assert_eq!(info.review_decision, None);
        assert_eq!(info.checks.total, 0);
        assert_eq!(info.checks.state, "none");
        assert_eq!(info.head_sha, None);
    }

    #[test]
    fn lista_gh_sceglie_la_pr_del_proprietario_e_preferisce_quella_aperta() {
        let json = r#"[
          { "number": 1, "url": "https://github.com/acme/widgets/pull/1", "title": "fork altrui",
            "state": "OPEN", "isDraft": false, "baseRefName": "main", "headRefName": "feature/x",
            "headRefOid": "a", "mergeable": "MERGEABLE", "reviewDecision": null,
            "statusCheckRollup": [], "headRepositoryOwner": { "login": "estraneo" } },
          { "number": 2, "url": "https://github.com/acme/widgets/pull/2", "title": "vecchia",
            "state": "MERGED", "isDraft": false, "baseRefName": "main", "headRefName": "feature/x",
            "headRefOid": "b", "mergeable": "MERGEABLE", "reviewDecision": null,
            "statusCheckRollup": [], "headRepositoryOwner": { "login": "acme" } },
          { "number": 3, "url": "https://github.com/acme/widgets/pull/3", "title": "giusta",
            "state": "OPEN", "isDraft": false, "baseRefName": "main", "headRefName": "feature/x",
            "headRefOid": "c", "mergeable": "MERGEABLE", "reviewDecision": null,
            "statusCheckRollup": [], "headRepositoryOwner": { "login": "acme" } }
        ]"#;
        assert_eq!(pr_info_from_gh_list(json, "feature/x", "acme").unwrap().number, 3);
        // Solo il fork altrui con lo stesso nome di ramo: nessuna PR da mostrare.
        assert!(pr_info_from_gh_list(json, "feature/x", "nessuno").is_none());
        assert!(pr_info_from_gh_list("[]", "feature/x", "acme").is_none());
    }

    #[test]
    fn head_arg_usa_il_solo_ramo_se_push_e_base_coincidono() {
        let same = web("git@github.com:acme/widgets.git");
        assert_eq!(head_arg(&same, &same, "acme", "feature/x"), "feature/x");
        let fork = web("git@github.com:utente/widgets.git");
        let base = web("git@github.com:acme/widgets.git");
        assert_eq!(head_arg(&fork, &base, "utente", "feature/x"), "utente:feature/x");
    }

    #[test]
    fn next_page_link_legge_solo_rel_next() {
        let header = "<https://api.github.com/x?page=2>; rel=\"next\", <https://api.github.com/x?page=5>; rel=\"last\"";
        assert_eq!(
            next_page_link(Some(header)).as_deref(),
            Some("https://api.github.com/x?page=2")
        );
        assert_eq!(next_page_link(Some("<https://api.github.com/x?page=1>; rel=\"prev\"")), None);
        assert_eq!(next_page_link(None), None);
    }

    #[test]
    fn repo_flag_include_l_host_fuori_da_github_com() {
        let github = web("git@github.com:acme/widgets.git");
        assert_eq!(repo_flag(&github, "acme/widgets"), "acme/widgets");
        let enterprise = web("git@github.mycorp.com:acme/widgets.git");
        assert_eq!(repo_flag(&enterprise, "acme/widgets"), "github.mycorp.com/acme/widgets");
    }

    #[test]
    fn slug_del_padre_validato() {
        assert!(valid_parent_slug("acme/widgets"));
        assert!(valid_parent_slug("acme-org/widgets.js"));
        assert!(!valid_parent_slug("acme/widgets/extra"));
        assert!(!valid_parent_slug("../widgets"));
        assert!(!valid_parent_slug("acme"));
        assert!(!valid_parent_slug("acme/wid gets"));
    }

    #[test]
    fn parse_pr_url_estrae_numero_e_link() {
        let out = "Creating pull request for feature/x into main in acme/widgets\n\nhttps://github.com/acme/widgets/pull/123\n";
        assert_eq!(
            parse_pr_url(out),
            Some(("https://github.com/acme/widgets/pull/123".to_string(), 123))
        );
        assert_eq!(parse_pr_url("nessun link"), None);
    }

    #[test]
    fn base_remota_normalizzata_nel_confronto_pr() {
        struct TempDir(PathBuf);
        impl Drop for TempDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        struct AgentDirGuard(Option<std::ffi::OsString>);
        impl Drop for AgentDirGuard {
            fn drop(&mut self) {
                match &self.0 {
                    Some(value) => std::env::set_var("PI_CODING_AGENT_DIR", value),
                    None => std::env::remove_var("PI_CODING_AGENT_DIR"),
                }
            }
        }

        let dir = TempDir(std::env::temp_dir().join(format!(
            "omp-pr-base-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        )));
        std::fs::create_dir_all(&dir.0).unwrap();
        let git = |args: &[&str]| {
            let out = Command::new("git")
                .current_dir(&dir.0)
                .args(args)
                .output()
                .expect("git disponibile");
            assert!(
                out.status.success(),
                "git {:?}: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };
        git(&["init", "-q", "--initial-branch=main"]);
        git(&["config", "user.name", "OMP Studio Test"]);
        git(&["config", "user.email", "studio-test@example.invalid"]);
        git(&["config", "commit.gpgsign", "false"]);
        std::fs::write(dir.0.join("base.txt"), "base\n").unwrap();
        git(&["add", "base.txt"]);
        git(&["commit", "-q", "-m", "base"]);
        // Solo il ramo feature esiste in locale: main vive solo su origin.
        git(&["branch", "-m", "feature/x"]);
        git(&["remote", "add", "origin", "https://github.com/acme/widgets.git"]);

        // Cartella agent isolata: nessuna lettura della configurazione reale.
        let _guard = AgentDirGuard(std::env::var_os("PI_CODING_AGENT_DIR"));
        std::env::set_var("PI_CODING_AGENT_DIR", dir.0.join("agent"));

        let capability = capability_sync(&dir.0, "feature/x", Some("origin/main")).unwrap();
        assert_eq!(
            capability.compare_url.as_deref(),
            Some("https://github.com/acme/widgets/compare/main...feature%2Fx?expand=1"),
            "la base remota origin/main deve diventare il ramo main nel confronto PR"
        );
        // Un ramo locale che si chiama come il ref remoto resta quello scelto.
        git(&["branch", "origin/main"]);
        let local_branch = capability_sync(&dir.0, "feature/x", Some("origin/main")).unwrap();
        assert_eq!(
            local_branch.compare_url.as_deref(),
            Some("https://github.com/acme/widgets/compare/origin%2Fmain...feature%2Fx?expand=1"),
            "un ramo locale omonimo non deve perdere il prefisso"
        );
        let local = capability_sync(&dir.0, "feature/x", Some("release/1.0")).unwrap();
        assert_eq!(
            local.compare_url.as_deref(),
            Some("https://github.com/acme/widgets/compare/release%2F1.0...feature%2Fx?expand=1"),
            "un ramo locale con una barra non deve essere toccato"
        );
    }

    /// Server HTTP locale che risponde a un numero fisso di richieste e chiude.
    fn spawn_checks_server<F>(requests: usize, handler: F) -> (String, std::thread::JoinHandle<()>)
    where
        F: Fn(&str, &str) -> String + Send + 'static,
    {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let base = format!("http://{addr}");
        let base_in_thread = base.clone();
        let handle = std::thread::spawn(move || {
            for stream in listener.incoming().take(requests) {
                let mut stream = stream.unwrap();
                let mut buf = [0u8; 2048];
                let read = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..read]);
                let target = request
                    .lines()
                    .next()
                    .and_then(|line| line.split_whitespace().nth(1))
                    .unwrap_or("/")
                    .to_string();
                let response = handler(&target, &base_in_thread);
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
        });
        (base, handle)
    }

    fn json_ok(body: &str, extra_headers: &str) -> String {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{extra_headers}\r\n{body}",
            body.len()
        )
    }

    #[tokio::test]
    async fn check_rest_segue_le_pagine_e_trova_il_fallimento() {
        let (base, server) = spawn_checks_server(3, |target, base| {
            if target.contains("/check-runs") {
                if target.contains("page=2") {
                    let body = r#"{"check_runs":[{"name":"test","status":"COMPLETED","conclusion":"FAILURE"}]}"#;
                    return json_ok(body, "");
                }
                let body = r#"{"check_runs":[{"name":"build","status":"COMPLETED","conclusion":"SUCCESS"}]}"#;
                let link = format!(
                    "Link: <{base}/repos/acme/widgets/commits/abc/check-runs?per_page=100&page=2>; rel=\"next\"\r\n"
                );
                return json_ok(body, &link);
            }
            json_ok(r#"{"statuses":[]}"#, "")
        });
        let client = reqwest::Client::new();
        let checks = rest_checks_for(&client, &base, "acme/widgets", "token", Some("abc")).await;
        server.join().unwrap();
        assert_eq!(checks.state, "failure", "il fallimento in seconda pagina deve contare");
        assert_eq!(checks.failed, 1);
        assert_eq!(checks.passed, 1);
    }

    #[tokio::test]
    async fn check_rest_non_verificabile_non_sembra_verde() {
        let (base, server) = spawn_checks_server(1, |_target, _base| {
            "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
        });
        let client = reqwest::Client::new();
        let checks = rest_checks_for(&client, &base, "acme/widgets", "token", Some("abc")).await;
        server.join().unwrap();
        assert_eq!(checks.state, "unknown", "un 403 sui check non deve risultare verde o assente");
        assert_ne!(checks.state, "none");
        assert_ne!(checks.state, "success");
    }
}
