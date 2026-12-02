<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { chatReveal } from '#lib/agent/motion.ts';
	import type { PendingRestoreState } from '#lib/stores/pendingRestore.svelte.ts';

	// Avviso fermo in cima alla colonna Git (COM-006): non interrompe, mostra i
	// file che tornerebbero e resta finche' non si decide. In errore lo stesso
	// riquadro porta il testo di git e «Riprova».
	let {
		state,
		onRestore,
		onLater
	}: {
		state: PendingRestoreState;
		onRestore: () => void;
		onLater: () => void;
	} = $props();

	const active = $derived(state.pending[0]);
	const failed = $derived(state.status === 'error');
	const restoring = $derived(state.status === 'restoring');
	const body = $derived(
		active.currentWorktree && state.notice
			? state.notice
			: m.pending_restore_notice_body({ count: active.files })
	);
</script>

<div
	class="pending-restore"
	class:failed
	role={failed ? 'alert' : 'status'}
	aria-live={failed ? 'assertive' : 'polite'}
	transition:chatReveal={{ blur: 6, distance: 0 }}
>
	<div class="pending-head">
		<span class="pending-dot" aria-hidden="true"></span>
		<span class="pending-title">
			{failed ? m.pending_restore_failed_title() : m.pending_restore_title()}
		</span>
		{#if state.total > 1}
			<span class="pending-index">
				{m.pending_restore_position({ index: state.index, total: state.total })}
			</span>
		{/if}
	</div>

	<p class="pending-body">
		{failed ? m.t11w1_pending_restore_failed() : body}
	</p>

	{#if failed && state.error}
		<div class="pending-diagnostic">{state.error}</div>
	{/if}

	{#if !failed && active.paths.length > 0}
		<ul class="pending-files" aria-label={m.pending_restore_files_aria()}>
			{#each active.paths as path (path)}
				<li title={path}>{path}</li>
			{/each}
		</ul>
	{/if}

	<div class="pending-actions">
		<button
			type="button"
			class="ui-button ui-button-primary"
			disabled={restoring}
			onclick={onRestore}
		>
			{restoring
				? m.ui_alertbanner_ripristino_in_corso_6d9b()
				: failed
					? m.alert_retry()
					: m.pending_restore_retry()}
		</button>
		<button type="button" class="ui-button ui-button-ghost" disabled={restoring} onclick={onLater}>
			{m.pending_restore_later()}
		</button>
	</div>
</div>

<style>
	.pending-restore {
		margin: 0 var(--space-2) var(--space-2);
		padding: var(--space-2);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		line-height: 1.45;
	}

	/* Solo il bordo e il punto portano il colore: il fondo resta neutro. */
	.pending-restore.failed {
		border-color: color-mix(in oklab, var(--danger) 45%, var(--line));
	}

	.pending-head {
		display: flex;
		align-items: baseline;
		gap: var(--space-1);
		min-width: 0;
	}

	.pending-dot {
		flex-shrink: 0;
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--warn-glyph);
		transform: translateY(-1px);
	}

	.failed .pending-dot {
		background: var(--danger);
	}

	.pending-title {
		min-width: 0;
		font-weight: 600;
		color: var(--ink);
	}

	.pending-index {
		margin-left: auto;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.pending-body {
		margin: var(--space-1) 0 0;
		color: var(--ink-muted);
	}

	.pending-diagnostic {
		margin-top: var(--space-1);
		padding: 4px var(--space-1);
		background: var(--bg-sunken);
		border-radius: var(--radius-sm);
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		color: var(--ink-muted);
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 96px;
		overflow-y: auto;
	}

	.pending-files {
		margin: var(--space-1) 0 0;
		padding: 2px var(--space-1);
		list-style: none;
		background: var(--bg-sunken);
		border-radius: var(--radius-sm);
		max-height: 120px;
		overflow-y: auto;
	}

	.pending-files li {
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		color: var(--ink-muted);
		padding: 1px 0;
		overflow-wrap: anywhere;
	}

	.pending-actions {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin-top: var(--space-2);
	}
</style>
