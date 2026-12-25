<script lang="ts">
/**
 * Selettore di un modello dell'assistente con ripiego e ragionamento.
 *
 * Conserva il suffisso `:thinking` del selettore `provider/model[:thinking]`
 * solo se il nuovo modello lo supporta; per i modelli che non dichiarano
 * sforzi il controllo del ragionamento resta nascosto.
 */
import { m } from '#lib/paraglide/messages.js';
import type { ModelDto } from '#lib/stores/modelSettings.svelte.ts';
import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
import {
	THINKING_LEVELS,
	resolveCatalogModel,
	splitModelSelector,
	supportedThinkingLevels,
	type ThinkingLevel
} from '#lib/stores/modelSettingsHelpers.ts';
import ModelField from '#lib/components/models/ModelField.svelte';
import ReasoningSlider from '#lib/components/models/ReasoningSlider.svelte';

let {
	catalog,
	modelValue = '',
	fallbackValue = '',
	title,
	description,
	ariaPrefix,
	disabled = false,
	onModel,
	onFallback
} = $props<{
	catalog: ModelDto[];
	modelValue?: string;
	fallbackValue?: string;
	title: string;
	description?: string;
	ariaPrefix: string;
	disabled?: boolean;
	onModel: (selector: string) => void;
	onFallback: (selector: string) => void;
}>();

const knownSelectors = $derived(modelSettingsStore.knownSelectors);
const primaryBase = $derived(modelValue ? splitModelSelector(modelValue, knownSelectors).base : '');
const primaryThinking = $derived(
	modelValue ? (splitModelSelector(modelValue, knownSelectors).thinking ?? 'auto') : 'auto'
);
const fallbackThinking = $derived(
	fallbackValue ? (splitModelSelector(fallbackValue, knownSelectors).thinking ?? 'auto') : 'auto'
);

function levelsFor(selector: string): ThinkingLevel[] | null {
	if (!selector) return null;
	const base = splitModelSelector(selector, knownSelectors).base;
	const dto = resolveCatalogModel(catalog, base);
	if (!dto) return null;
	const supported = supportedThinkingLevels(dto);
	if (supported && supported.length > 1) return ['auto', ...supported];
	// Il modello dichiara ragionamento ma non elenca gli sforzi: offer prova
	// l'intera scala e omp riporta al livello piu' vicino.
	if (dto.reasoning === true && supported === null) return [...THINKING_LEVELS];
	return null;
}

const primaryLevels = $derived(levelsFor(modelValue));
const fallbackLevels = $derived(levelsFor(fallbackValue));

// Il ripiego non puo' essere lo stesso modello del primario: non aggiunge
// nulla e rende meno chiaro quale modello ha risposto.
const fallbackCatalog = $derived(
	primaryBase ? catalog.filter((model: ModelDto) => model.selector !== primaryBase) : catalog
);

function withThinking(base: string, thinking: ThinkingLevel): string {
	if (!base) return '';
	if (thinking === 'auto') return base;
	const supported = supportedThinkingLevels(resolveCatalogModel(catalog, base));
	if (supported && !supported.includes(thinking as Exclude<ThinkingLevel, 'auto'>)) {
		return base;
	}
	return `${base}:${thinking}`;
}

function handlePrimarySelect(selector: string) {
	if (!selector) {
		onModel('');
		return;
	}
	const currentThinking = splitModelSelector(modelValue, knownSelectors).thinking ?? 'auto';
	const supported = supportedThinkingLevels(resolveCatalogModel(catalog, selector));
	const keep =
		currentThinking !== 'auto' &&
		(!supported || supported.includes(currentThinking as Exclude<ThinkingLevel, 'auto'>));
	onModel(keep ? `${selector}:${currentThinking}` : selector);
	// Un ripiego uguale al primario non ripiega su niente.
	if (fallbackValue && splitModelSelector(fallbackValue, knownSelectors).base === selector) onFallback('');
}

function handleFallbackSelect(selector: string) {
	if (!selector) {
		onFallback('');
		return;
	}
	const currentThinking = splitModelSelector(fallbackValue, knownSelectors).thinking ?? 'auto';
	const supported = supportedThinkingLevels(resolveCatalogModel(catalog, selector));
	const keep =
		currentThinking !== 'auto' &&
		(!supported || supported.includes(currentThinking as Exclude<ThinkingLevel, 'auto'>));
	onFallback(keep ? `${selector}:${currentThinking}` : selector);
}

function handlePrimaryThinking(level: string) {
	if (!primaryBase) return;
	onModel(withThinking(primaryBase, level as ThinkingLevel));
}

function handleFallbackThinking(level: string) {
	if (!fallbackValue) return;
	const base = splitModelSelector(fallbackValue, knownSelectors).base;
	onFallback(withThinking(base, level as ThinkingLevel));
}
</script>

<div class="model-card">
	<div class="model-card-head">
		<span class="model-card-title">{title}</span>
		{#if description}
			<span class="model-card-desc">{description}</span>
		{/if}
	</div>

	<div class="model-row">
		<label class="field-caption">{m.settings_assistant_primary_model_label()}</label>
		<ModelField
			{catalog}
			value={modelValue}
			placeholder={ariaPrefix}
			ariaLabel={`${ariaPrefix} · ${m.settings_assistant_primary_model_label()}`}
			{disabled}
			onSelect={handlePrimarySelect}
		/>
	</div>

	{#if primaryLevels && primaryLevels.length > 1}
		<div class="reasoning-row">
			<span class="field-caption">{m.settings_assistant_reasoning_label()}</span>
			<ReasoningSlider
				value={primaryThinking}
				levels={primaryLevels}
				disabled={disabled || !modelValue}
				onChange={handlePrimaryThinking}
			/>
		</div>
	{/if}

	<div class="model-row">
		<label class="field-caption">{m.settings_assistant_fallback_label()}</label>
		<ModelField
			catalog={fallbackCatalog}
			value={fallbackValue}
			emptyOption={{ label: m.settings_assistant_fallback_none(), value: '' }}
			placeholder={m.settings_assistant_fallback_none()}
			ariaLabel={`${ariaPrefix} · ${m.settings_assistant_fallback_label()}`}
			{disabled}
			onSelect={handleFallbackSelect}
		/>
	</div>

	{#if fallbackLevels && fallbackLevels.length > 1}
		<div class="reasoning-row">
			<span class="field-caption">{m.settings_assistant_reasoning_label()}</span>
			<ReasoningSlider
				value={fallbackThinking}
				levels={fallbackLevels}
				disabled={disabled || !fallbackValue}
				onChange={handleFallbackThinking}
			/>
		</div>
	{/if}
</div>

<style>
	.model-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}

	.model-card + .model-card {
		border-top-width: 1px;
	}

	.model-card-head {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.model-card-title {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.model-card-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.model-row,
	.reasoning-row {
		display: grid;
		grid-template-columns: minmax(120px, 0.8fr) minmax(0, 1.6fr);
		align-items: center;
		gap: var(--space-3);
	}

	.reasoning-row :global(.reasoning-slider) {
		min-width: 0;
	}

	.field-caption {
		font-size: var(--text-caption);
		font-weight: 500;
		color: var(--ink-muted);
	}

	@media (max-width: 720px) {
		.model-row,
		.reasoning-row {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-1);
		}
	}
</style>
