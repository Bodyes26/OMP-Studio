//! Famiglie a larghezza fissa installate su questa macchina, per il selettore dei caratteri
//! di editor e terminale.

/// Legge i font di sistema a ogni chiamata: l'utente puo' installarne mentre Studio e' aperto.
#[tauri::command]
pub async fn list_monospace_fonts() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        // Nessun carattere letto non e' un elenco vuoto: la lettura e' fallita.
        if db.is_empty() {
            return Err("nessun carattere di sistema leggibile".to_string());
        }
        Ok(monospace_families(db.faces().map(|face| {
            let family = face.families.first().map_or("", |(name, _)| name.as_str());
            (family, face.monospaced)
        })))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Una voce per famiglia, in ordine alfabetico senza distinzione di maiuscole. I nomi che
/// iniziano con un punto sono i font nascosti di macOS, non utilizzabili dal CSS.
fn monospace_families<'a>(faces: impl Iterator<Item = (&'a str, bool)>) -> Vec<String> {
    let mut names: Vec<&str> = faces
        .filter(|&(name, monospaced)| monospaced && !name.is_empty() && !name.starts_with('.'))
        .map(|(name, _)| name)
        .collect();
    names.sort_by_cached_key(|name| (name.to_lowercase(), name.to_string()));
    names.dedup();
    names.into_iter().map(str::to_owned).collect()
}

#[cfg(test)]
mod tests {
    use super::monospace_families;

    #[test]
    fn keeps_only_visible_monospace_families() {
        let faces = [
            ("Menlo", true),
            ("Arial", false),
            (".SF NS Mono", true),
            ("", true),
        ];
        assert_eq!(monospace_families(faces.into_iter()), vec!["Menlo"]);
    }

    #[test]
    fn lists_each_family_once_sorted_ignoring_case() {
        // Ogni peso e' una faccia a se'; il corsivo puo' non dichiararsi fisso.
        let faces = [
            ("monaco", true),
            ("Hack", true),
            ("Menlo", true),
            ("Hack", true),
            ("Hack", false),
            ("Andale Mono", true),
        ];
        assert_eq!(
            monospace_families(faces.into_iter()),
            vec!["Andale Mono", "Hack", "Menlo", "monaco"]
        );
    }
}
