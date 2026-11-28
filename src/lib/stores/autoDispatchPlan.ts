/**
 * Cosa scrivere cambiando l'interruttore dell'auto-avvio (F20, RV-F4).
 *
 * Puro, senza store: lo usano la coda rapida, il popover e gli smoke test, e
 * un errore qui lascia due macchine accese sullo stesso progetto — cioe' lo
 * stesso task avviato due volte.
 */

/** La copia che l'interruttore mostra, ridotta a cio' che serve. */
export interface AutoDispatchCopy {
	/** Id della tessera in questa finestra. */
	id: string;
	/** La copia vive su questa macchina. */
	local: boolean;
	/** L'interruttore di quella copia e' acceso adesso. */
	autoDispatch: boolean;
	/** Macchina che possiede la copia (`local` o assente per questa). */
	machineId?: string;
	/** Id del progetto sull'host, per le copie remote. */
	hostProjectId?: string;
}

/** Cio' che basta di un progetto per costruirne la riga. */
export interface CopyLike {
	id: string;
	machineId?: string;
	hostProjectId?: string;
	autoDispatch: boolean;
}

/**
 * La riga dell'interruttore per una copia: `local` e' derivato qui e non da
 * chi chiama, cosi' coda rapida e popover non possono divergere su chi e'
 * «questa macchina» (`local` letterale: il modulo resta senza Tauri).
 */
export function autoDispatchRow(copy: CopyLike): AutoDispatchCopy {
	return {
		id: copy.id,
		machineId: copy.machineId,
		hostProjectId: copy.hostProjectId,
		local: !copy.machineId || copy.machineId === 'local',
		autoDispatch: copy.autoDispatch
	};
}

/**
 * La copia scelta e, quando si accende, le altre copie accese da spegnere:
 * accendere qui lo spegne altrove, perche' la designazione e' l'interruttore.
 * Spegnere tocca solo la copia scelta: e' la scelta dell'utente, non un
 * conflitto da correggere.
 */
export function autoDispatchPlan(
	copies: readonly AutoDispatchCopy[],
	targetId: string,
	enabled: boolean
): { target: AutoDispatchCopy; others: AutoDispatchCopy[] } | null {
	const target = copies.find((copy) => copy.id === targetId);
	if (!target) return null;
	const others = enabled ? copies.filter((copy) => copy.id !== target.id && copy.autoDispatch) : [];
	return { target, others };
}
