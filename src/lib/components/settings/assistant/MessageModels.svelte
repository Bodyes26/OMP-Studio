<!-- Con quali modelli lavora sui messaggi: uno o due, ciascuno con la sua riserva. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconModels } from '#lib/icons.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import { assistantSettings, type AssistantGlobalConfig } from '#lib/stores/composerAssistant.svelte.ts';
	import { localIntelligence } from '#lib/stores/localIntelligence.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { splitModelSelector } from '#lib/stores/modelSettingsHelpers.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import LocalIntelligenceSettings from '../LocalIntelligenceSettings.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import ModelChip from './ModelChip.svelte';

	type Row = {
		model: 'sharedModel' | 'classifierModel' | 'rewriterModel';
		fallback: 'sharedFallback' | 'classifierFallback' | 'rewriterFallback';
		label: string;
		detail: string;
		needed: boolean;
	};

	const config = $derived(assistantSettings.config);
	const rows = $derived<Row[]>(
		config.mode === 'shared'
			? [
					{
						model: 'sharedModel',
						fallback: 'sharedFallback',
						label: m.stg_assistant_row_shared(),
						detail: m.stg_assistant_row_shared_detail(),
						needed: config.classify || config.rewrite !== 'off'
					}
				]
			: [
					{
						model: 'classifierModel',
						fallback: 'classifierFallback',
						label: m.stg_assistant_row_order(),
						detail: m.stg_assistant_row_order_detail(),
						needed: config.classify
					},
					{
						model: 'rewriterModel',
						fallback: 'rewriterFallback',
						label: m.stg_assistant_row_rewrite(),
						detail: m.stg_assistant_row_rewrite_detail(),
						needed: config.rewrite !== 'off'
					}
				]
	);
	// Con il modello del Mac la chat parte anche senza un modello omp.
	const localHandles = $derived(localIntelligence.available && localIntelligence.mode !== 'omp');
	const missing = $derived(!localHandles && rows.some((row) => row.needed && config[row.model] === ''));

	const baseOf = (selector: string) =>
		selector ? splitModelSelector(selector, modelSettingsStore.knownSelectors).base : '';

	function pick(row: Row, selector: string) {
		const patch: Partial<AssistantGlobalConfig> = { [row.model]: selector };
		// Una riserva uguale al primo modello non ripiega su niente.
		if (selector && baseOf(config[row.fallback]) === baseOf(selector)) patch[row.fallback] = '';
		assistantSettings.patchGlobal(patch);
	}
</script>

<SettingsBlock title={m.stg_assistant_models()} icon={IconModels}>
	{#snippet actions()}
		<Segmented
			boxed
			ariaLabel={m.stg_assistant_models()}
			value={config.mode}
			options={[
				{ value: 'shared', label: m.stg_assistant_models_one() },
				{ value: 'advanced', label: m.stg_assistant_models_two() }
			]}
			onChange={(mode) => assistantSettings.patchGlobal({ mode })}
		/>
	{/snippet}
	{#if missing}
		<div class="warning">
			<AlertBanner variant="warning" title={m.stg_assistant_no_model()} message={m.stg_assistant_no_model_detail()} />
		</div>
	{/if}
	<LocalIntelligenceSettings />
	{#if localIntelligence.mode !== 'local'}
		<div class="rows">
			<div class="row caption" aria-hidden="true">
				<span></span>
				<small>{localHandles ? m.stg_assistant_model_fallback_mac() : m.stg_assistant_model()}</small>
				<small>{m.stg_assistant_reserve()}</small>
			</div>
			{#each rows as row (row.model)}
				<div class="row">
					<div><strong>{row.label}</strong><small>{row.detail}</small></div>
					<ModelChip
						value={config[row.model]}
						ariaLabel={`${row.label} · ${m.stg_assistant_model()}`}
						emptyLabel={m.stg_assistant_model_choose()}
						onChange={(selector) => pick(row, selector)}
					/>
					<ModelChip
						value={config[row.fallback]}
						ariaLabel={`${row.label} · ${m.stg_assistant_reserve_short()}`}
						emptyLabel={m.stg_assistant_reserve_none()}
						clearable
						exclude={baseOf(config[row.model])}
						onChange={(selector) => assistantSettings.patchGlobal({ [row.fallback]: selector })}
					/>
				</div>
			{/each}
		</div>
	{/if}
</SettingsBlock>

<style>
	.warning { margin-top: 10px; }
	.rows { container-type: inline-size; padding-top: 6px; }
	.row { display: grid; grid-template-columns: 150px minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: center; padding: 7px 0; }
	.row + .row:not(:nth-child(2)) { border-top: 1px solid var(--line); }
	.caption { padding-bottom: 0; }
	strong, .row > div > small { display: block; }
	strong { font-size: var(--text-body); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-label); }
	@container (max-width: 520px) {
		.row { grid-template-columns: minmax(0, 1fr); gap: 6px; }
		.caption { display: none; }
	}
</style>
