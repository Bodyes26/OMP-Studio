import { m } from '#lib/paraglide/messages.js';
import { i18n } from '#lib/i18n/i18n.svelte.ts';
import { providerLabel } from '#lib/components/setup/setupProviders.ts';
import type { FailureCause } from './subagentFailure';

function clock(at: number): string {
	const date = new Date(at);
	const today = date.toDateString() === new Date().toDateString();
	return i18n.formatDate(date, today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' });
}

/** Causa di un subagente fermo, uguale in chat e nel riquadro (VSUB-010). */
export function failureText(cause: FailureCause): string {
	const provider = providerLabel(cause.provider) || m.subagent_failure_provider();
	switch (cause.kind) {
		case 'cancelled': return m.subagent_failure_cancelled();
		case 'held': return m.subagent_failure_held({ provider });
		case 'requests': return m.subagent_failure_requests({ count: cause.count ?? 0, max: cause.max ?? 0 });
		case 'denied': return m.subagent_failure_denied({ provider });
		case 'credits': return m.subagent_failure_credits({ provider });
		case 'limit': return cause.resetsAt
			? m.subagent_failure_limit_reset({ provider, when: clock(cause.resetsAt) })
			: m.subagent_failure_limit({ provider });
		case 'retries': return m.subagent_failure_retries({ provider, count: cause.count ?? 0 });
		case 'network': return m.subagent_failure_network({ provider });
		case 'silent': return m.subagent_failure_silent();
		default: return cause.text;
	}
}
