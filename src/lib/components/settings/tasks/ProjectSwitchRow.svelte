<!--
	Una preferenza per progetto. In Globale mostra quanti sono accesi e apre
	l'elenco; in un progetto e' un solo interruttore.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { IconChevronDown, IconChevronUp, IconSampling } from '#lib/icons.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';

	let { label, detail, projects, project, checked, ariaFor, onChange }: {
		label: string;
		detail: string;
		projects: Project[];
		project: Project | null;
		checked: (p: Project) => boolean;
		ariaFor: (name: string) => string;
		onChange: (p: Project, value: boolean) => void;
	} = $props();

	let open = $state(false);
	const active = $derived(projects.filter(checked).length);
	const listId = $props.id();
</script>

<SettingsRow {label} {detail}>
	{#snippet control({ detailId })}
		{#if project}
			<Switch checked={checked(project)} ariaLabel={ariaFor(project.name)} ariaDescribedBy={detailId} onChange={(value) => onChange(project, value)} />
		{:else if projects.length === 0}
			<span class="count">{m.stg_tasks_no_projects()}</span>
		{:else}
			<span class="count">{m.stg_tasks_active_count({ active, total: projects.length })}</span>
			<button type="button" class="ui-button ui-button-secondary" aria-expanded={open} aria-controls={open ? listId : undefined} onclick={() => (open = !open)}>
				<IconSampling />{m.stg_tasks_manage_projects()}
				{#if open}<IconChevronUp />{:else}<IconChevronDown />{/if}
			</button>
		{/if}
	{/snippet}
	{#snippet below()}
		{#if open && !project && projects.length > 0}
			<ul id={listId}>
				{#each projects as p (p.id)}
					<li>
						<span class="name">{p.name}</span>
						{#if p.taskDefaults}
							<button type="button" class="ui-button ui-button-ghost" onclick={() => projectStore.setTaskDefaults(p.id, null)}>
								{m.stg_tasks_custom_project()} · {m.stg_reset()}
							</button>
						{/if}
						<Switch checked={checked(p)} ariaLabel={ariaFor(p.name)} onChange={(value) => onChange(p, value)} />
					</li>
				{/each}
			</ul>
		{/if}
	{/snippet}
</SettingsRow>

<style>
	.count { color: var(--ink-muted); font-size: var(--text-label); }
	ul { list-style: none; margin: 0 0 8px; padding: 0; }
	li { display: flex; align-items: center; gap: var(--space-2); min-height: 40px; padding: 4px 8px; border-top: 1px solid var(--line); }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: var(--text-body); }
</style>
