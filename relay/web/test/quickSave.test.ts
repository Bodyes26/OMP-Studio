import './setup.ts';
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { connection } from '../src/connection.svelte.ts';
import { workSheet } from '../src/work.svelte.ts';
import type { HostSummary, RemoteProject, RemoteTask } from '../../src/protocol.ts';

const original = { hosts: connection.hosts, hostStates: connection.hostStates, sendCommand: connection.sendCommand };

function project(id: string, name: string, lastUsedAt: number): RemoteProject {
	return {
		id,
		name,
		identity: 'origin:acme/shared',
		hue: 0,
		active: true,
		lanes: [],
		attention: [],
		tasks: [],
		autoDispatch: false,
		canRunTask: true,
		runBlockReason: null,
		lastUsedAt
	};
}

function host(id: string, name: string): HostSummary {
	return {
		id,
		name,
		online: true,
		platform: 'macos',
		appVersion: '1.0.0',
		features: ['task_edit', 'task_options', 'run_task'],
		pairedAt: 0,
		lastSeenAt: null
	};
}

beforeEach(() => {
	connection.hosts = [
		host('mac', 'Mac'),
		host('pc', 'PC')
	];
	connection.hostStates = {
		mac: {
			seq: 1,
			receivedAt: 0,
			state: {
				projects: [project('p-mac', 'Progetto condiviso', 100)],
				quota: null,
				linkMachineId: 'machine-mac',
				linkPeerIds: ['machine-pc']
			}
		},
		pc: {
			seq: 1,
			receivedAt: 0,
			state: {
				projects: [project('p-pc', 'Progetto condiviso', 900)],
				quota: null,
				linkMachineId: 'machine-pc',
				linkPeerIds: ['machine-mac']
			}
		}
	};
});

afterEach(() => {
	workSheet.close();
	Object.assign(connection, original);
});

it('R-REM-19: il salvataggio rapido conta la coda unica, non quella di una copia', () => {
	const task = (id: string, status: 'queued' | 'in_progress', updatedAt: number): RemoteTask => ({
		id, status, updatedAt, title: id, prompt: id, position: 0, schedule: null, resume: false, next: false
	});
	const states = connection.hostStates;
	// `a` e' replicato, `b` e' gia' partito sul PC, `c` non e' ancora arrivato al PC.
	states.mac!.state.projects[0]!.tasks = [task('a', 'queued', 1), task('b', 'queued', 1), task('c', 'queued', 1)];
	states.pc!.state.projects[0]!.tasks = [task('a', 'queued', 1), task('b', 'in_progress', 2)];

	expect(workSheet.projects).toHaveLength(1);
	expect(workSheet.queuedCounts.get(workSheet.projects[0]!)).toBe(2);
});

it('RemoteCompanion-01: lo staging usa il progetto della copia proposta, non l id della chat', async () => {
	const calls: Array<{ hostId: string; command: { kind: string; projectId?: string } }> = [];
	connection.sendCommand = async (hostId, command) => {
		calls.push({ hostId, command: command as { kind: string; projectId?: string } });
		if (command.kind === 'stage_attachment') {
			return {
				path: `/disco/${hostId}/${command.projectId}/${command.fileName}`,
				name: command.fileName,
				size: 1
			};
		}
		if (command.kind === 'create_task') return { taskId: 't1' };
		return null;
	};

	workSheet.openQuickSave({
		hostId: 'mac',
		projectId: 'p-mac',
		prompt: 'Riassumi la foto',
		role: null,
		modelSelector: null,
		modelLabel: null,
		thinking: null,
		images: [{ name: 'foto.png', base64: 'aGVsbG8=', mimeType: 'image/png' }]
	});

	// La macchina proposta e la copia PC (ultima usata): lo sheet cambia host.
	await workSheet.quickSave('p-mac');

	const stage = calls.find((call) => call.command.kind === 'stage_attachment');
	expect(stage).toBeDefined();
	expect(stage!.hostId).toBe('pc');
	expect(stage!.command.projectId).toBe('p-pc');

	const create = calls.find((call) => call.command.kind === 'create_task');
	expect(create).toBeDefined();
	expect(create!.hostId).toBe('pc');
	expect(create!.command.projectId).toBe('p-pc');
});
