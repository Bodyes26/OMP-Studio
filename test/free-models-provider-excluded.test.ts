/** «Usa i modelli gratuiti di X»: lo store scrive la scelta e la legge per id di omp. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

let excludedProviders: string[] = [];
let fail = false;

Object.assign(globalThis, {
	window: {
		addEventListener() {},
		removeEventListener() {},
		localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
		__TAURI_INTERNALS__: {
			transformCallback: () => 0,
			invoke: async (command: string, args: { provider: string; excluded: boolean }) => {
				if (command !== 'free_models_set_provider_excluded') return null;
				if (fail) throw new Error('disco pieno');
				excludedProviders = excludedProviders.filter((item) => item !== args.provider);
				if (args.excluded) excludedProviders.push(args.provider);
				return { managed: false, settings: { excludedProviders: [...excludedProviders] } };
			}
		}
	}
});

const { freeModelsStore } = await import('../src/lib/freeModels/store.svelte.ts');

describe('provider esclusi dai gratuiti', () => {
	it('escludere e includere valgono solo per quel provider', async () => {
		freeModelsStore.view = { managed: false, settings: { excludedProviders: [] } } as never;
		await freeModelsStore.setProviderExcluded('openrouter', true);
		await freeModelsStore.setProviderExcluded('kilo', true);
		await freeModelsStore.setProviderExcluded('openrouter', false);
		assert.equal(freeModelsStore.isProviderExcluded('openrouter'), false);
		assert.equal(freeModelsStore.isProviderExcluded('kilo'), true);
	});

	it('un rifiuto del backend lascia l\'errore leggibile', async () => {
		fail = true;
		assert.equal(await freeModelsStore.setProviderExcluded('kilo', false), null);
		assert.match(freeModelsStore.error ?? '', /disco pieno/);
	});
});
