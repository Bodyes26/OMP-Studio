use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

use super::auth::{
    capture_with_timeout, find_authorized_gh_binary, get_saved_token, run_blocking, GIT_GH_TIMEOUT,
};
use super::repos::parse_github_url;

const ACTIONS_RUNS_LIMIT: &str = "20";
const ACTIONS_SOURCE: &str = "cloud";
/// Come le richieste PR: una connessione appesa non deve fermare il monitor.
const ACTIONS_API_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubActionRun {
    pub id: u64,
    pub name: String,
    pub workflow_name: String,
    pub run_number: u64,
    pub status: String,
    pub conclusion: Option<String>,
    pub url: String,
    pub event: String,
    pub head_sha: String,
    pub head_branch: String,
    pub created_at: String,
    pub updated_at: Option<String>,
    pub display_title: Option<String>,
    /// Sempre `cloud`: GitHub Actions non riporta lo stato locale.
    pub source: String,
    /// `owner/repo` del repository GitHub letto.
    pub repo_slug: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubActionStep {
    pub number: Option<u64>,
    pub name: String,
    pub status: String,
    pub conclusion: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubActionJob {
    pub id: u64,
    pub name: String,
    pub status: String,
    pub conclusion: Option<String>,
    pub url: String,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub steps: Vec<GithubActionStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubActionWorkflow {
    pub id: u64,
    pub name: String,
    pub path: String,
    pub state: String,
    pub repo_slug: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GhCliRun {
    #[serde(rename = "databaseId")]
    database_id: u64,
    name: String,
    #[serde(default)]
    number: Option<u64>,
    status: String,
    conclusion: Option<String>,
    url: String,
    event: String,
    head_sha: String,
    #[serde(default)]
    head_branch: Option<String>,
    created_at: String,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    display_title: Option<String>,
}

#[derive(Deserialize)]
struct GhApiWorkflowRuns {
    workflow_runs: Vec<GhApiRun>,
}

#[derive(Deserialize)]
struct GhApiRun {
    id: u64,
    name: String,
    #[serde(default)]
    run_number: Option<u64>,
    status: String,
    conclusion: Option<String>,
    html_url: String,
    event: String,
    head_sha: String,
    #[serde(default)]
    head_branch: Option<String>,
    created_at: String,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    display_title: Option<String>,
}

#[derive(Deserialize)]
struct GhCliJobs {
    jobs: Vec<GhCliJob>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GhCliJob {
    #[serde(rename = "databaseId")]
    database_id: u64,
    name: String,
    status: String,
    conclusion: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    started_at: Option<String>,
    #[serde(default)]
    completed_at: Option<String>,
    #[serde(default)]
    steps: Vec<GhCliStep>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GhCliStep {
    #[serde(default)]
    number: Option<u64>,
    name: String,
    status: String,
    conclusion: Option<String>,
}

#[derive(Deserialize)]
struct GhApiJobs {
    jobs: Vec<GhApiJob>,
}

#[derive(Deserialize)]
struct GhApiJob {
    id: u64,
    name: String,
    status: String,
    conclusion: Option<String>,
    html_url: String,
    #[serde(default)]
    started_at: Option<String>,
    #[serde(default)]
    completed_at: Option<String>,
    #[serde(default)]
    steps: Vec<GhApiStep>,
}

#[derive(Deserialize)]
struct GhApiStep {
    #[serde(default)]
    number: Option<u64>,
    name: String,
    status: String,
    conclusion: Option<String>,
}

#[derive(Deserialize)]
struct GhCliWorkflow {
    id: u64,
    name: String,
    path: String,
    state: String,
}

#[derive(Deserialize)]
struct GhApiWorkflows {
    workflows: Vec<GhApiWorkflow>,
}

#[derive(Deserialize)]
struct GhApiWorkflow {
    id: u64,
    name: String,
    path: String,
    state: String,
}

fn get_project_github_slug(project_path: &Path) -> Option<(String, String)> {
    let mut cmd = Command::new("git");
    cmd.current_dir(project_path);
    cmd.args(["remote", "get-url", "origin"]);
    crate::git_env::sanitize(&mut cmd);

    let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT).ok()??;
    if !out.status.success() {
        return None;
    }
    let url = String::from_utf8_lossy(&out.stdout);
    parse_github_url(&url)
}

fn map_gh_run(r: GhCliRun, slug: &str) -> GithubActionRun {
    GithubActionRun {
        id: r.database_id,
        workflow_name: r.name.clone(),
        name: r.name,
        run_number: r.number.unwrap_or_default(),
        status: r.status,
        conclusion: r.conclusion,
        url: r.url,
        event: r.event,
        head_sha: r.head_sha,
        head_branch: r.head_branch.unwrap_or_default(),
        created_at: r.created_at,
        updated_at: r.updated_at,
        display_title: r.display_title,
        source: ACTIONS_SOURCE.to_string(),
        repo_slug: slug.to_string(),
    }
}

fn map_api_run(r: GhApiRun, slug: &str) -> GithubActionRun {
    GithubActionRun {
        id: r.id,
        workflow_name: r.name.clone(),
        name: r.name,
        run_number: r.run_number.unwrap_or_default(),
        status: r.status,
        conclusion: r.conclusion,
        url: r.html_url,
        event: r.event,
        head_sha: r.head_sha,
        head_branch: r.head_branch.unwrap_or_default(),
        created_at: r.created_at,
        updated_at: r.updated_at,
        display_title: r.display_title,
        source: ACTIONS_SOURCE.to_string(),
        repo_slug: slug.to_string(),
    }
}

fn map_gh_job(job: GhCliJob) -> GithubActionJob {
    GithubActionJob {
        id: job.database_id,
        name: job.name,
        status: job.status,
        conclusion: job.conclusion,
        url: job.url.unwrap_or_default(),
        started_at: job.started_at,
        completed_at: job.completed_at,
        steps: job
            .steps
            .into_iter()
            .map(|s| GithubActionStep {
                number: s.number,
                name: s.name,
                status: s.status,
                conclusion: s.conclusion,
            })
            .collect(),
    }
}

fn map_api_job(job: GhApiJob) -> GithubActionJob {
    GithubActionJob {
        id: job.id,
        name: job.name,
        status: job.status,
        conclusion: job.conclusion,
        url: job.html_url,
        started_at: job.started_at,
        completed_at: job.completed_at,
        steps: job
            .steps
            .into_iter()
            .map(|s| GithubActionStep {
                number: s.number,
                name: s.name,
                status: s.status,
                conclusion: s.conclusion,
            })
            .collect(),
    }
}

fn actions_from_gh(slug: &str, branch: Option<&str>) -> Option<Vec<GithubActionRun>> {
    let gh_path = find_authorized_gh_binary()?;
    let mut cmd = Command::new(&gh_path);
    let mut args = vec![
        "run",
        "list",
        "--repo",
        slug,
        "--limit",
        ACTIONS_RUNS_LIMIT,
        "--json",
        "databaseId,name,number,status,conclusion,url,event,headSha,headBranch,createdAt,updatedAt,displayTitle",
    ];
    if let Some(b) = branch {
        args.push("--branch");
        args.push(b);
    }
    cmd.args(&args);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT).ok()??;
    if !out.status.success() {
        return None;
    }
    let items = serde_json::from_slice::<Vec<GhCliRun>>(&out.stdout).ok()?;
    Some(items.into_iter().map(|r| map_gh_run(r, slug)).collect())
}

fn actions_jobs_from_gh(slug: &str, run_id: u64) -> Option<Vec<GithubActionJob>> {
    let gh_path = find_authorized_gh_binary()?;
    let mut cmd = Command::new(&gh_path);
    cmd.args([
        "run",
        "view",
        &run_id.to_string(),
        "--repo",
        slug,
        "--json",
        "jobs",
    ]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT).ok()??;
    if !out.status.success() {
        return None;
    }
    let data = serde_json::from_slice::<GhCliJobs>(&out.stdout).ok()?;
    Some(data.jobs.into_iter().map(map_gh_job).collect())
}

fn workflows_from_gh(slug: &str) -> Option<Vec<GithubActionWorkflow>> {
    let gh_path = find_authorized_gh_binary()?;
    let mut cmd = Command::new(&gh_path);
    cmd.args([
        "workflow",
        "list",
        "--repo",
        slug,
        "--all",
        "--limit",
        "100",
        "--json",
        "id,name,path,state",
    ]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = capture_with_timeout(&mut cmd, GIT_GH_TIMEOUT).ok()??;
    if !out.status.success() {
        return None;
    }
    let items = serde_json::from_slice::<Vec<GhCliWorkflow>>(&out.stdout).ok()?;
    Some(
        items
            .into_iter()
            .map(|w| GithubActionWorkflow {
                id: w.id,
                name: w.name,
                path: w.path,
                state: w.state,
                repo_slug: slug.to_string(),
            })
            .collect(),
    )
}

/// Parametri della query Actions API. Il branch passa da `.query()`, che lo
/// codifica: un nome con '&', '#' o '+' altrimenti spezzava l'URL.
fn actions_api_query(branch: Option<&str>) -> Vec<(&'static str, String)> {
    let mut query = vec![("per_page", ACTIONS_RUNS_LIMIT.to_string())];
    if let Some(b) = branch {
        query.push(("branch", b.to_string()));
    }
    query
}

async fn github_api_get<T: DeserializeOwned>(
    url: &str,
    query: &[(&str, String)],
) -> Result<Option<T>, String> {
    let Some(token) = get_saved_token() else {
        return Ok(None);
    };
    let client = reqwest::Client::builder()
        .user_agent("OMP-Studio")
        .timeout(ACTIONS_API_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(url)
        .query(query)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Richiesta Actions API fallita: {e}"))?;
    if !res.status().is_success() {
        return Ok(None);
    }
    Ok(res.json::<T>().await.ok())
}

/// Combina l'esito di `gh` con quello dell'API: una fonte valida basta.
/// Una lettura fallita da entrambe le fonti e' un errore, non un elenco
/// vuoto: altrimenti una rete assente sembrerebbe «zero esecuzioni» e il
/// monitor rinotificherebbe i run gia' conclusi al ritorno della rete.
fn combine_actions_results(
    from_gh: Option<Vec<GithubActionRun>>,
    from_api: Result<Option<Vec<GithubActionRun>>, String>,
) -> Result<Vec<GithubActionRun>, String> {
    if let Some(runs) = from_gh {
        return Ok(runs);
    }
    match from_api? {
        Some(runs) => Ok(runs),
        None => Err(crate::tr!(
            "Nessuna risposta da gh o dall'API GitHub: esecuzioni Actions non verificate",
            "No answer from gh or the GitHub API: Actions runs could not be verified"
        )
        .to_string()),
    }
}

fn ensure_project_path(project_path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(project_path);
    if !path.exists() {
        return Err(crate::tr!(
            format!("Percorso '{project_path}' non trovato"),
            format!("Path '{project_path}' not found")
        ));
    }
    Ok(path)
}

#[tauri::command]
pub async fn github_get_actions_status(
    project_path: String,
    branch: Option<String>,
) -> Result<Vec<GithubActionRun>, String> {
    let path = ensure_project_path(&project_path)?;
    let branch = branch
        .map(|b| b.trim().to_string())
        .filter(|b| !b.is_empty());

    // git e gh sono processi esterni: fuori dal runtime async.
    let (slug, from_gh) = {
        let branch = branch.clone();
        run_blocking(move || {
            let (owner, repo) = get_project_github_slug(&path)?;
            let slug = format!("{owner}/{repo}");
            let runs = actions_from_gh(&slug, branch.as_deref());
            Some((slug, runs))
        })
        .await?
        .unzip()
    };
    let Some(slug) = slug else {
        return Ok(Vec::new());
    };

    // 1. Risultato da gh CLI
    if let Some(runs) = from_gh.flatten() {
        return combine_actions_results(Some(runs), Ok(None));
    }

    // 2. Prova con token PAT
    let url = format!("https://api.github.com/repos/{slug}/actions/runs");
    let from_api = github_api_get::<GhApiWorkflowRuns>(&url, &actions_api_query(branch.as_deref()))
        .await
        .map(|data| {
            data.map(|data| {
                data.workflow_runs
                    .into_iter()
                    .map(|r| map_api_run(r, &slug))
                    .collect::<Vec<GithubActionRun>>()
            })
        });
    combine_actions_results(None, from_api)
}

#[tauri::command]
pub async fn github_get_actions_jobs(
    project_path: String,
    run_id: u64,
) -> Result<Vec<GithubActionJob>, String> {
    let path = ensure_project_path(&project_path);
    let path = match path {
        Ok(path) => path,
        Err(message) => return Err(message),
    };

    let (slug, from_gh) = run_blocking(move || {
        let (owner, repo) = get_project_github_slug(&path)?;
        let slug = format!("{owner}/{repo}");
        let jobs = actions_jobs_from_gh(&slug, run_id);
        Some((slug, jobs))
    })
    .await?
    .unzip();
    let Some(slug) = slug else {
        return Ok(Vec::new());
    };

    if let Some(jobs) = from_gh.flatten() {
        return Ok(jobs);
    }

    let url = format!("https://api.github.com/repos/{slug}/actions/runs/{run_id}/jobs");
    if let Some(data) = github_api_get::<GhApiJobs>(&url, &[("per_page", "100".to_string())]).await? {
        return Ok(data.jobs.into_iter().map(map_api_job).collect());
    }

    Ok(Vec::new())
}

#[tauri::command]
pub async fn github_get_actions_workflows(
    project_path: String,
) -> Result<Vec<GithubActionWorkflow>, String> {
    let path = ensure_project_path(&project_path)?;

    let (slug, from_gh) = run_blocking(move || {
        let (owner, repo) = get_project_github_slug(&path)?;
        let slug = format!("{owner}/{repo}");
        let workflows = workflows_from_gh(&slug);
        Some((slug, workflows))
    })
    .await?
    .unzip();
    let Some(slug) = slug else {
        return Ok(Vec::new());
    };

    if let Some(workflows) = from_gh.flatten() {
        return Ok(workflows);
    }

    let url = format!("https://api.github.com/repos/{slug}/actions/workflows");
    if let Some(data) = github_api_get::<GhApiWorkflows>(&url, &[("per_page", "100".to_string())]).await? {
        return Ok(data
            .workflows
            .into_iter()
            .map(|w| GithubActionWorkflow {
                id: w.id,
                name: w.name,
                path: w.path,
                state: w.state,
                repo_slug: slug.clone(),
            })
            .collect());
    }

    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_codificato_nella_query() {
        let client = reqwest::Client::new();
        let req = client
            .get("https://api.github.com/repos/o/r/actions/runs")
            .query(&actions_api_query(Some("feat/a&b#c+d")))
            .build()
            .unwrap();
        assert_eq!(
            req.url().as_str(),
            "https://api.github.com/repos/o/r/actions/runs?per_page=20&branch=feat%2Fa%26b%23c%2Bd"
        );
    }

    #[test]
    fn conclusion_assente_resta_sconosciuta() {
        let run = map_api_run(GhApiRun {
            id: 7,
            name: "Nightly multipiattaforma".into(),
            run_number: Some(248),
            status: "completed".into(),
            conclusion: None,
            html_url: "https://github.com/o/r/actions/runs/7".into(),
            event: "workflow_dispatch".into(),
            head_sha: "a72f91c".into(),
            head_branch: Some("main".into()),
            created_at: "2026-12-20T10:00:00Z".into(),
            updated_at: None,
            display_title: None,
        }, "owner/repo");
        assert_eq!(run.conclusion, None);
        assert_eq!(run.repo_slug, "owner/repo");
        assert_eq!(run.run_number, 248);
        assert_eq!(run.source, "cloud");
    }

    #[test]
    fn job_e_step_dall_api_conservano_url_ed_esito() {
        let job = map_api_job(GhApiJob {
            id: 11,
            name: "Build Windows x64".into(),
            status: "completed".into(),
            conclusion: Some("failure".into()),
            html_url: "https://github.com/o/r/actions/runs/7/job/11".into(),
            started_at: Some("2026-12-20T10:00:00Z".into()),
            completed_at: Some("2026-12-20T10:05:00Z".into()),
            steps: vec![GhApiStep {
                number: Some(3),
                name: "Test".into(),
                status: "completed".into(),
                conclusion: Some("failure".into()),
            }],
        });
        assert_eq!(job.url, "https://github.com/o/r/actions/runs/7/job/11");
        assert_eq!(job.steps.len(), 1);
        assert_eq!(job.steps[0].conclusion.as_deref(), Some("failure"));
    }

    #[test]
    fn lettura_actions_fallita_e_un_errore_non_un_elenco_vuoto() {
        // gh fallita e API senza risposta valida (token assente o HTTP 403):
        // la lettura non e' riuscita e non deve diventare una base vuota.
        let failed = combine_actions_results(None, Ok(None));
        assert!(
            failed.is_err(),
            "una lettura fallita non deve equivalere a zero esecuzioni, ottenuto {failed:?}"
        );
        // Una risposta valida e vuota resta un elenco vuoto.
        assert!(combine_actions_results(None, Ok(Some(Vec::new()))).is_ok());
        assert!(combine_actions_results(Some(Vec::new()), Ok(None)).is_ok());
    }
}
