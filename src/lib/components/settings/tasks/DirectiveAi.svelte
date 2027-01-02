<!-- Genera, analizza le chat o migliora il testo: le proposte non toccano la libreria finche' non le accetti. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import { IconSparkles } from '#lib/icons.ts';
	import PromptField from '#lib/ui/PromptField.svelte';
	import Select from '#lib/ui/Select.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import { newDirectiveId, type AiProposal, type DirectiveDraft } from './directiveDraft.ts';

	let { mode, projects, project, draft, onUse, onClose }: {
		mode: 'generate' | 'scan' | 'refine';
		projects: Project[];
		project: Project | null;
		/** Testo da migliorare. */
		draft?: DirectiveDraft;
		/** Porta la proposta nell'editor. */
		onUse: (proposal: AiProposal) => void;
		onClose: () => void;
	} = $props();

	let brief = $state('');
	let context = $state('');
	let target = $state('');
	let loading = $state(false);
	let error = $state<string | null>(null);
	let results = $state<AiProposal[] | null>(null);
	let added = $state(false);
	let field = $state<ReturnType<typeof PromptField> | null>(null);

	const scannable = $derived(projects.filter((p) => p.canonicalProjectPath));
	const targetProject = $derived(scannable.find((p) => p.id === target) ?? scannable.find((p) => p.id === project?.id) ?? scannable[0]);
	const head = $derived(
		mode === 'scan' ? m.stg_tasks_ai_scan_head() : mode === 'refine' ? m.stg_tasks_ai_refine_head() : m.stg_tasks_ai_generate_head()
	);

	$effect(() => {
		if (field) void tick().then(() => field?.focus());
	});

	async function run(): Promise<void> {
		if (loading) return;
		if (mode === 'generate' && !brief.trim()) {
			error = m.settings_tasks_err_describe();
			return;
		}
		if (mode === 'scan' && !targetProject?.canonicalProjectPath) {
			error = m.settings_tasks_err_no_project();
			return;
		}
		loading = true;
		error = null;
		results = null;
		added = false;
		try {
			if (mode === 'generate') {
				results = [await invoke<AiProposal>('generate_task_directive_ai', { topic: brief.trim(), context: context.trim() || null, modelSelector: null })];
			} else if (mode === 'refine' && draft) {
				const directive = {
					id: draft.id ?? 'custom',
					name: draft.name.trim(),
					description: draft.description.trim(),
					tag: draft.tag.trim(),
					prompt: draft.prompt.trim(),
					placement: draft.placement,
					order: 10,
					revision: 1
				};
				results = [await invoke<AiProposal>('refine_task_directive_ai', { directive, feedback: brief.trim(), modelSelector: null })];
			} else {
				const found = await invoke<AiProposal[]>('analyze_task_directives_friction', {
					projectPath: targetProject!.canonicalProjectPath,
					existingDirectives: settingsStore.taskDirectives,
					modelSelector: null
				});
				if (found.length === 0) error = m.settings_tasks_err_no_friction();
				else results = found;
			}
		} catch (err) {
			const text = String(err);
			error = mode === 'generate' ? m.settings_tasks_err_generate({ error: text })
				: mode === 'refine' ? m.settings_tasks_err_refine({ error: text })
				: m.settings_tasks_err_friction({ error: text });
		} finally {
			loading = false;
		}
	}

	function add(proposal: AiProposal): void {
		settingsStore.upsertTaskDirective({
			id: newDirectiveId(),
			name: proposal.name,
			description: proposal.description,
			tag: proposal.tag || 'AI',
			prompt: proposal.prompt,
			placement: proposal.placement,
			order: settingsStore.taskDirectives.length * 10 + 10,
			revision: 1
		});
		dismiss(proposal);
		added = true;
	}

	function dismiss(proposal: AiProposal): void {
		results = results?.filter((p) => p !== proposal) ?? null;
	}
</script>

<div class="box" role="region" aria-label={head}>
	<div class="head">
		<IconSparkles />
		<h4>{head}</h4>
		<button type="button" class="ui-button ui-button-ghost" onclick={onClose}>{m.common_close()}</button>
	</div>
	{#if mode === 'scan'}<p class="hint">{m.stg_tasks_ai_scan_hint()}</p>{/if}

	{#if results}
		{#if added}<p class="hint" role="status">{m.stg_tasks_ai_added()}</p>{/if}
		{#each results as proposal, i (i)}
			<div class="proposal">
				<strong>{proposal.name}</strong> · {proposal.placement === 'before' ? m.stg_tasks_editor_before() : m.stg_tasks_editor_after()}
				{#if proposal.tag}<code>{proposal.tag}</code>{/if}
				{#if proposal.description}<p class="hint">{proposal.description}</p>{/if}
				{#if proposal.reason}<p class="hint">{proposal.reason}</p>{/if}
				<pre>{proposal.prompt}</pre>
				<div class="foot">
					{#if mode === 'scan'}
						<button type="button" class="ui-button ui-button-ghost" onclick={() => dismiss(proposal)}>{m.settings_tasks_ignore()}</button>
						<button type="button" class="ui-button ui-button-secondary" onclick={() => onUse(proposal)}>{m.stg_tasks_dir_edit()}</button>
						<button type="button" class="ui-button ui-button-primary" onclick={() => add(proposal)}>{m.settings_tasks_add_to_library()}</button>
					{:else}
						<button type="button" class="ui-button ui-button-primary" onclick={() => onUse(proposal)}>{m.stg_tasks_ai_use()}</button>
					{/if}
				</div>
			</div>
		{:else}
			<p class="hint">{m.stg_tasks_ai_none()}</p>
		{/each}
		<div class="foot">
			<button type="button" class="ui-button ui-button-ghost" onclick={() => (results = null)}>{m.stg_tasks_ai_back()}</button>
		</div>
	{:else}
		{#if mode === 'scan'}
			{#if targetProject}
				<SettingsRow label={m.stg_tasks_ai_project()} detail={m.stg_tasks_ai_project_detail()}>
					{#snippet control()}
						<Select
							ariaLabel={m.stg_tasks_ai_project()}
							value={targetProject.id}
							options={scannable.map((p) => ({ value: p.id, label: p.name }))}
							onChange={(id) => (target = id)}
						/>
					{/snippet}
				</SettingsRow>
			{:else}
				<p class="hint">{m.settings_tasks_err_no_project()}</p>
			{/if}
		{:else}
			<span class="label">{mode === 'refine' ? m.stg_tasks_ai_how() : m.stg_tasks_ai_brief()}</span>
			<PromptField
				bind:this={field}
				bind:value={brief}
				placeholder={mode === 'generate' ? m.stg_tasks_ai_brief_example() : ''}
				ariaLabel={mode === 'refine' ? m.stg_tasks_ai_how() : m.stg_tasks_ai_brief()}
				onSubmit={run}
				onCancel={onClose}
			/>
			{#if mode === 'generate'}
				<label class="label">{m.stg_tasks_ai_extra()}
					<input class="ui-input" type="text" bind:value={context} placeholder={m.settings_tasks_ai_context_placeholder()} />
				</label>
			{/if}
		{/if}
		<div class="foot">
			<button type="button" class="ui-button ui-button-primary" disabled={loading || (mode === 'scan' && !targetProject)} onclick={run}>
				{#if loading}
					<StatusMark status="running" />{m.settings_processing()}
				{:else}
					{mode === 'scan' ? m.stg_tasks_ai_scan() : mode === 'refine' ? m.stg_tasks_ai_refine() : m.settings_tasks_ai_generate_btn()}
				{/if}
			</button>
		</div>
	{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
	.box { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; padding: 13px 15px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); }
	.head { display: flex; align-items: center; gap: 8px; --icon-size: 15px; }
	h4 { flex: 1; margin: 0; font-size: var(--text-body); font-weight: 600; }
	.hint { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.label { display: flex; flex-direction: column; gap: 4px; color: var(--ink-muted); font-size: var(--text-label); }
	.proposal { padding: 12px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-base); font-size: var(--text-body); }
	code { margin-left: 8px; color: var(--ink-muted); font: var(--text-caption) var(--font-mono); }
	pre { margin: 8px 0; font: var(--text-label) / 1.6 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
	.foot { display: flex; justify-content: flex-end; gap: var(--space-2); }
	.error { margin: 0; color: var(--danger); font-size: var(--text-label); }
</style>
