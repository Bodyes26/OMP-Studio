/**
 * Domande dell'agente viste da un client esterno (R-AGA-26).
 *
 * Studio ha cinque forme di richiesta (scelta, conferma, testo, questionario
 * e modulo). Al client arrivano tutte come un elenco di campi, e le risposte
 * tornano nella forma nativa con gli stessi controlli della scheda in chat:
 * un campo mancante o un'opzione inesistente e' un errore, mai un ripiego.
 */

import { cleanOptionLabel, decideForMeText, isOtherOption, type AskQuestion, type PromptAnswer } from '#lib/agent/askAnswers.ts';
import {
	buildAskFormSubmission,
	createAskFormDraft,
	type AskFormRequest,
	type FormBlock,
	type FormSpan
} from '#lib/agent/askForm.ts';
import { AgentAccessFailure, type QuestionField } from './protocol.ts';

/** La richiesta aperta, con quello che serve a descriverla e a chiuderla. */
export interface QuestionSource {
	method: string;
	title: string;
	options: string[];
	questions?: readonly AskQuestion[];
	form?: AskFormRequest;
}

export interface QuestionReply {
	id: string;
	selected: string[];
	text: string;
}

const SINGLE = 'answer';
const YES = 'yes';
const NO = 'no';
const MAX_CONTEXT = 4000;

const plain = (spans: readonly FormSpan[]): string => spans.map((span) => span.text).join('').trim();

function blockText(blocks: readonly FormBlock[]): string {
	return blocks
		.map((block) => {
			switch (block.kind) {
				case 'text':
					return plain(block.spans);
				case 'list':
					return block.items.map((item) => `- ${plain(item)}`).join('\n');
				case 'pre':
					return block.text;
				case 'table':
					return block.rows.map((row) => row.map(plain).join(' | ')).join('\n');
				case 'mermaid':
					return block.source;
				case 'image':
				case 'svg':
					return block.alt ? `[${block.alt}]` : '';
				case 'field':
					return '';
			}
		})
		.filter(Boolean)
		.join('\n');
}

/** Testo che accompagna un modulo: senza, i campi da soli non si capiscono. */
export function questionContext(source: QuestionSource): string | undefined {
	if (!source.form) return undefined;
	const text = source.form.form.sections
		.map((section) => [plain(section.title), blockText(section.blocks)].filter(Boolean).join('\n'))
		.filter(Boolean)
		.join('\n\n');
	return text ? text.slice(0, MAX_CONTEXT) : undefined;
}

export function questionFields(source: QuestionSource): QuestionField[] {
	if (source.form) {
		const { form, recommended } = source.form;
		// La bozza e' la stessa da cui parte la risposta: i valori che
		// partirebbero senza risposta vanno mostrati al client (R-AGA-26).
		const draft = createAskFormDraft(source.form);
		const currentOf = (name: string): string | string[] | undefined => {
			const value = draft.data[name];
			if (typeof value === 'string') return value;
			if (Array.isArray(value)) return value.map(String);
			return undefined;
		};
		const fields = form.fields
			.filter((field) => field.name)
			.map((field): QuestionField => {
				const question = form.questions[field.name] || plain(field.label) || field.name;
				const current = currentOf(field.name);
				if (field.kind === 'text') {
					return {
						id: field.name,
						question,
						kind: 'text',
						required: field.required,
						...(current !== undefined ? { current } : {})
					};
				}
				return {
					id: field.name,
					question,
					kind: field.multi && field.options.length > 1 ? 'multi_choice' : 'choice',
					required: field.required,
					options: field.options
						.filter((option) => !option.disabled)
						.map((option) => ({
							value: option.value,
							label: plain(option.label) || option.value,
							...(recommended?.[field.name] === option.value ? { recommended: true } : {})
						})),
					...(field.other ? { allowsText: true } : {}),
					...(current !== undefined ? { current } : {})
				};
			});
		const cards = form.cards
			.filter((card) => card.name)
			.map((card): QuestionField => {
				const value = draft.data[card.name];
				const current = typeof value === 'boolean' ? (value ? YES : NO) : currentOf(card.name);
				return {
					id: card.name,
					question: form.questions[card.name] || blockText(card.blocks) || card.name,
					kind: 'choice',
					required: false,
					options: [
						{ value: YES, label: card.yes },
						{ value: NO, label: card.no }
					],
					...(current !== undefined ? { current } : {})
				};
			});
		return [...fields, ...cards];
	}
	if (source.questions?.length) {
		return source.questions.map((question) => ({
			id: question.id,
			question: question.question,
			kind: question.multi ? 'multi_choice' : 'choice',
			required: true,
			options: question.options
				.map((option, index) => ({ option, index }))
				.filter(({ option }) => !isOtherOption(option.label))
				.map(({ option, index }) => ({
					value: option.label,
					label: cleanOptionLabel(option.label),
					...(option.description ? { description: option.description } : {}),
					...(question.recommended === index ? { recommended: true } : {})
				})),
			allowsText: true
		}));
	}
	if (source.method === 'confirm') {
		return [{ id: SINGLE, question: source.title, kind: 'choice', required: true, options: [{ value: YES, label: YES }, { value: NO, label: NO }] }];
	}
	if (source.method === 'input' || source.method === 'editor') {
		return [{ id: SINGLE, question: source.title, kind: 'text', required: true }];
	}
	return [
		{
			id: SINGLE,
			question: source.title,
			kind: 'choice',
			required: true,
			options: source.options.map((option) => ({ value: option, label: cleanOptionLabel(option) }))
		}
	];
}

function invalid(message: string): AgentAccessFailure {
	return new AgentAccessFailure('invalid_request', message);
}

/** Legge `answers` del client: solo la forma, i valori li controlla il campo. */
export function parseReplies(raw: unknown): QuestionReply[] {
	if (!Array.isArray(raw)) throw invalid('answers must be an array of {id, selected?, text?}');
	const seen = new Set<string>();
	return raw.map((entry) => {
		const value = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
		const id = typeof value.id === 'string' ? value.id : '';
		if (!id || seen.has(id)) throw invalid('each answer needs a unique field id');
		seen.add(id);
		const selected = value.selected ?? [];
		if (!Array.isArray(selected) || !selected.every((item): item is string => typeof item === 'string')) {
			throw invalid(`selected must be an array of option values (field '${id}')`);
		}
		if (value.text !== undefined && typeof value.text !== 'string') throw invalid(`text must be a string (field '${id}')`);
		return { id, selected: [...new Set(selected)], text: (value.text ?? '').trim() };
	});
}

/** Controlla le risposte contro i campi e restituisce quelle date, per id. */
function checkReplies(fields: readonly QuestionField[], replies: readonly QuestionReply[]): Map<string, QuestionReply> {
	const byId = new Map(fields.map((field) => [field.id, field]));
	const given = new Map<string, QuestionReply>();
	for (const reply of replies) {
		const field = byId.get(reply.id);
		if (!field) throw invalid(`unknown field '${reply.id}'`);
		if (field.kind === 'text') {
			if (reply.selected.length > 0) throw invalid(`field '${reply.id}' takes text, not options`);
		} else {
			const known = new Set((field.options ?? []).map((option) => option.value));
			const wrong = reply.selected.find((value) => !known.has(value));
			if (wrong !== undefined) throw invalid(`'${wrong}' is not an option of field '${reply.id}'`);
			if (reply.text && !field.allowsText) throw invalid(`field '${reply.id}' accepts only its options`);
			if (field.kind === 'choice' && reply.selected.length + (reply.text ? 1 : 0) > 1) {
				throw invalid(`field '${reply.id}' takes one answer`);
			}
		}
		if (reply.selected.length > 0 || reply.text) given.set(reply.id, reply);
	}
	const missing = fields.find((field) => field.required && !given.has(field.id));
	if (missing) throw invalid(`field '${missing.id}' needs an answer`);
	return given;
}

/**
 * Risposta nativa per la richiesta aperta. `decide`: l'utente ha detto di far
 * scegliere all'agente; esiste solo dove la scheda in chat lo offre.
 */
export function buildPromptAnswer(source: QuestionSource, replies: readonly QuestionReply[], decide: boolean): PromptAnswer {
	const fields = questionFields(source);
	if (decide) {
		if (replies.length > 0) throw invalid('pass either answers or decide, not both');
		if (source.form) {
			return { action: 'form', submission: buildAskFormSubmission(source.form.form, createAskFormDraft(source.form), 'delegate') };
		}
		if (source.questions?.length) {
			return {
				action: 'wizard',
				answers: source.questions.map((question) => ({ id: question.id, selectedOptions: [], customInput: decideForMeText() }))
			};
		}
		throw invalid('this question cannot be left to the agent; answer it');
	}
	const given = checkReplies(fields, replies);
	if (source.form) {
		if (given.size === 0) throw invalid('answer at least one field');
		const { form } = source.form;
		const draft = createAskFormDraft(source.form);
		for (const field of form.fields) {
			const reply = given.get(field.name);
			if (!field.name || !reply) continue;
			if (field.kind === 'text') {
				draft.data[field.name] = reply.text;
				continue;
			}
			if (field.multi) draft.data[field.name] = reply.selected;
			else if (reply.selected.length > 0) draft.data[field.name] = reply.selected[0];
			if (reply.text) draft.other[field.name] = { enabled: true, text: reply.text };
		}
		for (const card of form.cards) {
			const reply = given.get(card.name);
			if (reply) draft.data[card.name] = reply.selected[0] === YES;
		}
		return { action: 'form', submission: buildAskFormSubmission(form, draft, 'submit') };
	}
	if (source.questions?.length) {
		return {
			action: 'wizard',
			answers: source.questions.map((question) => {
				const reply = given.get(question.id)!;
				return { id: question.id, selectedOptions: reply.selected, ...(reply.text ? { customInput: reply.text } : {}) };
			})
		};
	}
	const reply = given.get(SINGLE)!;
	if (source.method === 'confirm') return { action: 'confirm', confirmed: reply.selected[0] === YES };
	if (source.method === 'input' || source.method === 'editor') return { action: source.method, value: reply.text };
	return { action: 'select', value: reply.selected[0] };
}
