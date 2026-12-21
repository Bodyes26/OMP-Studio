//! R-MI-99: al peer arrivano solo sistema e versioni. Il comando che restituisce
//! percorsi e' distinto e solo locale: non si affida a un flag del chiamante.
use serde::Serialize;
use std::{path::PathBuf, process::Command, time::Duration};

#[derive(Serialize)]
pub(crate) struct Tool {
    name: &'static str,
    found: bool,
    version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<PathBuf>,
}

#[derive(Serialize)]
pub(crate) struct Environment {
    os: &'static str,
    studio: &'static str,
    tools: Vec<Tool>,
}

// Mai riportare il resto dell'output, nemmeno negli errori: puo' contenere
// percorsi utente, diagnostica del runtime o variabili d'ambiente.
fn version(text: &str) -> Option<String> {
    text.split_ascii_whitespace().find_map(|word| {
        let token = word.trim_start_matches('v').split(['-', '+']).next()?;
        let mut parts = token.split('.');
        let valid = |s: &str| !s.is_empty() && s.len() <= 9 && s.bytes().all(|b| b.is_ascii_digit());
        if !valid(parts.next()?) || !valid(parts.next()?) || !parts.all(valid) || token.len() > 32 {
            return None;
        }
        Some(token.to_owned())
    })
}

fn probe(name: &'static str, local: bool) -> Tool {
    let path = if name == "omp" {
        let binary = PathBuf::from(crate::omp_ops::get_omp_binary());
        if binary.is_absolute() { Some(binary) } else { crate::path_lookup::which("omp") }
    } else {
        crate::path_lookup::which(name)
    };
    let detected = path.as_deref().and_then(|binary| {
        if name == "omp" {
            return version(&crate::setup::read_omp_version(binary)?);
        }
        // Non eseguire wrapper di shell o risolvere percorsi relativi alla copia del progetto.
        if !binary.is_absolute() { return None; }
        #[cfg(windows)]
        if !binary.extension()?.eq_ignore_ascii_case("exe")
            || binary.parent()?.file_name()?.eq_ignore_ascii_case("WindowsApps")
        {
            return None;
        }
        let mut cmd = Command::new(binary);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.arg(if name == "msbuild" { "-version" } else { "--version" })
            .current_dir(binary.parent()?)
            .env_remove("NODE_OPTIONS")
            .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1");
        let output = crate::omp_ops::omp_capture_with_timeout(cmd, Duration::from_secs(3)).ok()?;
        if !output.status.success() { return None; }
        version(&String::from_utf8_lossy(&output.stdout))
    });
    Tool { name, found: path.is_some(), version: detected, path: if local { path } else { None } }
}

async fn inspect(local: bool) -> Result<Environment, String> {
    // Un confronto gia' in corso non deve moltiplicare i processi a ogni richiesta.
    static SLOT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let _slot = SLOT.try_acquire().map_err(|_| "Probe already running")?;
    let mut jobs = tokio::task::JoinSet::new();
    for name in ["omp", "git", "node", "bun", "cargo", "dotnet", "msbuild", "python3"] {
        jobs.spawn_blocking(move || probe(name, local));
    }
    let mut tools = Vec::with_capacity(jobs.len());
    while let Some(tool) = jobs.join_next().await {
        tools.push(tool.map_err(|_| "Probe failed")?);
    }
    tools.sort_unstable_by_key(|tool| tool.name);
    Ok(Environment { os: std::env::consts::OS, studio: env!("CARGO_PKG_VERSION"), tools })
}

#[tauri::command]
pub(crate) async fn workstation_versions() -> Result<Environment, String> {
    inspect(false).await
}

#[tauri::command]
pub(crate) async fn workstation_local_report() -> Result<Environment, String> {
    inspect(true).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_paths_and_build_metadata() {
        assert_eq!(version("v22.1.0+private /Users/name").as_deref(), Some("22.1.0"));
        assert_eq!(version("git version 2.45.0 (Apple Git-151)").as_deref(), Some("2.45.0"));
        assert_eq!(version("/Users/name/.tools/3.2 token=1.2"), None);
    }

}
