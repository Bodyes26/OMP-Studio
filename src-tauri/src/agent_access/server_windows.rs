//! Named pipe dell'accesso agenti su Windows (R-AGA-36).
//!
//! Stesso scambio del socket Unix. La pipe accetta solo l'utente che ha
//! avviato Studio (descrittore di sicurezza con il suo SID) e rifiuta i
//! client remoti: senza, le pipe sarebbero raggiungibili anche via SMB.

use std::ffi::c_void;
use std::io;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tokio::io::AsyncReadExt;
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use tokio::sync::Semaphore;
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows_sys::Win32::Security::{
    GetTokenInformation, TokenUser, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

use super::wire::{exchange, refuse_busy, ACCEPT_ERROR_PAUSE, MAX_CONNECTIONS};
use super::AgentAccess;

/// Chiudere una pipe con dati non letti puo' perderli: si aspetta che il
/// client, letta la riga, chiuda per primo.
const DRAIN_TIMEOUT: Duration = Duration::from_secs(5);
/// Spegnere e riaccendere subito: le istanze di prima si chiudono poco dopo.
const FIRST_INSTANCE_TRIES: u32 = 10;
const FIRST_INSTANCE_PAUSE: Duration = Duration::from_millis(50);

pub struct ServerHandle {
    task: tauri::async_runtime::JoinHandle<()>,
}

impl ServerHandle {
    /// Le istanze della pipe vivono nel task: fermarlo le chiude tutte e il
    /// nome sparisce.
    pub fn stop(self) {
        self.task.abort();
    }
}

/// Descrittore di sicurezza allocato da Windows, valido per tutta la vita
/// del ciclo di ascolto.
struct UserOnly(*mut c_void);

// SAFETY: dopo la creazione il descrittore e' solo letto.
unsafe impl Send for UserOnly {}
unsafe impl Sync for UserOnly {}

impl Drop for UserOnly {
    fn drop(&mut self) {
        // SAFETY: memoria allocata da ConvertStringSecurityDescriptor...
        unsafe { LocalFree(self.0) };
    }
}

struct Token(HANDLE);

impl Drop for Token {
    fn drop(&mut self) {
        // SAFETY: handle aperto da OpenProcessToken.
        unsafe { CloseHandle(self.0) };
    }
}

fn current_user_sid() -> io::Result<String> {
    // SAFETY: ogni puntatore passato resta valido per la durata della chiamata
    // e ogni esito viene controllato prima di leggere il risultato.
    unsafe {
        let mut raw: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw) == 0 {
            return Err(io::Error::last_os_error());
        }
        let token = Token(raw);
        let mut needed = 0u32;
        GetTokenInformation(token.0, TokenUser, std::ptr::null_mut(), 0, &mut needed);
        if needed == 0 {
            return Err(io::Error::last_os_error());
        }
        // u64: TOKEN_USER contiene puntatori e va allineato.
        let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
        if GetTokenInformation(
            token.0,
            TokenUser,
            buffer.as_mut_ptr().cast(),
            needed,
            &mut needed,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
        let mut text: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(user.User.Sid, &mut text) == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut len = 0;
        while *text.add(len) != 0 {
            len += 1;
        }
        let sid = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
        LocalFree(text.cast());
        Ok(sid)
    }
}

fn user_only() -> io::Result<UserOnly> {
    let sddl: Vec<u16> = format!("D:P(A;;GA;;;{})\0", current_user_sid()?)
        .encode_utf16()
        .collect();
    let mut descriptor: *mut c_void = std::ptr::null_mut();
    // SAFETY: `sddl` e' terminata da zero e `descriptor` e' un'uscita valida.
    let ok = unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(UserOnly(descriptor))
}

fn create(name: &str, first: bool, security: &UserOnly) -> io::Result<NamedPipeServer> {
    let mut attributes = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: security.0,
        bInheritHandle: 0,
    };
    // SAFETY: attributi e descrittore restano validi per la chiamata.
    unsafe {
        ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create_with_security_attributes_raw(name, (&raw mut attributes).cast())
    }
}

pub fn start(access: Arc<AgentAccess>, path: PathBuf) -> Result<ServerHandle, String> {
    let name = path.to_string_lossy().into_owned();
    let security = user_only().map_err(|error| format!("{name}: {error}"))?;
    // La pipe si registra nel reactor di tokio. `first` fallisce se il nome e'
    // gia' preso: un altro processo non puo' farsi passare per Studio.
    let mut listener = tauri::async_runtime::block_on(async {
        let mut attempt = 1;
        loop {
            match create(&name, true, &security) {
                Ok(server) => return Ok(server),
                Err(error) if attempt >= FIRST_INSTANCE_TRIES => {
                    return Err(format!("{name}: {error}"))
                }
                Err(_) => {
                    attempt += 1;
                    tokio::time::sleep(FIRST_INSTANCE_PAUSE).await;
                }
            }
        }
    })?;
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let task = tauri::async_runtime::spawn(async move {
        let mut connections = tokio::task::JoinSet::new();
        loop {
            while connections.try_join_next().is_some() {}
            let connected = listener.connect().await;
            // L'istanza successiva nasce prima di servire questa: il nome non
            // resta mai scoperto.
            let next = loop {
                match create(&name, false, &security) {
                    Ok(server) => break server,
                    Err(_) => tokio::time::sleep(ACCEPT_ERROR_PAUSE).await,
                }
            };
            let stream = std::mem::replace(&mut listener, next);
            if connected.is_err() {
                continue;
            }
            let access = access.clone();
            let Ok(slot) = slots.clone().try_acquire_owned() else {
                connections.spawn(async move {
                    let mut stream = stream;
                    refuse_busy(&mut stream, &access).await;
                    drain(&mut stream).await;
                });
                continue;
            };
            connections.spawn(async move {
                let mut stream = stream;
                match exchange(&mut stream, &access).await {
                    Ok(()) => drain(&mut stream).await,
                    Err(error) => crate::studio_log::info(
                        "agent-access",
                        format!("Connessione chiusa: {error}"),
                    ),
                }
                drop(slot);
            });
        }
    });
    Ok(ServerHandle { task })
}

async fn drain(stream: &mut NamedPipeServer) {
    let mut rest = [0u8; 64];
    let _ = tokio::time::timeout(DRAIN_TIMEOUT, async {
        while matches!(stream.read(&mut rest).await, Ok(read) if read > 0) {}
    })
    .await;
}
