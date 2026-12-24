//! Pull e push di un ramo (RAM-011, RAM-012).
//!
//! Regole: fetch prima di decidere, fast-forward automatico solo quando e'
//! davvero un avanti-dritto, force mai implicito, refspec sempre esplicita
//! (un `push.default=matching` non deve pubblicare altri rami).

use std::path::Path;

use super::error::{network_error, output_detail, GitOpError, GitOpErrorCode};
use super::{
    conflict_paths, current_branch, operation_in, ref_exists, repo_root, rev_parse, run_git,
    run_git_with_timeout, stdout_text,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PullStrategy {
    Ff,
    Rebase,
    Merge,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullResult {
    pub result: PullOutcome,
    pub conflicts: Vec<String>,
    /// Spiegazione aggiuntiva (es. modifiche rimaste nello stash `autostash`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub ahead: i64,
    pub behind: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PullOutcome {
    UpToDate,
    FastForward,
    Rebased,
    Merged,
    Diverged,
    Conflict,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub result: PushOutcome,
    pub message: String,
    pub upstream: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PushOutcome {
    Pushed,
    UpToDate,
    RejectedNonFf,
    Rejected,
}

fn config_get(root: &Path, key: &str) -> Option<String> {
    let output = run_git(root, &["config", "--get", key]).ok()?;
    if !output.status.success() {
        return None;
    }
    let value = stdout_text(&output).trim().to_string();
    (!value.is_empty()).then_some(value)
}

pub(crate) fn upstream_of(root: &Path, branch: &str) -> Option<String> {
    let output = run_git(
        root,
        &[
            "for-each-ref",
            "--format=%(upstream:short)",
            &format!("refs/heads/{branch}"),
        ],
    )
    .ok()?;
    if !output.status.success() {
        return None;
    }
    let value = stdout_text(&output).trim().to_string();
    (!value.is_empty()).then_some(value)
}

fn ahead_behind(workspace: &Path, upstream: &str) -> Result<(i64, i64), GitOpError> {
    let output = run_git(
        workspace,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{upstream}...HEAD"),
        ],
    )?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Impossibile confrontare il ramo con l'upstream",
                "Cannot compare the branch with its upstream"
            ),
            &output,
        ));
    }
    let text = stdout_text(&output);
    let mut fields = text.split_whitespace();
    let behind = fields.next().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    let ahead = fields.next().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    Ok((ahead, behind))
}

fn no_upstream() -> GitOpError {
    GitOpError::new(
        GitOpErrorCode::NoUpstream,
        crate::tr!(
            "Il ramo non ha un upstream da scaricare",
            "The branch has no upstream to pull from"
        ),
    )
}

pub(crate) fn pull(workspace_path: &str, strategy: PullStrategy) -> Result<PullResult, GitOpError> {
    let workspace = Path::new(workspace_path);
    let root = repo_root(workspace)?;
    let branch = current_branch(workspace).ok_or_else(|| {
        GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!("HEAD e' staccato", "HEAD is detached"),
        )
    })?;
    if let Some(operation) = operation_in(workspace) {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::OperationInProgress,
            crate::tr!(
                "C'e' un'operazione Git in corso",
                "A Git operation is in progress"
            ),
            format!("{operation:?}"),
        ));
    }
    let upstream = upstream_of(&root, &branch).ok_or_else(no_upstream)?;
    // Upstream configurato ma ref sparito: non e' una pull, e' un ramo da
    // ripubblicare.
    if rev_parse(workspace, &format!("{upstream}^{{commit}}")).is_none() {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NoUpstream,
            crate::tr!(
                "Il ramo remoto dell'upstream non esiste piu'",
                "The upstream remote branch no longer exists"
            ),
            upstream,
        ));
    }

    let remote = config_get(&root, &format!("branch.{branch}.remote"));
    let remote = remote.filter(|value| value != ".");
    if let Some(remote) = remote.as_deref() {
        let mut command = super::git_command(&root);
        command.args(["fetch", "--prune", "--no-auto-gc", remote]);
        match crate::github::auth::capture_with_timeout(
            &mut command,
            crate::git_env::NETWORK_TIMEOUT,
        ) {
            Ok(Some(output)) if output.status.success() => {}
            Ok(Some(output)) => {
                if let Some(error) = network_error(&output) {
                    return Err(error);
                }
                return Err(GitOpError::output(
                    crate::tr!("Il fetch e' fallito", "The fetch failed"),
                    &output,
                ));
            }
            Ok(None) => {
                return Err(GitOpError::timeout(crate::tr!(
                    "Il remote non ha risposto in tempo",
                    "The remote did not respond in time"
                )))
            }
            Err(error) => return Err(GitOpError::spawn(&error)),
        }
    }

    // Dopo il fetch il ref remoto puo' essere sparito (ramo cancellato):
    // senza questo controllo `ahead_behind` falliva e la pull diceva «up to
    // date» su un upstream che non esiste piu'.
    if rev_parse(workspace, &format!("{upstream}^{{commit}}")).is_none() {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NoUpstream,
            crate::tr!(
                "Il ramo remoto dell'upstream non esiste piu'",
                "The upstream remote branch no longer exists"
            ),
            upstream,
        ));
    }

    let (ahead, behind) = ahead_behind(workspace, &upstream)?;
    let finish = |result: PullOutcome, conflicts: Vec<String>| -> Result<PullResult, GitOpError> {
        let (ahead, behind) = ahead_behind(workspace, &upstream)?;
        Ok(PullResult {
            result,
            conflicts,
            detail: None,
            ahead,
            behind,
        })
    };

    if behind == 0 {
        return finish(PullOutcome::UpToDate, Vec::new());
    }

    match strategy {
        PullStrategy::Ff => {
            if ahead > 0 {
                // Divergenza: nessuna mutazione, la scelta e' dell'utente.
                return finish(PullOutcome::Diverged, Vec::new());
            }
            let output = run_git_with_timeout(
                workspace,
                &["merge", "--ff-only", &upstream],
                crate::git_env::LOCAL_HOOK_TIMEOUT,
            )?;
            if !output.status.success() {
                return Err(GitOpError::output(
                    crate::tr!("Il fast-forward non e' riuscito", "The fast-forward failed"),
                    &output,
                ));
            }
            crate::git_state::invalidate(&root);
            finish(PullOutcome::FastForward, Vec::new())
        }
        PullStrategy::Rebase => {
            let output = run_git_with_timeout(
                workspace,
                &["rebase", "--autostash", &upstream],
                crate::git_env::LOCAL_HOOK_TIMEOUT,
            )?;
            if !output.status.success() {
                return pull_failure(workspace, &root, &upstream, &output);
            }
            if let Some(result) = autostash_conflict(workspace, &root, &upstream)? {
                return Ok(result);
            }
            crate::git_state::invalidate(&root);
            finish(PullOutcome::Rebased, Vec::new())
        }
        PullStrategy::Merge => {
            let output = run_git_with_timeout(
                workspace,
                &["merge", "--no-edit", "--autostash", &upstream],
                crate::git_env::LOCAL_HOOK_TIMEOUT,
            )?;
            if !output.status.success() {
                return pull_failure(workspace, &root, &upstream, &output);
            }
            if let Some(result) = autostash_conflict(workspace, &root, &upstream)? {
                return Ok(result);
            }
            crate::git_state::invalidate(&root);
            finish(PullOutcome::Merged, Vec::new())
        }
    }
}

/// Con `--autostash` un conflitto nel riapplicare le modifiche locali esce con
/// codice 0 e senza rebase/merge in corso: l'utente deve sapere che il suo
/// lavoro e' nello stash `autostash`, altrimenti il commit successivo
/// committerebbe i marcatori.
fn autostash_conflict(
    workspace: &Path,
    root: &Path,
    upstream: &str,
) -> Result<Option<PullResult>, GitOpError> {
    let conflicts = conflict_paths(workspace)?;
    if conflicts.is_empty() {
        return Ok(None);
    }
    crate::git_state::invalidate(root);
    let (ahead, behind) = ahead_behind(workspace, upstream)?;
    Ok(Some(PullResult {
        result: PullOutcome::Conflict,
        conflicts,
        detail: Some(
            crate::tr!(
                "Le modifiche non committate sono nello stash `autostash`: risolvi i conflitti e riapplica lo stash",
                "Your uncommitted changes are in the `autostash` stash: resolve the conflicts and re-apply the stash"
            )
            .to_string(),
        ),
        ahead,
        behind,
    }))
}

/// Conflitto: l'operazione resta aperta (rebase/merge in corso) e lo stato
/// viene mostrato con «Continua»/«Annulla»; nessun rollback silenzioso
/// (RAM-011).
fn pull_failure(
    workspace: &Path,
    root: &Path,
    upstream: &str,
    output: &std::process::Output,
) -> Result<PullResult, GitOpError> {
    let conflicts = conflict_paths(workspace).unwrap_or_default();
    if !conflicts.is_empty() {
        // L'albero e il git dir sono cambiati: lo stato in cache non vale piu'.
        crate::git_state::invalidate(root);
        let (ahead, behind) = ahead_behind(workspace, upstream)?;
        // Senza operazione in corso il conflitto viene dall'autostash (git
        // esce 0 ma i marcatori restano): l'utente deve sapere dello stash.
        let detail = operation_in(workspace).is_none().then(|| {
            crate::tr!(
                "Le modifiche non committate sono nello stash `autostash`: risolvi i conflitti e riapplica lo stash",
                "Your uncommitted changes are in the `autostash` stash: resolve the conflicts and re-apply the stash"
            )
            .to_string()
        });
        return Ok(PullResult {
            result: PullOutcome::Conflict,
            conflicts,
            detail,
            ahead,
            behind,
        });
    }
    if let Some(error) = network_error(output) {
        return Err(error);
    }
    Err(GitOpError::with_detail(
        GitOpErrorCode::Git,
        crate::tr!("La pull non e' riuscita", "The pull failed"),
        output_detail(output),
    ))
}

fn remote_names(root: &Path) -> Vec<String> {
    let output = match run_git(root, &["remote"]) {
        Ok(output) if output.status.success() => output,
        _ => return Vec::new(),
    };
    stdout_text(&output)
        .lines()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect()
}

/// Remoto e nome del ramo dell'upstream configurato, solo se il ref remoto
/// corrispondente esiste ancora: un upstream sparito non e' una destinazione.
fn configured_upstream(root: &Path, branch: &str) -> Option<(String, String)> {
    let remote = config_get(root, &format!("branch.{branch}.remote"))?;
    if remote == "." {
        return None;
    }
    let merge = config_get(root, &format!("branch.{branch}.merge"))?;
    let name = merge.strip_prefix("refs/heads/")?.to_string();
    if name.is_empty() {
        return None;
    }
    rev_parse(root, &format!("refs/remotes/{remote}/{name}"))?;
    Some((remote, name))
}

fn resolve_push_remote(root: &Path, branch: &str, requested: Option<&str>) -> Option<String> {
    if let Some(requested) = requested.map(str::trim).filter(|value| !value.is_empty()) {
        return Some(requested.to_string());
    }
    let remotes = remote_names(root);
    let exists = |name: &str| remotes.iter().any(|remote| remote == name);
    if let Some(name) = config_get(root, &format!("branch.{branch}.pushRemote")).filter(|n| exists(n)) {
        return Some(name);
    }
    if let Some(name) = config_get(root, "remote.pushDefault").filter(|n| exists(n)) {
        return Some(name);
    }
    if let Some(name) = config_get(root, &format!("branch.{branch}.remote"))
        .filter(|n| n != ".")
        .filter(|n| exists(n))
    {
        return Some(name);
    }
    if exists("origin") {
        return Some("origin".to_string());
    }
    match remotes.len() {
        1 => remotes.into_iter().next(),
        _ => None,
    }
}

pub(crate) fn push(
    workspace_path: &str,
    branch: &str,
    remote: Option<&str>,
    set_upstream: bool,
    force_with_lease: bool,
) -> Result<PushResult, GitOpError> {
    let workspace = Path::new(workspace_path);
    let root = repo_root(workspace)?;
    let branch = branch.trim();
    if !ref_exists(&root, &format!("refs/heads/{branch}")) {
        return Err(GitOpError::with_detail(
            GitOpErrorCode::NotFound,
            crate::tr!("Il ramo non esiste", "The branch does not exist"),
            branch.to_string(),
        ));
    }
    let Some(remote) = resolve_push_remote(&root, branch, remote) else {
        return Err(GitOpError::new(
            GitOpErrorCode::NoRemote,
            crate::tr!(
                "Il repository non ha un remote su cui pubblicare",
                "The repository has no remote to push to"
            ),
        ));
    };
    // Con un upstream configurato si aggiorna il SUO ramo sul remote, non un
    // ramo omonimo locale: altrimenti il push pubblica una ref nuova e
    // l'upstream resta indietro. Senza upstream (o sparito) vale il nome
    // locale.
    let upstream = configured_upstream(&root, branch)
        .filter(|(up_remote, _)| up_remote == &remote);
    let target_branch = match upstream {
        Some((_, name)) => name,
        None => branch.to_string(),
    };
    let refspec = format!("refs/heads/{branch}:refs/heads/{target_branch}");
    let tracking_tip = rev_parse(&root, &format!("refs/remotes/{remote}/{target_branch}"));
    let mut args: Vec<String> = vec!["push".to_string(), "--porcelain".to_string()];
    if set_upstream {
        args.push("--set-upstream".to_string());
    }
    if force_with_lease {
        // Il lease e' l'unico force ammesso, e solo su richiesta esplicita:
        // guarda la ref di tracking dell'upstream, non quella del nome locale.
        match tracking_tip.as_deref() {
            Some(tip) => args.push(format!(
                "--force-with-lease=refs/heads/{target_branch}:{tip}"
            )),
            None => args.push("--force-with-lease".to_string()),
        }
        args.push("--force-if-includes".to_string());
    }
    args.push(remote.clone());
    args.push(refspec);

    let mut command = super::git_command(&root);
    command.args(&args);
    let output = match crate::github::auth::capture_with_timeout(
        &mut command,
        crate::git_env::NETWORK_TIMEOUT,
    ) {
        Ok(Some(output)) => output,
        Ok(None) => {
            return Err(GitOpError::timeout(crate::tr!(
                "Il remote non ha risposto in tempo",
                "The remote did not respond in time"
            )))
        }
        Err(error) => return Err(GitOpError::spawn(&error)),
    };
    let stdout = stdout_text(&output);
    let lines: Vec<PushLine> = parse_porcelain(&stdout);
    let summary = lines
        .iter()
        .map(|line| line.summary.clone())
        .filter(|summary| !summary.is_empty())
        .collect::<Vec<_>>()
        .join("\n");

    if output.status.success() {
        crate::git_state::invalidate(&root);
        let up_to_date = !lines.is_empty() && lines.iter().all(|line| line.flag == '=');
        return Ok(PushResult {
            result: if up_to_date {
                PushOutcome::UpToDate
            } else {
                PushOutcome::Pushed
            },
            message: summary,
            upstream: upstream_of(&root, branch),
        });
    }

    crate::git_state::invalidate(&root);
    if lines.iter().any(|line| line.flag == '!') {
        let lower = summary.to_ascii_lowercase();
        let non_ff = lower.contains("fetch first")
            || lower.contains("non-fast-forward")
            || lower.contains("non-fast forward");
        return Ok(PushResult {
            result: if non_ff {
                PushOutcome::RejectedNonFf
            } else {
                PushOutcome::Rejected
            },
            message: if summary.is_empty() {
                output_detail(&output)
            } else {
                summary
            },
            upstream: upstream_of(&root, branch),
        });
    }
    if let Some(error) = network_error(&output) {
        return Err(error);
    }
    Err(GitOpError::output(
        crate::tr!("Il push non e' riuscito", "The push failed"),
        &output,
    ))
}

struct PushLine {
    flag: char,
    summary: String,
}

fn parse_porcelain(stdout: &str) -> Vec<PushLine> {
    // Formato: `<flag>\t<da>:<a>\t<riepilogo>`.
    stdout
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\t');
            let flag = fields.next()?.chars().next()?;
            let _refspec = fields.next();
            let summary = fields.next().unwrap_or_default().trim().to_string();
            matches!(flag, '*' | '=' | ' ' | '+' | '-' | '!').then_some(PushLine {
                flag,
                summary,
            })
        })
        .collect()
}
