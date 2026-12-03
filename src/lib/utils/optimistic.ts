/**
 * Valori mostrati in anticipo (R-MI-88).
 *
 * Un interruttore delle impostazioni dei dispositivi cambia al clic, prima che
 * l'host risponda: la bozza provvisoria tiene solo i gesti ancora in volo, cosi'
 * il valore vero resta quello dello store e un rifiuto lo riporta a schermo.
 */

/** Il valore da mostrare: la base dell'host con sopra i gesti in volo. */
export function optimisticValue<T extends object>(
	base: T,
	draft: Partial<Record<keyof T, boolean>>
): T {
	return { ...base, ...draft } as T;
}

/**
 * L'esito di un gesto toglie la sua voce provvisoria. `null` quando non c'e'
 * niente da togliere: la voce di un gesto piu' recente sullo stesso
 * interruttore resta, cosi' una risposta vecchia non annulla quella nuova.
 *
 * Su un rifiuto la voce si toglie allo stesso modo: la base e' rimasta quella
 * dell'host, quindi il valore mostrato torna indietro da solo.
 */
export function settleOptimistic<K extends string>(
	draft: Partial<Record<K, boolean>>,
	key: K,
	sent: boolean
): Partial<Record<K, boolean>> | null {
	if (draft[key] !== sent) return null;
	const next: Partial<Record<K, boolean>> = { ...draft };
	delete next[key];
	return next;
}
