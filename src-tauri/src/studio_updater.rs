use futures_util::StreamExt;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const GITHUB_REPO: &str = "Bodyes26/OMP-Studio";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StudioReleaseAsset {
    pub name: String,
    pub size: u64,
    pub download_url: String,
    pub content_type: Option<String>,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StudioDownloadProgress {
    pub status: String, // "downloading" | "finished" | "error" | "cancelled"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percentage: f64,
    pub speed_bytes_per_sec: u64,
    pub error: Option<String>,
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
    pub content_type: Option<String>,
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
}

#[derive(Debug, Clone)]
pub struct VerifiedInstaller {
    pub path: PathBuf,
    pub sha256: String,
}

pub struct StudioUpdaterState {
    pub is_downloading: Arc<AtomicBool>,
    pub cancel_flag: Arc<AtomicBool>,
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
        content_type: a.content_type.clone(),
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

fn github_get(
    client: &reqwest::Client,
    url: &str,
    current_version: &str,
) -> reqwest::RequestBuilder {
    client
        .get(url)
        .header("User-Agent", format!("omp-studio-app/{}", current_version))
        .header("Accept", "application/vnd.github.v3+json")
        .header("Cache-Control", "no-cache, no-store, must-revalidate")
        .header("Pragma", "no-cache")
}

async fn fetch_latest_stable_release(
    client: &reqwest::Client,
    current_version: &str,
) -> Result<Option<GithubRelease>, String> {
    let url = format!(
        "https://api.github.com/repos/{}/releases/latest",
        GITHUB_REPO
    );
    let response = github_get(client, &url, current_version)
        .send()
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
        return Err(crate::tr!(
            format!("GitHub API ha risposto con errore HTTP {}", response.status()),
            format!("GitHub API answered with HTTP error {}", response.status())
        ));
    }

    // Se non esiste una "latest", la lista resta il fallback. Le prerelease
    // non devono mai entrare nel canale stabile.
    let list_url = format!("https://api.github.com/repos/{}/releases", GITHUB_REPO);
    let list_response = github_get(client, &list_url, current_version)
        .send()
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Errore nella connessione a GitHub: {}", e),
                format!("Error connecting to GitHub: {}", e)
            )
        })?;

    if !list_response.status().is_success() {
        return Err(crate::tr!(
            format!("GitHub API ha risposto con codice {}", list_response.status()),
            format!("GitHub API answered with code {}", list_response.status())
        ));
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
    client: &reqwest::Client,
    current_version: &str,
) -> Result<Option<StudioReleaseCandidate>, String> {
    let url = format!(
        "https://api.github.com/repos/{}/releases/tags/nightly",
        GITHUB_REPO
    );
    let response = github_get(client, &url, current_version)
        .send()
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
        return Err(crate::tr!(
            format!(
                "GitHub API ha risposto con errore HTTP {} per il canale nightly",
                response.status()
            ),
            format!(
                "GitHub API answered with HTTP error {} for the nightly channel",
                response.status()
            )
        ));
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
    let fresh_response = github_get(client, &fresh_url, current_version)
        .send()
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile contattare GitHub per la nightly: {}", e),
                format!("Could not reach GitHub for the nightly build: {}", e)
            )
        })?;
    if !fresh_response.status().is_success() {
        return Err(crate::tr!(
            format!(
                "GitHub API ha risposto con errore HTTP {} per la release nightly",
                fresh_response.status()
            ),
            format!(
                "GitHub API answered with HTTP error {} for the nightly release",
                fresh_response.status()
            )
        ));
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
    let manifest_response = if manifest_asset.url.is_empty() {
        github_get(
            client,
            &manifest_asset.browser_download_url,
            current_version,
        )
    } else {
        client
            .get(&manifest_asset.url)
            .header("User-Agent", format!("omp-studio-app/{}", current_version))
            .header("Accept", "application/octet-stream")
            .header("Cache-Control", "no-cache, no-store, must-revalidate")
            .header("Pragma", "no-cache")
    }
    .send()
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Impossibile scaricare il manifest nightly: {}", e),
            format!("Could not download the nightly manifest: {}", e)
        )
    })?;

    if !manifest_response.status().is_success() {
        return Err(crate::tr!(
            format!(
                "Download del manifest nightly fallito con HTTP {}",
                manifest_response.status()
            ),
            format!(
                "Nightly manifest download failed with HTTP {}",
                manifest_response.status()
            )
        ));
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
    }))
}
fn compare_versions(left: &str, right: &str) -> Option<std::cmp::Ordering> {
    let left = semver::Version::parse(normalize_version(left)).ok()?;
    let right = semver::Version::parse(normalize_version(right)).ok()?;
    Some(left.cmp(&right))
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
    }
}

/// Tenta di risolvere il checksum SHA256 per l'asset selezionato consultando manifest o file compagni.
async fn resolve_asset_sha256(
    client: &reqwest::Client,
    asset: &mut StudioReleaseAsset,
    all_assets: &[GithubAsset],
    manifest_checksums: &std::collections::HashMap<String, String>,
    manifest_sha256: Option<&str>,
    current_version: &str,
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
        if let Ok(res) = github_get(client, &companion.browser_download_url, current_version)
            .send()
            .await
        {
            if res.status().is_success() {
                if let Ok(text) = res.text().await {
                    if let Some(hash) = extract_hash_from_checksum_file(&text, clean_name) {
                        asset.sha256 = Some(hash);
                        return;
                    }
                }
            }
        }
    }

    // 3. Cerca manifest globale SHA256SUMS / checksums.txt
    if let Some(sums_asset) = all_assets.iter().find(|a| {
        let n = a.name.to_lowercase();
        n == "sha256sums" || n == "sha256sums.txt" || n == "checksums.txt"
    }) {
        if let Ok(res) = github_get(client, &sums_asset.browser_download_url, current_version)
            .send()
            .await
        {
            if res.status().is_success() {
                if let Ok(text) = res.text().await {
                    if let Some(hash) = extract_hash_from_checksum_file(&text, clean_name) {
                        asset.sha256 = Some(hash);
                        return;
                    }
                }
            }
        }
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

/// Precondizioni di un download (RV-U3): nessuna installazione in corso e un
/// solo download alla volta.
fn begin_download(state: &StudioUpdaterState) -> Result<(), String> {
    if state.installing.load(Ordering::SeqCst) {
        return Err(crate::tr!(
            "Un'installazione e' in corso: riprova quando Studio ha finito",
            "An installation is in progress: retry when Studio has finished"
        )
        .to_string());
    }
    if state
        .is_downloading
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(crate::tr!(
            "Un download e' gia' in corso",
            "A download is already in progress"
        )
        .to_string());
    }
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
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| {
            crate::tr!(
                format!("Impossibile inizializzare client HTTP: {}", e),
                format!("Could not initialize the HTTP client: {}", e)
            )
        })?;

    let preferred = preferred_version.as_deref().map(normalize_version);
    let stable = async {
        if let Some(version) = preferred.filter(|v| semver::Version::parse(v).is_ok_and(|parsed| parsed.pre.is_empty())) {
            let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/tags/v{version}");
            let response = github_get(&client, &url, current_version).send().await.map_err(|error| error.to_string())?;
            if response.status().is_success() {
                let release: GithubRelease = response.json().await.map_err(|error| error.to_string())?;
                if !release.draft && !release.prerelease && normalize_version(&release.tag_name) == version {
                    return Ok(Some(release));
                }
            } else if response.status() != reqwest::StatusCode::NOT_FOUND {
                return Err(format!("GitHub returned {}", response.status()));
            }
        }
        fetch_latest_stable_release(&client, current_version).await
    }.await?.map(|release| StudioReleaseCandidate {
        version: normalize_version(&release.tag_name).to_string(),
        published_at: release.published_at.clone(),
        release,
        channel: StudioUpdateChannel::Stable,
        manifest_checksums: std::collections::HashMap::new(),
        manifest_sha256: None,
    });

    let nightly = if channel == StudioUpdateChannel::Nightly {
        fetch_nightly_release(&client, current_version).await?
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

    let relation = compare_versions(&candidate.version, current_version);
    let exact = Some(candidate.version.as_str()) == preferred;
    let has_update = match relation {
        Some(std::cmp::Ordering::Greater) => true,
        Some(std::cmp::Ordering::Less) => exact,
        Some(std::cmp::Ordering::Equal) => false,
        None => candidate.version != normalize_version(current_version),
    };
    let ahead_of_channel = relation == Some(std::cmp::Ordering::Less);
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
            current_version,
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
    })
}

/// Scarica l'asset dell'aggiornamento emettendo eventi di progresso all'interfaccia con validazione di integrita'.
#[tauri::command]
pub async fn start_studio_update_download(
    app: AppHandle,
    state: State<'_, StudioUpdaterState>,
    download_url: String,
    filename: String,
    expected_sha256: Option<String>,
) -> Result<String, String> {
    // 1. Un'installazione in corso usa l'installer gia' verificato (RV-U3), e
    // un solo download alla volta.
    begin_download(&state)?;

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
                state.is_downloading.store(false, Ordering::SeqCst);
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
            state.is_downloading.store(false, Ordering::SeqCst);
            return Err(crate::tr!(
                "Checksum SHA256 non disponibile per questa release. Per motivi di sicurezza l'installazione è rifiutata.",
                "No SHA256 checksum available for this release. Installation is refused for security reasons."
            )
            .to_string());
        }
    };

    // 3. Confinamento URL di download: solo server GitHub ufficiali
    if !is_trusted_download_url(&download_url) {
        state.is_downloading.store(false, Ordering::SeqCst);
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
            state.is_downloading.store(false, Ordering::SeqCst);
            return Err(crate::tr!(
                format!("Nome file installer non sicuro: {}", e),
                format!("Unsafe installer file name: {}", e)
            ));
        }
    };

    let temp_dir = match get_safe_temp_updates_dir() {
        Ok(d) => d,
        Err(e) => {
            state.is_downloading.store(false, Ordering::SeqCst);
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
    *state.verified_installer.lock() = None;
    *state.current_target_path.lock() = Some(target_path.clone());

    let is_downloading = Arc::clone(&state.is_downloading);
    let cancel_flag = Arc::clone(&state.cancel_flag);
    let verified_installer = Arc::clone(&state.verified_installer);
    let current_target_path = Arc::clone(&state.current_target_path);
    let app_handle = app.clone();
    let target_path_for_thread = target_path.clone();
    let part_path_for_thread = part_path.clone();
    let target_path_str = target_path.to_string_lossy().to_string();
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

        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                cleanup_temp_files();
                *current_target_path.lock() = None;
                is_downloading.store(false, Ordering::SeqCst);
                let _ = app_handle.emit(
                    "studio_update_progress",
                    StudioDownloadProgress {
                        status: "error".to_string(),
                        downloaded_bytes: 0,
                        total_bytes: 0,
                        percentage: 0.0,
                        speed_bytes_per_sec: 0,
                        error: Some(crate::tr!(
                            format!("Errore inizializzazione client: {}", e),
                            format!("Client initialization error: {}", e)
                        )),
                    },
                );
                return;
            }
        };

        // L'endpoint API dell'asset restituisce il file solo con questo Accept
        // e rifiuta le richieste senza User-Agent.
        let response = match client
            .get(&download_url)
            .header("User-Agent", format!("omp-studio-app/{}", env!("CARGO_PKG_VERSION")))
            .header("Accept", "application/octet-stream")
            .send()
            .await
        {
            Ok(res) if res.status().is_success() => res,
            Ok(res) => {
                cleanup_temp_files();
                *current_target_path.lock() = None;
                is_downloading.store(false, Ordering::SeqCst);
                let _ = app_handle.emit(
                    "studio_update_progress",
                    StudioDownloadProgress {
                        status: "error".to_string(),
                        downloaded_bytes: 0,
                        total_bytes: 0,
                        percentage: 0.0,
                        speed_bytes_per_sec: 0,
                        error: Some(crate::tr!(
                            format!(
                                "Server di download ha risposto con codice {}",
                                res.status()
                            ),
                            format!("Download server answered with code {}", res.status())
                        )),
                    },
                );
                return;
            }
            Err(e) => {
                cleanup_temp_files();
                *current_target_path.lock() = None;
                is_downloading.store(false, Ordering::SeqCst);
                let _ = app_handle.emit(
                    "studio_update_progress",
                    StudioDownloadProgress {
                        status: "error".to_string(),
                        downloaded_bytes: 0,
                        total_bytes: 0,
                        percentage: 0.0,
                        speed_bytes_per_sec: 0,
                        error: Some(crate::tr!(
                            format!("Errore connessione durante il download: {}", e),
                            format!("Connection error during the download: {}", e)
                        )),
                    },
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
                is_downloading.store(false, Ordering::SeqCst);
                let _ = app_handle.emit(
                    "studio_update_progress",
                    StudioDownloadProgress {
                        status: "error".to_string(),
                        downloaded_bytes: 0,
                        total_bytes: total_size,
                        percentage: 0.0,
                        speed_bytes_per_sec: 0,
                        error: Some(crate::tr!(
                            format!("Impossibile creare il file temporaneo su disco: {}", e),
                            format!("Could not create the temporary file on disk: {}", e)
                        )),
                    },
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
                cleanup_temp_files();
                *current_target_path.lock() = None;
                *verified_installer.lock() = None;
                is_downloading.store(false, Ordering::SeqCst);
                let _ = app_handle.emit(
                    "studio_update_progress",
                    StudioDownloadProgress {
                        status: "cancelled".to_string(),
                        downloaded_bytes,
                        total_bytes: total_size,
                        percentage: if total_size > 0 {
                            (downloaded_bytes as f64 / total_size as f64) * 100.0
                        } else {
                            0.0
                        },
                        speed_bytes_per_sec: 0,
                        error: None,
                    },
                );
                return;
            }

            match chunk_res {
                Ok(chunk) => {
                    if let Err(e) = file.write_all(&chunk).await {
                        drop(file);
                        cleanup_temp_files();
                        *current_target_path.lock() = None;
                        *verified_installer.lock() = None;
                        is_downloading.store(false, Ordering::SeqCst);
                        let _ = app_handle.emit(
                            "studio_update_progress",
                            StudioDownloadProgress {
                                status: "error".to_string(),
                                downloaded_bytes,
                                total_bytes: total_size,
                                percentage: if total_size > 0 {
                                    (downloaded_bytes as f64 / total_size as f64) * 100.0
                                } else {
                                    0.0
                                },
                                speed_bytes_per_sec: 0,
                                error: Some(crate::tr!(
                                    format!("Errore di scrittura su disco: {}", e),
                                    format!("Disk write error: {}", e)
                                )),
                            },
                        );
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

                        let percentage = if total_size > 0 {
                            ((downloaded_bytes as f64 / total_size as f64) * 100.0).min(100.0)
                        } else {
                            0.0
                        };

                        let _ = app_handle.emit(
                            "studio_update_progress",
                            StudioDownloadProgress {
                                status: "downloading".to_string(),
                                downloaded_bytes,
                                total_bytes: total_size,
                                percentage,
                                speed_bytes_per_sec: current_speed,
                                error: None,
                            },
                        );
                    }
                }
                Err(e) => {
                    drop(file);
                    cleanup_temp_files();
                    *current_target_path.lock() = None;
                    *verified_installer.lock() = None;
                    is_downloading.store(false, Ordering::SeqCst);
                    let _ = app_handle.emit(
                        "studio_update_progress",
                        StudioDownloadProgress {
                            status: "error".to_string(),
                            downloaded_bytes,
                            total_bytes: total_size,
                            percentage: if total_size > 0 {
                                (downloaded_bytes as f64 / total_size as f64) * 100.0
                            } else {
                                0.0
                            },
                            speed_bytes_per_sec: 0,
                            error: Some(crate::tr!(
                                format!("Errore durante la ricezione dati: {}", e),
                                format!("Error while receiving data: {}", e)
                            )),
                        },
                    );
                    return;
                }
            }
        }

        if let Err(e) = file.flush().await {
            drop(file);
            cleanup_temp_files();
            *current_target_path.lock() = None;
            *verified_installer.lock() = None;
            is_downloading.store(false, Ordering::SeqCst);
            let _ = app_handle.emit(
                "studio_update_progress",
                StudioDownloadProgress {
                    status: "error".to_string(),
                    downloaded_bytes,
                    total_bytes: total_size,
                    percentage: 100.0,
                    speed_bytes_per_sec: 0,
                    error: Some(crate::tr!(
                        format!("Errore nel completamento scrittura file: {}", e),
                        format!("Error while finishing the file write: {}", e)
                    )),
                },
            );
            return;
        }

        drop(file);

        // Validazione finale del checksum SHA-256
        let computed_sha256 = format!("{:x}", hasher.finalize());
        if !computed_sha256.eq_ignore_ascii_case(&expected_hash) {
            cleanup_temp_files();
            *current_target_path.lock() = None;
            *verified_installer.lock() = None;
            is_downloading.store(false, Ordering::SeqCst);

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
            let _ = app_handle.emit(
                "studio_update_progress",
                StudioDownloadProgress {
                    status: "error".to_string(),
                    downloaded_bytes,
                    total_bytes: if total_size > 0 {
                        total_size
                    } else {
                        downloaded_bytes
                    },
                    percentage: 100.0,
                    speed_bytes_per_sec: 0,
                    error: Some(err_msg),
                },
            );
            return;
        }

        // Rinomina atomica da .downloading a file definitivo
        if let Err(e) = tokio::fs::rename(&part_path_for_thread, &target_path_for_thread).await {
            cleanup_temp_files();
            *current_target_path.lock() = None;
            *verified_installer.lock() = None;
            is_downloading.store(false, Ordering::SeqCst);
            let _ = app_handle.emit(
                "studio_update_progress",
                StudioDownloadProgress {
                    status: "error".to_string(),
                    downloaded_bytes,
                    total_bytes: total_size,
                    percentage: 100.0,
                    speed_bytes_per_sec: 0,
                    error: Some(crate::tr!(
                        format!("Impossibile finalizzare il file scaricato: {}", e),
                        format!("Could not finalize the downloaded file: {}", e)
                    )),
                },
            );
            return;
        }

        // Salva le informazioni del pacchetto verificato
        *verified_installer.lock() = Some(VerifiedInstaller {
            path: target_path_for_thread.clone(),
            sha256: computed_sha256,
        });
        *current_target_path.lock() = None;
        is_downloading.store(false, Ordering::SeqCst);

        let total_time = start_time.elapsed().as_secs_f64();
        let avg_speed = if total_time > 0.0 {
            (downloaded_bytes as f64 / total_time) as u64
        } else {
            0
        };

        let _ = app_handle.emit(
            "studio_update_progress",
            StudioDownloadProgress {
                status: "finished".to_string(),
                downloaded_bytes,
                total_bytes: if total_size > 0 {
                    total_size
                } else {
                    downloaded_bytes
                },
                percentage: 100.0,
                speed_bytes_per_sec: avg_speed,
                error: None,
            },
        );
    });

    Ok(target_path_str)
}

/// Aggiornamento chiesto da un'altra macchina (R-MI-38): stato letto da chi
/// l'ha chiesto per mostrare sulla tessera a che punto e' («in attesa che
/// finisca …»). Lo aggiorna la finestra, che sa cosa tiene occupata la
/// macchina (agenti, domande, file non salvati) e quando installare.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUpdateStatus {
    pub version: String,
    pub requested_by: String,
    /// `starting`, `downloading`, `waiting`, `installing`, `failed`,
    /// `manual`, `cancelled`. `manual` = l'installazione e' stata avviata ma
    /// Studio resta aperto (pacchetto .deb, uscita non autorizzata): una
    /// richiesta successiva puo' ripartire, e chi l'aveva chiesta smette di
    /// seguire. `cancelled` = chi doveva installare ha rinunciato.
    pub phase: String,
    #[serde(default)]
    pub waiting_for: Vec<String>,
    pub error: Option<String>,
    /// Quando la fase e' cambiata l'ultima volta. Non esce nel JSON: serve
    /// solo a far scadere una fase non terminale rimasta appesa (finestra
    /// chiusa a meta' installazione), che altrimenti rifiuterebbe ogni nuova
    /// richiesta fino al riavvio.
    #[serde(skip)]
    pub changed_at: Option<Instant>,
}

/// Oltre questo tempo una fase non terminale non blocca piu' un nuovo avvio:
/// un `installing` davvero in corso dura secondi, un riavvio al massimo un
/// minuto.
const REMOTE_UPDATE_STALE: Duration = Duration::from_secs(15 * 60);

/// Fasi dopo le quali una nuova richiesta e' ammessa.
fn remote_phase_is_terminal(phase: &str) -> bool {
    matches!(phase, "failed" | "manual" | "cancelled")
}

static REMOTE_UPDATE: Mutex<Option<RemoteUpdateStatus>> = Mutex::new(None);

/// Il mittente indica la versione confermata; URL e checksum sono risolti
/// nuovamente qui dal repository ufficiale.
#[tauri::command]
pub async fn studio_update_remote_start(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
    version: String,
    state: State<'_, StudioUpdaterState>,
) -> Result<(), String> {
    let requested_by = request
        .headers()
        .get("x-studio-authenticated-peer")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
        .ok_or("Remote updates can only be requested by another machine")?;
    let channel = if normalize_version(&version).contains("-nightly.") { StudioUpdateChannel::Nightly } else { StudioUpdateChannel::Stable };
    let info = check_studio_update(state, channel, Some(version.clone())).await?;
    if !info.has_update || info.latest_version != version {
        return Err("The confirmed update version is no longer available".into());
    }
    let asset = info.asset.filter(|asset| asset.sha256.is_some()).ok_or("The installer has no verified checksum")?;
    {
        let mut remote = REMOTE_UPDATE.lock();
        // Una fase terminale non blocca piu': senza `manual`/`cancelled` un
        // `installing` che non porta al riavvio (uscita non autorizzata,
        // pacchetto .deb) rifiutava ogni richiesta successiva fino al
        // riavvio di Studio (S2-09). Scade anche una fase non terminale
        // rimasta appesa oltre `REMOTE_UPDATE_STALE`.
        let busy = remote.as_ref().is_some_and(|status| {
            !remote_phase_is_terminal(&status.phase)
                && status
                    .changed_at
                    .is_none_or(|changed| changed.elapsed() < REMOTE_UPDATE_STALE)
        });
        if busy {
            return Err("A remote update is already in progress".into());
        }
        *remote = Some(RemoteUpdateStatus {
            version: version.clone(),
            requested_by: requested_by.clone(),
            phase: "starting".into(),
            waiting_for: Vec::new(),
            error: None,
            changed_at: Some(Instant::now()),
        });
    }
    if let Err(error) = app.emit(
        "studio-update:remote-install",
        serde_json::json!({ "version": version, "asset": asset, "requestedBy": requested_by }),
    ) {
        *REMOTE_UPDATE.lock() = None;
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn studio_update_remote_status() -> Option<RemoteUpdateStatus> {
    REMOTE_UPDATE.lock().clone()
}

/// La finestra riporta la fase dell'aggiornamento chiesto da fuori.
#[tauri::command]
pub fn studio_update_remote_report(phase: String, waiting_for: Vec<String>, error: Option<String>) {
    if let Some(status) = REMOTE_UPDATE.lock().as_mut() {
        status.phase = phase;
        status.waiting_for = waiting_for;
        status.error = error;
        status.changed_at = Some(Instant::now());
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

/// Annulla il download in corso se presente ed elimina ogni file temporaneo.
#[tauri::command]
pub async fn cancel_studio_update_download(
    state: State<'_, StudioUpdaterState>,
) -> Result<(), String> {
    state.cancel_flag.store(true, Ordering::SeqCst);

    if let Some(target) = state.current_target_path.lock().take() {
        let filename = target.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !filename.is_empty() {
            let temp_dir = target.parent().unwrap_or(&target);
            let part_path = temp_dir.join(format!("{}.downloading", filename));
            if part_path.exists() {
                let _ = std::fs::remove_file(&part_path);
            }
        }
        if target.exists() {
            let _ = std::fs::remove_file(&target);
        }
    }

    if let Some(verified) = state.verified_installer.lock().take() {
        if verified.path.exists() {
            let _ = std::fs::remove_file(&verified.path);
        }
    }

    state.is_downloading.store(false, Ordering::SeqCst);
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
) -> Result<StudioInstallOutcome, String> {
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
    let verified = {
        let guard = state.verified_installer.lock();
        match guard.as_ref() {
            Some(v) => v.clone(),
            None => {
                return Err(crate::tr!(
                    "Nessun pacchetto di aggiornamento verificato trovato su disco. Riprova a scaricarlo con verifica di integrità.",
                    "No verified update package found on disk. Try downloading it again with the integrity check."
                )
                .to_string());
            }
        }
    };

    let installer_path = verified.path;
    if !installer_path.exists() {
        *state.verified_installer.lock() = None;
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
        *state.verified_installer.lock() = None;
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
            *state.verified_installer.lock() = None;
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
            *state.verified_installer.lock() = None;
            return Err(crate::tr!(
                format!("Validazione dell'hash interrotta: {}", e),
                format!("Hash validation was interrupted: {}", e)
            ));
        }
    };

    if !disk_sha256.eq_ignore_ascii_case(&verified.sha256) {
        let _ = std::fs::remove_file(&installer_path);
        *state.verified_installer.lock() = None;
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
            *state.verified_installer.lock() = None;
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
                    *state.verified_installer.lock() = None;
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
            content_type: None, sha256: Some("a".repeat(64)),
        };
        let remote = StudioReleaseAsset {
            name: "OMP.Studio_1.12.0-nightly.7_x64-setup.exe".into(), size: 2,
            download_url: "https://github.com/x/releases/assets/2".into(),
            content_type: None, sha256: Some("b".repeat(64)),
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

    /// RV-U3: un download che parte mentre Studio installa cancellerebbe
    /// l'installer che l'installazione sta aprendo.
    #[test]
    fn a_download_is_refused_while_an_installation_runs() {
        let state = StudioUpdaterState::new();
        state.installing.store(true, Ordering::SeqCst);
        assert!(begin_download(&state).is_err());
        assert!(!state.is_downloading.load(Ordering::SeqCst), "il download non e' nemmeno partito");
        state.installing.store(false, Ordering::SeqCst);
        assert!(begin_download(&state).is_ok());
        assert!(state.is_downloading.load(Ordering::SeqCst));
        // Un secondo download mentre il primo gira viene rifiutato.
        assert!(begin_download(&state).is_err());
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
    fn test_semver_comparison() {
        let cur = semver::Version::parse(normalize_version("v0.3.0")).unwrap();
        let lat = semver::Version::parse(normalize_version("v0.3.1")).unwrap();
        assert!(lat > cur);

        let lat_major = semver::Version::parse(normalize_version("1.0.0")).unwrap();
        assert!(lat_major > cur);

        let lat_same = semver::Version::parse(normalize_version("0.3.0")).unwrap();
        assert!(!(lat_same > cur));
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
                content_type: Some("application/octet-stream".to_string()),
                digest: Some("sha256:1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad".to_string()),
            },
            GithubAsset {
                name: "OMP-Studio_0.3.1_x64.msi".to_string(),
                size: 67432100,
                browser_download_url: "https://github.com/Bodyes26/OMP-Studio/releases/download/v0.3.1/OMP-Studio_0.3.1_x64.msi".to_string(),
                url: String::new(),
                content_type: Some("application/octet-stream".to_string()),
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
            content_type: Some("application/x-apple-diskimage".to_string()),
            digest: None,
        }];
        let windows_assets = vec![GithubAsset {
            name: "OMP-Studio_0.8.1_x64-setup.exe".to_string(),
            size: 15_000_000,
            browser_download_url: "https://example.invalid/OMP-Studio_0.8.1_x64-setup.exe"
                .to_string(),
            url: String::new(),
            content_type: Some("application/octet-stream".to_string()),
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
                content_type: Some("application/x-msdownload".to_string()),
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
                content_type: Some("application/x-msdownload".to_string()),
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
    fn test_integrity_validation_mismatch_detected() {
        let temp_dir = std::env::temp_dir().join("omp-studio-test-mismatch");
        let _ = std::fs::create_dir_all(&temp_dir);
        let corrupted_file = temp_dir.join("corrupted.exe");
        std::fs::write(&corrupted_file, b"corrupted payload").unwrap();

        let computed_hash = compute_file_sha256(&corrupted_file).unwrap();
        let expected_hash = "1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad";

        assert!(!computed_hash.eq_ignore_ascii_case(expected_hash));

        let _ = std::fs::remove_file(&corrupted_file);
        let _ = std::fs::remove_dir(&temp_dir);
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
    fn test_extract_hash_rejects_ambiguous_or_mismatched() {
        let multiline_content = "1d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad  file1.exe\n2d96d74b47e829718217d7ff68bd3ff727924c203a6eb294cbe2fbf20d4006ad  file2.exe";
        // Non-matching file in multiline should be rejected (None)
        assert_eq!(
            extract_hash_from_checksum_file(multiline_content, "file3.exe"),
            None
        );
    }
}
