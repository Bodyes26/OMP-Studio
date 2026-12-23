<!-- Scena di pietra: decorativa, versioni e stato sono anche testo nella finestra. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { StoneScene, type StoneState } from './stoneScene.ts';

	let { state: scene }: { state: StoneState } = $props();

	let canvas = $state<HTMLCanvasElement | null>(null);
	let renderer = $state.raw<StoneScene | null>(null);

	$effect(() => {
		if (!canvas) return;
		const created = new StoneScene(canvas, untrack(() => scene), motionReduced);
		renderer = created;
		return () => created.destroy();
	});
	$effect(() => renderer?.set(scene));
</script>

<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
	}
</style>
