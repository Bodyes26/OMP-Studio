use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tauri::command;
use tauri::ipc::Response;

pub mod symbol_usages;

pub mod browse;
pub use browse::*;
pub mod tasks;
pub use tasks::*;
pub mod relink;
pub mod worktrees;
pub use worktrees::*;

#[derive(Serialize, Deserialize)]
pub struct Dirent {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Serialize, Deserialize)]
pub struct FileContent {
    pub content: String,
}

#[derive(Serialize, Deserialize)]
pub struct GitHeadContent {
    pub content: String,
    pub exists: bool,
}

#[derive(Serialize, Deserialize)]
pub struct FileGitStatus {
    pub statuses: HashMap<String, String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct FileSearchResult {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub score: i64,
    pub name_indices: Vec<usize>,
    pub path_indices: Vec<usize>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectContentMatch {
    pub path: String,
    pub line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<usize>,
    pub matched_text: String,
    pub excerpt: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectContentSearchResult {
    pub literal: String,
    pub matches: Vec<ProjectContentMatch>,
    pub omitted: usize,
}

impl ProjectContentSearchResult {
    pub fn empty() -> Self {
        Self {
            literal: String::new(),
            matches: Vec::new(),
            omitted: 0,
        }
    }
}

pub const IGNORED_SEARCH_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "bin",
    "obj",
    ".vs",
    "packages",
    "target",
    ".idea",
    ".svelte-kit",
    ".next",
    ".nuxt",
    "dist",
    "build",
    ".cache",
];

fn fuzzy_match_str(target: &str, query: &str) -> Option<(i64, Vec<usize>)> {
    if query.is_empty() {
        return Some((0, Vec::new()));
    }
    let orig_target: Vec<char> = target.chars().collect();
    if orig_target.is_empty() {
        return None;
    }

    // Mappa ogni carattere minuscolo all'indice del carattere originale in orig_target.
    // Alcuni caratteri Unicode (es. 'İ') si espandono in piu' caratteri minuscoli ('i' + '\u{0307}').
    let mut target_lower: Vec<char> = Vec::new();
    let mut lower_to_orig: Vec<usize> = Vec::new();
    for (orig_idx, &c) in orig_target.iter().enumerate() {
        for lc in c.to_lowercase() {
            target_lower.push(lc);
            lower_to_orig.push(orig_idx);
        }
    }

    let query_lower: Vec<char> = query.chars().flat_map(|c| c.to_lowercase()).collect();
    if query_lower.is_empty() {
        return Some((0, Vec::new()));
    }

    if query_lower.len() > target_lower.len() {
        return None;
    }

    #[allow(clippy::too_many_arguments)]
    fn find_best(
        target_lower: &[char],
        orig_target: &[char],
        lower_to_orig: &[usize],
        query: &[char],
        t_idx: usize,
        q_idx: usize,
        prev_matched_idx: Option<usize>,
        current_indices: &mut Vec<usize>,
        current_score: i64,
        best_score: &mut Option<(i64, Vec<usize>)>,
        calls: &mut usize,
    ) {
        *calls += 1;
        if *calls > 1000 {
            return;
        }

        if q_idx == query.len() {
            let is_better = match best_score {
                Some((score, _)) => current_score > *score,
                None => true,
            };
            if is_better {
                // Rimappa gli indici della sequenza minuscola sugli indici originali e deduplica
                let mut orig_indices = Vec::with_capacity(current_indices.len());
                for &idx in current_indices.iter() {
                    let orig_i = lower_to_orig[idx];
                    if orig_indices.last() != Some(&orig_i) {
                        orig_indices.push(orig_i);
                    }
                }
                *best_score = Some((current_score, orig_indices));
            }
            return;
        }

        let q_char = query[q_idx];
        let remaining_q = query.len() - q_idx;
        let remaining_t = target_lower.len() - t_idx;
        if remaining_t < remaining_q {
            return;
        }

        for i in t_idx..=target_lower.len() - remaining_q {
            if target_lower[i] == q_char {
                let mut match_score = 10i64;

                if let Some(prev) = prev_matched_idx {
                    if i == prev + 1 {
                        match_score += 20;
                    } else {
                        let dist = (i - prev - 1) as i64;
                        match_score -= dist.min(10);
                    }
                }

                if i == 0 {
                    match_score += 35;
                } else {
                    let prev_char = target_lower[i - 1];
                    let orig_idx = lower_to_orig[i];

                    if prev_char == '/'
                        || prev_char == '\\'
                        || prev_char == '.'
                        || prev_char == '_'
                        || prev_char == '-'
                        || prev_char == ' '
                    {
                        match_score += 25;
                    } else if orig_idx > 0 && orig_idx < orig_target.len() {
                        let orig_prev = orig_target[orig_idx - 1];
                        let orig_curr = orig_target[orig_idx];

                        if orig_prev.is_lowercase() && orig_curr.is_uppercase() {
                            match_score += 20;
                        }
                    }
                }

                current_indices.push(i);
                find_best(
                    target_lower,
                    orig_target,
                    lower_to_orig,
                    query,
                    i + 1,
                    q_idx + 1,
                    Some(i),
                    current_indices,
                    current_score + match_score,
                    best_score,
                    calls,
                );
                current_indices.pop();

                if *calls > 1000 {
                    break;
                }
            }
        }
    }

    let mut best_score = None;
    let mut current_indices = Vec::new();
    let mut calls = 0;

    find_best(
        &target_lower,
        &orig_target,
        &lower_to_orig,
        &query_lower,
        0,
        0,
        None,
        &mut current_indices,
        0,
        &mut best_score,
        &mut calls,
    );

    best_score
}

/// Errore di un comando che non ha concluso il proprio `spawn_blocking`. Il
/// testo arriva all'utente: `operation` resta un identificatore ASCII stabile.
fn task_error(operation: &str, error: impl std::fmt::Display) -> String {
    crate::tr!(
        format!("Operazione {operation} interrotta: {error}"),
        format!("Operation {operation} interrupted: {error}")
    )
}

fn resolve_path(project_path: &str, rel_path: &str) -> Result<PathBuf, String> {
    #[cfg(not(target_os = "windows"))]
    let clean_project_path = project_path.replace('\\', "/");
    #[cfg(target_os = "windows")]
    let clean_project_path = project_path.to_string();

    let clean_rel_path = rel_path.replace('\\', "/");

    let base = Path::new(&clean_project_path).canonicalize().map_err(|e| {
        crate::tr!(
            format!(
                "Radice del progetto non valida ({}): {}",
                clean_project_path, e
            ),
            format!("Invalid project root ({}): {}", clean_project_path, e)
        )
    })?;
    if clean_rel_path.contains('\0') {
        return Err(crate::tr!(
            "Il percorso relativo contiene caratteri non ammessi",
            "The relative path contains disallowed characters"
        )
        .to_string());
    }
    #[cfg(target_os = "windows")]
    if clean_rel_path.contains(':') {
        return Err(crate::tr!(
            "Il percorso relativo contiene caratteri non ammessi",
            "The relative path contains disallowed characters"
        )
        .to_string());
    }

    let target = if clean_rel_path.is_empty() {
        base.clone()
    } else {
        base.join(&clean_rel_path)
    };

    let resolved = match target.canonicalize() {
        Ok(path) => path,
        Err(_) => {
            let parent = target.parent().ok_or(crate::tr!(
                "Percorso senza cartella padre",
                "Path without a parent folder"
            ))?;
            let name = target.file_name().ok_or(crate::tr!(
                "Percorso senza nome file",
                "Path without a file name"
            ))?;
            parent
                .canonicalize()
                .map_err(|e| {
                    crate::tr!(
                        format!("Cartella di destinazione non valida: {}", e),
                        format!("Invalid destination folder: {}", e)
                    )
                })?
                .join(name)
        }
    };

    if !resolved.starts_with(&base) {
        return Err(crate::tr!(
            "Il percorso esce dalla cartella del progetto",
            "The path leaves the project folder"
        )
        .to_string());
    }

    Ok(resolved)
}
/// Valida un singolo nome base (file o cartella).
/// Rifiuta stringhe vuote, '.' o '..', separatori di percorso e byte NUL.
/// Su Windows rifiuta inoltre i due punti ':' per impedire prefissi drive (es. 'C:') e stream NTFS.
pub(crate) fn validate_basename(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(crate::tr!("Il nome non puo' essere vuoto", "The name cannot be empty").to_string());
    }
    if name == "." || name == ".." || trimmed == "." || trimmed == ".." {
        return Err(crate::tr!(
            "Nome non valido: '.' e '..' non sono ammessi",
            "Invalid name: '.' and '..' are not allowed"
        )
        .to_string());
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err(crate::tr!(
            "Il nome non puo' contenere separatori di percorso o caratteri nulli",
            "The name cannot contain path separators or null characters"
        )
        .to_string());
    }
    #[cfg(target_os = "windows")]
    if name.contains(':') {
        return Err(crate::tr!(
            "Il nome non puo' contenere due punti o prefissi drive",
            "The name cannot contain colons or drive prefixes"
        )
        .to_string());
    }
    let mut components = Path::new(name).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(comp)), None) if comp == name => {}
        _ => {
            return Err(crate::tr!(
                "Nome non valido: deve essere un singolo componente normale",
                "Invalid name: it must be a single normal component"
            )
            .to_string());
        }
    }
    Ok(name)
}

/// Risolve e canonizza la radice del progetto, garantendo che esista e sia valida.
pub(crate) fn canonical_project_base(project_path: &str) -> Result<PathBuf, String> {
    #[cfg(not(target_os = "windows"))]
    let clean_project_path = project_path.replace('\\', "/");
    #[cfg(target_os = "windows")]
    let clean_project_path = project_path.to_string();

    if clean_project_path.trim().is_empty() {
        return Err(crate::tr!("Percorso del progetto non specificato", "Project path not specified")
            .to_string());
    }

    Path::new(&clean_project_path).canonicalize().map_err(|e| {
        crate::tr!(
            format!(
                "Radice del progetto non valida ({}): {}",
                clean_project_path, e
            ),
            format!("Invalid project root ({}): {}", clean_project_path, e)
        )
    })
}

/// Risolve e canonizza la cartella genitore rispetto alla base del progetto,
/// assicurando che non esca dai confini della radice.
pub(crate) fn resolve_parent_dir(base: &Path, parent_rel: &str) -> Result<PathBuf, String> {
    if parent_rel.contains('\0') {
        return Err(crate::tr!(
            "Percorso relativo non valido: contiene caratteri non ammessi",
            "Invalid relative path: it contains disallowed characters"
        )
        .to_string());
    }
    #[cfg(target_os = "windows")]
    if parent_rel.contains(':') {
        return Err(crate::tr!(
            "Percorso relativo non valido: contiene caratteri non ammessi",
            "Invalid relative path: it contains disallowed characters"
        )
        .to_string());
    }
    let clean_parent = parent_rel.replace('\\', "/");
    let clean_parent = clean_parent.trim_matches('/');

    let target = if clean_parent.is_empty() || clean_parent == "." {
        base.to_path_buf()
    } else {
        for comp in Path::new(clean_parent).components() {
            match comp {
                Component::Normal(_) | Component::CurDir | Component::ParentDir => {}
                _ => {
                    return Err(crate::tr!(
                        "Percorso relativo non valido: contiene radici o prefissi",
                        "Invalid relative path: it contains roots or prefixes"
                    )
                    .to_string())
                }
            }
        }
        base.join(clean_parent)
    };

    let canonical = target.canonicalize().map_err(|e| {
        crate::tr!(
            format!("Cartella genitore non valida o inesistente: {}", e),
            format!("Invalid or missing parent folder: {}", e)
        )
    })?;

    if !canonical.starts_with(base) {
        return Err(crate::tr!(
            "Il percorso esce dalla cartella del progetto",
            "The path leaves the project folder"
        )
        .to_string());
    }

    if !canonical.is_dir() {
        return Err(crate::tr!(
            "Il percorso genitore non e' una cartella",
            "The parent path is not a folder"
        )
        .to_string());
    }

    Ok(canonical)
}

/// Suddivide un percorso relativo di un elemento esistente in (parent_rel_norm, leaf_name).
/// Rifiuta operazioni sulla radice del progetto.
pub(crate) fn split_rel_path(rel: &str) -> Result<(String, String), String> {
    if rel.contains('\0') {
        return Err(crate::tr!(
            "Percorso non valido: contiene caratteri non ammessi",
            "Invalid path: it contains disallowed characters"
        )
        .to_string());
    }
    #[cfg(target_os = "windows")]
    if rel.contains(':') {
        return Err(crate::tr!(
            "Percorso non valido: contiene caratteri non ammessi",
            "Invalid path: it contains disallowed characters"
        )
        .to_string());
    }
    let clean = rel.replace('\\', "/");
    let clean = clean.trim_matches('/');
    if clean.is_empty() || clean == "." {
        return Err(crate::tr!(
            "Operazione non consentita sulla radice del progetto",
            "Operation not allowed on the project root"
        )
        .to_string());
    }

    let parts: Vec<&str> = clean.split('/').filter(|s| !s.is_empty()).collect();

    let leaf = parts.last().unwrap();
    validate_basename(leaf)?;

    let parent_parts = &parts[..parts.len() - 1];
    let parent_rel = parent_parts.join("/");
    Ok((parent_rel, leaf.to_string()))
}

/// Risolve un elemento esistente senza seguire symlink/junction sull'ultimo segmento (leaf),
/// in modo che operazioni di rinomina o cestinazione agiscano sul link stesso e non sulla destinazione.
pub(crate) fn resolve_existing_entry(
    project_path: &str,
    rel: &str,
) -> Result<(PathBuf, String, String, bool), String> {
    let base = canonical_project_base(project_path)?;
    let (parent_rel, leaf_name) = split_rel_path(rel)?;
    let parent_dir = resolve_parent_dir(&base, &parent_rel)?;
    let entry_path = parent_dir.join(&leaf_name);

    if !entry_path.starts_with(&base) || entry_path.parent() != Some(&parent_dir) {
        return Err(crate::tr!(
            "Il percorso esce dalla cartella del progetto",
            "The path leaves the project folder"
        )
        .to_string());
    }

    // Leaf non seguito: verifichiamo l'esistenza dell'entry con symlink_metadata
    let _meta = fs::symlink_metadata(&entry_path).map_err(|e| {
        crate::tr!(
            format!("Elemento '{}' non trovato: {}", rel, e),
            format!("Item '{}' not found: {}", rel, e)
        )
    })?;

    let is_dir = entry_path.is_dir();

    Ok((entry_path, parent_rel, leaf_name, is_dir))
}

/// Risolve la destinazione per un nuovo elemento (file o directory),
/// validando che il genitore sia dentro la radice e che non ci siano collisioni.
pub(crate) fn resolve_new_destination(
    project_path: &str,
    parent_rel: &str,
    name: &str,
) -> Result<(PathBuf, String, String), String> {
    let base = canonical_project_base(project_path)?;
    validate_basename(name)?;

    let clean_parent = parent_rel.replace('\\', "/");
    let clean_parent = clean_parent.trim_matches('/').to_string();

    let parent_dir = resolve_parent_dir(&base, &clean_parent)?;
    let dest_path = parent_dir.join(name);

    if !dest_path.starts_with(&base) || dest_path.parent() != Some(&parent_dir) {
        return Err(crate::tr!(
            "La destinazione esce dalla cartella del progetto",
            "The destination leaves the project folder"
        )
        .to_string());
    }

    // Collision check: rifiuta se esiste gia' file, cartella, symlink o junction
    if fs::symlink_metadata(&dest_path).is_ok() {
        return Err(crate::tr!(
            format!("Un elemento con il nome '{}' esiste gia'", name),
            format!("An item named '{}' already exists", name)
        ));
    }

    Ok((dest_path, clean_parent, name.to_string()))
}

#[command]
pub async fn path_create_file(
    project_path: String,
    parent_rel: String,
    name: String,
) -> Result<Dirent, String> {
    if crate::automations::is_project_locked(&project_path, None) {
        return Err(crate::tr!(
            format!(
                "Impossibile creare il file: il progetto '{}' e' occupato da un'automazione attiva (AUT-042)",
                project_path
            ),
            format!(
                "Cannot create the file: project '{}' is busy with a running automation (AUT-042)",
                project_path
            )
        ));
    }
    tokio::task::spawn_blocking(move || {
        let (dest_path, parent_norm, file_name) =
            resolve_new_destination(&project_path, &parent_rel, &name)?;

        let file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&dest_path)
            .map_err(|e| {
                crate::tr!(
                    format!("Impossibile creare il file '{}': {}", name, e),
                    format!("Cannot create the file '{}': {}", name, e)
                )
            })?;

        drop(file);

        let rel_path = if parent_norm.is_empty() {
            file_name.clone()
        } else {
            format!("{}/{}", parent_norm, file_name)
        };

        Ok(Dirent {
            name: file_name,
            path: rel_path,
            is_dir: false,
        })
    })
    .await
    .map_err(|e| task_error("path_create_file", e))?
}

#[command]
pub async fn path_create_directory(
    project_path: String,
    parent_rel: String,
    name: String,
) -> Result<Dirent, String> {
    if crate::automations::is_project_locked(&project_path, None) {
        return Err(crate::tr!(
            format!(
                "Impossibile creare la cartella: il progetto '{}' e' occupato da un'automazione attiva (AUT-042)",
                project_path
            ),
            format!(
                "Cannot create the folder: project '{}' is busy with a running automation (AUT-042)",
                project_path
            )
        ));
    }
    tokio::task::spawn_blocking(move || {
        let (dest_path, parent_norm, dir_name) =
            resolve_new_destination(&project_path, &parent_rel, &name)?;

        fs::create_dir(&dest_path).map_err(|e| {
            crate::tr!(
                format!("Impossibile creare la cartella '{}': {}", name, e),
                format!("Cannot create the folder '{}': {}", name, e)
            )
        })?;

        let rel_path = if parent_norm.is_empty() {
            dir_name.clone()
        } else {
            format!("{}/{}", parent_norm, dir_name)
        };

        Ok(Dirent {
            name: dir_name,
            path: rel_path,
            is_dir: true,
        })
    })
    .await
    .map_err(|e| task_error("path_create_directory", e))?
}

/// Contatore dei nomi temporanei della rinomina in due passi: il pid da solo
/// non basta se due rinomine convivono nello stesso processo.
static RENAME_TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Vero quando i due percorsi indicano lo stesso elemento sul disco. Serve a
/// distinguere `foo` -> `Foo` su filesystem case-insensitive, dove la
/// destinazione "esiste" solo perche' e' la sorgente, da una collisione reale
/// con un elemento diverso.
#[cfg(unix)]
fn is_same_entry(old_path: &Path, new_path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;

    // symlink_metadata e non metadata: il leaf non va seguito, altrimenti un
    // link e il suo bersaglio sembrerebbero lo stesso elemento.
    match (
        fs::symlink_metadata(old_path),
        fs::symlink_metadata(new_path),
    ) {
        (Ok(old_meta), Ok(new_meta)) => {
            old_meta.dev() == new_meta.dev() && old_meta.ino() == new_meta.ino()
        }
        _ => false,
    }
}

/// Windows non espone dev/ino sulla `Metadata` stabile. NTFS e' comunque
/// case-insensitive, quindi due nomi che differiscono solo per il case e che
/// risolvono entrambi a un elemento esistente sono lo stesso elemento.
#[cfg(not(unix))]
fn is_same_entry(old_path: &Path, new_path: &Path) -> bool {
    match (old_path.file_name(), new_path.file_name()) {
        (Some(old_name), Some(new_name)) => {
            let old_str = old_name.to_string_lossy();
            let new_str = new_name.to_string_lossy();
            (old_str.eq_ignore_ascii_case(&new_str)
                || old_str.to_lowercase() == new_str.to_lowercase())
                && fs::symlink_metadata(new_path).is_ok()
        }
        _ => false,
    }
}

/// Rinomina in due passi per il caso "stesso elemento, solo case diverso":
/// un rename diretto verso un percorso che risolve alla sorgente puo' essere
/// trattato come no-op e lasciare sul disco il nome vecchio. Passiamo da un
/// nome temporaneo unico nella stessa directory (un rename tra directory
/// diverse non sarebbe atomico) e, se il secondo passo fallisce, riportiamo
/// l'elemento al nome originale: nessun temporaneo resta sul disco.
fn rename_via_temp(old_path: &Path, new_path: &Path) -> io::Result<()> {
    let parent = old_path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "percorso senza directory"))?;

    let temp_path = loop {
        let counter = RENAME_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".omp-rename.{}.{}", std::process::id(), counter));
        if fs::symlink_metadata(&candidate).is_err() {
            break candidate;
        }
    };

    fs::rename(old_path, &temp_path)?;
    if let Err(error) = fs::rename(&temp_path, new_path) {
        // Ripristino: il nome di partenza e' preferibile a un elemento orfano
        // sotto un nome temporaneo.
        let _ = fs::rename(&temp_path, old_path);
        return Err(error);
    }

    Ok(())
}

#[command]
pub async fn path_rename(
    project_path: String,
    rel: String,
    new_name: String,
) -> Result<Dirent, String> {
    if crate::automations::is_project_locked(&project_path, None) {
        return Err(crate::tr!(
            format!(
                "Impossibile rinominare l'elemento: il progetto '{}' e' occupato da un'automazione attiva (AUT-042)",
                project_path
            ),
            format!(
                "Cannot rename the item: project '{}' is busy with a running automation (AUT-042)",
                project_path
            )
        ));
    }
    tokio::task::spawn_blocking(move || {
        validate_basename(&new_name)?;
        let (old_path, parent_rel, old_name, is_dir) = resolve_existing_entry(&project_path, &rel)?;

        if new_name == old_name {
            let rel_path = if parent_rel.is_empty() {
                new_name.clone()
            } else {
                format!("{}/{}", parent_rel, new_name)
            };
            return Ok(Dirent {
                name: new_name,
                path: rel_path,
                is_dir,
            });
        }

        let parent_dir = old_path.parent().ok_or(crate::tr!(
            "Cartella genitore non trovata",
            "Parent folder not found"
        ))?;
        let new_path = parent_dir.join(&new_name);

        let base = canonical_project_base(&project_path)?;
        if !new_path.starts_with(&base) || new_path.parent() != Some(parent_dir) {
            return Err(crate::tr!(
                "La destinazione della rinomina esce dalla cartella consentita",
                "The rename destination leaves the allowed folder"
            )
            .to_string());
        }

        // Su un filesystem case-insensitive (APFS, NTFS) il percorso di
        // destinazione risolve alla sorgente: la collisione e' apparente e la
        // rinomina richiesta e' proprio quella. Il confronto e' sull'identita'
        // dell'elemento, non sul nome, cosi' una collisione vera con un file
        // diverso continua a essere rifiutata.
        let is_case_only_rename = is_same_entry(&old_path, &new_path);

        if !is_case_only_rename && fs::symlink_metadata(&new_path).is_ok() {
            return Err(crate::tr!(
                format!("Un elemento con il nome '{}' esiste gia'", new_name),
                format!("An item named '{}' already exists", new_name)
            ));
        }

        let outcome = if is_case_only_rename {
            rename_via_temp(&old_path, &new_path)
        } else {
            fs::rename(&old_path, &new_path)
        };

        outcome.map_err(|e| {
            crate::tr!(
                format!(
                    "Impossibile rinominare '{}' in '{}': {}",
                    old_name, new_name, e
                ),
                format!("Cannot rename '{}' to '{}': {}", old_name, new_name, e)
            )
        })?;

        let rel_path = if parent_rel.is_empty() {
            new_name.clone()
        } else {
            format!("{}/{}", parent_rel, new_name)
        };

        Ok(Dirent {
            name: new_name,
            path: rel_path,
            is_dir,
        })
    })
    .await
    .map_err(|e| task_error("path_rename", e))?
}

#[command]
pub async fn path_trash(project_path: String, rel: String) -> Result<(), String> {
    if crate::automations::is_project_locked(&project_path, None) {
        return Err(crate::tr!(
            format!(
                "Impossibile eliminare l'elemento: il progetto '{}' e' occupato da un'automazione attiva (AUT-042)",
                project_path
            ),
            format!(
                "Cannot delete the item: project '{}' is busy with a running automation (AUT-042)",
                project_path
            )
        ));
    }
    tokio::task::spawn_blocking(move || {
        let (target_path, _, _, _) = resolve_existing_entry(&project_path, &rel)?;
        trash::delete(&target_path).map_err(|e| {
            crate::tr!(
                format!("Impossibile spostare nel cestino '{}': {}", rel, e),
                format!("Cannot move '{}' to the trash: {}", rel, e)
            )
        })?;
        Ok(())
    })
    .await
    .map_err(|e| task_error("path_trash", e))?
}

#[command]
pub async fn tree_read(project_path: String, rel: String) -> Result<Vec<Dirent>, String> {
    tokio::task::spawn_blocking(move || {
        let target = resolve_path(&project_path, &rel)?;

        let mut entries = Vec::new();
        let dir = fs::read_dir(&target).map_err(|e| e.to_string())?;

        for entry in dir.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let is_dir = path.is_dir();

            let rel_p = if rel.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", rel, name)
            };

            entries.push(Dirent {
                name,
                path: rel_p,
                is_dir,
            });
        }

        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });

        Ok(entries)
    })
    .await
    .map_err(|e| task_error("tree_read", e))?
}

#[command]
pub async fn project_files_list(
    project_path: String,
    limit: Option<usize>,
) -> Result<Vec<String>, String> {
    // La visita del disco e' bloccante: su un repository grande occuperebbe un
    // worker del runtime async e fermerebbe gli altri comandi in attesa.
    tokio::task::spawn_blocking(move || files_list_sync(&project_path, limit))
        .await
        .map_err(|error| {
            crate::tr!(
                format!("Elenco file interrotto: {}", error),
                format!("File listing interrupted: {}", error)
            )
        })?
}

fn files_list_sync(project_path: &str, limit: Option<usize>) -> Result<Vec<String>, String> {
    let base = canonical_project_base(project_path)?;
    let max_results = limit.unwrap_or(2000).clamp(1, 10000);

    let mut files = Vec::new();
    let mut stack = vec![(base, String::new())];

    while let Some((current_dir, current_rel)) = stack.pop() {
        let dir_entries = match fs::read_dir(&current_dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };

        for entry in dir_entries.flatten() {
            let file_type = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };

            let name = entry.file_name().to_string_lossy().to_string();
            let is_dir = file_type.is_dir();

            if is_dir {
                if IGNORED_SEARCH_DIRS.contains(&name.as_str()) {
                    continue;
                }
                let rel = if current_rel.is_empty() {
                    name.clone()
                } else {
                    format!("{}/{}", current_rel, name)
                };
                stack.push((entry.path(), rel));
            } else {
                let rel = if current_rel.is_empty() {
                    name.clone()
                } else {
                    format!("{}/{}", current_rel, name)
                };
                files.push(rel);
                if files.len() >= max_results {
                    break;
                }
            }
        }
        if files.len() >= max_results {
            break;
        }
    }

    Ok(files)
}

fn project_files_search_sync(
    project_path: &str,
    query: &str,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
    let base = canonical_project_base(project_path)?;
    let clean_query = query.trim();
    if clean_query.is_empty() {
        return Ok(Vec::new());
    }

    let max_results = limit.unwrap_or(100).clamp(1, 500);

    let mut collected: Vec<(String, String, bool)> = Vec::new();
    let mut stack = vec![(base.clone(), String::new())];

    while let Some((current_dir, current_rel)) = stack.pop() {
        let dir_entries = match fs::read_dir(&current_dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };

        for entry in dir_entries.flatten() {
            let file_type = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };

            let name = entry.file_name().to_string_lossy().to_string();
            let is_dir = file_type.is_dir();

            if is_dir {
                if IGNORED_SEARCH_DIRS.contains(&name.as_str()) {
                    continue;
                }
                let rel = if current_rel.is_empty() {
                    name.clone()
                } else {
                    format!("{}/{}", current_rel, name)
                };
                stack.push((entry.path(), rel.clone()));
                collected.push((name, rel, true));
            } else {
                let rel = if current_rel.is_empty() {
                    name.clone()
                } else {
                    format!("{}/{}", current_rel, name)
                };
                collected.push((name, rel, false));
            }
        }
    }

    let query_lower = clean_query.to_lowercase();
    let has_slash = clean_query.contains('/') || clean_query.contains('\\');
    let normalized_query_slash = clean_query.replace('\\', "/").to_lowercase();

    let mut results = Vec::new();

    for (name, rel_path, is_dir) in collected {
        let name_lower = name.to_lowercase();
        let path_lower = rel_path.to_lowercase();

        let parent_offset = if rel_path.len() > name.len() {
            rel_path[..rel_path.len() - name.len()].chars().count()
        } else {
            0
        };

        let mut matched = false;
        let mut best_score = i64::MIN;
        let mut res_name_indices = Vec::new();
        let mut res_path_indices = Vec::new();

        // 1. Corrispondenza sul nome del file
        if let Some((score, indices)) = fuzzy_match_str(&name, clean_query) {
            let mut final_score = score + 100;
            if name_lower == query_lower {
                final_score += 150;
            } else if name_lower.starts_with(&query_lower) {
                final_score += 60;
            } else if name_lower.contains(&query_lower) {
                final_score += 30;
            }

            if !is_dir {
                final_score += 10;
            }

            let path_idx: Vec<usize> = indices.iter().map(|&i| i + parent_offset).collect();
            if final_score > best_score {
                best_score = final_score;
                res_name_indices = indices;
                res_path_indices = path_idx;
                matched = true;
            }
        }

        // 2. Corrispondenza sul percorso relativo completo
        let q_for_path = if has_slash {
            &normalized_query_slash
        } else {
            clean_query
        };
        if let Some((score, indices)) = fuzzy_match_str(&rel_path, q_for_path) {
            let mut final_score = score;
            if has_slash {
                final_score += 120;
            }
            if path_lower == normalized_query_slash {
                final_score += 150;
            } else if path_lower.starts_with(&normalized_query_slash) {
                final_score += 50;
            } else if path_lower.contains(&normalized_query_slash) {
                final_score += 25;
            }

            if !is_dir {
                final_score += 10;
            }

            if final_score > best_score {
                best_score = final_score;
                res_path_indices = indices.clone();
                res_name_indices = indices
                    .into_iter()
                    .filter(|&i| i >= parent_offset)
                    .map(|i| i - parent_offset)
                    .collect();
                matched = true;
            }
        }

        if matched {
            results.push(FileSearchResult {
                name,
                path: rel_path,
                is_dir,
                score: best_score,
                name_indices: res_name_indices,
                path_indices: res_path_indices,
            });
        }
    }

    results.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.path.len().cmp(&b.path.len()))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    results.truncate(max_results);
    Ok(results)
}

#[command]
pub async fn project_files_search(
    project_path: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
    tokio::task::spawn_blocking(move || project_files_search_sync(&project_path, &query, limit))
        .await
        .map_err(|error| {
            crate::tr!(
                format!("Ricerca file interrotta: {}", error),
                format!("File search interrupted: {}", error)
            )
        })?
}

const MAX_CONTENT_FILE_SIZE: u64 = 1024 * 1024; // 1 MiB

fn is_excluded_search_dir(name: &str) -> bool {
    IGNORED_SEARCH_DIRS
        .iter()
        .any(|d| d.eq_ignore_ascii_case(name))
}

fn path_has_excluded_component(path: &Path) -> bool {
    path.components().any(|comp| {
        let s = comp.as_os_str().to_string_lossy();
        is_excluded_search_dir(&s)
    })
}

fn is_valid_text_file(path: &Path, canonical_base: &Path) -> Option<(PathBuf, String)> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() || meta.file_type().is_symlink() {
        return None;
    }
    if meta.len() > MAX_CONTENT_FILE_SIZE {
        return None;
    }
    let canonical = path.canonicalize().ok()?;
    if !canonical.starts_with(canonical_base) {
        return None;
    }
    let bytes = fs::read(&canonical).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Some((canonical, text))
}

fn make_excerpt(lines: &[&str], line_1_indexed: usize) -> String {
    if lines.is_empty() || line_1_indexed == 0 || line_1_indexed > lines.len() {
        return String::new();
    }
    let start_idx = if line_1_indexed > 2 {
        line_1_indexed - 3
    } else {
        0
    };
    let end_idx = (line_1_indexed + 2).min(lines.len());
    lines[start_idx..end_idx].join("\n")
}
async fn is_git_worktree(canonical_base: &Path, timeout: Duration) -> bool {
    let mut cmd = tokio::process::Command::new("git");
    cmd.current_dir(canonical_base);
    cmd.args(["rev-parse", "--is-inside-work-tree"]);
    crate::git_env::sanitize_async(&mut cmd);
    cmd.kill_on_drop(true);
    match tokio::time::timeout(timeout, cmd.output()).await {
        // Il solo codice d'uscita non basta: `rev-parse --is-inside-work-tree`
        // esce con 0 anche in un repository nudo, stampando `false`. Senza
        // questo confronto `git grep` partirebbe su un bare repo e fallirebbe
        // con «this operation must be run in a work tree» (S8-projects-bare).
        Ok(Ok(out)) => out.status.success() && out.stdout.trim_ascii() == b"true",
        _ => false,
    }
}

async fn run_git_grep(
    canonical_base: &Path,
    candidate: &str,
    timeout_remaining: Duration,
) -> Result<Option<Vec<ProjectContentMatch>>, ()> {
    let mut cmd = tokio::process::Command::new("git");
    cmd.current_dir(canonical_base);
    cmd.args([
        "grep",
        "--untracked",
        "--fixed-strings",
        "--line-number",
        "--no-color",
        "-I",
        "-e",
        candidate,
    ]);
    crate::git_env::sanitize_async(&mut cmd);
    cmd.kill_on_drop(true);

    let output = match tokio::time::timeout(timeout_remaining, cmd.output()).await {
        Ok(Ok(out)) => out,
        _ => return Err(()),
    };
    let status_code = output.status.code();
    if status_code == Some(1) {
        return Ok(Some(Vec::new()));
    }
    if status_code != Some(0) {
        return Err(());
    }

    let stdout_str = String::from_utf8_lossy(&output.stdout);
    let mut file_cache: HashMap<String, Option<(PathBuf, String)>> = HashMap::new();
    let mut raw_matches = Vec::new();

    for line in stdout_str.lines() {
        let Some(colon1) = line.find(':') else {
            continue;
        };
        let rel_path_raw = &line[..colon1];
        let rest = &line[colon1 + 1..];
        let Some(colon2) = rest.find(':') else {
            continue;
        };
        let line_num_str = &rest[..colon2];
        let Ok(line_num) = line_num_str.parse::<usize>() else {
            continue;
        };

        let norm_path = rel_path_raw.replace('\\', "/");
        if path_has_excluded_component(Path::new(&norm_path)) {
            continue;
        }

        let full_path = canonical_base.join(Path::new(&norm_path));
        let cached = file_cache
            .entry(norm_path.clone())
            .or_insert_with(|| is_valid_text_file(&full_path, canonical_base));

        let Some((_, text)) = cached else {
            continue;
        };

        let lines: Vec<&str> = text.lines().collect();
        if line_num == 0 || line_num > lines.len() {
            continue;
        }
        let line_str = lines[line_num - 1];
        let col = line_str
            .find(candidate)
            .map(|b| line_str[..b].chars().count() + 1);
        let excerpt = make_excerpt(&lines, line_num);

        raw_matches.push(ProjectContentMatch {
            path: norm_path,
            line: line_num,
            column: col,
            matched_text: candidate.to_string(),
            excerpt,
        });
    }

    Ok(Some(raw_matches))
}

fn search_filesystem(
    canonical_base: &Path,
    candidate: &str,
    start_time: Instant,
    deadline: Duration,
) -> Vec<ProjectContentMatch> {
    let mut matches = Vec::new();
    let mut stack = vec![(canonical_base.to_path_buf(), String::new())];

    while let Some((current_dir, current_rel)) = stack.pop() {
        if start_time.elapsed() >= deadline {
            break;
        }

        let dir_entries = match fs::read_dir(&current_dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };

        for entry in dir_entries.flatten() {
            if start_time.elapsed() >= deadline {
                break;
            }

            let file_type = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };

            if file_type.is_symlink() {
                continue;
            }

            let name = entry.file_name().to_string_lossy().to_string();
            let is_dir = file_type.is_dir();

            if is_dir {
                if is_excluded_search_dir(&name) {
                    continue;
                }
                let rel = if current_rel.is_empty() {
                    name.clone()
                } else {
                    format!("{}/{}", current_rel, name)
                };
                stack.push((entry.path(), rel));
            } else if file_type.is_file() {
                let rel = if current_rel.is_empty() {
                    name.clone()
                } else {
                    format!("{}/{}", current_rel, name)
                };
                let norm_path = rel.replace('\\', "/");
                if path_has_excluded_component(Path::new(&norm_path)) {
                    continue;
                }

                let file_path = entry.path();
                if let Some((_, text)) = is_valid_text_file(&file_path, canonical_base) {
                    if text.contains(candidate) {
                        let lines: Vec<&str> = text.lines().collect();
                        for (idx, line_str) in lines.iter().enumerate() {
                            if let Some(byte_idx) = line_str.find(candidate) {
                                let line_num = idx + 1;
                                let col = line_str[..byte_idx].chars().count() + 1;
                                let excerpt = make_excerpt(&lines, line_num);
                                matches.push(ProjectContentMatch {
                                    path: norm_path.clone(),
                                    line: line_num,
                                    column: Some(col),
                                    matched_text: candidate.to_string(),
                                    excerpt,
                                });
                                if matches.len() >= 100 {
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    matches
}

fn bound_search_results(
    candidate: &str,
    mut matches: Vec<ProjectContentMatch>,
) -> ProjectContentSearchResult {
    if matches.is_empty() {
        return ProjectContentSearchResult::empty();
    }

    matches.sort_by(|a, b| {
        a.path
            .cmp(&b.path)
            .then_with(|| a.line.cmp(&b.line))
            .then_with(|| a.column.cmp(&b.column))
    });

    matches.dedup_by(|a, b| a.path == b.path && a.line == b.line && a.column == b.column);

    let mut accepted = Vec::new();
    let mut files_seen = HashSet::new();
    let mut omitted_count = 0;

    for m in matches {
        let is_new_file = !files_seen.contains(&m.path);
        if is_new_file && files_seen.len() >= 5 {
            omitted_count += 1;
            continue;
        }
        if accepted.len() >= 12 {
            omitted_count += 1;
            continue;
        }
        files_seen.insert(m.path.clone());
        accepted.push(m);
    }

    let mut result = ProjectContentSearchResult {
        literal: candidate.to_string(),
        matches: accepted,
        omitted: omitted_count,
    };

    while !result.matches.is_empty() {
        if let Ok(bytes) = serde_json::to_vec(&result) {
            if bytes.len() <= 8192 {
                break;
            }
        }
        result.matches.pop();
        result.omitted += 1;
    }

    result
}

/// Tetto complessivo del preflight: oltre questo la ricerca degrada a vuoto
/// invece di far attendere il prompt.
const CONTENT_SEARCH_DEADLINE: Duration = Duration::from_millis(250);

/// Corpo della ricerca con scadenza esplicita: il comando usa
/// `CONTENT_SEARCH_DEADLINE`, i test una scadenza generosa per restare
/// deterministici anche sotto carico parallelo.
async fn content_search_within(
    project_path: &str,
    candidates: Vec<String>,
    deadline: Duration,
) -> ProjectContentSearchResult {
    let start_time = Instant::now();

    let Ok(canonical_base) = canonical_project_base(project_path) else {
        return ProjectContentSearchResult::empty();
    };

    if candidates.is_empty() {
        return ProjectContentSearchResult::empty();
    }

    let mut git_available = is_git_worktree(&canonical_base, deadline).await;

    for candidate in candidates.into_iter().take(8) {
        let trimmed = candidate.trim();
        if !(4..=120).contains(&trimmed.len()) {
            continue;
        }
        let elapsed = start_time.elapsed();
        if elapsed >= deadline {
            return ProjectContentSearchResult::empty();
        }
        let remaining = deadline.saturating_sub(elapsed);
        let git_result = if git_available {
            match run_git_grep(&canonical_base, trimmed, remaining).await {
                // `git grep` vede solo il worktree indicizzato: un file
                // ignorato resta invisibile, quindi zero match non e' una
                // risposta definitiva e il walk bounded la conferma.
                Ok(Some(git_matches)) if git_matches.is_empty() => None,
                Ok(Some(git_matches)) => Some(git_matches),
                _ => {
                    git_available = false;
                    None
                }
            }
        } else {
            None
        };
        let found = match git_result {
            Some(found) => found,
            None => {
                let base = canonical_base.clone();
                let cand = trimmed.to_string();
                tokio::task::spawn_blocking(move || {
                    search_filesystem(&base, &cand, start_time, deadline)
                })
                .await
                .unwrap_or_default()
            }
        };

        if !found.is_empty() {
            return bound_search_results(trimmed, found);
        }
    }

    ProjectContentSearchResult::empty()
}

#[command]
pub async fn project_content_search(
    project_path: String,
    candidates: Vec<String>,
) -> Result<ProjectContentSearchResult, String> {
    Ok(content_search_within(&project_path, candidates, CONTENT_SEARCH_DEADLINE).await)
}

/// Limite di 5 MB per la lettura nell'editor: oltre questa dimensione Monaco
/// degrada vistosamente e l'IPC JSON rischia di bloccare la webview. File piu'
/// grandi sono solitamente dump, bundle o log generati.
pub const MAX_EDITOR_FILE_SIZE_BYTES: u64 = 5 * 1024 * 1024;
/// Primi 8 KB per controllare la presenza di byte NUL: se presenti, il file e' binario.
pub const BINARY_PROBE_BYTES: usize = 8 * 1024;

#[command]
pub async fn file_read(project_path: String, rel: String) -> Result<FileContent, String> {
    tokio::task::spawn_blocking(move || {
        let target = resolve_path(&project_path, &rel)?;

        let meta = fs::metadata(&target).map_err(|e| e.to_string())?;
        if meta.len() > MAX_EDITOR_FILE_SIZE_BYTES {
            return Err("ERR_FILE_TOO_LARGE".to_string());
        }

        let bytes = fs::read(&target).map_err(|e| e.to_string())?;
        let probe_len = bytes.len().min(BINARY_PROBE_BYTES);
        if bytes[..probe_len].contains(&0) {
            return Err("ERR_FILE_BINARY".to_string());
        }

        let content = String::from_utf8_lossy(&bytes).to_string();

        Ok(FileContent { content })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Byte grezzi di un file, senza passare da JSON: `Response` viaggia sull'IPC
/// come corpo binario, quindi il frontend riceve un ArrayBuffer da cui fare un
/// Blob. Serve alle immagini raster, che una `String::from_utf8_lossy`
/// distruggerebbe.
#[command]
pub async fn file_read_bytes(project_path: String, rel: String) -> Result<Response, String> {
    tokio::task::spawn_blocking(move || {
        let target = resolve_path(&project_path, &rel)?;
        let bytes = fs::read(&target).map_err(|e| e.to_string())?;
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|e| task_error("file_read_bytes", e))?
}

/// Oltre questa misura l'anteprima non parte: il corpo di una risposta fra due
/// macchine si ferma a 64 MB.
const MAX_MEDIA_BYTES: u64 = 60 * 1024 * 1024;
const MEDIA_EXTENSIONS: &[&str] = &[
    "mp3", "m4a", "wav", "aac", "flac", "ogg", "oga", "opus", "mp4", "m4v", "mov", "webm", "glb",
    "gltf", "obj", "stl", "ply", "fbx", "svg", "png", "jpg", "jpeg", "gif", "webp",
];

/// File multimediale leggibile: dentro il progetto, oppure nella cartella
/// temporanea in cui omp salva cio' che genera senza un percorso richiesto.
fn media_target(project_path: &str, file: &str) -> Result<PathBuf, String> {
    let missing = || crate::tr!("Il file non c'è più", "The file is no longer there").to_string();
    let target = Path::new(project_path).join(file).canonicalize().map_err(|_| missing())?;
    let allowed = [PathBuf::from(project_path), std::env::temp_dir().join("omp-media")]
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .any(|root| target.starts_with(root));
    let known = target
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| MEDIA_EXTENSIONS.iter().any(|known| ext.eq_ignore_ascii_case(known)));
    if !allowed || !known {
        return Err(crate::tr!(
            "Anteprima disponibile solo per i file del progetto e per quelli generati da omp",
            "Preview is available only for project files and files generated by omp"
        )
        .to_string());
    }
    let meta = fs::metadata(&target).map_err(|_| missing())?;
    if !meta.is_file() {
        return Err(missing());
    }
    if meta.len() > MAX_MEDIA_BYTES {
        return Err(crate::tr!(
            "Il file supera i 60 MB: aprilo dal disco",
            "The file is larger than 60 MB: open it from disk"
        )
        .to_string());
    }
    Ok(target)
}

/// Byte di un file generato da omp per l'anteprima in chat. L'argomento si
/// chiama `file` e non `path`: il confine delle radici fra macchine
/// rifiuterebbe la cartella temporanea, e qui il confine lo mette
/// `media_target`.
#[command]
pub async fn media_read_bytes(project_path: String, file: String) -> Result<Response, String> {
    tokio::task::spawn_blocking(move || {
        let target = media_target(&project_path, &file)?;
        fs::read(&target).map(Response::new).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| task_error("media_read_bytes", e))?
}

#[command]
pub async fn file_write(project_path: String, rel: String, content: String) -> Result<(), String> {
    if crate::automations::is_project_locked(&project_path, None) {
        return Err(crate::tr!(
            format!(
                "Impossibile salvare il file: il progetto '{}' e' occupato da un'automazione attiva (AUT-042)",
                project_path
            ),
            format!(
                "Cannot save the file: project '{}' is busy with a running automation (AUT-042)",
                project_path
            )
        ));
    }
    tokio::task::spawn_blocking(move || {
        // Un avanzamento o un ritorno indietro delle copie svuota il working
        // tree e riscrive l'istantanea (`snapshot_advance` fa `reset --hard`
        // e `read-tree`): un salvataggio che si infila in quella finestra
        // sparisce, e l'editor col buffer pulito ricarica il contenuto vecchio
        // senza dire niente. Il salvataggio prende quindi la stessa guardia
        // del repository delle operazioni git di Studio: cade prima o dopo il
        // giro, mai in mezzo. Fuori da un repository git nessuna copia puo'
        // toccare questi file, quindi la guardia non serve e non si prende.
        let _guard = if crate::github::copies::inside_repository(Path::new(&project_path)) {
            match crate::github::copies::SyncGuard::acquire_for_save(&project_path)? {
                Some(guard) => Some(guard),
                None => return Err(crate::tr!(
                    "Operazione Git già in corso per questo progetto: il file non è stato salvato, riprova fra un istante.",
                    "A Git operation is already running for this project: the file was not saved, retry in a moment."
                )
                .to_string()),
            }
        } else {
            None
        };
        let target = resolve_path(&project_path, &rel)?;
        fs::write(&target, content).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| task_error("file_write", e))?
}
#[command]
pub async fn file_git_head(project_path: String, rel: String) -> Result<GitHeadContent, String> {
    tokio::task::spawn_blocking(move || {
        let rel_norm = rel.replace('\\', "/");
        let head_spec = format!("HEAD:{}", rel_norm);
        let args = ["show", head_spec.as_str()];
        let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));

        let mut cmd = Command::new("git");
        cmd.current_dir(&project_path);
        cmd.args(args);
        crate::git_env::sanitize(&mut cmd);

        match cmd.output() {
            Ok(output) if output.status.success() => {
                let content = String::from_utf8_lossy(&output.stdout).to_string();
                Ok(GitHeadContent {
                    content,
                    exists: true,
                })
            }
            _ => Ok(GitHeadContent {
                content: String::new(),
                exists: false,
            }),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn project_git_status_sync(project_path: &str) -> Result<FileGitStatus, String> {
    // PERF-028: prima la stessa mappa letta in processo; la CLI resta per i
    // repository che lasciamo a lei e per l'interruttore `perfLegacy.gix`.
    if let Some(statuses) = crate::git_read::status_v1_map(Path::new(project_path)) {
        return Ok(FileGitStatus { statuses });
    }
    // Lo stesso comando che legge lo stato unico (PF-G1): `-u` elenca ogni file
    // non tracciato e scavalca `status.showUntrackedFiles=no`, come faceva
    // questa lettura prima.
    let Some(raw) = run_git(project_path, &["status", "--porcelain", "-u", "-z"]) else {
        return Ok(FileGitStatus { statuses: HashMap::new() });
    };
    Ok(FileGitStatus { statuses: parse_status_v1_map(&raw) })
}

/// Parser di `status --porcelain -u -z`, condiviso con lo stato unico: cosi' le
/// decorazioni dell'albero e le righe del pannello non possono divergere.
pub(crate) fn parse_status_v1_map(bytes: &[u8]) -> HashMap<String, String> {
    let mut statuses = HashMap::new();
    let parts: Vec<&[u8]> = bytes.split(|&b| b == 0).collect();

    let mut idx = 0;
    while idx < parts.len() {
        let entry = parts[idx];
        idx += 1;
        if entry.len() < 4 {
            continue;
        }

        let x = entry[0] as char;
        let y = entry[1] as char;
        let path_str = match std::str::from_utf8(&entry[3..]) {
            Ok(s) => s.replace('\\', "/"),
            Err(_) => continue,
        };

        let status_code = match (x, y) {
            ('?', '?') => "U",
            ('U', _) | (_, 'U') => "C",
            ('A', 'A') | ('D', 'D') => "C",
            ('A', _) | (_, 'A') => "A",
            ('R', _) | (_, 'R') => {
                if idx < parts.len() {
                    idx += 1;
                }
                "R"
            }
            ('C', _) | (_, 'C') => {
                if idx < parts.len() {
                    idx += 1;
                }
                "C"
            }
            ('D', _) | (_, 'D') => "D",
            ('M', _) | (_, 'M') => "M",
            _ => "M",
        };

        statuses.insert(path_str, status_code.to_string());
    }
    statuses
}

/// Lettura di riferimento per i test di equivalenza dello stato unico
/// (`git_state`): la stessa funzione che serve il comando.
#[cfg(test)]
pub(crate) fn project_git_status_for_test(project_path: &str) -> FileGitStatus {
    project_git_status_sync(project_path).unwrap_or(FileGitStatus { statuses: HashMap::new() })
}

#[command]
pub async fn project_git_status(project_path: String) -> Result<FileGitStatus, String> {
    tokio::task::spawn_blocking(move || project_git_status_sync(&project_path))
        .await
        .map_err(|e| task_error("project_git_status", e))?
}

/// Percorsi esclusi da `.gitignore`, relativi alla cartella del progetto.
/// `--directory` riduce una cartella ignorata per intero a una sola voce
/// (`node_modules`, `target`): l'albero la risale per gli antenati invece di
/// ricevere migliaia di file. Fuori da un repository la lista resta vuota.
#[command]
pub async fn project_git_ignored(project_path: String) -> Result<Vec<String>, String> {
    // `git ls-files` su un repository grande dura secondi: fuori dal runtime async.
    tokio::task::spawn_blocking(move || git_ignored_sync(&project_path))
        .await
        .map_err(|error| task_error("project_git_ignored", error))
}

pub(crate) const IGNORED_ARGS: &[&str] = &[
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
];

pub(crate) fn git_ignored_sync(project_path: &str) -> Vec<String> {
    // PERF-028: stessa lista di IGNORED_ARGS letta in processo.
    if let Some(ignored) = crate::git_read::ignored_list(Path::new(project_path)) {
        return ignored;
    }
    run_git(project_path, IGNORED_ARGS).as_deref().map(parse_ignored).unwrap_or_default()
}

pub(crate) fn parse_ignored(out: &[u8]) -> Vec<String> {
    minimal_ignored(
        out.split(|&b| b == 0)
            .filter_map(|raw| std::str::from_utf8(raw).ok())
            .map(|path| path.replace('\\', "/").trim_end_matches('/').to_string())
            .filter(|path| !path.is_empty())
            .collect(),
    )
}

/// Toglie le voci gia' coperte da una cartella dell'elenco. Di una cartella
/// tutta ignorata git elenca anche il contenuto, gix no; l'albero dei file
/// risale comunque alle cartelle madri, quindi bastano queste.
pub(crate) fn minimal_ignored(mut paths: Vec<String>) -> Vec<String> {
    paths.sort();
    paths.dedup();
    let all: std::collections::HashSet<String> = paths.iter().cloned().collect();
    paths.retain(|path| !path.match_indices('/').any(|(at, _)| all.contains(&path[..at])));
    paths
}

// ---------- Storico git ----------
//
// L'agente spesso committa al termine del lavoro: lo stato "pulito" di
// `git status` nasconde cosa e' appena cambiato. Questi comandi espongono
// l'ultimo commit e lo storico recente cosi' il pannello GIT puo' offrire
// il diff anche di quanto gia' committato, senza terminale esterno.

#[derive(Serialize)]
pub struct CommitFileEntry {
    pub path: String,
    pub status: String,
    pub insertions: Option<u32>,
    pub deletions: Option<u32>,
}

#[derive(Serialize)]
pub struct CommitInfo {
    pub hash: String,
    pub short: String,
    pub author: String,
    /// Unix seconds: `stats.db` usa millisecondi, git no. Restare in secondi.
    pub time: i64,
    pub subject: String,
    pub files: Vec<CommitFileEntry>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct NumStat {
    pub insertions: Option<u32>,
    pub deletions: Option<u32>,
}

#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffStats {
    pub additions: u64,
    pub deletions: u64,
    pub files: u32,
    pub is_repo: bool,
}

#[derive(Serialize)]
pub struct GitRevContent {
    pub content: String,
    pub exists: bool,
}

/// Git con finestra nascosta su Windows. Ritorna None se git manca, la
/// cartella non e' un repository o il comando fallisce: il pannello degrada
/// a vuoto senza errori, come fa `project_git_status`.
pub(crate) fn run_git(project_path: &str, args: &[&str]) -> Option<Vec<u8>> {
    crate::git_state::note_spawn();
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = Command::new("git");
    cmd.current_dir(project_path);
    cmd.args(args);
    // Le letture non devono aggiornare l'indice mentre un agente committa o il
    // watcher dello stato osserva (S8-08): un `status` che riscrive `index`
    // produrrebbe un evento che fa rileggere lo stato, in cerchio.
    if git_read_only(args) {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }
    crate::git_env::sanitize(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(out.stdout)
}

/// Comandi git che leggono soltanto: valgono `GIT_OPTIONAL_LOCKS=0`.
fn git_read_only(args: &[&str]) -> bool {
    let args = if args.first() == Some(&"-c") { args.get(2..).unwrap_or_default() } else { args };
    match args.first().copied() {
        Some("cat-file" | "diff" | "for-each-ref" | "log" | "ls-files" | "merge-base" | "rev-list"
            | "rev-parse" | "show" | "status" | "symbolic-ref") => true,
        Some("remote") => matches!(args.get(1).copied(), Some("get-url")),
        _ => false,
    }
}

pub(crate) fn parse_git_diff_stats(out: &[u8]) -> GitDiffStats {
    let mut stats = GitDiffStats {
        is_repo: true,
        ..GitDiffStats::default()
    };
    for line in String::from_utf8_lossy(out).lines() {
        let mut parts = line.splitn(3, '\t');
        let (additions, deletions, path) = (parts.next(), parts.next(), parts.next());
        if path.is_none() {
            continue;
        }
        stats.files = stats.files.saturating_add(1);
        if let Some(value) = additions.and_then(|value| value.parse::<u64>().ok()) {
            stats.additions = stats.additions.saturating_add(value);
        }
        if let Some(value) = deletions.and_then(|value| value.parse::<u64>().ok()) {
            stats.deletions = stats.deletions.saturating_add(value);
        }
    }
    stats
}

/// Cache in memoria a dimensione limitata per il conteggio righe dei file untracked.
/// Evita di riaprire e scandire i file ad ogni ciclo di polling dello stato git
/// quando il file non e' stato modificato (stesso path, mtime e len).
#[derive(Hash, PartialEq, Eq, Clone, Debug)]
struct UntrackedLineCacheKey {
    path: PathBuf,
    mtime: Option<SystemTime>,
    len: u64,
}

struct BoundedUntrackedLineCache {
    entries: HashMap<UntrackedLineCacheKey, Option<u64>>,
    order: VecDeque<UntrackedLineCacheKey>,
    capacity: usize,
}

impl BoundedUntrackedLineCache {
    fn new(capacity: usize) -> Self {
        Self {
            entries: HashMap::with_capacity(capacity),
            order: VecDeque::with_capacity(capacity),
            capacity,
        }
    }

    fn get(&self, key: &UntrackedLineCacheKey) -> Option<Option<u64>> {
        self.entries.get(key).copied()
    }

    fn insert(&mut self, key: UntrackedLineCacheKey, val: Option<u64>) {
        if let Some(slot) = self.entries.get_mut(&key) {
            *slot = val;
            return;
        }

        while self.order.len() >= self.capacity {
            if let Some(oldest) = self.order.pop_front() {
                self.entries.remove(&oldest);
            }
        }

        self.order.push_back(key.clone());
        self.entries.insert(key, val);
    }
}

static UNTRACKED_LINE_CACHE: LazyLock<Mutex<BoundedUntrackedLineCache>> =
    LazyLock::new(|| Mutex::new(BoundedUntrackedLineCache::new(4096)));

/// Byte letti al massimo per contare le righe di un file non tracciato.
const UNTRACKED_LINE_COUNT_LIMIT: u64 = 2 * 1024 * 1024;

/// Conta le righe di un file non tracciato senza caricarlo interamente.
/// I file binari restano nel conteggio dei file ma non inventano righe.
/// Oltre `UNTRACKED_LINE_COUNT_LIMIT` (2 MB) si contano solo le righe dei primi
/// 2 MB: un dump o un log enorme lasciato nella cartella non deve bloccare il
/// pannello per secondi, e il totale resta un ordine di grandezza, non un
/// valore esatto.
pub(crate) fn count_untracked_text_lines(path: &Path) -> Option<u64> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.file_type().is_file() {
        return None;
    }

    let len = metadata.len();
    let mtime = metadata.modified().ok();
    let key = UntrackedLineCacheKey {
        path: path.to_path_buf(),
        mtime,
        len,
    };

    {
        let cache = UNTRACKED_LINE_CACHE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = cache.get(&key) {
            return cached;
        }
    }

    let result = count_untracked_text_lines_uncached(path);

    {
        let mut cache = UNTRACKED_LINE_CACHE.lock().unwrap_or_else(|e| e.into_inner());
        cache.insert(key, result);
    }

    result
}

fn count_untracked_text_lines_uncached(path: &Path) -> Option<u64> {
    let mut file = fs::File::open(path).ok()?.take(UNTRACKED_LINE_COUNT_LIMIT);
    let mut buffer = [0_u8; 8192];
    let mut lines = 0_u64;
    let mut saw_bytes = false;
    let mut ends_with_newline = false;
    loop {
        let read = file.read(&mut buffer).ok()?;
        if read == 0 {
            break;
        }
        let chunk = &buffer[..read];
        if chunk.contains(&0) {
            return None;
        }
        saw_bytes = true;
        lines = lines.saturating_add(chunk.iter().filter(|byte| **byte == b'\n').count() as u64);
        ends_with_newline = chunk.last() == Some(&b'\n');
    }
    Some(lines.saturating_add(u64::from(saw_bytes && !ends_with_newline)))
}

fn git_diff_stats_sync(project_path: &str) -> GitDiffStats {
    // PERF-028: diff tracciato e untracked letti in processo; se gix non sa
    // rispondere identico si segue il percorso CLI qui sotto.
    if let Some(facts) = crate::git_read::diff_facts(Path::new(project_path)) {
        let mut stats = facts.stats;
        add_untracked_diff_stats(&mut stats, project_path, &nul_separated(&facts.untracked_cwd));
        return stats;
    }
    // Prova prima `diff HEAD --numstat -M`: nella maggior parte dei casi (repo con commit)
    // ha successo ed evita la chiamata separata a `rev-parse --is-inside-work-tree`.
    // Solo se fallisce controlliamo `rev-parse` per distinguere un repo senza commit (unborn HEAD)
    // da una cartella che non e' affatto un repo git.
    let diff_out = run_git(project_path, &["diff", "HEAD", "--numstat", "-M"]);

    let mut stats = match diff_out {
        Some(out) => parse_git_diff_stats(&out),
        None => {
            // Anche qui conta cosa stampa, non il codice d'uscita: in un
            // repository nudo `rev-parse --is-inside-work-tree` esce con 0 e
            // stampa `false`. Guardando solo `is_none()` la tessera diceva
            // «repository» con statistiche vuote invece di «non e' un repo».
            let inside_work_tree = run_git(project_path, &["rev-parse", "--is-inside-work-tree"])
                .is_some_and(|out| out.trim_ascii() == b"true");
            if !inside_work_tree {
                return GitDiffStats::default();
            }
            GitDiffStats {
                is_repo: true,
                ..GitDiffStats::default()
            }
        }
    };

    if let Some(untracked) = run_git(
        project_path,
        &["ls-files", "--others", "--exclude-standard", "-z"],
    ) {
        add_untracked_diff_stats(&mut stats, project_path, &untracked);
    }

    stats
}

/// Percorsi separati da NUL, come l'output `-z` di git: permette di riusare
/// `add_untracked_diff_stats` sulle liste lette in processo (PERF-028).
pub(crate) fn nul_separated(paths: &[String]) -> Vec<u8> {
    let mut out = Vec::new();
    for path in paths {
        out.extend_from_slice(path.as_bytes());
        out.push(0);
    }
    out
}

/// Somma al totale i file non tracciati letti da `ls-files --others -z`: la
/// stessa lettura che `git_diff_stats` fa da sola, condivisa dallo stato
/// unico del repository (PF-G1) cosi' i due conteggi non possono divergere.
/// Le righe si contano in processo, con la cache per path+mtime+len.
pub(crate) fn add_untracked_diff_stats(stats: &mut GitDiffStats, project_path: &str, untracked: &[u8]) {
    for raw_path in untracked.split(|byte| *byte == 0).filter(|path| !path.is_empty()) {
        let Ok(relative) = std::str::from_utf8(raw_path) else {
            continue;
        };
        stats.files = stats.files.saturating_add(1);
        if let Some(lines) = count_untracked_text_lines(&Path::new(project_path).join(relative)) {
            stats.additions = stats.additions.saturating_add(lines);
        }
    }
}

/// Totale compatto del working tree rispetto a HEAD. Git e la lettura degli
/// untracked girano sul pool bloccante, mai sul runtime asincrono di Tauri.
#[cfg(test)]
pub(crate) fn git_diff_stats_for_test(project_path: &str) -> GitDiffStats {
    git_diff_stats_sync(project_path)
}

#[command]
pub async fn git_diff_stats(project_path: String) -> Result<GitDiffStats, String> {
    tokio::task::spawn_blocking(move || git_diff_stats_sync(&project_path))
        .await
        .map_err(|error| task_error("git_diff_stats", error))
}

/// Unisce `--name-status` e `--numstat` sulla stessa lista di path.
/// Le rinomine ("R100\tvecchio\tnuovo") vengono attribuite al nuovo nome.
/// Percorso nuovo di una riga `--numstat`: una rinomina vi compare come
/// `vecchio => nuovo` oppure `pref/{vecchio => nuovo}/suff`.
pub(crate) fn numstat_path(raw: &str) -> String {
    let path = raw.replace('\\', "/");
    let Some((left, right)) = path.split_once(" => ") else {
        return path;
    };
    match (left.rfind('{'), right.find('}')) {
        (Some(open), Some(close)) => {
            format!("{}{}{}", &left[..open], &right[..close], &right[close + 1..]).replace("//", "/")
        }
        _ => right.to_owned(),
    }
}

pub(crate) fn merge_name_status_numstat(
    status_out: &[u8],
    numstat_out: &[u8],
) -> Vec<CommitFileEntry> {
    use std::collections::BTreeMap;
    let mut files: BTreeMap<String, (String, Option<u32>, Option<u32>)> = BTreeMap::new();

    for line in String::from_utf8_lossy(status_out).lines() {
        if line.trim().is_empty() {
            continue;
        }
        let mut parts = line.splitn(3, '\t');
        let raw_status = parts.next().unwrap_or("M");
        let status = raw_status.chars().next().unwrap_or('M').to_string();
        let path = match (parts.next(), parts.next()) {
            (_, Some(new_path)) => new_path,
            (Some(old_only), None) => old_only,
            _ => continue,
        };
        files.insert(path.replace('\\', "/"), (status, None, None));
    }

    for line in String::from_utf8_lossy(numstat_out).lines() {
        let mut parts = line.splitn(3, '\t');
        let (ins, del, path) = (parts.next(), parts.next(), parts.next());
        if let Some(p) = path {
            if let Some(entry) = files.get_mut(&numstat_path(p)) {
                entry.1 = ins.and_then(|s| s.parse().ok());
                entry.2 = del.and_then(|s| s.parse().ok());
            }
        }
    }

    files
        .into_iter()
        .map(|(path, (status, insertions, deletions))| CommitFileEntry {
            path,
            status,
            insertions,
            deletions,
        })
        .collect()
}

/// Ultimo commit con i file toccati. PF-Q5: un solo `log` invece di tre
/// processi (su Windows erano ~600 ms per ogni apertura del pannello Git).
///
/// `--raw --numstat` non si possono chiedere insieme come `--name-status`
/// (l'ultimo formato vince): si chiedono entrambi in un processo solo, il
/// blocco `--raw` (righe `:mode mode sha sha STATO\tpercorsi`) si riduce alla
/// forma di `--name-status` e il blocco `--numstat` resta com'era. L'unione
/// passa dallo stesso `merge_name_status_numstat`, cosi' il risultato e'
/// identico a quello dei tre comandi di prima.
fn git_last_commit_sync(project_path: &str) -> Result<Option<CommitInfo>, String> {
    let sep = '\u{1f}';
    // `%P` (genitori) serve a conservare il comportamento di `diff-tree`
    // senza `--root`: sul primo commit l'elenco dei file restava vuoto.
    let fmt = format!("%H{sep}%h{sep}%an{sep}%at{sep}%s{sep}%P");
    let Some(out) = run_git(
        project_path,
        &["-c", "core.quotepath=false", "log", "-1", &format!("--pretty=format:{fmt}"), "--raw", "--numstat", "-M"],
    ) else {
        return Ok(None);
    };
    let text = String::from_utf8_lossy(&out).to_string();
    let mut lines = text.lines();
    let header = lines.next().unwrap_or("");
    let parts: Vec<&str> = header.split(sep).collect();
    if parts.len() < 6 || parts[0].is_empty() {
        return Ok(None);
    }
    let has_parent = !parts[5].trim().is_empty();
    let mut status_out = String::new();
    let mut numstat_out = String::new();
    for line in lines.filter(|_| has_parent) {
        if line.trim().is_empty() {
            continue;
        }
        if line.starts_with(':') {
            // Quinta colonna di `:<oldmode> <newmode> <oldsha> <newsha>`:
            // `M\tfile` oppure `R100\tvecchio\tnuovo`, cioe' la forma di
            // `--name-status`.
            if let Some(rest) = line.splitn(5, ' ').nth(4) {
                status_out.push_str(rest);
                status_out.push('\n');
            }
        } else {
            numstat_out.push_str(line);
            numstat_out.push('\n');
        }
    }
    Ok(Some(CommitInfo {
        short: parts[1].to_string(),
        author: parts[2].to_string(),
        time: parts[3].parse().unwrap_or(0),
        subject: parts[4].to_string(),
        files: merge_name_status_numstat(status_out.as_bytes(), numstat_out.as_bytes()),
        hash: parts[0].to_string(),
    }))
}

#[command]
pub async fn git_last_commit(project_path: String) -> Result<Option<CommitInfo>, String> {
    tokio::task::spawn_blocking(move || git_last_commit_sync(&project_path))
        .await
        .map_err(|e| task_error("git_last_commit", e))?
}

fn git_recent_commits_sync(
    project_path: &str,
    limit: Option<u32>,
    hash: Option<String>,
) -> Result<Vec<CommitInfo>, String> {
    // Una voce del diario puo' precedere la finestra dei commit recenti.
    // Risolvere anche le abbreviazioni con gli stessi vincoli di file_git_rev.
    let (start, n) = match hash {
        Some(id) => {
            if !(7..=40).contains(&id.len()) || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(revision_not_allowed());
            }
            let commit = resolve_git_commit(project_path, &GitRevision::Commit(id.to_ascii_lowercase()))?;
            if !commit.starts_with(&id.to_ascii_lowercase()) {
                return Err(revision_not_allowed());
            }
            (commit, 1)
        }
        None => ("HEAD".to_string(), limit.unwrap_or(10).clamp(1, 50)),
    };
    let sep = '\u{1f}';
    let rec = '\u{1e}';
    let fmt = format!("{rec}%H{sep}%h{sep}%an{sep}%at{sep}%s");
    let Some(out) = run_git(
        project_path,
        &[
            "-c",
            "core.quotepath=false",
            "log",
            &format!("-n{n}"),
            &format!("--pretty=format:{fmt}"),
            "--name-status",
            "-M",
            &start,
            "--",
        ],
    ) else {
        return Ok(Vec::new());
    };

    let mut commits = Vec::new();
    for record in String::from_utf8_lossy(&out).split(rec) {
        if record.trim().is_empty() {
            continue;
        }
        let mut lines = record.lines();
        let header = lines.next().unwrap_or("");
        let hp: Vec<&str> = header.split(sep).collect();
        if hp.len() < 5 || hp[0].is_empty() {
            continue;
        }
        let mut files = Vec::new();
        for line in lines {
            if line.trim().is_empty() {
                continue;
            }
            let mut parts = line.splitn(3, '\t');
            let raw_status = parts.next().unwrap_or("M");
            let status = raw_status.chars().next().unwrap_or('M').to_string();
            let path = match (parts.next(), parts.next()) {
                (_, Some(new_path)) => new_path,
                (Some(old_only), None) => old_only,
                _ => continue,
            };
            files.push(CommitFileEntry {
                path: path.replace('\\', "/"),
                status,
                insertions: None,
                deletions: None,
            });
        }
        commits.push(CommitInfo {
            hash: hp[0].to_string(),
            short: hp[1].to_string(),
            author: hp[2].to_string(),
            time: hp[3].parse().unwrap_or(0),
            subject: hp[4].to_string(),
            files,
        });
    }
    Ok(commits)
}

#[command]
pub async fn git_recent_commits(
    project_path: String,
    limit: Option<u32>,
    hash: Option<String>,
) -> Result<Vec<CommitInfo>, String> {
    tokio::task::spawn_blocking(move || git_recent_commits_sync(&project_path, limit, hash))
        .await
        .map_err(|e| task_error("git_recent_commits", e))?
}

fn git_current_branch_sync(project_path: &str) -> Result<String, String> {
    // PF-G4: `rev-parse --abbrev-ref HEAD` in processo; la CLI resta per il
    // ripiego e per l'interruttore `Gix`.
    if let Some(branch) = crate::git_read::head_branch(Path::new(project_path)) {
        return Ok(branch);
    }
    Ok(
        run_git(project_path, &["rev-parse", "--abbrev-ref", "HEAD"])
            .map(|b| String::from_utf8_lossy(&b).trim().to_string())
            .unwrap_or_default(),
    )
}

#[command]
pub async fn git_current_branch(project_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git_current_branch_sync(&project_path))
        .await
        .map_err(|e| task_error("git_current_branch", e))?
}

fn git_working_numstat_sync(project_path: &str) -> Result<HashMap<String, NumStat>, String> {
    let Some(out) = run_git(project_path, &["diff", "HEAD", "--numstat", "-M"]) else {
        return Ok(HashMap::new());
    };
    Ok(parse_numstat_map(&out))
}

/// Parser di `diff HEAD --numstat -M`, condiviso con lo stato unico (PF-G1).
pub(crate) fn parse_numstat_map(out: &[u8]) -> HashMap<String, NumStat> {
    let mut map = HashMap::new();
    for line in String::from_utf8_lossy(out).lines() {
        let mut parts = line.splitn(3, '\t');
        let (ins, del, path) = (parts.next(), parts.next(), parts.next());
        if let Some(p) = path {
            map.insert(
                numstat_path(p),
                NumStat {
                    insertions: ins.and_then(|s| s.parse().ok()),
                    deletions: del.and_then(|s| s.parse().ok()),
                },
            );
        }
    }
    map
}

#[cfg(test)]
pub(crate) fn git_working_numstat_for_test(project_path: &str) -> HashMap<String, NumStat> {
    git_working_numstat_sync(project_path).unwrap_or_default()
}

#[command]
pub async fn git_working_numstat(project_path: String) -> Result<HashMap<String, NumStat>, String> {
    tokio::task::spawn_blocking(move || git_working_numstat_sync(&project_path))
        .await
        .map_err(|e| task_error("git_working_numstat", e))?
}

/// Percorso relativo di un file dentro un albero Git. Il confinamento e'
/// grammaticale: `<commit>:<path>` legge l'albero, mai il filesystem, ma un
/// percorso assoluto o con `..` non deve nemmeno arrivare a Git.
fn normalize_git_blob_path(rel: &str) -> Result<String, String> {
    let invalid = || crate::tr!("Percorso non valido", "Invalid path").to_string();
    let rel = rel.replace('\\', "/");
    if rel.trim().is_empty() || rel.contains('\0') {
        return Err(invalid());
    }
    // `/etc/passwd` o `C:/Windows/...`: percorsi della macchina, non del repository.
    if rel.starts_with('/') {
        return Err(invalid());
    }
    let bytes = rel.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(invalid());
    }
    let mut segments = Vec::new();
    for segment in rel.split('/') {
        match segment {
            "" | "." => continue,
            ".." => return Err(invalid()),
            other => segments.push(other),
        }
    }
    if segments.is_empty() {
        return Err(invalid());
    }
    Ok(segments.join("/"))
}

/// Revisione richiesta dall'editor, ridotta a tre forme: `HEAD`, un oid
/// completo o il nome breve di un branch locale. Niente `~`, `^`, `@{...}`,
/// `stash`, prefissi `refs/` o altri riferimenti interni: il genitore per il
/// diff dei commit lo risolve l'host, non la stringa del chiamante (che puo'
/// arrivare da un peer).
#[derive(Debug, PartialEq)]
enum GitRevision {
    Head,
    Branch(String),
    Commit(String),
}

fn is_full_git_oid(value: &str) -> bool {
    (value.len() == 40 || value.len() == 64) && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn revision_not_allowed() -> String {
    crate::tr!(
        "Revisione non ammessa: usa un branch locale, un commit della sua storia o HEAD",
        "Revision not allowed: use a local branch, a commit from its history, or HEAD"
    )
    .to_string()
}

/// Nome breve di branch: i caratteri che Git usa come operatori di revisione
/// (`~ ^ : ? * [ \`) e le sequenze speciali (`..`, `@{`, `.lock`) restano
/// fuori, cosi' il nome non puo' diventare un'espressione.
fn is_short_branch_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 255 || name == "@" || name == "HEAD" {
        return false;
    }
    if name.starts_with('-') || name.starts_with('.') || name.starts_with('/') || name.starts_with("refs/") {
        return false;
    }
    if name.ends_with('/') || name.ends_with('.') || name.contains("..") || name.contains("@{") {
        return false;
    }
    if name
        .chars()
        .any(|character| character.is_control() || matches!(character, '~' | '^' | ':' | '?' | '*' | '[' | '\\' | ' '))
    {
        return false;
    }
    name.split('/')
        .all(|segment| !segment.is_empty() && !segment.starts_with('.') && !segment.ends_with(".lock"))
}

fn parse_git_revision(value: &str) -> Result<GitRevision, String> {
    let value = value.trim();
    if value == "HEAD" {
        return Ok(GitRevision::Head);
    }
    if is_full_git_oid(value) {
        return Ok(GitRevision::Commit(value.to_ascii_lowercase()));
    }
    if is_short_branch_name(value) {
        return Ok(GitRevision::Branch(value.to_string()));
    }
    Err(revision_not_allowed())
}

/// Git con finestra nascosta su Windows. A differenza di `run_git`, un
/// fallimento resta un errore: qui "assente" e "non autorizzato" non devono
/// confondersi.
fn run_git_checked(project_path: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = Command::new("git");
    cmd.current_dir(project_path);
    cmd.args(args);
    crate::git_env::sanitize(&mut cmd);
    let output = cmd.output().map_err(|error| {
        crate::tr!(
            format!("Git non disponibile: {error}"),
            format!("Git is not available: {error}")
        )
    })?;
    if !output.status.success() {
        crate::studio_log::info(
            "git",
            format!(
                "file_git_rev: git {} -> {}",
                args.join(" "),
                String::from_utf8_lossy(&output.stderr).trim()
            ),
        );
        return Err(crate::tr!(
            "Git non ha concluso l'operazione",
            "Git did not complete the operation"
        )
        .to_string());
    }
    Ok(output.stdout)
}

/// Il commit deve stare nella storia permessa: `refs/heads` o HEAD. Le
/// istantanee WIP in `refs/studio` non compaiono e restano fuori dal permesso
/// Lettura (A6, R-MI-26).
fn git_commit_is_reachable(project_path: &str, commit: &str) -> Result<bool, String> {
    let out = run_git_checked(
        project_path,
        &["rev-list", "--max-count=1", commit, "--not", "--branches", "HEAD"],
    )?;
    Ok(String::from_utf8_lossy(&out).trim().is_empty())
}

fn resolve_git_commit(project_path: &str, revision: &GitRevision) -> Result<String, String> {
    let spec = match revision {
        GitRevision::Head => "HEAD^{commit}".to_string(),
        GitRevision::Branch(name) => format!("refs/heads/{name}^{{commit}}"),
        GitRevision::Commit(oid) => format!("{oid}^{{commit}}"),
    };
    let commit = match run_git_checked(project_path, &["rev-parse", "--verify", &spec]) {
        Ok(stdout) => String::from_utf8_lossy(&stdout).trim().to_ascii_lowercase(),
        Err(_) => {
            return Err(match revision {
                GitRevision::Branch(name) => crate::tr!(
                    format!("Il branch locale '{name}' non esiste o non contiene commit"),
                    format!("The local branch '{name}' does not exist or has no commits")
                )
                .to_string(),
                _ => revision_not_allowed(),
            });
        }
    };
    if !is_full_git_oid(&commit) {
        return Err(revision_not_allowed());
    }
    if matches!(revision, GitRevision::Commit(_)) && !git_commit_is_reachable(project_path, &commit)? {
        return Err(revision_not_allowed());
    }
    Ok(commit)
}

/// Primo genitore di un commit gia' verificato. `None` solo per il root
/// commit: nel diff e' un'assenza legittima, non un errore di autorita'. Un
/// errore di Git resta un errore.
fn git_first_parent(project_path: &str, commit: &str) -> Result<Option<String>, String> {
    let out = run_git_checked(
        project_path,
        &["rev-list", "--no-walk", "--parents", "--max-count=1", commit],
    )?;
    let line = String::from_utf8_lossy(&out);
    let mut fields = line.split_whitespace();
    if fields.next().is_none() {
        return Err(revision_not_allowed());
    }
    Ok(fields
        .next()
        .map(|parent| parent.to_ascii_lowercase())
        .filter(|parent| is_full_git_oid(parent)))
}

/// Contenuto del blob. Solo un blob davvero assente (o una cartella) diventa
/// `exists: false`: la revisione e' gia' stata autorizzata, quindi un errore
/// di lettura non si maschera da file mancante.
fn read_git_blob(project_path: &str, commit: &str, rel: &str) -> Result<GitRevContent, String> {
    let spec = format!("{commit}:{rel}");
    // `cat-file blob` invece di `show`: una cartella non deve produrre i byte
    // dell'albero come se fosse il contenuto di un file.
    let args = ["cat-file", "blob", spec.as_str()];
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = Command::new("git");
    cmd.current_dir(project_path);
    cmd.args(args);
    crate::git_env::sanitize(&mut cmd);
    let output = cmd.output().map_err(|error| {
        crate::tr!(
            format!("Git non disponibile: {error}"),
            format!("Git is not available: {error}")
        )
    })?;
    if output.status.success() {
        return Ok(GitRevContent {
            content: String::from_utf8_lossy(&output.stdout).to_string(),
            exists: true,
        });
    }
    let kind = run_git_checked(project_path, &["cat-file", "-t", spec.as_str()])
        .ok()
        .map(|stdout| String::from_utf8_lossy(&stdout).trim().to_string());
    match kind.as_deref() {
        None | Some("tree") | Some("commit") => Ok(GitRevContent {
            content: String::new(),
            exists: false,
        }),
        Some(_) => Err(crate::tr!(
            format!("Impossibile leggere '{rel}' nella revisione richiesta"),
            format!("Cannot read '{rel}' at the requested revision")
        )
        .to_string()),
    }
}

/// Contenuto di un file a una revisione ammessa. Percorso, selezione della
/// revisione e lettura del blob sono passaggi separati: un riferimento privato
/// o fuori dalla storia permessa resta un errore, anche se il file non esiste.
/// Con `parent` l'host risolve il primo genitore del commit, che per il root
/// commit e' un'assenza e non un errore.
#[command]
pub async fn file_git_rev(
    project_path: String,
    rel: String,
    rev: String,
    parent: Option<bool>,
) -> Result<GitRevContent, String> {
    tokio::task::spawn_blocking(move || {
        let rel = normalize_git_blob_path(&rel)?;
        let revision = parse_git_revision(&rev)?;
        let commit = resolve_git_commit(&project_path, &revision)?;
        let commit = if parent.unwrap_or(false) {
            match git_first_parent(&project_path, &commit)? {
                Some(parent) => parent,
                None => {
                    return Ok(GitRevContent {
                        content: String::new(),
                        exists: false,
                    })
                }
            }
        } else {
            commit
        };
        read_git_blob(&project_path, &commit, &rel)
    })
    .await
    .map_err(|e| task_error("file_git_rev", e))?
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct ResolvedFile {
    pub rel_path: String,
    pub line: Option<usize>,
}

fn parse_candidate(raw: &str) -> (String, Option<usize>) {
    let mut s = raw.trim();

    while (s.starts_with('`') && s.ends_with('`'))
        || (s.starts_with('"') && s.ends_with('"'))
        || (s.starts_with('\'') && s.ends_with('\''))
        || (s.starts_with('[') && s.ends_with(']'))
        || (s.starts_with('(') && s.ends_with(')'))
        || (s.starts_with('<') && s.ends_with('>'))
    {
        if s.len() >= 2 {
            s = s[1..s.len() - 1].trim();
        } else {
            break;
        }
    }

    if let Some(rest) = s.strip_prefix("file:///") {
        s = rest;
    } else if let Some(rest) = s.strip_prefix("file://") {
        s = rest;
    }

    // `file(42)` e `file (42,7)` finiscono con una parentesi che e' del formato.
    let line_in_parens = |text: &str| {
        text.strip_suffix(')')
            .and_then(|text| text.rsplit_once('('))
            .is_some_and(|(_, inside)| {
                inside.starts_with(|c: char| c.is_ascii_digit())
                    && inside.chars().all(|c| c.is_ascii_digit() || matches!(c, ',' | ' '))
            })
    };
    while !line_in_parens(s) {
        let Some(rest) = s.strip_suffix(|c: char| {
            matches!(
                c,
                '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '>' | '\'' | '"' | '`'
            )
        }) else {
            break;
        };
        s = rest;
    }

    let mut line: Option<usize> = None;
    let mut path_part = s.to_string();

    // Dopo il `#` c'e' un'ancora (`L12`, `42`, tag di hashline): `notes#1.md` e
    // `src/C#/Foo.cs` sono invece nomi.
    let anchor = path_part.rfind('#').filter(|index| {
        let tag = path_part[index + 1..].split(':').next().unwrap_or_default();
        !tag.is_empty() && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    });
    if let Some(hash_idx) = anchor {
        let after_hash = &path_part[hash_idx + 1..];
        if let Some(colon_idx) = after_hash.find(':') {
            let line_str = &after_hash[colon_idx + 1..];
            let num_str = line_str
                .split('-')
                .next()
                .unwrap_or(line_str)
                .split(':')
                .next()
                .unwrap_or(line_str);
            if let Ok(n) = num_str.parse::<usize>() {
                if n > 0 {
                    line = Some(n);
                }
            }
        } else if let Some(line_str) = after_hash.strip_prefix('L') {
            if let Ok(n) = line_str.split('-').next().unwrap_or(line_str).parse::<usize>() {
                if n > 0 {
                    line = Some(n);
                }
            }
        } else if let Ok(n) = after_hash.parse::<usize>() {
            if n > 0 {
                line = Some(n);
            }
        }
        path_part.truncate(hash_idx);
    }

    if line.is_none() {
        if let Some(colon_idx) = path_part.rfind(':') {
            let after_colon = &path_part[colon_idx + 1..];
            let num_candidate = after_colon.split('-').next().unwrap_or(after_colon);
            if let Ok(n) = num_candidate.parse::<usize>() {
                if n > 0 {
                    line = Some(n);
                    let remainder = &path_part[..colon_idx];
                    if let Some(prev_colon) = remainder.rfind(':') {
                        let prev_after = &remainder[prev_colon + 1..];
                        if let Ok(prev_n) = prev_after.parse::<usize>() {
                            if prev_n > 0 {
                                line = Some(prev_n);
                                path_part = remainder[..prev_colon].to_string();
                            } else {
                                path_part = remainder.to_string();
                            }
                        } else {
                            path_part = remainder.to_string();
                        }
                    } else {
                        path_part = remainder.to_string();
                    }
                }
            }
        }
    }

    if line.is_none() {
        if let Some(paren_idx) = path_part.rfind('(') {
            if path_part.ends_with(')') {
                let inside = &path_part[paren_idx + 1..path_part.len() - 1];
                let num_str = inside.split(',').next().unwrap_or(inside).trim();
                if let Ok(n) = num_str.parse::<usize>() {
                    if n > 0 {
                        line = Some(n);
                        path_part.truncate(paren_idx);
                        path_part.truncate(path_part.trim_end().len());
                    }
                }
            }
        }
    }

    (path_part, line)
}

/// Contenuto di un file del progetto per l'anteprima nella sandbox.
/// Il frontend lo inietta in un iframe sandbox via `srcdoc`: per i vettoriali SVG
/// l'iframe e' rigorosamente sandboxed senza 'allow-scripts' e senza 'allow-same-origin',
/// con CSP ermetica (default-src 'none') per isolare completamente il rendering
/// dal contesto WebView privilegiato di Tauri (nessun accesso a IPC, store o filesystem).
#[command]
pub async fn preview_file(project_path: String, rel: String) -> Result<GitRevContent, String> {
    tokio::task::spawn_blocking(move || {
        let resolved = resolve_path(&project_path, &rel)?;
        if !resolved.is_file() {
            return Ok(GitRevContent {
                content: String::new(),
                exists: false,
            });
        }
        let bytes = fs::read(&resolved).map_err(|e| e.to_string())?;
        Ok(GitRevContent {
            content: String::from_utf8_lossy(&bytes).to_string(),
            exists: true,
        })
    })
    .await
    .map_err(|e| task_error("preview_file", e))?
}

fn find_file_in_dir(dir: &Path, target_name: &str, depth: usize) -> Option<PathBuf> {
    if depth > 8 {
        return None;
    }
    let entries = fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if path.is_dir() {
            if !matches!(
                name.as_str(),
                "node_modules"
                    | ".git"
                    | "target"
                    | "bin"
                    | "obj"
                    | ".vs"
                    | ".svelte-kit"
                    | "dist"
                    | "build"
                    | ".next"
                    | ".nuxt"
            ) {
                subdirs.push(path);
            }
        } else if path.is_file() && name.eq_ignore_ascii_case(target_name) {
            return Some(path);
        }
    }

    for subdir in subdirs {
        if let Some(found) = find_file_in_dir(&subdir, target_name, depth + 1) {
            return Some(found);
        }
    }

    None
}

pub fn resolve_project_file_sync(
    project_path: &str,
    candidate: &str,
) -> Result<Option<ResolvedFile>, String> {
    if project_path.trim().is_empty() || candidate.trim().is_empty() {
        return Ok(None);
    }

    #[cfg(not(target_os = "windows"))]
    let clean_project_path = project_path.replace('\\', "/");
    #[cfg(target_os = "windows")]
    let clean_project_path = project_path.to_string();

    let base = match Path::new(&clean_project_path).canonicalize() {
        Ok(b) => b,
        Err(_) => return Ok(None),
    };

    let (mut raw_path, line) = parse_candidate(candidate);
    raw_path = raw_path.trim().replace('\\', "/");

    #[cfg(target_os = "windows")]
    if raw_path.starts_with('/') && raw_path.len() >= 3 && raw_path.chars().nth(2) == Some(':') {
        raw_path.remove(0);
    }

    while raw_path.starts_with("./") {
        raw_path = raw_path[2..].to_string();
    }

    if raw_path.is_empty()
        || raw_path.contains('\0')
        || raw_path.starts_with("http://")
        || raw_path.starts_with("https://")
    {
        return Ok(None);
    }

    let candidates_to_try =
        if (raw_path.starts_with("a/") || raw_path.starts_with("b/")) && raw_path.len() > 2 {
            vec![raw_path.clone(), raw_path[2..].to_string()]
        } else {
            vec![raw_path.clone()]
        };

    for path_str in &candidates_to_try {
        let p = Path::new(path_str);
        let target = if p.is_absolute() {
            p.to_path_buf()
        } else {
            base.join(path_str)
        };

        if let Ok(canon) = target.canonicalize() {
            if canon.starts_with(&base) && canon.is_file() {
                if let Ok(rel) = canon.strip_prefix(&base) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    return Ok(Some(ResolvedFile {
                        rel_path: rel_str,
                        line,
                    }));
                }
            }
        }
    }

    if !raw_path.contains('/') {
        if let Some(found) = find_file_in_dir(&base, &raw_path, 0) {
            if let Ok(canon) = found.canonicalize() {
                if canon.starts_with(&base) && canon.is_file() {
                    if let Ok(rel) = canon.strip_prefix(&base) {
                        let rel_str = rel.to_string_lossy().replace('\\', "/");
                        return Ok(Some(ResolvedFile {
                            rel_path: rel_str,
                            line,
                        }));
                    }
                }
            }
        }
    }

    Ok(None)
}

#[command]
pub async fn resolve_project_file(
    project_path: String,
    candidate: String,
) -> Result<Option<ResolvedFile>, String> {
    tokio::task::spawn_blocking(move || resolve_project_file_sync(&project_path, &candidate))
        .await
        .map_err(|e| e.to_string())?
}

/// Canonicalizza e verifica che `candidate` sia una cartella esistente e figlia
/// diretta di `root` sul filesystem reale, dereferenziando link simbolici e junction.
#[command]
pub async fn project_canonicalize_child_dir(
    root: String,
    candidate: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || project_canonicalize_child_dir_sync(&root, &candidate))
        .await
        .map_err(|e| task_error("canonicalize", e))?
}

pub fn project_canonicalize_child_dir_sync(root: &str, candidate: &str) -> Result<String, String> {
    let root_path = Path::new(root);
    if !root_path.exists() {
        return Err(crate::tr!(
            format!("La radice dei progetti '{}' non esiste.", root),
            format!("The projects root '{}' does not exist.", root)
        ));
    }
    if !root_path.is_dir() {
        return Err(crate::tr!(
            format!("La radice dei progetti '{}' non e' una cartella.", root),
            format!("The projects root '{}' is not a folder.", root)
        ));
    }
    let canonical_root = root_path.canonicalize().map_err(|e| {
        crate::tr!(
            format!("Impossibile risolvere la radice dei progetti: {e}"),
            format!("Cannot resolve the projects root: {e}")
        )
    })?;

    let candidate_path = Path::new(candidate);
    let target = if candidate_path.is_absolute() {
        candidate_path.to_path_buf()
    } else {
        root_path.join(candidate_path)
    };

    if !target.exists() {
        return Err(crate::tr!(
            "La cartella specificata non esiste.",
            "The specified folder does not exist."
        )
        .to_string());
    }

    let canonical_target = target.canonicalize().map_err(|e| {
        crate::tr!(
            format!("Impossibile risolvere il percorso della cartella: {e}"),
            format!("Cannot resolve the folder path: {e}")
        )
    })?;

    if !canonical_target.is_dir() {
        return Err(crate::tr!(
            "Il percorso specificato non e' una cartella.",
            "The specified path is not a folder."
        )
        .to_string());
    }

    if canonical_target.parent() != Some(&canonical_root) {
        return Err(crate::tr!(
            "La cartella deve trovarsi direttamente sotto la radice dei progetti.",
            "The folder must sit directly under the projects root."
        )
        .to_string());
    }

    let result_str = canonical_target.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    if let Some(stripped) = result_str.strip_prefix(r"\\?\") {
        return Ok(stripped.to_string());
    }

    Ok(result_str)
}

#[cfg(test)]
mod tests {
    #[test]
    fn riga_fra_parentesi_e_cancelletto_nel_nome() {
        let parse = |raw: &str| {
            let (path, line) = super::parse_candidate(raw);
            (path, line)
        };
        assert_eq!(parse("src/foo.ts(42)"), ("src/foo.ts".into(), Some(42)));
        assert_eq!(parse("src/foo.ts (42,7)"), ("src/foo.ts".into(), Some(42)));
        assert_eq!(parse("src/foo.ts)"), ("src/foo.ts".into(), None));
        assert_eq!(parse("notes#1.md"), ("notes#1.md".into(), None));
        assert_eq!(parse("src/C#/Foo.cs:12"), ("src/C#/Foo.cs".into(), Some(12)));
        assert_eq!(parse("src/foo.ts#L12-L15"), ("src/foo.ts".into(), Some(12)));
        assert_eq!(parse("[src/foo.ts#A44A]"), ("src/foo.ts".into(), None));
    }

    #[cfg(windows)]
    use super::resolve_parent_dir;
    use super::{
        content_search_within, count_untracked_text_lines, file_git_rev, file_write, fuzzy_match_str,
        git_diff_stats_sync, git_last_commit, git_last_commit_sync,
        git_recent_commits, is_git_worktree,
        merge_name_status_numstat, parse_git_diff_stats, path_create_directory, path_create_file,
        path_rename, project_canonicalize_child_dir_sync, project_files_list,
        project_files_search, project_git_ignored, rename_via_temp, resolve_existing_entry,
        resolve_new_destination, resolve_path, resolve_project_file_sync, split_rel_path,
        validate_basename, Dirent, ProjectContentSearchResult,
    };
    use std::collections::HashSet;
    use std::fs;
    #[cfg(windows)]
    use std::process::Command;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("omp-studio-test-{}", name));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn i_media_si_leggono_solo_dal_progetto_e_dalla_cartella_di_omp() {
        let project = temp_dir("media-progetto");
        let outside = temp_dir("media-fuori");
        let generated = std::env::temp_dir().join("omp-media").join("omp-studio-test-media");
        fs::create_dir_all(&generated).unwrap();
        for dir in [&project, &outside, &generated] {
            fs::write(dir.join("voce.mp3"), b"x").unwrap();
            fs::write(dir.join("segreto.txt"), b"x").unwrap();
        }
        let root = project.to_str().unwrap();
        let read = |path: std::path::PathBuf| super::media_target(root, path.to_str().unwrap());
        assert!(super::media_target(root, "voce.mp3").is_ok());
        assert!(read(project.join("voce.mp3")).is_ok());
        assert!(read(generated.join("voce.mp3")).is_ok());
        assert!(read(outside.join("voce.mp3")).is_err());
        assert!(read(generated.join("../../omp-studio-test-media-fuori/voce.mp3")).is_err());
        assert!(read(project.join("segreto.txt")).is_err());
        assert!(read(project.join("assente.mp3")).is_err());
        for dir in [project, outside, generated] {
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[tokio::test]
    async fn il_salvataggio_attende_il_giro_delle_copie_sullo_stesso_repository() {
        // Un avanzamento automatico delle copie svuota il working tree con la
        // `SyncGuard` presa (`snapshot_advance`): un salvataggio che si infila
        // in quella finestra verrebbe cancellato dal `reset --hard`, e
        // l'editor col buffer pulito ricarica il vecchio contenuto. Il
        // salvataggio deve aspettare, non scrivere.
        let root = temp_dir("file-write-guard");
        fs::create_dir_all(root.join(".git")).unwrap();
        let project = root.to_string_lossy().to_string();
        let guard = crate::github::copies::SyncGuard::acquire(&project).unwrap();
        let pending = tokio::spawn({
            let project = project.clone();
            async move { file_write(project, "salvato.txt".to_string(), "contenuto".to_string()).await }
        });
        // Oltre un giro di attesa della guardia: il file non c'e' ancora.
        tokio::time::sleep(std::time::Duration::from_millis(450)).await;
        assert!(!pending.is_finished(), "il salvataggio non deve passare mentre il giro tiene la guardia");
        assert!(!root.join("salvato.txt").exists(), "nessuna scrittura a meta' del giro");
        drop(guard);
        pending.await.unwrap().unwrap();
        assert_eq!(fs::read_to_string(root.join("salvato.txt")).unwrap(), "contenuto");
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn un_salvataggio_fuori_da_un_repository_non_aspetta_nessuna_guardia() {
        // Fuori da git nessuna operazione delle copie puo' toccare questi
        // file: il salvataggio non deve pagare l'attesa di un giro che non
        // esiste (ne' un processo git di scoperta per ogni scrittura).
        let root = temp_dir("file-write-no-repo");
        let project = root.to_string_lossy().to_string();
        let guard = crate::github::copies::SyncGuard::acquire(&project).unwrap();
        file_write(project, "salvato.txt".to_string(), "contenuto".to_string()).await.unwrap();
        drop(guard);
        assert_eq!(fs::read_to_string(root.join("salvato.txt")).unwrap(), "contenuto");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn canonicalize_child_dir_accetta_figlio_diretto() {
        let root = temp_dir("canon-valid");
        let proj = root.join("mio-progetto");
        fs::create_dir_all(&proj).unwrap();

        let res =
            project_canonicalize_child_dir_sync(root.to_str().unwrap(), proj.to_str().unwrap());
        assert!(res.is_ok());
        let canonical = res.unwrap();
        assert!(canonical.ends_with("mio-progetto"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn canonicalize_child_dir_rifiuta_percorso_inesistente() {
        let root = temp_dir("canon-nonexistent");
        let res = project_canonicalize_child_dir_sync(
            root.to_str().unwrap(),
            root.join("inesistente").to_str().unwrap(),
        );
        assert!(res.is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn canonicalize_child_dir_rifiuta_file_regolare() {
        let root = temp_dir("canon-file");
        let file = root.join("app.txt");
        fs::write(&file, "test").unwrap();

        let res =
            project_canonicalize_child_dir_sync(root.to_str().unwrap(), file.to_str().unwrap());
        assert!(res.is_err());
        // Il messaggio dipende dalla lingua dell'interfaccia: accettiamo entrambe.
        let err = res.unwrap_err();
        assert!(
            err.contains("non e' una cartella") || err.contains("is not a folder"),
            "errore inatteso: {err}"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn canonicalize_child_dir_rifiuta_radice_stessa_e_annidati() {
        let root = temp_dir("canon-nested");
        let nested = root.join("a").join("b");
        fs::create_dir_all(&nested).unwrap();

        let res_root =
            project_canonicalize_child_dir_sync(root.to_str().unwrap(), root.to_str().unwrap());
        assert!(res_root.is_err());

        let res_nested =
            project_canonicalize_child_dir_sync(root.to_str().unwrap(), nested.to_str().unwrap());
        assert!(res_nested.is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn canonicalize_child_dir_rifiuta_symlink_verso_esterno() {
        let root = temp_dir("canon-symlink-root");
        let outside = temp_dir("canon-symlink-outside");
        let link = root.join("link_esterno");

        std::os::unix::fs::symlink(&outside, &link).unwrap();

        let res =
            project_canonicalize_child_dir_sync(root.to_str().unwrap(), link.to_str().unwrap());
        assert!(res.is_err());
        let err = res.unwrap_err();
        assert!(
            err.contains("direttamente sotto la radice") || err.contains("directly under the projects root"),
            "errore inatteso: {err}"
        );

        let _ = fs::remove_file(&link);
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn git_diff_stats_somma_testo_e_ignora_righe_binarie() {
        let stats =
            parse_git_diff_stats(b"12\t3\tsrc/main.rs\n-\t-\tstatic/icon.png\n4\t0\tREADME.md\n");

        assert_eq!(stats.additions, 16);
        assert_eq!(stats.deletions, 3);
        assert_eq!(stats.files, 3);
        assert!(stats.is_repo);
    }

    #[test]
    fn git_diff_stats_untracked_conta_ultima_riga_senza_newline() {
        let root = temp_dir("git-diff-untracked");
        let text = root.join("new.txt");
        let binary = root.join("new.bin");
        fs::write(&text, b"prima\nseconda").unwrap();
        fs::write(&binary, b"testo\0binario").unwrap();

        assert_eq!(count_untracked_text_lines(&text), Some(2));
        assert_eq!(count_untracked_text_lines(&binary), None);

        // Oltre 2 MB si contano solo le righe dei primi 2 MB: 3 MB di righe da
        // due byte valgono 1 Mi righe, non 1.5 Mi.
        let huge = root.join("huge.log");
        fs::write(&huge, "x\n".repeat(3 * 1024 * 1024 / 2)).unwrap();
        assert_eq!(count_untracked_text_lines(&huge), Some(1024 * 1024));
    }

    #[test]
    fn git_diff_stats_untracked_cache_hit_e_invalidazione() {
        let root = temp_dir("git-diff-cache");
        let text = root.join("cached.txt");
        fs::write(&text, b"line1\nline2\n").unwrap();

        // Prima lettura: calcola e inserisce in cache
        assert_eq!(count_untracked_text_lines(&text), Some(2));
        // Seconda lettura con stesso mtime e len: cache hit immediato
        assert_eq!(count_untracked_text_lines(&text), Some(2));

        // Modifica del file: lunghezza o mtime cambiano -> cache miss e ricalcolo
        fs::write(&text, b"line1\nline2\nline3\n").unwrap();
        assert_eq!(count_untracked_text_lines(&text), Some(3));
    }

    #[test]
    fn git_diff_stats_sync_non_repo_ritorna_default() {
        let root = temp_dir("non-repo-diff");
        let stats = git_diff_stats_sync(root.to_str().unwrap());
        assert!(!stats.is_repo);
        assert_eq!(stats.files, 0);
        assert_eq!(stats.additions, 0);
        assert_eq!(stats.deletions, 0);
    }

    /// Un repository nudo non e' una cartella di lavoro: `rev-parse
    /// --is-inside-work-tree` esce con 0 e stampa `false`. Guardando il solo
    /// codice d'uscita la tessera diceva «repository» con statistiche vuote, e
    /// `git grep` partiva per fallire con «this operation must be run in a work
    /// tree».
    #[test]
    fn un_repository_nudo_non_e_una_cartella_di_lavoro() {
        let root = temp_dir("bare-diff");
        let mut init = std::process::Command::new("git");
        init.current_dir(&root).args(["init", "-q", "--bare"]);
        crate::git_env::sanitize(&mut init);
        let ok = init.status().map(|status| status.success()).unwrap_or(false);
        assert!(ok, "git init --bare fallito");

        // Prova che il caso ha davvero la forma descritta: uscita 0, stdout `false`.
        let mut probe_cmd = std::process::Command::new("git");
        probe_cmd
            .current_dir(&root)
            .args(["rev-parse", "--is-inside-work-tree"]);
        crate::git_env::sanitize(&mut probe_cmd);
        let probe = probe_cmd.output().unwrap();
        assert!(probe.status.success(), "il bare repo esce comunque con 0");
        assert_eq!(probe.stdout.trim_ascii(), b"false");

        let stats = git_diff_stats_sync(root.to_str().unwrap());
        assert!(!stats.is_repo, "un bare repo non e' una cartella di lavoro");

        let rt = tokio::runtime::Runtime::new().unwrap();
        assert!(!rt.block_on(is_git_worktree(
            &root,
            std::time::Duration::from_secs(5)
        )));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn accetta_un_file_dentro_la_radice() {
        let root = temp_dir("dentro");
        fs::write(root.join("file.txt"), "x").unwrap();

        let resolved = resolve_path(root.to_str().unwrap(), "file.txt").unwrap();

        assert!(resolved.ends_with("file.txt"));
        assert!(resolved.starts_with(root.canonicalize().unwrap()));
    }

    #[test]
    fn accetta_un_file_non_ancora_esistente() {
        let root = temp_dir("nuovo");
        fs::create_dir(root.join("sub")).unwrap();

        let resolved = resolve_path(root.to_str().unwrap(), "sub/nuovo.txt").unwrap();

        assert!(resolved.ends_with("nuovo.txt"));
        assert!(resolved.starts_with(root.canonicalize().unwrap()));
    }

    #[test]
    fn rifiuta_la_risalita_fuori_dalla_radice() {
        let root = temp_dir("risalita");

        assert!(resolve_path(
            root.to_str().unwrap(),
            "../../windows/system32/drivers/etc/hosts"
        )
        .is_err());
    }

    /// Il caso che il conteggio dei componenti non vedeva: un collegamento dentro la
    /// radice che punta fuori. Su Windows si usa una junction, che non richiede
    /// privilegi ed e' il caso che si incontra davvero nei repository.
    #[test]
    fn rifiuta_un_collegamento_che_punta_fuori() {
        let root = temp_dir("link-radice");
        let fuori = temp_dir("link-fuori");
        fs::write(fuori.join("segreto.txt"), "x").unwrap();
        let dentro = root.join("scorciatoia");

        #[cfg(windows)]
        let creato = Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&dentro)
            .arg(&fuori)
            .output()
            .map(|out| out.status.success())
            .unwrap_or(false);
        #[cfg(not(windows))]
        let creato = std::os::unix::fs::symlink(&fuori, &dentro).is_ok();

        assert!(creato, "impossibile creare il collegamento di prova");
        assert!(
            dentro.join("segreto.txt").exists(),
            "il collegamento non attraversa"
        );

        assert!(resolve_path(root.to_str().unwrap(), "scorciatoia/segreto.txt").is_err());
    }

    #[test]
    fn risolve_file_con_formati_diversi() {
        let root = temp_dir("risolvi");
        fs::create_dir_all(root.join("src/lib")).unwrap();
        fs::write(root.join("AGENTS.md"), "test").unwrap();
        fs::write(root.join("src/lib/Editor.svelte"), "test").unwrap();

        let root_str = root.to_str().unwrap();

        // Percorso relativo esatto
        let r1 = resolve_project_file_sync(root_str, "AGENTS.md")
            .unwrap()
            .unwrap();
        assert_eq!(r1.rel_path, "AGENTS.md");
        assert_eq!(r1.line, None);

        // Case insensitive su nome file
        let r2 = resolve_project_file_sync(root_str, "agents.md")
            .unwrap()
            .unwrap();
        assert_eq!(r2.rel_path, "AGENTS.md");

        // Con numero di riga
        let r3 = resolve_project_file_sync(root_str, "src/lib/Editor.svelte:75")
            .unwrap()
            .unwrap();
        assert_eq!(r3.rel_path, "src/lib/Editor.svelte");
        assert_eq!(r3.line, Some(75));

        // Con riga e colonna
        let r4 = resolve_project_file_sync(root_str, "src/lib/Editor.svelte:75:10")
            .unwrap()
            .unwrap();
        assert_eq!(r4.rel_path, "src/lib/Editor.svelte");
        assert_eq!(r4.line, Some(75));

        // Con formato snapshot tool header
        let r5 = resolve_project_file_sync(root_str, "[src/lib/Editor.svelte#A44A:42-80]")
            .unwrap()
            .unwrap();
        assert_eq!(r5.rel_path, "src/lib/Editor.svelte");
        assert_eq!(r5.line, Some(42));

        // Con formato git diff
        let r6 = resolve_project_file_sync(root_str, "b/src/lib/Editor.svelte")
            .unwrap()
            .unwrap();
        assert_eq!(r6.rel_path, "src/lib/Editor.svelte");

        // Ricerca automatica di nome file isolato in sottocartella
        let r7 = resolve_project_file_sync(root_str, "Editor.svelte")
            .unwrap()
            .unwrap();
        assert_eq!(r7.rel_path, "src/lib/Editor.svelte");

        // Con punteggiatura finale
        let r8 = resolve_project_file_sync(root_str, "agents.md.")
            .unwrap()
            .unwrap();
        assert_eq!(r8.rel_path, "AGENTS.md");

        // Con virgolette o backtick
        let r9 = resolve_project_file_sync(root_str, "`AGENTS.md`")
            .unwrap()
            .unwrap();
        assert_eq!(r9.rel_path, "AGENTS.md");
    }

    #[test]
    fn unisce_name_status_e_numstat_sugli_stessi_path() {
        let status = b"M\tsrc/a.rs\nA\tsrc/b.rs\nR90\told.txt\tnew.txt\n";
        let numstat = b"12\t3\tsrc/a.rs\n0\t0\tsrc/b.rs\n5\t1\told.txt => new.txt\n";

        let files = merge_name_status_numstat(status, numstat);

        assert_eq!(files.len(), 3);
        let a = files.iter().find(|f| f.path == "src/a.rs").unwrap();
        assert_eq!(a.status, "M");
        assert_eq!(a.insertions, Some(12));
        assert_eq!(a.deletions, Some(3));
        let r = files.iter().find(|f| f.path == "new.txt").unwrap();
        assert_eq!(r.status, "R");
        assert_eq!(r.insertions, Some(5));
        assert_eq!(super::numstat_path("src/{old.rs => new.rs}"), "src/new.rs");
        assert_eq!(super::numstat_path("a/{b => }/c.rs"), "a/c.rs");
    }

    #[test]
    fn numstat_binario_restata_none() {
        let status = b"M\tbin.dat\n";
        let numstat = b"-\t-\tbin.dat\n";

        let files = merge_name_status_numstat(status, numstat);

        assert_eq!(files[0].insertions, None);
        assert_eq!(files[0].deletions, None);
    }

    /// L'albero oscura cio' che `.gitignore` esclude: una cartella ignorata
    /// arriva come voce unica, i file tracciati o non tracciati non compaiono.
    #[test]
    fn git_ignored_riduce_le_cartelle_e_salta_i_file_non_ignorati() {
        let root = temp_dir("git-ignored");
        let git = |args: &[&str]| {
            let mut cmd = std::process::Command::new("git");
            cmd.current_dir(&root).args(args);
            crate::git_env::sanitize(&mut cmd);
            let ok = cmd.status().map(|s| s.success()).unwrap_or(false);
            assert!(ok, "git {:?} fallito", args);
        };
        git(&["init", "-q"]);
        fs::write(root.join(".gitignore"), "build/\n*.log\n").unwrap();
        fs::create_dir_all(root.join("build/deep")).unwrap();
        fs::write(root.join("build/deep/out.js"), "x").unwrap();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/app.log"), "x").unwrap();
        fs::write(root.join("src/main.rs"), "x").unwrap();

        let rt = tokio::runtime::Runtime::new().unwrap();
        let mut ignored = rt
            .block_on(project_git_ignored(root.to_string_lossy().to_string()))
            .unwrap();
        ignored.sort();
        assert_eq!(
            ignored,
            vec!["build".to_string(), "src/app.log".to_string()]
        );

        let outside = temp_dir("git-ignored-fuori-repo");
        let none = rt
            .block_on(project_git_ignored(outside.to_string_lossy().to_string()))
            .unwrap();
        assert!(none.is_empty());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    // Questi scenari non devono dipendere da HEAD o dalla storia del progetto
    // su cui l'agente sta lavorando. fast-import prepara tre commit con un solo processo.
    struct HistoryRepository(std::path::PathBuf);

    impl Drop for HistoryRepository {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn history_repository(label: &str) -> HistoryRepository {
        use std::io::Write;
        use std::process::Stdio;

        let root = temp_dir(&format!("history-{label}-{}", std::process::id()));
        let repo = HistoryRepository(root);
        let git = || {
            let mut command = std::process::Command::new("git");
            command.current_dir(&repo.0);
            crate::git_env::sanitize(&mut command);
            command
        };
        let init = git().args(["-c", "init.defaultRefFormat=files", "init", "-q", "--initial-branch=main", "--object-format=sha1"]).output().unwrap();
        assert!(init.status.success(), "{}", String::from_utf8_lossy(&init.stderr));
        fs::write(repo.0.join(".git/config"), "[core]\nrepositoryformatversion = 0\nbare = false\n[maintenance]\nauto = false\n[gc]\nauto = 0\n").unwrap();

        let mut input = String::new();
        for (index, subject) in ["primo", "secondo", "terzo"].iter().enumerate() {
            let timestamp = 1_700_000_000 + index;
            let content = format!("versione {}\n", index + 1);
            let parent = if index == 0 { String::new() } else { format!("from :{index}\n") };
            input.push_str(&format!(
                "commit refs/heads/main\nmark :{}\nauthor Fixture <fixture@example.invalid> {timestamp} +0000\ncommitter Fixture <fixture@example.invalid> {timestamp} +0000\ndata {}\n{subject}\n{parent}M 100644 inline fixture.txt\ndata {}\n{content}\n",
                index + 1, subject.len(), content.len()
            ));
        }
        let mut importer = git().args(["fast-import", "--quiet"])
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().unwrap();
        importer.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        let imported = importer.wait_with_output().unwrap();
        assert!(imported.status.success(), "{}", String::from_utf8_lossy(&imported.stderr));
        repo
    }

    #[test]
    fn last_commit_su_repository_reale() {
        let repo = history_repository("last");
        let commit = tokio::runtime::Runtime::new().unwrap()
            .block_on(git_last_commit(repo.0.to_string_lossy().into_owned()))
            .unwrap().expect("la fixture contiene tre commit");
        assert_eq!(commit.subject, "terzo");
        assert_eq!(commit.author, "Fixture");
        assert_eq!(commit.time, 1_700_000_002);
        assert_eq!(commit.files[0].path, "fixture.txt");
    }

    #[test]
    fn recent_commits_limita_e_ordina() {
        let repo = history_repository("recent");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let path = repo.0.to_string_lossy().into_owned();
        let commits = rt.block_on(git_recent_commits(path.clone(), Some(2), None)).unwrap();
        assert_eq!(commits.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["terzo", "secondo"]);
        assert!(commits[0].time > commits[1].time);
        let older = rt.block_on(git_recent_commits(path.clone(), None, Some(commits[1].hash[..7].into()))).unwrap();
        assert_eq!(older.len(), 1);
        assert_eq!(older[0].hash, commits[1].hash);
        assert!(rt.block_on(git_recent_commits(path.clone(), None, Some("HEAD~1".into()))).is_err());
        let first = rt.block_on(git_recent_commits(path, Some(1), None)).unwrap();
        assert_eq!(first.iter().map(|c| &c.hash).collect::<Vec<_>>(), [&commits[0].hash]);
    }

    /// Git dentro una fixture, per preparare rev e riferimenti privati senza
    /// toccare repository reali.
    fn git_fixture(dir: &std::path::Path, args: &[&str]) -> String {
        let mut command = std::process::Command::new("git");
        command.current_dir(dir);
        crate::git_env::sanitize(&mut command);
        let output = command.args(args).output().unwrap();
        assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    /// S11-L1: solo HEAD, branch locali e commit della storia permessa; il
    /// genitore del diff dei commit lo risolve l'host e il root commit resta
    /// un'assenza legittima.
    #[test]
    fn file_git_rev_legge_revisioni_ammesse_e_risolve_il_genitore() {
        let repo = history_repository("revision");
        let root_dir = repo.0.clone();
        let path = root_dir.to_string_lossy().into_owned();
        let rt = tokio::runtime::Runtime::new().unwrap();

        let head = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), "HEAD".into(), None))
            .unwrap();
        let branch = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), "main".into(), None))
            .unwrap();
        let branch_parent = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), "main".into(), Some(true)))
            .unwrap();
        assert!(head.exists && branch.exists && branch_parent.exists);
        assert_eq!(head.content, "versione 3\n");
        assert_eq!(branch.content, "versione 3\n");
        assert_eq!(branch_parent.content, "versione 2\n");

        // Un branch locale diverso da quello corrente resta storia permessa.
        git_fixture(&root_dir, &["branch", "altra", "HEAD^"]);
        let other = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), "altra".into(), None))
            .unwrap();
        assert_eq!(other.content, "versione 2\n");

        // Oid completo: l'originale del diff e' il genitore, risolto qui.
        let older = git_fixture(&root_dir, &["rev-parse", "HEAD^"]);
        let older_file = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), older.clone(), None))
            .unwrap();
        assert_eq!(older_file.content, "versione 2\n");
        let older_parent = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), older, Some(true)))
            .unwrap();
        assert_eq!(older_parent.content, "versione 1\n");

        // Root commit: nessun genitore, assenza legittima e non un errore.
        let root_commit = git_fixture(&root_dir, &["rev-list", "--max-parents=0", "HEAD"]);
        let root_file = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), root_commit.clone(), None))
            .unwrap();
        assert_eq!(root_file.content, "versione 1\n");
        let root_parent = rt
            .block_on(file_git_rev(path.clone(), "fixture.txt".into(), root_commit, Some(true)))
            .unwrap();
        assert!(!root_parent.exists);
        assert_eq!(root_parent.content, "");

        // File assente a una revisione ammessa: assenza, non errore.
        let missing = rt
            .block_on(file_git_rev(path.clone(), "assente.txt".into(), "HEAD".into(), None))
            .unwrap();
        assert!(!missing.exists);
        assert_eq!(missing.content, "");
    }

    /// S11-L1: riferimenti privati e grammatica estesa vengono rifiutati, e un
    /// percorso assente non trasforma il rifiuto in `exists: false`.
    #[test]
    fn file_git_rev_rifiuta_riferimenti_privati_e_grammatica_estesa() {
        let repo = history_repository("revision-negata");
        let root_dir = repo.0.clone();
        let path = root_dir.to_string_lossy().into_owned();
        let rt = tokio::runtime::Runtime::new().unwrap();

        // Istantanea WIP come quelle protette dal permesso File e Git (A6): un
        // commit figlio di HEAD, raggiungibile solo da `refs/studio`.
        let tree = git_fixture(&root_dir, &["rev-parse", "HEAD^{tree}"]);
        let wip = git_fixture(
            &root_dir,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit-tree",
                tree.as_str(),
                "-p",
                "HEAD",
                "-m",
                "wip",
            ],
        );
        git_fixture(&root_dir, &["update-ref", "refs/studio/fixture/heads/main", wip.as_str()]);
        // Fixture positiva: quel blob esiste davvero e `git show` lo legge.
        let wip_spec = format!("{wip}:fixture.txt");
        assert_eq!(git_fixture(&root_dir, &["show", wip_spec.as_str()]), "versione 3");

        let short = wip[..7].to_string();
        for rev in [
            wip.as_str(),
            short.as_str(),
            "refs/studio/fixture/heads/main",
            "refs/heads/main",
            "HEAD~1",
            "HEAD^",
            "@{0}",
            "stash@{0}",
            "--no-pager",
        ] {
            assert!(
                rt.block_on(file_git_rev(path.clone(), "fixture.txt".into(), rev.to_string(), None))
                    .is_err(),
                "revisione non ammessa accettata: {rev}"
            );
        }
        // Il file assente non nasconde il rifiuto della revisione.
        assert!(rt
            .block_on(file_git_rev(path.clone(), "assente.txt".into(), wip.clone(), None))
            .is_err());

        for rel in [
            "../fuori.toml",
            "/etc/passwd",
            "C:/Windows/win.ini",
            "a/../../b",
            "",
            ".",
            "\\..\\fuori.toml",
        ] {
            assert!(
                rt.block_on(file_git_rev(path.clone(), rel.to_string(), "HEAD".into(), None))
                    .is_err(),
                "percorso fuori progetto accettato: {rel}"
            );
        }
    }

    #[test]
    fn basename_validazione() {
        assert!(validate_basename("file.txt").is_ok());
        assert!(validate_basename("my-dir_123").is_ok());
        assert!(validate_basename("file with spaces.png").is_ok());
        assert!(validate_basename("İtem.txt").is_ok());

        assert!(validate_basename("").is_err());
        assert!(validate_basename("   ").is_err());
        assert!(validate_basename(".").is_err());
        assert!(validate_basename("..").is_err());
        assert!(validate_basename(" . ").is_err());
        assert!(validate_basename(" .. ").is_err());
        assert!(validate_basename("a/b").is_err());
        assert!(validate_basename("a\\b").is_err());
        assert!(validate_basename("name\0bad").is_err());

        #[cfg(windows)]
        {
            assert!(validate_basename("C:evil.txt").is_err());
            assert!(validate_basename("D:").is_err());
            assert!(validate_basename("file:stream").is_err());
            assert!(validate_basename("foo:bar").is_err());
        }

        #[cfg(not(windows))]
        {
            assert!(validate_basename("file:meta").is_ok());
            assert!(validate_basename("foo:bar").is_ok());
        }
    }

    #[test]
    fn creazione_file_e_collisione() {
        let root = temp_dir("create-file");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let root_str = root.to_str().unwrap().to_string();

        // Creazione file in radice
        let d1 = rt
            .block_on(path_create_file(
                root_str.clone(),
                "".to_string(),
                "nuovo.txt".to_string(),
            ))
            .unwrap();
        assert_eq!(d1.name, "nuovo.txt");
        assert_eq!(d1.path, "nuovo.txt");
        assert!(!d1.is_dir);
        assert!(root.join("nuovo.txt").is_file());

        // Creazione in sottocartella
        fs::create_dir(root.join("sub")).unwrap();
        let d2 = rt
            .block_on(path_create_file(
                root_str.clone(),
                "sub".to_string(),
                "nested.txt".to_string(),
            ))
            .unwrap();
        assert_eq!(d2.name, "nested.txt");
        assert_eq!(d2.path, "sub/nested.txt");
        assert!(!d2.is_dir);
        assert!(root.join("sub/nested.txt").is_file());

        // Collisione: tentare di ricreare lo stesso file deve fallire
        let err_coll = rt.block_on(path_create_file(
            root_str.clone(),
            "".to_string(),
            "nuovo.txt".to_string(),
        ));
        assert!(err_coll.is_err());

        // Traversal nel genitore deve fallire
        let err_trav = rt.block_on(path_create_file(
            root_str,
            "../../fuori".to_string(),
            "hacked.txt".to_string(),
        ));
        assert!(err_trav.is_err());
    }

    #[test]
    fn creazione_cartella_singolo_livello() {
        let root = temp_dir("create-dir");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let root_str = root.to_str().unwrap().to_string();

        // Creazione cartella in radice
        let d1 = rt
            .block_on(path_create_directory(
                root_str.clone(),
                "".to_string(),
                "assets".to_string(),
            ))
            .unwrap();
        assert_eq!(d1.name, "assets");
        assert_eq!(d1.path, "assets");
        assert!(d1.is_dir);
        assert!(root.join("assets").is_dir());

        // Collisione con cartella esistente
        let err_coll = rt.block_on(path_create_directory(
            root_str.clone(),
            "".to_string(),
            "assets".to_string(),
        ));
        assert!(err_coll.is_err());

        // Singolo livello: creazione sotto genitore inesistente fallisce
        let err_nonexistent_parent = rt.block_on(path_create_directory(
            root_str,
            "inesistente/path".to_string(),
            "child".to_string(),
        ));
        assert!(err_nonexistent_parent.is_err());
    }

    #[test]
    fn rinomina_file_e_cartella() {
        let root = temp_dir("rename");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let root_str = root.to_str().unwrap().to_string();

        fs::write(root.join("vecchio.txt"), "dati").unwrap();
        fs::create_dir_all(root.join("sub/old_dir")).unwrap();

        // Rinomina file in radice
        let d1 = rt
            .block_on(path_rename(
                root_str.clone(),
                "vecchio.txt".to_string(),
                "nuovo.txt".to_string(),
            ))
            .unwrap();
        assert_eq!(d1.name, "nuovo.txt");
        assert_eq!(d1.path, "nuovo.txt");
        assert!(!d1.is_dir);
        assert!(!root.join("vecchio.txt").exists());
        assert!(root.join("nuovo.txt").is_file());

        // Rinomina cartella annidata
        let d2 = rt
            .block_on(path_rename(
                root_str.clone(),
                "sub/old_dir".to_string(),
                "new_dir".to_string(),
            ))
            .unwrap();
        assert_eq!(d2.name, "new_dir");
        assert_eq!(d2.path, "sub/new_dir");
        assert!(d2.is_dir);
        assert!(!root.join("sub/old_dir").exists());
        assert!(root.join("sub/new_dir").is_dir());

        // Collisione su rinomina
        fs::write(root.join("esiste.txt"), "e").unwrap();
        let err_coll = rt.block_on(path_rename(
            root_str.clone(),
            "nuovo.txt".to_string(),
            "esiste.txt".to_string(),
        ));
        assert!(err_coll.is_err());

        // Rinomina della radice vietata
        let err_root = rt.block_on(path_rename(
            root_str,
            "".to_string(),
            "altra_radice".to_string(),
        ));
        assert!(err_root.is_err());
    }

    fn residui_rinomina(dir: &std::path::Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(".omp-rename."))
            .collect()
    }

    /// Nomi effettivamente presenti sul disco, ordinati. Su un filesystem
    /// case-insensitive `exists()` non distingue `foo` da `Foo`: solo la
    /// lettura della directory dice quale nome e' stato registrato.
    fn nomi_su_disco(dir: &std::path::Path) -> Vec<String> {
        let mut nomi: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect();
        nomi.sort();
        nomi
    }

    /// Messaggio d'errore di una rinomina che deve fallire. Evita
    /// `unwrap_err`, che pretenderebbe `Debug` su `Dirent`: un tipo di
    /// produzione non deve derivare tratti solo per i test.
    fn errore_di(esito: Result<Dirent, String>) -> String {
        match esito {
            Ok(dirent) => panic!("rinomina riuscita inattesa su '{}'", dirent.path),
            Err(errore) => errore,
        }
    }

    /// S21: su APFS e NTFS la destinazione con case diverso risolve alla
    /// sorgente. La rinomina deve comunque cambiare il nome sul disco, senza
    /// lasciare temporanei.
    #[test]
    fn rinomina_solo_di_case() {
        let root = temp_dir("rename-case");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let root_str = root.to_str().unwrap().to_string();

        fs::write(root.join("appunti.txt"), "dati").unwrap();
        fs::create_dir(root.join("componenti")).unwrap();
        fs::write(root.join("componenti/interno.txt"), "figlio").unwrap();

        let d1 = rt
            .block_on(path_rename(
                root_str.clone(),
                "appunti.txt".to_string(),
                "Appunti.txt".to_string(),
            ))
            .unwrap();
        assert_eq!(d1.name, "Appunti.txt");
        assert_eq!(d1.path, "Appunti.txt");
        assert!(!d1.is_dir);

        let d2 = rt
            .block_on(path_rename(
                root_str,
                "componenti".to_string(),
                "Componenti".to_string(),
            ))
            .unwrap();
        assert_eq!(d2.name, "Componenti");
        assert!(d2.is_dir);

        assert_eq!(
            nomi_su_disco(&root),
            vec!["Appunti.txt".to_string(), "Componenti".to_string()]
        );
        assert_eq!(
            fs::read_to_string(root.join("Appunti.txt")).unwrap(),
            "dati"
        );
        // La cartella e' stata rinominata, non ricreata: il figlio c'e' ancora
        assert_eq!(
            fs::read_to_string(root.join("Componenti/interno.txt")).unwrap(),
            "figlio"
        );
        assert!(residui_rinomina(&root).is_empty());
    }

    /// S21: il rilassamento della collisione vale solo per lo stesso elemento.
    /// Un nome diverso, o un nome che differisce solo per il case su un
    /// filesystem case-sensitive, resta un errore e non tocca nulla.
    #[test]
    fn collisione_reale_rifiutata_su_rinomina() {
        let root = temp_dir("rename-collisione");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let root_str = root.to_str().unwrap().to_string();

        fs::write(root.join("uno.txt"), "1").unwrap();
        fs::write(root.join("due.txt"), "2").unwrap();

        let err = errore_di(rt.block_on(path_rename(
            root_str.clone(),
            "uno.txt".to_string(),
            "due.txt".to_string(),
        )));
        // Il messaggio dipende dalla lingua dell'interfaccia: accettiamo entrambe.
        assert!(
            err.contains("esiste gia'") || err.contains("already exists"),
            "errore inatteso: {}",
            err
        );
        assert_eq!(fs::read_to_string(root.join("uno.txt")).unwrap(), "1");
        assert_eq!(fs::read_to_string(root.join("due.txt")).unwrap(), "2");
        assert!(residui_rinomina(&root).is_empty());

        // Su un filesystem case-sensitive due nomi che differiscono solo per
        // il case sono elementi distinti: la rinomina resta una collisione.
        fs::write(root.join("sonda"), "s").unwrap();
        let case_sensitive = fs::read_to_string(root.join("SONDA")).is_err();
        if case_sensitive {
            fs::write(root.join("TRE.txt"), "3").unwrap();
            fs::write(root.join("tre.txt"), "4").unwrap();

            let err_case = errore_di(rt.block_on(path_rename(
                root_str,
                "tre.txt".to_string(),
                "TRE.txt".to_string(),
            )));
            assert!(
                err_case.contains("esiste gia'") || err_case.contains("already exists"),
                "errore inatteso: {}",
                err_case
            );
            assert_eq!(fs::read_to_string(root.join("TRE.txt")).unwrap(), "3");
            assert_eq!(fs::read_to_string(root.join("tre.txt")).unwrap(), "4");
        }
    }

    /// S21: se il secondo passo della rinomina in due passi fallisce,
    /// l'elemento torna al nome originale e la directory resta pulita.
    /// Su POSIX `rename` di un file su una directory esistente non riesce:
    /// e' il modo piu' diretto per far fallire il secondo passo.
    #[test]
    fn rinomina_in_due_passi_ripristina_dopo_un_errore() {
        let root = temp_dir("rename-ripristino");
        let sorgente = root.join("file.txt");
        let destinazione = root.join("ostacolo");
        fs::write(&sorgente, "dati").unwrap();
        fs::create_dir(&destinazione).unwrap();
        fs::write(destinazione.join("dentro.txt"), "x").unwrap();

        let errore = rename_via_temp(&sorgente, &destinazione).unwrap_err();

        assert!(
            errore.raw_os_error().is_some(),
            "errore inatteso: {}",
            errore
        );
        assert_eq!(fs::read_to_string(&sorgente).unwrap(), "dati");
        assert!(destinazione.join("dentro.txt").is_file());
        assert!(
            residui_rinomina(&root).is_empty(),
            "temporaneo rimasto: {:?}",
            residui_rinomina(&root)
        );
    }

    #[test]
    fn radice_e_traversal_protetti() {
        let root = temp_dir("root-prot");
        let root_str = root.to_str().unwrap();

        assert!(split_rel_path("").is_err());
        assert!(split_rel_path(".").is_err());
        assert!(split_rel_path("/").is_err());
        assert!(resolve_existing_entry(root_str, "").is_err());
        assert!(resolve_existing_entry(root_str, ".").is_err());

        assert!(resolve_new_destination(root_str, "../..", "evil.txt").is_err());
        assert!(resolve_new_destination(root_str, "sub/../../fuori", "evil.txt").is_err());
    }

    #[test]
    fn symlink_e_junction_leaf_non_seguito() {
        let root = temp_dir("link-leaf");
        let fuori = temp_dir("link-fuori-dest");
        fs::write(fuori.join("segreto.txt"), "contenuto protetto").unwrap();
        let dentro_link = root.join("collegamento");

        #[cfg(windows)]
        let creato = Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&dentro_link)
            .arg(&fuori)
            .output()
            .map(|out| out.status.success())
            .unwrap_or(false);
        #[cfg(not(windows))]
        let creato = std::os::unix::fs::symlink(&fuori, &dentro_link).is_ok();

        assert!(creato, "impossibile creare il collegamento per il test");

        let root_str = root.to_str().unwrap();

        // Risoluzione dell'entry del link: punta al link dentro il workspace, NON al target fuori
        let (entry_path, parent_rel, leaf_name, _is_dir) =
            resolve_existing_entry(root_str, "collegamento").unwrap();
        assert_eq!(leaf_name, "collegamento");
        assert_eq!(parent_rel, "");
        assert_eq!(
            entry_path,
            root.canonicalize().unwrap().join("collegamento")
        );

        // Rinomina del link: deve rinominare il collegamento senza toccare o spostare la cartella esterna
        let rt = tokio::runtime::Runtime::new().unwrap();
        let d = rt
            .block_on(path_rename(
                root_str.to_string(),
                "collegamento".to_string(),
                "collegamento_rinominato".to_string(),
            ))
            .unwrap();
        assert_eq!(d.name, "collegamento_rinominato");
        assert!(root.join("collegamento_rinominato").exists());
        assert!(!root.join("collegamento").exists());
        // La cartella esterna e il suo file rimangono intatti
        assert!(fuori.join("segreto.txt").exists());

        // Attraversamento oltre il link verso l'esterno: viene bloccato perche' il genitore esce da base
        assert!(resolve_existing_entry(root_str, "collegamento_rinominato/segreto.txt").is_err());
    }
    #[test]
    fn fuzzy_match_ranking_e_boundaries() {
        let res1 = fuzzy_match_str("FileTree.svelte", "ftr");
        assert!(res1.is_some());
        let (score1, indices1) = res1.unwrap();
        assert_eq!(indices1, vec![0, 4, 5]); // F, T, r
        assert!(score1 > 0);

        let res2 = fuzzy_match_str("format_tree.ts", "ftr");
        assert!(res2.is_some());
        let (_, indices2) = res2.unwrap();
        assert_eq!(indices2, vec![0, 7, 8]); // f, t, r

        // Ricerca senza match
        assert!(fuzzy_match_str("FileTree.svelte", "xyz").is_none());
    }

    #[test]
    fn ricerca_file_progetto_con_esclusioni_e_ranking() {
        let root = temp_dir("search-files");
        let root_str = root.to_str().unwrap().to_string();

        // Struttura fittizia
        fs::create_dir_all(root.join("src/lib/components")).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(root.join(".git/objects")).unwrap();
        fs::create_dir_all(root.join("target/debug")).unwrap();

        fs::write(
            root.join("src/lib/components/FileTree.svelte"),
            "<script></script>",
        )
        .unwrap();
        fs::write(
            root.join("src/lib/components/TopBar.svelte"),
            "<script></script>",
        )
        .unwrap();
        fs::write(root.join("src/lib/icons.ts"), "export const a = 1;").unwrap();
        fs::write(root.join("README.md"), "# Progetto").unwrap();

        // File nelle cartelle ignorate (non devono comparire)
        fs::write(root.join("node_modules/pkg/index.js"), "console.log(1);").unwrap();
        fs::write(root.join(".git/objects/blob.txt"), "git data").unwrap();
        fs::write(root.join("target/debug/build.log"), "build data").unwrap();

        let rt = tokio::runtime::Runtime::new().unwrap();

        // Ricerca per nome file
        let results_ftr = rt
            .block_on(project_files_search(
                root_str.clone(),
                "ftree".to_string(),
                None,
            ))
            .unwrap();
        assert!(!results_ftr.is_empty());
        assert_eq!(results_ftr[0].name, "FileTree.svelte");
        assert_eq!(results_ftr[0].path, "src/lib/components/FileTree.svelte");

        // Nessun file da node_modules o .git deve essere presente
        for r in &results_ftr {
            assert!(!r.path.starts_with("node_modules"));
            assert!(!r.path.starts_with(".git"));
            assert!(!r.path.starts_with("target"));
        }

        // Ricerca con slash nel percorso
        let results_slash = rt
            .block_on(project_files_search(
                root_str.clone(),
                "comp/top".to_string(),
                None,
            ))
            .unwrap();
        assert!(!results_slash.is_empty());
        assert_eq!(results_slash[0].name, "TopBar.svelte");

        // Ricerca vuota ritorna vettore vuoto
        let results_empty = rt
            .block_on(project_files_search(root_str, "".to_string(), None))
            .unwrap();
        assert!(results_empty.is_empty());
    }

    #[test]
    fn lista_file_progetto_con_esclusioni() {
        let dir = temp_dir("project-files-list");
        let root_str = dir.to_str().unwrap().to_string();

        fs::create_dir_all(dir.join("src/lib")).unwrap();
        fs::create_dir_all(dir.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(dir.join(".git/objects")).unwrap();
        fs::create_dir_all(dir.join("dist/bundle")).unwrap();

        fs::write(dir.join("src/lib/auth.ts"), "auth").unwrap();
        fs::write(dir.join("src/main.ts"), "main").unwrap();
        fs::write(dir.join("node_modules/pkg/index.js"), "noise").unwrap();
        fs::write(dir.join(".git/config"), "noise").unwrap();
        fs::write(dir.join("dist/bundle/app.js"), "noise").unwrap();

        let rt = tokio::runtime::Runtime::new().unwrap();
        let files = rt.block_on(project_files_list(root_str, None)).unwrap();

        assert_eq!(files.len(), 2);
        let set: HashSet<String> = files.into_iter().collect();
        assert!(set.contains("src/lib/auth.ts"));
        assert!(set.contains("src/main.ts"));
    }

    #[test]
    fn fuzzy_match_unicode_espansione_i_e_range() {
        // 'İ' (U+0130) si espande in 2 caratteri lowercase ('i' + U+0307)
        let target = "İtem.txt";
        let res = fuzzy_match_str(target, "item");
        assert!(res.is_some());
        let (score, indices) = res.unwrap();
        assert!(score > 0);
        // Tutti gli indici devono essere all'interno del range di caratteri dell'originale target (0..8)
        let orig_char_count = target.chars().count();
        for &idx in &indices {
            assert!(
                idx < orig_char_count,
                "indice {} fuori range ({})",
                idx,
                orig_char_count
            );
        }
        // Indici validi e deduplicati
        assert_eq!(indices, vec![0, 1, 2, 3]);

        // Match su 'İ' con query 'İ'
        let res_exact = fuzzy_match_str(target, "İ");
        assert!(res_exact.is_some());
        let (_, indices_exact) = res_exact.unwrap();
        // L'indice deve essere deduplicato a [0] (e non duplicato [0, 0])
        assert_eq!(indices_exact, vec![0]);

        // Stringa con multiple espansioni Unicode
        let multi = "İ_İ.txt";
        let res_multi = fuzzy_match_str(multi, "ii");
        assert!(res_multi.is_some());
        let (_, indices_multi) = res_multi.unwrap();
        let multi_char_count = multi.chars().count();
        for &idx in &indices_multi {
            assert!(idx < multi_char_count, "indice {} fuori range", idx);
        }
        assert_eq!(indices_multi, vec![0, 2]);

        // Nessun panic su stringhe speciali o query senza match
        assert!(fuzzy_match_str("İ", "xyz").is_none());
        assert_eq!(fuzzy_match_str("İ", "İ").unwrap().1, vec![0]);
    }

    #[test]
    #[cfg(windows)]
    fn protezione_prefissi_windows_due_punti_e_traversal() {
        let root = temp_dir("windows-traversal");
        let root_str = root.to_str().unwrap().to_string();
        let rt = tokio::runtime::Runtime::new().unwrap();

        // Tentativi di creare file con prefissi Windows drive o due punti
        let err_drive = rt.block_on(path_create_file(
            root_str.clone(),
            "".to_string(),
            "C:evil.txt".to_string(),
        ));
        assert!(err_drive.is_err());

        let err_stream = rt.block_on(path_create_file(
            root_str.clone(),
            "".to_string(),
            "test.txt:stream".to_string(),
        ));
        assert!(err_stream.is_err());

        // Tentativi di creare directory con prefissi Windows drive o due punti
        let err_dir_drive = rt.block_on(path_create_directory(
            root_str.clone(),
            "".to_string(),
            "D:cartella".to_string(),
        ));
        assert!(err_dir_drive.is_err());

        // Tentativi di rinomina verso nomi con prefissi Windows o due punti
        fs::write(root.join("innocuo.txt"), "dati").unwrap();
        let err_rename_drive = rt.block_on(path_rename(
            root_str.clone(),
            "innocuo.txt".to_string(),
            "C:fuga.txt".to_string(),
        ));
        assert!(err_rename_drive.is_err());

        let err_rename_stream = rt.block_on(path_rename(
            root_str.clone(),
            "innocuo.txt".to_string(),
            "innocuo.txt:hidden".to_string(),
        ));
        assert!(err_rename_stream.is_err());

        // Tentativi con genitore contenente prefisso drive o due punti
        assert!(resolve_parent_dir(&root, "C:sub").is_err());
        assert!(resolve_parent_dir(&root, "sub:bad").is_err());
        assert!(split_rel_path("C:evil.txt").is_err());
        assert!(split_rel_path("folder/file:stream").is_err());
        assert!(resolve_new_destination(&root_str, "C:sub", "file.txt").is_err());
        assert!(resolve_new_destination(&root_str, "", "C:file.txt").is_err());
    }

    #[test]
    #[cfg(not(windows))]
    fn posix_accetta_due_punti_nel_nome() {
        let root = temp_dir("posix-colons");
        let root_str = root.to_str().unwrap().to_string();
        let rt = tokio::runtime::Runtime::new().unwrap();

        // Su POSIX 'file:meta' e' un nome valido dentro il workspace
        let d = rt
            .block_on(path_create_file(
                root_str.clone(),
                "".to_string(),
                "file:meta".to_string(),
            ))
            .unwrap();
        assert_eq!(d.name, "file:meta");
        assert!(root.join("file:meta").is_file());

        // Rinomina con due punti su POSIX
        let d_ren = rt
            .block_on(path_rename(
                root_str.clone(),
                "file:meta".to_string(),
                "file:meta:v2".to_string(),
            ))
            .unwrap();
        assert_eq!(d_ren.name, "file:meta:v2");
        assert!(root.join("file:meta:v2").is_file());
        assert!(!root.join("file:meta").exists());
    }

    /// Scadenza generosa: i contratti sotto test sono confini e ordinamenti,
    /// non il tetto temporale, che ha un test dedicato. Con i 250 ms di
    /// produzione questi test diventerebbero flaky sotto carico parallelo.
    fn search(root: &std::path::Path, candidates: &[&str]) -> ProjectContentSearchResult {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(content_search_within(
            root.to_str().unwrap(),
            candidates.iter().map(|c| c.to_string()).collect(),
            std::time::Duration::from_secs(30),
        ))
    }

    #[test]
    fn content_search_exact_path_line_column_and_excerpt() {
        let root = temp_dir("cs-exact");
        let src_dir = root.join("src");
        fs::create_dir_all(&src_dir).unwrap();
        let file_body = "fn line1() {}\nfn line2() {}\nconst UNIQUE_NEEDLE: &str = \"found_it\";\nfn line4() {}\nfn line5() {}\n";
        fs::write(src_dir.join("main.rs"), file_body).unwrap();

        let res = search(&root, &["UNIQUE_NEEDLE"]);

        assert_eq!(res.literal, "UNIQUE_NEEDLE");
        assert_eq!(res.matches.len(), 1);
        let m = &res.matches[0];
        assert_eq!(m.path, "src/main.rs");
        assert_eq!(m.line, 3);
        assert_eq!(m.column, Some(7));
        assert_eq!(m.matched_text, "UNIQUE_NEEDLE");
        assert!(m.excerpt.contains("fn line1()"));
        assert!(m.excerpt.contains("const UNIQUE_NEEDLE"));
        assert!(m.excerpt.contains("fn line5()"));
        assert_eq!(res.omitted, 0);
    }

    #[test]
    fn content_search_longest_first_and_early_stop() {
        let root = temp_dir("cs-longest");
        fs::write(
            root.join("file.rs"),
            "let alpha_beta_gamma = 1;\nlet alpha_beta = 2;\n",
        )
        .unwrap();

        // Il primo candidato utile vince e ferma la ricerca.
        let res = search(&root, &["alpha_beta_gamma", "alpha_beta"]);
        assert_eq!(res.literal, "alpha_beta_gamma");
        assert_eq!(res.matches.len(), 1);

        // Un candidato senza match non interrompe la scala verso il successivo.
        let res2 = search(&root, &["non_existent_token", "alpha_beta"]);
        assert_eq!(res2.literal, "alpha_beta");
        assert_eq!(res2.matches.len(), 2);
    }

    #[test]
    fn content_search_exclusions() {
        let root = temp_dir("cs-exclusions");
        let dirs = &[
            ".git",
            ".vs",
            "bin",
            "obj",
            "packages",
            "node_modules",
            "dist",
            "build",
            "target",
        ];
        for d in dirs {
            let p = root.join(d);
            fs::create_dir_all(&p).unwrap();
            fs::write(p.join("dummy.txt"), "target_token_forbidden").unwrap();
        }
        let src = root.join("src");
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("valid.txt"), "target_token_forbidden").unwrap();

        let res = search(&root, &["target_token_forbidden"]);

        assert_eq!(res.matches.len(), 1);
        assert_eq!(res.matches[0].path, "src/valid.txt");
    }

    #[test]
    fn content_search_binary_file_skipped() {
        let root = temp_dir("cs-binary");
        fs::write(root.join("binary.dat"), b"hello\x00binary_token_world").unwrap();
        fs::write(root.join("text.txt"), "hello binary_token_world").unwrap();

        let res = search(&root, &["binary_token_world"]);

        assert_eq!(res.matches.len(), 1);
        assert_eq!(res.matches[0].path, "text.txt");
    }

    #[test]
    fn content_search_bounds_and_omitted_count() {
        let root = temp_dir("cs-bounds");
        for i in 1..=7 {
            fs::write(root.join(format!("file_{}.txt", i)), "repeated_token").unwrap();
        }

        // Tetto di 5 file distinti, con conteggio degli scartati.
        let res = search(&root, &["repeated_token"]);
        let unique_files: HashSet<_> = res.matches.iter().map(|m| m.path.clone()).collect();
        assert_eq!(unique_files.len(), 5);
        assert_eq!(res.matches.len(), 5);
        assert_eq!(res.omitted, 2);

        let mut content = String::new();
        for _ in 0..20 {
            content.push_str("line_needle\n");
        }
        fs::write(root.join("many_lines.txt"), content).unwrap();

        // Tetto di 12 match complessivi e payload entro 8 KiB.
        let res_matches = search(&root, &["line_needle"]);
        assert_eq!(res_matches.matches.len(), 12);
        assert_eq!(res_matches.omitted, 8);
        assert!(serde_json::to_vec(&res_matches).unwrap().len() <= 8192);
    }

    #[test]
    fn content_search_confinement_and_symlink_escape() {
        let root = temp_dir("cs-confinement");
        let outside = temp_dir("cs-outside");
        fs::write(outside.join("secret.txt"), "outside_secret_token").unwrap();

        let link_path = root.join("link_outside");
        #[cfg(windows)]
        let link_created = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&link_path)
            .arg(&outside)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        #[cfg(not(windows))]
        let link_created = std::os::unix::fs::symlink(&outside, &link_path).is_ok();

        let res = search(&root, &["outside_secret_token"]);

        if link_created {
            assert_eq!(res.matches.len(), 0);
        }
    }

    #[test]
    fn content_search_fallback_non_git() {
        let root = temp_dir("cs-non-git");
        fs::write(root.join("plain.txt"), "non_git_plain_token").unwrap();

        let res = search(&root, &["non_git_plain_token"]);

        assert_eq!(res.literal, "non_git_plain_token");
        assert_eq!(res.matches.len(), 1);
        assert_eq!(res.matches[0].path, "plain.txt");
    }

    #[test]
    fn content_search_degrada_a_vuoto_su_errori_e_scadenza() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let generous = std::time::Duration::from_secs(30);

        // Radice inesistente: nessun errore mostrato all'utente.
        let res = rt.block_on(content_search_within(
            "Z:/non/existent/path/for/sure",
            vec!["token".to_string()],
            generous,
        ));
        assert_eq!(res, ProjectContentSearchResult::empty());

        let root = temp_dir("cs-empty-cand");
        let root_str = root.to_str().unwrap();

        let res2 = rt.block_on(content_search_within(root_str, vec![], generous));
        assert_eq!(res2, ProjectContentSearchResult::empty());

        // Candidati vuoti o troppo corti non producono ricerche.
        let res3 = rt.block_on(content_search_within(
            root_str,
            vec!["   ".to_string(), "".to_string(), "abc".to_string()],
            generous,
        ));
        assert_eq!(res3, ProjectContentSearchResult::empty());

        // Scadenza gia' esaurita: risultato vuoto invece di attesa.
        fs::write(root.join("hit.txt"), "deadline_probe_token").unwrap();
        let res4 = rt.block_on(content_search_within(
            root_str,
            vec!["deadline_probe_token".to_string()],
            std::time::Duration::ZERO,
        ));
        assert_eq!(res4, ProjectContentSearchResult::empty());
    }

    /// PF-Q5 / PERF-001: l'ultimo commit con un solo processo deve coincidere
    /// con la vecchia catena `log -1` + `diff-tree --name-status` +
    /// `diff-tree --numstat`, rinomine comprese.
    #[test]
    fn last_commit_single_process_equivale_ai_tre_comandi() {
        let root = temp_dir("git-last-commit-q5");
        git_fixture(&root, &["init", "-q", "--initial-branch=main"]);
        fs::write(root.join("a.txt"), "uno\ndue\n").unwrap();
        fs::write(root.join("b.txt"), "tre\n").unwrap();
        git_fixture(&root, &["add", "-A"]);
        git_fixture(&root, &["-c", "user.name=P", "-c", "user.email=p@e", "commit", "-q", "-m", "primo"]);
        fs::write(root.join("a.txt"), "uno\ndue\ntre\n").unwrap();
        git_fixture(&root, &["mv", "b.txt", "c.txt"]);
        fs::write(root.join("nuovo.txt"), "x\n").unwrap();
        git_fixture(&root, &["add", "-A"]);
        git_fixture(&root, &["-c", "user.name=P", "-c", "user.email=p@e", "commit", "-q", "-m", "secondo"]);

        let combined = git_last_commit_sync(root.to_str().unwrap()).unwrap().expect("commit");
        // La vecchia catena: tre processi, stesso parser.
        let sep = '\u{1f}';
        let fmt = format!("%H{sep}%h{sep}%an{sep}%at{sep}%s");
        let header = git_fixture(&root, &["log", "-1", &format!("--pretty=format:{fmt}")]);
        let parts: Vec<&str> = header.split(sep).collect();
        let hash = parts[0];
        let status = git_fixture(
            &root,
            &["diff-tree", "--no-commit-id", "--name-status", "-r", "-M", hash],
        );
        let numstat = git_fixture(
            &root,
            &["diff-tree", "--no-commit-id", "--numstat", "-r", "-M", hash],
        );
        let expected_files = merge_name_status_numstat(status.as_bytes(), numstat.as_bytes());
        assert_eq!(combined.files.len(), expected_files.len(), "stessi file");
        for (got, want) in combined.files.iter().zip(expected_files.iter()) {
            assert_eq!(
                (&got.path, &got.status, got.insertions, got.deletions),
                (&want.path, &want.status, want.insertions, want.deletions)
            );
        }
        assert_eq!(combined.hash, hash);
        assert_eq!(combined.short, parts[1]);
        assert_eq!(combined.subject, parts[4]);
        assert_eq!(combined.time, parts[3].parse::<i64>().unwrap());

        // Primo commit: `diff-tree` senza `--root` non elencava file, e il
        // percorso nuovo deve dire lo stesso.
        let single = temp_dir("git-last-commit-radice");
        git_fixture(&single, &["init", "-q", "--initial-branch=main"]);
        fs::write(single.join("uno.txt"), "x\n").unwrap();
        git_fixture(&single, &["add", "-A"]);
        git_fixture(&single, &["-c", "user.name=P", "-c", "user.email=p@e", "commit", "-q", "-m", "radice"]);
        let root_commit = git_last_commit_sync(single.to_str().unwrap()).unwrap().expect("commit");
        assert!(root_commit.files.is_empty(), "come diff-tree senza --root");
        assert_eq!(root_commit.subject, "radice");
        let _ = fs::remove_dir_all(&single);

        let _ = fs::remove_dir_all(&root);
    }

}
