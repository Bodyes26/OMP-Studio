/**
 * Osservazione pura del ramo e stato dei comandi immediati (RAM-024).
 *
 * Il cambio di ramo si deduce dal solo HEAD osservato: non attribuisce un
 * autore a un checkout esterno. Push e Pull immediati condividono le stesse
 * guardie dello stato del ramo; `null` significa azione disponibile.
 */

export interface BranchObservation {
	/** Primo head valido della sessione: nessun cambio da annunciare. */
	first: boolean;
	changed: boolean;
	head: string;
	from: string;
	to: string;
}

/**
 * Confronta l'ultimo head osservato con quello nuovo. `next` non definito
 * (stato non ancora letto) non cambia nulla; `''` e' HEAD staccato.
 */
export function observeBranchHead(
	previous: string | undefined,
	next: string | undefined
): BranchObservation | null {
	if (next === undefined) return null;
	if (previous === undefined) {
		return { first: true, changed: false, head: next, from: '', to: next };
	}
	return {
		first: false,
		changed: previous !== next,
		head: next,
		from: previous,
		to: next
	};
}

export interface QuickSyncState {
	running: boolean;
	operation: boolean;
	detached: boolean;
	unborn: boolean;
	hasRemote: boolean;
	upstream: string | null;
	upstreamGone: boolean;
}

export type QuickSyncReason =
	| 'running'
	| 'operation'
	| 'detached'
	| 'unborn'
	| 'no_remote'
	| 'no_upstream';

/** Pull immediato: serve un upstream vivo e nessuna operazione in corso. */
export function quickPullReason(state: QuickSyncState): QuickSyncReason | null {
	if (state.running) return 'running';
	if (state.operation) return 'operation';
	if (state.detached) return 'detached';
	if (state.unborn) return 'unborn';
	if (!state.upstream || state.upstreamGone) return 'no_upstream';
	return null;
}

/**
 * Push immediato: con un remote si puo' pubblicare anche senza upstream;
 * senza remote non c'e' dove spingere.
 */
export function quickPushReason(state: QuickSyncState): QuickSyncReason | null {
	if (state.running) return 'running';
	if (state.operation) return 'operation';
	if (state.detached) return 'detached';
	if (state.unborn) return 'unborn';
	if (!state.hasRemote) return 'no_remote';
	return null;
}
