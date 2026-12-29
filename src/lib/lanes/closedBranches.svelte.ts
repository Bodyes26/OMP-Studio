/**
 * Rami chiusi di recente (RAM-038): l'archivio vive in Git, dove il ramo e'
 * stato chiuso; qui c'e' solo l'elenco letto e le due azioni per riaverli.
 */
import { invoke } from '#lib/backend/ipc.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import type { WorktreeInfo } from '#lib/stores/lanePersistence.ts';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { requestRemoteLane } from './remoteLanes';
import { applyProfileToLane } from './laneProfile';

export interface ClosedBranch {
	id: string;
	branch: string;
	laneId: string | null;
	title: string;
	tip: string;
	targetBranch: string | null;
	reason: 'integrated' | 'deleted';
	commit: string | null;
	previousTarget: string | null;
	closedAt: number;
	files: string[];
	remote: { remote: string; branch: string } | null;
}

interface RestoredBranch {
	branch: string;
	tip: string;
	worktree: WorktreeInfo | null;
	remote: { remote: string; branch: string } | null;
}

export interface CloseBranchRequest {
	branch: string;
	expectedTip: string;
	title: string;
	reason: ClosedBranch['reason'];
	commit?: string | null;
	previousTarget?: string | null;
}

class ClosedBranches {
	private items = $state<Record<string, ClosedBranch[]>>({});

	forProject(projectId: string): readonly ClosedBranch[] {
		return this.items[projectId] ?? [];
	}

	async refresh(project: Project): Promise<void> {
		if (!project.canonicalProjectPath) return;
		this.items[project.id] = await invoke<ClosedBranch[]>(
			'worktree_closed_list',
			{ args: { projectPath: project.canonicalProjectPath } },
			{ machine: project.machineId }
		);
	}

	/** Toglie cartella e ramo conservando tutto cio' che serve a riaverli. */
	async close(project: Project, request: CloseBranchRequest): Promise<ClosedBranch> {
		const closed = await invoke<ClosedBranch>(
			'worktree_close_branch',
			{ args: { ...request, projectPath: project.canonicalProjectPath, stopProcesses: true } },
			{ machine: project.machineId }
		);
		this.items[project.id] = [closed, ...this.forProject(project.id)];
		return closed;
	}

	async restore(project: Project, id: string): Promise<string> {
		return this.bringBack(project, 'worktree_closed_restore', { id });
	}

	/** Annulla unione e chiusura. `target_moved` se il ramo di arrivo e' andato avanti. */
	async undo(project: Project, id: string, revert: boolean): Promise<string> {
		return this.bringBack(project, 'worktree_closed_undo', { id, revert });
	}

	private async bringBack(
		project: Project,
		command: 'worktree_closed_restore' | 'worktree_closed_undo',
		args: { id: string; revert?: boolean }
	): Promise<string> {
		const projectPath = project.canonicalProjectPath;
		const title = this.forProject(project.id).find((entry) => entry.id === args.id)?.title;
		const restored = await invoke<RestoredBranch>(
			command,
			{ args: { projectPath, ...args } },
			{ machine: project.machineId }
		);
		this.items[project.id] = this.forProject(project.id).filter((entry) => entry.id !== args.id);
		if (restored.worktree) {
			if (projectStore.isRemote(project)) {
				await requestRemoteLane(project, { op: 'open_branch', branch: restored.branch, branchKind: 'local' }, false);
			} else {
				const lane = await laneStore.adoptRestored(project, restored.worktree, title ?? restored.branch);
				await applyProfileToLane(project, lane).catch((error) =>
					console.warn('File locali non ricopiati nel ramo ripristinato:', error));
			}
		}
		branchStore.showBranch(project, restored.branch);
		void branchStore.refresh(project, true);
		if (restored.remote) {
			// Il ramo e' gia' tornato: la copia su GitHub non lo fa aspettare e
			// un errore di rete si risolve con la prossima pubblicazione.
			void invoke(
				'worktree_republish_branch',
				{ args: { projectPath, remote: restored.remote.remote, remoteBranch: restored.remote.branch, branch: restored.branch } },
				{ machine: project.machineId }
			).catch((error) => console.warn('Copia remota non ripubblicata:', error));
		}
		return restored.branch;
	}
}

export const closedBranches = new ClosedBranches();
