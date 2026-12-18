/**
 * Segnalibri della conversazione per la rotaia dei tick e per la richiesta
 * fissata in alto. Funzioni pure piu' un indice incrementale: le entry si
 * visitano una volta sola quando compaiono, come in `TranscriptIndex`, cosi'
 * il costo per giro non cresce con la lunghezza della sessione.
 *
 * Le voci nascoste (ragionamento interno senza risposta, chiamate
 * `studio_headsup`, tool operativi raggruppati) non diventano segnalibri:
 * leggerle qui vorrebbe dire offrire una seek che non ha una riga da mostrare.
 */

import type { AssistantEntry, ToolEntry, TranscriptEntry } from './session.svelte';
import { isHeadsUpToolEntry } from './turnHeadsUp';
import { categoryForTool } from './tools/categories';
import { splitMessageAndEditorContext } from '../editor/editorContextParsing';

export type TimelineMarkKind = 'user' | 'assistant' | 'ask' | 'answer' | 'activity' | 'code';

export interface TimelineMark {
	entryId: number;
	/** Posizione nella storia di origine, per caricare una sola finestra. */
	entryIndex: number;
	kind: TimelineMarkKind;
	entry: TranscriptEntry;
	/** Indice del blocco nella risposta, non nella conversazione. */
	codeIndex?: number;
	preview?: string;
}

/** Misura di una riga presente nel DOM, in coordinate del contenuto. */
export interface TimelineMetric {
	/** Indice del segnalibro nell'elenco completo. */
	index: number;
	entryId: number;
	top: number;
	bottom: number;
	height: number;
}

/** Punto di lettura da ripristinare dopo un salto dalla rotaia. */
export interface TimelineReturnPoint {
	entryId: number | null;
	gap: number;
	y: number;
}

const PREVIEW_MAX_CHARS = 220;

/** True se la risposta contiene testo per l'utente o un'immagine. */
export function hasAssistantResponseContent(entry: AssistantEntry): boolean {
	if (entry.hasResponseContent !== undefined) return entry.hasResponseContent;
	return entry.blocks.some(
		(block) => (block.type === 'text' && block.text.trim().length > 0) || block.type === 'image'
	);
}

/**
 * Classifica una entry come messaggio visibile nella chat. Null per le voci
 * che restano dentro un gruppo, per i tool operativi e per i messaggi nascosti.
 */
export function timelineKindOf(entry: TranscriptEntry): TimelineMarkKind | null {
	if (entry.kind === 'user') return 'user';
	if (entry.kind === 'assistant') return hasAssistantResponseContent(entry) ? 'assistant' : null;
	if (entry.kind === 'tool') {
		if (isHeadsUpToolEntry(entry)) return null;
		return categoryForTool(entry.toolName) === 'ask' ? 'ask' : null;
	}
	if (entry.kind === 'guided-goal' && (entry.part === 'command' || entry.part === 'answer')) {
		return 'user';
	}
	return null;
}

/** Etichetta oraria locale `HH:MM`; vuota quando la entry non ha un tempo. */
export function formatTimelineTime(ts: number | undefined): string {
	if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '';
	const date = new Date(ts);
	const hours = String(date.getHours()).padStart(2, '0');
	const minutes = String(date.getMinutes()).padStart(2, '0');
	return `${hours}:${minutes}`;
}

export function timelineMarkTime(entry: TranscriptEntry): string {
	let ts: number | undefined;
	if (entry.kind === 'user' || entry.kind === 'assistant') ts = entry.messageTs;
	else if (entry.kind === 'tool') ts = entry.endedAt ?? entry.startedAt;
	return formatTimelineTime(ts);
}

function normalizePreview(text: string, maxChars: number): string {
	const flat = text.replace(/\s+/g, ' ').trim();
	if (flat.length <= maxChars) return flat;
	return `${flat.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function assistantPreview(entry: AssistantEntry, maxChars: number): string {
	const parts: string[] = [];
	let length = 0;
	for (const block of entry.blocks) {
		if (block.type !== 'text') continue;
		const text = block.text.trim();
		if (!text) continue;
		const slice = text.length > maxChars ? text.slice(0, maxChars) : text;
		parts.push(slice);
		length += slice.length + 1;
		if (length >= maxChars) break;
	}
	return parts.join(' ');
}

function askPreview(entry: ToolEntry): string {
	const args = entry.args as Record<string, unknown> | undefined;
	const question = args?.question;
	if (typeof question === 'string') return question;
	const questions = args?.questions;
	if (Array.isArray(questions)) {
		for (const item of questions) {
			if (!item || typeof item !== 'object') continue;
			const record = item as Record<string, unknown>;
			if (typeof record.question === 'string') return record.question;
			if (typeof record.header === 'string') return record.header;
		}
	}
	const title = args?.title;
	if (typeof title === 'string') return title;
	const details = entry.result?.details;
	if (details && typeof details === 'object' && !Array.isArray(details)) {
		const record = details as Record<string, unknown>;
		if (typeof record.question === 'string') return record.question;
		if (Array.isArray(record.results)) {
			for (const item of record.results) {
				if (!item || typeof item !== 'object') continue;
				const result = item as Record<string, unknown>;
				if (typeof result.question === 'string') return result.question;
			}
		}
	}
	return '';
}

/** Testo breve per l'anteprima al passaggio sulla rotaia, senza contesto editor. */
export function timelineMarkText(entry: TranscriptEntry, maxChars = PREVIEW_MAX_CHARS): string {
	let raw = '';
	if (entry.kind === 'user') {
		const clean = splitMessageAndEditorContext(entry.content).userMessage;
		raw = clean || entry.content;
	} else if (entry.kind === 'assistant') {
		raw = assistantPreview(entry, maxChars);
	} else if (entry.kind === 'tool') {
		raw = askPreview(entry);
	} else if (entry.kind === 'guided-goal') {
		raw = entry.text;
	}
	return normalizePreview(raw, maxChars);
}

/**
 * Costruzione completa, senza stato: usata dai test e dai casi in cui serve
 * una fotografia immutabile dell'elenco.
 */
export function buildTimelineMarks(entries: readonly TranscriptEntry[]): TimelineMark[] {
	const marks: TimelineMark[] = [];
	for (let index = 0; index < entries.length; index++) {
		const entry = entries[index];
		const kind = timelineKindOf(entry);
		if (kind) marks.push({ entryId: entry.id, entryIndex: index, kind, entry });
	}
	return marks;
}

/**
 * Indice incrementale dei segnalibri. Una risposta in streaming nasce senza
 * contenuto e qualifica al primo testo: si riguarda solo l'ultima entry, che
 * e' l'unica che cambia sul posto. Il resto delle entry gia' visitate non si
 * rilegge, cosi' la lettura per flush resta costante.
 */
export class TimelineIndex {
	// Il renderer decide quali tool condividono una riga, senza importare
	// componenti Svelte nell'indice usato anche fuori dalla WebView.
	readonly #grouped?: (entry: ToolEntry) => boolean;
	constructor(grouped?: (entry: ToolEntry) => boolean) {
		this.#grouped = grouped;
	}
	#inGroup = false;
	#cursor = 0;
	#firstSeen: TranscriptEntry | null = null;
	#lastSeen: TranscriptEntry | null = null;
	#marks: TimelineMark[] = [];
	#markIds = new Set<number>();
	#snapshot: TimelineMark[] = [];

	#reset(): void {
		this.#inGroup = false;
		this.#cursor = 0;
		this.#firstSeen = null;
		this.#lastSeen = null;
		this.#marks = [];
		this.#markIds = new Set();
	}

	#add(
		entry: TranscriptEntry,
		entryIndex: number,
		kind: TimelineMarkKind | null = timelineKindOf(entry)
	): boolean {
		if (!kind || this.#markIds.has(entry.id)) return false;
		this.#markIds.add(entry.id);
		this.#marks.push({ entryId: entry.id, entryIndex, kind, entry });
		return true;
	}

	marks(entries: readonly TranscriptEntry[]): TimelineMark[] {
		let changed = false;
		if (
			entries.length < this.#cursor ||
			(this.#cursor > 0 &&
				(entries[0] !== this.#firstSeen || entries[this.#cursor - 1] !== this.#lastSeen))
		) {
			this.#reset();
			changed = true;
		}
		// L'ultimo frammento di testo e la chiamata successiva possono
		// arrivare nello stesso aggiornamento della WebView.
		const tail = this.#lastSeen;
		if (tail?.kind === 'assistant' && !this.#markIds.has(tail.id) &&
			this.#add(tail, this.#cursor - 1)) {
			this.#inGroup = false;
			changed = true;
		}
		for (let i = this.#cursor; i < entries.length; i++) {
			const entry = entries[i];
			if (isHeadsUpToolEntry(entry)) continue;
			if (entry.kind === 'tool' && this.#grouped?.(entry)) {
				if (!this.#inGroup && this.#add(entry, i, 'activity')) changed = true;
				this.#inGroup = true;
				continue;
			}
			const kind = timelineKindOf(entry);
			if (entry.kind !== 'assistant' || kind) this.#inGroup = false;
			if (this.#add(entry, i, kind)) changed = true;
		}
		this.#cursor = entries.length;
		this.#firstSeen = entries.length > 0 ? entries[0] : null;
		this.#lastSeen = entries.length > 0 ? entries[entries.length - 1] : null;
		if (changed) this.#snapshot = this.#marks.slice();
		return this.#snapshot;
	}
}

/** Indice del tick sotto il puntatore, con rotaia limitata ma molti messaggi. */
export function timelineIndexAtPointer(
	clientY: number,
	rectTop: number,
	rectHeight: number,
	count: number
): number {
	if (count <= 0 || rectHeight <= 0) return 0;
	const ratio = (clientY - rectTop) / rectHeight;
	return Math.max(0, Math.min(count - 1, Math.floor(ratio * count)));
}

/** Posizione dell'ultima misura con `top` non oltre `y` (metrics ordinate). */
function lastMetricAtOrBelow(metrics: readonly TimelineMetric[], y: number): number {
	let low = 0;
	let high = metrics.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (metrics[middle].top <= y) low = middle + 1;
		else high = middle;
	}
	return low - 1;
}

/**
 * Ultima richiesta utente interamente sopra la finestra: la barra in alto la
 * mostra finche' l'originale non rientra nel viewport. Se quell'ultima
 * richiesta e' ancora visibile la barra resta spenta, anche se una piu'
 * vecchia e' gia' uscita sopra.
 */
export function timelinePinnedIndex(
	marks: readonly TimelineMark[],
	metrics: readonly TimelineMetric[],
	scrollTop: number,
	topOffset = 80
): number {
	if (marks.length === 0 || metrics.length === 0) return -1;
	let position = lastMetricAtOrBelow(metrics, scrollTop + topOffset);
	while (position >= 0 && marks[metrics[position].index]?.kind !== 'user') position -= 1;
	if (position < 0) return -1;
	const candidate = metrics[position];
	return candidate.bottom <= scrollTop + 1 ? candidate.index : -1;
}

/** Tick attivo: ultimo segnalibro entrato nella fascia alta della finestra. */
export function timelineActiveIndex(
	marks: readonly TimelineMark[],
	metrics: readonly TimelineMetric[],
	scrollTop: number,
	scrollHeight: number,
	clientHeight: number,
	pinned: boolean
): number {
	if (marks.length === 0) return -1;
	if (scrollHeight > clientHeight && scrollTop + clientHeight >= scrollHeight - 2) {
		return marks.length - 1;
	}
	const threshold = scrollTop + (pinned ? 80 : 30);
	const position = lastMetricAtOrBelow(metrics, threshold);
	if (position >= 0) return metrics[position].index;
	return metrics[0]?.index ?? 0;
}

/** Ancora della posizione di lettura: la riga piu' vicina al bordo alto. */
export function timelineReturnPoint(
	metrics: readonly TimelineMetric[],
	scrollTop: number
): TimelineReturnPoint {
	if (metrics.length === 0) return { entryId: null, gap: 0, y: scrollTop };
	const position = lastMetricAtOrBelow(metrics, scrollTop + 1);
	// Anche sopra il primo segnalibro si ancora a quello: se un salto carica
	// righe piu' vecchie, il ritorno segue la stessa riga invece di uno
	// scrollTop numerico che nel frattempo si e' spostato.
	const anchor = position >= 0 ? metrics[position] : metrics[0];
	return { entryId: anchor.entryId, gap: scrollTop - anchor.top, y: scrollTop };
}
