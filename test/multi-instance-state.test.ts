/**
 * Stato delle corsie e dei task quando lo stesso progetto vive su due macchine:
 * aperture pubblicate, corsia remota lasciata e task replicati.
 */
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { laneOrchestrator } from '../src/lib/lanes/laneOrchestrator.svelte.ts';
import { laneRecordFromAgentLane, type LaneRecord } from '../src/lib/stores/lanePersistence.ts';
import { laneStore } from '../src/lib/stores/lanes.svelte.ts';
import { collectLocalOpenItems } from '../src/lib/stores/openItemsSnapshot.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import { waitingScheduled } from '../src/lib/quota/scheduleQueue.ts';
import { canonicalProjectPath, createMainLane, laneId, projectId } from '../src/lib/types/lanes.ts';

const ID = projectId('mac::p');
const main = () => createMainLane(ID, canonicalProjectPath('/repos/app'), 'gui');
const worktree = (id: string, status: LaneRecord['status']): LaneRecord => ({
	...laneRecordFromAgentLane(main()), laneId: laneId(id), title: id, status, openFiles: [`${id}.ts`]
});

const savedLanes = laneStore.lanes;
afterEach(() => {
	laneStore.lanes = savedLanes;
	projectStore.remoteLanes = {};
});

it('le corsie chiuse o archiviate non risultano gia\' aperte per le altre macchine', () => {
	laneStore.lanes = [worktree('wt-1', 'active'), worktree('wt-2', 'closed'), worktree('wt-3', 'archived')];
	const items = collectLocalOpenItems([{ id: ID, lane: main() } as Project]);
	assert.deepEqual(items.flatMap((item) => item.lanes.map((lane) => lane.laneId)), ['wt-1']);
});

it('lasciare una corsia remota conserva i file aperti qui', async () => {
	const record = worktree('wt-1', 'active');
	projectStore.remoteLanes = { [ID]: [record] };
	const project = { id: ID, machineId: 'mac', lane: { ...record, openFiles: ['nuovo.ts'], activeFile: 'nuovo.ts' } };
	await laneOrchestrator.saveLaneSnapshot(project as unknown as Project);
	assert.deepEqual(laneStore.lanesFor(ID)[0].openFiles, ['nuovo.ts']);
});

it('un task programmato replicato su due code conta una volta', () => {
	const queue = ['a', 'b', 'a'].map((id) => ({
		id, status: 'queued', schedule: { kind: 'at', notBefore: 2, setAt: 1, origin: 'user' }
	})) as unknown as Parameters<typeof waitingScheduled>[0];
	assert.deepEqual(waitingScheduled(queue, () => 'waiting').map((task) => task.id), ['a', 'b']);
});
