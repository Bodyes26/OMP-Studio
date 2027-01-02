<script lang="ts">
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import {
		IconArchive,
		IconColumns3,
		IconFolderOpen,
		IconHelp,
		IconLanguages,
		IconTerminal,
		IconTrash
	} from '#lib/icons.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from './parts/SettingsBlock.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';
	import CompanionBlock from './general/CompanionBlock.svelte';
	import ProjectFolderRow from './general/ProjectFolderRow.svelte';
	import { companionShortcut } from './general/companionShortcut.svelte.ts';

	let confirmReset = $state(false);

	function reset(): void {
		confirmReset = false;
		settingsStore.reset('general');
		void companionShortcut.set(null);
	}
</script>

<SettingsPage section="general" intro={false}>
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirmReset = true)}>{m.stg_reset()}</button>
	{/snippet}

	<SettingsBlock title={m.stg_general_group_start()} icon={IconLanguages}>
		<div>
			<SettingsRow label={m.stg_general_language()}>
				{#snippet control()}
					<Select
						ariaLabel={m.stg_general_language()}
						width="246px"
						value={settingsStore.general.language}
						options={[
							{ value: 'system', label: m.settings_language_system() },
							{ value: 'it', label: m.settings_language_italian() },
							{ value: 'en', label: m.settings_language_english() }
						]}
						onChange={(language) => settingsStore.patchGeneral({ language })}
					/>
				{/snippet}
			</SettingsRow>
			<SettingsRow label={m.stg_general_first_open()}>
				{#snippet control({ labelId })}
					<Segmented
						boxed
						ariaLabelledBy={labelId}
						value={settingsStore.general.defaultSurface}
						options={[
							{ value: 'terminal', label: m.settings_general_terminal(), leading: IconTerminal },
							{ value: 'gui', label: m.stg_general_first_open_gui(), leading: IconColumns3 }
						]}
						onChange={(defaultSurface) => settingsStore.patchGeneral({ defaultSurface })}
					/>
				{/snippet}
			</SettingsRow>
		</div>
	</SettingsBlock>

	<SettingsBlock title={m.stg_general_group_projects()} icon={IconFolderOpen}>
		<div>
			<ProjectFolderRow />
			<SettingsRow label={m.stg_general_close_queue()}>
				{#snippet control({ labelId })}
					<Segmented
						boxed
						ariaLabelledBy={labelId}
						value={settingsStore.general.closeWithQueuedTasks}
						options={[
							{ value: 'ask', label: m.stg_general_close_ask(), leading: IconHelp },
							{ value: 'keep', label: m.stg_general_close_keep(), leading: IconArchive },
							{ value: 'discard', label: m.stg_general_close_discard(), leading: IconTrash }
						]}
						onChange={(closeWithQueuedTasks) => settingsStore.patchGeneral({ closeWithQueuedTasks })}
					/>
				{/snippet}
			</SettingsRow>
			<SettingsRow label={m.stg_general_sidebar()} detail={m.stg_general_sidebar_detail()}>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={!settingsStore.general.sidebarCollapsed}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(checked) => settingsStore.patchGeneral({ sidebarCollapsed: !checked })}
					/>
				{/snippet}
			</SettingsRow>
			<SettingsRow label={m.stg_general_browser_path()} detail={m.stg_general_browser_path_detail()}>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={settingsStore.general.browserPathInDesign}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(browserPathInDesign) => settingsStore.patchGeneral({ browserPathInDesign })}
					/>
				{/snippet}
			</SettingsRow>
		</div>
	</SettingsBlock>

	<CompanionBlock />
</SettingsPage>

<ConfirmDialog
	open={confirmReset}
	title={m.stg_reset()}
	message={m.stg_general_reset_confirm()}
	confirmLabel={m.stg_reset()}
	onConfirm={reset}
	onCancel={() => (confirmReset = false)}
/>
