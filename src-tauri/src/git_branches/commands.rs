//! Comandi Tauri dei rami. Ogni comando prende una sola struct `args` e fa il
//! lavoro pesante su `spawn_blocking`: git con hook e rete non deve occupare
//! un thread della runtime async.

use super::diff::BranchDiff;
use super::error::{GitOpError, GitOpErrorCode};
use super::ops::{
    self, BranchDeleteResult, CommitResult, MergeMode, MergeResult, OperationState,
};
use super::overview::BranchOverview;
use super::remote_ops::{self, PullResult, PullStrategy, PushResult};

async fn blocking<T, F>(work: F) -> Result<T, GitOpError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, GitOpError> + Send + 'static,
{
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| {
            GitOpError::with_detail(
                GitOpErrorCode::Git,
                crate::tr!("Operazione interrotta", "The operation was interrupted"),
                error.to_string(),
            )
        })?
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OverviewArgs {
    pub project_path: String,
}

#[tauri::command]
pub async fn git_branches_overview(args: OverviewArgs) -> Result<BranchOverview, GitOpError> {
    blocking(move || super::overview::overview(&args.project_path)).await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SwitchArgs {
    pub project_path: String,
    pub branch: String,
}

#[tauri::command]
pub async fn git_branch_switch(args: SwitchArgs) -> Result<(), GitOpError> {
    blocking(move || ops::switch_branch(&args.project_path, &args.branch)).await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateArgs {
    pub project_path: String,
    pub name: String,
    #[serde(default)]
    pub start_point: Option<String>,
    pub checkout: bool,
}

#[tauri::command]
pub async fn git_branch_create_v2(args: CreateArgs) -> Result<(), GitOpError> {
    blocking(move || {
        ops::create_branch(
            &args.project_path,
            &args.name,
            args.start_point.as_deref(),
            args.checkout,
        )
    })
    .await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenameArgs {
    pub project_path: String,
    pub from: String,
    pub to: String,
}

#[tauri::command]
pub async fn git_branch_rename(args: RenameArgs) -> Result<(), GitOpError> {
    blocking(move || ops::rename_branch(&args.project_path, &args.from, &args.to)).await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeleteArgs {
    pub project_path: String,
    pub name: String,
    pub force: bool,
    #[serde(default)]
    pub remote: Option<String>,
    /// Consenso esplicito a eliminare i file ignorati del checkout del ramo.
    #[serde(default)]
    pub discard_ignored: bool,
}

#[tauri::command]
pub async fn git_branch_delete(args: DeleteArgs) -> Result<BranchDeleteResult, GitOpError> {
    blocking(move || {
        ops::delete_branch(
            &args.project_path,
            &args.name,
            args.force,
            args.remote.as_deref(),
            args.discard_ignored,
        )
    })
    .await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TrackArgs {
    pub project_path: String,
    pub remote_ref: String,
}

#[derive(Debug, serde::Serialize)]
pub struct TrackResult {
    pub name: String,
}

#[tauri::command]
pub async fn git_branch_track(args: TrackArgs) -> Result<TrackResult, GitOpError> {
    let name = blocking(move || ops::track_branch(&args.project_path, &args.remote_ref)).await?;
    Ok(TrackResult { name })
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetBaseArgs {
    pub project_path: String,
    pub branch: String,
    #[serde(default)]
    pub base_ref: Option<String>,
}

#[tauri::command]
pub async fn git_branch_set_base(args: SetBaseArgs) -> Result<(), GitOpError> {
    blocking(move || ops::set_base(&args.project_path, &args.branch, args.base_ref.as_deref()))
        .await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiffArgs {
    pub project_path: String,
    pub branch: String,
    #[serde(default)]
    pub base_ref: Option<String>,
    pub include_working: bool,
}

#[tauri::command]
pub async fn git_branch_diff(args: DiffArgs) -> Result<BranchDiff, GitOpError> {
    blocking(move || {
        super::diff::branch_diff(
            &args.project_path,
            &args.branch,
            args.base_ref.as_deref(),
            args.include_working,
        )
    })
    .await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommitArgs {
    pub workspace_path: String,
    pub message: String,
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[tauri::command]
pub async fn git_commit(args: CommitArgs) -> Result<CommitResult, GitOpError> {
    blocking(move || ops::commit(&args.workspace_path, &args.message, &args.exclude)).await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PullArgs {
    pub workspace_path: String,
    pub strategy: PullStrategy,
}

#[tauri::command]
pub async fn git_pull(args: PullArgs) -> Result<PullResult, GitOpError> {
    blocking(move || remote_ops::pull(&args.workspace_path, args.strategy)).await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PushArgs {
    pub workspace_path: String,
    pub branch: String,
    #[serde(default)]
    pub remote: Option<String>,
    #[serde(default)]
    pub set_upstream: bool,
    #[serde(default)]
    pub force_with_lease: bool,
}

#[tauri::command]
pub async fn git_push(args: PushArgs) -> Result<PushResult, GitOpError> {
    blocking(move || {
        remote_ops::push(
            &args.workspace_path,
            &args.branch,
            args.remote.as_deref(),
            args.set_upstream,
            args.force_with_lease,
        )
    })
    .await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OperationArgs {
    pub workspace_path: String,
}

#[tauri::command]
pub async fn git_operation_state(args: OperationArgs) -> Result<OperationState, GitOpError> {
    blocking(move || ops::operation_state(&args.workspace_path)).await
}

#[tauri::command]
pub async fn git_operation_continue(args: OperationArgs) -> Result<OperationState, GitOpError> {
    blocking(move || ops::operation_continue(&args.workspace_path)).await
}

#[tauri::command]
pub async fn git_operation_abort(args: OperationArgs) -> Result<OperationState, GitOpError> {
    blocking(move || ops::operation_abort(&args.workspace_path)).await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeIntoArgs {
    pub project_path: String,
    pub source: String,
    pub target: String,
    pub mode: MergeMode,
    #[serde(default)]
    pub message: Option<String>,
}

#[tauri::command]
pub async fn git_merge_into(args: MergeIntoArgs) -> Result<MergeResult, GitOpError> {
    blocking(move || {
        ops::merge_into(
            &args.project_path,
            &args.source,
            &args.target,
            args.mode,
            args.message.as_deref(),
        )
    })
    .await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeInPlaceArgs {
    pub workspace_path: String,
    pub other: String,
    pub mode: MergeMode,
}

#[tauri::command]
pub async fn git_merge_in_place(args: MergeInPlaceArgs) -> Result<MergeResult, GitOpError> {
    blocking(move || ops::merge_in_place(&args.workspace_path, &args.other, args.mode)).await
}
