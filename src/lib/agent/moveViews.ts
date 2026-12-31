/**
 * Lo spostamento di una chat visto da ogni finestra (R-MI-102).
 *
 * Lo guida una finestra sola, quella che l'ha chiesto (`sessionMove`): qui il
 * suo stato diventa dati, parte per le altre macchine e torna come risposta.
 * Chi riceve non decide nulla: mostra la stessa superficie e rimanda il clic.
 *
 * Lo stato si ripete ogni pochi secondi e scade: se la finestra che guida si
 * chiude, le altre non restano con un velo che nessuno puo' piu' togliere.
 */

import { invoke, listen } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import { laneSessionKey } from '#lib/agent/sessionRegistry.ts';
import { machineTrueId } from '#lib/stores/copyMove.ts';
import { machineName } from '#lib/stores/projectMachines.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import {
	answerMoveDecision,
	cancelMoveDecision,
	dismissMoveOutcome,
	interruptAndMove,
	liveMoves,
	moveOutcomesFor,
	saveFilesAndContinue,
	subscribeMoves,
	undoMovedChanges,
	type LiveMove,
	type MoveDecisionRequest,
	type MoveOutcome,
	type MoveOutcomeTone
} from './sessionMove.ts';

/** Una corsia su una macchina, con gli id che valgono su quella macchina. */
export interface MoveEnd {
	machine: string;
	name: string;
	projectId: string;
	laneId: string;
}

export interface MoveOutcomeView {
	tone: MoveOutcomeTone;
	title: string;
	body?: string;
	detail?: string;
	dismiss?: string;
	surface: 'stage' | 'strip';
	fromOnly: boolean;
	locks: boolean;
	waiting?: string;
	actions: { label: string; primary: boolean; local?: 'git-from' | 'git-to' }[];
}

export interface MoveView {
	id: string;
	from: MoveEnd;
	to: MoveEnd;
	sessionId: string;
	request?: MoveDecisionRequest;
	outcome?: MoveOutcomeView;
	arrived?: { count: number; canUndo: boolean };
}

export type MoveAct =
	| { kind: 'continue'; model: string | null }
	| { kind: 'cancel' | 'interrupt' | 'save' | 'dismiss' | 'undo' }
	| { kind: 'outcome'; index: number }
	/** Nella finestra in cui si preme: apre Git su una delle due copie. */
	| { kind: 'git'; side: 'from' | 'to' };

export type MoveSide = 'from' | 'to';
export type MoveMode = 'stage' | 'strip' | 'pill' | 'line';

export interface LaneMove {
	view: MoveView;
	side: MoveSide;
	mode: MoveMode;
}

const HEARTBEAT_MS = 10_000;
const EXPIRES_MS = 35_000;

/**
 * Dove si vede uno spostamento. Le attese lunghe lasciano leggere la chat; una
 * domanda che riguarda solo la partenza, all'arrivo e' appena un annuncio.
 */
export function moveMode(view: MoveView, side: MoveSide): MoveMode | null {
	const { request, outcome } = view;
	if (request) {
		const { block } = request;
		if (request.interrupt) {
			if (side === 'to') return 'pill';
			return block?.reason === 'agent' && request.interrupt === 'available' ? 'strip' : 'stage';
		}
		if (!block) return request.phase === 'running' || side === 'from' ? 'stage' : 'pill';
		if (block.reason === 'agent' || block.reason === 'question') return 'strip';
		if (block.reason === 'offline') return side === 'from' ? 'stage' : null;
		if (block.reason === 'model') return side === 'from' ? 'stage' : 'pill';
		return 'stage';
	}
	if (outcome) return outcome.fromOnly && side === 'to' ? null : outcome.surface;
	return view.arrived ? 'line' : null;
}

// Vista di uno spostamento guidato da qui.

function endOf(project: Project, laneId: string): MoveEnd {
	const local = machineTrueId(project.machineId) === linkStore.status.machineId;
	return {
		machine: machineTrueId(project.machineId),
		name: (local && linkStore.status.name) || machineName(project.machineId),
		projectId: project.hostProjectId ?? project.id,
		laneId
	};
}

function outcomeView(outcome: MoveOutcome): MoveOutcomeView {
	return {
		tone: outcome.tone,
		title: outcome.title,
		body: outcome.body,
		detail: outcome.detail,
		dismiss: outcome.dismiss,
		surface: outcome.surface ?? 'strip',
		fromOnly: outcome.fromOnly ?? false,
		locks: outcome.locks ?? false,
		waiting: outcome.waiting,
		actions: outcome.actions.map(({ label, primary, local }) => ({ label, primary: primary ?? false, local }))
	};
}

/** Con la macchina davanti: gli id restano distinti anche sulle altre. */
const viewId = (move: LiveMove) => `${linkStore.status.machineId}:${move.id}`;

function viewOf(move: LiveMove): MoveView {
	return {
		id: viewId(move),
		from: endOf(move.from, move.from.lane.laneId),
		to: endOf(move.to, move.toLane),
		sessionId: move.sessionId,
		request: move.request,
		outcome: move.outcome && outcomeView(move.outcome),
		arrived: move.arrived && { count: move.arrived.count, canUndo: move.arrived.undo !== null }
	};
}

// Viste ricevute dalle altre macchine.

const remote = new Map<string, { view: MoveView; at: number }>();
/** Ultimo numero visto per id: due messaggi in rete possono superarsi. */
const received = new Map<string, number>();
const listeners = new Set<() => void>();
let sweeper: ReturnType<typeof setInterval> | undefined;
let onArrived: ((view: MoveView) => void) | null = null;

function emit(): void {
	for (const listener of listeners) listener();
}

/** Ogni cambiamento, di qui o di un'altra macchina. */
export function subscribeLaneMoves(listener: () => void): () => void {
	listeners.add(listener);
	const stop = subscribeMoves(listener);
	return () => {
		listeners.delete(listener);
		stop();
	};
}

/** La copia locale di un'estremita', se questa finestra ce l'ha. */
export function projectAt(end: MoveEnd): Project | undefined {
	return projectStore.projects.find((project) =>
		machineTrueId(project.machineId) === end.machine && (project.hostProjectId ?? project.id) === end.projectId);
}

function keyAt(end: MoveEnd): string | null {
	const project = projectAt(end);
	return project ? laneSessionKey(project.id, end.laneId) : null;
}

const RANK: Record<MoveMode, number> = { stage: 0, strip: 1, pill: 2, line: 3 };

/** Cosa mostrare in una corsia: al massimo un pannello, un annuncio e una riga. */
export function laneMoves(laneKey: string): { panel?: LaneMove; pill?: LaneMove; line?: LaneMove } {
	const found: LaneMove[] = [];
	for (const view of [...liveMoves().map(viewOf), ...[...remote.values()].map((entry) => entry.view)]) {
		const side: MoveSide | null = keyAt(view.from) === laneKey ? 'from' : keyAt(view.to) === laneKey ? 'to' : null;
		const mode = side && moveMode(view, side);
		if (side && mode) found.push({ view, side, mode });
	}
	// Esiti che riguardano solo questa corsia, senza un'altra estremita'.
	const own = moveOutcomesFor(laneKey).findLast((row) => !row.pair);
	if (own) {
		const here: MoveEnd = { machine: '', name: '', projectId: '', laneId: laneKey };
		const view: MoveView = {
			id: `${linkStore.status.machineId}:o${own.id}`, from: here, to: here, sessionId: '', outcome: outcomeView(own)
		};
		found.push({ view, side: 'from', mode: view.outcome!.surface });
	}
	// Una richiesta aperta viene prima dell'esito del tentativo precedente.
	found.sort((a, b) => Number(!a.view.request) - Number(!b.view.request) || RANK[a.mode] - RANK[b.mode]);
	return {
		panel: found.find((move) => move.mode === 'stage' || move.mode === 'strip'),
		pill: found.find((move) => move.mode === 'pill'),
		line: found.find((move) => move.mode === 'line')
	};
}

// Risposte.

async function perform(id: string, act: MoveAct): Promise<void> {
	const local = id.slice(id.lastIndexOf(':') + 1);
	const number = Number(local.slice(1));
	if (local.startsWith('d')) {
		switch (act.kind) {
			case 'continue': return answerMoveDecision(number, act);
			case 'cancel': return cancelMoveDecision(number);
			case 'interrupt': return interruptAndMove(number);
			case 'save': return saveFilesAndContinue(number);
		}
		return;
	}
	const move = liveMoves().find((candidate) => candidate.id === local);
	if (act.kind === 'undo') {
		if (move?.arrived?.undo != null) await undoMovedChanges(move.key, move.arrived.undo);
		return;
	}
	if (move?.outcome) {
		if (act.kind === 'dismiss') dismissMoveOutcome(move.key, move.outcome.id);
		else if (act.kind === 'outcome') await move.outcome.actions[act.index]?.run?.();
	}
}

/** Esegue il clic: qui se lo spostamento e' di questa finestra, altrimenti da chi lo guida. */
export async function runMoveAct(move: LaneMove, act: MoveAct): Promise<void> {
	const { view } = move;
	if (act.kind === 'git') {
		const project = projectAt(view[act.side]);
		if (!project) return;
		projectStore.setActive(project.id);
		window.dispatchEvent(new CustomEvent('studio-show-git'));
		return;
	}
	const owner = view.id.slice(0, view.id.lastIndexOf(':'));
	if (remote.has(view.id)) {
		await invoke('link_host_action', { command: { kind: 'move_answer', id: view.id, act } }, { machine: owner });
		return;
	}
	// Un esito solo locale non e' fra gli spostamenti condivisi.
	const alone = moveOutcomesFor(view.from.laneId).find((row) => view.id.endsWith(`:o${row.id}`));
	if (alone) {
		if (act.kind === 'dismiss') dismissMoveOutcome(view.from.laneId, alone.id);
		else if (act.kind === 'outcome') await alone.actions[act.index]?.run?.();
		return;
	}
	await perform(view.id, act);
}

// Invio alle altre macchine.

const sent = new Map<string, string>();
let sequence = Date.now();
let heartbeat: ReturnType<typeof setInterval> | undefined;
let queued = false;

/** Gli orologi delle macchine non coincidono: viaggiano le durate. */
function shiftTimes(view: MoveView, shift: (value: number) => number): MoveView {
	if (!view.request) return view;
	const { waitingSince, startedAt } = view.request;
	return {
		...view,
		request: {
			...view.request,
			waitingSince: waitingSince === null ? null : shift(waitingSince),
			startedAt: startedAt === undefined ? undefined : shift(startedAt)
		}
	};
}

function post(machines: string[], id: string, view: MoveView | null): void {
	const now = Date.now();
	const command = { kind: 'move_state', id, seq: ++sequence, view: view && shiftTimes(view, (time) => now - time) };
	for (const machine of machines) {
		// Uno Studio precedente non conosce il comando: li' lo spostamento non
		// si vede, come prima, ma prosegue.
		void invoke('link_host_action', { command }, { machine }).catch(() => {});
	}
}

function share(repeat = false): void {
	const machines = linkStore.status.peers.filter((peer) => peer.online && peer.compatible).map((peer) => peer.id);
	const views = liveMoves().map(viewOf);
	const present = new Set(views.map((view) => view.id));
	for (const id of [...sent.keys()]) {
		if (present.has(id)) continue;
		sent.delete(id);
		post(machines, id, null);
	}
	for (const view of views) {
		const text = JSON.stringify(view);
		if (!repeat && sent.get(view.id) === text) continue;
		sent.set(view.id, text);
		post(machines, view.id, view);
	}
	if (views.length > 0) heartbeat ??= setInterval(() => share(true), HEARTBEAT_MS);
	else {
		clearInterval(heartbeat);
		heartbeat = undefined;
	}
}

export interface MoveMessage {
	peer: string | null;
	command:
		| { kind: 'move_state'; id: string; seq: number; view: MoveView | null }
		| { kind: 'move_answer'; id: string; act: MoveAct };
}

/** Un messaggio di un'altra macchina. Esportata per le prove. */
export function receiveMove({ peer, command }: MoveMessage): void {
	if (!peer) return;
	if (command.kind === 'move_answer') {
		if (command.id.startsWith(`${linkStore.status.machineId}:`)) {
			void perform(command.id, command.act)
				.catch((error) => studioLog.warn('session', `risposta allo spostamento non eseguita: ${String(error)}`));
		}
		return;
	}
	const { id, seq, view } = command;
	// Ogni macchina parla solo dei propri spostamenti.
	if (!id.startsWith(`${peer}:`) || seq <= (received.get(id) ?? 0)) return;
	received.set(id, seq);
	const now = Date.now();
	if (!view) remote.delete(id);
	else {
		const known = remote.has(id);
		remote.set(id, { view: shiftTimes(view, (age) => now - age), at: now });
		if (!known && view.arrived) onArrived?.(view);
	}
	watchExpiry();
	emit();
}

function watchExpiry(): void {
	if (remote.size > 0) sweeper ??= setInterval(sweep, 5_000);
	else {
		clearInterval(sweeper);
		sweeper = undefined;
	}
}

function sweep(): void {
	const limit = Date.now() - EXPIRES_MS;
	const before = remote.size;
	for (const [id, entry] of remote) if (entry.at < limit) remote.delete(id);
	if (remote.size === before) return;
	watchExpiry();
	emit();
}

/**
 * Collega questa finestra alle altre. `arrived` parte quando una chat spostata
 * da un'altra finestra e' arrivata: chi la guardava la segue.
 */
export async function initMoveSharing(arrived: (view: MoveView) => void): Promise<() => void> {
	onArrived = arrived;
	const stop = subscribeMoves(() => {
		if (queued) return;
		queued = true;
		queueMicrotask(() => {
			queued = false;
			share();
		});
	});
	const unlisten = await listen<MoveMessage>('link:move', (event) => receiveMove(event.payload));
	return () => {
		stop();
		unlisten();
		onArrived = null;
		clearInterval(heartbeat);
		clearInterval(sweeper);
		heartbeat = sweeper = undefined;
	};
}
