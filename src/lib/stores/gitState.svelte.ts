/**
 * Stato Git unico per repository (PF-G1, PF-G2).
 *
 * Una sola lettura condivisa da barra superiore, pannello Git, albero file e
 * statistiche del diff: il backend la tiene in cache finché il watcher non vede
 * un cambiamento e manda `git://state` con `{ root, generation }`. Finché
 * l'evento non arriva il dato è buono; i poll restano come controllo di
 * sicurezza. L'interruttore `perfLegacy('gitWatch')` riporta i chiamanti ai
 * comandi separati di prima: `load()` restituisce `null` e chi legge usa il
 * percorso vecchio.
 */
import { invoke, listen, LOCAL_MACHINE, supportsGitState, type MachineId } from '#lib/backend/ipc.ts';
import { pathKey } from '#lib/utils/paths.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { perfLegacy } from '#lib/perfLegacy.ts';
import { projectStore } from './projects.svelte.ts';
import { gitStateKey, WatchBackoff } from './gitPoll.ts';

export interface GitBranchHead {
	name: string;
	commit: string;
}

export interface GitNumStat {
	insertions: number | null;
	deletions: number | null;
}

export interface GitDiffStatsSnapshot {
	additions: number;
	deletions: number;
	files: number;
	isRepo: boolean;
}

export interface GitStateEvent {
	root: string;
	generation: number;
	/** `git` (commit, add, checkout) oppure `worktree` (solo file modificati). */
	source?: 'git' | 'worktree' | 'write' | string;
}

/** Tutto ciò che `git_upstream_status` dava, più cime, generazione e letture
 * che prima erano comandi separati (`project_git_status`, `git_diff_stats`,
 * `project_git_ignored`, `git_working_numstat`). */
export interface GitStateSnapshot {
	root: string;
	generation: number;
	isGit: boolean;
	branch: string;
	upstream: string | null;
	/** Upstream configurato ma con il rif sparito sul remoto (RAM-016). */
	upstreamGone?: boolean;
	ahead: number;
	behind: number;
	incomingCommits: {
		hash: string;
		shortHash: string;
		subject: string;
		author: string;
		date: string;
	}[];
	outgoingCommits: {
		hash: string;
		shortHash: string;
		subject: string;
		author: string;
		date: string;
	}[];
	hasUncommitted: boolean;
	repoSlug: string | null;
	rootCommit: string | null;
	headCommit: string | null;
	changedFiles: number;
	heads: GitBranchHead[];
	headsFingerprint: string | null;
	diffStats: GitDiffStatsSnapshot;
	statuses: Record<string, string>;
	ignored: string[];
	numstat: Record<string, GitNumStat>;
}

export interface GitStateReadOptions {
	machine?: MachineId;
	background?: boolean;
	force?: boolean;
}

/** Salute del watcher come la riporta il backend (RV11-02, D-R5). */
export type GitWatchHealth = 'none' | 'live' | 'degraded' | 'dead';

interface FingerprintReport {
	fingerprint: string | null;
	watcher: GitWatchHealth;
}

/** Riuso brevissimo delle letture in corso: serve solo a fondere piu'
 * chiamanti nello stesso istante. Ogni controllo di sicurezza, fuoco o gesto
 * manuale passa da `git_state_refresh`, che rilegge per davvero (P0-1). */
const COALESCE_MS = 2_000;
/** Distanza minima fra due riletture provocate da eventi dello stesso
 * repository: un agente che scrive ogni pochi secondi non deve costare piu'
 * dei vecchi poll (P2-12). */
const EVENT_MIN_INTERVAL_MS = 1_200;

interface Target {
	path: string;
	machine: MachineId;
}

class GitStateStore {
	private targets = new Map<string, Target>();
	/** Ultima rilettura provocata da un evento, per repository: sotto carico
	 * non si rilegge piu' spesso di `EVENT_MIN_INTERVAL_MS` (P2-12). */
	private lastEventLoad = new Map<string, number>();
	private eventTimers = new Map<string, number>();
	private updatedAt = new Map<string, number>();
	private pending = new Map<string, Promise<GitStateSnapshot | null>>();
	private queued = new Set<string>();
	private watched = new Set<string>();
	private listenersStarted = false;
	/** Repository oltre il tetto del watcher: si rileggono ogni minuto (D-R5). */
	private degraded = new Set<string>();
	private watchBackoff = new WatchBackoff();
	private remoteListeners = new Map<string, () => void>();
	private snapshots = $state<Record<string, GitStateSnapshot>>({});

	/** Lo stato letto per percorso, `null` se non ancora letto. */
	private keyOf(projectPath: string, machine: MachineId = LOCAL_MACHINE): string {
		return gitStateKey(machine, projectPath);
	}

	snapshotFor(projectPath: string, machine: MachineId = LOCAL_MACHINE): GitStateSnapshot | null {
		if (!pathKey(projectPath)) return null;
		return this.snapshots[this.keyOf(projectPath, machine)] ?? null;
	}

	/** Vero quando il percorso ha uno stato fresco (la barra evita il spawn). */
	wasReadRecently(projectPath: string, thresholdMs = COALESCE_MS, machine: MachineId = LOCAL_MACHINE): boolean {
		if (!pathKey(projectPath)) return false;
		const age = Date.now() - (this.updatedAt.get(this.keyOf(projectPath, machine)) ?? 0);
		return age < thresholdMs;
	}

	/** Invalida lo stato letto: la prossima richiesta rilegge. */
	markStale(projectPath?: string, machine?: MachineId): void {
		if (projectPath) {
			if (!pathKey(projectPath)) return;
			if (machine) {
				this.updatedAt.delete(this.keyOf(projectPath, machine));
				return;
			}
			for (const key of this.updatedAt.keys()) {
				if (key.endsWith(`\u0000${gitStateKey('', projectPath).slice(1)}`)) this.updatedAt.delete(key);
			}
			return;
		}
		this.updatedAt.clear();
	}

	/**
	 * Accende il watcher del repository (solo sulla macchina locale: il
	 * watcher vive dove vive la cartella) e prepara l'ascolto degli eventi.
	 */
	async watch(projectPath: string, machine: MachineId = LOCAL_MACHINE): Promise<void> {
		// Gli ascolti partono anche per i soli progetti remoti (P2-11): senza,
		// `link:event:<peer>:git://state` non arriverebbe mai.
		this.startListeners();
		this.syncRemoteListeners();
		if (perfLegacy('gitWatch') || machine !== LOCAL_MACHINE) return;
		const key = this.keyOf(projectPath, machine);
		if (!pathKey(projectPath) || this.watched.has(key)) return;
		// Un watcher che fallisce non si ritenta a ogni lettura (RV11-05).
		if (!this.watchBackoff.canTry(key)) return;
		this.watched.add(key);
		try {
			const health = await invoke<GitWatchHealth | null>('git_state_watch', { projectPath }, { machine });
			this.watchBackoff.succeeded(key);
			if (health === 'degraded') this.degraded.add(key);
			else this.degraded.delete(key);
		} catch {
			// Un repository che il watcher non riesce a seguire resta servito
			// dalle letture normali: peggio sarebbe non mostrare nulla.
			this.watched.delete(key);
			this.watchBackoff.failed(key);
		}
	}

	/** L'albero di lavoro e' oltre il tetto del watcher (D-R5)? */
	isDegraded(projectPath: string, machine: MachineId = LOCAL_MACHINE): boolean {
		return this.degraded.has(this.keyOf(projectPath, machine));
	}

	/**
	 * Stato del repository: dalla cache del backend quando la generazione non è
	 * cambiata, altrimenti una sola lettura per tutti i chiamanti.
	 * `null` con l'interruttore `gitWatch` acceso: chi legge usa il percorso
	 * vecchio (comandi separati).
	 */
	load(projectPath: string, options: GitStateReadOptions = {}): Promise<GitStateSnapshot | null> {
		if (perfLegacy('gitWatch')) return Promise.resolve(null);
		if (!pathKey(projectPath)) return Promise.resolve(null);
		const machine = options.machine ?? projectStore.machineOfPath(projectPath) ?? LOCAL_MACHINE;
		const key = this.keyOf(projectPath, machine);
		// R-MI-10: una gemella che non annuncia `git-state/1` (versione vecchia o
		// spenta) continua a essere letta con i comandi di oggi.
		if (machine !== LOCAL_MACHINE && !supportsGitState(machine)) return Promise.resolve(null);
		const force = options.force === true;
		this.targets.set(key, { path: projectPath, machine });

		// Solo fusione di chiamanti ravvicinati: chi ha bisogno di un dato
		// fresco (sicurezza, fuoco, gesto) passa `force` e rilegge davvero.
		if (!force && Date.now() - (this.updatedAt.get(key) ?? 0) < COALESCE_MS) {
			return Promise.resolve(this.snapshots[key] ?? null);
		}

		const current = this.pending.get(key);
		if (current) {
			if (force) this.queued.add(key);
			return current;
		}

		// `force` va fino al backend: `git_state_refresh` alza la generazione
		// prima di leggere, cosi' nessuna cache la intercetta (P0-1).
		const request = invoke<GitStateSnapshot>(
			force ? 'git_state_refresh' : 'git_state_snapshot',
			{ projectPath },
			{ machine, background: options.background === true }
		)
			.then((snapshot) => {
				this.snapshots[key] = snapshot;
				this.updatedAt.set(key, Date.now());
				void this.watch(projectPath, machine);
				return snapshot;
			})
			.catch(() => {
				// Un repository temporaneamente occupato conserva l'ultimo valore
				// valido: azzerarlo farebbe lampeggiare la tessera durante un commit.
				if (!this.updatedAt.has(key)) delete this.snapshots[key];
				return this.snapshots[key] ?? null;
			})
			.finally(() => {
				this.pending.delete(key);
				if (this.queued.delete(key)) void this.load(projectPath, { ...options, force: true });
			});

		this.pending.set(key, request);
		return request;
	}

	/**
	 * Impronte dei file Git senza processi: il controllo di sicurezza dei
	 * progetti non attivi legge lo stato solo dove l'impronta e' cambiata o il
	 * watcher non copre l'albero (PF-G2, RV11-02). In locale una sola
	 * chiamata; una gemella con `git-state-beat/1` non passa di qui (il
	 * battito porta l'impronta, RV11-03), una vecchia riceve una richiesta per
	 * progetto come prima. Restituisce, per ogni percorso, se va riletto.
	 */
	async fingerprintsChanged(projectPaths: readonly string[], machine: MachineId): Promise<boolean[]> {
		const all = (value: boolean) => projectPaths.map(() => value);
		if (perfLegacy('gitWatch')) return all(true);
		if (machine !== LOCAL_MACHINE) {
			if (!supportsGitState(machine)) return all(true);
			return Promise.all(projectPaths.map((path) => this.fingerprintChanged(path, machine)));
		}
		let reports: FingerprintReport[];
		try {
			reports = await invoke<FingerprintReport[]>('git_state_fingerprints', {
				projectPaths: [...projectPaths]
			});
		} catch {
			return all(true);
		}
		return projectPaths.map((path, index) => {
			const report = reports[index];
			if (!report || !pathKey(path)) return Boolean(report);
			const key = this.keyOf(path, machine);
			const changed = this.compareFingerprint(key, report.fingerprint);
			// Il watcher si e' fermato: la prossima lettura lo riarma.
			if (report.watcher === 'dead') this.watched.delete(key);
			if (report.watcher === 'degraded') this.degraded.add(key);
			// Senza watcher vivo l'impronta non copre l'albero di lavoro.
			return changed || report.watcher !== 'live';
		});
	}

	private async fingerprintChanged(projectPath: string, machine: MachineId): Promise<boolean> {
		if (!pathKey(projectPath)) return false;
		try {
			const fingerprint = await invoke<string | null>(
				'git_state_fingerprint',
				{ projectPath },
				{ machine, background: true }
			);
			return this.compareFingerprint(this.keyOf(projectPath, machine), fingerprint);
		} catch {
			// Host vecchio o cartella sparita: il poll normale decide.
			return true;
		}
	}

	/** Prima lettura: nessun confronto possibile, si legge lo stato. */
	private compareFingerprint(key: string, fingerprint: string | null): boolean {
		const previous = this.fingerprints.get(key);
		this.fingerprints.set(key, fingerprint);
		return previous === undefined || previous !== fingerprint;
	}

	private fingerprints = new Map<string, string | null>();

	/** Spegne il watcher di un progetto chiuso o di una corsia rimossa (P2-9). */
	async unwatch(projectPath: string, machine: MachineId = LOCAL_MACHINE): Promise<void> {
		if (machine !== LOCAL_MACHINE) return;
		const key = this.keyOf(projectPath, machine);
		this.watched.delete(key);
		this.degraded.delete(key);
		this.watchBackoff.succeeded(key);
		this.updatedAt.delete(key);
		try {
			await invoke('git_state_unwatch', { projectPath }, { machine });
		} catch {
			// Nessun watcher da spegnere: niente da fare.
		}
	}

	private startListeners(): void {
		if (this.listenersStarted || typeof window === 'undefined') return;
		this.listenersStarted = true;
		void listen<GitStateEvent>('git://state', (event) => this.onStateEvent(event.payload));
		window.addEventListener('git-status-refresh', (event) => {
			const detail = (event as CustomEvent<{ projectPath?: string }>).detail;
			this.markStale(detail?.projectPath);
		});
		this.syncRemoteListeners();
	}

	/** Un ascolto per ogni gemella: gli eventi arrivano sul flusso dell'host. */
	private syncRemoteListeners(): void {
		const peers = linkStore.status.peers.map((peer) => peer.id);
		for (const [machine, unlisten] of this.remoteListeners) {
			if (!peers.includes(machine)) {
				unlisten();
				this.remoteListeners.delete(machine);
			}
		}
		for (const machine of peers) {
			if (this.remoteListeners.has(machine)) continue;
			this.remoteListeners.set(
				machine,
				() => {}
			);
			void listen<GitStateEvent>(`link:event:${machine}:git://state`, (event) => {
				this.onStateEvent(event.payload, machine);
			}).then((unlisten) => {
				if (this.remoteListeners.has(machine)) this.remoteListeners.set(machine, unlisten);
				else unlisten();
			});
		}
	}

	private onStateEvent(event: GitStateEvent, machine: MachineId = LOCAL_MACHINE): void {
		if (!event?.root) return;
		this.syncRemoteListeners();
		for (const [key, target] of this.targets) {
			if (target.machine !== machine) continue;
			if (target.path !== event.root && pathKey(target.path) !== pathKey(event.root)) continue;
			const current = this.snapshots[key];
			if (current && current.generation === event.generation) continue;
			this.updatedAt.delete(key);
			this.scheduleEventLoad(key, target, machine, event.root);
		}
	}

	/**
	 * Rilettura da evento con un minimo fra due giri dello stesso repository:
	 * sotto scrittura continua (agente, watcher, formatter) ogni modifica non
	 * deve costare un `status` + `diff` + due `ls-files` (P2-12). L'ultima
	 * modifica di una raffica non si perde: resta un giro differito.
	 */
	private scheduleEventLoad(key: string, target: Target, machine: MachineId, root: string): void {
		const now = Date.now();
		const last = this.lastEventLoad.get(key) ?? 0;
		const wait = Math.max(0, EVENT_MIN_INTERVAL_MS - (now - last));
		const reload = () => {
			this.eventTimers.delete(key);
			this.lastEventLoad.set(key, Date.now());
			void this.load(target.path, { machine, force: true }).then(() => {
				if (typeof window === 'undefined') return;
				window.dispatchEvent(
					new CustomEvent('git-status-refresh', { detail: { projectPath: root, machine } })
				);
			});
		};
		if (wait === 0) {
			reload();
			return;
		}
		if (typeof window === 'undefined') {
			reload();
			return;
		}
		if (this.eventTimers.has(key)) return;
		this.eventTimers.set(key, window.setTimeout(reload, wait));
	}
}

export const gitStateStore = new GitStateStore();
