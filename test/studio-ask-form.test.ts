// L'estensione `ask` e' l'unico punto che vede il parser canonico di omp.
// Qui si verifica che un blocco che il frontend non conosce venga rifiutato
// con un errore leggibile (invece di aprire un modulo che poi diventa editor
// JSON) e che le risposte delle carte `<booldeck>` siano accettate come
// booleani per nome, mentre un campo non puo' ricevere un booleano.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import studioAskExtension, { formBlockProblem, readSubmission } from '../extensions/studio-ask.ts';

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

function submission(data: Record<string, unknown>, action = 'submit'): string {
	return JSON.stringify({ action, data, annotations: [] });
}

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
