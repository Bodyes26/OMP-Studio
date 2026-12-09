import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionOpenItemsStore } from '../src/lib/stores/sessionOpenItems.ts';

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value)
	};
}

test('i tab di una sessione sopravvivono al riavvio', () => {
	const storage = memoryStorage();
	new SessionOpenItemsStore(storage).remember('s1', {
		openFiles: ['src/a.ts', 'README.md'],
		activeFile: 'README.md',
		previewFile: 'proto/card.html'
	});
	assert.deepEqual(new SessionOpenItemsStore(storage).get('s1'), {
		openFiles: ['src/a.ts', 'README.md'],
		activeFile: 'README.md',
		previewFile: 'proto/card.html'
	});
});

test('chiudere tutto cancella il ricordo della sessione', () => {
	const storage = memoryStorage();
	const store = new SessionOpenItemsStore(storage);
	store.remember('s1', { openFiles: ['a.ts'], activeFile: 'a.ts', previewFile: null });
	store.remember('s1', { openFiles: [], activeFile: null, previewFile: null });
	assert.equal(new SessionOpenItemsStore(storage).get('s1'), null);
});

test('oltre il limite si perde la sessione usata meno di recente', () => {
	const storage = memoryStorage();
	const store = new SessionOpenItemsStore(storage);
	for (let i = 0; i < 200; i++) store.remember(`s${i}`, { openFiles: ['a.ts'], activeFile: null, previewFile: null });
	// s0 riusata: la piu' vecchia diventa s1.
	store.remember('s0', { openFiles: ['b.ts'], activeFile: null, previewFile: null });
	store.remember('nuova', { openFiles: ['c.ts'], activeFile: null, previewFile: null });
	const reloaded = new SessionOpenItemsStore(storage);
	assert.deepEqual(reloaded.get('s0')?.openFiles, ['b.ts']);
	assert.equal(reloaded.get('s1'), null);
	assert.deepEqual(reloaded.get('nuova')?.openFiles, ['c.ts']);
});

test('uno storage illeggibile non blocca la ripresa', () => {
	const store = new SessionOpenItemsStore(memoryStorage({ 'omp-studio-session-open-items': '{rotto' }));
	assert.equal(store.get('s1'), null);
	store.remember('s1', { openFiles: [], activeFile: null, previewFile: 'p.html' });
	assert.equal(store.get('s1')?.previewFile, 'p.html');
});
