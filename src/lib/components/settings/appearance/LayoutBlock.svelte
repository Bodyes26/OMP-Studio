<!-- Disposizione della finestra e ordine delle colonne (COL-001…008): ogni scelta vale subito. -->
<script lang="ts">
	import { tick, type Component } from 'svelte';
	import { flip } from 'svelte/animate';
	import { m } from '#lib/paraglide/messages.js';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { revealEase } from '#lib/agent/motion.ts';
	import {
		IconChevronLeft, IconChevronRight, IconCodeXml, IconColumns3, IconComment, IconPanelLeft, IconRows2, IconSkill
	} from '#lib/icons.ts';
	import { resolveLayout, filesOnRight, moveColumn, type ColumnRole } from '#lib/panelGeometry.ts';
	import { DEFAULT_SETTINGS, settingsStore, type LayoutMode } from '#lib/stores/settings.svelte.ts';
	import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import { slotAt } from './appearance.ts';

	const COLUMNS: Record<ColumnRole, { icon: Component; label: () => string; detail: () => string }> = {
		files: { icon: IconPanelLeft, label: m.settings_appearance_columns_files, detail: m.stg_appearance_column_files_detail },
		agent: { icon: IconComment, label: m.settings_appearance_columns_agent, detail: m.stg_appearance_column_agent_detail },
		editor: { icon: IconCodeXml, label: m.settings_appearance_columns_editor, detail: m.stg_appearance_column_editor_detail }
	};
	const DETAILS: Record<LayoutMode, () => string> = {
		auto: m.stg_appearance_layout_auto_detail,
		horizontal: m.stg_appearance_layout_horizontal_detail,
		vertical: m.stg_appearance_layout_vertical_detail
	};
	const MOVED = [m.stg_appearance_moved_left, m.stg_appearance_moved_center, m.stg_appearance_moved_right];

	let width = $state(0);
	let height = $state(0);
	let row = $state<HTMLOListElement | null>(null);
	let dragged = $state<ColumnRole | null>(null);

	const mode = $derived(settingsStore.general.layoutMode);
	const order = $derived(settingsStore.general.columnOrder);
	const vertical = $derived(resolveLayout(mode, width, height) === 'vertical');
	const isDefault = $derived(order.every((role, i) => role === DEFAULT_SETTINGS.general.columnOrder[i]));
	const hint = $derived.by(() => {
		if (!vertical) return m.stg_appearance_columns_hint();
		const side = filesOnRight(order) ? m.stg_appearance_vertical_side_right() : m.stg_appearance_vertical_side_left();
		const top = order.find((role) => role !== 'files') === 'editor'
			? m.stg_appearance_vertical_top_editor() : m.stg_appearance_vertical_top_agent();
		return `${side} ${top}`;
	});

	function apply(columnOrder: ColumnRole[]) {
		settingsStore.patchGeneral({ columnOrder });
	}

	function announce(text: string, previous: ColumnRole[]) {
		noticeDeck.show({
			tone: 'info',
			text,
			duration: NOTICE_MS.read,
			actions: [{ label: m.stg_undo(), closes: true, run: () => apply(previous) }]
		});
	}

	function announceMove(role: ColumnRole, previous: ColumnRole[]) {
		const text = MOVED[settingsStore.general.columnOrder.indexOf(role)]({ column: COLUMNS[role].label() });
		announce(text, previous);
	}

	async function move(role: ColumnRole, delta: number) {
		const previous = [...order];
		const next = moveColumn(previous, role, delta);
		if (next.every((item, i) => item === previous[i])) return;
		apply(next);
		announceMove(role, previous);
		// Il riordino sposta il nodo nel DOM e il browser perde il fuoco.
		await tick();
		row?.querySelector<HTMLElement>(`[data-role="${role}"]`)?.focus();
	}

	function onKeydown(event: KeyboardEvent, role: ColumnRole) {
		if (event.target !== event.currentTarget || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
		event.preventDefault();
		void move(role, event.key === 'ArrowLeft' ? -1 : 1);
	}

	// Eventi del puntatore e non drag HTML5: nella webview di Tauri quello nativo e' intercettato.
	// Gli ascolti stanno sulla finestra perche' il riordino sposta il nodo trascinato.
	function startDrag(event: PointerEvent, role: ColumnRole) {
		if (event.button !== 0 || (event.target as Element).closest('button')) return;
		event.preventDefault();
		dragged = role;
	}

	function onPointerMove(event: PointerEvent) {
		if (!dragged || !row) return;
		const box = row.getBoundingClientRect();
		const delta = slotAt(event.clientX, box.left, box.width, order.length) - order.indexOf(dragged);
		if (delta) apply(moveColumn(order, dragged, delta));
	}

	let before: ColumnRole[] = [];
	function endDrag() {
		const role = dragged;
		dragged = null;
		if (role && before.some((item, i) => item !== order[i])) announceMove(role, before);
	}

	function restore() {
		const previous = [...order];
		apply([...DEFAULT_SETTINGS.general.columnOrder]);
		announce(m.stg_appearance_order_restored(), previous);
	}
</script>

<svelte:window
	bind:innerWidth={width}
	bind:innerHeight={height}
	onpointermove={onPointerMove}
	onpointerup={endDrag}
	onpointercancel={endDrag}
/>

<SettingsBlock title={m.stg_appearance_layout()}>
	{#snippet actions()}
		<Segmented
			boxed
			value={mode}
			options={[
				{ value: 'auto', label: m.stg_appearance_layout_auto(), leading: IconSkill },
				{ value: 'horizontal', label: m.settings_appearance_layout_horizontal(), leading: IconColumns3 },
				{ value: 'vertical', label: m.settings_appearance_layout_vertical(), leading: IconRows2 }
			]}
			ariaLabel={m.stg_appearance_layout()}
			onChange={(layoutMode) => settingsStore.patchGeneral({ layoutMode })}
		/>
	{/snippet}
	<p class="note">
		{DETAILS[mode]()}
		<kbd>{IS_MAC ? '⌘' : 'Ctrl'}</kbd> <kbd>{IS_MAC ? '⌥' : 'Alt'}</kbd> <kbd>L</kbd>
		{m.stg_appearance_layout_shortcut()}
	</p>
	<ol class="columns" aria-label={m.settings_appearance_columns_aria()} bind:this={row}>
		{#each order as role, i (role)}
			{@const column = COLUMNS[role]}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
			<li
				class:dragged={dragged === role}
				data-role={role}
				tabindex="0"
				aria-label={m.stg_appearance_column_position({ column: column.label(), position: i + 1 })}
				onkeydown={(event) => onKeydown(event, role)}
				onpointerdown={(event) => {
					before = [...order];
					startDrag(event, role);
				}}
				animate:flip={{ duration: motionReduced() || !settingsStore.accessibility.animations ? 0 : 210, easing: revealEase }}
			>
				<button
					type="button"
					class="ui-button ui-button-ghost step"
					tabindex="-1"
					disabled={i === 0}
					aria-label={m.settings_appearance_columns_move_left({ column: column.label() })}
					onclick={() => void move(role, -1)}
				><IconChevronLeft size={14} /></button>
				<span class="glyph" aria-hidden="true"><column.icon /></span>
				<span class="copy">
					<b>{column.label()}</b>
					<small>{column.detail()}</small>
				</span>
				<button
					type="button"
					class="ui-button ui-button-ghost step"
					tabindex="-1"
					disabled={i === order.length - 1}
					aria-label={m.settings_appearance_columns_move_right({ column: column.label() })}
					onclick={() => void move(role, 1)}
				><IconChevronRight size={14} /></button>
			</li>
		{/each}
	</ol>
	<div class="foot">
		<p class="note">{hint}</p>
		{#if !isDefault}
			<button type="button" class="ui-button ui-button-ghost" onclick={restore}>{m.settings_appearance_columns_reset()}</button>
		{/if}
	</div>
</SettingsBlock>

<style>
	.note { margin: 8px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	kbd { font-family: var(--font-mono); font-size: 10.5px; }
	.columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: 8px; min-height: 58px; padding: 0 4px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-raised); cursor: grab; touch-action: none; user-select: none; }
	li:hover { border-color: var(--line-strong); }
	li:focus-visible { box-shadow: var(--focus-wash); }
	li.dragged { border-color: var(--brand); cursor: grabbing; }
	.step { flex: none; width: 28px; height: 28px; padding: 0; }
	.glyph { display: inline-flex; color: var(--brand-ink); --icon-size: 16px; }
	.copy { display: flex; flex: 1; flex-direction: column; min-width: 0; }
	.copy b, .copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.copy b { font-size: var(--text-body); font-weight: 600; }
	.copy small { color: var(--ink-muted); font-size: var(--text-caption); }
	.foot { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
</style>
