/**
 * Controllo di sicurezza dei poll Git (PF-G2).
 *
 * Lo stato Git arriva da `git://state`: i poll non servono più a scoprire i
 * cambiamenti, solo a recuperarli quando un evento è andato perso (watcher
 * spento, cartella rinominata, WebView ricaricata). Girano ogni cinque minuti
 * e al rientro a fuoco, non ogni 15/60 secondi.
 *
 * L'orologio è iniettabile: un test con orologio finto dimostra il ritmo senza
 * aspettare cinque minuti veri (PERF-015).
 */

export const GIT_SAFETY_INTERVAL_MS = 5 * 60_000;
const DEFAULT_COOLDOWN_MS = 5_000;

export type GitSafetyReason = 'interval' | 'focus';

export interface GitSafetyClock {
	setTimeout(handler: () => void, delayMs: number): number;
	clearTimeout(id: number): void;
	now(): number;
	/** Vero quando la finestra è nascosta: nessun tick viene pianificato. */
	isHidden(): boolean;
	hasFocus(): boolean;
}

export interface GitSafetyPollerOptions {
	/** Il controllo vero: rilettura del progetto attivo, impronta per gli altri. */
	run: (reason: GitSafetyReason) => void;
	clock?: GitSafetyClock;
	intervalMs?: number;
	cooldownMs?: number;
}

export interface GitSafetyPoller {
	/** Annulla il timer e stacca gli ascoltatori (la finestra si smonta). */
	stop(): void;
	/** Rientro a fuoco: controllo subito se l'ultimo è più vecchio del cooldown. */
	notifyFocus(): void;
	/** Cambio di visibilità: si sospende da nascosta, si controlla al ritorno. */
	notifyVisibility(): void;
	/** Millisecondi al prossimo tick (per i test e per la diagnostica). */
	nextDelayMs(): number | null;
}

function realClock(): GitSafetyClock {
	return {
		setTimeout: (handler, delayMs) => window.setTimeout(handler, delayMs),
		clearTimeout: (id) => window.clearTimeout(id),
		now: () => Date.now(),
		isHidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
		hasFocus: () => (typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : true)
	};
}

export function createGitSafetyPoller(options: GitSafetyPollerOptions): GitSafetyPoller {
	const clock = options.clock ?? (typeof window === 'undefined' ? null : realClock());
	const interval = Math.max(1000, options.intervalMs ?? GIT_SAFETY_INTERVAL_MS);
	const cooldown = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
	if (!clock) {
		return { stop: () => {}, notifyFocus: () => {}, notifyVisibility: () => {}, nextDelayMs: () => null };
	}

	let timerId: number | null = null;
	let nextAt: number | null = null;
	let lastRunAt = clock.now();
	let stopped = false;

	const clearTimer = () => {
		if (timerId !== null) {
			clock.clearTimeout(timerId);
			timerId = null;
		}
		nextAt = null;
	};

	const scheduleNext = (delayMs?: number) => {
		if (stopped) return;
		clearTimer();
		if (clock.isHidden()) return;
		const delay = delayMs ?? interval;
		nextAt = clock.now() + delay;
		timerId = clock.setTimeout(() => {
			timerId = null;
			nextAt = null;
			if (stopped || clock.isHidden()) return;
			trigger('interval');
		}, delay);
	};

	const trigger = (reason: GitSafetyReason) => {
		lastRunAt = clock.now();
		try {
			options.run(reason);
		} finally {
			scheduleNext();
		}
	};

	// Il primo controllo non è immediato: chi monta la superficie fa la sua
	// lettura d'avvio, il poller serve dopo.
	scheduleNext();

	return {
		stop: () => {
			stopped = true;
			clearTimer();
		},
		notifyFocus: () => {
			if (stopped) return;
			if (clock.now() - lastRunAt >= cooldown) {
				clearTimer();
				trigger('focus');
			} else {
				scheduleNext(interval);
			}
		},
		notifyVisibility: () => {
			if (stopped) return;
			if (clock.isHidden()) {
				clearTimer();
				return;
			}
			if (clock.now() - lastRunAt >= cooldown) {
				clearTimer();
				trigger('focus');
			} else {
				scheduleNext();
			}
		},
		nextDelayMs: () => (nextAt === null ? null : Math.max(0, nextAt - clock.now()))
	};
}

/**
 * Chiave dello stato Git: macchina **e** percorso. Due macchine possono avere
 * lo stesso percorso (R-MI-45): con la sola chiave di percorso la tessera di
 * una mostrava lo stato dell'altra.
 */
export function gitStateKey(machine: string, projectPath: string): string {
	const normalized = projectPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
	return `${machine}\u0000${normalized}`;
}

/** Un progetto come lo vede il controllo di sicurezza. */
export interface GitSafetyTarget {
	id: string;
	/** Laboratorio: il suo stato Git lo segue il Laboratorio, non la barra. */
	lab: boolean;
	workspacePath: string | null;
}

/**
 * Divide i progetti in «rileggi» (attivo) e «confronta prima l'impronta»
 * (tutti gli altri). Un progetto senza cartella di lavoro o del Laboratorio
 * non entra in nessuno dei due: non ha uno stato Git da controllare.
 */
export function planGitSafetyCheck(
	projects: readonly GitSafetyTarget[],
	activeId: string | null
): { full: string[]; fingerprint: string[] } {
	const full: string[] = [];
	const fingerprint: string[] = [];
	for (const project of projects) {
		if (project.lab || !project.workspacePath) continue;
		if (project.id === activeId) full.push(project.id);
		else fingerprint.push(project.id);
	}
	return { full, fingerprint };
}
