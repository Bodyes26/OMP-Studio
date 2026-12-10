import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { perfSpan } from '#lib/perf.ts';

export interface SessionEntry {
	id: string;
	/** Titolo di omp o generato da Studio; `null` finche' non esiste. */
	title: string | null;
	/** Primo messaggio dell'utente; vuoto per una sessione appena aperta. */
	prompt: string;
	created_at: number;
	optimistic?: boolean;
	laneKind?: 'main' | 'worktree';
	laneTitle?: string;
}

/**
 * Mappa delle richieste `sessions_list` attualmente in corso per percorso.
 * Unifica chiamate concorrenti (es. SessionList e GitPanel al cambio progetto o al focus)
 * in una singola chiamata IPC Tauri e una sola lettura backend.
 * Nessuna cache duratura: la chiave viene rimossa appena la Promise si conclude
 * per garantire che le richieste successive ricevano dati sempre aggiornati.
 */
const inFlight = new Map<string, Promise<SessionEntry[]>>();

/**
 * Una sessione e' nata o cambiata dall'ultima lettura (RV11-07): la prossima
 * lettura salta l'accorpamento di due secondi del backend, cosi' una chat
 * appena creata compare anche riaprendo subito lo storico (PERF-009). Il
 * modulo ascolta prima di chiunque lo importi, quindi il segno e' gia'
 * pronto quando lo storico reagisce allo stesso evento.
 */
let sessionsChanged = false;
if (typeof window !== 'undefined') {
	window.addEventListener('studio-sessions-refresh', () => {
		sessionsChanged = true;
	});
}

export function fetchSessionsList(projectPath: string, machine: MachineId = LOCAL_MACHINE): Promise<SessionEntry[]> {
	const key = JSON.stringify([machine, projectPath]);
	const existing = inFlight.get(key);
	if (existing) {
		return existing;
	}

	const fresh = sessionsChanged;
	sessionsChanged = false;
	const endSpan = perfSpan('sessions', `load ${projectPath}`);
	const promise = invoke<SessionEntry[]>('sessions_list', { projectPath, fresh }, { machine })
		.then((res) => {
			endSpan('ok');
			return res;
		})
		.catch((err) => {
			endSpan('error');
			throw err;
		})
		.finally(() => {
			inFlight.delete(key);
		});

	inFlight.set(key, promise);
	return promise;
}
