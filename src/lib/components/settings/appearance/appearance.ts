/** Funzioni pure della pagina Aspetto. */

export type ThemeFilter = 'all' | 'dark' | 'light';

export function filterThemes(
	names: readonly string[], light: ReadonlySet<string>, filter: ThemeFilter, query: string
): string[] {
	const needle = query.trim().toLowerCase();
	return names.filter((name) =>
		(filter === 'all' || light.has(name) === (filter === 'light')) && name.toLowerCase().includes(needle));
}

/** Indice raggiunto con la tastiera in un elenco verticale, senza giro; `null` per gli altri tasti. */
export function listKeyIndex(key: string, index: number, length: number): number | null {
	if (key === 'Home') return 0;
	if (key === 'End') return length - 1;
	if (key === 'ArrowUp') return Math.max(0, index - 1);
	if (key === 'ArrowDown') return Math.min(length - 1, index + 1);
	return null;
}

/** Posto della fila (parti uguali) sotto il puntatore; fuori dai bordi resta il primo o l'ultimo. */
export function slotAt(x: number, left: number, width: number, count: number): number {
	if (width <= 0) return 0;
	return Math.max(0, Math.min(count - 1, Math.floor(((x - left) / width) * count)));
}
