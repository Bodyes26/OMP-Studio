//! Palco: una seconda WebView dentro la finestra principale (PERF-030).
//!
//! Le tavole di Studio Design e i prototipi del Laboratorio sono pagine vere,
//! anche decine insieme. Nella WebView di Studio condividono il suo unico
//! thread: 70 tavole portavano il ritardo dei tasti in chat fino a mezzo
//! secondo. Su macOS una WKWebView in piu' ha un processo proprio, e il suo
//! lavoro non ferma piu' chat ed editor.
//!
//! Solo macOS: WebView2 isola gia' in un altro processo gli iframe sandbox
//! serviti dal loopback, e su Linux una figlia GTK non si posiziona con
//! precisione. Altrove `stage_open` risponde con un errore e l'interfaccia
//! disegna il contenuto al suo posto, come prima.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Webview};

const PREFIX: &str = "stage-";

/// Rettangolo nella pagina di Studio, in punti logici.
#[derive(Clone, Copy, Debug, Deserialize)]
// Fuori da macOS il palco non si apre e nessuno legge il rettangolo.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct StageBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Cosa mostra ogni palco: la pagina lo chiede appena carica (`stage_args`).
static ARGS: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(Default::default);

fn args_lock() -> std::sync::MutexGuard<'static, HashMap<String, Value>> {
    ARGS.lock().unwrap_or_else(|poison| poison.into_inner())
}

/// Solo la pagina di Studio comanda i palchi: un prototipo dentro un palco non
/// deve poterne aprire, spostare o chiudere.
fn only_main(webview: &Webview) -> Result<(), String> {
    if webview.label() == crate::main_window::LABEL {
        Ok(())
    } else {
        Err("Only the main page may control stages".into())
    }
}

fn find(app: &AppHandle, label: &str) -> Result<Webview, String> {
    if !label.starts_with(PREFIX) {
        return Err(format!("Not a stage: {label}"));
    }
    app.get_webview(label).ok_or_else(|| format!("Stage not found: {label}"))
}

/// Pagina di Studio per tipo di palco: il frontend non sceglie l'indirizzo.
fn page(kind: &str) -> Option<&'static str> {
    match kind {
        "design" => Some("/design"),
        "frame" => Some("/stage-frame"),
        _ => None,
    }
}

/// Apre un palco nascosto: si mostra quando la sua pagina dice di essere
/// pronta, cosi' non si vede il bianco del caricamento.
#[tauri::command]
pub async fn stage_open(
    app: AppHandle,
    webview: Webview,
    label: String,
    kind: String,
    args: Value,
    bounds: StageBounds,
) -> Result<(), String> {
    only_main(&webview)?;
    let page = page(&kind).ok_or_else(|| format!("Unknown stage kind: {kind}"))?;
    if !label.starts_with(PREFIX) || label.len() > 64 {
        return Err(format!("Invalid stage label: {label}"));
    }
    args_lock().insert(label.clone(), args);
    let opened = native::open(&app, &label, page, bounds);
    if opened.is_err() {
        args_lock().remove(&label);
    }
    opened
}

/// Gli argomenti del palco che chiama.
#[tauri::command]
pub fn stage_args(webview: Webview) -> Option<Value> {
    args_lock().get(webview.label()).cloned()
}

#[tauri::command]
pub async fn stage_bounds(app: AppHandle, webview: Webview, label: String, bounds: StageBounds) -> Result<(), String> {
    only_main(&webview)?;
    native::place(&find(&app, &label)?, bounds)
}

#[tauri::command]
pub async fn stage_visible(app: AppHandle, webview: Webview, label: String, visible: bool) -> Result<(), String> {
    only_main(&webview)?;
    let stage = find(&app, &label)?;
    if visible { stage.show() } else { stage.hide() }.map_err(|error| error.to_string())
}

/// Porta la tastiera dentro il palco, o la riporta alla pagina di Studio.
#[tauri::command]
pub async fn stage_focus(app: AppHandle, webview: Webview, label: Option<String>) -> Result<(), String> {
    let target = match label {
        Some(label) => {
            only_main(&webview)?;
            find(&app, &label)?
        }
        // La chiede anche il palco: una scorciatoia di Studio premuta li'
        // dentro apre una finestrella nella pagina principale.
        None => crate::main_window::webview(&app).ok_or("Main page unavailable")?,
    };
    target.set_focus().map_err(|error| error.to_string())
}

/// Fermo immagine del palco. Una WebView nativa sta sempre sopra la pagina:
/// quando un menu la copre si mostra questa immagine e si nasconde il palco.
#[tauri::command]
pub async fn stage_snapshot(app: AppHandle, webview: Webview, label: String) -> Result<tauri::ipc::Response, String> {
    only_main(&webview)?;
    native::snapshot(&find(&app, &label)?).await.map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn stage_close(app: AppHandle, webview: Webview, label: String) -> Result<(), String> {
    only_main(&webview)?;
    args_lock().remove(&label);
    match find(&app, &label) {
        Ok(stage) => stage.close().map_err(|error| error.to_string()),
        Err(_) => Ok(()),
    }
}

/// La pagina di Studio si ricarica e non conosce piu' i suoi palchi: senza
/// questo resterebbero sopra l'interfaccia nuova.
pub(crate) fn close_all(app: &AppHandle) {
    args_lock().clear();
    for (label, stage) in app.webviews() {
        if label.starts_with(PREFIX) {
            let _ = stage.close();
        }
    }
}

#[cfg(target_os = "macos")]
mod native {
    use std::ptr::NonNull;
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;
    use tauri::webview::WebviewBuilder;
    use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Webview, WebviewUrl};

    use super::StageBounds;

    /// Oltre questo tempo il menu aspetterebbe troppo: si nasconde senza immagine.
    const SNAPSHOT_TIMEOUT: Duration = Duration::from_millis(400);

    fn position(bounds: StageBounds) -> LogicalPosition<f64> {
        LogicalPosition::new(bounds.x, bounds.y)
    }

    fn size(bounds: StageBounds) -> LogicalSize<f64> {
        LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0))
    }

    pub(super) fn open(app: &AppHandle, label: &str, page: &str, bounds: StageBounds) -> Result<(), String> {
        if crate::perf_flags::legacy(crate::perf_flags::Legacy::Stage) {
            return Err("Stages are disabled".into());
        }
        if let Some(stage) = app.get_webview(label) {
            return place(&stage, bounds);
        }
        let window = crate::main_window::window(app).ok_or("Main window unavailable")?;
        let builder = WebviewBuilder::new(label, WebviewUrl::App(page.into()))
            // Il primo clic agisce gia' sulla tavola, come quando era un iframe.
            .accept_first_mouse(true)
            .focused(false);
        let stage = window
            .add_child(builder, position(bounds), size(bounds))
            .map_err(|error| error.to_string())?;
        stage.hide().map_err(|error| error.to_string())?;
        // Una WKWebView aggiunta prende la tastiera anche con `focused(false)`
        // (misurato su `firstResponder`): si apre spesso mentre l'utente scrive
        // in chat, e le lettere finirebbero nella tavola.
        if let Some(main) = crate::main_window::webview(app) {
            let _ = main.set_focus();
        }
        Ok(())
    }

    pub(super) fn place(stage: &Webview, bounds: StageBounds) -> Result<(), String> {
        stage
            .set_bounds(Rect { position: position(bounds).into(), size: size(bounds).into() })
            .map_err(|error| error.to_string())
    }

    pub(super) async fn snapshot(stage: &Webview) -> Result<Vec<u8>, String> {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let sender = std::sync::Mutex::new(Some(sender));
        stage
            .with_webview(move |web| {
                let done = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
                    // SAFETY: WebKit consegna un'immagine valida per la durata del blocco, o nulla.
                    let bytes = NonNull::new(image).and_then(|image| jpeg(unsafe { image.as_ref() }));
                    if let Some(sender) = sender.lock().ok().and_then(|mut slot| slot.take()) {
                        let _ = sender.send(bytes);
                    }
                });
                // SAFETY: `inner` e' la WKWebView del palco, viva e sul thread principale.
                unsafe {
                    let view = &*web.inner().cast::<WKWebView>();
                    view.takeSnapshotWithConfiguration_completionHandler(None, &done);
                }
            })
            .map_err(|error| error.to_string())?;
        tokio::time::timeout(SNAPSHOT_TIMEOUT, receiver)
            .await
            .ok()
            .and_then(Result::ok)
            .flatten()
            .ok_or_else(|| "Stage snapshot unavailable".to_string())
    }

    /// JPEG e non PNG: su uno schermo Retina costa una frazione del tempo, e
    /// l'immagine vive solo finche' il menu resta aperto.
    fn jpeg(image: &NSImage) -> Option<Vec<u8>> {
        let tiff = image.TIFFRepresentation()?;
        let bitmap = NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff)?;
        // SAFETY: dizionario vuoto, nessun valore da tipizzare.
        let data = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::JPEG, &NSDictionary::new()) }?;
        Some(data.to_vec())
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    use tauri::{AppHandle, Webview};

    use super::StageBounds;

    const UNSUPPORTED: &str = "Stages are not supported on this system";

    pub(super) fn open(_: &AppHandle, _: &str, _: &str, bounds: StageBounds) -> Result<(), String> {
        let StageBounds { x: _, y: _, width: _, height: _ } = bounds;
        Err(UNSUPPORTED.into())
    }

    pub(super) fn place(_: &Webview, _: StageBounds) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }

    pub(super) async fn snapshot(_: &Webview) -> Result<Vec<u8>, String> {
        Err(UNSUPPORTED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::page;

    #[test]
    fn il_frontend_sceglie_solo_fra_le_pagine_previste() {
        assert_eq!(page("design"), Some("/design"));
        assert_eq!(page("frame"), Some("/stage-frame"));
        assert_eq!(page("/../index.html"), None);
        assert_eq!(page("https://example.com"), None);
    }
}
