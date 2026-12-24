//! Ponte omp -> Studio per le anteprime dei prototipi UI (vibecoding).
//!
//! L'estensione `studio_preview` (caricata con `-e` nelle sessioni lanciate
//! da Studio) scrive un file JSON per ogni prototipo generato in
//! `%LOCALAPPDATA%/omp-studio/previews`. Questo modulo osserva la cartella,
//! legge i nuovi file e li inoltra al frontend con l'evento `preview://new`:
//! la colonna centrale apre l'anteprima sandbox interattiva (per file SVG
//! il rendering e' completamente isolato con sandbox restrittivo privo di script).

use std::path::{Path, PathBuf};
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

/// Cartella di scambio condivisa con l'estensione.
pub fn previews_dir() -> Option<PathBuf> {
    if cfg!(target_os = "windows") {
        let local = std::env::var("LOCALAPPDATA").ok()?;
        Some(PathBuf::from(local).join("omp-studio").join("previews"))
    } else {
        let home = std::env::var("HOME").ok()?;
        Some(PathBuf::from(home).join(".omp-studio").join("previews"))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct PreviewPayload {
    pub id: String,
    pub title: String,
    pub file_path: String,
    pub cwd: String,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lane_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default)]
    pub snapshot: bool,
    /// Studio Design: il design a cui appartiene il render (o la notifica).
    /// La superficie della corsia apre Studio Design invece dell'anteprima.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub design_id: Option<String>,
    /// `false`: solo notifica di una nuova versione, nessun render da fare.
    #[serde(default = "render_default")]
    pub render: bool,
}

fn render_default() -> bool {
    true
}

fn read_preview(path: &std::path::Path) -> Option<PreviewPayload> {
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let id = value.get("id")?.as_str()?.to_string();
    let title = value
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| crate::tr!("Prototipo", "Prototype"))
        .to_string();
    let file_path = value
        .get("file_path")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let design_id = value
        .get("design_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| crate::design::valid_design_id(s))
        .map(str::to_string);
    let render = value.get("render").and_then(|v| v.as_bool()).unwrap_or(true);
    // Una notifica di Studio Design non ha file da disegnare.
    if file_path.trim().is_empty() && (design_id.is_none() || render) {
        return None;
    }
    let cwd = value
        .get("cwd")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let session_id = value
        .get("session_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let lane_id = value
        .get("lane_id")
        .or_else(|| value.get("laneId"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let project_id = value
        .get("project_id")
        .or_else(|| value.get("projectId"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let snapshot = value
        .get("snapshot")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    Some(PreviewPayload {
        id,
        title,
        file_path,
        cwd,
        session_id,
        lane_id,
        project_id,
        snapshot,
        design_id,
        render,
    })
}

pub struct PreviewWatcherState {
    seen: Mutex<PreviewSeen>,
}

/// Cosa il watcher ha gia' inoltrato.
///
/// Basta la data piu' recente gia' vista, ma non basta da sola: due prototipi
/// prodotti nello stesso millisecondo hanno la stessa data e, tenendo solo la
/// data, il secondo risultava «gia' visto» senza esserlo mai stato. Qui si
/// ricordano anche i file con quella data (F18).
#[derive(Default)]
struct PreviewSeen {
    stamp: u64,
    paths: Vec<PathBuf>,
}

impl PreviewWatcherState {
    pub fn new() -> Self {
        Self {
            seen: Mutex::new(PreviewSeen::default()),
        }
    }
}

/// Tutti i JSON di anteprima della cartella, in ordine di scrittura. Non solo
/// il piu' recente: un debounce di 150 ms puo' raccogliere due prototipi e il
/// primo non e' mai piu' il «newest» del giro dopo (F18).
fn list_previews(dir: &std::path::Path) -> Vec<(PathBuf, u64)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut previews = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if file_name.starts_with('.') || file_name.ends_with(".ack.json") {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let Ok(modified) = meta.modified() else {
            continue;
        };
        let stamp = modified
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        previews.push((path, stamp));
    }
    previews.sort_by(|(left_path, left_stamp), (right_path, right_stamp)| {
        left_stamp.cmp(right_stamp).then_with(|| left_path.cmp(right_path))
    });
    previews
}

fn already_seen(seen: &PreviewSeen, path: &std::path::Path, stamp: u64) -> bool {
    stamp < seen.stamp || (stamp == seen.stamp && seen.paths.iter().any(|known| known == path))
}

fn mark_seen(seen: &mut PreviewSeen, path: &std::path::Path, stamp: u64) {
    if stamp > seen.stamp {
        seen.stamp = stamp;
        seen.paths.clear();
    }
    if !seen.paths.iter().any(|known| known == path) {
        seen.paths.push(path.to_owned());
    }
}

/// Segna come gia' visti i prototipi rimasti da sessioni precedenti: non vanno
/// riproposti all'avvio, puntano spesso a file spariti.
fn seed_previews(state: &PreviewWatcherState, dir: &std::path::Path) {
    let mut seen = state.seen.lock();
    for (path, stamp) in list_previews(dir) {
        mark_seen(&mut seen, &path, stamp);
    }
}

/// Inoltra i prototipi non ancora visti e restituisce quanti ne ha emessi.
/// `emit` e' iniettabile per provare il caso di due prototipi nello stesso
/// debounce senza una finestra Tauri.
fn emit_pending(
    state: &PreviewWatcherState,
    dir: &std::path::Path,
    mut emit: impl FnMut(&PreviewPayload),
) -> usize {
    let mut emitted = 0;
    for (path, stamp) in list_previews(dir) {
        if already_seen(&state.seen.lock(), &path, stamp) {
            continue;
        }
        // Il file illeggibile non si segna come visto (se resta il piu'
        // recente si riprova al giro dopo) e non ferma i prototipi successivi:
        // uno solo corrotto non deve bloccare la coda delle anteprime.
        let Some(payload) = read_preview(&path) else { continue };
        emit(&payload);
        mark_seen(&mut state.seen.lock(), &path, stamp);
        emitted += 1;
    }
    emitted
}

fn scan_and_emit(app: &AppHandle, state: &PreviewWatcherState) {
    let started = std::time::Instant::now();
    let Some(dir) = previews_dir() else { return };
    let emitted = emit_pending(state, &dir, |payload| {
        let _ = app.emit("preview://new", payload);
    });
    if emitted > 0 {
        crate::perf_trace::record("watch", "previews scan", started.elapsed());
    }
}

fn setup_previews_watcher(
    dir: &std::path::Path,
    tx: std::sync::mpsc::Sender<()>,
) -> (Option<notify::RecommendedWatcher>, bool) {
    let Ok(mut watcher) = notify::recommended_watcher(move |_res| {
        let _ = tx.send(());
    }) else {
        return (None, false);
    };

    // Se la cartella `previews` esiste, la osserviamo direttamente in modalita' non ricorsiva:
    // `list_previews` legge solo i file diretti senza scendere in sottocartelle (PERF-14).
    if dir.exists() && watcher.watch(dir, RecursiveMode::NonRecursive).is_ok() {
        return (Some(watcher), true);
    }

    // Se la cartella non esiste ancora, osserviamo il genitore (~/.omp-studio)
    // in modo NON ricorsivo solo per accorgerci di quando la cartella viene creata,
    // per poi passare a osservare direttamente il target.
    if let Some(parent) = dir.parent() {
        if parent.exists() && watcher.watch(parent, RecursiveMode::NonRecursive).is_ok() {
            return (Some(watcher), false);
        }
    }

    if watcher.watch(dir, RecursiveMode::NonRecursive).is_ok() {
        return (Some(watcher), true);
    }

    (None, false)
}

/// Cadenza della pulizia della cartella di scambio: a tempo, non a ogni conferma.
const PRUNE_INTERVAL: Duration = Duration::from_secs(60);

/// Avvia il watcher dei prototipi all'avvio dell'app. Un thread a eventi con
/// debounce di 150 ms e controllo di sicurezza ogni 60 s (PERF-14): nessun polling a 2 Hz.
pub fn spawn_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let state = PreviewWatcherState::new();

        let Some(dir) = previews_dir() else { return };
        let _ = std::fs::create_dir_all(&dir);

        // I JSON rimasti da sessioni precedenti non vanno riproposti a ogni
        // avvio: puntano spesso a file ormai spariti e riaprirebbero
        // un'anteprima vuota che l'utente ha gia' chiuso. Si mostrano solo
        // le anteprime prodotte dopo l'avvio.
        seed_previews(&state, &dir);

        let (tx, rx) = std::sync::mpsc::channel();
        let (mut watcher, mut watching_target) = setup_previews_watcher(&dir, tx.clone());
        let mut last_prune = std::time::Instant::now();
        prune_stale_files(&dir);

        loop {
            // Timeout allungato a 60 s per ridurre i risvegli periodici a riposo (PERF-14).
            match rx.recv_timeout(Duration::from_secs(60)) {
                Ok(()) => {
                    // Debounce di 150 ms per raggruppare scritture rapide dello stesso file
                    std::thread::sleep(Duration::from_millis(150));
                    while rx.try_recv().is_ok() {}
                    // Anche con eventi continui la pulizia a tempo deve avvenire
                    // (PF-P4): qui non si aspetta il ramo di timeout.
                    if last_prune.elapsed() >= PRUNE_INTERVAL {
                        prune_stale_files(&dir);
                        last_prune = std::time::Instant::now();
                    }

                    // Se stavamo osservando il genitore in attesa della creazione della cartella,
                    // passiamo a osservare direttamente il target non appena esiste.
                    if !watching_target && dir.exists() {
                        let (new_watcher, target) = setup_previews_watcher(&dir, tx.clone());
                        if new_watcher.is_some() {
                            watcher = new_watcher;
                            watching_target = target;
                        }
                    }

                    scan_and_emit(&app, &state);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    // Pulizia a tempo della cartella di scambio (PF-P4) e rescan
                    // di sicurezza periodico ogni 60 s (PERF-14).
                    if last_prune.elapsed() >= PRUNE_INTERVAL {
                        prune_stale_files(&dir);
                        last_prune = std::time::Instant::now();
                    }
                    if !dir.exists() || watcher.is_none() || !watching_target {
                        let _ = std::fs::create_dir_all(&dir);
                        let (new_watcher, target) = setup_previews_watcher(&dir, tx.clone());
                        if new_watcher.is_some() {
                            watcher = new_watcher;
                            watching_target = target;
                        }
                    }
                    scan_and_emit(&app, &state);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    break;
                }
            }
        }
    });
}

/// Scrive atomicamente il file di ack `<id>.ack.json` nella cartella previews.
/// Valida il charset dell'identificatore per prevenire directory traversal.
fn studio_preview_ack_sync(id: String, ack: serde_json::Value) -> Result<(), String> {
    let Some(dir) = previews_dir() else {
        return Err(crate::tr!(
            "Impossibile risolvere la cartella delle anteprime",
            "Could not resolve the previews folder"
        ).to_string());
    };
    write_ack_in(&dir, &id, &ack)
}

/// Scrittura dell'ack in una cartella esplicita (test compresi). La pulizia dei
/// file vecchi non avviene qui: farla a ogni conferma rileggeva la cartella
/// (e cancellava file) per ogni anteprima, come prima (PF-P4). La fa il
/// watcher, una volta al minuto.
fn write_ack_in(dir: &Path, id: &str, ack: &serde_json::Value) -> Result<(), String> {
    let clean_id = id.trim();
    if clean_id.is_empty() || clean_id.len() > 128 {
        return Err(crate::tr!(
            "Identificatore preview non valido o troppo lungo",
            "Invalid or too long preview identifier"
        ).to_string());
    }
    if !clean_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(crate::tr!(
            "Identificatore preview contiene caratteri non ammessi",
            "Preview identifier contains disallowed characters"
        ).to_string());
    }

    if let Err(e) = std::fs::create_dir_all(dir) {
        return Err(crate::tr!(
            format!("Impossibile creare la cartella delle anteprime: {e}"),
            format!("Could not create the previews folder: {e}")
        ));
    }

    let ack_file = dir.join(format!("{clean_id}.ack.json"));
    let tmp_file = dir.join(format!(
        ".{clean_id}.ack.json.tmp.{}.{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));

    let json_bytes = serde_json::to_vec_pretty(ack)
        .map_err(|e| {
            crate::tr!(
                format!("Serializzazione ack fallita: {e}"),
                format!("Ack serialization failed: {e}")
            )
        })?;

    std::fs::write(&tmp_file, &json_bytes)
        .map_err(|e| {
            crate::tr!(
                format!("Scrittura file temporaneo fallita: {e}"),
                format!("Writing the temporary file failed: {e}")
            )
        })?;

    if let Err(err) = std::fs::rename(&tmp_file, &ack_file) {
        let _ = std::fs::remove_file(&ack_file);
        if let Err(e) = std::fs::rename(&tmp_file, &ack_file) {
            let _ = std::fs::remove_file(&tmp_file);
            return Err(crate::tr!(
                format!("Rinomina file ack fallita: {e} (tentativo iniziale: {err})"),
                format!("Renaming the ack file failed: {e} (first attempt: {err})")
            ));
        }
    }

    Ok(())
}

/// Scrive atomicamente il file di ack `<id>.ack.json` nella cartella previews.
/// Sposta l'I/O su thread pool con spawn_blocking per non bloccare l'event loop Tauri.
#[tauri::command]
pub async fn studio_preview_ack(id: String, ack: serde_json::Value) -> Result<(), String> {
    tokio::task::spawn_blocking(move || studio_preview_ack_sync(id, ack))
        .await
        .map_err(|e| {
        crate::tr!(
            format!("Task studio_preview_ack fallito: {e}"),
            format!("studio_preview_ack task failed: {e}")
        )
    })?
}

/// Impronta leggera di un file del prototipo (PF-P6): l'anteprima la legge al
/// fuoco della finestra e rilegge il contenuto solo se e' cambiata. Su un
/// progetto di un'altra macchina evita di trasferire il file a ogni fuoco.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewFileStamp {
    pub exists: bool,
    /// Millisecondi dall'epoca dell'ultima modifica; 0 se il file system non la da'.
    pub modified: u64,
    pub size: u64,
}

/// Radice canonica del progetto, riusata da tutte le impronte di una stat batch.
///
/// Usa la stringa cosi' com'e' arrivata: e' la stessa che `link/access.rs` ha
/// autorizzato contro le radici. Convertire i backslash qui dopo
/// l'autorizzazione farebbe canonicalizzare una radice diversa da quella
/// concessa (PERF-020).
fn project_base(project_path: &str) -> Option<PathBuf> {
    if project_path.trim().is_empty() {
        return None;
    }
    std::fs::canonicalize(project_path).ok()
}

/// Impronta confinata di un file relativo a una radice gia' canonica.
fn preview_file_stamp_at(base: &Path, rel: &str) -> Result<PreviewFileStamp, String> {
    let missing = PreviewFileStamp { exists: false, modified: 0, size: 0 };
    if rel.trim().is_empty() || rel.contains('\0') {
        return Ok(missing);
    }
    let relative = rel.replace('\\', "/");
    let Ok(target) = std::fs::canonicalize(base.join(relative.trim_start_matches('/'))) else {
        return Ok(missing);
    };
    if !target.starts_with(base) || !target.is_file() {
        return Ok(missing);
    }
    let meta = std::fs::metadata(&target).map_err(|e| {
        crate::tr!(
            format!("Lettura dei metadati del prototipo fallita: {e}"),
            format!("Reading the prototype metadata failed: {e}")
        )
    })?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|since| since.as_millis() as u64)
        .unwrap_or(0);
    Ok(PreviewFileStamp { exists: true, modified, size: meta.len() })
}

/// Percorso del prototipo confinato nella radice del progetto: la stessa
/// proprieta' di `resolve_path` dei progetti, senza risolverne i nomi ambigui
/// (qui serve solo sapere se il file che l'anteprima mostra e' cambiato).
fn preview_file_stamp(project_path: &str, rel: &str) -> Result<PreviewFileStamp, String> {
    let missing = Ok(PreviewFileStamp { exists: false, modified: 0, size: 0 });
    if project_path.trim().is_empty() || rel.trim().is_empty() || rel.contains('\0') {
        return missing;
    }
    let Some(base) = project_base(project_path) else { return missing };
    preview_file_stamp_at(&base, rel)
}

#[tauri::command]
pub async fn preview_file_mtime(project_path: String, rel: String) -> Result<PreviewFileStamp, String> {
    let _span = crate::perf_trace::span("preview", "preview_file_mtime");
    tokio::task::spawn_blocking(move || preview_file_stamp(&project_path, &rel))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task preview_file_mtime fallito: {e}"),
                format!("preview_file_mtime task failed: {e}")
            )
        })?
}

/// Impronta di un file in una stat batch (PERF-020): al ritorno su una corsia
/// o un progetto si controllano mtime e dimensione di tutte le schede con una
/// sola chiamata, e solo i file cambiati vengono riletti.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileStamp {
    pub rel: String,
    pub exists: bool,
    /// Millisecondi dall'epoca dell'ultima modifica; 0 se il file system non la da'.
    pub modified: u64,
    pub size: u64,
}

fn file_stat_many_sync(project_path: &str, rels: &[String]) -> Vec<ProjectFileStamp> {
    let base = project_base(project_path);
    rels.iter()
        .map(|rel| {
            let missing = PreviewFileStamp { exists: false, modified: 0, size: 0 };
            let stamp = match base.as_deref() {
                Some(base) => preview_file_stamp_at(base, rel).unwrap_or(missing),
                None => missing,
            };
            ProjectFileStamp {
                rel: rel.clone(),
                exists: stamp.exists,
                modified: stamp.modified,
                size: stamp.size,
            }
        })
        .collect()
}

#[tauri::command]
pub async fn file_stat_many(
    project_path: String,
    rels: Vec<String>,
) -> Result<Vec<ProjectFileStamp>, String> {
    let _span = crate::perf_trace::span("preview", "file_stat_many");
    tokio::task::spawn_blocking(move || file_stat_many_sync(&project_path, &rels))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task file_stat_many fallito: {e}"),
                format!("file_stat_many task failed: {e}")
            )
        })
}

/// Pulizia a tempo della cartella di scambio (PF-P4): ack non letti e JSON di
/// scambio consumati (l'estensione li lascia li') piu' vecchi di dieci minuti.
/// Chiamata dal watcher una volta al minuto e all'avvio, mai da una conferma.
fn prune_stale_files(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let max_age = std::time::Duration::from_secs(600);
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        // `.` nascosti sono file temporanei in scrittura: non si toccano.
        if name.starts_with('.') {
            continue;
        }
        let is_exchange = name.ends_with(".ack.json") || name.ends_with(".json");
        if !is_exchange {
            continue;
        }
        let stale = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > max_age);
        if stale {
            let _ = std::fs::remove_file(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_read_preview_with_lane_and_project_id() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-1-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("test_preview.json");
        let content = serde_json::json!({
            "id": "prev-123",
            "title": "Card Widget",
            "file_path": "proto/card-widget.html",
            "cwd": "C:/repos/portalino",
            "session_id": "sess-456",
            "lane_id": "lane-worktree-1",
            "project_id": "proj-1"
        });
        std::fs::write(&path, content.to_string()).unwrap();
        let payload = read_preview(&path).expect("lettura preview fallita");
        assert_eq!(payload.id, "prev-123");
        assert_eq!(payload.title, "Card Widget");
        assert_eq!(payload.file_path, "proto/card-widget.html");
        assert_eq!(payload.cwd, "C:/repos/portalino");
        assert_eq!(payload.session_id, "sess-456");
        assert_eq!(payload.lane_id, Some("lane-worktree-1".to_string()));
        assert_eq!(payload.project_id, Some("proj-1".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_preview_supports_camel_case_identifiers() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-2-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("test_preview_camel.json");
        let content = serde_json::json!({
            "id": "prev-camel",
            "title": "Card Camel",
            "file_path": "proto/camel.html",
            "cwd": "C:/repos/.omp-wt-portalino-lane",
            "session_id": "sess-789",
            "laneId": "wt-ui",
            "projectId": "proj-ui"
        });
        std::fs::write(&path, content.to_string()).unwrap();
        let payload = read_preview(&path).expect("lettura preview fallita");
        assert_eq!(payload.lane_id, Some("wt-ui".to_string()));
        assert_eq!(payload.project_id, Some("proj-ui".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_preview_legacy_without_lane_fields() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-3-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("test_preview_legacy.json");
        let content = serde_json::json!({
            "id": "prev-legacy",
            "title": "Legacy Preview",
            "file_path": "proto/legacy.html",
            "cwd": "C:/repos/portalino",
            "session_id": "sess-legacy"
        });
        std::fs::write(&path, content.to_string()).unwrap();
        let payload = read_preview(&path).expect("lettura preview legacy fallita");
        assert_eq!(payload.lane_id, None);
        assert_eq!(payload.project_id, None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_startup_seed_skips_old_previews_but_emits_new_ones() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-4-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let base = std::time::SystemTime::now() - Duration::from_secs(60);
        let old = dir.join("old.json");
        write_preview(&old, "{}", base);

        // Stato come dopo l'avvio: l'anteprima preesistente non va riemessa.
        let state = PreviewWatcherState::new();
        seed_previews(&state, &dir);
        let mut emitted: Vec<String> = Vec::new();
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 0);

        // Un'anteprima prodotta dopo l'avvio va invece inoltrata.
        let new = dir.join("new.json");
        write_preview(&new, r#"{"id":"prev-new","file_path":"proto/new.html"}"#, base + Duration::from_secs(30));
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 1);
        assert_eq!(emitted, vec!["prev-new"]);
        // Un secondo giro non la ripete: il watcher riceve piu' eventi per la
        // stessa scrittura e il prototipo non deve riaprirsi da solo.
        assert_eq!(emit_pending(&state, &dir, |_| {}), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_two_previews_in_the_same_debounce_are_both_emitted() {
        // F18: con il confronto sul solo file piu' recente il primo prototipo
        // di un debounce non veniva mai inoltrato.
        let dir = std::env::temp_dir().join(format!("omp-test-prev-batch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let base = std::time::SystemTime::now() - Duration::from_secs(30);
        write_preview(&dir.join("a.json"), r#"{"id":"prev-a","file_path":"proto/a.html"}"#, base + Duration::from_millis(10));
        // Stessa data al millisecondo: il caso che «solo la data» perdeva.
        write_preview(&dir.join("b.json"), r#"{"id":"prev-b","file_path":"proto/b.html"}"#, base + Duration::from_millis(10));

        let state = PreviewWatcherState::new();
        let mut emitted: Vec<String> = Vec::new();
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 2);
        assert_eq!(emitted, vec!["prev-a", "prev-b"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Scrive un prototipo datandolo: i test non possono aspettare il mtime reale.
    fn write_preview(path: &std::path::Path, content: &str, stamp: std::time::SystemTime) {
        std::fs::write(path, content).unwrap();
        std::fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(stamp)
            .unwrap();
    }

    #[test]
    fn test_a_broken_preview_does_not_block_the_next_one() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-broken-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let base = std::time::SystemTime::now() - Duration::from_secs(20);
        write_preview(&dir.join("broken.json"), "not json", base + Duration::from_millis(5));
        write_preview(
            &dir.join("good.json"),
            r#"{"id":"prev-good","file_path":"proto/good.html"}"#,
            base + Duration::from_millis(10)
        );

        let state = PreviewWatcherState::new();
        let mut emitted: Vec<String> = Vec::new();
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 1);
        assert_eq!(emitted, vec!["prev-good"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_preview_with_snapshot() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-snap-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("test_preview_snap.json");
        let content = serde_json::json!({
            "id": "prev-snap",
            "title": "Snap Card",
            "file_path": "proto/snap.html",
            "cwd": "C:/repos/portalino",
            "session_id": "sess-snap",
            "snapshot": true
        });
        std::fs::write(&path, content.to_string()).unwrap();
        let payload = read_preview(&path).expect("lettura preview snapshot fallita");
        assert!(payload.snapshot);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_preview_listing_ignores_ack_and_hidden_files() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-ack-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let ack_file = dir.join("test1.ack.json");
        std::fs::write(&ack_file, "{}").unwrap();
        let tmp_file = dir.join(".tmp_preview.json");
        std::fs::write(&tmp_file, "{}").unwrap();
        assert!(list_previews(&dir).is_empty());

        let valid = dir.join("real.json");
        std::fs::write(&valid, "{}").unwrap();
        let listed = list_previews(&dir);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].0, valid);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// PF-P4: la conferma non pulisce la cartella (lo faceva a ogni ack,
    /// rileggendola per intero) e la pulizia a tempo toglie ack e JSON vecchi.
    #[test]
    fn ack_write_does_not_prune_and_the_timer_does() {
        let dir = std::env::temp_dir().join(format!("omp-test-prev-prune-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let old = std::time::SystemTime::now() - Duration::from_secs(3600);
        write_preview(&dir.join("stale.ack.json"), "{}", old);
        write_preview(&dir.join("consumed.json"), "{}", old);
        write_preview(&dir.join(".pending.json.tmp"), "{}", old);

        write_ack_in(&dir, "fresh", &serde_json::json!({ "ok": true })).unwrap();
        assert!(dir.join("fresh.ack.json").exists());
        assert!(dir.join("stale.ack.json").exists(), "la conferma non deve cancellare nulla");
        assert!(dir.join("consumed.json").exists());

        prune_stale_files(&dir);
        assert!(dir.join("fresh.ack.json").exists());
        assert!(!dir.join("stale.ack.json").exists());
        assert!(!dir.join("consumed.json").exists());
        assert!(dir.join(".pending.json.tmp").exists(), "i temporanei in scrittura restano");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// PF-P6: l'impronta legge solo i metadati e resta confinata nel progetto.
    #[test]
    fn preview_file_stamp_is_confined_and_tracks_changes() {
        let root = std::env::temp_dir().join(format!("omp-test-prev-stamp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("proto")).unwrap();
        std::fs::write(root.join("proto/card.html"), "<p>uno</p>").unwrap();
        let root_str = root.to_string_lossy().to_string();

        let first = preview_file_stamp(&root_str, "proto/card.html").unwrap();
        assert!(first.exists);
        assert_eq!(first.size, "<p>uno</p>".len() as u64);
        let unchanged = preview_file_stamp(&root_str, "proto/card.html").unwrap();
        assert_eq!(first.modified, unchanged.modified);

        std::fs::write(root.join("proto/card.html"), "<p>due righe</p>").unwrap();
        let second = preview_file_stamp(&root_str, "proto/card.html").unwrap();
        assert_eq!(
            second.size,
            "<p>due righe</p>".len() as u64,
            "la dimensione nuova dice che il file e' cambiato"
        );

        assert!(!preview_file_stamp(&root_str, "proto/missing.html").unwrap().exists);
        // Fuori dalla radice: non si legge nulla.
        assert!(!preview_file_stamp(&root_str, "../escape.html").unwrap().exists);
        assert!(!preview_file_stamp("", "proto/card.html").unwrap().exists);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// PERF-020: la stat batch restituisce un'impronta per ogni percorso
    /// richiesto e resta confinata come quella singola.
    #[test]
    fn file_stat_many_stamps_each_requested_file() {
        let root = std::env::temp_dir().join(format!("omp-test-prev-batch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("proto")).unwrap();
        std::fs::write(root.join("proto/card.html"), "<p>uno</p>").unwrap();
        let root_str = root.to_string_lossy().to_string();
        let rels = vec![
            "proto/card.html".to_string(),
            "proto/missing.html".to_string(),
            "../escape.html".to_string(),
        ];
        let stamps = file_stat_many_sync(&root_str, &rels);
        assert_eq!(stamps.len(), 3);
        assert_eq!(stamps[0].rel, "proto/card.html");
        assert!(stamps[0].exists);
        assert_eq!(stamps[0].size, "<p>uno</p>".len() as u64);
        assert!(!stamps[1].exists);
        assert!(!stamps[2].exists, "un percorso fuori radice non si legge");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// PERF-020: la radice canonica e' esattamente la stringa autorizzata da
    /// `link/access.rs`; i backslash non diventano separatori dopo.
    #[cfg(not(target_os = "windows"))]
    #[test]
    fn file_stat_many_keeps_the_authorized_root_string() {
        let temp = std::env::temp_dir().join(format!("omp-test-prev-auth-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        let project = temp.join("project");
        let outside = temp.join("outside");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "fuori").unwrap();
        std::fs::write(project.join("ok.txt"), "dentro").unwrap();
        let tricky = format!("{}\\..\\outside", project.to_string_lossy());
        let rels = vec!["secret.txt".to_string()];
        assert!(
            !file_stat_many_sync(&tricky, &rels)[0].exists,
            "una radice con backslash non deve risolversi in un'altra cartella"
        );
        let inside = vec!["ok.txt".to_string()];
        let stamps = file_stat_many_sync(&project.to_string_lossy(), &inside);
        assert!(stamps[0].exists);
        let _ = std::fs::remove_dir_all(&temp);
    }

    #[test]
    fn test_studio_preview_ack_id_validation() {
        assert!(studio_preview_ack_sync("".to_string(), serde_json::json!({})).is_err());
        assert!(studio_preview_ack_sync("../bad_id".to_string(), serde_json::json!({})).is_err());
        assert!(studio_preview_ack_sync("bad id with spaces".to_string(), serde_json::json!({})).is_err());
    }
}
