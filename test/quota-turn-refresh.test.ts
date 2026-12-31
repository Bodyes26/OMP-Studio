/**
 * Fine di un turno durante una lettura di quota (PF-Q2, review new1).
 *
 * Un turno che finisce mentre una lettura ordinaria e' in volo non puo'
 * essere «risposto» da quella lettura, che e' precedente al turno: deve seguire
 * un solo giro che invalida la cache del backend, e il dato finale e' quello
 * nuovo. Il backend e' finto (`__TAURI_INTERNALS__`): le risposte si
 * consegnano a mano, il tempo e' finto.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

type Call = { cmd: string; args: Record<string, unknown>; resolve: (value: unknown) => void };
const usageCalls: Call[] = [];

Object.assign(globalThis, {
	window: globalThis,
	addEventListener: () => {},
	removeEventListener: () => {},
	__TAURI_INTERNALS__: {
		transformCallback: () => 0,
		unregisterCallback: () => {},
		invoke(cmd: string, args: Record<string, unknown>): Promise<unknown> {
			if (cmd === 'usage_snapshot') {
				const { promise, resolve } = Promise.withResolvers<unknown>();
				usageCalls.push({ cmd, args, resolve });
				return promise;
			}
			if (cmd === 'provider_hosts') return Promise.resolve([]);
			if (cmd === 'usage_reset_list') return Promise.resolve(null);
			return Promise.resolve(undefined);
		}
	}
});

// Import dinamico per necessita': il compilatore delle rune e l'ambiente
// Tauri finto vanno installati prima del modulo dello store.
const { quotaStore } = await import('../src/lib/stores/quota.svelte.ts');

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(predicate: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (predicate()) return;
		await flush();
	}
	assert.ok(predicate(), label);
}

test('un turno finito durante una lettura produce un solo giro che invalida', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	try {
		const ordinary = quotaStore.refresh(false, false);
		await until(() => usageCalls.length === 1, 'la lettura ordinaria deve partire');
		assert.notEqual(usageCalls[0].args.invalidate, true);

		// Due chat finiscono mentre la lettura e' in volo: un solo giro in coda.
		void quotaStore.refreshAfterTurn();
		void quotaStore.refreshAfterTurn();

		usageCalls[0].resolve({ raw_json: { reports: [], marker: 'prima del turno' } });
		await ordinary;
		await flush();

		t.mock.timers.tick(10_000);
		await until(() => usageCalls.length === 2, 'il giro sporco deve partire');
		assert.equal(usageCalls[1].args.invalidate, true, 'il giro in coda scarta la cache del backend');

		usageCalls[1].resolve({ raw_json: { reports: [], marker: 'dopo il turno' } });
		await until(() => quotaStore.rawJson?.marker === 'dopo il turno', 'vince il dato nuovo');

		t.mock.timers.tick(60_000);
		await flush();
		assert.equal(usageCalls.length, 2, 'nessun giro in piu per la seconda chat finita');
	} finally {
		t.mock.timers.reset();
	}
});

test('una lettura appena arrivata si riusa, ma non per un gesto forzato o un turno finito', async () => {
	const before = usageCalls.length;
	await quotaStore.refresh(false);
	assert.equal(usageCalls.length, before);

	for (const read of [() => quotaStore.refresh(true), () => quotaStore.refreshAfterTurn()]) {
		const expected = usageCalls.length + 1;
		const pending = read();
		await until(() => usageCalls.length === expected, 'la lettura deve partire');
		usageCalls[expected - 1].resolve({ raw_json: { reports: [] } });
		await pending;
	}
});
