<script lang="ts">
	// Vista anteprima della corsia Laboratorio prototipi (contratto §8).
	// Montato stabilmente nella colonna centrale, visibilita' alternata via CSS.
	// Governa l'anteprima isolata su server loopback Rust:
	//  - Toolbar con selettore viewport (desktop / tablet 768px / mobile 375px);
	//  - Ricarica e apertura nel browser di sistema;
	//  - «Indica e disegna» (R42): Punta (clic, Maiusc+clic aggiunge) e
	//    Riquadro (trascina un'area) creano note numerate nella coda del composer,
	//    riagganciate dopo ogni ricompilazione; il fotogramma annotato si cattura
	//    dentro l'iframe (inspect/inspector-client.js). Alt+I solo qui;
	//  - Selettore revisioni git con banner sola lettura e ripristino;
	//  - Duplicazione ed esportazione cartella;
	//  - Barra errori di compilazione e runtime con azione "Chiedi di correggere".

	import { onDestroy, tick, untrack } from 'svelte';
	import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { browseParentPath, type BrowseListing } from '#lib/stores/pathBrowser.ts';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';
	import type { AgentSession } from '#lib/agent/session.svelte.ts';
	import { openLabEntry } from '#lib/lanes/laneActions.ts';
	import { previewShortcuts } from '#lib/shortcuts/previewShortcuts.ts';
	import { createLabApi } from './api';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { getOrCreateLabRuntime, type LabLaneRuntime } from './runtime.svelte';
	import { perfMark } from '#lib/perf.ts';
	import { labFrameSrc, shouldLoadLabFrame } from './labFiles';
	import type { LabRevision } from './types';
	import { labVisualNotesFor } from './visualNotesStore.svelte';
	import { labNoteLabel } from './visualNotesLabels';
	import { viewportLabel, type LabNote, type LabRect, type LabTarget } from './visualNotes';
	import {
		IconChevronDown,
		IconChevronRight,
		IconCopy,
		IconDownload,
		IconExternalLink,
		IconRefresh,
		IconSparkles,
		IconWarning,
		IconInspect,
		IconAreaSelect
	} from '#lib/icons.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import PreviewFrameStatus from '#lib/components/PreviewFrameStatus.svelte';
	import StageHost from '#lib/stage/StageHost.svelte';
	import { onStage, stagesAvailable } from '#lib/stage/bridge.ts';
	import type { StageFrameProps } from '#lib/stage/frame.ts';
	import { nextStageLabel } from '#lib/design/stage.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { Lingering, ROW_EXIT_MS } from '#lib/agent/motionState.svelte.ts';
	import { rvLift } from '#lib/agent/motion.ts';
	import { IS_MAC, REVEAL_LABEL } from '#lib/utils/platform.ts';
	import { letterChordLabel } from '#lib/agent/composerShortcuts.ts';
	import { NOTICE_MS, noticeDeck } from '#lib/ui/notices.svelte.ts';

	const INSPECT_SHORTCUT = `${letterChordLabel(IS_MAC)}+I`;

	let {
		projectId,
		laneId,
		prototypeId,
		workspacePath,
		projectPath,
		visible = true,
		session,
		onRunEnd
	} = $props<{
		projectId: string;
		laneId: string;
		prototypeId: string;
		workspacePath: string;
		projectPath: string | null;
		visible: boolean;
		session: AgentSession;
		/** Fine della richiesta: revisione registrata e anteprima aggiornata. */
		onRunEnd?: () => void;
	}>();

	// Il Laboratorio del progetto vive dove vive il progetto (R-MI-06): i
	// comandi del contenuto passano dal backend della tessera, l'ascolto
	// `lab://changed` arriva instradato (S3-link-front-05).
	const backend = useProjectBackend();
	const labApi = createLabApi(backend);

	// Inizializza il runtime della corsia in modo reattivo
	const runtime = $derived(
		getOrCreateLabRuntime({
			projectId,
			laneId,
			prototypeId,
			workspacePath,
			projectPath,
			session,
			api: labApi
		})
	);

	let iframeEl = $state<HTMLIFrameElement | null>(null);
	let viewportMode = $state<'desktop' | 'tablet' | 'mobile'>('desktop');

	// Prima dell'avvio del runtime: la precedenza sul worker vale dal primo giro.
	$effect(() => {
		const current = runtime;
		current.visible = visible;
		return () => {
			current.visible = false;
		};
	});

	// Ogni pubblicazione ricrea l'iframe: finche' il documento nuovo non emette
	// `load` resta vuoto, quindi lo nascondiamo sotto il velo di caricamento.
	let frameLoadedSeq = $state(0);
	let frameUpdatedSeq = $state(0);
	const frameRendering = $derived(!!runtime.url && frameLoadedSeq !== runtime.publishSeq);

	function handleFrameLoad(seq: number): void {
		// Il primo documento di questo pannello e' l'avvio, non un aggiornamento.
		if (frameLoadedSeq !== 0 && seq !== frameLoadedSeq) frameUpdatedSeq += 1;
		frameLoadedSeq = seq;
	}

	// Stesso URL, contenuto nuovo: l'iframe resta lo stesso elemento e cambia
	// solo `src` (PF-P5). La query non cambia cio' che il server serve (la
	// ignora), ma e' una navigazione nuova: niente `location.reload()`, che
	// su un documento di un'altra origine verrebbe rifiutato. Il documento e'
	// `no-store` e nomina il bundle nuovo con hash.
	// Nascosta e ad agente fermo la pubblicazione aspetta il ritorno: resta il
	// documento di prima, col suo stato (PERF-022).
	let frame = $state.raw<{ url: string; seq: number } | null>(null);
	const agentActive = $derived(session.isStreaming || session.agentState === 'working');
	$effect.pre(() => {
		const url = runtime.url;
		const seq = runtime.publishSeq;
		const wanted = visible || runtime.publishedForAgent || agentActive;
		untrack(() => {
			if (!url) frame = null;
			else if (shouldLoadLabFrame(frame, url, wanted)) frame = { url, seq };
		});
	});
	const frameSrc = $derived(frame ? labFrameSrc(frame.url, frame.seq) : '');

	// Dove si puo', il prototipo gira in una WebView sua (PERF-030): un ciclo
	// pesante li' dentro non ferma chat ed editor. Codice, note ed errori
	// restano qui; cambia solo la strada dei messaggi.
	const SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups';
	const stageLabel = nextStageLabel('lab');
	let staged = $state(stagesAvailable());
	let stageHost = $state<ReturnType<typeof StageHost> | null>(null);
	let stageReady = $state(false);
	$effect(() => {
		if (!staged) return;
		const stops = [
			onStage<number>(stageLabel, 'load', (seq) => handleFrameLoad(seq)),
			onStage<unknown>(stageLabel, 'message', (data) => handlePreviewMessage(data))
		];
		return () => stops.forEach((stop) => stop());
	});

	// «Indica e disegna»
	type InspectMode = 'off' | 'point' | 'area';
	const notes = $derived(labVisualNotesFor(session));
	let inspectMode = $state<InspectMode>('off');
	let inspectorReady = $state(false);
	let frameWrapperEl = $state<HTMLDivElement | null>(null);
	let popover = $state<{ id: string; x: number; y: number } | null>(null);
	let popoverInputEl = $state<HTMLTextAreaElement | null>(null);
	const popoverNote = $derived(popover ? (notes.notes.find((n: LabNote) => n.id === popover?.id) ?? null) : null);
	const inspectDisabled = $derived(runtime.isViewingHistorical || !runtime.url);
	const pendingCaptures = new Map<string, (data: CaptureReply | null) => void>();
	let captureTimer: number | null = null;
	let captureSeq = 0;
	// Una cattura superata (nuova richiesta o corsia nascosta) non deve
	// scrivere ne' annullare il fotogramma di quella che ha vinto.
	let captureGeneration = 0;

	function cancelPendingCaptures(): void {
		const resolvers = [...pendingCaptures.values()];
		pendingCaptures.clear();
		for (const resolve of resolvers) resolve(null);
	}

	interface CaptureReply {
		ok: boolean;
		dataUrl?: string;
		width?: number;
		height?: number;
		scale?: number;
		region?: LabRect;
		rects?: Record<string, LabRect[]>;
		warnings?: string[];
		error?: string;
	}

	// Revisioni storiche
	let isRevisionsOpen = $state(false);
	let activeRevMessage = $state('');

	// ---- Esportazione (COM-016) -------------------------------------------
	//
	// La destinazione si propone da sola: l'ultima usata per questo progetto,
	// oppure Download. La cartella proposta e' sempre libera, cosi' la seconda
	// esportazione parte senza scegliere nulla; «Cambia» apre lo sfogliatore
	// dentro il popover e l'esito resta li', con «Mostra nel Finder».
	const EXPORT_PARENT_KEY = 'studio-lab-export-parent';

	let isExportOpen = $state(false);
	let exportBrowserOpen = $state(false);
	let exportPanelEl = $state<HTMLDivElement | null>(null);
	let exportTitle = $state('');
	let exportParent = $state('');
	let exportDestination = $state('');
	let exporting = $state(false);
	let exportError = $state<string | null>(null);
	let exportResult = $state<string | null>(null);

	const exportName = $derived(exportTitle || prototypeId);
	const canRevealExport = $derived(backend.machine === LOCAL_MACHINE);

	$effect(() => {
		const workspace = workspacePath;
		void labApi
			.readMeta(workspace)
			.then((meta) => {
				exportTitle = meta?.title?.trim() ?? '';
			})
			.catch(() => {
				exportTitle = '';
			});
	});

	function readExportParents(): Record<string, string> {
		try {
			const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(EXPORT_PARENT_KEY);
			const parsed: unknown = raw ? JSON.parse(raw) : null;
			return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
		} catch {
			return {};
		}
	}

	function rememberExportParent(parent: string): void {
		try {
			if (typeof localStorage === 'undefined') return;
			const map = readExportParents();
			map[projectId] = parent;
			localStorage.setItem(EXPORT_PARENT_KEY, JSON.stringify(map));
		} catch {
			// Ricordare la destinazione e' una comodita', non uno stato critico.
		}
	}

	/** Nome di cartella proponibile: minuscolo, senza accenti ne' separatori. */
	function exportFolderName(value: string): string {
		const slug = value
			.normalize('NFKD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '');
		return slug || 'prototipo';
	}

	/** Percorso libero: il backend esporta solo in una cartella nuova o vuota. */
	async function freeDestination(parent: string, name: string): Promise<string> {
		const base = parent.replace(/\/+$/, '');
		try {
			const listing = await backend.invoke<BrowseListing>('fs_browse', { path: parent, mode: 'folders' });
			const taken = new Set(listing.entries.map((entry) => entry.name.toLowerCase()));
			let candidate = name;
			let suffix = 1;
			while (taken.has(candidate.toLowerCase())) {
				suffix += 1;
				candidate = `${name}-${suffix}`;
			}
			return `${base}/${candidate}`;
		} catch {
			return `${base}/${name}`;
		}
	}

	async function defaultExportParent(): Promise<string> {
		const remembered = readExportParents()[projectId];
		if (remembered) return remembered;
		try {
			const listing = await backend.invoke<BrowseListing>('fs_browse', { path: '', mode: 'folders' });
			const downloads = listing.shortcuts.find((shortcut) => shortcut.kind === 'downloads');
			return downloads?.path || listing.home;
		} catch {
			return '';
		}
	}

	async function toggleExport(): Promise<void> {
		if (isExportOpen) {
			isExportOpen = false;
			return;
		}
		isExportOpen = true;
		exportBrowserOpen = false;
		exportResult = null;
		exportError = null;
		exporting = false;
		if (!exportTitle) {
			try {
				exportTitle = (await labApi.readMeta(workspacePath))?.title?.trim() ?? '';
			} catch {
				exportTitle = '';
			}
		}
		exportParent = await defaultExportParent();
		exportDestination = exportParent
			? await freeDestination(exportParent, exportFolderName(exportName))
			: '';
		focusExportInput();
	}

	function focusExportInput(): void {
		void tick().then(() => exportPanelEl?.querySelector<HTMLInputElement>('.export-input')?.focus());
	}

	async function applyExportFolder(path: string): Promise<void> {
		const parent = path.trim();
		if (!parent) return;
		keepExportFocus();
		exportParent = parent;
		exportDestination = await freeDestination(parent, exportFolderName(exportName));
		exportBrowserOpen = false;
		focusExportInput();
	}

	/**
	 * Il contenuto del popover cambia forma (modulo, sfogliatore, esito) e il
	 * pulsante premuto sparisce: il fuoco va tenuto nella card, altrimenti il
	 * popover si chiude da solo per «fuori dal menu».
	 */
	function keepExportFocus(): void {
		exportPanelEl?.closest<HTMLElement>('.menu-popover')?.focus();
	}

	async function handleExport(): Promise<void> {
		const destination = exportDestination.trim();
		if (exporting || !destination) return;
		keepExportFocus();
		exporting = true;
		exportError = null;
		try {
			await labApi.exportTo(workspacePath, destination);
			exportResult = destination;
			const parent = browseParentPath(destination);
			if (parent) {
				exportParent = parent;
				rememberExportParent(parent);
			}
		} catch (err) {
			exportError = err instanceof Error ? err.message : String(err);
		} finally {
			exporting = false;
		}
	}

	function revealExport(): void {
		if (exportResult) void revealItemInDir(exportResult);
	}

	// Espansione barra errori
	let isErrorsExpanded = $state(false);
	const errorsLinger = new Lingering<true>(ROW_EXIT_MS);
	$effect(() => {
		errorsLinger.update(isErrorsExpanded ? true : undefined);
	});

	// Calcolo larghezza del viewport
	const iframeWrapperWidth = $derived(
		viewportMode === 'mobile' ? '375px' : viewportMode === 'tablet' ? '768px' : '100%'
	);

	// Avvio del runtime al montaggio. Il runtime vive con la corsia (PF-Q4): qui
	// non si chiude piu' allo smontaggio dell'anteprima, altrimenti ogni
	// passaggio di superficie riavviava watcher, snapshot e compilazione. Lo
	// chiude `laneLifecycle` quando la corsia si chiude davvero.
	$effect(() => {
		const cold = !runtime.started;
		// PF-0.4: montaggio con il motivo (a freddo o con il runtime gia' vivo).
		perfMark('lab', `LabPreview mount ${cold ? 'cold' : 'warm'}`);
		void runtime.start();
	});

	// Fine della richiesta dell'utente: `agent_end` terminale. Il primo giro
	// dell'effetto registra solo il valore corrente, cosi' montare la corsia
	// non chiude una revisione.
	let seenRunEndSeq: number | null = null;
	$effect(() => {
		const seq = session.runEndSeq;
		if (seenRunEndSeq !== null && seq !== seenRunEndSeq) {
			void runtime.handleAgentTurnEnd().then(() => {
				onRunEnd?.();
			});
		}
		seenRunEndSeq = seq;
	});

	// Ascolto messaggi dall'iframe dell'anteprima
	$effect(() => {
		function handleIframeMessage(event: MessageEvent) {
			// Invariante di sicurezza: ignora messaggi non provenienti dal nostro iframe
			if (!iframeEl || event.source !== iframeEl.contentWindow) return;
			handlePreviewMessage(event.data);
		}

		window.addEventListener('message', handleIframeMessage);
		return () => {
			window.removeEventListener('message', handleIframeMessage);
		};
	});

	onDestroy(() => {
		errorsLinger.dispose();
	});


	const stageProps = $derived<StageFrameProps>({
		url: runtime.url ?? '',
		src: frameSrc,
		seq: frame?.seq ?? 0,
		sandbox: SANDBOX,
		title: m.lab_preview_frame_title(),
		width: iframeWrapperWidth,
		loading: frameRendering,
		busyLabel: runtime.isCompiling && !runtime.isInitialLoading ? m.lab_view_compiling() : null,
		updatedSeq: frameUpdatedSeq,
		hint: inspectMode === 'off' ? null : inspectMode === 'point' ? m.lab_view_hint_point() : m.lab_view_hint_area()
	});
	$effect(() => {
		if (stageReady) stageHost?.send('props', stageProps);
	});

	/** Il mittente e' gia' verificato: dall'iframe qui sopra o dalla pagina del palco. */
	function handlePreviewMessage(data: any): void {
		if (!data || data.source !== 'lab-preview') return;
		if (data.type === 'runtime_error' && data.error) {
			// Il documento rimasto indietro parla del codice vecchio.
			if (frame?.seq === runtime.publishSeq) runtime.reportRuntimeError(data.error);
		} else if (typeof data.type === 'string' && data.type.startsWith('inspect_')) {
			handleInspectorMessage(data);
		}
	}

	// ---- «Indica e disegna» ------------------------------------------------

	function postToPreview(msg: Record<string, unknown>): void {
		const message = { source: 'lab-parent', ...msg };
		if (staged) stageHost?.send('post', message);
		else iframeEl?.contentWindow?.postMessage(message, '*');
	}

	function setInspectMode(next: InspectMode): void {
		inspectMode = inspectDisabled ? 'off' : next;
		postToPreview({ type: 'inspect_mode', mode: inspectMode });
		if (inspectMode === 'off') popover = null;
	}

	function toggleInspect(): void {
		setInspectMode(inspectMode === 'off' ? 'point' : 'off');
	}

	function currentViewportLabel(vp?: { width: number; height: number }): string {
		const view = iframeEl ?? frameWrapperEl;
		const w = vp?.width ?? view?.clientWidth ?? 0;
		const h = vp?.height ?? view?.clientHeight ?? 0;
		return viewportLabel(viewportMode, w, h);
	}

	/** Popover della nota vicino all'elemento (coordinate del viewport dell'iframe). */
	function openPopover(id: string, client?: LabRect): void {
		notes.activeId = id;
		// Nel palco scorre la pagina del prototipo, non questa: la nota resta
		// nella parte visibile.
		const wrapW = Math.min(frameWrapperEl?.clientWidth ?? 600, frameWrapperEl?.parentElement?.clientWidth ?? 600);
		const wrapH = frameWrapperEl?.clientHeight ?? 400;
		const width = 280;
		const height = 170;
		const r = client ?? { x: 16, y: 16, width: 0, height: 0 };
		let y = r.y + r.height + 8;
		if (y + height > wrapH) y = Math.max(8, r.y - height - 8);
		const x = Math.min(Math.max(8, r.x), Math.max(8, wrapW - width - 8));
		popover = { id, x, y: Math.min(y, Math.max(8, wrapH - height - 8)) };
		void tick().then(() => popoverInputEl?.focus());
	}

	function closePopover(): void {
		popover = null;
	}

	function handleInspectorMessage(data: Record<string, any>): void {
		switch (data.type) {
			case 'inspect_ready':
				inspectorReady = true;
				if (data.viewport) notes.viewport = currentViewportLabel(data.viewport);
				// Modalita' e sincronizzazione le manda l'effetto di visibilita':
				// con la corsia nascosta l'ispettore resta in pausa.
				break;
			case 'inspect_pick': {
				const target = data.target as LabTarget;
				if (data.viewport) notes.viewport = currentViewportLabel(data.viewport);
				const note = data.additive ? notes.addTarget(target) : null;
				const created = note ?? notes.add('point', [target]);
				openPopover(created.id, data.client);
				break;
			}
			case 'inspect_area': {
				if (data.viewport) notes.viewport = currentViewportLabel(data.viewport);
				const created = notes.add('area', (data.groups ?? []) as LabTarget[], {
					rect: data.rect,
					total: data.total,
					omitted: data.omitted,
					pickId: data.pickId
				});
				openPopover(created.id, data.client);
				break;
			}
			case 'inspect_marker_click':
				openPopover(data.id, data.client);
				break;
			case 'inspect_synced':
				notes.applySync(data.notes ?? []);
				break;
			case 'inspect_captured': {
				const resolve = pendingCaptures.get(data.reqId);
				if (resolve) {
					pendingCaptures.delete(data.reqId);
					resolve(data as CaptureReply);
				}
				break;
			}
			case 'inspect_key':
				if (data.key === 'toggle') toggleInspect();
				else if (data.key === 'escape') {
					if (popover) closePopover();
					else setInspectMode('off');
				}
				break;
		}
	}

	/** Manda all'ispettore le note correnti: numeri, marker e riaggancio dopo una ricompilazione. */
	function syncInspector(): void {
		if (!inspectorReady || !visible) return;
		const list = runtime.isViewingHistorical ? [] : ($state.snapshot(notes.notes) as LabNote[]);
		postToPreview({
			type: 'inspect_sync',
			activeId: notes.activeId,
			notes: list.map((n) => ({
				id: n.id,
				n: n.n,
				kind: n.kind,
				rect: n.rect ?? null,
				pickId: n.pickId ?? null,
				targets: n.targets.map((t) => ({
					tag: t.tag,
					loc: t.loc,
					locKind: t.locKind,
					selector: t.selector,
					instance: t.instance,
					pickId: t.pickId ?? null
				}))
			}))
		});
	}

	function scheduleCapture(): void {
		// Nascosta non si programma nulla: lo stato resta e l'effetto di
		// visibilita' riprende alla riapertura.
		if (!visible) return;
		if (captureTimer !== null) window.clearTimeout(captureTimer);
		captureTimer = null;
		if (notes.notes.length === 0) {
			notes.setFrame(null, 'idle');
			return;
		}
		if (!visible || runtime.isViewingHistorical) return;
		notes.setFrame(notes.frame, 'pending');
		captureTimer = window.setTimeout(() => {
			captureTimer = null;
			void captureFrame();
		}, 700);
	}

	/** Chiede all'ispettore il fotogramma (rasterizzazione DOM nell'iframe). */
	async function captureFrame(): Promise<void> {
		if (captureTimer !== null) {
			window.clearTimeout(captureTimer);
			captureTimer = null;
		}
		if (!inspectorReady || !(staged || iframeEl) || !visible || runtime.isViewingHistorical || notes.notes.length === 0) return;
		const revision = notes.revision;
		const reqId = `cap-${++captureSeq}`;
		const generation = ++captureGeneration;
		cancelPendingCaptures();
		const { promise, resolve } = Promise.withResolvers<CaptureReply | null>();
		pendingCaptures.set(reqId, resolve);
		postToPreview({ type: 'inspect_capture', reqId, maxSide: 1568 });
		window.setTimeout(() => {
			if (pendingCaptures.delete(reqId)) resolve(null);
		}, 12_000);
		const reply = await promise;
		// Una cattura superata, una nota cambiata o la corsia nascosta nel
		// frattempo: la cattura successiva partira' quando serve, senza
		// pubblicare o cancellare un fotogramma valido a scatola chiusa.
		if (generation !== captureGeneration || !visible || revision !== notes.revision) return;
		if (!reply || !reply.ok || !reply.dataUrl || !reply.region) {
			notes.setFrame(null, 'failed', reply?.error ?? m.l10n_lab_remote_capture_no_reply());
			return;
		}
		notes.setFrame(
			{
				dataUrl: reply.dataUrl,
				width: reply.width ?? 0,
				height: reply.height ?? 0,
				scale: reply.scale ?? 1,
				region: reply.region,
				rects: reply.rects ?? {},
				warnings: reply.warnings ?? [],
				revision
			},
			'ok'
		);
	}

	// Ogni pubblicazione ricrea l'iframe: l'ispettore nuovo manda `inspect_ready`.
	$effect(() => {
		void frameSrc;
		inspectorReady = false;
		popover = null;
		captureGeneration += 1;
		cancelPendingCaptures();
		if (captureTimer !== null) {
			window.clearTimeout(captureTimer);
			captureTimer = null;
		}
	});

	// Revisione storica: strumenti spenti, marker nascosti.
	$effect(() => {
		if (inspectDisabled) untrack(() => setInspectMode('off'));
	});

	// Note aggiunte, rimosse o riagganciate: marker aggiornati e nuovo fotogramma.
	$effect(() => {
		void notes.revision;
		void notes.activeId;
		void runtime.isViewingHistorical;
		if (!inspectorReady) return;
		untrack(() => {
			syncInspector();
			scheduleCapture();
		});
	});

	// Visibilita' reale della corsia (la stessa prop che decide la classe
	// `.lab-preview-layer.visible` nel guscio): da nascosta l'ispettore e'
	// in pausa e non misura ne' disegna, ma la demo resta montata con il suo
	// stato. Alla riapertura si riprende da dove si era rimasti.
	$effect(() => {
		const isVisible = visible;
		if (!isVisible) {
			captureGeneration += 1;
			cancelPendingCaptures();
			if (captureTimer !== null) {
				window.clearTimeout(captureTimer);
				captureTimer = null;
			}
		}
		if (!inspectorReady) return;
		postToPreview({ type: 'inspect_visibility', visible: isVisible });
		if (!isVisible) return;
		untrack(() => {
			postToPreview({ type: 'inspect_mode', mode: inspectDisabled ? 'off' : inspectMode });
			syncInspector();
			if (
				notes.notes.length > 0 &&
				!runtime.isViewingHistorical &&
				(!notes.frame || notes.frame.revision !== notes.revision || notes.captureStatus === 'pending')
			) {
				scheduleCapture();
			}
		});
	});

	// Il composer chiede un fotogramma fresco al momento dell'invio.
	$effect(() => notes.registerCaptureHandler(() => captureFrame()));

	onDestroy(() => {
		captureGeneration += 1;
		cancelPendingCaptures();
		if (captureTimer !== null) window.clearTimeout(captureTimer);
	});

	function handleWindowKeydown(e: KeyboardEvent): void {
		if (!visible) return;
		// Alt+I (Ctrl+Opzione+I su macOS, come le altre scorciatoie a lettera).
		// Anche il Browser Live ascolta Alt+I sulla finestra (selettore): se l'ha
		// gia' consumato lui, qui non si accende «Punta» nello stesso colpo.
		if (e.altKey && e.defaultPrevented) return;
		if (e.altKey && !e.metaKey && e.code === 'KeyI' && (!e.ctrlKey || IS_MAC)) {
			e.preventDefault();
			toggleInspect();
		} else if (e.key === 'Escape') {
			if (popover) closePopover();
			else if (inspectMode !== 'off') setInspectMode('off');
		}
	}

	function handleReload(): void {
		void runtime.recompileAndPublish();
	}

	function handleOpenBrowser(): void {
		if (runtime.url) {
			void openUrl(runtime.url);
		}
	}

	async function handleSelectRevision(rev: LabRevision): Promise<void> {
		isRevisionsOpen = false;
		activeRevMessage = rev.message;
		await runtime.viewRevision(rev.sha);
	}

	async function handleRestoreCurrentRevision(): Promise<void> {
		if (!runtime.activeRevisionSha) return;
		await runtime.restoreRevision(runtime.activeRevisionSha);
		await runtime.loadRevisions();
	}

	async function handleReturnToCurrent(): Promise<void> {
		await runtime.returnToCurrent();
	}

	async function handleDuplicate(): Promise<void> {
		try {
			const duplicated = await labApi.duplicate(projectPath, prototypeId);
			await openLabEntry(projectPath ? projectId : null, duplicated);
			noticeDeck.show({ tone: 'info', text: m.lab_view_duplicate_success({ title: duplicated.title ?? prototypeId }), duration: NOTICE_MS.brief });
		} catch (err) {
			// Il clic deve avere un esito visibile: prima finiva solo in console
			// e «Duplica» sembrava non fare nulla (S6-12).
			const message = err instanceof Error ? err.message : String(err);
			noticeDeck.show({ tone: 'error', text: m.lab_view_duplicate_failed({ error: message }), duration: NOTICE_MS.read });
		}
	}

	function handleAskToFix(): void {
		if (runtime.allErrors.length === 0) return;
		const formattedErrors = runtime.allErrors
			.map((e, idx) => {
				const loc = e.file
					? `${e.file}${e.line != null ? `:${e.line}` : ''}${e.column != null ? `:${e.column}` : ''}`
					: '';
				return `${idx + 1}. [${e.kind.toUpperCase()}] ${loc ? `${loc} — ` : ''}${e.message}`;
			})
			.join('\n');

		const prompt = m.lab_view_ask_fix_prompt({ errors: formattedErrors });
		session.insertComposerText(prompt);
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="lab-preview-pane" class:is-hidden={!visible}>
	<!-- Toolbar superiore -->
	<header class="lab-toolbar" aria-label={m.lab_preview_toolbar_aria()}>
		<!-- Selettore Viewport -->
		<div class="toolbar-group" role="group" aria-label={m.lab_preview_viewport_aria()}>
			<Tooltip text={m.lab_view_viewport_desktop()} placement="bottom">
				<button
					type="button"
					class="tool-btn"
					class:is-active={viewportMode === 'desktop'}
					onclick={() => (viewportMode = 'desktop')}
					aria-label={m.lab_view_viewport_desktop()}
				>
					<span class="btn-text">{m.l10n_lab_remote_viewport_desktop()}</span>
				</button>
			</Tooltip>
			<Tooltip text={m.lab_view_viewport_tablet()} placement="bottom">
				<button
					type="button"
					class="tool-btn"
					class:is-active={viewportMode === 'tablet'}
					onclick={() => (viewportMode = 'tablet')}
					aria-label={m.lab_view_viewport_tablet()}
				>
					<span class="btn-text">{m.l10n_lab_remote_viewport_tablet()}</span>
				</button>
			</Tooltip>
			<Tooltip text={m.lab_view_viewport_mobile()} placement="bottom">
				<button
					type="button"
					class="tool-btn"
					class:is-active={viewportMode === 'mobile'}
					onclick={() => (viewportMode = 'mobile')}
					aria-label={m.lab_view_viewport_mobile()}
				>
					<span class="btn-text">{m.l10n_lab_remote_viewport_mobile()}</span>
				</button>
			</Tooltip>
		</div>

		<div class="toolbar-divider" role="separator"></div>

		<!-- Azioni di navigazione ed esame -->
		<div class="toolbar-group">
			<Tooltip text={m.lab_view_reload()} placement="bottom">
				<button
					type="button"
					class="tool-btn"
					onclick={handleReload}
					aria-label={m.lab_view_reload()}
					disabled={runtime.isCompiling}
				>
					<IconRefresh />
				</button>
			</Tooltip>
			<Tooltip text={m.lab_view_open_browser()} placement="bottom">
				<button
					type="button"
					class="tool-btn"
					onclick={handleOpenBrowser}
					aria-label={m.lab_view_open_browser()}
					disabled={!runtime.url}
				>
					<IconExternalLink />
				</button>
			</Tooltip>
		</div>

		<div class="toolbar-divider" role="separator"></div>

		<!-- «Indica e disegna»: Punta e Riquadro -->
		<div class="toolbar-group inspect-tools" role="group" aria-label={m.lab_view_inspect_group_aria()}>
			<Tooltip
				text={inspectDisabled && runtime.isViewingHistorical ? m.lab_view_inspect_disabled_historical() : m.lab_view_point_tooltip({ shortcut: INSPECT_SHORTCUT })}
				placement="bottom"
			>
				<button
					type="button"
					class="tool-btn select-btn"
					class:is-active={inspectMode === 'point'}
					onclick={() => setInspectMode(inspectMode === 'point' ? 'off' : 'point')}
					aria-label={m.lab_view_point()}
					aria-pressed={inspectMode === 'point'}
					disabled={inspectDisabled}
				>
					<IconInspect />
					<span class="btn-text">{m.lab_view_point()}</span>
					<kbd class="tool-kbd">{INSPECT_SHORTCUT}</kbd>
				</button>
			</Tooltip>
			<Tooltip
				text={inspectDisabled && runtime.isViewingHistorical ? m.lab_view_inspect_disabled_historical() : m.lab_view_area_tooltip()}
				placement="bottom"
			>
				<button
					type="button"
					class="tool-btn select-btn"
					class:is-active={inspectMode === 'area'}
					onclick={() => setInspectMode(inspectMode === 'area' ? 'off' : 'area')}
					aria-label={m.lab_view_area()}
					aria-pressed={inspectMode === 'area'}
					disabled={inspectDisabled}
				>
					<IconAreaSelect />
					<span class="btn-text">{m.lab_view_area()}</span>
				</button>
			</Tooltip>
			{#if notes.notes.length > 0}
				<span class="notes-count" aria-label={m.lab_notes_title({ count: String(notes.notes.length) })}>
					{notes.notes.length}
				</span>
			{/if}
		</div>

		<div class="toolbar-spacer"></div>

		<!-- Storico revisioni, duplicazione ed esportazione -->
		<div class="toolbar-group">
			<MenuButton
				open={isRevisionsOpen}
				ariaLabel={m.lab_view_revisions()}
				width="320px"
				align="right"
				onToggle={() => (isRevisionsOpen = !isRevisionsOpen)}
				onClose={() => (isRevisionsOpen = false)}
			>
				{#snippet trigger()}
					<span class="btn-text">{m.lab_view_revisions()}</span>
					<IconChevronDown />
				{/snippet}

				<button
					type="button"
					class="current-rev-item"
					role="menuitem"
					onclick={() => {
						isRevisionsOpen = false;
						void handleReturnToCurrent();
					}}
				>
					<span class="rev-title">{m.lab_view_current_revision()}</span>
				</button>
				<div class="menu-divider"></div>
				{#if runtime.revisions.length === 0}
					<div class="empty-rev-notice">{m.lab_view_no_revisions()}</div>
				{:else}
					<div class="rev-list">
						{#each runtime.revisions as rev}
							<button
								type="button"
								class="rev-menu-item"
								class:is-selected={runtime.activeRevisionSha === rev.sha}
								role="menuitem"
								onclick={() => handleSelectRevision(rev)}
							>
								<span class="rev-sha">{rev.sha.slice(0, 7)}</span>
								<span class="rev-message" title={rev.message}>{rev.message}</span>
							</button>
						{/each}
					</div>
				{/if}
			</MenuButton>

			<Tooltip text={m.lab_view_duplicate()} placement="bottom">
				<button
					type="button"
					class="tool-btn"
					onclick={handleDuplicate}
					aria-label={m.lab_view_duplicate()}
				>
					<IconCopy />
					<span class="btn-text">{m.lab_view_duplicate()}</span>
				</button>
			</Tooltip>

			<MenuButton
				open={isExportOpen}
				ariaLabel={m.lab_view_export()}
				tooltip={m.lab_view_export()}
				width="360px"
				align="right"
				hasPopup="dialog"
				contentRole="dialog"
				onToggle={() => void toggleExport()}
				onClose={() => (isExportOpen = false)}
			>
				{#snippet trigger()}
					<IconDownload />
					<span class="btn-text">{m.lab_view_export()}</span>
				{/snippet}

				<div class="export-panel" class:is-browser={exportBrowserOpen} bind:this={exportPanelEl}>
					{#if exportBrowserOpen}
						<PathBrowser
							mode="folders"
							showMachine={false}
							machine={backend.machine}
							startPath={exportParent}
							actionLabel={m.lab_view_export_here()}
							height={280}
							onSelect={(selection) => {
								const path = selection.paths[0];
								if (path) void applyExportFolder(path);
							}}
							onCancel={() => {
								keepExportFocus();
								exportBrowserOpen = false;
								focusExportInput();
							}}
						/>
					{:else if exportResult}
						<div class="export-head">
							<span class="export-title">{m.lab_view_export_done()}</span>
						</div>
						<p class="export-path" title={exportResult}>{exportResult}</p>
						<div class="export-actions">
							<button type="button" class="ui-button ui-button-ghost" onclick={() => (isExportOpen = false)}>
								{m.common_close()}
							</button>
							{#if canRevealExport}
								<button type="button" class="ui-button ui-button-secondary" onclick={revealExport}>
									{REVEAL_LABEL}
								</button>
							{/if}
						</div>
					{:else}
						<div class="export-head">
							<span class="export-title">{m.lab_view_export_title({ title: exportName })}</span>
							<span class="export-desc">{m.lab_view_export_description()}</span>
						</div>
						<div class="export-dest">
							<input
								class="ui-input export-input"
								type="text"
								spellcheck="false"
								autocomplete="off"
								aria-label={m.lab_view_export_destination()}
								bind:value={exportDestination}
							/>
							<button
								type="button"
								class="ui-button ui-button-secondary"
								onclick={() => {
									keepExportFocus();
									exportBrowserOpen = true;
									void tick().then(() => exportPanelEl?.querySelector<HTMLInputElement>('input')?.focus());
								}}
							>
								{m.lab_view_export_change()}
							</button>
						</div>
						{#if exportError}
							<div class="export-error" role="alert">
								{m.lab_view_export_failed({ error: exportError })}
							</div>
						{/if}
						<div class="export-actions">
							<button type="button" class="ui-button ui-button-ghost" onclick={() => (isExportOpen = false)}>
								{m.common_cancel()}
							</button>
							<button
								type="button"
								class="ui-button ui-button-primary"
								disabled={exporting || !exportDestination.trim()}
								onclick={() => void handleExport()}
							>
								{exporting ? m.lab_view_export_running() : m.lab_view_export()}
							</button>
						</div>
					{/if}
				</div>
			</MenuButton>
		</div>
	</header>

	<!-- Banner di visualizzazione revisione storica -->
	{#if runtime.isViewingHistorical}
		<div class="historical-banner" role="status">
			<div class="banner-content">
				<span class="banner-icon" aria-hidden="true">
					<IconWarning />
				</span>
				<span class="banner-text">
					{m.lab_view_historical_banner({
						sha: runtime.activeRevisionSha?.slice(0, 7) ?? '',
						message: activeRevMessage
					})}
				</span>
			</div>
			<div class="banner-actions">
				<button
					type="button"
					class="ui-button ui-button-secondary"
					onclick={handleRestoreCurrentRevision}
				>
					{m.lab_view_restore()}
				</button>
				<button
					type="button"
					class="ui-button ui-button-ghost"
					onclick={handleReturnToCurrent}
				>
					{m.lab_view_return_to_current()}
				</button>
			</div>
		</div>
	{/if}

	<!-- Area visualizzazione anteprima -->
	<div class="preview-stage" class:staged>
		{#if staged}
			<div class="stage-layer">
				<StageHost
					bind:this={stageHost}
					label={stageLabel}
					name={m.lab_preview_frame_title()}
					kind="frame"
					active={visible && Boolean(frame) && !runtime.isInitialLoading}
					hold={popover !== null}
					args={{ props: stageProps }}
					onReady={() => (stageReady = true)}
					onUnavailable={() => (staged = false)}
				/>
			</div>
		{/if}
		<div class="preview-frame-wrapper" style:width={iframeWrapperWidth} bind:this={frameWrapperEl}>
			{#if runtime.isInitialLoading}
				<div class="state-overlay">
					<StatusMark status="running" label={m.lab_view_initial_loading()} />
					<p>{m.lab_view_initial_loading()}</p>
				</div>
			{:else if !runtime.url}
				<div class="state-overlay empty-state">
					<p>{m.lab_view_no_preview()}</p>
				</div>
			{/if}

			{#if runtime.url && !staged}
				<!-- L'URL resta lo stesso a ogni pubblicazione: senza ricaricare il
				     documento il riquadro mostrerebbe per sempre la prima build.
				     L'elemento iframe non viene ricreato quando cambia solo il
				     bundle (PF-P5): si ricarica lo stesso. Lo si ricrea solo se
				     cambia l'URL (revisione storica si'/no), perche' li' cambia
				     la radice servita. -->
				{#key runtime.url}
					<iframe
						use:previewShortcuts
						bind:this={iframeEl}
						sandbox={SANDBOX}
						src={frameSrc}
						title={m.lab_preview_frame_title()}
						class="preview-iframe"
						class:is-loading={frameRendering}
						onload={() => handleFrameLoad(frame?.seq ?? 0)}
					></iframe>
				{/key}
			{/if}

			{#if inspectMode !== 'off' && runtime.url && !staged}
				<div class="mode-hint" role="status" transition:rvLift={{ duration: 150 }}>
					{inspectMode === 'point' ? m.lab_view_hint_point() : m.lab_view_hint_area()}
				</div>
			{/if}

			{#if popover && popoverNote}
				{@const note = popoverNote}
				<div
					class="note-pop"
					style:left="{popover.x}px"
					style:top="{popover.y}px"
					role="dialog"
					aria-label={m.lab_note_dialog_aria({ n: String(note.n) })}
					transition:rvLift={{ duration: 150 }}
				>
					<div class="np-head">
						<span class="np-num" class:is-stale={note.stale}>{note.n}</span>
						<span class="np-label">{labNoteLabel(note)}</span>
					</div>
					{#if note.kind === 'point' && note.targets[0]?.loc}
						<div class="np-meta">{note.targets[0].loc}</div>
					{/if}
					{#if note.stale}
						<div class="np-warn">{m.lab_note_stale()}</div>
					{/if}
					<textarea
						bind:this={popoverInputEl}
						class="np-input"
						rows="2"
						placeholder={m.lab_note_placeholder()}
						value={note.text}
						oninput={(e) => notes.setText(note.id, e.currentTarget.value)}
						onkeydown={(e) => {
							if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
								e.preventDefault();
								e.stopPropagation();
								closePopover();
							}
						}}
					></textarea>
					<div class="np-actions">
						<button
							type="button"
							class="ui-button ui-button-ghost"
							onclick={() => {
								notes.remove(note.id);
								closePopover();
							}}
						>
							{m.lab_note_remove()}
						</button>
						<button type="button" class="ui-button ui-button-primary" onclick={closePopover}>
							{m.lab_note_done()}
						</button>
					</div>
				</div>
			{/if}

			{#if !staged}
				<PreviewFrameStatus
					rendering={frameRendering}
					busyLabel={runtime.isCompiling && !runtime.isInitialLoading ? m.lab_view_compiling() : null}
					updatedSeq={frameUpdatedSeq}
				/>
			{/if}
		</div>
	</div>

	<!-- Barra errori di compilazione e runtime -->
	{#if runtime.hasErrors}
		<footer class="error-bar" role="region" aria-label={m.lab_preview_errors_aria()}>
			<AlertBanner variant="error">
				<div class="error-banner-header">
					<button
						type="button"
						class="error-toggle-btn"
						onclick={() => (isErrorsExpanded = !isErrorsExpanded)}
						aria-expanded={isErrorsExpanded}
					>
						<span class="chevron" class:open={isErrorsExpanded}>
							<IconChevronRight />
						</span>
						<span class="error-count-text">
							{m.lab_view_errors_count({ count: runtime.allErrors.length })}
						</span>
					</button>

					<button
						type="button"
						class="ui-button ui-button-primary ask-fix-btn"
						onclick={handleAskToFix}
					>
						<IconSparkles />
						<span>{m.lab_view_ask_fix()}</span>
					</button>
				</div>

				{#if errorsLinger.shown}
					<div class="error-fold {errorsLinger.leaving ? 'tray-out' : 'tray-in'}">
						<div class="tray-fold-inner">
							<div class="error-list" role="list">
								{#each runtime.allErrors as err}
									<div class="error-item" role="listitem">
										<span class="error-kind-badge" class:is-runtime={err.kind === 'runtime'}>
											{err.kind === 'compile'
												? m.l10n_lab_remote_error_kind_compile()
												: m.l10n_lab_remote_error_kind_runtime()}
										</span>
										{#if err.file}
											<span class="error-location">
												{err.file}{err.line != null ? `:${err.line}` : ''}{err.column != null
													? `:${err.column}`
													: ''}
											</span>
										{/if}
										<span class="error-msg">{err.message}</span>
									</div>
								{/each}
							</div>
						</div>
					</div>
				{/if}
			</AlertBanner>
		</footer>
	{/if}
</div>

<style>
	.lab-preview-pane {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		background-color: var(--bg-sunken);
		overflow: hidden;
		position: relative;
	}

	.lab-preview-pane.is-hidden {
		display: none;
	}

	/* Toolbar */
	.lab-toolbar {
		display: flex;
		align-items: center;
		height: 32px;
		min-height: 32px;
		padding: 0 var(--space-2);
		/* D7: la testata dell'anteprima sta sul pozzo come quelle di Editor,
		   Preview e Diagrammi; le colonne non devono cambiare gradino. */
		background-color: var(--bg-sunken);
		border-bottom: 1px solid var(--line);
		gap: var(--space-1);
		overflow-x: auto;
		overflow-y: hidden;
		/* Una scrollbar visibile dentro la testata la farebbe crescere oltre i
		   32 px: su schermi stretti si scorre, ma la fascia resta uguale. */
		scrollbar-width: none;
		user-select: none;
		z-index: var(--z-sticky);
	}

	.lab-toolbar::-webkit-scrollbar {
		display: none;
	}

	.toolbar-group {
		display: flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
	}

	.toolbar-divider {
		width: 1px;
		height: 18px;
		background-color: var(--line);
		margin: 0 var(--space-1);
	}

	.toolbar-spacer {
		flex: 1;
	}

	.tool-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		height: 28px;
		padding: 0 var(--space-2);
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-xs);
		font-family: inherit;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.tool-btn:hover:not(:disabled) {
		background-color: var(--bg-hover);
		color: var(--ink);
	}

	.tool-btn:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.tool-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	/* Attivo neutro, come il Segmented: il brand resta al fuoco e allo
	   strumento «Indica». */
	.tool-btn.is-active {
		background-color: var(--bg-active);
		color: var(--ink);
		border-color: var(--line-strong);
		font-weight: 500;
	}

	.select-btn.is-active {
		background-color: color-mix(in oklch, var(--brand) 12%, transparent);
		color: var(--brand-ink);
		border-color: color-mix(in oklch, var(--brand) 30%, transparent);
	}

	.tool-kbd {
		font-family: var(--font-mono, monospace);
		font-size: 10px;
		color: var(--ink-faint);
		border: 1px solid var(--line);
		border-radius: 4px;
		padding: 0 4px;
		line-height: 14px;
	}

	.notes-count {
		min-width: 16px;
		height: 16px;
		padding: 0 4px;
		margin-left: 2px;
		border-radius: 8px;
		background: var(--brand);
		color: var(--on-brand);
		font-size: 10px;
		font-weight: 700;
		line-height: 16px;
		text-align: center;
	}

	.mode-hint {
		position: absolute;
		left: 50%;
		bottom: var(--space-3);
		transform: translateX(-50%);
		padding: 5px 10px;
		border-radius: var(--radius-full);
		background: color-mix(in oklch, var(--bg-overlay, var(--bg-raised)) 94%, transparent);
		border: 1px solid var(--line-strong);
		box-shadow: var(--shadow-raise);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		white-space: nowrap;
		pointer-events: none;
		z-index: var(--z-sticky);
	}

	.note-pop {
		position: absolute;
		width: 280px;
		padding: 10px;
		background: var(--bg-overlay, var(--bg-raised));
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg, 12px);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		z-index: var(--z-toast);
	}

	.np-head {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 4px;
		font-size: var(--text-sm);
		min-width: 0;
	}

	.np-num {
		min-width: 18px;
		height: 18px;
		padding: 0 4px;
		border-radius: 9px;
		background: var(--brand);
		color: var(--on-brand);
		font-size: 10.5px;
		font-weight: 700;
		line-height: 18px;
		text-align: center;
		flex-shrink: 0;
	}

	.np-num.is-stale {
		background: var(--warn);
	}

	.np-label {
		font-family: var(--font-mono, monospace);
		font-size: 11.5px;
		color: var(--brand-ink);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.np-meta {
		font-family: var(--font-mono, monospace);
		font-size: 10.5px;
		color: var(--ink-faint);
		margin-bottom: 6px;
		word-break: break-all;
	}

	.np-warn {
		font-size: var(--text-caption);
		color: var(--warn);
		margin-bottom: 6px;
	}

	.np-input {
		width: 100%;
		box-sizing: border-box;
		min-height: 52px;
		resize: vertical;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink);
		font: inherit;
		font-size: 13px;
		line-height: 1.45;
		padding: 7px 9px;
	}

	.np-input:focus-visible {
		border-color: color-mix(in oklch, var(--brand) 55%, transparent);
	}

	.np-actions {
		display: flex;
		justify-content: space-between;
		margin-top: 8px;
	}

	/* Menu revisioni (elementi interni al popover) */
	.current-rev-item {
		width: 100%;
		padding: 7px 8px;
		text-align: left;
		font-size: 13px;
		color: var(--ink);
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		cursor: pointer;
		font-weight: 500;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.current-rev-item:hover {
		background-color: var(--bg-hover);
	}

	.menu-divider {
		height: 1px;
		background-color: var(--line);
		margin: var(--space-1) 0;
	}

	.rev-list {
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 2px 0;
	}

	.rev-menu-item {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 7px 8px;
		font-size: 13px;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		text-align: left;
		color: var(--ink-muted);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.rev-menu-item:hover {
		background-color: var(--bg-hover);
		color: var(--ink);
	}

	.rev-menu-item.is-selected {
		background-color: var(--bg-sunken);
		color: var(--brand-ink);
		font-weight: 500;
	}

	.rev-sha {
		font-family: var(--font-mono, monospace);
		font-variant-numeric: tabular-nums;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.rev-message {
		flex: 1;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.empty-rev-notice {
		padding: var(--space-3);
		text-align: center;
		color: var(--ink-muted);
		font-size: var(--text-xs);
	}

	/* Historical banner */
	.historical-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-2) var(--space-3);
		background-color: var(--bg-raised);
		color: var(--ink);
		border-bottom: 1px solid var(--line);
		font-size: var(--text-xs);
		gap: var(--space-3);
		z-index: var(--z-sticky);
	}

	.banner-content {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		overflow: hidden;
		min-width: 0;
	}

	.banner-icon {
		display: inline-flex;
		align-items: center;
		color: var(--warn);
		flex-shrink: 0;
	}

	.banner-text {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--ink);
	}

	.banner-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	/* Stage anteprima */
	.preview-stage {
		flex: 1;
		display: flex;
		/* `safe` tiene raggiungibile il bordo sinistro quando il dispositivo
		   e' piu' largo della corsia. */
		justify-content: safe center;
		align-items: stretch;
		background-color: var(--bg-sunken);
		/* Tablet e mobile restano larghi 768/375 px: su una corsia piu'
		   stretta la tela scorre invece di tagliare il prototipo. */
		overflow: auto;
		position: relative;
	}

	.staged {
		overflow: hidden;
	}

	.stage-layer {
		position: absolute;
		inset: 0;
	}

	/* Sopra il palco restano solo le finestrelle di Studio: il riquadro del
	   dispositivo lo disegna la pagina del prototipo. */
	.staged .preview-frame-wrapper {
		max-width: 100%;
		background-color: transparent;
		pointer-events: none;
	}

	.staged .state-overlay,
	.staged .note-pop {
		pointer-events: auto;
	}

	.preview-frame-wrapper {
		position: relative;
		height: 100%;
		display: flex;
		flex-direction: column;
		/* La larghezza del dispositivo e' un dato, non una proposta: la tela
		   la scorre invece di comprimerla. */
		flex: none;
		background-color: var(--bg-base);
		overflow: hidden;
	}

	.preview-iframe {
		width: 100%;
		height: 100%;
		border: none;
		background-color: var(--bg-base);
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.preview-iframe.is-loading {
		opacity: 0;
	}

	.state-overlay {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		background-color: var(--bg-raised);
		color: var(--ink-muted);
		gap: var(--space-2);
		font-size: var(--text-sm);
		z-index: var(--z-sticky);
	}

	/* Barra errori */
	.error-bar {
		padding: var(--space-2) var(--space-3);
		background-color: var(--bg-sunken);
		border-top: 1px solid var(--line);
		z-index: var(--z-sticky);
	}

	.error-banner-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		width: 100%;
		min-height: 28px;
	}

	.error-toggle-btn {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		background: transparent;
		border: none;
		color: var(--ink);
		font-family: inherit;
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
		padding: 0;
		transition: color var(--dur-fast) var(--ease-out);
	}

	.error-toggle-btn:hover {
		color: var(--danger);
	}

	.chevron {
		display: inline-grid;
		--icon-size: 14px;
		color: var(--ink-muted);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.chevron.open {
		transform: rotate(90deg);
	}

	.ask-fix-btn {
		flex-shrink: 0;
	}

	.error-fold {
		--dur-tray: var(--dur-row);
	}

	.error-list {
		overflow-y: auto;
		max-height: 160px;
		margin-top: var(--space-2);
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.error-item {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		font-size: var(--text-caption);
		color: var(--ink);
		word-break: break-all;
	}

	.error-kind-badge {
		padding: 1px 6px;
		border-radius: var(--radius-sm);
		background-color: var(--bg-base);
		color: var(--danger);
		font-size: var(--text-caption);
		font-weight: 500;
		flex-shrink: 0;
	}

	.error-kind-badge.is-runtime {
		background-color: var(--bg-base);
		color: var(--warn);
	}

	.error-location {
		font-family: var(--font-mono, monospace);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		flex-shrink: 0;
	}

	.error-msg {
		color: var(--ink);
		font-size: var(--text-caption);
	}

	.export-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
	}

	.export-panel.is-browser {
		padding: 0;
		gap: 0;
	}

	.export-head {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.export-title {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--ink);
	}

	.export-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.export-dest {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.export-input {
		flex: 1 1 auto;
		min-width: 0;
		height: 28px;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}

	.export-path {
		margin: 0;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.export-error {
		font-size: var(--text-caption);
		color: var(--danger);
	}

	.export-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
		margin-top: 2px;
	}
</style>
