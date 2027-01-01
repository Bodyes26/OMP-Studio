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
//! PERF-029: qui entrano anche le letture Git e dell'albero che il pannello,
//! l'editor e FileTree fanno a ogni apertura, piu' `git_panel_read` (la
//! lettura unica del pannello) e `link_host_snapshot` (lo stato pieno che il
//! follower chiede quando un delta non combacia).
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

/// L'errore e' un `Value`: le letture Git conservano il `GitOpError`
/// strutturato (`code`, `message`) anche dall'altra macchina, le altre
/// restano una stringa come prima.
type Boxed = Pin<Box<dyn Future<Output = Result<Value, Value>> + Send>>;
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

fn git_decode_error(message: String) -> crate::git_branches::GitOpError {
    crate::git_branches::GitOpError::new(crate::git_branches::GitOpErrorCode::Git, message)
}

/// Registra una lettura la cui funzione Rust prende solo argomenti
/// deserializzabili (gli stessi che Tauri leggerebbe dal corpo JSON).
macro_rules! read_only {
    ($name:literal => $call:expr) => {
        (
            $name,
            (|_app: tauri::AppHandle, args: Value| -> Boxed {
                Box::pin(async move { $call(args).await.and_then(encode).map_err(Value::String) })
            }) as Handler,
        )
    };
}

/// Come `read_only!`, per i comandi Git per ramo: l'errore strutturato arriva
/// al chiamante com'era quando li eseguiva la WebView dell'host.
macro_rules! read_only_git {
    ($name:literal => $call:expr) => {
        (
            $name,
            (|_app: tauri::AppHandle, args: Value| -> Boxed {
                Box::pin(async move {
                    match $call(args).await {
                        Ok(value) => encode(value).map_err(Value::String),
                        Err(error) => Err(serde_json::to_value(&error).unwrap_or_else(|_| Value::String(error.to_string()))),
                    }
                })
            }) as Handler,
        )
    };
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectArgs { project_path: String }

/// I comandi Git per ramo ricevono tutti gli argomenti dentro `args`: la
/// stessa forma che manda `gitApiFor` (`{ args: { projectPath, ... } }`).
#[derive(serde::Deserialize)]
struct Wrapped<T> { args: T }

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TreeArgs { project_path: String, rel: String }

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FilesListArgs { project_path: String, #[serde(default)] limit: Option<usize> }

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FilesSearchArgs { project_path: String, query: String, #[serde(default)] limit: Option<usize> }

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecentArgs { project_path: String, #[serde(default)] limit: Option<u32>, #[serde(default)] hash: Option<String> }

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PanelReadArgs { project_path: String, #[serde(default)] limit: Option<u32> }

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoricalArgs {
    project_path: String,
    session_id: String,
    #[serde(default)]
    known_worktree_paths: Vec<String>,
    #[serde(default)]
    tail: Option<usize>,
}

fn table() -> &'static HashMap<&'static str, Handler> {
    static TABLE: LazyLock<HashMap<&'static str, Handler>> = LazyLock::new(|| {
        [
            read_only!("git_upstream_status" => |args: Value| async move {
                crate::github::sync::git_upstream_status(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("copy_sync_heads" => |args: Value| async move {
                crate::github::copies::copy_sync_heads(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("project_git_status" => |args: Value| async move {
                crate::projects::project_git_status(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("git_diff_stats" => |args: Value| async move {
                crate::projects::git_diff_stats(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("project_git_ignored" => |args: Value| async move {
                crate::projects::project_git_ignored(decode::<ProjectArgs>(args)?.project_path).await
            }),
            // PF-G1/PF-L2: lo stato unico del repository e la sua impronta sono
            // le letture che la tessera e il pannello della copia remota fanno
            // appena arriva un annuncio: passare dalla WebView costava piu'
            // del lavoro (PERF-005, PERF-006).
            read_only!("git_state_snapshot" => |args: Value| async move {
                crate::git_state::git_state_snapshot(decode::<ProjectArgs>(args)?.project_path).await
            }),
            // Rilettura forzata dello stato unico (controllo di sicurezza,
            // fuoco, gesto manuale): stessa ACL della lettura, cambia solo il
            // fatto che la cache del peer non viene servita (P0-1).
            read_only!("git_state_refresh" => |args: Value| async move {
                crate::git_state::git_state_refresh(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("git_state_fingerprint" => |args: Value| async move {
                crate::git_state::git_state_fingerprint(decode::<ProjectArgs>(args)?.project_path).await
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
                        crate::omp_ops::sessions_list(app, args.project_path, Some(args.fresh)).await.and_then(encode).map_err(Value::String)
                    })
                }) as Handler,
            ),
            // PERF-029: le letture di albero, file e Git che l'albero, l'editor
            // e il pannello fanno a ogni apertura. Prima tornavano nella
            // WebView dell'host, che ne pagava due IPC e il giro degli eventi.
            read_only!("tree_read" => |args: Value| async move {
                let args = decode::<TreeArgs>(args)?;
                crate::projects::tree_read(args.project_path, args.rel).await
            }),
            read_only!("file_read" => |args: Value| async move {
                let args = decode::<TreeArgs>(args)?;
                crate::projects::file_read(args.project_path, args.rel).await
            }),
            read_only!("project_files_list" => |args: Value| async move {
                let args = decode::<FilesListArgs>(args)?;
                crate::projects::project_files_list(args.project_path, args.limit).await
            }),
            read_only!("project_files_search" => |args: Value| async move {
                let args = decode::<FilesSearchArgs>(args)?;
                crate::projects::project_files_search(args.project_path, args.query, args.limit).await
            }),
            read_only!("project_tasks_read" => |args: Value| async move {
                crate::projects::tasks::project_tasks_read(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("git_last_commit" => |args: Value| async move {
                crate::projects::git_last_commit(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("git_recent_commits" => |args: Value| async move {
                let args = decode::<RecentArgs>(args)?;
                crate::projects::git_recent_commits(args.project_path, args.limit, args.hash).await
            }),
            read_only!("git_current_branch" => |args: Value| async move {
                crate::projects::git_current_branch(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only!("git_working_numstat" => |args: Value| async move {
                crate::projects::git_working_numstat(decode::<ProjectArgs>(args)?.project_path).await
            }),
            read_only_git!("git_branches_overview" => |args: Value| async move {
                let args = decode::<Wrapped<crate::git_branches::commands::OverviewArgs>>(args).map_err(git_decode_error)?.args;
                crate::git_branches::commands::git_branches_overview(args).await
            }),
            read_only_git!("git_operation_state" => |args: Value| async move {
                let args = decode::<Wrapped<crate::git_branches::commands::OperationArgs>>(args).map_err(git_decode_error)?.args;
                crate::git_branches::commands::git_operation_state(args).await
            }),
            read_only_git!("git_branch_diff" => |args: Value| async move {
                let args = decode::<Wrapped<crate::git_branches::commands::DiffArgs>>(args).map_err(git_decode_error)?.args;
                crate::git_branches::commands::git_branch_diff(args).await
            }),
            // PERF-029: la lettura unica del pannello Git. Ogni parte ha il
            // suo esito: un guasto (es. cartella non Git) non nasconde le altre.
            read_only!("git_panel_read" => |args: Value| async move {
                let args = decode::<PanelReadArgs>(args)?;
                crate::git_branches::panel::git_panel_read(args.project_path, args.limit).await
            }),
            // PERF-029: il follower chiede lo stato pieno quando un delta non
            // combacia (base o sequenza). Stessa lettura che serve `WatchState`.
            (
                "link_host_snapshot",
                (|app: tauri::AppHandle, _args: Value| -> Boxed {
                    Box::pin(async move {
                        use tauri::Manager;
                        let manager = app.state::<super::LinkManager>();
                        let runtime = manager.runtime(&app).await.map_err(Value::String)?;
                        let published = runtime.snapshot.borrow().clone()
                            .ok_or_else(|| Value::String("Host window has not published its state yet".into()))?;
                        let state: Value = serde_json::from_str(published.full.as_str())
                            .map_err(|error| Value::String(error.to_string()))?;
                        Ok(serde_json::json!({ "seq": published.seq, "hash": published.hash.clone(), "state": state }))
                    })
                }) as Handler,
            ),
            // Lo storico di una sessione remota vive sull'host: anche qui
            // serve l'`AppHandle`, non la WebView.
            (
                "read_historical_session_messages",
                (|app: tauri::AppHandle, args: Value| -> Boxed {
                    Box::pin(async move {
                        let args = decode::<HistoricalArgs>(args).map_err(Value::String)?;
                        crate::omp_ops::read_historical_session_messages(
                            app,
                            args.project_path,
                            args.session_id,
                            args.known_worktree_paths,
                            args.tail,
                        ).await.and_then(encode).map_err(Value::String)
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

    /// PERF-029: le letture calde dell'albero, dell'editor e del pannello
    /// stanno nella tabella diretta (non tornano nella WebView dell'host).
    #[test]
    fn hot_reads_take_the_direct_path() {
        let args = serde_json::json!({ "projectPath": "/progetti/uno" });
        for command in [
            "tree_read", "file_read", "project_files_list", "project_files_search",
            "git_branches_overview", "git_operation_state", "git_last_commit",
            "git_recent_commits", "git_branch_diff", "git_panel_read", "project_tasks_read",
            "git_current_branch", "git_working_numstat", "read_historical_session_messages",
            "link_host_snapshot",
        ] {
            assert!(handler(command, &args).is_some(), "{command} deve stare nella tabella diretta");
        }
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
        assert!(handler("tree_read", &serde_json::json!(["/progetti/uno", "src"])).is_none());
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
        // Anche la lettura del pannello e le letture Git per ramo restano
        // confinate allo stesso modo.
        assert!(roots.authorize("git_panel_read", &serde_json::json!({ "projectPath": outside })).is_err());
        assert!(roots.authorize("git_branches_overview", &serde_json::json!({ "args": { "projectPath": outside } })).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }

    /// Gli argomenti arrivano col nome camelCase del ponte IPC (`projectPath`),
    /// non con quello snake della firma Rust: sbagliarlo qui vorrebbe dire
    /// letture fallite solo dall'altra macchina.
    #[test]
    fn arguments_use_the_ipc_camel_case_names() {
        let decoded = decode::<ProjectArgs>(serde_json::json!({ "projectPath": "/progetti/uno" })).unwrap();
        assert_eq!(decoded.project_path, "/progetti/uno");
        assert!(decode::<ProjectArgs>(serde_json::json!({ "project_path": "/progetti/uno" })).is_err());
        // I comandi Git per ramo portano gli argomenti dentro `args`, come li
        // manda `gitApiFor`.
        let wrapped = decode::<Wrapped<crate::git_branches::commands::OverviewArgs>>(
            serde_json::json!({ "args": { "projectPath": "/progetti/uno" } }),
        ).unwrap();
        assert_eq!(wrapped.args.project_path, "/progetti/uno");
        assert!(decode::<Wrapped<crate::git_branches::commands::OverviewArgs>>(
            serde_json::json!({ "projectPath": "/progetti/uno" }),
        ).is_err());
    }
}
