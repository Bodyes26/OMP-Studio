<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { onMount } from 'svelte';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { FREE_ROLE } from '#lib/freeModels/types.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import {
		modelSettingsStore,
		resolveCatalogModel,
		STANDARD_ROLES,
		type FallbackOnMode,
		type ModelDto,
		type RoleSuggestionsResponse,
		type SuggestedModelItem
	} from '#lib/stores/modelSettings.svelte.ts';
	import {
		splitModelSelector,
		supportedThinkingLevels,
		startupModelPreset
	} from '#lib/stores/modelSettingsHelpers.ts';
	import {
		IconClose,
		IconWarning,
		IconSearch,
		IconCycle,
		IconSparkles,
		IconRefresh,
		IconArrowUp,
		IconArrowDown,
		IconTrash,
		IconContextWindow,
		IconRoleSlow,
		IconRoleVision
	} from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import ModelField from './ModelField.svelte';
	import ReasoningSlider from './ReasoningSlider.svelte';
	import CycleDrawer from './CycleDrawer.svelte';
	import ProviderLogo from './ProviderLogo.svelte';
	import SubagentModelCard from './SubagentModelCard.svelte';

	let selectedRoleId = $state<string>(STANDARD_ROLES[0].id);
	let roleFilterQuery = $state('');
	let cycleDrawerOpen = $state(false);
	let isAddingFallback = $state(false);
	let rootEl = $state<HTMLDivElement | null>(null);
	let toggleCycleBtn = $state<HTMLButtonElement | null>(null);
	let currentSuggestions = $state<RoleSuggestionsResponse | null>(null);
	let isFetchingSuggestions = $state(false);
	let newExtraContextFile = $state('');
	let extraContextFileError = $state<string | null>(null);

	// Lo stato del ruolo `free` decide se e' una voce normale o gestita da
	// Studio: senza la vista caricata non si sa, quindi la si legge subito e
	// nel frattempo il ruolo resta bloccato invece di offrire una modifica che
	// Studio sovrascriverebbe.
	onMount(() => {
		void freeModelsStore.load();
		void modelSettingsStore.refreshForPanel();
	});
	// Il pannello aperto segue il progetto attivo: la configurazione di progetto
	// cambia l'origine dei ruoli e gli override ereditati.
	$effect(() => {
		const projectId = projectStore.activeId;
		if (modelSettingsStore.isOpen) {
			void projectId;
			void modelSettingsStore.refreshForPanel();
		}
	});
	const freeView = $derived(freeModelsStore.view);
	const freeUnknown = $derived(freeView === null);
	const freeManaged = $derived(freeView?.managed ?? false);
	const freePool = $derived(freeView?.pool ?? []);

	const selectedRole = $derived(
		modelSettingsStore.configurationRoles.find((r) => r.id === selectedRoleId) || STANDARD_ROLES[0]
	);
	const SelectedRoleIcon = $derived(selectedRole.icon);
	const roleLocked = $derived(
		selectedRole.id === FREE_ROLE && (freeUnknown || freeManaged)
	);

	const filteredRoles = $derived.by(() => {
		const q = roleFilterQuery.trim().toLowerCase();
		if (!q) return modelSettingsStore.configurationRoles;
		return modelSettingsStore.configurationRoles.filter(
			(r) =>
				r.label.toLowerCase().includes(q) ||
				r.id.toLowerCase().includes(q) ||
				r.desc.toLowerCase().includes(q)
		);
	});

	// Il picker modifica lo strato scelto; la sidebar mostra cio' che una nuova
	// chat riceve (preset di avvio, progetto, globale).
	function getRoleSelector(roleId: string): string {
		return modelSettingsStore.roleValueInScope(roleId);
	}

	function getRoleModelRaw(roleId: string): string {
		const full = getRoleSelector(roleId);
		if (!full) return '';
		return splitModelSelector(full, modelSettingsStore.knownSelectors).base;
	}

	function getRoleThinking(roleId: string): string {
		const full = getRoleSelector(roleId);
		if (!full) return 'auto';
		return splitModelSelector(full, modelSettingsStore.knownSelectors).thinking ?? 'auto';
	}

	function originLabel(origin: 'preset' | 'project' | 'global' | 'none', presetName?: string): string {
		switch (origin) {
			case 'preset':
				return m.roles_tab_origin_preset({ name: presetName ?? '' });
			case 'project':
				return m.roles_tab_origin_project();
			case 'global':
				return m.roles_tab_origin_global();
			default:
				return '';
		}
	}

	const configuredCount = $derived(
		modelSettingsStore.configurationRoles.filter((r) => !!modelSettingsStore.startupRole(r.id).selector).length
	);

	const roleStorage = $derived(modelSettingsStore.roleStorage);
	const activeRoleScope = $derived(modelSettingsStore.activeRoleScope);
	const canEditRoles = $derived(modelSettingsStore.canEditRoles);
	const startupPreset = $derived(startupModelPreset(modelSettingsStore.draftConfig));
	const configuredStartupPreset = $derived(modelSettingsStore.draftConfig?.modelPreset?.trim() ?? '');
	const startupPresetMissing = $derived(
		Boolean(configuredStartupPreset) && !startupPreset
	);
	const writeDestinationLabel = $derived.by(() => {
		if (roleStorage === 'session') return m.roles_tab_storage_session();
		if (roleStorage === 'project') {
			return activeRoleScope === 'project'
				? m.roles_tab_storage_project()
				: m.roles_tab_storage_global();
		}
		return m.roles_tab_storage_global();
	});
	// In storage di sessione i ruoli effettivi della chat non sono esposti da RPC.
	const selectedInherited = $derived.by(() => {
		const configured = modelSettingsStore.configuredRole(selectedRole.id);
		if (activeRoleScope === 'project') {
			const scopeValue = modelSettingsStore.roleValueInScope(selectedRole.id);
			return !scopeValue && configured.selector ? configured : null;
		}
		return null;
	});
	const selectedShadowedByProject = $derived.by(() => {
		if (activeRoleScope !== 'global') return null;
		if (!modelSettingsStore.roleHasProjectOverride(selectedRole.id)) return null;
		const configured = modelSettingsStore.configuredRole(selectedRole.id);
		return configured.origin === 'project' ? configured : null;
	});
	const selectedStartup = $derived(modelSettingsStore.startupRole(selectedRole.id));
	const selectedRoleModelRaw = $derived(getRoleModelRaw(selectedRole.id));
	const selectedRoleModelDto = $derived(getModelDto(selectedRoleModelRaw));
	const selectedRoleThinking = $derived(getRoleThinking(selectedRole.id));
	// «Auto» lascia decidere a omp; gli altri passi sono quelli che il modello accetta.
	const selectedRoleThinkingLevels = $derived.by(() => {
		const supported = supportedThinkingLevels(selectedRoleModelDto);
		return supported ? (['auto', ...supported] as const) : undefined;
	});
	const selectedRoleFallbacks = $derived(getFallbacks(selectedRole.id));
	const fallbackOnMode = $derived<FallbackOnMode>(
		modelSettingsStore.draftConfig?.fallbackOn ?? 'any'
	);
	const extraContextFiles = $derived<string[]>(
		modelSettingsStore.draftConfig?.extraContextFiles ?? []
	);
	const selectedRolePrimaryFinding = $derived(
		modelSettingsStore.findingFor(selectedRole.id, 'primary')
	);

	function getFallbacks(roleId: string): string[] {
		return modelSettingsStore.draftConfig?.fallbackChains[roleId] || [];
	}

	function getModelDto(selector: string): ModelDto | undefined {
		return resolveCatalogModel(modelSettingsStore.completeCatalog, selector);
	}
	// Caricamento dinamico dei suggerimenti con OMP e caching
	$effect(() => {
		const roleId = selectedRole.id;
		if (!STANDARD_ROLES.some((role) => role.id === roleId)) {
			currentSuggestions = null;
			isFetchingSuggestions = false;
			return;
		}
		const primaryRaw = selectedRoleModelRaw;
		const fallbacks = selectedRoleFallbacks;

		let cancelled = false;
		isFetchingSuggestions = true;

		void modelSettingsStore
			.getRoleSuggestions(roleId, primaryRaw, fallbacks)
			.then((res) => {
				if (!cancelled) {
					currentSuggestions = res;
					isFetchingSuggestions = false;
				}
			})
			.catch(() => {
				if (!cancelled) {
					isFetchingSuggestions = false;
				}
			});

		return () => {
			cancelled = true;
		};
	});

	function handleRefreshSuggestions() {
		isFetchingSuggestions = true;
		void modelSettingsStore
			.getRoleSuggestions(selectedRole.id, selectedRoleModelRaw, selectedRoleFallbacks, true)
			.then((res) => {
				currentSuggestions = res;
			})
			.finally(() => {
				isFetchingSuggestions = false;
			});
	}

	function handleApplyPrimarySuggestion(sug: SuggestedModelItem) {
		modelSettingsStore.setRoleModel(selectedRole.id, sug.selector, sug.recommendedThinking);
	}
	function handleModelChange(roleId: string, selector: string) {
		modelSettingsStore.setRoleModel(roleId, selector);
	}

	function handleThinkingChange(roleId: string, level: string) {
		modelSettingsStore.setRoleThinking(roleId, level);
	}

	function handleAddFallback(roleId: string, selector: string) {
		modelSettingsStore.addFallback(roleId, selector);
		isAddingFallback = false;
	}

	function moveFallback(roleId: string, fromIndex: number, delta: number) {
		modelSettingsStore.moveFallback(roleId, fromIndex, fromIndex + delta);
	}

	function removeFallback(roleId: string, index: number) {
		modelSettingsStore.removeFallback(roleId, index);
	}

	function replaceFallback(roleId: string, index: number, newSelector: string) {
		if (!modelSettingsStore.draftConfig?.fallbackChains[roleId]) return;
		const list = [...modelSettingsStore.draftConfig.fallbackChains[roleId]];
		list[index] = newSelector;
		modelSettingsStore.draftConfig.fallbackChains = {
			...modelSettingsStore.draftConfig.fallbackChains,
			[roleId]: list
		};
	}

	function handleFallbackOnChange(mode: FallbackOnMode) {
		modelSettingsStore.setFallbackOn(mode);
	}

	function handleAddExtraContextFile() {
		const result = modelSettingsStore.addExtraContextFile(newExtraContextFile);
		if (!result.ok) {
			switch (result.reason) {
				case 'empty':
					extraContextFileError = m.roles_tab_extra_context_err_empty();
					break;
				case 'builtin':
					extraContextFileError = m.roles_tab_extra_context_err_builtin({ name: result.value });
					break;
				case 'path':
					extraContextFileError = m.roles_tab_extra_context_err_path({ name: result.value });
					break;
				case 'duplicate':
					extraContextFileError = m.roles_tab_extra_context_err_duplicate({ name: result.value });
					break;
			}
			return;
		}
		newExtraContextFile = '';
		extraContextFileError = null;
	}

	function handleRemoveExtraContextFile(index: number) {
		modelSettingsStore.removeExtraContextFile(index);
		extraContextFileError = null;
	}
	function formatContextTokens(tokens?: number) {
		if (!tokens) return '';
		if (tokens >= 1_000_000) return `${Math.round(tokens / 1_000_000)}M ctx`;
		if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k ctx`;
		return `${tokens} ctx`;
	}

	// Scorciatoia Ctrl+P per togglare il pannello ciclo rapido.
	// Confinata al modale aperto e con il fuoco al suo interno, ignora i campi testo esterni.
	function handleKeydown(e: KeyboardEvent) {
		if (!modelSettingsStore.isOpen) return;
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
			const target = e.target as HTMLElement | null;
			if (target) {
				const isField =
					target instanceof HTMLInputElement ||
					target instanceof HTMLTextAreaElement ||
					target.isContentEditable;
				// Se il campo non appartiene a questo pannello (es. composer chat), non intercettare
				if (isField && (!rootEl || !rootEl.contains(target))) {
					return;
				}
			}
			// Se il fuoco e' del tutto fuori dal contenitore di RolesTab, non interferire col composer
			if (rootEl && document.activeElement && !rootEl.contains(document.activeElement)) {
				return;
			}
			e.preventDefault();
			cycleDrawerOpen = !cycleDrawerOpen;
			if (!cycleDrawerOpen) {
				toggleCycleBtn?.focus();
			}
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="master-detail-container" bind:this={rootEl}>
	<!-- Left Sidebar: Lista Ruoli -->
	<aside class="roles-sidebar">
		<div class="sidebar-header">
			<div class="search-box">
				<span class="search-icon"><IconSearch /></span>
				<input
					type="text"
					class="search-input"
					bind:value={roleFilterQuery}
					placeholder={m.models_roles_filter_placeholder()}
					aria-label={m.roles_tab_filter_roles_aria()}
				/>
				{#if roleFilterQuery}
					<button
						type="button"
						class="btn-clear-search"
						onclick={() => roleFilterQuery = ''}
						aria-label={m.settings_appearance_clear_filter()}
					>
						<IconClose />
					</button>
				{/if}
			</div>
		</div>

		<div class="roles-list">
			{#each filteredRoles as role (role.id)}
				{@const startupAssignment = modelSettingsStore.startupRole(role.id)}
				{@const rawModel = startupAssignment.selector}
				{@const modelDto = getModelDto(rawModel)}
				{@const isConfigured = !!rawModel}
				{@const isSelected = role.id === selectedRole.id}
				{@const primaryFinding = modelSettingsStore.findingFor(role.id, 'primary')}
				{@const isPrimaryBlocking = Boolean(primaryFinding && primaryFinding.severity !== 'info')}
				{@const roleFallbacks = getFallbacks(role.id)}
				{@const fallbacksCount = roleFallbacks.length}
				{@const fallbackBlockingCount = roleFallbacks.reduce((acc, _, idx) => {
					const f = modelSettingsStore.findingFor(role.id, 'fallback', idx);
					return (f && f.severity !== 'info') ? acc + 1 : acc;
				}, 0)}
				{@const RoleIcon = role.icon}
				{@const slashIdx = rawModel.indexOf('/')}
				{@const modelDisplayName = modelDto?.name || (slashIdx >= 0 ? rawModel.slice(slashIdx + 1) : rawModel)}
				{@const isFreeRole = role.id === FREE_ROLE && (freeView === null || freeManaged)}

				<button
					type="button"
					class="role-nav-item"
					class:selected={isSelected}
					class:unconfigured={!isConfigured}
					onclick={() => {
						selectedRoleId = role.id;
						isAddingFallback = false;
					}}
				>
					<span class="role-glyph" class:selected={isSelected}><RoleIcon /></span>
					
					<div class="role-nav-meta">
						<div class="role-nav-top">
							<span class="role-nav-name">{role.label}</span>
							{#if isFreeRole}
								<Tooltip text={m.free_role_locked_title()}>
									<StatusMark status={freeView === null ? 'pending' : 'completed'} />
								</Tooltip>
							{:else if !isConfigured}
								<Tooltip text={m.models_roles_not_configured()}>
									<span class="status-indicator warning"><IconWarning /></span>
								</Tooltip>
							{:else if isPrimaryBlocking}
								<Tooltip text={primaryFinding?.reason}>
									<span class="status-indicator error"><IconWarning /></span>
								</Tooltip>
							{:else}
								<Tooltip text={m.models_roles_configured()}>
									<StatusMark status="completed" label={m.models_roles_configured()} />
								</Tooltip>
							{/if}
						</div>

						<div class="role-nav-bottom">
							{#if isFreeRole}
								<span class="role-nav-model truncate">
									{freeView === null
										? m.free_loading()
										: freePool.length > 0
											? m.free_role_pool_count({ count: freePool.length })
											: m.free_role_pool_empty()}
								</span>
							{:else if isConfigured}
								<Tooltip text={`${rawModel} · ${originLabel(startupAssignment.origin, startupAssignment.presetName)}`}>
									<span class="role-nav-model truncate">
										{modelDisplayName}
									</span>
								</Tooltip>
								<Tooltip text={originLabel(startupAssignment.origin, startupAssignment.presetName)}>
									<span class="origin-pill">{originLabel(startupAssignment.origin, startupAssignment.presetName)}</span>
								</Tooltip>
								{#if fallbacksCount > 0}
									{@const pillTooltip = fallbackBlockingCount > 0
										? m.roles_tab_fallbacks_configured_with_issues({ count: fallbacksCount, issues: fallbackBlockingCount })
										: m.roles_tab_fallbacks_configured({ count: fallbacksCount })}
									<Tooltip text={pillTooltip}>
										<span
											class="fallback-pill"
											class:alert={fallbackBlockingCount > 0}
										>
											+{fallbacksCount}
										</span>
									</Tooltip>
								{/if}
							{:else}
								<span class="role-nav-empty">{m.models_roles_not_configured()}</span>
							{/if}
						</div>
					</div>
				</button>
			{/each}

			{#if filteredRoles.length === 0}
				<div class="no-roles-found">
					{m.roles_tab_no_roles_match()}
				</div>
			{/if}
		</div>

		<div class="sidebar-footer">
			<div class="summary-text">
				<span class="count-badge">{configuredCount}/{modelSettingsStore.configurationRoles.length}</span>
				<span>{m.roles_tab_configured_count_suffix()}</span>
			</div>
			
			<Tooltip text={m.ui_rolestab_apri_pannello_sequenza_ciclo_rapido_ctrl_p_a514()}>
				<button
					type="button"
					class="btn-toggle-cycle"
					class:active={cycleDrawerOpen}
					bind:this={toggleCycleBtn}
					onclick={() => cycleDrawerOpen = !cycleDrawerOpen}
					aria-label={m.ui_rolestab_apri_pannello_sequenza_ciclo_rapido_ctrl_p_a514()}
				>
					<span class="cycle-btn-icon"><IconCycle /></span>
					<span>{m.roles_tab_cycle_button()}</span>
				</button>
			</Tooltip>
		</div>
	</aside>

	<!-- Center Panel: Dettaglio Ruolo Selezionato -->
	<main class="role-detail-panel">
		<header class="detail-header">
			<div class="role-header-info">
				<span class="role-hero-glyph"><SelectedRoleIcon /></span>
				<div class="role-header-titles">
					<div class="role-title-line">
						<h2 class="role-title">{selectedRole.label}</h2>
						<span class="role-id-pill">{selectedRole.id}</span>
					</div>
					<p class="role-description">{selectedRole.desc}</p>
				</div>
			</div>

			{#if selectedRoleModelRaw && !roleLocked && canEditRoles}
				<Tooltip text={activeRoleScope === 'project' ? m.roles_tab_remove_project_override() : m.ui_rolestab_rimuovi_la_configurazione_per_questo_ruolo_1eaa()}>
					<button
						type="button"
						class="btn-clear-role"
						onclick={() => modelSettingsStore.removeRole(selectedRole.id)}
					>
						{activeRoleScope === 'project' ? m.roles_tab_remove_project_override() : m.models_roles_remove_assignment()}
					</button>
				</Tooltip>
			{/if}
		</header>

		<div class="detail-scroll-body">
			<section class="config-section storage-card">
				<div class="storage-head">
					<span class="section-title">{m.roles_tab_write_destination()}</span>
					{#if roleStorage === 'project'}
						<div class="scope-toggle" role="group" aria-label={m.roles_tab_write_destination()}>
							<button
								type="button"
								class="ui-chip"
								aria-pressed={activeRoleScope === 'project'}
								disabled={!modelSettingsStore.draftConfig?.projectPath}
								onclick={() => modelSettingsStore.setRoleWriteScope('project')}
							>
								{m.roles_tab_scope_project()}
							</button>
							<button
								type="button"
								class="ui-chip"
								aria-pressed={activeRoleScope === 'global'}
								onclick={() => modelSettingsStore.setRoleWriteScope('global')}
							>
								{m.roles_tab_scope_global()}
							</button>
						</div>
					{:else}
						<span class="storage-pill">{writeDestinationLabel}</span>
					{/if}
				</div>
				<div class="storage-row">
					<span class="storage-label">{m.roles_tab_startup_preset_label()}</span>
					{#if startupPreset}
						<span class="storage-value mono">{startupPreset.name}</span>
						<span class="origin-pill">{originLabel(startupPreset.origin)}</span>
					{:else}
						<span class="storage-value muted">{m.roles_tab_startup_preset_none()}</span>
					{/if}
				</div>
				{#if startupPresetMissing}
					<div class="role-notice warn">
						<IconWarning />
						<span>{m.roles_tab_startup_preset_missing({ name: configuredStartupPreset })}</span>
					</div>
				{/if}
				{#if roleStorage === 'session'}
					<div class="role-notice warn">
						<IconWarning />
						<div class="notice-copy">
							<strong>{m.roles_tab_session_unavailable_title()}</strong>
							<span>{m.roles_tab_session_unavailable_desc()}</span>
						</div>
					</div>
				{/if}
				<div class="role-notice quiet">
					<span>{m.roles_tab_current_chat_unavailable()}</span>
				</div>
				{#if modelSettingsStore.draftConfig?.projectConfigError}
					<div class="role-notice warn">
						<IconWarning />
						<span>{m.roles_tab_project_config_error({ error: modelSettingsStore.draftConfig.projectConfigError })}</span>
					</div>
				{/if}
				{#if roleStorage === 'project' && modelSettingsStore.draftConfig?.projectConfigPath}
					<div class="storage-path mono">{modelSettingsStore.draftConfig.projectConfigPath}</div>
				{/if}
			</section>
			{#if roleLocked}
				<section class="config-section free-role-panel">
					<div class="section-heading">
						<h3 class="section-title">{m.free_role_locked_title()}</h3>
						<span class="section-subtitle">{m.free_role_locked_desc()}</span>
					</div>

					{#if freeUnknown}
						<div class="free-role-loading">
							{#if freeModelsStore.error}
								<span class="free-role-error">{m.free_refresh_error_title()}: {freeModelsStore.error}</span>
								<button
									type="button"
									class="ui-button ui-button-secondary ui-button-sm"
									onclick={() => void freeModelsStore.load()}
								>
									{m.free_footer_refresh()}
								</button>
							{:else}
								<StatusMark status="running" />
								<span>{m.free_loading()}</span>
							{/if}
						</div>
					{:else}
						<div class="free-role-pool">
							<span class="free-role-count">
								{freePool.length > 0
									? m.free_role_pool_count({ count: freePool.length })
									: m.free_role_pool_empty()}
							</span>
							{#if freePool.length > 0}
								<ul class="free-role-selectors">
									{#each freePool as selector (selector)}
										<li class="mono">{selector}</li>
									{/each}
								</ul>
							{/if}
						</div>
						<div class="free-role-actions">
							<button
								type="button"
								class="ui-button ui-button-primary"
								onclick={() => (modelSettingsStore.activeTab = 'free')}
							>
								{m.free_role_open_tab()}
							</button>
						</div>
					{/if}
				</section>
			{:else}
			<!-- Sezione 1: Modello Primario -->
			<section class="config-section">
				<div class="section-heading">
					<h3 class="section-title">{m.ui_rolestab_modello_primario_793e()}</h3>
					<span class="section-subtitle">
						{m.roles_tab_primary_section_desc()}
					</span>
				</div>

				{#if selectedRolePrimaryFinding}
					<div
						class="primary-finding-alert"
						class:error={selectedRolePrimaryFinding.severity === 'error'}
						class:warn={selectedRolePrimaryFinding.severity !== 'error'}
					>
						<span class="finding-alert-icon">
							<IconWarning />
						</span>
						<div class="finding-alert-body">
							<span class="finding-alert-reason">{selectedRolePrimaryFinding.reason}</span>
							{#if selectedRolePrimaryFinding.suggestedSelector}
								<Tooltip text={m.roles_tab_update_primary_to({ selector: selectedRolePrimaryFinding.suggestedSelector })}>
									<button
										type="button"
										class="btn-apply-primary-fix"
										disabled={!canEditRoles}
										onclick={() => modelSettingsStore.setRoleModel(selectedRole.id, selectedRolePrimaryFinding.suggestedSelector!)}
									>
										{m.roles_tab_use_suggested_model({ model: selectedRolePrimaryFinding.suggestedModelName || selectedRolePrimaryFinding.suggestedSelector })}
									</button>
								</Tooltip>
							{/if}
						</div>
					</div>
				{/if}
				<div class="picker-container">
					<ModelField
						catalog={modelSettingsStore.catalogForRole(selectedRole.id)}
						value={selectedRoleModelRaw}
						placeholder={m.roles_tab_select_model_for_role({ role: selectedRole.label })}
						ariaLabel={m.roles_tab_select_model_for_role({ role: selectedRole.label })}
						disabled={!canEditRoles}
						onSelect={(sel) => handleModelChange(selectedRole.id, sel)}
					/>
				</div>
				{#if selectedInherited}
					<div class="role-layer-hint inherited">
						<span class="origin-pill">{originLabel(selectedInherited.origin)}</span>
						<span>{m.roles_tab_inherited_from_global({ model: selectedInherited.selector })}</span>
					</div>
				{/if}
				{#if selectedShadowedByProject}
					<div class="role-layer-hint shadowed">
						<IconWarning />
						<span>{m.roles_tab_shadowed_by_project({ model: selectedShadowedByProject.selector })}</span>
					</div>
				{/if}
				<div class="role-layer-hint startup">
					{#if selectedStartup.clearedByPreset}
						<span>{m.roles_tab_cleared_by_preset({ preset: selectedStartup.presetName ?? '' })}</span>
					{:else if selectedStartup.selector}
						<span>{m.roles_tab_new_chat_value({ model: selectedStartup.selector, origin: originLabel(selectedStartup.origin, selectedStartup.presetName) })}</span>
					{:else}
						<span>{m.roles_tab_new_chat_none()}</span>
					{/if}
				</div>

				<!-- Metadati modello selezionato -->
				{#if selectedRoleModelDto}
					<div class="model-meta-row">
						<span class="meta-badge provider">
							<ProviderLogo provider={selectedRoleModelDto.provider} size={12} />
							<span>{selectedRoleModelDto.provider}</span>
						</span>
						{#if selectedRoleModelDto.contextWindow}
							<Tooltip text={m.roles_tab_context_window_tooltip({ tokens: selectedRoleModelDto.contextWindow.toLocaleString() })}>
								<span class="ui-cap ctx">
									<IconContextWindow />
									<small>{formatContextTokens(selectedRoleModelDto.contextWindow)}</small>
								</span>
							</Tooltip>
						{/if}
						{#if selectedRoleModelDto.reasoning}
							<Tooltip text={m.roles_tab_capability_reasoning_tooltip()}>
								<span class="ui-cap">
									<IconRoleSlow />
									<span>{m.providers_tab_reasoning()}</span>
								</span>
							</Tooltip>
						{/if}
						{#if selectedRoleModelDto.input?.includes('image')}
							<Tooltip text={m.roles_tab_capability_vision_tooltip()}>
								<span class="ui-cap">
									<IconRoleVision />
									<span>{m.catalog_tab_filter_vision()}</span>
								</span>
							</Tooltip>
						{/if}
						{#if selectedRoleModelDto.isCustom}
							<span class="meta-badge custom">{m.l10n_cmp_models_custom_badge()}</span>
						{/if}
					</div>
				{/if}

				<!-- Suggerimenti Intelligenti Primari -->
				{#if isFetchingSuggestions && (!currentSuggestions || currentSuggestions.roleId !== selectedRole.id)}
					<div class="suggestions-loading">
						<span class="sug-spinner"></span>
						<span>{m.ui_rolestab_analisi_modelli_ottimali_con_ai_in_corso_f222()}</span>
					</div>
				{:else if currentSuggestions && currentSuggestions.primary.length > 0}
					<div class="suggestions-row">
						<div class="suggestions-header">
							<span class="suggestions-label">
								<IconSparkles />
								{m.roles_tab_ai_suggestions()}
							</span>
							<Tooltip text={m.roles_tab_reanalyze_tooltip()}>
								<button
									type="button"
									class="btn-refresh-sug"
									class:spinning={isFetchingSuggestions}
									disabled={isFetchingSuggestions}
									onclick={handleRefreshSuggestions}
									aria-label={m.roles_tab_reanalyze_tooltip()}
								>
									<IconRefresh />
									<span>{m.roles_tab_reanalyze()}</span>
								</button>
							</Tooltip>
						</div>
						<div class="suggestions-chips">
							{#each currentSuggestions.primary as sug (sug.selector)}
								{@const modelDto = getModelDto(sug.selector)}
								{@const isAlreadySelected = selectedRoleModelRaw === sug.selector}
								{@const tooltipText = `${sug.reason}${sug.arenaElo ? ` • ELO: ~${sug.arenaElo}` : ''}${sug.tokensPerSec ? m.ui_rolestab_velocita_value1_tok_s_ea3b({ value1: Math.round(sug.tokensPerSec) }) : ''} (${sug.selector})`}
								{@const sugClean = splitModelSelector(sug.selector, modelSettingsStore.knownSelectors).base}
								{@const sugSlash = sugClean.indexOf('/')}
								<Tooltip text={tooltipText}>
									<button
										type="button"
										class="suggestion-chip"
										class:active-choice={isAlreadySelected}
										disabled={!canEditRoles}
										onclick={() => handleApplyPrimarySuggestion(sug)}
									>
										<span class="sug-provider">
											<ProviderLogo provider={modelDto?.provider || (sugSlash >= 0 ? sugClean.slice(0, sugSlash) : '')} size={11} />
											<span>{modelDto?.provider || (sugSlash >= 0 ? sugClean.slice(0, sugSlash) : '')}</span>
										</span>
										<span class="sug-name">{modelDto?.name || (sugSlash >= 0 ? sugClean.slice(sugSlash + 1) : sugClean)}</span>
										{#if sug.badge}
											<span class="sug-badge" class:elo-badge={sug.badge.includes('ELO')} class:speed-badge={sug.badge.includes('tok/s')}>{sug.badge}</span>
										{/if}
									</button>
								</Tooltip>
							{/each}
						</div>
					</div>
				{/if}
			</section>

			<!-- Sezione 2: Reasoning Effort -->
			<section class="config-section">
				<div class="section-heading">
					<h3 class="section-title">{m.roles_tab_reasoning_section_title()}</h3>
					<span class="section-subtitle">
						{m.roles_tab_reasoning_section_desc()}
					</span>
				</div>

				<ReasoningSlider
					value={selectedRoleThinking}
					levels={selectedRoleThinkingLevels}
					disabled={!canEditRoles || !selectedRoleModelRaw}
					onChange={(lvl) => handleThinkingChange(selectedRole.id, lvl)}
				/>
			</section>

			<!-- Sezione 3: Catena di Fallback -->
			<section class="config-section">
				<div class="section-heading">
					<div class="section-title-row">
						<h3 class="section-title">{m.roles_tab_fallback_section_title()}</h3>
						{#if selectedRoleFallbacks.length > 0}
							<span class="badge-count">{selectedRoleFallbacks.length}</span>
						{/if}
					</div>
					<span class="section-subtitle">
						{m.ui_rolestab_intervengono_in_sequenza_ordinata_in_caso_di_8cde()}
					</span>
				</div>

				<!-- Lista Fallback -->
				<div class="fallbacks-list">
					{#each selectedRoleFallbacks as fbSelector, idx (fbSelector + idx)}
						{@const fbClean = splitModelSelector(fbSelector, modelSettingsStore.knownSelectors).base}
						{@const fbModel = getModelDto(fbClean)}
						{@const slashPos = fbClean.indexOf('/')}
						{@const fallbackDisplayName = fbModel?.name || (slashPos >= 0 ? fbClean.slice(slashPos + 1) : fbClean)}
						{@const fbFinding = modelSettingsStore.findingFor(selectedRole.id, 'fallback', idx)}
						<div
							class="fallback-row"
							class:has-finding={Boolean(fbFinding)}
							class:finding-error={fbFinding?.severity === 'error'}
							class:finding-warn={Boolean(fbFinding && fbFinding.severity !== 'error')}
						>
							<span class="fb-order">#{idx + 1}</span>
							
							<div class="fb-info">
								<div class="fb-name-line">
									{#if fbFinding}
										<Tooltip text={fbFinding.reason}>
											<span
												class="fb-finding-icon"
												class:error={fbFinding.severity === 'error'}
												class:warn={fbFinding.severity !== 'error'}
											>
												<IconWarning />
											</span>
										</Tooltip>
									{/if}
									<span class="fb-name">{fallbackDisplayName}</span>
									{#if fbModel}
										<span class="fb-provider-tag">
											<ProviderLogo provider={fbModel.provider} size={11} />
											<span>{fbModel.provider}</span>
										</span>
									{/if}
								</div>
								{#if fbFinding}
									<div
										class="fb-finding-reason-row"
										class:error={fbFinding.severity === 'error'}
										class:warn={fbFinding.severity !== 'error'}
									>
										<Tooltip text={fbFinding.reason}>
											<span class="fb-finding-text">{fbFinding.reason}</span>
										</Tooltip>
										{#if fbFinding.suggestedSelector}
											<Tooltip text={m.roles_tab_replace_fallback_with({ selector: fbFinding.suggestedSelector })}>
												<button
													type="button"
													class="btn-replace-fb"
													onclick={() => replaceFallback(selectedRole.id, idx, fbFinding.suggestedSelector!)}
												>
													{m.roles_tab_use_suggested_model({ model: fbFinding.suggestedModelName || fbFinding.suggestedSelector })}
												</button>
											</Tooltip>
										{/if}
									</div>
								{/if}
							</div>
							<div class="fb-actions">
								<Tooltip text={m.ui_rolestab_aumenta_priorita_sposta_su_ef3d()}>
									<button
										type="button"
										class="btn-fb-action"
										disabled={idx === 0}
										onclick={() => moveFallback(selectedRole.id, idx, -1)}
										aria-label={m.ui_rolestab_aumenta_priorita_sposta_su_ef3d()}
									>
										<IconArrowUp />
									</button>
								</Tooltip>
								<Tooltip text={m.ui_rolestab_riduci_priorita_sposta_giu_357a()}>
									<button
										type="button"
										class="btn-fb-action"
										disabled={idx === selectedRoleFallbacks.length - 1}
										onclick={() => moveFallback(selectedRole.id, idx, 1)}
										aria-label={m.ui_rolestab_riduci_priorita_sposta_giu_357a()}
									>
										<IconArrowDown />
									</button>
								</Tooltip>
								<Tooltip text={m.ui_rolestab_rimuovi_modello_di_riserva_cdcc()}>
									<button
										type="button"
										class="btn-fb-action delete"
										onclick={() => removeFallback(selectedRole.id, idx)}
										aria-label={m.ui_rolestab_rimuovi_modello_di_riserva_cdcc()}
									>
										<IconTrash />
									</button>
								</Tooltip>
							</div>
						</div>
					{/each}

					{#if selectedRoleFallbacks.length === 0}
						<div class="empty-fallback-warning">
							<IconWarning />
							<span>{m.ui_rolestab_nessuna_riserva_configurata_se_il_modello_primario_0d8e()}</span>
						</div>
					{/if}
				</div>

				<!-- Aggiungi Fallback -->
				<div class="add-fallback-container">
					{#if isAddingFallback}
						<div class="inline-fallback-picker">
							<ModelField
								catalog={modelSettingsStore.catalogForRole(selectedRole.id)}
								placeholder={m.models_roles_fallback_placeholder()}
								ariaLabel={m.models_roles_fallback_placeholder()}
								onSelect={(sel) => handleAddFallback(selectedRole.id, sel)}
							/>
							<button
								type="button"
								class="btn-cancel-fb"
								onclick={() => isAddingFallback = false}
							>
								{m.common_cancel()}
							</button>
						</div>
					{:else}
						<button
							type="button"
							class="btn-add-fallback"
							onclick={() => isAddingFallback = true}
						>
							{m.ui_rolestab_aggiungi_modello_di_riserva_f96b()}
						</button>
					{/if}
				</div>

				<!-- Fallback Suggestions -->
				{#if currentSuggestions && currentSuggestions.fallback.length > 0}
					<div class="suggestions-row mt-2">
						<div class="suggestions-header">
							<span class="suggestions-label">
								<IconSparkles />
								{m.roles_tab_fallback_suggestions_title()}
							</span>
						</div>
						<div class="suggestions-chips">
							{#each currentSuggestions.fallback as sug (sug.selector)}
								{@const fbModel = getModelDto(sug.selector)}
								{@const alreadyInFallback = selectedRoleFallbacks.includes(sug.selector)}
								{@const tooltipText = `${sug.reason}${sug.arenaElo ? ` • ELO: ~${sug.arenaElo}` : ''}${sug.tokensPerSec ? m.ui_rolestab_velocita_value1_tok_s_ea3b({ value1: Math.round(sug.tokensPerSec) }) : ''} (${sug.selector})`}
								{@const sugClean = splitModelSelector(sug.selector, modelSettingsStore.knownSelectors).base}
								{@const sugSlash = sugClean.indexOf('/')}
								{#if !alreadyInFallback && sug.selector !== selectedRoleModelRaw}
									<Tooltip text={tooltipText}>
										<button
											type="button"
											class="suggestion-chip"
											onclick={() => handleAddFallback(selectedRole.id, sug.selector)}
										>
											<span class="sug-provider">
												<ProviderLogo provider={fbModel?.provider || (sugSlash >= 0 ? sugClean.slice(0, sugSlash) : '')} size={11} />
												<span>{fbModel?.provider || (sugSlash >= 0 ? sugClean.slice(0, sugSlash) : '')}</span>
											</span>
											<span class="sug-name">{fbModel?.name || (sugSlash >= 0 ? sugClean.slice(sugSlash + 1) : sugClean)}</span>
											{#if sug.badge}
												<span class="sug-badge fallback-badge" class:free-badge={sug.badge.includes('Zero-Cost') || sug.isFree}>{sug.badge}</span>
											{/if}
										</button>
									</Tooltip>
								{/if}
							{/each}
						</div>
					</div>
				{/if}

				<!-- Condizione di attivazione riserve (retry.fallbackOn) -->
				<div class="fallback-on-card">
					<div class="fallback-on-copy">
						<label for="roles-fallback-on-select" class="fallback-on-label">
							{m.roles_tab_fallback_on_label()}
						</label>
						<span class="fallback-on-desc">
							{m.roles_tab_fallback_on_desc()}
						</span>
						<span class="fallback-on-active-hint">
							{#if fallbackOnMode === 'usage-limit'}
								{m.roles_tab_fallback_on_usage_limit_desc()}
							{:else if fallbackOnMode === 'except-usage-limit'}
								{m.roles_tab_fallback_on_except_usage_limit_desc()}
							{:else}
								{m.roles_tab_fallback_on_any_desc()}
							{/if}
						</span>
					</div>
					<div class="fallback-on-control">
						<select
							id="roles-fallback-on-select"
							class="ui-select"
							value={fallbackOnMode}
							onchange={(e) => handleFallbackOnChange((e.currentTarget as HTMLSelectElement).value as FallbackOnMode)}
						>
							<option value="any">{m.roles_tab_fallback_on_any()}</option>
							<option value="usage-limit">{m.roles_tab_fallback_on_usage_limit()}</option>
							<option value="except-usage-limit">{m.roles_tab_fallback_on_except_usage_limit()}</option>
						</select>
					</div>
				</div>

				<!-- Modello per singolo subagente (task.perCallModel) -->
				<SubagentModelCard />
			</section>

			<!-- Sezione 4: File di contesto aggiuntivi (contextFiles.extra) -->
			<section class="config-section">
				<div class="section-heading">
					<div class="section-title-row">
						<h3 class="section-title">{m.roles_tab_extra_context_title()}</h3>
						{#if extraContextFiles.length > 0}
							<span class="badge-count">{extraContextFiles.length}</span>
						{/if}
					</div>
					<span class="section-subtitle">
						{m.roles_tab_extra_context_desc()}
					</span>
				</div>

				<div class="fallbacks-list">
					{#each extraContextFiles as fileName, idx (fileName)}
						<div class="fallback-row">
							<span class="fb-order">#{idx + 1}</span>
							<div class="fb-info">
								<div class="fb-name-line">
									<span class="fb-name">{fileName}</span>
								</div>
							</div>
							<div class="fb-actions">
								<Tooltip text={m.roles_tab_extra_context_remove_aria({ name: fileName })}>
									<button
										type="button"
										class="btn-fb-action delete"
										onclick={() => handleRemoveExtraContextFile(idx)}
										aria-label={m.roles_tab_extra_context_remove_aria({ name: fileName })}
									>
										<IconTrash />
									</button>
								</Tooltip>
							</div>
						</div>
					{/each}

					{#if extraContextFiles.length === 0}
						<div class="empty-context-files-hint">
							<span>{m.roles_tab_extra_context_empty()}</span>
						</div>
					{/if}
				</div>

				<div class="extra-context-add-row">
					<input
						type="text"
						class="ui-input extra-context-input"
						bind:value={newExtraContextFile}
						placeholder={m.roles_tab_extra_context_placeholder()}
						aria-label={m.roles_tab_extra_context_title()}
						oninput={() => {
							if (extraContextFileError) extraContextFileError = null;
						}}
						onkeydown={(e) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								handleAddExtraContextFile();
							}
						}}
					/>
					<button
						type="button"
						class="ui-button ui-button-secondary"
						onclick={handleAddExtraContextFile}
					>
						{m.roles_tab_extra_context_add()}
					</button>
				</div>

				{#if extraContextFileError}
					<div class="extra-context-error" role="alert">
						<IconWarning />
						<span>{extraContextFileError}</span>
					</div>
				{/if}
			</section>
			{/if}
		</div>
	</main>

	<!-- Right Drawer: Ciclo Rapido Ctrl+P -->
	<CycleDrawer
		open={cycleDrawerOpen}
		returnFocus={toggleCycleBtn}
		onClose={() => cycleDrawerOpen = false}
	/>
</div>

<style>
	.master-detail-container {
		display: flex;
		height: 100%;
		min-height: 520px;
		max-height: 640px;
		overflow: hidden;
		background: var(--bg-sunken);
	}

	/* --- Sidebar Ruoli (Sinistra) --- */
	.roles-sidebar {
		width: 250px;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		border-right: 1px solid var(--line);
		background: color-mix(in srgb, var(--bg-sunken) 80%, var(--bg-base));
		overflow: hidden;
	}

	.sidebar-header {
		padding: 8px 10px;
		border-bottom: 1px solid var(--line);
	}

	.search-box {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 8px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.search-box:focus-within {
		border-color: var(--brand-ink);
	}

	.search-icon {
		color: var(--ink-faint);
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		--icon-size: 12px;
	}

	.search-input {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		font-size: var(--text-xs);
		color: var(--ink);
	}

	.search-input::placeholder {
		color: var(--ink-faint);
	}

	.btn-clear-search {
		border: none;
		background: transparent;
		color: var(--ink-faint);
		--icon-size: 12px;
		display: inline-flex;
		cursor: pointer;
		padding: 0 2px;
	}

	.roles-list {
		flex: 1;
		/* Senza min-height: 0 il flex item non si comprime sotto l'altezza del proprio contenuto */
		min-height: 0;
		overflow-y: auto;
		padding: 6px;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.role-nav-item {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 7px 8px;
		border-radius: var(--radius-md);
		border: 1px solid transparent;
		background: transparent;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
		width: 100%;
	}

	.role-nav-item:hover {
		background: var(--bg-hover);
		border-color: var(--line);
	}

	.role-nav-item.selected {
		background: color-mix(in srgb, var(--brand) 12%, var(--bg-base));
		border-color: color-mix(in srgb, var(--brand) 40%, var(--line-strong));
	}

	.role-glyph {
		width: 22px;
		height: 22px;
		flex-shrink: 0;
		display: grid;
		place-items: center;
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		margin-top: 1px;
		transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
		--icon-size: 14px;
	}

	.role-glyph.selected {
		background: var(--brand);
		color: var(--on-brand);
		border-color: var(--brand);
		font-weight: 700;
	}

	.role-nav-meta {
		min-width: 0;
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.role-nav-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
	}

	.role-nav-name {
		font-size: var(--text-meta);
		font-weight: 500;
		color: var(--ink);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.status-indicator {
		font-size: var(--text-caption);
		font-weight: 700;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		--icon-size: 12px;
	}

	.status-indicator.warning {
		color: var(--warn);
	}

	.status-indicator.error {
		color: var(--danger);
	}

	.role-nav-bottom {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
	}

	.role-nav-model {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.fallback-pill {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		padding: 0 4px;
		border-radius: var(--radius-sm);
		background: var(--bg-raised);
		color: var(--brand-ink);
		border: 1px solid var(--line);
		flex-shrink: 0;
	}

	.fallback-pill.alert {
		color: var(--warn);
		border-color: color-mix(in srgb, var(--warn) 40%, transparent);
		background: color-mix(in srgb, var(--warn) 12%, transparent);
	}

	.origin-pill {
		font-size: var(--text-caption);
		font-weight: 500;
		padding: 0 5px;
		border-radius: var(--radius-full);
		border: 1px solid var(--line);
		background: var(--bg-raised);
		color: var(--ink-muted);
		white-space: nowrap;
		flex-shrink: 0;
	}

	.role-nav-empty {
		font-size: var(--text-caption);
		color: var(--warn);
		font-style: italic;
	}

	.no-roles-found {
		padding: 16px;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		text-align: center;
	}

	.sidebar-footer {
		padding: 8px 10px;
		border-top: 1px solid var(--line);
		display: flex;
		align-items: center;
		justify-content: space-between;
		background: color-mix(in srgb, var(--bg-base) 40%, transparent);
	}

	.summary-text {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.count-badge {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		color: var(--brand-ink);
	}

	.btn-toggle-cycle {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 3px 6px;
		font-size: var(--text-caption);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}

	.cycle-btn-icon {
		display: inline-flex;
		align-items: center;
		--icon-size: 12px;
	}

	.btn-toggle-cycle:hover,
	.btn-toggle-cycle.active {
		border-color: var(--brand-ink);
		color: var(--brand-ink);
		background: color-mix(in srgb, var(--brand) 10%, var(--bg-raised));
	}

	/* --- Center Detail Panel --- */
	.role-detail-panel {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		overflow: hidden;
	}

	.detail-header {
		padding: 12px 18px;
		border-bottom: 1px solid var(--line);
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		background: color-mix(in srgb, var(--bg-base) 70%, var(--bg-sunken));
		gap: 12px;
	}

	.role-header-info {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		min-width: 0;
	}

	.role-hero-glyph {
		width: 32px;
		height: 32px;
		display: grid;
		place-items: center;
		border-radius: var(--radius-md);
		background: color-mix(in srgb, var(--brand) 15%, var(--bg-base));
		border: 1px solid color-mix(in srgb, var(--brand) 30%, transparent);
		color: var(--brand-ink);
		font-size: 16px;
		font-weight: 600;
		flex-shrink: 0;
		--icon-size: 18px;
	}

	.role-header-titles {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.role-title-line {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.role-title {
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--ink);
		margin: 0;
	}

	.role-id-pill {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		padding: 1px 6px;
		border-radius: var(--radius-sm);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		color: var(--ink-faint);
	}

	.role-description {
		font-size: var(--text-meta);
		color: var(--ink-muted);
		margin: 0;
	}

	.btn-clear-role {
		padding: 4px 8px;
		font-size: var(--text-caption);
		border-radius: var(--radius-md);
		background: transparent;
		border: 1px solid var(--line);
		color: var(--ink-muted);
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
		flex-shrink: 0;
	}

	.btn-clear-role:hover {
		color: var(--danger);
		border-color: color-mix(in srgb, var(--danger) 40%, transparent);
		background: color-mix(in srgb, var(--danger) 6%, transparent);
	}

	.detail-scroll-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 16px 20px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.config-section {
		display: flex;
		flex-direction: column;
		gap: 8px;
		max-width: 620px;
	}

	.storage-card {
		gap: 7px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
	}

	.storage-head,
	.storage-row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		min-height: 20px;
	}

	.storage-head .section-title {
		margin-right: auto;
	}

	.storage-pill {
		font-size: var(--text-caption);
		font-weight: 600;
		padding: 1px 7px;
		border-radius: var(--radius-full);
		border: 1px solid var(--line);
		background: var(--bg-raised);
		color: var(--ink);
	}

	.scope-toggle {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.storage-label {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.storage-value {
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.storage-value.muted {
		color: var(--ink-muted);
		font-family: var(--font-ui);
	}

	.storage-path {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.role-notice {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		font-size: var(--text-caption);
		line-height: 1.4;
		padding: 5px 8px;
		border-radius: var(--radius-md);
		--icon-size: 12px;
	}

	.role-notice > :global(svg) {
		flex-shrink: 0;
		margin-top: 1px;
	}

	.role-notice.warn {
		color: var(--warn);
		background: color-mix(in srgb, var(--warn) 8%, var(--bg-base));
		border: 1px solid color-mix(in srgb, var(--warn) 30%, transparent);
	}

	.role-notice.quiet {
		color: var(--ink-faint);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
	}

	.notice-copy {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.notice-copy strong {
		font-weight: 600;
		color: var(--ink);
	}

	.role-layer-hint {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		margin-top: 2px;
		--icon-size: 12px;
	}

	.role-layer-hint.shadowed {
		color: var(--warn);
	}

	.role-layer-hint.startup {
		color: var(--ink-faint);
	}

	/* Ruolo `free` gestito da Studio: la configurazione non si modifica a mano,
	   si legge il pool e si passa alla scheda dei gratuiti. */
	.free-role-panel {
		gap: 12px;
	}

	.free-role-loading {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.free-role-error {
		color: var(--danger);
		overflow-wrap: anywhere;
	}

	.free-role-pool {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 9px 11px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}

	.free-role-count {
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink);
	}

	.free-role-selectors {
		display: flex;
		flex-direction: column;
		gap: 1px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.free-role-actions {
		display: flex;
		gap: var(--space-2);
	}

	.mono {
		font-family: var(--font-mono);
	}

	.section-heading {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.section-title-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.section-title {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
		margin: 0;
	}

	.badge-count {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		padding: 0 5px;
		border-radius: var(--radius-sm);
		background: var(--brand);
		color: var(--on-brand);
		font-weight: 700;
	}

	.section-subtitle {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.primary-finding-alert {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 12px;
		border-radius: var(--radius-md);
		font-size: var(--text-meta);
		margin-bottom: 8px;
	}

	.primary-finding-alert.error {
		background: color-mix(in srgb, var(--danger) 8%, var(--bg-base));
		border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
		color: var(--danger);
	}

	.primary-finding-alert.warn {
		background: color-mix(in srgb, var(--warn) 8%, var(--bg-base));
		border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent);
		color: var(--warn);
	}

	.finding-alert-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		font-size: 13px;
		margin-top: 1px;
		--icon-size: 14px;
	}

	.finding-alert-body {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex: 1;
		min-width: 0;
		flex-wrap: wrap;
	}

	.finding-alert-reason {
		flex: 1;
		min-width: 0;
	}

	.btn-apply-primary-fix {
		padding: 3px 8px;
		background: var(--bg-base);
		border: 1px solid currentColor;
		border-radius: var(--radius-md);
		font-size: var(--text-caption);
		font-weight: 500;
		color: inherit;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
		white-space: nowrap;
	}

	.btn-apply-primary-fix:hover {
		background: var(--bg-hover);
	}

	.picker-container {
		width: 100%;
	}

	.model-meta-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 2px;
	}

	.meta-badge {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		padding: 1px 6px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--line);
		background: var(--bg-base);
		color: var(--ink-muted);
	}

	.meta-badge.provider {
		border-color: color-mix(in srgb, var(--brand) 30%, transparent);
		color: var(--brand-ink);
		background: color-mix(in srgb, var(--brand) 8%, var(--bg-base));
		text-transform: capitalize;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.suggestions-row {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 4px;
	}

	.suggestions-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.btn-refresh-sug {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		background: transparent;
		border: none;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		cursor: pointer;
		padding: 2px 4px;
		border-radius: var(--radius-md);
		transition: color var(--dur-fast) var(--ease-out);
		--icon-size: 12px;
	}

	.btn-refresh-sug:hover:not(:disabled) {
		color: var(--brand-ink);
	}

	.btn-refresh-sug.spinning :global(svg),
	.sug-spinner {
		animation: spin 1s linear infinite;
	}

	.suggestions-loading {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		padding: 4px 0;
	}

	.sug-spinner {
		width: 11px;
		height: 11px;
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--brand);
		border-radius: 50%;
		flex-shrink: 0;
	}

	.suggestions-label {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		font-weight: 600;
		--icon-size: 12px;
	}

	.suggestions-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.suggestion-chip {
		display: flex;
		align-items: center;
		gap: 5px;
		padding: 4px 8px;
		border-radius: var(--radius-md);
		border: 1px dashed var(--line-strong);
		background: var(--bg-base);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}

	.suggestion-chip:hover {
		border-color: var(--brand-ink);
		color: var(--ink);
		background: color-mix(in srgb, var(--brand) 6%, var(--bg-base));
	}

	.suggestion-chip.active-choice {
		border-style: solid;
		border-color: var(--brand-ink);
		background: color-mix(in srgb, var(--brand) 12%, var(--bg-base));
		color: var(--brand-ink);
	}

	.sug-provider {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		text-transform: capitalize;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.sug-name {
		font-family: var(--font-mono);
		font-weight: 500;
	}

	.sug-badge {
		font-size: var(--text-caption);
		padding: 1px 5px;
		border-radius: var(--radius-sm);
		background: color-mix(in srgb, var(--brand) 16%, transparent);
		color: var(--brand-ink);
		font-weight: 600;
		letter-spacing: 0.02em;
	}

	.sug-badge.elo-badge {
		background: color-mix(in srgb, var(--brand) 22%, transparent);
		border: 1px solid color-mix(in srgb, var(--brand-ink) 25%, transparent);
	}

	.sug-badge.speed-badge {
		background: color-mix(in srgb, var(--ink-muted) 14%, transparent);
		color: var(--ink);
	}

	.sug-badge.fallback-badge.free-badge {
		background: color-mix(in srgb, var(--ink-faint) 18%, transparent);
		color: var(--ink-muted);
		border: 1px dashed var(--line-strong);
	}

	/* Fallbacks */
	.fallbacks-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.fallback-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		transition: background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}

	.fallback-row.has-finding {
		border-color: color-mix(in srgb, var(--warn) 45%, var(--line));
		background: color-mix(in srgb, var(--warn) 5%, var(--bg-base));
	}

	.fallback-row.finding-error {
		border-color: color-mix(in srgb, var(--danger) 45%, var(--line));
		background: color-mix(in srgb, var(--danger) 5%, var(--bg-base));
	}

	.fb-order {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		color: var(--brand-ink);
		width: 22px;
		flex-shrink: 0;
	}

	.fb-info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.fb-name-line {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.fb-finding-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 11px;
		flex-shrink: 0;
		--icon-size: 12px;
	}

	.fb-finding-icon.error {
		color: var(--danger);
	}

	.fb-finding-icon.warn {
		color: var(--warn);
	}

	.fb-finding-reason-row {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		font-size: var(--text-caption);
	}

	.fb-finding-reason-row.error {
		color: var(--danger);
	}

	.fb-finding-reason-row.warn {
		color: var(--warn);
	}

	.fb-finding-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.btn-replace-fb {
		padding: 1px 6px;
		background: var(--bg-base);
		border: 1px solid currentColor;
		border-radius: var(--radius-md);
		font-size: var(--text-caption);
		font-weight: 500;
		color: inherit;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
		white-space: nowrap;
	}

	.btn-replace-fb:hover {
		background: var(--bg-hover);
	}

	.fb-name {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.fb-provider-tag {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		text-transform: capitalize;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.fb-actions {
		display: flex;
		align-items: center;
		gap: 2px;
	}

	.btn-fb-action {
		width: 22px;
		height: 22px;
		padding: 0;
		display: grid;
		place-items: center;
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
		--icon-size: 11px;
	}

	.btn-fb-action:hover:not(:disabled) {
		background: var(--bg-hover);
		border-color: var(--line);
		color: var(--ink);
	}

	.btn-fb-action.delete:hover:not(:disabled) {
		color: var(--danger);
		background: color-mix(in oklab, var(--danger) 10%, transparent);
		border-color: color-mix(in oklab, var(--danger) 25%, transparent);
	}

	.btn-fb-action:disabled {
		opacity: 0.25;
		cursor: not-allowed;
	}

	.empty-fallback-warning {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		background: color-mix(in srgb, var(--warn) 6%, var(--bg-base));
		border: 1px dashed color-mix(in srgb, var(--warn) 30%, transparent);
		border-radius: var(--radius-md);
		font-size: var(--text-caption);
		color: var(--warn);
		--icon-size: 14px;
	}

	.add-fallback-container {
		display: flex;
		flex-direction: column;
	}

	.btn-add-fallback {
		padding: 6px 12px;
		background: transparent;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-meta);
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
		text-align: center;
	}

	.btn-add-fallback:hover {
		border-color: var(--brand-ink);
		color: var(--brand-ink);
		background: color-mix(in srgb, var(--brand) 6%, transparent);
	}

	.inline-fallback-picker {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.btn-cancel-fb {
		align-self: flex-end;
		padding: 3px 8px;
		font-size: var(--text-caption);
		background: transparent;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink-faint);
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}

	.btn-cancel-fb:hover {
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.mt-2 {
		margin-top: 8px;
	}

	.fallback-on-card {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 12px;
		margin-top: 4px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		flex-wrap: wrap;
	}

	.fallback-on-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 200px;
		flex: 1;
	}

	.fallback-on-label {
		font-size: var(--text-meta);
		font-weight: 600;
		color: var(--ink);
	}

	.fallback-on-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.fallback-on-active-hint {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.fallback-on-control {
		flex-shrink: 0;
	}

	.empty-context-files-hint {
		padding: 8px 12px;
		background: var(--bg-base);
		border: 1px dashed var(--line);
		border-radius: var(--radius-md);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.extra-context-add-row {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.extra-context-input {
		flex: 1;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
	}

	.extra-context-error {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-caption);
		color: var(--danger);
		--icon-size: 13px;
	}
</style>
