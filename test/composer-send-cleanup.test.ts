/**
 * ComposerText-02: se l'utente scrive un nuovo messaggio mentre l'invio e' in
 * volo, al ritorno con esito positivo il composer rimuove solo cio' che e' stato
 * inviato e conserva il testo nuovo e i nuovi allegati.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { installDom, makeEvent } from './mini-dom.mjs';

register('./svelte-client-loader.mjs', import.meta.url);

let dom: ReturnType<typeof installDom>;
let mount: typeof import('svelte').mount;
let flushSync: typeof import('svelte').flushSync;
let tick: typeof import('svelte').tick;
let unmount: typeof import('svelte').unmount;
let Composer: any;
let photoEditor: any;

function createSession() {
	const calls: Array<{ message: string; images: unknown[] }> = [];
	const prompts: Array<ReturnType<typeof Promise.withResolvers<string>>> = [];
	const base: Record<string, unknown> = {
		projectKey: '/work/proj',
		machineId: 'local',
		sessionKey: '/work/proj#s1',
		sessionId: 'S',
		cwd: '/work/proj',
		labConfig: null,
		isReady: true,
		isStreaming: false,
		exited: false,
		isCompacting: false,
		backgroundPending: false,
		cacheWarmingInFlight: false,
		canDictate: false,
		dictationPhase: 'idle',
		dictationPreview: '',
		dictationLevel: 0,
		fastModeActive: false,
		fastModeEnabled: false,
		fastModeSupported: false,
		slowModeEnabled: false,
		slowModeSupported: false,
		thinkingLevel: 'off',
		model: null,
		lastPickedRole: null,
		entries: [],
		availableCommands: [],
		extensionWidgets: {},
		runEndSeq: 0,
		contextUsage: {},
		quota: null,
		usageLimit: null,
		totalCost: 0,
		extensionStatus: {},
		suggestions: { items: [] },
		btw: { quote: null, open: false, busy: false, supported: true, toggle() {}, clearQuote() {} },
		plan: { active: false, handingOff: false, notePlanPrompt() {}, clear() {}, set() {} },
		prewalk: { state: 'off', target: null, handedOffTo: null },
		prewalkTargets: {},
		prewalkBusy: false,
		prewalkCardOpen: false,
		composerNotice: null,
		prompt: (message: string, images: unknown[] = []) => {
			calls.push({ message, images });
			const deferred = Promise.withResolvers<string>();
			prompts.push(deferred);
			return deferred.promise;
		},
		abort: async () => {},
		forceKill: async () => {},
		refreshState: async () => {},
		requestCompact: async () => {},
		newSession: async () => {},
		setFastMode: async () => {},
		setSlowMode: async () => {},
		startDictation: async () => {},
		stopDictation: async () => {},
		cancelDictation() {},
		removeQueuedMessage: async () => null,
		lastQueuedMessage: () => null,
		withEditorContext: (text: string) => text,
		flashNotice() {},
		dismissComposerNotice() {},
		registerComposerInsertHandler() {},
		unregisterComposerInsertHandler() {},
		ensurePrewalkTargets() {},
		registerQueueRestoreHandler() {
			return () => {};
		},
		unregisterQueueRestoreHandler() {},
		addEventListener() {},
		removeEventListener() {},
		emit() {},
		runPrewalkAction: async (fn: () => unknown) => fn(),
		setPrewalkTargets: async () => {},
		closePrewalkCard() {},
		handoffLocalSupported: false,
		commandCatalog: [],
		client: { send: async () => ({}), isOpen: true, onEvent: () => () => {} }
	};
	return {
		session: new Proxy(base, {
			get(target, prop) {
				if (prop in target) return target[prop as string];
				return prop === 'then' ? undefined : undefined;
			}
		}),
		calls,
		prompts
	};
}

before(async () => {
	dom = installDom();
	const invoke = (command: string) => {
		if (command === 'plugin:store|load') return Promise.resolve(1);
		if (command === 'plugin:store|get') return Promise.resolve([null, false]);
		if (command === 'plugin:store|set' || command === 'plugin:store|save') return Promise.resolve(null);
		if (command === 'plugin:path|resolve_directory') return Promise.resolve('/tmp');
		if (command === 'plugin:event|listen') return Promise.resolve(1);
		if (command === 'plugin:event|unlisten') return Promise.resolve(null);
		if (command === 'get_models_catalog' || command === 'get_available_models_catalog' || command === 'get_providers') {
			return Promise.resolve([]);
		}
		if (command === 'get_custom_providers') return Promise.resolve({ providers: {} });
		if (command === 'get_model_config') return Promise.resolve(null);
		return Promise.resolve(null);
	};
	const internals = { transformCallback: () => 0, unregisterCallback() {}, invoke };
	(dom.window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = internals;
	Object.defineProperty(globalThis, '__TAURI_INTERNALS__', {
		configurable: true,
		writable: true,
		value: internals
	});
	({ mount, flushSync, tick, unmount } = await import('svelte'));
	Composer = (await import('../src/lib/agent/components/Composer.svelte')).default;
	({ photoEditor } = await import('../src/lib/agent/photoEditor.svelte.ts'));
});

after(() => {
	photoEditor.close();
	dom.uninstall();
});

async function settle() {
	await tick();
	await Promise.resolve();
	await Promise.resolve();
	flushSync();
}

describe('ComposerText-02: pulizia dopo invio con testo nuovo in volo', () => {
	it('toglie il messaggio inviato e gli allegati partiti, tenendo il nuovo testo', async () => {
		photoEditor.close();
		const target = dom.document.createElement('div') as HTMLElement;
		dom.document.body.append(target);
		const { session, calls, prompts } = createSession();
		const composer = mount(Composer, {
			target,
			intro: false,
			props: { session, visible: true, onSlashCommand: () => true, onNewChat() {} }
		});
		try {
			flushSync();
			composer.reportImage('primo', 'shot.png', {
				type: 'image',
				data: 'AAAA',
				mimeType: 'image/png'
			});
			flushSync();
			const editable = target.querySelector('.composer-editable') as HTMLElement;
			assert.equal(editable.textContent, 'primo');

			editable.dispatchEvent(makeEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
			flushSync();
			assert.equal(calls.length, 1, 'il primo Invio parte davvero');
			assert.match(calls[0].message, /^primo/);
			assert.equal(calls[0].images.length, 1, 'la foto parte con il messaggio');

			// Il messaggio successivo viene scritto mentre il primo e' ancora in volo.
			editable.appendChild(dom.document.createTextNode(' secondo'));
			editable.dispatchEvent(makeEvent('input', { bubbles: true }));
			flushSync();

			prompts[0].resolve('sent');
			await settle();

			assert.equal(
				editable.textContent?.trim(),
				'secondo',
				'dopo la risposta resta solo il testo scritto durante l attesa'
			);
			assert.equal(
				target.querySelectorAll('.collection-toggle').length,
				0,
				'gli allegati inviati non restano nel composer'
			);

			// Un secondo Invio deve mandare solo il nuovo messaggio, senza la vecchia foto.
			editable.dispatchEvent(makeEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
			flushSync();
			assert.equal(calls.length, 2);
			assert.equal(calls[1].message, 'secondo');
			assert.equal(calls[1].images.length, 0);
			prompts[1].resolve('sent');
			await settle();
		} finally {
			await unmount(composer);
			target.remove();
			photoEditor.close();
		}
	});
});
