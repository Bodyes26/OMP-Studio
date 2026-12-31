<!--
  Diagramma Mermaid inline, condiviso dai blocchi ```mermaid della chat e
  dalle anteprime dei file .mmd scritti dall'agente.

  L'SVG e' generato da Mermaid in modalita' strict e sanificato
  (`renderMermaidSvg`), quindi sta inline come nella whiteboard dei diagrammi.
-->
<script lang="ts">
	import { renderMermaidSvg } from '#lib/mermaidSvg.ts';
	import { onThemeChange } from '#lib/theme.ts';
	import { chatOnScreen } from '../ui-context';
	import { inView } from './inView.ts';

	let {
		source,
		error = $bindable(null),
		ready = $bindable(false)
	}: {
		source: string;
		error?: string | null;
		ready?: boolean;
	} = $props();

	let svg = $state('');
	// I colori sono cotti nell'SVG al render: al cambio tema si ridisegna.
	let themeEpoch = $state(0);

	$effect(() => onThemeChange(() => themeEpoch++));

	let visible = $state(false);
	const onScreen = chatOnScreen();
	/** Sorgente e tema gia' disegnati: rientrare in vista non ridisegna. */
	let drawnSource: string | null = null;
	let drawnEpoch = 0;

	$effect(() => {
		const current = source;
		const epoch = themeEpoch;
		// Fuori vista o a chat nascosta il disegno aspetta (PERF-022).
		if (!visible || !onScreen() || (current === drawnSource && epoch === drawnEpoch)) return;
		let stale = false;
		// Durante lo streaming la sorgente cambia a ogni token ed e' spesso
		// incompleta: si ridisegna solo quando smette di cambiare.
		const timer = setTimeout(() => {
			renderMermaidSvg(current).then(
				(rendered) => {
					if (stale) return;
					drawnSource = current;
					drawnEpoch = epoch;
					svg = rendered;
					error = null;
					ready = true;
				},
				(failure: unknown) => {
					if (stale) return;
					drawnSource = current;
					drawnEpoch = epoch;
					svg = '';
					error = failure instanceof Error ? failure.message : String(failure);
					ready = false;
				}
			);
		}, 250);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});
</script>

<!-- Il contenitore c'e' sempre: e' cio' che dice se il diagramma e' in vista. -->
<div class="mermaid-host" {@attach inView((next) => (visible = next))}>
	<!-- SVG di Mermaid (securityLevel strict) passato da sanitizeSvg. -->
	{#if svg}{@html svg}{/if}
</div>

<style>
	.mermaid-host {
		display: flex;
		justify-content: center;
		overflow: auto;
	}

	.mermaid-host :global(svg) {
		display: block;
		max-width: 100%;
		max-height: 360px;
		height: auto;
	}
</style>
