// Zoom e spostamento della tela (SD-043…SD-047).
//
// Le decisioni stanno qui, fuori dal componente, perche' valgono in due posti:
// sulla tela di Studio e dentro il prototipo interattivo, che e' un documento a
// parte e riceve lui rotella, pizzico e tasti quando ha il puntatore o il fuoco.
import { inline, KEY_OWNERS } from './boards.ts';
import type { Grid } from './layout.ts';

export const NAV_MESSAGE = 'studio-design-nav';

/** `toggle` alterna 100% e adattato. */
export type ZoomCommand = 'in' | 'out' | 'toggle';

/** Dove la barra spaziatrice serve a chi ha il fuoco. */
export const SPACE_OWNERS = `${KEY_OWNERS}, a[href], audio, video`;
/** Dentro il prototipo anche i pulsanti la tengono: la' non si sa se e' seguito un trascinamento. */
const BOARD_SPACE_OWNERS = `${SPACE_OWNERS}, button, summary, [role="button"], [role="switch"], [role="checkbox"]`;

/**
 * Il fattore di zoom di un evento della rotella. Uno scatto del mouse (100 o
 * 120) vale circa il 12%. Il pizzico su Chromium arriva come rotella con Ctrl e
 * valori piccoli, da seguire in proporzione; con Cmd la rotella e' quella vera.
 * Viaggia come sorgente dentro il prototipo: dipende solo dai suoi argomenti.
 */
export function wheelFactor(deltaY: number, ctrlKey: boolean): number {
	const size = Math.abs(deltaY);
	const step = ctrlKey ? Math.min(size * 0.01, 0.12) : 0.12 * (1 - Math.exp(-size / 40));
	return Math.exp(-Math.sign(deltaY) * step);
}

/** Il comando di zoom di un tasto. Ctrl/Cmd+1 no: apre il primo progetto. Anche questa viaggia come sorgente. */
export function zoomKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): ZoomCommand | null {
	if (event.altKey || !(event.ctrlKey || event.metaKey)) return null;
	// Sulla tastiera USA il + e' Maiusc+=; su quella italiana Maiusc+0 e' =.
	if (event.key === '+' || (event.key === '=' && !event.shiftKey)) return 'in';
	if (event.key === '-') return 'out';
	return event.key === '0' ? 'toggle' : null;
}

/** Funzione eseguita dentro il prototipo: inoltra zoom e spostamento che il prototipo non usa. */
function navigationRuntime(factor: typeof wheelFactor, command: typeof zoomKey, owners: string, type: string) {
	const send = (message: object) => window.parent.postMessage({ type, ...message }, '*');
	window.addEventListener('wheel', (event) => {
		if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
		event.preventDefault();
		send({ zoom: factor(event.deltaY, event.ctrlKey), x: event.clientX, y: event.clientY });
	}, { passive: false });
	let pinch = 1;
	window.addEventListener('gesturestart', (event) => {
		pinch = 1;
		event.preventDefault();
	});
	window.addEventListener('gesturechange', (raw) => {
		const event = raw as Event & { scale: number; clientX: number; clientY: number };
		if (event.defaultPrevented) return;
		event.preventDefault();
		send({ zoom: event.scale / pinch, x: event.clientX, y: event.clientY });
		pinch = event.scale;
	});
	window.addEventListener('keydown', (event) => {
		const found = command(event);
		if (!found) return;
		event.preventDefault();
		send({ command: found });
	}, true);
	let held = false;
	const release = () => {
		if (held) send({ grab: false });
		held = false;
	};
	window.addEventListener('keydown', (event) => {
		if (event.key !== ' ' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (event.target instanceof Element && event.target.closest(owners)) return;
		event.preventDefault();
		if (!held) send({ grab: true });
		held = true;
	});
	window.addEventListener('keyup', (event) => {
		if (event.key === ' ') release();
	});
	window.addEventListener('blur', release);
	// Coordinate dello schermo: quelle della pagina si muovono insieme alla tavola.
	let last: { x: number; y: number } | null = null;
	const middle = (event: MouseEvent) => event.button === 1 && !event.defaultPrevented && !(event.target instanceof Element && event.target.closest('a[href]'));
	window.addEventListener('mousedown', (event) => {
		// Su Windows il tasto centrale avvierebbe lo scorrimento automatico.
		if (middle(event)) event.preventDefault();
	});
	window.addEventListener('pointerdown', (event) => {
		if (!middle(event)) return;
		last = { x: event.screenX, y: event.screenY };
		document.documentElement.setPointerCapture(event.pointerId);
	});
	window.addEventListener('pointermove', (event) => {
		if (!last) return;
		send({ panX: event.screenX - last.x, panY: event.screenY - last.y });
		last = { x: event.screenX, y: event.screenY };
	});
	const stop = () => (last = null);
	window.addEventListener('pointerup', stop);
	window.addEventListener('pointercancel', stop);
}

export function navigationScript(): string {
	const owners = JSON.stringify(BOARD_SPACE_OWNERS).replace(/</g, '\\u003c');
	return `<script>(${inline(navigationRuntime)})(${inline(wheelFactor)},${inline(zoomKey)},${owners},${JSON.stringify(NAV_MESSAGE)});</script>`;
}

export interface View {
	zoom: number;
	x: number;
	y: number;
}

export interface Area {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** Quanto della griglia resta sempre a schermo. */
const KEEP = 48;

/**
 * Le zone in cui la vista puo' stare: ogni tavola piu' lo spazio fino a meta'
 * strada dalle vicine. Senza, ingrandendo molto non si passerebbe da una tavola
 * all'altra; verso l'esterno invece il bordo e' quello della tavola.
 */
export function gridAreas({ cells }: Grid): Area[] {
	const rows: Array<{ top: number; bottom: number }> = [];
	for (const cell of cells) {
		const row = rows.at(-1);
		if (row?.top === cell.y) row.bottom = Math.max(row.bottom, cell.y + cell.height);
		else rows.push({ top: cell.y, bottom: cell.y + cell.height });
	}
	let row = 0;
	return cells.map((cell, index) => {
		if (rows[row]!.top !== cell.y) row++;
		const before = cells[index - 1];
		const after = cells[index + 1];
		const above = rows[row - 1];
		const below = rows[row + 1];
		return {
			left: before?.y === cell.y ? (before.x + before.width + cell.x) / 2 : cell.x,
			right: after?.y === cell.y ? (cell.x + cell.width + after.x) / 2 : cell.x + cell.width,
			top: above ? (above.bottom + cell.y) / 2 : cell.y,
			bottom: below ? (rows[row]!.bottom + below.top) / 2 : cell.y + cell.height
		};
	});
}

/** La vista piu' vicina a quella chiesta che non perde di vista le tavole. */
export function keepInView(view: View, areas: readonly Area[], width: number, height: number): View {
	let best: { x: number; y: number } | null = null;
	for (const area of areas) {
		const x = shift(view.x + area.left * view.zoom, view.x + area.right * view.zoom, width);
		const y = shift(view.y + area.top * view.zoom, view.y + area.bottom * view.zoom, height);
		if (!x && !y) return view;
		if (!best || Math.abs(x) + Math.abs(y) < Math.abs(best.x) + Math.abs(best.y)) best = { x, y };
	}
	return best ? { zoom: view.zoom, x: view.x + best.x, y: view.y + best.y } : view;
}

/** Di quanto spostare un tratto perche' ne resti a schermo almeno KEEP, o tutto se e' piu' corto. */
function shift(from: number, to: number, size: number): number {
	const keep = Math.min(KEEP, to - from, size / 2);
	if (to < keep) return keep - to;
	return from > size - keep ? size - keep - from : 0;
}
