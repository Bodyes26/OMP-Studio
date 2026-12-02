//! Ponte omp -> Studio per i diagrammi.
//!
//! L'estensione `studio-diagram` (caricata con `-e` nelle sessioni lanciate
//! da Studio) scrive un file JSON per ogni diagramma in
//! `%LOCALAPPDATA%/omp-studio/diagrams`. Questo modulo osserva la cartella,
//! legge i nuovi file e li inoltra al frontend con l'evento
//! `diagram://new`: la colonna centrale mostra la whiteboard Mermaid.

use std::path::PathBuf;
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

/// Cartella di scambio condivisa con l'estensione. Deve restare allineata
/// con `extensions/studio-diagram.ts`.
pub fn diagrams_dir() -> Option<PathBuf> {
    if cfg!(target_os = "windows") {
        let local = std::env::var("LOCALAPPDATA").ok()?;
        Some(PathBuf::from(local).join("omp-studio").join("diagrams"))
    } else {
        let home = std::env::var("HOME").ok()?;
        Some(PathBuf::from(home).join(".omp-studio").join("diagrams"))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct DiagramPayload {
    pub id: String,
    pub title: String,
    pub mermaid: String,
    pub cwd: String,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lane_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

fn read_diagram(path: &std::path::Path) -> Option<DiagramPayload> {
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    // Un file parziale o corrotto viene ignorato: il prossimo evento di
    // scrittura lo rileggera' completo. Nessun errore visibile all'utente.
    let id = value.get("id")?.as_str()?.to_string();
    let title = value
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| crate::tr!("Diagramma", "Diagram"))
        .to_string();
    let mermaid = value.get("mermaid")?.as_str()?.to_string();
    if mermaid.trim().is_empty() {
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
    Some(DiagramPayload {
        id,
        title,
        mermaid,
        cwd,
        session_id,
        lane_id,
        project_id,
    })
}

pub struct DiagramWatcherState {
    seen: Mutex<DiagramSeen>,
}

/// Cosa il watcher ha gia' inoltrato.
///
/// Basta la data piu' recente gia' vista, ma non basta da sola: due diagrammi
/// prodotti nello stesso millisecondo hanno la stessa data e, tenendo solo la
/// data, il secondo risultava «gia' visto» senza esserlo mai stato. Qui si
/// ricordano anche i file con quella data (F18).
#[derive(Default)]
struct DiagramSeen {
    stamp: u64,
    paths: Vec<PathBuf>,
}

impl DiagramWatcherState {
    pub fn new() -> Self {
        Self {
            seen: Mutex::new(DiagramSeen::default()),
        }
    }
}

/// Tutti i JSON di diagramma della cartella, in ordine di scrittura. Non solo
/// il piu' recente: un debounce di 150 ms puo' raccogliere due `studio_diagram`
/// e il primo non e' mai piu' il «newest» del giro dopo (F18).
fn list_diagrams(dir: &std::path::Path) -> Vec<(PathBuf, u64)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    // Solo file .json: la cartella cresce nel tempo, ma ogni giro scandisce
    // solo l'elenco dei nomi (pochi file, lettura economica).
    let mut diagrams = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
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
        diagrams.push((path, stamp));
    }
    diagrams.sort_by(|(left_path, left_stamp), (right_path, right_stamp)| {
        left_stamp.cmp(right_stamp).then_with(|| left_path.cmp(right_path))
    });
    diagrams
}

fn already_seen(seen: &DiagramSeen, path: &std::path::Path, stamp: u64) -> bool {
    stamp < seen.stamp || (stamp == seen.stamp && seen.paths.iter().any(|known| known == path))
}

fn mark_seen(seen: &mut DiagramSeen, path: &std::path::Path, stamp: u64) {
    if stamp > seen.stamp {
        seen.stamp = stamp;
        seen.paths.clear();
    }
    if !seen.paths.iter().any(|known| known == path) {
        seen.paths.push(path.to_owned());
    }
}

/// Segna come gia' visti i diagrammi rimasti da sessioni precedenti: non vanno
/// riproposti a ogni avvio della finestra, puntano spesso a progetti che non
/// esistono piu' e aprirebbero la whiteboard da soli. Allineato al watcher
/// delle anteprime.
fn seed_diagrams(state: &DiagramWatcherState, dir: &std::path::Path) {
    let mut seen = state.seen.lock();
    for (path, stamp) in list_diagrams(dir) {
        mark_seen(&mut seen, &path, stamp);
    }
}

/// Inoltra i diagrammi non ancora visti e restituisce quanti ne ha emessi.
/// `emit` e' iniettabile per provare il caso di due diagrammi nello stesso
/// debounce senza una finestra Tauri.
fn emit_pending(
    state: &DiagramWatcherState,
    dir: &std::path::Path,
    mut emit: impl FnMut(&DiagramPayload),
) -> usize {
    let mut emitted = 0;
    for (path, stamp) in list_diagrams(dir) {
        if already_seen(&state.seen.lock(), &path, stamp) {
            continue;
        }
        // Il file illeggibile non si segna come visto (se resta il piu'
        // recente si riprova al giro dopo) e non ferma i diagrammi successivi:
        // uno solo corrotto non deve bloccare la coda della whiteboard.
        let Some(payload) = read_diagram(&path) else { continue };
        // Il frontend instrada per `project_id`/`cwd`: il payload va com'e'.
        emit(&payload);
        mark_seen(&mut state.seen.lock(), &path, stamp);
        emitted += 1;
    }
    emitted
}

fn scan_and_emit(app: &AppHandle, state: &DiagramWatcherState) {
    let started = std::time::Instant::now();
    let Some(dir) = diagrams_dir() else { return };
    let emitted = emit_pending(state, &dir, |payload| {
        let _ = app.emit("diagram://new", payload);
    });
    if emitted > 0 {
        crate::perf_trace::record("watch", "diagrams scan", started.elapsed());
    }
}

fn setup_diagrams_watcher(
    dir: &std::path::Path,
    tx: std::sync::mpsc::Sender<()>,
) -> (Option<notify::RecommendedWatcher>, bool) {
    let Ok(mut watcher) = notify::recommended_watcher(move |_res| {
        let _ = tx.send(());
    }) else {
        return (None, false);
    };

    // Se la cartella `diagrams` esiste, la osserviamo direttamente in modalita' non ricorsiva:
    // `list_diagrams` legge solo i file .json diretti senza scendere in sottocartelle (PERF-14).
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

/// Avvia il watcher all'avvio dell'app. Un thread a eventi con debounce di
/// 150 ms e controllo di sicurezza ogni 60 s (PERF-14): nessun polling a 2 Hz.
pub fn spawn_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let state = DiagramWatcherState::new();

        let Some(dir) = diagrams_dir() else { return };
        let _ = std::fs::create_dir_all(&dir);

        // I JSON rimasti da sessioni precedenti non vanno riproposti a ogni
        // avvio: puntano spesso a progetti chiusi e aprirebbero la whiteboard
        // da soli. Si mostrano solo i diagrammi prodotti dopo l'avvio.
        seed_diagrams(&state, &dir);

        let (tx, rx) = std::sync::mpsc::channel();
        let (mut watcher, mut watching_target) = setup_diagrams_watcher(&dir, tx.clone());

        // Prima scansione iniziale: raccoglie subito cio' che e' arrivato tra
        // il seed e la registrazione del watcher.
        scan_and_emit(&app, &state);

        loop {
            // Timeout allungato a 60 s per ridurre i risvegli periodici a riposo (PERF-14).
            match rx.recv_timeout(Duration::from_secs(60)) {
                Ok(()) => {
                    // Debounce di 150 ms per raggruppare scritture rapide dello stesso file
                    std::thread::sleep(Duration::from_millis(150));
                    while rx.try_recv().is_ok() {}

                    // Se stavamo osservando il genitore in attesa della creazione della cartella,
                    // passiamo a osservare direttamente il target non appena esiste.
                    if !watching_target && dir.exists() {
                        let (new_watcher, target) = setup_diagrams_watcher(&dir, tx.clone());
                        if new_watcher.is_some() {
                            watcher = new_watcher;
                            watching_target = target;
                        }
                    }

                    scan_and_emit(&app, &state);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    // Rescan di sicurezza periodico ogni 60 s (PERF-14)
                    if !dir.exists() || watcher.is_none() || !watching_target {
                        let _ = std::fs::create_dir_all(&dir);
                        let (new_watcher, target) = setup_diagrams_watcher(&dir, tx.clone());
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_read_diagram_with_lane_and_project_id() {
        let dir = std::env::temp_dir().join(format!("omp-test-diag-1-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("test_diagram.json");
        let content = serde_json::json!({
            "id": "diag-123",
            "title": "Architettura Flusso",
            "mermaid": "graph TD\nA-->B",
            "cwd": "C:/repos/portalino",
            "session_id": "sess-456",
            "lane_id": "wt-feature",
            "project_id": "proj-coldiretti"
        });
        std::fs::write(&path, content.to_string()).unwrap();
        let payload = read_diagram(&path).expect("lettura diagramma fallita");
        assert_eq!(payload.id, "diag-123");
        assert_eq!(payload.title, "Architettura Flusso");
        assert_eq!(payload.mermaid, "graph TD\nA-->B");
        assert_eq!(payload.cwd, "C:/repos/portalino");
        assert_eq!(payload.session_id, "sess-456");
        assert_eq!(payload.lane_id, Some("wt-feature".to_string()));
        assert_eq!(payload.project_id, Some("proj-coldiretti".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_diagram_supports_camel_case_identifiers() {
        let dir = std::env::temp_dir().join(format!("omp-test-diag-2-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("test_diagram_camel.json");
        let content = serde_json::json!({
            "id": "diag-camel",
            "title": "Diagramma Camel",
            "mermaid": "flowchart LR\nX-->Y",
            "cwd": "C:/repos/.omp-wt-portalino-lane",
            "session_id": "sess-789",
            "laneId": "lane-secondaria",
            "projectId": "proj-main"
        });
        std::fs::write(&path, content.to_string()).unwrap();
        let payload = read_diagram(&path).expect("lettura diagramma fallita");
        assert_eq!(payload.lane_id, Some("lane-secondaria".to_string()));
        assert_eq!(payload.project_id, Some("proj-main".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_diagram_legacy_without_lane_fields() {
        let dir = std::env::temp_dir().join(format!("omp-test-diag-3-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("test_diagram_legacy.json");
        let content = serde_json::json!({
            "id": "diag-legacy",
            "title": "Legacy",
            "mermaid": "stateDiagram-v2\n[*]-->S1",
            "cwd": "C:/repos/portalino",
            "session_id": "sess-legacy"
        });
        std::fs::write(&path, content.to_string()).unwrap();
        let payload = read_diagram(&path).expect("lettura diagramma legacy fallita");
        assert_eq!(payload.lane_id, None);
        assert_eq!(payload.project_id, None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Scrive un diagramma datandolo: i test non possono aspettare il mtime reale.
    fn write_diagram(path: &std::path::Path, content: &str, stamp: std::time::SystemTime) {
        std::fs::write(path, content).unwrap();
        std::fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(stamp)
            .unwrap();
    }

    #[test]
    fn test_startup_seed_skips_old_diagrams_but_emits_new_ones() {
        let dir = std::env::temp_dir().join(format!("omp-test-diag-seed-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let base = std::time::SystemTime::now() - Duration::from_secs(60);
        let old = dir.join("old.json");
        write_diagram(&old, r#"{"id":"diag-old","mermaid":"graph TD\nA-->B"}"#, base);

        // Stato come dopo l'avvio: il diagramma preesistente non va riemesso,
        // altrimenti la whiteboard si aprirebbe da sola su un progetto vecchio.
        let state = DiagramWatcherState::new();
        seed_diagrams(&state, &dir);
        let mut emitted: Vec<String> = Vec::new();
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 0);

        let new = dir.join("new.json");
        write_diagram(
            &new,
            r#"{"id":"diag-new","mermaid":"sequenceDiagram\nA->>B: Ping"}"#,
            base + Duration::from_secs(30)
        );
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 1);
        assert_eq!(emitted, vec!["diag-new"]);
        // Un secondo giro non lo ripete: il watcher riceve piu' eventi per la
        // stessa scrittura e il diagramma non deve riaprirsi da solo.
        assert_eq!(emit_pending(&state, &dir, |_| {}), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_two_diagrams_in_the_same_debounce_are_both_emitted() {
        // F18: con il confronto sul solo file piu' recente il primo diagramma
        // di un debounce non veniva mai inoltrato.
        let dir = std::env::temp_dir().join(format!("omp-test-diag-batch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let base = std::time::SystemTime::now() - Duration::from_secs(30);
        write_diagram(
            &dir.join("a.json"),
            r#"{"id":"diag-a","mermaid":"graph TD\nA-->B"}"#,
            base + Duration::from_millis(10)
        );
        // Stessa data al millisecondo: il caso che «solo la data» perdeva.
        write_diagram(
            &dir.join("b.json"),
            r#"{"id":"diag-b","mermaid":"graph TD\nB-->C"}"#,
            base + Duration::from_millis(10)
        );

        let state = DiagramWatcherState::new();
        let mut emitted: Vec<String> = Vec::new();
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 2);
        assert_eq!(emitted, vec!["diag-a", "diag-b"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_a_broken_diagram_does_not_block_the_next_one() {
        let dir = std::env::temp_dir().join(format!("omp-test-diag-broken-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let base = std::time::SystemTime::now() - Duration::from_secs(20);
        write_diagram(&dir.join("broken.json"), "not json", base + Duration::from_millis(5));
        // Una sorgente Mermaid vuota non e' un diagramma: si scarta come un
        // file illeggibile, senza fermare quello valido che segue.
        write_diagram(
            &dir.join("empty.json"),
            r#"{"id":"diag-empty","mermaid":"  "}"#,
            base + Duration::from_millis(7)
        );
        write_diagram(
            &dir.join("good.json"),
            r#"{"id":"diag-good","mermaid":"graph TD\nA-->B"}"#,
            base + Duration::from_millis(10)
        );

        let state = DiagramWatcherState::new();
        let mut emitted: Vec<String> = Vec::new();
        assert_eq!(emit_pending(&state, &dir, |payload| emitted.push(payload.id.clone())), 1);
        assert_eq!(emitted, vec!["diag-good"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
