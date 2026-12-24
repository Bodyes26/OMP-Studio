import type { SuggestionItem } from './components/SuggestPanel.svelte';

/**
 * Identita' stabile di una voce della palette: tipo piu' valore inserito.
 * Sopravvive al riordino o all'aggiunta di voci nello stesso elenco.
 */
export function suggestionIdentity(item: SuggestionItem): string {
	switch (item.kind) {
		case 'file':
			return `file:${item.item.path}`;
		case 'reference':
			return `reference:${item.wire}`;
		case 'cmd':
			return `cmd:${item.isSkill ? 'skill:' : ''}${item.command.name}`;
		default:
			return `${item.kind}:${item.value}`;
	}
}

/** Indice della voce selezionata nella nuova lista, 0 se non c'e' piu'. */
export function preservedSuggestionIndex(
	previousItems: readonly SuggestionItem[],
	previousIndex: number,
	nextItems: readonly SuggestionItem[]
): number {
	const selected = previousItems[previousIndex];
	if (!selected) return 0;
	const identity = suggestionIdentity(selected);
	const found = nextItems.findIndex((item) => suggestionIdentity(item) === identity);
	return found >= 0 ? found : 0;
}
