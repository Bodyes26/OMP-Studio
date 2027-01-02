<!-- Creazione e modifica di un testo fisso, sopra l'elenco. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import PromptField from '#lib/ui/PromptField.svelte';
	import { escapeDismiss } from '#lib/ui/escapeDismiss.ts';
	import { IconCheck, IconClose, IconCopy, IconRefresh, IconTrash } from '#lib/icons.ts';
	import { trayFold } from '#lib/agent/motion.ts';
	import { LABEL_MAX, type SuggestionDraft } from './draft.ts';

	let { draft = $bindable(), factory, onSave, onCancel, onDuplicate, onReset, onDelete }: {
		draft: SuggestionDraft;
		/** Il testo in modifica e' uno di quelli di fabbrica: si puo' ripristinare. */
		factory: boolean;
		onSave: () => void;
		onCancel: () => void;
		onDuplicate: () => void;
		onReset: () => void;
		onDelete: () => void;
	} = $props();

	let error = $state<string | null>(null);
	let labelInput = $state<HTMLInputElement | null>(null);

	$effect(() => {
		labelInput?.focus();
	});

	function save() {
		const label = draft.label.trim();
		if (!label) error = m.settings_suggestions_err_label_empty();
		else if (label.length > LABEL_MAX) error = m.settings_suggestions_err_label_long();
		else if (!draft.prompt.trim()) error = m.settings_suggestions_err_prompt_empty();
		else onSave();
	}
</script>

<div class="editor" role="region" aria-label={m.settings_suggestions_editor_aria()} transition:trayFold use:escapeDismiss={onCancel}>
	<div class="head">
		<h4>{draft.id === null ? m.settings_suggestions_create_title() : m.settings_suggestions_edit_title()}</h4>
		{#if draft.id !== null}
			<button type="button" class="ui-button ui-button-ghost" onclick={onDuplicate}><IconCopy />{m.settings_suggestions_duplicate()}</button>
			{#if factory}<button type="button" class="ui-button ui-button-ghost" onclick={onReset}><IconRefresh />{m.settings_factory_reset()}</button>{/if}
			<button type="button" class="ui-button ui-button-ghost" onclick={onDelete}><IconTrash />{m.ui_suggestionssection_elimina_suggerimento_4996()}</button>
		{/if}
		<button type="button" class="ui-button ui-button-ghost close" onclick={onCancel} aria-label={m.common_cancel()}><IconClose /></button>
	</div>

	<label>
		<span class="field">
			{m.settings_suggestions_label_field()}
			<span class="count" class:limit={draft.label.length >= LABEL_MAX}>{draft.label.length}/{LABEL_MAX}</span>
		</span>
		<input
			bind:this={labelInput}
			type="text"
			class="ui-input"
			maxlength={LABEL_MAX}
			value={draft.label}
			placeholder={m.ui_suggestionssection_es_procedi_spiega_verifica_094c()}
			oninput={(e) => {
				draft.label = e.currentTarget.value;
				draft.dirty = true;
				error = null;
			}}
		/>
	</label>

	<span class="field">{m.settings_suggestions_prompt_field()}</span>
	<PromptField
		bind:value={
			() => draft.prompt,
			(value) => {
				if (value === draft.prompt) return;
				draft.prompt = value;
				draft.dirty = true;
				error = null;
			}
		}
		placeholder={m.settings_suggestions_prompt_placeholder()}
		ariaLabel={m.settings_suggestions_prompt_field()}
		onSubmit={save}
		{onCancel}
	/>

	{#if error}<p class="error" role="alert">{error}</p>{/if}

	<div class="foot">
		<button type="button" class="ui-button ui-button-primary" onclick={save}><IconCheck />{m.settings_suggestions_save()}</button>
		<button type="button" class="ui-button ui-button-ghost" onclick={onCancel}>{m.common_cancel()}</button>
	</div>
</div>

<style>
	.editor { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-raised); }
	.head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	h4 { margin: 0 auto 0 0; font-size: var(--text-body); font-weight: 600; }
	label { display: flex; flex-direction: column; gap: 4px; }
	.field { display: flex; justify-content: space-between; color: var(--ink-muted); font-size: var(--text-label); }
	.count { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
	.count.limit { color: var(--danger); }
	.error { margin: 0; color: var(--danger); font-size: var(--text-label); }
	.foot { display: flex; gap: var(--space-2); }
</style>
