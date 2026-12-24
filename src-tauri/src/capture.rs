//! Cattura schermo per il composer (CMP-049): finestra di Studio, area o
//! finestra esterna, con scorciatoia globale configurabile.
//!
//! Su macOS si usa il programma di sistema `screencapture`: la sua modalita'
//! interattiva seleziona area o finestra anche di altre applicazioni, senza
//! toccare il fuoco di Studio. Su Windows si cattura con GDI (BitBlt per le
//! aree, PrintWindow per le finestre) e la scelta interattiva passa da una
//! finestra WebView trasparente a schermo intero (`static/capture-overlay.html`).
//!
//! Il risultato arriva al frontend come PNG in base64 e viene inserito nel
//! composer solo se c'e' un composer focalizzato: nessun invio implicito.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Evento emesso verso la finestra principale quando la cattura e' pronta.
pub const CAPTURE_EVENT: &str = "capture://captured";
/// Evento di errore/annullamento della cattura.
pub const CAPTURE_ERROR_EVENT: &str = "capture://error";
/// Etichetta della finestra di selezione su Windows.
pub const OVERLAY_LABEL: &str = "capture-overlay";
const DEFAULT_MODE: CaptureMode = CaptureMode::Area;

/// Esito di uno `screencapture` terminato con stato non zero: `Ok(())` e' un
/// annullamento (Esc senza file e senza stderr), `Err` un errore reale. Lo
/// stderr si guarda prima del file: un permesso negato o un guasto escono
/// senza creare il PNG e non devono diventare un annullamento silenzioso.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn interpret_screencapture_failure(file_exists: bool, stderr: &str) -> Result<(), String> {
    let stderr = stderr.trim();
    if !stderr.is_empty() {
        return Err(crate::tr!(
            format!("Cattura schermo non riuscita: {}", stderr),
            format!("Screen capture failed: {}", stderr)
        ));
    }
    if !file_exists {
        return Ok(());
    }
    Err(crate::tr!(
        "Cattura schermo non riuscita",
        "Screen capture failed"
    )
    .to_string())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptureMode {
    Window,
    Area,
    Studio,
}

impl CaptureMode {
    fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "window" => Ok(Self::Window),
            "area" => Ok(Self::Area),
            "studio" => Ok(Self::Studio),
            _ => Err(crate::tr!(
                format!("Modalita' di cattura sconosciuta: {raw}"),
                format!("Unknown capture mode: {raw}")
            )),
        }
    }

    #[cfg_attr(not(any(target_os = "macos", target_os = "windows")), allow(dead_code))]
    fn as_str(self) -> &'static str {
        match self {
            Self::Window => "window",
            Self::Area => "area",
            Self::Studio => "studio",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturePayload {
    pub name: String,
    pub mime: String,
    pub data_base64: String,
}

/// R-REM-39: immagine della sola finestra di Studio restituita al telefono
/// autorizzato. Viaggia nel risultato del comando; il relay non la conserva.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCapturePayload {
    pub mime_type: String,
    pub data: String,
    pub captured_at: u64,
}

/// Tetto della stringa base64: il frame del relay è 512 KiB e il resto del
/// risultato JSON pesa qualche centinaio di byte.
pub const REMOTE_CAPTURE_MAX_BASE64_CHARS: usize = 360_000;

/// Cattura la sola finestra principale di Studio per un telefono abilitato.
/// Se la cattura di quella singola finestra non è disponibile si rifiuta:
/// nessun ripiego sullo schermo intero o su un'area.
pub async fn capture_main_window_for_remote(
    app: AppHandle,
) -> Result<RemoteCapturePayload, String> {
    let capture_app = app.clone();
    let image = tokio::task::spawn_blocking(move || capture_main_window_strict(&capture_app))
        .await
        .map_err(|error| format!("capture task failed: {error}"))??;
    let (mime_type, data) = encode_remote_capture(image)?;
    let captured_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);
    Ok(RemoteCapturePayload {
        mime_type,
        data,
        captured_at,
    })
}

/// Riduce e ricodifica in JPEG finché l'immagine sta nel frame del relay.
pub fn encode_remote_capture(image: image::DynamicImage) -> Result<(String, String), String> {
    use image::imageops::FilterType;
    let (mut width, mut height) = (image.width(), image.height());
    if width == 0 || height == 0 {
        return Err(crate::tr!(
            "La finestra di Studio non ha un'area visibile",
            "The Studio window has no visible area"
        )
        .to_string());
    }
    let mut current = image;
    const MAX_EDGE: u32 = 1600;
    if width > MAX_EDGE || height > MAX_EDGE {
        let scale = MAX_EDGE as f64 / width.max(height) as f64;
        width = ((width as f64 * scale).round() as u32).max(1);
        height = ((height as f64 * scale).round() as u32).max(1);
        current = current.resize_exact(width, height, FilterType::Triangle);
    }
    for _ in 0..10 {
        let rgb = current.to_rgb8();
        for quality in [82u8, 72, 62, 52, 42] {
            let mut buffer = Vec::new();
            let mut encoder =
                image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buffer, quality);
            encoder.encode_image(&rgb).map_err(|error| {
                crate::tr!(
                    format!("Codifica della cattura fallita: {error}"),
                    format!("Encoding the capture failed: {error}")
                )
            })?;
            let base64_len = buffer.len().div_ceil(3) * 4;
            if base64_len <= REMOTE_CAPTURE_MAX_BASE64_CHARS {
                return Ok((
                    "image/jpeg".to_string(),
                    base64::engine::general_purpose::STANDARD.encode(buffer),
                ));
            }
        }
        let next_width = ((width as f64 * 0.75).round() as u32).max(320).min(width);
        let next_height = ((height as f64 * 0.75).round() as u32).max(240).min(height);
        if next_width == width && next_height == height {
            break;
        }
        width = next_width;
        height = next_height;
        current = current.resize_exact(width, height, FilterType::Triangle);
    }
    Err(crate::tr!(
        "La cattura della finestra è troppo grande per il collegamento al telefono",
        "The window capture is too large for the phone connection"
    )
    .to_string())
}

/// Cattura stretta della sola finestra di Studio, senza mai ripiegare sullo
/// schermo intero. Su piattaforme non supportate rifiuta.
#[allow(clippy::needless_return)]
fn capture_main_window_strict(app: &AppHandle) -> Result<image::DynamicImage, String> {
    #[cfg(target_os = "macos")]
    {
        let png = mac_capture::capture_window_only(app)?;
        return image::load_from_memory(&png).map_err(|error| {
            crate::tr!(
                format!("Cattura della finestra non leggibile: {error}"),
                format!("Window capture could not be decoded: {error}")
            )
        });
    }
    #[cfg(target_os = "windows")]
    {
        return win_capture::capture_main_window_only(app);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = app;
        Err(crate::tr!(
            "La cattura della finestra è disponibile solo su macOS e Windows",
            "Window capture is only available on macOS and Windows"
        )
        .to_string())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct CaptureError {
    pub message: String,
    pub cancelled: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayWindowDto {
    pub hwnd: String,
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayContextDto {
    pub mode: String,
    pub hint: String,
    pub width: f64,
    pub height: f64,
    pub windows: Vec<OverlayWindowDto>,
}

struct CaptureShortcutState {
    registered: Option<Shortcut>,
    mode: CaptureMode,
}

static SHORTCUT_STATE: Mutex<CaptureShortcutState> = Mutex::new(CaptureShortcutState {
    registered: None,
    mode: DEFAULT_MODE,
});
static BUSY: AtomicBool = AtomicBool::new(false);

enum CaptureStart {
    #[cfg_attr(not(any(target_os = "macos", target_os = "windows")), allow(dead_code))]
    Payload(CapturePayload),
    // Su macOS la selezione e' nativa e non passa mai dall'overlay di Studio.
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    Overlay,
    // Solo macOS segnala l'annullamento esplicito: l'overlay di Windows
    // chiude l'operazione da se'.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Cancelled,
}

fn current_mode() -> CaptureMode {
    SHORTCUT_STATE
        .lock()
        .map(|state| state.mode)
        .unwrap_or(DEFAULT_MODE)
}

fn register_shortcut(
    app: &AppHandle,
    shortcut: Option<&str>,
    mode: CaptureMode,
) -> Result<(), String> {
    let parsed = match shortcut.map(str::trim).filter(|raw| !raw.is_empty()) {
        Some(raw) => Some(raw.parse::<Shortcut>().map_err(|error| {
            crate::tr!(
                format!("Scorciatoia non valida: {error}"),
                format!("Invalid shortcut: {error}")
            )
        })?),
        None => None,
    };

    let mut state = SHORTCUT_STATE.lock().unwrap_or_else(|e| e.into_inner());
    if state.registered == parsed {
        state.mode = mode;
        return Ok(());
    }

    // Registra prima la nuova, cosi' un conflitto non disattiva quella che
    // stava gia' funzionando.
    if let Some(next) = parsed {
        if app.global_shortcut().is_registered(next) {
            return Err(crate::tr!(
                "Scorciatoia gia' in uso da un'altra funzione di Studio",
                "Shortcut already used by another Studio feature"
            )
            .to_string());
        }
        let handler_app = app.clone();
        app.global_shortcut()
            .on_shortcut(next, move |_app, _shortcut, event| {
                if event.state() == ShortcutState::Pressed {
                    let handle = handler_app.clone();
                    // La cattura interattiva puo' attendere la selezione:
                    // fuori dal thread dell'event loop.
                    std::thread::spawn(move || run_shortcut_capture(handle));
                }
            })
            .map_err(|error| {
                crate::tr!(
                    format!("Registrazione della scorciatoia fallita: {error}"),
                    format!("Shortcut registration failed: {error}")
                )
            })?;
    }

    if let Some(previous) = state.registered {
        let _ = app.global_shortcut().unregister(previous);
    }
    state.registered = parsed;
    state.mode = mode;
    Ok(())
}

fn run_shortcut_capture(app: AppHandle) {
    if BUSY.swap(true, Ordering::SeqCst) {
        return;
    }
    let mode = current_mode();
    match start_capture(&app, mode) {
        Ok(CaptureStart::Payload(payload)) => {
            BUSY.store(false, Ordering::SeqCst);
            deliver_payload(&app, payload);
        }
        // La finestra di selezione su Windows chiude l'operazione: BUSY resta
        // occupato finche' l'overlay non conferma o annulla.
        Ok(CaptureStart::Overlay) => {}
        Ok(CaptureStart::Cancelled) => {
            BUSY.store(false, Ordering::SeqCst);
        }
        Err(error) => {
            BUSY.store(false, Ordering::SeqCst);
            emit_error(&app, error, false);
        }
    }
}

// I rami per piattaforma escono con `return`: su ognuna resta un solo ramo compilato.
#[allow(clippy::needless_return)]
fn start_capture(app: &AppHandle, mode: CaptureMode) -> Result<CaptureStart, String> {
    #[cfg(target_os = "macos")]
    {
        return mac_capture::capture(app, mode).map(|payload| match payload {
            Some(payload) => CaptureStart::Payload(payload),
            None => CaptureStart::Cancelled,
        });
    }
    #[cfg(target_os = "windows")]
    {
        return win_capture::start(app, mode);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (app, mode);
        Err(crate::tr!(
            "La cattura schermo e' disponibile solo su macOS e Windows",
            "Screen capture is only available on macOS and Windows"
        )
        .to_string())
    }
}

fn focus_main(app: &AppHandle) {
    if crate::desktop_presence::show_main_window(app).is_ok() {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn deliver_payload(app: &AppHandle, payload: CapturePayload) {
    focus_main(app);
    let _ = app.emit_to("main", CAPTURE_EVENT, payload);
}

fn emit_error(app: &AppHandle, message: String, cancelled: bool) {
    let _ = app.emit_to(
        "main",
        CAPTURE_ERROR_EVENT,
        CaptureError { message, cancelled },
    );
}

/// Cattura richiesta dal menu del composer o dalle impostazioni. Restituisce
/// il payload subito per le catture non interattive; sui Windows la selezione
/// di area/finestra arriva poi con l'evento `capture://captured`.
#[tauri::command]
pub async fn capture_request(
    app: AppHandle,
    mode: String,
) -> Result<Option<CapturePayload>, String> {
    let mode = CaptureMode::parse(&mode)?;
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err(crate::tr!(
            "Una cattura e' gia' in corso",
            "A capture is already in progress"
        )
        .to_string());
    }
    let capture_app = app.clone();
    let outcome = tokio::task::spawn_blocking(move || start_capture(&capture_app, mode)).await;
    match outcome {
        Ok(Ok(CaptureStart::Payload(payload))) => {
            BUSY.store(false, Ordering::SeqCst);
            focus_main(&app);
            Ok(Some(payload))
        }
        Ok(Ok(CaptureStart::Overlay)) => Ok(None),
        Ok(Ok(CaptureStart::Cancelled)) => {
            BUSY.store(false, Ordering::SeqCst);
            Ok(None)
        }
        Ok(Err(error)) => {
            BUSY.store(false, Ordering::SeqCst);
            Err(error)
        }
        Err(error) => {
            BUSY.store(false, Ordering::SeqCst);
            Err(format!("capture task failed: {error}"))
        }
    }
}

/// Configura la scorciatoia globale di cattura e il modo predefinito.
#[tauri::command]
pub async fn capture_set_shortcut(
    app: AppHandle,
    shortcut: Option<String>,
    mode: Option<String>,
) -> Result<(), String> {
    let mode = match mode {
        Some(raw) => CaptureMode::parse(&raw)?,
        None => current_mode(),
    };
    register_shortcut(&app, shortcut.as_deref(), mode)
}

#[tauri::command]
pub async fn capture_overlay_context() -> Result<OverlayContextDto, String> {
    overlay_context_impl()
}

#[tauri::command]
pub async fn capture_overlay_commit(
    app: AppHandle,
    mode: String,
    hwnd: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    overlay_commit_impl(app, mode, hwnd, x, y, width, height).await
}

#[tauri::command]
pub async fn capture_overlay_cancel(app: AppHandle) -> Result<(), String> {
    overlay_cancel_impl(app).await
}

#[cfg(not(target_os = "windows"))]
fn overlay_context_impl() -> Result<OverlayContextDto, String> {
    Err(crate::tr!(
        "La selezione interattiva e' gestita dal sistema su questa piattaforma",
        "Interactive selection is handled by the system on this platform"
    )
    .to_string())
}

#[cfg(not(target_os = "windows"))]
async fn overlay_commit_impl(
    _app: AppHandle,
    _mode: String,
    _hwnd: Option<String>,
    _x: f64,
    _y: f64,
    _width: f64,
    _height: f64,
) -> Result<(), String> {
    overlay_context_impl().map(|_| ())
}

#[cfg(not(target_os = "windows"))]
async fn overlay_cancel_impl(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(OVERLAY_LABEL) {
        let _ = window.close();
    }
    BUSY.store(false, Ordering::SeqCst);
    Ok(())
}

#[cfg(target_os = "windows")]
fn overlay_context_impl() -> Result<OverlayContextDto, String> {
    win_capture::overlay_context()
}

#[cfg(target_os = "windows")]
async fn overlay_commit_impl(
    app: AppHandle,
    mode: String,
    hwnd: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    win_capture::overlay_commit(&app, &mode, hwnd, x, y, width, height).await
}

#[cfg(target_os = "windows")]
async fn overlay_cancel_impl(app: AppHandle) -> Result<(), String> {
    win_capture::overlay_cancel(&app).await
}

#[cfg_attr(not(any(target_os = "macos", target_os = "windows")), allow(dead_code))]
fn payload_from_png(mode: CaptureMode, png: Vec<u8>) -> CapturePayload {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    CapturePayload {
        name: format!("capture-{}-{stamp}.png", mode.as_str()),
        mime: "image/png".to_string(),
        data_base64: base64::engine::general_purpose::STANDARD.encode(png),
    }
}

// ---------------------------------------------------------------- PNG ------

// Codifica PNG usata dalle catture Windows/Linux; macOS riceve gia' un PNG.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn encode_png_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::ImageEncoder;

    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or_else(|| "capture image is too large".to_string())?;
    if width == 0 || height == 0 || rgba.len() != expected {
        return Err("capture image has invalid dimensions".to_string());
    }

    // Compressore zlib del crate image, gia' dipendenza: la cattura 4K resta
    // di pochi MB invece della copia RGBA grezza da decine di MB.
    let mut out = Vec::new();
    PngEncoder::new_with_quality(&mut out, CompressionType::Default, FilterType::Adaptive)
        .write_image(rgba, width, height, image::ExtendedColorType::Rgba8)
        .map_err(|error| {
            crate::tr!(
                format!("Codifica della cattura fallita: {error}"),
                format!("Encoding the capture failed: {error}")
            )
        })?;
    Ok(out)
}

// ------------------------------------------------------------- macOS -------

#[cfg(target_os = "macos")]
mod mac_capture {
    use super::*;
    use std::ffi::c_void;
    use std::path::PathBuf;
    use std::process::Command;
    use std::time::Duration;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }

    /// Controlla il permesso TCC prima di lanciare `screencapture`: senza
    /// Registrazione schermo il sistema puo' restituire un'immagine solo
    /// sfondo o fallire senza messaggio, e l'utente deve sapere dove attivarlo.
    fn ensure_screen_recording_access() -> Result<(), String> {
        if unsafe { CGPreflightScreenCaptureAccess() } {
            return Ok(());
        }
        // Il richiamo fa comparire Studio tra le app di Registrazione schermo.
        let _ = unsafe { CGRequestScreenCaptureAccess() };
        Err(crate::tr!(
            "Per catturare lo schermo concedi a Studio il permesso Registrazione schermo in Impostazioni di Sistema > Privacy e sicurezza > Registrazione schermo, poi riprova.",
            "To capture the screen, allow Studio Screen Recording in System Settings > Privacy & Security > Screen Recording, then try again."
        )
        .to_string())
    }

    pub(super) fn capture(
        app: &AppHandle,
        mode: CaptureMode,
    ) -> Result<Option<CapturePayload>, String> {
        ensure_screen_recording_access()?;
        let path = temp_path(mode);
        let _cleanup = TempCleanup(path.clone());

        // Catturare Studio quando e' ridotto o nascosto richiede una superficie:
        // lo si riporta visibile prima di chiedere lo screenshot alla finestra.
        if mode == CaptureMode::Studio {
            if let Some(window) = app.get_webview_window("main") {
                let minimized = window.is_minimized().unwrap_or(false);
                let visible = window.is_visible().unwrap_or(true);
                if minimized || !visible {
                    let _ = window.unminimize();
                    let _ = window.show();
                    std::thread::sleep(Duration::from_millis(180));
                }
            }
        }

        let mut command = Command::new("/usr/sbin/screencapture");
        command.arg("-x").arg("-t").arg("png");
        match mode {
            CaptureMode::Studio => {
                let number = window_number(app)?;
                command.arg("-o").arg(format!("-l{number}"));
            }
            CaptureMode::Area => {
                command.args(["-i", "-s"]);
            }
            CaptureMode::Window => {
                command.args(["-i", "-w", "-o"]);
            }
        }
        command.arg(&path);

        let output = command.output().map_err(|error| {
            crate::tr!(
                format!("Avvio di screencapture fallito: {error}"),
                format!("Failed to start screencapture: {error}")
            )
        })?;

        if !output.status.success() {
            // Esc nella selezione interattiva termina senza file: e' un annullamento.
            let stderr = String::from_utf8_lossy(&output.stderr);
            interpret_screencapture_failure(path.exists(), &stderr)?;
            return Ok(None);
        }

        let bytes = std::fs::read(&path).map_err(|error| {
            crate::tr!(
                format!("Lettura della cattura fallita: {error}"),
                format!("Reading the capture failed: {error}")
            )
        })?;
        if bytes.is_empty() {
            return Ok(None);
        }
        const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        if !bytes.starts_with(&PNG_SIGNATURE) {
            return Err(crate::tr!(
                "Il file catturato non e' un PNG valido",
                "The captured file is not a valid PNG"
            )
            .to_string());
        }
        Ok(Some(payload_from_png(mode, bytes)))
    }

    /// R-REM-39: cattura la sola finestra principale con `screencapture -l`,
    /// senza mostrarla, portarla in primo piano o ripiegare sullo schermo.
    pub(super) fn capture_window_only(app: &AppHandle) -> Result<Vec<u8>, String> {
        ensure_screen_recording_access()?;
        let number = window_number(app)?;
        let path = temp_path(CaptureMode::Studio);
        let _cleanup = TempCleanup(path.clone());
        let output = Command::new("/usr/sbin/screencapture")
            .arg("-x")
            .arg("-t")
            .arg("png")
            .arg("-o")
            .arg(format!("-l{number}"))
            .arg(&path)
            .output()
            .map_err(|error| {
                crate::tr!(
                    format!("Avvio di screencapture fallito: {error}"),
                    format!("Failed to start screencapture: {error}")
                )
            })?;
        if !output.status.success() || !path.exists() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(crate::tr!(
                format!(
                    "Cattura della finestra di Studio non riuscita: {}",
                    stderr.trim()
                ),
                format!("Capturing the Studio window failed: {}", stderr.trim())
            ));
        }
        let bytes = std::fs::read(&path).map_err(|error| {
            crate::tr!(
                format!("Lettura della cattura fallita: {error}"),
                format!("Reading the capture failed: {error}")
            )
        })?;
        const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        if bytes.is_empty() || !bytes.starts_with(&PNG_SIGNATURE) {
            return Err(crate::tr!(
                "La cattura della finestra non è un PNG valido",
                "The window capture is not a valid PNG"
            )
            .to_string());
        }
        Ok(bytes)
    }

    fn temp_path(mode: CaptureMode) -> PathBuf {
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S-%3f");
        std::env::temp_dir().join(format!("omp-studio-capture-{}-{stamp}.png", mode.as_str()))
    }

    /// Numero della NSWindow di Studio per `screencapture -l`: si chiede
    /// `windowNumber` all'oggetto AppKit senza aggiungere dipendenze Objective-C.
    fn window_number(app: &AppHandle) -> Result<isize, String> {
        let window = app.get_webview_window("main").ok_or_else(|| {
            crate::tr!("Finestra principale non trovata", "Main window not found").to_string()
        })?;
        let ns_window = window.ns_window().map_err(|error| {
            crate::tr!(
                format!("Finestra nativa non disponibile: {error}"),
                format!("Native window unavailable: {error}")
            )
        })?;
        #[link(name = "objc")]
        extern "C" {
            fn sel_registerName(name: *const std::os::raw::c_char) -> *mut c_void;
            fn objc_msgSend();
        }
        let selector_name = b"windowNumber\0";
        // SAFETY: il selettore esiste su NSWindow e `ns_window` e' un NSWindow valido.
        let selector = unsafe { sel_registerName(selector_name.as_ptr().cast()) };
        let send: unsafe extern "C" fn(*mut c_void, *mut c_void) -> isize = unsafe {
            std::mem::transmute::<
                unsafe extern "C" fn(),
                unsafe extern "C" fn(*mut c_void, *mut c_void) -> isize,
            >(objc_msgSend as unsafe extern "C" fn())
        };
        let number = unsafe { send(ns_window, selector) };
        if number <= 0 {
            return Err(crate::tr!(
                "Numero della finestra di Studio non disponibile",
                "Studio window number unavailable"
            )
            .to_string());
        }
        Ok(number)
    }

    struct TempCleanup(PathBuf);
    impl Drop for TempCleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
}

// ------------------------------------------------------------ Windows ------

#[cfg(target_os = "windows")]
mod win_capture {
    use super::*;
    use std::ffi::c_void;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT,
        DIB_RGB_COLORS, HBITMAP, HDC, RGBQUAD, ROP_CODE, SRCCOPY,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetCursorPos, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
        GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE, GW_OWNER,
        WS_EX_TOOLWINDOW,
    };

    #[link(name = "user32")]
    extern "system" {
        // PrintWindow sta nel modulo Xps di windows-sys, non abilitato qui:
        // la dichiarazione diretta evita di allargare le feature del crate.
        fn PrintWindow(hwnd: HWND, hdc: HDC, flags: u32) -> BOOL;
    }

    const PW_RENDERFULLCONTENT: u32 = 2;
    const MONITOR_UNUSED: BOOL = 1;

    struct RgbaImage {
        width: u32,
        height: u32,
        rgba: Vec<u8>,
    }

    struct EnumeratedWindow {
        hwnd: usize,
        title: String,
        rect: RECT,
    }

    struct OverlayState {
        mode: CaptureMode,
        monitor_x: i32,
        monitor_y: i32,
        monitor_width: i32,
        monitor_height: i32,
        scale: f64,
        windows: Vec<EnumeratedWindow>,
    }

    static OVERLAY: Mutex<Option<OverlayState>> = Mutex::new(None);
    static OVERLAY_LOCK: Mutex<()> = Mutex::new(());

    /// R-REM-39: usa solo `PrintWindow` sulla finestra principale. Se non
    /// riesce rifiuta la cattura: nessun `BitBlt` dallo schermo o dall'area.
    pub(super) fn capture_main_window_only(app: &AppHandle) -> Result<image::DynamicImage, String> {
        let window = app.get_webview_window("main").ok_or_else(|| {
            crate::tr!("Finestra principale non trovata", "Main window not found").to_string()
        })?;
        let hwnd = window.hwnd().map_err(|error| {
            crate::tr!(
                format!("Finestra nativa non disponibile: {error}"),
                format!("Native window unavailable: {error}")
            )
        })?;
        let image = capture_window_print_only(hwnd.0 as usize)?;
        let rgba = image::RgbaImage::from_raw(image.width, image.height, image.rgba)
            .ok_or_else(|| "invalid capture buffer".to_string())?;
        Ok(image::DynamicImage::ImageRgba8(rgba))
    }

    fn capture_window_print_only(hwnd_raw: usize) -> Result<RgbaImage, String> {
        let hwnd = hwnd_raw as HWND;
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
            return Err(crate::tr!(
                "Finestra di destinazione non disponibile",
                "Target window is not available"
            )
            .to_string());
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width <= 0 || height <= 0 {
            return Err(crate::tr!(
                "Finestra di destinazione senza area visibile",
                "Target window has no visible area"
            )
            .to_string());
        }
        capture_window_print(hwnd, width, height)
    }

    pub(super) fn start(app: &AppHandle, mode: CaptureMode) -> Result<CaptureStart, String> {
        match mode {
            CaptureMode::Studio => {
                let window = app.get_webview_window("main").ok_or_else(|| {
                    crate::tr!("Finestra principale non trovata", "Main window not found")
                        .to_string()
                })?;
                // Come su macOS: una finestra minimizzata o nascosta va
                // riportata visibile, altrimenti GetWindowRect/PrintWindow
                // non hanno una superficie da catturare.
                let minimized = window.is_minimized().unwrap_or(false);
                let visible = window.is_visible().unwrap_or(true);
                if minimized || !visible {
                    let _ = window.unminimize();
                    let _ = window.show();
                    std::thread::sleep(Duration::from_millis(180));
                }
                let hwnd = window.hwnd().map_err(|error| {
                    crate::tr!(
                        format!("Finestra nativa non disponibile: {error}"),
                        format!("Native window unavailable: {error}")
                    )
                })?;
                let image = capture_window(hwnd.0 as usize)?;
                let png = encode_png_rgba(image.width, image.height, &image.rgba)?;
                Ok(CaptureStart::Payload(payload_from_png(mode, png)))
            }
            CaptureMode::Area | CaptureMode::Window => start_overlay(app, mode),
        }
    }

    fn start_overlay(app: &AppHandle, mode: CaptureMode) -> Result<CaptureStart, String> {
        let _guard = OVERLAY_LOCK.lock().unwrap_or_else(|e| e.into_inner());

        // Un overlay ancora aperto appartiene a una selezione in corso: non lo
        // si sostituisce, altrimenti l'evento di distruzione cancellerebbe la
        // nuova selezione.
        if app.get_webview_window(OVERLAY_LABEL).is_some() {
            return Err(crate::tr!(
                "Una selezione di cattura e' gia' aperta",
                "A capture selection is already open"
            )
            .to_string());
        }
        let cursor = {
            let mut point = POINT { x: 0, y: 0 };
            // SAFETY: `point` e' una struttura valida; la chiamata la riempie.
            let ok = unsafe { GetCursorPos(&mut point) } != 0;
            ok.then_some(point)
        };
        let monitor = cursor
            .and_then(|point| {
                app.monitor_from_point(point.x as f64, point.y as f64)
                    .ok()
                    .flatten()
            })
            .or_else(|| app.primary_monitor().ok().flatten())
            .or_else(|| {
                app.available_monitors()
                    .ok()
                    .and_then(|mut monitors| monitors.drain(..).next())
            })
            .ok_or_else(|| {
                crate::tr!("Nessun monitor disponibile", "No monitor available").to_string()
            })?;
        let position = *monitor.position();
        let size = *monitor.size();
        let scale = monitor.scale_factor().max(0.5);
        let (monitor_x, monitor_y) = (position.x, position.y);
        let (monitor_width, monitor_height) = (size.width as i32, size.height as i32);

        let windows = if mode == CaptureMode::Window {
            enumerate_windows(monitor_x, monitor_y, monitor_width, monitor_height)
        } else {
            Vec::new()
        };

        {
            let mut state = OVERLAY.lock().unwrap_or_else(|e| e.into_inner());
            *state = Some(OverlayState {
                mode,
                monitor_x,
                monitor_y,
                monitor_width,
                monitor_height,
                scale,
                windows,
            });
        }

        let url = tauri::WebviewUrl::App("/capture-overlay.html".into());
        let builder = tauri::WebviewWindowBuilder::new(app, OVERLAY_LABEL, url)
            .title("OMP Studio Capture")
            .decorations(false)
            .transparent(true)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .closable(false)
            .shadow(false)
            .focused(true)
            .visible(false)
            .inner_size(1.0, 1.0);
        let window = match builder.build() {
            Ok(window) => window,
            Err(error) => {
                let mut state = OVERLAY.lock().unwrap_or_else(|e| e.into_inner());
                *state = None;
                return Err(crate::tr!(
                    format!("Creazione della selezione cattura fallita: {error}"),
                    format!("Creating the capture selector failed: {error}")
                ));
            }
        };
        let _ = window.set_position(tauri::PhysicalPosition::new(monitor_x, monitor_y));
        let _ = window.set_size(tauri::PhysicalSize::new(
            monitor_width.max(1) as u32,
            monitor_height.max(1) as u32,
        ));

        let event_app = app.clone();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let pending = OVERLAY
                    .lock()
                    .map(|mut state| state.take().is_some())
                    .unwrap_or(false);
                if pending {
                    BUSY.store(false, Ordering::SeqCst);
                    emit_error(&event_app, String::new(), true);
                }
            }
        });
        let _ = window.show();
        let _ = window.set_focus();
        Ok(CaptureStart::Overlay)
    }

    pub(super) fn overlay_context() -> Result<OverlayContextDto, String> {
        let state = OVERLAY.lock().unwrap_or_else(|e| e.into_inner());
        let state = state.as_ref().ok_or_else(|| {
            crate::tr!(
                "Nessuna selezione di cattura attiva",
                "No active capture selection"
            )
            .to_string()
        })?;
        let (hint, width, height) = match state.mode {
            CaptureMode::Window => (
                crate::tr!(
                    "Clicca una finestra. Esc annulla.",
                    "Click a window. Esc cancels."
                )
                .to_string(),
                state.monitor_width as f64 / state.scale,
                state.monitor_height as f64 / state.scale,
            ),
            _ => (
                crate::tr!(
                    "Trascina per scegliere l'area. Esc annulla.",
                    "Drag to choose the area. Esc cancels."
                )
                .to_string(),
                state.monitor_width as f64 / state.scale,
                state.monitor_height as f64 / state.scale,
            ),
        };
        let windows = state
            .windows
            .iter()
            .filter_map(|window| {
                let left = window.rect.left.max(state.monitor_x);
                let top = window.rect.top.max(state.monitor_y);
                let right = window.rect.right.min(state.monitor_x + state.monitor_width);
                let bottom = window
                    .rect
                    .bottom
                    .min(state.monitor_y + state.monitor_height);
                if right - left < 8 || bottom - top < 8 {
                    return None;
                }
                Some(OverlayWindowDto {
                    hwnd: window.hwnd.to_string(),
                    title: window.title.chars().take(90).collect(),
                    x: (left - state.monitor_x) as f64 / state.scale,
                    y: (top - state.monitor_y) as f64 / state.scale,
                    width: (right - left) as f64 / state.scale,
                    height: (bottom - top) as f64 / state.scale,
                })
            })
            .collect();
        Ok(OverlayContextDto {
            mode: state.mode.as_str().to_string(),
            hint,
            width,
            height,
            windows,
        })
    }

    pub(super) async fn overlay_commit(
        app: &AppHandle,
        mode: &str,
        hwnd_raw: Option<String>,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> Result<(), String> {
        let requested_mode = CaptureMode::parse(mode)?;
        let state = {
            let mut slot = OVERLAY.lock().unwrap_or_else(|e| e.into_inner());
            slot.take().ok_or_else(|| {
                crate::tr!(
                    "Nessuna selezione di cattura attiva",
                    "No active capture selection"
                )
                .to_string()
            })?
        };
        if state.mode != requested_mode {
            if let Some(window) = app.get_webview_window(OVERLAY_LABEL) {
                let _ = window.close();
            }
            BUSY.store(false, Ordering::SeqCst);
            return Err(crate::tr!(
                "Modalita' di cattura non coerente con la selezione",
                "Capture mode does not match the selection"
            )
            .to_string());
        }

        if let Some(window) = app.get_webview_window(OVERLAY_LABEL) {
            let _ = window.hide();
            let _ = window.close();
        }
        // Lascia al compositore il tempo di togliere l'overlay dallo schermo
        // prima della BitBlt, altrimenti la cattura conterrebbe la selezione.
        tokio::time::sleep(Duration::from_millis(150)).await;

        let capture_app = app.clone();
        let target_hwnd = hwnd_raw.and_then(|raw| raw.trim().parse::<usize>().ok());
        let outcome = tokio::task::spawn_blocking(move || -> Result<CapturePayload, String> {
            match state.mode {
                CaptureMode::Window => {
                    let target = target_hwnd.ok_or_else(|| {
                        crate::tr!("Finestra non indicata", "Window not specified").to_string()
                    })?;
                    let allowed = state.windows.iter().any(|window| window.hwnd == target);
                    if !allowed {
                        return Err(crate::tr!(
                            "Finestra non valida per la cattura",
                            "Invalid window for capture"
                        )
                        .to_string());
                    }
                    let image = capture_window(target)?;
                    let png = encode_png_rgba(image.width, image.height, &image.rgba)?;
                    Ok(payload_from_png(CaptureMode::Window, png))
                }
                _ => {
                    let scale = state.scale;
                    let px = state.monitor_x + (x.max(0.0) * scale).round() as i32;
                    let py = state.monitor_y + (y.max(0.0) * scale).round() as i32;
                    let pw = (width.max(0.0) * scale).round() as i32;
                    let ph = (height.max(0.0) * scale).round() as i32;
                    let right = (px + pw).min(state.monitor_x + state.monitor_width);
                    let bottom = (py + ph).min(state.monitor_y + state.monitor_height);
                    let px = px.max(state.monitor_x);
                    let py = py.max(state.monitor_y);
                    let w = right - px;
                    let h = bottom - py;
                    if w < 2 || h < 2 {
                        return Err(crate::tr!(
                            "Area di cattura troppo piccola",
                            "Capture area is too small"
                        )
                        .to_string());
                    }
                    let image = capture_screen_rect(px, py, w, h)?;
                    let png = encode_png_rgba(image.width, image.height, &image.rgba)?;
                    Ok(payload_from_png(CaptureMode::Area, png))
                }
            }
        })
        .await;

        BUSY.store(false, Ordering::SeqCst);
        match outcome {
            Ok(Ok(payload)) => {
                deliver_payload(&capture_app, payload);
                Ok(())
            }
            Ok(Err(error)) => {
                emit_error(&capture_app, error, false);
                Ok(())
            }
            Err(error) => {
                emit_error(&capture_app, format!("capture task failed: {error}"), false);
                Ok(())
            }
        }
    }

    pub(super) async fn overlay_cancel(app: &AppHandle) -> Result<(), String> {
        let pending = {
            let mut slot = OVERLAY.lock().unwrap_or_else(|e| e.into_inner());
            slot.take().is_some()
        };
        if let Some(window) = app.get_webview_window(OVERLAY_LABEL) {
            let _ = window.hide();
            let _ = window.close();
        }
        BUSY.store(false, Ordering::SeqCst);
        if pending {
            emit_error(app, String::new(), true);
        }
        Ok(())
    }

    fn enumerate_windows(
        monitor_x: i32,
        monitor_y: i32,
        monitor_width: i32,
        monitor_height: i32,
    ) -> Vec<EnumeratedWindow> {
        struct State {
            monitor_x: i32,
            monitor_y: i32,
            monitor_width: i32,
            monitor_height: i32,
            pid: u32,
            windows: Vec<EnumeratedWindow>,
        }
        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let state = &mut *(lparam as *mut State);
            if IsWindowVisible(hwnd) == 0 {
                return MONITOR_UNUSED;
            }
            let exstyle = GetWindowLongW(hwnd, GWL_EXSTYLE);
            if exstyle & (WS_EX_TOOLWINDOW as i32) != 0 {
                return MONITOR_UNUSED;
            }
            if !GetWindow(hwnd, GW_OWNER).is_null() {
                return MONITOR_UNUSED;
            }
            let length = GetWindowTextLengthW(hwnd);
            if length <= 0 {
                return MONITOR_UNUSED;
            }
            let mut buffer = vec![0u16; (length + 1) as usize];
            let copied = GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32);
            if copied <= 0 {
                return MONITOR_UNUSED;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == state.pid {
                return MONITOR_UNUSED;
            }
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return MONITOR_UNUSED;
            }
            if rect.right - rect.left < 24 || rect.bottom - rect.top < 24 {
                return MONITOR_UNUSED;
            }
            if rect.right <= state.monitor_x
                || rect.left >= state.monitor_x + state.monitor_width
                || rect.bottom <= state.monitor_y
                || rect.top >= state.monitor_y + state.monitor_height
            {
                return MONITOR_UNUSED;
            }
            state.windows.push(EnumeratedWindow {
                hwnd: hwnd as usize,
                title: String::from_utf16_lossy(&buffer[..copied as usize]),
                rect,
            });
            MONITOR_UNUSED
        }

        let mut state = State {
            monitor_x,
            monitor_y,
            monitor_width,
            monitor_height,
            pid: unsafe { GetCurrentProcessId() },
            windows: Vec::new(),
        };
        // EnumWindows restituisce le finestre dall'alto verso il basso: l'overlay
        // usa lo stesso ordine per scegliere quella sotto il puntatore.
        unsafe {
            EnumWindows(Some(callback), &mut state as *mut State as LPARAM);
        }
        state.windows
    }

    fn capture_window(hwnd_raw: usize) -> Result<RgbaImage, String> {
        let hwnd = hwnd_raw as HWND;
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        // SAFETY: `rect` e' una struttura valida; l'handle arriva da una fonte controllata.
        if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
            return Err(crate::tr!(
                "Finestra di destinazione non disponibile",
                "Target window is not available"
            )
            .to_string());
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width <= 0 || height <= 0 {
            return Err(crate::tr!(
                "Finestra di destinazione senza area visibile",
                "Target window has no visible area"
            )
            .to_string());
        }
        // Solo PrintWindow: un BitBlt sullo schermo catturerebbe le finestre
        // sovrapposte e mostrerebbe una finestra diversa da quella scelta.
        capture_window_print(hwnd, width, height).map_err(|error| {
            crate::tr!(
                format!("Cattura della finestra non riuscita: {error}"),
                format!("Window capture failed: {error}")
            )
        })
    }

    fn capture_window_print(hwnd: HWND, width: i32, height: i32) -> Result<RgbaImage, String> {
        // SAFETY: le risorse GDI vengono rilasciate prima di ogni uscita.
        unsafe {
            let screen = GetDC(std::ptr::null_mut());
            if screen.is_null() {
                return Err("GetDC failed".to_string());
            }
            let memory = CreateCompatibleDC(screen);
            let bitmap = CreateCompatibleBitmap(screen, width, height);
            if memory.is_null() || bitmap.is_null() {
                if !bitmap.is_null() {
                    DeleteObject(bitmap);
                }
                if !memory.is_null() {
                    DeleteDC(memory);
                }
                ReleaseDC(std::ptr::null_mut(), screen);
                return Err("GDI resources unavailable".to_string());
            }
            let old = SelectObject(memory, bitmap);
            let printed = PrintWindow(hwnd, memory, PW_RENDERFULLCONTENT);
            SelectObject(memory, old);
            let image = if printed != 0 {
                dib_to_rgba(memory, bitmap, width, height)
            } else {
                Err("PrintWindow failed".to_string())
            };
            DeleteObject(bitmap);
            DeleteDC(memory);
            ReleaseDC(std::ptr::null_mut(), screen);
            match image {
                // PrintWindow puo' riuscire con un buffer ancora tutto nero
                // (finestra minimizzata o compositore GPU): e' un errore,
                // non una cattura valida.
                Ok(captured)
                    if captured
                        .rgba
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .all(|pixel| pixel[0] == 0 && pixel[1] == 0 && pixel[2] == 0) =>
                {
                    Err(crate::tr!(
                        "PrintWindow non ha restituito il contenuto della finestra: riprova con la finestra visibile",
                        "PrintWindow did not return the window content: try again with the window visible"
                    )
                    .to_string())
                }
                other => other,
            }
        }
    }

    fn capture_screen_rect(x: i32, y: i32, width: i32, height: i32) -> Result<RgbaImage, String> {
        // SAFETY: le risorse GDI vengono rilasciate prima di ogni uscita.
        unsafe {
            let screen = GetDC(std::ptr::null_mut());
            if screen.is_null() {
                return Err("GetDC failed".to_string());
            }
            let memory = CreateCompatibleDC(screen);
            let bitmap = CreateCompatibleBitmap(screen, width, height);
            if memory.is_null() || bitmap.is_null() {
                if !bitmap.is_null() {
                    DeleteObject(bitmap);
                }
                if !memory.is_null() {
                    DeleteDC(memory);
                }
                ReleaseDC(std::ptr::null_mut(), screen);
                return Err("GDI resources unavailable".to_string());
            }
            let old = SelectObject(memory, bitmap);
            let rop: ROP_CODE = SRCCOPY | CAPTUREBLT;
            let copied = BitBlt(memory, 0, 0, width, height, screen, x, y, rop);
            SelectObject(memory, old);
            let image = if copied != 0 {
                dib_to_rgba(memory, bitmap, width, height)
            } else {
                Err("BitBlt failed".to_string())
            };
            DeleteObject(bitmap);
            DeleteDC(memory);
            ReleaseDC(std::ptr::null_mut(), screen);
            image
        }
    }

    fn dib_to_rgba(
        memory: HDC,
        bitmap: HBITMAP,
        width: i32,
        height: i32,
    ) -> Result<RgbaImage, String> {
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                // Altezza negativa: righe dall'alto verso il basso, come le vuole il PNG.
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [RGBQUAD {
                rgbBlue: 0,
                rgbGreen: 0,
                rgbRed: 0,
                rgbReserved: 0,
            }],
        };
        let pixel_count = (width as usize)
            .checked_mul(height as usize)
            .ok_or_else(|| "capture image is too large".to_string())?;
        let mut buffer = vec![0u8; pixel_count * 4];
        // SAFETY: il bitmap e' stato deselezionato; il buffer ha la dimensione
        // richiesta da `biWidth * biHeight * 4` e `info` e' valido.
        let lines = unsafe {
            GetDIBits(
                memory,
                bitmap,
                0,
                height as u32,
                buffer.as_mut_ptr() as *mut c_void,
                &mut info,
                DIB_RGB_COLORS,
            )
        };
        if lines == 0 {
            return Err("GetDIBits failed".to_string());
        }
        let (pixels, _) = buffer.as_chunks_mut::<4>();
        for pixel in pixels {
            let blue = pixel[0];
            let green = pixel[1];
            let red = pixel[2];
            pixel[0] = red;
            pixel[1] = green;
            pixel[2] = blue;
            pixel[3] = 255;
        }
        Ok(RgbaImage {
            width: width as u32,
            height: height as u32,
            rgba: buffer,
        })
    }
}

#[cfg(test)]
mod remote_capture_tests {
    use super::*;

    #[test]
    fn la_cattura_remota_resta_sotto_il_tetto_del_frame() {
        // Immagine grande con dettaglio pseudo-casuale: il JPEG iniziale supera
        // il tetto e deve essere ridimensionato finché entra nel frame.
        let (w, h) = (2400u32, 1500u32);
        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
        let mut seed = 0x1234_5678u32;
        for _ in 0..(w * h) {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            rgba.push((seed >> 24) as u8);
            rgba.push((seed >> 16) as u8);
            rgba.push((seed >> 8) as u8);
            rgba.push(255);
        }
        let image =
            image::DynamicImage::ImageRgba8(image::RgbaImage::from_raw(w, h, rgba).unwrap());
        let (mime, data) = encode_remote_capture(image).unwrap();
        assert_eq!(mime, "image/jpeg");
        assert!(data.len() <= REMOTE_CAPTURE_MAX_BASE64_CHARS);
        assert!(data.starts_with("/9j/"));
    }

    #[test]
    fn un_errore_di_screencapture_non_diventa_un_annullamento() {
        // Permesso Registrazione schermo negato: screencapture esce con errore,
        // nessun file creato e stderr valorizzato. Deve essere un errore visibile,
        // non un annullamento silenzioso.
        let denied = interpret_screencapture_failure(
            false,
            "screencapture: cannot capture screen: permission denied",
        );
        assert!(
            denied.is_err(),
            "un errore di screencapture senza file non deve diventare un annullamento silenzioso, ottenuto {denied:?}"
        );
        // Esc nella selezione interattiva: nessun file e nessuno stderr = annullamento.
        assert!(interpret_screencapture_failure(false, "").is_ok());
    }
}
