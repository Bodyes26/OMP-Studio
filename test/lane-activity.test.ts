/**
 * R-MI-18: la finestra della macchina che possiede il progetto deve sapere
 * che una corsia è occupata da una sessione aperta da un'altra macchina.
 * Senza, la corsia sembrava ferma e la coda poteva avviare un secondo lavoro
 * sopra il primo.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	NO_ACTIVITY,
	laneBusyRemotely,
	laneQuestionRemotely,
	laneWorkingRemotely,
	mergeActivity,
	nextActivityExpiry,
	type LaneActivitySnapshot
} from '../src/lib/backend/laneActivity.ts';

const working: LaneActivitySnapshot = {
	revision: 2,
	lanes: [{ projectId: 'p1', laneId: 'main', working: true }]
};

describe('Corsie occupate da un altra macchina (R-MI-18)', () => {
	it('una corsia che lavora da fuori risulta occupata', () => {
		assert.equal(laneWorkingRemotely(working, 'p1', 'main'), true);
		assert.equal(laneBusyRemotely(working, 'p1', 'main'), true);
	});

	it('le altre corsie dello stesso progetto restano libere', () => {
		assert.equal(laneWorkingRemotely(working, 'p1', 'wt-1'), false);
		assert.equal(laneBusyRemotely(working, 'p1', 'wt-1'), false);
	});

	it('un altra macchina sullo stesso id non conta', () => {
		assert.equal(laneWorkingRemotely(working, 'p2', 'main'), false);
	});

	it('una vista remota aperta ma ferma non blocca la coda', () => {
		const idleOpen: LaneActivitySnapshot = {
			revision: 3,
			lanes: [{ projectId: 'p1', laneId: 'main', working: false, question: false, heldUntil: null }]
		};
		assert.equal(laneWorkingRemotely(idleOpen, 'p1', 'main'), false);
		assert.equal(laneBusyRemotely(idleOpen, 'p1', 'main'), false);
	});

	it('una domanda in attesa sull altro computer occupa la corsia', () => {
		const asking: LaneActivitySnapshot = {
			revision: 3,
			lanes: [{ projectId: 'p1', laneId: 'main', working: false, question: true }]
		};
		assert.equal(laneBusyRemotely(asking, 'p1', 'main'), true);
		assert.equal(laneQuestionRemotely(asking, 'p1', 'main'), true);
	});

	it('messaggio appena partito e fine turno recente occupano la corsia solo fino alla scadenza', () => {
		const held: LaneActivitySnapshot = {
			revision: 3,
			lanes: [
				{ projectId: 'p1', laneId: 'main', working: false, heldUntil: 5_000 },
				{ projectId: 'p1', laneId: 'wt-1', working: false, heldUntil: 9_000 }
			]
		};
		assert.equal(laneBusyRemotely(held, 'p1', 'main', 4_999), true);
		assert.equal(laneBusyRemotely(held, 'p1', 'main', 5_000), false);
		// La coda va risvegliata a ogni scadenza: nessun evento la annuncia.
		assert.equal(nextActivityExpiry(held, 1_000), 5_000);
		assert.equal(nextActivityExpiry(held, 5_000), 9_000);
		assert.equal(nextActivityExpiry(held, 9_000), null);
	});

	it('senza riepilogo la corsia e libera', () => {
		assert.equal(laneWorkingRemotely(NO_ACTIVITY, 'p1', 'main'), false);
		assert.equal(laneBusyRemotely(NO_ACTIVITY, 'p1', 'main'), false);
	});

	it('un riepilogo piu vecchio non riporta indietro la vista', () => {
		const merged = mergeActivity(working, { revision: 1, lanes: [] });
		assert.equal(merged, working, 'un pacchetto vecchio viene ignorato');
		assert.equal(laneWorkingRemotely(merged, 'p1', 'main'), true);
	});

	it('un riepilogo nuovo sostituisce lo stato', () => {
		const merged = mergeActivity(working, { revision: 4, lanes: [] });
		assert.equal(merged.revision, 4);
		assert.equal(laneWorkingRemotely(merged, 'p1', 'main'), false);
	});

	it('un riepilogo malformato lascia lo stato precedente', () => {
		for (const bad of [null, undefined, {} as never, { revision: 5 } as never]) {
			assert.equal(mergeActivity(working, bad), working);
		}
	});

	it('la stessa revisione e accettata, cosi un aggiornamento non si perde', () => {
		const next: LaneActivitySnapshot = { revision: 2, lanes: [{ projectId: 'p1', laneId: 'wt-1', working: true }] };
		assert.deepEqual(mergeActivity(working, next).lanes, next.lanes);
	});
});
