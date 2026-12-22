/**
 * Handoff locale (OMP-07): decisioni pure per il riepilogo salvato senza
 * modello, compattazione o cambio sessione. Il client manda `handoff` con
 * `local: true` solo se il motore lo espone: `fastModeSupported` compare
 * nella stessa release (19.8.3) e la sua presenza, non il suo valore, e' il
 * segnale di compatibilita'.
 */

export type LocalHandoffResult =
	| { kind: 'saved'; savedPath: string }
	| { kind: 'empty' };

/** Il motore della sessione conosce `handoff` locale (campo presente in get_state). */
export function engineHasLocalHandoff(state: unknown): boolean {
	if (typeof state !== 'object' || state === null || !('fastModeSupported' in state)) return false;
	return typeof state.fastModeSupported === 'boolean';
}

/** Legge la risposta RPC: `{ savedPath }` e' l'unico esito con contenuto. */
export function readLocalHandoffResult(response: unknown): LocalHandoffResult {
	if (typeof response !== 'object' || response === null || !('savedPath' in response)) {
		return { kind: 'empty' };
	}
	const savedPath = response.savedPath;
	if (typeof savedPath === 'string' && savedPath.trim().length > 0) {
		return { kind: 'saved', savedPath };
	}
	return { kind: 'empty' };
}

/** Errori di sessione vuota che alcuni runtime restituiscono invece di `null`. */
export function isLocalHandoffEmptyError(message: string): boolean {
	return (
		/nothing to hand off/i.test(message) ||
		/nothing to compact/i.test(message) ||
		/session too small/i.test(message) ||
		/no messages/i.test(message)
	);
}

/** Il percorso salvato vive sulla macchina del motore: solo qui si puo' aprire. */
export function canOpenLocalHandoffPath(machineId: string, localMachine = 'local'): boolean {
	return machineId === localMachine;
}

/** Copia il percorso cosi' com'e' (vale anche per un file di un'altra macchina). */
export async function copyLocalHandoffPath(
	path: string,
	clipboard: { writeText?: (text: string) => Promise<void> } | undefined =
		typeof navigator !== 'undefined' ? navigator.clipboard : undefined
): Promise<boolean> {
	if (!clipboard || typeof clipboard.writeText !== 'function') return false;
	try {
		await clipboard.writeText(path);
		return true;
	} catch {
		return false;
	}
}
