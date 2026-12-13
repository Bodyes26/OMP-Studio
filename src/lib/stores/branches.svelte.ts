/**
 * Overview dei rami per (macchina, repository), condivisa da barra e pannello.
 *
 * La verita' sta nel backend (`git_branches_overview`); questo store evita che
 * ogni componente lanci la stessa lettura pesante. Gli eventi `git://state` e
 * `git-status-refresh` marcano il dato vecchio e lo rileggono con un minimo fra
 * due giri dello stesso repository, come fa `gitStateStore`.
 */
import { listen, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { isGitOpError, type BranchOverview } from '#lib/git/api.ts';
import { gitApiFor } from '#lib/git/api.ts';
import { projectStore, normalizeProjectPath, type Project } from '#lib/stores/projects.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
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

class BranchStore {
	entries = $state<Record<string, BranchEntry>>({});
	private listenersStarted = false;
	private remoteListeners = new Map<string, () => void>();
	private lastLoad = new Map<string, number>();
	private pendingTimers = new Map<string, number>();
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

	/** Prima lettura del progetto: idempotente, chiamabile da un `$effect`. */
	ensure(project: Project): void {
		this.startListeners();
		const path = project.canonicalProjectPath;
		if (!path) return;
		const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
		const key = entryKey(path, machine);
		if (!this.entries[key]) {
			this.entries[key] = {
				path,
				machine,
				paths: worktreePaths(project),
				overview: null,
				loading: false,
				error: null,
				loadedAt: 0
			};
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
			this.entries[key] = {
				path,
				machine,
				paths: worktreePaths(project),
				overview: null,
				loading: false,
				error: null,
				loadedAt: 0
			};
		}
		this.entries[key] = { ...this.entries[key], loading: true, paths: worktreePaths(project) };

		const promise = (async () => {
			try {
				const overview = await gitApiFor(machine).overview(path);
				this.entries[key] = {
					path,
					machine,
					paths: worktreePaths(project),
					overview,
					loading: false,
					error: null,
					loadedAt: Date.now()
				};
				this.lastLoad.set(key, Date.now());
			} catch (error) {
				// Un errore Git tipizzato e' la risposta del backend, non un guasto
				// della finestra: si mostra il messaggio senza perdere l'ultimo dato.
				const message = isGitOpError(error) ? error.message : String(error);
				this.entries[key] = {
					...this.entries[key],
					loading: false,
					error: message
				};
			} finally {
				this.inFlight.delete(key);
				if (this.queuedForce.delete(key)) void this.load(project, true);
			}
		})();
		this.inFlight.set(key, promise);
		return promise;
	}

	private startListeners(): void {
		if (this.listenersStarted || typeof window === 'undefined') return;
		this.listenersStarted = true;
		void listen<{ root: string; generation: number }>('git://state', (event) => {
			this.onRepositoryEvent(event.payload?.root, LOCAL_MACHINE);
		});
		window.addEventListener('git-status-refresh', (event) => {
			const detail = (event as CustomEvent<{ projectPath?: string; machine?: MachineId }>).detail;
			if (!detail?.projectPath) return;
			this.onRepositoryEvent(detail.projectPath, detail.machine ?? LOCAL_MACHINE);
		});
		this.syncRemoteListeners();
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
				(event) => this.onRepositoryEvent(event.payload?.root, peer.id as MachineId)
			).then((unlisten) => {
				if (this.remoteListeners.has(peer.id)) this.remoteListeners.set(peer.id, unlisten);
				else unlisten();
			});
		}
	}

	private onRepositoryEvent(root: string | undefined, machine: MachineId): void {
		if (!root) return;
		this.syncRemoteListeners();
		const rootKey = normalizeProjectPath(root).toLowerCase();
		for (const [key, entry] of Object.entries(this.entries)) {
			if (entry.machine !== machine) continue;
			const matches = entry.paths.some(
				(path) => normalizeProjectPath(path).toLowerCase() === rootKey
			);
			if (!matches) continue;
			this.scheduleReload(key);
		}
	}

	/** Una raffica di eventi (agente che scrive) costa una sola rilettura. */
	private scheduleReload(key: string): void {
		const wait = Math.max(
			0,
			EVENT_MIN_INTERVAL_MS - (Date.now() - (this.lastLoad.get(key) ?? 0))
		);
		if (wait === 0) {
			this.reload(key);
			return;
		}
		if (this.pendingTimers.has(key)) return;
		this.pendingTimers.set(
			key,
			window.setTimeout(() => {
				this.pendingTimers.delete(key);
				this.reload(key);
			}, wait)
		);
	}

	private reload(key: string): void {
		const project = projectStore.projects.find(
			(candidate) =>
				candidate.canonicalProjectPath &&
				entryKey(candidate.canonicalProjectPath, (candidate.machineId ?? LOCAL_MACHINE) as MachineId) === key
		);
		if (!project) {
			// Progetto chiuso: la prossima apertura rilegge da zero.
			const { [key]: _removed, ...rest } = this.entries;
			this.entries = rest;
			return;
		}
		this.lastLoad.set(key, Date.now());
		void this.load(project, true);
	}
}

export const branchStore = new BranchStore();
