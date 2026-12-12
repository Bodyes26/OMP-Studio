<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { automationsStore } from '#lib/automations/store.svelte.ts';
	import { t, formatDateTime } from '#lib/automations/i18n.ts';
	import { chatReveal } from '#lib/agent/motion.ts';
	import type { AutomationDefinition, AutomationState } from '#lib/automations/types.ts';
	import AutomationDetail from './AutomationDetail.svelte';
	import AutomationTitlesView from './AutomationTitlesView.svelte';
	import AutomationSettingsModal from './AutomationSettingsModal.svelte';
	import AutomationImportExportModal from './AutomationImportExportModal.svelte';
	import AutomationWizard from './AutomationWizard.svelte';
	import IconAutomation from './IconAutomation.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import {
		IconSearch,
		IconPlus,
		IconSparkles,
		IconSettings,
		IconDownload,
		IconClose,
		IconWarning,
		IconCheck,
		IconSchedule,
		IconTerminal,
		IconFileCode,
		IconFolder
	} from '#lib/icons.ts';

	interface Props {
		onClose?: () => void;
		onOpenSession?: (sessionId: string) => void;
		initialFilter?: string;
	}

	let { onClose, onOpenSession, initialFilter = '' }: Props = $props();

	let activeMainTab = $state<'personal' | 'titles'>('personal');
	let searchQuery = $state('');
	let statusFilter = $state<string>('all');
	// Il filtro vive nello store: cambiando macchina (o progetto aperto) la
	// vista deve seguirla, non restare sul percorso letto al primo disegno.
	const projectFilter = $derived<string>(automationsStore.projectFilter ?? initialFilter ?? '');

	let showSettingsModal = $state(false);
	let showIoModal = $state(false);
	let wizardStartWithAi = $state(false);

	const MAIN_TABS = ['personal', 'titles'] as const;
	type MainTab = (typeof MAIN_TABS)[number];

	// Le due viste sono schede: frecce, Home ed End spostano il fuoco e
	// cambiano vista, come il Segmented condiviso. Invio e Spazio restano
	// affidati al comportamento nativo del bottone.
	function handleMainTabKeyDown(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
		event.preventDefault();
		const index = MAIN_TABS.indexOf(activeMainTab);
		const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
		const next: MainTab =
			event.key === 'Home'
				? MAIN_TABS[0]
				: event.key === 'End'
					? MAIN_TABS[MAIN_TABS.length - 1]
					: MAIN_TABS[(index + step + MAIN_TABS.length) % MAIN_TABS.length];
		activeMainTab = next;
		document.getElementById(`automations-tab-${next}`)?.focus();
	}

	// Ensure automationsStore is initialized
	$effect(() => {
		if (!automationsStore.snapshot && !automationsStore.loading && !automationsStore.error) {
			void automationsStore.init();
		}
	});

	const snapshot = $derived(automationsStore.snapshot);
	// Le regole mostrate sono quelle della macchina del progetto (D-C3): se non
	// e' questa, la testata lo dice, altrimenti sembrerebbero le sue.
	const machineLabel = $derived(
		automationsStore.machine === LOCAL_MACHINE ? '' : machineName(automationsStore.machine)
	);
	const allDefinitions = $derived(snapshot?.definitions || []);
	const projects = $derived(snapshot?.projects || []);
	const nextRuns = $derived(snapshot?.nextRuns || {});
	const allRuns = $derived(snapshot?.runs || []);

	// Filtered definitions
	const filteredDefinitions = $derived(
		allDefinitions.filter((def) => {
			// Search query match
			if (searchQuery.trim()) {
				const q = searchQuery.toLowerCase();
				const matchesName = def.name.toLowerCase().includes(q);
				const matchesDesc = (def.description || '').toLowerCase().includes(q);
				const matchesAction =
					def.action.kind === 'command'
						? (def.action.command || '').toLowerCase().includes(q)
						: (def.action.prompt || '').toLowerCase().includes(q);
				if (!matchesName && !matchesDesc && !matchesAction) return false;
			}

			// Project filter match
			if (projectFilter) {
				const paths = def.targets.projectPaths || [];
				if (def.targets.source !== 'studio' && paths.length > 0 && !paths.includes(projectFilter)) {
					return false;
				}
			}

			// Status filter match
			if (statusFilter === 'active' && def.state !== 'enabled') return false;
			if (statusFilter === 'disabled' && def.state !== 'disabled' && def.state !== 'archived') return false;
			if (statusFilter === 'attention' && !hasAttention(def.id) && def.state !== 'suspended') return false;

			return true;
		})
	);

	// Selected definition
	let selectedId = $state<string | null>(null);
	let selectedRunId = $state<string | null>(null);

	$effect(() => {
		if (automationsStore.selectedId) {
			selectedId = automationsStore.selectedId;
		}
		if (automationsStore.selectedRunId) {
			selectedRunId = automationsStore.selectedRunId;
		}
	});

	// Select first available item if none selected and definitions exist
	$effect(() => {
		if (activeMainTab === 'personal') {
			if (!selectedId && filteredDefinitions.length > 0) {
				selectedId = filteredDefinitions[0].id;
			} else if (selectedId && !allDefinitions.some(d => d.id === selectedId) && filteredDefinitions.length > 0) {
				selectedId = filteredDefinitions[0].id;
			}
		}
	});

	const selectedDefinition = $derived(
		allDefinitions.find((d) => d.id === selectedId) || null
	);

	function handleNewManual() {
		wizardStartWithAi = false;
		automationsStore.newDraft(projectFilter || undefined);
	}

	function handleNewAi() {
		wizardStartWithAi = true;
		automationsStore.newDraft(projectFilter || undefined);
	}

	function hasAttention(defId: string): boolean {
		return allRuns.some(
			(r) =>
				r.automationId === defId &&
				(r.requiresReview ||
					r.executions.some((e) => e.state === 'needsInput') ||
					(!r.acknowledged &&
						(r.state === 'error' ||
							r.state === 'timeout' ||
							r.state === 'unknown' ||
							r.state === 'skipped' ||
							r.executions.some((e) => e.state === 'error' || e.state === 'timeout'))))
		);
	}
</script>

<div class="automations-view">
	<!-- Barra superiore della vista -->
	<header class="view-header">
		<div class="header-left">
			<IconAutomation size={22} class="header-brand-icon" />
			<div class="title-wrap">
				<div class="title-line">
					<h1 class="view-title">{t('view_title')}</h1>
					{#if projectFilter}
						<span class="project-filter-chip font-mono text-xs">
							<IconFolder />
							<span>{projectFilter.split(/[\\/]/).pop()}</span>
							<button
								type="button"
								class="clear-chip-btn"
								onclick={() => { automationsStore.projectFilter = null; }}
								aria-label={t('view_clear_project_filter')}
							>
								<IconClose />
							</button>
						</span>
					{/if}
					{#if machineLabel}
						<span class="machine-chip text-xs">{m.automations_on_machine({ machine: machineLabel })}</span>
					{/if}
				</div>
				<p class="view-subtitle text-xs">{t('view_subtitle')}</p>
			</div>
		</div>

		<div class="header-right">
			<button
				type="button"
				class="ui-button ui-button-secondary text-xs"
				onclick={() => { showIoModal = true; }}
				title={t('view_io_title')}
			>
				<IconDownload />
				<span>{t('btn_import_export')}</span>
			</button>

			<button
				type="button"
				class="ui-button ui-button-secondary text-xs"
				onclick={() => { showSettingsModal = true; }}
				title={t('view_settings_title')}
			>
				<IconSettings />
				<span>{t('btn_settings')}</span>
			</button>

			{#if onClose}
				<button
					type="button"
					class="ui-button ui-button-ghost icon-only-btn close-main-btn"
					onclick={onClose}
					aria-label={t('btn_close')}
				>
					<IconClose />
				</button>
			{/if}
		</div>
	</header>
	{#if automationsStore.error}
		<div class="store-error-banner" role="alert">
			<div class="error-msg-wrap">
				<IconWarning />
				<span>{automationsStore.error}</span>
			</div>
			<button
				type="button"
				class="ui-button ui-button-secondary text-xs"
				onclick={() => void automationsStore.refresh()}
			>
				{t('btn_retry')}
			</button>
		</div>
	{/if}
	<!-- Layout A: due colonne affiancate stabili -->
	<div class="view-layout-a">
		<!-- Colonna sinistra: Elenco e Filtri -->
		<aside class="sidebar-pane">
			<!-- Selettore gruppi principali: Le tue / Titoli AI -->
			<div class="tabs-segmented" role="tablist" aria-label={t('view_title')}>
				<button
					type="button"
					id="automations-tab-personal"
					class="seg-btn"
					class:active={activeMainTab === 'personal'}
					role="tab"
					aria-selected={activeMainTab === 'personal'}
					aria-controls="automations-panel"
					tabindex={activeMainTab === 'personal' ? 0 : -1}
					onclick={() => { activeMainTab = 'personal'; }}
					onkeydown={handleMainTabKeyDown}
				>
					<span>{t('tab_personal')}</span>
					<span class="count-badge font-mono">{allDefinitions.length}</span>
				</button>
				<button
					type="button"
					id="automations-tab-titles"
					class="seg-btn"
					class:active={activeMainTab === 'titles'}
					role="tab"
					aria-selected={activeMainTab === 'titles'}
					aria-controls="automations-panel"
					tabindex={activeMainTab === 'titles' ? 0 : -1}
					onclick={() => { activeMainTab = 'titles'; }}
					onkeydown={handleMainTabKeyDown}
				>
					<span>{t('tab_titles')}</span>
				</button>
			</div>

			{#if activeMainTab === 'personal'}
				<!-- Azioni di creazione -->
				<div class="creation-actions">
					<button
						type="button"
						class="ui-button ui-button-primary text-xs create-btn"
						onclick={handleNewManual}
					>
						<IconPlus />
						<span>{t('btn_new_manual')}</span>
					</button>

					<button
						type="button"
						class="ui-button ui-button-secondary text-xs create-ai-btn"
						onclick={handleNewAi}
						title={t('view_create_ai_title')}
					>
						<IconSparkles />
						<span>{t('btn_create_ai')}</span>
					</button>
				</div>

				<!-- Barra di ricerca -->
				<div class="search-box">
					<IconSearch />
					<input
						type="text"
						class="search-input text-xs"
						placeholder={t('search_placeholder')}
						aria-label={t('search_placeholder')}
						bind:value={searchQuery}
					/>
					{#if searchQuery}
						<button
							type="button"
							class="clear-search-btn"
							onclick={() => { searchQuery = ''; }}
							aria-label={t('view_clear_search')}
						>
							<IconClose />
						</button>
					{/if}
				</div>

				<!-- Filtri Progetto e Stato -->
				<div class="filters-row">
					<select
						class="filter-select text-xs"
						aria-label={t('filter_project_label')}
						value={projectFilter}
						onchange={(event) => { automationsStore.projectFilter = event.currentTarget.value || null; }}
					>
						<option value="">{t('filter_all_projects')}</option>
						{#each projects as proj}
							<option value={proj.path}>{proj.name || proj.path}</option>
						{/each}
					</select>

					<select class="filter-select text-xs" aria-label={t('filter_state_label')} bind:value={statusFilter}>
						<option value="all">{t('filter_all_states')}</option>
						<option value="active">{t('filter_state_active')}</option>
						<option value="attention">{t('filter_state_needs_attention')}</option>
						<option value="disabled">{t('filter_state_disabled')}</option>
					</select>
				</div>

				<!-- Lista definizioni -->
				<div class="definitions-list">
					{#if automationsStore.loading && !snapshot}
						<div class="list-loading text-xs" role="status" aria-live="polite">
							<StatusMark status="running" active={true} />
							<span class="text-shimmer">{t('occ_output_loading')}</span>
						</div>
					{:else if filteredDefinitions.length === 0}
						<div class="empty-list-notice text-xs">
							<p class="empty-title font-medium">{t('empty_title')}</p>
							<p class="empty-desc">{t('empty_desc')}</p>
						</div>
					{:else}
						{#each filteredDefinitions as def (def.id)}
							{@const needsAttention = hasAttention(def.id)}
							{@const nextRun = nextRuns[def.id]}
							<button
								type="button"
								class="def-list-item"
								class:selected={selectedId === def.id}
								class:has-attention={needsAttention}
								aria-current={selectedId === def.id ? 'true' : undefined}
								in:chatReveal
								onclick={() => { selectedId = def.id; selectedRunId = null; automationsStore.selectedId = def.id; automationsStore.selectedRunId = null; }}
							>
								<div class="item-top">
									<span class="item-state-dot state-{def.state}"></span>
									<span class="item-name font-medium">{def.name || t('automation_untitled')}</span>
									{#if needsAttention}
										<span class="attention-badge" title={t('view_needs_attention_title')}>
											<IconWarning />
										</span>
									{/if}
								</div>

								<div class="item-sub text-xs">
									<span class="action-kind-label">
										{#if def.action.kind === 'prompt'}
											{t('view_action_kind_prompt')}
										{:else}
											{t('detail_command_with_mode', { mode: def.action.mode })}
										{/if}
									</span>
									<span class="bullet">·</span>
									<span class="targets-summary font-mono">
										{def.targets.source === 'studio' ? 'Studio' : def.targets.projectPaths?.length ? t('view_targets_count', { count: def.targets.projectPaths.length }) : t('view_targets_all')}
									</span>
								</div>

								{#if nextRun}
									<div class="item-next-run text-xs font-mono">
										<IconSchedule />
										<span>{formatDateTime(nextRun)}</span>
									</div>
								{/if}
							</button>
						{/each}
					{/if}
				</div>
			{:else}
				<!-- Sidebar Titoli AI: riepilogo rapido -->
				<div class="titles-sidebar-summary">
					<div class="summary-card text-xs">
						<span class="font-semibold">{t('view_titles_summary_title')}</span>
						<p class="text-muted" style="margin: 4px 0 0;">
							{t('view_titles_summary_desc')}
						</p>
					</div>
				</div>
			{/if}
		</aside>

		<!-- Colonna destra: Dettaglio / Contenuto principale -->
		<div class="content-pane" id="automations-panel" role="tabpanel" aria-labelledby={`automations-tab-${activeMainTab}`}>
			{#if automationsStore.loading && !snapshot}
				<div class="loading-state" role="status" aria-live="polite">
					<StatusMark status="running" active={true} />
					<span class="text-shimmer">{t('occ_output_loading')}</span>
				</div>
			{:else if activeMainTab === 'titles'}
				<div class="content-swap rv-blur">
					<AutomationTitlesView />
				</div>
			{:else if selectedDefinition}
				<div class="content-swap rv-blur">
					<AutomationDetail
						definition={selectedDefinition}
						{selectedRunId}
						onSelectRun={(runId) => { selectedRunId = runId; automationsStore.selectedRunId = runId; }}
						{onOpenSession}
					/>
				</div>
			{:else}
				<!-- Stato vuoto selezione -->
				<div class="empty-selection-view">
					<IconAutomation size={48} class="empty-icon" />
					<h3 class="empty-heading">{t('view_empty_heading')}</h3>
					<p class="empty-paragraph text-xs">
						{t('view_empty_desc')}
					</p>
					<div class="empty-actions">
						<button
							type="button"
							class="ui-button ui-button-primary text-xs"
							onclick={handleNewManual}
						>
							<IconPlus />
							<span>{t('btn_new_manual')}</span>
						</button>
						<button
							type="button"
							class="ui-button ui-button-secondary text-xs"
							onclick={handleNewAi}
						>
							<IconSparkles />
							<span>{t('btn_create_ai')}</span>
						</button>
					</div>
				</div>
			{/if}
		</div>
	</div>

	<!-- Modali ed Editor Wizard -->
	{#if automationsStore.editingDraft}
		<AutomationWizard
			draft={automationsStore.editingDraft}
			startWithAi={wizardStartWithAi}
			onclose={() => { automationsStore.editingDraft = null; }}
		/>
	{/if}

	{#if showSettingsModal}
		<AutomationSettingsModal
			open={showSettingsModal}
			onClose={() => { showSettingsModal = false; }}
		/>
	{/if}

	{#if showIoModal}
		<AutomationImportExportModal
			open={showIoModal}
			onClose={() => { showIoModal = false; }}
		/>
	{/if}
</div>

<style>
	.automations-view {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		min-width: 1024px;
		min-height: 640px;
		background: var(--bg-base);
		color: var(--ink);
		box-sizing: border-box;
		overflow: hidden;
	}

	.view-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 20px;
		background: var(--bg-raised);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
	}

	.store-error-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 8px 16px;
		background: color-mix(in srgb, var(--danger) 15%, transparent);
		color: var(--danger);
		border-bottom: 1px solid color-mix(in srgb, var(--danger) 30%, transparent);
		font-size: var(--text-label);
	}

	.error-msg-wrap {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.header-left {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.header-brand-icon {
		color: var(--brand-ink);
	}

	.title-wrap {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.title-line {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.view-title {
		font-size: var(--text-title);
		font-weight: 600;
		margin: 0;
		color: var(--ink);
	}

	.project-filter-chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border-radius: var(--radius-full);
		background: color-mix(in srgb, var(--brand) 16%, transparent);
		color: var(--brand-ink);
		border: 1px solid color-mix(in srgb, var(--brand) 30%, transparent);
	}

	.machine-chip {
		display: inline-flex;
		align-items: center;
		padding: 2px 8px;
		border-radius: var(--radius-full);
		background: var(--bg-sunken);
		color: var(--ink-muted);
		border: 1px solid var(--line);
		white-space: nowrap;
	}

	.clear-chip-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: transparent;
		border: none;
		color: inherit;
		cursor: pointer;
		padding: 0;
		margin-left: 2px;
	}

	.view-subtitle {
		margin: 0;
		color: var(--ink-muted);
	}

	.header-right {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	/* L'altezza viene dal flex del guscio, non da una sottrazione cablata:
	   con il banner d'errore aperto la testata cresce e le colonne devono
	   restringersi invece di uscire dal fondo. */
	.view-layout-a {
		display: flex;
		flex: 1;
		min-height: 0;
		overflow: hidden;
	}

	.sidebar-pane {
		width: 320px;
		min-width: 280px;
		max-width: 380px;
		display: flex;
		flex-direction: column;
		background: var(--bg-raised);
		border-right: 1px solid var(--line);
		padding: 14px;
		gap: 10px;
		overflow-y: auto;
		flex-shrink: 0;
	}

	.tabs-segmented {
		display: flex;
		padding: 3px;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
	}

	.seg-btn {
		flex: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 6px 10px;
		border-radius: var(--radius-sm);
		background: transparent;
		border: none;
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink-muted);
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.seg-btn:hover {
		color: var(--ink);
	}

	/* Attivo neutro, come il Segmented condiviso: fondo --bg-active e nessuna
	   ombra: una scheda non galleggia. */
	.seg-btn.active {
		background: var(--bg-active);
		color: var(--ink);
	}

	.count-badge {
		font-size: var(--text-caption);
		padding: 1px 5px;
		border-radius: var(--radius-full);
		background: var(--bg-sunken);
	}

	.creation-actions {
		display: flex;
		gap: 8px;
	}

	.create-btn,
	.create-ai-btn {
		flex: 1;
		justify-content: center;
	}

	.search-box {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		background: var(--bg-sunken);
		border-radius: var(--radius-md);
		border: 1px solid var(--line);
		color: var(--ink-muted);
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.search-box:focus-within {
		border-color: var(--brand);
		box-shadow: inset 0 0 0 1px var(--brand);
	}

	/* Il campo vive dentro l'involucro: il fuoco lo dichiara l'involucro con
	   bordo e anello brand, cosi' il ring non viene tagliato dal bordo tondo. */
	.search-input {
		flex: 1;
		background: transparent;
		border: none;
		outline: none;
		color: var(--ink);
	}

	.clear-search-btn {
		background: transparent;
		border: none;
		color: var(--ink-muted);
		cursor: pointer;
		padding: 0;
	}

	.filters-row {
		display: flex;
		gap: 8px;
	}

	.filter-select {
		flex: 1;
		padding: 5px 8px;
		background: var(--bg-sunken);
		border-radius: var(--radius-sm);
		border: 1px solid var(--line);
		color: var(--ink);
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.filter-select:hover {
		border-color: var(--line-strong);
	}

	.filter-select:focus-visible {
		border-color: var(--brand);
	}

	.definitions-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
		overflow-y: auto;
		flex: 1;
	}

	.empty-list-notice {
		padding: 24px 12px;
		text-align: center;
		color: var(--ink-muted);
	}

	.list-loading {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 4px;
		color: var(--ink-muted);
	}

	.loading-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		height: 100%;
		min-height: 240px;
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	/* Cambio di sezione: dissolvenza di 150 ms su opacita' e sfocatura, la
	   stessa grammatica dei menu. Lo stato finale e' quello naturale. */
	.content-swap {
		min-height: 100%;
		--dur: var(--dur-menu);
		--blur: 3px;
	}

	.empty-title {
		margin: 0 0 4px;
		color: var(--ink);
	}

	.empty-desc {
		margin: 0;
		line-height: 1.4;
	}

	.def-list-item {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 10px 12px;
		border-radius: var(--radius-md);
		background: var(--bg-base);
		border: 1px solid var(--line);
		text-align: left;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.def-list-item:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
	}

	.def-list-item.selected {
		border-color: var(--brand);
		background: color-mix(in srgb, var(--brand) 10%, var(--bg-base));
	}

	/* L'attenzione la dice il badge con l'icona, non una striscia laterale:
	   il bordo resta da 1 px e prende solo una tinta del semantico. */
	.def-list-item.has-attention {
		border-color: color-mix(in srgb, var(--warn) 40%, var(--line));
	}

	.item-top {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.item-state-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		flex-shrink: 0;
	}

	.item-state-dot.state-enabled { background: var(--success); }
	.item-state-dot.state-disabled { background: var(--ink-faint); }
	.item-state-dot.state-suspended { background: var(--warn); }
	.item-state-dot.state-draft { background: var(--brand-ink); }
	.item-state-dot.state-archived { background: var(--ink-faint); }

	.item-name {
		font-size: var(--text-body);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
	}

	.attention-badge {
		color: var(--warn);
		display: inline-flex;
	}

	.item-sub {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--ink-muted);
	}

	.action-kind-label {
		color: var(--ink-muted);
	}

	.targets-summary {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.item-next-run {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}

	.bullet {
		opacity: 0.5;
	}

	.titles-sidebar-summary {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.summary-card {
		padding: 12px;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		line-height: 1.4;
	}

	.content-pane {
		flex: 1;
		height: 100%;
		overflow-y: auto;
		background: var(--bg-base);
	}

	.empty-selection-view {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		height: 100%;
		padding: 40px 20px;
		text-align: center;
	}

	.empty-icon {
		color: var(--ink-faint);
		margin-bottom: 16px;
	}

	.empty-heading {
		font-size: var(--text-prose-h2);
		font-weight: 600;
		color: var(--ink);
		margin: 0 0 8px;
	}

	.empty-paragraph {
		max-width: 440px;
		color: var(--ink-muted);
		margin: 0 0 20px;
		line-height: 1.5;
	}

	.empty-actions {
		display: flex;
		gap: 10px;
	}
</style>
