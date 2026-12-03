/**
 * TM-2/TM-3 (R-MI-83, R-MI-84, D-TM1, D-TM3): il registro delle chiamate in
 * volo e le intestazioni che il collegamento riceve.
 *
 * Il registro conta solo i gesti oltre la soglia, non le chiamate di fondo, e
 * dimentica una chiamata anche quando fallisce (`end` sta nel `finally` di
 * `ipc.invoke`). Le intestazioni si provano pure: priorita' solo per il fondo,
 * scadenza breve solo per le letture.
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pendingCalls, PENDING_VISIBLE_AFTER_MS } from '../src/lib/backend/pendingCalls.svelte.ts';
import { invoke, linkHeaderPlan, updateLinkedMachines, READ_DEADLINE_MS } from '../src/lib/backend/ipc.ts';

const T0 = 1_000_000;

describe('Registro delle chiamate in volo (TM-3)', () => {
	beforeEach((t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
	});

	afterEach((t) => {
		t.mock.timers.reset();
	});

	it('un gesto conta solo dopo 400 ms', (t) => {
		const id = pendingCalls.begin('tm-threshold', 'git_upstream_status', false);
		try {
			assert.equal(pendingCalls.waitingOn('tm-threshold').count, 0);
			t.mock.timers.tick(PENDING_VISIBLE_AFTER_MS - 1);
			assert.equal(pendingCalls.waitingOn('tm-threshold').count, 0, 'sotto la soglia non si vede');
			t.mock.timers.tick(2);
			const wait = pendingCalls.waitingOn('tm-threshold');
			assert.equal(wait.count, 1);
			assert.equal(wait.oldestCommand, 'git_upstream_status');
			assert.equal(wait.oldestStartedAt, T0);
		} finally {
			pendingCalls.end(id);
		}
	});

	it('le chiamate di fondo non contano come attesa dell utente', (t) => {
		const id = pendingCalls.begin('tm-background', 'usage_snapshot', true);
		try {
			t.mock.timers.tick(10_000);
			assert.equal(pendingCalls.waitingOn('tm-background').count, 0);
			assert.equal(pendingCalls.hasGestures(), false);
		} finally {
			pendingCalls.end(id);
		}
	});

	it('la chiamata si dimentica anche quando fallisce', (t) => {
		const id = pendingCalls.begin('tm-error', 'copy_sync_heads', false);
		t.mock.timers.tick(1_000);
		assert.equal(pendingCalls.waitingOn('tm-error').count, 1);
		pendingCalls.end(id);
		assert.equal(pendingCalls.waitingOn('tm-error').count, 0);
		// Un secondo `end` (difesa dal doppio esito) non fa danni.
		pendingCalls.end(id);
		assert.equal(pendingCalls.waitingOn('tm-error').count, 0);
	});

	it('la piu vecchia resta la piu vecchia quando la prima finisce', (t) => {
		const first = pendingCalls.begin('tm-oldest', 'git_upstream_status', false);
		try {
			t.mock.timers.tick(500);
			const second = pendingCalls.begin('tm-oldest', 'usage_snapshot', false);
			try {
				t.mock.timers.tick(600);
				let wait = pendingCalls.waitingOn('tm-oldest');
				assert.equal(wait.count, 2);
				assert.equal(wait.oldestCommand, 'git_upstream_status');
				assert.equal(wait.oldestStartedAt, T0);

				pendingCalls.end(first);
				wait = pendingCalls.waitingOn('tm-oldest');
				assert.equal(wait.count, 1);
				assert.equal(wait.oldestCommand, 'usage_snapshot');
				assert.equal(wait.oldestStartedAt, T0 + 500);
			} finally {
				pendingCalls.end(second);
			}
		} finally {
			pendingCalls.end(first);
		}
	});

	it('una chiamata instradata fallita non resta nel registro', async () => {
		const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
		Object.defineProperty(globalThis, 'window', {
			configurable: true,
			value: {
				__TAURI_INTERNALS__: {
					invoke: async () => { throw 'link_not_responding'; }
				}
			}
		});
		updateLinkedMachines([{ id: 'tm-failed', name: 'PC', online: true, compatible: true }]);
		try {
			await assert.rejects(
				invoke('git_upstream_status', { projectPath: '/lavoro' }, { machine: 'tm-failed' }),
				(error: unknown) => error === 'link_not_responding'
			);
			// L'`end` sta nel `finally` di `ipc.invoke`: nessuna attesa appesa.
			assert.equal(pendingCalls.waitingOn('tm-failed', Date.now() + 60_000).count, 0);
		} finally {
			if (original) Object.defineProperty(globalThis, 'window', original);
			else Reflect.deleteProperty(globalThis, 'window');
		}
	});

	it('le macchine si contano separatamente', (t) => {
		const mac = pendingCalls.begin('tm-machine-a', 'git_upstream_status', false);
		try {
			t.mock.timers.tick(1_000);
			assert.equal(pendingCalls.waitingOn('tm-machine-b').count, 0);
			const waits = pendingCalls.waitingMachines();
			assert.deepEqual(waits.map((wait) => wait.machine), ['tm-machine-a']);
		} finally {
			pendingCalls.end(mac);
		}
	});
});

describe('Intestazioni delle chiamate instradate (TM-2, TM-11)', () => {
	it('le letture hanno la scadenza breve, i gesti nessuna priorita', () => {
		assert.deepEqual(linkHeaderPlan('git_upstream_status'), {
			priority: null,
			deadlineMs: READ_DEADLINE_MS
		});
		assert.equal(READ_DEADLINE_MS, 15_000);
	});

	it('le chiamate di fondo dichiarano la priorita bassa', () => {
		assert.deepEqual(linkHeaderPlan('git_upstream_status', true), {
			priority: 'background',
			deadlineMs: READ_DEADLINE_MS
		});
		// `copy_sync` non e' una lettura: nessuna scadenza breve, solo la priorita'.
		assert.deepEqual(linkHeaderPlan('copy_sync', true), {
			priority: 'background',
			deadlineMs: null
		});
		assert.deepEqual(linkHeaderPlan('copy_sync'), {
			priority: null,
			deadlineMs: null
		});
	});
});
