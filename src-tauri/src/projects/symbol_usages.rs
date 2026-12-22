//! Usi di un nome nel testo del progetto (EDC-004, EDC-005).
//!
//! Parola intera, nessuna semantica: un omonimo compare come gli altri. Una
//! ricerca interrotta e' un errore, mai un elenco vuoto: chi legge zero usi
//! deve poter credere che la ricerca sia arrivata in fondo.

use super::{
    canonical_project_base, is_excluded_search_dir, is_git_worktree, is_valid_text_file,
    path_has_excluded_component,
};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};
use tauri::command;

const MAX_NAMES: usize = 60;
const MAX_USAGES_PER_NAME: usize = 500;
const MAX_TEXT_CHARS: usize = 300;
const DEADLINE: Duration = Duration::from_secs(15);

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct SymbolUsage {
    pub name: String,
    pub path: String,
    pub line: usize,
    pub text: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct SymbolUsages {
    pub usages: Vec<SymbolUsage>,
    /// Nomi con altri risultati oltre il tetto.
    pub truncated: Vec<String>,
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// `$` non conta come parola: `$conteggio` in Svelte e' un uso di `conteggio`.
fn contains_word(line: &str, name: &str) -> bool {
    line.match_indices(name).any(|(at, _)| {
        !line[..at].chars().next_back().is_some_and(is_word)
            && !line[at + name.len()..].chars().next().is_some_and(is_word)
    })
}

struct Collector<'a> {
    names: &'a [String],
    counts: HashMap<&'a str, usize>,
    found: SymbolUsages,
}

impl<'a> Collector<'a> {
    fn new(names: &'a [String]) -> Self {
        Self {
            names,
            counts: HashMap::new(),
            found: SymbolUsages::default(),
        }
    }

    fn add(&mut self, path: &str, line: usize, text: &str) {
        for name in self.names {
            if !contains_word(text, name) {
                continue;
            }
            let count = self.counts.entry(name).or_default();
            *count += 1;
            if *count <= MAX_USAGES_PER_NAME {
                self.found.usages.push(SymbolUsage {
                    name: name.clone(),
                    path: path.to_string(),
                    line,
                    text: text.trim_end().chars().take(MAX_TEXT_CHARS).collect(),
                });
            } else if *count == MAX_USAGES_PER_NAME + 1 {
                self.found.truncated.push(name.clone());
            }
        }
    }

    fn finish(mut self) -> SymbolUsages {
        self.found
            .usages
            .sort_by(|a, b| a.path.cmp(&b.path).then(a.line.cmp(&b.line)));
        self.found
    }
}

fn interrupted() -> String {
    crate::tr!(
        "La ricerca nel progetto non è arrivata in fondo.".to_string(),
        "The project search did not finish.".to_string()
    )
}

/// Righe `percorso NUL numero sep testo`: con `-z` i percorsi restano grezzi.
fn collect_git_output(output: &[u8], collector: &mut Collector) {
    for record in output.split(|byte| *byte == b'\n') {
        let Some(nul) = record.iter().position(|byte| *byte == 0) else {
            continue;
        };
        let path = String::from_utf8_lossy(&record[..nul]).replace('\\', "/");
        let rest = &record[nul + 1..];
        let digits = rest.iter().take_while(|byte| byte.is_ascii_digit()).count();
        let Ok(line) = String::from_utf8_lossy(&rest[..digits]).parse::<usize>() else {
            continue;
        };
        if path_has_excluded_component(Path::new(&path)) || digits >= rest.len() {
            continue;
        }
        collector.add(&path, line, &String::from_utf8_lossy(&rest[digits + 1..]));
    }
}

async fn search_git(base: &Path, names: &[String], deadline: Duration) -> Result<SymbolUsages, String> {
    let mut cmd = tokio::process::Command::new("git");
    cmd.current_dir(base);
    cmd.args(["-c", "grep.fullName=false", "grep", "--untracked", "-I", "-n", "-z"]);
    cmd.args(["--no-column", "--no-heading", "--no-break", "--no-color"]);
    cmd.args(["--fixed-strings", "--word-regexp"]);
    for name in names {
        cmd.args(["-e", name]);
    }
    crate::git_env::sanitize_async(&mut cmd);
    cmd.kill_on_drop(true);
    let output = tokio::time::timeout(deadline, cmd.output())
        .await
        .map_err(|_| interrupted())?
        .map_err(|error| error.to_string())?;
    // 1 = nessun risultato; oltre, l'elenco non e' affidabile.
    if !matches!(output.status.code(), Some(0 | 1)) {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let mut collector = Collector::new(names);
    collect_git_output(&output.stdout, &mut collector);
    Ok(collector.finish())
}

fn search_folder(base: &Path, names: &[String], deadline: Duration) -> Result<SymbolUsages, String> {
    let started = Instant::now();
    let mut collector = Collector::new(names);
    let mut stack = vec![(base.to_path_buf(), String::new())];
    while let Some((dir, rel)) = stack.pop() {
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            if started.elapsed() >= deadline {
                return Err(interrupted());
            }
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
            if kind.is_dir() {
                if !is_excluded_search_dir(&name) {
                    stack.push((entry.path(), path));
                }
            } else if kind.is_file() {
                if let Some((_, text)) = is_valid_text_file(&entry.path(), base) {
                    for (index, line) in text.lines().enumerate() {
                        collector.add(&path, index + 1, line);
                    }
                }
            }
        }
    }
    Ok(collector.finish())
}

#[command]
pub async fn project_symbol_usages(project_path: String, names: Vec<String>) -> Result<SymbolUsages, String> {
    let valid = |name: &String| (2..=120).contains(&name.chars().count()) && !name.chars().any(|c| c.is_whitespace() || c.is_control());
    if names.is_empty() || names.len() > MAX_NAMES || !names.iter().all(valid) {
        return Err(crate::tr!(
            "Nome da cercare non valido.".to_string(),
            "Invalid name to search for.".to_string()
        ));
    }
    let base = canonical_project_base(&project_path)?;
    if is_git_worktree(&base, Duration::from_secs(5)).await {
        return search_git(&base, &names, DEADLINE).await;
    }
    tokio::task::spawn_blocking(move || search_folder(&base, &names, DEADLINE))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(label: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("omp-usages-{label}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules/x")).unwrap();
        fs::write(root.join("src/a.ts"), "export function carica() {}\nconst ricarica = carica;\n").unwrap();
        fs::write(root.join("src/è b.ts"), "await import('./a').then((m) => m.carica());\n$carica;\n").unwrap();
        fs::write(root.join("node_modules/x/i.js"), "carica();\n").unwrap();
        root
    }

    fn places(found: &SymbolUsages) -> Vec<(&str, usize)> {
        found.usages.iter().map(|u| (u.path.as_str(), u.line)).collect()
    }

    async fn run(root: &Path, names: &[&str]) -> Result<SymbolUsages, String> {
        project_symbol_usages(root.to_string_lossy().into_owned(), names.iter().map(|n| n.to_string()).collect()).await
    }

    const EXPECTED: [(&str, usize); 4] = [("src/a.ts", 1), ("src/a.ts", 2), ("src/è b.ts", 1), ("src/è b.ts", 2)];

    #[tokio::test]
    async fn whole_words_with_and_without_git() {
        let root = folder("words");
        assert_eq!(places(&run(&root, &["carica"]).await.unwrap()), EXPECTED);
        // File non tracciati compresi: il lavoro dell'agente non e' ancora in un commit.
        assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(&root).status().unwrap().success());
        assert_eq!(places(&run(&root, &["carica"]).await.unwrap()), EXPECTED);
        assert_eq!(run(&root, &["ricarica", "assente"]).await.unwrap().usages.len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn reports_names_over_the_cap_and_rejects_bad_ones() {
        let root = folder("cap");
        fs::write(root.join("src/c.ts"), "tanti;\n".repeat(MAX_USAGES_PER_NAME + 5)).unwrap();
        let found = run(&root, &["tanti"]).await.unwrap();
        assert_eq!(found.usages.len(), MAX_USAGES_PER_NAME);
        assert_eq!(found.truncated, ["tanti"]);
        assert!(run(&root, &["due parole"]).await.is_err());
        assert!(run(&root, &[]).await.is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_interrupted_search_is_an_error() {
        let root = folder("stop");
        assert!(search_folder(&root, &["carica".to_string()], Duration::ZERO).is_err());
        let _ = fs::remove_dir_all(root);
    }
}
