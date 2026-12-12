/**
 * Cartelle di progetto raggiungibili dall'accesso agenti (R-AGA-22).
 *
 * Il telefono apre solo figli diretti della radice dei progetti. Un client
 * con l'ambito «tutti i progetti» deve raggiungere anche un repository che
 * vive dentro una cartella contenitore (es. `Flowe/flowe-os`): senza, un
 * progetto mai aperto in Studio che non sta al primo livello resta fuori
 * dalla portata dell'agente anche con tutti i permessi. Si scende di un solo
 * livello, solo dentro cartelle che non sono gia' un repository, e solo
 * verso repository principali (`.git` cartella: un worktree ha `.git` file
 * e resta fuori).
 */

import { isWindows, joinProjectPath, pathKey } from '#lib/utils/paths.ts';
import { listRemoteProjectFolders, openRemoteProject, type ProjectCommandDeps } from '#lib/remote/projectCommands.ts';
import { AgentAccessFailure } from './protocol.ts';

/**
 * Repository annidati elencati per contenitore. Il tetto vale sui repository
 * trovati, non sulle sottocartelle esaminate: tagliare prima di controllare
 * `.git` restituiva meno di 50 repository anche quando ce n'erano, e chi
 * leggeva non sapeva che ne mancavano. Oltre il tetto la ricerca si ferma e
 * lo dichiara con `truncated`.
 */
const MAX_NESTED_PER_CONTAINER = 50;

export interface AgentFolderEntry {
	/** Nome mostrato: l'ultima parte del percorso. */
	name: string;
	/** Identificativo per `open_project`: `nome` oppure `contenitore/nome`. */
	folder: string;
	path: string;
	openProjectId: string | null;
	git: boolean;
}

export async function listAgentProjectFolders(
	deps: ProjectCommandDeps
): Promise<{ root: string | null; folders: AgentFolderEntry[]; truncated: boolean }> {
	const listing = await listRemoteProjectFolders(deps);
	if (!listing.root) return { root: null, folders: [], truncated: false };
	const win = deps.isWin ?? isWindows;
	const open = deps.getOpenProjects();
	const openIdOf = (path: string) =>
		open.find((project) => project.canonicalProjectPath && pathKey(project.canonicalProjectPath, win) === pathKey(path, win))?.id ?? null;

	const nested = await Promise.all(
		listing.folders.map(async (top) => {
			const entries = await deps.readDir(top.path).catch(() => null);
			// Una cartella che e' gia' un repository (o un worktree) e' un progetto: non si scende.
			if (!entries || entries.some((entry) => entry.name === '.git')) return { found: [], truncated: false };
			const candidates = entries.filter((entry) => entry.isDir && !entry.name.startsWith('.') && entry.name !== 'node_modules');
			const found: AgentFolderEntry[] = [];
			for (const candidate of candidates) {
				if (found.length >= MAX_NESTED_PER_CONTAINER) return { found, truncated: true };
				const path = joinProjectPath(top.path, candidate.name, win);
				const inner = await deps.readDir(path).catch(() => null);
				if (!inner?.some((entry) => entry.name === '.git' && entry.isDir)) continue;
				found.push({ name: candidate.name, folder: `${top.name}/${candidate.name}`, path, openProjectId: openIdOf(path), git: true });
			}
			return { found, truncated: false };
		})
	);

	const folders = listing.folders.flatMap((top, index) => [
		{ name: top.name, folder: top.name, path: top.path, openProjectId: top.openProjectId, git: top.git },
		...nested[index].found
	]);
	return { root: listing.root, folders, truncated: nested.some((entry) => entry.truncated) };
}

/**
 * Apre una cartella elencata da `listAgentProjectFolders`, senza primo piano
 * (lo decide `deps.openProject`). Al primo livello vale il flusso del
 * telefono; un repository annidato passa lo stesso controllo sul percorso
 * reale un livello per volta: contenitore figlio diretto della radice,
 * repository figlio diretto del contenitore, link simbolici risolti.
 */
export async function openAgentProjectFolder(deps: ProjectCommandDeps, folder: string): Promise<{ projectId: string }> {
	const listing = await listAgentProjectFolders(deps);
	const entry = listing.folders.find((candidate) => candidate.folder === folder);
	if (!entry || !listing.root) {
		throw new AgentAccessFailure('not_found', 'No project folder with this name in the Studio projects folder');
	}
	const slash = entry.folder.indexOf('/');
	if (slash < 0) return openRemoteProject(entry.path, deps);

	const win = deps.isWin ?? isWindows;
	const canonicalize = deps.canonicalizeChildDir ?? ((root: string, candidate: string) => joinProjectPath(root, candidate, win));
	let canonicalPath: string;
	try {
		const container = await canonicalize(listing.root, entry.folder.slice(0, slash));
		canonicalPath = await canonicalize(container, entry.folder.slice(slash + 1));
	} catch (error) {
		throw new AgentAccessFailure('rejected', `Folder check failed: ${error instanceof Error ? error.message : String(error)}`);
	}
	const key = pathKey(canonicalPath, win);
	const existing = deps
		.getOpenProjects()
		.find((project) => project.canonicalProjectPath && pathKey(project.canonicalProjectPath, win) === key);
	if (existing) return { projectId: existing.id };
	const projectId = await deps.openProject(canonicalPath);
	if (!projectId) throw new AgentAccessFailure('failed', 'Studio could not open the project');
	return { projectId };
}
