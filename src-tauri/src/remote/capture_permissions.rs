//! R-REM-39: abilitazione preventiva e revocabile della cattura della
//! finestra di Studio, per singolo telefono abbinato.
//!
//! Vive solo sul desktop (`remote-capture.json` accanto a `remote.json`):
//! il relay non conserva né il permesso né le immagini. Un telefono non
//! presente nell'elenco non può ottenere la cattura.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

static PERMISSIONS_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct CapturePermissionsFile {
    #[serde(default)]
    allowed: Vec<String>,
}

/// Gli id dei dispositivi sono UUID generati dal relay; niente percorsi o
/// caratteri che possano finire altrove.
pub fn is_valid_device_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn load_unlocked(path: &Path) -> Vec<String> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(parsed) = serde_json::from_str::<CapturePermissionsFile>(&raw) else {
        return Vec::new();
    };
    parsed
        .allowed
        .into_iter()
        .filter(|id| is_valid_device_id(id))
        .collect()
}

fn save_unlocked(path: &Path, allowed: &[String]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| {
            crate::tr!(
                format!("Creazione cartella permessi cattura fallita: {e}"),
                format!("Creating capture permission folder failed: {e}")
            )
        })?;
    }
    let file = CapturePermissionsFile {
        allowed: allowed.to_vec(),
    };
    let json = serde_json::to_vec_pretty(&file).map_err(|e| {
        crate::tr!(
            format!("Serializzazione permessi cattura fallita: {e}"),
            format!("Serializing capture permissions failed: {e}")
        )
    })?;
    crate::fs_atomic::atomic_write(path, json.as_ref()).map_err(|e| {
        crate::tr!(
            format!("Scrittura permessi cattura fallita: {e}"),
            format!("Writing capture permissions failed: {e}")
        )
    })
}

/// Il dispositivo è abilitato alla cattura della singola finestra?
pub fn is_allowed(path: &Path, device_id: &str) -> bool {
    if !is_valid_device_id(device_id) {
        return false;
    }
    let _guard = PERMISSIONS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load_unlocked(path).iter().any(|id| id == device_id)
}

/// Abilita o revoca il permesso e restituisce l'elenco aggiornato.
pub fn set_allowed(path: &Path, device_id: &str, allowed: bool) -> Result<Vec<String>, String> {
    if !is_valid_device_id(device_id) {
        return Err(
            crate::tr!("Identificativo dispositivo non valido", "Invalid device id").to_string(),
        );
    }
    let _guard = PERMISSIONS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut ids = load_unlocked(path);
    let present = ids.iter().any(|id| id == device_id);
    if allowed && !present {
        ids.push(device_id.to_string());
        ids.sort();
    } else if !allowed && present {
        ids.retain(|id| id != device_id);
    }
    save_unlocked(path, &ids)?;
    Ok(ids)
}

/// Revoca tutti i permessi (abbinamento rimosso).
pub fn clear(path: &Path) -> Result<(), String> {
    let _guard = PERMISSIONS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    save_unlocked(path, &[])
}

/// Percorso del file dei permessi accanto alla configurazione del controllo remoto.
pub fn permissions_path(config_path: &Path) -> PathBuf {
    config_path.with_file_name("remote-capture.json")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "omp-capture-perm-{name}-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).unwrap();
        dir.join("remote-capture.json")
    }

    #[test]
    fn permesso_per_un_solo_telefono_e_revoca() {
        let path = temp_file("one");
        assert!(!is_allowed(&path, "phone-a"));
        let ids = set_allowed(&path, "phone-a", true).unwrap();
        assert_eq!(ids, vec!["phone-a"]);
        assert!(is_allowed(&path, "phone-a"));
        assert!(!is_allowed(&path, "phone-b"));
        let ids = set_allowed(&path, "phone-a", false).unwrap();
        assert!(ids.is_empty());
        assert!(!is_allowed(&path, "phone-a"));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn rifiuta_id_non_validi_e_file_corrotto_non_apre() {
        let path = temp_file("invalid");
        assert!(set_allowed(&path, "../altro", true).is_err());
        fs::write(&path, "{ rotto").unwrap();
        assert!(!is_allowed(&path, "phone-a"));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn due_telefoni_un_solo_abilitato() {
        let path = temp_file("two");
        set_allowed(&path, "phone-a", true).unwrap();
        set_allowed(&path, "phone-b", true).unwrap();
        set_allowed(&path, "phone-b", false).unwrap();
        assert!(is_allowed(&path, "phone-a"));
        assert!(!is_allowed(&path, "phone-b"));
        clear(&path).unwrap();
        assert!(!is_allowed(&path, "phone-a"));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
