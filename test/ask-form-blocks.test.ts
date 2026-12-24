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
	copyAskFormDraft,
	createAskFormDraft,
	isAskFormDraft,
	isAskFormSubmission,
	parseAskFormRequest,
	type AskFormModel,
	type AskFormRequest,
	type FormCard,
	type FormChoiceField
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

function choice(name: string, values: string[], overrides: Partial<FormChoiceField> = {}): FormChoiceField {
	return {
		kind: 'choice', name, multi: false, select: false, other: false, label: [{ text: name }], required: false,
		options: values.map((value, index) => ({
			value, label: [{ text: value }], checked: index === 0, disabled: false
		})),
		...overrides
	};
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

describe('modello ask: consigli, valori attuali e bozze', () => {
	it('un consiglio non parte selezionato; solo il valore attuale verificato resta', () => {
		const form = model({ fields: [choice('mode', ['a', 'b'])] });
		const suggested = createAskFormDraft({ ...request(form), defaults: { mode: 'a' } });
		assert.equal(suggested.data.mode, undefined);
		const verified = createAskFormDraft({ ...request(form), defaults: { mode: 'a' }, current: { mode: 'b' } });
		assert.equal(verified.data.mode, 'b');
		const uncertain = createAskFormDraft({ ...request(form), defaults: { mode: 'a' }, current: { mode: 'missing' } });
		assert.equal(uncertain.data.mode, undefined);
	});

	it('le scelte multiple non ereditano i valori spuntati come suggerimento', () => {
		const form = model({ fields: [choice('tags', ['a', 'b'], { multi: true })] });
		const draft = createAskFormDraft({ ...request(form), defaults: { tags: ['a'] } });
		assert.equal(draft.data.tags, undefined);
	});

	it('la busta accetta solo mappe current/recommended di scelte singole esistenti', () => {
		const form = model({ fields: [choice('mode', ['a', 'b']), choice('tags', ['a'], { multi: true })] });
		const valid = { ...request(form), current: { mode: 'b' }, recommended: { mode: 'a' } };
		assert.ok(parseAskFormRequest(envelope(valid).title, envelope(valid).prefill));
		for (const patch of [
			{ current: { mode: 'missing' } },
			{ current: { tags: 'a' } },
			{ current: { mode: 'b' }, recommended: { nope: 'a' } },
			{ current: { mode: 1 } }
		]) {
			const value = { ...request(form), ...patch };
			assert.equal(parseAskFormRequest(envelope(value).title, envelope(value).prefill), null);
		}
	});

	it('bozza e risposta distinguono chiarimenti non vuoti da chiavi attive vuote', () => {
		const draft = { data: { mode: 'a' }, annotations: [], other: {}, skipped: ['idea'], clarifications: { mode: '' } };
		assert.equal(isAskFormDraft(draft), true);
		assert.equal(isAskFormDraft({ ...draft, skipped: [1] }), false);
		assert.equal(isAskFormDraft({ ...draft, clarifications: { mode: 1 } }), false);
		assert.equal(isAskFormSubmission({ action: 'submit', data: {}, annotations: [], clarifications: { mode: 'perche?' } }), true);
		assert.equal(isAskFormSubmission({ action: 'submit', data: {}, annotations: [], clarifications: { mode: '   ' } }), false);
		const copied = copyAskFormDraft(draft);
		copied.skipped?.push('altra');
		const copiedClarifications = copied.clarifications;
		assert.ok(copiedClarifications);
		copiedClarifications.mode = 'testo';
		assert.deepEqual(draft.skipped, ['idea']);
		assert.equal(draft.clarifications.mode, '');
	});

	it('la busta salvata conserva saltate e chiarimenti', () => {
		const value = {
			...request(model({ fields: [choice('mode', ['a', 'b'])] })),
			draft: { data: {}, annotations: [], other: {}, skipped: ['idea'], clarifications: { mode: 'perche?' } }
		};
		const parsed = parseAskFormRequest(envelope(value).title, envelope(value).prefill);
		assert.ok(parsed);
		assert.deepEqual(parsed.draft?.skipped, ['idea']);
		assert.equal(parsed.draft?.clarifications?.mode, 'perche?');
	});
});

describe('modello ask: chiarimenti e note delle carte nella risposta', () => {
	it('un chiarimento su un campo obbligatorio sostituisce la risposta senza fabbricarla', () => {
		const form = model({
			fields: [
				choice('mode', ['a', 'b'], { required: true }),
				{ kind: 'text', name: 'nome', type: 'text', multiline: false, label: [{ text: 'Nome' }], value: '', placeholder: '', required: true, rows: 1 }
			]
		});
		const draft = createAskFormDraft(request(form));
		draft.data.mode = 'a';
		draft.data.nome = 'Ada';
		draft.clarifications = { mode: 'Perche B richiede una migrazione?' };
		const submission = buildAskFormSubmission(form, draft, 'submit');
		assert.deepEqual({ ...submission.data }, { nome: 'Ada' });
		assert.deepEqual({ ...submission.clarifications }, { mode: 'Perche B richiede una migrazione?' });
	});

	it('un chiarimento su un campo con ripiego nascosto non invia il ripiego', () => {
		const form = model({
			fields: [choice('mode', ['a', 'b'])],
			hidden: [['mode', 'none']]
		});
		const draft = createAskFormDraft(request(form));
		draft.data.mode = 'a';
		draft.clarifications = { mode: 'Che cosa comporta?' };
		const submission = buildAskFormSubmission(form, draft, 'submit');
		assert.equal(submission.data.mode, undefined);
		assert.deepEqual({ ...submission.clarifications }, { mode: 'Che cosa comporta?' });
	});

	it('una chiave di chiarimento vuota non diventa ne risposta ne chiarimento', () => {
		const form = model({ fields: [choice('mode', ['a', 'b'])] });
		const draft = createAskFormDraft(request(form));
		draft.data.mode = 'a';
		draft.clarifications = { mode: '  ' };
		const submission = buildAskFormSubmission(form, draft, 'submit');
		assert.equal(submission.data.mode, undefined);
		assert.equal(submission.clarifications, undefined);
	});

	it('accetta note e foto sulle carte, conserva le carte saltate e scarta nomi estranei', () => {
		const form = model({ cards: [card('beta', 'Pubblica la beta?')] });
		const draft = createAskFormDraft(request(form));
		draft.skipped = ['beta', 'estraneo'];
		draft.annotations = [
			{ field: 'beta', note: 'solo su Mac', images: [{ type: 'image', data: 'QQ==', mimeType: 'image/png' }] },
			{ field: 'estraneo', note: 'no', images: [] }
		];
		const submission = buildAskFormSubmission(form, draft, 'submit');
		assert.deepEqual(submission.skipped, ['beta']);
		assert.equal(submission.annotations.length, 1);
		assert.equal(submission.annotations[0].field, 'beta');
		assert.equal(submission.annotations[0].images.length, 1);
	});
});
