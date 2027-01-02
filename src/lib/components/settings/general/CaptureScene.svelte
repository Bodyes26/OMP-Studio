<!-- Disegno di uno schermo con Studio e un'altra app: mette in luce cosa prende ogni modo di cattura. -->
<script lang="ts">
	import BrandMark from '#lib/ui/BrandMark.svelte';
	import type { CaptureMode } from '#lib/stores/settings.svelte.ts';

	let { mode }: { mode: CaptureMode } = $props();
</script>

<div class="scene mode-{mode}" aria-hidden="true">
	<div class="win studio">
		<header><span class="logo"><BrandMark /></span></header>
		<div class="lines"><i></i><i></i><i></i></div>
	</div>
	<div class="win web">
		<header><u></u><u></u><u></u></header>
		<div class="bars"><i></i><i></i><i></i><i></i><i></i></div>
	</div>
	{#if mode === 'area'}<div class="selection"></div>{/if}
</div>

<style>
	.scene { position: relative; aspect-ratio: 16 / 10; overflow: hidden; border-radius: var(--radius-md); background: color-mix(in oklab, var(--bg-sunken) 82%, var(--ink-muted)); }
	.win { position: absolute; overflow: hidden; border-radius: var(--radius-sm); box-shadow: 0 4px 12px color-mix(in srgb, var(--bg-sunken) 60%, transparent); }
	header { display: flex; align-items: center; gap: 3px; height: 12px; padding: 0 5px; }
	.studio { left: 40%; top: 30%; width: 53%; height: 58%; background: var(--bg-base); color: var(--ink); }
	.logo { display: inline-flex; width: 9px; }
	.lines { display: grid; gap: 5px; padding: 6px; }
	.lines i { width: 88%; height: 5px; border-radius: var(--radius-full); background: var(--line-strong); }
	.lines i:first-child { width: 45%; justify-self: end; }
	.lines i:last-child { width: 62%; }
	.web { left: 7%; top: 12%; width: 55%; height: 62%; background: color-mix(in oklab, var(--bg-base) 12%, var(--ink)); }
	.web header { background: color-mix(in oklab, var(--bg-base) 22%, var(--ink)); }
	u { width: 4px; height: 4px; border-radius: 50%; background: var(--ink-faint); }
	.bars { display: flex; align-items: flex-end; gap: 6%; height: calc(100% - 12px); padding: 9% 10% 7%; box-sizing: border-box; }
	.bars i { flex: 1; height: 40%; border-radius: 2px 2px 0 0; background: var(--ink-faint); }
	.bars i:nth-child(2) { height: 62%; }
	.bars i:nth-child(3) { height: 50%; }
	.bars i:nth-child(4) { height: 88%; background: var(--brand-ink); }
	.bars i:nth-child(5) { height: 70%; }
	.selection { position: absolute; left: 25%; top: 25%; width: 36%; height: 47%; border: 1.5px dashed var(--ink); box-shadow: 0 0 0 999px color-mix(in srgb, var(--bg-sunken) 60%, transparent); }
	.mode-window .web { outline: 2px solid var(--brand-ink); outline-offset: 2px; }
	.mode-window .studio { filter: brightness(0.6); }
	.mode-studio .studio { z-index: 1; outline: 2px solid var(--brand-ink); outline-offset: 2px; }
	.mode-studio .web { opacity: 0.3; }
</style>
