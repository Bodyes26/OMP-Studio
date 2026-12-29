import { invoke } from '#lib/backend/ipc.ts';
import { setRemoteLaneClosed } from '#lib/lanes/remoteLanes.ts';
import {
	MAIN_LANE_ID,
	type AgentSurface,
	type LaneId,
	type LaneOrigin,
	type CanonicalProjectPath,
	type ProjectId,
	type ProjectWorktreeProfile,
	laneId,
	workspacePath,
	createMainLane
} from '#lib/types/lanes.ts';
import { projectStore, type Project } from './projects.svelte';
import {
	lanePatchTouchesPersistedFields,
	laneRecordFromAgentLane,
	parseLaneStoreDocument,
	pruneClosedDraftLanes,
	reconcileProjectLanes,
	serializeLaneStoreDocument,
	type BranchPref,
	type BranchPrefsByProject,
	type LaneArchiveReason,
	type LaneRecord,
	type LaneStoreDiscarded,
	type WorktreeInfo
} from './lanePersistence';
import {
	fetchLaneWorktreeListed,
	laneBranchDeleteArgs,
	laneBranchMatches,
	localBranchName,
	recoverInterruptedIntegrations,
	worktreeErrorCode,
	worktreeErrorMessage,
	type InterruptedIntegration
} from '#lib/lanes/laneCleanup.ts';
import { branchDrafts, nextLaneNumber } from '#lib/lanes/branchDrafts.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { labApi } from '#lib/lab/api.ts';
import {
	classifyWorktreeRemovalError,
	laneProcessesFor,
	listLaneProcesses,
	type LaneCleanupDiagnosis,
	type LaneProcessInfo
} from '#lib/lanes/processSupervisor.ts';

/**
 * Esito dell'archiviazione di una corsia. Non e' una formalita': solo
 * `archived` significa che il worktree non e' piu' su disco.
 */
export type LaneArchiveOutcome =
	| { kind: 'archived' }
	| { kind: 'processes-active'; processes: LaneProcessInfo[]; diagnosis: LaneCleanupDiagnosis }
	| { kind: 'cleanup-pending'; diagnosis: LaneCleanupDiagnosis };

type LanePatch = Partial<Omit<LaneRecord, 'projectId' | 'laneId'>>;

function cloneLane(record: LaneRecord): LaneRecord {
	return { ...record, openFiles: [...record.openFiles] };
}

/** Coalesce delle raffiche di modifiche: il disco vede solo l'ultimo stato. */
const SAVE_COALESCE_MS = 100;

function sameLaneValue(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (!Array.isArray(left) || !Array.isArray(right)) return false;
	return left.length === right.length && left.every((item, index) => item === right[index]);
}

/** Solo i campi cambiati: un patch identico non deve toccare il proxy ne' il disco. */
function changedLanePatch(lane: LaneRecord, patch: LanePatch): Record<string, unknown> | null {
	const changed: Record<string, unknown> = {};
	for (const key of Object.keys(patch) as Array<keyof LanePatch>) {
		const next = patch[key];
		if (sameLaneValue((lane as unknown as Record<string, unknown>)[key], next)) continue;
		changed[key] = key === 'openFiles' && Array.isArray(next) ? [...next] : next;
	}
	return Object.keys(changed).length > 0 ? changed : null;
}

function cloneProfile(profile: ProjectWorktreeProfile): ProjectWorktreeProfile {
	return {
		...profile,
		detectedStacks: [...profile.detectedStacks],
		manifests: [...profile.manifests],
		generatedDirectories: [...profile.generatedDirectories],
		nativeCaches: profile.nativeCaches.map((cache) => ({ ...cache })),
		untrackedFileAllowlist: [...profile.untrackedFileAllowlist],
		reviewedCandidates: [...profile.reviewedCandidates]
	};
}

function newLaneRecord(
	project: Project,
	options: Pick<LaneRecord, 'laneId' | 'title' | 'branch' | 'baseCommit' | 'targetBranch'> & {
		wsPath: string;
		origin?: LaneOrigin;
		surface?: AgentSurface;
		titleLocked: boolean;
		adopted?: boolean;
	}
): LaneRecord {
	const record: LaneRecord = {
		projectId: project.id,
		laneId: options.laneId,
		title: options.title,
		workspacePath: workspacePath(options.wsPath),
		branch: options.branch,
		baseCommit: options.baseCommit,
		targetBranch: options.targetBranch,
		createdAt: Date.now(),
		status: 'active',
		origin: options.origin ?? 'manual',
		agentState: 'idle',
		openFiles: [],
		activeFile: null,
		surface: options.surface ?? project.lane.surface,
		sessionId: null,
		headCommit: options.baseCommit,
		recoveryState: 'registered',
		archiveReason: null,
		archivedAt: null,
		recoveredAt: null,
		kind: 'git',
		labPrototypeId: null,
		closedAt: null,
		titleLocked: options.titleLocked
	};
	if (options.adopted !== undefined) record.adopted = options.adopted;
	return record;
}

class LaneStore {
	lanes = $state<LaneRecord[]>([]);
	profiles = $state<ProjectWorktreeProfile[]>([]);
	/** Pin e ultimo uso per ramo: overlay di Studio, non record di corsia. */
	branchPrefs = $state<BranchPrefsByProject>({});
	revision = $state(0);
	ready = $state(false);
	loadError = $state<string | null>(null);
	saveError = $state<string | null>(null);
	/** Record di `lanes.json` scartati al caricamento perche' illeggibili. */
	loadDiscarded = $state<LaneStoreDiscarded | null>(null);
	/** Copia di `lanes.json` salvata prima di riscriverlo senza i record scartati. */
	backupPath = $state<string | null>(null);
	backupError = $state<string | null>(null);
	reconciliationErrors = $state<Record<string, string>>({});

	private initialized = false;
	/**
	 * Vero dopo un caricamento parziale: la prima scrittura deve prima salvare
	 * il file originale, perche' riscriverlo cancella i record scartati.
	 */
	private backupBeforeWrite = false;
	private interruptedIntegrations: InterruptedIntegration[] = [];
	private initPromise: Promise<void> | null = null;
	private mutationGeneration = 0;
	private persistedGeneration = 0;
	private saveLoop: Promise<void> | null = null;
	private quietTimer: ReturnType<typeof setTimeout> | null = null;
	private quietWaiters: Array<() => void> = [];
	private readonly reconciledProjects = new Set<string>();

	constructor() {
		void this.init();
	}

	private get isTauri(): boolean {
		return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
	}

	init(): Promise<void> {
		if (!this.initPromise) {
			this.initPromise = this.initialize().catch((error) => {
				const message = error instanceof Error ? error.message : String(error);
				console.error('Caricamento corsie fallito:', error);
				this.loadError = message;
				this.ready = true;
			});
			// Fuori dalla promessa di init: l'archiviazione la attende, e
			// incatenarla qui dentro la farebbe aspettare se stessa.
			void this.initPromise.then(() => this.finishInterruptedIntegrations());
		}
		return this.initPromise;
	}

	private async initialize(): Promise<void> {
		await projectStore.init();
		if (!this.isTauri) {
			this.ensureMainLanes();
			this.initialized = true;
			this.ready = true;
			return;
		}

		// `lanes.json` passa solo dagli adapter atomici di `lanes_store.rs`: il
		// plugin store non va aperto, perche' all'uscita riscrive con `fs::write`
		// ogni store aperto, e la sua `close` sulla risorsa condivisa bloccava
		// l'init (loadError o promessa appesa) e con essa ogni scrittura corsie.
		const rawDocument = await invoke<unknown | null>('lanes_store_read');
		if (rawDocument !== null) {
			const parsed = parseLaneStoreDocument(rawDocument);
			if (!parsed) {
				throw new Error(m.lanes_store_invalid_schema());
			}
			this.revision = parsed.revision;
			this.lanes = parsed.lanes;
			this.profiles = parsed.profiles;
			this.branchPrefs = parsed.branchPrefs;
			if (parsed.discarded.lanes > 0 || parsed.discarded.profiles > 0) {
				console.warn('lanes.json: record non validi scartati', parsed.discarded);
				this.loadDiscarded = parsed.discarded;
				this.backupBeforeWrite = true;
			}
		}
		this.initialized = true;

		// Le bozze chiuse nelle versioni precedenti hanno lasciato i loro record.
		// Con i progetti non caricati non si sa quali tessere siano aperte.
		const drafts = projectStore.loadError
			? { lanes: this.lanes, changed: false }
			: pruneClosedDraftLanes(this.lanes, (candidate) =>
					projectStore.projects.some((project) => project.id === candidate)
				);
		if (drafts.changed) this.lanes = drafts.lanes;
		let changed = this.ensureMainLanes() || drafts.changed;
		// Al boot riconcilia solo le corsie del progetto attivo (PERF-BOOT):
		// evita spawn di processi git e worktree_list su tutti i progetti.
		// I progetti non attivi vengono riconciliati in differita a fine avvio
		// o non appena l'utente passa a quel progetto.
		const activeProject = projectStore.activeProject;
		if (activeProject?.canonicalProjectPath && !projectStore.isRemote(activeProject)) {
			try {
				const worktrees = await invoke<WorktreeInfo[]>('worktree_list', {
					args: { projectPath: activeProject.canonicalProjectPath }
				});
				this.reconciledProjects.add(activeProject.id);
				delete this.reconciliationErrors[activeProject.id];
				const reconciliation = reconcileProjectLanes(
					this.lanes,
					activeProject.id,
					worktrees
				);
				if (reconciliation.changed) {
					this.lanes = reconciliation.lanes;
					changed = true;
				}
			} catch (error) {
				this.reconciliationErrors[activeProject.id] =
					error instanceof Error ? error.message : String(error);
			}
		}

		// Riconciliazione corsie Lab: verifica esistenza del workspace su disco
		// al boot solo per il progetto attivo se e' un Lab
		if (this.isTauri && activeProject) {
			if (await this.archiveMissingLabLanes((lane) => lane.projectId === activeProject.id)) {
				changed = true;
			}
		}

		// Una corsia rimasta in `integrating` (Studio chiuso durante
		// `worktree_land` o pulizia fallita) non lo resta per sempre.
		const recovery = await recoverInterruptedIntegrations(
			this.lanes,
			(ownerProjectId) =>
				projectStore.projects.find((project) => project.id === ownerProjectId)
					?.canonicalProjectPath ?? null,
			(command, args) => invoke(command, args)
		);
		if (recovery.changed) {
			this.lanes = recovery.lanes;
			this.interruptedIntegrations = recovery.integrated;
			changed = true;
		}

		if (changed) await this.persistMutation();
		this.ready = true;
	}

	/**
	 * Chiude le corsie che Git da' per integrate come farebbe la pulizia dopo
	 * un'integrazione riuscita: archiviazione 'integrated' (che rimuove il
	 * worktree) e cancellazione del branch. Se il worktree non si rimuove la
	 * corsia resta `review_ready` in `cleanup_pending`, recuperabile.
	 */
	private async finishInterruptedIntegrations(): Promise<void> {
		const pending = this.interruptedIntegrations;
		this.interruptedIntegrations = [];
		for (const entry of pending) {
			const ownerProjectId = entry.projectId as ProjectId;
			const targetLaneId = entry.laneId as LaneId;
			try {
				const outcome = await this.archiveLane(ownerProjectId, targetLaneId, 'integrated', {
					stopProcesses: true
				});
				if (outcome.kind !== 'archived') continue;
				const project = projectStore.projects.find((p) => p.id === ownerProjectId);
				if (!project?.canonicalProjectPath) continue;
				await invoke(
					'worktree_delete_lane_branch',
					laneBranchDeleteArgs(project.canonicalProjectPath, targetLaneId, false)
				).catch(async (error) => {
					console.warn(
						'Branch di corsia integrata non eliminato:',
						worktreeErrorMessage(error, String(error))
					);
					await this.updateLane(ownerProjectId, targetLaneId, {
						recoveryState: 'cleanup_pending'
					});
				});
			} catch (error) {
				console.warn('Chiusura di una corsia gia integrata fallita:', error);
			}
		}
	}

	/**
	 * Riconcilia le corsie di un singolo progetto con worktree_list.
	 * Idempotente: evita lavoro superfluo se gia riconciliato.
	 */
	async reconcileProject(projectId: ProjectId, projectPath: CanonicalProjectPath, force = false): Promise<boolean> {
		if (!this.isTauri || !projectPath) return false;
		const proj = projectStore.projects.find((p) => p.id === projectId);
		if (proj?.external || (proj && projectStore.isRemote(proj))) return false;
		if (!force && this.reconciledProjects.has(projectId)) return false;

		try {
			const worktrees = await invoke<WorktreeInfo[]>('worktree_list', {
				args: { projectPath }
			});
			this.reconciledProjects.add(projectId);
			delete this.reconciliationErrors[projectId];
			const reconciliation = reconcileProjectLanes(this.lanes, projectId, worktrees);
			if (reconciliation.changed) {
				this.lanes = reconciliation.lanes;
				await this.persistMutation();
				return true;
			}
			return false;
		} catch (error) {
			this.reconciliationErrors[projectId] =
				error instanceof Error ? error.message : String(error);
			return false;
		}
	}

	/**
	 * Riconcilia i worktree di tutti i progetti rimanenti non ancora processati.
	 * Chiamato nel task differito a fine avvio.
	 */
	async reconcileRemainingProjects(): Promise<void> {
		if (!this.isTauri) return;
		const remaining = projectStore.localProjects.filter(
			(project) => !project.external && project.canonicalProjectPath && !this.reconciledProjects.has(project.id)
		);
		if (remaining.length === 0) return;

		let changed = false;
		const results = await Promise.allSettled(
			remaining.map(async (project) => ({
				projectId: project.id,
				worktrees: await invoke<WorktreeInfo[]>('worktree_list', {
					args: { projectPath: project.canonicalProjectPath }
				})
			}))
		);
		for (let index = 0; index < results.length; index++) {
			const result = results[index];
			const project = remaining[index];
			if (result.status === 'rejected') {
				this.reconciliationErrors[project.id] =
					result.reason instanceof Error ? result.reason.message : String(result.reason);
				continue;
			}
			this.reconciledProjects.add(project.id);
			delete this.reconciliationErrors[project.id];
			const reconciliation = reconcileProjectLanes(
				this.lanes,
				result.value.projectId,
				result.value.worktrees
			);
			if (reconciliation.changed) {
				this.lanes = reconciliation.lanes;
				changed = true;
			}
		}

		// Riconciliazione corsie Lab per i progetti rimanenti
		const activeId = projectStore.activeId;
		if (await this.archiveMissingLabLanes((lane) => lane.projectId !== activeId)) {
			changed = true;
		}

		if (changed) {
			await this.persistMutation();
		}
	}

	private ensureMainLanes(): boolean {
		let changed = false;
		for (const project of projectStore.localProjects) {
			if (!project.canonicalProjectPath && !project.labDraft) continue;
			const exists = this.lanes.some(
				(lane) => lane.projectId === project.id && lane.laneId === MAIN_LANE_ID
			);
			if (exists) continue;
			const main = laneRecordFromAgentLane(project.lane);
			const firstProjectLane = this.lanes.findIndex((lane) => lane.projectId === project.id);
			if (firstProjectLane === -1) this.lanes.push(main);
			else this.lanes.splice(firstProjectLane, 0, main);
			changed = true;
		}
		return changed;
	}

	private async archiveMissingLabLanes(predicate: (lane: LaneRecord) => boolean): Promise<boolean> {
		const now = Date.now();
		let changed = false;
		for (const lane of this.lanes) {
			if (lane.kind !== 'lab' || lane.status === 'archived' || !predicate(lane)) continue;
			const exists = lane.workspacePath
				? await labApi.workspaceExists(lane.workspacePath).catch(() => false)
				: false;
			if (!exists) {
				lane.status = 'archived';
				lane.agentState = 'unknown';
				lane.archiveReason = 'workspace_missing';
				lane.archivedAt = now;
				changed = true;
			}
		}
		return changed;
	}

	private restoreMainLane(
		ownerProjectId: ProjectId,
		targetLaneId: LaneId,
		project: Project | undefined
	): void {
		if (!project || project.lane.laneId !== targetLaneId) return;
		const main = this.lanes.find(
			(l) => l.projectId === ownerProjectId && l.laneId === MAIN_LANE_ID
		);
		projectStore.setProjectLane(
			ownerProjectId,
			main ?? createMainLane(ownerProjectId, project.canonicalProjectPath, project.lane.surface)
		);
	}

	private assertWritable(): void {
		if (this.loadError) {
			throw new Error(m.lanes_store_save_blocked({ reason: this.loadError }));
		}
		if (!this.initialized) throw new Error(m.lanes_store_not_ready());
	}

	private persistMutation(): Promise<void> {
		this.assertWritable();
		this.revision += 1;
		this.mutationGeneration += 1;
		if (!this.isTauri) {
			this.persistedGeneration = this.mutationGeneration;
			return Promise.resolve();
		}
		if (this.quietWaiters.length > 0) this.scheduleQuiet();
		if (!this.saveLoop) {
			const loop = this.drainSaves();
			this.saveLoop = loop;
			void loop
				.finally(() => {
					if (this.saveLoop === loop) this.saveLoop = null;
				})
				.catch(() => undefined);
		}
		return this.saveLoop;
	}

	private scheduleQuiet(): void {
		if (this.quietTimer !== null) clearTimeout(this.quietTimer);
		this.quietTimer = setTimeout(() => {
			this.quietTimer = null;
			const waiters = this.quietWaiters.splice(0);
			for (const release of waiters) release();
		}, SAVE_COALESCE_MS);
	}

	private waitQuiet(): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		this.quietWaiters.push(resolve);
		this.scheduleQuiet();
		return promise;
	}

	private releaseQuiet(): void {
		if (this.quietTimer !== null) {
			clearTimeout(this.quietTimer);
			this.quietTimer = null;
		}
		const waiters = this.quietWaiters.splice(0);
		for (const release of waiters) release();
	}

	private async drainSaves(): Promise<void> {
		if (this.backupBeforeWrite) {
			this.backupBeforeWrite = false;
			// La copia va fatta una volta sola e prima della riscrittura: e'
			// l'unico posto in cui i record scartati sopravvivono. Se non
			// riesce si scrive comunque (bloccare tutte le corsie era il
			// difetto da evitare) e l'utente lo vede nell'avviso.
			try {
				this.backupPath = await invoke<string>('lanes_store_backup');
				this.backupError = null;
			} catch (error) {
				this.backupError = error instanceof Error ? error.message : String(error);
				console.error('Copia di lanes.json non riuscita:', error);
			}
		}
		while (this.persistedGeneration < this.mutationGeneration) {
			// PERF-020: aspetta la fine della raffica prima di scrivere il file intero.
			await this.waitQuiet();
			if (this.persistedGeneration >= this.mutationGeneration) break;
			const targetGeneration = this.mutationGeneration;
			const document = serializeLaneStoreDocument(
				$state.snapshot(this.lanes),
				$state.snapshot(this.profiles),
				this.revision,
				$state.snapshot(this.branchPrefs)
			);
			try {
				await invoke('lanes_store_write_atomic', { document });
				this.persistedGeneration = targetGeneration;
				this.saveError = null;
			} catch (error) {
				this.saveError = error instanceof Error ? error.message : String(error);
				throw error;
			}
		}
	}

	lanesFor(ownerProjectId: ProjectId): LaneRecord[] {
		// Le corsie di un progetto remoto sono della macchina che lo possiede:
		// qui si legge la proiezione del suo riepilogo, mai lanes.json locale.
		const remote = projectStore.remoteLanes[ownerProjectId];
		if (remote) return remote;
		return this.lanes.filter((lane) => lane.projectId === ownerProjectId);
	}

	profileFor(ownerProjectId: ProjectId): ProjectWorktreeProfile | undefined {
		return this.profiles.find((profile) => profile.projectId === ownerProjectId);
	}

	async upsertLane(record: LaneRecord): Promise<void> {
		// Il registro di una corsia remota lo scrive la sua macchina.
		if (projectStore.remoteLanes[record.projectId]) return;
		await this.init();
		this.assertWritable();
		const index = this.lanes.findIndex(
			(lane) => lane.projectId === record.projectId && lane.laneId === record.laneId
		);
		const next = cloneLane(record);
		if (index === -1) this.lanes.push(next);
		else this.lanes[index] = next;
		await this.persistMutation();
	}

	async updateLane(ownerProjectId: ProjectId, targetLaneId: LaneId, patch: LanePatch): Promise<void> {
		const remote = projectStore.remoteLanes[ownerProjectId];
		if (remote) {
			// Solo in memoria, fino al prossimo riepilogo dell'host: file aperti e
			// stato visto restano di chi guarda, il registro e' della sua macchina.
			const lane = remote.find((candidate) => candidate.laneId === targetLaneId);
			if (lane) Object.assign(lane, changedLanePatch(lane, patch) ?? {});
			return;
		}
		await this.init();
		const lane = this.lanes.find(
			(candidate) => candidate.projectId === ownerProjectId && candidate.laneId === targetLaneId
		);
		if (!lane) throw new Error(m.lane_error_not_found_id({ id: targetLaneId }));
		const changed = changedLanePatch(lane, patch);
		if (!changed) return;
		// Lo stato dell'agente non e' su disco: riscrivere lanes.json a ogni
		// cambio di stato era solo I/O sprecato, e uno store in sola lettura
		// non deve impedire di aggiornarlo in memoria.
		const persisted = lanePatchTouchesPersistedFields(changed);
		if (persisted) this.assertWritable();
		Object.assign(lane, changed);
		if (!persisted) return;
		await this.persistMutation();
	}

	/**
	 * Toglie dal registro i record di una bozza Lab libera chiusa. La sua
	 * corsia principale vive solo finche' la tessera e' aperta: riaprendola
	 * viene ricreata, mentre lasciarla in lanes.json la accumulava per sempre.
	 */
	async removeDraftLanes(ownerProjectId: ProjectId): Promise<void> {
		await this.init();
		if (this.loadError || !this.initialized) return;
		const pruned = pruneClosedDraftLanes(
			this.lanes,
			(candidate) =>
				candidate !== ownerProjectId ||
				projectStore.projects.some((project) => project.id === ownerProjectId)
		);
		if (!pruned.changed) return;
		this.lanes = pruned.lanes;
		await this.persistMutation();
	}

	/** Preferenza di un ramo; `null` quando il ramo non ne ha ancora una. */
	branchPref(ownerProjectId: ProjectId, branch: string): BranchPref | null {
		return this.branchPrefs[ownerProjectId]?.[branch] ?? null;
	}

	async setBranchPinned(
		ownerProjectId: ProjectId,
		branch: string,
		pinned: boolean,
		pinOrder?: number
	): Promise<void> {
		await this.init();
		const project = { ...(this.branchPrefs[ownerProjectId] ?? {}) };
		const current = project[branch] ?? { pinned: false, pinOrder: Number.MAX_SAFE_INTEGER, lastUsedAt: null };
		if (current.pinned === pinned && (pinOrder === undefined || current.pinOrder === pinOrder)) return;
		project[branch] = {
			...current,
			pinned,
			pinOrder: pinOrder ?? current.pinOrder
		};
		this.branchPrefs = { ...this.branchPrefs, [ownerProjectId]: project };
		// Il pin e' un overlay: non tocca le corsie ma deve sopravvivere al riavvio.
		this.assertWritable();
		await this.persistMutation();
	}

	async touchBranch(ownerProjectId: ProjectId, branch: string, at = Date.now()): Promise<void> {
		if (!branch) return;
		const project = { ...(this.branchPrefs[ownerProjectId] ?? {}) };
		const current = project[branch] ?? { pinned: false, pinOrder: Number.MAX_SAFE_INTEGER, lastUsedAt: null };
		// Un secondo clic ravvicinato non deve riscrivere lanes.json.
		if (current.lastUsedAt !== null && at - current.lastUsedAt < 60_000) return;
		project[branch] = { ...current, lastUsedAt: at };
		this.branchPrefs = { ...this.branchPrefs, [ownerProjectId]: project };
		await this.persistMutation();
	}

	/** La rinomina di un ramo porta con se' pin e ultimo uso. */
	async moveBranchPref(ownerProjectId: ProjectId, from: string, to: string): Promise<void> {
		if (from === to) return;
		const project = { ...(this.branchPrefs[ownerProjectId] ?? {}) };
		if (!(from in project)) return;
		project[to] = project[from];
		delete project[from];
		this.branchPrefs = { ...this.branchPrefs, [ownerProjectId]: project };
		this.assertWritable();
		await this.persistMutation();
	}

	async moveLane(
		ownerProjectId: ProjectId,
		targetLaneId: LaneId,
		beforeLaneId: LaneId | null
	): Promise<void> {
		await this.init();
		this.assertWritable();
		if (targetLaneId === MAIN_LANE_ID) return;
		const from = this.lanes.findIndex(
			(lane) => lane.projectId === ownerProjectId && lane.laneId === targetLaneId
		);
		if (from === -1) return;
		const [lane] = this.lanes.splice(from, 1);
		const before = beforeLaneId
			? this.lanes.findIndex(
					(candidate) =>
						candidate.projectId === ownerProjectId && candidate.laneId === beforeLaneId
				)
			: -1;
		if (before !== -1) {
			this.lanes.splice(before, 0, lane);
		} else {
			const last = this.lanes.findLastIndex((candidate) => candidate.projectId === ownerProjectId);
			this.lanes.splice(last + 1, 0, lane);
		}
		await this.persistMutation();
	}

	async upsertProfile(profile: ProjectWorktreeProfile): Promise<void> {
		await this.init();
		this.assertWritable();
		const index = this.profiles.findIndex((candidate) => candidate.projectId === profile.projectId);
		const next = cloneProfile(profile);
		if (index === -1) this.profiles.push(next);
		else this.profiles[index] = next;
		await this.persistMutation();
	}

	/**
	 * Nuova corsia isolata. `origin` distingue la creazione manuale da quella
	 * dell'auto-dispatch: lo slot automatico e' uno solo per progetto e resta
	 * impegnato finche' la corsia non viene archiviata.
	 *
	 * `activate: false` crea la corsia senza portarci dentro il workspace: una
	 * corsia nata per un task di coda in background non deve strappare la vista
	 * all'utente che sta lavorando sulla Principale.
	 */
	async createNewLane(
		project: Project,
		options: {
			origin?: LaneOrigin;
			surface?: AgentSurface;
			title?: string;
			activate?: boolean;
			/** Identita' gia' assegnata alla bozza che diventa ramo (RAM-029). */
			laneId?: LaneId;
			/** Commit di partenza; assente = la punta della copia principale. */
			baseCommit?: string | null;
			titleLocked?: boolean;
			/** Chiamata con il record pronto, nello stesso tick in cui entra nel registro. */
			beforeRegister?: (record: LaneRecord) => void;
		} = {}
	): Promise<LaneRecord> {
		await this.init();
		this.assertWritable();
		if (!project.canonicalProjectPath) {
			throw new Error(m.lane_error_create_without_path());
		}

		const existing = this.lanesFor(project.id);
		const nextNum = nextLaneNumber(existing, branchDrafts.forProject(project.id)?.lane.laneId ?? null);
		const targetLaneId = options.laneId ?? laneId(`wt-${nextNum}`);
		const title = options.title?.trim() || `Worktree ${nextNum}`;

		let wsPath: string;
		let branch: string;
		let baseCommit = 'HEAD';
		let targetBranch = 'main';

		if (this.isTauri) {
			const inspection = await invoke<{
				headCommit?: string | null;
				currentBranch?: string | null;
			}>('worktree_inspect', {
				args: { projectPath: project.canonicalProjectPath }
			});
			baseCommit = options.baseCommit ?? inspection.headCommit ?? 'HEAD';
			targetBranch = inspection.currentBranch ?? 'main';

			const info = await invoke<WorktreeInfo>('worktree_create', {
				args: {
					projectPath: project.canonicalProjectPath,
					laneId: targetLaneId,
					baseCommit,
					targetBranch
				}
			});
			wsPath = info.workspacePath;
			branch = info.branch ?? `omp/lane-${targetLaneId}`;
			if (info.baseCommit) baseCommit = info.baseCommit;
			if (info.targetBranch) targetBranch = info.targetBranch;
		} else {
			wsPath = `${project.canonicalProjectPath}/.mock-wt-${targetLaneId}`;
			branch = `omp/lane-${targetLaneId}`;
		}

		const record = newLaneRecord(project, {
			laneId: targetLaneId,
			title,
			wsPath,
			branch,
			baseCommit,
			targetBranch,
			origin: options.origin,
			surface: options.surface,
			titleLocked: options.titleLocked ?? false
		});

		options.beforeRegister?.(record);
		await this.upsertLane(record);
		if (options.activate !== false) projectStore.setProjectLane(project.id, record);
		return record;
	}
	/** Scheda di un ramo chiuso appena ripristinato: la cartella esiste gia'. */
	async adoptRestored(project: Project, info: WorktreeInfo, title: string): Promise<LaneRecord> {
		await this.init();
		this.assertWritable();
		if (!info.laneId || !info.branch) throw new Error(m.lane_error_not_found());
		const record = newLaneRecord(project, {
			laneId: laneId(info.laneId),
			title,
			wsPath: info.workspacePath,
			branch: info.branch,
			baseCommit: info.baseCommit ?? null,
			targetBranch: info.targetBranch ?? null,
			surface: 'gui',
			titleLocked: true,
			adopted: info.adopted === true
		});
		await this.upsertLane(record);
		return record;
	}

	/** Corsia Git gia' registrata per questo ramo, se c'e'. */
	laneForBranch(
		ownerProjectId: ProjectId,
		branch: string,
		kind: 'local' | 'remote'
	): LaneRecord | undefined {
		return this.lanesFor(ownerProjectId).find(
			(lane) =>
				lane.kind === 'git' &&
				lane.laneId !== MAIN_LANE_ID &&
				lane.status !== 'archived' &&
				laneBranchMatches(lane.branch, branch, kind)
		);
	}

	/**
	 * Riapre una corsia chiusa senza perdere file (RAM-020): se il worktree
	 * c'e' ancora lo riusa, se e' sparito lo ricrea dal ramo mantenendo lo
	 * stesso id di corsia (pin, storia e registro non si duplicano). Se Git
	 * non riesce a ricrearlo la corsia resta chiusa e l'errore arriva a chi
	 * ha chiesto la riapertura: mai una vista su una cartella inesistente.
	 */
	async reopenLane(project: Project, targetLaneId: LaneId): Promise<LaneRecord> {
		await this.init();
		const remote = projectStore.isRemote(project);
		if (!remote) this.assertWritable();
		const lane = this.lanesFor(project.id as ProjectId).find(
			(candidate) => candidate.laneId === targetLaneId
		);
		if (!lane || lane.kind !== 'git' || lane.status === 'archived') {
			throw new Error(m.lane_error_not_found());
		}
		if (lane.status !== 'closed') return lane;
		if (remote) return setRemoteLaneClosed(project, targetLaneId, false);

		let patch: LanePatch = { status: 'active', closedAt: null, recoveryState: 'registered' };
		if (this.isTauri && project.canonicalProjectPath && lane.branch) {
			try {
				const info = await invoke<WorktreeInfo>(
					'worktree_attach_branch',
					{
						args: {
							projectPath: project.canonicalProjectPath,
							branch: lane.branch,
							laneId: lane.laneId,
							kind: 'local'
						}
					},
					{ machine: project.machineId }
				);
				patch = {
					...patch,
					workspacePath: workspacePath(info.workspacePath),
					branch: info.branch ?? lane.branch,
					baseCommit: info.baseCommit ?? lane.baseCommit,
					headCommit: info.commit ?? lane.headCommit,
					targetBranch: info.targetBranch ?? lane.targetBranch,
					adopted: info.adopted === true
				};
			} catch (error) {
				throw new Error(worktreeErrorMessage(error, m.lane_error_not_found()));
			}
		}
		await this.updateLane(project.id as ProjectId, targetLaneId, patch);
		if (patch.branch) {
			void this.touchBranch(project.id as ProjectId, patch.branch).catch(() => undefined);
		}
		return this.lanesFor(project.id as ProjectId).find((candidate) => candidate.laneId === targetLaneId) ?? lane;
	}

	async openBranchLane(
		project: Project,
		options: {
			branch: string;
			kind: 'local' | 'remote';
			origin?: LaneOrigin;
			surface?: AgentSurface;
			activate?: boolean;
		}
	): Promise<LaneRecord> {
		await this.init();
		if (!projectStore.isRemote(project)) this.assertWritable();
		if (!project.canonicalProjectPath) {
			throw new Error(m.lane_error_create_without_path());
		}

		// Una corsia gia' registrata per lo stesso ramo si riusa. Aprirne una
		// seconda creava due record per una sola cartella e il backend, per un
		// ramo gia' gestito, rifiutava l'apertura: la pill restava senza esito.
		const existing = this.laneForBranch(project.id as ProjectId, options.branch, options.kind);
		if (existing) {
			const record =
				existing.status === 'closed' ? await this.reopenLane(project, existing.laneId) : existing;
			if (options.activate !== false) projectStore.setProjectLane(project.id, record);
			return record;
		}

		const targetLaneId = laneId(
			`wt-${nextLaneNumber(this.lanesFor(project.id), branchDrafts.forProject(project.id)?.lane.laneId ?? null)}`
		);

		const cleanBranchName = localBranchName(options.branch, options.kind);
		let wsPath: string;
		let branch = cleanBranchName;
		let baseCommit = 'HEAD';
		let targetBranch = 'main';
		let adopted = false;

		if (this.isTauri) {
			const info = await invoke<WorktreeInfo>('worktree_attach_branch', {
				args: {
					projectPath: project.canonicalProjectPath,
					branch: options.branch,
					laneId: targetLaneId,
					kind: options.kind
				}
			});
			wsPath = info.workspacePath;
			branch = info.branch ?? cleanBranchName;
			if (info.baseCommit) baseCommit = info.baseCommit;
			if (info.targetBranch) targetBranch = info.targetBranch;
			adopted = info.adopted === true;
		} else {
			wsPath = `${project.canonicalProjectPath}/.mock-wt-${targetLaneId}`;
		}

		const record = newLaneRecord(project, {
			laneId: targetLaneId,
			title: branch,
			wsPath,
			branch,
			baseCommit,
			targetBranch,
			origin: options.origin,
			surface: options.surface,
			titleLocked: true,
			adopted
		});

		await this.upsertLane(record);
		if (options.activate !== false) projectStore.setProjectLane(project.id, record);
		return record;
	}

	/**
	 * Archiviazione di una corsia secondaria. `reason` distingue integrazione e
	 * rifiuto: in entrambi i casi lo slot dell'auto-dispatch torna libero.
	 *
	 * La corsia viene archiviata solo quando il worktree e' davvero sparito dal
	 * disco (Gate R27 / PLAN W11):
	 * - processi ancora vivi: nulla viene toccato e l'esito chiede il consenso
	 *   esplicito ad arrestarli (`stopProcesses`);
	 * - rimozione fallita per lock o rifiuto di Git: la corsia resta viva in
	 *   `cleanup_pending`, riprovabile, mai archiviata per finta.
	 */
	async archiveLane(
		ownerProjectId: ProjectId,
		targetLaneId: LaneId,
		reason: LaneArchiveReason = 'integrated',
		options: { stopProcesses?: boolean; discardIgnored?: boolean } = {}
	): Promise<LaneArchiveOutcome> {
		await this.init();
		this.assertWritable();
		if (targetLaneId === MAIN_LANE_ID) return { kind: 'archived' };

		const lane = this.lanes.find(
			(candidate) => candidate.projectId === ownerProjectId && candidate.laneId === targetLaneId
		);
		if (!lane) return { kind: 'archived' };

		const project = projectStore.projects.find((p) => p.id === ownerProjectId);

		if (lane.kind === 'lab') {
			// Le corsie Lab non usano git worktree_remove (contratto §7)
			lane.status = 'archived';
			lane.archivedAt = Date.now();
			lane.archiveReason = reason;
			lane.recoveryState = 'registered';
			await this.persistMutation();

			this.restoreMainLane(ownerProjectId, targetLaneId, project);
			return { kind: 'archived' };
		}
		if (this.isTauri && project?.canonicalProjectPath && lane.workspacePath) {
			try {
				const removeArgs: Record<string, unknown> = {
					projectPath: project.canonicalProjectPath,
					worktreePath: lane.workspacePath,
					stopProcesses: options.stopProcesses === true
				};
				if (options.discardIgnored === true) removeArgs.discardIgnored = true;
				await invoke('worktree_remove', { args: removeArgs });
			} catch (error) {
				const diagnosis = classifyWorktreeRemovalError(error);
				if (diagnosis.failure === 'processes-active') {
					const processes = await listLaneProcesses()
						.then((list) => laneProcessesFor(list, ownerProjectId, targetLaneId))
						.catch(() => [] as LaneProcessInfo[]);
					return { kind: 'processes-active', processes, diagnosis };
				}
				// Solo `invalid_path` puo' significare "cartella gia' sparita";
				// gli altri errori (lock, permessi, Git) restano da riprovare.
				const stillListed =
					worktreeErrorCode(error) !== 'invalid_path' ||
					!project?.canonicalProjectPath ||
					!lane.workspacePath
						? true
						: await fetchLaneWorktreeListed(
								(command, args) => invoke(command, args, { machine: project.machineId }),
								project.canonicalProjectPath,
								lane.laneId,
								lane.workspacePath
							);
				if (stillListed) {
					if (lane.recoveryState !== 'cleanup_pending') {
						lane.recoveryState = 'cleanup_pending';
						await this.persistMutation();
					}
					return { kind: 'cleanup-pending', diagnosis };
				}
				// Git non elenca piu' la cartella: la rimozione e' gia' avvenuta
				// e solo Git puo' dirlo. Si prosegue con l'archiviazione.
			}
		}

		lane.status = 'archived';
		lane.archivedAt = Date.now();
		lane.archiveReason = reason;
		lane.recoveryState = 'registered';
		await this.persistMutation();

		// Se la corsia archiviata era attiva nel progetto, torna a Principale
		this.restoreMainLane(ownerProjectId, targetLaneId, project);
		return { kind: 'archived' };
	}

	async flush(): Promise<void> {
		await this.init();
		this.releaseQuiet();
		await this.saveLoop;
	}
}

export const laneStore = new LaneStore();
export type { LanePatch, LaneRecord };
