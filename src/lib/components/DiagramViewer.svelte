<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { onMount, type Snippet } from 'svelte';
	import { renderMermaidSvg } from '#lib/mermaidSvg.ts';
	import { IconClose, IconZoomIn, IconZoomOut, IconDownload, IconFileImage, IconCheck } from '#lib/icons.ts';
	import { onThemeChange, tokenHex } from '#lib/theme.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';

	// Il diagramma arriva gia' instradato nella superficie della corsia
	// (`initialDiagram`, laneSurfaces.ts): questo componente non ascolta piu'
	// `diagram://new`. L'ascolto diretto confrontava l'id del progetto host con
	// l'id della copia (`<macchina>::<id>`) e scartava sempre i diagrammi
	// remoti; ora l'instradamento decide, con la macchina usata per ultima
	// (F2, R-MI-77, D-C2). `projectPath`, `laneId` e `projectId` restano nella
	// firma finche' il contenitore li passa.
	let {
		initialDiagram = null,
		onClose,
		origin = null,
		headerExtra
	}: {
		projectPath: string;
		initialDiagram?: DiagramPayload | null;
		laneId?: string | null;
		projectId?: string | null;
		onClose?: () => void;
		/** Macchina che ha prodotto il diagramma (R-MI-96); `null` se non nota. */
		origin?: string | null;
		headerExtra?: Snippet;
	} = $props();

	interface DiagramPayload {
		id: string;
		title: string;
		mermaid: string;
		cwd: string;
		session_id: string;
		lane_id?: string;
		project_id?: string;
	}

	let diagram = $state<DiagramPayload | null>(null);
	let renderError = $state<string | null>(null);
	let rendering = $state(false);

	// Pan e zoom della whiteboard. Scala 1 = adattata al contenitore.
	let scale = $state(1);
	let panX = $state(0);
	let panY = $state(0);

	let viewportEl = $state<HTMLElement>();
	let svgHost = $state<HTMLElement>();
	let containerEl = $state<HTMLElement>();
	let pointerOver = $state(false);
	let copiedPng = $state(false);

	const MIN_SCALE = 0.2;
	const MAX_SCALE = 4;

	function clampScale(v: number): number {
		return Math.min(MAX_SCALE, Math.max(MIN_SCALE, v));
	}

	async function render(mermaid: string) {
		if (!svgHost) return;
		rendering = true;
		renderError = null;
		try {
			svgHost.innerHTML = await renderMermaidSvg(mermaid);
			// Scala 1 = misura naturale del viewBox: lo zoom lo fa la transform
			// della whiteboard. Senza larghezza e altezza esplicite l'SVG, dentro
			// una tela assoluta senza misura, collassa a 0x0.
			const svgEl = svgHost.querySelector('svg');
			if (svgEl) {
				const box = svgEl.viewBox.baseVal;
				svgEl.removeAttribute('width');
				svgEl.removeAttribute('height');
				svgEl.style.maxWidth = 'none';
				if (box && box.width && box.height) {
					svgEl.style.width = `${box.width}px`;
					svgEl.style.height = `${box.height}px`;
				}
			}
			requestAnimationFrame(() => {
				fitToView();
			});
		} catch (e) {
			renderError = e instanceof Error ? e.message : String(e);
			svgHost.innerHTML = '';
		} finally {
			rendering = false;
		}
	}

	function fitToView() {
		if (!viewportEl || !svgHost) return;
		const svgEl = svgHost.querySelector('svg');
		if (!svgEl) return;
		const vbW = svgEl.viewBox.baseVal.width || svgEl.getBoundingClientRect().width;
		const vbH = svgEl.viewBox.baseVal.height || svgEl.getBoundingClientRect().height;
		if (!vbW || !vbH) return;
		const vw = viewportEl.clientWidth;
		const vh = viewportEl.clientHeight;
		scale = clampScale(Math.min(vw / vbW, vh / vbH) * 0.92);
		panX = (vw - vbW * scale) / 2;
		panY = (vh - vbH * scale) / 2;
	}

	/**
	 * Zoom attorno a un punto della viewport: il cursore per la rotella, il
	 * centro per i pulsanti. Senza correggere anche il pan, scalare la tela con
	 * `transform-origin: 0 0` faceva scappare il diagramma verso l'angolo.
	 */
	function zoomAt(factor: number, mx?: number, my?: number) {
		if (!viewportEl) return;
		const rect = viewportEl.getBoundingClientRect();
		const px = mx ?? rect.width / 2;
		const py = my ?? rect.height / 2;
		const next = clampScale(scale * factor);
		panX = px - ((px - panX) * next) / scale;
		panY = py - ((py - panY) * next) / scale;
		scale = next;
	}

	function handleWheel(e: WheelEvent) {
		e.preventDefault();
		if (!viewportEl) return;
		const rect = viewportEl.getBoundingClientRect();
		zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - rect.left, e.clientY - rect.top);
	}

	let dragging = $state(false);
	let dragStartX = 0;
	let dragStartY = 0;
	let dragStartPanX = 0;
	let dragStartPanY = 0;

	function handlePointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		dragging = true;
		dragStartX = e.clientX;
		dragStartY = e.clientY;
		dragStartPanX = panX;
		dragStartPanY = panY;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function handlePointerMove(e: PointerEvent) {
		if (!dragging) return;
		panX = dragStartPanX + (e.clientX - dragStartX);
		panY = dragStartPanY + (e.clientY - dragStartY);
	}

	function handlePointerUp() {
		dragging = false;
	}

	function isTextEntryTarget(target: EventTarget | null): boolean {
		return (
			target instanceof HTMLInputElement ||
			target instanceof HTMLTextAreaElement ||
			(target instanceof HTMLElement && target.isContentEditable)
		);
	}

	// Scorciatoia confinata al pannello: senza questi controlli Ctrl+0 ed Esc
	// venivano rubati anche quando l'utente lavorava altrove nell'app (es.
	// nel composer), impedendo lo zoom-reset globale dell'applicazione.
	function handleKeydown(e: KeyboardEvent) {
		if (isTextEntryTarget(e.target)) return;
		const hasFocus = containerEl?.contains(document.activeElement) ?? false;
		if (!hasFocus && !pointerOver) return;
		if (e.key === 'Escape') onClose?.();
		if (e.key === '0' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			fitToView();
		}
	}

	$effect(() => {
		if (initialDiagram && initialDiagram.id !== diagram?.id) {
			diagram = initialDiagram;
		}
	});

	// Renderizza affidabilmente non appena svgHost e' montato nel DOM
	$effect(() => {
		const currentMermaid = diagram?.mermaid;
		if (svgHost && currentMermaid) {
			void render(currentMermaid);
		}
	});

	// Mantiene centrato il diagramma al ridimensionamento dei pannelli
	$effect(() => {
		if (!viewportEl) return;
		const ro = new ResizeObserver(() => {
			if (svgHost?.querySelector('svg')) {
				fitToView();
			}
		});
		ro.observe(viewportEl);
		return () => ro.disconnect();
	});

	function exportSvg() {
		if (!svgHost) return;
		const svgEl = svgHost.querySelector('svg');
		if (!svgEl) return;
		const svgData = new XMLSerializer().serializeToString(svgEl);
		const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${(diagram?.title || 'diagram').replace(/[^a-zA-Z0-9_-]/g, '_')}.svg`;
		a.click();
		URL.revokeObjectURL(url);
	}

	async function exportPng() {
		if (!svgHost) return;
		const svgEl = svgHost.querySelector('svg');
		if (!svgEl) return;
		const box = svgEl.viewBox.baseVal;
		const vbW = box && box.width ? box.width : svgEl.clientWidth || 800;
		const vbH = box && box.height ? box.height : svgEl.clientHeight || 600;
		const canvas = document.createElement('canvas');
		const dpr = 2;
		canvas.width = vbW * dpr;
		canvas.height = vbH * dpr;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const svgData = new XMLSerializer().serializeToString(svgEl);
		const img = new Image();
		const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		img.onload = () => {
			// Canvas e parser non leggono `color-mix()`/`oklch()`: il token va
			// risolto in esadecimale, come fa gia' Mermaid.
			ctx.fillStyle = tokenHex('--bg-base');
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
			URL.revokeObjectURL(url);

			canvas.toBlob((pngBlob) => {
				if (!pngBlob) return;
				const pngUrl = URL.createObjectURL(pngBlob);
				const a = document.createElement('a');
				a.href = pngUrl;
				a.download = `${(diagram?.title || 'diagram').replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
				a.click();
				URL.revokeObjectURL(pngUrl);
				copiedPng = true;
				setTimeout(() => (copiedPng = false), 2000);
			}, 'image/png');
		};
		img.src = url;
	}

	onMount(() => {
		// I colori sono cotti nell'SVG al momento del render: al cambio di
		// tema il diagramma va ridisegnato con i nuovi esadecimali.
		const offTheme = onThemeChange(() => {
			if (diagram) void render(diagram.mermaid);
		});
		return () => {
			offTheme();
		};
	});
</script>

<svelte:window onkeydown={handleKeydown} />

<div
	class="diagram-viewer"
	bind:this={containerEl}
	role="region"
	aria-label={m.diagram_region()}
	onpointerenter={() => (pointerOver = true)}
	onpointerleave={() => (pointerOver = false)}
>
	<!-- Testata fusa da 32 px (D7): c'e' anche senza diagramma, cosi' la
	     chiusura resta raggiungibile e la fascia superiore non salta. -->
	<div class="diagram-toolbar">
		<span class="diagram-title" title={diagram?.title}>{diagram?.title ?? m.diagram_default_title()}</span>
		<span class="toolbar-spacer"></span>
		<OriginSeal machine={origin} size={12} />
		{@render headerExtra?.()}
		{#if diagram}
			<Tooltip text={m.viewer_fit_tip_shortcut()} placement="bottom">
				<button type="button" class="ui-button ui-button-ghost" onclick={fitToView}>{m.viewer_fit()}</button>
			</Tooltip>
			<Tooltip text={m.viewer_zoom_out()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					onclick={() => zoomAt(1 / 1.25)}
					aria-label={m.viewer_zoom_out()}
				><IconZoomOut /></button>
			</Tooltip>
			<span class="zoom-label">{Math.round(scale * 100)}%</span>
			<Tooltip text={m.viewer_zoom_in()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					onclick={() => zoomAt(1.25)}
					aria-label={m.viewer_zoom_in()}
				><IconZoomIn /></button>
			</Tooltip>
			<Tooltip text={m.diagram_export_svg()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					onclick={exportSvg}
					aria-label={m.diagram_export_svg()}
				><IconDownload /></button>
			</Tooltip>
			<Tooltip text={copiedPng ? m.diagram_copied() : m.diagram_export_png()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					onclick={exportPng}
					aria-label={m.diagram_export_png()}
				>{#if copiedPng}<IconCheck />{:else}<IconFileImage />{/if}</button>
			</Tooltip>
		{/if}
		<button
			type="button"
			class="icon-btn"
			onclick={() => onClose?.()}
			aria-label={m.ui_diagramviewer_chiudi_visualizzatore_diagramma_esc_b2eb()}
		><IconClose /></button>
	</div>
	{#if diagram}
		<div
			class="diagram-viewport"
			bind:this={viewportEl}
			onwheel={handleWheel}
			onpointerdown={handlePointerDown}
			onpointermove={handlePointerMove}
			onpointerup={handlePointerUp}
			onpointercancel={handlePointerUp}
			role="application"
			aria-label={m.diagram_canvas_label({ title: diagram.title })}
		>
			<div
				class="diagram-canvas"
				bind:this={svgHost}
				style:transform="translate({panX}px, {panY}px) scale({scale})"
				class:grabbing={dragging}
			></div>
			{#if rendering}
				<div class="render-note">
					<StatusMark status="running" />
					<span>{m.diagram_rendering()}</span>
				</div>
			{/if}
			{#if renderError}
				<div class="render-error" role="alert">{m.ui_diagramviewer_errore_mermaid_d820()} {renderError}</div>
			{/if}
		</div>
	{:else}
		<div class="empty-state">
			<div class="empty-text">{m.ui_diagramviewer_nessun_diagramma_in_questa_sessione_fd81()}</div>
			<div class="empty-hint">
				{m.diagram_empty_hint_before()} <code>studio_diagram</code> {m.diagram_empty_hint_after()}
			</div>
		</div>
	{/if}
</div>

<style>
	.diagram-viewer {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		background: var(--bg-sunken);
	}

	/* Stessa testata dell'editor e del Task Editor: 32 px sul pozzo, linea sotto. */
	.diagram-toolbar {
		height: 32px;
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: 0 var(--space-1) 0 var(--space-3);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
		/* Stessa regola delle altre testate: i controlli scorrono su corsie
		   strette e la fascia resta alta 32 px. */
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}

	.diagram-toolbar::-webkit-scrollbar {
		display: none;
	}

	.diagram-title {
		min-width: 0;
		max-width: 40ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 500;
	}

	.toolbar-spacer {
		flex: 1;
	}

	.icon-btn {
		width: 28px;
		height: 28px;
		display: inline-grid;
		place-items: center;
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 14px;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.icon-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.zoom-label {
		min-width: 40px;
		text-align: center;
		color: var(--ink-muted);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.diagram-viewport {
		position: relative;
		flex: 1;
		overflow: hidden;
		cursor: grab;
		touch-action: none;
	}

	.diagram-viewport:has(.grabbing) {
		cursor: grabbing;
	}

	.diagram-canvas {
		position: absolute;
		top: 0;
		left: 0;
		transform-origin: 0 0;
		will-change: transform;
		user-select: none;
	}

	.diagram-canvas :global(svg) {
		display: block;
	}

	.render-note,
	.render-error {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		color: var(--ink-muted);
		font-size: var(--text-body);
	}

	.render-note {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.render-error {
		color: var(--danger);
		max-width: 60ch;
		text-align: center;
	}

	.empty-state {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		max-width: 65ch;
		margin: 0 auto;
		padding: var(--space-6);
		text-align: center;
	}

	.empty-text {
		color: var(--ink-muted);
		font-size: var(--text-body);
	}

	.empty-hint {
		color: var(--ink-faint);
		font-size: var(--text-label);
	}

	.empty-hint code {
		font-family: var(--font-mono);
		font-size: 0.92em;
		background: var(--bg-hover);
		padding: 1px 5px;
		border-radius: var(--radius-sm);
	}
</style>
