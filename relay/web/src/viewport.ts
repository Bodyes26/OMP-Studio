/**
 * Allinea il layout a fisso della PWA al viewport *visivo* del telefono.
 *
 * Su iOS la tastiera virtuale non ridimensiona il viewport di layout: copre il
 * fondo di tutto cio' che e' `position: fixed` (composer e domande) finche' il
 * layout non segue `visualViewport`. Pubblica su :root:
 * - `--app-height`: altezza visibile (barra di Safari e tastiera escluse);
 * - `--app-top`: scostamento del viewport visivo, per quando iOS scorre la pagina;
 * - `data-keyboard`: presente con la tastiera aperta, dove l'area sicura della
 *   barra home non c'e' piu' e non va sommata al padding del composer;
 * - `data-standalone`: app aperta dalla schermata Home, con
 *   `--app-layout-height`, l'altezza vera dello schermo per la shell.
 *
 * Nell'app installata con `viewport-fit=cover` WebKit riporta
 * `visualViewport.height` (e `100dvh`) *meno* le aree sicure (WebKit 254868):
 * a tastiera chiusa usarlo cosi' lascia una fascia vuota sotto il composer.
 * Un elemento `position: fixed` con `top: 0; bottom: 0` misura l'altezza vera.
 * A tastiera aperta il bordo visibile e' il limite: sommare l'inset della
 * barra Home puo' mandare il fondo della chat sotto la tastiera.
 */

/** Sotto questa differenza e' la barra degli indirizzi che si muove, non la tastiera. */
const KEYBOARD_MIN_DELTA_PX = 120;

function isStandalone(): boolean {
	return (
		window.matchMedia('(display-mode: standalone)').matches ||
		(navigator as Navigator & { standalone?: boolean }).standalone === true
	);
}

/**
 * Sonda invisibile alta quanto il viewport di layout. Larga 0: iOS colora la
 * barra di stato prendendo il fondo degli elementi fissi larghi in cima, e una
 * sonda a tutta larghezza (trasparente) rimetterebbe la sfocatura.
 */
function createProbe(): HTMLElement {
	const probe = document.createElement('div');
	probe.setAttribute('aria-hidden', 'true');
	probe.style.cssText =
		'position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none';
	document.body.appendChild(probe);
	return probe;
}

export function initViewportSync(): void {
	const vv = window.visualViewport;
	if (!vv) return;
	const root = document.documentElement;
	const standalone = isStandalone();
	if (standalone) root.dataset.standalone = '';
	const probe = standalone ? createProbe() : null;
	let frame = 0;

	const apply = () => {
		frame = 0;
		// Lo zoom volontario della pagina non e' la tastiera: il layout resta
		// stabile mentre Safari ingrandisce il contenuto per l'accessibilita'.
		if (vv.scale !== 1) return;
		const layoutHeight = probe?.getBoundingClientRect().height ?? window.innerHeight;
		const top = Math.max(0, vv.offsetTop);
		const keyboardOpen = layoutHeight - vv.height > KEYBOARD_MIN_DELTA_PX;
		const height = probe && !keyboardOpen ? Math.max(vv.height, layoutHeight - top) : vv.height;
		// Arrotonda verso l'interno: il fondo non supera mai il limite visibile.
		const pixelTop = Math.ceil(top);
		root.style.setProperty('--app-top', `${pixelTop}px`);
		root.style.setProperty('--app-height', `${Math.max(0, Math.floor(top + height) - pixelTop)}px`);
		if (probe) root.style.setProperty('--app-layout-height', `${Math.round(layoutHeight)}px`);
		if (keyboardOpen) root.dataset.keyboard = '';
		else delete root.dataset.keyboard;
	};
	const schedule = () => {
		if (!frame) frame = requestAnimationFrame(apply);
	};

	vv.addEventListener('resize', schedule);
	vv.addEventListener('scroll', schedule);
	apply();
}
