/**
 * LOC-001: il selettore dell'intelligenza locale esiste solo su dispositivi
 * compatibili, mostra i tre modi, salva la scelta e segnala gli errori.
 */
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { register, registerHooks } from 'node:module';
import { installDom, makeEvent } from './mini-dom.mjs';

register('./svelte-client-loader.mjs', import.meta.url);

// Lo store reale vive fuori da questa UI: qui basta un finto reattivo con lo
// stesso contratto (available, mode, refresh, setMode).
registerHooks({
	resolve(specifier, context, nextResolve) {
		// Node risolve l'init delle operazioni DOM alla variante server (no-op):
		// sul mini-DOM serve quella browser, altrimenti Svelte non trova i nodi.
		if (specifier === 'svelte/internal/init-operations') {
			return {
				url: new URL('../node_modules/svelte/src/internal/init-operations.js', import.meta.url).href,
				shortCircuit: true
			};
		}
		if (
			specifier === '#lib/stores/localIntelligence.svelte.ts' &&
			context.parentURL?.includes('LocalIntelligenceSettings.svelte')
		) {
			const stub = [
				'export const localIntelligence = {',
				'  get available() { return globalThis.__localIntelligenceFake.target.available; },',
				'  get mode() { return globalThis.__localIntelligenceFake.target.mode; },',
				'  refresh() { return globalThis.__localIntelligenceFake.target.refresh(); },',
				'  setMode(mode) { return globalThis.__localIntelligenceFake.target.setMode(mode); }',
				'};'
			].join('\n');
			return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
		}
		return nextResolve(specifier, context);
	}
});

let dom: ReturnType<typeof installDom>;
let mount: typeof import('svelte').mount;
let unmount: typeof import('svelte').unmount;
let flushSync: typeof import('svelte').flushSync;
let state: typeof import('svelte/internal/client').state;
let get: typeof import('svelte/internal/client').get;
let set: typeof import('svelte/internal/client').set;
let Component: any;
let m: typeof import('../src/lib/paraglide/messages.js').m;

type Fake = ReturnType<typeof makeFake>;

function makeFake(initial: { available?: boolean; mode?: 'omp' | 'auto' | 'local'; reject?: boolean } = {}) {
	const available = state(initial.available ?? true);
	const mode = state<'omp' | 'auto' | 'local'>(initial.mode ?? 'omp');
	const counts = { refresh: 0, setMode: [] as string[] };
	let reject = initial.reject ?? false;
	let pending: Promise<void> | null = null;
	return {
		counts,
		whenSaved: async () => {
			await pending?.catch(() => {});
			// Un giro di microtask chiude il finally del gestore del componente.
			await Promise.resolve();
		},
		setReject(value: boolean) {
			reject = value;
		},
		setAvailable(value: boolean) {
			set(available, value, true);
		},
		target: {
			get available() {
				return get(available);
			},
			get mode() {
				return get(mode);
			},
			async refresh() {
				counts.refresh++;
			},
			setMode(next: 'omp' | 'auto' | 'local') {
				counts.setMode.push(next);
				pending = (async () => {
					if (reject) throw new Error('salvataggio rifiutato');
					set(mode, next, true);
				})();
				return pending;
			}
		}
	};
}

function installFake(fake: Fake) {
	(globalThis as any).__localIntelligenceFake = fake;
}

function mountComponent() {
	const target = dom.document.createElement('div');
	dom.document.body.append(target);
	const instance = mount(Component, { target });
	flushSync();
	return { target, instance };
}

function radioButtons(target: HTMLElement): any[] {
	return [...target.querySelectorAll('button[role="radio"]')];
}

before(async () => {
	dom = installDom();
	// Svelte consulta customElements per gli attributi dei componenti.
	Object.defineProperty(globalThis, 'customElements', {
		configurable: true,
		value: { get: () => undefined }
	});
	({ mount, unmount, flushSync } = await import('svelte'));
	({ state, get, set } = await import('svelte/internal/client'));
	({ m } = await import('../src/lib/paraglide/messages.js'));
	Component = (await import('../src/lib/components/settings/LocalIntelligenceSettings.svelte')).default;
});

after(() => {
	dom?.uninstall();
	delete (globalThis as any).__localIntelligenceFake;
});

let current: ReturnType<typeof mountComponent> | null = null;

beforeEach(() => {
	current = null;
});

afterEach(() => {
	if (current) {
		void unmount(current.instance);
		current.target.remove();
		current = null;
	}
});

describe('Impostazioni intelligenza locale (LOC-001)', () => {
	it('non mostra il selettore dove il dispositivo locale non è disponibile', () => {
		installFake(makeFake({ available: false }));
		current = mountComponent();
		assert.equal(radioButtons(current.target).length, 0);
		assert.equal(current.target.textContent.includes(m.stg_assistant_apple()), false);
	});

	it('legge la disponibilità all\'apertura e mostra il selettore quando arriva', () => {
		const fake = makeFake({ available: false });
		installFake(fake);
		current = mountComponent();
		assert.equal(fake.counts.refresh, 1);
		fake.setAvailable(true);
		flushSync();
		assert.equal(radioButtons(current.target).length, 3);
		assert.match(current.target.textContent, new RegExp(m.stg_assistant_apple()));
	});

	it('espone i tre modi, quello attivo selezionato e la descrizione della scelta', () => {
		installFake(makeFake({ mode: 'omp' }));
		current = mountComponent();
		const radios = radioButtons(current.target);
		assert.deepEqual(
			radios.map((button) => button.textContent.trim()),
			[m.stg_assistant_apple_omp(), m.stg_assistant_apple_auto(), m.stg_assistant_apple_local()]
		);
		assert.deepEqual(
			radios.map((button) => button.getAttribute('aria-checked')),
			['true', 'false', 'false']
		);
		assert.ok(current.target.textContent.includes(m.stg_assistant_apple_omp_detail()));
		assert.ok(current.target.textContent.includes(m.stg_assistant_apple_scope()));
	});

	it('salva il modo scelto e aggiorna selezione e descrizione', async () => {
		const fake = makeFake({ mode: 'omp' });
		installFake(fake);
		current = mountComponent();
		radioButtons(current.target)[1].dispatchEvent(makeEvent('click', { bubbles: true }));
		flushSync();
		await fake.whenSaved();
		flushSync();
		assert.deepEqual(fake.counts.setMode, ['auto']);
		assert.deepEqual(
			radioButtons(current.target).map((button) => button.getAttribute('aria-checked')),
			['false', 'true', 'false']
		);
		assert.ok(current.target.textContent.includes(m.stg_assistant_apple_auto_detail()));
	});

	it('segnala l\'errore di salvataggio e conserva il modo precedente', async () => {
		const fake = makeFake({ mode: 'omp' });
		installFake(fake);
		current = mountComponent();
		fake.setReject(true);
		radioButtons(current.target)[2].dispatchEvent(makeEvent('click', { bubbles: true }));
		flushSync();
		await fake.whenSaved();
		flushSync();
		assert.deepEqual(fake.counts.setMode, ['local']);
		const alert = current.target.querySelector('[role="alert"]');
		assert.ok(alert);
		assert.equal(alert.textContent.trim(), m.settings_local_intelligence_save_error());
		assert.deepEqual(
			radioButtons(current.target).map((button) => button.getAttribute('aria-checked')),
			['true', 'false', 'false']
		);
	});

	it('con una scelta salvata senza modello del Mac lascia tornare a Solo omp', async () => {
		const fake = makeFake({ available: false, mode: 'local' });
		installFake(fake);
		current = mountComponent();
		// La risposta di sistema arriva dopo un giro di microtask.
		await new Promise((resolve) => setImmediate(resolve));
		flushSync();
		assert.ok(current.target.textContent.includes(m.stg_assistant_apple_unavailable()));
		assert.deepEqual(
			radioButtons(current.target).map((button) => Boolean(button.disabled)),
			[false, true, true]
		);
		radioButtons(current.target)[0].dispatchEvent(makeEvent('click', { bubbles: true }));
		flushSync();
		await fake.whenSaved();
		assert.deepEqual(fake.counts.setMode, ['omp']);
	});
});
