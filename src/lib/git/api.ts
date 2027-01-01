/**
 * Contratto dei comandi Git per ramo (registro `docs/requisiti/rami.md`).
 *
 * Ogni comando prende un solo argomento `args` (struct Rust in camelCase) e si
 * instrada alla macchina del progetto, passata esplicitamente: due copie con lo
 * stesso percorso su macchine diverse non si distinguono dal solo percorso, e un
 * progetto remoto deve eseguire git sulla sua copia (R-MI-06, RAM-017).
 */
import type { BackendCommand } from '#lib/backend/commands.ts';
import { invoke, type MachineId } from '#lib/backend/ipc.ts';
import type { GitStateSnapshot } from '#lib/stores/gitState.svelte.ts';
import type { CommitInfo } from '#lib/components/git/types.ts';

export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect';

export type RemoteProvider = 'github' | 'gitlab' | 'bitbucket' | 'azure' | 'gitea' | 'other';

export interface RemoteInfo {
	name: string;
	fetchUrl: string;
	pushUrl: string;
	provider: RemoteProvider;
	/** Pagina web del repository (https://host/owner/repo), se ricavabile. */
	webUrl: string | null;
	host: string | null;
	/** `owner/repo` (o percorso del progetto per GitLab), se ricavabile. */
	slug: string | null;
}

/** Da dove viene la base del ramo (RAM-007), nell'ordine di precedenza. */
export type BaseSource = 'override' | 'upstream' | 'default' | 'conventional' | 'primary' | 'none';

export interface StudioBranchMeta {
	laneId: string | null;
	managed: boolean;
	adopted: boolean;
	baseCommit: string | null;
	targetBranch: string | null;
	/** Ricevuta di integrazione di Studio (squash/merge registrato). */
	integratedCommit: string | null;
	/** Target reale della ricevuta, quando la chiave e' presente. */
	integratedTarget?: string | null;
}

export interface BranchInfo {
	name: string;
	tip: string;
	/** Secondi Unix del commit in cima. */
	committerDate: number;
	authorEmail: string | null;
	subject: string;
	upstream: string | null;
	/** Upstream configurato ma ref remoto sparito (`[gone]`). */
	upstreamGone: boolean;
	ahead: number | null;
	behind: number | null;
	/** Cartella in cui il ramo e' in checkout (copia principale o worktree). */
	worktreePath: string | null;
	/** In checkout nella copia principale. */
	isPrimary: boolean;
	lockedReason: string | null;
	prunableReason: string | null;
	studio: StudioBranchMeta;
	/** Base risolta (nome di ramo locale o `remote/ramo`), null se non risolvibile. */
	baseRef: string | null;
	baseSource: BaseSource;
	/** Gia' contenuto nella base (antenato o ricevuta di integrazione). */
	mergedIntoBase: boolean;
	isDefault: boolean;
}

export interface RemoteBranchInfo {
	remote: string;
	/** Nome senza il prefisso del remote. */
	name: string;
	/** `origin/feature/x`. */
	ref: string;
	tip: string;
	committerDate: number;
	authorEmail: string | null;
	subject: string;
	/** Ramo locale che lo segue come upstream, se c'e'. */
	trackedBy: string | null;
}

export interface BranchOverview {
	repoRoot: string;
	/** Percorso del progetto dentro il repository ('' se coincide con la radice). */
	projectSubpath: string;
	primaryCheckoutPath: string;
	primaryBranch: string | null;
	primaryDetached: boolean;
	/** Repository senza commit. */
	unborn: boolean;
	defaultBranch: string | null;
	remotes: RemoteInfo[];
	userEmail: string | null;
	/** Operazione in corso nella cartella interrogata. */
	operation: GitOperation | null;
	branches: BranchInfo[];
	remoteBranches: RemoteBranchInfo[];
}

/** Errore tipizzato dei comandi git per ramo. */
export type GitOpErrorCode =
	| 'dirty'
	| 'ignored_files'
	| 'operation_in_progress'
	| 'busy_process'
	| 'checked_out_elsewhere'
	| 'locked'
	| 'unborn'
	| 'not_found'
	| 'invalid_name'
	| 'already_exists'
	| 'protected'
	| 'not_merged'
	| 'nothing_to_commit'
	| 'hook_failed'
	| 'index_locked'
	| 'no_upstream'
	| 'no_remote'
	| 'auth'
	| 'network'
	| 'timeout'
	| 'conflict'
	| 'diverged'
	| 'rejected'
	| 'unsupported'
	| 'git';

export interface GitOpError {
	code: GitOpErrorCode;
	message: string;
	detail?: string | null;
}

export function isGitOpError(value: unknown): value is GitOpError {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as GitOpError).code === 'string' &&
		typeof (value as GitOpError).message === 'string'
	);
}

export type DiffFileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | 'X';

export interface BranchDiffFile {
	/** Relativo alla cartella del progetto, separatore `/`. */
	path: string;
	oldPath: string | null;
	status: DiffFileStatus;
	additions: number;
	deletions: number;
	binary: boolean;
	/** Cambiato nei commit del ramo rispetto al merge-base. */
	committed: boolean;
	/** Cambiato nella cartella (non committato o non tracciato). */
	working: boolean;
	/** Fuori dalla sottocartella del progetto. */
	outside: boolean;
}

export interface BranchCommit {
	sha: string;
	short: string;
	subject: string;
	author: string;
	time: number;
}

export interface BranchDiff {
	branch: string;
	baseRef: string | null;
	mergeBase: string | null;
	/** Commit del ramo non nella base. */
	ahead: number;
	/** Commit della base non nel ramo. */
	behind: number;
	files: BranchDiffFile[];
	commits: BranchCommit[];
	additions: number;
	deletions: number;
	/** Motivo per cui il diff non e' calcolabile (shallow, storie sconnesse). */
	unavailable: string | null;
}

export interface CommitResult {
	sha: string;
	short: string;
}

export type PullStrategy = 'ff' | 'rebase' | 'merge';

export interface PullResult {
	result: 'up_to_date' | 'fast_forward' | 'rebased' | 'merged' | 'diverged' | 'conflict';
	conflicts: string[];
	/** Spiegazione aggiuntiva (es. modifiche rimaste nello stash `autostash`). */
	detail?: string | null;
	ahead: number;
	behind: number;
}

export interface PushResult {
	result: 'pushed' | 'up_to_date' | 'rejected_non_ff' | 'rejected';
	message: string;
	upstream: string | null;
}

export type MergeMode = 'ff' | 'merge' | 'squash';

export interface MergeResult {
	result: 'merged' | 'fast_forward' | 'up_to_date' | 'conflict';
	sha: string | null;
	conflicts: string[];
}

export interface BranchDeleteResult {
	deletedLocal: boolean;
	deletedRemote: boolean;
	remoteError: string | null;
}

export interface OperationState {
	operation: GitOperation | null;
	conflicts: string[];
}

export type PrState = 'open' | 'closed' | 'merged';
export type CheckState = 'success' | 'failure' | 'pending' | 'none' | 'unknown';

export interface PrCheck {
	name: string;
	/** Nome del workflow, quando il provider lo fornisce (RAM-013). */
	workflow?: string | null;
	state: CheckState;
	url: string | null;
}

export interface PrInfo {
	number: number;
	url: string;
	title: string;
	state: PrState;
	draft: boolean;
	baseRef: string;
	headRef: string;
	headSha: string | null;
	mergeable: 'mergeable' | 'conflicting' | 'unknown';
	reviewDecision: 'approved' | 'changes_requested' | 'review_required' | null;
	checks: {
		state: CheckState;
		total: number;
		passed: number;
		failed: number;
		pending: number;
		items: PrCheck[];
	};
}

/** Cosa puo' fare Studio con le PR di questo remote. */
export interface PrCapability {
	provider: RemoteProvider;
	/** API complete (GitHub con gh o token). */
	api: boolean;
	/** Pagina «nuova PR» nel browser, per ogni provider riconosciuto. */
	compareUrl: string | null;
}

/** Comandi git instradati alla macchina che possiede la copia. */
export function gitApiFor(machine: MachineId) {
	function call<T>(command: BackendCommand, _path: string, args: Record<string, unknown>): Promise<T> {
		return invoke<T>(command, { args }, { machine });
	}
	return {
		overview: (projectPath: string) => call<BranchOverview>('git_branches_overview', projectPath, { projectPath }),

		/** Checkout nella copia principale con le guardie di RAM-004 ricontrollate nel backend. */
		switchBranch: (projectPath: string, branch: string) =>
			call<void>('git_branch_switch', projectPath, { projectPath, branch }),

		createBranch: (projectPath: string, name: string, startPoint: string | null, checkout: boolean) =>
			call<void>('git_branch_create_v2', projectPath, { projectPath, name, startPoint, checkout }),

		renameBranch: (projectPath: string, from: string, to: string) =>
			call<void>('git_branch_rename', projectPath, { projectPath, from, to }),

		deleteBranch: (
			projectPath: string,
			name: string,
			force: boolean,
			remote: string | null,
			discardIgnored = false
		) => {
			const args: Record<string, unknown> = { projectPath, name, force, remote };
			if (discardIgnored) args.discardIgnored = true;
			return call<BranchDeleteResult>('git_branch_delete', projectPath, args);
		},

		/** Crea un ramo locale che segue `remoteRef` (es. `origin/feature/x`). */
		trackBranch: (projectPath: string, remoteRef: string) =>
			call<{ name: string }>('git_branch_track', projectPath, { projectPath, remoteRef }),

		setBase: (projectPath: string, branch: string, baseRef: string | null) =>
			call<void>('git_branch_set_base', projectPath, { projectPath, branch, baseRef }),

		diff: (projectPath: string, branch: string, baseRef: string | null, includeWorking: boolean) =>
			call<BranchDiff>('git_branch_diff', projectPath, { projectPath, branch, baseRef, includeWorking }),

		/** `exclude`: percorsi relativi alla radice del repository, come li da' `git status`. */
		commit: (workspacePath: string, message: string, exclude: string[]) =>
			call<CommitResult>('git_commit', workspacePath, { workspacePath, message, exclude }),

		suggestCommitMessage: (workspacePath: string, exclude: string[]) =>
			call<{ message: string }>('git_commit_message_suggest', workspacePath, { workspacePath, exclude }),

		pull: (workspacePath: string, strategy: PullStrategy) =>
			call<PullResult>('git_pull', workspacePath, { workspacePath, strategy }),

		push: (
			workspacePath: string,
			branch: string,
			options: { remote?: string | null; setUpstream?: boolean; forceWithLease?: boolean } = {}
		) =>
			call<PushResult>('git_push', workspacePath, {
				workspacePath,
				branch,
				remote: options.remote ?? null,
				setUpstream: options.setUpstream ?? false,
				forceWithLease: options.forceWithLease ?? false
			}),

		operationState: (workspacePath: string) =>
			call<OperationState>('git_operation_state', workspacePath, { workspacePath }),
		operationContinue: (workspacePath: string) =>
			call<OperationState>('git_operation_continue', workspacePath, { workspacePath }),
		operationAbort: (workspacePath: string) =>
			call<OperationState>('git_operation_abort', workspacePath, { workspacePath }),

		/** Merge sui ref, senza checkout del target; conflitti: target intatto. */
		mergeInto: (projectPath: string, source: string, target: string, mode: MergeMode, message: string | null) =>
			call<MergeResult>('git_merge_into', projectPath, { projectPath, source, target, mode, message }),

		/** Merge reale nella cartella: i conflitti restano da risolvere li'. */
		mergeInPlace: (workspacePath: string, other: string, mode: MergeMode) =>
			call<MergeResult>('git_merge_in_place', workspacePath, { workspacePath, other, mode }),

		prCapability: (projectPath: string, branch: string, base: string | null) =>
			call<PrCapability>('pr_capability', projectPath, { projectPath, branch, base }),
		prStatus: (projectPath: string, branch: string) =>
			call<PrInfo | null>('pr_status', projectPath, { projectPath, branch }),
		prCreate: (projectPath: string, branch: string, base: string, title: string, body: string, draft: boolean) =>
			call<PrInfo>('pr_create', projectPath, { projectPath, branch, base, title, body, draft }),
		prMerge: (projectPath: string, number: number, method: 'merge' | 'squash' | 'rebase', headSha: string | null) =>
			call<{ merged: boolean; queued?: boolean; message: string | null }>('pr_merge', projectPath, {
				projectPath,
				number,
				method,
				headSha
			}),
		suggestPrText: (projectPath: string, branch: string, base: string) =>
			call<{ title: string; body: string }>('pr_text_suggest', projectPath, { projectPath, branch, base })
	};
}

export type GitApi = ReturnType<typeof gitApiFor>;

/** Una parte della lettura unica del pannello (PERF-029): il proprio esito. */
export type GitPanelPart<T> = { ok: true; value: T } | { ok: false; error: unknown };

export interface GitPanelReadResult {
	overview: GitPanelPart<BranchOverview>;
	operationState: GitPanelPart<OperationState>;
	state: GitPanelPart<GitStateSnapshot>;
	diff: GitPanelPart<BranchDiff | null>;
	lastCommit: GitPanelPart<CommitInfo | null>;
	recentCommits: GitPanelPart<CommitInfo[]>;
}

/**
 * Tutto cio' che il pannello Git legge al montaggio in una richiesta sola
 * (PERF-029): in locale e sull'host che sa rispondere; un guasto di una parte
 * non nasconde le altre.
 */
export function readGitPanel(machine: MachineId, projectPath: string, limit = 10): Promise<GitPanelReadResult> {
	return invoke<GitPanelReadResult>('git_panel_read', { projectPath, limit }, { machine });
}
