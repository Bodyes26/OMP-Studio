//! Guida al server di collegamento (Impostazioni > Dispositivi): controlla che
//! il server appena preparato risponda e salva i file Docker generati.

use std::{path::Path, time::Duration};

use serde::{Deserialize, Serialize};

use crate::remote::protocol::{HealthResponse, PROTOCOL_VERSION};

/// Nomi ammessi: il comando scrive solo i file della guida, mai percorsi scelti
/// dalla WebView.
const SERVER_FILES: [&str; 4] = ["compose.yaml", ".env", "iroh-relay.toml", "Caddyfile"];
const CHECK_TIMEOUT: Duration = Duration::from_secs(8);

/// Passi nell'ordine in cui si controllano: il primo che fallisce ferma gli altri.
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ServerCheck {
    /// Quanti passi sono riusciti (0...4): DNS, HTTPS, Studio Remote, ponte.
    pub passed: u8,
    pub detail: Option<String>,
}

fn valid_domain(domain: &str) -> bool {
    let labels: Vec<&str> = domain.split('.').collect();
    domain.len() <= 240
        && labels.len() >= 2
        && labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
}

fn compatible(health: &HealthResponse) -> bool {
    health.ok && (health.protocol.min..=health.protocol.max).contains(&PROTOCOL_VERSION)
}

fn failed(passed: u8, detail: impl ToString) -> ServerCheck {
    ServerCheck { passed, detail: Some(detail.to_string()) }
}

#[tauri::command]
pub(crate) async fn devices_check_server(domain: String) -> Result<ServerCheck, String> {
    let domain = domain.trim().to_ascii_lowercase();
    if !valid_domain(&domain) {
        return Err(crate::tr!("Dominio non valido", "Invalid domain").into());
    }
    let studio = format!("studio.{domain}");
    let bridge = format!("relay.{domain}");
    for host in [&studio, &bridge] {
        let found = tokio::time::timeout(CHECK_TIMEOUT, tokio::net::lookup_host((host.as_str(), 443))).await;
        let resolved = match found {
            Ok(Ok(mut addresses)) => addresses.next().is_some(),
            _ => false,
        };
        if !resolved {
            return Ok(failed(0, host));
        }
    }
    let client = reqwest::Client::new();
    let response = match client.get(format!("https://{studio}/healthz")).timeout(CHECK_TIMEOUT).send().await {
        Ok(response) => response,
        Err(error) => return Ok(failed(1, error)),
    };
    let status = response.status();
    match response.json::<HealthResponse>().await {
        Ok(health) if compatible(&health) => {}
        Ok(health) => return Ok(failed(2, health.version)),
        Err(_) => return Ok(failed(2, status)),
    }
    let reachable = super::relay::relay_reachable(&client, &format!("https://{bridge}/")).await;
    if reachable != Some(true) {
        return Ok(failed(3, bridge));
    }
    Ok(ServerCheck { passed: 4, detail: None })
}

#[derive(Deserialize)]
pub(crate) struct ServerFile {
    name: String,
    content: String,
}

/// Scrive i file in `folder` senza sovrascrivere: un `.env` gia' presente
/// contiene le chiavi di un server che forse e' in funzione.
fn write_server_files(folder: &Path, files: &[ServerFile]) -> Result<(), String> {
    if !folder.is_dir() {
        return Err(crate::tr!("La cartella non esiste", "The folder does not exist").into());
    }
    for file in files {
        if !SERVER_FILES.contains(&file.name.as_str()) {
            return Err(crate::tr!("File non previsto", "Unexpected file").into());
        }
        if folder.join(&file.name).exists() {
            return Err(crate::tr!(
                format!("{} c'è già in questa cartella: scegline un'altra", file.name),
                format!("{} is already in this folder: choose another one", file.name)
            ));
        }
    }
    for file in files {
        let path = folder.join(&file.name);
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        if file.name == ".env" || file.name == "iroh-relay.toml" {
            use std::os::unix::fs::OpenOptionsExt;
            // Contengono le chiavi del server.
            options.mode(0o600);
        }
        std::io::Write::write_all(
            &mut options.open(&path).map_err(|error| error.to_string())?,
            file.content.as_bytes(),
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn devices_save_server_files(folder: String, files: Vec<ServerFile>) -> Result<(), String> {
    write_server_files(Path::new(&folder), &files)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str, content: &str) -> ServerFile {
        ServerFile { name: name.into(), content: content.into() }
    }

    #[test]
    fn domains_are_validated() {
        assert!(valid_domain("example.com"));
        assert!(valid_domain("casa.mio-server.it"));
        for bad in ["", "localhost", "a..it", "-a.it", "a.it/x", "a.it:443", "https://a.it"] {
            assert!(!valid_domain(bad), "{bad}");
        }
    }

    #[test]
    fn files_are_written_once_and_only_with_known_names() {
        let folder = std::env::temp_dir().join(format!("studio-server-files-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&folder).unwrap();
        write_server_files(&folder, &[file(".env", "a=1")]).unwrap();
        assert_eq!(std::fs::read_to_string(folder.join(".env")).unwrap(), "a=1");
        // Un file esistente ferma tutto prima di scrivere gli altri.
        assert!(write_server_files(&folder, &[file("compose.yaml", "x"), file(".env", "b=2")]).is_err());
        assert!(!folder.join("compose.yaml").exists());
        assert!(write_server_files(&folder, &[file("../fuori", "x")]).is_err());
        std::fs::remove_dir_all(folder).unwrap();
    }
}
