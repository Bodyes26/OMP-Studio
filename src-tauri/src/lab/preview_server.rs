//! Server HTTP loopback per l'anteprima del Laboratorio prototipi.
//!
//! Avvia un listener HTTP minimale su `127.0.0.1:0` in modo lazy alla prima
//! pubblicazione. Serve file in memoria per le rotte:
//! - `/_vendor/<path>` per asset condivisi (vendor React, runtime Tailwind)
//! - `/p/<token>/<path>` per i file del prototipo (`index.html` se path vuoto)
//!
//! Solo richieste GET e HEAD. Path traversal impossibile perche' tutti i file
//! sono mappati in memoria senza toccare il filesystem durante le richieste.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::OnceCell;

/// Rappresenta un file servito dal server di anteprima.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabServedFile {
    /// Relativo alla radice pubblicata, sempre con `/` e senza `/` iniziale.
    pub path: String,
    pub content: String,
    pub content_type: String,
}

/// Risposta del comando di pubblicazione dell'anteprima.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabPreviewPublishResponse {
    pub url: String,
}

static PREVIEW_PORT: OnceCell<u16> = OnceCell::const_new();

/// Politica CSP del documento HTML servito: il Laboratorio carica i moduli da
/// esm.sh, i prototipi `studio_preview` prendono React, Babel, Tailwind e le
/// icone da `/_vendor/` (D-P2: funzionano a rete spenta). Tenerle separate
/// evita di allargare la rete del Laboratorio.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PreviewPolicy {
    Lab,
    StudioPreview,
    /// Percorso precedente (interruttore `previewPrecompile`): librerie dai CDN.
    StudioPreviewLegacy,
}

impl PreviewPolicy {
    fn csp(self) -> &'static str {
        match self {
            PreviewPolicy::Lab => "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://esm.sh; style-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:; font-src 'self' https: data:; connect-src 'self' https://esm.sh; media-src 'self' https: data: blob:; worker-src 'self' blob:",
            // La politica di prima (CDN e risorse https dei prototipi: font,
            // immagini, fogli di stile esterni) piu' `'self'` per le librerie
            // servite da `/_vendor/` (D-P2): nessuna fonte di rete tolta, e a
            // rete spenta il documento si disegna con le copie locali.
            PreviewPolicy::StudioPreview => "default-src 'none'; script-src 'self' 'unsafe-inline' https://unpkg.com https://cdn.tailwindcss.com; style-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:; font-src 'self' https: data:; media-src 'self' https: data: blob:",
            // Babel standalone esegue il TSX compilato come script inline.
            PreviewPolicy::StudioPreviewLegacy => "default-src 'none'; script-src 'unsafe-inline' https://unpkg.com https://cdn.tailwindcss.com; style-src 'unsafe-inline' https:; img-src https: data: blob:; font-src https: data:; media-src https: data: blob:",
        }
    }
}

/// Quanto puo' restare in cache una risposta (PERF-012, PF-Q6).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CacheScope {
    /// Documento HTML: `no-store`. Il documento e' l'unica cosa che deve
    /// arrivare sempre fresco, perche' nomina i bundle.
    Document,
    /// `/_vendor/**`: contenuto fisso per la vita del processo.
    Vendor,
    /// Risorsa del prototipo con hash nel nome: contenuto immutabile.
    HashedAsset,
    /// Risorsa del prototipo senza hash: `no-store`, altrimenti un bundle
    /// ricompilato resterebbe quello vecchio nella WebView.
    Asset,
    /// `/_vendor/` senza versione ne' hash nel nome: un aggiornamento di Studio
    /// puo' cambiarne il contenuto, quindi la WebView deve rivalidare.
    Revalidate,
}

impl CacheScope {
    fn cache_control(self) -> &'static str {
        match self {
            CacheScope::Document | CacheScope::Asset => "no-store",
            CacheScope::Vendor | CacheScope::HashedAsset => "public, max-age=31536000, immutable",
            CacheScope::Revalidate => "no-cache",
        }
    }
}

/// Nome che dichiara la versione (`react-18.3.1.min.js`): il contenuto non
/// cambia finche' non cambia il nome, anche fra due versioni di Studio.
fn is_versioned_asset(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.split(['-', '@', '_']).any(|part| {
        let mut pieces = part.split('.');
        let numeric = |piece: Option<&str>| {
            piece.is_some_and(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
        };
        numeric(pieces.next()) && numeric(pieces.next()) && numeric(pieces.next())
    })
}

/// Nome con hash del contenuto (`app.1a2b3c4d.js`): il bundle del Laboratorio e
/// le risorse emesse dal build. Otto o piu' esadecimali dopo un separatore.
fn is_hashed_asset(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let Some((stem, _ext)) = name.rsplit_once('.') else { return false };
    let Some((_, hash)) = stem.rsplit_once(['.', '-', '_']) else { return false };
    hash.len() >= 8 && hash.chars().all(|c| c.is_ascii_hexdigit())
}

struct PreviewState {
    /// Asset condivisi serviti su `/_vendor/<path>`
    shared_files: HashMap<String, LabServedFile>,
    /// Mappa chiave -> token per mantenere un URL stabile durante la vita del processo
    key_to_token: HashMap<String, String>,
    /// Mappa inversa token -> chiave
    token_to_key: HashMap<String, String>,
    /// Mappa token -> (path relativo normalizzato -> file servito)
    token_to_files: HashMap<String, HashMap<String, LabServedFile>>,
    /// Mappa token -> politica CSP dei documenti HTML della pubblicazione
    token_to_policy: HashMap<String, PreviewPolicy>,
}

static STATE: LazyLock<Mutex<PreviewState>> = LazyLock::new(|| {
    Mutex::new(PreviewState {
        shared_files: HashMap::new(),
        key_to_token: HashMap::new(),
        token_to_key: HashMap::new(),
        token_to_files: HashMap::new(),
        token_to_policy: HashMap::new(),
    })
});

static TOKEN_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Genera un token pseudocasuale univoco a 128 bit (32 caratteri esadecimali)
/// per isolare l'origine del prototipo nell'anteprima.
fn generate_token(key: &str) -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let r0 = RandomState::new().build_hasher().finish();
    let r1 = RandomState::new().build_hasher().finish();
    let counter = TOKEN_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);

    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    hasher.update(nanos.to_le_bytes());
    hasher.update(r0.to_le_bytes());
    hasher.update(r1.to_le_bytes());
    hasher.update(counter.to_le_bytes());
    let hash = hasher.finalize();

    format!("{:x}", hash)[..32].to_string()
}

/// Normalizza i percorsi rimuovendo backslash, spazi e slash iniziali.
fn normalize_path(path: &str) -> String {
    let replaced = path.replace('\\', "/");
    let trimmed = replaced.trim();
    let stripped = trimmed.trim_start_matches('/');
    stripped.to_string()
}

/// Decodifica percentuali da una stringa URI (es. `%20` -> ` `).
fn url_decode(s: &str) -> String {
    let mut result = Vec::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) =
                u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or(""), 16)
            {
                result.push(b);
                i += 3;
                continue;
            }
        }
        result.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(result).unwrap_or_else(|_| s.to_string())
}

/// Avvia il server HTTP in modo lazy su `127.0.0.1:0` alla prima pubblicazione.
async fn ensure_server_started() -> Result<u16, String> {
    let port = PREVIEW_PORT
        .get_or_try_init(|| async {
            let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| {
                crate::tr!(
                    format!("Avvio listener server anteprima fallito: {}", e),
                    format!("Starting the preview server listener failed: {}", e)
                )
            })?;
            let port = listener
                .local_addr()
                .map_err(|e| {
                    crate::tr!(
                        format!("Risoluzione porta server anteprima fallita: {}", e),
                        format!("Resolving the preview server port failed: {}", e)
                    )
                })?
                .port();
            tokio::spawn(server_loop(listener));
            Ok::<u16, String>(port)
        })
        .await?;
    Ok(*port)
}

/// Loop principale del listener HTTP.
async fn server_loop(listener: TcpListener) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                tokio::spawn(async move {
                    let _ = handle_connection(stream).await;
                });
            }
            Err(e) => {
                eprintln!("[LabPreviewServer] Errore accept: {}", e);
                tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;
            }
        }
    }
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// Legge linea di richiesta ed header HTTP con limite di sicurezza di 16 KiB.
async fn read_request_line(stream: &mut TcpStream) -> Result<(String, String), ()> {
    const HEADER_LIMIT: usize = 16 * 1024;
    let mut buffer = Vec::with_capacity(2048);
    let mut chunk = [0u8; 1024];

    let header_end = loop {
        if let Some(pos) = find_subslice(&buffer, b"\r\n\r\n") {
            break pos;
        }
        if let Some(pos) = find_subslice(&buffer, b"\n\n") {
            break pos;
        }
        if buffer.len() > HEADER_LIMIT {
            return Err(());
        }
        match stream.read(&mut chunk).await {
            Ok(0) => return Err(()),
            Ok(n) => buffer.extend_from_slice(&chunk[..n]),
            Err(_) => return Err(()),
        }
    };

    let header_str = String::from_utf8_lossy(&buffer[..header_end]);
    let first_line = header_str.lines().next().unwrap_or("").to_string();
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let uri = parts.next().unwrap_or("").to_string();
    Ok((method, uri))
}

/// Gestisce una singola connessione HTTP.
async fn handle_connection(mut stream: TcpStream) -> Result<(), std::io::Error> {
    let (method, uri) = match read_request_line(&mut stream).await {
        Ok((m, u)) => (m, u),
        Err(_) => return Ok(()),
    };

    let is_head = method == "HEAD";
    if method != "GET" && !is_head {
        return send_405(&mut stream).await;
    }

    // Rimuove parametri di query o frammenti hash
    let raw_path = uri
        .split('?')
        .next()
        .unwrap_or("")
        .split('#')
        .next()
        .unwrap_or("");
    let decoded_path = url_decode(raw_path);

    // Rotta 1: Asset condivisi /_vendor/<path>
    if let Some(path) = decoded_path.strip_prefix("/_vendor/") {
        let subpath = normalize_path(path);
        if subpath.is_empty() {
            return send_404(&mut stream, is_head).await;
        }

        let file = {
            let state = STATE
                .lock()
                .map_err(|_| std::io::Error::other("Lock state fallito"))?;
            state.shared_files.get(&subpath).cloned()
        };

        return match file {
            // `/_vendor/**` non cambia per la vita del processo: cache immutabile.
            Some(f) => {
                send_file_response(&mut stream, &f, is_head, PreviewPolicy::Lab, CacheScope::Vendor)
                    .await
            }
            None => send_404(&mut stream, is_head).await,
        };
    }

    // Rotta 2: Anteprima prototipo /p/<token>/<path>
    if let Some(rest) = decoded_path.strip_prefix("/p/") {
        let (token, subpath) = match rest.split_once('/') {
            Some((t, s)) => (t, s),
            None => (rest, ""),
        };

        let mut subpath_clean = normalize_path(subpath);
        if subpath_clean.is_empty() {
            subpath_clean = "index.html".to_string();
        }

        let served = {
            let state = STATE
                .lock()
                .map_err(|_| std::io::Error::other("Lock state fallito"))?;
            state
                .token_to_files
                .get(token)
                .and_then(|files| files.get(&subpath_clean).cloned())
                .map(|file| {
                    let policy = state
                        .token_to_policy
                        .get(token)
                        .copied()
                        .unwrap_or(PreviewPolicy::Lab);
                    (file, policy)
                })
        };

        return match served {
            Some((f, policy)) => {
                send_file_response(&mut stream, &f, is_head, policy, CacheScope::Asset).await
            }
            None => send_404(&mut stream, is_head).await,
        };
    }

    // Qualsiasi altra rotta restituisce 404
    send_404(&mut stream, is_head).await
}

/// Invia risposta HTTP 200 OK con gli header di sicurezza obbligatori.
async fn send_file_response(
    stream: &mut TcpStream,
    file: &LabServedFile,
    is_head: bool,
    policy: PreviewPolicy,
    cache: CacheScope,
) -> Result<(), std::io::Error> {
    let body_bytes = file.content.as_bytes();
    let headers = file_headers(file, policy, cache);

    stream.write_all(headers.as_bytes()).await?;
    if !is_head {
        stream.write_all(body_bytes).await?;
    }
    stream.flush().await?;
    Ok(())
}

/// Intestazioni di una risposta 200: tipo dedotto dal percorso, CSP solo sul
/// documento, cache immutabile per vendor e risorse con hash (PF-Q6).
fn file_headers(file: &LabServedFile, policy: PreviewPolicy, cache: CacheScope) -> String {
    let content_type = if !file.content_type.is_empty() {
        file.content_type.as_str()
    } else if file.path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if file.path.ends_with(".js") || file.path.ends_with(".mjs") {
        "text/javascript; charset=utf-8"
    } else if file.path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if file.path.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if file.path.ends_with(".svg") {
        "image/svg+xml"
    } else {
        "application/octet-stream"
    };

    let is_html = content_type.to_ascii_lowercase().contains("text/html")
        || file.path.ends_with(".html")
        || file.path == "index.html";

    // Un documento resta un documento anche se pubblicato come asset generico.
    let cache = if is_html { CacheScope::Document } else { cache };
    // Una risorsa pubblicata senza hash non e' immutabile nemmeno sotto
    // `/_vendor/` solo se il nome non lo dichiara: la regola e' il nome.
    let cache = match cache {
        CacheScope::Asset if is_hashed_asset(&file.path) => CacheScope::HashedAsset,
        // Immutabile solo cio' che porta versione o hash nel nome (P3 della
        // revisione): un `react.js` del Laboratorio puo' cambiare con Studio.
        CacheScope::Vendor if !is_versioned_asset(&file.path) && !is_hashed_asset(&file.path) => {
            CacheScope::Revalidate
        }
        other => other,
    };

    let mut headers = format!(
        "HTTP/1.1 200 OK\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Cache-Control: {}\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Content-Type: {}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n",
        cache.cache_control(),
        content_type,
        file.content.len()
    );

    if is_html {
        headers.push_str("Content-Security-Policy: ");
        headers.push_str(policy.csp());
        headers.push_str("\r\n");
    }

    headers.push_str("\r\n");
    headers
}

/// Invia risposta 404 Not Found.
async fn send_404(stream: &mut TcpStream, is_head: bool) -> Result<(), std::io::Error> {
    let body = b"Not Found";
    let headers = format!(
        "HTTP/1.1 404 Not Found\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Cache-Control: no-store\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(headers.as_bytes()).await?;
    if !is_head {
        stream.write_all(body).await?;
    }
    stream.flush().await?;
    Ok(())
}

/// Invia risposta 405 Method Not Allowed per metodi diversi da GET e HEAD.
async fn send_405(stream: &mut TcpStream) -> Result<(), std::io::Error> {
    let body = b"Method Not Allowed";
    let headers = format!(
        "HTTP/1.1 405 Method Not Allowed\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Cache-Control: no-store\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Allow: GET, HEAD\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(headers.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.flush().await?;
    Ok(())
}

// --- Comandi Tauri ---

/// Tetto per pubblicazione (D-F3, R-MI-09): la somma dei file pubblicati in
/// una richiesta. Meta' dei 64 MiB di `MAX_BODY` del collegamento, perche' il
/// corpo JSON puo' raddoppiare i byte (escape di virgolette e a capo) e i file
/// restano in memoria nel processo: 16 MiB bastano a un prototipo vero e
/// impediscono a una macchina abbinata (o a un prototipo locale) di riempire
/// la memoria dell'host con una sola pubblicazione.
const MAX_PUBLISH_BYTES: usize = 16 * 1024 * 1024;

/// Somma dei byte di una pubblicazione, contro il tetto (D-F3).
fn check_publish_size(files: &[LabServedFile]) -> Result<(), String> {
    let total: usize = files.iter().map(|file| file.content.len()).sum();
    if total > MAX_PUBLISH_BYTES {
        return Err(crate::tr!(
            format!("Pubblicazione troppo grande: {total} byte, il limite e' {MAX_PUBLISH_BYTES}"),
            format!("Preview too large: {total} bytes, the limit is {MAX_PUBLISH_BYTES}")
        ));
    }
    Ok(())
}

/// Pubblica asset condivisi serviti sotto `/_vendor/<path>`.
#[tauri::command]
pub async fn lab_preview_publish_shared(files: Vec<LabServedFile>) -> Result<(), String> {
    check_publish_size(&files)?;
    ensure_server_started().await?;
    let mut state = STATE.lock().map_err(|e| {
        crate::tr!(
            format!("Lock state anteprima fallito: {}", e),
            format!("Preview state lock failed: {}", e)
        )
    })?;
    for file in files {
        let clean_path = normalize_path(&file.path);
        state.shared_files.insert(clean_path, file);
    }
    Ok(())
}

/// Sostituisce i file pubblicati per `key` e restituisce l'URL della radice.
/// Il token e' stabile per la chiave durante la vita del processo.
async fn publish(
    key: String,
    files: Vec<LabServedFile>,
    policy: PreviewPolicy,
) -> Result<LabPreviewPublishResponse, String> {
    let _span = crate::perf_trace::span("preview", "publish");
    // Il tetto vale anche qui in locale: un prototipo pubblico non deve
    // passare solo perche' non attraversa il collegamento (D-F3).
    check_publish_size(&files)?;
    let port = ensure_server_started().await?;
    let mut state = STATE.lock().map_err(|e| {
        crate::tr!(
            format!("Lock state anteprima fallito: {}", e),
            format!("Preview state lock failed: {}", e)
        )
    })?;

    let token = if let Some(existing_token) = state.key_to_token.get(&key) {
        existing_token.clone()
    } else {
        let new_token = generate_token(&key);
        state.key_to_token.insert(key.clone(), new_token.clone());
        state.token_to_key.insert(new_token.clone(), key.clone());
        new_token
    };

    let mut files_map = HashMap::new();
    for file in files {
        let clean_path = normalize_path(&file.path);
        files_map.insert(clean_path, file);
    }
    state.token_to_files.insert(token.clone(), files_map);
    state.token_to_policy.insert(token.clone(), policy);

    Ok(LabPreviewPublishResponse {
        url: format!("http://127.0.0.1:{}/p/{}/", port, token),
    })
}

/// Pubblica i file di un'anteprima prototipo del Laboratorio associata a `key`.
///
/// Restituisce `{ url }` nella forma `http://127.0.0.1:<porta>/p/<token>/`.
#[tauri::command]
pub async fn lab_preview_publish(
    key: String,
    files: Vec<LabServedFile>,
) -> Result<LabPreviewPublishResponse, String> {
    let _span = crate::perf_trace::span("preview", format!("lab_preview_publish {} file", files.len()));
    publish(key, files, PreviewPolicy::Lab).await
}

/// Pubblica un prototipo `studio_preview` (documento HTML unico).
///
/// Un iframe `srcdoc` eredita la CSP dell'app, che blocca gli script da CDN:
/// servito da loopback il documento ha la propria CSP e la stessa sandbox.
///
/// `legacy` sceglie la CSP del percorso precedente (interruttore
/// `previewPrecompile`): le librerie tornano dai CDN e servono `unpkg.com` e
/// `cdn.tailwindcss.com`.
#[tauri::command]
pub async fn studio_preview_publish(
    key: String,
    html: String,
    legacy: Option<bool>,
) -> Result<LabPreviewPublishResponse, String> {
    let _span = crate::perf_trace::span("preview", format!("studio_preview_publish {} byte", html.len()));
    let file = LabServedFile {
        path: "index.html".to_string(),
        content: html,
        content_type: "text/html; charset=utf-8".to_string(),
    };
    let policy = if legacy.unwrap_or(false) {
        PreviewPolicy::StudioPreviewLegacy
    } else {
        PreviewPolicy::StudioPreview
    };
    publish(key, vec![file], policy).await
}

/// Rimuove la pubblicazione dell'anteprima per `key`.
#[tauri::command]
pub async fn lab_preview_unpublish(key: String) -> Result<(), String> {
    let mut state = STATE.lock().map_err(|e| {
        crate::tr!(
            format!("Lock state anteprima fallito: {}", e),
            format!("Preview state lock failed: {}", e)
        )
    })?;
    if let Some(token) = state.key_to_token.remove(&key) {
        state.token_to_key.remove(&token);
        state.token_to_files.remove(&token);
        state.token_to_policy.remove(&token);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    async fn get(url: &str) -> String {
        let rest = url.strip_prefix("http://").unwrap();
        let (host, path) = rest.split_once('/').unwrap();
        let mut stream = TcpStream::connect(host).await.unwrap();
        let request = format!("GET /{} HTTP/1.1\r\nHost: {}\r\n\r\n", path, host);
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).await.unwrap();
        response
    }

    fn csp_header(response: &str) -> &str {
        response
            .lines()
            .find_map(|line| line.strip_prefix("Content-Security-Policy: "))
            .unwrap_or("")
    }

    /// D-F3 (F11-L5): una pubblicazione oltre il tetto si rifiuta, anche in
    /// locale: i file restano in memoria e il limite non dipende dal fatto
    /// che il corpo abbia attraversato il collegamento.
    #[tokio::test]
    async fn a_publish_over_the_limit_is_refused() {
        let oversize = "x".repeat(MAX_PUBLISH_BYTES + 1);
        let file = LabServedFile {
            path: "index.html".into(),
            content: oversize.clone(),
            content_type: "text/html; charset=utf-8".into(),
        };
        assert!(lab_preview_publish("test:big".into(), vec![file]).await.is_err());
        assert!(studio_preview_publish("test:big".into(), oversize, None).await.is_err());
        let shared = LabServedFile {
            path: "vendor.js".into(),
            content: "x".repeat(MAX_PUBLISH_BYTES + 1),
            content_type: "text/javascript".into(),
        };
        assert!(lab_preview_publish_shared(vec![shared]).await.is_err());
        // Al tetto esatto passa. Si controlla la funzione e non si pubblica: il
        // server e' globale e vive nel runtime del test che lo avvia per primo,
        // quindi un secondo test che lo avviasse lascerebbe agli altri una porta
        // morta.
        let at_limit = LabServedFile {
            path: "index.html".into(),
            content: "x".repeat(MAX_PUBLISH_BYTES),
            content_type: "text/html; charset=utf-8".into(),
        };
        assert!(check_publish_size(&[at_limit]).is_ok());
    }

    #[tokio::test]
    async fn studio_preview_csp_is_self_only_and_legacy_allows_its_cdns() {
        let preview = studio_preview_publish("test:preview".into(), "<p>ok</p>".into(), None)
            .await
            .unwrap();
        let lab_file = LabServedFile {
            path: "index.html".into(),
            content: "<p>lab</p>".into(),
            content_type: String::new(),
        };
        let lab = lab_preview_publish("test:lab".into(), vec![lab_file])
            .await
            .unwrap();

        let preview_response = get(&preview.url).await;
        assert!(preview_response.ends_with("<p>ok</p>"));
        // D-P2: il documento non nomina piu' CDN esterni, solo la propria origine.
        let preview_csp = csp_header(&preview_response).to_string();
        assert!(preview_csp.contains("script-src 'self'"));

        // Interruttore `previewPrecompile`: il percorso precedente resta raggiungibile.
        let legacy = studio_preview_publish("test:preview-legacy".into(), "<p>old</p>".into(), Some(true))
            .await
            .unwrap();
        let legacy_csp = csp_header(&get(&legacy.url).await).to_string();
        assert!(legacy_csp.contains("https://unpkg.com"));
        assert!(legacy_csp.contains("https://cdn.tailwindcss.com"));
        lab_preview_unpublish("test:preview-legacy".into()).await.unwrap();
        // Revisione P1: la politica nuova conserva ogni fonte di quella di
        // prima (prototipi con font, immagini o fogli https continuano a
        // funzionare) e aggiunge solo `'self'`.
        for directive in legacy_csp.split(';').map(str::trim).filter(|d| !d.is_empty()) {
            let mut parts = directive.split_whitespace();
            let name = parts.next().unwrap();
            let current = preview_csp
                .split(';')
                .map(str::trim)
                .find(|d| d.split_whitespace().next() == Some(name))
                .unwrap_or_else(|| panic!("direttiva {name} sparita"));
            for source in parts {
                assert!(
                    current.split_whitespace().any(|s| s == source),
                    "{name} ha perso {source}"
                );
            }
        }

        let lab_csp = csp_header(&get(&lab.url).await).to_string();
        assert!(lab_csp.contains("https://esm.sh"));
        assert!(!lab_csp.contains("unpkg.com"));

        // Chiudere l'anteprima deve togliere il documento dal server, non solo dalla vista.
        lab_preview_unpublish("test:preview".into()).await.unwrap();
        assert!(get(&preview.url).await.starts_with("HTTP/1.1 404"));
    }

    fn cache_header(headers: &str) -> &str {
        headers
            .lines()
            .find_map(|line| line.strip_prefix("Cache-Control: "))
            .unwrap_or("")
    }

    fn served(path: &str) -> LabServedFile {
        LabServedFile {
            path: path.to_string(),
            content: "x".to_string(),
            content_type: String::new(),
        }
    }

    /// PERF-012, PF-Q6: il documento non si mette mai in cache, le librerie
    /// locali e le risorse con hash nel nome si tengono per sempre.
    #[test]
    fn vendor_and_hashed_assets_are_cached_forever_but_documents_are_not() {
        let vendor = file_headers(&served("react-18.3.1.min.js"), PreviewPolicy::Lab, CacheScope::Vendor);
        assert_eq!(cache_header(&vendor), "public, max-age=31536000, immutable");
        // Senza versione nel nome si rivalida: un aggiornamento di Studio
        // non deve servire la libreria vecchia dalla cache.
        let unversioned = file_headers(&served("react.js"), PreviewPolicy::Lab, CacheScope::Vendor);
        assert_eq!(cache_header(&unversioned), "no-cache");

        let hashed = file_headers(
            &served("app.1a2b3c4d.js"),
            PreviewPolicy::Lab,
            CacheScope::Asset,
        );
        assert_eq!(cache_header(&hashed), "public, max-age=31536000, immutable");

        let plain = file_headers(&served("app.js"), PreviewPolicy::Lab, CacheScope::Asset);
        assert_eq!(cache_header(&plain), "no-store");

        let document = file_headers(&served("index.html"), PreviewPolicy::StudioPreview, CacheScope::Asset);
        assert_eq!(cache_header(&document), "no-store");
        assert!(document.contains("Content-Security-Policy: "));
        // La CSP non accompagna le risorse: solo il documento ne ha bisogno.
        assert!(!hashed.contains("Content-Security-Policy"));
    }

    /// PERF: la regola e' nel nome del file. Un `app.js` senza hash non e'
    /// immutabile; un `index.html` e' un documento anche sotto `/_vendor/`.
    #[test]
    fn hashed_names_are_recognised() {
        assert!(is_hashed_asset("app.1a2b3c4d.js"));
        assert!(is_hashed_asset("/assets/main-1a2b3c4d.js"));
        assert!(is_hashed_asset("chunk_0011aabb.css"));
        assert!(!is_hashed_asset("index.html"));
        assert!(is_versioned_asset("tailwind-3.4.17.js"));
        assert!(is_versioned_asset("html-to-image-1.11.13.js"));
        assert!(!is_versioned_asset("react-dom-client.js"));
        assert!(!is_hashed_asset("app.js"));
        assert!(!is_hashed_asset("react.production.min.js"));
        assert!(!is_hashed_asset("app.1a2b.js"));
    }
}
