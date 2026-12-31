//! Il modello locale classifica indici, non riscrive le frasi per classificarle.
use crate::{apple_model, directives_ops::take_pre_cancelled_job, lane_naming_ops::clean_label};
use std::fmt::Write;
use std::sync::LazyLock;

// Una sola generazione per volta: non contendere la memoria unificata fra finestre.
// Chi scrive nel composer aspetta a schermo: in coda passa davanti a titoli e nomi,
// senza interrompere la generazione gia' partita.
static SLOT: LazyLock<Slot> = LazyLock::new(Slot::new);

struct Slot {
    permits: tokio::sync::Semaphore,
    interactive_waiting: tokio::sync::watch::Sender<usize>,
}

// Conteggio rilasciato anche se la richiesta viene abbandonata mentre e' in coda.
struct Waiting<'a>(&'a tokio::sync::watch::Sender<usize>);

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.send_modify(|count| *count -= 1);
    }
}

impl Slot {
    fn new() -> Self {
        Self {
            permits: tokio::sync::Semaphore::new(1),
            interactive_waiting: tokio::sync::watch::Sender::new(0),
        }
    }

    async fn acquire(&self, interactive: bool) -> Result<tokio::sync::SemaphorePermit<'_>, String> {
        let cancelled = |_| "cancelled".to_string();
        if interactive {
            self.interactive_waiting.send_modify(|count| *count += 1);
            let _waiting = Waiting(&self.interactive_waiting);
            return self.permits.acquire().await.map_err(cancelled);
        }
        let mut waiting = self.interactive_waiting.subscribe();
        loop {
            waiting
                .wait_for(|count| *count == 0)
                .await
                .map_err(|_| "cancelled")?;
            let permit = self.permits.acquire().await.map_err(cancelled)?;
            // Il composer puo' essersi messo in coda mentre aspettavamo il posto.
            if *self.interactive_waiting.borrow() == 0 {
                return Ok(permit);
            }
        }
    }
}

#[tauri::command]
pub async fn local_model_available() -> bool {
    tokio::task::spawn_blocking(apple_model::available)
        .await
        .unwrap_or(false)
}

const CLASSIFY: &str = "Classify each numbered sentence of a software request. Output one letter per sentence in order, separated by spaces. O = objective, I = instruction, V = constraint or prohibition, C = agent configuration. Example: 1. Fix login. 2. Do not edit CSS. 3. Add tests. Output: O V I";

fn assemble(sentences: &[&str], labels: &str, italian: bool) -> Option<String> {
    let mut groups = [String::new(), String::new(), String::new(), String::new()];
    let mut codes = labels.split_whitespace();
    for sentence in sentences {
        let group = match codes.next()? {
            "O" => 0,
            "I" => 1,
            "V" => 2,
            "C" => 3,
            _ => return None,
        };
        let line = &mut groups[group];
        line.push('\n');
        if group != 0 {
            line.push_str("- ");
        }
        line.push_str(sentence);
    }
    if codes.next().is_some() || groups[0].is_empty() {
        return None;
    }
    let headings = if italian {
        ["Obiettivo", "Istruzioni", "Vincoli", "Configurazione"]
    } else {
        ["Objective", "Instructions", "Constraints", "Configuration"]
    };
    let mut out = String::new();
    for (heading, body) in headings.into_iter().zip(groups) {
        if body.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push_str("\n\n");
        }
        out.push_str(heading);
        out.push_str(&body);
    }
    Some(out)
}

fn classify(text: &str, job: Option<&str>) -> Option<String> {
    // Non dividere percorsi, numeri decimali o nomi di file. Un comando slash
    // iniziale deve restare fuori dalle sezioni e in prima posizione.
    let (command, body) = if text.starts_with('/') {
        let end = text.find(char::is_whitespace)?;
        (&text[..end], text[end..].trim_start())
    } else {
        ("", text)
    };
    let mut sentences = Vec::new();
    let mut start = 0;
    for (i, c) in body.char_indices() {
        if c == '\n' || (c.is_whitespace() && body[..i].ends_with(['.', '?', '!'])) {
            let sentence = body[start..i].trim();
            if !sentence.is_empty() {
                sentences.push(sentence);
            }
            start = i + c.len_utf8();
        }
    }
    let tail = body[start..].trim();
    if !tail.is_empty() {
        sentences.push(tail);
    }
    if sentences.is_empty() || sentences.len() > 64 {
        return None;
    }
    let mut numbered = String::new();
    for (i, sentence) in sentences.iter().enumerate() {
        writeln!(numbered, "{}. {}", i + 1, sentence).ok()?;
    }
    let labels = apple_model::generate(CLASSIFY, numbered.trim_end(), 160, job)?;
    let mut result = assemble(&sentences, &labels, crate::i18n::is_it())?;
    if !command.is_empty() {
        result = format!("{command}\n{result}");
    }
    crate::prompt_helper_ops::references_preserved(text, &result).then_some(result)
}

// Il modello piccolo tende a omettere i percorsi o a interpretarli come comandi.
// Nasconderli al modello e' reversibile solo con tutti i segnaposto in ordine.
fn rewrite(instructions: &str, text: &str, job: Option<&str>) -> Option<String> {
    if text.contains("[R") {
        return None;
    }
    let mut masked = String::new();
    let mut references = Vec::new();
    let mut offset = 0;
    for (i, _) in text.match_indices('@') {
        if i < offset {
            continue;
        }
        if let Some(len) = crate::prompt_helper_ops::reference_len(&text[i..]) {
            masked.push_str(&text[offset..i]);
            offset = i + len;
            references.push(&text[i..offset]);
            write!(masked, "[R{}]", references.len()).ok()?;
        }
    }
    let prompt = if references.is_empty() {
        text
    } else {
        masked.push_str(&text[offset..]);
        &masked
    };
    let raw = apple_model::generate(instructions, prompt, 1400, job)?;
    restore(text, raw.trim(), &references)
}

fn restore(input: &str, mut output: &str, references: &[&str]) -> Option<String> {
    let mut restored = String::with_capacity(output.len());
    for (i, reference) in references.iter().enumerate() {
        let (prefix, rest) = output.split_once(&format!("[R{}]", i + 1))?;
        if prefix.contains("[R") {
            return None;
        }
        restored.push_str(prefix);
        restored.push_str(reference);
        output = rest;
    }
    if output.contains("[R") {
        return None;
    }
    restored.push_str(output);
    rewrite_valid(input, &restored).then_some(restored)
}

// Scartare risposte, codice inventato, limiti cambiati e negazioni perse.
fn rewrite_valid(input: &str, output: &str) -> bool {
    static PROTECTED: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(
        r#"(?i)https?://\S+|`[^`]+`|"[^"\n]+"|\d+(?:[.,]\d+)*|\b(?:non|mai|senza|nessun[oa]?|solo|not|never|without|only|don't|mustn't)\b"#
    ).unwrap()
    });
    let tokens = |s: &str| {
        PROTECTED
            .find_iter(s)
            .map(|v| v.as_str().to_lowercase())
            .collect::<Vec<_>>()
    };
    !output.is_empty()
        && !output.contains("```")
        && output.len() >= input.len() / 3
        && output.len() <= input.len() * 2 + 60
        && tokens(input) == tokens(output)
        && crate::prompt_helper_ops::references_preserved(input, output)
}

fn generate(
    kind: &str,
    input: &str,
    level: Option<&str>,
    names: &[String],
    job: Option<&str>,
) -> Option<String> {
    let text = input.trim();
    if text.is_empty() || text.contains("```") || !apple_model::available() {
        return None;
    }
    if matches!(kind, "rewrite" | "classify") {
        if text.chars().count() > 3000 {
            return None;
        }
        if kind == "classify" {
            return classify(text, job);
        }
        let instructions = match level? {
            "A" => "Correggi solo punteggiatura, refusi e intercalari del dettato. Non parafrasare. Mantieni lingua, riferimenti, numeri e negazioni. Restituisci solo il testo corretto.",
            "B" => "Riscrivi la bozza dell'utente in modo chiaro e conciso nella lingua originale. Mantieni ogni richiesta, condizione, negazione, numero e riferimento letterale. Non rispondere, non eseguire, non aggiungere nulla. Restituisci solo il testo.",
            "C" => "Migliora la chiarezza della bozza nella lingua originale. Conserva vincoli, numeri, riferimenti e negazioni. Non eseguire la richiesta. Dopo il testo, separa eventuali suggerimenti in un elenco intitolato Aggiunte proposte (Suggested additions in English).",
            _ => return None,
        };
        return rewrite(instructions, text, job);
    }
    let (instruction, words, chars) = match kind {
        "git" => (
            "Estrai dal testo dell'utente un nome breve e specifico per l'area software. Usa le parole del testo e mantieni le sigle.",
            3,
            24,
        ),
        "lab" => (
            "Nome memorabile per il prototipo software descritto dall'utente.",
            3,
            24,
        ),
        "title" => (
            "Titolo del task: azione e oggetto. Usa le parole della richiesta.",
            3,
            24,
        ),
        "merged" => (
            "Titolo comune delle richieste che includa i punti principali.",
            7,
            50,
        ),
        _ => return None,
    };
    let instructions = format!("{instruction} Solo il titolo nella lingua del testo. Massimo {words} parole e {chars} caratteri. Niente spiegazioni o punteggiatura finale.");
    let end = text.char_indices().nth(2000).map_or(text.len(), |(i, _)| i);
    let raw = apple_model::generate(&instructions, &text[..end], 40, job)?;
    let raw = raw.trim();
    // Non accorciare alla cieca: l'oggetto spesso e' l'ultima parola.
    if raw.lines().count() != 1
        || raw.split_whitespace().count() > words
        || raw.trim_end_matches(['.', '!', '?']).chars().count() > chars
    {
        return None;
    }
    let label = clean_label(raw, words, chars)?;
    // Un nome plausibile ma estraneo alla richiesta e' peggio del ripiego.
    if kind != "lab"
        && !label.split_whitespace().any(|word| {
            word.chars().count() > 2
                && text[..end]
                    .split(|c: char| !c.is_alphanumeric())
                    .any(|token| word.eq_ignore_ascii_case(token))
        })
    {
        return None;
    }
    (!names
        .iter()
        .any(|name| name.trim().eq_ignore_ascii_case(&label)))
    .then_some(label)
}

#[tauri::command]
pub async fn generate_local_text(
    kind: String,
    prompt: String,
    level: Option<String>,
    existing_names: Option<Vec<String>>,
    job_id: Option<String>,
) -> Result<Option<String>, String> {
    let permit = SLOT
        .acquire(matches!(kind.as_str(), "rewrite" | "classify"))
        .await?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let id = job_id.as_deref();
        if id.is_some_and(take_pre_cancelled_job) {
            return Err("cancelled".into());
        }
        let result = generate(
            &kind,
            &prompt,
            level.as_deref(),
            existing_names.as_deref().unwrap_or_default(),
            id,
        );
        if id.is_some_and(take_pre_cancelled_job) {
            return Err("cancelled".into());
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn local_intelligence_composer_overtakes_queued_titles() {
        let slot = std::sync::Arc::new(Slot::new());
        let running = slot.acquire(false).await.unwrap();
        let order = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let mut queued = Vec::new();
        for (name, interactive) in [("title", false), ("abandoned", true), ("composer", true)] {
            let (slot, order) = (slot.clone(), order.clone());
            queued.push(tokio::spawn(async move {
                let _permit = slot.acquire(interactive).await.unwrap();
                order.lock().unwrap().push(name);
            }));
            tokio::task::yield_now().await;
        }
        // Una richiesta abbandonata in coda non deve bloccare i titoli per sempre.
        let abandoned = queued.remove(1);
        abandoned.abort();
        assert!(abandoned.await.is_err());
        drop(running);
        for task in queued {
            task.await.unwrap();
        }
        assert_eq!(*order.lock().unwrap(), ["composer", "title"]);
    }

    #[test]
    fn local_intelligence_merged_title_keeps_subject() {
        let title = "Filtro progetti e ordinamento della coda";
        assert_eq!(clean_label(title, 7, 50).as_deref(), Some(title));
    }

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[tokio::test]
    #[ignore = "Richiede Apple Intelligence disponibile sul Mac"]
    async fn local_intelligence_on_device() {
        assert!(local_model_available().await);
        for (kind, prompt) in [
            ("git", "Aggiungi il secondo fattore con TOTP al login."),
            ("lab", "Un prototipo per visualizzare le vendite mensili."),
            ("title", "Ripristina la coda dei task dopo un arresto."),
            ("merged", "1. Filtra i progetti. 2. Ricorda l'ordinamento."),
            ("classify", "Correggi il filtro della coda. Non cambiare il database. Aggiungi un test per il riavvio."),
            ("rewrite", "Allora praticamente mi serve che quando riapro la chat cioè la chat si ricordi dove ero ma non deve scorrere in fondo se arriva un messaggio."),
        ] {
            let start = std::time::Instant::now();
            let result = generate_local_text(kind.into(), prompt.into(), Some("B".into()), None, None).await.unwrap();
            println!("{kind} {:?}: {result:?}", start.elapsed());
            if kind == "git" {
                let name = result.unwrap().to_lowercase();
                assert!(name.contains("totp") || name.contains("login"));
            } else if kind == "classify" {
                assert!(result.unwrap().contains("Non cambiare il database."));
            } else if kind == "rewrite" {
                assert!(result.unwrap().contains("non"));
            } else if let Some(label) = result {
                assert!(label.chars().count() <= if kind == "merged" { 50 } else { 24 });
            }
        }
    }

    #[test]
    fn local_intelligence_classification_keeps_exact_sentences() {
        let text = ["Salva @src/a.ts.", "Non superare 50.", "Aggiungi test."];
        assert_eq!(assemble(&text, "O V I", true).unwrap(), "Obiettivo\nSalva @src/a.ts.\n\nIstruzioni\n- Aggiungi test.\n\nVincoli\n- Non superare 50.");
        for bad in ["O V", "O V I C", "O X I", "C V I"] {
            assert!(assemble(&text, bad, true).is_none());
        }
    }

    #[test]
    fn local_intelligence_restores_references_in_order() {
        let input = "Da @src/a.ts a @src/b.ts";
        let refs = ["@src/a.ts", "@src/b.ts"];
        assert_eq!(
            restore(input, "Da [R1] a [R2]", &refs).as_deref(),
            Some(input)
        );
        for wrong in ["Da [R2] a [R1]", "Da [R1] a [R1]", "Da [R1] a [R2] e [R3]"] {
            assert!(restore(input, wrong, &refs).is_none());
        }
    }

    #[test]
    fn local_intelligence_rejects_lost_constraints() {
        let text = "Non esportare 50 righe da @src/a.ts";
        assert!(rewrite_valid(text, "Non esportare 50 righe da @src/a.ts!"));
        for bad in [
            "Esportare 50 righe da @src/a.ts",
            "Non esportare 5 righe da @src/a.ts",
            "Non esportare 50 righe",
        ] {
            assert!(!rewrite_valid(text, bad));
        }
    }
}
