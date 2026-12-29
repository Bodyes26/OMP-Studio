//! Comandi del telefono sul desktop (S73): QR monouso per il punto della chat
//! (R-REM-37) e cattura singola della finestra di Studio autorizzata per
//! dispositivo (R-REM-39). Il relay non conserva immagini né permessi.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::remote::capture_permissions::{self, is_valid_device_id};
use crate::remote::RemoteManager;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffCode {
    pub token: String,
    pub url: String,
    pub expires_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureResult {
    pub mime_type: String,
    pub data: String,
    pub captured_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostPhone {
    pub id: String,
    pub name: String,
    pub created_at: u64,
    pub last_seen_at: Option<u64>,
    pub last_active_at: Option<u64>,
    #[serde(default)]
    pub capture_allowed: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostDevicesPayload {
    #[serde(default)]
    devices: Vec<HostPhone>,
}

pub(crate) fn remote_manager(app: &AppHandle) -> Result<tauri::State<'_, RemoteManager>, String> {
    app.try_state::<RemoteManager>().ok_or_else(|| {
        crate::tr!(
            "Modulo di controllo remoto non inizializzato",
            "Remote control module not initialized"
        )
        .to_string()
    })
}

fn relay_and_credential(manager: &RemoteManager) -> Result<(String, String), String> {
    let config = manager.ctx.config.lock();
    let relay = config
        .relay_url
        .clone()
        .map(|url| url.trim_end_matches('/').to_string());
    let credential = config.credential.clone();
    match (relay, credential) {
        (Some(relay), Some(credential)) if !relay.is_empty() && !credential.is_empty() => {
            Ok((relay, credential))
        }
        _ => Err(crate::tr!(
            "Questo computer non e' abbinato a un server di Studio Remote",
            "This computer is not paired with a Studio Remote server"
        )
        .to_string()),
    }
}

/// R-REM-37: crea un QR monouso (due minuti) che apre il messaggio esatto sul
/// telefono già abbinato. Non è un codice di abbinamento.
#[tauri::command]
pub async fn remote_create_handoff(
    app: AppHandle,
    project_id: String,
    lane_id: String,
    message_id: String,
) -> Result<HandoffCode, String> {
    if project_id.trim().is_empty() || lane_id.trim().is_empty() || message_id.trim().is_empty() {
        return Err(crate::tr!("Punto della chat non valido", "Invalid chat point").to_string());
    }
    let state = remote_manager(&app)?;
    let (relay, credential) = relay_and_credential(&state)?;
    let response = state
        .ctx
        .http_client()
        .await
        .post(format!("{relay}/v1/host/handoff"))
        .bearer_auth(&credential)
        .json(&serde_json::json!({
            "projectId": project_id,
            "laneId": lane_id,
            "messageId": message_id,
        }))
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    match response.status() {
        status if status.is_success() => response.json::<HandoffCode>().await.map_err(|error| {
            crate::tr!(
                format!("Risposta del relay non valida: {error}"),
                format!("Invalid relay response: {error}")
            )
        }),
        reqwest::StatusCode::UNAUTHORIZED => Err(crate::tr!(
            "Credenziale dell'host rifiutata dal relay",
            "Host credential rejected by the relay"
        )
        .to_string()),
        reqwest::StatusCode::TOO_MANY_REQUESTS => Err(crate::tr!(
            "Troppi QR attivi, attendi la scadenza",
            "Too many active QR codes, wait for one to expire"
        )
        .to_string()),
        status => Err(crate::tr!(
            format!("Il relay ha rifiutato il QR ({status})"),
            format!("The relay refused the QR code ({status})")
        )),
    }
}

/// R-REM-39: telefoni abbinati a questo host, con il permesso di cattura locale.
#[tauri::command]
pub async fn remote_list_phones(app: AppHandle) -> Result<Vec<HostPhone>, String> {
    let state = remote_manager(&app)?;
    let (relay, credential) = relay_and_credential(&state)?;
    let response = state
        .ctx
        .http_client()
        .await
        .get(format!("{relay}/v1/host/devices"))
        .bearer_auth(&credential)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err(crate::tr!(
            "Credenziale dell'host rifiutata dal relay",
            "Host credential rejected by the relay"
        )
        .to_string());
    }
    if !response.status().is_success() {
        return Err(crate::tr!(
            format!(
                "Il relay ha rifiutato l'elenco dei telefoni ({})",
                response.status()
            ),
            format!("The relay refused the phone list ({})", response.status())
        ));
    }
    let mut payload: HostDevicesPayload =
        response.json().await.map_err(|error| error.to_string())?;
    let permissions_path = capture_permissions::permissions_path(&state.config_path);
    // Il file viene letto una volta per dispositivo tramite l'API pubblica; il
    // numero di telefoni abbinati è piccolo.
    for device in &mut payload.devices {
        device.capture_allowed = capture_permissions::is_allowed(&permissions_path, &device.id);
    }
    Ok(payload.devices)
}

/// R-REM-39: abilita o revoca la cattura della finestra per un singolo telefono.
#[tauri::command]
pub async fn remote_set_capture_permission(
    app: AppHandle,
    device_id: String,
    allowed: bool,
) -> Result<Vec<String>, String> {
    if !is_valid_device_id(&device_id) {
        return Err(
            crate::tr!("Identificativo dispositivo non valido", "Invalid device id").to_string(),
        );
    }
    let state = remote_manager(&app)?;
    let path = capture_permissions::permissions_path(&state.config_path);
    capture_permissions::set_allowed(&path, &device_id, allowed)
}

/// R-REM-39: cattura singola della finestra di Studio. Il permesso è verificato
/// qui, nel processo nativo, e la cattura usa solo la finestra principale.
#[tauri::command]
pub async fn remote_capture_studio_window(
    app: AppHandle,
    device_id: String,
) -> Result<CaptureResult, String> {
    if !is_valid_device_id(&device_id) {
        return Err(
            crate::tr!("Identificativo dispositivo non valido", "Invalid device id").to_string(),
        );
    }
    let path = capture_permissions::permissions_path(&remote_manager(&app)?.config_path);
    let authorized = || {
        capture_permissions::is_allowed(&path, &device_id)
            .then_some(())
            .ok_or_else(|| crate::tr!(
                "La cattura della finestra non e' abilitata per questo telefono",
                "Window capture is not enabled for this phone"
            ).to_string())
    };
    authorized()?;
    let payload = crate::capture::capture_main_window_for_remote(app).await?;
    // La revoca durante la cattura deve impedire anche la consegna.
    authorized()?;
    Ok(CaptureResult {
        mime_type: payload.mime_type,
        data: payload.data,
        captured_at: payload.captured_at,
    })
}
