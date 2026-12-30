/**
 * Passaggio fra macchine in corso (R-MI-81).
 *
 * Dal clic sull'indicatore alla sessione pronta sull'altra copia passano
 * secondi di lavoro in rete (commit, modifiche, avvio di omp). Questo registro
 * dice al velo nella colonna GUI che il passaggio c'e', a che fase e' e quando
 * la scheda dello spostamento aspetta l'utente: in quel caso il velo si toglie
 * e lascia la scheda cliccabile.
 *
 * Fuori dalle rune come gli avvisi di `sessionMove`: lo scrivono il flusso del
 * cambio macchina e la pagina, lo legge un solo componente con un ascoltatore.
 * Un passaggio alla volta: la finestra ne mostra uno, e un secondo clic durante
 * il primo riusa quello in corso.
 */

export type TransitPhase = 'check' | 'align' | 'carry' | 'open' | 'resume';

export interface MachineTransit {
	id: number;
	/** Corsia che ha chiesto il passaggio: solo il suo flusso aggiorna le fasi. */
	sessionKey: string;
	from: string;
	to: string;
	phase: TransitPhase;
	/** File modificati che viaggiano: zero finche' non si sa. */
	files: number;
	/** La scheda dello spostamento aspetta una risposta: il velo si toglie. */
	held: boolean;
	startedAt: number;
}

export interface TransitTicket {
	id: number;
	/** Solo chi ha aperto il passaggio lo chiude. */
	owned: boolean;
}

let current: MachineTransit | null = null;
let seq = 0;
const listeners = new Set<() => void>();

function emit(): void {
	for (const listener of listeners) listener();
}

export function subscribeTransit(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function currentTransit(): MachineTransit | null {
	return current;
}

/**
 * Apre il passaggio. Se uno e' gia' in corso lo si riusa senza possederlo:
 * il flusso dello spostamento chiamato dal clic non deve chiudere il velo che
 * la pagina tiene aperto fino alla sessione pronta.
 */
export function beginTransit(sessionKey: string, from: string, to: string): TransitTicket {
	if (current) return { id: current.id, owned: false };
	current = { id: ++seq, sessionKey, from, to, phase: 'check', files: 0, held: false, startedAt: Date.now() };
	emit();
	return { id: current.id, owned: true };
}

export function updateTransit(
	sessionKey: string,
	patch: Partial<Pick<MachineTransit, 'phase' | 'files' | 'held'>>
): void {
	if (!current || current.sessionKey !== sessionKey) return;
	const next = { ...current, ...patch };
	if (next.phase === current.phase && next.files === current.files && next.held === current.held) return;
	current = next;
	emit();
}

export function endTransit(ticket: TransitTicket): void {
	if (!ticket.owned || current?.id !== ticket.id) return;
	current = null;
	emit();
}
