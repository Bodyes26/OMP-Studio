<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { onMount, tick, type Snippet } from 'svelte';
	import { invoke } from '#lib/backend/ipc.ts';
	import { renderMermaid } from '#lib/mermaidSvg.ts';
	import {
		diagramFailure,
		initialTrail,
		nextEdges,
		pathStarts,
		stepTo,
		type DiagramFailure,
		type DiagramGraph,
		type PathStep
	} from '#lib/diagramPath.ts';
	import { IconArrowLeft, IconArrowRight, IconClose, IconRoute, IconUndo, IconZoomIn, IconZoomOut, IconDownload, IconFileImage } from '#lib/icons.ts';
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
		lastValid = null,
		onValid,
		onClose,
		origin = null,
		headerExtra
	}: {
		projectPath: string;
		initialDiagram?: DiagramPayload | null;
		/** Ultimo diagramma riuscito nella corsia: si mostra se quello nuovo e' rotto. */
		lastValid?: DiagramPayload | null;
		onValid?: (diagram: DiagramPayload) => void;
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
	let failure = $state.raw<DiagramFailure | null>(null);
	/** Figura precedente a schermo mentre `diagram` ha un errore. */
	let outdated = $state.raw<DiagramPayload | null>(null);
	let rendering = $state(false);
	let drawRun = 0;

	// Percorso passo passo: solo per i diagrammi di flusso.
	let graph = $state.raw<DiagramGraph | null>(null);
	let trail = $state.raw<PathStep[] | null>(null);
	const walkable = $derived(graph !== null && graph.edges.length > 0);
	const current = $derived(trail?.at(-1) ?? null);
	const choices = $derived.by(() => {
		if (!graph || !trail) return [];
		const labelOf = (id: string) => graph?.nodes.find((node) => node.id === id)?.label ?? id;
		if (!current) return pathStarts(graph).map((node) => ({ node: node.id, text: node.label, title: node.label }));
		return nextEdges(graph, current.node).map((edge) => ({
			node: edge.to,
			text: edge.label || labelOf(edge.to),
			title: labelOf(edge.to)
		}));
	});
	const currentLabel = $derived(graph?.nodes.find((node) => node.id === current?.node)?.label ?? '');

	// Pan e zoom della whiteboard. Scala 1 = adattata al contenitore.
	let scale = $state(1);
	let panX = $state(0);
	let panY = $state(0);

	let viewportEl = $state<HTMLElement>();
	let svgHost = $state<HTMLElement>();
	let containerEl = $state<HTMLElement>();
	let pointerOver = $state(false);

	const MIN_SCALE = 0.2;
	const MAX_SCALE = 4;

	function clampScale(v: number): number {
		return Math.min(MAX_SCALE, Math.max(MIN_SCALE, v));
	}

	function place(svg: string) {
		if (!svgHost) return;
		svgHost.innerHTML = svg;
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
	}

	async function render(target: DiagramPayload) {
		if (!svgHost) return;
		// Due disegni sovrapposti (tema, diagramma nuovo): vale solo l'ultimo.
		const run = ++drawRun;
		rendering = true;
		try {
			const result = await renderMermaid(target.mermaid);
			if (run !== drawRun) return;
			failure = null;
			outdated = null;
			graph = result.graph;
			place(result.svg);
			onValid?.(target);
		} catch (error) {
			if (run !== drawRun) return;
			const previous = lastValid && lastValid.id !== target.id ? lastValid : null;
			const svg = previous ? await renderMermaid(previous.mermaid, false).then((r) => r.svg, () => null) : null;
			if (run !== drawRun) return;
			failure = diagramFailure(error, target.mermaid);
			outdated = svg ? previous : null;
			graph = null;
			trail = null;
			place(svg ?? '');
		} finally {
			if (run === drawRun) rendering = false;
		}
	}

	function choose(node: string) {
		if (!graph || !trail) return;
		if (!trail.length) zoomToRead();
		trail = stepTo(graph, trail, node);
		void revealNode(node);
	}

	function stepBack() {
		if (!trail?.length) return;
		trail = trail.slice(0, -1);
		if (trail.length) void revealNode(trail[trail.length - 1].node);
	}

	function restartPath() {
		if (!graph) return;
		trail = initialTrail(graph);
		if (!trail.length) return;
		zoomToRead();
		void revealNode(trail[0].node);
	}

	/** Un diagramma alto, adattato alla finestra, non si legge: il percorso parte da vicino. */
	function zoomToRead() {
		if (scale < 0.7) zoomAt(0.9 / scale);
	}

	/** Porta al centro il passo solo se e' fuori vista: a riposo la figura non si muove. */
	async function revealNode(id: string) {
		// La posizione si misura dopo che zoom e pan sono arrivati al DOM.
		await tick();
		const elementId = graph?.nodes.find((node) => node.id === id)?.elementId;
		const box = elementId ? svgHost?.querySelector(`#${CSS.escape(elementId)}`)?.getBoundingClientRect() : null;
		const view = viewportEl?.getBoundingClientRect();
		if (!box || !view) return;
		if (box.left < view.left || box.right > view.right) panX += view.left + view.width / 2 - (box.left + box.width / 2);
		if (box.top < view.top || box.bottom > view.bottom) panY += view.top + view.height / 2 - (box.top + box.height / 2);
	}

	// Il percorso si accende con classi sull'SVG: l'esportazione porta con se' il
	// disegno, non lo stile di questo componente, e resta intera.
	$effect(() => {
		const host = svgHost;
		const steps = trail;
		if (!host || !steps || !graph) return;
		const elements = new Map(graph.nodes.map((node) => [node.id, node.elementId]));
		const mark = (elementId: string | undefined, name: string) => {
			if (elementId) host.querySelector(`#${CSS.escape(elementId)}`)?.classList.add(name);
		};
		for (const step of steps) {
			mark(elements.get(step.node), 'path-seen');
			mark(step.edge?.elementId, 'path-seen');
		}
		mark(elements.get(steps.at(-1)?.node ?? ''), 'path-now');
		return () => {
			for (const element of host.querySelectorAll('.path-seen, .path-now')) element.classList.remove('path-seen', 'path-now');
		};
	});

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

	function handlePointerUp(e: PointerEvent) {
		const clicked = dragging && e.type === 'pointerup' && Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) < 4;
		dragging = false;
		if (!clicked || !trail || !graph) return;
		// Il puntatore e' catturato dalla tela: il nodo si cerca sotto il punto.
		const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('.node, .cluster');
		const node = hit && graph.nodes.find((candidate) => candidate.elementId === hit.id);
		if (node) choose(node.id);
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
		if (trail) {
			if (e.key === 'Escape') {
				trail = null;
				return;
			}
			// Al bivio la freccia non sceglie: il ramo si indica con il suo pulsante.
			if (e.key === 'ArrowRight' && current && choices.length === 1) {
				e.preventDefault();
				choose(choices[0].node);
			} else if (e.key === 'ArrowLeft' && trail.length > 1) {
				e.preventDefault();
				stepBack();
			}
		}
		if (e.key === 'Escape') onClose?.();
		if (e.key === '0' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			fitToView();
		}
	}

	$effect(() => {
		if (initialDiagram && initialDiagram.id !== diagram?.id) {
			diagram = initialDiagram;
			trail = null;
		}
	});

	// Renderizza affidabilmente non appena svgHost e' montato nel DOM
	$effect(() => {
		const target = diagram;
		if (svgHost && target?.mermaid) {
			void render(target);
		}
	});

	// Mantiene centrato il diagramma al ridimensionamento dei pannelli
	$effect(() => {
		if (!viewportEl) return;
		const ro = new ResizeObserver(() => {
			// Lungo il percorso si resta vicini al passo; chiuso, torna la figura intera.
			if (current) void revealNode(current.node);
			else if (svgHost?.querySelector('svg')) fitToView();
		});
		ro.observe(viewportEl);
		return () => ro.disconnect();
	});

	let saveNote = $state<string | null>(null);
	let saveNoteTimer: ReturnType<typeof setTimeout> | undefined;

	/** Salva in Download: la WebView di macOS annulla i download HTML. */
	async function save(blob: Blob, extension: 'svg' | 'png') {
		const stem =
			(diagram?.title ?? '')
				.normalize('NFKD')
				.replace(/\p{M}/gu, '')
				.replace(/[^a-zA-Z0-9_-]+/g, '-')
				.replace(/^-+|-+$/g, '')
				.slice(0, 80) || 'diagram';
		try {
			const name = await invoke<string>('save_diagram', await blob.arrayBuffer(), {
				headers: { 'x-studio-file-name': `${stem}.${extension}` }
			});
			saveNote = m.diagram_saved({ name });
		} catch (error) {
			saveNote = m.diagram_save_failed({ error: String(error) });
		}
		clearTimeout(saveNoteTimer);
		saveNoteTimer = setTimeout(() => (saveNote = null), 5000);
	}

	function exportSvg() {
		if (!svgHost) return;
		const svgEl = svgHost.querySelector('svg');
		if (!svgEl) return;
		const svgData = new XMLSerializer().serializeToString(svgEl);
		void save(new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' }), 'svg');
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
				if (pngBlob) void save(pngBlob, 'png');
			}, 'image/png');
		};
		img.src = url;
	}

	onMount(() => {
		// I colori sono cotti nell'SVG al momento del render: al cambio di
		// tema il diagramma va ridisegnato con i nuovi esadecimali.
		const offTheme = onThemeChange(() => {
			if (diagram) void render(diagram);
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
		<span class="save-note" role="status">{saveNote ?? ''}</span>
		<OriginSeal machine={origin} size={12} />
		{@render headerExtra?.()}
		{#if diagram}
			{#if walkable}
				<Tooltip text={m.diagram_path_toggle()} placement="bottom">
					<button
						type="button"
						class="icon-btn"
						class:active={trail !== null}
						aria-pressed={trail !== null}
						aria-label={m.diagram_path_toggle()}
						onclick={() => {
							if (trail) trail = null;
							else restartPath();
						}}
					><IconRoute /></button>
				</Tooltip>
			{/if}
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
			<Tooltip text={failure ? m.diagram_export_blocked() : m.diagram_export_svg()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					disabled={failure !== null}
					onclick={exportSvg}
					aria-label={m.diagram_export_svg()}
				><IconDownload /></button>
			</Tooltip>
			<Tooltip text={failure ? m.diagram_export_blocked() : m.diagram_export_png()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					disabled={failure !== null}
					onclick={exportPng}
					aria-label={m.diagram_export_png()}
				><IconFileImage /></button>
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
		{#if failure}
			<div class="failure" role="alert">
				<p>
					<StatusMark status="failed" />
					<span>{failure.line ? m.diagram_error_line({ title: diagram.title, line: failure.line }) : m.diagram_error({ title: diagram.title })}</span>
				</p>
				{#if failure.text}<code>{failure.text}</code>{/if}
				{#if outdated}<p>{m.diagram_error_previous({ title: outdated.title })}</p>{/if}
				<details>
					<summary>{m.diagram_error_details()}</summary>
					<pre>{failure.message}</pre>
				</details>
			</div>
		{/if}
		<div
			class="diagram-viewport"
			class:outdated={outdated !== null}
			class:walking={current !== null}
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
		</div>
		{#if trail}
			<div class="path-bar" role="group" aria-label={m.diagram_path_toggle()}>
				<button type="button" class="icon-btn" disabled={trail.length < 2} onclick={stepBack} aria-label={m.diagram_path_back()} title={m.diagram_path_back()}><IconArrowLeft /></button>
				<button type="button" class="icon-btn" onclick={restartPath} aria-label={m.diagram_path_restart()} title={m.diagram_path_restart()}><IconUndo /></button>
				<span class="path-now-label" aria-live="polite" title={currentLabel}>{current ? currentLabel : m.diagram_path_start()}</span>
				<div class="path-choices">
					{#if current && choices.length === 0}
						<span class="path-end">{m.diagram_path_end()}</span>
					{:else if current && choices.length === 1}
						<button type="button" class="ui-button ui-button-secondary" title={choices[0].title} onclick={() => choose(choices[0].node)}>
							{m.diagram_path_next()} <IconArrowRight />
						</button>
					{:else}
						{#each choices as choice, index (index)}
							<button type="button" class="ui-button ui-button-secondary choice" title={choice.title} onclick={() => choose(choice.node)}>{choice.text}</button>
						{/each}
					{/if}
				</div>
			</div>
		{/if}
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

	.save-note {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-muted);
		font-size: var(--text-meta);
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

	.icon-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.icon-btn.active {
		color: var(--brand-ink);
	}

	.failure {
		flex-shrink: 0;
		max-height: 40%;
		overflow: auto;
		display: grid;
		gap: var(--space-1);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--line);
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.failure p {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
	}

	.failure p:first-child {
		color: var(--ink);
	}

	.failure code,
	.failure pre {
		margin: 0;
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.failure code {
		color: var(--danger);
	}

	.failure summary {
		width: fit-content;
		cursor: pointer;
	}

	.outdated .diagram-canvas {
		opacity: 0.6;
		filter: grayscale(1);
	}

	/* Percorso: il resto della figura resta leggibile in ombra. */
	.walking .diagram-canvas :global(:is(.node, .cluster, .edgePaths path, .edgeLabel):not(.path-seen)) {
		opacity: 0.35;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.walking .diagram-canvas :global(.path-now :is(rect, polygon, circle, ellipse, path)) {
		stroke: var(--brand-ink) !important;
		stroke-width: 3px !important;
	}

	/* Altezza fissa: scegliere un ramo non deve ridimensionare la figura. */
	.path-bar {
		height: 44px;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: 0 var(--space-3) 0 var(--space-2);
		border-top: 1px solid var(--line);
	}

	.path-now-label {
		flex: 1 1 0;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 500;
	}

	.path-choices {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		max-width: 65%;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.path-choices .choice {
		flex-shrink: 0;
		display: block;
		max-width: 24ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.path-end {
		color: var(--ink-faint);
		font-size: var(--text-label);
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

	.render-note {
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
