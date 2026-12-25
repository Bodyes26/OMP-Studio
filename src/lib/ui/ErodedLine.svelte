<!-- Linea che si consuma in caratteri (GRA-002): decorativa, ferma, tagliata dal contenitore. -->
<script lang="ts">
	import { erodedLine } from './glyphs.ts';

	let { seed = 1, length = 160, hold = 0.04 }: { seed?: number; length?: number; hold?: number } = $props();
	const text = $derived(erodedLine(length, seed, hold));
</script>

<span class="eroded" aria-hidden="true">{text}</span>

<style>
	.eroded {
		display: block;
		flex: 1;
		min-width: 0;
		height: 9px;
		overflow: hidden;
		white-space: pre;
		font-family: var(--font-mono);
		font-size: 8px;
		font-weight: 700;
		line-height: 9px;
		letter-spacing: 0.4px;
		color: var(--ink-faint);
		opacity: 0.55;
		user-select: none;
	}
</style>
