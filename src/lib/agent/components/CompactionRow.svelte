<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	// Riga di compattazione della sessione.
	// Linguaggio v2: traccia leggera (--text-trace, --ink-muted, icona 14px).
	// Stato vivo: 'Compattazione…' con shimmer; a conclusione: riepilogo token liberati ed espansione.
	import type { CompactionEntry } from '../session.svelte';
	import { formatTokens } from '#lib/utils/format.ts';
	import { formatTrayDuration } from '../subagentActivity';
	import { IconContextWindow, IconChevronRight, IconRefresh } from '#lib/icons.ts';
	import { documentVisible } from './activityVisibility.svelte';
	import { chatOnScreen } from '../ui-context';

	let {
		entry,
		fresh = false
	}: { entry: CompactionEntry; fresh?: boolean } = $props();
	let expanded = $state(false);
	const onScreen = chatOnScreen();

	let now = $state(Date.now());
	$effect(() => {
		if (!entry.running || !entry.startedAt) return;
		if (!onScreen() || !documentVisible()) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const elapsed = $derived(
		entry.running && entry.startedAt ? formatTrayDuration(now - entry.startedAt) : ''
	);

	const freedTokens = $derived.by(() => {
		if (typeof entry.tokensBefore === 'number' && typeof entry.tokensAfter === 'number') {
			const diff = entry.tokensBefore - entry.tokensAfter;
			return diff > 0 ? diff : null;
		}
		return null;
	});

	const compactedLabel = $derived.by(() => {
		if (entry.tokensBefore !== undefined && entry.tokensAfter !== undefined && entry.tokensAfter < entry.tokensBefore) {
			return m.chat_v2_compaction_tokens({ before: formatTokens(entry.tokensBefore), after: formatTokens(entry.tokensAfter) });
		}
		if (freedTokens) {
			const tokensStr = typeof freedTokens === 'number' ? formatTokens(freedTokens) : String(freedTokens);
			return m.chat_v2_compaction_freed({ tokens: tokensStr });
		}
		return m.chat_v2_compaction_done();
	});
</script>

<div
	class="compaction-row agent-trace-row"
	class:running={entry.running}
	class:rv-blur={fresh}
	style={fresh ? '--dur: 400ms; --blur: 4px;' : undefined}
>
	<div class="main-line agent-trace-main">
		<span class="row-icon agent-trace-icon" aria-hidden="true">
			{#if entry.running}
				<IconRefresh />
			{:else}
				<IconContextWindow />
			{/if}
		</span>

		{#if entry.running}
			<div class="message-static agent-trace-static">
				<span class="message text-shimmer">{m.chat_v2_compaction_running()}</span>
				{#if elapsed}<span class="elapsed">{elapsed}</span>{/if}
			</div>
		{:else if entry.summary}
			<button
				type="button"
				class="message-btn agent-trace-btn"
				onclick={() => (expanded = !expanded)}
				aria-expanded={expanded}
				title={expanded ? m.chat_v2_compaction_hide_summary() : m.chat_v2_compaction_show_summary()}
			>
				<span class="message">{compactedLabel}</span>
				<span class="chevron agent-trace-chevron" class:expanded aria-hidden="true">
					<IconChevronRight />
				</span>
			</button>
		{:else}
			<div class="message-static agent-trace-static">
				<span class="message">{compactedLabel}</span>
			</div>
		{/if}
	</div>

	{#if expanded && entry.summary}
		<div class="summary-body rv-blur" style="--dur: 200ms; --blur: 2px;">
			<div class="summary-header">{m.chat_v2_compaction_show_summary()}</div>
			<div class="summary-text">{entry.summary}</div>
		</div>
	{/if}
</div>

<style>
	.compaction-row.running .row-icon {
		color: var(--brand);
		animation: spin 2s linear infinite;
	}


	.elapsed {
		color: var(--ink-faint);
		font: var(--text-meta) var(--font-mono);
		font-variant-numeric: tabular-nums;
	}

	.message {
		user-select: text;
		word-break: break-word;
	}

	.summary-body {
		margin-top: 2px;
		border-left: 1px solid var(--line);
		margin-left: 3px;
		padding-left: 10px;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.summary-header {
		font-weight: 500;
		color: var(--ink-faint);
		text-transform: uppercase;
		font-size: var(--text-caption);
		letter-spacing: 0.05em;
	}

	.summary-text {
		color: var(--ink-muted);
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 240px;
		overflow-y: auto;
		scrollbar-gutter: stable;
		font-size: var(--text-sm);
		line-height: 1.45;
		padding: 4px 8px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		user-select: text;
	}
</style>
