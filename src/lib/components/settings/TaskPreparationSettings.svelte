<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import {
		assistantSettings,
		TASK_PREPARATION_LIMITS,
		type TaskPreparationConfig
	} from '#lib/stores/composerAssistant.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import ModelField from '#lib/components/models/ModelField.svelte';
	import Switch from '#lib/ui/Switch.svelte';

	let { projectId, disabled = false }: { projectId?: string; disabled?: boolean } = $props();
	const id = $props.id();
	const effective = $derived(assistantSettings.forProject(projectId ?? ''));
	const config = $derived(effective.preparation);

	$effect(() => {
		void modelSettingsStore.ensureLoaded();
	});

	function patch(fields: Partial<TaskPreparationConfig>) {
		assistantSettings.patchPreparation(fields, projectId);
	}

	function changeLimit(key: keyof typeof TASK_PREPARATION_LIMITS, input: HTMLInputElement) {
		patch({ [key]: input.valueAsNumber });
		input.value = String(assistantSettings.forProject(projectId ?? '').preparation[key]);
	}
</script>

<fieldset aria-label={m.settings_task_prep_title()} aria-describedby="{id}-notice" {disabled}>
	<p id="{id}-notice">{m.settings_task_prep_notice()}</p>
	<label for="{id}-mode">{m.settings_task_prep_when()}</label>
	<select id="{id}-mode" class="ui-select" value={config.mode}
		onchange={(event) => patch({ mode: event.currentTarget.value as TaskPreparationConfig['mode'] })}>
		<option value="off">{m.settings_task_prep_off()}</option>
		<option value="manual">{m.settings_task_prep_manual()}</option>
		<option value="auto">{m.settings_task_prep_auto()}</option>
	</select>

	<label for="{id}-level">{m.settings_task_prep_level()}</label>
	<select id="{id}-level" class="ui-select" value={config.level} aria-describedby="{id}-level-note"
		onchange={(event) => patch({ level: event.currentTarget.value as TaskPreparationConfig['level'] })}>
		<option value="A">{m.settings_task_prep_level_a()}</option>
		<option value="B">{m.settings_task_prep_level_b()}</option>
		<option value="C">{m.settings_task_prep_level_c()}</option>
	</select>
	<p id="{id}-level-note">
		{config.level === 'A' ? m.settings_task_prep_level_a_hint()
			: config.level === 'B' ? m.settings_task_prep_level_b_hint() : m.settings_task_prep_level_c_hint()}
	</p>

	<span>{m.settings_task_prep_model()}</span>
	<ModelField catalog={modelSettingsStore.assignableCatalog} value={config.model} {disabled}
		ariaLabel={m.settings_task_prep_model()}
		emptyOption={{ label: m.settings_task_prep_inherit_model(), value: '' }}
		onSelect={(model) => patch({ model })} />
	{#if config.mode !== 'off' && !config.model && !effective.rewriter}
		<p role="status">{m.settings_task_prep_missing_model()}</p>
	{/if}

	<span class="subheading">{m.settings_task_prep_sources()}</span>
	<label for="{id}-files">{m.settings_task_prep_files()}</label>
	<Switch id="{id}-files" checked={config.files} {disabled} onChange={(files) => patch({ files })} />
	<label for="{id}-history">{m.settings_task_prep_history()}</label>
	<Switch id="{id}-history" checked={config.history} {disabled} onChange={(history) => patch({ history })} />

	<span class="subheading">{m.settings_task_prep_limits()}</span>
	<label for="{id}-time">{m.settings_task_prep_timeout()}</label>
	<input id="{id}-time" class="ui-input" type="number" min="1" max={TASK_PREPARATION_LIMITS.timeoutSeconds}
		value={config.timeoutSeconds} onchange={(event) => changeLimit('timeoutSeconds', event.currentTarget)} />
	<label for="{id}-chars">{m.settings_task_prep_chars()}</label>
	<input id="{id}-chars" class="ui-input" type="number" min="0" max={TASK_PREPARATION_LIMITS.maxContextChars}
		value={config.maxContextChars} onchange={(event) => changeLimit('maxContextChars', event.currentTarget)} />
</fieldset>

<style>
	fieldset {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
		align-items: center;
		justify-items: start;
		gap: var(--space-2) var(--space-3);
		min-width: 0;
		margin: 0;
		padding: var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		font-size: var(--text-label);
	}

	p, .subheading {
		grid-column: 1 / -1;
		margin: 0;
	}

	p {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.4;
	}

	.subheading {
		margin-top: var(--space-1);
		font-weight: 600;
	}

	select, input {
		width: 100%;
		min-width: 0;
	}
</style>
