/**
 * Modello puro del gruppo di esecuzione (Gate R32 - C10/C11).
 *
 * Separa la logica di lettura dalla resa Svelte: righe, batch paralleli,
 * conteggi, finestra dal vivo e citazione compatta di un comando.
 */

import type { AssistantEntry, ToolEntry } from '../session.svelte';
import {
	categorizeTool,
	summarizeThinking,
	type ToolCategory,
	type ToolSummary
} from './categories';
import { originalCommand } from './pace';
import { asRecord, num, str } from './types';

export type ToolGroupEntry = ToolEntry | AssistantEntry;

export interface ToolGroupRow {
	id: string | number;
	kind: 'tool' | 'think';
	entry: ToolGroupEntry;
	summary: ToolSummary;
	running: boolean;
	fail: boolean;
	par: boolean;
}

export const LIVE_WINDOW_SIZE = 5;

/** Testo dei blocchi thinking di un AssistantEntry. */
export function thinkingText(entry: AssistantEntry): string {
	const chunks: string[] = [];
	for (const block of entry.blocks) {
		if (block.type === 'thinking' && 'text' in block && typeof block.text === 'string') {
			chunks.push(block.text);
		}
	}
	return chunks.join('\n\n');
}

/**
 * Due chiamate consecutive appartengono allo stesso batch parallelo solo con
 * un segnale esplicito (`batchId`, `_par`) o con un'evidenza reale di
 * sovrapposizione: la seconda parte mentre la prima e' ancora in esecuzione
 * (o prima del suo risultato). La sola vicinanza temporale non basta.
 */
export function isParallelWithPrevious(curr: ToolGroupEntry, prev: ToolGroupEntry): boolean {
	if (curr.kind !== 'tool' || prev.kind !== 'tool') return false;
	const currTool = curr as ToolEntry;
	const prevTool = prev as ToolEntry;

	// Flag esplicito da argomenti o proprietà (usato dai test con eventi sintetici)
	if (currTool.args?._par === true) return true;
	if ('par' in currTool && currTool.par === true) return true;

	// Stesso batchId esplicito
	if (
		'batchId' in currTool &&
		'batchId' in prevTool &&
		currTool.batchId !== undefined &&
		currTool.batchId !== null &&
		currTool.batchId === prevTool.batchId
	) {
		return true;
	}

	const currStart = currTool.startedAt;
	const prevStart = prevTool.startedAt;
	if (!(currStart > 0 && prevStart > 0) || currStart < prevStart) return false;

	// Intervallo del precedente noto: la chiamata successiva inizia prima che finisca.
	if (prevTool.endedAt !== undefined) return currStart < prevTool.endedAt;
	// Precedente ancora in corso: la nuova chiamata parte davvero in parallelo.
	return prevTool.running === true;
}

/** Costruisce le righe normalizzate del gruppo, mantenendo thinking e tool. */
export function buildToolGroupRows(
	entries: ToolGroupEntry[],
	activeAssistantId: number | null = null
): ToolGroupRow[] {
	const out: ToolGroupRow[] = [];
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		const prev = i > 0 ? entries[i - 1] : null;
		const par = prev ? isParallelWithPrevious(entry, prev) : false;

		if (entry.kind === 'tool') {
			const summary = categorizeTool({
				toolName: entry.toolName,
				args: entry.args,
				result: entry.result,
				running: entry.running,
				waitContext: entry.waitContext
			});
			out.push({
				id: entry.id,
				kind: 'tool',
				entry,
				summary,
				running: entry.running,
				fail: summary.fail ?? false,
				par
			});
		} else if (entry.kind === 'assistant') {
			const text = thinkingText(entry);
			const running = activeAssistantId != null && entry.id === activeAssistantId;
			// Un messaggio con le sole chiamate non ha ragionamento da mostrare.
			if (!text && !running) continue;
			const summary = summarizeThinking(text);
			out.push({
				id: entry.id,
				kind: 'think',
				entry,
				summary,
				running,
				fail: false,
				par: false
			});
		}
	}
	return out;
}

/** Raggruppa le righe in batch paralleli secondo il flag `par`. */
export function batchRows(rows: ToolGroupRow[]): ToolGroupRow[][] {
	const batches: ToolGroupRow[][] = [];
	for (const row of rows) {
		const cur = batches[batches.length - 1];
		if (cur && row.par) {
			cur.push(row);
		} else {
			batches.push([row]);
		}
	}
	return batches;
}

export interface ToolGroupStats {
	counts: Partial<Record<ToolCategory, number>>;
	totalAdd: number;
	totalDel: number;
	failedCount: number;
	callCount: number;
	activityCount: number;
	failedReasons: string[];
}

/**
 * Conteggi del riepilogo. `callCount` conta solo le chiamate tool: il
 * ragionamento resta un'attività visibile ma non una chiamata.
 */
export function summarizeRows(rows: ToolGroupRow[]): ToolGroupStats {
	const counts: Partial<Record<ToolCategory, number>> = {};
	let totalAdd = 0;
	let totalDel = 0;
	let failedCount = 0;
	let callCount = 0;
	const failedReasons: string[] = [];

	for (const row of rows) {
		counts[row.summary.category] = (counts[row.summary.category] ?? 0) + 1;
		if (row.kind === 'tool') callCount++;
		if (row.summary.diff) {
			totalAdd += row.summary.diff[0];
			totalDel += row.summary.diff[1];
		}
		if (row.fail) {
			failedCount++;
			if (row.summary.errorReason) failedReasons.push(row.summary.errorReason);
		}
	}

	return {
		counts,
		totalAdd,
		totalDel,
		failedCount,
		callCount,
		activityCount: rows.length,
		failedReasons
	};
}

export interface ToolGroupWindow {
	visible: ToolGroupRow[];
	hiddenCount: number;
	hiddenCallCount: number;
}

/**
 * Ultime `limit` attività; il conteggio nascosto segue le righe, non solo le
 * chiamate. Le righe `pinned` (per esempio un'attesa da annullare) restano
 * visibili anche se piu' vecchie della finestra.
 */
export function sliceLiveWindow(
	rows: ToolGroupRow[],
	limit = LIVE_WINDOW_SIZE,
	pinned?: (row: ToolGroupRow) => boolean
): ToolGroupWindow {
	if (rows.length <= limit) {
		return { visible: rows, hiddenCount: 0, hiddenCallCount: 0 };
	}
	const start = rows.length - limit;
	if (!pinned) {
		const hidden = rows.slice(0, start);
		return {
			visible: rows.slice(start),
			hiddenCount: hidden.length,
			hiddenCallCount: hidden.filter((row) => row.kind === 'tool').length
		};
	}
	const visible: ToolGroupRow[] = [];
	const hidden: ToolGroupRow[] = [];
	for (let i = 0; i < rows.length; i += 1) {
		if (i >= start || pinned(rows[i])) visible.push(rows[i]);
		else hidden.push(rows[i]);
	}
	return {
		visible,
		hiddenCount: hidden.length,
		hiddenCallCount: hidden.filter((row) => row.kind === 'tool').length
	};
}

/** Storico chiuso di default; dal vivo aperto. La scelta manuale vince sempre. */
export function isGroupOpen(live: boolean, manual: boolean | null): boolean {
	return manual ?? live;
}

/** Righe mostrate: ultime cinque dal vivo, tutte quando lo storico è aperto o si espande. */
export function visibleGroupRows(
	rows: ToolGroupRow[],
	options: { live: boolean; showAllLive: boolean; limit?: number; pinned?: (row: ToolGroupRow) => boolean }
): ToolGroupWindow {
	if (!options.live || options.showAllLive) {
		return { visible: rows, hiddenCount: 0, hiddenCallCount: 0 };
	}
	return sliceLiveWindow(rows, options.limit ?? LIVE_WINDOW_SIZE, options.pinned);
}

/**
 * Estratto citabile di un comando: comando e codice di uscita, mai il log.
 * Usa la stessa forma delle righe di traccia (`exit N`).
 */
export function commandCitation(entry: ToolEntry): string | undefined {
	if (entry.kind !== 'tool') return undefined;
	const args = entry.args ?? {};
	const command = originalCommand(str(args.command) ?? str(args.cmd));
	if (!command) return undefined;
	const details = asRecord(entry.result?.details);
	const exitCode = num(details?.exitCode) ?? num(details?.code);
	const lines = [`$ ${command.trim()}`];
	if (exitCode !== undefined) lines.push(`exit ${exitCode}`);
	return lines.join('\n');
}
