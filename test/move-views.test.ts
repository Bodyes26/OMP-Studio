/**
 * R-MI-102: lo stesso spostamento si vede da ogni computer coinvolto, le
 * risposte tornano a chi lo guida e nessuna finestra resta con un velo orfano.
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { LaneMove, MoveView } from '../src/lib/agent/moveViews.ts';
import type { MoveBlock, MoveDecisionRequest } from '../src/lib/agent/sessionMove.ts';

register('./session-svelte-loader.mjs', import.meta.url);

type Call = { command: string; args: Record<string, unknown>; machine?: string };
let calls: Call[] = [];

const win = {
	addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
	setTimeout, clearTimeout, setInterval, clearInterval,
	localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
	location: { href: 'http://localhost/' },
	document: { documentElement: { classList: { add() {}, remove() {} }, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
	__TAURI_INTERNALS__: {
		transformCallback: () => 0,
		invoke: async (command: string, args: Record<string, unknown> = {}) => {
			if (command === 'plugin:store|load') return 1;
			if (command === 'plugin:store|get') return [null, false];
			calls.push(command === 'link_invoke'
				? { command: args.command as string, args: args.args as Record<string, unknown>, machine: args.machine as string }
				: { command, args });
			return null;
		}
	}
};
Object.assign(globalThis, { window: win, localStorage: win.localStorage, document: win.document, matchMedia: win.matchMedia });

// Import dinamici: il loader dei moduli Svelte e la finestra finta vengono prima.
const { laneMoves, moveMode, receiveMove, runMoveAct } = await import('../src/lib/agent/moveViews.ts');
const { projectStore } = await import('../src/lib/stores/projects.svelte.ts');
const { linkStore } = await import('../src/lib/backend/link.svelte.ts');
const { updateLinkedMachines } = await import('../src/lib/backend/ipc.ts');
const { createMainLane, canonicalProjectPath, projectId } = await import('../src/lib/types/lanes.ts');

function request(over: Partial<MoveDecisionRequest> = {}): MoveDecisionRequest {
	return {
		id: 1, sessionKey: 'lane:x:main', fromMachine: 'Mac', toMachine: 'PC',
		fromProjectId: projectId('a'), toProjectId: projectId('b'),
		files: 4, model: null, block: null, waitingSince: null, interrupt: null, interruptBlock: null, steps: [], phase: 'ask', ...over
	};
}

function view(over: Partial<MoveView> = {}): MoveView {
	return {
		id: 'mac:d1',
		from: { machine: 'mac', name: 'MacBook Air', projectId: 'app-mac', laneId: 'main' },
		to: { machine: 'pc', name: 'PC', projectId: 'app-pc', laneId: 'main' },
		sessionId: 'chat-1',
		...over
	};
}

function project(id: string, machineId: string | undefined, hostProjectId?: string) {
	const pid = projectId(id);
	const path = canonicalProjectPath(`/work/${id}`, false);
	return { id: pid, machineId, hostProjectId, name: id, canonicalProjectPath: path, lane: createMainLane(pid, path, 'gui') };
}

/** Questa finestra e' sul PC: la sua copia e quella del Mac. */
beforeEach(() => {
	calls = [];
	const mac = { id: 'mac', name: 'MacBook Air', online: true, compatible: true, version: '2.1.0' };
	linkStore.status = { ...linkStore.status, machineId: 'pc', name: 'PC', peers: [mac] } as never;
	updateLinkedMachines([mac] as never);
	projectStore.projects = [project('app-pc', undefined), project('copia-mac', 'mac', 'app-mac')] as never;
});

let seq = Date.now();
const state = (next: MoveView | null, id = 'mac:d1', at = ++seq) =>
	receiveMove({ peer: 'mac', command: { kind: 'move_state', id, seq: at, view: next } });

describe('Dove si vede uno spostamento (R-MI-102)', () => {
	const block = (reason: MoveBlock['reason']) => ({ reason, machine: 'Mac', detail: '', files: [], model: 'm' }) as unknown as MoveBlock;
	const cases: [string, MoveView, ReturnType<typeof moveMode>, ReturnType<typeof moveMode>][] = [
		['conferma', view({ request: request() }), 'stage', 'pill'],
		['passi in corso', view({ request: request({ phase: 'running' }) }), 'stage', 'stage'],
		['agente al lavoro', view({ request: request({ interrupt: 'available', block: block('agent') }) }), 'strip', 'pill'],
		['domanda in attesa', view({ request: request({ interrupt: 'available', block: block('question') }) }), 'stage', 'pill'],
		['arresto dell\'agente', view({ request: request({ interrupt: 'stopping', block: block('agent') }) }), 'stage', 'pill'],
		['un\'altra chat al lavoro', view({ request: request({ block: block('agent') }) }), 'strip', 'strip'],
		['file non salvati', view({ request: request({ block: block('unsaved') }) }), 'stage', 'stage'],
		['computer spento', view({ request: request({ block: block('offline') }) }), 'stage', null],
		['conflitto durante i passi', view({ request: request({ phase: 'running', block: block('conflict') }) }), 'stage', 'stage'],
		['arrivata', view({ arrived: { count: 4, canUndo: true } }), 'line', 'line']
	];
	for (const [name, current, from, to] of cases) {
		it(name, () => {
			assert.equal(moveMode(current, 'from'), from);
			assert.equal(moveMode(current, 'to'), to);
		});
	}
});

describe('Spostamento guidato da un altro computer (R-MI-102)', () => {
	const PC = 'lane:app-pc:main';
	const MAC = 'lane:copia-mac:main';

	it('si vede sulla corsia di arrivo e su quella di partenza, e sparisce quando finisce', () => {
		state(view({ request: request({ phase: 'running', startedAt: 5_000 }) }));
		const here = laneMoves(PC).panel;
		assert.equal(here?.side, 'to');
		assert.equal(here?.mode, 'stage');
		// Gli orologi delle macchine non coincidono: in rete viaggia la durata.
		assert.ok(Math.abs(Date.now() - 5_000 - here!.view.request!.startedAt!) < 1_000);
		assert.equal(laneMoves(MAC).panel?.side, 'from');
		assert.deepEqual(laneMoves('lane:altro:main'), { panel: undefined, pill: undefined, line: undefined });

		state(null);
		assert.equal(laneMoves(PC).panel, undefined);
	});

	it('un messaggio in ritardo o di un altro computer non cambia nulla', () => {
		state(view({ request: request({ phase: 'running' }) }));
		state(null);
		state(view({ request: request() }), 'mac:d1', seq - 1);
		assert.equal(laneMoves(PC).pill, undefined, 'lo stato vecchio non riapre il velo');
		receiveMove({ peer: 'intruso', command: { kind: 'move_state', id: 'mac:d9', seq: ++seq, view: view({ id: 'mac:d9', request: request() }) } });
		assert.equal(laneMoves(PC).pill, undefined, 'un computer parla solo dei propri spostamenti');
	});

	it('il clic torna al computer che guida', async () => {
		state(view({ request: request({ block: { reason: 'unsaved', machine: 'Mac', files: ['a.ts'], projectId: projectId('a'), folder: '/work' } }) }));
		await runMoveAct(laneMoves(PC).panel as LaneMove, { kind: 'save' });
		const sent = calls.find((call) => call.command === 'link_host_action');
		assert.equal(sent?.machine, 'mac');
		assert.deepEqual(sent?.args.command, { kind: 'move_answer', id: 'mac:d1', act: { kind: 'save' } });
		state(null);
	});

	it('se chi guida sparisce il velo si toglie da solo', (t) => {
		t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
		state(view({ id: 'mac:d2', request: request({ phase: 'running' }) }), 'mac:d2');
		// Il temporizzatore del test precedente e' vero: questo caso usa il suo.
		assert.ok(laneMoves(PC).panel);
		t.mock.timers.tick(45_000);
		assert.equal(laneMoves(PC).panel, undefined);
	});
});
