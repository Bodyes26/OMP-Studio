/**
 * Riproduzione EditorShell-01: due load() sovrapposti sulla stessa chiave.
 * Una risposta superata (riuscita o fallita) non deve toccare lo stato, il
 * modello ne' il dirty del file gia' attivato dalla risposta piu' recente.
 *
 * Editor.svelte e' quello vero, compilato lato client; Monaco e' un doppio
 * minimo che registra i contenuti di modello che l'Editor gli consegna. Le
 * letture IPC sono controllate per far risolvere prima la seconda richiesta.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { installDom } from './mini-dom.mjs';

register('./svelte-client-loader.mjs', import.meta.url);

let dom: ReturnType<typeof installDom>;
let mount: typeof import('svelte').mount;
let flushSync: typeof import('svelte').flushSync;
let unmount: typeof import('svelte').unmount;
let state: typeof import('svelte/internal/client').state;
let get: typeof import('svelte/internal/client').get;
let set: typeof import('svelte/internal/client').set;
let Editor: any;
let resetMonacoState: () => void;
let getActiveModelContent: () => string | null;

type PendingRead = { resolve: (value: { content: string }) => void; reject: (error: Error) => void };
let readRequests = new Map<string, PendingRead[]>();
const watches: string[][] = [];

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

before(async () => {
	dom = installDom();
	const invoke = (command: string, args: Record<string, unknown> = {}) => {
		if (command === 'plugin:store|load') return Promise.resolve(1);
		if (command === 'plugin:store|get') return Promise.resolve([null, false]);
		if (command === 'plugin:store|set' || command === 'plugin:store|save') return Promise.resolve(null);
		if (command === 'plugin:path|resolve_directory') return Promise.resolve('/tmp');
		if (command === 'plugin:event|listen') return Promise.resolve(1);
		if (command === 'plugin:event|unlisten') return Promise.resolve(null);
		if (command === 'file_watch_set') {
			watches.push(args.paths as string[]);
			return Promise.resolve(null);
		}
		if (command === 'file_stat_many') {
			const rels = (args.rels as string[] | undefined) ?? [];
			return Promise.resolve(
				rels.map((rel) => ({ rel, exists: true, modified: 1000, size: 10 }))
			);
		}
		if (command === 'file_git_head') return Promise.resolve({ exists: false, content: '' });
		if (command === 'file_read') {
			const rel = String(args.rel);
			const queue = readRequests.get(rel);
			if (queue) {
				return new Promise<PendingRead>((resolve, reject) => {
					queue.push({ resolve, reject });
				});
			}
			return Promise.resolve({ content: `content:${rel}` });
		}
		return Promise.resolve(null);
	};
	const internals = { transformCallback: () => 0, unregisterCallback() {}, invoke };
	(dom.window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = internals;
	(dom.window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
		unregisterListener() {}
	};
	Object.defineProperty(globalThis, '__TAURI_INTERNALS__', {
		configurable: true,
		writable: true,
		value: internals
	});
	(dom.window as unknown as Record<string, unknown>).isTauri = true;
	Object.defineProperty(globalThis, 'isTauri', { configurable: true, writable: true, value: true });

	({ mount, flushSync, unmount } = await import('svelte'));
	({ state, get, set } = await import('svelte/internal/client'));
	const monaco = await import('./monaco-stub.mjs');
	resetMonacoState = monaco.resetMonacoState;
	getActiveModelContent = monaco.getActiveModelContent;
	Editor = (await import('../src/lib/editor/Editor.svelte')).default;
});

beforeEach(() => {
	resetMonacoState();
	watches.length = 0;
	readRequests = new Map();
});

after(() => {
	dom.uninstall();
});

it('riepiloghi identici non rispediscono le schede, chiusura e smontaggio liberano i percorsi', async () => {
	const files = state(['a.ts', 'b.ts']);
	const target = dom.document.createElement('div');
	dom.document.body.appendChild(target);
	const comp = mount(Editor, { target, intro: false, props: {
		projectPath: '/work/watch', filePath: 'a.ts', get filePaths() { return get(files); }
	} });
	try {
		flushSync();
		await flush();
		for (let i = 0; i < 120; i++) {
			set(files, ['a.ts', 'b.ts']);
			flushSync();
		}
		set(files, ['a.ts']);
		flushSync();
		await flush();
	} finally {
		await unmount(comp);
		target.remove();
	}
	assert.deepEqual(watches.map(paths => paths.map(path => path.replaceAll('\\', '/'))),
		[['/work/watch/a.ts', '/work/watch/b.ts'], ['/work/watch/a.ts'], []]);
});

async function raceScenario(project: string, staleFails: boolean | null) {
	const filePath = state('a.ts');
	const filePaths = state(['a.ts', 'b.ts']);
	const requests: PendingRead[] = [];
	readRequests.set('a.ts', requests);
	const props = Object.defineProperties(
		{ projectPath: project },
		{
			filePath: {
				enumerable: true,
				get: () => get(filePath),
				set: (v) => set(filePath, v, true)
			},
			filePaths: {
				enumerable: true,
				get: () => get(filePaths),
				set: (v) => set(filePaths, v, true)
			}
		}
	);
	const target = dom.document.createElement('div');
	dom.document.body.appendChild(target);
	const comp = mount(Editor, { target, intro: false, props });
	try {
		flushSync();
		await flush();
		assert.equal(requests.length, 1, 'la prima apertura di a.ts avvia una lettura');
		// Una scheda ancora osservata condivide la lettura; chiuderla e
		// riaprirla richiede una nuova lettura, isolata dalla prima.
		set(filePath, 'b.ts');
		if (staleFails !== null) set(filePaths, ['b.ts']);
		flushSync();
		await flush();
		if (staleFails !== null) set(filePaths, ['a.ts', 'b.ts']);
		set(filePath, 'a.ts');
		flushSync();
		await flush();
		if (staleFails === null) {
			assert.equal(requests.length, 1);
			requests[0].resolve({ content: 'lettura condivisa' });
			await flush();
			flushSync();
			assert.equal(getActiveModelContent(), 'lettura condivisa');
			return;
		}
		assert.equal(requests.length, 2, 'la riapertura di a.ts avvia una seconda lettura');

		requests[1].resolve({ content: 'seconda lettura' });
		await flush();
		flushSync();
		assert.equal(
			getActiveModelContent(),
			'seconda lettura',
			'la risposta piu\' recente deve essere quella attiva'
		);

		if (staleFails) {
			requests[0].reject(new Error('lettura superata fallita'));
			await flush();
			flushSync();
			assert.equal(
				getActiveModelContent(),
				'seconda lettura',
				'il fallimento di una lettura superata non deve distruggere lo stato e il modello attivi'
			);
		} else {
			requests[0].resolve({ content: 'prima lettura' });
			await flush();
			flushSync();
			assert.equal(
				getActiveModelContent(),
				'seconda lettura',
				'una risposta riuscita superata non deve sovrascrivere il contenuto piu\' recente'
			);
		}
	} finally {
		await unmount(comp);
		target.remove();
	}
}

describe('EditorShell-01: risposte superate di load() non toccano lo stato corrente', () => {
	it('PERF-022: tornare su una scheda ancora aperta condivide la lettura e attiva il modello', async () => {
		await raceScenario('/work/race-shared', null);
	});
	it('una risposta riuscita arrivata dopo la piu\' recente non la sovrascrive', async () => {
		await raceScenario('/work/race-success', false);
	});

	it('il fallimento di una lettura superata non cancella cache e modello attivi', async () => {
		await raceScenario('/work/race-failure', true);
	});
});
