/**
 * Modalita' di `/compact`, specchio di `session/compact-modes.ts` di omp.
 *
 * L'RPC `compact` non porta la modalita': per forzarne una Studio manda a omp
 * la stessa riga che scrive la TUI (`/compact snapcompact`), che omp risolve
 * come comando slash ACP. Senza modalita' vale `compaction.strategy` di omp
 * (snapcompact di default, con ripiego sul riepilogo se il modello e' solo
 * testo): lo stesso comportamento della TUI.
 */

import { m as msg } from '#lib/paraglide/messages.js';

export type CompactMode = 'soft' | 'remote' | 'snapcompact' | 'smolscan' | 'shake' | 'spotlight';

/** Modalita' proposte dalla scheda di scelta. */
export const COMPACT_MODES: readonly CompactMode[] = ['snapcompact', 'soft', 'remote'];

/** Valide solo se scritte: omp le suggerisce nei propri errori e ne verifica i requisiti. */
const TYPED_MODES: readonly CompactMode[] = [...COMPACT_MODES, 'smolscan', 'shake', 'spotlight'];

/** Esito di una compattazione: l'RPC `compact` risponde con tutti i campi, il comando slash solo con i token. */
export interface CompactResult {
	summary?: string;
	shortSummary?: string;
	tokensBefore?: number;
	tokensAfter?: number;
	firstKeptEntryId?: string;
}

export type ParsedCompactArgs = { mode?: CompactMode; instructions?: string } | { error: string };

/** Come `parseCompactArgs` di omp: il primo token e' la modalita' solo se la nomina. */
export function parseCompactArgs(args: string): ParsedCompactArgs {
	const trimmed = args.trim();
	if (!trimmed) return {};
	const space = trimmed.search(/\s/);
	const first = (space === -1 ? trimmed : trimmed.slice(0, space)).toLowerCase();
	const mode = TYPED_MODES.find((candidate) => candidate === first);
	if (!mode) return { instructions: trimmed };
	const focus = space === -1 ? '' : trimmed.slice(space + 1).trim();
	if (mode === 'snapcompact' && focus) {
		return { error: msg.l10n_agent_compact_snapcompact_no_focus() };
	}
	return { mode, instructions: focus || undefined };
}

/** La riga che omp interpreta come comando slash. */
export function compactCommandLine(mode: CompactMode, instructions?: string): string {
	return instructions ? `/compact ${mode} ${instructions}` : `/compact ${mode}`;
}

/**
 * La scheda di scelta serve solo quando c'e' davvero da scegliere: modello con
 * input immagine (snapcompact possibile), nessuna modalita' gia' indicata e
 * nessun focus (il focus implica un riepilogo diretto da LLM).
 */
export function needsCompactChoice(parsed: { mode?: CompactMode; instructions?: string }, modelHasImages: boolean): boolean {
	return modelHasImages && !parsed.mode && !parsed.instructions;
}

/** Estrae i token dall'esito testuale, es. `Snapcompacted. Tokens: A -> B (saved C).` */
export function parseCompactOutput(text: string): { tokensBefore?: number; tokensAfter?: number; failed?: string } {
	const failed = /^\S+ failed:\s*(.+)/m.exec(text);
	if (failed) return { failed: failed[1].trim() };
	const tokens = /Tokens:\s*(\d+)\s*->\s*(\d+)/.exec(text);
	if (!tokens) return {};
	return { tokensBefore: Number(tokens[1]), tokensAfter: Number(tokens[2]) };
}

/** `manual_compaction_end` di omp. */
export interface CompactionEnd {
	result?: CompactResult;
	aborted?: boolean;
	skipped?: boolean;
	errorMessage?: string;
}

export type CompactOutcome = { kind: 'done'; result: CompactResult } | { kind: 'cancelled' } | { kind: 'failed'; error: string };

/**
 * Esito di `/compact <modo>`: l'evento di fine dice com'e' andata, il testo
 * porta i token rimasti. Un omp che non manda l'evento lascia solo il testo.
 */
export function compactOutcome(end: CompactionEnd | null, output: string): CompactOutcome {
	const { failed, ...tokens } = parseCompactOutput(output);
	if (end?.aborted) return { kind: 'cancelled' };
	const error = end?.errorMessage || failed || (end?.skipped ? 'Nothing to compact' : null);
	if (error) return { kind: 'failed', error };
	return { kind: 'done', result: { ...end?.result, ...tokens } };
}
