//! Ponte verso il modello locale di Apple Intelligence (FoundationModels).
//!
//! La libreria Swift viene compilata e collegata in modo statico da build.rs;
//! niente processi `swift` a runtime. Tutte le funzioni sono sincrone: la
//! serializzazione delle richieste e la scelta fra locale e omp restano al
//! chiamante. Su macOS Apple Silicon con SDK 26+ il ponte espone
//! `SystemLanguageModel.default` in solo testo e campionamento greedy; su
//! macOS Intel, sistemi piu' vecchi o altri OS le funzioni rispondono
//! `false`/`None` senza dipendenze Swift.

/// Limite complessivo di una singola generazione, cancellazione compresa.
/// Il modello locale deve produrre etichette o riscritture brevi: oltre questo
/// tempo la richiesta viene fermata e il chiamante riceve `None`.
#[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
const GENERATE_TIMEOUT: Duration = Duration::from_secs(60);

#[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
use std::ffi::{CStr, CString};
#[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
use std::ptr;
#[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
use std::time::Duration;

#[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
mod bridge {
    use std::ffi::c_char;

    extern "C" {
        pub(super) fn omp_apple_model_available() -> i32;
        pub(super) fn omp_apple_model_generate(
            instructions: *const c_char,
            prompt: *const c_char,
            max_tokens: u64,
            job_id: *const c_char,
            timeout_ms: u64,
        ) -> *mut c_char;
        pub(super) fn omp_apple_model_cancel(job_id: *const c_char) -> i32;
        pub(super) fn omp_apple_model_free(ptr: *mut c_char);
    }
}

/// Indica se il modello locale e' disponibile su questa macchina e versione.
pub(crate) fn available() -> bool {
    #[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
    {
        // SAFETY: funzione C senza argomenti; legge solo lo stato del sistema.
        unsafe { bridge::omp_apple_model_available() != 0 }
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64", omp_apple_model)))]
    {
        false
    }
}

/// Genera testo dal modello locale con istruzioni e prompt dati.
///
/// Ritorna `None` se il modello non e' disponibile, se la richiesta eccede il
/// timeout, se viene annullata tramite `cancel(job_id)` o se il framework
/// rifiuta la generazione. Con `job_id` il job diventa annullabile anche se
/// l'annullamento arriva prima che la richiesta venga registrata.
pub(crate) fn generate(
    instructions: &str,
    prompt: &str,
    max_tokens: usize,
    job_id: Option<&str>,
) -> Option<String> {
    #[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
    {
        let instructions = CString::new(instructions).ok()?;
        let prompt = CString::new(prompt).ok()?;
        let job_id = match job_id {
            Some(id) if !id.is_empty() => Some(CString::new(id).ok()?),
            _ => None,
        };
        let job_id_ptr = job_id.as_ref().map_or(ptr::null(), |id| id.as_ptr());
        // SAFETY: tutte le stringhe sono CString valide per la durata della
        // chiamata; i puntatori restituiti sono liberati da omp_apple_model_free.
        let pointer = unsafe {
            bridge::omp_apple_model_generate(
                instructions.as_ptr(),
                prompt.as_ptr(),
                u64::try_from(max_tokens).unwrap_or(u64::MAX),
                job_id_ptr,
                u64::try_from(GENERATE_TIMEOUT.as_millis()).unwrap_or(u64::MAX),
            )
        };
        if pointer.is_null() {
            return None;
        }
        // SAFETY: il ponte restituisce una stringa UTF-8 terminata da NUL
        // allocata con strdup; va letta prima di liberarla.
        unsafe {
            let text = CStr::from_ptr(pointer).to_str().ok().map(str::to_owned);
            bridge::omp_apple_model_free(pointer);
            text
        }
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64", omp_apple_model)))]
    {
        let _ = (instructions, prompt, max_tokens, job_id);
        None
    }
}

/// Richiede l'annullamento del job con questo `job_id`.
///
/// Ritorna `true` se un job attivo e' stato fermato. Se il job non e' ancora
/// arrivato al ponte, l'annullamento viene ricordato (coda limitata) e la
/// prossima `generate` con lo stesso id termina subito con `None`.
pub(crate) fn cancel(job_id: &str) -> bool {
    #[cfg(all(target_os = "macos", target_arch = "aarch64", omp_apple_model))]
    {
        if job_id.is_empty() {
            return false;
        }
        let Ok(job_id) = CString::new(job_id) else {
            return false;
        };
        // SAFETY: job_id e' una CString valida per la durata della chiamata.
        unsafe { bridge::omp_apple_model_cancel(job_id.as_ptr()) != 0 }
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64", omp_apple_model)))]
    {
        let _ = job_id;
        false
    }
}
