//! CMP-083: seleziona gli estratti sulla macchina del progetto. Né i file
//! interi né il transcript (strumenti, immagini, ragionamento) passano sul link.
use crate::{omp_ops, projects, session_index};
use regex::{Regex, RegexSet, RegexSetBuilder};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, path::Path, sync::LazyLock, time::{Duration, Instant}};

const INSTRUCTIONS: &[&str] = &["AGENTS.md", "CLAUDE.md"];
const MAX_FILE: u64 = 1024 * 1024;
const MAX_SOURCES: usize = 16;

#[derive(Deserialize)]
pub struct References {
    files: Vec<String>,
    sessions: Vec<String>,
}

#[derive(Serialize)]
pub struct Source {
    kind: &'static str,
    label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    excerpt: String,
    revision: String,
    #[serde(skip)]
    score: usize,
}

static PRIVATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
    r#"(?ix)
    (?:password|passwd|passphrase|pwd|token|secret|api[-_\x20]?key|private[-_\x20]?key|
       authorization|cookie|credentials?|access[-_\x20]?key|chiave\s+api|contraseña|parola\s+d'ordine)
       [\s"']* (?:[:=]|\bis\b|è|\s+\S+)
    | bearer\s+ | (?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|glpat-|eyJ)[\w.-]{8,}
    | -----BEGIN | ://[^/\s]+@ | \$\$SEC\d+ | <SEC\b | [a-zA-Z0-9+/=_-]{36,} "#
).unwrap());
static CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
    r"(?i)\.(?:[cm]?[jt]sx?|svelte|vue|astro|rs|go|py|rb|php|swift|java|kt|scala|cs|fs|dart|c|h|cc|cpp|hpp|m|mm|sql|html|scss|css|less|sh|lua|ex|exs|zig|md|markdown|rst|txt|toml|json|ya?ml)$"
).unwrap());
static DECISION: LazyLock<Regex> = LazyLock::new(|| Regex::new(
    r"(?i)(?:decision|(?:^|/)adrs?/|requisit|requirement|specifications?/)"
).unwrap());
static DEFINITION: LazyLock<Regex> = LazyLock::new(|| Regex::new(
    r"\b(?:fn|func|function|def|class|type|interface|enum|trait|struct|const|let|var|pub|export)\s"
).unwrap());

fn allowed(rel: &str) -> bool {
    if rel.len() > 512 || rel.contains([':', '\\']) || rel.chars().any(char::is_control)
        || !CODE.is_match(rel) || PRIVATE.is_match(rel) { return false; }
    let lower = rel.to_ascii_lowercase();
    if ["secret", "credential", "password", "passwd", "private_key", "private-key",
        "apikey", "api-key", "api_key", "token", "id_rsa", "id_ed25519", ".env",
        "auth.json", "cookies", "keychain", "keystore", ".min.", ".lock.", "package-lock.json"]
        .iter().any(|s| lower.contains(s)) { return false; }
    lower.split('/').all(|part| !part.is_empty() && !part.starts_with('.')
        && !part.ends_with([' ', '.']) && (part == "packages" || !projects::IGNORED_SEARCH_DIRS.contains(&part)))
}

fn decision(path: &str) -> bool {
    DECISION.is_match(path) && matches!(path.rsplit('.').next(), Some("md" | "markdown" | "rst" | "txt"))
}

// Fuori da un repository non approssimare le regole Git: se c'è un file di
// esclusioni che non possiamo valutare, non entrare in quel sottoalbero.
fn plain_files(base: &Path, exact: &[&str]) -> Vec<String> {
    if base.ancestors().any(|dir| dir.join(".git").symlink_metadata().is_ok()) { return vec![]; }
    if !exact.is_empty() {
        return exact.iter().filter(|rel| !Path::new(rel).ancestors().skip(1)
            .any(|dir| base.join(dir).join(".gitignore").symlink_metadata().is_ok()))
            .map(|s| s.to_string()).collect();
    }
    let mut stack = vec![base.to_owned()];
    let mut paths = Vec::new();
    let mut remaining = 20_000;
    while let Some(dir) = stack.pop() {
        if [".git", ".gitignore"].iter().any(|name| dir.join(name).symlink_metadata().is_ok()) { continue; }
        let Ok(entries) = fs::read_dir(dir) else { continue };
        for entry in entries.flatten() {
            if remaining == 0 { return paths; }
            remaining -= 1;
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.starts_with('.') { continue; }
            if kind.is_dir() {
                if name == "packages" || !projects::IGNORED_SEARCH_DIRS.contains(&name) { stack.push(entry.path()); }
            } else if kind.is_file() {
                if let Ok(rel) = entry.path().strip_prefix(base) {
                    paths.push(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
    paths
}

fn candidates(base: &Path, exact: &[&str]) -> Vec<String> {
    let Some(root) = base.to_str() else { return vec![] };
    // Anche un file già indicizzato può essere stato escluso in seguito.
    let mut args = vec!["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--"];
    let specs: Vec<_> = exact.iter().map(|rel| format!(":(literal){rel}")).collect();
    args.extend(specs.iter().map(String::as_str));
    let Some(paths) = projects::run_git(root, &args) else { return plain_files(base, exact) };
    args[3] = "--ignored";
    let Some(blocked) = projects::run_git(root, &args) else { return vec![] };
    let ignored: HashSet<_> = blocked.split(|&b| b == 0).collect();
    paths.split(|&b| b == 0).filter(|p| !ignored.contains(p))
        .filter_map(|p| std::str::from_utf8(p).ok()).filter(|p| exact.is_empty() || exact.contains(p))
        .map(str::to_owned).collect()
}

fn file_text(base: &Path, rel: &str, remaining: &mut u64) -> Option<String> {
    let path = base.join(rel);
    let meta = path.symlink_metadata().ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE.min(*remaining) || path.canonicalize().ok()? != path { return None; }
    *remaining -= meta.len();
    let text = fs::read_to_string(path).ok()?;
    (!text.contains('\0') && !text.contains("-----BEGIN ")).then_some(text)
}

fn score(terms: &RegexSet, text: &str) -> usize {
    terms.matches(text).iter().map(|i| 10usize.saturating_sub(i)).sum()
}

fn extract(text: &str, terms: &RegexSet, fallback: bool, max: usize) -> Option<(usize, usize, String)> {
    let mut best = 0;
    let mut at = 0;
    for (i, line) in text.lines().enumerate() {
        if terms.is_empty() { break; }
        if line.len() > 4096 || !terms.is_match(line) || PRIVATE.is_match(line) { continue; }
        let matched = score(terms, line);
        let points = matched * if DEFINITION.is_match(line) { 2 } else { 1 };
        if points > best { best = points; at = i; }
    }
    if best == 0 && !fallback { return None; }
    let start = at.saturating_sub(2);
    let mut excerpt = String::new();
    let mut first = start;
    for (i, line) in text.lines().enumerate().skip(start) {
        if line.len() > 4096 || PRIVATE.is_match(line) {
            if i < at { excerpt.clear(); first = i + 1; continue; }
            break;
        }
        if i < at && excerpt.len() + line.len() > max / 3 { excerpt.clear(); first = i + 1; continue; }
        if !excerpt.is_empty() { excerpt.push('\n'); }
        excerpt.push_str(line);
        if excerpt.len() >= max || (best > 0 && i >= at + 8) { break; }
    }
    let excerpt: String = excerpt.trim_end().chars().take(max).collect();
    (!excerpt.is_empty()).then_some((best, first + 1, excerpt))
}

fn files(base: &Path, terms: &RegexSet, deep: bool, verify: Option<&References>) -> Vec<Source> {
    let exact = match verify {
        Some(refs) => refs.files.iter().take(MAX_SOURCES).map(String::as_str).filter(|p| allowed(p)).collect(),
        None if terms.is_empty() => INSTRUCTIONS.to_vec(),
        None => vec![],
    };
    if verify.is_some() && exact.is_empty() { return vec![]; }
    let mut paths = candidates(base, &exact);
    paths.retain(|p| allowed(p));
    paths.sort_unstable();
    paths.dedup();
    paths.sort_by_cached_key(|p| std::cmp::Reverse((INSTRUCTIONS.contains(&p.as_str()), score(terms, p), decision(p))));
    let mut remaining = if deep { 48 } else { 20 } * MAX_FILE;
    let deadline = Instant::now() + Duration::from_secs(if deep { 6 } else { 3 });
    let mut hits = Vec::new();
    for rel in paths {
        if verify.is_none() && Instant::now() >= deadline { break; }
        let Some(text) = file_text(base, &rel, &mut remaining) else { continue };
        let instruction = INSTRUCTIONS.contains(&rel.as_str());
        let name = score(terms, &rel);
        let (body, line, excerpt) = if verify.is_some() { (0, 1, String::new()) } else {
            let Some(hit) = extract(&text, terms, instruction || name > 0, if deep { 2400 } else { 1500 }) else { continue };
            hit
        };
        hits.push(Source {
            kind: if decision(&rel) { "decision" } else { "file" },
            label: format!("{rel}:{line}"), path: Some(rel), excerpt,
            revision: format!("{:x}", Sha256::digest(text.as_bytes())),
            score: name * 3 + body + usize::from(instruction),
        });
    }
    hits.sort_by_key(|s| std::cmp::Reverse(s.score));
    // Un registro pertinente non deve sparire dietro a decine di usi del simbolo.
    if let Some(i) = hits.iter().position(|s| s.kind == "decision") {
        if i > 1 { hits[1..=i].rotate_right(1); }
    }
    if verify.is_none() { hits.truncate(if deep { 11 } else { 6 }); }
    hits
}

fn conversation(base: &Path, id: &str, terms: &RegexSet, verify: bool) -> Option<Source> {
    if id.is_empty() || id.len() > 100 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') { return None; }
    from_transcript(base, id, terms, verify, &omp_ops::session_file(id)?)
}

fn from_transcript(base: &Path, id: &str, terms: &RegexSet, verify: bool, path: &Path) -> Option<Source> {
    let info = session_index::parse_session_file(path)?;
    // L'indice normalizza anche le maiuscole e può contenere copie spostate:
    // qui non bastano né il titolo né la corrispondenza di un prompt in FTS.
    if info.session_id != id || projects::canonical_project_base(&info.project_path).ok()? != base { return None; }
    let messages = omp_ops::read_session_messages_window(path, &info.project_path, id, &[], Some(48)).ok()?;
    let mut digest = Sha256::new();
    let mut best = None;
    let mut high = 0;
    for msg in messages {
        let Some(role @ ("user" | "assistant")) = msg["role"].as_str() else { continue };
        let mut visit = |text: &str| {
            digest.update(role);
            digest.update(text.len().to_le_bytes());
            digest.update(text);
            if verify || PRIVATE.is_match(text) { return; }
            if let Some((points, _, excerpt)) = extract(text, terms, false, 1500) {
                if points >= high {
                    high = points;
                    best = Some(format!("{role}: {excerpt}"));
                }
            }
        };
        if let Some(text) = msg["content"].as_str() { visit(text); }
        if let Some(parts) = msg["content"].as_array() {
            for part in parts {
                if part["type"] == "text" {
                    if let Some(text) = part["text"].as_str() { visit(text); }
                }
            }
        }
    }
    Some(Source { kind: "history", label: id.to_owned(), path: None,
        excerpt: if verify { String::new() } else { best? },
        revision: format!("{:x}", digest.finalize()), score: high })
}

#[tauri::command]
pub async fn task_context_sources(
    app: tauri::AppHandle, project_path: String, terms: Vec<String>, files_enabled: bool,
    history_enabled: bool, deep: bool, verify: Option<References>,
) -> Result<Vec<Source>, String> {
    tokio::task::spawn_blocking(move || {
        let base = projects::canonical_project_base(&project_path)?;
        let words: Vec<_> = terms.iter().take(8).filter(|w| (3..=100).contains(&w.len()) && !PRIVATE.is_match(w)).collect();
        let matcher = RegexSetBuilder::new(words.iter().map(|w| regex::escape(w)))
            .case_insensitive(true).build().map_err(|e| e.to_string())?;
        let mut hits = if files_enabled { files(&base, &matcher, deep, verify.as_ref()) } else { vec![] };
        if history_enabled {
            let mut ids = Vec::new();
            if let Some(refs) = &verify {
                ids.extend(refs.sessions.iter().take(5).cloned());
            } else {
                for word in words.into_iter().take(if deep { 4 } else { 2 }) {
                    let sessions = omp_ops::sessions_search_sync(app.clone(), word.clone(), Some(project_path.clone()))?;
                    for entry in sessions.into_iter().take(3) {
                        if !ids.contains(&entry.id) { ids.push(entry.id); }
                    }
                }
            }
            let mut history: Vec<_> = ids.iter().filter_map(|id| conversation(&base, id, &matcher, verify.is_some())).collect();
            history.sort_by_key(|s| std::cmp::Reverse(s.score));
            history.truncate(if deep { 5 } else { 2 });
            let index = hits.len().min(2);
            hits.splice(index..index, history);
        }
        Ok(hits)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("studio-context-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn only_allowed_files_and_matching_symbols_with_verifiable_revisions() {
        let folder = Folder::new();
        let base = &folder.0;
        let root = base.to_str().unwrap();
        projects::run_git(root, &["init", "-q"]).unwrap();
        fs::write(base.join("tracked.ts"), "function resolveLane() {}").unwrap();
        projects::run_git(root, &["add", "tracked.ts"]).unwrap();
        fs::write(base.join(".gitignore"), "private/\ntracked.ts\n").unwrap();
        fs::create_dir(base.join("private")).unwrap();
        for rel in ["private/copy.ts", "credentials.json", ".env.ts", "AGENTS.md"] {
            fs::write(base.join(rel), "resolveLane").unwrap();
        }
        fs::write(base.join("unrelated.ts"), "function another() {}").unwrap();
        fs::write(base.join("DECISIONS.md"), "Use resolveLane for the active lane").unwrap();
        let file = base.join("entry.ts");
        fs::write(&file, "const PASSWORD = 'hidden'\nexport function resolveLane() {}\n").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(base.join("private/copy.ts"), base.join("linked.ts")).unwrap();

        let terms = RegexSet::new(["resolveLane"]).unwrap();
        let result = files(base, &terms, false, None);
        let names: HashSet<_> = result.iter().map(|s| s.path.as_deref().unwrap()).collect();
        assert_eq!(names, HashSet::from(["entry.ts", "DECISIONS.md", "AGENTS.md"]));
        assert!(result.iter().any(|s| s.kind == "decision"));
        let hit = result.iter().find(|s| s.label == "entry.ts:2").unwrap();
        assert!(hit.excerpt.contains("function resolveLane"));
        assert!(!hit.excerpt.contains("hidden"));

        let refs = References { files: vec!["entry.ts".into(), "../entry.ts".into(), "private/copy.ts".into()], sessions: vec![] };
        let empty = RegexSet::empty();
        assert_eq!(files(base, &empty, false, None)[0].path.as_deref(), Some("AGENTS.md"));
        let reread = files(base, &empty, true, Some(&refs));
        assert_eq!(reread.len(), 1);
        assert_eq!(reread[0].revision, hit.revision);
        fs::write(&file, "export function resolveLane() { return 1 }").unwrap();
        assert_ne!(files(base, &empty, true, Some(&refs))[0].revision, hit.revision);
        fs::write(base.join(".gitignore"), "private/\ntracked.ts\nentry.ts\n").unwrap();
        assert!(files(base, &empty, true, Some(&refs)).is_empty());
    }

    #[test]
    fn exact_project_and_public_text_only_even_for_a_known_session() {
        let folder = Folder::new();
        let other = Folder::new();
        let transcript = folder.0.join("chat.jsonl");
        let header = serde_json::json!({"type":"session","id":"chat","cwd":folder.0});
        let content = [
            header.to_string(),
            r#"{"type":"message","id":"m1","message":{"role":"user","content":"resolveLane password: hidden"}}"#.into(),
            r#"{"type":"message","id":"m2","parentId":"m1","message":{"role":"assistant","content":[{"type":"thinking","text":"resolveLane internal"},{"type":"text","text":"resolveLane follows the active selection"}]}}"#.into(),
            r#"{"type":"message","id":"m3","parentId":"m2","message":{"role":"toolResult","content":"resolveLane dump"}}"#.into(),
        ].join("\n");
        fs::write(&transcript, &content).unwrap();
        let terms = RegexSet::new(["resolveLane"]).unwrap();
        let read = |dir: &Path, verify| from_transcript(dir, "chat", &terms, verify, &transcript);
        assert!(read(&other.0, false).is_none());
        assert!(read(&other.0, true).is_none());
        let hit = read(&folder.0, false).unwrap();
        assert_eq!(hit.excerpt, "assistant: resolveLane follows the active selection");
        assert_eq!(read(&folder.0, true).unwrap().revision, hit.revision);
        fs::write(&transcript, content.replace("active selection", "current lane")).unwrap();
        assert_ne!(read(&folder.0, true).unwrap().revision, hit.revision);
    }
}
