/**
 * Corsie di un progetto di un'altra macchina (R-MI-06). Worktree e registro
 * delle corsie stanno sul disco della macchina che possiede il progetto: da
 * qui si chiede a lei di crearle, adottarle o archiviarle, e il record che
 * restituisce entra subito nella proiezione locale.
 */
import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { m } from '#lib/paraglide/messages.js';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import type { LaneRecord } from '#lib/stores/lanePersistence.ts';
import type { LaneArchiveOutcome } from '#lib/stores/lanes.svelte.ts';
import type { RemoteCommandData, RemoteLaneAction } from '$remote-protocol';
import type { LandResult } from './laneLanding.svelte';
import type { DeleteLaneOutcome } from './laneLifecycle';

async function send(project: Project, action: RemoteLaneAction): Promise<RemoteCommandData['lane_action']> {
	return linkStore.command<RemoteCommandData['lane_action']>(project.machineId ?? LOCAL_MACHINE, {
		kind: 'lane_action',
		projectId: project.hostProjectId ?? '',
		action
	});
}

/** Crea o adotta la corsia sull'host e la restituisce con l'id della tessera locale. */
export async function requestRemoteLane(
	project: Project,
	action: Extract<RemoteLaneAction, { op: 'create' | 'open_branch' | 'open_lab' }>,
	activate: boolean
): Promise<LaneRecord> {
	if (action.op === 'open_lab') requireLifecycleSupport(project);
	const data = await send(project, action);
	if (!data?.lane) throw new Error('The other machine did not return the lane');
	const lane = projectStore.adoptRemoteLane(project, data.lane as unknown as LaneRecord);
	if (activate) projectStore.setProjectLane(project.id, lane);
	return lane;
}

function requireLifecycleSupport(project: Project): void {
	const peer = linkStore.machineFor(project.machineId);
	// Un host precedente interpretava ogni op sconosciuta come archivio.
	if (!peer?.capabilities?.includes('lane-visibility/1')) {
		throw new Error(m.machines_error_incompatible({ machine: peer?.name ?? project.name }));
	}
}

export async function deleteRemoteWorktree(
	project: Project,
	target: string,
	options: { stopProcesses?: boolean; discardUnintegrated?: boolean; discardIgnored?: boolean }
): Promise<DeleteLaneOutcome> {
	requireLifecycleSupport(project);
	const data = await send(project, { ...options, op: 'delete_worktree', target });
	if (!data?.outcome) throw new Error(m.lane_error_not_found());
	if (data.lane?.laneId === target) projectStore.adoptRemoteLane(project, data.lane as unknown as LaneRecord);
	return data.outcome as unknown as DeleteLaneOutcome;
}

export async function setRemoteLaneClosed(project: Project, target: string, closed: boolean): Promise<LaneRecord> {
	requireLifecycleSupport(project);
	const data = await send(project, { op: 'visibility', target, closed });
	if (!data?.lane || data.lane.laneId !== target || data.lane.status !== (closed ? 'closed' : 'active')) {
		throw new Error(m.lane_error_not_found());
	}
	return projectStore.adoptRemoteLane(project, data.lane as unknown as LaneRecord);
}

export async function archiveRemoteLane(
	project: Project,
	action: Extract<RemoteLaneAction, { op: 'archive' }>
): Promise<LaneArchiveOutcome> {
	const data = await send(project, action);
	return data?.outcome as unknown as LaneArchiveOutcome;
}

export async function landRemoteLane(project: Project, action: Extract<RemoteLaneAction, { op: 'land' }>): Promise<LandResult> {
	const data = await send(project, action);
	if (!data?.outcome) throw new Error('The other machine did not return the integration result');
	const result = data.outcome as unknown as LandResult;
	// L'host puo' parlare un'altra lingua. Il testo per l'agente non e' testo per la GUI.
	if (action.interactive) {
		switch (result.kind) {
			case 'queued':
				result.agentText = result.reason === 'target_overlap'
					? m.l10n_state_landing_queued_local_changes({ files: result.files.join(', ') })
					: m.l10n_state_landing_queued_busy();
				break;
			case 'nothing':
				result.agentText = m.l10n_state_landing_nothing({ branch: result.targetBranch });
				break;
			case 'conflicts':
				result.agentText = m.lanereview_gate_conflicts();
				break;
			case 'awaiting_confirm':
				result.agentText = m.l10n_state_landing_awaiting_confirm();
				break;
			case 'error':
				result.agentText = m.l10n_state_landing_error({ error: result.error.message });
				break;
		}
	}
	return result;
}
