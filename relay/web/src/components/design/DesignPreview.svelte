<!--
  DesignPreview.svelte — Anteprima a tutto schermo di un artefatto della chat
  (S22). HTML: iframe sandbox allow-scripts sul documento pubblicato in
  /v1/preview. SVG: iframe senza script dal documento sanificato. Mermaid:
  SVG reso inline. Larghezze telefono/tablet/desktop per le pagine HTML.
-->
<script lang="ts">
	import { designs } from '../../designs.svelte.ts';
	import { t } from '../../i18n.ts';
	import {
		IconChevronLeft,
		IconViewCode,
		IconViewPreview,
		IconCopy,
		IconCheck,
		IconRefresh,
		IconZoomIn,
		IconZoomOut,
		IconReset,
		IconPhone,
		IconTablet,
		IconMachine,
		IconWarning
	} from '../../icons.ts';
	import MermaidDiagram from '#lib/agent/components/MermaidDiagram.svelte';
	import PanZoom from '#lib/ui/PanZoom.svelte';
	import { buildSandboxedSvgDocument } from '#lib/editor/svgSandbox.ts';

	interface PanZoomHandle {
		zoomIn(): void;
		zoomOut(): void;
		reset(): void;
	}

	const scene = $derived(designs.previewScene);
	const kind = $derived(scene?.artifact.kind ?? 'html');
	const title = $derived(scene?.artifact.title ?? '');
	const content = $derived(scene?.content ?? '');
	const loading = $derived(Boolean(scene?.loading));
	const error = $derived(scene?.error ?? null);
	const laneTitle = $derived(
		scene ? designs.laneTitle(scene.hostId, scene.projectId, scene.laneId) : ''
	);
	const kindLabel = $derived(
		kind === 'mermaid'
			? t('designPreviewMetaDiagram')
			: kind === 'svg'
				? t('designPreviewMetaSvg')
				: t('designPreviewMetaHtml')
	);

	let showSource = $state(false);
	let widthMode = $state<'phone' | 'tablet' | 'desktop'>('phone');
	let copied = $state(false);
	let copyTimer: ReturnType<typeof setTimeout> | null = null;
	let panZoom = $state<PanZoomHandle | null>(null);
	let zoom = $state(1);
	let mermaidError = $state<string | null>(null);

	$effect(() => () => {
		if (copyTimer) clearTimeout(copyTimer);
	});

	function back(): void {
		designs.back();
	}

	async function reload(): Promise<void> {
		showSource = false;
		await designs.reloadPreview();
	}

	async function copySource(): Promise<void> {
		if (!content) return;
		try {
			await navigator.clipboard.writeText(content);
			copied = true;
			if (copyTimer) clearTimeout(copyTimer);
			copyTimer = setTimeout(() => {
				copied = false;
				copyTimer = null;
			}, 2000);
		} catch {
			// Il telefono puo' negare la copia.
		}
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		if (document.querySelector('dialog[open]')) return;
		event.preventDefault();
		back();
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if scene}
	<div class="preview-view">
		<header class="bar">
			<button
				type="button"
				class="icon-btn"
				onclick={back}
				aria-label={t('previewBack')}
				title={t('previewBack')}
			>
				<IconChevronLeft size={24} />
			</button>
			<div class="bar-t">
				<strong>{title || kindLabel}</strong>
				<small>{kindLabel} · {laneTitle}</small>
			</div>
			<button
				type="button"
				class="icon-btn"
				class:active={showSource}
				disabled={loading || Boolean(error)}
				onclick={() => (showSource = !showSource)}
				aria-label={showSource ? t('previewHideSource') : t('previewViewSource')}
				title={showSource ? t('previewHideSource') : t('previewViewSource')}
			>
				{#if showSource}
					<IconViewPreview size={20} />
				{:else}
					<IconViewCode size={20} />
				{/if}
			</button>
			{#if showSource}
				<button
					type="button"
					class="icon-btn"
					onclick={() => void copySource()}
					aria-label={copied ? t('copied') : t('previewCopySource')}
					title={copied ? t('copied') : t('previewCopySource')}
				>
					{#if copied}
						<IconCheck size={20} />
					{:else}
						<IconCopy size={20} />
					{/if}
				</button>
			{/if}
			<button
				type="button"
				class="icon-btn"
				disabled={loading}
				onclick={() => void reload()}
				aria-label={t('previewReload')}
				title={t('previewReload')}
			>
				<IconRefresh size={20} />
			</button>
		</header>

		<div class="body">
			{#if loading}
				<div class="state" role="status">
					<span class="spinner"></span>
					<p>{t('previewLoading')}</p>
				</div>
			{:else if error}
				<div class="state" role="alert">
					<IconWarning size={30} />
					<p>{error}</p>
					<button type="button" class="ui-button ui-button-secondary retry-btn" onclick={() => void reload()}>
						{t('retry')}
					</button>
				</div>
			{:else if showSource}
				<pre class="source" aria-label={t('designSourceCodeAria')} tabindex="0"><code>{content}</code></pre>
			{:else if kind === 'mermaid'}
				<div class="canvas">
					<PanZoom bind:this={panZoom} bind:scale={zoom} label={title || kindLabel}>
						<div class="canvas-inner">
							<MermaidDiagram source={content} bind:error={mermaidError} />
						</div>
					</PanZoom>
					{#if mermaidError}
						<div class="inline-error" role="alert">
							<IconWarning size={16} />
							<span>{t('previewErrorInvalidMermaid')}: {mermaidError}</span>
						</div>
					{/if}
				</div>
			{:else if kind === 'svg'}
				<div class="canvas">
					<PanZoom bind:this={panZoom} bind:scale={zoom} label={title || kindLabel}>
						<div class="canvas-inner svg-wrap">
							<iframe
								sandbox=""
								srcdoc={buildSandboxedSvgDocument(content)}
								title={title || kindLabel}
							></iframe>
						</div>
					</PanZoom>
				</div>
			{:else if kind === 'html'}
				{#if scene.url}
					<iframe
						class="html-frame"
						class:phone={widthMode === 'phone'}
						class:tablet={widthMode === 'tablet'}
						sandbox="allow-scripts"
						src={scene.url}
						title={title || kindLabel}
					></iframe>
				{:else}
					<div class="state" role="alert">
						<IconWarning size={30} />
						<p>{t('designPreviewMissing')}</p>
					</div>
				{/if}
			{/if}
		</div>

		{#if kind === 'html' && !showSource && !loading && !error}
			<footer class="foot">
				<div class="widths" role="group" aria-label={t('designPageWidthAria')}>
					<button
						type="button"
						class="width-btn"
						aria-pressed={widthMode === 'phone'}
						onclick={() => (widthMode = 'phone')}
					>
						<IconPhone size={16} />
						{t('designWidthPhone')}
					</button>
					<button
						type="button"
						class="width-btn"
						aria-pressed={widthMode === 'tablet'}
						onclick={() => (widthMode = 'tablet')}
					>
						<IconTablet size={16} />
						{t('designWidthTablet')}
					</button>
					<button
						type="button"
						class="width-btn"
						aria-pressed={widthMode === 'desktop'}
						onclick={() => (widthMode = 'desktop')}
					>
						<IconMachine size={16} />
						{t('designWidthDesktop')}
					</button>
				</div>
			</footer>
		{/if}

		{#if (kind === 'mermaid' || kind === 'svg') && !showSource && !loading && !error}
			<div class="zoom-buttons">
				<button
					type="button"
					class="zoom-btn"
					onclick={() => panZoom?.zoomIn()}
					aria-label={t('previewZoomIn')}
					title={t('previewZoomIn')}
				>
					<IconZoomIn size={20} />
				</button>
				<button
					type="button"
					class="zoom-btn"
					onclick={() => panZoom?.zoomOut()}
					aria-label={t('previewZoomOut')}
					title={t('previewZoomOut')}
				>
					<IconZoomOut size={20} />
				</button>
				<button
					type="button"
					class="zoom-btn"
					onclick={() => panZoom?.reset()}
					aria-label={t('previewResetZoom')}
					title={t('previewResetZoom')}
				>
					<IconReset size={20} />
				</button>
			</div>
		{/if}
	</div>
{/if}

<style>
	.preview-view {
		position: relative;
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		color: var(--ink);
		overflow: clip;
		padding-left: env(safe-area-inset-left, 0px);
		padding-right: env(safe-area-inset-right, 0px);
	}

	.bar {
		flex: none;
		display: flex;
		align-items: center;
		gap: 2px;
		min-height: 52px;
		padding: max(4px, env(safe-area-inset-top, 0px)) 6px 4px;
		background: var(--bg-raised);
		border-bottom: 1px solid var(--line);
	}

	.bar-t {
		flex: 1;
		min-width: 0;
		padding: 2px 4px;
	}

	.bar-t strong {
		display: block;
		font-size: 15px;
		font-weight: 600;
		line-height: 1.3;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bar-t small {
		display: block;
		font-size: 12.5px;
		color: var(--ink-muted);
		line-height: 1.3;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.icon-btn {
		flex: none;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
	}

	.icon-btn:hover:not(:disabled),
	.icon-btn.active {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.body {
		position: relative;
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		background: var(--bg-sunken);
		overflow: hidden;
	}

	.state {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		padding: 24px;
		text-align: center;
		color: var(--ink-muted);
		font-size: 14px;
		line-height: 1.45;
	}

	.state p {
		margin: 0;
		max-width: 300px;
		overflow-wrap: anywhere;
	}

	.spinner {
		width: 22px;
		height: 22px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 0.9s linear infinite;
	}

	.retry-btn {
		min-height: 44px;
		padding: 0 16px;
	}

	.source {
		flex: 1;
		min-width: 0;
		min-height: 0;
		margin: 0;
		padding: 14px 16px;
		overflow: auto;
		background: var(--bg-sunken);
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: 12px;
		line-height: 1.6;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
		-webkit-user-select: text;
	}

	.canvas {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 0;
	}

	.canvas-inner {
		display: grid;
		place-items: center;
		padding: 16px;
		min-width: 360px;
		min-height: 360px;
	}

	.canvas-inner.svg-wrap {
		width: 100%;
		height: 100%;
		min-width: 400px;
		min-height: 400px;
		padding: 0;
		pointer-events: none;
	}

	.canvas-inner.svg-wrap iframe {
		width: 100%;
		height: 100%;
		border: 0;
		background: transparent;
		pointer-events: none;
	}

	.inline-error {
		position: absolute;
		left: 12px;
		right: 12px;
		top: 12px;
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 12px;
		border-radius: var(--radius-md);
		background: color-mix(in oklab, var(--danger) 15%, transparent);
		border: 1px solid color-mix(in oklab, var(--danger) 30%, transparent);
		color: var(--danger);
		font-size: 13px;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.html-frame {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		background: Canvas;
		color-scheme: light;
	}

	.html-frame.phone {
		flex: none;
		width: min(390px, 100%);
		margin: 0 auto;
		box-shadow: var(--shadow-overlay);
	}

	.html-frame.tablet {
		flex: none;
		width: min(820px, 100%);
		margin: 0 auto;
		box-shadow: var(--shadow-overlay);
	}

	.foot {
		flex: none;
		border-top: 1px solid var(--line);
		background: var(--bg-raised);
		padding-bottom: env(safe-area-inset-bottom, 0px);
	}

	.widths {
		display: flex;
		gap: 2px;
		padding: 4px 8px;
	}

	.width-btn {
		flex: 1;
		min-width: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 44px;
		padding: 0 8px;
		border: 0;
		border-bottom: 2px solid transparent;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}

	.width-btn[aria-pressed='true'] {
		color: var(--ink);
		border-color: var(--brand-ink);
		background: var(--bg-hover);
	}

	.zoom-buttons {
		position: absolute;
		right: 12px;
		bottom: calc(16px + env(safe-area-inset-bottom, 0px));
		display: flex;
		flex-direction: column;
		gap: 8px;
		z-index: 3;
	}

	.zoom-btn {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-full);
		background: var(--bg-raised);
		color: var(--ink);
		box-shadow: var(--shadow-overlay);
		cursor: pointer;
	}

	.zoom-btn:hover {
		background: var(--bg-hover);
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
