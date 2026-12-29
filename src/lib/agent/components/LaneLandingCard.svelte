<!--
	«E' successo»: una riga nella chat di main per un ramo unito (RAM-032), con
	le sole due cose che servono dopo: rivedere e annullare.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { LaneLandingEntry } from '../session.svelte';
	import { laneLanding } from '#lib/lanes/laneLanding.svelte.ts';
	import { IconCheck, IconUndo } from '#lib/icons.ts';

	let { entry }: { entry: LaneLandingEntry } = $props();

	const record = $derived(laneLanding.records[entry.landingId]);
</script>

{#if record}
	<div class="landing-row" role="status">
		<span class="mark" aria-hidden="true">{#if record.kind === 'undone'}<IconUndo />{:else}<IconCheck />{/if}</span>
		<span class="text">
			{record.kind === 'undone'
				? m.union_undone({ branch: record.branch, target: record.targetBranch })
				: m.union_done({ branch: record.branch, target: record.targetBranch })}
			{#if record.kind === 'integrated'}
				{#each record.notes as note (note)}<span class="note">{note}</span>{/each}
			{/if}
		</span>
		{#if record.kind === 'integrated'}
			<span class="actions">
				{#if record.commit}
					<button type="button" class="ui-press" onclick={() => window.dispatchEvent(new CustomEvent('studio-open-commit', { detail: record.commit }))}>
						{m.union_action_changes()}
					</button>
				{/if}
				<button type="button" class="ui-press" disabled={record.isUndoing || record.askRevert} aria-busy={record.isUndoing} onclick={() => void laneLanding.undo(record.id)}>
					{record.isUndoing ? m.union_undoing() : m.union_undo()}
				</button>
			</span>
		{/if}
		{#if record.undoError}
			<span class="error" role="alert">{m.union_undo_failed({ reason: record.undoError })}</span>
		{/if}
	</div>
{/if}

<style>
	.landing-row {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px var(--space-2);
		margin: var(--space-2) 0;
		color: var(--ink);
		font: 400 var(--text-trace)/1.6 var(--font-ui);
	}
	.mark {
		display: inline-flex;
		align-self: center;
		color: var(--success);
		--icon-size: 14px;
	}
	.text {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.note {
		color: var(--ink-muted);
	}
	.note::before {
		content: ' ';
	}
	.actions {
		display: inline-flex;
		gap: var(--space-1);
	}
	button {
		min-height: 24px;
		padding: 0 var(--space-2);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		font-weight: 500;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		background: var(--bg-hover);
	}
	button:disabled {
		color: var(--ink-faint);
		cursor: default;
	}
	.error {
		flex-basis: 100%;
		color: var(--danger);
	}
</style>
