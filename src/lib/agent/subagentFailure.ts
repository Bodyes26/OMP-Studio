/**
 * Causa leggibile di un subagente fermo (VSUB-010). Regole pure: si riconosce
 * solo cio' che omp o il provider dichiarano, il resto si mostra com'e'.
 */

import type { JobResult } from './notices.ts';
import { isQuotaExhaustedText } from './quotaRecovery.ts';

export type FailureKind = 'cancelled' | 'held' | 'requests' | 'denied' | 'credits' | 'limit' | 'retries' | 'network' | 'silent' | 'other';

export interface FailureCause {
	kind: FailureKind;
	provider?: string;
	/** Azzeramento del limite, solo se il provider ne dichiara l'ora. */
	resetsAt?: number;
	/** Tentativi esauriti, oppure richieste fatte. */
	count?: number;
	max?: number;
	/** Prima riga dell'errore, per le cause non riconosciute. */
	text: string;
}

export interface FailureGroup {
	key: string;
	cause: FailureCause;
	jobs: JobResult[];
}

/** Lettura nativa di `session_subagent_trace`. */
export interface SubagentTraceEvidence {
	lastTool: string | null;
	lastIntent: string | null;
	lastTarget: string | null;
	files: string[];
	ranCommands: boolean;
}

export function isStoppedSubagent(job: JobResult): boolean {
	return job.jobType === 'task' && (job.statusKind === 'failed' || job.statusKind === 'aborted');
}

export function failureCause(job: JobResult): FailureCause {
	const envelope = job.envelope;
	const source = (envelope ? envelope.abortReason || envelope.body || envelope.error : job.raw) ?? '';
	const selector = /\[([^\s\]/]+)\/[^\]]+\]/.exec(source);
	const provider = selector?.[1];
	const text = source.split('\n').find((line) => line.trim())?.trim().slice(0, 240) ?? '';
	const cause = (kind: FailureKind, extra: Partial<FailureCause> = {}): FailureCause => ({ kind, provider, text, ...extra });

	// Fermato da `studio-quota.ts`: il modello lo aveva chiesto l'utente (SUB-012).
	const held = /Studio did not start this subagent: ([^\s/]+)\/\S+ is out of quota/.exec(source);
	if (held) return cause('held', { provider: held[1] });
	const budget = /request budget exceeded \((\d+) requests; budget (\d+)\)/i.exec(source);
	if (budget) return cause('requests', { count: Number(budget[1]), max: Number(budget[2]) });
	if (job.statusKind === 'aborted' && /cancelled by caller|stopped by parent|interrupted by user/i.test(source)) return cause('cancelled');
	if (/insufficient credits|credit_balance_exhausted|billing_error/i.test(source)) return cause('credits');
	if (/PERMISSION_DENIED|\b40[13]\b|invalid api key|unauthorized/i.test(source)) return cause('denied');
	if (isQuotaExhaustedText(source) || /rate[_ ]limit/i.test(source)) {
		const reset = Date.parse(/(?:resets at|retry-after=)\s*(\d{4}-\d\d-\d\dT[\d:.]+Z)/i.exec(source)?.[1] ?? '');
		return cause('limit', Number.isNaN(reset) ? {} : { resetsAt: reset });
	}
	const retries = /retry budget exhausted after (\d+) retries/i.exec(source);
	if (retries) return cause('retries', { count: Number(retries[1]) });
	if (/ECONNRESET|ENOTFOUND|couldn't (?:connect|reach)|unable to reach|socket connection was closed|stream (?:ended|closed)/i.test(source)) return cause('network');
	if (!source || /ended without a final message/i.test(source)) return cause('silent');
	return cause('other');
}

/** Una voce per causa, nell'ordine in cui i subagenti si sono fermati. */
export function groupFailures(jobs: readonly JobResult[]): FailureGroup[] {
	const groups = new Map<string, FailureGroup>();
	for (const job of jobs) {
		if (!isStoppedSubagent(job)) continue;
		const cause = failureCause(job);
		// La frase mostra anche i numeri: si uniscono solo le voci che la condividono.
		const key = [cause.kind, cause.provider, cause.resetsAt, cause.count, cause.max, cause.kind === 'other' ? cause.text : ''].join('|');
		const group = groups.get(key);
		if (group) group.jobs.push(job);
		else groups.set(key, { key, cause, jobs: [job] });
	}
	return [...groups.values()];
}
