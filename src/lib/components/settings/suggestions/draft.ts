/** Bozza dell'editor di un suggerimento; `id` null = nuovo. */
export interface SuggestionDraft {
	id: string | null;
	label: string;
	prompt: string;
	dirty: boolean;
}

export const LABEL_MAX = 28;

export function newSuggestionId(): string {
	return `sug_custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}
