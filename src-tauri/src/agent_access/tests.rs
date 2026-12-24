use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{json, Value};

use super::*;

#[derive(Default)]
struct FakeFrontend {
    events: Arc<Mutex<Vec<CommandEvent>>>,
    fail: bool,
}

impl Frontend for FakeFrontend {
    fn emit_command(&self, event: &CommandEvent) -> Result<(), String> {
        if self.fail {
            return Err("window gone".into());
        }
        self.events.lock().push(event.clone());
        Ok(())
    }
}

struct Fixture {
    _dir: tempdir::TempDir,
    access: Arc<AgentAccess>,
    events: Arc<Mutex<Vec<CommandEvent>>>,
}

mod tempdir {
    /// Cartella temporanea minima: niente dipendenze nuove per i test.
    pub struct TempDir(pub std::path::PathBuf);
    impl TempDir {
        pub fn new(tag: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("aga-{tag}-{}", uuid::Uuid::new_v4().simple()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

fn fixture(tag: &str) -> Fixture {
    let dir = tempdir::TempDir::new(tag);
    let events = Arc::new(Mutex::new(Vec::new()));
    let frontend = FakeFrontend {
        events: events.clone(),
        fail: false,
    };
    let access = Arc::new(AgentAccess::new(
        dir.0.join("agent-access"),
        Box::new(frontend),
    ));
    Fixture {
        _dir: dir,
        access,
        events,
    }
}

fn credential(access: &AgentAccess, view: &ClientView) -> (String, String) {
    let raw = std::fs::read(&view.credential_path).unwrap();
    let parsed: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!(parsed["hostId"], json!(access.host_id()));
    (
        parsed["clientId"].as_str().unwrap().to_string(),
        parsed["token"].as_str().unwrap().to_string(),
    )
}

fn line(client: &str, token: &str, op: &str, args: Value) -> Vec<u8> {
    serde_json::to_vec(
        &json!({ "v": 1, "id": "r1", "clientId": client, "token": token, "op": op, "args": args }),
    )
    .unwrap()
}

fn error_code(response: &Value) -> &str {
    response["error"]["code"].as_str().unwrap_or("")
}

fn enabled_client(fx: &Fixture, scopes: &[Scope], projects: &[&str]) -> (String, String) {
    fx.access.set_enabled_flag(true).unwrap();
    let projects: Vec<String> = projects.iter().map(|p| p.to_string()).collect();
    let view = fx
        .access
        .create_client("Hermes test", scopes, &projects, false)
        .unwrap();
    credential(&fx.access, &view)
}

#[test]
fn access_is_off_by_default_and_token_is_never_stored() {
    let fx = fixture("default");
    let status = fx.access.status();
    assert!(!status.enabled);
    assert!(!status.listening);
    let view = fx
        .access
        .create_client("Hermes test", &[Scope::Read], &[], false)
        .unwrap();
    let (_, token) = credential(&fx.access, &view);
    let config = std::fs::read_to_string(fx.access.dir.join(CONFIG_FILE)).unwrap();
    assert!(
        !config.contains(&token),
        "il token non deve stare nella configurazione"
    );
    assert!(config.contains(&token_hash(&token)));
    let status_json = serde_json::to_string(&fx.access.status()).unwrap();
    assert!(
        !status_json.contains(&token),
        "lo stato per le Impostazioni non porta il token"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&view.credential_path)
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
        let dir_mode = std::fs::metadata(&fx.access.dir)
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(dir_mode, 0o700);
    }
}

#[tokio::test]
async fn disabled_access_refuses_without_effects() {
    let fx = fixture("disabled");
    let view = fx
        .access
        .create_client("Hermes test", &[Scope::Read], &["/p".to_string()], false)
        .unwrap();
    let (client, token) = credential(&fx.access, &view);
    fx.access.set_frontend_ready(true);
    let response = fx
        .access
        .handle_line(&line(&client, &token, "list_projects", json!({})))
        .await;
    assert_eq!(error_code(&response), "studio_unavailable");
    assert!(fx.events.lock().is_empty());
}

#[tokio::test]
async fn missing_unknown_and_revoked_credentials_are_unauthenticated() {
    let fx = fixture("auth");
    let (client, token) = enabled_client(&fx, &[Scope::Read], &["/p"]);
    fx.access.set_frontend_ready(true);

    let missing = fx
        .access
        .handle_line(&line("", "", "status", json!({})))
        .await;
    assert_eq!(error_code(&missing), "unauthenticated");
    let wrong = fx
        .access
        .handle_line(&line(&client, "deadbeef", "status", json!({})))
        .await;
    assert_eq!(error_code(&wrong), "unauthenticated");
    let other_id = fx
        .access
        .handle_line(&line("c-other", &token, "status", json!({})))
        .await;
    assert_eq!(error_code(&other_id), "unauthenticated");

    let ok = fx
        .access
        .handle_line(&line(&client, &token, "status", json!({})))
        .await;
    assert_eq!(ok["ok"], json!(true));
    assert_eq!(ok["data"]["client"]["name"], json!("Hermes test"));

    fx.access.revoke_client(&client).unwrap();
    let revoked = fx
        .access
        .handle_line(&line(&client, &token, "status", json!({})))
        .await;
    assert_eq!(error_code(&revoked), "unauthenticated");
    assert!(fx.events.lock().is_empty());
}

#[tokio::test]
async fn scopes_projects_and_host_are_checked_before_the_window() {
    let fx = fixture("authz");
    let (client, token) = enabled_client(&fx, &[Scope::Read, Scope::Queue], &["/demo"]);
    fx.access.set_frontend_ready(true);

    let forbidden = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "start",
            json!({ "projectId": "/demo", "jobId": "j" }),
        ))
        .await;
    assert_eq!(error_code(&forbidden), "forbidden");
    let present = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "present_preview",
            json!({ "projectId": "/demo" }),
        ))
        .await;
    assert_eq!(error_code(&present), "forbidden");

    let other_project = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "enqueue",
            json!({ "projectId": "/private", "prompt": "x" }),
        ))
        .await;
    assert_eq!(error_code(&other_project), "project_not_allowed");
    assert_eq!(other_project["error"]["outcome"], json!("none"));

    let no_project = fx
        .access
        .handle_line(&line(&client, &token, "enqueue", json!({ "prompt": "x" })))
        .await;
    assert_eq!(error_code(&no_project), "invalid_request");

    let wrong_host = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "list_projects",
            json!({ "hostId": "another-host" }),
        ))
        .await;
    assert_eq!(error_code(&wrong_host), "wrong_host");

    let unknown = fx
        .access
        .handle_line(&line(&client, &token, "shell", json!({})))
        .await;
    assert_eq!(error_code(&unknown), "unsupported");

    assert!(
        fx.events.lock().is_empty(),
        "nessun rifiuto deve arrivare alla finestra"
    );
}

#[tokio::test]
async fn window_not_ready_answers_not_ready_without_effects() {
    let fx = fixture("notready");
    let (client, token) = enabled_client(&fx, &[Scope::Read, Scope::Queue], &["/demo"]);
    let status = fx
        .access
        .handle_line(&line(&client, &token, "status", json!({})))
        .await;
    assert_eq!(status["data"]["frontendReady"], json!(false));
    let response = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "enqueue",
            json!({ "projectId": "/demo", "prompt": "x", "idempotencyKey": "k" }),
        ))
        .await;
    assert_eq!(error_code(&response), "not_ready");
    assert_eq!(response["error"]["outcome"], json!("none"));
    assert!(fx.events.lock().is_empty());
}

#[tokio::test]
async fn commands_round_trip_through_the_window_with_the_principal() {
    let fx = fixture("roundtrip");
    let (client, token) = enabled_client(&fx, &[Scope::Read, Scope::Queue], &["/demo"]);
    fx.access.set_frontend_ready(true);
    let access = fx.access.clone();
    let request = line(
        &client,
        &token,
        "enqueue",
        json!({ "projectId": "/demo", "prompt": "x", "idempotencyKey": "k" }),
    );
    let pending = tokio::spawn(async move { access.handle_line(&request).await });
    let event = loop {
        if let Some(event) = fx.events.lock().first().cloned() {
            break event;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    };
    assert_eq!(event.op, "enqueue");
    assert_eq!(event.client.id, client);
    assert_eq!(event.client.projects, vec!["/demo".to_string()]);
    assert!(
        !serde_json::to_string(&event).unwrap().contains(&token),
        "il token non arriva alla finestra"
    );
    fx.access
        .complete(
            &event.command_id,
            true,
            None,
            Some(json!({ "jobId": "j1" })),
        )
        .unwrap();
    let response = pending.await.unwrap();
    assert_eq!(response["ok"], json!(true));
    assert_eq!(response["data"]["jobId"], json!("j1"));
    assert!(
        fx.access
            .complete(&event.command_id, true, None, None)
            .is_err(),
        "una risposta sola"
    );
}

#[tokio::test(start_paused = true)]
async fn unanswered_commands_time_out_with_unknown_outcome() {
    let fx = fixture("timeout");
    let (client, token) = enabled_client(&fx, &[Scope::Start], &["/demo"]);
    fx.access.set_frontend_ready(true);
    let response = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "start",
            json!({ "projectId": "/demo", "jobId": "j1" }),
        ))
        .await;
    assert_eq!(error_code(&response), "timeout");
    assert_eq!(response["error"]["outcome"], json!("unknown"));
}

/// RV11-25: una lettura scaduta non ha effetti, l'esito e' «nessuno».
#[tokio::test(start_paused = true)]
async fn unanswered_reads_time_out_with_no_outcome() {
    let fx = fixture("timeout-read");
    let (client, token) = enabled_client(&fx, &[Scope::Read], &["/demo"]);
    fx.access.set_frontend_ready(true);
    let response = fx
        .access
        .handle_line(&line(&client, &token, "get_job", json!({ "projectId": "/demo", "jobId": "j1" })))
        .await;
    assert_eq!(error_code(&response), "timeout");
    assert_eq!(response["error"]["outcome"], json!("none"));
}

/// RV11-19: revocare il client o spegnere l'accesso chiude il comando gia'
/// consegnato alla finestra; la WebView, che lo chiede prima del passo
/// irreversibile, non lo esegue. Un altro client non viene toccato.
#[tokio::test]
async fn revoking_or_disabling_cancels_commands_in_flight() {
    let fx = fixture("in-flight");
    let (client, token) = enabled_client(&fx, &[Scope::Start], &["/demo"]);
    let other = fx.access.create_client("Altro", &[Scope::Start], &["/demo".to_string()], false).unwrap();
    let (other_client, other_token) = credential(&fx.access, &other);
    fx.access.set_frontend_ready(true);
    let send = |client: &str, token: &str| {
        let access = fx.access.clone();
        let request = line(client, token, "start", json!({ "projectId": "/demo", "jobId": "j1" }));
        tokio::spawn(async move { access.handle_line(&request).await })
    };
    let first = send(&client, &token);
    let second = send(&other_client, &other_token);
    while fx.events.lock().len() < 2 {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let command = |owner: &str| {
        fx.events.lock().iter().find(|event| event.client.id == owner).unwrap().command_id.clone()
    };
    let (first_id, second_id) = (command(&client), command(&other_client));
    assert!(fx.access.command_alive(&first_id));

    fx.access.revoke_client(&client).unwrap();
    assert!(!fx.access.command_alive(&first_id), "revocato: la finestra non deve avviare");
    assert!(fx.access.command_alive(&second_id), "l'altro client resta");
    let response = first.await.unwrap();
    assert_eq!(error_code(&response), "studio_unavailable");
    assert_eq!(response["error"]["outcome"], json!("unknown"));

    fx.access.set_enabled_flag(false).unwrap();
    assert!(!fx.access.command_alive(&second_id), "accesso spento");
    assert_eq!(error_code(&second.await.unwrap()), "studio_unavailable");
}

#[tokio::test]
async fn narrowing_client_access_stops_pending_and_pre_dispatch_requests() {
    for remove_scope in [true, false] {
        let fx = fixture("restrict-client");
        let (id, token) = enabled_client(&fx, &[Scope::Start], &["/demo"]);
        fx.access.set_frontend_ready(true);
        let principal = fx.access.authenticate(&id, &token).unwrap();
        let access = fx.access.clone();
        let args = json!({ "projectId": "/demo", "jobId": "j1" });
        let request = line(&id, &token, "start", args.clone());
        let reply = tokio::spawn(async move { access.handle_line(&request).await });
        tokio::time::timeout(Duration::from_secs(2), async {
            while fx.events.lock().is_empty() {
                tokio::task::yield_now().await;
            }
        }).await.unwrap();
        let command = fx.events.lock()[0].command_id.clone();
        fx.access.update_client(&id, &[Scope::Start, Scope::Read], &[], true).unwrap();
        assert!(fx.access.command_alive(&command));
        let scopes = if remove_scope { vec![Scope::Read] } else { vec![Scope::Start, Scope::Read] };
        fx.access.update_client(&id, &scopes, &["/other".into()], remove_scope).unwrap();
        assert!(!fx.access.command_alive(&command));
        assert_eq!(error_code(&reply.await.unwrap()), "studio_unavailable");
        let stale = fx.access.dispatch(Op::Start, args, &principal, fx.access.host_id()).await;
        assert_eq!(stale.unwrap_err().code, "studio_unavailable");
        assert_eq!(fx.events.lock().len(), 1);
    }
}

/// RV11-24: un projectId con caratteri di controllo o troppo lungo si
/// rifiuta prima di qualsiasi effetto e non finisce nel log.
#[tokio::test]
async fn project_ids_with_control_characters_are_rejected() {
    let fx = fixture("project-id");
    let (client, token) = enabled_client(&fx, &[Scope::Read], &[]);
    fx.access.set_frontend_ready(true);
    for project in ["/demo\nesito=ok", "/demo\u{1b}[31m", &"p".repeat(300)] {
        let response = fx
            .access
            .handle_line(&line(&client, &token, "list_lanes", json!({ "projectId": project })))
            .await;
        assert_eq!(error_code(&response), "invalid_request", "{project:?}");
        assert_eq!(response["error"]["outcome"], json!("none"));
    }
    assert!(fx.events.lock().is_empty(), "nessun comando consegnato alla finestra");
}

/// RV11-26: il token nuovo ha 256 bit (64 caratteri esadecimali) e due token
/// non coincidono.
#[test]
fn new_tokens_are_256_bit() {
    let first = generate_token();
    assert_eq!(first.len(), 64);
    assert!(first.chars().all(|c| c.is_ascii_hexdigit()));
    assert_ne!(first, generate_token());
}

#[tokio::test]
async fn window_reload_releases_pending_commands() {
    let fx = fixture("reload");
    let (client, token) = enabled_client(&fx, &[Scope::Read], &["/demo"]);
    fx.access.set_frontend_ready(true);
    let access = fx.access.clone();
    let request = line(
        &client,
        &token,
        "get_job",
        json!({ "projectId": "/demo", "jobId": "j1" }),
    );
    let pending = tokio::spawn(async move { access.handle_line(&request).await });
    while fx.events.lock().is_empty() {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    fx.access.set_frontend_ready(false);
    let response = pending.await.unwrap();
    assert_eq!(error_code(&response), "not_ready");
    assert_eq!(response["error"]["outcome"], json!("unknown"));
}

#[tokio::test]
async fn frontend_errors_keep_known_codes_only() {
    let fx = fixture("errors");
    let (client, token) = enabled_client(&fx, &[Scope::Read], &["/demo"]);
    fx.access.set_frontend_ready(true);
    let access = fx.access.clone();
    let request = line(
        &client,
        &token,
        "get_job",
        json!({ "projectId": "/demo", "jobId": "j1" }),
    );
    let pending = tokio::spawn(async move { access.handle_line(&request).await });
    let event = loop {
        if let Some(event) = fx.events.lock().first().cloned() {
            break event;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    };
    fx.access
        .complete(
            &event.command_id,
            false,
            Some(json!({ "code": "not_found", "message": "Job not found" })),
            None,
        )
        .unwrap();
    let response = pending.await.unwrap();
    assert_eq!(error_code(&response), "not_found");
    assert_eq!(
        frontend_error(json!({ "code": "rm -rf", "message": "x" })).code,
        "failed"
    );
}

#[test]
fn frontend_error_keeps_contract_details_but_not_overrides() {
    let error = frontend_error(json!({
        "code": "render_failed",
        "message": "The preview renders with errors",
        "outcome": "none",
        "render": "render_errors",
        "errors": ["Script error."]
    }));
    let body = error.to_json();
    assert_eq!(body["code"], "render_failed");
    assert_eq!(body["render"], "render_errors");
    assert_eq!(body["errors"][0], "Script error.");
    // Un campo in piu' non riscrive codice o esito.
    let forged =
        frontend_error(json!({ "code": "rm -rf", "outcome": "maybe", "jobId": "t-1" })).to_json();
    assert_eq!(forged["code"], "failed");
    assert_eq!(forged["outcome"], "none");
    assert_eq!(forged["jobId"], "t-1");
}

#[test]
fn invalid_client_input_is_rejected() {
    let fx = fixture("input");
    assert!(fx
        .access
        .create_client("  ", &[Scope::Read], &[], false)
        .is_err());
    assert!(fx
        .access
        .create_client("bad\nname", &[Scope::Read], &[], false)
        .is_err());
    let view = fx
        .access
        .create_client(
            "Hermes",
            &[Scope::Read, Scope::Read],
            &["/a".into(), "/a".into()],
            false,
        )
        .unwrap();
    assert_eq!(view.scopes, vec![Scope::Read]);
    assert_eq!(view.projects, vec!["/a".to_string()]);
}

#[test]
fn broken_config_starts_disabled() {
    let dir = tempdir::TempDir::new("broken");
    let access_dir = dir.0.join("agent-access");
    std::fs::create_dir_all(&access_dir).unwrap();
    std::fs::write(access_dir.join(CONFIG_FILE), b"{ not json").unwrap();
    let access = AgentAccess::new(access_dir.clone(), Box::new(FakeFrontend::default()));
    assert!(!access.status().enabled);
    assert!(access_dir.join(format!("{CONFIG_FILE}.invalid")).exists());
}

#[cfg(unix)]
#[test]
fn socket_serves_one_line_per_connection_and_is_private() {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::fs::PermissionsExt;

    // Percorso corto: il socket deve stare sotto i 104 byte di macOS.
    let short = std::path::PathBuf::from(format!(
        "/tmp/aga-{}",
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    ));
    std::fs::create_dir_all(&short).unwrap();
    let access = Arc::new(AgentAccess::new(
        short.join("a"),
        Box::new(FakeFrontend::default()),
    ));
    access.set_enabled_flag(true).unwrap();
    let view = access
        .create_client("Hermes test", &[Scope::Read], &[], false)
        .unwrap();
    let (client, token) = credential(&access, &view);
    start_server(&access).unwrap();
    let socket = access.socket_path();
    let mode = std::fs::metadata(&socket).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);

    let mut stream = std::os::unix::net::UnixStream::connect(&socket).unwrap();
    stream
        .write_all(&line(&client, &token, "status", json!({})))
        .unwrap();
    stream.write_all(b"\n").unwrap();
    let mut reader = BufReader::new(stream);
    let mut answer = String::new();
    reader.read_line(&mut answer).unwrap();
    let parsed: Value = serde_json::from_str(&answer).unwrap();
    assert_eq!(parsed["ok"], json!(true), "{answer}");
    assert_eq!(parsed["hostId"], json!(access.host_id()));

    stop_server(&access);
    assert!(!socket.exists(), "spento, il socket sparisce");
    assert!(std::os::unix::net::UnixStream::connect(&socket).is_err());
    let _ = std::fs::remove_dir_all(&short);
}

#[cfg(unix)]
fn short_dir() -> std::path::PathBuf {
    // Percorso corto: il socket deve stare sotto i 104 byte di macOS.
    let dir = std::path::PathBuf::from(format!(
        "/tmp/aga-{}",
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(unix)]
#[test]
fn stale_socket_is_removed_only_when_the_connection_is_refused() {
    use std::os::unix::fs::PermissionsExt;

    let dir = short_dir();
    let path = dir.join("s.sock");

    // Nessuno ascolta: ECONNREFUSED, il file si toglie.
    drop(std::os::unix::net::UnixListener::bind(&path).unwrap());
    // Un processo avviato da un altro test puo' ereditare il socket per
    // l'istante fra fork ed exec: si aspetta che nessuno lo tenga piu'.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while std::os::unix::net::UnixStream::connect(&path).is_ok() {
        assert!(std::time::Instant::now() < deadline, "il socket resta in ascolto");
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    super::server::clear_stale_socket(&path).unwrap();
    assert!(!path.exists());

    // Qualcuno risponde: il file resta.
    let live = std::os::unix::net::UnixListener::bind(&path).unwrap();
    assert!(super::server::clear_stale_socket(&path).is_err());
    assert!(path.exists());
    drop(live);

    // Non si puo' sapere (permesso negato): il file resta e l'errore dice perche'.
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
    let error = super::server::clear_stale_socket(&path).unwrap_err();
    assert!(error.contains("cannot tell"), "{error}");
    assert!(path.exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn connections_beyond_the_cap_are_answered_not_ready_at_once() {
    use std::io::{BufRead, BufReader};

    let dir = short_dir();
    let access = Arc::new(AgentAccess::new(
        dir.join("a"),
        Box::new(FakeFrontend::default()),
    ));
    access.set_enabled_flag(true).unwrap();
    start_server(&access).unwrap();
    let socket = access.socket_path();
    // Connessioni mute: tengono il posto fino al timeout di lettura.
    let held: Vec<_> = (0..super::server::MAX_CONNECTIONS)
        .map(|_| std::os::unix::net::UnixStream::connect(&socket).unwrap())
        .collect();
    std::thread::sleep(Duration::from_millis(200));
    let extra = std::os::unix::net::UnixStream::connect(&socket).unwrap();
    extra
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    let mut answer = String::new();
    BufReader::new(extra).read_line(&mut answer).unwrap();
    let parsed: Value = serde_json::from_str(&answer).unwrap();
    assert_eq!(error_code(&parsed), "not_ready", "{answer}");
    assert_eq!(parsed["error"]["outcome"], json!("none"));
    assert_eq!(parsed["hostId"], json!(access.host_id()));
    drop(held);
    stop_server(&access);
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[tokio::test]
async fn response_write_gives_up_when_the_client_does_not_read() {
    // Il lato di lettura resta vivo ma nessuno legge: il buffer si riempie.
    let (mut writer, _reader) = tokio::io::duplex(64);
    let started = std::time::Instant::now();
    let error = super::server::write_response(
        &mut writer,
        vec![b'x'; 1024 * 1024],
        Duration::from_millis(100),
    )
    .await
    .unwrap_err();
    assert!(error.contains("timeout"), "{error}");
    assert!(started.elapsed() < Duration::from_secs(5));
}

/// Frontend finto che risponde da solo: serve a provare il contratto fra il
/// socket vero e l'adapter Node vero, senza WebView.
#[cfg(unix)]
struct ChannelFrontend(std::sync::mpsc::Sender<CommandEvent>);

#[cfg(unix)]
impl Frontend for ChannelFrontend {
    fn emit_command(&self, event: &CommandEvent) -> Result<(), String> {
        self.0
            .send(event.clone())
            .map_err(|error| error.to_string())
    }
}

#[cfg(unix)]
fn run_adapter(credential: &std::path::Path, tool: &str, args: Value) -> Value {
    let adapter =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../agent-mcp/studio-mcp.mjs");
    let script = format!(
        "import {{ callTool }} from {adapter:?}; const r = await callTool({tool:?}, {args}, {{ OMP_STUDIO_MCP_CREDENTIAL: {cred:?} }}, ['node', 'x']); console.log(JSON.stringify(r));",
        adapter = adapter.display().to_string(),
        tool = tool,
        args = args,
        cred = credential.display().to_string()
    );
    let output = std::process::Command::new("node")
        .args(["--input-type=module", "-e", &script])
        .output()
        .expect("node");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

#[cfg(unix)]
#[test]
fn node_adapter_speaks_the_socket_protocol() {
    if std::process::Command::new("node")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("node non disponibile: test saltato");
        return;
    }
    let short = std::path::PathBuf::from(format!(
        "/tmp/aga-{}",
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    ));
    std::fs::create_dir_all(&short).unwrap();
    let (sender, receiver) = std::sync::mpsc::channel::<CommandEvent>();
    let access = Arc::new(AgentAccess::new(
        short.join("a"),
        Box::new(ChannelFrontend(sender)),
    ));
    access.set_enabled_flag(true).unwrap();
    let view = access
        .create_client(
            "Hermes test",
            &[Scope::Read, Scope::Queue],
            &["proj-1".to_string()],
            false,
        )
        .unwrap();
    let credential = std::path::PathBuf::from(&view.credential_path);
    start_server(&access).unwrap();

    // Finestra non pronta: errore strutturato, nessun comando alla finestra.
    let not_ready = run_adapter(
        &credential,
        "studio_enqueue_job",
        json!({ "projectId": "proj-1", "prompt": "x", "idempotencyKey": "k1" }),
    );
    assert_eq!(not_ready["isError"], json!(true));
    assert_eq!(
        not_ready["structuredContent"]["error"]["code"],
        json!("not_ready")
    );

    // Finestra pronta: il comando arriva con il client autenticato e torna.
    access.set_frontend_ready(true);
    let responder = access.clone();
    let answering = std::thread::spawn(move || {
        let event = receiver
            .recv_timeout(Duration::from_secs(10))
            .expect("comando");
        assert_eq!(event.op, "enqueue");
        assert_eq!(event.client.name, "Hermes test");
        responder
            .complete(&event.command_id, true, None, Some(json!({ "stage": "persisted", "created": true, "job": { "ref": { "jobId": "task-1" } } })))
            .unwrap();
    });
    let queued = run_adapter(
        &credential,
        "studio_enqueue_job",
        json!({ "projectId": "proj-1", "prompt": "x", "idempotencyKey": "k1" }),
    );
    answering.join().unwrap();
    assert_eq!(
        queued["structuredContent"]["job"]["ref"]["jobId"],
        json!("task-1"),
        "{queued}"
    );
    assert_eq!(
        queued["structuredContent"]["hostId"],
        json!(access.host_id())
    );

    // Permesso e progetto controllati dal socket.
    let forbidden = run_adapter(
        &credential,
        "studio_start_job",
        json!({ "projectId": "proj-1", "jobId": "task-1" }),
    );
    assert_eq!(
        forbidden["structuredContent"]["error"]["code"],
        json!("forbidden")
    );
    let other = run_adapter(
        &credential,
        "studio_list_lanes",
        json!({ "projectId": "proj-2" }),
    );
    assert_eq!(
        other["structuredContent"]["error"]["code"],
        json!("project_not_allowed")
    );

    // Revoca: il file credenziale sparisce e l'adapter non arriva piu' a Studio.
    let token = std::fs::read_to_string(&credential).unwrap();
    access.revoke_client(&view.id).unwrap();
    let revoked = run_adapter(&credential, "studio_status", json!({}));
    assert_eq!(
        revoked["structuredContent"]["error"]["code"],
        json!("unauthenticated")
    );
    // Anche chi avesse conservato una copia del file viene rifiutato dal socket.
    let copy = short.join("copy.json");
    std::fs::write(&copy, token).unwrap();
    let stale = run_adapter(&copy, "studio_status", json!({}));
    assert_eq!(
        stale["structuredContent"]["error"]["code"],
        json!("unauthenticated")
    );

    // Accesso spento: socket via, Studio «non disponibile» senza effetti.
    access.set_enabled_flag(false).unwrap();
    stop_server(&access);
    let off = run_adapter(&copy, "studio_status", json!({}));
    assert_eq!(
        off["structuredContent"]["error"]["code"],
        json!("studio_unavailable")
    );
    assert_eq!(off["structuredContent"]["error"]["outcome"], json!("none"));
    let _ = std::fs::remove_dir_all(&short);
}

/// Comando inoltrato alla finestra: risponde subito e restituisce l'evento.
async fn forwarded(
    fx: &Fixture,
    client: &str,
    token: &str,
    op: &str,
    args: Value,
) -> (CommandEvent, Value) {
    let access = fx.access.clone();
    let before = fx.events.lock().len();
    let request = line(client, token, op, args);
    let pending = tokio::spawn(async move { access.handle_line(&request).await });
    let event = loop {
        if let Some(event) = fx.events.lock().get(before).cloned() {
            break event;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    };
    fx.access
        .complete(&event.command_id, true, None, Some(json!({ "ok": true })))
        .unwrap();
    (event, pending.await.unwrap())
}

#[test]
fn clients_saved_before_the_all_projects_scope_stay_restricted() {
    let dir = tempdir::TempDir::new("legacy");
    let access_dir = dir.0.join("agent-access");
    std::fs::create_dir_all(&access_dir).unwrap();
    let legacy = json!({
        "enabled": true,
        "hostId": "h-1",
        "clients": [{
            "id": "c-legacy", "name": "Hermes", "tokenHash": token_hash("t"),
            "scopes": ["read"], "projects": ["p-1"], "createdAt": 1
        }]
    });
    std::fs::write(
        access_dir.join(CONFIG_FILE),
        serde_json::to_vec(&legacy).unwrap(),
    )
    .unwrap();
    let access = AgentAccess::new(access_dir, Box::new(FakeFrontend::default()));
    let status = access.status();
    assert!(status.enabled);
    assert!(
        !status.clients[0].all_projects,
        "nessun client esistente si allarga da solo"
    );
    assert_eq!(status.clients[0].projects, vec!["p-1".to_string()]);
}

#[tokio::test]
async fn restricted_list_and_all_projects_scope_with_future_project() {
    let fx = fixture("allprojects");
    let (client, token) = enabled_client(&fx, &[Scope::Read, Scope::Queue], &["p-listed"]);
    fx.access.set_frontend_ready(true);

    // Elenco ristretto: un progetto fuori elenco (anche nato dopo) e' rifiutato.
    let refused = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "list_lanes",
            json!({ "projectId": "p-future" }),
        ))
        .await;
    assert_eq!(error_code(&refused), "project_not_allowed");
    assert!(fx.events.lock().is_empty());

    // Stesso client, stessa credenziale: modifica una tantum a «tutti i progetti».
    fx.access
        .update_client(
            &client,
            &[Scope::Read, Scope::Queue],
            &["p-listed".to_string()],
            true,
        )
        .unwrap();
    let status = fx.access.status();
    assert_eq!(status.clients.len(), 1);
    assert_eq!(status.clients[0].id, client);
    assert!(status.clients[0].all_projects);

    // Un progetto mai elencato passa senza una nuova spunta.
    let (event, response) = forwarded(
        &fx,
        &client,
        &token,
        "list_lanes",
        json!({ "projectId": "p-future" }),
    )
    .await;
    assert_eq!(response["ok"], json!(true), "{response}");
    assert!(event.client.all_projects);

    // Ambito non vuol dire gestione: aprire, creare e chiudere chiedono `manage`.
    for (op, args) in [
        ("open_project", json!({ "projectId": "p-future" })),
        ("create_project", json!({ "name": "nuovo" })),
        ("close_project", json!({ "projectId": "p-future" })),
    ] {
        let denied = fx
            .access
            .handle_line(&line(&client, &token, op, args))
            .await;
        assert_eq!(error_code(&denied), "forbidden", "{op}");
    }

    // Revoca: la credenziale non apre piu' nulla.
    let seen = fx.events.lock().len();
    fx.access.revoke_client(&client).unwrap();
    let revoked = fx
        .access
        .handle_line(&line(&client, &token, "search_projects", json!({})))
        .await;
    assert_eq!(error_code(&revoked), "unauthenticated");
    assert_eq!(fx.events.lock().len(), seen);
}

#[tokio::test]
async fn managing_projects_needs_manage_and_creating_needs_all_projects() {
    let fx = fixture("manage");
    let (client, token) = enabled_client(&fx, &[Scope::Read, Scope::Manage], &["p-listed"]);
    fx.access.set_frontend_ready(true);

    let create = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "create_project",
            json!({ "name": "nuovo" }),
        ))
        .await;
    assert_eq!(error_code(&create), "project_not_allowed");
    let open_other = fx
        .access
        .handle_line(&line(
            &client,
            &token,
            "open_project",
            json!({ "projectId": "p-other" }),
        ))
        .await;
    assert_eq!(error_code(&open_other), "project_not_allowed");
    assert!(fx.events.lock().is_empty());

    let (event, _) = forwarded(
        &fx,
        &client,
        &token,
        "close_project",
        json!({ "projectId": "p-listed" }),
    )
    .await;
    assert_eq!(event.op, "close_project");
    let (event, _) = forwarded(
        &fx,
        &client,
        &token,
        "search_projects",
        json!({ "query": "x" }),
    )
    .await;
    assert_eq!(event.op, "search_projects");

    fx.access
        .update_client(&client, &[Scope::Read, Scope::Manage], &[], true)
        .unwrap();
    let (event, response) = forwarded(
        &fx,
        &client,
        &token,
        "create_project",
        json!({ "name": "nuovo" }),
    )
    .await;
    assert_eq!(event.op, "create_project");
    assert_eq!(response["ok"], json!(true));
}

#[tokio::test]
async fn leading_a_conversation_needs_its_own_permission() {
    let fx = fixture("answer");
    let (client, token) = enabled_client(&fx, &[Scope::Read, Scope::Queue, Scope::Start], &["/demo"]);
    for op in ["answer_question", "send_message", "take_control", "release_control"] {
        let response = fx
            .access
            .handle_line(&line(&client, &token, op, json!({ "projectId": "/demo" })))
            .await;
        assert_eq!(error_code(&response), "forbidden", "{op}");
    }
    let outside = fx
        .access
        .handle_line(&line(&client, &token, "get_conversation", json!({ "projectId": "/other" })))
        .await;
    assert_eq!(error_code(&outside), "project_not_allowed");
    assert!(fx.events.lock().is_empty());
}

#[tokio::test]
async fn last_use_survives_a_restart_and_the_adapter_is_installed() {
    let fx = fixture("restart");
    let (client, token) = enabled_client(&fx, &[Scope::Read], &[]);
    fx.access.handle_line(&line(&client, &token, "status", json!({}))).await;
    let reopened = AgentAccess::new(fx.access.dir.clone(), Box::new(FakeFrontend::default()));
    let status = reopened.status();
    assert!(status.clients[0].last_used_at.is_some());
    assert_eq!(std::fs::read_to_string(&status.adapter_path).unwrap(), ADAPTER_SOURCE);
}
