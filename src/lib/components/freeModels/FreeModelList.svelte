<!--
	Modelli in ordine, trascinabili e spostabili da tastiera; sotto quelli non in uso
	e la riga dell'ultimo controllo. Il trascinamento usa gli eventi del puntatore:
	su Windows la finestra Tauri intercetta il drag and drop di HTML.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { FreeModelRow, FreeModelsView } from '#lib/freeModels/types.ts';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { formatRelativeTime } from '#lib/agent/sessionModes.ts';
	import { IconChevronRight, IconCircleAlert, IconGift, IconGrip } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { changeOrder, queueFreeAction, setProviderExcluded, toggleExcludedModel } from './actions.ts';
	import FreeModelLine from './FreeModelLine.svelte';
	import { movedOrder } from './order.ts';
	import { formatDay, statusPosition } from './status.ts';

	let { view, busy, onChooseProvider }: {
		view: FreeModelsView;
		busy: boolean;
		onChooseProvider: () => void;
	} = $props();

	let dragged = $state<string | null>(null);
	let over = $state<{ selector: string; after: boolean } | null>(null);
	let list = $state<HTMLOListElement | null>(null);

	const bySelector = $derived(new Map(view.models.map((row) => [row.selector, row])));

	const pool = $derived(
		view.models
			.filter((row) => statusPosition(row.status) !== null)
			.sort((a, b) => statusPosition(a.status)! - statusPosition(b.status)!)
	);
	const reserve = $derived(
		view.reserve.map((selector) => bySelector.get(selector)).filter((row): row is FreeModelRow => !!row)
	);
	const listed = $derived([...pool, ...reserve]);
	const movable = $derived(
		listed.filter((row) => row.status.kind === 'active' || row.status.kind === 'reserve').map((row) => row.selector)
	);

	const OUT_ORDER = [
		'untested', 'needsFreeAccount', 'trialBills', 'failed', 'ineligible',
		'preempted', 'providerDisabled', 'providerExcluded', 'userExcluded', 'denied', 'removed'
	];
	const out = $derived.by(() => {
		const shown = new Set(listed.map((row) => row.selector));
		return view.models
			.filter((row) => !shown.has(row.selector))
			.sort((a, b) => OUT_ORDER.indexOf(a.status.kind) - OUT_ORDER.indexOf(b.status.kind) || a.name.localeCompare(b.name));
	});

	const providers = $derived(new Map(view.providers.map((provider) => [provider.id, provider])));
	const sourceErrors = $derived(view.sources.filter((source) => source.error).slice(0, 3));

	const provider = (row: FreeModelRow) => (row.catalogProvider ? providers.get(row.catalogProvider) : undefined);
	const privacyUrl = (row: FreeModelRow) => provider(row)?.privacyUrl ?? provider(row)?.privacy.settingUrl ?? null;

	async function move(selector: string, to: number): Promise<void> {
		const order = movedOrder(view.settings.order, listed.map((row) => row.selector), movable, selector, to);
		if (!order) return;
		const name = bySelector.get(selector)?.name ?? selector;
		const position = Math.max(0, Math.min(movable.length - 1, to)) + 1;
		await changeOrder(m.stg_free_undo_moved({ name, position }), order);
	}

	async function moveByKey(event: KeyboardEvent, selector: string): Promise<void> {
		const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
		if (!step) return;
		event.preventDefault();
		await move(selector, movable.indexOf(selector) + step);
		await tick();
		list?.querySelector<HTMLElement>(`[data-model="${CSS.escape(selector)}"] .grip`)?.focus();
	}

	function startDrag(event: PointerEvent, selector: string): void {
		const control = (event.target as HTMLElement).closest('button');
		if (event.button !== 0 || busy || (control && !control.classList.contains('grip'))) return;
		event.preventDefault();
		(control as HTMLElement | null)?.focus();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		dragged = selector;
		over = null;
	}

	function dragOver(event: PointerEvent): void {
		if (!dragged) return;
		const item = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-model]');
		const selector = item?.dataset.model;
		if (!item || !selector || !movable.includes(selector)) {
			over = null;
			return;
		}
		const box = item.getBoundingClientRect();
		over = { selector, after: event.clientY > box.top + box.height / 2 };
	}

	function endDrag(): void {
		if (dragged && over) {
			const from = movable.indexOf(dragged);
			let to = movable.indexOf(over.selector) + (over.after ? 1 : 0);
			if (from < to) to -= 1;
			void move(dragged, to);
		}
		cancelDrag();
	}

	function cancelDrag(): void {
		dragged = null;
		over = null;
	}
</script>

{#snippet line(row: FreeModelRow)}
	<FreeModelLine
		{row}
		providerLabel={provider(row)?.label ?? row.provider}
		privacyUrl={privacyUrl(row)}
		{busy}
		onExclude={() => void toggleExcludedModel(row.selector, row.name)}
		onIncludeProvider={() => void setProviderExcluded(row.provider, provider(row)?.label ?? row.provider, false)}
		onRetry={() => void queueFreeAction(() => freeModelsStore.probe(row.selector))}
	/>
{/snippet}

{#if view.config?.fallbackOn === 'usage-limit'}
	<p class="warning">
		<IconCircleAlert />
		<span>{m.free_fallback_on_desc({ mode: view.config.fallbackOn })}</span>
		<button type="button" class="link" onclick={() => settingsStore.openSection('roles')}>{m.stg_free_change()}</button>
	</p>
{/if}

<div class="models" class:off={!view.settings.enabled}>
	{#if !view.settings.enabled && listed.length > 0}
		<p class="lead">{m.free_pool_preview_note()}</p>
	{/if}

	{#if listed.length > 0}
		<p class="lead">
			{view.settings.order.length > 0 ? m.stg_free_order_manual() : m.stg_free_order_auto()}
			{#if view.settings.order.length > 0}
				<button type="button" class="link" disabled={busy} onclick={() => void changeOrder(m.stg_free_undo_auto(), [])}>
					{m.stg_free_order_reset()}
				</button>
			{/if}
		</p>
		<ol bind:this={list}>
			{#each listed as row, index (row.selector)}
				{@const slot = movable.indexOf(row.selector)}
				{#if index === pool.length}
					<li class="divider">{m.stg_free_reserve_title()}</li>
				{/if}
				<li
					data-model={row.selector}
					class:movable={slot >= 0}
					class:dragging={dragged === row.selector}
					class:before={over?.selector === row.selector && !over.after}
					class:after={over?.selector === row.selector && over.after}
					onpointerdown={slot >= 0 ? (event) => startDrag(event, row.selector) : undefined}
					onpointermove={dragOver}
					onpointerup={endDrag}
					onpointercancel={cancelDrag}
				>
					{#if slot >= 0}
						<button
							type="button"
							class="grip"
							aria-label={m.stg_free_move({ name: row.name, position: index + 1 })}
							onkeydown={(event) => void moveByKey(event, row.selector)}
						><IconGrip /></button>
					{:else}
						<span class="grip" aria-hidden="true"></span>
					{/if}
					<span class="position">{index + 1}</span>
					{@render line(row)}
				</li>
			{/each}
		</ol>
	{:else}
		<div class="empty">
			<span class="glyph"><IconGift /></span>
			<span>
				<strong>{m.stg_free_empty_title()}</strong>
				<small>{view.models.length === 0 ? m.free_pool_no_models() : m.free_pool_empty_desc()}</small>
			</span>
			<button type="button" class="ui-button ui-button-primary ui-button-sm" onclick={onChooseProvider}>
				{m.stg_free_choose_provider()}
			</button>
		</div>
	{/if}

	{#if out.length > 0}
		<details>
			<summary><span class="chevron"><IconChevronRight /></span>{m.stg_free_out_title()}<span class="ui-count">{out.length}</span></summary>
			<ul>
				{#each out as row (row.selector)}
					<li>{@render line(row)}</li>
				{/each}
			</ul>
		</details>
	{/if}
</div>

<div class="footer">
	<p>
		{m.stg_free_checked({ when: view.refreshedAt ? formatRelativeTime(view.refreshedAt) : m.free_footer_never() })}
		{#if view.refreshing || busy}
			<span role="status">{m.free_footer_refreshing()}</span>
		{/if}
		<button type="button" class="link" disabled={busy} title={m.free_footer_refresh_tooltip()} onclick={() => void queueFreeAction(() => freeModelsStore.refresh(false))}>
			{m.stg_free_check_now()}
		</button>
		<button type="button" class="link" disabled={busy || view.models.length === 0} title={m.free_footer_retry_all_tooltip()} onclick={() => void queueFreeAction(() => freeModelsStore.refresh(true))}>
			{m.free_footer_retry_all()}
		</button>
	</p>
	<p>{m.free_footer_catalog({ date: formatDay(view.catalogGeneratedAt) })}</p>
	{#if view.catalogError}
		<p class="warn" title={view.catalogError}>{m.free_footer_catalog_error()}</p>
	{/if}
	{#each sourceErrors as source, index (source.source + index)}
		<p class="warn">{m.free_footer_source_error({ source: source.source, error: source.error ?? '' })}</p>
	{/each}
</div>

<style>
	.off { opacity: 0.6; }
	.lead { margin: 10px 0 6px; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.55; }
	.link { padding: 2px 6px; border: 0; background: none; color: var(--brand-ink); font: inherit; font-size: var(--text-label); cursor: pointer; }
	.link:hover:not(:disabled) { text-decoration: underline; }
	.link:disabled { opacity: 0.4; cursor: not-allowed; }
	ol, ul { list-style: none; margin: 0; padding: 0; }
	li { position: relative; display: flex; align-items: center; gap: 12px; min-height: 50px; padding: 4px 0; border-bottom: 1px solid var(--line); }
	li.movable { cursor: grab; touch-action: none; user-select: none; }
	li.movable:hover { background: var(--bg-hover); }
	li.dragging { opacity: 0.4; cursor: grabbing; }
	li.before::before, li.after::after { content: ''; position: absolute; left: 0; right: 0; height: 2px; border-radius: 2px; background: var(--brand); }
	li.before::before { top: -1px; }
	li.after::after { bottom: -1px; }
	li.divider { min-height: 30px; color: var(--ink-muted); font-size: var(--text-caption); }
	.grip { display: inline-flex; justify-content: center; flex: none; width: 20px; padding: 4px 0; margin-right: -6px; border: 0; background: none; color: var(--ink-faint); cursor: inherit; --icon-size: 15px; }
	.position { width: 16px; flex: none; color: var(--ink-muted); font-size: var(--text-caption); font-variant-numeric: tabular-nums; text-align: center; }
	summary { display: flex; align-items: center; gap: 7px; min-height: 34px; margin-top: 8px; font-size: var(--text-label); font-weight: 550; cursor: pointer; list-style: none; }
	summary::-webkit-details-marker { display: none; }
	.chevron { display: inline-flex; color: var(--ink-faint); transition: rotate var(--dur-fast) var(--ease-out); --icon-size: 14px; }
	details[open] .chevron { rotate: 90deg; }
	:global(:root[data-animations='false']) .chevron { transition: none; }
	.empty { display: flex; align-items: center; gap: 14px; margin-top: 10px; padding: 16px 18px; border-radius: var(--radius-lg); background: var(--bg-raised); }
	.empty > span:nth-child(2) { flex: 1; display: flex; flex-direction: column; gap: 2px; }
	.empty strong { font-size: var(--text-label); }
	.empty small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.45; }
	.glyph { display: inline-flex; color: var(--brand-ink); --icon-size: 20px; }
	.warning { display: flex; align-items: center; gap: 9px; margin: 10px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; --icon-size: 15px; }
	.warning :global(svg) { flex: none; color: var(--warn); }
	.warning span { flex: 1; }
	.footer { margin-top: 10px; }
	.footer p { margin: 2px 0 0; color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.6; }
	.footer .warn { color: var(--warn); }
</style>
