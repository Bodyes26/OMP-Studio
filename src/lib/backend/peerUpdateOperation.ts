/**
 * Identita' delle operazioni di aggiornamento lato interfaccia (S11-U1).
 *
 * Una richiesta di aggiornamento, il suo pacchetto verificato, i suoi eventi e
 * la sua installazione sono la stessa operazione. Queste regole, tenute fuori
 * dai negozi, impediscono che un download o un evento successivo si sostituisca
 * a quello che sta aspettando.
 */

import { m } from '#lib/paraglide/messages.js';

/** Prefisso dei codici d'errore restituiti dal backend (T11-U3). */
const UPDATE_ERROR_PREFIX = 'update-error:';

/**
 * Gli errori dell'updater viaggiano come codici: il testo per l'utente vive
 * nelle chiavi di traduzione del frontend, cosi' segue la lingua scelta qui e
 * non quella del backend. `null` per un errore che non e' un codice.
 */
export function updateErrorCode(error: unknown): string | null {
	const text = typeof error === 'string'
		? error
		: error instanceof Error
			? error.message
			: '';
	if (!text.startsWith(UPDATE_ERROR_PREFIX)) return null;
	return text.slice(UPDATE_ERROR_PREFIX.length) || null;
}

/** Testo localizzato di un codice d'errore dell'updater; `null` se non lo e'. */
export function updateErrorText(error: unknown): string | null {
	switch (updateErrorCode(error)) {
		case 'installing': return m.t11w5_update_error_installing();
		case 'busy': return m.t11w5_update_error_busy();
		case 'package-ready': return m.t11w5_update_error_package_ready();
		case 'unknown-remote': return m.t11w5_update_error_unknown_remote();
		case 'download-busy': return m.t11w5_update_error_download_busy();
		case 'prepared': return m.t11w5_update_error_prepared();
		case 'in-progress': return m.t11w5_update_error_in_progress();
		case 'version-unavailable': return m.t11w5_update_error_version_unavailable();
		case 'no-checksum': return m.t11w5_update_error_no_checksum();
		case 'unauthorized': return m.t11w5_update_error_unauthorized();
	}
	return null;
}

/** Fasi dopo le quali l'operazione ha un esito e libera la macchina. */
export function phaseIsTerminal(phase: string | null | undefined): boolean {
	return phase === 'failed' || phase === 'manual' || phase === 'cancelled';
}

/**
 * Gli eventi di un'operazione riguardano solo chi la segue. Un evento senza
 * identificativo viene da un backend precedente: si accetta solo quando
 * un'operazione e' davvero in corso.
 */
export function progressBelongsTo(ownOperationId: string | null, eventOperationId: string | null | undefined): boolean {
	if (!ownOperationId) return false;
	if (!eventOperationId) return true;
	return eventOperationId === ownOperationId;
}

/** Un riscontro remoto appartiene all'operazione che lo ha chiesto. */
export function statusBelongsTo(
	operationId: string,
	status: { operationId?: string | null } | null | undefined
): boolean {
	// Una macchina con una versione precedente non dichiara l'operazione: il
	// suo stato resta valido, altrimenti non si potrebbe piu' aggiornarla.
	if (!status) return false;
	if (!status.operationId) return true;
	return status.operationId === operationId;
}

/** Identificativo opaco per una nuova operazione chiesta da questa finestra. */
export function newUpdateOperationId(): string {
	const random = globalThis.crypto?.randomUUID?.();
	if (random) return random;
	return `studio-update-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Una sola operazione seguita per macchina. Una seconda richiesta riceve
 * `busy` invece di sostituire quella gia' in corso; si libera solo con
 * l'esito della propria operazione, non con un evento qualsiasi.
 */
export class MachineOperationBook {
	private following = new Map<string, string>();

	begin(machineId: string, operationId: string): 'started' | 'busy' {
		const current = this.following.get(machineId);
		if (current && current !== operationId) return 'busy';
		this.following.set(machineId, operationId);
		return 'started';
	}

	has(machineId: string): boolean {
		return this.following.has(machineId);
	}

	current(machineId: string): string | null {
		return this.following.get(machineId) ?? null;
	}

	isCurrent(machineId: string, operationId: string): boolean {
		return this.following.get(machineId) === operationId;
	}

	/** Toglie solo l'operazione che lo chiede: un riscontro tardivo non libera
	 * quella di un'altra richiesta. */
	end(machineId: string, operationId: string): void {
		if (this.following.get(machineId) === operationId) this.following.delete(machineId);
	}
}

/**
 * Un solo download remoto alla volta su questa macchina: un evento tardivo di
 * un'altra richiesta non ne apre un secondo ne' tocca il primo.
 */
export class SingleOperationGate {
	private current: string | null = null;

	claim(operationId: string): 'claimed' | 'same' | 'busy' {
		if (this.current === operationId) return 'same';
		if (this.current !== null) return 'busy';
		this.current = operationId;
		return 'claimed';
	}

	release(operationId: string): void {
		if (this.current === operationId) this.current = null;
	}

	get operationId(): string | null {
		return this.current;
	}
}

/**
 * La riga «avvio» scritta prima della chiamata all'altra macchina (R-MI-88):
 * chi guarda la tessera vede che l'aggiornamento e' partito anche quando la
 * risposta dell'altra macchina tarda.
 */
export function withProvisionalStatus<T>(
	statuses: Record<string, T>,
	machineId: string,
	row: T
): Record<string, T> {
	return { ...statuses, [machineId]: row };
}

/**
 * Toglie la riga provvisoria di questa richiesta, se e' ancora quella. Un
 * riscontro vero arrivato nel frattempo (o quello di un'altra operazione)
 * resta: un esito tardivo non deve cancellare lo stato che l'ha sostituita.
 * `null` quando non c'e' niente da togliere.
 */
export function withoutProvisionalStatus<T extends { operationId?: string | null }>(
	statuses: Record<string, T>,
	machineId: string,
	operationId: string
): Record<string, T> | null {
	const current = statuses[machineId];
	if (!current || current.operationId !== operationId) return null;
	const { [machineId]: _done, ...rest } = statuses;
	return rest;
}
