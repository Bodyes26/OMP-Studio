/**
 * Decisioni pure del setup grafico (SET-010, SET-020, SET-041).
 *
 * Stanno fuori da `setupFlow.svelte.ts` perche' i test le eseguono in Node:
 * importare lo store tirerebbe dentro Vite (`import.meta.glob` dei temi) e
 * Tauri. Qui non c'e' ne' reattivita' ne' I/O, solo le regole da verificare.
 */
import type { EnginePhase, SetupProgress, SetupStatus } from './setupFlow.svelte.ts';

/** Stato del passo Motore: un binario rotto non e' «non installato» (SET-010). */
export function enginePhaseFor(
	status: Pick<SetupStatus, 'ompInstalled' | 'ompBroken' | 'ompOutdated'>
): EnginePhase {
	// Prima il guasto: con `ompInstalled` falso ma un link rotto lo stato e'
	// `broken`, e il passo deve offrire «Ripara», non un primo download.
	if (status.ompBroken) return 'broken';
	if (!status.ompInstalled) return 'checking';
	if (status.ompOutdated) return 'outdated';
	return 'ready';
}

/**
 * Progresso da salvare. `completed` non torna mai indietro: uscire dal setup
 * in modalita' ritorno (SET-041) non deve far riaprire il primo avvio al
 * prossimo avvio, e un salvataggio parziale non deve annullare «Entra in
 * Studio».
 */
export function mergeProgress(
	previous: SetupProgress | null,
	step: string,
	done: readonly string[],
	completed: boolean,
	now: number
): SetupProgress {
	return {
		step,
		done: [...done],
		completed: completed || previous?.completed === true,
		updatedAt: now
	};
}
