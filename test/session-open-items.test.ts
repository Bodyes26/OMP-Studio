import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	openItemsScope,
	SessionOpenItemsStore,
	SessionOpenItemsTracker,
	type OpenItemsView,
	type SessionOpenItems
} from '../src/lib/stores/sessionOpenItems.ts';

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value)
	};
}

const SCOPE = openItemsScope('local', 'main', '/progetti/uno');

function items(openFiles: string[], activeFile: string | null = null, previewFile: string | null = null): SessionOpenItems {
	return { openFiles, activeFile, previewFile, scope: SCOPE };
}

test('i tab di una sessione sopravvivono al riavvio', () => {
	const storage = memoryStorage();
	new SessionOpenItemsStore(storage).remember('s1', items(['src/a.ts', 'README.md'], 'README.md', 'proto/card.html'));
	assert.deepEqual(new SessionOpenItemsStore(storage).get('s1'), items(['src/a.ts', 'README.md'], 'README.md', 'proto/card.html'));
});

test('chiudere tutto cancella il ricordo della sessione', () => {
	const storage = memoryStorage();
	const store = new SessionOpenItemsStore(storage);
	store.remember('s1', items(['a.ts'], 'a.ts'));
	store.remember('s1', items([]));
	assert.equal(new SessionOpenItemsStore(storage).get('s1'), null);
});

test('oltre il limite si perde la sessione usata meno di recente, anche se solo letta (RV11-17)', () => {
	const storage = memoryStorage();
	const store = new SessionOpenItemsStore(storage);
	for (let i = 0; i < 200; i++) store.remember(`s${i}`, items(['a.ts']));
	// s0 ripresa (solo letta): la piu' vecchia diventa s1.
	assert.deepEqual(store.get('s0')?.openFiles, ['a.ts']);
	store.remember('nuova', items(['c.ts']));
	const reloaded = new SessionOpenItemsStore(storage);
	assert.deepEqual(reloaded.get('s0')?.openFiles, ['a.ts']);
	assert.equal(reloaded.get('s1'), null);
	assert.deepEqual(reloaded.get('nuova')?.openFiles, ['c.ts']);
});

test('uno storage illeggibile non blocca la ripresa', () => {
	const store = new SessionOpenItemsStore(memoryStorage({ 'omp-studio-session-open-items': '{rotto' }));
	assert.equal(store.get('s1'), null);
	store.remember('s1', items([], null, 'p.html'));
	assert.equal(store.get('s1')?.previewFile, 'p.html');
});

/** Corsia finta: tab e sessione cambiano come nell'app, il tracker osserva. */
function lane() {
	const store = new SessionOpenItemsStore(memoryStorage());
	const tracker = new SessionOpenItemsTracker(store);
	const view: OpenItemsView = {
		projectId: 'p',
		laneId: 'main',
		scope: SCOPE,
		sessionId: null,
		openFiles: [],
		activeFile: null,
		previewFile: null
	};
	return {
		store,
		tracker,
		set(change: Partial<OpenItemsView>) {
			Object.assign(view, change);
			tracker.observe({ ...view, openFiles: [...view.openFiles] });
		},
		/** Ripresa come in `+page.svelte`: legge, cambia sessione, riapre i tab salvati. */
		resume(sessionId: string) {
			const saved = store.get(sessionId);
			Object.assign(view, { sessionId });
			tracker.beginResume(view, sessionId, saved);
			const open = [...view.openFiles];
			for (const file of saved?.openFiles ?? []) if (!open.includes(file)) open.push(file);
			this.set({ openFiles: open, activeFile: saved?.activeFile ?? saved?.openFiles.at(-1) ?? view.activeFile });
		}
	};
}

test('riprendere una sessione non le somma i tab delle altre (RV11-13)', () => {
	const app = lane();
	app.set({ sessionId: 'B', openFiles: ['c.ts'], activeFile: 'c.ts' });
	app.set({ sessionId: 'A', openFiles: ['a.ts'], activeFile: 'a.ts' });
	app.resume('B');
	assert.deepEqual(app.store.get('B')?.openFiles, ['c.ts'], 'il ricordo di B resta il suo');
	// Dieci riprese alternate: nessuna crescita.
	for (let round = 0; round < 10; round++) {
		app.resume(round % 2 ? 'B' : 'A');
	}
	assert.deepEqual(app.store.get('B')?.openFiles, ['c.ts']);
	assert.deepEqual(app.store.get('A')?.openFiles, ['a.ts']);
});

test('un tab ereditato entra nel ricordo solo quando l utente lo attiva', () => {
	const app = lane();
	app.set({ sessionId: 'B', openFiles: ['c.ts'], activeFile: 'c.ts' });
	app.set({ sessionId: 'A', openFiles: ['a.ts', 'x.ts'], activeFile: 'a.ts' });
	app.resume('B');
	assert.deepEqual(app.store.get('B')?.openFiles, ['c.ts'], 'il tab attivo prima della ripresa non conta');
	app.set({ activeFile: 'x.ts' });
	assert.deepEqual(app.store.get('B')?.openFiles, ['x.ts', 'c.ts']);
	app.set({ openFiles: ['a.ts', 'c.ts'], activeFile: 'c.ts' });
	assert.deepEqual(app.store.get('B')?.openFiles, ['c.ts'], 'chiuso: esce');
	app.set({ activeFile: 'a.ts' });
	assert.deepEqual(app.store.get('B')?.openFiles, ['a.ts', 'c.ts']);
});

test('un cambio di tab prima che la sessione sia registrata non si perde (RV11-16)', () => {
	const app = lane();
	app.set({ openFiles: ['a.ts'], activeFile: 'a.ts' });
	assert.equal(app.store.get('s1'), null);
	app.set({ sessionId: 's1' });
	assert.deepEqual(app.store.get('s1')?.openFiles, ['a.ts']);
});

test('una nuova chat con gli stessi tab non li prende alla sessione lasciata', () => {
	const app = lane();
	app.set({ sessionId: 'A', openFiles: ['a.ts'], activeFile: 'a.ts' });
	app.set({ sessionId: 'nuova' });
	assert.equal(app.store.get('nuova'), null);
	assert.deepEqual(app.store.get('A')?.openFiles, ['a.ts']);
});

test('il ricordo porta macchina, corsia e cartella in cui valgono i percorsi (RV11-15)', () => {
	const app = lane();
	app.set({ sessionId: 'A', openFiles: ['a.ts'], activeFile: 'a.ts' });
	assert.equal(app.store.get('A')?.scope, SCOPE);
	assert.notEqual(openItemsScope('local', 'corsia-1', '/progetti/uno-corsia'), SCOPE);
	assert.notEqual(openItemsScope('pc', 'main', '/progetti/uno'), SCOPE);
});

test('la firma e per corsia: tornare su una corsia gia vista non riscrive lo storage', () => {
	const writes: string[] = [];
	const storage = {
		getItem: (_key: string) => null,
		setItem: (_key: string, value: string) => void writes.push(value)
	};
	const tracker = new SessionOpenItemsTracker(new SessionOpenItemsStore(storage));
	const base: OpenItemsView = {
		projectId: 'p',
		laneId: 'main',
		scope: SCOPE,
		sessionId: 's1',
		openFiles: ['a.ts'],
		activeFile: 'a.ts',
		previewFile: null
	};
	const otherLane: OpenItemsView = { ...base, laneId: 'altra', sessionId: 's2', openFiles: ['b.ts'], activeFile: 'b.ts' };
	tracker.observe({ ...base });
	tracker.observe({ ...otherLane });
	const afterFirstRound = writes.length;
	// Stessi contenuti, corsie alternate: nessuna riscrittura, perche' la
	// firma salvata e' quella della corsia e non quella dell'ultima vista.
	tracker.observe({ ...base });
	tracker.observe({ ...otherLane });
	assert.equal(writes.length, afterFirstRound, 'un cambio di corsia senza modifiche non riscrive lo storage');
	assert.ok(afterFirstRound > 0, 'il primo giro scrive');
});
