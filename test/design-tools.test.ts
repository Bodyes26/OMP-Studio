// Studio Design: strumenti Paper-compatibili (extensions/studio-design.ts),
// archivio delle versioni per progetto (SD-004, SD-015) e snapshot tramite lo
// scambio di file di studio_preview (SD-013).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, watch } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import studioDesign from '../extensions/studio-design.ts';
import { openStore, studioProjectDir, writeStorageConfig } from '../extensions/design/store.ts';
import { newDesign } from '../src/lib/design/document.ts';

type Part = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type Result = { content: Part[]; isError?: boolean; details?: Record<string, unknown> };
type Tool = { name: string; approval: string; execute: (id: string, params: Record<string, unknown>, signal: AbortSignal | undefined, onUpdate: unknown, ctx: unknown) => Promise<Result> };

// Costruttore di schemi minimo: gli strumenti lo usano solo per dichiarare i parametri.
type Schema = { optional(): Schema; describe(text: string): Schema };
const schema = (): Schema => ({ optional: schema, describe: schema });
const zod = { object: schema, string: schema, number: schema, boolean: schema, array: schema, enum: schema, record: schema, unknown: schema };

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const CARD =
	'<div layer-name="Card" style="width:360px;height:200px;display:flex;flex-direction:column;gap:8px;padding:16px;background:#1c1c1c"><p style="color:#f5f5f5;font-size:16px">Prima versione</p></div>';

/** Testo di una parte del risultato; fallisce se la parte e' un'immagine. */
function textOf(part: Part | undefined): string {
	assert.equal(part?.type, 'text');
	return part.type === 'text' ? part.text : '';
}
const body = (r: Result) => JSON.parse(textOf(r.content[1]));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const tools = new Map<string, Tool>();
// Le definizioni sono generiche sui parametri: qui servono solo name, approval ed execute.
studioDesign({ zod, registerTool: (def: { name: string }) => tools.set(def.name, def as unknown as Tool) });

type Call = (name: string, params: Record<string, unknown>, id?: string) => Promise<Result>;
interface Versions {
	rootNodeId: string;
	cardId: string;
	textId: string;
	firstVersion: string;
	secondVersion: string;
}

function caller(cwd: () => string): Call {
	const ctx = () => ({ sessionManager: { getCwd: cwd, getSessionId: () => 'sessione-prova' } });
	return (name: string, params: Record<string, unknown>, id = `call-${name}`) => tools.get(name)!.execute(id, params, undefined, undefined, ctx());
}

/** Progetto Git con un commit e una modifica preparata dall'utente, da non toccare. */
function userProject(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	git(dir, 'init', '-q', '-b', 'main');
	git(dir, 'config', 'user.name', 'Utente');
	git(dir, 'config', 'user.email', 'utente@example.invalid');
	writeFileSync(join(dir, 'app.txt'), 'v1\n');
	git(dir, 'add', 'app.txt');
	git(dir, 'commit', '-q', '-m', 'Codice');
	writeFileSync(join(dir, 'app.txt'), 'v2 preparata\n');
	git(dir, 'add', 'app.txt');
	return dir;
}

/** Due write_html: la card, poi il testo sostituito. Restituisce gli id utili. */
async function twoVersions(call: Call, fileId: string): Promise<Versions> {
	const rootNodeId = body(await call('get_basic_info', { fileId })).rootNodeId as string;
	const first = await call('write_html', { fileId, targetNodeId: rootNodeId, mode: 'insert-children', html: CARD }, 'call-1');
	assert.ok(!first.isError, JSON.stringify(first.content));
	const created = body(first).createdNodes as Array<{ id: string; name: string; component: string }>;
	const cardId = created.find((n) => n.name === 'Card')!.id;
	const firstText = created.find((n) => n.component === 'Text')!.id;
	const second = await call('write_html', { fileId, targetNodeId: firstText, mode: 'replace', html: '<p style="color:#f5f5f5;font-size:16px">Seconda versione</p>' }, 'call-2');
	assert.ok(!second.isError);
	return {
		rootNodeId,
		cardId,
		textId: (body(second).createdNodes as Array<{ id: string }>)[0]!.id,
		firstVersion: first.details!.version as string,
		secondVersion: second.details!.version as string
	};
}

const texts = (doc: { nodes: Record<string, { component: string; textValue?: string }> }) =>
	Object.values(doc.nodes).filter((n) => n.component === 'Text').map((n) => n.textValue);

describe('Studio Design: strumenti e versioni', () => {
	let studioHome: string;
	const saved = new Map<string, string | undefined>();

	before(() => {
		// Archivio di Studio e cartella di scambio isolati: un `npm test` lanciato
		// da Studio non scrive nei suoi dati ne' apre anteprime nella corsia.
		studioHome = mkdtempSync(join(tmpdir(), 'studio-design-home-'));
		for (const key of ['HOME', 'LOCALAPPDATA', 'OMP_LANE_ID', 'OMP_PROJECT_ID']) saved.set(key, process.env[key]);
		process.env.HOME = studioHome;
		process.env.LOCALAPPDATA = studioHome;
		delete process.env.OMP_LANE_ID;
		delete process.env.OMP_PROJECT_ID;
	});

	after(() => {
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		rmSync(studioHome, { recursive: true, force: true });
	});

	it('registra gli strumenti con i nomi di Paper', () => {
		assert.deepEqual([...tools.keys()].sort(), [
			'check_spec',
			'create_file',
			'design_rules',
			'get_basic_info',
			'get_design_guide',
			'get_screenshot',
			'get_spec',
			'get_tree_summary',
			'get_version_history',
			'publish_boards',
			'try_board',
			'write_html',
			'write_part',
			'write_spec'
		]);
		assert.equal(tools.get('write_html')!.approval, 'write');
		assert.equal(tools.get('get_basic_info')!.approval, 'read');
	});

	describe('C, archivio di Studio (predefinito)', () => {
		let project: string;
		const call = caller(() => project);
		let ids: Versions;
		const fileId = 'ask-5d';

		before(async () => {
			project = userProject('studio-design-c-');
			const created = JSON.parse(textOf((await call('create_file', { name: 'Ask 5D' })).content[0]));
			assert.deepEqual(created, { fileId, name: 'Ask 5D', storage: 'studio' });
			ids = await twoVersions(call, fileId);
		});
		after(() => rmSync(project, { recursive: true, force: true }));

		it('il progetto non viene toccato: nessun file, nessun riferimento, preparazione intatta', () => {
			assert.equal(git(project, 'status', '--porcelain'), 'M  app.txt');
			assert.equal(git(project, 'for-each-ref', 'refs/studio'), '');
			assert.equal(git(project, 'rev-list', '--count', 'HEAD'), '1');
		});

		it('ogni scrittura e\' una versione leggibile con sessione e chiamata d\'origine', () => {
			const history = openStore(project).history(fileId);
			assert.deepEqual(
				history.map((v) => v.subject),
				['Wrote “Seconda versione”', 'Wrote “Prima versione”', 'Created “Ask 5D”']
			);
			assert.deepEqual(history.slice(0, 2).map((v) => [v.sessionId, v.toolCallId]), [['sessione-prova', 'call-2'], ['sessione-prova', 'call-1']]);
			assert.equal(history[0]!.hash, ids.secondVersion);
		});

		it('la versione precedente si riapre com\'era', () => {
			const store = openStore(project);
			assert.deepEqual(texts(store.read(fileId, ids.firstVersion)), ['Prima versione']);
			assert.deepEqual(texts(store.read(fileId)), ['Seconda versione']);
			assert.deepEqual(store.read(fileId, ids.firstVersion).nodes[ids.cardId]!.styles, store.read(fileId).nodes[ids.cardId]!.styles);
		});

		it('create_file e write_html non aprono Studio Design prima che l\'agente guardi il render', () => {
			const exchange = join(studioHome, process.platform === 'win32' ? join('omp-studio', 'previews') : join('.omp-studio', 'previews'));
			const notes = existsSync(exchange)
				? readdirSync(exchange)
						.filter((name) => name.endsWith('.json') && !name.endsWith('.ack.json'))
						.map((name) => JSON.parse(readFileSync(join(exchange, name), 'utf8')))
						.filter((payload) => payload.design_id === fileId)
				: [];
			// La superficie si apre solo dallo snapshot di get_screenshot (SD-013).
			assert.equal(notes.length, 0);
		});

		it('un livello riscritto resta lo stesso livello', () => {
			assert.equal(openStore(project).read(fileId).nodes[ids.textId]?.textValue, 'Seconda versione');
			assert.equal(openStore(project).read(fileId, ids.firstVersion).nodes[ids.textId]?.textValue, 'Prima versione');
		});

		it('una scrittura identica non crea versioni; un errore nemmeno', async () => {
			const store = openStore(project);
			assert.equal(store.save(fileId, store.read(fileId), { summary: 'niente' }), null);
			const missing = await call('write_html', { fileId, targetNodeId: 'Z-9', mode: 'insert-children', html: '<div></div>' });
			assert.equal(missing.isError, true);
			assert.equal(store.history(fileId).length, 3);
		});

		it('fileId fuori dall\'archivio e radice della pagina: errori come Paper', async () => {
			const escape = await call('get_basic_info', { fileId: '../../etc' });
			assert.equal(escape.isError, true);
			assert.match(textOf(escape.content[0]), /Invalid fileId/);
			const root = await call('get_screenshot', { fileId, nodeId: ids.rootNodeId });
			assert.match(textOf(root.content[1]), /^Cannot screenshot a page root node/);
		});

		it('get_screenshot: render fuori dal progetto, immagine di Studio, misure poi visibili nel riepilogo', async () => {
			const before = body(await call('get_tree_summary', { fileId, nodeId: ids.cardId })).summary as string;
			assert.match(before, /Text "Seconda versione" \(.+\) \?×\?/);
			const exchange = join(studioHome, process.platform === 'win32' ? join('omp-studio', 'previews') : join('.omp-studio', 'previews'));
			mkdirSync(exchange, { recursive: true });
			const requests: Array<Record<string, unknown>> = [];
			// Studio finto: risponde come il render host, con snapshot e misure dei livelli.
			const watcher = watch(exchange, (_event, name) => {
				if (!name || !/^[^.].*(?<!\.ack)\.json$/.test(name)) return;
				const path = join(exchange, name);
				if (!existsSync(path)) return;
				const request = JSON.parse(readFileSync(path, 'utf8'));
				// Le notifiche di nuova versione non chiedono render ne' ack.
				if (request.render === false || requests.some((r) => r.id === request.id)) return;
				requests.push(request);
				const layout = {
					[ids.cardId]: { worldX: 0, worldY: 0, x: 0, y: 0, width: 360, height: 200 },
					[ids.textId]: { worldX: 16, worldY: 16, x: 16, y: 16, width: 328, height: 19 }
				};
				writeFileSync(
					join(exchange, `${request.id}.ack.json`),
					JSON.stringify({ version: 1, id: request.id, ok: true, width: 360, height: 200, snapshot: { mimeType: 'image/png', data: PNG_1PX }, layout })
				);
			});
			try {
				const r = await call('get_screenshot', { fileId, nodeId: ids.textId });
				assert.ok(!r.isError, JSON.stringify(r.content));
				assert.deepEqual(r.content[1], { type: 'image', data: PNG_1PX, mimeType: 'image/png' });
				assert.match(textOf(r.content[2]), /whole artboard "Card"/);
				assert.equal(requests.length, 1);
				assert.equal(requests[0]!.snapshot, true);
				assert.equal(requests[0]!.design_id, fileId, 'la corsia apre il render in Studio Design');
				const renderDir = requests[0]!.cwd as string;
				assert.ok(!renderDir.startsWith(project), 'il render sta nella cartella di Studio');
				const html = readFileSync(join(renderDir, requests[0]!.file_path as string), 'utf8');
				assert.ok(html.includes('Seconda versione') && !/<script/i.test(html));
				assert.match(html, /<meta name="studio-design-frame" content="360 200">/);
				assert.deepEqual(readdirSync(exchange).filter((n) => n.endsWith('.ack.json')), [], 'l\'ack viene rimosso');
			} finally {
				watcher.close();
			}
			const after = body(await call('get_tree_summary', { fileId, nodeId: ids.cardId })).summary as string;
			assert.match(after, /Text "Seconda versione" \(.+\) 328×19/);
			// Le misure valgono solo per la tavola misurata: un cambiamento le invalida.
			await call('write_html', { fileId, targetNodeId: ids.cardId, mode: 'insert-children', html: '<p style="color:#aaa">Nota</p>' });
			assert.match(body(await call('get_tree_summary', { fileId, nodeId: ids.cardId })).summary, /Text "Seconda versione" \(.+\) \?×\?/);
		});
	});

	describe('A, repository del progetto', () => {
		let project: string;
		let lane: string;
		const call = caller(() => project);
		let ids: Versions;
		const fileId = 'coda';

		before(async () => {
			project = userProject('studio-design-a-');
			// Un hook che lascia un segno: le versioni non devono eseguirlo.
			const hook = join(project, '.git', 'hooks', 'pre-commit');
			writeFileSync(hook, `#!/bin/sh\ntouch "${join(project, 'hook-eseguito')}"\n`);
			chmodSync(hook, 0o755);
			writeStorageConfig(project, { mode: 'project', folder: 'design' });
			await call('create_file', { name: 'Coda' });
			ids = await twoVersions(call, fileId);
		});
		after(() => {
			rmSync(project, { recursive: true, force: true });
			if (lane) rmSync(lane, { recursive: true, force: true });
		});

		it('niente commit nella storia, niente schede, preparazione dell\'utente intatta, nessun hook', () => {
			assert.equal(git(project, 'rev-list', '--count', 'HEAD'), '1');
			assert.equal(git(project, 'branch', '--format=%(refname:short)'), 'main');
			assert.equal(git(project, 'diff', '--cached', '--name-only'), 'app.txt');
			assert.equal(git(project, 'show', ':app.txt'), 'v2 preparata');
			assert.equal(git(project, 'for-each-ref', '--format=%(refname)', 'refs/studio'), 'refs/studio/design/coda');
			assert.equal(git(project, 'rev-list', '--count', 'refs/studio/design/coda'), '3');
			assert.ok(!existsSync(join(project, 'hook-eseguito')));
		});

		it('la cartella scelta ha sempre l\'ultima versione; la precedente si riapre dalla storia', () => {
			const page = readdirSync(join(project, 'design', fileId, 'pages'));
			const latest = readFileSync(join(project, 'design', fileId, 'pages', page[0]!), 'utf8');
			assert.match(latest, /"textValue": "Seconda versione"/);
			assert.ok(!latest.includes('Prima versione'));
			assert.equal(git(project, 'status', '--porcelain', '--', 'design'), '?? design/');
			assert.deepEqual(texts(openStore(project).read(fileId, ids.firstVersion)), ['Prima versione']);
			// Il diff della versione e' quello di una cartella OpenPaper: una proprieta' per riga.
			const diff = git(project, 'show', '--format=%B', ids.secondVersion);
			assert.match(diff, /Changed: Page “Page 1”/);
			assert.match(diff, /^-\s+"textValue": "Prima versione",$/m);
			assert.match(diff, /^\+\s+"textValue": "Seconda versione",$/m);
		});

		it('una corsia vede le stesse versioni e scrive l\'ultima versione nella propria cartella', async () => {
			lane = mkdtempSync(join(tmpdir(), 'studio-design-lane-'));
			rmSync(lane, { recursive: true });
			git(project, 'worktree', 'add', '-q', lane, '-b', 'corsia');
			assert.equal(openStore(lane).history(fileId)[0]!.hash, ids.secondVersion);
			const fromLane = caller(() => lane);
			const r = await fromLane('write_html', { fileId, targetNodeId: ids.cardId, mode: 'insert-children', html: '<p style="color:#aaa">Dalla corsia</p>' });
			assert.ok(!r.isError);
			assert.equal(openStore(project).history(fileId)[0]!.subject, 'Wrote “Dalla corsia”');
			assert.ok(readFileSync(join(lane, 'design', fileId, 'pages', readdirSync(join(lane, 'design', fileId, 'pages'))[0]!), 'utf8').includes('Dalla corsia'));
			assert.ok(!readFileSync(join(project, 'design', fileId, 'pages', readdirSync(join(project, 'design', fileId, 'pages'))[0]!), 'utf8').includes('Dalla corsia'));
		});

		it('la cartella scelta deve stare dentro il progetto e non dentro .git in nessuna grafia', () => {
			assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: '../fuori' }), /isn't a folder inside the project/);
			assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: '.git/x' }), /isn't a folder inside the project/);
			assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: '.' }), /isn't a folder inside the project/);
			assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: './' }), /isn't a folder inside the project/);
			assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: '.GIT' }), /isn't a folder inside the project/);
			assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: '.Git/x' }), /isn't a folder inside the project/);
			assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: 'design/.git' }), /isn't a folder inside the project/);
		});

		it('la cartella scelta non segue link simbolici fuori dal progetto o verso .git', () => {
			const outside = mkdtempSync(join(tmpdir(), 'studio-design-outside-'));
			try {
				try {
					symlinkSync(join(project, '.git'), join(project, 'verso-git'), 'dir');
					symlinkSync(outside, join(project, 'verso-fuori'), 'dir');
				} catch {
					// Windows senza privilegio dei link: il controllo di percorso
					// resta coperto dagli altri casi.
					return;
				}
				assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: 'verso-git' }), /isn't a folder inside the project/);
				assert.throws(() => writeStorageConfig(project, { mode: 'project', folder: 'verso-fuori' }), /isn't a folder inside the project/);
			} finally {
				rmSync(outside, { recursive: true, force: true });
			}
		});
	});

	describe('chiave progetto e cambio di archivio', () => {
		it('due sottomoduli fratelli hanno chiavi di progetto distinte', () => {
			const base = mkdtempSync(join(tmpdir(), 'studio-design-submodules-'));
			try {
				const superRepo = join(base, 'super');
				const subRepo = join(base, 'sub');
				mkdirSync(superRepo);
				mkdirSync(subRepo);
				git(superRepo, 'init', '-q', '-b', 'main');
				git(subRepo, 'init', '-q', '-b', 'main');
				for (const repo of [superRepo, subRepo]) {
					git(repo, 'config', 'user.name', 'Utente');
					git(repo, 'config', 'user.email', 'utente@example.invalid');
				}
				writeFileSync(join(superRepo, 'a.txt'), 'a\n');
				writeFileSync(join(subRepo, 's.txt'), 's\n');
				git(superRepo, 'add', 'a.txt');
				git(subRepo, 'add', 's.txt');
				git(superRepo, 'commit', '-q', '-m', 'inizio');
				git(subRepo, 'commit', '-q', '-m', 'inizio');
				git(superRepo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subRepo, 'm1');
				git(superRepo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subRepo, 'm2');
				assert.notEqual(studioProjectDir(join(superRepo, 'm1')), studioProjectDir(join(superRepo, 'm2')));
			} finally {
				rmSync(base, { recursive: true, force: true });
			}
		});

		it('un salvataggio dopo il cambio di configurazione va nell\'archivio nuovo', () => {
			const project = userProject('studio-design-switch-');
			try {
				const fileId = 'coda';
				const oldStore = openStore(project);
				const first = oldStore.save(fileId, newDesign('Coda'), { summary: 'prima' });
				assert.ok(first);
				// Simula set_storage: la configurazione passa al repository del progetto.
				writeStorageConfig(project, { mode: 'project', folder: 'design' });
				const second = oldStore.save(fileId, newDesign('Coda 2'), { summary: 'dopo cambio' });
				assert.ok(second);
				const now = openStore(project);
				assert.equal(now.mode, 'project');
				assert.equal(now.history(fileId)[0]!.subject, 'dopo cambio');
				// L'archivio vecchio non ha ricevuto la versione nuova.
				assert.equal(git(project, 'rev-parse', '--verify', '-q', `refs/studio/design/${fileId}`), second);
				const oldArchive = join(studioProjectDir(project), 'versions.git');
				assert.equal(git(project, `--git-dir=${oldArchive}`, 'rev-parse', `refs/studio/design/${fileId}`), first);
				assert.ok(!existsSync(join(studioProjectDir(project), 'store.lock')));
			} finally {
				rmSync(project, { recursive: true, force: true });
			}
		});
	});
});
