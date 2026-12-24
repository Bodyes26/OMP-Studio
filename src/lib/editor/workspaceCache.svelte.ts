import { getDirtyFilesForProject } from './editorActivity.svelte.ts';
import { disposeFileModel, type ReadingShift } from './monaco';
import { joinProjectPath, pathKey } from '#lib/utils/paths.ts';
import type { PreviewFileStamp } from '#lib/prototype/focusReload.ts';
import { pickEviction } from './workspaceCachePolicy';
import { registerWorkspaceCacheDisposer, unregisterWorkspaceCacheDisposer } from './workspaceCacheRegistry.ts';

export type FileStamp = PreviewFileStamp;

export type FileLoadError = 'too_large' | 'binary' | 'generic' | 'deleted' | 'unverified';

/** `code` mostra solo Monaco, `split` Monaco piu' anteprima, `preview` solo
 *  l'anteprima. Vale solo per i tipi con anteprima (markdown, SVG). */
export type ViewMode = 'code' | 'split' | 'preview';

export interface FileState {
	initialContent: string;
	gitHeadContent: string | null;
	currentText: string;
	decorationIds: string[];
	checkAfterSave?: boolean;
	/** Impronta dell'ultima lettura: una stat identica salta la rilettura (PERF-020). */
	stamp: FileStamp | null;
	/** Vero dopo una risposta di file_git_head, anche quando il file non e' in HEAD. */
	gitHeadLoaded: boolean;
	lastUsed: number;
}

export interface PendingSync {
	path: string;
	stamp: FileStamp | null;
}

export function workspaceFileKey(project: string, path: string): string {
	return `${project}\u0000${path}`;
}

/** Oltre questo numero di radici, le voci piu' vecchie e pulite si chiudono. */
const MAX_WORKSPACES = 8;
/** Tetto per radice: i file non sporchi piu' vecchi lasciano spazio ai nuovi. */
const MAX_FILES_PER_WORKSPACE = 64;
let touchClock = 0;

/**
 * Stato per-file di una radice di progetto (PERF-020): vive fuori dal
 * componente, cosi' il ritorno su una corsia o un progetto riusa contenuto,
 * HEAD, decorazioni, vista e conflitti senza rileggere il disco.
 */
export class WorkspaceCache {
	readonly files = new Map<string, FileState>();
	loadErrors = $state<Record<string, FileLoadError>>({});
	diskConflicts = $state<Record<string, { diskContent: string }>>({});
	unverifiedFiles = $state<Record<string, boolean>>({});
	viewModes = $state<Record<string, ViewMode>>({});
	readingShifts = $state<Record<string, ReadingShift>>({});
	dirtyFiles = $state<Record<string, boolean>>({});
	savingFiles = $state<Record<string, boolean>>({});
	/** Sync in volo e richieste accodate per chiave: una sola lettura alla volta. */
	readonly syncs = new Map<string, Promise<void>>();
	readonly queuedSyncs = new Map<string, PendingSync>();
	/** Generazione dell'ultima lettura avviata per chiave: una risposta
	 *  superata non tocca stato, modello ne' dirty (EditorShell-01). */
	readonly readGenerations = new Map<string, number>();
	/** Falso se la macchina non conosce `file_stat_many` (versione precedente, R-MI-10). */
	statBatchSupported = true;
	/** Ultimo HEAD osservato per questa radice: se cambia, la base Git in cache decade. */
	headCommit: string | null | undefined = undefined;
	/** Letture di HEAD in volo per scheda, riusate finche' HEAD non cambia. */
	readonly headFetches = new Map<
		string,
		{ head: string | null | undefined; state: FileState; promise: Promise<void> }
	>();
	lastUsed = 0;

	constructor(
		readonly key: string,
		readonly machine: string,
		readonly root: string
	) {
		const dirty = getDirtyFilesForProject(root, machine);
		this.dirtyFiles = Object.fromEntries(dirty.map((path) => [workspaceFileKey(root, path), true]));
	}

	touch() {
		this.lastUsed = ++touchClock;
	}

	touchFile(key: string) {
		const state = this.files.get(key);
		if (state) state.lastUsed = ++touchClock;
	}

	beginRead(key: string): number {
		const next = (this.readGenerations.get(key) ?? 0) + 1;
		this.readGenerations.set(key, next);
		return next;
	}

	isCurrentRead(key: string, generation: number): boolean {
		return this.readGenerations.get(key) === generation;
	}

	/** Si chiude solo se nessun buffer e' sporco e nessun salvataggio e' in corso. */
	isEvictable(): boolean {
		return (
			!Object.values(this.dirtyFiles).some(Boolean) &&
			!Object.values(this.savingFiles).some(Boolean)
		);
	}

	/** Toglie un solo file dalla cache, liberando modello, vista e segni collegati. */
	dropFile(key: string) {
		if (!this.files.has(key)) return;
		this.files.delete(key);
		const separator = key.indexOf('\u0000');
		const project = separator === -1 ? this.root : key.slice(0, separator);
		const rel = separator === -1 ? key : key.slice(separator + 1);
		disposeFileModel(joinProjectPath(project, rel), this.machine);
		if (key in this.loadErrors) {
			const { [key]: _, ...rest } = this.loadErrors;
			this.loadErrors = rest;
		}
		if (key in this.diskConflicts) {
			const { [key]: _, ...rest } = this.diskConflicts;
			this.diskConflicts = rest;
		}
		if (key in this.unverifiedFiles) {
			const { [key]: _, ...rest } = this.unverifiedFiles;
			this.unverifiedFiles = rest;
		}
		if (key in this.viewModes) {
			const { [key]: _, ...rest } = this.viewModes;
			this.viewModes = rest;
		}
		if (key in this.readingShifts) {
			const { [key]: _, ...rest } = this.readingShifts;
			this.readingShifts = rest;
		}
	}

	dispose() {
		for (const key of [...this.files.keys()]) this.dropFile(key);
		this.loadErrors = {};
		this.diskConflicts = {};
		this.unverifiedFiles = {};
		this.viewModes = {};
		this.readingShifts = {};
	}
}

const workspaces = new Map<string, WorkspaceCache>();

export function workspaceCacheFor(machine: string, root: string): WorkspaceCache {
	const key = `${machine}\u0000${pathKey(root)}`;
	let cache = workspaces.get(key);
	if (!cache) {
		const created = new WorkspaceCache(key, machine, root);
		cache = created;
		workspaces.set(key, created);
		registerWorkspaceCacheDisposer(key, () => {
			if (workspaces.get(key) !== created) return;
			workspaces.delete(key);
			created.dispose();
			created.dirtyFiles = {};
			created.savingFiles = {};
		});
	}
	cache.touch();
	return cache;
}

/**
 * Espelle le radici piu' vecchie oltre il tetto. Va chiamata fuori dalle
 * derivazioni reattive: `dispose` scrive stato reattivo delle cache espulse.
 */
export function pruneWorkspaceCaches(keepKey: string) {
	evictWorkspaces(keepKey);
}

/** Dal `fileKey` completo alla cache della radice che possiede il file. */
export function workspaceCacheForKey(machine: string, key: string): WorkspaceCache {
	const separator = key.indexOf('\u0000');
	const root = separator === -1 ? key : key.slice(0, separator);
	return workspaceCacheFor(machine, root);
}

function evictWorkspaces(keepKey: string) {
	while (workspaces.size > MAX_WORKSPACES) {
		const victimKey = pickEviction(
			Array.from(workspaces.values()).map((ws) => ({
				key: ws.key,
				lastUsed: ws.lastUsed,
				evictable: ws.isEvictable()
			})),
			keepKey
		);
		if (!victimKey) return;
		const victim = workspaces.get(victimKey);
		if (!victim) return;
		workspaces.delete(victimKey);
		unregisterWorkspaceCacheDisposer(victimKey);
		victim.dispose();
	}
}

export function capWorkspaceFiles(ws: WorkspaceCache, keepKey: string) {
	while (ws.files.size > MAX_FILES_PER_WORKSPACE) {
		const victimKey = pickEviction(
			Array.from(ws.files.entries()).map(([key, state]) => ({
				key,
				lastUsed: state.lastUsed,
				evictable: !ws.dirtyFiles[key] && !ws.savingFiles[key]
			})),
			keepKey
		);
		if (!victimKey) return;
		ws.dropFile(victimKey);
	}
}
