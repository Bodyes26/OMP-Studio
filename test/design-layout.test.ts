// Studio Design: griglia delle tavole e testo di «Porta in chat» (SD-018, SD-019).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gridLayout } from '../src/lib/design/layout.ts';
import { optionsMessage } from '../src/lib/design/chatMessage.ts';
import type { FrameBox } from '../src/lib/design/document.ts';
import type { BoardOption } from '../src/lib/design/boards.ts';

const frame = (id: string, name: string, width = 1280, height = 900): FrameBox => ({ id, name, component: 'Frame', x: 0, y: 0, width, height });

describe('griglia', () => {
	it('17 tavole larghe non sono una striscia: nessuna sovrapposizione e scala leggibile', () => {
		const frames = Array.from({ length: 17 }, (_, i) => frame(`f${i}`, `Tavola ${i}`, 1280, i % 3 ? 900 : 2060));
		const grid = gridLayout(frames, {}, 1220 / 1140);
		assert.ok(Math.min(1220 / grid.width, 1140 / grid.height) > 0.12, `${grid.width}×${grid.height}`);
		for (const a of grid.cells) for (const b of grid.cells) {
			if (a === b) continue;
			assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.id} copre ${b.id}`);
		}
	});

	it('chiaro e scuro della stessa schermata e le varianti di un gruppo stanno nella stessa riga', () => {
		const frames = [frame('1', 'Chat · scuro'), frame('2', 'Barre · scuro'), frame('3', 'A'), frame('4', 'Chat · chiaro'), frame('5', 'Barre · chiaro'), frame('6', 'B')];
		const { cells } = gridLayout(frames, { 3: { group: 'v' }, 6: { group: 'v' } }, 1.5);
		const y = (id: string) => cells.find((c) => c.id === id)!.y;
		assert.deepEqual([y('1') === y('4'), y('2') === y('5'), y('3') === y('6')], [true, true, true]);
	});

	it('nessuna tavola: griglia vuota', () => assert.deepEqual(gridLayout([], {}, 1), { cells: [], width: 0, height: 0 }));
});

describe('Porta in chat', () => {
	it('porta lo stato completo, cosa ha cambiato l\'utente e finisce dove si scrive il feedback', () => {
		const options: BoardOption[] = [
			{ id: 'T1', label: 'T1 Titolo compatto', type: 'toggle', value: true },
			{ id: 'T2', label: 'Barra ridotta', type: 'toggle', value: false },
			{ id: 'tema', label: 'Tema', type: 'choice', value: 'd', choices: [{ value: 'd', label: 'Scuro' }, { value: 'l', label: 'Chiaro' }] }
		];
		const text = optionsMessage({ designId: 'chat', designName: 'Chat', version: 3, boardId: 'A-0', boardName: 'Composer' }, options, { T1: true, T2: true, tema: 'l' });
		const lines = text.split('\n');
		assert.equal(lines[0], 'Chat · V3 · Composer [studio-design:chat@V3#A-0]');
		assert.ok(lines[1]!.endsWith('T1 Titolo compatto, T2 Barra ridotta'), 'la sigla non si ripete');
		assert.match(lines[3]!, /: Tema = Chiaro$/);
		assert.ok(!lines[4]!.includes('T1') && lines[4]!.includes('T2 Barra ridotta') && lines[4]!.includes('Scuro → Chiaro'));
		assert.match(text, /: $/);
	});
});
