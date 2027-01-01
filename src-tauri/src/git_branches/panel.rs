//! Lettura unica del pannello Git (PERF-029).
//!
//! Al montaggio il pannello faceva sei-otto richieste fra loro dipendenti
//! (overview, operazione, stato, diff, ultimo commit, commit recenti). Qui
//! tutto parte insieme in Rust sull'host e ogni parte porta il proprio esito:
//! un guasto (per esempio una cartella che non e' un repository) non nasconde
//! i dati delle altre.

use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use super::commands;
use super::diff::BranchDiff;
use super::error::GitOpError;
use super::ops::OperationState;
use super::overview::BranchOverview;
use crate::git_state::GitStateSnapshot;
use crate::projects::CommitInfo;

/// Una parte del pannello: `ok: true` con `value` oppure `ok: false` con
/// `error` (l'errore strutturato dei comandi Git, o il testo di quelli unici).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelPart<T> {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitPanelRead {
    pub overview: PanelPart<BranchOverview>,
    pub operation_state: PanelPart<OperationState>,
    pub state: PanelPart<GitStateSnapshot>,
    /// `null` quando il ramo non ha confronto (stesso ramo della base, niente base).
    pub diff: PanelPart<Option<BranchDiff>>,
    pub last_commit: PanelPart<Option<CommitInfo>>,
    pub recent_commits: PanelPart<Vec<CommitInfo>>,
}

fn part<T, E: Serialize>(result: Result<T, E>) -> PanelPart<T> {
    match result {
        Ok(value) => PanelPart { ok: true, value: Some(value), error: None },
        Err(error) => PanelPart {
            ok: false,
            value: None,
            error: Some(serde_json::to_value(&error).unwrap_or(Value::Null)),
        },
    }
}

/// Stessa regola di `hasBranchComparison` nel pannello: senza base, o sul
/// ramo default che sarebbe la base di se stesso, il diff non aggiunge nulla.
fn has_branch_comparison(branch: &str, base_ref: Option<&str>) -> bool {
    let name = branch.trim();
    let base = base_ref.unwrap_or("").trim();
    !name.is_empty() && !base.is_empty() && name != base
}

/// Tutto cio' che il pannello Git legge al montaggio, in una richiesta.
/// Le cinque letture indipendenti partono insieme; il diff (che dipende da
/// ramo e base) segue appena overview e stato sono noti.
#[tauri::command]
pub async fn git_panel_read(project_path: String, limit: Option<u32>) -> Result<GitPanelRead, String> {
    let (overview, operation_state, state, last_commit, recent_commits) = tokio::join!(
        commands::git_branches_overview(commands::OverviewArgs { project_path: project_path.clone() }),
        commands::git_operation_state(commands::OperationArgs { workspace_path: project_path.clone() }),
        crate::git_state::git_state_snapshot(project_path.clone()),
        crate::projects::git_last_commit(project_path.clone()),
        crate::projects::git_recent_commits(project_path.clone(), limit, None),
    );

    // Lo stesso ramo che sceglie il pannello: dallo stato unico, altrimenti
    // dalla cartella del checkout nell'overview.
    let branch = match state.as_ref() {
        Ok(snapshot) => Some(snapshot.branch.clone()),
        Err(_) => overview.as_ref().ok().and_then(|overview| {
            overview.branches.iter()
                .find(|branch| {
                    branch.worktree_path.as_deref()
                        .is_some_and(|path| super::same_path(Path::new(path), Path::new(&project_path)))
                })
                .map(|branch| branch.name.clone())
        }),
    };
    let branch = branch.filter(|name| !name.trim().is_empty());
    let base_ref = branch.as_deref().and_then(|name| {
        overview.as_ref().ok()
            .and_then(|overview| overview.branches.iter().find(|branch| branch.name == name))
            .and_then(|branch| branch.base_ref.clone())
    });
    let diff: Result<Option<BranchDiff>, GitOpError> = match branch {
        Some(name) if has_branch_comparison(&name, base_ref.as_deref()) => {
            commands::git_branch_diff(commands::DiffArgs {
                project_path: project_path.clone(),
                branch: name,
                base_ref,
                include_working: false,
            }).await.map(Some)
        }
        _ => Ok(None),
    };

    Ok(GitPanelRead {
        overview: part(overview),
        operation_state: part(operation_state),
        state: part(state),
        diff: part(diff),
        last_commit: part(last_commit),
        recent_commits: part(recent_commits),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Una parte fallita non nasconde le altre: fuori da un repository lo
    /// stato unico risponde (non e' Git), overview e operazione no, e i commit
    /// recenti restano un elenco vuoto valido.
    #[test]
    fn one_failed_part_does_not_hide_the_others() {
        let dir = std::env::temp_dir().join(format!("studio-git-panel-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let result = rt.block_on(git_panel_read(dir.to_string_lossy().to_string(), Some(10))).unwrap();
        assert!(!result.overview.ok, "fuori da Git l'overview fallisce");
        assert!(result.overview.error.is_some(), "l'errore della parte c'e'");
        assert!(!result.operation_state.ok, "fuori da Git non c'e' un'operazione da leggere");
        assert!(result.state.ok, "lo stato unico risponde anche fuori da Git");
        if let Some(state) = result.state.value { assert!(!state.is_git); }
        assert!(result.last_commit.ok, "l'ultimo commit mancante e' un esito valido");
        assert!(result.recent_commits.ok, "i commit recenti vuoti sono un esito valido");
        assert!(result.diff.ok, "senza ramo il diff non e' un errore");
        if let Some(diff) = result.diff.value { assert!(diff.is_none()); }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
