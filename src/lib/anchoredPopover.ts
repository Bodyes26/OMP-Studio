/**
 * Ancoraggio di un pannello sospeso a un elemento della pagina.
 *
 * Due pezzi in uno, perche' in un guscio desktop vanno sempre insieme:
 *
 * 1. **Top layer.** Il pannello dichiara `popover="manual"` e l'azione lo apre
 *    con `showPopover()`. Nel top layer non viene tagliato da nessun
 *    `overflow` e non partecipa alla lotta degli `z-index`. `manual` e non
 *    `auto` perche' la chiusura la governa il componente: `auto` chiuderebbe
 *    ogni altro popover aperto e sparirebbe al primo click, comportamento
 *    sbagliato per un pannello che nasce al passaggio del mouse.
 * 2. **Piazzamento in JS.** CSS Anchor Positioning risolverebbe tutto in due
 *    righe ma non esiste su WKWebView prima di Safari 26, quindi su macOS 14 e
 *    15 il pannello finirebbe fuori posto. Le coordinate si calcolano qui:
 *    ribaltamento (verticale sotto l'ancora, orizzontale per i sottomenu
 *    laterali) quando dal lato preferito non c'e' spazio, blocco dentro i
 *    bordi della finestra, e ricalcolo su scroll, resize e cambio di
 *    dimensione del pannello.
 */

export type AnchorPlacement =
	| 'top'
	| 'top-start'
	| 'top-end'
	| 'bottom'
	| 'bottom-start'
	| 'bottom-end'
	| 'right-start';

export interface AnchoredOptions {
	/** Elemento a cui agganciarsi. Se manca, il pannello puo' agganciarsi a `point`. */
	anchor?: HTMLElement | null;
	/** Punto {x, y} a cui agganciarsi in assenza di un elemento ancora (es. cursore per menu contestuale). */
	point?: { x: number; y: number } | null;
	/** Distanza fra ancora e pannello. */
	offset?: number;
	/** Margine minimo dai bordi della finestra. */
	padding?: number;
	placement?: AnchorPlacement;
	/** Solo per `right-start`: elemento a cui allineare il bordo superiore.
	 *  Un sottomenu esce dal bordo del pannello (l'ancora) ma parte all'altezza
	 *  della riga che lo apre. Se manca, si allinea all'ancora. */
	alignTo?: HTMLElement | null;
	/** Larghezza del pannello uguale a quella dell'ancora: serve ai menu di
	 *  selezione, che devono sembrare la continuazione del loro trigger. */
	matchWidth?: boolean;
	/** Pubblica lo spazio verticale disponibile nella variabile CSS
	 *  `--anchored-space`, che il pannello compone con il proprio limite. */
	constrainHeight?: boolean;
	/** Notifica il ribaltamento (verticale, o orizzontale per `right-start`):
	 *  serve al pannello per spostare il ponte del mouse dal lato giusto. */
	onFlip?: (flipped: boolean) => void;
	/** Attiva l'animazione d'ingresso rv-lift condivisa (150ms blur 3px).
	 *  Se l'elemento usa gia' una transizione rvLift o la classe rv-lift,
	 *  non viene duplicata l'animazione. */
	motion?: boolean;
	/** Mantiene la card ferma durante il riordino, finche' il puntatore resta dentro. */
	fixedPosition?: { left: number; top: number } | null;
}

const DEFAULTS = {
	offset: 6,
	padding: 8,
	placement: 'bottom-start' as AnchorPlacement,
	matchWidth: false,
	constrainHeight: false,
	motion: true
};

/** Sotto questa soglia il pannello non si comprime: meglio uscire dai bordi
 *  che diventare una fessura di due righe. */
const MIN_CONSTRAINED_HEIGHT = 180;

export function anchoredPopover(node: HTMLElement, options: AnchoredOptions = {}) {
	let current = { ...DEFAULTS, ...options };
	let frame = 0;
	let flipped = false;

	// Se la Popover API non c'e' (WebKit < 17), l'attributo `popover` terrebbe
	// il nodo a `display: none`: meglio togliere l'attributo e lasciare che il
	// pannello viva come elemento fisso con il suo z-index.
	const supportsPopover = typeof node.showPopover === 'function';
	if (supportsPopover) {
		node.style.position = 'fixed';
		node.style.margin = '0';
		node.style.inset = 'auto';
		try {
			node.showPopover();
		} catch {
			// Gia' aperto: nessun problema, si passa al piazzamento.
		}
	} else {
		node.removeAttribute('popover');
	}

	// I valori predefiniti restano nel CSS: leggere lo stile tra due scritture
	// forzerebbe un ricalcolo a ogni aggiornamento delle opzioni.
	function applyMotion() {
		if (current.motion && !node.classList.contains('anchored-lift')) {
			node.classList.add('rv-lift', 'anchored-lift');
		}
	}
	applyMotion();

	function place() {
		frame = 0;
		if (current.fixedPosition) {
			const { left, top } = current.fixedPosition;
			const maxLeft = window.innerWidth - node.offsetWidth - current.padding;
			const maxTop = window.innerHeight - node.offsetHeight - current.padding;
			node.style.left = `${Math.round(Math.max(current.padding, Math.min(left, maxLeft)))}px`;
			node.style.top = `${Math.round(Math.max(current.padding, Math.min(top, maxTop)))}px`;
			return;
		}
		const anchor = current.anchor;
		const point = current.point;
		const hasAnchor = Boolean(anchor?.isConnected);
		if (!hasAnchor && !point) return;

		const { offset, padding, placement, matchWidth, constrainHeight } = current;

		if (!hasAnchor && point) {
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			const width = node.offsetWidth;
			const height = node.offsetHeight;

			let left = point.x;
			let top = point.y;

			// Orizzontale: apre a destra del cursore, ribalta a sinistra se non entra
			if (left + width > vw - padding) {
				left = point.x - width;
			}
			if (left < padding) {
				left = point.x;
			}

			// Verticale: apre sotto il cursore, ribalta sopra se non entra
			if (top + height > vh - padding) {
				top = point.y - height;
			}
			if (top < padding) {
				top = point.y;
			}

			// Clamp rigoroso entro i margini della finestra
			left = Math.max(padding, Math.min(vw - width - padding, left));
			top = Math.max(padding, Math.min(vh - height - padding, top));

			node.style.left = `${Math.round(left)}px`;
			node.style.top = `${Math.round(top)}px`;

			const flip = top < point.y;
			if (flip !== flipped) {
				flipped = flip;
				current.onFlip?.(flip);
			}
			return;
		}

		const rect = anchor!.getBoundingClientRect();

		// La larghezza si impone prima di misurare l'altezza: il contenuto
		// rifluisce, e un'altezza misurata sulla larghezza vecchia sbaglierebbe
		// il ribaltamento.
		if (matchWidth) {
			const target = `${Math.round(rect.width)}px`;
			if (node.style.width !== target) node.style.width = target;
		}

		const spaceBelow = window.innerHeight - rect.bottom - offset - padding;
		const spaceAbove = rect.top - offset - padding;

		// Lo spazio disponibile si pubblica come variabile CSS invece di
		// scrivere `max-height` inline: cosi' il pannello lo compone con il
		// proprio limite (`min(320px, var(--anchored-space))`) invece di
		// vederselo sovrascritto. Si misura sul lato che verra' scelto,
		// altrimenti un pannello ribaltato resterebbe tagliato in alto.
		if (constrainHeight) {
			const side = Math.max(spaceBelow, spaceAbove, MIN_CONSTRAINED_HEIGHT);
			const limit = `${Math.round(side)}px`;
			if (node.style.getPropertyValue('--anchored-space') !== limit) {
				node.style.setProperty('--anchored-space', limit);
			}
		}

		const width = node.offsetWidth;
		const height = node.offsetHeight;

		if (placement === 'right-start') {
			const row = current.alignTo?.isConnected ? current.alignTo.getBoundingClientRect() : rect;
			const spaceRight = window.innerWidth - rect.right - offset - padding;
			const spaceLeft = rect.left - offset - padding;
			const flipSide = width > spaceRight && spaceLeft > spaceRight;
			const sideLeft = flipSide
				? Math.max(padding, rect.left - offset - width)
				: Math.min(rect.right + offset, window.innerWidth - padding - width);
			const sideTop = Math.min(row.top, window.innerHeight - padding - height);
			node.style.left = `${Math.round(sideLeft)}px`;
			node.style.top = `${Math.round(Math.max(padding, sideTop))}px`;
			if (flipSide !== flipped) {
				flipped = flipSide;
				current.onFlip?.(flipSide);
			}
			return;
		}
		// Si ribalta solo se sopra c'e' davvero piu' spazio: un pannello alto
		// che non entra da nessuna parte resta sotto l'ancora, dove l'utente
		// lo aspetta, e scorre al proprio interno.
		const isTop = placement === 'top' || placement === 'top-start' || placement === 'top-end';
		const isEnd = placement === 'bottom-end' || placement === 'top-end';
		const isCenter = placement === 'bottom' || placement === 'top';

		// Si ribalta solo se dall'altro lato c'e' davvero piu' spazio:
		// un pannello alto che non entra da nessuna parte resta sul lato preferito.
		const flip = isTop
			? height > spaceAbove && spaceBelow > spaceAbove
			: height > spaceBelow && spaceAbove > spaceBelow;

		const shouldBeAbove = isTop ? !flip : flip;

		const top = shouldBeAbove
			? Math.max(padding, rect.top - offset - height)
			: Math.min(rect.bottom + offset, window.innerHeight - padding - height);

		let preferredLeft: number;
		if (isCenter) {
			preferredLeft = rect.left + (rect.width - width) / 2;
		} else if (isEnd) {
			preferredLeft = rect.right - width;
		} else {
			preferredLeft = rect.left;
		}

		const maxLeft = window.innerWidth - padding - width;
		const left = Math.max(padding, Math.min(preferredLeft, Math.max(padding, maxLeft)));

		node.style.left = `${Math.round(left)}px`;
		node.style.top = `${Math.round(Math.max(padding, top))}px`;
		if (flip !== flipped) {
			flipped = flip;
			current.onFlip?.(flip);
		}
	}

	function schedule() {
		if (frame) return;
		frame = requestAnimationFrame(place);
	}

	// `scroll` in fase di capture: la barra delle tessere scorre in orizzontale
	// e non fa bubbling dell'evento fino a window.
	function onScroll(event: Event) {
		if (event.target instanceof Node && node.contains(event.target)) return;
		schedule();
	}
	window.addEventListener('scroll', onScroll, true);
	window.addEventListener('resize', schedule);
	const observer = new ResizeObserver(schedule);
	observer.observe(node);
	place();

	return {
		update(next: AnchoredOptions) {
			current = { ...DEFAULTS, ...next };
			applyMotion();
			schedule();
		},
		destroy() {
			if (frame) cancelAnimationFrame(frame);
			window.removeEventListener('scroll', onScroll, true);
			window.removeEventListener('resize', schedule);
			observer.disconnect();
			if (supportsPopover && node.isConnected) {
				try {
					node.hidePopover();
				} catch {
					// Chiuso da altri: niente da fare.
				}
			}
		}
	};
}
