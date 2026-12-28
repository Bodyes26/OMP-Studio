//! Studio Design: archivio delle versioni dei design (SD-004, SD-015).
//!
//! Le versioni le scrive l'estensione `studio-design` (extensions/design/store.ts)
//! come commit su `refs/studio/design/<id>`; qui Studio le legge per la
//! superficie, cambia la posizione dell'archivio e le porta sull'altra
//! macchina (github/copies.rs). La posizione si sceglie per progetto:
//!
//! - `studio` (predefinita): repository nudo di Studio fuori dal progetto,
//!   `~/.omp-studio/design/<chiave>/versions.git` (Windows: `%LOCALAPPDATA%`).
//! - `project`: il repository Git del progetto; l'ultima versione di ogni design
//!   si scrive anche in una cartella del progetto scelta dall'utente.
//!
//! La chiave del progetto dipende solo dalla cartella principale del
//! repository (stessa formula dell'estensione): la calcolano allo stesso modo
//! l'estensione, la superficie e la sincronizzazione tra macchine.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

pub(crate) const REF_PREFIX: &str = "refs/studio/design/";
const MANIFEST: &str = "openpaper.json";
const PAGES_DIR: &str = "pages";
const SPEC_FILE: &str = "studio/spec.json";
/// Dati di Studio accanto al design (`isStudioPath`): OpenPaper li ignora.
const SHARED_FILE: &str = "studio/shared.json";
const STUDIO_FILES: [&str; 4] = ["studio/boards.json", SPEC_FILE, "studio/rules.json", SHARED_FILE];

/// Id di un design: lo stesso vincolo dell'estensione (`DESIGN_ID`).
pub(crate) fn valid_design_id(id: &str) -> bool {
    let mut chars = id.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphanumeric())
        && id.len() <= 64
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// File che fanno il design dentro un commit (come `isDesignPath`).
fn is_design_path(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    !name.starts_with('.')
        && (path == MANIFEST || path == "tokens.json" || path == "comments.json" || path.starts_with("pages/") || STUDIO_FILES.contains(&path))
}

fn is_hash(value: &str) -> bool {
    (4..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn git_cmd(cwd: &Path, git_dir: Option<&Path>) -> Command {
    let mut cmd = crate::git_env::command(cwd);
    if let Some(dir) = git_dir {
        cmd.arg(format!("--git-dir={}", dir.to_string_lossy()));
    }
    cmd.args(["-c", "core.quotepath=false"]);
    crate::git_env::english(&mut cmd);
    cmd.env("GIT_TERMINAL_PROMPT", "0").env("GIT_OPTIONAL_LOCKS", "0");
    cmd
}

fn run(mut cmd: Command, args: &[&str], stdin: Option<&[u8]>) -> Result<Vec<u8>, String> {
    use std::io::Write;
    cmd.args(args)
        .stdin(if stdin.is_some() { std::process::Stdio::piped() } else { std::process::Stdio::null() })
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    if let (Some(input), Some(mut pipe)) = (stdin, child.stdin.take()) {
        pipe.write_all(input).map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() { format!("git {} failed", args.join(" ")) } else { stderr });
    }
    Ok(out.stdout)
}

fn run_text(cmd: Command, args: &[&str]) -> Result<String, String> {
    run(cmd, args, None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// Cartella di Studio: la stessa dello scambio delle anteprime.
fn studio_home() -> Option<PathBuf> {
    // Solo i test la spostano: cambiare HOME tocca gli altri test in parallelo.
    #[cfg(test)]
    if let Ok(home) = std::env::var("OMP_STUDIO_DESIGN_TEST_HOME") {
        return Some(PathBuf::from(home));
    }
    if cfg!(target_os = "windows") {
        Some(PathBuf::from(std::env::var("LOCALAPPDATA").ok()?).join("omp-studio"))
    } else {
        Some(PathBuf::from(std::env::var("HOME").ok()?).join(".omp-studio"))
    }
}

/// Repository del progetto: cartella di lavoro, repository comune (le corsie
/// condividono il secondo) e radice principale da cui si ricava la chiave.
struct ProjectGit {
    worktree: PathBuf,
    common_dir: PathBuf,
    key_root: PathBuf,
}

fn project_git(project: &Path) -> Option<ProjectGit> {
    let out = run_text(git_cmd(project, None), &["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]).ok()?;
    let mut lines = out.lines();
    let worktree = PathBuf::from(lines.next()?.trim());
    let common_dir = PathBuf::from(lines.next()?.trim());
    // Un sottomodulo o un repo con git-dir separato ha `dirname(common_dir)`
    // condiviso fra fratelli: il primo `worktree list` e' la sua radice
    // principale (la stessa per tutte le corsie); per un repo ordinario
    // coincide con `dirname(common_dir)`, quindi la sua chiave non cambia.
    // Il repo ordinario non passa da `worktree list`: un percorso scritto in
    // altro modo (maiuscole, link) darebbe un'altra chiave e nasconderebbe i
    // design gia' salvati.
    let ordinary = common_dir.file_name().is_some_and(|name| name == ".git");
    let listed = if ordinary {
        None
    } else {
        run_text(git_cmd(project, None), &["worktree", "list", "--porcelain"])
            .ok()
            .and_then(|list| {
                list.lines()
                    .find_map(|line| line.strip_prefix("worktree "))
                    .map(|path| PathBuf::from(path.trim()))
            })
    };
    let key_root = listed
        .or_else(|| common_dir.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| worktree.clone());
    Some(ProjectGit { worktree, common_dir, key_root })
}

/// Percorso confrontabile fra estensione (Node) e Studio (Rust): barre in
/// avanti, senza il prefisso `\\?\` di Windows, minuscolo.
fn normalized(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    text.strip_prefix("//?/").unwrap_or(&text).trim_end_matches('/').to_lowercase()
}

/// Chiave del progetto: `p-` + 16 cifre di SHA-256 della cartella principale.
fn project_key_of(git: Option<&ProjectGit>, project: &Path) -> String {
    let root = match git {
        Some(git) => git.key_root.clone(),
        None => std::fs::canonicalize(project).unwrap_or_else(|_| project.to_path_buf()),
    };
    let digest = Sha256::digest(normalized(&root).as_bytes());
    format!("p-{}", &format!("{digest:x}")[..16])
}

#[cfg(test)]
fn project_key(project: &Path) -> String {
    project_key_of(project_git(project).as_ref(), project)
}

fn studio_dir_with(git: Option<&ProjectGit>, project: &Path) -> Option<PathBuf> {
    Some(studio_home()?.join("design").join(project_key_of(git, project)))
}

/// Cartella di Studio Design per il progetto (configurazione, archivio C, render).
pub(crate) fn studio_dir(project: &Path) -> Option<PathBuf> {
    studio_dir_with(project_git(project).as_ref(), project)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesignStorage {
    /// `studio` o `project`.
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

fn default_storage() -> DesignStorage {
    DesignStorage { mode: "studio".into(), folder: None }
}

fn read_storage_at(dir: &Path) -> DesignStorage {
    let fallback = default_storage();
    let Ok(text) = std::fs::read_to_string(dir.join("config.json")) else { return fallback };
    match serde_json::from_str::<DesignStorage>(&text) {
        Ok(cfg) if cfg.mode == "project" && cfg.folder.as_deref().is_some_and(|f| !f.trim().is_empty()) => cfg,
        _ => fallback,
    }
}

fn read_storage(project: &Path) -> DesignStorage {
    match studio_dir(project) {
        Some(dir) => read_storage_at(&dir),
        None => default_storage(),
    }
}

/// Risolve i link simbolici nella parte di percorso che esiste gia'.
fn resolve_with_symlinks(target: &Path) -> Result<PathBuf, String> {
    let mut current = target.to_path_buf();
    let mut missing: Vec<std::ffi::OsString> = Vec::new();
    loop {
        match current.canonicalize() {
            Ok(mut real) => {
                for part in missing.into_iter().rev() { real.push(part); }
                return Ok(real);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let Some(name) = current.file_name().map(|name| name.to_os_string()) else {
                    return Err(error.to_string());
                };
                missing.push(name);
                if !current.pop() {
                    return Err(error.to_string());
                }
            }
            Err(error) => return Err(error.to_string()),
        }
    }
}

/// Cartella scelta dentro il progetto: relativa, senza uscire, mai dentro `.git`
/// (anche cambiando maiuscole o passando per un link simbolico).
fn checked_folder_rel(worktree: &Path, folder: &str) -> Result<(PathBuf, String), String> {
    let raw = folder.trim().replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    let mut bad = raw.is_empty() || raw.starts_with('/') || raw.contains(':');
    if !bad {
        for part in raw.split('/') {
            if part.is_empty() || part == "." { continue; }
            if part == ".." || part.eq_ignore_ascii_case(".git") {
                bad = true;
                break;
            }
            parts.push(part);
        }
    }
    if bad || parts.is_empty() {
        return Err(crate::tr!(
            format!("\"{folder}\" non è una cartella dentro il progetto."),
            format!("\"{folder}\" isn't a folder inside the project.")
        ));
    }
    let rel = parts.join("/");
    let path = worktree.join(&rel);
    let root = resolve_with_symlinks(worktree).unwrap_or_else(|_| worktree.to_path_buf());
    let resolved = resolve_with_symlinks(&path).map_err(|_| crate::tr!(
        format!("\"{folder}\" non è una cartella dentro il progetto."),
        format!("\"{folder}\" isn't a folder inside the project.")
    ).to_string())?;
    let inside = resolved.strip_prefix(&root).ok();
    let valid = matches!(inside, Some(rest) if !rest.as_os_str().is_empty()
        && rest.components().all(|part| !part.as_os_str().to_string_lossy().eq_ignore_ascii_case(".git")));
    if !valid {
        return Err(crate::tr!(
            format!("\"{folder}\" non è una cartella dentro il progetto."),
            format!("\"{folder}\" isn't a folder inside the project.")
        ));
    }
    Ok((path, rel))
}

fn checked_folder(worktree: &Path, folder: &str) -> Result<PathBuf, String> {
    checked_folder_rel(worktree, folder).map(|(path, _)| path)
}

/// Dove stanno le versioni di questo progetto.
pub(crate) struct Archive {
    pub git_dir: PathBuf,
    /// Solo in modalita' `project`: cartella con l'ultima versione dei design.
    pub latest_dir: Option<PathBuf>,
}

/// L'archivio corrispondente a una configurazione esplicita (serve a
/// `set_storage` per preparare il nuovo archivio prima di attivarlo).
/// `git` e `studio` sono gia' risolti dal chiamante per non ripetere i processi.
fn archive_for_storage(
    storage: &DesignStorage,
    create: bool,
    git: Option<&ProjectGit>,
    studio: Option<&Path>,
) -> Result<Option<Archive>, String> {
    if storage.mode == "project" {
        let git = git.ok_or_else(|| {
            crate::tr!(
                "Il progetto è impostato per tenere le versioni nel suo repository, ma non ha Git.",
                "This project keeps design versions in its Git repository, but it has none."
            )
            .to_string()
        })?;
        let latest = checked_folder(&git.worktree, storage.folder.as_deref().unwrap_or(""))?;
        return Ok(Some(Archive { git_dir: git.common_dir.clone(), latest_dir: Some(latest) }));
    }
    let dir = studio.ok_or("Cannot find Studio's data folder")?;
    let git_dir = dir.join("versions.git");
    if !git_dir.join("HEAD").is_file() {
        if !create {
            return Ok(None);
        }
        std::fs::create_dir_all(&git_dir).map_err(|e| e.to_string())?;
        run(git_cmd(dir, None), &["init", "--bare", "-q", &git_dir.to_string_lossy()], None)?;
    }
    Ok(Some(Archive { git_dir, latest_dir: None }))
}

fn archive_with(create: bool, git: Option<&ProjectGit>, studio: Option<&Path>) -> Result<Option<Archive>, String> {
    let storage = match studio {
        Some(dir) => read_storage_at(dir),
        None => default_storage(),
    };
    archive_for_storage(&storage, create, git, studio)
}

/// L'archivio del progetto. `create`: inizializza il repository nudo di Studio
/// se manca (scrittura); senza, un archivio mai usato e' `None`.
pub(crate) fn archive(project: &Path, create: bool) -> Result<Option<Archive>, String> {
    let git = project_git(project);
    let studio = studio_dir_with(git.as_ref(), project);
    archive_with(create, git.as_ref(), studio.as_deref())
}

/// Lock fra processi nella cartella di Studio (stessa directory `store.lock`
/// usata dall'estensione): un salvataggio e un cambio di archivio non si
/// intrecciano. Una directory oltre il minuto e' di un processo caduto.
struct StorageLock {
    path: PathBuf,
}

impl StorageLock {
    fn acquire(dir: &Path) -> Result<Self, String> {
        let path = dir.join("store.lock");
        let started = Instant::now();
        loop {
            match std::fs::create_dir(&path) {
                Ok(()) => return Ok(Self { path }),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    if let Ok(age) = std::fs::metadata(&path).and_then(|meta| meta.modified()) {
                        if age.elapsed().is_ok_and(|elapsed| elapsed > Duration::from_secs(60)) {
                            let _ = std::fs::remove_dir_all(&path);
                            continue;
                        }
                    }
                    if started.elapsed() > Duration::from_secs(15) {
                        return Err(crate::tr!(
                            "L'archivio dei design è occupato. Riprova tra un momento.",
                            "The design archive is busy. Try again in a moment."
                        ).to_string());
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(error) => return Err(error.to_string()),
            }
        }
    }
}

impl Drop for StorageLock {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn commit_at(archive: &Archive, reference: &str) -> Option<String> {
    run_text(in_archive(archive), &["rev-parse", "--verify", "-q", &format!("{reference}^{{commit}}")])
        .ok()
        .map(|hash| hash.trim().to_owned())
        .filter(|hash| is_hash(hash))
}

/// Risolve piu' riferimenti a commit con un solo processo: `None` se il
/// riferimento manca o non e' un commit.
fn commits_at(archive: &Archive, names: &[&str]) -> Vec<Option<String>> {
    if names.is_empty() {
        return Vec::new();
    }
    let input: String = names.iter().map(|name| format!("{name}^{{commit}}\n")).collect();
    let Ok(data) = run(in_archive(archive), &["cat-file", "--batch-check"], Some(input.as_bytes())) else {
        return vec![None; names.len()];
    };
    let text = String::from_utf8_lossy(&data);
    let mut lines = text.lines();
    names
        .iter()
        .map(|_| {
            let line = lines.next()?;
            let mut fields = line.split_whitespace();
            let hash = fields.next()?;
            let kind = fields.next()?;
            (kind == "commit" && is_hash(hash)).then(|| hash.to_owned())
        })
        .collect()
}

fn is_full_hash(value: &str) -> bool {
    (value.len() == 40 || value.len() == 64) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Risposte positive gia' date per (repository, versione, cima): i commit non
/// cambiano, ma la mappa resta limitata e non conserva le risposte negative
/// (che possono diventare vere quando arriva una versione nuova).
static ANCESTOR_TRUE: LazyLock<Mutex<HashSet<(PathBuf, String, String)>>> = LazyLock::new(Default::default);
const ANCESTOR_LIMIT: usize = 512;

fn is_ancestor(archive: &Archive, ancestor: &str, descendant: &str) -> bool {
    if ancestor == descendant {
        return true;
    }
    let cacheable = is_full_hash(ancestor) && is_full_hash(descendant);
    let key = (archive.git_dir.clone(), ancestor.to_owned(), descendant.to_owned());
    if cacheable {
        if let Ok(cache) = ANCESTOR_TRUE.lock() {
            if cache.contains(&key) {
                return true;
            }
        }
    }
    let answer = run(in_archive(archive), &["merge-base", "--is-ancestor", ancestor, descendant], None).is_ok();
    if answer && cacheable {
        if let Ok(mut cache) = ANCESTOR_TRUE.lock() {
            if cache.len() >= ANCESTOR_LIMIT {
                cache.clear();
            }
            cache.insert(key);
        }
    }
    answer
}

/// Porta le versioni da un archivio all'altro senza sovrascrivere una cima
/// piu' recente: avanza solo se la destinazione la precede, lascia la
/// destinazione se e' gia' avanti, e in caso di storie divergenti tiene
/// entrambe (l'altra sotto un riferimento di servizio).
fn copy_design_refs(source: &Archive, target: &Archive) -> Result<(), String> {
    if source.git_dir == target.git_dir { return Ok(()); }
    let tips = design_tips(source)?;
    if tips.is_empty() { return Ok(()); }
    let incoming = "refs/studio/incoming/design/";
    let source_path = source.git_dir.to_string_lossy().to_string();
    let spec = format!("+{REF_PREFIX}*:{incoming}*");
    run(in_archive(target), &["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", &source_path, &spec], None)?;
    let result = (|| -> Result<(), String> {
        for (id, source_tip) in &tips {
            let incoming_ref = format!("{incoming}{id}");
            let tip = commit_at(target, &incoming_ref).unwrap_or_else(|| source_tip.clone());
            let target_ref = format!("{REF_PREFIX}{id}");
            match commit_at(target, &target_ref) {
                None => {
                    let zero = "0".repeat(tip.len());
                    run(in_archive(target), &["update-ref", &target_ref, &tip, &zero], None)?;
                }
                Some(current) if current == tip => {}
                Some(current) if is_ancestor(target, &current, &tip) => {
                    run(in_archive(target), &["update-ref", &target_ref, &tip, &current], None)?;
                }
                Some(current) if is_ancestor(target, &tip, &current) => {
                    // La destinazione ha gia' una versione piu' recente: quella
                    // resta la cima visibile.
                }
                Some(_) => {
                    let short = &tip[..tip.len().min(12)];
                    let keep = format!("refs/studio/storage/design/{id}/{short}");
                    run(in_archive(target), &["update-ref", &keep, &tip], None)?;
                }
            }
        }
        Ok(())
    })();
    if let Ok(refs) = run_text(in_archive(target), &["for-each-ref", "--format=%(refname)", "refs/studio/incoming/"]) {
        for name in refs.lines().filter(|name| !name.trim().is_empty()) {
            let _ = run(in_archive(target), &["update-ref", "-d", name.trim()], None);
        }
    }
    result
}

fn in_archive(archive: &Archive) -> Command {
    git_cmd(&archive.git_dir, Some(&archive.git_dir))
}

/// Cime dei design dell'archivio: `(id, commit)`.
pub(crate) fn design_tips(archive: &Archive) -> Result<Vec<(String, String)>, String> {
    let out = run_text(in_archive(archive), &["for-each-ref", "--format=%(objectname) %(refname)", REF_PREFIX])?;
    Ok(out
        .lines()
        .filter_map(|line| {
            let (commit, name) = line.split_once(' ')?;
            let id = name.strip_prefix(REF_PREFIX)?;
            (valid_design_id(id) && is_hash(commit)).then(|| (id.to_owned(), commit.to_owned()))
        })
        .collect())
}

/// Testi dei file del design a un commit, con un solo `cat-file --batch`.
fn files_at(archive: &Archive, rev: &str) -> Result<BTreeMap<String, String>, String> {
    let listing = run(in_archive(archive), &["ls-tree", "-r", "-z", "--name-only", rev], None)?;
    let paths: Vec<String> = String::from_utf8_lossy(&listing)
        .split('\0')
        .filter(|p| is_design_path(p))
        .map(str::to_owned)
        .collect();
    let input: String = paths.iter().map(|p| format!("{rev}:{p}\n")).collect();
    let data = run(in_archive(archive), &["cat-file", "--batch"], Some(input.as_bytes()))?;
    let mut files = BTreeMap::new();
    let mut pos = 0;
    for path in paths {
        let Some(eol) = data[pos..].iter().position(|&b| b == b'\n') else { break };
        let header = String::from_utf8_lossy(&data[pos..pos + eol]).to_string();
        pos += eol + 1;
        let Some(size) = header.rsplit(' ').next().and_then(|s| s.parse::<usize>().ok()) else { continue };
        if pos + size > data.len() {
            break;
        }
        files.insert(path, String::from_utf8_lossy(&data[pos..pos + size]).into_owned());
        pos += size + 1;
    }
    Ok(files)
}

/// Scrive l'ultima versione nella cartella scelta (modalita' `project`): solo i
/// file del design, via le pagine che non ci sono piu'. README e
/// `.gitattributes` li scrive l'estensione al primo salvataggio.
pub(crate) fn materialize_latest(archive: &Archive, id: &str, tip: &str) -> Result<(), String> {
    let Some(latest) = &archive.latest_dir else { return Ok(()) };
    let dir = latest.join(id);
    let files = files_at(archive, tip)?;
    std::fs::create_dir_all(dir.join(PAGES_DIR)).map_err(|e| e.to_string())?;
    for (rel, text) in &files {
        let path = dir.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
            crate::fs_atomic::atomic_write(&path, text.as_bytes()).map_err(|e| e.to_string())?;
        }
    }
    if let Ok(entries) = std::fs::read_dir(dir.join(PAGES_DIR)) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(".json") && !files.contains_key(&format!("{PAGES_DIR}/{name}")) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    for rel in ["tokens.json", "comments.json"].into_iter().chain(STUDIO_FILES) {
        if !files.contains_key(rel) {
            let _ = std::fs::remove_file(dir.join(rel));
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignSummary {
    pub id: String,
    pub name: String,
    pub tip: String,
    pub updated: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignOverview {
    pub storage: DesignStorage,
    pub designs: Vec<DesignSummary>,
    /// Tavole affidate a un agente a parte (SD-021).
    pub busy: Vec<BusyBoard>,
    /// Turni che hanno salvato un design e non sono ancora finiti (SD-031).
    pub working: Vec<WorkingDesign>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingDesign {
    pub design_id: String,
    pub session_id: String,
    pub turn: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BusyBoard {
    pub design_id: String,
    pub board_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignVersion {
    pub hash: String,
    pub short: String,
    pub subject: String,
    pub date: String,
    pub tool: Option<String>,
    pub session_id: Option<String>,
    pub tool_call_id: Option<String>,
    /// Messaggio dell'utente a cui il salvataggio risponde (SD-017).
    pub turn: Option<String>,
    pub prompt: Option<String>,
    pub title: Option<String>,
    pub dropped: Option<String>,
    pub event: Option<serde_json::Value>,
}

fn overview(project: &Path) -> Result<DesignOverview, String> {
    let storage = read_storage(project);
    let Some(archive) = archive(project, false)? else {
        return Ok(DesignOverview { storage, designs: Vec::new(), busy: Vec::new(), working: Vec::new() });
    };
    let format = "%(refname)%00%(objectname)%00%(committerdate:iso-strict)%00%(contents:subject)";
    let out = run_text(in_archive(&archive), &["for-each-ref", "--sort=-committerdate", &format!("--format={format}"), REF_PREFIX])?;
    let rows: Vec<(String, String, String, String)> = out
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\0');
            let id = parts.next()?.strip_prefix(REF_PREFIX)?.to_owned();
            let tip = parts.next()?.to_owned();
            let updated = parts.next()?.to_owned();
            let subject = parts.next().unwrap_or("").to_owned();
            (valid_design_id(&id) && is_hash(&tip)).then_some((id, tip, updated, subject))
        })
        .collect();
    // I nomi stanno nel manifesto di ogni cima: un solo processo per tutti.
    let input: String = rows.iter().map(|(_, tip, _, _)| format!("{tip}:{MANIFEST}\n")).collect();
    let data = if rows.is_empty() { Vec::new() } else { run(in_archive(&archive), &["cat-file", "--batch"], Some(input.as_bytes()))? };
    let mut names = Vec::new();
    let mut pos = 0;
    for _ in &rows {
        let Some(eol) = data.get(pos..).and_then(|rest| rest.iter().position(|&b| b == b'\n')) else { names.push(None); continue };
        let header = String::from_utf8_lossy(&data[pos..pos + eol]).to_string();
        pos += eol + 1;
        let size = header.rsplit(' ').next().and_then(|s| s.parse::<usize>().ok());
        match size {
            Some(size) if !header.ends_with("missing") && pos + size <= data.len() => {
                let name = serde_json::from_slice::<serde_json::Value>(&data[pos..pos + size])
                    .ok()
                    .and_then(|v| v.get("name").and_then(|n| n.as_str()).map(str::to_owned));
                names.push(name);
                pos += size + 1;
            }
            _ => names.push(None),
        }
    }
    let designs = rows
        .into_iter()
        .zip(names)
        .map(|((id, tip, updated, subject), name)| DesignSummary { name: name.unwrap_or_else(|| id.clone()), id, tip, updated, subject })
        .collect();
    // Dopo le cime: l'estensione scrive il segno prima del commit, quindi una
    // versione in corso non compare mai come finita.
    let dir = studio_dir(project);
    let busy = dir
        .as_deref()
        .map(read_claims)
        .unwrap_or_default()
        .into_iter()
        .map(|claim| BusyBoard { design_id: claim.design_id, board_id: claim.board_id })
        .collect();
    let working = dir.as_deref().map(read_working).unwrap_or_default();
    Ok(DesignOverview { storage, designs, busy, working })
}

fn history(project: &Path, id: &str, limit: u32) -> Result<Vec<DesignVersion>, String> {
    if !valid_design_id(id) {
        return Err(format!("Invalid design id: {id}"));
    }
    let Some(archive) = archive(project, false)? else { return Ok(Vec::new()) };
    let trailers: String = ["Tool", "Session", "Tool-Call", "Turn", "Prompt", "Title", "Dropped", "Event"]
        .iter()
        .map(|key| format!("%x1f%(trailers:key=Studio-{key},valueonly,separator=)"))
        .collect();
    let format = format!("%H%x1f%h%x1f%s%x1f%cI{trailers}%x1e");
    let reference = format!("{REF_PREFIX}{id}");
    let out = run_text(in_archive(&archive), &["log", &format!("--max-count={}", limit.max(1)), &format!("--format={format}"), &reference])?;
    let opt = |s: Option<&str>| s.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
    let mut rows: Vec<DesignVersion> = out
        .split('\u{1e}')
        .map(str::trim)
        .filter(|row| !row.is_empty())
        .filter_map(|row| {
            let mut p = row.split('\u{1f}');
            Some(DesignVersion {
                hash: p.next()?.to_owned(),
                short: p.next()?.to_owned(),
                subject: p.next()?.to_owned(),
                date: p.next()?.to_owned(),
                tool: opt(p.next()),
                session_id: opt(p.next()),
                tool_call_id: opt(p.next()),
                turn: opt(p.next()),
                prompt: opt(p.next()),
                title: opt(p.next()),
                dropped: opt(p.next()),
                event: opt(p.next()).and_then(|text| serde_json::from_str(&text).ok()),
            })
        })
        .collect();
    if let Some(dir) = studio_dir(project) {
        recover_turns(&dir, &mut rows, session_requests);
    }
    Ok(rows)
}

/// Un messaggio dell'utente in una chat: istante (secondi, UTC), id e testo.
type UserRequest = (String, String, String);

/// Messaggi scritti dall'utente nel transcript di una sessione.
fn session_requests(session_id: &str) -> Option<Vec<UserRequest>> {
    use std::io::BufRead;
    let path = crate::omp_ops::session_file(session_id)?;
    let file = std::fs::File::open(path).ok()?;
    let mut requests = Vec::new();
    for line in std::io::BufReader::new(file).lines().map_while(Result::ok) {
        if !line.contains("\"role\":\"user\"") {
            continue;
        }
        let Ok(entry) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        let message = &entry["message"];
        if entry["type"] != "message" || message["role"] != "user" || message["attribution"].as_str().is_some_and(|who| who != "user") {
            continue;
        }
        let text = match &message["content"] {
            serde_json::Value::String(text) => text.clone(),
            serde_json::Value::Array(parts) => parts.iter().filter_map(|part| part["text"].as_str()).collect::<Vec<_>>().join(" "),
            _ => String::new(),
        };
        let (Some(at), Some(id)) = (entry["timestamp"].as_str().and_then(|at| at.get(..19)), entry["id"].as_str()) else { continue };
        requests.push((at.to_owned(), id.to_owned(), text.chars().take(2000).collect()));
    }
    Some(requests)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct KnownTurn {
    turn: String,
    prompt: String,
}

/// I salvataggi nati prima dei turni ritrovano la loro richiesta dall'orario:
/// e' l'ultimo messaggio dell'utente scritto prima nella stessa chat. Il
/// risultato resta in `turns.json`, che legge anche l'estensione: le due parti
/// numerano le versioni allo stesso modo.
fn recover_turns(dir: &Path, rows: &mut [DesignVersion], requests_of: impl Fn(&str) -> Option<Vec<UserRequest>>) {
    // Una chat che non c'e' su questa macchina non si cerca a ogni lettura.
    static MISSING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);
    if rows.iter().all(|row| row.turn.is_some() || row.event.is_some()) {
        return;
    }
    let path = dir.join("turns.json");
    let mut known: BTreeMap<String, KnownTurn> = std::fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
    let mut sessions: HashMap<String, Vec<UserRequest>> = HashMap::new();
    let mut found = false;
    for row in rows.iter_mut().filter(|row| row.turn.is_none() && row.event.is_none()) {
        if !known.contains_key(&row.hash) {
            let (Some(session), Some(at)) = (row.session_id.clone(), row.date.get(..19)) else { continue };
            if MISSING.lock().is_ok_and(|missing| missing.contains(&session)) {
                continue;
            }
            let requests = sessions.entry(session.clone()).or_insert_with(|| {
                requests_of(&session).unwrap_or_else(|| {
                    if let Ok(mut missing) = MISSING.lock() {
                        missing.insert(session.clone());
                    }
                    Vec::new()
                })
            });
            let Some((_, id, text)) = requests.iter().rev().find(|(sent, _, _)| sent.as_str() <= at) else { continue };
            known.insert(row.hash.clone(), KnownTurn { turn: format!("{session}:{id}"), prompt: text.clone() });
            found = true;
        }
        if let Some(turn) = known.get(&row.hash) {
            row.turn = Some(turn.turn.clone());
            row.prompt = Some(turn.prompt.clone());
        }
    }
    if found {
        if let Ok(json) = serde_json::to_string(&known) {
            let _ = crate::fs_atomic::atomic_write(&path, json.as_bytes());
        }
    }
}

/// Richieste dell'utente che hanno prodotto le versioni, dalla prima: il
/// contesto per un agente a parte (SD-021).
fn requests(project: &Path, id: &str) -> Result<Vec<String>, String> {
    let mut sessions: HashMap<String, Vec<UserRequest>> = HashMap::new();
    let mut seen = HashSet::new();
    let mut texts = Vec::new();
    for turn in history(project, id, u32::MAX >> 1)?.into_iter().rev().filter(|row| row.event.is_none()).filter_map(|row| row.turn) {
        if !seen.insert(turn.clone()) {
            continue;
        }
        let Some((session, message)) = turn.rsplit_once(':') else { continue };
        let all = sessions.entry(session.to_owned()).or_insert_with(|| session_requests(session).unwrap_or_default());
        if let Some((_, _, text)) = all.iter().find(|(_, id, _)| id == message) {
            texts.push(text.clone());
        }
    }
    Ok(texts)
}

/// Una tavola di una versione: quanto basta per dire se e' cambiata.
#[derive(Debug, Clone)]
struct BoardStamp {
    id: String,
    name: String,
    digest: String,
}

/// Contenuto di un livello senza id: una tavola riscritta uguale non e' cambiata.
fn layer_content(nodes: &HashMap<&str, &serde_json::Value>, id: &str, top: bool) -> serde_json::Value {
    let Some(node) = nodes.get(id).and_then(|node| node.as_object()) else { return serde_json::Value::Null };
    let mut own = node.clone();
    let children = own.remove("children");
    own.remove("id");
    own.remove("parentId");
    if top {
        // La posizione nella pagina non e' contenuto.
        if let Some(styles) = own.get_mut("styles").and_then(|styles| styles.as_object_mut()) {
            styles.remove("left");
            styles.remove("top");
        }
    }
    let inner: Vec<_> = children
        .as_ref()
        .and_then(|children| children.as_array())
        .into_iter()
        .flatten()
        .filter_map(|child| child.as_str())
        .map(|child| layer_content(nodes, child, false))
        .collect();
    serde_json::json!([own, inner])
}

/// Stili comuni che una tavola riceve quando si disegna (`sharedFor` in
/// src/lib/design/shared.ts): contano come suo contenuto. None per le tavole
/// ferme, per chi ne fa a meno e per i design senza, la cui impronta non cambia.
fn shared_styles(shared: &serde_json::Value, node: &serde_json::Value, id: &str) -> Option<serde_json::Value> {
    if node["component"] != "Embed" {
        return None;
    }
    // Un'eccezione nulla lascia css e js vuoti: la tavola non riceve niente.
    let own = shared["boards"].get(id).unwrap_or(shared);
    let (css, js) = (own["css"].as_str().unwrap_or_default(), own["js"].as_str().unwrap_or_default());
    (!css.is_empty() || !js.is_empty()).then(|| serde_json::json!([css, js]))
}

fn boards_at(archive: &Archive, rev: &str) -> Result<Arc<Vec<BoardStamp>>, String> {
    // Un salvataggio non cambia mai: le sue tavole si calcolano una volta.
    static CACHE: LazyLock<Mutex<HashMap<String, Arc<Vec<BoardStamp>>>>> = LazyLock::new(Default::default);
    if let Some(found) = CACHE.lock().ok().and_then(|cache| cache.get(rev).cloned()) {
        return Ok(found);
    }
    let files = files_at(archive, rev)?;
    // Note e opzioni fanno parte della tavola.
    let details: serde_json::Value = files.get(STUDIO_FILES[0]).and_then(|text| serde_json::from_str(text).ok()).unwrap_or_default();
    let shared: serde_json::Value = files.get(SHARED_FILE).and_then(|text| serde_json::from_str(text).ok()).unwrap_or_default();
    let mut boards = Vec::new();
    for (path, text) in files.iter().filter(|(path, _)| path.starts_with("pages/")) {
        let page: serde_json::Value = serde_json::from_str(text).map_err(|e| format!("{path}: {e}"))?;
        let nodes: HashMap<&str, &serde_json::Value> = page["nodes"].as_array().into_iter().flatten().filter_map(|node| Some((node["id"].as_str()?, node))).collect();
        let Some(root) = nodes.values().find(|node| node["component"] == "PageRoot") else { continue };
        for id in root["children"].as_array().into_iter().flatten().filter_map(|id| id.as_str()) {
            let mut content = serde_json::json!([layer_content(&nodes, id, true), details["boards"][id]]);
            if let (Some(styles), Some(parts)) = (nodes.get(id).and_then(|node| shared_styles(&shared, node, id)), content.as_array_mut()) {
                parts.push(styles);
            }
            let content = content.to_string();
            let name = nodes.get(id).and_then(|node| node["label"].as_str()).unwrap_or(id).to_owned();
            boards.push(BoardStamp { id: id.to_owned(), name, digest: format!("{:x}", Sha256::digest(content.as_bytes())) });
        }
    }
    let boards = Arc::new(boards);
    if let Ok(mut cache) = CACHE.lock() {
        if cache.len() >= 256 {
            cache.clear();
        }
        cache.insert(rev.to_owned(), boards.clone());
    }
    Ok(boards)
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct BoardChanges {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub changed: Vec<String>,
}

/// Cosa cambia fra due versioni. Le tavole si riconoscono per id e, per i
/// salvataggi in cui riscriverne una le cambiava id, per nome.
fn board_changes(before: &[BoardStamp], after: &[BoardStamp]) -> BoardChanges {
    let twin = |board: &BoardStamp, others: &[BoardStamp]| others.iter().find(|o| o.id == board.id).or_else(|| others.iter().find(|o| o.name == board.name)).cloned();
    let mut changes = BoardChanges::default();
    for board in after {
        match twin(board, before) {
            None => changes.added.push(board.name.clone()),
            Some(old) if old.digest != board.digest => changes.changed.push(board.name.clone()),
            Some(_) => {}
        }
    }
    changes.removed = before.iter().filter(|board| twin(board, after).is_none()).map(|board| board.name.clone()).collect();
    changes
}

/// Una coppia da confrontare: `base` assente per la prima versione.
#[derive(Debug, Clone, Deserialize)]
pub struct DesignPair {
    pub base: Option<String>,
    pub rev: String,
}

fn changes(project: &Path, id: &str, pairs: &[DesignPair]) -> Result<Vec<BoardChanges>, String> {
    let (archive, tip) = open_design(project, id)?;
    let read = |rev: &str| -> Result<Arc<Vec<BoardStamp>>, String> { boards_at(&archive, &own_version(&archive, id, &tip, rev)?) };
    pairs
        .iter()
        .map(|pair| {
            let before = pair.base.as_deref().map(&read).transpose()?.unwrap_or_default();
            let after = read(&pair.rev)?;
            Ok(board_changes(&before, &after))
        })
        .collect()
}

fn open_design(project: &Path, id: &str) -> Result<(Archive, String), String> {
    if !valid_design_id(id) {
        return Err(format!("Invalid design id: {id}"));
    }
    let archive = archive(project, false)?.ok_or("No design versions in this project yet")?;
    let tip = commit_at(&archive, &format!("{REF_PREFIX}{id}")).ok_or_else(|| format!("Design not found: {id}"))?;
    Ok((archive, tip))
}

/// Hash completo di una versione, solo se appartiene a questo design.
fn own_version(archive: &Archive, id: &str, tip: &str, rev: &str) -> Result<String, String> {
    if !is_hash(rev) {
        return Err(format!("Invalid version: {rev}"));
    }
    let full = commit_at(archive, rev).ok_or_else(|| format!("Invalid version: {rev}"))?;
    if !is_ancestor(archive, &full, tip) {
        return Err(format!("Version {rev} isn't in the history of {id}"));
    }
    Ok(full)
}

/// Titolo, approvazione, scelte e specifica decisi dall'utente: un commit con
/// lo stesso design, che viaggia con la storia fra le macchine. `spec` e' il
/// testo nuovo di `studio/spec.json`; `spec_base` quello che l'utente stava
/// guardando, perche' l'agente puo' averlo aggiornato intanto.
fn mark(project: &Path, id: &str, event: &serde_json::Value, spec: Option<&str>, spec_base: Option<&str>) -> Result<String, String> {
    let kind = event["kind"].as_str().unwrap_or_default();
    if !["title", "approve", "unapprove", "choices", "spec"].contains(&kind) {
        return Err(format!("Unknown design event: {kind}"));
    }
    let dir = studio_dir(project).ok_or("Cannot find Studio's data folder")?;
    let _lock = StorageLock::acquire(&dir)?;
    let (archive, tip) = open_design(project, id)?;
    own_version(&archive, id, &tip, event["rev"].as_str().unwrap_or_default())?;
    if let Some(spec) = spec {
        serde_json::from_str::<serde_json::Value>(spec).map_err(|e| e.to_string())?;
        if files_at(&archive, &tip)?.get(SPEC_FILE).map(String::as_str) != spec_base {
            return Err(crate::tr!(
                "L'agente ha aggiornato la specifica nel frattempo: rileggila e riprova.",
                "The agent updated the specification in the meantime: read it again and retry."
            )
            .to_string());
        }
    }
    let message = format!("Studio: {kind}\n\nStudio-Tool: studio\nStudio-Event: {event}\n");
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
    let mut stream = format!(
        "commit {REF_PREFIX}{id}\ncommitter OMP Studio <studio-design@omp.local> {now} +0000\ndata {}\n{message}\nfrom {tip}\n",
        message.len()
    );
    if let Some(spec) = spec {
        stream.push_str(&format!("M 100644 inline {SPEC_FILE}\ndata {}\n{spec}\n", spec.len()));
    }
    stream.push_str("done\n");
    run(in_archive(&archive), &["fast-import", "--quiet", "--done", "--date-format=raw"], Some(stream.as_bytes()))?;
    let hash = commit_at(&archive, &format!("{REF_PREFIX}{id}")).ok_or("Design not found")?;
    if spec.is_some() {
        materialize_latest(&archive, id, &hash)?;
    }
    Ok(hash)
}

/// Tavola affidata a un agente a parte: stesso formato di `DesignClaim` nell'estensione.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Claim {
    design_id: String,
    board_id: String,
    token: String,
    /// Millisecondi dall'epoca: un lavoro interrotto senza chiudere non blocca la tavola per sempre.
    expires: u64,
}

/// Voce di `working.json`, scritta dall'estensione (extensions/design/store.ts).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Working {
    design_id: String,
    session_id: String,
    turn: String,
    /// Rinnovata finche' il processo che lavora vive: scaduta, non conta.
    expires: u64,
}

fn read_working(dir: &Path) -> Vec<WorkingDesign> {
    let now = now_ms();
    std::fs::read_to_string(dir.join("working.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<Working>>(&text).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|entry| entry.expires > now)
        .map(|entry| WorkingDesign { design_id: entry.design_id, session_id: entry.session_id, turn: entry.turn })
        .collect()
}

/// Chi lavora rinnova ogni pochi minuti: se la finestra si chiude, la tavola torna libera da sola.
const CLAIM_MS: u64 = 10 * 60 * 1000;

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |now| now.as_millis() as u64)
}

fn read_claims(dir: &Path) -> Vec<Claim> {
    let now = now_ms();
    std::fs::read_to_string(dir.join("claims.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<Claim>>(&text).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|claim| claim.expires > now)
        .collect()
}

fn write_claims(dir: &Path, claims: &[Claim]) -> Result<(), String> {
    let json = serde_json::to_string(claims).map_err(|e| e.to_string())?;
    crate::fs_atomic::atomic_write(&dir.join("claims.json"), json.as_bytes()).map_err(|e| e.to_string())
}

fn claim(project: &Path, id: &str, board_id: &str, renew: Option<&str>) -> Result<String, String> {
    let dir = studio_dir(project).ok_or("Cannot find Studio's data folder")?;
    let _lock = StorageLock::acquire(&dir)?;
    if let Some(token) = renew {
        let mut claims = read_claims(&dir);
        let own = claims.iter_mut().find(|claim| claim.token == token).ok_or("Claim expired")?;
        own.expires = now_ms() + CLAIM_MS;
        write_claims(&dir, &claims)?;
        return Ok(token.to_owned());
    }
    let (archive, tip) = open_design(project, id)?;
    if !boards_at(&archive, &tip)?.iter().any(|board| board.id == board_id) {
        return Err(format!("Board not found: {board_id}"));
    }
    let mut claims = read_claims(&dir);
    if claims.iter().any(|claim| claim.design_id == id && claim.board_id == board_id) {
        return Err(crate::tr!("Un agente sta già lavorando su questa tavola.", "An agent is already working on this board.").to_string());
    }
    let token = uuid::Uuid::new_v4().to_string();
    claims.push(Claim { design_id: id.to_owned(), board_id: board_id.to_owned(), token: token.clone(), expires: now_ms() + CLAIM_MS });
    write_claims(&dir, &claims)?;
    Ok(token)
}

fn release(project: &Path, token: &str) -> Result<(), String> {
    let dir = studio_dir(project).ok_or("Cannot find Studio's data folder")?;
    let _lock = StorageLock::acquire(&dir)?;
    let claims: Vec<Claim> = read_claims(&dir).into_iter().filter(|claim| claim.token != token).collect();
    write_claims(&dir, &claims)
}

/// Immagine dell'app salvata da `check_spec`, come data URL.
fn shot(project: &Path, name: &str) -> Result<String, String> {
    use base64::Engine;
    let (stem, extension) = name.split_once('.').ok_or("Invalid image name")?;
    let mime = match extension {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return Err("Invalid image name".into()),
    };
    if !is_hash(stem) {
        return Err("Invalid image name".into());
    }
    let path = studio_dir(project).ok_or("Cannot find Studio's data folder")?.join("shots").join(name);
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(data)))
}

fn files(project: &Path, id: &str, rev: Option<&str>) -> Result<BTreeMap<String, String>, String> {
    if !valid_design_id(id) {
        return Err(format!("Invalid design id: {id}"));
    }
    let archive = archive(project, false)?.ok_or("No design versions in this project yet")?;
    let reference = format!("{REF_PREFIX}{id}");
    // Cima e versione risolte insieme; una rev che non e' esadecimale non
    // arriva a Git, come prima della fusione dei processi.
    let checked_rev = rev.filter(|value| is_hash(value));
    let mut names = vec![reference.as_str()];
    if let Some(checked) = checked_rev {
        names.push(checked);
    }
    let resolved = commits_at(&archive, &names);
    let tip = resolved.first().and_then(Clone::clone).ok_or_else(|| format!("Design not found: {id}"))?;
    let target = match rev {
        None => tip,
        Some(value) => {
            if checked_rev.is_none() {
                return Err(format!("Invalid version: {value}"));
            }
            let full = resolved.get(1).and_then(Clone::clone).ok_or_else(|| format!("Invalid version: {value}"))?;
            if !is_ancestor(&archive, &full, &tip) {
                return Err(format!("Version {value} isn't in the history of {id}"));
            }
            full
        }
    };
    files_at(&archive, &target)
}

/// Cambia la posizione dell'archivio e porta con se' le versioni gia' salvate.
fn set_storage(project: &Path, mode: &str, folder: Option<&str>) -> Result<DesignStorage, String> {
    let git = project_git(project);
    let studio = studio_dir_with(git.as_ref(), project);
    let next = match mode {
        "studio" => DesignStorage { mode: "studio".into(), folder: None },
        "project" => {
            let git = git.as_ref().ok_or_else(|| {
                crate::tr!("Serve un repository Git nel progetto.", "The project needs a Git repository.").to_string()
            })?;
            let (dir, rel) = checked_folder_rel(&git.worktree, folder.unwrap_or(""))?;
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            DesignStorage { mode: "project".into(), folder: Some(rel) }
        }
        _ => return Err(format!("Unknown storage mode: {mode}")),
    };
    let dir = studio.ok_or("Cannot find Studio's data folder")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _lock = StorageLock::acquire(&dir)?;
    let previous = archive_with(false, git.as_ref(), Some(&dir))?;
    let target = archive_for_storage(&next, true, git.as_ref(), Some(&dir))?.ok_or("Cannot open the design archive")?;
    // Le versioni gia' salvate seguono l'archivio: si copiano i riferimenti
    // (gli oggetti arrivano con loro), nessun commit nuovo. Una copia fallita
    // lascia la configurazione precedente attiva.
    if let Some(previous) = previous {
        copy_design_refs(&previous, &target)?;
    }
    for (id, tip) in design_tips(&target)? {
        materialize_latest(&target, &id, &tip)?;
    }
    let json = serde_json::to_string_pretty(&next).map_err(|e| e.to_string())? + "\n";
    crate::fs_atomic::atomic_write(&dir.join("config.json"), json.as_bytes()).map_err(|e| e.to_string())?;
    Ok(next)
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn design_overview(project_path: String) -> Result<DesignOverview, String> {
    blocking(move || overview(Path::new(&project_path))).await
}

#[tauri::command]
pub async fn design_history(project_path: String, design_id: String, limit: Option<u32>) -> Result<Vec<DesignVersion>, String> {
    blocking(move || history(Path::new(&project_path), &design_id, limit.unwrap_or(u32::MAX >> 1))).await
}

#[tauri::command]
pub async fn design_files(project_path: String, design_id: String, rev: Option<String>) -> Result<BTreeMap<String, String>, String> {
    blocking(move || files(Path::new(&project_path), &design_id, rev.as_deref())).await
}

#[tauri::command]
pub async fn design_storage_set(project_path: String, mode: String, folder: Option<String>) -> Result<DesignStorage, String> {
    blocking(move || set_storage(Path::new(&project_path), &mode, folder.as_deref())).await
}

#[tauri::command]
pub async fn design_changes(project_path: String, design_id: String, pairs: Vec<DesignPair>) -> Result<Vec<BoardChanges>, String> {
    blocking(move || changes(Path::new(&project_path), &design_id, &pairs)).await
}

#[tauri::command]
pub async fn design_mark(project_path: String, design_id: String, event: serde_json::Value, spec: Option<String>, spec_base: Option<String>) -> Result<String, String> {
    blocking(move || mark(Path::new(&project_path), &design_id, &event, spec.as_deref(), spec_base.as_deref())).await
}

#[tauri::command]
pub async fn design_claim(project_path: String, design_id: String, board_id: String, renew: Option<String>) -> Result<String, String> {
    blocking(move || claim(Path::new(&project_path), &design_id, &board_id, renew.as_deref())).await
}

#[tauri::command]
pub async fn design_requests(project_path: String, design_id: String) -> Result<Vec<String>, String> {
    blocking(move || requests(Path::new(&project_path), &design_id)).await
}

#[tauri::command]
pub async fn design_release(project_path: String, token: String) -> Result<(), String> {
    blocking(move || release(Path::new(&project_path), &token)).await
}

#[tauri::command]
pub async fn design_shot(project_path: String, name: String) -> Result<String, String> {
    blocking(move || shot(Path::new(&project_path), &name)).await
}

/// Cosa mostra una finestra staccata di Studio Design (SD-014).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignWindowArgs {
    pub project_path: String,
    pub machine: Option<String>,
    pub design_id: Option<String>,
    /// Chat a cui la finestra manda «Porta in chat».
    pub project_id: Option<String>,
    pub lane_id: Option<String>,
    pub title: String,
}

static DESIGN_WINDOWS: LazyLock<Mutex<BTreeMap<String, DesignWindowArgs>>> = LazyLock::new(Default::default);

/// Etichetta stabile per progetto: staccare due volte lo stesso progetto
/// riporta in primo piano la finestra gia' aperta.
fn window_label(args: &DesignWindowArgs) -> String {
    let digest = Sha256::digest(format!("{}|{}", args.machine.as_deref().unwrap_or("local"), args.project_path).as_bytes());
    format!("design-{}", &format!("{digest:x}")[..12])
}

#[tauri::command]
pub async fn design_window_open(app: tauri::AppHandle, args: DesignWindowArgs) -> Result<String, String> {
    let label = window_label(&args);
    if let Ok(mut windows) = DESIGN_WINDOWS.lock() {
        windows.insert(label.clone(), args.clone());
    }
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.emit("design-window://args", &args);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(label);
    }
    tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App("/design".into()))
        .title(format!("Studio Design · {}", args.title))
        .inner_size(1280.0, 820.0)
        .min_inner_size(640.0, 420.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(label)
}

/// Gli argomenti della finestra che chiama: la pagina `/design` li legge all'avvio.
#[tauri::command]
pub fn design_window_args(window: tauri::WebviewWindow) -> Option<DesignWindowArgs> {
    DESIGN_WINDOWS.lock().ok()?.get(window.label()).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git_in(dir: &Path, args: &[&str]) -> String {
        run_text(git_cmd(dir, None), args).unwrap()
    }

    #[test]
    fn id_e_percorsi_come_l_estensione() {
        assert!(valid_design_id("ask-5d"));
        assert!(valid_design_id("Coda_2"));
        assert!(!valid_design_id("-x"));
        assert!(!valid_design_id("../x"));
        assert!(!valid_design_id(""));
        assert!(is_design_path("pages/p-1-0.json"));
        assert!(!is_design_path("README.md"));
        assert!(!is_design_path("pages/.tmp"));
        assert_eq!(normalized(Path::new("C:\\Users\\Me\\Repo\\")), "c:/users/me/repo");
        assert_eq!(normalized(Path::new("\\\\?\\C:\\Users\\Me")), "c:/users/me");
    }

    #[test]
    fn la_cartella_scelta_resta_nel_progetto() {
        let root = Path::new("/repo");
        assert!(checked_folder(root, "design").is_ok());
        assert!(checked_folder(root, "docs/design").is_ok());
        assert!(checked_folder(root, "../fuori").is_err());
        assert!(checked_folder(root, ".git/x").is_err());
        assert!(checked_folder(root, "/abs").is_err());
        assert!(checked_folder(root, "").is_err());
        // La radice del progetto non e' una cartella del progetto e `.git`
        // non si aggira con le maiuscole (APFS e Windows non distinguono).
        assert!(checked_folder(root, ".").is_err());
        assert!(checked_folder(root, "./").is_err());
        assert!(checked_folder(root, ".GIT").is_err());
        assert!(checked_folder(root, ".Git/x").is_err());
        assert!(checked_folder(root, "design/.git").is_err());
        assert_eq!(checked_folder(root, "docs/./design").unwrap(), root.join("docs/design"));
    }

    #[cfg(unix)]
    #[test]
    fn la_cartella_scelta_non_esce_dai_link_simbolici() {
        let base = std::env::temp_dir().join(format!("studio-design-link-{}", uuid::Uuid::new_v4()));
        let project = base.join("project");
        let outside = base.join("outside");
        std::fs::create_dir_all(project.join(".git")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(project.join(".git"), project.join("verso-git")).unwrap();
        std::os::unix::fs::symlink(&outside, project.join("verso-fuori")).unwrap();
        std::os::unix::fs::symlink(&project, project.join("verso-radice")).unwrap();
        assert!(checked_folder(&project, "verso-git").is_err());
        assert!(checked_folder(&project, "verso-fuori").is_err());
        assert!(checked_folder(&project, "verso-radice").is_err());
        assert!(checked_folder(&project, "nuova").is_ok());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn la_chiave_distingue_i_sottomoduli_e_non_cambia_per_i_repository_ordinari() {
        let base = std::env::temp_dir().join(format!("studio-design-key-{}", uuid::Uuid::new_v4()));
        let super_repo = base.join("super");
        let sub_source = base.join("sorgente");
        std::fs::create_dir_all(&super_repo).unwrap();
        std::fs::create_dir_all(&sub_source).unwrap();
        git_in(&super_repo, &["init", "-q", "-b", "main"]);
        git_in(&sub_source, &["init", "-q", "-b", "main"]);
        write_git_identity(&super_repo);
        write_git_identity(&sub_source);
        std::fs::write(super_repo.join("a.txt"), "a\n").unwrap();
        std::fs::write(sub_source.join("s.txt"), "s\n").unwrap();
        git_in(&super_repo, &["add", "a.txt"]);
        git_in(&sub_source, &["add", "s.txt"]);
        git_in(&super_repo, &["commit", "-q", "-m", "inizio"]);
        git_in(&sub_source, &["commit", "-q", "-m", "inizio"]);
        let source_url = sub_source.to_string_lossy().to_string();
        git_in(&super_repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &source_url, "m1"]);
        git_in(&super_repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &source_url, "m2"]);
        let m1 = project_key(&super_repo.join("m1"));
        let m2 = project_key(&super_repo.join("m2"));
        assert_ne!(m1, m2, "due sottomoduli fratelli non condividono la chiave");

        // Per un repository ordinario la chiave resta quella di prima:
        // SHA-256 della cartella principale (dirname del repository comune).
        let git = project_git(&super_repo).unwrap();
        let old_root = git.common_dir.parent().unwrap();
        let expected = format!("p-{}", &format!("{:x}", Sha256::digest(normalized(old_root).as_bytes()))[..16]);
        assert_eq!(project_key(&super_repo), expected);

        // Due repository con git-dir separato nella stessa cartella hanno
        // chiavi distinte.
        let sep_a = base.join("sep-a");
        let sep_b = base.join("sep-b");
        std::fs::create_dir_all(&sep_a).unwrap();
        std::fs::create_dir_all(&sep_b).unwrap();
        let git_a = base.join("git-a");
        let git_b = base.join("git-b");
        let sep_a_s = sep_a.to_string_lossy().to_string();
        let git_a_s = git_a.to_string_lossy().to_string();
        let sep_b_s = sep_b.to_string_lossy().to_string();
        let git_b_s = git_b.to_string_lossy().to_string();
        run_text(git_cmd(&base, None), &["init", "-q", "--separate-git-dir", &git_a_s, &sep_a_s]).unwrap();
        run_text(git_cmd(&base, None), &["init", "-q", "--separate-git-dir", &git_b_s, &sep_b_s]).unwrap();
        assert_ne!(project_key(&sep_a), project_key(&sep_b));

        let _ = std::fs::remove_dir_all(&base);
    }

    fn write_git_identity(dir: &Path) {
        git_in(dir, &["config", "user.name", "Utente"]);
        git_in(dir, &["config", "user.email", "utente@example.invalid"]);
    }

    fn import_design_commit(archive: &Archive, id: &str, label: &str, parent: Option<&str>) -> String {
        let manifest = format!("{{\"format\":\"openpaper-design\",\"name\":\"{label}\",\"pages\":[]}}\n");
        let message = format!("Versione {label}");
        let mut stream = format!(
            "commit {REF_PREFIX}{id}\ncommitter OMP Studio <s@x> 1700000000 +0000\ndata {}\n{}\n",
            message.len(),
            message
        );
        if let Some(parent) = parent {
            stream.push_str(&format!("from {parent}\n"));
        }
        stream.push_str(&format!(
            "M 100644 inline {MANIFEST}\ndata {}\n{}\n\ndone\n",
            manifest.len(),
            manifest
        ));
        run(in_archive(archive), &["fast-import", "--quiet", "--done", "--date-format=raw"], Some(stream.as_bytes())).unwrap();
        run_text(in_archive(archive), &["rev-parse", &format!("{REF_PREFIX}{id}")]).unwrap()
    }

    #[test]
    fn il_cambio_di_archivio_non_sovrascrive_una_versione_piu_recente() {
        let base = std::env::temp_dir().join(format!("studio-design-copy-{}", uuid::Uuid::new_v4()));
        let source_dir = base.join("source.git");
        let target_dir = base.join("target.git");
        std::fs::create_dir_all(&source_dir).unwrap();
        std::fs::create_dir_all(&target_dir).unwrap();
        for dir in [&source_dir, &target_dir] {
            run_text(git_cmd(&base, None), &["init", "--bare", "-q", &dir.to_string_lossy()]).unwrap();
        }
        let source = Archive { git_dir: source_dir, latest_dir: None };
        let target = Archive { git_dir: target_dir, latest_dir: None };

        // Avanzamento normale: la destinazione segue la sorgente.
        let ff1 = import_design_commit(&source, "ff", "ff1", None);
        copy_design_refs(&source, &target).unwrap();
        assert_eq!(commit_at(&target, &format!("{REF_PREFIX}ff")).as_deref(), Some(ff1.as_str()));
        let ff2 = import_design_commit(&source, "ff", "ff2", Some(&ff1));
        copy_design_refs(&source, &target).unwrap();
        assert_eq!(commit_at(&target, &format!("{REF_PREFIX}ff")).as_deref(), Some(ff2.as_str()));

        // Una versione salvata nella destinazione dopo la copia non si perde
        // tornando all'archivio vecchio che non la contiene.
        let v1 = import_design_commit(&source, "coda", "v1", None);
        copy_design_refs(&source, &target).unwrap();
        let v2 = import_design_commit(&target, "coda", "v2", Some(&v1));
        let v3 = import_design_commit(&source, "coda", "v3", Some(&v1));
        copy_design_refs(&source, &target).unwrap();
        assert_eq!(commit_at(&target, &format!("{REF_PREFIX}coda")).as_deref(), Some(v2.as_str()));
        let kept = run_text(in_archive(&target), &["for-each-ref", "--format=%(objectname)", "refs/studio/storage/design/coda"]).unwrap();
        assert!(kept.lines().any(|hash| hash.trim() == v3.as_str()), "la storia divergente resta raggiungibile: {kept}");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn i_salvataggi_vecchi_ritrovano_la_richiesta_dall_orario() {
        let dir = std::env::temp_dir().join(format!("studio-design-turns-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let row = |hash: &str, date: &str, session: &str| DesignVersion {
            hash: hash.into(), short: hash.into(), subject: String::new(), date: date.into(), tool: None,
            session_id: Some(session.into()), tool_call_id: None, turn: None, prompt: None, title: None, dropped: None, event: None,
        };
        let mut rows = vec![
            row("c", "2026-12-25T20:12:34Z", "chat"),
            row("b", "2026-12-25T20:09:17Z", "chat"),
            row("a", "2026-12-25T19:54:45Z", "chat"),
            row("z", "2026-12-25T19:54:45Z", "assente-qui"),
        ];
        let requests = |id: &str| (id == "chat").then(|| vec![
            ("2026-12-25T19:52:40".to_owned(), "m1".to_owned(), "prima".to_owned()),
            ("2026-12-25T20:09:17".to_owned(), "m2".to_owned(), "seconda".to_owned()),
        ]);
        recover_turns(&dir, &mut rows, requests);
        let turns: Vec<_> = rows.iter().map(|row| row.turn.as_deref()).collect();
        assert_eq!(turns, [Some("chat:m2"), Some("chat:m2"), Some("chat:m1"), None]);
        // Alla lettura dopo basta il file, che usa anche l'estensione.
        let mut again = vec![row("a", "2026-12-25T19:54:45Z", "chat")];
        recover_turns(&dir, &mut again, |_| panic!("la chat non si rilegge"));
        assert_eq!(again[0].prompt.as_deref(), Some("prima"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn gli_stili_comuni_contano_solo_per_le_tavole_interattive_che_li_usano() {
        let live = serde_json::json!({ "component": "Embed" });
        let still = serde_json::json!({ "component": "Frame" });
        let shared = serde_json::json!({ "css": "a{}", "boards": { "off": null, "old": { "js": "1" } } });
        assert_eq!(shared_styles(&shared, &live, "1"), Some(serde_json::json!(["a{}", ""])));
        assert_eq!(shared_styles(&shared, &live, "old"), Some(serde_json::json!(["", "1"])));
        assert_eq!(shared_styles(&shared, &live, "off"), None);
        assert_eq!(shared_styles(&shared, &still, "1"), None);
        assert_eq!(shared_styles(&serde_json::Value::Null, &live, "1"), None);
    }

    #[test]
    fn tavole_cambiate_per_id_e_per_nome() {
        let board = |id: &str, name: &str, digest: &str| BoardStamp { id: id.into(), name: name.into(), digest: digest.into() };
        let before = [board("1", "Chat", "a"), board("2", "Barre", "b"), board("3", "Tern", "c")];
        // «Chat» rinominata, «Barre» riscritta uguale con un altro id, «Tern» tolta.
        let after = [board("1", "Chat nuova", "x"), board("9", "Barre", "b"), board("4", "Contenuti", "d")];
        assert_eq!(
            board_changes(&before, &after),
            BoardChanges { added: vec!["Contenuti".into()], removed: vec!["Tern".into()], changed: vec!["Chat nuova".into()] }
        );
    }

    #[test]
    fn panoramica_storia_file_e_cambio_di_archivio() {
        let home = std::env::temp_dir().join(format!("studio-design-home-{}", uuid::Uuid::new_v4()));
        let project = std::env::temp_dir().join(format!("studio-design-proj-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&project).unwrap();
        std::env::set_var("OMP_STUDIO_DESIGN_TEST_HOME", &home);
        git_in(&project, &["init", "-q", "-b", "main"]);

        // Una versione nell'archivio di Studio, scritta come l'estensione (fast-import).
        let arc = archive(&project, true).unwrap().unwrap();
        let manifest = "{\"format\":\"openpaper-design\",\"name\":\"Coda\",\"pages\":[]}\n";
        let message = "Wrote “Coda”";
        let stream = format!(
            "commit {REF_PREFIX}coda\ncommitter OMP Studio <s@x> 1700000000 +0000\ndata {}\n{message}\nM 100644 inline {MANIFEST}\ndata {}\n{manifest}\nM 100644 inline pages/p-1.json\ndata 3\n{{}}\n\ndone\n",
            message.len(),
            manifest.len()
        );
        run(in_archive(&arc), &["fast-import", "--quiet", "--done", "--date-format=raw"], Some(stream.as_bytes())).unwrap();

        let view = overview(&project).unwrap();
        assert_eq!(view.storage.mode, "studio");
        assert_eq!(view.designs.len(), 1);
        assert_eq!(view.designs[0].name, "Coda");
        let versions = history(&project, "coda", 10).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].subject, "Wrote “Coda”");
        let read = files(&project, "coda", None).unwrap();
        assert_eq!(read.get(MANIFEST).map(String::as_str), Some(manifest));
        assert!(files(&project, "coda", Some("zzzz")).is_err());

        // Eventi dell'utente: stesso contenuto, storia piu' lunga, specifica protetta dalle corse.
        let rev = versions[0].hash.clone();
        let event = |kind: &str| serde_json::json!({ "kind": kind, "rev": rev });
        let approved = mark(&project, "coda", &event("approve"), None, None).unwrap();
        assert_eq!(history(&project, "coda", 10).unwrap()[0].event, Some(event("approve")));
        assert_eq!(files(&project, "coda", None).unwrap(), read);
        mark(&project, "coda", &event("spec"), Some("{\"a\":\"è\"}"), None).unwrap();
        assert!(mark(&project, "coda", &event("spec"), Some("{}"), None).is_err(), "la specifica era cambiata");
        assert_eq!(files(&project, "coda", None).unwrap().get(SPEC_FILE).map(String::as_str), Some("{\"a\":\"è\"}"));
        assert!(mark(&project, "coda", &event("altro"), None, None).is_err());
        assert!(claim(&project, "coda", "nessuna", None).is_err());

        // Segno di lavoro (SD-031): vale finche' non scade.
        let marker = |session: &str, expires: u64| serde_json::json!({ "designId": "coda", "sessionId": session, "turn": format!("{session}:m0"), "expires": expires });
        let markers = serde_json::json!([marker("viva", now_ms() + 60_000), marker("caduta", now_ms() - 1)]);
        std::fs::write(studio_dir(&project).unwrap().join("working.json"), markers.to_string()).unwrap();
        let working = overview(&project).unwrap().working;
        assert_eq!(working.len(), 1);
        assert_eq!((working[0].design_id.as_str(), working[0].session_id.as_str(), working[0].turn.as_str()), ("coda", "viva", "viva:m0"));
        let versions = history(&project, "coda", 10).unwrap();
        assert_eq!(versions[1].hash, approved);

        // Passaggio all'archivio del progetto: versioni portate, ultima versione nella cartella.
        let storage = set_storage(&project, "project", Some("design")).unwrap();
        assert_eq!(storage.folder.as_deref(), Some("design"));
        assert_eq!(git_in(&project, &["for-each-ref", "--format=%(refname)", "refs/studio"]), format!("{REF_PREFIX}coda"));
        assert_eq!(git_in(&project, &["branch", "--list"]), "");
        assert_eq!(std::fs::read_to_string(project.join("design/coda").join(MANIFEST)).unwrap(), manifest);
        assert_eq!(overview(&project).unwrap().designs[0].tip, versions[0].hash);
        assert!(set_storage(&project, "project", Some("../fuori")).is_err());

        // Un errore nella copia lascia attiva la configurazione precedente.
        let studio = studio_dir(&project).unwrap();
        let _ = std::fs::remove_dir_all(studio.join("versions.git"));
        std::fs::create_dir_all(studio.join("versions.git")).unwrap();
        std::fs::write(studio.join("versions.git").join("HEAD"), "rotto\n").unwrap();
        assert!(set_storage(&project, "studio", None).is_err());
        assert_eq!(read_storage(&project).mode, "project");
        assert_eq!(read_storage(&project).folder.as_deref(), Some("design"));

        std::env::remove_var("OMP_STUDIO_DESIGN_TEST_HOME");
        let _ = std::fs::remove_dir_all(&home);
        let _ = std::fs::remove_dir_all(&project);
    }
}
