/**
 * Ordine manuale da salvare dopo lo spostamento di un modello.
 *
 * Si spostano solo le righe sane: quelle in errore o senza quota stanno in fondo
 * per conto loro, ma devono conservare il posto per quando tornano. Per questo si
 * rimescolano solo i posti occupati dalle righe mobili.
 */
export function movedOrder(
	saved: readonly string[],
	listed: readonly string[],
	movable: readonly string[],
	selector: string,
	to: number
): string[] | null {
	const from = movable.indexOf(selector);
	const target = Math.max(0, Math.min(movable.length - 1, to));
	if (from < 0 || from === target) return null;
	const next = [...movable];
	next.splice(from, 1);
	next.splice(target, 0, selector);
	const known = new Set(saved);
	const moving = new Set(movable);
	let slot = 0;
	return [...saved, ...listed.filter((item) => !known.has(item))].map((item) =>
		moving.has(item) ? next[slot++] : item
	);
}
