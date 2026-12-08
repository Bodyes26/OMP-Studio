// Routing deterministico della coda task verso le corsie (Gate R27 / PLAN W09).
//
// Decisioni pure, senza rune ne' Tauri: la coda deve poter essere verificata
// dagli smoke test con il solo type-stripping di Node.
//
// Invarianti difese qui:
// 1. La coda `.omp/tasks.json` vive soltanto nella radice canonica del
//    progetto: nessuna corsia worktree legge o scrive una coda locale.
// 2. Click su un task: `Principale` libera -> `Principale`; `Principale` al
//    lavoro -> prompt esplicito. `Shift` + click -> nuova corsia senza dialog.
// 3. La corsia visibile non riceve task per osmosi: il bersaglio e' sempre
//    `Principale` oppure una corsia creata apposta per quel task.
// 4. Auto-dispatch: un solo slot worktree automatico per progetto, occupato
//    fino ad archiviazione (integrazione o rifiuto). Corsie manuali attive
//    mettono in pausa l'auto-avvio.
// 5. Soft-cap: dal terzo agente simultaneo la creazione richiede conferma.

import { normalizeProjectPath } from '#lib/utils/paths.ts';
import { MAIN_LANE_ID, type LaneOrigin, type LaneStatus } from '#lib/types/lanes.ts';

/** Agenti simultanei oltre i quali la creazione chiede conferma esplicita. */
export const CONCURRENCY_SOFT_CAP = 2;

export interface LaneDispatchSnapshot {
	laneId: string;
	title: string;
	origin: LaneOrigin;
	status: LaneStatus;
	/** L'agente della corsia sta lavorando o attende una risposta. */
	busy: boolean;
	/**
	 * Motivo per cui la corsia e' ferma senza un agente al lavoro (quota
	 * esaurita): `busy` resta vero, ma un altro worktree non risolverebbe
	 * niente e l'avvio automatico deve dirlo invece di aggirarlo.
	 */
	blockedBy?: string | null;
	/** Un processo omp e' vivo in questa corsia (PTY o RPC). */
	liveProcess?: boolean;
	model?: { provider?: string | null; id?: string | null } | null;
	kind?: 'git' | 'lab';
}

export interface QueueRouteInput {
	/** `Shift` + click: nuova corsia isolata senza passare dal dialog. */
	shiftKey?: boolean;
	/**
	 * Avvio senza una finestra a cui chiedere (telefono, accesso agenti):
	 * Principale libera -> Principale; occupata da un agente -> worktree
	 * nuovo; ferma per altro motivo -> blocco con il motivo.
	 */
	unattended?: boolean;
	lanes: readonly LaneDispatchSnapshot[];
	/** Il progetto ha una radice canonica su cui creare worktree. */
	worktreeCapable: boolean;
}

export type QueueRoute =
	| { kind: 'main' }
	| { kind: 'new-lane'; confirmConcurrency: boolean }
	| { kind: 'prompt'; confirmConcurrency: boolean }
	| { kind: 'blocked'; reason: 'no-worktree-support' }
	| { kind: 'blocked'; reason: 'main-blocked'; detail: string };

export type AutoDispatchHold =
	| 'auto-slot-busy'
	| 'manual-lanes-active'
	| 'no-worktree-support'
	| 'main-blocked';

/**
 * Perche' un avvio e' finito dove e' finito: lo leggono il client
 * dell'accesso agenti e l'avviso nella sessione.
 * - `main_idle`: Principale senza turno ne' consegna in corso;
 * - `main_busy`: un altro agente lavora (o sta partendo) sulla Principale;
 * - `new_lane_requested` / `lane_requested`: destinazione chiesta da chi avvia;
 * - `resume`: ripresa nella sessione del task.
 */
export type DispatchReason = 'main_idle' | 'main_busy' | 'new_lane_requested' | 'lane_requested' | 'resume';

export interface DispatchChoice {
	laneId: string;
	destination: 'main' | 'worktree';
	reason: DispatchReason;
}

export type AutoDispatchDecision =
	| { kind: 'main' }
	| { kind: 'new-lane' }
	| { kind: 'wait'; reason: AutoDispatchHold };

export interface ConcurrencyWarning {
	/** Agenti gia' attivi, quello in arrivo escluso. */
	activeAgents: number;
	lanes: Array<{ title: string; isMain: boolean; model: string | null; liveProcess: boolean }>;
}

export interface QueueRootResolution {
	path: string | null;
	/** La richiesta puntava a un workspace diverso dalla radice canonica. */
	redirected: boolean;
}

function isLaneActive(lane: LaneDispatchSnapshot): boolean {
	return lane.status !== 'archived' && lane.status !== 'closed' && lane.kind !== 'lab';
}

/** Corsie che tengono impegnato un agente: le archiviate non contano. */
export function activeLanes(
	lanes: readonly LaneDispatchSnapshot[]
): LaneDispatchSnapshot[] {
	return lanes.filter(isLaneActive);
}

export function isMainBusy(lanes: readonly LaneDispatchSnapshot[]): boolean {
	const main = lanes.find((lane) => lane.laneId === MAIN_LANE_ID);
	return main?.busy === true;
}

/** Principale ferma senza un agente al lavoro: il motivo, altrimenti `null`. */
export function mainBlockedBy(lanes: readonly LaneDispatchSnapshot[]): string | null {
	const main = lanes.find((lane) => lane.laneId === MAIN_LANE_ID);
	return main?.busy === true && main.blockedBy ? main.blockedBy : null;
}

/**
 * La coda e' una proprieta' del progetto, non della corsia. Il percorso di un
 * worktree non puo' diventare la chiave della coda: sarebbe un secondo
 * `.omp/tasks.json` dentro la cartella sorella, invisibile alla Principale.
 */
export function resolveQueueRoot(
	project: { canonicalProjectPath: string | null },
	requestedPath?: string | null
): QueueRootResolution {
	const canonical = project.canonicalProjectPath?.trim() ? project.canonicalProjectPath : null;
	if (!canonical) return { path: null, redirected: false };
	if (!requestedPath || !requestedPath.trim()) return { path: canonical, redirected: false };
	const redirected =
		normalizeProjectPath(requestedPath).toLowerCase() !==
		normalizeProjectPath(canonical).toLowerCase();
	return { path: canonical, redirected };
}

/** Vero quando l'agente in arrivo sarebbe il terzo (o oltre) del progetto. */
export function shouldWarnConcurrency(activeAgentCount: number): boolean {
	return activeAgentCount >= CONCURRENCY_SOFT_CAP;
}

function formatModel(lane: LaneDispatchSnapshot): string | null {
	const provider = lane.model?.provider?.trim() || '';
	const id = lane.model?.id?.trim() || '';
	if (provider && id) return `${provider}/${id}`;
	return id || provider || null;
}

/**
 * Riepilogo mostrato prima di superare il soft-cap: modelli/provider impegnati
 * e corsie con un processo omp ancora vivo.
 */
export function buildConcurrencyWarning(
	lanes: readonly LaneDispatchSnapshot[]
): ConcurrencyWarning {
	const active = activeLanes(lanes);
	return {
		activeAgents: active.length,
		lanes: active.map((lane) => ({
			title: lane.title,
			isMain: lane.laneId === MAIN_LANE_ID,
			model: formatModel(lane),
			liveProcess: lane.liveProcess === true
		}))
	};
}

/**
 * Click (o `Shift` + click) su un task in coda.
 *
 * Il bersaglio non dipende mai dalla corsia visibile: o `Principale`, o una
 * corsia nuova. Una corsia secondaria gia' aperta non riceve un task che
 * l'utente non le ha assegnato esplicitamente.
 */
export function decideQueueRoute(input: QueueRouteInput): QueueRoute {
	const active = activeLanes(input.lanes);
	const confirmConcurrency = shouldWarnConcurrency(active.length);

	if (input.shiftKey) {
		if (!input.worktreeCapable) return { kind: 'blocked', reason: 'no-worktree-support' };
		return { kind: 'new-lane', confirmConcurrency };
	}
	if (!isMainBusy(active)) return { kind: 'main' };
	if (input.unattended) {
		const blocked = mainBlockedBy(active);
		if (blocked) return { kind: 'blocked', reason: 'main-blocked', detail: blocked };
	}
	if (!input.worktreeCapable) return { kind: 'blocked', reason: 'no-worktree-support' };
	return { kind: 'prompt', confirmConcurrency };
}

/**
 * Auto-dispatch del primo task in coda.
 *
 * Con `Principale` occupata nasce al massimo **una** corsia worktree
 * automatica: finche' quella corsia non viene archiviata (integrata o
 * rifiutata) i task restanti aspettano. Le corsie create a mano sospendono
 * del tutto l'auto-avvio: l'utente sta gia' governando la concorrenza.
 */
export function decideAutoDispatch(input: QueueRouteInput): AutoDispatchDecision {
	const active = activeLanes(input.lanes);
	if (!isMainBusy(active)) return { kind: 'main' };
	if (mainBlockedBy(active)) return { kind: 'wait', reason: 'main-blocked' };
	if (!input.worktreeCapable) return { kind: 'wait', reason: 'no-worktree-support' };

	const secondary = active.filter((lane) => lane.laneId !== MAIN_LANE_ID);
	if (secondary.some((lane) => lane.origin === 'manual')) {
		return { kind: 'wait', reason: 'manual-lanes-active' };
	}
	if (secondary.some((lane) => lane.origin === 'auto')) {
		return { kind: 'wait', reason: 'auto-slot-busy' };
	}
	return { kind: 'new-lane' };
}

/**
 * Riserva della Principale per progetto, presa dall'host nel momento in cui
 * decide di consegnarle un task e rilasciata quando la consegna si chiude
 * (da li' in poi la sessione stessa risulta al lavoro). Due avvii che
 * arrivano insieme non possono vedere entrambi la Principale libera: il
 * secondo trova la riserva e la tratta come un agente al lavoro.
 */
export class MainLaneReservations {
	private readonly held = new Map<string, string>();

	/** Vero se la riserva e' presa ora (o era gia' di `holder`). */
	tryReserve(projectId: string, holder: string): boolean {
		const current = this.held.get(projectId);
		if (current !== undefined && current !== holder) return false;
		this.held.set(projectId, holder);
		return true;
	}

	release(projectId: string, holder: string): void {
		if (this.held.get(projectId) === holder) this.held.delete(projectId);
	}

	isReserved(projectId: string): boolean {
		return this.held.has(projectId);
	}
}

export const mainLaneReservations = new MainLaneReservations();
