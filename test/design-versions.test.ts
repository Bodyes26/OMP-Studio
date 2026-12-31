// Studio Design: una versione per richiesta, tavole stabili, scritture di piu'
// chat, guida e specifica (SD-009…SD-011, SD-017…SD-022).
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import studioDesign from '../extensions/studio-design.ts';
import { buildGuide, documentAdvice, editRules } from '../extensions/design/guide.ts';
import { openStore, studioProjectDir } from '../extensions/design/store.ts';
import { acceptedValues, boardKey, BOARDS_FILE, cleanOptions, KEY_MESSAGE, KEY_OWNERS, optionsScript, parseBoards } from '../src/lib/design/boards.ts';
import { frameSource, newDesign, pageFrames, putBoard } from '../src/lib/design/document.ts';
import { latestRound, promptLine, roundsOf, type DesignSave } from '../src/lib/design/rounds.ts';

type Part = { type: string; text?: string };
type Result = { content: Part[]; isError?: boolean };
type Tool = { execute: (id: string, params: unknown, signal: undefined, update: undefined, ctx: unknown) => Promise<Result> };
const schema = (): Record<string, unknown> => ({ optional: schema, describe: schema });
const zod = { object: schema, string: schema, number: schema, boolean: schema, array: schema, enum: schema, record: schema, unknown: schema };
const tools = new Map<string, Tool>();
studioDesign({ zod, registerTool: (def: { name: string }) => tools.set(def.name, def as unknown as Tool) } as never);

const DESIGN = 'chat';
const saved = new Map<string, string | undefined>();
let home: string;
let project: string;

before(() => {
	home = mkdtempSync(join(tmpdir(), 'studio-design-v-home-'));
	for (const key of ['HOME', 'LOCALAPPDATA', 'OMP_DESIGN_CLAIM']) saved.set(key, process.env[key]);
	process.env.HOME = home;
	process.env.LOCALAPPDATA = home;
	delete process.env.OMP_DESIGN_CLAIM;
});
after(() => {
	for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	rmSync(home, { recursive: true, force: true });
	rmSync(project, { recursive: true, force: true });
});
beforeEach(() => {
	if (project) rmSync(project, { recursive: true, force: true });
	project = mkdtempSync(join(tmpdir(), 'studio-design-v-'));
	execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
});

/** Una chat: `ask` e' il messaggio dell'utente a cui rispondono le chiamate dopo. */
function chat(sessionId: string) {
	const branch: unknown[] = [];
	const ctx = { sessionManager: { getCwd: () => project, getSessionId: () => sessionId, getBranch: () => branch } };
	return {
		ask: (text: string) => void branch.push({ type: 'message', id: `m${branch.length}`, message: { role: 'user', attribution: 'user', content: text } }),
		wake: () => void branch.push({ type: 'message', id: `m${branch.length}`, message: { role: 'user', attribution: 'agent', content: 'job finito' } }),
		result: (fields: Record<string, unknown>) => void branch.push({ type: 'message', id: `m${branch.length}`, message: { role: 'toolResult', toolName: 'ask', ...fields } }),
		resume: () => void branch.push({ type: 'custom_message', id: `m${branch.length}`, customType: 'studio-ask-answer' }),
		call: (name: string, params: Record<string, unknown>) => tools.get(name)!.execute('call', params, undefined, undefined, ctx)
	};
}
const text = (r: Result) => r.content.map((part) => part.text ?? '').join('\n');
const board = (name: string, label: string, more: Record<string, unknown> = {}) => ({ name, width: 400, height: 200, html: `<p style="color:#111">${label}</p>`, ...more });
const publish = (c: ReturnType<typeof chat>, params: Record<string, unknown>) => c.call('publish_boards', { check: false, ...params });
const versions = () => roundsOf(openStore(project).history(DESIGN, 1000));
const frames = () => pageFrames(openStore(project).read(DESIGN));

describe('una versione per richiesta', () => {
	it('congela insieme componenti e HTML, senza riscrivere il progetto o ricalcolare una versione ripristinata', async () => {
		const c = chat('componenti');
		c.ask('Confronta le varianti');
		const child = join(project, 'Child.svelte');
		const original = '<button>Prima</button>';
		writeFileSync(child, original);
		writeFileSync(join(project, 'Card.svelte'), `<script>import Child from './Child.svelte'</script><Child/>`);
		const component = { path: 'Card.svelte', edits: [{ path: 'Child.svelte', find: 'Prima', replace: 'Alternativa' }] };
		const card = { name: 'Svelte', width: 200, height: 100, component };
		const result = await publish(c, { name: 'Chat', title: 'Prove', boards: [
			card, board('HTML', 'Statica'),
			{ name: 'React', width: 200, height: 100, component: { code: 'export default ({x}:{x:string}) => <button>{x}</button>', props: { x: '</script><img src=x>' } } }
		] });
		assert.ok(!result.isError, text(result));
		const store = openStore(project);
		const doc = store.read(DESIGN);
		const [svelte, html, react] = pageFrames(doc);
		assert.equal(doc.nodes[svelte!.id]!.component, 'Embed');
		assert.notEqual(doc.nodes[html!.id]!.component, 'Embed');
		assert.doesNotMatch(frameSource(doc, react!.id), /<img src=x>/);
		const frozen = frameSource(doc, svelte!.id);
		assert.equal(readFileSync(child, 'utf8'), original);
		const info = await c.call('get_tree_summary', { nodeId: svelte!.id });
		assert.deepEqual(JSON.parse(info.content[1]!.text!).component, component);
		c.ask('Aggiorna');
		writeFileSync(child, '<button>Dopo</button>');
		assert.ok(!(await publish(c, { title: 'Aggiornata', boards: [{ ...card, component: { path: 'Card.svelte' } }] })).isError);
		assert.notEqual(frameSource(store.read(DESIGN), svelte!.id), frozen);
		rmSync(child);
		c.ask('Ripristina');
		const restored = await publish(c, { title: 'Originale', restore: [{ version: 'V1', board: 'Svelte' }] });
		assert.ok(!restored.isError, text(restored));
		assert.equal(frameSource(store.read(DESIGN), svelte!.id), frozen);
		const failure = await publish(c, { title: 'Errore', boards: [board('Altra', 'Non salvare'), { ...card, component: { path: 'Card.svelte' } }] });
		assert.ok(failure.isError);
		assert.match(text(failure), /Child\.svelte/);
		assert.equal(frames().length, 3);
	});
	it('piu\' salvataggi della stessa richiesta sono una versione; un risveglio automatico non ne apre un\'altra', async () => {
		const c = chat('s1');
		c.ask('Fammi la chat');
		assert.ok(!(await publish(c, { name: 'Chat', title: 'Prima proposta', boards: [board('A', 'uno')] })).isError);
		c.wake();
		await publish(c, { title: 'Prima proposta', boards: [board('B', 'due')] });
		c.ask('[Modalità Discussione: x] Aggiungi le opzioni di Tern\n[Git Context]\nM file');
		await c.call('write_html', { targetNodeId: frames()[0]!.id, mode: 'insert-children', html: '<p style="color:#222">tre</p>' });
		const list = versions();
		assert.deepEqual(list.map((r) => [r.number, r.title, r.titled]), [[2, 'Aggiungi le opzioni di Tern', false], [1, 'Prima proposta', true]]);
		assert.equal(list[1]!.saves.length, 2);
		assert.equal(list[0]!.base, list[1]!.hash);
	});

	it('la risposta apre una versione solo al primo aggiornamento, anche alla ripresa', async () => {
		const c = chat('s1');
		c.ask('Fammi la chat');
		await publish(c, { name: 'Chat', title: 'Bozza', boards: [board('A', 'uno')] });
		c.result({ details: { answers: [{ name: 'stile', value: 'compatto' }] }, content: 'User answers: compatto' });
		assert.deepEqual(versions().map(r => r.title), ['Bozza']);
		await publish(c, { title: 'Compatta', boards: [board('A', 'due')] });
		c.wake();
		c.result({ toolName: 'read' });
		c.result({ isError: true });
		c.result({ details: { answers: [] } });
		c.result({ details: { timedOut: true } });
		await publish(c, { title: 'Compatta', boards: [board('A', 'tre')] });
		c.resume();
		await publish(c, { title: 'Con foto', boards: [board('A', 'quattro')] });
		const list = versions();
		assert.deepEqual(list.map(r => [r.number, r.title, r.saves.length]), [
			[3, 'Con foto', 1], [2, 'Compatta', 2], [1, 'Bozza', 1]
		]);
		assert.equal(list[0]!.base, list[1]!.hash);
		assert.equal(list[1]!.base, list[2]!.hash);
	});

	it('titolo, approvazione e scelte valgono per la versione del salvataggio; un evento non e\' una versione', () => {
		const save = (hash: string, turn: string, event: DesignSave['event'] = null): DesignSave => ({ hash, short: hash, subject: '', date: '2026-01-01', sessionId: 's', toolCallId: null, turn, prompt: turn, title: null, dropped: null, event });
		const history = [
			save('e3', 'x', { kind: 'choices', rev: 'a1', board: 'F', values: { T1: true } }),
			save('e2', 'x', { kind: 'approve', rev: 'a1' }),
			save('a2', 'uno'),
			save('b1', 'due'),
			save('a1', 'uno')
		];
		const rounds = roundsOf(history);
		assert.deepEqual(rounds.map((r) => [r.number, r.hash, r.approved]), [[2, 'b1', false], [1, 'a2', true]]);
		assert.deepEqual(rounds[1]!.choices, { F: { T1: true } });
		// Due agenti insieme: l'ultima scrittura puo' appartenere alla versione col numero piu' basso.
		assert.equal(latestRound(rounds, history)!.number, 1);
	});

	it('la richiesta in una riga perde il contesto aggiunto da Studio', () => {
		assert.equal(promptLine('<system-reminder>x</system-reminder>[Modalita Discussione: NON modificare] Ciao\n\n[Source Hints]\nabc'), 'Ciao');
	});
});

describe('tavole', () => {
	it('stesso nome = stessa tavola, anche da ferma a interattiva; una variante torna da una versione vecchia', async () => {
		const c = chat('s2');
		c.ask('uno');
		await publish(c, { name: 'Chat', title: 'V1', boards: [board('A', 'uno', { note: 'Compatta', group: 'x' }), board('B', 'due')] });
		const [a, b] = frames();
		c.ask('due');
		const options = [{ id: 'T1', label: 'Titolo', type: 'toggle', value: 'true' }];
		const r = await publish(c, { title: 'V2', boards: [board('A', '<input type="checkbox" data-option="T1">', { interactive: true, options })], remove: ['B'] });
		assert.ok(!r.isError, text(r));
		const now = frames();
		assert.deepEqual(now.map((f) => [f.id, f.component, f.x, f.y]), [[a!.id, 'Embed', a!.x, a!.y]]);
		const state = openStore(project).state(DESIGN);
		assert.deepEqual(parseBoards(state.studio.get(BOARDS_FILE)), { [a!.id]: { options: [{ id: 'T1', label: 'Titolo', type: 'toggle', value: true }] } });
		c.ask('tre');
		const restored = await publish(c, { title: 'V3', restore: [{ version: 'V1', board: 'B' }] });
		assert.ok(!restored.isError, text(restored));
		const store = openStore(project);
		const back = pageFrames(store.read(DESIGN)).find((f) => f.name === 'B')!;
		assert.ok(frameSource(store.read(DESIGN), back.id).includes('due'));
		const v1 = versions().at(-1)!;
		assert.deepEqual(pageFrames(store.read(DESIGN, v1.hash)).map((f) => f.id), [a!.id, b!.id]);
	});

	it('opzioni incoerenti si rifiutano; una scelta salvata che non esiste piu\' torna al valore consigliato', () => {
		assert.throws(() => cleanOptions([{ id: 'T1', label: 'a' }, { id: 'T1', label: 'b' }]), /used twice/);
		assert.throws(() => cleanOptions([{ id: 'c', label: 'c', type: 'choice', choices: ['a', 'b'], value: 'z' }]), /isn't one of/);
		const options = cleanOptions([{ id: 'T1', label: 'a', value: true }, { id: 'c', label: 'c', type: 'choice', choices: ['a', 'b'] }]);
		assert.deepEqual(acceptedValues(options, { T1: false, c: 'sparita', vecchia: true }), { T1: false, c: 'a' });
		const script = optionsScript([{ id: 'x', label: '</script><b>', type: 'toggle', value: true }]);
		assert.equal(script.split('</script>').length, 2, 'un\'etichetta non chiude lo script');
		assert.ok(!script.includes('\n'));
	});
});

describe('tasti fra tavole dentro il prototipo', () => {
	/** Un tasto premuto su un elemento di quel tipo (un selettore di KEY_OWNERS). */
	const press = (key: string, more: Partial<Parameters<typeof boardKey>[0]> = {}, on = 'body') =>
		boardKey(
			{ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, target: { closest: (owners: string) => (owners.split(', ').includes(on) ? {} : null) }, ...more },
			KEY_OWNERS
		);

	it('frecce ed Esc passano solo se nessuno li usa', () => {
		assert.deepEqual(['ArrowLeft', 'ArrowRight', 'Escape', 'ArrowDown', 'a'].map((key) => press(key)), ['previous', 'next', 'grid', null, null]);
		for (const on of ['input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])', '[role="slider"]', '[role="tab"]', '[role="radio"]', '[role="menu"]', '[role="listbox"]', '[role="grid"]'])
			assert.equal(press('ArrowLeft', {}, on), null, on);
		assert.equal(press('Escape', { defaultPrevented: true }), null);
		for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) assert.equal(press('ArrowRight', { [modifier]: true }), null, modifier);
	});

	it('Ctrl+PagSu e PagGiu\' passano anche mentre si scrive, PagSu da solo no', () => {
		assert.equal(press('PageUp', { ctrlKey: true }, 'textarea'), 'previous');
		assert.equal(press('PageDown', { ctrlKey: true, defaultPrevented: true }, 'input'), 'next');
		assert.equal(press('PageDown'), null);
		assert.equal(press('PageDown', { ctrlKey: true, shiftKey: true }), null);
	});

	it('lo script sta nella tavola mostrata, non nell\'HTML salvato ne\' nelle tavole ferme', () => {
		const html = '<!doctype html><html><head></head><body><input></body></html>';
		const live = putBoard(newDesign('x'), { name: 'Viva', html, width: 100, height: 100, interactive: true });
		const both = putBoard(live.doc, { name: 'Ferma', html: '<p>.</p>', width: 100, height: 100 });
		assert.ok(frameSource(both.doc, live.id).includes(KEY_MESSAGE));
		assert.ok(!frameSource(both.doc, both.id).includes(KEY_MESSAGE));
		assert.equal(both.doc.nodes[live.id]!.html, html);
	});
});

describe('piu\' agenti sullo stesso design', () => {
	it('tavole diverse si sommano; chi non ha visto l\'ultima modifica della stessa tavola viene fermato', async () => {
		const one = chat('uno');
		const two = chat('due');
		one.ask('a');
		await publish(one, { name: 'Chat', title: 'V1', boards: [board('A', 'uno'), board('B', 'due')] });
		const [a, b] = frames();
		two.ask('b');
		await publish(two, { title: 'V2', boards: [board('B', 'di due')] });
		await publish(one, { title: 'V1', boards: [board('A', 'di uno')] });
		const doc = openStore(project).read(DESIGN);
		assert.ok(frameSource(doc, a!.id).includes('di uno') && frameSource(doc, b!.id).includes('di due'));
		const stale = await publish(one, { title: 'V1', boards: [board('B', 'vecchio')] });
		assert.equal(stale.isError, true);
		assert.match(text(stale), /changed the board "B"/);
		await one.call('get_tree_summary', { nodeId: b!.id });
		assert.ok(!(await publish(one, { title: 'V1', boards: [board('B', 'dopo aver guardato')] })).isError);
	});

	it('una tavola affidata a un agente a parte la scrive solo lui, finche\' il lavoro non scade', async () => {
		const c = chat('main');
		c.ask('a');
		await publish(c, { name: 'Chat', title: 'V1', boards: [board('A', 'uno'), board('B', 'due')] });
		const claims = join(studioProjectDir(project), 'claims.json');
		const claim = { designId: DESIGN, boardId: frames()[0]!.id, token: 'pass', expires: Date.now() + 60_000 };
		writeFileSync(claims, JSON.stringify([claim]));
		assert.match(text(await publish(c, { title: 'x', boards: [board('A', 'no')] })), /Another agent is working/);
		assert.ok(!(await publish(c, { title: 'x', boards: [board('B', 'si')] })).isError);
		process.env.OMP_DESIGN_CLAIM = 'pass';
		assert.ok(!(await publish(chat('side'), { title: 'x', boards: [board('A', 'si')] })).isError);
		delete process.env.OMP_DESIGN_CLAIM;
		writeFileSync(claims, JSON.stringify([{ ...claim, expires: Date.now() - 1 }]));
		await c.call('get_tree_summary', { nodeId: claim.boardId });
		assert.ok(!(await publish(c, { title: 'x', boards: [board('A', 'di nuovo')] })).isError);
	});
});

describe('guida di design', () => {
	it('usa i documenti correnti, mai la vecchia copia; senza stile parte dalla base di Studio', () => {
		assert.match(buildGuide(project, project), /No style found/);
		writeFileSync(join(project, 'app.css'), ':root { --ink: #111 }');
		const real = buildGuide(project, project);
		assert.match(real, /match the existing interface exactly/);
		assert.ok(real.includes('- app.css') && !real.includes('No style found'));
		mkdirSync(join(project, 'docs'));
		mkdirSync(join(project, '.omp'));
		writeFileSync(join(project, '.omp', 'preview.md'), 'REGOLA VECCHIA');
		writeFileSync(join(project, 'docs', 'DESIGN.md'), '# Design\nRaggio 6 px');
		const guide = buildGuide(project, project);
		assert.ok(guide.includes('Raggio 6 px') && !guide.includes('REGOLA VECCHIA'));
		assert.match(documentAdvice(project, project), /update docs\/DESIGN\.md[\s\S]*create PRODUCT\.md[\s\S]*remove .*preview\.md/);
	});

	it('le regole tengono gli id e le sezioni', () => {
		const path = join(project, '.omp', 'design-rules.md');
		editRules(path, [{ section: 'preference', text: 'Targhette piene' }, { section: 'translation', text: 'Bottone = .ui-button' }, { section: 'preference', text: 'Niente ombre' }], []);
		const next = editRules(path, [{ section: 'preference', text: 'Testo sobrio' }], ['P-01']);
		assert.match(next, /## Preferences\n- \*\*P-02\*\* Niente ombre\n- \*\*P-03\*\* Testo sobrio\n\n## Translation to the app\n- \*\*T-01\*\* Bottone/);
	});
});

describe('specifica', () => {
	it('il via libera in chat conferma solo la versione scelta e la relativa specifica', async () => {
		const c = chat('approvazione');
		c.ask('Fammi la chat');
		await publish(c, { name: 'Chat', title: 'Prima', boards: [board('A', 'uno')] });
		c.ask('Prova il secondo layout');
		await publish(c, { title: 'Seconda', boards: [board('A', 'due')] });
		const rows = [{ kind: 'size', text: 'Azioni da 26 px' }];
		const chatApproval = 'ok perfetto implementa';
		const params = { rows, version: 'V1', chatApproval };
		assert.ok((await c.call('write_spec', params)).isError);
		c.ask(`Preferisco la prima, ${chatApproval}`);
		assert.ok((await c.call('write_spec', { rows, chatApproval })).isError);
		assert.ok((await c.call('write_spec', { ...params, version: 'hash-estraneo' })).isError);
		assert.ok(!(await c.call('write_spec', params)).isError);
		assert.deepEqual(versions().map(v => [v.number, v.approved]), [[2, false], [1, true]]);
		const spec = text(await c.call('get_spec', {}));
		assert.match(spec, /"confirmedByUser": true/);
		assert.ok(spec.includes(versions()[1]!.hash));
		c.ask('Mi piace anche la seconda');
		assert.ok((await c.call('write_spec', { ...params, version: 'V2' })).isError);
		assert.equal(versions()[0]!.approved, false);
	});

	it('resta aperta finche\' ogni riga non ha una prova o non la esclude l\'utente; sopravvive alle scritture dopo', async () => {
		const c = chat('spec');
		c.ask('a');
		await publish(c, { name: 'Chat', title: 'V1', boards: [board('A', 'uno')] });
		const rows = [{ kind: 'size', text: 'Opzioni da 44 px' }, { kind: 'shortcut', text: 'Tasti 1-9 visibili' }];
		assert.ok(!(await c.call('write_spec', { version: 'V1', rows })).isError);
		assert.match(text(await c.call('get_spec', {})), /"confirmedByUser": false/);
		assert.match(text(await c.call('check_spec', { rows: [{ id: 'S-01', status: 'met' }] })), /without evidence/);
		assert.match(text(await c.call('check_spec', { rows: [{ id: 'S-01', status: 'met', evidence: 'Ask.svelte:10' }] })), /1 rows are still open \(S-02\)/);
		await publish(c, { title: 'V1', boards: [board('A', 'ritocco')] });
		await c.call('write_spec', { version: 'V1', rows: [rows[1]!, rows[0]!, { kind: 'text', text: 'Riepilogo' }] });
		const spec = JSON.parse(openStore(project).state(DESIGN).studio.get('studio/spec.json')!);
		assert.deepEqual(spec.rows.map((r: { id: string; status: string }) => [r.id, r.status]), [['S-02', 'open'], ['S-01', 'met'], ['S-03', 'open']]);
		assert.equal(versions().length, 1, 'la specifica non crea versioni');
		assert.ok(!existsSync(join(project, '.omp')));
	});
});
