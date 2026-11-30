//! Spostamento della sessione senza riscrivere il JSONL (R-MI-14, S11-S2).
//!
//! Il transcript viaggia cosi' com'e'. Lo stato dello spostamento vive in
//! marker separati nella cartella delle sessioni: `.moved` (la partenza e'
//! di sola lettura qui e prosegue su `machine`), `.arrival` (questo workspace
//! ha ricevuto la sessione da `sourcePath`; `originPath` e' la radice nominata
//! dal JSONL, che non si riscrive) e `.transfer` (l'identita' del
//! trasferimento, la stessa per ogni nuovo tentativo finche' il target non
//! cambia).
//!
//! Un import e' idempotente per versione del transcript (sha256): ripetere lo
//! stesso trasferimento riusa l'import, e se la macchina d'origine e'
//! proseguita aggiorna la copia inattiva solo quando e' un suo predecessore
//! verificato. Due storie divergenti non si sovrascrivono.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::State;

const MAX: u64 = 12 * 1024 * 1024;

/// Prefisso di un rifiuto *certo* dello spostamento: la destinazione non ha
/// scritto nulla, quindi la partenza puo' tornare scrivibile. Tutto il resto
/// e' un esito incerto: la partenza resta protetta e il tentativo riprende
/// dallo stesso trasferimento, senza aprire due scrittori (S11-S2).
const REFUSED: &str = "session-move-refused:";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Redirect {
    pub machine: String,
    pub source_path: String,
    pub target_path: String,
    pub project_path: String,
    pub model: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Arrival {
    source_path: String,
    target_path: String,
    /// Radice nominata dall'intestazione del JSONL: il file non si riscrive,
    /// quindi dopo un trasferimento nomina ancora la macchina d'origine
    /// (S11-S2). Assente nei marker scritti prima.
    #[serde(default)]
    origin_path: String,
    /// Identita' della versione importata del transcript (sha256).
    #[serde(default)]
    version: String,
}

/// Identita' del trasferimento, separata dal JSONL e dai marker di sola
/// lettura: resta la stessa nei nuovi tentativi dello stesso spostamento.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Transfer {
    id: String,
    machine: String,
    source_path: String,
    target_path: String,
    project_path: String,
    #[serde(default)]
    version: String,
}

/// Esito dell'import. `reused` dice che la destinazione aveva gia' questa
/// stessa versione e nessun file e' stato riscritto.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportReport {
    pub reused: bool,
    pub version: String,
}

fn roots() -> Result<PathBuf, String> {
    Ok(crate::omp_ops::agent_dir().ok_or("omp session directory unavailable")?.join("sessions"))
}
fn id(value: &str) -> Result<String, String> {
    uuid::Uuid::parse_str(value).map(|uuid| uuid.hyphenated().to_string()).map_err(|_| "Invalid session id".into())
}
fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<Option<T>, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
fn write<T: Serialize>(path: &Path, record: &T) -> Result<(), String> {
    crate::fs_atomic::atomic_write(path, &serde_json::to_vec(record).map_err(|e| e.to_string())?)
}
fn marker_in(root: &Path, session: &str, suffix: &str) -> PathBuf {
    root.join(format!(".studio-{session}.{suffix}"))
}
fn marker(session: &str, suffix: &str) -> Result<PathBuf, String> {
    Ok(marker_in(&roots()?, session, suffix))
}
fn normalize(path: &str) -> String {
    crate::session_index::normalize_path_for_compare(path)
}
/// Identita' di una versione del transcript. Il confronto vero resta sui
/// byte (uguaglianza o prefisso), il digest serve a registrare cosa e' stato
/// esportato e importato.
fn version(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(out, "{byte:02x}");
    }
    out
}
fn refused(message: impl Into<String>) -> String {
    format!("{REFUSED}{}", message.into())
}
fn uncertain(message: impl std::fmt::Display) -> String {
    format!("The transfer was applied but the destination was not confirmed: {message}")
}

/// Prima riga del transcript: la sessione e la radice che dichiara. Non passa
/// da `session_index` perche' li' la radice di un arrivo viene gia'
/// sostituita con la destinazione, mentre qui serve la provenienza.
fn header_of_line(line: &str) -> Option<(String, String)> {
    let value: serde_json::Value = serde_json::from_str(line.trim_end()).ok()?;
    if value.get("type")?.as_str()? != "session" {
        return None;
    }
    Some((value.get("id")?.as_str()?.to_string(), value.get("cwd")?.as_str()?.to_string()))
}
fn header_of_bytes(bytes: &[u8]) -> Option<(String, String)> {
    let end = bytes.iter().position(|byte| *byte == b'\n').unwrap_or(bytes.len());
    header_of_line(std::str::from_utf8(&bytes[..end]).ok()?)
}
fn header_of(path: &Path) -> Option<(String, String)> {
    use std::io::BufRead;
    let file = std::fs::File::open(path).ok()?;
    let mut line = String::new();
    std::io::BufReader::new(file).read_line(&mut line).ok()?;
    header_of_line(&line)
}

/// Stem esatto (non un prefisso abbreviato di `--resume`): due sessioni con
/// id imparentati non devono confondersi.
fn is_jsonl(path: &Path) -> bool {
    path.extension().and_then(|value| value.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("jsonl"))
}
fn is_session_file(path: &Path, session: &str) -> bool {
    if !is_jsonl(path) {
        return false;
    }
    path.file_stem()
        .and_then(|stem| stem.to_str())
        .and_then(|stem| stem.rsplit('_').next())
        .is_some_and(|id| id.eq_ignore_ascii_case(session))
}

/// Il transcript di questa sessione fra le cartelle dei progetti sotto `root`.
fn find_transcript(root: &Path, session: &str) -> Option<PathBuf> {
    for folder in std::fs::read_dir(root).ok()?.flatten() {
        if !folder.path().is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(folder.path()) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && is_session_file(&path, session) {
                return Some(path);
            }
        }
    }
    None
}

/// Cartelle che `omp` puo' usare per `project_path`: la candidata che esiste
/// gia', altrimenti una cartella con un nome legacy ma con sessioni di questo
/// workspace, altrimenti la prima da creare.
fn workspace_folder(root: &Path, project_path: &str) -> Option<PathBuf> {
    let candidates: Vec<PathBuf> = crate::session_index::session_folder_candidates(project_path)
        .into_iter()
        .map(|name| root.join(name))
        .collect();
    if let Some(existing) = candidates.iter().find(|path| path.is_dir()) {
        return Some(existing.clone());
    }
    let wanted = normalize(project_path);
    for folder in std::fs::read_dir(root).ok()?.flatten() {
        if !folder.path().is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(folder.path()) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() || !is_jsonl(&path) {
                continue;
            }
            if header_of(&path).is_some_and(|(_, cwd)| normalize(&cwd) == wanted) {
                return Some(folder.path());
            }
        }
    }
    candidates.into_iter().next()
}

/// Il JSONL non si riscrive (S11-S2): dopo un trasferimento il suo header
/// nomina ancora la macchina d'origine. Il marker d'arrivo locale dice che
/// *questo* workspace l'ha importato e da dove: allora l'header puo' nominare
/// quella provenienza invece del workspace corrente.
fn imported_here(root: &Path, session: &str, cwd: &str, declared: &str) -> bool {
    read::<Arrival>(&marker_in(root, session, "arrival")).ok().flatten().is_some_and(|note| {
        normalize(&note.target_path) == normalize(cwd)
            && (normalize(&note.source_path) == normalize(declared)
                || normalize(&note.origin_path) == normalize(declared))
    })
}

/// Il transcript della sessione dentro `root`, se e' trasferibile: dentro la
/// cartella, sotto `MAX`, e appartenente a `cwd` (o alla provenienza che il
/// marker d'arrivo di questa macchina gli attribuisce). Separata da `roots()`
/// perche' la prevalidatione dello spostamento (`check_only`) fa esattamente
/// queste verifiche e nessun'altra.
fn source_in(root: &Path, session: &str, cwd: &str) -> Result<PathBuf, String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let path = crate::omp_ops::find_session_file_in(&root, session).ok_or("Session transcript not found")?;
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.starts_with(&root) || path.metadata().map_err(|e| e.to_string())?.len() > MAX {
        return Err("Session transcript is outside its folder or too large to transfer".into());
    }
    let Some((found, declared)) = header_of(&path) else {
        return Err("Invalid session transcript".into());
    };
    if found != session {
        return Err("The session does not belong to the workspace".into());
    }
    if normalize(&declared) != normalize(cwd) && !imported_here(&root, session, cwd, &declared) {
        return Err("The session does not belong to the workspace".into());
    }
    Ok(path)
}
fn checked_source(session: &str, cwd: &str) -> Result<PathBuf, String> {
    source_in(&roots()?, session, cwd)
}

pub(crate) fn moved(session: &str) -> Result<Option<Redirect>, String> {
    let Ok(session) = id(session) else { return Ok(None); };
    read(&marker(&session, "moved")?)
}

pub(crate) fn allow_implicit_resume(cwd: &str) -> bool {
    let Ok(root) = roots() else { return true };
    let Ok(entries) = std::fs::read_dir(root) else { return true };
    let wanted = normalize(cwd);
    !entries.flatten().any(|entry| {
        let name = entry.file_name();
        if !name.to_string_lossy().ends_with(".moved") { return false; }
        read::<Redirect>(&entry.path()).ok().flatten()
            .is_some_and(|moved| normalize(&moved.source_path) == wanted)
    })
}

pub(crate) fn moved_notice(session: &str, cwd: &str) -> Result<Option<String>, String> {
    let Ok(session) = id(session) else { return Ok(None); };
    if let Some(target) = moved(&session)? { return Err(format!("This session is read-only here. Continue on {}", target.machine)); }
    let Some(note) = read::<Arrival>(&marker(&session, "arrival")?)? else { return Ok(None); };

    if normalize(&note.target_path) != normalize(cwd) {
        return Err("Resume this session from its destination workspace".into());
    }
    let origin = if note.origin_path.is_empty() { note.source_path.as_str() } else { note.origin_path.as_str() };
    Ok(Some(format!("The previous messages describe another machine. This workspace now runs on {}. Paths under {:?} in the transcript now refer to the corresponding paths under {:?}. Use the current operating system and root for all tool calls.", std::env::consts::OS, origin, cwd)))
}

pub(crate) fn arrival_path(session: &str) -> Option<String> {
    let session = id(session).ok()?;
    read::<Arrival>(&marker(&session, "arrival").ok()?).ok().flatten().map(|record| record.target_path)
}

#[tauri::command]
pub(crate) async fn session_move_redirect(session: String) -> Result<Option<Redirect>, String> {
    tokio::task::spawn_blocking(move || moved(&session))
        .await
        .map_err(|e| e.to_string())?
}

/// Legge il transcript di una sessione gia' spostata. Il file puo' arrivare a
/// 12 MB: lettura bloccante, fuori dal main thread (S8-01).
#[tauri::command]
pub(crate) async fn session_move_recover(project_path: String, session: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let session = id(&session)?;
        let target = moved(&session)?.ok_or("Session transfer has not started")?;
        if target.source_path != project_path { return Err("Session transfer belongs to a different workspace".into()); }
        std::fs::read_to_string(checked_source(&session, &project_path)?).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn provenance(root: &Path, session: &str, source_path: &str, project_path: &str) -> Vec<String> {
    let mut known = vec![normalize(source_path), normalize(project_path)];
    if let Ok(Some(note)) = read::<Arrival>(&marker_in(root, session, "arrival")) {
        known.push(normalize(&note.source_path));
        known.push(normalize(&note.target_path));
        known.push(normalize(if note.origin_path.is_empty() { &note.source_path } else { &note.origin_path }));
    }
    if let Ok(Some(note)) = read::<Redirect>(&marker_in(root, session, "moved")) {
        known.push(normalize(&note.source_path));
    }
    known.sort();
    known.dedup();
    known
}

/// Scrive il transcript nella cartella di destinazione della sessione, sotto
/// la guardia di apertura del chiamante (S11-S2):
///
/// - verifica l'appartenenza del transcript anche quando la destinazione ne
///   ha gia' uno importato (stessa sessione e provenienza nota);
/// - riusa l'import solo se la versione coincide, altrimenti aggiorna la copia
///   inattiva soltanto se e' un predecessore verificato (prefisso esatto);
/// - due storie divergenti non si sovrascrivono: rifiuto, nulla scritto;
/// - dopo la scrittura registra l'arrivo e toglie i marker di uno spostamento
///   precedente da questa macchina (andata e ritorno). Da li' in poi un errore
///   e' incerto, non un rifiuto.
fn import_into(root: &Path, project_path: &str, source_path: &str, session: &str, bytes: &[u8]) -> Result<ImportReport, String> {
    if bytes.len() as u64 > MAX || !Path::new(project_path).is_dir() {
        return Err(refused("Invalid destination or transcript size"));
    }
    let Some((header_session, origin)) = header_of_bytes(bytes) else {
        return Err(refused("Empty transcript"));
    };
    if header_session != session {
        return Err(refused("Transcript metadata does not match the transfer"));
    }
    let known = provenance(root, session, source_path, project_path);
    if !known.contains(&normalize(&origin)) {
        return Err(refused("Transcript metadata does not match the transfer"));
    }
    let version = version(bytes);
    let mut reused = false;
    let target = match find_transcript(root, session) {
        Some(existing) => {
            let Some((found, declared)) = header_of(&existing) else {
                return Err(refused("The destination already has a different version of this session"));
            };
            if found != session || !known.contains(&normalize(&declared)) {
                return Err(refused("The destination already has this session from another workspace"));
            }
            let there = std::fs::read(&existing).map_err(|error| refused(error.to_string()))?;
            if there == bytes {
                reused = true;
            } else if !bytes.starts_with(&there) {
                return Err(refused("The destination already has a different version of this session"));
            }
            existing
        }
        None => {
            let folder = workspace_folder(root, project_path).ok_or_else(|| refused("Invalid workspace path"))?;
            std::fs::create_dir_all(&folder).map_err(|error| refused(error.to_string()))?;
            folder.join(format!("{}_{session}.jsonl", crate::link::epoch_ms()))
        }
    };
    if !reused {
        crate::fs_atomic::atomic_write(&target, bytes).map_err(|error| refused(error.to_string()))?;
    }
    write(&marker_in(root, session, "arrival"), &Arrival {
        source_path: source_path.to_owned(),
        target_path: project_path.to_owned(),
        origin_path: origin,
        version: version.clone(),
    })
    .map_err(uncertain)?;
    // La sede corrente e' qui: i marker di uno spostamento precedente da
    // questa macchina non valgono piu'. Se non si tolgono la sessione
    // resterebbe di sola lettura e il tentativo va ripetuto.
    for suffix in ["moved", "transfer"] {
        let path = marker_in(root, session, suffix);
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(uncertain(error)),
        }
    }
    Ok(ImportReport { reused, version })
}

/// Scrive i marker della partenza: sola lettura qui e identita' del
/// trasferimento. Gira dentro `freeze_for_move`, prima che omp venga fermato.
fn mark_export(root: &Path, session: &str, target: &Redirect) -> Result<(), String> {
    let path = marker_in(root, session, "moved");
    match read::<Redirect>(&path)? {
        Some(existing) if existing.machine != target.machine || existing.project_path != target.project_path => {
            return Err("Session already moved to a different workspace".into());
        }
        Some(_) => {}
        None => write(&path, target)?,
    }
    let identity = marker_in(root, session, "transfer");
    match read::<Transfer>(&identity)? {
        Some(existing) if existing.machine != target.machine || existing.target_path != target.target_path => {
            return Err("Session already moved to a different workspace".into());
        }
        Some(_) => {}
        None => write(&identity, &Transfer {
            id: uuid::Uuid::new_v4().to_string(),
            machine: target.machine.clone(),
            source_path: target.source_path.clone(),
            target_path: target.target_path.clone(),
            project_path: target.project_path.clone(),
            version: String::new(),
        })?,
    }
    Ok(())
}

/// Legge il transcript congelato e registra la versione esportata: e' quella
/// che la destinazione confronta. Un nuovo tentativo dello stesso
/// trasferimento tiene la stessa identita', e ne cambia solo la versione se
/// la partenza e' proseguita.
fn finish_export(root: &Path, session: &str, target: &Redirect, path: &Path) -> Result<Vec<u8>, String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let digest = version(&bytes);
    let identity = marker_in(root, session, "transfer");
    match read::<Transfer>(&identity)? {
        Some(mut record) if record.machine == target.machine && record.target_path == target.target_path => {
            if record.version != digest {
                record.version = digest;
                write(&identity, &record)?;
            }
        }
        Some(_) => return Err("Session already moved to a different workspace".into()),
        None => return Err("Session transfer identity missing".into()),
    }
    Ok(bytes)
}

/// Congela la sessione sul mittente (fino a 3 s di attesa dell'uscita di omp,
/// poi `kill_tree`) e ne restituisce il transcript. Bloccante: sul main thread
/// congelerebbe la finestra per tutta la durata (S8-01).
///
/// `check_only` e' la prevalidatione dello spostamento: le stesse verifiche
/// (file dentro `~/.omp/agent/sessions`, dimensione sotto `MAX`, sessione del
/// workspace giusto) senza congelare nulla e senza scrivere i marker. Il
/// frontend la chiama prima di spostare le modifiche non committate, cosi' un
/// transcript troppo grande non lascia il lavoro sull'altra macchina
/// (R-MI-62). Un comando nuovo avrebbe richiesto una voce del catalogo
/// condiviso; questa e' la stessa operazione, fermata prima.
///
/// `clear_marker` chiude uno spostamento fallito *certo* dopo l'export:
/// senza, la chat resta «di sola lettura qui» sul mittente e l'utente non
/// puo' riprenderla. Cancella solo i marker che nominano davvero questo
/// arrivo; con un esito incerto non va chiamato (S11-S2).
#[tauri::command]
pub(crate) async fn session_move_export(
    manager: State<'_, crate::rpc::RpcManager>,
    project_path: String,
    session: String,
    rpc_id: u64,
    target: Redirect,
    check_only: Option<bool>,
    clear_marker: Option<bool>,
) -> Result<String, String> {
    let manager = manager.inner().clone();
    tokio::task::spawn_blocking(move || {
        let session = id(&session)?;
        if target.source_path != project_path { return Err("Session transfer belongs to a different workspace".into()); }
        let root = roots()?;
        if clear_marker == Some(true) {
            let path = marker_in(&root, &session, "moved");
            if let Some(existing) = read::<Redirect>(&path)? {
                if existing.machine == target.machine && existing.project_path == target.project_path {
                    std::fs::remove_file(&path).map_err(|e| e.to_string())?;
                    let identity = marker_in(&root, &session, "transfer");
                    if read::<Transfer>(&identity)?.is_some_and(|record| record.machine == target.machine && record.project_path == target.project_path) {
                        let _ = std::fs::remove_file(&identity);
                    }
                }
            }
            return Ok(String::new());
        }
        let path = source_in(&root, &session, &project_path)?;
        if check_only == Some(true) { return Ok(String::new()); }
        manager.freeze_for_move(rpc_id, &session, &project_path, || mark_export(&root, &session, &target))?;
        let bytes = finish_export(&root, &session, &target, &path)?;
        String::from_utf8(bytes).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Scrive il transcript nella cartella della sessione di destinazione (fino a
/// 12 MB) sotto il gate di apertura: lavoro bloccante e main thread libero
/// (S8-01). Il gate impedisce che una sessione venga aperta mentre il file si
/// scrive: due scrittori sulla stessa storia non esistono (S11-S2).
#[tauri::command]
pub(crate) async fn session_move_import(
    manager: State<'_, crate::rpc::RpcManager>,
    project_path: String,
    session: String,
    source_path: String,
    transcript: String,
) -> Result<ImportReport, String> {
    let manager = manager.inner().clone();
    tokio::task::spawn_blocking(move || {
        let session = id(&session)?;
        let root = roots()?;
        manager.with_open_gate(|| import_into(&root, &project_path, &source_path, &session, transcript.as_bytes()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scratch(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("omp-move-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    /// Cartella delle sessioni di `omp` per il test.
    fn sessions(root: &Path) -> PathBuf {
        let path = root.join("sessions");
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn workspace(root: &Path, name: &str) -> String {
        let path = root.join(name);
        fs::create_dir_all(&path).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn transcript(session: &str, cwd: &str, body: &str) -> String {
        format!("{{\"type\":\"session\",\"id\":\"{session}\",\"cwd\":\"{cwd}\"}}\n{body}")
    }

    fn write_transcript(root: &Path, folder: &str, session: &str, cwd: &str, body: &str) -> PathBuf {
        let dir = root.join(folder);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("2026-01-01_{session}.jsonl"));
        fs::write(&path, transcript(session, cwd, body)).unwrap();
        path
    }

    /// La prevalidatione dello spostamento (R-MI-62) e' esattamente `source_in`
    /// senza marker ne' congelamento: un transcript oltre il limite deve
    /// fermarla prima che le modifiche non committate viaggino.
    #[test]
    fn una_sessione_troppo_grande_non_supera_la_prevalidazione() {
        let root = scratch("big");
        let session = uuid::Uuid::new_v4().to_string();
        let cwd = "/home/dev/app";
        let mut body = transcript(&session, cwd, "");
        // Oltre il limite di 12 MB: il caso reale sono le chat con immagini.
        body.push_str(&"x".repeat((MAX as usize) + 1));
        let dir = root.join("workspace");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(format!("2026-01-01_{session}.jsonl")), body).unwrap();

        let error = source_in(&root, &session, cwd).unwrap_err();
        assert!(error.contains("too large"), "un transcript oltre il limite va rifiutato dalla prevalidatione: {error}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn una_sessione_di_un_altro_workspace_non_supera_la_prevalidazione() {
        let root = scratch("altro");
        let session = uuid::Uuid::new_v4().to_string();
        write_transcript(&root, "workspace", &session, "/home/dev/altro", "");

        let error = source_in(&root, &session, "/home/dev/app").unwrap_err();
        assert!(error.contains("does not belong"), "la prevalidatione controlla la proprieta' del workspace: {error}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn una_sessione_del_workspace_giusto_supera_la_prevalidazione() {
        let root = scratch("ok");
        let session = uuid::Uuid::new_v4().to_string();
        let cwd = "/home/dev/app";
        let path = write_transcript(&root, "workspace", &session, cwd, "");

        let found = source_in(&root, &session, cwd).expect("la sessione del workspace passa");
        assert_eq!(found, path.canonicalize().unwrap());
        let _ = fs::remove_dir_all(&root);
    }

    /// S11-S2: il JSONL non viene riscritto, quindi dopo un trasferimento
    /// nomina ancora l'origine. Il marker d'arrivo di questa macchina e' la
    /// prova che il workspace corrente l'ha importato da li'.
    #[test]
    fn dopo_un_arrivo_l_origine_nel_jsonl_e_ancora_valida() {
        let root = scratch("origine");
        let session = uuid::Uuid::new_v4().to_string();
        let origin = "/Users/me/dev/app";
        let cwd = "/home/dev/app";
        write_transcript(&root, "workspace", &session, origin, "");
        assert!(source_in(&root, &session, cwd).is_err(), "senza marker il workspace non risulta suo");

        write(&marker_in(&root, &session, "arrival"), &Arrival {
            source_path: "/home/dev/mac".into(), target_path: cwd.into(), origin_path: origin.into(), version: "v1".into(),
        }).unwrap();
        assert!(source_in(&root, &session, cwd).is_ok(), "il marker d'arrivo autorizza la provenienza registrata");

        // Un marker per un altro workspace non autorizza nulla.
        write(&marker_in(&root, &session, "arrival"), &Arrival {
            source_path: "/home/dev/mac".into(), target_path: "/home/dev/altro".into(), origin_path: origin.into(), version: "v1".into(),
        }).unwrap();
        assert!(source_in(&root, &session, cwd).is_err(), "l'arrivo vale solo nel workspace che l'ha ricevuto");
        let _ = fs::remove_dir_all(&root);
    }

    /// S11-S1/S11-S2: un import riuscito scrive il transcript e registra
    /// arrivo e versione; niente resta «di sola lettura» per uno spostamento
    /// precedente da questa macchina.
    #[test]
    fn l_import_nuovo_scrive_transcript_marker_e_toglie_il_vecchio_spostamento() {
        let root = scratch("import-nuovo");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let source = "/Users/me/dev/app";
        let session = uuid::Uuid::new_v4().to_string();
        // Marker di uno spostamento precedente da questa macchina.
        write(&marker_in(&sessions_root, &session, "moved"), &Redirect {
            machine: "mac".into(), source_path: destination.clone(), target_path: "/Users/me/dev/app".into(),
            project_path: "/Users/me/dev/app".into(), model: None,
        }).unwrap();
        let bytes = transcript(&session, source, "{\"type\":\"message\"}\n");

        let report = import_into(&sessions_root, &destination, source, &session, bytes.as_bytes()).unwrap();

        assert!(!report.reused);
        let found = find_transcript(&sessions_root, &session).expect("il transcript e' nella destinazione");
        assert_eq!(fs::read(&found).unwrap(), bytes.as_bytes(), "il JSONL viaggia com'e'");
        let note = read::<Arrival>(&marker_in(&sessions_root, &session, "arrival")).unwrap().unwrap();
        assert_eq!(normalize(&note.target_path), normalize(&destination));
        assert_eq!(note.origin_path, source, "la provenienza resta separata dal workspace corrente");
        assert_eq!(note.version, report.version);
        assert!(!marker_in(&sessions_root, &session, "moved").exists(), "la sede corrente e' qui: niente sola lettura");
        let _ = fs::remove_dir_all(&root);
    }

    /// Un nuovo tentativo riusa l'import solo se la versione coincide: nessun
    /// secondo file, nessuna riscrittura.
    #[test]
    fn lo_stesso_transferimento_riusa_l_import_e_non_duplica_il_file() {
        let root = scratch("import-riuso");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let source = "/Users/me/dev/app";
        let session = uuid::Uuid::new_v4().to_string();
        let bytes = transcript(&session, source, "{\"type\":\"message\"}\n");

        let first = import_into(&sessions_root, &destination, source, &session, bytes.as_bytes()).unwrap();
        let found = find_transcript(&sessions_root, &session).unwrap();
        let second = import_into(&sessions_root, &destination, source, &session, bytes.as_bytes()).unwrap();

        assert!(!first.reused);
        assert!(second.reused, "stessa versione: si riusa l'import");
        assert_eq!(second.version, first.version);
        assert_eq!(find_transcript(&sessions_root, &session).unwrap(), found, "nessun file in piu'");
        assert_eq!(fs::read(&found).unwrap(), bytes.as_bytes());
        let _ = fs::remove_dir_all(&root);
    }

    /// Se l'origine e' proseguita, la copia inattiva si aggiorna solo quando
    /// e' un predecessore verificato.
    #[test]
    fn una_copia_inattiva_predecessore_si_aggiorna_in_place() {
        let root = scratch("predecessore");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let source = "/Users/me/dev/app";
        let session = uuid::Uuid::new_v4().to_string();
        let first = transcript(&session, source, "{\"type\":\"message\"}\n");
        let second = format!("{first}{{\"type\":\"message\",\"n\":2}}\n");

        import_into(&sessions_root, &destination, source, &session, first.as_bytes()).unwrap();
        let path = find_transcript(&sessions_root, &session).unwrap();
        let report = import_into(&sessions_root, &destination, source, &session, second.as_bytes()).unwrap();

        assert!(!report.reused, "la storia e' proseguita");
        assert_eq!(find_transcript(&sessions_root, &session).unwrap(), path, "stesso file, aggiornato in place");
        assert_eq!(fs::read(&path).unwrap(), second.as_bytes());
        let note = read::<Arrival>(&marker_in(&sessions_root, &session, "arrival")).unwrap().unwrap();
        assert_eq!(note.version, version(second.as_bytes()));
        let _ = fs::remove_dir_all(&root);
    }

    /// Due storie divergenti non si sovrascrivono: rifiuto certo e nulla
    /// cambiato nella destinazione.
    #[test]
    fn due_storie_divergenti_non_si_sovrascrivono() {
        let root = scratch("divergenti");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let source = "/Users/me/dev/app";
        let session = uuid::Uuid::new_v4().to_string();
        let first = transcript(&session, source, "{\"type\":\"message\",\"n\":1}\n");
        let other = transcript(&session, source, "{\"type\":\"message\",\"n\":9}\n");

        import_into(&sessions_root, &destination, source, &session, first.as_bytes()).unwrap();
        let path = find_transcript(&sessions_root, &session).unwrap();
        let error = import_into(&sessions_root, &destination, source, &session, other.as_bytes()).unwrap_err();

        assert!(error.starts_with(REFUSED), "un rifiuto certo e' riconoscibile: {error}");
        assert!(error.contains("different version"), "{error}");
        assert_eq!(fs::read(&path).unwrap(), first.as_bytes(), "la storia della destinazione resta");
        let _ = fs::remove_dir_all(&root);
    }

    /// L'appartenenza si controlla anche su un transcript che la destinazione
    /// ha gia': stesso id e provenienza nota, altrimenti rifiuto.
    #[test]
    fn un_transcript_gia_presente_di_un_altra_provenienza_e_rifiutato() {
        let root = scratch("provenienza");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let session = uuid::Uuid::new_v4().to_string();
        write_transcript(&sessions_root, "legacy", &session, "/somewhere/else", "");
        let incoming = transcript(&session, "/Users/me/dev/app", "");

        let error = import_into(&sessions_root, &destination, "/Users/me/dev/app", &session, incoming.as_bytes()).unwrap_err();
        assert!(error.starts_with(REFUSED), "{error}");
        assert!(error.contains("another workspace"), "{error}");
        let _ = fs::remove_dir_all(&root);
    }

    /// Il transcript dichiarato deve appartenere a una provenienza nota: una
    /// radice arbitraria non entra.
    #[test]
    fn un_transcript_che_dichiara_una_radice_estranea_e_rifiutato() {
        let root = scratch("estranea");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let session = uuid::Uuid::new_v4().to_string();
        let incoming = transcript(&session, "/somewhere/else", "");

        let error = import_into(&sessions_root, &destination, "/Users/me/dev/app", &session, incoming.as_bytes()).unwrap_err();
        assert!(error.starts_with(REFUSED), "{error}");
        assert!(error.contains("does not match"), "{error}");
        assert!(find_transcript(&sessions_root, &session).is_none(), "nulla e' stato scritto");
        let _ = fs::remove_dir_all(&root);
    }

    /// L'identita' del trasferimento e' la stessa nei nuovi tentativi e la
    /// versione esportata resta registrata; un altro arrivo non passa.
    #[test]
    fn l_identita_del_transferimento_resta_la_stessa_fra_i_tentativi() {
        let root = scratch("identita");
        let sessions_root = sessions(&root);
        // Percorso POSIX: finisce nel JSON dell'header, che deve restare valido.
        let source = "/Users/me/dev/source".to_string();
        let session = uuid::Uuid::new_v4().to_string();
        let path = write_transcript(&sessions_root, "workspace", &session, source.as_str(), "{\"type\":\"message\"}\n");
        let target = Redirect {
            machine: "mac".into(), source_path: source.clone(), target_path: "/Users/me/dev/app".into(),
            project_path: "/Users/me/dev/app".into(), model: None,
        };

        mark_export(&sessions_root, &session, &target).unwrap();
        let first = read::<Transfer>(&marker_in(&sessions_root, &session, "transfer")).unwrap().unwrap();
        let bytes = finish_export(&sessions_root, &session, &target, &path).unwrap();
        let recorded = read::<Transfer>(&marker_in(&sessions_root, &session, "transfer")).unwrap().unwrap();
        assert_eq!(recorded.id, first.id);
        assert_eq!(recorded.version, version(&bytes), "la versione esportata e' registrata");

        mark_export(&sessions_root, &session, &target).unwrap();
        let again = read::<Transfer>(&marker_in(&sessions_root, &session, "transfer")).unwrap().unwrap();
        assert_eq!(again.id, first.id, "un nuovo tentativo non cambia identita'");

        let other = Redirect { machine: "pc".into(), ..target };
        assert!(mark_export(&sessions_root, &session, &other).is_err(), "un altro arrivo non riusa il trasferimento");
        let _ = fs::remove_dir_all(&root);
    }

    /// Quel che fa `clear_marker`: toglie il marker solo se nomina l'arrivo
    /// indicato, altrimenti lo spostamento di un altro resta com'e'.
    #[test]
    fn il_marker_di_uno_spostamento_fallito_si_toglie_solo_se_e_il_suo() {
        let root = scratch("marker");
        fs::create_dir_all(&root).unwrap();
        let session = uuid::Uuid::new_v4().to_string();
        let path = root.join(format!(".studio-{session}.moved"));
        let redirect = Redirect {
            machine: "pc".into(), source_path: "/home/dev/app".into(),
            target_path: "/home/dev/app".into(), project_path: "/home/dev/app".into(), model: None,
        };
        write(&path, &redirect).unwrap();

        // Un arrivo diverso non lo cancella.
        let altro = Redirect {
            machine: "mac".into(), source_path: "/home/dev/app".into(),
            target_path: "/home/dev/altro".into(), project_path: "/home/dev/altro".into(), model: None,
        };
        if let Some(existing) = read::<Redirect>(&path).unwrap() {
            if existing.machine == altro.machine && existing.project_path == altro.project_path {
                fs::remove_file(&path).unwrap();
            }
        }
        assert!(path.is_file(), "il marker di un altro arrivo resta");

        // Il suo si.
        let existing = read::<Redirect>(&path).unwrap().unwrap();
        if existing.machine == redirect.machine && existing.project_path == redirect.project_path {
            fs::remove_file(&path).unwrap();
        }
        assert!(!path.exists(), "il proprio marker sparisce: la chat torna scrivibile");
        let _ = fs::remove_dir_all(&root);
    }
}
