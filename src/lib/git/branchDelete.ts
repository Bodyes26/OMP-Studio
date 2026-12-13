/**
 * Eliminazione di un ramo che puo' essere ancora in un worktree.
 *
 * Il comando Git rifiuta un ramo in checkout. La barra dei rami e la colonna
 * Git devono quindi passare da qui: si archivia la corsia (tenendo il ramo) e
 * poi si cancella; se Git rifiuta, il worktree viene ricreato invece di
 * lasciare l'utente senza corsia.
 */
import { m } from '#lib/paraglide/messages.js';
import { gitApiFor, type BranchDeleteResult } from '#lib/git/api.ts';
import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import type { Project } from '#lib/stores/projects.svelte.ts';
import type { LaneId, ProjectId } from '#lib/types/lanes.ts';

export interface DeleteBranchOptions {
	/** Il chiamante ha gia' verificato il merge (RAM-015): il ramo non e' protetto. */
	force?: boolean;
	remote?: string | null;
}

export async function deleteBranchFlow(
	project: Project,
	branch: string,
	options: DeleteBranchOptions = {}
): Promise<BranchDeleteResult> {
	const canonical = project.canonicalProjectPath;
	if (!canonical) throw new Error(m.lane_error_create_without_path());
	const lane = laneStore
		.lanesFor(project.id as ProjectId)
		.find(
			(candidate) =>
				candidate.kind === 'git' &&
				candidate.laneId !== 'main' &&
				candidate.branch === branch &&
				candidate.status !== 'archived'
		);
	let archived = false;
	if (lane) {
		const outcome = await laneStore.archiveLane(
			project.id as ProjectId,
			lane.laneId as LaneId,
			'rejected',
			{ stopProcesses: true }
		);
		if (outcome.kind !== 'archived') {
			throw new Error(
				outcome.kind === 'processes-active'
					? m.branch_notice_bring_blocked()
					: outcome.diagnosis.message
			);
		}
		archived = true;
	}
	const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
	try {
		return await gitApiFor(machine).deleteBranch(
			canonical,
			branch,
			options.force ?? false,
			options.remote ?? null
		);
	} catch (error) {
		if (archived) {
			// La cancellazione non e' riuscita: la corsia torna su disco. Meglio
			// un worktree da riusare che una pill sparita con il ramo ancora vivo.
			await laneOrchestrator
				.openBranchLane(project, { branch, kind: 'local', activate: false })
				.catch(() => undefined);
		}
		throw error;
	}
}
