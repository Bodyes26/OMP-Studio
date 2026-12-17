/**
 * Ramo richiesto da un task (CMP-020/022): si registra con il task, ma ramo e
 * worktree nascono solo alla partenza effettiva. Questo modulo decide dove
 * eseguire il task su un ramo esistente o nuovo riusando i flussi delle corsie
 * (RAM-004/007/016/017/018/021), senza toccare il lavoro in corso:
 *
 * - ramo gia' in una corsia (anche chiusa): si riusa o si riapre, mai una
 *   seconda cartella sullo stesso ramo;
 * - ramo della copia principale: solo se la Principale e' ferma, altrimenti
 *   si blocca (non si interrompe chi lavora);
 * - ramo esistente altrove: worktree dedicato che lo adotta/collega;
 * - ramo mancante: si crea il ramo (senza checkout) dalla base risolta e poi
 *   il worktree; se l'apertura fallisce il ramo appena creato si rimuove con
 *   `branch -d`, mai forzato.
 */

import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { gitApiFor, isGitOpError } from '#lib/git/api.ts';
import { m } from '#lib/paraglide/messages.js';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import type { LaneRecord } from '#lib/stores/lanePersistence.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import {
	type AgentLane,
	type AgentSurface,
	type LaneOrigin,
	type ProjectId
} from '#lib/types/lanes.ts';
import {
	isValidBranchName,
	type BranchEntry,
	type BranchLaneCandidate
} from './agentLaneRoutes';
import { fetchWorktreeBranches, type WorktreeListBranchesOutcome } from './branchFilter';
import { laneOrchestrator } from './laneOrchestrator.svelte';
import { isMainBusy, mainLaneReservations } from './queueDispatch';
import { planTaskBranchStart, type TaskBranchStartPlan } from './taskBranchPlan';

export {
	planTaskBranchStart,
	newBranchBase,
	type TaskBranchStartInput,
	type TaskBranchStartPlan
} from './taskBranchPlan';

export interface TaskBranchLaneOptions {
	/** Porta il fuoco sulla corsia aperta (Ctrl+click / Avvia e apri). */
	follow?: boolean;
	surface?: AgentSurface;
	/** `auto` quando la corsia nasce dall'auto-avvio: occupa lo slot automatico. */
	origin?: LaneOrigin;
}

export type TaskBranchLaneOutcome =
	| {
			kind: 'lane';
			lane: AgentLane | LaneRecord;
			/** Ramo effettivo della corsia. */
			branch: string;
			/** La corsia e' la Principale: il chiamante applica cancello e riserva. */
			main: boolean;
			/** La corsia e' nata per questo avvio: in caso di consegna fallita va chiusa. */
			createdLane: boolean;
			/** Il ramo e' stato creato da questo avvio: se la consegna fallisce va tolto. */
			createdBranch: boolean;
	  }
	| { kind: 'blocked'; reason: string }
	| { kind: 'failed'; message: string };

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
		return error.message;
	}
	return String(error);
}

function laneCandidates(lanes: readonly LaneRecord[]): BranchLaneCandidate[] {
	return lanes.map((lane) => ({
		laneId: lane.laneId,
		branch: lane.branch,
		kind: lane.kind,
		status: lane.status
	}));
}

function planFailure(plan: Extract<TaskBranchStartPlan, { kind: 'error' }>): TaskBranchLaneOutcome {
	if (plan.code === 'invalid') {
		return { kind: 'failed', message: m.task_branch_invalid({ branch: plan.branch }) };
	}
	return { kind: 'blocked', reason: m.task_branch_primary_busy({ branch: plan.branch }) };
}

/**
 * Elimina un ramo creato appena per il task e mai arrivato a una sessione.
 * Solo `branch -d` (nessun force): se Git non lo considera sicuro il ramo
 * resta, meglio un ramo vuoto che perdere lavoro altrui. Da chiamare dopo aver
 * chiuso l'eventuale worktree che lo aveva in checkout.
 */
export async function deleteCreatedTaskBranch(project: Project, branch: string): Promise<void> {
	const path = project.canonicalProjectPath;
	const name = branch.trim();
	if (!path || !name || projectStore.isRemote(project)) return;
	const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
	try {
		await gitApiFor(machine).deleteBranch(path, name, false, null);
	} catch (error) {
		console.warn(`Ramo del task non eliminato dopo la partenza fallita: ${name}`, error);
	}
	void branchStore.refresh(project, true);
}

/**
 * Predispone la corsia del ramo richiesto dal task sul progetto locale che
 * esegue davvero il lavoro. Non spedisce il prompt: il chiamante passa la
 * corsia a `dispatchTaskInLane` e, se la consegna fallisce, chiude la corsia
 * creata e, solo se `createdBranch`, chiama `deleteCreatedTaskBranch`.
 */
export async function resolveTaskBranchLane(
	project: Project,
	rawBranch: string,
	options: TaskBranchLaneOptions = {}
): Promise<TaskBranchLaneOutcome> {
	const branch = rawBranch.trim();
	if (!branch || !isValidBranchName(branch)) {
		return { kind: 'failed', message: m.task_branch_invalid({ branch }) };
	}
	const path = project.canonicalProjectPath;
	if (!path) return { kind: 'failed', message: m.task_branch_no_git() };
	// Il ramo si predispone sulla copia che esegue il task: gli avvii verso
	// un'altra copia arrivano qui solo dopo `run_task` sull'host (RAM-017).
	if (projectStore.isRemote(project)) {
		return { kind: 'failed', message: m.task_branch_remote_copy() };
	}
	const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
	const git = gitApiFor(machine);

	let list: WorktreeListBranchesOutcome;
	try {
		list = await fetchWorktreeBranches(path, machine);
	} catch (error) {
		console.warn('Lettura dei rami per il task fallita:', error);
		return { kind: 'failed', message: m.task_branch_list_failed() };
	}

	// Il default del repository serve solo per la base di un ramo nuovo: se la
	// lettura fallisce non blocca l'avvio, si ripiega sui rami convenzionali.
	let overview = branchStore.overviewFor(project);
	if (!overview) {
		try {
			overview = await git.overview(path);
		} catch (error) {
			console.warn('Overview dei rami non disponibile per la base:', error);
		}
	}
	const primaryBranch = list.primaryBranch?.trim() || overview?.primaryBranch?.trim() || 'main';
	const defaultBranch = overview?.defaultBranch ?? null;

	const mainLane = laneOrchestrator.mainLaneRecord(project);
	const mainIdle =
		!mainLaneReservations.isReserved(String(project.id)) &&
		!isMainBusy(laneOrchestrator.laneDispatchSnapshots(project, 'manual')) &&
		!laneOrchestrator.laneBusy(project, mainLane);

	const planNow = (branches: readonly BranchEntry[]): TaskBranchStartPlan =>
		planTaskBranchStart({
			branch,
			lanes: laneCandidates(laneStore.lanesFor(project.id as ProjectId)),
			branches,
			primaryBranch,
			defaultBranch,
			mainIdle
		});

	let plan = planNow(list.branches);
	if (plan.kind === 'error') return planFailure(plan);

	let createdBranch = false;
	if (plan.kind === 'create') {
		try {
			// Nessun checkout: la copia principale resta sul suo ramo e sul suo
			// lavoro anche mentre si crea il ramo nuovo (RAM-004).
			await git.createBranch(path, plan.branch, plan.base, false);
			createdBranch = true;
			void branchStore.refresh(project, true);
		} catch (error) {
			if (!isGitOpError(error) || error.code !== 'already_exists') {
				return {
					kind: 'failed',
					message: m.task_branch_create_failed({
						branch: plan.branch,
						reason: errorMessage(error)
					})
				};
			}
			// Colpo di mano fra la lettura e la creazione: il ramo ora esiste,
			// si rilegge e lo si riusa invece di duplicarlo o fallire.
			try {
				list = await fetchWorktreeBranches(path, machine);
			} catch (readError) {
				console.warn('Rilettura dei rami dopo collisione fallita:', readError);
				return { kind: 'failed', message: m.task_branch_list_failed() };
			}
			plan = planNow(list.branches);
			if (plan.kind === 'error') return planFailure(plan);
			if (plan.kind === 'create') {
				return {
					kind: 'failed',
					message: m.task_branch_create_failed({
						branch: plan.branch,
						reason: errorMessage(error)
					})
				};
			}
		}
	}

	if (plan.kind === 'main') {
		return {
			kind: 'lane',
			lane: mainLane,
			branch: plan.branch || primaryBranch,
			main: true,
			createdLane: false,
			createdBranch: false
		};
	}

	if (plan.kind === 'reuse') {
		const lanes = laneStore.lanesFor(project.id as ProjectId);
		const existing = lanes.find((lane) => lane.laneId === plan.laneId);
		if (!existing) {
			return { kind: 'failed', message: m.task_branch_lane_missing({ branch: plan.branch }) };
		}
		if (existing.status !== 'closed' && laneOrchestrator.laneBusy(project, existing)) {
			return {
				kind: 'blocked',
				reason: m.task_branch_lane_busy({ branch: plan.branch, lane: existing.title || existing.laneId })
			};
		}
		let lane: LaneRecord = existing;
		if (plan.reopen) {
			try {
				lane = await laneStore.reopenLane(project, existing.laneId);
			} catch (error) {
				if (createdBranch) await deleteCreatedTaskBranch(project, branch);
				return {
					kind: 'failed',
					message: m.task_branch_open_failed({
						branch: plan.branch,
						reason: errorMessage(error)
					})
				};
			}
			// Una corsia riaperta non va archiviata se la consegna fallisce: la
			// chiusura era reversibile e i file del ramo esistevano gia' (RAM-020).
			if (laneOrchestrator.laneBusy(project, lane)) {
				return {
					kind: 'blocked',
					reason: m.task_branch_lane_busy({ branch: plan.branch, lane: lane.title || lane.laneId })
				};
			}
		}
		return {
			kind: 'lane',
			lane,
			branch: lane.branch ?? plan.branch,
			main: false,
			createdLane: false,
			createdBranch
		};
	}

	// `open` (ramo esistente senza corsia) e `create` (ramo appena creato):
	// il backend adotta in place un worktree esterno e rifiuta un secondo
	// checkout dello stesso ramo, cosi' non nascono cartelle duplicate.
	const branchKind = plan.kind === 'create' ? 'local' : plan.branchKind;
	const before = laneStore.lanesFor(project.id as ProjectId);
	let lane: LaneRecord;
	try {
		lane = await laneOrchestrator.openBranchLane(project, {
			branch: plan.branch,
			kind: branchKind,
			origin: options.origin ?? 'manual',
			surface: options.surface ?? 'gui',
			activate: options.follow === true
		});
	} catch (error) {
		if (createdBranch) await deleteCreatedTaskBranch(project, branch);
		return {
			kind: 'failed',
			message: m.task_branch_open_failed({
				branch: plan.branch,
				reason: errorMessage(error)
			})
		};
	}
	const createdLane = !before.some((candidate) => candidate.laneId === lane.laneId);
	if (!createdLane && laneOrchestrator.laneBusy(project, lane)) {
		return {
			kind: 'blocked',
			reason: m.task_branch_lane_busy({
				branch: lane.branch ?? plan.branch,
				lane: lane.title || lane.laneId
			})
		};
	}
	void branchStore.refresh(project, true);
	return {
		kind: 'lane',
		lane,
		branch: lane.branch ?? plan.branch,
		main: false,
		createdLane,
		createdBranch
	};
}
