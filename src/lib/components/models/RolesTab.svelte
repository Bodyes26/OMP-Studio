<!-- Pagina Ruoli: quale modello usare per ogni tipo di lavoro. Ogni scelta salva subito. -->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { revealItemInDir } from '@tauri-apps/plugin-opener';
	import { invoke } from '#lib/backend/ipc.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronRight, IconGift, IconPlus, IconRefresh, IconWarning, IconLayers, IconInfo } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { modelSettingsStore as store } from '#lib/stores/modelSettings.svelte.ts';
	import { startupModelPreset } from '#lib/stores/modelSettingsHelpers.ts';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { FREE_ROLE } from '#lib/freeModels/types.ts';
	import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import SettingsPage from '#lib/components/settings/parts/SettingsPage.svelte';
	import ProviderLogo from './ProviderLogo.svelte';
	import { ROLE_CATALOG, type RoleGroup } from './roles/roleCatalog.ts';
	import { modelName } from './roles/roleActions.ts';
	import RoleRow from './roles/RoleRow.svelte';
	import NewRoleForm from './roles/NewRoleForm.svelte';
	import RoleRules from './roles/RoleRules.svelte';
	import HealthSummary from './roles/HealthSummary.svelte';

	let openRole = $state<string | null>(null);
	let creating = $state(false);

	onMount(() => {
		void freeModelsStore.load();
		void store.loadCustomRoles();
		void store.ensureLoaded().then(() => store.refreshForPanel());
	});
	// La configurazione di progetto segue il progetto attivo.
	$effect(() => {
		void projectStore.activeId;
		// `refreshForPanel` rilegge e azzera stati dello store: fuori dal tracciamento,
		// altrimenti l'effetto si riattiva da solo a ogni risposta.
		untrack(() => void store.refreshForPanel());
	});

	const config = $derived(store.draftConfig);
	const projectName = $derived(config?.projectPath?.split(/[\\/]/).filter(Boolean).pop() ?? '');
	const preset = $derived(startupModelPreset(config));
	const presetName = $derived(config?.modelPreset?.trim() ?? '');

	const view = $derived(freeModelsStore.view);
	// Il ruolo `free` e' di Studio: sta in una riga sua che porta a Modelli gratuiti.
	const freeManaged = $derived(view === null || view.managed);
	const own = $derived(
		store.configurationRoles
			.map((role) => role.id)
			.filter((id) => !ROLE_CATALOG.some((entry) => entry.id === id) && !(id === FREE_ROLE && freeManaged))
	);
	const GROUPS: { id: RoleGroup; label: () => string }[] = [
		{ id: 'you', label: () => m.stg_roles_group_you() },
		{ id: 'auto', label: () => m.stg_roles_group_auto() },
		{ id: 'own', label: () => m.stg_roles_group_own() }
	];
	const rolesOf = (group: RoleGroup) =>
		group === 'own' ? own : ROLE_CATALOG.filter((entry) => entry.group === group).map((entry) => entry.id);

	const pool = $derived(view?.settings.enabled ? view.pool : []);
	const freeSummary = $derived.by(() => {
		if (!view) return freeModelsStore.error ?? m.free_loading();
		if (!view.settings.enabled) return m.stg_roles_free_off();
		const users = [
			view.settings.freeAgent ? m.stg_roles_free_agent_short() : '',
			...view.settings.subagentOverrides,
			view.settings.background ? m.stg_roles_free_bg_short() : ''
		].filter(Boolean);
		return users.length ? m.stg_roles_free_for({ list: users.join(', ') }) : m.stg_roles_free_nobody();
	});

	async function stopPreset() {
		const previous = presetName;
		try {
			await invoke('set_startup_model_preset', { name: null });
			await store.refreshForPanel();
			noticeDeck.show({
				tone: 'info',
				text: m.stg_roles_preset_stopped(),
				duration: NOTICE_MS.read,
				actions: [{
					label: m.stg_undo(),
					closes: true,
					run: () => void invoke('set_startup_model_preset', { name: previous }).then(() => store.refreshForPanel())
				}]
			});
		} catch (error) {
			store.showToast(String(error), 'error');
		}
	}
</script>

<SettingsPage section="roles">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-ghost" disabled={store.isCheckingHealth} onclick={() => void store.checkHealth()}>
			<IconRefresh />{store.isCheckingHealth ? m.stg_roles_checking() : m.stg_roles_check()}
		</button>
		<button type="button" class="ui-button ui-button-primary" disabled={!store.canEditRoles || !config} onclick={() => (creating = true)}>
			<IconPlus />{m.stg_roles_new()}
		</button>
	{/snippet}

	{#if !config}
		{#if store.loading}
			<p class="muted" role="status">{m.subagent_model_loading()}</p>
		{:else}
			<div class="banner">
				<IconWarning />
				<span class="copy"><strong>{m.stg_roles_load_error()}</strong></span>
				<button type="button" class="ui-button ui-button-secondary" onclick={() => void store.loadAll()}>{m.surface_error_retry()}</button>
			</div>
		{/if}
	{:else}
		{#if preset || presetName}
			<div class="banner">
				<IconLayers />
				<span class="copy">
					{#if preset}
						<strong>{m.stg_roles_preset_title({ preset: preset.name })}</strong>
						<small>{m.stg_roles_preset_desc({ origin: preset.origin === 'project' ? m.roles_tab_origin_project() : m.roles_tab_origin_global() })}</small>
					{:else}
						<strong>{m.roles_tab_startup_preset_missing({ name: presetName })}</strong>
					{/if}
				</span>
				<button type="button" class="ui-button ui-button-secondary" onclick={() => void stopPreset()}>{m.stg_roles_preset_stop()}</button>
			</div>
		{/if}
		{#if config.projectConfigError}
			<div class="banner warn">
				<IconWarning />
				<span class="copy"><strong>{m.roles_tab_project_config_error({ error: config.projectConfigError })}</strong></span>
				{#if config.projectConfigPath}
					<button type="button" class="ui-button ui-button-secondary" onclick={() => void revealItemInDir(config.projectConfigPath!)}>{m.stg_roles_open_file()}</button>
				{/if}
			</div>
		{/if}
		{#if store.roleStorage === 'session'}
			<div class="banner warn">
				<IconWarning />
				<span class="copy">
					<strong>{m.roles_tab_session_unavailable_title()}</strong>
					<small>{m.roles_tab_session_unavailable_desc()}</small>
				</span>
			</div>
		{/if}
		{#if store.roleStorage === 'project' && config.projectPath}
			<div class="scope">
				<Segmented
					boxed
					ariaLabel={m.stg_roles_scope()}
					options={[{ value: 'global', label: m.stg_roles_scope_global() }, { value: 'project', label: projectName }]}
					value={store.activeRoleScope === 'global' ? 'global' : 'project'}
					onChange={(scope) => store.setRoleWriteScope(scope as 'global' | 'project')}
				/>
				<small>{store.activeRoleScope === 'global' ? m.stg_roles_scope_global_hint() : m.stg_roles_scope_project_hint()}</small>
			</div>
		{/if}

		<HealthSummary />

		{#if store.changedSinceRestart}
			<div class="banner">
				<IconInfo />
				<span class="copy"><small>{m.stg_roles_restart_note()}</small></span>
				<button type="button" class="ui-button ui-button-ghost" onclick={() => store.restartOmpSessions()}>{m.stg_roles_restart_apply()}</button>
			</div>
		{/if}

		{#if creating}<NewRoleForm onDone={() => (creating = false)} />{/if}

		<div class="roles">
			<div class="columns" aria-hidden="true">
				<span></span><span></span><span>{m.stg_roles_col_model()}</span><span>{m.stg_roles_col_fallback()}</span>
			</div>
			{#each GROUPS as group (group.id)}
				<section>
					<h3>{group.label()}</h3>
					<ul>
						{#each rolesOf(group.id) as role (role)}
							<RoleRow {role} {projectName} open={openRole === role} onToggle={() => (openRole = openRole === role ? null : role)} />
						{/each}
						{#if group.id === 'own' && freeManaged}
							<li>
								<button type="button" class="free" onclick={() => settingsStore.openSection('free')}>
									<span class="icon"><IconGift /></span>
									<span class="name"><strong>{m.stg_roles_free()}</strong><small>{freeSummary}</small></span>
									<span class="model">
										{#if pool[0]}<ProviderLogo provider={pool[0].split('/')[0]} size={14} />{modelName(pool[0])}
										{:else if view?.settings.enabled}{m.stg_roles_free_none()}{/if}
									</span>
									<span class="model muted">
										{#if pool[1]}{modelName(pool[1])}{#if pool.length > 2} +{pool.length - 2}{/if}{/if}
									</span>
									<span class="icon"><IconChevronRight /></span>
								</button>
							</li>
						{/if}
					</ul>
				</section>
			{/each}
		</div>

		<RoleRules />
	{/if}
</SettingsPage>

<style>
	.muted { color: var(--ink-muted); font-size: var(--text-label); }
	.banner { display: flex; align-items: center; gap: 12px; padding: 11px 14px; border-radius: var(--radius-lg); background: var(--bg-raised); --icon-size: 16px; }
	.banner.warn > :global(svg) { color: var(--warn); }
	.copy { display: flex; flex-direction: column; flex: 1; gap: 2px; min-width: 0; }
	.copy strong { font-size: var(--text-body); font-weight: 550; }
	.copy small { color: var(--ink-muted); font-size: var(--text-label); line-height: 1.45; }
	.scope { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
	.scope small { color: var(--ink-muted); font-size: var(--text-label); }
	.roles {
		--roles-columns: 16px minmax(130px, 1fr) minmax(0, 210px) minmax(0, 220px) 28px;
		display: flex; flex-direction: column; gap: 18px;
		container-type: inline-size;
	}
	.columns { display: grid; grid-template-columns: var(--roles-columns); gap: 12px; margin-bottom: -22px; padding: 0 6px; color: var(--ink-muted); font-size: var(--text-caption); }
	.columns span:nth-child(3), .columns span:nth-child(4) { padding-top: 22px; }
	h3 { margin: 0 0 4px; font-size: var(--text-body); font-weight: 600; }
	ul { margin: 0; padding: 0; list-style: none; }
	.free {
		display: grid; grid-template-columns: var(--roles-columns); align-items: center; gap: 12px; width: 100%;
		min-height: 52px; padding: 6px; border: 0; border-bottom: 1px solid var(--line); background: transparent;
		color: var(--ink); font: inherit; text-align: left; cursor: pointer;
	}
	.free:hover { background: var(--bg-hover); }
	.free:focus-visible { outline: none; box-shadow: var(--focus-halo); }
	.icon { display: inline-flex; color: var(--brand-ink); --icon-size: 16px; }
	.name { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.name strong { font-size: var(--text-body); font-weight: 550; }
	.name small { color: var(--ink-muted); font-size: var(--text-label); }
	.model { display: flex; align-items: center; gap: 8px; min-width: 0; overflow: hidden; font-size: var(--text-body); white-space: nowrap; text-overflow: ellipsis; }
	@container (max-width: 620px) {
		.roles { --roles-columns: 16px minmax(0, 1fr) minmax(0, 170px) minmax(0, 150px) 28px; }
		.name small { display: none; }
	}
</style>
