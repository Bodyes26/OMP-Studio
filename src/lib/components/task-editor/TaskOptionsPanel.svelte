<script lang="ts">
	/**
	 * Pannello completo delle opzioni del task dentro il popover «Opzioni»
	 * della frase: ruolo, macchina, contesto del modello, configurazioni usate
	 * spesso, Prewalk, contesto editor e direttive. Non e' una modale e riusa
	 * gli stessi controlli del vecchio editor (CMP-003).
	 */
	import { m } from '#lib/paraglide/messages.js';
	import type { ModelDto } from '#lib/stores/modelSettingsHelpers.ts';
	import type { StudioTaskOptions } from '#lib/stores/taskSerialization.ts';
	import type { MachineChoice } from '#lib/agent/machineChoice.ts';
	import { taskPinnedTo } from '#lib/agent/machineChoice.ts';
	import {
		directiveDisplayName,
		type TaskDirective,
		type TaskDirectiveSnapshot
	} from '#lib/stores/taskDirectives.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import { IconCheck } from '#lib/icons.ts';

	export interface SelectedModelContext {
		detail: string;
		detailTitle: string;
		usage: string;
		usageTitle: string;
	}

	export interface FrequentTaskConfiguration {
		modelSelector: string;
		thinkingLevel: string;
		count: number;
		model: ModelDto;
	}

	export interface DirectiveNotice {
		snapshot: TaskDirectiveSnapshot;
		status: 'upgrade_available' | 'orphan';
		revision: number;
	}

	let {
		options,
		activeRole,
		roleOptions,
		onRoleChange,
		machines = [],
		machineId,
		autoTargetHint = '',
		onMachineSelect,
		selectedModelContext = null,
		frequentConfigurations = [],
		thinkingLabel,
		onApplyFrequent,
		availableDirectives,
		directiveNotices,
		directiveTooltip,
		onToggleDirective,
		onUpgradeDirective,
		onManageDirectives,
		onTogglePrewalk,
		onToggleIncludeEditorContext
	} = $props<{
		options: StudioTaskOptions;
		activeRole: string;
		roleOptions: { value: string; label: string }[];
		onRoleChange: (role: string) => void;
		machines?: readonly MachineChoice[];
		machineId?: string;
		autoTargetHint?: string;
		onMachineSelect?: (machine: MachineChoice | null) => void;
		selectedModelContext?: SelectedModelContext | null;
		frequentConfigurations?: readonly FrequentTaskConfiguration[];
		thinkingLabel: (level: string) => string;
		onApplyFrequent: (modelSelector: string, thinkingLevel: string) => void;
		availableDirectives: readonly (TaskDirective | TaskDirectiveSnapshot)[];
		directiveNotices: readonly DirectiveNotice[];
		directiveTooltip: (directive: TaskDirective | TaskDirectiveSnapshot) => string;
		onToggleDirective: (directive: TaskDirective | TaskDirectiveSnapshot) => void;
		onUpgradeDirective: (directiveId: string) => void;
		onManageDirectives: () => void;
		onTogglePrewalk: () => void;
		onToggleIncludeEditorContext: () => void;
	}>();
</script>

<div class="task-options">
	<section class="options-section" aria-labelledby="task-options-run-heading">
		<h3 id="task-options-run-heading" class="options-title">{m.task_editor_run_heading()}</h3>

		<div class="options-field">
			<span class="options-label" id="task-options-role-label">{m.task_editor_role_label()}</span>
			<Segmented
				options={roleOptions}
				value={activeRole}
				ariaLabelledBy="task-options-role-label"
				fill
				onChange={(value) => onRoleChange(value)}
			/>
		</div>

		{#if machines.length > 1}
			<div class="options-field">
				<span class="options-label" id="task-options-machine-label">{m.task_editor_machine_label()}</span>
				<div class="machine-field" role="radiogroup" aria-labelledby="task-options-machine-label">
					{#each machines as machine (machine.id)}
						{@const pinned = taskPinnedTo(machineId, machine)}
						<button
							type="button"
							role="radio"
							aria-checked={pinned}
							class="machine-choice"
							class:active={pinned}
							disabled={!machine.online}
							title={machine.online ? machine.name : m.machine_indicator_offline()}
							onclick={() => onMachineSelect?.(machine)}
						>
							{machine.name}
						</button>
					{/each}
					<button
						type="button"
						role="radio"
						aria-checked={!machineId}
						class="machine-choice"
						class:active={!machineId}
						onclick={() => onMachineSelect?.(null)}
					>
						{m.task_editor_machine_auto()}
					</button>
				</div>
				{#if autoTargetHint}
					<p class="machine-hint" role="note">{autoTargetHint}</p>
				{/if}
			</div>
		{/if}

		{#if selectedModelContext && (selectedModelContext.detail || selectedModelContext.usage)}
			<p class="model-context">
				{#if selectedModelContext.detail}
					<Tooltip text={selectedModelContext.detailTitle} disabled={!selectedModelContext.detailTitle}>
						<span class="context-detail">{selectedModelContext.detail}</span>
					</Tooltip>
				{/if}
				{#if selectedModelContext.usage}
					<Tooltip text={selectedModelContext.usageTitle}>
						<span class="context-usage">{selectedModelContext.usage}</span>
					</Tooltip>
				{/if}
			</p>
		{/if}

		{#if frequentConfigurations.length > 0}
			<div class="frequent" role="group" aria-labelledby="task-options-frequent-label">
				<span class="frequent-label" id="task-options-frequent-label">{m.task_editor_frequent_label()}</span>
				<div class="chip-row">
					{#each frequentConfigurations as configuration (`${configuration.modelSelector}:${configuration.thinkingLevel}`)}
						{@const active = options.modelSelector === configuration.modelSelector && (options.thinkingLevel || 'auto') === configuration.thinkingLevel}
						<Tooltip
							text={m.task_editor_frequent_chip_title({
								provider: configuration.model.provider,
								model: configuration.model.name,
								thinking: thinkingLabel(configuration.thinkingLevel),
								count: configuration.count
							})}
						>
							<button
								type="button"
								class="ui-chip"
								aria-pressed={active}
								onclick={() => onApplyFrequent(configuration.modelSelector, configuration.thinkingLevel)}
							>
								{#if active}<span class="chip-check"><IconCheck /></span>{/if}
								<ProviderLogo provider={configuration.model.provider} size={12} />
								<span class="chip-text">{configuration.model.name}</span>
								<span class="chip-meta font-mono">{thinkingLabel(configuration.thinkingLevel)}</span>
							</button>
						</Tooltip>
					{/each}
				</div>
			</div>
		{/if}

		<div class="capsules-row">
			<Tooltip text={m.task_editor_prewalk_desc()}>
				<button
					type="button"
					class="option-capsule"
					class:active={Boolean(options.prewalk)}
					aria-pressed={Boolean(options.prewalk)}
					onclick={onTogglePrewalk}
				>
					<span class="capsule-label">{m.task_editor_prewalk_title()}</span>
				</button>
			</Tooltip>

			<Tooltip text={m.task_editor_context_editor_desc()}>
				<button
					type="button"
					class="option-capsule"
					class:active={options.includeEditorContext !== false}
					aria-pressed={options.includeEditorContext !== false}
					onclick={onToggleIncludeEditorContext}
				>
					<span class="capsule-label">{m.task_editor_context_editor_title()}</span>
				</button>
			</Tooltip>
		</div>
	</section>

	<section class="options-section" aria-labelledby="task-options-directives-heading">
		<div class="options-head">
			<h3 id="task-options-directives-heading" class="options-title">{m.task_editor_directives_heading()}</h3>
			{#if (options.directives?.length ?? 0) > 0}
				<span class="section-count">{m.task_editor_directives_active_count({ count: options.directives?.length ?? 0 })}</span>
			{/if}
		</div>

		<div class="chip-row" role="group" aria-labelledby="task-options-directives-heading">
			{#each availableDirectives as directive (directive.id)}
				{@const active = Boolean(options.directives?.some((d: { id: string }) => d.id === directive.id))}
				<Tooltip text={directiveTooltip(directive)} disabled={!directiveTooltip(directive)}>
					<button
						type="button"
						class="ui-chip"
						aria-pressed={active}
						onclick={() => onToggleDirective(directive)}
					>
						{#if active}<span class="chip-check"><IconCheck /></span>{/if}
						<span class="chip-text">{directiveDisplayName(directive)}</span>
					</button>
				</Tooltip>
			{/each}
		</div>

		{#each directiveNotices as notice (notice.snapshot.id)}
			<div class="directive-notice">
				{#if notice.status === 'upgrade_available'}
					<StatusMark status="attention" active={false} />
					<span class="notice-text">{m.task_editor_directive_upgrade_available({ name: directiveDisplayName(notice.snapshot), revision: notice.revision })}</span>
					<Tooltip text={m.ui_taskeditor_sostituisce_lo_snapshot_congelato_con_la_versione_b86f()}>
						<button type="button" class="ui-button ui-button-ghost" onclick={() => onUpgradeDirective(notice.snapshot.id)}>
							{m.task_editor_directive_upgrade_btn()}
						</button>
					</Tooltip>
				{:else}
					<span class="notice-text muted">{m.task_editor_directive_orphan({ name: directiveDisplayName(notice.snapshot) })}</span>
				{/if}
			</div>
		{/each}

		<button type="button" class="ui-button ui-button-ghost manage-btn" onclick={onManageDirectives}>
			{m.task_editor_manage_directives_btn()}
		</button>
	</section>
</div>

<style>
	.task-options {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: 10px 12px 14px;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-label);
	}

	.options-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.options-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.options-title {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
	}

	.section-count {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.options-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.options-label {
		color: var(--ink-muted);
		font-size: var(--text-label);
		font-weight: 500;
	}

	.machine-field {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding: 2px 0;
	}

	.machine-hint {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.machine-choice {
		padding: 4px 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		transition:
			color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out);
	}

	.machine-choice:hover:not(:disabled) {
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.machine-choice.active {
		color: var(--ink);
		border-color: var(--line-strong);
		background: var(--bg-active);
	}

	.machine-choice:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.model-context {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
		margin: 0;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.context-usage {
		color: var(--warn);
	}

	.frequent {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.frequent-label {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-weight: 500;
	}

	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.chip-check {
		display: inline-flex;
		--icon-size: 12px;
	}

	.chip-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.chip-meta {
		flex-shrink: 0;
		color: var(--ink-faint);
	}

	:global(.ui-chip[aria-pressed='true']) .chip-meta {
		color: var(--ink-muted);
	}

	.capsules-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		padding-top: var(--space-3);
		border-top: 1px solid var(--line);
	}

	.option-capsule {
		display: inline-flex;
		flex: 0 1 auto;
		align-items: center;
		justify-content: center;
		height: 30px;
		padding: 0 14px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: var(--bg-base);
		color: var(--ink-muted);
		cursor: pointer;
		font-family: var(--font-ui);
		font-size: var(--text-label);
		font-weight: 500;
		white-space: nowrap;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.option-capsule:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
		color: var(--ink);
	}

	.option-capsule.active {
		background: color-mix(in oklch, var(--brand) 14%, var(--bg-base));
		border-color: color-mix(in oklch, var(--brand) 55%, var(--line));
		color: var(--brand-ink);
		font-weight: 550;
	}

	.capsule-label {
		display: inline-block;
		white-space: nowrap;
	}

	.directive-notice {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-label);
		color: var(--ink);
	}

	.notice-text {
		min-width: 0;
	}

	.notice-text.muted {
		color: var(--ink-muted);
	}

	.manage-btn {
		align-self: flex-start;
	}

	@media (prefers-reduced-motion: reduce) {
		.machine-choice,
		.option-capsule {
			transition: none;
		}
	}
</style>
