//! Notifiche native per progetto su Windows e macOS, con ritiro (CPN-004).

use tauri::AppHandle;
#[cfg(target_os = "windows")]
use tauri::Manager;

#[cfg(target_os = "windows")]
use parking_lot::Mutex;
#[cfg(target_os = "windows")]
use std::collections::HashMap;
#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "windows")]
use std::sync::LazyLock;
#[cfg(target_os = "windows")]
use tauri::Emitter;
#[cfg(target_os = "windows")]
use windows::core::HSTRING;
#[cfg(target_os = "windows")]
use windows::Data::Xml::Dom::XmlDocument;
#[cfg(target_os = "windows")]
use windows::Foundation::TypedEventHandler;
#[cfg(target_os = "windows")]
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

#[cfg(target_os = "windows")]
pub const TOAST_TAG: &str = "alert";

/// File delle notifiche di progetto: dopo un riavvio permette di riconoscere
/// ancora quali avvisi erano domande (CPN-004).
#[cfg(any(target_os = "windows", target_os = "macos"))]
fn notifications_store_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("project-notifications.json"))
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn read_notifications_store(app: &AppHandle) -> Option<String> {
    let path = notifications_store_path(app)?;
    std::fs::read_to_string(path).ok()
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn write_notifications_store(app: &AppHandle, raw: String) {
    let Some(path) = notifications_store_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, raw);
}

#[cfg(target_os = "windows")]
pub fn project_to_group(project_id: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(project_id.as_bytes());
    format!("{:x}", hasher.finalize())
}

#[cfg(target_os = "windows")]
pub fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

#[cfg(target_os = "windows")]
pub fn is_main_window_focused(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    if window.is_minimized().unwrap_or(false) {
        return false;
    }
    if let Ok(hwnd_raw) = window.hwnd() {
        let fg = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
        if !fg.is_null() && std::ptr::eq(fg, hwnd_raw.0 as _) {
            return true;
        }
    }
    window.is_focused().unwrap_or(false)
}

#[cfg(target_os = "windows")]
struct ComGuard(bool);

#[cfg(target_os = "windows")]
impl ComGuard {
    fn new() -> Self {
        let hr = unsafe {
            windows_sys::Win32::System::Com::CoInitializeEx(
                std::ptr::null_mut(),
                windows_sys::Win32::System::Com::COINIT_APARTMENTTHREADED as u32,
            )
        };
        Self(hr == 0 || hr == 1)
    }
}

#[cfg(target_os = "windows")]
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe { windows_sys::Win32::System::Com::CoUninitialize() };
        }
    }
}

#[cfg(target_os = "windows")]
fn get_aumid(app: &AppHandle) -> Result<String, String> {
    let id = app.config().identifier.clone();
    if id.is_empty() {
        return Err(crate::tr!(
            "AUMID non configurato in tauri.conf.json",
            "AUMID not configured in tauri.conf.json"
        ).to_string());
    }
    Ok(id)
}

#[cfg(target_os = "windows")]
struct WindowsNotificationManager {
    /// Il booleano dice se l'avviso e' una domanda: solo quelle si ritirano da sole.
    active_toasts: HashMap<String, (ToastNotification, bool)>,
}

#[cfg(target_os = "windows")]
static MANAGER: LazyLock<Mutex<WindowsNotificationManager>> = LazyLock::new(|| {
    Mutex::new(WindowsNotificationManager {
        active_toasts: HashMap::new(),
    })
});

/// Ultimo avviso notificato per progetto (`true` se domanda), anche fra un
/// riavvio e l'altro: serve a ritirare le domande gia' chiuse.
#[cfg(target_os = "windows")]
static PERSISTED_QUESTIONS: LazyLock<Mutex<HashMap<String, bool>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
#[cfg(target_os = "windows")]
static PERSISTED_QUESTIONS_LOADED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
fn hydrate_persisted_questions(app: &AppHandle) {
    if PERSISTED_QUESTIONS_LOADED.swap(true, Ordering::SeqCst) {
        return;
    }
    let loaded = read_notifications_store(app)
        .and_then(|raw| serde_json::from_str::<HashMap<String, bool>>(&raw).ok())
        .unwrap_or_default();
    *PERSISTED_QUESTIONS.lock() = loaded;
}

#[cfg(target_os = "windows")]
fn persist_questions(app: &AppHandle) {
    let Ok(raw) = serde_json::to_string(&*PERSISTED_QUESTIONS.lock()) else {
        return;
    };
    write_notifications_store(app, raw);
}

#[cfg(target_os = "windows")]
fn show_toast_native(
    aumid: &str,
    project_id: &str,
    title: &str,
    body: &str,
    silent: bool,
    on_activate: Option<Box<dyn Fn() + Send + 'static>>,
) -> Result<ToastNotification, String> {
    let _com = ComGuard::new();
    let group = project_to_group(project_id);
    let audio = if silent {
        "<audio silent=\"true\"/>"
    } else {
        ""
    };
    let xml = format!(
        "<toast launch=\"{}\">\
            <visual>\
                <binding template=\"ToastGeneric\">\
                    <text>{}</text>\
                    <text>{}</text>\
                </binding>\
            </visual>\
            {}\
        </toast>",
        escape_xml(project_id),
        escape_xml(title),
        escape_xml(body),
        audio
    );

    let doc = XmlDocument::new().map_err(|e| format!("XmlDocument::new: {e}"))?;
    doc.LoadXml(&HSTRING::from(xml.as_str()))
        .map_err(|e| format!("LoadXml: {e}"))?;
    let toast = ToastNotification::CreateToastNotification(&doc)
        .map_err(|e| format!("CreateToastNotification: {e}"))?;
    toast
        .SetGroup(&HSTRING::from(group.as_str()))
        .map_err(|e| format!("SetGroup: {e}"))?;
    toast
        .SetTag(&HSTRING::from(TOAST_TAG))
        .map_err(|e| format!("SetTag: {e}"))?;

    if let Some(callback) = on_activate {
        toast
            .Activated(&TypedEventHandler::new(move |_sender, _args| {
                callback();
                Ok(())
            }))
            .map_err(|e| format!("Activated: {e}"))?;
    }

    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(aumid))
        .map_err(|e| format!("CreateToastNotifierWithId: {e}"))?;
    notifier.Show(&toast).map_err(|e| format!("Show: {e}"))?;
    Ok(toast)
}

#[cfg(target_os = "windows")]
fn hide_and_clear_toast_native(
    aumid: &str,
    project_id: &str,
    active_toast: Option<&ToastNotification>,
) -> Result<(), String> {
    let _com = ComGuard::new();
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(aumid))
        .map_err(|e| format!("CreateToastNotifierWithId: {e}"))?;

    if let Some(toast) = active_toast {
        notifier.Hide(toast).map_err(|e| format!("Hide: {e}"))?;
    }

    let group = project_to_group(project_id);
    let history = ToastNotificationManager::History().map_err(|e| format!("History: {e}"))?;
    let gh = HSTRING::from(group.as_str());
    let ah = HSTRING::from(aumid);
    history
        .RemoveGroupWithId(&gh, &ah)
        .map_err(|e| format!("RemoveGroupWithId: {e}"))?;
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn send_project_notification(
    app: AppHandle,
    project_id: String,
    title: String,
    body: String,
    silent: bool,
    test: bool,
    allow_focused: bool,
    question: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        hydrate_persisted_questions(&app);
        let mut manager = MANAGER.lock();
        if !test && !allow_focused && is_main_window_focused(&app) {
            return Ok(());
        }

        let aumid = get_aumid(&app)?;
        let app_handle = app.clone();
        let pid_activation = project_id.clone();

        let on_activate: Option<Box<dyn Fn() + Send + 'static>> = if test {
            None
        } else {
            Some(Box::new(move || {
                let _ = app_handle.emit(
                    "studio-focus-project",
                    serde_json::json!({ "projectId": pid_activation }),
                );
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }))
        };

        let toast = show_toast_native(&aumid, &project_id, &title, &body, silent, on_activate)?;
        manager.active_toasts.insert(project_id.clone(), (toast, question));
        PERSISTED_QUESTIONS.lock().insert(project_id, question);
        drop(manager);
        persist_questions(&app);
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (test, allow_focused);
        macos::send(&app, project_id, title, body, silent, question)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (app, project_id, title, body, silent, test, allow_focused, question);
        Err(crate::tr!(
            "L'invio di notifiche di progetto è supportato solo su Windows e macOS",
            "send_project_notification is only supported on Windows and macOS"
        )
        .to_string())
    }
}

#[tauri::command]
pub fn dismiss_project_notifications(
    app: AppHandle,
    project_id: String,
    questions_only: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        hydrate_persisted_questions(&app);
        let mut manager = MANAGER.lock();
        // Un progetto ha un solo toast: se nel frattempo un altro avviso ha
        // sostituito la domanda, quello resta. Dopo un riavvio la mappa dei
        // toast vivi e' vuota: l'ultimo tipo notificato viene dal file.
        let active_is_question = manager.active_toasts.get(&project_id).map(|(_, question)| *question);
        let was_question = match active_is_question {
            Some(value) => value,
            None => PERSISTED_QUESTIONS
                .lock()
                .get(&project_id)
                .copied()
                .unwrap_or(false),
        };
        if questions_only && !was_question {
            return Ok(());
        }
        let aumid = get_aumid(&app)?;
        let active = manager.active_toasts.remove(&project_id);
        PERSISTED_QUESTIONS.lock().remove(&project_id);
        drop(manager);
        persist_questions(&app);
        hide_and_clear_toast_native(&aumid, &project_id, active.as_ref().map(|(toast, _)| toast))
    }
    #[cfg(target_os = "macos")]
    {
        macos::dismiss(&app, &project_id, questions_only);
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (app, project_id, questions_only);
        Err(crate::tr!(
            "La chiusura delle notifiche di progetto è supportata solo su Windows e macOS",
            "dismiss_project_notifications is only supported on Windows and macOS"
        )
        .to_string())
    }
}

/// Su macOS l'invio resta quello del plugin, che assegna da se' un id casuale:
/// il ritiro ritrova l'avviso nel centro notifiche per titolo e testo. Gli
/// avvisi noti vengono anche salvati su disco, cosi' dopo un riavvio le domande
/// gia' chiuse si possono ritirare.
#[cfg(target_os = "macos")]
mod macos {
    use parking_lot::Mutex;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::LazyLock;
    use tauri::AppHandle;
    use tauri_plugin_notification::NotificationExt;

    #[derive(Clone, PartialEq, Debug, serde::Serialize, serde::Deserialize)]
    pub(super) struct Sent {
        pub title: String,
        pub body: String,
        pub question: bool,
    }

    /// Avvisi ricordati per progetto: i piu' vecchi li gestisce il sistema.
    const MAX_SENT: usize = 20;
    static SENT: LazyLock<Mutex<HashMap<String, Vec<Sent>>>> =
        LazyLock::new(|| Mutex::new(HashMap::new()));
    static SENT_LOADED: AtomicBool = AtomicBool::new(false);

    fn hydrate(app: &AppHandle) {
        if SENT_LOADED.swap(true, Ordering::SeqCst) {
            return;
        }
        let Some(raw) = super::read_notifications_store(app) else {
            return;
        };
        if let Ok(loaded) = serde_json::from_str::<HashMap<String, Vec<Sent>>>(&raw) {
            *SENT.lock() = loaded;
        }
    }

    fn persist(app: &AppHandle) {
        if let Ok(raw) = serde_json::to_string(&*SENT.lock()) {
            super::write_notifications_store(app, raw);
        }
    }

    /// Il suono di sistema segue l'impostazione «Segnale sonoro».
    pub(super) fn sound_name(silent: bool) -> Option<&'static str> {
        if silent {
            None
        } else {
            Some("NSUserNotificationDefaultSoundName")
        }
    }

    pub(super) fn send(
        app: &AppHandle,
        project_id: String,
        title: String,
        body: String,
        silent: bool,
        question: bool,
    ) -> Result<(), String> {
        hydrate(app);
        let mut builder = app
            .notification()
            .builder()
            .title(&title)
            .body(&body);
        if let Some(sound) = sound_name(silent) {
            builder = builder.sound(sound);
        }
        builder.show().map_err(|e| e.to_string())?;
        let mut sent = SENT.lock();
        let list = sent.entry(project_id).or_default();
        if list.len() >= MAX_SENT {
            list.remove(0);
        }
        list.push(Sent { title, body, question });
        drop(sent);
        persist(app);
        Ok(())
    }

    /// Toglie dalla lista gli avvisi da ritirare e li restituisce.
    pub(super) fn take(list: &mut Vec<Sent>, questions_only: bool) -> Vec<Sent> {
        let (gone, kept) = std::mem::take(list)
            .into_iter()
            .partition(|sent| sent.question || !questions_only);
        *list = kept;
        gone
    }

    pub(super) fn dismiss(app: &AppHandle, project_id: &str, questions_only: bool) {
        hydrate(app);
        let gone = {
            let mut sent = SENT.lock();
            sent.get_mut(project_id)
                .map(|list| take(list, questions_only))
                .unwrap_or_default()
        };
        if !gone.is_empty() {
            remove_delivered(gone);
            persist(app);
        }
    }

    /// Un avviso consegnato per ogni voce: due progetti omonimi hanno testi
    /// uguali e il ritiro di uno non deve portare via quello dell'altro.
    #[allow(deprecated)]
    pub(super) fn remove_delivered(mut gone: Vec<Sent>) {
        use objc2_foundation::NSUserNotificationCenter;
        let center = NSUserNotificationCenter::defaultUserNotificationCenter();
        for notification in center.deliveredNotifications().iter() {
            let title = notification.title().map(|t| t.to_string()).unwrap_or_default();
            let body = notification.informativeText().map(|t| t.to_string()).unwrap_or_default();
            if let Some(index) = gone.iter().position(|s| s.title == title && s.body == body) {
                gone.swap_remove(index);
                center.removeDeliveredNotification(&notification);
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn sent(body: &str, question: bool) -> Sent {
            Sent { title: "OMP Studio".into(), body: body.into(), question }
        }

        #[test]
        fn closing_a_question_keeps_the_other_alerts() {
            let mut list = vec![sent("git", false), sent("ask", true), sent("done", false)];
            assert_eq!(take(&mut list, true), vec![sent("ask", true)]);
            assert_eq!(list, vec![sent("git", false), sent("done", false)]);
            assert_eq!(take(&mut list, false).len(), 2);
            assert!(list.is_empty());
        }

        #[test]
        fn sound_follows_the_notification_setting() {
            assert_eq!(sound_name(true), None);
            assert_eq!(sound_name(false), Some("NSUserNotificationDefaultSoundName"));
        }
    }
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;

    #[test]
    fn test_escape_xml() {
        assert_eq!(
            escape_xml("a & b < c > d \" e '"),
            "a &amp; b &lt; c &gt; d &quot; e &apos;"
        );
        assert_eq!(escape_xml("normal text 123"), "normal text 123");
    }

    #[test]
    fn test_project_group_stability_and_no_collision() {
        let g1 = project_to_group("a/b");
        let g2 = project_to_group("a_b");
        assert_ne!(
            g1, g2,
            "Different project IDs must have distinct SHA-256 groups"
        );
        assert_eq!(g1.len(), 64);
        assert_eq!(g2.len(), 64);
        assert_eq!(g1, project_to_group("a/b"), "Group must be stable");
    }

    #[test]
    #[ignore]
    #[cfg(target_os = "windows")]
    fn test_native_winrt_toast_smoke() {
        let _com = ComGuard::new();
        let aumid = "sh.omp.studio";
        let p1 = "__smoke_test_project_1__";
        let p2 = "__smoke_test_project_2__";
        let process_id: Vec<u16> = aumid.encode_utf16().chain(Some(0)).collect();
        let hr = unsafe {
            windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(
                process_id.as_ptr(),
            )
        };
        assert!(hr >= 0, "Setting smoke process AUMID failed: {hr:#x}");

        let _ = hide_and_clear_toast_native(aumid, p1, None);
        let _ = hide_and_clear_toast_native(aumid, p2, None);

        let run = || -> Result<(), String> {
            let t1 = show_toast_native(aumid, p1, "Smoke 1", "Body 1", true, None)?;
            let t2 = show_toast_native(aumid, p2, "Smoke 2", "Body 2", true, None)?;

            let history = ToastNotificationManager::History().map_err(|e| format!("{e}"))?;
            let wait_for_groups = |first: bool, second: bool| -> Result<(), String> {
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
                loop {
                    let items = history
                        .GetHistoryWithId(&HSTRING::from(aumid))
                        .map_err(|e| format!("GetHistoryWithId: {e}"))?;
                    let mut found = (false, false);
                    for i in 0..items.Size().map_err(|e| format!("History.Size: {e}"))? {
                        let item = items
                            .GetAt(i)
                            .map_err(|e| format!("History.GetAt({i}): {e}"))?;
                        let project = item
                            .Content()
                            .and_then(|doc| doc.DocumentElement())
                            .and_then(|root| root.GetAttribute(&HSTRING::from("launch")))
                            .map_err(|e| format!("History[{i}].Content: {e}"))?
                            .to_string();
                        found.0 |= project == p1;
                        found.1 |= project == p2;
                    }
                    if found == (first, second) {
                        return Ok(());
                    }
                    if std::time::Instant::now() >= deadline {
                        return Err(format!(
                            "History groups: expected {first:?}/{second:?}, found {found:?}"
                        ));
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
            };
            wait_for_groups(true, true)?;

            hide_and_clear_toast_native(aumid, p1, Some(&t1))?;

            wait_for_groups(false, true)?;

            hide_and_clear_toast_native(aumid, p2, Some(&t2))?;
            Ok(())
        };

        let result = run();
        let _ = hide_and_clear_toast_native(aumid, p1, None);
        let _ = hide_and_clear_toast_native(aumid, p2, None);

        assert!(result.is_ok(), "Smoke WinRT failed: {:?}", result);
    }
}
