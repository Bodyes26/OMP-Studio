<!--
  Transcript.svelte — Flusso cronologico della conversazione.
  Ritmo verticale Studio, colonna leggibile centrata (max-width 720px),
  gruppi di strumenti compatti, autoscroll ancorato e pulsante 'In fondo'.
  Fedele a src/lib/agent/components/Transcript.svelte di Studio.
-->
<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { t } from '../../i18n.ts';
	import type { Feature, RemoteChatMessage } from '../../../../src/protocol.ts';
	import { groupMessages } from '../../chat/merge.ts';
	import UserMessage from './UserMessage.svelte';
	import AssistantText from './AssistantText.svelte';
	import ToolGroup from './ToolGroup.svelte';
	import CompactionRow from './CompactionRow.svelte';
	import TurnFooter from '#lib/agent/components/TurnFooter.svelte';
	import ActivityIndicator from '#lib/agent/components/ActivityIndicator.svelte';
	import { IconArrowDown } from '../../icons.ts';
	import { popFloat } from '../../motion.ts';
	let {
		messages = [],
		loadingOlder = false,
		hasOlder = false,
		onLoadOlder,
		isWorking = false,
		agentActivityText = null,
		agentActivityStartedAt = null,
		onOpenImage,
		subagents = [],
		jobs = [],
		hostFeatures = [],
		hostId = '',
		projectId = '',
		laneId = null,
		isHistory = false,
		children
	}: {
		messages: RemoteChatMessage[];
		loadingOlder?: boolean;
		hasOlder?: boolean;
		onLoadOlder?: () => Promise<void>;
		isWorking?: boolean;
		agentActivityText?: string | null;
		agentActivityStartedAt?: number | null;
		onOpenImage?: (dataUrl: string, mimeType?: string) => void;
		subagents?: Array<{ id: string; name: string; task: string | null; status: string }>;
		jobs?: Array<{ id: string; label: string; status: string }>;
		hostFeatures?: Feature[];
		hostId?: string;
		projectId?: string;
		laneId?: string | null;
		isHistory?: boolean;
		children?: import('svelte').Snippet;
	} = $props();
	let scrollEl = $state<HTMLDivElement | null>(null);
	let userScrolledUp = $state(false);
	// Ogni incremento apre la riga dei passaggi piu' recente (richiamo dal composer).
	let stepsSignal = $state(0);

	const grouped = $derived(groupMessages(messages));
	const displayItems = $derived(grouped.items);
	const turnFooters = $derived(grouped.turnFootersByIndex);
	// Subagenti e job sono lo stato attuale della corsia: li riporta solo l'ultima
	// riga dei passaggi, non ogni gruppo gia' concluso (R-REM-05).
	const lastToolGroupIndex = $derived(displayItems.findLastIndex((item) => item.kind === 'tool-group'));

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

	// Auto-scroll ancorato al fondo: un messaggio utente forza il riaggancio e lo scroll in fondo
	$effect(() => {
		const count = messages.length;
		if (count > 0) {
			const last = messages[count - 1];
			if (last.role === 'user') {
				userScrolledUp = false;
				queueMicrotask(() => {
					if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
				});
				return;
			}
			if (!userScrolledUp) {
				queueMicrotask(() => {
					if (!userScrolledUp && scrollEl) {
						scrollEl.scrollTop = scrollEl.scrollHeight;
					}
				});
			}
		}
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
	<div class="chat-content-container readable">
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

			{#each displayItems as item, i (item.kind === 'tool-group' ? item.id : `${item.kind}-${item.id}`)}
				{@const isFirst = i === 0}
				{@const prev = i > 0 ? displayItems[i - 1] : null}
				{@const isTurnBoundary = item.kind === 'user' && !isFirst}
				{@const isAfterUser = prev?.kind === 'user'}
				{@const isSystemTight = item.kind === 'system' && prev?.kind === 'system'}

				<div
					class="entry-row"
					class:turn-boundary={isTurnBoundary}
					class:after-user={isAfterUser}
					class:system-tight={isSystemTight}
					data-message-id={item.kind === 'tool-group' ? undefined : item.message.id}
					data-message-ids={item.kind === 'tool-group' ? item.messages.map((message) => message.id).join(' ') : undefined}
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
					{/if}
				</div>

				{@const footer = turnFooters.get(i)}
				{#if footer}
					<TurnFooter data={{ ...footer, diff: footer.diff ? { ...footer.diff, files: [] } : undefined }} />
				{/if}
			{/each}

			{#if isWorking}
				<div class="agent-activity-slot">
					<ActivityIndicator
						startedAt={agentActivityStartedAt}
						label={agentActivityText}
					/>
				</div>
			{/if}
		</div>

		{#if children}
			{@render children()}
		{/if}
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
		margin-top: var(--space-3);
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
