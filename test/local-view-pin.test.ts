import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	LocalViewPinStore,
	isKnownRemoteOrigin,
	localViewPinKey,
	pendingSurfaceFromEvent,
	type LanePinState
} from '../src/lib/agent/localViewPin.ts';
import { LaneSurfaceManager } from '../src/lib/agent/laneSurfaces.ts';

const MAC = 'mac-1';
const LOCAL = 'local';

function pinStore() {
	return new LocalViewPinStore({} as Record<string, LanePinState>, LOCAL);
}

function preview(id: string, title: string, file = `proto/${id}.html`) {
	return pendingSurfaceFromEvent(
		'preview',
		{
			id,
			title,
			file_path: file,
			cwd: '/dev/app',
			session_id: 'sess-1',
			lane_id: 'main',
			project_id: 'p1'
		},
		MAC,
		1000
	);
}

test('R-MI-96: la fissa vale per corsia e finestra, non per un altra corsia', () => {
	const store = pinStore();
	store.pin('proj', 'main');
	assert.equal(store.isPinned('proj', 'main'), true);
	assert.equal(store.isPinned('proj', 'altra'), false);
	// Cambiare ramo/corsia non scioglie la fissa di quella lasciata.
	store.pin('proj', 'altra');
	store.unpin('proj', 'altra');
	assert.equal(store.isPinned('proj', 'main'), true);
	assert.equal(localViewPinKey('Proj', 'MAIN'), localViewPinKey('proj', 'main'));
});

test('R-MI-96: senza fissa gli eventi non entrano nella linguetta', () => {
	const store = pinStore();
	assert.equal(store.enqueue('proj', 'main', preview('a', 'Prima')), null);
	assert.deepEqual(store.pending('proj', 'main'), []);
});

test('R-MI-96: due arrivi mentre la colonna e fissa danno ultima anteprima e conteggio', () => {
	const store = pinStore();
	store.pin('proj', 'main');
	store.enqueue('proj', 'main', preview('a', 'Prima'));
	store.enqueue('proj', 'main', preview('b', 'Seconda'));
	assert.equal(store.pending('proj', 'main').length, 2);
	assert.equal(store.latest('proj', 'main')?.title, 'Seconda');
	// Lo stesso evento ripetuto non raddoppia il conteggio.
	store.enqueue('proj', 'main', preview('b', 'Seconda'));
	assert.equal(store.pending('proj', 'main').length, 2);
	// Stesso id da un'altra macchina e un evento diverso.
	store.enqueue('proj', 'main', pendingSurfaceFromEvent('preview', { id: 'b', title: 'Seconda' }, 'pc-2'));
	assert.equal(store.pending('proj', 'main').length, 3);
});

test('R-MI-96: apertura singola senza sblocco, la colonna resta fissa', () => {
	const store = pinStore();
	store.pin('proj', 'main');
	const first = store.enqueue('proj', 'main', preview('a', 'Prima'));
	const second = store.enqueue('proj', 'main', preview('b', 'Seconda'));
	assert.ok(first && second);
	const opened = store.openOne('proj', 'main', first.key);
	assert.equal(opened?.title, 'Prima');
	assert.equal(store.isPinned('proj', 'main'), true);
	assert.deepEqual(store.pending('proj', 'main').map((item) => item.title), ['Seconda']);
	// Un nuovo arrivo dopo l'apertura singola torna nella linguetta.
	store.enqueue('proj', 'main', preview('c', 'Terza'));
	assert.deepEqual(store.pending('proj', 'main').map((item) => item.title), ['Seconda', 'Terza']);
});

test('R-MI-96: ripresa automatica esplicita sblocca e apre l ultima', () => {
	const store = pinStore();
	store.pin('proj', 'main');
	store.enqueue('proj', 'main', preview('a', 'Prima'));
	store.enqueue('proj', 'main', preview('b', 'Seconda'));
	const opened = store.resume('proj', 'main');
	assert.equal(opened?.title, 'Seconda');
	assert.equal(store.isPinned('proj', 'main'), false);
	assert.deepEqual(store.pending('proj', 'main'), []);
});

test('R-MI-96: sblocco semplice scarta le anteprime in attesa', () => {
	const store = pinStore();
	store.pin('proj', 'main');
	store.enqueue('proj', 'main', preview('a', 'Prima'));
	store.unpin('proj', 'main');
	assert.equal(store.isPinned('proj', 'main'), false);
	assert.deepEqual(store.pending('proj', 'main'), []);
});

test('R-MI-96: l origine e nota solo se arriva da una macchina diversa da questa', () => {
	assert.equal(isKnownRemoteOrigin(MAC, LOCAL), true);
	assert.equal(isKnownRemoteOrigin(LOCAL, LOCAL), false);
	assert.equal(isKnownRemoteOrigin('', LOCAL), false);
	assert.equal(isKnownRemoteOrigin(null, LOCAL), false);
	assert.equal(isKnownRemoteOrigin(undefined, LOCAL), false);
});

test('R-MI-96: un payload storico senza origine resta senza sigillo', () => {
	const legacy = pendingSurfaceFromEvent('preview', { id: 'legacy', file_path: 'proto/legacy.html' }, null);
	assert.equal(legacy.origin, null);
	assert.equal(legacy.title, 'legacy.html');
	const diagram = pendingSurfaceFromEvent(
		'diagram',
		{ id: 'd1', title: 'Flusso', mermaid: 'graph TD\nA-->B', cwd: '/dev/app', session_id: 's1' },
		MAC
	);
	assert.equal(diagram.filePath, null);
	assert.equal(diagram.mermaid, 'graph TD\nA-->B');
});

test('R-MI-96: la superficie ricorda l origine dell evento e non la inventa per lo storico', () => {
	const surfaces = new LaneSurfaceManager();
	const context = {
		projects: [
			{ id: 'local-app', canonicalProjectPath: 'C:/dev/app', lane: { laneId: 'main', workspacePath: 'C:/dev/app' } },
			{ id: `${MAC}::p1`, canonicalProjectPath: '/dev/app', lane: { laneId: 'main', workspacePath: '/dev/app' } }
		],
		lanes: [
			{ projectId: 'local-app', laneId: 'main', workspacePath: 'C:/dev/app' },
			{ projectId: `${MAC}::p1`, laneId: 'main', workspacePath: '/dev/app' }
		],
		activeProjectId: 'local-app',
		activeLaneId: 'main'
	};
	const routed = surfaces.routePreviewEvent(
		{
			id: 'prev-1',
			title: 'Card',
			file_path: 'proto/card.html',
			cwd: '/dev/app',
			session_id: 's1',
			lane_id: 'main',
			project_id: `${MAC}::p1`
		},
		context,
		MAC
	);
	assert.equal(routed.handled, true);
	const [card] = surfaces.getLaneSurface(`${MAC}::p1`, 'main').tabs;
	assert.ok(card?.kind === 'preview');
	assert.equal(card.origin, MAC);
	assert.equal(card.title, 'Card');
	// Un'anteprima riaperta dallo storico non porta origine: nessun badge falso.
	surfaces.setLanePreview(`${MAC}::p1`, 'main', 'proto/old.html');
	const old = surfaces.getLaneSurface(`${MAC}::p1`, 'main').tabs.at(-1);
	assert.ok(old?.kind === 'preview');
	assert.equal(old.origin, null);
});
