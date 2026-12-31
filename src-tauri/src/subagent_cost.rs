use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;
// Deserializzazione minimale per estrarre solo usage.cost.total dai messaggi
// assistente nei transcript JSONL dei subagent.
#[derive(serde::Deserialize)]
struct CostEntry {
    total: Option<f64>,
}

#[derive(serde::Deserialize)]
struct UsageEntry {
    cost: Option<CostEntry>,
}

#[derive(serde::Deserialize)]
struct MessageEntry {
    role: Option<String>,
    usage: Option<UsageEntry>,
}

#[derive(serde::Deserialize)]
struct LineEntry {
    message: Option<MessageEntry>,
}

#[derive(Debug, Clone, Default)]
struct CachedCost {
    mtime: Option<SystemTime>,
    len: u64,
    /// Fine dell'ultima riga completa e costo fino a li'.
    offset: u64,
    committed: f64,
    /// Digest di tutti i byte prima di `offset`.
    prefix: Sha256,
    /// Costo restituito, compresa un'eventuale ultima riga senza a capo.
    total: f64,
}

/// Limite massimo di transcript subagent memorizzati in memoria (PERF-17).
const MAX_CACHE_ENTRIES: usize = 2048;

struct BoundedCostCache {
    entries: HashMap<PathBuf, CachedCost>,
    order: VecDeque<PathBuf>,
}

impl BoundedCostCache {
    fn new() -> Self {
        Self {
            entries: HashMap::with_capacity(256),
            order: VecDeque::with_capacity(256),
        }
    }

    fn insert(&mut self, key: PathBuf, cost: CachedCost) {
        if let Some(slot) = self.entries.get_mut(&key) {
            *slot = cost;
            return;
        }
        if self.entries.len() >= MAX_CACHE_ENTRIES {
            if let Some(oldest) = self.order.pop_front() {
                self.entries.remove(&oldest);
            }
        }
        self.order.push_back(key.clone());
        self.entries.insert(key, cost);
    }
}

static COST_CACHE: LazyLock<Mutex<BoundedCostCache>> =
    LazyLock::new(|| Mutex::new(BoundedCostCache::new()));

/// Costo di una riga: zero se non e' un messaggio assistente con una spesa valida.
fn line_cost(line: &[u8]) -> f64 {
    let Ok(line) = std::str::from_utf8(line) else {
        return 0.0;
    };
    // Fast-path: salta senza deserializzare le righe prive di costo o messaggio assistente
    if !line.contains("\"cost\"") || !line.contains("\"assistant\"") {
        return 0.0;
    }
    serde_json::from_str::<LineEntry>(line)
        .ok()
        .and_then(|entry| entry.message)
        .filter(|message| message.role.as_deref() == Some("assistant"))
        .and_then(|message| message.usage?.cost?.total)
        .filter(|amount| amount.is_finite() && *amount > 0.0)
        .unwrap_or(0.0)
}

/// Consuma i primi `cached.offset` byte e dice se sono ancora quelli gia' sommati.
fn prefix_unchanged(reader: &mut impl BufRead, cached: &CachedCost) -> std::io::Result<bool> {
    let mut found = Sha256::new();
    let mut left = cached.offset;
    while left > 0 {
        let chunk = reader.fill_buf()?;
        if chunk.is_empty() {
            return Ok(false);
        }
        let take = usize::try_from(left).map_or(chunk.len(), |left| left.min(chunk.len()));
        found.update(&chunk[..take]);
        reader.consume(take);
        left -= take as u64;
    }
    Ok(found.finalize() == cached.prefix.clone().finalize())
}

/// Legge in streaming un transcript `.jsonl`. Se le righe complete gia' sommate
/// sono identiche non le rianalizza; altrimenti rilegge il file da capo.
fn read_cost(path: &Path, previous: Option<CachedCost>) -> std::io::Result<CachedCost> {
    let file = File::open(path)?;
    let mtime = file.metadata()?.modified().ok();
    let mut reader = BufReader::new(file);
    let mut state = match previous {
        Some(cached) if prefix_unchanged(&mut reader, &cached)? => cached,
        _ => {
            reader.seek(SeekFrom::Start(0))?;
            CachedCost::default()
        }
    };
    state.mtime = mtime;
    state.len = state.offset;
    state.total = state.committed;
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line)?;
        if read == 0 {
            return Ok(state);
        }
        state.len += read as u64;
        let cost = line_cost(&line);
        state.total += cost;
        // Una riga ancora in scrittura si rilegge intera al giro dopo.
        if line.ends_with(b"\n") {
            state.offset += read as u64;
            state.committed += cost;
            state.prefix.update(&line);
        }
    }
}

fn file_subagent_cost(path: &Path) -> f64 {
    let previous = {
        let cache = COST_CACHE.lock().unwrap_or_else(|p| p.into_inner());
        cache.entries.get(path).cloned()
    };
    if let (Some(cached), Ok(meta)) = (&previous, std::fs::metadata(path)) {
        if meta.len() == cached.len && meta.modified().ok() == cached.mtime {
            return cached.total;
        }
    }
    // Un errore di lettura non si memorizza: il giro dopo riprova.
    let Ok(state) = read_cost(path, previous) else {
        return 0.0;
    };
    let total = state.total;
    let mut cache = COST_CACHE.lock().unwrap_or_else(|p| p.into_inner());
    cache.insert(path.to_path_buf(), state);
    total
}

/// Raccoglie ricorsivamente tutti i file `.jsonl` nella cartella degli artifacts.
/// Il file `__advisor.jsonl` alla radice appartiene alla sessione principale e
/// va escluso; eventuali `__advisor.jsonl` dentro sottocartelle appartengono a
/// subagent e vanno conteggiati (come da specifica omp).
fn collect_subagent_jsonl_files(dir: &Path, is_root: bool, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_subagent_jsonl_files(&path, false, out);
        } else if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("jsonl") {
            if is_root && path.file_name().and_then(|s| s.to_str()) == Some("__advisor.jsonl") {
                continue;
            }
            out.push(path);
        }
    }
}

pub fn session_subagent_cost_sync(session_file: &str) -> f64 {
    let artifacts_dir = match session_file.strip_suffix(".jsonl") {
        Some(stem) => PathBuf::from(stem),
        None => PathBuf::from(session_file),
    };

    if !artifacts_dir.is_dir() {
        return 0.0;
    }

    let mut files = Vec::new();
    collect_subagent_jsonl_files(&artifacts_dir, true, &mut files);

    files.iter().map(|file| file_subagent_cost(file)).sum()
}

/// Comando IPC: calcola il costo totale sostenuto dai subagenti scansionando la
/// cartella degli artifacts della sessione specificata.
#[tauri::command]
pub async fn session_subagent_cost(session_file: String) -> Result<f64, String> {
    tokio::task::spawn_blocking(move || session_subagent_cost_sync(&session_file))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Task session_subagent_cost: {}", e),
                format!("session_subagent_cost task: {}", e)
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;

    #[test]
    fn appended_and_rewritten_transcripts_keep_the_exact_cost() {
        let path = std::env::temp_dir().join(format!("omp_test_cost_{}.jsonl", std::process::id()));
        let line = |total: &str| {
            format!(r#"{{"message":{{"role":"assistant","usage":{{"cost":{{"total":{total}}}}}}}}}"#)
        };
        let check = |expected: f64| assert!((file_subagent_cost(&path) - expected).abs() < 1e-9);

        // Ultima riga senza a capo: contata subito e non due volte quando si chiude.
        fs::write(&path, format!("{}\n{}", line("0.1"), line("0.2"))).unwrap();
        check(0.3);
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        write!(file, "\n{}", &line("0.4")[..20]).unwrap();
        check(0.3);
        writeln!(file, "{}", &line("0.4")[20..]).unwrap();
        check(0.7);
        drop(file);

        // Cambia solo la prima riga e il file cresce: la coda resta identica.
        let rewritten = fs::read_to_string(&path).unwrap().replacen("0.1", "0.9", 1);
        fs::write(&path, format!("{rewritten}{}\n", line("0.1"))).unwrap();
        check(1.6);

        // Riscrittura piu' lunga e poi piu' corta: nessun totale ereditato.
        fs::write(&path, format!("{}\n", line("1.0")).repeat(6)).unwrap();
        check(6.0);
        fs::write(&path, format!("{}\n", line("2.0"))).unwrap();
        check(2.0);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn test_nonexistent_session_returns_zero() {
        assert_eq!(session_subagent_cost_sync("/nonexistent/session.jsonl"), 0.0);
    }

    #[test]
    fn test_subagent_cost_calculation_tree() {
        let temp_dir = std::env::temp_dir().join(format!("omp_test_subagents_{}", std::process::id()));
        let session_file = temp_dir.join("test_session.jsonl");
        let artifacts_dir = temp_dir.join("test_session");

        fs::create_dir_all(&artifacts_dir).unwrap();
        // 1. Root advisor: deve essere ESCLUSO
        let mut root_advisor = File::create(artifacts_dir.join("__advisor.jsonl")).unwrap();
        writeln!(
            root_advisor,
            r#"{{"type":"message","message":{{"role":"assistant","usage":{{"cost":{{"total":5.0}}}}}}}}"#
        )
        .unwrap();

        // 2. Subagent A: deve essere INCLUSO (0.10)
        let mut sub_a = File::create(artifacts_dir.join("sub_a.jsonl")).unwrap();
        writeln!(
            sub_a,
            r#"{{"type":"message","message":{{"role":"user","content":"hello"}}}}"#
        )
        .unwrap();
        writeln!(
            sub_a,
            r#"{{"type":"message","message":{{"role":"assistant","usage":{{"cost":{{"total":0.10}}}}}}}}"#
        )
        .unwrap();
        // Riga malformata che deve essere tollerata
        writeln!(sub_a, "corrupted json line").unwrap();

        // 3. Subagent annidato in sottocartella: deve essere INCLUSO (0.02)
        let sub_b_dir = artifacts_dir.join("sub_a");
        fs::create_dir_all(&sub_b_dir).unwrap();
        let mut sub_b = File::create(sub_b_dir.join("sub_b.jsonl")).unwrap();
        writeln!(
            sub_b,
            r#"{{"type":"message","message":{{"role":"assistant","usage":{{"cost":{{"total":0.02}}}}}}}}"#
        )
        .unwrap();

        // 4. Advisor di un subagent dentro la sottocartella: deve essere INCLUSO (0.003)
        let mut sub_b_advisor = File::create(sub_b_dir.join("__advisor.jsonl")).unwrap();
        writeln!(
            sub_b_advisor,
            r#"{{"type":"message","message":{{"role":"assistant","usage":{{"cost":{{"total":0.003}}}}}}}}"#
        )
        .unwrap();

        let cost = session_subagent_cost_sync(session_file.to_str().unwrap());
        let expected = 0.123;
        assert!((cost - expected).abs() < 1e-6);

        // Pulizia
        let _ = fs::remove_dir_all(&temp_dir);
    }
}
