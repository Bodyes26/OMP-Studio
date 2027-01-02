/** Ruoli e provider salvati subito: coda di scritture, «Annulla», ripristino su errore. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

type Config = {
	modelRoles: Record<string, string>;
	projectModelRoles?: Record<string, string>;
	cycleOrder: string[];
	disabledProviders: string[];
	fallbackChains: Record<string, string[]>;
	modelRoleStorage: string;
	[key: string]: unknown;
};

const saved: Config[] = [];
let failSaves = 0;
let backend: Config = {
	modelRoles: { default: 'anthropic/a', plan: 'anthropic/b' },
	cycleOrder: [],
	disabledProviders: [],
	fallbackChains: {},
	modelRoleStorage: 'global'
};

const memory = new Map<string, string>();
const win: Record<string, unknown> = {
	addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
	setTimeout, clearTimeout, setInterval, clearInterval,
	localStorage: {
		getItem: (key: string) => memory.get(key) ?? null,
		setItem: (key: string, value: string) => void memory.set(key, value),
		removeItem: (key: string) => void memory.delete(key)
	},
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
	location: { href: 'http://localhost/' },
	document: { documentElement: { classList: { add() {}, remove() {} }, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
	__TAURI_INTERNALS__: {
		transformCallback: () => 0,
		invoke: async (command: string, args: Record<string, unknown> = {}) => {
			if (command === 'plugin:store|load') return 1;
			if (command === 'plugin:store|get') return [null, false];
			if (command === 'plugin:store|set' || command === 'plugin:store|save') return null;
			if (command === 'plugin:path|resolve_directory') return '/tmp';
			if (command === 'get_model_config') return structuredClone(backend);
			if (command === 'get_models_catalog' || command === 'get_available_models_catalog') {
				return [
					{ id: 'a', name: 'Alfa', provider: 'anthropic', selector: 'anthropic/a', kind: 'chat', isCustom: false },
					{ id: 'b', name: 'Beta', provider: 'anthropic', selector: 'anthropic/b', kind: 'chat', isCustom: false }
				];
			}
			if (command === 'get_custom_providers') return { providers: {} };
			if (command === 'get_model_providers' || command === 'get_auth_accounts') return [];
			if (command === 'save_model_config') {
				if (failSaves > 0) {
					failSaves--;
					throw new Error('disco pieno');
				}
				backend = structuredClone(args.config as Config);
				saved.push(backend);
				return null;
			}
			return null;
		}
	}
};
Object.assign(globalThis, { window: win, localStorage: win.localStorage, document: win.document, matchMedia: win.matchMedia });

const { modelSettingsStore: store } = await import('../src/lib/stores/modelSettings.svelte.ts');
const { noticeDeck } = await import('../src/lib/ui/notices.svelte.ts');

const flush = () => store.applyNow(null, () => {});
const undoAction = () => {
	const entry = [...noticeDeck.entries].reverse().find((notice) => notice.actions?.length);
	assert.ok(entry, 'deve esserci un avviso con Annulla');
	return entry.actions![0];
};

describe('ModelSettings: applyNow', () => {
	it('accoda le scritture e ognuna parte dalla configurazione appena riletta', async () => {
		await store.loadAll();
		const before = saved.length;
		const first = store.applyNow('Primo', () => store.setRoleModel('default', 'anthropic/b', 'high'));
		const second = store.applyNow('Secondo', () => store.setRoleModel('plan', 'anthropic/a', 'auto'));
		assert.equal(await first, true);
		assert.equal(await second, true);
		assert.equal(saved.length, before + 2);
		assert.equal(saved.at(-1)!.modelRoles.default, 'anthropic/b:high');
		assert.equal(saved.at(-1)!.modelRoles.plan, 'anthropic/a');
	});

	it('«Annulla» riporta la configurazione di prima e lo scrive', async () => {
		const original = structuredClone(backend);
		await store.applyNow('Modifica', () => store.setRoleModel('default', 'anthropic/a', 'low'));
		assert.notDeepEqual(store.draftConfig!.modelRoles, original.modelRoles);
		await undoAction().run();
		await flush();
		assert.deepEqual(backend.modelRoles, original.modelRoles);
		assert.deepEqual(store.draftConfig!.modelRoles, original.modelRoles);
	});

	it('se il salvataggio fallisce torna il valore di prima e non lascia Annulla', async () => {
		const original = structuredClone(store.draftConfig);
		failSaves = 1;
		const ok = await store.applyNow('Non passa', () => store.setRoleModel('default', 'anthropic/b', 'max'));
		assert.equal(ok, false);
		assert.deepEqual(store.draftConfig, original);
		assert.equal(noticeDeck.entries.some((notice) => notice.actions?.some((action) => action.label === 'Annulla')), false);
	});
});
