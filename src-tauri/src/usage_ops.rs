//! Uso delle funzioni di Studio (USO-001…009): conteggi giornalieri locali.
//!
//! `usage.db` tiene solo totali per giorno, funzione, provenienza, variante e
//! nome del progetto. Niente eventi singoli, testi o percorsi, e nessun invio in
//! rete: una macchina abbinata li legge con `usage_report` come le altre
//! statistiche.

use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{Local, NaiveDate};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{command, AppHandle, Manager};

/// Poco piu' di un anno: basta a confrontare lo stesso periodo dell'anno prima.
const RETENTION_DAYS: i64 = 400;
const MAX_ENTRIES: usize = 1000;
const MAX_TEXT_CHARS: usize = 80;

static DB: Mutex<Option<Connection>> = Mutex::new(None);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageEntry {
    feature: String,
    source: String,
    #[serde(default)]
    detail: String,
    #[serde(default)]
    project: String,
    count: u32,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageRow {
    day: String,
    feature: String,
    source: String,
    detail: String,
    project: String,
    count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    enabled: bool,
    first_day: Option<String>,
    rows: Vec<UsageRow>,
}

fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         CREATE TABLE IF NOT EXISTS usage_daily (
             day TEXT NOT NULL,
             feature TEXT NOT NULL,
             source TEXT NOT NULL,
             detail TEXT NOT NULL,
             project TEXT NOT NULL,
             count INTEGER NOT NULL,
             PRIMARY KEY (day, feature, source, detail, project)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS usage_meta (
             key TEXT PRIMARY KEY,
             value TEXT NOT NULL
         ) WITHOUT ROWID;",
    )?;
    Ok(conn)
}

fn day_text(day: NaiveDate) -> String {
    day.format("%Y-%m-%d").to_string()
}

fn purge(conn: &Connection, today: NaiveDate) -> rusqlite::Result<()> {
    let oldest = day_text(today - chrono::Duration::days(RETENTION_DAYS));
    conn.execute("DELETE FROM usage_daily WHERE day < ?1", params![oldest])?;
    Ok(())
}

fn is_enabled(conn: &Connection) -> rusqlite::Result<bool> {
    let value: Option<String> = conn
        .query_row("SELECT value FROM usage_meta WHERE key = 'enabled'", [], |row| row.get(0))
        .optional()?;
    Ok(value.as_deref() != Some("0"))
}

fn set_enabled(conn: &Connection, enabled: bool) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO usage_meta (key, value) VALUES ('enabled', ?1)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![if enabled { "1" } else { "0" }],
    )?;
    Ok(())
}

/// Toglie i conteggi raccolti; la scelta sulla raccolta resta.
fn clear(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM usage_daily", [])?;
    Ok(())
}

fn clip(text: &str) -> String {
    text.chars().take(MAX_TEXT_CHARS).collect()
}

fn record(conn: &mut Connection, today: NaiveDate, entries: &[UsageEntry]) -> rusqlite::Result<()> {
    if !is_enabled(conn)? {
        return Ok(());
    }
    let day = day_text(today);
    let tx = conn.transaction()?;
    {
        let mut upsert = tx.prepare_cached(
            "INSERT INTO usage_daily (day, feature, source, detail, project, count)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (day, feature, source, detail, project)
             DO UPDATE SET count = count + excluded.count",
        )?;
        for entry in entries.iter().take(MAX_ENTRIES) {
            upsert.execute(params![
                day,
                clip(&entry.feature),
                clip(&entry.source),
                clip(&entry.detail),
                clip(&entry.project),
                entry.count
            ])?;
        }
    }
    tx.commit()
}

fn report(conn: &Connection, from_day: &str) -> rusqlite::Result<UsageReport> {
    let first_day = conn.query_row("SELECT MIN(day) FROM usage_daily", [], |row| row.get(0))?;
    let mut select = conn.prepare(
        "SELECT day, feature, source, detail, project, count FROM usage_daily WHERE day >= ?1 ORDER BY day",
    )?;
    let rows = select
        .query_map(params![from_day], |row| {
            Ok(UsageRow {
                day: row.get(0)?,
                feature: row.get(1)?,
                source: row.get(2)?,
                detail: row.get(3)?,
                project: row.get(4)?,
                count: row.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(UsageReport { enabled: is_enabled(conn)?, first_day, rows })
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("usage.db"))
}

fn with_db<T>(app: &AppHandle, run: impl FnOnce(&mut Connection) -> rusqlite::Result<T>) -> Result<T, String> {
    let mut slot = DB.lock();
    if slot.is_none() {
        let conn = open(&db_path(app)?).map_err(|error| error.to_string())?;
        purge(&conn, Local::now().date_naive()).map_err(|error| error.to_string())?;
        *slot = Some(conn);
    }
    let conn = slot.as_mut().ok_or("usage.db")?;
    run(conn).map_err(|error| error.to_string())
}

async fn blocking<T: Send + 'static>(
    app: AppHandle,
    run: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(move || with_db(&app, run)).await.map_err(|error| error.to_string())?
}

#[command]
pub async fn usage_record(app: AppHandle, entries: Vec<UsageEntry>) -> Result<(), String> {
    blocking(app, move |conn| record(conn, Local::now().date_naive(), &entries)).await
}

/// Conteggi da `from_day` (`YYYY-MM-DD`) in poi.
#[command]
pub async fn usage_report(app: AppHandle, from_day: String) -> Result<UsageReport, String> {
    blocking(app, move |conn| report(conn, &from_day)).await
}

#[command]
pub async fn usage_set_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    blocking(app, move |conn| set_enabled(conn, enabled)).await
}

/// Cancella i conteggi di questo computer.
#[command]
pub async fn usage_clear(app: AppHandle) -> Result<(), String> {
    blocking(app, |conn| clear(conn)).await
}

/// Gesto che nasce nel backend, dove l'interfaccia non lo vede (la scorciatoia
/// globale della Companion). Non blocca e non fa mai fallire chi lo chiama.
pub fn note(app: &AppHandle, feature: &'static str, source: &'static str) {
    let app = app.clone();
    std::thread::spawn(move || {
        let entry = UsageEntry {
            feature: feature.into(),
            source: source.into(),
            detail: String::new(),
            project: String::new(),
            count: 1,
        };
        let _ = with_db(&app, |conn| record(conn, Local::now().date_naive(), &[entry]));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn entry(feature: &str, source: &str, count: u32) -> UsageEntry {
        UsageEntry {
            feature: feature.into(),
            source: source.into(),
            detail: String::new(),
            project: "studio".into(),
            count,
        }
    }

    #[test]
    fn somma_nello_stesso_giorno_e_separa_provenienze_e_giorni() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        record(&mut conn, day("2026-12-24"), &[entry("file_open", "main", 1)]).unwrap();
        record(&mut conn, day("2026-12-25"), &[entry("file_open", "main", 2)]).unwrap();
        record(&mut conn, day("2026-12-25"), &[entry("file_open", "main", 3), entry("file_open", "phone", 1)]).unwrap();

        let result = report(&conn, "2026-12-25").unwrap();
        let counts: Vec<_> = result.rows.iter().map(|row| (row.source.as_str(), row.count)).collect();
        assert_eq!(counts, [("main", 5), ("phone", 1)]);
        assert_eq!(result.first_day.as_deref(), Some("2026-12-24"));
    }

    #[test]
    fn cancellare_toglie_i_conteggi_e_lascia_la_scelta() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        record(&mut conn, day("2026-12-25"), &[entry("git_commit", "main", 1)]).unwrap();
        set_enabled(&conn, false).unwrap();
        clear(&conn).unwrap();
        let after = report(&conn, "2026-01-01").unwrap();
        assert!(after.rows.is_empty() && after.first_day.is_none());
        assert!(!after.enabled);
    }

    #[test]
    fn a_raccolta_spenta_non_conta_e_conserva_lo_storico() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        record(&mut conn, day("2026-12-25"), &[entry("git_commit", "main", 1)]).unwrap();
        set_enabled(&conn, false).unwrap();
        record(&mut conn, day("2026-12-25"), &[entry("git_commit", "main", 9)]).unwrap();
        let off = report(&conn, "2026-12-01").unwrap();
        assert!(!off.enabled);
        assert_eq!(off.rows[0].count, 1);

        set_enabled(&conn, true).unwrap();
        record(&mut conn, day("2026-12-25"), &[entry("git_commit", "main", 1)]).unwrap();
        assert_eq!(report(&conn, "2026-12-01").unwrap().rows[0].count, 2);
    }

    #[test]
    fn la_pulizia_toglie_solo_i_giorni_oltre_la_conservazione() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let today = day("2026-12-25");
        let kept = today - chrono::Duration::days(RETENTION_DAYS);
        record(&mut conn, kept, &[entry("git_push", "main", 1)]).unwrap();
        record(&mut conn, kept - chrono::Duration::days(1), &[entry("git_push", "main", 1)]).unwrap();
        purge(&conn, today).unwrap();
        let rows = report(&conn, "2000-01-01").unwrap().rows;
        assert_eq!(rows.iter().map(|row| row.day.clone()).collect::<Vec<_>>(), [day_text(kept)]);
    }
}
