//! Modulo operativo per la finestra secondaria Companion (S44).
//!
//! Principi guida (docs/DECISIONS.md):
//! 1. **Doppia modalita':**
//!    - *Spotlight (effimera):* richiamata via scorciatoia globale (Alt+Spazio), centrata
//!      sullo schermo attivo, scompare su Esc o sfocatura (`blur`).
//!    - *Widget (pinnata):* persistente, con posizione e dimensioni ricordate su monitor
//!      secondari (es. schermo laterale durante sessioni remote con TeamViewer).
//! 2. **Parsing in linguaggio naturale rapido e isolato:**
//!    - Esecuzione effimera `omp -p --no-session --no-tools --no-skills --no-rules` con il
//!      ruolo `smol` per mappare il testo dell'utente su progetto, ruolo, direttive e modello.
//! 3. **Scorciatoia configurabile (CPN-013):**
//!    - Predefinita Alt+Spazio, con ripiego su Ctrl+Alt+Spazio se Windows riserva la
//!      prima per il menu di sistema. Quella scelta dall'utente sta nello stato
//!      persistente; se non si registra, resta attiva la precedente.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use tauri::{
    command, webview::PageLoadEvent, AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::directives_ops::{extract_json_payload, run_ephemeral_omp_raw};

/// La finestra Companion e' stata mostrata almeno una volta in questa sessione.
static COMPANION_SHOWN: AtomicBool = AtomicBool::new(false);

/// Richieste di chiusura animata inviate alla vista (`companion-dismiss`).
static DISMISS_REQUESTED: AtomicU64 = AtomicU64::new(0);
/// Ultima richiesta di chiusura gia' risolta: da `hide_companion_window` oppure
/// annullata da una nuova apertura.
static DISMISS_SETTLED: AtomicU64 = AtomicU64::new(0);

/// Se la vista non risponde a `companion-dismiss` entro questo tempo (webview
/// bloccata, evento perso, animazione mai conclusa) la finestra si nasconde da qui:
/// altrimenti resterebbe sullo schermo, a fuoco, senza modo di chiuderla con la
/// scorciatoia.
const DISMISS_FALLBACK_MS: u64 = 500;

/// Registra una nuova richiesta di chiusura e ne restituisce il numero.
fn begin_dismiss() -> u64 {
    DISMISS_REQUESTED.fetch_add(1, Ordering::SeqCst) + 1
}

/// Segna come risolte tutte le richieste di chiusura fatte finora.
fn settle_dismiss() {
    DISMISS_SETTLED.fetch_max(DISMISS_REQUESTED.load(Ordering::SeqCst), Ordering::SeqCst);
}

/// Vero se la richiesta `request` non e' stata ne' completata ne' annullata.
fn dismiss_still_pending(request: u64) -> bool {
    DISMISS_SETTLED.load(Ordering::SeqCst) < request
}

fn hide_companion_now(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    settle_dismiss();
    persist_companion_geometry(app);
    window
        .hide()
        .map_err(|e| crate::tr!(
            format!("Chiusura finestra companion fallita: {}", e),
            format!("Closing the companion window failed: {}", e)
        ))?;
    let _ = app.emit("companion-hidden", ());
    Ok(())
}

/// Stato di persistenza della finestra Companion (posizione, dimensioni e fissaggio).
///
/// La geometria e' in pixel fisici: e' la stessa unita' con cui la si rilegge
/// (`inner_size`) e la si riapplica (`set_size`), quindi il giro di andata e
/// ritorno non introduce conversioni.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionState {
    // Nessuna dimensione predefinita: senza geometria salvata la finestra
    // resta a quella di creazione (`tauri.conf.json`, unita' logiche).
    pub is_pinned: bool,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Scorciatoia scelta dall'utente; `None` = predefinita.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcut: Option<String>,
}

/// Metadati di un progetto noto per il matching del linguaggio naturale.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub label: Option<String>,
    pub path: String,
}

/// Metadati di una direttiva nota per l'attivazione automatica via NL.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectiveSummary {
    pub id: String,
    pub name: String,
    pub tag: Option<String>,
    pub description: Option<String>,
}

/// Risultato del parsing AI del Quick Task.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickTaskAiParsed {
    pub project_path: Option<String>,
    pub project_name: Option<String>,
    pub task_prompt: String,
    pub role: Option<String>,
    pub model_selector: Option<String>,
    pub directive_ids: Vec<String>,
    pub ambiguities: Vec<String>,
}

/// Stato persistente della companion mantenuto in memoria (caricato una volta dal disco).
/// Le letture da `fit_companion_to_content` e dalle aperture leggono sempre da questa copia,
/// evitando qualsiasi operazione di I/O su disco a ogni resize o battitura.
static COMPANION_STATE: LazyLock<Mutex<CompanionState>> =
    LazyLock::new(|| Mutex::new(load_companion_state_from_disk()));

/// Lock per serializzare la creazione della finestra ed evitare corse tra
/// prewarm in background e scorciatoia o clic dell'utente.
static PREWARM_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

fn get_companion_state_file() -> Option<PathBuf> {
    let base = if cfg!(target_os = "windows") {
        std::env::var("LOCALAPPDATA").ok()
    } else {
        std::env::var("XDG_CONFIG_HOME")
            .ok()
            .or_else(|| std::env::var("HOME").ok().map(|h| format!("{}/.config", h)))
    }?;

    let dir = PathBuf::from(base).join("omp-studio");
    Some(dir.join("companion-state.json"))
}

fn load_companion_state_from_disk() -> CompanionState {
    let path = match get_companion_state_file() {
        Some(p) => p,
        None => return CompanionState::default(),
    };

    if !path.exists() {
        return CompanionState::default();
    }

    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(e) => {
            eprintln!("[companion] Lettura stato companion fallita: {}", e);
            CompanionState::default()
        }
    }
}

fn write_companion_state_to_disk(state: &CompanionState) -> Result<(), String> {
    let path = get_companion_state_file()
        .ok_or_else(|| crate::tr!(
            "Percorso configurazione companion non disponibile",
            "Companion configuration path not available"
        ).to_string())?;
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| crate::tr!(
            format!("Serializzazione stato companion fallita: {}", e),
            format!("Serializing the companion state failed: {}", e)
        ))?;
    fs::write(&path, json).map_err(|e| crate::tr!(
            format!("Scrittura stato companion fallita: {}", e),
            format!("Writing the companion state failed: {}", e)
        ))?;
    Ok(())
}

/// Restituisce lo stato cached in memoria, senza effettuare I/O su disco.
pub fn get_cached_companion_state() -> CompanionState {
    COMPANION_STATE
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

#[command]
pub async fn get_companion_state() -> Result<CompanionState, String> {
    Ok(get_cached_companion_state())
}

/// Geometria letta dalla finestra, in pixel fisici.
#[derive(Debug, Clone, Copy)]
struct CompanionGeometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Ultima geometria vista mentre la finestra era aperta.
///
/// All'uscita dell'applicazione la finestra puo' essere gia' distrutta e non
/// rispondere piu': senza questa copia in memoria chi ridimensiona e chiude
/// l'app perderebbe la dimensione. Si aggiorna su `Resized`/`Moved` senza
/// toccare il disco, perche' durante il trascinamento dei bordi quegli eventi
/// arrivano a ogni pixel.
static LAST_GEOMETRY: Mutex<Option<CompanionGeometry>> = Mutex::new(None);

/// Legge la geometria dalla finestra viva, se e' in uno stato significativo.
///
/// Si legge `inner_size`, non `outer_size`, perche' il ripristino usa
/// `set_size`, che dimensiona l'area interna: salvare l'esterna e riapplicarla
/// come interna allargava la finestra dello spessore dei bordi (16x9 px su
/// Windows) a ogni chiusura e riapertura.
fn read_live_geometry(window: &Window) -> Option<CompanionGeometry> {
    if window.is_minimized().unwrap_or(false) {
        return None;
    }
    let size = window.inner_size().ok()?;
    let pos = window.outer_position().ok()?;
    if size.width == 0 || size.height == 0 {
        return None;
    }
    Some(CompanionGeometry {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    })
}

/// Aggiorna la copia in memoria della geometria. Nessuna scrittura su disco.
pub fn track_companion_geometry(window: &Window) {
    if !COMPANION_SHOWN.load(Ordering::Relaxed) {
        return;
    }
    if let Some(geometry) = read_live_geometry(window) {
        if let Ok(mut slot) = LAST_GEOMETRY.lock() {
            *slot = Some(geometry);
        }
    }
}

/// Calcola la prossima geometria della finestra da salvare.
fn compute_next_companion_geometry(app: &AppHandle) -> Option<CompanionState> {
    if !COMPANION_SHOWN.load(Ordering::Relaxed) {
        return None;
    }

    let live = app
        .get_webview_window("companion")
        .and_then(|window| read_live_geometry(&window.as_ref().window()));
    if let (Some(geometry), Ok(mut slot)) = (live, LAST_GEOMETRY.lock()) {
        *slot = Some(geometry);
    }

    let geometry = LAST_GEOMETRY.lock().ok().and_then(|slot| *slot)?;

    let mut state = get_cached_companion_state();
    state.x = Some(geometry.x);
    state.y = Some(geometry.y);
    state.width = Some(geometry.width);
    if state.is_pinned {
        state.height = Some(geometry.height);
    }
    Some(state)
}

/// Salva la geometria della finestra conservando il flag di fissaggio.
/// Scrive su disco solo se c'e' stato un reale cambiamento di geometria/stato.
///
/// In modalita' Spotlight l'altezza non si salva (la decide il contenuto).
pub fn persist_companion_geometry(app: &AppHandle) {
    if let Some(next_state) = remember_companion_geometry(app) {
        let _ = write_companion_state_to_disk(&next_state);
    }
}

/// Aggiorna la copia in memoria e restituisce lo stato da scrivere, se e' cambiato.
fn remember_companion_geometry(app: &AppHandle) -> Option<CompanionState> {
    let next_state = compute_next_companion_geometry(app)?;
    let mut guard = COMPANION_STATE.lock().ok()?;
    if *guard == next_state {
        return None;
    }
    *guard = next_state.clone();
    Some(next_state)
}

/// Variante asincrona con spawn_blocking per comandi Tauri non bloccanti.
pub async fn persist_companion_geometry_async(app: &AppHandle) {
    if let Some(next_state) = remember_companion_geometry(app) {
        let _ = tokio::task::spawn_blocking(move || write_companion_state_to_disk(&next_state)).await;
    }
}

/// Adatta l'altezza della finestra Spotlight al contenuto.
///
/// `height` e' in unita' logiche, le stesse del CSS da cui viene misurata.
/// Non tocca il disco: verifica `is_pinned` leggendo dalla copia in memoria.
#[command]
pub fn fit_companion_to_content(app: AppHandle, height: f64) -> Result<(), String> {
    if !height.is_finite() || height <= 0.0 {
        return Ok(());
    }
    let state = get_cached_companion_state();
    if state.is_pinned {
        return Ok(());
    }
    let Some(window) = app.get_webview_window("companion") else {
        return Ok(());
    };

    let scale = window.scale_factor().unwrap_or(1.0);
    let max_logical = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|monitor| monitor.size().height as f64 / monitor.scale_factor() * 0.7)
        .unwrap_or(720.0);
    let target = height.clamp(180.0, max_logical.max(180.0));

    let current = window
        .inner_size()
        .map_err(|e| crate::tr!(
            format!("Lettura dimensione companion fallita: {}", e),
            format!("Reading the companion size failed: {}", e)
        ))?;
    let target_physical = (target * scale).round() as u32;
    // Tolleranza di un pixel fisico: senza, l'arrotondamento su schermi con
    // scalatura non intera genererebbe un ridimensionamento a ogni misura.
    if target_physical.abs_diff(current.height) <= 1 {
        return Ok(());
    }

    window
        .set_size(PhysicalSize::new(current.width, target_physical))
        .map_err(|e| crate::tr!(
            format!("Adattamento altezza companion fallito: {}", e),
            format!("Fitting the companion height failed: {}", e)
        ))
}

/// Commuta la modalita' Spotlight/Widget senza toccare la geometria salvata.
#[command]
pub async fn set_companion_pinned(app: AppHandle, pinned: bool) -> Result<(), String> {
    persist_companion_geometry_async(&app).await;
    let mut state = get_cached_companion_state();
    if state.is_pinned != pinned {
        state.is_pinned = pinned;
        let to_save = state.clone();
        if let Ok(mut guard) = COMPANION_STATE.lock() {
            *guard = state;
        }
        let _ = tokio::task::spawn_blocking(move || {
            write_companion_state_to_disk(&to_save)
        })
        .await
        .map_err(|e| crate::tr!(
            format!("Scrittura stato companion fallita: {}", e),
            format!("Writing the companion state failed: {}", e)
        ))?;
    }
    let _ = app.emit("companion-pinned-changed", pinned);
    Ok(())
}

/// Crea la finestra Companion.
///
/// Non puo' essere invocata dal thread principale: la creazione di una finestra
/// dispaccia un messaggio all'event loop e attende la risposta, quindi sul main
/// thread si blocca. Va chiamata da un comando `async` o da un thread dedicato.
fn create_companion_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    let builder = WebviewWindowBuilder::new(app, "companion", WebviewUrl::App("/companion".into()));
    // Su Windows la Companion usa lo sfondo Mica traslucido: prima lo dichiarava
    // tauri.windows.conf.json, ora che la finestra nasce a runtime va impostato qui.
    #[cfg(windows)]
    let builder = builder
        .transparent(true)
        .effects(tauri::utils::config::WindowEffectsConfig {
            effects: vec![tauri::window::Effect::Mica],
            state: None,
            radius: None,
            color: None,
        });
    builder
        .title("OMP Studio Companion")
        .inner_size(560.0, 520.0)
        .min_inner_size(420.0, 360.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .on_page_load(|window, payload| {
            // Il primo summon arriva prima che la vista sia pronta ad ascoltare:
            // lo si ripete a fine caricamento solo se la finestra e' visibile
            // (es. evocata prima del prewarm). Se e' nascosta (prewarm in background),
            // non emettiamo il summon per non attivare anzitempo focus o animazioni.
            if payload.event() == PageLoadEvent::Finished && window.is_visible().unwrap_or(false) {
                let _ = window.emit("companion-summon", ());
                let _ = window.app_handle().emit("companion-summon", ());
            }
        })
        .build()
        .map_err(|e| crate::tr!(
            format!("Creazione finestra companion fallita: {}", e),
            format!("Creating the companion window failed: {}", e)
        ))
}

/// Restituisce la finestra Companion, creandola alla prima richiesta.
fn companion_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    let _guard = PREWARM_LOCK.lock().map_err(|e| e.to_string())?;
    match app.get_webview_window("companion") {
        Some(window) => Ok(window),
        None => create_companion_window(app),
    }
}

/// Preriscalda la finestra Companion creando la webview nascosta se non esiste ancora.
///
/// Idempotente: se la finestra esiste gia', non fa nulla. Essendo un comando `async`,
/// viene eseguito fuori dal thread principale della UI, evitando deadlock con l'event loop.
#[command]
pub async fn companion_prewarm(app: AppHandle) -> Result<(), String> {
    let _guard = PREWARM_LOCK.lock().map_err(|e| e.to_string())?;
    if app.get_webview_window("companion").is_none() {
        create_companion_window(&app)?;
    }
    Ok(())
}

fn show_companion_window(window: &WebviewWindow) -> Result<(), String> {
    // Una riapertura annulla la chiusura eventualmente ancora in attesa.
    settle_dismiss();
    // Da qui in avanti la geometria della finestra e' quella che vede l'utente:
    // solo dopo la prima apertura ha senso salvarla.
    COMPANION_SHOWN.store(true, Ordering::Relaxed);
    window
        .unminimize()
        .map_err(|e| crate::tr!(
            format!("Ripristino finestra companion fallito: {}", e),
            format!("Restoring the companion window failed: {}", e)
        ))?;
    window
        .show()
        .map_err(|e| crate::tr!(
            format!("Apertura finestra companion fallita: {}", e),
            format!("Opening the companion window failed: {}", e)
        ))?;
    window
        .set_focus()
        .map_err(|e| crate::tr!(
            format!("Focus finestra companion fallito: {}", e),
            format!("Focusing the companion window failed: {}", e)
        ))?;
    window
        .emit("companion-summon", ())
        .map_err(|e| crate::tr!(
            format!("Attivazione finestra companion fallita: {}", e),
            format!("Activating the companion window failed: {}", e)
        ))?;
    let _ = window.app_handle().emit("companion-summon", ());
    // Qui passano sia il pulsante sia la scorciatoia globale (USO-001).
    crate::usage_ops::note(window.app_handle(), "companion_open", "companion");
    Ok(())
}

fn focus_companion_window(window: &WebviewWindow) -> Result<(), String> {
    settle_dismiss();
    window
        .unminimize()
        .map_err(|e| crate::tr!(
            format!("Ripristino finestra companion fallito: {}", e),
            format!("Restoring the companion window failed: {}", e)
        ))?;
    window
        .set_focus()
        .map_err(|e| crate::tr!(
            format!("Focus finestra companion fallito: {}", e),
            format!("Focusing the companion window failed: {}", e)
        ))
}

/// Mostra o nasconde la finestra Companion applicando la geometria appropriata.
pub fn toggle_companion_window_internal(app: &AppHandle) -> Result<(), String> {
    let state = get_cached_companion_state();
    let window = companion_window(app)?;

    let is_visible = window.is_visible().unwrap_or(false);

    if is_visible {
        let is_focused = window.is_focused().unwrap_or(false);
        if is_focused {
            // Se la finestra e' a fuoco la scorciatoia la chiude, in Spotlight
            // come in Widget (pinnata). L'uscita la anima la vista: riceve la richiesta, dissolve il
            // guscio e chiama `hide_companion_window`, che salva la geometria e
            // annuncia `companion-hidden` come ogni altro percorso di chiusura.
            // Se l'evento non parte si nasconde subito, senza animazione; se parte
            // ma la vista non chiama `hide_companion_window` entro
            // DISMISS_FALLBACK_MS, la nasconde il timer qui sotto.
            let request = begin_dismiss();
            if window.emit("companion-dismiss", ()).is_err() {
                return hide_companion_now(app, &window);
            }
            let app_handle = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(DISMISS_FALLBACK_MS)).await;
                if !dismiss_still_pending(request) {
                    return;
                }
                if let Some(window) = app_handle.get_webview_window("companion") {
                    if window.is_visible().unwrap_or(false) {
                        let _ = hide_companion_now(&app_handle, &window);
                    } else {
                        settle_dismiss();
                    }
                }
            });
            return Ok(());
        }
        // Visibile ma non a fuoco: la porta in primo piano senza `companion-summon`,
        // che rifarebbe l'animazione di apertura su una finestra gia' aperta.
        return focus_companion_window(&window);
    }

    // Ripristina la dimensione salvata (in pixel fisici, come letta): senza
    // valori memorizzati si lascia la finestra come e' stata creata. In
    // Spotlight si riapplica la sola larghezza: l'altezza la fissa il
    // frontend sul contenuto appena la vista e' pronta, e riapplicare quella
    // salvata avrebbe prodotto un salto visibile a ogni apertura.
    match (state.width, state.height, state.is_pinned) {
        (Some(w), Some(h), true) => {
            window
                .set_size(PhysicalSize::new(w, h))
                .map_err(|e| crate::tr!(
            format!("Dimensionamento finestra companion fallito: {}", e),
            format!("Resizing the companion window failed: {}", e)
        ))?;
        }
        (Some(w), _, false) => {
            let current = window
                .inner_size()
                .map_err(|e| crate::tr!(
            format!("Lettura dimensione companion fallita: {}", e),
            format!("Reading the companion size failed: {}", e)
        ))?;
            window
                .set_size(PhysicalSize::new(w, current.height))
                .map_err(|e| crate::tr!(
            format!("Dimensionamento finestra companion fallito: {}", e),
            format!("Resizing the companion window failed: {}", e)
        ))?;
        }
        _ => {}
    }

    if state.is_pinned {
        if let (Some(x), Some(y)) = (state.x, state.y) {
            window
                .set_position(PhysicalPosition::new(x, y))
                .map_err(|e| crate::tr!(
            format!("Posizionamento finestra companion fallito: {}", e),
            format!("Positioning the companion window failed: {}", e)
        ))?;
        }
    } else {
        // Spotlight mode: centra sul monitor attivo
        window
            .center()
            .map_err(|e| crate::tr!(
            format!("Centratura finestra companion fallita: {}", e),
            format!("Centering the companion window failed: {}", e)
        ))?;
    }

    show_companion_window(&window)
}

#[command]
pub async fn toggle_companion_window(app: AppHandle) -> Result<(), String> {
    toggle_companion_window_internal(&app)
}

#[command]
pub async fn hide_companion_window(app: AppHandle) -> Result<(), String> {
    // La vista ha completato la chiusura: il timer di riserva non deve intervenire.
    settle_dismiss();
    // La dimensione va salvata mentre la finestra e' ancora quella che
    // l'utente ha ridimensionato: dopo `hide()` non c'e' altro momento utile.
    persist_companion_geometry_async(&app).await;
    if let Some(window) = app.get_webview_window("companion") {
        let _ = window.hide();
    }
    // La finestra principale sospende la trasmissione della riga di attivita'
    // quando la companion non e' sullo schermo: senza questo annuncio
    // continuerebbe a pagarla per nessuno.
    let _ = app.emit("companion-hidden", ());
    Ok(())
}

const DEFAULT_COMPANION_SHORTCUTS: [&str; 2] = ["alt+Space", "control+alt+Space"];

/// Scorciatoia registrata adesso, con il testo con cui e' stata chiesta.
static COMPANION_SHORTCUT: Mutex<Option<(Shortcut, String)>> = Mutex::new(None);

/// Scorciatoia in funzione, per le Impostazioni.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionShortcut {
    /// `None` se nessuna combinazione si e' potuta registrare.
    pub active: Option<String>,
    /// L'utente ne ha scelta una sua.
    pub custom: bool,
}

/// Combinazioni da provare in ordine: quella scelta, poi le predefinite, cosi' la
/// finestra resta raggiungibile anche se la scelta e' occupata all'avvio.
fn shortcut_candidates(saved: Option<&str>) -> impl Iterator<Item = &str> {
    saved.into_iter().chain(DEFAULT_COMPANION_SHORTCUTS)
}

/// Registra la nuova combinazione e solo dopo libera la precedente: un
/// conflitto lascia in funzione quella che c'era.
fn register_companion_shortcut(app: &AppHandle, accelerator: &str) -> Result<(), String> {
    let next = accelerator.parse::<Shortcut>().map_err(|error| {
        crate::tr!(
            format!("Scorciatoia non valida: {error}"),
            format!("Invalid shortcut: {error}")
        )
    })?;
    let mut slot = COMPANION_SHORTCUT.lock().unwrap_or_else(|e| e.into_inner());
    if slot.as_ref().is_some_and(|(current, _)| *current == next) {
        return Ok(());
    }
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
                // La prima pressione puo' dover creare la finestra: fuori
                // dal thread dell'event loop, altrimenti si blocca.
                let app_toggle = handler_app.clone();
                std::thread::spawn(move || {
                    if let Err(err) = toggle_companion_window_internal(&app_toggle) {
                        eprintln!("[companion] {}", err);
                    }
                });
            }
        })
        .map_err(|error| {
            crate::tr!(
                format!("Registrazione della scorciatoia fallita: {error}"),
                format!("Shortcut registration failed: {error}")
            )
        })?;
    if let Some((previous, _)) = slot.replace((next, accelerator.to_string())) {
        let _ = app.global_shortcut().unregister(previous);
    }
    Ok(())
}

/// Registra la prima combinazione libera; l'errore e' quello dell'ultimo tentativo.
fn register_first_shortcut(app: &AppHandle, saved: Option<&str>) -> Result<(), String> {
    let mut outcome = Ok(());
    for candidate in shortcut_candidates(saved) {
        outcome = register_companion_shortcut(app, candidate);
        if outcome.is_ok() {
            break;
        }
    }
    outcome
}

fn current_companion_shortcut() -> CompanionShortcut {
    CompanionShortcut {
        active: COMPANION_SHORTCUT
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|(_, accelerator)| accelerator.clone()),
        custom: get_cached_companion_state().shortcut.is_some(),
    }
}

#[command]
pub async fn get_companion_shortcut() -> Result<CompanionShortcut, String> {
    Ok(current_companion_shortcut())
}

/// Cambia la scorciatoia (`None` torna alla predefinita) e la salva solo se
/// la registrazione riesce.
#[command]
pub async fn set_companion_shortcut(
    app: AppHandle,
    shortcut: Option<String>,
) -> Result<CompanionShortcut, String> {
    match shortcut.as_deref() {
        Some(accelerator) => register_companion_shortcut(&app, accelerator)?,
        None => register_first_shortcut(&app, None)?,
    }
    let to_save = {
        let mut state = COMPANION_STATE.lock().map_err(|e| e.to_string())?;
        state.shortcut = shortcut;
        state.clone()
    };
    tokio::task::spawn_blocking(move || write_companion_state_to_disk(&to_save))
        .await
        .map_err(|e| crate::tr!(
            format!("Scrittura stato companion fallita: {}", e),
            format!("Writing the companion state failed: {}", e)
        ))??;
    Ok(current_companion_shortcut())
}

/// Inizializza la scorciatoia globale a livello di sistema operativo.
pub fn init_global_shortcut(app: &AppHandle) {
    let saved = get_cached_companion_state().shortcut;
    if let Err(error) = register_first_shortcut(app, saved.as_deref()) {
        eprintln!("[companion] {error}");
    }
}

/// Prompt di sistema compatto per il parsing intelligente di un Quick Task.
/// Rimane sotto i 2.000 caratteri: tutti gli elenchi variabili (progetti,
/// direttive, ruoli, modelli) e il testo digitato dall'utente confluiscono nel
/// file di contesto allegato, rispettando il limite Win32 di 32.767 caratteri in argv.
///
/// Gli avvisi in `ambiguities` vengono mostrati all'utente: la lingua e' quella
/// dell'interfaccia (`crate::i18n::code()`), non quella del testo digitato.
fn quick_task_parser_system_prompt(lang: &str) -> String {
    format!(
        r#"{prompt}
8. Lingua degli avvisi: il campo "ambiguities" e' testo mostrato nell'interfaccia di Studio, quindi scrivilo SEMPRE in questa lingua: {lang}."#,
        prompt = QUICK_TASK_PARSER_SYSTEM_PROMPT,
        lang = lang
    )
}

const QUICK_TASK_PARSER_SYSTEM_PROMPT: &str = r#"Sei un parser intelligente di task per l'orchestratore di agenti OMP Studio.
Il tuo compito è analizzare una richiesta utente in linguaggio naturale ed estrarre i parametri del task da accodare, consultando il contesto fornito nel file allegato.

REGOLE DI ESTRAZIONE RIGIDE:
1. "project_name": individua il progetto a cui si riferisce l'utente tramite corrispondenza esatta, parziale o sinonimi evidenti (es. "contratti affitto" -> "ContrattiImmobili", "tarature" -> "Cruscotto Tarature", "psr" -> "Cruscotto PSR"). Se chiaro, restituisci il nome esatto del progetto presente nella lista. Se non corrisponde a nessun progetto noto o è del tutto assente, imposta null e aggiungi una spiegazione in "ambiguities".
2. "project_path": imposta il percorso esatto 'path' del progetto associato al 'project_name' trovato. Se il progetto è nullo, imposta null.
3. "task_prompt": estrai SOLO il vero corpo/descrizione del lavoro da compiere, rimuovendo le parole accessorie utilizzate per indicare il progetto, il ruolo o le direttive (es. da "contratti affitto cambiare colore pulsante nuovo contratto per metterlo soft agente smol ponytail" estrai "cambiare colore pulsante nuovo contratto per metterlo soft"). Il prompt deve essere chiaro, conciso e pronto per l'agente.
4. "role": se l'utente nomina esplicitamente un ruolo (es. "agente smol", "ruolo default", "slow", "plan"), restituisci uno tra i ruoli disponibili. Se non è specificato, restituisci null.
5. "model_selector": se l'utente specifica un modello (es. "usa gpt 5.6 sol", "modello claude sonnet"), cerca la migliore corrispondenza nel catalogo modelli e restituisci il selettore esatto. Se non è specificato un modello, restituisci null.
6. "directive_ids": array contenente gli ID delle direttive richieste (es. se menziona "ponytail", "piano", "discussione", "ricerca online", "grill-me", ecc.). Includi solo ID validi presenti nell'elenco.
7. "ambiguities": array di stringhe. Se il testo contiene elementi poco chiari, riferimenti a progetti inesistenti o comandi contraddittori, inserisci brevi avvisi esplicativi nella lingua indicata in fondo a questo prompt. Se tutto è chiaro e ben determinato, lascia l'array vuoto [].

RISPONDI ESCLUSIVAMENTE con un oggetto JSON valido privo di testo introduttivo o conclusivo con questa struttura:
{
  "project_name": "NomeProgetto" | null,
  "project_path": "PercorsoProgetto" | null,
  "task_prompt": "Testo pulito del task",
  "role": "smol" | "default" | "slow" | "plan" | null,
  "model_selector": "selettore-modello" | null,
  "directive_ids": ["id_direttiva_1"],
  "ambiguities": []
}"#;

/// Parser intelligente per Quick Task in linguaggio naturale.
#[command]
pub async fn parse_quick_task_ai(
    input: String,
    projects: Vec<ProjectSummary>,
    directives: Vec<DirectiveSummary>,
    roles: Vec<String>,
    catalog_models: Vec<String>,
    model_selector: Option<String>,
) -> Result<QuickTaskAiParsed, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(crate::tr!(
            "Il testo del task non può essere vuoto",
            "The task text cannot be empty"
        ).to_string());
    }

    let projects_json = serde_json::to_string(&projects)
        .map_err(|e| crate::tr!(
            format!("Serializzazione progetti fallita: {}", e),
            format!("Serializing projects failed: {}", e)
        ))?;
    let directives_json = serde_json::to_string(&directives)
        .map_err(|e| crate::tr!(
            format!("Serializzazione direttive fallita: {}", e),
            format!("Serializing directives failed: {}", e)
        ))?;
    let roles_json = serde_json::to_string(&roles)
        .map_err(|e| crate::tr!(
            format!("Serializzazione ruoli fallita: {}", e),
            format!("Serializing roles failed: {}", e)
        ))?;
    let catalog_models_json = serde_json::to_string(&catalog_models)
        .map_err(|e| crate::tr!(
            format!("Serializzazione catalogo modelli fallita: {}", e),
            format!("Serializing the model catalog failed: {}", e)
        ))?;

    // Su Windows CreateProcessW ha un limite di 32.767 caratteri: cataloghi e testo utente
    // confluiscono tutti nel file di contesto allegato via sintassi @ di omp.
    let context_markdown = format!(
        "# Richiesta Utente\n{}\n\n# Elenco Progetti Disponibili\n```json\n{}\n```\n\n# Direttive Speciali Disponibili\n```json\n{}\n```\n\n# Ruoli Standard Disponibili\n```json\n{}\n```\n\n# Modelli Disponibili nel Catalogo\n```json\n{}\n```\n",
        trimmed,
        projects_json,
        directives_json,
        roles_json,
        catalog_models_json
    );

    let user_prompt = "Analizza la richiesta utente contenuta nel file allegato e rispondi solo con il JSON richiesto.";

    let prompt = quick_task_parser_system_prompt(crate::i18n::code());
    let model_sel = model_selector.clone();
    let raw_output = tokio::task::spawn_blocking(move || {
        run_ephemeral_omp_raw(
            &prompt,
            Some(&context_markdown),
            user_prompt,
            model_sel.as_deref(),
        )
    })
    .await
    .map_err(|e| crate::tr!(
            format!("Task thread interrotto: {}", e),
            format!("Task thread interrupted: {}", e)
        ))??;

    let json_text = extract_json_payload(&raw_output)?;

    let parsed: QuickTaskAiParsed = serde_json::from_str(&json_text).map_err(|e| {
        crate::tr!(
            format!(
            "Parsing risposta JSON da omp fallito: {}. Output grezzo: {}",
            e, json_text
        ),
            format!(
            "Parsing the JSON response from omp failed: {}. Raw output: {}",
            e, json_text
        )
        )
    })?;

    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn la_scorciatoia_scelta_precede_le_predefinite() {
        let chosen: Vec<_> = shortcut_candidates(Some("CommandOrControl+alt+KeyJ")).collect();
        assert_eq!(chosen, ["CommandOrControl+alt+KeyJ", "alt+Space", "control+alt+Space"]);
        assert_eq!(shortcut_candidates(None).collect::<Vec<_>>(), DEFAULT_COMPANION_SHORTCUTS);
        for accelerator in chosen {
            assert!(accelerator.parse::<Shortcut>().is_ok(), "{accelerator}");
        }
    }

    #[test]
    fn lo_stato_senza_scorciatoia_si_legge_ancora() {
        let old: CompanionState =
            serde_json::from_str(r#"{"isPinned":true,"x":1,"y":2,"width":3,"height":4}"#).unwrap();
        assert!(old.is_pinned);
        assert_eq!(old.shortcut, None);
    }

    #[test]
    fn chiusura_di_riserva_solo_se_la_vista_non_risponde() {
        let first = begin_dismiss();
        assert!(dismiss_still_pending(first));
        settle_dismiss();
        assert!(!dismiss_still_pending(first));
        let second = begin_dismiss();
        assert!(second > first);
        assert!(dismiss_still_pending(second));
        settle_dismiss();
        assert!(!dismiss_still_pending(second));
    }

}
