/**
 * R-MI-68: quando proporre l'allineamento di omp fra due macchine e in che
 * direzione. Sempre verso la versione piu' nuova, una domanda per terna.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareOmpVersions, ompAlignment, ompAskKey, updateFailureObsolete } from '../src/lib/backend/peerUpdateRules.ts';
import { waitWhileBusy } from '../src/lib/backend/ompPeerUpdate.svelte.ts';

describe('Allineamento di omp fra le macchine (R-MI-68)', () => {
	it('ordina per semver numerico, non per stringa', () => {
		assert.equal(compareOmpVersions('18.9.0', '18.10.0'), -1);
		assert.equal(compareOmpVersions('19.0.0', '18.99.99'), 1);
		assert.equal(compareOmpVersions('omp 18.18.3', '18.18.3'), 0);
	});

	it('propone di aggiornare la macchina indietro, mai di tornare indietro', () => {
		assert.equal(ompAlignment('18.18.0', '18.20.1'), 'peer');
		assert.equal(ompAlignment('18.20.1', '18.18.0'), 'here');
		assert.equal(ompAlignment('18.20.1', '18.20.1'), null);
	});

	it('non propone nulla senza una versione leggibile', () => {
		assert.equal(ompAlignment(null, '18.20.1'), null);
		assert.equal(ompAlignment('18.20.1', undefined), null);
		assert.equal(ompAlignment('sconosciuta', '18.20.1'), null);
	});

	it('una nuova versione da una delle due parti e\' una domanda nuova', () => {
		const first = ompAskKey('win', '18.18.0', '18.20.1');
		assert.equal(first, ompAskKey('win', '18.18.0', '18.20.1'));
		assert.notEqual(first, ompAskKey('win', '18.18.0', '18.21.0'));
		assert.notEqual(first, ompAskKey('win', '18.19.0', '18.20.1'));
		assert.notEqual(first, ompAskKey('linux', '18.18.0', '18.20.1'));
	});

	it('un aggiornamento di omp fallito non resta scritto se la macchina e si allineata', () => {
		assert.equal(updateFailureObsolete('18.20.1', '18.20.1', compareOmpVersions), true);
		assert.equal(updateFailureObsolete('18.20.1', '18.21.0', compareOmpVersions), true);
		assert.equal(updateFailureObsolete('18.20.1', '18.18.0', compareOmpVersions), false);
		assert.equal(updateFailureObsolete('18.20.1', null, compareOmpVersions), false);
	});
});

describe('Attesa a macchina occupata (F11-U6, R-MI-69)', () => {
	it('il battito «waiting» continua oltre i quindici minuti in cui lo stato remoto scade', async () => {
		let clock = 0;
		const beats: number[] = [];
		await waitWhileBusy({
			reasons: async () => (clock < 16 * 60_000 ? ['agents'] : []),
			report: (reasons) => {
				assert.deepEqual(reasons, ['agents']);
				beats.push(clock);
			},
			sleep: async (ms) => {
				clock += ms;
			},
			intervalMs: 5000
		});

		// Sedici minuti simulati: l'ultimo riscontro deve essere recente, non
		// quello del primo giro. Senza battito lo stato remoto scade dopo 15
		// minuti e una seconda richiesta troverebbe la macchina «libera».
		assert.ok(clock > 15 * 60_000);
		assert.ok(beats.length > 180, `battiti: ${beats.length}`);
		const last = beats[beats.length - 1] ?? 0;
		assert.ok(clock - last <= 5000);
	});

	it('smette appena la macchina e libera', async () => {
		let calls = 0;
		let clock = 0;
		await waitWhileBusy({
			reasons: async () => (++calls < 3 ? ['jobs'] : []),
			report: () => {},
			sleep: async (ms) => {
				clock += ms;
			},
			intervalMs: 5000
		});
		assert.equal(calls, 3);
		assert.equal(clock, 10_000);
	});
});
