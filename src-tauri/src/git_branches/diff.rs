//! Diff three-dot di un ramo rispetto alla sua base (RAM-007, RAM-008).
//!
//! Il merge-base e' calcolato al volo: la base puo' avanzare e il diff deve
//! mostrare solo cio' che il ramo ha aggiunto, non i commit recenti della base.

use std::collections::BTreeMap;
use std::path::Path;

use super::error::{GitOpError, GitOpErrorCode};
use super::overview;
use super::{project_relative, repo_root, run_git, stdout_text};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
pub enum DiffFileStatus {
    #[serde(rename = "A")]
    Added,
    #[serde(rename = "M")]
    Modified,
    #[serde(rename = "D")]
    Deleted,
    #[serde(rename = "R")]
    Renamed,
    #[serde(rename = "C")]
    Copied,
    #[serde(rename = "T")]
    TypeChanged,
    /// Non tracciato (la UI lo distingue da A, che e' un file aggiunto).
    #[serde(rename = "U")]
    Untracked,
    /// In conflitto.
    #[serde(rename = "X")]
    Unmerged,
}

impl DiffFileStatus {
    fn from_code(code: char) -> Self {
        match code {
            'A' => Self::Added,
            'D' => Self::Deleted,
            'R' => Self::Renamed,
            'C' => Self::Copied,
            'T' => Self::TypeChanged,
            'U' => Self::Unmerged,
            _ => Self::Modified,
        }
    }
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchDiffFile {
    /// Relativo alla cartella del progetto, separatore `/`.
    pub path: String,
    pub old_path: Option<String>,
    pub status: DiffFileStatus,
    pub additions: i64,
    pub deletions: i64,
    pub binary: bool,
    pub committed: bool,
    pub working: bool,
    /// Fuori dalla sottocartella del progetto.
    pub outside: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchCommit {
    pub sha: String,
    pub short: String,
    pub subject: String,
    pub author: String,
    pub time: i64,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchDiff {
    pub branch: String,
    pub base_ref: Option<String>,
    pub merge_base: Option<String>,
    pub ahead: i64,
    pub behind: i64,
    pub files: Vec<BranchDiffFile>,
    pub commits: Vec<BranchCommit>,
    pub additions: i64,
    pub deletions: i64,
    pub unavailable: Option<String>,
}

pub(crate) fn branch_diff(
    project_path: &str,
    branch: &str,
    base_ref: Option<&str>,
    include_working: bool,
) -> Result<BranchDiff, GitOpError> {
    let project = Path::new(project_path);
    let root = repo_root(project)?;
    // Solo il ramo richiesto e la sua base: ricostruire l'intera overview a
    // ogni refresh del file tree costava due scansioni complete dei ref.
    let context = overview::branch_diff_context(&root, project, branch)?.ok_or_else(|| {
        GitOpError::with_detail(
            GitOpErrorCode::NotFound,
            crate::tr!("Il ramo non esiste", "The branch does not exist"),
            branch.to_string(),
        )
    })?;
    let tip = context.tip.clone();
    let base = base_ref
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| context.base_ref.clone());

    let mut diff = BranchDiff {
        branch: branch.to_string(),
        base_ref: base.clone(),
        merge_base: None,
        ahead: 0,
        behind: 0,
        files: Vec::new(),
        commits: Vec::new(),
        additions: 0,
        deletions: 0,
        unavailable: None,
    };

    let Some(base) = base else {
        diff.unavailable = Some(
            crate::tr!(
                "Nessuna base: la differenza del ramo non e' calcolabile",
                "No base: the branch difference cannot be computed"
            )
            .to_string(),
        );
        return Ok(diff);
    };

    let output = run_git(&root, &["merge-base", &base, &tip])?;
    if !output.status.success() {
        diff.unavailable = Some(
            crate::tr!(
                "Base non calcolabile: storia poco profonda o storie sconnesse",
                "Base not computable: shallow history or unrelated histories"
            )
            .to_string(),
        );
        return Ok(diff);
    }
    let merge_base = stdout_text(&output).trim().to_string();
    if merge_base.is_empty() {
        diff.unavailable = Some(
            crate::tr!("Base non calcolabile", "Base not computable").to_string(),
        );
        return Ok(diff);
    }
    diff.merge_base = Some(merge_base.clone());

    let counts = run_git(
        &root,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{base}...{tip}"),
        ],
    )?;
    if counts.status.success() {
        let text = stdout_text(&counts);
        let mut fields = text.split_whitespace();
        let left = fields.next().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
        let right = fields.next().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
        // left = solo nella base (indietro), right = solo nel ramo (avanti).
        diff.behind = left;
        diff.ahead = right;
    }

    diff.commits = commits(&root, &merge_base, &tip)?;

    let mut files: BTreeMap<String, BranchDiffFile> = BTreeMap::new();
    let name_status = run_git(
        &root,
        &["diff", "-z", "--name-status", "-M", &merge_base, &tip],
    )?;
    if !name_status.status.success() {
        diff.unavailable = Some(
            crate::tr!("Il diff del ramo non e' calcolabile", "The branch diff cannot be computed")
                .to_string(),
        );
        return Ok(diff);
    }
    let statuses = parse_name_status(&name_status.stdout);
    let numstat = run_git(
        &root,
        &["diff", "-z", "--numstat", "-M", &merge_base, &tip],
    )?;
    let stats = if numstat.status.success() {
        parse_numstat(&numstat.stdout)
    } else {
        BTreeMap::new()
    };

    for (path, (status, old_path)) in statuses {
        let (relative, outside) = project_relative(&path, &context.project_subpath);
        let statistic = stats.get(&path);
        let old_relative = old_path
            .as_deref()
            .map(|old| project_relative(old, &context.project_subpath).0);
        files.insert(
            path.clone(),
            BranchDiffFile {
                path: relative,
                old_path: old_relative,
                status: DiffFileStatus::from_code(status),
                additions: statistic.map(|value| value.0).unwrap_or(0),
                deletions: statistic.map(|value| value.1).unwrap_or(0),
                binary: statistic.map(|value| value.2).unwrap_or(false),
                committed: true,
                working: false,
                outside,
            },
        );
    }
    for (path, statistic) in stats {
        files.entry(path.clone()).or_insert_with(|| {
            let (relative, outside) = project_relative(&path, &context.project_subpath);
            BranchDiffFile {
                path: relative,
                old_path: None,
                status: DiffFileStatus::Modified,
                additions: statistic.0,
                deletions: statistic.1,
                binary: statistic.2,
                committed: true,
                working: false,
                outside,
            }
        });
    }

    if include_working {
        if let Some(folder) = context.worktree_path.as_deref() {
            merge_working(&mut files, Path::new(folder), &tip, &context.project_subpath)?;
        }
    }

    for file in files.values() {
        if file.binary {
            continue;
        }
        diff.additions += file.additions;
        diff.deletions += file.deletions;
    }
    diff.files = files.into_values().collect();
    Ok(diff)
}

fn commits(root: &Path, merge_base: &str, tip: &str) -> Result<Vec<BranchCommit>, GitOpError> {
    let output = run_git(
        root,
        &[
            "log",
            "--format=%H%x00%h%x00%s%x00%an%x00%ct",
            "-n",
            "200",
            &format!("{merge_base}..{tip}"),
        ],
    )?;
    if !output.status.success() {
        return Ok(Vec::new());
    }
    let text = stdout_text(&output);
    let mut commits = Vec::new();
    for line in text.lines() {
        if line.is_empty() {
            continue;
        }
        let mut fields = line.split('\0');
        let Some(sha) = fields.next().filter(|value| !value.is_empty()) else {
            continue;
        };
        commits.push(BranchCommit {
            sha: sha.to_string(),
            short: fields.next().unwrap_or_default().to_string(),
            subject: fields.next().unwrap_or_default().to_string(),
            author: fields.next().unwrap_or_default().to_string(),
            time: fields.next().and_then(|value| value.parse::<i64>().ok()).unwrap_or(0),
        });
    }
    Ok(commits)
}

/// File non committati e non tracciati della cartella in cui il ramo e' in
/// checkout. Lo stato e' `git diff <tip>` (non `<merge-base>`): i file gia'
/// committati dal ramo sono gia' nella parte `committed`, e confrontarli con la
/// base li marcherebbe di nuovo come lavoro in sospeso.
fn merge_working(
    files: &mut BTreeMap<String, BranchDiffFile>,
    folder: &Path,
    tip: &str,
    subpath: &str,
) -> Result<(), GitOpError> {
    let status_output = run_git(folder, &["diff", "-z", "--name-status", "-M", tip])?;
    if status_output.status.success() {
        let stats_output = run_git(folder, &["diff", "-z", "--numstat", "-M", tip])?;
        let stats = if stats_output.status.success() {
            parse_numstat(&stats_output.stdout)
        } else {
            BTreeMap::new()
        };
        for (path, (code, old_path)) in parse_name_status(&status_output.stdout) {
            let statistic = stats.get(&path).copied();
            let (relative, outside) = project_relative(&path, subpath);
            let entry = files.entry(path.clone()).or_insert_with(|| BranchDiffFile {
                path: relative.clone(),
                old_path: None,
                status: DiffFileStatus::from_code(code),
                additions: 0,
                deletions: 0,
                binary: false,
                committed: false,
                working: false,
                outside,
            });
            entry.working = true;
            if !entry.committed {
                entry.status = DiffFileStatus::from_code(code);
                entry.old_path = old_path
                    .as_deref()
                    .map(|old| project_relative(old, subpath).0);
                if let Some((additions, deletions, binary)) = statistic {
                    entry.additions = additions;
                    entry.deletions = deletions;
                    entry.binary = binary;
                }
            }
        }
    }

    let untracked = run_git(folder, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    if untracked.status.success() {
        for raw in untracked.stdout.split(|byte| *byte == 0) {
            let path = String::from_utf8_lossy(raw).to_string();
            if path.is_empty() {
                continue;
            }
            let (binary, additions) = count_untracked(folder, &path);
            let (relative, outside) = project_relative(&path, subpath);
            let entry = files.entry(path.clone()).or_insert_with(|| BranchDiffFile {
                path: relative,
                old_path: None,
                status: DiffFileStatus::Untracked,
                additions: 0,
                deletions: 0,
                binary: false,
                committed: false,
                working: false,
                outside,
            });
            entry.working = true;
            if !entry.committed {
                entry.status = DiffFileStatus::Untracked;
                entry.additions = additions;
                entry.binary = binary;
            }
        }
    }

    let unmerged = run_git(folder, &["diff", "--name-only", "--diff-filter=U", "-z"])?;
    if unmerged.status.success() {
        for raw in unmerged.stdout.split(|byte| *byte == 0) {
            let path = String::from_utf8_lossy(raw).to_string();
            if path.is_empty() {
                continue;
            }
            let (relative, outside) = project_relative(&path, subpath);
            let entry = files.entry(path.clone()).or_insert_with(|| BranchDiffFile {
                path: relative,
                old_path: None,
                status: DiffFileStatus::Unmerged,
                additions: 0,
                deletions: 0,
                binary: false,
                committed: false,
                working: false,
                outside,
            });
            entry.working = true;
            if !entry.committed {
                entry.status = DiffFileStatus::Unmerged;
            }
        }
    }
    Ok(())
}

/// Oltre questa soglia non si legge il file intero: il conteggio righe serve
/// solo all'intestazione e un log da GB non deve rallentare il refresh.
const UNTRACKED_BYTE_CAP: u64 = 512 * 1024;

fn count_untracked(folder: &Path, relative: &str) -> (bool, i64) {
    let path = folder.join(relative);
    let mut file = match std::fs::File::open(&path) {
        Ok(file) => file,
        Err(_) => return (false, 0),
    };
    let mut remaining = UNTRACKED_BYTE_CAP;
    use std::io::Read;
    let mut head = [0u8; 8192];
    let read = file.read(&mut head).unwrap_or(0);
    if head[..read].contains(&0) {
        return (true, 0);
    }
    let mut lines = head[..read].iter().filter(|byte| **byte == b'\n').count() as i64;
    let mut last_byte = if read > 0 { head[read - 1] } else { b'\n' };
    let mut buffer = [0u8; 8192];
    while remaining > 0 {
        let limit = buffer.len().min(remaining as usize);
        let read = match file.read(&mut buffer[..limit]) {
            Ok(0) => break,
            Ok(read) => read,
            Err(_) => break,
        };
        remaining = remaining.saturating_sub(read as u64);
        lines += buffer[..read].iter().filter(|byte| **byte == b'\n').count() as i64;
        last_byte = buffer[read - 1];
    }
    if last_byte != b'\n' {
        lines += 1;
    }
    (false, lines)
}

/// `--name-status -z`: `STATUS\0percorso\0`, oppure `R100\0vecchio\0nuovo\0`.
fn parse_name_status(bytes: &[u8]) -> Vec<(String, (char, Option<String>))> {
    let tokens: Vec<String> = bytes
        .split(|byte| *byte == 0)
        .map(|raw| String::from_utf8_lossy(raw).to_string())
        .collect();
    let mut entries = Vec::new();
    let mut index = 0;
    while index < tokens.len() {
        let status = tokens[index].clone();
        if status.is_empty() {
            index += 1;
            continue;
        }
        let code = status.chars().next().unwrap_or('M');
        index += 1;
        if code == 'R' || code == 'C' {
            if index + 1 >= tokens.len() {
                break;
            }
            let old = tokens[index].clone();
            let new = tokens[index + 1].clone();
            index += 2;
            entries.push((new, (code, Some(old))));
        } else {
            if index >= tokens.len() {
                break;
            }
            entries.push((tokens[index].clone(), (code, None)));
            index += 1;
        }
    }
    entries
}

/// `--numstat -z`: `aggiunte\trimosse\tpercorso\0`, per una rinomina il
/// percorso e' vuoto e seguono vecchio e nuovo.
fn parse_numstat(bytes: &[u8]) -> BTreeMap<String, (i64, i64, bool)> {
    let tokens: Vec<String> = bytes
        .split(|byte| *byte == 0)
        .map(|raw| String::from_utf8_lossy(raw).to_string())
        .collect();
    let mut map = BTreeMap::new();
    let mut index = 0;
    while index < tokens.len() {
        let token = tokens[index].clone();
        if token.is_empty() {
            index += 1;
            continue;
        }
        let mut fields = token.split('\t');
        let additions = fields.next().and_then(|value| value.parse::<i64>().ok());
        let deletions = fields.next().and_then(|value| value.parse::<i64>().ok());
        let inline_path = fields.next().unwrap_or_default().to_string();
        index += 1;
        let path = if inline_path.is_empty() {
            if index + 1 >= tokens.len() {
                break;
            }
            let new = tokens[index + 1].clone();
            index += 2;
            new
        } else {
            inline_path
        };
        let binary = additions.is_none() || deletions.is_none();
        map.insert(
            path,
            (additions.unwrap_or(0), deletions.unwrap_or(0), binary),
        );
    }
    map
}
