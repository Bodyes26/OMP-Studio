<!--
  Transcript.svelte — Flusso cronologico della conversazione.
  Ritmo verticale Studio, colonna leggibile centrata (max-width 720px),
  gruppi di strumenti compatti, righe autonome (ask, todo, task, corsie,
  anteprime, design, heads-up), autoscroll ancorato e pulsante 'In fondo'.
  Fedele a src/lib/agent/components/Transcript.svelte di Studio.
-->
<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { t } from '../../i18n.ts';
	import type { Feature, RemoteChatMessage } from '../../../../src/protocol.ts';
	import { groupMessages } from '../../chat/merge.ts';
	import type { DisplayItem } from '../../chat/types.ts';
	import UserMessage from './UserMessage.svelte';
	import AssistantText from './AssistantText.svelte';
	import ToolGroup from './ToolGroup.svelte';
	import CompactionRow from './CompactionRow.svelte';
	import ArtifactCard from './ArtifactCard.svelte';
	import DesignCard from '../DesignCard.svelte';
	import StatusMark from '../StatusMark.svelte';
	import TurnFooter from '#lib/agent/components/TurnFooter.svelte';
	import CharWave from '#lib/ui/CharWave.svelte';
	import {
		IconArrowDown,
		IconAsk,
		IconCheck,
		IconChevronRight,
		IconQueue,
		IconWarning
	} from '../../icons.ts';
	import { popFloat } from '../../motion.ts';
	let {
		messages = [],
		loadingOlder = false,
		hasOlder = false,
		onLoadOlder,
		isWorking = false,
		onOpenImage,
		subagents = [],
		jobs = [],
		hostFeatures = [],
		hostId = '',
		projectId = '',
		laneId = null,
		isHistory = false,
		sessionId = null,
		hasPendingQuestion = false
	}: {
		messages: RemoteChatMessage[];
		loadingOlder?: boolean;
		hasOlder?: boolean;
		onLoadOlder?: () => Promise<void>;
		isWorking?: boolean;
		onOpenImage?: (dataUrl: string, mimeType?: string) => void;
		subagents?: Array<{ id: string; name: string; task: string | null; status: string }>;
		jobs?: Array<{ id: string; label: string; status: string }>;
		hostFeatures?: Feature[];
		hostId?: string;
		projectId?: string;
		laneId?: string | null;
		isHistory?: boolean;
		/** Sessione corrente: lega la scheda design al suo autore. */
		sessionId?: string | null;
		/** Una domanda dell'agente e' aperta: il turno non e' concluso. */
		hasPendingQuestion?: boolean;
	} = $props();
	let scrollEl = $state<HTMLDivElement | null>(null);
	let contentEl = $state<HTMLDivElement | null>(null);
	let userScrolledUp = $state(false);
	// Ogni incremento apre la riga dei passaggi piu' recente (richiamo dal composer).
	let stepsSignal = $state(0);

	const hasWaitingAsk = $derived(
		messages.some((message) => message.role === 'tool' && message.tool?.ask?.state === 'waiting')
	);
	const grouped = $derived(
		groupMessages(messages, { busy: isWorking || hasPendingQuestion || hasWaitingAsk })
	);
	const displayItems = $derived(grouped.items);
	const turnFooters = $derived(grouped.turnFootersByIndex);
	// Subagenti e job sono lo stato attuale della corsia: li riporta solo l'ultima
	// riga dei passaggi, non ogni gruppo gia' concluso (R-REM-05).
	const lastToolGroupIndex = $derived(displayItems.findLastIndex((item) => item.kind === 'tool-group'));
	const lastIsToolGroup = $derived(displayItems.at(-1)?.kind === 'tool-group');

	/**
	 * Pensiero/attesa dopo 450 ms solo quando non c'e' gia' contenuto visibile:
	 * niente testo dell'agente in arrivo, niente tool in esecuzione, niente
	 * domanda aperta. Evita di ripetere l'ultima riga e il doppione della riga
	 * di attivita' (F16).
	 */
	const hasRunningTool = $derived(
		messages.some((message) => message.role === 'tool' && message.tool?.status === 'running')
	);
	const activeAssistantHasContent = $derived.by(() => {
		const last = messages.at(-1);
		if (!last || last.role !== 'assistant') return false;
		if (last.text?.trim()) return true;
		return (last.blocks ?? []).some((block) => block.text.trim().length > 0);
	});
	let showThinking = $state(false);
	$effect(() => {
		const idle =
			isWorking &&
			!hasPendingQuestion &&
			!hasWaitingAsk &&
			!activeAssistantHasContent &&
			!hasRunningTool &&
			!lastIsToolGroup;
		if (!idle) {
			showThinking = false;
			return;
		}
		const timer = setTimeout(() => {
			showThinking = true;
		}, 450);
		return () => clearTimeout(timer);
	});

	export function scrollToBottom(smooth = false): void {
		if (!scrollEl) return;
		userScrolledUp = false;
		// Lo scorrimento animato e' movimento: con la preferenza ridotta si
		// arriva subito in fondo invece di far scivolare la conversazione.
		scrollEl.scrollTo({
			top: scrollEl.scrollHeight,
			behavior: smooth && !prefersReducedMotion.current ? 'smooth' : 'auto'
		});
	}

	/**
	 * Porta in vista un elemento della conversazione scorrendo solo questa area:
	 * `scrollIntoView` sposterebbe anche i contenitori a overflow nascosto della
	 * chat e la colonna resterebbe spostata in orizzontale (R-REM-27).
	 */
	export function reveal(el: Element, block: 'center' | 'nearest' = 'nearest'): void {
		if (!scrollEl) return;
		const area = scrollEl.getBoundingClientRect();
		const box = el.getBoundingClientRect();
		let top = scrollEl.scrollTop + box.top - area.top;
		if (block === 'center') {
			top -= (scrollEl.clientHeight - box.height) / 2;
		} else if (box.top >= area.top && box.bottom <= area.bottom) {
			return;
		} else if (box.bottom > area.bottom && box.height < scrollEl.clientHeight) {
			top -= scrollEl.clientHeight - box.height - 16;
		} else {
			top -= 16;
		}
		scrollEl.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion.current ? 'auto' : 'smooth' });
	}

	/** Apre i passaggi piu' recenti (subagenti e job) e li porta in vista. */
	export function openLatestSteps(): void {
		stepsSignal += 1;
		requestAnimationFrame(() => {
			const el = scrollEl?.querySelector('[data-latest-steps]');
			if (el) reveal(el, 'nearest');
		});
	}

	export function isAtBottom(): boolean {
		if (!scrollEl) return true;
		return !userScrolledUp;
	}

	function handleScroll(): void {
		if (!scrollEl) return;
		const distance = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
		userScrolledUp = distance > 80;
	}

	function isSystemItem(item: DisplayItem): boolean {
		return item.kind === 'system' || item.kind === 'system-group';
	}

	function todoStatus(status: 'pending' | 'in_progress' | 'completed' | 'abandoned'): 'completed' | 'running' | 'failed' | 'pending' {
		if (status === 'completed') return 'completed';
		if (status === 'in_progress') return 'running';
		if (status === 'abandoned') return 'failed';
		return 'pending';
	}

	// Miniature e anteprime possono cambiare altezza dopo l'arrivo dei messaggi.
	// Segui il fondo anche in quel caso, senza spostare chi legge lo storico.
	$effect(() => {
		const area = scrollEl;
		if (!area || !contentEl) return;
		const observer = new ResizeObserver(() => {
			if (!userScrolledUp && !loadingOlder) area.scrollTop = area.scrollHeight;
		});
		observer.observe(contentEl);
		observer.observe(area);
		return () => observer.disconnect();
	});

	$effect(() => {
		if (messages.at(-1)?.role === 'user') scrollToBottom();
	});

	async function handleLoadOlder(): Promise<void> {
		if (!scrollEl || loadingOlder || !onLoadOlder) return;
		const oldScrollHeight = scrollEl.scrollHeight;
		await onLoadOlder();
		queueMicrotask(() => {
			if (scrollEl) {
				const added = scrollEl.scrollHeight - oldScrollHeight;
				scrollEl.scrollTop += added;
			}
		});
	}
</script>

<div class="scroll-area" bind:this={scrollEl} onscroll={handleScroll}>
	<div class="chat-content-container readable" bind:this={contentEl}>
		{#if hasOlder}
			<div class="earlier-bar">
				<button
					type="button"
					class="earlier-btn"
					disabled={loadingOlder}
					onclick={handleLoadOlder}
				>
					{#if loadingOlder}
						<span class="spinner-small" aria-hidden="true"></span>
						<span>{t('loadingOlder')}</span>
					{:else}
						<span>{t('loadOlder')}</span>
					{/if}
				</button>
			</div>
		{/if}

		<div class="transcript-list">
			{#if displayItems.length === 0 && !isWorking}
				<div class="empty-state">
					<p>{t('noMessages')}</p>
				</div>
			{/if}

			{#each displayItems as item, i (item.kind === 'tool-group' || item.kind === 'system-group' ? item.id : `${item.kind}-${item.id}`)}
				{@const isFirst = i === 0}
				{@const prev = i > 0 ? displayItems[i - 1] : null}
				{@const isTurnBoundary = item.kind === 'user' && !isFirst}
				{@const isAfterUser = prev?.kind === 'user'}
				{@const isSystemTight = isSystemItem(item) && prev !== null && isSystemItem(prev)}

				<div
					class="entry-row"
					class:turn-boundary={isTurnBoundary}
					class:after-user={isAfterUser}
					class:system-tight={isSystemTight}
					data-message-id={item.kind === 'tool-group' || item.kind === 'system-group' ? undefined : item.message.id}
					data-message-ids={item.kind === 'tool-group'
						? item.messages.map((message) => message.id).join(' ')
						: item.kind === 'system-group'
							? item.messages.map((message) => message.id).join(' ')
							: undefined}
				>
					{#if item.kind === 'user'}
						<UserMessage message={item.message} {onOpenImage} />
					{:else if item.kind === 'assistant'}
						<AssistantText message={item.message} streaming={isWorking && messages.at(-1)?.id === item.id} />
					{:else if item.kind === 'tool-group'}
						<ToolGroup
							messages={item.messages}
							summary={item.summary}
							latest={i === lastToolGroupIndex}
							liveTurn={isWorking && i === displayItems.length - 1}
							openSignal={i === lastToolGroupIndex ? stepsSignal : 0}
							subagents={i === lastToolGroupIndex ? subagents : []}
							jobs={i === lastToolGroupIndex ? jobs : []}
							{hostFeatures}
							{hostId}
							{projectId}
							{laneId}
							{isHistory}
						/>
					{:else if item.kind === 'system'}
						<CompactionRow message={item.message} />
					{:else if item.kind === 'system-group'}
						<details class="system-group">
							<summary>
								<span class="system-chevron" aria-hidden="true"><IconChevronRight /></span>
								<span class="system-count">
									{item.messages.length === 1
										? t('systemGroupOne', { count: 1 })
										: t('systemGroupMany', { count: item.messages.length })}
								</span>
								<span class="system-preview">
									{item.messages.slice(0, 2).map((message) => message.text).filter(Boolean).join(' · ')}
								</span>
							</summary>
							<div class="system-children">
								{#each item.messages as child (child.id)}
									<CompactionRow message={child} />
								{/each}
							</div>
						</details>
					{:else if item.kind === 'ask'}
						{@const ask = item.message.tool?.ask}
						{#if ask}
							{#if ask.state !== 'waiting'}
								<details class="ask-row" class:timed={ask.state === 'timed-out'}>
									<summary>
										<span class="ask-icon" class:done={ask.state === 'answered'} class:warn={ask.state === 'timed-out'} aria-hidden="true">
											{#if ask.state === 'timed-out'}<IconWarning />
											{:else if ask.state === 'answered'}<IconCheck />
											{:else}<IconAsk />{/if}
										</span>
										<span class="ask-headline">
											{ask.headline || t('toolFallback')}
											{#if ask.extra > 0}<span class="ask-more">+{ask.extra}</span>{/if}
										</span>
										<span class="ask-state">
											{ask.state === 'timed-out'
												? t('askTimedOut')
												: ask.state === 'answered'
													? t('askAnswered')
													: t('askClosed')}
										</span>
										{#if ask.expandable}
											<span class="ask-chevron" aria-hidden="true"><IconChevronRight /></span>
										{/if}
									</summary>
									{#if ask.expandable}
										<div class="ask-body">
											{#each ask.answers as answer, answerIndex (answer.id + answerIndex)}
												<div class="ask-qa">
													{#if answer.header && answer.header !== answer.question}
														<span class="ask-kicker">{answer.header}</span>
													{/if}
													<p class="ask-question">{answer.question}</p>
													{#if answer.clarification}
														<p class="ask-choice"><strong>{t('askClarification')}:</strong> {answer.clarification}</p>
													{:else if answer.kind === 'decided'}
														<p class="ask-choice">{t('askDecided')}</p>
													{:else if answer.choices.length > 0}
														<p class="ask-choice">{answer.choices.join(', ')}</p>
													{:else}
														<p class="ask-none">{t('askNoAnswer')}</p>
													{/if}
													{#if answer.note}
														<p class="ask-note"><strong>{t('askNote')}:</strong> {answer.note}</p>
													{/if}
												</div>
											{/each}
										</div>
									{/if}
								</details>
							{/if}
						{:else}
							<div class="ask-row plain">
								<span class="ask-icon" aria-hidden="true"><IconAsk /></span>
								<span class="ask-headline">{item.message.tool?.label || t('toolFallback')}</span>
								{#if item.message.tool?.detail}<span class="ask-detail">{item.message.tool.detail}</span>{/if}
							</div>
						{/if}
					{:else if item.kind === 'todo'}
						{@const tool = item.message.tool}
						{@const todos = tool?.todos ?? []}
						{@const done = todos.filter((todo) => todo.status === 'completed').length}
						<details class="special-row">
							<summary>
								<span class="special-icon" aria-hidden="true"><IconQueue /></span>
								<span class="special-label">{tool?.intent || tool?.label || item.message.toolName || 'todo'}</span>
								<span class="special-detail">
									{t('todoList', { count: todos.length })}{#if todos.length > 0} · {t('todoCompleted', { count: done })}{/if}
								</span>
								<span class="special-chevron" aria-hidden="true"><IconChevronRight /></span>
							</summary>
							{#if tool?.errorReason}<p class="special-error">{tool.errorReason}</p>{/if}
							{#if todos.length > 0}
								<div class="todo-body">
									{#each todos as todo, todoIndex (todoIndex)}
										<div class="todo-row">
											<StatusMark status={todoStatus(todo.status)} />
											<span>{todo.text}</span>
										</div>
									{/each}
								</div>
							{/if}
						</details>
					{:else if item.kind === 'task' || item.kind === 'corsia'}
						{@const tool = item.message.tool}
						<details class="special-row">
							<summary>
								<span class="special-label">{tool?.intent || tool?.label || item.message.toolName || t('toolFallback')}</span>
								{#if tool?.detail}<span class="special-detail">{tool.detail}</span>{/if}
								{#if tool?.meta && tool.status !== 'running'}<span class="special-meta">{tool.meta}</span>{/if}
								<span class="special-chevron" aria-hidden="true"><IconChevronRight /></span>
							</summary>
							{#if tool?.errorReason}<p class="special-error">{tool.errorReason}</p>{/if}
							{#if tool?.output}
								<pre class="special-output">{tool.output}</pre>
							{:else if tool?.detail && !tool?.artifact}
								<p class="special-fallback">{tool.detail}</p>
							{/if}
						</details>
					{:else if item.kind === 'preview'}
						{#if item.message.tool?.artifact && hostFeatures.includes('artifacts')}
							<ArtifactCard
								artifact={item.message.tool.artifact}
								messageId={item.message.id}
								toolName={item.message.toolName}
								{hostId}
								{projectId}
								{laneId}
								{isHistory}
							/>
						{/if}
					{:else if item.kind === 'design'}
						<DesignCard
							{hostId}
							{projectId}
							toolCallId={item.message.tool?.toolCallId ?? item.message.id}
							{sessionId}
						/>
					{:else if item.kind === 'headsup'}
						<div class="turn-headsup" role="note">
							<span class="hu-mark" aria-hidden="true">!</span>
							<span class="hu-text">{item.text}</span>
						</div>
					{/if}
				</div>

				{@const footer = turnFooters.get(i)}
				{#if footer}
					<TurnFooter data={{ ...footer, diff: footer.diff ? { ...footer.diff, files: [] } : undefined }} />
				{/if}
			{/each}

			{#if showThinking}
				<div class="agent-activity-slot" role="status" aria-live="polite">
					<CharWave active={true} />
					<span>{t('chatThinking')}</span>
				</div>
			{/if}
		</div>
	</div>
	{#if userScrolledUp}
		<div class="scroll-bottom-wrap" transition:popFloat>
			<button
				type="button"
				class="scroll-bottom-btn"
				onclick={() => scrollToBottom(true)}
				aria-label={t('chatScrollToBottom')}
				title={t('chatScrollToBottom')}
			>
				<IconArrowDown />
			</button>
		</div>
	{/if}
</div>

<style>
	/* Spazio della scrollbar riservato e niente scorrimento orizzontale: la
	   colonna ha la stessa larghezza con o senza barra (R-REM-27). Sul telefono
	   la barra e' sovrapposta e lo spazio riservato vale zero. */
	.entry-row:global(.handoff-target) {
		outline: 2px solid var(--brand);
		outline-offset: 6px;
		border-radius: var(--radius-md);
		animation: handoff-pulse 1.6s var(--ease-out);
	}

	@keyframes handoff-pulse {
		0% { background: color-mix(in srgb, var(--brand) 14%, transparent); }
		100% { background: transparent; }
	}

	.scroll-area {
		flex: 1;
		min-height: 0;
		min-width: 0;
		overflow-x: hidden;
		overflow-y: auto;
		scrollbar-gutter: stable;
		overflow-anchor: none;
		display: flex;
		flex-direction: column;
		position: relative;
	}

	.chat-content-container {
		width: 100%;
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
		padding: var(--space-3);
		box-sizing: border-box;
	}

	.chat-content-container.readable {
		max-width: 720px;
		margin: 0 auto;
	}

	.earlier-bar {
		display: flex;
		justify-content: center;
		padding: var(--space-1) 0 var(--space-3);
	}

	.earlier-btn {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 44px;
		background: var(--bg-hover);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		padding: var(--space-1) var(--space-3);
		color: var(--ink-muted);
		font-size: var(--text-xs);
		cursor: pointer;
		transition:
			border-color var(--dur-fast),
			color var(--dur-fast);
	}

	.earlier-btn:hover:not(:disabled) {
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.spinner-small {
		width: 12px;
		height: 12px;
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 0.8s linear infinite;
	}

	.transcript-list {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.empty-state {
		padding: var(--space-6) var(--space-3);
		text-align: center;
		color: var(--ink-faint);
		font-size: var(--text-sm);
	}

	.entry-row {
		margin-top: var(--space-3);
		min-width: 0;
	}

	.entry-row:first-child {
		margin-top: 0;
	}

	.entry-row.turn-boundary {
		margin-top: var(--space-6);
	}

	.entry-row.after-user {
		margin-top: var(--space-4);
	}

	.entry-row.system-tight {
		margin-top: var(--space-1);
	}

	.agent-activity-slot {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--ink-muted);
		margin-top: var(--space-3);
	}

	/* Righe autonome: tutte con bersaglio >= 44 px e nessuno scorrimento orizzontale. */
	.system-group,
	.special-row,
	.ask-row {
		min-width: 0;
		font-size: var(--text-trace);
		color: var(--ink-muted);
	}

	.system-group summary,
	.special-row summary,
	.ask-row summary {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 44px;
		padding: 0 4px;
		margin-left: -4px;
		border-radius: var(--radius-md);
		cursor: pointer;
		list-style: none;
		min-width: 0;
	}
	.system-group summary::-webkit-details-marker,
	.special-row summary::-webkit-details-marker,
	.ask-row summary::-webkit-details-marker {
		display: none;
	}
	.system-group summary:hover,
	.special-row summary:hover,
	.ask-row summary:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}
	.system-group summary:focus-visible,
	.special-row summary:focus-visible,
	.ask-row summary:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.system-chevron,
	.special-chevron,
	.ask-chevron {
		display: inline-flex;
		align-items: center;
		flex: none;
		--icon-size: 14px;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
	}
	.system-group[open] .system-chevron,
	.special-row[open] .special-chevron,
	.ask-row[open] .ask-chevron {
		transform: rotate(90deg);
	}
	.system-count {
		flex: none;
		white-space: nowrap;
	}
	.system-preview {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-faint);
	}
	.system-children {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin-top: 2px;
		border-left: 1px solid var(--line);
		margin-left: 3px;
		padding-left: 10px;
	}

	.ask-row {
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		padding: 0 10px;
	}
	.ask-row.timed {
		border-color: color-mix(in oklab, var(--warn) 35%, var(--line));
	}
	.ask-row.plain {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		padding: 10px;
		background: transparent;
		border: none;
	}
	.ask-icon {
		display: inline-flex;
		align-items: center;
		flex: none;
		margin-top: 1px;
		--icon-size: 15px;
		color: var(--brand-ink);
	}
	.ask-icon.done {
		color: var(--success);
	}
	.ask-icon.warn {
		color: var(--warn);
	}
	.ask-headline {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 500;
		color: var(--ink);
	}
	.ask-more {
		color: var(--ink-faint);
		font-weight: 400;
	}
	.ask-state {
		flex: none;
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}
	.ask-detail {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--ink-faint);
	}
	.ask-body {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 0 0 10px;
		min-width: 0;
	}
	.ask-qa {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.ask-qa + .ask-qa {
		border-top: 1px solid var(--line);
		padding-top: 10px;
	}
	.ask-kicker {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}
	.ask-question {
		margin: 0;
		color: var(--ink);
		font-weight: 500;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.ask-choice,
	.ask-note {
		margin: 0;
		color: var(--ink-muted);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.ask-none {
		margin: 0;
		font-style: italic;
		color: var(--ink-faint);
	}

	.special-label {
		flex: none;
		max-width: 55%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-weight: 500;
	}
	.special-icon {
		display: inline-flex;
		align-items: center;
		flex: none;
		--icon-size: 15px;
		color: var(--ink-muted);
	}
	.special-detail {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--ink-muted);
	}
	.special-meta {
		flex: none;
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}
	.special-error {
		margin: 0 0 8px 4px;
		color: var(--danger);
		font-size: var(--text-xs);
		overflow-wrap: anywhere;
	}
	.special-output,
	.special-fallback {
		margin: 0 0 8px 4px;
		padding: 8px 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		font-family: var(--font-mono);
		font-size: 12px;
		line-height: 1.6;
		color: var(--ink-muted);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 320px;
		overflow-y: auto;
	}
	.todo-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: 0 4px 10px 26px;
	}
	.todo-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-sm);
	}
	.todo-row span {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.turn-headsup {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		margin-top: var(--space-3);
		font-size: var(--text-trace);
		line-height: 1.45;
		color: var(--ink);
	}
	.hu-mark {
		flex: none;
		font-family: var(--font-mono);
		font-weight: 700;
		color: var(--warn);
	}
	.hu-text {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.scroll-bottom-wrap {
		position: sticky;
		bottom: var(--space-3);
		align-self: flex-end;
		margin-right: var(--space-3);
		margin-top: calc(-1 * (44px + var(--space-3)));
		z-index: var(--z-sticky);
	}

	/* Bersaglio da dito (R-REM-30) con il cerchio «in fondo» di Studio. */
	.scroll-bottom-btn {
		width: 44px;
		height: 44px;
		background: var(--bg-overlay);
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		color: var(--ink);
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-shadow: var(--shadow-overlay);
		--icon-size: 16px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			scale var(--dur-fast) var(--ease-out);
	}

	.scroll-bottom-btn:hover {
		background: color-mix(in oklab, var(--bg-overlay) 90%, var(--ink));
		border-color: var(--line-strong);
	}

	.scroll-bottom-btn:active {
		scale: 0.96;
	}
</style>
