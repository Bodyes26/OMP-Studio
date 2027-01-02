<script lang="ts">
	/**
	 * Assistente (CMP-008/051/056/057, AUT-029–032): cosa fa ai messaggi, con quali
	 * modelli, titoli automatici e consumi. La preparazione dei task sta in Task.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowUpRight, IconFolderCog } from '#lib/icons.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import { assistantSettings, DEFAULT_ASSISTANT_CONFIG } from '#lib/stores/composerAssistant.svelte.ts';
	import { DEFAULT_BACKGROUND_JOBS_SETTINGS as JOB_DEFAULTS } from '#lib/stores/backgroundJobsHelpers.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import AssistantUsage from './assistant/AssistantUsage.svelte';
	import AutoTitles from './assistant/AutoTitles.svelte';
	import MessageFeatures from './assistant/MessageFeatures.svelte';
	import MessageModels from './assistant/MessageModels.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';

	let confirmingReset = $state(false);

	$effect(() => {
		void modelSettingsStore.ensureLoaded();
		void assistantSettings.init();
	});

	function reset() {
		confirmingReset = false;
		// La preparazione dei task si regola in Task: qui non si tocca, come le scelte dei progetti.
		assistantSettings.patchGlobal({ ...DEFAULT_ASSISTANT_CONFIG, preparation: assistantSettings.config.preparation });
		const { enabled, quotaFloorPct, quotaShortPct, quotaWeeklyPct, taskTitleQuietSeconds, jobs } = JOB_DEFAULTS;
		settingsStore.updateBackgroundJobs({ enabled, quotaFloorPct, quotaShortPct, quotaWeeklyPct, taskTitleQuietSeconds });
		settingsStore.updateBackgroundJob('taskTitles', { ...jobs.taskTitles });
		settingsStore.updateBackgroundJob('sessionTitles', { ...jobs.sessionTitles });
	}
</script>

<SettingsPage section="assistant">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirmingReset = true)}>
			{m.stg_reset()}
		</button>
	{/snippet}
	{#snippet children()}
		{#if assistantSettings.warningPending()}
			<AlertBanner
				variant="warning"
				title={m.stg_assistant_warning_title()}
				message={m.stg_assistant_warning_body()}
				actions={[{ label: m.settings_assistant_warning_ack(), onClick: () => assistantSettings.acknowledgeWarning(), variant: 'secondary' }]}
			/>
		{/if}
		<MessageFeatures />
		<MessageModels />
		<SettingsRow label={m.stg_assistant_task_rewrite()} detail={m.stg_assistant_task_rewrite_detail()}>
			{#snippet control({ detailId })}
				<button type="button" class="ui-button ui-button-secondary open" aria-describedby={detailId} onclick={() => settingsStore.openSection('tasks')}>
					{m.stg_assistant_open_tasks()}<IconArrowUpRight />
				</button>
			{/snippet}
		</SettingsRow>
		<AutoTitles />
		<AssistantUsage />
		<p class="projects"><IconFolderCog /><span>{m.stg_assistant_projects()}</span></p>
		<ConfirmDialog
			open={confirmingReset}
			title={m.stg_assistant_reset_title()}
			message={m.stg_assistant_reset_body()}
			confirmLabel={m.stg_reset()}
			onConfirm={reset}
			onCancel={() => (confirmingReset = false)}
		/>
	{/snippet}
</SettingsPage>

<style>
	.open { gap: 6px; --icon-size: 13px; }
	.projects { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--ink-muted); font-size: var(--text-label); --icon-size: 14px; }
</style>
