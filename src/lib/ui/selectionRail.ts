import { motionReduced } from '#lib/agent/motionState.svelte.ts';

/** La selezione resta nel DOM, ancorata alla scheda. Solo il passaggio
 * legge la geometria, senza misure durante lo scroll o al ridimensionamento. */
export function selectionRail(track: HTMLElement, value: string | null) {
	let previous = track.querySelector<HTMLElement>('[data-selected-rail]');
	let flight: Animation | undefined;
	return {
		update(next: string | null) {
			if (next === value) return;
			value = next;
			const origin = previous;
			previous = track.querySelector<HTMLElement>('[data-selected-rail]');
			if (!previous || !origin?.isConnected || motionReduced()) {
				flight?.cancel();
				return;
			}
			// Se si cambia ancora scheda, ripartire dal punto gia' raggiunto.
			const from = origin.getBoundingClientRect();
			flight?.cancel();
			const to = previous.getBoundingClientRect();
			if (!from.width || !to.width) return;
			const style = getComputedStyle(track);
			flight = previous.animate([
				{ transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})` },
				{ transform: 'none' }
			], {
				duration: parseFloat(style.getPropertyValue('--dur-gesture')) || 150,
				easing: style.getPropertyValue('--ease-out').trim() || 'ease-out'
			});
		},
		destroy() { flight?.cancel(); }
	};
}
