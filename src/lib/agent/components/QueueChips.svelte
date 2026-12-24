<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { stripEditorContext } from '#lib/editor/editorContextParsing.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { Lingering, TRAY_EXIT_MS } from '../motionState.svelte';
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

	// La coda entra ed esce piegando l'altezza: senza lingering l'ultimo chip
	// sparirebbe di colpo e il composer salterebbe.
	const linger = new Lingering<QueuedMessage[]>(TRAY_EXIT_MS);
	$effect(() => {
		linger.update(chips.length > 0 ? chips : undefined);
	});
	$effect(() => () => linger.dispose());

	// Il blocco [Editor Context] serve all'agente ma non e' parte del messaggio:
	// si toglie da anteprima, etichetta e tooltip, mentre la modifica/ripristino
	// ricevono ancora il testo integrale del chip (CMP-064).
	function accessiblePreview(text: string): string {
		const clean = stripEditorContext(text).replace(/\s+/g, ' ').trim();
		return clean.length > 80 ? `${clean.slice(0, 79)}…` : clean;
	}
</script>

<!-- Coda vuota = nessuna superficie: non disegnare nemmeno il contenitore. -->
{#if linger.shown !== undefined}
<div class="queue-fold" class:tray-out={linger.leaving} class:tray-in={!linger.leaving}>
	<div class="tray-fold-inner">
		<div class="queue-list" role="status" aria-label={m.chat_v2_queue_aria()}>
			{#each linger.shown as chip, index (index)}
				{@const visible = stripEditorContext(chip.text)}
				{@const preview = accessiblePreview(chip.text)}
				<div class="queue-row">
					<span class="kind">
						{chip.queue === 'steering' ? m.chat_v2_queue_steer() : m.chat_v2_queue_followup()}
					</span>
					<Tooltip text={visible} placement="top" offset={6}>
						<button
							type="button"
							class="message"
							aria-label={`${m.chat_v2_queue_edit()}: ${preview}`}
							onclick={() => onEdit(chip)}
						>{visible}</button>
					</Tooltip>
					<span class="actions">
						<button
							type="button"
							aria-label={`${m.chat_v2_queue_edit()}: ${preview}`}
							onclick={() => onEdit(chip)}
						>{m.chat_v2_queue_edit()}</button>
						<button
							type="button"
							aria-label={`${m.chat_v2_queue_remove()}: ${preview}`}
							onclick={() => onRemove(chip)}
						>{m.chat_v2_queue_remove()}</button>
						{#if chip.queue === 'followUp'}
							<button
								type="button"
								aria-label={`${m.chat_v2_queue_promote()}: ${preview}`}
								onclick={() => onPromote(chip)}
							>{m.chat_v2_queue_promote()}</button>
						{/if}
					</span>
				</div>
			{/each}
		</div>
	</div>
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
		gap: var(--space-1) var(--space-2);
		min-width: 0;
		padding: 7px 10px;
		border-radius: var(--radius-md);
		background: var(--bg-base);
	}
	.queue-row :global(.tooltip-wrapper) {
		flex: 1 1 140px;
		min-width: 0;
	}
	.kind {
		flex-shrink: 0;
		color: var(--brand-ink);
		font: 600 var(--text-caption) var(--font-mono);
	}
	.message {
		flex: 1;
		display: block;
		min-width: 0;
		padding: 0;
		border: 0;
		background: transparent;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		text-align: left;
		color: var(--ink);
		font-family: inherit;
		font-size: var(--text-trace);
		cursor: pointer;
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
</style>
