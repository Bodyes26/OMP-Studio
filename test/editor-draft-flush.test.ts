/**
 * PERF-020: l'uscita da menu/tray deve poter scrivere il testo in sospeso
 * dell'editor aperto prima di salvare le code.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';

describe('flushEditorDrafts', () => {
	it('esegue i flush registrati, anche se uno si deregistra durante il giro', () => {
		const calls: string[] = [];
		let unregisterSecond: (() => void) | null = null;
		const unregisterFirst = taskStore.registerEditorDraftFlush(() => {
			calls.push('primo');
			unregisterSecond?.();
		});
		unregisterSecond = taskStore.registerEditorDraftFlush(() => calls.push('secondo'));
		taskStore.flushEditorDrafts();
		assert.deepEqual(calls, ['primo', 'secondo']);
		taskStore.flushEditorDrafts();
		assert.deepEqual(calls, ['primo', 'secondo', 'primo']);
		unregisterFirst();
		taskStore.flushEditorDrafts();
		assert.deepEqual(calls, ['primo', 'secondo', 'primo']);
	});
});
