//! Prova di un modello gratuito con una sola chiamata reale (FREE-003, FREE-012).
//!
//! Passa da omp, che conosce credenziali, OAuth e adattamenti di ogni provider
//! (SAL-006). Il modello deve leggere con lo strumento `read` un file che contiene
//! una parola casuale: se la risposta la riporta, lo strumento ha funzionato.

use super::classify::{classify_failure, ProbeOutcome};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

pub const PROBE_TIMEOUT: Duration = Duration::from_secs(90);
const DETAIL_MAX_CHARS: usize = 600;

/// Senza questi due interruttori omp, su errore, passerebbe alla catena di riserva
/// del ruolo `default`, cioe' a modelli a pagamento.
const OVERLAY: &str = "retry:\n  enabled: false\n  modelFallback: false\n";
const PROBE_FILE: &str = "probe.txt";
const SYSTEM_PROMPT: &str = "You are a connectivity probe. Follow the instruction exactly.";
const USER_PROMPT: &str =
    "Use the read tool to open probe.txt in the current directory, then reply with only its content.";

struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn prepare(dir: &Path, nonce: &str) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(PROBE_FILE), nonce)?;
    let overlay = dir.join("overlay.yml");
    std::fs::write(&overlay, OVERLAY)?;
    Ok(overlay)
}

/// Toglie dal testo di omp l'avanzamento, gli avvisi MCP, i riferimenti ai log e gli
/// estratti di sorgente delle eccezioni (`485 | …`), che sembrerebbero stati HTTP.
pub(crate) fn clean_output(text: &str) -> String {
    let kept: Vec<&str> = text
        .lines()
        .map(str::trim_end)
        .filter(|line| {
            let trimmed = line.trim_start();
            !trimmed.is_empty()
                && trimmed != "Working..."
                && !trimmed.contains("MCP server")
                && !trimmed.starts_with("raw-http-request=")
                && !trimmed.starts_with("at ")
                && !trimmed
                    .split_once(" |")
                    .is_some_and(|(head, _)| head.chars().all(|c| c.is_ascii_digit()))
                && !trimmed.chars().all(|c| c == '^' || c.is_whitespace())
        })
        .collect();
    let joined = kept.join("\n");
    match joined.char_indices().nth(DETAIL_MAX_CHARS) {
        Some((cut, _)) => format!("{}…", &joined[..cut]),
        None => joined,
    }
}

pub(crate) fn outcome_from_output(
    success: bool,
    stdout: &str,
    stderr: &str,
    nonce: &str,
) -> (ProbeOutcome, String) {
    if success {
        if stdout.contains(nonce) {
            return (ProbeOutcome::Ok, String::new());
        }
        return (ProbeOutcome::ToolsBroken, clean_output(stdout));
    }
    let detail = clean_output(&format!("{stderr}\n{stdout}"));
    (classify_failure(&detail), detail)
}

pub async fn probe(selector: &str) -> (ProbeOutcome, String) {
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let dir = TempDir(std::env::temp_dir().join(format!("omp-studio-free-probe-{nonce}")));
    let overlay = match prepare(&dir.0, &nonce) {
        Ok(path) => path,
        Err(error) => return (ProbeOutcome::Unknown, error.to_string()),
    };

    let mut cmd = tokio::process::Command::new(crate::omp_ops::get_omp_binary());
    cmd.args([
        "-p",
        "--no-session",
        "--no-tools",
        "--tools",
        "read",
        "--no-skills",
        "--no-rules",
        "--no-title",
        "--no-context-files",
        "--no-extensions",
        "--no-lsp",
        "--no-judge",
        "--no-spotlight",
        "--no-prewalk",
        "--thinking",
        "low",
        "--system-prompt",
        SYSTEM_PROMPT,
    ])
    .arg("--config")
    .arg(&overlay)
    .arg("--model")
    .arg(selector)
    .arg(USER_PROMPT)
    .current_dir(&dir.0)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let child = match cmd.spawn() {
        Ok(child) => child,
        Err(error) => return (ProbeOutcome::Unknown, error.to_string()),
    };
    match tokio::time::timeout(PROBE_TIMEOUT, child.wait_with_output()).await {
        Err(_) => (ProbeOutcome::TimedOut, String::new()),
        Ok(Err(error)) => (ProbeOutcome::Unknown, error.to_string()),
        Ok(Ok(output)) => outcome_from_output(
            output.status.success(),
            &String::from_utf8_lossy(&output.stdout),
            &String::from_utf8_lossy(&output.stderr),
            &nonce,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn la_parola_letta_prova_lo_strumento() {
        assert_eq!(
            outcome_from_output(true, "abc123\n", "Working...\n", "abc123").0,
            ProbeOutcome::Ok
        );
        assert_eq!(
            outcome_from_output(true, "Non posso leggere file.", "", "abc123").0,
            ProbeOutcome::ToolsBroken
        );
    }

    #[test]
    fn gli_estratti_di_sorgente_non_diventano_stati_http() {
        let stderr = "Warning: MCP server \"cloudflare-builds\" failed to connect: HTTP 401\n485 |           return false;\n14486 |         throw new Br(`No API key found for ${k.provider}.\n                            ^\nerror: No API key found for kilo.\n\nUse /login, set an API key environment variable, or create /Users/x/.omp/agent/agent.db\n      at #Os (/$bunfs/root/chunks/packages/coding-agent/src/cli.js:14486:21)\n";
        let (outcome, detail) = outcome_from_output(false, "", stderr, "abc123");
        assert_eq!(outcome, ProbeOutcome::Unconfigured);
        assert!(
            detail.starts_with("error: No API key found for kilo."),
            "{detail}"
        );
        assert!(!detail.contains("MCP"));
    }
}
