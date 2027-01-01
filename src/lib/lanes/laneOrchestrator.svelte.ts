// Orchestratore centralizzato per lo switch atomico di workspace e gestione corsie.
//
// Invarianti del Gate R27 / PLAN W08:
// 1. Al cambio corsia, si riorientano sincronizzati: radice FileTree, stato GitPanel,
//    modelli/tab Monaco, viewport agente (Terminale o Chat) e superfici contestuali (Diagrammi/Preview).
// 2. Geometria tre colonne confinata per progetto/branch/Lab (larghezza pannello sinistro, colonna centrale, stato editor).
// 3. I terminali e le sessioni xterm delle corsie in background restano montati e vivi in memoria:
//    nessun restart, nessun crossfade, nessun processo chiuso dallo switch.
// 4. File aperti, file attivo, cursore/scroll e dirty buffer sono confinati per corsia.

import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { laneStore, type LaneArchiveOutcome, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
import { laneRecordFromAgentLane, type LaneArchiveReason } from '#lib/stores/lanePersistence.ts';
import { sessionRegistry, laneSessionKey } from '#lib/agent/sessionRegistry.ts';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { sessionCompletions } from '#lib/agent/completion.svelte.ts';
import { taskStore } from '#lib/stores/tasks.svelte.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { trackUsage } from '#lib/usage/track.ts';
import { mainLaneReservations, type LaneDispatchSnapshot } from './queueDispatch';
import { applyProfileToLane } from './laneProfile';
import { m } from '#lib/paraglide/messages.js';
import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
import { branchDrafts, isDraftLane } from './branchDrafts.svelte';
import { archiveRemoteLane, requestRemoteLane } from './remoteLanes';
import { gitLaneServesBranch, localBranchName } from './laneCleanup.ts';
import { gitApiFor, isGitOpError } from '#lib/git/api.ts';
import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import {
	MAIN_LANE_ID,
	type LaneId,
	type LaneOrigin,
	type ProjectId,
	type AgentLane,
	type AgentState,
	type AgentSurface,
	createMainLane
} from '#lib/types/lanes.ts';
import type { TerminalSession } from '#lib/terminal/terminal.ts';

export interface TerminalMetaEntry {
	inputPending: boolean;
	sessionId: string | null;
	/** Task scritto nel PTY, titolo non ancora `working` (vedi `terminalActivity.ts`). */
	awaitingStart?: boolean;
	/** Barra di avanzamento OSC 9;4 di omp attiva. */
	progressActive?: boolean;
}

/** Cio' che si perderebbe cambiando superficie con lavoro vivo (COM-004). */
export interface SurfaceSwitchWork {
	/** Superficie che si lascerebbe. */
	surface: AgentSurface;
	/** Lavoro in corso dichiarato dall'agente, quando lo si conosce. */
	activity: string | null;
}

/**
 * Esito del cambio superficie. Con lavoro vivo il cambio non parte: la testata
 * apre la conferma ancorata e ripete la richiesta con `confirmed: true`.
 */
export type SurfaceSwitchOutcome =
	| { kind: 'switched' }
	| { kind: 'skipped' }
	| { kind: 'needs_confirmation'; work: SurfaceSwitchWork };

/** Perche' un ramo e' finito in un worktree invece che nella copia principale. */
export type BranchOpenReason =
	| 'agent'
	| 'sync'
	| 'dirty'
	| 'busy_process'
	| 'operation_in_progress'
	| 'checked_out_elsewhere'
	| 'requested';

export interface BranchOpenOutcome {
	kind: 'primary' | 'worktree' | 'noop';
	laneId: string | null;
	reason: BranchOpenReason | null;
}

const PRIMARY_FALLBACK_CODES: Readonly<Record<string, true>> = {
	dirty: true,
	busy_process: true,
	operation_in_progress: true,
	checked_out_elsewhere: true
};

export class LaneOrchestrator {
	terminalMeta = $state<Record<string, TerminalMetaEntry>>({});
	terminalBusy = $state<Record<string, boolean>>({});
	switchingSurface = $state<Record<string, boolean>>({});
	agentErrors = $state<Record<string, string | null>>({});
	/** Progetti in cui un ramo si unisce appena main e' libera: la coda aspetta (RAM-033). */
	private unionHolds = $state.raw<ReadonlySet<string>>(new Set());
	private checkoutInFlight = new Set<string>();
	/** Generazione delle aperture per progetto: una richiesta superata non cambia vista. */
	private openGeneration = new Map<string, number>();
	/**
	 * Aperture per ramo in ordine di arrivo. Clic, agente e richiesta remota
	 * sullo stesso ramo non creano due corsie ne' due checkout: la seconda
	 * attende la prima e poi riusa cio' che esiste.
	 */
	private branchOpenQueue = new Map<string, Promise<unknown>>();

	setUnionHolds(projects: ReadonlySet<string>): void {
		if (projects.size === this.unionHolds.size && [...projects].every((id) => this.unionHolds.has(id))) return;
		this.unionHolds = projects;
	}

	private nextOpenGeneration(projectId: string): number {
		const next = (this.openGeneration.get(projectId) ?? 0) + 1;
		this.openGeneration.set(projectId, next);
		return next;
	}

	private isOpenCurrent(projectId: string, token: number): boolean {
		return this.openGeneration.get(projectId) === token;
	}

	private enqueueBranchOpen<T>(key: string, action: () => Promise<T>): Promise<T> {
		const previous = this.branchOpenQueue.get(key) ?? Promise.resolve();
		const run = previous.then(action, action);
		this.branchOpenQueue.set(key, run);
		void run
			.finally(() => {
				if (this.branchOpenQueue.get(key) === run) this.branchOpenQueue.delete(key);
			})
			.catch(() => undefined);
		return run;
	}

	// Riferimenti alle sessioni terminale vive per ciascuna corsia (laneSessionKey)
	terminalSessions = new Map<string, TerminalSession>();

	get activeSwitching(): boolean {
		const proj = projectStore.activeProject;
		if (!proj) return false;
		return this.switchingSurface[this.runtimeKey(proj.id, proj.lane.laneId)] === true;
	}

	runtimeKey(projectId: string, laneId: string): string {
		return laneSessionKey(projectId, laneId);
	}

	getTerminalSession(key: string): TerminalSession | undefined {
		return this.terminalSessions.get(key);
	}

	setTerminalSession(key: string, session: TerminalSession | null): void {
		if (session) {
			this.terminalSessions.set(key, session);
		} else {
			this.terminalSessions.delete(key);
		}
	}

	getLaneSession(projectId: string, laneId: string): AgentSession | undefined {
		return sessionRegistry.getLaneSession(projectId, laneId);
	}

	getOrCreateAgentSession(project: Project, lane: AgentLane | LaneRecord): AgentSession {
		return sessionRegistry.getOrCreateLaneSession({
			id: project.id,
			canonicalProjectPath: project.canonicalProjectPath,
			// La sessione gira sulla macchina che possiede la copia (R-MI-12).
			machineId: project.machineId,
			lane: {
				laneId: lane.laneId,
				workspacePath: lane.workspacePath ?? project.canonicalProjectPath,
				kind: lane.kind,
				labPrototypeId: lane.labPrototypeId
			}
		});
	}

	updateTerminalMeta(
		key: string,
		patch: Partial<TerminalMetaEntry>
	): void {
		const current = this.terminalMeta[key];
		const inputPending = patch.inputPending ?? current?.inputPending ?? false;
		const sessionId = patch.sessionId !== undefined ? patch.sessionId : (current?.sessionId ?? null);
		const awaitingStart = patch.awaitingStart ?? current?.awaitingStart ?? false;
		const progressActive = patch.progressActive ?? current?.progressActive ?? false;
		if (
			current &&
			current.inputPending === inputPending &&
			current.sessionId === sessionId &&
			(current.awaitingStart ?? false) === awaitingStart &&
			(current.progressActive ?? false) === progressActive
		) {
			return;
		}
		this.terminalMeta[key] = { inputPending, sessionId, awaitingStart, progressActive };
	}

	/** Una scheda che cambia cartella o sparisce non riprende la chat di prima. */
	forgetTerminalMeta(projectId: string, laneId: string): void {
		delete this.terminalMeta[this.runtimeKey(projectId, laneId)];
	}

	handleTerminalState(project: Project, laneId: string, state: AgentState): void {
		if (project.lane.laneId === laneId) {
			projectStore.setAgentState(project.id, state);
		} else if (state === 'working') {
			projectStore.bringProjectToFront(project.id);
		}
		void laneStore.updateLane(project.id as ProjectId, laneId as LaneId, { agentState: state }).catch(() => undefined);
		if (project.canonicalProjectPath && (state === 'working' || state === 'attention')) {
			taskStore.confirmTaskDelivered(project.canonicalProjectPath);
		}
	}

	/**
	 * Restituisce le corsie da mantenere montate nel DOM per questo progetto.
	 * Le corsie archiviate vengono escluse, mentre la corsia attiva e' sempre garantita.
	 */
	getMountedLanes(project: Project): Array<AgentLane | LaneRecord> {
		const records = laneStore.lanesFor(project.id as ProjectId);
		const activeRecords: Array<AgentLane | LaneRecord> = records.filter((l) => l.status !== 'archived' && l.status !== 'closed');
		// La bozza resta montata anche quando si guarda un'altra scheda: il testo
		// scritto nel suo composer non si perde (RAM-029).
		const draft = branchDrafts.forProject(project.id)?.lane;
		if (draft && !activeRecords.some((l) => l.laneId === draft.laneId)) activeRecords.push(draft);
		if (activeRecords.length === 0) {
			return [project.lane];
		}
		const hasCurrent = activeRecords.some((l) => l.laneId === project.lane.laneId);
		if (!hasCurrent) {
			return [project.lane, ...activeRecords];
		}
		return activeRecords;
	}

	/**
	 * Salva lo stato istantaneo della corsia attiva del progetto verso laneStore.
	 * `agentState` resta fuori: su `project.lane` convive con lo stato aggregato
	 * del progetto (tutte le corsie), e salvarlo qui lo attribuirebbe alla
	 * corsia uscente. Lo stato proprio di ogni corsia lo scrive gia'
	 * `handleTerminalState`, per corsia.
	 */
	async saveLaneSnapshot(project: Project): Promise<void> {
		if (isDraftLane(project.lane)) return;
		const existing = laneStore.lanesFor(project.id as ProjectId).find(
			(l) => l.laneId === project.lane.laneId
		);
		if (existing) {
			// PERF-020: un cambio corsia senza modifiche a tab e superficie non
			// deve toccare il record ne' riscrivere lanes.json.
			const openFiles = project.lane.openFiles;
			const sameFiles = existing.openFiles.length === openFiles.length
				&& existing.openFiles.every((file, index) => file === openFiles[index]);
			if (sameFiles && existing.activeFile === project.lane.activeFile && existing.surface === project.lane.surface) {
				return;
			}
			await laneStore.updateLane(project.id as ProjectId, project.lane.laneId, {
				openFiles: [...openFiles],
				activeFile: project.lane.activeFile,
				surface: project.lane.surface
			});
		} else {
			const session = sessionRegistry.getLaneSession(project.id, project.lane.laneId);
			const record = laneRecordFromAgentLane({
				...project.lane,
				agentState: session?.agentState ?? 'idle'
			});
			await laneStore.upsertLane(record);
		}
	}

	/**
	 * Esegue lo switch atomico dell'intero workspace da una corsia all'altra.
	 * Invarianti del Gate R27 / PLAN W08:
	 * 1. Snapshot immediato e salvataggio di openFiles, activeFile, surface ed agentState della corsia uscente.
	 * 2. Risoluzione coerente del record della corsia target da laneStore.
	 * 3. Assegnazione atomica della nuova corsia su projectStore.
	 * 4. Tutte le superfici (FileTree, GitPanel, Editor/Monaco, Terminali e Chat) si riorientano sincronizzate
	 *    nel medesimo tick reattivo senza layout shift ne' distruzione di processi.
	 */
	async switchLane(projectId: ProjectId, targetLaneId: LaneId): Promise<void> {
		const project = projectStore.projects.find((p) => p.id === projectId);
		if (!project) return;
		if (project.lane.laneId === targetLaneId) return;

		// 1. Lo snapshot della corsia uscente si cattura adesso (gli argomenti si
		//    valutano subito), ma la scrittura di lanes.json non deve ritardare il
		//    cambio: le superfici si riorientano nello stesso tick del clic.
		void this.saveLaneSnapshot(project).catch(() => undefined);

		// 2. Risolvi il record della corsia target
		const projectLanes = laneStore.lanesFor(projectId);
		let targetLane: AgentLane | LaneRecord | undefined = projectLanes.find(
			(l) => l.laneId === targetLaneId && l.status !== 'archived' && l.status !== 'closed'
		);
		targetLane ??= branchDrafts.get(projectId, targetLaneId)?.lane;
		if (!targetLane && targetLaneId === MAIN_LANE_ID) {
			targetLane = createMainLane(
				projectId,
				project.canonicalProjectPath,
				project.lane.surface
			);
		}

		if (!targetLane) return;
		trackUsage('lane_switch');

		if (targetLane.agentState === 'finished') {
			targetLane.agentState = 'idle';
			void laneStore.updateLane(projectId, targetLaneId, { agentState: 'idle' }).catch(() => undefined);
		}

		// 3. Riorienta atomicamente il progetto alla nuova corsia
		projectStore.setProjectLane(projectId, targetLane);
	}

	/**
	 * Navigazione ciclica tra corsie attive (es. Ctrl+Alt+Freccia).
	 */
	async cycleLane(projectId: ProjectId, direction: 'next' | 'prev'): Promise<void> {
		const project = projectStore.projects.find((p) => p.id === projectId);
		if (!project || project.external) return;

		const projectLanes = laneStore.lanesFor(projectId).filter((l) => l.status !== 'archived' && l.status !== 'closed');
		if (projectLanes.length <= 1) return;

		const main =
			projectLanes.find((l) => l.laneId === MAIN_LANE_ID) ??
			createMainLane(projectId, project.canonicalProjectPath, project.lane.surface);
		const secondary = projectLanes.filter((l) => l.laneId !== MAIN_LANE_ID);
		const all = [main, ...secondary];

		const currentIdx = all.findIndex((l) => l.laneId === project.lane.laneId);
		const delta = direction === 'next' ? 1 : -1;
		const nextIdx = (currentIdx + delta + all.length) % all.length;
		const target = all[nextIdx];

		await this.switchLane(projectId, target.laneId);
	}

	/**
	 * Record della corsia `Principale`: e' il bersaglio predefinito della coda,
	 * anche quando l'utente sta guardando una corsia secondaria.
	 */
	mainLaneRecord(project: Project): AgentLane | LaneRecord {
		const stored = laneStore
			.lanesFor(project.id as ProjectId)
			.find((lane) => lane.laneId === MAIN_LANE_ID);
		if (stored) return stored;
		if (project.lane.laneId === MAIN_LANE_ID) return project.lane;
		return createMainLane(
			project.id as ProjectId,
			project.canonicalProjectPath,
			project.lane.surface
		);
	}

	laneRecord(project: Project, targetLaneId: string): AgentLane | LaneRecord | undefined {
		if (targetLaneId === MAIN_LANE_ID) return this.mainLaneRecord(project);
		return laneStore
			.lanesFor(project.id as ProjectId)
			.find((lane) => lane.laneId === targetLaneId);
	}

	/** Superficie della corsia: quella attiva vive su `projectStore`, aggiornata in tempo reale. */
	laneSurface(project: Project, laneId: string): AgentSurface | undefined {
		if (project.lane.laneId === laneId) return project.lane.surface;
		return this.laneRecord(project, laneId)?.surface;
	}

	/**
	 * Stato proprio di una corsia: e' l'unica lettura per barra di stato,
	 * badge delle corsie e routing della coda.
	 *
	 * `project.lane.agentState` non va letto qui: e' l'aggregato di tutte le
	 * corsie del progetto e serve alla tessera nella barra progetti. Usato come
	 * stato della corsia attiva, un worktree al lavoro faceva risultare
	 * "in esecuzione" una `Principale` ferma, e la coda proponeva di aprire
	 * un'altra corsia.
	 */
	laneAgentState(project: Project, laneId: string): AgentState {
		const key = this.runtimeKey(project.id, laneId);
		const session = sessionRegistry.getLaneSession(project.id, laneId);
		// Corsia di un'altra macchina: lo stato vivo lo dice il suo riepilogo.
		const hosted = projectStore.remoteLaneStates[project.id]?.find((summary) => summary.laneId === laneId);
		// Una domanda viene prima di tutto (ASK-035): il run che aspetta la
		// risposta e' ancora vivo, e «lavora» la nasconderebbe. A turno chiuso
		// una chat agganciata qui sa da se' se resta qualcosa da decidere.
		if (
			session?.pendingUi ||
			linkStore.laneQuestionRemotely(String(project.id), laneId) ||
			(hosted?.attention && (!session?.isAttached || session.isStreaming || session.settle.running))
		) return 'attention';
		// Copre la finestra fra la spedizione di un task e il primo evento
		// dell'agente, quando la sessione non trasmette ancora.
		if (this.terminalBusy[key] === true) return 'working';
		// Una sessione aperta da un'altra macchina vive nel backend, non in
		// `sessionRegistry` di questa finestra: senza questo la corsia
		// sembrerebbe ferma mentre l'agente lavora per il peer, e la coda
		// potrebbe avviare un secondo lavoro sopra il primo (R-MI-18).
		if (linkStore.laneWorkingRemotely(String(project.id), laneId)) return 'working';
		if (this.laneSurface(project, laneId) === 'gui') {
			// Chat non aperta in questa finestra: senza il riepilogo dell'altra
			// macchina il ramo sembrerebbe fermo mentre l'agente lavora.
			if (hosted && !session?.isAttached) return hosted.agentState;
			if (!session) return 'unknown';
			// Una chat sospesa (PERF-026) non ha processo vivo: per la corsia e'
			// ferma, non in errore ne' con un esito da leggere.
			if (session.sleeping) return 'idle';
			// Il run vivo (fra un giro di tool e l'altro `isStreaming` e' spento)
			// e il prompt appena ammesso contano come lavoro: senza, la coda
			// vedeva `Principale` libera nelle pause del run.
			if (session.isStreaming || session.isCompacting || session.settle.running || session.awaitingRun) return 'working';
			// Fra due giri di un /loop omp e' fermo per un attimo: la corsia resta al lavoro.
			if (session.loop && session.loop.status !== 'paused' && session.loopActive) return 'working';
			// Lo stesso risultato resta da leggere su Studio e su tutti i client
			// remoti finche' una superficie visibile ne mostra davvero la risposta.
			if (
				session.agentState === 'idle' &&
				!session.backgroundPending &&
				sessionCompletions.get(session.sessionId)?.seen === false
			) {
				return 'finished';
			}
			return session.agentState;
		}
		if (this.terminalMeta[key]?.inputPending === true) return 'attention';
		// Il record persistito lo scrive `handleTerminalState`, corsia per
		// corsia. Senza record (progetto mai passato dalle corsie) l'aggregato
		// coincide con l'unica corsia esistente.
		const stored = laneStore
			.lanesFor(project.id as ProjectId)
			.find((lane) => lane.laneId === laneId);
		if (stored) return stored.agentState;
		return project.lane.laneId === laneId ? project.lane.agentState : 'unknown';
	}

	/**
	 * Una corsia e' occupata quando il suo agente sta lavorando o il processo
	 * aspetta davvero qualcosa: una domanda del tool `ask`, un blocco di quota,
	 * un testo a meta' nel terminale. Una domanda dedotta a fine turno (un
	 * consiglio, i suggerimenti di risposta) non occupa nulla: omp e' libero e
	 * il task puo' partire in questa corsia.
	 */
	laneBusy(project: Project, lane: AgentLane | LaneRecord): boolean {
		// Il lavoro guidato da un'altra macchina occupa la corsia anche se
		// questa finestra non ha il processo (R-MI-18): senza, la coda
		// avvierebbe un secondo lavoro sopra quello del peer. Una sua vista
		// aperta e ferma invece non occupa nulla.
		if (linkStore.laneBusyRemotely(String(project.id), lane.laneId)) return true;
		// Un /loop attivo, anche in pausa, tiene la corsia: la coda va altrove.
		if (sessionRegistry.getLaneSession(project.id, lane.laneId)?.loopActive) return true;
		const state = this.laneAgentState(project, lane.laneId);
		if (state === 'working') return true;
		// Obiettivo attivo o in definizione: fra un tentativo e l'altro l'agente
		// risulta fermo, ma omp sta per ripartire da solo (o l'intervista occupa
		// il composer). Per la coda la corsia e' occupata.
		if (sessionRegistry.getLaneSession(project.id, lane.laneId)?.goalHoldsSession) return true;
		if (state !== 'attention') return false;
		if (this.laneSurface(project, lane.laneId) !== 'gui') return true;
		const session = sessionRegistry.getLaneSession(project.id, lane.laneId);
		const quota = session?.blockedQuotaState;
		return Boolean(session?.pendingUi) || Boolean(quota && !quota.dismissed);
	}

	/** Per un avvio esplicito conta il lavoro, non l'apertura della superficie. */
	private laneHasActiveWork(project: Project, laneId: string): boolean {
		const key = this.runtimeKey(project.id, laneId);
		if (this.terminalBusy[key] === true || linkStore.laneWorkingRemotely(String(project.id), laneId)) return true;
		if (this.laneSurface(project, laneId) !== 'gui') {
			// Senza un terminale montato, lo stato del record non prova che ci
			// sia un processo al lavoro (per esempio al primo cambio progetto).
			if (!this.terminalSessions.has(key)) return false;
			const state = this.laneAgentState(project, laneId);
			const terminal = this.terminalMeta[key];
			return state === 'working' || state === 'attention'
				|| terminal?.awaitingStart === true || terminal?.progressActive === true;
		}
		const session = sessionRegistry.getLaneSession(project.id, laneId);
		if (!session) return false;
		if (session.isCompacting || session.hasPendingStartupPrompts) return true;
		const snapshot = session.automationSnapshot;
		return snapshot.streaming || snapshot.runActive === true || snapshot.awaitingRun === true
			|| snapshot.blockingQuestion !== null || snapshot.quotaBlock !== null
			|| snapshot.loopActive === true || snapshot.goalHold === true || snapshot.retrying === true
			|| snapshot.backgroundWork === true || snapshot.nativeQueue === true || snapshot.subagentsRunning === true;
	}

	/**
	 * Corsia ferma senza un agente al lavoro, con il motivo da mostrare: la
	 * quota esaurita (titolo della sessione) o, nel terminale, un testo che
	 * l'utente sta scrivendo. Il routing automatico la riporta invece di
	 * aprire un worktree: con la quota finirebbe sulla stessa quota, col
	 * terminale aggirerebbe la persona che sta usando la Principale (R-AGA-24,
	 * D-R2).
	 */
	private laneBlockedBy(project: Project, laneId: string): string | null {
		const surface = this.laneSurface(project, laneId);
		if (surface === 'terminal') {
			const terminal = this.terminalMeta[this.runtimeKey(project.id, laneId)];
			const agentAtWork = terminal?.awaitingStart === true || terminal?.progressActive === true
				|| this.laneAgentState(project, laneId) === 'working';
			return terminal?.inputPending === true && !agentAtWork
				? m.ui__page_completa_il_testo_nel_terminale_a985()
				: null;
		}
		if (surface !== 'gui') return null;
		const snapshot = sessionRegistry.getLaneSession(project.id, laneId)?.automationSnapshot;
		if (!snapshot?.quotaBlock || snapshot.streaming || snapshot.runActive) return null;
		return snapshot.quotaBlock;
	}

	/**
	 * Fotografia delle corsie per il routing della coda (PLAN W09): include
	 * sempre `Principale`, anche quando il registro non la conosce ancora.
	 * L'auto-avvio aspetta anche una domanda remota, un messaggio appena partito
	 * e i secondi dopo la fine di un turno remoto (R-MI-18), non una vista ferma.
	 */
	laneDispatchSnapshots(project: Project, mode: 'manual' | 'auto' = 'auto'): LaneDispatchSnapshot[] {
		const stored = laneStore.lanesFor(project.id as ProjectId);
		const lanes: Array<AgentLane | LaneRecord> = stored.some(
			(lane) => lane.laneId === MAIN_LANE_ID
		)
			? [...stored]
			: [this.mainLaneRecord(project), ...stored];
		return lanes
			.filter((lane) => lane.kind !== 'lab')
			.map((lane) => {
			const session = sessionRegistry.getLaneSession(project.id, lane.laneId);
			const key = this.runtimeKey(project.id, lane.laneId);
			// Una consegna gia' decisa per la Principale la occupa da subito,
			// prima ancora che la sessione risulti al lavoro.
			const reserved = lane.laneId === MAIN_LANE_ID &&
				(mainLaneReservations.isReserved(String(project.id)) || this.unionHolds.has(String(project.id)));
			return {
				laneId: lane.laneId,
				title: lane.title,
				origin: lane.origin,
				status: lane.status,
				busy: reserved || (mode === 'manual' ? this.laneHasActiveWork(project, lane.laneId) : this.laneBusy(project, lane)),
				blockedBy: reserved ? null : this.laneBlockedBy(project, lane.laneId),
				liveProcess: (Boolean(session?.sessionId) && session?.sleeping !== true) || this.terminalSessions.has(key),
				model: session?.model ? { provider: session.model.provider, id: session.model.id } : null
			};
		});
	}

	/**
	 * Creazione coordinata di una nuova corsia secondaria isolata. Subito dopo
	 * la creazione del worktree Studio vi copia i file locali gia' autorizzati
	 * nel profilo di progetto (PLAN W10): senza consenso registrato non viene
	 * copiato nulla.
	 */
	async createNewLane(
		project: Project,
		options: {
			origin?: LaneOrigin;
			surface?: AgentSurface;
			title?: string;
			activate?: boolean;
		} = {}
	): Promise<LaneRecord> {
		// Corsia di un progetto remoto: la crea la macchina che lo possiede,
		// con il suo profilo dei file locali (R-MI-06).
		if (projectStore.isRemote(project)) {
			return await requestRemoteLane(project, {
				op: 'create', title: options.title, origin: options.origin, surface: options.surface
			}, options.activate !== false);
		}
		// Salva lo stato dei file della corsia attiva prima della creazione
		await this.saveLaneSnapshot(project).catch(() => undefined);

		const record = await laneStore.createNewLane(project, options);
		try {
			const outcomes = await applyProfileToLane(project, record);
			const rejected = outcomes.filter((outcome) => outcome.status === 'rejected');
			if (rejected.length > 0) {
				console.warn('File locali non copiati nella corsia:', rejected);
			}
		} catch (error) {
			// La corsia resta valida: l'utente puo' ripetere la copia dal profilo.
			console.error('Copia dei file locali nella corsia fallita:', error);
		}
		return record;
	}
	openBranchLane(
		project: Project,
		options: {
			branch: string;
			kind: 'local' | 'remote';
			surface?: AgentSurface;
			origin?: LaneOrigin;
			activate?: boolean;
		}
	): Promise<LaneRecord> {
		// Il nome locale unisce il clic (`feature/x`) e il ramo remoto
		// (`upstream/feature/x`): e' la stessa cartella e la stessa corsia.
		const key = `${project.id}\u0000${localBranchName(options.branch, options.kind)}`;
		return this.enqueueBranchOpen(key, () => this.openBranchLaneNow(project, options));
	}

	private async openBranchLaneNow(
		project: Project,
		options: {
			branch: string;
			kind: 'local' | 'remote';
			surface?: AgentSurface;
			origin?: LaneOrigin;
			activate?: boolean;
		}
	): Promise<LaneRecord> {
		if (projectStore.isRemote(project)) {
			return await requestRemoteLane(project, {
				op: 'open_branch', branch: options.branch, branchKind: options.kind, origin: options.origin, surface: options.surface
			}, options.activate !== false);
		}
		await this.saveLaneSnapshot(project).catch(() => undefined);
		// Un ramo gia' aperto o chiuso viene riusato dallo store: copiare di
		// nuovo l'allowlist sopra i file esistenti cambierebbe il lavoro locale.
		const reused = Boolean(
			laneStore.laneForBranch(project.id as ProjectId, options.branch, options.kind)
		);
		const record = await laneStore.openBranchLane(project, options);
		if (reused) return record;
		try {
			const outcomes = await applyProfileToLane(project, record);
			const rejected = outcomes.filter((outcome) => outcome.status === 'rejected');
			if (rejected.length > 0) {
				console.warn('File locali non copiati nella corsia adottata:', rejected);
			}
		} catch (error) {
			console.error('Copia dei file locali nella corsia adottata fallita:', error);
		}
		return record;
	}

	/**
	 * Clic su una pill (RAM-004): riusa la collocazione se esiste, altrimenti
	 * checkout nella copia principale se sicuro, altrimenti worktree.
	 *
	 * Le guardie della UI sono solo un filtro rapido: il backend ricontrolla
	 * dirty, processi, operazione in corso e checkout altrove. Un errore
	 * tipizzato di quelle famiglie fa scattare il fallback, non un errore rosso.
	 */
	openBranch(
		project: Project,
		branch: string,
		options: { forceWorktree?: boolean; primaryBranch?: string | null } = {}
	): Promise<BranchOpenOutcome> {
		const name = branch.trim();
		const token = name ? this.nextOpenGeneration(String(project.id)) : 0;
		return this.enqueueBranchOpen(`${project.id}\u0000${name}`, () =>
			this.openBranchOnce(project, name, options, token)
		);
	}

	private async openBranchOnce(
		project: Project,
		branch: string,
		options: { forceWorktree?: boolean; primaryBranch?: string | null } = {},
		token: number
	): Promise<BranchOpenOutcome> {
		const name = branch.trim();
		if (!name) return { kind: 'noop', laneId: null, reason: null };
		// Un'altra apertura piu' recente sullo stesso progetto ha gia' vinto.
		if (!this.isOpenCurrent(String(project.id), token)) {
			return { kind: 'noop', laneId: null, reason: null };
		}
		// Il ramo davvero in checkout nella copia principale ha la precedenza
		// sui nomi persistiti: dopo un `git switch -c` da terminale il record
		// della corsia main e' vecchio e non deve dirottare il clic.
		const primary = branchStore.overviewFor(project)?.primaryBranch ?? options.primaryBranch ?? null;
		if (primary === name) {
			await this.switchLane(project.id as ProjectId, MAIN_LANE_ID);
			void laneStore.touchBranch(project.id as ProjectId, name).catch(() => undefined);
			return { kind: 'primary', laneId: MAIN_LANE_ID, reason: null };
		}

		const projectLanes = laneStore.lanesFor(project.id as ProjectId);
		const existing = projectLanes.find(
			(lane) =>
				lane.kind === 'git' &&
				lane.status !== 'archived' &&
				gitLaneServesBranch(lane, name, primary)
		);
		if (existing) {
			if (existing.status === 'closed') {
				// Riusa la cartella o la ricrea dal ramo: nessun file perso.
				await laneStore.reopenLane(project, existing.laneId);
				if (!this.isOpenCurrent(String(project.id), token)) {
					return { kind: 'noop', laneId: null, reason: null };
				}
			}
			await this.switchLane(project.id as ProjectId, existing.laneId);
			void laneStore.touchBranch(project.id as ProjectId, name).catch(() => undefined);
			return {
				kind: existing.laneId === MAIN_LANE_ID ? 'primary' : 'worktree',
				laneId: existing.laneId,
				reason: null
			};
		}

		const blocked = options.forceWorktree ? 'requested' : this.primaryCheckoutReason(project);
		if (!blocked && project.canonicalProjectPath) {
			this.checkoutInFlight.add(String(project.id));
			try {
				await gitApiFor((project.machineId ?? LOCAL_MACHINE) as MachineId).switchBranch(project.canonicalProjectPath, name);
				// Il checkout e' avvenuto, ma se nel frattempo l'utente ha
				// aperto un altro ramo la vista resta sull'ultima richiesta.
				if (!this.isOpenCurrent(String(project.id), token)) {
					return { kind: 'noop', laneId: null, reason: null };
				}
				await this.switchLane(project.id as ProjectId, MAIN_LANE_ID);
				void laneStore.touchBranch(project.id as ProjectId, name).catch(() => undefined);
				void branchStore.refresh(project, true);
				return { kind: 'primary', laneId: MAIN_LANE_ID, reason: null };
			} catch (error) {
				if (!isGitOpError(error) || !PRIMARY_FALLBACK_CODES[error.code]) throw error;
				if (!this.isOpenCurrent(String(project.id), token)) {
					return { kind: 'noop', laneId: null, reason: null };
				}
				return await this.materializeBranch(project, name, error.code as BranchOpenReason, token);
			} finally {
				this.checkoutInFlight.delete(String(project.id));
			}
		}
		if (!this.isOpenCurrent(String(project.id), token)) {
			return { kind: 'noop', laneId: null, reason: null };
		}
		return await this.materializeBranch(project, name, blocked as BranchOpenReason, token);
	}

	private async materializeBranch(
		project: Project,
		branch: string,
		reason: BranchOpenReason,
		token: number
	): Promise<BranchOpenOutcome> {
		if (!this.isOpenCurrent(String(project.id), token)) {
			return { kind: 'noop', laneId: null, reason: null };
		}
		// Gia' dentro la coda di questo ramo: la versione pubblica attenderebbe
		// se stessa. L'attivazione si fa dopo il controllo di generazione,
		// cosi' una richiesta superata non porta la vista sul ramo vecchio.
		const record = await this.openBranchLaneNow(project, { branch, kind: 'local', activate: false });
		if (!this.isOpenCurrent(String(project.id), token)) {
			return { kind: 'noop', laneId: null, reason: null };
		}
		await this.switchLane(project.id as ProjectId, record.laneId as LaneId);
		void laneStore.touchBranch(project.id as ProjectId, branch).catch(() => undefined);
		void branchStore.refresh(project, true);
		return { kind: 'worktree', laneId: record.laneId, reason };
	}

	/**
	 * Guardie della copia principale che la finestra puo' vedere. Quello che
	 * non vede (processi, dev server, lock di Git) lo ricontrolla il backend.
	 */
	private primaryCheckoutReason(project: Project): BranchOpenReason | null {
		if (this.checkoutInFlight.has(String(project.id))) return 'sync';
		if (linkStore.laneBusyRemotely(String(project.id), MAIN_LANE_ID)) return 'agent';
		const session = sessionRegistry.getLaneSession(project.id, MAIN_LANE_ID);
		if (
			session &&
			(session.isStreaming ||
				session.isCompacting ||
				session.settle.running ||
				session.awaitingRun ||
				session.hasPendingStartupPrompts ||
				session.loopActive)
		) {
			return 'agent';
		}
		return null;
	}

	/**
	 * «Porta nella copia principale»: chiude il worktree se pulito, poi fa il
	 * checkout. Non forza nulla; se il worktree ha processi o file sporchi
	 * l'azione resta ferma e lo dice.
	 */
	async bringBranchToPrimary(project: Project, branch: string): Promise<boolean> {
		if (!project.canonicalProjectPath) return false;
		// Le stesse guardie del clic: mai archiviare il worktree per poi
		// sbattere contro un agente in streaming o una copia sporca.
		const blocked = this.primaryCheckoutReason(project);
		const snapshot = gitStateStore.snapshotFor(
			project.canonicalProjectPath,
			(project.machineId ?? LOCAL_MACHINE) as MachineId
		);
		if (blocked || snapshot?.hasUncommitted) {
			noticeDeck.show({ tone: 'error', text: m.branch_notice_bring_blocked(), duration: NOTICE_MS.read });
			return false;
		}
		const lane = laneStore.laneForBranch(project.id as ProjectId, branch, 'local');
		let archived = false;
		if (lane) {
			const outcome = await this.archiveLane(project.id as ProjectId, lane.laneId, 'rejected');
			if (outcome.kind !== 'archived') {
				noticeDeck.show({ tone: 'error', text: m.branch_notice_bring_blocked(), duration: NOTICE_MS.read });
				return false;
			}
			archived = true;
		}
		try {
			await gitApiFor((project.machineId ?? LOCAL_MACHINE) as MachineId).switchBranch(project.canonicalProjectPath, branch);
			await this.switchLane(project.id as ProjectId, MAIN_LANE_ID);
			void laneStore.touchBranch(project.id as ProjectId, branch).catch(() => undefined);
			void branchStore.refresh(project, true);
			return true;
		} catch (error) {
			if (archived) {
				// Il checkout e' fallito dopo la rimozione: si riapre il worktree,
				// altrimenti «Porta qui» avrebbe perso la corsia.
				await this
					.openBranchLane(project, { branch, kind: 'local', activate: false })
					.catch(() => undefined);
			}
			noticeDeck.show({ tone: 'error', text: isGitOpError(error) ? error.message : String(error), duration: NOTICE_MS.read });
			return false;
		}
	}

	/** Rinomina del ramo (RAM-006): il nome visibile e' il nome Git. */
	async renameBranch(project: Project, from: string, to: string): Promise<void> {
		const name = to.trim();
		if (!from || !name || from === name || !project.canonicalProjectPath) return;
		await gitApiFor((project.machineId ?? LOCAL_MACHINE) as MachineId).renameBranch(project.canonicalProjectPath, from, name);
		for (const lane of laneStore.lanesFor(project.id as ProjectId)) {
			const patch: { branch?: string; targetBranch?: string } = {};
			if (lane.branch === from) patch.branch = name;
			if (lane.targetBranch === from) patch.targetBranch = name;
			if (patch.branch || patch.targetBranch) {
				await laneStore.updateLane(project.id as ProjectId, lane.laneId, patch);
			}
		}
		if (project.lane.branch === from) project.lane.branch = name;
		if (project.lane.targetBranch === from) project.lane.targetBranch = name;
		await laneStore.moveBranchPref(project.id as ProjectId, from, name);
		await branchStore.refresh(project, true);
	}

	/**
	 * Archiviazione di una corsia secondaria. La vista torna a Principale solo
	 * se la corsia e' stata davvero smontata: con processi vivi o cleanup
	 * bloccato l'utente resta dov'e', con l'esito in mano (PLAN W11).
	 */
	async archiveLane(
		projectId: ProjectId,
		targetLaneId: LaneId,
		reason: LaneArchiveReason = 'integrated',
		options: { stopProcesses?: boolean; discardIgnored?: boolean } = {}
	): Promise<LaneArchiveOutcome> {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (project && projectStore.isRemote(project)) {
			return await archiveRemoteLane(project, {
				op: 'archive',
				laneId: targetLaneId,
				reason,
				stopProcesses: options.stopProcesses,
				...(options.discardIgnored === true ? { discardIgnored: true } : {})
			});
		}
		return await laneStore.archiveLane(projectId, targetLaneId, reason, options);
	}

	/**
	 * Cosa si interromperebbe cambiando superficie: `null` se non c'e' nulla da
	 * perdere. Al primo avvio o su una corsia senza processi il cambio resta
	 * immediato; con una sessione aperta o un processo vivo serve conferma.
	 */
	private liveSurfaceWork(project: Project, laneId: string): SurfaceSwitchWork | null {
		const key = this.runtimeKey(project.id, laneId);
		const surface = project.lane.surface;
		const busy = Boolean(this.terminalBusy[key] || this.laneBusy(project, project.lane));
		if (surface === 'gui') {
			const session = this.getLaneSession(project.id, laneId);
			const open = Boolean(
				session?.isOpen || session?.isOpening || session?.isStreaming || session?.isCompacting
			);
			if (!busy && !open) return null;
			// La riga di attivita' resta anche a turno finito: va nominata solo
			// mentre qualcosa gira davvero, altrimenti la conferma direbbe
			// «lavoro in corso» su una sessione ferma.
			const running = Boolean(
				busy || session?.isStreaming || session?.isCompacting ||
					session?.settle.running || session?.awaitingRun
			);
			return { surface, activity: running ? (session?.activityLine?.text ?? null) : null };
		}
		const meta = this.terminalMeta[key];
		const live = Boolean(
			this.getTerminalSession(key)?.hasProcess ||
				meta?.inputPending || meta?.awaitingStart || meta?.progressActive
		);
		if (!busy && !live) return null;
		return { surface, activity: null };
	}

	/**
	 * Commuta la superficie di input tra 'terminal' e 'gui' per la corsia attiva.
	 *
	 * Con lavoro vivo il cambio non parte: restituisce
	 * `kind: 'needs_confirmation'` con cio' che si interromperebbe, e la testata
	 * apre il popover ancorato allo switch (COM-004). Chi ha gia' deciso —
	 * spostamento della chat, scorciatoia, ripresa dopo un errore — passa
	 * `confirmed: true`.
	 */
	async switchSurface(
		projectId: string,
		target: 'terminal' | 'gui',
		options: { confirmed?: boolean } = {}
	): Promise<SurfaceSwitchOutcome> {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project || project.lane.surface === target) return { kind: 'skipped' };
		if (project.lane.kind === 'lab' && target === 'terminal') {
			// Le corsie Lab sono esclusivamente GUI (contratto §7)
			return { kind: 'skipped' };
		}

		const initialLaneId = project.lane.laneId;
		const initialSurface = project.lane.surface;
		// Un cambio gia' in corso non apre una seconda domanda: lo switch resta
		// fermo finche' il primo non ha finito.
		const key = this.runtimeKey(project.id, initialLaneId);
		if (this.switchingSurface[key]) return { kind: 'skipped' };

		const work = this.liveSurfaceWork(project, initialLaneId);
		if (work && !options.confirmed) return { kind: 'needs_confirmation', work };

		this.switchingSurface[key] = true;
		trackUsage('surface_switch', { detail: target });
		const initialLane = project.lane;
		const initialRpc = this.getLaneSession(project.id, initialLaneId);
		const initialTerminal = this.getTerminalSession(key);
		const initialRpcId = initialRpc?.sessionId;
		const initialTerminalId = initialTerminal?.currentSessionInfo?.sessionId;
		const initialMetaId = this.terminalMeta[key]?.sessionId;

		try {
			// Ri-validazione proprietaria: se fra la richiesta e questo punto il
			// progetto e' stato chiuso, la corsia e' cambiata o la superficie e' gia'
			// quella richiesta, non tocchiamo ne' chiudiamo la nuova sessione.
			const currentProject = projectStore.projects.find((candidate) => candidate.id === projectId);
			if (currentProject !== project || currentProject.lane !== initialLane) return { kind: 'skipped' };
			if (this.getLaneSession(project.id, initialLaneId) !== initialRpc ||
				this.getTerminalSession(key) !== initialTerminal ||
				initialRpc?.sessionId !== initialRpcId ||
				initialTerminal?.currentSessionInfo?.sessionId !== initialTerminalId ||
				this.terminalMeta[key]?.sessionId !== initialMetaId) return { kind: 'skipped' };
			if (currentProject.lane.surface !== initialSurface || currentProject.lane.surface === target) return { kind: 'skipped' };
			if (currentProject.lane.kind === 'lab' && target === 'terminal') {
				return { kind: 'skipped' };
			}

			const currentSessionId =
				this.terminalMeta[key]?.sessionId ??
				this.getLaneSession(currentProject.id, currentProject.lane.laneId)?.sessionId ??
				null;

			if (currentProject.lane.surface === 'gui') {
				const session = this.getLaneSession(currentProject.id, currentProject.lane.laneId);
				if (session) {
					if (session.isStreaming) {
						await session.abort();
					}
					await session.close();
					// Nel terminale l'errore del provider lo mostra la TUI (ripresa con
					// --resume) e il recupero passa da Ctrl+P e /retry: un blocco
					// rimasto aperto qui terrebbe accesi Companion e attenzione della corsia.
					session.dismissBlockedQuota();
				}
			} else {
				await this.getTerminalSession(key)?.release();
			}

			if (!projectStore.projects.includes(project) || project.lane !== initialLane) return { kind: 'skipped' };

			this.updateTerminalMeta(key, { sessionId: currentSessionId });
			// La chat GUI in memoria e' rimasta a prima del terminale: va tolta
			// prima di mostrarla, o durante l'avvio di omp sembrerebbe attuale.
			if (target === 'gui') this.getLaneSession(currentProject.id, initialLaneId)?.clearForHandoff();
			projectStore.setSurface(projectId, target);

			// Aggiorna anche laneStore per persistenza del cambio superficie
			void laneStore
				.updateLane(currentProject.id as ProjectId, initialLaneId, { surface: target })
				.catch(() => undefined);

			if (target === 'gui') {
				const session = this.getOrCreateAgentSession(currentProject, currentProject.lane);
				await session.open(currentSessionId);
			}
			return { kind: 'switched' };
		} catch (error) {
			this.agentErrors[key] = error instanceof Error ? error.message : String(error);
			return { kind: 'skipped' };
		} finally {
			this.switchingSurface[key] = false;
		}
	}
}

export const laneOrchestrator = new LaneOrchestrator();
