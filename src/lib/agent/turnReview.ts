/**
 * Controllo della risposta (CRI-001…006): funzioni pure.
 *
 * Il modello propone i punti; qui si decide lo stato mostrato. Una citazione
 * che non esiste o una prova che non e' del turno non contano, e un'azione e'
 * «affrontata» solo con una modifica o un comando riuscito: il testo «fatto»
 * da solo resta «solo dichiarato».
 */

import { splitMessageAndEditorContext } from '#lib/editor/editorContextParsing.ts';
import type { AssistantEntry, ToolEntry, TranscriptEntry } from './session.svelte';
import { extractPhasesFromCall, type TodoCallInput } from './todoTrace';
import { resultText } from './tools/types';
import { commandOf, editedPaths, isHeadsUpToolEntry, shortCommand, verifyKey } from './turnHeadsUp';

/* -------------------------------------------------------- lista di lavoro */

export interface TodoGaps {
	/** Voci non concluse nell'ultima lista del turno. */
	open: string[];
	/** Voci tolte dalla lista o abbandonate nel turno senza completarle. */
	dropped: string[];
}

/** Turno con le sue chiamate `todo`, in ordine di comparsa nella chat. */
export interface TodoTurn {
	turn: number;
	calls: readonly TodoCallInput[];
}

/** Confronta le liste scritte nel turno; null se non c'e' niente da segnalare. */
export function todoGaps(calls: readonly TodoCallInput[]): TodoGaps | null {
	return todoGapsByTurns([{ turn: 0, calls }]).get(0) ?? null;
}

/**
 * Stato della lista attraverso i turni (CRI-005): le voci aperte restano
 * visibili finche' qualcuno non le completa, e una voce tolta o abbandonata
 * viene segnalata solo nel turno in cui lo e' diventata.
 */
export function todoGapsByTurns(turns: readonly TodoTurn[]): Map<number, TodoGaps> {
	const last = new Map<string, string>();
	let current = new Set<string>();
	const reported = new Set<string>();
	const out = new Map<number, TodoGaps>();
	for (const { turn, calls } of turns) {
		for (const call of calls) {
			if (call.result && 'isError' in call.result && call.result.isError) continue;
			const { phases, op } = extractPhasesFromCall(call);
			// Senza voci lette la lista non si considera svuotata, salvo una rimozione.
			if (op !== 'rm' && !phases.some((phase) => phase.tasks.length > 0)) continue;
			current = new Set();
			for (const phase of phases) {
				for (const task of phase.tasks) {
					last.set(task.content, task.status);
					current.add(task.content);
				}
			}
		}
		const open: string[] = [];
		const dropped: string[] = [];
		for (const [content, status] of last) {
			if (status === 'completed') {
				reported.delete(content);
				continue;
			}
			if (status === 'abandoned' || !current.has(content)) {
				if (reported.has(content)) continue;
				reported.add(content);
				dropped.push(content);
			} else {
				reported.delete(content);
				open.push(content);
			}
		}
		if (open.length + dropped.length > 0) out.set(turn, { open, dropped });
	}
	return out;
}

/* -------------------------------------------------------------- materiale */

const REQUEST_CHARS = 8000;
const PREVIOUS_CHARS = 3000;
const ASK_CHARS = 6000;
const ANSWER_CHARS = 16_000;
const MAX_EVIDENCE = 60;
/** Strumenti che eseguono un comando: una loro riuscita dimostra l'azione. */
const COMMAND_TOOLS: Record<string, true> = { bash: true, eval: true };
const HIDDEN_TOOLS = new Set(['todo']);

export interface ReviewEvidence {
	/** Identificativo dato al modello (`T3`). */
	ref: string;
	/** Stabile alla ricostruzione della chat, a differenza dell'id della voce. */
	toolCallId: string;
	label: string;
	/** File modificato, se la prova e' una modifica. */
	path?: string;
	/** Non dimostra un'azione: vale per una domanda o come contesto. */
	look: boolean;
	ok: boolean;
	/** Verifica eseguita prima di una modifica successiva nello stesso turno. */
	stale: boolean;
}

export interface ReviewMaterial {
	text: string;
	/** Testi da cui una richiesta puo' essere citata, gia' normalizzati. */
	requestSource: string;
	/** Risposte del turno: id della voce e testo normalizzato. */
	answers: { messageTs: number | null; entryId: number; text: string }[];
	evidence: ReviewEvidence[];
	/** Qualcosa e' rimasto fuori: un «non menzionato» puo' essere falso. */
	truncated: boolean;
}

/** Confronto tollerante a maiuscole, spazi, virgolette e marcatori markdown. */
export function normalizeQuote(text: string): string {
	return text
		.toLowerCase()
		.replace(/[’‘`´]/g, "'")
		.replace(/[“”«»"]/g, '')
		.replace(/[*_#>|']/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

function assistantText(entry: AssistantEntry): string {
	return entry.blocks
		.flatMap((block) => (block.type === 'text' && block.text.trim() ? [block.text.trim()] : []))
		.join('\n\n');
}

function toolSucceeded(entry: ToolEntry): boolean {
	if (entry.running || !entry.result || entry.result.isError) return false;
	const details = entry.result.details as { exitCode?: unknown } | undefined;
	return typeof details?.exitCode !== 'number' || details.exitCode === 0;
}

function evidenceOf(tools: readonly ToolEntry[]): ReviewEvidence[] {
	const lastEdit = tools.reduce((last, tool, index) => (editedPaths(tool).length > 0 && toolSucceeded(tool) ? index : last), -1);
	return tools.map((tool, index) => {
		const command = tool.toolName === 'bash' ? commandOf(tool) : undefined;
		const [path] = editedPaths(tool);
		return {
			ref: `T${index + 1}`,
			toolCallId: tool.toolCallId,
			label: command ? shortCommand(command) : (path ?? tool.intent ?? tool.toolName),
			path,
			// Prova di un'azione (CRI-002): solo una modifica o un comando del
			// turno. Le letture valgono per una domanda ma non provano il lavoro.
			look: !(path || Object.hasOwn(COMMAND_TOOLS, tool.toolName.trim().toLowerCase())),
			ok: toolSucceeded(tool),
			stale: Boolean(command && verifyKey(command)) && index < lastEdit
		};
	});
}

/** Modifiche, verifiche e fallimenti prima; il resto dal piu' recente. */
function pickEvidence(tools: readonly ToolEntry[], evidence: readonly ReviewEvidence[]): number[] {
	const weight = (index: number): number => {
		const item = evidence[index];
		if (item.path) return 3;
		const command = commandOf(tools[index]);
		if (command && verifyKey(command)) return 3;
		return item.look ? 0 : 1;
	};
	return evidence
		.map((_, index) => index)
		.sort((a, b) => weight(b) - weight(a) || b - a)
		.slice(0, MAX_EVIDENCE)
		.sort((a, b) => a - b);
}

/**
 * Materiale del turno aperto dal messaggio `userEntryId`. null se la richiesta
 * o la risposta non hanno testo.
 */
export function buildReviewMaterial(entries: readonly TranscriptEntry[], userEntryId: number): ReviewMaterial | null {
	const start = entries.findIndex((entry) => entry.id === userEntryId);
	const opening = entries[start];
	if (!opening || opening.kind !== 'user') return null;
	const next = entries.findIndex((entry, index) => index > start && entry.kind === 'user');
	const turn = entries.slice(start + 1, next === -1 ? undefined : next);
	const request = splitMessageAndEditorContext(opening.content).userMessage.trim();
	const replies = turn.flatMap((entry) => (entry.kind === 'assistant' && assistantText(entry) ? [entry] : []));
	if (!request || replies.length === 0) return null;

	let truncated = false;
	const head = (text: string, max: number): string => {
		if (text.length <= max) return text;
		truncated = true;
		return `${text.slice(0, max)}\n[…]`;
	};
	/** Conserva la fine: il riepilogo del turno sta li'. */
	const tail = (text: string, max: number): string => {
		if (text.length <= max) return text;
		truncated = true;
		return `[…]\n${text.slice(-max)}`;
	};

	const tools = turn.filter(
		(entry): entry is ToolEntry => entry.kind === 'tool' && !HIDDEN_TOOLS.has(entry.toolName) && !isHeadsUpToolEntry(entry)
	);
	const asks = tools
		.filter((tool) => tool.toolName === 'ask')
		.map((tool) => resultText(tool.result).trim())
		.filter(Boolean)
		.join('\n\n');
	let previous = '';
	for (let i = start - 1; i >= 0 && !previous; i--) {
		const entry = entries[i];
		if (entry.kind === 'user') break;
		if (entry.kind === 'assistant') previous = assistantText(entry);
	}
	// Il contesto precedente e' un aiuto: accorciarlo non rende incompleto il controllo.
	if (previous.length > PREVIOUS_CHARS) previous = previous.slice(-PREVIOUS_CHARS);

	const evidence = evidenceOf(tools);
	const picked = pickEvidence(tools, evidence);
	if (picked.length < evidence.length) truncated = true;
	const evidenceLines = picked.map((index) => {
		const item = evidence[index];
		const output = item.look || item.path ? '' : resultText(tools[index].result).replace(/\s+/g, ' ').trim().slice(-160);
		const state = item.ok ? 'riuscita' : 'fallita';
		return `[${item.ref}] ${tools[index].toolName} ${state} · ${item.label.slice(0, 160)}${output ? ` · …${output}` : ''}`;
	});

	const sections = [`# Richiesta dello sviluppatore\n${head(request, REQUEST_CHARS)}`];
	if (asks) sections.push(`# Risposte dello sviluppatore ai questionari del turno\n${head(asks, ASK_CHARS)}`);
	if (previous) sections.push(`# Messaggio precedente dell'agente (contesto)\n${previous}`);
	sections.push(`# Risposta dell'agente\n${tail(replies.map(assistantText).join('\n\n'), ANSWER_CHARS)}`);
	sections.push(`# Prove\n${evidenceLines.join('\n') || 'nessuna'}`);

	return {
		text: sections.join('\n\n'),
		requestSource: normalizeQuote([request, asks, previous].join('\n')),
		answers: replies.map((entry) => ({
			messageTs: entry.messageTs ?? null,
			entryId: entry.id,
			text: normalizeQuote(assistantText(entry))
		})),
		evidence: picked.map((index) => evidence[index]),
		truncated
	};
}

/* ------------------------------------------------------------------ esito */

/** Punto come lo restituisce il comando `review_turn`. */
export interface RawReviewPoint {
	label: string;
	requestQuote: string;
	kind: string;
	state: string;
	answerQuote: string | null;
	evidence: string[];
}

export type ReviewState = 'addressed' | 'answered' | 'claimed' | 'stale' | 'contradicted' | 'silent' | 'unverifiable';

export interface ReviewPoint {
	label: string;
	state: ReviewState;
	/** Frase della risposta, verificata. */
	quote: string | null;
	/** Messaggio che contiene la frase: l'id della voce cambia quando la chat si ricostruisce. */
	quoteAt: { messageTs: number | null; entryId: number } | null;
	evidence: ReviewEvidence[];
}

/** Stati mostrati, dopo aver ricontrollato citazioni e prove (CRI-002, CRI-003). */
export function resolveReview(material: ReviewMaterial, raw: readonly RawReviewPoint[]): ReviewPoint[] {
	const byRef = new Map(material.evidence.map((item) => [item.ref, item]));
	const points: ReviewPoint[] = [];
	for (const point of raw) {
		const label = point.label.trim();
		const asked = normalizeQuote(point.requestQuote);
		// Una richiesta che l'utente non ha fatto non si valuta.
		if (!label || !asked || !material.requestSource.includes(asked)) continue;
		const quoted = normalizeQuote(point.answerQuote ?? '');
		// Dal fondo: la stessa frase ripetuta conta nel riepilogo finale.
		const source = quoted ? material.answers.findLast((answer) => answer.text.includes(quoted)) : undefined;
		const evidence = [...new Set(point.evidence)].flatMap((ref) => byRef.get(ref) ?? []);
		points.push({
			label,
			state: stateOf(point, Boolean(source), evidence),
			quote: source ? (point.answerQuote ?? '').trim() : null,
			quoteAt: source ? { messageTs: source.messageTs, entryId: source.entryId } : null,
			evidence
		});
	}
	return points;
}

function stateOf(point: RawReviewPoint, quoted: boolean, evidence: readonly ReviewEvidence[]): ReviewState {
	if (point.state === 'silent') return 'silent';
	if (point.state === 'contradicted') {
		// Una frase citata deve esistere (CRI-003); una contraddizione basata
		// sulla sola prova reale del turno resta invece valida.
		const cited = normalizeQuote(point.answerQuote ?? '') !== '';
		return (cited ? quoted : evidence.length > 0) ? 'contradicted' : 'unverifiable';
	}
	if (point.state !== 'addressed') return 'unverifiable';
	if (point.kind === 'question') return quoted ? 'answered' : 'unverifiable';
	const proofs = evidence.filter((item) => item.ok && !item.look);
	if (proofs.some((item) => !item.stale)) return 'addressed';
	if (proofs.length > 0) return 'stale';
	return quoted ? 'claimed' : 'unverifiable';
}

/** Voce della chat con la frase citata, anche dopo una ricostruzione. */
export function locateQuote(entries: readonly TranscriptEntry[], point: ReviewPoint): number | null {
	const { quote, quoteAt } = point;
	if (!quote || !quoteAt) return null;
	const text = normalizeQuote(quote);
	const found = entries.findLast(
		(entry) =>
			entry.kind === 'assistant' &&
			(quoteAt.messageTs !== null ? entry.messageTs === quoteAt.messageTs : entry.id === quoteAt.entryId) &&
			normalizeQuote(assistantText(entry)).includes(text)
	);
	return found?.id ?? null;
}
