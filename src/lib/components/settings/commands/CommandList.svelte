<!-- Elenco dei comandi trovati: selezione, fissaggio rapido e trascinamento. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { CommandManifestEntry } from '#lib/agent/commandCatalog/types.ts';
	import { placementsFor } from '#lib/agent/commandCatalog/layout.ts';
	import { resolveCommandText } from '#lib/agent/commandCatalog/text.ts';
	import { matchBands } from '#lib/matchBands.ts';
	import { phraseHits } from '#lib/textHits.ts';
	import { IconBook, IconLock, IconPin, IconPlus } from '#lib/icons.ts';
	import CommandIcon from './CommandIcon.svelte';
	import { slashName } from './commandText.ts';

	let { entries, query, pinnedIds, selectedId, onSelect, onToggle, onDragStart, onClearFilters }: {
		entries: CommandManifestEntry[];
		query: string;
		pinnedIds: Set<string>;
		selectedId: string | null;
		onSelect: (id: string) => void;
		onToggle: (id: string) => void;
		onDragStart: (event: PointerEvent, id: string) => void;
		onClearFilters: () => void;
	} = $props();
</script>

<ul aria-label={m.stg_cmd_list_aria()}>
	{#each entries as entry (entry.id)}
		{@const title = resolveCommandText(entry).title}
		{@const slash = slashName(entry)}
		{@const pinnable = placementsFor(entry).length > 0}
		{@const pinned = pinnedIds.has(entry.id)}
		<li class:chosen={selectedId === entry.id}>
			<button
				type="button"
				class="name"
				aria-current={selectedId === entry.id}
				title={pinnable ? undefined : m.settings_commands_cannot_pin()}
				onclick={() => onSelect(entry.id)}
				onpointerdown={(e) => onDragStart(e, entry.id)}
			>
				<CommandIcon icon={entry.icon} />
				<span class="copy">
					<span use:matchBands={phraseHits(query, title)}>{title}</span>
					{#if slash}<small use:matchBands={phraseHits(query, slash)}>{slash}</small>{/if}
				</span>
			</button>
			<button
				type="button"
				class="pin ui-press"
				class:pinned
				disabled={entry.locked || !pinnable}
				aria-label={`${entry.locked ? m.settings_commands_locked_badge() : !pinnable ? m.stg_cmd_catalog_only() : pinned ? m.settings_commands_item_unpin() : m.settings_commands_quick_pin()}: ${title}`}
				onclick={() => onToggle(entry.id)}
			>
				{#if entry.locked}<IconLock />{:else if !pinnable}<IconBook />{:else if pinned}<IconPin />{:else}<IconPlus />{/if}
			</button>
		</li>
	{:else}
		<li class="empty" role="status">
			<p>{m.settings_commands_search_empty()}</p>
			<small>{m.settings_commands_search_empty_hint()}</small>
			<button type="button" class="ui-button ui-button-ghost" onclick={onClearFilters}>{m.stg_cmd_clear_filters()}</button>
		</li>
	{/each}
</ul>

<style>
	ul { margin: 0; padding: 0 4px 0 0; list-style: none; overflow-y: auto; min-height: 0; }
	li { display: flex; align-items: center; gap: 4px; min-height: 34px; border-radius: var(--radius-md); }
	li:hover { background: var(--bg-hover); }
	li.chosen { background: var(--bg-active); }
	.name { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; padding: 4px 8px; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--text-body); text-align: left; cursor: pointer; --icon-size: 14px; user-select: none; }
	.copy { display: flex; flex-direction: column; min-width: 0; }
	.copy > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
	small { color: var(--ink-muted); font-family: var(--font-mono); font-size: var(--text-caption); }
	.pin { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink-muted); cursor: pointer; --icon-size: 13px; }
	.pin.pinned { color: var(--brand-ink); }
	.pin:disabled { cursor: default; color: var(--ink-faint); }
	.empty { flex-direction: column; align-items: flex-start; padding: var(--space-3) 8px; }
	.empty:hover { background: transparent; }
	.empty p { margin: 0; font-size: var(--text-body); font-weight: 500; }
</style>
