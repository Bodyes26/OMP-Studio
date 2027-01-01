//! La finestra principale e la sua WebView (PERF-030).
//!
//! Con una WebView in piu' nella stessa finestra (`stage.rs`) Tauri non la
//! considera piu' una «webview window»: `get_webview_window("main")` risponde
//! `None` finche' la seconda resta aperta, e con lui sparirebbero avvisi, area
//! di notifica, cattura e collegamento. Chi cerca la principale passa da qui.

use tauri::{AppHandle, Manager, Webview, Window};

pub(crate) const LABEL: &str = "main";

pub(crate) fn window(app: &AppHandle) -> Option<Window> {
    app.get_window(LABEL)
}

pub(crate) fn webview(app: &AppHandle) -> Option<Webview> {
    app.get_webview(LABEL)
}
