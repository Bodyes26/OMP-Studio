<!--
	Anteprima del composer con le stesse zone di quello vero: contesto sul bordo,
	barra a sinistra, vicino a Invio, riga macchina e riga di stato.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { CommandManifestEntry, ComposerLayout, ComposerZone, PinnedCommand } from '#lib/agent/commandCatalog/types.ts';
	import { itemsInZone, partitionToolbar } from '#lib/agent/commandCatalog/layout.ts';
	import { resolveCommandText } from '#lib/agent/commandCatalog/text.ts';
	import Meter from '#lib/ui/Meter.svelte';
	import { formatTokens } from '#lib/utils/format.ts';
	import { IconArrowUp, IconMonitor, IconMore } from '#lib/icons.ts';
	import '#lib/agent/components/composerControls.css';
	import PreviewControl from './PreviewControl.svelte';
	import type { DragState } from './drag.ts';

	let { layout, entries, selectedId, drag, onSelect, onRemove, onShift, onDragStart }: {
		layout: ComposerLayout;
		entries: Map<string, CommandManifestEntry>;
		selectedId: string | null;
		drag: DragState | null;
		onSelect: (id: string) => void;
		onRemove: (id: string) => void;
		onShift: (id: string, delta: -1 | 1) => void;
		onDragStart: (event: PointerEvent, id: string) => void;
	} = $props();

	const toolbar = $derived(partitionToolbar(itemsInZone(layout, 'toolbar')));

	function handleKey(event: KeyboardEvent, id: string) {
		if (event.key === 'Enter' || event.key === ' ') onSelect(id);
		else if (event.key === 'Delete' || event.key === 'Backspace') onRemove(id);
		else if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) onShift(id, event.key === 'ArrowLeft' ? -1 : 1);
		else return;
		event.preventDefault();
	}
</script>

{#snippet item(pin: PinnedCommand)}
	{@const entry = entries.get(pin.id)}
	{#if entry}
		{@const title = resolveCommandText(entry).title}
		<div
			class="slot"
			class:selected={selectedId === pin.id}
			class:moving={drag?.id === pin.id}
			role="button"
			tabindex="0"
			aria-label={title}
			aria-pressed={selectedId === pin.id}
			title={title}
			data-command={pin.id}
			onclick={() => onSelect(pin.id)}
			onkeydown={(e) => handleKey(e, pin.id)}
			onpointerdown={(e) => onDragStart(e, pin.id)}
		>
			<span inert><PreviewControl {pin} {entry} /></span>
		</div>
	{/if}
{/snippet}

{#snippet bar(zone: ComposerZone, pins: PinnedCommand[])}
	<div class="bar {zone}" data-zone={zone} role="group" aria-label={zone === 'toolbar' ? m.stg_cmd_zone_left() : zone === 'right' ? m.stg_cmd_zone_right() : zone === 'machine' ? m.stg_cmd_zone_machine() : m.stg_cmd_zone_status()}>
		{#each pins as pin (pin.id)}
			{#if drag?.zone === zone && drag.beforeId === pin.id}<span class="gap" aria-hidden="true"></span>{/if}
			{@render item(pin)}
		{/each}
		{#if drag?.zone === zone && drag.beforeId === null}<span class="gap" aria-hidden="true"></span>{/if}
	</div>
{/snippet}

<div class="preview composer-faces" class:dragging={drag !== null} data-preview>
	<div class="shell">
		{#if toolbar.right.length}
			<div class="edge" data-zone="toolbar">
				{#each toolbar.right as pin (pin.id)}
					<div
						class="slot edge-slot"
						class:selected={selectedId === pin.id}
						role="button"
						tabindex="0"
						aria-label={m.chat_v2_composer_context_title()}
						aria-pressed={selectedId === pin.id}
						data-command={pin.id}
						onclick={() => onSelect(pin.id)}
						onkeydown={(e) => handleKey(e, pin.id)}
						onpointerdown={(e) => onDragStart(e, pin.id)}
					>
						<Meter value={0.03} stretch />
						<span class="edge-text">{m.composer_context_edge({ percent: 3, total: formatTokens(100000) })}</span>
					</div>
				{/each}
			</div>
		{/if}
		<div class="text"><span class="prompt" aria-hidden="true">›</span>{m.stg_cmd_fake_placeholder()}</div>
		<div class="line">
			<span class="more" aria-hidden="true"><IconMore /></span>
			{@render bar('toolbar', [...toolbar.left, ...toolbar.center])}
			{@render bar('right', itemsInZone(layout, 'right'))}
			<span class="send" aria-hidden="true"><IconArrowUp /></span>
		</div>
	</div>
	<div class="below">
		<span class="machine-chip"><IconMonitor />{m.stg_cmd_machine_chip()}</span>
		{@render bar('machine', itemsInZone(layout, 'machine'))}
	</div>
	<div class="below">{@render bar('statusLine', itemsInZone(layout, 'statusLine'))}</div>
</div>

<style>
	.preview { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
	.shell { border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-raised); }
	.edge { display: flex; padding: 4px 14px 0; }
	.edge-slot { display: flex; flex: 1; align-items: center; gap: 8px; }
	.edge-text { flex: none; color: var(--ink-muted); font-size: var(--text-caption); font-variant-numeric: tabular-nums; }
	.text { display: flex; gap: 8px; padding: 10px 14px; color: var(--ink-faint); font-size: var(--text-body); }
	.prompt { color: var(--brand-ink); font-family: var(--font-mono); font-weight: 700; }
	.line { display: flex; align-items: center; gap: 4px; padding: 6px 14px 10px; }
	.more, .send { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; color: var(--ink-muted); --icon-size: 15px; }
	.send { border-radius: var(--radius-full); background: var(--brand); color: var(--on-brand); }
	.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; min-width: 0; min-height: 28px; border-radius: var(--radius-sm); }
	.toolbar { flex: 1; }
	.right { justify-content: flex-end; }
	.dragging .bar { min-width: 44px; background: var(--bg-hover); }
	.below { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: 0 4px; color: var(--ink-muted); }
	.below .bar { flex: 1; }
	.machine-chip { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-label); --icon-size: 13px; }
	.slot { display: inline-flex; border-radius: var(--radius-sm); cursor: grab; touch-action: none; user-select: none; }
	.slot > span { display: inline-flex; pointer-events: none; }
	.slot:hover { background: var(--bg-hover); }
	.slot.selected { background: var(--bg-active); }
	.slot:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.slot.moving { opacity: 0.35; }
	/* Lo spazio si apre dove finira' il comando, senza bordo colorato. */
	.gap { display: inline-block; width: 36px; height: 28px; }
</style>
