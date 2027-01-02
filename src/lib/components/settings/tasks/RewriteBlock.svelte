<!-- Riscrittura dei task: quando preparare una proposta e con cosa. Unica sede. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import {
		assistantSettings,
		TASK_PREPARATION_LIMITS,
		type AssistantLevel,
		type TaskPreparationConfig
	} from '#lib/stores/composerAssistant.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import {
		IconBan, IconChevronRight, IconCircleAlert, IconContextWindow, IconHand, IconPenLine,
		IconSave, IconSearch, IconSparkles
	} from '#lib/icons.ts';
	import ModelField from '#lib/components/models/ModelField.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import UndoOverride from './UndoOverride.svelte';
	import { isPrepOverridden, undoPrep } from './taskScope.ts';

	let { project }: { project: Project | null } = $props();

	let configure = $state(false);
	const effective = $derived(assistantSettings.forProject(project?.id ?? ''));
	const config = $derived(effective.preparation);
	const enabled = $derived(config.mode !== 'off');
	const levels = {
		A: { label: m.stg_tasks_rewrite_writer, hint: m.settings_task_prep_level_a_hint, icon: IconPenLine },
		B: { label: m.stg_tasks_rewrite_researcher, hint: m.settings_task_prep_level_b_hint, icon: IconSearch },
		C: { label: m.stg_tasks_rewrite_analyst, hint: m.settings_task_prep_level_c_hint, icon: IconContextWindow }
	};

	$effect(() => {
		void modelSettingsStore.ensureLoaded();
	});

	function patch(fields: Partial<TaskPreparationConfig>): void {
		assistantSettings.patchPreparation(fields, project?.id);
	}

	function changeLimit(key: keyof typeof TASK_PREPARATION_LIMITS, input: HTMLInputElement): void {
		patch({ [key]: input.valueAsNumber });
		// Il valore salvato e' quello ripulito: il campo lo mostra.
		input.value = String(assistantSettings.forProject(project?.id ?? '').preparation[key]);
	}
</script>

{#snippet undo(key: keyof TaskPreparationConfig, label: string)}
	{#if project && isPrepOverridden(project, key)}
		<UndoOverride {label} onUndo={() => undoPrep(project, key)} />
	{/if}
{/snippet}

<SettingsBlock title={m.stg_tasks_rewrite()} icon={IconSparkles}>
	<SettingsRow label={m.stg_tasks_rewrite_when()}>
		{#snippet extra()}
			{enabled ? m.stg_tasks_rewrite_when_on() : m.stg_tasks_rewrite_when_off()}
			{#if enabled}
				<button type="button" class="expand" aria-expanded={configure} onclick={() => (configure = !configure)}>
					<IconChevronRight />{m.stg_tasks_rewrite_configure({ level: levels[config.level].label() })}
				</button>
			{/if}
		{/snippet}
		{#snippet control({ labelId })}
			<Segmented
				boxed
				value={config.mode}
				ariaLabelledBy={labelId}
				options={[
					{ value: 'off' as const, label: m.stg_tasks_rewrite_never(), leading: IconBan },
					{ value: 'manual' as const, label: m.stg_tasks_rewrite_manual(), leading: IconHand },
					{ value: 'auto' as const, label: m.stg_tasks_rewrite_auto(), leading: IconSave }
				]}
				onChange={(mode) => patch({ mode })}
			/>
			{@render undo('mode', m.stg_tasks_rewrite())}
		{/snippet}
	</SettingsRow>

	{#if enabled && configure}
		<div class="prefs">
			<SettingsRow label={m.stg_tasks_rewrite_depth()} detail={levels[config.level].hint()}>
				{#snippet control({ labelId, detailId })}
					<Segmented
						boxed
						value={config.level}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						options={(['A', 'B', 'C'] as AssistantLevel[]).map((value) => ({ value, label: levels[value].label(), leading: levels[value].icon }))}
						onChange={(level) => patch({ level })}
					/>
					{@render undo('level', m.stg_tasks_rewrite_depth())}
				{/snippet}
			</SettingsRow>
			<SettingsRow label={m.stg_tasks_rewrite_model()} detail={m.stg_tasks_rewrite_model_note()}>
				{#snippet control()}
					<div class="model">
						<ModelField
							catalog={modelSettingsStore.assignableCatalog}
							value={config.model}
							ariaLabel={m.stg_tasks_rewrite_model()}
							emptyOption={{ label: m.stg_tasks_rewrite_model_inherit(), value: '' }}
							onSelect={(model: string) => patch({ model })}
						/>
					</div>
					{@render undo('model', m.stg_tasks_rewrite_model())}
				{/snippet}
			</SettingsRow>
			{#if config.level !== 'A'}
				<SettingsRow label={m.settings_task_prep_sources()} detail={m.stg_tasks_rewrite_sources_note()}>
					{#snippet control()}
						<span class="source">{m.stg_tasks_rewrite_files()}
							<Switch checked={config.files} ariaLabel={m.settings_task_prep_files()} onChange={(files) => patch({ files })} />
						</span>
						{@render undo('files', m.stg_tasks_rewrite_files())}
						<span class="source">{m.stg_tasks_rewrite_chats()}
							<Switch checked={config.history} ariaLabel={m.settings_task_prep_history()} onChange={(history) => patch({ history })} />
						</span>
						{@render undo('history', m.stg_tasks_rewrite_chats())}
					{/snippet}
				</SettingsRow>
			{/if}
			<div class="limits">
				<label>{m.stg_tasks_rewrite_timeout()}
					<input class="ui-input" type="number" min="1" max={TASK_PREPARATION_LIMITS.timeoutSeconds}
						value={config.timeoutSeconds} onchange={(event) => changeLimit('timeoutSeconds', event.currentTarget)} />
				</label>
				{@render undo('timeoutSeconds', m.stg_tasks_rewrite_timeout())}
				<label class="end">{m.stg_tasks_rewrite_chars()}
					<input class="ui-input" type="number" min="0" max={TASK_PREPARATION_LIMITS.maxContextChars}
						value={config.maxContextChars} onchange={(event) => changeLimit('maxContextChars', event.currentTarget)} />
				</label>
				{@render undo('maxContextChars', m.stg_tasks_rewrite_chars())}
			</div>
		</div>
	{/if}

	{#if enabled && !config.model && !effective.rewriter}
		<div class="warning" role="status">
			<IconCircleAlert />
			<span>{m.stg_tasks_rewrite_missing()}</span>
			<button type="button" class="ui-button ui-button-ghost" onclick={() => settingsStore.openSection('assistant')}>{m.stg_tasks_rewrite_choose_model()}</button>
		</div>
	{/if}
</SettingsBlock>

<style>
	.expand {
		display: inline-flex; align-items: center; gap: 3px; margin-left: 8px; padding: 0;
		border: 0; background: transparent; color: var(--ink-muted); font: inherit; cursor: pointer; --icon-size: 13px;
	}
	.expand:hover { color: var(--ink); }
	.expand[aria-expanded='true'] :global(svg) { transform: rotate(90deg); }
	.prefs { margin: 8px 0; padding: 0 14px; border: 1px solid var(--line); border-radius: var(--radius-lg); }
	.model { width: 230px; }
	.source { display: inline-flex; align-items: center; gap: 8px; font-size: var(--text-label); }
	.limits { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-height: 52px; font-size: var(--text-label); }
	label { display: flex; align-items: center; gap: var(--space-2); }
	label.end { margin-left: auto; }
	input { width: 90px; }
	.warning { display: flex; align-items: center; gap: var(--space-2); margin-top: 8px; color: var(--warn); font-size: var(--text-label); --icon-size: 15px; }
	.warning span { flex: 1; }
</style>
