<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { stripEditorContext } from '#lib/editor/editorContext.ts';
	import type { QueuedMessage } from '../session.svelte';

	let {
		chips,
		onEdit,
		onRemove,
		onPromote
	} = $props<{
		/** Chip della coda di omp: steer prima, follow-up poi. Testo opaco. */
		chips: QueuedMessage[];
		onEdit: (chip: QueuedMessage) => void;
		onRemove: (chip: QueuedMessage) => void;
		onPromote: (chip: QueuedMessage) => void;
	}>();

	function truncate(text: string): string {
		const stripped = stripEditorContext(text);
		const clean = (stripped || text).replace(/\s+/g, ' ').trim();
		return clean.length > 70 ? `${clean.slice(0, 67)}...` : clean;
	}
</script>

<!-- Coda vuota = nessuna superficie: non disegnare nemmeno il contenitore. -->
{#if chips.length > 0}
<div class="queue-list" role="status" aria-label={m.chat_v2_queue_aria()}>
	{#each chips as chip, index (index)}
		<div class="queue-row">
			<span class="kind">
				{chip.queue === 'steering' ? m.chat_v2_queue_steer() : m.chat_v2_queue_followup()}
			</span>
			<span class="message" title={chip.text}>{truncate(chip.text)}</span>
			<span class="actions">
				<button type="button" onclick={() => onEdit(chip)}>{m.chat_v2_queue_edit()}</button>
				<button type="button" onclick={() => onRemove(chip)}>{m.chat_v2_queue_remove()}</button>
				{#if chip.queue === 'followUp'}
					<button type="button" onclick={() => onPromote(chip)}>{m.chat_v2_queue_promote()}</button>
				{/if}
			</span>
		</div>
	{/each}
</div>
{/if}

<style>
	.queue-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}
	.queue-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 8px;
		min-width: 0;
		padding: 4px 8px;
		border-radius: var(--radius-sm);
		background: var(--bg-base);
	}
	.kind {
		flex-shrink: 0;
		color: var(--brand-ink);
		font: 600 var(--text-caption) var(--font-mono);
	}
	.message {
		flex: 1 1 140px;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: var(--ink);
		font-size: var(--text-trace);
	}
	.actions {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		margin-left: auto;
		flex-shrink: 0;
	}
	button {
		flex-shrink: 0;
		min-height: 24px;
		border: 0;
		background: transparent;
		color: var(--brand-ink);
		font-size: var(--text-caption);
		cursor: pointer;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		transition: background-color var(--dur-fast) var(--ease-out);
	}
	button:hover {
		background: var(--bg-hover);
	}
	button:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}
</style>
