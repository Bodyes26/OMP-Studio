//! Confronto in sola lettura di uno stesso percorso relativo fra due copie su
//! disco (R-MI-97, S72).
//!
//! Il comando gira sulla macchina che possiede la copia (`routed` + `read`):
//! legge solo dentro la radice del progetto dichiarata, distingue assenza,
//! accesso negato e nomi che differiscono per sole maiuscole, e non scrive
//! nulla. Il contenuto e' quello su disco, anche non committato: eventuali
//! modifiche non salvate nell'editor restano segnalate dal chiamante, che
//! conosce i buffer aperti senza leggerli.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompareFileContent {
    /// `ok`, `case`, `ambiguous`, `missing`, `denied`, `binary`, `too_large`,
    /// `invalid` o `error`.
    pub state: String,
    /// Percorso relativo effettivo quando esiste una sola corrispondenza.
    pub resolved: Option<String>,
    /// Corrispondenze possibili quando il nome e' ambiguo per maiuscole.
    pub variants: Vec<String>,
    /// Testo del file solo quando `state == "ok"`.
    pub content: Option<String>,
    pub size: Option<u64>,
    /// Dettaglio utile al registro, mai un percorso assoluto dell'host.
    pub message: Option<String>,
}

impl CompareFileContent {
    fn simple(state: &str) -> Self {
        Self { state: state.into(), resolved: None, variants: Vec::new(), content: None, size: None, message: None }
    }
    fn at(state: &str, resolved: String) -> Self {
        Self { state: state.into(), resolved: Some(resolved), variants: Vec::new(), content: None, size: None, message: None }
    }
}

enum Probe {
    Unique { actual: Vec<String>, case_changed: bool },
    Ambiguous { variants: Vec<String> },
    Missing,
    Denied,
    Error(String),
}

/// Segmenti di un percorso relativo sicuro: nessuna radice, nessun `..`, nessun
/// separatore Windows ambiguo. Stringa vuota o solo `.` non e' un file.
pub(crate) fn relative_segments(rel: &str) -> Result<Vec<String>, String> {
    let normalized = rel.replace('\\', "/");
    if normalized.contains('\0') {
        return Err("invalid".into());
    }
    if normalized.starts_with('/') {
        return Err("invalid".into());
    }
    let mut segments = Vec::new();
    for raw in normalized.split('/') {
        if raw.is_empty() || raw == "." {
            continue;
        }
        if raw == ".." {
            return Err("invalid".into());
        }
        // Su Windows `:` apre drive o stream NTFS; rifiutarlo ovunque evita
        // che un percorso valido su Unix cambi significato sull'altra copia.
        if raw.contains(':') {
            return Err("invalid".into());
        }
        segments.push(raw.to_string());
    }
    if segments.is_empty() {
        return Err("invalid".into());
    }
    Ok(segments)
}

fn classify_io(error: &io::Error) -> Probe {
    match error.kind() {
        io::ErrorKind::NotFound => Probe::Missing,
        io::ErrorKind::PermissionDenied => Probe::Denied,
        // Un componente intermedio che e' un file produce ENOTDIR su Unix.
        _ if error.raw_os_error() == Some(20) => Probe::Missing,
        _ => Probe::Error(error.to_string()),
    }
}

fn probe(root: &Path, segments: &[String], exact: bool) -> Probe {
    let mut actual: Vec<String> = Vec::with_capacity(segments.len());
    let mut case_changed = false;
    for (index, segment) in segments.iter().enumerate() {
        let mut parent = root.to_path_buf();
        for part in &actual {
            parent.push(part);
        }
        let entries = match fs::read_dir(&parent) {
            Ok(entries) => entries,
            Err(error) => return classify_io(&error),
        };
        let wanted = segment.to_lowercase();
        let mut matches: Vec<String> = Vec::new();
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => return classify_io(&error),
            };
            let name = entry.file_name().to_string_lossy().to_string();
            if exact {
                // Dopo una scelta esplicita dell'utente il nome deve
                // corrispondere davvero: niente ripiego su un omonimo.
                if name == *segment {
                    matches.push(name);
                }
            } else if name.to_lowercase() == wanted {
                matches.push(name);
            }
        }
        match matches.len() {
            0 => return Probe::Missing,
            1 => {
                let name = matches.remove(0);
                if name != *segment {
                    case_changed = true;
                }
                actual.push(name);
                let mut path = root.to_path_buf();
                for part in &actual {
                    path.push(part);
                }
                // Ogni componente, compreso il bersaglio di un collegamento
                // simbolico, deve restare sotto la radice canonica: un link
                // puo' puntare fuori (anche una cartella intermedia), e prima
                // di sfogliarla o leggerla va rifiutato.
                let resolved = match path.canonicalize() {
                    Ok(resolved) => resolved,
                    Err(error) => return classify_io(&error),
                };
                if !resolved.starts_with(root) {
                    return Probe::Denied;
                }
                if index + 1 < segments.len() {
                    match fs::metadata(&resolved) {
                        Ok(meta) if meta.is_dir() => {}
                        Ok(_) => return Probe::Missing,
                        Err(error) => return classify_io(&error),
                    }
                }
            }
            _ => {
                let mut variants: Vec<String> = matches
                    .into_iter()
                    .map(|name| {
                        let mut parts = actual.clone();
                        parts.push(name);
                        parts.extend(segments[index + 1..].iter().cloned());
                        parts.join("/")
                    })
                    .collect();
                variants.sort();
                variants.dedup();
                return Probe::Ambiguous { variants };
            }
        }
    }
    Probe::Unique { actual, case_changed }
}

fn read_unique(root: &Path, actual: &[String], case_changed: bool) -> CompareFileContent {
    let resolved = actual.join("/");
    if case_changed {
        // Un nome che esiste solo con maiuscole diverse non si legge di
        // nascosto: e' una versione da scegliere esplicitamente.
        return CompareFileContent {
            state: "case".into(),
            resolved: Some(resolved.clone()),
            variants: vec![resolved],
            content: None,
            size: None,
            message: None,
        };
    }
    let path: PathBuf = actual.iter().fold(root.to_path_buf(), |mut path, part| {
        path.push(part);
        path
    });
    // Il percorso si rilegge in forma canonica anche qui: un collegamento
    // cambiato fra `probe` e la lettura non deve portare il contenuto fuori
    // dalla radice.
    let path = match path.canonicalize() {
        Ok(canonical) => canonical,
        Err(error) => return match classify_io(&error) {
            Probe::Missing => CompareFileContent::simple("missing"),
            Probe::Denied => CompareFileContent::simple("denied"),
            Probe::Error(message) => CompareFileContent { message: Some(message), ..CompareFileContent::simple("error") },
            _ => CompareFileContent::simple("error"),
        },
    };
    if !path.starts_with(root) {
        return CompareFileContent::simple("denied");
    }
    let meta = match fs::metadata(&path) {
        Ok(meta) => meta,
        Err(error) => return match classify_io(&error) {
            Probe::Missing => CompareFileContent::simple("missing"),
            Probe::Denied => CompareFileContent::simple("denied"),
            Probe::Error(message) => CompareFileContent { message: Some(message), ..CompareFileContent::simple("error") },
            _ => CompareFileContent::simple("error"),
        },
    };
    if !meta.is_file() {
        return CompareFileContent::simple("missing");
    }
    if meta.len() > crate::projects::MAX_EDITOR_FILE_SIZE_BYTES {
        return CompareFileContent {
            size: Some(meta.len()),
            ..CompareFileContent::at("too_large", resolved)
        };
    }
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) => return match classify_io(&error) {
            Probe::Missing => CompareFileContent::simple("missing"),
            Probe::Denied => CompareFileContent::simple("denied"),
            Probe::Error(message) => CompareFileContent { message: Some(message), ..CompareFileContent::simple("error") },
            _ => CompareFileContent::simple("error"),
        },
    };
    let probe_len = bytes.len().min(crate::projects::BINARY_PROBE_BYTES);
    if bytes[..probe_len].contains(&0) {
        return CompareFileContent {
            size: Some(bytes.len() as u64),
            ..CompareFileContent::at("binary", resolved)
        };
    }
    let content = String::from_utf8_lossy(&bytes).to_string();
    CompareFileContent {
        state: "ok".into(),
        resolved: Some(resolved),
        variants: Vec::new(),
        content: Some(content),
        size: Some(bytes.len() as u64),
        message: None,
    }
}

/// Lettura strutturata del file relativo `rel` sotto `root`. Non modifica il
/// disco e non risolve collegamenti fuori dalla radice canonica.
#[cfg(test)]
fn compare_file_sync(root: &str, rel: &str) -> CompareFileContent {
    compare_file_sync_exact(root, rel, false)
}

/// Come `compare_file_sync`, con `exact = true` dopo che l'utente ha scelto
/// esplicitamente una variante con maiuscole diverse.
pub fn compare_file_sync_exact(root: &str, rel: &str, exact: bool) -> CompareFileContent {
    let segments = match relative_segments(rel) {
        Ok(segments) => segments,
        Err(_) => return CompareFileContent::simple("invalid"),
    };
    let base = match Path::new(root).canonicalize() {
        Ok(base) => base,
        Err(error) => return match classify_io(&error) {
            Probe::Denied => CompareFileContent::simple("denied"),
            Probe::Missing => CompareFileContent { message: Some("project root is missing".into()), ..CompareFileContent::simple("error") },
            Probe::Error(message) => CompareFileContent { message: Some(message), ..CompareFileContent::simple("error") },
            _ => CompareFileContent::simple("error"),
        },
    };
    match probe(&base, &segments, exact) {
        Probe::Unique { actual, case_changed } => read_unique(&base, &actual, case_changed),
        Probe::Ambiguous { variants } => {
            let state = if variants.len() == 1 { "case" } else { "ambiguous" };
            let resolved = if variants.len() == 1 { variants.first().cloned() } else { None };
            CompareFileContent { state: state.into(), resolved, variants, content: None, size: None, message: None }
        }
        Probe::Missing => CompareFileContent::simple("missing"),
        Probe::Denied => CompareFileContent::simple("denied"),
        Probe::Error(message) => CompareFileContent { message: Some(message), ..CompareFileContent::simple("error") },
    }
}

#[tauri::command]
pub async fn compare_file_side(project_path: String, rel: String, exact: Option<bool>) -> Result<CompareFileContent, String> {
    tokio::task::spawn_blocking(move || compare_file_sync_exact(&project_path, &rel, exact.unwrap_or(false)))
        .await
        .map_err(|error| format!("compare_file_side interrupted: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempProject(PathBuf);

    impl TempProject {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir().join(format!("studio-compare-{name}-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(root.join("src")).unwrap();
            Self(root)
        }
        fn write(&self, rel: &str, content: &str) {
            let path = self.0.join(rel);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(path, content).unwrap();
        }
        fn root(&self) -> String {
            self.0.to_string_lossy().to_string()
        }
    }

    impl Drop for TempProject {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn reads_uncommitted_disk_content_and_reports_size() {
        let project = TempProject::new("ok");
        project.write("src/app.css", "body { color: red; }\n");
        let result = compare_file_sync(&project.root(), "src/app.css");
        assert_eq!(result.state, "ok");
        assert_eq!(result.resolved.as_deref(), Some("src/app.css"));
        assert_eq!(result.content.as_deref(), Some("body { color: red; }\n"));
        assert_eq!(result.size, Some("body { color: red; }\n".len() as u64));
    }

    #[test]
    fn missing_file_and_missing_folder_are_distinct_from_errors() {
        let project = TempProject::new("missing");
        let result = compare_file_sync(&project.root(), "src/assente.css");
        assert_eq!(result.state, "missing");
        assert!(result.content.is_none());
        let no_folder = compare_file_sync(&project.root(), "cartella/assente.css");
        assert_eq!(no_folder.state, "missing");
        // Una cartella non e' un file da confrontare.
        let dir = compare_file_sync(&project.root(), "src");
        assert_eq!(dir.state, "missing");
    }

    #[test]
    fn rejects_traversal_absolute_and_drive_paths() {
        let project = TempProject::new("invalid");
        project.write("src/app.css", "x");
        for rel in ["../secret.txt", "src/../../secret.txt", "/etc/passwd", "C:/Windows/win.ini", "src\\..\\x", ""] {
            let result = compare_file_sync(&project.root(), rel);
            assert_eq!(result.state, "invalid", "{rel}");
        }
        // Il separatore Windows di un percorso relativo legittimo resta valido.
        let windows_sep = compare_file_sync(&project.root(), "src\\app.css");
        assert_eq!(windows_sep.state, "ok");
    }

    #[test]
    fn a_name_that_exists_with_other_case_is_explicit_not_silently_matched() {
        let project = TempProject::new("case");
        project.write("src/App.css", "maiuscolo\n");
        let result = compare_file_sync(&project.root(), "src/app.css");
        assert_eq!(result.state, "case");
        assert_eq!(result.resolved.as_deref(), Some("src/App.css"));
        assert_eq!(result.variants, vec!["src/App.css".to_string()]);
        assert!(result.content.is_none());
        // Scelta esplicita: il percorso risolto si legge davvero.
        let chosen = compare_file_sync(&project.root(), "src/App.css");
        assert_eq!(chosen.state, "ok");
        assert_eq!(chosen.content.as_deref(), Some("maiuscolo\n"));
    }

    #[test]
    fn two_names_that_differ_only_by_case_are_ambiguous() {
        let project = TempProject::new("ambiguous");
        // Su filesystem case-insensitive il secondo write sovrascriverebbe il
        // primo: il test crea il caso ambra solo se il filesystem li conserva.
        project.write("src/App.css", "uno\n");
        project.write("src/app.css", "due\n");
        let entries = fs::read_dir(project.0.join("src")).unwrap().count();
        if entries < 2 {
            // macOS/Windows case-insensitive: si prova comunque la risposta
            // esplicita del caso singolo, gia' coperta sopra.
            let result = compare_file_sync(&project.root(), "src/APP.CSS");
            assert!(matches!(result.state.as_str(), "case"));
            return;
        }
        let result = compare_file_sync(&project.root(), "src/app.css");
        assert_eq!(result.state, "ambiguous");
        assert!(result.variants.contains(&"src/App.css".to_string()));
        assert!(result.variants.contains(&"src/app.css".to_string()));
        assert!(result.content.is_none());
        // Dopo la scelta esplicita, il nome esatto si legge davvero.
        let chosen = compare_file_sync_exact(&project.root(), "src/App.css", true);
        assert_eq!(chosen.state, "ok");
        assert_eq!(chosen.content.as_deref(), Some("uno\n"));
        let chosen = compare_file_sync_exact(&project.root(), "src/app.css", true);
        assert_eq!(chosen.state, "ok");
        assert_eq!(chosen.content.as_deref(), Some("due\n"));
        // Un nome scelto che non esiste esattamente non ripiega su un omonimo.
        assert_eq!(compare_file_sync_exact(&project.root(), "src/APP.CSS", true).state, "missing");
    }

    #[cfg(unix)]
    #[test]
    fn permission_denied_is_not_reported_as_missing() {
        use std::os::unix::fs::PermissionsExt;
        let project = TempProject::new("denied");
        project.write("privato.txt", "segreto\n");
        let path = project.0.join("privato.txt");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
        let result = compare_file_sync(&project.root(), "privato.txt");
        // Come root (container) il permesso non nega: si accetta solo il caso reale.
        if result.state == "ok" {
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
            return;
        }
        assert_eq!(result.state, "denied");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    }

    #[test]
    fn binary_and_large_files_are_named_without_pretending_to_be_text() {
        let project = TempProject::new("binary");
        fs::write(project.0.join("dati.bin"), [0u8, 1, 2, 3]).unwrap();
        let binary = compare_file_sync(&project.root(), "dati.bin");
        assert_eq!(binary.state, "binary");
        assert!(binary.content.is_none());

        let big = project.0.join("grande.txt");
        let file = fs::File::create(&big).unwrap();
        file.set_len(crate::projects::MAX_EDITOR_FILE_SIZE_BYTES + 1).unwrap();
        let too_large = compare_file_sync(&project.root(), "grande.txt");
        assert_eq!(too_large.state, "too_large");
        assert!(too_large.content.is_none());
    }

    #[test]
    fn a_missing_project_root_is_an_error_not_a_missing_file() {
        let root = std::env::temp_dir().join(format!("studio-compare-noroot-{}", uuid::Uuid::new_v4()));
        let result = compare_file_sync(&root.to_string_lossy(), "app.css");
        assert_eq!(result.state, "error");
    }

    #[cfg(unix)]
    #[test]
    fn collegamenti_simbolici_fuori_dalla_radice_non_si_leggono() {
        use std::os::unix::fs::symlink;
        let project = TempProject::new("symlink");
        let outside = TempProject::new("symlink-outside");
        outside.write("segreto.txt", "fuori-radice\n");
        symlink(outside.0.join("segreto.txt"), project.0.join("link.txt")).unwrap();
        symlink(&outside.0, project.0.join("esterna")).unwrap();

        let file = compare_file_sync(&project.root(), "link.txt");
        assert_ne!(
            file.state, "ok",
            "un collegamento a un file fuori dalla radice non deve essere letto: {file:?}"
        );
        assert!(file.content.is_none(), "nessun contenuto esterno deve essere restituito");

        let dir = compare_file_sync(&project.root(), "esterna/segreto.txt");
        assert_ne!(
            dir.state, "ok",
            "una cartella collegata fuori dalla radice non deve essere seguita: {dir:?}"
        );
        assert!(dir.content.is_none(), "nessun contenuto esterno deve essere restituito");
    }
}
