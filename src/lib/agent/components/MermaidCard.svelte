<!--
  MermaidCard.svelte — Card interattiva per diagrammi Mermaid in chat (Design v2).
  Sostituisce il blocco di codice statico con una card ricca:
  - Intestazione con tipo diagramma, titolo, azioni rapide
  - Tasto "Apri nella Whiteboard" per proiettare il diagramma al centro con pan/zoom
  - Lightbox modale per consultazione ingrandita rapida direttamente dalla chat
  - Toggle codice sorgente / anteprima
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { agentUiHooks } from '../ui-context';
	import MermaidDiagram from './MermaidDiagram.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import PanZoom from '#lib/ui/PanZoom.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import {
		IconExternalLink,
		IconRoute,
		IconCheck,
		IconZoomIn,
		IconZoomOut
	} from '#lib/icons.ts';
	import CharWave from '#lib/ui/CharWave.svelte';
	import ErodedLine from '#lib/ui/ErodedLine.svelte';
	import ContentCard from './ContentCard.svelte';

	let { text }: { text: string } = $props();

	const hooks = agentUiHooks();

	let mermaidReady = $state(false);
	let mermaidError = $state<string | null>(null);
	let showSource = $state(false);
	let copied = $state(false);
	let lightboxOpen = $state(false);

	// PanZoom per il lightbox modale (gesti touch, pinch, rotella e doppio tocco)
	let panZoom = $state<ReturnType<typeof PanZoom> | null>(null);
	let modalScale = $state(1);
	const errorLine = $derived(mermaidError ? /line (\d+)/i.exec(mermaidError)?.[1] : undefined);
	// In arrivo: non ancora disegnato e senza errore (GRA-004, GRA-016).
	const arriving = $derived(!mermaidReady && !mermaidError);

	// Estrazione tipo e titolo dal sorgente Mermaid
	const info = $derived.by(() => {
		const lines = text.trim().split('\n');
		let title = '';
		let type = 'Diagram';

		for (const raw of lines) {
			const line = raw.trim();
			if (!line) continue;
			if (line.startsWith('%%') && line.toLowerCase().includes('title:')) {
				title = line.split(/title:/i)[1]?.trim() || '';
				break;
			}
			if (line.startsWith('title ')) {
				title = line.slice(6).trim();
				break;
			}
			if (line.startsWith('accTitle:')) {
				title = line.slice(9).trim();
				break;
			}
		}

		const firstNonComment = lines.find((l) => !l.trim().startsWith('%%'))?.trim() || '';
		if (/^flowchart|^graph/i.test(firstNonComment)) type = 'Flowchart';
		else if (/^sequenceDiagram/i.test(firstNonComment)) type = 'Sequence';
		else if (/^classDiagram/i.test(firstNonComment)) type = 'Class';
		else if (/^stateDiagram/i.test(firstNonComment)) type = 'State';
		else if (/^erDiagram/i.test(firstNonComment)) type = 'ER';
		else if (/^gantt/i.test(firstNonComment)) type = 'Gantt';
		else if (/^mindmap/i.test(firstNonComment)) type = 'Mindmap';
		else if (/^timeline/i.test(firstNonComment)) type = 'Timeline';

		return {
			type,
			title: title || `${type} ${m.diagram_default_title()}`
		};
	});

	async function handleCopy(e?: MouseEvent) {
		e?.stopPropagation();
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			// Clipboard non accessibile
		}
	}

	function openInWhiteboard(e?: MouseEvent) {
		e?.stopPropagation();
		if (hooks.openDiagram) {
			hooks.openDiagram({
				title: info.title,
				mermaid: text
			});
		}
	}

	function resetModalView() {
		panZoom?.reset();
	}

	$effect(() => {
		if (lightboxOpen) {
			panZoom?.reset();
		}
	});
</script>

<ContentCard icon={IconRoute} title={info.title} meta={info.type}>
	{#snippet actions()}
		{#if arriving && !showSource}
			<span class="arriving" role="status">
				<CharWave cells={9} />
				<span class="sr-only">{m.diagram_rendering()}</span>
			</span>
		{/if}
		<Tooltip text={m.diagram_open_whiteboard()} placement="top">
			<button type="button" class="cc-act" onclick={openInWhiteboard} aria-label={m.diagram_open_whiteboard()}>
				{m.content_card_open()}
			</button>
		</Tooltip>
		{#if mermaidReady && !showSource}
			<Tooltip text={m.diagram_lightbox()} placement="top">
				<button type="button" class="cc-act" onclick={() => (lightboxOpen = true)} aria-label={m.diagram_lightbox()}>
					{m.content_card_enlarge()}
				</button>
			</Tooltip>
		{/if}
		<button type="button" class="cc-act" aria-pressed={showSource} onclick={() => (showSource = !showSource)}>
			{showSource ? m.code_block_show_diagram() : m.code_block_show_code()}
		</button>
		<button type="button" class="cc-act" onclick={handleCopy}>
			{#if copied}<IconCheck aria-hidden="true" />{m.browser_copied()}{:else}{m.context_menu_item_copy()}{/if}
		</button>
	{/snippet}

	{#if showSource}
		<pre class="source-pre"><code>{text}</code></pre>
	{:else}
		{#if mermaidError}
			<div class="error-strip" role="alert">
				<b aria-hidden="true">×</b>
				<span>
					{errorLine ? m.diagram_error_line({ title: info.title, line: errorLine }) : m.diagram_error({ title: info.title })}
					{mermaidError}
				</span>
			</div>
		{/if}
		<div
			class="diagram-stage"
			class:failed={mermaidError}
			role="button"
			tabindex="0"
			onclick={() => (lightboxOpen = true)}
			onkeydown={(e) => e.key === 'Enter' && (lightboxOpen = true)}
			title={m.diagram_lightbox()}
		>
			<MermaidDiagram
				source={text}
				bind:ready={mermaidReady}
				bind:error={mermaidError}
			/>
			{#if arriving}
				<div class="placeholder" aria-hidden="true">
					{#each [31, 32, 33, 34] as seed (seed)}
						<ErodedLine {seed} length={60} hold={0.02} />
					{/each}
				</div>
			{/if}
		</div>
		{#if mermaidError}
			<pre class="source-pre"><code>{text}</code></pre>
		{/if}
	{/if}
</ContentCard>

{#if lightboxOpen}
	<Dialog
		open={true}
		title={info.title}
		onClose={() => (lightboxOpen = false)}
		size="wide"
		flush
		class="mermaid-lightbox-dialog"
	>
		{#snippet actions()}
			<div class="modal-actions">
				<button
					type="button"
					class="ui-button ui-button-ghost modal-btn"
					onclick={() => panZoom?.zoomOut()}
					title={m.viewer_zoom_out()}
					aria-label={m.viewer_zoom_out()}
				>
					<IconZoomOut />
				</button>
				<span class="scale-label">{Math.round(modalScale * 100)}%</span>
				<button
					type="button"
					class="ui-button ui-button-ghost modal-btn"
					onclick={() => panZoom?.zoomIn()}
					title={m.viewer_zoom_in()}
					aria-label={m.viewer_zoom_in()}
				>
					<IconZoomIn />
				</button>
				<button
					type="button"
					class="ui-button ui-button-ghost modal-btn"
					onclick={resetModalView}
					title={m.viewer_fit()}
				>
					{m.viewer_fit()}
				</button>
				<button
					type="button"
					class="ui-button ui-button-ghost modal-btn modal-whiteboard-btn"
					onclick={() => {
						openInWhiteboard();
						lightboxOpen = false;
					}}
					title={m.diagram_open_whiteboard()}
				>
					<IconExternalLink />
					<span class="btn-text">{m.diagram_open_whiteboard()}</span>
				</button>
			</div>
		{/snippet}

		<div class="modal-viewer">
			<PanZoom bind:this={panZoom} bind:scale={modalScale} label={info.title}>
				<div class="modal-diagram-host">
					<MermaidDiagram source={text} />
				</div>
			</PanZoom>
		</div>
	</Dialog>
{/if}

<style>
	.arriving {
		display: inline-flex;
		align-items: center;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}

	.diagram-stage {
		display: flex;
		justify-content: center;
		align-items: center;
		min-height: 120px;
		padding: var(--space-3);
		cursor: zoom-in;
		position: relative;
		overflow-x: auto;
		-webkit-overflow-scrolling: touch;
	}

	/* Con un errore non c'e' nulla da ingrandire: resta la sorgente sotto. */
	.diagram-stage.failed {
		display: none;
	}

	.placeholder {
		display: flex;
		flex-direction: column;
		gap: 8px;
		width: 100%;
	}

	.source-pre {
		margin: 0;
		padding: 11px 12px;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		line-height: 1.6;
		color: var(--ink-muted);
		overflow: auto;
		max-height: 320px;
	}

	.error-strip {
		display: flex;
		gap: 10px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--line);
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		color: var(--ink);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.error-strip b {
		color: var(--danger);
	}

	/* Modale Lightbox */
	.modal-actions {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	.scale-label {
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--ink-muted);
		min-width: 42px;
		text-align: center;
	}

	.modal-viewer {
		width: 100%;
		height: 70vh;
		background: var(--bg-sunken);
		overflow: hidden;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.modal-diagram-host {
		padding: var(--space-4);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.modal-diagram-host :global(.mermaid-host) {
		overflow: visible;
	}

	.modal-diagram-host :global(.mermaid-host svg) {
		max-height: none;
		max-width: none;
	}

	/* Lightbox: su schermi mobili (<640px) usa 100dvh e safe-area-inset per aggirare notch e barre di sistema iOS */
	@media (max-width: 640px) {
		:global(.dialog-surface.mermaid-lightbox-dialog) {
			position: fixed !important;
			inset: 0 !important;
			width: 100vw !important;
			max-width: 100vw !important;
			height: 100dvh !important;
			height: var(--app-height, 100dvh) !important;
			max-height: none !important;
			border-radius: 0 !important;
			border: none !important;
			padding-top: env(safe-area-inset-top, 0px);
			padding-bottom: env(safe-area-inset-bottom, 0px);
			padding-left: env(safe-area-inset-left, 0px);
			padding-right: env(safe-area-inset-right, 0px);
		}

		:global(.mermaid-lightbox-dialog .dialog-header) {
			padding: 8px 12px;
		}

		:global(.mermaid-lightbox-dialog .dialog-close-btn) {
			min-width: 40px;
			min-height: 40px;
		}

		.modal-viewer {
			height: 100% !important;
			min-height: 0;
			flex: 1;
			padding: 0;
		}

		.modal-actions {
			gap: 4px;
		}

		.modal-actions :global(.modal-btn) {
			min-height: 40px;
			min-width: 40px;
			padding: 0 8px;
		}

		.modal-whiteboard-btn .btn-text {
			display: none;
		}
	}
</style>
