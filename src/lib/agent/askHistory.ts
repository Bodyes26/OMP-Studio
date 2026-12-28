/**
 * Modello dello storico delle domande `ask` in chat. Legge le risposte legacy
 * (`details.results`), i moduli HTML reali (`details.answers`) e le chiamate
 * ancora in attesa o chiuse senza risposta; il componente si limita a
 * disegnarlo.
 */
import { m as msg } from '#lib/paraglide/messages.js';
import type { ContentBlock } from './wire.ts';
import {
	parseAskToolCall,
	summarizeAskAnswer,
	type AskAnswerSummary,
	type AskResultImage
} from './askResult.ts';
import { parsePartialAskStream } from './askStream.ts';

export type AskHistoryState = 'waiting' | 'closed' | 'timed-out' | 'answered';

export interface AskHistoryAnswer {
	id: string;
	question: string;
	header?: string;
	kind: AskAnswerSummary['kind'];
	choices: string[];
	note?: string;
	images: AskResultImage[];
	/** Dubbio scritto dall'utente al posto di una scelta: non e' una risposta. */
	clarification?: string;
}

export interface AskHistory {
	state: AskHistoryState;
	answers: AskHistoryAnswer[];
	/** Prima domanda leggibile, usata nella riga di riepilogo. */
	headline: string;
	/** Altre domande oltre la prima, mostrate come «+N». */
	extra: number;
	/** Vero se c'e' almeno una risposta/nota/immagine o una delega esplicita. */
	hasAnswer: boolean;
	/** Vero quando l'utente ha chiesto solo chiarimenti, senza dare risposte. */
	clarificationOnly: boolean;
	/** Vero solo quando la risposta puo' essere raggiunta nel DOM (`data-ask-answer`). */
	answerAvailable: boolean;
	/** Vero se sotto il riepilogo c'e' qualcosa da leggere. */
	expandable: boolean;
}

export interface AskHistoryResult {
	details?: unknown;
	content?: ContentBlock[];
	isError?: boolean;
}

function recordOf(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

/** Messaggio con cui `studio-ask.ts` consegna la risposta a una domanda ripresa. */
const ASK_ANSWER_TYPE = 'studio-ask-answer';

/** La risposta a una domanda ripresa (ASK-033), da leggere come esito di quella chiamata; `null` per ogni altro messaggio. */
export function reopenedAskAnswer(message: {
	customType?: unknown;
	content?: unknown;
	details?: unknown;
}): { toolCallId: string; args: Record<string, unknown>; result: AskHistoryResult } | null {
	const details = message.customType === ASK_ANSWER_TYPE ? recordOf(message.details) : null;
	if (!details || typeof details.toolCallId !== 'string') return null;
	return {
		toolCallId: details.toolCallId,
		args: typeof details.html === 'string' ? { html: details.html } : {},
		result: {
			content: Array.isArray(message.content) ? message.content : undefined,
			details,
			isError: false
		}
	};
}

/** Una domanda HTML chiusa senza risposta: interrotta, annullata o superata da un messaggio. */
export function isAskReopenable(args: Record<string, unknown>, result: AskHistoryResult | undefined, running: boolean): boolean {
	if (running || typeof args.html !== 'string') return false;
	if (!result) return true;
	const text = result.content?.map((block) => (block.type === 'text' ? block.text : '')).join('') ?? '';
	return result.isError === true && /^(?:RPC client disconnected|Ask (?:input|tool) was cancelled|Ask interrupted)/.test(text);
}

/** Vero se omp ha chiuso la domanda allo scadere del tempo inviando i valori correnti. */
export function isAskTimedOut(details: unknown): boolean {
	const rec = recordOf(details);
	if (!rec) return false;
	if (rec.timedOut === true) return true;
	return Array.isArray(rec.results) && rec.results.some((item) => recordOf(item)?.timedOut === true);
}

function isMeaningfulQuestion(text: string | undefined): boolean {
	const value = (text ?? '').trim();
	return value.length > 0 && value !== msg.chat_v2_ask_agent_question();
}

/**
 * Per una chiamata HTML ancora senza risposte (chiusa o rifiutata) recupera
 * titolo e domande dall'anteprima tollerante gia' usata in streaming. In un
 * ambiente senza DOM resta solo il titolo ricavato dal markup.
 */
function previewAnswers(args: Record<string, unknown>): AskHistoryAnswer[] {
	if (typeof args.html !== 'string' || args.html.trim() === '') return [];
	const preview = parsePartialAskStream(args);
	if (!preview.isHtml) return [];
	const title = preview.formTitle?.trim() || undefined;
	const out: AskHistoryAnswer[] = [];
	for (let index = 0; index < preview.questions.length; index++) {
		const question = preview.questions[index];
		const text = question.question.trim();
		if (!text) continue;
		out.push({
			id: question.id || `q${index + 1}`,
			question: text,
			header: title && title !== text ? title : undefined,
			kind: 'none',
			choices: [],
			images: []
		});
	}
	if (out.length > 0) return out;
	if (title) {
		return [{ id: 'form', question: title, kind: 'none', choices: [], images: [] }];
	}
	return [];
}

export function buildAskHistory(
	args: Record<string, unknown>,
	result?: AskHistoryResult,
	running = false
): AskHistory {
	const timedOut = isAskTimedOut(result?.details);
	const parsed = parseAskToolCall(args, result?.details, result?.content);
	let answers: AskHistoryAnswer[] = parsed.map((question) => {
		const summary = summarizeAskAnswer(question);
		return {
			id: question.id,
			question: question.question,
			header: question.header,
			kind: summary.kind,
			choices: summary.labels,
			note: summary.note,
			images: summary.images ?? [],
			...(summary.clarification ? { clarification: summary.clarification } : {})
		};
	});

	const waiting = !result && running;
	const hasAnswer = answers.some((item) => item.kind !== 'none');
	const hasRealAnswer = answers.some((item) =>
		item.kind === 'decided' ||
		(item.kind === 'answered' && (item.choices.length > 0 || !!item.note || item.images.length > 0))
	);
	const clarificationOnly = answers.some((item) => !!item.clarification) && !hasRealAnswer;
	const isError = result?.isError === true;

	let state: AskHistoryState;
	if (waiting) state = 'waiting';
	else if (isError) state = 'closed';
	else if (timedOut) state = 'timed-out';
	else if (!hasAnswer) state = 'closed';
	else state = 'answered';

	if (state === 'closed' && answers.every((item) => !isMeaningfulQuestion(item.question))) {
		const fromPreview = previewAnswers(args);
		if (fromPreview.length > 0) answers = fromPreview;
	}

	const readable = answers.filter((item) => isMeaningfulQuestion(item.question));
	const primary = readable[0] ?? answers[0];
	const headline = isMeaningfulQuestion(primary?.question) ? primary.question.trim() : '';
	const extra = Math.max(0, readable.length - 1);
	const hasExtras = answers.some((item) => !!item.note || item.images.length > 0);
	const expandable =
		state !== 'waiting' && (state !== 'closed' || readable.length > 0 || hasExtras);
	const answerAvailable = !!result && !isError && hasAnswer;

	return { state, answers, headline, extra, hasAnswer, clarificationOnly, answerAvailable, expandable };
}
