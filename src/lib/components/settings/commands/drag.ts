/** Trascinamento di un comando dall'anteprima o dall'elenco, con i pointer event. */
import type { CommandManifestEntry, CommandPlacement, ComposerZone } from '#lib/agent/commandCatalog/types.ts';
import { placementsFor } from '#lib/agent/commandCatalog/layout.ts';

export interface DragState {
	id: string;
	x: number;
	y: number;
	/** Zona sotto il puntatore che accetta il comando; null se nessuna. */
	zone: ComposerZone | null;
	beforeId: string | null;
	/** Lasciando qui un comando dell'anteprima lo si toglie. */
	removing: boolean;
}

export type DropResult =
	| { kind: 'place'; placement: CommandPlacement; beforeId: string | null }
	| { kind: 'remove' };

interface Options {
	entry: CommandManifestEntry;
	/** Forma attuale, da mantenere se la zona di arrivo la consente. */
	form: CommandPlacement['form'] | undefined;
	fromPreview: boolean;
	onState: (state: DragState | null) => void;
	onDrop: (result: DropResult) => void;
}

/** Sotto questa distanza e' un clic, non un trascinamento. */
const THRESHOLD = 5;

export function startDrag(event: PointerEvent, { entry, form, fromPreview, onState, onDrop }: Options): void {
	if (event.button !== 0) return;
	const placements = placementsFor(entry);
	if (placements.length === 0) return;
	const originX = event.clientX;
	const originY = event.clientY;
	let state: DragState | null = null;
	let placement: CommandPlacement | null = null;

	const move = (e: PointerEvent) => {
		if (!state && Math.hypot(e.clientX - originX, e.clientY - originY) < THRESHOLD) return;
		const target = document.elementFromPoint(e.clientX, e.clientY);
		// Sopra lo spazio appena aperto non si ricalcola: eviterebbe il tremolio.
		if (state && target?.closest('.gap')) {
			state = { ...state, x: e.clientX, y: e.clientY };
			onState(state);
			return;
		}
		const bar = target?.closest<HTMLElement>('[data-zone]');
		const zone = (bar?.dataset.zone ?? null) as ComposerZone | null;
		const options = placements.filter((p) => p.zone === zone);
		placement = options.find((p) => p.form === form) ?? options[0] ?? null;
		let beforeId: string | null = null;
		if (bar && placement) {
			const next = [...bar.querySelectorAll<HTMLElement>('[data-command]')].find((el) => {
				const rect = el.getBoundingClientRect();
				return el.dataset.command !== entry.id && (rect.top > e.clientY || (rect.bottom >= e.clientY && rect.left + rect.width / 2 > e.clientX));
			});
			beforeId = next?.dataset.command ?? null;
		}
		state = {
			id: entry.id,
			x: e.clientX,
			y: e.clientY,
			zone: placement?.zone ?? null,
			beforeId,
			removing: fromPreview && !entry.locked && !target?.closest('[data-preview]')
		};
		onState(state);
	};

	const finish = (drop: boolean) => {
		window.removeEventListener('pointermove', move);
		window.removeEventListener('pointerup', up);
		window.removeEventListener('pointercancel', cancel);
		window.removeEventListener('keydown', key, true);
		if (!state) return;
		// Il clic che chiude il trascinamento non deve selezionare cio' che sta sotto.
		const swallow = (e: Event) => {
			e.preventDefault();
			e.stopImmediatePropagation();
		};
		window.addEventListener('click', swallow, true);
		setTimeout(() => window.removeEventListener('click', swallow, true), 50);
		if (drop) {
			if (placement) onDrop({ kind: 'place', placement, beforeId: state.beforeId });
			else if (state.removing) onDrop({ kind: 'remove' });
		}
		onState(null);
	};
	const up = () => finish(true);
	const cancel = () => finish(false);
	const key = (e: KeyboardEvent) => {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		finish(false);
	};

	window.addEventListener('pointermove', move);
	window.addEventListener('pointerup', up);
	window.addEventListener('pointercancel', cancel);
	window.addEventListener('keydown', key, true);
}
