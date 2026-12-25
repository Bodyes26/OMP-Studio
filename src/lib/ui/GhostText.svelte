<!--
  Testo che si sta formando (GRA-005): la riga entra da sinistra una volta, poi
  respira appena. Due traslazioni opposte la scoprono senza ridisegnare il testo.
-->
<script lang="ts">
	import { erodedLine } from './glyphs.ts';

	let { width = '100%', seed = 1 }: { width?: string; seed?: number } = $props();
	const text = $derived(erodedLine(110, seed + 40, 0.12));
</script>

<span class="ghost" style:width aria-hidden="true"><span class="window"><span class="text">{text}</span></span></span>

<style>
	.ghost {
		display: block;
		max-width: 100%;
		height: 15px;
		overflow: hidden;
		transition: width 0.3s var(--ease-reveal);
		user-select: none;
	}
	.window {
		display: block;
		overflow: hidden;
		animation: ghost-window 0.42s var(--ease-reveal) backwards;
	}
	.text {
		display: block;
		white-space: pre;
		font-family: var(--font-mono);
		font-size: 12.5px;
		line-height: 15px;
		color: var(--ink-faint);
		opacity: 0.6;
		animation:
			ghost-text 0.42s var(--ease-reveal) backwards,
			ghost-breathe 1.4s ease-in-out 0.42s infinite alternate;
	}
	@keyframes ghost-window { from { transform: translateX(-100%); } }
	@keyframes ghost-text { from { transform: translateX(100%); } }
	@keyframes ghost-breathe { to { opacity: 0.3; } }
	@media (prefers-reduced-motion: reduce) {
		.window, .text { animation: none; }
	}
	:global(:root[data-animations='false']) .window,
	:global(:root[data-animations='false']) .text { animation: none; }
</style>
