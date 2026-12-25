//! Gestione I/O atomica e watcher per i task di progetto in `.omp/tasks.json`.
//!
//! Garantisce che:
//! 1. Il file viva all'interno del progetto in `.omp/tasks.json`.
//! 2. Sia automaticamente inserito in `.omp/.gitignore` per evitare commit involontari.
//! 3. Le scritture passino da `crate::fs_atomic` (temporaneo nella stessa cartella, flush su disco, sostituzione) cosi' un errore o un crash lascia sempre leggibile la coda precedente.
//! 4. Le modifiche esterne (da terminale/TUI o da tool OMP) siano rilevate da un file watcher e notificate alla GUI via `project-tasks-changed`.

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTasksChangedEvent {
    pub project_path: String,
}

pub struct ProjectTasksState {
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
    /// Ultimo contenuto noto per progetto: serve a riconoscere l'eco delle
    /// scritture di Studio dal contenuto, non con una finestra temporale.
    last_contents: Mutex<HashMap<String, String>>,
}

impl ProjectTasksState {
    pub fn new() -> Self {
        Self {
            watchers: Mutex::new(HashMap::new()),
            last_contents: Mutex::new(HashMap::new()),
        }
    }

    fn remember_studio_content(&self, project_path: &str, content: &str) {
        self.last_contents
            .lock()
            .insert(project_key(project_path), content.to_string());
    }

    fn forget_content(&self, key: &str) {
        self.last_contents.lock().remove(key);
    }

    /// Vero se il contenuto letto dal disco e' una modifica esterna da
    /// notificare. Un contenuto uguale all'ultimo visto (scrittura di Studio o
    /// evento gia' notificato) non si ripete; un contenuto diverso si notifica
    /// subito, senza alcuna finestra temporale (TasksAutomations-07).
    fn take_external_change(&self, project_path: &str, current: Option<&str>) -> bool {
        let Some(current) = current else {
            return true;
        };
        let key = project_key(project_path);
        let mut last = self.last_contents.lock();
        if last.get(&key).map(String::as_str) == Some(current) {
            return false;
        }
        last.insert(key, current.to_string());
        true
    }
}

fn project_key(project_path: &str) -> String {
    project_path.replace('\\', "/").to_lowercase()
}

/// Radice di progetto accettabile per scrivere `.omp` (S8-03): assoluta ed
/// esistente. Il frontend manda anche chiavi di progetti di un'altra macchina
/// (`c:/users/...`); su macOS quel percorso e' relativo e `create_dir_all`
/// creerebbe cartelle spazzatura o fallirebbe con EROFS.
fn require_project_root(project_path: &str) -> Result<PathBuf, String> {
    let root = Path::new(project_path);
    if !root.is_absolute() || !root.is_dir() {
        return Err(crate::tr!(
            format!(
                "Cartella del progetto non valida su questa macchina: {}",
                project_path
            ),
            format!(
                "Invalid project folder on this machine: {}",
                project_path
            )
        ));
    }
    Ok(root.to_path_buf())
}

fn project_omp_dir(project_path: &str) -> PathBuf {
    Path::new(project_path).join(".omp")
}

fn project_tasks_file(project_path: &str) -> PathBuf {
    project_omp_dir(project_path).join("tasks.json")
}

/// Assicura che la cartella `.omp` e il relativo `.gitignore` esistano e contengano `tasks.json`.
fn ensure_auto_ignore(omp_dir: &Path) -> Result<(), String> {
    if !omp_dir.exists() {
        fs::create_dir_all(omp_dir).map_err(|e| {
            crate::tr!(
                format!("Impossibile creare cartella .omp: {}", e),
                format!("Cannot create the .omp folder: {}", e)
            )
        })?;
    }
    let gitignore_path = omp_dir.join(".gitignore");
    // A byte: un `.gitignore` non UTF-8 e' dell'utente e non si riscrive perso.
    let mut existing = match fs::read(&gitignore_path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(_) => return Ok(()),
    };
    let needs_entry = !String::from_utf8_lossy(&existing).lines().any(|line| {
        let trimmed = line.trim();
        trimmed == "tasks.json" || trimmed == "/tasks.json" || trimmed == "*"
    });

    if needs_entry {
        let entry = crate::tr!(
            "\n# OMP Studio: task locali non versionati\ntasks.json\n.tasks.json.*.tmp\n",
            "\n# OMP Studio: local tasks, not versioned\ntasks.json\n.tasks.json.*.tmp\n"
        );
        existing.extend_from_slice(entry.as_bytes());
        fs::write(&gitignore_path, existing).map_err(|e| {
            crate::tr!(
                format!("Impossibile aggiornare .omp/.gitignore: {}", e),
                format!("Cannot update .omp/.gitignore: {}", e)
            )
        })?;
    }

    Ok(())
}
/// Legge il file `.omp/tasks.json` del progetto. Ritorna stringa vuota se non esiste.
#[tauri::command]
pub async fn project_tasks_read(project_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let file = project_tasks_file(&project_path);
        if !file.exists() {
            return Ok(String::new());
        }
        let content = fs::read_to_string(&file).map_err(|e| {
            crate::tr!(
                format!("Errore lettura .omp/tasks.json: {}", e),
                format!("Error reading .omp/tasks.json: {}", e)
            )
        })?;
        Ok(content)
    })
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Lettura della coda dei task interrotta: {e}"),
            format!("Reading the task queue was interrupted: {e}")
        )
    })?
}

/// Scrittura crash-safe della coda su `.omp/tasks.json`.
///
/// `fs_atomic::atomic_write` sostituisce la destinazione solo dopo aver
/// forzato il temporaneo su disco: non esiste piu' una finestra in cui il
/// file di destinazione e' assente, come accadeva con il remove-then-rename.
fn write_tasks_file(project_path: &str, content: &str) -> Result<(), String> {
    let root = require_project_root(project_path)?;
    let omp_dir = root.join(".omp");
    ensure_auto_ignore(&omp_dir)?;

    crate::fs_atomic::atomic_write(&omp_dir.join("tasks.json"), content.as_bytes())
}

/// Errore stabile: il file e' cambiato dopo la lettura di chi scrive.
const TASKS_CONFLICT: &str = "tasks_conflict";

/// Con `expected` scrive solo se il file e' ancora quello letto: la finestra
/// rapida legge, aggiunge e riscrive mentre la principale puo' salvare.
fn write_tasks_checked(project_path: &str, content: &str, expected: Option<&str>) -> Result<(), String> {
    static WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(expected) = expected {
        if fs::read_to_string(project_tasks_file(project_path)).unwrap_or_default() != expected {
            return Err(TASKS_CONFLICT.to_string());
        }
    }
    write_tasks_file(project_path, content)
}

/// Scrive in modo atomico il file `.omp/tasks.json`.
#[tauri::command]
pub async fn project_tasks_write(
    project_path: String,
    content: String,
    expected: Option<String>,
    state: State<'_, ProjectTasksState>,
) -> Result<(), String> {
    // Il contenuto va registrato prima della sostituzione: il watcher puo'
    // vedere il rename prima che il controllo torni qui, e senza il
    // confronto interpreterebbe la scrittura di Studio come esterna.
    let norm_key = project_key(&project_path);
    state.remember_studio_content(&project_path, &content);

    let result = tokio::task::spawn_blocking(move || write_tasks_checked(&project_path, &content, expected.as_deref()))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Scrittura della coda dei task interrotta: {e}"),
                format!("Writing the task queue was interrupted: {e}")
            )
        })?;
    if result.is_err() {
        // La scrittura non e' avvenuta: il contenuto atteso spegnerebbe la
        // notifica di una modifica esterna successiva con lo stesso testo.
        state.forget_content(&norm_key);
    }
    result
}

#[tauri::command]
pub async fn project_tasks_watch(
    project_path: String,
    app_handle: AppHandle,
    state: State<'_, ProjectTasksState>,
) -> Result<(), String> {
    let norm_key = project_key(&project_path);
    if state.watchers.lock().contains_key(&norm_key) {
        return Ok(());
    }

    // Creazione della cartella e `notify::watch` fanno I/O: fuori dal worker
    // async (S8-06).
    let watch_target = {
        let root = require_project_root(&project_path)?;
        let omp_dir = root.join(".omp");
        tokio::task::spawn_blocking(move || {
            ensure_auto_ignore(&omp_dir)?;
            Ok::<PathBuf, String>(omp_dir)
        })
        .await
        .map_err(|e| e.to_string())??
    };

    let path_clone = project_path.clone();
    let app_clone = app_handle.clone();

    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if let Ok(event) = res {
            let is_tasks_file = event.paths.iter().any(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n == "tasks.json")
                    .unwrap_or(false)
            });

            if !is_tasks_file {
                return;
            }

            match event.kind {
                EventKind::Create(_) | EventKind::Modify(_) => {}
                _ => return,
            }

            // L'eco della scrittura di Studio si scarta confrontando il
            // contenuto: cosi' una modifica esterna arrivata subito dopo
            // non sparisce dietro una finestra temporale.
            let current = fs::read_to_string(project_tasks_file(&path_clone)).ok();
            if let Some(state_ref) = app_clone.try_state::<ProjectTasksState>() {
                if !state_ref.take_external_change(&path_clone, current.as_deref()) {
                    return;
                }
            }

            let _ = app_clone.emit(
                "project-tasks-changed",
                ProjectTasksChangedEvent {
                    project_path: path_clone.clone(),
                },
            );
        }
    })
    .map_err(|e| {
        crate::tr!(
            format!("Impossibile creare watcher per .omp: {}", e),
            format!("Cannot create the .omp watcher: {}", e)
        )
    })?;

    watcher.watch(&watch_target, RecursiveMode::NonRecursive).map_err(|e| {
        crate::tr!(
            format!("Impossibile osservare cartella .omp: {}", e),
            format!("Cannot watch the .omp folder: {}", e)
        )
    })?;

    state.watchers.lock().insert(norm_key, watcher);
    Ok(())
}

#[tauri::command]
pub async fn project_tasks_unwatch(
    project_path: String,
    state: State<'_, ProjectTasksState>,
) -> Result<(), String> {
    let norm_key = project_key(&project_path);
    state.watchers.lock().remove(&norm_key);
    // Il contenuto noto di Studio serve solo finche' c'e' un watcher che lo
    // legge: senza questa riga la mappa cresce a ogni progetto aperto e chiuso
    // (S8-16).
    state.forget_content(&norm_key);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{project_tasks_file, write_tasks_checked, write_tasks_file, ProjectTasksState, TASKS_CONFLICT};
    use std::fs;
    use std::path::{Path, PathBuf};

    #[test]
    fn chi_scrive_su_una_lettura_vecchia_si_ferma() {
        let project = temp_project("conflitto");
        let path = project.to_str().unwrap();
        write_tasks_checked(path, "uno", Some("")).unwrap();
        write_tasks_checked(path, "due", None).unwrap();
        assert_eq!(write_tasks_checked(path, "tre", Some("uno")).unwrap_err(), TASKS_CONFLICT);
        assert_eq!(fs::read_to_string(project_tasks_file(path)).unwrap(), "due");
        write_tasks_checked(path, "tre", Some("due")).unwrap();
        let _ = fs::remove_dir_all(&project);
    }

    fn temp_project(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("omp-studio-tasks-{}-{}", label, std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Temporanei di `fs_atomic` rimasti nella cartella `.omp`.
    fn residui(omp_dir: &Path) -> Vec<String> {
        fs::read_dir(omp_dir)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .filter(|name| name.ends_with(".tmp"))
            .collect()
    }

    #[test]
    fn scrive_la_coda_senza_lasciare_temporanei() {
        let project = temp_project("scrittura");
        let project_str = project.to_str().unwrap();

        write_tasks_file(project_str, "{\"tasks\":[]}").unwrap();

        let file = project_tasks_file(project_str);
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"tasks\":[]}");
        assert!(residui(&project.join(".omp")).is_empty());

        // La seconda scrittura sostituisce, non accoda
        write_tasks_file(project_str, "{\"tasks\":[1]}").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"tasks\":[1]}");
        assert!(residui(&project.join(".omp")).is_empty());

        let _ = fs::remove_dir_all(&project);
    }

    /// S22: se la scrittura non riesce, la coda precedente deve restare
    /// leggibile. Togliamo il permesso di scrittura a `.omp`: il temporaneo
    /// non nasce e la destinazione non viene mai toccata.
    #[cfg(unix)]
    #[test]
    fn una_scrittura_fallita_lascia_la_coda_precedente() {
        use std::os::unix::fs::PermissionsExt;

        let project = temp_project("fallimento");
        let project_str = project.to_str().unwrap();
        let omp_dir = project.join(".omp");

        write_tasks_file(project_str, "prima").unwrap();

        let permessi_originali = fs::metadata(&omp_dir).unwrap().permissions();
        fs::set_permissions(&omp_dir, fs::Permissions::from_mode(0o500)).unwrap();

        // Root ignora i permessi: senza un errore riproducibile non c'e'
        // niente da verificare, si ripulisce e si esce.
        let sonda = omp_dir.join("sonda");
        if fs::write(&sonda, "x").is_ok() {
            let _ = fs::remove_file(&sonda);
            fs::set_permissions(&omp_dir, permessi_originali).unwrap();
            let _ = fs::remove_dir_all(&project);
            return;
        }

        let errore = write_tasks_file(project_str, "dopo").unwrap_err();

        assert!(
            errore.contains("Creazione temp") || errore.contains("Creating temp"),
            "errore inatteso: {}",
            errore
        );
        assert_eq!(
            fs::read_to_string(omp_dir.join("tasks.json")).unwrap(),
            "prima"
        );
        assert!(residui(&omp_dir).is_empty());

        fs::set_permissions(&omp_dir, permessi_originali).unwrap();
        let _ = fs::remove_dir_all(&project);
    }

    /// TasksAutomations-07: l'eco di Studio si riconosce dal contenuto, non
    /// da una finestra di 450 ms che coprirebbe anche una scrittura esterna.
    #[test]
    fn riconosce_le_modifiche_esterne_dal_contenuto_non_dal_tempo() {
        let state = ProjectTasksState::new();
        let project = "/tmp/omp-studio-task-07";
        let studio = r#"{"tasks":[]}"#;
        state.remember_studio_content(project, studio);

        assert!(
            !state.take_external_change(project, Some(studio)),
            "l'eco della scrittura di Studio non va notificata"
        );

        let external = r#"{"tasks":[{"id":"fuori"}]}"#;
        assert!(
            state.take_external_change(project, Some(external)),
            "una scrittura esterna subito dopo Studio va notificata"
        );
        assert!(
            !state.take_external_change(project, Some(external)),
            "lo stesso contenuto gia' notificato non si ripete"
        );

        state.remember_studio_content(project, studio);
        assert!(!state.take_external_change(project, Some(studio)));
        assert!(
            state.take_external_change(project, Some(external)),
            "tornare al contenuto di Studio non spegne le modifiche esterne"
        );
    }

    /// S8-03: un percorso relativo o inesistente (la chiave di un progetto di
    /// un'altra macchina, `c:/users/...`, vista dal Mac) non deve creare
    /// cartelle `.omp` fuori posto. Si rifiuta prima di toccare il disco.
    #[test]
    fn rifiuta_percorsi_relativi_o_inesistenti_senza_creare_cartelle() {
        for percorso in ["c:/users/nome/progetto", "progetto/relativo", ""] {
            let errore = write_tasks_file(percorso, "{\"tasks\":[]}").unwrap_err();
            assert!(
                errore.contains("non valida") || errore.contains("Invalid project folder"),
                "errore inatteso per {percorso:?}: {errore}"
            );
        }
        assert!(!Path::new("c:/users/nome/progetto/.omp").exists());
        assert!(!Path::new("progetto/relativo/.omp").exists());
    }
}
