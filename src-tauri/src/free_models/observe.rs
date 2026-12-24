//! Osservazione dei frame di omp per la salute dei modelli del pool (FREE-015).
//!
//! Ogni frame di ogni sessione passa dal `SessionHub`; qui si riconoscono i pochi
//! che dicono che un modello ha fallito durante il lavoro, e si segnalano a
//! `report_failure`, che declassa il modello e riscrive la configurazione.
//!
//! Il costo per frame deve restare nullo: si confronta "type" con una manciata di
//! stringhe e si fa il parse del JSON solo per quelli, e per `message_end` solo se
//! contiene davvero un `stopReason: error` (il frame porta il messaggio intero).
//!
//! Frames e campi sono quelli di `RpcAgentEvent` di omp 19.6:
//! `RetryFallbackAppliedEvent` (`from`, `to`), `AutoRetryEndEvent` (`success`,
//! `finalError`), `AssistantMessage` (`provider`, `model`, `errorMessage`) e
//! `SubagentProgressPayload` (`progress.resolvedModel`, `progress.retryState`,
//! `progress.retryFailure`). `model_changed` non porta il modello, quindi non serve.

use parking_lot::Mutex;
use serde::Deserialize;
use std::collections::VecDeque;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

/// Lo stesso errore dello stesso modello arriva piu' volte (l'istantanea del
/// subagente si ripete a ogni aggiornamento, il guasto del turno lo ripete alla
/// fine): lo si segnala una volta. Stessa finestra della deduplica di
/// `report_failure`, che altrimenti vedrebbe una raffica di letture dello stato.
const DEDUP_WINDOW: Duration = Duration::from_secs(60);
const DEDUP_KEPT: usize = 64;

static RECENT_FAILURES: LazyLock<Mutex<VecDeque<(u64, Instant)>>> =
    LazyLock::new(|| Mutex::new(VecDeque::new()));

/// Cio' che un frame racconta al pool.
#[derive(Debug, Default, PartialEq, Eq)]
struct Observation {
    /// Nuovo modello attivo della sessione, quando il frame lo cambia. Serve a
    /// `auto_retry_end`, che non porta il modello: il guasto e' del modello in uso.
    active_model: Option<String>,
    /// Coppie (selettore, testo dell'errore) da segnalare.
    failures: Vec<(String, String)>,
}

/// Legge un frame e restituisce il modello attivo aggiornato (se il frame lo
/// cambia). I guasti visti vengono segnalati qui; `report_failure` ignora i
/// selettori fuori dal pool e deduplica.
pub fn observe_frame(kind: &str, frame: &str, active_model: Option<&str>) -> Option<String> {
    if !observes_kind(kind) {
        return None;
    }
    let observation = inspect(kind, frame, active_model);
    for (selector, error) in observation.failures {
        if remember_failure(&selector, &error) {
            crate::free_models::report_failure(selector, error);
        }
    }
    observation.active_model
}

/// Vero se il tipo di frame puo' dire qualcosa al pool (FREE-015): l'hub lo
/// usa per non prendere il lock del modello attivo su tutti gli altri frame.
pub(crate) fn observes_kind(kind: &str) -> bool {
    matches!(
        kind,
        "retry_fallback_applied"
            | "retry_fallback_succeeded"
            | "auto_retry_end"
            | "message_end"
            | "subagent_progress"
    )
}

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

#[derive(Deserialize)]
struct RetryFallbackFrame<'a> {
    from: Option<&'a str>,
    to: Option<&'a str>,
    #[serde(rename = "reason")]
    reason: Option<&'a str>,
}

#[derive(Deserialize)]
struct RetrySucceededFrame<'a> {
    model: Option<&'a str>,
}

#[derive(Deserialize)]
struct AutoRetryEndFrame<'a> {
    success: Option<bool>,
    #[serde(rename = "finalError")]
    final_error: Option<&'a str>,
    #[serde(rename = "errorMessage")]
    error_message: Option<&'a str>,
}

#[derive(Deserialize)]
struct MessageEndFrame<'a> {
    #[serde(borrow)]
    message: Option<AssistantMessagePeek<'a>>,
}

#[derive(Deserialize)]
struct AssistantMessagePeek<'a> {
    role: Option<&'a str>,
    provider: Option<&'a str>,
    model: Option<&'a str>,
    #[serde(rename = "errorMessage")]
    error_message: Option<&'a str>,
}

#[derive(Deserialize)]
struct SubagentProgressFrame<'a> {
    #[serde(borrow)]
    payload: Option<SubagentPayloadPeek<'a>>,
}

#[derive(Deserialize)]
struct SubagentPayloadPeek<'a> {
    #[serde(borrow)]
    progress: Option<AgentProgressPeek<'a>>,
}

#[derive(Deserialize)]
struct AgentProgressPeek<'a> {
    #[serde(rename = "resolvedModel")]
    resolved_model: Option<&'a str>,
    #[serde(borrow, rename = "retryState")]
    retry_state: Option<RetryErrorPeek<'a>>,
    #[serde(borrow, rename = "retryFailure")]
    retry_failure: Option<RetryErrorPeek<'a>>,
}

#[derive(Deserialize)]
struct RetryErrorPeek<'a> {
    #[serde(rename = "errorMessage")]
    error_message: Option<&'a str>,
}

/// `message_end` porta il messaggio intero (anche centinaia di KB): si fa il parse
/// solo se c'e' la prova che il turno e' fallito. `JSON.stringify` non mette spazi,
/// ma omp puo' riserializzare con `: `, quindi si guardano entrambe le forme.
fn has_error_stop(frame: &str) -> bool {
    frame.contains("\"stopReason\":\"error\"") || frame.contains("\"stopReason\": \"error\"")
}

fn parse<'a, T: Deserialize<'a>>(frame: &'a str) -> Option<T> {
    serde_json::from_str(frame).ok()
}

fn model_selector(provider: Option<&str>, model: Option<&str>) -> Option<String> {
    let provider = non_empty(provider)?;
    let model = non_empty(model)?;
    Some(format!("{provider}/{model}"))
}

fn inspect(kind: &str, frame: &str, active_model: Option<&str>) -> Observation {
    match kind {
        // omp ha lasciato il modello richiesto per una riserva: il guasto e' del
        // modello di partenza, `reason` dice perche'.
        "retry_fallback_applied" => {
            let Some(parsed) = parse::<RetryFallbackFrame<'_>>(frame) else {
                return Observation::default();
            };
            let mut observation = Observation {
                active_model: non_empty(parsed.to).map(str::to_string),
                ..Observation::default()
            };
            if let Some(from) = non_empty(parsed.from) {
                let reason = non_empty(parsed.reason)
                    .unwrap_or("retry fallback applied")
                    .to_string();
                observation.failures.push((from.to_string(), reason));
            }
            observation
        }
        // Il ripiego ha risposto: e' il modello attivo da qui in poi.
        "retry_fallback_succeeded" => {
            let Some(parsed) = parse::<RetrySucceededFrame<'_>>(frame) else {
                return Observation::default();
            };
            Observation {
                active_model: non_empty(parsed.model).map(str::to_string),
                failures: Vec::new(),
            }
        }
        // Tentativi esauriti: il frame non porta il modello, e' quello attivo.
        "auto_retry_end" => {
            let Some(parsed) = parse::<AutoRetryEndFrame<'_>>(frame) else {
                return Observation::default();
            };
            if parsed.success != Some(false) {
                return Observation::default();
            }
            let Some(error) = non_empty(parsed.final_error).or_else(|| non_empty(parsed.error_message)) else {
                return Observation::default();
            };
            let Some(model) = non_empty(active_model) else {
                return Observation::default();
            };
            Observation {
                active_model: None,
                failures: vec![(model.to_string(), error.to_string())],
            }
        }
        // Turno fallito sul modello principale: il messaggio porta modello ed errore.
        "message_end" => {
            if !has_error_stop(frame) {
                return Observation::default();
            }
            let Some(parsed) = parse::<MessageEndFrame<'_>>(frame) else {
                return Observation::default();
            };
            let Some(message) = parsed.message.filter(|m| m.role == Some("assistant")) else {
                return Observation::default();
            };
            let Some(selector) = model_selector(message.provider, message.model) else {
                return Observation::default();
            };
            let mut observation = Observation {
                active_model: Some(selector.clone()),
                failures: Vec::new(),
            };
            if let Some(error) = non_empty(message.error_message) {
                observation.failures.push((selector, error.to_string()));
            }
            observation
        }
        // L'istantanea del subagente ripete il suo modello risolto: un retry in
        // corso o un retry fallito dicono quale modello sta male.
        "subagent_progress" => {
            // Arriva piu' volte al secondo ed e' da 20-28 KB (PERF-020): senza
            // un retry in corso o fallito non c'e' nessun guasto da segnalare,
            // quindi non si paga il parse dell'istantanea intera.
            if !frame.contains("\"resolvedModel\"")
                || !(frame.contains("\"retryState\"") || frame.contains("\"retryFailure\""))
            {
                return Observation::default();
            }
            let Some(parsed) = parse::<SubagentProgressFrame<'_>>(frame) else {
                return Observation::default();
            };
            let Some(progress) = parsed.payload.and_then(|p| p.progress) else {
                return Observation::default();
            };
            let Some(selector) = non_empty(progress.resolved_model).map(str::to_string) else {
                return Observation::default();
            };
            let mut observation = Observation::default();
            if let Some(error) = progress.retry_failure.and_then(|r| non_empty(r.error_message)) {
                observation.failures.push((selector.clone(), error.to_string()));
            }
            if let Some(error) = progress.retry_state.and_then(|r| non_empty(r.error_message)) {
                observation.failures.push((selector, error.to_string()));
            }
            observation
        }
        // `subagent_lifecycle` con `status: failed` non porta ne' modello ne' errore.
        _ => Observation::default(),
    }
}

fn failure_hash(selector: &str, error: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    selector.hash(&mut hasher);
    0u8.hash(&mut hasher);
    error.hash(&mut hasher);
    hasher.finish()
}

/// Vero se questa coppia (modello, errore) non e' stata segnalata poco fa.
fn remember_failure(selector: &str, error: &str) -> bool {
    let now = Instant::now();
    let hash = failure_hash(selector, error);
    let mut recent = RECENT_FAILURES.lock();
    recent.retain(|(_, at)| now.duration_since(*at) < DEDUP_WINDOW);
    if recent.iter().any(|(seen, _)| *seen == hash) {
        return false;
    }
    recent.push_back((hash, now));
    while recent.len() > DEDUP_KEPT {
        recent.pop_front();
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn il_ripiego_segnala_il_modello_di_partenza_e_ricorda_quello_nuovo() {
        let frame = r#"{"type":"retry_fallback_applied","from":"kilo/a:free","to":"openrouter/b:free","role":"free","reason":"429 Too Many Requests"}"#;
        let observation = inspect("retry_fallback_applied", frame, None);
        assert_eq!(observation.active_model.as_deref(), Some("openrouter/b:free"));
        assert_eq!(
            observation.failures,
            vec![("kilo/a:free".to_string(), "429 Too Many Requests".to_string())]
        );
    }

    #[test]
    fn il_ripiego_senza_motivo_resta_un_guasto_generico() {
        let frame = r#"{"type":"retry_fallback_applied","from":"kilo/a:free","to":"kilo/b:free","role":"free"}"#;
        let observation = inspect("retry_fallback_applied", frame, None);
        assert_eq!(
            observation.failures,
            vec![("kilo/a:free".to_string(), "retry fallback applied".to_string())]
        );
    }

    #[test]
    fn tentativi_esauriti_usano_il_modello_attivo_della_sessione() {
        let frame =
            r#"{"type":"auto_retry_end","success":false,"attempt":3,"finalError":"429 quota esaurita"}"#;
        let observation = inspect("auto_retry_end", frame, Some("openrouter/x:free"));
        assert_eq!(
            observation.failures,
            vec![("openrouter/x:free".to_string(), "429 quota esaurita".to_string())]
        );
        assert_eq!(observation.active_model, None);
    }

    #[test]
    fn tentativi_esauriti_senza_modello_noto_non_accusano_nessuno() {
        let frame = r#"{"type":"auto_retry_end","success":false,"attempt":3,"finalError":"boom"}"#;
        assert_eq!(inspect("auto_retry_end", frame, None), Observation::default());
    }

    #[test]
    fn un_retry_riuscito_non_e_un_guasto() {
        let frame = r#"{"type":"auto_retry_end","success":true,"attempt":1}"#;
        assert_eq!(inspect("auto_retry_end", frame, Some("kilo/a:free")), Observation::default());
    }

    #[test]
    fn il_turno_fallito_porta_modello_ed_errore() {
        let frame = r#"{"type":"message_end","message":{"role":"assistant","api":"openai-completions","provider":"kilo","model":"a:free","stopReason":"error","errorMessage":"402 crediti insufficienti","content":[],"usage":{},"timestamp":1}}"#;
        let observation = inspect("message_end", frame, None);
        assert_eq!(observation.active_model.as_deref(), Some("kilo/a:free"));
        assert_eq!(
            observation.failures,
            vec![("kilo/a:free".to_string(), "402 crediti insufficienti".to_string())]
        );
    }

    #[test]
    fn un_turno_riuscito_non_si_analizza() {
        // Nessun `stopReason: error`: il frame non viene nemmeno deserializzato.
        let frame = r#"{"type":"message_end","message":{"role":"assistant","provider":"kilo","model":"a:free","stopReason":"stop"}}"#;
        assert_eq!(inspect("message_end", frame, None), Observation::default());
        let spaced = r#"{"type":"message_end","message":{"role":"assistant","provider":"kilo","model":"a:free","stopReason": "error","errorMessage":"boom"}}"#;
        assert_eq!(inspect("message_end", spaced, None).failures.len(), 1);
    }

    #[test]
    fn il_retry_del_subagente_segnala_il_modello_risolto() {
        let frame = r#"{"type":"subagent_progress","payload":{"id":"s1","agent":"task","progress":{"status":"running","resolvedModel":"kilo/a:free:high","retryState":{"attempt":1,"maxAttempts":5,"delayMs":2000,"errorMessage":"429 rate limit","startedAtMs":1}}}}"#;
        let observation = inspect("subagent_progress", frame, None);
        assert_eq!(
            observation.failures,
            vec![("kilo/a:free:high".to_string(), "429 rate limit".to_string())]
        );
    }

    #[test]
    fn il_retry_fallito_del_subagente_porta_l_errore_finale() {
        let frame = r#"{"type":"subagent_progress","payload":{"id":"s1","progress":{"status":"failed","resolvedModel":"kilo/a:free","retryFailure":{"attempt":5,"errorMessage":"401 chiave non valida"}}}}"#;
        let observation = inspect("subagent_progress", frame, None);
        assert_eq!(
            observation.failures,
            vec![("kilo/a:free".to_string(), "401 chiave non valida".to_string())]
        );
    }

    #[test]
    fn un_subagente_sano_non_produce_guasti() {
        let frame = r#"{"type":"subagent_progress","payload":{"id":"s1","progress":{"status":"running","resolvedModel":"kilo/a:free"}}}"#;
        assert_eq!(inspect("subagent_progress", frame, None), Observation::default());
    }

    #[test]
    fn i_frame_non_osservati_non_pagano_il_parse() {
        // Un JSON rotto su un tipo estraneo non deve far fallire niente.
        assert_eq!(inspect("message_update", "{rotto", None), Observation::default());
        assert_eq!(inspect("studio_exit", "", None), Observation::default());
    }

    #[test]
    fn la_deduplica_riconosce_la_stessa_coppia() {
        let first = failure_hash("kilo/a:free", "429 rate limit");
        assert_eq!(first, failure_hash("kilo/a:free", "429 rate limit"));
        assert_ne!(first, failure_hash("kilo/a:free", "402 crediti"));
        assert_ne!(first, failure_hash("kilo/b:free", "429 rate limit"));
    }
}
