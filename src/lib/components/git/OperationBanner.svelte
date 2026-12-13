<script lang="ts">
	/**
	 * Operazione Git a meta' (RAM-011, RAM-016).
	 *
	 * Merge, rebase, cherry-pick o revert in corso: i conflitti restano visibili
	 * come stato, non come errore. Si puo' continuare, annullare o chiedere
	 * all'agente della corsia di risolverli; ogni altra azione della colonna
	 * resta chiusa finche' l'operazione non finisce.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronRight, IconClose, IconSparkles } from '#lib/icons.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import type { GitOperation } from '#lib/git/api.ts';

	let {
		operation,
		conflicts,
		detail,
		busy,
		agentAvailable,
		onContinue,
		onAbort,
		onAskAgent,
		onOpenFile
	}: {
		operation: GitOperation;
		conflicts: string[];
		/** Dettaglio di git da mostrare accanto ai conflitti (per esempio l'autostash). */
		detail?: string | null;
		busy: boolean;
		agentAvailable: boolean;
		onContinue: () => void;
		onAbort: () => void;
		onAskAgent: () => void;
		onOpenFile: (path: string) => void;
	} = $props();

	function operationLabel(op: GitOperation): string {
		if (op === 'rebase') return m.gitcol_operation_rebase();
		if (op === 'cherry-pick') return m.gitcol_operation_cherry_pick();
		if (op === 'revert') return m.gitcol_operation_revert();
		if (op === 'bisect') return m.gitcol_operation_bisect();
		return m.gitcol_operation_merge();
	}
</script>

<div class="operation-banner" role="status">
	<div class="banner-head">
		<StatusMark status="attention" />
		<span class="banner-title">{operationLabel(operation)}</span>
		{#if conflicts.length > 0}
			<span class="conflict-count">{m.gitcol_operation_conflicts({ count: conflicts.length })}</span>
		{/if}
	</div>

	{#if conflicts.length > 0}
		<ul class="conflict-list">
			{#each conflicts as path (path)}
				<li>
					<button type="button" class="conflict-row" title={m.gitcol_operation_open_file({ path })} onclick={() => onOpenFile(path)}>
						<span class="conflict-path">{path}</span>
						<span class="conflict-arrow" aria-hidden="true"><IconChevronRight /></span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if detail}
		<pre class="banner-detail">{detail}</pre>
	{/if}

	<div class="banner-actions">
		<button type="button" class="ui-button ui-button-primary banner-btn" disabled={busy} onclick={onContinue}>
			{m.gitcol_operation_continue()}
		</button>
		<button type="button" class="ui-button ui-button-secondary banner-btn" disabled={busy} onclick={onAbort}>
			<IconClose />{m.gitcol_operation_abort()}
		</button>
	</div>

	<button
		type="button"
		class="ui-button ui-button-ghost ask-agent"
		disabled={busy || !agentAvailable}
		title={agentAvailable ? m.gitcol_operation_ask_agent() : m.gitcol_operation_ask_agent_unavailable()}
		onclick={onAskAgent}
	>
		<IconSparkles />
		{m.gitcol_operation_ask_agent()}
	</button>
</div>

<style>
	.operation-banner {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: var(--space-2) var(--space-2) 0;
		padding: var(--space-2);
		background: color-mix(in oklab, var(--warn) 8%, var(--bg-raised));
		border: 1px solid color-mix(in oklab, var(--warn) 30%, var(--line));
		border-radius: var(--radius-lg);
	}

	.banner-head {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.banner-title {
		font-size: var(--text-body);
		font-weight: 550;
		color: var(--ink);
	}

	.conflict-count {
		margin-left: auto;
		font-size: var(--text-meta);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.conflict-list {
		display: flex;
		flex-direction: column;
		gap: 1px;
		margin: 0;
		padding: 0;
		list-style: none;
		max-height: 160px;
		overflow-y: auto;
	}

	.conflict-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 3px 6px;
		background: none;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		cursor: pointer;
		text-align: left;
	}

	.conflict-row:hover {
		background: var(--bg-hover);
	}

	.conflict-path {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.conflict-arrow {
		display: inline-flex;
		margin-left: auto;
		color: var(--ink-faint);
		--icon-size: 12px;
	}

	.banner-detail {
		margin: 0;
		padding: var(--space-1);
		background: var(--bg-sunken);
		border-radius: var(--radius-sm);
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		line-height: 1.4;
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 140px;
		overflow: auto;
	}

	.banner-actions {
		display: flex;
		gap: var(--space-1);
	}

	.banner-btn {
		height: 26px;
		padding: 0 var(--space-2);
		font-size: var(--text-caption);
	}

	.ask-agent {
		align-self: flex-start;
		height: 24px;
		padding: 0 6px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
</style>
