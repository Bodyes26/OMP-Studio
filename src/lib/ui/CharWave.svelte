<!--
  Onda «al lavoro», durata ignota (GRA-004). I fotogrammi sono righe impilate e il
  compositore le fa scorrere a passi: nessun timer, nessun ridisegno del testo.
-->
<script lang="ts">
	import { waveFrames } from './glyphs.ts';

	let { cells = 9, active = true }: { cells?: number; active?: boolean } = $props();
	const frames = $derived(waveFrames(cells));
</script>

<span class="wave" aria-hidden="true">
	<span class="reel" class:active style:--frames={frames.length} style:--reel="{frames.length * 110}ms">{frames.join('\n')}</span>
</span>

<style>
	.wave {
		display: inline-block;
		flex: none;
		height: 16px;
		overflow: hidden;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		line-height: 16px;
		letter-spacing: 0.2px;
		color: var(--ink);
		user-select: none;
	}
	.reel { display: block; white-space: pre; }
	.reel.active { animation: wave-reel var(--reel) steps(var(--frames)) infinite; will-change: transform; }
	@keyframes wave-reel {
		to { transform: translateY(-100%); }
	}
</style>
