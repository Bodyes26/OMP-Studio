import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { perfSample } from '#lib/perf.ts';
import { pathKey } from '#lib/utils/paths.ts';
import { projectStore } from './projects.svelte.ts';
import { gitStateStore, type GitStatusRefreshDetail } from './gitState.svelte.ts';

export type { GitStatusRefreshDetail };

export interface GitDiffStats {
	additions: number;
	deletions: number;
	files: number;
	isRepo: boolean;
}

const CACHE_TTL_MS = 5_000;
const REFRESH_DEBOUNCE_MS = 180;
const EMPTY_STATS: GitDiffStats = Object.freeze({
	additions: 0,
	deletions: 0,
	files: 0,
	isRepo: false
});

class GitDiffStore {
	private statsByPath = $state<Record<string, GitDiffStats>>({});
	private updatedAt = new Map<string, number>();
	private pending = new Map<string, Promise<void>>();
	private queuedRefresh = new Set<string>();
	private refreshTimers = new Map<string, number>();

	/** Lo stesso percorso puo' esistere su due macchine: la chiave le distingue. */
	private keyOf(projectPath: string, machine: MachineId = projectStore.machineOfPath(projectPath)): string {
		const path = pathKey(projectPath);
		return path ? `${machine}|${path}` : '';
	}

	forPath(projectPath: string, machine?: MachineId): GitDiffStats {
		return this.statsByPath[this.keyOf(projectPath, machine)] ?? EMPTY_STATS;
	}

	/** Indica se le statistiche per il percorso sono state aggiornate di recente. */
	wasRefreshedRecently(projectPath: string, thresholdMs = CACHE_TTL_MS, machine?: MachineId): boolean {
		const key = this.keyOf(projectPath, machine);
		if (!key) return false;
		return Date.now() - (this.updatedAt.get(key) ?? 0) < thresholdMs;
	}

	/** Invalida la cache per forzare un ricaricamento alla richiesta successiva. */
	markStale(projectPath?: string): void {
		if (projectPath) {
			const path = pathKey(projectPath);
			for (const key of this.updatedAt.keys()) if (path && key.endsWith(`|${path}`)) this.updatedAt.delete(key);
		} else {
			this.updatedAt.clear();
		}
		// Lo stato unico e' la fonte: senza questo la tessera resterebbe ferma
		// fino alla scadenza mentre il pannello Git mostra gia' il nuovo stato.
		gitStateStore.markStale(projectPath);
	}

	/** Lo stato del repository e' gia' stato riletto: si prende quello. */
	markSharedFresh(projectPath: string, machine?: MachineId): void {
		this.updatedAt.delete(this.keyOf(projectPath, machine));
	}

	/** Percorso non piu' usato: niente timer ne' rilettura accodata, che
	 * riaccenderebbero il watcher appena rilasciato. */
	release(projectPath: string, machine: MachineId): void {
		const key = this.keyOf(projectPath, machine);
		if (!key) return;
		clearTimeout(this.refreshTimers.get(key));
		this.refreshTimers.delete(key);
		this.queuedRefresh.delete(key);
		this.updatedAt.delete(key);
	}

	/** Marca obsoleti tutti i progetti tranne quello indicato. */
	markOthersStale(exceptProjectPath: string, machine?: MachineId): void {
		const keepKey = this.keyOf(exceptProjectPath, machine);
		for (const key of this.updatedAt.keys()) {
			if (key !== keepKey) {
				this.updatedAt.delete(key);
			}
		}
	}

	load(
		projectPath: string,
		force = false,
		background = false,
		machine: MachineId = projectStore.machineOfPath(projectPath)
	): Promise<void> {
		const key = this.keyOf(projectPath, machine);
		if (!key) return Promise.resolve();

		const cachedAt = this.updatedAt.get(key) ?? 0;
		if (!force && Date.now() - cachedAt < CACHE_TTL_MS) return Promise.resolve();

		const current = this.pending.get(key);
		if (current) {
			if (force) this.queuedRefresh.add(key);
			return current;
		}

		const request = gitStateStore
			.load(projectPath, { machine, force, background })
			.then(async (snapshot) => {
				if (snapshot) {
					// PF-G1: le statistiche sono un campo dello stato del repository,
					// non una quarta lettura indipendente.
					this.statsByPath[key] = snapshot.diffStats;
					this.updatedAt.set(key, Date.now());
					return;
				}
				// Interruttore `gitWatch` (o host senza stato unico): comando di prima.
				const stats = await invoke<GitDiffStats>('git_diff_stats', { projectPath }, { machine });
				this.statsByPath[key] = stats;
				this.updatedAt.set(key, Date.now());
			})
			.catch(() => {
				// Un repository temporaneamente occupato conserva l'ultimo valore
				// valido: azzerarlo farebbe lampeggiare il badge durante un commit.
			})
			.finally(() => {
				this.pending.delete(key);
				if (this.queuedRefresh.delete(key)) void this.load(projectPath, true, background, machine);
			});

		this.pending.set(key, request);
		return request;
	}

	loadMany(projectPaths: readonly string[], force = false): Promise<void[]> {
		return Promise.all(projectPaths.filter(Boolean).map((path) => this.load(path, force)));
	}

	requestRefresh(projectPath: string, force = false): void {
		const key = this.keyOf(projectPath);
		if (!key) return;
		const cachedAt = this.updatedAt.get(key) ?? 0;
		if (!force && Date.now() - cachedAt < CACHE_TTL_MS) return;

		clearTimeout(this.refreshTimers.get(key));
		this.refreshTimers.set(
			key,
			window.setTimeout(() => {
				this.refreshTimers.delete(key);
				void this.load(projectPath, force);
			}, REFRESH_DEBOUNCE_MS)
		);
	}
}

export const gitDiffStore = new GitDiffStore();

export function hasGitChanges(stats: GitDiffStats): boolean {
	return stats.additions > 0 || stats.deletions > 0;
}

export function notifyGitStatusRefresh(projectPath?: string, machine?: MachineId, source?: 'agent'): void {
	if (typeof window === 'undefined') return;
	if (source === 'agent') {
		perfSample('git.refresh.agent');
		// Con il watcher affidabile lo stato arriva gia' da li': niente refresh
		// completo a ogni edit, write o fine turno.
		if (projectPath && gitStateStore.followAgentRefresh(projectPath, machine ?? LOCAL_MACHINE)) {
			perfSample('git.refresh.follow');
			return;
		}
	} else {
		perfSample('git.refresh.ui');
	}
	window.dispatchEvent(
		new CustomEvent<GitStatusRefreshDetail>('git-status-refresh', {
			detail: projectPath ? { projectPath, machine, source } : undefined
		})
	);
}
