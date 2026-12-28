/**
 * R-MI-84: un `$effect` che chiama un'altra macchina non deve dipendere dal
 * registro delle chiamate in volo. Se `begin`/`end` lasciano tracciare le loro
 * letture, l'effetto si riattiva da solo fino a `effect_update_depth_exceeded`
 * e la finestra intera cade nella pagina «500».
 *
 * Qui servono le rune vere: lo shim di `pending-calls.test.ts` non ha effetti.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type * as Svelte from 'svelte';
import type * as SvelteClient from 'svelte/internal/client';
import type * as PendingCallsModule from '../src/lib/backend/pendingCalls.svelte.ts';

register('./svelte-client-loader.mjs', import.meta.url);

let flushSync: typeof Svelte.flushSync;
let client: typeof SvelteClient;
let pendingCalls: typeof PendingCallsModule.pendingCalls;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

before(async () => {
	// Il battito parte solo con una finestra: e' la lettura che chiudeva il ciclo.
	Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout } });
	// Import dinamici: devono passare dal loader registrato qui sopra.
	({ flushSync } = await import('svelte'));
	client = await import('svelte/internal/client');
	({ pendingCalls } = await import('../src/lib/backend/pendingCalls.svelte.ts'));
});

after(() => {
	if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
	else Reflect.deleteProperty(globalThis, 'window');
});

describe('Registro delle chiamate in volo dentro un effetto (R-MI-84)', () => {
	it('chi registra una chiamata non si riattiva da solo', () => {
		let runs = 0;
		const ids: number[] = [];
		const other = pendingCalls.begin('fx-other', 'git_state_snapshot');
		const stop = client.effect_root(() => {
			client.user_effect(() => {
				runs++;
				ids.push(pendingCalls.begin('fx-mac', 'file_watch_set'));
			});
		});
		try {
			flushSync();
			assert.equal(runs, 1);
			// Anche la fine di una chiamata altrui non lo riguarda.
			pendingCalls.end(other);
			flushSync();
			assert.equal(runs, 1);
		} finally {
			stop();
			for (const id of [other, ...ids]) pendingCalls.end(id);
		}
	});

	it('chi chiude una chiamata non segue le altre', () => {
		let runs = 0;
		const closing = pendingCalls.begin('fx-closing', 'git_state_snapshot');
		const other = pendingCalls.begin('fx-other', 'git_state_snapshot');
		const stop = client.effect_root(() => {
			client.user_effect(() => {
				runs++;
				pendingCalls.end(closing);
			});
		});
		try {
			flushSync();
			pendingCalls.end(other);
			flushSync();
			assert.equal(runs, 1);
		} finally {
			stop();
			pendingCalls.end(closing);
			pendingCalls.end(other);
		}
	});

	it('chi legge l attesa continua ad aggiornarsi', () => {
		const seen: number[] = [];
		const later = Date.now() + 60_000;
		const stop = client.effect_root(() => {
			client.user_effect(() => {
				seen.push(pendingCalls.waitingOn('fx-reader', later).count);
			});
		});
		try {
			flushSync();
			const id = pendingCalls.begin('fx-reader', 'git_state_snapshot');
			flushSync();
			pendingCalls.end(id);
			flushSync();
			assert.deepEqual(seen, [0, 1, 0]);
		} finally {
			stop();
		}
	});
});
