<!--
  PreviewThumb.svelte — Miniatura vera di un'anteprima dalle chat.
  HTML: iframe sandbox allow-scripts su /v1/preview. SVG: iframe senza script
  dal documento sanificato. Mermaid: SVG reso inline come nella chat.
-->
<script lang="ts">
	import type { RemoteArtifact } from '../../../../src/protocol.ts';
	import { designs } from '../../designs.svelte.ts';
	import { IconViewPreview } from '../../icons.ts';
	import MermaidDiagram from '#lib/agent/components/MermaidDiagram.svelte';
	import { buildSandboxedSvgDocument } from '#lib/editor/svgSandbox.ts';

	let {
		hostId,
		projectId,
		laneId,
		messageId,
		artifact,
		width = 72
	}: {
		hostId: string;
		projectId: string;
		laneId: string;
		messageId: string;
		artifact: RemoteArtifact;
		width?: number;
	} = $props();

	let content = $state<string | null>(null);
	let url = $state<string | null>(null);
	let failed = $state(false);
	let loading = $state(true);
	let loadId = 0;

	$effect(() => {
		const current = ++loadId;
		const h = hostId;
		const p = projectId;
		const lane = laneId === 'main' ? null : laneId;
		const message = messageId;
		content = null;
		url = null;
		failed = false;
		loading = true;
		(async () => {
			try {
				const loaded = await designs.loadArtifactContent(h, p, lane, message);
				if (current !== loadId) return;
				content = loaded.content;
				if (loaded.artifact.kind === 'html') {
					const published = await designs.loadPreviewUrl(h, p, message, loaded.artifact, loaded.content);
					if (current !== loadId) return;
					url = published;
				}
				loading = false;
			} catch {
				if (current !== loadId) return;
				failed = true;
				loading = false;
			}
		})();
		return () => {
			loadId++;
		};
	});

	const boxWidth = $derived(Math.max(1, Math.round(width)));
	const boxHeight = $derived(Math.max(1, Math.round(width * 0.95)));
	const htmlScale = $derived(boxWidth / 390);
	const svgWidth = 360;
	const svgHeight = 440;
	const svgScale = $derived(Math.min((boxWidth - 6) / svgWidth, (boxHeight - 6) / svgHeight));
	const svgLeft = $derived((boxWidth - svgWidth * svgScale) / 2);
	const svgTop = $derived((boxHeight - svgHeight * svgScale) / 2);
</script>

	<span
		class="preview-thumb"
		style="width: {boxWidth}px; height: {boxHeight}px"
		aria-hidden="true"
	>
	{#if loading}
		<span class="center"><span class="spinner"></span></span>
	{:else if failed || !content}
		<span class="center"><IconViewPreview size={Math.min(22, Math.max(12, boxWidth / 3))} /></span>
	{:else if artifact.kind === 'html'}
		{#if url}
			<iframe
				sandbox="allow-scripts"
				src={url}
				title=""
				tabindex="-1"
				aria-hidden="true"
				loading="lazy"
				style="width: 390px; height: 844px; transform: scale({htmlScale})"
			></iframe>
		{/if}
	{:else if artifact.kind === 'svg'}
		<iframe
			sandbox=""
			srcdoc={buildSandboxedSvgDocument(content ?? '')}
			title=""
			tabindex="-1"
			aria-hidden="true"
			style="width: {svgWidth}px; height: {svgHeight}px; transform: translate({svgLeft}px, {svgTop}px) scale({svgScale})"
		></iframe>
	{:else}
		<span class="mermaid-box">
			<MermaidDiagram source={content ?? ''} />
		</span>
	{/if}
</span>

<style>
	.preview-thumb {
		position: relative;
		display: block;
		flex: none;
		overflow: hidden;
		border-radius: var(--radius-md);
		box-shadow: 0 0 0 1px var(--line-strong);
		background: var(--bg-base);
		pointer-events: none;
	}

	.preview-thumb iframe {
		position: absolute;
		left: 0;
		top: 0;
		border: 0;
		transform-origin: 0 0;
		pointer-events: none;
		background: transparent;
	}

	.center {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: var(--ink-muted);
	}

	.spinner {
		width: 14px;
		height: 14px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 0.9s linear infinite;
	}

	.mermaid-box {
		position: absolute;
		inset: 4px;
		display: grid;
		place-items: center;
		overflow: hidden;
	}

	.mermaid-box :global(svg) {
		max-width: 100%;
		max-height: 100%;
		height: auto;
		width: auto;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
