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

import { dispatchOwner } from './autoDispatchOwner.ts';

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
 * vincolo (parte dove l'auto-avvio e' acceso).
 *
 * Un `local` si risolve con `writerId`, la macchina che ha scritto la coda in
 * cui il task vive (questa per il file locale, l'host per lo specchio): mai con
 * chi legge (S11-Q2). Senza un proprietario noto non si attribuisce a questa
 * macchina.
 */
export function runsTaskHere(
	machineId: string | undefined,
	here: readonly string[],
	writerId?: string | null
): boolean {
	const asked = machineId?.trim();
	if (!asked) return true;
	if (asked === 'local') {
		const writer = (writerId ?? '').trim();
		return Boolean(writer) && here.includes(writer);
	}
	return here.includes(asked);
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

/** Una copia del progetto su cui un lavoro puo' partire (R-MI-13, R-REM-19). */
export interface StartCopy {
	/** Id assoluto della macchina; `local` per la copia di questa finestra. */
	machineId: string;
	/** Id del progetto su quella macchina (quello che il suo host conosce). */
	projectId: string;
	/** Cartella del progetto su quella macchina: la coda si legge li'. */
	projectPath?: string;
	name?: string;
	online: boolean;
	autoDispatch: boolean;
	/** Istante dell'accensione dell'auto-avvio: decide il titolare (F20). */
	enabledAt: number | null;
	/** Ultima volta che quella copia e' stata usata (F18). */
	lastUsed: number | null;
	/** La copia di questa finestra: `local` e l'id assoluto sono la stessa cosa. */
	self?: boolean;
}

export type TaskStartReason = 'assigned' | 'owner' | 'last-used' | 'fallback';

export type TaskStartDecision =
	| { kind: 'copy'; copy: StartCopy; reason: TaskStartReason }
	| {
			kind: 'unavailable';
			machineId: string;
			name?: string;
			reason: TaskStartReason;
			/** L'id non corrisponde a nessuna copia del progetto. */
			unknown: boolean;
	  };

/**
 * Dove parte un avvio manuale (S11-Q2, R-MI-13, R-REM-19/20): la macchina
 * assegnata; se il task non ne ha una, il titolare dell'auto-avvio (F20);
 * altrimenti l'ultima copia usata. Una macchina assegnata ma spenta — o non
 * piu' presente — e' uno stato esplicito, non un via libera a partire altrove.
 * Per un lavoro **non assegnato** con titolare o ultima copia spenti si parte
 * invece dalla copia in linea piu' recente, preferendo questa macchina (D-T1):
 * e' il comportamento della 1.10.0 e non blocca un lavoro che potrebbe girare.
 *
 * Puro: lo usano `+page.svelte` per l'avvio da desktop e la PWA per «Avvia»,
 * cosi' le due superfici non possono decidere due macchine diverse.
 */
export function chooseTaskStart(
	copies: readonly StartCopy[],
	assignment: string | null | undefined,
	writerMachineId?: string | null,
	hereIds: readonly string[] = []
): TaskStartDecision | null {
	if (copies.length === 0) return null;
	const wanted = migrateTaskMachine(assignment ?? undefined, writerMachineId);
	if (wanted) {
		// La copia di questa finestra risponde sia a `local` sia all'id assoluto.
		const copy = copies.find(
			(candidate) => candidate.machineId === wanted || (Boolean(candidate.self) && hereIds.includes(wanted))
		);
		if (!copy) return { kind: 'unavailable', machineId: wanted, reason: 'assigned', unknown: true };
		if (!copy.online) {
			return { kind: 'unavailable', machineId: copy.machineId, name: copy.name, reason: 'assigned', unknown: false };
		}
		return { kind: 'copy', copy, reason: 'assigned' };
	}
	/** La copia in linea piu' recente, preferendo questa macchina (D-T1). */
	const fallbackOnline = (): StartCopy | undefined => {
		const online = copies.filter((copy) => copy.online);
		const self = online.find((copy) => copy.self);
		if (self) return self;
		return [...online].sort(
			(a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0) || a.machineId.localeCompare(b.machineId)
		)[0];
	};
	// Il titolare e' lo stesso che decide l'auto-avvio (F20): una regola sola.
	const owner = dispatchOwner(copies.map((copy) => ({
		machineId: copy.machineId,
		name: copy.name ?? copy.machineId,
		online: copy.online,
		autoDispatch: copy.autoDispatch,
		enabledAt: copy.enabledAt,
		lastUsed: copy.lastUsed
	})));
	if (owner.machineId) {
		const copy = copies.find((candidate) => candidate.machineId === owner.machineId)!;
		if (copy.online) return { kind: 'copy', copy, reason: 'owner' };
		// D-T1: un lavoro non assegnato non si blocca perche' il titolare
		// dell'auto-avvio e' spento. Lo stato esplicito resta alla macchina
		// assegnata; qui si riparte dalla copia in linea piu' recente.
		const fallback = fallbackOnline();
		if (fallback) return { kind: 'copy', copy: fallback, reason: 'fallback' };
		return { kind: 'unavailable', machineId: copy.machineId, name: copy.name, reason: 'owner', unknown: false };
	}
	const last = [...copies].sort(
		(a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0) || a.machineId.localeCompare(b.machineId)
	)[0]!;
	if (last.online) return { kind: 'copy', copy: last, reason: 'last-used' };
	const fallback = fallbackOnline();
	if (fallback) return { kind: 'copy', copy: fallback, reason: 'fallback' };
	return { kind: 'unavailable', machineId: last.machineId, name: last.name, reason: 'last-used', unknown: false };
}
