//! Cosa ha lasciato un subagente fermo: ultimo passo riuscito e file modificati
//! (VSUB-010). Si legge dal suo transcript su disco perche' omp, riaperta la
//! sessione, non serve piu' i messaggi dei subagenti conclusi.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubagentTrace {
    pub last_tool: Option<String>,
    /// Intento dichiarato dal subagente per l'ultimo passo riuscito.
    pub last_intent: Option<String>,
    /// File o comando dell'ultimo passo riuscito.
    pub last_target: Option<String>,
    /// File scritti con gli strumenti di modifica: gli unici attribuibili con certezza.
    pub files: Vec<String>,
    /// Ha eseguito comandi: puo' aver cambiato altro.
    pub ran_commands: bool,
}

/// Voce con cui `/tan` chiude la conversazione ereditata: prima c'e' il lavoro della chat, non il suo.
pub(crate) const TAN_BOUNDARY: &str = "tan-fork-boundary";

/// Strumenti di servizio: non dicono a che punto era il lavoro.
const SERVICE_TOOLS: [&str; 4] = ["yield", "todo", "wait", "report_issue"];

pub(crate) fn transcript_path(session_file: &str, subagent_id: &str) -> Option<PathBuf> {
    let plain = !subagent_id.is_empty()
        && !subagent_id.starts_with('.')
        && !subagent_id.contains(['/', '\\', ':']);
    let stem = session_file.strip_suffix(".jsonl")?;
    plain.then(|| Path::new(stem).join(format!("{subagent_id}.jsonl")))
}

pub(crate) fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key)?.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}

fn edited_files(details: Option<&Value>, args: &Value) -> Vec<String> {
    let path_of = |value: &Value| text(value, "resolvedPath").or_else(|| text(value, "path"));
    if let Some(details) = details {
        if let Some(list) = details.get("perFileResults").and_then(Value::as_array) {
            return list
                .iter()
                .filter(|item| item.get("isError").and_then(Value::as_bool) != Some(true))
                .filter_map(path_of)
                .collect();
        }
        if let Some(path) = path_of(details) {
            return vec![path];
        }
    }
    text(args, "path").into_iter().collect()
}

pub fn read_trace(session_file: &str, subagent_id: &str, until_ms: Option<f64>) -> Option<SubagentTrace> {
    let path = transcript_path(session_file, subagent_id)?;
    let artifacts = path.parent()?.to_string_lossy().into_owned();
    let reader = BufReader::new(File::open(&path).ok()?);
    let mut trace = SubagentTrace::default();
    let mut calls: HashMap<String, Value> = HashMap::new();

    for line in reader.lines().map_while(Result::ok) {
        if line.contains(TAN_BOUNDARY)
            && serde_json::from_str::<Value>(&line).is_ok_and(|entry| entry["type"] == "custom" && entry["customType"] == TAN_BOUNDARY)
        {
            trace = SubagentTrace::default();
            calls.clear();
            continue;
        }
        if !line.contains("\"toolCall\"") && !line.contains("\"toolResult\"") {
            continue;
        }
        let Ok(mut entry) = serde_json::from_str::<Value>(&line) else { continue };
        let Some(message) = entry.get_mut("message") else { continue };
        // Un subagente ripreso continua nello stesso file: qui conta solo cio'
        // che aveva fatto quando si e' fermato.
        let at = message.get("timestamp").and_then(Value::as_f64);
        if matches!((at, until_ms), (Some(at), Some(until)) if at > until) {
            break;
        }
        match message.get("role").and_then(Value::as_str) {
            Some("assistant") => {
                let Some(blocks) = message.get_mut("content").and_then(Value::as_array_mut) else { continue };
                for block in blocks {
                    if block.get("type").and_then(Value::as_str) != Some("toolCall") {
                        continue;
                    }
                    if let Some(id) = text(block, "id") {
                        calls.insert(id, block["arguments"].take());
                    }
                }
            }
            Some("toolResult") => {
                let Some(tool) = text(message, "toolName") else { continue };
                let args = text(message, "toolCallId").and_then(|id| calls.remove(&id)).unwrap_or(Value::Null);
                // Anche un comando fallito puo' aver scritto qualcosa.
                trace.ran_commands |= tool == "bash" || tool == "eval";
                if message.get("isError").and_then(Value::as_bool) == Some(true)
                    || SERVICE_TOOLS.contains(&tool.as_str())
                {
                    continue;
                }
                let mut target = text(&args, "path").or_else(|| text(&args, "command")).or_else(|| text(&args, "pattern"));
                if matches!(tool.as_str(), "edit" | "write" | "ast_edit") {
                    let files = edited_files(message.get("details"), &args);
                    target = files.first().cloned().or(target);
                    for file in files {
                        // Messaggi ad altri agenti e appunti della sessione non sono file del progetto.
                        let internal = file.contains("://") || file.starts_with(&artifacts);
                        if !internal && !trace.files.contains(&file) {
                            trace.files.push(file);
                        }
                    }
                }
                trace.last_intent = text(&args, "i");
                trace.last_target = target;
                trace.last_tool = Some(tool);
            }
            _ => {}
        }
    }
    Some(trace)
}

/// `None` quando il transcript non c'e' piu'.
#[tauri::command]
pub async fn session_subagent_trace(
    session_file: String,
    subagent_id: String,
    until_ms: Option<f64>,
) -> Result<Option<SubagentTrace>, String> {
    tokio::task::spawn_blocking(move || read_trace(&session_file, &subagent_id, until_ms))
        .await
        .map_err(|e| format!("session_subagent_trace: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(id: &str, name: &str, args: &str, at: u32) -> String {
        format!(r#"{{"message":{{"role":"assistant","timestamp":{at},"content":[{{"type":"toolCall","id":"{id}","name":"{name}","arguments":{args}}}]}}}}"#)
    }

    fn result(id: &str, name: &str, details: &str, error: bool, at: u32) -> String {
        format!(r#"{{"message":{{"role":"toolResult","timestamp":{at},"toolCallId":"{id}","toolName":"{name}","isError":{error},"details":{details}}}}}"#)
    }

    #[test]
    fn keeps_only_work_done_before_the_stop() {
        let dir = std::env::temp_dir().join(format!("studio-trace-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("s")).unwrap();
        let session = dir.join("s.jsonl").to_string_lossy().into_owned();
        let lines = [
            call("1", "edit", r#"{"path":"a.rs","i":"Editing a"}"#, 1),
            result("1", "edit", r#"{"path":"a.rs","resolvedPath":"/p/a.rs"}"#, false, 2),
            call("2", "edit", r#"{"path":"b.rs"}"#, 3),
            result("2", "edit", "{}", true, 4),
            call("3", "write", r#"{"path":"agent://Main"}"#, 5),
            result("3", "write", "{}", false, 6),
            call("4", "read", r#"{"path":"c.rs","i":"Reading c"}"#, 7),
            result("4", "read", "{}", false, 8),
            call("5", "bash", r#"{"command":"make"}"#, 9),
            result("5", "bash", "{}", true, 10),
            call("6", "write", r#"{"path":"dopo.rs"}"#, 50),
            result("6", "write", r#"{"resolvedPath":"/p/dopo.rs"}"#, false, 51),
        ];
        std::fs::write(dir.join("s/Uno.jsonl"), lines.join("\n")).unwrap();

        let trace = read_trace(&session, "Uno", Some(20.0)).unwrap();
        assert_eq!(trace.files, ["/p/a.rs"]);
        assert_eq!(trace.last_intent.as_deref(), Some("Reading c"));
        assert_eq!(trace.last_target.as_deref(), Some("c.rs"));
        assert!(trace.ran_commands);
        assert_eq!(read_trace(&session, "Uno", None).unwrap().files.len(), 2);
        assert_eq!(read_trace(&session, "../s/Uno", None), None);
        assert_eq!(read_trace(&session, "Assente", None), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
