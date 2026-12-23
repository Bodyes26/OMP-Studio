//! Salvataggi espliciti nella cartella Download locale. Il WebView di macOS
//! annulla i download HTML senza un gestore registrato.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;

use tauri::{
    command,
    ipc::{InvokeBody, Request},
    AppHandle, Manager,
};

/// Scrive senza mai sostituire un file esistente e restituisce il nome usato.
pub fn save_new(directory: &Path, stem: &str, extension: &str, bytes: &[u8]) -> io::Result<String> {
    let mut copy = 1u32;
    loop {
        let name = if copy == 1 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem} ({copy}).{extension}")
        };
        let path = directory.join(&name);
        // Anche due salvataggi simultanei devono lasciare intatto il file esistente.
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                copy += 1;
                continue;
            }
            Err(error) => return Err(error),
        };
        if let Err(error) = file.write_all(bytes) {
            drop(file);
            let _ = fs::remove_file(path);
            return Err(error);
        }
        return Ok(name);
    }
}

/// Nome senza percorso, solo SVG o PNG: il client non sceglie mai la cartella.
fn diagram_name(name: &str) -> Option<(&str, &str)> {
    let (stem, extension) = name.rsplit_once('.')?;
    let plain = !stem.is_empty()
        && stem.len() <= 100
        && stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    (plain && matches!(extension, "svg" | "png")).then_some((stem, extension))
}

/// Esporta un diagramma della Lavagna (byte nel corpo, nome nell'intestazione).
#[command]
pub async fn save_diagram(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let (stem, extension) = request
        .headers()
        .get("x-studio-file-name")
        .and_then(|value| value.to_str().ok())
        .and_then(diagram_name)
        .map(|(stem, extension)| (stem.to_owned(), extension.to_owned()))
        .ok_or("invalid_name")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("invalid_body".into());
    };
    let directory = app.path().download_dir().map_err(|error| error.to_string())?;
    let bytes = bytes.to_vec();
    tokio::task::spawn_blocking(move || save_new(&directory, &stem, &extension, &bytes))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagram_name_never_leaves_the_download_folder() {
        assert_eq!(diagram_name("Flusso-1.svg"), Some(("Flusso-1", "svg")));
        for name in ["../x.svg", "a/b.png", ".svg", "x.exe", "x", "a.b.png"] {
            assert_eq!(diagram_name(name), None, "{name}");
        }
    }
}
