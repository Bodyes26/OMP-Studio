//! Spostamento della sessione senza riscrivere il JSONL (R-MI-14, S11-S2).
//!
//! Il transcript viaggia cosi' com'e'. Lo stato dello spostamento vive in
//! marker separati nella cartella delle sessioni: `.moved` (la partenza e'
//! di sola lettura qui e prosegue su `machine`), `.arrival` (questo workspace
//! ha ricevuto la sessione da `sourcePath`; `originPath` e' la radice nominata
//! dal JSONL, che non si riscrive) e `.transfer` (l'identita' del
//! trasferimento, la stessa per ogni nuovo tentativo finche' il target non
//! cambia). L'identita' viaggia con l'import e la destinazione la usa per
//! riconoscere un nuovo tentativo dello stesso trasferimento (T11-S3).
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
    /// Trasferimento che ha portato questa copia (S3): un nuovo tentativo
    /// dello stesso si riconosce da qui. Vuota nei marker scritti prima.
    #[serde(default)]
    transfer_id: String,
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

/// Dati della partenza che la destinazione verifica (S3): la radice nominata
/// dall'intestazione (il JSONL non si riscrive) e l'identita' del
/// trasferimento, la stessa nei nuovi tentativi.
///
/// Viaggiano in un comando a parte e **locale** perche' `session_move_export`
/// e' instradato: la sua risposta non puo' cambiare forma senza rompere lo
/// spostamento verso una macchina con Studio precedente durante un
/// aggiornamento scaglionato.
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MoveManifest {
    pub origin_path: String,
    pub transfer_id: String,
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

/// Intestazione del transcript: la sessione e la radice che dichiara. omp la
/// fa precedere da una riga `title`; ogni altro tipo prima di `session` non e'
/// un transcript. Non passa da `session_index` perche' li' la radice di un
/// arrivo viene gia' sostituita con la destinazione, mentre qui serve la
/// provenienza.
fn header_from(mut reader: impl std::io::BufRead) -> Option<(String, String)> {
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let value: serde_json::Value = serde_json::from_str(line.trim_end()).ok()?;
        match value.get("type")?.as_str()? {
            "title" => {}
            "session" => {
                return Some((value.get("id")?.as_str()?.to_string(), value.get("cwd")?.as_str()?.to_string()));
            }
            _ => return None,
        }
    }
}
fn header_of(path: &Path) -> Option<(String, String)> {
    header_from(std::io::BufReader::new(std::fs::File::open(path).ok()?))
}

/// La storia senza la riga `title`: omp la riscrive sul posto a ogni cambio di
/// titolo, quindi due copie della stessa chat possono differire solo li'.
fn history(bytes: &[u8]) -> &[u8] {
    let Some(end) = bytes.iter().position(|byte| *byte == b'\n') else { return bytes };
    let titled = serde_json::from_slice::<serde_json::Value>(&bytes[..end])
        .is_ok_and(|value| value.get("type").and_then(|kind| kind.as_str()) == Some("title"));
    if titled { &bytes[end + 1..] } else { bytes }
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

/// I transcript nelle cartelle dei progetti sotto `root`, se `root` si legge.
fn transcripts(root: &Path) -> Option<impl Iterator<Item = PathBuf>> {
    let folders = std::fs::read_dir(root).ok()?.flatten().map(|folder| folder.path());
    Some(
        folders
            .filter(|folder| folder.is_dir())
            .filter_map(|folder| std::fs::read_dir(folder).ok())
            .flat_map(|entries| entries.flatten().map(|entry| entry.path()))
            .filter(|path| path.is_file() && is_jsonl(path)),
    )
}

/// Il transcript di questa sessione fra le cartelle dei progetti sotto `root`.
fn find_transcript(root: &Path, session: &str) -> Option<PathBuf> {
    transcripts(root)?.find(|path| is_session_file(path, session))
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
    transcripts(root)?
        .find(|path| header_of(path).is_some_and(|(_, cwd)| normalize(&cwd) == wanted))
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .or_else(|| candidates.into_iter().next())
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
    let path = crate::omp_ops::find_session_file_in(&root, session).ok_or_else(|| {
        crate::tr!("Il file di questa chat non si trova", "The file of this chat was not found").to_string()
    })?;
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.starts_with(&root) || path.metadata().map_err(|e| e.to_string())?.len() > MAX {
        return Err("Session transcript is outside its folder or too large to transfer".into());
    }
    let Some((found, declared)) = header_of(&path) else {
        return Err(crate::tr!(
            "Il file di questa chat non si legge: manca l'intestazione della sessione",
            "The file of this chat cannot be read: the session header is missing"
        )
        .into());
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
    moved_in(&roots()?, &session)
}

/// La lettura vera del marker, separata da `roots()` per i test.
///
/// PF-S3 chiedeva un memo negativo; qui non c'e'. Il marker lo scrive anche
/// un'altra istanza di Studio che condivide la cartella agent: un insieme
/// locale non vede quella scrittura, e una lettura che osserva l'assenza prima
/// di un trasferimento puo' inserire il negativo dopo che il marker e' stato
/// pubblicato. Il costo della lettura e' una `open` su un file piccolo, non un
/// processo: la correttezza vale di piu' (il percorso `sessionReuse` resta per
/// tornare al comportamento vecchio).
fn moved_in(root: &Path, session: &str) -> Result<Option<Redirect>, String> {
    read(&marker_in(root, session, "moved"))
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

/// Nota d'arrivo per l'agente (S11-S2, S2). Il JSONL non si riscrive: dopo
/// un trasferimento nomina ancora il workspace d'origine dell'*intestazione*,
/// mentre i turni fatti nell'ultimo tratto usano i percorsi della macchina di
/// provenienza. In un ritorno i due coincidono con la cartella corrente, in
/// una catena no: ogni radice diversa da `cwd` va mappata, nell'ordine
/// provenienza → origine, cosi' nessun percorso resta senza traduzione.
fn arrival_notice(note: &Arrival, cwd: &str) -> String {
    let mut roots: Vec<&str> = Vec::new();
    for path in [note.source_path.as_str(), note.origin_path.as_str()] {
        if path.trim().is_empty() || normalize(path) == normalize(cwd) {
            continue;
        }
        if !roots.iter().any(|known| normalize(known) == normalize(path)) {
            roots.push(path);
        }
    }
    let mapping = match roots.as_slice() {
        [] => String::new(),
        [only] => format!(" Paths under {only:?} in the transcript now refer to the corresponding paths under {cwd:?}."),
        [first, second, ..] => format!(
            " Paths under {first:?} or {second:?} in the transcript now refer to the corresponding paths under {cwd:?}."
        ),
    };
    format!("The previous messages describe another machine. This workspace now runs on {}.{mapping} Use the current operating system and root for all tool calls.", std::env::consts::OS)
}

pub(crate) fn moved_notice(session: &str, cwd: &str) -> Result<Option<String>, String> {
    let Ok(session) = id(session) else { return Ok(None); };
    if let Some(target) = moved(&session)? { return Err(format!("This session is read-only here. Continue on {}", target.machine)); }
    let Some(note) = read::<Arrival>(&marker(&session, "arrival")?)? else { return Ok(None); };

    if normalize(&note.target_path) != normalize(cwd) {
        return Err("Resume this session from its destination workspace".into());
    }
    Ok(Some(arrival_notice(&note, cwd)))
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
///   ha gia' uno importato (stessa sessione e provenienza nota); l'origine che
///   la partenza dichiara vale solo se e' quella dell'intestazione (S3);
/// - riusa l'import solo se la versione coincide, altrimenti aggiorna la copia
///   inattiva soltanto se e' un predecessore verificato (prefisso esatto, a
///   parte la riga del titolo: vedi `history`);
/// - se la destinazione e' *avanti* (ha gia' questa storia con altri turni) o
///   se la copia e' proseguita per conto suo nello stesso trasferimento, non
///   risponde un rifiuto certo: la destinazione e' gia' uno scrittore e la
///   partenza deve restare congelata (S1). Due storie divergenti di
///   trasferimenti diversi restano un rifiuto certo: nessuna ha scritto qui;
/// - dopo la scrittura registra l'arrivo e toglie i marker di uno spostamento
///   precedente da questa macchina (andata e ritorno). Da li' in poi un errore
///   e' incerto, non un rifiuto.
///
/// `origin` e `transfer` sono i campi della partenza 1.11: un peer piu'
/// vecchio non li manda e il comportamento resta quello di prima.
fn import_into(
    root: &Path,
    project_path: &str,
    source_path: &str,
    session: &str,
    bytes: &[u8],
    origin: Option<&str>,
    transfer: Option<&str>,
) -> Result<ImportReport, String> {
    if bytes.len() as u64 > MAX || !Path::new(project_path).is_dir() {
        return Err(refused("Invalid destination or transcript size"));
    }
    let Some((header_session, declared)) = header_from(bytes) else {
        return Err(refused("Empty transcript"));
    };
    if header_session != session {
        return Err(refused("Transcript metadata does not match the transfer"));
    }
    // L'origine dichiarata dalla partenza non e' un percorso di questa
    // macchina: si accetta solo se coincide con l'intestazione del transcript
    // (mai riscritta), altrimenti entrerebbe una provenienza arbitraria (S3).
    let declared_origin = origin.filter(|value| !value.trim().is_empty());
    if declared_origin.is_some_and(|claimed| normalize(claimed) != normalize(&declared)) {
        return Err(refused("Transcript metadata does not match the transfer"));
    }
    let mut known = provenance(root, session, source_path, project_path);
    if declared_origin.is_some() {
        // La catena a tre copie (W→M→L): l'intestazione nomina W, che la
        // destinazione non conosce. La partenza l'ha verificato sul proprio
        // arrivo, e qui coincide con l'intestazione (F3).
        known.push(normalize(&declared));
        known.sort();
        known.dedup();
    }
    if !known.contains(&normalize(&declared)) {
        return Err(refused("Transcript metadata does not match the transfer"));
    }
    let digest = version(bytes);
    let arrival = read::<Arrival>(&marker_in(root, session, "arrival")).ok().flatten()
        .filter(|note| normalize(&note.target_path) == normalize(project_path));
    // Nuovo tentativo dello stesso trasferimento: la destinazione lo
    // riconosce dall'identita' che la partenza conserva fra i tentativi (S3).
    let retry = transfer.filter(|value| !value.trim().is_empty()).is_some_and(|id| {
        arrival.as_ref().is_some_and(|note| !note.transfer_id.is_empty() && note.transfer_id == id)
    });
    let mut reused = false;
    let target = match find_transcript(root, session) {
        Some(existing) => {
            let Some((found, there_declared)) = header_of(&existing) else {
                return Err(refused("The destination already has a different version of this session"));
            };
            if found != session || !known.contains(&normalize(&there_declared)) {
                return Err(refused("The destination already has this session from another workspace"));
            }
            let there = std::fs::read(&existing).map_err(|error| refused(error.to_string()))?;
            let (ours, theirs) = (history(bytes), history(&there));
            // In un nuovo tentativo con la stessa storia la destinazione puo'
            // gia' essere aperta e rinominata: il suo titolo non si tocca.
            if there == bytes {
                reused = true;
            } else if !ours.starts_with(theirs) || (retry && ours == theirs) {
                if theirs.starts_with(ours) {
                    // La destinazione e' avanti: questa chiamata non ha
                    // scritto nulla, ma non e' un rifiuto certo perche' la
                    // destinazione e' gia' lo scrittore del trasferimento. La
                    // partenza resta congelata (S1/F1). Se la copia e' andata
                    // oltre, i suoi marker restano: non si risveglia qui.
                    if !marker_in(root, session, "moved").exists() {
                        write(&marker_in(root, session, "arrival"), &Arrival {
                            source_path: source_path.to_owned(),
                            target_path: project_path.to_owned(),
                            origin_path: declared.clone(),
                            version: version(&there),
                            transfer_id: transfer.unwrap_or_default().to_owned(),
                        })
                        .map_err(uncertain)?;
                    }
                    return Ok(ImportReport { reused: true, version: version(&there) });
                }
                if retry {
                    // Il trasferimento e' lo stesso ma la copia e' proseguita
                    // per conto proprio: esito incerto, mai un rifiuto che
                    // riaprirebbe la partenza su due scrittori (S1).
                    return Err(uncertain("The destination already has this session and has written more of it"));
                }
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
        origin_path: declared,
        version: digest.clone(),
        transfer_id: transfer.unwrap_or_default().to_owned(),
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
    Ok(ImportReport { reused, version: digest })
}

/// Scrive i marker della partenza: sola lettura qui e identita' del
/// trasferimento. Gira dentro `freeze_for_move`, prima che omp venga fermato.
fn mark_export(root: &Path, session: &str, target: &Redirect) -> Result<(), String> {
    let path = marker_in(root, session, "moved");
    match read::<Redirect>(&path)? {
        Some(existing) if existing.machine != target.machine || existing.target_path != target.target_path => {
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
    rpc_id: Option<u64>,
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
                if existing.machine == target.machine && existing.target_path == target.target_path {
                    std::fs::remove_file(&path).map_err(|e| e.to_string())?;
                    let identity = marker_in(&root, &session, "transfer");
                    if read::<Transfer>(&identity)?.is_some_and(|record| record.machine == target.machine && record.target_path == target.target_path) {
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

/// Origine verificata e identita' del trasferimento di una partenza da questa
/// macchina (S3). Non congela nulla e non scrive marker: legge l'intestazione
/// del transcript (gia' verificata da `source_in`) e il marker `.transfer`.
/// Locale per scelta: la risposta dell'export resta identica per i peer con
/// una versione precedente.
fn manifest_of(root: &Path, project_path: &str, session: &str) -> Result<MoveManifest, String> {
    let path = source_in(root, session, project_path)?;
    Ok(MoveManifest {
        origin_path: header_of(&path).map(|(_, cwd)| cwd).unwrap_or_default(),
        transfer_id: read::<Transfer>(&marker_in(root, session, "transfer"))?
            .map(|record| record.id)
            .unwrap_or_default(),
    })
}

#[tauri::command]
pub(crate) async fn session_move_manifest(project_path: String, session: String) -> Result<MoveManifest, String> {
    tokio::task::spawn_blocking(move || {
        let session = id(&session)?;
        manifest_of(&roots()?, &project_path, &session)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Scrive il transcript nella cartella della sessione di destinazione (fino a
/// 12 MB) sotto il gate di apertura: lavoro bloccante e main thread libero
/// (S8-01). Il gate impedisce che una sessione venga aperta mentre il file si
/// scrive: due scrittori sulla stessa storia non esistono (S11-S2).
///
/// `origin` e `transfer_id` arrivano dalla partenza 1.11 (S3). `origin` non e'
/// usato come percorso: si confronta con l'intestazione del transcript, quindi
/// non e' una chiave `*Path` e non passa dal controllo dei percorsi remoti
/// (che `sourcePath` esenta gia' per lo stesso motivo). Un peer piu' vecchio
/// non li manda e il comportamento resta quello di prima.
#[tauri::command]
pub(crate) async fn session_move_import(
    manager: State<'_, crate::rpc::RpcManager>,
    project_path: String,
    session: String,
    source_path: String,
    transcript: String,
    origin: Option<String>,
    transfer_id: Option<String>,
) -> Result<ImportReport, String> {
    let manager = manager.inner().clone();
    tokio::task::spawn_blocking(move || {
        let session = id(&session)?;
        let root = roots()?;
        manager.with_open_gate(|| {
            import_into(
                &root,
                &project_path,
                &source_path,
                &session,
                transcript.as_bytes(),
                origin.as_deref(),
                transfer_id.as_deref(),
            )
        })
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
    fn uno_spostamento_scritto_da_un_altra_istanza_si_vede_subito() {
        // PF-S3 senza memo negativo: il marker lo pubblica un altro Studio che
        // condivide la cartella agent. La lettura non deve ricordare l'assenza
        // osservata prima e continuare a permettere la ripresa qui.
        let root = scratch("memo");
        let root_sessions = sessions(&root);
        let session = "0f2c9f8e-3f5c-4f0a-9c1e-3a5e6b7c8d90";
        assert!(moved_in(&root_sessions, session).unwrap().is_none(), "prima lettura: nessun marker");

        // Scrittura fuori da questo processo (niente `write` interno).
        let path = marker_in(&root_sessions, session, "moved");
        let record = serde_json::to_vec(&Redirect {
            machine: "PC".into(),
            source_path: "/qui".into(),
            target_path: "/altro".into(),
            project_path: "/altro".into(),
            model: None,
        })
        .unwrap();
        std::fs::write(&path, record).unwrap();

        let found = moved_in(&root_sessions, session).unwrap();
        assert!(found.is_some(), "il marker scritto altrove deve essere visto");
        assert_eq!(found.unwrap().machine, "PC");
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
            source_path: "/home/dev/mac".into(), target_path: cwd.into(), origin_path: origin.into(), version: "v1".into(), transfer_id: String::new(),
        }).unwrap();
        assert!(source_in(&root, &session, cwd).is_ok(), "il marker d'arrivo autorizza la provenienza registrata");

        // Un marker per un altro workspace non autorizza nulla.
        write(&marker_in(&root, &session, "arrival"), &Arrival {
            source_path: "/home/dev/mac".into(), target_path: "/home/dev/altro".into(), origin_path: origin.into(), version: "v1".into(), transfer_id: String::new(),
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

        let report = import_into(&sessions_root, &destination, source, &session, bytes.as_bytes(), None, None).unwrap();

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

        let first = import_into(&sessions_root, &destination, source, &session, bytes.as_bytes(), None, None).unwrap();
        let found = find_transcript(&sessions_root, &session).unwrap();
        let second = import_into(&sessions_root, &destination, source, &session, bytes.as_bytes(), None, None).unwrap();

        assert!(!first.reused);
        assert!(second.reused, "stessa versione: si riusa l'import");
        assert_eq!(second.version, first.version);
        assert_eq!(find_transcript(&sessions_root, &session).unwrap(), found, "nessun file in piu'");
        assert_eq!(fs::read(&found).unwrap(), bytes.as_bytes());
        let _ = fs::remove_dir_all(&root);
    }

    /// omp scrive una riga `title` prima dell'intestazione e la cambia sul
    /// posto: la chat parte lo stesso, e un titolo diverso non e' una storia
    /// divergente ne' al ritorno ne' in un nuovo tentativo.
    #[test]
    fn la_riga_del_titolo_non_ferma_lo_spostamento_ne_il_ritorno() {
        let root = scratch("titolo");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let source = "/Users/me/dev/app";
        let session = uuid::Uuid::new_v4().to_string();
        let titled = |title: &str, body: &str| {
            format!("{{\"type\":\"title\",\"v\":1,\"title\":\"{title}\"}}\n{}", transcript(&session, source, body))
        };
        let first = titled("", "{\"n\":1}\n");
        let dir = sessions_root.join("partenza");
        fs::create_dir_all(&dir).unwrap();
        let departure = dir.join(format!("2026-01-01_{session}.jsonl"));
        fs::write(&departure, &first).unwrap();
        source_in(&sessions_root, &session, source).expect("la chat col titolo e' trasferibile");
        fs::remove_file(&departure).unwrap();

        import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, Some("t-1")).unwrap();
        let path = find_transcript(&sessions_root, &session).unwrap();

        // Nuovo tentativo dopo una rinomina a destinazione: resta la sua copia.
        let renamed = titled("Rinominata", "{\"n\":1}\n");
        fs::write(&path, &renamed).unwrap();
        assert!(import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, Some("t-1")).unwrap().reused);
        assert_eq!(fs::read(&path).unwrap(), renamed.as_bytes());

        // Ritorno: la storia e' proseguita altrove con un altro titolo.
        let back = titled("Altro titolo", "{\"n\":1}\n{\"n\":2}\n");
        import_into(&sessions_root, &destination, source, &session, back.as_bytes(), None, Some("t-2")).unwrap();
        assert_eq!(fs::read(&path).unwrap(), back.as_bytes());

        // Una storia davvero diversa resta rifiutata anche a parita' di titolo.
        let other = titled("Altro titolo", "{\"n\":9}\n");
        let error = import_into(&sessions_root, &destination, source, &session, other.as_bytes(), None, Some("t-3")).unwrap_err();
        assert!(error.starts_with(REFUSED), "{error}");

        // Un file senza intestazione non passa.
        fs::write(&path, "{\"type\":\"title\"}\n{\"type\":\"message\"}\n").unwrap();
        assert!(source_in(&sessions_root, &session, source).is_err());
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

        import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, None).unwrap();
        let path = find_transcript(&sessions_root, &session).unwrap();
        let report = import_into(&sessions_root, &destination, source, &session, second.as_bytes(), None, None).unwrap();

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

        import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, None).unwrap();
        let path = find_transcript(&sessions_root, &session).unwrap();
        let error = import_into(&sessions_root, &destination, source, &session, other.as_bytes(), None, None).unwrap_err();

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

        let error = import_into(&sessions_root, &destination, "/Users/me/dev/app", &session, incoming.as_bytes(), None, None).unwrap_err();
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

        let error = import_into(&sessions_root, &destination, "/Users/me/dev/app", &session, incoming.as_bytes(), None, None).unwrap_err();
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

    /// Una chat gia' arrivata a destinazione col trasferimento `t-1`: cartella di
    /// prova, radice delle sessioni, destinazione, id, transcript e suo percorso.
    fn arrived(tag: &str, source: &str) -> (PathBuf, PathBuf, String, String, String, PathBuf) {
        let root = scratch(tag);
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "dest");
        let session = uuid::Uuid::new_v4().to_string();
        let first = transcript(&session, source, "{\"type\":\"message\",\"n\":1}\n");
        import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, Some("t-1")).unwrap();
        let path = find_transcript(&sessions_root, &session).unwrap();
        (root, sessions_root, destination, session, first, path)
    }

    /// S1/F1: la destinazione ha gia' questa storia **piu' lunga** (l'utente
    /// l'ha ripresa li' e ha aggiunto turni). Il nuovo tentativo dalla
    /// partenza congelata non deve rispondere un rifiuto certo, altrimenti il
    /// frontend riapre la partenza e ci sono due scrittori.
    #[test]
    fn la_destinazione_gia_avanti_non_risponde_un_rifiuto_certo() {
        let source = "/Users/me/dev/app";
        let (root, sessions_root, destination, session, first, path) = arrived("avanti", source);
        // La destinazione riprende la chat e scrive: la sua copia e' avanti.
        let ahead = format!("{first}{{\"type\":\"message\",\"n\":2}}\n");
        fs::write(&path, ahead.as_bytes()).unwrap();

        let report = import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, Some("t-1"))
            .expect("una destinazione avanti non e' un rifiuto certo");
        assert!(report.reused, "nulla e' stato scritto: e' un riuso");
        assert_eq!(report.version, version(ahead.as_bytes()), "la versione registrata e' quella avanti");
        assert_eq!(fs::read(&path).unwrap(), ahead.as_bytes(), "la copia avanti non si riscrive");
        let note = read::<Arrival>(&marker_in(&sessions_root, &session, "arrival")).unwrap().unwrap();
        assert_eq!(note.version, version(ahead.as_bytes()));
        assert_eq!(note.transfer_id, "t-1");

        // Se la copia e' andata oltre, i suoi marker di sola lettura restano:
        // non si risveglia il workspace sbagliato.
        write(&marker_in(&sessions_root, &session, "moved"), &Redirect {
            machine: "linux".into(), source_path: destination.clone(), target_path: "/home/dev/app".into(),
            project_path: "/home/dev/app".into(), model: None,
        }).unwrap();
        import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, Some("t-1"))
            .expect("resta un riuso");
        assert!(marker_in(&sessions_root, &session, "moved").exists(), "i marker della seconda partenza restano");
        let _ = fs::remove_dir_all(&root);
    }

    /// S1/S3: la copia e' proseguita per conto proprio nello **stesso**
    /// trasferimento: esito incerto (mai un rifiuto che riaprirebbe la
    /// partenza), perche' la destinazione e' gia' uno scrittore.
    #[test]
    fn un_nuovo_tentativo_sulla_copia_proseguita_e_un_esito_incerto() {
        let source = "/Users/me/dev/app";
        let (root, sessions_root, destination, session, first, path) = arrived("proseguita", source);
        let diverged = transcript(&session, source, "{\"type\":\"message\",\"n\":9}\n");
        fs::write(&path, diverged.as_bytes()).unwrap();

        let error = import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, Some("t-1"))
            .unwrap_err();
        assert!(!error.starts_with(REFUSED), "con lo stesso trasferimento la partenza resta congelata: {error}");
        assert_eq!(fs::read(&path).unwrap(), diverged.as_bytes(), "nulla e' stato scritto");
        let _ = fs::remove_dir_all(&root);
    }

    /// S3: l'identita' distingue il nuovo tentativo. Un trasferimento diverso
    /// sulla stessa copia divergente resta un rifiuto certo, come per un peer
    /// che non manda l'identita'.
    #[test]
    fn un_trasferimento_diverso_sulla_copia_divergente_e_un_rifiuto_certo() {
        let source = "/Users/me/dev/app";
        let (root, sessions_root, destination, session, first, path) = arrived("identita-diversa", source);
        let diverged = transcript(&session, source, "{\"type\":\"message\",\"n\":9}\n");
        fs::write(&path, diverged.as_bytes()).unwrap();

        let error = import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, Some("t-2"))
            .unwrap_err();
        assert!(error.starts_with(REFUSED), "un altro trasferimento non riapre la partenza: {error}");
        assert!(error.contains("different version"), "{error}");

        let error = import_into(&sessions_root, &destination, source, &session, first.as_bytes(), None, None)
            .unwrap_err();
        assert!(error.starts_with(REFUSED), "un peer senza identita' resta sul comportamento di prima: {error}");
        assert_eq!(fs::read(&path).unwrap(), diverged.as_bytes(), "nulla e' stato scritto");
        let _ = fs::remove_dir_all(&root);
    }

    /// S3/F3: la catena a tre copie (W→M→L). L'intestazione nomina W, che la
    /// destinazione non conosce: la partenza manda l'origine del proprio
    /// arrivo verificato e L la accetta solo se coincide con l'intestazione.
    #[test]
    fn la_catena_a_tre_copie_accetta_solo_l_origine_dell_intestazione() {
        let root = scratch("catena");
        let sessions_root = sessions(&root);
        let destination = workspace(&root, "terza");
        let origin = "/Users/me/dev/windows";
        let mac = "/Users/me/dev/mac";
        let session = uuid::Uuid::new_v4().to_string();
        let bytes = transcript(&session, origin, "{\"type\":\"message\"}\n");

        // Un'origine diversa dall'intestazione non entra: la provenienza non
        // si sceglie a piacere.
        let error = import_into(&sessions_root, &destination, mac, &session, bytes.as_bytes(), Some("/somewhere/else"), Some("t-1"))
            .unwrap_err();
        assert!(error.starts_with(REFUSED), "{error}");
        assert!(error.contains("does not match"), "{error}");
        assert!(find_transcript(&sessions_root, &session).is_none(), "nulla e' stato scritto");

        // Senza il campo (peer 1.10/prima 1.11) resta il rifiuto di prima.
        let error = import_into(&sessions_root, &destination, mac, &session, bytes.as_bytes(), None, None)
            .unwrap_err();
        assert!(error.starts_with(REFUSED), "un peer vecchio non guadagna la catena: {error}");
        assert!(error.contains("does not match"), "{error}");

        // Con l'origine verificata la terza copia accetta.
        let report = import_into(&sessions_root, &destination, mac, &session, bytes.as_bytes(), Some(origin), Some("t-1"))
            .expect("la catena a tre copie e' supportata");
        assert!(!report.reused);
        let note = read::<Arrival>(&marker_in(&sessions_root, &session, "arrival")).unwrap().unwrap();
        assert_eq!(note.source_path, mac);
        assert_eq!(note.origin_path, origin, "l'origine del JSONL resta separata dalla provenienza");
        assert_eq!(note.transfer_id, "t-1");
        let _ = fs::remove_dir_all(&root);
    }

    /// S2/F2: nel ritorno la nota deve citare la provenienza (i percorsi
    /// dell'ultimo tratto) e non mappare l'origine su se stessa; in una
    /// catena cita entrambe le radici diverse dalla cartella corrente.
    #[test]
    fn la_nota_del_ritorno_mappa_provenienza_e_origine() {
        let cwd = "/home/dev/app";
        let back = Arrival {
            source_path: "/Users/me/dev/mac".into(), target_path: cwd.into(),
            origin_path: cwd.into(), version: String::new(), transfer_id: String::new(),
        };
        let note = arrival_notice(&back, cwd);
        assert!(note.contains("\"/Users/me/dev/mac\""), "i percorsi Mac dell'ultimo tratto si mappano: {note}");
        assert!(
            !note.contains(&format!("Paths under {:?}", cwd)),
            "l'origine uguale alla cartella corrente non si cita: {note}"
        );

        let chain = Arrival {
            source_path: "/Users/me/dev/mac".into(), target_path: cwd.into(),
            origin_path: "/Users/me/dev/windows".into(), version: String::new(), transfer_id: String::new(),
        };
        let note = arrival_notice(&chain, cwd);
        assert!(
            note.contains(&format!(
                "Paths under \"/Users/me/dev/mac\" or \"/Users/me/dev/windows\" in the transcript now refer to the corresponding paths under {cwd:?}."
            )),
            "provenienza e origine si citano entrambe: {note}"
        );
    }

    /// S3: il manifest della partenza riporta l'origine dell'intestazione e
    /// l'identita' del trasferimento, e non espone una sessione di un altro
    /// workspace.
    #[test]
    fn il_manifest_di_partenza_riporta_origine_e_identita() {
        let root = scratch("manifest");
        let sessions_root = sessions(&root);
        let source = "/Users/me/dev/source";
        let session = uuid::Uuid::new_v4().to_string();
        write_transcript(&sessions_root, "workspace", &session, source, "{\"type\":\"message\"}\n");
        let target = Redirect {
            machine: "mac".into(), source_path: source.into(), target_path: "/Users/me/dev/app".into(),
            project_path: "/Users/me/dev/app".into(), model: None,
        };
        mark_export(&sessions_root, &session, &target).unwrap();
        let identity = read::<Transfer>(&marker_in(&sessions_root, &session, "transfer")).unwrap().unwrap();

        let manifest = manifest_of(&sessions_root, source, &session).unwrap();
        assert_eq!(manifest.origin_path, source, "l'origine e' quella dell'intestazione");
        assert_eq!(manifest.transfer_id, identity.id, "l'identita' e' quella del trasferimento in corso");
        assert!(!manifest.transfer_id.is_empty());

        assert!(manifest_of(&sessions_root, "/home/dev/altro", &session).is_err(), "un altro workspace non vede la sessione");
        let _ = fs::remove_dir_all(&root);
    }
}
