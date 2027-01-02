import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { movedOrder } from '../src/lib/components/freeModels/order.ts';

describe('ordine manuale dei modelli gratuiti', () => {
	it('chi non si puo\' spostare conserva il suo posto', () => {
		// `q` e' senza quota: non e' fra le righe mobili, ma al reset torna dov'era.
		assert.deepEqual(movedOrder(['a', 'q', 'b'], ['a', 'b', 'c', 'q'], ['a', 'b', 'c'], 'c', 0), ['c', 'q', 'a', 'b']);
	});

	it('dall\'ordine automatico salva tutto cio\' che e\' elencato', () => {
		assert.deepEqual(movedOrder([], ['a', 'b', 'c'], ['a', 'b', 'c'], 'a', 9), ['b', 'c', 'a']);
		assert.equal(movedOrder([], ['a', 'b'], ['a', 'b'], 'a', -1), null);
	});

	it('i modelli salvati e al momento assenti restano nell\'ordine', () => {
		assert.deepEqual(movedOrder(['gone', 'a', 'b'], ['a', 'b'], ['a', 'b'], 'b', 0), ['gone', 'b', 'a']);
	});
});
