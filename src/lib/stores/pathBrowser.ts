/**
 * Tipi e funzioni pure dello sfogliatore di Studio (C-P3).
 *
 * Sta fuori dal modulo `.svelte.ts` perche' la navigazione e' geometria di
 * stringhe: la provano i test Node senza rune e la usano le superfici che
 * devono solo calcolare briciole o completamenti. Il backend restituisce
 * sempre percorsi assoluti con barre in avanti, anche per una macchina
 * Windows: qui non si torna mai indietro a `\`.
 */

export type PathBrowserMode = 'folders' | 'files';

export type BrowsePlaceKind = 'home' | 'desktop' | 'documents' | 'downloads' | 'project' | 'drive';

export interface BrowseEntry {
	name: string;
	path: string;
	isDir: boolean;
	isGitRepo: boolean;
	hidden: boolean;
}

export interface BrowseShortcut {
	kind: BrowsePlaceKind;
	/** Vuoto per Home, Scrivania, Documenti e Download: l'etichetta e' tradotta. */
	name: string;
	path: string;
}

export interface BrowseListing {
	path: string;
	parent: string | null;
	home: string;
	entries: BrowseEntry[];
	shortcuts: BrowseShortcut[];
	filesAllowed: boolean;
}

export interface BrowseBreadcrumb {
	name: string;
	path: string;
}

/**
 * Forma canonica di un percorso digitato o ricevuto: barre in avanti, niente
 * barre doppie o finali, unita' Windows in maiuscolo. Non risolve `.` e `..`:
 * il backend li rifiuta, e un percorso con `..` non deve sembrare valido qui.
 */
export function normalizeBrowsePath(raw: string): string {
	const trimmed = raw.trim().replace(/\\/g, '/');
	if (!trimmed) return '';

	const driveMatch = /^([A-Za-z]:)(?:\/|$)/.exec(trimmed);
	const drive = driveMatch ? `${driveMatch[1].toUpperCase()}/` : '';
	const unc = !drive && trimmed.startsWith('//');
	const absolute = Boolean(drive) || unc || trimmed.startsWith('/');
	let rest = trimmed;
	if (drive) rest = trimmed.slice(2);
	else if (unc) rest = trimmed.slice(2);

	const parts = rest.split('/').filter((part) => part.length > 0);
	if (!absolute) return parts.join('/');
	if (drive) return `${drive}${parts.join('/')}`;
	if (unc) return `//${parts.join('/')}`;
	return `/${parts.join('/')}`.replace(/\/+$/, '/');
}

/**
 * Briciole cliccabili dalla radice alla cartella corrente. La radice e' la
 * prima voce (`/`, `C:/` oppure `//server/share`), cosi' si puo' sempre
 * risalire senza cercare il pulsante «su».
 */
export function browseBreadcrumbs(path: string): BrowseBreadcrumb[] {
	const normalized = normalizeBrowsePath(path);
	if (!normalized) return [];

	if (normalized === '//') return [{ name: '//', path: '//' }];
	if (normalized.startsWith('//')) {
		const parts = normalized.slice(2).split('/').filter(Boolean);
		if (parts.length === 0) return [{ name: '//', path: '//' }];
		const rootPath = `//${parts.slice(0, 2).join('/')}`;
		const crumbs: BrowseBreadcrumb[] = [{ name: parts.slice(0, 2).join('/'), path: rootPath }];
		let accumulated = rootPath;
		for (const part of parts.slice(2)) {
			accumulated = `${accumulated}/${part}`;
			crumbs.push({ name: part, path: accumulated });
		}
		return crumbs;
	}

	const driveMatch = /^([A-Za-z]:)\//.exec(normalized);
	const rootPath = driveMatch ? `${driveMatch[1]}/` : '/';
	const crumbs: BrowseBreadcrumb[] = [{ name: driveMatch ? driveMatch[1] : '/', path: rootPath }];
	const rest = normalized.slice(rootPath.length);
	let accumulated = rootPath.endsWith('/') ? rootPath.slice(0, -1) : rootPath;
	for (const part of rest.split('/').filter(Boolean)) {
		accumulated = accumulated ? `${accumulated}/${part}` : `/${part}`;
		crumbs.push({ name: part, path: accumulated });
	}
	return crumbs;
}

/** Cartella superiore, oppure `null` alla radice. */
export function browseParentPath(path: string): string | null {
	const crumbs = browseBreadcrumbs(path);
	return crumbs.length > 1 ? crumbs[crumbs.length - 2].path : null;
}

/**
 * Completamento mentre si scrive: solo le cartelle che stanno direttamente
 * dentro la cartella corrente. Un percorso che punta altrove si naviga con
 * Invio, non si indovina.
 */
export function browseCompletions(
	input: string,
	currentPath: string,
	entries: readonly BrowseEntry[],
	limit = 6
): string[] {
	const typed = normalizeBrowsePath(input);
	const base = normalizeBrowsePath(currentPath);
	if (!typed || !base || typed.toLowerCase() === base.toLowerCase()) return [];
	const prefix = base.endsWith('/') ? base : `${base}/`;
	if (!typed.toLowerCase().startsWith(prefix.toLowerCase()) || typed.length < prefix.length) return [];
	const rest = typed.slice(prefix.length);
	if (rest.includes('/')) return [];
	const needle = rest.toLowerCase();
	const seen = new Set<string>();
	const out: string[] = [];
	for (const entry of entries) {
		if (!entry.isDir) continue;
		const name = entry.name.toLowerCase();
		if (needle && !name.startsWith(needle)) continue;
		if (name === needle) continue;
		const key = entry.path.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(entry.path);
		if (out.length >= limit) break;
	}
	return out;
}
