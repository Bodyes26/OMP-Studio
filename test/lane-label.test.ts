import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laneLabel } from '../src/lib/lanes/laneLabel.ts';
import { PromptBus, type PromptBusStorage } from '../src/lib/agent/promptBus.ts';
import { useLocale } from './locale.ts';

useLocale('it');

test('laneLabel usa il nome del ramo, non il titolo della corsia', () => {
	assert.equal(laneLabel({ laneId: 'main', branch: 'main', title: 'Principale' }), 'main');
	assert.equal(laneLabel({ laneId: 'wt-23', branch: 'omp/lane-wt-23', title: 'Zoom/scorrimento Design' }), 'Zoom/scorrimento Design');
	assert.equal(laneLabel({ laneId: 'wt-4', branch: 'feature/login', title: 'Accesso' }), 'feature/login');
	assert.equal(laneLabel({ laneId: 'lab-1', kind: 'lab', title: 'Prototipo' }), 'Prototipo');
});

test('laneLabel ripiega sul titolo quando il ramo non e ancora noto', () => {
	assert.equal(laneLabel({ laneId: 'main', branch: null, title: null }), 'Principale');
	assert.equal(laneLabel({ laneId: 'wt-23', branch: null, title: 'Zoom/scorrimento Design' }), 'Zoom/scorrimento Design');
});

test('PromptBus conserva laneLabel per il Companion', () => {
	const map = new Map<string, string>();
	const storage: PromptBusStorage = {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => { map.set(key, value); },
		removeItem: (key) => { map.delete(key); }
	};
	const bus = new PromptBus({ storage, broadcast: async () => {}, autoInit: false });
	const request = bus.registerRequest({
		requestId: 'req-label',
		projectId: 'proj-1',
		laneId: 'main',
		laneLabel: 'main',
		title: 'Procedo?',
		options: ['Si', 'No']
	});
	assert.equal(request.laneLabel, 'main');
	assert.equal(bus.getPendings()[0]?.laneLabel, 'main');
});
