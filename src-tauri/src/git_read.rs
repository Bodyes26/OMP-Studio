//! Letture Git senza processo figlio (D-P1, PF-G4).
//!
//! Con Sophos ogni `git.exe` costa 150–320 ms su Windows contro i 15–40 ms del
//! Mac: le letture che ricorrono (cime delle branch per `copy_sync`, identita'
//! del repository, elenco dei rami) si fanno qui, in processo. Scritture,
//! fetch, merge e rebase restano sulla CLI, e la CLI resta anche il ripiego
//! quando `gix` non apre il repository (formato sconosciuto, permessi, cartella
//! che non e' un repository).
//!
//! L'interruttore `PerfLegacy::Gix` (D-P5) riporta ogni chiamante al comando
//! esterno di prima: le funzioni di questo modulo restituiscono `None` e chi
//! chiama usa la CLI.

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use gix::bstr::{BStr, ByteSlice};
use gix::hash::ObjectId;

use crate::github::sync::CommitSummary;
use crate::projects::{GitDiffStats, NumStat};

/// Vero quando l'utente ha chiesto le letture con la CLI (`perfLegacy.gix`).
fn legacy() -> bool {
    crate::perf_flags::legacy(crate::perf_flags::Legacy::Gix)
}

/// Apre il repository come farebbe `git` lanciato in `path`: risale alle
/// cartelle genitore, risolve il `.git` file dei worktree e i bare repo.
fn open(path: &Path) -> Option<gix::Repository> {
    if legacy() {
        return None;
    }
    gix::discover(path).ok()
}

/// Cime dei soli branch locali, come `for-each-ref --format=%(objectname)
/// %(refname) refs/heads`: stesso insieme, stesso ordine di refname (le cime
/// sono la chiave della riconciliazione in `copy_sync`, C3).
pub(crate) fn local_heads(path: &Path) -> Option<Vec<(String, String)>> {
    let repo = open(path)?;
    let mut heads = Vec::new();
    for reference in repo.references().ok()?.local_branches().ok()? {
        let reference = reference.ok()?;
        let target = reference.target();
        let Some(id) = target.try_id() else { continue };
        let name = reference.name().shorten().to_string();
        heads.push((name, id.to_string()));
    }
    heads.sort_by(|a, b| a.0.cmp(&b.0));
    Some(heads)
}

/// `rev-parse --abbrev-ref HEAD`: il nome breve del branch, `HEAD` quando e'
/// staccato. `None` se il repository non si apre.
pub(crate) fn head_branch(path: &Path) -> Option<String> {
    let repo = open(path)?;
    let head = repo.head().ok()?;
    if let Some(name) = head.referent_name() {
        return Some(name.shorten().to_string());
    }
    Some("HEAD".to_string())
}

/// Radice dell'albero di lavoro, come `rev-parse --show-toplevel`: `None` se
/// gix non risponde o il repository e' nudo. Il percorso si risolve come git
/// (link e maiuscole reali), cosi' il valore coincide con quello della CLI.
pub(crate) fn work_tree_root(path: &Path) -> Option<PathBuf> {
    let repo = open(path)?;
    let workdir = repo.workdir()?.to_path_buf();
    Some(git_style_path(workdir.canonicalize().unwrap_or(workdir)))
}

/// Percorso con la forma dei comandi git: slash anche su Windows, senza il
/// prefisso UNC che `canonicalize` aggiunge.
#[cfg(windows)]
fn git_style_path(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    let stripped = text
        .strip_prefix(r"\\?\UNC\")
        .map(|rest| format!(r"\\{rest}"))
        .or_else(|| text.strip_prefix(r"\\?\").map(str::to_string))
        .unwrap_or_else(|| text.into_owned());
    PathBuf::from(stripped.replace('\\', "/"))
}

#[cfg(not(windows))]
fn git_style_path(path: PathBuf) -> PathBuf {
    path
}

/// `symbolic-ref --quiet --short HEAD` letto in processo: `Some(None)` per HEAD
/// staccato, `None` se gix non risponde e decide la CLI.
pub(crate) fn current_branch(path: &Path) -> Option<Option<String>> {
    let repo = open(path)?;
    let branch = repo
        .head()
        .ok()
        .and_then(|head| head.referent_name().map(|name| name.shorten().to_string()));
    Some(branch)
}

/// Vero se HEAD risolve a un commit, come `rev-parse --verify HEAD^{commit}`:
/// `None` se gix non risponde.
pub(crate) fn has_head(path: &Path) -> Option<bool> {
    let repo = open(path)?;
    let present = repo.head_commit().is_ok();
    Some(present)
}

/// Bersaglio di un rif simbolico, come `symbolic-ref --quiet <ref>`:
/// `Some(Some(nome))` se e' simbolico, `Some(None)` se manca o e' diretto,
/// `None` se gix non risponde.
pub(crate) fn symbolic_ref(path: &Path, reference: &str) -> Option<Option<String>> {
    let repo = open(path)?;
    let reference = match repo.try_find_reference(reference) {
        Ok(Some(reference)) => reference,
        Ok(None) => return Some(None),
        Err(_) => return None,
    };
    Some(reference.target().try_name().map(|name| name.to_string()))
}

/// `config user.email` letto dalla configurazione, senza processo:
/// `Some(None)` quando la chiave manca, `None` se gix non risponde.
pub(crate) fn user_email(path: &Path) -> Option<Option<String>> {
    let repo = open(path)?;
    let value = repo
        .config_snapshot()
        .string("user.email")
        .map(|text| text.to_string().trim().to_string())
        .filter(|text| !text.is_empty());
    Some(value)
}

/// `rev-parse --is-shallow-repository`. La cartella comune di gix puo' essere
/// relativa a `current_dir`, quindi il file `shallow` si risolve qui invece di
/// affidarsi a `Repository::is_shallow`, che lo cerca rispetto alla directory
/// del processo.
pub(crate) fn is_shallow(path: &Path) -> Option<bool> {
    let repo = open(path)?;
    let common = repo.common_dir();
    let dir = if common.is_absolute() {
        common.to_path_buf()
    } else {
        repo.current_dir().join(common)
    };
    let metadata = std::fs::metadata(dir.join("shallow")).ok();
    Some(metadata.is_some_and(|meta| meta.is_file() && meta.len() > 0))
}

/// `rev-parse --is-inside-work-tree`: `Some(false)` per un bare repo.
pub(crate) fn is_inside_work_tree(path: &Path) -> Option<bool> {
    Some(open(path)?.workdir().is_some())
}

/// `remote get-url <name>` letto dalla configurazione (nessun processo).
/// `Some(None)`: gix ha letto la configurazione e il remote non c'e';
/// `None`: gix non risponde, decide la CLI.
pub(crate) fn remote_url(path: &Path, name: &str) -> Option<Option<String>> {
    let repo = open(path)?;
    // `find_remote` applica `url.*.insteadOf`, come `git remote get-url`.
    let Some(remote) = repo.try_find_remote(name) else {
        return Some(None);
    };
    let remote = remote.ok()?;
    Some(
        remote
            .url(gix::remote::Direction::Fetch)
            .map(|url| url.to_bstring().to_string()),
    )
}

/// Cime di tutti i rif che viaggiano con le copie (`refs/heads`,
/// `refs/remotes`, `refs/studio`, `refs/tags`), deduplicate come
/// `for-each-ref --format=%(objectname)`: sono i «have» della negoziazione del
/// pacchetto. L'ordine non conta (lo dice `local_tips`), il tetto evita di
/// costruire liste enormi su repository con migliaia di tag.
pub(crate) fn local_tips(path: &Path, limit: usize) -> Option<Vec<String>> {
    let repo = open(path)?;
    let mut seen = std::collections::HashSet::new();
    let mut tips = Vec::new();
    for reference in repo.references().ok()?.all().ok()? {
        let reference = reference.ok()?;
        let Ok(name) = std::str::from_utf8(reference.name().as_bstr()) else {
            continue;
        };
        if !(name.starts_with("refs/heads/")
            || name.starts_with("refs/remotes/")
            || name.starts_with("refs/studio/")
            || name.starts_with("refs/tags/"))
        {
            continue;
        }
        let target = reference.target();
        let Some(id) = target.try_id() else { continue };
        if seen.insert(id.to_string()) {
            tips.push(id.to_string());
            if tips.len() >= limit {
                break;
            }
        }
    }
    Some(tips)
}

/// `rev-parse --path-format=absolute --git-common-dir`: la cartella Git
/// condivisa da tutte le corsie (RV-G8), assoluta come con git.
pub(crate) fn common_dir(path: &Path) -> Option<PathBuf> {
    let repo = open(path)?;
    let dir = repo.common_dir();
    Some(if dir.is_absolute() {
        dir.to_path_buf()
    } else {
        repo.current_dir().join(dir)
    })
}

/// Cartella Git risolta (`rev-parse --git-dir`): per un worktree e' la sua
/// cartella privata sotto `<comune>/worktrees/<nome>`.
pub(crate) fn open_git_dir(path: &Path) -> Option<PathBuf> {
    let repo = open(path)?;
    Some(repo.git_dir().to_path_buf())
}

/// Radice del primo commit raggiungibile da HEAD, come il primo hash di
/// `rev-list --max-parents=0 HEAD`.
///
/// Con piu' radici (storie unite senza antenato comune) l'ordine di
/// `rev-list` non e' ricostruibile: si restituisce `None` e chi chiama usa la
/// CLI, cosi' l'identita' non cambia su quei repository.
pub(crate) fn root_commit(path: &Path) -> Option<String> {
    let repo = open(path)?;
    let head = repo.head_id().ok()?;
    let mut roots = Vec::new();
    for info in head.ancestors().all().ok()? {
        let info = info.ok()?;
        if info.parent_ids.is_empty() {
            roots.push(info.id.to_string());
            if roots.len() > 1 {
                return None;
            }
        }
    }
    roots.pop()
}

// ---------- Letture dello stato, dei file ignorati e del diff (PERF-028) ----------
//
// Su Windows con l'antivirus ogni `git.exe` costa ~365 ms: `read_snapshot`
// lanciava quattro-cinque processi per lettura. Qui la stessa passeggiata di
// stato di `gix` riempie branch, upstream, ahead/behind, mappa v1, file
// ignorati, diff verso HEAD e differenze; ogni campo e' verificato contro la
// CLI nei test di `git_state` e ogni sotto-lettura che non sapremmo replicare
// identica restituisce `None`, cosi' il chiamante usa il SOLO comando CLI di
// quel campo (PERF-001: nessun valore approssimato).

/// Esito in processo di una lettura completa dello stato.
pub(crate) struct SnapshotFacts {
    pub branch: String,
    pub upstream: Option<String>,
    pub upstream_gone: bool,
    pub ahead: u32,
    pub behind: u32,
    pub head_commit: Option<String>,
    pub has_uncommitted: bool,
    pub changed_files: u32,
    pub statuses: HashMap<String, String>,
    /// File ignorati, gia' nella forma di `parse_ignored` (senza slash finali).
    pub ignored: Vec<String>,
    /// Non tracciati come li elenca `status -u`: percorsi relativi alla radice,
    /// con `/` finale per i repository annidati.
    pub untracked_repo: Vec<String>,
    /// Non tracciati come li elenca `ls-files --others` da `path`: relativi a
    /// `path` e limitati alla sua cartella.
    pub untracked_cwd: Vec<String>,
    /// `None` se il diff verso HEAD va chiesto alla CLI (tipo cambiato, nomi
    /// non ASCII da virgolettare, ...); gli altri campi restano validi.
    pub diff: Option<DiffFacts>,
    /// `None` quando il conteggio dice che servono commit ma non sappiamo
    /// elencarli identici: il chiamante lancia la propria `git log`.
    pub incoming: Option<Vec<CommitSummary>>,
    pub outgoing: Option<Vec<CommitSummary>>,
}

pub(crate) struct DiffFacts {
    pub numstat: HashMap<String, NumStat>,
    /// Solo le differenze dei file tracciati: gli untracked li somma il
    /// chiamante con `add_untracked_diff_stats`, come per la CLI.
    pub stats: GitDiffStats,
    pub untracked_cwd: Vec<String>,
}

/// `git status --porcelain -u -z` in processo, per `project_git_status`.
pub(crate) fn status_v1_map(path: &Path) -> Option<HashMap<String, String>> {
    let _span = crate::perf_trace::span("git", "gix status");
    let ready = Ready::open(path)?;
    let state: &gix::index::State = &ready.index;
    if unsupported(&ready.repo, state) {
        return None;
    }
    let collector = collect_walk(&ready.repo, state)?;
    let conflicts = conflict_paths(&collector);
    let tree_changes = collect_tree_changes(&ready.repo, state, &conflicts)?;
    Some(build_statuses(&collector, &tree_changes))
}

/// `git ls-files -z --others --ignored --exclude-standard --directory` in
/// processo, relativo a `path` e limitato alla sua cartella come la CLI.
pub(crate) fn ignored_list(path: &Path) -> Option<Vec<String>> {
    let _span = crate::perf_trace::span("git", "gix ignored");
    let ready = Ready::open(path)?;
    let state: &gix::index::State = &ready.index;
    if unsupported(&ready.repo, state) {
        return None;
    }
    let prefix = prefix_of(path, &ready.workdir)?;
    let collector = collect_walk(&ready.repo, state)?;
    ignored_cwd(&collector, prefix.as_deref())
}

/// `git diff HEAD --numstat -M` piu' l'elenco untracked di `ls-files` per
/// `git_diff_stats`.
pub(crate) fn diff_facts(path: &Path) -> Option<DiffFacts> {
    let _span = crate::perf_trace::span("git", "gix diff");
    let ready = Ready::open(path)?;
    let state: &gix::index::State = &ready.index;
    if unsupported(&ready.repo, state) {
        return None;
    }
    let prefix = prefix_of(path, &ready.workdir)?;
    let collector = collect_walk(&ready.repo, state)?;
    let (numstat, stats) = build_diff(&ready.repo, &ready.workdir, state, &collector)?;
    let untracked_repo = untracked_entries(&collector);
    let untracked_cwd = filter_cwd(&untracked_repo, prefix.as_deref());
    Some(DiffFacts { numstat, stats, untracked_cwd })
}

/// Tutto lo snapshot in una sola passeggiata di stato e un solo repository
/// aperto, per `git_state::read_snapshot`.
pub(crate) fn snapshot_facts(path: &Path) -> Option<SnapshotFacts> {
    let _span = crate::perf_trace::span("git", "gix status");
    let ready = Ready::open(path)?;
    let state: &gix::index::State = &ready.index;
    if unsupported(&ready.repo, state) {
        return None;
    }
    let prefix = prefix_of(path, &ready.workdir)?;
    let collector = collect_walk(&ready.repo, state)?;
    let conflicts = conflict_paths(&collector);
    let tree_changes = collect_tree_changes(&ready.repo, state, &conflicts)?;
    let statuses = build_statuses(&collector, &tree_changes);

    let (branch, upstream, upstream_gone, ahead, behind, head_commit) = branch_facts(&ready.repo)?;

    let untracked_repo = untracked_entries(&collector);
    let untracked_cwd = filter_cwd(&untracked_repo, prefix.as_deref());
    let ignored = ignored_cwd(&collector, prefix.as_deref())?;

    // `status --porcelain=v2` rispetta `status.showUntrackedFiles`, mentre
    // `status -u` (la mappa v1) lo scavalca sempre: qui si replica il
    // conteggio v2, dove una cartella non tracciata vale una voce sola.
    let cfg = ready.repo.config_snapshot();
    let mode = cfg
        .string("status.showUntrackedFiles")
        .map(|value| value.to_string().trim().to_ascii_lowercase())
        .unwrap_or_else(|| "normal".to_owned());
    let mode = match mode.as_str() {
        "no" => "no",
        "all" => "all",
        "normal" | "" => "normal",
        _ => return None,
    };
    let mut tracked_changed: HashSet<String> = HashSet::new();
    for change in &tree_changes {
        match change {
            TreeChange::Add(path) | TreeChange::Del(path) | TreeChange::Mod(path) => {
                tracked_changed.insert(path.clone());
            }
            TreeChange::Rewrite { dst, .. } => {
                tracked_changed.insert(dst.clone());
            }
        }
    }
    for (path, _) in &collector.mods {
        tracked_changed.insert(path.clone());
    }
    let untracked_count = v2_untracked(&collector, mode, state)?;
    let changed_files = (tracked_changed.len() as u32).saturating_add(untracked_count);

    let diff = build_diff(&ready.repo, &ready.workdir, state, &collector).map(|(numstat, stats)| DiffFacts {
        numstat,
        stats,
        untracked_cwd: untracked_cwd.clone(),
    });

    let mut incoming = Some(Vec::new());
    let mut outgoing = Some(Vec::new());
    if upstream.is_some() && !upstream_gone && (behind > 0 || ahead > 0) {
        let head_id = ready.repo.head_id().ok().map(|id| id.detach());
        let up_id = upstream_id(&ready.repo);
        match (head_id, up_id) {
            (Some(head_id), Some(up_id)) => {
                if behind > 0 {
                    incoming = commit_summaries(&ready.repo, up_id, head_id, 10);
                }
                if ahead > 0 {
                    outgoing = commit_summaries(&ready.repo, head_id, up_id, 10);
                }
            }
            _ => {
                incoming = None;
                outgoing = None;
            }
        }
    }

    Some(SnapshotFacts {
        branch,
        upstream,
        upstream_gone,
        ahead,
        behind,
        head_commit,
        has_uncommitted: changed_files > 0,
        changed_files,
        statuses,
        ignored,
        untracked_repo,
        untracked_cwd,
        diff,
        incoming,
        outgoing,
    })
}

/// Repository aperto con indice e radice gia' risolti: una sola apertura per
/// lettura.
struct Ready {
    repo: gix::Repository,
    workdir: PathBuf,
    index: gix::worktree::Index,
}

impl Ready {
    fn open(path: &Path) -> Option<Self> {
        let repo = open(path)?;
        let workdir = repo.workdir()?.to_path_buf();
        let index = repo.index_or_empty().ok()?;
        Some(Self { repo, workdir, index })
    }
}

/// Casi in cui la passeggiata di gix non coincide con la CLI e li lasciamo a
/// lei per intero (PERF-001):
/// - sottomoduli: `.gitmodules`, voci gitlink o configurazione `submodule.*`;
/// - indice sparse o split (`sharedindex.*`, `core.splitIndex`) e fsmonitor
///   (`core.fsmonitor` o estensione FSMN);
/// - driver di filtro esterni (`filter.*.clean/smudge/process`, per esempio
///   LFS) SOLO quando un file di attributi assegna davvero `filter=`;
/// - `core.symlinks=false` con voci 120000 nell'indice: sul disco possono
///   essere file di testo, caso che lasciamo a git;
/// - voci `assume-unchanged` o `skip-worktree`, che la CLI nasconde.
///
/// `core.autocrlf` (anche `input`), `core.filemode`, `core.ignorecase`,
/// `core.fscache` e `core.longpaths` sono gestiti in processo: gix applica le
/// stesse conversioni di fine riga (verificato contro la CLI nei test).
fn unsupported(repo: &gix::Repository, index: &gix::index::State) -> bool {
    let cfg = repo.config_snapshot();
    if let Some(value) = cfg.string("core.fsmonitor") {
        if !is_false_value(&value.to_string()) {
            return true;
        }
    }
    if cfg.boolean("core.sparseCheckout") == Some(true) || cfg.boolean("core.splitIndex") == Some(true) {
        return true;
    }
    let external_filter = cfg.plumbing().sections_by_name("filter").is_some_and(|sections| {
        sections.into_iter().any(|section| {
            section.value("clean").is_some()
                || section.value("smudge").is_some()
                || section.value("process").is_some()
        })
    });
    // Git LFS configura `filter.lfs.*` a livello globale: si ripiega sulla
    // CLI solo se un file di attributi assegna davvero un filtro a questo
    // repository; la sola presenza di `.gitattributes` senza `filter=` non
    // deve spegnere gix.
    if external_filter && attributes_assign_filter(repo, index, &cfg) {
        return true;
    }
    let symlinks_disabled = cfg.boolean("core.symlinks") == Some(false);
    if let Some(sections) = cfg.plumbing().sections_by_name("submodule") {
        if sections.into_iter().next().is_some() {
            return true;
        }
    }
    if index.is_sparse() || index.link().is_some() || index.fs_monitor().is_some() {
        return true;
    }
    // Lo split index puo' esistere senza `core.splitIndex` in configurazione:
    // git lascia `sharedindex.*` accanto all'indice (o nella cartella comune).
    let index_dir = repo.index_path();
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(parent) = index_dir.parent() {
        dirs.push(parent.to_path_buf());
    }
    let common = repo.common_dir();
    if !dirs.iter().any(|dir| dir.as_path() == common) {
        dirs.push(common.to_path_buf());
    }
    for dir in dirs {
        if let Ok(entries) = std::fs::read_dir(dir) {
            if entries
                .flatten()
                .any(|entry| entry.file_name().to_string_lossy().starts_with("sharedindex."))
            {
                return true;
            }
        }
    }
    for entry in index.entries() {
        if entry.mode == gix::index::entry::Mode::COMMIT {
            return true;
        }
        if symlinks_disabled && entry.mode == gix::index::entry::Mode::SYMLINK {
            return true;
        }
        if entry.flags.contains(gix::index::entry::Flags::ASSUME_VALID)
            || entry.flags.contains(gix::index::entry::Flags::SKIP_WORKTREE)
        {
            return true;
        }
    }
    repo.workdir().is_some_and(|dir| dir.join(".gitmodules").exists())
}

/// Vero se il contenuto di un file di attributi assegna davvero un filtro
/// (`filter=valore` o `filter`). Una riga con solo `text`/`eol`/`-text` o un
/// commento non conta.
fn file_assigns_filter(path: &Path) -> bool {
    let Ok(bytes) = std::fs::read(path) else {
        return false;
    };
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return false;
    };
    text.lines().any(|line| {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            return false;
        }
        let mut parts = line.split_whitespace();
        let _pattern = parts.next();
        parts.any(|token| {
            let token = token.trim_start_matches('-');
            match token.strip_prefix("filter=") {
                Some(value) => !value.is_empty(),
                None => token == "filter",
            }
        })
    })
}

/// Vero se uno dei file di attributi che possono valere per questo repository
/// assegna un filtro: `.gitattributes` in radice, `info/attributes`,
/// `core.attributesFile` o `.gitattributes` tracciati (anche annidati).
fn attributes_assign_filter(
    repo: &gix::Repository,
    index: &gix::index::State,
    cfg: &gix::config::Snapshot<'_>,
) -> bool {
    let mut paths: Vec<PathBuf> = Vec::new();
    if let Some(dir) = repo.workdir() {
        paths.push(dir.join(".gitattributes"));
    }
    paths.push(repo.git_dir().join("info/attributes"));
    paths.push(repo.common_dir().join("info/attributes"));
    if let Some(path) = cfg.trusted_path("core.attributesFile").ok().flatten() {
        let path = if path.is_absolute() {
            path
        } else {
            repo.workdir().map(|dir| dir.join(&path)).unwrap_or(path)
        };
        paths.push(path);
    }
    if let Some(dir) = repo.workdir() {
        for entry in index.entries() {
            let path: &BStr = entry.path(index);
            let bytes = path.as_bytes();
            if bytes == b".gitattributes" || bytes.ends_with(b"/.gitattributes") {
                if let Ok(relative) = gix::path::from_bstr(path) {
                    paths.push(dir.join(relative));
                }
            }
        }
    }
    paths.into_iter().any(|path| path.is_file() && file_assigns_filter(&path))
}

fn is_false_value(value: &str) -> bool {
    matches!(value.trim().to_ascii_lowercase().as_str(), "" | "false" | "no" | "off" | "0")
}

/// Prefisso di `path` dentro l'albero di lavoro, con gli slash di git.
/// `Some(None)` per la radice; `None` se `path` non e' dentro il worktree.
fn prefix_of(path: &Path, workdir: &Path) -> Option<Option<String>> {
    let cwd = path.canonicalize().ok()?;
    let wd = workdir.canonicalize().unwrap_or_else(|_| workdir.to_path_buf());
    let rel = cwd.strip_prefix(&wd).ok()?;
    let text = rel.to_string_lossy().replace('\\', "/");
    Some(if text.is_empty() { None } else { Some(text) })
}

/// Tiene solo i percorsi dentro `prefix` e toglie il prefisso, come fanno
/// `ls-files` e `ls-files --ignored` lanciati in una sottocartella.
fn filter_cwd(list: &[String], prefix: Option<&str>) -> Vec<String> {
    match prefix {
        None => list.to_vec(),
        Some(prefix) => {
            let with_slash = format!("{prefix}/");
            list.iter()
                .filter_map(|path| path.strip_prefix(&with_slash).map(str::to_owned))
                .collect()
        }
    }
}

/// Stato di un file tra indice e albero di lavoro, con l'impronta del blob
/// calcolata da `HashEq` quando il contenuto e' cambiato.
#[derive(Debug)]
enum Iw {
    Modified { content: Option<Option<ObjectId>>, exec: bool },
    Removed,
    Type,
    Intent,
    Conflict,
}

#[derive(Debug)]
struct DirEnt {
    path: String,
    kind: Option<gix::dir::entry::Kind>,
    status: gix::dir::entry::Status,
}

#[derive(Debug)]
enum TreeChange {
    Add(String),
    Del(String),
    Mod(String),
    Rewrite { dst: String, copy: bool },
}

#[derive(Clone)]
struct NoSubmodule;

impl gix::status::plumbing::index_as_worktree::traits::SubmoduleStatus for NoSubmodule {
    type Output = ();

    fn status(&mut self, _entry: &gix::index::Entry, _rela_path: &BStr) -> gix::Result<Option<()>> {
        Ok(None)
    }
}

/// Raccoglie in una sola visita sia le modifiche indice/albero sia la
/// passeggiata dei file non tracciati e ignorati.
#[derive(Default)]
struct Collector {
    mods: Vec<(String, Iw)>,
    dirs: Vec<DirEnt>,
    invalid: bool,
}

impl<'index> gix::status::plumbing::index_as_worktree_with_renames::VisitEntry<'index> for Collector {
    type ContentChange = Option<ObjectId>;
    type SubmoduleStatus = ();

    fn visit_entry(
        &mut self,
        entry: gix::status::plumbing::index_as_worktree_with_renames::Entry<
            'index,
            Self::ContentChange,
            Self::SubmoduleStatus,
        >,
    ) {
        use gix::status::plumbing::index_as_worktree::{Change, EntryStatus};
        use gix::status::plumbing::index_as_worktree_with_renames::Entry as StatusEntry;
        match entry {
            StatusEntry::Modification { rela_path, status, .. } => {
                let Ok(path) = std::str::from_utf8(rela_path) else {
                    self.invalid = true;
                    return;
                };
                let iw = match status {
                    EntryStatus::Conflict { .. } => Iw::Conflict,
                    EntryStatus::IntentToAdd => Iw::Intent,
                    EntryStatus::NeedsUpdate(_) => return,
                    EntryStatus::Change(Change::Removed) => Iw::Removed,
                    EntryStatus::Change(Change::Type { .. }) => Iw::Type,
                    EntryStatus::Change(Change::Modification { content_change, executable_bit_changed, .. }) => {
                        Iw::Modified { content: content_change, exec: executable_bit_changed }
                    }
                    EntryStatus::Change(Change::SubmoduleModification(_)) => {
                        self.invalid = true;
                        return;
                    }
                };
                self.mods.push((path.to_owned(), iw));
            }
            StatusEntry::DirectoryContents { entry, .. } => {
                let Ok(path) = std::str::from_utf8(&entry.rela_path) else {
                    self.invalid = true;
                    return;
                };
                self.dirs.push(DirEnt { path: path.to_owned(), kind: entry.disk_kind, status: entry.status });
            }
            // Nessuna rinomina indice/albero: e' un caso che non vogliamo
            // interpretare qui, meglio la CLI.
            StatusEntry::Rewrite { .. } => self.invalid = true,
        }
    }
}

/// Una passeggiata unica per modifiche tracciate e file non tracciati (uscite
/// file per file, come `status -u`) e ignorati (cartelle collassate, come
/// `ls-files --directory`).
fn collect_walk(repo: &gix::Repository, index: &gix::index::State) -> Option<Collector> {
    let mut dirwalk = repo.dirwalk_options().ok()?;
    dirwalk.set_emit_untracked(gix::dir::walk::EmissionMode::Matching);
    dirwalk.set_emit_ignored(Some(gix::dir::walk::EmissionMode::CollapseDirectory));
    let options = gix::status::index_worktree::Options {
        sorting: None,
        dirwalk_options: Some(dirwalk),
        rewrites: None,
        thread_limit: None,
    };
    let mut collector = Collector::default();
    repo.index_worktree_status(
        index,
        std::iter::empty::<&BStr>(),
        &mut collector,
        gix::status::plumbing::index_as_worktree::traits::HashEq,
        NoSubmodule,
        &mut gix::progress::Discard,
        &AtomicBool::new(false),
        options,
    )
    .ok()?;
    if collector.invalid {
        return None;
    }
    Some(collector)
}

fn conflict_paths(collector: &Collector) -> HashSet<String> {
    collector
        .mods
        .iter()
        .filter_map(|(path, iw)| matches!(iw, Iw::Conflict).then_some(path.clone()))
        .collect()
}

/// Differenze HEAD/albero di lavoro filtrate via i percorsi in conflitto:
/// `tree_index_status` si aspetta solo voci allo stage 0.
fn collect_tree_changes(
    repo: &gix::Repository,
    index: &gix::index::State,
    conflicts: &HashSet<String>,
) -> Option<Vec<TreeChange>> {
    let mut out = Vec::new();
    let mut invalid = false;
    let head = repo.head_id().ok();
    if head.is_none() {
        // Repository senza commit: ogni voce dello stage 0 e' un'aggiunta.
        let mut seen = HashSet::new();
        for entry in index.entries() {
            if entry.stage() != gix::index::entry::Stage::Unconflicted {
                continue;
            }
            let path = entry.path(index);
            let Ok(path) = std::str::from_utf8(path) else {
                invalid = true;
                break;
            };
            if conflicts.contains(path) {
                continue;
            }
            if seen.insert(path.to_owned()) {
                out.push(TreeChange::Add(path.to_owned()));
            }
        }
        return (!invalid).then_some(out);
    }
    let filtered;
    let state: &gix::index::State = if conflicts.is_empty()
        && index
            .entries()
            .iter()
            .all(|entry| entry.stage() == gix::index::entry::Stage::Unconflicted)
    {
        index
    } else {
        let mut clean = gix::index::State::new(repo.object_hash());
        for entry in index.entries() {
            if entry.stage() != gix::index::entry::Stage::Unconflicted {
                continue;
            }
            let path = entry.path(index);
            let Ok(path) = std::str::from_utf8(path) else {
                invalid = true;
                continue;
            };
            if conflicts.contains(path) {
                continue;
            }
            clean.dangerously_push_entry(entry.stat, entry.id, entry.flags, entry.mode, BStr::new(path.as_bytes()));
        }
        clean.sort_entries();
        filtered = clean;
        &filtered
    };
    if invalid {
        return None;
    }
    let tree_id = repo.head_commit().ok()?.tree_id().ok()?.detach();
    repo.tree_index_status(
        &tree_id,
        state,
        None,
        gix::status::tree_index::TrackRenames::AsConfigured,
        |change, _, _| {
            match change {
                gix::diff::index::ChangeRef::Addition { location, .. } => match std::str::from_utf8(&location) {
                    Ok(path) => out.push(TreeChange::Add(path.to_owned())),
                    Err(_) => invalid = true,
                },
                gix::diff::index::ChangeRef::Deletion { location, .. } => match std::str::from_utf8(&location) {
                    Ok(path) => out.push(TreeChange::Del(path.to_owned())),
                    Err(_) => invalid = true,
                },
                gix::diff::index::ChangeRef::Modification { location, .. } => match std::str::from_utf8(&location) {
                    Ok(path) => out.push(TreeChange::Mod(path.to_owned())),
                    Err(_) => invalid = true,
                },
                gix::diff::index::ChangeRef::Rewrite { source_location, location, copy, .. } => {
                    match (std::str::from_utf8(&source_location), std::str::from_utf8(&location)) {
                        (Ok(_), Ok(dst)) => out.push(TreeChange::Rewrite { dst: dst.to_owned(), copy }),
                        _ => invalid = true,
                    }
                }
            }
            Ok(std::ops::ControlFlow::Continue(()))
        },
    )
    .ok()?;
    (!invalid).then_some(out)
}

/// Stessa precedenza di `projects::parse_status_v1_map` sui codici XY.
fn status_code(x: char, y: char) -> &'static str {
    match (x, y) {
        ('?', '?') => "U",
        ('U', _) | (_, 'U') => "C",
        ('A', 'A') | ('D', 'D') => "C",
        ('A', _) | (_, 'A') => "A",
        ('R', _) | (_, 'R') => "R",
        ('C', _) | (_, 'C') => "C",
        ('D', _) | (_, 'D') => "D",
        ('M', _) | (_, 'M') => "M",
        _ => "M",
    }
}

fn build_statuses(collector: &Collector, tree_changes: &[TreeChange]) -> HashMap<String, String> {
    let conflicts: HashSet<&str> = collector
        .mods
        .iter()
        .filter_map(|(path, iw)| matches!(iw, Iw::Conflict).then_some(path.as_str()))
        .collect();
    let mut xy: HashMap<String, (char, char)> = HashMap::new();
    for change in tree_changes {
        match change {
            TreeChange::Add(path) => xy.entry(path.clone()).or_insert((' ', ' ')).0 = 'A',
            TreeChange::Del(path) => xy.entry(path.clone()).or_insert((' ', ' ')).0 = 'D',
            TreeChange::Mod(path) => xy.entry(path.clone()).or_insert((' ', ' ')).0 = 'M',
            // Il percorso di partenza di una rinomina non compare come voce
            // a se' nel porcelain v1 (e' il secondo segmento a NUL).
            TreeChange::Rewrite { dst, copy } => {
                xy.entry(dst.clone()).or_insert((' ', ' ')).0 = if *copy { 'C' } else { 'R' };
            }
        }
    }
    for (path, iw) in &collector.mods {
        if conflicts.contains(path.as_str()) {
            let slot = xy.entry(path.clone()).or_insert((' ', ' '));
            slot.0 = 'U';
            slot.1 = 'U';
            continue;
        }
        let slot = xy.entry(path.clone()).or_insert((' ', ' '));
        match iw {
            Iw::Modified { .. } => slot.1 = 'M',
            Iw::Removed => slot.1 = 'D',
            Iw::Type => slot.1 = 'T',
            Iw::Intent => slot.1 = 'A',
            Iw::Conflict => {
                slot.0 = 'U';
                slot.1 = 'U';
            }
        }
    }
    let mut statuses: HashMap<String, String> = xy
        .into_iter()
        .map(|(path, (x, y))| (path.replace('\\', "/"), status_code(x, y).to_owned()))
        .collect();
    // Nel flusso della CLI le voci non tracciate seguono quelle dei file
    // tracciati: a parita' di percorso vincono loro (un file cancellato
    // dall'indice e ricomparso non tracciato risulta "U"). Come
    // `parse_status_v1_map`, i separatori diventano slash anche nei nomi.
    for dir in &collector.dirs {
        if matches!(dir.status, gix::dir::entry::Status::Untracked) {
            statuses.insert(untracked_name(dir).replace('\\', "/"), "U".to_owned());
        }
    }
    statuses
}

fn untracked_name(entry: &DirEnt) -> String {
    let is_dir = matches!(
        entry.kind,
        Some(gix::dir::entry::Kind::Directory) | Some(gix::dir::entry::Kind::Repository)
    );
    if is_dir {
        format!("{}/", entry.path)
    } else {
        entry.path.clone()
    }
}

fn untracked_entries(collector: &Collector) -> Vec<String> {
    let mut paths: Vec<String> = collector
        .dirs
        .iter()
        .filter(|entry| matches!(entry.status, gix::dir::entry::Status::Untracked))
        .map(untracked_name)
        .collect();
    paths.sort();
    paths
}

/// Ignorati relativi alla cartella richiesta. `None` se la cartella sta dentro
/// una tutta ignorata: gix la riassume piu' in alto, e li' risponde la CLI.
fn ignored_cwd(collector: &Collector, prefix: Option<&str>) -> Option<Vec<String>> {
    let paths = ignored_entries(collector);
    if let Some(prefix) = prefix {
        if paths.iter().any(|path| prefix.strip_prefix(path.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))) {
            return None;
        }
    }
    Some(filter_cwd(&paths, prefix))
}

fn ignored_entries(collector: &Collector) -> Vec<String> {
    let paths: Vec<String> = collector
        .dirs
        .iter()
        .filter(|entry| matches!(entry.status, gix::dir::entry::Status::Ignored(_)))
        .map(|entry| entry.path.replace('\\', "/").trim_end_matches('/').to_owned())
        .filter(|path| !path.is_empty())
        .collect();
    crate::projects::minimal_ignored(paths)
}

/// Conteggio delle voci `?` di `status --porcelain=v2`: in modalita' normale
/// git raggruppa una cartella senza file tracciati in una voce sola.
fn v2_untracked(collector: &Collector, mode: &str, index: &gix::index::State) -> Option<u32> {
    if mode == "no" {
        return Some(0);
    }
    let entries = untracked_entries(collector);
    if mode == "all" {
        return Some(entries.len() as u32);
    }
    let mut index_paths: Vec<&str> = Vec::with_capacity(index.entries().len());
    for entry in index.entries() {
        // Un percorso non UTF-8 puo' cambiare il raggruppamento: decide la CLI.
        index_paths.push(std::str::from_utf8(entry.path(index)).ok()?);
    }
    let mut grouped: HashSet<String> = HashSet::new();
    for entry in entries {
        if entry.ends_with('/') {
            grouped.insert(entry);
            continue;
        }
        let parts: Vec<&str> = entry.split('/').collect();
        let mut collapsed = None;
        for count in 1..parts.len() {
            let candidate = format!("{}/", parts[..count].join("/"));
            let position = index_paths.partition_point(|path| *path < candidate.as_str());
            let has_tracked = index_paths.get(position).is_some_and(|path| path.starts_with(&candidate));
            if !has_tracked {
                collapsed = Some(candidate);
                break;
            }
        }
        grouped.insert(collapsed.unwrap_or(entry));
    }
    Some(grouped.len() as u32)
}

/// Differenze tra HEAD e albero di lavoro per i file tracciati: costruisce
/// l'indice virtuale con il contenuto dell'albero di lavoro (impronte da
/// `HashEq`, piu' il filtro git per conflitti e intent-to-add) e lo confronta
/// con l'indice di HEAD con la stessa rilevazione delle rinomine di `-M`.
fn build_diff(
    repo: &gix::Repository,
    workdir: &Path,
    index: &gix::index::State,
    collector: &Collector,
) -> Option<(HashMap<String, NumStat>, GitDiffStats)> {
    // HEAD non risolve: `git diff HEAD` fallisce e il diff tracciato e' vuoto
    // (gli untracked li somma comunque il chiamante).
    if repo.head_id().is_err() {
        return Some((HashMap::new(), GitDiffStats { is_repo: true, ..GitDiffStats::default() }));
    }
    let mut mods: HashMap<&str, &Iw> = HashMap::new();
    for (path, iw) in &collector.mods {
        mods.insert(path.as_str(), iw);
    }
    let mut seen: HashMap<String, (gix::index::entry::Mode, ObjectId)> = HashMap::new();
    let mut conflicts: HashSet<String> = HashSet::new();
    for entry in index.entries() {
        let path = entry.path(index);
        let Ok(path) = std::str::from_utf8(path) else {
            return None;
        };
        if entry.stage() != gix::index::entry::Stage::Unconflicted {
            conflicts.insert(path.to_owned());
            continue;
        }
        seen.insert(path.to_owned(), (entry.mode, entry.id));
    }
    for path in &conflicts {
        seen.remove(path);
    }
    let mut all_paths: Vec<String> = seen.keys().cloned().chain(conflicts.iter().cloned()).collect();
    all_paths.sort();

    let mut convert = DiffConvert { repo, workdir: workdir.to_path_buf(), filter: None };
    let mut entries: Vec<(String, gix::index::entry::Mode, ObjectId)> = Vec::new();
    for path in all_paths {
        let is_conflict = conflicts.contains(&path);
        let entry = seen.get(&path);
        match mods.get(path.as_str()) {
            Some(Iw::Removed) => continue,
            Some(Iw::Type) => return None,
            Some(Iw::Conflict) | Some(Iw::Intent) => {
                let (id, mode) = worktree_blob_id(&mut convert, index, &path)?;
                entries.push((path, mode, id));
            }
            Some(Iw::Modified { content, exec }) => {
                let (entry_mode, entry_id) = *entry?;
                let id = match content {
                    Some(Some(id)) => *id,
                    // Lettura troncata o file sparito durante la lettura:
                    // meglio chiedere il diff alla CLI che scrivere un numero falso.
                    Some(None) => return None,
                    None => entry_id,
                };
                let mut mode = entry_mode;
                if *exec {
                    use gix::index::entry::Mode;
                    mode = if mode == Mode::FILE {
                        Mode::FILE_EXECUTABLE
                    } else if mode == Mode::FILE_EXECUTABLE {
                        Mode::FILE
                    } else {
                        mode
                    };
                }
                entries.push((path, mode, id));
            }
            None => {
                if is_conflict {
                    let (id, mode) = worktree_blob_id(&mut convert, index, &path)?;
                    entries.push((path, mode, id));
                } else {
                    let (mode, id) = *entry?;
                    entries.push((path, mode, id));
                }
            }
        }
    }
    let mut new_index = gix::index::State::new(repo.object_hash());
    for (path, mode, id) in &entries {
        new_index.dangerously_push_entry(
            gix::index::entry::Stat::default(),
            *id,
            gix::index::entry::Flags::empty(),
            *mode,
            BStr::new(path.as_bytes()),
        );
    }
    new_index.sort_entries();
    let head_tree_id = repo.head_commit().ok()?.tree_id().ok()?.detach();
    let head_file = repo.index_from_tree(&head_tree_id).ok()?;
    let head_state: &gix::index::State = &head_file;

    let mut cache = repo
        .diff_resource_cache(
            gix::diff::blob::pipeline::Mode::ToGit,
            gix::diff::blob::pipeline::WorktreeRoots { old_root: None, new_root: Some(workdir.to_path_buf()) },
        )
        .ok()?;
    // Per le cancellazioni la risorsa "destinazione" e' assente: senza radice
    // worktree `set_resource(None, ...)` la rappresenta come Missing invece di
    // rileggere un file non tracciato che occupa lo stesso percorso.
    let mut plain_cache = repo
        .diff_resource_cache(
            gix::diff::blob::pipeline::Mode::ToGit,
            gix::diff::blob::pipeline::WorktreeRoots::default(),
        )
        .ok()?;
    // `-M` esplicito: rinomine sempre attive al 50%, limite da `diff.renameLimit`.
    let snapshot = repo.config_snapshot();
    let (configured, _) = gix::diff::new_rewrites(snapshot.plumbing(), true).ok()?;
    let rewrites = match configured {
        Some(mut rewrites) => {
            rewrites.copies = None;
            rewrites
        }
        None => gix::diff::Rewrites::default(),
    };
    let empty_state = gix::index::State::new(repo.object_hash());
    let pathspec = repo
        .pathspec(
            false,
            std::iter::empty::<&str>(),
            false,
            &empty_state,
            gix::worktree::stack::state::attributes::Source::IdMapping,
        )
        .ok()?;
    let (mut search, _stack) = pathspec.into_parts();

    let mut emitted: Vec<OwnedChange> = Vec::new();
    {
        let options = gix::diff::index::RewriteOptions { resource_cache: &mut cache, find: &repo, rewrites };
        gix::diff::index(
            head_state,
            &new_index,
            |change| {
                emitted.push(match change {
                    gix::diff::index::ChangeRef::Addition { location, entry_mode, id, .. } => OwnedChange::Add {
                        path: location.to_string(),
                        mode: entry_mode,
                        id: id.into_owned(),
                    },
                    gix::diff::index::ChangeRef::Deletion { location, entry_mode, id, .. } => OwnedChange::Del {
                        path: location.to_string(),
                        mode: entry_mode,
                        id: id.into_owned(),
                    },
                    gix::diff::index::ChangeRef::Modification {
                        location,
                        previous_entry_mode,
                        previous_id,
                        entry_mode,
                        id,
                        ..
                    } => OwnedChange::Mod {
                        path: location.to_string(),
                        prev_mode: previous_entry_mode,
                        prev_id: previous_id.into_owned(),
                        mode: entry_mode,
                        id: id.into_owned(),
                    },
                    gix::diff::index::ChangeRef::Rewrite {
                        source_location,
                        source_entry_mode,
                        source_id,
                        location,
                        entry_mode,
                        id,
                        copy,
                        ..
                    } => OwnedChange::Rewrite {
                        src: source_location.to_string(),
                        src_mode: source_entry_mode,
                        src_id: source_id.into_owned(),
                        dst: location.to_string(),
                        mode: entry_mode,
                        id: id.into_owned(),
                        copy,
                    },
                });
                Ok(std::ops::ControlFlow::Continue(()))
            },
            Some(options),
            &mut search,
            &mut |_, _, _, _| true,
        )
        .ok()?;
    }

    let quote_path = repo.config_snapshot().boolean("core.quotePath").unwrap_or(true);
    let mut numstat = HashMap::new();
    let mut stats = GitDiffStats { is_repo: true, ..GitDiffStats::default() };
    for change in emitted {
        let (old, new, path, is_delete) = match change {
            OwnedChange::Add { path, mode, id } => (None, Some((path.clone(), mode, id)), path, false),
            OwnedChange::Del { path, mode, id } => (Some((path.clone(), mode, id)), None, path, true),
            OwnedChange::Mod { path, prev_mode, prev_id, mode, id } => {
                (Some((path.clone(), prev_mode, prev_id)), Some((path.clone(), mode, id)), path, false)
            }
            OwnedChange::Rewrite { src, src_mode, src_id, dst, mode, id, copy } => {
                // `-M` non cerca copie: se gix ne segnala una, la CLI decide.
                if copy {
                    return None;
                }
                (Some((src, src_mode, src_id)), Some((dst.clone(), mode, id)), dst, false)
            }
        };
        // Un percorso che contiene gia' ` => ` renderebbe ambigua la riga
        // `--numstat` (anche per il parser CLI): la decide la CLI.
        if path.contains(" => ") || old.as_ref().is_some_and(|(p, _, _)| p.contains(" => ")) {
            return None;
        }
        // Stessa citazione C di git (`core.quotePath`, attivo di default) e
        // stesso parser `numstat_path` della CLI: la chiave coincide anche per
        // i nomi con accenti, spazi, virgolette o barre rovesce.
        let key = crate::projects::numstat_path(&quote_stat_path(&path, quote_path));
        let counts = line_counts(if is_delete { &mut plain_cache } else { &mut cache }, repo, old, new)?;
        let entry = match counts {
            Some((insertions, deletions)) => NumStat { insertions: Some(insertions), deletions: Some(deletions) },
            None => NumStat { insertions: None, deletions: None },
        };
        stats.files = stats.files.saturating_add(1);
        stats.additions = stats.additions.saturating_add(entry.insertions.unwrap_or(0) as u64);
        stats.deletions = stats.deletions.saturating_add(entry.deletions.unwrap_or(0) as u64);
        numstat.insert(key, entry);
    }
    Some((numstat, stats))
}

enum OwnedChange {
    Add { path: String, mode: gix::index::entry::Mode, id: ObjectId },
    Del { path: String, mode: gix::index::entry::Mode, id: ObjectId },
    Mod {
        path: String,
        prev_mode: gix::index::entry::Mode,
        prev_id: ObjectId,
        mode: gix::index::entry::Mode,
        id: ObjectId,
    },
    Rewrite {
        src: String,
        src_mode: gix::index::entry::Mode,
        src_id: ObjectId,
        dst: String,
        mode: gix::index::entry::Mode,
        id: ObjectId,
        copy: bool,
    },
}

/// Conversione dei file dell'albero di lavoro per i percorsi che il filtro di
/// git conosce ma che `HashEq` non ha gia' letto (conflitti, intent-to-add).
struct DiffConvert<'r> {
    repo: &'r gix::Repository,
    workdir: PathBuf,
    filter: Option<gix::filter::Pipeline<'r>>,
}

fn worktree_blob_id(
    ctx: &mut DiffConvert<'_>,
    index: &gix::index::State,
    rel: &str,
) -> Option<(ObjectId, gix::index::entry::Mode)> {
    use gix::index::entry::Mode;
    let full = ctx.workdir.join(rel);
    let metadata = std::fs::symlink_metadata(&full).ok()?;
    if metadata.file_type().is_symlink() {
        let target = std::fs::read_link(&full).ok()?;
        let bytes = gix::path::into_bstr(target).ok()?;
        let id = gix::objs::compute_hash(ctx.repo.object_hash(), gix::objs::Kind::Blob, &bytes).ok()?;
        return Some((id, Mode::SYMLINK));
    }
    if !metadata.file_type().is_file() {
        return None;
    }
    if ctx.filter.is_none() {
        let (pipeline, _index) = ctx.repo.filter_pipeline(None).ok()?;
        ctx.filter = Some(pipeline);
    }
    let file = std::fs::File::open(&full).ok()?;
    use gix::filter::plumbing::pipeline::convert::ToGitOutcome;
    let outcome = ctx.filter.as_mut().unwrap().convert_to_git(file, Path::new(rel), index).ok()?;
    let mut buffer = Vec::new();
    match outcome {
        ToGitOutcome::Unchanged(mut file) => {
            file.read_to_end(&mut buffer).ok()?;
        }
        ToGitOutcome::Buffer(bytes) => buffer.extend_from_slice(bytes),
        ToGitOutcome::Process(mut reader) => {
            reader.read_to_end(&mut buffer).ok()?;
        }
    }
    let id = gix::objs::compute_hash(ctx.repo.object_hash(), gix::objs::Kind::Blob, &buffer).ok()?;
    let mode = if is_executable(&metadata) { Mode::FILE_EXECUTABLE } else { Mode::FILE };
    Some((id, mode))
}

fn is_executable(metadata: &std::fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        false
    }
}

fn mode_kind(mode: gix::index::entry::Mode) -> Option<gix::objs::tree::EntryKind> {
    use gix::index::entry::Mode;
    if mode == Mode::FILE {
        Some(gix::objs::tree::EntryKind::Blob)
    } else if mode == Mode::FILE_EXECUTABLE {
        Some(gix::objs::tree::EntryKind::BlobExecutable)
    } else if mode == Mode::SYMLINK {
        Some(gix::objs::tree::EntryKind::Link)
    } else {
        None
    }
}

/// Conteggio righe tra due risorse; `None` interno = binario (numstat `- -`).
fn line_counts(
    cache: &mut gix::diff::blob::Platform,
    repo: &gix::Repository,
    old: Option<(String, gix::index::entry::Mode, ObjectId)>,
    new: Option<(String, gix::index::entry::Mode, ObjectId)>,
) -> Option<Option<(u32, u32)>> {
    use gix::diff::blob::ResourceKind;
    cache.clear_resource_cache_keep_allocation();
    if let Some((path, mode, id)) = &old {
        let kind = mode_kind(*mode)?;
        cache
            .set_resource(Some(*id), kind, BStr::new(path.as_bytes()), ResourceKind::OldOrSource, &repo.objects)
            .ok()?;
    } else {
        let (path, mode, _) = new.as_ref()?;
        let kind = mode_kind(*mode)?;
        cache
            .set_resource(None, kind, BStr::new(path.as_bytes()), ResourceKind::OldOrSource, &repo.objects)
            .ok()?;
    }
    if let Some((path, mode, id)) = &new {
        let kind = mode_kind(*mode)?;
        cache
            .set_resource(Some(*id), kind, BStr::new(path.as_bytes()), ResourceKind::NewOrDestination, &repo.objects)
            .ok()?;
    } else {
        let (path, mode, _) = old.as_ref()?;
        let kind = mode_kind(*mode)?;
        cache
            .set_resource(None, kind, BStr::new(path.as_bytes()), ResourceKind::NewOrDestination, &repo.objects)
            .ok()?;
    }
    let mut platform = gix::object::blob::diff::Platform { resource_cache: cache };
    match platform.line_counts() {
        Ok(Some(stats)) => Some(Some((stats.insertions, stats.removals))),
        Ok(None) => Some(None),
        Err(_) => None,
    }
}

/// Citazione C stile git di un percorso (`quote_c_style`): virgolette solo se
/// serve, escape `\t\n\"\\` e ottali per i byte di controllo; con
/// `core.quotePath` attivo anche i byte >= 0x80 (accenti UTF-8) diventano
/// ottali, come in `git diff --numstat`.
fn quote_stat_path(path: &str, quote_path: bool) -> String {
    let mut out: Vec<u8> = Vec::with_capacity(path.len());
    let mut needs_quote = false;
    for byte in path.bytes() {
        match byte {
            b'"' => {
                out.extend_from_slice(b"\\\"");
                needs_quote = true;
            }
            b'\\' => {
                out.extend_from_slice(b"\\\\");
                needs_quote = true;
            }
            0x07 => {
                out.extend_from_slice(b"\\a");
                needs_quote = true;
            }
            0x08 => {
                out.extend_from_slice(b"\\b");
                needs_quote = true;
            }
            b'\t' => {
                out.extend_from_slice(b"\\t");
                needs_quote = true;
            }
            b'\n' => {
                out.extend_from_slice(b"\\n");
                needs_quote = true;
            }
            0x0b => {
                out.extend_from_slice(b"\\v");
                needs_quote = true;
            }
            0x0c => {
                out.extend_from_slice(b"\\f");
                needs_quote = true;
            }
            b'\r' => {
                out.extend_from_slice(b"\\r");
                needs_quote = true;
            }
            b if b < 0x20 || b == 0x7f => {
                out.extend_from_slice(format!("\\{b:03o}").as_bytes());
                needs_quote = true;
            }
            b if b >= 0x80 && quote_path => {
                out.extend_from_slice(format!("\\{b:03o}").as_bytes());
                needs_quote = true;
            }
            b => out.push(b),
        }
    }
    if !needs_quote {
        return path.to_owned();
    }
    let mut wrapped = Vec::with_capacity(out.len() + 2);
    wrapped.push(b'"');
    wrapped.extend_from_slice(&out);
    wrapped.push(b'"');
    String::from_utf8_lossy(&wrapped).into_owned()
}

/// Nome visualizzato dell'upstream come `branch.upstream` di porcelain v2.
struct Upstream {
    full: String,
    display: String,
}

fn resolve_upstream(repo: &gix::Repository, name: &gix::refs::FullNameRef) -> Option<Upstream> {
    let short = name.shorten().to_string();
    let cfg = repo.config_snapshot();
    let remote = cfg.string(&format!("branch.{short}.remote"))?.to_string();
    let merge = cfg.string(&format!("branch.{short}.merge"))?.to_string();
    if remote == "." {
        // Upstream locale: git scrive il nome del branch senza prefisso.
        let full = if merge.starts_with("refs/") { merge } else { format!("refs/heads/{merge}") };
        let display = full.strip_prefix("refs/heads/").unwrap_or(&full).to_owned();
        return Some(Upstream { full, display });
    }
    match repo.branch_remote_tracking_ref_name(name, gix::remote::Direction::Fetch) {
        Some(Ok(full)) => {
            let display = full.shorten().to_string();
            Some(Upstream { full: full.to_string(), display })
        }
        _ => None,
    }
}

fn upstream_id(repo: &gix::Repository) -> Option<ObjectId> {
    let head = repo.head().ok()?;
    let name = head.referent_name()?;
    let upstream = resolve_upstream(repo, name)?;
    Some(repo.try_find_reference(upstream.full.as_str()).ok()??.id().detach())
}

/// Branch, upstream, ahead/behind e commit di HEAD come `status --porcelain=v2
/// --branch`.
#[allow(clippy::type_complexity)]
fn branch_facts(repo: &gix::Repository) -> Option<(String, Option<String>, bool, u32, u32, Option<String>)> {
    let head = repo.head().ok()?;
    let branch = match head.referent_name().map(|name| name.shorten().to_string()) {
        Some(name) => name,
        None => "(detached)".to_owned(),
    };
    let head_commit = repo.head_id().ok().map(|id| id.detach().to_string());
    let mut upstream = None;
    let mut upstream_gone = false;
    let mut ahead = 0u32;
    let mut behind = 0u32;
    if let Some(name) = head.referent_name() {
        if let Some(resolved) = resolve_upstream(repo, name) {
            upstream = Some(resolved.display);
            match repo.try_find_reference(resolved.full.as_str()).ok()? {
                None => upstream_gone = true,
                Some(reference) => {
                    let upstream_commit = reference.id().detach();
                    // Senza HEAD (ramo non nato) git non stampa `branch.ab`:
                    // la CLI decide, qui non rischiamo un upstream_gone falso.
                    let head_id = repo.head_id().ok()?.detach();
                    if upstream_commit != head_id {
                        for item in repo.rev_walk([head_id]).with_hidden([upstream_commit]).all().ok()? {
                            item.ok()?;
                            ahead = ahead.saturating_add(1);
                        }
                        for item in repo.rev_walk([upstream_commit]).with_hidden([head_id]).all().ok()? {
                            item.ok()?;
                            behind = behind.saturating_add(1);
                        }
                    }
                }
            }
        }
    }
    Some((branch, upstream, upstream_gone, ahead, behind, head_commit))
}

/// Messaggi di commit in arrivo/partenza, al massimo `limit`, con la stessa
/// formattazione di `git log --pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ar`.
fn commit_summaries(
    repo: &gix::Repository,
    tip: ObjectId,
    hide: ObjectId,
    limit: usize,
) -> Option<Vec<CommitSummary>> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
    let walk = repo
        .rev_walk([tip])
        .with_hidden([hide])
        .sorting(gix::revision::walk::Sorting::ByCommitTime(Default::default()))
        .all()
        .ok()?;
    let mut out = Vec::new();
    for info in walk {
        let info = info.ok()?;
        let commit = repo.find_commit(info.id).ok()?;
        let author = commit.author().ok()?;
        let time = author.time().ok()?;
        let short_hash = commit.short_id().ok()?.to_string();
        out.push(CommitSummary {
            hash: info.id.to_string(),
            short_hash,
            subject: commit_subject(&commit),
            author: author.name.to_str_lossy().into_owned(),
            date: relative_date(time.seconds, now),
        });
        if out.len() >= limit {
            break;
        }
    }
    Some(out)
}

fn commit_subject(commit: &gix::Commit<'_>) -> String {
    let raw = commit.message_raw_sloppy();
    let mut out = String::new();
    for line in raw.lines() {
        if line.is_empty() {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(&String::from_utf8_lossy(line));
    }
    out
}

/// Stesso testo di `%ar` di git 2.56 (date.c `show_date_relative`), con
/// arrotondamenti progressivi e «X anni, Y mesi fa» fino a cinque anni.
fn relative_date(seconds: i64, now: i64) -> String {
    if now < seconds {
        return "in the future".to_owned();
    }
    let mut diff = now - seconds;
    let plural = |value: i64| if value == 1 { "" } else { "s" };
    if diff < 90 {
        return format!("{diff} second{} ago", plural(diff));
    }
    diff = (diff + 30) / 60;
    if diff < 90 {
        return format!("{diff} minute{} ago", plural(diff));
    }
    diff = (diff + 30) / 60;
    if diff < 36 {
        return format!("{diff} hour{} ago", plural(diff));
    }
    diff = (diff + 12) / 24;
    if diff < 14 {
        return format!("{diff} day{} ago", plural(diff));
    }
    if diff < 70 {
        let weeks = (diff + 3) / 7;
        return format!("{weeks} week{} ago", plural(weeks));
    }
    if diff < 365 {
        let months = (diff + 15) / 30;
        return format!("{months} month{} ago", plural(months));
    }
    if diff < 1825 {
        let total_months = (diff * 12 * 2 + 365) / (365 * 2);
        let years = total_months / 12;
        let months = total_months % 12;
        if months != 0 {
            return format!("{years} year{}, {months} month{} ago", plural(years), plural(months));
        }
        return format!("{years} year{} ago", plural(years));
    }
    let years = (diff + 183) / 365;
    format!("{years} year{} ago", plural(years))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_fs::git;
    use std::process::Command;

    fn git_ok(dir: &Path, args: &[&str]) -> bool {
        let mut cmd = Command::new("git");
        cmd.current_dir(dir).args(args).env("GIT_OPTIONAL_LOCKS", "0");
        crate::git_env::sanitize(&mut cmd);
        cmd.output()
            .map(|out| out.status.success())
            .unwrap_or(false)
    }

    fn init_repo(root: &Path) {
        std::fs::create_dir_all(root).unwrap();
        assert!(git_ok(root, &["init", "-q", "--initial-branch=main"]));
        std::fs::write(root.join("a.txt"), "uno\n").unwrap();
        assert!(git_ok(root, &["add", "a.txt"]));
        assert!(git_ok(
            root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "primo"]
        ));
    }

    fn cli_heads(dir: &Path) -> Vec<(String, String)> {
        let raw = git(dir, &["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"]);
        let mut heads: Vec<(String, String)> = raw
            .lines()
            .filter_map(|line| {
                let (commit, name) = line.split_once(' ')?;
                Some((name.strip_prefix("refs/heads/")?.to_owned(), commit.to_owned()))
            })
            .collect();
        heads.sort_by(|a, b| a.0.cmp(&b.0));
        heads
    }

    /// PF-G4: la lettura in processo deve dare lo stesso risultato della CLI
    /// sugli stessi repository di prova, altrimenti il ripiego deve scattare.
    #[test]
    fn gix_e_cli_danno_le_stesse_cime() {
        let root = std::env::temp_dir().join(format!("git-read-heads-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        // Branch con maiuscole (R-MI-35) e branch impacchettate. Un secondo
        // branch `feature` non si crea su un filesystem che ignora la cassa:
        // la differenza di cassa vive fra macchine diverse.
        assert!(git_ok(&root, &["branch", "Feature"]));
        assert!(git_ok(&root, &["branch", "altro"]));
        assert!(git_ok(&root, &["pack-refs", "--all"]));
        assert_eq!(local_heads(&root).expect("gix"), cli_heads(&root));

        // Un worktree collegato ha le stesse cime della copia principale.
        let lane = std::env::temp_dir().join(format!("git-read-lane-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&lane);
        assert!(git_ok(&root, &["worktree", "add", "-q", lane.to_str().unwrap(), "-b", "lane"]));
        assert_eq!(local_heads(&lane).expect("gix worktree"), cli_heads(&root));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&lane);
    }

    /// Identita' e cartella comune: stessa risposta della CLI, worktree
    /// compreso (dove `.git` e' un file).
    #[test]
    fn gix_e_cli_danno_la_stessa_identita_e_cartella_comune() {
        let root = std::env::temp_dir().join(format!("git-read-ident-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        assert!(git_ok(&root, &["remote", "add", "origin", "https://github.com/Owner/Repo.git"]));

        assert_eq!(remote_url(&root, "origin").flatten().as_deref(), Some("https://github.com/Owner/Repo.git"));
        assert_eq!(Some("main".to_string()), head_branch(&root));
        assert_eq!(Some(false), is_shallow(&root));
        assert_eq!(Some(true), is_inside_work_tree(&root));
        let rest = git(&root, &["rev-parse", "--path-format=absolute", "--git-common-dir"]);
        assert_eq!(
            Some(PathBuf::from(&rest).canonicalize().unwrap()),
            common_dir(&root).map(|dir| dir.canonicalize().unwrap())
        );
        assert_eq!(Some(git(&root, &["rev-list", "--max-parents=0", "HEAD"])), root_commit(&root));

        let lane = std::env::temp_dir().join(format!("git-read-ident-lane-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&lane);
        assert!(git_ok(&root, &["worktree", "add", "-q", lane.to_str().unwrap(), "-b", "lane"]));
        assert_eq!(
            common_dir(&root).map(|dir| dir.canonicalize().unwrap()),
            common_dir(&lane).map(|dir| dir.canonicalize().unwrap()),
            "worktree: stessa cartella comune"
        );
        assert_eq!(Some("lane".to_string()), head_branch(&lane));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&lane);
    }

    /// PERF-020: le letture in processo che l'overview usa al posto dei
    /// processi git danno lo stesso risultato della CLI.
    #[test]
    fn gix_e_cli_danno_gli_stessi_dati_di_overview() {
        let root = std::env::temp_dir().join(format!("git-read-overview-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        std::fs::create_dir_all(root.join("sub")).unwrap();
        assert!(git_ok(&root, &["config", "user.email", "prova@example.com"]));
        assert!(git_ok(&root, &["remote", "add", "origin", "https://example.invalid/org/repo.git"]));
        assert!(git_ok(&root, &["update-ref", "refs/remotes/origin/main", "HEAD"]));
        assert!(git_ok(&root, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]));

        let toplevel = git(&root, &["rev-parse", "--show-toplevel"]);
        assert_eq!(
            work_tree_root(&root).map(|path| path.to_string_lossy().to_string()),
            Some(toplevel.clone())
        );
        assert_eq!(
            work_tree_root(&root.join("sub")).map(|path| path.to_string_lossy().to_string()),
            Some(toplevel),
            "sottocartella"
        );
        assert_eq!(Some(true), has_head(&root));
        assert_eq!(Some(Some("main".to_string())), current_branch(&root));
        assert_eq!(
            Some(Some("refs/heads/main".to_string())),
            symbolic_ref(&root, "HEAD")
        );
        assert_eq!(
            Some(Some("refs/remotes/origin/main".to_string())),
            symbolic_ref(&root, "refs/remotes/origin/HEAD")
        );
        assert_eq!(Some(None), symbolic_ref(&root, "refs/remotes/origin/mancante"));
        assert_eq!(Some(Some("prova@example.com".to_string())), user_email(&root));

        assert!(git_ok(&root, &["checkout", "-q", "--detach", "HEAD"]));
        assert_eq!(Some(None), current_branch(&root));
        assert_eq!(Some(true), has_head(&root));

        let empty = std::env::temp_dir().join(format!("git-read-empty-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&empty);
        std::fs::create_dir_all(&empty).unwrap();
        assert!(git_ok(&empty, &["init", "-q", "--initial-branch=main"]));
        assert_eq!(Some(false), has_head(&empty));
        assert_eq!(Some(Some("main".to_string())), current_branch(&empty));

        let plain = std::env::temp_dir().join(format!("git-read-plain-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&plain);
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(None, work_tree_root(&plain));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&empty);
        let _ = std::fs::remove_dir_all(&plain);
    }

    /// PF-G4: differenziale su un merge in corso (MERGE_HEAD) e su un
    /// sottomodulo (dove `.git` e' un file che punta in `.git/modules`).
    #[test]
    fn gix_e_cli_equivalenti_su_merge_e_sottomodulo() {
        let root = std::env::temp_dir().join(format!("git-read-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        assert!(git_ok(&root, &["checkout", "-q", "-b", "ramo"]));
        std::fs::write(root.join("a.txt"), "ramo\n").unwrap();
        assert!(git_ok(&root, &["add", "a.txt"]));
        assert!(git_ok(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "ramo"]
        ));
        assert!(git_ok(&root, &["checkout", "-q", "main"]));
        std::fs::write(root.join("a.txt"), "principale\n").unwrap();
        assert!(git_ok(&root, &["add", "a.txt"]));
        assert!(git_ok(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "principale"]
        ));
        let mut merge_cmd = Command::new("git");
        merge_cmd
            .current_dir(&root)
            .args(["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "merge", "--no-edit", "ramo"]);
        crate::git_env::sanitize(&mut merge_cmd);
        let merge = merge_cmd.output().unwrap();
        assert_eq!(
            merge.status.code(), Some(1),
            "merge in conflitto: {}", String::from_utf8_lossy(&merge.stderr)
        );
        assert!(root.join(".git/MERGE_HEAD").is_file());

        // In merge la cima e la cartella comune restano quelle di git.
        assert_eq!(local_heads(&root).expect("gix"), cli_heads(&root));
        assert_eq!(Some(git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])), head_branch(&root));
        assert_eq!(
            Some(PathBuf::from(git(&root, &["rev-parse", "--path-format=absolute", "--git-common-dir"])).canonicalize().unwrap()),
            common_dir(&root).map(|dir| dir.canonicalize().unwrap())
        );
        assert!(git_ok(&root, &["merge", "--abort"]));

        // Sottomodulo: `.git` e' un file, la cartella comune e' quella module.
        let sub = std::env::temp_dir().join(format!("git-read-submodule-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&sub);
        init_repo(&sub);
        std::fs::write(root.join("modulo.txt"), "x\n").unwrap();
        assert!(git_ok(&root, &["add", "modulo.txt"]));
        assert!(git_ok(
            &root,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "modulo"]
        ));
        assert!(git_ok(
            &root,
            &[
                "-c", "protocol.file.allow=always",
                "submodule", "add", "-q", sub.to_str().unwrap(), "sottomodulo"
            ]
        ));
        let nested = root.join("sottomodulo");
        assert!(nested.join(".git").is_file(), "il sottomodulo ha un .git file");
        assert_eq!(local_heads(&nested).expect("gix submodule"), cli_heads(&sub));
        assert_eq!(Some(true), is_inside_work_tree(&nested));
        assert_eq!(
            Some(PathBuf::from(git(&nested, &["rev-parse", "--path-format=absolute", "--git-common-dir"])).canonicalize().unwrap().to_string_lossy().to_string()),
            common_dir(&nested).map(|dir| dir.canonicalize().unwrap().to_string_lossy().to_string())
        );

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&sub);
    }

    /// Cime per la negoziazione (PF-G4): stess'insieme della CLI, deduplicate,
    /// su branch, remoti, rif di Studio e tag.
    #[test]
    fn cime_per_la_negoziazione_come_for_each_ref() {
        let root = std::env::temp_dir().join(format!("git-read-tips-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        init_repo(&root);
        assert!(git_ok(&root, &["branch", "laterale"]));
        assert!(git_ok(&root, &["tag", "v1"]));
        let head = git(&root, &["rev-parse", "HEAD"]);
        assert!(git_ok(&root, &["update-ref", "refs/remotes/origin/main", &head]));
        assert!(git_ok(&root, &["update-ref", "refs/studio/mac/heads/main", &head]));

        let expected: std::collections::HashSet<String> = git(
            &root,
            &["for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes", "refs/studio", "refs/tags"],
        )
        .lines()
        .filter(|sha| !sha.is_empty())
        .map(str::to_owned)
        .collect();
        let actual: std::collections::HashSet<String> = local_tips(&root, 2000).expect("gix tips").into_iter().collect();
        assert_eq!(actual, expected);
        assert_eq!(local_tips(&root, 1).expect("tetto").len(), 1);

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Clone shallow: gix deve dire shallow come `rev-parse`.
    #[test]
    fn gix_riconosce_il_clone_shallow() {
        let origin = std::env::temp_dir().join(format!("git-read-shallow-src-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&origin);
        init_repo(&origin);
        std::fs::write(origin.join("a.txt"), "due\n").unwrap();
        assert!(git_ok(&origin, &["add", "a.txt"]));
        assert!(git_ok(
            &origin,
            &["-c", "user.name=Prova", "-c", "user.email=prova@example.com", "commit", "-q", "-m", "secondo"]
        ));

        let clone = std::env::temp_dir().join(format!("git-read-shallow-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&clone);
        // `file://` forza il trasporto vero: un clone locale userebbe i
        // collegamenti e ignorerebbe `--depth`, senza creare `shallow`.
        let url = format!("file://{}", origin.display());
        assert!(git_ok(&origin, &["clone", "-q", "--depth=1", &url, clone.to_str().unwrap()]));
        assert!(clone.join(".git/shallow").is_file(), "il clone di prova e' shallow");
        assert_eq!(Some(true), is_shallow(&clone));

        let _ = std::fs::remove_dir_all(&origin);
        let _ = std::fs::remove_dir_all(&clone);
    }
}
