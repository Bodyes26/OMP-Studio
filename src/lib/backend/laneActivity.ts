/**
 * Logica pura del riepilogo «corsie occupate da un'altra macchina» (R-MI-18).
 *
 * Perché un file a parte: `link.svelte.ts` tocca Tauri e non si può caricare
 * nei test Node, mentre queste due regole sono quelle che sbagliano davvero —
 * scartare un riepilogo arrivato in ritardo e decidere se una corsia è
 * occupata. Le altre restano nel componente, che le consuma.
 */

export interface LaneActivity {
	projectId: string;
	laneId: string;
	working: boolean;
	/** Una domanda dell'agente aspetta risposta. */
	question?: boolean;
	/** Epoch ms fino a cui la corsia resta impegnata anche senza un run vivo. */
	heldUntil?: number | null;
	peerIds?: string[];
}

export interface LaneActivitySnapshot {
	revision: number;
	lanes: LaneActivity[];
}

export const NO_ACTIVITY: LaneActivitySnapshot = { revision: -1, lanes: [] };

/**
 * Un riepilogo vale solo se è più recente di quello in mano: evento e lettura
 * iniziale possono incrociarsi, e un pacchetto vecchio non deve riportare
 * indietro la vista mostrando una corsia ferma che nel frattempo lavora.
 * Un riepilogo malformato lascia intatto lo stato precedente.
 */
export function mergeActivity(
	current: LaneActivitySnapshot,
	next: LaneActivitySnapshot | null | undefined
): LaneActivitySnapshot {
	if (!next || typeof next.revision !== 'number' || !Array.isArray(next.lanes)) return current;
	if (next.revision < current.revision) return current;
	return { revision: next.revision, lanes: next.lanes };
}

/** La corsia sta lavorando per un'altra macchina. */
export function laneWorkingRemotely(
	snapshot: LaneActivitySnapshot,
	projectId: string,
	laneId: string
): boolean {
	return snapshot.lanes.some(
		(lane) => lane.projectId === projectId && lane.laneId === laneId && lane.working
	);
}

/** Un agente guidato da un'altra macchina aspetta una risposta in questa corsia. */
export function laneQuestionRemotely(
	snapshot: LaneActivitySnapshot,
	projectId: string,
	laneId: string
): boolean {
	return snapshot.lanes.some(
		(lane) => lane.projectId === projectId && lane.laneId === laneId && lane.question === true
	);
}

/**
 * La corsia è impegnata da un'altra macchina: l'agente lavora, aspetta una
 * risposta, oppure `heldUntil` non è passato (messaggio appena partito, turno
 * finito da un istante e possibile invio successivo). Una vista aperta e ferma
 * non conta: bloccava la coda finché l'altro computer restava sulla chat.
 */
export function laneBusyRemotely(
	snapshot: LaneActivitySnapshot,
	projectId: string,
	laneId: string,
	now = Date.now()
): boolean {
	return snapshot.lanes.some(
		(lane) => lane.projectId === projectId && lane.laneId === laneId &&
			(lane.working || lane.question === true || (lane.heldUntil ?? 0) > now)
	);
}

/** Prossima scadenza di `heldUntil`: nessun evento la annuncia, serve un timer. */
export function nextActivityExpiry(snapshot: LaneActivitySnapshot, now: number): number | null {
	let next: number | null = null;
	for (const { heldUntil } of snapshot.lanes) {
		if (typeof heldUntil === 'number' && heldUntil > now && (next === null || heldUntil < next)) next = heldUntil;
	}
	return next;
}
