import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { SetupStatus } from '../src/lib/stores/setupFlow.svelte.ts';

register('./setup-glob-loader.mjs', import.meta.url);

const calls: string[] = [];
let listenFailure: Error | null = null;
let pendingListen: PromiseWithResolvers<number> | null = null;
let unlistened = 0;

const STATUS: SetupStatus = {
	ompInstalled: true,
	ompPath: '/usr/local/bin/omp',
	installDir: '/usr/local/bin',
	ompVersion: '19.2.0',
	setupVersion: 3,
	wizardPending: false,
	hasCredentials: true,
	credentialProviders: [],
	defaultModel: 'anthropic/claude',
	themeDark: null,
	colorBlindMode: false,
	nerdFontInstalled: true,
	shellPath: '/bin/zsh',
	bashMissing: false,
	minOmpVersion: '19.0.0',
	ompOutdated: false,
	databases: [],
	missing: [],
	ompBroken: false,
	ompBrokenPath: null
};

const globals = globalThis as unknown as { window?: unknown };
globals.window = {
	setTimeout: globalThis.setTimeout.bind(globalThis),
	clearTimeout: globalThis.clearTimeout.bind(globalThis),
	addEventListener: () => {},
	removeEventListener: () => {},
	dispatchEvent: () => true,
	localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
	__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
	__TAURI_INTERNALS__: {
		transformCallback: () => 1,
		invoke: async (command: string) => {
			calls.push(command);
			switch (command) {
				case 'plugin:event|listen': {
					if (listenFailure) {
						const failure = listenFailure;
						listenFailure = null;
						throw failure;
					}
					if (pendingListen) return pendingListen.promise;
					return 1;
				}
				case 'plugin:event|unlisten':
					unlistened += 1;
					return null;
				case 'setup_status':
					return STATUS;
				default:
					return null;
			}
		}
	}
};

// Import dinamico: la finestra finta deve esistere prima che il grafo degli
// store legga `__TAURI_INTERNALS__`, e un import statico verrebbe eseguito
// prima di questo corpo (l'ambiente Tauri non c'e' nei test).
const { setupFlow } = await import('../src/lib/stores/setupFlow.svelte.ts');

describe('Setup: lavoro del motore', () => {
	it('un listen fallito non lascia il motore in download per sempre', async () => {
		listenFailure = new Error('ascolto negato');
		await setupFlow.runEngineJob('install');

		assert.equal(setupFlow.engine.phase, 'error');
		assert.match(String(setupFlow.engine.error), /ascolto negato/);

		calls.length = 0;
		await setupFlow.runEngineJob('update');
		assert.ok(calls.includes('run_omp_update'), 'la corsia del motore e di nuovo libera');
	});

	it('un ascolto che risolve dopo la chiusura si disiscrive', async () => {
		setupFlow.close();
		const unlistenBefore = unlistened;
		calls.length = 0;

		const deferred = Promise.withResolvers<number>();
		pendingListen = deferred;
		const job = setupFlow.runEngineJob('install');
		await Promise.resolve();
		assert.ok(calls.includes('plugin:event|listen'), 'l ascolto e stato chiesto');

		setupFlow.close();
		deferred.resolve(9);
		await job;
		pendingListen = null;

		assert.equal(unlistened, unlistenBefore + 1, 'l ascolto tardivo viene rimosso');
	});
});
