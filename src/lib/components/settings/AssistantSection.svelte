<script lang="ts">
	/**
	 * Sezione Impostazioni: Assistente del composer (CMP-008/051/056/057).
	 *
	 * Configurazione dedicata: modello unico oppure, in modalita' avanzata,
	 * classificatore e riscrittore separati, ciascuno con ripiego e
	 * ragionamento dove supportato. Le statistiche dell'assistente restano
	 * separate da quelle dell'agente principale e registrano solo dati reali.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { localIntelligence } from '#lib/stores/localIntelligence.svelte.ts';
	import {
		assistantSettings,
		REWRITE_MODES,
		type AssistantLevel,
		type AssistantModelMode,
		type AssistantRewriteMode,
		type AssistantUsageBucket
	} from '#lib/stores/composerAssistant.svelte.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import AssistantModelPicker from './AssistantModelPicker.svelte';
	import TaskPreparationSettings from './TaskPreparationSettings.svelte';

	$effect(() => {
		void modelSettingsStore.ensureLoaded();
		void assistantSettings.init();
	});

	const catalog = $derived(modelSettingsStore.assignableCatalog);
	const config = $derived(assistantSettings.config);

	const MODE_OPTIONS = $derived([
		{ value: 'shared' as AssistantModelMode, label: m.settings_assistant_mode_shared() },
		{ value: 'advanced' as AssistantModelMode, label: m.settings_assistant_mode_advanced() }
	]);

	const REWRITE_OPTIONS = $derived.by((): { value: AssistantRewriteMode; label: string }[] =>
		REWRITE_MODES.map((value) => ({
			value,
			label:
				value === 'off'
					? m.settings_assistant_rewrite_off()
					: value === 'manual'
						? m.settings_assistant_rewrite_manual()
						: value === 'complex'
							? m.settings_assistant_rewrite_complex()
							: m.settings_assistant_rewrite_always()
		}))
	);

	const LEVEL_OPTIONS = $derived.by((): { value: AssistantLevel; label: string }[] => [
		{ value: 'A', label: m.settings_assistant_level_a() },
		{ value: 'B', label: m.settings_assistant_level_b() },
		{ value: 'C', label: m.settings_assistant_level_c() }
	]);

	const totalStats = $derived(assistantSettings.statsTotal());
	const statRows = $derived.by((): { id: string; label: string; bucket: AssistantUsageBucket }[] => [
		{ id: 'classify', label: m.settings_assistant_stats_classify(), bucket: assistantSettings.stats.classify },
		{ id: 'rewrite', label: m.settings_assistant_stats_rewrite(), bucket: assistantSettings.stats.rewrite },
		{ id: 'total', label: m.settings_assistant_stats_total(), bucket: totalStats }
	]);
	const modelRows = $derived(
		Object.values(assistantSettings.stats.models).sort(
			(a, b) =>
				b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) ||
				b.requests - a.requests ||
				a.model.localeCompare(b.model)
		)
	);

	// Con l'intelligenza locale attiva (automatica o solo locale) la chat parte
	// anche senza un modello omp: l'avviso riguarda solo chi usa omp.
	const localHandlesChat = $derived(localIntelligence.available && localIntelligence.mode !== 'omp');
	const missingSharedModel = $derived(
		!localHandlesChat &&
			config.mode === 'shared' &&
			config.sharedModel === '' &&
			(config.classify || config.rewrite !== 'off')
	);
	const missingClassifier = $derived(
		!localHandlesChat && config.mode === 'advanced' && config.classify && config.classifierModel === ''
	);
	const missingRewriter = $derived(
		!localHandlesChat &&
			config.mode === 'advanced' &&
			config.rewrite !== 'off' &&
			config.rewriterModel === ''
	);

	function kindLabel(kind: 'classify' | 'rewrite'): string {
		return kind === 'classify'
			? m.settings_assistant_stats_classify()
			: m.settings_assistant_stats_rewrite();
	}

	function lastActivityLabel(at: number | null): string {
		if (at === null) return '';
		return i18n.formatDate(at, { dateStyle: 'short', timeStyle: 'short' });
	}
</script>

<div class="settings-section">
	<div class="section-header">
		<div class="section-heading-copy">
			<h4>{m.settings_assistant_title()}</h4>
			<p class="section-hint">{m.settings_assistant_desc()}</p>
		</div>
		<button type="button" class="ui-button ui-button-secondary" onclick={() => assistantSettings.resetGlobal()}>
			{m.settings_section_reset()}
		</button>
	</div>

	{#if assistantSettings.warningPending()}
		<AlertBanner
			variant="warning"
			title={m.settings_assistant_warning_title()}
			message={m.settings_assistant_warning_body()}
			actions={[
				{
					label: m.settings_assistant_warning_ack(),
					onClick: () => assistantSettings.acknowledgeWarning(),
					variant: 'secondary'
				}
			]}
		/>
	{/if}

	<div class="section-block">
		<span class="block-title">{m.settings_assistant_global_title()}</span>
		<div class="section-group">
			<div class="form-row">
				<div class="form-row-copy">
					<label for="assistant-classify" id="assistant-classify-label" class="form-row-label">{m.settings_assistant_classify_label()}</label>
					<span id="assistant-classify-desc" class="form-row-desc">{m.settings_assistant_classify_desc()}</span>
				</div>
				<div class="form-row-control">
					<Switch
						id="assistant-classify"
						checked={config.classify}
						ariaLabelledBy="assistant-classify-label"
						ariaDescribedBy="assistant-classify-desc"
						onChange={(checked) => assistantSettings.patchGlobal({ classify: checked })}
					/>
				</div>
			</div>

			<div class="form-row">
				<div class="form-row-copy">
					<label for="assistant-rewrite" class="form-row-label">{m.settings_assistant_rewrite_label()}</label>
					<span id="assistant-rewrite-desc" class="form-row-desc">{m.settings_assistant_rewrite_desc()}</span>
				</div>
				<div class="form-row-control">
					<select
						id="assistant-rewrite"
						class="ui-select"
						value={config.rewrite}
						aria-describedby="assistant-rewrite-desc"
						onchange={(event) =>
							assistantSettings.patchGlobal({
								rewrite: (event.currentTarget as HTMLSelectElement).value as AssistantRewriteMode
							})}
					>
						{#each REWRITE_OPTIONS as option (option.value)}
							<option value={option.value}>{option.label}</option>
						{/each}
					</select>
				</div>
			</div>

			<div class="form-row">
				<div class="form-row-copy">
					<label for="assistant-level" class="form-row-label">{m.settings_assistant_level_label()}</label>
					<span id="assistant-level-desc" class="form-row-desc">{m.settings_assistant_level_desc()}</span>
				</div>
				<div class="form-row-control">
					<select
						id="assistant-level"
						class="ui-select"
						value={config.level}
						aria-describedby="assistant-level-desc"
						onchange={(event) =>
							assistantSettings.patchGlobal({
								level: (event.currentTarget as HTMLSelectElement).value as AssistantLevel
							})}
					>
						{#each LEVEL_OPTIONS as option (option.value)}
							<option value={option.value}>{option.label}</option>
						{/each}
					</select>
				</div>
			</div>
		</div>
	</div>

	<div class="section-block">
		<div class="block-head-row">
			<div class="block-titles">
				<span class="block-title">{m.settings_assistant_models_title()}</span>
				<span class="block-desc">{m.settings_assistant_mode_desc()}</span>
			</div>
			<Segmented
				options={MODE_OPTIONS}
				value={config.mode}
				ariaLabel={m.settings_assistant_mode_label()}
				onChange={(mode) => assistantSettings.patchGlobal({ mode })}
			/>
		</div>

		{#if missingSharedModel || missingClassifier || missingRewriter}
			<div class="model-warning" role="status">
				<span>{m.settings_assistant_no_model_warning()}</span>
			</div>
		{/if}

		<div class="models-stack">
			{#if config.mode === 'shared'}
				<AssistantModelPicker
					{catalog}
					modelValue={config.sharedModel}
					fallbackValue={config.sharedFallback}
					title={m.settings_assistant_shared_model_label()}
					description={m.settings_assistant_shared_model_desc()}
					ariaPrefix={m.settings_assistant_shared_model_label()}
					onModel={(selector) => assistantSettings.patchGlobal({ sharedModel: selector })}
					onFallback={(selector) => assistantSettings.patchGlobal({ sharedFallback: selector })}
				/>
			{:else}
				<AssistantModelPicker
					{catalog}
					modelValue={config.classifierModel}
					fallbackValue={config.classifierFallback}
					title={m.settings_assistant_classifier_label()}
					description={m.settings_assistant_classifier_desc()}
					ariaPrefix={m.settings_assistant_classifier_label()}
					onModel={(selector) => assistantSettings.patchGlobal({ classifierModel: selector })}
					onFallback={(selector) => assistantSettings.patchGlobal({ classifierFallback: selector })}
				/>
				<AssistantModelPicker
					{catalog}
					modelValue={config.rewriterModel}
					fallbackValue={config.rewriterFallback}
					title={m.settings_assistant_rewriter_label()}
					description={m.settings_assistant_rewriter_desc()}
					ariaPrefix={m.settings_assistant_rewriter_label()}
					onModel={(selector) => assistantSettings.patchGlobal({ rewriterModel: selector })}
					onFallback={(selector) => assistantSettings.patchGlobal({ rewriterFallback: selector })}
				/>
			{/if}
		</div>
	</div>

	<div class="section-block">
		<span class="block-title">{m.settings_task_prep_title()}</span>
		<TaskPreparationSettings />
	</div>

	<div class="section-block">
		<div class="block-titles">
			<span class="block-title">{m.settings_assistant_stats_title()}</span>
			<span class="block-desc">{m.settings_assistant_stats_desc()}</span>
		</div>

		{#if totalStats.requests === 0}
			<div class="empty-stats">{m.settings_assistant_stats_empty()}</div>
		{:else}
			<div class="stats-grid">
				{#each statRows as row (row.id)}
					<div class="stat-card" class:total={row.id === 'total'}>
						<span class="stat-label">{row.label}</span>
						<dl class="stat-lines">
							<div>
								<dt>{m.settings_assistant_stats_requests()}</dt>
								<dd>{i18n.formatNumber(row.bucket.requests)}</dd>
							</div>
							<div>
								<dt>{m.settings_assistant_stats_input()}</dt>
								<dd>{i18n.formatNumber(row.bucket.inputTokens)}</dd>
							</div>
							<div>
								<dt>{m.settings_assistant_stats_output()}</dt>
								<dd>{i18n.formatNumber(row.bucket.outputTokens)}</dd>
							</div>
						</dl>
						{#if row.bucket.lastAt !== null}
							<span class="stat-last">{lastActivityLabel(row.bucket.lastAt)}</span>
						{/if}
					</div>
				{/each}
			</div>

			{#if modelRows.length > 0}
				<div class="model-stats">
					<span class="block-subtitle">{m.settings_assistant_stats_models_title()}</span>
					<div class="model-stats-list">
						{#each modelRows as row (`${row.kind}:${row.model}`)}
							<div class="model-stat-row">
								<span class="model-stat-kind">{kindLabel(row.kind)}</span>
								<code class="model-stat-name">{row.model}</code>
								<span class="model-stat-values">
									{m.settings_assistant_stats_requests()} {i18n.formatNumber(row.requests)} ·
									{m.settings_assistant_stats_input()} {i18n.formatNumber(row.inputTokens)} ·
									{m.settings_assistant_stats_output()} {i18n.formatNumber(row.outputTokens)}
								</span>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		{/if}
	</div>

	<p class="projects-note">{m.settings_assistant_projects_note()}</p>
</div>

<style>
	.settings-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
	}

	.section-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--line);
	}

	.section-heading-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.section-header h4 {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--ink);
	}

	.section-hint {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.45;
	}

	.section-block {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.block-head-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		flex-wrap: wrap;
	}

	.block-titles {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.block-title {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.block-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.block-subtitle {
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--ink-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.section-group {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.form-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-3);
		border-bottom: 1px solid var(--line);
	}

	.form-row:last-child {
		border-bottom: none;
	}

	.form-row-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.form-row-label {
		font-size: var(--text-body);
		font-weight: 500;
		color: var(--ink);
	}

	.form-row-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.form-row-control {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.form-row-control :global(.ui-select) {
		min-width: 210px;
	}

	.model-warning {
		padding: var(--space-2) var(--space-3);
		border: 1px solid color-mix(in oklab, var(--warn) 40%, var(--line));
		border-radius: var(--radius-sm);
		background: color-mix(in oklab, var(--warn) 8%, var(--bg-raised));
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.4;
	}

	.models-stack {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.stats-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: var(--space-2);
	}

	.stat-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}

	.stat-card.total {
		background: var(--bg-sunken);
		border-color: var(--line-strong);
	}

	.stat-label {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.stat-lines {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin: 0;
	}

	.stat-lines > div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.stat-lines dt {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.stat-lines dd {
		margin: 0;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.stat-last {
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.empty-stats {
		padding: var(--space-3);
		border: 1px dashed var(--line);
		border-radius: var(--radius-md);
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.model-stats {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin-top: var(--space-1);
	}

	.model-stats-list {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.model-stat-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--line);
		font-size: var(--text-caption);
	}

	.model-stat-row:last-child {
		border-bottom: none;
	}

	.model-stat-kind {
		color: var(--ink-muted);
		min-width: 92px;
	}

	.model-stat-name {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 100%;
	}

	.model-stat-values {
		margin-left: auto;
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.projects-note {
		margin: 0;
		padding-top: var(--space-2);
		border-top: 1px solid var(--line);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.45;
	}

	@media (max-width: 720px) {
		.form-row {
			align-items: flex-start;
			flex-wrap: wrap;
		}

		.form-row-control,
		.form-row-control :global(.ui-select) {
			width: 100%;
			min-width: 0;
		}

		.model-stat-values {
			margin-left: 0;
		}
	}
</style>
