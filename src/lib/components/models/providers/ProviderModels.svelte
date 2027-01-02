<!--
	Modelli mostrati e nascosti nei selettori di Studio (`hiddenModels`): mai
	`enabledModels` di omp, che bloccherebbe ruoli e riserve.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { modelSettingsStore, splitModelSelector } from '#lib/stores/modelSettings.svelte.ts';
	import { NOTICE_MS, noticeDeck } from '#lib/ui/notices.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import { IconChevronDown, IconChevronRight, IconRefresh, IconSearch } from '#lib/icons.ts';
	import { supersededSelectors, type RoleUse } from './providerData.ts';

	let {
		providerId,
		models,
		roles
	}: {
		providerId: string;
		models: readonly { id: string; name: string; selector: string }[];
		roles: readonly RoleUse[];
	} = $props();

	let open = $state(false);
	let query = $state('');
	const uid = $props.id();

	const hidden = $derived(new Set(settingsStore.hiddenModels));
	const superseded = $derived(supersededSelectors(models));
	const currentOnly = $derived(superseded.length > 0 && superseded.every((s) => hidden.has(s)));
	const shownCount = $derived(models.filter((model) => !hidden.has(model.selector)).length);
	const matching = $derived.by(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		return models.filter((model) => words.every((w) => `${model.name} ${model.id}`.toLowerCase().includes(w)));
	});
	const visible = $derived(matching.filter((model) => !hidden.has(model.selector)));
	const concealed = $derived(matching.filter((model) => hidden.has(model.selector)));

	function apply(selectors: string[], hide: boolean, text: string) {
		settingsStore.setModelsHidden(selectors, hide);
		noticeDeck.show({
			tone: 'info',
			text,
			duration: NOTICE_MS.read,
			actions: [{ label: m.stg_undo(), closes: true, run: () => settingsStore.setModelsHidden(selectors, !hide) }]
		});
	}

	function toggle(model: { name: string; selector: string }) {
		if (hidden.has(model.selector)) {
			apply([model.selector], false, m.stg_pv_model_shown_toast({ name: model.name }));
			return;
		}
		const known = modelSettingsStore.knownSelectors;
		const used = roles
			.filter((role) =>
				[role.primary, ...role.fallbacks].some((s) => !!s && splitModelSelector(s, known).base === model.selector)
			)
			.map((role) => role.label);
		apply(
			[model.selector],
			true,
			used.length
				? m.stg_pv_model_hidden_used({ name: model.name, roles: used.join(', ') })
				: m.stg_pv_model_hidden_toast({ name: model.name })
		);
	}

	function setCurrentOnly(on: boolean) {
		const selectors = superseded.filter((s) => hidden.has(s) !== on);
		if (selectors.length) apply(selectors, on, on ? m.stg_pv_current_on_toast() : m.stg_pv_current_off_toast());
	}
</script>

{#snippet modelRow(model: { id: string; name: string; selector: string }, off: boolean)}
	<li class:off>
		<label>
			<input type="checkbox" class="ui-checkbox" checked={!off} onchange={() => toggle(model)} />
			<span title={model.id}>{model.name}</span>
		</label>
	</li>
{/snippet}

<div class="models">
	<button type="button" class="toggle" aria-expanded={open} aria-controls={uid} onclick={() => (open = !open)}>
		{#if open}<IconChevronDown />{:else}<IconChevronRight />{/if}
		<strong>{m.stg_pv_models()}</strong>
		<small>{m.stg_pv_models_count({ shown: shownCount, total: models.length })}</small>
	</button>
	{#if open}
		<div id={uid}>
			<p>{m.stg_pv_models_hint()}</p>
			<div class="tools">
				<label class="search">
					<IconSearch />
					<input type="text" bind:value={query} aria-label={m.stg_pv_models_search()} placeholder={m.stg_pv_models_search()} />
				</label>
				{#if superseded.length > 0}
					<span class="current">
						{m.stg_pv_models_current_only()}
						<Switch checked={currentOnly} ariaLabel={m.stg_pv_models_current_only()} onChange={setCurrentOnly} />
					</span>
				{/if}
				<button type="button" class="ui-button ui-button-ghost" disabled={modelSettingsStore.isRefreshingCatalog} onclick={() => void modelSettingsStore.refreshCatalog(providerId)}>
					<IconRefresh />{modelSettingsStore.isRefreshingCatalog ? m.providers_tab_updating_models() : m.stg_pv_models_refresh()}
				</button>
			</div>
			<ul>
				{#each visible as model (model.selector)}
					{@render modelRow(model, false)}
				{/each}
				{#if concealed.length > 0}
					<li class="sep">{m.stg_pv_models_hidden()} <span>{concealed.length}</span></li>
					{#each concealed as model (model.selector)}
						{@render modelRow(model, true)}
					{/each}
				{/if}
			</ul>
			{#if matching.length === 0}<p>{m.stg_pv_models_none()}</p>{/if}
		</div>
	{/if}
</div>

<style>
	.toggle { display: flex; align-items: center; gap: 9px; min-height: 30px; padding: 4px 0; border: 0; background: none; color: var(--ink); font: inherit; cursor: pointer; }
	.toggle:focus-visible { outline: none; box-shadow: var(--focus-halo); }
	.toggle :global(svg) { width: 14px; height: 14px; color: var(--ink-faint); }
	strong { font-size: var(--text-body); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-label); }
	p { margin: 6px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 10px 0 8px; }
	.search { display: flex; flex: 1; align-items: center; gap: 8px; height: 32px; min-width: 160px; padding: 0 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-sunken); color: var(--ink-faint); }
	.search:focus-within { border-color: var(--brand); }
	.search input { flex: 1; min-width: 0; border: 0; outline: 0; background: none; color: var(--ink); font: inherit; font-size: var(--text-label); }
	.search :global(svg) { width: 14px; height: 14px; }
	.current { display: flex; align-items: center; gap: 8px; font-size: var(--text-label); white-space: nowrap; }
	ul { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px 12px; margin: 0; padding: 0; list-style: none; }
	li label { display: flex; align-items: center; gap: 10px; min-height: 30px; padding: 2px 8px; border-radius: var(--radius-sm); font-size: var(--text-label); cursor: pointer; }
	li label:hover { background: var(--bg-hover); }
	li label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.off span { color: var(--ink-faint); }
	.sep { grid-column: 1 / -1; margin-top: 8px; padding: 12px 8px 4px; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: var(--text-caption); }
	.sep span { color: var(--ink-faint); }
</style>
