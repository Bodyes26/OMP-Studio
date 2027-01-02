<!--
	Prestazioni (PERF-023, PERF-026). Le manutenzioni ordinarie (indice delle sessioni, git fetch,
	controllo aggiornamenti) girano sempre e non si mostrano (AUT-000, AUT-090); i titoli
	automatici stanno in Assistente.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import {
		settingsStore,
		type PerformanceSettings
	} from '#lib/stores/settings.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';
	import HeavyExample from './performance/HeavyExample.svelte';
	import { pace } from '#lib/stores/pace.svelte.ts';

	const running = $derived(pace.jobs.filter((job) => job.startedAt !== null).length);
	const gib = (bytes: number) => String(Math.round(bytes / 2 ** 30));

	$effect(() => {
		void pace.refresh();
		const timer = setInterval(() => { if (!document.hidden) void pace.refresh(); }, 5000);
		return () => clearInterval(timer);
	});

	let confirming = $state(false);

	const idle = $derived(settingsStore.performance.idleChatMinutes);
	const heavy = $derived(settingsStore.performance.heavyCommands);

	// «Mai» in fondo: l'elenco va dal piu' breve al piu' lungo.
	const IDLE_ORDER: { minutes: PerformanceSettings['idleChatMinutes']; label: () => string }[] = [
		{ minutes: 30, label: m.settings_performance_idle_30 },
		{ minutes: 60, label: m.settings_performance_idle_60 },
		{ minutes: 120, label: m.settings_performance_idle_120 },
		{ minutes: 0, label: m.settings_performance_idle_never }
	];

	const heavyOptions = $derived<{ value: PerformanceSettings['heavyCommands']; label: string }[]>([
		{ value: 'auto', label: m.stg_perf_heavy_auto() },
		{ value: 'one', label: m.stg_perf_heavy_one() },
		{ value: 'two', label: m.stg_perf_heavy_two() },
		{ value: 'off', label: m.stg_perf_heavy_off() }
	]);

	const heavyDetail = $derived(
		{
			auto: m.stg_perf_heavy_auto_detail,
			one: m.stg_perf_heavy_one_detail,
			two: m.stg_perf_heavy_two_detail,
			off: m.stg_perf_heavy_off_detail
		}[heavy]()
	);
</script>

<SettingsPage section="backgroundJobs">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirming = true)}>{m.stg_reset()}</button>
	{/snippet}

	<div>
		<SettingsRow label={m.settings_performance_idle_chat_label()} detail={idle === 0 ? m.stg_perf_idle_never_detail() : m.stg_perf_idle_detail()}>
			{#snippet control({ labelId, detailId })}
				<Segmented
					boxed
					ariaLabelledBy={labelId}
					ariaDescribedBy={detailId}
					value={String(idle)}
					options={IDLE_ORDER.map((option) => ({ value: String(option.minutes), label: option.label() }))}
					onChange={(value) => {
						const next = IDLE_ORDER.find((option) => String(option.minutes) === value);
						if (next) settingsStore.patchPerformance({ idleChatMinutes: next.minutes });
					}}
				/>
			{/snippet}
		</SettingsRow>
		<SettingsRow label={m.stg_perf_heavy_label()} detail={`${heavyDetail} ${m.stg_perf_heavy_scope()}`}>
			{#snippet control({ labelId, detailId })}
				<Segmented
					boxed
					ariaLabelledBy={labelId}
					ariaDescribedBy={detailId}
					value={heavy}
					options={heavyOptions}
					onChange={(heavyCommands) => settingsStore.patchPerformance({ heavyCommands })}
				/>
			{/snippet}
		</SettingsRow>
	</div>

	{#if pace.ready}
		<section class="live" aria-label={m.stg_perf_live()}>
			<strong>{m.stg_perf_live()}</strong>
			<span>{m.stg_perf_counts({ running, waiting: pace.jobs.length - running })}</span>
			<span>{pace.limit ? m.stg_perf_limit({ count: pace.limit }) : m.stg_perf_heavy_off()}</span>
			{#if pace.totalBytes}
				<span>{m.stg_perf_memory({ free: gib(pace.availableBytes), total: gib(pace.totalBytes) })}</span>
			{/if}
		</section>
	{/if}
	<HeavyExample mode={heavy} />
</SettingsPage>

<ConfirmDialog
	open={confirming}
	title={m.stg_perf_reset_confirm()}
	cancelLabel={m.common_cancel()}
	confirmLabel={m.stg_reset()}
	onConfirm={() => { settingsStore.reset('backgroundJobs'); confirming = false; }}
	onCancel={() => (confirming = false)}
/>

<style>
	.live {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px 16px;
		padding-block: 12px;
		border-block-end: 1px solid var(--line);
		color: var(--ink-muted);
		font-size: var(--text-label);
		font-variant-numeric: tabular-nums;
	}
	.live strong { color: var(--ink); }
</style>
