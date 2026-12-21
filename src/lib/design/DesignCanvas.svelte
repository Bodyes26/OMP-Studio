<!--
  DesignCanvas.svelte — Tela minima di Studio Design (prova tecnica).

  Mostra i livelli di primo piano di una pagina di un PaperDocument: ogni
  tavola e' un iframe sandbox con il proprio documento HTML (srcdoc), mai
  HTML dell'agente nel DOM di Studio (Gate R15). Le tavole statiche girano con
  `sandbox=""` (niente script); i livelli Embed, cioe' prototipi interattivi
  interi, con `allow-scripts` e senza `allow-same-origin`.

  Gesti: rotella o trackpad spostano, Ctrl/Cmd + rotella (o pizzico) zooma sul
  puntatore, trascinare lo sfondo sposta, clic seleziona, doppio clic su un
  prototipo interattivo entra in prova; un clic sullo sfondo torna alla tela
  (Esc no: in prova la tastiera e' del prototipo, che usa i suoi tasti).
-->
<script lang="ts" module>
	/** Zoom e spostamento: condivisi fra due tele per confrontarle alla stessa scala (SD-005). */
	export interface CanvasView {
		zoom: number;
		x: number;
		y: number;
	}
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PaperDocument } from './core.ts';
	import { frameSource, pageFrames, type FrameBox } from './document.ts';

	let {
		doc,
		pageId,
		selectedId = $bindable(null),
		view = $bindable({ zoom: 1, x: 0, y: 0 }),
		autoFit = true,
		label
	}: {
		doc: PaperDocument;
		pageId?: string;
		selectedId?: string | null;
		view?: CanvasView;
		/** Adatta la vista alle tavole alla prima apertura. */
		autoFit?: boolean;
		label?: string;
	} = $props();

	const MIN_ZOOM = 0.05;
	const MAX_ZOOM = 4;
	const FIT_PADDING = 48;

	let viewport = $state<HTMLDivElement | null>(null);
	const zoom = $derived(view.zoom);
	const panX = $derived(view.x);
	const panY = $derived(view.y);
	let panning = $state(false);
	/** Prototipo interattivo in prova: il suo iframe riceve puntatore e tastiera. */
	let activeId = $state<string | null>(null);
	// Solo la prima apertura conta: la vista resta poi quella dell'utente.
	let fitted = untrack(() => !autoFit);

	let frames = $derived(pageFrames(doc, pageId));
	// Un documento per tavola, ricalcolato solo quando cambia il documento.
	let sources = $derived(new Map(frames.map((f) => [f.id, frameSource(doc, f.id)])));

	function zoomAt(next: number, cx: number, cy: number) {
		const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
		// Oggetto nuovo a ogni passo: la vista puo' essere condivisa con un'altra tela.
		view = { zoom: target, x: cx - (cx - panX) * (target / zoom), y: cy - (cy - panY) * (target / zoom) };
	}

	export function fit() {
		const rect = viewport?.getBoundingClientRect();
		if (!rect || !frames.length) return;
		const minX = Math.min(...frames.map((f) => f.x));
		const minY = Math.min(...frames.map((f) => f.y));
		const width = Math.max(...frames.map((f) => f.x + f.width)) - minX;
		const height = Math.max(...frames.map((f) => f.y + f.height)) - minY;
		const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((rect.width - FIT_PADDING * 2) / width, (rect.height - FIT_PADDING * 2) / height, 1)));
		view = { zoom: next, x: (rect.width - width * next) / 2 - minX * next, y: (rect.height - height * next) / 2 - minY * next };
	}

	function zoomBy(factor: number) {
		const rect = viewport?.getBoundingClientRect();
		zoomAt(zoom * factor, (rect?.width ?? 0) / 2, (rect?.height ?? 0) / 2);
	}

	function onWheel(event: WheelEvent) {
		event.preventDefault();
		if (event.ctrlKey || event.metaKey) {
			const rect = viewport!.getBoundingClientRect();
			zoomAt(zoom * Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top);
		} else {
			view = { zoom, x: panX - event.deltaX, y: panY - event.deltaY };
		}
	}

	let last: { x: number; y: number } | null = null;

	function onPointerDown(event: PointerEvent) {
		// Solo lo sfondo (o il tasto centrale ovunque) sposta la vista.
		const onBackground = event.target === viewport || (event.target as HTMLElement).dataset.world !== undefined;
		if (!(onBackground && event.button === 0) && event.button !== 1) return;
		if (onBackground && event.button === 0) {
			selectedId = null;
			activeId = null;
		}
		panning = true;
		last = { x: event.clientX, y: event.clientY };
		viewport?.setPointerCapture(event.pointerId);
	}

	function onPointerMove(event: PointerEvent) {
		if (!panning || !last) return;
		view = { zoom, x: panX + event.clientX - last.x, y: panY + event.clientY - last.y };
		last = { x: event.clientX, y: event.clientY };
	}

	function onPointerUp() {
		panning = false;
		last = null;
	}

	function select(frame: FrameBox) {
		selectedId = frame.id;
		if (activeId !== frame.id) activeId = null;
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && activeId) activeId = null;
		else if (event.key === 'Escape') selectedId = null;
	}

	// `wheel` non passivo per poter impedire lo scorrimento della pagina.
	$effect(() => {
		const node = viewport;
		if (!node) return;
		node.addEventListener('wheel', onWheel, { passive: false });
		return () => node.removeEventListener('wheel', onWheel);
	});

	// Prima vista: tutte le tavole dentro l'area.
	$effect(() => {
		if (!viewport || fitted || !frames.length) return;
		fitted = true;
		fit();
	});
</script>

<div class="design-canvas">
	<div class="toolbar" role="toolbar" aria-label={m.design_view()}>
		<button class="ui-button ui-button-sm ui-button-ghost" type="button" onclick={() => zoomBy(1 / 1.25)} aria-label={m.design_zoom_out()}>−</button>
		<span class="zoom ui-count" aria-live="polite">{Math.round(zoom * 100)}%</span>
		<button class="ui-button ui-button-sm ui-button-ghost" type="button" onclick={() => zoomBy(1.25)} aria-label={m.design_zoom_in()}>+</button>
		<button class="ui-button ui-button-sm ui-button-ghost" type="button" onclick={fit}>{m.design_fit()}</button>
		<button
			class="ui-button ui-button-sm ui-button-ghost"
			type="button"
			onclick={() => {
				const rect = viewport?.getBoundingClientRect();
				zoomAt(1, (rect?.width ?? 0) / 2, (rect?.height ?? 0) / 2);
			}}>100%</button
		>
		{#if activeId}
			<span class="mode">{m.design_in_trial()}</span>
		{/if}
	</div>

	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={viewport}
		class="viewport"
		class:panning
		role="application"
		aria-label={label ?? m.design_canvas_label()}
		tabindex="-1"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
		onkeydown={onKeydown}
	>
		<div class="world" data-world style:transform="translate({panX}px, {panY}px) scale({zoom})" style:--zoom={zoom}>
			{#each frames as frame (frame.id)}
				{@const interactive = frame.component === 'Embed'}
				<div
					class="frame"
					class:selected={selectedId === frame.id}
					class:active={activeId === frame.id}
					style:left="{frame.x}px"
					style:top="{frame.y}px"
					style:width="{frame.width}px"
					style:height="{frame.height}px"
				>
					<div class="frame-label">
						{frame.name}{#if interactive}<span class="kind">{m.design_trial_kind()}</span>{/if}
					</div>
					<iframe
						title={frame.name}
						srcdoc={sources.get(frame.id)}
						sandbox={interactive ? 'allow-scripts' : ''}
						inert={activeId !== frame.id}
					></iframe>
					{#if activeId !== frame.id}
						<button
							type="button"
							class="hit"
							aria-label={frame.name}
							aria-pressed={selectedId === frame.id}
							onclick={() => select(frame)}
							ondblclick={() => {
								if (interactive) activeId = frame.id;
							}}
						></button>
					{/if}
				</div>
			{/each}
		</div>
	</div>
</div>

<style>
	.design-canvas {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		min-height: 0;
		background: var(--bg-sunken);
	}

	.toolbar {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2);
		border-bottom: 1px solid var(--line);
		flex: none;
	}

	.zoom {
		min-width: 44px;
		text-align: center;
		font-size: var(--text-meta);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.mode {
		margin-left: auto;
		font-size: var(--text-caption);
		color: var(--brand-ink);
	}

	.viewport {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
		touch-action: none;
		cursor: grab;
		outline: none;
	}

	.viewport.panning {
		cursor: grabbing;
	}

	.world {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
		will-change: transform;
	}

	.frame {
		position: absolute;
	}

	.frame iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: 0;
		background: transparent;
	}

	/* Contorno di spessore costante sullo schermo, qualunque sia lo zoom. */
	.frame.selected,
	.frame.active {
		outline: calc(2px / var(--zoom)) solid var(--brand);
	}

	.frame-label {
		position: absolute;
		left: 0;
		bottom: 100%;
		padding-bottom: calc(6px / var(--zoom));
		font-size: calc(var(--text-caption) / var(--zoom));
		color: var(--ink-muted);
		white-space: nowrap;
		pointer-events: none;
	}

	.frame.selected .frame-label {
		color: var(--brand-ink);
	}

	.kind {
		margin-left: 0.5em;
		color: var(--ink-faint);
	}

	.hit {
		position: absolute;
		inset: 0;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: default;
	}

	.hit:focus-visible {
		outline: calc(2px / var(--zoom)) solid var(--focus);
	}
</style>
