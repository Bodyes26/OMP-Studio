<!--
	Uso di Studio (USO-001…009): quali funzioni si usano, quali mai e da dove,
	con la raccolta e la cancellazione dei conteggi di questo computer.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { IconAgent, IconAppWindow, IconChevronDown, IconChevronUp, IconCompanionWindow, IconCopy, IconMonitor, IconPhone, IconRefresh } from '#lib/icons.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { AREA_LABELS, DETAIL_LABELS, FEATURE_LABELS, SOURCE_LABELS } from '#lib/usage/labels.ts';
	import { USAGE_AREAS, type UsageSource } from '#lib/usage/catalog.ts';
	import { countOf, usageMarkdown, type FeatureUsage, type UsageReport } from '#lib/usage/report.ts';
	import { RANGE_DAYS, type StatsRange } from '#lib/stats/usageStats.ts';
	import { rangeOptions } from './rangeOptions.ts';

	let { range, report, enabled, today, excluded, onRange, onEnabled, onClear }: {
		range: StatsRange;
		report: UsageReport | null;
		/** Raccolta accesa su questo computer. */
		enabled: boolean;
		today: string;
		/** Computer che non hanno risposto. */
		excluded: string[];
		onRange: (range: StatsRange) => void;
		onEnabled: (value: boolean) => void;
		onClear: () => void;
	} = $props();

	type Filter = 'used' | 'unused' | 'all';

	const SOURCE_ICONS: Record<UsageSource, typeof IconAgent> = {
		main: IconAppWindow,
		companion: IconCompanionWindow,
		phone: IconPhone,
		agent: IconAgent,
		computer: IconMonitor,
		auto: IconRefresh
	};

	let filter = $state<Filter>('used');
	let query = $state('');
	let expanded = $state<string | null>(null);
	let source = $state<UsageSource | null>(null);
	let copied = $state(false);
	let confirmClear = $state(false);
	let copyTimer: number | undefined;
	onDestroy(() => window.clearTimeout(copyTimer));

	const days = $derived(RANGE_DAYS[range]);
	const number = $derived(new Intl.NumberFormat(getLocale()));
	const percent = $derived(new Intl.NumberFormat(getLocale(), { style: 'percent' }));
	const relative = $derived(new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' }));

	const used = $derived(report?.features.filter((feature) => feature.count > 0).length ?? 0);
	const totalFeatures = $derived(report?.features.length ?? 0);
	const sourceTotal = $derived(report?.sources.reduce((sum, entry) => sum + entry.count, 0) ?? 0);
	const visible = $derived.by(() => {
		const needle = query.trim().toLocaleLowerCase();
		return (report?.features ?? []).filter((feature) =>
			(filter === 'all' || (filter === 'used') === (feature.count > 0)) &&
			(!needle || FEATURE_LABELS[feature.id]().toLocaleLowerCase().includes(needle)));
	});
	const answersElsewhere = $derived(
		report?.features.find((feature) => feature.id === 'ask_answered')?.sources
			.reduce((sum, entry) => (entry.id === 'main' ? sum : sum + entry.count), 0) ?? 0
	);
	const facts = $derived.by(() => {
		if (!report) return '';
		const messages = countOf(report, 'chat_message');
		return m.stg_stats_facts({
			days: number.format(report.activeDays),
			projects: number.format(report.projects.length),
			parallel: messages > 0 ? percent.format(countOf(report, 'branch_parallel') / messages) : '—',
			asks: number.format(countOf(report, 'ask_answered')),
			elsewhere: number.format(answersElsewhere)
		});
	});
	const partial = $derived(report !== null && report.coveredDays > 0 && report.coveredDays < days);

	const detailText = (detail: string) => DETAIL_LABELS[detail]?.() ?? detail;

	function lastText(day: string): string {
		return relative.format(Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000), 'day');
	}

	function meta(feature: FeatureUsage): string {
		const parts = [feature.lastDay ? m.stg_stats_feature_meta({ days: feature.days, last: lastText(feature.lastDay) }) : m.stg_stats_feature_never()];
		if (feature.previous !== null) parts.push(m.stg_stats_feature_previous({ count: number.format(feature.previous) }));
		return parts.join(' · ');
	}

	async function copySummary() {
		if (!report) return;
		await navigator.clipboard.writeText(usageMarkdown(report, {
			title: `${m.usage_title()} · ${rangeOptions().find((o) => o.value === range)?.label}`,
			notes: [
				partial ? m.usage_partial({ covered: report.coveredDays, days }) : '',
				excluded.length > 0 ? m.usage_excluded({ machines: excluded.join(', ') }) : ''
			].filter(Boolean),
			used: m.usage_md_used(),
			unused: m.usage_md_unused(),
			sources: m.usage_sources_title(),
			projects: m.usage_projects_title(),
			days: m.usage_col_days().toLowerCase(),
			area: (id) => AREA_LABELS[id](),
			feature: (id) => FEATURE_LABELS[id](),
			source: (id) => SOURCE_LABELS[id](),
			detail: detailText
		}));
		copied = true;
		window.clearTimeout(copyTimer);
		copyTimer = window.setTimeout(() => (copied = false), 2000);
	}
</script>

<div class="controls">
	<span class="grow"></span>
	<Segmented boxed options={rangeOptions()} value={range} ariaLabel={m.usage_range_aria()} onChange={onRange} />
</div>

{#if !report}
	<p class="note">{m.usage_loading()}</p>
{:else}
	{#if report.coveredDays === 0}
		<p class="note">{m.usage_empty()}</p>
	{:else}
		{#if partial}<p class="note">{m.usage_partial({ covered: report.coveredDays, days })}</p>{/if}
		{#if excluded.length > 0}<p class="note">{m.usage_excluded({ machines: excluded.join(', ') })}</p>{/if}
		<div class="summary">
			<div class="count">
				<strong>{number.format(used)} <small>{m.stg_stats_features_used({ total: totalFeatures })}</small></strong>
				<span class="track" aria-hidden="true"><i style:width={`${totalFeatures ? (used / totalFeatures) * 100 : 0}%`}></i></span>
			</div>
			<button type="button" class="ui-button ui-button-secondary copy" onclick={copySummary}>
				<IconCopy size={14} aria-hidden="true" />
				<span aria-live="polite">{copied ? m.usage_copied() : m.usage_copy()}</span>
			</button>
		</div>
		<p class="note">{facts}</p>

		<section aria-label={m.stg_stats_from_where()}>
			<h3>{m.stg_stats_from_where()}</h3>
			<div class="sources">
				{#each report.sources as entry (entry.id)}
					{@const Icon = SOURCE_ICONS[entry.id]}
					<button type="button" aria-expanded={source === entry.id} onclick={() => (source = source === entry.id ? null : entry.id)}>
						<Icon />
						<span>{SOURCE_LABELS[entry.id]()}</span>
						<b>{percent.format(sourceTotal ? entry.count / sourceTotal : 0)}</b>
					</button>
				{/each}
			</div>
			{#if source}
				{@const entry = report.sources.find((item) => item.id === source)}
				{#if entry}
					<p class="note">
						{m.stg_stats_source_top()} ({number.format(entry.count)}):
						{entry.features.slice(0, 4).map((f) => `${FEATURE_LABELS[f.id as FeatureUsage['id']]()} ${number.format(f.count)}`).join(' · ')}
					</p>
				{/if}
			{/if}
		</section>

		<div class="controls">
			<input class="ui-input search" type="search" bind:value={query} placeholder={m.stg_stats_search()} aria-label={m.stg_stats_search()} />
			<span class="grow"></span>
			<Segmented
				boxed
				options={[
					{ value: 'used' as const, label: m.usage_filter_used() },
					{ value: 'unused' as const, label: m.usage_filter_unused() },
					{ value: 'all' as const, label: m.usage_filter_all() }
				]}
				value={filter}
				ariaLabel={m.usage_filter_aria()}
				onChange={(value) => (filter = value)}
			/>
		</div>

		{#if visible.length === 0}
			<p class="note">{query ? m.stg_stats_search_none() : filter === 'unused' ? m.usage_all_used() : m.usage_empty()}</p>
		{:else}
			<div class="areas">
				{#each USAGE_AREAS as area (area)}
					{@const rows = visible.filter((feature) => feature.area === area)}
					{#if rows.length > 0}
						<section>
							<h4>{AREA_LABELS[area]()}</h4>
							<ul>
								{#each rows as feature (feature.id)}
									<li class:unused={feature.count === 0}>
										<div class="line">
											<span class="copy-stack"><strong>{FEATURE_LABELS[feature.id]()}</strong><small>{meta(feature)}</small></span>
											<b>{feature.count > 0 ? number.format(feature.count) : m.stg_stats_feature_never()}</b>
											{#if feature.details.length > 0}
												<button type="button" class="expand" aria-expanded={expanded === feature.id} aria-label={m.stg_stats_feature_details({ name: FEATURE_LABELS[feature.id]() })} onclick={() => (expanded = expanded === feature.id ? null : feature.id)}>
													{#if expanded === feature.id}<IconChevronUp />{:else}<IconChevronDown />{/if}
												</button>
											{/if}
										</div>
										{#if expanded === feature.id}
											<div class="details">
												{#each feature.details as detail (detail.id)}
													<span class:mono={!DETAIL_LABELS[detail.id]}>{detailText(detail.id)} {number.format(detail.count)}</span>
												{/each}
											</div>
										{/if}
									</li>
								{/each}
							</ul>
						</section>
					{/if}
				{/each}
			</div>
		{/if}
	{/if}
{/if}

<div class="record">
	<span class="copy-stack">
		<strong id="usage-record-title">{m.usage_record_title()}</strong>
		<small id="usage-record-desc">{enabled ? m.usage_record_desc() : m.usage_off()}</small>
		<small>{m.usage_note()}</small>
	</span>
	<Switch checked={enabled} ariaLabelledBy="usage-record-title" ariaDescribedBy="usage-record-desc" onChange={onEnabled} />
</div>
<button type="button" class="ui-button ui-button-secondary clear" onclick={() => (confirmClear = true)}>{m.stg_stats_clear()}</button>

<ConfirmDialog
	open={confirmClear}
	title={m.stg_stats_clear_title()}
	message={m.stg_stats_clear_text()}
	confirmLabel={m.stg_stats_clear()}
	tone="danger"
	onConfirm={() => { confirmClear = false; onClear(); }}
	onCancel={() => (confirmClear = false)}
/>

<style>
	.controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.grow { flex: 1; }
	.note { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	h3 { margin: 0 0 8px; font-size: var(--text-md); font-weight: 600; }
	h4 { margin: 0 0 4px; font-size: var(--text-caption); font-weight: 500; color: var(--ink-muted); }
	.summary { display: flex; align-items: center; gap: 24px; }
	.count { display: flex; flex-direction: column; gap: 8px; flex: 1; }
	.count strong { font-size: var(--text-title); font-weight: 600; }
	.count small { font-size: var(--text-label); font-weight: 450; color: var(--ink-muted); }
	.track { display: block; height: 3px; background: var(--line); }
	.track i { display: block; height: 100%; background: var(--brand-ink); }
	.copy { display: inline-flex; align-items: center; gap: 6px; }
	.sources { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px; margin-bottom: 8px; }
	.sources button { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; padding: 10px 12px; border: 1px solid transparent; border-radius: var(--radius-md); background: var(--bg-raised); color: var(--ink-muted); font: inherit; font-size: var(--text-label); text-align: left; cursor: pointer; --icon-size: 14px; }
	.sources button[aria-expanded='true'] { border-color: var(--line-strong); }
	.sources button:focus-visible, .expand:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.sources b { font-size: var(--text-md); color: var(--ink); }
	.search { max-width: 220px; }
	.areas { columns: 2 260px; column-gap: 28px; }
	.areas section { margin-bottom: 14px; }
	ul { margin: 0; padding: 0; list-style: none; }
	li { break-inside: avoid; border-bottom: 1px solid var(--line); padding: 7px 0; }
	.line { display: flex; align-items: center; gap: 10px; }
	.copy-stack { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
	.copy-stack strong { font-size: var(--text-label); font-weight: 500; }
	.copy-stack small { color: var(--ink-muted); font-size: var(--text-caption); }
	b { font-weight: 600; font-variant-numeric: tabular-nums; font-size: var(--text-label); }
	.unused strong, .unused b { color: var(--ink-muted); }
	.expand { display: inline-flex; padding: 2px; border: 0; background: none; color: var(--ink-muted); cursor: pointer; --icon-size: 14px; }
	.details { display: flex; flex-wrap: wrap; gap: 2px 12px; margin-top: 5px; color: var(--ink-muted); font-size: var(--text-caption); }
	.mono { font-family: var(--font-mono); }
	.record { display: flex; align-items: center; gap: 18px; padding-top: 14px; border-top: 1px solid var(--line); }
	.clear { align-self: flex-start; }
</style>
