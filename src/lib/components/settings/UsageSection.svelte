<script lang="ts">
	/**
	 * Sezione Impostazioni: Uso di Studio (USO-001…009).
	 *
	 * Quali funzioni di Studio si usano davvero, quanto e da dove, e quali mai.
	 * I conteggi giornalieri stanno in `usage.db` di ogni macchina; quelli delle
	 * macchine abbinate in linea entrano nei totali, chi manca e' dichiarato.
	 */
	import { onDestroy, untrack } from 'svelte';
	import { LOCAL_MACHINE, invoke } from '#lib/backend/ipc.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { IconCopy } from '#lib/icons.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { USAGE_AREAS } from '#lib/usage/catalog.ts';
	import { AREA_LABELS, DETAIL_LABELS, FEATURE_LABELS, SOURCE_LABELS } from '#lib/usage/labels.ts';
	import {
		buildUsageReport,
		countOf,
		shiftDay,
		usageMarkdown,
		type FeatureUsage,
		type UsageCount,
		type UsageData
	} from '#lib/usage/report.ts';
	import { flushUsage } from '#lib/usage/track.ts';

	type Range = '7' | '30' | '90';
	type Filter = 'used' | 'unused' | 'all';
	const MAX_DETAILS = 5;
	const MAX_PROJECTS = 10;

	let range = $state<Range>('30');
	let filter = $state<Filter>('used');
	let data = $state.raw<UsageData[] | null>(null);
	let enabled = $state(true);
	let today = $state('');
	let missing = $state<string[]>([]);
	let failure = $state<string | null>(null);
	let copied = $state(false);
	let copyTimer: number | undefined;
	let generation = 0;

	const days = $derived(Number(range));
	const number = $derived(new Intl.NumberFormat(getLocale()));
	const percent = $derived(new Intl.NumberFormat(getLocale(), { style: 'percent' }));
	const shortDay = $derived(new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }));

	async function load(span: number) {
		const token = ++generation;
		failure = null;
		const now = new Date();
		// Giorno locale: gli stessi confini con cui il backend raggruppa.
		const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
			.map((part) => String(part).padStart(2, '0'))
			.join('-');
		// Il doppio del periodo: la seconda meta' e' il confronto col precedente.
		const fromDay = shiftDay(day, 1 - span * 2);
		const peers = linkStore.status.peers;
		await flushUsage();
		try {
			const [local, ...remote] = await Promise.all([
				invoke<UsageData>('usage_report', { fromDay }),
				...peers.map((peer) =>
					invoke<UsageData>('usage_report', { fromDay }, { machine: peer.id }).catch(() => null))
			]);
			if (token !== generation) return;
			enabled = local.enabled;
			today = day;
			missing = peers.filter((_, index) => remote[index] === null).map((peer) => peer.name);
			data = [local, ...remote.filter((entry) => entry !== null)];
		} catch (error) {
			if (token === generation) failure = String(error);
		}
	}

	// Anche le macchine spente: vanno dichiarate appena si conoscono (USO-008).
	const peersKey = $derived(linkStore.status.peers.map((peer) => `${peer.id}:${peer.online}:${peer.compatible}`).join('|'));

	// Si rilegge al cambio di periodo e quando cambia lo stato delle macchine.
	$effect(() => {
		const span = days;
		void peersKey;
		untrack(() => void load(span));
	});
	onDestroy(() => window.clearTimeout(copyTimer));

	const report = $derived(data ? buildUsageReport(data, days, today) : null);
	const usedFeatures = $derived(report?.features.filter((feature) => feature.count > 0).length ?? 0);
	const messages = $derived(report ? countOf(report, 'chat_message') : 0);
	const parallel = $derived(report ? countOf(report, 'branch_parallel') : 0);
	const answers = $derived(report?.features.find((feature) => feature.id === 'ask_answered'));
	const answersElsewhere = $derived(
		answers?.sources.reduce((sum, source) => source.id === 'main' ? sum : sum + source.count, 0) ?? 0
	);
	const visible = $derived(
		report?.features.filter((feature) =>
			filter === 'all' || (filter === 'used' ? feature.count > 0 : feature.count === 0)) ?? []
	);
	const showPrevious = $derived(report?.features[0]?.previous !== null);

	const detailText = (detail: string) => DETAIL_LABELS[detail]?.() ?? detail;
	const featureText = (entry: UsageCount) =>
		`${FEATURE_LABELS[entry.id as FeatureUsage['id']]()} ${number.format(entry.count)}`;

	async function setEnabled(value: boolean) {
		try {
			await invoke('usage_set_enabled', { enabled: value });
			enabled = value;
		} catch (error) {
			failure = String(error);
			enabled = !value;
		}
	}

	async function copySummary() {
		if (!report) return;
		await navigator.clipboard.writeText(usageMarkdown(report, {
			title: `${m.usage_title()} · ${m.usage_range_days({ count: days })}`,
			notes: [
				report.coveredDays < days ? m.usage_partial({ covered: report.coveredDays, days }) : '',
				missing.length > 0 ? m.usage_excluded({ machines: missing.join(', ') }) : ''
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

<div class="settings-section">
	<div class="section-header">
		<h4>{m.usage_title()}</h4>
		<div class="header-actions">
			<Segmented
				options={(['7', '30', '90'] as const).map((value) => ({ value, label: m.usage_range_days({ count: value }) }))}
				value={range}
				ariaLabel={m.usage_range_aria()}
				onChange={(value) => (range = value)}
			/>
			<button type="button" class="ui-button ui-button-secondary copy" disabled={!report || report.coveredDays === 0} onclick={copySummary}>
				<IconCopy size={14} aria-hidden="true" />
				<span aria-live="polite">{copied ? m.usage_copied() : m.usage_copy()}</span>
			</button>
		</div>
	</div>

	<p class="note">{m.usage_note()}</p>

	<div class="toggle">
		<div class="copy-stack">
			<span class="block-title">{m.usage_record_title()}</span>
			<span class="sub">{enabled ? m.usage_record_desc() : m.usage_off()}</span>
		</div>
		<Switch checked={enabled} ariaLabel={m.usage_record_title()} onChange={(value) => void setEnabled(value)} />
	</div>

	{#if failure}
		<AlertBanner variant="warning" title={m.usage_error()} diagnostic={failure} onRetry={() => void load(days)} />
	{/if}

	{#if !report}
		{#if !failure}
			<div class="empty"><StatusMark status="running" /><span>{m.usage_loading()}</span></div>
		{/if}
	{:else if report.coveredDays === 0}
		<div class="empty">{m.usage_empty()}</div>
	{:else}
		{#if report.coveredDays < days || missing.length > 0}
			<p class="note">
				{#if report.coveredDays < days}{m.usage_partial({ covered: report.coveredDays, days })}{/if}
				{#if missing.length > 0}{m.usage_excluded({ machines: missing.join(', ') })}{/if}
			</p>
		{/if}

		<dl class="kpis">
			{#each [
				{ label: m.usage_kpi_features(), value: number.format(usedFeatures), sub: m.usage_kpi_features_sub({ total: report.features.length }) },
				{ label: m.usage_kpi_days(), value: number.format(report.activeDays), sub: m.usage_kpi_days_sub({ days: report.coveredDays }) },
				{ label: m.usage_kpi_projects(), value: number.format(report.projects.length), sub: m.usage_kpi_projects_sub() },
				{ label: m.usage_kpi_parallel(), value: messages > 0 ? percent.format(parallel / messages) : '—', sub: m.usage_kpi_parallel_sub({ count: number.format(parallel), total: number.format(messages) }) },
				{ label: m.usage_kpi_asks(), value: number.format(answers?.count ?? 0), sub: m.usage_kpi_asks_sub({ count: number.format(answersElsewhere) }) }
			] as kpi (kpi.label)}
				<div class="kpi">
					<dt>{kpi.label}</dt>
					<dd class="kpi-value">{kpi.value}</dd>
					<dd class="sub">{kpi.sub}</dd>
				</div>
			{/each}
		</dl>

		<section class="block" aria-labelledby="usage-features-title">
			<div class="block-head">
				<div class="copy-stack">
					<span id="usage-features-title" class="block-title">{m.usage_features_title()}</span>
					<span class="sub">{m.usage_features_desc()}</span>
				</div>
				<Segmented
					options={[
						{ value: 'used' as const, label: m.usage_filter_used(), count: usedFeatures },
						{ value: 'unused' as const, label: m.usage_filter_unused(), count: report.features.length - usedFeatures },
						{ value: 'all' as const, label: m.usage_filter_all() }
					]}
					value={filter}
					ariaLabel={m.usage_filter_aria()}
					onChange={(value) => (filter = value)}
				/>
			</div>
			{#if visible.length === 0}
				<span class="sub">{filter === 'unused' ? m.usage_all_used() : m.usage_empty()}</span>
			{:else}
				<table>
					<thead>
						<tr>
							<th scope="col">{m.usage_col_feature()}</th>
							<th scope="col" class="num">{m.usage_col_count()}</th>
							{#if showPrevious}<th scope="col" class="num">{m.usage_col_change()}</th>{/if}
							<th scope="col" class="num">{m.usage_col_days()}</th>
							<th scope="col" class="num">{m.usage_col_last()}</th>
						</tr>
					</thead>
					{#each USAGE_AREAS as area (area)}
						{@const rows = visible.filter((feature) => feature.area === area)}
						{#if rows.length > 0}
							<tbody>
								<tr><th scope="rowgroup" class="area" colspan={showPrevious ? 5 : 4}>{AREA_LABELS[area]()}</th></tr>
								{#each rows as feature (feature.id)}
									<tr class:unused={feature.count === 0}>
										<td>
											<span class="feature">{FEATURE_LABELS[feature.id]()}</span>
											{#if feature.details.length > 0}
												<span class="sub details">
													{#each feature.details.slice(0, MAX_DETAILS) as detail (detail.id)}
														<span class:mono={!DETAIL_LABELS[detail.id]}>{detailText(detail.id)} {number.format(detail.count)}</span>
													{/each}
													{#if feature.details.length > MAX_DETAILS}<span>+{feature.details.length - MAX_DETAILS}</span>{/if}
												</span>
											{/if}
										</td>
										<td class="num">{number.format(feature.count)}</td>
										{#if showPrevious}<td class="num sub">{number.format(feature.previous ?? 0)}</td>{/if}
										<td class="num">{feature.days || '—'}</td>
										<td class="num sub">{feature.lastDay ? shortDay.format(new Date(feature.lastDay)) : m.usage_never()}</td>
									</tr>
								{/each}
							</tbody>
						{/if}
					{/each}
				</table>
			{/if}
		</section>

		<div class="pair">
			<section class="block" aria-labelledby="usage-sources-title">
				<div class="copy-stack">
					<span id="usage-sources-title" class="block-title">{m.usage_sources_title()}</span>
					<span class="sub">{m.usage_sources_desc()}</span>
				</div>
				<ul class="list">
					{#each report.sources as source (source.id)}
						<li>
							<span>{SOURCE_LABELS[source.id]()}</span>
							<span class="num">{number.format(source.count)}</span>
							<span class="sub wide">{source.features.slice(0, 4).map(featureText).join(' · ')}</span>
						</li>
					{/each}
				</ul>
			</section>

			<section class="block" aria-labelledby="usage-projects-title">
				<div class="copy-stack">
					<span id="usage-projects-title" class="block-title">{m.usage_projects_title()}</span>
					<span class="sub">{m.usage_projects_desc()}</span>
				</div>
				<ul class="list">
					{#each report.projects.slice(0, MAX_PROJECTS) as project (project.id)}
						<li>
							<span class="project">{project.id}</span>
							<span class="num">{number.format(project.count)}</span>
						</li>
					{/each}
				</ul>
			</section>
		</div>
	{/if}
</div>

<style>
	.settings-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
		font-size: var(--text-label);
		font-variant-numeric: tabular-nums;
	}

	.section-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		flex-wrap: wrap;
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--line);
	}

	.section-header h4 {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--ink);
	}

	.header-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.copy {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.note {
		margin: 0;
		max-width: 75ch;
		font-size: var(--text-caption);
		line-height: 1.4;
		color: var(--ink-muted);
	}

	.sub {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.toggle,
	.block-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		flex-wrap: wrap;
	}

	.copy-stack {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.block-title {
		font-weight: 600;
		color: var(--ink);
	}

	.empty,
	.block {
		padding: var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}

	.empty {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--ink-muted);
	}

	.block {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-width: 0;
	}

	/* Una striscia unica divisa da linee, come nelle Statistiche. */
	.kpis {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
		margin: 0;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.kpi {
		padding: var(--space-3);
		box-shadow: -1px 0 0 var(--line);
	}

	.kpi dt {
		font-size: var(--text-caption);
		font-weight: 500;
		color: var(--ink-muted);
	}

	.kpi dd {
		margin: 0;
	}

	.kpi .kpi-value {
		font-size: var(--text-xl);
		font-weight: 600;
		line-height: 1.25;
		color: var(--ink);
	}

	table {
		width: 100%;
		border-collapse: collapse;
	}

	th {
		padding: 0 8px 6px;
		font-size: var(--text-caption);
		font-weight: 500;
		text-align: left;
		color: var(--ink-muted);
	}

	td {
		padding: 6px 8px;
		border-top: 1px solid var(--line);
		vertical-align: top;
		color: var(--ink);
	}

	td.sub,
	.unused td {
		color: var(--ink-muted);
	}

	th:first-child,
	td:first-child {
		padding-left: 0;
	}

	th:last-child,
	td:last-child {
		padding-right: 0;
	}

	th.area {
		padding-top: var(--space-3);
		font-weight: 600;
		color: var(--ink);
	}

	.num {
		text-align: right;
		white-space: nowrap;
	}

	.feature {
		display: block;
	}

	.details {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-3);
	}

	.mono {
		font-family: var(--font-mono);
	}

	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
		align-items: start;
		gap: var(--space-4);
	}

	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.list li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 2px var(--space-3);
		color: var(--ink);
	}

	.wide {
		grid-column: 1 / -1;
	}

	.project {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
