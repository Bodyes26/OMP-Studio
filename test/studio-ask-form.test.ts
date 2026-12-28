// L'estensione `ask` e' l'unico punto che vede il parser canonico di omp.
// Qui si verifica che un blocco che il frontend non conosce venga rifiutato
// con un errore leggibile (invece di aprire un modulo che poi diventa editor
// JSON) e che le risposte delle carte `<booldeck>` siano accettate come
// booleani per nome, mentre un campo non puo' ricevere un booleano.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioAskExtension, { findSavedAsk, formBlockProblem, formChoiceMarks, readSubmission } from '../extensions/studio-ask.ts';
import type { AskFormDraft } from '../src/lib/agent/askForm.ts';

/** Solo le funzioni che `readSubmission` usa davvero. */
const modules = {
	parseHtmlForm: () => {
		throw new Error('non usato');
	},
	defaultFormData: () => ({}),
	fieldQuestions: () => new Map(),
	fieldError: () => undefined,
	textValue: (_field: unknown, text: string) => text
};

function textField(name: string) {
	return {
		kind: 'text', name, type: 'text', multiline: false, label: [{ text: name }],
		value: '', placeholder: '', required: false, rows: 1
	};
}

function form(overrides: Record<string, unknown> = {}) {
	return { sections: [{ title: [], blocks: [] }], fields: [], cards: [], hidden: [], ...overrides };
}

function choiceField(name: string, values: string[], overrides: Record<string, unknown> = {}) {
	return {
		kind: 'choice', name, multi: false, select: false, other: false, label: [{ text: name }], required: false,
		options: values.map((value) => ({ value, label: [{ text: value }], checked: false, disabled: false })),
		...overrides
	};
}

function submission(data: Record<string, unknown>, action = 'submit'): string {
	return JSON.stringify({ action, data, annotations: [] });
}

function payload(data: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
	return JSON.stringify({ action: 'submit', data, annotations: [], ...extra });
}

const strictModules = {
	...modules,
	fieldQuestions: (value: { fields: { name: string }[] }) => new Map(value.fields.map((field) => [field, field.name])),
	fieldError: (field: { required: boolean }, value: unknown) => {
		if (field.required && (value === undefined || value === '')) return 'Required';
		if (value === 'bad') return 'Invalid';
		return undefined;
	}
};

describe('ask: blocchi del modulo', () => {
	it('accetta testo, immagini, SVG e diagrammi Mermaid', () => {
		const value = {
			sections: [{
				blocks: [
					{ kind: 'text', spans: [{ text: 'Scegli' }], heading: false },
					{ kind: 'image', src: 'data:image/png;base64,AAAA', alt: 'Anteprima' },
					{ kind: 'svg', markup: '<svg/>', alt: 'Icona' },
					{ kind: 'mermaid', source: 'graph TD; A-->B' }
				]
			}],
			cards: []
		};
		assert.equal(formBlockProblem(value), undefined);
	});

	it('rifiuta un blocco sconosciuto con il nome del blocco', () => {
		const problem = formBlockProblem({ sections: [{ blocks: [{ kind: 'chart' } as never] }], cards: [] });
		assert.match(problem ?? '', /chart/);
		assert.match(problem ?? '', /Mermaid|aggiorna Studio|update Studio/i);
	});

	it('rifiuta un campo dentro una carta <booldeck>', () => {
		const problem = formBlockProblem({
			sections: [],
			cards: [{ blocks: [{ kind: 'field', field: textField('x') } as never] }]
		});
		assert.match(problem ?? '', /carta|card/i);
	});
});

describe('ask: risposte delle carte', () => {
	const cards = [
		{ name: 'beta', blocks: [], yes: 'Si', no: 'No' },
		{ name: 'dark', blocks: [], yes: 'Si', no: 'No' }
	];

	it('un modulo di sole carte restituisce i booleani per nome', () => {
		const parsed = readSubmission(submission({ beta: true, dark: false }), form({ cards }), modules, () => {});
		assert.deepEqual({ ...parsed.submission.data }, { beta: true, dark: false });
	});

	it('una carta saltata non compare nella risposta', () => {
		const parsed = readSubmission(submission({ beta: true }), form({ cards }), modules, () => {});
		assert.deepEqual({ ...parsed.submission.data }, { beta: true });
	});

	it('un modulo misto conserva campi e carte', () => {
		const value = form({ fields: [textField('titolo')], cards: [cards[0]] });
		const parsed = readSubmission(submission({ titolo: 'Rilascio', beta: false }), value, modules, () => {});
		assert.deepEqual({ ...parsed.submission.data }, { titolo: 'Rilascio', beta: false });
	});

	it('rifiuta un testo al posto del verdetto di una carta', () => {
		assert.throws(
			() => readSubmission(submission({ beta: 'si' }), form({ cards }), modules, () => {}),
			/carta|card answer/i
		);
	});

	it('rifiuta un booleano su un campo normale', () => {
		assert.throws(
			() => readSubmission(submission({ titolo: true }), form({ fields: [textField('titolo')] }), modules, () => {}),
			/campo|field value/i
		);
	});

	it('rifiuta un nome che non appartiene ne a campi ne a carte', () => {
		assert.throws(
			() => readSubmission(submission({ estraneo: true }), form({ cards }), modules, () => {}),
			/estraneo|unknown field/i
		);
	});
});

describe('ask: consigli e valori attuali nel markup', () => {
	it('legge data-current e data-recommended senza selezionare il consiglio', () => {
		const field = choiceField('mode', ['a', 'b']);
		const marks = formChoiceMarks(
			form({ fields: [field] }) as never,
			'<form><input type="radio" name="mode" value="a" data-recommended><input type="radio" name="mode" value="b" data-current></form>'
		);
		assert.deepEqual({ ...marks.current }, { mode: 'b' });
		assert.deepEqual({ ...marks.recommended }, { mode: 'a' });
	});

	it('non considera attuali marcatori negativi o esempi nel testo libero', () => {
		const field = choiceField('mode', ['a', 'b']);
		const marks = formChoiceMarks(form({ fields: [field] }) as never,
			'<form><textarea><input type="radio" name="mode" value="a" data-current></textarea>' +
			'<input type="radio" name="mode" value="a" data-current="false"></form>');
		assert.deepEqual({ ...marks.current }, {});
	});
	it('checked resta un consiglio quando manca data-current', () => {
		const field = choiceField('mode', ['a', 'b']);
		const marks = formChoiceMarks(
			form({ fields: [field] }) as never,
			'<form><input type="radio" name="mode" value="a" checked><input type="radio" name="mode" value="b"></form>'
		);
		assert.deepEqual({ ...marks.current }, {});
		assert.deepEqual({ ...marks.recommended }, { mode: 'a' });
	});

	it('un select senza selected non eredita la prima opzione e legge i marcatori', () => {
		const field = choiceField('theme', ['light', 'dark'], { select: true });
		const plain = formChoiceMarks(
			form({ fields: [field] }) as never,
			'<form><select name="theme"><option value="light">Light</option><option value="dark">Dark</option></select></form>'
		);
		assert.deepEqual({ ...plain.current }, {});
		assert.deepEqual({ ...plain.recommended }, {});
		const marked = formChoiceMarks(
			form({ fields: [field] }) as never,
			'<form><select name="theme"><option value="light" selected data-recommended>Light</option><option value="dark" data-current>Dark</option></select></form>'
		);
		assert.deepEqual({ ...marked.current }, { theme: 'dark' });
		assert.deepEqual({ ...marked.recommended }, { theme: 'light' });
	});

	it('un valore attuale incerto, disabilitato o su scelta multipla non viene fidato', () => {
		const disabled = choiceField('mode', ['a', 'b']);
		disabled.options[1].disabled = true;
		const marks = formChoiceMarks(
			form({
				fields: [disabled, choiceField('pick', ['x', 'y']), choiceField('tags', ['a'], { multi: true })]
			}) as never,
			'<form><input type="radio" name="mode" value="b" data-current><input type="radio" name="pick" value="x" data-current><input type="radio" name="pick" value="y" data-current><input type="checkbox" name="tags" value="a" data-current></form>'
		);
		assert.deepEqual({ ...marks.current }, {});
		assert.deepEqual({ ...marks.recommended }, {});
	});
});

describe('ask: chiarimenti e note delle carte nella busta', () => {
	it('accetta un chiarimento su un campo obbligatorio senza fabbricare la risposta', () => {
		const value = form({ fields: [choiceField('mode', ['a', 'b'], { required: true })] });
		let remembered: AskFormDraft | undefined;
		const parsed = readSubmission(
			payload({}, { clarifications: { mode: 'Perche B richiede una migrazione?' } }),
			value as never,
			strictModules as never,
			(draft) => { remembered = draft; }
		);
		assert.deepEqual({ ...parsed.submission.data }, {});
		assert.deepEqual({ ...parsed.submission.clarifications }, { mode: 'Perche B richiede una migrazione?' });
		assert.equal(remembered?.clarifications?.mode, 'Perche B richiede una migrazione?');
	});

	it('preserva la validazione delle risposte reali', () => {
		const value = form({ fields: [choiceField('mode', ['a', 'b'], { required: true }), textField('name')] });
		value.fields[1].required = true;
		assert.throws(
			() => readSubmission(payload({}, { clarifications: { mode: 'dubbio' } }), value as never, strictModules as never, () => {}),
			/name: Required/
		);
		assert.throws(
			() => readSubmission(payload({ name: 'bad' }, { clarifications: { mode: 'dubbio' } }), value as never, strictModules as never, () => {}),
			/name: Invalid/
		);
	});

	it('rifiuta chiarimenti vuoti, estranei o accompagnati da una risposta', () => {
		const value = form({ fields: [choiceField('mode', ['a', 'b'])] });
		assert.throws(
			() => readSubmission(payload({}, { clarifications: { mode: '   ' } }), value as never, strictModules as never, () => {}),
			/Scrivi|Write/
		);
		assert.throws(
			() => readSubmission(payload({}, { clarifications: { estraneo: 'x' } }), value as never, strictModules as never, () => {}),
			/Chiarimento|clarification/
		);
		assert.throws(
			() => readSubmission(payload({ mode: 'a' }, { clarifications: { mode: 'dubbio' } }), value as never, strictModules as never, () => {}),
			/chiarimento|clarification/
		);
	});

	it('un chiarimento su un campo nascosto non riceve il valore di ripiego', () => {
		const value = form({ fields: [textField('name')], hidden: [['name', 'fallback']] });
		const parsed = readSubmission(
			payload({}, { clarifications: { name: 'che nome?' } }),
			value as never,
			strictModules as never,
			() => {}
		);
		assert.equal(parsed.submission.data.name, undefined);
		assert.equal(parsed.submission.clarifications?.name, 'che nome?');
	});

	it('accetta note e foto sulle carte e registra le carte saltate', () => {
		const cards = [{ name: 'beta', blocks: [], yes: 'Si', no: 'No' }];
		const value = form({ cards });
		const annotated = readSubmission(
			JSON.stringify({
				action: 'submit',
				data: { beta: true },
				annotations: [{ field: 'beta', note: 'solo su Mac', images: [{ type: 'image', data: 'QQ==', mimeType: 'image/png' }] }]
			}),
			value as never,
			strictModules as never,
			() => {}
		);
		assert.equal(annotated.submission.annotations[0].field, 'beta');
		assert.equal(annotated.submission.annotations[0].images.length, 1);
		let remembered: AskFormDraft | undefined;
		const skipped = readSubmission(
			payload({}, { skipped: ['beta'] }),
			value as never,
			strictModules as never,
			(draft) => { remembered = draft; }
		);
		assert.deepEqual(skipped.submission.skipped, ['beta']);
		assert.deepEqual(remembered?.skipped, ['beta']);
		assert.throws(
			() => readSubmission(payload({ beta: true }, { skipped: ['beta'] }), value as never, strictModules as never, () => {}),
			/saltata|skipped/
		);
	});
});

describe('ask: domanda rimasta in attesa (ASK-033)', () => {
	const message = (value: Record<string, unknown>) => ({ type: 'message', message: value });
	const ask = message({ role: 'assistant', content: [{ type: 'toolCall', id: 'a1', name: 'ask', arguments: { html: '<form></form>' } }] });
	const outcome = (text: string) => message({ role: 'toolResult', toolCallId: 'a1', isError: true, content: [{ type: 'text', text }] });
	const closed = outcome('RPC client disconnected before extension UI response completed');
	const aborted = message({ role: 'assistant', stopReason: 'aborted', content: [] });
	const user = message({ role: 'user', content: 'avanti' });

	it('ritrova la domanda caduta con il processo, anche senza esito registrato', () => {
		assert.equal(findSavedAsk([user, ask, closed, aborted, { type: 'custom', customType: 'session_exit' }])?.recorded, true);
		assert.equal(findSavedAsk([user, ask])?.recorded, false);
	});

	it('non ripropone da sola una domanda annullata, superata, risposta o gia chiusa', () => {
		assert.equal(findSavedAsk([ask, outcome('Ask tool was cancelled by the user'), aborted]), undefined);
		assert.equal(findSavedAsk([ask, closed, user]), undefined);
		assert.equal(findSavedAsk([ask, closed, message({ role: 'assistant', content: [{ type: 'text', text: 'Proseguo' }] })]), undefined);
		assert.equal(findSavedAsk([ask, closed, { type: 'custom_message', customType: 'studio-ask-answer' }]), undefined);
		assert.equal(findSavedAsk([ask, closed, { type: 'custom', customType: 'studio-ask-dismissed', data: { toolCallId: 'a1' } }]), undefined);
	});

	it('con il pulsante si riapre anche una domanda annullata', () => {
		assert.equal(findSavedAsk([ask, outcome('Ask tool was cancelled by the user'), aborted], 'a1')?.toolCallId, 'a1');
	});
});

// Da omp 19.4.2 le chiamate di un messaggio partono insieme: due `ask` nello
// stesso turno devono aprirsi una dopo l'altra, non fallire.
describe('ask: domande nello stesso messaggio', () => {
	type Execute = (id: string, params: { html: string }, signal: AbortSignal | undefined, onUpdate: unknown, ctx: unknown) => Promise<unknown>;
	// Un giro di macrotask basta: la fila si muove solo con microtask.
	const settle = () => new Promise((resolve) => setImmediate(resolve));

	function registerAsk(): Execute {
		process.env.OMP_STUDIO_ASK = '1';
		let execute: Execute | undefined;
		studioAskExtension({
			zod: { string: () => ({ describe: () => ({}) as never }), object: () => ({}) },
			registerTool: (definition: { execute: Execute }) => { execute = definition.execute; }
		} as never);
		assert.ok(execute);
		return execute;
	}

	function harness() {
		const opened: string[] = [];
		const finish = new Map<string, () => void>();
		const ctx = {
			hasUI: true, agent: { kind: 'main' }, ui: {}, cwd: process.cwd(),
			invokeTool: (params: { html: string }) => {
				opened.push(params.html);
				const { promise, resolve } = Promise.withResolvers<unknown>();
				finish.set(params.html, () => resolve({ content: [], details: { answers: [] } }));
				return promise;
			}
		};
		return { opened, finish, ctx };
	}

	it('la seconda domanda aspetta la risposta alla prima', async () => {
		const execute = registerAsk();
		const { opened, finish, ctx } = harness();
		const first = execute('a', { html: 'uno' }, undefined, undefined, ctx);
		const second = execute('b', { html: 'due' }, undefined, undefined, ctx);
		await settle();
		assert.deepEqual(opened, ['uno']);
		finish.get('uno')?.();
		await first;
		await settle();
		assert.deepEqual(opened, ['uno', 'due']);
		finish.get('due')?.();
		await second;
	});

	it('una domanda annullata in attesa non apre il modulo e non scavalca la fila', async () => {
		const execute = registerAsk();
		const { opened, finish, ctx } = harness();
		const first = execute('a', { html: 'uno' }, undefined, undefined, ctx);
		const abort = new AbortController();
		const cancelled = execute('b', { html: 'due' }, abort.signal, undefined, ctx);
		const third = execute('c', { html: 'tre' }, undefined, undefined, ctx);
		abort.abort(new Error('annullata'));
		await assert.rejects(cancelled, /annullata/);
		await settle();
		assert.deepEqual(opened, ['uno']);
		finish.get('uno')?.();
		await first;
		await settle();
		assert.deepEqual(opened, ['uno', 'tre']);
		finish.get('tre')?.();
		await third;
	});
});
