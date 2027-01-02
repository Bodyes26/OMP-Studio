<!--
  ToolGroup.svelte v2 (Gate R32 - C10, C11).
  Raggruppa una sequenza di chiamate tool e passaggi di ragionamento (thinking).

  Dal vivo:
  - Intestazione con onda di caratteri, 'Al lavoro' e tempo (GRA-001, GRA-004).
  - Ultime cinque attività in flusso; le precedenti si raccolgono in una riga di icone.
  - Nessuno scorrimento concorrente: l'elenco cresce nel transcript.

  A fine gruppo:
  - Riga 'Ha lavorato per X,Y s' + totali +a −d + errori, chiusa di default. Chiamate e
    conteggi per categoria stanno nel suggerimento.
  - Clic su qualsiasi riga (dal vivo o nel riepilogo) espande inline il corpo del renderer esistente.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssistantEntry, ToolEntry } from '../session.svelte';
	import { IconChevronRight, IconClose, IconQuote, IconSchedule } from '#lib/icons.ts';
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
	import CharWave from '#lib/ui/CharWave.svelte';
	import CategoryIcon from './parts/CategoryIcon.svelte';
	import WritePreview from './parts/WritePreview.svelte';
	import MediaPreview from './parts/MediaPreview.svelte';
	import { generatedMedia } from './media';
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
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { pace, paceDuration } from '#lib/stores/pace.svelte.ts';
	import { paceStateForTool, type PaceEntryState } from './paceWait';
	import PaceWaitLine from './parts/PaceWaitLine.svelte';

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

	// Audio, video e 3D generati da una cella `eval`: sono il risultato chiesto
	// dall'utente, quindi si vedono anche col gruppo chiuso.
	const mediaPreviews = $derived(generatedMedia(toolEntries));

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

	// Attesa del custode dei comandi pesanti per ogni chiamata (PERF-033).
	const paceStates = $derived.by(() => {
		const states = new Map<number, PaceEntryState>();
		for (const entry of toolEntries) {
			const state = paceStateForTool(entry.toolCallId, entry.running, pace);
			if (state) states.set(entry.id, state);
		}
		return states;
	});

	// Modello puro: righe, batch, riepilogo e finestra dal vivo.
	const baseRowItems = $derived(buildToolGroupRows(entries, activeAssistantId));
	// Un annullamento in coda non e' un errore: niente icona di fallimento ne' conteggio fra i falliti.
	const rowItems = $derived(
		baseRowItems.map((row) =>
			row.kind === 'tool' && row.fail && paceStates.get(row.entry.id)?.cancelled
				? { ...row, fail: false }
				: row
		)
	);
	const waitingRows = $derived(
		rowItems.filter((row) => row.entry.kind === 'tool' && paceStates.get(row.entry.id)?.waiting === true)
	);
	const waitingCount = $derived(waitingRows.length);
	const waitingStates = $derived(
		waitingRows.flatMap((row) => {
			const state = row.entry.kind === 'tool' ? paceStates.get(row.entry.id) : undefined;
			return state ? [{ row, state }] : [];
		})
	);
	const isWaitingRow = (row: ToolGroupRow) =>
		row.entry.kind === 'tool' && paceStates.get(row.entry.id)?.waiting === true;

	// Stato dell'apertura del gruppo: storico chiuso, dal vivo aperto;
	// la scelta manuale dell'utente vince sempre.
	let manualExpanded = $state<boolean | null>(null);
	let showAllLive = $state(false);
	const bodyOpen = $derived(isGroupOpen(isLive, manualExpanded));
	const windowed = $derived(
		visibleGroupRows(rowItems, { live: isLive, showAllLive, pinned: isWaitingRow })
	);
	const visibleBatches = $derived(batchRows(windowed.visible));

	const runningItems = $derived(rowItems.filter((item) => item.running));
	const waitingOnly = $derived(
		!isStreamingThinking && runningItems.length > 0 &&
		runningItems.every((item) => item.summary.category === 'wait')
	);
	const liveLabel = $derived(
		waitingCount > 0
			? waitingCount === 1
				? m.chat_pace_waiting()
				: m.chat_pace_waiting_many({ count: waitingCount })
			: waitingOnly
				? runningItems[0].summary.label
				: m.chat_v2_tools_working()
	);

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

	const summaryTitle = $derived.by(() => {
		const parts: string[] = [callsCountText];
		for (const cat of categoryOrder) {
			const count = summaryStats.counts[cat];
			if (count) parts.push(`${count} ${categoryTooltip(cat, count)}`);
		}
		return `${parts.join(' · ')}\n${bodyOpen ? m.chat_v2_tools_collapse() : m.chat_v2_tools_expand()}`;
	});
	/** Prime categorie fra le righe raccolte: due icone bastano a dire cosa e' passato. */
	const previousCategories = $derived.by(() => {
		if (windowed.hiddenCount === 0) return [];
		const seen = new Set<ToolCategory>();
		for (const row of rowItems) {
			seen.add(row.summary.category);
			if (seen.size === 2) break;
		}
		return [...seen];
	});
	/** Le righe entrano ed escono animate solo mentre si guarda il turno dal vivo. */
	const rowMotion = $derived(isLive && onScreen() ? 180 : 0);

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
	{@const paceState = item.entry.kind === 'tool' ? paceStates.get(item.entry.id) : undefined}
	{@const paceWaiting = paceState?.waiting === true}
	{@const paceCancelled = paceState?.cancelled === true}
	{@const showWaitLine = paceWaiting || (paceCancelled && item.running)}
	{@const showPaceBreak = paceState !== undefined && !paceWaiting && paceState.showWait}
	{@const intent = !isWait && item.entry.kind === 'tool' ? item.entry.intent : undefined}
	{@const citation = item.entry.kind === 'tool' && !item.running ? commandCitation(item.entry) : undefined}
	<div class="row-container" class:compact={!isExpanded && !item.running && !showWaitLine} class:wait-row={isWait || paceWaiting} class:waiting={(isWait || paceWaiting) && item.running}>
		<button
			type="button"
			class="tool-row ui-press"
			aria-expanded={isExpanded}
			onclick={() => toggleRow(item.id)}
		>
			<span class="row-icon-slot">
				{#if item.running && paceWaiting}
					<span class="wait-mark"><IconSchedule /></span>
				{:else if paceCancelled}
					<StatusMark status="aborted" label={m.chat_pace_cancelled_short()} />
				{:else if item.running && isWait}
					<span class="wait-mark"><CategoryIcon category="wait" /></span>
				{:else if item.fail}
					<span class="fail-icon"><IconClose /></span>
				{:else}
					<CategoryIcon category={item.summary.category} class="cat-icon" />
				{/if}
			</span>

			<span class="row-label" class:running={item.running && !paceWaiting} class:intent={intent} title={intent || item.summary.label}>{intent || item.summary.label}</span>
			{#if item.running && !isWait && !paceWaiting}<span class="sr-only">{m.chat_v2_tools_running_aria()}</span>{/if}

			{#if item.summary.detail}
				<span class="row-detail" title={item.summary.detail}>{item.summary.detail}</span>
			{/if}

			{#if item.fail && item.summary.errorReason && !paceCancelled}
				<span class="row-error" title={item.summary.errorReason}>{item.summary.errorReason}</span>
			{/if}

			{#if isWait || paceWaiting || paceCancelled || showPaceBreak || (!item.running && (item.summary.meta || item.summary.diff))}
				<span class="row-tail tabular-nums">
					{#if isWait && item.entry.kind === 'tool'}
						<span class="row-meta tabular-nums">{formatElapsed(Math.max(0, (item.entry.running ? elapsedNow() : item.entry.endedAt ?? item.entry.startedAt) - item.entry.startedAt))}</span>
					{:else if paceWaiting && paceState}
						<span class="row-meta pace-timer">{paceDuration(paceState.waitMs)}</span>
					{:else if paceCancelled}
						<span class="row-meta pace-cancelled">{m.chat_pace_cancelled_short()}</span>
					{:else if showPaceBreak && paceState}
						<span class="row-meta pace-meta">{m.chat_pace_short_wait({ time: paceDuration(paceState.waitMs) })}</span>
						{#if !item.running}
							<span class="row-meta pace-sep" aria-hidden="true">·</span>
							<span class="row-meta pace-meta">{m.chat_pace_short_run({ time: paceDuration(paceState.executionMs) })}</span>
						{/if}
					{/if}
					{#if !paceWaiting && !paceCancelled}
						{#if item.summary.meta && !(showPaceBreak && !item.summary.meta.startsWith('exit '))}
							<span class="row-meta" class:meta-fail={item.fail}>{item.summary.meta}</span>
						{/if}
						{#if item.summary.diff}
							<span class="row-diff">
								<span class="diff-add">+{item.summary.diff[0]}</span>
								<span class="diff-del">−{item.summary.diff[1]}</span>
							</span>
						{/if}
					{/if}
				</span>
			{/if}
			<span class="row-chevron" class:expanded={isExpanded}><IconChevronRight /></span>
		</button>

		{#if showWaitLine && paceState}
			<div class="pace-row-line">
				<PaceWaitLine info={paceState} />
			</div>
		{/if}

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
						<p class="tool-intent">{item.summary.label}</p>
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
							pace={paceState ?? null}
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
		<!-- L'involucro e' il figlio diretto dell'each: solo qui la transizione locale parte per riga. -->
		<div
			class="batch"
			class:parallel-batch={batch.length > 1}
			title={batch.length > 1 ? m.chat_v2_tools_parallel_title() : undefined}
			transition:chatReveal={{ duration: rowMotion, blur: 3, distance: 2 }}
		>
			{#each batch as item (item.id)}
				{@render renderRow(item)}
			{/each}
		</div>
	{/each}
{/snippet}

<div class="tool-group" class:live={isLive}>
	<button
		type="button"
		class="summary-btn ui-press"
		class:live={isLive}
		aria-expanded={bodyOpen}
		onclick={toggleOpen}
		title={summaryTitle}
	>
		{#if isLive}
			{#if waitingCount > 0}
				<span class="summary-wait-mark" aria-hidden="true"><IconSchedule /></span>
			{:else if !waitingOnly}
				<CharWave active={onScreen()} />
			{/if}
			<span class="live-status">{liveLabel}</span>
			<span class="summary-time">{durationLabel}</span>
		{:else}
			<span class="summary-text">{totalCallsCount > 0
				? m.chat_v2_tools_worked_for({ duration: durationLabel })
				: m.chat_v2_tools_thought()}</span>
			{#if summaryStats.totalAdd > 0 || summaryStats.totalDel > 0}
				<span class="summary-diff">
					<span class="diff-add">+{summaryStats.totalAdd}</span>
					<span class="diff-del">−{summaryStats.totalDel}</span>
				</span>
			{/if}
		{/if}
		{#if summaryStats.failedCount > 0}
			<span class="summary-failed" title={summaryStats.failedReasons.join('\n')}>
				{m.chat_v2_tools_failed_count({ count: summaryStats.failedCount })}
			</span>
		{/if}

		<span class="summary-chevron" class:expanded={bodyOpen}>
			<IconChevronRight />
		</span>
	</button>

	{#if !bodyOpen && waitingStates.length > 0}
		<!-- Gruppo collassato: l'attesa resta visibile con le sue azioni, senza doverlo aprire. -->
		<div class="pace-wait-strip">
			{#each waitingStates as item (item.row.id)}
				<PaceWaitLine info={item.state} />
			{/each}
		</div>
	{/if}

	{#if bodyOpen}
		<!-- Elenco nel flusso del transcript: niente altezza massima né scroll interno. -->
		<div class="group-list" transition:chatReveal={{ duration: onScreen() ? 210 : 0, blur: 3, distance: 2 }}>
			{#if isLive && !showAllLive && windowed.hiddenCount > 0}
				{@const previousLabel = windowed.hiddenCount === 1
					? m.chat_v2_tools_previous_activities_one()
					: m.chat_v2_tools_previous_activities_many({ count: windowed.hiddenCount })}
				<button type="button" class="previous-row ui-press" onclick={expandPrevious} title={previousLabel} aria-label={previousLabel}>
					{#each previousCategories as category (category)}<CategoryIcon {category} />{/each}
					<span class="tabular-nums">+{windowed.hiddenCount}</span>
				</button>
			{:else if isLive && showAllLive && rowItems.length > LIVE_WINDOW_SIZE}
				<button type="button" class="previous-row ui-press" onclick={collapseToRecent}>
					<span>{m.chat_v2_tools_show_recent()}</span>
				</button>
			{/if}
			{@render renderBatches(visibleBatches)}
		</div>
	{/if}

	{#each writePreviews as preview (preview.id)}
		<WritePreview path={preview.path} kind={preview.kind} content={preview.content} origin={preview.origin} />
	{/each}
	{#each mediaPreviews as media (media.path)}
		<MediaPreview path={media.path} kind={media.kind} origin={media.origin} />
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
		color: var(--ink);
	}

	.summary-time {
		color: var(--ink-faint);
	}

	.parallel-batch {
		border-left: 2px solid var(--line-strong);
		margin-left: -10px;
		padding-left: 8px;
	}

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
		gap: 8px;
		background: transparent;
		border: none;
		padding: 0;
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
		box-shadow: var(--focus-wash);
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
		.wait-mark { animation: none; }
	}

	.row-chevron {
		display: inline-flex;
		margin-left: auto;
		color: var(--ink-faint);
		--icon-size: 12px;
		transition: transform var(--dur-gesture, 150ms) var(--ease-out);
	}

	.row-tail + .row-chevron { margin-left: 0; }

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

	/* L'intenzione e' una frase: cede spazio dopo il dettaglio, mai fuori riga. */
	.row-label.intent {
		min-width: 0;
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-label.intent + .row-detail,
	.row-label.intent + .sr-only + .row-detail {
		/* Il comando parte da zero e usa solo lo spazio rimasto dopo l'intento. */
		flex: 1 1 0;
		max-width: max-content;
	}

	.row-label.running {
		color: var(--ink);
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
		box-shadow: var(--focus-wash);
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


	.summary-btn {
		display: inline-flex;
		max-width: 100%;
		align-self: flex-start;
		flex-wrap: wrap;
		align-items: center;
		gap: 9px;
		min-height: 26px;
		padding: 0;
		margin-left: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font-size: var(--text-trace);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		text-align: left;
	}

	.summary-btn:hover {
		color: var(--ink);
	}

	.summary-btn:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.summary-diff {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
	}

	.summary-failed {
		color: var(--danger);
		font-weight: 500;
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
		gap: 5px;
		max-width: 100%;
		height: 26px;
		margin: 0;
		padding: 0;
		--icon-size: 13px;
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
		box-shadow: var(--focus-wash);
	}

	.batch,
	.group-list {
		min-width: 0;
	}

	.pace-wait-strip {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 2px 0 var(--space-1) 26px;
		min-width: 0;
	}

	.pace-row-line {
		margin: 2px 0 var(--space-1) 26px;
		min-width: 0;
	}

	.summary-wait-mark {
		display: inline-flex;
		align-items: center;
		color: var(--ink-muted);
		--icon-size: 13px;
	}

	.pace-timer {
		color: var(--ink);
	}

	.pace-meta,
	.pace-sep,
	.pace-cancelled {
		color: var(--ink-faint);
	}
</style>
