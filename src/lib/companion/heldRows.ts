/**
 * Righe ferme sotto il puntatore (CPN-003).
 *
 * Si congela solo l'ordine visivo: chi e' ancora presente mostra i dati
 * correnti, chi e' sparito resta al suo posto disattivato, chi arriva si conta
 * a parte. Cosi' un clic gia' in corso non finisce mai sulla riga vicina.
 */

export interface HeldRow<T> {
	key: string;
	item: T;
	/** La voce non esiste piu': riga ferma, azione disattivata. */
	gone: boolean;
}

export function liveRows<T>(live: readonly T[], keyOf: (item: T) => string): HeldRow<T>[] {
	return live.map((item) => ({ key: keyOf(item), item, gone: false }));
}

export function holdRows<T>(
	held: readonly HeldRow<T>[] | null,
	live: readonly T[],
	keyOf: (item: T) => string
): { rows: HeldRow<T>[]; arrivals: number } {
	if (!held) return { rows: liveRows(live, keyOf), arrivals: 0 };
	const byKey = new Map(live.map((item) => [keyOf(item), item]));
	const rows = held.map((row) => {
		const item = byKey.get(row.key);
		if (item === undefined) return { ...row, gone: true };
		byKey.delete(row.key);
		return { key: row.key, item, gone: false };
	});
	return { rows, arrivals: byKey.size };
}
