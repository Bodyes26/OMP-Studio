/**
 * FreeModels-03: la scheda Gratuiti scrive `models.yml` fuori dallo store
 * Modelli. Un salvataggio successivo della scheda Provider invia la mappa
 * stantia e cancella il provider appena collegato (con la sua chiave).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

type Call = { command: string; args: Record<string, unknown> };
const calls: Call[] = [];
const memory = new Map<string, string>();

type ProviderDef = {
	baseUrl: string;
	apiKey?: string;
	models: Array<{ id: string; name: string }>;
};

/** Stato finto dei file di omp: `models.yml` (custom providers) e `config.yml`. */
const backend = {
	providers: {
		old: {
			baseUrl: 'https://old.example/v1',
			apiKey: 'chiave-vecchia',
			models: [{ id: 'm1', name: 'Modello 1' }]
		}
	} as Record<string, ProviderDef>,
	config: {
		modelRoles: {},
		cycleOrder: [],
		disabledProviders: [],
		fallbackChains: {},
		modelRoleStorage: 'global'
	}
};

const win: Record<string, unknown> = {
	addEventListener() {},
	removeEventListener() {},
	dispatchEvent: () => true,
	setTimeout,
	clearTimeout,
	setInterval,
	clearInterval,
	localStorage: {
		getItem: (key: string) => memory.get(key) ?? null,
		setItem: (key: string, value: string) => void memory.set(key, value),
		removeItem: (key: string) => void memory.delete(key)
	},
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
	location: { href: 'http://localhost/' },
	document: {
		documentElement: { classList: { add() {}, remove() {} }, style: {} },
		addEventListener() {},
		removeEventListener() {},
		querySelector: () => null
	},
	__TAURI_INTERNALS__: {
		transformCallback: () => 0,
		invoke: async (command: string, args: Record<string, unknown> = {}) => {
			calls.push({ command, args });
			if (command === 'plugin:store|load') return 1;
			if (command === 'plugin:store|get') return [null, false];
			if (command === 'plugin:store|set' || command === 'plugin:store|save') return null;
			if (command === 'plugin:path|resolve_directory') return '/tmp';
			switch (command) {
				case 'get_model_config':
					return structuredClone(backend.config);
				case 'get_models_catalog':
				case 'get_available_models_catalog':
				case 'get_model_providers':
				case 'get_auth_accounts':
					return [];
				case 'get_custom_providers':
					return { providers: structuredClone(backend.providers) };
				case 'free_models_connect_provider': {
					// Il backend reale scrive il provider in `models.yml` e
					// aggiorna `models.json` senza passare dallo store Modelli.
					backend.providers.requesty = {
						baseUrl: 'https://requesty.example/v1',
						apiKey: 'chiave-nuova',
						models: [{ id: 'r1', name: 'Modello R' }]
					};
					return { settings: {}, managed: true, pool: [] };
				}
				case 'save_custom_providers': {
					const data = args.data as { providers: Record<string, ProviderDef> };
					// `save_custom_providers` riscrive `models.yml` con le sole
					// voci ricevute.
					backend.providers = structuredClone(data.providers);
					return null;
				}
				default:
					return null;
			}
		}
	}
};
Object.assign(globalThis, {
	window: win,
	localStorage: win.localStorage,
	document: win.document,
	matchMedia: win.matchMedia
});

const { modelSettingsStore } = await import('../src/lib/stores/modelSettings.svelte.ts');
const { freeModelsStore } = await import('../src/lib/freeModels/store.svelte.ts');

describe('FreeModels-03: salvataggio Modelli dopo un collegamento dalla scheda Gratuiti', () => {
	it('il salvataggio dei provider non cancella il provider appena collegato', async () => {
		await modelSettingsStore.loadAll();
		assert.ok(modelSettingsStore.customProviders.old, 'il provider esistente e caricato');

		// Scheda Gratuiti: l'utente collega Requesty con la sua chiave.
		await freeModelsStore.connectProvider('requesty', 'chiave-nuova');
		assert.ok(backend.providers.requesty, 'il backend ha scritto il provider in models.yml');
		assert.equal(calls.filter((call) => call.command === 'save_custom_providers').length, 0);

		// Scheda Provider: l'utente modifica un altro provider personalizzato e Salva.
		const old = modelSettingsStore.draftCustomProviders.old!;
		modelSettingsStore.setDraftCustomProvider('old', {...old, apiKey: 'chiave-aggiornata' });
		const saved = await modelSettingsStore.saveConfig();
		assert.equal(saved, true, 'il salvataggio deve riuscire');

		const payload = calls.filter((call) => call.command === 'save_custom_providers').at(-1);
		const sent = (payload?.args.data as { providers: Record<string, ProviderDef> } | undefined)?.providers ?? {};
		assert.ok(
			sent.requesty,
			'il payload di save_custom_providers deve contenere il provider collegato dalla scheda Gratuiti'
		);
		assert.ok(
			backend.providers.requesty,
			'dopo il salvataggio models.yml deve conservare il provider appena collegato'
		);
		assert.equal(backend.providers.old?.apiKey, 'chiave-aggiornata');
	});
});
