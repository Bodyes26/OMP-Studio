/**
 * PERF-020: cambiare corsia senza modifiche a file aperti e superficie non deve
 * riscrivere lanes.json; un burst di modifiche si coalesce in una scrittura.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { laneStore } from '../src/lib/stores/lanes.svelte.ts';
import { laneOrchestrator } from '../src/lib/lanes/laneOrchestrator.svelte.ts';
import { laneRecordFromAgentLane } from '../src/lib/stores/lanePersistence.ts';
import {
	canonicalProjectPath,
	createMainLane,
	projectId,
	type ProjectId
} from '../src/lib/types/lanes.ts';
import type { Project } from '../src/lib/stores/projects.svelte.ts';

const PROJECT = projectId('project-perf-020');

interface FakeIpc {
	writes: unknown[];
}

function installIpc(ipc: FakeIpc): () => void {
	const globals = globalThis as unknown as { window?: unknown };
	const previous = globals.window;
	globals.window = {
		setTimeout: globalThis.setTimeout.bind(globalThis),
		clearTimeout: globalThis.clearTimeout.bind(globalThis),
		setInterval: globalThis.setInterval.bind(globalThis),
		clearInterval: globalThis.clearInterval.bind(globalThis),
		addEventListener() {},
		removeEventListener() {},
		__TAURI_INTERNALS__: {
			invoke: async (command: string, args: Record<string, unknown>) => {
				if (command === 'lanes_store_write_atomic') ipc.writes.push(args.document);
				if (command === 'lanes_store_backup') return '/tmp/lanes.backup.json';
				return null;
			}
		}
	};
	return () => {
		if (previous === undefined) delete globals.window;
		else globals.window = previous;
	};
}

function fixture() {
	const base = createMainLane(PROJECT, canonicalProjectPath('/repos/app'), 'gui');
	base.openFiles = ['src/a.ts'];
	base.activeFile = 'src/a.ts';
	const record = laneRecordFromAgentLane(base);
	const project = { id: PROJECT, lane: base } as Project;
	return { project, record };
}

describe('PERF-020: salvataggio corsie senza novita', () => {
	const savedLanes = laneStore.lanes;
	const savedRevision = laneStore.revision;

	beforeEach(() => {
		laneStore.lanes = [];
	});

	afterEach(() => {
		laneStore.lanes = savedLanes;
		laneStore.revision = savedRevision;
	});

	it('cambiare corsia senza modifiche non scrive lanes.json', async () => {
		await laneStore.init();
		const ipc: FakeIpc = { writes: [] };
		const restore = installIpc(ipc);
		const { project, record } = fixture();
		laneStore.lanes = [record];
		try {
			await laneOrchestrator.saveLaneSnapshot(project);
			await laneStore.updateLane(PROJECT as ProjectId, record.laneId, {
				openFiles: [...record.openFiles],
				activeFile: record.activeFile,
				surface: record.surface
			});
			await laneStore.flush();
			assert.equal(ipc.writes.length, 0);
		} finally {
			restore();
		}
	});

	it('un burst di modifiche produce una sola scrittura con l ultimo stato', async () => {
		await laneStore.init();
		const ipc: FakeIpc = { writes: [] };
		const restore = installIpc(ipc);
		const { record } = fixture();
		laneStore.lanes = [record];
		try {
			const first = laneStore.updateLane(PROJECT as ProjectId, record.laneId, { activeFile: 'src/b.ts' });
			const second = laneStore.updateLane(PROJECT as ProjectId, record.laneId, { activeFile: 'src/c.ts' });
			await laneStore.flush();
			await Promise.all([first, second]);
			assert.equal(ipc.writes.length, 1);
			const document = ipc.writes[0] as { lanes: Array<{ activeFile: string | null }> };
			assert.equal(document.lanes.find((lane) => lane.laneId === record.laneId)?.activeFile, 'src/c.ts');
		} finally {
			restore();
		}
	});
});
