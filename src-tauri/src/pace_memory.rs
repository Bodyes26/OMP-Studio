//! PERF-032: RAM totale e disponibile per il limite automatico dei lavori
//! pesanti. Lettura diretta dal sistema, senza processi esterni ne' nuove
//! dipendenze. `(0, 0)` significa che il sistema non ha risposto.

const GIB: u64 = 1024 * 1024 * 1024;
const AUTO_MIN_TOTAL: u64 = 32 * GIB;
const AUTO_MIN_AVAILABLE: u64 = 8 * GIB;

/// Byte totali e disponibili di RAM; `(0, 0)` se sconosciuti.
pub(crate) fn sample() -> (u64, u64) {
    let (total, available) = platform::sample();
    if total == 0 {
        return (0, 0);
    }
    (total, available.min(total))
}

/// Posti contemporanei per i lavori pesanti: `off` 0, `one` 1, `two` 2,
/// `auto` (o un valore sconosciuto) 2 con almeno 32 GiB totali e 8 GiB
/// disponibili, altrimenti 1.
pub(crate) fn limit(mode: &str, total: u64, available: u64) -> usize {
    match mode.trim().to_ascii_lowercase().as_str() {
        "off" => 0,
        "one" => 1,
        "two" => 2,
        _ => {
            if total >= AUTO_MIN_TOTAL && available >= AUTO_MIN_AVAILABLE {
                2
            } else {
                1
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::{c_char, c_int, c_uint, c_void};

    type MachPort = c_uint;
    type KernReturn = c_int;

    const HOST_VM_INFO64: c_int = 4;

    // `vm_statistics64` di `<mach/vm_statistics.h>`.
    #[repr(C)]
    struct VmStatistics64 {
        free_count: c_uint,
        active_count: c_uint,
        inactive_count: c_uint,
        wire_count: c_uint,
        zero_fill_count: u64,
        reactivations: u64,
        pageins: u64,
        pageouts: u64,
        faults: u64,
        cow_faults: u64,
        lookups: u64,
        hits: u64,
        purges: u64,
        purgeable_count: c_uint,
        speculative_count: c_uint,
        decompressions: u64,
        compressions: u64,
        swapins: u64,
        swapouts: u64,
        compressor_page_count: c_uint,
        throttled_count: c_uint,
        external_page_count: c_uint,
        internal_page_count: c_uint,
        total_uncompressed_pages_in_compressor: u64,
    }

    const HOST_VM_INFO64_COUNT: c_uint =
        (std::mem::size_of::<VmStatistics64>() / std::mem::size_of::<c_int>()) as c_uint;

    extern "C" {
        fn mach_host_self() -> MachPort;
        fn host_page_size(host: MachPort, page_size: *mut c_uint) -> KernReturn;
        fn host_statistics64(
            host: MachPort,
            flavor: c_int,
            info: *mut c_int,
            count: *mut c_uint,
        ) -> KernReturn;
        fn sysctlbyname(
            name: *const c_char,
            oldp: *mut c_void,
            oldlenp: *mut usize,
            newp: *mut c_void,
            newlen: usize,
        ) -> c_int;
    }

    fn total_memory() -> Option<u64> {
        let mut total: u64 = 0;
        let mut len = std::mem::size_of::<u64>();
        let name = b"hw.memsize\0";
        // SAFETY: `name` e' terminato, `total` e `len` sono validi e grandi
        // esattamente quanto il valore u64 che `hw.memsize` scrive.
        let result = unsafe {
            sysctlbyname(
                name.as_ptr().cast(),
                (&mut total as *mut u64).cast(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        };
        if result != 0 || len != std::mem::size_of::<u64>() || total == 0 {
            return None;
        }
        Some(total)
    }

    fn available_memory() -> Option<u64> {
        let host = unsafe { mach_host_self() };
        let mut page_size: c_uint = 0;
        let page_result = unsafe { host_page_size(host, &mut page_size) };
        if page_result != 0 || page_size == 0 {
            return None;
        }
        let mut vm: VmStatistics64 = unsafe { std::mem::zeroed() };
        let mut count = HOST_VM_INFO64_COUNT;
        let result = unsafe {
            host_statistics64(
                host,
                HOST_VM_INFO64,
                (&mut vm as *mut VmStatistics64).cast(),
                &mut count,
            )
        };
        if result != 0 {
            return None;
        }
        // Mach include gia' le pagine speculative in free_count.
        let pages = u64::from(vm.free_count) + u64::from(vm.inactive_count);
        Some(pages.saturating_mul(page_size as u64))
    }

    pub(super) fn sample() -> (u64, u64) {
        match (total_memory(), available_memory()) {
            (Some(total), Some(available)) => (total, available),
            _ => (0, 0),
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
    }

    pub(super) fn sample() -> (u64, u64) {
        let mut status: MemoryStatusEx = unsafe { std::mem::zeroed() };
        status.length = std::mem::size_of::<MemoryStatusEx>() as u32;
        // SAFETY: `status` ha la dimensione dichiarata in `length` ed e' valido
        // finche' dura la chiamata.
        let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
        if ok == 0 || status.total_phys == 0 {
            return (0, 0);
        }
        (status.total_phys, status.avail_phys)
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::fs;

    fn value_kib(fields: &std::collections::HashMap<&str, u64>, key: &str) -> Option<u64> {
        fields.get(key).copied()
    }

    pub(super) fn sample() -> (u64, u64) {
        let Ok(text) = fs::read_to_string("/proc/meminfo") else {
            return (0, 0);
        };
        let mut fields = std::collections::HashMap::new();
        for line in text.lines() {
            let Some((key, rest)) = line.split_once(':') else {
                continue;
            };
            let Some(raw) = rest.split_whitespace().next() else {
                continue;
            };
            if let Ok(value) = raw.parse::<u64>() {
                fields.insert(key.trim(), value);
            }
        }
        let Some(total_kib) = value_kib(&fields, "MemTotal") else {
            return (0, 0);
        };
        if total_kib == 0 {
            return (0, 0);
        }
        let available_kib = match value_kib(&fields, "MemAvailable") {
            Some(value) => value,
            None => {
                let fallback = match (
                    value_kib(&fields, "MemFree"),
                    value_kib(&fields, "Buffers"),
                    value_kib(&fields, "Cached"),
                ) {
                    (Some(free), Some(buffers), Some(cached)) => {
                        free.saturating_add(buffers).saturating_add(cached)
                    }
                    _ => return (0, 0),
                };
                fallback
            }
        };
        (
            total_kib.saturating_mul(1024),
            available_kib.saturating_mul(1024),
        )
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
mod platform {
    pub(super) fn sample() -> (u64, u64) {
        (0, 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_modes_ignore_memory() {
        for (total, available) in [(0, 0), (1, 0), (64 * GIB, 32 * GIB)] {
            assert_eq!(limit("off", total, available), 0);
            assert_eq!(limit("one", total, available), 1);
            assert_eq!(limit("two", total, available), 2);
        }
    }

    #[test]
    fn auto_needs_both_thresholds() {
        assert_eq!(limit("auto", 32 * GIB, 8 * GIB), 2);
        assert_eq!(limit("auto", 64 * GIB, 32 * GIB), 2);
        assert_eq!(limit("auto", 32 * GIB - 1, 8 * GIB), 1);
        assert_eq!(limit("auto", 32 * GIB, 8 * GIB - 1), 1);
        assert_eq!(limit("auto", 128 * GIB, 8 * GIB - 1), 1);
        assert_eq!(limit("auto", 32 * GIB - 1, 32 * GIB), 1);
    }

    #[test]
    fn auto_with_unknown_memory_is_one() {
        assert_eq!(limit("auto", 0, 0), 1);
    }

    #[test]
    fn mode_is_trimmed_and_case_insensitive() {
        assert_eq!(limit(" OFF ", 32 * GIB, 8 * GIB), 0);
        assert_eq!(limit("Auto", 32 * GIB, 8 * GIB), 2);
    }

    #[test]
    fn sample_never_exceeds_total() {
        let (total, available) = sample();
        if total > 0 {
            assert!(available <= total);
        }
    }
}
