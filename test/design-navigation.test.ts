// Studio Design: zoom, tasti e limiti della tela (SD-043…SD-046).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { frameSource, newDesign, putBoard, type FrameBox } from '../src/lib/design/document.ts';
import { gridLayout } from '../src/lib/design/layout.ts';
import { gridAreas, keepInView, NAV_MESSAGE, wheelFactor, zoomKey } from '../src/lib/design/navigation.ts';

describe('zoom', () => {
	it('uno scatto del mouse vale 10-15%, in entrambi i versi e con Ctrl o Cmd', () => {
		for (const ctrl of [true, false]) for (const notch of [100, 120]) {
			const closer = wheelFactor(-notch, ctrl);
			assert.ok(closer > 1.1 && closer < 1.15, `${ctrl} ${notch}: ${closer}`);
			assert.ok(Math.abs(closer * wheelFactor(notch, ctrl) - 1) < 1e-9);
		}
		assert.equal(wheelFactor(0, true), 1);
	});

	it('i tasti valgono sulle tastiere italiana e USA e lasciano gli altri a Studio', () => {
		const press = (key: string, more = {}) => zoomKey({ key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...more });
		assert.deepEqual([press('+'), press('+', { shiftKey: true }), press('='), press('-'), press('0')], ['in', 'in', 'in', 'out', 'toggle']);
		assert.equal(press('0', { ctrlKey: false, metaKey: true }), 'toggle');
		// Maiusc+0 sulla tastiera italiana; Ctrl+1 apre il primo progetto; AltGr scrive.
		assert.deepEqual([press('=', { shiftKey: true }), press('1'), press('0', { altKey: true }), press('+', { ctrlKey: false })], [null, null, null, null]);
	});
});

describe('limiti della griglia', () => {
	const frame = (id: string, width: number, height: number): FrameBox => ({ id, name: id, component: 'Frame', x: 0, y: 0, width, height });
	const grid = gridLayout([frame('a', 400, 300), frame('b', 400, 1200), frame('c', 400, 300)], {}, 1.2);
	const areas = gridAreas(grid);
	const [width, height] = [800, 600];

	it('una vista buona non si tocca; una persa torna con un bordo visibile', () => {
		const good = { zoom: 0.5, x: 20, y: 20 };
		assert.equal(keepInView(good, areas, width, height), good);
		for (const [x, y] of [[9000, 0], [-9000, 0], [0, 9000], [0, -9000], [9000, 9000], [-9000, -9000]] as const) {
			const { x: left, y: top, zoom } = keepInView({ zoom: 0.5, x, y }, areas, width, height);
			assert.ok(left < width && top < height && left + grid.width * zoom > 0 && top + grid.height * zoom > 0, `${x},${y} → ${left},${top}`);
		}
	});

	it('anche al 400% si passa da ogni tavola a ogni altra a piccoli passi', () => {
		const zoom = 4;
		const centred = (id: string) => {
			const cell = grid.cells.find((c) => c.id === id)!;
			return { zoom, x: width / 2 - (cell.x + cell.width / 2) * zoom, y: height / 2 - (cell.y + 150) * zoom };
		};
		for (const from of ['a', 'b', 'c']) for (const to of ['a', 'b', 'c']) {
			let view = centred(from);
			const goal = centred(to);
			for (let i = 0; i < 2000; i++) {
				const step = (now: number, end: number) => now + Math.max(-20, Math.min(20, end - now));
				view = keepInView({ zoom, x: step(view.x, goal.x), y: step(view.y, goal.y) }, areas, width, height);
			}
			assert.deepEqual(view, goal, `${from} → ${to}`);
		}
	});

	it('senza tavole la vista resta com\'e\'', () => {
		const view = { zoom: 1, x: 5, y: 5 };
		assert.equal(keepInView(view, [], width, height), view);
	});
});

it('lo script di navigazione sta solo sulla tela di Studio', () => {
	const { doc, id } = putBoard(newDesign('x'), { name: 'Viva', html: '<p>.</p>', width: 100, height: 100, interactive: true });
	assert.ok(frameSource(doc, id, undefined, undefined, true).includes(NAV_MESSAGE));
	assert.ok(!frameSource(doc, id).includes(NAV_MESSAGE));
});
