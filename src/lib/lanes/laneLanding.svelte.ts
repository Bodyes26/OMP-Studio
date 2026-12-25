// Servizio reattivo per l'integrazione delle corsie in un clic (Lane Landing).
//
// Governa l'intero ciclo di atterraggio (landing) delle corsie:
// 1. Controllo prerequisiti (conferma conflitti pregressi, stato agente principale).
// 2. Chiusura ordinata o esenzione processi chiamante.
// 3. Invocazione del comando Tauri `worktree_land` (squash deterministico in Rust).
// 4. Gestione degli esiti (integrated, already_integrated, conflicts, queued, awaiting_confirm, nothing, error).
// 5. Creazione e aggiornamento delle card reattive nella chat di Studio.
// 6. Coda persistente con ripresa automatica ogni 15s o quando la sessione principale torna libera.
// 7. Annullamento integrazione via `worktree_undo_land`.
// Le richieste del bridge (`lane-bridge://request`) le smista
// `agentLanes.svelte.ts`: qui arriva solo `land()` per `corsia_integra`.

import { invoke } from '#lib/backend/ipc.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import type { ProjectId, LaneId } from '#lib/types/lanes.ts';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import {
	ignoredFilesFromDetail,
	ignoredFilesPreview,
	laneBranchDeleteArgs,
	worktreeErrorMessage
} from './laneCleanup';
import { landingNeedsUserConfirm } from './integrationGate';
import { landRemoteLane } from './remoteLanes';
import { confirmDeleteBranchAfterMerge } from '#lib/git/afterMerge.ts';

export type LandCaller =
	| { kind: 'gui' }
	| { kind: 'agent' | 'terminal'; ownerId: number; callerLaneId: string | null };

export interface LandOptions {
	message?: string;
	caller: LandCaller;
	confirmed?: boolean;
}
export interface ExemptOwner {
	kind: 'agent' | 'terminal';
	ownerId: number;
}


export interface WorktreeErrorPayload {
	code: string;
	message: string;
	detail?: string;
}

export type LandResult =
	| {
			kind: 'integrated';
			commit: string;
			previousTarget: string;
			targetBranch: string;
			laneHead: string;
			files: string[];
			agentText: string;
	  }
	| {
			kind: 'already_integrated';
			commit: string;
			targetBranch: string;
			agentText: string;
	  }
	| {
			kind: 'conflicts';
			files: string[];
			worktreePath: string;
			targetBranch: string;
			agentText: string;
	  }
	| {
			kind: 'queued';
			reason: 'target_overlap' | 'main_busy';
			files: string[];
			agentText: string;
	  }
	| {
			kind: 'awaiting_confirm';
			laneId: string;
			projectId: string;
			agentText: string;
	  }
	| {
			kind: 'nothing';
			targetBranch: string;
			agentText: string;
	  }
	| {
			kind: 'error';
			error: WorktreeErrorPayload;
			agentText: string;
	  };

export interface WorktreeLandOutcomeIntegrated {
	kind: 'integrated';
	commit: string;
	previousTarget: string;
	targetBranch: string;
	laneHead: string;
	files: string[];
}

export interface WorktreeLandOutcomeAlreadyIntegrated {
	kind: 'already_integrated';
	commit: string;
	targetBranch: string;
}

export interface WorktreeLandOutcomeConflicts {
	kind: 'conflicts';
	files: string[];
	worktreePath: string;
	targetBranch: string;
}

export interface WorktreeLandOutcomeQueued {
	kind: 'queued';
	reason: 'target_overlap';
	files: string[];
}

export interface WorktreeLandOutcomeNothing {
	kind: 'nothing';
	targetBranch: string;
}

export type WorktreeLandOutcome =
	| WorktreeLandOutcomeIntegrated
	| WorktreeLandOutcomeAlreadyIntegrated
	| WorktreeLandOutcomeConflicts
	| WorktreeLandOutcomeQueued
	| WorktreeLandOutcomeNothing;

export interface WorktreeUndoLandOutcome {
	targetBranch: string;
	head: string;
	restoredBranch: string;
}

export interface QueuedLaneLanding {
	projectId: string;
	laneId: LaneId;
	message: string;
	reason: 'target_overlap' | 'main_busy';
	files: string[];
	queuedAt: number;
	confirmed?: boolean;
}

export interface LaneLandingRecord {
	id: string; // landingId univoco
	projectId: string;
	laneId: LaneId;
	laneTitle: string;
	targetBranch: string;
	createdAt: number;
	kind:
		| 'integrated'
		| 'already_integrated'
		| 'conflicts'
		| 'queued'
		| 'awaiting_confirm'
		| 'nothing'
		| 'error'
		| 'undone';
	commit?: string;
	previousTarget?: string;
	files?: string[];
	error?: WorktreeErrorPayload;
	isUndoing?: boolean;
	undoError?: string;
	undoDetail?: string;
	restoredBranch?: string;
	message?: string;
	reason?: 'target_overlap' | 'main_busy';
	worktreePath?: string;
}


const QUEUE_STORAGE_KEY = 'omp-studio.laneLandingQueue';

function parseWorktreeError(error: unknown): WorktreeErrorPayload {
	if (typeof error === 'object' && error !== null) {
		const rec = error as Record<string, unknown>;
		if (typeof rec.code === 'string' && typeof rec.message === 'string') {
			return {
				code: rec.code,
				message: rec.message,
				detail: typeof rec.detail === 'string' ? rec.detail : undefined
			};
		}
		if (typeof rec.message === 'string') {
			return {
				code: 'error',
				message: rec.message,
				detail: typeof rec.detail === 'string' ? rec.detail : undefined
			};
		}
	}
	const str = error instanceof Error ? error.message : String(error);
	return { code: 'error', message: str };
}

export class LaneLandingService {
	// Mappa reattiva delle operazioni di landing eseguite, visualizzate nelle card chat.
	records = $state<Record<string, LaneLandingRecord>>({});

	// Coda reattiva delle integrazioni in attesa (target_overlap o main_busy).
	queue = $state<QueuedLaneLanding[]>([]);

	// Insieme di corsie che hanno avuto conflitti e necessitano conferma utente.
	private needsConfirmKeys = $state<string[]>([]);

	private timer: number | null = null;
	private isResuming = false;
	private readonly landing = new Set<string>();
	private initialized = false;

	init(): void {
		if (this.initialized) return;
		this.initialized = true;
		this.loadQueue();
		// A finestra nascosta il giro e' sospeso e riparte al ritorno: era un
		// timer da 15 s sempre acceso (S7-05).
		this.timer = setInterval(() => {
			if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
			void this.processQueue();
		}, 15_000) as unknown as number;
	}

	dispose(): void {
		if (this.timer !== null) {
			clearInterval(this.timer);
			this.timer = null;
		}
		this.initialized = false;
	}

	private isLaneNeedingConfirm(projectId: string, laneId: string): boolean {
		const key = `${projectId}:${laneId}`;
		return this.needsConfirmKeys.includes(key);
	}

	private markLaneNeedsConfirm(projectId: string, laneId: string): void {
		const key = `${projectId}:${laneId}`;
		if (!this.needsConfirmKeys.includes(key)) {
			this.needsConfirmKeys = [...this.needsConfirmKeys, key];
		}
	}

	private clearLaneNeedsConfirm(projectId: string, laneId: string): void {
		const key = `${projectId}:${laneId}`;
		this.needsConfirmKeys = this.needsConfirmKeys.filter((k) => k !== key);
	}

	private loadQueue(): void {
		try {
			if (typeof localStorage === 'undefined') return;
			const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) {
					this.queue = parsed;
				}
			}
		} catch (err) {
			console.warn('[laneLanding] Errore caricamento coda da localStorage:', err);
		}
	}

	private saveQueue(): void {
		try {
			if (typeof localStorage === 'undefined') return;
			localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(this.queue));
		} catch (err) {
			console.warn('[laneLanding] Errore salvataggio coda in localStorage:', err);
		}
	}

	private enqueue(
		item: QueuedLaneLanding,
		laneTitle: string,
		targetBranch: string
	): LandResult {
		const alreadyQueued = this.queue.some(
			(q) => q.projectId === item.projectId && q.laneId === item.laneId
		);
		this.queue = [
			...this.queue.filter((q) => !(q.projectId === item.projectId && q.laneId === item.laneId)),
			item
		];
		this.saveQueue();

		const agentText =
			item.reason === 'main_busy'
				? m.l10n_state_landing_queued_busy()
				: m.l10n_state_landing_queued_local_changes({ files: item.files.join(', ') });

		// La ripresa ritenta ogni 15 s: la card si crea solo al primo accodamento.
		if (!alreadyQueued) {
			this.createCard({
				projectId: item.projectId,
				laneId: item.laneId,
				laneTitle,
				targetBranch,
				kind: 'queued',
				files: item.files,
				reason: item.reason,
				message: item.message
			});
		}

		return {
			kind: 'queued',
			reason: item.reason,
			files: item.files,
			agentText
		};
	}

	removeFromQueue(projectId: string, laneId: string): void {
		const prevLen = this.queue.length;
		this.queue = this.queue.filter(
			(item) => !(item.projectId === projectId && item.laneId === laneId)
		);
		if (this.queue.length !== prevLen) {
			this.saveQueue();
		}
	}

	/**
	 * Riprende l'elaborazione della coda se ci sono elementi in attesa.
	 */
	async processQueue(): Promise<void> {
		if (this.isResuming || this.queue.length === 0) return;
		this.isResuming = true;
		try {
			const items = [...this.queue];
			for (const item of items) {
				const project = projectStore.projects.find((p) => p.id === item.projectId);
				if (!project) continue;

				// Agente principale o della corsia al lavoro: si ritenta al giro dopo.
				if (this.isMainAgentBusy(project)) continue;
				if (sessionRegistry.getLaneSession(project.id, item.laneId)?.isStreaming) continue;

				const result = await this.land(project, item.laneId, {
					message: item.message,
					caller: { kind: 'gui' },
					confirmed: item.confirmed ?? true
				});

				// Rimuovi dalla coda su qualunque esito diverso da queued
				if (result.kind !== 'queued') {
					this.removeFromQueue(item.projectId, item.laneId);
				}
			}
		} finally {
			this.isResuming = false;
		}
	}

	/**
	 * Verifica se la sessione principale del progetto e' in streaming o lavora.
	 */
	isMainAgentBusy(project: Project): boolean {
		const mainSession = sessionRegistry.getMainSession(project.id);
		if (mainSession?.isStreaming) return true;
		const terminalWorking = laneOrchestrator.laneAgentState(project, 'main') === 'working';
		return terminalWorking;
	}

	/**
	 * Cerca la sessione target (GUI) a cui recapitare la card di chat.
	 * Destinazione: sessione GUI principale del progetto se esiste, altrimenti
	 * la sessione GUI attiva del progetto; se nessuna, null.
	 */
	private findTargetSession(projectId: string): AgentSession | null {
		const mainSession = sessionRegistry.getMainSession(projectId);
		if (mainSession) return mainSession as AgentSession;

		const project = projectStore.projects.find((p) => p.id === projectId);
		if (project?.lane.laneId) {
			const laneSession = sessionRegistry.getLaneSession(projectId, project.lane.laneId);
			if (laneSession) return laneSession as AgentSession;
		}

		const all = sessionRegistry.getAllSessions();
		const fallback = all.find((s) => s.projectKey === projectId);
		return (fallback as AgentSession) ?? null;
	}

	/**
	 * Crea un record reattivo e aggiunge la card al transcript della chat target.
	 */
	private createCard(params: {
		projectId: string;
		laneId: LaneId;
		laneTitle: string;
		targetBranch: string;
		kind: LaneLandingRecord['kind'];
		commit?: string;
		previousTarget?: string;
		files?: string[];
		error?: WorktreeErrorPayload;
		reason?: 'target_overlap' | 'main_busy';
		message?: string;
		worktreePath?: string;
	}): string {
		const landingId = crypto.randomUUID();
		const record: LaneLandingRecord = {
			id: landingId,
			projectId: params.projectId,
			laneId: params.laneId,
			laneTitle: params.laneTitle,
			targetBranch: params.targetBranch,
			createdAt: Date.now(),
			kind: params.kind,
			commit: params.commit,
			previousTarget: params.previousTarget,
			files: params.files,
			error: params.error,
			reason: params.reason,
			message: params.message,
			worktreePath: params.worktreePath
		};

		this.records[landingId] = record;

		const session = this.findTargetSession(params.projectId);
		if (session && typeof session.pushLaneLanding === 'function') {
			session.pushLaneLanding(landingId);
		}

		return landingId;
	}

	/**
	 * Pipeline di atterraggio (land) in un clic.
	 */
	async land(project: Project, laneId: LaneId, opts: LandOptions): Promise<LandResult> {
		const key = `${project.id}\0${laneId}`;
		if (this.landing.has(key)) {
			const message = m.lanereview_integrating();
			return { kind: 'error', error: { code: 'integrating', message }, agentText: message };
		}
		this.landing.add(key);
		try {
			return await this.landOnce(project, laneId, opts);
		} finally {
			this.landing.delete(key);
		}
	}

	private async landOnce(project: Project, laneId: LaneId, opts: LandOptions): Promise<LandResult> {
		if (projectStore.isRemote(project)) {
			try {
				return await landRemoteLane(project, {
					op: 'land', laneId, message: opts.message, interactive: opts.caller.kind === 'gui', confirmed: opts.confirmed
				});
			} catch (error) {
				const parsed = parseWorktreeError(error);
				return { kind: 'error', error: parsed, agentText: parsed.message };
			}
		}
		const lane = laneStore
			.lanesFor(project.id as ProjectId)
			.find((candidate) => candidate.laneId === laneId);

		if (!lane?.workspacePath || lane.kind === 'lab' || laneId === 'main' ||
			lane.status === 'closed' || lane.status === 'archived') {
			const errPayload: WorktreeErrorPayload = {
				code: 'lane_not_supported',
				message:
					lane?.kind === 'lab' ? m.lane_landing_lab_unsupported() : m.lane_landing_lane_missing()
			};
			return {
				kind: 'error',
				error: errPayload,
				agentText: errPayload.message
			};
		}

		const targetBranch = lane.targetBranch ?? 'main';
		const commitMessage = (opts.message?.trim() || lane.title).trim() || `Merge lane ${laneId}`;

		// 1. Controllo conferma conflitti pregressi. Il Set vive solo in memoria:
		//    lo stato 'conflict' persistito mantiene l'obbligo anche dopo un riavvio.
		const needsConfirm = landingNeedsUserConfirm(
			this.isLaneNeedingConfirm(project.id, laneId),
			lane.status
		);
		if (needsConfirm && !opts.confirmed && opts.caller.kind !== 'gui') {
			this.createCard({
				projectId: project.id,
				laneId,
				laneTitle: lane.title,
				targetBranch,
				kind: 'awaiting_confirm',
				message: commitMessage
			});

			return {
				kind: 'awaiting_confirm',
				laneId,
				projectId: project.id,
				agentText: m.l10n_state_landing_awaiting_confirm()
			};
		}

		// 2. Controllo agente principale occupato
		const isCallerMain =
			opts.caller.kind !== 'gui' && opts.caller.callerLaneId === 'main';
		if (!isCallerMain && this.isMainAgentBusy(project)) {
			return this.enqueue(
				{
					projectId: project.id,
					laneId,
					message: commitMessage,
					reason: 'main_busy',
					files: [],
					queuedAt: Date.now(),
					confirmed: opts.confirmed
				},
				lane.title,
				targetBranch
			);
		}

		// Anche quando integra il coordinatore, l'RPC inattivo del figlio
		// occupa la cartella. Solo chi integra se stesso deve restare vivo.
		let exemptOwners: ExemptOwner[] | undefined;
		if (opts.caller.kind === 'gui' || opts.caller.callerLaneId !== laneId) {
			const laneSession = sessionRegistry.getLaneSession(project.id, laneId);
			if (laneSession) {
				if (laneSession.isStreaming) {
					const errPayload: WorktreeErrorPayload = {
						code: 'agent_busy',
						message: m.lane_landing_agent_busy()
					};
					return {
						kind: 'error',
						error: errPayload,
						agentText: errPayload.message
					};
				}
				try {
					await sessionRegistry.disposeSession(laneSession);
				} catch (error) {
					const parsed = parseWorktreeError(error);
					return { kind: 'error', error: parsed, agentText: parsed.message };
				}
			}
		} else {
			exemptOwners = [{ kind: opts.caller.kind, ownerId: opts.caller.ownerId }];
		}
		// 4. Invocazione del comando Tauri `worktree_land`
		const previousStatus = lane.status;
		if (previousStatus !== 'integrating') {
			await laneStore
				.updateLane(project.id as ProjectId, laneId, { status: 'integrating' })
				.catch(() => undefined);
		}

		let outcome: WorktreeLandOutcome;
		try {
			outcome = await invoke<WorktreeLandOutcome>('worktree_land', {
				args: {
					projectPath: project.canonicalProjectPath,
					worktreePath: lane.workspacePath,
					laneId,
					targetBranch: lane.targetBranch ?? null,
					message: commitMessage,
					exemptOwners
				}
			}, { machine: project.machineId });
		} catch (error) {
			const parsed = parseWorktreeError(error);
			if (previousStatus !== 'integrating') {
				const revertStatus = previousStatus === 'conflict' ? 'conflict' : 'review_ready';
				await laneStore
					.updateLane(project.id as ProjectId, laneId, { status: revertStatus })
					.catch(() => undefined);
			}

			this.createCard({
				projectId: project.id,
				laneId,
				laneTitle: lane.title,
				targetBranch,
				kind: 'error',
				error: parsed
			});

			return {
				kind: 'error',
				error: parsed,
				agentText: parsed.detail
					? m.l10n_state_landing_error_detail({ message: parsed.message, detail: parsed.detail })
					: m.l10n_state_landing_error({ error: parsed.message })
			};
		}

		// 5. Gestione degli esiti
		if (outcome.kind === 'integrated') {
			this.clearLaneNeedsConfirm(project.id, laneId);
			this.removeFromQueue(project.id, laneId);

			const isCallerOwnLane =
				opts.caller.kind !== 'gui' && opts.caller.callerLaneId === laneId;
			this.schedulePostLandCleanup(project, laneId, isCallerOwnLane, outcome.laneHead);

			this.createCard({
				projectId: project.id,
				laneId,
				laneTitle: lane.title,
				targetBranch: outcome.targetBranch,
				kind: 'integrated',
				commit: outcome.commit,
				previousTarget: outcome.previousTarget,
				files: outcome.files
			});

			const shortCommit = outcome.commit.slice(0, 7);
			const agentText = m.l10n_state_landing_integrated({
				branch: outcome.targetBranch,
				commit: shortCommit,
				count: outcome.files.length
			});

			return {
				kind: 'integrated',
				commit: outcome.commit,
				previousTarget: outcome.previousTarget,
				targetBranch: outcome.targetBranch,
				laneHead: outcome.laneHead,
				files: outcome.files,
				agentText
			};
		}

		if (outcome.kind === 'already_integrated') {
			this.clearLaneNeedsConfirm(project.id, laneId);
			this.removeFromQueue(project.id, laneId);

			const isCallerOwnLane =
				opts.caller.kind !== 'gui' && opts.caller.callerLaneId === laneId;
			this.schedulePostLandCleanup(project, laneId, isCallerOwnLane);

			this.createCard({
				projectId: project.id,
				laneId,
				laneTitle: lane.title,
				targetBranch: outcome.targetBranch,
				kind: 'already_integrated',
				commit: outcome.commit
			});

			const shortCommit = outcome.commit.slice(0, 7);
			const agentText = m.l10n_state_landing_already({
				branch: outcome.targetBranch,
				commit: shortCommit
			});

			return {
				kind: 'already_integrated',
				commit: outcome.commit,
				targetBranch: outcome.targetBranch,
				agentText
			};
		}

		if (outcome.kind === 'conflicts') {
			await laneStore
				.updateLane(project.id as ProjectId, laneId, { status: 'conflict' })
				.catch(() => undefined);
			this.markLaneNeedsConfirm(project.id, laneId);
			this.removeFromQueue(project.id, laneId);

			this.createCard({
				projectId: project.id,
				laneId,
				laneTitle: lane.title,
				targetBranch: outcome.targetBranch,
				kind: 'conflicts',
				files: outcome.files,
				worktreePath: outcome.worktreePath
			});

			// Nessuna istruzione git all'agente (Gate R43): i conflitti li vede
			// l'utente nella revisione, che Studio gli apre.
			const fileList = outcome.files.map((f) => `- ${f}`).join('\n');
			const agentText = m.l10n_state_landing_conflicts({
				branch: outcome.targetBranch,
				files: fileList
			});

			return {
				kind: 'conflicts',
				files: outcome.files,
				worktreePath: outcome.worktreePath,
				targetBranch: outcome.targetBranch,
				agentText
			};
		}

		if (outcome.kind === 'queued') {
			if (previousStatus !== 'integrating') {
				await laneStore
					.updateLane(project.id as ProjectId, laneId, { status: previousStatus })
					.catch(() => undefined);
			}
			return this.enqueue(
				{
					projectId: project.id,
					laneId,
					message: commitMessage,
					reason: 'target_overlap',
					files: outcome.files,
					queuedAt: Date.now(),
					confirmed: opts.confirmed
				},
				lane.title,
				targetBranch
			);
		}

		// outcome.kind === 'nothing'
		if (previousStatus !== 'integrating') {
			await laneStore
				.updateLane(project.id as ProjectId, laneId, { status: 'review_ready' })
				.catch(() => undefined);
		}
		this.removeFromQueue(project.id, laneId);

		this.createCard({
			projectId: project.id,
			laneId,
			laneTitle: lane.title,
			targetBranch: outcome.targetBranch,
			kind: 'nothing'
		});

		const agentText = m.l10n_state_landing_nothing({ branch: outcome.targetBranch });
		return {
			kind: 'nothing',
			targetBranch: outcome.targetBranch,
			agentText
		};
	}

	/**
	 * Pulizia completa asincrona post-integrazione:
	 * se il chiamante e' l'agente della corsia stessa, attende il termine
	 * dello streaming prima di chiudere la sessione, archiviare e cancellare il branch.
	 */
	private schedulePostLandCleanup(
		project: Project,
		laneId: LaneId,
		isCallerOwnLane: boolean,
		expectedTip?: string
	): void {
		const doCleanup = async () => {
			const laneRecord = laneStore.lanesFor(project.id as ProjectId).find((l) => l.laneId === laneId);
			if (!laneRecord || laneRecord.status !== 'integrating') return;
			const laneTitle = laneRecord.title;
			const targetBranch = laneRecord.targetBranch ?? 'main';
			const branch = laneRecord.branch ?? '';
			// RAM-015: un ramo dell'utente (o adottato) non si archivia ne' si
			// cancella da solo. Resta visibile con il suo worktree; la domanda
			// «Eliminare <ramo>?» la pone la barra dei rami. L'auto-cleanup resta
			// solo per i nomi generati da Studio, che nessuno ha scelto.
			const studioGenerated = !laneRecord.adopted && branch === `omp/lane-${laneId}`;
			try {
				if (!studioGenerated) {
					// Anche «Mantieni il ramo» deve lasciare una corsia riutilizzabile.
					await laneStore.updateLane(project.id as ProjectId, laneId, { status: 'active' });
					if (branch && project.canonicalProjectPath) {
						void confirmDeleteBranchAfterMerge(project.canonicalProjectPath, branch, {
							machine: project.machineId, expectedTip
						});
					}
					return;
				}
				const session = sessionRegistry.getLaneSession(project.id, laneId);
				if (session) {
					await sessionRegistry.disposeSession(session);
				}
				const outcome = await laneStore.archiveLane(project.id as ProjectId, laneId, 'integrated', {
					stopProcesses: true
				});
				if (outcome.kind === 'cleanup-pending' && outcome.diagnosis.code === 'ignored_files') {
					// L'integrazione e' riuscita: i file ignorati fermano solo la
					// pulizia automatica. La corsia resta in barra e l'utente la
					// elimina confermando l'elenco dal dialogo.
					await laneStore
						.updateLane(project.id as ProjectId, laneId, {
							status: 'review_ready',
							recoveryState: 'cleanup_pending'
						})
						.catch(() => undefined);
					const files = ignoredFilesFromDetail(outcome.diagnosis.detail);
					const { shown, more } = ignoredFilesPreview(files);
					const listed = shown.join(', ');
					const text = m.lane_landing_cleanup_ignored({
						files: more > 0 ? `${listed} ${m.lanestrip_delete_ignored_more({ count: more })}` : listed
					});
					this.findTargetSession(project.id)?.pushNotice('warning', text, 'studio');
					return;
				}
				if (outcome.kind !== 'archived') {
					const errorMsg =
						outcome.kind === 'processes-active'
							? m.lane_landing_cleanup_processes_active()
							: outcome.diagnosis.message || m.lane_landing_cleanup_remove_failed();
					await laneStore
						.updateLane(project.id as ProjectId, laneId, { status: 'review_ready', recoveryState: 'cleanup_pending' })
						.catch(() => undefined);
					this.createCard({
						projectId: project.id,
						laneId,
						laneTitle,
						targetBranch,
						kind: 'error',
						message: errorMsg,
						error: { code: 'cleanup_failed', message: errorMsg }
					});
					const targetSession = this.findTargetSession(project.id);
					targetSession?.pushNotice('warning', errorMsg, 'studio');
					return;
				}
				if (project.canonicalProjectPath) {
					try {
						await invoke(
							'worktree_delete_lane_branch',
							laneBranchDeleteArgs(project.canonicalProjectPath, laneId, false),
							{ machine: project.machineId }
						);
					} catch (branchErr) {
						const errorMsg = worktreeErrorMessage(branchErr, m.lane_error_branch_delete_failed());
						if (laneRecord && laneRecord.recoveryState !== 'cleanup_pending') {
							await laneStore.updateLane(project.id as ProjectId, laneId, {
								recoveryState: 'cleanup_pending'
							});
						}
						this.createCard({
							projectId: project.id,
							laneId,
							laneTitle,
							targetBranch,
							kind: 'error',
							message: m.lane_landing_branch_not_deleted({ error: errorMsg }),
							error: { code: 'cleanup_failed', message: m.lane_landing_branch_not_deleted({ error: errorMsg }) }
						});
						const targetSession = this.findTargetSession(project.id);
						targetSession?.pushNotice(
							'warning',
							m.lane_landing_branch_not_deleted({ error: errorMsg }),
							'studio'
						);
					}
				}
			} catch (err) {
				console.warn('[laneLanding] Errore pulizia post-integrazione:', err);
				const errorMsg =
					err instanceof Error
						? err.message
						: worktreeErrorMessage(err, m.lane_landing_cleanup_failed());
				const current = laneStore.lanes.find((lane) => lane.projectId === project.id && lane.laneId === laneId);
				if (current && current.status !== 'archived') {
					await laneStore
						.updateLane(project.id as ProjectId, laneId, { status: 'review_ready', recoveryState: 'cleanup_pending' })
						.catch(() => undefined);
				}
				this.createCard({
					projectId: project.id,
					laneId,
					laneTitle,
					targetBranch,
					kind: 'error',
					message: errorMsg,
					error: { code: 'cleanup_failed', message: errorMsg }
				});
				const targetSession = this.findTargetSession(project.id);
				targetSession?.pushNotice('warning', errorMsg, 'studio');
			}
		};

		if (!isCallerOwnLane) {
			void doCleanup();
			return;
		}

		// Attesa leggera fine streaming per la sessione della corsia chiamante
		const startMs = Date.now();
		const check = () => {
			const session = sessionRegistry.getLaneSession(project.id, laneId);
			const streaming = session?.isStreaming === true;
			if (!streaming || Date.now() - startMs > 45_000) {
				void doCleanup();
			} else {
				setTimeout(check, 250);
			}
		};
		setTimeout(check, 250);
	}

	/**
	 * Annulla l'integrazione ripristinando il commit precedente del branch target.
	 */
	async undo(landingId: string): Promise<boolean> {
		const record = this.records[landingId];
		if (
			!record ||
			record.kind !== 'integrated' ||
			!record.commit ||
			!record.previousTarget
		) {
			return false;
		}

		const project = projectStore.projects.find((p) => p.id === record.projectId);
		if (!project?.canonicalProjectPath) {
			record.undoError = m.lane_landing_project_path_missing();
			return false;
		}

		record.isUndoing = true;
		record.undoError = undefined;
		record.undoDetail = undefined;

		try {
			const outcome = await invoke<WorktreeUndoLandOutcome>('worktree_undo_land', {
				args: {
					projectPath: project.canonicalProjectPath,
					laneId: record.laneId,
					targetBranch: record.targetBranch,
					commit: record.commit,
					previousTarget: record.previousTarget
				}
			}, { machine: project.machineId });

			record.kind = 'undone';
			record.restoredBranch = outcome.restoredBranch;
			return true;
		} catch (error) {
			const parsed = parseWorktreeError(error);
			record.undoError = parsed.message;
			record.undoDetail = parsed.detail;
			return false;
		} finally {
			record.isUndoing = false;
		}
	}

	/**
	 * Conferma dell'integrazione richiamata dal pulsante della card 'awaiting_confirm'.
	 */
	async confirmLanding(landingId: string): Promise<LandResult | null> {
		const record = this.records[landingId];
		if (!record) return null;

		const project = projectStore.projects.find((p) => p.id === record.projectId);
		if (!project) return null;

		return this.land(project, record.laneId, {
			message: record.message,
			caller: { kind: 'gui' },
			confirmed: true
		});
	}

	/**
	 * Invia un prompt alla corsia per richiedere la risoluzione dei conflitti Git.
	 */
	async askLaneToResolveConflicts(
		projectId: string,
		laneId: LaneId,
		promptText?: string
	): Promise<void> {
		const project = projectStore.projects.find((p) => p.id === projectId);
		if (!project) return;

		await laneOrchestrator.switchLane(project.id as ProjectId, laneId);
		let refreshed = projectStore.projects.find((p) => p.id === project.id);
		if (!refreshed || refreshed.lane.laneId !== laneId) return;

		if (refreshed.lane.surface !== 'gui') {
			// La richiesta dell'utente e' gia' stata registrata: qui serve la GUI
			// per consegnare il prompt, non una seconda conferma (COM-004).
			await laneOrchestrator.switchSurface(project.id, 'gui', { confirmed: true });
			refreshed = projectStore.projects.find((p) => p.id === project.id);
		}
		if (
			!refreshed ||
			refreshed.lane.laneId !== laneId ||
			refreshed.lane.surface !== 'gui'
		) {
			return;
		}

		const session = laneOrchestrator.getOrCreateAgentSession(refreshed, refreshed.lane);
		await session.ensureOpen(session.sessionId);

		const targetBranch = refreshed.lane.targetBranch ?? 'main';
		const text = promptText ?? m.lane_landing_conflict_prompt({ branch: targetBranch });

		await session.prompt(text);
	}
}

export const laneLanding = new LaneLandingService();
