// Chi tiene la tastiera fra la pagina di Studio e un palco (PERF-030).
//
// Nella stessa finestra la tastiera e' di una WebView sola. Un `focus()` fatto
// dalla pagina del palco (SvelteKit al caricamento, un pannello che si apre)
// la porta via alla chat mentre l'utente scrive: vale solo se l'utente ha
// cliccato li' dentro o se Studio l'ha invitato.

/** Un clic arriva alla pagina subito dopo il fuoco: entro questo tempo lo spiega. */
export const CLICK_GRACE_MS = 80;

export class KeyboardClaim {
	#allowedAt = -Infinity;
	#owned = false;

	/** Un clic nel palco, o Studio che gli passa la tastiera. */
	allow(now: number): void {
		this.#allowedAt = now;
	}

	/** La tastiera e' tornata alla pagina di Studio. */
	release(): void {
		this.#owned = false;
	}

	/**
	 * Il palco ha il fuoco: puo' tenerlo? Chi lo aveva gia' lo ritrova tornando
	 * da un altro programma, perche' li' la pagina di Studio non l'ha ripreso.
	 */
	keeps(now: number): boolean {
		if (now - this.#allowedAt <= CLICK_GRACE_MS * 2) this.#owned = true;
		return this.#owned;
	}
}
