// Motore di schedulazione della rivelazione, senza dipendenze da Svelte.
// La temporizzazione e' iniettabile, cosi' le transizioni sono provate nei test
// (`test/reveal.test.ts`). Il wrapper a rune (`revealScheduler.svelte.ts`)
// specchia questi campi in `$state` per il template.
//
// Due invarianze, entrambe regressioni gia' viste in review:
// - la chiave del blocco attivo: cambiando blocco di testo (stessa entry,
//   nuovo indice) lo stato riparte da zero, altrimenti il secondo blocco
//   resterebbe statico perche' `settled` e' ancora vero dal primo;
// - `done` e' un campo consultato dai callback, mai catturato alla
//   schedulazione: se lo stream finisce con un timer in attesa, il motore
//   assesta comunque invece di restare appeso con `done = false`.

import { parseReveal, computeGhostLines, type RevealResult } from './reveal';
import type { Token } from './markdown';

export type RevealEngineMode = 'blur' | 'stream' | 'final';

export interface RevealTimers {
	setTimeout(cb: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
	now(): number;
}
const defaultTimers: RevealTimers = {
	setTimeout: (cb, ms) => setTimeout(cb, ms),
	clearTimeout: (handle) => clearTimeout(handle as number),
	now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
};

/** Intervallo tra unita', accorciato quando la coda cresce oltre due unita'. */
export const REVEAL_UNIT_GAP_MS = 140;
/** Attesa dopo l'ultima animazione prima della resa statica (700 blur + 60). */
export const REVEAL_SETTLE_MS = 760;
/**
 * Budget di smaltimento della coda in rivelazione: con i 760 ms di
 * assestamento l'ultimo testo resta nel DOM entro circa 1,25 s dall'ultimo
 * evento anche quando lo streaming ha accumulato molte frasi in un colpo.
 */
export const REVEAL_CATCHUP_MS = 480;
/** Passo minimo fra due scatti: circa un frame a 60 Hz; oltre, lo scatto recupera piu' unita'. */
export const REVEAL_MIN_UNIT_GAP_MS = 16;

export class RevealEngine {
	revealedCount = 0;
	settled = true;
	ghostLines: Array<{ width: number }> = [];
	parsed: RevealResult | null = null;
	done = false;
	onChange: (() => void) | null = null;

	#key = '';
	#hasStreamed = false;
	#unitTimer: unknown = null;
	#settleTimer: unknown = null;
	#lastAt = 0;
	#timers: RevealTimers;

	constructor(timers: RevealTimers = defaultTimers) {
		this.#timers = timers;
	}

	get activeKey(): string {
		return this.#key;
	}

	reset(): void {
		this.#clearTimers();
		this.#key = '';
		this.#hasStreamed = false;
		this.revealedCount = 0;
		this.settled = true;
		this.done = false;
		this.parsed = null;
		this.ghostLines = [];
		this.#lastAt = 0;
		this.#notify();
	}

	update(key: string, text: string, streaming: boolean, mode: RevealEngineMode, tokens?: Token[]): void {
		if (key !== this.#key) {
			this.reset();
			this.#key = key;
		}

		if (mode === 'stream') {
			// Resa grezza incrementale senza animazioni: niente timer in sospeso.
			// `settled` resta il segnale della resa statica; il template mostra i
			// token in streaming solo finche' `streaming` e' vero.
			if (streaming) this.#hasStreamed = true;
			this.#clearTimers();
			this.done = !streaming;
			this.settled = true;
			this.ghostLines = [];
			this.#notify();
			return;
		}
		if (mode === 'final') {
			if (streaming) this.#hasStreamed = true;
			this.#clearTimers();
			this.done = !streaming;
			this.settled = !streaming;
			this.ghostLines = [];
			this.#notify();
			return;
		}

		if (streaming) {
			if (!this.#hasStreamed) {
				this.#hasStreamed = true;
				this.settled = false;
				this.#lastAt = 0;
			} else if (this.settled) {
				// Stesso blocco ripreso dopo un assestamento o un cambio modalita':
				// la rivelazione riparte dai conteggi gia' mostrati.
				this.settled = false;
			}
			this.#clearSettleTimer();
			this.done = false;
		} else if (!this.#hasStreamed) {
			// Messaggio storico o gia' concluso: resa statica, nessuna animazione.
			this.#clearTimers();
			this.settled = true;
			this.done = true;
			this.ghostLines = [];
			this.#notify();
			return;
		} else {
			this.done = true;
			if (this.settled) {
				this.#clearTimers();
				this.#notify();
				return;
			}
		}

		this.parsed = parseReveal(text, this.done, tokens);
		this.ghostLines =
			this.done && this.revealedCount >= this.parsed.totalUnits
				? []
				: computeGhostLines(this.parsed.pendingChars(this.revealedCount));
		// A fine stream la coda gia' completa continua a uscire unita' per unita'
		// invece di saltare alla resa statica.
		this.#pump();
		this.#notify();
	}

	/**
	 * Chat nascosta: niente scatti che nessuno vede. Se il testo e' gia'
	 * concluso si passa subito alla resa statica (PERF-020).
	 */
	suspend(): void {
		this.#clearTimers();
		if (!this.done || this.settled) return;
		this.revealedCount = this.parsed?.totalUnits ?? this.revealedCount;
		this.settled = true;
		this.ghostLines = [];
		this.#notify();
	}

	/**
	 * Ritorno a schermo: cio' che e' arrivato nel frattempo compare intero e la
	 * rivelazione riprende dalla frase successiva. Restituisce quante unita'
	 * sono gia' a schermo.
	 */
	catchUp(): number {
		this.#clearTimers();
		if (this.parsed && !this.settled) {
			this.revealedCount = Math.max(this.revealedCount, this.parsed.completeUnits);
			this.ghostLines = this.done ? [] : computeGhostLines(this.parsed.pendingChars(this.revealedCount));
			this.#lastAt = this.#timers.now();
			this.#pump();
		}
		this.#notify();
		return this.revealedCount;
	}

	dispose(): void {
		this.#clearTimers();
	}

	#pump(): void {
		if (this.settled || !this.parsed) return;
		const parsed = this.parsed;
		if (this.revealedCount < parsed.completeUnits) {
			if (this.#unitTimer !== null) return;
			const backlog = parsed.completeUnits - this.revealedCount;
			let revealStep = 1;
			let gap: number;
			if (this.revealedCount === 0) {
				// La prima unita' esce subito; la coda eventuale si smaltisce
				// dallo scatto successivo.
				gap = 0;
			} else if (backlog <= 2) {
				// Coda corta: resta il ritmo disteso di una unita' alla volta.
				gap = REVEAL_UNIT_GAP_MS;
			} else {
				// Oltre due unita' in attesa la coda si accorcia, ma senza
				// superare il budget: quando nemmeno un frame basterebbe, lo
				// stesso scatto recupera piu' unita' invece di accumulare
				// un arretrato che il testo scontava dopo la fine dello stream.
				const frames = Math.max(1, Math.floor(REVEAL_CATCHUP_MS / REVEAL_MIN_UNIT_GAP_MS));
				revealStep = Math.max(1, Math.ceil(backlog / frames));
				gap =
					revealStep > 1
						? REVEAL_MIN_UNIT_GAP_MS
						: Math.max(
								REVEAL_MIN_UNIT_GAP_MS,
								Math.min(REVEAL_UNIT_GAP_MS / 2, Math.floor(REVEAL_CATCHUP_MS / backlog))
							);
			}
			const wait = Math.max(0, this.#lastAt + gap - this.#timers.now());
			this.#unitTimer = this.#timers.setTimeout(() => {
				this.#unitTimer = null;
				if (this.settled || !this.parsed) return;
				const current = this.parsed;
				const remaining = current.completeUnits - this.revealedCount;
				if (remaining <= 0) {
					// La coda si e' accorciata tra la schedulazione e lo scatto:
					// rivaluta senza consumare un'unita' non completa.
					this.#pump();
					this.#notify();
					return;
				}
				this.#lastAt = this.#timers.now();
				this.revealedCount += Math.min(revealStep, remaining);
				this.ghostLines =
					this.done && this.revealedCount >= current.totalUnits
						? []
						: computeGhostLines(current.pendingChars(this.revealedCount));
				// Riparte da `done` e `parsed` correnti, non da quelli catturati.
				this.#pump();
				this.#notify();
			}, wait);
		} else if (this.done && this.revealedCount >= parsed.totalUnits) {
			this.ghostLines = [];
			if (this.#settleTimer === null) {
				this.#settleTimer = this.#timers.setTimeout(() => {
					this.#settleTimer = null;
					if (!this.done) return;
					this.settled = true;
					this.ghostLines = [];
					this.#notify();
				}, REVEAL_SETTLE_MS);
			}
		}
	}

	#clearSettleTimer(): void {
		if (this.#settleTimer !== null) {
			this.#timers.clearTimeout(this.#settleTimer);
			this.#settleTimer = null;
		}
	}

	#clearTimers(): void {
		if (this.#unitTimer !== null) {
			this.#timers.clearTimeout(this.#unitTimer);
			this.#unitTimer = null;
		}
		this.#clearSettleTimer();
	}

	#notify(): void {
		this.onChange?.();
	}
}
