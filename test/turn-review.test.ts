/** Controllo della risposta: stati mostrati e lista di lavoro (CRI-001…006). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildReviewMaterial, locateQuote, resolveReview, todoGapsByTurns, type RawReviewPoint } from '../src/lib/agent/turnReview.ts';
import type { TranscriptEntry } from '../src/lib/agent/session.svelte.ts';

let nextId = 1;
const user = (content: string): TranscriptEntry => ({ id: nextId++, kind: 'user', content, images: [] });
const assistant = (text: string, messageTs?: number): TranscriptEntry => ({ id: nextId++, kind: 'assistant', blocks: [{ type: 'text', text }], messageTs });
function tool(toolName: string, args: Record<string, unknown>, { output = '', exitCode = 0, isError = false } = {}): TranscriptEntry {
	const id = nextId++;
	return {
		id,
		kind: 'tool',
		toolCallId: `call-${id}`,
		toolName,
		args,
		result: { content: [{ type: 'text', text: output }], details: exitCode ? { exitCode } : {}, isError },
		running: false,
		startedAt: 0
	};
}
const point = (over: Partial<RawReviewPoint>): RawReviewPoint => ({
	label: 'punto', requestQuote: 'aggiorna il modulo', kind: 'action', state: 'addressed', answerQuote: null, evidence: [], ...over
});
function material(entries: TranscriptEntry[], opening = entries[0]) {
	const built = buildReviewMaterial(entries, opening.id);
	assert.ok(built);
	return built;
}

const todoGaps = (calls: Parameters<typeof todoGapsByTurns>[0][number]['calls']) =>
	todoGapsByTurns([{ turn: 0, calls }]).get(0) ?? null;

describe('Controllo della risposta: stati', () => {
	it('tre richieste: provata, promessa e omessa (CRI-001, CRI-002)', () => {
		const m = material([
			user('Aggiorna il modulo, scrivi la guida e togli il vecchio menu.'),
			tool('edit', { path: 'src/form.ts' }),
			tool('bash', { command: 'npm test' }),
			assistant('Ho aggiornato il **modulo** e scritto la guida. Fatto.')
		]);
		const points = resolveReview(m, [
			point({ answerQuote: 'Ho aggiornato il modulo', evidence: ['T1', 'T2'] }),
			point({ requestQuote: 'scrivi la guida', answerQuote: 'scritto la guida' }),
			point({ requestQuote: 'togli il vecchio menu', state: 'silent' })
		]);
		assert.deepEqual(points.map((p) => p.state), ['addressed', 'claimed', 'silent']);
		assert.equal(points[0].evidence[0].path, 'src/form.ts');
	});

	it('«fatto» senza strumenti, con sola lettura o con un comando fallito resta dichiarato', () => {
		const m = material([
			user('aggiorna il modulo'),
			tool('read', { path: 'src/form.ts' }),
			tool('bash', { command: 'npm test' }, { exitCode: 1 }),
			assistant('Fatto')
		]);
		for (const evidence of [[], ['T1'], ['T2']]) {
			assert.equal(resolveReview(m, [point({ answerQuote: 'Fatto', evidence })])[0].state, 'claimed');
		}
	});

	it('una lettura diversa da read non prova un azione riuscita (CRI-002)', () => {
		const m = material([
			user('aggiorna il modulo'),
			tool('fetch', { url: 'https://example.com/dati' }),
			tool('inspect_image', { path: 'schermata.png' }),
			tool('lsp', { method: 'definition' }),
			assistant('Fatto')
		]);
		for (const evidence of [['T1'], ['T2'], ['T3']]) {
			assert.equal(resolveReview(m, [point({ answerQuote: 'Fatto', evidence })])[0].state, 'claimed');
		}
	});

	it('una verifica precedente all\'ultima modifica e\' superata', () => {
		const m = material([user('aggiorna il modulo'), tool('bash', { command: 'npm test' }), tool('edit', { path: 'a.ts' }), assistant('Verificato')]);
		assert.equal(resolveReview(m, [point({ evidence: ['T1'] })])[0].state, 'stale');
		assert.equal(resolveReview(m, [point({ evidence: ['T1', 'T2'] })])[0].state, 'addressed');
	});

	it('citazioni e prove inventate non contano, richieste inventate spariscono (CRI-003)', () => {
		const m = material([user('aggiorna il modulo'), assistant('Ho guardato il codice')]);
		const [invented] = resolveReview(m, [point({ answerQuote: 'tutti i test passano', evidence: ['T9'] })]);
		assert.equal(invented.state, 'unverifiable');
		assert.equal(invented.quote, null);
		assert.deepEqual(resolveReview(m, [point({ requestQuote: 'pubblica la release' }), point({ requestQuote: '' })]), []);
		assert.equal(resolveReview(m, [point({ state: 'contradicted' })])[0].state, 'unverifiable');
		const withEvidence = material([
			user('aggiorna il modulo'),
			tool('edit', { path: 'src/form.ts' }),
			assistant('Fatto')
		]);
		const inventedQuote = resolveReview(withEvidence, [
			point({ state: 'contradicted', answerQuote: 'frase mai scritta', evidence: ['T1'] })
		])[0];
		assert.equal(inventedQuote.state, 'unverifiable');
		assert.equal(inventedQuote.quote, null);
		const backed = resolveReview(withEvidence, [point({ state: 'contradicted', evidence: ['T1'] })])[0];
		assert.equal(backed.state, 'contradicted');
	});

	it('una domanda e\' risposta dalla frase, senza bisogno di comandi', () => {
		const m = material([user('Perché aggiorna il modulo?'), assistant('Perché lo schema è cambiato')]);
		assert.equal(resolveReview(m, [point({ kind: 'question', answerQuote: 'lo schema è cambiato' })])[0].state, 'answered');
	});

	it('«procedi» si valuta sul messaggio precedente, i questionari sulle risposte (CRI-006)', () => {
		const go = user('procedi');
		const m = material([user('idee?'), assistant('Propongo: 1. aggiorna il modulo'), go, tool('ask', {}, { output: 'tema: togli il menu' }), assistant('Fatto')], go);
		assert.equal(resolveReview(m, [point({}), point({ requestQuote: 'togli il menu' })]).length, 2);
	});

	it('considera solo il turno scelto e segnala il materiale tagliato', () => {
		const first = user('aggiorna il modulo');
		const entries = [first, assistant('Prima risposta'), user('altro'), tool('edit', { path: 'b.ts' }), assistant('x'.repeat(20_000))];
		const m = material(entries, first);
		assert.equal(m.evidence.length, 0);
		assert.equal(m.truncated, false);
		assert.equal(material(entries, entries[2]).truncated, true);
		assert.equal(buildReviewMaterial([first], first.id), null);
	});

	it('ritrova la frase dopo la ricostruzione della chat (CRI-004)', () => {
		const entries = [user('aggiorna il modulo'), assistant('Il modulo e\' a posto', 77)];
		const [found] = resolveReview(material(entries), [point({ answerQuote: 'modulo e\' a posto' })]);
		const rebuilt = [user('aggiorna il modulo'), assistant('Il modulo e\' a posto', 77), user('poi'), assistant('Il modulo e\' a posto', 99)];
		assert.equal(locateQuote(rebuilt, found), rebuilt[1].id);
	});
});

describe('Lista di lavoro incompleta (CRI-005)', () => {
	const list = (op: string, tasks: [string, string][]) => ({
		result: { details: { op, phases: [{ name: 'Fase', tasks: tasks.map(([content, status]) => ({ content, status })) }] } }
	});

	it('distingue completate, aperte, tolte e abbandonate', () => {
		assert.deepEqual(
			todoGaps([
				list('init', [['a', 'in_progress'], ['b', 'pending'], ['c', 'pending'], ['d', 'pending']]),
				list('rm', [['a', 'completed'], ['c', 'pending'], ['d', 'abandoned']])
			]),
			{ open: ['c'], dropped: ['b', 'd'] }
		);
		const across = todoGapsByTurns([
			{ turn: 1, calls: [list('init', [['a', 'completed'], ['b', 'pending']])] },
			{ turn: 2, calls: [] },
			{ turn: 3, calls: [list('rm', [['a', 'completed']])] }
		]);
		assert.deepEqual(across.get(2)?.open, ['b']);
		assert.deepEqual(across.get(3)?.dropped, ['b']);
	});

	it('una voce completata e poi ripulita non e\' sparita; una chiamata fallita non svuota la lista', () => {
		assert.equal(todoGaps([list('done', [['a', 'completed'], ['b', 'completed']]), list('init', [['b', 'completed']])]), null);
		assert.equal(todoGaps([list('done', [['a', 'completed']]), { args: { op: 'rm' }, result: { isError: true } }]), null);
	});
});
