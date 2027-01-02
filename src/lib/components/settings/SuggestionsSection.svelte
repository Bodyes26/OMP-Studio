<!-- Impostazioni > Suggerimenti: anteprima, testi fissi e proposte del modello. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import {
		FACTORY_SUGGESTIONS,
		composeSuggestionChips,
		visibleSuggestions,
		type PromptSuggestion
	} from '#lib/stores/promptSuggestions.ts';
	import SuggestionChips from '#lib/agent/components/SuggestionChips.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { IconClose, IconComment, IconPlus, IconSparkles } from '#lib/icons.ts';
	import SettingsBlock from './parts/SettingsBlock.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import DynamicSuggestions from './suggestions/DynamicSuggestions.svelte';
	import GenerateFromChats from './suggestions/GenerateFromChats.svelte';
	import SuggestionEditor from './suggestions/SuggestionEditor.svelte';
	import SuggestionList from './suggestions/SuggestionList.svelte';
	import { LABEL_MAX, newSuggestionId, type SuggestionDraft } from './suggestions/draft.ts';

	const chips = $derived(composeSuggestionChips(visibleSuggestions(settingsStore.promptSuggestions), []));
	const missingFactory = $derived(
		FACTORY_SUGGESTIONS.filter((f) => !settingsStore.promptSuggestions.some((s) => s.id === f.id || s.factoryKey === f.factoryKey))
	);

	let preview = $state('');
	let draft = $state<SuggestionDraft | null>(null);
	let generating = $state(false);
	let added = $state(0);
	let confirm = $state<{ title: string; action: string; run: () => void } | null>(null);

	const edited = $derived(settingsStore.promptSuggestions.find((s) => s.id === draft?.id) ?? null);

	/** Cambiare pannello non butta via in silenzio una bozza modificata. */
	function leaveDraft(next: () => void) {
		if (!draft?.dirty) return next();
		confirm = { title: m.stg_sug_discard_title(), action: m.stg_sug_discard(), run: next };
	}

	function open(next: SuggestionDraft) {
		leaveDraft(() => {
			generating = false;
			added = 0;
			draft = next;
		});
	}

	/** Un preset mai toccato si modifica nella lingua attiva, come lo si legge. */
	function shown(s: PromptSuggestion) {
		const chip = composeSuggestionChips([s], [])[0];
		return { label: chip.label, prompt: chip.prompt };
	}

	const edit = (s: PromptSuggestion) => open({ id: s.id, ...shown(s), dirty: false });

	function duplicate(s: PromptSuggestion) {
		const { label, prompt } = shown(s);
		const copy = m.ui_ts_settings_value1_copia_ebaf({ value1: label.slice(0, 20).trim() });
		open({ id: null, label: copy.slice(0, LABEL_MAX), prompt, dirty: false });
	}

	function reset(s: PromptSuggestion) {
		const key = s.factoryKey;
		if (!key) return;
		confirm = {
			title: m.stg_sug_reset_title({ label: shown(s).label }),
			action: m.stg_reset(),
			run: () => {
				settingsStore.resetPromptSuggestionToFactory(key);
				settingsStore.setPromptSuggestionHidden(s.id, false);
				if (draft?.id === s.id) draft = null;
			}
		};
	}

	function remove(s: PromptSuggestion) {
		confirm = {
			title: m.stg_sug_delete_title({ label: shown(s).label }),
			action: m.ui_suggestionssection_elimina_suggerimento_4996(),
			run: () => {
				settingsStore.deletePromptSuggestion(s.id);
				if (draft?.id === s.id) draft = null;
				preview = '';
			}
		};
	}

	function save() {
		if (!draft) return;
		const { id, label, prompt } = draft;
		const existing = settingsStore.promptSuggestions.find((s) => s.id === id);
		settingsStore.upsertPromptSuggestion(
			existing
				? { ...existing, label, prompt }
				: {
						id: newSuggestionId(),
						factoryKey: null,
						label,
						prompt,
						order: Math.max(0, ...settingsStore.promptSuggestions.map((s) => s.order)) + 10,
						hidden: false
					}
		);
		draft = null;
		preview = '';
	}

	function restoreMissing() {
		for (const factory of missingFactory) {
			if (factory.factoryKey) settingsStore.resetPromptSuggestionToFactory(factory.factoryKey);
		}
	}
</script>

<SettingsPage section="suggestions">
	{#snippet actions()}
		<Switch
			checked={settingsStore.suggestions.enabled}
			ariaLabel={m.stg_sug_all()}
			onChange={(enabled) => settingsStore.patchSuggestions({ enabled })}
		/>
	{/snippet}

	{#if !settingsStore.suggestions.enabled}
		<p class="note" role="status">{m.stg_sug_off()}</p>
	{:else}
		<SettingsBlock title={m.stg_sug_preview()} icon={IconComment} detail={m.stg_sug_preview_hint()}>
			<div class="preview">
				<SuggestionChips {chips} onSelect={(prompt: string) => (preview = prompt)} />
				<div class="field">
					<span class:filled={preview} role="status">{preview || m.stg_cmd_fake_placeholder()}</span>
					{#if preview}
						<button type="button" class="ui-button ui-button-ghost" aria-label={m.stg_sug_preview_clear()} onclick={() => (preview = '')}><IconClose /></button>
					{/if}
				</div>
			</div>
		</SettingsBlock>

		<SettingsBlock title={m.settings_suggestions_fixed_title()} detail={m.stg_sug_fixed_desc()}>
			{#snippet actions()}
				<button type="button" class="ui-button ui-button-secondary" onclick={() => leaveDraft(() => { draft = null; added = 0; generating = true; })}>
					<IconSparkles />{m.stg_sug_generate()}
				</button>
				<button type="button" class="ui-button ui-button-secondary" onclick={() => open({ id: null, label: '', prompt: '', dirty: false })}>
					<IconPlus />{m.settings_suggestions_new()}
				</button>
			{/snippet}
			<div class="fixed">
				{#if generating}
					<GenerateFromChats
						onClose={() => (generating = false)}
						onAdded={(count) => {
							generating = false;
							added = count;
						}}
					/>
				{/if}
				{#if added}<p class="note" role="status">{m.stg_sug_added({ count: added })}</p>{/if}
				{#if draft}
					{#key draft}
						<SuggestionEditor
							bind:draft
							factory={Boolean(edited?.factoryKey)}
							onSave={save}
							onCancel={() => (draft = null)}
							onDuplicate={() => edited && duplicate(edited)}
							onReset={() => edited && reset(edited)}
							onDelete={() => edited && remove(edited)}
						/>
					{/key}
				{/if}
				<SuggestionList {chips} activeId={draft?.id ?? null} onEdit={edit} onDuplicate={duplicate} onReset={reset} onDelete={remove} />
				{#if missingFactory.length}
					<button type="button" class="ui-button ui-button-ghost restore" onclick={restoreMissing}>{m.stg_sug_restore_factory()}</button>
				{/if}
			</div>
		</SettingsBlock>

		<DynamicSuggestions />
	{/if}
</SettingsPage>

<ConfirmDialog
	open={confirm !== null}
	title={confirm?.title ?? ''}
	confirmLabel={confirm?.action ?? ''}
	tone="danger"
	onConfirm={() => {
		const run = confirm?.run;
		confirm = null;
		run?.();
	}}
	onCancel={() => (confirm = null)}
/>

<style>
	.note { margin: 0; color: var(--ink-muted); font-size: var(--text-label); }
	.preview { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-3); }
	.field { display: flex; align-items: center; gap: var(--space-2); min-height: 48px; padding: 0 14px; border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-raised); }
	.field span { flex: 1; color: var(--ink-faint); font-size: var(--text-body); white-space: pre-wrap; }
	.field span.filled { color: var(--ink); }
	.fixed { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
	.restore { align-self: flex-start; }
</style>
