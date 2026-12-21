<!--
  PreviewSurface.svelte — Superficie di anteprima a due modalita' (Desktop e Mobile).
  - Desktop (>=960px): colonna docked affiancata alla chat, toolbar completa, zoom,
    switcher dimensioni dispositivo per prototipi HTML (390 / 820 / fit), toggle sorgente con copia.
  - Mobile (<960px): foglio a tutto schermo sopra la chat, barra superiore con pulsante indietro (>=44px),
    pan/zoom con gesti touch e pulsanti galleggianti di supporto, safe-area, blocco scroll sottostante.
-->
<script lang="ts">
	import { t } from '../../i18n.ts';
	import { buildSandboxedSvgDocument } from '#lib/editor/svgSandbox.ts';
	import PanZoom from '#lib/ui/PanZoom.svelte';
	import MermaidDiagram from '#lib/agent/components/MermaidDiagram.svelte';
	import {
		IconClose,
		IconChevronLeft,
		IconZoomIn,
		IconZoomOut,
		IconReset,
		IconPhone,
		IconTablet,
		IconMachine,
		IconRefresh,
		IconViewCode,
		IconViewPreview,
		IconCopy,
		IconCheck,
		IconWarning
	} from '../../icons.ts';
	import {
		getPreviewContext,
		type PreviewStore
	} from '../../preview.svelte.ts';

	let {
		preview: propStore,
		expandPreview = false,
		onToggleExpand
	}: {
		preview?: PreviewStore;
		expandPreview?: boolean;
		onToggleExpand?: () => void;
	} = $props();

	const contextStore = getPreviewContext();
	const store = $derived(propStore ?? contextStore);

	// Da 1024px l'anteprima si affianca alla chat (R-REM-07, R-REM-14).
	let isDesktop = $state(
		typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
	);

	$effect(() => {
		if (typeof window === 'undefined') return;
		const mql = window.matchMedia('(min-width: 1024px)');
		const handler = (e: MediaQueryListEvent) => {
			isDesktop = e.matches;
		};
		mql.addEventListener('change', handler);
		return () => mql.removeEventListener('change', handler);
	});

	// Superficie e pulsante Indietro della vista mobile: servono al trap del fuoco.
	let surfaceEl = $state<HTMLDivElement | null>(null);
	let backBtnEl = $state<HTMLButtonElement | null>(null);

	// Isolamento del fuoco nel foglio mobile a tutto schermo: all'apertura il
	// fuoco va a Indietro, Tab resta nella superficie e alla chiusura torna da
	// dove era partito. In affiancata l'anteprima non e' un foglio e non
	// intercetta nulla; il contenuto dell'iframe resta intatto.
	$effect(() => {
		const surface = surfaceEl;
		const back = backBtnEl;
		if (!surface || !back || isDesktop || !store?.isOpen) return;

		const previous =
			document.activeElement instanceof HTMLElement ? document.activeElement : null;

		const focusables = (): HTMLElement[] =>
			Array.from(
				surface.querySelectorAll<HTMLElement>(
					'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])'
				)
			).filter((el) => !el.hasAttribute('data-focus-end') && el.getClientRects().length > 0);

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Tab') return;
			const list = focusables();
			if (list.length === 0) {
				event.preventDefault();
				return;
			}
			const active = document.activeElement;
			const first = list[0];
			const last = list[list.length - 1];
			if (!surface.contains(active)) {
				event.preventDefault();
				(first ?? back).focus({ preventScroll: true });
				return;
			}
			if (event.shiftKey && active === first) {
				event.preventDefault();
				(last ?? back).focus({ preventScroll: true });
			} else if (!event.shiftKey && active === last) {
				event.preventDefault();
				(first ?? back).focus({ preventScroll: true });
			}
		};

		// Anche il fuoco uscito dall'iframe con Tab rientra nella superficie.
		const handleFocusIn = (event: FocusEvent) => {
			const target = event.target;
			if (target instanceof Node && surface.contains(target)) return;
			if (store?.isOpen) back.focus({ preventScroll: true });
		};

		back.focus({ preventScroll: true });
		surface.addEventListener('keydown', handleKeyDown);
		document.addEventListener('focusin', handleFocusIn);

		return () => {
			surface.removeEventListener('keydown', handleKeyDown);
			document.removeEventListener('focusin', handleFocusIn);
			const active = document.activeElement;
			const focusLost = !active || active === document.body || surface.contains(active);
			if (focusLost && previous?.isConnected && !surface.contains(previous)) {
				previous.focus({ preventScroll: true });
			}
		};
	});

	interface PanZoomHandle {
		zoomIn(): void;
		zoomOut(): void;
		reset(): void;
	}

	// Riferimento a PanZoom
	let panZoomRef = $state<PanZoomHandle | null>(null);
	let zoomScale = $state(1);

	// Errori di rendering Mermaid
	let mermaidError = $state<string | null>(null);
	let mermaidReady = $state(false);

	// Stato copia sorgente
	let copied = $state(false);
	let copyTimeout: ReturnType<typeof setTimeout> | null = null;

	const current = $derived(store?.current);
	const kind = $derived(current?.kind ?? 'mermaid');
	const title = $derived(current?.title ?? t('artifactKindUnknown'));
	const content = $derived(current?.content ?? '');

	const kindBadge = $derived.by(() => {
		switch (kind) {
			case 'mermaid':
				return t('artifactKindDiagram');
			case 'svg':
				return t('artifactKindSvg');
			case 'html':
				return t('artifactKindHtml');
			default:
				return t('artifactKindUnknown');
		}
	});

	async function copySource(): Promise<void> {
		if (!content) return;
		try {
			await navigator.clipboard.writeText(content);
			copied = true;
			if (copyTimeout) clearTimeout(copyTimeout);
			copyTimeout = setTimeout(() => {
				copied = false;
			}, 2000);
		} catch {
			// Fallback o permesso negato
		}
	}

	function handleKeyDown(e: KeyboardEvent): void {
		if (!store?.isOpen) return;
		const target = e.target;
		if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return;

		// Esc chiude
		if (e.key === 'Escape') {
			e.preventDefault();
			store.close();
			return;
		}

		// Tasti zoom solo per diagrammi e SVG (e quando non si visualizza il sorgente)
		if (!store.showSource && (kind === 'mermaid' || kind === 'svg')) {
			if (e.key === '+' || e.key === '=') {
				e.preventDefault();
				panZoomRef?.zoomIn();
			} else if (e.key === '-' || e.key === '_') {
				e.preventDefault();
				panZoomRef?.zoomOut();
			} else if (e.key === '0') {
				e.preventDefault();
				panZoomRef?.reset();
			}
		}
	}

	function handleRetry(): void {
		if (!store) return;
		if (kind === 'html' && current?.content) {
			void store.reloadHtml();
		} else if (current) {
			void store.open({
				kind: current.kind,
				title: current.title,
				content: current.content,
				bytes: current.bytes,
				messageId: current.messageId
			});
		}
	}
</script>

<svelte:window onkeydown={handleKeyDown} />

<!-- Resta montata anche da chiusa: l'iframe conserva lo stato del prototipo fino a
     una nuova anteprima (R-REM-07). -->
	{#if store && current}
		<div
			bind:this={surfaceEl}
			class="preview-surface"
			class:desktop={isDesktop}
			class:mobile={!isDesktop}
			class:expanded={expandPreview}
			class:closed={!store.isOpen}
			class:kind-mermaid={kind === 'mermaid'}
			class:kind-svg={kind === 'svg'}
			class:kind-html={kind === 'html'}
			role={!isDesktop ? 'dialog' : undefined}
			aria-modal={!isDesktop && store.isOpen ? 'true' : undefined}
			aria-label="{kindBadge}: {title}"
			aria-hidden={!store.isOpen}
		>
		{#if isDesktop}
			<!-- ============================================================ -->
			<!-- VISTA DESKTOP (Docked column beside transcript)             -->
			<!-- ============================================================ -->
			<header class="desktop-toolbar">
				<div class="toolbar-left">
					<span class="kind-pill">{kindBadge}</span>
					<span class="toolbar-title" title={title}>{title}</span>
				</div>

				<div class="toolbar-center">
					{#if !store.showSource && (kind === 'mermaid' || kind === 'svg')}
						<div class="zoom-controls">
							<button
								type="button"
								class="tool-btn ui-press"
								onclick={() => panZoomRef?.zoomOut()}
								title="{t('previewZoomOut')} (-)"
								aria-label="{t('previewZoomOut')}"
							>
								<IconZoomOut />
							</button>

							<span class="zoom-level font-mono tabular-nums">
								{Math.round(zoomScale * 100)}%
							</span>

							<button
								type="button"
								class="tool-btn ui-press"
								onclick={() => panZoomRef?.zoomIn()}
								title="{t('previewZoomIn')} (+)"
								aria-label="{t('previewZoomIn')}"
							>
								<IconZoomIn />
							</button>

							<button
								type="button"
								class="tool-btn ui-press"
								onclick={() => panZoomRef?.reset()}
								title="{t('previewResetZoom')} (0)"
								aria-label="{t('previewResetZoom')}"
							>
								<IconReset />
							</button>
						</div>
					{:else if !store.showSource && kind === 'html'}
						<div class="device-switcher">
							<button
								type="button"
								class="device-btn ui-press"
								class:active={store.deviceMode === 'phone'}
								onclick={() => (store.deviceMode = 'phone')}
								title={t('previewPhone')}
								aria-label={t('previewPhone')}
							>
								<IconPhone />
							</button>
							<button
								type="button"
								class="device-btn ui-press"
								class:active={store.deviceMode === 'tablet'}
								onclick={() => (store.deviceMode = 'tablet')}
								title={t('previewTablet')}
								aria-label={t('previewTablet')}
							>
								<IconTablet />
							</button>
							<button
								type="button"
								class="device-btn ui-press"
								class:active={store.deviceMode === 'fit'}
								onclick={() => (store.deviceMode = 'fit')}
								title={t('previewFit')}
								aria-label={t('previewFit')}
							>
								<IconMachine />
							</button>
						</div>

						<button
							type="button"
							class="tool-btn ui-press"
							onclick={() => void store.reloadHtml()}
							title={t('previewReload')}
							aria-label={t('previewReload')}
						>
							<IconRefresh />
						</button>
					{/if}
				</div>

				<div class="toolbar-right">
					<button
						type="button"
						class="tool-btn ui-press"
						class:active={store.showSource}
						onclick={() => (store.showSource = !store.showSource)}
						title={store.showSource ? t('previewHideSource') : t('previewViewSource')}
						aria-label={store.showSource ? t('previewHideSource') : t('previewViewSource')}
					>
						{#if store.showSource}
							<IconViewPreview />
						{:else}
							<IconViewCode />
						{/if}
					</button>

					{#if store.showSource}
						<button
							type="button"
							class="tool-btn copy-btn ui-press"
							onclick={copySource}
							title={copied ? t('previewCopied') : t('previewCopySource')}
							aria-label={copied ? t('previewCopied') : t('previewCopySource')}
						>
							{#if copied}
								<IconCheck />
							{:else}
								<IconCopy />
							{/if}
						</button>
					{/if}

					{#if onToggleExpand}
						<button
							type="button"
							class="tool-btn expand-btn ui-press"
							onclick={onToggleExpand}
							title={expandPreview ? t('previewShowChat') : t('previewExpand')}
							aria-label={expandPreview ? t('previewShowChat') : t('previewExpand')}
						>
							{#if expandPreview}
								<IconZoomOut />
							{:else}
								<IconZoomIn />
							{/if}
						</button>
					{/if}
					<button
						type="button"
						class="tool-btn close-btn ui-press"
						onclick={() => store.close()}
						title="{t('previewClose')} (Esc)"
						aria-label="{t('previewClose')}"
					>
						<IconClose />
					</button>
				</div>
			</header>

			<!-- Corpo del contenuto Desktop -->
			<div class="preview-body">
				{#if store.isLoading}
					<div class="loading-state">
						<span class="spinner" aria-hidden="true"></span>
						<p>{t('previewLoading')}</p>
					</div>
				{:else if store.error}
					<div class="error-state">
						<span class="error-icon"><IconWarning /></span>
						<p class="error-msg">{store.error}</p>
						<button type="button" class="retry-btn ui-press" onclick={handleRetry}>
							<IconRefresh />
							<span>{t('previewRetry')}</span>
						</button>
					</div>
				{:else if store.showSource}
					<div class="source-viewport">
						<pre class="source-code font-mono"><code>{content}</code></pre>
					</div>
				{:else}
					<!-- Render visuale per tipo -->
					{#if kind === 'mermaid'}
						<div class="canvas-wrap">
							<PanZoom bind:this={panZoomRef} bind:scale={zoomScale} label={title}>
								<div class="panzoom-content">
									<MermaidDiagram source={content} bind:error={mermaidError} bind:ready={mermaidReady} />
								</div>
							</PanZoom>
							{#if mermaidError}
								<div class="mermaid-error-overlay">
									<div class="error-banner">
										<IconWarning />
										<span>{t('previewErrorInvalidMermaid')}: {mermaidError}</span>
									</div>
									<pre class="error-source font-mono"><code>{content}</code></pre>
								</div>
							{/if}
						</div>
					{:else if kind === 'svg'}
						<div class="canvas-wrap">
							<PanZoom bind:this={panZoomRef} bind:scale={zoomScale} label={title}>
								<div class="panzoom-content svg-wrapper">
									<iframe
										sandbox=""
										srcdoc={buildSandboxedSvgDocument(content)}
										title={title}
										class="svg-frame"
									></iframe>
								</div>
							</PanZoom>
						</div>
					{:else if kind === 'html'}
						<div class="html-container" class:device-phone={store.deviceMode === 'phone'} class:device-tablet={store.deviceMode === 'tablet'}>
							{#if store.previewUrl}
								<iframe
									sandbox="allow-scripts"
									src={store.previewUrl}
									title={title}
									class="html-frame"
								></iframe>
							{/if}
						</div>
					{/if}
				{/if}
			</div>

		{:else}
			<!-- ============================================================ -->
			<!-- VISTA MOBILE (Full-screen overlay sheet)                     -->
			<!-- ============================================================ -->
			<header class="mobile-topbar">
				<button
					bind:this={backBtnEl}
					type="button"
					class="mobile-back-btn ui-press"
					onclick={() => store.close()}
					title={t('previewBack')}
					aria-label={t('previewBack')}
				>
					<IconChevronLeft />
				</button>

				<div class="mobile-title-group">
					<span class="kind-pill">{kindBadge}</span>
					<span class="mobile-title" title={title}>{title}</span>
				</div>

				<div class="mobile-actions">
					{#if kind === 'html' && !store.showSource}
						<button
							type="button"
							class="mobile-action-btn ui-press"
							onclick={() => void store.reloadHtml()}
							title={t('previewReload')}
							aria-label={t('previewReload')}
						>
							<IconRefresh />
						</button>
					{/if}

					<button
						type="button"
						class="mobile-action-btn ui-press"
						class:active={store.showSource}
						onclick={() => (store.showSource = !store.showSource)}
						title={store.showSource ? t('previewHideSource') : t('previewViewSource')}
						aria-label={store.showSource ? t('previewHideSource') : t('previewViewSource')}
					>
						{#if store.showSource}
							<IconViewPreview />
						{:else}
							<IconViewCode />
						{/if}
					</button>

					{#if store.showSource}
						<button
							type="button"
							class="mobile-action-btn ui-press"
							onclick={copySource}
							title={copied ? t('previewCopied') : t('previewCopySource')}
							aria-label={copied ? t('previewCopied') : t('previewCopySource')}
						>
							{#if copied}
								<IconCheck />
							{:else}
								<IconCopy />
							{/if}
						</button>
					{/if}
				</div>
			</header>

			<!-- Contenuto Mobile -->
			<div class="mobile-body">
				{#if store.isLoading}
					<div class="loading-state">
						<span class="spinner" aria-hidden="true"></span>
						<p>{t('previewLoading')}</p>
					</div>
				{:else if store.error}
					<div class="error-state">
						<span class="error-icon"><IconWarning /></span>
						<p class="error-msg">{store.error}</p>
						<button type="button" class="retry-btn ui-press" onclick={handleRetry}>
							<IconRefresh />
							<span>{t('previewRetry')}</span>
						</button>
					</div>
				{:else if store.showSource}
					<div class="source-viewport">
						<pre class="source-code font-mono"><code>{content}</code></pre>
					</div>
				{:else}
					<!-- Vista visuale mobile -->
					{#if kind === 'mermaid'}
						<div class="canvas-wrap mobile-canvas">
							<PanZoom bind:this={panZoomRef} bind:scale={zoomScale} label={title}>
								<div class="panzoom-content">
									<MermaidDiagram source={content} bind:error={mermaidError} bind:ready={mermaidReady} />
								</div>
							</PanZoom>

							{#if mermaidError}
								<div class="mermaid-error-overlay">
									<div class="error-banner">
										<IconWarning />
										<span>{t('previewErrorInvalidMermaid')}: {mermaidError}</span>
									</div>
									<pre class="error-source font-mono"><code>{content}</code></pre>
								</div>
							{/if}

							<!-- Pulsanti galleggianti di zoom secondari per mobile -->
							<div class="mobile-floating-zoom">
								<button
									type="button"
									class="floating-zoom-btn ui-press"
									onclick={() => panZoomRef?.zoomIn()}
									aria-label={t('previewZoomIn')}
								>
									<IconZoomIn />
								</button>
								<button
									type="button"
									class="floating-zoom-btn ui-press"
									onclick={() => panZoomRef?.zoomOut()}
									aria-label={t('previewZoomOut')}
								>
									<IconZoomOut />
								</button>
								<button
									type="button"
									class="floating-zoom-btn ui-press"
									onclick={() => panZoomRef?.reset()}
									aria-label={t('previewResetZoom')}
								>
									<IconReset />
								</button>
							</div>
						</div>
					{:else if kind === 'svg'}
						<div class="canvas-wrap mobile-canvas">
							<PanZoom bind:this={panZoomRef} bind:scale={zoomScale} label={title}>
								<div class="panzoom-content svg-wrapper">
									<iframe
										sandbox=""
										srcdoc={buildSandboxedSvgDocument(content)}
										title={title}
										class="svg-frame"
									></iframe>
								</div>
							</PanZoom>

							<div class="mobile-floating-zoom">
								<button
									type="button"
									class="floating-zoom-btn ui-press"
									onclick={() => panZoomRef?.zoomIn()}
									aria-label={t('previewZoomIn')}
								>
									<IconZoomIn />
								</button>
								<button
									type="button"
									class="floating-zoom-btn ui-press"
									onclick={() => panZoomRef?.zoomOut()}
									aria-label={t('previewZoomOut')}
								>
									<IconZoomOut />
								</button>
								<button
									type="button"
									class="floating-zoom-btn ui-press"
									onclick={() => panZoomRef?.reset()}
									aria-label={t('previewResetZoom')}
								>
									<IconReset />
								</button>
							</div>
						</div>
					{:else if kind === 'html'}
						<div class="mobile-html-container">
							{#if store.previewUrl}
								<iframe
									sandbox="allow-scripts"
									src={store.previewUrl}
									title={title}
									class="mobile-html-frame"
								></iframe>
								<!-- Il Tab dall'iframe sandbox non risale alla pagina.
								     Intercetta il passaggio prima della barra del browser. -->
								<button
									type="button"
									class="sr-only"
									data-focus-end
									tabindex={store.isOpen ? 0 : -1}
									onfocus={() => backBtnEl?.focus({ preventScroll: true })}
									onclick={() => store.close()}
								>{t('previewBack')}</button>
							{/if}
						</div>
					{/if}
				{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	/* ============================================================ */
	/* LAYOUT GENERALE E CONTENITORI                                */
	/* ============================================================ */
	.preview-surface {
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		background: var(--bg-base);
		color: var(--ink);
		user-select: none;
	}

	/* DESKTOP (Docked column beside transcript) */
	.preview-surface.desktop {
		flex: 0 0 55%;
		width: 55%;
		min-width: 360px;
		height: 100%;
		border-left: 1px solid var(--line);
		overflow: hidden;
		position: relative;
		z-index: 10;
	}

	.preview-surface.closed:not(.mobile) {
		display: none;
	}

	.preview-surface.desktop.expanded {
		flex: 1 1 auto;
		width: 100%;
	}

	/* La sidebar macchine occupa 390px: nei desktop stretti una seconda
	   colonna taglierebbe i controlli. L'anteprima occupa allora il solo
	   pannello chat, senza coprire l'elenco delle conversazioni. */
	@container (max-width: 800px) {
		.preview-surface.desktop {
			position: absolute;
			inset: 0;
			width: 100%;
			min-width: 0;
			z-index: 30;
		}
	}

	/* MOBILE (schermo intero sopra la chat). Larga quanto la vista, non 100vw:
	   con una barra di scorrimento visibile 100vw sporgerebbe e la pagina si
	   allargherebbe (R-REM-27). Chiusa resta montata (stato dell'artefatto,
	   R-REM-07) ma invisibile: niente fuoco ne' scorrimento la' dentro. */
	.preview-surface.mobile {
		position: fixed;
		top: var(--app-top, 0px);
		left: 0;
		right: 0;
		height: var(--app-height, 100dvh);
		z-index: 35;
		overflow: clip;
		overscroll-behavior: contain;
		touch-action: pan-y;
		padding-left: env(safe-area-inset-left, 0px);
		padding-right: env(safe-area-inset-right, 0px);
		transform: translate3d(0, 0, 0);
		opacity: 1;
		pointer-events: auto;
		transition:
			transform var(--dur-move) var(--ease-out),
			opacity var(--dur-move) var(--ease-out);
	}

	.preview-surface.mobile.closed {
		transform: translate3d(100%, 0, 0);
		opacity: 0;
		pointer-events: none;
		visibility: hidden;
		transition:
			transform var(--dur-gesture) var(--ease-out),
			opacity var(--dur-gesture) var(--ease-out),
			visibility 0s linear var(--dur-gesture);
	}

	@media (prefers-reduced-motion: reduce) {
		.preview-surface.mobile,
		.preview-surface.mobile.closed {
			transition: none;
		}
	}
	/* ============================================================ */
	/* DESKTOP TOOLBAR                                              */
	/* ============================================================ */
	.desktop-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 48px;
		height: auto;
		padding: var(--space-2) var(--space-3);
		flex-wrap: wrap;
		border-bottom: 1px solid var(--line);
		background: var(--bg-raised);
		flex-shrink: 0;
		gap: var(--space-2, 8px);
	}

	.toolbar-left {
		display: flex;
		align-items: center;
		gap: var(--space-2, 8px);
		min-width: 0;
		flex: 1 1 auto;
	}

	.kind-pill {
		font-size: var(--text-xs, 11px);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		padding: 2px 6px;
		border-radius: var(--radius-sm, 4px);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		flex-shrink: 0;
	}

	.kind-mermaid .kind-pill {
		color: var(--brand-ink);
		border-color: color-mix(in oklch, var(--brand) 30%, transparent);
	}

	.kind-svg .kind-pill {
		color: var(--ink-muted);
		border-color: var(--line);
	}

	.kind-html .kind-pill {
		color: var(--ink-muted);
		border-color: var(--line);
	}

	.toolbar-title {
		font-size: var(--text-sm, 13px);
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.toolbar-center {
		display: flex;
		align-items: center;
		gap: var(--space-2, 8px);
		flex-shrink: 0;
	}

	.zoom-controls {
		display: flex;
		align-items: center;
		gap: 2px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 6px);
		padding: 2px;
	}

	.zoom-level {
		font-size: var(--text-xs, 11px);
		padding: 0 6px;
		min-width: 44px;
		text-align: center;
		color: var(--ink-muted);
	}

	.device-switcher {
		display: flex;
		align-items: center;
		gap: 2px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 6px);
		padding: 2px;
	}

	.device-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 28px;
		border: none;
		background: transparent;
		color: var(--ink-muted);
		border-radius: var(--radius-sm, 4px);
		cursor: pointer;
		transition: background-color 0.15s, color 0.15s;
	}

	.device-btn:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.device-btn.active {
		color: var(--ink);
		background: var(--bg-raised);
		box-shadow: none;
	}

	.toolbar-right {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}

	.tool-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--ink-muted);
		border-radius: var(--radius-md, 6px);
		cursor: pointer;
		transition: background-color 0.15s, color 0.15s, border-color 0.15s;
	}

	.tool-btn:hover {
		color: var(--ink);
		background: var(--bg-hover);
		border-color: var(--line);
	}

	.tool-btn.active {
		color: var(--brand-ink);
		background: color-mix(in oklch, var(--brand) 15%, transparent);
		border-color: color-mix(in oklch, var(--brand) 30%, transparent);
	}

	.close-btn:hover {
		color: var(--danger);
		background: color-mix(in oklab, var(--danger) 12%, transparent);
		border-color: color-mix(in oklab, var(--danger) 25%, transparent);
	}

	/* ============================================================ */
	/* MOBILE TOPBAR                                                */
	/* ============================================================ */
	.mobile-topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 52px;
		padding: max(var(--space-1, 4px), env(safe-area-inset-top, 0px)) var(--space-2, 8px) var(--space-1, 4px);
		border-bottom: 1px solid var(--line);
		background: var(--bg-raised);
		flex-shrink: 0;
		gap: var(--space-2, 8px);
	}

	.mobile-back-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		border: none;
		background: transparent;
		color: var(--ink);
		border-radius: var(--radius-md, 8px);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.mobile-back-btn:active {
		background: var(--bg-hover);
	}

	.mobile-title-group {
		display: flex;
		align-items: center;
		gap: var(--space-2, 8px);
		min-width: 0;
		flex: 1 1 auto;
	}

	.mobile-title {
		font-size: var(--text-sm, 14px);
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.mobile-actions {
		display: flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
	}

	.mobile-action-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		border: none;
		background: transparent;
		color: var(--ink-muted);
		border-radius: var(--radius-md, 8px);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.mobile-action-btn:active,
	.mobile-action-btn.active {
		color: var(--ink);
		background: var(--bg-hover);
	}

	/* ============================================================ */
	/* CORPO CONTENUTI                                              */
	/* ============================================================ */
	.preview-body,
	.mobile-body {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		position: relative;
		overflow: hidden;
		background: var(--bg-base);
	}

	.mobile-body {
		padding-bottom: max(var(--space-2, 8px), var(--safe-bottom, 0px));
	}

	.loading-state,
	.error-state {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: var(--space-4, 16px);
		text-align: center;
		gap: var(--space-3, 12px);
		color: var(--ink-muted);
	}

	.error-icon {
		color: var(--ink-muted);
		width: 32px;
		height: 32px;
	}

	.error-msg {
		max-width: 400px;
		font-size: var(--text-sm, 13px);
		line-height: 1.5;
	}

	.retry-btn {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2, 8px);
		padding: var(--space-2, 8px) var(--space-3, 14px);
		min-height: 44px;
		border-radius: var(--radius-md, 6px);
		border: 1px solid var(--line);
		background: var(--bg-raised);
		color: var(--ink);
		font-size: var(--text-sm, 13px);
		font-weight: 500;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.retry-btn:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
	}

	/* SORGENTE */
	.source-viewport {
		flex: 1;
		min-height: 0;
		overflow: auto;
		background: var(--bg-sunken);
		padding: var(--space-3, 14px);
		user-select: text;
	}

	.source-code {
		margin: 0;
		font-size: var(--text-xs, 12px);
		line-height: 1.5;
		color: var(--ink);
		white-space: pre-wrap;
		word-break: break-all;
	}

	/* CANVAS PANZOOM */
	.canvas-wrap {
		flex: 1;
		min-height: 0;
		position: relative;
		overflow: hidden;
		display: flex;
	}

	.panzoom-content {
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-4, 20px);
		box-sizing: border-box;
		min-width: 100%;
		min-height: 100%;
	}

	.svg-wrapper {
		width: 100%;
		height: 100%;
		min-width: 400px;
		min-height: 400px;
		pointer-events: none;
	}

	.svg-frame {
		width: 100%;
		height: 100%;
		min-width: 400px;
		min-height: 400px;
		border: none;
		pointer-events: none;
		background: transparent;
	}

	.mermaid-error-overlay {
		position: absolute;
		inset: 0;
		background: var(--bg-base);
		display: flex;
		flex-direction: column;
		z-index: 5;
		padding: var(--space-3, 14px);
		gap: var(--space-3, 12px);
		overflow: auto;
		user-select: text;
	}

	.error-banner {
		display: flex;
		align-items: center;
		gap: var(--space-2, 8px);
		padding: var(--space-2, 8px) var(--space-3, 12px);
		border-radius: var(--radius-md, 6px);
		background: color-mix(in oklab, var(--danger) 15%, transparent);
		border: 1px solid color-mix(in oklab, var(--danger) 30%, transparent);
		color: var(--danger);
		font-size: var(--text-sm, 13px);
	}

	.error-source {
		margin: 0;
		padding: var(--space-3, 12px);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 6px);
		font-size: var(--text-xs, 12px);
		line-height: 1.5;
		overflow: auto;
		color: var(--ink);
	}

	/* HTML PROTOTYPE CONTAINER */
	.html-container {
		flex: 1;
		min-height: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--bg-sunken);
		padding: var(--space-3, 12px);
		box-sizing: border-box;
		overflow: auto;
	}

	.html-frame {
		width: 100%;
		height: 100%;
		border: none;
		/* Tela di una pagina web: chiara come nel browser finche' la pagina non sceglie. */
		background: Canvas;
		color-scheme: light;
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-overlay);
		transition: width var(--dur-move) var(--ease-out);
	}

	.html-container.device-phone .html-frame {
		width: 390px;
		height: 100%;
		border-radius: 20px;
		border: 4px solid var(--line-strong);
	}

	.html-container.device-tablet .html-frame {
		width: 820px;
		max-width: 100%;
		height: 100%;
		border-radius: 14px;
		border: 4px solid var(--line-strong);
	}

	.mobile-html-container {
		flex: 1;
		min-height: 0;
		display: flex;
		background: Canvas;
		color-scheme: light;
	}

	.mobile-html-frame {
		width: 100%;
		height: 100%;
		border: none;
		display: block;
	}

	/* FLOATING ZOOM BUTTONS (Mobile secondary affordance) */
	.mobile-floating-zoom {
		position: absolute;
		right: 16px;
		bottom: calc(var(--safe-bottom, 0px) + 16px);
		display: flex;
		flex-direction: column;
		gap: 8px;
		z-index: 10;
	}

	.floating-zoom-btn {
		width: 44px;
		height: 44px;
		border-radius: 50%;
		border: 1px solid var(--line-strong);
		background: var(--bg-raised);
		color: var(--ink);
		box-shadow: var(--shadow-overlay);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.floating-zoom-btn:active {
		transform: scale(0.94);
		background: var(--bg-hover);
	}

	.spinner {
		width: 24px;
		height: 24px;
		border: 2px solid var(--line);
		border-top-color: var(--ink);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
