/**
 * Store della vista «modifiche del ramo» (RAM-008).
 *
 * Un solo comando (`git_branch_diff`) per progetto e ramo: il diff e' three-dot
 * sul merge-base e comprende i commit del ramo piu' il lavoro non committato.
 * Le richieste ravvicinate si fondono (>= 2 s): un agente che scrive ogni pochi
 * secondi non deve far ripartire git a ogni evento.
 */
import type { MachineId } from '#lib/backend/ipc.ts';
import { gitStateKey } from '#lib/stores/gitPoll.ts';
import {
	gitApiFor,
	isGitOpError,
	type BranchDiff,
	type BranchOverview,
	type GitApi,
	type GitOpErrorCode
} from './api.ts';

export interface BranchChangesState {
	branch: string | null;
	/** Base richiesta (override compreso): distingue due letture dello stesso ramo. */
	baseRef: string | null;
	diff: BranchDiff | null;
	loading: boolean;
	error: string | null;
	errorCode: GitOpErrorCode | null;
	loadedAt: number;
}

const MIN_INTERVAL_MS = 2_000;
const OVERVIEW_RETRY_MS = 30_000;

function emptyState(branch: string | null, baseRef: string | null): BranchChangesState {
	return { branch, baseRef, diff: null, loading: false, error: null, errorCode: null, loadedAt: 0 };
}

class BranchDiffStore {
	private states = $state<Record<string, BranchChangesState>>({});
	/** Un client per macchina: la copia che possiede il percorso esegue git. */
	private apis = new Map<MachineId, GitApi>();
	private overviews = new Map<string, BranchOverview>();
	private overviewPending = new Map<string, Promise<BranchOverview | null>>();
	private overviewFailedAt = new Map<string, number>();
	private pending = new Map<string, Promise<void>>();
	private pendingBranch = new Map<string, string>();
	private pendingBase = new Map<string, string>();
	private timers = new Map<string, number>();
	private lastLoad = new Map<string, number>();

	private apiFor(machine: MachineId): GitApi {
		let api = this.apis.get(machine);
		if (!api) {
			api = gitApiFor(machine);
			this.apis.set(machine, api);
		}
		return api;
	}

	stateFor(projectPath: string, machine: MachineId): BranchChangesState | null {
		if (!projectPath) return null;
		return this.states[gitStateKey(machine, projectPath)] ?? null;
	}

	/**
	 * Panoramica del repository per ricavare il sottopercorso del progetto: e'
	 * la chiave per riportare gli stati di `git status` (radice del repo) sulle
	 * righe dell'albero (percorsi del progetto). Un errore non si ritenta a ogni
	 * lettura: le decorazioni degradano al percorso vecchio per 30 s.
	 */
	ensureOverview(projectPath: string, machine: MachineId): Promise<BranchOverview | null> {
		if (!projectPath) return Promise.resolve(null);
		const key = gitStateKey(machine, projectPath);
		const cached = this.overviews.get(key);
		if (cached) return Promise.resolve(cached);
		const running = this.overviewPending.get(key);
		if (running) return running;
		const failedAt = this.overviewFailedAt.get(key) ?? 0;
		if (Date.now() - failedAt < OVERVIEW_RETRY_MS) return Promise.resolve(null);
		const request = this.apiFor(machine)
			.overview(projectPath)
			.then((overview) => {
				this.overviews.set(key, overview);
				this.overviewFailedAt.delete(key);
				return overview;
			})
			.catch(() => {
				this.overviewFailedAt.set(key, Date.now());
				return null;
			})
			.finally(() => {
				this.overviewPending.delete(key);
			});
		this.overviewPending.set(key, request);
		return request;
	}

	/**
	 * Legge il diff del ramo, al massimo una volta ogni 2 s per progetto.
	 * `now` serve al gesto esplicito («Riprova», cambio ramo): salta l'attesa.
	 */
	load(
		projectPath: string,
		machine: MachineId,
		branch: string | null,
		options: { now?: boolean; baseRef?: string | null } = {}
	): Promise<void> {
		if (!projectPath) return Promise.resolve();
		const key = gitStateKey(machine, projectPath);
		const requestedBase = options.baseRef ?? null;
		const requestedBaseKey = requestedBase ?? '';
		const running = this.pending.get(key);
		if (running) {
			// Un altro ramo o un'altra base mentre la lettura e' in corso: si
			// rilegge appena finisce, altrimenti la vista mostrerebbe il confronto
			// precedente.
			if (
				(this.pendingBranch.get(key) ?? '') !== (branch ?? '') ||
				(this.pendingBase.get(key) ?? '') !== requestedBaseKey
			) {
				return running.then(() =>
					this.load(projectPath, machine, branch, { ...options, now: true })
				);
			}
			return running;
		}
		const previous = this.states[key];
		// Cambio ramo o base: e' un gesto esplicito, non si aspetta il timer.
		const changed =
			(previous?.branch ?? null) !== branch ||
			(previous?.baseRef ?? null) !== requestedBase;
		const wait = MIN_INTERVAL_MS - (Date.now() - (this.lastLoad.get(key) ?? 0));
		if (!options.now && !changed && wait > 0) {
			this.schedule(key, wait, projectPath, machine, branch, requestedBase);
			return Promise.resolve();
		}
		// Il gesto esplicito non deve essere sovrascritto dal timer di una
		// richiesta precedente, magari con un'altra base.
		this.clearTimer(key);
		this.lastLoad.set(key, Date.now());
		this.pendingBranch.set(key, branch ?? '');
		this.pendingBase.set(key, requestedBaseKey);
		if (!branch) {
			this.states[key] = emptyState(null, requestedBase);
			return Promise.resolve();
		}
		this.states[key] = {
			branch,
			baseRef: requestedBase,
			// Una base diversa rende vecchio il diff: non si mostra il confronto
			// sbagliato mentre arriva quello nuovo.
			diff: previous?.baseRef === requestedBase ? (previous?.diff ?? null) : null,
			loading: true,
			error: null,
			errorCode: null,
			loadedAt: previous?.loadedAt ?? 0
		};
		const request = this.apiFor(machine)
			.diff(projectPath, branch, requestedBase, true)
			.then((diff) => {
				this.states[key] = {
					branch,
					baseRef: requestedBase,
					diff,
					loading: false,
					error: null,
					errorCode: null,
					loadedAt: Date.now()
				};
			})
			.catch((error: unknown) => {
				const typed = isGitOpError(error) ? error : null;
				this.states[key] = {
					branch,
					baseRef: requestedBase,
					// Il diff precedente resta leggibile: l'errore si mostra sopra.
					diff: this.states[key]?.diff ?? null,
					loading: false,
					error: typed?.message ?? (error instanceof Error ? error.message : String(error)),
					errorCode: typed?.code ?? null,
					loadedAt: Date.now()
				};
			})
			.finally(() => {
				this.pending.delete(key);
				this.pendingBranch.delete(key);
				this.pendingBase.delete(key);
			});
		this.pending.set(key, request);
		return request;
	}

	private schedule(
		key: string,
		wait: number,
		projectPath: string,
		machine: MachineId,
		branch: string | null,
		baseRef: string | null
	): void {
		if (this.timers.has(key)) return;
		const timer = window.setTimeout(() => {
			this.timers.delete(key);
			void this.load(projectPath, machine, branch, { now: true, baseRef });
		}, Math.max(wait, 0));
		this.timers.set(key, timer);
	}

	private clearTimer(key: string): void {
		const timer = this.timers.get(key);
		if (timer === undefined) return;
		window.clearTimeout(timer);
		this.timers.delete(key);
	}
}

export const branchDiffStore = new BranchDiffStore();
