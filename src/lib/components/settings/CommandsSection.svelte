<!-- Impostazioni > Comandi: cosa tenere accanto al messaggio, con il catalogo completo. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
	import type { AgentSession } from '#lib/agent/session.svelte.ts';
	import { COMMAND_MANIFEST } from '#lib/agent/commandCatalog/manifest/index.ts';
	import type { CommandCategory, ComposerForm, ComposerLayout, ComposerZone } from '#lib/agent/commandCatalog/types.ts';
	import {
		ZONES, dropPin, itemsInZone, layoutToSave, movePin, pin, placementsFor, resolveLayout, suggestedPlacement, unpin
	} from '#lib/agent/commandCatalog/layout.ts';
	import { matchesCommandSearch, resolveCommandText } from '#lib/agent/commandCatalog/text.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Select from '#lib/ui/Select.svelte';
	import { IconClose, IconGrip, IconLock, IconSearch } from '#lib/icons.ts';
	import SettingsPage from './parts/SettingsPage.svelte';
	import CommandDetail from './commands/CommandDetail.svelte';
	import CommandIcon from './commands/CommandIcon.svelte';
	import CommandList from './commands/CommandList.svelte';
	import ComposerPreview from './commands/ComposerPreview.svelte';
	import NewCommands from './commands/NewCommands.svelte';
	import { CATEGORY_LABELS } from './commands/commandText.ts';
	import { startDrag, type DragState } from './commands/drag.ts';

	type Filter = 'all' | 'pinned' | 'available';

	const entries = new Map(COMMAND_MANIFEST.map((entry) => [entry.id, entry]));

	let query = $state('');
	let filter = $state<Filter>('all');
	let category = $state<CommandCategory | 'all'>('all');
	let chosenId = $state('loop');
	let drag = $state<DragState | null>(null);
	let confirmReset = $state(false);

	const layout = $derived(resolveLayout(settingsStore.composerLayout, COMMAND_MANIFEST));
	const pinnedIds = $derived(new Set(layout.pinned.map((p) => p.id)));

	const hits = $derived.by(() => {
		const pool =
			filter === 'pinned'
				? ZONES.flatMap((zone) => itemsInZone(layout, zone)).flatMap((p) => entries.get(p.id) ?? [])
				: COMMAND_MANIFEST;
		return pool.filter(
			(entry) =>
				(category === 'all' || entry.category === category) &&
				(filter !== 'available' || (placementsFor(entry).length > 0 && !pinnedIds.has(entry.id))) &&
				matchesCommandSearch(entry, query)
		);
	});
	const selected = $derived(hits.find((entry) => entry.id === chosenId) ?? hits[0] ?? null);

	// Builtin del runtime omp assenti dal catalogo curato.
	const newCommands = $derived.by(() => {
		const project = projectStore.activeProject;
		const lane = project ? sessionRegistry.getLaneSession(project.id, project.lane.laneId) : null;
		const session = (lane ??
			sessionRegistry.getAllSessions().find((s) => (s as AgentSession).availableCommands?.length)) as AgentSession | undefined;
		return (session?.availableCommands ?? []).filter((cmd) => cmd.source === 'builtin' && !entries.has(cmd.name));
	});

	function save(next: ComposerLayout) {
		settingsStore.setComposerLayout(layoutToSave(next, settingsStore.composerLayout, COMMAND_MANIFEST));
	}

	function remove(id: string) {
		if (!entries.get(id)?.locked) save(unpin(layout, COMMAND_MANIFEST, id));
	}

	function toggle(id: string) {
		chosenId = id;
		if (pinnedIds.has(id)) return remove(id);
		const entry = entries.get(id);
		const placement = entry && suggestedPlacement(entry);
		if (placement) save(pin(layout, COMMAND_MANIFEST, id, placement));
	}

	/** La forma resta quella attuale se la zona di arrivo la consente. */
	function setZone(id: string, zone: ComposerZone) {
		const entry = entries.get(id);
		const current = layout.pinned.find((p) => p.id === id);
		if (!entry || !current || current.zone === zone) return;
		const options = placementsFor(entry).filter((p) => p.zone === zone);
		const placement = options.find((p) => p.form === current.form) ?? options[0];
		if (placement) save(dropPin(layout, COMMAND_MANIFEST, id, placement, null));
	}

	function setForm(id: string, form: ComposerForm) {
		const current = layout.pinned.find((p) => p.id === id);
		if (!current) return;
		const index = itemsInZone(layout, current.zone).findIndex((p) => p.id === id);
		save(movePin(layout, COMMAND_MANIFEST, id, { zone: current.zone, form }, index));
	}

	function shift(id: string, delta: -1 | 1) {
		const current = layout.pinned.find((p) => p.id === id);
		if (!current) return;
		// Il contesto sta sul bordo superiore: non conta fra i vicini.
		const order = itemsInZone(layout, current.zone);
		const visible = order.filter((p) => p.id !== 'ctl.context');
		const neighbour = visible[visible.findIndex((p) => p.id === id) + delta];
		if (!neighbour) return;
		save(movePin(layout, COMMAND_MANIFEST, id, current, order.findIndex((p) => p.id === neighbour.id)));
	}

	function dragStart(event: PointerEvent, id: string, fromPreview: boolean) {
		const entry = entries.get(id);
		if (!entry) return;
		startDrag(event, {
			entry,
			form: layout.pinned.find((p) => p.id === id)?.form,
			fromPreview,
			onState: (state) => {
				drag = state;
				if (state) chosenId = id;
			},
			onDrop: (result) => {
				if (result.kind === 'remove') remove(id);
				else save(dropPin(layout, COMMAND_MANIFEST, id, result.placement, result.beforeId));
			}
		});
	}

	function clearFilters() {
		query = '';
		filter = 'all';
		category = 'all';
	}

	/** Dall'anteprima si sceglie anche cio' che i filtri stanno nascondendo. */
	function choose(id: string) {
		if (!hits.some((entry) => entry.id === id)) clearFilters();
		chosenId = id;
	}
</script>

<SettingsPage section="commands">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirmReset = true)}>{m.stg_reset()}</button>
	{/snippet}

	<div class="commands">
		<ComposerPreview
			{layout}
			{entries}
			selectedId={selected?.id ?? null}
			{drag}
			onSelect={choose}
			onRemove={remove}
			onShift={shift}
			onDragStart={(event, id) => dragStart(event, id, true)}
		/>

		<div class="tools">
			<label class="search">
				<IconSearch />
				<input type="text" bind:value={query} placeholder={m.stg_cmd_search()} aria-label={m.stg_cmd_search()} />
				<span class="count">{hits.length}</span>
				{#if query}
					<button type="button" aria-label={m.file_tree_clear_search()} onclick={() => (query = '')}><IconClose /></button>
				{/if}
			</label>
			<Segmented
				boxed
				ariaLabel={m.stg_commands_label()}
				value={filter}
				options={[
					{ value: 'all' as const, label: m.stg_cmd_filter_all() },
					{ value: 'pinned' as const, label: m.stg_cmd_filter_pinned() },
					{ value: 'available' as const, label: m.stg_cmd_filter_available() }
				]}
				onChange={(value) => (filter = value)}
			/>
			<Select
				ariaLabel={m.stg_cmd_category()}
				value={category}
				options={[
					{ value: 'all', label: m.stg_cmd_all_categories() },
					...Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value: value as CommandCategory, label: label() }))
				]}
				onChange={(value) => (category = value)}
			/>
		</div>

		<div class="split">
			<CommandList
				entries={hits}
				{query}
				{pinnedIds}
				selectedId={selected?.id ?? null}
				onSelect={(id) => (chosenId = id)}
				onToggle={toggle}
				onDragStart={(event, id) => dragStart(event, id, false)}
				onClearFilters={clearFilters}
			/>
			{#if selected}
				<CommandDetail entry={selected} {layout} onToggle={toggle} onZone={setZone} onForm={setForm} onShift={shift} />
			{/if}
		</div>

		<p class="tip"><IconGrip />{m.stg_cmd_tip()} <IconLock />{m.stg_cmd_tip_locked()}</p>
	</div>

	{#if newCommands.length}<NewCommands commands={newCommands} />{/if}
</SettingsPage>

{#if drag}
	{@const entry = entries.get(drag.id)}
	{#if entry}
		<div class="ghost" class:removing={drag.removing} style:left="{drag.x + 12}px" style:top="{drag.y + 12}px">
			<CommandIcon icon={entry.icon} />
			{drag.removing ? m.stg_cmd_drop_remove() : resolveCommandText(entry).title}
		</div>
	{/if}
{/if}

<ConfirmDialog
	open={confirmReset}
	title={m.settings_commands_reset_confirm_title()}
	message={m.settings_commands_reset_confirm_desc()}
	confirmLabel={m.settings_commands_reset_confirm_action()}
	tone="danger"
	onConfirm={() => {
		settingsStore.reset('commands');
		clearFilters();
		confirmReset = false;
	}}
	onCancel={() => (confirmReset = false)}
/>

<style>
	.commands { display: flex; flex-direction: column; gap: var(--space-3); container-type: inline-size; }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	.search { display: flex; flex: 1; align-items: center; gap: 8px; min-width: 200px; height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: var(--radius-md); background: var(--bg-base); color: var(--ink-muted); --icon-size: 14px; }
	.search:focus-within { border-color: var(--brand); }
	.search input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; color: var(--ink); font: inherit; font-size: var(--text-body); }
	.search button { display: inline-flex; padding: 2px; border: 0; background: transparent; color: var(--ink-muted); cursor: pointer; }
	.count { font-size: var(--text-caption); font-variant-numeric: tabular-nums; }
	.split { display: grid; grid-template-columns: minmax(180px, 1fr) minmax(0, 1.8fr); grid-template-rows: 300px; gap: var(--space-4); }
	@container (max-width: 560px) {
		.split { grid-template-columns: minmax(0, 1fr); grid-template-rows: 220px 300px; }
	}
	.tip { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; color: var(--ink-muted); font-size: var(--text-caption); --icon-size: 12px; }
	.ghost { position: fixed; z-index: var(--z-toast); display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 1px solid var(--line-strong); border-radius: var(--radius-md); background: var(--bg-raised); box-shadow: var(--shadow-overlay); color: var(--ink); font-size: var(--text-label); white-space: nowrap; pointer-events: none; }
	.ghost.removing { color: var(--danger); }
</style>
