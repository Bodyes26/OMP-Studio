<!--
  DesignPreviewRow.svelte — Anteprima prodotta in una chat del progetto, con la
  miniatura vera (iframe su /v1/preview per HTML, SVG sanificato, Mermaid reso).
-->
<script lang="ts">
	import type { DesignPreview } from '../../designs.svelte.ts';
	import { designs } from '../../designs.svelte.ts';
	import { t } from '../../i18n.ts';
	import { formatArtifactBytes } from '../../preview.svelte.ts';
	import { IconChevronRight } from '../../icons.ts';
	import PreviewThumb from './PreviewThumb.svelte';

	let {
		hostId,
		projectId,
		preview
	}: {
		hostId: string;
		projectId: string;
		preview: DesignPreview;
	} = $props();

	const kindLabel = $derived(
		preview.artifact.kind === 'mermaid'
			? t('designPreviewMetaDiagram')
			: preview.artifact.kind === 'svg'
				? t('designPreviewMetaSvg')
				: t('designPreviewMetaHtml')
	);
	const laneTitle = $derived(designs.laneTitle(hostId, projectId, preview.laneId));
	const sizeLabel = $derived(formatArtifactBytes(preview.artifact.bytes));
</script>

<button
	type="button"
	class="preview-row"
	onclick={() => designs.openPreview(hostId, projectId, preview)}
>
	<PreviewThumb
		{hostId}
		{projectId}
		laneId={preview.laneId}
		messageId={preview.messageId}
		artifact={preview.artifact}
		width={72}
	/>
	<span class="row-c">
		<strong>{preview.artifact.title}</strong>
		<small>{kindLabel} · {laneTitle}</small>
		{#if sizeLabel}
			<small>{sizeLabel}</small>
		{/if}
	</span>
	<IconChevronRight size={20} />
</button>

<style>
	.preview-row {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 60px;
		padding: 10px 16px;
		border: 0;
		border-bottom: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}

	.preview-row > :global(svg) {
		flex: none;
		color: var(--ink-muted);
	}

	.row-c {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row-c strong {
		font-size: 15px;
		font-weight: 600;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}

	.row-c small {
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}
</style>
