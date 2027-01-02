<!-- Quota da tenere per le chat e attesa prima di dare un titolo a un task. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import Slider from '#lib/ui/Slider.svelte';
	import SettingsFold from '../chat/SettingsFold.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';

	let { shortLeft, weeklyLeft, local }: {
		shortLeft: number | null;
		weeklyLeft: number | null;
		/** Con il solo modello del Mac non si consuma quota. */
		local: boolean;
	} = $props();

	const jobs = $derived(settingsStore.backgroundJobs);
	const short = $derived(jobs.quotaShortPct ?? jobs.quotaFloorPct ?? 30);
	const weekly = $derived(jobs.quotaWeeklyPct ?? jobs.quotaFloorPct ?? 30);
	const quiet = $derived(jobs.taskTitleQuietSeconds ?? 2);
	const leftText = (left: number | null) => (left === null ? undefined : m.stg_assistant_quota_left({ remaining: left }));
</script>

{#snippet slider(label: string, detail: string | undefined, value: number, min: number, max: number, step: number, unit: string, onChange: (value: number) => void)}
	<SettingsRow {label} {detail}>
		{#snippet control({ labelId, detailId })}
			<div class="slider">
				<Slider {min} {max} {step} {value} valueText={`${value}${unit}`} ariaLabelledBy={labelId} ariaDescribedBy={detailId} {onChange} />
			</div>
			<span class="value">{value}{unit}</span>
		{/snippet}
	</SettingsRow>
{/snippet}

<SettingsFold
	title={local ? m.stg_assistant_delay() : m.stg_assistant_quota()}
	summary={local ? `${quiet} s` : m.stg_assistant_quota_summary({ short, weekly, seconds: quiet })}
>
	{#if !local}
		<p>{m.stg_assistant_quota_detail()}</p>
		{@render slider(m.stg_assistant_quota_short(), leftText(shortLeft), short, 0, 90, 5, '%', (value) =>
			settingsStore.updateBackgroundJobs({ quotaShortPct: value, quotaFloorPct: value }))}
		{@render slider(m.stg_assistant_quota_weekly(), leftText(weeklyLeft), weekly, 0, 90, 5, '%', (value) =>
			settingsStore.updateBackgroundJobs({ quotaWeeklyPct: value }))}
	{/if}
	{@render slider(m.stg_assistant_quiet(), m.stg_assistant_quiet_detail(), quiet, 1, 10, 1, ' s', (value) =>
		settingsStore.updateBackgroundJobs({ taskTitleQuietSeconds: value }))}
</SettingsFold>

<style>
	p { margin: 4px 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.slider { width: 140px; }
	.value { min-width: 36px; text-align: right; font-size: var(--text-label); font-weight: 600; font-variant-numeric: tabular-nums; }
</style>
