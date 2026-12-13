/**
 * Domanda di RAM-015 dopo un merge (locale o PR): eliminare il ramo?
 *
 * La domanda vive fuori dai componenti perche' la fanno sia la colonna Git sia
 * il post-integrazione delle corsie. Chi la possiede la mostra con
 * `subscribeAfterMergeDialog`; la risposta passa da `deleteBranchFlow` con il
 * remoto solo su richiesta esplicita. Il ramo della copia principale e il
 * default non sono mai eliminabili.
 */
import { isGitOpError, type BranchDeleteResult } from '#lib/git/api.ts';
import { deleteBranchFlow } from '#lib/git/branchDelete.ts';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { normalizeProjectPath, projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import type { ProjectId } from '#lib/types/lanes.ts';

export interface AfterMergeDeleteRequest {
	id: string;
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
}

type Listener = (request: AfterMergeDeleteRequest | null) => void;

interface PendingRequest {
	request: AfterMergeDeleteRequest;
	project: Project;
	resolve: (result: BranchDeleteResult | null) => void;
}

let pending: PendingRequest | null = null;
const listeners = new Set<Listener>();
let sequence = 0;

function notify(): void {
	const current = pending?.request ?? null;
	for (const listener of listeners) listener(current);
}

/** Il progetto si riconosce dalla radice o dalla cartella di una sua corsia. */
function projectForPath(projectPath: string): Project | null {
	const key = normalizeProjectPath(projectPath).toLowerCase();
	for (const project of projectStore.projects) {
		if (
			project.canonicalProjectPath &&
			normalizeProjectPath(project.canonicalProjectPath).toLowerCase() === key
		) {
			return project;
		}
		const lane = laneStore
			.lanesFor(project.id as ProjectId)
			.find(
				(candidate) =>
					candidate.workspacePath &&
					normalizeProjectPath(candidate.workspacePath).toLowerCase() === key
			);
		if (lane) return project;
	}
	return null;
}

/** Il componente che mostra la domanda si iscrive qui; la riceve subito se c'e'. */
export function subscribeAfterMergeDialog(listener: Listener): () => void {
	listeners.add(listener);
	listener(pending?.request ?? null);
	return () => listeners.delete(listener);
}

/**
 * Chiede all'utente se eliminare `branch` dopo il merge. Risolve con l'esito
 * della cancellazione, o `null` se l'utente annulla o il ramo e' protetto.
 *
 * Con `remote` assente usa `origin` o il primo remote: la casella «anche su
 * <remote>» ha senso solo se un remote esiste davvero.
 */
export async function confirmDeleteBranchAfterMerge(
	projectPath: string,
	branch: string,
	options: { remote?: string | null } = {}
): Promise<BranchDeleteResult | null> {
	const project = projectForPath(projectPath);
	// Progetto chiuso o percorso sconosciuto: nessuna barra a cui chiedere e
	// nessuna protezione del default verificabile. Non si cancella nulla.
	if (!project?.canonicalProjectPath) return null;
	const canonicalPath = project.canonicalProjectPath;
	let overview = branchStore.overviewFor(project);
	// La domanda puo' arrivare prima che la barra abbia letto i rami (per
	// esempio da un merge in colonna Git): la protezione del default e del
	// ramo della copia principale non deve dipendere dall'ordine di montaggio.
	if (!overview) {
		await branchStore.refresh(project, true);
		overview = branchStore.overviewFor(project);
	}
	const info = overview?.branches.find((candidate) => candidate.name === branch) ?? null;
	if (
		!branch.trim() ||
		info?.isDefault ||
		(branch === overview?.primaryBranch && !overview?.primaryDetached)
	) {
		return null;
	}
	const remote =
		options.remote !== undefined
			? options.remote
			: (overview?.remotes.find((candidate) => candidate.name === 'origin')?.name ??
				overview?.remotes[0]?.name ??
				null);
	// Una domanda gia' aperta per lo stesso ramo non si duplica: il merge
	// locale e quello della PR possono arrivare a pochi millisecondi.
	if (pending?.request.branch === branch && pending.request.projectPath === canonicalPath) {
		return null;
	}
	// Nessuna barra montata (progetto chiuso): non c'e' a chi chiedere e la
	// promessa non deve restare appesa per sempre.
	if (listeners.size === 0) return null;
	pending?.resolve(null);
	const request: AfterMergeDeleteRequest = {
		id: `merge-delete:${++sequence}`,
		projectPath: canonicalPath,
		branch,
		remote
	};
	const { promise, resolve } = Promise.withResolvers<BranchDeleteResult | null>();
	pending = { request, project, resolve };
	notify();
	return await promise;
}

/**
 * Risposta del dialogo. La domanda resta aperta finche' la cancellazione
 * locale non riesce: un errore non la chiude e «Elimina» si puo' riprovare.
 */
export async function answerAfterMergeDialog(
	id: string,
	alsoRemote: boolean
): Promise<AfterMergeOutcome> {
	const entry = pending;
	if (!entry || entry.request.id !== id) return { result: null, error: null };
	try {
		// Force: il merge e' stato verificato da chi ha aperto la domanda. Il
		// backend non riconosce sempre squash/rebase dalla sola ancestry.
		const result = await deleteBranchFlow(entry.project, entry.request.branch, {
			force: true,
			remote: alsoRemote ? entry.request.remote : null
		});
		pending = null;
		entry.resolve(result);
		void branchStore.refresh(entry.project, true);
		notify();
		return { result, error: result.remoteError };
	} catch (error) {
		const message = isGitOpError(error) ? error.message : String(error);
		return { result: null, error: message };
	}
}

export function dismissAfterMergeDialog(id: string): void {
	if (!pending || pending.request.id !== id) return;
	const entry = pending;
	pending = null;
	notify();
	entry.resolve(null);
}
