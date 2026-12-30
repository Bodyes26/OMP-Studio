// Unione dei rami (RAM-033…RAM-039). L'unione la fa Studio, non un agente.
//
// Un'unione e' una richiesta con uno stato (`LaneUnion`), visibile nella chat
// del ramo e in barra. Il giro la porta avanti a ogni cambiamento che conta:
// main che finisce, main che chiede, file salvati, agente del ramo che
// consegna. Va una alla volta per progetto e prima del prossimo task in coda.
// Finita, toglie cartella e ramo da sola; tutto resta annullabile.
//
// Le richieste degli agenti (`corsia_integra`) entrano dalla stessa porta.

import { untrack } from 'svelte';
import { invoke } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { gitApiFor } from '#lib/git/api.ts';
import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import { MAIN_LANE_ID, type AgentLane, type ProjectId, type LaneId } from '#lib/types/lanes.ts';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { landingNeedsUserConfirm } from './integrationGate';
import { landRemoteLane } from './remoteLanes';
import { closedBranches } from './closedBranches.svelte';
import { peerClosures } from './peerClosure.svelte';
import { stopLaneProcesses } from './processSupervisor';
import {
	holdsMain, isWaiting, readDecision, readTestReport, waitFor,
	type MainState, type UnionStage
} from './unionRules';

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


/** Cio' che serve per togliere cartella e ramo dopo l'unione. */
interface LandedUnion {
	recordId: string;
	tip: string | null;
	commit: string | null;
	previousTarget: string | null;
}

export interface LaneUnion {
	projectId: string;
	laneId: LaneId;
	branch: string;
	target: string;
	stage: UnionStage;
	/** Messaggio del commit. */
	message: string;
	requestedAt: number;
	files: string[];
	/** Ramo che viene prima, in `waiting_turn`. */
	after: string | null;
	error: string | null;
	/** Test che non passa, come lo ha scritto l'agente. */
	testDetail: string;
	/** «Unisci adesso» davanti a una domanda di main. */
	force: boolean;
	/** Conflitti gia' decisi dall'utente. */
	confirmed: boolean;
	/** L'agente a cui si e' chiesto qualcosa ha cominciato a rispondere. */
	started: boolean;
	/** Ultima risposta dell'agente prima della richiesta: serve a riconoscere la nuova. */
	baseline: string | null;
	/** La corsia era ferma dopo la richiesta: se riparte, l'utente le ha scritto. */
	settled: boolean;
	/** Decisione presa con main: a lavoro finito si unisce senza richiedere. */
	landWhenDone: boolean;
	attempts: number;
	landed: LandedUnion | null;
}

/** «E' successo»: una riga nella chat di main. */
export interface LaneLandingRecord {
	id: string;
	projectId: string;
	laneId: LaneId;
	branch: string;
	targetBranch: string;
	kind: 'integrated' | 'undone';
	commit: string | null;
	/** Chiusura sulle altre copie, file conservati, cio' che resta aperto. */
	notes: string[];
	closedId: string | null;
	previousTarget: string | null;
	isUndoing: boolean;
	/** main e' andato avanti: si chiede prima di aggiungere un commit. */
	askRevert: boolean;
	undoError: string | null;
}

const STORAGE_KEY = 'omp-studio.laneUnions';
/** Rete di sicurezza: gli eventi fanno il lavoro, il giro riprende cio' che sfugge. */
const FALLBACK_MS = 15_000;
/** Tentativi di togliere una cartella ancora in uso prima di lasciarla e dirlo. */
const MAX_CLOSE_ATTEMPTS = 20;

function unionKey(projectId: string, laneId: string): string {
	return `${projectId}\0${laneId}`;
}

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
	records = $state<Record<string, LaneLandingRecord>>({});
	private unions = $state<Record<string, LaneUnion>>({});
	/** Corsie passate da conflitti in questa sessione: un agente non le unisce da solo. */
	private needsConfirm = new Set<string>();
	private readonly advancing = new Set<string>();
	private readonly again = new Set<string>();
	private readonly landing = new Set<string>();
	private stopWatching: (() => void) | null = null;
	private timer: ReturnType<typeof setInterval> | null = null;

	init(): void {
		if (this.stopWatching) return;
		this.load();
		peerClosures.init();
		this.stopWatching = $effect.root(() => {
			$effect(() => {
				const projects = this.watchSignals();
				untrack(() => { for (const id of projects) void this.advance(id); });
			});
			$effect(() => {
				// Un computer che torna in linea puo' avere rami da chiudere.
				if (linkStore.status.peers.some((peer) => peer.online)) untrack(() => void peerClosures.resume());
			});
		});
		// Gira anche a finestra nascosta: un'unione chiesta non aspetta che
		// l'utente torni a guardare (RAM-033).
		this.timer = setInterval(() => {
			for (const id of this.projectsWithUnions()) void this.advance(id);
			void peerClosures.resume();
		}, FALLBACK_MS);
	}

	dispose(): void {
		this.stopWatching?.();
		this.stopWatching = null;
		if (this.timer !== null) clearInterval(this.timer);
		this.timer = null;
	}

	unionFor(projectId: string, laneId: string | null | undefined): LaneUnion | null {
		return laneId ? this.unions[unionKey(projectId, laneId)] ?? null : null;
	}

	/** Righe con una domanda aperta per la chat di main di questo progetto. */
	revertAsks(projectId: string): LaneLandingRecord[] {
		return Object.values(this.records).filter((record) => record.projectId === projectId && record.askRevert);
	}

	private projectsWithUnions(): Set<string> {
		return new Set(Object.values(this.unions).map((union) => union.projectId));
	}

	/** Legge tutto cio' che puo' sbloccare un'unione, cosi' l'effetto riparte. */
	private watchSignals(): Set<string> {
		const projects = new Set<string>();
		for (const union of Object.values(this.unions)) {
			projects.add(union.projectId);
			void union.stage;
			const project = projectStore.projects.find((candidate) => candidate.id === union.projectId);
			if (!project) continue;
			void this.mainState(project);
			void this.laneWorking(project, union.laneId);
			for (const id of [MAIN_LANE_ID, union.laneId]) {
				const session = sessionRegistry.getLaneSession(project.id, id);
				void session?.pendingUi;
				void session?.inferredAttention;
			}
			if (union.stage === 'waiting_files' && project.canonicalProjectPath) {
				void gitStateStore.snapshotFor(
					project.canonicalProjectPath,
					(project.machineId ?? LOCAL_MACHINE) as MachineId
				)?.hasUncommitted;
			}
		}
		return projects;
	}

	private load(): void {
		try {
			const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
			if (!Array.isArray(stored)) return;
			for (const union of stored as LaneUnion[]) this.unions[unionKey(union.projectId, union.laneId)] = union;
			this.syncHolds();
		} catch (error) {
			console.warn('[laneLanding] unioni in attesa illeggibili:', error);
		}
	}

	/** Sul disco vanno solo gli stati che hanno senso dopo un riavvio. */
	private save(): void {
		const kept = Object.values(this.unions)
			.filter((union) => isWaiting(union.stage) || union.stage === 'resolved' || union.stage === 'tests_failing' || union.stage === 'closing')
			.map((union) => $state.snapshot(union));
		localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
		this.syncHolds();
	}

	private syncHolds(): void {
		const held = new Set(Object.values(this.unions).filter((union) => holdsMain(union.stage)).map((union) => union.projectId));
		laneOrchestrator.setUnionHolds(held);
	}

	private drop(union: LaneUnion): void {
		delete this.unions[unionKey(union.projectId, union.laneId)];
		this.save();
	}

	private setStage(union: LaneUnion, stage: UnionStage, patch: Partial<LaneUnion> = {}): void {
		const current = this.unions[unionKey(union.projectId, union.laneId)];
		if (!current) return;
		Object.assign(current, patch, { stage });
		this.save();
	}

	private lane(project: Project, laneId: string): LaneRecord | undefined {
		return laneStore.lanesFor(project.id as ProjectId).find((lane) => lane.laneId === laneId);
	}

	private laneWorking(project: Project, laneId: string): boolean {
		const session = sessionRegistry.getLaneSession(project.id, laneId);
		if (session?.isStreaming || session?.hasPendingStartupPrompts || session?.isCompacting) return true;
		return laneOrchestrator.laneAgentState(project, laneId) === 'working' || linkStore.laneBusyRemotely(project.id, laneId);
	}

	private laneAsking(project: Project, laneId: string): boolean {
		const session = sessionRegistry.getLaneSession(project.id, laneId);
		return Boolean(session?.pendingUi || session?.inferredAttention);
	}

	/**
	 * Una domanda a fine turno vale come lavoro aperto: main non scrive, ma la
	 * risposta puo' cambiare gli stessi file (RAM-034).
	 */
	mainState(project: Project): MainState {
		if (this.laneAsking(project, MAIN_LANE_ID) || linkStore.laneQuestionRemotely(project.id, MAIN_LANE_ID)) return 'question';
		if (this.laneWorking(project, MAIN_LANE_ID)) return 'busy';
		return laneOrchestrator.laneAgentState(project, MAIN_LANE_ID) === 'attention' ? 'question' : 'free';
	}

	/** Richiesta dell'utente dai pulsanti: l'esito si vede nella chat del ramo. */
	async request(project: Project, laneId: LaneId, options: { force?: boolean; confirmed?: boolean } = {}): Promise<void> {
		if (projectStore.isRemote(project)) {
			await this.requestRemote(project, laneId);
			return;
		}
		const existing = this.unionFor(project.id, laneId);
		// Il doppio clic non crea una seconda richiesta.
		if (existing && (existing.stage === 'merging' || existing.stage === 'closing' || existing.stage === 'resolving')) return;
		const lane = this.lane(project, laneId);
		if (!lane) return;
		this.create(project, lane, { force: options.force, confirmed: options.confirmed, requestedAt: existing?.requestedAt });
		await this.advance(project.id);
	}

	private create(
		project: Project,
		lane: LaneRecord,
		options: { message?: string; force?: boolean; confirmed?: boolean; requestedAt?: number }
	): LaneUnion {
		const key = unionKey(project.id, lane.laneId);
		this.unions[key] = {
			projectId: project.id,
			laneId: lane.laneId,
			branch: lane.branch ?? lane.title,
			target: lane.targetBranch ?? 'main',
			stage: 'waiting_turn',
			message: options.message?.trim() || this.commitMessage(project, lane),
			requestedAt: options.requestedAt ?? Date.now(),
			files: [],
			after: null,
			error: null,
			testDetail: '',
			force: options.force === true,
			confirmed: options.confirmed === true,
			started: false,
			baseline: null,
			settled: !this.laneWorking(project, lane.laneId),
			landWhenDone: false,
			attempts: 0,
			landed: null
		};
		this.save();
		return this.unions[key];
	}

	/** Cosa cambia, nelle parole dell'agente o nel titolo della chat. */
	private commitMessage(project: Project, lane: LaneRecord): string {
		const session = sessionRegistry.getLaneSession(project.id, lane.laneId) as AgentSession | undefined;
		return lane.agentSummary?.trim().split('\n')[0] || session?.sessionName?.trim() || lane.branch || lane.title;
	}

	private async requestRemote(project: Project, laneId: LaneId): Promise<void> {
		const key = unionKey(project.id, laneId);
		if (this.landing.has(key)) return;
		this.landing.add(key);
		try {
			const result = await landRemoteLane(project, { op: 'land', laneId, interactive: true });
			const lane = this.lane(project, laneId);
			if (lane && (result.kind === 'queued' || result.kind === 'conflicts')) {
				// La risposta puo' precedere il riepilogo. Non retrocedere se e' gia' arrivato.
				lane.remoteUnion ??= {
					stage: result.kind === 'conflicts' ? 'resolving' : result.reason === 'target_overlap' ? 'waiting_files' : 'waiting_main',
					after: null, fileCount: result.files.length
				};
				const active = projectStore.activeProject;
				if (active?.id === project.id && active.lane.laneId === laneId) return;
			}
			noticeDeck.show({
				tone: result.kind === 'error' ? 'error' : 'info',
				text: result.kind === 'integrated' || result.kind === 'already_integrated'
					? m.union_done({ branch: this.lane(project, laneId)?.branch ?? laneId, target: result.targetBranch })
					: result.agentText,
				duration: NOTICE_MS.read
			});
		} catch (error) {
			noticeDeck.show({ tone: 'error', text: parseWorktreeError(error).message, duration: NOTICE_MS.read });
		} finally {
			this.landing.delete(key);
		}
	}

	cancel(projectId: string, laneId: string): void {
		const union = this.unionFor(projectId, laneId);
		if (union && union.stage !== 'merging' && union.stage !== 'closing') this.drop(union);
	}

	/**
	 * Porta d'ingresso con risposta immediata: gli agenti (`corsia_integra`) e
	 * l'altro computer. Lo stato resta lo stesso dei pulsanti.
	 */
	async land(project: Project, laneId: LaneId, opts: LandOptions): Promise<LandResult> {
		if (projectStore.isRemote(project)) {
			try {
				return await landRemoteLane(project, {
					op: 'land', laneId, message: opts.message, interactive: opts.caller.kind === 'gui', confirmed: opts.confirmed
				});
			} catch (error) {
				return this.failure(parseWorktreeError(error));
			}
		}
		const lane = this.lane(project, laneId);
		if (!lane?.workspacePath || lane.kind === 'lab' || laneId === MAIN_LANE_ID ||
			lane.status === 'closed' || lane.status === 'archived') {
			return this.failure({
				code: 'lane_not_supported',
				message: lane?.kind === 'lab' ? m.lane_landing_lab_unsupported() : m.lane_landing_lane_missing()
			});
		}
		const existing = this.unionFor(project.id, laneId);
		if (existing?.stage === 'merging' || existing?.stage === 'closing') {
			return this.failure({ code: 'integrating', message: m.lanereview_integrating() });
		}
		const byUser = opts.caller.kind === 'gui' || opts.confirmed === true;
		const flagged = landingNeedsUserConfirm(this.needsConfirm.has(unionKey(project.id, laneId)), lane.status);
		if (flagged && !byUser) {
			// Le stesse righe cambiate da main le decide l'utente, non l'agente.
			this.setStage(existing ?? this.create(project, lane, { message: opts.message }), 'resolved');
			return { kind: 'awaiting_confirm', laneId, projectId: project.id, agentText: m.l10n_state_landing_awaiting_confirm() };
		}
		const union = this.create(project, lane, { message: opts.message, confirmed: byUser, requestedAt: existing?.requestedAt });
		// Se chiama main, main ha appena finito cio' che riguarda l'unione.
		const callerIsMain = opts.caller.kind !== 'gui' && opts.caller.callerLaneId === MAIN_LANE_ID;
		const wait = waitFor({ main: callerIsMain ? 'free' : this.mainState(project), force: false, ahead: this.ahead(union)?.branch ?? null });
		if (wait) {
			this.setStage(union, wait, { after: this.ahead(union)?.branch ?? null });
			void this.advance(project.id);
			return { kind: 'queued', reason: 'main_busy', files: [], agentText: m.l10n_state_landing_queued_busy() };
		}
		return this.merge(project, union, opts.caller);
	}

	/** L'unione che viene prima di questa e che main sta ancora tenendo. */
	private ahead(union: LaneUnion): LaneUnion | null {
		return Object.values(this.unions)
			.filter((other) => other.projectId === union.projectId && other.laneId !== union.laneId &&
				(other.stage === 'merging' || (isWaiting(other.stage) && other.stage !== 'waiting_files' && other.requestedAt < union.requestedAt)))
			.sort((a, b) => a.requestedAt - b.requestedAt)[0] ?? null;
	}

	private failure(error: WorktreeErrorPayload): LandResult {
		return {
			kind: 'error',
			error,
			agentText: error.detail
				? m.l10n_state_landing_error_detail({ message: error.message, detail: error.detail })
				: m.l10n_state_landing_error({ error: error.message })
		};
	}

	/** Un giro per progetto alla volta; un segnale arrivato nel mezzo ne fa un altro. */
	async advance(projectId: string): Promise<void> {
		if (this.advancing.has(projectId)) {
			this.again.add(projectId);
			return;
		}
		this.advancing.add(projectId);
		try {
			do {
				this.again.delete(projectId);
				const project = projectStore.projects.find((candidate) => candidate.id === projectId);
				if (!project || !laneStore.ready) return;
				const ordered = Object.values(this.unions)
					.filter((union) => union.projectId === projectId)
					.sort((a, b) => a.requestedAt - b.requestedAt);
				for (const { laneId } of ordered) {
					const union = this.unionFor(projectId, laneId);
					if (union) await this.step(project, union);
				}
			} while (this.again.has(projectId));
		} finally {
			this.advancing.delete(projectId);
		}
	}

	private async step(project: Project, union: LaneUnion): Promise<void> {
		const lane = this.lane(project, union.laneId);
		if (!lane || lane.status === 'archived' || lane.status === 'closed') {
			this.drop(union);
			return;
		}
		if (union.stage === 'closing') return this.finishClosing(project, lane, union);
		if (union.stage === 'resolving') return this.checkResolved(project, union);
		if (union.stage === 'consulting') return this.checkDecision(project, union);
		if (!isWaiting(union.stage)) return;

		if (this.laneWorking(project, union.laneId)) {
			// Scrivere al ramo vuol dire che il lavoro non era finito (RAM-033).
			if (union.settled) {
				this.drop(union);
				noticeDeck.show({ tone: 'info', text: m.union_cancelled_by_work({ branch: union.branch }), duration: NOTICE_MS.read });
			}
			return;
		}
		if (!union.settled) this.setStage(union, union.stage, { settled: true });
		const ahead = this.ahead(union);
		const wait = waitFor({ main: this.mainState(project), force: union.force, ahead: ahead?.branch ?? null });
		if (wait) {
			if (union.stage !== wait || union.after !== (ahead?.branch ?? null)) this.setStage(union, wait, { after: ahead?.branch ?? null });
			return;
		}
		await this.merge(project, union, { kind: 'gui' });
	}

	private exemptOwners(project: Project, laneId: LaneId, caller: LandCaller): ExemptOwner[] {
		if (caller.kind !== 'gui' && caller.callerLaneId === laneId) return [{ kind: caller.kind, ownerId: caller.ownerId }];
		// La chat ferma del ramo non scrive: resta aperta durante l'unione.
		const session = sessionRegistry.getLaneSession(project.id, laneId) as AgentSession | undefined;
		return session?.client.id != null ? [{ kind: 'agent', ownerId: session.client.id }] : [];
	}

	private async merge(project: Project, union: LaneUnion, caller: LandCaller): Promise<LandResult> {
		const key = unionKey(project.id, union.laneId);
		if (this.landing.has(key)) return this.failure({ code: 'integrating', message: m.lanereview_integrating() });
		this.landing.add(key);
		try {
			return await this.mergeOnce(project, union, caller);
		} finally {
			this.landing.delete(key);
		}
	}

	private async mergeOnce(project: Project, union: LaneUnion, caller: LandCaller): Promise<LandResult> {
		const lane = this.lane(project, union.laneId);
		if (!lane?.workspacePath) {
			this.drop(union);
			return this.failure({ code: 'lane_not_supported', message: m.lane_landing_lane_missing() });
		}
		const previousStatus = lane.status === 'integrating' ? 'active' : lane.status;
		const setStatus = (status: LaneRecord['status']) =>
			laneStore.updateLane(project.id as ProjectId, union.laneId, { status }).catch(() => undefined);
		this.setStage(union, 'merging', { error: null, files: [] });
		await setStatus('integrating');

		const land = () => invoke<WorktreeLandOutcome>('worktree_land', {
			args: {
				projectPath: project.canonicalProjectPath,
				worktreePath: lane.workspacePath,
				laneId: union.laneId,
				targetBranch: lane.targetBranch ?? null,
				message: union.message,
				exemptOwners: this.exemptOwners(project, union.laneId, caller)
			}
		}, { machine: project.machineId });
		let outcome: WorktreeLandOutcome;
		try {
			outcome = await land().catch(async (error) => {
				// Un server di prova rimasto acceso nel ramo non e' una domanda per
				// l'utente: la cartella sta per sparire, si ferma e si riprova.
				if (parseWorktreeError(error).code !== 'processes_active' || caller.kind !== 'gui') throw error;
				await stopLaneProcesses(project.id as ProjectId, union.laneId);
				return land();
			});
		} catch (error) {
			const parsed = parseWorktreeError(error);
			await setStatus(previousStatus);
			this.setStage(union, 'failed', { error: parsed.detail ? `${parsed.message} (${parsed.detail})` : parsed.message });
			return this.failure(parsed);
		}

		switch (outcome.kind) {
			case 'integrated':
			case 'already_integrated': {
				this.needsConfirm.delete(unionKey(project.id, union.laneId));
				const integrated = outcome.kind === 'integrated' ? outcome : null;
				const recordId = this.pushRecord(project, union, outcome.targetBranch, outcome.commit, integrated?.previousTarget ?? null);
				if (integrated) this.tellMain(project, union, integrated.files);
				// Da qui in poi e' la chiusura, salvata con la richiesta: dopo un
				// riavvio la riprende lei, non il recupero delle unioni a meta'.
				await setStatus('active');
				this.setStage(union, 'closing', {
					landed: {
						recordId,
						tip: integrated?.laneHead ?? null,
						commit: integrated?.commit ?? null,
						previousTarget: integrated?.previousTarget ?? null
					}
				});
				void branchStore.refresh(project, true);
				void this.advance(project.id);
				return integrated
					? {
							...integrated,
							agentText: m.l10n_state_landing_integrated({
								branch: integrated.targetBranch, commit: integrated.commit.slice(0, 7), count: integrated.files.length
							})
						}
					: {
							kind: 'already_integrated', commit: outcome.commit, targetBranch: outcome.targetBranch,
							agentText: m.l10n_state_landing_already({ branch: outcome.targetBranch, commit: outcome.commit.slice(0, 7) })
						};
			}
			case 'conflicts': {
				await setStatus('conflict');
				this.needsConfirm.add(unionKey(project.id, union.laneId));
				this.setStage(union, 'resolving', { files: outcome.files });
				void this.askToResolve(project, union, m.union_prompt_resolve({ target: outcome.targetBranch, files: outcome.files.join('\n') }));
				return { ...outcome, agentText: m.l10n_state_landing_conflicts({ branch: outcome.targetBranch, files: outcome.files.map((file) => `- ${file}`).join('\n') }) };
			}
			case 'queued':
				await setStatus(previousStatus);
				this.setStage(union, 'waiting_files', { files: outcome.files });
				return { ...outcome, agentText: m.l10n_state_landing_queued_local_changes({ files: outcome.files.join(', ') }) };
			case 'nothing':
				await setStatus('active');
				this.drop(union);
				if (caller.kind === 'gui') noticeDeck.show({ tone: 'info', text: m.union_nothing({ branch: union.branch }), duration: NOTICE_MS.read });
				return { ...outcome, agentText: m.l10n_state_landing_nothing({ branch: outcome.targetBranch }) };
		}
	}

	/** Una chat nel terminale passa alla vista Studio: solo li' la richiesta arriva. */
	private async guiSession(project: Project, lane: AgentLane | LaneRecord): Promise<AgentSession> {
		if (laneOrchestrator.laneSurface(project, lane.laneId) !== 'gui') {
			await laneOrchestrator.switchLane(project.id as ProjectId, lane.laneId);
			await laneOrchestrator.switchSurface(project.id, 'gui', { confirmed: true });
		}
		const session = laneOrchestrator.getOrCreateAgentSession(project, lane);
		const known = laneOrchestrator.terminalMeta[laneOrchestrator.runtimeKey(project.id, lane.laneId)]?.sessionId;
		await session.ensureOpen(known ?? session.sessionId);
		return session;
	}

	/** Consegna una richiesta all'agente del ramo senza spostare la vista. */
	private async askToResolve(project: Project, union: LaneUnion, prompt: string): Promise<void> {
		try {
			const lane = this.lane(project, union.laneId);
			if (!lane) return;
			const session = await this.guiSession(project, lane);
			this.setStage(union, 'resolving', { started: false, baseline: session.lastAssistantText });
			const outcome = await session.prompt(prompt, [], 'followUp', { skipEditorContext: true });
			if (outcome === 'failed') throw new Error(m.union_agent_unreachable({ branch: union.branch }));
		} catch (error) {
			this.setStage(union, 'failed', { error: parseWorktreeError(error).message });
		}
	}

	/** Dalla revisione: l'agente del ramo risolve i conflitti gia' presenti. */
	async resolveInLane(project: Project, laneId: LaneId, prompt: string): Promise<void> {
		const lane = this.lane(project, laneId);
		if (!lane) return;
		await laneOrchestrator.switchLane(project.id as ProjectId, laneId);
		await this.askToResolve(project, this.unionFor(project.id, laneId) ?? this.create(project, lane, {}), prompt);
	}

	/** L'agente interrogato ha finito di rispondere? `null` = non ancora. */
	private answerOf(project: Project, union: LaneUnion, laneId: string): string | null {
		const session = sessionRegistry.getLaneSession(project.id, laneId) as AgentSession | undefined;
		if (!session) return null;
		if (this.laneWorking(project, laneId)) {
			if (!union.started) this.setStage(union, union.stage, { started: true });
			return null;
		}
		if (this.laneAsking(project, laneId)) return null;
		const text = session.lastAssistantText;
		return union.started || text !== union.baseline ? text ?? '' : null;
	}

	private async checkResolved(project: Project, union: LaneUnion): Promise<void> {
		const answer = this.answerOf(project, union, union.laneId);
		if (answer === null) return;
		const tests = readTestReport(answer);
		if (tests.report === 'failed') {
			this.setStage(union, 'tests_failing', { testDetail: tests.detail });
		} else if (union.landWhenDone) {
			await this.merge(project, union, { kind: 'gui' });
		} else {
			this.setStage(union, 'resolved');
		}
	}

	/** «Sistemalo»: i test tornano all'agente del ramo. */
	async fixTests(projectId: string, laneId: string): Promise<void> {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		const union = this.unionFor(projectId, laneId);
		if (project && union) await this.askToResolve(project, union, m.union_prompt_fix_tests());
	}

	/** «Parlane con main»: main confronta le due versioni e fa la domanda. */
	async consultMain(projectId: string, laneId: string): Promise<void> {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		const union = this.unionFor(projectId, laneId);
		const lane = project && this.lane(project, laneId);
		if (!project || !union || !lane) return;
		const branchSession = sessionRegistry.getLaneSession(projectId, laneId) as AgentSession | undefined;
		await laneOrchestrator.switchLane(project.id as ProjectId, MAIN_LANE_ID);
		try {
			const main = await this.guiSession(project, laneOrchestrator.mainLaneRecord(project));
			this.setStage(union, 'consulting', { started: false, baseline: main.lastAssistantText });
			const outcome = await main.prompt(m.union_prompt_consult({
				branch: union.branch,
				folder: lane.workspacePath ?? '',
				files: union.files.join('\n'),
				summary: branchSession?.lastAssistantText?.trim() || lane.agentSummary?.trim() || union.message
			}), [], 'followUp', { skipEditorContext: true });
			if (outcome === 'failed') this.setStage(union, 'resolved');
		} catch (error) {
			this.setStage(union, 'resolved', { error: parseWorktreeError(error).message });
		}
	}

	private async checkDecision(project: Project, union: LaneUnion): Promise<void> {
		const answer = this.answerOf(project, union, MAIN_LANE_ID);
		if (answer === null) return;
		const decision = readDecision(answer);
		// Senza decisione la conversazione con main continua.
		if (!decision) return;
		this.setStage(union, 'resolving', { landWhenDone: true, confirmed: true });
		await this.askToResolve(project, union, m.union_prompt_apply({ decision }));
	}

	/** main non rilegge i file da solo: al prossimo messaggio sa cosa e' cambiato. */
	private tellMain(project: Project, union: LaneUnion, files: string[]): void {
		const main = sessionRegistry.getMainSession(project.id) as AgentSession | undefined;
		main?.addContextNote(m.union_context_note({ branch: union.branch, files: files.slice(0, 200).join('\n') }));
	}

	private pushRecord(project: Project, union: LaneUnion, target: string, commit: string, previousTarget: string | null): string {
		const id = crypto.randomUUID();
		this.records[id] = {
			id, projectId: project.id, laneId: union.laneId, branch: union.branch, targetBranch: target,
			kind: 'integrated', commit, notes: [], closedId: null, previousTarget,
			isUndoing: false, askRevert: false, undoError: null
		};
		(sessionRegistry.getMainSession(project.id) as AgentSession | undefined)?.pushLaneLanding(id);
		return id;
	}

	private async finishClosing(project: Project, lane: LaneRecord, union: LaneUnion): Promise<void> {
		// L'agente che ha chiesto l'unione dal suo ramo finisce prima la frase.
		if (this.laneWorking(project, union.laneId)) return;
		const landed = union.landed;
		const record = landed ? this.records[landed.recordId] : undefined;
		const note = (text: string) => {
			if (record) record.notes = [...record.notes, text];
			else noticeDeck.show({ tone: 'info', text, duration: NOTICE_MS.read });
		};
		const branch = lane.branch ?? union.branch;
		try {
			const overview = await gitApiFor((project.machineId ?? LOCAL_MACHINE) as MachineId).overview(project.canonicalProjectPath ?? '');
			const info = overview.branches.find((candidate) => candidate.name === branch);
			const tip = landed?.tip ?? info?.tip;
			if (!info || !tip) throw { code: 'invalid_path', message: m.lane_error_not_found() };
			const published = overview.remoteBranches.find(
				(remote) => remote.name === branch && remote.ref === info.upstream && remote.tip === tip
			);
			const session = sessionRegistry.getLaneSession(project.id, union.laneId);
			if (project.lane.laneId === union.laneId) await laneOrchestrator.switchLane(project.id as ProjectId, MAIN_LANE_ID);
			if (session) await sessionRegistry.disposeSession(session);
			const closed = await closedBranches.close(project, {
				branch, expectedTip: tip, title: union.message, reason: 'integrated',
				commit: landed?.commit, previousTarget: landed?.previousTarget
			});
			if (record) record.closedId = closed.id;
			this.drop(union);
			await laneStore.archiveLane(project.id as ProjectId, union.laneId, 'integrated', { stopProcesses: true });
			void branchStore.refresh(project, true);
			if (closed.files.length > 0) note(m.union_files_kept());
			for (const text of await peerClosures.closeOnCopies(project, branch, tip, union.message)) note(text);
			if (published) {
				await invoke('worktree_closed_delete_remote', {
					args: { projectPath: project.canonicalProjectPath, id: closed.id, remote: published.remote, branch: published.name }
				}, { machine: project.machineId }).catch(() => note(m.union_remote_kept()));
			}
		} catch (error) {
			const parsed = parseWorktreeError(error);
			const busy = parsed.code === 'worktree_in_use' || parsed.code === 'processes_active' || parsed.code === 'git_command_failed';
			if (busy && union.attempts < MAX_CLOSE_ATTEMPTS) {
				// Un programma tiene ancora un file: il giro successivo riprova.
				this.setStage(union, 'closing', { attempts: union.attempts + 1 });
				return;
			}
			this.drop(union);
			await laneStore.updateLane(project.id as ProjectId, union.laneId, { status: 'active' }).catch(() => undefined);
			note(m.union_branch_kept({ reason: parsed.message }));
		}
	}

	/** «Annulla» sulla riga: main, ramo e cartella tornano come prima. */
	async undo(recordId: string, revert = false): Promise<void> {
		const record = this.records[recordId];
		const project = projectStore.projects.find((candidate) => candidate.id === record?.projectId);
		if (!record || !project || record.isUndoing || record.kind !== 'integrated') return;
		record.isUndoing = true;
		record.undoError = null;
		try {
			if (record.closedId) {
				await closedBranches.undo(project, record.closedId, revert);
			} else if (record.previousTarget) {
				// La cartella e' ancora li': basta riportare indietro main.
				const union = this.unionFor(record.projectId, record.laneId);
				if (union) this.drop(union);
				await invoke('worktree_undo_land', {
					args: {
						projectPath: project.canonicalProjectPath, laneId: record.laneId, targetBranch: record.targetBranch,
						commit: record.commit, previousTarget: record.previousTarget
					}
				}, { machine: project.machineId });
				await laneStore.updateLane(project.id as ProjectId, record.laneId, { status: 'active' });
			} else {
				throw new Error(m.union_undo_unavailable());
			}
			peerClosures.forget(project.id, record.branch);
			record.kind = 'undone';
			record.askRevert = false;
			void branchStore.refresh(project, true);
		} catch (error) {
			const parsed = parseWorktreeError(error);
			if (parsed.code === 'target_moved' && !revert && record.closedId) record.askRevert = true;
			else record.undoError = parsed.detail ? `${parsed.message} (${parsed.detail})` : parsed.message;
		} finally {
			record.isUndoing = false;
		}
	}

	dismissRevert(recordId: string): void {
		const record = this.records[recordId];
		if (record) record.askRevert = false;
	}
}

export const laneLanding = new LaneLandingService();
