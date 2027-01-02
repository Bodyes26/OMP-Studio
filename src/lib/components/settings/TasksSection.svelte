<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { IconChevronRight, IconLibrary, IconRename } from '#lib/icons.ts';
	import { directiveDisplayName } from '#lib/stores/taskDirectives.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsBlock from './parts/SettingsBlock.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';
	import ScopeRail from './tasks/ScopeRail.svelte';
	import QueueBlock from './tasks/QueueBlock.svelte';
	import RewriteBlock from './tasks/RewriteBlock.svelte';
	import RoleRow from './tasks/RoleRow.svelte';
	import UndoOverride from './tasks/UndoOverride.svelte';
	import DirectiveLibrary from './tasks/DirectiveLibrary.svelte';
	import { isDefaultOverridden, scopeDefaults, setDefault, undoDefault } from './tasks/taskScope.ts';

	const openProjects = $derived(projectStore.projects.filter((p) => p.canonicalProjectPath !== null));

	let scopeId = $state<string | null>(null);
	let library = $state(false);
	let manageButton = $state<HTMLButtonElement | null>(null);

	// Un progetto chiuso mentre la pagina e' aperta riporta a Globale.
	const project = $derived(openProjects.find((p) => p.id === scopeId) ?? null);
	const values = $derived(scopeDefaults(project));
	const activeNames = $derived(
		settingsStore.taskDirectives
			.filter((d) => !d.hidden && values.selectedDirectiveIds.includes(d.id))
			.map(directiveDisplayName)
	);

	function closeLibrary(): void {
		library = false;
		queueMicrotask(() => manageButton?.focus());
	}
</script>

<SettingsPage section="tasks">
	<ScopeRail projects={openProjects} {project} onSelect={(id) => (scopeId = id)} />

	{#if library}
		<DirectiveLibrary {project} projects={openProjects} onBack={closeLibrary} />
	{:else}
		<QueueBlock projects={openProjects} {project} />
		<RewriteBlock {project} />
		<SettingsBlock title={m.stg_tasks_new()} icon={IconRename}>
			<RoleRow {project} />
			<SettingsRow label={m.stg_tasks_context()} detail={m.stg_tasks_context_detail()}>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={values.includeEditorContext}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(includeEditorContext) => setDefault(project, { includeEditorContext })}
					/>
					{#if project && isDefaultOverridden(project, 'includeEditorContext')}
						<UndoOverride label={m.stg_tasks_context()} onUndo={() => undoDefault(project, 'includeEditorContext')} />
					{/if}
				{/snippet}
			</SettingsRow>
			<div class="directives">
				<button bind:this={manageButton} type="button" onclick={() => (library = true)}>
					<span class="icon"><IconLibrary /></span>
					<strong>{m.stg_tasks_directives()}</strong>
					<span class="chips">
						{#each activeNames as name, i (i)}<span class="chip">{name}</span>{:else}{m.stg_tasks_directives_none()}{/each}
					</span>
					<IconChevronRight />
				</button>
				{#if project && isDefaultOverridden(project, 'selectedDirectiveIds')}
					<UndoOverride label={m.stg_tasks_directives_ids()} onUndo={() => undoDefault(project, 'selectedDirectiveIds')} />
				{/if}
			</div>
		</SettingsBlock>
	{/if}
</SettingsPage>

<style>
	.directives { display: flex; align-items: center; gap: var(--space-2); }
	.directives button {
		display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; min-height: 52px; padding: 8px 0;
		border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--text-body);
		text-align: left; cursor: pointer; --icon-size: 15px;
	}
	.directives button:hover strong { color: var(--brand-ink); }
	.directives button:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.icon { display: inline-flex; color: var(--brand-ink); }
	strong { font-weight: 500; }
	.chips { display: flex; flex: 1; flex-wrap: wrap; gap: 4px; min-width: 0; color: var(--ink-muted); font-size: var(--text-label); }
	.chip { padding: 1px 7px; border: 1px solid var(--line); border-radius: var(--radius-sm); color: var(--ink); }
</style>
