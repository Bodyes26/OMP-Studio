<script lang="ts">
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	/**
	 * Frase interattiva del task (CMP-003/019): le stesse opzioni del vecchio
	 * editor diventano controlli in linea — avvio, ramo, modello, ragionamento,
	 * direttive attive — e «Opzioni» apre il pannello completo senza modale.
	 * I menu restano sopra il composer e non cambiano il punto di ingresso.
	 */
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import ModelPickerList from '#lib/components/models/ModelPickerList.svelte';
	import ReasoningSlider from '#lib/components/models/ReasoningSlider.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import type { ModelDto } from '#lib/stores/modelSettingsHelpers.ts';
	import { branchNameLooksValid, seedBranch } from '../taskEditorDraft';
	import {
		IconCheck,
		IconClose,
		IconChevronDown,
		IconGitBranch,
		IconQuota,
		IconSchedule,
		IconSampling,
		IconSparkles
	} from '#lib/icons.ts';

	type ThinkingId = 'auto' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

	let {
		scheduleKind,
		scheduleLabel,
		resetDetail = null,
		presets = [],
		hasSchedule,
		onScheduleQueue,
		onScheduleReset,
		onScheduleAt,
		onScheduleCustom,
		onScheduleRemove,
		branch = '',
		defaultBranch = '',
		asksNewBranch = false,
		branchOptions = [],
		branchLoading = false,
		onBranchChange,
		catalog = [],
		modelSelector = '',
		modelName = '',
		modelProvider = '',
		onModelSelect,
		thinking = 'auto',
		thinkingLabel,
		thinkingLevels,
		onThinkingChange,
		activeFlags = [],
		onToggleDirective,
		optionsPanel
	} = $props<{
		scheduleKind: 'queue' | 'reset' | 'at';
		scheduleLabel: string;
		resetDetail?: { detail: string; available: boolean } | null;
		presets?: readonly { at: number; label: string; day: string }[];
		hasSchedule: boolean;
		onScheduleQueue: () => void;
		onScheduleReset: () => void;
		onScheduleAt: (at: number) => void;
		/** Restituisce false se l'orario digitato non e' valido. */
		onScheduleCustom: (value: string) => boolean;
		onScheduleRemove?: () => void;
		branch?: string;
		defaultBranch?: string;
		asksNewBranch?: boolean;
		branchOptions?: readonly string[];
		branchLoading?: boolean;
		onBranchChange: (branch: string) => void;
		catalog?: ModelDto[];
		modelSelector?: string;
		modelName?: string;
		modelProvider?: string;
		onModelSelect: (selector: string, model: ModelDto) => void;
		thinking?: string;
		thinkingLabel: string;
		thinkingLevels?: readonly ThinkingId[];
		onThinkingChange: (level: string) => void;
		activeFlags?: readonly { id: string; name: string }[];
		onToggleDirective: (id: string) => void;
		optionsPanel?: Snippet;
	}>();

	let scheduleOpen = $state(false);
	let branchOpen = $state(false);
	let modelOpen = $state(false);
	let thinkingOpen = $state(false);
	let optionsOpen = $state(false);
	let customOpen = $state(false);
	let customValue = $state('09:00');
	let customError = $state(false);
	let newBranch = $state('');
	let branchError = $state(false);

	const scheduleTriggerLabel = $derived(
		scheduleKind === 'queue' ? scheduleLabel || m.task_sentence_in_queue() : scheduleLabel
	);
	const defaultBranchLabel = $derived(
		asksNewBranch
			? m.task_sentence_new_branch()
			: branch || defaultBranch || m.task_sentence_branch_default()
	);

	function toggleSchedule(open: boolean) {
		scheduleOpen = open;
		if (!open) {
			customOpen = false;
			customError = false;
		}
	}

	function pickSchedule(action: () => void) {
		action();
		scheduleOpen = false;
		customOpen = false;
		customError = false;
	}

	function submitCustom(event: SubmitEvent) {
		event.preventDefault();
		if (onScheduleCustom(customValue)) {
			scheduleOpen = false;
			customOpen = false;
			customError = false;
		} else {
			customError = true;
		}
	}

	function toggleBranch(open: boolean) {
		branchOpen = open;
		if (open) {
			newBranch = '';
			branchError = false;
		}
	}

	function applyBranch(value: string) {
		const clean = value.trim();
		if (clean && !branchNameLooksValid(clean)) {
			branchError = true;
			return;
		}
		branchError = false;
		onBranchChange(clean);
		branchOpen = false;
	}

	export function dismissMenu(): boolean {
		if (!scheduleOpen && !branchOpen && !modelOpen && !thinkingOpen && !optionsOpen) return false;
		toggleSchedule(false);
		toggleBranch(false);
		modelOpen = thinkingOpen = optionsOpen = false;
		return true;
	}

	function selectModel(selector: string, model: ModelDto) {
		onModelSelect(selector, model);
		modelOpen = false;
	}

	// Il parser segnala «nuovo ramo» con `new`: non e' un nome di ramo valido.
	$effect(() => {
		if (branch && branch.toLowerCase() === 'new') {
			const normalized = seedBranch(branch);
			if (normalized.asksNew) onBranchChange('');
		}
	});
</script>

{#if activeFlags.length > 0}
	<div class="sentence-flags" role="group" aria-label={m.task_sentence_flags_aria()}>
		{#each activeFlags as flag (flag.id)}
			<button
				type="button"
				class="sentence-flag"
				aria-label={`${m.task_sentence_flag_remove()}: ${flag.name}`}
				title={m.task_sentence_flag_remove()}
				onclick={() => onToggleDirective(flag.id)}
			>
				<span>{flag.name}</span>
				<IconClose />
			</button>
		{/each}
	</div>
{/if}

<div class="task-sentence" role="group" aria-label={m.task_sentence_aria()}>
	<span class="sentence-word">{m.task_sentence_start()}</span>

	<MenuButton
		open={scheduleOpen}
		ariaLabel={m.task_sentence_schedule_aria()}
		width="min(270px, calc(100vw - 16px))"
		className="sentence-pill"
		onToggle={() => toggleSchedule(!scheduleOpen)}
		onClose={() => toggleSchedule(false)}
	>
		{#snippet trigger()}
			<IconSchedule />
			<span class="sentence-pill-text">{scheduleTriggerLabel}</span>
			<span class="sentence-chevron" aria-hidden="true"><IconChevronDown /></span>
		{/snippet}
		{#snippet children()}
			<div class="sentence-menu">
				<div class="sentence-menu-title">{m.task_sentence_schedule_title()}</div>
				<button
					type="button"
					class="sentence-menu-item"
					class:active={scheduleKind === 'queue'}
					onclick={() => pickSchedule(onScheduleQueue)}
				>
					<span>{m.task_sentence_in_queue()}</span>
					{#if scheduleKind === 'queue'}<IconCheck />{/if}
				</button>
				<button
					type="button"
					class="sentence-menu-item"
					class:active={scheduleKind === 'reset'}
					disabled={resetDetail ? !resetDetail.available : false}
					onclick={() => pickSchedule(onScheduleReset)}
				>
					<span>{m.schedule_menu_reset()}</span>
					{#if resetDetail?.detail}<small>{resetDetail.detail}</small>{/if}
					{#if scheduleKind === 'reset'}<IconCheck />{/if}
				</button>
				{#each presets as preset (preset.at)}
					<button type="button" class="sentence-menu-item" onclick={() => pickSchedule(() => onScheduleAt(preset.at))}>
						<span>{preset.label}</span>
						<small>{preset.day}</small>
					</button>
				{/each}
				{#if customOpen}
					<form class="sentence-custom" onsubmit={submitCustom}>
						<label class="sentence-custom-label">
							<span>{m.schedule_menu_custom_label()}</span>
							<!-- svelte-ignore a11y_autofocus -->
							<input
								type="time"
								bind:value={customValue}
								aria-invalid={customError}
								aria-label={m.schedule_menu_custom_label()}
								autofocus
							/>
						</label>
						<button type="submit" class="ui-button ui-button-primary sentence-custom-ok">
							{m.schedule_menu_custom_confirm()}
						</button>
					</form>
				{:else}
					<button
						type="button"
						class="sentence-menu-item"
						onclick={() => {
							customOpen = true;
							customError = false;
						}}
					>
						<span>{m.schedule_menu_custom()}</span>
					</button>
				{/if}
				{#if hasSchedule && onScheduleRemove}
					<div class="sentence-menu-sep" role="separator"></div>
					<button
						type="button"
						class="sentence-menu-item danger"
						onclick={() => pickSchedule(onScheduleRemove)}
					>
						<span>{m.schedule_menu_remove()}</span>
					</button>
				{/if}
			</div>
		{/snippet}
	</MenuButton>

	<span class="sentence-word">{m.task_sentence_on()}</span>

	<MenuButton
		open={branchOpen}
		ariaLabel={m.task_sentence_branch_aria()}
		width="min(270px, calc(100vw - 16px))"
		className="sentence-pill"
		onToggle={() => toggleBranch(!branchOpen)}
		onClose={() => toggleBranch(false)}
	>
		{#snippet trigger()}
			<IconGitBranch />
			<span class="sentence-pill-text">{defaultBranchLabel}</span>
			<span class="sentence-chevron" aria-hidden="true"><IconChevronDown /></span>
		{/snippet}
		{#snippet children()}
			<div class="sentence-menu">
				<div class="sentence-menu-title">{m.task_sentence_branch_title()}</div>
				<button
					type="button"
					class="sentence-menu-item"
					class:active={!branch}
					onclick={() => applyBranch('')}
				>
					<span>{m.task_sentence_branch_default_option()}</span>
					{#if !branch}<IconCheck />{/if}
				</button>
				{#if branchLoading}
					<p class="sentence-hint">{m.task_sentence_branch_loading()}</p>
				{/if}
				{#each branchOptions as name (name)}
					<button
						type="button"
						class="sentence-menu-item"
						class:active={branch === name}
						onclick={() => applyBranch(name)}
					>
						<span class="sentence-menu-ellipsis">{name}</span>
						{#if branch === name}<IconCheck />{/if}
					</button>
				{/each}
				<div class="sentence-menu-sep" role="separator"></div>
				<div class="sentence-new-branch">
					<input
						type="text"
						bind:value={newBranch}
						placeholder={m.task_sentence_branch_new_placeholder()}
						aria-label={m.task_sentence_branch_new_placeholder()}
						aria-invalid={branchError}
						oninput={() => (branchError = false)}
						onkeydown={(e) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								applyBranch(newBranch);
							}
						}}
					/>
					<button
						type="button"
						class="ui-button ui-button-secondary sentence-branch-ok"
						disabled={!branchNameLooksValid(newBranch)}
						onclick={() => applyBranch(newBranch)}
					>
						{m.task_sentence_branch_prepare()}
					</button>
				</div>
				{#if branchError}
					<p class="sentence-error" role="alert">{m.task_sentence_branch_invalid()}</p>
				{/if}
				<p class="sentence-hint">{m.task_sentence_branch_hint()}</p>
			</div>
		{/snippet}
	</MenuButton>

	<span class="sentence-word">{m.task_sentence_with()}</span>

	<MenuButton
		open={modelOpen}
		ariaLabel={m.task_editor_specific_model_label()}
		hasPopup="dialog"
		contentRole="dialog"
		width="min(420px, calc(100vw - 16px))"
		maxHeight="440px"
		className="sentence-pill"
		onToggle={() => (modelOpen = !modelOpen)}
		onClose={() => (modelOpen = false)}
	>
		{#snippet trigger()}
			{#if modelSelector}
				<ProviderLogo provider={modelProvider || modelSelector.split('/')[0] || ''} size={13} />
				<span class="sentence-pill-text">{modelName || modelSelector}</span>
			{:else}
				<IconSparkles />
				<span class="sentence-pill-text">{m.task_sentence_model_default()}</span>
			{/if}
			<span class="sentence-chevron" aria-hidden="true"><IconChevronDown /></span>
		{/snippet}
		{#snippet children()}
			<ModelPickerList
				{catalog}
				hidden={settingsStore.hiddenModels}
				value={modelSelector}
				placeholder={m.chat_v2_composer_model_search()}
				onSelect={selectModel}
				onClose={() => (modelOpen = false)}
			/>
		{/snippet}
	</MenuButton>

	<MenuButton
		open={thinkingOpen}
		ariaLabel={m.task_sentence_thinking_aria()}
		hasPopup="dialog"
		contentRole="dialog"
		width="min(270px, calc(100vw - 16px))"
		className="sentence-pill"
		onToggle={() => (thinkingOpen = !thinkingOpen)}
		onClose={() => (thinkingOpen = false)}
	>
		{#snippet trigger()}
			<IconQuota />
			<span class="sentence-pill-text">{thinkingLabel || thinking}</span>
			<span class="sentence-chevron" aria-hidden="true"><IconChevronDown /></span>
		{/snippet}
		{#snippet children()}
			<div class="sentence-thinking">
				<div class="sentence-menu-title">{m.task_editor_thinking_effort_label()}</div>
				<ReasoningSlider value={thinking} levels={thinkingLevels} onChange={onThinkingChange} />
			</div>
		{/snippet}
	</MenuButton>

	{#if optionsPanel}
		<MenuButton
			open={optionsOpen}
			ariaLabel={m.task_sentence_options_aria()}
			hasPopup="dialog"
			contentRole="dialog"
			width="min(420px, calc(100vw - 16px))"
			maxHeight="min(68vh, 560px)"
			className="sentence-pill sentence-extra"
			onToggle={() => (optionsOpen = !optionsOpen)}
			onClose={() => (optionsOpen = false)}
		>
			{#snippet trigger()}
				<IconSampling />
				<span class="sentence-pill-text">{m.task_sentence_options()}</span>
			{/snippet}
			{#snippet children()}
				{@render optionsPanel()}
			{/snippet}
		</MenuButton>
	{/if}
</div>

<style>
	.task-sentence {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 7px;
		padding: 8px 12px 6px;
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		line-height: 1.45;
	}

	.sentence-word {
		color: var(--ink-muted);
		white-space: nowrap;
	}

	/* Trigger e pastiglie della frase condividono la stessa sagoma del prototipo. */
	.task-sentence :global(.menu-button.sentence-pill) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 30px;
		max-width: 100%;
		padding: 0 10px;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		background: var(--bg-sunken);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		line-height: 1.25;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.task-sentence :global(.menu-button.sentence-pill:hover:not(:disabled)),
	.task-sentence :global(.menu-button.sentence-pill.active) {
		background: color-mix(in oklch, var(--brand) 11%, var(--bg-sunken));
		border-color: color-mix(in oklch, var(--brand) 32%, var(--line));
		color: var(--brand-ink);
	}

	.task-sentence :global(.menu-button.sentence-pill:disabled) {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.task-sentence :global(.menu-button.sentence-extra) {
		background: transparent;
		border: 1px dashed var(--line-strong);
		color: var(--ink-muted);
	}

	.task-sentence :global(.menu-button.sentence-extra:hover:not(:disabled)),
	.task-sentence :global(.menu-button.sentence-extra.active) {
		background: var(--bg-hover);
		border-style: solid;
		color: var(--ink);
	}

	.task-sentence :global(.menu-button.sentence-pill) :global(.lucide) {
		flex: none;
		--icon-size: 13px;
	}

	.sentence-pill-text {
		min-width: 0;
		max-width: min(220px, 42vw);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sentence-chevron {
		display: inline-flex;
		flex: none;
		color: var(--ink-faint);
		--icon-size: 11px;
	}

	.sentence-flags {
		display: flex;
		padding: 4px 12px;
		max-height: 16vh;
		overflow-y: auto;
		flex-wrap: wrap;
		gap: 5px;
	}

	.sentence-flag {
		display: inline-flex;
		max-width: 100%;
		overflow-wrap: anywhere;
		align-items: center;
		gap: 4px;
		min-height: 28px;
		padding: 0 9px;
		border: 1px solid color-mix(in oklch, var(--brand) 36%, var(--line));
		border-radius: var(--radius-full);
		background: color-mix(in oklch, var(--brand) 12%, transparent);
		color: var(--brand-ink);
		font: inherit;
		font-size: var(--text-caption);
		font-weight: 550;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.sentence-flag:hover {
		background: color-mix(in oklch, var(--brand) 20%, transparent);
		border-color: color-mix(in oklch, var(--brand) 55%, var(--line));
	}

	.sentence-flag :global(.lucide) {
		--icon-size: 11px;
	}

	.sentence-menu {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--space-1);
	}

	.sentence-menu-title {
		padding: 5px 8px 2px;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-weight: 550;
		letter-spacing: 0.02em;
		text-transform: uppercase;
	}

	.sentence-menu-item {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-height: 30px;
		padding: 5px 8px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-family: var(--font-ui);
		font-size: var(--text-label);
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.sentence-menu-item:hover:not(:disabled),
	.sentence-menu-item.active {
		background: var(--bg-hover);
	}

	.sentence-menu-item:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.sentence-menu-item small {
		margin-left: auto;
		color: var(--ink-faint);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.sentence-menu-item > span {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sentence-menu-item :global(.lucide) {
		flex: none;
		color: var(--brand-ink);
		--icon-size: 13px;
	}

	.sentence-menu-item.danger {
		color: var(--danger);
	}

	.sentence-menu-item.danger:hover {
		background: color-mix(in oklab, var(--danger) 10%, transparent);
	}

	.sentence-menu-sep {
		height: 1px;
		margin: 4px 6px;
		background: var(--line);
	}

	.sentence-new-branch {
		display: flex;
		gap: 5px;
		padding: 4px 4px 2px;
	}

	.sentence-new-branch input {
		flex: 1;
		min-width: 0;
		height: 28px;
		padding: 0 7px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-base);
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}

	.sentence-new-branch input[aria-invalid='true'] {
		border-color: var(--danger);
	}

	.sentence-branch-ok {
		flex: none;
		height: 28px;
		padding: 0 8px;
		font-size: var(--text-caption);
	}

	.sentence-error,
	.sentence-hint {
		margin: 0;
		padding: 2px 6px 4px;
		font-size: var(--text-caption);
		line-height: 1.4;
		white-space: normal;
	}

	.sentence-error {
		color: var(--danger);
	}

	.sentence-hint {
		color: var(--ink-faint);
	}

	.sentence-custom {
		display: flex;
		align-items: flex-end;
		gap: var(--space-2);
		padding: 4px 6px;
	}

	.sentence-custom-label {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.sentence-custom-label input {
		height: 28px;
		padding: 0 6px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-base);
		color: var(--ink);
		font: inherit;
		font-variant-numeric: tabular-nums;
	}

	.sentence-custom-label input[aria-invalid='true'] {
		border-color: var(--danger);
	}

	.sentence-custom-ok {
		height: 28px;
		font-size: var(--text-caption);
	}

	.sentence-thinking {
		padding: 8px 12px 10px;
	}

	.sentence-thinking :global(.reasoning-slider) {
		width: 100%;
	}

	@media (prefers-reduced-motion: reduce) {
		.task-sentence :global(.menu-button.sentence-pill),
		.sentence-flag,
		.sentence-menu-item {
			transition: none;
		}
	}

	@media (max-width: 520px) {
		.task-sentence {
			gap: 5px;
			padding: 7px 9px 5px;
			font-size: var(--text-label);
		}

		.sentence-pill-text {
			max-width: 46vw;
		}
	}
</style>
