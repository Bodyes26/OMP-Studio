<!-- Creazione e modifica di una direttiva, nella pagina. -->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconLibrary, IconSparkles } from '#lib/icons.ts';
	import { escapeDismiss } from '#lib/ui/escapeDismiss.ts';
	import PromptField from '#lib/ui/PromptField.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import DirectiveAi from './DirectiveAi.svelte';
	import { newDirectiveId, type AiProposal, type DirectiveDraft } from './directiveDraft.ts';

	let { draft, project, projects, actions, onEdit, onSaved, onCancel }: {
		draft: DirectiveDraft;
		project: Project | null;
		projects: Project[];
		actions?: Snippet;
		onEdit: (fields: Partial<DirectiveDraft>) => void;
		onSaved: () => void;
		onCancel: () => void;
	} = $props();

	let refining = $state(false);
	let error = $state<string | null>(null);
	let root = $state<HTMLElement | null>(null);
	let nameField = $state<HTMLInputElement | null>(null);

	$effect(() => {
		// Un'altra direttiva riparte pulita e prende il fuoco.
		void draft.id;
		refining = false;
		error = null;
		void tick().then(() => {
			root?.scrollIntoView({ block: 'nearest' });
			nameField?.focus({ preventScroll: true });
		});
	});

	function use(proposal: AiProposal): void {
		refining = false;
		const { name, description, tag, prompt, placement } = proposal;
		onEdit({ name, description, tag, prompt, placement });
	}

	function save(): void {
		const name = draft.name.trim();
		const prompt = draft.prompt.trim();
		if (!name) {
			error = m.ui_taskssection_il_nome_della_direttiva_non_puo_essere_74b4();
			return;
		}
		if (!prompt) {
			error = m.ui_taskssection_il_prompt_della_direttiva_non_puo_essere_2869();
			return;
		}
		const fields = { name, prompt, description: draft.description.trim(), placement: draft.placement };
		if (draft.id === null) {
			settingsStore.upsertTaskDirective({
				...fields,
				id: newDirectiveId(),
				tag: draft.tag.trim() || (name.length <= 10 ? name : name.slice(0, 10)),
				order: draft.order ?? settingsStore.taskDirectives.length * 10 + 10,
				revision: 1
			});
		} else {
			const existing = settingsStore.taskDirectives.find((d) => d.id === draft.id);
			if (existing) settingsStore.upsertTaskDirective({ ...existing, ...fields, tag: draft.tag.trim() || existing.tag });
		}
		onSaved();
	}

	function dismiss(): void {
		if (refining) refining = false;
		else onCancel();
	}
</script>

<div class="editor" bind:this={root} role="region" aria-label={m.settings_tasks_editor_aria()} use:escapeDismiss={dismiss}>
	<div class="head">
		<IconLibrary />
		<h4>{draft.id === null ? m.stg_tasks_editor_new() : m.stg_tasks_editor_edit()}</h4>
		{@render actions?.()}
	</div>
	<p class="hint">{m.stg_tasks_editor_shared()}</p>
	<div class="pair">
		<label>{m.stg_tasks_editor_name()}
			<input bind:this={nameField} class="ui-input" type="text" value={draft.name} placeholder={m.ui_taskssection_es_verifica_rigorosa_30e1()} oninput={(e) => onEdit({ name: e.currentTarget.value })} />
		</label>
		<label>{m.stg_tasks_editor_tag()}
			<input class="ui-input" type="text" value={draft.tag} placeholder={m.settings_tasks_field_tag_placeholder()} oninput={(e) => onEdit({ tag: e.currentTarget.value })} />
		</label>
	</div>
	<label>{m.stg_tasks_editor_desc()}
		<input class="ui-input" type="text" value={draft.description} placeholder={m.ui_taskssection_spiega_sinteticamente_cosa_impone_la_modalita_2fa8()} oninput={(e) => onEdit({ description: e.currentTarget.value })} />
	</label>
	<span class="label">{m.stg_tasks_editor_prompt()}</span>
	<PromptField
		bind:value={() => draft.prompt, (prompt) => prompt !== draft.prompt && onEdit({ prompt })}
		placeholder={m.settings_tasks_prompt_placeholder()}
		ariaLabel={m.stg_tasks_editor_prompt()}
		onSubmit={save}
		onCancel={dismiss}
	/>
	<div class="position">
		<span class="label">{m.stg_tasks_editor_position()}</span>
		<Segmented
			boxed
			value={draft.placement}
			ariaLabel={m.stg_tasks_editor_position()}
			options={[
				{ value: 'before' as const, label: m.stg_tasks_editor_before() },
				{ value: 'after' as const, label: m.stg_tasks_editor_after() }
			]}
			onChange={(placement) => onEdit({ placement })}
		/>
		<button type="button" class="ui-button ui-button-secondary refine" aria-expanded={refining} onclick={() => (refining = !refining)}>
			<IconSparkles />{m.stg_tasks_editor_refine()}
		</button>
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if refining}
		<DirectiveAi mode="refine" {projects} {project} {draft} onUse={use} onClose={() => (refining = false)} />
	{/if}
	<div class="foot">
		<button type="button" class="ui-button ui-button-secondary" onclick={onCancel}>{m.common_cancel()}</button>
		<button type="button" class="ui-button ui-button-primary" onclick={save}>{m.settings_tasks_save_directive()}</button>
	</div>
</div>

<style>
	.editor { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; padding: 13px 15px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); }
	.head { display: flex; align-items: center; gap: 8px; --icon-size: 15px; }
	h4 { flex: 1; margin: 0; font-size: var(--text-body); font-weight: 600; }
	.hint { margin: 0; color: var(--ink-muted); font-size: var(--text-label); }
	.pair { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 10px; }
	label { display: flex; flex-direction: column; gap: 4px; color: var(--ink-muted); font-size: var(--text-label); }
	.label { color: var(--ink-muted); font-size: var(--text-label); }
	.position { display: flex; align-items: center; gap: var(--space-2); }
	.refine { margin-left: auto; }
	.error { margin: 0; color: var(--warn); font-size: var(--text-label); }
	.foot { display: flex; justify-content: flex-end; gap: var(--space-2); }
</style>
