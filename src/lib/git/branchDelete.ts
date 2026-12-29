/**
 * Eliminazione di un ramo, dalla barra e dalla colonna Git.
 *
 * Il ramo passa dall'archivio dei chiusi (RAM-038): cartella e ramo si tolgono
 * insieme e per 30 giorni «Tutti i rami» li ripristina, file locali compresi.
 * Fa eccezione una cartella creata fuori da Studio, che va chiusa prima e
 * rimessa al suo posto se la cancellazione poi fallisce.
 */
import { m } from '#lib/paraglide/messages.js';
import { gitApiFor, type BranchDeleteResult, type GitOpError } from '#lib/git/api.ts';
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
import { closedBranches } from '#lib/lanes/closedBranches.svelte.ts';
import { worktreeErrorCode, worktreeErrorMessage } from '#lib/lanes/laneCleanup.ts';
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
	const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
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
	const overview = await gitApiFor(machine).overview(canonical);
	const info = overview.branches.find((candidate) => candidate.name === branch);
	if (!info || info.isDefault || info.isPrimary) {
		throw { code: 'protected', message: m.lanestrip_branch_delete_protected() } satisfies GitOpError;
	}
	if (!options.force && !info.mergedIntoBase) {
		throw { code: 'not_merged', message: m.lanestrip_branch_delete_unmerged() } satisfies GitOpError;
	}
	let closedId: string;
	try {
		closedId = (await closedBranches.close(project, {
			branch,
			expectedTip: info.tip,
			title: lane?.title ?? branch,
			reason: info.mergedIntoBase ? 'integrated' : 'deleted'
		})).id;
	} catch (error) {
		// Una cartella creata a mano fuori da Studio la toglie solo il flusso
		// che la chiude prima del ramo e la rimette se qualcosa va storto.
		if (worktreeErrorCode(error) !== 'unmanaged_worktree') throw error;
		return deleteExternalBranch(project, canonical, branch, lane, options);
	}
	if (lane) {
		await laneOrchestrator
			.archiveLane(ownerProjectId, lane.laneId as LaneId, 'rejected', { stopProcesses: true })
			.catch((error) => console.warn('Ramo eliminato ma scheda non archiviata:', error));
	}
	const upstream = overview.remoteBranches.find((candidate) => candidate.ref === info.upstream)
		?? overview.remoteBranches.find((candidate) => candidate.remote === options.remote && candidate.name === branch);
	if (!options.remote || !upstream) return { deletedLocal: true, deletedRemote: false, remoteError: null };
	try {
		await invoke('worktree_closed_delete_remote', {
			args: { projectPath: canonical, id: closedId, remote: upstream.remote, branch: upstream.name, tip: upstream.tip }
		}, { machine });
		return { deletedLocal: true, deletedRemote: true, remoteError: null };
	} catch (error) {
		return { deletedLocal: true, deletedRemote: false, remoteError: worktreeErrorMessage(error, String(error)) };
	}
}

async function deleteExternalBranch(
	project: Project,
	canonical: string,
	branch: string,
	lane: LaneRecord | undefined,
	options: DeleteBranchOptions
): Promise<BranchDeleteResult> {
	const ownerProjectId = project.id as ProjectId;
	const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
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
