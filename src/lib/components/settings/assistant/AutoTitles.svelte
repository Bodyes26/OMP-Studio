<!--
	Titoli automatici di task e sessioni (AUT-029–032, AUT-093, AUT-094): quale
	modello, recupero manuale della cronologia, quota e attesa.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconComment, IconTasks, IconTitles } from '#lib/icons.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import {
		backgroundJobs,
		getMissingSessionTitlesCount,
		startSessionTitlesBackfill
	} from '#lib/stores/backgroundJobs.svelte.ts';
	import { localIntelligence } from '#lib/stores/localIntelligence.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import ModelChip from './ModelChip.svelte';
	import TitleQuota from './TitleQuota.svelte';
	import TitleSample from './TitleSample.svelte';
	import { windowRemaining } from './titleQuota.ts';

	const jobs = $derived(settingsStore.backgroundJobs);
	const enabled = $derived(jobs.enabled);
	const local = $derived(localIntelligence.mode === 'local');

	const rows = $derived([
		{
			id: 'taskTitles' as const,
			Icon: IconTasks,
			label: m.stg_assistant_titles_tasks(),
			detail: m.stg_assistant_titles_tasks_detail()
		},
		{
			id: 'sessionTitles' as const,
			Icon: IconComment,
			label: m.stg_assistant_titles_sessions(),
			detail: m.stg_assistant_titles_sessions_detail()
		}
	]);

	// Il primo titolo fermo per la quota decide l'avviso.
	const waiting = $derived(
		backgroundJobs.views.find(
			(view) => view.paused === 'quotaFloor' || view.paused === 'unknown' || view.paused === 'noUsableAccount'
		)
	);
	const quotaInput = $derived({
		modelOverride: jobs.jobs[waiting?.id === 'sessionTitles' ? 'sessionTitles' : 'taskTitles'].model,
		modelRoles: modelSettingsStore.config?.modelRoles,
		knownSelectors: modelSettingsStore.knownSelectors,
		catalog: modelSettingsStore.catalog,
		reports: quotaStore.reports
	});
	const shortLeft = $derived(windowRemaining(quotaInput, 'short'));
	const weeklyLeft = $derived(windowRemaining(quotaInput, 'weekly'));

	const waitingText = $derived.by(() => {
		if (!waiting) return '';
		const provider = waiting.quota?.provider ?? '';
		if (waiting.paused === 'unknown') return m.stg_assistant_waiting_unknown({ provider });
		if (waiting.paused === 'noUsableAccount') return m.stg_assistant_waiting_account({ provider });
		const shortReserve = jobs.quotaShortPct ?? jobs.quotaFloorPct;
		const weeklyReserve = jobs.quotaWeeklyPct ?? jobs.quotaFloorPct;
		if (shortLeft !== null && shortLeft < shortReserve) {
			return m.stg_assistant_waiting_quota({ remaining: shortLeft, window: m.stg_assistant_window_short(), reserve: shortReserve });
		}
		if (weeklyLeft !== null && weeklyLeft < weeklyReserve) {
			return m.stg_assistant_waiting_quota({ remaining: weeklyLeft, window: m.stg_assistant_window_weekly(), reserve: weeklyReserve });
		}
		return m.stg_assistant_waiting_quota_other({ provider });
	});

	let missing = $state<number | null>(null);
	let running = $state(false);

	async function refreshMissing() {
		try {
			missing = await getMissingSessionTitlesCount();
		} catch {
			missing = 0;
		}
	}

	$effect(() => {
		void refreshMissing();
	});

	async function backfill() {
		if (running) return;
		running = true;
		try {
			await startSessionTitlesBackfill();
			await refreshMissing();
		} finally {
			running = false;
		}
	}

	const backfillLabel = $derived(
		running
			? m.l10n_cmp_bg_backfill_running()
			: missing === null
				? m.l10n_cmp_bg_backfill_start()
				: missing === 0
					? m.stg_assistant_backfill_none()
					: missing === 1
						? m.stg_assistant_backfill_one()
						: m.stg_assistant_backfill_many({ count: missing })
	);
</script>

<div class="duo">
	<SettingsBlock title={m.stg_assistant_titles()} icon={IconTitles}>
		{#snippet actions()}
			<Switch
				id="assistant-titles"
				checked={enabled}
				ariaLabel={m.stg_assistant_titles()}
				onChange={(value) => settingsStore.updateBackgroundJobs({ enabled: value })}
			/>
		{/snippet}
		{#if !enabled}
			<p class="off">{m.stg_assistant_titles_off()}</p>
		{:else}
			{#if waiting}
				<div class="warning">
					<AlertBanner variant="warning" title={m.stg_assistant_waiting()} message={waitingText} />
				</div>
			{/if}
			{#each rows as row (row.id)}
				{@const job = jobs.jobs[row.id]}
				<SettingsRow label={row.label} detail={row.detail} icon={row.Icon}>
					{#snippet control({ labelId, detailId })}
						<Switch
							id={`assistant-${row.id}`}
							checked={job.enabled}
							ariaLabelledBy={labelId}
							ariaDescribedBy={detailId}
							onChange={(value) => settingsStore.updateBackgroundJob(row.id, { enabled: value })}
						/>
					{/snippet}
					{#snippet below()}
						{#if job.enabled}
							<div class="model">
								{#if local}
									<span>{m.stg_assistant_apple()}</span>
								{:else}
									<ModelChip
										value={job.model}
										ariaLabel={`${row.label} · ${m.stg_assistant_model()}`}
										emptyLabel={m.stg_assistant_titles_model_default()}
										clearable
										reasoning={false}
										onChange={(model) => settingsStore.updateBackgroundJob(row.id, { model })}
									/>
								{/if}
							</div>
						{/if}
					{/snippet}
				</SettingsRow>
			{/each}
			<SettingsRow label={m.stg_assistant_backfill()} detail={m.stg_assistant_backfill_detail()}>
				{#snippet control({ detailId })}
					<button
						type="button"
						class="ui-button ui-button-secondary"
						aria-describedby={detailId}
						disabled={running || missing === 0 || backgroundJobs.views.some((view) => view.id === 'sessionTitles' && view.paused === 'quotaFloor')}
						onclick={backfill}
					>
						<IconTitles />{backfillLabel}
					</button>
				{/snippet}
			</SettingsRow>
			<TitleQuota {shortLeft} {weeklyLeft} {local} />
		{/if}
	</SettingsBlock>
	<TitleSample
		tasks={enabled && !waiting && jobs.jobs.taskTitles.enabled}
		sessions={enabled && !waiting && jobs.jobs.sessionTitles.enabled}
	/>
</div>

<style>
	.duo { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: 14px 28px; align-items: start; }
	.off { margin: 12px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.warning { margin-top: 10px; }
	.model { padding: 0 0 11px 26px; }
	.model span { color: var(--ink-muted); font-size: var(--text-label); }
	button { gap: 7px; white-space: nowrap; --icon-size: 14px; }
</style>
