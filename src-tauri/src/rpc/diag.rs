//! Scatola nera del trasporto RPC.
//!
//! Quando un comando resta senza risposta, i sintomi visibili (chat ferma,
//! barra "in esecuzione", prompt rifiutato dopo 60 s) sono identici per tre
//! guasti diversi: omp che non scrive piu' su stdout, omp che non legge piu'
//! stdin, e frame che Rust ha spedito ma che il WebView non ha mai consegnato
//! al Channel (che li consegna solo in ordine: un indice perso ferma tutti i
//! successivi). Questi contatori separano i tre casi.
//!
//! I conteggi dei frame sono **per consumatore** (`SinkStats`): ogni finestra
//! ha il proprio `Channel` e la propria numerazione Tauri, e il frontend puo'
//! confrontare solo i frame del Channel che sta leggendo. I contatori del
//! processo (stdout, stdin, uscita del lettore) sono invece della sessione
//! (`RpcStats`): valgono per chiunque la guardi.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use crate::link::epoch_ms;
use parking_lot::Mutex;
use tauri::ipc::{Channel, InvokeResponseBody};

/// Soglia oltre la quale Tauri non valuta il frame direttamente nel WebView
/// ma lo consegna con una `fetch` interna (`MAX_JSON_DIRECT_EXECUTE_THRESHOLD`
/// in `tauri/src/ipc/channel.rs`). Un fallimento di quella fetch finisce solo
/// in `console.error`: e' il punto in cui un frame puo' sparire.
const TAURI_FETCH_PATH_BYTES: usize = 8192;

/// Ultimi frame spediti conservati: bastano a vedere cosa e' stato
/// spedito attorno all'ultimo indice consegnato.
const RECENT_FRAMES: usize = 48;

#[derive(Clone, Copy)]
struct SentFrame {
    /// Indice del frame sul Channel: coincide con l'indice che Tauri assegna,
    /// perche' Tauri lo consuma anche quando l'invio fallisce.
    index: u64,
    at_ms: u64,
    bytes: usize,
    kind_len: u8,
    kind: [u8; 64],
}

impl SentFrame {
    const fn empty() -> Self {
        Self {
            index: 0,
            at_ms: 0,
            bytes: 0,
            kind_len: 0,
            kind: [0u8; 64],
        }
    }

    fn set(&mut self, index: u64, at_ms: u64, bytes: usize, kind_str: &str) {
        self.index = index;
        self.at_ms = at_ms;
        self.bytes = bytes;
        let raw = kind_str.as_bytes();
        let copy_len = raw.len().min(64);
        self.kind[..copy_len].copy_from_slice(&raw[..copy_len]);
        self.kind_len = copy_len as u8;
    }

    fn kind_str(&self) -> &str {
        std::str::from_utf8(&self.kind[..self.kind_len as usize]).unwrap_or("")
    }
}

/// Ring buffer circolare a dimensione fissa (48 elementi) senza allocazioni
/// sul heap nel path caldo di invio frame.
struct RecentFramesRing {
    slots: [SentFrame; RECENT_FRAMES],
    head: usize,
    count: usize,
}

impl Default for RecentFramesRing {
    fn default() -> Self {
        Self {
            slots: [SentFrame::empty(); RECENT_FRAMES],
            head: 0,
            count: 0,
        }
    }
}

impl RecentFramesRing {
    #[inline]
    fn push(&mut self, index: u64, at_ms: u64, bytes: usize, kind: &str) {
        self.slots[self.head].set(index, at_ms, bytes, kind);
        self.head = (self.head + 1) % RECENT_FRAMES;
        if self.count < RECENT_FRAMES {
            self.count += 1;
        }
    }

    fn to_json_vec(&self) -> Vec<serde_json::Value> {
        let mut out = Vec::with_capacity(self.count);
        let start = (self.head + RECENT_FRAMES - self.count) % RECENT_FRAMES;
        for i in 0..self.count {
            let slot = &self.slots[(start + i) % RECENT_FRAMES];
            out.push(serde_json::json!({
                "index": slot.index,
                "atMs": slot.at_ms,
                "bytes": slot.bytes,
                "kind": slot.kind_str(),
                "tauriFetchPath": slot.bytes >= TAURI_FETCH_PATH_BYTES,
            }));
        }
        out
    }
}

/// Contatori di un solo consumatore: un `Channel` di una WebView. Due finestre
/// sulla stessa sessione hanno numerazioni Tauri indipendenti, quindi i loro
/// conteggi non vanno mai sommati.
#[derive(Default)]
pub(crate) struct SinkStats {
    frames_sent: AtomicU64,
    fetch_path_frames: AtomicU64,
    send_errors: AtomicU64,
    last_sent_ms: AtomicU64,
    recent: Mutex<RecentFramesRing>,
}

impl SinkStats {
    /// Spedisce un frame sul Channel registrandone indice, dimensione e tipo.
    /// Tutti gli invii verso una WebView passano di qui: un invio non contato
    /// sfaserebbe il confronto con i frame ricevuti dal frontend.
    pub(super) fn send(
        &self,
        channel: &Channel<InvokeResponseBody>,
        kind: &str,
        frame: String,
    ) -> bool {
        let bytes = frame.len();
        let at_ms = epoch_ms();
        let index = self.frames_sent.fetch_add(1, Ordering::Relaxed);
        if bytes >= TAURI_FETCH_PATH_BYTES {
            self.fetch_path_frames.fetch_add(1, Ordering::Relaxed);
        }
        {
            let mut recent = self.recent.lock();
            recent.push(index, at_ms, bytes, kind);
        }
        let ok = channel.send(InvokeResponseBody::Json(frame)).is_ok();
        if ok {
            self.last_sent_ms.store(at_ms, Ordering::Relaxed);
        } else {
            self.send_errors.fetch_add(1, Ordering::Relaxed);
        }
        ok
    }

    pub(super) fn snapshot(&self) -> serde_json::Value {
        let recent = self.recent.lock().to_json_vec();
        serde_json::json!({
            "framesSent": self.frames_sent.load(Ordering::Relaxed),
            "tauriFetchPathFrames": self.fetch_path_frames.load(Ordering::Relaxed),
            "sendErrors": self.send_errors.load(Ordering::Relaxed),
            "lastSentMs": self.last_sent_ms.load(Ordering::Relaxed),
            "recentFrames": recent,
        })
    }
}

/// Contatori del processo `omp`: identici per tutti i consumatori.
#[derive(Default)]
pub(crate) struct RpcStats {
    stdout_lines: AtomicU64,
    /// Byte letti da stdout: righe medie da decine di KB vogliono dire che
    /// omp sta spedendo istantanee intere del messaggio, non delta.
    stdout_bytes: AtomicU64,
    last_stdout_ms: AtomicU64,
    stdin_writes: AtomicU64,
    last_stdin_ms: AtomicU64,
    /// Istante d'inizio della scrittura su stdin in corso, 0 se nessuna:
    /// una scrittura che non finisce vuol dire che omp non legge piu'.
    stdin_write_since_ms: AtomicU64,
    reader_exited: AtomicBool,
}

impl RpcStats {
    pub(super) fn stdout_line(&self, bytes: usize) {
        self.stdout_lines.fetch_add(1, Ordering::Relaxed);
        self.stdout_bytes.fetch_add(bytes as u64, Ordering::Relaxed);
        self.last_stdout_ms.store(epoch_ms(), Ordering::Relaxed);
    }

    /// Righe e byte letti da stdout dall'avvio, per la traccia dei tempi.
    pub(super) fn stdout_totals(&self) -> (u64, u64) {
        (self.stdout_lines.load(Ordering::Relaxed), self.stdout_bytes.load(Ordering::Relaxed))
    }

    pub(super) fn reader_exited(&self) {
        self.reader_exited.store(true, Ordering::Relaxed);
    }

    pub(super) fn stdin_write_started(&self) {
        self.stdin_write_since_ms.store(epoch_ms(), Ordering::Relaxed);
    }

    pub(super) fn stdin_write_finished(&self) {
        self.stdin_write_since_ms.store(0, Ordering::Relaxed);
        self.stdin_writes.fetch_add(1, Ordering::Relaxed);
        self.last_stdin_ms.store(epoch_ms(), Ordering::Relaxed);
    }

    pub(super) fn snapshot(&self) -> serde_json::Value {
        let since = self.stdin_write_since_ms.load(Ordering::Relaxed);
        serde_json::json!({
            "nowMs": epoch_ms(),
            "stdoutLines": self.stdout_lines.load(Ordering::Relaxed),
            "stdoutBytes": self.stdout_bytes.load(Ordering::Relaxed),
            "lastStdoutMs": self.last_stdout_ms.load(Ordering::Relaxed),
            "stdinWrites": self.stdin_writes.load(Ordering::Relaxed),
            "lastStdinMs": self.last_stdin_ms.load(Ordering::Relaxed),
            "stdinWriteSinceMs": if since == 0 { serde_json::Value::Null } else { since.into() },
            "readerExited": self.reader_exited.load(Ordering::Relaxed),
        })
    }
}

/// Fotografia dei due livelli: il processo (condiviso) e il consumatore che
/// ha chiesto la diagnosi. `windowSink` dice se quel consumatore esiste: una
/// sessione aperta da un'altra istanza non ha un Channel in questa finestra,
/// e i suoi frame non si possono contare da qui.
pub(crate) fn transport_snapshot(
    session: &RpcStats,
    sink: Option<Arc<SinkStats>>,
) -> serde_json::Value {
    let mut value = session.snapshot();
    let (sink_value, window_sink) = match sink {
        Some(stats) => (stats.snapshot(), true),
        None => (SinkStats::default().snapshot(), false),
    };
    if let (Some(target), Some(source)) = (value.as_object_mut(), sink_value.as_object()) {
        for (key, entry) in source {
            target.insert(key.clone(), entry.clone());
        }
        target.insert("windowSink".into(), serde_json::Value::Bool(window_sink));
    }
    value
}

/// Rapporti conservati: ognuno documenta un blocco, i piu' vecchi non
/// servono piu' quando il guasto e' gia' stato analizzato.
const KEPT_REPORTS: usize = 20;

/// Scrive `rpc-hang-<epoch_ms>.json` in `dir`, eliminando i rapporti oltre
/// gli ultimi `KEPT_REPORTS`.
pub(super) fn write_hang_report(dir: &Path, report: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|error| {
        crate::tr!(
            format!("Cartella dei log: {}", error),
            format!("Log directory: {}", error)
        )
    })?;
    let mut existing: Vec<PathBuf> = fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok().map(|e| e.path()))
                .filter(|path| {
                    path.file_name()
                        .and_then(|name| name.to_str())
                        .is_some_and(|name| {
                            name.starts_with("rpc-hang-") && name.ends_with(".json")
                        })
                })
                .collect()
        })
        .unwrap_or_default();
    // Il nome porta l'epoca in millisecondi a cifre fisse: l'ordine
    // lessicografico e' quello cronologico.
    existing.sort();
    let excess = (existing.len() + 1).saturating_sub(KEPT_REPORTS);
    for old in existing.iter().take(excess) {
        let _ = fs::remove_file(old);
    }
    let path = dir.join(format!("rpc-hang-{}.json", epoch_ms()));
    fs::write(&path, report).map_err(|error| {
        crate::tr!(
            format!("Scrittura del rapporto: {}", error),
            format!("Writing the report: {}", error)
        )
    })?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// L'indice registrato deve restare allineato a quello che Tauri assegna,
    /// anche dopo un invio fallito: e' l'unico modo per dire quale frame il
    /// frontend non ha ricevuto.
    #[test]
    fn indici_e_contatori_restano_allineati_al_channel() {
        let fail = Arc::new(AtomicBool::new(false));
        let fail_in_channel = fail.clone();
        let channel = Channel::<InvokeResponseBody>::new(move |_| {
            if fail_in_channel.load(Ordering::Relaxed) {
                Err(tauri::Error::WindowNotFound)
            } else {
                Ok(())
            }
        });
        let stats = SinkStats::default();
        let total = RECENT_FRAMES as u64 + 5;
        for i in 0..total {
            fail.store(i == 2, Ordering::Relaxed);
            let frame = if i == 3 {
                "x".repeat(TAURI_FETCH_PATH_BYTES)
            } else {
                "{}".to_string()
            };
            assert_eq!(stats.send(&channel, "message_end", frame), i != 2);
        }
        let snap = stats.snapshot();
        assert_eq!(snap["framesSent"], total);
        assert_eq!(snap["sendErrors"], 1);
        assert_eq!(snap["tauriFetchPathFrames"], 1);
        let frames = snap["recentFrames"].as_array().unwrap();
        assert_eq!(frames.len(), RECENT_FRAMES);
        assert_eq!(frames[0]["index"], 5);
        assert_eq!(frames[RECENT_FRAMES - 1]["index"], total - 1);
    }

    /// Due finestre hanno numerazioni Tauri indipendenti: i conteggi di una
    /// non devono comparire in quelli dell'altra, o la diagnosi direbbe
    /// «frame persi» a chi non ne ha perso nessuno.
    #[test]
    fn i_contatori_dei_frame_sono_per_consumatore() {
        let channel = Channel::<InvokeResponseBody>::new(|_| Ok(()));
        let first = Arc::new(SinkStats::default());
        let second = Arc::new(SinkStats::default());
        first.send(&channel, "ready", "{}".into());
        first.send(&channel, "message_end", "{}".into());
        assert_eq!(second.snapshot()["framesSent"], 0);
        let session = RpcStats::default();
        let report = transport_snapshot(&session, Some(first.clone()));
        assert_eq!(report["framesSent"], 2);
        assert_eq!(report["windowSink"], true);
        let remote = transport_snapshot(&session, None);
        assert_eq!(remote["windowSink"], false);
    }
}
