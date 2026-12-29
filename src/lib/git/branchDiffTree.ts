/**
 * Funzioni pure per la vista «modifiche del ramo» dell'albero file (RAM-008).
 *
 * Stanno fuori dallo store con le rune perche' gli smoke test le importano in
 * Node senza Svelte: mappatura degli stati Git (radice del repository) sullo
 * spazio del progetto, roll-up delle cartelle e raggruppamento dei file del
 * diff in un albero compatto.
 */
import type { BranchDiffFile, DiffFileStatus } from './api.ts';

/** Codice con cui `git status --porcelain` segnala un file non tracciato. */
const UNTRACKED = 'U';

/** Sottopercorso del progetto dentro il repository, senza slash ai bordi. */
export function normalizeSubpath(projectSubpath: string | null | undefined): string {
	if (!projectSubpath) return '';
	return projectSubpath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

/**
 * Riporta una mappa con chiavi relative alla radice del repository allo spazio
 * del progetto aperto (`git status` parla della radice, l'albero del progetto).
 * Le voci fuori dal sottopercorso si scartano: non hanno una riga qui.
 */
export function remapRepoPaths<T>(
	map: Record<string, T>,
	projectSubpath: string | null | undefined
): Record<string, T> {
	const prefix = normalizeSubpath(projectSubpath);
	if (!prefix) return map;
	const needle = `${prefix}/`;
	const lowerNeedle = needle.toLowerCase();
	const out: Record<string, T> = {};
	for (const [rawPath, value] of Object.entries(map)) {
		const path = rawPath.replace(/\\/g, '/');
		// Il confronto esatto vale su ogni sistema; quello senza caso copre il
		// percorso del progetto digitato con maiuscole diverse da git (macOS e
		// Windows hanno file system che non distinguono il caso).
		if (path.startsWith(needle)) {
			out[path.slice(needle.length)] = value;
		} else if (path.toLowerCase().startsWith(lowerNeedle)) {
			out[path.slice(needle.length)] = value;
		}
	}
	return out;
}

/**
 * Mappa cartella → stato aggregato, calcolata una volta per cambio di stato.
 * Prima ogni riga scandiva tutte le voci per prefisso (O(righe × file)); cosi'
 * il costo e' O(file) e la lettura per riga e' un lookup.
 */
export function buildDirStatusMap(statuses: Record<string, string>): Map<string, string> {
	const acc = new Map<string, { modified: boolean; untracked: boolean }>();
	const add = (dir: string, untracked: boolean) => {
		const entry = acc.get(dir);
		if (entry) {
			entry.modified ||= !untracked;
			entry.untracked ||= untracked;
		} else {
			acc.set(dir, { modified: !untracked, untracked });
		}
	};
	for (const [rawPath, rawCode] of Object.entries(statuses)) {
		const path = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
		const code = (rawCode ?? '').trim().toUpperCase();
		const untracked = code === UNTRACKED || code === '?' || code === '??';
		// Una voce gia' relativa alla radice del progetto (es. sottocartella
		// non tracciata) colora la riga radice.
		if (!path) {
			add('', untracked);
			continue;
		}
		// Un percorso chiuso da `/` e' una cartella non tracciata intera: lo
		// stato va sulla cartella, non su un file che non esiste.
		const dirEntry = path.endsWith('/');
		const trimmed = dirEntry ? path.replace(/\/+$/, '') : path;
		if (!trimmed) continue;
		const slash = dirEntry ? trimmed.length : trimmed.lastIndexOf('/');
		let current = slash < 0 ? '' : trimmed.slice(0, slash);
		for (;;) {
			add(current, untracked);
			if (!current) break;
			const parentSlash = current.lastIndexOf('/');
			current = parentSlash < 0 ? '' : current.slice(0, parentSlash);
		}
		// La cartella non tracciata merita di comparire anche da sola.
		if (dirEntry) add(trimmed, untracked);
	}
	const out = new Map<string, string>();
	for (const [dir, entry] of acc) out.set(dir, entry.modified ? 'M' : UNTRACKED);
	return out;
}

/**
 * C'e' qualcosa da confrontare? Senza base, o sul ramo default che sarebbe la
 * base di se stesso, il diff non aggiunge nulla e la colonna non lo mostra.
 */
export function hasBranchComparison(
	branch: string | null | undefined,
	baseRef: string | null | undefined
): boolean {
	const name = branch?.trim() ?? '';
	const base = baseRef?.trim() ?? '';
	return Boolean(name && base && name !== base);
}

/** Come aprire il diff di un file del ramo: la base e' il merge-base. */
export interface BranchDiffOpenOptions {
	baseRev?: string | null;
	/** Cima del ramo: il lato destro dei file solo committati non e' il disco. */
	tipRev?: string | null;
	/** Percorso prima della rinomina: il lato sinistro e' il blob di questo. */
	oldPath?: string | null;
	/** Il file non esiste piu' nella cartella: il lato destro e' vuoto. */
	deleted?: boolean;
}

export interface TreeFile {
	kind: 'file';
	name: string;
	path: string;
	oldPath: string | null;
	status: DiffFileStatus;
	additions: number;
	deletions: number;
	binary: boolean;
	committed: boolean;
	working: boolean;
}

export interface TreeDir {
	kind: 'dir';
	name: string;
	path: string;
	/** Roll-up per il pallino della cartella: M se contiene modifiche, altrimenti A/U. */
	status: 'M' | 'A' | 'U';
	children: TreeNode[];
	fileCount: number;
	additions: number;
	deletions: number;
}

export type TreeNode = TreeDir | TreeFile;

function compareNodes(a: TreeNode, b: TreeNode): number {
	if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
	const al = a.name.toLowerCase();
	const bl = b.name.toLowerCase();
	if (al !== bl) return al < bl ? -1 : 1;
	if (a.name === b.name) return 0;
	return a.name < b.name ? -1 : 1;
}

function finalize(dir: TreeDir): void {
	dir.children.sort(compareNodes);
	let fileCount = 0;
	let additions = 0;
	let deletions = 0;
	let modified = false;
	let added = false;
	for (const child of dir.children) {
		if (child.kind === 'dir') {
			finalize(child);
			fileCount += child.fileCount;
			additions += child.additions;
			deletions += child.deletions;
			if (child.status === 'M') modified = true;
			else if (child.status === 'A') added = true;
		} else {
			fileCount += 1;
			additions += child.additions;
			deletions += child.deletions;
			if (child.status !== 'A' && child.status !== 'U') modified = true;
			else if (child.status === 'A') added = true;
		}
	}
	dir.fileCount = fileCount;
	dir.additions = additions;
	dir.deletions = deletions;
	dir.status = modified ? 'M' : added ? 'A' : 'U';
}

/** Nome del file (ultimo segmento), robusto anche ai percorsi Windows. */
export function baseName(path: string): string {
	const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
	const slash = normalized.lastIndexOf('/');
	return slash < 0 ? normalized : normalized.slice(slash + 1);
}

/** Git separa le cartelle con slash; un backslash puo' far parte del nome. */
export function gitBaseName(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1) || path;
}

export function gitDirName(path: string): string {
	return path.slice(0, path.lastIndexOf('/') + 1);
}

/**
 * Raggruppa i file del diff (gia' relativi al progetto) in un albero di
 * cartelle. I file fuori dal sottopercorso del progetto si scartano: il diff
 * li riporta con `outside`, ma qui non hanno una riga a cui appartenere.
 */
export function buildBranchTree(files: readonly BranchDiffFile[]): TreeDir {
	const root: TreeDir = {
		kind: 'dir',
		name: '',
		path: '',
		status: 'U',
		children: [],
		fileCount: 0,
		additions: 0,
		deletions: 0
	};
	const seen = new Set<string>();
	for (const file of files) {
		if (file.outside) continue;
		const path = file.path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
		if (!path || seen.has(path)) continue;
		seen.add(path);
		const segments = path.split('/').filter(Boolean);
		const name = segments.pop();
		if (!name) continue;
		let dir = root;
		for (const segment of segments) {
			let next = dir.children.find(
				(child): child is TreeDir => child.kind === 'dir' && child.name === segment
			);
			if (!next) {
				next = {
					kind: 'dir',
					name: segment,
					path: dir.path ? `${dir.path}/${segment}` : segment,
					status: 'U',
					children: [],
					fileCount: 0,
					additions: 0,
					deletions: 0
				};
				dir.children.push(next);
			}
			dir = next;
		}
		dir.children.push({
			kind: 'file',
			name,
			path,
			oldPath: file.oldPath ?? null,
			status: file.status,
			additions: file.additions,
			deletions: file.deletions,
			binary: file.binary,
			committed: file.committed,
			working: file.working
		});
	}
	finalize(root);
	return root;
}
