<!-- Dettaglio dei modelli: andamento per provider, tabella, chi ha lavorato e riuso. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { assistantSettings } from '#lib/stores/composerAssistant.svelte.ts';
	import { providerSeries, dayKey, type SeriesMetric } from '#lib/stats/activity.ts';
	import {
		RANGE_DAYS, share, type StatsFormatters, type StatsRange, type StatsSummary
	} from '#lib/stats/usageStats.ts';
	import StatsAreaChart from './StatsAreaChart.svelte';
	import { rangeOptions } from './rangeOptions.ts';

	let { summary, range, metric, columns, machines, f, onRange, onMetric }: {
		summary: StatsSummary | null;
		range: StatsRange;
		metric: SeriesMetric;
		/** Colonne del grafico: giorni locali, oppure inizio di ogni ora. */
		columns: string[];
		/** Contributo di ogni computer, quando si guardano tutti insieme. */
		machines: { id: string; name: string; requests: number | null; cost: number | null; reason: string }[];
		f: StatsFormatters;
		onRange: (range: StatsRange) => void;
		onMetric: (metric: SeriesMetric) => void;
	} = $props();

	const COLORS = ['var(--brand-ink)', 'var(--success)', 'var(--warn)', 'var(--danger)', 'var(--ink-muted)', 'var(--ink-faint)'];
	const MAX_MODELS = 8;

	const keyOf = (start: number) => (range === '24h' ? String(start) : dayKey(start));
	const series = $derived(
		providerSeries(summary?.providers ?? [], columns, keyOf, metric)
			.map((entry, i) => ({ ...entry, color: COLORS[i % COLORS.length] }))
	);
	const colorOf = (provider: string) => series.find((entry) => entry.provider === provider)?.color ?? 'var(--ink-muted)';
	const format = (value: number) => (metric === 'cost' ? f.cost(value) : metric === 'tokens' ? f.tokens(value) : f.count(value));

	const totals = $derived(summary?.totals ?? null);
	const total = $derived(
		!totals ? 0 : metric === 'cost' ? totals.cost : metric === 'tokens' ? totals.totalTokens : totals.requests
	);
	const ticks = $derived.by(() => {
		if (columns.length === 0) return [];
		const label = (key: string) => (range === '24h' ? f.hour(Number(key)) : f.day(Date.parse(`${key}T12:00:00`)));
		return [0, Math.floor((columns.length - 1) / 2), columns.length - 1].map((i) => label(columns[i]));
	});

	const valueOf = (x: { requests: number; totalTokens: number; cost: number }) =>
		metric === 'cost' ? x.cost : metric === 'tokens' ? x.totalTokens : x.requests;
	const models = $derived([...(summary?.models ?? [])].sort((a, b) => valueOf(b) - valueOf(a)));
	const topModel = $derived(models[0] ? valueOf(models[0]) : 0);

	const AGENTS: Record<string, () => string> = {
		main: m.settings_stats_agent_main,
		subagent: m.settings_stats_agent_subagent,
		advisor: m.settings_stats_agent_advisor
	};
	const agents = $derived((summary?.agents ?? []).map((entry, i) => ({
		name: AGENTS[entry.agentType]?.() ?? entry.agentType,
		color: COLORS[i % COLORS.length],
		part: share(entry.totalTokens, totals?.totalTokens ?? 0),
		requests: entry.requests,
		cost: entry.cost
	})));
	const reuse = $derived.by(() => {
		if (!totals) return [];
		const sum = totals.cacheReadTokens + totals.inputTokens + totals.cacheWriteTokens + totals.outputTokens;
		return [
			{ name: m.stg_stats_reused(), color: 'var(--success)', part: share(totals.cacheReadTokens, sum) },
			{ name: m.stg_stats_fresh(), color: 'var(--warn)', part: share(totals.inputTokens + totals.cacheWriteTokens, sum) },
			{ name: m.stg_stats_answers_share(), color: 'var(--brand-ink)', part: share(totals.outputTokens, sum) }
		];
	});
	const savingsTimes = $derived(
		totals?.cacheSavings && totals.cacheSavings < 1 ? 1 / (1 - totals.cacheSavings) : null
	);

	const assistant = $derived(assistantSettings.stats);
	const assistantTotal = $derived(assistantSettings.statsTotal());
</script>

<div class="controls">
	<Segmented
		boxed
		options={[
			{ value: 'tokens' as const, label: m.settings_stats_metric_tokens() },
			{ value: 'cost' as const, label: m.settings_stats_metric_cost() },
			{ value: 'requests' as const, label: m.settings_stats_metric_requests() }
		]}
		value={metric}
		ariaLabel={m.stg_stats_measure_aria()}
		onChange={onMetric}
	/>
	<span class="grow"></span>
	<Segmented boxed options={rangeOptions()} value={range} ariaLabel={m.settings_stats_range_aria()} onChange={onRange} />
</div>

{#if !totals}
	<p class="note">{m.settings_stats_loading()}</p>
{:else if totals.requests === 0}
	<p class="note">{m.settings_stats_empty_range()}</p>
{:else}
	<div class="hero">
		<div class="total">
			<strong>{format(total)}</strong>
			<small>
				{metric === 'cost' ? m.stg_stats_hero_cost() : metric === 'tokens' ? m.stg_stats_hero_tokens() : m.stg_stats_hero_requests()}
				· {m.stg_stats_last_range({ range: rangeOptions().find((o) => o.value === range)?.label.toLocaleLowerCase() ?? String(RANGE_DAYS[range]) })}
			</small>
			<ul>
				{#each series as entry (entry.provider)}
					<li><i style:background={entry.color}></i><span>{entry.provider}</span><b>{format(entry.total)}</b></li>
				{/each}
			</ul>
		</div>
		<StatsAreaChart {series} {ticks} {format} />
	</div>

	<div class="scroll-x">
		<table>
			<thead>
				<tr>
					<th scope="col">{m.settings_stats_col_model()}</th>
					<th scope="col">{m.settings_stats_col_cost()}</th>
					<th scope="col">{m.settings_stats_kpi_tokens()}</th>
					<th scope="col">{m.settings_stats_col_requests()}</th>
					<th scope="col" title={m.stg_stats_col_context_hint()}>{m.stg_stats_col_context()}</th>
					<th scope="col">{m.stg_stats_col_first()}</th>
					<th scope="col">{m.stg_stats_col_speed()}</th>
				</tr>
			</thead>
			<tbody>
				{#each models.slice(0, MAX_MODELS) as x (x.provider + '/' + x.model)}
					<tr>
						<td>
							<span class="model">
								<span class="mname"><ProviderLogo provider={x.provider} size={14} />{x.model}</span>
								<i style:width={`${share(valueOf(x), topModel) * 100}%`} style:background={colorOf(x.provider)}></i>
							</span>
						</td>
						<td class="strong">{x.unpriced > 0 && x.cost === 0 ? m.stg_stats_no_price() : f.cost(x.cost)}</td>
						<td>{f.tokens(x.totalTokens)}</td>
						<td>{f.count(x.requests)}</td>
						<td>{f.percent(x.cacheRate)}</td>
						<td>{f.seconds(x.avgTtftMs)}</td>
						<td>{x.avgTokensPerSecond === null ? '—' : `${f.rate(x.avgTokensPerSecond)}/s`}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if models.length > MAX_MODELS}<p class="note">{m.settings_stats_more_models({ count: models.length - MAX_MODELS })}</p>{/if}

	<div class="pair">
		{#each [{ title: m.stg_stats_who(), rows: agents }, { title: m.stg_stats_reuse(), rows: reuse }] as block (block.title)}
			<section>
				<h3>{block.title}</h3>
				<div class="split" aria-hidden="true">{#each block.rows as row (row.name)}<i style:flex-grow={row.part} style:background={row.color}></i>{/each}</div>
				<ul>
					{#each block.rows as row (row.name)}
						<li><i style:background={row.color}></i><span>{row.name}</span><b>{f.percent(row.part)}</b></li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>
	<p class="note">
		{#if savingsTimes !== null && savingsTimes > 1.05}{m.stg_stats_savings({ times: f.rate(savingsTimes) })}{/if}
		{m.stg_stats_failed({ share: f.percent(share(totals.failed, totals.requests)), count: f.count(totals.failed) })}
		{totals.unpriced > 0 ? m.settings_stats_kpi_unpriced({ count: f.count(totals.unpriced) }) : m.settings_stats_kpi_per_request({ cost: f.cost(share(totals.cost, totals.requests)) })}.
	</p>
{/if}

{#if machines.length > 1}
	<section>
		<h3>{m.settings_stats_by_machine()}</h3>
		<ul class="machines">
			{#each machines as machine (machine.id)}
				<li>
					<span>{machine.name}</span>
					<b>{machine.requests === null ? machine.reason : `${f.count(machine.requests)} · ${f.cost(machine.cost ?? 0)}`}</b>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section aria-label={m.settings_assistant_stats_title()}>
	<h3>{m.settings_assistant_stats_title()}</h3>
	<p class="note">{m.settings_assistant_stats_desc()}</p>
	{#if assistantTotal.requests === 0}
		<p class="note">{m.settings_assistant_stats_empty()}</p>
	{:else}
		<table>
			<thead>
				<tr><th scope="col"></th><th scope="col">{m.settings_assistant_stats_requests()}</th><th scope="col">{m.settings_assistant_stats_input()}</th><th scope="col">{m.settings_assistant_stats_output()}</th></tr>
			</thead>
			<tbody>
				{#each [
					{ label: m.settings_assistant_stats_classify(), bucket: assistant.classify },
					{ label: m.settings_assistant_stats_rewrite(), bucket: assistant.rewrite },
					{ label: m.settings_assistant_stats_total(), bucket: assistantTotal }
				] as row (row.label)}
					<tr><td>{row.label}</td><td>{f.count(row.bucket.requests)}</td><td>{f.tokens(row.bucket.inputTokens)}</td><td>{f.tokens(row.bucket.outputTokens)}</td></tr>
				{/each}
			</tbody>
		</table>
	{/if}
</section>

<style>
	.controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.grow { flex: 1; }
	h3 { margin: 0 0 8px; font-size: var(--text-md); font-weight: 600; }
	.note { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.hero { display: grid; grid-template-columns: minmax(180px, 240px) minmax(0, 1fr); gap: 28px; }
	.total { display: flex; flex-direction: column; }
	.total strong { font-size: 30px; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
	.total small { color: var(--ink-muted); font-size: var(--text-caption); }
	ul { display: flex; flex-direction: column; gap: 7px; margin: 12px 0 0; padding: 0; list-style: none; font-size: var(--text-label); }
	li { display: flex; align-items: center; gap: 8px; }
	li > i { width: 8px; height: 8px; border-radius: var(--radius-full); flex: none; }
	li span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	b { font-weight: 600; font-variant-numeric: tabular-nums; }
	.scroll-x { overflow-x: auto; }
	table { width: 100%; border-collapse: collapse; font-size: var(--text-label); font-variant-numeric: tabular-nums; }
	th { padding: 0 0 7px 10px; font-size: var(--text-caption); font-weight: 500; text-align: right; color: var(--ink-muted); border-bottom: 1px solid var(--line); white-space: nowrap; }
	td { padding: 9px 0 9px 10px; text-align: right; color: var(--ink-muted); border-bottom: 1px solid var(--line); white-space: nowrap; }
	th:first-child, td:first-child { padding-left: 0; text-align: left; }
	td:first-child { color: var(--ink); }
	td.strong { color: var(--ink); font-weight: 600; }
	.model { display: flex; flex-direction: column; gap: 4px; min-width: 120px; }
	.mname { display: flex; align-items: center; gap: 7px; font-weight: 500; }
	.model i { height: 2px; }
	.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 28px; }
	.split { display: flex; gap: 2px; height: 6px; }
	.split i { flex-basis: 0; min-width: 2px; border-radius: 2px; }
	.machines li { justify-content: space-between; }
	@media (max-width: 700px) { .hero { grid-template-columns: 1fr; } }
</style>
