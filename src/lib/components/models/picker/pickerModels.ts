/** Regole comuni a tutti i selettori dei modelli, senza dipendenze da store. */
import { getEffectiveProvider, getEffectiveSelector, type SharedModelItem } from '../modelPicker.ts';
import { remainingFractionOf, shortestWindowLimit } from '#lib/quota/resolve.ts';
import { providersMatch } from '#lib/quota/providers.ts';
import type { QuotaReport } from '#lib/stores/quota.svelte.ts';

/** Apple Intelligence sta solo in Assistente: 4,1K di contesto non reggono una chat. */
const NEVER_SELECTABLE = new Set(['apple']);

/**
 * Una voce per modello: lo stesso selettore arriva ripetuto quando piu' account
 * lo offrono. Esclude i modelli nascosti, tranne quello in uso.
 */
export function selectableModels<T extends SharedModelItem>(
	catalog: readonly T[],
	hidden: readonly string[],
	inUse = ''
): T[] {
	const hiddenSet = new Set(hidden);
	const seen = new Set<string>();
	const out: T[] = [];
	for (const model of catalog) {
		const selector = getEffectiveSelector(model);
		if (seen.has(selector) || NEVER_SELECTABLE.has(getEffectiveProvider(model))) continue;
		const current = inUse === selector || inUse.startsWith(`${selector}:`);
		if (hiddenSet.has(selector) && !current) continue;
		seen.add(selector);
		out.push(model);
	}
	return out;
}

export interface ModelFilters {
	free: boolean;
	vision: boolean;
	reasoning: boolean;
}

export function isFreeModel(model: SharedModelItem): boolean {
	const { input, output } = model.cost ?? {};
	return (input !== undefined || output !== undefined) && !input && !output;
}

/** Prezzo per milione di token, `null` se il catalogo non lo dice. */
export function priceLabel(model: SharedModelItem, freeLabel: string): string | null {
	const { input, output } = model.cost ?? {};
	if (input === undefined && output === undefined) return null;
	if (isFreeModel(model)) return freeLabel;
	const money = (value?: number) => (value === undefined ? '-' : `$${value.toFixed(2)}`);
	return `${money(input)}/${money(output)}`;
}

/** Provider la cui finestra piu' breve e' finita su ogni account noto. */
export function exhaustedProviders(providers: Iterable<string>, reports: readonly QuotaReport[]): Set<string> {
	const out = new Set<string>();
	for (const provider of new Set(providers)) {
		let accounts = 0;
		let exhausted = 0;
		for (const report of reports) {
			if (!providersMatch(report.provider, provider) || !report.limits?.length) continue;
			const shortest = shortestWindowLimit(report.limits);
			if (!shortest) continue;
			accounts++;
			if (shortest.status === 'exhausted' || remainingFractionOf(shortest) <= 0.001) exhausted++;
		}
		if (accounts > 0 && accounts === exhausted) out.add(provider);
	}
	return out;
}
