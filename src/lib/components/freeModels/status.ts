/**
 * Testi e toni degli stati dei modelli gratuiti, in un solo posto.
 *
 * La fila del pool, il gruppo «Fuori dal pool», la scheda del provider e
 * l'avviso globale usano le stesse frasi: un esito non deve cambiare nome a
 * seconda di dove lo si legge.
 */
import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import type { Exclusion, ProbeOutcome, RowStatus } from '#lib/freeModels/types.ts';

/** Il tono sta nel segno colorato, mai nel testo (Outcome-Only Color Rule). */
export type StatusTone = 'ok' | 'warn' | 'danger' | 'muted';

export function probeText(outcome: ProbeOutcome): string {
	switch (outcome.kind) {
		case 'ok':
			return m.free_probe_ok();
		case 'toolsBroken':
			return m.free_probe_tools_broken();
		case 'privacySetting':
			return m.free_probe_privacy();
		case 'appOnly':
			return m.free_probe_app_only();
		case 'regionBlocked':
			return m.free_probe_region_blocked();
		case 'dailyQuota':
			return m.free_probe_daily_quota();
		case 'rateLimited':
			return m.free_probe_rate_limited();
		case 'promptTooLarge':
			return m.free_probe_prompt_too_large();
		case 'gone':
			return m.free_probe_gone();
		case 'notInCatalog':
			return m.free_probe_not_in_catalog();
		case 'paid':
			return m.free_probe_paid();
		case 'unconfigured':
			return m.free_probe_unconfigured();
		case 'providerDisabled':
			return m.free_probe_provider_disabled();
		case 'transient':
			return m.free_probe_transient();
		case 'timedOut':
			return m.free_probe_timed_out();
		default:
			return m.free_probe_unknown();
	}
}

export function exclusionText(exclusion: Exclusion): string {
	switch (exclusion.kind) {
		case 'noTools':
			return m.free_status_ineligible_no_tools();
		case 'notText':
			return m.free_status_ineligible_not_text();
		case 'contextTooSmall':
			return m.free_status_ineligible_context_small({ context: formatContext(exclusion.context) });
		case 'contextUnknown':
			return m.free_status_ineligible_context_unknown();
		case 'expired':
			return m.free_status_expired({ date: formatDay(exclusion.on) });
		default: {
			// Nuova variante del backend: il tipo `never` ferma il compilatore.
			const exhaustive: never = exclusion;
			return exhaustive;
		}
	}
}

export function probeTone(outcome: ProbeOutcome | null | undefined): StatusTone {
	if (!outcome) return 'muted';
	switch (outcome.kind) {
		case 'ok':
			return 'ok';
		case 'privacySetting':
			return 'warn';
		case 'rateLimited':
		case 'dailyQuota':
		case 'transient':
		case 'timedOut':
		case 'unconfigured':
			return 'warn';
		case 'toolsBroken':
		case 'regionBlocked':
		case 'promptTooLarge':
		case 'gone':
		case 'paid':
		case 'appOnly':
		case 'notInCatalog':
		case 'providerDisabled':
		case 'unknown':
			return 'danger';
		default: {
			const exhaustive: never = outcome;
			return exhaustive;
		}
	}
}

export function rowStatusText(status: RowStatus): string {
	switch (status.kind) {
		case 'active':
			return m.free_status_active();
		case 'degraded':
			return status.outcome
				? m.free_status_degraded_reason({ reason: probeText(status.outcome) })
				: m.free_status_degraded();
		case 'quota':
			return status.until
				? m.free_status_quota_until({ time: formatClock(status.until) })
				: m.free_status_quota();
		case 'reserve':
			return m.free_status_reserve();
		case 'untested':
			return m.free_status_untested();
		case 'ineligible':
			return exclusionText(status.exclusion);
		case 'failed':
			return status.retryAfter
				? m.free_status_failed_retry({
						reason: probeText(status.outcome),
						time: formatClock(status.retryAfter)
					})
				: probeText(status.outcome);
		case 'removed':
			return m.free_status_removed({ date: formatDateTime(status.since) });
		case 'userExcluded':
			return m.free_status_user_excluded();
		case 'providerDisabled':
			return m.free_status_provider_disabled();
		case 'preempted':
			return m.free_status_preempted({ key: status.key });
		case 'denied':
			return status.reason;
		case 'needsFreeAccount':
			return m.free_status_needs_free_account();
		case 'trialBills':
			return m.free_status_trial_bills();
		default: {
			const exhaustive: never = status;
			return exhaustive;
		}
	}
}

/** Posizione nel pool (0-based); `null` per i modelli che ne restano fuori. */
export function statusPosition(status: RowStatus): number | null {
	switch (status.kind) {
		case 'active':
		case 'degraded':
		case 'quota':
			return status.position;
		default:
			return null;
	}
}

export function rowStatusTone(status: RowStatus): StatusTone {
	switch (status.kind) {
		case 'active':
			return 'ok';
		case 'degraded':
		case 'quota':
		case 'failed':
		case 'preempted':
		case 'needsFreeAccount':
		case 'trialBills':
			return 'warn';
		case 'ineligible':
		case 'removed':
		case 'denied':
			return 'danger';
		case 'reserve':
		case 'untested':
		case 'userExcluded':
		case 'providerDisabled':
			return 'muted';
		default: {
			const exhaustive: never = status;
			return exhaustive;
		}
	}
}

/** Perche' un modello e' uscito dal pool, in una frase breve. */
export function poolDepartureReason(status: RowStatus | null): string {
	if (!status) return m.free_notice_removed_fallback();
	switch (status.kind) {
		case 'removed':
			return m.free_status_removed({ date: formatDateTime(status.since) });
		case 'ineligible':
			return exclusionText(status.exclusion);
		case 'quota':
			return status.until
				? m.free_status_quota_until({ time: formatClock(status.until) })
				: m.free_status_quota();
		case 'failed':
			return probeText(status.outcome);
		case 'providerDisabled':
			return m.free_status_provider_disabled();
		case 'userExcluded':
			return m.free_status_user_excluded();
		case 'denied':
			return status.reason;
		case 'preempted':
			return m.free_status_preempted({ key: status.key });
		case 'needsFreeAccount':
			return m.free_status_needs_free_account();
		case 'trialBills':
			return m.free_status_trial_bills();
		case 'active':
		case 'degraded':
		case 'reserve':
		case 'untested':
			return m.free_notice_removed_fallback();
		default: {
			const exhaustive: never = status;
			return exhaustive;
		}
	}
}

/** Data (YYYY-MM-DD) senza fuso orario: il giorno dichiarato dal provider e' quello. */
export function formatDay(date: string | null | undefined): string {
	if (!date) return '';
	const day = date.length > 10 ? date.slice(0, 10) : date;
	const parsed = new Date(`${day}T00:00:00Z`);
	if (Number.isNaN(parsed.getTime())) return day;
	return new Intl.DateTimeFormat(getLocale() || 'en', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC'
	}).format(parsed);
}

export function formatClock(ms: number | null | undefined): string {
	if (!ms) return '';
	const date = new Date(ms);
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat(getLocale() || 'en', { hour: '2-digit', minute: '2-digit' }).format(date);
}

export function formatDateTime(ms: number | null | undefined): string {
	if (!ms) return '';
	const date = new Date(ms);
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat(getLocale() || 'en', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

export function formatContext(tokens: number | null | undefined): string {
	if (!tokens) return '';
	if (tokens >= 1_000_000) return `${Math.round(tokens / 1_000_000)}M`;
	if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
	return String(tokens);
}
