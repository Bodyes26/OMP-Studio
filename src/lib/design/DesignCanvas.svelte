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

  Costruzione a vista (SD-031, F26): le parti ancora vuote sono pietra, misurate
  dentro il loro iframe; la tavola che l'agente sta scrivendo ha un iframe suo
  dove gira solo lo script di Studio. Si scava solo cio' che c'e' davvero.

  Griglia: rotella sposta, Ctrl/Cmd + rotella (o pizzico) zooma, clic apre.
  Lettura: il prototipo riceve subito puntatore e tastiera; la tavola scorre
  come una pagina. In entrambe si trascina con Spazio o col tasto centrale
  (SD-043…SD-047); cio' che arriva al prototipo torna qui da navigation.ts.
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
	import CharWave from '#lib/ui/CharWave.svelte';
	import { containsEmbed, frameSource, pageFrames, type FrameBox } from './document.ts';
	import { acceptedValues, KEY_MESSAGE, OPTIONS_MESSAGE, OPTIONS_SET_MESSAGE, PARTS_MESSAGE, STREAM_BOTTOM_MESSAGE, STREAM_MESSAGE, streamDocument, type BoardKey, type BoardMeta, type BoardOption, type BoardsMeta, type OptionValues } from './boards.ts';
	import { measureState, stoneRegions, streamContent, type StoneRegion, type StreamBoard } from './construction.ts';
	import Excavation from './Excavation.svelte';
	import type { Rect } from './excavation.ts';
	import { listParts, type Part } from './parts.ts';
	import { LayerStack, type BoardSource, type Layer } from './layers.ts';
	import { gridLayout, type GridCell } from './layout.ts';
	import { gridAreas, keepInView, NAV_MESSAGE, wheelFactor, type View, type ZoomCommand } from './navigation.ts';

	let {
		doc,
		versionKey,
		meta = {},
		openId = $bindable(null),
		zoom = $bindable(null),
		initialValues = {},
		changed = null,
		construction = null,
		streams = [],
		labels = {},
		paused = false,
		onStreamVisible,
		preload = [],
		flash = null,
		label,
		onValues,
		onKey,
		onBack,
		grab = false,
		onGrab,
		onPan,
		onCommand,
		onScroll
	}: {
		doc: PaperDocument;
		/** Hash del commit della versione mostrata. */
		versionKey: string;
		meta?: BoardsMeta;
		/** Tavola aperta in lettura; null: la griglia. */
		openId?: string | null;
		/**
		 * Scala della lettura; null: adattata alla larghezza, mai oltre il 100%.
		 * `fit`: chiesta dall'utente, riempie lo spazio anche ingrandendo.
		 */
		zoom?: number | 'fit' | null;
		/** Scelte salvate con la versione, per tavola. */
		initialValues?: Record<string, OptionValues>;
		/**
		 * La versione mostrata puo' avere pietra. `live`: il turno e' in corso
		 * (finito, si scava tutto). `names`: le tavole del turno, null se tutte o
		 * non ancora note. Null: versione vecchia o confronto, mai pietra.
		 */
		construction?: { live: boolean; names: ReadonlySet<string> | null } | null;
		/** Tavole che stanno arrivando dall'agente. */
		streams?: readonly StreamBoard[];
		/** Stato di lavorazione scritto accanto al nome, per tavola. */
		labels?: Record<string, { kind: 'working' | 'incomplete'; text: string }>;
		/** Scheda nascosta: la scrittura non si aggiorna. */
		paused?: boolean;
		/** La tavola in scrittura ha qualcosa da vedere. */
		onStreamVisible?: (key: string) => void;
		/** Cosa e' cambiato in questa versione, per nome della tavola. */
		changed?: BoardChanges | null;
		/** Versioni vicine da preparare di nascosto. */
		preload?: ReadonlyArray<{ key: string; doc: PaperDocument; meta?: BoardsMeta }>;
		/** A ogni `token` nuovo il bordo di queste tavole si accende un momento. */
		flash?: { token: number; ids: string[] } | null;
		label?: string;
		/** Stato delle opzioni di una tavola, a ogni cambiamento. */
		onValues?: (boardId: string, values: OptionValues) => void;
		/** Tasto fra tavole premuto dentro il prototipo aperto. */
		onKey?: (key: BoardKey) => void;
		/** Doppio clic sullo sfondo con una tavola aperta. */
		onBack?: () => void;
		/** Barra spaziatrice premuta: il puntatore trascina ovunque. */
		grab?: boolean;
		/** Barra spaziatrice premuta o lasciata dentro il prototipo. */
		onGrab?: (held: boolean) => void;
		/** Un trascinamento ha spostato la vista. */
		onPan?: () => void;
		/** Tasto di zoom premuto dentro il prototipo. */
		onCommand?: (command: ZoomCommand) => void;
		/** La tavola aperta e' scorsa. */
		onScroll?: () => void;
	} = $props();

	const MIN_ZOOM = 0.03;
	const MAX_ZOOM = 4;
	const FIT_PADDING = 32;
	/** Altezza a schermo del nome sopra la tavola. */
	const LABEL_SPACE = 28;
	/** Oltre, una tavola che non risponde si mostra comunque. */
	const LOAD_FALLBACK_MS = 1500;
	/** PERF: la tavola in scrittura si ridisegna al massimo cinque volte al secondo. */
	const STREAM_INTERVAL_MS = 200;

	let viewport = $state<HTMLDivElement | null>(null);
	let world = $state<HTMLDivElement | null>(null);
	let width = $state(0);
	let height = $state(0);
	let view = $state.raw<View>({ zoom: 1, x: 0, y: 0 });
	let panning = $state(false);
	/** Vero finche' l'utente non sposta o ingrandisce: la griglia segue lo spazio. */
	let autoFit = $state(true);
	/** «Adatta» chiesto dall'utente: la griglia riempie lo spazio anche oltre il 100%. */
	let fill = false;

	const frames = $derived(pageFrames(doc));
	// ---- costruzione a vista ---------------------------------------------------
	/** Una chiamata in scrittura su una tavola, dalla prima misura allo scavo finito. */
	interface Build {
		key: string;
		/** Null finche' la tavola nuova non e' salvata. */
		frameId: string | null;
		name: string;
		width: number;
		height: number;
		/** Null dopo il passaggio al livello salvato: resta la pietra da scavare. */
		stream: StreamBoard | null;
		/** Il documento che la tavola aveva quando e' cominciata la scrittura. */
		base: string | undefined;
		/** La versione salvata e' arrivata. */
		handing: boolean;
		/** Fondo di cio' che si vede, in pixel di tavola: guida il fronte. */
		bottom: number;
		/** Indirizzo (app) o documento (browser) dell'iframe di scrittura. */
		source: { src?: string; srcdoc?: string };
		publication: string;
		ready: boolean;
		onScreen: boolean;
		sent: string;
		sentAt: number;
		timer: ReturnType<typeof setTimeout> | undefined;
	}
	const builds = new Map<string, Build>();
	/** Chiamate gia' scavate: se la superficie le tiene ancora, non tornano pietra. */
	const finished = new Set<string>();
	/** Parti che sono pietra, per tavola; `gone` quando la tela si e' potuta togliere. */
	const stones = new Map<string, { regions: StoneRegion[]; gone: boolean }>();
	const partRects = new Map<number, Map<string, Rect>>();
	const layerParts = new Map<number, Part[]>();
	/** La tavola nuova salvata tiene il posto di quella in scrittura: stesso nodo, nessun iframe spostato. */
	const alias = new Map<string, string>();
	/** Ordine dei posti nel DOM: si aggiunge soltanto. */
	const order: string[] = [];
	const streamEls: Record<string, HTMLIFrameElement | null> = {};
	const digs: Record<string, ReturnType<typeof Excavation> | null> = {};
	/** Cresce quando cambiano le tavole in scrittura: la griglia le dispone. */
	let buildRevision = $state(0);

	const laidFrames = $derived.by(() => {
		void buildRevision;
		const sized = frames.map((frame) => {
			const build = [...builds.values()].find((b) => b.frameId === frame.id && b.stream);
			return build ? { ...frame, width: build.width, height: build.height } : frame;
		});
		const fresh = [...builds.values()]
			.filter((b) => b.frameId === null)
			.map((b): FrameBox => ({ id: b.key, name: b.name, component: 'Embed', x: 0, y: 0, width: b.width, height: b.height }));
		return [...sized, ...fresh];
	});
	const grid = $derived(gridLayout(laidFrames, meta, width > 0 && height > 0 ? width / height : 1.4));
	const areas = $derived(gridAreas(grid));
	const reading = $derived(openId === null ? null : (laidFrames.find((f) => f.id === openId) ?? null));
	/** Margine sopra e sotto la tavola aperta: `--space-4` nel CSS. */
	let readPadding = $state(0);
	$effect(() => {
		if (viewport) readPadding = Number.parseFloat(getComputedStyle(viewport).getPropertyValue('--space-4')) || 0;
	});

	function scaleFor(board: { width: number; height: number }): number {
		if (typeof zoom === 'number') return zoom;
		const across = (width - FIT_PADDING * 2) / board.width;
		if (zoom === null || across < 1) return Math.min(1, Math.max(0.1, across));
		// In larghezza ci sta gia': «Adatta» la mostra intera, grande quanto si puo'.
		return Math.min(MAX_ZOOM, Math.max(0.1, Math.min(across, (height - readPadding * 2) / board.height)));
	}
	const readScale = $derived(reading ? scaleFor(reading) : 1);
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
		const found = new Map(stack.slots().map((slot) => [alias.get(slot.frameId) ?? slot.frameId, { ...slot, temp: false }]));
		for (const build of builds.values()) {
			if (build.frameId === null) found.set(build.key, { frameId: build.key, present: true, layers: [], temp: true });
		}
		for (const key of found.keys()) if (!order.includes(key)) order.push(key);
		return order.flatMap((key) => {
			const slot = found.get(key);
			if (!slot) return [];
			const build = [...builds.values()].find((b) => (b.frameId ?? b.key) === slot.frameId);
			const stone = stones.get(slot.frameId);
			// Copie: il registro non e' reattivo, i posti si.
			return [{ ...slot, key, build: build ? { ...build } : null, stone: stone && !stone.gone ? stone.regions : null }];
		});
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
		const board = { frameId: frame.id, html: frameSource(source, frame.id, data, undefined, true), width: frame.width, height: frame.height, interactive: containsEmbed(source, frame.id) };
		byFrame.set(frame.id, { meta: data, board });
		return board;
	}

	const unpublish = (id: number | string) => void invoke('lab_preview_unpublish', { key: `${canvasKey}:${id}` }).catch(() => {});

	function armFallback(id: number) {
		fallbacks.set(id, setTimeout(() => layerReady(id, true), LOAD_FALLBACK_MS));
	}

	function partsOf(layer: Layer): Part[] {
		let parts = layerParts.get(layer.id);
		if (!parts) layerParts.set(layer.id, (parts = layer.interactive ? listParts(layer.html) : []));
		return parts;
	}

	/** La pietra deve arrivare insieme al livello nuovo: servono prima le misure. */
	const measured = (layer: Layer) => measureState(partsOf(layer), partRects.has(layer.id), expired.has(layer.id));
	/** Livelli le cui misure non sono arrivate in tempo: la loro pietra non si disegna. */
	const expired = new Set<number>();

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
		partRects.delete(id);
		layerParts.delete(id);
		expired.delete(id);
		loadedEls.delete(id);
		clearTimeout(fallbacks.get(id));
		fallbacks.delete(id);
		if (urls[id] !== undefined) {
			delete urls[id];
			unpublish(id);
		}
	}

	/** Livelli gia' caricati che aspettano le misure delle parti. */
	const loadedEls = new Set<number>();

	function layerReady(id: number, forced = false) {
		const layer = stack.layers.find((l) => l.id === id);
		if (!forced && construction?.live && layer && measured(layer) === 'wait') return void loadedEls.add(id);
		if (forced) expired.add(id);
		loadedEls.delete(id);
		clearTimeout(fallbacks.get(id));
		fallbacks.delete(id);
		stack.ready(id);
		commit();
	}

	const unseen = (frameId: string) => laid !== null && laid !== frameId;

	/** Le parti vuote della tavola a video, con le misure; finito il turno si scava tutto. */
	function updateStones() {
		if (!construction) return stones.clear();
		for (const frame of frames) {
			const layer = stack.visible(frame.id);
			if (!layer) continue;
			const entry = stones.get(frame.id);
			// Dietro la tavola aperta nessuno scava: a turno finito la pietra va via subito.
			if (!construction.live && (entry?.gone || unseen(frame.id))) {
				stones.delete(frame.id);
				continue;
			}
			if (measured(layer) === 'drop') {
				stones.delete(frame.id);
				continue;
			}
			const eligible = construction.live && (entry !== undefined || construction.names === null || construction.names.has(frame.name));
			const regions = stoneRegions(entry?.regions ?? [], partsOf(layer), partRects.get(layer.id) ?? new Map(), eligible);
			if (regions.length) stones.set(frame.id, { regions, gone: !!entry?.gone && regions.every((region) => region.done) });
		}
		for (const frameId of stones.keys()) if (!frames.some((f) => f.id === frameId)) stones.delete(frameId);
	}

	function stoneDone(frameId: string) {
		const entry = stones.get(frameId);
		if (!entry) return;
		if (construction?.live) entry.gone = true;
		else stones.delete(frameId);
		revision++;
	}

	function releaseStream(build: Build) {
		clearTimeout(build.timer);
		build.stream = null;
		if (build.publication) unpublish(build.publication);
		build.publication = '';
		delete streamEls[build.key];
	}

	function removeBuild(build: Build) {
		releaseStream(build);
		builds.delete(build.key);
		delete digs[build.key];
		buildRevision++;
		revision++;
	}

	function buildDone(key: string) {
		const build = builds.get(key);
		if (!build) return;
		finished.add(key);
		removeBuild(build);
	}

	/** Il livello salvato e' a video: la scrittura gli lascia il posto e si scava il resto. */
	function handOver() {
		for (const build of builds.values()) {
			if (!build.handing || !build.stream || build.frameId === null) continue;
			const layer = stack.visible(build.frameId);
			if (!layer || layer !== stack.target(build.frameId) || stack.role(layer) !== 'shown') continue;
			if (construction?.live && measured(layer) === 'wait') continue;
			// Una tela nascosta non avanza: lo scavo non finirebbe mai.
			if (unseen(build.frameId)) {
				finished.add(build.key);
				removeBuild(build);
				continue;
			}
			releaseStream(build);
			const { key } = build;
			void tick().then(() => digs[key]?.finish());
		}
	}

	async function openStream(build: Build) {
		const html = streamDocument(crypto.randomUUID());
		if (!inTauri) {
			build.source = { srcdoc: html };
			return;
		}
		const publication = `stream:${build.key}`;
		try {
			const served = await ensurePreviewVendorPublished();
			const { url } = await invoke<{ url: string }>('studio_preview_publish', { key: `${canvasKey}:${publication}`, html, legacy: !served });
			if (destroyed || builds.get(build.key) !== build || !build.stream) return unpublish(publication);
			build.publication = publication;
			build.source = { src: url };
			revision++;
		} catch (error) {
			// Senza anteprima resta la pietra ferma: la tavola arriva col salvataggio.
			console.error('[DesignCanvas] anteprima della scrittura non pubblicata:', error);
		}
	}

	/** Manda il testo arrivato, al massimo ogni STREAM_INTERVAL_MS. */
	function scheduleStream(build: Build) {
		if (paused || !build.ready || !build.stream || build.timer !== undefined) return;
		build.timer = setTimeout(() => {
			build.timer = undefined;
			const stream = build.stream;
			if (!stream || paused) return;
			// Con il CSS comune: puo' arrivare dopo le tavole, a testo invariato.
			const html = streamContent(stream);
			if (!html || html === build.sent) return;
			build.sent = html;
			build.sentAt = performance.now();
			streamEls[build.key]?.contentWindow?.postMessage({ type: STREAM_MESSAGE, html }, '*');
		}, Math.max(0, build.sentAt + STREAM_INTERVAL_MS - performance.now()));
	}

	function syncBuilds() {
		if (!construction) {
			for (const build of builds.values()) removeBuild(build);
			stones.clear();
			finished.clear();
			return;
		}
		for (const stream of streams) {
			let build = builds.get(stream.key);
			if (build) {
				if (!build.stream) continue;
				if (build.width !== stream.width || build.height !== stream.height) buildRevision++;
				build.stream = stream;
				build.width = stream.width;
				build.height = stream.height;
				scheduleStream(build);
				continue;
			}
			const stone = stream.frameId === null ? undefined : stones.get(stream.frameId);
			// Le parti gia' costruite non tornano pietra per una riscrittura.
			if (finished.has(stream.key) || (stone && !stone.gone)) continue;
			build = {
				key: stream.key,
				frameId: stream.frameId,
				name: stream.name,
				width: stream.width,
				height: stream.height,
				stream,
				base: stream.frameId === null ? undefined : stack.target(stream.frameId)?.html,
				handing: false,
				bottom: 0,
				source: {},
				publication: '',
				ready: false,
				onScreen: false,
				sent: '',
				sentAt: -STREAM_INTERVAL_MS,
				timer: undefined
			};
			builds.set(build.key, build);
			buildRevision++;
			void openStream(build);
		}
		// Sparita senza salvataggio (interrotta o fallita): via pietra e posto.
		for (const build of builds.values()) {
			if (build.stream && !build.handing && !streams.some((s) => s.key === build.key)) removeBuild(build);
		}
	}

	/** Le tavole nuove appena salvate, riconosciute per nome, prendono il posto di quelle in scrittura. */
	function claimSaved() {
		for (const build of builds.values()) {
			if (build.frameId !== null) continue;
			const frame = frames.find((f) => f.name === build.name && !stack.present(f.id) && ![...builds.values()].some((b) => b.frameId === f.id));
			if (!frame) continue;
			build.frameId = frame.id;
			build.handing = true;
			alias.set(frame.id, build.key);
			buildRevision++;
		}
	}

	/** La tavola in scrittura fuori dallo schermo non tiene un iframe vivo. */
	function watchScreen(node: HTMLElement, key: string) {
		const observer = new IntersectionObserver((entries) => {
			const build = builds.get(key);
			if (!build) return;
			build.onScreen = entries[entries.length - 1]!.isIntersecting;
			if (!build.onScreen) {
				build.ready = false;
				build.sent = '';
			}
			revision++;
		});
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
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
		updateStones();
		handOver();
		if (endSpan && stack.loaded) {
			endSpan(`${grid.cells.length} boards`);
			endSpan = null;
		}
		revision++;
	}

	let shownInitial: Record<string, OptionValues> | null = null;

	function sync(key: string) {
		claimSaved();
		const boards = frames.map((frame) => boardSource(doc, frame, meta[frame.id]));
		const switched = key !== stack.key;
		if (switched) {
			endSpan?.('superseded');
			endSpan = perfSpan('design', 'version to boards ready');
		}
		for (const id of failed) known.delete(id);
		failed.clear();
		stack.show(key, boards, !motionReduced());
		for (const build of builds.values()) {
			if (build.frameId !== null && !build.handing && stack.target(build.frameId)?.html !== build.base) build.handing = true;
		}
		const restate = switched || initialValues !== shownInitial;
		shownInitial = initialValues;
		if (restate) sent.clear();
		commit();
		if (restate) for (const frame of frames) reportValues(frame.id);
	}

	// Prima della versione: chi comincia a scrivere ricorda il documento di adesso.
	$effect(() => {
		void streams;
		void construction;
		untrack(() => {
			syncBuilds();
			// Le misure attese non servono piu' se qui non c'e' pietra.
			for (const id of [...loadedEls]) layerReady(id);
			commit();
			void tick().then(glide);
		});
	});

	$effect(() => {
		if (paused) return;
		untrack(() => {
			for (const build of builds.values()) scheduleStream(build);
		});
	});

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
		for (const build of builds.values()) releaseStream(build);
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

	function onStreamMessage(event: MessageEvent) {
		const build = [...builds.values()].find((b) => b.stream && streamEls[b.key]?.contentWindow === event.source);
		if (!build) return;
		if (event.data.ready === true) {
			build.ready = true;
			build.sent = '';
			scheduleStream(build);
			return;
		}
		const bottom: unknown = event.data.bottom;
		if (typeof bottom !== 'number' || !(bottom > build.bottom)) return;
		if (!build.bottom) onStreamVisible?.(build.key);
		build.bottom = bottom;
		revision++;
	}

	function onPartsMessage(layer: Layer, parts: unknown) {
		if (!Array.isArray(parts)) return;
		const rects = new Map(partRects.get(layer.id));
		for (const part of parts as Array<{ id: string } & Rect>) {
			const { x, y, w, h } = part;
			// Una tavola non disposta misura zero: valgono le misure di prima.
			if (typeof part.id === 'string' && [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) rects.set(part.id, { x, y, w, h });
		}
		partRects.set(layer.id, rects);
		if (loadedEls.has(layer.id)) layerReady(layer.id);
		else commit();
	}

	function onMessage(event: MessageEvent) {
		const type = event.data?.type;
		if (type === STREAM_BOTTOM_MESSAGE) return onStreamMessage(event);
		if (type !== OPTIONS_MESSAGE && type !== KEY_MESSAGE && type !== PARTS_MESSAGE && type !== NAV_MESSAGE) return;
		const layer = stack.layers.find((l) => frameEls[l.id]?.contentWindow === event.source);
		if (!layer) return;
		// Le misure servono anche al livello che sta ancora caricando.
		if (type === PARTS_MESSAGE) return onPartsMessage(layer, event.data.parts);
		// Solo il livello a video parla per la tavola: quelli tenuti vivi no.
		if (stack.visible(layer.frameId) !== layer) return;
		if (type === NAV_MESSAGE) {
			if (!paused && layer.frameId === openId) onNavigation(layer, event.data);
			return;
		}
		if (type === KEY_MESSAGE) {
			// Solo l'utente preme tasti: scheda davanti e fuoco in quell'iframe.
			if (paused || document.activeElement !== frameEls[layer.id]) return;
			const key: unknown = event.data.key;
			if (layer.frameId === openId && (key === 'previous' || key === 'next' || key === 'grid')) onKey?.(key);
			return;
		}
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
		void streams;
		untrack(() => {
			before = laid === null ? new Map(presentSlots().map((el) => [el.dataset.key!, { x: el.offsetLeft, y: el.offsetTop }])) : null;
		});
	});

	function glide() {
		const old = before;
		before = null;
		if (!old?.size || laid !== null || motionReduced()) return;
		for (const el of presentSlots()) {
			const from = old.get(el.dataset.key!);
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
		const scale = scaleFor(cell);
		const top = readPadding;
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
				onScroll?.();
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
		queued = keepInView(update(queued ?? view), areas, width, height);
		panFrame ||= requestAnimationFrame(() => {
			panFrame = 0;
			if (queued) view = queued;
			queued = null;
		});
	}

	function applyFit(smooth: boolean) {
		if (!width || !height || !grid.width) return;
		autoFit = true;
		const scale = Math.min(fill ? MAX_ZOOM : 1, Math.max(MIN_ZOOM, Math.min((width - FIT_PADDING * 2) / grid.width, (height - FIT_PADDING * 2 - LABEL_SPACE) / grid.height)));
		setView({ zoom: scale, x: (width - grid.width * scale) / 2, y: Math.max(FIT_PADDING + LABEL_SPACE, (height - grid.height * scale) / 2) }, smooth);
	}

	function zoomed(v: View, factor: number, cx: number, cy: number): View {
		const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
		return { zoom: target, x: cx - (cx - v.x) * (target / v.zoom), y: cy - (cy - v.y) * (target / v.zoom) };
	}

	const readZoom = (factor: number) => Math.min(MAX_ZOOM, Math.max(0.1, readScale * factor));

	/** Un punto dello schermo e la parte della tavola aperta che ci sta sotto, in frazioni. */
	interface Anchor {
		x: number;
		y: number;
		across: number;
		down: number;
		at: number;
	}
	/** Una serie di eventi sullo stesso punto tiene lo stesso ancoraggio: gli arrotondamenti non si sommano. */
	const ANCHOR_MS = 250;
	let anchor: Anchor | null = null;

	function anchorAt(box: DOMRect, x: number, y: number): Anchor {
		return { x, y, across: (x - box.left) / box.width, down: (y - box.top) / box.height, at: performance.now() };
	}

	/** Scorre finche' la parte ancorata torna sotto il suo punto dello schermo. */
	function holdAnchor(node: HTMLElement, { x, y, across, down }: Anchor) {
		if (!viewport || !node.isConnected) return;
		const box = node.getBoundingClientRect();
		viewport.scrollLeft += box.left + across * box.width - x;
		viewport.scrollTop += box.top + down * box.height - y;
		onScroll?.();
	}

	/** Zoom diretto in lettura, fermo sul puntatore. */
	async function zoomReading(factor: number, x: number, y: number) {
		finishMotion();
		const node = slotEl(openId!);
		if (!node) return;
		// Dal prototipo le coordinate arrivano intere nella sua scala: a schermo ballano di un pixel di tavola.
		const slack = Math.max(1, readScale) + 1;
		if (anchor && Math.abs(anchor.x - x) < slack && Math.abs(anchor.y - y) < slack && performance.now() - anchor.at < ANCHOR_MS) anchor.at = performance.now();
		else anchor = anchorAt(node.getBoundingClientRect(), x, y);
		const held = anchor;
		zoom = readZoom(factor);
		await tick();
		holdAnchor(node, held);
	}

	/** Cambia la scala in lettura facendo crescere la tavola dalla misura di prima, ferma sul centro. */
	async function resizeReading(next: number | 'fit') {
		finishMotion();
		anchor = null;
		const node = slotEl(openId!);
		if (!node || !viewport) return;
		const from = node.getBoundingClientRect();
		const area = viewport.getBoundingClientRect();
		const held = anchorAt(from, area.left + width / 2, area.top + height / 2);
		zoom = next;
		await tick();
		holdAnchor(node, held);
		const to = node.getBoundingClientRect();
		if (to.width && !motionReduced()) animate(node, [{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})` }, { transform: 'none' }], '--dur-base');
	}

	/** Zoom morbido della vista corrente, attorno al centro. */
	function zoomBy(factor: number) {
		if (reading) return void resizeReading(readZoom(factor));
		finishMotion();
		autoFit = false;
		setView(keepInView(zoomed(queued ?? view, factor, width / 2, height / 2), areas, width, height), true);
	}

	/** I comandi di pulsanti e tastiera. */
	export function command(name: ZoomCommand) {
		if (name !== 'toggle') return zoomBy(name === 'in' ? 1.25 : 1 / 1.25);
		if (!atFullSize()) return zoomBy(1 / scale());
		if (reading) return void resizeReading('fit');
		finishMotion();
		fill = true;
		applyFit(true);
	}

	export function scale(): number {
		return reading ? readScale : view.zoom;
	}

	/** Vero al 100%: da qui il comando centrale adatta, altrimenti porta al 100%. */
	export function atFullSize(): boolean {
		return Math.abs(scale() - 1) < 0.005;
	}

	/** L'angolo in alto a sinistra della vista, in pixel della tavola aperta. */
	export function position(): { x: number; y: number } | null {
		return viewport && layoutId !== null ? { x: viewport.scrollLeft / readScale, y: viewport.scrollTop / readScale } : null;
	}

	/** Porta la tavola aperta nel punto di quella affiancata. */
	export function moveTo(point: { x: number; y: number }) {
		if (layoutId !== null) viewport?.scrollTo(point.x * readScale, point.y * readScale);
	}

	let fittedKey: string | null = null;

	$effect(() => {
		const count = grid.cells.length;
		const key = `${versionKey}:${count}`;
		void grid;
		if (!width || !height || reading) return;
		untrack(() => {
			// Solo una versione o una tavola nuova si inquadra con dolcezza; il ridimensionamento segue subito.
			if (autoFit) applyFit(fittedKey !== null && key !== fittedKey);
			else view = keepInView(view, areas, width, height);
			fittedKey = key;
		});
	});

	/** Zoom diretto attorno a un punto della finestra: rotella, pizzico o prototipo. */
	function zoomAt(factor: number, x: number, y: number) {
		if (reading) return void zoomReading(factor, x, y);
		const rect = viewport!.getBoundingClientRect();
		direct((v) => zoomed(v, factor, x - rect.left, y - rect.top));
	}

	let rest = { x: 0, y: 0 };

	/** Trascinamento diretto: sposta la griglia o scorre la tavola aperta. */
	function panBy(dx: number, dy: number) {
		if (reading) {
			finishMotion();
			anchor = null;
			if (!viewport) return;
			// Lo scorrimento si arrotonda: il resto passa al movimento dopo, tranne a fine corsa.
			const left = viewport.scrollLeft - dx + rest.x;
			const top = viewport.scrollTop - dy + rest.y;
			viewport.scrollTo(left, top);
			rest = { x: left - viewport.scrollLeft, y: top - viewport.scrollTop };
			if (Math.abs(rest.x) >= 1) rest.x = 0;
			if (Math.abs(rest.y) >= 1) rest.y = 0;
		} else direct((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
	}

	// WebKit annuncia il pizzico con eventi suoi, non come rotella con Ctrl.
	let pinch = 1;
	function onGestureStart(event: Event) {
		event.preventDefault();
		pinch = 1;
	}
	function onGestureChange(raw: Event) {
		const event = raw as Event & { scale: number; clientX: number; clientY: number };
		event.preventDefault();
		zoomAt(event.scale / pinch, event.clientX, event.clientY);
		pinch = event.scale;
	}

	/** Cio' che il prototipo ha ricevuto al posto della tela. I valori arrivano da codice dell'agente. */
	function onNavigation(layer: Layer, data: Record<string, unknown>) {
		const { zoom: factor, x, y, panX, panY, command: name, grab: held } = data;
		if (typeof held === 'boolean') onGrab?.(held);
		else if (name === 'in' || name === 'out' || name === 'toggle') onCommand?.(name);
		else if (Number.isFinite(panX) && Number.isFinite(panY)) panBy(panX as number, panY as number);
		else if (Number.isFinite(factor) && (factor as number) > 0 && Number.isFinite(x) && Number.isFinite(y)) {
			const box = frameEls[layer.id]!.getBoundingClientRect();
			// La scala disegnata: quella dello stato puo' essere gia' avanti di un evento.
			const drawn = box.width / layer.width;
			zoomAt(factor as number, box.left + (x as number) * drawn, box.top + (y as number) * drawn);
		}
	}

	function onWheel(event: WheelEvent) {
		if (event.ctrlKey || event.metaKey) {
			event.preventDefault();
			zoomAt(wheelFactor(event.deltaY, event.ctrlKey), event.clientX, event.clientY);
		} else if (reading) {
			finishMotion();
			anchor = null;
		} else {
			event.preventDefault();
			direct((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
		}
	}

	let last: { x: number; y: number } | null = null;
	/** Se le ultime due pressioni, in lettura, sono cadute sullo sfondo. */
	let downs = [false, false];

	/** Lo sfondo della tela: non una tavola, ne' la sua barra di scorrimento. */
	function onBackdrop(event: MouseEvent): boolean {
		if (event.target !== viewport) return (event.target as HTMLElement).dataset.world !== undefined;
		return event.offsetX < viewport!.clientWidth && event.offsetY < viewport!.clientHeight;
	}

	// Entrambi i clic sullo sfondo: il doppio clic che apre una tavola dalla
	// griglia non la richiude subito.
	function onDoubleClick() {
		if (reading && downs[0] && downs[1]) onBack?.();
	}

	/** Porta il fuoco sulla tavola della griglia, per esempio quella da cui si esce. */
	export async function focusBoard(id: string) {
		await tick();
		slotEl(id)?.querySelector<HTMLButtonElement>('button.hit')?.focus({ preventScroll: true });
	}

	function onPointerDown(event: PointerEvent) {
		downs = [downs[1]!, reading !== null && event.button === 0 && !grab && onBackdrop(event)];
		// Il tasto centrale e Spazio trascinano ovunque; da solo il sinistro sposta la griglia dallo sfondo.
		if (event.button !== 1 && !(event.button === 0 && (grab || (!reading && onBackdrop(event))))) return;
		finishMotion();
		if (!reading) settleView();
		panning = true;
		last = { x: event.clientX, y: event.clientY };
		viewport?.setPointerCapture(event.pointerId);
	}

	function onPointerMove(event: PointerEvent) {
		if (!panning || !last) return;
		panBy(event.clientX - last.x, event.clientY - last.y);
		last = { x: event.clientX, y: event.clientY };
		onPan?.();
	}

	function onMouseDown(event: MouseEvent) {
		// Niente scorrimento automatico di Windows col tasto centrale; con Spazio il fuoco resta dov'e'.
		if (event.button === 1 || grab) event.preventDefault();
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
		node.addEventListener('gesturestart', onGestureStart);
		node.addEventListener('gesturechange', onGestureChange);
		window.addEventListener('message', onMessage);
		return () => {
			node.removeEventListener('wheel', onWheel);
			node.removeEventListener('gesturestart', onGestureStart);
			node.removeEventListener('gesturechange', onGestureChange);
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
	class:grab
	class:panning
	class:reading={layoutId !== null}
	role="group"
	aria-label={label ?? m.design_canvas_label()}
	onscroll={() => layoutId !== null && onScroll?.()}
	onmousedown={onMouseDown}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerUp}
	ondblclick={onDoubleClick}
>
	<div
		bind:this={world}
		class="world"
		data-world
		style:transform={layoutId !== null ? 'none' : viewTransform(view)}
		style:--zoom={layoutId !== null ? 1 : view.zoom}
	>
		{#each slots as slot (slot.key)}
			{@const cell = cells.get(slot.frameId)}
			{@const interactive = interactiveFrames.has(slot.frameId)}
			{@const open = layoutId === slot.frameId}
			{@const note = labels[slot.frameId] ?? (slot.build ? labels[slot.build.key] : undefined)}
			{@const scale = open ? readScale : view.zoom}
			<div
				class="slot"
				data-frame={slot.frameId}
				data-key={slot.key}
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
						{#if note?.kind === 'working'}
							<span class="tag working"><CharWave cells={5} />{note.text}</span>
						{:else if note}
							<span class="tag incomplete">{note.text}</span>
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
				{#if slot.build && cell}
					{@const build = slot.build}
					<!-- Un'altra chiamata sulla stessa tavola riparte da capo, osservatore compreso. -->
					{#key build.key}
					{#if build.stream}
						<div class="stream" use:watchScreen={build.key}>
							{#if build.onScreen && (build.source.src || build.source.srcdoc)}
								<iframe
									bind:this={streamEls[build.key]}
									class:empty={!build.bottom}
									title={cell.name}
									src={build.source.src}
									srcdoc={build.source.srcdoc}
									sandbox="allow-scripts"
									inert
									style:width="{cell.width}px"
									style:height="{cell.height}px"
									style:transform={open ? `scale(${readScale})` : 'none'}
								></iframe>
							{/if}
						</div>
					{/if}
					<div class="stone">
						<Excavation bind:this={digs[build.key]} width={cell.width} height={cell.height} {scale} front={build.bottom} onDone={() => buildDone(build.key)} />
					</div>
					{/key}
				{/if}
				{#if slot.stone && cell}
					<div class="stone">
						<Excavation width={cell.width} height={cell.height} {scale} regions={slot.stone} onDone={() => stoneDone(slot.frameId)} />
					</div>
				{/if}
				{#if openId === null && slot.present && cell && !slot.temp}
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

	.viewport.reading {
		overflow: auto;
		touch-action: auto;
		cursor: default;
	}

	.viewport.grab {
		cursor: grab;
	}

	.viewport.panning {
		cursor: grabbing;
	}

	/* Mentre si trascina, tavole e prototipi non ricevono il puntatore. */
	.viewport.grab .slot,
	.viewport.panning .slot {
		pointer-events: none;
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

	/* La tavola in scrittura sta sopra quella salvata, la pietra sopra entrambe. */
	.stream {
		position: absolute;
		inset: 0;
		z-index: 3;
		pointer-events: none;
	}

	/* Una pagina senza sfondo e' bianca, come la tavola salvata. */
	.slot .stream iframe {
		background: #fff;
	}

	.slot .stream iframe.empty {
		visibility: hidden;
	}

	.stone {
		position: absolute;
		inset: 0;
		z-index: 4;
		pointer-events: none;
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
		display: inline-flex;
		align-items: center;
		gap: calc(5px / var(--zoom));
		color: var(--warn);
		font-variant-numeric: tabular-nums;
	}

	/* L'onda ha misura fissa: dentro la griglia va riportata a quella dello schermo. */
	.tag.working :global(.wave) {
		height: calc(16px / var(--zoom));
		font-size: calc(11px / var(--zoom));
		line-height: calc(16px / var(--zoom));
	}

	.tag.incomplete {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--ink-muted);
	}

	.hit {
		position: absolute;
		inset: 0;
		z-index: 5;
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
		background: color-mix(in srgb, var(--ink) 8%, transparent);
	}

	/* Con il movimento ridotto il bordo resta fisso per la stessa durata. */
	.flash {
		position: absolute;
		inset: 0;
		z-index: 6;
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
