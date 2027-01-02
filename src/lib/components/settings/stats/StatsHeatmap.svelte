<!-- Un quadretto per giorno: 53 settimane, lunedi' in alto, navigabile con le frecce. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { dayMs } from '#lib/stats/activity.ts';

	let { keys, levels, selected, describe, onSelect }: {
		keys: string[];
		levels: number[];
		selected: string | null;
		/** Riga sotto la griglia e nome accessibile del quadretto. */
		describe: (key: string) => string;
		onSelect: (key: string | null) => void;
	} = $props();

	let hovered = $state<string | null>(null);

	const offset = $derived(keys.length ? (new Date(dayMs(keys[0])).getDay() + 6) % 7 : 0);
	const weeks = $derived(Math.ceil((offset + keys.length) / 7));
	const months = $derived.by(() => {
		const name = new Intl.DateTimeFormat(getLocale(), { month: 'short' });
		const out: { column: number; label: string }[] = [];
		let last = -1;
		keys.forEach((key, index) => {
			const date = new Date(dayMs(key));
			if (date.getDate() > 7 || date.getMonth() === last) return;
			last = date.getMonth();
			const column = Math.floor((index + offset) / 7) + 1;
			// Due nomi a meno di tre colonne si sovrapporrebbero.
			if (!out.length || column - out[out.length - 1].column > 2) out.push({ column, label: name.format(date) });
		});
		return out;
	});
	const readout = $derived(hovered ?? selected);

	const STEPS: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && selected) {
			event.preventDefault();
			event.stopPropagation();
			onSelect(null);
			return;
		}
		const step = STEPS[event.key];
		if (!step || keys.length === 0) return;
		event.preventDefault();
		const from = selected ? keys.indexOf(selected) : keys.length - 1 - (step > 0 ? step : 0);
		onSelect(keys[Math.max(0, Math.min(keys.length - 1, from + step))]);
	}
</script>

<div class="heat">
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="grid"
		role="group"
		tabindex="0"
		aria-label={m.stg_stats_heat_aria()}
		style:grid-template-columns={`repeat(${weeks}, minmax(0, 1fr))`}
		onkeydown={onKeydown}
		onmouseleave={() => (hovered = null)}
	>
		{#each { length: offset } as _, i (i)}<i></i>{/each}
		{#each keys as key, i (key)}
			<button
				type="button"
				tabindex="-1"
				class="l{levels[i]}"
				class:on={selected === key}
				aria-label={describe(key)}
				aria-pressed={selected === key}
				onmouseenter={() => (hovered = key)}
				onclick={() => onSelect(selected === key ? null : key)}
			></button>
		{/each}
	</div>
	<div class="months" aria-hidden="true" style:grid-template-columns={`repeat(${weeks}, minmax(0, 1fr))`}>
		{#each months as month (month.column)}<span style:grid-column={month.column}>{month.label}</span>{/each}
	</div>
	<div class="foot">
		<span aria-live="polite">{readout ? describe(readout) : m.stg_stats_heat_hint()}</span>
		<span class="legend" aria-hidden="true">{m.stg_stats_less()}{#each [0, 1, 2, 3, 4] as level (level)}<i class="l{level}"></i>{/each}{m.stg_stats_more()}</span>
	</div>
</div>

<style>
	.heat { display: flex; flex-direction: column; gap: 6px; }
	.grid { display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, auto); gap: 3px; border-radius: var(--radius-sm); }
	.grid:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	button, .grid > i { aspect-ratio: 1; min-width: 0; }
	button { padding: 0; border: 0; border-radius: 2px; cursor: pointer; }
	.l0 { background: var(--bg-hover); }
	.l1 { background: color-mix(in srgb, var(--brand-ink) 28%, var(--bg-hover)); }
	.l2 { background: color-mix(in srgb, var(--brand-ink) 50%, var(--bg-hover)); }
	.l3 { background: color-mix(in srgb, var(--brand-ink) 74%, var(--bg-hover)); }
	.l4 { background: var(--brand-ink); }
	button.on { box-shadow: 0 0 0 2px var(--ink); }
	.months { display: grid; grid-auto-rows: 14px; gap: 0 3px; font-size: var(--text-xs); color: var(--ink-muted); }
	.months span { grid-row: 1; white-space: nowrap; }
	.foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: var(--text-caption); color: var(--ink-muted); }
	.legend { display: inline-flex; align-items: center; gap: 3px; flex: none; }
	.legend i { width: 9px; height: 9px; border-radius: 2px; }
	.legend i:first-of-type { margin-left: 3px; }
	.legend i:last-of-type { margin-right: 3px; }
</style>
