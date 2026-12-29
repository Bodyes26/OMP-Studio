/**
 * Navigazione da tastiera di una tablist (frecce, Home, End): sposta il fuoco
 * sulla scheda adiacente o estrema, come il Segmented condiviso. Restituisce
 * `null` senza cambiare nulla per combinazioni o tasti non gestiti.
 */
export function nextTabKey<T extends string>(
	event: KeyboardEvent,
	tabs: readonly T[],
	active: T
): T | null {
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
	if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return null;
	event.preventDefault();
	const index = tabs.indexOf(active);
	const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
	return event.key === 'Home'
		? tabs[0]
		: event.key === 'End'
			? tabs[tabs.length - 1]
			: tabs[(index + step + tabs.length) % tabs.length];
}
