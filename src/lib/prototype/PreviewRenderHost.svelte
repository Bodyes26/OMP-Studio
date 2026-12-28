<script lang="ts">
	// Render host delle anteprime dei prototipi UI (ANT-009, ANT-010, PF-P2).
	//
	// Montato incondizionatamente in +page.svelte (desktop app), resta attivo
	// indipendentemente dalla superficie o corsia correntemente selezionata.
	// Ascolta `preview://new`, accoda le richieste in modo sequenziale, renderizza
	// ciascun prototipo in un iframe isolato fuori schermo (sandbox="allow-scripts")
	// con l'harness di monitoraggio iniettato, attende l'esito (o il timeout) e scrive
	// atomicamente il file di ack `<id>.ack.json` prima di passare alla richiesta successiva.
	//
	// Se la stessa anteprima e' gia' a video in una superficie montata
	// (`renderOwnership.ts`), non disegna un secondo documento: la conferma
	// arriva da quell'iframe, cioe' da quello che l'utente sta guardando.

	import { onMount, onDestroy } from 'svelte';
	import { invoke, isTauri, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
	import { preparePrototype, renderPreparedPrototype } from '#lib/prototype/wrapper.ts';
	import type { LanePreviewPayload } from '#lib/agent/laneSurfaces.ts';
	import { buildPreviewHarnessScript, injectPreviewHarness } from './harness.ts';
	import { registerPreviewRenderer, type PreviewRenderAck, type PreviewRenderRequest } from './renderRequests.ts';
	import { findVisiblePreview } from './renderOwnership.ts';
	import { ensurePreviewVendorPublished } from './vendor.ts';
	import { precompilePrototype, disposePrecompileWorker } from './precompile.ts';
	import { perfSpan } from '#lib/perf.ts';
	import { TRIAL_HOST_MS, TRIAL_META } from '#lib/design/trial.ts';
	import { m } from '#lib/paraglide/messages.js';

	interface GitRevContent {
		content: string;
		exists: boolean;
	}

	interface QueueItem {
		id: string;
		title: string;
		file_path: string;
		cwd: string;
		snapshot?: boolean;
		staticHtml?: boolean;
		/** Chiusura dello span aperto sull'evento o sulla richiesta. */
		finish: (outcome?: string) => void;
		/**
		 * Richiesta in memoria (accesso agenti): l'esito torna qui e non si
		 * scrive nessun file di ack, che nessuna estensione aspetta.
		 */
		settle?: (ack: PreviewRenderAck | null) => void;
		/** Chiusura dello span «iframe caricato -> conferma» (PF-0.4). */
		ackSpan?: (outcome?: string) => void;
	}

	/**
	 * Attesa di un giro di eventi prima di decidere chi disegna: la superficie
	 * che l'utente sta per vedere si monta dopo il routing di `preview://new`.
	 * Senza questa finestra l'host nascosto partirebbe per primo e il documento
	 * sarebbe disegnato due volte (PF-P2).
	 */
	const VISIBLE_CLAIM_MS = 120;

	let queue: QueueItem[] = [];
	let processing = false;
	let currentItem = $state<QueueItem | null>(null);
	let currentFrameUrl = $state('');
	/** Una tavola di Studio Design si disegna alla sua misura, come la vede l'utente. */
	let frameSize = $state({ width: 1280, height: 800 });
	let iframeEl = $state<HTMLIFrameElement | null>(null);
	let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
	let unlistenPreview: UnlistenFn | null = null;

	/** Ciò che serve a disegnare: l'evento porta anche sessione e corsia, qui non servono. */
	type RenderPayload = Pick<LanePreviewPayload, 'id' | 'title' | 'file_path' | 'cwd' | 'snapshot'> & {
		staticHtml?: boolean;
	};

	function enqueue(
		payload: RenderPayload,
		finish: (outcome?: string) => void,
		settle?: (ack: PreviewRenderAck | null) => void
	) {
		queue.push({
			id: payload.id,
			title: payload.title || m.l10n_lab_remote_preview_default_title(),
			file_path: payload.file_path,
			cwd: payload.cwd || '',
			snapshot: payload.snapshot,
			staticHtml: payload.staticHtml,
			finish,
			settle
		});
		void processNext();
	}

	/** Evento `preview://new`: la superficie visibile ha la precedenza (PF-P2). */
	async function handlePreviewEvent(payload: LanePreviewPayload) {
		if (!payload || !payload.id || !payload.file_path) return;
		const finish = perfSpan('preview', 'event to ack');
		await new Promise<void>((resolve) => setTimeout(resolve, VISIBLE_CLAIM_MS));
		// La superficie visibile puo' restituire la richiesta (smontata, vista
		// codice, nessuna conferma in tempo): allora la disegna l'host, come
		// prima, e l'agente riceve comunque l'esito (ANT-009).
		const giveBack = () => enqueue(payload, finish);
		if (findVisiblePreview(payload)?.handOff(payload, giveBack)) return;
		giveBack();
	}

	/** Render chiesto da codice (R-AGA-18): stessa coda, un render alla volta. */
	function requestRender(request: PreviewRenderRequest): Promise<PreviewRenderAck | null> {
		const { promise, resolve } = Promise.withResolvers<PreviewRenderAck | null>();
		enqueue(
			{
				id: `agent-${crypto.randomUUID()}`,
				title: request.title || m.l10n_lab_remote_preview_default_title(),
				file_path: request.filePath,
				cwd: request.cwd,
				snapshot: request.snapshot,
				staticHtml: request.staticHtml
			},
			perfSpan('preview', 'agent render'),
			resolve
		);
		return promise;
	}

	async function processNext() {
		if (processing || queue.length === 0) return;
		processing = true;

		const item = queue.shift()!;
		currentItem = item;

		// Resta sotto l'attesa dello strumento (8s, 15s con snapshot): allo scadere non si
		// scrive alcun ack, cosi' l'agente riceve "non confermato" e non un falso errore
		// del suo codice quando la rete o le CDN sono lente.
		const expireAfter = (ms: number) => {
			if (timeoutTimer) clearTimeout(timeoutTimer);
			timeoutTimer = setTimeout(() => {
				if (currentItem?.id === item.id) {
					item.finish('timeout');
					item.ackSpan?.('timeout');
					item.settle?.(null);
					cleanupAndNext();
				}
			}, ms);
		};
		expireAfter(item.snapshot ? 14000 : 7000);

		const publishKey = `studio-render-host:${item.id}`;

		try {
			const rev = await invoke<GitRevContent>('preview_file', {
				projectPath: item.cwd,
				rel: item.file_path
			});

			if (!rev || !rev.exists || !rev.content.trim()) {
				item.finish('file missing');
				await writeAck(item.id, {
					version: 1,
					id: item.id,
					ok: false,
					errors: [
						{ message: m.l10n_lab_remote_render_file_missing({ path: item.file_path }) }
					],
					width: 0,
					height: 0
				});
				cleanupAndNext();
				return;
			}

			const size = /<meta name="studio-design-frame" content="(\d+)(?:\.\d+)? (\d+)(?:\.\d+)?">/.exec(rev.content);
			frameSize = size ? { width: Number(size[1]), height: Number(size[2]) } : { width: 1280, height: 800 };
			// Le prove di una tavola (SD-039) durano piu' di uno snapshot.
			if (rev.content.includes(`<meta name="${TRIAL_META}"`)) expireAfter(TRIAL_HOST_MS);

			// Librerie locali (D-P2) e precompilazione (PF-P3): il documento
			// pubblicato non nomina la rete e non carica Babel quando il codice
			// arriva gia' compilato.
			const served = await ensurePreviewVendorPublished();
			const prepared = preparePrototype(item.title, rev.content);
			let compiledJs: string | null = null;
			if (prepared.kind === 'component' && served) {
				const precompiled = await precompilePrototype(prepared.cleanedCode);
				compiledJs = precompiled.ok ? precompiled.code : null;
			}
			const wrapped = renderPreparedPrototype(prepared, item.title, {
				compiledJs,
				legacy: !served
			});
			const harness = buildPreviewHarnessScript(item.id, Boolean(item.snapshot), Boolean(item.staticHtml), {
				legacy: !served
			});
			const injected = injectPreviewHarness(wrapped, harness);

			const { url } = await invoke<{ url: string }>('studio_preview_publish', {
				key: publishKey,
				html: injected,
				legacy: !served
			});

			item.ackSpan = perfSpan('preview', 'iframe load to ack');
			currentFrameUrl = url;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			item.finish('error');
			await writeAck(item.id, {
				version: 1,
				id: item.id,
				ok: false,
				errors: [
					{ message: m.l10n_lab_remote_render_publish_failed({ error: msg }) }
				],
				width: 0,
				height: 0
			});
			cleanupAndNext();
		}
	}

	function cleanupAndNext() {
		if (timeoutTimer) {
			clearTimeout(timeoutTimer);
			timeoutTimer = null;
		}
		const staleItem = currentItem;
		currentItem = null;
		currentFrameUrl = '';

		if (staleItem) {
			const key = `studio-render-host:${staleItem.id}`;
			void invoke('lab_preview_unpublish', { key }).catch(() => {});
		}

		setTimeout(() => {
			processing = false;
			void processNext();
		}, 50);
	}

	async function writeAck(id: string, ack: unknown) {
		const item = currentItem?.id === id ? currentItem : null;
		if (item?.settle) {
			item.settle(ack as PreviewRenderAck);
			return;
		}
		try {
			await invoke('studio_preview_ack', { id, ack });
		} catch (err) {
			console.error('[PreviewRenderHost] Scrittura file ack fallita:', err);
		}
	}

	function handleWindowMessage(event: MessageEvent) {
		if (!currentItem || !iframeEl) return;
		if (event.source !== iframeEl.contentWindow) return;
		const data = event.data;
		if (!data || typeof data !== 'object') return;
		if (data.type !== 'studio-preview-ack' || data.id !== currentItem.id) return;

		if (timeoutTimer) {
			clearTimeout(timeoutTimer);
			timeoutTimer = null;
		}

		const item = currentItem;
		item.finish('hidden host');
		item.ackSpan?.(`${data.ok ? 'ok' : 'errors'} ${data.bytes ?? 0} byte`);
		void writeAck(currentItem.id, data).then(() => {
			cleanupAndNext();
		});
	}

	/**
	 * Una finestra modale o un prototipo che si prende il fuoco dentro l'iframe
	 * nascosto toglierebbe la tastiera a chi scrive: il fuoco torna dov'era.
	 */
	let lastFocused: HTMLElement | null = null;
	function rememberFocus(event: FocusEvent) {
		if (event.target instanceof HTMLElement && event.target !== iframeEl) lastFocused = event.target;
	}
	function keepFocus() {
		if (iframeEl && document.activeElement === iframeEl) lastFocused?.focus({ preventScroll: true });
	}

	onMount(() => {
		if (!isTauri()) return;

		window.addEventListener('focusin', rememberFocus);
		window.addEventListener('blur', keepFocus);

		window.addEventListener('message', handleWindowMessage);
		registerPreviewRenderer(requestRender);

		void listen<LanePreviewPayload>('preview://new', (e) => {
			// Le notifiche di Studio Design (`render: false`) non hanno nulla da disegnare.
			if (e.payload && e.payload.render !== false) void handlePreviewEvent(e.payload);
		}).then((un) => {
			unlistenPreview = un;
		});
	});

	onDestroy(() => {
		registerPreviewRenderer(null);
		disposePrecompileWorker();
		if (typeof window !== 'undefined') {
			window.removeEventListener('message', handleWindowMessage);
			window.removeEventListener('focusin', rememberFocus);
			window.removeEventListener('blur', keepFocus);
		}
		if (unlistenPreview) {
			unlistenPreview();
			unlistenPreview = null;
		}
		if (timeoutTimer) {
			clearTimeout(timeoutTimer);
			timeoutTimer = null;
		}
		if (currentItem) {
			const key = `studio-render-host:${currentItem.id}`;
			void invoke('lab_preview_unpublish', { key }).catch(() => {});
			currentItem.finish('destroyed');
			currentItem.settle?.(null);
			currentItem = null;
		}
		for (const pending of queue.splice(0)) {
			pending.finish('destroyed');
			pending.settle?.(null);
		}
	});
</script>

{#if currentFrameUrl}
	<!-- Dentro il viewport ma trasparente: Chromium sospende il rendering degli iframe
	     cross-origin fuori schermo e la cattura dello snapshot non terminerebbe mai. -->
	<iframe
		bind:this={iframeEl}
		src={currentFrameUrl}
		sandbox="allow-scripts"
		tabindex="-1"
		aria-hidden="true"
		title={m.l10n_lab_remote_render_host_title()}
		style="position: fixed; left: 0; top: 0; width: {frameSize.width}px; height: {frameSize.height}px; opacity: 0; pointer-events: none; z-index: -1; border: 0;"
	></iframe>
{/if}
