/**
 * Eliminazione di un ramo che puo' essere ancora in un worktree.
 *
 * Il comando Git rifiuta un ramo in checkout. La barra dei rami e la colonna
 * Git passano da qui: per un worktree gestito da Studio il backend libera da
 * solo il checkout dopo aver verificato l'integrazione, quindi la corsia si
 * archivia solo DOPO il successo. Archiviare prima e farsi rifiutare il ramo
 * (non integrato, sporco, lock) lasciava l'utente senza worktree e senza un
 * modo di riaprirlo. L'unica eccezione e' un worktree adottato fuori dalle
 * cartelle Studio: Git non lo libera, quindi va chiuso prima e ripristinato
 * se la cancellazione poi fallisce.
 */
import { m } from '#lib/paraglide/messages.js';
import { gitApiFor, type BranchDeleteResult, type GitOpError } from '#lib/git/api.ts';
import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import { restoreWorktreeLane } from '#lib/lanes/laneLifecycle.ts';
import { stopLaneProcesses } from '#lib/lanes/processSupervisor.ts';
import type { Project } from '#lib/stores/projects.svelte.ts';
import type { LaneId, ProjectId } from '#lib/types/lanes.ts';

export interface DeleteBranchOptions {
	/** Il chiamante ha gia' verificato il merge (RAM-015): il ramo non e' protetto. */
	force?: boolean;
	remote?: string | null;
	/** Consenso esplicito a eliminare file ignorati del worktree del ramo. */
	discardIgnored?: boolean;
}

export async function deleteBranchFlow(
	project: Project,
	branch: string,
	options: DeleteBranchOptions = {}
): Promise<BranchDeleteResult> {
	const canonical = project.canonicalProjectPath;
	if (!canonical) throw new Error(m.lane_error_create_without_path());
	const ownerProjectId = project.id as ProjectId;
	const lane = laneStore
		.lanesFor(ownerProjectId)
		.find(
			(candidate) =>
				candidate.kind === 'git' &&
				candidate.laneId !== 'main' &&
				candidate.branch === branch &&
				candidate.status !== 'archived'
		);
	let archived = false;
	// Un worktree adottato vive fuori dalle cartelle `.omp-wt-*`: Git lo
	// rifiuterebbe in checkout e il backend non lo libera da solo. Si chiude
	// prima (i file sporchi o i processi fermano tutto) e si ripristina sotto.
	if (lane?.adopted === true) {
		const outcome = await laneOrchestrator.archiveLane(ownerProjectId, lane.laneId as LaneId, 'rejected', {
			stopProcesses: true,
			discardIgnored: options.discardIgnored === true
		});
		if (outcome.kind !== 'archived') {
			if (outcome.kind === 'cleanup-pending' && outcome.diagnosis.code === 'ignored_files') {
				throw {
					code: 'ignored_files',
					message: outcome.diagnosis.message,
					detail: outcome.diagnosis.detail ?? undefined
				} satisfies GitOpError;
			}
			throw new Error(
				outcome.kind === 'processes-active'
					? m.branch_notice_bring_blocked()
					: outcome.diagnosis.message
			);
		}
		archived = true;
	}
	const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
	// Il backend libera il checkout gestito senza fermare agenti o terminali:
	// vanno arrestati prima, come faceva la vecchia archiviazione, altrimenti
	// resterebbero vivi su una cartella cancellata (o bloccherebbero Git).
	if (lane && !archived && lane.status !== 'closed' && machine === LOCAL_MACHINE) {
		const stopped = await stopLaneProcesses(ownerProjectId, lane.laneId as LaneId).catch(() => null);
		if (stopped && stopped.remaining.length > 0) throw new Error(m.branch_notice_bring_blocked());
	}
	try {
		const result = await gitApiFor(machine).deleteBranch(
			canonical,
			branch,
			options.force ?? false,
			options.remote ?? null,
			options.discardIgnored === true
		);
		if (lane && !archived) {
			// Riuscita la cancellazione, il checkout gestito e' gia' stato
			// liberato dal backend: ora il record puo' sparire senza rischi.
			const outcome = await laneOrchestrator.archiveLane(
				ownerProjectId,
				lane.laneId as LaneId,
				'rejected',
				{ stopProcesses: true }
			);
			if (outcome.kind !== 'archived') {
				console.warn(
					'Ramo eliminato ma corsia non archiviata:',
					outcome.kind === 'processes-active'
						? m.branch_notice_bring_blocked()
						: outcome.diagnosis.message
				);
				await laneStore
					.updateLane(ownerProjectId, lane.laneId as LaneId, {
						recoveryState: 'cleanup_pending'
					})
					.catch(() => undefined);
			}
		}
		return result;
	} catch (error) {
		if (archived && lane) {
			// La cancellazione non e' riuscita: il worktree rimosso torna dal
			// ramo. Meglio una corsia da riusare che una pill sparita.
			await restoreWorktreeLane(project, lane.laneId as LaneId).catch(() => false);
		}
		throw error;
	}
}
