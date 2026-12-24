/**
 * Vista «assestata» (PERF-017, PERF-020): il progetto e la corsia su cui
 * l'utente si e' fermato.
 *
 * Tessere e chat seguono subito `projectStore.activeId`: la chat di ogni
 * progetto e' gia' montata e mostrarla costa un cambio di stile. Albero,
 * editor, superfici del centro e letture legate all'attivazione seguono
 * invece questo valore, che arriva dopo il disegno della chat. Scorrendo da
 * tastiera con il modificatore ancora premuto arriva solo al rilascio o dopo
 * una pausa: le tessere saltate non montano viste e non leggono nulla.
 * Sessioni, eventi e salvataggi non passano di qui e restano attivi.
 */

/** Pausa con Ctrl tenuto dopo la quale il progetto conta come scelto. */
export const HOLD_IDLE_MS = 350;

type Cancel = () => void;

export interface SettleScheduler {
	/** Esegue `fn` dopo il prossimo disegno. */
	afterPaint(fn: () => void): Cancel;
	timer(fn: () => void, ms: number): Cancel;
}

const browserScheduler: SettleScheduler = {
	afterPaint(fn) {
		// rAF arriva prima del disegno del frame; il timeout dentro, dopo.
		let timeout = 0;
		const frame = requestAnimationFrame(() => {
			timeout = window.setTimeout(fn, 0);
		});
		return () => {
			cancelAnimationFrame(frame);
			window.clearTimeout(timeout);
		};
	},
	timer(fn, ms) {
		const id = window.setTimeout(fn, ms);
		return () => window.clearTimeout(id);
	}
};

export class ProjectSettle {
	/** Progetto le cui viste pesanti sono montate. */
	id = $state<string | null>(null);
	/** Corsia di quel progetto le cui viste pesanti sono montate. */
	laneId = $state<string | null>(null);
	private target: string | null = null;
	private targetLane: string | null = null;
	private holding = false;
	private cancelPaint: Cancel | null = null;
	private cancelHold: Cancel | null = null;
	private cancelMark: Cancel | null = null;
	/** La chat dell'ultimo passo e' gia' stata disegnata. */
	private painted = false;
	private chatFocus = false;
	private readonly scheduler: SettleScheduler;

	constructor(scheduler: SettleScheduler = browserScheduler) {
		this.scheduler = scheduler;
	}

	/** Un cambio e' in attesa: la vista attiva non e' ancora assestata. */
	get pending(): boolean {
		return this.target !== this.id || this.targetLane !== this.laneId;
	}

	/** Il progetto attivo, o la sua corsia a schermo, e' cambiato. */
	follow(activeId: string | null, activeLaneId: string | null = null): void {
		this.target = activeId;
		this.targetLane = activeLaneId;
		if (!this.pending) {
			this.clearPaint();
			return;
		}
		// Primo progetto o nessun progetto: niente da saltare.
		if (this.id === null || activeId === null) {
			this.commit();
			return;
		}
		if (this.holding) {
			this.armHold();
			this.markPaint();
			return;
		}
		this.schedulePaint();
	}

	/** Cambio da tastiera con il modificatore ancora premuto. */
	hold(): void {
		this.holding = true;
		this.armHold();
	}

	/** Modificatore rilasciato, finestra senza fuoco o clic. */
	release(): void {
		if (!this.holding) return;
		this.holding = false;
		this.cancelHold?.();
		this.cancelHold = null;
		if (!this.pending) return;
		// La chat dell'ultimo passo e' gia' a schermo: niente frame da aspettare.
		if (this.painted) this.commit();
		else this.schedulePaint();
	}

	/**
	 * Un gesto arrivato prima dell'assestamento: albero ed editor mostrano
	 * ancora la vista lasciata, e il gesto deve valere per quella nuova. Con il
	 * modificatore tenuto si sta scorrendo e resta tutto in attesa. Restituisce
	 * se qualcosa e' cambiato (PERF-020).
	 */
	settleForInput(): boolean {
		if (!this.pending || this.holding) return false;
		this.commit();
		return true;
	}

	/**
	 * Al primo cambio di una serie: il fuoco era nel composer della chat che
	 * si nasconde. La chat su cui ci si ferma lo riprende all'assestamento.
	 */
	noteChatFocus(inChat: boolean): void {
		this.chatFocus = inChat;
	}

	/** Consuma l'indicazione di `noteChatFocus` (una sola chat la usa). */
	takeChatFocus(): boolean {
		const carry = this.chatFocus;
		this.chatFocus = false;
		return carry;
	}

	private armHold(): void {
		this.cancelHold?.();
		this.cancelHold = this.scheduler.timer(() => {
			this.cancelHold = null;
			this.release();
		}, HOLD_IDLE_MS);
	}

	private markPaint(): void {
		this.painted = false;
		this.cancelMark?.();
		this.cancelMark = this.scheduler.afterPaint(() => {
			this.cancelMark = null;
			this.painted = true;
		});
	}

	private schedulePaint(): void {
		if (this.cancelPaint) return;
		this.cancelPaint = this.scheduler.afterPaint(() => {
			this.cancelPaint = null;
			if (!this.holding) this.commit();
		});
	}

	private clearPaint(): void {
		this.cancelPaint?.();
		this.cancelPaint = null;
	}

	private commit(): void {
		this.clearPaint();
		this.cancelMark?.();
		this.cancelMark = null;
		this.painted = false;
		this.id = this.target;
		this.laneId = this.targetLane;
	}
}

export const projectSettle = new ProjectSettle();
