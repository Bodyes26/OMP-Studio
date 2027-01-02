<!--
	Scelta di un modello come in Remote: chip con logo, nome e intensita' del
	ragionamento; nel pannello l'elenco di Studio e, sotto, il cursore.
	Il valore e' `provider/model[:thinking]`, vuoto se non c'e' scelta.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronDown } from '#lib/icons.ts';
	import type { ThinkingLevel as WireThinkingLevel } from '#lib/agent/wire.ts';
	import ThinkingMeter from '#lib/agent/components/ThinkingMeter.svelte';
	import ModelPickerList from '#lib/components/models/ModelPickerList.svelte';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import ReasoningSlider from '#lib/components/models/ReasoningSlider.svelte';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { modelSettingsStore, type ModelDto } from '#lib/stores/modelSettings.svelte.ts';
	import {
		THINKING_LEVELS,
		resolveCatalogModel,
		splitModelSelector,
		supportedThinkingLevels,
		type ThinkingLevel
	} from '#lib/stores/modelSettingsHelpers.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';

	let {
		value,
		ariaLabel,
		emptyLabel,
		clearable = false,
		reasoning = true,
		exclude = '',
		onChange
	}: {
		value: string;
		ariaLabel: string;
		/** Testo del chip senza scelta. */
		emptyLabel: string;
		/** Il pannello offre di tornare a «senza scelta». */
		clearable?: boolean;
		reasoning?: boolean;
		/** Selettore da non offrire: la riserva non puo' essere il primo modello. */
		exclude?: string;
		onChange: (value: string) => void;
	} = $props();

	let open = $state(false);
	let host = $state<HTMLDivElement | null>(null);

	function asThinking(value: string | null | undefined): ThinkingLevel {
		return THINKING_LEVELS.includes(value as ThinkingLevel) ? (value as ThinkingLevel) : 'auto';
	}

	const known = $derived(modelSettingsStore.knownSelectors);
	const parts = $derived(value ? splitModelSelector(value, known) : null);
	const base = $derived(parts?.base ?? '');
	const thinking = $derived<ThinkingLevel>(asThinking(parts?.thinking));
	const catalog = $derived.by(() => {
		const hidden = new Set(settingsStore.hiddenModels);
		return modelSettingsStore.assignableCatalog.filter(
			(model: ModelDto) => model.selector !== exclude && (model.selector === base || !hidden.has(model.selector))
		);
	});
	const model = $derived(base ? resolveCatalogModel(modelSettingsStore.assignableCatalog, base) : undefined);

	const levels = $derived.by((): ThinkingLevel[] | null => {
		if (!reasoning || !model) return null;
		const supported = supportedThinkingLevels(model);
		if (supported && supported.length > 1) return ['auto', ...supported];
		// Ragiona ma non elenca gli sforzi: tutta la scala, omp riporta al piu' vicino.
		return model.reasoning === true && supported === null ? [...THINKING_LEVELS] : null;
	});

	function withThinking(selector: string, level: ThinkingLevel): string {
		if (level === 'auto') return selector;
		const supported = supportedThinkingLevels(resolveCatalogModel(modelSettingsStore.assignableCatalog, selector));
		return supported && !supported.includes(level) ? selector : `${selector}:${level}`;
	}

	function close() {
		open = false;
		queueMicrotask(() => host?.querySelector<HTMLButtonElement>('button.assistant-model-chip')?.focus());
	}

	function choose(selector: string) {
		close();
		onChange(selector && reasoning ? withThinking(selector, thinking) : selector);
	}
</script>

<div class="model-chip" bind:this={host}>
	<MenuButton
		{open}
		ariaLabel={`${ariaLabel}: ${model ? model.name || model.id : base || emptyLabel}`}
		hasPopup="dialog"
		contentRole="dialog"
		width="min(420px, calc(100vw - 16px))"
		maxHeight="520px"
		className="assistant-model-chip"
		onToggle={() => (open = !open)}
		onClose={() => (open = false)}
	>
		{#snippet trigger()}
			{#if base}
				<ProviderLogo provider={model?.provider ?? base} size={14} />
				<span class="name">{model ? model.name || model.id : base}</span>
			{:else}
				<span class="name empty">{emptyLabel}</span>
			{/if}
			{#if levels}
				<ThinkingMeter level={thinking as WireThinkingLevel} />
			{:else}
				<span class="chevron"><IconChevronDown /></span>
			{/if}
		{/snippet}
		{#snippet children()}
			<div class="assistant-model-panel">
				{#if clearable}
					<button type="button" class="clear" aria-pressed={!base} onclick={() => choose('')}>{emptyLabel}</button>
				{/if}
				<ModelPickerList
					{catalog}
					value={base}
					placeholder={m.models_picker_search_placeholder()}
					onSelect={choose}
					onClose={close}
				/>
				{#if levels}
					<div class="reasoning">
						<ReasoningSlider value={thinking} {levels} onChange={(level) => onChange(withThinking(base, level as ThinkingLevel))} />
					</div>
				{/if}
			</div>
		{/snippet}
	</MenuButton>
</div>

<style>
	.model-chip { min-width: 0; }
	.model-chip > :global(.menu-button-container),
	.model-chip > :global(.menu-button-container > .tooltip-wrapper) { display: flex; width: 100%; }
	.model-chip :global(.menu-button.assistant-model-chip) {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-width: 0;
		height: 34px;
		padding: 0 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font-size: var(--text-body);
		text-align: left;
		cursor: pointer;
	}
	.model-chip :global(.menu-button.assistant-model-chip:hover),
	.model-chip :global(.menu-button.assistant-model-chip.active) { border-color: var(--line-strong); }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
	.name.empty { color: var(--ink-muted); font-weight: 400; }
	.chevron { display: inline-flex; color: var(--ink-faint); --icon-size: 12px; }
	.assistant-model-panel { --picker-height: 320px; }
	.clear { width: calc(100% - 16px); margin: 8px 8px 0; padding: 7px 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: transparent; color: var(--ink); font-size: var(--text-label); text-align: left; cursor: pointer; }
	.clear:hover { background: var(--bg-hover); }
	.clear[aria-pressed='true'] { background: color-mix(in oklab, var(--brand) 15%, transparent); font-weight: 600; }
	.reasoning { padding: var(--space-3) var(--space-4) var(--space-4); border-top: 1px solid var(--line); --slider-ring: var(--bg-raised); }
</style>
