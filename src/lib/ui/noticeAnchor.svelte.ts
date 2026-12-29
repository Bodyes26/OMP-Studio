/**
 * Dove appoggiare il mazzo degli avvisi: sul composer della chat a schermo.
 *
 * Il mazzo e' uno solo e non vive nella chat, perche' deve comparire anche
 * sopra le finestre aperte. Qui passa soltanto la posizione; senza una chat
 * visibile il mazzo torna sopra la barra di stato.
 */

export interface NoticePlace {
	left: number;
	width: number;
	/** Distanza dal fondo della finestra al bordo superiore del composer. */
	bottom: number;
}

let place = $state.raw<NoticePlace | null>(null);
/** Le chat restano montate anche nascoste: comanda solo quella a schermo. */
let owner: HTMLElement | null = null;

export function noticePlace(): NoticePlace | null {
	return place;
}

/** Azione sul blocco del composer; `active` vale solo per la chat a schermo. */
export function noticeAnchor(node: HTMLElement, active: boolean) {
	let running = false;

	function measure(): void {
		if (owner !== node) return;
		const rect = node.getBoundingClientRect();
		// Una scheda ha preso il posto del composer: il blocco non e' disegnato.
		if (rect.width === 0) {
			place = null;
			return;
		}
		// Lo spazio riservato agli avvisi fissi sta dentro il blocco, in cima.
		const room = node.querySelector<HTMLElement>('[data-notice-room]')?.offsetHeight ?? 0;
		const next = { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top - room };
		if (place && place.left === next.left && place.width === next.width && place.bottom === next.bottom) return;
		place = next;
	}

	const observer = new ResizeObserver(measure);

	function update(next: boolean): void {
		if (next === running) return;
		running = next;
		if (next) {
			owner = node;
			observer.observe(node);
			// Una colonna ridimensionata sposta il composer senza cambiargli misura.
			const surface = node.closest('.chat-surface');
			if (surface) observer.observe(surface);
			window.addEventListener('resize', measure);
			measure();
			return;
		}
		observer.disconnect();
		window.removeEventListener('resize', measure);
		if (owner === node) {
			owner = null;
			place = null;
		}
	}

	update(active);
	return { update, destroy: () => update(false) };
}
