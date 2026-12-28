// SD-031: quale versione e quali tavole sono in costruzione, e cosa resta pietra.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	boardStatus,
	buildsFor,
	measureState,
	nextStreams,
	progressOf,
	showsConstruction,
	showsStreams,
	stoneRegions,
	streamBoards,
	streamContent,
	type BuildSource,
	type StoneRegion
} from '../src/lib/design/construction.ts';
import type { PartialBoard } from '../src/lib/design/partialBoards.ts';
import type { Part } from '../src/lib/design/parts.ts';
import { frameSource, newDesign, putBoard } from '../src/lib/design/document.ts';

const rounds = [
	{ key: 'a:2', number: 2 },
	{ key: 'a:1', number: 1 }
];
const mark = (sessionId: string, turn: string, designId = 'd') => ({ designId, sessionId, turn });
const board = (patch: Partial<PartialBoard>): PartialBoard => ({ id: null, name: '', html: '', width: null, height: null, interactive: null, shared: null, complete: false, ...patch });
const build = (patch: Partial<BuildSource>): BuildSource => ({ sessionId: 'a', projectKey: 'p', machine: 'local', toolCallId: 't1', phase: 'writing', fileId: 'd', name: null, sharedCss: null, boards: [], ...patch });
const rect = { x: 0, y: 0, w: 10, h: 10 };
const rects = new Map(['a', 'b', 'c'].map((id) => [id, rect]));
const parts = (...done: boolean[]): Part[] => done.map((value, i) => ({ id: 'abc'[i]!, label: ['Testata', 'Elenco', 'Composer'][i]!, done: value }));
const frame = { id: 'n1', name: 'Chat', width: 900, height: 640, interactive: true, css: '.x{}' };

describe('versione in lavorazione', () => {
	it('un turno senza salvataggi e la versione dopo l ultima', () => {
		const progress = progressOf('d', [mark('a', 'a:3')], rounds, []);
		assert.deepEqual([progress.active, [...progress.keys], progress.number], [true, [], 3]);
		// Lo stesso prima ancora che il segno esista: arriva solo il testo.
		assert.equal(progressOf('d', [], rounds, [build({})]).number, 3);
	});

	it('il segno si abbina per turno; scomparso, niente e in lavorazione', () => {
		assert.deepEqual([...progressOf('d', [mark('a', 'a:2')], rounds, []).keys], ['a:2']);
		assert.equal(progressOf('d', [mark('a', 'a:2', 'altro')], rounds, []).active, false);
		assert.equal(progressOf('d', undefined, rounds, []).active, false);
	});

	it('due chat sullo stesso design: una ha salvato, l altra sta ancora scrivendo la prima tavola', () => {
		const progress = progressOf('d', [mark('a', 'a:2')], rounds, [build({ sessionId: 'b' })]);
		assert.deepEqual([[...progress.keys], progress.number], [['a:2'], 3]);
		const both = progressOf('d', [mark('a', 'a:2'), mark('b', 'a:1')], rounds, []);
		assert.deepEqual([...both.keys].sort(), ['a:1', 'a:2']);
	});

	it('una chiamata senza file ne nome vale solo per l unico design', () => {
		const target = { projectKey: 'p', machine: 'local', designId: 'd', only: true };
		const implicit = build({ fileId: null });
		assert.equal(buildsFor(target, [implicit]).length, 1);
		assert.equal(buildsFor({ ...target, only: false }, [implicit, build({ fileId: null, name: 'Nuovo' }), build({ fileId: 'x' })]).length, 0);
	});

	it('il design che sta nascendo vede la chiamata che lo crea, solo finche non e in archivio', () => {
		const target = { projectKey: 'p', machine: 'local', designId: 'idea-nuova', only: false };
		const creating = build({ fileId: null, name: 'Idea nuova!' });
		assert.equal(buildsFor({ ...target, draft: true }, [creating, build({ fileId: null, name: 'Altra' }), build({ fileId: null })]).length, 1);
		assert.equal(buildsFor({ ...target, draft: false }, [creating]).length, 0);
	});

	it('design omonimi di altri progetti o macchine non si vedono, le corsie dello stesso si', () => {
		const target = { projectKey: 'p', machine: 'local', designId: 'd', only: true };
		const lanes = [build({}), build({ sessionId: 'b' })];
		assert.deepEqual(buildsFor(target, [...lanes, build({ projectKey: 'q' }), build({ machine: 'pc' })]), lanes);
	});
});

describe('dove si vede la costruzione', () => {
	const base = { pinned: false, viewHash: 'h2', latestHash: 'h2', open: false, worked: false };
	it('mai su una versione vecchia', () => {
		assert.equal(showsConstruction({ ...base, viewHash: 'h1', worked: true }), false);
		assert.equal(showsConstruction({ ...base, pinned: true }), false);
	});
	it('con una tavola aperta solo sulla versione che si sta costruendo', () => {
		assert.equal(showsConstruction(base), true);
		assert.equal(showsConstruction({ ...base, open: true }), false);
		assert.equal(showsConstruction({ ...base, open: true, worked: true }), true);
	});
	it('lo stream del turno nuovo non copre la versione finita che si prova, ne una griglia che non segue', () => {
		// La tavola aperta della versione appena scavata: la pietra puo' finire, lo stream no.
		const state = { construction: true, open: true, held: true, worked: false };
		assert.equal(showsStreams(state), false);
		assert.equal(showsStreams({ ...state, open: false }), false);
		assert.equal(showsStreams({ ...state, open: false, held: false }), true);
		assert.equal(showsStreams({ ...state, worked: true }), true);
	});
});

describe('parti di pietra', () => {
	const pending = (regions: StoneRegion[]) => regions.filter((r) => !r.done).map((r) => r.id);

	it('riempite fuori ordine e a due per volta, non tornano mai pietra', () => {
		let regions = stoneRegions([], parts(false, false, false), rects, true);
		assert.deepEqual(pending(regions), ['a', 'b', 'c']);
		regions = stoneRegions(regions, parts(false, true, false), rects, true);
		assert.deepEqual(pending(regions), ['a', 'c']);
		regions = stoneRegions(regions, parts(true, true, true), rects, true);
		assert.deepEqual(pending(regions), []);
		assert.deepEqual(pending(stoneRegions(regions, parts(false, false, false), rects, true)), []);
	});

	it('una parte gia pronta o non ancora misurata non diventa pietra', () => {
		assert.deepEqual(stoneRegions([], parts(true, false), new Map(), true), []);
		assert.deepEqual(stoneRegions([], parts(true, false), rects, true).map((r) => r.id), ['b']);
	});

	it('a turno finito con parti vuote si scava tutto, e dopo non nasce pietra', () => {
		const regions = stoneRegions([], parts(true, false, false), rects, true);
		assert.deepEqual(pending(stoneRegions(regions, parts(true, false, false), rects, false)), []);
		assert.deepEqual(stoneRegions([], parts(false), rects, false), []);
		assert.deepEqual(boardStatus({ parts: parts(true, false, false), working: false, stream: null }), { kind: 'incomplete', missing: ['Elenco', 'Composer'] });
	});

	it('l etichetta conta solo le parti pronte e i byte arrivati', () => {
		assert.deepEqual(boardStatus({ parts: parts(false, true, false), working: true, stream: null }), { kind: 'working', part: { label: 'Testata', n: 2, total: 3 } });
		assert.deepEqual(boardStatus({ parts: [], working: false, stream: { visible: false, bytes: 2048 } }), { kind: 'writing', bytes: 2048 });
		assert.deepEqual(boardStatus({ parts: [], working: false, stream: { visible: true, bytes: 2048 } }), { kind: 'working', part: null });
		assert.equal(boardStatus({ parts: parts(true), working: false, stream: null }), null);
	});
});

describe('tavole in streaming', () => {
	it('una tavola nuova ha un posto solo con le misure, quella esistente al suo', () => {
		assert.deepEqual(streamBoards([build({ boards: [board({ name: 'Dettaglio', html: '<p>' })] })], [frame]), []);
		const [fresh] = streamBoards([build({ boards: [board({ name: 'Dettaglio', width: 400, height: 300 })] })], [frame]);
		assert.deepEqual([fresh!.frameId, fresh!.width, fresh!.css], [null, 400, '.x{}']);
		const [known] = streamBoards([build({ boards: [board({ name: 'Chat', html: '<p>' })] })], [frame]);
		assert.deepEqual([known!.frameId, known!.height], ['n1', 640]);
	});

	it('un nome ancora a meta non sceglie una tavola', () => {
		assert.deepEqual(streamBoards([build({ boards: [board({ name: 'Chat' })] })], [frame]), []);
	});

	it('il css comune della chiamata vale piu di quello di prima, e shared false lo toglie', () => {
		const css = (b: Partial<PartialBoard>, sharedCss: string | null) => streamBoards([build({ sharedCss, boards: [board({ name: 'Chat', html: '<p>', ...b })] })], [frame])[0]!.css;
		assert.equal(css({}, '.nuovo{}'), '.nuovo{}');
		assert.equal(css({ shared: false }, '.nuovo{}'), null);
		assert.equal(css({ interactive: false }, null), null);
	});

	it('interrotta va via subito, in salvataggio resta finche si rilegge', () => {
		const writing = streamBoards([build({ boards: [board({ name: 'Chat', html: '<p>' })] })], [frame]);
		assert.deepEqual(nextStreams(writing, [], true), { list: [], settling: [] });
		const saving = writing.map((s) => ({ ...s, phase: 'saving' as const }));
		assert.deepEqual(nextStreams(saving, [], true), { list: saving, settling: [saving[0]!.key] });
	});

	it('a scheda nascosta le chiamate sparite si tolgono e non se ne aggiungono', () => {
		const one = streamBoards([build({ boards: [board({ name: 'Chat', html: '<p>' })] })], [frame]);
		assert.deepEqual(nextStreams(one, [], false), { list: [], settling: [] });
		assert.deepEqual(nextStreams([], one, false).list, []);
	});

	it('il css comune arrivato dopo cambia cio che si manda, a testo invariato', () => {
		const html = '<html><head></head><body><p>a</p>';
		assert.notEqual(streamContent({ html, css: null }), streamContent({ html, css: 'p{color:red}' }));
		assert.equal(streamContent({ html: '', css: 'p{}' }), '');
	});

	it('senza misure nel tempo di ripiego la pietra se ne va', () => {
		assert.equal(measureState(parts(false), false, false), 'wait');
		assert.equal(measureState(parts(false), false, true), 'drop');
		assert.equal(measureState(parts(false), true, true), 'ready');
		assert.equal(measureState(parts(true), false, false), 'ready');
	});

	it('una parte scritta con lo spazio prima di part si misura lo stesso', () => {
		const made = putBoard(newDesign('d'), { name: 'Chat', html: '<div><!-- part:testata --><!-- /part:testata --></div>', width: 100, height: 100, interactive: true });
		assert.match(frameSource(made.doc, made.id), /studio-design-parts/);
	});
});
