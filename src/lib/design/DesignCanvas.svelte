<!--
  DesignCanvas.svelte — Le tavole di una versione (SD-018, SD-019, SD-020).

  Due viste sugli stessi iframe: la griglia con tutte le tavole e la lettura di
  una sola, a dimensione leggibile e con lo scorrimento normale. Passando
  dall'una all'altra gli iframe non cambiano posto nel DOM: si ricaricherebbero
  e l'utente perderebbe cio' che sta provando.

  Ogni tavola e' una pila di iframe (layers.ts): una versione nuova si disegna
  su un livello suo e prende il posto del vecchio solo quando e' pronta, e le
  ultime versioni guardate restano vive (SD-025, SD-026). Livelli e tavole non
  cambiano mai ordine nel DOM: la posizione e' solo CSS.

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
	import { onDestroy, tick, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke, isTauri } from '#lib/backend/ipc.ts';
	import { perfSpan } from '#lib/perf.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { ensurePreviewVendorPublished } from '#lib/prototype/vendor.ts';
	import { precompilePrototype } from '#lib/prototype/precompile.ts';
	import { preparePrototype, renderPreparedPrototype } from '#lib/prototype/wrapper.ts';
	import { IconPlay } from '#lib/icons.ts';
	import type { BoardChanges } from './archive.ts';
	import type { PaperDocument } from './core.ts';
	import { containsEmbed, frameSource, pageFrames, type FrameBox } from './document.ts';
	import { acceptedValues, OPTIONS_MESSAGE, OPTIONS_SET_MESSAGE, type BoardMeta, type BoardOption, type BoardsMeta, type OptionValues } from './boards.ts';
	import { LayerStack, type BoardSource, type Layer } from './layers.ts';
	import { gridLayout, type GridCell } from './layout.ts';

	let {
		doc,
		versionKey,
		meta = {},
		openId = $bindable(null),
		zoom = $bindable(null),
		initialValues = {},
		busy = [],
		changed = null,
		preload = [],
		flash = null,
		label,
		onValues
	}: {
		doc: PaperDocument;
		/** Hash del commit della versione mostrata. */
		versionKey: string;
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
		/** Versioni vicine da preparare di nascosto. */
		preload?: ReadonlyArray<{ key: string; doc: PaperDocument; meta?: BoardsMeta }>;
		/** A ogni `token` nuovo il bordo di queste tavole si accende un momento. */
		flash?: { token: number; ids: string[] } | null;
		label?: string;
		/** Stato delle opzioni di una tavola, a ogni cambiamento. */
		onValues?: (boardId: string, values: OptionValues) => void;
	} = $props();

	const MIN_ZOOM = 0.03;
	const MAX_ZOOM = 4;
	const FIT_PADDING = 32;
	/** Altezza a schermo del nome sopra la tavola. */
	const LABEL_SPACE = 28;
	/** Oltre, una tavola che non risponde si mostra comunque. */
	const LOAD_FALLBACK_MS = 1500;

	type View = { zoom: number; x: number; y: number };

	let viewport = $state<HTMLDivElement | null>(null);
	let world = $state<HTMLDivElement | null>(null);
	let width = $state(0);
	let height = $state(0);
	let view = $state.raw<View>({ zoom: 1, x: 0, y: 0 });
	let panning = $state(false);
	/** Vero finche' l'utente non sposta o ingrandisce: la griglia segue lo spazio. */
	let autoFit = $state(true);

	const frames = $derived(pageFrames(doc));
	const grid = $derived(gridLayout(frames, meta, width > 0 && height > 0 ? width / height : 1.4));
	const reading = $derived(openId === null ? null : (frames.find((f) => f.id === openId) ?? null));
	const fitReadScale = (boardWidth: number) => zoom ?? Math.min(1, Math.max(0.1, (width - FIT_PADDING * 2) / boardWidth));
	const readScale = $derived(reading ? fitReadScale(reading.width) : 1);
	const interactiveFrames = $derived(new Set(frames.filter((f) => containsEmbed(doc, f.id)).map((f) => f.id)));
	/** Anche l'ultima posizione delle tavole tolte, che devono uscire da dove stavano. */
	const rememberedCells = new Map<string, GridCell>();
	const cells = $derived.by(() => {
		for (const cell of grid.cells) rememberedCells.set(cell.id, cell);
		return new Map(rememberedCells);
	});

	/** Durate e curva sono i token di studio.css, letti per le animazioni via JS. */
	function timing(token: '--dur-fast' | '--dur-base' | '--dur-slow' | '--dur-flash'): number {
		const value = viewport ? getComputedStyle(viewport).getPropertyValue(token).trim() : '';
		const parsed = Number.parseFloat(value);
		return Number.isFinite(parsed) ? parsed * (value.endsWith('ms') ? 1 : 1000) : 0;
	}

	function animate(node: Element, keyframes: Keyframe[], token: '--dur-fast' | '--dur-base' | '--dur-slow', fill: FillMode = 'none'): Animation {
		const easing = getComputedStyle(node).getPropertyValue('--ease-out').trim() || 'ease-out';
		return node.animate(keyframes, { duration: timing(token), easing, fill });
	}

	// ---- livelli ---------------------------------------------------------------
	const stack = new LayerStack();
	/** Il registro dei livelli non e' reattivo: questo dice quando rileggerlo. */
	let revision = $state(0);
	const slots = $derived.by(() => {
		void revision;
		return stack.slots();
	});
	const loaded = $derived.by(() => {
		void revision;
		return stack.loaded;
	});
	const canvasKey = `design-canvas-${++nextCanvasInstance}`;
	const inTauri = isTauri();
	let urls = $state<Record<number, string>>({});
	const frameEls = $state<Record<number, HTMLIFrameElement | null>>({});
	const known = new Set<number>();
	const failed = new Set<number>();
	const fallbacks = new Map<number, ReturnType<typeof setTimeout>>();
	const settling = new Map<string, { id: number; timer: ReturnType<typeof setTimeout> }>();
	let endSpan: ((outcome?: string) => void) | null = null;
	let destroyed = false;

	// Il documento di una tavola si genera una volta per documento: la versione
	// preparata in anticipo non lo rifa' quando viene mostrata.
	const generated = new WeakMap<PaperDocument, Map<string, { meta: BoardMeta | undefined; board: BoardSource }>>();

	function boardSource(source: PaperDocument, frame: FrameBox, data: BoardMeta | undefined): BoardSource {
		let byFrame = generated.get(source);
		if (!byFrame) generated.set(source, (byFrame = new Map()));
		const found = byFrame.get(frame.id);
		if (found && found.meta === data) return found.board;
		// Una tavola con un Embed annidato deve poter eseguire lo script del
		// prototipo, come nello snapshot; resta comunque isolata (niente
		// allow-same-origin).
		const board = { frameId: frame.id, html: frameSource(source, frame.id, data), width: frame.width, height: frame.height, interactive: containsEmbed(source, frame.id) };
		byFrame.set(frame.id, { meta: data, board });
		return board;
	}

	const unpublish = (id: number) => void invoke('lab_preview_unpublish', { key: `${canvasKey}:${id}` }).catch(() => {});

	function armFallback(id: number) {
		fallbacks.set(id, setTimeout(() => layerReady(id), LOAD_FALLBACK_MS));
	}

	async function publish(layer: Layer): Promise<void> {
		// Solo sviluppo nel browser (pagina /design-prova): senza Tauri il server
		// di anteprima non c'e' e la tavola resta un srcdoc.
		if (!inTauri) return armFallback(layer.id);
		const title = rememberedCells.get(layer.frameId)?.name ?? layer.frameId;
		try {
			const served = await ensurePreviewVendorPublished();
			const prepared = preparePrototype(title, layer.html);
			let compiledJs: string | null = null;
			if (prepared.kind === 'component' && served) {
				const precompiled = await precompilePrototype(prepared.cleanedCode);
				compiledJs = precompiled.ok ? precompiled.code : null;
			}
			const html = renderPreparedPrototype(prepared, title, { compiledJs, legacy: !served });
			const { url } = await invoke<{ url: string }>('studio_preview_publish', { key: `${canvasKey}:${layer.id}`, html, legacy: !served });
			if (destroyed || !known.has(layer.id)) return unpublish(layer.id);
			urls[layer.id] = url;
			armFallback(layer.id);
		} catch (error) {
			// Al prossimo aggiornamento si riprova.
			failed.add(layer.id);
			console.error('[DesignCanvas] pubblicazione della tavola fallita:', error);
		}
	}

	function release(id: number) {
		known.delete(id);
		failed.delete(id);
		clearTimeout(fallbacks.get(id));
		fallbacks.delete(id);
		if (urls[id] !== undefined) {
			delete urls[id];
			unpublish(id);
		}
	}

	function layerReady(id: number) {
		clearTimeout(fallbacks.get(id));
		fallbacks.delete(id);
		stack.ready(id);
		commit();
	}

	/** Allinea pubblicazioni, dissolvenze, opzioni e schermo al registro. */
	function commit() {
		const alive = new Set(stack.layers.map((l) => l.id));
		for (const id of known) if (!alive.has(id)) release(id);
		for (const layer of stack.layers) {
			if (known.has(layer.id)) continue;
			known.add(layer.id);
			void publish(layer);
		}
		const incoming = new Map(stack.incoming().map((entry) => [entry.frameId, entry.id]));
		for (const [frameId, entry] of settling) {
			if (incoming.get(frameId) === entry.id) continue;
			clearTimeout(entry.timer);
			settling.delete(frameId);
		}
		for (const [frameId, id] of incoming) {
			if (settling.has(frameId)) continue;
			const timer = setTimeout(() => {
				settling.delete(frameId);
				stack.settle(frameId, id);
				commit();
			}, timing('--dur-base'));
			settling.set(frameId, { id, timer });
		}
		syncValues();
		if (endSpan && stack.loaded) {
			endSpan(`${grid.cells.length} boards`);
			endSpan = null;
		}
		revision++;
	}

	let shownInitial: Record<string, OptionValues> | null = null;

	function sync(key: string) {
		const boards = grid.cells.map((cell) => boardSource(doc, cell, meta[cell.id]));
		const switched = key !== stack.key;
		if (switched) {
			endSpan?.('superseded');
			endSpan = perfSpan('design', 'version to boards ready');
		}
		for (const id of failed) known.delete(id);
		failed.clear();
		stack.show(key, boards, !motionReduced());
		const restate = switched || initialValues !== shownInitial;
		shownInitial = initialValues;
		if (restate) sent.clear();
		commit();
		if (restate) for (const frame of frames) reportValues(frame.id);
	}

	$effect(() => {
		const key = versionKey;
		void doc;
		void meta;
		void initialValues;
		untrack(() => {
			sync(key);
			void tick().then(glide);
		});
	});

	/** Un giro di inattivita' del browser; WebKit non espone requestIdleCallback. */
	function whenIdle(work: () => void): () => void {
		if (typeof window.requestIdleCallback === 'function') {
			const handle = window.requestIdleCallback(work, { timeout: 1000 });
			return () => window.cancelIdleCallback(handle);
		}
		const handle = setTimeout(work, 50);
		return () => clearTimeout(handle);
	}

	// Le versioni vicine si preparano dopo quella davanti, una tavola per volta.
	$effect(() => {
		const list = preload;
		const free = loaded;
		return untrack(() => {
			stack.keepPreloads(list.map((entry) => entry.key));
			commit();
			if (!free) return;
			const todo = list.flatMap((entry) => (stack.kept(entry.key) ? [] : pageFrames(entry.doc).map((frame) => ({ entry, frame }))));
			let cancel: (() => void) | null = null;
			const step = () => {
				const job = todo.shift();
				if (!job) return;
				stack.preload(job.entry.key, boardSource(job.entry.doc, job.frame, job.entry.meta?.[job.frame.id]));
				commit();
				if (todo.length) cancel = whenIdle(step);
			};
			if (todo.length) cancel = whenIdle(step);
			return () => cancel?.();
		});
	});

	onDestroy(() => {
		destroyed = true;
		for (const id of known) release(id);
		for (const entry of settling.values()) clearTimeout(entry.timer);
		clearTimeout(flashTimer);
		cancelAnimationFrame(panFrame);
	});

	// ---- opzioni del prototipo (SD-019) ---------------------------------------
	/** Ultime scelte viste, per versione e tavola. */
	const memory = new Map<string, Record<string, OptionValues>>();
	/** A quale livello, e per quale versione, sono state mandate le scelte. */
	const sent = new Map<string, { key: string; id: number; options: BoardOption[] }>();

	function desired(boardId: string, options: BoardOption[]): OptionValues {
		return acceptedValues(options, memory.get(stack.key!)?.[boardId] ?? initialValues[boardId]);
	}

	function reportValues(boardId: string) {
		const options = meta[boardId]?.options;
		if (options?.length) onValues?.(boardId, desired(boardId, options));
	}

	function post(id: number, values: OptionValues) {
		// Origine opaca: `*` e' l'unico bersaglio possibile, e il messaggio porta solo le opzioni.
		frameEls[id]?.contentWindow?.postMessage({ type: OPTIONS_SET_MESSAGE, values }, '*');
	}

	function syncValues() {
		for (const frame of frames) {
			const options = meta[frame.id]?.options;
			const layer = stack.visible(frame.id);
			if (!options?.length || !layer || layer !== stack.target(frame.id)) continue;
			const last = sent.get(frame.id);
			if (last?.id === layer.id && last.key === stack.key) continue;
			sent.set(frame.id, { key: stack.key!, id: layer.id, options });
			post(layer.id, desired(frame.id, options));
		}
	}

	function onMessage(event: MessageEvent) {
		if (event.data?.type !== OPTIONS_MESSAGE) return;
		const layer = stack.layers.find((l) => frameEls[l.id]?.contentWindow === event.source);
		// Solo il livello a video parla per la tavola: quelli tenuti vivi no.
		if (!layer || stack.visible(layer.frameId) !== layer) return;
		const entry = sent.get(layer.frameId);
		if (entry?.id !== layer.id) return;
		if (event.data.ready === true) {
			if (entry.key === stack.key) post(layer.id, desired(layer.frameId, entry.options));
			return;
		}
		// Mentre la versione nuova carica, la vecchia a video ricorda per se'.
		const values = acceptedValues(entry.options, event.data.values);
		memory.set(entry.key, { ...memory.get(entry.key), [layer.frameId]: values });
		if (entry.key === stack.key) onValues?.(layer.frameId, values);
	}

	/** Ricarica la tavola dallo stato iniziale della versione (SD-026). */
	export function restart(boardId: string) {
		if (stack.key === null) return;
		delete memory.get(stack.key)?.[boardId];
		sent.delete(boardId);
		stack.restart(boardId, !motionReduced());
		commit();
		reportValues(boardId);
	}

	// ---- movimento delle tavole ------------------------------------------------
	const slotEl = (id: string) => world?.querySelector<HTMLElement>(`[data-frame="${CSS.escape(id)}"]`) ?? null;
	const presentSlots = () => [...(world?.querySelectorAll<HTMLElement>('.slot:not(.gone)') ?? [])];

	/** Tavola disposta in lettura: segue `openId` alla fine della crescita. */
	let laid = $state(untrack(() => openId));
	/** Tavola che sta crescendo o tornando al suo posto. */
	let moving = $state<string | null>(null);

	/** Posizioni prima della versione nuova, per far scivolare chi si sposta. */
	let before: Map<string, { x: number; y: number }> | null = null;

	$effect.pre(() => {
		void versionKey;
		untrack(() => {
			before = laid === null ? new Map(presentSlots().map((el) => [el.dataset.frame!, { x: el.offsetLeft, y: el.offsetTop }])) : null;
		});
	});

	function glide() {
		const old = before;
		before = null;
		if (!old?.size || laid !== null || motionReduced()) return;
		for (const el of presentSlots()) {
			const from = old.get(el.dataset.frame!);
			if (!from) animate(el, [{ opacity: 0 }, { opacity: 1 }], '--dur-base');
			else if (from.x !== el.offsetLeft || from.y !== el.offsetTop) {
				animate(el, [{ transform: `translate(${from.x - el.offsetLeft}px, ${from.y - el.offsetTop}px)` }, { transform: 'none' }], '--dur-base');
			}
		}
	}

	const layoutId = $derived(laid !== null && frames.some((f) => f.id === laid) ? laid : null);
	let lastOpen = untrack(() => openId);
	let finishRunning: (() => void) | null = null;

	function finishMotion() {
		const finish = finishRunning;
		finishRunning = null;
		finish?.();
	}

	/** La trasformazione, nelle coordinate della griglia, che porta la tavola dove sta in lettura. */
	function readingTransform(cell: GridCell, scroll: { x: number; y: number }): string {
		const scale = fitReadScale(cell.width);
		const top = Number.parseFloat(getComputedStyle(viewport!).getPropertyValue('--space-4')) || 0;
		const left = FIT_PADDING + Math.max(0, (width - FIT_PADDING * 2 - cell.width * scale) / 2);
		const x = (left - scroll.x - view.x) / view.zoom - cell.x;
		const y = (top - scroll.y - view.y) / view.zoom - cell.y;
		return `translate(${x}px, ${y}px) scale(${scale / view.zoom})`;
	}

	function grow(id: string, closing: boolean, scroll: { x: number; y: number }) {
		const node = slotEl(id);
		const cell = cells.get(id);
		if (!node || !cell) {
			laid = closing ? null : id;
			moving = null;
			return;
		}
		const away = readingTransform(cell, scroll);
		const fill = closing ? 'none' : 'forwards';
		const main = animate(node, closing ? [{ transform: away }, { transform: 'none' }] : [{ transform: 'none' }, { transform: away }], '--dur-slow', fill);
		const others = presentSlots()
			.filter((el) => el !== node)
			.map((el) => animate(el, closing ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], '--dur-slow', fill));
		const stop = () => {
			main.cancel();
			for (const other of others) other.cancel();
		};
		finishRunning = () => {
			moving = null;
			if (closing) return stop();
			laid = id;
			// Il riempimento si toglie quando la disposizione di lettura e' a video.
			void tick().then(() => {
				stop();
				viewport?.scrollTo(0, 0);
			});
		};
		main.onfinish = finishMotion;
	}

	function changeBoard(from: string | null, next: string | null) {
		finishMotion();
		settleView();
		const scroll = { x: viewport?.scrollLeft ?? 0, y: viewport?.scrollTop ?? 0 };
		const still = motionReduced() || !width;
		const growing = !still && (from === null) !== (next === null);
		moving = growing ? (next ?? from) : null;
		// Aprendo, la disposizione resta a griglia finche' la tavola non e' cresciuta.
		if (!(growing && from === null)) laid = next;
		void tick().then(() => {
			if (openId !== next) return;
			if (!(growing && from === null)) viewport?.scrollTo(0, 0);
			if (growing) grow((next ?? from)!, next === null, next === null ? scroll : { x: 0, y: 0 });
			else if (!still && next !== null) {
				const node = slotEl(next);
				if (node) animate(node, [{ opacity: 0 }, { opacity: 1 }], '--dur-fast');
			}
		});
	}

	$effect.pre(() => {
		const next = openId;
		untrack(() => {
			if (next === lastOpen) return;
			const from = lastOpen;
			lastOpen = next;
			changeBoard(from, next);
		});
	});

	// ---- griglia ---------------------------------------------------------------
	let viewAnimation: Animation | null = null;
	let queued: View | null = null;
	let panFrame = 0;

	const viewTransform = (v: View) => `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;

	/** La vista a schermo, anche a meta' di un'animazione. */
	function currentView(): View {
		if (!viewAnimation || viewAnimation.playState === 'finished' || !world) return queued ?? view;
		const matrix = new DOMMatrixReadOnly(getComputedStyle(world).transform);
		return { zoom: matrix.a, x: matrix.e, y: matrix.f };
	}

	/** Ferma l'animazione dove si trova: da li' rotella e trascinamento sono diretti. */
	function settleView() {
		view = currentView();
		queued = null;
		viewAnimation?.cancel();
		viewAnimation = null;
	}

	function setView(next: View, smooth: boolean) {
		const from = smooth && !motionReduced() ? currentView() : null;
		viewAnimation?.cancel();
		viewAnimation = null;
		queued = null;
		view = next;
		if (from && world) viewAnimation = animate(world, [{ transform: viewTransform(from) }, { transform: viewTransform(next) }], '--dur-base');
	}

	/** Spostamenti e zoom diretti: un solo aggiornamento per fotogramma. */
	function direct(update: (v: View) => View) {
		finishMotion();
		if (viewAnimation) settleView();
		autoFit = false;
		queued = update(queued ?? view);
		panFrame ||= requestAnimationFrame(() => {
			panFrame = 0;
			if (queued) view = queued;
			queued = null;
		});
	}

	function applyFit(smooth: boolean) {
		if (!width || !height || !grid.width) return;
		autoFit = true;
		const scale = Math.min(1, Math.max(MIN_ZOOM, Math.min((width - FIT_PADDING * 2) / grid.width, (height - FIT_PADDING * 2 - LABEL_SPACE) / grid.height)));
		setView({ zoom: scale, x: (width - grid.width * scale) / 2, y: Math.max(FIT_PADDING + LABEL_SPACE, (height - grid.height * scale) / 2) }, smooth);
	}

	function zoomed(v: View, factor: number, cx: number, cy: number): View {
		const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
		return { zoom: target, x: cx - (cx - v.x) * (target / v.zoom), y: cy - (cy - v.y) * (target / v.zoom) };
	}

	const readZoom = (factor: number) => Math.min(MAX_ZOOM, Math.max(0.1, readScale * factor));

	/** Cambia la scala in lettura facendo crescere la tavola dalla misura di prima. */
	async function resizeReading(next: number | null) {
		finishMotion();
		const node = openId === null || motionReduced() ? null : slotEl(openId);
		const from = node?.getBoundingClientRect();
		zoom = next;
		if (!node || !from) return;
		await tick();
		const to = node.getBoundingClientRect();
		if (to.width) animate(node, [{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})` }, { transform: 'none' }], '--dur-base');
	}

	/** In griglia inquadra tutto; in lettura torna alla larghezza adattata. */
	export function fit() {
		if (reading) void resizeReading(null);
		else {
			finishMotion();
			applyFit(true);
		}
	}

	/** Zoom della vista corrente dai comandi della barra. */
	export function zoomBy(factor: number) {
		if (reading) return void resizeReading(readZoom(factor));
		finishMotion();
		autoFit = false;
		setView(zoomed(queued ?? view, factor, width / 2, height / 2), true);
	}

	export function scale(): number {
		return reading ? readScale : view.zoom;
	}

	let fittedKey: string | null = null;

	$effect(() => {
		void grid;
		const key = versionKey;
		if (!width || !height || reading) return;
		untrack(() => {
			// Solo una versione nuova si inquadra con dolcezza; il ridimensionamento segue subito.
			if (autoFit) applyFit(fittedKey !== null && key !== fittedKey);
			fittedKey = key;
		});
	});

	function onWheel(event: WheelEvent) {
		if (event.ctrlKey || event.metaKey) {
			event.preventDefault();
			const factor = Math.exp(-event.deltaY * 0.01);
			if (reading) {
				finishMotion();
				zoom = readZoom(factor);
				return;
			}
			const rect = viewport!.getBoundingClientRect();
			direct((v) => zoomed(v, factor, event.clientX - rect.left, event.clientY - rect.top));
		} else if (reading) {
			finishMotion();
		} else {
			event.preventDefault();
			direct((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
		}
	}

	let last: { x: number; y: number } | null = null;

	function onPointerDown(event: PointerEvent) {
		if (reading) return;
		// Solo lo sfondo (o il tasto centrale ovunque) sposta la vista.
		const onBackground = event.target === viewport || (event.target as HTMLElement).dataset.world !== undefined;
		if (!(onBackground && event.button === 0) && event.button !== 1) return;
		finishMotion();
		settleView();
		panning = true;
		last = { x: event.clientX, y: event.clientY };
		viewport?.setPointerCapture(event.pointerId);
	}

	function onPointerMove(event: PointerEvent) {
		if (!panning || !last) return;
		const dx = event.clientX - last.x;
		const dy = event.clientY - last.y;
		direct((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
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

	// ---- segnalazione delle tavole cambiate (SD-028) ---------------------------
	let flashing = $state.raw<{ token: number; ids: string[] } | null>(null);
	let flashed = untrack(() => flash?.token);
	let flashTimer: ReturnType<typeof setTimeout> | undefined;

	$effect(() => {
		const next = flash;
		if (!next || next.token === flashed) return;
		flashed = next.token;
		untrack(() => {
			clearTimeout(flashTimer);
			flashing = next;
			flashTimer = setTimeout(() => (flashing = null), timing('--dur-flash'));
		});
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={viewport}
	bind:clientWidth={width}
	bind:clientHeight={height}
	class="viewport"
	class:panning
	class:reading={layoutId !== null}
	role="group"
	aria-label={label ?? m.design_canvas_label()}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerUp}
>
	<div
		bind:this={world}
		class="world"
		data-world
		style:transform={layoutId !== null ? 'none' : viewTransform(view)}
		style:--zoom={layoutId !== null ? 1 : view.zoom}
	>
		{#each slots as slot (slot.frameId)}
			{@const cell = cells.get(slot.frameId)}
			{@const interactive = interactiveFrames.has(slot.frameId)}
			{@const open = layoutId === slot.frameId}
			<div
				class="slot"
				data-frame={slot.frameId}
				class:away={layoutId !== null && !open}
				class:gone={!slot.present}
				class:moving={moving === slot.frameId}
				style:left={open ? null : `${cell?.x ?? 0}px`}
				style:top={open ? null : `${cell?.y ?? 0}px`}
				style:width="{(cell?.width ?? 0) * (open ? readScale : 1)}px"
				style:height="{(cell?.height ?? 0) * (open ? readScale : 1)}px"
			>
				{#if layoutId === null && cell}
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
				{#each slot.layers as { layer, role } (layer.id)}
					{#if !inTauri || urls[layer.id]}
						<iframe
							bind:this={frameEls[layer.id]}
							class={role}
							title={cell?.name}
							src={inTauri ? urls[layer.id] : undefined}
							srcdoc={inTauri ? undefined : layer.html}
							sandbox={layer.interactive ? 'allow-scripts' : ''}
							inert={!(open && layer.interactive && (role === 'shown' || role === 'incoming'))}
							onload={() => layerReady(layer.id)}
							style:width="{layer.width}px"
							style:height="{layer.height}px"
							style:transform={open ? `scale(${readScale})` : 'none'}
						></iframe>
					{/if}
				{/each}
				{#if openId === null && slot.present && cell}
					<button
						type="button"
						class="hit"
						aria-label={interactive ? m.design_open_live({ name: cell.name }) : m.design_open_still({ name: cell.name })}
						onclick={() => (openId = cell.id)}
					></button>
				{/if}
				{#if flashing?.ids.includes(slot.frameId)}
					{#key flashing.token}<span class="flash" aria-hidden="true"></span>{/key}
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
		/* I livelli si ordinano dentro la tavola, senza uscirne. */
		isolation: isolate;
		transform-origin: 0 0;
	}

	.slot.moving {
		z-index: 1;
	}

	.slot.moving .frame-label {
		visibility: hidden;
	}

	/* Tavola tolta: esce in dissolvenza, i suoi livelli restano vivi. */
	.slot.gone {
		visibility: hidden;
		opacity: 0;
		pointer-events: none;
		transition:
			opacity var(--dur-base) var(--ease-out),
			visibility 0s linear var(--dur-base);
	}

	.reading .slot {
		position: relative;
		margin-inline: auto;
		flex: none;
		/* Un livello tenuto vivo piu' alto non allunga lo scorrimento. */
		overflow: clip;
	}

	/* `display: none` nasconde l'iframe senza scaricarlo: la prova resta com'era. */
	.slot.away {
		display: none;
	}

	.slot iframe {
		position: absolute;
		left: 0;
		top: 0;
		z-index: 1;
		display: block;
		border: 0;
		background: transparent;
		transform-origin: 0 0;
	}

	.slot iframe.hidden {
		visibility: hidden;
		pointer-events: none;
	}

	/* Disegnato ma trasparente: il vecchio resta a video finche' non e' pronto. */
	.slot iframe.loading {
		opacity: 0;
		pointer-events: none;
	}

	.slot iframe.outgoing {
		pointer-events: none;
	}

	.slot iframe.incoming {
		z-index: 2;
		animation: layer-in var(--dur-base) var(--ease-out) both;
	}

	@keyframes layer-in {
		from {
			opacity: 0;
		}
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
		z-index: 3;
		padding: 0;
		border: 0;
		background: transparent;
		outline: calc(1px / var(--zoom)) solid transparent;
		cursor: pointer;
		transition:
			outline-color var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out);
	}

	.hit:hover {
		outline-color: var(--line-strong);
	}

	.hit:active {
		background: color-mix(in srgb, var(--ink) 8%, transparent);
		outline-color: var(--focus);
	}

	.hit:focus-visible {
		outline: calc(2px / var(--zoom)) solid var(--focus);
	}

	/* Con il movimento ridotto il bordo resta fisso per la stessa durata. */
	.flash {
		position: absolute;
		inset: 0;
		z-index: 4;
		outline: calc(3px / var(--zoom, 1)) solid var(--brand-ink);
		pointer-events: none;
		animation: board-flash var(--dur-flash) var(--ease-out) both;
	}

	@keyframes board-flash {
		from,
		to {
			opacity: 0;
		}
		25%,
		60% {
			opacity: 1;
		}
	}
</style>
