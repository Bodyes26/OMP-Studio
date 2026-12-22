/**
 * Quote per un client esterno (R-AGA-32): fornitore, percentuali e
 * azzeramenti. Email, id e organizzazione degli account non escono.
 *
 * Con piu' account vale il migliore, come nella chip di Studio: un account
 * esaurito non ferma il lavoro se un altro dello stesso fornitore ha quota.
 */

import { remainingFractionOf } from '#lib/quota/resolve.ts';
import type { QuotaReport } from '#lib/stores/quota.svelte.ts';
import type { AgentQuotaProvider } from './handler.ts';

const LOW_PERCENT = 15;

export function quotaProviders(reports: readonly QuotaReport[]): AgentQuotaProvider[] {
	const best = new Map<string, AgentQuotaProvider>();
	for (const report of reports) {
		if (!report.limits?.length) continue;
		const windows = report.limits.map((limit) => ({
			label: limit.window?.label ?? limit.label ?? limit.id ?? '',
			remainingPercent: limit.status === 'exhausted' ? 0 : Math.round(remainingFractionOf(limit) * 100),
			resetsAt: limit.window?.resetsAt ?? limit.resetsAt ?? null
		}));
		const remainingPercent = Math.min(...windows.map((window) => window.remainingPercent));
		const current = best.get(report.provider);
		if (current && (current.remainingPercent ?? 0) >= remainingPercent) continue;
		best.set(report.provider, {
			provider: report.provider,
			state: remainingPercent <= 0 ? 'exhausted' : remainingPercent < LOW_PERCENT ? 'low' : 'ok',
			remainingPercent,
			windows
		});
	}
	return [...best.values()];
}
