<!--
  Riga di attesa di un comando pesante (PERF-033).

  Compare solo mentre il comando e' in coda: motivo, progetto, tempo di attesa,
  scadenza, avvio forzato e annullamento della singola attesa. Discreta e della
  stessa famiglia delle righe di traccia; usata sia nel gruppo collassato, sia
  nella riga espansa.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconSchedule } from '#lib/icons.ts';
	import { pace, paceDuration, paceProject } from '#lib/stores/pace.svelte.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import type { PaceEntryState } from '../paceWait';

	let { info }: { info: PaceEntryState } = $props();

	let pending = $state<'force' | 'cancel' | null>(null);
	let done = $state<'force' | 'cancel' | null>(null);
	let error = $state<string | null>(null);

	const job = $derived(info.job);
	const blockers = $derived([...new Set(pace.jobs.filter((item) => item.startedAt !== null).map(paceProject))].join(', '));
	const busy = $derived(pending !== null || done !== null);

	async function act(action: 'force' | 'cancel') {
		if (busy) return;
		pending = action;
		error = null;
		try {
			await pace.act(job.id, action);
			done = action;
		} catch {
			error = action === 'force' ? m.chat_pace_force_failed() : m.chat_pace_cancel_failed();
		} finally {
			pending = null;
		}
	}
</script>

<div class="pace-wait" class:cancelled={info.cancelled}>
	<span class="pace-icon" aria-hidden="true">
		{#if info.cancelled}
			<StatusMark status="aborted" label={m.chat_pace_cancelled_short()} />
		{:else}
			<IconSchedule />
		{/if}
	</span>
	<span class="pace-status">
		{info.cancelled ? m.chat_pace_cancelled_short() : m.chat_pace_waiting()}
	</span>
	{#if info.cancelled}
		<span class="pace-reason">{m.chat_pace_cancelled_note()}</span>
	{:else}
		<span class="pace-reason">{m.chat_pace_wait_reason({ projects: blockers })}</span>
	{/if}
	<span class="pace-project" title={m.chat_pace_project_label()}>
		{m.chat_pace_project({ project: paceProject(job) })}
	</span>
	<span class="pace-timer tabular-nums" title={m.chat_pace_meta_wait()}>
		{paceDuration(info.waitMs)}
	</span>
	{#if info.waiting}
		{#if job.waitSeconds > 0}
			<span class="pace-deadline">
				{info.remainingMs > 0
					? m.chat_pace_wait_deadline({ time: paceDuration(info.remainingMs) })
					: m.chat_pace_wait_due()}
			</span>
		{/if}
		<span class="pace-actions">
			<button
				type="button"
				class="ui-button ui-button-secondary ui-button-sm ui-press"
				disabled={busy}
				title={m.chat_pace_force_title()}
				onclick={() => void act('force')}
			>
				{m.chat_pace_force()}
			</button>
			<button
				type="button"
				class="ui-button ui-button-ghost ui-button-sm ui-press"
				disabled={busy}
				title={m.chat_pace_cancel_title()}
				onclick={() => void act('cancel')}
			>
				{m.chat_pace_cancel()}
			</button>
		</span>
	{/if}
</div>
{#if error}
	<p class="pace-error" role="alert">{error}</p>
{/if}

<style>
	.pace-wait {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		min-width: 0;
		min-height: 24px;
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}

	.pace-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 16px;
		height: 16px;
		color: var(--ink-muted);
		--icon-size: 13px;
	}

	.pace-status {
		color: var(--ink);
		font-weight: 500;
	}

	.pace-reason {
		min-width: 0;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.pace-project {
		min-width: 0;
		color: var(--ink-faint);
		overflow-wrap: anywhere;
	}

	.pace-timer {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		color: var(--ink);
	}

	.pace-deadline {
		min-width: 0;
		color: var(--ink-faint);
		overflow-wrap: anywhere;
	}

	.pace-actions {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-left: auto;
		flex-shrink: 0;
	}

	.pace-actions :global(.ui-button) {
		min-height: 22px;
		padding: 1px 8px;
		font-size: var(--text-caption);
	}

	.pace-error {
		margin: 2px 0 0;
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		color: var(--danger);
	}

	.cancelled .pace-status {
		color: var(--ink-muted);
	}

	.cancelled .pace-reason {
		color: var(--ink-faint);
	}
</style>
