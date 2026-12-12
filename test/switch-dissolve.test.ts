import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setReducedMotionResolver } from '../src/lib/agent/motionState.svelte.ts';
import {
	markSwitch,
	pendingSwitch,
	registerSnapshot,
	switchSnapshot
} from '../src/lib/switchDissolve.ts';

describe('Dissolvenza mirata: fotografia allo switch', () => {
	it('con movimento ridotto non legge il DOM e non ripropone uno switch precedente', () => {
		let reads = 0;
		const off = registerSnapshot('reduced', () => ++reads);
		markSwitch('lane');
		try {
			setReducedMotionResolver(() => true);
			markSwitch('lane');
			assert.equal(switchSnapshot('reduced'), undefined);
			assert.equal(reads, 1);
		} finally {
			off();
			setReducedMotionResolver(() => false);
		}
		assert.equal(pendingSwitch(), null);
	});

	it('cambiando progetto non legge le righe e non riusa la fotografia della corsia', () => {
		let reads = 0;
		const off = registerSnapshot('project-switch', () => ++reads);
		try {
			markSwitch('lane');
			assert.equal(switchSnapshot('project-switch'), 1);
			markSwitch('project');
			assert.equal(switchSnapshot('project-switch'), undefined);
			assert.equal(reads, 1);
		} finally {
			off();
		}
	});

	it('conserva cio che la regione mostrava al momento dello switch, non dopo', () => {
		let shown = ['a.ts', 'b.ts'];
		const unregister = registerSnapshot('test-region', () => [...shown]);
		markSwitch('lane');
		shown = ['c.ts'];
		assert.deepEqual(switchSnapshot<string[]>('test-region'), ['a.ts', 'b.ts']);
		unregister();
	});

	it('ogni switch apre una nuova epoca e riporta il tipo', () => {
		markSwitch('lane');
		const first = pendingSwitch();
		markSwitch('project');
		const second = pendingSwitch();
		assert.equal(first?.kind, 'lane');
		assert.equal(second?.kind, 'project');
		assert.ok(first && second && second.epoch > first.epoch);
	});

	it('una fotografia che fallisce non blocca le altre e resta senza stato precedente', () => {
		const offBroken = registerSnapshot('test-broken', () => {
			throw new Error('regione smontata');
		});
		const offHealthy = registerSnapshot('test-healthy', () => 42);
		markSwitch('lane');
		assert.equal(switchSnapshot('test-broken'), undefined);
		assert.equal(switchSnapshot('test-healthy'), 42);
		offBroken();
		offHealthy();
	});

	it('la vecchia regione che si smonta non cancella la fotografia della nuova', () => {
		const offOld = registerSnapshot('test-remount', () => 'vecchia');
		const offNew = registerSnapshot('test-remount', () => 'nuova');
		offOld();
		markSwitch('lane');
		assert.equal(switchSnapshot('test-remount'), 'nuova');
		offNew();
		markSwitch('lane');
		assert.equal(switchSnapshot('test-remount'), undefined);
	});
});
