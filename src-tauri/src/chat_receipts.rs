//! Ricevute d'ammissione della chat e bozze in attesa (S70, R-MI-95).
//!
//! Due depositi separati, entrambi nella cartella locale di Studio:
//!
//! - sull'host che esegue omp, una ricevuta per ogni risposta `prompt` di omp
//!   (id, destinazione, ora, esito), senza testo né immagini, tenuta 24 ore;
//! - sulla macchina che invia, la bozza con testo e allegati del messaggio in
//!   attesa di conferma, recuperabile dopo il riavvio e cancellata a conferma,
//!   scarto o scadenza (24 ore).
//!
//! Le ricevute dei task vivono in `.omp/tasks.json` e restano un deposito a
//! sé: qui si leggono e scrivono solo i file della chat.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

/// Anche una macchina spenta per un po' non deve cambiare l'esito di un invio:
/// la bozza e la ricevuta si conservano entrambe per 24 ore.
pub const RETENTION_MS: u64 = 24 * 60 * 60 * 1000;
const RECEIPTS_FILE: &str = "chat-admission-receipts.json";
const DRAFTS_DIR: &str = "drafts";

static ROOT: OnceLock<PathBuf> = OnceLock::new();
static RECEIPTS_LOCK: Mutex<()> = Mutex::new(());
static DRAFTS_LOCK: Mutex<()> = Mutex::new(());

fn lock(mutex: &Mutex<()>) -> std::sync::MutexGuard<'_, ()> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// Radice dei depositi della chat sulla macchina corrente.
pub fn init(app_local_data_dir: PathBuf) {
    let _ = ROOT.set(app_local_data_dir.join("chat-receipts"));
}

fn root() -> Option<PathBuf> {
    ROOT.get().cloned()
}

/// Destinazione di un invio sul Mac che esegue omp: niente testo, solo dove
/// il lavoro e' stato preso in carico.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptDestination {
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub lane_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub cwd: String,
}

/// Cio' che l'host sa della sessione quando arriva la risposta di omp.
#[derive(Clone, Debug, Default)]
pub(crate) struct PromptReceiptTarget {
    pub project_id: Option<String>,
    pub lane_id: Option<String>,
    pub cwd: String,
}

impl PromptReceiptTarget {
    fn destination(&self, session_id: Option<&str>) -> ReceiptDestination {
        ReceiptDestination {
            project_id: self.project_id.clone(),
            lane_id: self.lane_id.clone(),
            session_id: session_id.map(str::to_owned),
            cwd: self.cwd.clone(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdmissionReceipt {
    pub delivery_id: String,
    pub destination: ReceiptDestination,
    pub at: u64,
    /// `admitted` per una presa in carico di omp, `rejected` per un rifiuto esplicito.
    pub outcome: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct ReceiptsFile {
    #[serde(default)]
    entries: HashMap<String, AdmissionReceipt>,
}

fn receipts_path(root: &Path) -> PathBuf {
    root.join(RECEIPTS_FILE)
}

fn drafts_dir(root: &Path) -> PathBuf {
    root.join(DRAFTS_DIR)
}

fn valid_delivery_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id != "."
        && id != ".."
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn prune_receipts(entries: &mut HashMap<String, AdmissionReceipt>, now: u64) -> bool {
    let cutoff = now.saturating_sub(RETENTION_MS);
    let before = entries.len();
    entries.retain(|_, receipt| receipt.at >= cutoff);
    entries.len() != before
}

fn read_receipts(root: &Path) -> ReceiptsFile {
    let path = receipts_path(root);
    let Ok(raw) = fs::read_to_string(&path) else {
        return ReceiptsFile::default();
    };
    serde_json::from_str::<ReceiptsFile>(&raw).unwrap_or_default()
}

fn write_receipts(root: &Path, file: &ReceiptsFile) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let body = serde_json::to_vec(file).map_err(|error| error.to_string())?;
    crate::fs_atomic::atomic_write(&receipts_path(root), &body)
}

fn record_receipt_in(root: &Path, receipt: AdmissionReceipt, now: u64) -> Result<(), String> {
    let _guard = lock(&RECEIPTS_LOCK);
    let mut file = read_receipts(root);
    prune_receipts(&mut file.entries, now);
    // La prima ammissione e' quella che conta: una risposta ripetuta per lo
    // stesso invio non deve cambiare l'esito gia' registrato.
    file.entries.entry(receipt.delivery_id.clone()).or_insert(receipt);
    write_receipts(root, &file)
}

fn lookup_receipt_in(root: &Path, delivery_id: &str, now: u64) -> Result<Option<AdmissionReceipt>, String> {
    let _guard = lock(&RECEIPTS_LOCK);
    let mut file = read_receipts(root);
    let pruned = prune_receipts(&mut file.entries, now);
    if pruned {
        write_receipts(root, &file)?;
    }
    Ok(file
        .entries
        .get(delivery_id)
        .filter(|receipt| receipt.at >= now.saturating_sub(RETENTION_MS))
        .cloned())
}

/// Registra la conferma di ammissione ricevuta da omp per un invio `prompt`.
/// Senza radice inizializzata (test che non aprono l'app) non fa nulla.
pub(crate) fn record_prompt_response(
    target: &PromptReceiptTarget,
    session_id: Option<&str>,
    delivery_id: &str,
    success: bool,
) {
    let Some(root) = root() else { return };
    if !valid_delivery_id(delivery_id) {
        return;
    }
    let receipt = AdmissionReceipt {
        delivery_id: delivery_id.to_owned(),
        destination: target.destination(session_id),
        at: now_ms(),
        outcome: if success { "admitted" } else { "rejected" }.to_owned(),
    };
    if let Err(error) = record_receipt_in(&root, receipt, now_ms()) {
        crate::studio_log::warn("chat-receipts", format!("scrittura ricevuta fallita: {error}"));
    }
}

#[tauri::command]
pub fn chat_receipt_lookup(delivery_id: String) -> Result<Option<AdmissionReceipt>, String> {
    let Some(root) = root() else { return Ok(None) };
    lookup_receipt_in(&root, &delivery_id, now_ms())
}

/// Bozza di un invio in attesa di conferma, solo sulla macchina di invio.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatDraft {
    pub delivery_id: String,
    pub machine_id: String,
    pub project_id: String,
    pub session_key: String,
    #[serde(default)]
    pub lane_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub images: Vec<DraftImage>,
    pub created_at: u64,
    pub updated_at: u64,
    /// `sending` durante l'invio, `uncertain` quando l'esito e' da verificare,
    /// `rejected` quando l'host ha rifiutato esplicitamente.
    pub status: String,
    #[serde(default)]
    pub recovered_at: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftImage {
    pub data: String,
    pub mime_type: String,
}

fn draft_path(root: &Path, delivery_id: &str) -> PathBuf {
    drafts_dir(root).join(format!("{delivery_id}.json"))
}

fn prune_drafts_dir(root: &Path, now: u64) -> Vec<ChatDraft> {
    let dir = drafts_dir(root);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let cutoff = now.saturating_sub(RETENTION_MS);
    let mut kept = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&path) else {
            let _ = fs::remove_file(&path);
            continue;
        };
        match serde_json::from_str::<ChatDraft>(&raw) {
            Ok(draft) if valid_delivery_id(&draft.delivery_id) && draft.created_at >= cutoff => {
                kept.push(draft);
            }
            _ => {
                // Scaduta, corrotta o con un id che non corrisponde a un file
                // sicuro: si toglie invece di lasciarla crescere per sempre.
                let _ = fs::remove_file(&path);
            }
        }
    }
    kept.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    kept
}

fn save_draft_in(root: &Path, draft: ChatDraft, now: u64) -> Result<(), String> {
    if !valid_delivery_id(&draft.delivery_id) {
        return Err("Identificativo della bozza non valido".to_string());
    }
    if draft.machine_id.trim().is_empty() || draft.session_key.trim().is_empty() {
        return Err("Destinazione della bozza incompleta".to_string());
    }
    let _guard = lock(&DRAFTS_LOCK);
    let dir = drafts_dir(root);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    prune_drafts_dir(root, now);
    let body = serde_json::to_vec(&draft).map_err(|error| error.to_string())?;
    crate::fs_atomic::atomic_write(&draft_path(root, &draft.delivery_id), &body)
}

fn list_drafts_in(root: &Path, now: u64) -> Vec<ChatDraft> {
    let _guard = lock(&DRAFTS_LOCK);
    prune_drafts_dir(root, now)
}

fn delete_draft_in(root: &Path, delivery_id: &str) -> Result<(), String> {
    if !valid_delivery_id(delivery_id) {
        return Err("Identificativo della bozza non valido".to_string());
    }
    let _guard = lock(&DRAFTS_LOCK);
    match fs::remove_file(draft_path(root, delivery_id)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn chat_draft_save(draft: ChatDraft) -> Result<(), String> {
    let Some(root) = root() else {
        return Err("Deposito delle bozze non inizializzato".to_string());
    };
    save_draft_in(&root, draft, now_ms())
}

#[tauri::command]
pub fn chat_draft_list() -> Result<Vec<ChatDraft>, String> {
    let Some(root) = root() else { return Ok(Vec::new()) };
    Ok(list_drafts_in(&root, now_ms()))
}

#[tauri::command]
pub fn chat_draft_delete(delivery_id: String) -> Result<(), String> {
    let Some(root) = root() else { return Ok(()) };
    delete_draft_in(&root, &delivery_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_root(label: &str) -> PathBuf {
        let n = COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "omp-studio-chat-receipts-{}-{}-{}",
            label,
            std::process::id(),
            n
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn draft(id: &str, message: &str, created_at: u64) -> ChatDraft {
        ChatDraft {
            delivery_id: id.to_owned(),
            machine_id: "mac".to_owned(),
            project_id: "p1".to_owned(),
            session_key: "p1::main".to_owned(),
            lane_id: Some("main".to_owned()),
            session_id: Some("S1".to_owned()),
            cwd: Some("/work/proj".to_owned()),
            message: message.to_owned(),
            images: vec![DraftImage {
                data: "aGVsbG8=".to_owned(),
                mime_type: "image/png".to_owned(),
            }],
            created_at,
            updated_at: created_at,
            status: "sending".to_owned(),
            recovered_at: None,
        }
    }

    #[test]
    fn la_ricevuta_di_ammissione_conserva_solo_metadati_e_scade_dopo_24_ore() {
        let root = temp_root("receipt");
        let destination = PromptReceiptTarget {
            project_id: Some("p1".into()),
            lane_id: Some("main".into()),
            cwd: "/work/proj".into(),
        };
        let receipt = AdmissionReceipt {
            delivery_id: "d-1".into(),
            destination: destination.destination(Some("S1")),
            at: 1_000_000,
            outcome: "admitted".into(),
        };
        record_receipt_in(&root, receipt.clone(), 1_000_000).unwrap();

        let raw = fs::read_to_string(receipts_path(&root)).unwrap();
        assert!(raw.contains("admitted"));
        assert!(!raw.contains("message"));
        assert!(!raw.contains("images"));
        assert!(!raw.contains("prompt"));

        let found = lookup_receipt_in(&root, "d-1", 1_000_000 + RETENTION_MS - 1).unwrap();
        assert_eq!(found, Some(receipt.clone()));
        let still = lookup_receipt_in(&root, "d-1", 1_000_000 + RETENTION_MS).unwrap();
        assert_eq!(still, Some(receipt), "al confine dei 24h la ricevuta c'e' ancora");
        let gone = lookup_receipt_in(&root, "d-1", 1_000_000 + RETENTION_MS + 1).unwrap();
        assert_eq!(gone, None, "oltre 24h la ricevuta scade e viene potato");
        let raw_after = fs::read_to_string(receipts_path(&root)).unwrap();
        assert!(!raw_after.contains("d-1"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rifiuto_esplicito_e_una_prima_ammissione_non_si_sovrascrive() {
        let root = temp_root("outcome");
        let destination = PromptReceiptTarget {
            project_id: Some("p1".into()),
            lane_id: None,
            cwd: "/work/proj".into(),
        };
        let admitted = AdmissionReceipt {
            delivery_id: "d-1".into(),
            destination: destination.destination(None),
            at: 10,
            outcome: "admitted".into(),
        };
        record_receipt_in(&root, admitted.clone(), 10).unwrap();
        record_receipt_in(
            &root,
            AdmissionReceipt {
                delivery_id: "d-1".into(),
                destination: destination.destination(None),
                at: 20,
                outcome: "rejected".into(),
            },
            20,
        )
        .unwrap();
        record_receipt_in(
            &root,
            AdmissionReceipt {
                delivery_id: "d-2".into(),
                destination: destination.destination(None),
                at: 20,
                outcome: "rejected".into(),
            },
            20,
        )
        .unwrap();
        assert_eq!(
            lookup_receipt_in(&root, "d-1", 30).unwrap(),
            Some(admitted),
            "una risposta ripetuta non cambia l'esito gia' registrato"
        );
        assert_eq!(
            lookup_receipt_in(&root, "d-2", 30).unwrap().unwrap().outcome,
            "rejected"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn la_bozza_sopravvive_al_riavvio_e_si_cancella_a_conferma_scarto_o_scadenza() {
        let root = temp_root("draft");
        let created = 5_000_000;
        save_draft_in(&root, draft("d-1", "testo con allegato", created), created).unwrap();

        // Simula il riavvio: nessuno stato in memoria, si rilegge il disco.
        let loaded = list_drafts_in(&root, created + 1_000);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].message, "testo con allegato");
        assert_eq!(loaded[0].images.len(), 1);
        assert_eq!(loaded[0].status, "sending");

        delete_draft_in(&root, "d-1").unwrap();
        assert!(list_drafts_in(&root, created + 1_000).is_empty());

        save_draft_in(&root, draft("d-2", "scade", created), created).unwrap();
        assert_eq!(list_drafts_in(&root, created + RETENTION_MS - 1).len(), 1);
        assert!(list_drafts_in(&root, created + RETENTION_MS + 1).is_empty());
        assert!(!draft_path(&root, "d-2").exists(), "la bozza scaduta si toglie dal disco");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn due_testi_uguali_hanno_identificativi_e_file_distinti() {
        let root = temp_root("identical");
        let created = 10_000_000;
        save_draft_in(&root, draft("d-a", "stesso testo", created), created).unwrap();
        save_draft_in(&root, draft("d-b", "stesso testo", created), created).unwrap();
        let loaded = list_drafts_in(&root, created + 1);
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded.iter().filter(|item| item.message == "stesso testo").count(), 2);
        delete_draft_in(&root, "d-a").unwrap();
        let loaded = list_drafts_in(&root, created + 1);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].delivery_id, "d-b");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn la_risposta_prompt_di_omp_diventa_ricevuta_sull_host() {
        let root = temp_root("response");
        init(root.clone());
        let target = PromptReceiptTarget {
            project_id: Some("p1".into()),
            lane_id: Some("main".into()),
            cwd: "/work/proj".into(),
        };
        record_prompt_response(&target, Some("S1"), "delivery-risposta", true);
        let receipt = lookup_receipt_in(&root.join("chat-receipts"), "delivery-risposta", now_ms())
            .unwrap()
            .expect("la ricevuta deve essere stata scritta");
        assert_eq!(receipt.outcome, "admitted");
        assert_eq!(receipt.destination.project_id.as_deref(), Some("p1"));
        assert_eq!(receipt.destination.lane_id.as_deref(), Some("main"));
        assert_eq!(receipt.destination.session_id.as_deref(), Some("S1"));
        assert_eq!(receipt.destination.cwd, "/work/proj");
        let raw = fs::read_to_string(receipts_path(&root.join("chat-receipts"))).unwrap();
        assert!(!raw.contains("testo"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn identificativo_non_sicuro_non_esce_dalla_cartella_delle_bozze() {
        let root = temp_root("path");
        assert!(save_draft_in(&root, draft("../fuori", "x", 1), 1).is_err());
        assert!(delete_draft_in(&root, "../fuori").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn ricevute_chat_e_bozze_con_lo_stesso_id_restano_separate() {
        // Verifica separata: una consegna task con lo stesso deliveryId vive
        // nel file dei task, non qui; il deposito chat non la tocca e viceversa.
        let root = temp_root("separate");
        let destination = PromptReceiptTarget {
            project_id: Some("p1".into()),
            lane_id: Some("main".into()),
            cwd: "/work/proj".into(),
        };
        record_receipt_in(
            &root,
            AdmissionReceipt {
                delivery_id: "stesso-id".into(),
                destination: destination.destination(None),
                at: 100,
                outcome: "admitted".into(),
            },
            100,
        )
        .unwrap();
        save_draft_in(&root, draft("stesso-id", "bozza", 100), 100).unwrap();
        assert!(lookup_receipt_in(&root, "stesso-id", 101).unwrap().is_some());
        assert_eq!(list_drafts_in(&root, 101).len(), 1);
        delete_draft_in(&root, "stesso-id").unwrap();
        assert!(
            lookup_receipt_in(&root, "stesso-id", 101).unwrap().is_some(),
            "scartare la bozza non cancella la ricevuta dell'host"
        );
        let _ = fs::remove_dir_all(&root);
    }
}
