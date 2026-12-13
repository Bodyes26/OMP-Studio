//! Esito della prova di un modello gratuito e classificazione degli errori (FREE-012).
//!
//! Il testo arriva da omp: gli errori del provider hanno lo stato HTTP in testa
//! (`400 Every provider…`), quelli locali di omp no (`Model "…" not found`).

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProbeOutcome {
    Ok,
    /// Il modello ha risposto senza usare lo strumento.
    ToolsBroken,
    /// Il provider vuole un'impostazione di privacy attivata dall'utente (FREE-022).
    PrivacySetting {
        url: Option<String>,
    },
    /// Gratuito solo dentro l'app del provider, non via API.
    AppOnly,
    RegionBlocked,
    DailyQuota,
    RateLimited,
    PromptTooLarge,
    Gone,
    /// omp non conosce ancora il modello: il suo catalogo si aggiorna ogni 2 ore.
    NotInCatalog,
    Paid,
    /// Credenziali mancanti o requisito dell'account non soddisfatto.
    Unconfigured,
    ProviderDisabled,
    Transient,
    TimedOut,
    Unknown,
}

fn http_status(text: &str) -> Option<u16> {
    text.lines().find_map(|line| {
        let head = line.trim_start().split_whitespace().next()?;
        let code = head.trim_end_matches(':').parse::<u16>().ok()?;
        (100..600).contains(&code).then_some(code)
    })
}

fn first_url(text: &str) -> Option<String> {
    let start = text.find("https://")?;
    let url: String = text[start..]
        .chars()
        .take_while(|c| !c.is_whitespace() && !matches!(c, '"' | '\'' | ')' | '>' | ','))
        .collect();
    Some(url.trim_end_matches('.').to_string())
}

fn any(text: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| text.contains(n))
}

/// L'ordine conta: l'errore di privacy di OpenRouter e' un 404, la quota giornaliera
/// un 429, il blocco dell'app di OpenCode un 403.
pub fn classify_failure(text: &str) -> ProbeOutcome {
    let lower = text.to_lowercase();
    let status = http_status(text);

    if lower.contains("is disabled") && lower.contains("disabledproviders") {
        return ProbeOutcome::ProviderDisabled;
    }
    if status.is_none() && lower.contains("model \"") && lower.contains("not found") {
        return ProbeOutcome::NotInCatalog;
    }
    if any(
        &lower,
        &[
            "matching your data policy",
            "train on request data",
            "trains on request data",
            "privacy#training",
        ],
    ) {
        return ProbeOutcome::PrivacySetting {
            url: first_url(text),
        };
    }
    if any(
        &lower,
        &[
            "freetiererror",
            "free tier can only be used from within",
            "only serves its free models",
        ],
    ) {
        return ProbeOutcome::AppOnly;
    }
    if lower.contains("err_free_prompt_cap") {
        return ProbeOutcome::PromptTooLarge;
    }
    if any(
        &lower,
        &[
            "free-models-per-day",
            "requests per day",
            "daily limit",
            "daily quota",
            "usage_limit_reached",
            "usage limit has been reached",
        ],
    ) {
        return ProbeOutcome::DailyQuota;
    }
    if status == Some(429)
        || any(
            &lower,
            &[
                "rate limit",
                "rate_limit",
                "too many requests",
                "err_free_rate",
                "upstream_provider_shared_pool",
            ],
        )
    {
        return ProbeOutcome::RateLimited;
    }
    if status == Some(402)
        || any(
            &lower,
            &[
                "insufficient credits",
                "insufficient_quota",
                "payment required",
                "more credits",
            ],
        )
    {
        return ProbeOutcome::Paid;
    }
    if any(
        &lower,
        &[
            "not available in your region",
            "unsupported_country",
            "country, region, or territory",
            "not supported in your region",
            "not available in your country",
        ],
    ) || (status == Some(403) && any(&lower, &["region", "country", "location", "territory"]))
    {
        return ProbeOutcome::RegionBlocked;
    }
    if status == Some(401)
        || status == Some(403)
        || any(
            &lower,
            &[
                "no api key found",
                "unauthenticated",
                "invalid api key",
                "invalid_api_key",
                "err_free_access_denied",
            ],
        )
    {
        return ProbeOutcome::Unconfigured;
    }
    if status == Some(404)
        || any(
            &lower,
            &[
                "model not found",
                "no endpoints found",
                "does not exist",
                "not a valid model",
            ],
        )
    {
        return ProbeOutcome::Gone;
    }
    if status.is_some_and(|s| s >= 500)
        || any(
            &lower,
            &[
                "timed out",
                "timeout",
                "econnreset",
                "overloaded",
                "fetch failed",
                "socket",
            ],
        )
    {
        return ProbeOutcome::Transient;
    }
    ProbeOutcome::Unknown
}

/// Quando ripetere la prova da soli; `None` = solo su richiesta o dopo un errore in uso.
pub fn next_probe_after(outcome: &ProbeOutcome, now: DateTime<Utc>) -> Option<i64> {
    let after = |d: Duration| Some((now + d).timestamp_millis());
    match outcome {
        ProbeOutcome::Ok => None,
        ProbeOutcome::DailyQuota => (now.date_naive() + Duration::days(1))
            .and_hms_opt(0, 0, 0)
            .map(|midnight| midnight.and_utc().timestamp_millis()),
        ProbeOutcome::RateLimited
        | ProbeOutcome::Transient
        | ProbeOutcome::TimedOut
        | ProbeOutcome::Unknown => after(Duration::minutes(30)),
        ProbeOutcome::NotInCatalog => after(Duration::hours(2)),
        ProbeOutcome::ToolsBroken => after(Duration::days(7)),
        ProbeOutcome::PrivacySetting { .. }
        | ProbeOutcome::AppOnly
        | ProbeOutcome::RegionBlocked
        | ProbeOutcome::PromptTooLarge
        | ProbeOutcome::Gone
        | ProbeOutcome::Paid
        | ProbeOutcome::Unconfigured
        | ProbeOutcome::ProviderDisabled => after(Duration::hours(24)),
    }
}

/// Esiti che valgono per tutto il provider: inutile provarne gli altri modelli.
pub fn applies_to_provider(outcome: &ProbeOutcome) -> bool {
    matches!(
        outcome,
        ProbeOutcome::ProviderDisabled | ProbeOutcome::Unconfigured | ProbeOutcome::DailyQuota
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn errori_reali_di_omp_e_dei_provider() {
        let cases: &[(&str, ProbeOutcome)] = &[
            (
                "Working...\n400 Every provider serving this model trains on request data. Turn on \"Allow paid endpoints that train on request data\" at https://opencode.ai/console/wrk_01/settings/privacy#training to use it. (type=invalid_request_error)",
                ProbeOutcome::PrivacySetting {
                    url: Some("https://opencode.ai/console/wrk_01/settings/privacy#training".into()),
                },
            ),
            (
                "Provider \"openrouter\" is disabled. Remove \"openrouter\" from disabledProviders to use \"openrouter/meta/muse-ember-1.1:free\".",
                ProbeOutcome::ProviderDisabled,
            ),
            (
                "Model \"opencode-go/does-not-exist-free\" not found\nRun `omp models find <pattern>` to search, or `omp models` to list all.",
                ProbeOutcome::NotInCatalog,
            ),
            (
                "error: No API key found for kilo.\n\nUse /login, set an API key environment variable, or create /Users/x/.omp/agent/agent.db",
                ProbeOutcome::Unconfigured,
            ),
            (
                "404 No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy",
                ProbeOutcome::PrivacySetting {
                    url: Some("https://openrouter.ai/settings/privacy".into()),
                },
            ),
            (
                "429 Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day",
                ProbeOutcome::DailyQuota,
            ),
            ("429 upstream_provider_shared_pool", ProbeOutcome::RateLimited),
            ("Codex error event: The usage limit has been reached (code=usage_limit_reached)", ProbeOutcome::DailyQuota),
            ("402 Insufficient credits. Add more using https://openrouter.ai/settings/credits", ProbeOutcome::Paid),
            ("403 Country, region, or territory not supported", ProbeOutcome::RegionBlocked),
            ("403 FreeTierError: free tier can only be used from within OpenCode", ProbeOutcome::AppOnly),
            ("400 err_free_prompt_cap", ProbeOutcome::PromptTooLarge),
            ("404 No endpoints found for stealth/old-model.", ProbeOutcome::Gone),
            ("503 Service Unavailable", ProbeOutcome::Transient),
            ("qualcosa di nuovo", ProbeOutcome::Unknown),
        ];
        for (text, expected) in cases {
            assert_eq!(&classify_failure(text), expected, "{text}");
        }
    }

    #[test]
    fn quota_giornaliera_si_riprova_alla_mezzanotte_utc() {
        let now = Utc.with_ymd_and_hms(2026, 12, 13, 21, 30, 0).unwrap();
        let midnight = Utc.with_ymd_and_hms(2026, 12, 14, 0, 0, 0).unwrap();
        assert_eq!(
            next_probe_after(&ProbeOutcome::DailyQuota, now),
            Some(midnight.timestamp_millis())
        );
        assert_eq!(next_probe_after(&ProbeOutcome::Ok, now), None);
    }
}
