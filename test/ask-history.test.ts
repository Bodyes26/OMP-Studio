// Storico domande: domanda intera, scelte, note, immagini, risposte reali dei
// moduli HTML e stati distinti (attesa, chiusa, scaduta, risposta).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildAskHistory, isAskTimedOut } from '../src/lib/agent/askHistory.ts';

const LONG_QUESTION =
	'Quale strategia di sincronizzazione vuoi adottare fra le due macchine collegate quando il lavoro resta in sospeso per più di un minuto?';

describe('AskTrace: modello dello storico espandibile', () => {
	it('legge domanda intera, scelta multipla e testo libero dal formato legacy', () => {
		const history = buildAskHistory(
			{
				questions: [
					{ id: 'fruit', header: 'Frutta', question: LONG_QUESTION, options: [{ label: 'Apple' }, { label: 'Banana' }] },
					{ id: 'toppings', header: 'Guarnizioni', question: 'Quali guarnizioni?', multi: true, options: [{ label: 'Chocolate' }] }
				]
			},
			{
				details: {
					results: [
						{
							id: 'fruit',
							question: LONG_QUESTION,
							options: ['Apple', 'Banana'],
							multi: false,
							selectedOptions: ['Apple (nota: senza buccia)']
						},
						{
							id: 'toppings',
							question: 'Quali guarnizioni?',
							options: ['Chocolate'],
							multi: true,
							selectedOptions: ['Chocolate'],
							customInput: 'Sprinkles & Nuts'
						}
					]
				}
			},
			false
		);

		assert.equal(history.state, 'answered');
		assert.equal(history.answerAvailable, true);
		assert.equal(history.expandable, true);
		assert.equal(history.headline, LONG_QUESTION);
		assert.equal(history.extra, 1);
		assert.equal(history.answers[0].question, LONG_QUESTION);
		assert.deepEqual(history.answers[0].choices, ['Apple']);
		assert.equal(history.answers[0].note, 'senza buccia');
		assert.deepEqual(history.answers[1].choices, ['Chocolate', '“Sprinkles & Nuts”']);
	});

	it('mostra le risposte reali del modulo HTML, la nota e la foto allegate al campo', () => {
		const history = buildAskHistory(
			{
				html: '<form><h1>Passaggio fra Mac e Windows</h1></form>'
			},
			{
				details: {
					answers: [
						{ name: 'layout', question: 'Misure delle colonne', answer: 'Condivise' },
						{ name: 'effect', question: 'Dove mostrare la transizione?', answer: 'Tutto lo spazio' },
						{ name: 'waves', question: 'Quali ondate implemento ora?', answer: '1-measure, 2-arrival' },
						{ name: 'free', question: 'Note libere', answer: '', annotationOnly: true },
						{ name: 'optional', question: 'Campo facoltativo', answer: '' }
					],
					annotations: [
						{ field: 'effect', note: 'solo nello spostamento', imageIndices: [1] },
						{ field: 'free', note: 'spostare dopo', imageIndices: [] }
					],
					delegated: false
				},
				content: [
					{ type: 'text', text: 'User answers' },
					{ type: 'image', data: 'QUJD', mimeType: 'image/png' }
				]
			},
			false
		);

		assert.equal(history.state, 'answered');
		assert.equal(history.answerAvailable, true);
		assert.equal(history.answers.length, 5);
		assert.equal(history.answers[0].question, 'Misure delle colonne');
		assert.deepEqual(history.answers[0].choices, ['Condivise']);
		assert.equal(history.answers[1].question, 'Dove mostrare la transizione?');
		assert.deepEqual(history.answers[1].choices, ['Tutto lo spazio']);
		assert.equal(history.answers[1].note, 'solo nello spostamento');
		assert.deepEqual(history.answers[1].images, [{ data: 'QUJD', mimeType: 'image/png' }]);
		assert.deepEqual(history.answers[2].choices, ['1-measure, 2-arrival']);
		assert.equal(history.answers[3].kind, 'answered');
		assert.deepEqual(history.answers[3].choices, []);
		assert.equal(history.answers[3].note, 'spostare dopo');
		assert.equal(history.answers[4].kind, 'none');
	});

	it('mostra il chiarimento come dubbio distinto da una risposta o da Altro', () => {
		const history = buildAskHistory(
			{ html: '<form></form>' },
			{
				details: {
					answers: [
						{ name: 'store', question: 'Archivio', answer: 'Mantieni locale' },
						{ name: 'indice', question: 'Indice condiviso', answer: '' }
					],
					clarifications: [
						{ field: 'indice', question: 'Indice condiviso', text: 'Perche B richiede una migrazione?' }
					],
					delegated: false
				}
			},
			false
		);
		assert.equal(history.state, 'answered');
		assert.deepEqual(history.answers[0].choices, ['Mantieni locale']);
		assert.equal(history.answers[0].clarification, undefined);
		assert.deepEqual(history.answers[1].choices, []);
		assert.equal(history.answers[1].clarification, 'Perche B richiede una migrazione?');
		assert.equal(history.answers[1].kind, 'answered');
		assert.equal(history.clarificationOnly, false);
		const only = buildAskHistory(
			{ html: '<form></form>' },
			{
				details: {
					answers: [{ name: 'indice', question: 'Indice condiviso', answer: '' }],
					clarifications: [{ field: 'indice', question: 'Indice condiviso', text: 'Serve una migrazione?' }],
					delegated: false
				}
			},
			false
		);
		assert.equal(only.state, 'answered');
		assert.equal(only.clarificationOnly, true);
	});

	it('distingue la delega esplicita all agente', () => {
		const history = buildAskHistory(
			{ html: '<form></form>' },
			{
				details: {
					answers: [{ name: 'layout', question: 'Misure delle colonne', answer: 'Condivise' }],
					delegated: true
				}
			},
			false
		);

		assert.equal(history.state, 'answered');
		assert.equal(history.answerAvailable, true);
		assert.equal(history.answers[0].kind, 'decided');
		assert.deepEqual(history.answers[0].choices, []);
	});

	it('tiene distinto il timeout con valori predefiniti, sia HTML sia legacy', () => {
		assert.equal(isAskTimedOut({ results: [{ timedOut: true }] }), true);
		assert.equal(isAskTimedOut({ answers: [], timedOut: false }), false);
		assert.equal(isAskTimedOut(undefined), false);

		const html = buildAskHistory(
			{ html: '<form></form>' },
			{
				details: {
					answers: [{ name: 'choose', question: 'Quale opzione?', answer: 'A' }],
					timedOut: true
				}
			},
			false
		);
		assert.equal(html.state, 'timed-out');
		assert.equal(html.answerAvailable, true);
		assert.deepEqual(html.answers[0].choices, ['A']);

		const legacy = buildAskHistory(
			{ question: 'Quale opzione?' },
			{
				details: {
					results: [
						{
							id: 'q1',
							question: 'Quale opzione?',
							options: ['A', 'B'],
							selectedOptions: ['A'],
							timedOut: true
						}
					]
				}
			},
			false
		);
		assert.equal(legacy.state, 'timed-out');
		assert.equal(legacy.answerAvailable, true);
	});

	it('tiene attesa e chiusa senza risposta senza inventare un contenitore di risposta', () => {
		const waiting = buildAskHistory(
			{ questions: [{ question: 'Continuare?', options: [{ label: 'Sì' }, { label: 'No' }] }] },
			undefined,
			true
		);
		assert.equal(waiting.state, 'waiting');
		assert.equal(waiting.answerAvailable, false);
		assert.equal(waiting.expandable, false);

		const closed = buildAskHistory({ questions: [{ question: 'Continuare?' }] }, undefined, false);
		assert.equal(closed.state, 'closed');
		assert.equal(closed.headline, 'Continuare?');
		assert.equal(closed.expandable, true);
		assert.equal(closed.answerAvailable, false);
	});

	it('un errore resta chiuso anche se i dettagli portano risposte', () => {
		const history = buildAskHistory(
			{ html: '<form></form>' },
			{
				isError: true,
				details: {
					answers: [{ name: 'choose', question: 'Quale opzione?', answer: 'A' }]
				}
			},
			false
		);

		assert.equal(history.state, 'closed');
		assert.equal(history.hasAnswer, true);
		assert.equal(history.answerAvailable, false);
	});

	it('una risposta HTML tutta vuota resta chiusa e leggibile', () => {
		const history = buildAskHistory(
			{ html: '<form></form>' },
			{
				details: {
					answers: [{ name: 'choose', question: 'Quale opzione?', answer: '' }],
					delegated: false
				}
			},
			false
		);

		assert.equal(history.state, 'closed');
		assert.equal(history.hasAnswer, false);
		assert.equal(history.answerAvailable, false);
		assert.equal(history.headline, 'Quale opzione?');
		assert.equal(history.expandable, true);
	});

	it('recupera titolo e domande del modulo HTML chiuso senza risultato', () => {
		const history = buildAskHistory(
			{ html: '<form><h1>Passaggio fra Mac e Windows</h1></form>' },
			undefined,
			false
		);

		assert.equal(history.state, 'closed');
		assert.equal(history.headline, 'Passaggio fra Mac e Windows');
		assert.equal(history.expandable, true);
		assert.equal(history.answerAvailable, false);
	});
});
