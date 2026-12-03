/**
 * Task in avvio, dal clic all'esito (R-MI-88, TM-7).
 *
 * L'editor del task si chiude appena si preme «Avvia»: senza uno stato fuori
 * dall'editor la riga in coda non direbbe piu' nulla per i secondi del `git
 * fetch`, della lettura coda e del `run_task` sull'altra macchina. Lo stato
 * vive qui, per id del task, cosi' tutte le liste che mostrano quel task
 * (cassetto della coda, pannello Agente) dicono la stessa cosa.
 *
 * Un avvio gia' in corso rifiuta il secondo: `begin` risponde `null` invece di
 * ripartire, che e' la regola «un doppio clic non ripete l'azione».
 */

/** Un avvio in corso per un task. */
export interface TaskStartPendingEntry {
	/** Nome leggibile della macchina su cui il lavoro partira'. */
	machine: string;
	/** Riconosce questo avvio: l'esito di uno vecchio non cancella uno nuovo. */
	token: number;
	startedAt: number;
}

class TaskStartPending {
	#entries = $state.raw<ReadonlyMap<string, TaskStartPendingEntry>>(new Map());
	#seq = 0;

	/** Segna l'avvio; `null` se quel task ha gia' un avvio in corso. */
	begin(taskId: string, machine: string): number | null {
		if (this.#entries.has(taskId)) return null;
		const token = ++this.#seq;
		const next = new Map(this.#entries);
		next.set(taskId, { machine, token, startedAt: Date.now() });
		this.#entries = next;
		return token;
	}

	/** Toglie il segno solo se e' ancora quello di `token`. */
	end(taskId: string, token: number): void {
		const entry = this.#entries.get(taskId);
		if (!entry || entry.token !== token) return;
		const next = new Map(this.#entries);
		next.delete(taskId);
		this.#entries = next;
	}

	forTask(taskId: string): TaskStartPendingEntry | null {
		return this.#entries.get(taskId) ?? null;
	}
}

export const taskStartPending = new TaskStartPending();

/**
 * Esegue `start` tenendo il task segnato come «in avvio» fino all'esito,
 * successo, blocco o errore che sia (il `finally` vale per tutti e tre).
 * `null` quando un avvio dello stesso task e' gia' in corso: `start` non parte.
 */
export async function runTaskStart<T>(
	taskId: string,
	machine: string,
	start: () => Promise<T>
): Promise<T | null> {
	const token = taskStartPending.begin(taskId, machine);
	if (token === null) return null;
	try {
		return await start();
	} finally {
		taskStartPending.end(taskId, token);
	}
}
