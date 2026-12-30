import { untrack } from 'svelte';
import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import type { Project } from '#lib/stores/projects.svelte.ts';
import { MAIN_LANE_ID, type ProjectId } from '#lib/types/lanes.ts';
import { laneLabel } from './laneLabel';

/**
 * Etichetta di una corsia risolta dagli store: la stessa che mostra la barra
 * dei rami (RAM-003). Per la Principale il ramo viene dallo stato Git della
 * copia principale, cosi' «main» resta «main» anche nel Companion.
 */
export function laneLabelFor(
	project: Project | null | undefined,
	laneId?: string | null,
	machineId?: string | null
): string {
	const id = laneId?.trim() || MAIN_LANE_ID;
	const record = project
		? laneStore.lanesFor(project.id as ProjectId).find((lane) => lane.laneId === id)
		: undefined;
	let branch = record?.branch ?? null;
	if (project && id === MAIN_LANE_ID) {
		const machine = (project.machineId ?? machineId ?? LOCAL_MACHINE) as MachineId;
		const path = project.canonicalProjectPath;
		// Lo snapshot Git cambia a ogni evento del repository: chi chiama da un
		// effetto resta agganciato solo all'overview dei rami, piu' stabile.
		const head = path ? untrack(() => gitStateStore.snapshotFor(path, machine)?.branch) : null;
		const primary = head || branchStore.overviewFor(project)?.primaryBranch || null;
		branch = primary || branch || (project.lane.laneId === MAIN_LANE_ID ? project.lane.branch : null);
	}
	return laneLabel({
		laneId: id,
		kind: record?.kind ?? null,
		branch,
		title: record?.title ?? (project?.lane.laneId === id ? project.lane.title : null)
	});
}
