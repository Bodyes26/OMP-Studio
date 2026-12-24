//! Errore tipizzato dei comandi Git per ramo.
//!
//! La UI decide cosa fare in base al `code` (fallback worktree su `dirty`,
//! offerta «Scarica e pubblica» su `rejected_non_ff`, scelta delle credenziali
//! su `auth`): un errore generico costringerebbe a leggere il testo, che e'
//! localizzato e non affidabile.

use std::fmt;
use std::process::Output;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitOpErrorCode {
    Dirty,
    /// Il checkout del ramo contiene file ignorati che la rimozione cancellerebbe.
    IgnoredFiles,
    OperationInProgress,
    BusyProcess,
    CheckedOutElsewhere,
    Locked,
    Unborn,
    NotFound,
    InvalidName,
    AlreadyExists,
    Protected,
    NotMerged,
    NothingToCommit,
    HookFailed,
    IndexLocked,
    NoUpstream,
    NoRemote,
    Auth,
    Network,
    Timeout,
    Conflict,
    Diverged,
    Rejected,
    Unsupported,
    Git,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOpError {
    pub code: GitOpErrorCode,
    pub message: String,
    #[serde(default)]
    pub detail: Option<String>,
}

impl GitOpError {
    pub fn new(code: GitOpErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            detail: None,
        }
    }

    pub fn with_detail(
        code: GitOpErrorCode,
        message: impl Into<String>,
        detail: impl Into<String>,
    ) -> Self {
        let detail = detail.into();
        Self {
            code,
            message: message.into(),
            detail: if detail.trim().is_empty() {
                None
            } else {
                Some(detail)
            },
        }
    }

    /// Errore git generico con stdout/stderr nel dettaglio.
    pub fn output(message: impl Into<String>, output: &Output) -> Self {
        Self::with_detail(GitOpErrorCode::Git, message, output_detail(output))
    }

    pub fn timeout(message: impl Into<String>) -> Self {
        Self::new(GitOpErrorCode::Timeout, message)
    }

    /// git non avviabile (binario assente, permessi): non e' un errore del repo.
    pub fn spawn(error: &std::io::Error) -> Self {
        Self::with_detail(
            GitOpErrorCode::Git,
            crate::tr!("Git non e' disponibile", "Git is not available"),
            error.to_string(),
        )
    }

    pub fn index_locked() -> Self {
        Self::new(
            GitOpErrorCode::IndexLocked,
            crate::tr!(
                "L'indice Git e' occupato da un'altra operazione",
                "The Git index is locked by another operation"
            ),
        )
    }

    /// Riconosce credenziali mancanti o rifiutate, cosi' la UI apre l'accesso
    /// invece di mostrare un errore di rete indistinguibile.
    pub fn auth(detail: impl Into<String>) -> Self {
        Self::with_detail(
            GitOpErrorCode::Auth,
            crate::tr!(
                "Il remote ha rifiutato le credenziali",
                "The remote rejected the credentials"
            ),
            detail,
        )
    }

    pub fn network(detail: impl Into<String>) -> Self {
        Self::with_detail(
            GitOpErrorCode::Network,
            crate::tr!(
                "Il remote non e' raggiungibile",
                "The remote cannot be reached"
            ),
            detail,
        )
    }
}

impl fmt::Display for GitOpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.detail {
            Some(detail) => write!(f, "{}: {}", self.message, detail),
            None => write!(f, "{}", self.message),
        }
    }
}

pub fn output_detail(output: &Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut text = stderr.trim().to_string();
    if !stdout.trim().is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(stdout.trim());
    }
    text
}

/// Testo git in minuscolo: i riconoscimenti non devono dipendere dalla lingua
/// (i comandi impostano comunque `LC_ALL=C`).
pub fn looks_like_index_lock(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("index.lock") || lower.contains("unable to create") && lower.contains(".lock")
}

pub fn looks_like_hook_failure(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("hook")
}

pub fn looks_like_overwrite_refusal(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("would be overwritten")
        || lower.contains("untracked working tree files")
        || lower.contains("local changes")
        || lower.contains("please commit your changes or stash them")
        || lower.contains("would be lost")
}

pub fn looks_like_auth(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("authentication failed")
        || lower.contains("could not read username")
        || lower.contains("could not read password")
        || lower.contains("permission denied (publickey)")
        || lower.contains("terminal prompts disabled")
        || lower.contains("http 401")
        || lower.contains("http 403")
        || lower.contains("returned error: 401")
        || lower.contains("returned error: 403")
        || lower.contains("invalid username or password")
        || lower.contains("access denied")
}

pub fn looks_like_network(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("could not resolve host")
        || lower.contains("unable to access")
        || lower.contains("connection refused")
        || lower.contains("connection timed out")
        || lower.contains("network is unreachable")
        || lower.contains("early eof")
        || lower.contains("rpc failed")
        || lower.contains("remote end hung up")
        || lower.contains("timed out")
        || lower.contains("no route to host")
        || lower.contains("failed to connect")
}

/// Traduce un fallimento di rete nel codice giusto; `None` se non e' di rete.
pub fn network_error(output: &Output) -> Option<GitOpError> {
    let detail = output_detail(output);
    if looks_like_auth(&detail) {
        return Some(GitOpError::auth(detail));
    }
    if looks_like_network(&detail) {
        return Some(GitOpError::network(detail));
    }
    None
}
