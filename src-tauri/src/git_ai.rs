//! Testi generati dall'assistente per i commit e per le pull request.
//!
//! Una sola chiamata effimera a `omp` (nessuna sessione, nessun tool), con un
//! timeout breve e un ripiego deterministico: se il modello non risponde la UI
//! deve comunque poter proporre un messaggio sensato, mai un errore.

use crate::directives_ops::EphemeralOutcome;
use crate::git_branches::error::{GitOpError, GitOpErrorCode};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Output;
use std::time::Duration;

/// La generazione deve restare sotto il mezzo minuto: l'utente sta guardando
/// il campo del messaggio con il cursore fermo.
const AI_TIMEOUT: Duration = Duration::from_secs(30);
/// Limite del diff mandato al modello: oltre non migliora la qualita' e fa
/// crescere il costo della chiamata.
const DIFF_LIMIT: usize = 12_000;
const STAT_LIMIT: usize = 6_000;
const GIT_TIMEOUT: Duration = Duration::from_secs(20);

// ─── Tipi del contratto ──────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageSuggestion {
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrTextSuggestion {
    pub title: String,
    pub body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageSuggestArgs {
    pub workspace_path: String,
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrTextSuggestArgs {
    pub project_path: String,
    pub branch: String,
    pub base: String,
}

// ─── Processi git ────────────────────────────────────────────────────────

fn run_git(dir: &Path, args: &[String], timeout: Duration) -> Result<Output, GitOpError> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let mut cmd = crate::git_env::command(dir);
    cmd.args(&refs);
    crate::git_env::english(&mut cmd);
    crate::git_env::no_prompt_at_all(&mut cmd);
    match crate::github::auth::capture_with_timeout(&mut cmd, timeout) {
        Ok(Some(out)) if out.status.success() => Ok(out),
        Ok(Some(out)) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Err(GitOpError::with_detail(
                GitOpErrorCode::Git,
                crate::tr!("Comando git non riuscito", "Git command failed"),
                if stderr.is_empty() { format!("git {}", refs.join(" ")) } else { stderr },
            ))
        }
        Ok(None) => Err(GitOpError::new(
            GitOpErrorCode::Timeout,
            crate::tr!(
                format!("git non ha risposto entro {} secondi", timeout.as_secs()),
                format!("git did not answer within {} seconds", timeout.as_secs())
            ),
        )),
        Err(e) => Err(GitOpError::new(
            GitOpErrorCode::Git,
            crate::tr!(format!("Avvio di git fallito: {e}"), format!("Starting git failed: {e}")),
        )),
    }
}

fn git_stdout(dir: &Path, args: &[String]) -> Result<String, GitOpError> {
    run_git(dir, args, GIT_TIMEOUT).map(|out| String::from_utf8_lossy(&out.stdout).to_string())
}

/// Esecuzione «best effort» per i dati di contorno (stat, log, untracked): un
/// repository senza HEAD o senza base non deve far fallire la generazione.
fn git_stdout_opt(dir: &Path, args: &[String]) -> Option<String> {
    run_git(dir, args, GIT_TIMEOUT)
        .ok()
        .map(|out| String::from_utf8_lossy(&out.stdout).to_string())
}

fn is_repository(dir: &Path) -> bool {
    git_stdout(dir, &["rev-parse".to_string(), "--is-inside-work-tree".to_string()])
        .map(|out| out.trim() == "true")
        .unwrap_or(false)
}

/// Radice del repository: le voci escluse arrivano dalla UI relative a li', non
/// alla sottocartella del progetto aperta in Studio.
fn repository_root(dir: &Path) -> Result<PathBuf, GitOpError> {
    let root = git_stdout(dir, &["rev-parse".to_string(), "--show-toplevel".to_string()])
        .ok()
        .map(|out| out.trim().to_string())
        .filter(|root| !root.is_empty());
    root.map(PathBuf::from).ok_or_else(|| {
        GitOpError::new(
            GitOpErrorCode::NotFound,
            crate::tr!("La cartella non e' un repository git", "The folder is not a git repository"),
        )
    })
}

fn normalized_excludes(exclude: &[String]) -> Vec<String> {
    exclude
        .iter()
        .filter_map(|path| {
            let trimmed = path.trim().replace('\\', "/");
            let trimmed = trimmed.trim_start_matches("./").trim_start_matches('/');
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        })
        .collect()
}

fn pathspecs_for(normalized: &[String]) -> Vec<String> {
    if normalized.is_empty() {
        return Vec::new();
    }
    let mut specs = vec![".".to_string()];
    for path in normalized {
        // `top`: la voce e' relativa alla radice del repository; `literal`:
        // un percorso con `*` o `[` e' un nome, non un glob.
        specs.push(format!(":(top,literal,exclude){path}"));
    }
    specs
}

fn truncate_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let mut out: String = text.chars().take(limit).collect();
    out.push_str("\n[... troncato ...]");
    out
}

// ─── Contesto per il messaggio di commit ─────────────────────────────────

struct CommitSummary {
    stat: String,
    diff: String,
    untracked: Vec<String>,
    changed_files: usize,
    subjects: Vec<String>,
}

fn collect_commit_summary(dir: &Path, exclude: &[String]) -> Result<CommitSummary, GitOpError> {
    // I diff girano dalla radice: cosi' le esclusioni relative alla radice
    // valgono anche quando il progetto aperto e' una sottocartella.
    let root = repository_root(dir)?;
    let normalized = normalized_excludes(exclude);
    let specs = pathspecs_for(&crate::git_branches::expand_rename_excludes(&root, &normalized));
    let has_head = git_stdout(&root, &["rev-parse".to_string(), "--verify".to_string(), "HEAD".to_string()])
        .map(|out| !out.trim().is_empty())
        .unwrap_or(false);

    let mut base = vec!["diff".to_string()];
    if has_head {
        base.push("HEAD".to_string());
    } else {
        // Repository senza commit: il primo commit e' l'indice.
        base.push("--cached".to_string());
    }

    let mut stat_args = base.clone();
    stat_args.push("--stat".to_string());
    let mut diff_args = base.clone();
    let mut name_args = base.clone();
    name_args.push("--name-only".to_string());
    if !specs.is_empty() {
        for args in [&mut stat_args, &mut diff_args, &mut name_args] {
            args.push("--".to_string());
            args.extend(specs.iter().cloned());
        }
    }

    let stat = git_stdout_opt(&root, &stat_args).unwrap_or_default();
    let diff = git_stdout_opt(&root, &diff_args).unwrap_or_default();
    let changed_tracked = git_stdout_opt(&root, &name_args)
        .map(|out| out.lines().filter(|line| !line.trim().is_empty()).count())
        .unwrap_or(0);

    let mut untracked_args = vec![
        "ls-files".to_string(),
        "--others".to_string(),
        "--exclude-standard".to_string(),
        "--".to_string(),
    ];
    untracked_args.extend(specs);
    let untracked: Vec<String> = git_stdout_opt(&root, &untracked_args)
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .take(200)
        .map(str::to_string)
        .collect();

    let subjects = if has_head {
        git_stdout_opt(&root, &["log".to_string(), "-20".to_string(), "--format=%s".to_string()])
            .unwrap_or_default()
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(str::to_string)
            .collect()
    } else {
        Vec::new()
    };

    Ok(CommitSummary {
        stat: truncate_chars(&stat, STAT_LIMIT),
        diff: truncate_chars(&diff, DIFF_LIMIT),
        changed_files: changed_tracked + untracked.len(),
        untracked,
        subjects,
    })
}

// ─── Contesto per la PR ──────────────────────────────────────────────────

struct PrSummary {
    subjects: Vec<String>,
    stat: String,
}

fn collect_pr_summary(dir: &Path, base: &str, branch: &str) -> Result<PrSummary, GitOpError> {
    if !is_repository(dir) {
        return Err(GitOpError::new(
            GitOpErrorCode::NotFound,
            crate::tr!("La cartella non e' un repository git", "The folder is not a git repository"),
        ));
    }
    if base.trim().is_empty() || branch.trim().is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::InvalidName,
            crate::tr!("Ramo o base mancanti", "Branch or base missing"),
        ));
    }
    let subjects = git_stdout_opt(
        dir,
        &[
            "log".to_string(),
            "--no-merges".to_string(),
            "--format=%s".to_string(),
            format!("{base}..{branch}"),
        ],
    )
    .unwrap_or_default()
    .lines()
    .map(str::trim)
    .filter(|line| !line.is_empty())
    .take(50)
    .map(str::to_string)
    .collect();

    // Tre punti = diff dal merge-base: e' cio' che la PR mostrera'.
    let stat = git_stdout_opt(
        dir,
        &["diff".to_string(), "--stat".to_string(), format!("{base}...{branch}")],
    )
    .or_else(|| {
        git_stdout_opt(dir, &["diff".to_string(), "--stat".to_string(), base.to_string(), branch.to_string()])
    })
    .unwrap_or_default();

    Ok(PrSummary { subjects, stat: truncate_chars(&stat, STAT_LIMIT) })
}

// ─── Lingua e ripieghi ───────────────────────────────────────────────────

/// Parole italiane tipiche dei messaggi di commit (verbi all'indicativo e
/// funzionali). Il confronto e' per token, non per sottostringa: «update» non
/// deve contare dentro «updatedBy».
const ITALIAN_WORDS: &[&str] = &[
    "aggiorna", "aggiornato", "aggiunge", "aggiunto", "corregge", "corretto", "rimuove", "rimosso",
    "sistema", "risolve", "modifica", "migliora", "elimina", "sposta", "crea", "creato", "evita",
    "gestisce", "porta", "rende", "sostituisce", "uniforma", "introduce", "consente", "mantiene",
    "ripristina", "adatta", "allinea", "semplifica", "estende", "riduce", "blocca", "chiude",
    "usa", "non", "di", "che", "per", "con", "gli", "delle", "dei", "nella", "sul",
    "anche", "come", "quando", "dopo", "prima", "senza", "tra", "fra", "una", "uno", "il", "lo",
];

const ENGLISH_WORDS: &[&str] = &[
    "add", "adds", "added", "fix", "fixes", "fixed", "update", "updates", "updated", "remove",
    "removes", "removed", "use", "uses", "make", "makes", "avoid", "avoids", "handle", "handles",
    "support", "supports", "improve", "improves", "ensure", "ensures", "prevent", "prevents",
    "refactor", "refactors", "rename", "renames", "move", "moves", "allow", "allows", "keep",
    "keeps", "the", "and", "for", "with", "without", "from", "this", "that", "when", "after",
    "before", "not", "into", "onto", "is", "are",
];

/// Lingua dei messaggi recenti del repository; a parita' vince la lingua della UI.
fn detect_commit_language(subjects: &[String]) -> &'static str {
    let mut italian = 0i32;
    let mut english = 0i32;
    for subject in subjects {
        for token in subject.split(|c: char| !c.is_alphanumeric()) {
            let token = token.to_lowercase();
            if token.is_empty() {
                continue;
            }
            if ITALIAN_WORDS.contains(&token.as_str()) {
                italian += 1;
            }
            if ENGLISH_WORDS.contains(&token.as_str()) {
                english += 1;
            }
        }
    }
    if italian > english {
        "it"
    } else if english > italian {
        "en"
    } else {
        crate::i18n::code()
    }
}

/// Ripiego deterministico: «Aggiorna 3 file» / «Update 3 files».
fn fallback_commit_message(lang: &str, changed_files: usize) -> String {
    let count = changed_files.max(1);
    if lang == "en" {
        if count == 1 {
            "Update 1 file".to_string()
        } else {
            format!("Update {count} files")
        }
    } else if count == 1 {
        "Aggiorna 1 file".to_string()
    } else {
        format!("Aggiorna {count} file")
    }
}

fn fallback_pr_text(lang: &str, branch: &str, summary: &PrSummary) -> PrTextSuggestion {
    let title = summary
        .subjects
        .first()
        .cloned()
        .unwrap_or_else(|| branch.to_string());
    let mut body = String::new();
    if !summary.subjects.is_empty() {
        body.push_str(if lang == "en" { "## Commits\n" } else { "## Commit\n" });
        for subject in summary.subjects.iter().take(50) {
            body.push_str(&format!("- {subject}\n"));
        }
    }
    if !summary.stat.trim().is_empty() {
        if !body.is_empty() {
            body.push('\n');
        }
        body.push_str(if lang == "en" { "## Files\n" } else { "## File\n" });
        body.push_str(summary.stat.trim());
        body.push('\n');
    }
    PrTextSuggestion { title, body: body.trim_end().to_string() }
}

// ─── Prompt e parsing ────────────────────────────────────────────────────

fn commit_system_prompt(lang: &str) -> String {
    format!(
        r#"Sei un assistente che scrive messaggi di commit per un repository git.
Ricevi il riepilogo delle modifiche che stanno per essere committate.

Regole TASSATIVE:
1. Rispondi con UNA sola riga: il messaggio di commit.
2. Stile Conventional Commits: `tipo(ambito opzionale): descrizione` con tipo tra feat, fix, refactor, docs, test, chore, perf, build, ci.
3. Descrizione in {lang}, all'imperativo, senza punto finale, massimo 72 caratteri.
4. Nessun testo introduttivo, nessuna spiegazione, nessun blocco markdown, nessuna virgoletta."#
    )
}

fn commit_context_text(summary: &CommitSummary) -> String {
    let mut context = String::new();
    if !summary.stat.trim().is_empty() {
        context.push_str("# Statistiche delle modifiche\n");
        context.push_str(summary.stat.trim());
        context.push_str("\n\n");
    }
    if !summary.untracked.is_empty() {
        context.push_str("# File nuovi non tracciati\n");
        for path in &summary.untracked {
            context.push_str(&format!("- {path}\n"));
        }
        context.push('\n');
    }
    if !summary.diff.trim().is_empty() {
        context.push_str("# Diff\n");
        context.push_str(summary.diff.trim());
        context.push('\n');
    }
    context
}

fn pr_system_prompt(lang: &str) -> String {
    format!(
        r#"Sei un assistente che scrive titolo e descrizione di una pull request.
Ricevi i commit del ramo rispetto alla base e il riepilogo delle modifiche.

Regole TASSATIVE:
1. Prima riga: il titolo, in {lang}, massimo 72 caratteri, senza virgolette e senza `#`.
2. Riga vuota.
3. Poi il corpo in markdown: cosa cambia e perche', elenco dei commit principali, eventuali note di test.
4. Nessun testo introduttivo, nessun blocco di codice che racchiuda tutto."#
    )
}

fn pr_context_text(summary: &PrSummary, branch: &str, base: &str) -> String {
    let mut context = String::new();
    context.push_str(&format!("# Ramo\n{branch} -> {base}\n\n"));
    if !summary.subjects.is_empty() {
        context.push_str("# Commit\n");
        for subject in &summary.subjects {
            context.push_str(&format!("- {subject}\n"));
        }
        context.push('\n');
    }
    if !summary.stat.trim().is_empty() {
        context.push_str("# File\n");
        context.push_str(summary.stat.trim());
        context.push('\n');
    }
    context
}

/// Prima riga utile della risposta, senza code fence e virgolette.
fn clean_commit_message(raw: &str) -> Option<String> {
    // Le righe di apertura/chiusura di un blocco markdown non sono il messaggio.
    let line = raw
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("```"))?;
    let message = line.trim();
    let message = message.strip_prefix("git commit -m ").unwrap_or(message).trim();
    let message = message.trim_matches(|c: char| matches!(c, '`' | '"' | '\'' | '“' | '”' | '«' | '»')).trim();
    if message.is_empty() {
        return None;
    }
    Some(message.chars().take(200).collect())
}

/// Titolo alla prima riga, corpo al resto; le righe di code fence vengono tolte.
fn parse_pr_text(raw: &str) -> Option<PrTextSuggestion> {
    let cleaned: String = raw
        .lines()
        .filter(|line| !line.trim_start().starts_with("```"))
        .collect::<Vec<_>>()
        .join("\n");
    let mut lines = cleaned.lines();
    let title_line = lines.find(|line| !line.trim().is_empty())?.trim();
    let title = title_line
        .trim_start_matches('#')
        .trim()
        .trim_matches(|c: char| matches!(c, '`' | '"' | '\'' | '“' | '”' | '«' | '»'))
        .trim()
        .to_string();
    if title.is_empty() {
        return None;
    }
    let body = lines.collect::<Vec<_>>().join("\n").trim().to_string();
    Some(PrTextSuggestion { title, body })
}

// ─── Comandi ─────────────────────────────────────────────────────────────

fn blocking_error(error: tokio::task::JoinError) -> GitOpError {
    GitOpError::new(
        GitOpErrorCode::Git,
        crate::tr!(
            format!("Attivita' in background interrotta: {error}"),
            format!("Background activity interrupted: {error}")
        ),
    )
}

async fn assistant_message(system: String, context: String, project: PathBuf) -> Option<String> {
    // FREE-021: se l'utente ha spostato i lavori in background sui modelli
    // gratuiti, il testo nasce da `@free-auto`; il percorso serve alla
    // sovrapposizione del progetto escluso (FREE-023).
    let model = crate::directives_ops::resolve_assistant_model_for(Some(&project), None).await;
    let user = "Genera il testo rispettando rigorosamente le regole indicate.";
    let spawned = tokio::task::spawn_blocking(move || {
        crate::directives_ops::run_ephemeral_omp_in_project(
            Some(&project),
            &system,
            Some(&context),
            user,
            model.as_deref(),
            AI_TIMEOUT,
            None,
        )
    })
    .await;
    match spawned {
        Ok(Ok(EphemeralOutcome::Ok(text))) => Some(text),
        _ => None,
    }
}

#[tauri::command]
pub async fn git_commit_message_suggest(
    args: CommitMessageSuggestArgs,
) -> Result<CommitMessageSuggestion, GitOpError> {
    let dir = PathBuf::from(args.workspace_path.trim());
    if !dir.exists() {
        return Err(GitOpError::new(
            GitOpErrorCode::NotFound,
            crate::tr!(
                format!("Percorso '{}' non trovato", args.workspace_path),
                format!("Path '{}' not found", args.workspace_path)
            ),
        ));
    }
    let exclude = args.exclude;
    let project = dir.clone();
    let summary = tokio::task::spawn_blocking(move || collect_commit_summary(&dir, &exclude))
        .await
        .map_err(blocking_error)??;

    if summary.changed_files == 0 && summary.diff.trim().is_empty() && summary.untracked.is_empty() {
        return Err(GitOpError::new(
            GitOpErrorCode::NothingToCommit,
            crate::tr!("Non ci sono modifiche da committare", "There are no changes to commit"),
        ));
    }

    let lang = detect_commit_language(&summary.subjects);
    let fallback = fallback_commit_message(lang, summary.changed_files);
    let system = commit_system_prompt(lang);
    let context = commit_context_text(&summary);

    let message = match assistant_message(system, context, project).await {
        Some(raw) => clean_commit_message(&raw).unwrap_or(fallback),
        None => fallback,
    };
    Ok(CommitMessageSuggestion { message })
}

#[tauri::command]
pub async fn pr_text_suggest(args: PrTextSuggestArgs) -> Result<PrTextSuggestion, GitOpError> {
    let dir = PathBuf::from(args.project_path.trim());
    if !dir.exists() {
        return Err(GitOpError::new(
            GitOpErrorCode::NotFound,
            crate::tr!(
                format!("Percorso '{}' non trovato", args.project_path),
                format!("Path '{}' not found", args.project_path)
            ),
        ));
    }
    let branch = args.branch.trim().to_string();
    let base = args.base.trim().to_string();
    let dir_for_git = dir.clone();
    let branch_for_git = branch.clone();
    let base_for_git = base.clone();
    let summary = tokio::task::spawn_blocking(move || {
        collect_pr_summary(&dir_for_git, &base_for_git, &branch_for_git)
    })
    .await
    .map_err(blocking_error)??;

    let lang = detect_commit_language(&summary.subjects);
    let fallback = fallback_pr_text(lang, &branch, &summary);
    let system = pr_system_prompt(lang);
    let context = pr_context_text(&summary, &branch, &base);

    let suggestion = match assistant_message(system, context, dir.clone()).await {
        Some(raw) => {
            let mut text = parse_pr_text(&raw).unwrap_or_else(|| fallback.clone());
            if text.body.trim().is_empty() {
                text.body = fallback.body;
            }
            text
        }
        None => fallback,
    };
    Ok(suggestion)
}

// ─── Test ────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    fn subjects(lines: &[&str]) -> Vec<String> {
        lines.iter().map(|line| line.to_string()).collect()
    }

    #[test]
    fn lingua_italiana_dai_messaggi_recenti() {
        let recent = subjects(&[
            "Aggiorna la barra dei rami",
            "Corregge il calcolo del merge base",
            "Rimuove il vecchio pannello",
            "Sistema il filtro di ricerca",
        ]);
        assert_eq!(detect_commit_language(&recent), "it");
    }

    #[test]
    fn lingua_inglese_dai_messaggi_recenti() {
        let recent = subjects(&[
            "Update the branch bar",
            "Fix the merge base computation",
            "Remove the old panel",
            "Improve the search filter",
        ]);
        assert_eq!(detect_commit_language(&recent), "en");
    }

    #[test]
    fn ripiego_messaggio_commit_nella_lingua_dei_commit() {
        assert_eq!(fallback_commit_message("it", 3), "Aggiorna 3 file");
        assert_eq!(fallback_commit_message("it", 1), "Aggiorna 1 file");
        assert_eq!(fallback_commit_message("en", 3), "Update 3 files");
        assert_eq!(fallback_commit_message("en", 0), "Update 1 file");
    }

    #[test]
    fn messaggio_del_modello_ripulito() {
        assert_eq!(clean_commit_message("feat(ui): barra rami"), Some("feat(ui): barra rami".into()));
        assert_eq!(
            clean_commit_message("```\nfix: evita il crash\n```"),
            Some("fix: evita il crash".into())
        );
        assert_eq!(clean_commit_message("\"chore: aggiorna deps\"\n"), Some("chore: aggiorna deps".into()));
        assert_eq!(clean_commit_message("   \n"), None);
    }

    #[test]
    fn titolo_e_corpo_della_pr_dalla_risposta() {
        let raw = "Aggiunge il login AD\n\n## Cosa cambia\n- nuovo provider\n- test\n";
        let text = parse_pr_text(raw).unwrap();
        assert_eq!(text.title, "Aggiunge il login AD");
        assert!(text.body.starts_with("## Cosa cambia"));
        assert_eq!(parse_pr_text("   "), None);
    }

    #[test]
    fn ripiego_pr_con_commit_e_stat() {
        let summary = PrSummary {
            subjects: subjects(&["Aggiunge il login", "Corregge i test"]),
            stat: " 2 file changed, 10 insertions(+)".to_string(),
        };
        let text = fallback_pr_text("it", "feature/login", &summary);
        assert_eq!(text.title, "Aggiunge il login");
        assert!(text.body.contains("- Corregge i test"));
        assert!(text.body.contains("## File"));
    }

    #[test]
    fn ripiego_pr_senza_commit_usa_il_ramo() {
        let summary = PrSummary { subjects: Vec::new(), stat: String::new() };
        let text = fallback_pr_text("en", "feature/login", &summary);
        assert_eq!(text.title, "feature/login");
        assert_eq!(text.body, "");
    }

    #[test]
    fn esclusioni_relative_alla_radice_del_repository() {
        let specs = pathspecs_for(&normalized_excludes(&[
            "src/generated".to_string(),
            "/docs/x".to_string(),
            "  ".to_string(),
        ]));
        assert_eq!(
            specs,
            vec![
                ".".to_string(),
                ":(top,literal,exclude)src/generated".to_string(),
                ":(top,literal,exclude)docs/x".to_string(),
            ]
        );
        assert!(pathspecs_for(&normalized_excludes(&[])).is_empty());
    }

    #[test]
    fn suggerimento_esclude_entrambi_i_percorsi_di_una_rinomina() {
        let root = std::env::temp_dir().join(format!(
            "omp-studio-git-ai-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).expect("cartella");
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(&root)
                .args([
                    "-c",
                    "user.name=OMP Studio Test",
                    "-c",
                    "user.email=studio-test@example.invalid",
                    "-c",
                    "commit.gpgsign=false",
                ])
                .args(args)
                .output()
                .expect("git");
            assert!(
                output.status.success(),
                "git {:?}: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q", "-b", "main"]);
        std::fs::write(root.join("a.txt"), "segreto-uno\nsegreto-due\n").expect("a.txt");
        std::fs::write(root.join("z.txt"), "z\n").expect("z.txt");
        git(&["add", "."]);
        git(&["commit", "-qm", "base"]);
        git(&["mv", "a.txt", "b.txt"]);
        std::fs::write(root.join("z.txt"), "z cambiato\n").expect("z.txt");

        let summary = collect_commit_summary(&root, &["b.txt".to_string()]).expect("summary");
        assert!(
            !summary.diff.contains("segreto-uno"),
            "il diff non deve contenere il file escluso: {}",
            summary.diff
        );
        assert!(!summary.stat.contains("a.txt"));
        assert!(summary.diff.contains("z cambiato"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn diff_troncato_per_caratteri() {
        let text = truncate_chars("àèìòù", 3);
        assert!(text.starts_with("àèì"));
        assert!(text.contains("troncato"));
        assert_eq!(truncate_chars("breve", 10), "breve");
    }
}
