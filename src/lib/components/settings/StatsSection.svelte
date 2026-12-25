<script lang="ts">
	/**
	 * Sezione Impostazioni: Statistiche.
	 *
	 * I numeri chiave dell'uso di omp (costo stimato, richieste, token, cache,
	 * errori, modelli, progetti, subagenti) letti da `~/.omp/stats.db`. Per
	 * tutto il resto (richieste, errori, tracce, tool) c'e' la dashboard web
	 * di omp, che si apre dal pulsante in testata.
	 *
	 * IMP-010: ogni macchina abbinata ha il suo `stats.db`. La stessa finestra
	 * temporale si chiede a ciascuna (`stats_summary`, comando `routed`) e si
	 * può leggere per macchina o unita; chi non risponde resta fuori dai totali
	 * ed è dichiarato, non riempito di zeri (`machineStats.ts`).
	 */
	import { untrack } from 'svelte';
	import { BackendRouteError, LOCAL_MACHINE, invoke } from '#lib/backend/ipc.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { IconArrowRight, IconExternalLink } from '#lib/icons.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import BrandMark from '#lib/ui/BrandMark.svelte';
	import Meter from '#lib/ui/Meter.svelte';
	import StatsSparkline from './stats/StatsSparkline.svelte';
	import StatsActivityChart from './stats/StatsActivityChart.svelte';
	import AnimatedNumber from './stats/AnimatedNumber.svelte';
	import WrappedExperience from './stats/WrappedExperience.svelte';
	import { fade } from 'svelte/transition';
	import { revealEase } from '#lib/agent/motion.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import {
		RANGE_HOURS,
		bucketize,
		createFormatters,
		folderLabel,
		share,
		type StatsMetric,
		type StatsRange,
		type StatsSummary
	} from '#lib/stats/usageStats.ts';
	import {
		mergeSummaries,
		type MachineStats,
		type MachineStatsState,
		type MachineTarget
	} from '#lib/stats/machineStats.ts';
	import { assistantSettings } from '#lib/stores/composerAssistant.svelte.ts';

	let range = $state<StatsRange>('7d');
	let metric = $state<StatsMetric>('requests');
	/** Questa macchina e le abbinate: ognuna ha il suo `stats.db` (IMP-010). */
	let machines = $state<MachineStats[]>([]);
	/** `all` oppure l'id di una macchina. */
	let scope = $state<string>('all');
	let syncing = $state(false);
	let syncPartial = $state(false);
	let updatedAt = $state<number | null>(null);
	let opening = $state(false);
	let dashboardError = $state<string | null>(null);
	let wrappedOpen = $state(false);

	// Formattatori e testi seguono la lingua attiva anche senza riaprire la sezione.
	const f = $derived(createFormatters(getLocale()));

	const projects = $derived(projectStore.projects.filter((p) => p.canonicalProjectPath));
	/**
	 * I percorsi servono solo a dare un nome di progetto alle cartelle di
	 * sessioni: quelli di una macchina sono i suoi, non quelli di questa.
	 */
	const projectPathsFor = (machineId: string): string[] =>
		projects
			.filter((p) => (p.machineId ?? LOCAL_MACHINE) === machineId)
			.map((p) => p.canonicalProjectPath as string);
	const activePath = $derived(projectStore.activeProject?.canonicalProjectPath ?? null);
	const projectName = (path: string | null) =>
		(path && projects.find((p) => p.canonicalProjectPath === path)?.name) || null;

	const machineLabel = (machine: { local: boolean; name: string }) =>
		machine.local ? m.machine_this_computer() : machine.name;

	/** Le macchine consultabili in questo contesto: questa e le abbinate. */
	function machineTargets(): MachineTarget[] {
		return [
			{ id: LOCAL_MACHINE, name: '', local: true, online: true, compatible: true },
			...linkStore.status.peers.map((peer) => ({
				id: peer.id,
				name: peer.name,
				local: false,
				online: peer.online,
				compatible: peer.compatible
			}))
		];
	}

	function statsFailure(error: unknown): { state: MachineStatsState; detail: string } {
		if (error instanceof BackendRouteError) {
			return error.reason === 'incompatible_version'
				? { state: 'incompatible', detail: '' }
				: { state: 'unreachable', detail: '' };
		}
		const value = String(error);
		const kind = value.startsWith('missing:') ? 'missing' : value.startsWith('schema:') ? 'schema' : 'error';
		return { state: kind, detail: value.replace(/^(missing|schema):/, '') };
	}

	/** Legge il riepilogo di una macchina; una spenta non viene interrogata. */
	async function readMachine(target: MachineTarget, r: StatsRange, endAtMs: number): Promise<MachineStats> {
		if (!target.online) return { ...target, state: 'unreachable', detail: '', summary: null };
		if (!target.compatible) return { ...target, state: 'incompatible', detail: '', summary: null };
		try {
			const summary = await invoke<StatsSummary>(
				'stats_summary',
				{ rangeHours: RANGE_HOURS[r], projectPaths: projectPathsFor(target.id), endAtMs },
				{ machine: target.id }
			);
			if (summary.to !== endAtMs) {
				return { ...target, state: 'incompatible', detail: '', summary: null };
			}
			return { ...target, state: 'ok', detail: '', summary };
		} catch (e) {
			return { ...target, ...statsFailure(e), summary: null };
		}
	}

	// Una risposta di un giro precedente (altro intervallo, altra macchina) non
	// deve sovrascrivere quelle correnti.
	let generation = 0;

	async function loadAll(r: StatsRange, targets: MachineTarget[], sync = false) {
		const token = ++generation;
		const endAtMs = Date.now();
		machines = targets.map((target) => ({
			...target,
			state: !target.online ? 'unreachable' : !target.compatible ? 'incompatible' : 'loading',
			detail: '',
			summary: null
		}));
		updatedAt = null;
		syncPartial = false;
		syncing = sync && targets.some((target) => target.online && target.compatible);
		const publish = (machine: MachineStats) => {
			if (token !== generation) return;
			machines = machines.map((entry) => entry.id === machine.id ? machine : entry);
			if (machine.state === 'ok') updatedAt = Date.now();
		};
		await Promise.all(targets.map(async (target) => {
			if (!target.online || !target.compatible) return;
			const initial = await readMachine(target, r, endAtMs);
			publish(initial);
			if (token !== generation || !sync || initial.state === 'incompatible') return;
			try {
				await invoke('stats_sync', {}, { machine: target.id });
				if (token === generation) publish(await readMachine(target, r, endAtMs));
			} catch {
				if (token === generation) syncPartial = true;
			}
		}));
		if (token === generation) syncing = false;
	}

	// Ogni macchina pubblica subito i propri dati, anche se un peer tarda.
	function refresh() {
		return loadAll(range, machineTargets(), true);
	}

	// Si rilegge all'apertura e quando cambia il gruppo di macchine abbinate
	// (una macchina che torna in linea deve entrare nei totali). `refresh`
	// legge intervallo e progetti, che non devono rilanciare la lettura.
	let loadedOnce = false;
	let machineSignature = '';
	$effect(() => {
		const signature = linkStore.status.peers
			.map((peer) => `${peer.id}:${peer.online}:${peer.compatible}`)
			.join('|');
		if (loadedOnce && signature === machineSignature) return;
		loadedOnce = true;
		machineSignature = signature;
		untrack(() => void refresh());
	});

	function selectRange(r: StatsRange) {
		range = r;
		void loadAll(r, machineTargets());
	}

	async function openDashboard() {
		opening = true;
		try {
			await invoke('stats_open_dashboard');
			dashboardError = null;
		} catch (e) {
			dashboardError = String(e);
		} finally {
			opening = false;
		}
	}

	// Vista scelta: se quella macchina non c'e' piu' si torna all'aggregato.
	const scopeValue = $derived(
		scope === 'all' || machines.some((machine) => machine.id === scope) ? scope : 'all'
	);
	const scopeMachines = $derived(
		scopeValue === 'all' ? machines : machines.filter((machine) => machine.id === scopeValue)
	);
	const pending = $derived(scopeMachines.some((machine) => machine.state === 'loading'));
	const answering = $derived(scopeMachines.filter((machine) => machine.state === 'ok'));
	const excluded = $derived(
		scopeMachines.filter((machine) => machine.state !== 'ok' && machine.state !== 'loading')
	);
	// Unione dei fatti delle macchine che hanno risposto: i contributi restano
	// distinti, e chi manca non viene sostituito da zeri.
	const summary = $derived(mergeSummaries(scopeMachines));
	const totals = $derived(summary?.totals ?? null);

	const reason = (state: MachineStatsState) =>
		state === 'unreachable'
			? m.devices_map_unreachable()
			: state === 'incompatible'
				? m.settings_stats_reason_incompatible()
				: state === 'missing'
					? m.settings_stats_reason_missing()
					: state === 'schema'
						? m.settings_stats_reason_schema()
						: m.settings_stats_reason_unavailable();
	const excludedLabel = (machine: MachineStats) => `${machineLabel(machine)} (${reason(machine.state)})`;
	const excludedList = $derived(excluded.map(excludedLabel).join(', '));
	const excludedDetail = $derived(
		excluded
			.filter((machine) => machine.detail)
			.map((machine) => `${machineLabel(machine)}: ${machine.detail}`)
			.join('\n')
	);

	// Cosa dire quando non tutti i numeri ci sono: una macchina sola non
	// disponibile non mostra zeri, l'aggregato dice esplicitamente chi manca.
	const notice = $derived.by(():
		| { variant: 'info' | 'warning'; title: string; message: string; retry: boolean }
		| null => {
		if (pending || machines.length === 0) return null;
		// Una macchina sola (questa, o quella scelta): il messaggio dice il
		// motivo preciso invece di un errore generico, e non mostra zeri.
		if (scopeMachines.length === 1) {
			const single = scopeMachines[0];
			if (single.state === 'ok') return null;
			if (single.state === 'missing') {
				return {
					variant: 'info',
					title: m.settings_stats_missing_title(),
					message: m.settings_stats_missing_desc(),
					retry: false
				};
			}
			if (single.state === 'schema') {
				return {
					variant: 'warning',
					title: m.settings_stats_schema_title(),
					message: m.settings_stats_schema_desc(),
					retry: true
				};
			}
			return {
				variant: 'warning',
				title: m.settings_stats_error_title(),
				message: m.settings_stats_machines_unavailable({ machines: machineLabel(single) }),
				retry: true
			};
		}
		if (answering.length === 0) {
			return {
				variant: 'warning',
				title: m.settings_stats_error_title(),
				message: m.settings_stats_machines_unavailable({ machines: excludedList }),
				retry: true
			};
		}
		if (excluded.length > 0) {
			return {
				variant: 'warning',
				title: m.settings_stats_partial_title(),
				message: m.settings_stats_machines_excluded({ machines: excludedList }),
				retry: false
			};
		}
		return null;
	});

	const scopeOptions = $derived([
		{ value: 'all', label: m.settings_stats_all_machines() },
		...machines.map((machine) => ({ value: machine.id, label: machineLabel(machine) }))
	]);

	const buckets = $derived(summary ? bucketize(summary.hours, range) : []);
	const spark = (pick: (b: (typeof buckets)[number]) => number) => buckets.map(pick);

	// Con la grafica a caratteri ogni serie ha il suo segno, oltre al colore.
	const MODEL_GLYPHS = ['@', '%', '#', '*', '=', '+'];
	const OTHER_GLYPH = '-';
	const AGENT_GLYPHS: Record<string, string> = { main: '@', subagent: '%', advisor: '=' };
	const fill = (glyph: string) => glyph.repeat(160);

	const MAX_MODELS = 6;
	const MAX_FOLDERS = 8;
	const models = $derived(summary?.models.slice(0, MAX_MODELS) ?? []);
	const otherModels = $derived(summary ? Math.max(summary.models.length - MAX_MODELS, 0) : 0);
	const otherModelRequests = $derived(
		summary?.models.slice(MAX_MODELS).reduce((sum, x) => sum + x.requests, 0) ?? 0
	);

	const folders = $derived.by(() => {
		if (!summary) return [];
		const sorted = [...summary.folders].sort((a, b) => b.cost - a.cost || b.requests - a.requests);
		return sorted.slice(0, MAX_FOLDERS);
	});
	const otherFolders = $derived(summary ? Math.max(summary.folders.length - MAX_FOLDERS, 0) : 0);
	const maxFolderCost = $derived(Math.max(...folders.map((x) => x.cost), 0));

	const agentOrder = ['main', 'subagent', 'advisor'];
	const agents = $derived(
		[...(summary?.agents ?? [])].sort((a, b) => {
			const ia = agentOrder.indexOf(a.agentType);
			const ib = agentOrder.indexOf(b.agentType);
			return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
		})
	);
	const agentLabel = (type: string) =>
		type === 'main'
			? m.settings_stats_agent_main()
			: type === 'subagent'
				? m.settings_stats_agent_subagent()
				: type === 'advisor'
					? m.settings_stats_agent_advisor()
					: type;

	const RANGE_OPTIONS = $derived([
		{ value: '24h' as const, label: m.settings_stats_range_24h() },
		{ value: '7d' as const, label: m.settings_stats_range_7d() },
		{ value: '30d' as const, label: m.settings_stats_range_30d() }
	]);
	const METRIC_OPTIONS = $derived([
		{ value: 'requests' as const, label: m.settings_stats_metric_requests() },
		{ value: 'tokens' as const, label: m.settings_stats_metric_tokens() },
		{ value: 'cost' as const, label: m.settings_stats_metric_cost() }
	]);
	// I consumi dell'assistente del composer vengono registrati a parte dai
	// conteggi di omp: qui restano in un blocco separato, senza duplicarli.
	const assistantUsage = $derived(assistantSettings.stats);
	const assistantUsageTotal = $derived(assistantSettings.statsTotal());
</script>

<div class="settings-section">
	<div class="section-header">
		<h4>{m.settings_stats_title()}</h4>
		<div class="header-actions">
			{#if machines.length > 1}
				<Segmented
					options={scopeOptions}
					value={scopeValue}
					ariaLabel={m.settings_stats_scope_aria()}
					onChange={(value) => (scope = value)}
				/>
			{/if}
			<Segmented
				options={RANGE_OPTIONS}
				value={range}
				ariaLabel={m.settings_stats_range_aria()}
				onChange={selectRange}
			/>
			<button type="button" class="ui-button ui-button-secondary" disabled={opening} onclick={openDashboard}>
				<IconExternalLink size={14} aria-hidden="true" />
				{m.settings_stats_open_dashboard()}
			</button>
		</div>
	</div>

	<p class="section-note">
		<span>{m.settings_stats_note()}</span>
		<span class="sync-state" aria-live="polite">
			{#if syncing}
				<StatusMark status="running" />
				{m.settings_stats_syncing()}
			{:else if syncPartial}
				{m.settings_stats_sync_partial()}
			{:else if updatedAt}
				{m.settings_stats_updated({ time: f.hour(updatedAt) })}
			{/if}
		</span>
	</p>

	<button type="button" class="wrapped-entry" aria-haspopup="dialog"
		onclick={(event) => {
			event.currentTarget.focus();
			wrappedOpen = true;
		}}>
		<span class="wrapped-mark" aria-hidden="true"><BrandMark /></span>
		<span class="wrapped-entry-copy">
			<strong>{m.wrapped_title()}</strong>
			<span>{m.wrapped_entry_desc()}</span>
		</span>
		<IconArrowRight size={17} aria-hidden="true" />
	</button>

	{#if notice}
		<AlertBanner
			variant={notice.variant}
			title={notice.title}
			message={notice.message}
			diagnostic={excludedDetail}
			onRetry={notice.retry ? refresh : undefined}
		/>
	{/if}

	{#if dashboardError}
		<AlertBanner
			variant="warning"
			title={m.settings_stats_error_title()}
			diagnostic={dashboardError}
		/>
	{/if}

	{#if !summary && (pending || machines.length === 0)}
		<div class="loading">
			<StatusMark status="running" />
			<span>{m.settings_stats_loading()}</span>
		</div>
	{:else if !summary || !totals}
		{#if !notice}
			<div class="empty">{m.settings_stats_empty_range()}</div>
		{/if}
	{:else if totals.requests === 0}
		{#if excluded.length === 0}
			<div class="empty">{m.settings_stats_empty_range()}</div>
		{/if}
	{:else}
		<div class="stats-data" in:fade={{ duration: motionReduced() ? 0 : 250, easing: revealEase }}>
			<div class="kpis">
				<div class="kpi">
					<span class="kpi-label">{m.settings_stats_kpi_cost()}</span>
					<AnimatedNumber value={totals.cost} format={f.cost} class="kpi-value tabular" />
					<span class="kpi-sub tabular">
						{#if totals.unpriced > 0}
							<AnimatedNumber
								inline
								value={totals.unpriced}
								format={(n) => m.settings_stats_kpi_unpriced({ count: f.count(n) })}
							/>
						{:else}
							<AnimatedNumber
								inline
								value={share(totals.cost, totals.requests)}
								format={(cost) => m.settings_stats_kpi_per_request({ cost: f.cost(cost) })}
							/>
						{/if}
					</span>
					<StatsSparkline values={spark((b) => b.cost)} />
				</div>
				<div class="kpi">
					<span class="kpi-label">{m.settings_stats_kpi_requests()}</span>
					<AnimatedNumber value={totals.requests} format={f.count} class="kpi-value tabular" />
					<span class="kpi-sub tabular">
						TTFT <AnimatedNumber inline value={totals.avgTtftMs} format={f.seconds} /> · <AnimatedNumber inline value={totals.avgTokensPerSecond} format={f.rate} /> tok/s
					</span>
					<StatsSparkline values={spark((b) => b.requests)} />
				</div>
				<div class="kpi">
					<span class="kpi-label">{m.settings_stats_kpi_tokens()}</span>
					<AnimatedNumber value={totals.totalTokens} format={f.tokens} class="kpi-value tabular" />
					<span class="kpi-sub tabular">
						<AnimatedNumber
							inline
							value={totals.outputTokens}
							format={(tokens) => m.settings_stats_kpi_output({ tokens: f.tokens(tokens) })}
						/>
					</span>
					<StatsSparkline values={spark((b) => b.tokens)} />
				</div>
				<div class="kpi">
					<span class="kpi-label">{m.settings_stats_kpi_cache()}</span>
					<AnimatedNumber value={totals.cacheRate} format={f.percent} class="kpi-value tabular" />
					{#if totals.cacheSavings !== null}
						<span class="kpi-sub tabular">
							<AnimatedNumber
								inline
								value={totals.cacheSavings}
								format={(pct) => m.settings_stats_kpi_cache_saved({ pct: f.percent(pct) })}
							/>
						</span>
					{/if}
					<div class="kpi-meter"><Meter value={totals.cacheRate} tone="brand" stretch /></div>
				</div>
				<div class="kpi">
					<span class="kpi-label">{m.settings_stats_kpi_errors()}</span>
					<AnimatedNumber value={share(totals.failed, totals.requests)} format={f.percent} class="kpi-value tabular" />
					<span class="kpi-sub tabular" class:bad={totals.failed > 0}>
						<AnimatedNumber
							inline
							value={totals.failed}
							format={(count) => m.settings_stats_kpi_failed({ count: f.count(count) })}
						/>
					</span>
					<StatsSparkline values={spark((b) => b.failed)} />
				</div>
			</div>

		<!-- Per macchina (IMP-010): contributi distinti, mai riempiti con zeri -->
		{#if machines.length > 1 && scopeValue === 'all'}
			<section class="block" aria-labelledby="stats-machines-title">
				<div class="block-head">
					<div class="block-copy">
						<span id="stats-machines-title" class="block-title">{m.settings_stats_by_machine()}</span>
						<span class="block-desc">{m.settings_stats_by_machine_description()}</span>
					</div>
				</div>
				<ul class="machines">
					{#each scopeMachines as machine (machine.id)}
						{@const machineTotals = machine.summary?.totals ?? null}
						<li class="machine-row">
							<span class="machine-name">{machineLabel(machine)}</span>
							<span class="machine-value tabular">
								{#if machineTotals}
									<AnimatedNumber value={machineTotals.requests} format={f.count} />
									<span class="sub">· <AnimatedNumber inline value={machineTotals.cost} format={f.cost} /></span>
								{:else if machine.state === 'loading'}
									<StatusMark status="running" />
								{:else}
									<span class="sub">— {reason(machine.state)}</span>
								{/if}
							</span>
							{#if machineTotals}
								<span class="machine-meter">
									<Meter value={share(machineTotals.requests, totals.requests)} tone="brand" stretch />
								</span>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section class="block" aria-labelledby="stats-activity-title">
			<div class="block-head">
				<div class="block-copy">
					<span id="stats-activity-title" class="block-title">{m.settings_stats_activity_title()}</span>
					<span class="block-desc">
						{range === '24h' ? m.settings_stats_activity_per_hour() : m.settings_stats_activity_per_day()}
					</span>
				</div>
				<Segmented
					options={METRIC_OPTIONS}
					value={metric}
					ariaLabel={m.settings_stats_metric_aria()}
					onChange={(v) => (metric = v)}
				/>
			</div>
			<StatsActivityChart {buckets} {metric} {range} {f} />
		</section>

		<section class="block" aria-labelledby="stats-models-title">
			<div class="block-head">
				<div class="block-copy">
					<span id="stats-models-title" class="block-title">{m.settings_stats_models_title()}</span>
					<span class="block-desc">{m.settings_stats_models_desc()}</span>
				</div>
			</div>
			<div class="share-bar" aria-hidden="true">
				{#each models as x, i (x.provider + x.model)}
					<span class={`seg s${i}`} style:flex-grow={x.requests}>{fill(MODEL_GLYPHS[i])}</span>
				{/each}
				{#if otherModelRequests > 0}
					<span class="seg s-other" style:flex-grow={otherModelRequests}>{fill(OTHER_GLYPH)}</span>
				{/if}
			</div>
			<table class="table">
				<thead>
					<tr>
						<th scope="col">{m.settings_stats_col_model()}</th>
						<th scope="col" class="num">{m.settings_stats_col_requests()}</th>
						<th scope="col" class="num">{m.settings_stats_col_cost()}</th>
						<th scope="col" class="num">{m.settings_stats_col_cache()}</th>
						<th scope="col" class="num">{m.settings_stats_col_tps()}</th>
						<th scope="col" class="num">{m.settings_stats_col_ttft()}</th>
					</tr>
				</thead>
				<tbody>
					{#each models as x, i (x.provider + x.model)}
						<tr>
							<td>
								<span class="name-cell">
									<span class={`swatch s${i}`} aria-hidden="true">{MODEL_GLYPHS[i]}</span>
									<span class="name-stack">
										<span class="mono name">{x.model}</span>
										<span class="sub">{x.provider}</span>
									</span>
								</span>
							</td>
							<td class="num tabular">
								<AnimatedNumber value={x.requests} format={f.count} />
								<span class="sub">
									<AnimatedNumber inline value={share(x.requests, totals.requests)} format={f.percent} />
								</span>
							</td>
							<td class="num tabular">
								{#if x.unpriced > 0 && x.cost === 0}
									—
								{:else}
									<AnimatedNumber value={x.cost} format={f.cost} />
								{/if}
							</td>
							<td class="num tabular"><AnimatedNumber value={x.cacheRate} format={f.percent} /></td>
							<td class="num tabular"><AnimatedNumber value={x.avgTokensPerSecond} format={f.rate} /></td>
							<td class="num tabular"><AnimatedNumber value={x.avgTtftMs} format={f.seconds} /></td>
						</tr>
					{/each}
				</tbody>
			</table>
			{#if otherModels > 0}
				<span class="more">{m.settings_stats_more_models({ count: otherModels })}</span>
			{/if}
		</section>

		<div class="pair">
			<section class="block" aria-labelledby="stats-projects-title">
				<div class="block-head">
					<div class="block-copy">
						<span id="stats-projects-title" class="block-title">{m.settings_stats_projects_title()}</span>
						<span class="block-desc">{m.settings_stats_projects_desc()}</span>
					</div>
				</div>
				<ol class="rank">
					{#each folders as x (x.folder)}
						{@const name = projectName(x.projectPath)}
						{@const active = !!activePath && x.projectPath === activePath}
						<li class="rank-row" class:active>
							<span class="rank-name" title={x.projectPath ?? x.folder}>
								<span class:mono={!name}>{name ?? folderLabel(x.folder)}</span>
								{#if active}<span class="ui-count">{m.settings_stats_project_active()}</span>{/if}
							</span>
							<span class="rank-value tabular">
								<AnimatedNumber value={x.cost} format={f.cost} />
								<span class="sub">· <AnimatedNumber inline value={x.requests} format={f.count} /> {m.settings_stats_requests_short()}</span>
							</span>
							<span class="rank-meter">
								<Meter value={share(x.cost, maxFolderCost)} tone={active ? 'brand' : 'muted'} stretch />
							</span>
						</li>
					{/each}
				</ol>
				{#if otherFolders > 0}
					<span class="more">{m.settings_stats_more_projects({ count: otherFolders })}</span>
				{/if}
			</section>

			<section class="block" aria-labelledby="stats-agents-title">
				<div class="block-head">
					<div class="block-copy">
						<span id="stats-agents-title" class="block-title">{m.settings_stats_agents_title()}</span>
						<span class="block-desc">{m.settings_stats_agents_desc()}</span>
					</div>
				</div>
				<div class="share-bar tall" aria-hidden="true">
					{#each agents as x (x.agentType)}
						<span class={`seg a-${x.agentType}`} style:flex-grow={x.requests}>{fill(AGENT_GLYPHS[x.agentType] ?? OTHER_GLYPH)}</span>
					{/each}
				</div>
				<ul class="legend">
					{#each agents as x (x.agentType)}
						<li>
							<span class={`swatch a-${x.agentType}`} aria-hidden="true">{AGENT_GLYPHS[x.agentType] ?? OTHER_GLYPH}</span>
							<span class="legend-name">{agentLabel(x.agentType)}</span>
							<span class="legend-pct tabular">
								<AnimatedNumber value={share(x.requests, totals.requests)} format={f.percent} />
							</span>
							<span class="sub tabular legend-detail">
								<AnimatedNumber inline value={x.requests} format={f.count} /> {m.settings_stats_requests_short()} ·
								<AnimatedNumber inline value={x.totalTokens} format={f.tokens} /> tok ·
								<AnimatedNumber inline value={x.cost} format={f.cost} />
							</span>
						</li>
					{/each}
				</ul>
			</section>
		</div>
		</div>
	{/if}

	<section class="block assistant-usage" aria-labelledby="stats-assistant-title">
		<div class="block-head">
			<div class="block-copy">
				<span id="stats-assistant-title" class="block-title">{m.settings_assistant_stats_title()}</span>
				<span class="block-desc">{m.settings_assistant_stats_desc()}</span>
			</div>
		</div>
		{#if assistantUsageTotal.requests === 0}
			<div class="empty">{m.settings_assistant_stats_empty()}</div>
		{:else}
			<div class="assistant-usage-table">
				<div class="assistant-usage-row head" aria-hidden="true">
					<span></span>
					<span>{m.settings_assistant_stats_requests()}</span>
					<span>{m.settings_assistant_stats_input()}</span>
					<span>{m.settings_assistant_stats_output()}</span>
				</div>
				{#each [
					{ id: 'classify', label: m.settings_assistant_stats_classify(), bucket: assistantUsage.classify },
					{ id: 'rewrite', label: m.settings_assistant_stats_rewrite(), bucket: assistantUsage.rewrite },
					{ id: 'total', label: m.settings_assistant_stats_total(), bucket: assistantUsageTotal }
				] as row (row.id)}
					<div class="assistant-usage-row" class:total={row.id === 'total'}>
						<span class="assistant-usage-label">{row.label}</span>
						<span class="tabular">{f.count(row.bucket.requests)}</span>
						<span class="tabular">{f.tokens(row.bucket.inputTokens)}</span>
						<span class="tabular">{f.tokens(row.bucket.outputTokens)}</span>
					</div>
				{/each}
			</div>
		{/if}
	</section>
</div>

{#if wrappedOpen}
	<WrappedExperience onClose={() => (wrappedOpen = false)} />
{/if}

<style>
	.settings-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
	}
	.stats-data {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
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
		gap: var(--space-2);
	}

	.header-actions .ui-button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.section-note {
		margin: calc(var(--space-2) * -1) 0 0;
		display: flex;
		justify-content: space-between;
		gap: var(--space-3);
		flex-wrap: wrap;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.wrapped-entry {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 12px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink);
		text-align: start;
		cursor: pointer;
	}

	.wrapped-entry:hover { border-color: var(--line-strong); background: var(--bg-overlay); }
	.wrapped-mark { display: grid; width: 23px; color: var(--brand-ink); }
	.wrapped-mark :global(svg) { width: 100%; }
	.wrapped-entry-copy { display: grid; gap: 2px; }
	.wrapped-entry-copy strong { font-size: var(--text-base); font-weight: 600; }
	.wrapped-entry-copy span { font-size: var(--text-caption); color: var(--ink-muted); }

	.sync-state {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.loading,
	.empty {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-4);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.tabular {
		font-variant-numeric: tabular-nums;
	}

	.mono {
		font-family: var(--font-mono);
	}

	.sub {
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}

	/* KPI: una striscia unica divisa da linee, non cinque card. */
	.kpis {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.kpi {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--space-3);
		min-width: 0;
		box-shadow: -1px 0 0 var(--line);
	}

	.kpi-label {
		font-size: var(--text-caption);
		font-weight: 500;
		color: var(--ink-muted);
	}

	.kpi-value {
		font-size: var(--text-xl);
		font-weight: 600;
		line-height: 1.25;
		color: var(--ink);
		white-space: nowrap;
	}

	.kpi-sub {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		margin-bottom: 6px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.kpi-sub.bad {
		color: var(--danger);
	}

	/* I contenitori riservano l'altezza: la misura cambia grafica senza spostare il resto. */
	.kpi-meter,
	.machine-meter,
	.rank-meter {
		display: flex;
		align-items: center;
		min-height: 9px;
	}

	.kpi-meter {
		margin-top: auto;
		margin-bottom: 7px;
	}

	/* Per macchina: una riga per macchina, il metro mostra il peso sul totale. */
	.machines {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.machine-row {
		display: grid;
		grid-template-columns: minmax(80px, max-content) 1fr;
		align-items: center;
		gap: 4px var(--space-3);
		font-size: var(--text-label);
	}

	.machine-name {
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.machine-value {
		text-align: right;
		white-space: nowrap;
		color: var(--ink);
	}

	.machine-meter,
	.rank-meter {
		grid-column: 1 / -1;
	}

	.block {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		min-width: 0;
	}

	.block-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.block-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.block-title {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.block-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.assistant-usage-table {
		display: flex;
		flex-direction: column;
		font-size: var(--text-caption);
	}

	.assistant-usage-row {
		display: grid;
		grid-template-columns: minmax(110px, 1.2fr) repeat(3, minmax(70px, 1fr));
		align-items: baseline;
		gap: var(--space-2);
		padding: 5px 0;
		border-bottom: 1px solid var(--line);
	}

	.assistant-usage-row:last-child {
		border-bottom: none;
	}

	.assistant-usage-row.head {
		color: var(--ink-faint);
		font-size: var(--text-meta);
	}

	.assistant-usage-row.total {
		font-weight: 600;
		color: var(--ink);
	}

	.assistant-usage-row span:not(.assistant-usage-label) {
		text-align: right;
	}

	.assistant-usage-label {
		color: var(--ink);
	}

	@media (max-width: 640px) {
		.assistant-usage-row {
			grid-template-columns: minmax(90px, 1fr) repeat(3, minmax(48px, 1fr));
		}
	}

	/* Serie: rampa dell'accento del tema, niente palette parallela. */
	.s0 { --series: var(--brand); }
	.s1 { --series: color-mix(in oklch, var(--brand) 70%, var(--bg-raised)); }
	.s2 { --series: color-mix(in oklch, var(--brand) 45%, var(--bg-raised)); }
	.s3 { --series: var(--ink-muted); }
	.s4 { --series: color-mix(in oklch, var(--ink-muted) 55%, var(--bg-raised)); }
	.s5 { --series: color-mix(in oklch, var(--ink-muted) 30%, var(--bg-raised)); }
	.s-other { --series: var(--line-strong); }
	.a-main { --series: var(--ink-muted); }
	.a-subagent { --series: var(--brand); }
	.a-advisor { --series: color-mix(in oklch, var(--brand) 45%, var(--bg-raised)); }

	.share-bar {
		display: flex;
		gap: 2px;
		height: 9px;
		overflow: hidden;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 8px;
		font-weight: 700;
		line-height: 9px;
		user-select: none;
	}

	.seg {
		flex-basis: 0;
		min-width: 2px;
		overflow: hidden;
		color: var(--series);
		transition: flex-grow var(--dur-calm, 480ms) var(--ease-reveal);
	}

	.swatch {
		width: 8px;
		flex-shrink: 0;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 700;
		line-height: 1;
		color: var(--ink);
	}

	:global(:root[data-meters='bars']) .share-bar {
		height: 6px;
		border-radius: var(--radius-full);
	}

	:global(:root[data-meters='bars']) .share-bar.tall {
		height: 10px;
	}

	:global(:root[data-meters='bars']) .seg {
		background: var(--series);
		font-size: 0;
	}

	:global(:root[data-meters='bars']) .swatch {
		height: 8px;
		border-radius: 2px;
		background: var(--series);
		font-size: 0;
	}

	.table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-label);
	}

	.table th {
		font-size: var(--text-caption);
		font-weight: 500;
		color: var(--ink-muted);
		text-align: left;
		padding: 0 8px 6px;
		border-bottom: 1px solid var(--line);
	}

	.table td {
		padding: 6px 8px;
		border-bottom: 1px solid var(--line);
		color: var(--ink);
		vertical-align: middle;
	}

	.table tr:last-child td {
		border-bottom: none;
	}

	.table th:first-child,
	.table td:first-child {
		padding-left: 0;
	}

	.table th:last-child,
	.table td:last-child {
		padding-right: 0;
	}

	.num {
		text-align: right !important;
		white-space: nowrap;
	}

	.num .sub {
		margin-left: 4px;
	}

	.name-cell {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.name-stack {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.name {
		font-size: var(--text-label);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.more {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
		gap: var(--space-4);
	}

	.rank {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.rank-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		column-gap: var(--space-3);
		row-gap: 4px;
		font-size: var(--text-label);
	}

	.rank-name {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		color: var(--ink);
	}

	.rank-name > span:first-child {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.rank-name .mono {
		font-size: var(--text-label);
		color: var(--ink-muted);
	}

	.rank-row.active .rank-name {
		font-weight: 600;
	}

	.rank-value {
		white-space: nowrap;
		color: var(--ink);
	}

	.legend {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.legend li {
		display: grid;
		grid-template-columns: 8px minmax(0, 1fr) auto;
		align-items: center;
		column-gap: 8px;
		font-size: var(--text-label);
	}

	.legend-name {
		color: var(--ink);
	}

	.legend-pct {
		color: var(--ink);
		font-weight: 600;
	}

	.legend-detail {
		grid-column: 2 / -1;
	}
</style>
