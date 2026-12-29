import { normalizeProjectPath } from '#lib/utils/paths.ts';
import { m } from '#lib/paraglide/messages.js';

declare const projectIdBrand: unique symbol;
declare const laneIdBrand: unique symbol;
declare const canonicalProjectPathBrand: unique symbol;
declare const workspacePathBrand: unique symbol;

export type ProjectId = string & { readonly [projectIdBrand]: 'ProjectId' };
export type LaneId = string & { readonly [laneIdBrand]: 'LaneId' };
export type CanonicalProjectPath = string & {
	readonly [canonicalProjectPathBrand]: 'CanonicalProjectPath';
};
export type WorkspacePath = string & { readonly [workspacePathBrand]: 'WorkspacePath' };

export type AgentState = 'idle' | 'working' | 'attention' | 'finished' | 'unknown';
export type AgentSurface = 'terminal' | 'gui';
export type LaneStatus = 'active' | 'review_ready' | 'conflict' | 'integrating' | 'archived' | 'closed';
/**
 * Chi ha creato la corsia. Governa lo slot unico di auto-dispatch (W09):
 * una corsia `manual` sospende l'auto-avvio, una corsia `auto` occupa lo slot
 * finche' non viene archiviata (integrata o rifiutata).
 */
export type LaneOrigin = 'main' | 'manual' | 'auto';

export interface AgentLane {
	projectId: ProjectId;
	laneId: LaneId;
	title: string;
	workspacePath: WorkspacePath | null;
	branch: string | null;
	baseCommit: string | null;
	targetBranch: string | null;
	createdAt: number | null;
	status: LaneStatus;
	origin: LaneOrigin;
	ptyId?: number;
	agentState: AgentState;
	openFiles: string[];
	activeFile: string | null;
	surface: AgentSurface;
	/** Tipo di corsia: 'git' (default worktree) oppure 'lab' (prototipo Laboratorio). */
	kind: 'git' | 'lab';
	/** ID del prototipo per corsie Lab (formato p-YYYYMMDD-xxxxxx). */
	labPrototypeId?: string | null;
	/** Indica se il titolo e' stato bloccato manualmente dall'utente. */
	titleLocked?: boolean;
	/** Indica se la corsia e' associata a un branch git preesistente adottato. */
	adopted?: boolean;
	/** Scheda «nuovo ramo» senza ramo ne' cartella: vive solo in memoria (RAM-029). */
	draft?: boolean;
}

export type ProjectStack = 'aspnet' | 'dotnet' | 'vite' | 'svelte' | 'node' | 'static';

/**
 * Come il progetto ripristina le dipendenze .NET. `package_reference` riusa la
 * cache globale NuGet senza duplicare nulla nel worktree; `packages_config`
 * copia i binari dentro `packages/` e va segnalato prima del primo restore.
 */
export type RestoreMode = 'none' | 'package_reference' | 'packages_config' | 'mixed';

export interface NativeCacheRecord {
	kind: 'nuget';
	path: string | null;
	available: boolean;
}

export interface ProjectWorktreeProfile {
	projectId: ProjectId;
	canonicalProjectPath: CanonicalProjectPath;
	detectedStacks: ProjectStack[];
	restoreMode: RestoreMode;
	/** Percorsi relativi dei manifesti che hanno determinato lo stack. */
	manifests: string[];
	/** Cartelle rigenerabili: mai copiate, mai collegate con junction. */
	generatedDirectories: string[];
	nativeCaches: NativeCacheRecord[];
	/** File locali non versionati autorizzati dall'utente: solo percorsi. */
	untrackedFileAllowlist: string[];
	/** Candidati gia' sottoposti all'utente: non vengono piu' riproposti. */
	reviewedCandidates: string[];
	detectedAt: number | null;
	confirmedAt: number | null;
}

export interface TaskRunRecord {
	runId: string;
	taskId: string;
	projectId: ProjectId;
	laneId: LaneId;
	/** Titolo della corsia al momento del lancio: la corsia puo' sparire. */
	laneTitle: string;
	/** Distingue nello storico i lanci sul working tree dai lanci in worktree. */
	laneKind: 'main' | 'worktree';
	sessionId: string | null;
	workspacePath: WorkspacePath;
	targetBranch: string | null;
	branch: string | null;
	startedAt: number;
	finishedAt: number | null;
}

export const MAIN_LANE_ID = 'main' as LaneId;

function nonEmpty(value: string, name: string): string {
	const normalized = value.trim();
	// Il messaggio arriva fino alla UI quando un chiamante passa un id vuoto:
	// segue la lingua attiva invece di restare in italiano.
	if (!normalized) throw new Error(m.l10n_state_value_cannot_be_empty({ name }));
	return normalized;
}

export function projectId(value: string): ProjectId {
	return nonEmpty(value, 'projectId') as ProjectId;
}

export function laneId(value: string): LaneId {
	return nonEmpty(value, 'laneId') as LaneId;
}

/**
 * Un percorso che descrive un progetto remoto appartiene al sistema della
 * macchina che lo possiede, non a quello di chi guarda: normalizzarlo con
 * `isWindows` locale trasformava `/Users/maurizio/x` del Mac in
 * `\Users\maurizio\x` e `omp` sul Mac non trovava piu' la cartella
 * («No such file or directory»), lasciando il progetto in caricamento.
 * Con `win` esplicito la semantica e' quella del proprietario; senza, resta
 * quella della macchina locale come prima.
 */
export function canonicalProjectPath(value: string, win?: boolean): CanonicalProjectPath {
	const normalized = normalizeProjectPath(value, win);
	return nonEmpty(normalized, 'canonicalProjectPath') as CanonicalProjectPath;
}

export function workspacePath(value: string, win?: boolean): WorkspacePath {
	const normalized = normalizeProjectPath(value, win);
	return nonEmpty(normalized, 'workspacePath') as WorkspacePath;
}

function workspacePathFromCanonical(path: CanonicalProjectPath): WorkspacePath {
	return path as string as WorkspacePath;
}

export function createMainLane(
	ownerProjectId: ProjectId,
	canonicalPath: CanonicalProjectPath | null,
	surface: AgentSurface,
	options?: {
		kind?: 'git' | 'lab';
		labPrototypeId?: string | null;
		workspacePath?: WorkspacePath | null;
		title?: string;
	}
): AgentLane {
	return {
		projectId: ownerProjectId,
		laneId: MAIN_LANE_ID,
		title: options?.title ?? m.lanestrip_tab_main(),
		workspacePath:
			options?.workspacePath ??
			(canonicalPath ? workspacePathFromCanonical(canonicalPath) : null),
		branch: null,
		baseCommit: null,
		targetBranch: null,
		createdAt: null,
		status: 'active',
		origin: 'main',
		agentState: 'unknown',
		openFiles: [],
		activeFile: null,
		surface,
		kind: options?.kind ?? 'git',
		labPrototypeId: options?.labPrototypeId ?? null,
		adopted: false
	};
}
