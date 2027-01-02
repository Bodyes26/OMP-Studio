<!-- Numeri, modelli, funzioni e progetti del periodo (o del giorno) scelto. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronRight, IconClose, IconInspect } from '#lib/icons.ts';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { FEATURE_LABELS } from '#lib/usage/labels.ts';
	import { countOf, type UsageReport } from '#lib/usage/report.ts';
	import { share, type StatsFormatters, type StatsRange, type StatsTotals } from '#lib/stats/usageStats.ts';
	import type { ModelRow, ProjectRow } from './statsRows.ts';
	import { rangeOptions } from './rangeOptions.ts';

	let { range, dayTitle, dayValues, note, totals, report, models, projects, moreProjects, f, onRange, onClearDay, onOpen }: {
		range: StatsRange;
		/** Giorno scelto nei quadretti: il periodo lascia il posto alle sue ore. */
		dayTitle: string | null;
		dayValues: number[] | null;
		note: string;
		totals: StatsTotals | null;
		report: UsageReport | null;
		models: ModelRow[];
		projects: ProjectRow[];
		moreProjects: number;
		f: StatsFormatters;
		onRange: (range: StatsRange) => void;
		onClearDay: () => void;
		onOpen: (view: 'models' | 'features') => void;
	} = $props();

	const features = $derived(
		(report?.features ?? [])
			.filter((feature) => feature.count > 0 && feature.id !== 'branch_parallel' && feature.id !== 'shortcut')
			.sort((a, b) => b.count - a.count)
			.slice(0, 5)
	);
	const topFeature = $derived(features[0]?.count ?? 0);
	const peakValue = $derived(dayValues ? Math.max(0, ...dayValues) : 0);
	const maxProjectCost = $derived(Math.max(0, ...projects.map((row) => row.cost ?? 0)));
	const active = $derived((totals?.requests ?? 0) > 0 || features.length > 0);

	const count = (id: 'chat_message' | 'git_commit' | 'ask_answered') => (report ? f.count(countOf(report, id)) : '—');
	const numbers = $derived([
		[m.settings_stats_kpi_cost(), totals ? f.cost(totals.cost) : '—'],
		[m.settings_stats_kpi_tokens(), totals ? f.tokens(totals.totalTokens) : '—'],
		[m.settings_stats_kpi_requests(), totals ? f.count(totals.requests) : '—'],
		[m.stg_stats_messages(), count('chat_message')],
		[m.stg_stats_commits(), count('git_commit')],
		[m.stg_stats_answers(), count('ask_answered')]
	]);
</script>

<section class="period">
	<div class="head">
		{#if dayTitle}
			<h3>{dayTitle}</h3>
			<button type="button" class="link quiet" onclick={onClearDay}><IconClose />{m.stg_stats_back_to_period()}</button>
		{:else}
			<h3>{m.stg_stats_period()}</h3>
			<Segmented boxed options={rangeOptions()} value={range} ariaLabel={m.settings_stats_range_aria()} onChange={onRange} />
		{/if}
	</div>
	{#if note}<p class="note">{note}</p>{/if}

	{#if dayValues}
		<div class="bars" role="img" aria-label={m.stg_stats_day_bars()}>
			{#each dayValues as value, hour (hour)}
				<i style:height={`${peakValue > 0 ? Math.max((value / peakValue) * 100, value > 0 ? 3 : 1) : 1}%`} title={`${hour}:00 · ${f.tokens(value)}`}></i>
			{/each}
		</div>
		<div class="axis" aria-hidden="true"><span>0:00</span><span>6:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
	{/if}

	{#if active}
		<dl class="numbers">
			{#each numbers as [label, value] (label)}
				<div><dt>{label}</dt><dd>{value}</dd></div>
			{/each}
		</dl>

		<div class="pair">
			<section>
				<div class="head"><h3>{m.stg_stats_models()}</h3><button type="button" class="link" onclick={() => onOpen('models')}>{m.stg_stats_details()}<IconChevronRight /></button></div>
				<ul>
					{#each models as row (row.key)}
						<li>
							<span class="icon"><ProviderLogo provider={row.provider} size={15} /></span>
							<span class="name"><strong>{row.model}</strong><i style:width={`${Math.max(row.bar * 100, 1)}%`}></i></span>
							<em>{f.percent(row.share)}</em>
							<b>{row.value}</b>
						</li>
					{/each}
				</ul>
			</section>
			<section>
				<div class="head"><h3>{m.stg_stats_what_you_do()}</h3><button type="button" class="link" onclick={() => onOpen('features')}>{m.stg_stats_all_features()}<IconChevronRight /></button></div>
				<ul>
					{#each features as feature (feature.id)}
						<li>
							<span class="icon"><IconInspect /></span>
							<span class="name"><strong>{FEATURE_LABELS[feature.id]()}</strong><i style:width={`${share(feature.count, topFeature) * 100}%`}></i></span>
							<b>{f.count(feature.count)}</b>
						</li>
					{/each}
				</ul>
			</section>
		</div>

		{#if projects.length > 0}
			<table>
				<thead>
					<tr>
						<th scope="col">{m.stg_stats_col_project()}</th>
						<th scope="col">{m.settings_stats_kpi_cost()}</th>
						<th scope="col">{m.settings_stats_kpi_tokens()}</th>
						<th scope="col">{m.stg_stats_col_actions()}</th>
					</tr>
				</thead>
				<tbody>
					{#each projects as row (row.key)}
						<tr>
							<td>
								<span class="name" title={row.title}>
									<strong class:mono={row.unnamed}>{row.name}{#if row.open} <small>{m.settings_stats_project_active()}</small>{/if}</strong>
									<i style:width={`${share(row.cost ?? 0, maxProjectCost) * 100}%`}></i>
								</span>
							</td>
							<td class="strong">{row.cost === null ? '—' : f.cost(row.cost)}</td>
							<td>{row.tokens === null ? '—' : f.tokens(row.tokens)}</td>
							<td>{row.actions === null ? '—' : f.count(row.actions)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			{#if moreProjects > 0}<p class="note">{m.stg_stats_more_folders({ count: moreProjects })}</p>{/if}
		{/if}
	{:else if totals}
		<p class="note">{dayTitle ? m.stg_stats_no_day_activity() : m.settings_stats_empty_range()}</p>
	{/if}
</section>

<style>
	.period { display: flex; flex-direction: column; gap: 14px; padding-top: 18px; border-top: 1px solid var(--line); }
	.head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; min-height: 28px; }
	h3 { margin: 0; font-size: var(--text-md); font-weight: 600; }
	.note { margin: 0; color: var(--ink-muted); font-size: var(--text-label); }
	.link { display: inline-flex; align-items: center; gap: 4px; padding: 2px 0; border: 0; background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-label); cursor: pointer; --icon-size: 13px; }
	.link:hover { color: var(--ink); }
	.link:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.quiet { color: var(--ink); }
	.bars { display: flex; align-items: flex-end; gap: 4px; height: 90px; }
	.bars i { flex: 1; border-radius: 2px 2px 0 0; background: var(--brand-ink); }
	.axis { display: flex; justify-content: space-between; margin-top: -10px; font-size: var(--text-xs); color: var(--ink-muted); }
	.numbers { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin: 0; }
	.numbers dt { font-size: var(--text-caption); color: var(--ink-muted); }
	.numbers dd { margin: 2px 0 0; font-size: var(--text-title); font-weight: 600; font-variant-numeric: tabular-nums; }
	.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 28px; align-items: start; }
	ul { display: flex; flex-direction: column; gap: 10px; margin: 8px 0 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: var(--text-label); }
	.icon { display: inline-flex; flex: none; color: var(--ink-muted); --icon-size: 15px; }
	.name { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
	.name strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
	.name i { height: 2px; background: var(--brand-ink); }
	.name small { font-weight: 450; color: var(--ink-muted); }
	.mono { font-family: var(--font-mono); }
	em { font-style: normal; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
	b { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
	table { width: 100%; border-collapse: collapse; font-size: var(--text-label); font-variant-numeric: tabular-nums; }
	th { padding: 0 0 7px; font-size: var(--text-caption); font-weight: 500; text-align: right; color: var(--ink-muted); border-bottom: 1px solid var(--line); }
	td { padding: 9px 0; text-align: right; color: var(--ink-muted); border-bottom: 1px solid var(--line); }
	th:first-child, td:first-child { text-align: left; width: 45%; max-width: 0; }
	td:first-child { color: var(--ink); }
	td.strong { color: var(--ink); font-weight: 600; }
</style>
