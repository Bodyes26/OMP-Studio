/**
 * TM-10, R-MI-88: un gesto mostra il suo stato prima dell'esito.
 *
 * Due regole pure dietro le azioni delle impostazioni dei dispositivi e degli
 * aggiornamenti delle altre macchine: il valore ottimistico torna indietro se
 * l'host rifiuta, e la riga «avvio» si toglie solo se e' ancora la propria.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { optimisticValue, settleOptimistic } from '../src/lib/utils/optimistic.ts';
import {
	withProvisionalStatus,
	withoutProvisionalStatus
} from '../src/lib/backend/peerUpdateOperation.ts';

describe('Interruttori mostrati in anticipo (R-MI-88)', () => {
	it('il valore del gesto copre quello dell host, il resto resta', () => {
		const host = { agents: true, files: false, terminal: true };
		assert.deepEqual(optimisticValue(host, { files: true }), {
			agents: true,
			files: true,
			terminal: true
		});
	});

	it('l esito confermato toglie la voce provvisoria', () => {
		const draft = { files: true };
		assert.deepEqual(settleOptimistic(draft, 'files', true), {});
	});

	it('un rifiuto toglie la voce e mostra di nuovo il valore dell host', () => {
		const host = { agents: true, files: false, terminal: true };
		const draft = { files: true };
		const shownBefore = optimisticValue(host, draft);
		assert.equal(shownBefore.files, true, 'il clic si vede subito');
		const next = settleOptimistic(draft, 'files', true);
		assert.ok(next !== null);
		assert.equal(optimisticValue(host, next).files, false, 'il rifiuto riporta indietro');
	});

	it('una risposta vecchia non annulla un gesto piu recente sullo stesso interruttore', () => {
		// Il primo gesto ha mandato `true`, il secondo lo ha gia' riportato a
		// `false`: l'esito del primo non deve togliere la voce del secondo.
		assert.equal(settleOptimistic({ files: false }, 'files', true), null);
	});

	it('senza una voce provvisoria non c e niente da togliere', () => {
		assert.equal(settleOptimistic({}, 'files', true), null);
	});
});

describe('Riga «avvio» prima della chiamata remota (R-MI-88)', () => {
	const starting = { operationId: 'op-1', phase: 'starting' };

	it('la riga esiste prima che la chiamata sia partita', () => {
		const statuses = withProvisionalStatus({}, 'pc', starting);
		assert.deepEqual(statuses.pc, starting);
	});

	it('un avvio fallito toglie la propria riga', () => {
		const statuses = withProvisionalStatus({}, 'pc', starting);
		assert.deepEqual(withoutProvisionalStatus(statuses, 'pc', 'op-1'), {});
	});

	it('un riscontro vero arrivato nel frattempo resta', () => {
		const real = { operationId: 'op-2', phase: 'downloading' };
		const statuses = { pc: real };
		assert.equal(withoutProvisionalStatus(statuses, 'pc', 'op-1'), null);
	});

	it('una macchina senza riga, o con una riga di una versione precedente, non si tocca', () => {
		assert.equal(withoutProvisionalStatus({}, 'pc', 'op-1'), null);
		assert.equal(withoutProvisionalStatus({ pc: { phase: 'starting' } }, 'pc', 'op-1'), null);
	});
});
