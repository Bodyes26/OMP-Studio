/**
 * Domanda di RAM-015 dopo un merge (locale o PR): eliminare il ramo?
 *
 * La domanda vive fuori dai componenti perche' la fanno sia la colonna Git sia
 * il post-integrazione delle corsie. Chi la possiede la mostra con
 * `subscribeAfterMergeDialog`; la risposta passa da `deleteBranchFlow` con il
 * remoto solo su richiesta esplicita. Il ramo della copia principale e il
 * default non sono mai eliminabili.
 */
import { gitApiFor, isGitOpError, type BranchDeleteResult } from '#lib/git/api.ts';
import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { m } from '#lib/paraglide/messages.js';
import { deleteBranchFlow } from '#lib/git/branchDelete.ts';
import { ignoredFilesFromError } from '#lib/lanes/laneCleanup.ts';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { normalizeProjectPath, projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import type { ProjectId } from '#lib/types/lanes.ts';

export interface AfterMergeDeleteRequest {
	id: string;
	projectName: string;
	/** Radice canonica del repository, anche quando il merge arriva da un worktree. */
	projectPath: string;
	branch: string;
	/** Remote su cui proporre «anche su …», `null` se il repository non ne ha. */
	remote: string | null;
}

export interface AfterMergeOutcome {
	/** Locale cancellato: con `error` valorizzato e' fallita solo la parte remota. */
	result: BranchDeleteResult | null;
	error: string | null;
	/**
	 * File che andrebbero persi con una cartella creata fuori da Studio, che
	 * l'archivio dei rami chiusi non copre: serve una conferma con l'elenco.
	 */
	ignoredFiles?: string[];
}

type Listener = (request: AfterMergeDeleteRequest | null) => void;

interface PendingRequest {
	request: AfterMergeDeleteRequest;
	project: Project;
	tip: string;
	busy: boolean;
	resolve: (result: BranchDeleteResult | null) => void;
}

const queue: PendingRequest[] = [];
const listeners = new Set<Listener>();
let sequence = 0;

function notify(): void {
	const current = queue[0]?.request ?? null;
	for (const listener of listeners) listener(current);
}

/** Il progetto si riconosce dalla radice o dalla cartella di una sua corsia. */
function projectForPath(projectPath: string, machine: string): Project | null {
	const key = normalizeProjectPath(projectPath);
	for (const project of projectStore.projects) {
		if ((project.machineId ?? LOCAL_MACHINE) !== machine) continue;
		if (
			project.canonicalProjectPath &&
			normalizeProjectPath(project.canonicalProjectPath) === key
		) {
			return project;
		}
		const lane = laneStore
			.lanesFor(project.id as ProjectId)
			.find(
				(candidate) =>
					candidate.workspacePath &&
					normalizeProjectPath(candidate.workspacePath) === key
			);
		if (lane) return project;
	}
	return null;
}

/** Il componente che mostra la domanda si iscrive qui; la riceve subito se c'e'. */
export function subscribeAfterMergeDialog(listener: Listener): () => void {
	listeners.add(listener);
	listener(queue[0]?.request ?? null);
	return () => listeners.delete(listener);
}

/**
 * Chiede all'utente se eliminare `branch` dopo il merge. Risolve con l'esito
 * della cancellazione, o `null` se l'utente annulla o il ramo e' protetto.
 *
 * Una conferma non deve mai coprire i commit di un altro agente arrivati dopo.
 */
export async function confirmDeleteBranchAfterMerge(
	projectPath: string,
	branch: string,
	options: { machine?: string; expectedTip?: string } = {}
): Promise<BranchDeleteResult | null> {
	const project = projectForPath(projectPath, options.machine ?? LOCAL_MACHINE);
	if (!project?.canonicalProjectPath || !branch || !listeners.size) return null;
	const canonicalPath = project.canonicalProjectPath;
	await branchStore.refresh(project, true);
	const overview = branchStore.overviewFor(project);
	const info = overview?.branches.find((candidate) => candidate.name === branch);
	if (!overview || !info || info.isDefault || info.isPrimary || !listeners.size) return null;
	if (options.expectedTip && info.tip !== options.expectedTip) return null;
	if (queue.some((entry) => entry.project.id === project.id && entry.request.branch === branch)) return null;
	const remote = overview.remoteBranches.find(
		(ref) => ref.name === branch && ref.ref === info.upstream && ref.tip === info.tip
	)?.remote ?? null;
	const request: AfterMergeDeleteRequest = {
		id: `merge-delete:${++sequence}`,
		projectName: project.name,
		projectPath: canonicalPath,
		branch,
		remote
	};
	const { promise, resolve } = Promise.withResolvers<BranchDeleteResult | null>();
	queue.push({ request, project, tip: info.tip, busy: false, resolve });
	if (queue.length === 1) notify();
	return await promise;
}

/**
 * Risposta del dialogo. La domanda resta aperta finche' la cancellazione
 * locale non riesce: un errore non la chiude e «Elimina» si puo' riprovare.
 */
export async function answerAfterMergeDialog(
	id: string,
	alsoRemote: boolean,
	/** L'utente ha visto l'elenco dei file ignorati e conferma di perderli. */
	discardIgnored = false
): Promise<AfterMergeOutcome> {
	const entry = queue[0];
	if (!entry || entry.request.id !== id || entry.busy) return { result: null, error: null };
	entry.busy = true;
	try {
		const { projectPath, branch, remote } = entry.request;
		const view = await gitApiFor(entry.project.machineId ?? LOCAL_MACHINE).overview(projectPath);
		const current = view.branches.find((item) => item.name === branch);
		if (!current || current.isDefault || current.isPrimary || current.tip !== entry.tip ||
			(alsoRemote && remote && !view.remoteBranches.some(
				(ref) => ref.remote === remote && ref.name === branch && ref.tip === entry.tip
			))) {
			return { result: null, error: m.branch_after_merge_changed() };
		}
		// Force: il merge e' stato verificato da chi ha aperto la domanda. Il
		// backend non riconosce sempre squash/rebase dalla sola ancestry.
		const result = await deleteBranchFlow(entry.project, entry.request.branch, {
			force: true,
			remote: alsoRemote ? entry.request.remote : null,
			discardIgnored
		});
		queue.shift();
		entry.resolve(result);
		void branchStore.refresh(entry.project, true);
		notify();
		return { result, error: result.remoteError };
	} catch (error) {
		if (isGitOpError(error) && error.code === 'ignored_files') {
			const ignoredFiles = ignoredFilesFromError(error);
			if (ignoredFiles.length > 0) return { result: null, error: null, ignoredFiles };
		}
		const message = isGitOpError(error) ? error.message : String(error);
		return { result: null, error: message };
	} finally {
		entry.busy = false;
	}
}

export function dismissAfterMergeDialog(id: string): void {
	const entry = queue[0];
	if (!entry || entry.request.id !== id || entry.busy) return;
	queue.shift();
	notify();
	entry.resolve(null);
}
