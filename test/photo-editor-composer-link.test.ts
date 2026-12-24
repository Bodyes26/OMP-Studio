/**
 * Riproduzione PhotoCapture-02: il testo del composer non arriva mai
 * all'editor foto, quindi la legenda non evidenzia i punti richiamati nel
 * testo (ne' con @foto ne' con "punto 1").
 *
 * Monta i componenti veri Composer + PhotoEditor con il controller vero:
 * si scrive nel contenteditable del composer e si attende il segno `.pe-ref-mark`
 * nella legenda del punto.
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
let PhotoEditor: any;
let photoEditor: any;

function createSession() {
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
		prompt: async () => 'sent',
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
	return new Proxy(base, {
		get(target, prop) {
			if (prop in target) return target[prop as string];
			return prop === 'then' ? undefined : undefined;
		}
	});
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
	PhotoEditor = (await import('../src/lib/agent/components/PhotoEditor.svelte')).default;
	({ photoEditor } = await import('../src/lib/agent/photoEditor.svelte.ts'));
});

after(() => {
	photoEditor.close();
	dom.uninstall();
});

describe('PhotoCapture-02: il composer sincronizza il testo con l\'editor foto', () => {
	it('scrivere "punto 1" nel composer evidenzia il punto 1 in legenda', async () => {
		photoEditor.close();
		const composerTarget = dom.document.createElement('div') as HTMLElement;
		const photoTarget = dom.document.createElement('div') as HTMLElement;
		dom.document.body.append(composerTarget, photoTarget);
		const session = createSession();
		const composer = mount(Composer, {
			target: composerTarget,
			intro: false,
			props: { session, visible: true, onSlashCommand: () => true, onNewChat() {} }
		});
		let photoComp: unknown = null;
		try {
			flushSync();

			const attachment = {
				id: 'img-1',
				kind: 'image' as const,
				name: 'schermata.png',
				size: 10,
				url: 'data:image/png;base64,AAAA',
				mimeType: 'image/png',
				base64: 'AAAA',
				tokens: 100
			};
			await photoEditor.editPhoto(attachment, () => {}, () => {});
			const point = photoEditor.addAnnotation('point', { x: 0.5, y: 0.5 });
			assert.ok(point, 'il punto va creato nella sessione foto');
			photoComp = mount(PhotoEditor, { target: photoTarget, intro: false, props: {} });
			flushSync();
			assert.equal(
				photoTarget.querySelectorAll('.pe-legend-main').length,
				1,
				'la legenda mostra il punto creato'
			);
			assert.equal(
				photoTarget.querySelectorAll('.pe-ref-mark').length,
				0,
				'prima del testo nessun punto e\' richiamato'
			);

			const editable = composerTarget.querySelector('.composer-editable') as HTMLElement;
			assert.ok(editable, 'il composer deve avere l\'editor contenteditable');
			editable.appendChild(dom.document.createTextNode('punto 1'));
			editable.dispatchEvent(makeEvent('input', { bubbles: true }));
			flushSync();
			await tick();
			flushSync();

			assert.equal(
				photoTarget.querySelectorAll('.pe-ref-mark').length,
				1,
				`la legenda deve evidenziare il punto 1 citato nel testo del composer (composerText=${JSON.stringify(photoEditor.composerText)})`
			);
		} finally {
			await unmount(composer);
			if (photoComp) await unmount(photoComp as never);
			composerTarget.remove();
			photoTarget.remove();
			photoEditor.close();
		}
	});
});
