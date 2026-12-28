/**
 * Logica pura per la visualizzazione a finestre dello storico messaggi dell'agente.
 *
 * Se il numero totale di entry supera RENDER_WINDOW (300 entry),
 * vengono mostrate le ultime RENDER_WINDOW e un comando permette di
 * caricare le precedenti a blocchi successivi, preservando la viewport.
 */

export const RENDER_WINDOW = 300;

/**
 * Calcola il nuovo visibleCount incrementando a finestre di `step` (default RENDER_WINDOW),
 * con clamp inferiore a RENDER_WINDOW e superiore a `total`.
 */
export function clampVisibleCount(total: number, current: number, step = RENDER_WINDOW): number {
	if (total <= 0) return RENDER_WINDOW;
	const increment = step > 0 ? step : RENDER_WINDOW;
	return Math.min(total, Math.max(RENDER_WINDOW, current + increment));
}

interface TailEntry {
	id: number;
	kind: string;
	toolCallId?: string;
	messageTs?: number;
}

/**
 * Da' alle entry dello storico completo l'id delle righe provvisorie gia' a
 * schermo che rappresentano lo stesso messaggio: la lista a chiave riusa le
 * righe invece di toglierle e ridisegnarle.
 */
export function adoptTailIds(full: readonly TailEntry[], tail: readonly TailEntry[]): void {
	const keysOf = (entries: readonly TailEntry[]): (string | null)[] => {
		// Un messaggio dell'assistente puo' dare piu' entry con lo stesso istante.
		const seen = new Map<string, number>();
		return entries.map((entry) => {
			if (entry.kind === 'tool') return `tool:${entry.toolCallId}`;
			if (entry.messageTs === undefined) return null;
			const base = `${entry.kind}:${entry.messageTs}`;
			const part = seen.get(base) ?? 0;
			seen.set(base, part + 1);
			return `${base}:${part}`;
		});
	};
	const known = new Map<string, number>();
	keysOf(tail).forEach((key, index) => {
		if (key !== null) known.set(key, tail[index].id);
	});
	keysOf(full).forEach((key, index) => {
		if (key === null) return;
		const id = known.get(key);
		if (id === undefined) return;
		full[index].id = id;
		known.delete(key);
	});
}

/**
 * Restituisce il sottoinsieme di entry visibili (le ultime `visibleCount` entry).
 */
export function sliceVisibleEntries<T>(entries: readonly T[], visibleCount: number): T[] {
	if (entries.length <= visibleCount) return [...entries];
	return entries.slice(entries.length - visibleCount);
}

/**
 * Indica se ci sono entry precedenti non ancora mostrate nella finestra corrente.
 */
export function hasEarlierEntries(total: number, visibleCount: number): boolean {
	return total > visibleCount;
}

