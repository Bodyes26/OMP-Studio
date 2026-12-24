<!--
  ToolGroup.svelte v2 (Gate R32 - C10, C11).
  Raggruppa una sequenza di chiamate tool e passaggi di ragionamento (thinking).

  Dal vivo:
  - Intestazione 'Al lavoro · N chiamate · X,Y s' con shimmer sul testo.
  - Ultime cinque attività in flusso, con riga '⋯ N attività precedenti' per espandere tutto.
  - Nessuno scorrimento concorrente: l'elenco cresce nel transcript.

  A fine gruppo:
  - Riga riepilogo '✓ N chiamate · X,Y s' + conteggi per categoria + totali +a −d + errori,
    chiusa di default e senza altezza massima interna.
  - Clic su qualsiasi riga (dal vivo o nel riepilogo) espande inline il corpo del renderer esistente.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssistantEntry, ToolEntry } from '../session.svelte';
	import { IconCheck, IconChevronRight, IconClose, IconQuote } from '#lib/icons.ts';
	import { rendererFor } from './registry';
	import { stopwatchNow, subscribeStopwatch } from './stopwatch.svelte';
	import { chatReveal } from '../motion';
	import { type ToolCategory } from './categories';
	import {
		batchRows,
		buildToolGroupRows,
		commandCitation,
		thinkingText,
		isGroupOpen,
		summarizeRows,
		visibleGroupRows,
		LIVE_WINDOW_SIZE,
		type ToolGroupRow
	} from './toolGroup';
	import CategoryIcon from './parts/CategoryIcon.svelte';
	import WritePreview from './parts/WritePreview.svelte';
	import JsonBlock from './parts/JsonBlock.svelte';
	import RowBoundary from '../components/RowBoundary.svelte';
	import Markdown from '../components/Markdown.svelte';
	import { lexMarkdown } from '../markdown';
	import { asRecord, formatElapsed, str } from './types';
	import { chatOnScreen } from '../ui-context';
	import { isSvgFileName } from '#lib/editor/svgSandbox.ts';
	import { isMermaidFileName } from '#lib/mermaidSvg.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { isRemoteOrigin } from '#lib/agent/origin.ts';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';

	export type ToolGroupEntry = ToolEntry | AssistantEntry;

	let {
		entries,
		activeAssistantId = null,
		liveTurn = false
	}: {
		entries: ToolGroupEntry[];
		activeAssistantId?: number | null;
		/** Gruppo del turno ancora attivo, anche fra una chiamata e l'altra. */
		liveTurn?: boolean;
	} = $props();

	// Identificazione degli elementi
	const toolEntries = $derived(entries.filter((e): e is ToolEntry => e.kind === 'tool'));
	const assistantEntries = $derived(entries.filter((e): e is AssistantEntry => e.kind === 'assistant'));

	// Stato di attività
	const isToolRunning = $derived(toolEntries.some((e) => e.running));
	const isStreamingThinking = $derived(
		activeAssistantId != null && assistantEntries.some((e) => e.id === activeAssistantId)
	);
	const isLive = $derived(liveTurn || isToolRunning || isStreamingThinking);

	// Anteprime dei file SVG e Mermaid scritti nel gruppo. Stanno fuori
	// dall'elenco per restare visibili anche a gruppo compresso, come omp le
	// mostra sotto la card del file. Gli argomenti di `write` arrivano completi
	// con `tool_execution_start`: niente render parziali.
	const writePreviews = $derived.by(() => {
		const out: { id: number; path: string; kind: 'svg' | 'mermaid'; content: string; origin?: string }[] = [];
		for (const entry of toolEntries) {
			if (entry.toolName !== 'write' || entry.result?.isError === true) continue;
			const content = str(entry.args.content);
			const path =
				str(asRecord(entry.result?.details)?.resolvedPath) ?? str(entry.args.path) ?? str(entry.args.file);
			if (!content || !path) continue;
			const kind = isSvgFileName(path) ? 'svg' : isMermaidFileName(path) ? 'mermaid' : null;
			if (kind) out.push({ id: entry.id, path, kind, content, origin: entry.origin });
		}
		return out;
	});

	// Cronometro condiviso: attivo mentre c'è attività in corso
	const onScreen = chatOnScreen();
	$effect(() => {
		if (!isLive || !onScreen()) return;
		return subscribeStopwatch();
	});
	/** Nella chat nascosta il cronometro resta sull'ultimo valore, senza rincorrere quello di un'altra. */
	const elapsedNow = () => (onScreen() ? stopwatchNow() : untrack(stopwatchNow));

	// Calcolo della durata complessiva
	const durationLabel = $derived.by(() => {
		if (entries.length === 0) return formatElapsed(0);
		const startTimes = toolEntries.map((e) => e.startedAt).filter((t) => typeof t === 'number' && t > 0);
		if (startTimes.length === 0) return formatElapsed(0);
		const start = Math.min(...startTimes);
		if (isLive) {
			const now = elapsedNow();
			return formatElapsed(Math.max(0, now - start));
		}
		const endTimes = toolEntries
			.map((e) => e.endedAt ?? e.startedAt)
			.filter((t): t is number => typeof t === 'number' && t > 0);
		const end = endTimes.length > 0 ? Math.max(...endTimes) : start;
		return formatElapsed(Math.max(0, end - start));
	});

	// Modello puro: righe, batch, riepilogo e finestra dal vivo.
	const rowItems = $derived(buildToolGroupRows(entries, activeAssistantId));

	// Stato dell'apertura del gruppo: storico chiuso, dal vivo aperto;
	// la scelta manuale dell'utente vince sempre.
	let manualExpanded = $state<boolean | null>(null);
	let showAllLive = $state(false);
	const bodyOpen = $derived(isGroupOpen(isLive, manualExpanded));
	const windowed = $derived(visibleGroupRows(rowItems, { live: isLive, showAllLive }));
	const visibleBatches = $derived(batchRows(windowed.visible));

	const runningItems = $derived(rowItems.filter((item) => item.running));
	const waitingOnly = $derived(
		!isStreamingThinking && runningItems.length > 0 &&
		runningItems.every((item) => item.summary.category === 'wait')
	);
	const liveLabel = $derived(waitingOnly ? runningItems[0].summary.label : m.chat_v2_tools_working());

	// Conteggi aggregati per il riepilogo finale
	const categoryOrder: ToolCategory[] = ['read', 'search', 'web', 'run', 'edit', 'think', 'wait', 'other'];
	const summaryStats = $derived(summarizeRows(rowItems));

	// Testi localizzati per conteggio chiamate (il ragionamento non è una chiamata)
	const totalCallsCount = $derived(summaryStats.callCount);
	const callsCountText = $derived(
		totalCallsCount === 1
			? m.chat_v2_tools_calls_one()
			: m.chat_v2_tools_calls_many({ count: totalCallsCount })
	);

	function categoryTooltip(cat: ToolCategory, count: number): string {
		switch (cat) {
			case 'read':
				return count === 1 ? m.chat_v2_tools_cat_read_one() : m.chat_v2_tools_cat_read_many();
			case 'search':
				return count === 1 ? m.chat_v2_tools_cat_search_one() : m.chat_v2_tools_cat_search_many();
			case 'run':
				return count === 1 ? m.chat_v2_tools_cat_run_one() : m.chat_v2_tools_cat_run_many();
			case 'edit':
				return count === 1 ? m.chat_v2_tools_cat_edit_one() : m.chat_v2_tools_cat_edit_many();
			case 'web':
				return count === 1 ? m.chat_v2_tools_cat_web_one() : m.chat_v2_tools_cat_web_many();
			case 'think':
				return count === 1 ? m.chat_v2_tools_cat_think_one() : m.chat_v2_tools_cat_think_many();
			case 'wait':
				return m.chat_tool_wait_category();
			default:
				return count === 1 ? m.chat_v2_tools_cat_other_one() : m.chat_v2_tools_cat_other_many();
		}
	}

	function toggleOpen() {
		manualExpanded = !bodyOpen;
	}

	function expandPrevious() {
		showAllLive = true;
		manualExpanded = true;
	}

	function collapseToRecent() {
		showAllLive = false;
		manualExpanded = null;
	}

	// Insieme delle righe espanse per mostrare il corpo inline (C11)
	let expandedRows = $state<Set<string | number>>(new Set());

	function toggleRow(id: string | number) {
		const next = new Set(expandedRows);
		if (next.has(id)) {
			next.delete(id);
		} else {
			next.add(id);
		}
		expandedRows = next;
	}

	// API esistente del composer: l'estratto entra come citazione, senza inviare.
	function quoteCommand(text: string) {
		if (typeof window === 'undefined') return;
		window.dispatchEvent(new CustomEvent('studio-quote', { detail: { text } }));
	}
</script>

{#snippet renderRow(item: ToolGroupRow)}
	{@const isExpanded = expandedRows.has(item.id)}
	{@const isWait = item.summary.category === 'wait'}
	{@const citation = item.entry.kind === 'tool' && !item.running ? commandCitation(item.entry) : undefined}
	<div class="row-container" class:compact={!isExpanded && !item.running} class:wait-row={isWait} class:waiting={isWait && item.running}>
		<button
			type="button"
			class="tool-row ui-press"
			aria-expanded={isExpanded}
			onclick={() => toggleRow(item.id)}
		>
			<span class="row-icon-slot">
				{#if item.running && isWait}
					<span class="wait-mark"><CategoryIcon category="wait" /></span>
				{:else if item.running}
					<span class="spinner" aria-label={m.chat_v2_tools_running_aria()}></span>
				{:else if item.fail}
					<span class="fail-icon"><IconClose /></span>
				{:else}
					<CategoryIcon category={item.summary.category} class="cat-icon" />
				{/if}
			</span>

			<span class="row-label" class:text-shimmer={item.running && !isWait} title={item.summary.label}>{item.summary.label}</span>

			{#if item.summary.detail}
				<span class="row-detail" title={item.summary.detail}>{item.summary.detail}</span>
			{/if}

			{#if item.fail && item.summary.errorReason}
				<span class="row-error" title={item.summary.errorReason}>{item.summary.errorReason}</span>
			{/if}

			{#if isWait || (!item.running && (item.summary.meta || item.summary.diff))}
				<span class="row-tail tabular-nums">
					{#if isWait && item.entry.kind === 'tool'}
						<span class="row-meta tabular-nums">{formatElapsed(Math.max(0, (item.entry.running ? elapsedNow() : item.entry.endedAt ?? item.entry.startedAt) - item.entry.startedAt))}</span>
					{/if}
					{#if item.summary.meta}
						<span class="row-meta" class:meta-fail={item.fail}>{item.summary.meta}</span>
					{/if}
					{#if item.summary.diff}
						<span class="row-diff">
							<span class="diff-add">+{item.summary.diff[0]}</span>
							<span class="diff-del">−{item.summary.diff[1]}</span>
						</span>
					{/if}
				</span>
			{/if}
			<span class="row-chevron" class:expanded={isExpanded}><IconChevronRight /></span>
		</button>

		{#if isExpanded}
			<div class="inline-body" transition:chatReveal={{ duration: 210, blur: 4, distance: 2 }}>
				{#if item.entry.kind === 'tool'}
					{#if item.fail && item.summary.errorReason}
						<p class="inline-error">{item.summary.errorReason}</p>
					{/if}
					{#if isRemoteOrigin(item.entry.origin, LOCAL_MACHINE)}
						<div class="trace-origin"><OriginSeal machine={item.entry.origin} size={11} /></div>
					{/if}
					{#if item.entry.intent}
						<p class="tool-intent">{item.entry.intent}</p>
					{/if}
					{@const renderer = rendererFor(item.entry.toolName)}
					<!-- Boundary sul solo corpo: un renderer che lancia non porta via
					     l'intestazione del gruppo e le altre righe (S5-01). -->
					<RowBoundary name={`renderer-${item.entry.toolName}`}>
						<renderer.component
							name={item.entry.toolName}
							args={item.entry.args}
							result={item.entry.result}
							running={item.entry.running}
							toolCallId={item.entry.toolCallId}
							origin={item.entry.origin}
							waitContext={item.entry.waitContext}
						/>
					</RowBoundary>
					{#if citation}
						<div class="inline-actions">
							<button
								type="button"
								class="cite-command-btn ui-press"
								title={m.chat_v2_tools_cite_command()}
								onclick={() => quoteCommand(citation)}
							>
								<IconQuote aria-hidden="true" />
								<span>{m.chat_v2_tools_cite_command()}</span>
							</button>
						</div>
					{/if}
					<details class="technical-details">
						<summary>{m.chat_tool_technical_details()} · {item.entry.toolName}</summary>
						<JsonBlock value={item.entry.args} />
					</details>
					{:else if item.entry.kind === 'assistant'}
						<div class="thinking-body">
							<Markdown tokens={lexMarkdown(thinkingText(item.entry))} />
						</div>
					{/if}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet renderBatches(batches: ToolGroupRow[][])}
	{#each batches as batch (batch[0].id)}
		{#if batch.length > 1}
			<div class="parallel-batch" title={m.chat_v2_tools_parallel_title()}>
				{#each batch as item (item.id)}
					{@render renderRow(item)}
				{/each}
			</div>
		{:else}
			{@render renderRow(batch[0])}
		{/if}
	{/each}
{/snippet}

<div class="tool-group" class:live={isLive}>
	<button
		type="button"
		class="summary-btn ui-press"
		class:live={isLive}
		aria-expanded={bodyOpen}
		onclick={toggleOpen}
		title={bodyOpen
			? m.chat_v2_tools_collapse()
			: m.chat_v2_tools_expand()}
	>
		{#if isLive}
			<span class="summary-lead">
				<span class="live-status" class:text-shimmer={!waitingOnly}>{liveLabel}</span>
				<span class="summary-text tabular-nums">{callsCountText} · {durationLabel}</span>
			</span>
			{#if summaryStats.failedCount > 0}
				<span
					class="summary-failed"
					title={summaryStats.failedReasons.join('\n')}
				>
					{m.chat_v2_tools_failed_count({ count: summaryStats.failedCount })}
				</span>
			{/if}
		{:else}
			<span class="summary-lead">
				{#if summaryStats.failedCount > 0}
					<span class="fail-icon summary-fail-icon"><IconClose /></span>
				{:else}
					<span class="check-icon"><IconCheck /></span>
				{/if}
				<span class="summary-text tabular-nums">{callsCountText} · {durationLabel}</span>
			</span>

			<span class="summary-counts">
				{#each categoryOrder as cat}
					{#if summaryStats.counts[cat]}
						<span class="cat-pill" title="{summaryStats.counts[cat]} {categoryTooltip(cat, summaryStats.counts[cat]!)}">
							<CategoryIcon category={cat} />
							<span class="tabular-nums">{summaryStats.counts[cat]}</span>
						</span>
					{/if}
				{/each}

				{#if summaryStats.totalAdd > 0 || summaryStats.totalDel > 0}
					<span class="summary-diff font-mono tabular-nums">
						<span class="diff-add">+{summaryStats.totalAdd}</span>
						<span class="diff-del">−{summaryStats.totalDel}</span>
					</span>
				{/if}

				{#if summaryStats.failedCount > 0}
					<span
						class="summary-failed"
						title={summaryStats.failedReasons.join('\n')}
					>
						{m.chat_v2_tools_failed_count({ count: summaryStats.failedCount })}
					</span>
				{/if}
			</span>
		{/if}

		<span class="summary-chevron" class:expanded={bodyOpen}>
			<IconChevronRight />
		</span>
	</button>

	{#if bodyOpen}
		{#if isLive && !showAllLive && windowed.hiddenCount > 0}
			<button type="button" class="previous-row ui-press" onclick={expandPrevious}>
				<span class="previous-mark" aria-hidden="true">⋯</span>
				<span>
					{windowed.hiddenCount === 1
						? m.chat_v2_tools_previous_activities_one()
						: m.chat_v2_tools_previous_activities_many({ count: windowed.hiddenCount })}
				</span>
			</button>
		{:else if isLive && showAllLive && rowItems.length > LIVE_WINDOW_SIZE}
			<button type="button" class="previous-row ui-press" onclick={collapseToRecent}>
				<span>{m.chat_v2_tools_show_recent()}</span>
			</button>
		{/if}
		<!-- Elenco nel flusso del transcript: niente altezza massima né scroll interno. -->
		<div class="group-list rv-blur" style="--dur: var(--dur-row, 210ms); --blur: 4px;">
			{@render renderBatches(visibleBatches)}
		</div>
	{/if}

	{#each writePreviews as preview (preview.id)}
		<WritePreview path={preview.path} kind={preview.kind} content={preview.content} origin={preview.origin} />
	{/each}
</div>

<style>
	.tool-group {
		display: flex;
		flex-direction: column;
		margin: var(--space-3) 0;
		font-family: var(--font-ui);
		min-width: 0;
	}

	.live-status {
		font-weight: 500;
		color: var(--ink-muted);
	}

	/* ---------------------------------------------------- Batches paralleli */

	.parallel-batch {
		border-left: 2px solid var(--line-strong);
		margin-left: -13px;
		padding-left: 11px;
	}

	/* ------------------------------------------------------ Riga del tool */

	.row-container {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	/* Le righe collassate e non in esecuzione hanno altezza fissa esatta (26px).
	   content-visibility con contain-intrinsic-block-size previene layout e pittura
	   inutile fuori schermo per liste da 200+ chiamate senza alcuno scatto di scroll. */
	.row-container.compact {
		content-visibility: auto;
		contain-intrinsic-block-size: 26px;
	}

	.tool-row {
		display: flex;
		width: 100%;
		height: 26px;
		min-width: 0;
		align-items: center;
		gap: 10px;
		background: transparent;
		border: none;
		padding: 0 var(--space-1);
		border-radius: var(--radius-sm);
		font-size: var(--text-trace);
		color: inherit;
		cursor: pointer;
		text-align: left;
		user-select: none;
	}

	.tool-row:hover {
		background: var(--bg-hover);
	}

	.tool-row:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.row-icon-slot {
		display: grid;
		width: 16px;
		height: 16px;
		place-items: center;
		flex-shrink: 0;
		color: var(--ink-faint);
	}
	.wait-mark {
		display: inline-flex;
		color: var(--ink-muted);
		animation: wait-breathe 2.4s ease-in-out infinite;
	}

	/* Lo stato d'attesa non cambia bordo, padding o altezza: cosi' la riga
	   non cresce ne' rientra quando l'attesa parte o finisce. */
	.waiting {
		background: var(--bg-raised);
		border-radius: var(--radius-md);
	}

	.wait-row .row-label {
		min-width: 0;
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	@keyframes wait-breathe {
		50% { opacity: 0.4; }
	}

	@media (prefers-reduced-motion: reduce) {
		.wait-mark, .spinner { animation: none; }
	}

	.row-chevron {
		display: inline-flex;
		color: var(--ink-faint);
		--icon-size: 12px;
		transition: transform var(--dur-gesture, 150ms) var(--ease-out);
	}

	.row-chevron.expanded { transform: rotate(90deg); }

	.trace-origin {
		display: flex;
		align-items: center;
		margin: 0 0 var(--space-1);
	}

	.tool-intent {
		margin: 0 0 var(--space-2);
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.technical-details {
		margin-top: var(--space-2);
		color: var(--ink-muted);
	}

	.technical-details summary { cursor: pointer; }

	.spinner {
		width: 12px;
		height: 12px;
		border-radius: var(--radius-full);
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--ink);
		animation: spin 0.8s linear infinite;
	}


	.fail-icon {
		display: inline-flex;
		align-items: center;
		color: var(--danger);
		--icon-size: 14px;
	}

	.row-label {
		flex-shrink: 0;
		color: var(--ink-muted);
		font-weight: 400;
	}

	.row-detail {
		min-width: 0;
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}

	.row-error {
		min-width: 0;
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		color: var(--danger);
	}

	.row-tail {
		margin-left: auto;
		display: flex;
		flex-shrink: 0;
		align-items: center;
		gap: 6px;
		padding-left: var(--space-2);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.row-meta {
		color: var(--ink-faint);
	}

	.row-meta.meta-fail {
		color: var(--danger);
	}

	.row-diff {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.diff-add {
		color: var(--success);
	}

	.diff-del {
		color: var(--danger);
	}

	/* ------------------------------------------------ Corpo inline (C11) */

	.inline-body {
		margin: var(--space-1) 0 var(--space-2) 26px;
		padding: var(--space-2) var(--space-3);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		font-size: var(--text-sm);
		user-select: text;
		min-width: 0;
		overflow-x: auto;
	}

	.inline-error {
		margin: 0 0 var(--space-2);
		color: var(--danger);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		overflow-wrap: anywhere;
	}

	.inline-actions {
		display: flex;
		justify-content: flex-start;
		margin-top: var(--space-2);
	}

	.cite-command-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 24px;
		padding: 2px 6px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-faint);
		font: inherit;
		font-size: var(--text-meta);
		cursor: pointer;
	}

	.cite-command-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.cite-command-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.cite-command-btn :global(svg) {
		--icon-size: 13px;
	}

	/* Stessa resa del ThinkingBlock dedicato: prosa Markdown, non mono grezzo. */
	.thinking-body {
		margin-top: var(--space-2);
		padding-left: var(--space-3);
		border-left: 1px solid var(--line);
		max-width: 72ch;
		color: var(--ink-muted);
		font-size: var(--text-base);
		line-height: 1.65;
	}

	/* ----------------------------------------------- Riepilogo concluso */


	.summary-btn {
		display: inline-flex;
		max-width: 100%;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		padding: 2px 2px;
		margin-left: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font-size: var(--text-trace);
		cursor: pointer;
		text-align: left;
	}

	.summary-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.summary-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.summary-lead {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--ink-muted);
		font-weight: 500;
	}

	.check-icon {
		display: inline-flex;
		align-items: center;
		--icon-size: 14px;
	}

	.summary-counts {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--ink-faint);
	}

	.cat-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		--icon-size: 14px;
	}

	.summary-diff {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-meta);
	}

	.summary-failed {
		color: var(--danger);
		font-weight: 500;
	}

	.summary-fail-icon {
		color: var(--danger);
	}

	.summary-chevron {
		display: inline-flex;
		align-items: center;
		--icon-size: 14px;
		color: var(--ink-faint);
		transition: transform var(--dur-gesture, 150ms) var(--ease-out);
	}

	.summary-chevron.expanded {
		transform: rotate(90deg);
	}

	.previous-row {
		display: flex;
		align-items: center;
		gap: 6px;
		max-width: 100%;
		margin: 0;
		padding: 2px 4px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-faint);
		font: inherit;
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
	}

	.previous-row:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.previous-row:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.previous-mark {
		font-family: var(--font-mono);
		letter-spacing: 2px;
	}

	.group-list {
		margin-top: var(--space-1);
		border-left: 1px solid var(--line);
		padding-left: var(--space-3);
	}
</style>
