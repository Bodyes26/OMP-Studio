// Filtro e tipi per i branch mostrati nel menu "Apri branch".
// Il modulo e' puro: nessun import di icone o componenti Svelte,
// per poter essere testato negli unit test di Node.

import type { AgentLane } from '#lib/types/lanes.ts';
import type { LaneRecord } from '#lib/stores/lanePersistence.ts';
import { invoke, type MachineId } from '#lib/backend/ipc.ts';

export interface WorktreeBranchEntry {
	name: string;
	kind: 'local' | 'remote';
	checkedOutPath: string | null;
	isPrimaryCheckout: boolean;
	managedLaneId: string | null;
}

export interface WorktreeListBranchesOutcome {
	primaryBranch: string;
	branches: WorktreeBranchEntry[];
}

export interface BranchesMenuState {
	loading: boolean;
	error: string | null;
	data: WorktreeListBranchesOutcome | null;
}

/**
 * Filtra i branch visualizzabili nel menu "Apri branch":
 * - esclude HEAD e <remote>/HEAD
 * - esclude il branch correntemente checked out in Principale
 * - esclude il branch principale (target) del repository (es. main)
 * - esclude branch gia' associati a un'altra corsia Studio aperta
 * - include branch locali disponibili
 * - include branch remoti non ancora tracciati localmente (es. origin/feat-c)
 * - include worktree esterni adottabili in place
 *
 * Il nome del remote non e' per forza `origin`: un repository con `upstream`
 * deve riconoscere lo stesso ramo e il target anche li' (RAM-020).
 */
export function filterOpenableBranches(
	outcome: WorktreeListBranchesOutcome,
	openLanes: ReadonlyArray<AgentLane | LaneRecord>
): WorktreeBranchEntry[] {
	const openBranches = new Set<string>();
	for (const lane of openLanes) {
		if (lane.status !== 'archived' && lane.status !== 'closed' && lane.branch) {
			openBranches.add(lane.branch);
		}
	}

	const primary = outcome.primaryBranch.trim();

	return outcome.branches.filter((b) => {
		if (b.name === 'HEAD' || b.name.endsWith('/HEAD')) return false;
		if (b.isPrimaryCheckout) return false;
		// `remote/branch`: il primo segmento e' il remote, non sempre `origin`.
		// Senza slash la slice restituisce il nome intero.
		const localName =
			b.kind === 'remote' ? b.name.slice(b.name.indexOf('/') + 1) : b.name;
		if (localName === primary) return false;
		if (b.managedLaneId) return false;
		if (openBranches.has(localName) || openBranches.has(b.name)) return false;
		return true;
	});
}

export async function fetchWorktreeBranches(
	projectPath: string,
	machine?: MachineId
): Promise<WorktreeListBranchesOutcome> {
	if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
		return { primaryBranch: 'main', branches: [] };
	}
	return await invoke<WorktreeListBranchesOutcome>('worktree_list_branches', {
		args: { projectPath }
	}, { machine });
}
