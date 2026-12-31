/**
 * Adattatore fra la protezione «una sola esecuzione per progetto e ramo»
 * (S69, R-MI-94) e il resto di Studio: costruisce i reclami locali dalle
 * sessioni e dalle corsie vive, risolve il ramo corrente, parla con il
 * registro Rust (`link_host_action` / `link:execution-guard`) e con gli
 * snapshot delle altre macchine.
 */

import { invoke, isTauri, listen, LOCAL_MACHINE, type MachineId, type UnlistenFn } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { projectStore, type Project } from './projects.svelte.ts';
import { copyKeyOf, projectLinks } from './projectLinks.svelte.ts';
import { untrack } from 'svelte';
import { laneStore } from './lanes.svelte.ts';
import { branchDrafts } from '#lib/lanes/branchDrafts.svelte.ts';
import { branchStore } from './branches.svelte.ts';
import { gitStateStore } from './gitState.svelte.ts';
import { logicalClock } from './logicalClock.ts';
import { m } from '#lib/paraglide/messages.js';
import {
	executionBranch,
	executionKey,
	executionProjectKey,
	makeClaim,
	type ExecutionClaim,
	type ExecutionChoice,
	type GuardDecision,
	type GuardSnapshot,
	type GuardTarget
} from './executionGuard.ts';
import {
	executionGuardStore,
	type ExecutionGuardHost,
	type GuardAction
} from './executionGuardStore.svelte.ts';
import { MAIN_LANE_ID, type AgentLane, type ProjectId } from '#lib/types/lanes.ts';
import type { StudioTask } from './taskSerialization.ts';

export interface GuardSessionLike {
	readonly projectKey: string;
	readonly laneId?: string | null;
	readonly machineId?: MachineId;
	sessionId: string | null;
	turnStartedAt?: number | null;
	isStreaming?: boolean;
	isCompacting?: boolean;
	awaitingRun?: boolean;
	pendingUi?: unknown;
	/** Domanda dedotta dal testo a turno finito: omp e' libero. */
	inferredAttention?: unknown;
	backgroundPending?: boolean;
	agentState?: string;
	exited?: boolean;
	settle?: { running?: boolean };
	loopActive?: boolean;
	hasPendingStartupPrompts?: boolean;
}

/** Id stabile del reclamo per una destinazione di esecuzione (macchina+ramo+corsia). */
export function executionClaimId(machineId: string, key: string, laneId: string): string {
	return `exec:${machineId}:${key}:${laneId}`;
}

/** Macchina assoluta su cui gira una copia del progetto. */
export function executionMachineFor(project: Project | undefined, selfMachineId: string): string {
	const machine = project?.machineId;
	if (!machine || machine === LOCAL_MACHINE) return selfMachineId;
	return machine;
}

/** Ramo effettivo di una corsia: quello del worktree o quello della copia principale. */
export function branchForLane(project: Project, laneId: string, lane?: Pick<AgentLane, 'branch'> | null): string {
	const known = lane?.branch?.trim();
	if (known) return known;
	const machine = (project.machineId ?? LOCAL_MACHINE) as MachineId;
	const path = project.canonicalProjectPath;
	const snapshot = path ? gitStateStore.snapshotFor(path, machine) : null;
	if (snapshot?.branch?.trim()) return snapshot.branch.trim();
	const overview = branchStore.overviewFor(project);
	if (overview?.primaryBranch?.trim()) return overview.primaryBranch.trim();
	const stored = project.lane?.branch?.trim();
	if (stored) return stored;
	return 'main';
}

function laneFor(project: Project, laneId: string) {
	if (project.lane.laneId === laneId) return project.lane;
	return laneStore.lanesFor(project.id as ProjectId).find((lane) => lane.laneId === laneId);
}

function sessionWorking(session: GuardSessionLike): boolean {
	if (session.exited) return false;
	if (session.isStreaming || session.isCompacting || session.awaitingRun || session.hasPendingStartupPrompts) return true;
	if (session.pendingUi || session.agentState === 'working' || session.backgroundPending) return true;
	// Come in `laneBusy`: una risposta che finisce con una domanda non occupa
	// il ramo, altrimenti resterebbe bloccato su tutte le macchine.
	if (session.agentState === 'attention' && !session.inferredAttention) return true;
	if (session.settle?.running || session.loopActive) return true;
	return false;
}

function machineNameOf(machineId: string, selfMachineId: string): string {
	if (machineId === selfMachineId || machineId === LOCAL_MACHINE) {
		return linkStore.status.name || m.machine_indicator_this_device();
	}
	return linkStore.machineFor(machineId)?.name || machineId;
}

/** Identita' del progetto per la chiave condivisa (origin/primo commit, o percorso). */
export function guardProjectKey(project: Project): string {
	const known = projectStore.knownIdentityOf(project);
	const slug = known?.repoSlug;
	const root = known?.rootCommit;
	// Un primo commit in comune non basta: anche un fork potrebbe averlo.
	if (slug || (root && projectLinks.isConfirmed(root, copyKeyOf(project)))) {
		return executionProjectKey({
			identity: { repoSlug: slug ? projectLinks.canonicalSlug(slug) || slug : null, rootCommit: root }
		});
	}
	// Non trasmettere il percorso personale e non unire cartelle omonime.
	return `copy:${executionMachineFor(project, selfMachineId())}:${project.id}`;
}

/** Reclamo per la sessione viva di una corsia, se sta davvero lavorando. */
function sessionClaim(
	session: GuardSessionLike,
	selfMachineId: string
): ExecutionClaim | null {
	if (!sessionWorking(session)) return null;
	const project = projectStore.projects.find((candidate) => candidate.id === session.projectKey);
	if (!project || project.external) return null;
	const laneId = session.laneId ?? MAIN_LANE_ID;
	const lane = laneFor(project, laneId);
	// Una bozza non ha ancora un ramo: il suo reclamo occuperebbe quello di main.
	if (lane?.kind === 'lab' || branchDrafts.get(project.id, laneId)) return null;
	// Anche una sessione su una copia remota sta lavorando davvero: il
	// reclamo e' della macchina di esecuzione, ma lo pubblica questa finestra
	// perche' e' l'unica a conoscerne lo stato vivo.
	const machineId = executionMachineFor(project, selfMachineId);
	const branch = branchForLane(project, laneId, lane);
	const projectKey = guardProjectKey(project);
	const key = executionKey(projectKey, branch);
	return makeClaim({
		id: executionClaimId(machineId, key, laneId),
		projectKey,
		branch,
		machineId,
		machineName: machineNameOf(machineId, selfMachineId),
		laneId,
		sessionId: session.sessionId,
		title: lane?.title?.trim() || project.name,
		startedAt: session.turnStartedAt ?? 0,
		source: 'session'
	});
}

function localSessionClaims(selfMachineId: string): ExecutionClaim[] {
	const claims: ExecutionClaim[] = [];
	for (const session of sessionRegistry.getLaneSessions() as unknown as GuardSessionLike[]) {
		const claim = sessionClaim(session, selfMachineId);
		if (claim) claims.push(claim);
	}
	return claims;
}

function selfMachineId(): string {
	return linkStore.status.machineId || LOCAL_MACHINE;
}

async function sendGuardAction(machine: string | null, action: GuardAction): Promise<GuardSnapshot> {
	const args = { command: { kind: 'execution_guard', action } };
	return machine
		? invoke<GuardSnapshot>('link_host_action', args, { machine })
		: invoke<GuardSnapshot>('link_host_action', args);
}

const hostBridge: ExecutionGuardHost = {
	selfMachineId,
	onlineMachines() {
		const online: Record<string, boolean> = {};
		for (const peer of linkStore.status.peers) online[peer.id] = peer.online && peer.compatible;
		return online;
	},
	localClaims() {
		return localSessionClaims(selfMachineId());
	},
	hostClaims() {
		const claims: ExecutionClaim[] = [];
		for (const [machine, host] of Object.entries(linkStore.hosts)) {
			for (const claim of host.executionClaims ?? []) {
				if (!claim || !claim.id || !claim.key) continue;
				// Lo snapshot contiene i reclami pubblicati dalla finestra
				// di quella macchina: un reclamo di un'altra non le appartiene.
				if (claim.publisher && claim.publisher !== machine) continue;
				claims.push({
					...claim,
					machineId: claim.machineId || machine,
					publisher: claim.publisher || machine
				});
			}
		}
		return claims;
	},
	hostChoices() {
		const choices: ExecutionChoice[] = [];
		for (const host of Object.values(linkStore.hosts)) {
			for (const choice of host.executionChoices ?? []) {
				if (choice?.key && choice.executionId) choices.push(choice);
			}
		}
		return choices;
	},
	machineName(machineId) {
		const self = selfMachineId();
		if (machineId === self || machineId === LOCAL_MACHINE) return linkStore.status.name || null;
		return linkStore.machineFor(machineId)?.name ?? null;
	},
	send: sendGuardAction
};

let unlisten: UnlistenFn | null = null;
let initialized = false;
let lastSignature = '';

/** Lo store usa il ponte reale anche se un chiamante arriva prima di `init`. */
function ensureGuardHost(): void {
	if (!executionGuardStore.configured) executionGuardStore.configure(hostBridge);
}

/**
 * Firma grezza dei reclami locali: letta in un `$effect` per riallineare le
 * copie appena una sessione comincia o smette di lavorare.
 */
export function guardLocalClaimsSignature(): string {
	const self = selfMachineId();
	// La versione cambia anche alla risposta del peer: includerla nella
	// firma innescherebbe un altro scambio per ogni risposta ricevuta.
	const claims = localSessionClaims(self)
		.map((claim) => `${claim.id}@${claim.startedAt}:${claim.sessionId ?? ''}`)
		.sort()
		.join('|');
	const peers = linkStore.status.peers
		.filter((peer) => peer.online && peer.compatible)
		.map((peer) => peer.id)
		.sort()
		.join(',');
	return `${self}#${claims}#${peers}`;
}

/** Collega lo store al registro Rust e alle copie; idempotente. */
export async function initExecutionGuard(): Promise<() => void> {
	if (initialized) return () => {};
	initialized = true;
	executionGuardStore.configure({
		...hostBridge,
		listen(listener) {
			if (!isTauri()) return () => {};
			let active = true;
			interface GuardEvent { from?: string; snapshot?: GuardSnapshot }
			void listen<GuardEvent | GuardSnapshot>('link:execution-guard', (event) => {
				if (!active) return;
				const payload = event.payload as GuardEvent;
				if (payload && typeof payload === 'object' && 'snapshot' in payload && payload.snapshot) {
					executionGuardStore.applyLocalSnapshot(payload.snapshot, payload.from);
				} else {
					listener(event.payload as GuardSnapshot);
				}
			}).then((off) => {
				if (active) unlisten = off;
				else off();
			}).catch(() => undefined);
			return () => {
				active = false;
				unlisten?.();
				unlisten = null;
			};
		}
	});
	if (!isTauri()) return () => {};
	try {
		executionGuardStore.applyLocalSnapshot(await sendGuardAction(null, { op: 'state' }));
	} catch {
		// Link non ancora pronto: lo store parte dallo stato locale.
	}
	await executionGuardStore.syncWithPeers();
	lastSignature = guardLocalClaimsSignature();
	return () => {
		initialized = false;
		unlisten?.();
		unlisten = null;
		executionGuardStore.dispose();
	};
}

/** Da chiamare in un effetto quando la firma dei reclami cambia. */
export function syncExecutionGuardIfChanged(): void {
	const signature = guardLocalClaimsSignature();
	if (signature === lastSignature) return;
	lastSignature = signature;
	untrack(() => { void executionGuardStore.syncWithPeers(); });
}

/** Reclami locali da pubblicare nello snapshot della macchina. */
export function executionClaimsForSnapshot(): ExecutionClaim[] {
	ensureGuardHost();
	return executionGuardStore.localClaims();
}

/** Scelte note da pubblicare nello snapshot: al ritorno allineano le copie. */
export function executionChoicesForSnapshot(): ExecutionChoice[] {
	ensureGuardHost();
	return Object.values(executionGuardStore.knownChoices());
}

function blockedMessage(decision: GuardDecision, branch: string, machineName: (machineId: string, claim?: ExecutionClaim) => string): string {
	switch (decision.kind) {
		case 'offline':
			return m.execution_guard_blocked_offline({
				branch,
				machine: machineName(decision.execution.machineId, decision.execution)
			});
		case 'conflict':
			return m.execution_guard_blocked_conflict({ branch });
		case 'busy':
			return m.execution_guard_blocked_busy({
				branch,
				machine: machineName(decision.execution.machineId, decision.execution),
				title: decision.execution.title?.trim() || decision.execution.laneId || decision.execution.id
			});
		case 'reuse':
			return m.execution_guard_blocked_busy({
				branch,
				machine: machineName(decision.execution.machineId, decision.execution),
				title: decision.execution.title?.trim() || decision.execution.laneId || decision.execution.id
			});
		default:
			return m.execution_guard_blocked_conflict({ branch });
	}
}

export interface SessionGuardOutcome {
	allow: boolean;
	claimId?: string;
	release?: () => Promise<void>;
	decision?: GuardDecision;
	notice?: string;
}

/**
 * Controllo prima del preflight di un prompt (S69). Continuare la sessione
 * gia' al lavoro e' riuso; un avvio nuovo deposita il reclamo e attende la
 * conferma esplicita se il ramo e' occupato su una macchina scollegata.
 */
export async function guardSessionStart(session: GuardSessionLike): Promise<SessionGuardOutcome> {
	ensureGuardHost();
	const project = projectStore.projects.find((candidate) => candidate.id === session.projectKey);
	if (!project || project.external) return { allow: true };
	const laneId = session.laneId ?? MAIN_LANE_ID;
	const lane = laneFor(project, laneId);
	if (lane?.kind === 'lab') return { allow: true };
	const self = selfMachineId();
	const machineId = executionMachineFor(project, self);
	const branch = branchForLane(project, laneId, lane);
	const projectKey = guardProjectKey(project);
	const key = executionKey(projectKey, branch);
	const claimId = executionClaimId(machineId, key, laneId);
	const target: GuardTarget = {
		machineId,
		laneId,
		sessionId: session.sessionId ?? null
	};
	const claim = makeClaim({
		id: claimId,
		projectKey,
		branch,
		machineId,
		machineName: machineNameOf(machineId, self),
		laneId,
		sessionId: session.sessionId ?? null,
		title: lane?.title?.trim() || project.name,
		startedAt: logicalClock.now(),
		source: 'session'
	});
	const outcome = await executionGuardStore.acquire({
		claim,
		target,
		mode: 'session',
		confirmForce: true
	});
	if (outcome.kind === 'acquired') {
		return {
			allow: true,
			claimId: outcome.claim.id,
			release: () => executionGuardStore.release(claimId)
		};
	}
	if (outcome.kind === 'reuse' && outcome.sameTarget) return { allow: true };
	const decision = outcome.kind === 'blocked' ? outcome.decision : {
		kind: 'reuse' as const,
		execution: outcome.kind === 'reuse' ? outcome.execution : claim,
		sameTarget: false
	};
	return {
		allow: false,
		decision,
		notice: blockedMessage(decision, executionBranch(branch), (id, holder) => executionGuardStore.machineName(id, holder))
	};
}

/**
 * Lavoro gia' in corso sul ramo a schermo, ma in un'altra corsia o macchina:
 * la vista va portata li'. La scheda «nuovo ramo» non ha ancora un ramo e qui
 * varrebbe come main: con main al lavoro non si riusciva ad aprirla (RAM-029).
 */
export function executionElsewhere(project: Project): ExecutionClaim | null {
	const { lane } = project;
	if (project.external || lane.kind === 'lab' || branchDrafts.get(project.id, lane.laneId)) return null;
	const key = executionKey(guardProjectKey(project), branchForLane(project, lane.laneId, lane));
	const target = { machineId: executionMachineFor(project, selfMachineId()), laneId: lane.laneId };
	const decision = executionGuardStore.decide(key, target, 'session');
	return decision.kind === 'reuse' && !decision.sameTarget ? decision.execution : null;
}

export interface TaskGuardInput {
	project: Project;
	laneId: string;
	lane?: Pick<AgentLane, 'branch' | 'title'> | null;
	task?: Pick<StudioTask, 'id' | 'title' | 'prompt' | 'projectPath'> | null;
	/** Avvio automatico / coda: mai forza automatica, mai attesa di dialogo. */
	auto?: boolean;
	/** Avvio da comando remoto: l'esito torna a chi ha chiesto, senza dialogo locale. */
	remote?: boolean;
}

export interface TaskGuardLease {
	claim: ExecutionClaim;
	/** Rilascia il reclamo (la sessione viva lo riprende con lo stesso id). */
	release: () => Promise<void>;
	/** Lo registra come reclamo esplicito finche' il terminale non torna fermo. */
	keepExplicit: () => void;
}

export type TaskGuardOutcome =
	| { kind: 'acquired'; lease: TaskGuardLease; claim: ExecutionClaim }
	| { kind: 'blocked'; decision: GuardDecision; reason: string };

/**
 * Controllo all'avvio di un task (manuale o coda) dentro la corsia scelta:
 * copre anche gli avvii che non passano dal prompt della chat.
 */
export async function acquireTaskExecution(input: TaskGuardInput): Promise<TaskGuardOutcome> {
	ensureGuardHost();
	const { project, laneId, lane, task } = input;
	const self = selfMachineId();
	const machineId = executionMachineFor(project, self);
	const branch = branchForLane(project, laneId, lane);
	const projectKey = guardProjectKey(project);
	const key = executionKey(projectKey, branch);
	const claimId = executionClaimId(machineId, key, laneId);
	const title = task?.title?.trim() || lane?.title?.trim() || project.name;
	const claim = makeClaim({
		id: claimId,
		projectKey,
		branch,
		machineId,
		machineName: machineNameOf(machineId, self),
		laneId,
		taskId: task?.id ?? null,
		title,
		startedAt: logicalClock.now(),
		source: 'task'
	});
	const outcome = await executionGuardStore.acquire({
		claim,
		mode: input.auto ? 'queue' : 'task',
		confirmForce: !input.auto && !input.remote
	});
	if (outcome.kind === 'acquired') {
		return {
			kind: 'acquired',
			claim: outcome.claim,
			lease: {
				claim: outcome.claim,
				release: () => executionGuardStore.release(claimId),
				keepExplicit: () => executionGuardStore.register(outcome.claim)
			}
		};
	}
	const decision = outcome.kind === 'blocked'
		? outcome.decision
		: { kind: 'busy' as const, execution: outcome.kind === 'reuse' ? outcome.execution : claim };
	return {
		kind: 'blocked',
		decision,
		reason: blockedMessage(decision, executionBranch(branch), (id, holder) => executionGuardStore.machineName(id, holder))
	};
}

/** Rilascia il reclamo esplicito di una corsia rimasta su un terminale fermo. */
export function releaseTerminalGuardClaim(project: Project, laneId: string): void {
	const self = selfMachineId();
	const lane = laneFor(project, laneId);
	const branch = branchForLane(project, laneId, lane);
	const projectKey = guardProjectKey(project);
	const key = executionKey(projectKey, branch);
	const machineId = executionMachineFor(project, self);
	void executionGuardStore.release(executionClaimId(machineId, key, laneId));
}
