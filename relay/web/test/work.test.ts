import './setup.ts';
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { connection } from '../src/connection.svelte.ts';
import { workSheet } from '../src/work.svelte.ts';
import type { RemoteProject } from '../../src/protocol.ts';

const original = { hosts: connection.hosts, hostStates: connection.hostStates, sendCommand: connection.sendCommand };
function project(id: string): RemoteProject {
	return { id, name: id, identity: id, hue: 0, active: true, lanes: [], attention: [], tasks: [], autoDispatch: false, canRunTask: true, runBlockReason: null };
}

beforeEach(() => {
	connection.hosts = ['mac', 'pc'].map((id) => ({ id, name: id, online: id === 'mac', platform: 'macos', appVersion: '1', features: ['run_task', 'task_edit'], pairedAt: 0, lastSeenAt: null }));
	connection.hostStates = Object.fromEntries(['mac', 'pc'].map((id) => [id, {
		seq: 1, receivedAt: 0, state: {
			projects: id === 'mac' ? [project('shared'), project('solo')] : [project('shared')],
			quota: null, linkMachineId: id, linkPeerIds: [id === 'mac' ? 'pc' : 'mac']
		}
	}]));
});
afterEach(() => {
	workSheet.close();
	Object.assign(connection, original);
});

it('cambiando progetto non assegna il lavoro alla macchina offline del precedente', () => {
	workSheet.openNew({ hostId: 'mac', projectId: 'shared' });
	workSheet.applyMachine('pc');
	expect(workSheet.machineId).toBe('pc');
	workSheet.setProject('solo');
	expect(workSheet.machineId).toBeNull();
	expect(workSheet.displayMachineName).toBe('mac');
});

it('un avvio interrotto su host precedente ritenta lo stesso lavoro, senza ricrearlo', async () => {
	workSheet.openNew({ hostId: 'mac', projectId: 'solo' });
	workSheet.prompt = 'Analizza';
	const requests: string[] = [];
	connection.sendCommand = async (_, command) => {
		requests.push(command.kind === 'run_task' ? `run:${command.taskId}` : command.kind);
		if (command.kind === 'create_task') return { taskId: 'id1' };
		throw { code: 'timeout' };
	};
	await workSheet.start();
	workSheet.project!.tasks = [{ id: 'id1', title: 'Analizza', prompt: 'Analizza', position: 0, status: 'queued', schedule: null, resume: false, next: false }];
	await workSheet.start();
	expect(requests).toEqual(['create_task', 'run:id1', 'run:id1']);
});
