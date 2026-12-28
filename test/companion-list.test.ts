import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { holdRows, liveRows } from '../src/lib/companion/heldRows.ts';
import { parseQuickTaskLocal } from '../src/lib/companion/quickTaskLocal.ts';
import { resolvePastedTokens } from '../src/lib/companion/pasteTokens.ts';
import { createInitialPresentationState, isProjectUnread } from '../src/lib/companion/companionPresentation.ts';
import { secondaryCopyIds } from '../src/lib/stores/projectCopies.ts';

const keyOf = (row: { id: string }) => row.id;

describe('CPN-003: righe ferme sotto il puntatore', () => {
	it('una voce chiusa resta al suo posto, disattivata, e i nuovi si contano a parte', () => {
		const held = liveRows([{ id: 'a', s: 1 }, { id: 'b', s: 1 }], keyOf);
		const { rows, arrivals } = holdRows(held, [{ id: 'c', s: 1 }, { id: 'b', s: 2 }, { id: 'd', s: 1 }], keyOf);
		assert.deepEqual(rows.map((r) => [r.key, r.item.s, r.gone]), [['a', 1, true], ['b', 2, false]]);
		assert.equal(arrivals, 2);
	});
	it('una voce che torna si riattiva e senza blocco vale l ordine corrente', () => {
		const held = [{ key: 'a', item: { id: 'a' }, gone: true }];
		assert.equal(holdRows(held, [{ id: 'a' }], keyOf).rows[0].gone, false);
		assert.deepEqual(holdRows(null, [{ id: 'z' }, { id: 'a' }], keyOf).rows.map((r) => r.key), ['z', 'a']);
	});
});

describe('CPN-002: progetti chiusi', () => {
	const projects = [
		{ id: '1', name: 'Flowe', path: '/a/Flowe' },
		{ id: '2', name: 'Flowe', path: '/b/Flowe', closed: true },
		{ id: '3', name: 'generale', path: '/c/generale', closed: true }
	];
	const parse = (text: string) => parseQuickTaskLocal(text, { projects, directives: [], roles: [] });
	it('un # esplicito sceglie il progetto chiuso', () => {
		const task = parse('#generale rivedi il report');
		assert.equal(task.projectPath, '/c/generale');
		assert.equal(task.taskPrompt, 'rivedi il report');
	});
	it('a parita di nome vale quello aperto', () => assert.equal(parse('#Flowe x').projectPath, '/a/Flowe'));
	it('una parola nella frase non sceglie un progetto chiuso', () => {
		assert.equal(parse('manutenzione generale del server').projectPath, null);
	});
	it('due progetti chiusi omonimi restano ambigui', () => {
		const twins = projects.slice(1, 2).concat({ id: '4', name: 'Flowe', path: '/d/Flowe', closed: true });
		assert.equal(parseQuickTaskLocal('#Flowe x', { projects: twins, directives: [], roles: [] }).projectPath, null);
	});
	it('anche incollando vale la stessa regola', () => {
		const sources = { projects: projects.map((p) => ({ ...p, label: p.name })), directives: [], roles: [], models: [], commands: [] };
		const options = { triggers: ['#'] as const, liftDirectives: true };
		assert.equal(resolvePastedTokens('#Flowe correggi', sources, options).project?.path, '/a/Flowe');
		assert.equal(resolvePastedTokens('#generale correggi', sources, options).project?.path, '/c/generale');
	});
});

describe('CPN-009: una voce per progetto', () => {
	const mac = { id: 'mac', lastOpened: 1, local: true };
	const pc = { id: 'pc', lastOpened: 9, local: false };
	const nas = { id: 'nas', lastOpened: 5, local: false };
	const secondary = (...groups: (typeof mac)[][]) => secondaryCopyIds(groups, (copy) => copy.local);
	it('vale la copia di questa macchina anche se l altra e piu recente', () => {
		assert.deepEqual(secondary([pc, mac], [{ ...nas, id: 'solo' }]), ['pc']);
	});
	it('senza copia locale resta l ultima usata', () => assert.deepEqual(secondary([nas, pc]), ['nas']));
});

describe('CPN-001: letto in Studio', () => {
	const answer = { laneId: 'main', sessionId: 's', messageId: 'ts:10', at: 10 };
	const unread = (seen: boolean, state = 'idle') =>
		isProjectUnread(createInitialPresentationState(), 'p', 'main', state, false, { ...answer, seen });
	it('segue la finestra principale', () => {
		assert.equal(unread(true), false);
		assert.equal(unread(false), true);
		assert.equal(unread(false, 'working'), false);
	});
});
