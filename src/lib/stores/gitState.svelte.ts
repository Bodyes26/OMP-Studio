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
import { perfSample } from '#lib/perf.ts';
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

/** Firma dei campi che decidono overview, pannello e storia: un evento `fresh`
 * con la stessa impronta non richiede di rileggerli (PERF-020). `null` se il
 * peer non manda l'impronta di refs/config: non si salta nessuna rilettura. */
export function gitStateSignature(snapshot: GitStateSnapshot): string | null {
	if (!snapshot.refsFingerprint) return null;
	return [
		snapshot.branch,
		snapshot.headCommit ?? '',
		snapshot.upstream ?? '',
		snapshot.upstreamGone ? '1' : '0',
		snapshot.ahead,
		snapshot.behind,
		snapshot.headsFingerprint ?? '',
		snapshot.refsFingerprint
	].join('\u0000');
}

/** Lo snapshot copre l'evento solo se la sua generazione non e' anteriore. */
export function gitSnapshotCoversGeneration(
	snapshot: GitStateSnapshot | null,
	generation: number | undefined
): boolean {
	return snapshot !== null && (generation === undefined || snapshot.generation >= generation);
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
	/** Impronta di refs/remotes, FETCH_HEAD, config e HEAD: i cambi che
	 * spostano overview e base senza muovere le cime locali (PERF-020).
	 * Assente su peer vecchi: chi la legge non deve saltare la rilettura. */
	refsFingerprint?: string | null;
	diffStats: GitDiffStatsSnapshot;
	statuses: Record<string, string>;
	ignored: string[];
	numstat: Record<string, GitNumStat>;
}

export interface GitStateReadOptions {
	machine?: MachineId;
	background?: boolean;
	force?: boolean;
	/**
	 * Un evento ha gia' alzato la generazione nel backend: serve una lettura
	 * partita da adesso, ma non una seconda invalidazione (PERF-020).
	 */
	changed?: boolean;
}

/**
 * Dettaglio di `git-status-refresh`. `fresh`: lo stato del repository e' gia'
 * stato riletto e sta in `gitStateStore`; chi ascolta lo prende da li' con una
 * lettura normale, senza chiederne un'altra al backend (PERF-020).
 */
export interface GitStatusRefreshDetail {
	projectPath?: string;
	/** `agent`: richiesta nata da una scrittura o da un fine turno dell'agente. */
	source?: 'agent';
	/** Macchina che ha prodotto il cambiamento: stesso percorso su due copie
	 * sono due stati diversi (R-MI-45). */
	machine?: string;
	fresh?: boolean;
	/** Generazione della lettura appena fatta: dice ai consumatori se lo
	 * snapshot che vedono e' davvero quello dell'evento (PERF-020). */
	generation?: number;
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
/** Richieste forzate nate dallo stesso gesto (il ritorno a fuoco avvisa barra,
 * albero e pannello insieme): la lettura appena partita vale per tutte. */
const JOIN_MS = 30;
/** Attesa dopo un avviso dell'agente: oltre il debounce del watcher (200 ms),
 * cosi' la lettura di conferma vede l'ultima scrittura. */
const AGENT_SETTLE_MS = 400;

interface Target {
	path: string;
	machine: MachineId;
}

interface QueuedRead {
	path: string;
	options: GitStateReadOptions;
	promise: Promise<GitStateSnapshot | null>;
	resolve: (value: GitStateSnapshot | null) => void;
}

class GitStateStore {
	private targets = new Map<string, Target>();
	/** Ultima rilettura provocata da un evento, per repository: sotto carico
	 * non si rilegge piu' spesso di `EVENT_MIN_INTERVAL_MS` (P2-12). */
	private lastEventLoad = new Map<string, number>();
	private eventTimers = new Map<string, number>();
	private agentTimers = new Map<string, number>();
	/** Watcher confermato `live` dal backend: solo di questi ci si fida. */
	private live = new Set<string>();
	private updatedAt = new Map<string, number>();
	private pending = new Map<string, Promise<GitStateSnapshot | null>>();
	/** La lettura in volo e' forzata? Una forzata non si aggancia a una normale. */
	private pendingForce = new Set<string>();
	/** Una sola rilettura accodata per repository; chi arriva dopo aspetta la stessa. */
	private queued = new Map<string, QueuedRead>();
	private startedAt = new Map<string, number>();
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

	/** Un consumatore segue gia' questo percorso: dopo l'evento lo store
	 * rilegge e manda `git-status-refresh` fresco (PERF-020). */
	isTracked(projectPath: string, machine: MachineId = LOCAL_MACHINE): boolean {
		if (!pathKey(projectPath)) return false;
		return this.targets.has(this.keyOf(projectPath, machine));
	}

	/**
	 * Adotta uno snapshot letto per altra via (per esempio `git_panel_read`,
	 * PERF-029), cosi' il pannello non deve chiedere di nuovo lo stato e barra
	 * e albero vedono subito lo stesso dato. Non riporta indietro la vista:
	 * rifiuta una generazione piu' vecchia di quella gia' nota o una lettura
	 * forzata in corso, che sta per produrre uno stato piu' nuovo.
	 */
	adoptSnapshot(projectPath: string, machine: MachineId, snapshot: GitStateSnapshot, startedAt: number): boolean {
		if (!pathKey(projectPath) || !snapshot) return false;
		const key = this.keyOf(projectPath, machine);
		const current = this.snapshots[key];
		const updatedAt = this.updatedAt.get(key);
		// La generazione e' un contatore del processo che legge e riparte da
		// zero dopo un riavvio: ordina solo due letture sovrapposte. Si scarta
		// se, mentre questa richiesta era in volo, e' arrivato un altro stato
		// con generazione maggiore.
		if (current && updatedAt !== undefined && updatedAt > startedAt && snapshot.generation < current.generation) return false;
		if (this.pendingForce.has(key)) return false;
		this.snapshots[key] = snapshot;
		this.updatedAt.set(key, Date.now());
		this.targets.set(key, { path: projectPath, machine });
		void this.watch(projectPath, machine);
		return true;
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
			// Rilasciato mentre il watcher si accendeva: l'unwatch puo' essere
			// arrivato prima, quindi si spegne di nuovo.
			if (!this.targets.has(key)) {
				await this.unwatchBackend(projectPath, machine);
				return;
			}
			this.watchBackoff.succeeded(key);
			if (health === 'live') this.live.add(key);
			else this.live.delete(key);
			if (health === 'degraded') this.degraded.add(key);
			else this.degraded.delete(key);
		} catch {
			// Un repository che il watcher non riesce a seguire resta servito
			// dalle letture normali: peggio sarebbe non mostrare nulla.
			this.watched.delete(key);
			this.watchBackoff.failed(key);
		}
	}

	/** Un tentativo fallito lascia il percorso tracciato ma senza eventi. */
	hasLocalWatcher(projectPath: string): boolean {
		const key = this.keyOf(projectPath, LOCAL_MACHINE);
		return this.watched.has(key) && !this.degraded.has(key);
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
		if (!force && !options.changed && Date.now() - (this.updatedAt.get(key) ?? 0) < COALESCE_MS) {
			perfSample('git.state.hit');
			return Promise.resolve(this.snapshots[key] ?? null);
		}

		const current = this.pending.get(key);
		if (current) {
			// Un `changed` e' arrivato dopo l'inizio della lettura in volo:
			// non si aggancia a un esito forse anteriore all'evento (PERF-020).
			// Una forzata entra nel JOIN_MS solo con un'altra forzata: ad una
			// normale in volo non basta la lettura del backend, serve una nuova.
			const pendingForced = this.pendingForce.has(key);
			const wantsReread = options.changed === true ||
				(force && (!pendingForced || Date.now() - (this.startedAt.get(key) ?? 0) > JOIN_MS));
			if (!wantsReread) return current;
			const existing = this.queued.get(key);
			if (existing) {
				existing.options = {
					...existing.options,
					...options,
					force: existing.options.force === true || force || options.force === true,
					changed: existing.options.changed === true || options.changed === true
				};
				return existing.promise;
			}
			const deferred = Promise.withResolvers<GitStateSnapshot | null>();
			const queued: QueuedRead = {
				path: projectPath,
				options: { ...options, force: force || options.force === true },
				promise: deferred.promise,
				resolve: deferred.resolve
			};
			this.queued.set(key, queued);
			return queued.promise;
		}

		const startedAt = Date.now();
		this.startedAt.set(key, startedAt);
		if (force) this.pendingForce.add(key);
		else this.pendingForce.delete(key);
		// `force` va fino al backend: `git_state_refresh` alza la generazione
		// prima di leggere, cosi' nessuna cache la intercetta (P0-1).
		perfSample(force ? 'git.state.force' : 'git.state.read');
		const request = invoke<GitStateSnapshot>(
			force ? 'git_state_refresh' : 'git_state_snapshot',
			{ projectPath },
			{ machine, background: options.background === true }
		)
			.then((snapshot) => {
				// Risposta tardiva di un percorso rilasciato: non si conserva e
				// non si riaccende il watcher.
				if (!this.targets.has(key)) return snapshot;
				// Uno snapshot arrivato nel frattempo (PERF-029) con generazione
				// maggiore non deve essere sovrascritto da questa lettura lenta.
				const known = this.snapshots[key];
				const updatedAt = this.updatedAt.get(key);
				if (known && updatedAt !== undefined && updatedAt > startedAt && snapshot.generation < known.generation) return known;
				this.snapshots[key] = snapshot;
				this.updatedAt.set(key, Date.now());
				void this.watch(projectPath, machine);
				return snapshot;
			})
			.catch(() => {
				// Un repository temporaneamente occupato conserva l'ultimo valore
				// valido: azzerarlo farebbe lampeggiare la tessera durante un commit.
				return this.snapshots[key] ?? null;
			})
			.finally(() => {
				this.pending.delete(key);
				this.pendingForce.delete(key);
				const next = this.queued.get(key);
				if (next && this.queued.delete(key)) {
					this.updatedAt.delete(key);
					void this.load(next.path, next.options)
						.then((snapshot) => next.resolve(snapshot))
						.catch(() => next.resolve(null));
				}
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
			if (report.watcher !== 'live') this.live.delete(key);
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

	/**
	 * Un percorso non serve piu' a nessun progetto o corsia aperta (P2-9):
	 * si fermano timer e letture accodate e, in locale, il watcher. Il chiamante
	 * garantisce che il percorso non e' condiviso con altri. Lo snapshot resta
	 * per non far lampeggiare chi lo mostra ancora; la prossima lettura rilegge.
	 */
	async release(projectPath: string, machine: MachineId = LOCAL_MACHINE): Promise<void> {
		if (!pathKey(projectPath)) return;
		const key = this.keyOf(projectPath, machine);
		this.targets.delete(key);
		clearTimeout(this.eventTimers.get(key));
		this.eventTimers.delete(key);
		clearTimeout(this.agentTimers.get(key));
		this.agentTimers.delete(key);
		const queued = this.queued.get(key);
		if (queued) {
			this.queued.delete(key);
			queued.resolve(this.snapshots[key] ?? null);
		}
		this.lastEventLoad.delete(key);
		this.updatedAt.delete(key);
		this.fingerprints.delete(key);
		this.watched.delete(key);
		this.live.delete(key);
		this.degraded.delete(key);
		this.watchBackoff.succeeded(key);
		// Il watcher di una gemella vive sulla sua macchina: non si tocca.
		if (machine === LOCAL_MACHINE) await this.unwatchBackend(projectPath, machine);
	}

	private async unwatchBackend(projectPath: string, machine: MachineId): Promise<void> {
		try {
			await invoke('git_state_unwatch', { projectPath }, { machine });
		} catch {
			// Nessun watcher da spegnere: niente da fare.
		}
	}

	/**
	 * Avviso dell'agente su un percorso coperto da un watcher affidabile: niente
	 * refresh completo, solo una lettura non forzata (cache del backend se la
	 * generazione non e' cambiata) che poi annuncia lo stato come `fresh`.
	 * `false`: il chiamante deve usare il refresh completo di ripiego.
	 */
	followAgentRefresh(projectPath: string, machine: MachineId = LOCAL_MACHINE): boolean {
		if (typeof window === 'undefined' || machine !== LOCAL_MACHINE || perfLegacy('gitWatch')) return false;
		if (!pathKey(projectPath)) return false;
		const key = this.keyOf(projectPath, machine);
		const target = this.targets.get(key);
		if (!target || !this.live.has(key) || this.degraded.has(key)) return false;
		clearTimeout(this.agentTimers.get(key));
		this.agentTimers.set(
			key,
			window.setTimeout(() => {
				this.agentTimers.delete(key);
				this.scheduleEventLoad(key, target, machine, target.path);
			}, AGENT_SETTLE_MS)
		);
		return true;
	}

	private startListeners(): void {
		if (this.listenersStarted || typeof window === 'undefined') return;
		this.listenersStarted = true;
		void listen<GitStateEvent>('git://state', (event) => this.onStateEvent(event.payload));
		window.addEventListener('git-status-refresh', (event) => {
			const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
			if (!detail?.fresh) this.markStale(detail?.projectPath, detail?.machine);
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
			this.scheduleEventLoad(key, target, machine, event.root, event.generation);
		}
	}

	/**
	 * Rilettura da evento con un minimo fra due giri dello stesso repository:
	 * sotto scrittura continua (agente, watcher, formatter) ogni modifica non
	 * deve costare un `status` + `diff` + due `ls-files` (P2-12). L'ultima
	 * modifica di una raffica non si perde: resta un giro differito.
	 */
	private scheduleEventLoad(
		key: string,
		target: Target,
		machine: MachineId,
		root: string,
		eventGeneration?: number
	): void {
		const now = Date.now();
		const last = this.lastEventLoad.get(key) ?? 0;
		const wait = Math.max(0, EVENT_MIN_INTERVAL_MS - (now - last));
		const reload = () => {
			this.eventTimers.delete(key);
			const asked = Date.now();
			this.lastEventLoad.set(key, asked);
			perfSample('git.refresh.watcher');
			void this.load(target.path, { machine, changed: true }).then((snapshot) => {
				if (typeof window === 'undefined' || !this.targets.has(key)) return;
				// Una lettura fallita restituisce lo snapshot vecchio: non fa fede.
				const fresh = snapshot !== null &&
					(this.updatedAt.get(key) ?? 0) >= asked &&
					gitSnapshotCoversGeneration(snapshot, eventGeneration);
				window.dispatchEvent(
					new CustomEvent<GitStatusRefreshDetail>('git-status-refresh', {
						detail: {
							projectPath: root,
							machine,
							fresh,
							generation: snapshot?.generation
						}
					})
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
