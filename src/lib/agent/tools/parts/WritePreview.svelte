<!--
  Anteprima visiva di un file scritto dal tool `write`: SVG come immagine,
  Mermaid (.mmd, .mermaid) come diagramma.

  L'SVG scritto dall'agente e' contenuto arbitrario: va nell'iframe sandbox di
  SvgPreview. Il diagramma Mermaid lo disegna MermaidDiagram.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import SvgPreview from '#lib/editor/SvgPreview.svelte';
	import MermaidDiagram from '#lib/agent/components/MermaidDiagram.svelte';
	import ToolFileHeader from './ToolFileHeader.svelte';
	import ContentCard from '../../components/ContentCard.svelte';
	import { IconFileImage, IconRoute } from '#lib/icons.ts';

	let {
		path,
		kind,
		content,
		origin = null
	}: {
		path: string;
		kind: 'svg' | 'mermaid';
		content: string;
		origin?: string | null;
	} = $props();

	const name = $derived(path.split(/[\\/]/).pop() ?? path);

	let mermaidError = $state<string | null>(null);
	const errorLine = $derived(mermaidError ? /line (\d+)/i.exec(mermaidError)?.[1] : undefined);
</script>

<ContentCard icon={kind === 'svg' ? IconFileImage : IconRoute}>
	{#snippet heading()}
		<span class="file"><ToolFileHeader {path} {origin} /></span>
	{/snippet}
	{#if kind === 'svg'}
		<div class="svg-frame">
			<SvgPreview {content} title={name} />
		</div>
	{:else}
		<div class="stage">
			<MermaidDiagram source={content} bind:error={mermaidError} />
		</div>
		{#if mermaidError}
			<div class="mermaid-error" role="alert">
				<b aria-hidden="true">×</b>
				<span>
					{errorLine ? m.diagram_error_line({ title: name, line: errorLine }) : m.diagram_error({ title: name })}
					{mermaidError}
				</span>
			</div>
		{/if}
	{/if}
</ContentCard>

<style>
	.file {
		display: flex;
		flex: 1 1 160px;
		min-width: 0;
	}

	/* L'iframe sandbox non puo' misurare il proprio contenuto: altezza fissa,
	   l'SVG si adatta dentro mantenendo le proporzioni. */
	.svg-frame {
		height: 240px;
		padding: var(--space-2);
	}

	.stage:not(:empty) {
		padding: var(--space-3);
	}

	.mermaid-error {
		display: flex;
		gap: 10px;
		padding: 8px 12px;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		color: var(--ink);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.mermaid-error b {
		color: var(--danger);
	}
</style>
