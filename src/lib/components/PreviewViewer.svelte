<script lang="ts">
	import { untrack, onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { invoke as invokeLocal, LOCAL_MACHINE, type UnlistenFn } from '#lib/backend/ipc.ts';
	import { joinProjectPath, pathKey } from '#lib/stores/projects.svelte.ts';
	import { wrapPrototypeCode } from '#lib/prototype/wrapper.ts';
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
	const backend = useProjectBackend();
	const { invoke, listen } = backend;

	let {
		projectPath,
		filePath,
		revision = 0,
		onClose
	}: {
		projectPath: string;
		filePath: string;
		revision?: number;
		onClose?: () => void;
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

	function handleFrameLoad(seq: number) {
		// Il primo documento di un file e' l'apertura, non un aggiornamento.
		if (frameLoadedSeq !== 0 && seq !== frameLoadedSeq) frameUpdatedSeq += 1;
		frameLoadedSeq = seq;
	}
	let loading = $state(true);
	let missing = $state(false);
	let loadError = $state<string | null>(null);
	let copied = $state(false);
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
	let codeLanguage = $derived.by(() => {
		if (isCurrentSvg) return 'xml';
		const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
		return ext === 'htm' ? 'html' : ext;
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
				readFile: () => invoke('preview_file', { projectPath: targetProject, rel: targetFile }),
				isSvg: (content) => isSvgFileName(targetFile) || isSvgContent(content),
				publish: async (publishKey, content) => {
					if (!force && content === currentRaw && currentFrameUrl) {
						return currentFrameUrl;
					}
					const title =
						targetFile.split('/').pop()?.replace(/\.[^/.]+$/, '') || m.preview_default_doc_title();
					// Servito dal server loopback di questa macchina (IMP-011): la
					// pagina è HTML puro, il file resta letto sulla macchina del progetto.
					const { url } = await invokeLocal<{ url: string }>('studio_preview_publish', {
						key: publishKey,
						html: wrapPrototypeCode(title, content)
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
			if (normDetailProj !== normProj && !normProj.startsWith(normDetailProj) && !normDetailProj.startsWith(normProj)) {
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

	function handleWindowFocus() {
		scheduleAutoRefresh();
	}

	async function copyCode() {
		if (!rawContent) return;
		try {
			await navigator.clipboard.writeText(rawContent);
			copied = true;
			setTimeout(() => {
				copied = false;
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
		if (isNewKey) frameLoadedSeq = 0;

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
		<div class="code-view">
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
	}

	.preview-title {
		min-width: 0;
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
		justify-content: center;
		align-items: stretch;
		overflow: hidden;
		padding: var(--space-2);
	}

	.preview-frame {
		height: 100%;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
	}

	/* Il riquadro porta bordo e sfondo: l'iframe in caricamento e' trasparente. */
	.preview-frame-box {
		position: relative;
		display: flex;
		height: 100%;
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
