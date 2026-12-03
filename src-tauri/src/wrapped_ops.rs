//! Dati annuali per Studio Wrapped (Impostazioni > Statistiche).
//!
//! Legge `~/.omp/stats.db` in sola lettura, come `stats_ops.rs`, ma su un solo
//! anno solare UTC e senza la serie oraria: richieste, token, giorni attivi,
//! serie di giorni consecutivi, andamento mensile e i tre modelli più usati.
//! Le righe di `messages` sono le stesse che alimentano la dashboard di omp:
//! ogni riga è una richiesta, comprese quelle degli assistenti.
//!
//! Una transazione di lettura tiene fermo lo snapshot per tutte le query; il
//! limite superiore è il minore fra il Capodanno successivo e l'istante della
//! lettura, così i record futuri non entrano mai nell'anno corrente.

use crate::omp_ops::open_readonly_db;
use chrono::{Datelike, TimeZone, Utc};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{
    command,
    ipc::{InvokeBody, Request},
    AppHandle, Manager,
};

const DAY_MS: i64 = 86_400_000;

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WrappedModel {
    pub model: String,
    pub provider: String,
    pub requests: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WrappedSummary {
    /// Anno effettivamente letto (richiesto e valido, oppure l'anno corrente).
    pub year: i32,
    /// Anno della prima richiesta conservata; uguale a `current_year` se vuoto.
    pub first_year: i32,
    pub current_year: i32,
    pub requests: i64,
    pub tokens: i64,
    pub active_days: i64,
    pub longest_streak: i64,
    /// Richieste per mese UTC, da gennaio a dicembre.
    pub months: [i64; 12],
    /// Al massimo tre modelli, per richieste decrescenti e poi nome lessicale.
    pub models: Vec<WrappedModel>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn utc_year(ms: i64) -> i32 {
    Utc.timestamp_millis_opt(ms)
        .single()
        .map_or(1970, |t| t.year())
}

/// Inizio dell'anno solare UTC in millisecondi Unix.
fn year_start_ms(year: i32) -> i64 {
    Utc.with_ymd_and_hms(year, 1, 1, 0, 0, 0)
        .single()
        .map_or(0, |t| t.timestamp_millis())
}

/// Anno della prima richiesta valida, cioe' con timestamp positivo e non
/// successivo all'istante di lettura. `MIN` usa l'indice su `timestamp` quando
/// c'e', senza scorrere tutte le righe.
fn first_year(conn: &Connection, as_of_ms: i64) -> rusqlite::Result<i32> {
    let first_ms: Option<i64> = conn.query_row(
        "SELECT MIN(timestamp) FROM messages WHERE timestamp > 0 AND timestamp <= ?1",
        params![as_of_ms],
        |row| row.get(0),
    )?;
    Ok(first_ms.map(utc_year).unwrap_or_else(|| utc_year(as_of_ms)))
}

/// Riepilogo annuale su una connessione gia' aperta. Separato dal comando per
/// poter fissare `as_of_ms` nei test; l'errore resta di SQLite/schema.
fn wrapped_summary(
    conn: &Connection,
    requested_year: Option<i64>,
    as_of_ms: i64,
) -> rusqlite::Result<WrappedSummary> {
    let current_year = utc_year(as_of_ms);
    let first_year = first_year(conn, as_of_ms)?;
    let year = requested_year
        .unwrap_or(i64::from(current_year))
        .clamp(i64::from(first_year), i64::from(current_year)) as i32;

    let start = year_start_ms(year);
    // Capodanno successivo e istante di lettura: il primo che arriva chiude
    // l'intervallo, sempre in modo esclusivo. Oltre il 9999 chrono non ha un
    // Capodanno successivo: il limite resta l'istante di lettura.
    let next_start = if year < 9999 {
        year_start_ms(year + 1)
    } else {
        i64::MAX
    };
    let end = next_start.min(as_of_ms.saturating_add(1));

    let mut requests = 0;
    let mut tokens = 0;
    let mut months = [0; 12];
    let mut active_days = 0;
    let mut longest_streak = 0;
    let mut run = 0;
    let mut previous_day = None;
    {
        let mut stmt = conn.prepare(
            "WITH daily AS (
                SELECT timestamp / ?3 AS day, COUNT(*) AS requests, COALESCE(SUM(total_tokens), 0) AS tokens
                FROM messages WHERE timestamp > 0 AND timestamp >= ?1 AND timestamp < ?2
                GROUP BY day
             )
             SELECT day, CAST(strftime('%m', day * 86400, 'unixepoch') AS INTEGER) - 1, requests, tokens
             FROM daily ORDER BY day",
        )?;
        let mut rows = stmt.query(params![start, end, DAY_MS])?;
        while let Some(row) = rows.next()? {
            let day: i64 = row.get(0)?;
            let month: u8 = row.get(1)?;
            let day_requests: i64 = row.get(2)?;
            requests += day_requests;
            tokens += row.get::<_, i64>(3)?;
            months[usize::from(month)] += day_requests;
            active_days += 1;
            run = if previous_day == Some(day - 1) {
                run + 1
            } else {
                1
            };
            longest_streak = longest_streak.max(run);
            previous_day = Some(day);
        }
    }

    let mut models = Vec::with_capacity(3);
    let mut stmt = conn.prepare(
        "SELECT model, COALESCE(provider, '') AS provider, COUNT(*)
         FROM messages
         WHERE timestamp > 0 AND timestamp >= ?1 AND timestamp < ?2
           AND model IS NOT NULL AND TRIM(model) <> ''
         GROUP BY model, COALESCE(provider, '')
         ORDER BY COUNT(*) DESC, model ASC, provider ASC
         LIMIT 3",
    )?;
    let mut rows = stmt.query(params![start, end])?;
    while let Some(row) = rows.next()? {
        models.push(WrappedModel {
            model: row.get(0)?,
            provider: row.get(1)?,
            requests: row.get(2)?,
        });
    }

    Ok(WrappedSummary {
        year,
        first_year,
        current_year,
        requests,
        tokens,
        active_days,
        longest_streak,
        months,
        models,
    })
}

/// Riepilogo dell'anno richiesto (o dell'anno UTC corrente), letto in sola
/// lettura. Un anno fuori dall'intervallo disponibile viene riportato al piu'
/// vicino fra `first_year` e `current_year`. Errori con prefisso stabile per
/// l'interfaccia: `missing:` (nessun `stats.db`), `schema:` (formato di omp
/// diverso da quello atteso o database illeggibile).
#[command]
pub async fn stats_wrapped(year: Option<i64>) -> Result<WrappedSummary, String> {
    tokio::task::spawn_blocking(move || {
        let mut conn = open_readonly_db("stats.db").map_err(|e| format!("missing:{e}"))?;
        let tx = conn.transaction().map_err(|e| format!("schema:{e}"))?;
        let summary = wrapped_summary(&tx, year, now_ms()).map_err(|e| format!("schema:{e}"))?;
        tx.commit().map_err(|e| format!("schema:{e}"))?;
        Ok::<WrappedSummary, String>(summary)
    })
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Task stats_wrapped: {e}"),
            format!("stats_wrapped task: {e}")
        )
    })?
}

fn save_postcard_to(directory: &Path, year: u16, png: &[u8]) -> io::Result<String> {
    let stem = format!("studio-wrapped-{year}");
    let mut copy = 1u32;
    loop {
        let name = if copy == 1 {
            format!("{stem}.png")
        } else {
            format!("{stem} ({copy}).png")
        };
        let path = directory.join(&name);
        // Anche due salvataggi simultanei devono lasciare intatta la cartolina esistente.
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                copy += 1;
                continue;
            }
            Err(error) => return Err(error),
        };
        if let Err(error) = file.write_all(png) {
            drop(file);
            let _ = fs::remove_file(path);
            return Err(error);
        }
        return Ok(name);
    }
}

/// Il WebView di macOS annulla i download HTML senza un gestore registrato.
/// Salva solo il PNG esplicito, nella cartella Download locale; nessun percorso dal client.
#[command]
pub async fn wrapped_save_postcard(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let year = request
        .headers()
        .get("x-studio-wrapped-year")
        .and_then(|value| value.to_str().ok())
        .and_then(|year| year.parse::<u16>().ok())
        .filter(|year| (1970..=9999).contains(year))
        .ok_or("invalid_year")?;
    let InvokeBody::Raw(png) = request.body() else {
        return Err("invalid_png".into());
    };
    if png.len() > 8 * 1024 * 1024 || !png.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("invalid_png".into());
    }
    let directory = app
        .path()
        .download_dir()
        .map_err(|error| error.to_string())?;
    let png = png.to_vec();
    tokio::task::spawn_blocking(move || save_postcard_to(&directory, year, &png))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::OpenFlags;

    fn schema(conn: &Connection) {
        conn.execute_batch(
            "CREATE TABLE messages (
                folder TEXT, model TEXT, provider TEXT, timestamp INTEGER, duration REAL, ttft REAL,
                stop_reason TEXT, input_tokens INTEGER, output_tokens INTEGER,
                cache_read_tokens INTEGER, cache_write_tokens INTEGER, total_tokens INTEGER,
                cost_input REAL, cost_output REAL, cost_cache_read REAL, cost_cache_write REAL,
                cost_total REAL, agent_type TEXT, cost_no_cache_input REAL, cost_unpriced INTEGER);",
        )
        .unwrap();
    }

    fn at(year: i32, month: u32, day: u32, hour: u32, minute: u32, second: u32) -> i64 {
        Utc.with_ymd_and_hms(year, month, day, hour, minute, second)
            .single()
            .unwrap()
            .timestamp_millis()
    }

    fn message(
        conn: &Connection,
        timestamp: i64,
        model: Option<&str>,
        provider: Option<&str>,
        tokens: i64,
    ) {
        conn.execute(
            "INSERT INTO messages (folder, model, provider, timestamp, total_tokens, agent_type)
             VALUES ('--f--', ?1, ?2, ?3, ?4, 'main')",
            params![model, provider, timestamp, tokens],
        )
        .unwrap();
    }

    #[test]
    fn capodanno_utc_e_limite_superiore() {
        let conn = Connection::open_in_memory().unwrap();
        schema(&conn);
        let as_of = at(2026, 1, 2, 0, 0, 0);
        message(
            &conn,
            at(2025, 12, 31, 23, 59, 59) + 999,
            Some("m"),
            Some("p"),
            10,
        );
        message(&conn, at(2026, 1, 1, 0, 0, 0), Some("m"), Some("p"), 20);
        // Record futuro: non conta ne' nell'anno corrente ne' in firstYear.
        message(&conn, at(2026, 6, 1, 0, 0, 0), Some("m"), Some("p"), 40);

        let previous = wrapped_summary(&conn, Some(2025), as_of).unwrap();
        assert_eq!(previous.year, 2025);
        assert_eq!(previous.first_year, 2025);
        assert_eq!(previous.current_year, 2026);
        assert_eq!(previous.requests, 1);
        assert_eq!(previous.tokens, 10);
        assert_eq!(previous.months[11], 1);

        let current = wrapped_summary(&conn, None, as_of).unwrap();
        assert_eq!(current.year, 2026);
        assert_eq!(current.requests, 1);
        assert_eq!(current.tokens, 20);
        assert_eq!(current.months[0], 1);
        assert_eq!(current.active_days, 1);
    }

    #[test]
    fn anno_bisestile_vuoti_e_serie_a_cavallo_del_mese() {
        let conn = Connection::open_in_memory().unwrap();
        schema(&conn);
        let as_of = at(2025, 1, 2, 0, 0, 0);
        // 28 e 29 febbraio + 1 marzo: serie di 3 giorni a cavallo di mese e
        // anno bisestile. Poi un vuoto e una serie di 2.
        for day in [(2, 28), (2, 29), (3, 1), (3, 5), (3, 6)] {
            message(
                &conn,
                at(2024, day.0, day.1, 12, 0, 0),
                Some("m"),
                Some("p"),
                10,
            );
        }

        let recap = wrapped_summary(&conn, Some(2024), as_of).unwrap();
        assert_eq!(recap.requests, 5);
        assert_eq!(recap.tokens, 50);
        assert_eq!(recap.active_days, 5);
        assert_eq!(recap.longest_streak, 3);
        assert_eq!(recap.months[1], 2);
        assert_eq!(recap.months[2], 3);
        assert_eq!(recap.months.iter().sum::<i64>(), 5);
    }

    #[test]
    fn top_modelli_deterministici_anche_in_parita() {
        let conn = Connection::open_in_memory().unwrap();
        schema(&conn);
        let as_of = at(2026, 12, 3, 0, 0, 0);
        let ts = at(2026, 5, 1, 12, 0, 0);
        for _ in 0..2 {
            message(&conn, ts, Some("a"), Some("y"), 1);
            message(&conn, ts, Some("a"), Some("z"), 1);
            message(&conn, ts, Some("b"), Some("x"), 1);
            message(&conn, ts, Some("c"), Some("w"), 1);
        }
        // Nomi vuoti e provider assenti non entrano nella classifica.
        message(&conn, ts, Some(""), Some("q"), 1);
        message(&conn, ts, Some("   "), Some("q"), 1);
        message(&conn, ts, None, Some("q"), 1);
        message(&conn, ts, Some("unico"), None, 1);

        let recap = wrapped_summary(&conn, Some(2026), as_of).unwrap();
        let names: Vec<(&str, &str, i64)> = recap
            .models
            .iter()
            .map(|m| (m.model.as_str(), m.provider.as_str(), m.requests))
            .collect();
        assert_eq!(names, vec![("a", "y", 2), ("a", "z", 2), ("b", "x", 2)]);
    }

    #[test]
    fn anno_vuoto_non_e_un_errore_e_gli_anni_fuori_intervallo_sono_riportati() {
        let conn = Connection::open_in_memory().unwrap();
        schema(&conn);
        let as_of = at(2026, 12, 3, 0, 0, 0);

        let empty = wrapped_summary(&conn, None, as_of).unwrap();
        assert_eq!(empty.year, 2026);
        assert_eq!(empty.first_year, 2026);
        assert_eq!(empty.current_year, 2026);
        assert_eq!(empty.requests, 0);
        assert_eq!(empty.tokens, 0);
        assert_eq!(empty.active_days, 0);
        assert_eq!(empty.longest_streak, 0);
        assert_eq!(empty.months, [0; 12]);
        assert!(empty.models.is_empty());

        message(&conn, at(2023, 4, 1, 0, 0, 0), Some("m"), Some("p"), 1);
        assert_eq!(
            wrapped_summary(&conn, Some(1800), as_of).unwrap().year,
            2023
        );
        assert_eq!(
            wrapped_summary(&conn, Some(9999), as_of).unwrap().year,
            2026
        );
        assert_eq!(
            wrapped_summary(&conn, Some(i64::MAX), as_of).unwrap().year,
            2026
        );
    }

    #[test]
    fn schema_incompatibile_non_diventa_un_anno_vuoto() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE altro (timestamp INTEGER);")
            .unwrap();
        assert!(wrapped_summary(&conn, None, at(2026, 12, 3, 0, 0, 0)).is_err());
    }

    #[test]
    fn file_corrotto_non_diventa_un_anno_vuoto() {
        // Nome fisso per processo: il test lo rimuove prima e dopo, cosi' non
        // dipende dal nome (con `:`) che Windows non accetterebbe in un file.
        let path =
            std::env::temp_dir().join(format!("omp-wrapped-corrupt-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        std::fs::write(&path, b"questo non e' un database sqlite").unwrap();

        let result = Connection::open_with_flags(
            &path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .and_then(|conn| wrapped_summary(&conn, None, at(2026, 12, 3, 0, 0, 0)));

        assert!(result.is_err());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn postcard_preserves_an_existing_download() {
        let directory = std::env::temp_dir().join(format!("omp-wrapped-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let stem = "studio-wrapped-2026";
        let original = directory.join(format!("{stem}.png"));
        let duplicate = directory.join(format!("{stem} (2).png"));
        let png = b"\x89PNG\r\n\x1a\nfixture";
        fs::write(&original, b"existing postcard").unwrap();
        let saved = save_postcard_to(&directory, 2026, png);
        let original_bytes = fs::read(&original);
        let saved_bytes = fs::read(&duplicate);
        fs::remove_dir_all(&directory).unwrap();
        assert_eq!(saved.unwrap(), format!("{stem} (2).png"));
        assert_eq!(original_bytes.unwrap(), b"existing postcard");
        assert_eq!(saved_bytes.unwrap(), png);
    }
}
