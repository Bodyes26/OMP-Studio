// Il modello del modulo ask condivide la busta con `extensions/studio-ask.ts`
// ma non il parser HTML (quello resta canonico in omp). Qui si verifica la
// parte Studio: un diagramma Mermaid e' un blocco noto, un blocco sconosciuto
// non produce una richiesta (quindi niente editor JSON), le carte `<booldeck>`
// rispondono con un booleano per nome e le carte saltate restano fuori.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	ASK_FORM_TITLE_PREFIX,
	buildAskFormSubmission,
	createAskFormDraft,
	parseAskFormRequest,
	type AskFormModel,
	type AskFormRequest,
	type FormCard
} from '../src/lib/agent/askForm.ts';

function model(overrides: Partial<AskFormModel> = {}): AskFormModel {
	return { sections: [], fields: [], cards: [], hidden: [], questions: {}, ...overrides };
}

function request(form: AskFormModel, draft?: AskFormRequest['draft']): AskFormRequest {
	return {
		version: 1,
		toolCallId: 'call-1',
		title: 'Domanda',
		html: '<form></form>',
		form,
		defaults: {},
		...(draft ? { draft } : {})
	};
}

function envelope(value: AskFormRequest): { title: string; prefill: string } {
	const toolCallId = value.toolCallId;
	return {
		title: `${ASK_FORM_TITLE_PREFIX}${JSON.stringify({ version: 1, toolCallId })}`,
		prefill: JSON.stringify(value)
	};
}

function card(name: string, text: string, yes = 'Si', no = 'No'): FormCard {
	return { name, blocks: [{ kind: 'text', spans: [{ text }], heading: false }], yes, no };
}

describe('modello ask: blocchi Mermaid', () => {
	it('accetta il blocco mermaid prodotto da omp 19.4', () => {
		const value = request(model({
			sections: [{
				title: [],
				blocks: [
					{ kind: 'text', spans: [{ text: 'Flusso' }], heading: false },
					{ kind: 'mermaid', source: 'flowchart TD\n A --> B' }
				]
			}]
		}));
		const { title, prefill } = envelope(value);
		const parsed = parseAskFormRequest(title, prefill);
		assert.ok(parsed);
		const blocks = parsed.form.sections[0].blocks;
		assert.deepEqual(blocks[1], { kind: 'mermaid', source: 'flowchart TD\n A --> B' });
	});

	it('una busta senza carte resta valida e ottiene un elenco vuoto', () => {
		const value = request(model());
		delete (value.form as Partial<AskFormModel>).cards;
		const { title, prefill } = envelope(value);
		const parsed = parseAskFormRequest(title, prefill);
		assert.ok(parsed);
		assert.deepEqual(parsed.form.cards, []);
	});

	it('un blocco sconosciuto non produce una richiesta (niente editor generico)', () => {
		const value = request(model({
			sections: [{ title: [], blocks: [{ kind: 'chart', spec: '{}' } as never] }]
		}));
		const { title, prefill } = envelope(value);
		assert.equal(parseAskFormRequest(title, prefill), null);
		// La sessione riconosce comunque il titolo del modulo e annulla.
		assert.ok(title.startsWith(ASK_FORM_TITLE_PREFIX));
	});
});

describe('modello ask: carte <booldeck>', () => {
	it('un modulo di sole carte restituisce un booleano per nome', () => {
		const form = model({ cards: [card('beta', 'Pubblica la beta?'), card('dark', 'Tema scuro?')] });
		const draft = createAskFormDraft(request(form));
		draft.data.beta = true;
		draft.data.dark = false;
		const submission = buildAskFormSubmission(form, draft, 'submit');
		assert.deepEqual({ ...submission.data }, { beta: true, dark: false });
	});

	it('una carta non risposta resta saltata e non entra nei dati', () => {
		const form = model({ cards: [card('beta', 'Pubblica la beta?'), card('dark', 'Tema scuro?')] });
		const draft = createAskFormDraft(request(form));
		draft.data.beta = false;
		const submission = buildAskFormSubmission(form, draft, 'submit');
		assert.deepEqual({ ...submission.data }, { beta: false });
	});

	it('un modulo misto mantiene campi e carte', () => {
		const form = model({
			fields: [{
				kind: 'text', name: 'titolo', type: 'text', multiline: false, label: [{ text: 'Titolo' }],
				value: '', placeholder: '', required: false, rows: 1
			}],
			cards: [card('beta', 'Pubblica la beta?')]
		});
		const draft = createAskFormDraft(request(form));
		draft.data.titolo = 'Rilascio';
		draft.data.beta = true;
		const submission = buildAskFormSubmission(form, draft, 'submit');
		assert.deepEqual({ ...submission.data }, { titolo: 'Rilascio', beta: true });
	});

	it('la bozza salvata conserva le risposte booleane delle carte', () => {
		const form = model({ cards: [card('beta', 'Pubblica la beta?')] });
		const { title, prefill } = envelope(request(form, {
			data: { beta: true }, annotations: [], other: {}
		}));
		const parsed = parseAskFormRequest(title, prefill);
		assert.ok(parsed);
		assert.equal(parsed.draft?.data.beta, true);
		// Il booleano sopravvive alla copia della bozza usata dal modulo.
		const draft = createAskFormDraft(parsed);
		assert.equal(draft.data.beta, true);
	});
});
