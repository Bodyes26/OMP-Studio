/**
 * Stato della finestra di confronto fra copie su disco (R-MI-97, S72).
 *
 * Apre dal menu file della copia attiva; la copia gemella si sceglie fra le
 * copie note dello stesso progetto. Ogni lato legge solo il proprio file con
 * `compare_file_side` sulla macchina che possiede la copia: niente cambio
 * macchina, niente sincronizzazione, niente buffer dell'editor.
 */

import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { projectStore } from '#lib/stores/projects.svelte.ts';
import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
import { provenance, machineName } from '#lib/stores/projectMachines.svelte.ts';
import { getDirtyFilesForProject } from '#lib/editor/editorActivity.svelte.ts';
import { pathKey } from '#lib/utils/paths.ts';
import {
	comparePlan,
	copyReachable,
	sideFromServer,
	stateFromError,
	validateRelativePath,
	variantChoices,
	type CompareCopyInfo,
	type ComparePlan,
	type CompareServerSide,
	type CompareSide
} from './copyCompare.ts';

function copyInfoOf(
	project: (typeof projectStore.projects)[number],
	active: boolean
): CompareCopyInfo {
	const machineId = project.machineId ?? LOCAL_MACHINE;
	const projectPath = project.lane.workspacePath ?? project.canonicalProjectPath ?? '';
	return {
		projectId: project.id,
		machineId,
		name: machineName(machineId),
		local: machineId === LOCAL_MACHINE,
		online: machineId === LOCAL_MACHINE || Boolean(provenance(project).copies.find((copy) => copy.project.id === project.id)?.online),
		projectPath,
		// Solo l'editor montato in questa finestra conosce i buffer non salvati;
		// il registro e' diviso per macchina, quindi va chiesta quella della copia (R-MI-97).
		dirtyFiles: active || projectPath ? getDirtyFilesForProject(projectPath, machineId) : []
	};
}

class CopyCompareStore {
	open = $state(false);
	loading = $state(false);
	comparing = $state(false);
	error = $state<string | null>(null);
	rel = $state('');
	left = $state<CompareSide | null>(null);
	right = $state<CompareSide | null>(null);
	leftCopy = $state<CompareCopyInfo | null>(null);
	candidates = $state<CompareCopyInfo[]>([]);
	rightProjectId = $state<string | null>(null);
	branchAcknowledged = $state(false);
	/** Contenuti pronti per il diff, solo dopo la conferma esplicita. */
	result = $state<{ left: CompareSide; right: CompareSide } | null>(null);
	private requestToken = 0;

	plan = $derived(comparePlan(this.left, this.right, this.branchAcknowledged));

	/** Copie gemelle dello stesso progetto per questa cartella di lavoro. */
	candidatesFor(workspacePath: string, machineId?: string): { own: CompareCopyInfo; others: CompareCopyInfo[] } | null {
		const key = pathKey(workspacePath);
		const ownProject = projectStore.projects.find((project) =>
			(project.lane.workspacePath && pathKey(project.lane.workspacePath) === key)
			&& (!machineId || (project.machineId ?? LOCAL_MACHINE) === machineId)
		) ?? projectStore.activeProject;
		if (!ownProject) return null;
		const own = copyInfoOf(ownProject, ownProject.id === projectStore.activeId);
		const seen = new Set<string>([ownProject.id]);
		const others: CompareCopyInfo[] = [];
		for (const sibling of projectOrder.copiesOf(ownProject)) {
			if (seen.has(sibling.id)) continue;
			seen.add(sibling.id);
			others.push(copyInfoOf(sibling, sibling.id === projectStore.activeId));
		}
		// Se l'identita' non unisce ancora, almeno le altre macchine con lo
		// stesso progetto canonico restano raggiungibili dal confronto.
		if (others.length === 0 && ownProject.canonicalProjectPath) {
			const canonical = pathKey(ownProject.canonicalProjectPath);
			for (const project of projectStore.projects) {
				if (project.id === ownProject.id || seen.has(project.id)) continue;
				if (!project.canonicalProjectPath || pathKey(project.canonicalProjectPath) !== canonical) continue;
				seen.add(project.id);
				others.push(copyInfoOf(project, project.id === projectStore.activeId));
			}
		}
		return { own, others };
	}

	canCompareWorkspace(workspacePath: string, machineId?: string): boolean {
		const found = this.candidatesFor(workspacePath, machineId);
		return Boolean(found && found.others.length > 0);
	}

	async openFor(workspacePath: string, relPath: string, machineId?: string): Promise<void> {
		const normalized = validateRelativePath(relPath);
		const found = this.candidatesFor(workspacePath, machineId);
		if (!normalized || !found) return;
		this.requestToken += 1;
		this.open = true;
		this.error = normalized ? null : 'invalid';
		this.rel = normalized;
		this.leftCopy = found.own;
		this.candidates = found.others;
		this.rightProjectId = found.others.find((copy) => copyReachable(copy))?.projectId ?? found.others[0]?.projectId ?? null;
		this.left = null;
		this.right = null;
		this.result = null;
		this.branchAcknowledged = false;
		await this.probeBoth();
	}

	async selectRight(projectId: string): Promise<void> {
		if (this.rightProjectId === projectId) return;
		this.rightProjectId = projectId;
		this.result = null;
		this.branchAcknowledged = false;
		await this.probeBoth();
	}

	private rightCopy(): CompareCopyInfo | null {
		return this.candidates.find((copy) => copy.projectId === this.rightProjectId) ?? null;
	}

	private async probeOne(copy: CompareCopyInfo, rel: string, token: number, exact = false): Promise<CompareSide> {
		if (!copyReachable(copy)) {
			return sideFromServer(copy, rel, null, null, 'machine_unreachable');
		}
		const options = { machine: copy.machineId };
		try {
			const [server, branch] = await Promise.all([
				invoke<CompareServerSide>('compare_file_side', { projectPath: copy.projectPath, rel, exact }, options),
				invoke<string>('git_current_branch', { projectPath: copy.projectPath }, options).catch(() => null)
			]);
			if (token !== this.requestToken) return sideFromServer(copy, rel, server, null);
			return sideFromServer(copy, rel, server, branch);
		} catch (error) {
			const classified = stateFromError(error);
			return sideFromServer(copy, rel, { state: classified.state, message: classified.detail }, null);
		}
	}

	private async probeBoth(): Promise<void> {
		const leftCopy = this.leftCopy;
		const rightCopy = this.rightCopy();
		if (!leftCopy || !rightCopy) {
			this.loading = false;
			this.left = null;
			this.right = null;
			return;
		}
		const token = this.requestToken;
		this.loading = true;
		this.error = null;
		this.result = null;
		const [left, right] = await Promise.all([
			this.probeOne(leftCopy, this.rel, token),
			this.probeOne(rightCopy, this.rel, token)
		]);
		if (token !== this.requestToken) return;
		this.left = left;
		this.right = right;
		this.loading = false;
	}

	/** Scelta esplicita di una variante con maiuscole diverse. */
	async chooseVariant(side: 'left' | 'right', variant: string): Promise<void> {
		const current = side === 'left' ? this.left : this.right;
		if (!current) return;
		const copy = current.copy;
		const token = ++this.requestToken;
		this.loading = true;
		this.result = null;
		this.error = null;
		const next = await this.probeOne(copy, variant, token, true);
		if (token !== this.requestToken) return;
		if (side === 'left') this.left = next;
		else this.right = next;
		this.loading = false;
	}

	acknowledgeBranch(value: boolean): void {
		this.branchAcknowledged = value;
		this.result = null;
	}

	/** Conferma: rilegge i due file esatti dal disco e apre il diff in sola lettura. */
	async confirm(): Promise<void> {
		const left = this.left;
		const right = this.right;
		if (!left || !right || !this.plan.canCompare) return;
		const token = ++this.requestToken;
		this.comparing = true;
		this.error = null;
		try {
			const [freshLeft, freshRight] = await Promise.all([
				this.probeOne(left.copy, left.resolved ?? left.requestedRel, token, true),
				this.probeOne(right.copy, right.resolved ?? right.requestedRel, token, true)
			]);
			if (token !== this.requestToken) return;
			this.left = freshLeft;
			this.right = freshRight;
			if (freshLeft.state !== 'ok' || freshRight.state !== 'ok' || freshLeft.content === null || freshRight.content === null) {
				this.result = null;
				return;
			}
			this.result = { left: freshLeft, right: freshRight };
		} finally {
			if (token === this.requestToken) this.comparing = false;
		}
	}

	close(): void {
		this.requestToken += 1;
		this.open = false;
		this.loading = false;
		this.comparing = false;
		this.error = null;
		this.left = null;
		this.right = null;
		this.leftCopy = null;
		this.candidates = [];
		this.rightProjectId = null;
		this.result = null;
		this.branchAcknowledged = false;
	}
}

export const copyCompare = new CopyCompareStore();
export type { ComparePlan, CompareSide, CompareCopyInfo };
export { variantChoices };
