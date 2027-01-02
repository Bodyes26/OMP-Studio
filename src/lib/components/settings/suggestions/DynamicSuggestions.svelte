<!-- Proposte del modello a fine risposta: consumo e privacy dichiarati, opzioni solo da accese. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import ModelField from '#lib/components/models/ModelField.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Slider from '#lib/ui/Slider.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { IconSparkles } from '#lib/icons.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';

	// Il catalogo contiene solo i modelli raggiungibili con le credenziali presenti.
	$effect(() => {
		void modelSettingsStore.ensureLoaded();
	});

	const catalog = $derived(
		modelSettingsStore.assignableCatalog.filter((model) => !settingsStore.hiddenModels.includes(model.selector))
	);
	const options = $derived(settingsStore.suggestions);
</script>

<SettingsBlock title={m.stg_sug_proposals()} icon={IconSparkles} detail={m.stg_sug_proposals_desc()}>
	{#snippet actions()}
		<Switch
			checked={options.dynamicEnabled}
			ariaLabel={m.settings_suggestions_dynamic_enable()}
			onChange={(dynamicEnabled) => settingsStore.patchSuggestions({ dynamicEnabled })}
		/>
	{/snippet}
	{#if options.dynamicEnabled}
		<SettingsRow label={m.settings_suggestions_max_label()} detail={m.stg_sug_max_desc()}>
			{#snippet control({ labelId })}
				<Segmented
					boxed
					ariaLabelledBy={labelId}
					options={['1', '2', '3'].map((value) => ({ value, label: value }))}
					value={String(options.maxDynamic)}
					onChange={(value) => settingsStore.patchSuggestions({ maxDynamic: Number(value) })}
				/>
			{/snippet}
		</SettingsRow>
		<SettingsRow label={m.ui_suggestionssection_modello_per_suggerimenti_13bc()} detail={m.stg_sug_model_desc()}>
			{#snippet control({ labelId, detailId })}
				<div class="model">
					{#if modelSettingsStore.assignableCatalog.length > 0}
						<ModelField
							{catalog}
							value={options.modelSelector}
							ariaLabel={m.ui_suggestionssection_modello_per_suggerimenti_13bc()}
							emptyOption={{ label: m.settings_background_jobs_model_smol_default(), value: '' }}
							onSelect={(modelSelector: string) => settingsStore.patchSuggestions({ modelSelector })}
						/>
					{:else}
						<input
							type="text"
							class="ui-input"
							value={options.modelSelector}
							aria-labelledby={labelId}
							aria-describedby={detailId}
							placeholder={m.ui_suggestionssection_provider_modello_thinking_17aa()}
							oninput={(e) => settingsStore.patchSuggestions({ modelSelector: e.currentTarget.value.trim() })}
						/>
					{/if}
				</div>
			{/snippet}
		</SettingsRow>
		<SettingsRow label={m.settings_suggestions_timeout_label()} detail={m.stg_sug_timeout_desc()}>
			{#snippet control({ labelId })}
				<div class="time">
					<Slider
						min={5}
						max={60}
						value={Math.round(options.timeoutMs / 1000)}
						valueText={`${Math.round(options.timeoutMs / 1000)} s`}
						ariaLabelledBy={labelId}
						onChange={(seconds) => settingsStore.patchSuggestions({ timeoutMs: seconds * 1000 })}
					/>
					<output>{Math.round(options.timeoutMs / 1000)} s</output>
				</div>
			{/snippet}
		</SettingsRow>
	{/if}
</SettingsBlock>

<style>
	.model { width: 260px; max-width: 100%; }
	.time { display: flex; align-items: center; gap: 10px; width: 220px; }
	.time > :global(:first-child) { flex: 1; }
	output { min-width: 4ch; color: var(--ink-muted); font-size: var(--text-label); font-variant-numeric: tabular-nums; text-align: right; }
</style>
