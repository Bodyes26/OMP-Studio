// L'estensione `ask` e' l'unico punto che vede il parser canonico di omp.
// Qui si verifica che un blocco che il frontend non conosce venga rifiutato
// con un errore leggibile (invece di aprire un modulo che poi diventa editor
// JSON) e che le risposte delle carte `<booldeck>` siano accettate come
// booleani per nome, mentre un campo non puo' ricevere un booleano.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formBlockProblem, readSubmission } from '../extensions/studio-ask.ts';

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
