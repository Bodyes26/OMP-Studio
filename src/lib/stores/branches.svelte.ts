/**
 * Overview dei rami per (macchina, repository), condivisa da barra e pannello.
 *
 * La verita' sta nel backend (`git_branches_overview`); questo store evita che
 * ogni componente lanci la stessa lettura pesante. Gli eventi `git://state` e
 * `git-status-refresh` marcano il dato vecchio e lo rileggono con un minimo fra
 * due giri dello stesso repository, come fa `gitStateStore`.
 */
import { listen, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { perfSample } from '#lib/perf.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { isGitOpError, type BranchOverview } from '#lib/git/api.ts';
import { gitApiFor } from '#lib/git/api.ts';
import { projectStore, normalizeProjectPath, type Project } from '#lib/stores/projects.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { gitStateStore, gitStateSignature, type GitStatusRefreshDetail } from '#lib/stores/gitState.svelte.ts';
import type { ProjectId } from '#lib/types/lanes.ts';

const EVENT_MIN_INTERVAL_MS = 1_500;

interface BranchEntry {
	path: string;
	machine: MachineId;
	/** Radice canonica piu' tutte le cartelle dei worktree: gli eventi arrivano da li'. */
	paths: string[];
	overview: BranchOverview | null;
	loading: boolean;
	error: string | null;
	loadedAt: number;
	/** Impronta Git gia' vista per percorso: se non cambia l'overview non cambia (PERF-020). */
	seen: Record<string, string>;
}

interface RepoEventHint {
	root?: string;
	generation?: number;
	fresh?: boolean;
	force?: boolean;
}

function seenKey(path: string): string {
	return normalizeProjectPath(path).toLowerCase();
}

function worktreePaths(project: Project): string[] {
	const paths = new Set<string>();
	if (project.canonicalProjectPath) paths.add(project.canonicalProjectPath);
	for (const lane of laneStore.lanesFor(project.id as ProjectId)) {
		if (lane.workspacePath) paths.add(lane.workspacePath);
	}
	return [...paths];
}

function samePaths(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	return a.every((path, index) => path === b[index]);
}

function entryKey(path: string, machine: MachineId): string {
	return `${machine}|${normalizeProjectPath(path).toLowerCase()}`;
}

function newEntry(path: string, machine: MachineId, project: Project): BranchEntry {
	return {
		path,
		machine,
		paths: worktreePaths(project),
		overview: null,
		loading: false,
		error: null,
		loadedAt: 0,
		seen: {}
	};
}

/**
 * Rami tolti dalla barra dall'utente (RAM-020). La chiusura non tocca Git:
 * vive qui, per progetto, e sopravvive al riavvio come le altre preferenze di
 * interfaccia. L'elenco completo li mostra e li puo' rimettere in barra.
 */
const HIDDEN_STORAGE_KEY = 'omp.branch-pills.hidden.v1';

function readHiddenBranches(): Record<string, Record<string, number>> {
	if (typeof localStorage === 'undefined') return {};
	try {
		const parsed = JSON.parse(localStorage.getItem(HIDDEN_STORAGE_KEY) ?? '{}') as unknown;
		if (!parsed || typeof parsed !== 'object') return {};
		const result: Record<string, Record<string, number>> = {};
		for (const [projectKey, branches] of Object.entries(parsed as Record<string, unknown>)) {
			if (!branches || typeof branches !== 'object') continue;
			const entries: Record<string, number> = {};
			for (const [branch, at] of Object.entries(branches as Record<string, unknown>)) {
				if (typeof at === 'number' && Number.isFinite(at)) entries[branch] = at;
			}
			if (Object.keys(entries).length > 0) result[projectKey] = entries;
		}
		return result;
	} catch {
		// localStorage illeggibile o pieno: la barra funziona senza preferenze.
		return {};
	}
}

class BranchStore {
	entries = $state<Record<string, BranchEntry>>({});
	private hidden = $state<Record<string, Record<string, number>>>(readHiddenBranches());
	private listenersStarted = false;
	private remoteListeners = new Map<string, () => void>();
	private lastLoad = new Map<string, number>();
	private pendingTimers = new Map<string, number>();
	/** Un suggerimento per radice: piu' worktree nella stessa finestra si
	 * valutano uno per uno invece di forzare l'overview. */
	private pendingHints = new Map<string, Map<string, RepoEventHint>>();
	/** Lettura valida per chiave: la risposta di un progetto chiuso si scarta. */
	private loadTokens = new Map<string, object>();
	private inFlight = new Map<string, Promise<void>>();
	/** Riletture forzate chieste mentre un load era gia' in volo. */
	private queuedForce = new Set<string>();

	/** Puro: legge l'entry senza crearla (da usare dentro i derivati). */
	entryFor(project: Project): BranchEntry | null {
		const path = project.canonicalProjectPath;
		if (!path) return null;
		const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
		return this.entries[entryKey(path, machine)] ?? null;
	}

	overviewFor(project: Project): BranchOverview | null {
		return this.entryFor(project)?.overview ?? null;
	}

	/** Overview ancora coerente con tutti gli snapshot Git noti del repository:
	 * il pannello la riusa invece di rilanciare `git_branches_overview` (PERF-020). */
	freshOverviewFor(project: Project): BranchOverview | null {
		const entry = this.entryFor(project);
		if (!entry?.overview) return null;
		let checked = 0;
		for (const path of entry.paths) {
			const snapshot = gitStateStore.snapshotFor(path, entry.machine);
			if (!snapshot) continue;
			checked += 1;
			const signature = gitStateSignature(snapshot);
			// Peer senza impronta di refs/config: non si puo' dire che nulla e'
			// cambiato, quindi il pannello rilegge (PERF-020).
			if (signature === null || entry.seen[seenKey(path)] !== signature) return null;
		}
		return checked > 0 ? entry.overview : null;
	}

	/** Firme degli snapshot esistenti prima di chiedere l'overview: quella
	 * risposta riflette almeno lo stesso stato (PERF-020). */
	private seenAt(paths: readonly string[], machine: MachineId): Record<string, string> {
		const seen: Record<string, string> = {};
		for (const path of paths) {
			const snapshot = gitStateStore.snapshotFor(path, machine);
			const signature = snapshot ? gitStateSignature(snapshot) : null;
			if (signature !== null) seen[seenKey(path)] = signature;
		}
		return seen;
	}

	/** Rami nascosti dalla barra: restano apribili dall'elenco completo. */
	hiddenBranches(project: Project): readonly string[] {
		return Object.keys(this.hidden[String(project.id)] ?? {});
	}

	hideBranch(project: Project, branch: string): void {
		if (!branch) return;
		const projectKey = String(project.id);
		const current = this.hidden[projectKey] ?? {};
		if (current[branch]) return;
		this.hidden = { ...this.hidden, [projectKey]: { ...current, [branch]: Date.now() } };
		this.saveHidden();
	}

	showBranch(project: Project, branch: string): void {
		const projectKey = String(project.id);
		const current = this.hidden[projectKey];
		if (!current?.[branch]) return;
		const { [branch]: _shown, ...rest } = current;
		this.hidden = { ...this.hidden, [projectKey]: rest };
		this.saveHidden();
	}

	private saveHidden(): void {
		if (typeof localStorage === 'undefined') return;
		try {
			localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(this.hidden));
		} catch {
			// Spazio esaurito o storage bloccato: la scelta vale per la sessione.
		}
	}

	/** Prima lettura del progetto: idempotente, chiamabile da un `$effect`. */
	ensure(project: Project): void {
		this.startListeners();
		const path = project.canonicalProjectPath;
		if (!path) return;
		const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
		const key = entryKey(path, machine);
		if (!this.entries[key]) {
			this.entries[key] = newEntry(path, machine, project);
		}
		const paths = worktreePaths(project);
		const entry = this.entries[key];
		if (!samePaths(entry.paths, paths)) {
			this.entries[key] = { ...entry, paths };
		}
		// Un errore non e' un invito a riprovare subito: senza questa guardia
		// un progetto non Git faceva ripartire la lettura a ogni tick.
		if (!entry.overview && !entry.loading && !entry.error) void this.load(project, false);
	}

	/** Dimentica i progetti chiusi: entry, timer e risposte ancora in volo. */
	prune(): void {
		const open = new Set<string>();
		for (const project of projectStore.projects) {
			if (project.canonicalProjectPath) {
				open.add(entryKey(project.canonicalProjectPath, (project.machineId ?? LOCAL_MACHINE) as MachineId));
			}
		}
		const closed = Object.keys(this.entries).filter((key) => !open.has(key));
		if (closed.length === 0) return;
		const rest = { ...this.entries };
		for (const key of closed) {
			delete rest[key];
			clearTimeout(this.pendingTimers.get(key));
			this.pendingTimers.delete(key);
			this.pendingHints.delete(key);
			this.loadTokens.delete(key);
			this.inFlight.delete(key);
			this.queuedForce.delete(key);
			this.lastLoad.delete(key);
		}
		this.entries = rest;
	}

	/** Rilettura esplicita dopo una mutazione (checkout, rinomina, delete). */
	refresh(project: Project, force = true): Promise<void> {
		return this.load(project, force);
	}

	private load(project: Project, force: boolean): Promise<void> {
		const path = project.canonicalProjectPath;
		if (!path) return Promise.resolve();
		const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
		const key = entryKey(path, machine);
		const current = this.entries[key];
		if (!force && current?.loading) return this.inFlight.get(key) ?? Promise.resolve();
		if (!force && current?.overview && Date.now() - current.loadedAt < EVENT_MIN_INTERVAL_MS) {
			return Promise.resolve();
		}
		const running = this.inFlight.get(key);
		if (running) {
			// Una rilettura forzata non si perde dentro quella gia' in volo:
			// si accoda e parte appena la precedente chiude.
			if (force) this.queuedForce.add(key);
			return running;
		}

		if (!this.entries[key]) {
			this.entries[key] = newEntry(path, machine, project);
		}
		const paths = worktreePaths(project);
		const seen = this.seenAt(paths, machine);
		this.entries[key] = { ...this.entries[key], loading: true, paths };
		const token = {};
		this.loadTokens.set(key, token);
		perfSample(force ? 'git.overview.force' : 'git.overview.load');

		const promise = (async () => {
			try {
				const overview = await gitApiFor(machine).overview(path);
				if (this.loadTokens.get(key) !== token) return;
				this.entries[key] = {
					path,
					machine,
					paths: worktreePaths(project),
					overview,
					loading: false,
					error: null,
					loadedAt: Date.now(),
					seen
				};
				this.lastLoad.set(key, Date.now());
			} catch (error) {
				if (this.loadTokens.get(key) !== token) return;
				// Un errore Git tipizzato e' la risposta del backend, non un guasto
				// della finestra: si mostra il messaggio senza perdere l'ultimo dato.
				const message = isGitOpError(error) ? error.message : String(error);
				this.entries[key] = {
					...this.entries[key],
					loading: false,
					error: message
				};
			} finally {
				if (this.loadTokens.get(key) === token) {
					this.inFlight.delete(key);
					if (this.queuedForce.delete(key)) void this.load(project, true);
				}
			}
		})();
		this.inFlight.set(key, promise);
		return promise;
	}

	private startListeners(): void {
		if (this.listenersStarted || typeof window === 'undefined') return;
		this.listenersStarted = true;
		void listen<{ root: string; generation: number }>('git://state', (event) => {
			const payload = event.payload;
			this.onRepositoryEvent(payload?.root, LOCAL_MACHINE, {
				root: payload?.root,
				generation: payload?.generation
			});
		});
		window.addEventListener('git-status-refresh', (event) => {
			const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
			if (!detail?.projectPath) return;
			this.onRepositoryEvent(detail.projectPath, (detail.machine ?? LOCAL_MACHINE) as MachineId, {
				root: detail.projectPath,
				generation: detail.generation,
				fresh: detail.fresh === true,
				force: detail.fresh !== true
			});
		});
		// Gli eventi `git://state` di una gemella si perdono se il collegamento
		// cade in quel momento: il battito segnala l'impronta cambiata.
		void listen<{ machine: string; root: string }>('link:git-state-beat', (event) => {
			void this.onRemoteBeat(event.payload.root, event.payload.machine as MachineId);
		});
		this.syncRemoteListeners();
	}

	/** Rilegge lo stato e lascia alla firma decidere se serve l'overview: di
	 * solito l'evento e' gia' arrivato e il battito non costa altro (PERF-020). */
	private async onRemoteBeat(root: string, machine: MachineId): Promise<void> {
		const rootKey = entryKey(root, machine);
		const followed = Object.values(this.entries).some((entry) =>
			entry.paths.some((path) => entryKey(path, entry.machine) === rootKey)
		);
		if (!followed) return;
		const snapshot = await gitStateStore.load(root, { machine, background: true, changed: true });
		// Una lettura fallita restituisce lo snapshot vecchio: non fa fede.
		const fresh = snapshot !== null && gitStateStore.wasReadRecently(root, undefined, machine);
		this.onRepositoryEvent(root, machine, { root, fresh, force: !fresh });
	}

	private syncRemoteListeners(): void {
		for (const [machine, unlisten] of this.remoteListeners) {
			if (!linkStore.status.peers.some((peer) => peer.id === machine)) {
				unlisten();
				this.remoteListeners.delete(machine);
			}
		}
		for (const peer of linkStore.status.peers) {
			if (this.remoteListeners.has(peer.id)) continue;
			this.remoteListeners.set(peer.id, () => {});
			void listen<{ root: string; generation: number }>(
				`link:event:${peer.id}:git://state`,
				(event) => {
					const payload = event.payload;
					this.onRepositoryEvent(payload?.root, peer.id as MachineId, {
						root: payload?.root,
						generation: payload?.generation
					});
				}
			).then((unlisten) => {
				if (this.remoteListeners.has(peer.id)) this.remoteListeners.set(peer.id, unlisten);
				else unlisten();
			});
		}
	}

	private onRepositoryEvent(root: string | undefined, machine: MachineId, hint: RepoEventHint = {}): void {
		if (!root) return;
		this.syncRemoteListeners();
		// Se lo stato unico segue gia' il percorso, il suo `git-status-refresh`
		// fresco portera' la decisione: reagire anche al `git://state` diretto
		// rilancerebbe l'overview prima della lettura (PERF-020).
		const directEvent = hint.generation !== undefined && hint.fresh === undefined;
		if (directEvent && gitStateStore.isTracked(root, machine)) return;
		const rootKey = seenKey(root);
		for (const [key, entry] of Object.entries(this.entries)) {
			if (entry.machine !== machine) continue;
			// Il watcher notifica la radice Git anche per progetti aperti
			// da una sottocartella e per i rispettivi worktree.
			const matches = entry.paths.some((path) => {
				const normalized = seenKey(path);
				return normalized === rootKey || (normalized.startsWith(rootKey) &&
					(normalized[rootKey.length] === '/' || normalized[rootKey.length] === '\\'));
			});
			if (!matches) continue;
			this.scheduleReload(key, { ...hint, root });
		}
	}

	/** Una raffica di eventi (agente che scrive) costa una sola rilettura. */
	private scheduleReload(key: string, hint: RepoEventHint): void {
		let hints = this.pendingHints.get(key);
		if (!hints) {
			hints = new Map();
			this.pendingHints.set(key, hints);
		}
		const rootKey = seenKey(hint.root ?? '');
		const previous = hints.get(rootKey);
		hints.set(rootKey, previous
			? {
				...previous,
				...hint,
				force: previous.force === true || hint.force === true,
				generation: hint.generation ?? previous.generation
			}
			: hint);
		const wait = Math.max(
			0,
			EVENT_MIN_INTERVAL_MS - (Date.now() - (this.lastLoad.get(key) ?? 0))
		);
		if (wait === 0) {
			this.pendingHints.delete(key);
			this.reloadFromEvent(key, hints);
			return;
		}
		if (this.pendingTimers.has(key)) return;
		this.pendingTimers.set(
			key,
			window.setTimeout(() => {
				this.pendingTimers.delete(key);
				const pending = this.pendingHints.get(key);
				this.pendingHints.delete(key);
				if (pending) this.reloadFromEvent(key, pending);
			}, wait)
		);
	}

	/** L'overview va riletta per questo evento, o la firma della radice basta? */
	private needsOverview(entry: BranchEntry, hint: RepoEventHint): boolean {
		if (hint.force || !hint.root) return true;
		const seen = entry.seen[seenKey(hint.root)];
		const snapshot = gitStateStore.snapshotFor(hint.root, entry.machine);
		const signature = snapshot ? gitStateSignature(snapshot) : null;
		// Senza generazione coerente lo snapshot potrebbe essere quello di
		// prima dell'evento: meglio rileggere che credere a un dato vecchio.
		const current = snapshot !== null && (
			hint.generation !== undefined
				? snapshot.generation >= hint.generation
				: hint.fresh === true
		);
		return signature === null || seen === undefined || !current || signature !== seen;
	}

	private reloadFromEvent(key: string, hints: Map<string, RepoEventHint>): void {
		const project = projectStore.projects.find(
			(candidate) =>
				candidate.canonicalProjectPath &&
				entryKey(candidate.canonicalProjectPath, (candidate.machineId ?? LOCAL_MACHINE) as MachineId) === key
		);
		if (!project) {
			// Progetto chiuso: la prossima apertura rilegge da zero.
			const { [key]: _removed, ...rest } = this.entries;
			this.entries = rest;
			this.pendingHints.delete(key);
			return;
		}
		const entry = this.entries[key];
		this.lastLoad.set(key, Date.now());
		if (entry?.overview && ![...hints.values()].some((hint) => this.needsOverview(entry, hint))) {
			perfSample('git.overview.skip');
			return;
		}
		void this.load(project, true);
	}
}

export const branchStore = new BranchStore();
