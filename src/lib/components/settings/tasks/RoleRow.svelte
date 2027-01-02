<!-- Ruolo e ragionamento dei nuovi task, in un solo selettore a due colonne. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { modelSettingsStore, STANDARD_ROLES } from '#lib/stores/modelSettings.svelte.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import { IconBrain, IconCheck, IconChevronDown } from '#lib/icons.ts';
	import { escapeDismiss } from '#lib/ui/escapeDismiss.ts';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import UndoOverride from './UndoOverride.svelte';
	import { levelInfo, OFFERED_LEVELS } from './levels.ts';
	import { isDefaultOverridden, scopeDefaults, setDefault, undoDefault } from './taskScope.ts';

	let { project }: { project: Project | null } = $props();

	let open = $state(false);
	const value = $derived(scopeDefaults(project));
	const role = $derived(modelSettingsStore.roleInfo(value.role));
	const level = $derived(levelInfo(value.thinkingLevel).label);
	const panelId = $props.id();
</script>

<div class="wrap" use:escapeDismiss={open ? () => (open = false) : undefined}>
	<SettingsRow label={m.stg_tasks_role()} detail={m.stg_tasks_role_detail()}>
		{#snippet control()}
			<button type="button" class="ui-button ui-button-secondary" aria-expanded={open} aria-controls={open ? panelId : undefined}
				aria-label={`${m.stg_tasks_role()}: ${role.label}, ${level}`} onclick={() => (open = !open)}>
				<role.icon />{role.label}
				{#if isDefaultOverridden(project, 'role')}<i class="edited"></i>{/if}
				<span class="sep"></span>
				<IconBrain />{level}
				{#if isDefaultOverridden(project, 'thinkingLevel')}<i class="edited"></i>{/if}
				<IconChevronDown />
			</button>
		{/snippet}
		{#snippet below()}
			{#if open}
				<div class="chooser" id={panelId}>
					<div class="columns">
						<div role="group" aria-label={m.stg_tasks_role_column()}>
							<div class="head">
								<strong>{m.stg_tasks_role_column()}</strong>
								{#if project && isDefaultOverridden(project, 'role')}
									<UndoOverride label={m.stg_tasks_role_column()} onUndo={() => undoDefault(project, 'role')} />
								{/if}
							</div>
							{#each STANDARD_ROLES as item (item.id)}
								{@const info = modelSettingsStore.roleInfo(item.id)}
								<button type="button" class="option" aria-pressed={value.role === item.id} onclick={() => setDefault(project, { role: item.id })}>
									<info.icon />{info.label}
									{#if value.role === item.id}<span class="check"><IconCheck /></span>{/if}
								</button>
							{/each}
						</div>
						<div role="group" aria-label={m.stg_tasks_think_column()}>
							<div class="head">
								<strong>{m.stg_tasks_think_column()}</strong>
								{#if project && isDefaultOverridden(project, 'thinkingLevel')}
									<UndoOverride label={m.stg_tasks_think_column()} onUndo={() => undoDefault(project, 'thinkingLevel')} />
								{/if}
							</div>
							{#each OFFERED_LEVELS as id (id)}
								{@const item = levelInfo(id)}
								<button type="button" class="option" aria-pressed={value.thinkingLevel === id} onclick={() => setDefault(project, { thinkingLevel: id })}>
									{#if item.icon}<item.icon />{/if}{item.label}
									{#if value.thinkingLevel === id}<span class="check"><IconCheck /></span>{/if}
								</button>
							{/each}
						</div>
					</div>
					<p>{m.stg_tasks_role_note()}</p>
				</div>
			{/if}
		{/snippet}
	</SettingsRow>
</div>

<style>
	/* L'involucro per Esc non deve togliere il filo della riga. */
	.wrap > :global(.row) { border-bottom: 1px solid var(--line); }
	.edited { width: 6px; height: 6px; border-radius: var(--radius-full); background: var(--brand); }
	.sep { width: 1px; height: 16px; background: var(--line-strong); }
	.chooser { margin-bottom: 10px; padding: 10px 14px; border: 1px solid var(--line); border-radius: var(--radius-lg); }
	.columns { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
	.head { display: flex; align-items: center; justify-content: space-between; min-height: 28px; font-size: var(--text-label); }
	.option {
		display: flex; align-items: center; gap: 8px; width: 100%; min-height: 30px; padding: 4px 8px;
		border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink);
		font: inherit; font-size: var(--text-body); text-align: left; cursor: pointer; --icon-size: 14px;
	}
	.option:hover { background: var(--bg-hover); }
	.option:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.option[aria-pressed='true'] { background: var(--bg-active); }
	.check { display: inline-flex; margin-left: auto; color: var(--brand-ink); }
	p { margin: 8px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
</style>
