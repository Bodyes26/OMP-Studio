/**
 * Conferma di eliminazione in linea nella riga del task (COM-002).
 *
 * Una sola riga alla volta puo' mostrare la domanda: pannello Agente e
 * cassetto globale della coda condividono questo stato, cosi' aprire una
 * conferma su una lista chiude quella eventualmente aperta nell'altra.
 */
class QueueDeleteConfirm {
	#key = $state<string | null>(null);

	isOpen(key: string) {
		return this.#key === key;
	}

	/** Apre la conferma su `key`, sostituendo quella aperta. */
	open(key: string) {
		this.#key = key;
	}

	/** Chiude la conferma se e' ancora quella indicata. */
	close(key: string) {
		if (this.#key === key) this.#key = null;
	}
}

export const queueDeleteConfirm = new QueueDeleteConfirm();
