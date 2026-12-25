<script lang="ts">
	import { untrack, onDestroy, type Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { invoke as invokeLocal, LOCAL_MACHINE, type UnlistenFn } from '#lib/backend/ipc.ts';
	import { joinProjectPath, pathKey } from '#lib/stores/projects.svelte.ts';
	import { preparePrototype, renderPreparedPrototype } from '#lib/prototype/wrapper.ts';
	import { buildPreviewHarnessScript, injectPreviewHarness } from '#lib/prototype/harness.ts';
	import { ensurePreviewVendorPublished } from '#lib/prototype/vendor.ts';
	import { precompilePrototype } from '#lib/prototype/precompile.ts';
	import {
		PendingPreviewAck,
		registerVisiblePreview,
		type PreviewRenderPayload
	} from '#lib/prototype/renderOwnership.ts';
	import { perfSpan } from '#lib/perf.ts';
	import { previewFileChanged, type PreviewFileStamp } from '#lib/prototype/focusReload.ts';
	import { previewShortcuts } from '#lib/shortcuts/previewShortcuts.ts';
	import { buildSandboxedSvgDocument, isSvgFileName, isSvgContent } from '#lib/editor/svgSandbox.ts';
	import { colorizeCode } from '#lib/agent/markdown.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { IconCheck, IconClose, IconCopy, IconExternalLink } from '#lib/icons.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import { loadPreview } from './previewLoad';
	import PreviewFrameStatus from './PreviewFrameStatus.svelte';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';
	const backend = useProjectBackend();
	const { invoke, listen } = backend;

	let {
		projectPath,
		filePath,
		revision = 0,
		onClose,
		origin = null,
		headerExtra
	}: {
		projectPath: string;
		filePath: string;
		revision?: number;
		onClose?: () => void;
		/** Macchina che ha prodotto l'anteprima (R-MI-96); `null` se non nota. */
		origin?: string | null;
		headerExtra?: Snippet;
	} = $props();

	let rawContent = $state('');
	let htmlDoc = $state('');
	// I prototipi HTML non passano da `srcdoc`: l'iframe erediterebbe la CSP
	// dell'app (script solo da 'self') e i CDN di React/Babel non caricherebbero.
	// Il server di anteprima loopback li serve con una CSP propria.
	let frameUrl = $state('');
	// L'URL resta lo stesso a ogni ripubblicazione: senza ricreare l'iframe
	// «Ricarica» mostrerebbe ancora il documento precedente.
	let publishSeq = $state(0);
	// L'iframe ricreato resta vuoto finche' React e Babel dai CDN non hanno
	// montato il prototipo: `load` dice quando mostrarlo e quando confermare
	// l'aggiornamento.
	let frameLoadedSeq = $state(0);
	let frameUpdatedSeq = $state(0);
	const frameRendering = $derived(!!frameUrl && frameLoadedSeq !== publishSeq);
	let iframeEl = $state<HTMLIFrameElement | null>(null);

	// Conferma all'agente (PF-P2): quando `studio_preview` chiede l'esito di
	// questo file e la superficie e' montata, il documento si pubblica con
	// l'harness e l'ack parte da quell'iframe, cioe' da quello che l'utente
	// vede. L'host nascosto resta per quando la superficie non c'e' (ANT-009).
	const pendingAck = new PendingPreviewAck();
	// Sotto l'attesa dell'host nascosto (7 s, 14 s con snapshot): se questa
	// scheda non conferma, l'host ha ancora tempo di disegnare lui.
	const VISIBLE_ACK_MS = 4000;
	const VISIBLE_ACK_SNAPSHOT_MS = 8000;
	let ackSpan: ((outcome?: string) => void) | null = null;
	// Impronta dell'ultimo contenuto letto (PF-P6): al fuoco della finestra il
	// file si rilegge solo se e' cambiata.
	let loadedStamp: PreviewFileStamp | null = null;

	function handleFrameLoad(seq: number) {
		// Il primo documento di un file e' l'apertura, non un aggiornamento.
		if (frameLoadedSeq !== 0 && seq !== frameLoadedSeq) frameUpdatedSeq += 1;
		frameLoadedSeq = seq;
	}
	let loading = $state(true);
	let missing = $state(false);
	let loadError = $state<string | null>(null);
	let copied = $state(false);
	// Il riscontro «Copiato» vive 1,5 s: senza timer tracciato continuerebbe a
	// scrivere stato dopo lo smontaggio o su un file diverso.
	let copyTimer: ReturnType<typeof setTimeout> | null = null;
	let viewMode = $state<'preview' | 'code'>('preview');
	// Viewport responsive per testare il prototipo a larghezze diverse.
	type Device = 'desktop' | 'tablet' | 'mobile';
	const DEVICE_WIDTHS: Record<Device, string> = {
		desktop: '100%',
		tablet: '768px',
		mobile: '390px'
	};
	let device = $state<Device>('desktop');
	let isCurrentSvg = $derived(isSvgFileName(filePath) || isSvgContent(rawContent));
	let fileName = $derived(filePath.split('/').pop() ?? filePath);

	const viewOptions = $derived([
		{ value: 'preview' as const, label: m.preview_mode_preview() },
		{ value: 'code' as const, label: m.preview_mode_code() }
	]);
	const deviceOptions = $derived([
		{ value: 'desktop' as const, label: m.preview_device_desktop(), ariaLabel: m.preview_device_desktop_aria() },
		{ value: 'tablet' as const, label: m.preview_device_tablet(), ariaLabel: m.preview_device_tablet_aria() },
		{ value: 'mobile' as const, label: m.preview_device_mobile(), ariaLabel: m.preview_device_mobile_aria() }
	]);

	// Vista codice: stessa evidenziazione Monaco dei blocchi della chat, ma a
	// pagina intera e senza la cornice a fisarmonica del transcript.
	let colorizedHtml = $state<string | null>(null);
	let codeViewEl = $state<HTMLElement | null>(null);
	let codeLanguage = $derived.by(() => {
		if (isCurrentSvg) return 'xml';
		const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
		return ext === 'htm' ? 'html' : ext;
	});
	// Il file nuovo si legge dall'inizio anche quando la vista codice resta
	// montata: il contenitore non viene ricreato, quindi lo scorrimento vecchio
	// resterebbe altrimenti al centro del file nuovo.
	$effect(() => {
		void filePath;
		requestAnimationFrame(() => {
			if (codeViewEl) {
				codeViewEl.scrollTop = 0;
				codeViewEl.scrollLeft = 0;
			}
		});
	});

	$effect(() => {
		if (viewMode !== 'code' || !rawContent) {
			colorizedHtml = null;
			return;
		}
		const text = rawContent;
		const lang = codeLanguage;
		let cancelled = false;
		colorizeCode(text, lang)
			.then((html) => {
				if (!cancelled) colorizedHtml = html;
			})
			.catch(() => {
				if (!cancelled) colorizedHtml = null;
			});
		return () => {
			cancelled = true;
		};
	});

	// Contatore dei caricamenti e chiave pubblicata a video: un caricamento
	// superato (altro file, «Ricarica» ripetuto, componente smontato) non tocca
	// lo stato e non ripubblica la chiave vecchia (vedi previewLoad.ts).
	let loadSeq = 0;
	let activeKey = '';
	let publishedKey: string | null = null;
	let lastLoadedKey = '';
	let refreshTimer: ReturnType<typeof setTimeout> | null = null;

	function scheduleAutoRefresh() {
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = setTimeout(() => {
			refreshTimer = null;
			void load(false);
		}, 150);
	}

	async function load(force = false) {
		const seq = ++loadSeq;
		const isCurrent = () => seq === loadSeq;
		const targetProject = projectPath;
		const targetFile = filePath;
		const key = `studio-preview:${targetProject}:${targetFile}`;

		const currentRaw = rawContent;
		const currentFrameUrl = frameUrl;
		const currentHtmlDoc = htmlDoc;

		if (force || (!currentRaw && !currentFrameUrl && !currentHtmlDoc)) {
			loading = true;
		}
		loadError = null;
		try {
			const result = await loadPreview({
				key,
				isCurrent,
				currentKey: () => activeKey,
				readFile: async () => {
					// Impronta accanto al contenuto (PF-P6): al fuoco della finestra
					// basta questa lettura leggera per sapere se rileggere.
					loadedStamp = await invoke<PreviewFileStamp>('preview_file_mtime', {
						projectPath: targetProject,
						rel: targetFile
					}).catch(() => null);
					return invoke('preview_file', { projectPath: targetProject, rel: targetFile });
				},
				isSvg: (content) => isSvgFileName(targetFile) || isSvgContent(content),
				publish: async (publishKey, content) => {
					if (!force && content === currentRaw && currentFrameUrl) {
						return currentFrameUrl;
					}
					const title =
						targetFile.split('/').pop()?.replace(/\.[^/.]+$/, '') || m.preview_default_doc_title();
					// Librerie locali (D-P2) e TSX gia' compilato (PF-P3): il
					// documento non chiede nulla alla rete e non carica Babel.
					const served = await ensurePreviewVendorPublished();
					const prepared = preparePrototype(title, content);
					let compiledJs: string | null = null;
					if (prepared.kind === 'component' && served) {
						const precompiled = await precompilePrototype(prepared.cleanedCode);
						compiledJs = precompiled.ok ? precompiled.code : null;
					}
					let html = renderPreparedPrototype(prepared, title, { compiledJs, legacy: !served });
					const ackId = pendingAck.id;
					if (ackId) {
						html = injectPreviewHarness(
							html,
							buildPreviewHarnessScript(ackId, pendingAck.snapshot, false, { legacy: !served })
						);
					}
					// Servito dal server loopback di questa macchina (IMP-011): la
					// pagina è HTML puro, il file resta letto sulla macchina del progetto.
					const { url } = await invokeLocal<{ url: string }>('studio_preview_publish', {
						key: publishKey,
						html,
						legacy: !served
					});
					publishedKey = publishKey;
					return url;
				},
				unpublish: (staleKey) => {
					if (publishedKey === staleKey) publishedKey = null;
					void invokeLocal('lab_preview_unpublish', { key: staleKey }).catch(() => {});
				}
			});
			if (!result) return;
			if (result.kind === 'missing') {
				missing = true;
				rawContent = '';
				htmlDoc = '';
				frameUrl = '';
			} else if (result.kind === 'svg') {
				if (!force && result.content === currentRaw && currentHtmlDoc) {
					return;
				}
				missing = false;
				rawContent = result.content;
				htmlDoc = buildSandboxedSvgDocument(result.content);
				frameUrl = '';
			} else {
				if (!force && result.content === currentRaw && currentFrameUrl) {
					return;
				}
				missing = false;
				rawContent = result.content;
				htmlDoc = '';
				frameUrl = result.url;
				publishSeq += 1;
			}
		} catch (e) {
			if (!isCurrent()) return;
			// Conserviamo l'errore reale per non confondere errori di I/O con file mancante
			loadError = m.ui_previewviewer_errore_durante_il_caricamento_del_file_value1_71d5({ value1: String(e) });
			rawContent = '';
			htmlDoc = '';
			frameUrl = '';
		} finally {
			if (isCurrent()) loading = false;
		}
	}

	function normalizePath(p: string): string {
		return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
	}

	function handleGitRefresh(e: Event) {
		const detail = (e as CustomEvent<{ projectPath?: string; filePath?: string }>)?.detail;
		if (detail?.projectPath) {
			const normDetailProj = normalizePath(detail.projectPath);
			const normProj = normalizePath(projectPath);
			const within = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);
			if (!within(normProj, normDetailProj) && !within(normDetailProj, normProj)) {
				return;
			}
		}
		if (detail?.filePath) {
			const normDetailFile = detail.filePath.replace(/\\/g, '/').toLowerCase();
			const normTargetFile = filePath.replace(/\\/g, '/').toLowerCase();
			if (!normDetailFile.endsWith(normTargetFile) && !normTargetFile.endsWith(normDetailFile)) {
				return;
			}
		}
		scheduleAutoRefresh();
	}

	async function handleWindowFocus() {
		// Un file gia' a video non si rilegge a ogni fuoco: su un progetto di
		// un'altra macchina vorrebbe dire trasferirlo ogni volta (PF-P6).
		let changed = true;
		if (projectPath && filePath && loadedStamp) {
			try {
				const stamp = await invoke<PreviewFileStamp>('preview_file_mtime', {
					projectPath,
					rel: filePath
				});
				changed = previewFileChanged(loadedStamp, stamp);
			} catch {
				// Impronta non disponibile: si rilegge, come prima.
				changed = true;
			}
		}
		if (changed) scheduleAutoRefresh();
	}

	async function copyCode() {
		if (!rawContent) return;
		try {
			await navigator.clipboard.writeText(rawContent);
			copied = true;
			if (copyTimer) clearTimeout(copyTimer);
			copyTimer = setTimeout(() => {
				copied = false;
				copyTimer = null;
			}, 1500);
		} catch {
			// Accesso agli appunti non consentito o non disponibile
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			const t = e.target as HTMLElement | null;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
				return;
			}
			onClose?.();
		}
	}
	/**
	 * Il file del prototipo cambia anche senza un nuovo `studio_preview`
	 * (`studio_preview` riscrive lo stesso file, l'agente lo modifica, l'altra
	 * macchina lo tocca). Stessa regola dell'editor (`Editor.svelte`), filtrata
	 * su questo file: si ricarica da soli invece di mostrare una copia ferma
	 * (F16, MI-14).
	 */
	function handleFileChanged(changedPath: string) {
		const target = joinProjectPath(projectPath, filePath);
		if (pathKey(changedPath) !== pathKey(target)) return;
		scheduleAutoRefresh();
	}

	$effect(() => {
		if (!projectPath || !filePath) return;
		let active = true;
		let unlisten: UnlistenFn | null = null;
		void listen<{ path: string }>('studio://file-changed', (event) => {
			if (!active) return;
			const changed = event.payload?.path;
			if (changed) handleFileChanged(changed);
		}).then((stop) => {
			if (active) unlisten = stop;
			else stop();
		});
		return () => {
			active = false;
			unlisten?.();
		};
	});

	$effect(() => {
		if (!projectPath || !filePath || backend.machine === LOCAL_MACHINE) return;
		let active = true;
		let unlisten: UnlistenFn | null = null;
		// Il link ha perso qualche evento (ripresa): si rilegge il file invece
		// di restare su una versione che l'altra macchina ha gia' cambiato.
		void backend.listenResync(() => {
			if (active) scheduleAutoRefresh();
		}).then((stop) => {
			if (active) unlisten = stop;
			else stop();
		});
		return () => {
			active = false;
			unlisten?.();
		};
	});

	// Superficie visibile per questo prototipo (PF-P2): se l'host nascosto deve
	// confermare l'esito di un file che questa scheda mostra, prende in carico
	// lui la richiesta invece di far disegnare un secondo documento. Accetta
	// solo in vista anteprima; se smonta, passa alla vista codice o non
	// conferma in tempo, la richiesta torna all'host (ANT-009).
	$effect(() => {
		const pPath = projectPath;
		const fPath = filePath;
		const canRender = viewMode === 'preview';
		if (!pPath || !fPath || !canRender) return;
		const unregister = registerVisiblePreview({
			machine: backend.machine,
			projectPath: pPath,
			filePath: fPath,
			handOff: (payload: PreviewRenderPayload, giveBack) => {
				if (viewMode !== 'preview') return false;
				pendingAck.accept(payload, giveBack, payload.snapshot ? VISIBLE_ACK_SNAPSHOT_MS : VISIBLE_ACK_MS);
				ackSpan = perfSpan('preview', 'iframe load to ack');
				void load(true).then(() => {
					// File sparito, SVG o errore: qui non c'e' un documento con
					// l'harness, quindi decide l'host come prima.
					if (pendingAck.id !== payload.id) return;
					if (missing || loadError || isCurrentSvg || !frameUrl) pendingAck.release();
				});
				return true;
			}
		});
		return () => {
			unregister();
			// Smontata o passata alla vista codice: la conferma aperta torna all'host.
			pendingAck.release();
		};
	});

	// Esito dell'harness dell'iframe visibile (PF-P2): stesso file di ack che
	// scriveva l'host nascosto, con i byte scaricati dalla rete (PF-0.4).
	$effect(() => {
		function handleAckMessage(event: MessageEvent) {
			const data = event.data;
			if (!data || typeof data !== 'object' || data.type !== 'studio-preview-ack') return;
			if (!iframeEl || event.source !== iframeEl.contentWindow) return;
			if (typeof data.id !== 'string' || !pendingAck.settle(data.id)) return;
			ackSpan?.(`${data.ok ? 'ok' : 'errors'} ${data.bytes ?? 0} byte`);
			ackSpan = null;
			void invokeLocal('studio_preview_ack', { id: data.id, ack: data }).catch((err) => {
				console.error('[PreviewViewer] Scrittura ack fallita:', err);
			});
		}
		window.addEventListener('message', handleAckMessage);
		return () => window.removeEventListener('message', handleAckMessage);
	});

	$effect(() => {
		const pPath = projectPath;
		const fPath = filePath;
		const rev = revision;
		if (!pPath || !fPath) return;

		const key = `studio-preview:${pPath}:${fPath}`;
		activeKey = key;

		const isNewKey = key !== lastLoadedKey;
		const prevKeyToUnpublish = isNewKey && publishedKey && publishedKey !== key ? publishedKey : null;
		if (prevKeyToUnpublish) {
			void invokeLocal('lab_preview_unpublish', { key: prevKeyToUnpublish }).catch(() => {});
			publishedKey = null;
		}
		lastLoadedKey = key;
		if (isNewKey) {
			frameLoadedSeq = 0;
			// Il file e' cambiato sotto lo stesso pannello: il riscontro del
			// file precedente non vale piu'.
			copied = false;
			if (copyTimer) {
				clearTimeout(copyTimer);
				copyTimer = null;
			}
		}

		untrack(() => {
			void load(isNewKey);
		});

		window.addEventListener('git-status-refresh', handleGitRefresh);
		window.addEventListener('focus', handleWindowFocus);

		return () => {
			if (refreshTimer) {
				clearTimeout(refreshTimer);
				refreshTimer = null;
			}
			window.removeEventListener('git-status-refresh', handleGitRefresh);
			window.removeEventListener('focus', handleWindowFocus);
			loadSeq++;
		};
	});

	onDestroy(() => {
		if (refreshTimer) {
			clearTimeout(refreshTimer);
			refreshTimer = null;
		}
		if (copyTimer) {
			clearTimeout(copyTimer);
			copyTimer = null;
		}
		loadSeq++;
		activeKey = '';
		if (publishedKey) {
			void invokeLocal('lab_preview_unpublish', { key: publishedKey }).catch(() => {});
			publishedKey = null;
		}
	});
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="preview-viewer">
	<!-- Testata fusa da 32 px: prende il posto di quella della colonna (D7). -->
	<div class="preview-toolbar">
		<span class="preview-title" title={filePath}>{fileName}</span>

		<Segmented
			options={viewOptions}
			value={viewMode}
			ariaLabel={m.preview_view_mode()}
			onChange={(mode) => (viewMode = mode)}
		/>

		{#if viewMode === 'preview'}
			<Segmented
				options={deviceOptions}
				value={device}
				ariaLabel={m.preview_device_group()}
				onChange={(next) => (device = next)}
			/>
		{/if}

		<span class="toolbar-spacer"></span>

		<OriginSeal machine={origin} size={12} />
		{@render headerExtra?.()}

		<Tooltip text={m.ui_previewviewer_copia_il_codice_sorgente_negli_appunti_3dc5()} placement="bottom">
			<button
				type="button"
				class="ui-button ui-button-ghost"
				onclick={copyCode}
				aria-label={m.ui_previewviewer_copia_codice_sorgente_negli_appunti_360b()}
			>
				{#if copied}<IconCheck /> {m.preview_copied()}{:else}<IconCopy /> {m.context_menu_item_copy()}{/if}
			</button>
		</Tooltip>
		{#if frameUrl && viewMode === 'preview'}
			<!-- Stesso URL loopback dell'iframe: nel browser di sistema si usano
			     i suoi strumenti di sviluppo e le larghezze reali. -->
			<Tooltip text={m.preview_open_browser()} placement="bottom">
				<button
					type="button"
					class="ui-button ui-button-ghost"
					onclick={() => void openExternalUrl(frameUrl)}
					aria-label={m.preview_open_browser()}
				><IconExternalLink /> {m.preview_open_browser_short()}</button>
			</Tooltip>
		{/if}
		<Tooltip text={m.preview_reload_aria()} placement="bottom">
			<button type="button" class="ui-button ui-button-ghost" onclick={() => void load(true)}>
				{m.preview_reload()}
			</button>
		</Tooltip>
		<button
			type="button"
			class="icon-btn"
			onclick={() => onClose?.()}
			aria-label={m.ui_previewviewer_chiudi_anteprima_d65a()}
		><IconClose /></button>
	</div>

	{#if loading}
		<div class="center-note">
			<StatusMark status="running" />
			<span>{m.ui_previewviewer_caricamento_prototipo_a97b()}</span>
		</div>
	{:else if missing}
		<div class="center-note">{m.ui_previewviewer_file_non_trovato_952c()} {filePath}</div>
	{:else if loadError}
		<div class="center-note error" role="alert">
			<span>{loadError}</span>
			<button type="button" class="ui-button ui-button-secondary" onclick={() => void load(true)}>
				{m.preview_retry()}
			</button>
		</div>
	{:else if viewMode === 'code'}
		<div class="code-view" bind:this={codeViewEl}>
			{#if colorizedHtml}
				<pre class="code-pre">{@html colorizedHtml}</pre>
			{:else}
				<pre class="code-pre">{rawContent}</pre>
			{/if}
		</div>
	{:else}
		<div class="preview-stage">
			<!-- sandbox isolata: per file SVG 'allow-scripts' e' severamente disabilitato (sandbox=""),
			     mentre per prototipi UI e' attivo 'allow-scripts' ma MAI 'allow-same-origin'.
			     In nessun caso l'iframe ha accesso a IPC o al DOM dell'app. -->
			{#if isCurrentSvg}
				<iframe
					class="preview-frame"
					style:width={DEVICE_WIDTHS[device]}
					sandbox=""
					title={m.preview_frame_title({ path: filePath })}
					srcdoc={htmlDoc}
				></iframe>
			{:else if frameUrl}
				<div class="preview-frame-box" style:width={DEVICE_WIDTHS[device]}>
					{#key publishSeq}
						<iframe
							bind:this={iframeEl}
							use:previewShortcuts
							class="preview-frame"
							class:is-loading={frameRendering}
							sandbox="allow-scripts"
							title={m.preview_frame_title({ path: filePath })}
							src={frameUrl}
							onload={() => handleFrameLoad(publishSeq)}
						></iframe>
					{/key}
					<PreviewFrameStatus rendering={frameRendering} updatedSeq={frameUpdatedSeq} />
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.preview-viewer {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		background: var(--bg-sunken);
	}

	/* Stessa testata dell'editor e del Task Editor: 32 px sul pozzo, linea sotto. */
	.preview-toolbar {
		height: 32px;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 0 var(--space-1) 0 var(--space-3);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
		/* Su una corsia stretta i controlli scorrono invece di allargare la
		   testata; la scrollbar resta nascosta per non superare i 32 px. */
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}

	.preview-toolbar::-webkit-scrollbar {
		display: none;
	}

	.preview-title {
		min-width: 0;
		flex-shrink: 1;
		max-width: 25ch;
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

	.preview-toolbar .ui-button {
		--icon-size: 12px;
		gap: var(--space-1);
	}

	.preview-stage {
		flex: 1;
		display: flex;
		justify-content: safe center;
		align-items: stretch;
		/* La larghezza del dispositivo e' fissa (768/390): in una colonna piu'
		   stretta la tela scorre, non taglia il prototipo. */
		overflow: auto;
		padding: var(--space-2);
	}

	.preview-frame {
		height: 100%;
		/* La larghezza del dispositivo non si comprime: la tela scorre. */
		flex: none;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
	}

	/* Il riquadro porta bordo e sfondo: l'iframe in caricamento e' trasparente. */
	.preview-frame-box {
		position: relative;
		display: flex;
		height: 100%;
		flex: none;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
		overflow: hidden;
	}

	.preview-frame-box .preview-frame {
		width: 100%;
		border: none;
		border-radius: 0;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.preview-frame-box .preview-frame.is-loading {
		opacity: 0;
	}

	.code-view {
		flex: 1;
		overflow: auto;
		padding: var(--space-3) var(--space-4);
		background: var(--bg-sunken);
	}

	.code-pre {
		margin: 0;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		line-height: 1.5;
		color: var(--ink);
		white-space: pre;
		tab-size: 2;
		user-select: text;
	}

	.center-note {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-body);
	}

	.center-note.error {
		flex-direction: column;
		color: var(--danger);
	}
</style>
