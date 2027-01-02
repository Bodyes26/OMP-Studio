//! PERF-031..034. Il posto appartiene alla connessione della shell, non alla
//! risposta del tool (omp puo' metterlo in background prima della fine).
use crate::pace_memory::{limit, sample};
use serde::{Deserialize, Serialize};
use std::{
    io::{self, BufRead, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    sync::{LazyLock, Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    owner_kind: String,
    owner_id: u64,
    project_id: String,
    lane_id: String,
    cwd: String,
    tool_call_id: String,
    command: String,
    wait_seconds: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Job {
    #[serde(flatten)]
    request: Request,
    id: String,
    queued_at: u64,
    started_at: Option<u64>,
    ended_at: Option<u64>,
    reason: &'static str,
    #[serde(skip)]
    decision: Option<tokio::sync::oneshot::Sender<&'static str>>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Queue {
    revision: u64,
    jobs: Vec<Job>,
    history: Vec<Job>,
    mode: String,
    limit: usize,
    total_bytes: u64,
    available_bytes: u64,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

impl Queue {
    fn enqueue(
        &mut self,
        request: Request,
        at: u64,
    ) -> (String, tokio::sync::oneshot::Receiver<&'static str>) {
        let id = Uuid::new_v4().to_string();
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.jobs.push(Job {
            request,
            id: id.clone(),
            queued_at: at,
            started_at: None,
            ended_at: None,
            reason: "normal",
            decision: Some(tx),
        });
        (id, rx)
    }

    fn finish(&mut self, id: &str, at: u64) {
        if let Some(i) = self.jobs.iter().position(|j| j.id == id) {
            let mut job = self.jobs.remove(i);
            if let Some(tx) = job.decision.take() {
                job.reason = "cancelled";
                let _ = tx.send("cancelled");
            }
            job.ended_at = Some(at);
            // Solo i tempi servono dopo la fine, mai tenere righe di shell nello storico.
            job.request.command = String::new();
            self.history.insert(0, job);
            self.history.truncate(128);
        }
    }

    fn action(&mut self, id: &str, action: &str, at: u64) -> Result<(), String> {
        if !self
            .jobs
            .iter()
            .any(|j| j.id == id && j.started_at.is_none())
        {
            return Err("not_waiting".into());
        }
        match action {
            "cancel" => self.finish(id, at),
            "force" => {
                self.schedule(at, Some(id));
            }
            _ => return Err("invalid_action".into()),
        }
        Ok(())
    }

    fn schedule(&mut self, at: u64, force: Option<&str>) -> bool {
        let mut running = self.jobs.iter().filter(|j| j.started_at.is_some()).count();
        let mut changed = false;
        for job in &mut self.jobs {
            if job.started_at.is_some() {
                continue;
            }
            let reason = if force == Some(job.id.as_str()) {
                "forced"
            } else if self.limit == 0 || running < self.limit {
                "normal"
            } else if at.saturating_sub(job.queued_at) >= job.request.wait_seconds * 1000 {
                "timeout"
            } else {
                continue;
            };
            if let Some(tx) = job.decision.take() {
                if tx.send(reason).is_ok() {
                    job.started_at = Some(at);
                    job.reason = reason;
                    running += 1;
                    changed = true;
                }
            }
        }
        changed
    }

    fn update(&mut self, notify: impl FnOnce(&Self), changed: bool) {
        let previous = self.limit;
        (self.total_bytes, self.available_bytes) = sample();
        self.limit = limit(&self.mode, self.total_bytes, self.available_bytes);
        if self.schedule(now(), None) || changed || previous != self.limit {
            self.revision += 1;
            notify(self);
        }
    }
}

static QUEUE: LazyLock<Mutex<Queue>> = LazyLock::new(|| {
    Mutex::new(Queue {
        mode: crate::pty::heavy_command_mode(),
        ..Queue::default()
    })
});
static ENDPOINT: OnceLock<(u16, String)> = OnceLock::new();
fn queue() -> std::sync::MutexGuard<'static, Queue> {
    QUEUE.lock().unwrap_or_else(|e| e.into_inner())
}

fn publish(app: &AppHandle) -> impl Fn(&Queue) + '_ {
    move |q| {
        let _ = app.emit("pace:changed", q);
    }
}

#[tauri::command]
pub(crate) fn pace_snapshot(app: AppHandle) -> serde_json::Value {
    let mut q = queue();
    let mode = crate::pty::heavy_command_mode();
    let changed = q.mode != mode;
    q.mode = mode;
    q.update(publish(&app), changed);
    serde_json::to_value(&*q).expect("serializable pace queue")
}

#[tauri::command]
pub(crate) fn pace_action(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let mut q = queue();
    q.action(&id, &action, now())?;
    q.update(publish(&app), true);
    Ok(())
}

pub(crate) fn environment(kind: &str, owner: u64, project: Option<&str>) -> [(String, String); 3] {
    let endpoint = ENDPOINT
        .get()
        .map(|(port, token)| format!("{port}:{token}"))
        .unwrap_or_default();
    let helper = std::env::current_exe()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    [
        ("OMP_STUDIO_PACE".into(), helper),
        ("OMP_STUDIO_PACE_ENDPOINT".into(), endpoint),
        (
            "OMP_STUDIO_PACE_OWNER".into(),
            format!("{kind}:{owner}:{}", project.unwrap_or_default()),
        ),
    ]
}

pub(crate) fn start(app: AppHandle) {
    let Ok(listener) = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)) else {
        return;
    };
    let Ok(addr) = listener.local_addr() else {
        return;
    };
    if listener.set_nonblocking(true).is_err() {
        return;
    }
    let token = Uuid::new_v4().to_string();
    let _ = ENDPOINT.set((addr.port(), token.clone()));
    tauri::async_runtime::spawn(async move {
        let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
            return;
        };
        while let Ok((socket, _)) = listener.accept().await {
            let app = app.clone();
            let token = token.clone();
            tokio::spawn(async move {
                let _ = serve(&QUEUE, publish(&app), socket, &token).await;
            });
        }
    });
}

async fn serve(
    state: &Mutex<Queue>,
    notify: impl Fn(&Queue),
    mut socket: tokio::net::TcpStream,
    token: &str,
) -> io::Result<()> {
    let queue = || state.lock().unwrap_or_else(|e| e.into_inner());
    let mut line = String::new();
    let mut reader = tokio::io::BufReader::new((&mut socket).take(16384));
    tokio::time::timeout(Duration::from_secs(3), reader.read_line(&mut line)).await??;
    let Some(json) = line.strip_prefix(token).and_then(|s| s.strip_prefix(' ')) else {
        return Ok(());
    };
    let request: Request = serde_json::from_str(json)?;
    if !matches!(request.wait_seconds, 90 | 600) {
        return Ok(());
    }
    let (id, mut rx) = {
        let mut q = queue();
        let pair = q.enqueue(request, now());
        q.update(&notify, true);
        pair
    };
    let mut byte = [0];
    let mut waiting = true;
    loop {
        tokio::select! {
            _ = socket.read(&mut byte) => break,
            result = &mut rx, if waiting => {
                let Ok(reason) = result else { break };
                if socket.write_all(format!("{reason}\n").as_bytes()).await.is_err() || reason == "cancelled" { break; }
                waiting = false;
            },
            _ = tokio::time::sleep(Duration::from_secs(1)), if waiting => {
                queue().update(&notify, false);
                if socket.write_all(b"wait\n").await.is_err() { break; }
            }
        }
    }
    let mut q = queue();
    q.finish(&id, now());
    q.update(&notify, true);
    Ok(())
}

// Modalita' senza WebView, prima di inizializzare Tauri. La shell conserva il
// lato lettura solo durante il comando: EPIPE libera anche dopo un SIGKILL.
fn pulse(text: &str) -> io::Result<()> {
    let mut out = io::stdout().lock();
    out.write_all(text.as_bytes())?;
    out.flush()
}

fn acquire(request: &Request) -> io::Result<()> {
    let endpoint = std::env::var("OMP_STUDIO_PACE_ENDPOINT").unwrap_or_default();
    let (port, token) = endpoint
        .split_once(':')
        .ok_or(io::ErrorKind::NotConnected)?;
    let addr = SocketAddr::from((
        Ipv4Addr::LOCALHOST,
        port.parse::<u16>()
            .map_err(|_| io::ErrorKind::InvalidInput)?,
    ));
    let mut socket = TcpStream::connect_timeout(&addr, Duration::from_secs(1))?;
    socket.set_read_timeout(Some(Duration::from_secs(4)))?;
    writeln!(socket, "{token} {}", serde_json::to_string(request)?)?;
    let mut reader = io::BufReader::new(socket);
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        match line.trim() {
            "wait" => pulse("\n")?,
            "cancelled" => return pulse("cancelled\n"),
            "normal" | "forced" | "timeout" => {
                pulse(&line)?;
                hold();
                return Ok(());
            }
            _ => return Err(io::ErrorKind::InvalidData.into()),
        }
    }
}

// Su macOS poll senza eventi non segnala la chiusura del lettore. Un byte
// non bloccante rileva EPIPE anche quando il buffer del tubo e' pieno.
#[cfg(unix)]
fn hold() {
    extern "C" {
        fn fcntl(fd: i32, cmd: i32, ...) -> i32;
        fn write(fd: i32, buf: *const std::ffi::c_void, count: usize) -> isize;
    }
    const F_GETFL: i32 = 3;
    const F_SETFL: i32 = 4;
    #[cfg(target_os = "macos")]
    const NONBLOCK: i32 = 4;
    #[cfg(not(target_os = "macos"))]
    const NONBLOCK: i32 = 0x800;
    // SAFETY: stdout privato del custode, gia' svuotato da pulse.
    let flags = unsafe { fcntl(1, F_GETFL) };
    if flags < 0 || unsafe { fcntl(1, F_SETFL, flags | NONBLOCK) } < 0 {
        return;
    }
    loop {
        // SAFETY: stringa statica di un byte; nessuna lettura oltre il buffer.
        if unsafe { write(1, b".".as_ptr().cast(), 1) } < 0
            && !matches!(
                io::Error::last_os_error().kind(),
                io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
            )
        {
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(windows)]
fn hold() {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    #[repr(C)]
    struct IoStatus {
        status: usize,
        information: usize,
    }
    #[repr(C)]
    #[derive(Default)]
    struct PipeInfo {
        kind: u32,
        configuration: u32,
        maximum: u32,
        instances: u32,
        inbound: u32,
        readable: u32,
        outbound: u32,
        writable: u32,
        state: u32,
        end: u32,
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn NtQueryInformationFile(
            handle: *mut c_void,
            status: *mut IoStatus,
            info: *mut PipeInfo,
            size: u32,
            class: u32,
        ) -> i32;
    }
    const FILE_PIPE_LOCAL_INFORMATION: u32 = 24;
    const FILE_PIPE_CONNECTED_STATE: u32 = 3;
    let stdout = io::stdout();
    let mut status = IoStatus {
        status: 0,
        information: 0,
    };
    let mut info = PipeInfo::default();
    loop {
        // SAFETY: handle sincrono di stdout, strutture del kernel di dimensione
        // esplicita. Non scrivere nel tubo: il lettore non lo svuota piu'.
        let result = unsafe {
            NtQueryInformationFile(
                stdout.as_raw_handle(),
                &mut status,
                &mut info,
                std::mem::size_of::<PipeInfo>() as u32,
                FILE_PIPE_LOCAL_INFORMATION,
            )
        };
        if result < 0 || info.state != FILE_PIPE_CONNECTED_STATE {
            return;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

fn local(wait: Duration) -> io::Result<()> {
    let dir = crate::pty::settings_app_data_dir()
        .ok_or(io::ErrorKind::NotFound)?
        .join("locks");
    std::fs::create_dir_all(&dir)?;
    let start = Instant::now();
    loop {
        let (total, available) = sample();
        let slots = limit(&crate::pty::heavy_command_mode(), total, available);
        if slots == 0 {
            return pulse("normal\n");
        }
        for n in 1..=slots {
            let file = std::fs::OpenOptions::new()
                .create(true)
                .truncate(false)
                .write(true)
                .open(dir.join(format!("heavy-{n}.lock")))?;
            match file.try_lock() {
                Ok(()) => {
                    pulse("normal\n")?;
                    hold();
                    return Ok(());
                }
                Err(std::fs::TryLockError::WouldBlock) => (),
                Err(std::fs::TryLockError::Error(e)) => return Err(e),
            }
        }
        if start.elapsed() >= wait {
            return pulse("timeout\n");
        }
        pulse("\n")?;
        std::thread::sleep(Duration::from_millis(250));
    }
}

pub(crate) fn helper() {
    use base64::Engine;
    let owner = std::env::var("OMP_STUDIO_PACE_OWNER").unwrap_or_default();
    let mut parts = owner.splitn(3, ':');
    let Some(encoded) = std::env::args().nth(2) else {
        return;
    };
    let Ok(bytes) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(encoded) else {
        return;
    };
    let Ok((tool_call_id, command, wait_seconds)) =
        serde_json::from_slice::<(String, String, u64)>(&bytes)
    else {
        return;
    };
    let request = Request {
        owner_kind: parts.next().unwrap_or_default().into(),
        owner_id: parts
            .next()
            .and_then(|s| s.parse().ok())
            .unwrap_or_default(),
        project_id: parts.next().unwrap_or_default().into(),
        lane_id: std::env::var("OMP_LANE_ID").unwrap_or_default(),
        cwd: std::env::current_dir()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
        tool_call_id,
        command,
        wait_seconds,
    };
    if !matches!(wait_seconds, 90 | 600) {
        return;
    }
    let start = Instant::now();
    match acquire(&request) {
        Ok(()) => (),
        Err(e) if e.kind() == io::ErrorKind::BrokenPipe => (),
        Err(_) => {
            let _ = local(Duration::from_secs(wait_seconds).saturating_sub(start.elapsed()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(seconds: u64) -> Request {
        Request {
            owner_kind: "agent".into(),
            owner_id: 1,
            project_id: "test".into(),
            lane_id: "main".into(),
            cwd: "/tmp".into(),
            tool_call_id: "call".into(),
            command: "npm test".into(),
            wait_seconds: seconds,
        }
    }

    #[tokio::test]
    async fn disconnect_releases_the_next_shell() {
        use tokio::net::{TcpListener, TcpStream};
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let state = std::sync::Arc::new(Mutex::new(Queue {
            mode: "one".into(),
            ..Queue::default()
        }));
        let (events, mut updates) = tokio::sync::mpsc::unbounded_channel();
        let server = state.clone();
        let task = tokio::spawn(async move {
            for _ in 0..2 {
                let (socket, _) = listener.accept().await.unwrap();
                let state = server.clone();
                let events = events.clone();
                tokio::spawn(async move {
                    serve(
                        &state,
                        |q| {
                            events
                                .send(
                                    q.jobs
                                        .iter()
                                        .map(|j| j.started_at.is_some())
                                        .collect::<Vec<_>>(),
                                )
                                .unwrap();
                        },
                        socket,
                        "local",
                    )
                    .await
                    .unwrap();
                });
            }
        });
        tokio::time::timeout(Duration::from_secs(3), async {
            let frame = format!("local {}\n", serde_json::to_string(&request(90)).unwrap());
            let mut first = TcpStream::connect(addr).await.unwrap();
            first.write_all(frame.as_bytes()).await.unwrap();
            assert_eq!(updates.recv().await.unwrap(), [true]);
            let mut second = TcpStream::connect(addr).await.unwrap();
            second.write_all(frame.as_bytes()).await.unwrap();
            assert_eq!(updates.recv().await.unwrap(), [true, false]);
            drop(first);
            assert_eq!(updates.recv().await.unwrap(), [true]);
            let mut reply = [0; 7];
            second.read_exact(&mut reply).await.unwrap();
            assert_eq!(&reply, b"normal\n");
            drop(second);
            assert!(updates.recv().await.unwrap().is_empty());
            task.await.unwrap();
        })
        .await
        .unwrap();
    }

    #[test]
    fn fifo_first_free_and_live_limit() {
        let mut q = Queue {
            limit: 1,
            ..Queue::default()
        };
        let (first, mut a) = q.enqueue(request(600), 0);
        let (second, mut b) = q.enqueue(request(600), 1);
        let (_, mut c) = q.enqueue(request(600), 2);
        let (_, mut d) = q.enqueue(request(600), 3);
        q.schedule(4, None);
        assert_eq!(a.try_recv().unwrap(), "normal");
        assert!(b.try_recv().is_err());
        q.limit = 2;
        q.schedule(5, None);
        assert_eq!(b.try_recv().unwrap(), "normal");
        q.finish(&second, 6);
        q.schedule(6, None);
        assert_eq!(c.try_recv().unwrap(), "normal");
        assert!(d.try_recv().is_err());
        q.limit = 1;
        q.finish(&first, 7);
        q.schedule(7, None);
        assert!(d.try_recv().is_err());
        q.limit = 0;
        q.schedule(8, None);
        assert_eq!(d.try_recv().unwrap(), "normal");
    }

    #[test]
    fn single_command_actions_and_times() {
        let mut q = Queue {
            limit: 1,
            ..Queue::default()
        };
        let (first, _a) = q.enqueue(request(600), 0);
        let (second, mut b) = q.enqueue(request(600), 10);
        let (third, mut c) = q.enqueue(request(600), 20);
        q.schedule(21, None);
        assert!(q.action(&first, "cancel", 22).is_err());
        q.action(&third, "force", 50).unwrap();
        assert_eq!(c.try_recv().unwrap(), "forced");
        assert!(b.try_recv().is_err());
        q.action(&second, "cancel", 65).unwrap();
        assert_eq!(b.try_recv().unwrap(), "cancelled");
        assert!(q.action(&second, "force", 66).is_err());
        q.finish(&third, 120);
        let done = &q.history[0];
        assert_eq!(
            (done.queued_at, done.started_at, done.ended_at),
            (20, Some(50), Some(120))
        );
        assert_eq!(q.history[1].reason, "cancelled");
        assert_eq!(q.jobs[0].id, first);
        assert_eq!(q.limit, 1);
    }

    #[test]
    fn both_expirations_start_even_when_busy() {
        for seconds in [90, 600] {
            let mut q = Queue {
                limit: 1,
                ..Queue::default()
            };
            let (_, _a) = q.enqueue(request(600), 0);
            let (_, mut b) = q.enqueue(request(seconds), 0);
            q.schedule(0, None);
            q.schedule(seconds * 1000 - 1, None);
            assert!(b.try_recv().is_err());
            q.schedule(seconds * 1000, None);
            assert_eq!(b.try_recv().unwrap(), "timeout");
        }
    }
}
