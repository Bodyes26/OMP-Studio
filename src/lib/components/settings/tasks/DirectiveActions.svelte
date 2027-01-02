<!-- Azioni di una direttiva: le stesse sulla riga e nell'editor. -->
<script lang="ts">
	import type { Component } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowDown, IconArrowUp, IconCopy, IconEyeOff, IconLoop, IconPencil, IconTrash, IconViewPreview } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { directiveDisplayName, type TaskDirective } from '#lib/stores/taskDirectives.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';

	let { directive, onEdit, onCopy, onReset, onDelete }: {
		directive: TaskDirective;
		/** Assente nell'editor, dove la direttiva e' gia' aperta. */
		onEdit?: () => void;
		onCopy: () => void;
		onReset: () => void;
		onDelete: () => void;
	} = $props();

	const index = $derived(settingsStore.taskDirectives.findIndex((d) => d.id === directive.id));

	function move(delta: number): void {
		const list = settingsStore.taskDirectives.map((d) => ({ ...d }));
		const target = index + delta;
		if (index < 0 || target < 0 || target >= list.length) return;
		const [moved] = list.splice(index, 1);
		list.splice(target, 0, moved);
		list.forEach((item, i) => (item.order = (i + 1) * 10));
		settingsStore.setTaskDirectives(list);
	}
</script>

{#snippet action(label: string, Icon: Component, run: () => void, disabled = false)}
	<Tooltip text={label}>
		<button type="button" class="ui-button ui-button-ghost" aria-label={`${label}: ${directiveDisplayName(directive)}`} {disabled} onclick={run}><Icon /></button>
	</Tooltip>
{/snippet}

<div class="actions">
	{@render action(m.stg_tasks_dir_up(), IconArrowUp, () => move(-1), index <= 0)}
	{@render action(m.stg_tasks_dir_down(), IconArrowDown, () => move(1), index >= settingsStore.taskDirectives.length - 1)}
	{@render action(
		directive.hidden ? m.stg_tasks_dir_show() : m.stg_tasks_dir_hide(),
		directive.hidden ? IconEyeOff : IconViewPreview,
		() => settingsStore.upsertTaskDirective({ ...directive, hidden: !directive.hidden })
	)}
	{#if onEdit}{@render action(m.stg_tasks_dir_edit(), IconPencil, onEdit)}{/if}
	{@render action(m.stg_tasks_dir_copy(), IconCopy, onCopy)}
	{#if directive.factoryKey}{@render action(m.stg_tasks_dir_reset(), IconLoop, onReset)}{/if}
	{@render action(m.stg_tasks_dir_delete(), IconTrash, onDelete)}
</div>

<style>
	.actions { display: flex; flex: none; gap: 1px; }
	.actions button { width: 26px; height: 26px; padding: 0; justify-content: center; --icon-size: 14px; }
</style>
