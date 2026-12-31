<script lang="ts">
	import { onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	// CodeBlock: blocco di codice per le risposte dell'assistente con evidenziazione
	// sintattica Monaco, intestazione a fisarmonica (accordion) e copia rapida.
	// Il codice scorre con il transcript (nessun tetto di altezza interno).
	import { colorizeCode, getCachedColorizedCode, detectFilePathBlock, type FilePathItem } from '../markdown';
	import { agentUiHooks, chatOnScreen, hasAgentUiHooks } from '../ui-context';
	import { inView } from './inView.ts';
	import { IconChevronRight, IconCheck, IconFile, IconCopy, IconViewCode, IconFileImage } from '#lib/icons.ts';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import SvgPreview from '#lib/editor/SvgPreview.svelte';
	import ContentCard from './ContentCard.svelte';
	import { parseSvgBlock } from './svgBlock.ts';
	import { Lingering } from '../motionState.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import MermaidCard from './MermaidCard.svelte';
	let {
		lang = '',
		text = '',
		onOpenFile
	}: {
		lang?: string;
		text: string;
		onOpenFile?: (path: string) => void;
	} = $props();

	let collapsed = $state(false);
	let hasToggled = $state(false);
	let copied = $state(false);
	let copiedItemIndex = $state<number | null>(null);
	let colorizedHtml = $state<string | null>(null);
	let visible = $state(false);
	const onScreen = chatOnScreen();

	const openLinger = new Lingering<true>();
	// Il blocco nasce aperto (collapsed = false): il fold parte gia' disteso.
	openLinger.shown = true;

	$effect(() => {
		openLinger.update(!collapsed ? true : undefined);
	});

	onDestroy(() => {
		openLinger.dispose();
	});
	const hooks = agentUiHooks();
	const hasFileActions = hasAgentUiHooks();
	const normalizedLang = $derived((lang ?? '').trim().toLowerCase());
	const displayLang = $derived(normalizedLang || m.code_block_fallback_lang());
	// Conteggio righe rapido con indexOf('\n') senza allocare array di stringhe
	const lineCount = $derived.by(() => {
		if (!text) return 0;
		let count = 1;
		let pos = -1;
		while ((pos = text.indexOf('\n', pos + 1)) !== -1) {
			count++;
		}
		return count;
	});
	const lineLabel = $derived(m.chat_lines_count({ count: lineCount }));
	const filePathItems = $derived(onOpenFile || hasFileActions ? detectFilePathBlock(text, normalizedLang) : null);

	// I blocchi ```mermaid si mostrano come diagramma. Finche' la sorgente non
	// si disegna (streaming in corso o sintassi errata) resta visibile il codice.
	const isMermaid = $derived(normalizedLang === 'mermaid' || normalizedLang === 'mmd');
	// Un SVG intero e valido si vede disegnato (GRA-017); incompleto o errato resta codice.
	const svg = $derived(normalizedLang === 'svg' ? parseSvgBlock(text) : null);
	let showSource = $state(false);
	const svgMeta = $derived.by(() => {
		if (!svg) return '';
		const bytes = new TextEncoder().encode(text).length;
		const size = bytes < 1024 ? `${bytes} B` : `${i18n.formatNumber(Math.round(bytes / 102.4) / 10)} kB`;
		return svg.width && svg.height ? `${Math.round(svg.width)} × ${Math.round(svg.height)} · ${size}` : size;
	});

	// Evidenziazione asincrona tramite Monaco:
	// - se gia' in cache LRU, applica immediatamente senza attese;
	// - altrimenti applica throttle trailing (~250ms) per non ricolorare
	//   a ogni singolo token durante lo streaming, mostrando il testo grezzo.
	$effect(() => {
		const currentText = text;
		const currentLang = normalizedLang;
		if (!currentText || !currentLang || filePathItems) {
			colorizedHtml = null;
			return;
		}

		const cached = getCachedColorizedCode(currentText, currentLang);
		if (cached) {
			colorizedHtml = cached;
			return;
		}

		// Nell'attesa si vede il testo corrente, non i colori di quello vecchio.
		colorizedHtml = null;
		// Fuori vista o a chat nascosta il testo resta grezzo (PERF-022).
		if (!visible || !onScreen()) return;
		let cancelled = false;
		const timer = setTimeout(() => {
			colorizeCode(currentText, currentLang)
				.then((html) => {
					if (!cancelled) {
						colorizedHtml = html;
					}
				})
				.catch(() => {
					if (!cancelled) {
						colorizedHtml = null;
					}
				});
		}, 250);

		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});

	async function handleCopy(e: MouseEvent) {
		e.stopPropagation();
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => {
				copied = false;
			}, 1500);
		} catch {
			// Clipboard non accessibile nel contesto corrente
		}
	}

	async function handleCopyItem(e: MouseEvent, itemRaw: string, index: number) {
		e.stopPropagation();
		try {
			await navigator.clipboard.writeText(itemRaw);
			copiedItemIndex = index;
			setTimeout(() => {
				if (copiedItemIndex === index) copiedItemIndex = null;
			}, 1500);
		} catch {
			// Clipboard non accessibile
		}
	}

	function toggleCollapse() {
		hasToggled = true;
		collapsed = !collapsed;
	}
</script>

{#snippet copyButton()}
	<button type="button" class="cc-act" onclick={handleCopy} title={m.ui_codeblock_copia_codice_negli_appunti_d9e1()}>
		{#if copied}
			<span class="copied-indicator"><IconCheck aria-hidden="true" />{m.browser_copied()}</span>
		{:else}
			{m.context_menu_item_copy()}
		{/if}
	</button>
{/snippet}

{#snippet source()}
	<!-- Un solo <pre>: colorare non deve ricreare il nodo osservato. -->
	<pre class="code-pre" class:colorized={colorizedHtml} {@attach inView((next) => (visible = next))}>{#if colorizedHtml}{@html colorizedHtml}{:else}{text}{/if}</pre>
{/snippet}

{#if isMermaid}
	<MermaidCard {text} />
{:else if svg}
	<ContentCard icon={showSource ? IconViewCode : IconFileImage} title="SVG" meta={svgMeta}>
		{#snippet actions()}
			<button type="button" class="cc-act" aria-pressed={showSource} onclick={() => (showSource = !showSource)}>
				{showSource ? m.content_card_drawing() : m.code_block_show_code()}
			</button>
			{@render copyButton()}
		{/snippet}
		{#if showSource}
			{@render source()}
		{:else}
			<!-- L'iframe sandbox non si misura: le proporzioni vengono dal sorgente. -->
			<div class="svg-stage" style:aspect-ratio={svg.width && svg.height ? `${svg.width} / ${svg.height}` : undefined} style:max-width={svg.width ? `${Math.max(svg.width, 160)}px` : undefined}>
				<SvgPreview content={text} title="SVG" />
			</div>
		{/if}
	</ContentCard>
{:else if filePathItems}
	<div class="file-chips-block">
		{#each filePathItems as item, idx}
			<div class="file-chip-row">
				<button
					type="button"
					class="chat-badge chat-badge--file file-chip-btn"
					title={m.l10n_agentcmp_open_in_editor({
						file: item.line ? `${item.path}:${item.line}` : item.path
					})}
					onclick={() => onOpenFile ? onOpenFile(item.path) : hooks.openFile(item.path, item.line)}
				>
					<span class="chat-badge-glyph" aria-hidden="true"><IconFile /></span>
					<span class="chat-badge-name">{item.path}{item.line ? `:${item.line}` : ''}</span>
				</button>
				<Tooltip text={m.ui_codeblock_copia_percorso_negli_appunti_d113()}>
					<button
						type="button"
						class="file-chip-copy"
						aria-label={m.ui_codeblock_copia_percorso_negli_appunti_d113()}
						onclick={(e) => handleCopyItem(e, item.raw, idx)}
					>
						{#if copiedItemIndex === idx}
							<span class="copied-indicator"><IconCheck aria-hidden="true" /></span>
						{:else}
							<IconCopy aria-hidden="true" />
						{/if}
					</button>
				</Tooltip>
			</div>
		{/each}
	</div>
{:else}
	<!-- `.code-block` resta il gancio per chi lo addensa (coda dei task). -->
	<div class="code-block">
	<ContentCard>
		{#snippet heading()}
			<button
				type="button"
				class="header-toggle"
				onclick={toggleCollapse}
				aria-expanded={!collapsed}
				title={collapsed ? m.code_block_expand() : m.code_block_collapse()}
			>
				<span class="chevron" class:expanded={!collapsed} aria-hidden="true"><IconChevronRight /></span>
				<span class="code-lang">{displayLang}</span>
				{#if lineCount > 1}
					<span class="line-badge">{lineLabel}</span>
				{/if}
			</button>
		{/snippet}
		{#snippet actions()}
			{@render copyButton()}
		{/snippet}
		{#if openLinger.shown !== undefined}
			<div class={!hasToggled ? undefined : (openLinger.leaving ? 'tray-out' : 'tray-in')}>
				<div class="tray-fold-inner">
					{@render source()}
				</div>
			</div>
		{/if}
	</ContentCard>
	</div>
{/if}

<style>
	.code-block {
		margin: var(--space-2) 0;
	}

	.code-block > :global(.content-card) {
		margin: 0;
	}

	.file-chips-block {
		margin: var(--space-2) 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-1);
		max-width: 100%;
	}

	.file-chip-row {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		max-width: 100%;
		min-width: 0;
	}

	.file-chip-btn {
		min-width: 0;
		cursor: pointer;
	}

	.file-chip-btn:hover {
		background: var(--bg-active);
	}

	.file-chip-btn:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.file-chip-copy {
		--icon-size: 13px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-1);
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		cursor: pointer;
		transition: var(--transition-control);
		flex-shrink: 0;
	}

	.file-chip-copy:hover {
		color: var(--ink);
		background: var(--bg-hover);
		border-color: var(--line);
	}

	.header-toggle {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: 1;
		min-width: 0;
		padding: 4px 0;
		background: transparent;
		border: none;
		cursor: pointer;
		text-align: left;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		user-select: none;
	}
	.header-toggle:hover {
		color: var(--ink);
	}

	.chevron {
		--icon-size: 12px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 10px;
		flex-shrink: 0;
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.chevron.expanded {
		transform: rotate(90deg);
	}

	.code-lang {
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		font-weight: 550;
		text-transform: lowercase;
		color: var(--ink);
		/* Un nome di linguaggio lungo non deve spingere fuori la copia. */
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	.line-badge {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.copied-indicator {
		--icon-size: 13px;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--brand-ink);
		font-weight: 500;
	}

	.svg-stage {
		width: 100%;
		min-height: 80px;
		max-height: 360px;
		height: 240px;
		margin: 0 auto;
		padding: var(--space-3);
		box-sizing: border-box;
	}

	.svg-stage[style*='aspect-ratio'] {
		height: auto;
	}

	.code-pre {
		margin: 0;
		padding: 11px 12px;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		line-height: 1.6;
		overflow-x: auto;
		/* Il gesto orizzontale resta nel blocco e non naviga la cronologia. */
		overscroll-behavior-x: contain;
		white-space: pre;
		user-select: text;
	}
</style>
