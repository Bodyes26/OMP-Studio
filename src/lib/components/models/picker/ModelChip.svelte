<!--
	Modello scelto come chip (logo, nome, ragionamento); apre il selettore unico
	con il ragionamento in fondo. Ogni scelta e' subito del chiamante.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import ThinkingMeter from '#lib/agent/components/ThinkingMeter.svelte';
	import type { ThinkingLevel } from '#lib/agent/wire.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import {
		resolveCatalogModel,
		splitModelSelector,
		type ModelDto
	} from '#lib/stores/modelSettings.svelte.ts';
	import { supportedThinkingLevels } from '#lib/stores/modelSettingsHelpers.ts';
	import ModelPickerList from '../ModelPickerList.svelte';
	import ProviderLogo from '../ProviderLogo.svelte';
	import ReasoningSlider from '../ReasoningSlider.svelte';
	import { exhaustedProviders } from './pickerModels.ts';

	let {
		catalog,
		value = '',
		ariaLabel,
		emptyLabel = m.models_picker_search_placeholder(),
		disabled = false,
		open = $bindable(false),
		onPick,
		onThinking
	}: {
		catalog: ModelDto[];
		/** Selettore, con `:livello` se c'e'. */
		value?: string;
		ariaLabel: string;
		emptyLabel?: string;
		disabled?: boolean;
		open?: boolean;
		onPick: (selector: string) => void;
		/** Assente dove il ragionamento non si sceglie. */
		onThinking?: (level: string) => void;
	} = $props();

	const known = $derived(new Set(catalog.map((model) => model.selector)));
	const parsed = $derived(value ? splitModelSelector(value, known) : { base: '', thinking: null });
	const model = $derived(value ? resolveCatalogModel(catalog, value) : undefined);
	const name = $derived(model?.name || parsed.base.slice(parsed.base.indexOf('/') + 1));
	const thinking = $derived(parsed.thinking ?? 'auto');
	const levels = $derived.by(() => {
		const supported = supportedThinkingLevels(model);
		return supported ? (['auto', ...supported] as const) : undefined;
	});
	const showThinking = $derived(Boolean(onThinking && model && model.reasoning !== false));
	const exhausted = $derived(exhaustedProviders(catalog.map((item) => item.provider), quotaStore.reports));

	let field = $state<HTMLDivElement | null>(null);

	function close() {
		open = false;
		queueMicrotask(() => field?.querySelector<HTMLButtonElement>('button.model-chip')?.focus());
	}
</script>

<div class="chip-field" bind:this={field}>
	<MenuButton
		{open}
		{disabled}
		ariaLabel={`${ariaLabel}: ${value ? name : emptyLabel}${value && showThinking ? `, ${thinking}` : ''}`}
		hasPopup="dialog"
		contentRole="dialog"
		width="min(420px, calc(100vw - 16px))"
		maxHeight="480px"
		className="model-chip"
		onToggle={() => (open = !open)}
		onClose={() => (open = false)}
	>
		{#snippet trigger()}
			{#if value}
				<ProviderLogo provider={model?.provider ?? parsed.base} size={14} />
				<span class="name">{name}</span>
				{#if showThinking}
					<!-- «Auto» lascia decidere a omp: nessuna tacca accesa. -->
					<ThinkingMeter level={(thinking === 'auto' ? 'off' : thinking) as ThinkingLevel} />
				{/if}
			{:else}
				<span class="name none">{emptyLabel}</span>
			{/if}
		{/snippet}
		{#snippet children()}
			<div class="picker" class:with-thinking={showThinking}>
				<ModelPickerList
					{catalog}
					value={parsed.base}
					filters
					hidden={settingsStore.hiddenModels}
					{exhausted}
					onSelect={(selector) => {
						if (!onThinking) close();
						onPick(selector);
					}}
					onClose={close}
				/>
				{#if showThinking}
					<div class="thinking">
						<ReasoningSlider value={thinking} {levels} onChange={onThinking} />
					</div>
				{/if}
			</div>
		{/snippet}
	</MenuButton>
</div>

<style>
	.chip-field { width: 100%; min-width: 0; }
	.chip-field > :global(.menu-button-container),
	.chip-field > :global(.menu-button-container) > :global(.tooltip-wrapper) { display: flex; width: 100%; }
	.chip-field :global(.menu-button.model-chip) {
		display: flex; align-items: center; gap: 8px; width: 100%; height: 36px; padding: 0 10px;
		border: 1px solid var(--line-strong); border-radius: var(--radius-md); background: var(--bg-base);
		color: var(--ink); font-size: var(--text-body); text-align: left;
	}
	.chip-field :global(.menu-button.model-chip:hover:not(:disabled)) { background: var(--bg-hover); }
	.chip-field :global(.menu-button.model-chip:disabled) { opacity: 0.45; cursor: not-allowed; }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.none { color: var(--ink-muted); }
	.picker { --picker-height: min(420px, calc(var(--anchored-space, 100vh) - 2px)); }
	.picker.with-thinking { --picker-height: min(370px, calc(var(--anchored-space, 100vh) - 76px)); }
	.thinking { padding: 10px 14px 12px; border-top: 1px solid var(--line); }
</style>
