<!--
  Artefatti `studio_preview` e `studio_diagram` nella chat (R-MI-96, M360).

  I precedenti restano raggiungibili in chat anche mentre la colonna locale è
  fissata: ogni card mostra titolo, macchina di origine se nota e il pulsante
  per riaprire l'artefatto nella colonna centrale.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { agentUiHooks } from '../../ui-context';
	import { asRecord, str, type ToolRenderProps } from '../types';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';
	import { IconLab, IconViewPreview } from '#lib/icons.ts';

	let { name, args, result, origin }: ToolRenderProps = $props();

	const hooks = agentUiHooks();
	const details = $derived(asRecord(result?.details));
	const isDiagram = $derived(name === 'studio_diagram');
	const title = $derived(
		str(args.title) ?? str(details?.title) ?? (isDiagram ? m.diagram_default_title() : m.preview_mode_preview())
	);
	const filePath = $derived(str(details?.filePath) ?? str(args.targetFile) ?? str(args.filePath));
	const mermaid = $derived(str(args.mermaid) ?? '');
	const canOpen = $derived(isDiagram ? mermaid.length > 0 : Boolean(filePath));

	function openArtifact(): void {
		if (isDiagram) {
			if (mermaid) hooks.openDiagram?.({ title, mermaid, origin: origin ?? null });
			return;
		}
		if (filePath) hooks.openPreview?.(filePath, origin ?? null);
	}
</script>

<div class="studio-artifact">
	<span class="artifact-kind" aria-hidden="true">
		{#if isDiagram}<IconLab />{:else}<IconViewPreview />{/if}
	</span>
	<span class="artifact-title" title={title}>{title}</span>
	<OriginSeal machine={origin} size={11} />
	{#if filePath && !isDiagram}
		<span class="artifact-path" title={filePath}>{filePath}</span>
	{/if}
	{#if canOpen}
		<button type="button" class="artifact-open ui-press" onclick={openArtifact}>
			{m.lanestrip_action_open()}
		</button>
	{/if}
</div>

<style>
	.studio-artifact {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		font-family: var(--font-ui);
		font-size: var(--text-label);
	}
	.artifact-kind {
		display: inline-flex;
		flex: none;
		color: var(--ink-faint);
		--icon-size: 14px;
	}
	.artifact-title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-weight: 500;
	}
	.artifact-path {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-faint);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}
	.artifact-open {
		flex: none;
		margin-left: auto;
		padding: 2px var(--space-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}
	.artifact-open:hover,
	.artifact-open:focus-visible {
		background: var(--bg-hover);
		border-color: var(--line-strong);
	}
</style>
