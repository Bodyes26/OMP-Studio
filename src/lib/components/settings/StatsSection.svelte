<!--
	Statistiche (IMP-010, USO-001…009): un anno a quadretti, il periodo scelto,
	modelli, progetti e funzioni di Studio, di questo computer e degli abbinati.
	I numeri di omp vengono da `stats.db`, quelli di Studio da `usage.db`.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { LOCAL_MACHINE, invoke } from '#lib/backend/ipc.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { IconArrowLeft, IconDashboard, IconRefresh, IconWifiOff } from '#lib/icons.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import BrandMark from '#lib/ui/BrandMark.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { noticeDeck } from '#lib/ui/notices.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import {
		RANGE_DAYS, RANGE_HOURS, createFormatters, folderLabel, share,
		type StatsRange, type StatsSummary
	} from '#lib/stats/usageStats.ts';
	import { mergeSummaries, type MachineStats, type MachineStatsState } from '#lib/stats/machineStats.ts';
	import { dailyActions, dailyTotals, dayKey, dayMs, heatLevels, lastDays, peakHour, streaks, type SeriesMetric } from '#lib/stats/activity.ts';
	import { buildUsageReport, shiftDay, type UsageData } from '#lib/usage/report.ts';
	import { flushUsage } from '#lib/usage/track.ts';
	import SettingsPage from './parts/SettingsPage.svelte';
	import StatsFeatures from './stats/StatsFeatures.svelte';
	import StatsHeatmap from './stats/StatsHeatmap.svelte';
	import StatsModels from './stats/StatsModels.svelte';
	import StatsPeriod from './stats/StatsPeriod.svelte';
	import WrappedExperience from './stats/WrappedExperience.svelte';
	import { StatsSlot, syncStats } from './stats/statsReader.svelte.ts';
	import type { ModelRow, ProjectRow } from './stats/statsRows.ts';

	type Metric = SeriesMetric | 'actions';
	type View = 'main' | 'models' | 'features';
	const MAX_MODELS = 5;
	const MAX_PROJECTS = 8;
	const DAY_MS = 86_400_000;

	let range = $state<StatsRange>('30d');
	let metric = $state<Metric>('tokens');
	/** `all` oppure l'id di una macchina. */
	let scope = $state('all');
	let selected = $state<string | null>(null);
	let view = $state<View>('main');
	let endAt = $state(Date.now());
	let syncing = $state(false);
	let syncPartial = $state(false);
	let usage = $state.raw<{ id: string; name: string; data: UsageData }[] | null>(null);
	let usageMissing = $state<string[]>([]);
	let usageFailure = $state<string | null>(null);
	let enabled = $state(true);
	let dashboardError = $state<string | null>(null);
	let opening = $state(false);
	let wrappedOpen = $state(false);
	let rootEl = $state<HTMLElement | null>(null);
	let usageGeneration = 0;

	const year = new StatsSlot();
	const period = new StatsSlot();
	const day = new StatsSlot();
	const f = $derived(createFormatters(getLocale()));
	const today = $derived(dayKey(endAt));

	const periodWindow = () => ({ hours: RANGE_HOURS[range], endAtMs: endAt });
	const dayWindow = (key: string) => {
		const next = new Date(dayMs(key));
		next.setDate(next.getDate() + 1);
		next.setHours(0, 0, 0, 0);
		return { hours: 24, endAtMs: Math.min(next.getTime(), endAt) };
	};
	const readSlots = (keep: boolean) => Promise.all([
		year.load({ hours: RANGE_HOURS['1y'], endAtMs: endAt }, keep),
		range === '1y' ? null : period.load(periodWindow(), keep),
		selected ? day.load(dayWindow(selected), keep) : null
	]);

	async function loadUsage() {
		const token = ++usageGeneration;
		usageFailure = null;
		// Un anno e il precedente: il confronto serve anche al periodo piu' lungo.
		const fromDay = shiftDay(dayKey(Date.now()), -729);
		const peers = linkStore.status.peers;
		await flushUsage();
		try {
			const [local, ...remote] = await Promise.all([
				invoke<UsageData>('usage_report', { fromDay }),
				...peers.map((peer) =>
					invoke<UsageData>('usage_report', { fromDay }, { machine: peer.id }).catch(() => null))
			]);
			if (token !== usageGeneration) return;
			enabled = local.enabled;
			usageMissing = peers.filter((_, i) => remote[i] === null).map((peer) => peer.name);
			usage = [
				{ id: LOCAL_MACHINE, name: '', data: local },
				...peers.flatMap((peer, i) => (remote[i] ? [{ id: peer.id, name: peer.name, data: remote[i] }] : []))
			];
		} catch (error) {
			if (token === usageGeneration) usageFailure = String(error);
		}
	}

	// Prima i numeri gia' su disco, poi quelli dopo la sincronizzazione.
	async function refresh() {
		endAt = Date.now();
		syncPartial = false;
		void loadUsage();
		await readSlots(false);
		syncing = true;
		syncPartial = !(await syncStats());
		endAt = Date.now();
		await readSlots(true);
		syncing = false;
	}

	// Si rilegge all'apertura e quando cambia il gruppo di macchine abbinate.
	let signature: string | null = null;
	$effect(() => {
		const next = linkStore.status.peers.map((peer) => `${peer.id}:${peer.online}:${peer.compatible}`).join('|');
		if (next === signature) return;
		signature = next;
		untrack(() => void refresh());
	});

	function selectRange(next: StatsRange) {
		range = next;
		selected = null;
		if (next !== '1y') void period.load(periodWindow());
	}

	function selectDay(key: string | null) {
		selected = key;
		if (key) void day.load(dayWindow(key));
	}

	function open(next: View) {
		view = next;
		if (next !== 'main') selected = null;
		rootEl?.closest('.scroll')?.scrollTo({ top: 0 });
	}

	const periodSlot = $derived(range === '1y' ? year : period);
	const machines = $derived(year.machines);
	// Se la macchina scelta non c'e' piu' si torna all'aggregato.
	const scopeValue = $derived(scope === 'all' || machines.some((entry) => entry.id === scope) ? scope : 'all');
	const scoped = (list: MachineStats[]) => (scopeValue === 'all' ? list : list.filter((entry) => entry.id === scopeValue));

	const yearSummary = $derived(mergeSummaries(scoped(year.machines)));
	const periodSummary = $derived(mergeSummaries(scoped(periodSlot.machines)));
	const daySummary = $derived(mergeSummaries(scoped(day.machines)));
	const shownSummary = $derived<StatsSummary | null>(selected ? daySummary : periodSummary);

	const usageScoped = $derived(
		(usage ?? []).filter((entry) => scopeValue === 'all' || entry.id === scopeValue).map((entry) => entry.data)
	);
	const reportDays = $derived(selected ? 1 : RANGE_DAYS[range]);
	const report = $derived(usage ? buildUsageReport(usageScoped, reportDays, selected ?? today) : null);

	const keys = $derived(lastDays(endAt, 365));
	const daily = $derived(dailyTotals(yearSummary?.hours ?? []));
	const actions = $derived(dailyActions(usageScoped));
	const values = $derived(keys.map((key) =>
		metric === 'actions' ? (actions.get(key) ?? 0) : (daily.get(key)?.[metric] ?? 0)));
	const levels = $derived(heatLevels(values));
	const tokensByDay = $derived(keys.map((key) => daily.get(key)?.tokens ?? 0));
	const streak = $derived(streaks(tokensByDay));
	const peak = $derived(peakHour(yearSummary?.hours ?? []));

	const dayCount = (count: number) => (count === 1 ? m.stg_stats_day_one() : m.stg_stats_days({ count }));
	const strip = $derived([
		[f.tokens(tokensByDay.reduce((sum, value) => sum + value, 0)), m.stg_stats_total_tokens()],
		[f.tokens(Math.max(0, ...tokensByDay)), m.stg_stats_busiest_day()],
		[dayCount(streak.current), m.stg_stats_current_streak()],
		[dayCount(streak.longest), m.stg_stats_longest_streak()],
		[peak === null ? '—' : `${String(peak).padStart(2, '0')}:00`, m.stg_stats_peak_hour()]
	]);

	const longDate = $derived(new Intl.DateTimeFormat(getLocale(), { weekday: 'long', day: 'numeric', month: 'long' }));
	function dayTitle(key: string): string {
		const text = longDate.format(dayMs(key));
		return text.charAt(0).toLocaleUpperCase() + text.slice(1);
	}
	function describeDay(key: string): string {
		const totals = daily.get(key);
		const count = actions.get(key) ?? 0;
		if (!totals && count === 0) return `${dayTitle(key)} · ${m.stg_stats_heat_none()}`;
		return `${dayTitle(key)} · ${m.stg_stats_heat_day({ tokens: f.tokens(totals?.tokens ?? 0), cost: f.cost(totals?.cost ?? 0), actions: f.count(count) })}`;
	}

	const dayValues = $derived.by(() => {
		if (!selected) return null;
		const values = new Array<number>(24).fill(0);
		for (const hour of daySummary?.hours ?? []) {
			if (dayKey(hour.start) === selected) values[new Date(hour.start).getHours()] += hour.tokens;
		}
		return values;
	});

	// «Un anno» non e' un anno di dati finche' la raccolta e' piu' giovane.
	const yearNote = $derived.by(() => {
		if (selected || range !== '1y') return '';
		const first = keys.findIndex((key) => daily.has(key));
		if (first <= 0) return '';
		return m.stg_stats_year_partial({ from: f.day(dayMs(keys[first])), covered: keys.length - first });
	});

	const models = $derived.by((): ModelRow[] => {
		const summary = shownSummary;
		if (!summary) return [];
		const pick = (x: { requests: number; totalTokens: number; cost: number }) =>
			metric === 'cost' ? x.cost : metric === 'requests' ? x.requests : x.totalTokens;
		const sorted = [...summary.models].sort((a, b) => pick(b) - pick(a)).slice(0, MAX_MODELS);
		const total = pick(summary.totals);
		const top = sorted[0] ? pick(sorted[0]) : 0;
		return sorted.map((x) => ({
			key: `${x.provider}/${x.model}`,
			provider: x.provider,
			model: x.model,
			share: share(pick(x), total),
			bar: share(pick(x), top),
			value: metric === 'cost'
				? (x.unpriced > 0 && x.cost === 0 ? m.stg_stats_no_price() : f.cost(x.cost))
				: metric === 'requests' ? f.count(x.requests) : f.tokens(x.totalTokens)
		}));
	});

	// Costo e token vengono dalle sessioni di omp (per cartella), le azioni dai
	// conteggi di Studio (per nome del progetto): si uniscono sul nome.
	const projectRows = $derived.by((): ProjectRow[] => {
		const known = projectStore.projects.filter((p) => p.canonicalProjectPath);
		const activePath = projectStore.activeProject?.canonicalProjectPath ?? null;
		const rows = new Map<string, ProjectRow>();
		for (const folder of shownSummary?.folders ?? []) {
			const name = known.find((p) => p.canonicalProjectPath === folder.projectPath)?.name;
			const key = name ?? folder.folder;
			const row = rows.get(key);
			const open = activePath !== null && folder.projectPath === activePath;
			if (row) {
				row.cost = (row.cost ?? 0) + folder.cost;
				row.tokens = (row.tokens ?? 0) + folder.totalTokens;
				row.open ||= open;
			} else {
				rows.set(key, {
					key, name: name ?? folderLabel(folder.folder), title: folder.projectPath ?? folder.folder,
					unnamed: !name, open, cost: folder.cost, tokens: folder.totalTokens, actions: null
				});
			}
		}
		for (const project of report?.projects ?? []) {
			const row = rows.get(project.id);
			if (row) row.actions = project.count;
			else rows.set(project.id, { key: project.id, name: project.id, title: project.id, unnamed: false, open: false, cost: null, tokens: null, actions: project.count });
		}
		return [...rows.values()].sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || (b.actions ?? 0) - (a.actions ?? 0));
	});

	const machineName = (entry: { local: boolean; name: string }) => (entry.local ? m.machine_this_computer() : entry.name);
	const reason = (state: MachineStatsState) =>
		state === 'unreachable' ? m.devices_map_unreachable()
			: state === 'incompatible' ? m.settings_stats_reason_incompatible()
				: state === 'missing' ? m.settings_stats_reason_missing()
					: state === 'schema' ? m.settings_stats_reason_schema()
						: m.settings_stats_reason_unavailable();

	const shownMachines = $derived(scoped(periodSlot.machines));
	const pending = $derived(shownMachines.length === 0 || shownMachines.some((entry) => entry.state === 'loading'));
	const answering = $derived(shownMachines.filter((entry) => entry.state === 'ok'));
	const excluded = $derived(shownMachines.filter((entry) => entry.state !== 'ok' && entry.state !== 'loading'));
	const excludedList = $derived(excluded.map((entry) => `${machineName(entry)} (${reason(entry.state)})`).join(', '));
	const excludedDetail = $derived(
		excluded.filter((entry) => entry.detail).map((entry) => `${machineName(entry)}: ${entry.detail}`).join('\n')
	);
	/** Il computer scelto e' spento: niente numeri, solo il motivo. */
	const offline = $derived(
		scopeValue !== 'all' && shownMachines.length === 1 && shownMachines[0].state === 'unreachable' ? shownMachines[0] : null
	);

	const notice = $derived.by((): { variant: 'info' | 'warning'; title: string; message: string; retry: boolean } | null => {
		if (pending) return null;
		if (shownMachines.length === 1) {
			const single = shownMachines[0];
			if (single.state === 'ok') return null;
			if (single.state === 'missing') return { variant: 'info', title: m.settings_stats_missing_title(), message: m.settings_stats_missing_desc(), retry: false };
			if (single.state === 'schema') return { variant: 'warning', title: m.settings_stats_schema_title(), message: m.settings_stats_schema_desc(), retry: true };
			return { variant: 'warning', title: m.settings_stats_error_title(), message: m.settings_stats_machines_unavailable({ machines: machineName(single) }), retry: true };
		}
		if (answering.length === 0) return { variant: 'warning', title: m.settings_stats_error_title(), message: m.settings_stats_machines_unavailable({ machines: excludedList }), retry: true };
		if (excluded.length > 0) return { variant: 'warning', title: m.settings_stats_partial_title(), message: m.settings_stats_machines_excluded({ machines: excludedList }), retry: false };
		return null;
	});

	const firstUse = $derived(
		!pending && usage !== null && excluded.length === 0 &&
		(yearSummary?.totals.requests ?? 0) === 0 && actions.size === 0
	);

	const scopeOptions = $derived([
		{ value: 'all', label: m.stg_stats_all_computers() },
		...machines.map((entry) => ({ value: entry.id, label: machineName(entry) }))
	]);

	const modelColumns = $derived.by(() => {
		if (range === '24h') return (periodSummary?.hours ?? []).map((hour) => String(hour.start));
		return lastDays(endAt, RANGE_DAYS[range]);
	});
	const machineRows = $derived(
		scopeValue === 'all'
			? periodSlot.machines.map((entry) => ({
				id: entry.id,
				name: machineName(entry),
				requests: entry.summary?.totals.requests ?? null,
				cost: entry.summary?.totals.cost ?? null,
				reason: reason(entry.state)
			}))
			: []
	);

	async function openDashboard() {
		opening = true;
		try {
			await invoke('stats_open_dashboard');
			dashboardError = null;
		} catch (error) {
			dashboardError = String(error);
		} finally {
			opening = false;
		}
	}

	async function setEnabled(value: boolean) {
		try {
			await invoke('usage_set_enabled', { enabled: value });
			enabled = value;
		} catch (error) {
			usageFailure = String(error);
			enabled = !value;
		}
	}

	async function clearUsage() {
		try {
			await flushUsage();
			await invoke('usage_clear');
			noticeDeck.show({ tone: 'info', text: m.stg_stats_cleared() });
			await loadUsage();
		} catch (error) {
			usageFailure = String(error);
		}
	}
</script>

<SettingsPage section="stats">
	{#snippet children()}
		<div class="stats" bind:this={rootEl}>
			{#if view !== 'main'}
				<div class="sub">
					<button type="button" class="back" onclick={() => open('main')}><IconArrowLeft />{m.stg_stats_back()}</button>
					<h3>{view === 'models' ? m.stg_stats_models() : m.stg_stats_what_you_do()}</h3>
				</div>
			{/if}

			<div class="top">
				{#if machines.length > 1}
					<Segmented boxed options={scopeOptions} value={scopeValue} ariaLabel={m.stg_stats_computer_aria()} onChange={(value) => (scope = value)} />
				{/if}
				<span class="grow"></span>
				{#if view === 'main' && !firstUse && !offline}
					<Segmented
						boxed
						options={[
							{ value: 'tokens' as const, label: m.settings_stats_metric_tokens() },
							{ value: 'cost' as const, label: m.settings_stats_metric_cost() },
							{ value: 'requests' as const, label: m.settings_stats_metric_requests() },
							{ value: 'actions' as const, label: m.stg_stats_metric_actions() }
						]}
						value={metric}
						ariaLabel={m.stg_stats_measure_aria()}
						onChange={(value) => (metric = value)}
					/>
				{/if}
			</div>

			{#if notice && !offline}
				<AlertBanner variant={notice.variant} title={notice.title} message={notice.message} diagnostic={excludedDetail} onRetry={notice.retry ? refresh : undefined} />
			{/if}
			{#if usageFailure}
				<AlertBanner variant="warning" title={m.usage_error()} diagnostic={usageFailure} onRetry={loadUsage} />
			{/if}
			{#if dashboardError}
				<AlertBanner variant="warning" title={m.settings_stats_error_title()} diagnostic={dashboardError} />
			{/if}

			{#if offline}
				<div class="empty">
					<IconWifiOff />
					<h3>{m.stg_stats_offline_title({ name: machineName(offline) })}</h3>
					<p>{m.stg_stats_offline_text()}</p>
				</div>
			{:else if view === 'models'}
				<StatsModels
					summary={periodSummary}
					{range}
					metric={metric === 'actions' ? 'tokens' : metric}
					columns={modelColumns}
					machines={machineRows}
					{f}
					onRange={selectRange}
					onMetric={(value) => (metric = value)}
				/>
			{:else if view === 'features'}
				<StatsFeatures
					{range}
					{report}
					{enabled}
					{today}
					excluded={usageMissing}
					onRange={selectRange}
					onEnabled={(value) => void setEnabled(value)}
					onClear={() => void clearUsage()}
				/>
			{:else if firstUse}
				<div class="empty">
					<h3>{m.stg_stats_first_title()}</h3>
					<p>{m.stg_stats_first_text()}</p>
				</div>
				<!-- La raccolta si governa anche prima del primo dato. -->
				<button type="button" class="back" onclick={() => open('features')}>{m.stg_stats_all_features()}</button>
			{:else if !yearSummary && pending}
				<div class="loading"><StatusMark status="running" /><span>{m.settings_stats_loading()}</span></div>
			{:else}
				<dl class="strip">
					{#each strip as [value, label] (label)}
						<div><dd>{value}</dd><dt>{label}</dt></div>
					{/each}
				</dl>
				<StatsHeatmap {keys} {levels} {selected} describe={describeDay} onSelect={selectDay} />
				<StatsPeriod
					{range}
					dayTitle={selected ? dayTitle(selected) : null}
					{dayValues}
					note={yearNote}
					totals={shownSummary?.totals ?? null}
					{report}
					{models}
					projects={projectRows.slice(0, MAX_PROJECTS)}
					moreProjects={Math.max(projectRows.length - MAX_PROJECTS, 0)}
					{f}
					onRange={selectRange}
					onClearDay={() => selectDay(null)}
					onOpen={open}
				/>
			{/if}

			{#if view === 'main'}
				<div class="cards">
					<button type="button" aria-haspopup="dialog" onclick={(event) => { event.currentTarget.focus(); wrappedOpen = true; }}>
						<span class="mark" aria-hidden="true"><BrandMark /></span>
						<span><strong>{m.wrapped_title()}</strong><small>{m.stg_stats_wrapped_desc()}</small></span>
					</button>
					<button type="button" disabled={opening} onclick={openDashboard}>
						<span class="mark" aria-hidden="true"><IconDashboard /></span>
						<span><strong>{m.stg_stats_dashboard()}</strong><small>{m.stg_stats_dashboard_desc()}</small></span>
					</button>
				</div>
				<div class="foot">
					<span>{m.stg_stats_privacy()}</span>
					<span class="sync" aria-live="polite">
						{#if syncing}
							<StatusMark status="running" />{m.settings_stats_syncing()}
						{:else if syncPartial}
							{m.settings_stats_sync_partial()}
						{:else if year.updatedAt}
							{m.settings_stats_updated({ time: f.hour(year.updatedAt) })}
						{/if}
						<button type="button" class="refresh" aria-label={m.stg_stats_refresh()} title={m.stg_stats_refresh()} disabled={syncing} onclick={refresh}><IconRefresh /></button>
					</span>
				</div>
			{/if}
		</div>
	{/snippet}
</SettingsPage>

{#if wrappedOpen}
	<WrappedExperience onClose={() => (wrappedOpen = false)} />
{/if}

<style>
	.stats { display: flex; flex-direction: column; gap: 16px; }
	.top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.grow { flex: 1; }
	.sub { display: flex; align-items: center; gap: 16px; }
	.sub h3 { margin: 0; font-size: var(--text-title); font-weight: 600; }
	.back { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; padding: 4px 0; border: 0; background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-label); cursor: pointer; --icon-size: 14px; }
	.back:hover { color: var(--ink); }
	.strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); margin: 0; border: 1px solid var(--line); border-radius: var(--radius-lg); overflow: hidden; }
	.strip div { padding: 16px 8px; text-align: center; box-shadow: -1px 0 0 var(--line); }
	.strip dd { margin: 0; font-size: var(--text-title); font-weight: 600; font-variant-numeric: tabular-nums; }
	.strip dt { margin-top: 3px; color: var(--ink-muted); font-size: var(--text-caption); }
	.empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 20px; text-align: center; color: var(--ink-muted); --icon-size: 26px; }
	.empty h3 { margin: 0; color: var(--ink); font-size: var(--text-title); }
	.empty p { margin: 0; max-width: 46ch; font-size: var(--text-label); line-height: 1.5; }
	.loading { display: flex; align-items: center; justify-content: center; gap: var(--space-2); padding: 48px 0; color: var(--ink-muted); font-size: var(--text-label); }
	.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
	.cards button { display: flex; align-items: center; gap: 14px; padding: 12px 16px; border: 1px solid transparent; border-radius: var(--radius-lg); background: var(--bg-raised); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	.cards button:hover:not(:disabled) { border-color: var(--line-strong); }
	.cards button:focus-visible, .back:focus-visible, .refresh:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.cards button > span:last-child { display: flex; flex-direction: column; gap: 2px; }
	.cards strong { font-size: var(--text-label); font-weight: 600; }
	.cards small { color: var(--ink-muted); font-size: var(--text-caption); }
	.mark { display: grid; place-items: center; width: 16px; color: var(--brand-ink); --icon-size: 16px; }
	.mark :global(svg) { width: 100%; }
	.foot { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; color: var(--ink-muted); font-size: var(--text-caption); }
	.sync { display: inline-flex; align-items: center; gap: 6px; }
	.refresh { display: inline-flex; padding: 2px; border: 0; background: none; color: inherit; cursor: pointer; --icon-size: 13px; }
</style>
