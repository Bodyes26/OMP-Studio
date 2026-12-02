/**
 * R-MI-13 / F7: dove parte un avvio manuale, nella forma che mostrano il chip
 * della riga di coda e il suggerimento del Task Editor.
 *
 * La decisione e' quella di `chooseTaskStart` (D-C1 compresa): qui si verifica
 * che `startTargetFor` non ne inventi una seconda e che dica anche quando la
 * macchina e' spenta o incompatibile.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { startTargetFor, type StartCopy } from '../src/lib/stores/autoDispatchGate.ts';

const HERE = ['local', 'mac-uuid'];

const copy = (machineId: string, over: Partial<StartCopy> = {}): StartCopy => ({
	machineId,
	projectId: `p-${machineId}`,
	projectPath: `/p/${machineId}`,
	name: machineId,
	online: true,
	autoDispatch: false,
	enabledAt: null,
	lastUsed: null,
	...over
});

// Questo Mac (`local` + `mac-uuid`) e il PC del peer.
const copies = () => [
	copy('local', { self: true, lastUsed: 10 }),
	copy('pc-uuid', { lastUsed: 20, autoDispatch: true, enabledAt: 5 })
];

describe('Dove parte un avvio manuale (R-MI-13, F7)', () => {
	it('senza copie non c e niente da mostrare', () => {
		assert.equal(startTargetFor([], undefined, 'local', HERE, 'local'), null);
	});

	it('macchina assegnata e in linea: parte li, senza dubbi', () => {
		const target = startTargetFor(copies(), 'pc-uuid', 'local', HERE, 'local');
		assert.equal(target?.machineId, 'pc-uuid');
		assert.equal(target?.name, 'pc-uuid');
		assert.equal(target?.reason, 'assigned');
		assert.equal(target?.offline, false);
		assert.equal(target?.incompatible, false);
		assert.equal(target?.unknown, false);
		assert.equal(target?.self, false);
	});

	it('assegnata ma spenta: «non raggiungibile», non «incompatibile»', () => {
		const list = copies();
		list[1]!.online = false;
		const target = startTargetFor(list, 'pc-uuid', 'local', HERE, 'local');
		assert.equal(target?.machineId, 'pc-uuid');
		assert.equal(target?.offline, true);
		assert.equal(target?.incompatible, false);
		assert.equal(target?.unknown, false);
	});

	it('assegnata ma con una versione diversa: incompatibile non e spenta (F13)', () => {
		const list = copies();
		list[1]!.compatible = false;
		const target = startTargetFor(list, 'pc-uuid', 'local', HERE, 'local');
		assert.equal(target?.offline, false);
		assert.equal(target?.incompatible, true);
	});

	it('assegnata a una macchina sparita: si dice, senza fingerla spenta', () => {
		const target = startTargetFor(copies(), 'gone-uuid', 'local', HERE, 'local');
		assert.equal(target?.machineId, 'gone-uuid');
		assert.equal(target?.unknown, true);
		assert.equal(target?.offline, false);
		assert.equal(target?.incompatible, false);
	});

	it('l id assoluto di questa macchina vale la copia locale', () => {
		const target = startTargetFor(copies(), 'mac-uuid', 'local', HERE, 'mac-uuid');
		assert.equal(target?.machineId, 'local');
		assert.equal(target?.self, true);
	});

	it('D-C1: un lavoro non assegnato parte sulla copia scelta, non sul titolare', () => {
		// Ultimo uso e auto-avvio incrociati: senza la scelta vincerebbe il PC.
		const target = startTargetFor(copies(), undefined, 'local', HERE, 'local');
		assert.equal(target?.machineId, 'local');
		assert.equal(target?.reason, 'selected');
	});

	it('D-C1: se la copia scelta e spenta si ricade sulla regola storica (D-T1)', () => {
		const list = copies();
		list[0]!.online = false;
		const target = startTargetFor(list, undefined, 'local', HERE, 'local');
		assert.equal(target?.machineId, 'pc-uuid');
		assert.equal(target?.reason, 'owner');
		assert.equal(target?.offline, false);
	});

	it('una macchina sparita non ha un nome da mostrare: il chip ripiega sull id', () => {
		const target = startTargetFor(copies(), 'gone-uuid', 'local', HERE, 'local');
		assert.equal(target?.name, null);
		assert.equal(target?.machineId, 'gone-uuid');
	});
});
