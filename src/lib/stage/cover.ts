// Quando qualcosa di Studio copre un palco (PERF-030).
//
// Una WebView nativa sta sempre sopra la pagina: un menu o un dialogo che le
// passa davanti resterebbe sotto. Non si chiede a ogni finestrella di
// dichiararsi: si guarda cosa c'e' davvero sopra il posto del palco.

/** Mentre e' coperto si controlla spesso: la chiusura di un menu non ha un evento sicuro. */
const COVERED_CHECK_MS = 80;
/** Da libero basta un controllo di sicurezza: le aperture note arrivano dagli eventi. */
const FREE_CHECK_MS = 1000;
const COLUMNS = 9;
const ROWS = 7;

interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** Punti di prova dentro il riquadro, bordi compresi: un menu spesso ne copre solo un angolo. */
export function samplePoints(box: Box, columns = COLUMNS, rows = ROWS): [number, number][] {
	const points: [number, number][] = [];
	const width = box.right - box.left;
	const height = box.bottom - box.top;
	if (width < 4 || height < 4) return points;
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < columns; column++) {
			points.push([box.left + 2 + ((width - 4) * column) / (columns - 1), box.top + 2 + ((height - 4) * row) / (rows - 1)]);
		}
	}
	return points;
}

export function overlaps(a: Box, b: Box): boolean {
	return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Vero se un menu, un dialogo o un'altra superficie passa davanti a `node`. */
export function isCovered(node: HTMLElement): boolean {
	const box = node.getBoundingClientRect();
	const points = samplePoints(box);
	if (points.length === 0) return false;
	const root = node.ownerDocument;
	// I menu piccoli possono cadere fra due punti di prova. Suggerimenti e
	// contenitori vuoti lasciano passare il puntatore: non nascondono il design.
	for (const layer of root.querySelectorAll<HTMLElement>(':popover-open, dialog[open]')) {
		if (layer.contains(node) || layer.matches('[role="tooltip"], [data-passive]')) continue;
		if (overlaps(box, layer.getBoundingClientRect())) return true;
	}
	return points.some(([x, y]) => {
		const top = root.elementFromPoint(x, y);
		return top !== null && top !== node && !node.contains(top) && !top.contains(node);
	});
}

/** Segue la copertura di `node` e chiama `report` a ogni cambio. */
export function watchCover(node: HTMLElement, report: (covered: boolean) => void): () => void {
	const root = node.ownerDocument;
	const view = root.defaultView!;
	let covered = false;
	let frame = 0;
	let timer = 0;
	const check = () => {
		frame = 0;
		const next = isCovered(node);
		if (next !== covered) report((covered = next));
		view.clearTimeout(timer);
		timer = view.setTimeout(check, covered ? COVERED_CHECK_MS : FREE_CHECK_MS);
	};
	// Al fotogramma dopo: la finestrella appena aperta ha gia' posizione e misura.
	const soon = () => {
		frame ||= view.requestAnimationFrame(check);
	};
	const opened = new MutationObserver(soon);
	opened.observe(root.documentElement, { subtree: true, attributeFilter: ['open'] });
	const events = ['toggle', 'pointerup', 'keydown', 'contextmenu'] as const;
	for (const name of events) root.addEventListener(name, soon, { capture: true, passive: true });
	check();
	return () => {
		opened.disconnect();
		for (const name of events) root.removeEventListener(name, soon, { capture: true });
		view.cancelAnimationFrame(frame);
		view.clearTimeout(timer);
	};
}
