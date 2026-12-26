// Griglia delle tavole (SD-018).
//
// L'agente aggiunge le tavole una dopo l'altra e la pagina diventa una
// striscia: qui si dispongono per l'occhio. Le tavole di uno stesso gruppo
// (varianti, chiaro e scuro) restano vicine; fra i possibili a capo si sceglie
// quello che le mostra piu' grandi nello spazio disponibile.
import type { BoardsMeta } from './boards.ts';
import type { FrameBox } from './document.ts';

export interface GridCell extends FrameBox {
	group: string;
}

export interface Grid {
	cells: GridCell[];
	width: number;
	height: number;
}

const GAP = 80;
/** Spazio fra le righe: ci sta il nome della tavola, che a schermo ha misura fissa. */
const ROW_GAP = 200;

/** «Chat · scuro» e «Chat · chiaro» sono la stessa schermata, anche senza un gruppo dichiarato. */
function groupOf(frame: FrameBox, meta: BoardsMeta): string {
	return meta[frame.id]?.group ?? frame.name.replace(/\s+[·\-–—|]\s+(dark|light|scuro|chiaro|tema scuro|tema chiaro)$/i, '');
}

export function gridLayout(frames: readonly FrameBox[], meta: BoardsMeta, aspect: number): Grid {
	if (!frames.length) return { cells: [], width: 0, height: 0 };
	const groups = new Map<string, FrameBox[]>();
	for (const frame of frames) {
		const key = groupOf(frame, meta);
		const list = groups.get(key);
		if (list) list.push(frame);
		else groups.set(key, [frame]);
	}
	const ordered = [...groups].flatMap(([group, list]) => list.map((frame, index) => ({ frame, group, start: index === 0, size: list.length })));
	let best: Grid | null = null;
	let bestScale = 0;
	for (let columns = 1; columns <= frames.length; columns++) {
		const grid = place(ordered, columns);
		const scale = Math.min(aspect / grid.width, 1 / grid.height);
		if (scale > bestScale) {
			best = grid;
			bestScale = scale;
		}
	}
	return best!;
}

function place(ordered: ReadonlyArray<{ frame: FrameBox; group: string; start: boolean; size: number }>, columns: number): Grid {
	const cells: GridCell[] = [];
	let x = 0;
	let y = 0;
	let rowHeight = 0;
	let inRow = 0;
	let width = 0;
	for (const { frame, group, start, size } of ordered) {
		// Un gruppo che ci sta in una riga non si spezza.
		if (inRow > 0 && (inRow >= columns || (start && size <= columns && inRow + size > columns))) {
			x = 0;
			y += rowHeight + ROW_GAP;
			rowHeight = 0;
			inRow = 0;
		}
		cells.push({ ...frame, group, x, y });
		x += frame.width + GAP;
		width = Math.max(width, x - GAP);
		rowHeight = Math.max(rowHeight, frame.height);
		inRow++;
	}
	return { cells, width, height: y + rowHeight };
}
