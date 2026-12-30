/**
 * Logica condivisa della palette `@`/`/` (SuggestPanel) fra i due editor di prompt
 * a badge: il composer della chat e il Task Editor. Qui stanno le parti pure
 * (costruzione delle voci, riconoscimento delle skill, tasti di navigazione);
 * ogni editor tiene il proprio stato e decide cosa fare alla scelta.
 */
import type { AvailableCommand } from './wire';
import type { RankedFileItem } from './fileMention';
import type { SuggestionItem } from './components/SuggestPanel.svelte';
import type { ReferenceKind } from './referenceSyntax.ts';

/** Larghezza della palette: deve coincidere con .suggest-panel in SuggestPanel.svelte. */
export const SUGGEST_WIDTH = 440;

/**
 * Ordine della palette `/`, comune a Studio e Remote (CMP-090). Il nome scritto
 * per intero viene prima, poi i piu' usati; a parita' chi comincia con la
 * query, i comandi prima delle skill e infine l'ordine del catalogo.
 */
export function rankCommands<T>(
	items: readonly T[],
	query: string,
	read: (item: T) => { names: readonly string[]; isSkill: boolean; uses: number }
): T[] {
	const lower = query.toLowerCase();
	return items
		.map((item) => {
			const { names, isSkill, uses } = read(item);
			const lowered = names.map((name) => name.toLowerCase());
			return {
				item,
				isSkill,
				uses,
				exact: lowered.includes(lower),
				starts: lowered.some((name) => name.startsWith(lower))
			};
		})
		.sort((a, b) =>
			Number(b.exact) - Number(a.exact) ||
			b.uses - a.uses ||
			Number(b.starts) - Number(a.starts) ||
			Number(a.isSkill) - Number(b.isSkill))
		.map(({ item }) => item);
}

/** Comandi che corrispondono alla query, nell'ordine di `rankCommands`. */
export function commandSuggestions(
	commands: AvailableCommand[],
	query: string,
	uses: (command: AvailableCommand) => number = () => 0
): SuggestionItem[] {
	const lower = query.toLowerCase();
	const namesOf = (command: AvailableCommand) => [command.name, ...(command.aliases ?? [])];
	const matches = commands.filter((command) => namesOf(command).some((name) => name.toLowerCase().includes(lower)));
	return rankCommands(matches, query, (command) => ({
		names: namesOf(command),
		isSkill: command.source === 'skill',
		uses: uses(command)
	})).map((command): SuggestionItem => ({ kind: 'cmd', command, isSkill: command.source === 'skill' }));
}

export function fileSuggestions(ranked: RankedFileItem[]): SuggestionItem[] {
	return ranked.map((item) => ({ kind: 'file', item }));
}

/** Voce di riferimento pronta per la palette unificata: label e wire text. */
export interface ReferenceSuggestionInput {
	category: ReferenceKind;
	/** Locator stabile dell'oggetto (senza prefisso `@ref:`). */
	id: string;
	label: string;
	/** Testo wire canonico inserito nel composer. */
	wire: string;
	hint?: string;
}

export function referenceSuggestionsFrom(inputs: readonly ReferenceSuggestionInput[]): SuggestionItem[] {
	return inputs.map((item) => ({
		kind: 'reference',
		category: item.category,
		id: item.id,
		label: item.label,
		wire: item.wire,
		...(item.hint ? { hint: item.hint } : {})
	}));
}

/** Vero se `name` (con o senza prefisso `skill:`) e' una skill del catalogo. */
export function isSkillName(commands: AvailableCommand[], name: string): boolean {
	const clean = name.replace(/^skill:/, '');
	const found = commands.find((c) => c.name.toLowerCase() === clean.toLowerCase());
	return found?.source === 'skill' || name.startsWith('skill:');
}

export type SuggestKeyAction =
	| { kind: 'move'; index: number }
	| { kind: 'pick' }
	| { kind: 'dismiss' };

/**
 * Traduce un tasto in un'azione sulla palette aperta (frecce, Invio/Tab, Esc).
 * Restituisce null per i tasti che appartengono all'editor.
 */
export function suggestKeyAction(e: KeyboardEvent, count: number, index: number): SuggestKeyAction | null {
	if (count === 0) return null;
	switch (e.key) {
		case 'ArrowDown':
			e.preventDefault();
			return { kind: 'move', index: (index + 1) % count };
		case 'ArrowUp':
			e.preventDefault();
			return { kind: 'move', index: (index - 1 + count) % count };
		case 'Enter':
		case 'Tab':
			e.preventDefault();
			return { kind: 'pick' };
		case 'Escape':
			e.preventDefault();
			return { kind: 'dismiss' };
		default:
			return null;
	}
}
