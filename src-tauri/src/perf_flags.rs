//! Interruttori di ritorno ai percorsi precedenti del piano Prestazioni
//! (D-P5, `docs/requisiti/prestazioni.md`).
//!
//! Ogni interruttore acceso riporta un intervento a rischio al comportamento
//! di prima, senza ricompilare: serve per una Nightly, poi il percorso vecchio
//! si toglie. Leggiamo lo stesso store del frontend prima dell'hello: una
//! gemella non deve smettere di interrogare una capacita' che abbiamo spento.

use std::sync::OnceLock;

use serde_json::Value;
use tauri_plugin_store::StoreExt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Legacy {
    /// PF-G4: letture Git con la CLI invece che con `gix`.
    Gix = 1,
    /// PF-G1/PF-G2: poll Git di prima invece dello stato unico con watcher.
    GitWatch = 1 << 1,
    /// PF-L2/PF-L3: poll delle cime invece degli annunci della gemella.
    LinkPush = 1 << 2,
    /// PF-L4: letture instradate attraverso la WebView dell'host.
    LinkDirect = 1 << 3,
    /// PF-A2: apertura delle sessioni all'avvio senza priorita'.
    SessionPriority = 1 << 4,
    /// PERF-029: stato condiviso intero invece delle sole parti cambiate.
    LinkDelta = 1 << 5,
    /// PERF-030: tavole nella WebView principale invece che in una separata.
    Stage = 1 << 6,
}

static FLAGS: OnceLock<u32> = OnceLock::new();

/// Vero quando l'utente ha chiesto il percorso precedente per `flag`.
pub fn legacy(flag: Legacy) -> bool {
    FLAGS.get().is_some_and(|bits| bits & flag as u32 != 0)
}

fn bits(value: &Value) -> u32 {
    [
        ("gix", Legacy::Gix),
        ("gitWatch", Legacy::GitWatch),
        ("linkPush", Legacy::LinkPush),
        ("linkDirect", Legacy::LinkDirect),
        ("sessionPriority", Legacy::SessionPriority),
        ("linkDelta", Legacy::LinkDelta),
        ("stage", Legacy::Stage),
    ]
    .into_iter()
    .filter(|&(key, _)| value.get(key).and_then(Value::as_bool) == Some(true))
    .fold(0, |bits, (_, flag)| bits | flag as u32)
}

pub fn init(app: &tauri::AppHandle) {
    FLAGS.get_or_init(|| {
        let _span = crate::perf_trace::span("startup", "settings store");
        app.store_builder("settings.json")
            .disable_auto_save()
            .build()
            .ok()
            .and_then(|store| store.get("perfLegacy"))
            .map_or(0, |value| bits(&value))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bits_map_each_flag_independently() {
        let flags = serde_json::json!({"gix": true, "linkDirect": true, "gitWatch": "true", "unknown": true});
        assert_eq!(bits(&flags), Legacy::Gix as u32 | Legacy::LinkDirect as u32);
        assert_eq!(bits(&Value::Null), 0);
    }
}
