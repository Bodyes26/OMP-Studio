//! Ambiente comune di ogni processo `git` avviato da Studio.
//!
//! Un solo punto decide quali variabili ereditate vanno tolte e come si
//! disattivano i prompt: prima ogni modulo costruiva il proprio `Command` e
//! alcuni ereditavano `GIT_DIR`/`GIT_WORK_TREE` dal processo padre (un hook o
//! un terminale che lancia Studio), scrivendo cosi' nel repository sbagliato.

use std::path::Path;
use std::process::Command;
use std::time::Duration;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Variabili che puntano git a un repository diverso dalla cartella di lavoro.
const REPO_OVERRIDES: [&str; 6] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
];

/// Tempo massimo per un comando locale che puo' eseguire hook (checkout,
/// worktree add, commit): un hook bloccato non deve congelare la UI.
pub const LOCAL_HOOK_TIMEOUT: Duration = Duration::from_secs(120);

/// Tempo massimo per un comando di rete avviato dall'utente.
pub const NETWORK_TIMEOUT: Duration = Duration::from_secs(180);

/// Toglie le variabili ereditate che cambierebbero repository e nasconde la
/// console su Windows. Va applicata a ogni `Command::new("git")`.
pub fn sanitize(cmd: &mut Command) -> &mut Command {
    for var in REPO_OVERRIDES {
        cmd.env_remove(var);
    }
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Variante per `tokio::process::Command`.
pub fn sanitize_async(cmd: &mut tokio::process::Command) -> &mut tokio::process::Command {
    for var in REPO_OVERRIDES {
        cmd.env_remove(var);
    }
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Comando git pulito con cartella di lavoro impostata.
pub fn command(cwd: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd);
    sanitize(&mut cmd);
    cmd
}

/// Messaggi git in inglese: alcuni esiti si riconoscono dal testo
/// (`(fetch first)`, `non-fast-forward`) e non devono dipendere dalla lingua
/// del sistema.
pub fn english(cmd: &mut Command) -> &mut Command {
    cmd.env("LC_ALL", "C").env("LANGUAGE", "C")
}

/// Nessun prompt interattivo su terminale: senza TTY git aspetterebbe per
/// sempre. Le finestre grafiche dei credential helper (GCM su Windows,
/// portachiavi su macOS) restano ammesse quando l'utente e' presente.
pub fn no_terminal_prompt(cmd: &mut Command) -> &mut Command {
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("SSH_ASKPASS_REQUIRE", "never")
        .stdin(std::process::Stdio::null())
}

/// Nessun prompt di alcun tipo: per le operazioni in background, dove una
/// finestra di credenziali comparirebbe senza che l'utente l'abbia chiesta.
pub fn no_prompt_at_all(cmd: &mut Command) -> &mut Command {
    no_terminal_prompt(cmd)
        .env("GCM_INTERACTIVE", "Never")
        .env("GIT_ASKPASS", "")
        .env("SSH_ASKPASS", "")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_removes_repository_overrides() {
        let mut cmd = command(Path::new("."));
        let removed: Vec<String> = cmd
            .get_envs()
            .filter(|(_, v)| v.is_none())
            .map(|(k, _)| k.to_string_lossy().into_owned())
            .collect();
        for var in REPO_OVERRIDES {
            assert!(removed.iter().any(|k| k == var), "{var} non rimossa");
        }
        no_prompt_at_all(&mut cmd);
        let prompt = cmd
            .get_envs()
            .find(|(k, _)| *k == "GIT_TERMINAL_PROMPT")
            .and_then(|(_, v)| v.map(|v| v.to_string_lossy().into_owned()));
        assert_eq!(prompt.as_deref(), Some("0"));
    }
}
