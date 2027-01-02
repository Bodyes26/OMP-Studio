// Contratto dei renderer di tool.
//
// Regola non negoziabile: **nessun renderer lancia**. `args` e `details`
// arrivano come JSON dal filo e in streaming sono incompleti — un campo
// mancante e' una riga omessa, non un errore. La forma reale di `details`
// per ogni tool sta in `ricerca/TOOL-DETAILS.md`, rilevata sul filo.

import { isRecord } from '../../utils/records.ts';
import type { Component } from 'svelte';
import { getLocale } from '#lib/paraglide/runtime.js';
import { m } from '#lib/paraglide/messages.js';
import type { ContentBlock } from '../wire';
import type { WaitContext } from './wait';
import type { PaceEntryState } from './paceWait';

export interface ToolRenderProps {
	name: string;
	/** Macchina che ha prodotto la chiamata dal vivo (R-MI-96), se nota. */
	origin?: string;
	/** `i` (l'intento) e' gia' stato rimosso: vive nell'intestazione. */
	args: Record<string, unknown>;
	result?: { content?: ContentBlock[]; details?: unknown; isError?: boolean };
	running?: boolean;
	/** Id della chiamata: lo usano le card interattive (proposta di corsia). */
	toolCallId?: string;
	waitContext?: WaitContext;
	/** Attesa del custode dei comandi pesanti legata a questa chiamata (PERF-033). */
	pace?: PaceEntryState | null;
	/** Il corpo espandibile e' l'unica vista renderizzata dal componente (Gate R32 - C10). */
}

export interface ToolRenderer {
	component: Component<ToolRenderProps>;
	/** `false` quando il tool non ha un corpo: la card non si apre. */
	expandable: boolean;
	/** `false` per le interazioni con l'utente, che restano nella timeline. Default `true`. */
	groupInExecution?: boolean;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
	return isRecord(value) ? value : null;
}
export function str(value: unknown): string | undefined {
	return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function num(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function bool(value: unknown): boolean | undefined {
	return typeof value === 'boolean' ? value : undefined;
}

export function strList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

export function recordList(value: unknown): Record<string, unknown>[] {
	if (!Array.isArray(value)) return [];
	const out: Record<string, unknown>[] = [];
	for (const entry of value) {
		const record = asRecord(entry);
		if (record) out.push(record);
	}
	return out;
}

/** Testo dei blocchi `text` di un risultato, concatenato. */
export function resultText(result: ToolRenderProps['result']): string {
	return textOf(result?.content);
}

/** I messaggi `custom` possono contenere direttamente la stringa. */
export function textOf(blocks: ContentBlock[] | string | undefined): string {
	if (typeof blocks === 'string') return blocks;
	if (!Array.isArray(blocks)) return '';
	return blocks
		.filter((block) => block.type === 'text' && typeof block.text === 'string')
		.map((block) => block.text ?? '')
		.join('\n');
}

/** Blocchi immagine di un risultato. */
export function resultImages(result: ToolRenderProps['result']): { data: string; mimeType: string }[] {
	return imagesOf(result?.content);
}

export function imagesOf(blocks: ContentBlock[] | string | undefined): { data: string; mimeType: string }[] {
	if (!Array.isArray(blocks)) return [];
	const images: { data: string; mimeType: string }[] = [];
	for (const block of blocks) {
		if (block.type !== 'image' || typeof block.data !== 'string') continue;
		images.push({ data: block.data, mimeType: block.mimeType ?? 'image/png' });
	}
	return images;
}

/** Ultimo segmento di un percorso, con separatori di entrambi i mondi. */
export function baseName(path: string): string {
	const parts = path.split(/[\\/]/);
	return parts[parts.length - 1] || path;
}

/**
 * Numero con il separatore decimale della lingua dell'interfaccia
 * (virgola in italiano, punto in inglese) e senza separatore delle migliaia.
 */
export function formatDecimal(value: number, digits: number): string {
	return new Intl.NumberFormat(getLocale(), {
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
		useGrouping: false
	}).format(value);
}

/** Durata per le righe di traccia: delega al formatter unico `formatElapsed`. */
export function formatDuration(ms: number | undefined): string | undefined {
	if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
	return formatElapsed(ms);
}

/**
 * Etichetta localizzata per gli stati grezzi dei job e delle celle eval.
 * Open/closed sono gli stati che GitHub riporta per issue e PR.
 */
export function toolStatusLabel(status: string | undefined): string {
	if (!status) return '';
	switch (status.trim().toLowerCase()) {
		case 'complete':
		case 'completed':
		case 'done':
		case 'success':
			return m.task_row_status_completed();
		case 'error':
		case 'failed':
			return m.task_row_status_failed();
		case 'running':
		case 'in_progress':
		case 'starting':
			return m.task_row_status_running();
		case 'blocked':
			return m.task_row_status_blocked();
		case 'aborted':
		case 'cancelled':
			return m.task_row_status_aborted();
		case 'abandoned':
			return m.task_row_status_abandoned();
		case 'pending':
			return m.task_row_status_pending();
		case 'open':
			return m.github_state_open();
		case 'closed':
			return m.github_state_closed();
		default:
			return status;
	}
}

function formatKb(bytes: number): string {
	return bytes < 1024
		? `${bytes}B`
		: bytes < 1024 * 1024
			? `${formatDecimal(bytes / 1024, 1)}KB`
			: `${formatDecimal(bytes / 1024 / 1024, 1)}MB`;
}

/**
 * Riduzione dell'output bash (omp 18.16+, `details.meta.minimized`): filtro
 * nativo e byte prima/dopo, come il fatto `Minimized` della TUI. L'output
 * originale resta nell'artifact citato in coda al testo.
 */
export function formatMinimized(details: unknown): string | undefined {
	const minimized = asRecord(asRecord(asRecord(details)?.meta)?.minimized);
	const input = num(minimized?.inputBytes);
	const output = num(minimized?.outputBytes);
	if (!minimized || input === undefined || output === undefined) return undefined;
	const filter = str(minimized.filter);
	return `${filter ? `${filter} ` : ''}${formatKb(input)} → ${formatKb(output)}`;
}

/**
 * Formatter unico di durate per cronometri e righe di traccia: e' anche il
 * formato usato da formatDuration. Durante il tick a 100ms i millisecondi
 * produrrebbero tre cifre che saltano continuamente e una larghezza instabile.
 * Sotto il minuto mostra un decimale col separatore della lingua
 * (`0.1s` in inglese, `0,1s` in italiano); oltre, minuti e
 * secondi con lo zero di riempimento (`1m 14s`, `2m 05s`): il decimale non
 * porta informazione e la larghezza resta ferma mentre i secondi scorrono.
 * Il tempo e troncato, non arrotondato: un cronometro non mostra un istante
 * non ancora raggiunto. Sotto il decimo di secondo resta `0.1s`, cosi una
 * chiamata istantanea si congela su un valore leggibile e non su `0.0s`.
 */
export function formatElapsed(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return `${formatDecimal(0, 1)}s`;
	if (ms < 60_000) {
		const tenths = Math.max(1, Math.floor(ms / 100));
		return `${formatDecimal(tenths / 10, 1)}s`;
	}
	const minutes = Math.floor(ms / 60_000);
	const seconds = Math.floor((ms % 60_000) / 1000);
	return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

/**
 * Estrae una breve descrizione dell'errore per il microcopy di fallimento.
 * Restituisce una sola riga concisa e pulita.
 */
export function extractToolErrorReason(tool: {
	args?: Record<string, unknown>;
	result?: { content?: ContentBlock[]; details?: unknown; isError?: boolean };
}): string {
	const result = tool.result;
	const details = asRecord(result?.details);

	if (typeof result?.details === 'string' && result.details.trim().length > 0) {
		return cleanErrorLine(result.details);
	}
	if (details) {
		const detailErr =
			str(details.error) ??
			str(details.message) ??
			str(details.reason) ??
			str(details.stderr) ??
			str(details.statusText);
		if (detailErr) {
			return cleanErrorLine(detailErr);
		}
	}

	if (tool.args) {
		const argErr = str(tool.args.error) ?? str(tool.args.reason);
		if (argErr) {
			return cleanErrorLine(argErr);
		}
	}

	const text = resultText(result);
	if (text.trim().length > 0) {
		const lines = text
			.split('\n')
			.map((l) => l.trim())
			.filter((l) => l.length > 0);

		if (lines.length > 0) {
			const first = lines[0];
			if ((first.toLowerCase() === 'error:' || first.toLowerCase() === 'command failed:') && lines.length > 1) {
				return cleanErrorLine(`${first} ${lines[1]}`);
			}
			return cleanErrorLine(first);
		}
	}

	return m.l10n_tools_error_generic();
}

function cleanErrorLine(raw: string): string {
	let cleaned = raw.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '');
	cleaned = cleaned.replace(/\s+/g, ' ').trim();
	if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
		cleaned = cleaned.slice(1, -1).trim();
	}
	const MAX_LEN = 140;
	if (cleaned.length > MAX_LEN) {
		return cleaned.slice(0, MAX_LEN - 3).trimEnd() + '...';
	}
	return cleaned || m.l10n_tools_error_generic();
}
