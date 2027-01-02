//! Trascrizione di un subagente ridotta a cio' che il riquadro mostra (VSUB-013):
//! incarico, passaggi, messaggi con gli altri agenti e risposta. Si legge dal
//! disco e non da omp, che riaperta la sessione non serve piu' i messaggi dei
//! subagenti conclusi; e il file intero (prompt di sistema, esiti degli
//! strumenti) non deve viaggiare fra due computer.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

use serde::Serialize;
use serde_json::Value;

use crate::subagent_trace::{text, transcript_path, TAN_BOUNDARY};

const MAX_TARGET_CHARS: usize = 160;
/// Preambolo che omp mette davanti a ogni incarico.
const TASK_PREAMBLE: &str = "Complete assignment thoroughly:";

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubagentTranscript {
    /// Da dove riprendere alla prossima lettura.
    pub next_byte: u64,
    /// Il file e' stato riscritto: chi legge riparte da zero.
    pub reset: bool,
    pub task: Option<String>,
    /// Contesto comune ai subagenti lanciati insieme.
    pub context: Option<String>,
    pub agent: Option<String>,
    pub model: Option<String>,
    pub thinking_level: Option<String>,
    pub items: Vec<TranscriptItem>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TranscriptItem {
    Step { id: String, tool: String, text: Option<String>, target: Option<String>, at: f64 },
    StepEnd { id: String, at: f64 },
    /// `from`/`to` assenti: il subagente stesso.
    Message { from: Option<String>, to: Option<String>, text: String, at: f64 },
    Answer { text: String },
}

fn short(value: String) -> String {
    value.lines().next().unwrap_or_default().chars().take(MAX_TARGET_CHARS).collect()
}

fn joined_text(content: &Value) -> String {
    match content {
        Value::String(plain) => plain.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|block| block["type"] == "text")
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Destinatario di `agent://<id>`; percorsi piu' lunghi (`/model`) sono comandi, non messaggi.
fn peer_of(path: &str) -> Option<String> {
    let id = path.strip_prefix("agent://")?.split('?').next()?;
    (!id.is_empty() && !id.contains('/')).then(|| id.to_owned())
}

/// Messaggi che omp consegna dentro un turno utente: `<irc from="…" agent="Nome">testo</irc>`.
fn wrapped_messages(body: &str) -> Vec<(String, String)> {
    let mut found = Vec::new();
    let mut rest = body;
    while let Some(start) = rest.find("<irc ") {
        rest = &rest[start..];
        let (Some(open), Some(close)) = (rest.find('>'), rest.find("</irc>")) else { break };
        if open > close {
            break;
        }
        let agent = rest[..open].split("agent=\"").nth(1).and_then(|tail| tail.split('"').next());
        if let Some(agent) = agent {
            found.push((agent.to_owned(), rest[open + 1..close].trim().to_owned()));
        }
        rest = &rest[close + "</irc>".len()..];
    }
    found
}

/// Consegna con `yield`: testo, oppure dati strutturati resi leggibili.
fn delivered(args: &Value) -> Option<String> {
    let data = args.get("data").or_else(|| args.get("result")?.get("data"))?;
    match data {
        Value::Null => None,
        Value::String(plain) => Some(plain.clone()),
        other => serde_json::to_string_pretty(other).ok().map(|json| format!("```json\n{json}\n```")),
    }
}

fn instant(entry: &Value) -> f64 {
    if let Some(at) = entry["message"]["timestamp"].as_f64() {
        return at;
    }
    entry["timestamp"]
        .as_str()
        .and_then(|iso| chrono::DateTime::parse_from_rfc3339(iso).ok())
        .map_or(0.0, |at| at.timestamp_millis() as f64)
}

fn read_assistant(entry: &Value, at: f64, out: &mut SubagentTranscript) {
    let content = &entry["message"]["content"];
    let mut called = false;
    for block in content.as_array().into_iter().flatten().filter(|block| block["type"] == "toolCall") {
        called = true;
        let args = &block["arguments"];
        let Some(tool) = text(block, "name") else { continue };
        if tool == "yield" {
            out.items.extend(delivered(args).map(|text| TranscriptItem::Answer { text }));
            continue;
        }
        if tool == "write" {
            if let Some(to) = text(args, "path").as_deref().and_then(peer_of) {
                let text = text(args, "content").unwrap_or_default();
                out.items.push(TranscriptItem::Message { from: None, to: Some(to), text, at });
                continue;
            }
        }
        if tool == "todo" {
            continue;
        }
        let target = ["path", "command", "pattern", "query"].iter().find_map(|key| text(args, key)).map(short);
        let intent = text(block, "intent").or_else(|| text(args, "i"));
        out.items.push(TranscriptItem::Step { id: text(block, "id").unwrap_or_default(), tool, text: intent, target, at });
    }
    let failed = matches!(entry["message"]["stopReason"].as_str(), Some("error" | "aborted"));
    if !called && !failed {
        let answer = joined_text(content);
        if !answer.trim().is_empty() {
            out.items.push(TranscriptItem::Answer { text: answer });
        }
    }
}

fn read_entry(entry: &Value, first_user: &mut bool, out: &mut SubagentTranscript) {
    let at = instant(entry);
    match entry["type"].as_str() {
        Some("session_init") => {
            out.task = text(entry, "task").map(|task| task.trim_start_matches(TASK_PREAMBLE).trim().to_owned());
            out.context = text(entry, "context");
            out.agent = text(entry, "agent");
            out.model = text(entry, "resolvedModel").or(out.model.take());
        }
        Some("custom") if entry["customType"] == TAN_BOUNDARY => {
            // `reset`: chi aveva gia' letto un pezzo della copia lo butta.
            *out = SubagentTranscript {
                next_byte: out.next_byte,
                reset: true,
                model: out.model.take(),
                thinking_level: out.thinking_level.take(),
                ..Default::default()
            };
            *first_user = true;
        }
        Some("model_change") => out.model = text(entry, "model").or(out.model.take()),
        Some("thinking_level_change") => out.thinking_level = text(entry, "thinkingLevel"),
        Some("custom_message") => {
            let details = &entry["details"];
            match entry["customType"].as_str() {
                Some("irc:incoming") => {
                    if let (Some(from), Some(text)) = (text(details, "from"), text(details, "message")) {
                        out.items.push(TranscriptItem::Message { from: Some(from), to: None, text, at });
                    }
                }
                Some("irc:autoreply") => {
                    if let (Some(to), Some(text)) = (text(details, "to"), text(details, "body")) {
                        out.items.push(TranscriptItem::Message { from: None, to: Some(to), text, at });
                    }
                }
                _ => {}
            }
        }
        Some("message") => match entry["message"]["role"].as_str() {
            Some("assistant") => read_assistant(entry, at, out),
            Some("toolResult") => {
                if let Some(id) = text(&entry["message"], "toolCallId") {
                    out.items.push(TranscriptItem::StepEnd { id, at });
                }
            }
            Some("user") => {
                // Il primo messaggio e' l'incarico, gia' in `session_init`.
                if std::mem::take(first_user) {
                    return;
                }
                let body = joined_text(&entry["message"]["content"]);
                let wrapped = wrapped_messages(&body);
                if wrapped.is_empty() && entry["message"]["attribution"] == "user" {
                    out.items.push(TranscriptItem::Message { from: Some("user".into()), to: None, text: body, at });
                }
                for (from, text) in wrapped {
                    out.items.push(TranscriptItem::Message { from: Some(from), to: None, text, at });
                }
            }
            _ => {}
        },
        _ => {}
    }
}

/// `None` quando la trascrizione non c'e'.
pub fn read_transcript(session_file: &str, subagent_id: &str, from_byte: u64) -> Option<SubagentTranscript> {
    let mut file = File::open(transcript_path(session_file, subagent_id)?).ok()?;
    let size = file.metadata().ok()?.len();
    let reset = from_byte > size;
    let start = if reset { 0 } else { from_byte };
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    // L'ultima riga puo' essere ancora in scrittura: si riprende da li'.
    let complete = bytes.iter().rposition(|byte| *byte == b'\n').map_or(0, |end| end + 1);

    let mut out = SubagentTranscript { next_byte: start + complete as u64, reset, ..Default::default() };
    let mut first_user = start == 0;
    for line in bytes[..complete].split(|byte| *byte == b'\n') {
        if let Ok(entry) = serde_json::from_slice::<Value>(line) {
            read_entry(&entry, &mut first_user, &mut out);
        }
    }
    Some(out)
}

#[tauri::command]
pub async fn session_subagent_transcript(
    session_file: String,
    subagent_id: String,
    from_byte: u64,
) -> Result<Option<SubagentTranscript>, String> {
    tokio::task::spawn_blocking(move || read_transcript(&session_file, &subagent_id, from_byte))
        .await
        .map_err(|e| format!("session_subagent_transcript: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn reads_brief_steps_messages_and_answer_in_two_passes() {
        let dir = std::env::temp_dir().join(format!("studio-transcript-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("s")).unwrap();
        let session = dir.join("s.jsonl").to_string_lossy().into_owned();
        let path = dir.join("s/Coda.jsonl");
        let first = [
            r#"{"type":"session_init","task":"Complete assignment thoroughly:\n\n# Target\nCoda","context":"Comune","agent":"task","resolvedModel":"a/uno"}"#,
            r#"{"type":"message","message":{"role":"user","timestamp":1,"attribution":"agent","content":"Complete assignment thoroughly:"}}"#,
            r#"{"type":"message","message":{"role":"assistant","timestamp":2,"content":[{"type":"toolCall","id":"1","name":"read","arguments":{"path":"a.rs","i":"Legge a"}}]}}"#,
            r#"{"type":"message","message":{"role":"toolResult","timestamp":5,"toolCallId":"1"}}"#,
            r#"{"type":"message","message":{"role":"assistant","timestamp":6,"content":[{"type":"toolCall","id":"2","name":"write","arguments":{"path":"agent://Composer?progress","content":"Chiudo io?"}}]}}"#,
            r#"{"type":"model_change","model":"b/due"}"#,
        ]
        .join("\n");
        // Senza a capo finale l'ultima riga e' ancora in scrittura.
        std::fs::write(&path, &first).unwrap();
        let read = read_transcript(&session, "Coda", 0).unwrap();
        assert_eq!(read.task.as_deref(), Some("# Target\nCoda"));
        assert_eq!(read.context.as_deref(), Some("Comune"));
        assert_eq!(read.model.as_deref(), Some("a/uno"));
        assert_eq!(read.items.len(), 3);
        assert_eq!(read.items[2], TranscriptItem::Message { from: None, to: Some("Composer".into()), text: "Chiudo io?".into(), at: 6.0 });

        let mut file = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        let more = [
            "",
            r#"{"type":"custom_message","customType":"irc:incoming","timestamp":"1970-01-01T00:00:00.007Z","details":{"from":"Composer","message":"No"}}"#,
            r#"{"type":"message","message":{"role":"user","timestamp":8,"attribution":"agent","content":[{"type":"text","text":"[Wait interrupted by message]\n<irc from=\"parent\" agent=\"Main\">\nVai avanti\n</irc>"}]}}"#,
            r#"{"type":"message","message":{"role":"user","timestamp":9,"attribution":"user","content":"Fermati li'"}}"#,
            r#"{"type":"message","message":{"role":"assistant","timestamp":10,"stopReason":"error","content":[{"type":"text","text":"a meta'"}]}}"#,
            r#"{"type":"message","message":{"role":"assistant","timestamp":11,"stopReason":"stop","content":[{"type":"text","text":"**Fatto**"}]}}"#,
            "",
        ]
        .join("\n");
        file.write_all(more.as_bytes()).unwrap();
        let next = read_transcript(&session, "Coda", read.next_byte).unwrap();
        assert_eq!(next.model.as_deref(), Some("b/due"));
        let message = |from: &str, text: &str, at| TranscriptItem::Message { from: Some(from.into()), to: None, text: text.into(), at };
        assert_eq!(
            next.items,
            [
                message("Composer", "No", 7.0),
                message("Main", "Vai avanti", 8.0),
                message("user", "Fermati li'", 9.0),
                TranscriptItem::Answer { text: "**Fatto**".into() },
            ]
        );
        assert!(read_transcript(&session, "Coda", next.next_byte).unwrap().items.is_empty());
        assert!(read_transcript(&session, "Coda", 1 << 30).unwrap().reset);
        assert_eq!(read_transcript(&session, "../s/Coda", 0), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn tan_hides_the_inherited_conversation() {
        let dir = std::env::temp_dir().join(format!("studio-tan-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("s")).unwrap();
        let session = dir.join("s.jsonl").to_string_lossy().into_owned();
        let lines = [
            r#"{"type":"model_change","model":"a/uno"}"#,
            r#"{"type":"message","message":{"role":"user","timestamp":1,"attribution":"user","content":"della chat"}}"#,
            r#"{"type":"message","message":{"role":"assistant","timestamp":2,"content":[{"type":"toolCall","id":"1","name":"write","arguments":{"path":"chat.rs"}}]}}"#,
            r#"{"type":"message","message":{"role":"toolResult","toolName":"write","timestamp":3,"toolCallId":"1"}}"#,
            r#"{"type":"message","message":{"role":"assistant","timestamp":4,"content":[{"type":"text","text":"risposta della chat"}]}}"#,
            r#"{"type":"custom","customType":"tan-fork-boundary","data":"x"}"#,
            r#"{"type":"session_init","task":"scrivi il test"}"#,
            r#"{"type":"message","message":{"role":"user","timestamp":5,"attribution":"user","content":"scrivi il test"}}"#,
            r#"{"type":"message","message":{"role":"assistant","timestamp":6,"content":[{"type":"text","text":"fatto"}]}}"#,
            "",
        ]
        .join("\n");
        std::fs::write(dir.join("s/Prova.jsonl"), lines).unwrap();
        let read = read_transcript(&session, "Prova", 0).unwrap();
        assert_eq!(read.items, [TranscriptItem::Answer { text: "fatto".into() }]);
        assert_eq!(read.task.as_deref(), Some("scrivi il test"));
        assert_eq!(read.model.as_deref(), Some("a/uno"));
        let trace = crate::subagent_trace::read_trace(&session, "Prova", None).unwrap();
        assert!(trace.files.is_empty() && trace.last_tool.is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn structured_delivery_stays_readable() {
        assert_eq!(delivered(&serde_json::json!({"data": "ok"})).as_deref(), Some("ok"));
        assert_eq!(delivered(&serde_json::json!({"result": {"data": {"a": 1}}})).as_deref(), Some("```json\n{\n  \"a\": 1\n}\n```"));
        assert_eq!(delivered(&serde_json::json!({"error": "no"})), None);
    }
}
