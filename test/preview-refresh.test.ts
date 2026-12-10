import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
	LaneSurfaceManager,
	type LanePreviewPayload
} from '../src/lib/agent/laneSurfaces.ts';
import type { LaneResolutionContext } from '../src/lib/agent/laneRouting.ts';

describe('Ciclo di aggiornamento anteprima: refresh automatico, revisioni e robustezza sorgenti', () => {
	let surfaceStore: LaneSurfaceManager;

	beforeEach(() => {
		surfaceStore = new LaneSurfaceManager();
	});

	describe('1. Tracciamento reattivo di previewRevision in laneSurfaces', () => {
		const context: LaneResolutionContext = {
			projects: [
				{
					id: 'proj-1',
					canonicalProjectPath: '/repos/proj1',
					lane: { laneId: 'main', workspacePath: '/repos/proj1' }
				}
			],
			lanes: [
				{
					projectId: 'proj-1',
					laneId: 'main',
					workspacePath: '/repos/proj1'
				}
			],
			activeProjectId: 'proj-1',
			activeLaneId: 'main'
		};

		it('setLanePreview incrementa previewRevision a ogni invocazione, anche per lo stesso file', () => {
			surfaceStore.setLanePreview('proj-1', 'main', 'proto/card.html');
			const state1 = surfaceStore.getLaneSurface('proj-1', 'main');
			assert.equal(state1.surface, 'preview');
			assert.equal(state1.previewFile, 'proto/card.html');
			assert.equal(state1.previewRevision, 1);

			// Seconda invocazione con lo stesso identico percorso (es. agente che reitera studio_preview)
			surfaceStore.setLanePreview('proj-1', 'main', 'proto/card.html');
			const state2 = surfaceStore.getLaneSurface('proj-1', 'main');
			assert.equal(state2.surface, 'preview');
			assert.equal(state2.previewFile, 'proto/card.html');
			assert.equal(state2.previewRevision, 2);
		});

		it('routePreviewEvent aggiorna previewRevision per chiamate consecutive', () => {
			const payload1: LanePreviewPayload = {
				id: 'rev-1',
				title: 'Card Prototipo',
				file_path: 'proto/card.html',
				cwd: '/repos/proj1',
				session_id: 'sess-1'
			};
			const res1 = surfaceStore.routePreviewEvent(payload1, context);
			assert.equal(res1.handled, true);
			const state1 = surfaceStore.getLaneSurface('proj-1', 'main');
			assert.equal(state1.previewRevision, 1);

			const payload2: LanePreviewPayload = {
				id: 'rev-2',
				title: 'Card Prototipo v2',
				file_path: 'proto/card.html',
				cwd: '/repos/proj1',
				session_id: 'sess-1'
			};
			const res2 = surfaceStore.routePreviewEvent(payload2, context);
			assert.equal(res2.handled, true);
			const state2 = surfaceStore.getLaneSurface('proj-1', 'main');
			assert.equal(state2.previewRevision, 2);
		});

		it('chiusura della superficie preserva l\'ultimo contatore revisione', () => {
			surfaceStore.setLanePreview('proj-1', 'main', 'proto/card.html');
			assert.equal(surfaceStore.getLaneSurface('proj-1', 'main').previewRevision, 1);

			surfaceStore.closeLaneSurface('proj-1', 'main');
			const closed = surfaceStore.getLaneSurface('proj-1', 'main');
			assert.equal(closed.surface, 'editor');
			assert.equal(closed.previewRevision, 1);
		});
	});

});

describe('Un solo disegno per anteprima (PF-P2, ANT-009)', () => {
	const payload = { id: 'prev-1', cwd: '/repos/proj1', file_path: 'proto/card.html' };

	it('la superficie visibile prende in carico la conferma quando mostra lo stesso file', async () => {
		const { decidePreviewRender } = await import('../src/lib/prototype/renderOwnership.ts');
		const handed: string[] = [];
		const owner = {
			machine: 'local',
			projectPath: '/repos/proj1',
			filePath: 'proto/card.html',
			handOff: (request: { id: string }) => {
				handed.push(request.id);
				return true;
			}
		};
		const decided = decidePreviewRender(payload, [owner]);
		assert.equal(decided, owner);
		assert.equal(decided?.handOff(payload, () => {}), true);
		assert.deepEqual(handed, ['prev-1']);
	});

	it('senza superficie visibile decide l\'host nascosto', async () => {
		const { decidePreviewRender } = await import('../src/lib/prototype/renderOwnership.ts');
		const owner = {
			machine: 'local',
			projectPath: '/repos/proj1',
			filePath: 'proto/altro.html',
			handOff: () => true
		};
		assert.equal(decidePreviewRender(payload, [owner]), null);
		assert.equal(decidePreviewRender(payload, []), null);
	});

	it('separatori e barra finale non cambiano la corrispondenza', async () => {
		const { samePreviewPath } = await import('../src/lib/prototype/renderOwnership.ts');
		assert.equal(samePreviewPath('C:\\repos\\Proj\\', 'C:/repos/proj'), true);
		assert.equal(samePreviewPath('/repos/proj/', '/repos/proj'), true);
		assert.equal(samePreviewPath('/repos/proj', '/repos/altro'), false);
	});

	it('un handOff che rifiuta lascia decidere l\'host nascosto', async () => {
		const { findVisiblePreview, registerVisiblePreview } = await import(
			'../src/lib/prototype/renderOwnership.ts'
		);
		const unregister = registerVisiblePreview({
			machine: 'local',
			projectPath: '/repos/proj1',
			filePath: 'proto/card.html',
			handOff: () => false
		});
		try {
			const owner = findVisiblePreview(payload);
			assert.ok(owner);
			assert.equal(owner.handOff(payload, () => {}), false);
		} finally {
			unregister();
		}
		assert.equal(findVisiblePreview(payload), null, 'smontando la superficie non resta registrata');
	});

	it('una scheda di un\'altra macchina con lo stesso percorso non prende la conferma', async () => {
		const { decidePreviewRender } = await import('../src/lib/prototype/renderOwnership.ts');
		const remote = { machine: 'pc-windows', projectPath: '/repos/proj1', filePath: 'proto/card.html', handOff: () => true };
		assert.equal(decidePreviewRender(payload, [remote]), null);
	});

	describe('conferma presa in carico dalla superficie visibile (revisione P1)', () => {
		it('l\'ack atteso chiude la presa in carico senza restituirla all\'host', async () => {
			const { PendingPreviewAck } = await import('../src/lib/prototype/renderOwnership.ts');
			const pending = new PendingPreviewAck();
			const returned: string[] = [];
			pending.accept(payload, (p) => returned.push(p.id), 60_000);
			assert.equal(pending.settle('altro-id'), false, 'un ack estraneo non chiude');
			assert.equal(pending.settle('prev-1'), true);
			pending.release();
			assert.deepEqual(returned, [], 'confermata: nulla torna all\'host');
		});

		it('smontaggio o vista codice restituiscono la richiesta all\'host', async () => {
			const { PendingPreviewAck } = await import('../src/lib/prototype/renderOwnership.ts');
			const pending = new PendingPreviewAck();
			const returned: string[] = [];
			pending.accept(payload, (p) => returned.push(p.id), 60_000);
			pending.release();
			pending.release();
			assert.deepEqual(returned, ['prev-1'], 'una sola volta');
			assert.equal(pending.settle('prev-1'), false, 'un ack tardivo non conta piu\'');
		});

		it('una seconda presa in carico restituisce la prima', async () => {
			const { PendingPreviewAck } = await import('../src/lib/prototype/renderOwnership.ts');
			const pending = new PendingPreviewAck();
			const returned: string[] = [];
			pending.accept(payload, (p) => returned.push(p.id), 60_000);
			pending.accept({ ...payload, id: 'prev-2' }, (p) => returned.push(p.id), 60_000);
			assert.deepEqual(returned, ['prev-1']);
			assert.equal(pending.id, 'prev-2');
			pending.release();
			assert.deepEqual(returned, ['prev-1', 'prev-2']);
		});

		it('senza conferma in tempo la richiesta torna all\'host', async (t) => {
			const { PendingPreviewAck } = await import('../src/lib/prototype/renderOwnership.ts');
			t.mock.timers.enable({ apis: ['setTimeout'] });
			const pending = new PendingPreviewAck();
			const returned: string[] = [];
			pending.accept(payload, (p) => returned.push(p.id), 4000);
			t.mock.timers.tick(3999);
			assert.deepEqual(returned, []);
			t.mock.timers.tick(1);
			assert.deepEqual(returned, ['prev-1']);
			assert.equal(pending.id, null);
		});
	});
});
