import { motionReduced } from '#lib/agent/motionState.svelte.ts';

/** La selezione resta nel DOM, ancorata alla scheda. Solo il passaggio
 * legge la geometria, senza misure durante lo scroll o al ridimensionamento. */
export function selectionRail(track: HTMLElement, value: string | null) {
	let previous = track.querySelector<HTMLElement>('[data-selected-rail]');
	let flight: Animation | undefined;
	let frame = 0;
	let origin: HTMLElement | null = null;
	return {
		update(next: string | null) {
			if (next === value) return;
			value = next;
			// Con due cambi nello stesso frame si parte dalla scheda ancora a schermo.
			if (!frame) origin = previous;
			previous = track.querySelector<HTMLElement>('[data-selected-rail]');
			// Le misure aspettano il frame, prima che si disegni: nel tick del
			// cambio forzerebbero il layout dell'intero documento (PERF-020).
			frame ||= requestAnimationFrame(fly);
		},
		destroy() {
			cancelAnimationFrame(frame);
			flight?.cancel();
		}
	};

	function fly() {
		frame = 0;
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
	}
}
