<!--
  Excavation.svelte — Lo scavo sopra una tavola in costruzione (F26).

  Si mette sopra l'iframe, dentro un contenitore posizionato grande quanto la
  tavola; non intercetta mai il puntatore. Senza `regions` l'intera tavola e'
  una parte sola, guidata da `done` e `front`. `finish()` scava il resto e
  `onDone` avvisa quando si puo' smontare.
-->
<script lang="ts">
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { onThemeChange } from '#lib/theme.ts';
	import { Excavation, type ExcavationRegion } from './excavation.ts';

	let {
		width,
		height,
		scale,
		regions,
		done = false,
		front,
		onDone
	}: {
		/** Misura della tavola in pixel di tavola. */
		width: number;
		height: number;
		/** Scala con cui la tavola e' mostrata. */
		scale: number;
		regions?: readonly ExcavationRegion[];
		done?: boolean;
		front?: number;
		onDone?: () => void;
	} = $props();

	let canvas = $state<HTMLCanvasElement | null>(null);
	let excavation = $state.raw<Excavation | null>(null);

	$effect(() => {
		if (!canvas) return;
		const created = new Excavation(canvas, { reduced: motionReduced(), onDone: () => onDone?.() });
		const unsubscribe = onThemeChange(() => created.refresh());
		excavation = created;
		return () => {
			unsubscribe();
			created.destroy();
			excavation = null;
		};
	});

	$effect(() => {
		excavation?.update({
			width,
			height,
			scale,
			regions: regions ?? [{ id: 'board', rect: { x: 0, y: 0, w: width, h: height }, done, front }]
		});
	});

	/** Scava tutto quello che resta, in al massimo 900 ms. */
	export function finish() {
		excavation?.finish();
	}
</script>

<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
</style>
