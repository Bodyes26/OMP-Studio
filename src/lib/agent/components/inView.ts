// Un solo IntersectionObserver per il lavoro di resa che vale solo a schermo
// (colori del codice, diagrammi). Il contenuto saltato con `content-visibility`
// (chat nascoste) non interseca, quindi resta rimandato anche li'.

const watchers = new WeakMap<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

/** Attachment Svelte: `set` dice se il nodo e' dentro o vicino alla finestra. */
export function inView(set: (visible: boolean) => void) {
	return (node: Element) => {
		if (typeof IntersectionObserver === 'undefined') {
			set(true);
			return;
		}
		observer ??= new IntersectionObserver(
			(entries) => {
				for (const entry of entries) watchers.get(entry.target)?.(entry.isIntersecting);
			},
			{ rootMargin: '200px' }
		);
		watchers.set(node, set);
		observer.observe(node);
		return () => {
			observer?.unobserve(node);
			watchers.delete(node);
			set(false);
		};
	};
}
