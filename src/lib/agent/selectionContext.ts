// Riferimento alla selezione attiva dell'editor Monaco, legato al progetto di
// appartenenza. La richiesta porta per impostazione predefinita un riferimento
// dinamico (file e righe): il contenuto selezionato entra nel prompt solo dopo
// un'azione esplicita di istantanea. Nessun elenco di schede o codice viene
// aggiunto automaticamente.

import { untrack } from 'svelte';
import { projectStore, normalizeProjectPath } from '#lib/stores/projects.svelte.ts';
import { joinProjectPath } from '#lib/utils/paths.ts';
import {
	getActiveEditorInfo,
	subscribeActiveEditor,
	type ActiveEditorInfo
} from '#lib/editor/activeEditor.ts';
import {
	EDITOR_CONTEXT_MARKER,
	formatEditorContext
} from '#lib/editor/editorContextParsing.ts';

export interface SelectionScope {
	cwd: string;
	projectKey?: string | null;
	laneId?: string | null;
}

export interface ActiveSelectionReference {
	/** Percorso relativo alla radice del progetto, con separatori `/`. */
	file: string;
	/** Percorso assoluto solo per confronti interni, non entra nel prompt. */
	absolutePath: string;
	startLine: number;
	endLine: number;
	startColumn: number;
	endColumn: number;
	snapshot: boolean;
	/** Testo catturato presente solo quando `snapshot` e' true. */
	text?: string;
}

export interface LiveSelection {
	reference: ActiveSelectionReference;
	selectedText: string;
	/** Chiave di tile, corsia e workspace a cui appartiene l'istantanea. */
	projectKey: string;
}

interface StoredSnapshot {
	file: string;
	absolutePath: string;
	startLine: number;
	endLine: number;
	startColumn: number;
	endColumn: number;
	text: string;
}

interface ResolvedScope {
	key: string;
	workspacePath: string;
	activeFile: string | null;
}

const snapshots = new Map<string, StoredSnapshot>();
const snapshotListeners = new Set<() => void>();

function looksWindowsPath(path: string): boolean {
	return !path.startsWith('/') && (/^[A-Za-z]:/.test(path) || path.startsWith('\\\\'));
}

function samePath(left: string, right: string): boolean {
	const win = looksWindowsPath(left) || looksWindowsPath(right);
	return normalizeProjectPath(left, win).toLowerCase() === normalizeProjectPath(right, win).toLowerCase();
}

function pathKeyFor(path: string): string {
	const win = looksWindowsPath(path);
	return normalizeProjectPath(path, win).toLowerCase();
}

function relativeInsideRoot(root: string, absolutePath: string): string | null {
	const win = looksWindowsPath(root) || looksWindowsPath(absolutePath);
	const normalizedRoot = normalizeProjectPath(root, win);
	const normalizedAbs = normalizeProjectPath(absolutePath, win);
	const rootKey = normalizedRoot.toLowerCase();
	const absKey = normalizedAbs.toLowerCase();
	const sep = win ? '\\' : '/';
	const prefix = rootKey.endsWith(sep) ? rootKey : `${rootKey}${sep}`;
	if (!absKey.startsWith(prefix)) return null;
	const relative = normalizedAbs.slice(prefix.length).replace(/\\/g, '/');
	return relative || null;
}

function notifySnapshotChange(): void {
	for (const listener of [...snapshotListeners]) {
		try {
			listener();
		} catch {
			// un consumatore non deve impedire l'aggiornamento degli altri
		}
	}
}

/**
 * Estrae il riferimento dalla selezione Monaco dato il progetto. Funzione pura
 * sui dati ricevuti: il chiamante decide se quel progetto e' quello attivo.
 * Un cursore senza intervallo selezionato non produce alcun riferimento.
 */
export function resolveSelectionFromEditor(
	editorInfo: ActiveEditorInfo | null | undefined,
	workspacePath: string,
	activeFile: string | null | undefined
): { reference: ActiveSelectionReference; selectedText: string } | null {
	const activePath = editorInfo?.activePath;
	const selection = editorInfo?.selection;
	if (!workspacePath || !activePath || !selection || !activeFile) return null;

	const expectedPath = joinProjectPath(workspacePath, activeFile);
	if (!samePath(expectedPath, activePath)) return null;

	// Il file deve stare davvero sotto la radice del progetto: un editor
	// rimasto su un'altra cartella non deve fissare riferimenti altrui.
	const relative = relativeInsideRoot(workspacePath, activePath);
	if (!relative) return null;

	if (!selection.selectionText || selection.selectionText.trim().length === 0) return null;

	const startLine = Math.max(1, Math.min(selection.startLine, selection.endLine));
	const endLine = Math.max(1, Math.max(selection.startLine, selection.endLine));
	const forward = selection.startLine <= selection.endLine;
	const startColumn = forward ? selection.startColumn : selection.endColumn;
	const endColumn = forward ? selection.endColumn : selection.startColumn;

	return {
		reference: {
			file: relative,
			absolutePath: activePath,
			startLine,
			endLine,
			startColumn,
			endColumn,
			snapshot: false
		},
		selectedText: selection.selectionText
	};
}

function resolveScopeProject(scope: SelectionScope | null | undefined): ResolvedScope | null {
	if (!scope?.cwd) return null;
	const active = projectStore.activeProject;
	if (!active) return null;
	if (scope.projectKey && scope.projectKey !== active.id) return null;
	if (scope.laneId && active.lane.laneId !== scope.laneId) return null;
	const workspacePath = active.lane.workspacePath;
	if (!workspacePath) return null;
	if (!samePath(workspacePath, scope.cwd)) return null;
	return {
		// Tile e corsia fanno parte della chiave: due copie dello stesso progetto
		// con lo stesso percorso non condividono l'istantanea.
		key: `${active.id}|${active.lane.laneId}|${pathKeyFor(workspacePath)}`,
		workspacePath,
		activeFile: active.lane.activeFile ?? null
	};
}

function resolveLiveSelection(scope: SelectionScope | null | undefined): LiveSelection | null {
	const project = resolveScopeProject(scope);
	if (!project) return null;
	const resolved = resolveSelectionFromEditor(
		getActiveEditorInfo(),
		project.workspacePath,
		project.activeFile
	);
	if (!resolved) return null;
	return { ...resolved, projectKey: project.key };
}

function snapshotMatches(snapshot: StoredSnapshot, reference: ActiveSelectionReference): boolean {
	return (
		snapshot.file === reference.file &&
		samePath(snapshot.absolutePath, reference.absolutePath) &&
		snapshot.startLine === reference.startLine &&
		snapshot.endLine === reference.endLine &&
		snapshot.startColumn === reference.startColumn &&
		snapshot.endColumn === reference.endColumn
	);
}

/**
 * Riferimento della selezione attiva per la sessione/progetto indicato, oppure
 * null. Se per quella stessa selezione e' stata fissata un'istantanea, il
 * riferimento torna con `snapshot: true` e il testo catturato.
 */
export function getActiveSelectionReference(
	scope: SelectionScope | null | undefined
): ActiveSelectionReference | null {
	const live = resolveLiveSelection(scope);
	if (!live) return null;
	const stored = snapshots.get(live.projectKey);
	if (stored && snapshotMatches(stored, live.reference)) {
		return { ...live.reference, snapshot: true, text: stored.text };
	}
	return live.reference;
}

/** Azione esplicita: fissa o toglie l'istantanea della selezione corrente. */
export function toggleSelectionSnapshot(scope: SelectionScope | null | undefined): boolean {
	const live = resolveLiveSelection(scope);
	if (!live) {
		const project = resolveScopeProject(scope);
		if (project && snapshots.delete(project.key)) notifySnapshotChange();
		return false;
	}
	const existing = snapshots.get(live.projectKey);
	if (existing && snapshotMatches(existing, live.reference)) {
		snapshots.delete(live.projectKey);
		notifySnapshotChange();
		return false;
	}
	snapshots.set(live.projectKey, {
		file: live.reference.file,
		absolutePath: live.reference.absolutePath,
		startLine: live.reference.startLine,
		endLine: live.reference.endLine,
		startColumn: live.reference.startColumn,
		endColumn: live.reference.endColumn,
		text: live.selectedText
	});
	notifySnapshotChange();
	return true;
}

export function clearSelectionSnapshot(scope: SelectionScope | null | undefined): void {
	const project = resolveScopeProject(scope);
	if (!project) return;
	if (snapshots.delete(project.key)) notifySnapshotChange();
}

/** Sottoscrive i cambi di selezione Monaco e delle istantanee per la UI. */
export function subscribeSelectionContext(listener: () => void): () => void {
	// Monaco notifica in modo sincrono anche da dentro gli effetti dell'editor
	// (cambio o chiusura di una scheda). Senza untrack lo stato che il listener
	// legge e scrive (es. `revision++` del tag) diventa dipendenza di
	// quell'effetto, che si rilancia all'infinito: effect_update_depth_exceeded
	// e superficie dell'editor in errore alla chiusura con Ctrl+W.
	const run = () => untrack(listener);
	const unsubscribeEditor = subscribeActiveEditor(run);
	snapshotListeners.add(run);
	return () => {
		unsubscribeEditor();
		snapshotListeners.delete(run);
	};
}

/** Blocco [Editor Context] per un riferimento; null se non ci sono dati utili. */
export function formatSelectionReferenceBlock(
	reference: ActiveSelectionReference | null | undefined
): string | null {
	if (!reference) return null;
	return formatEditorContext([
		{
			file: reference.file,
			startLine: reference.startLine,
			endLine: reference.endLine,
			snapshot: reference.snapshot,
			text: reference.snapshot ? reference.text : undefined
		}
	]);
}

/** Contesto della selezione attiva per il progetto, pronto da accodare. */
export function buildSelectionContext(scope: SelectionScope | null | undefined): string | null {
	return formatSelectionReferenceBlock(getActiveSelectionReference(scope));
}

/**
 * Accoda il contesto al prompt in modo idempotente. Usato anche dai task che
 * vogliono fissare un riferimento/istantanea al momento della preparazione.
 */
export function appendSelectionReference(
	prompt: string,
	reference: ActiveSelectionReference | null | undefined
): string {
	const trimmed = prompt.trim();
	if (!reference || trimmed.includes(EDITOR_CONTEXT_MARKER)) return trimmed;
	const block = formatSelectionReferenceBlock(reference);
	if (!block) return trimmed;
	return trimmed ? `${trimmed}\n\n${block}` : block;
}
