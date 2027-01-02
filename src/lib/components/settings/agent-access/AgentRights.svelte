<!-- Cosa puo' fare un agente e in quali progetti (R-AGA-05, R-AGA-20, R-AGA-21). -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { AGENT_SCOPES } from '#lib/agentAccess/store.svelte.ts';
	import type { AgentScope } from '#lib/agentAccess/protocol.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { IconChevronDown, IconChevronRight, IconClose, IconFolder, IconFolderCog, IconListPlus, IconPlus, IconViewPreview } from '#lib/icons.ts';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import { LEVEL_SCOPES, levelOf, toggleScope, type Level } from './agentSetup.ts';

	let { scopes, projects: chosen, allProjects, disabled = false, confirmName, onChange }: {
		scopes: AgentScope[];
		projects: string[];
		allProjects: boolean;
		disabled?: boolean;
		/** Client gia' esistente: allargarlo a tutti i progetti chiede conferma (R-AGA-20). */
		confirmName?: string;
		onChange: (scopes: AgentScope[], projects: string[], allProjects: boolean) => void;
	} = $props();

	const levels: { id: Level; icon: typeof IconFolder; label: () => string; text: () => string }[] = [
		{ id: 'read', icon: IconViewPreview, label: m.stg_agents_level_read, text: m.stg_agents_level_read_text },
		{ id: 'work', icon: IconListPlus, label: m.stg_agents_level_work, text: m.stg_agents_level_work_text },
		{ id: 'all', icon: IconFolderCog, label: m.stg_agents_level_all, text: m.stg_agents_level_all_text }
	];
	const scopeLabels: Record<AgentScope, () => string> = {
		read: m.agent_access_scope_read,
		queue: m.agent_access_scope_queue,
		start: m.agent_access_scope_start,
		answer: m.agent_access_scope_answer,
		present: m.agent_access_scope_present,
		manage: m.agent_access_scope_manage
	};

	const level = $derived(levelOf(scopes));
	let detailed = $state<boolean | null>(null);
	/** Permessi personalizzati: i singoli si vedono subito. */
	const showSingle = $derived(detailed ?? (level === null && scopes.length > 0));

	const open = $derived(projectStore.localProjects.filter((project) => project.canonicalProjectPath && !project.external));
	const available = $derived(open.filter((project) => !chosen.includes(project.id)));
	let picking = $state(false);
	let query = $state('');
	const matches = $derived(available.filter((project) => project.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
	let widening = $state(false);

	/** Un progetto ammesso ma non aperto resta elencato, per poterlo togliere. */
	function projectName(id: string): string {
		const name = projectStore.projects.find((project) => project.id === id)?.name ?? id;
		return open.some((project) => project.id === id) ? name : m.agent_access_project_closed({ project: name });
	}

	function setAll(value: 'some' | 'all'): void {
		const all = value === 'all';
		if (all === allProjects) return;
		picking = false;
		if (all && confirmName !== undefined) widening = true;
		else onChange(scopes, chosen, all);
	}
</script>

<section>
	<h4>{m.stg_agents_rights()}</h4>
	<div class="levels" role="radiogroup" aria-label={m.stg_agents_rights()}>
		{#each levels as item (item.id)}
			<button type="button" role="radio" aria-checked={level === item.id} {disabled} onclick={() => onChange([...LEVEL_SCOPES[item.id]], chosen, allProjects)}>
				<item.icon /><strong>{item.label()}</strong><small>{item.text()}</small>
			</button>
		{/each}
	</div>
	<button type="button" class="ui-button ui-button-ghost more" aria-expanded={showSingle} onclick={() => (detailed = !showSingle)}>
		{#if showSingle}<IconChevronDown />{:else}<IconChevronRight />{/if}{m.stg_agents_single()}
	</button>
	{#if showSingle}
		<div>
			{#each AGENT_SCOPES as scope (scope)}
				<SettingsRow label={scopeLabels[scope]()} detail={scope === 'answer' ? m.agent_access_scope_answer_hint() : undefined}>
					{#snippet control({ labelId, detailId })}
						<Switch
							checked={scopes.includes(scope)}
							{disabled}
							ariaLabelledBy={labelId}
							ariaDescribedBy={detailId}
							onChange={(on) => onChange(toggleScope(scopes, scope, on), chosen, allProjects)}
						/>
					{/snippet}
				</SettingsRow>
			{/each}
		</div>
	{/if}
</section>

<section>
	<div class="head">
		<h4>{m.stg_agents_where_projects()}</h4>
		<Segmented
			boxed
			{disabled}
			ariaLabel={m.stg_agents_where_projects()}
			value={allProjects ? 'all' : 'some'}
			options={[{ value: 'some' as const, label: m.stg_agents_some() }, { value: 'all' as const, label: m.stg_agents_all() }]}
			onChange={setAll}
		/>
	</div>
	{#if allProjects}
		<p>{m.agent_access_projects_all_hint()}</p>
	{:else}
		<div class="chips">
			{#each chosen as id (id)}
				<span><IconFolder />{projectName(id)}
					<button type="button" {disabled} aria-label={m.stg_agents_remove_project({ project: projectName(id) })} onclick={() => onChange(scopes, chosen.filter((item) => item !== id), false)}><IconClose /></button>
				</span>
			{/each}
			<button type="button" class="ui-button ui-button-ghost" aria-expanded={picking} disabled={disabled || available.length === 0} onclick={() => { picking = !picking; query = ''; }}>
				<IconPlus />{m.stg_agents_add_project()}
			</button>
		</div>
		{#if open.length === 0}<p>{m.agent_access_no_projects()}</p>{/if}
		{#if picking && available.length > 0}
			<div class="picker">
				<input class="ui-input" type="search" bind:value={query} aria-label={m.stg_agents_search_project()} placeholder={m.stg_agents_search_project()} />
				<div>
					{#each matches as project (project.id)}
						<button type="button" class="ui-button ui-button-ghost" {disabled} onclick={() => onChange(scopes, [...chosen, project.id], false)}><IconFolder />{project.name}</button>
					{:else}
						<p>{m.stg_agents_no_match()}</p>
					{/each}
				</div>
			</div>
		{/if}
	{/if}
</section>

<ConfirmDialog
	open={widening}
	title={m.agent_access_widen_title({ name: confirmName ?? '' })}
	message={m.agent_access_widen_message()}
	confirmLabel={m.agent_access_widen_confirm()}
	onConfirm={() => { widening = false; onChange(scopes, chosen, true); }}
	onCancel={() => (widening = false)}
/>

<style>
	section { display: flex; flex-direction: column; gap: var(--space-2); }
	h4 { margin: 0; font-size: var(--text-body); font-weight: 600; }
	p { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.levels { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
	.levels button { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; padding: 13px 14px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-raised); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	.levels button:hover:not(:disabled) { border-color: var(--line-strong); }
	.levels button:focus-visible { box-shadow: var(--focus-wash); }
	.levels button[aria-checked='true'] { border-color: var(--brand); background: var(--bg-active); }
	.levels button :global(svg) { color: var(--ink-muted); }
	.levels button[aria-checked='true'] :global(svg) { color: var(--brand-ink); }
	.levels strong { font-size: var(--text-label); }
	.levels small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.45; }
	.more { align-self: flex-start; }
	.head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
	.chips { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
	.chips span { display: inline-flex; align-items: center; gap: 7px; padding: 3px 3px 3px 10px; border-radius: var(--radius-md); background: var(--bg-hover); font-size: var(--text-label); }
	.chips span button { display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; background: none; color: var(--ink-muted); cursor: pointer; }
	.picker { display: flex; flex-direction: column; gap: var(--space-2); padding: 10px; border-radius: var(--radius-md); background: var(--bg-raised); }
	.picker > div { display: flex; flex-wrap: wrap; gap: 3px; }
</style>
