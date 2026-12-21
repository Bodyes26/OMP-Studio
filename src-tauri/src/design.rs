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
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use tauri::{Emitter, Manager};

pub(crate) const REF_PREFIX: &str = "refs/studio/design/";
const MANIFEST: &str = "openpaper.json";
const PAGES_DIR: &str = "pages";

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
        && (path == MANIFEST || path == "tokens.json" || path == "comments.json" || path.starts_with("pages/"))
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

/// Repository del progetto: cartella di lavoro e repository comune (le
/// corsie condividono il secondo).
struct ProjectGit {
    worktree: PathBuf,
    common_dir: PathBuf,
}

fn project_git(project: &Path) -> Option<ProjectGit> {
    let out = run_text(git_cmd(project, None), &["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]).ok()?;
    let mut lines = out.lines();
    let worktree = PathBuf::from(lines.next()?.trim());
    let common_dir = PathBuf::from(lines.next()?.trim());
    Some(ProjectGit { worktree, common_dir })
}

/// Percorso confrontabile fra estensione (Node) e Studio (Rust): barre in
/// avanti, senza il prefisso `\\?\` di Windows, minuscolo.
fn normalized(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    text.strip_prefix("//?/").unwrap_or(&text).trim_end_matches('/').to_lowercase()
}

/// Chiave del progetto: `p-` + 16 cifre di SHA-256 della cartella principale.
fn project_key(project: &Path) -> String {
    let root = match project_git(project) {
        Some(git) => git.common_dir.parent().map(Path::to_path_buf).unwrap_or(git.common_dir),
        None => std::fs::canonicalize(project).unwrap_or_else(|_| project.to_path_buf()),
    };
    let digest = Sha256::digest(normalized(&root).as_bytes());
    format!("p-{}", &format!("{digest:x}")[..16])
}

/// Cartella di Studio Design per il progetto (configurazione, archivio C, render).
pub(crate) fn studio_dir(project: &Path) -> Option<PathBuf> {
    Some(studio_home()?.join("design").join(project_key(project)))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesignStorage {
    /// `studio` o `project`.
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

fn read_storage(project: &Path) -> DesignStorage {
    let fallback = DesignStorage { mode: "studio".into(), folder: None };
    let Some(dir) = studio_dir(project) else { return fallback };
    let Ok(text) = std::fs::read_to_string(dir.join("config.json")) else { return fallback };
    match serde_json::from_str::<DesignStorage>(&text) {
        Ok(cfg) if cfg.mode == "project" && cfg.folder.as_deref().is_some_and(|f| !f.trim().is_empty()) => cfg,
        _ => fallback,
    }
}

/// Cartella scelta dentro il progetto: relativa, senza uscire, mai dentro `.git`.
fn checked_folder(worktree: &Path, folder: &str) -> Result<PathBuf, String> {
    let rel = folder.trim().replace('\\', "/");
    let bad = rel.is_empty()
        || rel.starts_with('/')
        || rel.contains(':')
        || rel.split('/').any(|part| part == ".." )
        || rel.split('/').next() == Some(".git");
    if bad {
        return Err(crate::tr!(
            format!("\"{folder}\" non è una cartella dentro il progetto."),
            format!("\"{folder}\" isn't a folder inside the project.")
        ));
    }
    Ok(worktree.join(rel.trim_matches('/')))
}

/// Dove stanno le versioni di questo progetto.
pub(crate) struct Archive {
    pub git_dir: PathBuf,
    /// Solo in modalita' `project`: cartella con l'ultima versione dei design.
    pub latest_dir: Option<PathBuf>,
}

/// L'archivio del progetto. `create`: inizializza il repository nudo di Studio
/// se manca (scrittura); senza, un archivio mai usato e' `None`.
pub(crate) fn archive(project: &Path, create: bool) -> Result<Option<Archive>, String> {
    let storage = read_storage(project);
    if storage.mode == "project" {
        let git = project_git(project).ok_or_else(|| {
            crate::tr!(
                "Il progetto è impostato per tenere le versioni nel suo repository, ma non ha Git.",
                "This project keeps design versions in its Git repository, but it has none."
            )
            .to_string()
        })?;
        let latest = checked_folder(&git.worktree, storage.folder.as_deref().unwrap_or(""))?;
        return Ok(Some(Archive { git_dir: git.common_dir, latest_dir: Some(latest) }));
    }
    let dir = studio_dir(project).ok_or("Cannot find Studio's data folder")?;
    let git_dir = dir.join("versions.git");
    if !git_dir.join("HEAD").is_file() {
        if !create {
            return Ok(None);
        }
        std::fs::create_dir_all(&git_dir).map_err(|e| e.to_string())?;
        run(git_cmd(&dir, None), &["init", "--bare", "-q", &git_dir.to_string_lossy()], None)?;
    }
    Ok(Some(Archive { git_dir, latest_dir: None }))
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
    for rel in ["tokens.json", "comments.json"] {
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
}

fn overview(project: &Path) -> Result<DesignOverview, String> {
    let storage = read_storage(project);
    let Some(archive) = archive(project, false)? else {
        return Ok(DesignOverview { storage, designs: Vec::new() });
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
    Ok(DesignOverview { storage, designs })
}

fn history(project: &Path, id: &str, limit: u32) -> Result<Vec<DesignVersion>, String> {
    if !valid_design_id(id) {
        return Err(format!("Invalid design id: {id}"));
    }
    let Some(archive) = archive(project, false)? else { return Ok(Vec::new()) };
    let format = "%H%x1f%h%x1f%s%x1f%cI%x1f%(trailers:key=Studio-Tool,valueonly,separator=)%x1f%(trailers:key=Studio-Session,valueonly,separator=)%x1f%(trailers:key=Studio-Tool-Call,valueonly,separator=)%x1e";
    let reference = format!("{REF_PREFIX}{id}");
    let out = run_text(in_archive(&archive), &["log", &format!("--max-count={}", limit.clamp(1, 500)), &format!("--format={format}"), &reference])?;
    let opt = |s: Option<&str>| s.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
    Ok(out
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
            })
        })
        .collect())
}

fn files(project: &Path, id: &str, rev: Option<&str>) -> Result<BTreeMap<String, String>, String> {
    if !valid_design_id(id) {
        return Err(format!("Invalid design id: {id}"));
    }
    let archive = archive(project, false)?.ok_or("No design versions in this project yet")?;
    let reference = format!("{REF_PREFIX}{id}");
    let tip = run_text(in_archive(&archive), &["rev-parse", "--verify", "-q", &format!("{reference}^{{commit}}")])?;
    let target = match rev {
        None => tip,
        Some(rev) => {
            if !is_hash(rev) {
                return Err(format!("Invalid version: {rev}"));
            }
            let full = run_text(in_archive(&archive), &["rev-parse", "--verify", "-q", &format!("{rev}^{{commit}}")])?;
            // Solo versioni di questo design.
            run(in_archive(&archive), &["merge-base", "--is-ancestor", &full, &tip], None)
                .map_err(|_| format!("Version {rev} isn't in the history of {id}"))?;
            full
        }
    };
    files_at(&archive, &target)
}

/// Cambia la posizione dell'archivio e porta con se' le versioni gia' salvate.
fn set_storage(project: &Path, mode: &str, folder: Option<&str>) -> Result<DesignStorage, String> {
    let next = match mode {
        "studio" => DesignStorage { mode: "studio".into(), folder: None },
        "project" => {
            let git = project_git(project).ok_or_else(|| {
                crate::tr!("Serve un repository Git nel progetto.", "The project needs a Git repository.").to_string()
            })?;
            let folder = folder.unwrap_or("").trim().replace('\\', "/");
            let dir = checked_folder(&git.worktree, &folder)?;
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            DesignStorage { mode: "project".into(), folder: Some(folder.trim_matches('/').to_owned()) }
        }
        _ => return Err(format!("Unknown storage mode: {mode}")),
    };
    let previous = archive(project, false)?;
    let dir = studio_dir(project).ok_or("Cannot find Studio's data folder")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(&next).map_err(|e| e.to_string())? + "\n";
    crate::fs_atomic::atomic_write(&dir.join("config.json"), json.as_bytes()).map_err(|e| e.to_string())?;
    let target = archive(project, true)?.ok_or("Cannot open the design archive")?;
    // Le versioni gia' salvate seguono l'archivio: si copiano i riferimenti
    // (gli oggetti arrivano con loro), nessun commit nuovo.
    if let Some(previous) = previous.filter(|p| p.git_dir != target.git_dir) {
        let source = previous.git_dir.to_string_lossy().to_string();
        let spec = format!("+{REF_PREFIX}*:{REF_PREFIX}*");
        run(in_archive(&target), &["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", &source, &spec], None)?;
    }
    for (id, tip) in design_tips(&target)? {
        materialize_latest(&target, &id, &tip)?;
    }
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
    blocking(move || history(Path::new(&project_path), &design_id, limit.unwrap_or(200))).await
}

#[tauri::command]
pub async fn design_files(project_path: String, design_id: String, rev: Option<String>) -> Result<BTreeMap<String, String>, String> {
    blocking(move || files(Path::new(&project_path), &design_id, rev.as_deref())).await
}

#[tauri::command]
pub async fn design_storage_set(project_path: String, mode: String, folder: Option<String>) -> Result<DesignStorage, String> {
    blocking(move || set_storage(Path::new(&project_path), &mode, folder.as_deref())).await
}

/// Cosa mostra una finestra staccata di Studio Design (SD-014).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignWindowArgs {
    pub project_path: String,
    pub machine: Option<String>,
    pub design_id: Option<String>,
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

        // Passaggio all'archivio del progetto: versioni portate, ultima versione nella cartella.
        let storage = set_storage(&project, "project", Some("design")).unwrap();
        assert_eq!(storage.folder.as_deref(), Some("design"));
        assert_eq!(git_in(&project, &["for-each-ref", "--format=%(refname)", "refs/studio"]), format!("{REF_PREFIX}coda"));
        assert_eq!(git_in(&project, &["branch", "--list"]), "");
        assert_eq!(std::fs::read_to_string(project.join("design/coda").join(MANIFEST)).unwrap(), manifest);
        assert_eq!(overview(&project).unwrap().designs[0].tip, versions[0].hash);
        assert!(set_storage(&project, "project", Some("../fuori")).is_err());

        std::env::remove_var("OMP_STUDIO_DESIGN_TEST_HOME");
        let _ = std::fs::remove_dir_all(&home);
        let _ = std::fs::remove_dir_all(&project);
    }
}
