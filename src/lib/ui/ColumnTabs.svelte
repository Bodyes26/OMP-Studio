<script lang="ts">
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import Tooltip from './Tooltip.svelte';
	import { selectionRail } from './selectionRail';

	export interface ColumnTabItem {
		id: string;
		label: string;
		ariaLabel?: string;
		disabled?: boolean;
		/** Descrizione al passaggio e al fuoco (D8), es. la scorciatoia; l'etichetta resta il nome. */
		tooltip?: string;
		/** Punto ambra accanto all'etichetta, con la frase da mostrare al passaggio. */
		attention?: string;
		count?: number;
	}

	interface ColumnTabsProps {
		tabs: ColumnTabItem[];
		selected: string;
		onChange?: (id: string) => void;
		/** Clic o Invio sulla scheda anche quando e' gia' selezionata (es. riaprire un avviso ridotto). */
		onSelect?: (id: string) => void;
		ariaLabel?: string;
		tabIdPrefix?: string;
		panelIdPrefix?: string;
		indicatorPosition?: 'top' | 'bottom';
	}

	let {
		tabs = [],
		selected,
		onChange,
		onSelect,
		ariaLabel,
		tabIdPrefix = 'tab-',
		panelIdPrefix = 'panel-',
		indicatorPosition = 'bottom'
	}: ColumnTabsProps = $props();

	let tabEls = $state<(HTMLButtonElement | null)[]>([]);
	let rovingId = $state<string | null>(null);

	// Nelle corsie Lab il fuoco resta su una scheda disponibile.
	$effect(() => {
		const exists = tabs.some((t) => t.id === rovingId && !t.disabled);
		if (!exists) {
			rovingId = null;
		}
	});

	// La scheda scelta puo' cambiare da tastiera globale o da un'altra vista:
	// se resta fuori dalla striscia, l'indicatore sparisce.
	$effect(() => {
		void selected;
		const index = tabs.findIndex((tab) => tab.id === selected && !tab.disabled);
		if (index < 0) return;
		const tab = tabEls[index] ?? null;
		// Dopo il disegno: `scrollIntoView` forza il layout dell'intero documento.
		const frame = requestAnimationFrame(() => revealTab(tab));
		return () => cancelAnimationFrame(frame);
	});

	const effectiveFocusedId = $derived.by(() => {
		if (rovingId && tabs.some((t) => t.id === rovingId && !t.disabled)) {
			return rovingId;
		}
		if (selected && tabs.some((t) => t.id === selected && !t.disabled)) {
			return selected;
		}
		const firstEnabled = tabs.find((t) => !t.disabled);
		return firstEnabled?.id ?? null;
	});

	function selectTab(id: string) {
		const tab = tabs.find((t) => t.id === id);
		if (!tab || tab.disabled) return;
		rovingId = id;
		onSelect?.(id);
		if (id !== selected) {
			onChange?.(id);
		}
	}

	/** Porta una scheda in vista senza animazione quando il movimento e' ridotto. */
	function revealTab(tab: HTMLButtonElement | null) {
		if (!tab) return;
		tab.scrollIntoView({
			behavior: motionReduced() ? 'auto' : 'smooth',
			block: 'nearest',
			inline: 'nearest'
		});
	}

	function handleKeyDown(event: KeyboardEvent, index: number) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

		const enabledIndices = tabs
			.map((t, i) => (!t.disabled ? i : -1))
			.filter((i) => i >= 0);

		if (enabledIndices.length === 0) return;

		const currentPos = enabledIndices.indexOf(index);
		let targetPos = -1;

		switch (event.key) {
			case 'ArrowRight':
			case 'ArrowDown':
				targetPos = (currentPos + 1) % enabledIndices.length;
				break;
			case 'ArrowLeft':
			case 'ArrowUp':
				targetPos = (currentPos - 1 + enabledIndices.length) % enabledIndices.length;
				break;
			case 'Home':
				targetPos = 0;
				break;
			case 'End':
				targetPos = enabledIndices.length - 1;
				break;
			case ' ':
			case 'Enter': {
				event.preventDefault();
				const target = tabs[index];
				if (target && !target.disabled) {
					selectTab(target.id);
				}
				return;
			}
			default:
				return;
		}

		event.preventDefault();
		const nextIndex = enabledIndices[targetPos];
		const nextTab = tabs[nextIndex];
		if (nextTab) {
			rovingId = nextTab.id;
			// Prima il fuoco, poi la corsa: un `focus()` semplice farebbe
			// scattare la striscia e la transizione non si vedrebbe.
			tabEls[nextIndex]?.focus({ preventScroll: true });
			revealTab(tabEls[nextIndex]);
		}
	}
</script>

<div
	role="tablist"
	class="column-tabs-track"
	use:selectionRail={selected}
	class:indicator-top={indicatorPosition === 'top'}
	aria-label={ariaLabel}
>
	{#each tabs as tab, i (tab.id)}
		{#if tab.tooltip}
			<Tooltip text={tab.tooltip} placement="bottom">
				{@render tabButton(tab, i)}
			</Tooltip>
		{:else}
			{@render tabButton(tab, i)}
		{/if}
	{/each}
</div>

{#snippet tabButton(tab: ColumnTabItem, i: number)}
	{@const isSelected = selected === tab.id}
	{@const isDisabled = !!tab.disabled}
	{@const isFocusable = tab.id === effectiveFocusedId}
	<button
		bind:this={tabEls[i]}
		type="button"
		role="tab"
		id={`${tabIdPrefix}${tab.id}`}
		aria-controls={`${panelIdPrefix}${tab.id}`}
		aria-selected={isSelected}
		aria-label={tab.ariaLabel}
		disabled={isDisabled}
		tabindex={isDisabled ? -1 : isFocusable ? 0 : -1}
		class="column-tab-btn"
		class:selected={isSelected}
		onclick={() => selectTab(tab.id)}
		onkeydown={(e) => handleKeyDown(e, i)}
	>
		<span class="selection-rail" data-selected-rail={isSelected ? '' : undefined} aria-hidden="true"></span>
		<span class="column-tab-label">{tab.label}</span>
		{#if tab.count}
			<span class="ui-count tab-count">{tab.count}</span>
		{/if}
		{#if tab.attention}
			<span class="column-tab-dot" title={tab.attention} aria-hidden="true"></span>
		{/if}
	</button>
{/snippet}

<style>
	.column-tabs-track {
		display: flex;
		align-items: center;
		height: 32px;
		padding: 0;
		gap: 0;
		background: transparent;
		box-sizing: border-box;
		user-select: none;
	}

	/* Il wrapper del Tooltip deve occupare tutta l'altezza della traccia,
	   altrimenti l'indicatore da 2 px non poggia sul bordo. */
	.column-tabs-track > :global(.tooltip-wrapper) {
		align-self: stretch;
	}

	.column-tab-btn {
		position: relative;
		display: inline-flex;
		align-items: center;
		height: 100%;
		padding: 0 var(--space-2, 8px);
		background: transparent;
		border: none;
		border-bottom: 2px solid transparent;
		color: var(--ink-faint);
		cursor: pointer;
		outline: none;
		box-sizing: border-box;
		transition:
			color var(--dur-fast, 120ms) var(--ease-out),
			border-color var(--dur-fast, 120ms) var(--ease-out),
			background-color var(--dur-fast, 120ms) var(--ease-out);
	}

	.indicator-top .column-tab-btn {
		border-bottom: none;
		border-top: 2px solid transparent;
	}

	.tab-count {
		margin-inline-start: var(--space-1);
	}

	.column-tab-label {
		font-size: var(--text-label, 12px);
		font-weight: 500;
		letter-spacing: normal;
		text-transform: none;
		line-height: 1.4;
		white-space: nowrap;
	}

	/* La scheda attiva resta ferma: solo le inattive prendono il fondo d'hover,
	   cosi' l'indicatore non divide l'attenzione con una campitura. */
	.column-tab-btn:hover:not(:disabled):not(.selected) {
		color: var(--ink-muted);
		background: var(--bg-hover);
	}

	.column-tab-btn:active:not(:disabled):not(.selected) {
		background: var(--bg-active);
	}

	.column-tab-btn.selected {
		color: var(--ink);
	}

	/* Ambra dei segni grafici, non il testo: lo stato resta leggibile anche
	   quando la scheda e' quella selezionata. */
	.column-tab-dot {
		flex-shrink: 0;
		width: 5px;
		height: 5px;
		margin-left: 4px;
		border-radius: var(--radius-full);
		background: var(--warn-glyph);
	}

	.column-tab-btn .selection-rail {
		bottom: -2px;
	}
	.indicator-top .column-tab-btn .selection-rail {
		top: -2px;
		bottom: auto;
	}

	.column-tab-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.column-tab-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
