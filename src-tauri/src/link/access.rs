//! Il permesso Lettura non deve permettere di estrarre identita' e credenziali
//! passando una root arbitraria ai comandi filesystem della finestra locale.
use std::path::{Path, PathBuf};
use serde::Deserialize;
use serde_json::Value;

#[derive(Default)]
pub(super) struct Roots {
    declared: Vec<String>,
    canonical: Vec<PathBuf>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotRoots {
    project_root: String,
    projects: Vec<ProjectRoot>,
    lanes: Vec<LaneRoot>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectRoot {
    canonical_project_path: Option<String>,
    lane: LaneRoot,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LaneRoot { workspace_path: Option<String> }

impl Roots {
    /// Radici fissate a mano per i test di confinamento, con la stessa forma
    /// che `update` costruisce da uno snapshot (dichiarate e canoniche).
    #[cfg(test)]
    pub(super) fn for_tests(declared: Vec<String>, canonical: Vec<PathBuf>) -> Self {
        Self { declared, canonical }
    }

    pub(super) fn update(&mut self, snapshot: &str) -> Result<(), String> {
        let snapshot: SnapshotRoots = serde_json::from_str(snapshot).map_err(|error| error.to_string())?;
        let mut declared = vec![snapshot.project_root];
        for project in snapshot.projects {
            declared.extend(project.canonical_project_path);
            declared.extend(project.lane.workspace_path);
        }
        for lane in snapshot.lanes { declared.extend(lane.workspace_path); }
        declared.retain(|path| !path.trim().is_empty());
        declared.sort_unstable();
        declared.dedup();
        // Una radice che non si risolveva (disco non montato, corsia da
        // ricreare) si riprova a ogni snapshot; il log esce solo la prima volta.
        let unchanged = declared == self.declared;
        if unchanged && self.canonical.len() == declared.len() { return Ok(()); }
        let canonical: Vec<PathBuf> = declared.iter().filter_map(|path| {
            if !Path::new(path).is_absolute() {
                // Un percorso relativo non puo' essere una radice: lo si dice
                // nel log invece di scartarlo in silenzio, altrimenti una coda
                // rifiutata sembra un errore di permessi (S3-06).
                if !unchanged { crate::studio_log::info("link", format!("Radice remota scartata (non assoluta): {path}")); }
                return None;
            }
            match crate::projects::canonical_project_base(path) {
                Ok(base) => Some(base),
                Err(error) => {
                    if !unchanged { crate::studio_log::info("link", format!("Radice remota scartata ({error}): {path}")); }
                    None
                }
            }
        }).collect();
        self.declared = declared;
        self.canonical = canonical;
        Ok(())
    }

    pub(super) fn authorize(&self, command: &str, args: &Value) -> Result<(), String> {
        // Lo sfogliatore applica una politica propria (D-C5): dentro le radici
        // tutto, fuori solo cartelle e solo con il permesso File. Il comando
        // ricontrolla con i permessi veri del peer, quindi qui non si blocca
        // un percorso che puo' essere un semplice «Sfoglia» nei Download.
        if command == "fs_browse" {
            return Ok(());
        }
        self.walk(command, "", args)
    }

    /// Radici canoniche per lo sfogliatore: servono a separare «dentro i
    /// progetti» da «fuori», che per D-C5 non hanno gli stessi permessi.
    pub(super) fn canonical(&self) -> Vec<PathBuf> {
        self.canonical.clone()
    }

    /// Radici come le ha dichiarate la finestra (i percorsi dello snapshot):
    /// sono la chiave con cui l'altra macchina riconosce la propria copia,
    /// mentre `canonical` serve solo al filesystem (PF-L3).
    pub(super) fn declared(&self) -> Vec<String> {
        self.declared.clone()
    }

    fn walk(&self, command: &str, key: &str, value: &Value) -> Result<(), String> {
        match value {
            Value::Object(fields) => {
                for (key, value) in fields { self.walk(command, key, value)?; }
            }
            Value::Array(values) => {
                for value in values { self.walk(command, key, value)?; }
            }
            Value::String(value) if !value.is_empty() && path_key(key) => {
                if key == "resume" && !Path::new(value).is_absolute() { return Ok(()); }
                let path = Path::new(value);
                if !path.is_absolute() { return Err(format!("Remote path must be absolute: {key}")); }
                let resolved = resolve_destination(path)?;
                if self.canonical.iter().any(|root| resolved.starts_with(root)) { return Ok(()); }
                // I prototipi del Laboratorio stanno sotto la cartella dati di
                // Studio, non sotto i progetti: un peer confinato deve poterli
                // aprire, ma solo con i comandi `lab_*` (S3-05). La stessa
                // radice con `file_read` resta rifiutata.
                if command.starts_with("lab_") {
                    if let Some(root) = lab_root() {
                        if resolved.starts_with(root) { return Ok(()); }
                    }
                }
                // `session_file` e' la forma snake_case dello stesso argomento:
                // Tauri la converte in `sessionFile` solo quando la firma Rust
                // usa il nome snake, e senza questa voce un peer confinato
                // poteva chiedere il costo di una sessione leggendo un file
                // arbitrario.
                if matches!(key, "sessionFile" | "sessionPath" | "session_file" | "resume")
                    || (command == "read_historical_session_messages" && key == "path") {
                    if let Some(root) = crate::omp_ops::agent_dir().and_then(|root| root.join("sessions").canonicalize().ok()) {
                        if resolved.starts_with(root) { return Ok(()); }
                    }
                }
                return Err(super::path_outside_roots(key));
            }
            _ => {},
        }
        Ok(())
    }
}

/// Radice dei prototipi del Laboratorio, canonica. `None` se non esiste
/// ancora o non si puo' risolvere.
fn lab_root() -> Option<PathBuf> {
    crate::lab::paths::lab_root()
        .map(|root| root.join("prototypes"))
        .and_then(|root| root.canonicalize().ok())
}

/// Chiavi che sembrano percorsi ma non lo sono, o non sono percorsi *di
/// questa macchina*, quindi non vanno confrontate con le radici dell'host:
///
/// - `rel`, `relativePath`, `targetRelPath`: relativi al progetto, risolti
///   dal comando stesso (che li confina gia' con `projects::resolve_parent_dir`);
/// - `peerPath`: percorso sull'altra macchina, che qui non esiste;
/// - `busyPaths`: copie occupate di chi chiama, percorsi della sua macchina;
/// - `sourcePath` di `session_move_import`: percorso della macchina di
///   partenza, confrontato con l'intestazione del transcript trasferito.
const PATH_KEYS_EXEMPT: &[&str] = &["rel", "relativePath", "targetRelPath", "peerPath", "busyPaths", "sourcePath"];

fn path_key(key: &str) -> bool {
    !PATH_KEYS_EXEMPT.contains(&key) && (key == "cwd" || key == "path" || key == "paths"
        || key == "root" || key == "resume" || key == "sessionFile" || key == "session_file"
        // `lab_export` scrive in `destination` (M1): senza questa chiave un
        // peer con il solo File e Git poteva esportare in qualunque cartella
        // del disco dell'host.
        || key == "destination"
        || key.ends_with("Path") || key.ends_with("Paths") || key.ends_with("Dir")
        || key.ends_with("Root") || key.ends_with("Roots"))
}

fn resolve_destination(path: &Path) -> Result<PathBuf, String> {
    let mut candidate = path;
    let mut missing = Vec::new();
    loop {
        match candidate.canonicalize() {
            Ok(mut resolved) => {
                for part in missing.into_iter().rev() { resolved.push(part); }
                return Ok(resolved);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                missing.push(candidate.file_name().ok_or("Invalid remote path")?.to_owned());
                candidate = candidate.parent().ok_or("Invalid remote path")?;
            }
            Err(error) => return Err(error.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// D-C5: lo sfogliatore decide da solo, con i permessi del peer letti dal
    /// comando. Se il confine delle radici lo bloccasse prima, una macchina
    /// con il permesso File non potrebbe mai aprire i Download.
    #[test]
    fn the_folder_browser_keeps_its_own_policy() {
        let roots = Roots { declared: Vec::new(), canonical: vec![PathBuf::from("/progetti/uno")] };
        assert!(roots
            .authorize("fs_browse", &serde_json::json!({ "path": "/Users/maurizio/Downloads" }))
            .is_ok());
        assert!(roots
            .authorize("file_read", &serde_json::json!({ "path": "/Users/maurizio/Downloads" }))
            .is_err());
    }

    #[test]
    fn a_peer_cannot_turn_file_read_into_an_instance_key_or_credentials_export() {
        let temp = std::env::temp_dir().join(format!("studio-access-{}", uuid::Uuid::new_v4()));
        let project = temp.join("project");
        let private = temp.join("private");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&private).unwrap();
        std::fs::write(private.join("instances.json"), "secret").unwrap();
        let roots = Roots { declared: Vec::new(), canonical: vec![project.canonicalize().unwrap()] };
        assert!(roots.authorize("file_read", &serde_json::json!({ "projectPath": private, "rel": "instances.json" })).is_err());
        assert!(roots.authorize("file_write", &serde_json::json!({ "projectPath": project, "rel": "new.txt", "content": "/not/a/path/argument" })).is_ok());
        assert!(roots.authorize("file_write", &serde_json::json!({ "filePath": project.join("new.txt") })).is_ok());
        std::fs::remove_dir_all(temp).unwrap();
    }
    /// RV-L3: `lab_export` scrive in `destination`, che non era una chiave di
    /// percorso. Un peer confinato poteva esportare fuori dai progetti.
    #[test]
    fn a_confined_peer_cannot_export_outside_the_project_roots() {
        let temp = std::env::temp_dir().join(format!("studio-access-{}", uuid::Uuid::new_v4()));
        let project = temp.join("project");
        let outside = temp.join("outside");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let roots = Roots { declared: Vec::new(), canonical: vec![project.canonicalize().unwrap()] };
        let inside = project.join("export");
        assert!(roots.authorize("lab_export", &serde_json::json!({ "destination": inside })).is_ok());
        // La destinazione esterna esiste gia': il rifiuto non deve dipendere
        // dal percorso mancante.
        assert!(roots.authorize("lab_export", &serde_json::json!({ "destination": outside })).is_err());
        // Anche il rifiuto «dentro una sottocartella di un percorso esterno»
        // resta un rifiuto.
        assert!(roots.authorize("lab_export", &serde_json::json!({ "destination": outside.join("deep/er") })).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }

    /// RV-L3: ogni comando instradato con un argomento che sembra un percorso
    /// deve essere confinato oppure esentato esplicitamente. Il test enumera
    /// davvero le firme dei comandi: una chiave nuova come `destination` fa
    /// fallire il test finche' non entra in `path_key` o in `PATH_KEYS_EXEMPT`.
    #[test]
    fn every_routed_command_with_path_like_arguments_is_confined_or_exempt() {
        let mut offenders: Vec<String> = Vec::new();
        for path in routed_sources() {
            for (command, args) in command_path_arguments(&path) {
                // Un argomento e' coperto se `path_key` lo confina oppure se
                // la chiave e' esente perche' non e' un percorso dell'host.
                let uncovered: Vec<String> = args.into_iter()
                    .filter(|arg| !path_key(arg) && !PATH_KEYS_EXEMPT.contains(&arg.as_str()))
                    .collect();
                if uncovered.is_empty() { continue; }
                offenders.push(format!("{command}: {}", uncovered.join(", ")));
            }
        }
        assert!(
            offenders.is_empty(),
            "comandi instradati con argomenti percorso non confinati: {offenders:?} — aggiungi la chiave a `path_key`, oppure a `PATH_KEYS_EXEMPT` se non e' un percorso dell'host"
        );
    }

    /// Sorgenti Rust del crate, per l'enumerazione dei comandi instradati.
    fn routed_sources() -> Vec<PathBuf> {
        fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
            let Ok(entries) = std::fs::read_dir(dir) else { return };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() { walk(&path, out); }
                else if path.extension().is_some_and(|ext| ext == "rs") { out.push(path); }
            }
        }
        let mut out = Vec::new();
        walk(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut out);
        out
    }

    /// Nomi degli argomenti (in camelCase, come li manda la finestra) di ogni
    /// comando instradato, per le firme con almeno un argomento che sembra un
    /// percorso.
    fn command_path_arguments(file: &Path) -> Vec<(String, Vec<String>)> {
        let Ok(source) = std::fs::read_to_string(file) else { return Vec::new() };
        let routed: std::collections::HashMap<String, (String, String)> =
            serde_json::from_str(include_str!("../../../src/lib/backend/commands.json")).unwrap_or_default();
        let mut out = Vec::new();
        for (command, (scope, _)) in &routed {
            if scope != "routed" { continue; }
            let Some(params) = command_parameters(&source, command) else { continue };
            let names: Vec<String> = params.iter().map(|param| camel_case(param)).collect();
            // Solo i comandi con almeno un argomento di percorso: gli altri
            // non hanno niente da confinare.
            let path_like: Vec<String> = names.into_iter().filter(|name| looks_like_path(name)).collect();
            if !path_like.is_empty() { out.push((command.clone(), path_like)); }
        }
        out
    }

    fn looks_like_path(name: &str) -> bool {
        name.ends_with("Path") || name.ends_with("Paths") || name.ends_with("Dir")
            || name.ends_with("Root") || name.ends_with("Roots") || name.ends_with("File")
            || name.ends_with("Folder")
            || matches!(name, "cwd" | "path" | "paths" | "root" | "resume" | "destination")
    }

    fn camel_case(name: &str) -> String {
        let mut parts = name.split('_');
        let mut out = parts.next().unwrap_or_default().to_owned();
        for part in parts {
            let mut chars = part.chars();
            if let Some(first) = chars.next() { out.push(first.to_ascii_uppercase()); }
            out.push_str(chars.as_str());
        }
        out
    }

    /// Elenco degli argomenti della `fn <command>` del sorgente, saltando i
    /// parametri di Tauri (`app`, `state`, `webview`, `request`, ...) che non
    /// arrivano dal chiamante.
    fn command_parameters(source: &str, command: &str) -> Option<Vec<String>> {
        let needle = format!("fn {command}(");
        let start = source.find(&needle)?;
        // Deve essere un comando: l'attributo sta appena sopra.
        // I commenti contengono caratteri non ASCII («»): la finestra deve
        // partire su un confine di carattere.
        let mut from = start.saturating_sub(400);
        while !source.is_char_boundary(from) { from += 1; }
        let before = &source[from..start];
        if !before.contains("tauri::command") && !before.contains("#[command]") { return None; }
        let open = start + needle.len() - 1;
        let mut depth = 0usize;
        let mut end = open;
        for (offset, character) in source[open..].char_indices() {
            match character {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth == 0 { end = open + offset; break; }
                }
                _ => {}
            }
        }
        let mut params = Vec::new();
        let mut current = String::new();
        let mut nesting = 0usize;
        for character in source[open + 1..end].chars() {
            match character {
                '<' | '(' | '[' => nesting += 1,
                '>' | ')' | ']' => nesting = nesting.saturating_sub(1),
                ',' if nesting == 0 => { if !current.trim().is_empty() { params.push(current.trim().to_owned()); } current.clear(); continue; }
                _ => {}
            }
            current.push(character);
        }
        if !current.trim().is_empty() { params.push(current.trim().to_owned()); }
        let owned = ["app", "state", "webview", "request", "window", "manager", "progress", "channel", "on_event"];
        Some(params.into_iter().filter_map(|param| {
            let name = param.split(':').next()?.trim().to_owned();
            let name = name.trim_start_matches("mut ").trim().to_owned();
            (!owned.contains(&name.as_str())).then_some(name)
        }).collect())
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_roots_cannot_escape_the_granted_projects() {
        let temp = std::env::temp_dir().join(format!("studio-access-{}", uuid::Uuid::new_v4()));
        let project = temp.join("project");
        let private = temp.join("private");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&private).unwrap();
        std::os::unix::fs::symlink(&private, project.join("outside")).unwrap();
        let roots = Roots { declared: Vec::new(), canonical: vec![project.canonicalize().unwrap()] };
        assert!(roots.authorize("file_read", &serde_json::json!({ "projectPath": project.join("outside") })).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }
}
