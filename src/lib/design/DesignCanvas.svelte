<!--
  DesignCanvas.svelte — Le tavole di una versione (SD-018, SD-019, SD-020).

  Due viste sugli stessi iframe: la griglia con tutte le tavole e la lettura di
  una sola, a dimensione leggibile e con lo scorrimento normale. Passando
  dall'una all'altra gli iframe non cambiano posto nel DOM: si ricaricherebbero
  e l'utente perderebbe cio' che sta provando.

  Ogni tavola e' un iframe sandbox con il proprio documento HTML, mai HTML
  dell'agente nel DOM di Studio (Gate R15). Il documento si prepara e si
  pubblica dallo stesso percorso di studio_preview (vendor locali e CSP
  StudioPreview) e si carica per URL: un `srcdoc` erediterebbe la CSP dell'app.
  Le tavole ferme girano con `sandbox=""` (niente script); i prototipi con
  `allow-scripts` e senza `allow-same-origin`. Lo stato delle opzioni passa da
  postMessage: vale solo il messaggio dell'iframe di quella tavola.

  Griglia: rotella sposta, Ctrl/Cmd + rotella (o pizzico) zooma, clic apre.
  Lettura: il prototipo riceve subito puntatore e tastiera.
-->
<script lang="ts" module>
	let nextCanvasInstance = 0;
</script>

<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke, isTauri } from '#lib/backend/ipc.ts';
	import { ensurePreviewVendorPublished } from '#lib/prototype/vendor.ts';
	import { precompilePrototype } from '#lib/prototype/precompile.ts';
	import { preparePrototype, renderPreparedPrototype } from '#lib/prototype/wrapper.ts';
	import { IconPlay } from '#lib/icons.ts';
	import type { BoardChanges } from './archive.ts';
	import type { PaperDocument } from './core.ts';
	import { containsEmbed, frameSource, pageFrames } from './document.ts';
	import { acceptedValues, OPTIONS_MESSAGE, OPTIONS_SET_MESSAGE, type BoardsMeta, type OptionValues } from './boards.ts';
	import { gridLayout } from './layout.ts';

	let {
		doc,
		meta = {},
		openId = $bindable(null),
		zoom = $bindable(null),
		initialValues = {},
		busy = [],
		changed = null,
		label,
		onValues
	}: {
		doc: PaperDocument;
		meta?: BoardsMeta;
		/** Tavola aperta in lettura; null: la griglia. */
		openId?: string | null;
		/** Scala della lettura; null: adattata alla larghezza. */
		zoom?: number | null;
		/** Scelte salvate con la versione, per tavola. */
		initialValues?: Record<string, OptionValues>;
		/** Tavole su cui lavora un agente a parte. */
		busy?: readonly string[];
		/** Cosa e' cambiato in questa versione, per nome della tavola. */
		changed?: BoardChanges | null;
		label?: string;
		/** Stato delle opzioni di una tavola, a ogni cambiamento. */
		onValues?: (boardId: string, values: OptionValues) => void;
	} = $props();

	const MIN_ZOOM = 0.03;
	const MAX_ZOOM = 4;
	const FIT_PADDING = 32;
	/** Altezza a schermo del nome sopra la tavola. */
	const LABEL_SPACE = 28;

	let viewport = $state<HTMLDivElement | null>(null);
	let width = $state(0);
	let height = $state(0);
	let view = $state({ zoom: 1, x: 0, y: 0 });
	let panning = $state(false);
	/** Vero finche' l'utente non sposta o ingrandisce: la griglia segue lo spazio. */
	let autoFit = $state(true);

	const frames = $derived(pageFrames(doc));
	const grid = $derived(gridLayout(frames, meta, width > 0 && height > 0 ? width / height : 1.4));
	const reading = $derived(openId === null ? null : (frames.find((f) => f.id === openId) ?? null));
	const readScale = $derived(reading ? (zoom ?? Math.min(1, Math.max(0.1, (width - FIT_PADDING * 2) / reading.width))) : 1);
	// Un documento per tavola, ricalcolato solo quando cambia il documento.
	const sources = $derived(new Map(frames.map((f) => [f.id, frameSource(doc, f.id, meta[f.id])])));
	// Una tavola con un Embed annidato deve poter eseguire lo script del
	// prototipo, come nello snapshot; resta comunque isolata (niente
	// allow-same-origin).
	const interactiveFrames = $derived(new Set(frames.filter((f) => containsEmbed(doc, f.id)).map((f) => f.id)));
	const canvasKey = `design-canvas-${++nextCanvasInstance}`;
	const inTauri = isTauri();
	let frameUrls = $state<Record<string, string>>({});
	// Solo sviluppo nel browser (pagina /design-prova): senza Tauri il server
	// di anteprima non c'e' e la tavola resta un srcdoc, come prima.
	let frameDocs = $state<Record<string, string>>({});
	const publishGenerations = new Map<string, number>();
	const publishedKeys = new Map<string, string>();
	const publishedSources = new Map<string, string>();
	let destroyed = false;

	async function publishFrame(frameId: string, title: string, html: string): Promise<void> {
		const generation = (publishGenerations.get(frameId) ?? 0) + 1;
		publishGenerations.set(frameId, generation);
		if (!inTauri) {
			frameDocs = { ...frameDocs, [frameId]: html };
			return;
		}
		const key = `${canvasKey}:${frameId}:${generation}`;
		try {
			const served = await ensurePreviewVendorPublished();
			const prepared = preparePrototype(title, html);
			let compiledJs: string | null = null;
			if (prepared.kind === 'component' && served) {
				const precompiled = await precompilePrototype(prepared.cleanedCode);
				compiledJs = precompiled.ok ? precompiled.code : null;
			}
			const preparedHtml = renderPreparedPrototype(prepared, title, { compiledJs, legacy: !served });
			const { url } = await invoke<{ url: string }>('studio_preview_publish', { key, html: preparedHtml, legacy: !served });
			if (destroyed || publishGenerations.get(frameId) !== generation) {
				void invoke('lab_preview_unpublish', { key }).catch(() => {});
				return;
			}
			const previous = publishedKeys.get(frameId);
			if (previous && previous !== key) void invoke('lab_preview_unpublish', { key: previous }).catch(() => {});
			publishedKeys.set(frameId, key);
			frameUrls = { ...frameUrls, [frameId]: url };
		} catch (error) {
			// Al prossimo aggiornamento si riprova.
			publishedSources.delete(frameId);
			console.error('[DesignCanvas] pubblicazione della tavola fallita:', error);
		}
	}

	// Una tavola nuova si prepara e pubblica come nello snapshot; le tavole
	// tolte dalla pagina lasciano il server e il loro documento.
	$effect(() => {
		const current = sources;
		const visibleIds = new Set(frames.map((f) => f.id));
		for (const frame of frames) {
			const html = current.get(frame.id);
			if (html === undefined || publishedSources.get(frame.id) === html) continue;
			publishedSources.set(frame.id, html);
			void publishFrame(frame.id, frame.name, html);
		}
		for (const [frameId, key] of [...publishedKeys]) {
			if (visibleIds.has(frameId)) continue;
			publishedKeys.delete(frameId);
			publishedSources.delete(frameId);
			publishGenerations.set(frameId, (publishGenerations.get(frameId) ?? 0) + 1);
			void invoke('lab_preview_unpublish', { key }).catch(() => {});
		}
	});

	onDestroy(() => {
		destroyed = true;
		for (const key of publishedKeys.values()) void invoke('lab_preview_unpublish', { key }).catch(() => {});
		publishedKeys.clear();
	});

	// ---- opzioni del prototipo (SD-019) ---------------------------------------
	const frameEls = $state<Record<string, HTMLIFrameElement | null>>({});
	const ready = new Set<string>();

	function sendValues(boardId: string) {
		const options = meta[boardId]?.options;
		if (!options?.length) return;
		// Origine opaca: `*` e' l'unico bersaglio possibile, e il messaggio porta solo le opzioni.
		frameEls[boardId]?.contentWindow?.postMessage({ type: OPTIONS_SET_MESSAGE, values: acceptedValues(options, initialValues[boardId]) }, '*');
	}

	function onMessage(event: MessageEvent) {
		if (event.data?.type !== OPTIONS_MESSAGE) return;
		const frame = frames.find((f) => frameEls[f.id]?.contentWindow === event.source);
		const options = frame && meta[frame.id]?.options;
		if (!frame || !options?.length) return;
		if (event.data.ready === true) {
			ready.add(frame.id);
			sendValues(frame.id);
		}
		onValues?.(frame.id, acceptedValues(options, event.data.values));
	}

	// Cambiando versione una tavola identica non si ricarica: prende comunque le
	// scelte salvate con la versione che si sta guardando.
	$effect(() => {
		void initialValues;
		untrack(() => {
			for (const id of ready) sendValues(id);
		});
	});

	// ---- griglia ---------------------------------------------------------------
	export function fit() {
		if (!width || !height || !grid.width) return;
		autoFit = true;
		const scale = Math.min(1, Math.max(MIN_ZOOM, Math.min((width - FIT_PADDING * 2) / grid.width, (height - FIT_PADDING * 2 - LABEL_SPACE) / grid.height)));
		view = { zoom: scale, x: (width - grid.width * scale) / 2, y: Math.max(FIT_PADDING + LABEL_SPACE, (height - grid.height * scale) / 2) };
	}

	function zoomAt(next: number, cx: number, cy: number) {
		const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
		autoFit = false;
		view = { zoom: target, x: cx - (cx - view.x) * (target / view.zoom), y: cy - (cy - view.y) * (target / view.zoom) };
	}

	/** Zoom della vista corrente dai comandi della barra. */
	export function zoomBy(factor: number) {
		if (reading) zoom = Math.min(MAX_ZOOM, Math.max(0.1, readScale * factor));
		else zoomAt(view.zoom * factor, width / 2, height / 2);
	}

	export function scale(): number {
		return reading ? readScale : view.zoom;
	}

	$effect(() => {
		void grid;
		if (width && height && !reading && untrack(() => autoFit)) untrack(fit);
	});

	// Aprendo un'altra tavola si riparte dall'alto.
	$effect(() => {
		void openId;
		if (viewport) viewport.scrollTo(0, 0);
	});

	function onWheel(event: WheelEvent) {
		if (event.ctrlKey || event.metaKey) {
			event.preventDefault();
			const factor = Math.exp(-event.deltaY * 0.01);
			if (reading) return zoomBy(factor);
			const rect = viewport!.getBoundingClientRect();
			zoomAt(view.zoom * factor, event.clientX - rect.left, event.clientY - rect.top);
		} else if (!reading) {
			event.preventDefault();
			autoFit = false;
			view = { ...view, x: view.x - event.deltaX, y: view.y - event.deltaY };
		}
	}

	let last: { x: number; y: number } | null = null;

	function onPointerDown(event: PointerEvent) {
		if (reading) return;
		// Solo lo sfondo (o il tasto centrale ovunque) sposta la vista.
		const onBackground = event.target === viewport || (event.target as HTMLElement).dataset.world !== undefined;
		if (!(onBackground && event.button === 0) && event.button !== 1) return;
		panning = true;
		last = { x: event.clientX, y: event.clientY };
		viewport?.setPointerCapture(event.pointerId);
	}

	function onPointerMove(event: PointerEvent) {
		if (!panning || !last) return;
		autoFit = false;
		view = { ...view, x: view.x + event.clientX - last.x, y: view.y + event.clientY - last.y };
		last = { x: event.clientX, y: event.clientY };
	}

	function onPointerUp() {
		panning = false;
		last = null;
	}

	// `wheel` non passivo per poter impedire lo scorrimento della pagina.
	$effect(() => {
		const node = viewport;
		if (!node) return;
		node.addEventListener('wheel', onWheel, { passive: false });
		window.addEventListener('message', onMessage);
		return () => {
			node.removeEventListener('wheel', onWheel);
			window.removeEventListener('message', onMessage);
		};
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={viewport}
	bind:clientWidth={width}
	bind:clientHeight={height}
	class="viewport"
	class:panning
	class:reading={reading !== null}
	role="group"
	aria-label={label ?? m.design_canvas_label()}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerUp}
>
	<div
		class="world"
		data-world
		style:transform={reading ? 'none' : `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`}
		style:--zoom={reading ? 1 : view.zoom}
	>
		{#each grid.cells as cell (cell.id)}
			{@const interactive = interactiveFrames.has(cell.id)}
			{@const open = reading?.id === cell.id}
			<div
				class="slot"
				class:away={reading !== null && !open}
				style:left={open ? null : `${cell.x}px`}
				style:top={open ? null : `${cell.y}px`}
				style:width="{cell.width * (open ? readScale : 1)}px"
				style:height="{cell.height * (open ? readScale : 1)}px"
			>
				{#if !reading}
					<div class="frame-label" style:max-width="{cell.width}px">
						{#if interactive}<span class="kind" title={m.design_kind_live()}><IconPlay aria-hidden="true" /></span>{/if}
						<span class="name">{cell.name}</span>
						{#if busy.includes(cell.id)}
							<span class="tag working">{m.design_busy()}</span>
						{:else if changed?.added.includes(cell.name)}
							<span class="tag">{m.design_added_tag()}</span>
						{:else if changed?.changed.includes(cell.name)}
							<span class="tag">{m.design_changed_tag()}</span>
						{/if}
					</div>
				{/if}
				<iframe
					bind:this={frameEls[cell.id]}
					title={cell.name}
					src={inTauri ? frameUrls[cell.id] : undefined}
					srcdoc={inTauri ? undefined : frameDocs[cell.id]}
					sandbox={interactive ? 'allow-scripts' : ''}
					inert={!(open && interactive)}
					style:width="{cell.width}px"
					style:height="{cell.height}px"
					style:transform={open ? `scale(${readScale})` : 'none'}
				></iframe>
				{#if !reading}
					<button
						type="button"
						class="hit"
						aria-label={interactive ? m.design_open_live({ name: cell.name }) : m.design_open_still({ name: cell.name })}
						onclick={() => (openId = cell.id)}
					></button>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	.viewport {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		touch-action: none;
		cursor: grab;
		background: var(--bg-sunken);
	}

	.viewport.panning {
		cursor: grabbing;
	}

	.viewport.reading {
		overflow: auto;
		touch-action: auto;
		cursor: default;
	}

	.world {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
	}

	.reading .world {
		position: static;
		display: flex;
		width: max-content;
		min-width: 100%;
		padding: var(--space-4) 32px;
		box-sizing: border-box;
	}

	.slot {
		position: absolute;
	}

	.reading .slot {
		position: relative;
		margin-inline: auto;
		flex: none;
	}

	/* `display: none` nasconde l'iframe senza scaricarlo: la prova resta com'era. */
	.slot.away {
		display: none;
	}

	.slot iframe {
		display: block;
		border: 0;
		background: transparent;
		transform-origin: 0 0;
	}

	.frame-label {
		position: absolute;
		left: 0;
		bottom: 100%;
		display: flex;
		align-items: center;
		gap: calc(5px / var(--zoom));
		padding-bottom: calc(5px / var(--zoom));
		font-size: calc(var(--text-caption) / var(--zoom));
		line-height: 1.3;
		color: var(--ink-muted);
		white-space: nowrap;
		pointer-events: none;
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.kind {
		display: inline-flex;
		flex: none;
		color: var(--brand-ink);
		--icon-size: calc(11px / var(--zoom));
	}

	.kind :global(svg) {
		width: calc(11px / var(--zoom));
		height: calc(11px / var(--zoom));
	}

	.tag {
		flex: none;
		color: var(--brand-ink);
	}

	.tag.working {
		color: var(--warn);
	}

	.hit {
		position: absolute;
		inset: 0;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: pointer;
	}

	.hit:hover {
		outline: calc(1px / var(--zoom)) solid var(--line-strong);
	}

	.hit:focus-visible {
		outline: calc(2px / var(--zoom)) solid var(--focus);
	}
</style>
