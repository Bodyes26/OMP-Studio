/**
 * RAM-024: cambio di ramo osservato senza autore, Pull/Push immediati con le
 * guardie dello stato del ramo.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	observeBranchHead,
	quickPullReason,
	quickPushReason,
	type QuickSyncState
} from '../src/lib/git/observedBranch.ts';

function state(overrides: Partial<QuickSyncState> = {}): QuickSyncState {
	return {
		running: false,
		operation: false,
		detached: false,
		unborn: false,
		hasRemote: true,
		upstream: 'origin/main',
		upstreamGone: false,
		...overrides
	};
}

describe('ramo osservato e comandi immediati', () => {
	it('il primo head non e’ un cambio e uno stato non letto non cancella l’osservazione', () => {
		assert.equal(observeBranchHead(undefined, undefined), null);
		const first = observeBranchHead(undefined, 'main');
		assert.equal(first?.first, true);
		assert.equal(first?.changed, false);
		assert.equal(first?.head, 'main');

		const same = observeBranchHead('main', 'main');
		assert.equal(same?.first, false);
		assert.equal(same?.changed, false);
	});

	it('un checkout esterno nella stessa cartella si annuncia come cambio senza autore', () => {
		const change = observeBranchHead('main', 'fix/sessioni');
		assert.equal(change?.changed, true);
		assert.equal(change?.from, 'main');
		assert.equal(change?.to, 'fix/sessioni');
		assert.equal(change?.head, 'fix/sessioni');

		const detached = observeBranchHead('fix/sessioni', '');
		assert.equal(detached?.changed, true);
		assert.equal(detached?.to, '');

		const back = observeBranchHead('', 'main');
		assert.equal(back?.changed, true);
		assert.equal(back?.from, '');
		assert.equal(back?.to, 'main');
	});

	it('Pull e Push immediati sono disponibili solo con lo stato che li consente', () => {
		assert.equal(quickPullReason(state()), null);
		assert.equal(quickPushReason(state()), null);

		for (const blocked of ['running', 'operation', 'detached', 'unborn'] as const) {
			const overrides: Partial<QuickSyncState> =
				blocked === 'running'
					? { running: true }
					: blocked === 'operation'
						? { operation: true }
						: blocked === 'detached'
							? { detached: true }
							: { unborn: true };
			assert.equal(quickPullReason(state(overrides)), blocked);
			assert.equal(quickPushReason(state(overrides)), blocked);
		}
	});

	it('senza upstream vivo Pull e’ disabilitato; Push pubblica se c’e’ un remote', () => {
		assert.equal(quickPullReason(state({ upstream: null })), 'no_upstream');
		assert.equal(quickPullReason(state({ upstreamGone: true })), 'no_upstream');
		assert.equal(quickPushReason(state({ upstream: null })), null);
		assert.equal(quickPushReason(state({ upstreamGone: true })), null);

		assert.equal(quickPushReason(state({ hasRemote: false })), 'no_remote');
		assert.equal(quickPullReason(state({ hasRemote: false, upstream: null })), 'no_upstream');
	});
});
