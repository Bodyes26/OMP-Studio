// Orologio della sospensione delle chat inattive (PERF-026).
//
// Una chat ferma e non visibile oltre `settingsStore.performance.idleChatMinutes`
// chiude il processo omp; la decisione vera sta in `AgentSession.sleepIfIdle`
// (che usa la logica pura di `idleChats.ts`). Qui c'e' solo il giro periodico
// sul registro: la soglia minima e' mezz'ora, un controllo al minuto basta e
// non tiene occupato il thread.

import { sessionRegistry } from './sessionRegistry.ts';
import { settingsStore } from '#lib/stores/settings.svelte.ts';

/** Un giro al minuto: la soglia piu' bassa e' 30 minuti. */
export const IDLE_CHATS_TICK_MS = 60_000;

export class IdleChatsTimer {
	private timer: number | null = null;

	/**
	 * Avvia il giro periodico. Restituisce la pulizia per l'`$effect` che lo
	 * possiede; chiamarla due volte non crea un secondo timer.
	 */
	start(): () => void {
		if (
			this.timer === null &&
			typeof window !== 'undefined' &&
			typeof window.setInterval === 'function'
		) {
			this.timer = window.setInterval(() => {
				void this.tick();
			}, IDLE_CHATS_TICK_MS);
		}
		return () => this.stop();
	}

	stop(): void {
		if (this.timer === null) return;
		window.clearInterval(this.timer);
		this.timer = null;
	}

	/**
	 * Un giro: prova a sospendere le sessioni aperte del registro. Con la
	 * funzione disattivata (`0`) non tocca nulla. `sleepIfIdle` ricontrolla
	 * tutto e non solleva: un processo che non si chiude resta com'e'.
	 */
	async tick(now = Date.now()): Promise<void> {
		const minutes = settingsStore.performance.idleChatMinutes;
		if (!minutes || minutes <= 0) return;
		const work: Promise<unknown>[] = [];
		for (const session of sessionRegistry.getAllSessions()) {
			if (session.sleeping || !session.isOpen) continue;
			work.push(session.sleepIfIdle(now).catch(() => false));
		}
		await Promise.allSettled(work);
	}
}

export const idleChats = new IdleChatsTimer();
