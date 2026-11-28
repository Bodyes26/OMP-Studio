/**
 * Chi puo' avviare la coda di un progetto, adesso (TPR-016, F20, R-MI-13).
 *
 * Due regole si intrecciano e vanno decise in un punto solo:
 * - un progetto con **una copia sola** si comporta come in 1.10.0: i task
 *   programmati partono anche con l'auto-avvio spento (TPR-016). La regola F20
 *   (l'auto-avvio acceso su una macchina sola) si applica solo quando le copie
 *   sono piu' d'una, altrimenti la domanda «chi avvia» non esiste;
 * - la tessera di un progetto che vive su un'altra macchina **non avvia mai**
 *   nulla: la coda la avvia l'host. Senza questo presidio lo stesso task
 *   programmato partirebbe due volte, qui sullo specchio e la' sulla coda vera
 *   (R-MI-13, R-MI-18).
 *
 * Puro e senza store: lo usano `+page.svelte` e gli smoke test, e un errore
 * qui costa un lavoro doppio o una coda ferma.
 */

/** Esito di `dispatchOwner` ridotto a cio' che serve al cancello. */
export interface GateOwner {
	/** La macchina che ha l'auto-avvio acceso, se qualcuna ce l'ha. */
	machineId: string | null;
	/** Il detentore non e' raggiungibile: la coda aspetta. */
	offline: boolean;
}

export interface AutoDispatchGateInput {
	/** La tessera e' lo specchio di un progetto che vive su un'altra macchina. */
	remote: boolean;
	/** Copie del progetto in barra, questa compresa (1 = nessuna gemella). */
	copies: number;
	owner: GateOwner;
}

export interface AutoDispatchGate {
	/** Questa finestra puo' avviare un task programmato. */
	scheduled: boolean;
	/** Questa finestra puo' avviare il primo task in coda. */
	queue: boolean;
}

/**
 * `here` sono gli id con cui questa macchina si chiama (`local` e, se noto,
 * l'id del collegamento): la coda replicata puo' portare l'uno o l'altro.
 */
export function autoDispatchGate(input: AutoDispatchGateInput, here: readonly string[]): AutoDispatchGate {
	// Progetto di un'altra macchina: la coda e' uno specchio, non si avvia qui.
	if (input.remote) return { scheduled: false, queue: false };
	// Una copia sola: nessuna designazione da rispettare, come in 1.10.0.
	if (input.copies <= 1) return { scheduled: true, queue: true };
	const owner = input.owner.machineId;
	// Auto-avvio spento ovunque, acceso altrove, o acceso qui su una copia che
	// il collegamento non raggiunge: in tutti e tre i casi la coda aspetta.
	const owns = owner !== null && here.includes(owner) && !input.owner.offline;
	return owns ? { scheduled: true, queue: true } : { scheduled: false, queue: false };
}

/**
 * Il task ha una macchina diversa da questa? `machineId` assente = nessun
 * vincolo (parte dove l'auto-avvio e' acceso). Un `local` scritto prima di F17
 * vale ancora «questa macchina»: la coda sta qui, quindi l'ha scritta questa.
 */
export function runsTaskHere(machineId: string | undefined, here: readonly string[]): boolean {
	const asked = machineId?.trim();
	return !asked || here.includes(asked);
}

/**
 * La macchina di un task scritta da `writerId`, nella forma assoluta (RV-F3).
 *
 * Prima di questo fix il TaskEditor salvava `local`, che in una coda replicata
 * vale «la macchina che la legge»: un task assegnato al Mac partiva su Windows.
 * `writerId` e' la macchina che ha scritto quella coda — questa per il file
 * locale, l'host per lo specchio. Un `local` diventa quindi il suo id, se noto;
 * se non e' noto (nessun abbinamento) il task torna libero, perche' un
 * `local` senza proprietario non dice niente di affidabile.
 */
export function migrateTaskMachine(
	machineId: string | undefined,
	writerId: string | null | undefined
): string | undefined {
	const asked = machineId?.trim();
	if (!asked) return undefined;
	if (asked !== 'local') return asked;
	const writer = (writerId ?? '').trim();
	return writer || undefined;
}
