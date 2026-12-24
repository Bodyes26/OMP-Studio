/**
 * Ricollegamento di un progetto spostato (R-MI-100, S75).
 *
 * Regola approvata: la ricerca avviene solo fra le cartelle gia' note a Studio
 * e le radici indicate dall'utente. Il confronto guarda identita' del
 * repository (origin e primo commit), ramo e commit corrente: lo stesso origin
 * da solo non basta a dire che due cartelle sono lo stesso clone. La scelta e'
 * sempre esplicita, con anteprima e conferma anche per un candidato unico.
 *
 * Il modulo e' puro: niente Tauri ne' rune, cosi' le regole restano provabili
 * con gli smoke test e le usano sia la finestra sia i test.
 */

import { pathKey } from '#lib/utils/paths.ts';

export interface RelinkIdentity {
	repoSlug?: string | null;
	rootCommit?: string | null;
	branch?: string | null;
	headCommit?: string | null;
}

export interface RelinkCandidate extends RelinkIdentity {
	path: string;
	name: string;
	source?: string;
}

export type RelinkVerdict =
	/** Stesso repository, primo commit, ramo e commit corrente. */
	| 'exact'
	/** Stesso repository e primo commit, ma ramo o commit sono cambiati/non noti. */
	| 'moved'
	/** Stessa origine ma primo commit diverso: e' un altro clone. */
	| 'other-clone'
	/** Solo l'origin coincide e mancano prove sufficienti sul clone. */
	| 'origin-only'
	/** Origine diversa. */
	| 'other-repository'
	/** Il candidato non ha alcuna identita' git. */
	| 'no-identity';

export type RelinkIssue =
	| 'repo-different'
	| 'root-different'
	| 'root-unknown'
	| 'branch-different'
	| 'commit-different'
	| 'branch-unknown'
	| 'commit-unknown'
	| 'origin-missing'
	| 'no-identity';

export interface RelinkComparison {
	verdict: RelinkVerdict;
	/** Si puo' chiedere conferma per questo candidato. */
	selectable: boolean;
	issues: RelinkIssue[];
}

export interface RelinkScopes {
	tile: boolean;
	history: boolean;
	queue: boolean;
}

function text(value: string | null | undefined): string {
	return typeof value === 'string' ? value.trim() : '';
}

function lower(value: string | null | undefined): string {
	return text(value).toLowerCase();
}

/** Forma stabile di un percorso per deduplicare cartelle e radici. */
export function relinkPathKey(path: string): string {
	return text(path).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** Percorso assoluto locale (POSIX, unita' Windows o UNC). */
export function isAbsoluteProjectPath(path: string): boolean {
	const trimmed = text(path);
	return /^\//.test(trimmed) || /^[A-Za-z]:[\\/]/.test(trimmed) || /^\\\\[^\\]/.test(trimmed);
}

export interface RelinkSearchRequest {
	knownFolders: string[];
	roots: string[];
}

/**
 * costruisce la richiesta di ricerca limitata: solo cartelle note e radici
 * indicate, senza vuoti e senza duplicati. Nessun percorso implicito.
 */
export function buildRelinkSearchRequest(input: {
	knownFolders?: readonly string[] | null;
	roots?: readonly string[] | null;
}): RelinkSearchRequest {
	const clean = (values: readonly string[] | null | undefined): string[] => {
		const seen = new Set<string>();
		const out: string[] = [];
		for (const value of values ?? []) {
			const trimmed = text(value);
			const key = relinkPathKey(trimmed);
			if (!trimmed || !key || seen.has(key)) continue;
			seen.add(key);
			out.push(trimmed);
		}
		return out;
	};
	return {
		knownFolders: clean(input.knownFolders),
		roots: clean(input.roots)
	};
}

/**
 * Confronta l'identita' locale salvata con quella di un candidato.
 *
 * `exact` richiede tutte le prove disponibili: repository (origin), primo
 * commit, ramo e commit corrente. Un origin uguale con primo commit diverso e'
 * un altro clone e non si propone; con prove mancanti sul clone si parla di
 * `origin-only` e non si propone nemmeno. Se il candidato condivide il primo
 * commit (anche senza origin) ma ramo/commit sono cambiati si propone come
 * `moved`, con i motivi elencati nell'anteprima.
 */
export function compareRelinkCandidate(
	target: RelinkIdentity | null | undefined,
	candidate: RelinkCandidate | RelinkIdentity | null | undefined
): RelinkComparison {
	if (!target || !candidate) {
		return { verdict: 'no-identity', selectable: false, issues: ['no-identity'] };
	}
	const targetRepo = lower(target.repoSlug);
	const candRepo = lower(candidate.repoSlug);
	const targetRoot = lower(target.rootCommit);
	const candRoot = lower(candidate.rootCommit);
	const targetBranch = text(target.branch);
	const candBranch = text(candidate.branch);
	const targetHead = lower(target.headCommit);
	const candHead = lower(candidate.headCommit);

	if (!candRepo && !candRoot && !candHead) {
		return { verdict: 'no-identity', selectable: false, issues: ['no-identity'] };
	}
	if (targetRepo && candRepo && targetRepo !== candRepo) {
		return { verdict: 'other-repository', selectable: false, issues: ['repo-different'] };
	}

	const issues: RelinkIssue[] = [];
	const rootKnown = Boolean(targetRoot && candRoot);
	const rootMatches = rootKnown && targetRoot === candRoot;
	const repoMatches = !targetRepo || !candRepo ? true : targetRepo === candRepo;

	// Stesso origin ma primo commit diverso: e' un altro clone.
	if (rootKnown && !rootMatches) {
		return { verdict: 'other-clone', selectable: false, issues: ['root-different'] };
	}

	if (targetRepo && !candRepo) issues.push('origin-missing');
	if (!targetRepo && candRepo) issues.push('origin-missing');
	if (!repoMatches) return { verdict: 'other-repository', selectable: false, issues: ['repo-different'] };

	if (!rootKnown) {
		// Senza primo commit confrontabile, l'origin da solo non identifica il
		// clone: servono almeno ramo e commit uguali, altrimenti non si propone.
		const branchKnown = Boolean(targetBranch && candBranch);
		const headKnown = Boolean(targetHead && candHead);
		if (branchKnown && headKnown && targetBranch === candBranch && targetHead === candHead) {
			return {
				verdict: 'moved',
				selectable: true,
				issues: ['root-unknown']
			};
		}
		return { verdict: 'origin-only', selectable: false, issues: ['root-unknown'] };
	}

	// Primo commit uguale: stessa storia di partenza. Ramo e commit dicono se
	// la copia e' stata spostata cosi' com'era o se ha proseguito altrove.
	if (!targetBranch || !candBranch) issues.push('branch-unknown');
	else if (targetBranch !== candBranch) issues.push('branch-different');
	if (!targetHead || !candHead) issues.push('commit-unknown');
	else if (targetHead !== candHead) issues.push('commit-different');

	if (issues.length === 0) {
		return { verdict: 'exact', selectable: true, issues: [] };
	}
	return { verdict: 'moved', selectable: true, issues };
}

/** Almeno un collegamento scelto: la conferma senza selezioni non ha senso. */
export function hasRelinkScope(scopes: RelinkScopes): boolean {
	return scopes.tile || scopes.history || scopes.queue;
}

/** La coda del nuovo percorso viene caricata (e fermata) se si tocca tessera o coda. */
export function relinkRecoversQueue(scopes: RelinkScopes): boolean {
	return scopes.tile || scopes.queue;
}

export interface RelinkTaskSnapshot {
	id: string;
	queued: boolean;
	scheduled: boolean;
	alreadyManual: boolean;
}

export interface RelinkFreezePlan {
	/** Task in coda da recuperare fermi: manuali o programmati non partono. */
	freezeIds: string[];
	scheduledIds: string[];
}

/**
 * Cosa fermare nella coda del nuovo percorso: ogni task ancora in coda viene
 * fermato finche' l'utente non lo avvia esplicitamente. Un task gia' manuale
 * resta manuale; uno programmato viene marcato scaduto cosi' lo scheduler non
 * lo prende. Nessuna modifica al file del repository.
 */
export function planRelinkFreeze(tasks: readonly RelinkTaskSnapshot[]): RelinkFreezePlan {
	const freezeIds: string[] = [];
	const scheduledIds: string[] = [];
	for (const task of tasks) {
		if (!task.queued) continue;
		if (task.alreadyManual && !task.scheduled) continue;
		freezeIds.push(task.id);
		if (task.scheduled) scheduledIds.push(task.id);
	}
	return { freezeIds, scheduledIds };
}

/** Impostazioni legate al percorso migrate dal ricollegamento. */
export interface RelinkPathSettings {
	freeModelsExcluded?: boolean;
	actionsProject?: boolean;
}

export interface RelinkRecord {
	id: string;
	at: number;
	projectId: string;
	oldPath: string;
	newPath: string;
	scopes: RelinkScopes;
	active: boolean;
	frozenTaskIds?: string[];
	/** Percorso del nuovo progetto dove la coda e' stata fermata. */
	freezePath?: string | null;
	/** Cosa spostare di nuovo indietro quando si annulla il ricollegamento. */
	migratedSettings?: RelinkPathSettings;
}

/**
 * I collegamenti allo storico attivi per un percorso: il percorso stesso per
 * primo, poi si risale la catena A -> B -> C dei ricollegamenti (R-MI-100).
 */
export function activeHistoryPaths(
	projectPath: string,
	records: readonly RelinkRecord[]
): string[] {
	const startKey = relinkPathKey(projectPath);
	if (!startKey) return [];
	const out: string[] = [projectPath];
	const seen = new Set<string>([startKey]);
	const pending: string[] = [startKey];
	while (pending.length > 0) {
		const current = pending.shift()!;
		for (const record of records) {
			if (!record.active || !record.scopes.history) continue;
			if (relinkPathKey(record.newPath) !== current) continue;
			const oldKey = relinkPathKey(record.oldPath);
			if (!oldKey || seen.has(oldKey)) continue;
			seen.add(oldKey);
			out.push(record.oldPath);
			pending.push(oldKey);
		}
	}
	return out;
}

/**
 * I percorsi della coda locale collegati a questo progetto (dal piu' recente),
 * risalendo la stessa catena dei ricollegamenti senza entrare in cicli.
 */
export function activeQueueAliases(
	projectPath: string,
	records: readonly RelinkRecord[]
): string[] {
	const startKey = relinkPathKey(projectPath);
	if (!startKey) return [];
	const out: string[] = [];
	const seen = new Set<string>([startKey]);
	const pending: string[] = [startKey];
	const newestFirst = [...records].reverse();
	while (pending.length > 0) {
		const current = pending.shift()!;
		for (const record of newestFirst) {
			if (!record.active || !record.scopes.queue) continue;
			if (relinkPathKey(record.newPath) !== current) continue;
			const oldKey = relinkPathKey(record.oldPath);
			if (!oldKey || seen.has(oldKey)) continue;
			seen.add(oldKey);
			out.push(record.oldPath);
			pending.push(oldKey);
		}
	}
	return out;
}

/**
 * Sposta un'esclusione dai modelli gratuiti dal vecchio percorso al nuovo
 * (FREE-023, GitHubCopies-07), senza creare doppioni.
 */
export function renameExcludedPath(
	excluded: readonly string[],
	fromPath: string,
	toPath: string
): { excluded: string[]; changed: boolean } {
	const fromKey = pathKey(fromPath);
	const toKey = pathKey(toPath);
	if (!fromKey || !toKey || fromKey === toKey) {
		return { excluded: [...excluded], changed: false };
	}
	if (!excluded.some((item) => pathKey(item) === fromKey)) {
		return { excluded: [...excluded], changed: false };
	}
	const next: string[] = [];
	const seen = new Set<string>();
	let changed = false;
	for (const item of excluded) {
		const mapped = pathKey(item) === fromKey ? toPath : item;
		if (mapped !== item) changed = true;
		const key = pathKey(mapped);
		if (key && seen.has(key)) {
			changed = true;
			continue;
		}
		if (key) seen.add(key);
		next.push(mapped);
	}
	return { excluded: next, changed };
}

/**
 * Sposta in una mappa chiave -> preferenze la voce legata al vecchio percorso
 * del progetto ricollegato (GitHub Actions, GitHubCopies-07).
 */
export function movePathSettingEntry<T>(
	entries: Readonly<Record<string, T>> | null | undefined,
	fromPath: string,
	toPath: string
): { entries: Record<string, T>; changed: boolean } {
	const source = entries ?? {};
	const fromKey = pathKey(fromPath);
	const toKey = pathKey(toPath);
	if (!fromKey || !toKey || fromKey === toKey || !(fromKey in source)) {
		return { entries: { ...source }, changed: false };
	}
	const next: Record<string, T> = {};
	for (const [key, value] of Object.entries(source)) {
		if (key === fromKey) continue;
		next[key] = value;
	}
	next[toKey] = source[fromKey];
	return { entries: next, changed: true };
}
