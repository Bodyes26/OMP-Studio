/**
 * PERF-029: il follower applica i delta dello stato dell'host e, quando un
 * passaggio e' perso (sequenza saltata, base diversa o impronta che non
 * combacia), chiede lo stato pieno con `link_host_snapshot` invece di
 * mostrare uno stato inventato.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { linkStore } from '../src/lib/backend/link.svelte.ts';
import { updateLinkedMachines } from '../src/lib/backend/ipc.ts';
import { diffState, stateHash, type StateDelta, type StateMeta } from '../src/lib/backend/stateDelta.ts';

const globals = globalThis as unknown as { window?: unknown };
let previousWindow: unknown;

afterEach(() => {
	globals.window = previousWindow;
});

function state(platform: string, name: string) {
	return {
		version: 1,
		platform,
		projectRoot: '/progetti',
		projects: [{ id: 'p1', name, canonicalProjectPath: '/progetti/p1', lane: { laneId: 'main', workspacePath: '/progetti/p1' } }],
		lanes: [],
		tasks: [],
		sessions: [],
		laneStates: [],
		state: { projects: [] },
		linkDecisions: [],
		openItems: [],
		executionClaims: [],
		executionChoices: []
	};
}

function settle(): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setImmediate(resolve);
	return promise;
}

interface LinkInternals {
	hosts: Record<string, unknown>;
	hostMeta: Map<string, StateMeta>;
	applyHostDelta(machine: string, delta: StateDelta): void;
}

describe('Stato condiviso fra macchine: delta e ripresa (PERF-029)', () => {
	it('un messaggio perso chiede lo stato pieno con link_host_snapshot', async () => {
		const first = state('macos', 'uno');
		const second = state('macos', 'due');
		const third = state('linux', 'tre');
		const hash1 = stateHash(first);
		const hash2 = stateHash(second);
		const hash3 = stateHash(third);
		const full = { seq: 3, hash: hash3, state: third };
		const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
		previousWindow = globals.window;
		globals.window = {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			__TAURI_INTERNALS__: {
				transformCallback: () => 1,
				invoke: async (cmd: string, args: Record<string, unknown>) => {
					calls.push({ cmd, args });
					if (cmd === 'link_invoke') return full;
					return 1;
				}
			}
		};
		updateLinkedMachines([
			{ id: 'mac', online: true, compatible: true, capabilities: ['state-delta/1', 'git-panel-read/1'] }
		]);
		const internals = linkStore as unknown as LinkInternals;
		internals.hosts = { mac: first };
		internals.hostMeta = new Map([['mac', { seq: 1, hash: hash1 }]]);
		// Il follower e' rimasto a seq 1: il delta di seq 3 non ha la base giusta.
		const skipped = diffState(second, third, { seq: 3, baseHash: hash2, hash: hash3 })!;
		internals.applyHostDelta('mac', skipped);
		await settle();
		await settle();

		const resync = calls.find((call) => call.cmd === 'link_invoke');
		assert.ok(resync, 'chiede lo stato pieno');
		assert.equal(resync!.args.command, 'link_host_snapshot');
		assert.equal(resync!.args.machine, 'mac');
		assert.deepEqual(internals.hosts.mac, third, 'lo stato pieno riporta il follower allineato');
		assert.deepEqual(internals.hostMeta.get('mac'), { seq: 3, hash: hash3 });
	});

	it('un delta contiguo si applica senza chiedere lo stato pieno', () => {
		const first = state('macos', 'uno');
		const second = state('macos', 'due');
		const hash1 = stateHash(first);
		const hash2 = stateHash(second);
		const calls: Array<{ cmd: string }> = [];
		previousWindow = globals.window;
		globals.window = {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			__TAURI_INTERNALS__: {
				transformCallback: () => 1,
				invoke: async (cmd: string) => {
					calls.push({ cmd });
					return 1;
				}
			}
		};
		const internals = linkStore as unknown as LinkInternals;
		internals.hosts = { mac: first };
		internals.hostMeta = new Map([['mac', { seq: 1, hash: hash1 }]]);
		const delta = diffState(first, second, { seq: 2, baseHash: hash1, hash: hash2 })!;
		internals.applyHostDelta('mac', delta);
		assert.deepEqual(internals.hosts.mac, second);
		assert.deepEqual(internals.hostMeta.get('mac'), { seq: 2, hash: hash2 });
		assert.equal(calls.length, 0, 'nessuna richiesta di stato pieno');
	});
});
