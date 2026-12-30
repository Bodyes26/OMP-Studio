/**
 * Riquadro dei subagenti nel composer: uno per chat. Lo aprono i segni sopra
 * il composer e le righe in chat, percio' lo stato non appartiene a nessuno dei due.
 */
import type { SubagentReading } from './subagentDetail';

export class SubagentPeek {
	open = $state(false);
	/** Subagenti di una singola riga della chat; `null` per tutti quelli della sessione. */
	ids = $state.raw<readonly string[] | null>(null);
	id = $state<string | null>(null);
	reading = $state<SubagentReading | null>(null);
	/** Cambia quando il fuoco deve entrare nel riquadro. */
	focus = $state(0);
	#opener: HTMLElement | null = null;

	/** Dalla chat: un solo subagente si apre direttamente. */
	show(ids: readonly string[]) {
		if (ids.length === 0) return;
		this.#remember();
		this.ids = ids;
		this.id = ids.length === 1 ? ids[0] : null;
		this.reading = null;
		this.open = true;
		this.focus += 1;
	}

	/** Dai segni sopra il composer: tutti, col fuoco sul pulsante. */
	toggle() {
		if (this.open) return this.close(false);
		this.#remember();
		this.ids = null;
		this.id = null;
		this.reading = null;
		this.open = true;
	}

	close(restoreFocus = true) {
		this.open = false;
		this.id = null;
		this.reading = null;
		if (restoreFocus && this.#opener?.isConnected) this.#opener.focus({ preventScroll: true });
		this.#opener = null;
	}

	#remember() {
		if (!this.open) this.#opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	}
}
