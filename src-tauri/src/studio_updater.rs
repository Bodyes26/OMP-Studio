use futures_util::StreamExt;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, State};

const GITHUB_REPO: &str = "Bodyes26/OMP-Studio";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StudioReleaseAsset {
    pub name: String,
    pub size: u64,
    pub download_url: String,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StudioUpdateChannel {
    Stable,
    Nightly,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StudioUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub tag_name: String,
    pub release_name: String,
    pub release_notes: String,
    pub published_at: Option<String>,
    pub html_url: String,
    pub has_update: bool,
    pub asset: Option<StudioReleaseAsset>,
    pub release_channel: StudioUpdateChannel,
    pub ahead_of_channel: bool,
    /// Commit o tag da cui leggere il changelog di questa versione (AGG-003).
    #[serde(default)]
    pub source_ref: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StudioDownloadProgress {
    pub status: String, // "downloading" | "finished" | "error" | "cancelled"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percentage: f64,
    pub speed_bytes_per_sec: u64,
    pub error: Option<String>,
    /// Operazione che ha prodotto l'evento (S11-U1): chi aspetta il proprio
    /// pacchetto ignora il progresso di un'altra richiesta.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation_id: Option<String>,
}

impl StudioDownloadProgress {
    fn new(
        operation_id: &str,
        status: &str,
        downloaded_bytes: u64,
        total_bytes: u64,
        speed_bytes_per_sec: u64,
        error: Option<String>,
    ) -> Self {
        let percentage = if total_bytes > 0 {
            ((downloaded_bytes as f64 / total_bytes as f64) * 100.0).min(100.0)
        } else {
            0.0
        };
        Self {
            status: status.to_string(),
            downloaded_bytes,
            total_bytes,
            percentage,
            speed_bytes_per_sec,
            error,
            operation_id: Some(operation_id.to_string()),
        }
    }
}

/// Emette il progresso del download per la sola operazione che lo ha chiesto.
fn emit_download_progress(
    app: &AppHandle,
    operation_id: &str,
    status: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    speed_bytes_per_sec: u64,
    error: Option<String>,
) {
    if status == "downloading" {
        note_remote_progress(&mut REMOTE_UPDATE.lock(), operation_id, downloaded_bytes, total_bytes);
    }
    let _ = app.emit(
        "studio_update_progress",
        StudioDownloadProgress::new(
            operation_id,
            status,
            downloaded_bytes,
            total_bytes,
            speed_bytes_per_sec,
            error,
        ),
    );
}

// GitHub API Models
#[derive(Debug, Clone, Deserialize)]
pub struct GithubAsset {
    pub name: String,
    pub size: u64,
    pub browser_download_url: String,
    /// Endpoint API dell'asset (`releases/assets/{id}`): indirizza il file per id,
    /// senza passare dalla cache legata al nome del tag.
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub digest: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct GithubRelease {
    pub id: u64,
    pub tag_name: String,
    pub name: Option<String>,
    pub body: Option<String>,
    pub published_at: Option<String>,
    pub html_url: String,
    pub prerelease: bool,
    pub draft: bool,
    pub assets: Vec<GithubAsset>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NightlyManifest {
    pub version: String,
    #[serde(default)]
    pub commit: Option<String>,
    pub published_at: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub digest: Option<String>,
    #[serde(default)]
    pub checksums: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub assets: std::collections::HashMap<String, String>,
}

pub struct StudioReleaseCandidate {
    pub release: GithubRelease,
    pub version: String,
    pub channel: StudioUpdateChannel,
    pub published_at: Option<String>,
    pub manifest_checksums: std::collections::HashMap<String, String>,
    pub manifest_sha256: Option<String>,
    pub source_ref: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedInstaller {
    pub path: PathBuf,
    pub sha256: String,
    /// Operazione che ha verificato il pacchetto (S11-U1): l'installazione
    /// accetta solo il pacchetto della propria richiesta.
    pub operation_id: String,
}

/// Da dove e' partita un'operazione di aggiornamento.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateOperationOrigin {
    /// Download chiesto dalla finestra di questa macchina.
    Local,
    /// Aggiornamento chiesto da un'altra macchina (R-MI-38).
    Remote,
}

/// L'aggiornamento che possiede questa macchina (S11-U1): richiesta, versione,
/// pacchetto verificato, eventi e installazione condividono `id`. Una sola
/// operazione alla volta, in attesa o in corso.
#[derive(Debug, Clone)]
pub struct UpdateOperation {
    pub id: String,
    pub origin: UpdateOperationOrigin,
    pub version: Option<String>,
    /// Ultimo segno di vita di chi segue l'operazione: un'attesa lunga con lo
    /// stesso lavoro attivo non la fa scadere, un silenzio di
    /// `UPDATE_OPERATION_STALE` si'.
    pub touched_at: Instant,
    /// File finale in preparazione: serve ad annullare anche il `.downloading`.
    pub target_path: Option<PathBuf>,
}

pub struct StudioUpdaterState {
    pub is_downloading: Arc<AtomicBool>,
    pub cancel_flag: Arc<AtomicBool>,
    /// Operazione in corso su questa macchina. Un solo slot: un download
    /// locale o remoto successivo non sostituisce un pacchetto in attesa.
    pub active_update: Arc<Mutex<Option<UpdateOperation>>>,
    /// Pacchetto verificato. Porta con se' l'operazione che lo ha verificato:
    /// l'installazione accetta solo il pacchetto della propria richiesta.
    pub verified_installer: Arc<Mutex<Option<VerifiedInstaller>>>,
    pub current_target_path: Arc<Mutex<Option<PathBuf>>>,
    /// Hash verificato per URL di download (RV-U1): un solo campo globale
    /// veniva sovrascritto da ogni `check_studio_update`, compreso quello che
    /// un'altra macchina chiede per una versione diversa, e il download
    /// locale veniva poi rifiutato per «discrepanza di checksum».
    pub expected_sha256: Arc<Mutex<std::collections::HashMap<String, String>>>,
    /// Installazione in corso: due avvii paralleli lavorerebbero sullo stesso
    /// staging e sullo stesso bundle (S8-05).
    installing: Arc<AtomicBool>,
}

/// Rilascia il segnaposto anche quando l'installazione fallisce o esce presto.
pub struct InstallGuard {
    flag: Arc<AtomicBool>,
}

impl Drop for InstallGuard {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::SeqCst);
    }
}

impl StudioUpdaterState {
    pub fn new() -> Self {
        Self {
            is_downloading: Arc::new(AtomicBool::new(false)),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            active_update: Arc::new(Mutex::new(None)),
            verified_installer: Arc::new(Mutex::new(None)),
            current_target_path: Arc::new(Mutex::new(None)),
            expected_sha256: Arc::new(Mutex::new(std::collections::HashMap::new())),
            installing: Arc::new(AtomicBool::new(false)),
        }
    }

    /// `Some` se questa chiamata e' l'unica a installare; `None` se un'altra
    /// e' gia' in corso.
    fn install_guard(&self) -> Option<InstallGuard> {
        self.installing
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| InstallGuard {
                flag: self.installing.clone(),
            })
    }
}

/// Restituisce la versione corrente dell'applicazione Studio definita nel package.
#[tauri::command]
pub async fn get_studio_version() -> Result<String, String> {
    Ok(env!("CARGO_PKG_VERSION").to_string())
}

/// Normalizza una stringa di versione rimuovendo prefissi come 'v' o 'V' e spazi.
pub fn normalize_version(v: &str) -> &str {
    v.trim().trim_start_matches(['v', 'V']).trim()
}

/// Estrae e normalizza una stringa SHA256 hex a 64 caratteri da vari formati (es. "sha256:<hex>").
pub fn parse_sha256_digest(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let hex_part = if let Some(stripped) = trimmed.strip_prefix("sha256:") {
        stripped.trim()
    } else if let Some(stripped) = trimmed.strip_prefix("SHA256:") {
        stripped.trim()
    } else {
        trimmed
    };

    if hex_part.len() == 64 && hex_part.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(hex_part.to_ascii_lowercase())
    } else {
        None
    }
}

/// Estrae il checksum SHA256 per un file specifico da un file di checksum (es. SHA256SUMS).
pub fn extract_hash_from_checksum_file(content: &str, target_filename: &str) -> Option<String> {
    let clean_target = target_filename
        .trim()
        .trim_start_matches('*')
        .trim_start_matches("./");
    let mut single_line_hash: Option<String> = None;
    let mut line_count = 0;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        line_count += 1;
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() >= 2 {
            let file_part = parts[1].trim_start_matches('*').trim_start_matches("./");
            if file_part.eq_ignore_ascii_case(clean_target)
                || file_part
                    .replace(' ', ".")
                    .eq_ignore_ascii_case(&clean_target.replace(' ', "."))
            {
                if let Some(h) = parse_sha256_digest(parts[0]) {
                    return Some(h);
                }
            }
        } else if parts.len() == 1 {
            if let Some(h) = parse_sha256_digest(parts[0]) {
                single_line_hash = Some(h);
            }
        }
    }

    // Un file checksum a riga singola (senza nome file) e' valido solo se l'intero file
    // contiene un unico hash, come tipico dei file compagni <asset>.sha256.
    if line_count == 1 {
        return single_line_hash;
    }

    None
}

/// Verifica se l'URL di download e' sicuro e proviene dai server ufficiali di GitHub / releases.
pub fn is_trusted_download_url(url: &str) -> bool {
    let parsed = match reqwest::Url::parse(url) {
        Ok(u) => u,
        Err(_) => return false,
    };

    if parsed.scheme() != "https" {
        return false;
    }

    let host = match parsed.host_str() {
        Some(h) => h.to_lowercase(),
        None => return false,
    };

    if host == "github.com" {
        let expected_prefix = format!("/{}/releases/download/", GITHUB_REPO).to_lowercase();
        return parsed.path().to_lowercase().starts_with(&expected_prefix);
    }

    if host == "api.github.com" {
        let expected_prefix = format!("/repos/{}/releases/assets/", GITHUB_REPO).to_lowercase();
        return parsed.path().to_lowercase().starts_with(&expected_prefix);
    }

    host == "objects.githubusercontent.com" || host.ends_with(".githubusercontent.com")
}

/// Valida e ripulisce il nome file dell'installer evitando path traversal ed estensioni non ammesse.
pub fn sanitize_installer_filename(raw_name: &str) -> Result<String, String> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return Err(crate::tr!("Nome file installer vuoto", "Installer file name is empty").to_string());
    }

    // Rifiuta qualsiasi separatore di percorso o sequenza di navigazione nel nome fornito
    if trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains(':')
    {
        return Err(crate::tr!(
            "Path traversal o caratteri di percorso rilevati nel nome file",
            "Path traversal or path characters detected in the file name"
        )
        .to_string());
    }

    let path = Path::new(trimmed);
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| {
            crate::tr!(
                "Nome file installer non valido",
                "Invalid installer file name"
            )
            .to_string()
        })?;

    if file_name != trimmed {
        return Err(crate::tr!(
            "Il nome file contiene componenti di percorso non ammessi",
            "The file name contains disallowed path components"
        )
        .to_string());
    }

    if !file_name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
    {
        return Err(crate::tr!(
            "Caratteri non validi o pericolosi nel nome file installer",
            "Invalid or unsafe characters in the installer file name"
        )
        .to_string());
    }

    let lower = file_name.to_lowercase();
    let has_valid_ext = lower.ends_with(".exe")
        || lower.ends_with(".msi")
        || lower.ends_with(".dmg")
        || lower.ends_with(".appimage")
        || lower.ends_with(".deb")
        || lower.ends_with(".tar.gz")
        || lower.ends_with(".zip");

    if !has_valid_ext {
        return Err(crate::tr!(
            "Estensione file installer non supportata o non sicura",
            "Unsupported or unsafe installer file extension"
        )
        .to_string());
    }

    Ok(file_name.to_string())
}

/// Restituisce la cartella temporanea dedicata agli update e la crea se necessario.
pub fn get_safe_temp_updates_dir() -> Result<PathBuf, String> {
    let temp_dir = std::env::temp_dir().join("omp-studio-updates");
    if !temp_dir.exists() {
        std::fs::create_dir_all(&temp_dir).map_err(|e| {
            crate::tr!(
                format!("Impossibile creare cartella temporanea: {}", e),
                format!("Could not create the temporary folder: {}", e)
            )
        })?;
    }
    Ok(temp_dir)
}

/// Nomi dei file da eliminare dalla cartella degli update dopo un download
/// riuscito. Restano solo l'installer appena scaricato e uno precedente, per
/// poter tornare indietro: quello della versione in uso se c'e', altrimenti il
/// piu' recente. Senza questo la cartella cresce di un installer a ogni nightly.
fn installers_to_prune(
    files: &[(String, SystemTime)],
    keep: &str,
    current_version: &str,
) -> Vec<String> {
    let others: Vec<&(String, SystemTime)> =
        files.iter().filter(|(name, _)| name != keep).collect();
    let current_marker = format!("_{}_", current_version);
    let previous = others
        .iter()
        .find(|(name, _)| name.contains(&current_marker))
        .or_else(|| others.iter().max_by_key(|(_, modified)| *modified))
        .map(|(name, _)| name.as_str());
    others
        .iter()
        .map(|(name, _)| name)
        .filter(|name| Some(name.as_str()) != previous)
        .cloned()
        .collect()
}

/// Applica `installers_to_prune` alla cartella degli update. Tocca solo i
/// file: la sottocartella di lavoro dell'installazione macOS resta.
fn prune_old_installers(dir: &Path, keep: &Path) {
    let Some(keep_name) = keep.file_name().and_then(|n| n.to_str()) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let files: Vec<(String, SystemTime)> = entries
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let meta = entry.metadata().ok()?;
            if !meta.is_file() {
                return None;
            }
            Some((entry.file_name().into_string().ok()?, meta.modified().ok()?))
        })
        .collect();
    for name in installers_to_prune(&files, keep_name, env!("CARGO_PKG_VERSION")) {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

/// Calcola l'hash SHA256 di un file su disco in modo sicuro con buffer.
pub fn compute_file_sha256<P: AsRef<Path>>(path: P) -> Result<String, std::io::Error> {
    use std::io::Read;

    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];

    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }

    Ok(format!("{:x}", hasher.finalize()))
}

fn github_asset_to_release_asset(a: &GithubAsset) -> StudioReleaseAsset {
    StudioReleaseAsset {
        name: a.name.clone(),
        size: a.size,
        // L'URL per id evita `releases/download/<tag>/`, che dopo una nuova
        // pubblicazione della nightly puo' rispondere 504 per ore.
        download_url: if a.url.is_empty() {
            a.browser_download_url.clone()
        } else {
            a.url.clone()
        },
        sha256: a.digest.as_deref().and_then(parse_sha256_digest),
    }
}

/// Seleziona l'asset piu' adatto per il sistema operativo e l'architettura correnti.
fn pick_best_asset_for(assets: &[GithubAsset], os: &str, arch: &str) -> Option<StudioReleaseAsset> {
    if assets.is_empty() {
        return None;
    }

    // Windows
    if os == "windows" {
        // Priorita 1: installer nsis exe (es. *setup.exe, *Setup.exe)
        if let Some(a) = assets.iter().find(|a| {
            let lower = a.name.to_lowercase();
            lower.ends_with(".exe") && (lower.contains("setup") || lower.contains("installer"))
        }) {
            return Some(github_asset_to_release_asset(a));
        }

        // Priorita 2: file .msi
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".msi"))
        {
            return Some(github_asset_to_release_asset(a));
        }

        // Priorita 3: qualsiasi .exe
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".exe"))
        {
            return Some(github_asset_to_release_asset(a));
        }

        // Priorita 4: file .zip per windows
        if let Some(a) = assets.iter().find(|a| {
            let lower = a.name.to_lowercase();
            lower.ends_with(".zip")
                && (lower.contains("win") || lower.contains("x64") || lower.contains("x86"))
        }) {
            return Some(github_asset_to_release_asset(a));
        }
    }

    // macOS
    if os == "macos" {
        // Cerca prima architettura specifica (aarch64 / arm64 o x64 / x86_64)
        let is_arm = arch.contains("aarch64") || arch.contains("arm");
        if let Some(a) = assets.iter().find(|a| {
            let lower = a.name.to_lowercase();
            lower.ends_with(".dmg")
                && (if is_arm {
                    lower.contains("aarch64") || lower.contains("arm64")
                } else {
                    lower.contains("x64") || lower.contains("x86_64")
                })
        }) {
            return Some(github_asset_to_release_asset(a));
        }

        // Qualsiasi .dmg
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".dmg"))
        {
            return Some(github_asset_to_release_asset(a));
        }

        // File .app.tar.gz o .tar.gz per macOS
        if let Some(a) = assets.iter().find(|a| {
            let lower = a.name.to_lowercase();
            (lower.ends_with(".app.tar.gz")
                || lower.ends_with(".tar.gz")
                || lower.ends_with(".zip"))
                && lower.contains("mac")
        }) {
            return Some(github_asset_to_release_asset(a));
        }
    }

    // Linux
    if os == "linux" {
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".appimage"))
        {
            return Some(github_asset_to_release_asset(a));
        }
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".deb"))
        {
            return Some(github_asset_to_release_asset(a));
        }
    }

    // Nessun fallback cross-platform: un pacchetto di un altro OS non e' installabile.
    None
}

/// Restringe la scelta agli asset della versione annunciata prima di applicare le
/// priorita' per sistema operativo: una release puo' conservare installer di build
/// precedenti (asset nightly non ancora rimossi) e sceglierne uno significherebbe
/// installare silenziosamente una build piu' vecchia di quella dichiarata.
/// Il ripiego sugli altri installer vale solo per lo stabile: nella nightly gli
/// installer delle build precedenti vengono cancellati a ogni pubblicazione, e
/// sceglierne uno portava a un download in 404.
fn pick_versioned_asset_for(
    assets: &[GithubAsset],
    version: &str,
    channel: StudioUpdateChannel,
    os: &str,
    arch: &str,
) -> Option<StudioReleaseAsset> {
    let scoped: Vec<GithubAsset> = assets
        .iter()
        .filter(|a| a.name.contains(version))
        .cloned()
        .collect();

    if !scoped.is_empty() {
        if let Some(found) = pick_best_asset_for(&scoped, os, arch) {
            return Some(found);
        }
    }

    if channel == StudioUpdateChannel::Nightly {
        return None;
    }
    pick_best_asset_for(assets, os, arch)
}

fn pick_versioned_asset(
    assets: &[GithubAsset],
    version: &str,
    channel: StudioUpdateChannel,
) -> Option<StudioReleaseAsset> {
    pick_versioned_asset_for(
        assets,
        version,
        channel,
        std::env::consts::OS,
        std::env::consts::ARCH,
    )
}

const ACCEPT_JSON: &str = "application/vnd.github.v3+json";
/// L'endpoint API di un asset restituisce il file solo con questo Accept.
const ACCEPT_FILE: &str = "application/octet-stream";

/// Richieste a GitHub con l'accesso gia' configurato in Studio. Senza, l'API
/// concede 60 richieste l'ora per indirizzo IP, condivise da tutti i computer
/// della stessa rete: finite quelle risponde 403 (AGG-016).
struct GithubClient {
    http: reqwest::Client,
    token: Option<String>,
}

impl GithubClient {
    async fn new(timeout_secs: u64) -> reqwest::Result<Self> {
        Ok(Self {
            http: http_client(timeout_secs)?,
            token: crate::github::auth::api_credential().await,
        })
    }

    async fn get(&self, url: &str, accept: &str) -> reqwest::Result<reqwest::Response> {
        let request = || {
            self.http
                .get(url)
                .header("User-Agent", concat!("omp-studio-app/", env!("CARGO_PKG_VERSION")))
                .header("Accept", accept)
                .header("Cache-Control", "no-cache, no-store, must-revalidate")
                .header("Pragma", "no-cache")
        };
        if let Some(token) = self.token.as_deref().filter(|_| is_github_api(url)) {
            let response = request().bearer_auth(token).send().await?;
            // Un token scaduto o limitato non deve impedire di leggere una
            // release pubblica.
            if !matches!(response.status().as_u16(), 401 | 403) {
                return Ok(response);
            }
        }
        request().send().await
    }
}

/// Il token va solo all'API, mai agli altri host da cui si scaricano file.
fn is_github_api(url: &str) -> bool {
    reqwest::Url::parse(url)
        .is_ok_and(|url| url.scheme() == "https" && url.host_str() == Some("api.github.com"))
}

/// Messaggio per la quota di richieste esaurita, con l'ora in cui riprovare.
/// `None` se la risposta e' un errore diverso.
fn rate_limit_message(response: &reqwest::Response) -> Option<String> {
    let reset = rate_limit_reset(response.status().as_u16(), response.headers())?;
    let time = reset.with_timezone(&chrono::Local).format("%H:%M");
    Some(crate::tr!(
        format!("GitHub ha raggiunto il limite di richieste da questa rete. Riprova dopo le {time}, oppure collega GitHub nelle Impostazioni."),
        format!("GitHub reached its request limit for this network. Try again after {time}, or connect GitHub in Settings.")
    ))
}

fn rate_limit_reset(
    status: u16,
    headers: &reqwest::header::HeaderMap,
) -> Option<chrono::DateTime<chrono::Utc>> {
    let header = |name: &str| headers.get(name)?.to_str().ok()?.parse::<i64>().ok();
    if !matches!(status, 403 | 429) || header("x-ratelimit-remaining") != Some(0) {
        return None;
    }
    chrono::DateTime::from_timestamp(header("x-ratelimit-reset")?, 0)
}

async fn fetch_latest_stable_release(
    client: &GithubClient,
) -> Result<Option<GithubRelease>, String> {
    let url = format!(
        "https://api.github.com/repos/{}/releases/latest",
        GITHUB_REPO
    );
    let response = client.get(&url, ACCEPT_JSON)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile contattare GitHub per la verifica: {}", e),
                format!("Could not reach GitHub for the check: {}", e)
            )
        })?;

    if response.status().is_success() {
        return response
            .json::<GithubRelease>()
            .await
            .map(Some)
            .map_err(|e| {
                crate::tr!(
                    format!("Errore nel parsing della release da GitHub: {}", e),
                    format!("Error parsing the release from GitHub: {}", e)
                )
            });
    }

    if response.status().as_u16() != 404 {
        return Err(rate_limit_message(&response).unwrap_or_else(|| crate::tr!(
            format!("GitHub API ha risposto con errore HTTP {}", response.status()),
            format!("GitHub API answered with HTTP error {}", response.status())
        )));
    }

    // Se non esiste una "latest", la lista resta il fallback. Le prerelease
    // non devono mai entrare nel canale stabile.
    let list_url = format!("https://api.github.com/repos/{}/releases", GITHUB_REPO);
    let list_response = client.get(&list_url, ACCEPT_JSON)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Errore nella connessione a GitHub: {}", e),
                format!("Error connecting to GitHub: {}", e)
            )
        })?;

    if !list_response.status().is_success() {
        return Err(rate_limit_message(&list_response).unwrap_or_else(|| crate::tr!(
            format!("GitHub API ha risposto con codice {}", list_response.status()),
            format!("GitHub API answered with code {}", list_response.status())
        )));
    }

    let releases = list_response
        .json::<Vec<GithubRelease>>()
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Errore nel parsing dell'elenco releases: {}", e),
                format!("Error parsing the releases list: {}", e)
            )
        })?;

    Ok(releases
        .into_iter()
        .find(|release| !release.draft && !release.prerelease))
}

async fn fetch_nightly_release(
    client: &GithubClient,
) -> Result<Option<StudioReleaseCandidate>, String> {
    let url = format!(
        "https://api.github.com/repos/{}/releases/tags/nightly",
        GITHUB_REPO
    );
    let response = client.get(&url, ACCEPT_JSON)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile contattare GitHub per la nightly: {}", e),
                format!("Could not reach GitHub for the nightly build: {}", e)
            )
        })?;

    if response.status().as_u16() == 404 {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(rate_limit_message(&response).unwrap_or_else(|| crate::tr!(
            format!(
                "GitHub API ha risposto con errore HTTP {} per il canale nightly",
                response.status()
            ),
            format!(
                "GitHub API answered with HTTP error {} for the nightly channel",
                response.status()
            )
        )));
    }

    let listed = response.json::<GithubRelease>().await.map_err(|e| {
        crate::tr!(
            format!("Errore nel parsing della release nightly: {}", e),
            format!("Error parsing the nightly release: {}", e)
        )
    })?;
    if listed.draft {
        return Ok(None);
    }
    if !listed.prerelease {
        return Err(crate::tr!(
            "La release nightly non e' marcata come prerelease",
            "The nightly release is not marked as a prerelease"
        )
        .to_string());
    }

    // `releases/tags/nightly` risponde con una copia in cache degli asset che
    // resta indietro anche di decine di minuti dopo una pubblicazione: elenca
    // installer gia' cancellati (download in 404) oppure nessun asset. La
    // stessa release letta per id e' aggiornata.
    let fresh_url = format!(
        "https://api.github.com/repos/{}/releases/{}",
        GITHUB_REPO, listed.id
    );
    let fresh_response = client.get(&fresh_url, ACCEPT_JSON)
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile contattare GitHub per la nightly: {}", e),
                format!("Could not reach GitHub for the nightly build: {}", e)
            )
        })?;
    if !fresh_response.status().is_success() {
        return Err(rate_limit_message(&fresh_response).unwrap_or_else(|| crate::tr!(
            format!(
                "GitHub API ha risposto con errore HTTP {} per la release nightly",
                fresh_response.status()
            ),
            format!(
                "GitHub API answered with HTTP error {} for the nightly release",
                fresh_response.status()
            )
        )));
    }
    let release = fresh_response.json::<GithubRelease>().await.map_err(|e| {
        crate::tr!(
            format!("Errore nel parsing della release nightly: {}", e),
            format!("Error parsing the nightly release: {}", e)
        )
    })?;

    let manifest_asset = release
        .assets
        .iter()
        .find(|asset| asset.name.eq_ignore_ascii_case("nightly.json"))
        .ok_or_else(|| {
            crate::tr!(
                "La release nightly non contiene nightly.json",
                "The nightly release does not contain nightly.json"
            )
            .to_string()
        })?;
    // Anche `releases/download/nightly/nightly.json` passa da una cache legata
    // al tag e puo' servire il manifest di una build precedente: il manifest
    // si scarica per id dall'API.
    let manifest_url = if manifest_asset.url.is_empty() {
        &manifest_asset.browser_download_url
    } else {
        &manifest_asset.url
    };
    let manifest_response = client.get(manifest_url, ACCEPT_FILE).await
    .map_err(|e| {
        crate::tr!(
            format!("Impossibile scaricare il manifest nightly: {}", e),
            format!("Could not download the nightly manifest: {}", e)
        )
    })?;

    if !manifest_response.status().is_success() {
        return Err(rate_limit_message(&manifest_response).unwrap_or_else(|| crate::tr!(
            format!(
                "Download del manifest nightly fallito con HTTP {}",
                manifest_response.status()
            ),
            format!(
                "Nightly manifest download failed with HTTP {}",
                manifest_response.status()
            )
        )));
    }

    let manifest = manifest_response.json::<NightlyManifest>().await.map_err(|e| {
        crate::tr!(
            format!("Manifest nightly non valido: {}", e),
            format!("Invalid nightly manifest: {}", e)
        )
    })?;
    let version = normalize_version(&manifest.version).to_string();
    let parsed_version = semver::Version::parse(&version).map_err(|e| {
        crate::tr!(
            format!("Versione nightly non valida '{}': {}", version, e),
            format!("Invalid nightly version '{}': {}", version, e)
        )
    })?;
    if parsed_version.pre.is_empty() {
        return Err(crate::tr!(
            format!(
                "La versione nightly '{}' non contiene un identificatore prerelease",
                version
            ),
            format!(
                "The nightly version '{}' has no prerelease identifier",
                version
            )
        ));
    }

    let mut checksums = manifest.checksums.clone();
    for (k, v) in &manifest.assets {
        checksums.entry(k.clone()).or_insert_with(|| v.clone());
    }
    let manifest_sha256 = manifest
        .digest
        .as_deref()
        .or(manifest.sha256.as_deref())
        .and_then(parse_sha256_digest);
    let published_at = manifest
        .published_at
        .or_else(|| release.published_at.clone());
    Ok(Some(StudioReleaseCandidate {
        release,
        version,
        channel: StudioUpdateChannel::Nightly,
        published_at,
        manifest_checksums: checksums,
        manifest_sha256,
        source_ref: manifest.commit,
    }))
}

/// Indirizzo del changelog di una versione. Il riferimento arriva dal manifest
/// o dalla release: si accettano solo commit interi e tag di versione, cosi'
/// nessun valore puo' cambiare repository o percorso.
fn changelog_url(product: &str, reference: &str, english: bool) -> Option<String> {
    let is_commit = reference.len() == 40 && reference.bytes().all(|b| b.is_ascii_hexdigit());
    let is_tag = reference
        .strip_prefix('v')
        .is_some_and(|version| semver::Version::parse(version).is_ok());
    if !is_commit && !is_tag {
        return None;
    }
    match product {
        "studio" => {
            let file = if english { "CHANGELOG.en.md" } else { "CHANGELOG.md" };
            Some(format!("https://raw.githubusercontent.com/{GITHUB_REPO}/{reference}/{file}"))
        }
        "omp" => Some(format!(
            "https://raw.githubusercontent.com/can1357/oh-my-pi/{reference}/packages/coding-agent/CHANGELOG.md"
        )),
        _ => None,
    }
}

fn http_client(timeout_secs: u64) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder().timeout(Duration::from_secs(timeout_secs)).build()
}

/// Changelog di una versione non ancora installata, per mostrarne le novita'
/// prima dell'aggiornamento (AGG-003). Un errore non blocca nulla: la finestra
/// resta senza elenco.
#[tauri::command]
pub async fn fetch_update_changelog(product: String, reference: String, english: bool) -> Result<String, String> {
    let url = changelog_url(&product, &reference, english).ok_or_else(|| "invalid reference".to_string())?;
    let client = http_client(12).map_err(|error| error.to_string())?;
    let response = client.get(url).send().await.and_then(|r| r.error_for_status()).map_err(|error| error.to_string())?;
    response.text().await.map_err(|error| error.to_string())
}

/// Versione pronta per il confronto (AGG-011). Le `X.Y.0-nightly.N` dello
/// schema precedente vengono dopo la stabile `X.(Y-1).0` e prima delle
/// `X.(Y-1).1-nightly.N` che le sostituiscono: per semver sarebbero piu' nuove
/// e chi le ha installate non riceverebbe piu' aggiornamenti.
fn ordered_version(version: &str) -> Option<semver::Version> {
    let mut version = semver::Version::parse(normalize_version(version)).ok()?;
    if version.patch == 0 && version.minor > 0 {
        let legacy = version.pre.as_str().strip_prefix("nightly.")
            .map(|number| semver::Prerelease::new(&format!("nightly.0.{number}")));
        if let Some(pre) = legacy {
            version.pre = pre.ok()?;
            version.minor -= 1;
            version.patch = 1;
        }
    }
    Some(version)
}

fn compare_versions(left: &str, right: &str) -> Option<std::cmp::Ordering> {
    Some(ordered_version(left)?.cmp(&ordered_version(right)?))
}

/// Una versione inferiore non e' mai un aggiornamento, nemmeno se la chiede
/// un'altra macchina (AGG-015). Senza un ordine decide la sola differenza.
fn is_update(candidate: &str, current: &str) -> bool {
    match compare_versions(candidate, current) {
        Some(relation) => relation == std::cmp::Ordering::Greater,
        None => candidate != normalize_version(current),
    }
}

fn no_release_info(current_version: &str, channel: StudioUpdateChannel) -> StudioUpdateInfo {
    StudioUpdateInfo {
        current_version: current_version.to_string(),
        latest_version: current_version.to_string(),
        tag_name: format!("v{}", current_version),
        release_name: crate::tr!(
            "Nessuna release trovata",
            "No release found"
        )
        .to_string(),
        release_notes: String::new(),
        published_at: None,
        html_url: format!("https://github.com/{}/releases", GITHUB_REPO),
        has_update: false,
        asset: None,
        release_channel: channel,
        ahead_of_channel: false,
        source_ref: None,
    }
}

/// Hash di `file_name` nel file di checksum pubblicato con la release, se si legge.
async fn published_hash(
    client: &GithubClient,
    checksums: &GithubAsset,
    file_name: &str,
) -> Option<String> {
    let response = client.get(&checksums.browser_download_url, ACCEPT_FILE)
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    extract_hash_from_checksum_file(&response.text().await.ok()?, file_name)
}

/// Tenta di risolvere il checksum SHA256 per l'asset selezionato consultando manifest o file compagni.
async fn resolve_asset_sha256(
    client: &GithubClient,
    asset: &mut StudioReleaseAsset,
    all_assets: &[GithubAsset],
    manifest_checksums: &std::collections::HashMap<String, String>,
    manifest_sha256: Option<&str>,
) {
    if asset.sha256.is_some() {
        return;
    }

    let clean_name = asset.name.trim();
    let dotted_name = clean_name.replace(' ', ".");

    // 1. Cerca nella mappa checksum del manifest (nightly.json)
    for (k, v) in manifest_checksums {
        let k_clean = k.trim().trim_start_matches('*').trim_start_matches("./");
        let k_dotted = k_clean.replace(' ', ".");
        if k_clean.eq_ignore_ascii_case(clean_name) || k_dotted.eq_ignore_ascii_case(&dotted_name) {
            if let Some(h) = parse_sha256_digest(v) {
                asset.sha256 = Some(h);
                return;
            }
        }
    }

    // 2. Cerca file compagno con estensione .sha256 o .sha256sum
    let companion_name = format!("{}.sha256", clean_name);
    let companion_name_alt = format!("{}.sha256sum", clean_name);
    if let Some(companion) = all_assets.iter().find(|a| {
        a.name.eq_ignore_ascii_case(&companion_name)
            || a.name.eq_ignore_ascii_case(&companion_name_alt)
    }) {
        asset.sha256 = published_hash(client, companion, clean_name).await;
        if asset.sha256.is_some() {
            return;
        }
    }

    // 3. Cerca manifest globale SHA256SUMS / checksums.txt
    if let Some(sums_asset) = all_assets.iter().find(|a| {
        let n = a.name.to_lowercase();
        n == "sha256sums" || n == "sha256sums.txt" || n == "checksums.txt"
    }) {
        asset.sha256 = published_hash(client, sums_asset, clean_name).await;
    }

    // 4. Se il manifest ha un singolo hash sha256/digest legacy (riferito all'EXE Windows):
    // Usalo se l'asset e' un eseguibile Windows .exe, oppure se l'intera release contiene solo un installer.
    // In caso di release con molteplici asset (deb, AppImage, dmg), un hash legacy non viene associato
    // a pacchetti non-Windows per evitare hash mismatch.
    if let Some(sha) = manifest_sha256 {
        let lower = clean_name.to_lowercase();
        let is_windows_exe = lower.ends_with(".exe");
        let installer_assets_count = all_assets
            .iter()
            .filter(|a| {
                let l = a.name.to_lowercase();
                l.ends_with(".exe")
                    || l.ends_with(".msi")
                    || l.ends_with(".dmg")
                    || l.ends_with(".appimage")
                    || l.ends_with(".deb")
                    || l.ends_with(".tar.gz")
                    || l.ends_with(".zip")
            })
            .count();
        if is_windows_exe || installer_assets_count <= 1 {
            if let Some(parsed) = parse_sha256_digest(sha) {
                asset.sha256 = Some(parsed);
            }
        }
    }
}

/// Ricorda l'hash verificato dell'asset, per URL (RV-U1).
///
/// Un solo campo globale veniva sovrascritto da ogni controllo, compreso
/// quello che un'altra macchina chiede per una versione diversa: il download
/// locale veniva poi rifiutato per «discrepanza di checksum».
fn record_expected_hash(
    expected: &mut std::collections::HashMap<String, String>,
    asset: &StudioReleaseAsset,
) {
    if let Some(sha256) = asset.sha256.clone() {
        expected.insert(asset.download_url.clone(), sha256);
    }
}

/// Hash atteso per l'URL che si sta scaricando: `None` se nessun controllo ha
/// verificato proprio quell'asset.
fn expected_hash_for<'a>(
    expected: &'a std::collections::HashMap<String, String>,
    download_url: &str,
) -> Option<&'a str> {
    expected.get(download_url).map(String::as_str)
}

/// Silenzio oltre il quale un'operazione si considera abbandonata (S11-U1).
/// Non e' il tempo di attesa: chi segue l'operazione rinnova `touched_at`
/// mentre la macchina e' occupata, quindi quindici minuti con lo stesso lavoro
/// attivo non liberano nulla. Libera solo il silenzio o un esito terminale.
const UPDATE_OPERATION_STALE: Duration = Duration::from_secs(15 * 60);

/// Codice d'errore dell'updater per l'interfaccia. Il testo vive nelle chiavi
/// di traduzione del frontend, cosi' segue la lingua di chi lo legge invece
/// della lingua scelta dal backend (T11-U3).
fn operation_error(code: &str) -> String {
    format!("update-error:{code}")
}

/// Vero se l'operazione sta ancora usando la macchina: un download o
/// un'installazione in corso, un segno di vita recente di chi la segue, oppure
/// un pacchetto scaricato qui e lasciato su «Piu' tardi».
///
/// Un pacchetto locale pronto aspetta una decisione dell'utente, non un lavoro
/// altrui: finche' la finestra vive non scade. Senza, dopo quindici minuti una
/// richiesta remota lo sostituiva e cancellava il download gia' fatto (T11-U1).
fn operation_is_alive(
    operation: &UpdateOperation,
    downloading: bool,
    installing: bool,
    package_ready: bool,
    now: Instant,
) -> bool {
    downloading
        || installing
        || (package_ready && operation.origin == UpdateOperationOrigin::Local)
        || now.saturating_duration_since(operation.touched_at) < UPDATE_OPERATION_STALE
}

/// Perche' una nuova operazione non puo' partire (`None` = puo').
///
/// Un pacchetto in attesa appartiene a una richiesta: un download locale o
/// remoto successivo non lo sostituisce. Un download locale puo' sostituire un
/// pacchetto locale rimasto li' (finestra ricaricata), mai uno remoto in attesa
/// (S11-U1).
fn operation_refusal(
    active: Option<&UpdateOperation>,
    operation_id: &str,
    origin: UpdateOperationOrigin,
    downloading: bool,
    installing: bool,
    package_ready: bool,
    now: Instant,
) -> Option<&'static str> {
    if installing {
        return Some("installing");
    }
    let Some(active) = active else {
        return if origin == UpdateOperationOrigin::Remote {
            Some("unknown-remote")
        } else {
            None
        };
    };
    if active.id == operation_id {
        return if package_ready {
            Some("package-ready")
        } else {
            None
        };
    }
    if operation_is_alive(active, downloading, installing, package_ready, now) {
        let replaceable = origin == UpdateOperationOrigin::Local
            && active.origin == UpdateOperationOrigin::Local
            && package_ready;
        if !replaceable {
            return Some("busy");
        }
    }
    // Operazione abbandonata o pacchetto locale sostituibile.
    None
}

/// Libera la macchina dall'operazione (download fallito o annullato).
fn release_operation(
    active: &Mutex<Option<UpdateOperation>>,
    is_downloading: &AtomicBool,
    operation_id: &str,
) {
    let mut guard = active.lock();
    if guard.as_ref().is_some_and(|entry| entry.id == operation_id) {
        *guard = None;
    }
    is_downloading.store(false, Ordering::SeqCst);
}

/// L'operazione e' finita (installazione avviata o esito terminale remoto):
/// la macchina torna libera per una richiesta nuova.
fn complete_operation(active: &Mutex<Option<UpdateOperation>>, operation_id: &str) {
    let mut guard = active.lock();
    if guard.as_ref().is_some_and(|entry| entry.id == operation_id) {
        *guard = None;
    }
}

fn set_target_path(active: &Mutex<Option<UpdateOperation>>, operation_id: &str, target: PathBuf) {
    if let Some(entry) = active.lock().as_mut() {
        if entry.id == operation_id {
            entry.target_path = Some(target);
        }
    }
}

/// Registra il pacchetto verificato solo se l'operazione esiste ancora: il
/// completamento di un download annullato non deve resuscitare un pacchetto.
fn store_verified_package(
    active: &Mutex<Option<UpdateOperation>>,
    verified: &Mutex<Option<VerifiedInstaller>>,
    operation_id: &str,
    installer: VerifiedInstaller,
) -> bool {
    {
        let mut guard = active.lock();
        match guard.as_mut() {
            Some(entry) if entry.id == operation_id => {
                entry.target_path = None;
                entry.touched_at = Instant::now();
            }
            _ => return false,
        }
    }
    *verified.lock() = Some(installer);
    true
}

/// Il pacchetto da installare per la richiesta che lo chiede. Un pacchetto di
/// un'altra operazione non si installa mai (S11-U1).
fn package_for_installation(
    active: &Mutex<Option<UpdateOperation>>,
    verified: &Mutex<Option<VerifiedInstaller>>,
    operation_id: &str,
) -> Result<VerifiedInstaller, &'static str> {
    let active = active.lock();
    match active.as_ref() {
        Some(entry) if entry.id == operation_id => {}
        Some(_) => return Err("foreign"),
        None => return Err("missing"),
    }
    let mut verified = verified.lock();
    match verified.as_mut() {
        Some(installer) if installer.operation_id == operation_id => Ok(installer.clone()),
        Some(_) => Err("foreign"),
        None => Err("not-downloaded"),
    }
}

/// Dimentica e cancella il pacchetto di quell'operazione, che non e' piu'
/// installabile (file sparito, hash cambiato, download rifatto).
fn discard_package(verified: &Mutex<Option<VerifiedInstaller>>, operation_id: &str) {
    let mut guard = verified.lock();
    if guard
        .as_ref()
        .is_some_and(|pkg| pkg.operation_id == operation_id)
    {
        if let Some(pkg) = guard.take() {
            let _ = std::fs::remove_file(&pkg.path);
        }
    }
}

/// Installazione rifiutata prima di avviare l'installer: senza pacchetto non
/// c'e' piu' nulla da installare, quindi la macchina torna libera (S11-U1).
fn drop_install_package(state: &StudioUpdaterState, operation_id: &str) {
    discard_package(&state.verified_installer, operation_id);
    complete_operation(&state.active_update, operation_id);
}

/// Elimina il file finale e il `.downloading` di un percorso in preparazione.
fn remove_target_files(target: &Path) {
    let filename = target.file_name().and_then(|name| name.to_str()).unwrap_or("");
    if !filename.is_empty() {
        let part = target.with_file_name(format!("{filename}.downloading"));
        if part.exists() {
            let _ = std::fs::remove_file(&part);
        }
    }
    if target.exists() {
        let _ = std::fs::remove_file(target);
    }
}

/// Precondizioni di un download: nessuna installazione in corso, un solo
/// download alla volta e nessun altro aggiornamento in attesa (RV-U3,
/// S11-U1). `Remote` vale solo per una richiesta gia' registrata da un'altra
/// macchina: un evento tardivo non apre un download nuovo.
fn begin_download(
    state: &StudioUpdaterState,
    operation_id: &str,
    origin: UpdateOperationOrigin,
) -> Result<(), String> {
    let operation_id = operation_id.trim();
    if operation_id.is_empty() {
        return Err(crate::tr!(
            "Richiesta di aggiornamento senza identificativo",
            "Update request without an identifier"
        )
        .to_string());
    }
    if state.installing.load(Ordering::SeqCst) {
        return Err(operation_error("installing"));
    }
    let mut active = state.active_update.lock();
    let now = Instant::now();
    let downloading = state.is_downloading.load(Ordering::SeqCst);
    let package_ready = active_package_is_ready(state, active.as_ref());
    if let Some(reason) = operation_refusal(
        active.as_ref(),
        operation_id,
        origin,
        downloading,
        false,
        package_ready,
        now,
    ) {
        return Err(operation_error(reason));
    }
    // Sostituzione ammessa: il pacchetto della vecchia operazione non serve
    // piu' a nessuno e non deve restare sul disco.
    if let Some(previous) = active.as_ref() {
        if previous.id != operation_id {
            if let Some(verified) = state.verified_installer.lock().take() {
                let _ = std::fs::remove_file(&verified.path);
            }
            if let Some(target) = &previous.target_path {
                remove_target_files(target);
            }
        }
    }
    if state
        .is_downloading
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(operation_error("download-busy"));
    }
    let version = active
        .as_ref()
        .filter(|entry| entry.id == operation_id)
        .and_then(|entry| entry.version.clone());
    *active = Some(UpdateOperation {
        id: operation_id.to_string(),
        origin,
        version,
        touched_at: now,
        target_path: None,
    });
    Ok(())
}

/// Verifica gli aggiornamenti stabili oppure la piu' recente fra stabile e nightly.
#[tauri::command]
pub async fn check_studio_update(
    state: State<'_, StudioUpdaterState>,
    channel: StudioUpdateChannel,
    preferred_version: Option<String>,
) -> Result<StudioUpdateInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION");
    let client = GithubClient::new(12).await.map_err(|e| {
        crate::tr!(
            format!("Impossibile inizializzare client HTTP: {}", e),
            format!("Could not initialize the HTTP client: {}", e)
        )
    })?;

    let preferred = preferred_version.as_deref().map(normalize_version);
    let stable = async {
        if let Some(version) = preferred.filter(|v| semver::Version::parse(v).is_ok_and(|parsed| parsed.pre.is_empty())) {
            let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/tags/v{version}");
            let response = client.get(&url, ACCEPT_JSON).await.map_err(|error| error.to_string())?;
            if response.status().is_success() {
                let release: GithubRelease = response.json().await.map_err(|error| error.to_string())?;
                if !release.draft && !release.prerelease && normalize_version(&release.tag_name) == version {
                    return Ok(Some(release));
                }
            } else if response.status() != reqwest::StatusCode::NOT_FOUND {
                return Err(rate_limit_message(&response).unwrap_or_else(|| format!("GitHub returned {}", response.status())));
            }
        }
        fetch_latest_stable_release(&client).await
    }.await?.map(|release| StudioReleaseCandidate {
        source_ref: Some(release.tag_name.clone()),
        version: normalize_version(&release.tag_name).to_string(),
        published_at: release.published_at.clone(),
        release,
        channel: StudioUpdateChannel::Stable,
        manifest_checksums: std::collections::HashMap::new(),
        manifest_sha256: None,
    });

    let nightly = if channel == StudioUpdateChannel::Nightly {
        fetch_nightly_release(&client).await?
    } else {
        None
    };

    let candidate = match (stable, nightly) {
        (Some(stable), _) if Some(stable.version.as_str()) == preferred => stable,
        (_, Some(nightly)) if Some(nightly.version.as_str()) == preferred => nightly,
        (Some(stable), Some(nightly))
            if compare_versions(&nightly.version, &stable.version)
                == Some(std::cmp::Ordering::Greater) =>
        {
            nightly
        }
        (Some(stable), _) => stable,
        (None, Some(nightly)) => nightly,
        (None, None) => return Ok(no_release_info(current_version, channel)),
    };

    let has_update = is_update(&candidate.version, current_version);
    let ahead_of_channel =
        compare_versions(&candidate.version, current_version) == Some(std::cmp::Ordering::Less);
    let mut best_asset = pick_versioned_asset(
        &candidate.release.assets,
        &candidate.version,
        candidate.channel,
    );

    if let Some(asset) = &mut best_asset {
        let empty_checksums = std::collections::HashMap::new();
        let candidate_checksums = match &candidate.channel {
            StudioUpdateChannel::Nightly => &candidate.manifest_checksums,
            _ => &empty_checksums,
        };
        resolve_asset_sha256(
            &client,
            asset,
            &candidate.release.assets,
            candidate_checksums,
            candidate.manifest_sha256.as_deref(),
        )
        .await;
        // Memorizza l'hash verificato per l'URL di questo asset (RV-U1): la
        // mappa non viene azzerata, cosi' il controllo di un'altra macchina
        // per un'altra versione non cancella quello che serve qui.
        record_expected_hash(&mut state.expected_sha256.lock(), asset);
    }
    let release_name = candidate
        .release
        .name
        .clone()
        .unwrap_or_else(|| candidate.release.tag_name.clone());

    Ok(StudioUpdateInfo {
        current_version: current_version.to_string(),
        latest_version: candidate.version,
        tag_name: candidate.release.tag_name,
        release_name,
        release_notes: candidate.release.body.unwrap_or_default(),
        published_at: candidate.published_at,
        html_url: candidate.release.html_url,
        has_update,
        asset: best_asset,
        release_channel: candidate.channel,
        ahead_of_channel,
        source_ref: candidate.source_ref,
    })
}

/// Scarica l'asset dell'aggiornamento emettendo eventi di progresso all'interfaccia con validazione di integrita'.
#[tauri::command]
pub async fn start_studio_update_download(
    app: AppHandle,
    state: State<'_, StudioUpdaterState>,
    operation_id: String,
    origin: UpdateOperationOrigin,
    download_url: String,
    filename: String,
    expected_sha256: Option<String>,
) -> Result<String, String> {
    let operation_id = operation_id.trim().to_string();
    // 1. Un'installazione in corso usa l'installer gia' verificato (RV-U3), e
    // un solo download alla volta. Un'operazione gia' in attesa non viene
    // sostituita (S11-U1).
    begin_download(&state, &operation_id, origin)?;

    // 2. Risoluzione e validazione obbligatoria dell'hash SHA256, contro la
    // voce dell'URL che si sta scaricando (RV-U1): un solo hash globale veniva
    // sovrascritto dai controlli chiesti dall'altra macchina.
    let stored_expected = expected_hash_for(&state.expected_sha256.lock(), &download_url).map(str::to_owned);
    let verified_expected_hash = match (
        expected_sha256.as_deref().and_then(parse_sha256_digest),
        stored_expected.as_deref().and_then(parse_sha256_digest),
    ) {
        (Some(param_hash), Some(stored_hash)) => {
            if !param_hash.eq_ignore_ascii_case(&stored_hash) {
                release_operation(&state.active_update, &state.is_downloading, &operation_id);
                return Err(crate::tr!(
                    "Discrepanza di checksum SHA256 tra richiesta e release verificata: download rifiutato.",
                    "SHA256 checksum mismatch between the request and the verified release: download refused."
                )
                .to_string());
            }
            param_hash
        }
        (Some(param_hash), None) => param_hash,
        (None, Some(stored_hash)) => stored_hash,
        (None, None) => {
            release_operation(&state.active_update, &state.is_downloading, &operation_id);
            return Err(crate::tr!(
                "Checksum SHA256 non disponibile per questa release. Per motivi di sicurezza l'installazione è rifiutata.",
                "No SHA256 checksum available for this release. Installation is refused for security reasons."
            )
            .to_string());
        }
    };

    // 3. Confinamento URL di download: solo server GitHub ufficiali
    if !is_trusted_download_url(&download_url) {
        release_operation(&state.active_update, &state.is_downloading, &operation_id);
        return Err(crate::tr!(
            format!(
                "URL di download non attendibile o non autorizzato: {}",
                download_url
            ),
            format!("Untrusted or unauthorized download URL: {}", download_url)
        ));
    }

    // 4. Sanitizzazione e confinamento del nome file
    let safe_filename = match sanitize_installer_filename(&filename) {
        Ok(f) => f,
        Err(e) => {
            release_operation(&state.active_update, &state.is_downloading, &operation_id);
            return Err(crate::tr!(
                format!("Nome file installer non sicuro: {}", e),
                format!("Unsafe installer file name: {}", e)
            ));
        }
    };

    let temp_dir = match get_safe_temp_updates_dir() {
        Ok(d) => d,
        Err(e) => {
            release_operation(&state.active_update, &state.is_downloading, &operation_id);
            return Err(e);
        }
    };

    let target_path = temp_dir.join(&safe_filename);
    let part_path = temp_dir.join(format!("{}.downloading", safe_filename));

    // Pulizia preventiva di file parziali o target preesistenti
    if part_path.exists() {
        let _ = std::fs::remove_file(&part_path);
    }
    if target_path.exists() {
        let _ = std::fs::remove_file(&target_path);
    }

    state.cancel_flag.store(false, Ordering::SeqCst);
    discard_package(&state.verified_installer, &operation_id);
    set_target_path(&state.active_update, &operation_id, target_path.clone());
    *state.current_target_path.lock() = Some(target_path.clone());

    let is_downloading = Arc::clone(&state.is_downloading);
    let cancel_flag = Arc::clone(&state.cancel_flag);
    let active_update = Arc::clone(&state.active_update);
    let verified_installer = Arc::clone(&state.verified_installer);
    let current_target_path = Arc::clone(&state.current_target_path);
    let operation_id_for_thread = operation_id.clone();
    let app_handle = app.clone();
    let target_path_for_thread = target_path.clone();
    let part_path_for_thread = part_path.clone();
    let expected_hash = verified_expected_hash;

    tokio::spawn(async move {
        let cleanup_temp_files = || {
            if part_path_for_thread.exists() {
                let _ = std::fs::remove_file(&part_path_for_thread);
            }
            if target_path_for_thread.exists() {
                let _ = std::fs::remove_file(&target_path_for_thread);
            }
        };

        // Interrompe il download: il file va chiuso prima di chiamarla.
        let stop_download = |phase: &str, downloaded: u64, total: u64, message: Option<String>| {
            cleanup_temp_files();
            *current_target_path.lock() = None;
            *verified_installer.lock() = None;
            release_operation(&active_update, &is_downloading, &operation_id_for_thread);
            emit_download_progress(
                &app_handle,
                &operation_id_for_thread,
                phase,
                downloaded,
                total,
                0,
                message,
            );
        };

        let client = match GithubClient::new(300).await {
            Ok(c) => c,
            Err(e) => {
                cleanup_temp_files();
                *current_target_path.lock() = None;
                release_operation(&active_update, &is_downloading, &operation_id_for_thread);
                emit_download_progress(
                    &app_handle,
                    &operation_id_for_thread,
                    "error",
                    0,
                    0,
                    0,
                    Some(crate::tr!(
                        format!("Errore inizializzazione client: {}", e),
                        format!("Client initialization error: {}", e)
                    )),
                );
                return;
            }
        };

        let response = match client.get(&download_url, ACCEPT_FILE).await {
            Ok(res) if res.status().is_success() => res,
            Ok(res) => {
                cleanup_temp_files();
                *current_target_path.lock() = None;
                release_operation(&active_update, &is_downloading, &operation_id_for_thread);
                emit_download_progress(
                    &app_handle,
                    &operation_id_for_thread,
                    "error",
                    0,
                    0,
                    0,
                    Some(rate_limit_message(&res).unwrap_or_else(|| crate::tr!(
                        format!(
                            "Server di download ha risposto con codice {}",
                            res.status()
                        ),
                        format!("Download server answered with code {}", res.status())
                    ))),
                );
                return;
            }
            Err(e) => {
                cleanup_temp_files();
                *current_target_path.lock() = None;
                release_operation(&active_update, &is_downloading, &operation_id_for_thread);
                emit_download_progress(
                    &app_handle,
                    &operation_id_for_thread,
                    "error",
                    0,
                    0,
                    0,
                    Some(crate::tr!(
                        format!("Errore connessione durante il download: {}", e),
                        format!("Connection error during the download: {}", e)
                    )),
                );
                return;
            }
        };

        let total_size = response.content_length().unwrap_or(0);
        let mut stream = response.bytes_stream();

        let mut file = match tokio::fs::File::create(&part_path_for_thread).await {
            Ok(f) => f,
            Err(e) => {
                cleanup_temp_files();
                *current_target_path.lock() = None;
                release_operation(&active_update, &is_downloading, &operation_id_for_thread);
                emit_download_progress(
                    &app_handle,
                    &operation_id_for_thread,
                    "error",
                    0,
                    total_size,
                    0,
                    Some(crate::tr!(
                        format!("Impossibile creare il file temporaneo su disco: {}", e),
                        format!("Could not create the temporary file on disk: {}", e)
                    )),
                );
                return;
            }
        };

        use tokio::io::AsyncWriteExt;
        let mut downloaded_bytes: u64 = 0;
        let start_time = Instant::now();
        let mut last_progress_emit = Instant::now();
        let mut bytes_since_last_emit: u64 = 0;
        let mut current_speed: u64 = 0;
        let mut hasher = Sha256::new();

        while let Some(chunk_res) = stream.next().await {
            if cancel_flag.load(Ordering::SeqCst) {
                drop(file);
                stop_download("cancelled", downloaded_bytes, total_size, None);
                return;
            }

            match chunk_res {
                Ok(chunk) => {
                    if let Err(e) = file.write_all(&chunk).await {
                        drop(file);
                        stop_download("error", downloaded_bytes, total_size, Some(crate::tr!(
                            format!("Errore di scrittura su disco: {}", e),
                            format!("Disk write error: {}", e)
                        )));
                        return;
                    }

                    hasher.update(&chunk);

                    let chunk_len = chunk.len() as u64;
                    downloaded_bytes += chunk_len;
                    bytes_since_last_emit += chunk_len;

                    let now = Instant::now();
                    let elapsed = now.duration_since(last_progress_emit);
                    if elapsed >= Duration::from_millis(200)
                        || (total_size > 0 && downloaded_bytes >= total_size)
                    {
                        let secs = elapsed.as_secs_f64();
                        if secs > 0.0 {
                            current_speed = (bytes_since_last_emit as f64 / secs) as u64;
                        }
                        bytes_since_last_emit = 0;
                        last_progress_emit = now;

                        emit_download_progress(
                            &app_handle,
                            &operation_id_for_thread,
                            "downloading",
                            downloaded_bytes,
                            total_size,
                            current_speed,
                            None,
                        );
                    }
                }
                Err(e) => {
                    drop(file);
                    stop_download("error", downloaded_bytes, total_size, Some(crate::tr!(
                        format!("Errore durante la ricezione dati: {}", e),
                        format!("Error while receiving data: {}", e)
                    )));
                    return;
                }
            }
        }

        if let Err(e) = file.flush().await {
            drop(file);
            stop_download("error", downloaded_bytes, total_size, Some(crate::tr!(
                format!("Errore nel completamento scrittura file: {}", e),
                format!("Error while finishing the file write: {}", e)
            )));
            return;
        }

        drop(file);

        // Validazione finale del checksum SHA-256
        let computed_sha256 = format!("{:x}", hasher.finalize());
        if !computed_sha256.eq_ignore_ascii_case(&expected_hash) {
            let err_msg = crate::tr!(
                format!(
                    "Validazione integrità fallita: checksum SHA256 non corrispondente (atteso: {}, calcolato: {}). File eliminato per sicurezza.",
                    expected_hash, computed_sha256
                ),
                format!(
                    "Integrity check failed: SHA256 checksum mismatch (expected: {}, computed: {}). File deleted for security.",
                    expected_hash, computed_sha256
                )
            );
            stop_download("error", downloaded_bytes, total_size, Some(err_msg));
            return;
        }

        // Rinomina atomica da .downloading a file definitivo
        if let Err(e) = tokio::fs::rename(&part_path_for_thread, &target_path_for_thread).await {
            stop_download("error", downloaded_bytes, total_size, Some(crate::tr!(
                format!("Impossibile finalizzare il file scaricato: {}", e),
                format!("Could not finalize the downloaded file: {}", e)
            )));
            return;
        }

        // Salva le informazioni del pacchetto verificato, solo se l'operazione
        // esiste ancora: un download annullato non resuscita un pacchetto.
        let stored = store_verified_package(
            &active_update,
            &verified_installer,
            &operation_id_for_thread,
            VerifiedInstaller {
                path: target_path_for_thread.clone(),
                sha256: computed_sha256,
                operation_id: operation_id_for_thread.clone(),
            },
        );
        *current_target_path.lock() = None;
        is_downloading.store(false, Ordering::SeqCst);
        if !stored {
            cleanup_temp_files();
            // Chi aspetta questa operazione deve sapere che e' stata annullata.
            emit_download_progress(
                &app_handle,
                &operation_id_for_thread,
                "cancelled",
                downloaded_bytes,
                total_size,
                0,
                None,
            );
            return;
        }
        if let Some(dir) = target_path_for_thread.parent() {
            prune_old_installers(dir, &target_path_for_thread);
        }

        let total_time = start_time.elapsed().as_secs_f64();
        let avg_speed = if total_time > 0.0 {
            (downloaded_bytes as f64 / total_time) as u64
        } else {
            0
        };

        emit_download_progress(
            &app_handle,
            &operation_id_for_thread,
            "finished",
            downloaded_bytes,
            total_size,
            avg_speed,
            None,
        );
    });

    Ok(operation_id)
}

/// Aggiornamento chiesto da un'altra macchina (R-MI-38): stato letto da chi
/// l'ha chiesto per mostrare sulla tessera a che punto e' («in attesa che
/// finisca …»). Lo aggiorna la finestra, che sa cosa tiene occupata la
/// macchina (agenti, domande, file non salvati) e quando installare.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUpdateStatus {
    /// Operazione a cui appartengono questa richiesta, il suo pacchetto e i
    /// suoi eventi (S11-U1). Un riscontro di un'altra richiesta non tocca
    /// questo stato.
    pub operation_id: String,
    pub version: String,
    pub requested_by: String,
    /// `starting`, `downloading`, `waiting`, `installing`, `failed`,
    /// `manual`, `cancelled`. `manual` = l'installazione e' stata avviata ma
    /// Studio resta aperto (pacchetto .deb, uscita non autorizzata): una
    /// richiesta successiva puo' ripartire, e chi l'aveva chiesta smette di
    /// seguire. `cancelled` = chi doveva installare ha rinunciato o nessuno
    /// seguiva piu' l'operazione.
    pub phase: String,
    #[serde(default)]
    pub waiting_for: Vec<String>,
    pub error: Option<String>,
    /// Percentuale dello scarico in corso (AGG-013); assente nelle altre fasi,
    /// senza una dimensione dichiarata e da una macchina meno recente.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    /// Ultimo segno di vita di chi segue l'operazione. Non esce nel JSON:
    /// serve a distinguere un'attesa lunga (seguita) da un abbandono, senza
    /// far scadere l'operazione solo perche' sono passati quindici minuti.
    #[serde(skip)]
    pub changed_at: Option<Instant>,
}

/// Fasi dopo le quali una nuova richiesta e' ammessa.
fn remote_phase_is_terminal(phase: &str) -> bool {
    matches!(phase, "failed" | "manual" | "cancelled")
}

/// Identificativo opaco di un'operazione di aggiornamento.
fn new_operation_id() -> String {
    use std::sync::atomic::AtomicU64;
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    format!(
        "studio-update-{}-{}-{}",
        std::process::id(),
        nanos,
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    )
}

/// Vero finche' la richiesta remota e' viva: sta lavorando oppure chi la segue
/// ha dato un segno di vita da meno di `UPDATE_OPERATION_STALE`. Il solo
/// passare del tempo non libera un'operazione che aspetta un lavoro vero.
fn remote_status_is_active(status: &RemoteUpdateStatus, owns_running: bool, now: Instant) -> bool {
    if remote_phase_is_terminal(&status.phase) {
        return false;
    }
    owns_running
        || status.changed_at.is_some_and(|changed| {
            now.saturating_duration_since(changed) < UPDATE_OPERATION_STALE
        })
}

/// Perche' una nuova richiesta da un'altra macchina non puo' partire.
fn remote_request_refusal(
    status: Option<&RemoteUpdateStatus>,
    active: Option<&UpdateOperation>,
    downloading: bool,
    installing: bool,
    package_ready: bool,
    now: Instant,
) -> Option<&'static str> {
    if let Some(status) = status {
        let owns_running = active.is_some_and(|entry| entry.id == status.operation_id)
            && (downloading || installing);
        if remote_status_is_active(status, owns_running, now) {
            return Some("in-progress");
        }
    }
    if let Some(active) = active {
        if operation_is_alive(active, downloading, installing, package_ready, now) {
            return Some("prepared");
        }
    }
    None
}

/// Vero se c'e' un pacchetto verificato dell'operazione attiva: e' quello che
/// aspetta solo una decisione dell'utente (installa o annulla).
fn active_package_is_ready(state: &StudioUpdaterState, active: Option<&UpdateOperation>) -> bool {
    let verified = state.verified_installer.lock();
    active.is_some_and(|entry| verified.as_ref().is_some_and(|pkg| pkg.operation_id == entry.id))
}

/// Il segno di vita di chi segue l'operazione. Vale anche per un'attesa locale,
/// che non ha uno stato remoto da aggiornare: senza, un lavoro lungo piu' di
/// quindici minuti faceva scadere l'operazione (T11-U1).
fn touch_operation(active: &Mutex<Option<UpdateOperation>>, operation_id: &str, now: Instant) {
    if let Some(entry) = active.lock().as_mut() {
        if entry.id == operation_id {
            entry.touched_at = now;
        }
    }
}

/// Prende la macchina per una richiesta remota, se e' libera. Il pacchetto di
/// un'operazione rimasta senza chi la segue si cancella insieme all'operazione;
/// quello di un'attesa ancora viva resta suo (T11-U1).
fn begin_remote_update(
    state: &StudioUpdaterState,
    remote: &Mutex<Option<RemoteUpdateStatus>>,
    operation_id: &str,
    version: &str,
    requested_by: &str,
    now: Instant,
) -> Result<(), &'static str> {
    let downloading = state.is_downloading.load(Ordering::SeqCst);
    let installing = state.installing.load(Ordering::SeqCst);
    let current_status = remote.lock().clone();
    let mut active = state.active_update.lock();
    let package_ready = active_package_is_ready(state, active.as_ref());
    if let Some(reason) = remote_request_refusal(
        current_status.as_ref(),
        active.as_ref(),
        downloading,
        installing,
        package_ready,
        now,
    ) {
        return Err(reason);
    }
    // Un'operazione rimasta senza chi la segue non tiene la macchina: la
    // richiesta nuova la sostituisce e il suo pacchetto non serve piu'.
    if let Some(previous) = active.take() {
        if let Some(verified) = state.verified_installer.lock().take() {
            let _ = std::fs::remove_file(&verified.path);
        }
        if let Some(target) = &previous.target_path {
            remove_target_files(target);
        }
        *state.current_target_path.lock() = None;
    }
    *active = Some(UpdateOperation {
        id: operation_id.to_string(),
        origin: UpdateOperationOrigin::Remote,
        version: Some(version.to_string()),
        touched_at: now,
        target_path: None,
    });
    drop(active);
    *remote.lock() = Some(RemoteUpdateStatus {
        operation_id: operation_id.to_string(),
        version: version.to_string(),
        requested_by: requested_by.to_string(),
        phase: "starting".into(),
        waiting_for: Vec::new(),
        error: None,
        progress: None,
        changed_at: Some(now),
    });
    Ok(())
}

/// Avanzamento dello scarico per chi lo segue da un'altra macchina. Vale solo
/// per la richiesta che lo ha prodotto e finche' sta scaricando.
fn note_remote_progress(
    remote: &mut Option<RemoteUpdateStatus>,
    operation_id: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
) {
    let Some(status) = remote.as_mut() else {
        return;
    };
    if total_bytes == 0 || status.operation_id != operation_id || status.phase != "downloading" {
        return;
    }
    let percent = downloaded_bytes.saturating_mul(100) / total_bytes;
    status.progress = Some(percent.min(100) as u8);
}

/// Applica un riscontro alla sola richiesta che lo ha prodotto. Un evento
/// tardivo di un'altra richiesta non cambia lo stato (S11-U1).
fn apply_remote_report(
    remote: &mut Option<RemoteUpdateStatus>,
    operation_id: &str,
    phase: &str,
    waiting_for: Vec<String>,
    error: Option<String>,
    now: Instant,
) -> bool {
    let Some(status) = remote.as_mut() else {
        return false;
    };
    if status.operation_id != operation_id {
        return false;
    }
    status.phase = phase.to_string();
    status.waiting_for = waiting_for;
    status.error = error;
    status.progress = None;
    status.changed_at = Some(now);
    true
}

static REMOTE_UPDATE: Mutex<Option<RemoteUpdateStatus>> = Mutex::new(None);

/// Il mittente indica la versione confermata; URL e checksum sono risolti
/// nuovamente qui dal repository ufficiale. Restituisce l'identificativo
/// dell'operazione, che l'altra macchina usa per seguirla.
#[tauri::command]
pub async fn studio_update_remote_start(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
    version: String,
    with_omp: Option<bool>,
    state: State<'_, StudioUpdaterState>,
) -> Result<String, String> {
    let requested_by = request
        .headers()
        .get("x-studio-authenticated-peer")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
        .ok_or_else(|| operation_error("unauthorized"))?;
    let channel = if normalize_version(&version).contains("-nightly.") { StudioUpdateChannel::Nightly } else { StudioUpdateChannel::Stable };
    let info = check_studio_update(state.clone(), channel, Some(version.clone())).await?;
    if !info.has_update || info.latest_version != version {
        return Err(operation_error("version-unavailable"));
    }
    let asset = info
        .asset
        .filter(|asset| asset.sha256.is_some())
        .ok_or_else(|| operation_error("no-checksum"))?;
    let operation_id = new_operation_id();
    begin_remote_update(
        &state,
        &REMOTE_UPDATE,
        &operation_id,
        &version,
        &requested_by,
        Instant::now(),
    )
    .map_err(operation_error)?;
    if let Err(error) = app.emit(
        "studio-update:remote-install",
        serde_json::json!({
            "operationId": operation_id.clone(),
            "version": version,
            "asset": asset,
            "requestedBy": requested_by,
            // Aggiorna anche omp prima dell'unico riavvio (AGG-007).
            "withOmp": with_omp.unwrap_or(false),
        }),
    ) {
        release_operation(&state.active_update, &state.is_downloading, &operation_id);
        *REMOTE_UPDATE.lock() = None;
        return Err(error.to_string());
    }
    Ok(operation_id)
}

#[tauri::command]
pub fn studio_update_remote_status(state: State<'_, StudioUpdaterState>) -> Option<RemoteUpdateStatus> {
    let now = Instant::now();
    let status = REMOTE_UPDATE.lock().clone()?;
    if remote_phase_is_terminal(&status.phase) {
        return Some(status);
    }
    let owns_running = {
        let active = state.active_update.lock();
        active
            .as_ref()
            .is_some_and(|entry| entry.id == status.operation_id)
    } && (state.is_downloading.load(Ordering::SeqCst) || state.installing.load(Ordering::SeqCst));
    if remote_status_is_active(&status, owns_running, now) {
        return Some(status);
    }
    // Nessuno segue piu' l'operazione e non sta lavorando nulla: e' un
    // abbandono verificato. Si chiude come esito terminale, cosi' chi ha
    // chiesto non resta su «in corso» e la macchina torna libera.
    let abandoned = RemoteUpdateStatus {
        operation_id: status.operation_id.clone(),
        version: status.version.clone(),
        requested_by: status.requested_by.clone(),
        phase: "cancelled".into(),
        waiting_for: Vec::new(),
        error: Some(
            crate::tr!(
                "L'aggiornamento e' stato abbandonato: nessuno lo seguiva piu' da quindici minuti",
                "The update was abandoned: nobody followed it for fifteen minutes"
            )
            .to_string(),
        ),
        progress: None,
        changed_at: Some(now),
    };
    {
        let mut remote = REMOTE_UPDATE.lock();
        if let Some(current) = remote.as_ref() {
            // Nel frattempo e' arrivata un'altra richiesta: si risponde con
            // quella, non con l'abbandono di un'operazione gia' sostituita.
            if current.operation_id != status.operation_id {
                return Some(current.clone());
            }
        }
        *remote = Some(abandoned.clone());
    }
    let owns_operation = state
        .active_update
        .lock()
        .as_ref()
        .is_some_and(|entry| entry.id == status.operation_id);
    if owns_operation {
        release_operation(&state.active_update, &state.is_downloading, &status.operation_id);
        discard_package(&state.verified_installer, &status.operation_id);
    }
    Some(abandoned)
}

/// La finestra riporta la fase dell'aggiornamento che segue, remoto o locale.
#[tauri::command]
pub fn studio_update_remote_report(
    state: State<'_, StudioUpdaterState>,
    operation_id: String,
    phase: String,
    waiting_for: Vec<String>,
    error: Option<String>,
) {
    let operation_id = operation_id.trim().to_string();
    let now = Instant::now();
    let terminal = remote_phase_is_terminal(&phase);
    let applied = {
        let mut remote = REMOTE_UPDATE.lock();
        apply_remote_report(&mut remote, &operation_id, &phase, waiting_for, error, now)
    };
    // Ogni riscontro e' un segno di vita, anche l'attesa locale di questa
    // finestra (T11-U1): senza, un lavoro lungo piu' di quindici minuti faceva
    // scadere l'operazione e un'altra macchina poteva sostituirla.
    touch_operation(&state.active_update, &operation_id, now);
    if !applied {
        return;
    }
    if terminal {
        // Esito terminale: l'operazione libera la macchina. Il pacchetto di
        // `manual` puo' essere ancora in uso dal gestore pacchetti, quindi si
        // lascia sul disco.
        complete_operation(&state.active_update, &operation_id);
        if phase != "manual" {
            discard_package(&state.verified_installer, &operation_id);
        }
    }
}

/// Riavvio completo di Studio dopo un aggiornamento di omp (R-MI-70): passa da
/// `RunEvent::Exit`, che chiude ogni processo omp e il blocco single-instance,
/// e solo dopo rilancia l'eseguibile. Ricaricare l'interfaccia non basta: le
/// sessioni si staccano dalla finestra ma i processi omp vecchi restano vivi.
/// Il chiamante autorizza prima l'uscita (`desktop_presence_prepare_exit`).
#[tauri::command]
pub fn studio_restart(app: AppHandle) {
    crate::studio_log::info("app", "riavvio dopo l'aggiornamento di omp");
    app.request_restart();
}

/// Annulla il download dell'operazione che lo chiede ed elimina i suoi file
/// temporanei. L'annullamento tardivo di una richiesta vecchia non tocca il
/// download di un'altra (S11-U1).
#[tauri::command]
pub async fn cancel_studio_update_download(
    state: State<'_, StudioUpdaterState>,
    operation_id: String,
) -> Result<(), String> {
    let operation_id = operation_id.trim().to_string();
    let operation = {
        let mut active = state.active_update.lock();
        match active.as_ref() {
            Some(entry) if entry.id == operation_id => active.take(),
            _ => None,
        }
    };
    let Some(operation) = operation else {
        return Ok(());
    };
    state.cancel_flag.store(true, Ordering::SeqCst);
    // `is_downloading` resta vero finche' il thread del download non esce: un
    // nuovo download non deve partire mentre quello annullato sta ancora
    // scrivendo o pulendo i suoi file (S11-U1).

    if let Some(target) = state.current_target_path.lock().take() {
        remove_target_files(&target);
    }
    if let Some(target) = &operation.target_path {
        remove_target_files(target);
    }

    discard_package(&state.verified_installer, &operation_id);
    Ok(())
}

/// Su macOS il DMG e' solo un contenitore: aprirlo lascia all'utente trascinamento,
/// conferma della sostituzione e riapertura manuale. Qui il bundle nuovo viene
/// estratto dal DMG e scambiato con quello in esecuzione tramite rename sullo
/// stesso volume (lo stesso schema dell'updater ufficiale di Tauri); il rilancio
/// parte solo dopo l'uscita del processo, altrimenti il controllo single-instance
/// girerebbe l'apertura all'istanza vecchia che sta per chiudersi.
#[cfg(target_os = "macos")]
fn install_dmg_in_place(dmg: &Path, expected_bundle_id: &str) -> Result<(), String> {
    let bundle = running_app_bundle()?;
    let work_dir = get_safe_temp_updates_dir()?.join("macos-install");
    let staged = stage_app_from_dmg(dmg, &work_dir, expected_bundle_id)?;
    let backup = work_dir.join("previous.app");
    swap_app_bundle(&staged, &bundle, &backup)?;

    // A scambio avvenuto la nuova versione e' gia' installata: se il rilancio non
    // parte, l'utente la riapre a mano, ma riaprire il DMG non avrebbe senso.
    if let Err(e) = spawn_relaunch_after_exit(&bundle, &[work_dir.as_path(), dmg]) {
        eprintln!("Rilancio automatico di OMP Studio non avviato: {}", e);
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn running_app_bundle() -> Result<PathBuf, String> {
    let exe = std::env::current_exe()
        .and_then(|p| p.canonicalize())
        .map_err(|e| {
            crate::tr!(
                format!("Percorso dell'eseguibile non risolvibile: {}", e),
                format!("Could not resolve the executable path: {}", e)
            )
        })?;
    let bundle = exe
        .ancestors()
        .find(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")))
        .ok_or_else(|| {
            crate::tr!(
                "L'app non e' in esecuzione da un bundle .app",
                "The app is not running from a .app bundle"
            )
            .to_string()
        })?
        .to_path_buf();
    // Con App Translocation il bundle vive in un mount di sola lettura generato da
    // Gatekeeper: sostituirlo non aggiornerebbe la copia che l'utente apre.
    if bundle.to_string_lossy().contains("/AppTranslocation/") {
        return Err(crate::tr!(
            "L'app e' in esecuzione da una posizione isolata da Gatekeeper",
            "The app is running from a location isolated by Gatekeeper"
        )
        .to_string());
    }
    Ok(bundle)
}

#[cfg(target_os = "macos")]
fn run_checked(cmd: &mut std::process::Command, what: &str) -> Result<String, String> {
    let out = cmd
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("{}: {}", what, e))?;
    if !out.status.success() {
        return Err(format!(
            "{}: {}",
            what,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Monta il DMG fuori dal Finder, copia il bundle in una cartella di staging e
/// verifica che sia davvero OMP Studio prima di toccare l'installazione.
#[cfg(target_os = "macos")]
fn stage_app_from_dmg(
    dmg: &Path,
    work_dir: &Path,
    expected_bundle_id: &str,
) -> Result<PathBuf, String> {
    use std::process::Command;

    let mount_point = work_dir.join("mount");
    let staging_dir = work_dir.join("staging");
    // Residui di un tentativo interrotto: un mount rimasto appeso o un bundle a meta'
    let _ = Command::new("hdiutil")
        .args(["detach", "-force"])
        .arg(&mount_point)
        .output();
    let _ = std::fs::remove_dir_all(work_dir);
    std::fs::create_dir_all(&mount_point)
        .and_then(|_| std::fs::create_dir_all(&staging_dir))
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile preparare la cartella di installazione: {}", e),
                format!("Could not prepare the installation folder: {}", e)
            )
        })?;

    // -noverify: l'integrita' del file e' gia' garantita dallo SHA256 appena ricontrollato
    run_checked(
        Command::new("hdiutil")
            .args([
                "attach",
                "-nobrowse",
                "-readonly",
                "-noautoopen",
                "-noverify",
                "-mountpoint",
            ])
            .arg(&mount_point)
            .arg(dmg),
        crate::tr!("Montaggio del DMG fallito", "Mounting the DMG failed"),
    )?;
    let copied = copy_app_from_volume(&mount_point, &staging_dir);
    let _ = Command::new("hdiutil")
        .args(["detach", "-force"])
        .arg(&mount_point)
        .output();
    let staged = copied?;

    let bundle_id = run_checked(
        Command::new("/usr/libexec/PlistBuddy")
            .args(["-c", "Print :CFBundleIdentifier"])
            .arg(staged.join("Contents/Info.plist")),
        crate::tr!(
            "Lettura dell'Info.plist del pacchetto fallita",
            "Reading the bundle's Info.plist failed"
        ),
    )?;
    if bundle_id.trim() != expected_bundle_id {
        let _ = std::fs::remove_dir_all(work_dir);
        return Err(crate::tr!(
            format!(
                "Il DMG contiene un'app diversa da OMP Studio ({})",
                bundle_id.trim()
            ),
            format!(
                "The DMG contains an app other than OMP Studio ({})",
                bundle_id.trim()
            )
        ));
    }

    // Il download via reqwest non porta la quarantena, ma un attributo ereditato
    // farebbe ricomparire l'avviso di Gatekeeper al rilancio.
    let _ = Command::new("xattr")
        .args(["-dr", "com.apple.quarantine"])
        .arg(&staged)
        .output();
    Ok(staged)
}

#[cfg(target_os = "macos")]
fn copy_app_from_volume(volume: &Path, staging_dir: &Path) -> Result<PathBuf, String> {
    let app_name = std::fs::read_dir(volume)
        .map_err(|e| {
            crate::tr!(
                format!("Contenuto del DMG non leggibile: {}", e),
                format!("DMG contents not readable: {}", e)
            )
        })?
        .filter_map(Result::ok)
        // file_type non segue i link: il collegamento ad Applicazioni resta escluso
        .find(|e| {
            e.file_type().map(|t| t.is_dir()).unwrap_or(false)
                && Path::new(&e.file_name())
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        })
        .map(|e| e.file_name())
        .ok_or_else(|| {
            crate::tr!(
                "Nessun bundle .app trovato nel DMG",
                "No .app bundle found in the DMG"
            )
            .to_string()
        })?;

    let dest = staging_dir.join(&app_name);
    run_checked(
        std::process::Command::new("ditto")
            .arg(volume.join(&app_name))
            .arg(&dest),
        crate::tr!(
            "Copia del bundle dal DMG fallita",
            "Copying the bundle from the DMG failed"
        ),
    )?;
    Ok(dest)
}

/// Sostituisce il bundle installato con quello in staging; se il secondo passo
/// fallisce rimette al suo posto la versione precedente.
#[cfg(target_os = "macos")]
fn swap_app_bundle(staged: &Path, bundle: &Path, backup: &Path) -> Result<(), String> {
    let _ = std::fs::remove_dir_all(backup);
    std::fs::rename(bundle, backup).map_err(|e| {
        crate::tr!(
            format!("Impossibile spostare la versione installata: {}", e),
            format!("Could not move the installed version: {}", e)
        )
    })?;
    if let Err(e) = std::fs::rename(staged, bundle) {
        let _ = std::fs::rename(backup, bundle);
        return Err(crate::tr!(
            format!("Impossibile installare la nuova versione: {}", e),
            format!("Could not install the new version: {}", e)
        ));
    }
    Ok(())
}

/// Processo staccato che attende l'uscita di questa istanza, riapre il bundle
/// aggiornato e rimuove i residui. I percorsi arrivano come argomenti posizionali,
/// mai interpolati nello script.
#[cfg(target_os = "macos")]
fn spawn_relaunch_after_exit(bundle: &Path, cleanup: &[&Path]) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    const SCRIPT: &str = r#"pid="$1"; app="$2"; shift 2
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 600 ]; do sleep 0.1; i=$((i+1)); done
# Il pid sparisce prima che LaunchServices smetta di considerare l'app in
# esecuzione: un `open` immediato riattiverebbe l'istanza morente e non
# lancerebbe nulla. Pausa, poi `-n` (nuova istanza) con qualche tentativo.
sleep 1
j=0
until /usr/bin/open -n "$app" 2>/dev/null; do
  j=$((j+1)); [ "$j" -ge 10 ] && break; sleep 0.5
done
/bin/rm -rf "$@""#;

    Command::new("/bin/sh")
        .arg("-c")
        .arg(SCRIPT)
        .arg("omp-studio-relaunch")
        .arg(std::process::id().to_string())
        .arg(bundle)
        .args(cleanup)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Esito di `install_studio_update_and_restart` per il frontend.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StudioInstallOutcome {
    /// true quando Studio NON si chiude: l'installazione va completata dall'utente
    /// (pacchetto .deb aperto nel gestore software) e poi Studio va riavviato a mano.
    pub manual_completion_required: bool,
    /// Spiegazione da mostrare all'utente, se c'e'.
    pub message: Option<String>,
}

impl StudioInstallOutcome {
    // Su Linux l'installazione si completa sempre a mano: nessuno la usa.
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    fn restarting() -> Self {
        Self {
            manual_completion_required: false,
            message: None,
        }
    }
}

/// Sostituisce l'AppImage in esecuzione (`target`, da $APPIMAGE) con quella
/// scaricata. La copia passa da `<nome>.new` nella stessa cartella, cosi' il
/// `rename` finale e' atomico: chi apre Studio trova sempre o la versione vecchia
/// o quella nuova completa, mai un file a meta'. Lo SHA256 si ricontrolla sulla
/// copia, che e' il file che verra' eseguito.
#[cfg(target_os = "linux")]
fn replace_appimage_atomically(
    downloaded: &Path,
    target: &Path,
    expected_sha256: &str,
) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;

    let file_name = target.file_name().ok_or_else(|| {
        crate::tr!(
            "Percorso dell'AppImage non valido",
            "Invalid AppImage path"
        )
        .to_string()
    })?;
    let staged = target.with_file_name(format!("{}.new", file_name.to_string_lossy()));

    let result = (|| -> Result<(), String> {
        std::fs::copy(downloaded, &staged).map_err(|e| {
            crate::tr!(
                format!(
                    "Impossibile scrivere la nuova AppImage accanto a {}: {}",
                    target.display(),
                    e
                ),
                format!(
                    "Could not write the new AppImage next to {}: {}",
                    target.display(),
                    e
                )
            )
        })?;
        let sha = compute_file_sha256(&staged).map_err(|e| {
            crate::tr!(
                format!("Impossibile verificare la nuova AppImage: {}", e),
                format!("Could not verify the new AppImage: {}", e)
            )
        })?;
        if !sha.eq_ignore_ascii_case(expected_sha256) {
            return Err(crate::tr!(
                format!(
                    "Verifica di integrità della nuova AppImage fallita (atteso: {}, trovato: {})",
                    expected_sha256, sha
                ),
                format!(
                    "Integrity check of the new AppImage failed (expected: {}, found: {})",
                    expected_sha256, sha
                )
            ));
        }
        std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o755)).map_err(|e| {
            crate::tr!(
                format!("Impossibile rendere eseguibile la nuova AppImage: {}", e),
                format!("Could not make the new AppImage executable: {}", e)
            )
        })?;
        std::fs::rename(&staged, target).map_err(|e| {
            crate::tr!(
                format!("Impossibile sostituire l'AppImage: {}", e),
                format!("Could not replace the AppImage: {}", e)
            )
        })
    })();

    if result.is_err() {
        let _ = std::fs::remove_file(&staged);
    }
    result
}

/// Rilancia `executable` dopo l'uscita di questa istanza (altrimenti il controllo
/// single-instance girerebbe l'apertura all'istanza che sta per chiudersi) e
/// rimuove i residui. Percorsi come argomenti posizionali, mai interpolati.
#[cfg(target_os = "linux")]
fn spawn_linux_relaunch_after_exit(executable: &Path, cleanup: &[&Path]) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    const SCRIPT: &str = r#"pid="$1"; app="$2"; shift 2
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 600 ]; do sleep 0.1; i=$((i+1)); done
rm -f "$@"
exec "$app""#;

    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c")
        .arg(SCRIPT)
        .arg("omp-studio-relaunch")
        .arg(std::process::id().to_string())
        .arg(executable)
        .args(cleanup)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    // Variabili del runtime AppImage di questa istanza: la nuova le reimposta,
    // ma quelle vecchie puntano a un mount che sta per sparire.
    for var in ["APPDIR", "APPIMAGE", "ARGV0", "OWD"] {
        cmd.env_remove(var);
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Esegue l'installer dell'aggiornamento dopo averne validato rigorosamente l'integrità e il confinamento.
#[tauri::command]
pub async fn install_studio_update_and_restart(
    app: AppHandle,
    state: State<'_, StudioUpdaterState>,
    operation_id: String,
) -> Result<StudioInstallOutcome, String> {
    let operation_id = operation_id.trim().to_string();
    // Due avvii ravvicinati (clic sulla finestra e richiesta remota) farebbero
    // due attach/ditto/scambio sullo stesso bundle, con il rischio di lasciarlo
    // a meta' (S8-05). La guardia si rilascia da sola su ogni via d'uscita.
    let _installing = match state.install_guard() {
        Some(guard) => guard,
        None => {
            return Err(crate::tr!(
                "Un'installazione dell'aggiornamento e' gia' in corso.",
                "An update installation is already in progress."
            )
            .to_string());
        }
    };
    // Solo il pacchetto della richiesta che installa: un download successivo
    // non puo' far installare un altro aggiornamento (S11-U1).
    let verified = match package_for_installation(
        &state.active_update,
        &state.verified_installer,
        &operation_id,
    ) {
        Ok(package) => package,
        Err("foreign") => {
            return Err(crate::tr!(
                "Il pacchetto pronto appartiene a un'altra richiesta di aggiornamento: riprova da quella richiesta.",
                "The ready package belongs to another update request: retry from that request."
            )
            .to_string());
        }
        Err(_) => {
            return Err(crate::tr!(
                "Nessun pacchetto di aggiornamento verificato trovato su disco. Riprova a scaricarlo con verifica di integrità.",
                "No verified update package found on disk. Try downloading it again with the integrity check."
            )
            .to_string());
        }
    };

    let installer_path = verified.path;
    if !installer_path.exists() {
        drop_install_package(&state, &operation_id);
        return Err(crate::tr!(
            "Il file dell'installer non è più presente su disco. Riprova a scaricarlo.",
            "The installer file is no longer on disk. Try downloading it again."
        )
        .to_string());
    }

    // 1. Controllo di confinamento: il percorso deve risiedere rigorosamente nella cartella temporanea autorizzata
    let temp_dir = get_safe_temp_updates_dir()?;
    let canonical_temp = temp_dir.canonicalize().map_err(|e| {
        crate::tr!(
            format!("Errore risoluzione cartella temp: {}", e),
            format!("Error resolving the temp folder: {}", e)
        )
    })?;
    let canonical_installer = installer_path.canonicalize().map_err(|e| {
        crate::tr!(
            format!("Errore risoluzione percorso installer: {}", e),
            format!("Error resolving the installer path: {}", e)
        )
    })?;

    if !canonical_installer.starts_with(&canonical_temp) {
        let _ = std::fs::remove_file(&installer_path);
        drop_install_package(&state, &operation_id);
        return Err(crate::tr!(
            "Violazione di sicurezza: il file dell'installer è situato fuori dalla directory temporanea autorizzata.",
            "Security violation: the installer file is outside the authorized temporary directory."
        )
        .to_string());
    }

    // 2. Ricalcolo dell'hash SHA256 direttamente dal disco prima dell'esecuzione (TOCTOU protection).
    // L'hash di un pacchetto da centinaia di MB e' lavoro bloccante: va fuori dal worker async.
    let hash_target = installer_path.clone();
    let disk_sha256 = match tokio::task::spawn_blocking(move || compute_file_sha256(&hash_target)).await {
        Ok(Ok(hash)) => hash,
        Ok(Err(e)) => {
            let _ = std::fs::remove_file(&installer_path);
            drop_install_package(&state, &operation_id);
            return Err(crate::tr!(
                format!(
                    "Impossibile validare l'hash del file prima dell'installazione: {}",
                    e
                ),
                format!("Could not validate the file hash before installing: {}", e)
            ));
        }
        Err(e) => {
            let _ = std::fs::remove_file(&installer_path);
            drop_install_package(&state, &operation_id);
            return Err(crate::tr!(
                format!("Validazione dell'hash interrotta: {}", e),
                format!("Hash validation was interrupted: {}", e)
            ));
        }
    };

    if !disk_sha256.eq_ignore_ascii_case(&verified.sha256) {
        let _ = std::fs::remove_file(&installer_path);
        drop_install_package(&state, &operation_id);
        return Err(crate::tr!(
            format!(
                "Validazione integrità pre-installazione fallita: checksum su disco modificato (atteso: {}, trovato: {}). File eliminato per sicurezza.",
                verified.sha256, disk_sha256
            ),
            format!(
                "Pre-install integrity check failed: checksum on disk changed (expected: {}, found: {}). File deleted for security.",
                verified.sha256, disk_sha256
            )
        ));
    }

    let _os = std::env::consts::OS;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const DETACHED_PROCESS: u32 = 0x00000008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;

        let current_exe =
            std::env::current_exe().unwrap_or_else(|_| PathBuf::from("OMP Studio.exe"));

        let is_msi = installer_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("msi"))
            .unwrap_or(false);

        let installer_str = canonical_installer.to_string_lossy().to_string();
        let current_exe_str = current_exe.to_string_lossy().to_string();

        // Controllo stringhe per impedire iniezione di comandi shell
        fn contains_shell_meta(p: &str) -> bool {
            p.chars().any(|c| {
                matches!(
                    c,
                    '"' | '&' | '|' | '<' | '>' | '^' | '%' | ';' | '\r' | '\n' | '\0'
                )
            })
        }

        if contains_shell_meta(&installer_str) || contains_shell_meta(&current_exe_str) {
            let _ = std::fs::remove_file(&installer_path);
            drop_install_package(&state, &operation_id);
            return Err(crate::tr!(
                "Caratteri non consentiti nei percorsi di installazione",
                "Disallowed characters in the installation paths"
            )
            .to_string());
        }

        let cmd_string = if is_msi {
            format!(
                "msiexec.exe /i \"{}\" /passive /norestart & start \"\" \"{}\"",
                installer_str, current_exe_str
            )
        } else {
            // NSIS setup EXE: /S esegue l'installazione in modalita' silenziosa senza wizard
            format!(
                "start \"\" /wait \"{}\" /S & start \"\" \"{}\"",
                installer_str, current_exe_str
            )
        };

        // La riga deve arrivare a cmd.exe verbatim: Command::args escapa le quote
        // interne come \" e cmd.exe non riconosce quell'escaping, quindi `start`
        // riceverebbe percorsi spezzati e l'installer non partirebbe mai (fallimento
        // silenzioso, perche' lo spawn di cmd.exe riesce comunque e l'app si chiude).
        let mut cmd = Command::new("cmd.exe");
        cmd.raw_arg(format!("/D /S /C \"{}\"", cmd_string));
        cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
        cmd.spawn().map_err(|e| {
            crate::tr!(
                format!("Impossibile avviare il processo di aggiornamento: {}", e),
                format!("Could not start the update process: {}", e)
            )
        })?;

        // Breve pausa per essere certi che il processo installer sia stato avviato
        tokio::time::sleep(Duration::from_millis(300)).await;

        // Chiude l'applicazione per rilasciare i file lock di OMP Studio.exe
        complete_operation(&state.active_update, &operation_id);
        app.exit(0);
        return Ok(StudioInstallOutcome::restarting());
    }

    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        let ext = canonical_installer
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("");
        if ext.eq_ignore_ascii_case("dmg") {
            // Il montaggio del DMG (hdiutil), la copia del bundle (ditto) e lo
            // scambio delle cartelle sono processi e I/O bloccanti (S8-06).
            let dmg = canonical_installer.clone();
            let bundle_id = app.config().identifier.clone();
            let installed =
                tokio::task::spawn_blocking(move || install_dmg_in_place(&dmg, &bundle_id))
                    .await
                    .unwrap_or_else(|error| {
                        Err(crate::tr!(
                            format!("Installazione interrotta: {}", error),
                            format!("Installation was interrupted: {}", error)
                        ))
                    });
            match installed {
                Ok(()) => {
                    complete_operation(&state.active_update, &operation_id);
                    app.exit(0);
                    return Ok(StudioInstallOutcome::restarting());
                }
                // Ripiego sul flusso manuale: meglio il trascinamento che nessun aggiornamento
                Err(e) => {
                    eprintln!("Aggiornamento automatico non riuscito, apro il DMG: {}", e);
                    Command::new("open")
                        .arg(&canonical_installer)
                        .spawn()
                        .map_err(|e| {
                            crate::tr!(
                                format!("Impossibile aprire il DMG: {}", e),
                                format!("Could not open the DMG: {}", e)
                            )
                        })?;
                }
            }
        } else {
            Command::new("open")
                .arg("-R")
                .arg(&canonical_installer)
                .spawn()
                .map_err(|e| {
                    crate::tr!(
                        format!("Impossibile mostrare il file: {}", e),
                        format!("Could not reveal the file: {}", e)
                    )
                })?;
        }

        tokio::time::sleep(Duration::from_millis(300)).await;
        complete_operation(&state.active_update, &operation_id);
        app.exit(0);
        return Ok(StudioInstallOutcome::restarting());
    }

    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        use std::process::Command;
        let ext = canonical_installer
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("");
        if ext.eq_ignore_ascii_case("appimage") {
            // $APPIMAGE e' impostata dal runtime AppImage: e' il file che l'utente apre.
            let running_appimage = std::env::var_os("APPIMAGE")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute() && p.is_file());
            let message = match running_appimage {
                Some(target) => {
                    // Scrittura e hash di un'AppImage intera: lavoro bloccante (S8-06).
                    let installer = canonical_installer.clone();
                    let replace_target = target.clone();
                    let sha = verified.sha256.clone();
                    match tokio::task::spawn_blocking(move || {
                        replace_appimage_atomically(&installer, &replace_target, &sha)
                    })
                    .await
                    {
                        Ok(Ok(())) => {}
                        Ok(Err(error)) => return Err(error),
                        Err(error) => {
                            return Err(crate::tr!(
                                format!("Sostituzione dell'AppImage interrotta: {}", error),
                                format!("Replacing the AppImage was interrupted: {}", error)
                            ));
                        }
                    }
                    drop_install_package(&state, &operation_id);
                    if let Err(e) =
                        spawn_linux_relaunch_after_exit(&target, &[canonical_installer.as_path()])
                    {
                        // La nuova versione e' gia' al suo posto: basta riaprirla a mano.
                        eprintln!("Rilancio automatico di OMP Studio non avviato: {}", e);
                    }
                    None
                }
                None => {
                    // Studio non gira da un'AppImage (es. installato da .deb): non c'e' un
                    // file da sostituire, si avvia la nuova AppImage scaricata.
                    std::fs::set_permissions(
                        &canonical_installer,
                        std::fs::Permissions::from_mode(0o755),
                    )
                    .map_err(|e| {
                        crate::tr!(
                            format!("Impossibile rendere eseguibile l'AppImage: {}", e),
                            format!("Could not make the AppImage executable: {}", e)
                        )
                    })?;
                    spawn_linux_relaunch_after_exit(&canonical_installer, &[]).map_err(|e| {
                        crate::tr!(
                            format!("Impossibile eseguire AppImage: {}", e),
                            format!("Could not run the AppImage: {}", e)
                        )
                    })?;
                    let msg = crate::tr!(
                        format!(
                            "Studio non è in esecuzione da un'AppImage: la nuova versione viene avviata da {} e l'installazione esistente non è stata aggiornata.",
                            canonical_installer.display()
                        ),
                        format!(
                            "Studio is not running from an AppImage: the new version is launched from {} and the existing installation was not updated.",
                            canonical_installer.display()
                        )
                    );
                    eprintln!("{}", msg);
                    Some(msg)
                }
            };
            tokio::time::sleep(Duration::from_millis(300)).await;
            complete_operation(&state.active_update, &operation_id);
            app.exit(0);
            return Ok(StudioInstallOutcome {
                manual_completion_required: false,
                message,
            });
        }

        // Pacchetto .deb: l'installazione la completa il gestore software (serve la
        // password di amministratore). Studio resta aperto: chiuderlo adesso lascerebbe
        // l'utente senza app se annulla l'installazione.
        Command::new("xdg-open")
            .arg(&canonical_installer)
            .stdin(std::process::Stdio::null())
            .spawn()
            .map_err(|e| {
                crate::tr!(
                    format!("Impossibile aprire il pacchetto: {}", e),
                    format!("Could not open the package: {}", e)
                )
            })?;
        complete_operation(&state.active_update, &operation_id);
        return Ok(StudioInstallOutcome {
            manual_completion_required: true,
            message: Some(
                crate::tr!(
                    "Completa l'installazione nel gestore software, poi riavvia Studio.",
                    "Complete the installation in the software manager, then restart Studio."
                )
                .to_string(),
            ),
        });
    }
    #[allow(unreachable_code)]
    Err(crate::tr!(
        format!("Installazione automatica non supportata su {}", _os),
        format!("Automatic installation is not supported on {}", _os)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn appimage_sostituita_in_modo_atomico() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!(
            "omp-studio-appimage-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(dir.join("download")).unwrap();
        let target = dir.join("OMP-Studio.AppImage");
        std::fs::write(&target, b"vecchia").unwrap();
        let downloaded = dir.join("download").join("omp-studio_1.7.0_amd64.AppImage");
        std::fs::write(&downloaded, b"nuova versione").unwrap();
        let sha = compute_file_sha256(&downloaded).unwrap();

        // Hash errato: il file in uso resta intatto e niente residui `.new`.
        let err = replace_appimage_atomically(&downloaded, &target, &"0".repeat(64));
        assert!(err.is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"vecchia");
        assert!(!dir.join("OMP-Studio.AppImage.new").exists());

        replace_appimage_atomically(&downloaded, &target, &sha).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"nuova versione");
        let mode = std::fs::metadata(&target).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o755);
        assert!(!dir.join("OMP-Studio.AppImage.new").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// RV-U1: due controlli con versioni diverse (uno locale, uno chiesto
    /// dall'altra macchina) non devono sovrascriversi l'hash a vicenda.
    #[test]
    fn expected_hashes_are_kept_per_download_url() {
        let mut expected = std::collections::HashMap::new();
        let local = StudioReleaseAsset {
            name: "OMP.Studio_1.11.0_aarch64.dmg".into(), size: 1,
            download_url: "https://github.com/x/releases/assets/1".into(),
            sha256: Some("a".repeat(64)),
        };
        let remote = StudioReleaseAsset {
            name: "OMP.Studio_1.12.0-nightly.7_x64-setup.exe".into(), size: 2,
            download_url: "https://github.com/x/releases/assets/2".into(),
            sha256: Some("b".repeat(64)),
        };
        record_expected_hash(&mut expected, &local);
        record_expected_hash(&mut expected, &remote);
        // Il controllo dell'altra macchina non ha cancellato quello locale.
        assert_eq!(expected_hash_for(&expected, &local.download_url), Some("a".repeat(64).as_str()));
        assert_eq!(expected_hash_for(&expected, &remote.download_url), Some("b".repeat(64).as_str()));
        // Un URL mai controllato non ha un hash: la richiesta non lo inventa.
        assert_eq!(expected_hash_for(&expected, "https://github.com/x/releases/assets/3"), None);
        // Un asset senza hash verificato non scrive una voce vuota.
        let mut unhashed = local.clone();
        unhashed.sha256 = None;
        record_expected_hash(&mut expected, &unhashed);
        assert_eq!(expected.len(), 2);
    }

    /// Operazione di prova con un segno di vita recente.
    fn test_operation(id: &str, origin: UpdateOperationOrigin) -> UpdateOperation {
        UpdateOperation {
            id: id.to_string(),
            origin,
            version: Some("1.11.0".to_string()),
            touched_at: Instant::now(),
            target_path: None,
        }
    }

    fn test_package(operation_id: &str) -> VerifiedInstaller {
        VerifiedInstaller {
            path: std::env::temp_dir().join(format!("omp-studio-test-{operation_id}.bin")),
            sha256: "a".repeat(64),
            operation_id: operation_id.to_string(),
        }
    }

    #[test]
    fn a_download_is_refused_while_an_installation_runs() {
        let state = StudioUpdaterState::new();
        state.installing.store(true, Ordering::SeqCst);
        assert!(begin_download(&state, "local-1", UpdateOperationOrigin::Local).is_err());
        assert!(!state.is_downloading.load(Ordering::SeqCst), "il download non e' nemmeno partito");
        state.installing.store(false, Ordering::SeqCst);
        assert!(begin_download(&state, "local-1", UpdateOperationOrigin::Local).is_ok());
        assert!(state.is_downloading.load(Ordering::SeqCst));
        // Un secondo download mentre il primo gira viene rifiutato.
        assert!(begin_download(&state, "local-2", UpdateOperationOrigin::Local).is_err());
    }

    /// S11-U1: il pacchetto di un aggiornamento in attesa appartiene a quella
    /// richiesta. Un download locale o remoto successivo non lo sostituisce e
    /// non si installa al posto suo.
    #[test]
    fn un_pacchetto_in_attesa_appartiene_alla_sua_richiesta() {
        let state = StudioUpdaterState::new();
        *state.active_update.lock() =
            Some(test_operation("A", UpdateOperationOrigin::Remote));
        *state.verified_installer.lock() = Some(test_package("A"));

        assert!(
            begin_download(&state, "B", UpdateOperationOrigin::Local).is_err(),
            "un download locale non prende il posto di A"
        );
        assert!(
            begin_download(&state, "B", UpdateOperationOrigin::Remote).is_err(),
            "nemmeno una seconda richiesta remota"
        );
        assert_eq!(state.active_update.lock().as_ref().map(|op| op.id.as_str()), Some("A"));
        assert_eq!(
            state.verified_installer.lock().as_ref().map(|pkg| pkg.operation_id.as_str()),
            Some("A"),
            "il pacchetto verificato resta quello di A"
        );
        assert!(!state.is_downloading.load(Ordering::SeqCst));

        // Un evento tardivo di una richiesta mai registrata non apre nulla.
        *state.active_update.lock() = None;
        *state.verified_installer.lock() = None;
        assert!(begin_download(&state, "vecchia", UpdateOperationOrigin::Remote).is_err());

        // La richiesta remota registrata invece scarica con il proprio id.
        *state.active_update.lock() = Some(test_operation("A", UpdateOperationOrigin::Remote));
        assert!(begin_download(&state, "A", UpdateOperationOrigin::Remote).is_ok());
        assert!(state.is_downloading.load(Ordering::SeqCst));
    }

    /// S11-U1: solo l'installazione della richiesta a cui appartiene il
    /// pacchetto puo' usarlo.
    #[test]
    fn nessun_pacchetto_di_un_altra_richiesta_si_installa() {
        let state = StudioUpdaterState::new();
        assert_eq!(package_for_installation(&state.active_update, &state.verified_installer, "A"), Err("missing"));

        *state.active_update.lock() = Some(test_operation("A", UpdateOperationOrigin::Local));
        *state.verified_installer.lock() = Some(test_package("A"));
        assert!(package_for_installation(&state.active_update, &state.verified_installer, "A").is_ok());
        assert_eq!(
            package_for_installation(&state.active_update, &state.verified_installer, "B"),
            Err("foreign")
        );

        *state.verified_installer.lock() = Some(test_package("B"));
        assert_eq!(
            package_for_installation(&state.active_update, &state.verified_installer, "A"),
            Err("foreign"),
            "l'id dell'operazione nel pacchetto conta, non solo quello attivo"
        );
    }

    /// S11-U1: quindici minuti con lo stesso lavoro attivo non liberano
    /// l'operazione; la libera solo il silenzio o un esito terminale.
    #[test]
    fn un_attesa_lunga_non_libera_l_operazione() {
        let now = Instant::now();
        let mut old = test_operation("A", UpdateOperationOrigin::Remote);
        old.touched_at = now - Duration::from_secs(20 * 60);

        assert!(operation_is_alive(&old, true, false, false, now), "download in corso");
        assert!(operation_is_alive(&old, false, true, false, now), "installazione in corso");
        assert!(!operation_is_alive(&old, false, false, false, now), "senza nessuno che la segue");

        let stale_status = RemoteUpdateStatus {
            operation_id: "A".into(),
            version: "1.11.0".into(),
            requested_by: "w".into(),
            phase: "waiting".into(),
            waiting_for: vec!["agents".into()],
            error: None,
            progress: None,
            changed_at: Some(now - Duration::from_secs(20 * 60)),
        };
        assert!(remote_status_is_active(&stale_status, true, now), "sta ancora lavorando");
        assert!(!remote_status_is_active(&stale_status, false, now), "abbandono");
        // Il segno di vita di chi segue rinnova lo stato: oltre i quindici
        // minuti l'attesa continua e non scade.
        let mut heartbeat = stale_status.clone();
        heartbeat.changed_at = Some(now - Duration::from_secs(5));
        assert!(remote_status_is_active(&heartbeat, false, now));

        // Una richiesta nuova aspetta se A sta installando, anche se il suo
        // riscontro e' vecchio.
        let active = test_operation("A", UpdateOperationOrigin::Remote);
        assert_eq!(
            remote_request_refusal(Some(&stale_status), Some(&active), false, true, false, now),
            Some("in-progress")
        );
        // Un pacchetto locale pronto blocca la richiesta remota anche dopo i
        // quindici minuti: aspetta una decisione dell'utente, non un lavoro.
        let mut local = test_operation("L", UpdateOperationOrigin::Local);
        local.touched_at = now - Duration::from_secs(20 * 60);
        assert_eq!(
            remote_request_refusal(None, Some(&local), false, false, true, now),
            Some("prepared")
        );
        // Lo stesso pacchetto senza il file pronto segue la regola del silenzio.
        assert_eq!(
            remote_request_refusal(None, Some(&local), false, false, false, now),
            None
        );
        // Operazione silenziosa e nessun pacchetto: la nuova richiesta passa.
        assert_eq!(
            remote_request_refusal(None, Some(&old), false, false, false, now),
            None
        );
    }

    /// T11-U1: un pacchetto scaricato qui e lasciato su «Piu' tardi» aspetta
    /// una decisione dell'utente. Dopo quindici minuti la macchina non si
    /// libera da sola: una richiesta remota riceve uno stato esplicito e non
    /// sostituisce l'operazione ne' cancella il pacchetto gia' verificato.
    #[test]
    fn un_pacchetto_locale_pronto_non_scade_e_non_si_sostituisce() {
        let now = Instant::now();
        let state = StudioUpdaterState::new();
        let mut local = test_operation("L", UpdateOperationOrigin::Local);
        local.touched_at = now - Duration::from_secs(20 * 60);
        *state.active_update.lock() = Some(local);
        *state.verified_installer.lock() = Some(test_package("L"));
        let remote = Mutex::new(None);

        assert_eq!(
            begin_remote_update(&state, &remote, "R", "1.11.0", "pc", now),
            Err("prepared"),
            "la richiesta remota dice che c'e' gia' un aggiornamento in preparazione"
        );
        assert_eq!(
            state.active_update.lock().as_ref().map(|op| op.id.as_str()),
            Some("L"),
            "l'operazione locale non e' stata sostituita"
        );
        assert_eq!(
            state.verified_installer.lock().as_ref().map(|pkg| pkg.operation_id.as_str()),
            Some("L"),
            "il pacchetto scaricato qui resta suo"
        );
        assert!(remote.lock().is_none(), "nessuna richiesta remota registrata");

        // Il segno di vita dell'attesa locale rinnova la stessa operazione:
        // resta viva anche senza un pacchetto ancora pronto.
        complete_operation(&state.active_update, "L");
        let mut waiting = test_operation("W", UpdateOperationOrigin::Local);
        waiting.touched_at = now - Duration::from_secs(20 * 60);
        *state.active_update.lock() = Some(waiting);
        touch_operation(&state.active_update, "W", now);
        assert!(
            operation_is_alive(state.active_update.lock().as_ref().unwrap(), false, false, false, now),
            "l'attesa locale che manda il battito non scade"
        );

        // Annullato il pacchetto, la macchina torna libera per la richiesta
        // remota, che ora prende il posto dell'attesa silenziosa.
        *state.active_update.lock() = None;
        *state.verified_installer.lock() = None;
        let mut silent = test_operation("S", UpdateOperationOrigin::Local);
        silent.touched_at = now - Duration::from_secs(20 * 60);
        *state.active_update.lock() = Some(silent);
        assert_eq!(begin_remote_update(&state, &remote, "R", "1.11.0", "pc", now), Ok(()));
        assert_eq!(
            state.active_update.lock().as_ref().map(|op| op.id.as_str()),
            Some("R")
        );
        assert_eq!(
            remote.lock().as_ref().map(|status| status.operation_id.as_str()),
            Some("R")
        );
    }

    /// S11-U1: il riscontro di un'altra richiesta non cambia lo stato.
    #[test]
    fn un_report_tardivo_di_un_altra_richiesta_non_cambia_lo_stato() {
        let now = Instant::now();
        let mut remote = Some(RemoteUpdateStatus {
            operation_id: "A".into(),
            version: "1.11.0".into(),
            requested_by: "w".into(),
            phase: "waiting".into(),
            waiting_for: vec!["agents".into()],
            error: None,
            progress: None,
            changed_at: Some(now),
        });
        let before = remote.clone();

        assert!(!apply_remote_report(
            &mut remote,
            "B",
            "failed",
            Vec::new(),
            Some("errore di B".into()),
            now + Duration::from_secs(1),
        ));
        assert_eq!(remote, before, "lo stato di A non e' cambiato");

        assert!(apply_remote_report(
            &mut remote,
            "A",
            "installing",
            Vec::new(),
            None,
            now + Duration::from_secs(2),
        ));
        assert_eq!(remote.as_ref().map(|status| status.phase.as_str()), Some("installing"));
    }

    /// AGG-013: chi ha chiesto l'aggiornamento legge la percentuale del proprio
    /// scarico, che sparisce quando la fase cambia.
    #[test]
    fn lo_stato_remoto_riporta_l_avanzamento_del_proprio_scarico() {
        let now = Instant::now();
        let mut remote = Some(RemoteUpdateStatus {
            operation_id: "A".into(),
            phase: "starting".into(),
            ..Default::default()
        });
        let progress = |remote: &Option<RemoteUpdateStatus>| remote.as_ref().and_then(|status| status.progress);

        note_remote_progress(&mut remote, "A", 10, 100);
        assert_eq!(progress(&remote), None, "non sta ancora scaricando");
        assert!(apply_remote_report(&mut remote, "A", "downloading", Vec::new(), None, now));
        note_remote_progress(&mut remote, "B", 90, 100);
        note_remote_progress(&mut remote, "A", 10, 0);
        assert_eq!(progress(&remote), None, "altra richiesta o dimensione ignota");
        note_remote_progress(&mut remote, "A", 42, 100);
        assert_eq!(progress(&remote), Some(42));
        assert!(apply_remote_report(&mut remote, "A", "waiting", Vec::new(), None, now));
        assert_eq!(progress(&remote), None);
    }

    /// S11-U1: il completamento di un download annullato, o l'annullamento di
    /// un'altra richiesta, non resuscita un pacchetto ne' libera l'operazione.
    #[test]
    fn il_completamento_tardivo_non_resuscita_il_pacchetto() {
        let state = StudioUpdaterState::new();
        *state.active_update.lock() = Some(test_operation("A", UpdateOperationOrigin::Remote));
        *state.verified_installer.lock() = Some(test_package("A"));

        assert!(!store_verified_package(
            &state.active_update,
            &state.verified_installer,
            "B",
            test_package("B"),
        ));
        assert_eq!(
            state.verified_installer.lock().as_ref().map(|pkg| pkg.operation_id.as_str()),
            Some("A"),
            "il pacchetto di A resta quello di A"
        );

        release_operation(&state.active_update, &state.is_downloading, "B");
        assert_eq!(
            state.active_update.lock().as_ref().map(|op| op.id.as_str()),
            Some("A"),
            "un annullamento vecchio non libera A"
        );

        complete_operation(&state.active_update, "A");
        assert!(state.active_update.lock().is_none(), "l'esito di A libera la macchina");
    }

    /// S11-U1: una finestra ricaricata puo' rifare il proprio download locale,
    /// ma non tocca un pacchetto remoto in attesa.
    #[test]
    fn un_download_locale_sostituisce_solo_il_proprio_pacchetto() {
        let state = StudioUpdaterState::new();
        *state.active_update.lock() = Some(test_operation("L1", UpdateOperationOrigin::Local));
        *state.verified_installer.lock() = Some(test_package("L1"));

        assert!(begin_download(&state, "L2", UpdateOperationOrigin::Local).is_ok());
        assert_eq!(state.active_update.lock().as_ref().map(|op| op.id.as_str()), Some("L2"));
        assert!(state.verified_installer.lock().is_none(), "il pacchetto vecchio non resta");
    }

    /// S11-U1: gli eventi di progresso portano l'operazione che li ha
    /// prodotti, cosi' chi aspetta il proprio pacchetto ignora gli altri.
    #[test]
    fn il_progresso_dichiara_l_operazione() {
        let progress = StudioDownloadProgress::new(
            "A",
            "downloading",
            50,
            100,
            10,
            None,
        );
        let json = serde_json::to_value(&progress).unwrap();
        assert_eq!(json["operation_id"], "A");
        assert_eq!(json["percentage"], 50.0);
        assert_eq!(progress.total_bytes, 100);
        // Un totale sconosciuto non divide per zero.
        let unknown = StudioDownloadProgress::new("A", "error", 7, 0, 0, Some("x".into()));
        assert_eq!(unknown.total_bytes, 0);
        assert_eq!(unknown.percentage, 0.0);
    }

    #[test]
    fn install_outcome_serializzato_in_camel_case() {
        let json = serde_json::to_value(StudioInstallOutcome {
            manual_completion_required: true,
            message: Some("x".to_string()),
        })
        .unwrap();
        assert_eq!(json["manualCompletionRequired"], true);
        assert_eq!(json["message"], "x");
    }

    #[test]
    fn test_normalize_version() {
        assert_eq!(normalize_version("v0.3.1"), "0.3.1");
        assert_eq!(normalize_version("V1.0.0"), "1.0.0");
        assert_eq!(normalize_version("  v0.2.0  "), "0.2.0");
        assert_eq!(normalize_version("0.3.0"), "0.3.0");
    }

    #[test]
    fn test_nightly_version_ordering() {
        assert_eq!(
            compare_versions("1.0.2-nightly.743", "1.0.1"),
            Some(std::cmp::Ordering::Greater)
        );
        assert_eq!(
            compare_versions("1.0.2-nightly.743", "1.0.2-nightly.742"),
            Some(std::cmp::Ordering::Greater)
        );
        assert_eq!(
            compare_versions("1.0.2", "1.0.2-nightly.743"),
            Some(std::cmp::Ordering::Greater)
        );
        assert_eq!(
            compare_versions("1.1.0", "1.0.2-nightly.743"),
            Some(std::cmp::Ordering::Greater)
        );
    }

    /// AGG-011: chi ha una 2.1.0.N riceve la 2.0.0.N e qualunque stabile dopo.
    #[test]
    fn le_nightly_del_vecchio_schema_precedono_quelle_nuove() {
        let ordered = [
            "2.0.0", "2.1.0-nightly.2", "2.1.0-nightly.3", "2.0.1-nightly.4", "2.0.1-nightly.10",
            "2.0.1", "2.0.2-nightly.1", "2.1.0", "2.1.1-nightly.1",
        ];
        for pair in ordered.windows(2) {
            assert_eq!(compare_versions(pair[1], pair[0]), Some(std::cmp::Ordering::Greater), "{pair:?}");
        }
    }

    /// AGG-015: il caso reale, un PC con la 2.0.2 e un Mac con la 2.0.2.3.
    #[test]
    fn una_versione_inferiore_non_e_mai_un_aggiornamento() {
        assert!(!is_update("2.0.2", "2.0.3-nightly.3"));
        assert!(!is_update("2.0.3-nightly.2", "2.0.3-nightly.3"));
        assert!(!is_update("2.0.2", "2.0.2"));
        assert!(is_update("2.0.3-nightly.3", "2.0.2"));
        assert!(is_update("2.0.3", "2.0.3-nightly.3"));
    }

    #[test]
    fn test_parse_sha256_digest_formats() {
        let valid_hex = "1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad";
        assert_eq!(parse_sha256_digest(valid_hex), Some(valid_hex.to_string()));
        assert_eq!(
            parse_sha256_digest(&format!("sha256:{}", valid_hex)),
            Some(valid_hex.to_string())
        );
        assert_eq!(
            parse_sha256_digest(&format!("SHA256: {}", valid_hex.to_uppercase())),
            Some(valid_hex.to_string())
        );

        // Invalid cases
        assert_eq!(parse_sha256_digest("not-a-hash"), None);
        assert_eq!(parse_sha256_digest("1d96d7"), None); // Too short
        assert_eq!(
            parse_sha256_digest("1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006zg"),
            None
        ); // Non-hex char
    }

    #[test]
    fn test_extract_hash_from_checksum_file() {
        let file_content = r#"
# Checksums for OMP Studio
1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad  OMP-Studio_0.3.1_x64-setup.exe
b0613893715ab033d81414c1f905a91e76710ed06c03815d700d62cc76403b5b *OMP.Studio_1.1.0_universal.dmg
"#;
        assert_eq!(
            extract_hash_from_checksum_file(file_content, "OMP-Studio_0.3.1_x64-setup.exe"),
            Some("1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string())
        );
        assert_eq!(
            extract_hash_from_checksum_file(file_content, "OMP.Studio_1.1.0_universal.dmg"),
            Some("b0613893715ab033d81414c1f905a91e76710ed06c03815d700d62cc76403b5b".to_string())
        );
        assert_eq!(
            extract_hash_from_checksum_file(file_content, "non-existent.exe"),
            None
        );

        // Single hash line format
        let single_line = "1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad\n";
        assert_eq!(
            extract_hash_from_checksum_file(single_line, "any-file.exe"),
            Some("1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string())
        );
    }

    #[test]
    fn test_is_trusted_download_url() {
        assert!(is_trusted_download_url(
            "https://github.com/Bodyes26/OMP-Studio/releases/download/v1.1.0/OMP.Studio_1.1.0_x64-setup.exe"
        ));
        assert!(is_trusted_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345"
        ));
        assert!(is_trusted_download_url(
            "https://api.github.com/repos/Bodyes26/OMP-Studio/releases/assets/721157636"
        ));
        assert!(!is_trusted_download_url(
            "https://api.github.com/repos/other-user/other-repo/releases/assets/1"
        )); // Asset API di un altro repo

        // Rejected URLs
        assert!(!is_trusted_download_url(
            "http://github.com/Bodyes26/OMP-Studio/releases/download/v1.1.0/file.exe"
        )); // HTTP insecure
        assert!(!is_trusted_download_url(
            "https://malicious.com/malware.exe"
        )); // Unknown domain
        assert!(!is_trusted_download_url(
            "https://github.com/other-user/other-repo/releases/download/v1.0/file.exe"
        )); // Wrong repo
        assert!(!is_trusted_download_url("not-a-url"));
    }

    #[test]
    fn test_sanitize_installer_filename() {
        assert_eq!(
            sanitize_installer_filename("OMP.Studio_1.1.0_x64-setup.exe").unwrap(),
            "OMP.Studio_1.1.0_x64-setup.exe"
        );
        assert_eq!(
            sanitize_installer_filename("OMP.Studio_universal.dmg").unwrap(),
            "OMP.Studio_universal.dmg"
        );
        assert_eq!(
            sanitize_installer_filename("omp-studio.AppImage").unwrap(),
            "omp-studio.AppImage"
        );

        // Path traversal rejection
        assert!(sanitize_installer_filename("../../malicious.exe").is_err());
        assert!(sanitize_installer_filename("..\\..\\malicious.exe").is_err());
        assert!(sanitize_installer_filename("folder/malicious.exe").is_err());

        // Dangerous / invalid extensions rejection
        assert!(sanitize_installer_filename("script.bat").is_err());
        assert!(sanitize_installer_filename("script.ps1").is_err());
        assert!(sanitize_installer_filename("payload.dll").is_err());
        assert!(sanitize_installer_filename("evil.vbs").is_err());

        // Dangerous characters
        assert!(sanitize_installer_filename("test;calc.exe").is_err());
        assert!(sanitize_installer_filename("test&calc.exe").is_err());
        assert!(sanitize_installer_filename("test|calc.exe").is_err());
    }

    #[test]
    fn test_compute_file_sha256() {
        let temp_dir = std::env::temp_dir().join("omp-studio-test-sha256");
        let _ = std::fs::create_dir_all(&temp_dir);
        let test_file = temp_dir.join("test_file.txt");

        // Hash of "hello world\n": a948904f2f0f479b8f8197694b30184b0d2ed1c1cd2a1ec0fb85d299a192a447
        std::fs::write(&test_file, b"hello world\n").unwrap();

        let hash = compute_file_sha256(&test_file).unwrap();
        assert_eq!(
            hash,
            "a948904f2f0f479b8f8197694b30184b0d2ed1c1cd2a1ec0fb85d299a192a447"
        );

        let _ = std::fs::remove_file(&test_file);
        let _ = std::fs::remove_dir(&temp_dir);
    }

    #[test]
    fn test_pick_best_asset_windows() {
        let assets = vec![
            GithubAsset {
                name: "OMP-Studio_0.3.1_x64-setup.exe".to_string(),
                size: 65432100,
                browser_download_url: "https://github.com/Bodyes26/OMP-Studio/releases/download/v0.3.1/OMP-Studio_0.3.1_x64-setup.exe".to_string(),
                url: String::new(),
                digest: Some("sha256:1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string()),
            },
            GithubAsset {
                name: "OMP-Studio_0.3.1_x64.msi".to_string(),
                size: 67432100,
                browser_download_url: "https://github.com/Bodyes26/OMP-Studio/releases/download/v0.3.1/OMP-Studio_0.3.1_x64.msi".to_string(),
                url: String::new(),
                digest: None,
            },
        ];

        let picked = pick_best_asset_for(&assets, "windows", "x86_64");
        assert!(picked.is_some());
        let asset = picked.unwrap();
        assert!(asset.name.contains("setup.exe"));
        assert_eq!(
            asset.sha256,
            Some("1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string())
        );
    }

    #[test]
    fn test_pick_best_asset_rejects_other_operating_systems() {
        let mac_assets = vec![GithubAsset {
            name: "OMP.Studio_0.8.1_aarch64.dmg".to_string(),
            size: 12_000_000,
            browser_download_url: "https://example.invalid/OMP.Studio_0.8.1_aarch64.dmg"
                .to_string(),
            url: String::new(),
            digest: None,
        }];
        let windows_assets = vec![GithubAsset {
            name: "OMP-Studio_0.8.1_x64-setup.exe".to_string(),
            size: 15_000_000,
            browser_download_url: "https://example.invalid/OMP-Studio_0.8.1_x64-setup.exe"
                .to_string(),
            url: String::new(),
            digest: None,
        }];

        assert!(pick_best_asset_for(&mac_assets, "windows", "x86_64").is_none());
        assert!(pick_best_asset_for(&windows_assets, "macos", "aarch64").is_none());
    }

    #[test]
    fn test_pick_versioned_asset_ignora_installer_di_build_precedenti() {
        // La prerelease 'nightly' e' un tag mobile: puo' conservare gli installer di
        // build precedenti. GitHub restituisce gli asset in ordine alfabetico, quindi
        // il primo .exe della lista e' il piu' vecchio.
        let assets = vec![
            GithubAsset {
                name: "OMP.Studio_1.1.1-nightly.1787735049853_x64-setup.exe".to_string(),
                size: 11_616_362,
                browser_download_url: "https://example.invalid/vecchio_x64-setup.exe".to_string(),
                url: String::new(),
                digest: Some(
                    "sha256:dd86554bb75e9bdb802a6d0edafac2bd20cce602c605a69d35e7d03837c820c8"
                        .to_string(),
                ),
            },
            GithubAsset {
                name: "OMP.Studio_1.1.1-nightly.1787753960479_x64-setup.exe".to_string(),
                size: 9_803_289,
                browser_download_url: "https://example.invalid/nuovo_x64-setup.exe".to_string(),
                url: String::new(),
                digest: Some(
                    "sha256:878c0fa0dad081109b6f1cad9583d4dea5403fbaafbfb9e3065fbffb5718ae3f"
                        .to_string(),
                ),
            },
        ];

        let picked = pick_versioned_asset_for(
            &assets,
            "1.1.1-nightly.1787753960479",
            StudioUpdateChannel::Nightly,
            "windows",
            "x86_64",
        )
        .expect("asset selezionato");
        assert_eq!(
            picked.name,
            "OMP.Studio_1.1.1-nightly.1787753960479_x64-setup.exe"
        );
        assert_eq!(
            picked.sha256,
            Some("878c0fa0dad081109b6f1cad9583d4dea5403fbaafbfb9e3065fbffb5718ae3f".to_string())
        );

        // Nightly senza l'installer della versione annunciata (elenco asset in
        // cache, pubblicazione in corso): nessun download, invece di un installer
        // di una build precedente gia' cancellato da GitHub (404).
        assert!(pick_versioned_asset_for(
            &assets,
            "1.1.1-nightly.9999999999999",
            StudioUpdateChannel::Nightly,
            "windows",
            "x86_64",
        )
        .is_none());

        // Stabile: si torna alla scelta per sistema operativo invece di lasciare
        // l'utente senza aggiornamento.
        let fallback = pick_versioned_asset_for(
            &assets,
            "9.9.9",
            StudioUpdateChannel::Stable,
            "windows",
            "x86_64",
        )
        .expect("fallback per sistema operativo");
        assert!(fallback.name.ends_with("_x64-setup.exe"));
    }

    #[test]
    fn test_sanitize_installer_filename_edge_cases() {
        assert!(sanitize_installer_filename("C:malicious.exe").is_err());
        assert!(sanitize_installer_filename("D:\\updates\\setup.exe").is_err());
        assert!(sanitize_installer_filename("setup.exe\0.msi").is_err());
        assert!(sanitize_installer_filename("setup.exe ").is_ok()); // Trimmed
        assert!(sanitize_installer_filename("   ").is_err());
    }

    #[test]
    fn test_extract_hash_multiline_variations() {
        let content = "\n\n# Header comment\n\n  \n  1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad   target.exe  \n";
        assert_eq!(
            extract_hash_from_checksum_file(content, "target.exe"),
            Some("1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string())
        );
    }

    #[test]
    fn test_nightly_manifest_sha256_parsing() {
        let json = r#"{
            "version": "1.1.1-nightly.12345",
            "commit": "abcdef123456",
            "published_at": "2026-08-26T12:00:00Z",
            "sha256": "1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad"
        }"#;
        let manifest: NightlyManifest = serde_json::from_str(json).unwrap();
        assert_eq!(manifest.version, "1.1.1-nightly.12345");
        assert_eq!(
            manifest.sha256,
            Some("1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string())
        );
    }

    #[test]
    fn test_safe_temp_updates_dir_exists() {
        let temp_dir = get_safe_temp_updates_dir().unwrap();
        assert!(temp_dir.exists());
        assert!(temp_dir.ends_with("omp-studio-updates"));
    }

    #[test]
    fn pulizia_update_tiene_nuovo_e_installer_della_versione_in_uso() {
        let t = |secs: u64| SystemTime::UNIX_EPOCH + Duration::from_secs(secs);
        let files = vec![
            ("OMP.Studio_1.9.0_x64-setup.exe".to_string(), t(1)),
            ("OMP.Studio_1.10.0_x64-setup.exe".to_string(), t(2)),
            ("OMP.Studio_1.10.1-nightly.5_x64-setup.exe".to_string(), t(3)),
            ("OMP.Studio_1.10.1-nightly.6_x64-setup.exe".to_string(), t(4)),
            ("vecchio.exe.downloading".to_string(), t(5)),
        ];
        let mut pruned = installers_to_prune(
            &files,
            "OMP.Studio_1.10.1-nightly.6_x64-setup.exe",
            "1.10.0",
        );
        pruned.sort();
        assert_eq!(
            pruned,
            vec![
                "OMP.Studio_1.10.1-nightly.5_x64-setup.exe",
                "OMP.Studio_1.9.0_x64-setup.exe",
                "vecchio.exe.downloading",
            ]
        );
    }

    #[test]
    fn pulizia_update_senza_versione_in_uso_tiene_il_piu_recente() {
        let t = |secs: u64| SystemTime::UNIX_EPOCH + Duration::from_secs(secs);
        let files = vec![
            ("OMP.Studio_1.8.0_x64-setup.exe".to_string(), t(1)),
            ("OMP.Studio_1.9.0_x64-setup.exe".to_string(), t(2)),
            ("OMP.Studio_2.0.0_x64-setup.exe".to_string(), t(3)),
        ];
        let pruned = installers_to_prune(&files, "OMP.Studio_2.0.0_x64-setup.exe", "1.0.0");
        assert_eq!(pruned, vec!["OMP.Studio_1.8.0_x64-setup.exe"]);
        assert!(installers_to_prune(&files[2..], "OMP.Studio_2.0.0_x64-setup.exe", "1.0.0").is_empty());
    }

    #[test]
    fn test_extract_hash_linux_deb_and_appimage_distinct() {
        let sums_content = r#"
3a5f8a129d2bf941f2a36b33379201509930f78bd3ff727924c203a6eb294cbe  omp-studio_1.2.2-nightly_amd64.deb
8e4b2d119c8eb2198217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad  omp-studio_1.2.2-nightly_amd64.AppImage
b0613893715ab033d81414c1f905a91e76710ed06c03815d700d62cc76403b5b  OMP.Studio_1.2.2-nightly_universal.dmg
1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad  OMP-Studio_1.2.2-nightly_x64-setup.exe
"#;
        let deb_hash =
            extract_hash_from_checksum_file(sums_content, "omp-studio_1.2.2-nightly_amd64.deb");
        let appimage_hash = extract_hash_from_checksum_file(
            sums_content,
            "omp-studio_1.2.2-nightly_amd64.AppImage",
        );
        let dmg_hash =
            extract_hash_from_checksum_file(sums_content, "OMP.Studio_1.2.2-nightly_universal.dmg");
        let exe_hash =
            extract_hash_from_checksum_file(sums_content, "OMP-Studio_1.2.2-nightly_x64-setup.exe");

        assert_eq!(
            deb_hash,
            Some("3a5f8a129d2bf941f2a36b33379201509930f78bd3ff727924c203a6eb294cbe".to_string())
        );
        assert_eq!(
            appimage_hash,
            Some("8e4b2d119c8eb2198217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string())
        );
        assert_eq!(
            dmg_hash,
            Some("b0613893715ab033d81414c1f905a91e76710ed06c03815d700d62cc76403b5b".to_string())
        );
        assert_eq!(
            exe_hash,
            Some("1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string())
        );
        assert_ne!(deb_hash, appimage_hash);
    }

    #[test]
    fn test_nightly_manifest_checksums_map() {
        let json = r#"{
            "version": "1.2.2-nightly.1788273000000",
            "commit": "abcdef123456",
            "published_at": "2026-09-01T12:00:00Z",
            "checksums": {
                "omp-studio_1.2.2-nightly_amd64.deb": "3a5f8a129d2bf941f2a36b33379201509930f78bd3ff727924c203a6eb294cbe",
                "omp-studio_1.2.2-nightly_amd64.AppImage": "8e4b2d119c8eb2198217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad"
            },
            "sha256": "3a5f8a129d2bf941f2a36b33379201509930f78bd3ff727924c203a6eb294cbe"
        }"#;
        let manifest: NightlyManifest = serde_json::from_str(json).unwrap();
        assert_eq!(manifest.version, "1.2.2-nightly.1788273000000");
        assert_eq!(
            manifest
                .checksums
                .get("omp-studio_1.2.2-nightly_amd64.deb")
                .map(|s| s.as_str()),
            Some("3a5f8a129d2bf941f2a36b33379201509930f78bd3ff727924c203a6eb294cbe")
        );
        assert_eq!(
            manifest
                .checksums
                .get("omp-studio_1.2.2-nightly_amd64.AppImage")
                .map(|s| s.as_str()),
            Some("8e4b2d119c8eb2198217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad")
        );
    }

    #[test]
    fn il_token_va_solo_all_api_di_github() {
        assert!(is_github_api("https://api.github.com/repos/o/r/releases/assets/1"));
        for url in [
            "http://api.github.com/repos/o/r",
            "https://github.com/o/r/releases/download/nightly/nightly.json",
            "https://api.github.com.example.com/repos/o/r",
            "https://release-assets.githubusercontent.com/x",
        ] {
            assert!(!is_github_api(url), "{url}");
        }
    }

    #[test]
    fn solo_la_quota_esaurita_dice_quando_riprovare() {
        let headers = |remaining: &str| {
            let mut map = reqwest::header::HeaderMap::new();
            map.insert("x-ratelimit-remaining", remaining.parse().unwrap());
            map.insert("x-ratelimit-reset", "1798714083".parse().unwrap());
            map
        };
        assert_eq!(rate_limit_reset(403, &headers("0")).map(|at| at.timestamp()), Some(1798714083));
        assert!(rate_limit_reset(429, &headers("0")).is_some());
        assert!(rate_limit_reset(403, &headers("12")).is_none());
        assert!(rate_limit_reset(404, &headers("0")).is_none());
        assert!(rate_limit_reset(403, &Default::default()).is_none());
    }

    #[test]
    fn changelog_url_accepts_only_commits_and_version_tags() {
        let commit = "a".repeat(40);
        assert_eq!(
            changelog_url("studio", &commit, true),
            Some(format!("https://raw.githubusercontent.com/{GITHUB_REPO}/{commit}/CHANGELOG.en.md"))
        );
        assert!(changelog_url("studio", "v1.12.0", false).unwrap().ends_with("/v1.12.0/CHANGELOG.md"));
        assert!(changelog_url("omp", "v19.8.11", true).unwrap().contains("/can1357/oh-my-pi/v19.8.11/"));
        for reference in ["main", "../../altro/repo/main", "v1.12", "v1.0.0/../../x", ""] {
            assert_eq!(changelog_url("studio", reference, false), None, "{reference}");
        }
        assert_eq!(changelog_url("altro", "v1.0.0", false), None);
    }

    #[test]
    fn test_extract_hash_rejects_ambiguous_or_mismatched() {
        let multiline_content = "1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad  file1.exe\n2d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad  file2.exe";
        // Non-matching file in multiline should be rejected (None)
        assert_eq!(
            extract_hash_from_checksum_file(multiline_content, "file3.exe"),
            None
        );
    }
}
