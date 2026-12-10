//! Letture del catalogo eseguite sull'host senza passare dalla WebView
//! (PF-L4, PERF-006).
//!
//! `dispatch` costruisce una `InvokeRequest` e la consegna alla WebView della
//! macchina proprietaria: per una lettura rustica come `git_upstream_status`
//! (933 ms p50 sull'altra macchina, di cui circa 100 ms di esecuzione) quella
//! deviazione costa piu' del lavoro vero. Qui una tabella dice, comando per
//! comando, la funzione Rust che risponde: la tabella contiene **solo**
//! comandi `routed` con permesso `read` del catalogo, e l'autorizzazione, il
//! confinamento delle radici e il controllo di versione restano quelli di
//! `serve_request`, eseguiti prima e una volta sola (niente doppioni
//! dell'ACL). Tutto il resto continua a passare da `dispatch`, perche' vive
//! nella finestra dell'host (coda, corsie, eventi) e non in Rust.
//!
//! L'interruttore `perfLegacy.linkDirect` riporta ogni comando sul percorso
//! di prima (D-P5).

use std::collections::HashMap;
use std::pin::Pin;
use std::sync::LazyLock;

use std::future::Future;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

type Boxed = Pin<Box<dyn Future<Output = Result<Value, String>> + Send>>;
type Handler = fn(tauri::AppHandle, Value) -> Boxed;

/// Gli argomenti devono essere **per nome**, come li riceve la WebView.
///
/// Serde accetta anche una struct da un array posizionale, ma il
/// confinamento delle radici (`Roots::walk`) riconosce i percorsi dalla chiave
/// del campo: un array non verrebbe controllato, e un peer senza Agenti ne'
/// Terminale potrebbe leggere un repository fuori dalle radici concesse.
/// Rifiutando qui, un corpo posizionale torna sul percorso della WebView, che
/// lo rifiuta come farebbe oggi.
fn decode<T: DeserializeOwned>(args: Value) -> Result<T, String> {
    if !args.is_object() { return Err("Remote command arguments must be named".into()); }
    serde_json::from_value(args).map_err(|error| error.to_string())
}

fn encode<T: Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| error.to_string())
}

/// Registra una lettura la cui funzione Rust prende solo argomenti
/// deserializzabili (gli stessi che Tauri leggerebbe dal corpo JSON).
macro_rules! read_only {
    ($name:literal => $call:expr) => {
        (
            $name,
            (|_app: tauri::AppHandle, args: Value| -> Boxed {
                Box::pin(async move { $call(args).await.and_then(encode) })
            }) as Handler,
        )
    };
}

fn table() -> &'static HashMap<&'static str, Handler> {
    static TABLE: LazyLock<HashMap<&'static str, Handler>> = LazyLock::new(|| {
        [
            read_only!("git_upstream_status" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::github::sync::git_upstream_status(decode::<Args>(args)?.project_path).await
            }),
            read_only!("copy_sync_heads" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::github::copies::copy_sync_heads(decode::<Args>(args)?.project_path).await
            }),
            read_only!("project_git_status" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::projects::project_git_status(decode::<Args>(args)?.project_path).await
            }),
            read_only!("git_diff_stats" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::projects::git_diff_stats(decode::<Args>(args)?.project_path).await
            }),
            read_only!("project_git_ignored" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::projects::project_git_ignored(decode::<Args>(args)?.project_path).await
            }),
            // PF-G1/PF-L2: lo stato unico del repository e la sua impronta sono
            // le letture che la tessera e il pannello della copia remota fanno
            // appena arriva un annuncio: passare dalla WebView costava piu'
            // del lavoro (PERF-005, PERF-006).
            read_only!("git_state_snapshot" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::git_state::git_state_snapshot(decode::<Args>(args)?.project_path).await
            }),
            // Rilettura forzata dello stato unico (controllo di sicurezza,
            // fuoco, gesto manuale): stessa ACL della lettura, cambia solo il
            // fatto che la cache del peer non viene servita (P0-1).
            read_only!("git_state_refresh" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::git_state::git_state_refresh(decode::<Args>(args)?.project_path).await
            }),
            read_only!("git_state_fingerprint" => |args: Value| async move {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Args { project_path: String }
                crate::git_state::git_state_fingerprint(decode::<Args>(args)?.project_path).await
            }),
            // `sessions_list` vuole l'`AppHandle` per l'indice delle sessioni:
            // e' l'unica voce che non basta con i soli argomenti.
            (
                "sessions_list",
                (|app: tauri::AppHandle, args: Value| -> Boxed {
                    Box::pin(async move {
                        #[derive(serde::Deserialize)]
                        #[serde(rename_all = "camelCase")]
                        struct Args { project_path: String, #[serde(default)] fresh: bool }
                        let args = decode::<Args>(args)?;
                        crate::omp_ops::sessions_list(app, args.project_path, Some(args.fresh)).await.and_then(encode)
                    })
                }) as Handler,
            ),
        ]
        .into_iter()
        .collect()
    });
    &TABLE
}

/// La funzione Rust che risponde a `command` senza WebView, se c'e'.
///
/// `args` e' il corpo gia' letto: serve a scartare un corpo che non e' un
/// oggetto di argomenti per nome (vedi `decode`). In quel caso la richiesta
/// resta sul percorso della WebView, che la rifiuta esattamente come oggi:
/// nessuna strada nuova e' piu' permissiva di quella vecchia.
pub(super) fn handler(command: &str, args: &Value) -> Option<Handler> {
    if crate::perf_flags::legacy(crate::perf_flags::Legacy::LinkDirect) { return None; }
    if !args.is_object() { return None; }
    table().get(command).copied()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::link::catalog;

    /// PF-L4: la tabella diretta non deve poter eseguire niente che il
    /// percorso di oggi rifiuterebbe. La garanzia e' che ogni voce sia
    /// `routed` + `read` nel catalogo: l'autorizzazione avviene prima, in
    /// `serve_request`, con la funzione di sempre.
    #[test]
    fn every_direct_command_is_a_routed_read() {
        for command in table().keys() {
            assert_eq!(catalog::permission(command), Some("read"), "{command}");
            let read_only = catalog::Permissions { agents: false, files: false, terminal: false };
            assert_eq!(read_only.authorize(command).unwrap(), "routed", "{command}");
        }
        assert!(!table().is_empty(), "la tabella diretta non deve essere vuota");
    }

    /// Un comando che scrive, apre una superficie o appartiene alla macchina
    /// di chi guarda non deve mai entrare nella tabella, nemmeno per errore.
    #[test]
    fn writing_streaming_and_local_commands_never_take_the_direct_path() {
        let named = serde_json::json!({ "projectPath": "/progetti/uno" });
        for command in ["file_write", "rpc_send", "pty_write", "rpc_open", "pty_open", "link_invoke", "perf_legacy_set"] {
            assert!(handler(command, &named).is_none(), "{command}");
        }
    }

    /// Il difetto del primo giro: una struct serde si deserializza anche da un
    /// array posizionale, che `Roots::walk` non controlla (i percorsi si
    /// riconoscono dalla chiave). Il corpo non per nome non deve poter
    /// prendere la strada diretta: resta alla WebView, che lo rifiuta.
    #[test]
    fn a_positional_body_never_takes_the_direct_path() {
        let positional = serde_json::json!(["/fuori/dalle/radici"]);
        assert!(handler("git_upstream_status", &positional).is_none());
        assert!(decode::<serde_json::Value>(positional).is_err());
        // Anche un corpo vuoto o un array di oggetti restano fuori.
        assert!(handler("git_upstream_status", &serde_json::json!({})).is_some(), "un oggetto vuoto arriva al decodificatore, che lo rifiuta per campo mancante");
        assert!(handler("git_upstream_status", &serde_json::json!([])).is_none());
        assert!(handler("sessions_list", &serde_json::json!("/progetti/uno")).is_none());
    }

    /// Stesso esito dei due percorsi sul confinamento: la WebView rifiuta una
    /// radice fuori dai progetti e la strada diretta non la esegue affatto.
    #[test]
    fn both_paths_refuse_a_path_outside_the_roots() {
        let temp = std::env::temp_dir().join(format!("studio-direct-{}", uuid::Uuid::new_v4()));
        let inside = temp.join("progetto");
        let outside = temp.join("fuori");
        std::fs::create_dir_all(&inside).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let roots = crate::link::access::Roots::for_tests(
            vec![inside.to_string_lossy().into_owned()],
            vec![inside.canonicalize().unwrap()],
        );
        // Percorso della WebView: il confinamento condivide la funzione con
        // `serve_request`, quindi vale per entrambe le strade.
        assert!(roots.authorize("git_upstream_status", &serde_json::json!({ "projectPath": outside })).is_err());
        assert!(roots.authorize("git_upstream_status", &serde_json::json!({ "projectPath": inside })).is_ok());
        // La strada diretta accetta solo argomenti per nome e non aggira il
        // confinamento: il corpo posizionale non arriva a un gestore.
        assert!(handler("git_upstream_status", &serde_json::json!({ "projectPath": inside })).is_some());
        assert!(handler("git_upstream_status", &serde_json::json!([outside.to_string_lossy()])).is_none());
        std::fs::remove_dir_all(temp).unwrap();
    }

    /// Gli argomenti arrivano col nome camelCase del ponte IPC (`projectPath`),
    /// non con quello snake della firma Rust: sbagliarlo qui vorrebbe dire
    /// letture fallite solo dall'altra macchina.
    #[test]
    fn arguments_use_the_ipc_camel_case_names() {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Args { project_path: String }
        let decoded = decode::<Args>(serde_json::json!({ "projectPath": "/progetti/uno" })).unwrap();
        assert_eq!(decoded.project_path, "/progetti/uno");
        assert!(decode::<Args>(serde_json::json!({ "project_path": "/progetti/uno" })).is_err());
    }
}
