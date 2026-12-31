// Studio Design con piu' agenti insieme (SD-035, SD-036): tavole e parti
// scritte in parallelo senza perdite, titoli, stessi nomi, file e stili comuni.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import studioDesign from '../extensions/studio-design.ts';
import { snapshotFrame } from '../extensions/design/snapshot.ts';
import { openStore, writeStorageConfig } from '../extensions/design/store.ts';
import { rememberMainSession } from '../extensions/design/turn.ts';
import { frameSource, newDesign, pageFrames, putBoard } from '../src/lib/design/document.ts';
import { headStart, listParts, partContents, replacePart } from '../src/lib/design/parts.ts';
import { docWithShared, parseShared, SHARED_FILE, withShared } from '../src/lib/design/shared.ts';
import { roundsOf } from '../src/lib/design/rounds.ts';

type Result = { content: Array<{ type: string; text?: string }>; isError?: boolean };
type Tool = { execute: (id: string, params: unknown, signal: undefined, update: undefined, ctx: unknown) => Promise<Result> };
const schema = (): Record<string, unknown> => ({ optional: schema, describe: schema });
const zod = { object: schema, string: schema, number: schema, boolean: schema, array: schema, enum: schema, record: schema, unknown: schema };
const tools = new Map<string, Tool>();
studioDesign({ zod, registerTool: (def: { name: string }) => tools.set(def.name, def as unknown as Tool) } as never);

const saved = new Map<string, string | undefined>();
let home: string;
let project: string;

before(() => {
	home = mkdtempSync(join(tmpdir(), 'studio-design-p-home-'));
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
	project = mkdtempSync(join(tmpdir(), 'studio-design-p-'));
	execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
	request = 0;
	branch.length = 0;
});

// La richiesta dell'utente e' quella della chat principale: la leggono tutte le
// sessioni del processo, come i subagenti veri.
let request = 0;
const branch: unknown[] = [];
const ask = () => {
	rememberMainSession({ getSessionId: () => 'principale', getBranch: () => branch });
	branch.push({ type: 'message', id: `r${request++}`, message: { role: 'user', attribution: 'user', content: 'fallo' } });
};

function agent(sessionId: string, kind?: 'sub') {
	const ctx = { agent: kind ? { kind } : undefined, sessionManager: { getCwd: () => project, getSessionId: () => sessionId, getBranch: () => branch } };
	const call = (name: string, params: Record<string, unknown>) => tools.get(name)!.execute('call', params, undefined, undefined, ctx);
	return {
		call,
		publish: (params: Record<string, unknown>) => call('publish_boards', { check: false, ...params }),
		part: (part: string, html: string, more: Record<string, unknown> = {}) => call('write_part', { board: 'Grande', part, html, ...more })
	};
}
const text = (r: Result) => r.content.map((part) => part.text ?? '').join('\n');
const ok = (r: Result) => assert.ok(!r.isError, text(r));
const refused = (r: Result, pattern: RegExp) => {
	assert.equal(r.isError, true, text(r));
	assert.match(text(r), pattern);
};
const still = (name: string, label: string) => ({ name, width: 400, height: 200, html: `<p>${label}</p>` });
const live = (name: string, html: string, more: Record<string, unknown> = {}) => ({ name, width: 400, height: 200, interactive: true, html, ...more });
const skeleton = (ids: string[]) => `<!doctype html><html><head></head><body>${ids.map((id) => `<section><!--part:${id}--><!--/part:${id}--></section>`).join('')}</body></html>`;
const rounds = (id = 'chat') => roundsOf(openStore(project).history(id, 1000));
const nodeHtml = (name: string, id = 'chat') => {
	const doc = openStore(project).read(id);
	return doc.nodes[pageFrames(doc).find((f) => f.name === name)!.id]!.html!;
};
const contents = () => Object.fromEntries(partContents(nodeHtml('Grande')));

/** write_part da un processo a parte: una sessione senza rami, quindi senza turno. */
function inProcess(part: string, html: string, session = `proc-${part}`) {
	const script = `
		const { default: ext } = await import(${JSON.stringify(pathToFileURL(join(process.cwd(), 'extensions/studio-design.ts')).href)});
		const schema = () => ({ optional: schema, describe: schema });
		const tools = new Map();
		ext({ zod: { object: schema, string: schema, number: schema, boolean: schema, array: schema, enum: schema, record: schema, unknown: schema }, registerTool: (d) => tools.set(d.name, d) });
		const [part, html, session, cwd] = process.argv.slice(-4);
		const ctx = { sessionManager: { getCwd: () => cwd, getSessionId: () => session } };
		const r = await tools.get('write_part').execute('call', { board: 'Grande', part, html }, undefined, undefined, ctx);
		if (r.isError) { console.error(r.content.map((c) => c.text).join(' ')); process.exit(1); }
	`;
	const flags = process.execArgv.filter((arg) => !arg.startsWith('--test'));
	return promisify(execFile)(process.execPath, [...flags, '--input-type=module', '-e', script, part, html, session, project], { env: process.env });
}

describe('tavole e parti in parallelo', () => {
	it('8 sessioni su tavole diverse: ci sono tutte, in una versione', async () => {
		ask();
		const main = agent('main');
		ok(await main.publish({ name: 'Chat', title: 'Otto tavole', boards: [still('Prima', 'p')] }));
		const results = await Promise.all(Array.from({ length: 8 }, (_, i) => agent(`sub${i}`, 'sub').publish({ boards: [still(`T${i}`, `t${i}`)] })));
		results.forEach(ok);
		assert.equal(pageFrames(openStore(project).read('chat')).length, 9);
		assert.deepEqual(rounds().map((r) => r.title), ['Otto tavole']);
	});

	it('4 sessioni e 3 processi sulle parti di una tavola: ci sono tutte', async () => {
		ask();
		const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
		ok(await agent('main').publish({ name: 'Chat', title: 'Scheletro', boards: [live('Grande', skeleton(ids))] }));
		const processes = ids.slice(4).map((part) => inProcess(part, `<p>${part}</p>`));
		const sessions = ids.slice(0, 4).map(async (part) => ok(await agent(`sub-${part}`, 'sub').part(part, `<p>${part}</p>`)));
		await Promise.all([...processes, ...sessions]);
		assert.deepEqual(contents(), Object.fromEntries(ids.map((id) => [id, `<p>${id}</p>`])));
	});

	it('la stessa parte due volte nella richiesta si ferma; dopo aver guardato, o nella richiesta dopo, passa', async () => {
		ask();
		const main = agent('main');
		ok(await main.publish({ name: 'Chat', title: 'S', boards: [live('Grande', skeleton(['a', 'b']))] }));
		ok(await agent('uno', 'sub').part('a', '<p>uno</p>'));
		const two = agent('due', 'sub');
		refused(await two.part('a', '<p>due</p>'), /already written during this request by a subagent/);
		ok(await two.part('b', '<p>due</p>'));
		// Il principale aveva visto lo scheletro: la parte e' cambiata dopo.
		refused(await main.part('a', '<p>main</p>'), /changed after you last looked/);
		await main.call('get_tree_summary', { nodeId: pageFrames(openStore(project).read('chat'))[0]!.id });
		ok(await main.part('a', '<p>main</p>'));
		ask();
		ok(await agent('tre').part('b', '<p>tre</p>'));
		refused(await agent('tre').part('zz', '<p>x</p>'), /no part "zz"\. Parts: a \(done\), b \(done\)/);
	});

	it('publish_boards non cancella cio\' che altri hanno scritto nella richiesta', async () => {
		ask();
		ok(await agent('main').publish({ name: 'Chat', title: 'S', boards: [live('Grande', skeleton(['a'])), still('Ferma', 'uno')] }));
		refused(await agent('altra').publish({ title: 'x', boards: [still('Ferma', 'due')] }), /have not looked at it/);
		refused(await agent('altra').publish({ title: 'x', remove: ['Ferma'] }), /have not looked at it/);
		ok(await agent('uno', 'sub').part('a', '<p>fatto</p>'));
		const main = agent('main');
		await main.call('get_tree_summary', { nodeId: pageFrames(openStore(project).read('chat'))[0]!.id });
		refused(await main.publish({ title: 'S', boards: [live('Grande', skeleton(['a']))] }), /would wipe the parts a/);
		refused(await main.publish({ title: 'S', boards: [still('Grande', 'ferma')] }), /would wipe the parts a/);
		assert.equal(contents().a, '<p>fatto</p>');
		// Nella richiesta dopo si riscrive liberamente, anche senza guardare.
		ask();
		ok(await agent('nuova').publish({ title: 'N', boards: [still('Ferma', 'tre'), live('Grande', skeleton(['a']))] }));
	});

	it('lo stesso nome nella richiesta e\' un design solo, anche in parallelo; in quella dopo sono due', async () => {
		ask();
		const [a, b] = await Promise.all([agent('uno', 'sub'), agent('due', 'sub')].map((s, i) => s.publish({ name: 'Nuovo', boards: [still(`T${i}`, 'x')] })));
		ok(a!);
		ok(b!);
		assert.deepEqual(openStore(project).list(), ['nuovo']);
		assert.equal(pageFrames(openStore(project).read('nuovo')).length, 2);
		ask();
		ok(await agent('uno').publish({ name: 'Nuovo', title: 'Altro', boards: [still('T0', 'y')] }));
		assert.deepEqual(openStore(project).list(), ['nuovo', 'nuovo-2']);
	});

	it('il titolo del principale resta; l\'ultimo vince, anche senza altro da salvare', async () => {
		ask();
		const main = agent('main');
		const sub = agent('figlio', 'sub');
		ok(await sub.publish({ name: 'Chat', title: 'Del figlio', boards: [live('Grande', skeleton(['a']))] }));
		assert.equal(rounds()[0]!.title, 'Del figlio');
		ok(await main.publish({ fileId: 'chat', title: 'Del principale' }));
		ok(await sub.part('a', '<p>x</p>', { title: 'No' }));
		assert.equal(rounds()[0]!.title, 'Del principale');
		const titled = await main.publish({ fileId: 'chat', title: 'Ultimo' });
		ok(titled);
		assert.match(text(titled), /Saved the title “Ultimo”/);
		assert.equal(rounds()[0]!.title, 'Ultimo');
		assert.equal(rounds().length, 1);
		refused(await main.publish({ fileId: 'chat', title: 'Ultimo' }), /Nothing to publish/);
		refused(await main.publish({ boards: [still('X', 'x')] }), /title is required/);
	});
});

describe('marcatori e contenuto', () => {
	it('i marcatori dentro script, stili, commenti e attributi non sono marcatori', () => {
		const fake = '<!--part:no--><!--/part:no-->';
		const html = `<script>const a = "${fake}"; // <!--/part:yes--></script><style>/* ${fake} */</style><!-- esempio: part:x --><div title="${fake}"></div><!--part:yes Testata--><script>"<!--/part:yes-->"</script><!--/part:yes-->`;
		assert.deepEqual(listParts(html), [{ id: 'yes', label: 'Testata', done: true }]);
		assert.equal(replacePart(html, 'yes', 'n').endsWith('<!--part:yes Testata-->n<!--/part:yes-->'), true);
	});

	it('il contenuto resta alla lettera, script compresi; i marcatori rotti si rifiutano', async () => {
		ask();
		const main = agent('main');
		ok(await main.publish({ name: 'Chat', title: 'S', boards: [live('Grande', skeleton(['a', 'b']))] }));
		const content = "<p>$& $1 $$</p><script>'use strict'; const apri = () => 1</script>";
		ok(await main.part('a', content));
		assert.equal(contents().a, content);
		refused(await main.part('b', '<!-- aperto'), /open: close it/);
		refused(await main.part('b', '<!--part:c--><!--/part:c-->'), /without part markers/);
		refused(await main.publish({ title: 'x', boards: [live('Rotta', '<!--part:a-->')] }), /is not closed/);
	});

	it('template e iframe non hanno parti; gli stili vanno nel vero head', () => {
		const fake = '<!--part:no-->x<!--/part:no-->';
		assert.deepEqual(listParts(`<template><template></template>${fake}</template><iframe>${fake}</iframe>`), []);
		const page = '<!-- <head> --><html data-x="<head>"><head data-y="a>b"><title>t</title></head></html>';
		assert.equal(headStart(page), page.indexOf('<title>'));
		assert.ok(withShared(page, { css: 'a{}' }).includes('data-y="a>b"><style data-studio-shared>a{}</style><title>'));
	});

	it('htmlPath non legge la directory Git di un progetto che la tiene altrove', async () => {
		execFileSync('git', ['init', '-q', '--separate-git-dir', join(project, 'archivio-git')], { cwd: project });
		ask();
		refused(await agent('main').publish({ name: 'Chat', title: 'S', boards: [{ name: 'B', width: 400, height: 200, htmlPath: 'archivio-git/config' }] }), /inside a Git directory/);
	});

	it('htmlPath legge dal progetto e dalla temporanea, non da fuori, neanche con un link', async () => {
		ask();
		const main = agent('main');
		writeFileSync(join(project, 'tavola.html'), '<p>dal file</p>');
		ok(await main.publish({ name: 'Chat', title: 'S', boards: [{ name: 'A', width: 400, height: 200, interactive: true, htmlPath: 'tavola.html' }] }));
		assert.ok(nodeHtml('A').includes('dal file'));
		const from = (htmlPath: string) => main.publish({ title: 'x', boards: [{ name: 'B', width: 400, height: 200, htmlPath }] });
		refused(await from(join(process.cwd(), 'package.json')), /outside the project/);
		symlinkSync(join(process.cwd(), 'package.json'), join(project, 'link.html'));
		refused(await from('link.html'), /outside the project/);
		refused(await from('manca.html'), /there is no file/);
		writeFileSync(join(project, 'grande.html'), 'x'.repeat((8 << 20) + 1));
		refused(await from('grande.html'), /larger than 8 MB/);
		refused(await from('.git/config'), /inside a Git directory/);
	});
});

describe('stili comuni', () => {
	it('si salvano una volta, si iniettano solo nel disegno, si possono rifiutare e il ripristino torna com\'era', async () => {
		ask();
		const main = agent('main');
		const page = '<!doctype html><html><head><title>t</title></head><body></body></html>';
		ok(await main.publish({ name: 'Chat', title: 'S', shared: { css: '.a{color:red}', js: 'window.x="$&</script>"' }, boards: [live('A', page), live('B', page, { shared: false })] }));
		const state = openStore(project).state('chat');
		const [a, b] = pageFrames(state.doc);
		assert.equal(state.doc.nodes[a!.id]!.html, page);
		const drawn = docWithShared(state.doc, parseShared(state.studio.get(SHARED_FILE)));
		const source = frameSource(drawn, a!.id);
		assert.ok(source.includes('.a{color:red}') && source.includes('window.x="$&<\\/script>"'));
		assert.ok(source.indexOf('.a{color:red}') < source.indexOf('<title>'));
		assert.equal(drawn.nodes[b!.id]!.html, page);
		assert.equal(withShared(page, undefined), page);

		ask();
		ok(await main.publish({ title: 'Blu', shared: { css: '.a{color:blue}' } }));
		ok(await main.publish({ title: 'Blu', restore: [{ version: 'V1', board: 'A' }] }));
		const back = openStore(project).state('chat');
		const again = docWithShared(back.doc, parseShared(back.studio.get(SHARED_FILE)));
		assert.ok(again.nodes[a!.id]!.html!.includes('color:red'));
		assert.equal(back.doc.nodes[a!.id]!.html, page);
		assert.ok(parseShared(back.studio.get(SHARED_FILE)).css!.includes('blue'));
		refused(await agent('altra').publish({ shared: { css: 'x' }, title: 'x' }), /shared styles were changed during this request/);
	});
});

describe('catture', () => {
	it('due catture insieme si chiedono a Studio una alla volta', async () => {
		ask();
		ok(await agent('main').publish({ name: 'Chat', title: 'S', boards: [still('A', 'a'), still('B', 'b')] }));
		const exchange = join(home, process.platform === 'win32' ? join('omp-studio', 'previews') : join('.omp-studio', 'previews'));
		mkdirSync(exchange, { recursive: true });
		let pending = 0;
		let worst = 0;
		const asked = new Set<string>();
		const watcher = watch(exchange, (_event, name) => {
			if (!name?.endsWith('.json') || name.endsWith('.ack.json') || asked.has(name) || !existsSync(join(exchange, name))) return;
			asked.add(name);
			worst = Math.max(worst, ++pending);
			const { id } = JSON.parse(readFileSync(join(exchange, name), 'utf8'));
			// Il tempo di una cattura vera: si prova proprio l'attesa sull'orologio, fra processi e file.
			setTimeout(() => {
				pending--;
				writeFileSync(join(exchange, `${id}.ack.json`), JSON.stringify({ ok: true, snapshot: { mimeType: 'image/png', data: 'AA==' } }));
			}, 250);
		});
		try {
			const [a, b] = pageFrames(openStore(project).read('chat'));
			const shots = await Promise.all([a!, b!].map((f, i) => agent(`s${i}`).call('get_screenshot', { nodeId: f.id })));
			shots.forEach(ok);
			assert.equal(asked.size, 2);
			assert.equal(worst, 1);
		} finally {
			watcher.close();
		}
	});

	it('senza Studio si aspetta una volta sola, e la sua risposta toglie il segno', async () => {
		ask();
		ok(await agent('main').publish({ name: 'Chat', title: 'S', boards: [still('A', 'a')] }));
		const exchange = join(home, process.platform === 'win32' ? join('omp-studio', 'previews') : join('.omp-studio', 'previews'));
		const mark = join(exchange, 'capture.unanswered');
		rmSync(mark, { force: true });
		const store = openStore(project);
		const state = store.state('chat');
		const shoot = () => snapshotFrame(store, 'chat', state, pageFrames(state.doc)[0]!.id, { title: 't', sessionId: 's', toolCallId: 'c' }, { timeoutMs: 600 });
		const requests = () => (existsSync(exchange) ? readdirSync(exchange).filter((name) => name.endsWith('.json')).length : 0);
		const before = requests();
		const started = Date.now();
		const shots = await Promise.all([shoot(), shoot(), shoot()]);
		assert.deepEqual(shots.map((s) => s.ack), [null, null, null]);
		assert.ok(Date.now() - started < 1100, `${Date.now() - started} ms`);
		assert.equal((await shoot()).ack, null);
		assert.equal(requests() - before, 1, 'una sola richiesta a Studio');

		// Passato il minuto si riprova davvero: Studio riaperto risponde e il segno sparisce.
		const old = new Date(Date.now() - 61_000);
		utimesSync(mark, old, old);
		const watcher = watch(exchange, (_event, name) => {
			if (!name?.endsWith('.json') || name.endsWith('.ack.json') || !existsSync(join(exchange, name))) return;
			const { id } = JSON.parse(readFileSync(join(exchange, name), 'utf8'));
			writeFileSync(join(exchange, `${id}.ack.json`), JSON.stringify({ ok: true }));
		});
		try {
			assert.equal((await shoot()).ack?.ok, true);
			assert.equal(existsSync(mark), false);
		} finally {
			watcher.close();
		}
	});
});

describe('ritocchi a una tavola grande', () => {
	it('si legge come file, si corregge e si ripubblica; se intanto un altro l\'ha cambiata si ferma', async () => {
		ask();
		const big = `<!doctype html><html><body><p>inizio</p><!--part:a--><p>a</p><!--/part:a-->${'<i>riga</i>'.repeat(30_000)}</body></html>`;
		ok(await agent('uno').publish({ name: 'Chat', title: 'S', boards: [live('Grande', big)] }));
		const nodeId = pageFrames(openStore(project).read('chat'))[0]!.id;
		const two = agent('due');
		const read = async (c: ReturnType<typeof agent>, more: Record<string, unknown> = {}) => {
			const result = await c.call('get_tree_summary', { nodeId, ...more });
			ok(result);
			assert.ok(text(result).length < 2048, `${text(result).length} caratteri`);
			return JSON.parse(result.content[1]!.text!) as { htmlPath: string; bytes: number; html?: string };
		};
		const first = await read(two);
		assert.ok(first.bytes > 300_000 && first.html === undefined);
		assert.equal((await read(two, { part: 'a' })).html, '<p>a</p>');
		writeFileSync(first.htmlPath, readFileSync(first.htmlPath, 'utf8').replace('inizio', 'ritocco'));
		const republish = () => two.publish({ title: 'x', boards: [{ name: 'Grande', width: 400, height: 200, interactive: true, htmlPath: first.htmlPath }] });
		ok(await republish());
		assert.ok(nodeHtml('Grande').includes('<p>ritocco</p>'));

		const one = agent('uno');
		const other = await read(one);
		assert.notEqual(other.htmlPath, first.htmlPath);
		writeFileSync(other.htmlPath, readFileSync(other.htmlPath, 'utf8').replace('ritocco', 'di uno'));
		ok(await one.publish({ title: 'x', boards: [{ name: 'Grande', width: 400, height: 200, interactive: true, htmlPath: other.htmlPath }] }));
		refused(await republish(), /after you last looked/);
		assert.ok(nodeHtml('Grande').includes('di uno'));
	});
});

describe('avvisi sulle parti', () => {
	const page = `<!doctype html><html><body><div id="z-lettura" class="colonna"><!--part:lettura--><!--/part:lettura--></div><section id="z-elenco"><!--part:elenco--><!--/part:elenco--></section></body></html>`;
	const warnings = (r: Result) => (JSON.parse(r.content[1]!.text!) as { warnings?: string[] }).warnings ?? [];

	it('uno stile sul contenitore e un id ripetuto si salvano con un avviso, che resta visibile al principale', async () => {
		ask();
		const main = agent('main');
		ok(await main.publish({ name: 'Chat', title: 'S', boards: [live('Grande', page)] }));
		const reading = await main.part('lettura', '<style>#z-lettura{position:absolute;inset:0;background:#000}</style><p>testo</p>');
		ok(reading);
		assert.equal(warnings(reading).length, 1);
		assert.match(warnings(reading)[0]!, /"#z-lettura" styles the element that holds the part/);
		const list = await main.part('elenco', '<div id="z-elenco"><p>cartelle</p></div>');
		ok(list);
		assert.match(warnings(list).join(), /id="z-elenco" already exists/);
		const titled = await main.publish({ fileId: 'chat', title: 'Finita' });
		assert.equal(warnings(titled).length, 2);
		const summary = await main.call('get_tree_summary', { nodeId: pageFrames(openStore(project).read('chat'))[0]!.id });
		assert.equal(warnings(summary).length, 2);
	});

	it('gli stili interni non allarmano; classe del contenitore, pagina e regole annidate si\'', async () => {
		ask();
		const main = agent('main');
		ok(await main.publish({ name: 'Chat', title: 'S', boards: [live('Grande', page)] }));
		const inner = '<style>#z-lettura .riga{color:red}#z-lettura [hidden]{display:none}.colonna > p{margin:0}#z-lettura::-webkit-scrollbar{width:4px}@keyframes x{from{opacity:0}}</style><p class="riga">x</p>';
		assert.deepEqual(warnings(await main.part('lettura', inner)), []);
		const outer = await main.part('lettura', '<style>@media (min-width:1px){.colonna:hover{display:grid}}body,:root{margin:0}</style>');
		assert.equal(warnings(outer).length, 3);
	});
});

describe('pagina disegnata', () => {
	it('con gli stili comuni si legge intera, ma non si ripubblica', async () => {
		ask();
		const main = agent('main');
		ok(await main.publish({ name: 'Chat', title: 'S', shared: { css: 'a{color:red}' }, boards: [live('A', '<p>x</p>'), live('B', '<p>y</p>', { shared: false })] }));
		const [a, b] = pageFrames(openStore(project).read('chat'));
		const read = async (nodeId: string) => JSON.parse((await main.call('get_tree_summary', { nodeId })).content[1]!.text!) as { renderedPath?: string };
		const { renderedPath } = await read(a!.id);
		assert.ok(readFileSync(renderedPath!, 'utf8').includes('a{color:red}'));
		assert.equal((await read(b!.id)).renderedPath, undefined);
		refused(await main.publish({ title: 'x', boards: [{ name: 'A', width: 400, height: 200, interactive: true, htmlPath: renderedPath }] }), /is the rendered page/);
	});
});

describe('nessuna sovrascrittura silenziosa', () => {
	const rootOf = () => pageFrames(openStore(project).read('chat'));
	const html = skeleton(['a']).replace('<!--part:a-->', '<!--part:a--><p>pronta</p>');
	const interactive = (more: Record<string, unknown> = {}) => live('Grande', html, more);
	const option = [{ id: 'T1', label: 'x', type: 'toggle' }];

	it('le parti gia\' piene alla creazione, le opzioni e l\'eccezione di stile sono di chi le ha scritte', async () => {
		ask();
		ok(await agent('uno').publish({ name: 'Chat', title: 'S', shared: { css: 'a{}' }, boards: [interactive()] }));
		refused(await agent('due', 'sub').part('a', '<p>altra</p>'), /already written during this request/);
		const two = agent('due');
		refused(await two.publish({ title: 'x', boards: [interactive({ options: option })] }), /have not looked at it/);
		refused(await two.publish({ title: 'x', boards: [interactive({ shared: false })] }), /have not looked at it/);
		const one = agent('uno');
		ok(await one.publish({ title: 'x', boards: [interactive({ options: option })] }));
		await two.call('get_tree_summary', { nodeId: rootOf()[0]!.id });
		ok(await one.publish({ title: 'x', boards: [interactive({ options: option, shared: false })] }));
		refused(await two.publish({ title: 'x', boards: [interactive({ options: option })] }), /after you last looked/);
	});

	it('una tavola creata con write_html sulla radice e\' di chi l\'ha scritta', async () => {
		ask();
		const one = agent('uno');
		ok(await one.call('create_file', { name: 'Chat' }));
		const root = JSON.parse((await one.call('get_basic_info', {})).content[1]!.text!).rootNodeId;
		ok(await one.call('write_html', { targetNodeId: root, mode: 'insert-children', html: '<div layer-name="A" style="width:100px;height:100px"><p>x</p></div>' }));
		refused(await agent('due').publish({ title: 'x', boards: [still('A', 'y')] }), /have not looked at it/);
	});

	it('togliere gli stili comuni conta come scriverli; il proprio CSS non blocca mai', async () => {
		ask();
		const one = agent('uno');
		const two = agent('due');
		ok(await one.publish({ name: 'Chat', title: 'S', shared: { css: 'a{color:red}' }, boards: [live('A', '<p>x</p>')] }));
		ok(await one.publish({ title: 'S', boards: [live('B', '<p>y</p>', { shared: false })] }));
		ok(await one.publish({ title: 'S', shared: { css: 'a{color:green}' } }));
		await two.call('get_basic_info', {});
		ok(await two.publish({ title: 'x', shared: { css: '' } }));
		refused(await one.publish({ title: 'x', shared: { css: 'a{color:red}' } }), /shared styles were changed after you last looked/);
		await one.call('get_basic_info', {});
		ok(await one.publish({ title: 'x', shared: { css: 'a{color:red}' }, boards: [live('A', '<p>z</p>'), live('B', '<p>w</p>')] }));
	});

	it('due chat nello stesso secondo, e due processi senza turno, non si sovrascrivono', async () => {
		const chat = (id: string) => {
			const own = [{ type: 'message', id: 'm0', timestamp: new Date().toISOString(), message: { role: 'user', content: 'x' } }];
			return () => rememberMainSession({ getSessionId: () => id, getBranch: () => own });
		};
		const first = chat('chat-uno');
		const second = chat('chat-due');
		first();
		ok(await agent('chat-uno').publish({ name: 'Chat', title: 'x', boards: [still('A', 'uno')] }));
		second();
		refused(await agent('chat-due').publish({ fileId: 'chat', title: 'x', boards: [still('A', 'due')] }), /have not looked at it/);

		first();
		ok(await agent('chat-uno').publish({ fileId: 'chat', title: 'x', boards: [live('Grande', skeleton(['a']))], remove: ['A'] }));
		rmSync(join(openStore(project).studioDir, 'authors'), { recursive: true });
		await inProcess('a', '<p>uno</p>', 'p1');
		await inProcess('a', '<p>uno bis</p>', 'p1');
		await assert.rejects(inProcess('a', '<p>due</p>', 'p2'), /already written during this request/);
	});

	it('uno screenshot fallito non vale come sguardo', async () => {
		ask();
		ok(await agent('uno').publish({ name: 'Chat', title: 'S', boards: [interactive()] }));
		const exchange = join(home, process.platform === 'win32' ? join('omp-studio', 'previews') : join('.omp-studio', 'previews'));
		mkdirSync(exchange, { recursive: true });
		writeFileSync(join(exchange, 'capture.unanswered'), '');
		const two = agent('due');
		assert.equal((await two.call('get_screenshot', { nodeId: rootOf()[0]!.id })).isError, true);
		rmSync(join(exchange, 'capture.unanswered'));
		refused(await two.part('a', '<p>due</p>'), /already written/);
	});

	it('guardia e salvataggio leggono l\'archivio scelto sotto il lock', () => {
		const old = openStore(project);
		writeStorageConfig(project, { mode: 'project', folder: 'design' });
		openStore(project).save('chat', newDesign('Chat'), { summary: 'nel progetto' });
		let subjects: string[] = [];
		old.update('chat', (current, archive) => {
			subjects = archive.history(5).map((save) => save.subject);
			return { state: current!, origin: { summary: 'nulla' }, result: null };
		});
		assert.deepEqual(subjects, ['nel progetto']);
	});

	it('un salvataggio troppo grande da rileggere non si scrive', () => {
		const store = openStore(project);
		const doc = putBoard(newDesign('x'), { name: 'A', html: 'x'.repeat(193 << 20), width: 100, height: 100, interactive: true }).doc;
		assert.throws(() => store.save('chat', doc, { summary: 'troppo' }), /over the 192 MB limit/);
		assert.equal(store.exists('chat'), false);
	});
});
