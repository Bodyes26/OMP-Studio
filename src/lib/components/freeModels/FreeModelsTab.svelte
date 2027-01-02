<!--
	Pagina «Modelli gratuiti» delle Impostazioni (FREE-032). Ogni modifica si salva
	subito: il backend riscrive `config.yml` e omp lo ricarica a caldo.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from '../settings/parts/SettingsBlock.svelte';
	import SettingsPage from '../settings/parts/SettingsPage.svelte';
	import { changeSettings, queueFreeAction } from './actions.ts';
	import FreeExcludedProjects from './FreeExcludedProjects.svelte';
	import FreeModelList from './FreeModelList.svelte';
	import FreeProvidersList from './FreeProvidersList.svelte';
	import FreeUses from './FreeUses.svelte';

	let providersEl = $state<HTMLDivElement | null>(null);

	onMount(() => {
		void freeModelsStore.load();
	});

	const view = $derived(freeModelsStore.view);
	const busy = $derived(freeModelsStore.busy || (view?.refreshing ?? false));
	const ready = $derived(view?.settings.enabled ? view.pool.length : 0);
	const summary = $derived(
		!view?.settings.enabled
			? m.stg_free_summary_off()
			: ready === 0
				? m.setup2_free_pool_none()
				: ready === 1
					? m.stg_free_summary_one()
					: m.stg_free_summary_many({ count: ready })
	);

	function setEnabled(enabled: boolean): void {
		void changeSettings(enabled ? m.stg_free_undo_on() : m.stg_free_undo_off(), () => ({ enabled }));
	}

	function resolveConflict(overwrite: boolean): void {
		void queueFreeAction(() => freeModelsStore.resolveConflict(overwrite));
	}
</script>

<SettingsPage section="free">
	{#snippet actions()}
		{#if view}
			<span class="summary" role="status"><i class:on={ready > 0}></i>{summary}</span>
			<Switch
				checked={view.settings.enabled}
				disabled={Boolean(view.conflict?.length)}
				ariaLabel={m.stg_free_switch()}
				onChange={setEnabled}
			/>
		{/if}
	{/snippet}

	{#if freeModelsStore.error}
		<AlertBanner
			variant="error"
			title={m.free_refresh_error_title()}
			message={freeModelsStore.error}
			actions={[{
				label: m.free_footer_refresh(),
				onClick: () => void queueFreeAction(() => freeModelsStore.refresh(false)),
				variant: 'secondary',
				disabled: busy
			}]}
		/>
	{/if}

	{#if view}
		{#if view.conflict?.length}
			<AlertBanner
				variant="warning"
				title={m.free_conflict_title()}
				message={m.free_conflict_desc()}
				actions={[
					{ label: m.free_conflict_keep(), onClick: () => resolveConflict(false), variant: 'secondary', disabled: busy },
					{ label: m.free_conflict_overwrite(), onClick: () => resolveConflict(true), variant: 'primary', disabled: busy }
				]}
			>
				<ul class="conflicts">
					{#each view.conflict as item (item.key)}
						<li>
							<code>{item.key}</code>
							<span>{m.free_conflict_expected({ value: item.expected ?? m.free_conflict_missing() })}</span>
							<span>{m.free_conflict_found({ value: item.found ?? m.free_conflict_missing() })}</span>
						</li>
					{/each}
				</ul>
			</AlertBanner>
		{/if}
		{#if view.configError}
			<AlertBanner variant="error" title={m.free_config_error_title()} message={view.configError} />
		{/if}
		{#if !view.settings.enabled}
			<p class="note">{m.free_inactive_note()}</p>
		{:else if !view.managed && !view.conflict?.length}
			<AlertBanner variant="info" title={m.free_not_managed_title()} message={m.free_not_managed_note()} />
		{/if}

		<SettingsBlock title={m.stg_free_uses_title()}>
			<FreeUses {view} />
			<FreeExcludedProjects excluded={view.settings.excludedProjects} {busy} />
		</SettingsBlock>

		<SettingsBlock title={m.stg_free_models_title()}>
			<FreeModelList {view} {busy} onChooseProvider={() => providersEl?.scrollIntoView({ block: 'start' })} />
		</SettingsBlock>

		<div bind:this={providersEl}>
			<SettingsBlock title={m.stg_free_providers_title()}>
				<FreeProvidersList />
			</SettingsBlock>
		</div>
	{:else if !freeModelsStore.error}
		<div class="loading"><StatusMark status="running" /><span>{m.free_loading()}</span></div>
	{/if}
</SettingsPage>

<style>
	.summary { display: inline-flex; align-items: center; gap: 7px; color: var(--ink-muted); font-size: var(--text-label); }
	i { width: 7px; height: 7px; border-radius: var(--radius-full); box-shadow: inset 0 0 0 1.5px var(--ink-faint); }
	i.on { background: var(--success); box-shadow: none; }
	.note { margin: 0; color: var(--ink-muted); font-size: var(--text-label); }
	.conflicts { margin: 6px 0 0; padding: 0; list-style: none; font-size: var(--text-caption); }
	.conflicts li { display: flex; flex-wrap: wrap; gap: 3px 8px; overflow-wrap: anywhere; }
	code { color: var(--ink); font-family: var(--font-mono); }
	.loading { display: flex; align-items: center; gap: var(--space-2); min-height: 120px; color: var(--ink-muted); font-size: var(--text-label); }
</style>
