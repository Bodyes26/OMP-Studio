<!-- Ricerca, filtro ed elenco dei temi: la scelta vale subito per Studio e per omp. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconClose, IconSearch } from '#lib/icons.ts';
	import { themeStore } from '#lib/stores/theme.svelte.ts';
	import { THEME_GROUPS, THEME_NAMES, THEMES, swatchesFor } from '#lib/theme.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { filterThemes, listKeyIndex, type ThemeFilter } from './appearance.ts';

	const light = new Set(THEME_GROUPS.find((group) => group.mode === 'light')?.names);
	const swatches = new Map(THEME_NAMES.map((name) => [name, swatchesFor(THEMES[name])]));

	let query = $state('');
	let filter = $state<ThemeFilter>('all');
	let list = $state<HTMLElement | null>(null);

	const names = $derived(filterThemes(THEME_NAMES, light, filter, query));
	// Un solo tema in tabulazione: il corrente, o il primo se il filtro lo nasconde.
	const tabbable = $derived(names.includes(themeStore.current) ? themeStore.current : names[0]);

	// All'apertura il tema in uso e' gia' in vista; si muove solo l'elenco, non la pagina.
	$effect(() => {
		const node = list?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (list && node) list.scrollTop = node.offsetTop - (list.clientHeight - node.offsetHeight) / 2;
	});

	function move(event: KeyboardEvent, index: number) {
		const next = listKeyIndex(event.key, index, names.length);
		if (next === null) return;
		event.preventDefault();
		list?.querySelectorAll<HTMLElement>('[role="option"]')[next]?.focus();
	}

	function clear() {
		query = '';
		filter = 'all';
	}
</script>

<div class="picker">
	<div class="search">
		<span class="glyph" aria-hidden="true"><IconSearch /></span>
		<input
			type="search"
			class="ui-input"
			placeholder={m.stg_appearance_theme_search({ count: THEME_NAMES.length })}
			aria-label={m.stg_appearance_theme_search_label()}
			bind:value={query}
		/>
		{#if query}
			<button type="button" class="clear" onclick={() => (query = '')} aria-label={m.settings_appearance_clear_filter()}>
				<IconClose />
			</button>
		{/if}
	</div>
	<Segmented
		boxed
		fill
		value={filter}
		options={[
			{ value: 'all', label: m.stg_appearance_filter_all() },
			{ value: 'dark', label: m.stg_appearance_filter_dark() },
			{ value: 'light', label: m.stg_appearance_filter_light() }
		]}
		ariaLabel={m.stg_appearance_theme_filter()}
		onChange={(value) => (filter = value)}
	/>
	{#if names.length}
		<div class="list" role="listbox" aria-label={m.stg_appearance_theme_list()} bind:this={list}>
			{#each names as name, i (name)}
				{@const swatch = swatches.get(name)!}
				{@const selected = name === themeStore.current}
				<button
					type="button"
					class="item"
					role="option"
					aria-selected={selected}
					tabindex={name === tabbable ? 0 : -1}
					onclick={() => void themeStore.select(name)}
					onkeydown={(event) => move(event, i)}
				>
					<span class="swatch" aria-hidden="true" style:background={swatch.bg}>
						<i style:background={swatch.bg}></i>
						<i style:background={swatch.accent}></i>
						<i style:background={swatch.text}></i>
					</span>
					<span class="name">{name}</span>
					{#if selected}<span class="check" aria-hidden="true"><IconCheck /></span>{/if}
				</button>
			{/each}
		</div>
	{:else}
		<div class="empty">
			<p>{m.stg_appearance_theme_empty()}</p>
			<button type="button" class="ui-button ui-button-secondary" onclick={clear}>{m.stg_appearance_filters_clear()}</button>
		</div>
	{/if}
</div>

<style>
	.picker { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
	.search { position: relative; display: flex; align-items: center; }
	.search input { width: 100%; padding-left: 32px; padding-right: 28px; }
	.search input::-webkit-search-cancel-button { display: none; }
	.glyph { position: absolute; left: 10px; display: inline-flex; color: var(--ink-muted); pointer-events: none; --icon-size: 14px; }
	.clear { position: absolute; right: 8px; display: inline-flex; padding: 0; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); cursor: pointer; --icon-size: 13px; }
	.clear:hover { color: var(--ink); }
	.clear:focus-visible, .item:focus-visible { box-shadow: var(--focus-wash); }
	.list { position: relative; display: flex; flex-direction: column; height: 280px; overflow-y: auto; }
	.item { display: flex; align-items: center; gap: 10px; flex: none; height: 35px; padding: 0 8px; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink); font: inherit; font-size: var(--text-body); text-align: left; cursor: pointer; }
	.item:hover { background: var(--bg-hover); }
	.item[aria-selected='true'] { background: var(--bg-active); font-weight: 600; }
	.swatch { display: flex; flex: none; justify-content: center; gap: 2px; width: 40px; height: 24px; box-sizing: border-box; padding: 5px 0; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); }
	.swatch i { width: 8px; }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.check { display: inline-flex; color: var(--brand-ink); --icon-size: 14px; }
	.empty { display: flex; flex-direction: column; align-items: center; gap: 8px; height: 280px; padding-top: 24px; box-sizing: border-box; color: var(--ink-muted); font-size: var(--text-label); }
	.empty p { margin: 0; }
</style>
