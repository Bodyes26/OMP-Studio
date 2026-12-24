//! Lettura in blocco dei rami: una sola passata per la barra delle pill.
//!
//! Regola di prestazione: un processo per informazione del repository, non per
//! ramo. Con 300 rami la sorgente resta `for-each-ref` (una chiamata), i
//! worktree una, i remote una; l'unica eccezione sono i controlli di
//! ancestralita', limitati ai rami piu' recenti (vedi `MAX_ANCESTOR_CHECKS`).

use std::collections::{HashMap, HashSet};
use std::path::Path;

use super::error::GitOpError;
use super::{
    git_dir, has_head, project_subpath, run_git, stdout_text, studio_config, worktrees,
    GitOperation, StudioConfig,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RemoteProvider {
    Github,
    Gitlab,
    Bitbucket,
    Azure,
    Gitea,
    Other,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    pub name: String,
    pub fetch_url: String,
    pub push_url: String,
    pub provider: RemoteProvider,
    pub web_url: Option<String>,
    pub host: Option<String>,
    pub slug: Option<String>,
}

/// Da dove viene la base del ramo (RAM-007), nell'ordine di precedenza.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BaseSource {
    Override,
    Upstream,
    Default,
    Conventional,
    Primary,
    None,
}

#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioBranchMeta {
    pub lane_id: Option<String>,
    pub managed: bool,
    pub adopted: bool,
    pub base_commit: Option<String>,
    pub target_branch: Option<String>,
    pub integrated_commit: Option<String>,
    pub integrated_target: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub tip: String,
    /// Secondi Unix del commit in cima.
    pub committer_date: i64,
    pub author_email: Option<String>,
    pub subject: String,
    pub upstream: Option<String>,
    /// Upstream configurato ma ref remoto sparito (`[gone]`).
    pub upstream_gone: bool,
    pub ahead: Option<i64>,
    pub behind: Option<i64>,
    /// Cartella in cui il ramo e' in checkout (copia principale o worktree).
    pub worktree_path: Option<String>,
    pub is_primary: bool,
    pub locked_reason: Option<String>,
    pub prunable_reason: Option<String>,
    pub studio: StudioBranchMeta,
    /// Base risolta (nome di ramo locale o `remote/ramo`).
    pub base_ref: Option<String>,
    pub base_source: BaseSource,
    pub merged_into_base: bool,
    pub is_default: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteBranchInfo {
    pub remote: String,
    /// Nome senza il prefisso del remote.
    pub name: String,
    /// `origin/feature/x`.
    #[serde(rename = "ref")]
    pub ref_name: String,
    pub tip: String,
    pub committer_date: i64,
    pub author_email: Option<String>,
    pub subject: String,
    /// Ramo locale che lo segue come upstream, se c'e'.
    pub tracked_by: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchOverview {
    pub repo_root: String,
    /// Percorso del progetto dentro il repository ('' se coincide).
    pub project_subpath: String,
    pub primary_checkout_path: String,
    pub primary_branch: Option<String>,
    pub primary_detached: bool,
    /// Repository senza commit.
    pub unborn: bool,
    pub default_branch: Option<String>,
    pub remotes: Vec<RemoteInfo>,
    pub user_email: Option<String>,
    /// Operazione in corso nella cartella interrogata.
    pub operation: Option<GitOperation>,
    pub branches: Vec<BranchInfo>,
    pub remote_branches: Vec<RemoteBranchInfo>,
}

#[derive(Clone, Debug)]
struct RefRecord {
    full_name: String,
    object_name: String,
    committer_date: i64,
    author_email: Option<String>,
    subject: String,
    upstream_short: Option<String>,
    upstream_track: Option<String>,
}

/// Base risolta per un ramo; esposta anche al diff.
#[derive(Clone, Debug)]
pub(crate) struct BaseResolution {
    pub base_ref: Option<String>,
    pub source: BaseSource,
}

#[derive(Clone, Debug)]
struct DefaultBranch {
    name: String,
    /// Remote il cui HEAD simbolico ha indicato il default; assente quando il
    /// default viene dalle convenzioni locali.
    remote: Option<String>,
    source: BaseSource,
}

pub(crate) fn overview(project_path: &str) -> Result<BranchOverview, GitOpError> {
    let project = Path::new(project_path);
    // PERF-020: la radice si ricava con gix; la CLI resta il ripiego.
    let root = match crate::git_read::work_tree_root(project) {
        Some(root) => root,
        None => super::repo_root(project)?,
    };
    build(&root, project, true)
}

fn join_scoped<T>(worker: std::thread::ScopedJoinHandle<'_, T>) -> T {
    worker
        .join()
        .unwrap_or_else(|payload| std::panic::resume_unwind(payload))
}

/// `rev-parse --absolute-git-dir` in processo, con la CLI come ripiego.
fn operation_of(root: &Path) -> Option<GitOperation> {
    let dir = crate::git_read::open_git_dir(root).or_else(|| git_dir(root).ok())?;
    super::operation_at(&dir)
}

/// Vero se HEAD risolve a un commit: gix in processo, CLI come ripiego.
fn repository_has_head(root: &Path) -> bool {
    crate::git_read::has_head(root).unwrap_or_else(|| has_head(root))
}

/// Nome breve del branch di HEAD: gix in processo, CLI come ripiego.
fn head_branch_name(root: &Path) -> Option<String> {
    match crate::git_read::current_branch(root) {
        Some(branch) => branch,
        None => super::current_branch(root),
    }
}

/// `merged_checks=false` evita i controlli di ancestralita': il diff di un
/// singolo ramo non ha bisogno di sapere se gli altri 300 sono integrati.
pub(crate) fn build(
    root: &Path,
    project_path: &Path,
    merged_checks: bool,
) -> Result<BranchOverview, GitOpError> {
    // PERF-020: le letture git indipendenti partono insieme; quelle in
    // processo (gix, canonicalize) girano mentre i processi lavorano.
    let (refs, worktrees, remotes, studio, operation, user_email, subpath) =
        std::thread::scope(|scope| {
            let refs = scope.spawn(|| for_each_ref(root));
            let worktrees = scope.spawn(|| worktrees(root));
            let remotes = scope.spawn(|| remotes(root));
            let studio = scope.spawn(|| studio_config(root));
            let operation = operation_of(root);
            let user_email = user_email(root);
            let subpath = project_subpath(root, project_path);
            (
                join_scoped(refs),
                join_scoped(worktrees),
                join_scoped(remotes),
                join_scoped(studio),
                operation,
                user_email,
                subpath,
            )
        });
    let refs = refs?;
    let worktrees = worktrees?;
    let remotes = remotes?;
    let studio = studio?;

    let mut local: HashMap<String, usize> = HashMap::new();
    let mut remote_refs: HashSet<String> = HashSet::new();
    for (index, record) in refs.iter().enumerate() {
        if let Some(name) = record.full_name.strip_prefix("refs/heads/") {
            local.insert(name.to_string(), index);
        } else if let Some(name) = record.full_name.strip_prefix("refs/remotes/") {
            remote_refs.insert(name.to_string());
        }
    }

    let remote_names: Vec<String> = remotes.iter().map(|remote| remote.name.clone()).collect();
    let unborn = local.is_empty() && !repository_has_head(root);
    let default = default_branch(root, &remote_names, |name| local.contains_key(name)).or_else(|| {
        // Repository senza commit: il default e' il ramo che HEAD nominera'
        // al primo commit.
        unborn.then(|| head_branch_name(root)).flatten().map(|name| DefaultBranch {
            name,
            remote: None,
            source: BaseSource::Conventional,
        })
    });
    let primary = worktrees.first();
    let primary_checkout_path = primary
        .map(|entry| super::path_string(&entry.path))
        .unwrap_or_else(|| super::path_string(root));
    let primary_branch = primary.and_then(|entry| entry.branch.clone());
    let primary_detached = primary
        .map(|entry| entry.detached || entry.branch.is_none())
        .unwrap_or(false);

    // Occupazione: ramo -> (cartella, e' la copia principale, lock, prunable).
    let mut occupancy: HashMap<String, (String, bool, Option<String>, Option<String>)> =
        HashMap::new();
    for (index, entry) in worktrees.iter().enumerate() {
        let Some(branch) = entry.branch.clone() else {
            continue;
        };
        occupancy.insert(
            branch,
            (
                super::path_string(&entry.path),
                index == 0,
                entry.locked.clone().filter(|text| !text.is_empty()),
                entry.prunable.clone().filter(|text| !text.is_empty()),
            ),
        );
    }

    let remote_tips: HashMap<String, String> = refs
        .iter()
        .filter_map(|record| {
            record
                .full_name
                .strip_prefix("refs/remotes/")
                .map(|name| (name.to_string(), record.object_name.clone()))
        })
        .collect();
    let local_tips: HashMap<String, String> = refs
        .iter()
        .filter_map(|record| {
            record
                .full_name
                .strip_prefix("refs/heads/")
                .map(|name| (name.to_string(), record.object_name.clone()))
        })
        .collect();

    let context = BaseContext {
        local_tips: &local_tips,
        remote_tips: &remote_tips,
        default: default.clone(),
        primary_branch: primary_branch.clone(),
    };

    let mut branches: Vec<BranchInfo> = Vec::with_capacity(local.len());
    for record in refs.iter() {
        let Some(name) = record.full_name.strip_prefix("refs/heads/") else {
            continue;
        };
        let mut config = studio.get(name).cloned().unwrap_or_default();
        // La ricevuta dello squash non copre il lavoro aggiunto dopo il merge.
        if config.integrated_source.as_deref() != Some(record.object_name.as_str()) {
            config.integrated_commit = None;
        }
        let (upstream_gone, ahead, behind) = parse_track(record.upstream_track.as_deref());
        let base = resolve_base(
            &context,
            &config,
            name,
            record.upstream_short.as_deref(),
            upstream_gone,
        );
        // La ricevuta vale solo finche' il commit integrato e' ancora
        // contenuto nel target: un reset o una riscrittura lo rende falso.
        if let Some(commit) = config.integrated_commit.as_deref() {
            let target_ref = config
                .integrated_target
                .as_deref()
                .and_then(|target| context.full_ref(target))
                .or_else(|| {
                    config
                        .target_branch
                        .as_deref()
                        .and_then(|target| context.full_ref(target))
                })
                .or_else(|| {
                    base.base_ref
                        .as_deref()
                        .and_then(|reference| context.full_ref(reference))
                });
            let still_in_target = target_ref.is_some_and(|target| {
                super::is_ancestor(root, commit, &target).unwrap_or(false)
            });
            if !still_in_target {
                config.integrated_commit = None;
            }
        }
        let occupied = occupancy.get(name);
        let is_default = default
            .as_ref()
            .map(|value| value.name == name)
            .unwrap_or(false);
        branches.push(BranchInfo {
            name: name.to_string(),
            tip: record.object_name.clone(),
            committer_date: record.committer_date,
            author_email: record.author_email.clone(),
            subject: record.subject.clone(),
            upstream: record.upstream_short.clone(),
            upstream_gone,
            ahead,
            behind,
            worktree_path: occupied.map(|entry| entry.0.clone()),
            is_primary: occupied.map(|entry| entry.1).unwrap_or(false),
            locked_reason: occupied.and_then(|entry| entry.2.clone()),
            prunable_reason: occupied.and_then(|entry| entry.3.clone()),
            studio: StudioBranchMeta {
                lane_id: config.lane_id.clone(),
                managed: config.managed,
                adopted: config.adopted,
                base_commit: config.base_commit.clone(),
                target_branch: config.target_branch.clone(),
                integrated_commit: config.integrated_commit.clone(),
                integrated_target: config.integrated_target.clone(),
            },
            base_ref: base.base_ref.clone(),
            base_source: base.source,
            merged_into_base: config.integrated_commit.is_some(),
            is_default,
        });
    }

    if merged_checks {
        mark_merged(root, &mut branches, &context)?;
    }

    let upstream_to_local: HashMap<&str, &str> = branches
        .iter()
        .filter_map(|info| info.upstream.as_deref().map(|upstream| (upstream, info.name.as_str())))
        .collect();
    let remote_branches: Vec<RemoteBranchInfo> = refs
        .iter()
        .filter_map(|record| {
            let name = record.full_name.strip_prefix("refs/remotes/")?;
            let (remote, branch) = name.split_once('/')?;
            if branch == "HEAD" {
                return None;
            }
            let tracked_by = upstream_to_local.get(name).map(|local| local.to_string());
            Some(RemoteBranchInfo {
                remote: remote.to_string(),
                name: branch.to_string(),
                ref_name: name.to_string(),
                tip: record.object_name.clone(),
                committer_date: record.committer_date,
                author_email: record.author_email.clone(),
                subject: record.subject.clone(),
                tracked_by,
            })
        })
        .collect();

    Ok(BranchOverview {
        repo_root: super::path_string(root),
        project_subpath: subpath,
        primary_checkout_path,
        primary_branch,
        primary_detached,
        unborn,
        default_branch: default.map(|value| value.name),
        remotes,
        user_email,
        operation,
        branches,
        remote_branches,
    })
}

struct BaseContext<'a> {
    local_tips: &'a HashMap<String, String>,
    remote_tips: &'a HashMap<String, String>,
    default: Option<DefaultBranch>,
    primary_branch: Option<String>,
}

impl BaseContext<'_> {
    fn exists(&self, reference: &str) -> bool {
        self.local_tips.contains_key(reference) || self.remote_tips.contains_key(reference)
    }

    /// Ref qualificata: un tag omonimo non deve mai essere scambiato per il
    /// ramo (git risolve prima `refs/tags/<nome>`).
    fn full_ref(&self, reference: &str) -> Option<String> {
        if self.local_tips.contains_key(reference) {
            Some(format!("refs/heads/{reference}"))
        } else if self.remote_tips.contains_key(reference) {
            Some(format!("refs/remotes/{reference}"))
        } else {
            None
        }
    }
}

fn resolve_base(
    context: &BaseContext<'_>,
    config: &StudioConfig,
    branch: &str,
    upstream_short: Option<&str>,
    upstream_gone: bool,
) -> BaseResolution {
    let none = BaseResolution {
        base_ref: None,
        source: BaseSource::None,
    };

    // Il ramo di default non ha base: e' il riferimento di tutti gli altri.
    let is_default = context
        .default
        .as_ref()
        .map(|value| value.name == branch)
        .unwrap_or(false);
    if is_default {
        return none;
    }

    if let Some(override_ref) = config
        .base_ref
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .filter(|value| *value != branch && context.exists(value))
    {
        return BaseResolution {
            base_ref: Some(override_ref.to_string()),
            source: BaseSource::Override,
        };
    }

    // Un upstream che punta a un ramo diverso e' una base esplicita scelta
    // dall'utente (es. `feature/x` che segue `origin/main`); se punta a se
    // stesso non dice nulla sulla base.
    if !upstream_gone {
        if let Some(upstream) = upstream_short.filter(|value| !value.is_empty()) {
            let without_remote = upstream.split_once('/').map(|(_, rest)| rest).unwrap_or(upstream);
            if without_remote != branch
                && upstream != branch
                && context.exists(upstream)
            {
                return BaseResolution {
                    base_ref: Some(upstream.to_string()),
                    source: BaseSource::Upstream,
                };
            }
        }
    }

    if let Some(default) = context.default.as_ref().filter(|value| value.name != branch) {
        // Il default remoto puo' non avere un ramo locale: in quel caso la
        // base e' il suo ref remoto.
        let local = default.name.clone();
        let remote_ref = default
            .remote
            .as_ref()
            .map(|remote| format!("{remote}/{}", default.name))
            .filter(|reference| context.remote_tips.contains_key(reference))
            .or_else(|| {
                context
                    .remote_tips
                    .keys()
                    .find(|reference| {
                        reference
                            .split_once('/')
                            .map(|(_, name)| name == default.name)
                            .unwrap_or(false)
                    })
                    .cloned()
            });
        let candidate = if context.local_tips.contains_key(&local) {
            Some(local)
        } else {
            remote_ref
        };
        if let Some(candidate) = candidate.filter(|reference| reference != branch) {
            return BaseResolution {
                base_ref: Some(candidate),
                source: default.source,
            };
        }
    }

    for conventional in ["main", "master", "trunk", "develop"] {
        if conventional != branch && context.local_tips.contains_key(conventional) {
            return BaseResolution {
                base_ref: Some(conventional.to_string()),
                source: BaseSource::Conventional,
            };
        }
    }

    if let Some(primary) = context
        .primary_branch
        .as_deref()
        .filter(|value| *value != branch && context.local_tips.contains_key(*value))
    {
        return BaseResolution {
            base_ref: Some(primary.to_string()),
            source: BaseSource::Primary,
        };
    }

    none
}

/// Marca i rami gia' contenuti nella base. Un `for-each-ref --merged` per
/// ogni base distinta: prima erano fino a 50 processi `merge-base` in fila,
/// che su Windows costavano secondi a ogni refresh.
fn mark_merged(
    root: &Path,
    branches: &mut [BranchInfo],
    context: &BaseContext<'_>,
) -> Result<(), GitOpError> {
    let mut by_base: HashMap<String, Vec<usize>> = HashMap::new();
    for (index, info) in branches.iter().enumerate() {
        if info.is_default || info.merged_into_base {
            continue;
        }
        let Some(base) = info.base_ref.clone() else {
            continue;
        };
        by_base.entry(base).or_default().push(index);
    }
    let tasks: Vec<(String, Vec<usize>)> = by_base
        .into_iter()
        .filter_map(|(base, indices)| context.full_ref(&base).map(|full| (full, indices)))
        .collect();
    // PERF-020: una base distinta e' indipendente dall'altra, quindi i
    // controlli partono insieme invece di sommarsi; al massimo quattro per
    // volta, oltre si saturerebbero thread e processi git (Windows con
    // antivirus li paga cari).
    const PARALLEL_BASES: usize = 4;
    for batch in tasks.chunks(PARALLEL_BASES) {
        let results = std::thread::scope(|scope| {
            let workers: Vec<_> = batch
                .iter()
                .map(|(full, _)| {
                    scope.spawn(move || {
                        let merged = format!("--merged={full}");
                        run_git(
                            root,
                            &["for-each-ref", &merged, "--format=%(refname)", "refs/heads"],
                        )
                    })
                })
                .collect();
            workers.into_iter().map(join_scoped).collect::<Vec<_>>()
        });
        for ((_, indices), result) in batch.iter().zip(results) {
            let output = result?;
            if !output.status.success() {
                return Err(GitOpError::output(
                    crate::tr!(
                        "Impossibile leggere i rami integrati",
                        "Cannot read the merged branches"
                    ),
                    &output,
                ));
            }
            let merged: HashSet<String> = stdout_text(&output)
                .lines()
                .filter_map(|line| line.trim().strip_prefix("refs/heads/"))
                .map(str::to_string)
                .collect();
            for &index in indices {
                if merged.contains(&branches[index].name) {
                    branches[index].merged_into_base = true;
                }
            }
        }
    }
    Ok(())
}

const REF_FORMAT: &str = "%(refname)%00%(objectname)%00%(committerdate:unix)%00%(authoremail)%00%(subject)%00%(upstream:short)%00%(upstream:track)";

fn for_each_ref(root: &Path) -> Result<Vec<RefRecord>, GitOpError> {
    let output = run_git(
        root,
        &[
            "for-each-ref",
            &format!("--format={REF_FORMAT}"),
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Impossibile leggere i rami del repository",
                "Cannot read the repository branches"
            ),
            &output,
        ));
    }
    Ok(parse_refs(&output.stdout))
}

fn parse_refs(bytes: &[u8]) -> Vec<RefRecord> {
    let text = String::from_utf8_lossy(bytes);
    let mut records = Vec::new();
    for line in text.lines() {
        let mut fields = line.split('\0');
        let Some(full_name) = fields.next() else {
            continue;
        };
        if full_name.is_empty() {
            continue;
        }
        let object_name = fields.next().unwrap_or_default().to_string();
        let committer_date = fields
            .next()
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0);
        let author_email = fields
            .next()
            .map(|value| value.trim().trim_start_matches('<').trim_end_matches('>').to_string())
            .filter(|value| !value.is_empty());
        let subject = fields.next().unwrap_or_default().to_string();
        let upstream_short = fields
            .next()
            .map(str::to_string)
            .filter(|value| !value.is_empty());
        let upstream_track = fields
            .next()
            .map(str::to_string)
            .filter(|value| !value.is_empty());
        records.push(RefRecord {
            full_name: full_name.to_string(),
            object_name,
            committer_date,
            author_email,
            subject,
            upstream_short,
            upstream_track,
        });
    }
    records
}

fn user_email(root: &Path) -> Option<String> {
    // PERF-020: la configurazione si legge in processo; la CLI resta il
    // ripiego quando gix non risponde.
    if let Some(value) = crate::git_read::user_email(root) {
        return value;
    }
    let output = run_git(root, &["config", "user.email"]).ok()?;
    if !output.status.success() {
        return None;
    }
    let value = stdout_text(&output).trim().to_string();
    (!value.is_empty()).then_some(value)
}

fn default_branch(
    root: &Path,
    remote_names: &[String],
    has_local: impl Fn(&str) -> bool,
) -> Option<DefaultBranch> {
    // Prima l'HEAD simbolico di un remote (preferendo `origin`), poi le
    // convenzioni locali: un repo senza remote non ha un default dichiarato.
    let ordered: Vec<&String> = remote_names
        .iter()
        .filter(|name| name.as_str() == "origin")
        .chain(remote_names.iter().filter(|name| name.as_str() != "origin"))
        .collect();
    for remote in ordered {
        let reference = format!("refs/remotes/{remote}/HEAD");
        let target = match crate::git_read::symbolic_ref(root, &reference) {
            Some(Some(target)) => target,
            Some(None) => continue,
            None => {
                let output = run_git(root, &["symbolic-ref", "--quiet", &reference]).ok();
                let Some(output) = output.filter(|output| output.status.success()) else {
                    continue;
                };
                stdout_text(&output).trim().to_string()
            }
        };
        if let Some(name) = target.strip_prefix(&format!("refs/remotes/{remote}/")) {
            return Some(DefaultBranch {
                name: name.to_string(),
                remote: Some(remote.clone()),
                source: BaseSource::Default,
            });
        }
    }
    for conventional in ["main", "master", "trunk", "develop"] {
        if has_local(conventional) {
            return Some(DefaultBranch {
                name: conventional.to_string(),
                remote: None,
                source: BaseSource::Conventional,
            });
        }
    }
    None
}

pub(crate) fn parse_track(track: Option<&str>) -> (bool, Option<i64>, Option<i64>) {
    let Some(track) = track else {
        return (false, None, None);
    };
    if track.contains("gone") {
        return (true, None, None);
    }
    let mut ahead = None;
    let mut behind = None;
    for part in track.split(',') {
        let value = part.trim().trim_start_matches('[').trim_end_matches(']').trim();
        if let Some(rest) = value.strip_prefix("ahead ") {
            ahead = rest.trim().parse::<i64>().ok();
        } else if let Some(rest) = value.strip_prefix("behind ") {
            behind = rest.trim().parse::<i64>().ok();
        }
    }
    (false, ahead, behind)
}

fn remotes(root: &Path) -> Result<Vec<RemoteInfo>, GitOpError> {
    let output = run_git(root, &["remote", "-v"])?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Impossibile leggere i remote del repository",
                "Cannot read the repository remotes"
            ),
            &output,
        ));
    }
    let mut order: Vec<String> = Vec::new();
    let mut fetch_urls: HashMap<String, String> = HashMap::new();
    let mut push_urls: HashMap<String, String> = HashMap::new();
    for line in stdout_text(&output).lines() {
        // Formato: `nome<TAB>url (fetch)`. L'URL puo' contenere spazi
        // (`C:\Users\Mario Rossi\repo.git`): si divide sul TAB e poi sul
        // suffisso fra parentesi.
        let Some((name, rest)) = line.split_once('\t') else {
            continue;
        };
        let (url, kind) = match rest.rsplit_once(' ') {
            Some((url, kind)) => (url, kind.trim()),
            None => (rest, ""),
        };
        if !fetch_urls.contains_key(name) && !push_urls.contains_key(name) {
            order.push(name.to_string());
        }
        if kind == "(fetch)" {
            fetch_urls.entry(name.to_string()).or_insert_with(|| url.to_string());
        } else if kind == "(push)" {
            push_urls.entry(name.to_string()).or_insert_with(|| url.to_string());
        }
    }
    Ok(order
        .into_iter()
        .map(|name| {
            let fetch_url = fetch_urls.get(&name).cloned().unwrap_or_default();
            let push_url = push_urls.get(&name).cloned().unwrap_or_else(|| fetch_url.clone());
            let parsed = parse_remote_url(&fetch_url);
            RemoteInfo {
                name,
                fetch_url: strip_credentials(&fetch_url),
                push_url: strip_credentials(&push_url),
                provider: parsed.provider,
                web_url: parsed.web_url,
                host: parsed.host,
                slug: parsed.slug,
            }
        })
        .collect())
}

/// Toglie `utente[:password]@` dall'URL: la overview arriva alla UI e, con la
/// multi-istanza, anche alle altre macchine (le credenziali non viaggiano).
fn strip_credentials(url: &str) -> String {
    let trimmed = url.trim();
    if let Some(scheme_end) = trimmed.find("://") {
        let (scheme, rest) = trimmed.split_at(scheme_end + 3);
        let authority_end = rest.find('/').unwrap_or(rest.len());
        if let Some(at) = rest[..authority_end].rfind('@') {
            return format!("{scheme}{}", &rest[at + 1..]);
        }
        return trimmed.to_string();
    }
    // scp-like: utente@host:percorso
    if let Some((user_host, path)) = trimmed.split_once(':') {
        if let Some((_, host)) = user_host.rsplit_once('@') {
            if !host.is_empty() && !host.contains('/') {
                return format!("{host}:{path}");
            }
        }
    }
    trimmed.to_string()
}

/// Dati minimi per il diff di un ramo: niente scansione di tutti i ref con
/// upstream e data, che costava due letture complete a ogni refresh.
pub(crate) struct DiffContext {
    pub tip: String,
    pub base_ref: Option<String>,
    pub worktree_path: Option<String>,
    pub project_subpath: String,
}

pub(crate) fn branch_diff_context(
    root: &Path,
    project_path: &Path,
    branch: &str,
) -> Result<Option<DiffContext>, GitOpError> {
    let Some(record) = for_each_ref_one(root, branch)? else {
        return Ok(None);
    };
    let (local_tips, remote_tips) = ref_index(root)?;
    let remote_names: Vec<String> = super::run_git(root, &["remote"])
        .ok()
        .filter(|output| output.status.success())
        .map(|output| {
            super::stdout_text(&output)
                .lines()
                .map(|line| line.trim().to_string())
                .filter(|line| !line.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let default = default_branch(root, &remote_names, |name| local_tips.contains_key(name));
    let worktrees = super::worktrees(root)?;
    let primary_branch = worktrees.first().and_then(|entry| entry.branch.clone());
    let config = super::studio_config(root)?
        .get(branch)
        .cloned()
        .unwrap_or_default();
    let context = BaseContext {
        local_tips: &local_tips,
        remote_tips: &remote_tips,
        default,
        primary_branch,
    };
    let (upstream_gone, _ahead, _behind) = parse_track(record.upstream_track.as_deref());
    let base = resolve_base(
        &context,
        &config,
        branch,
        record.upstream_short.as_deref(),
        upstream_gone,
    );
    let worktree_path = worktrees
        .iter()
        .find(|entry| entry.branch.as_deref() == Some(branch))
        .map(|entry| super::path_string(&entry.path));
    Ok(Some(DiffContext {
        tip: record.object_name,
        base_ref: base.base_ref,
        worktree_path,
        project_subpath: super::project_subpath(root, project_path),
    }))
}

type RefTips = HashMap<String, String>;

fn ref_index(root: &Path) -> Result<(RefTips, RefTips), GitOpError> {
    let output = super::run_git(
        root,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(objectname)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!(
                "Impossibile leggere i rami del repository",
                "Cannot read the repository branches"
            ),
            &output,
        ));
    }
    let mut local = HashMap::new();
    let mut remote = HashMap::new();
    for line in super::stdout_text(&output).lines() {
        let mut fields = line.split('\0');
        let (Some(name), Some(tip)) = (fields.next(), fields.next()) else {
            continue;
        };
        if let Some(name) = name.strip_prefix("refs/heads/") {
            local.insert(name.to_string(), tip.to_string());
        } else if let Some(name) = name.strip_prefix("refs/remotes/") {
            remote.insert(name.to_string(), tip.to_string());
        }
    }
    Ok((local, remote))
}

fn for_each_ref_one(root: &Path, branch: &str) -> Result<Option<RefRecord>, GitOpError> {
    // `for-each-ref` tratta il pattern come prefisso: il filtro esatto evita
    // che il ramo `feature` prenda i dati di `feature/x`.
    let format = REF_FORMAT;
    let pattern = format!("refs/heads/{branch}");
    let output = super::run_git(
        root,
        &["for-each-ref", &format!("--format={format}"), &pattern],
    )?;
    if !output.status.success() {
        return Err(GitOpError::output(
            crate::tr!("Impossibile leggere il ramo", "Cannot read the branch"),
            &output,
        ));
    }
    let wanted = pattern;
    Ok(parse_refs(&output.stdout)
        .into_iter()
        .find(|record| record.full_name == wanted))
}

struct ParsedRemote {
    host: Option<String>,
    provider: RemoteProvider,
    web_url: Option<String>,
    slug: Option<String>,
}

fn parse_remote_url(url: &str) -> ParsedRemote {
    let trimmed = url.trim();
    let (host, path) = split_remote_url(trimmed);
    let provider = host
        .as_deref()
        .map(provider_for_host)
        .unwrap_or(RemoteProvider::Other);
    let path = path.trim_matches('/').to_string();
    let without_git = path.strip_suffix(".git").unwrap_or(&path).to_string();
    let web_url = host
        .as_deref()
        .filter(|_| !without_git.is_empty())
        .map(|host| format!("https://{host}/{without_git}"));
    let slug = if without_git.is_empty() {
        None
    } else {
        Some(match provider {
            RemoteProvider::Github | RemoteProvider::Bitbucket | RemoteProvider::Gitea => {
                without_git.splitn(3, '/').take(2).collect::<Vec<_>>().join("/")
            }
            _ => without_git.clone(),
        })
    };
    ParsedRemote {
        host,
        provider,
        web_url,
        slug,
    }
}

fn split_remote_url(url: &str) -> (Option<String>, String) {
    // Forme riconosciute: https://[utente@]host/percorso, ssh://[utente@]host[:porta]/percorso,
    // scp-like utente@host:percorso. Un percorso locale non ha host.
    let without_scheme = if let Some(rest) = url.strip_prefix("https://") {
        rest
    } else if let Some(rest) = url.strip_prefix("http://") {
        rest
    } else if let Some(rest) = url.strip_prefix("ssh://") {
        rest
    } else if let Some(rest) = url.strip_prefix("git://") {
        rest
    } else if let Some(rest) = url.strip_prefix("file://") {
        return (None, rest.to_string());
    } else {
        // scp-like: utente@host:percorso
        if let Some((user_host, path)) = url.split_once(':') {
            if let Some((_, host)) = user_host.split_once('@') {
                if !host.is_empty() && !host.contains('/') {
                    return (Some(host.to_string()), path.to_string());
                }
            }
        }
        return (None, url.to_string());
    };
    let (authority, path) = match without_scheme.split_once('/') {
        Some((authority, path)) => (authority, format!("/{path}")),
        None => (without_scheme, String::new()),
    };
    let host = authority.rsplit('@').next().unwrap_or(authority);
    let host = host.split(':').next().unwrap_or(host);
    let host = (!host.is_empty()).then(|| host.to_string());
    (host, path)
}

fn provider_for_host(host: &str) -> RemoteProvider {
    let lower = host.to_ascii_lowercase();
    if lower == "github.com" || lower.ends_with(".github.com") {
        RemoteProvider::Github
    } else if lower == "gitlab.com" || lower.contains("gitlab") {
        RemoteProvider::Gitlab
    } else if lower == "bitbucket.org" || lower.contains("bitbucket") {
        RemoteProvider::Bitbucket
    } else if lower == "dev.azure.com"
        || lower.ends_with(".visualstudio.com")
        || lower.contains("azure")
    {
        RemoteProvider::Azure
    } else if lower == "codeberg.org" || lower.contains("gitea") {
        RemoteProvider::Gitea
    } else {
        RemoteProvider::Other
    }
}
