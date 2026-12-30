<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { stripEditorContext } from '#lib/editor/editorContextParsing.ts';
	import { IconChevronDown, IconChevronRight, IconClose, IconPencil, IconRedo, IconSchedule } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { AutoOpen, Lingering, TRAY_EXIT_MS } from '../motionState.svelte';
	import type { QueuedMessage } from '../session.svelte';

	let { chips, onEdit, onRemove, onPromote } = $props<{
		chips: QueuedMessage[];
		onEdit: (chip: QueuedMessage) => void;
		onRemove: (chip: QueuedMessage) => void;
		onPromote: (chip: QueuedMessage) => void;
	}>();

	const linger = new Lingering<QueuedMessage[]>(TRAY_EXIT_MS);
	const list = new AutoOpen();
	$effect.pre(() => list.sync(chips.length > 1));
	const collapsed = $derived(chips.length > 1 && !list.open);
	$effect(() => {
		linger.update(chips.length ? chips : undefined);
	});
	$effect(() => () => linger.dispose());

	// Solo la presentazione perde il contesto dell'editor: le azioni usano il chip originale.
	function preview(text: string): string {
		const clean = text.replace(/\s+/g, ' ').trim();
		return clean.length > 80 ? `${clean.slice(0, 79)}…` : clean;
	}
</script>

{#if linger.shown}
	{@const rows = linger.shown}
	<div class="queue-fold" class:tray-out={linger.leaving} class:tray-in={!linger.leaving} inert={linger.leaving}>
		<div class="tray-fold-inner" role="status" aria-label={m.chat_v2_queue_aria()}>
			{#if rows.length > 1}
				<button class="summary" type="button" aria-expanded={!collapsed} onclick={() => list.toggle()}>
					{#if collapsed}<IconChevronRight size={13} />{:else}<IconChevronDown size={13} />{/if}
					{m.chat_v2_queue_count({ count: rows.length })}
					{#if collapsed}<span>{preview(stripEditorContext(rows[0]!.text))}</span>{/if}
				</button>
			{/if}
			{#if !collapsed}
				<div class="queue-list">
					{#each rows as chip, index (index)}
						{@const visible = stripEditorContext(chip.text)}
						{@const label = preview(visible)}
						{@const steer = chip.queue === 'steering'}
						<div class="queue-row">
							<span class="kind" class:steer>
								{#if steer}<IconRedo size={16} />{m.chat_v2_queue_steer()}
								{:else}<IconSchedule size={16} />{m.chat_v2_queue_followup()}{/if}
							</span>
							<div class="bubble">
								<Tooltip text={visible} placement="top" offset={6}>
									<button type="button" class="message" aria-label={`${m.chat_v2_queue_edit()}: ${label}`} onclick={() => onEdit(chip)}>{visible}</button>
								</Tooltip>
								{#if !steer}
									<Tooltip text={m.chat_v2_queue_promote()}>
										<button type="button" aria-label={`${m.chat_v2_queue_promote()}: ${label}`} onclick={() => onPromote(chip)}><IconRedo size={15} /></button>
									</Tooltip>
								{/if}
								<Tooltip text={m.chat_v2_queue_edit()}>
									<button type="button" aria-label={`${m.chat_v2_queue_edit()}: ${label}`} onclick={() => onEdit(chip)}><IconPencil size={15} /></button>
								</Tooltip>
								<Tooltip text={m.chat_v2_queue_remove()}>
									<button type="button" class="remove" aria-label={`${m.chat_v2_queue_remove()}: ${label}`} onclick={() => onRemove(chip)}><IconClose size={16} /></button>
								</Tooltip>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.queue-fold { container-type: inline-size; }
	.tray-fold-inner { padding-bottom: 12px; }
	.queue-list { max-height: min(28vh, 234px); overflow-y: auto; overscroll-behavior: contain; }
	.queue-row, .kind, .bubble, button { display: flex; align-items: center; }
	.queue-row { justify-content: flex-end; gap: 12px; }
	.queue-row + .queue-row { margin-top: 6px; }
	.kind, .summary { gap: 6px; color: var(--ink-muted); font: 550 var(--text-meta) var(--font-ui); white-space: nowrap; }
	.kind.steer, .message:hover { color: var(--brand-ink); }
	.bubble {
		min-width: 0;
		gap: 2px;
		padding: 6px 7px 6px 14px;
		border: 1px solid var(--line);
		border-radius: 16px 16px 6px 16px;
		background: var(--bg-raised);
	}
	.bubble :global(.tooltip-wrapper:first-child) { min-width: 0; margin-right: 10px; }
	button {
		justify-content: center;
		padding: 0;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
	}
	.bubble button:not(.message) { width: 26px; height: 26px; }
	.summary { max-width: 100%; margin-left: auto; padding: 6px; }
	.message, .summary span { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.message { display: block; height: 28px; color: var(--ink); font: inherit; font-size: var(--text-md); text-align: left; }
	button:not(.message):is(:hover, :focus-visible) { background: var(--bg-hover); color: var(--ink); }
	.bubble button.remove:is(:hover, :focus-visible) { background: color-mix(in srgb, var(--danger) 10%, transparent); color: var(--danger); }
	@container (max-width: 380px) {
		.queue-row { flex-direction: column; align-items: flex-end; gap: 3px; }
		.bubble { max-width: 100%; box-sizing: border-box; }
	}
</style>
