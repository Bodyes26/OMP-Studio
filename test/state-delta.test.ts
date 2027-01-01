/**
 * PERF-029: lo stato condiviso viaggia per differenze. Il giro completo
 * (aggiunta, modifica, rimozione, riordino) ricostruisce uno stato uguale in
 * profondita' a quello pieno; un messaggio perso o un disallineamento chiede
 * lo stato pieno invece di inventare.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyStateDelta,
	diffState,
	receiveStateDelta,
	stateHash,
	type StateDelta
} from '../src/lib/backend/stateDelta.ts';

function project(id: string, name = id) {
	return { id, name, canonicalProjectPath: `/progetti/${id}`, lane: { laneId: 'main', workspacePath: `/progetti/${id}` } };
}

function lane(projectId: string, laneId: string, title = laneId) {
	return { projectId, laneId, title, agentState: 'idle', status: 'open' };
}

function task(id: string, prompt = id) {
	return { id, projectPath: '/progetti/uno', prompt, status: 'queued', position: 0 };
}

function session(projectId: string, laneId: string, rpcId: number) {
	return { projectId, laneId, rpcId, sessionId: `s-${rpcId}` };
}

function laneState(projectId: string, laneId: string, agentState = 'idle') {
	return { projectId, laneId, agentState, attention: false, headsUp: null, turn: null };
}

interface TestSnapshot {
	version: number;
	platform: string;
	projectRoot: string;
	projects: Record<string, unknown>[];
	lanes: Record<string, unknown>[];
	tasks: Record<string, unknown>[];
	sessions: Record<string, unknown>[];
	laneStates: Record<string, unknown>[];
	state: Record<string, unknown>;
	linkDecisions: unknown[];
	openItems: unknown[];
	executionClaims: unknown[];
	executionChoices: unknown[];
}

function snapshot(): TestSnapshot {
	return {
		version: 1,
		platform: 'macos',
		projectRoot: '/progetti',
		projects: [project('p1'), project('p2')],
		lanes: [lane('p1', 'main'), lane('p2', 'main')],
		tasks: [task('t1'), task('t2')],
		sessions: [session('p1', 'main', 1), session('p2', 'main', 2)],
		laneStates: [laneState('p1', 'main'), laneState('p2', 'main')],
		state: { projects: [{ id: 'p1', lanes: [] }], theme: { mode: 'dark' } },
		linkDecisions: [],
		openItems: [],
		executionClaims: [],
		executionChoices: []
	};
}

function nextSnapshot(previous: TestSnapshot): TestSnapshot {
	return {
		...previous,
		projects: [project('p3', 'nuovo'), project('p2', 'rinominato')],
		lanes: [lane('p3', 'main'), lane('p2', 'main', 'corsia cambiata')],
		tasks: previous.tasks.map((entry) => ({ ...entry })),
		sessions: [session('p3', 'main', 3), session('p2', 'main', 2)],
		laneStates: [laneState('p3', 'main', 'working'), laneState('p2', 'main')],
		state: { projects: [{ id: 'p2', lanes: [{ laneId: 'main', agentState: 'working' }] }], theme: { mode: 'light' } },
		openItems: [{ projectId: 'p2', lanes: [] }]
	};
}

describe('Stato condiviso per differenze (PERF-029)', () => {
	it('aggiunta, modifica, rimozione e riordino ricostruiscono lo stato pieno', () => {
		const previous = snapshot();
		const next = nextSnapshot(previous);
		const baseHash = stateHash(previous);
		const hash = stateHash(next);
		const delta = diffState(previous, next, { seq: 2, baseHash, hash });
		assert.ok(delta, 'il cambiamento produce un delta');
		assert.equal(delta!.kind, 'state-delta');
		assert.equal(delta!.seq, 2);
		assert.equal(delta!.baseHash, baseHash);
		assert.equal(delta!.hash, hash);

		const projects = delta!.collections?.projects;
		assert.deepEqual(Object.keys(projects?.changed ?? {}).sort(), ['p2', 'p3'], 'solo le voci cambiate o nuove');
		assert.deepEqual(projects?.removed, ['p1']);
		assert.deepEqual(projects?.order, ['p3', 'p2'], 'il riordino viaggia come ordine delle chiavi');
		assert.equal(delta!.collections?.tasks, undefined, 'una sezione invariata non viaggia');
		assert.deepEqual(delta!.values?.state, next.state, 'le sezioni senza chiave viaggiano intere');

		const applied = applyStateDelta(previous, { seq: 1, hash: baseHash }, JSON.parse(JSON.stringify(delta)) as StateDelta);
		assert.equal(applied.ok, true);
		if (!applied.ok) return;
		assert.deepEqual(applied.state, next, 'lo stato ricostruito uguale in profondita al pieno');
		assert.deepEqual(applied.meta, { seq: 2, hash });
	});

	it('senza stato precedente si manda il pieno e un delta vuoto non si costruisce', () => {
		const next = snapshot();
		const hash = stateHash(next);
		assert.equal(diffState(null, next, { seq: 1, baseHash: '', hash }), null);
		assert.equal(diffState(next, structuredClone(next), { seq: 2, baseHash: hash, hash }), null);
	});

	it('un messaggio perso o una base diversa chiede lo stato pieno', () => {
		const previous = snapshot();
		const next = nextSnapshot(previous);
		const baseHash = stateHash(previous);
		const hash = stateHash(next);
		const delta = diffState(previous, next, { seq: 2, baseHash, hash })!;

		// Buco di sequenza: arriva il delta di seq 3 su uno stato fermo a seq 1.
		const later = { ...next, platform: 'windows' };
		const laterHash = stateHash(later);
		const skipped = diffState(next, later, { seq: 3, baseHash: hash, hash: laterHash })!;
		const gap = receiveStateDelta(previous, { seq: 1, hash: baseHash }, skipped);
		assert.equal('resync' in gap, true, 'sequenza mancante: serve il pieno');

		// Base diversa: il follower ha un altro stato da quello su cui e' stato calcolato.
		const otherBase = receiveStateDelta(previous, { seq: 1, hash: 'ffffffffffffffff' }, delta);
		assert.equal('resync' in otherBase, true, 'impronta di base diversa: serve il pieno');

		// Stato locale cambiato senza ricevere il delta: la base combacia con i
		// metadati, ma lo stato ricostruito non ha l'impronta attesa.
		const drifted = { ...structuredClone(previous), platform: 'linux' };
		const mismatch = receiveStateDelta(drifted, { seq: 1, hash: baseHash }, delta);
		assert.equal('resync' in mismatch, true, 'stato ricostruito diverso dal pieno: serve il pieno');
		if ('resync' in mismatch) assert.equal(mismatch.reason, 'hash');

		// Senza metadati (pagina appena ricaricata) non si applica nulla.
		const unknown = receiveStateDelta(previous, null, delta);
		assert.equal('resync' in unknown, true);
	});

	it('le voci senza chiave unica ripiegano sulla sezione intera', () => {
		const previous = { ...snapshot(), projects: [{ name: 'senza id' }] };
		const next = { ...previous, projects: [{ name: 'cambiato' }] };
		const baseHash = stateHash(previous);
		const hash = stateHash(next);
		const delta = diffState(previous, next, { seq: 2, baseHash, hash })!;
		assert.deepEqual(delta.collections?.projects, { full: next.projects });
		const applied = applyStateDelta(previous, { seq: 1, hash: baseHash }, delta);
		assert.equal(applied.ok, true);
		if (applied.ok) assert.deepEqual(applied.state, next);
	});
});
