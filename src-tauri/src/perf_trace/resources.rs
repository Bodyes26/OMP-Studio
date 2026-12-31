//! PERF-021: CPU (100% = un core) e memoria residente. Mai attribuire al
//! renderer la CPU del processo Tauri. Un PID nuovo non ha ancora un delta.
use std::time::Instant;

pub(super) struct Reading {
    pid: u32,
    cpu_seconds: f64,
    resident: u64,
}

#[derive(Default)]
pub(super) struct Sampler {
    previous: Option<(Instant, Vec<Reading>)>,
}

impl Sampler {
    pub(super) fn sample(&mut self) {
        let now = Instant::now();
        let readings = platform::read();
        let mut metrics = serde_json::Map::new();
        for (name, native) in [("native", true), ("webview", false)] {
            let mut rss = 0;
            let mut cpu = 0.0;
            let mut complete = true;
            for current in readings.iter().filter(|r| (r.pid == std::process::id()) == native) {
                rss += current.resident;
                if let Some((at, previous)) = &self.previous {
                    let elapsed = now.duration_since(*at).as_secs_f64();
                    if let Some(old) = previous.iter().find(|r| r.pid == current.pid && r.cpu_seconds <= current.cpu_seconds) {
                        if elapsed > 0.0 {
                            cpu += 100.0 * (current.cpu_seconds - old.cpu_seconds) / elapsed;
                            continue;
                        }
                    }
                }
                complete = false;
            }
            if rss == 0 { continue; }
            metrics.insert(format!("{name}.rss.bytes"), rss.into());
            if complete {
                metrics.insert(format!("{name}.cpu.pct"), ((cpu * 10.0).round() / 10.0).into());
            }
        }
        self.previous = Some((now, readings));
        if !metrics.is_empty() {
            super::record("resources", &serde_json::Value::Object(metrics).to_string(), std::time::Duration::ZERO);
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::Reading;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicI32, Ordering};

    static WEB_PID: AtomicI32 = AtomicI32::new(0);

    // Il selettore di WebKit non e' garantito fra versioni. Non usare KVC
    // (eccezione per chiave mancante) e non indovinare il PID dal nome.
    pub(super) fn note_webview(view: &tauri::Webview) {
        #[link(name = "objc")]
        extern "C" {
            fn sel_registerName(name: *const std::ffi::c_char) -> *mut c_void;
            fn objc_msgSend();
        }
        let _ = view.with_webview(|web| {
            // SAFETY: WKWebView valido solo sul thread UI e dentro la callback.
            let pid = unsafe {
                type Ptr = *mut c_void;
                let responds: unsafe extern "C" fn(Ptr, Ptr, Ptr) -> i8 = std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
                let get_pid: unsafe extern "C" fn(Ptr, Ptr) -> i32 = std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
                let sel = sel_registerName(c"_webProcessIdentifier".as_ptr());
                if responds(web.inner(), sel_registerName(c"respondsToSelector:".as_ptr()), sel) != 0 {
                    get_pid(web.inner(), sel)
                } else { 0 }
            };
            WEB_PID.store(pid, Ordering::Relaxed);
        });
    }

    pub(super) fn read() -> Vec<Reading> {
        extern "C" {
            fn proc_pidinfo(pid: i32, flavor: i32, arg: u64, buf: *mut c_void, size: i32) -> i32;
            fn mach_timebase_info(info: *mut u32) -> i32;
        }
        let mut timebase = [0u32; 2];
        // SAFETY: mach_timebase_info_data_t = numer e denom, entrambi uint32_t.
        if unsafe { mach_timebase_info(timebase.as_mut_ptr()) } != 0 || timebase[1] == 0 { return vec![]; }
        let scale = timebase[0] as f64 / timebase[1] as f64 / 1e9;
        [std::process::id() as i32, WEB_PID.load(Ordering::Relaxed)].into_iter().filter_map(|pid| {
            if pid <= 0 { return None; }
            // PROC_PIDTASKINFO: i primi quattro uint64_t sono virtual_size,
            // resident_size, total_user, total_system. Il resto non serve.
            let mut info = [0u64; 16];
            let size = std::mem::size_of_val(&info) as i32;
            // SAFETY: buffer allineato e dimensione in byte, si legge solo il prefisso restituito.
            let len = unsafe { proc_pidinfo(pid, 4, 0, info.as_mut_ptr().cast(), size) };
            (len >= 32).then(|| Reading { pid: pid as u32, cpu_seconds: (info[2] + info[3]) as f64 * scale, resident: info[1] })
        }).collect()
    }
}

#[cfg(target_os = "macos")]
pub(super) fn note_webview(view: &tauri::Webview) { platform::note_webview(view); }

#[cfg(windows)]
mod platform {
    use super::Reading;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE},
        System::{
            Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS},
            ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
            Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ},
        },
    };

    fn read_pid(pid: u32) -> Option<Reading> {
        // SAFETY: handle di sola lettura chiuso anche se una delle letture fallisce.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
            if process.is_null() { return None; }
            let mut memory: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
            let mut created = std::mem::zeroed();
            let mut exited = std::mem::zeroed();
            let mut kernel = std::mem::zeroed();
            let mut user = std::mem::zeroed();
            let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
            let ok = K32GetProcessMemoryInfo(process, &mut memory, size) != 0 &&
                GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user) != 0;
            CloseHandle(process);
            let ticks = |t: FILETIME| ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64;
            ok.then(|| Reading { pid, cpu_seconds: (ticks(kernel) + ticks(user)) as f64 / 1e7, resident: memory.WorkingSetSize as u64 })
        }
    }

    pub(super) fn read() -> Vec<Reading> {
        let mut pids = vec![std::process::id()];
        let mut children = Vec::new();
        // WebView2 usa piu' processi: solo l'albero browser figlio di Studio.
        // SAFETY: dwSize inizializzato, snapshot posseduto fino a CloseHandle.
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap != INVALID_HANDLE_VALUE {
                let mut entry: PROCESSENTRY32W = std::mem::zeroed();
                entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
                let mut ok = Process32FirstW(snap, &mut entry);
                while ok != 0 {
                    if entry.szExeFile.iter().copied().take_while(|c| *c != 0).eq("msedgewebview2.exe".encode_utf16()) {
                        children.push((entry.th32ParentProcessID, entry.th32ProcessID));
                    }
                    ok = Process32NextW(snap, &mut entry);
                }
                CloseHandle(snap);
            }
        }
        let mut i = 0;
        while i < pids.len() {
            for &(parent, child) in &children {
                if parent == pids[i] && !pids.contains(&child) { pids.push(child); }
            }
            i += 1;
        }
        pids.into_iter().filter_map(read_pid).collect()
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::Reading;
    fn current() -> Option<Reading> {
        let status = std::fs::read_to_string("/proc/self/status").ok()?;
        let kb = status.lines().find_map(|line| line.strip_prefix("VmRSS:"))?.split_whitespace().next()?.parse::<u64>().ok()?;
        let sched = std::fs::read_to_string("/proc/self/stat").ok()?;
        let mut fields = sched.rsplit_once(')')?.1.split_whitespace();
        let user = fields.nth(11)?.parse::<u64>().ok()?;
        let system = fields.next()?.parse::<u64>().ok()?;
        // Linux esporta utime/stime in USER_HZ (100 su x86_64 e arm64).
        Some(Reading { pid: std::process::id(), cpu_seconds: (user + system) as f64 / 100.0, resident: kb * 1024 })
    }
    pub(super) fn read() -> Vec<Reading> { current().into_iter().collect() }
}
