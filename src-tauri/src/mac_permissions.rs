//! Permessi di macOS che Studio e i suoi agenti usano (Studio Doctor).
//!
//! Lo stato si legge dal sistema a ogni richiesta: nessuna copia salvata. Dove
//! macOS non dice nulla (rete locale, o notifiche mai chieste) lo stato e'
//! `unknown`, mai inventato. Sulle altre piattaforme l'elenco e' vuoto.

use serde::Serialize;
use tauri::command;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PermissionState {
    Granted,
    Denied,
    /// macOS lo chiede alla prima richiesta.
    Ask,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
pub struct PermissionDto {
    pub id: &'static str,
    pub state: PermissionState,
}

/// Ordine di presentazione nell'interfaccia.
#[cfg(any(target_os = "macos", test))]
pub const PERMISSION_IDS: [&str; 6] = [
    "screen",
    "disk",
    "accessibility",
    "microphone",
    "notifications",
    "network",
];

/// Pannello di Impostazioni di Sistema da aprire per un permesso.
pub fn pane_url(id: &str) -> Option<&'static str> {
    Some(match id {
        "screen" => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        "disk" => "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
        "accessibility" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
        }
        "microphone" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
        }
        "notifications" => "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
        "network" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork"
        }
        _ => return None,
    })
}

/// Esito del tentativo di lettura di un file protetto da «Accesso completo al disco».
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn disk_state_from_probe(result: Result<(), std::io::ErrorKind>) -> PermissionState {
    match result {
        Ok(()) => PermissionState::Granted,
        Err(std::io::ErrorKind::PermissionDenied) => PermissionState::Denied,
        Err(_) => PermissionState::Unknown,
    }
}

/// Valori di `AVAuthorizationStatus` e `UNAuthorizationStatus`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn microphone_state(status: isize) -> PermissionState {
    match status {
        0 => PermissionState::Ask,
        1 | 2 => PermissionState::Denied,
        3 => PermissionState::Granted,
        _ => PermissionState::Unknown,
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn notification_state(status: isize) -> PermissionState {
    match status {
        1 => PermissionState::Denied,
        // 2 autorizzate, 3 provvisorie. 0 = mai chieste con questa API: Studio
        // invia con quella precedente, quindi non si sa.
        2 | 3 => PermissionState::Granted,
        _ => PermissionState::Unknown,
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::time::Duration;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> u8;
    }

    extern "C" {
        fn dlopen(path: *const std::ffi::c_char, mode: std::ffi::c_int) -> *mut std::ffi::c_void;
    }

    /// Carica i framework prima di chiederne una classe: un blocco `link` vuoto
    /// non aggiunge nulla al binario, e la classe assente lancia un'eccezione
    /// Objective-C che chiude il processo. Il caricamento riesce anche dalla
    /// cache dei framework di sistema.
    fn load_frameworks() {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            for path in ["AVFoundation", "UserNotifications"] {
                let full = std::ffi::CString::new(format!("/System/Library/Frameworks/{path}.framework/{path}"))
                    .expect("percorso senza zeri");
                unsafe { dlopen(full.as_ptr(), 2) };
            }
        });
    }

    fn disk() -> PermissionState {
        let Some(home) = std::env::var_os("HOME") else {
            return PermissionState::Unknown;
        };
        let probe = std::path::Path::new(&home)
            .join("Library/Application Support/com.apple.TCC/TCC.db");
        disk_state_from_probe(
            std::fs::File::open(probe)
                .map(drop)
                .map_err(|error| error.kind()),
        )
    }

    /// Vero solo dentro l'app confezionata. Fuori (prove, strumenti) chiedere
    /// i permessi di registrazione a macOS lancia un'eccezione che chiude il
    /// processo: senza Info.plist non c'e' nulla da leggere.
    fn in_app_bundle() -> bool {
        autoreleasepool(|_| {
            let bundle: Retained<AnyObject> = unsafe { msg_send![class!(NSBundle), mainBundle] };
            let identifier: Option<Retained<AnyObject>> =
                unsafe { msg_send![&bundle, bundleIdentifier] };
            identifier.is_some()
        })
    }

    fn microphone() -> PermissionState {
        if !in_app_bundle() {
            return PermissionState::Unknown;
        }
        load_frameworks();
        // Il tipo di media si costruisce come NSString: AVFoundation lo
        // confronta per contenuto con AVMediaTypeAudio.
        autoreleasepool(|_| {
            let media: Retained<AnyObject> = unsafe {
                let c = c"audio";
                msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()]
            };
            let status: isize = unsafe {
                msg_send![class!(AVCaptureDevice), authorizationStatusForMediaType: &*media]
            };
            microphone_state(status)
        })
    }

    fn notifications() -> PermissionState {
        autoreleasepool(|_| {
            // Senza bundle (test, sviluppo) `currentNotificationCenter` lancia
            // un'eccezione che chiuderebbe il processo.
            if !in_app_bundle() {
                return PermissionState::Unknown;
            }
            load_frameworks();
            let center: Retained<AnyObject> = unsafe {
                msg_send![class!(UNUserNotificationCenter), currentNotificationCenter]
            };
            let (sender, receiver) = std::sync::mpsc::channel::<isize>();
            let handler = block2::RcBlock::new(move |settings: *mut AnyObject| {
                let status: isize = unsafe { msg_send![&*settings, authorizationStatus] };
                let _ = sender.send(status);
            });
            let _: () = unsafe {
                msg_send![&center, getNotificationSettingsWithCompletionHandler: &*handler]
            };
            receiver
                .recv_timeout(Duration::from_secs(2))
                .map_or(PermissionState::Unknown, notification_state)
        })
    }

    pub(super) fn state(id: &str) -> PermissionState {
        let flag = |granted: bool| {
            if granted {
                PermissionState::Granted
            } else {
                PermissionState::Denied
            }
        };
        match id {
            "screen" => flag(crate::capture::screen_recording_granted()),
            "disk" => disk(),
            "accessibility" => flag(unsafe { AXIsProcessTrusted() } != 0),
            "microphone" => microphone(),
            "notifications" => notifications(),
            _ => PermissionState::Unknown,
        }
    }
}

/// Stato dei permessi di questo computer; vuoto fuori da macOS.
pub fn read_permissions() -> Vec<PermissionDto> {
    #[cfg(target_os = "macos")]
    {
        PERMISSION_IDS
            .iter()
            .map(|id| PermissionDto {
                id,
                state: mac::state(id),
            })
            .collect()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Vec::new()
    }
}

#[command]
pub async fn macos_permissions() -> Result<Vec<PermissionDto>, String> {
    tokio::task::spawn_blocking(read_permissions)
        .await
        .map_err(|error| error.to_string())
}

/// Apre il pannello di sistema del permesso. Per la registrazione schermo prima
/// fa la richiesta di sistema, che aggiunge Studio all'elenco.
#[command]
pub async fn open_permission_pane(id: String) -> Result<(), String> {
    let url = pane_url(&id).ok_or_else(|| format!("permission: {id}"))?;
    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        if id == "screen" {
            crate::capture::request_screen_recording();
        }
        tauri_plugin_opener::open_url(url, None::<&str>).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {


    use super::*;

    #[test]
    fn ogni_permesso_ha_il_suo_pannello() {
        for id in PERMISSION_IDS {
            assert!(pane_url(id).is_some(), "manca il pannello di {id}");
        }
        assert_eq!(pane_url("altro"), None);
    }

    #[test]
    fn disco_distingue_negato_da_non_determinabile() {
        assert_eq!(disk_state_from_probe(Ok(())), PermissionState::Granted);
        assert_eq!(
            disk_state_from_probe(Err(std::io::ErrorKind::PermissionDenied)),
            PermissionState::Denied
        );
        assert_eq!(
            disk_state_from_probe(Err(std::io::ErrorKind::NotFound)),
            PermissionState::Unknown
        );
    }

    #[test]
    fn microfono_non_chiesto_non_e_negato() {
        assert_eq!(microphone_state(0), PermissionState::Ask);
        assert_eq!(microphone_state(2), PermissionState::Denied);
        assert_eq!(microphone_state(3), PermissionState::Granted);
    }

    #[test]
    fn notifiche_mai_chieste_restano_ignote() {
        assert_eq!(notification_state(0), PermissionState::Unknown);
        assert_eq!(notification_state(1), PermissionState::Denied);
        assert_eq!(notification_state(2), PermissionState::Granted);
    }
}
