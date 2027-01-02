<!-- Elenco dei testi fissi: ordine (trascinamento o frecce), visibilita' e azioni per riga. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { MAX_STATIC_CHIPS, visibleSuggestions, type PromptSuggestion, type SuggestionChipItem } from '#lib/stores/promptSuggestions.ts';
	import { letterChordLabel } from '#lib/agent/composerShortcuts.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import {
		IconArrowDown, IconArrowUp, IconCopy, IconEyeOff, IconGrip, IconRefresh, IconRename, IconTrash, IconViewPreview
	} from '#lib/icons.ts';
	import type { Component } from 'svelte';

	let { chips, activeId, onEdit, onDuplicate, onReset, onDelete }: {
		/** Le chip come le mostra la chat: danno testo nella lingua attiva e numero. */
		chips: SuggestionChipItem[];
		activeId: string | null;
		onEdit: (s: PromptSuggestion) => void;
		onDuplicate: (s: PromptSuggestion) => void;
		onReset: (s: PromptSuggestion) => void;
		onDelete: (s: PromptSuggestion) => void;
	} = $props();

	const items = $derived(settingsStore.promptSuggestions);
	const shown = $derived(visibleSuggestions(items, MAX_STATIC_CHIPS));

	let dragId = $state<string | null>(null);
	let overId = $state<string | null>(null);

	function startDrag(event: PointerEvent, id: string) {
		if (event.button !== 0) return;
		event.preventDefault();
		dragId = id;
		const move = (e: PointerEvent) => {
			const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-suggestion]');
			overId = row?.dataset.suggestion ?? null;
		};
		const stop = (e: Event) => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', stop);
			window.removeEventListener('pointercancel', stop);
			window.removeEventListener('keydown', cancel, true);
			const target = items.findIndex((s) => s.id === overId);
			if (e.type === 'pointerup' && dragId && target >= 0) settingsStore.movePromptSuggestion(dragId, target);
			dragId = overId = null;
		};
		const cancel = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			e.stopPropagation();
			stop(e);
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', stop);
		window.addEventListener('pointercancel', stop);
		window.addEventListener('keydown', cancel, true);
	}
</script>

{#snippet action(label: string, name: string, Icon: Component, onclick: () => void, disabled = false)}
	<Tooltip text={label}>
		<button type="button" class="act ui-press" aria-label={`${label}: ${name}`} {disabled} {onclick}><Icon /></button>
	</Tooltip>
{/snippet}

<ul aria-label={m.settings_suggestions_list_aria()}>
	{#each items as s, index (s.id)}
		{@const slot = shown.findIndex((item) => item.id === s.id)}
		{@const chip = slot >= 0 ? chips[slot] : undefined}
		{@const label = chip?.label ?? s.label}
		<li class:muted={slot < 0} class:active={activeId === s.id} class:over={overId === s.id && dragId !== s.id} class:dragged={dragId === s.id} data-suggestion={s.id}>
			<button type="button" class="grip" aria-label={m.stg_sug_drag({ label })} tabindex="-1" onpointerdown={(e) => startDrag(e, s.id)}><IconGrip /></button>
			<span class="slot">
				{#if chip}<kbd>{letterChordLabel(IS_MAC)}+{chip.shortcutNumber}</kbd>
				{:else}{s.hidden ? m.settings_suggestions_hidden_pill() : m.stg_sug_queued()}{/if}
			</span>
			<button type="button" class="text" onclick={() => onEdit(s)} title={chip?.prompt ?? s.prompt}>
				<span class="name">{label}</span>
				<small>{chip?.prompt ?? s.prompt}</small>
			</button>
			<div class="actions">
				{@render action(m.settings_move_up(), label, IconArrowUp, () => settingsStore.movePromptSuggestion(s.id, index - 1), index === 0)}
				{@render action(m.ui_suggestionssection_sposta_giu_10cf(), label, IconArrowDown, () => settingsStore.movePromptSuggestion(s.id, index + 1), index === items.length - 1)}
				{@render action(
					s.hidden ? m.ui_suggestionssection_mostra_nel_composer_4e18() : m.ui_suggestionssection_nascondi_dal_composer_a7ac(),
					label,
					s.hidden ? IconEyeOff : IconViewPreview,
					() => settingsStore.setPromptSuggestionHidden(s.id, !s.hidden)
				)}
				{@render action(m.settings_suggestions_edit_title(), label, IconRename, () => onEdit(s))}
				{@render action(m.settings_suggestions_duplicate(), label, IconCopy, () => onDuplicate(s))}
				{#if s.factoryKey}{@render action(m.settings_factory_reset(), label, IconRefresh, () => onReset(s))}{/if}
				{@render action(m.ui_suggestionssection_elimina_suggerimento_4996(), label, IconTrash, () => onDelete(s))}
			</div>
		</li>
	{:else}
		<li class="empty">{m.settings_suggestions_empty_note()}</li>
	{/each}
</ul>

<style>
	ul { margin: 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: 12px; min-height: 58px; padding: 6px 0; border-bottom: 1px solid var(--line); }
	li.active, li.over { background: var(--bg-hover); }
	li.dragged { opacity: 0.45; }
	.empty { justify-content: center; color: var(--ink-muted); font-size: var(--text-label); }
	.grip, .act {
		display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px;
		padding: 0; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink-muted); cursor: pointer;
		--icon-size: 14px;
	}
	.grip { cursor: grab; touch-action: none; }
	.act:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
	.act:disabled { opacity: 0.3; cursor: default; }
	.slot { flex: none; width: 56px; color: var(--ink-muted); font-size: var(--text-caption); }
	kbd { font-family: var(--font-mono); font-size: var(--text-caption); }
	.text {
		display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; padding: 0; border: 0;
		background: transparent; color: var(--ink); font: inherit; text-align: left; cursor: pointer;
	}
	.name { font-size: var(--text-body); font-weight: 500; }
	small { overflow: hidden; color: var(--ink-muted); font-size: var(--text-label); text-overflow: ellipsis; white-space: nowrap; }
	.muted .name, .muted small { color: var(--ink-faint); }
	.actions { display: flex; flex: none; gap: 2px; }
</style>
