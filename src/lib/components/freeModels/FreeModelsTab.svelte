<!--
  Scheda «Modelli gratuiti» delle Impostazioni (FREE-032).

  Un solo posto per il ruolo `free`: interruttore, conflitti con le modifiche a
  mano, provider, pool ordinato con lo stato di ogni modello, subagenti,
  automazioni e progetti esclusi. Ogni modifica viene salvata subito: non c'e'
  una bozza da confermare, perche' il backend riscrive `config.yml` a ogni
  cambiamento e omp lo ricarica a caldo.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import type { FreeModelRow, ProviderView } from '#lib/freeModels/types.ts';
	import { projectStore, pathKey } from '#lib/stores/projects.svelte.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import {
		IconGift,
		IconRefresh,
		IconTrash,
		IconWarning
	} from '#lib/icons.ts';
	import FreePoolRow from './FreePoolRow.svelte';
	import FreeProvidersList from './FreeProvidersList.svelte';
	import { formatDateTime, formatDay, statusPosition } from './status.ts';
	import {
		addExcludedProject,
		mutateSettings,
		queueFreeAction,
		removeExcludedProject,
		setSubagent,
		toggleExcludedModel,
		togglePinned
	} from './actions.ts';

	onMount(() => {
		void freeModelsStore.load();
	});

	const view = $derived(freeModelsStore.view);
	const settings = $derived(view?.settings ?? null);
	const busy = $derived(freeModelsStore.busy || (view?.refreshing ?? false));

	let selectedProjectId = $state('');
	let projectToEnable = $state<{ ompId: string; label: string } | null>(null);
	// `free_models_refresh` restituisce la vista solo a ciclo finito: il segnale
	// `refreshing` del backend non arriva a interfaccia, quindi lo tiene il
	// comando in corso.
	let refreshingAction = $state(false);

	const poolRows = $derived(
		(view?.models ?? [])
			.filter((row) => statusPosition(row.status) !== null)
			.sort((a, b) => (statusPosition(a.status) ?? 0) - (statusPosition(b.status) ?? 0))
	);

	const OUT_ORDER: Record<string, number> = {
		untested: 0,
		reserve: 1,
		needsFreeAccount: 2,
		trialBills: 3,
		failed: 4,
		ineligible: 5,
		preempted: 6,
		providerDisabled: 7,
		userExcluded: 8,
		denied: 9,
		removed: 10
	};

	const outRows = $derived(
		(view?.models ?? [])
			.filter((row) => statusPosition(row.status) === null)
			.sort((a, b) => {
				const rank = (OUT_ORDER[a.status.kind] ?? 50) - (OUT_ORDER[b.status.kind] ?? 50);
				return rank || a.name.localeCompare(b.name);
			})
	);

	const providerById = $derived(
		new Map((view?.providers ?? []).map((provider) => [provider.id, provider]))
	);

	const projectsByKey = $derived(
		new Map(
			projectStore.projects
				.filter((project) => project.canonicalProjectPath)
				.map((project) => [pathKey(project.canonicalProjectPath!), project])
		)
	);

	const excludedSet = $derived(new Set((settings?.excludedProjects ?? []).map((path) => pathKey(path))));

	const projectCandidates = $derived(
		projectStore.projects
			// L'esclusione vale per i percorsi di questa macchina: un progetto che
			// gira su un'altra copia non porta qui il suo percorso locale.
			.filter((project) => project.canonicalProjectPath && !project.external && !project.machineId)
			.filter((project) => !excludedSet.has(pathKey(project.canonicalProjectPath!)))
			.sort((a, b) => (a.label || a.name).localeCompare(b.label || b.name, undefined, { sensitivity: 'base' }))
	);

	const sourceErrors = $derived((view?.sources ?? []).filter((source) => source.error));

	const disabledProviders = $derived(
		(view?.providers ?? []).filter(
			(provider) => provider.disabled && provider.modelsFound > 0 && providerOmpId(provider)
		)
	);

	function providerOmpId(provider: ProviderView): string | null {
		return provider.connectedOmpId ?? provider.omp.builtinId ?? provider.omp.custom?.id ?? null;
	}

	function providerLabel(row: FreeModelRow): string {
		const provider = row.catalogProvider ? providerById.get(row.catalogProvider) : undefined;
		return provider?.label ?? row.provider;
	}

	function privacyFor(row: FreeModelRow): string | null {
		const provider = row.catalogProvider ? providerById.get(row.catalogProvider) : undefined;
		return provider?.privacyUrl ?? provider?.privacy.settingUrl ?? null;
	}

	function projectName(path: string): string | null {
		return projectsByKey.get(pathKey(path))?.label || projectsByKey.get(pathKey(path))?.name || null;
	}

	function projectLabel(path: string): string {
		const named = projectName(path);
		if (named) return named;
		const parts = path.split(/[\\/]/).filter(Boolean);
		return parts.slice(-2).join('/') || path;
	}

	function setEnabled(enabled: boolean) {
		void mutateSettings(() => ({ enabled }));
	}

	function setBackground(background: boolean) {
		void mutateSettings(() => ({ background }));
	}

	function setFreeAgent(freeAgent: boolean) {
		void mutateSettings(() => ({ freeAgent }));
	}

	function addProject() {
		const project = projectCandidates.find((candidate) => candidate.id === selectedProjectId);
		if (!project?.canonicalProjectPath) return;
		selectedProjectId = '';
		void addExcludedProject(project.canonicalProjectPath);
	}

	async function refresh(force = false) {
		if (refreshingAction) return;
		refreshingAction = true;
		try {
			await queueFreeAction(() => freeModelsStore.refresh(force));
		} finally {
			refreshingAction = false;
		}
	}

	function probe(selector: string) {
		void queueFreeAction(() => freeModelsStore.probe(selector));
	}

	function resolveConflict(overwrite: boolean) {
		void queueFreeAction(() => freeModelsStore.resolveConflict(overwrite));
	}

	function askEnableProvider(provider: ProviderView) {
		const ompId = providerOmpId(provider);
		if (!ompId) return;
		projectToEnable = { ompId, label: provider.label };
	}

	async function confirmEnableProvider() {
		if (!projectToEnable) return;
		const target = projectToEnable;
		projectToEnable = null;
		await queueFreeAction(() => freeModelsStore.enableProvider(target.ompId));
	}

	const tinySummary = $derived(
		(view?.config?.tiny.length ?? 0) > 0 ? view!.config!.tiny.join(', ') : 'tiny'
	);
</script>

<div class="free-tab">
	<header class="free-header">
		<div class="header-glyph" aria-hidden="true"><IconGift /></div>
		<div class="header-copy">
			<h2 class="free-title">{m.free_tab_title()}</h2>
			<p class="free-subtitle">{m.free_tab_subtitle()}</p>
		</div>
		{#if settings}
			<div class="master-switch">
				<span id="free-master-label" class="master-label">{m.free_role_switch_label()}</span>
				<Switch
					checked={settings.enabled}
					disabled={!view || Boolean(view.conflict?.length)}
					ariaLabelledBy="free-master-label"
					onChange={setEnabled}
				/>
			</div>
		{/if}
	</header>

	{#if freeModelsStore.error}
		<AlertBanner
			variant="error"
			title={m.free_refresh_error_title()}
			message={freeModelsStore.error}
			actions={[
				{ label: m.free_footer_refresh(), onClick: () => refresh(), variant: 'secondary', disabled: busy }
			]}
		/>
	{/if}

	{#if view && settings}
		{#if !settings.enabled}
			<p class="inactive-note">{m.free_inactive_note()}</p>
		{/if}

		{#if view.conflict && view.conflict.length > 0}
			{@const conflicts = view.conflict}
			<AlertBanner
				variant="warning"
				title={m.free_conflict_title()}
				message={m.free_conflict_desc()}
				actions={[
					{
						label: m.free_conflict_keep(),
						onClick: () => resolveConflict(false),
						variant: 'secondary',
						disabled: busy
					},
					{
						label: m.free_conflict_overwrite(),
						onClick: () => resolveConflict(true),
						variant: 'primary',
						disabled: busy
					}
				]}
			>
				<ul class="conflict-list">
					{#each conflicts as item (item.key)}
						<li class="conflict-item">
							<span class="conflict-key mono">{item.key}</span>
							<span class="conflict-values">
								<span>{m.free_conflict_expected({ value: item.expected ?? m.free_conflict_missing() })}</span>
								<span>{m.free_conflict_found({ value: item.found ?? m.free_conflict_missing() })}</span>
							</span>
						</li>
					{/each}
				</ul>
			</AlertBanner>
		{/if}

		{#if view.configError}
			<AlertBanner
				variant="error"
				title={m.free_config_error_title()}
				message={view.configError}
			/>
		{/if}

		{#if view.config?.fallbackOn === 'usage-limit'}
			<AlertBanner
				variant="warning"
				title={m.free_fallback_on_title()}
				message={m.free_fallback_on_desc({ mode: view.config.fallbackOn })}
			/>
		{/if}

		{#if disabledProviders.length > 0}
			<AlertBanner
				variant="warning"
				title={m.free_disabled_providers_title()}
				message={m.free_disabled_providers_desc()}
			>
				<ul class="disabled-list">
					{#each disabledProviders as provider (provider.id)}
						<li class="disabled-item">
							<span>{provider.label}</span>
							<button
								type="button"
								class="ui-button ui-button-secondary ui-button-sm"
								disabled={busy}
								onclick={() => askEnableProvider(provider)}
							>
								{m.free_disabled_providers_enable()}
							</button>
						</li>
					{/each}
				</ul>
			</AlertBanner>
		{/if}

		{#if settings.enabled && !view.managed}
			<AlertBanner variant="info" title={m.free_not_managed_title()} message={m.free_not_managed_note()} />
		{/if}

		<!-- Pool -->
		<section class="free-section">
			<div class="section-heading">
				<div class="title-row">
					<h3 class="section-title">{m.free_pool_title()}</h3>
					<span class="ui-count">{settings.enabled ? view.pool.length : poolRows.length}</span>
				</div>
				<p class="section-desc">{m.free_pool_desc()}</p>
			</div>

			{#if !settings.enabled && view.models.length > 0}
				<p class="preview-note">{m.free_pool_preview_note()}</p>
			{/if}

			{#if settings.enabled && view.pool.length === 0}
				<AlertBanner
					variant="info"
					title={m.free_pool_empty_title()}
					message={m.free_pool_empty_desc()}
					actions={[
						{
							label: m.free_pool_empty_action(),
							onClick: () => refresh(),
							variant: 'primary',
							disabled: busy
						}
					]}
				/>
			{:else if poolRows.length > 0}
				<div class="pool-list">
					{#each poolRows as row (row.selector)}
						<FreePoolRow
							{row}
							providerLabel={providerLabel(row)}
							privacyUrl={privacyFor(row)}
							{busy}
							onPin={(selector) => void togglePinned(selector)}
							onExclude={(selector) => void toggleExcludedModel(selector)}
							onRetry={probe}
						/>
					{/each}
				</div>
			{:else if view.models.length === 0}
				<p class="empty-note">{m.free_pool_no_models()}</p>
			{/if}

			{#if outRows.length > 0}
				<details class="out-group">
					<summary class="out-summary">
						<span>{m.free_pool_out_title()}</span>
						<span class="ui-count">{outRows.length}</span>
					</summary>
					<p class="out-desc">{m.free_pool_out_desc()}</p>
					<div class="pool-list out-list">
						{#each outRows as row (row.selector)}
							<FreePoolRow
								{row}
								providerLabel={providerLabel(row)}
								privacyUrl={privacyFor(row)}
								{busy}
								onPin={(selector) => void togglePinned(selector)}
								onExclude={(selector) => void toggleExcludedModel(selector)}
								onRetry={probe}
							/>
						{/each}
					</div>
				</details>
			{/if}
		</section>

		<!-- Provider -->
		<section class="free-section">
			<FreeProvidersList mode="settings" />
		</section>

		<!-- Subagenti -->
		<section class="free-section">
			<div class="section-heading">
				<h3 class="section-title">{m.free_subagents_title()}</h3>
				<p class="section-desc">{m.free_subagents_desc()}</p>
			</div>

			<div class="control-card">
				<div class="control-row">
					<div class="control-copy">
						<label class="control-label" for="free-agent-switch">
							{m.free_subagents_free_agent()}
						</label>
						<span class="control-desc">{m.free_subagents_free_agent_desc()}</span>
					</div>
					<Switch
						id="free-agent-switch"
						checked={settings.freeAgent}
						onChange={setFreeAgent}
					/>
				</div>
			</div>

			{#if view.agents.length > 0}
				<div class="control-card">
					<span class="control-card-title">{m.free_subagents_overrides()}</span>
					<span class="control-desc">{m.free_subagents_overrides_desc()}</span>
					<div class="agent-list">
						{#each view.agents as agent (agent.name)}
							<div class="agent-row">
								<span class="agent-name">
									{agent.name}
									<span class="agent-kind">{agent.bundled ? m.free_subagents_bundled() : m.free_subagents_custom()}</span>
								</span>
								<Switch
									checked={settings.subagentOverrides.includes(agent.name)}
									ariaLabel={m.free_subagents_override_aria({ agent: agent.name })}
									onChange={(checked) => void setSubagent(agent.name, checked)}
								/>
							</div>
						{/each}
					</div>
					{#if view.config && view.config.perCallModel !== 'off'}
						<p class="note-line" role="note">
							<IconWarning />
							<span>{m.free_subagents_per_call_note({ mode: view.config.perCallModel })}</span>
						</p>
					{/if}
				</div>
			{:else}
				<p class="empty-note">{m.free_agents_empty()}</p>
			{/if}
		</section>

		<!-- Automazioni e lavori in background -->
		<section class="free-section">
			<div class="section-heading">
				<h3 class="section-title">{m.free_background_title()}</h3>
				<p class="section-desc">{m.free_background_desc({ tiny: tinySummary })}</p>
			</div>
			<div class="control-card">
				<div class="control-row">
					<div class="control-copy">
						<label class="control-label" for="free-background-switch">
							{m.free_background_label()}
						</label>
						<span class="control-desc">{m.free_background_hint()}</span>
					</div>
					<Switch
						id="free-background-switch"
						checked={settings.background}
						onChange={setBackground}
					/>
				</div>
				{#if settings.background && view.config?.tinyInPool}
					<p class="note-line" role="note">
						<IconWarning />
						<span>{m.free_tiny_overlap_note()}</span>
					</p>
				{/if}
				{#if settings.background && view.pool.length === 0}
					<p class="note-line" role="note">
						<IconWarning />
						<span>{m.free_background_empty_note()}</span>
					</p>
				{/if}
			</div>
		</section>

		<!-- Progetti esclusi -->
		<section class="free-section">
			<div class="section-heading">
				<h3 class="section-title">{m.free_projects_title()}</h3>
				<p class="section-desc">{m.free_projects_desc()}</p>
			</div>

			<div class="control-card">
				{#if settings.excludedProjects.length === 0}
					<p class="empty-note">{m.free_projects_empty()}</p>
				{:else}
					<ul class="project-list">
						{#each settings.excludedProjects as path (path)}
							<li class="project-row">
								<div class="project-copy">
									<span class="project-name">{projectLabel(path)}</span>
									<span class="project-path mono" title={path}>{path}</span>
								</div>
								<Tooltip text={m.free_projects_remove()}>
									<button
										type="button"
										class="row-action"
										disabled={busy}
										onclick={() => void removeExcludedProject(path)}
										aria-label={m.free_projects_remove()}
									>
										<IconTrash />
									</button>
								</Tooltip>
							</li>
						{/each}
					</ul>
				{/if}

				<div class="project-add">
					<label class="add-label" for="free-project-select">{m.free_projects_add_label()}</label>
					<div class="add-controls">
						<select
							id="free-project-select"
							class="ui-select"
							bind:value={selectedProjectId}
							disabled={projectCandidates.length === 0}
						>
							<option value="">{m.free_projects_select_placeholder()}</option>
							{#each projectCandidates as project (project.id)}
								<option value={project.id}>{project.label || project.name}</option>
							{/each}
						</select>
						<button
							type="button"
							class="ui-button ui-button-secondary ui-button-sm"
							disabled={!selectedProjectId || busy}
							onclick={addProject}
						>
							{m.free_projects_add()}
						</button>
					</div>
					{#if projectCandidates.length === 0}
						<span class="control-desc">{m.free_projects_no_candidates()}</span>
					{/if}
				</div>
			</div>
		</section>

		<!-- Piede: fonti, data del catalogo, aggiornamenti -->
		<footer class="free-footer">
			<div class="footer-meta">
				<span>
					{m.free_footer_last_refresh({
						when: view.refreshedAt ? formatDateTime(view.refreshedAt) : m.free_footer_never()
					})}
				</span>
				<span>{m.free_footer_catalog({ date: formatDay(view.catalogGeneratedAt) })}</span>
				{#if view.catalogError}
					<span class="footer-warning" title={view.catalogError}>{m.free_footer_catalog_error()}</span>
				{/if}
				{#each sourceErrors.slice(0, 3) as source, index (source.source + index)}
					<span class="footer-warning">
						{m.free_footer_source_error({ source: source.source, error: source.error ?? '' })}
					</span>
				{/each}
			</div>
			<div class="footer-actions">
				{#if view.refreshing || refreshingAction}
					<span class="refresh-state">
						<StatusMark status="running" />
						<span>{m.free_footer_refreshing()}</span>
					</span>
				{/if}
				<Tooltip text={m.free_footer_refresh_tooltip()}>
					<button
						type="button"
						class="ui-button ui-button-secondary"
						disabled={busy}
						onclick={() => refresh(false)}
					>
						<IconRefresh />
						<span>{m.free_footer_refresh()}</span>
					</button>
				</Tooltip>
				<Tooltip text={m.free_footer_retry_all_tooltip()}>
					<button
						type="button"
						class="ui-button ui-button-ghost"
						disabled={busy || (view.pool.length === 0 && view.models.length === 0)}
						onclick={() => refresh(true)}
					>
						{m.free_footer_retry_all()}
					</button>
				</Tooltip>
			</div>
		</footer>
	{/if}

	{#if !view && !freeModelsStore.error}
		<div class="loading-state">
			<StatusMark status="running" />
			<span>{m.free_loading()}</span>
		</div>
	{/if}
</div>

<ConfirmDialog
	open={projectToEnable !== null}
	title={projectToEnable ? m.free_disabled_providers_confirm_title({ provider: projectToEnable.label }) : ''}
	message={m.free_disabled_providers_confirm_message()}
	confirmLabel={m.free_disabled_providers_enable()}
	cancelLabel={m.common_cancel()}
	onConfirm={() => void confirmEnableProvider()}
	onCancel={() => (projectToEnable = null)}
/>

<style>
	.free-tab {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 16px 20px 20px;
		max-width: 900px;
	}

	.free-header {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--line);
	}

	.header-glyph {
		display: grid;
		place-items: center;
		flex: none;
		width: 30px;
		height: 30px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink-muted);
		--icon-size: 16px;
	}

	.header-copy {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.free-title {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--ink);
	}

	.free-subtitle {
		margin: 0;
		max-width: 60ch;
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.master-switch {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: none;
		padding-top: 2px;
	}

	.master-label {
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink);
	}

	.free-section {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.section-heading {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.title-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.section-title {
		margin: 0;
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.section-desc {
		margin: 0;
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.preview-note,
	.inactive-note {
		margin: 0;
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-faint);
	}

	.pool-list {
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
		overflow: hidden;
	}

	.pool-list.out-list {
		border-radius: 0 0 var(--radius-md) var(--radius-md);
		border-top: 0;
	}

	.out-group {
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
	}

	.out-summary {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 7px 10px;
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink-muted);
		cursor: pointer;
		user-select: none;
	}

	.out-desc {
		margin: 0;
		padding: 0 10px 7px;
		font-size: var(--text-caption);
		line-height: 1.4;
		color: var(--ink-faint);
	}

	.control-card {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}

	.control-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.control-copy {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.control-label {
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink);
	}

	.control-desc {
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.control-card-title {
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink);
	}

	.agent-list {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 2px 12px;
	}

	.agent-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: 3px 0;
	}

	.agent-name {
		display: inline-flex;
		align-items: baseline;
		gap: 5px;
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.agent-kind {
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.note-line {
		display: flex;
		align-items: flex-start;
		gap: 5px;
		margin: 0;
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-muted);
		--icon-size: 12px;
	}

	.note-line :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--warn-dim);
	}

	.project-list {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.project-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: 4px 0;
	}

	.project-copy {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.project-name {
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.project-path {
		font-size: var(--text-meta);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 12px;
	}

	.row-action:hover:not(:disabled) {
		border-color: var(--line);
		background: var(--bg-base);
		color: var(--danger);
	}

	.row-action:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.project-add {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding-top: 8px;
		border-top: 1px solid var(--line);
	}

	.add-label {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.add-controls {
		display: flex;
		gap: var(--space-2);
	}

	.add-controls .ui-select {
		flex: 1;
		min-width: 0;
	}

	.free-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}

	.footer-meta {
		display: flex;
		flex-direction: column;
		gap: 1px;
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.footer-warning {
		color: var(--warn-dim);
	}

	.footer-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.refresh-state {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.conflict-list {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
	}

	.conflict-item {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 3px 8px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.conflict-key {
		color: var(--ink);
	}

	.conflict-values {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 3px 8px;
		overflow-wrap: anywhere;
	}

	.disabled-list {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
	}

	.disabled-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.empty-note {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.loading-state {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 120px;
		font-size: var(--text-label);
		color: var(--ink-muted);
	}

	.mono {
		font-family: var(--font-mono);
	}
</style>
