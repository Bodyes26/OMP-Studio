/**
 * Quota residua per finestra del modello che scrive un titolo. Il cancello dei
 * job dice solo se si aspetta: per mostrare «oggi resta il X%» lo si interroga
 * con una riserva oltre il 100% su una finestra sola, che cosi' risponde col suo residuo.
 */
import { evaluateQuotaGate, type QuotaGateInput } from '#lib/stores/backgroundJobsHelpers.ts';

export function windowRemaining(
	input: Pick<QuotaGateInput, 'modelOverride' | 'modelRoles' | 'knownSelectors' | 'catalog' | 'reports'>,
	window: 'short' | 'weekly'
): number | null {
	const result = evaluateQuotaGate({
		...input,
		quotaShortPct: window === 'short' ? 101 : 0,
		quotaWeeklyPct: window === 'weekly' ? 101 : 0,
		quotaOtherPct: 0
	});
	return result.reason === 'quotaFloor' ? (result.quota?.remainingPct ?? null) : null;
}
