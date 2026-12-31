//! Traccia dei tempi: misura dove Studio spende il tempo.
//!
//! Frontend e backend scrivono sullo stesso file (`perf-trace.log` nella
//! cartella dei log dell'app) righe con istante assoluto in millisecondi, cosi'
//! le due origini si allineano senza orologi condivisi. La scrittura avviene su
//! un thread dedicato: chi misura non deve mai pagare l'I/O della misura.
//!
//! Formato riga: `<epoch_ms> <+secondi dall'avvio> <origine> <ambito> <durata_ms> <etichetta>`.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{command, AppHandle, Manager};

mod resources;

use crate::link::epoch_ms;

/// Oltre questa soglia il file passa a `perf-trace.prev.log` e riparte: la
/// cancellazione secca portava via l'avvio di Studio e le misure del boot,
/// cioe' proprio le righe che servono a capire un avvio lento.
const MAX_BYTES: u64 = 4 * 1024 * 1024;

static SINK: OnceLock<Mutex<Sender<String>>> = OnceLock::new();
/// Origine della colonna «+secondi dall'avvio» (PF-0.1): la fissa `main()`,
/// prima che qualunque modulo di `setup` parta. Prima nasceva al primo uso,
/// cioe' dentro `setup`: le righe dei moduli che partivano prima misuravano
/// da un'origine gia' spostata in avanti.
static STARTED: OnceLock<Instant> = OnceLock::new();

/// Fissa l'origine dell'orologio. Idempotente: la seconda chiamata non sposta
/// l'origine gia' presa (una misura gia' scritta non deve cambiare scala).
pub fn start() {
    let _ = STARTED.set(Instant::now());
}

fn since_start_secs() -> f64 {
    STARTED.get_or_init(Instant::now).elapsed().as_secs_f64()
}

/// File precedente: la rotazione conserva una generazione, come `studio.log`.
fn prev_path(path: &Path) -> PathBuf {
    path.with_file_name("perf-trace.prev.log")
}

/// Accoda righe al file, ruotandolo oltre il tetto. Separata per i test.
fn append_lines(path: &Path, lines: &[String]) -> std::io::Result<()> {
    if fs::metadata(path).map(|m| m.len()).unwrap_or(0) > MAX_BYTES {
        // Il rinomino sostituisce il precedente: senza la rimozione fallirebbe
        // su Windows, dove `rename` non sovrascrive.
        let _ = fs::remove_file(prev_path(path));
        let _ = fs::rename(path, prev_path(path));
    }
    let mut buffer = String::with_capacity(lines.iter().map(|l| l.len() + 1).sum());
    for line in lines {
        buffer.push_str(line.trim_end_matches(['\r', '\n']));
        buffer.push('\n');
    }
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(buffer.as_bytes())
}

/// Avvia il thread di scrittura. Le righe registrate prima dell'avvio vanno
/// perse: il setup parte prima di qualunque misura interessante.
pub fn init(app: &AppHandle) {
    start();
    let Ok(dir) = app.path().app_log_dir() else {
        return;
    };
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("perf-trace.log");
    let (tx, rx) = channel::<String>();
    if SINK.set(Mutex::new(tx)).is_err() {
        return;
    }
    let _ = append_lines(
        &path,
        &[format!(
            "{} {:>8.3} rust app 0 --- avvio Studio v{} ---",
            epoch_ms(),
            since_start_secs(),
            env!("CARGO_PKG_VERSION")
        )],
    );
    std::thread::spawn(move || {
        // Un recv bloccante per riga, poi si svuota cio' che e' gia' in coda:
        // una raffica di spawn git diventa una sola scrittura.
        let mut sampler = resources::Sampler::default();
        let mut next = Instant::now();
        while let Ok(first) = rx.recv() {
            let mut batch = vec![first];
            while let Ok(next) = rx.try_recv() {
                batch.push(next);
            }
            let _ = append_lines(&path, &batch);
            // Sullo scrittore, senza risvegli se Studio non produce tracce.
            if Instant::now() >= next {
                next = Instant::now() + Duration::from_secs(15);
                sampler.sample();
            }
        }
    });
}

fn push(line: String) {
    if let Some(sink) = SINK.get() {
        if let Ok(tx) = sink.lock() {
            let _ = tx.send(line);
        }
    }
}

/// Registra una durata misurata nel backend.
pub fn record(scope: &str, label: &str, elapsed: Duration) {
    push(format!(
        "{} {:>8.3} rust {} {:.1} {}",
        epoch_ms(),
        since_start_secs(),
        scope,
        elapsed.as_secs_f64() * 1000.0,
        label.replace(['\r', '\n'], " ")
    ));
}

/// Misura un intervallo: la durata si registra quando la guardia esce di scena.
pub struct Span {
    scope: &'static str,
    label: String,
    started: Instant,
}

impl Drop for Span {
    fn drop(&mut self) {
        record(self.scope, &self.label, self.started.elapsed());
    }
}

pub fn span(scope: &'static str, label: impl Into<String>) -> Span {
    Span {
        scope,
        label: label.into(),
        started: Instant::now(),
    }
}

/// Etichetta leggibile per un comando esterno: programma e argomenti.
pub fn command_label(program: &str, args: impl IntoIterator<Item = impl AsRef<std::ffi::OsStr>>) -> String {
    let mut label = program.to_string();
    for arg in args {
        label.push(' ');
        label.push_str(&arg.as_ref().to_string_lossy());
    }
    label
}

/// Righe gia' formattate dal frontend (origine `web`).
#[command]
pub async fn perf_trace_append(
    webview: tauri::Webview,
    lines: Vec<String>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if webview.label() == "main" && lines.iter().any(|line| line.contains(" web metrics ")) {
        resources::note_webview(&webview);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
    for line in lines {
        push(line);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn l_origine_dell_orologio_non_si_sposta_alla_seconda_chiamata() {
        start();
        let first = since_start_secs();
        std::thread::sleep(Duration::from_millis(20));
        start();
        let second = since_start_secs();
        assert!(second >= first + 0.015, "l'origine e' stata riscritta: {first} -> {second}");
    }

    #[test]
    fn oltre_il_tetto_il_file_ruota_e_la_generazione_precedente_resta_leggibile() {
        let path = std::env::temp_dir().join(format!(
            "omp-studio-perf-trace-{}.log",
            std::process::id()
        ));
        let prev = prev_path(&path);
        let _ = fs::remove_file(&prev);
        fs::write(&path, vec![b'x'; (MAX_BYTES + 1) as usize]).unwrap();

        append_lines(&path, &["dopo il taglio\n".to_string()]).unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "dopo il taglio\n");
        assert_eq!(fs::metadata(&prev).unwrap().len(), MAX_BYTES + 1);
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(&prev);
    }
}
