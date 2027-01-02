<!-- Progetti in cui il ruolo free non vale (FREE-023). -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconClose, IconPlus } from '#lib/icons.ts';
	import { pathKey, projectStore } from '#lib/stores/projects.svelte.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { addExcludedProject, removeExcludedProject } from './actions.ts';

	let { excluded, busy }: { excluded: string[]; busy: boolean } = $props();

	let open = $state(false);

	const byKey = $derived(
		new Map(
			projectStore.projects
				.filter((project) => project.canonicalProjectPath)
				.map((project) => [pathKey(project.canonicalProjectPath!), project])
		)
	);

	const candidates = $derived.by(() => {
		const taken = new Set(excluded.map((path) => pathKey(path)));
		return (
			projectStore.projects
				// L'esclusione vale per i percorsi di questa macchina: un progetto che
				// gira su un'altra copia non porta qui il suo percorso locale.
				.filter((project) => project.canonicalProjectPath && !project.external && !project.machineId)
				.filter((project) => !taken.has(pathKey(project.canonicalProjectPath!)))
				.sort((a, b) => (a.label || a.name).localeCompare(b.label || b.name, undefined, { sensitivity: 'base' }))
		);
	});

	function label(path: string): string {
		const project = byKey.get(pathKey(path));
		return project?.label || project?.name || path.split(/[\\/]/).filter(Boolean).slice(-2).join('/') || path;
	}

	function add(path: string): void {
		open = false;
		void addExcludedProject(path);
	}
</script>

<div class="projects">
	<div class="copy">
		<strong>{m.stg_free_projects_title()}</strong>
		<small>{m.stg_free_projects_desc()}</small>
	</div>
	<div class="chips">
		{#each excluded as path (path)}
			<span class="chip">
				<Tooltip text={path}><span>{label(path)}</span></Tooltip>
				<button
					type="button"
					disabled={busy}
					aria-label={m.stg_free_projects_remove({ name: label(path) })}
					onclick={() => void removeExcludedProject(path)}
				><IconClose /></button>
			</span>
		{/each}
		<MenuButton
			{open}
			dropdown
			align="right"
			width="240px"
			className="free-exclude-add"
			disabled={busy || candidates.length === 0}
			tooltip={candidates.length === 0 ? m.free_projects_no_candidates() : undefined}
			ariaLabel={m.stg_free_projects_add()}
			onToggle={() => (open = !open)}
			onClose={() => (open = false)}
		>
			{#snippet trigger()}<IconPlus /><span>{m.stg_free_projects_add()}</span>{/snippet}
			<div class="menu">
				{#each candidates as project (project.id)}
					<button type="button" role="menuitem" onclick={() => add(project.canonicalProjectPath!)}>
						{project.label || project.name}
					</button>
				{/each}
			</div>
		</MenuButton>
	</div>
</div>

<style>
	.projects { display: grid; grid-template-columns: 1fr auto; gap: 20px; align-items: center; margin-top: 18px; }
	.copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	strong { font-size: var(--text-body); font-weight: 550; }
	small { color: var(--ink-muted); font-size: var(--text-label); line-height: 1.45; }
	.chips { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; align-items: center; max-width: 360px; }
	.chip {
		display: inline-flex; align-items: center; gap: 3px; padding: 2px 3px 2px 11px;
		border-radius: var(--radius-md); background: var(--bg-raised); font-size: var(--text-label);
	}
	.chip button { display: inline-flex; padding: 3px; border: 0; background: none; color: var(--ink-muted); cursor: pointer; --icon-size: 12px; }
	.chip button:hover:not(:disabled) { color: var(--ink); }
	.chips :global(.free-exclude-add) { border: 1px dashed var(--line-strong); font-size: var(--text-label); }
	.menu { display: flex; flex-direction: column; padding: 4px; }
	.menu button {
		min-height: 30px; padding: 5px 8px; border: 0; border-radius: var(--radius-sm);
		background: none; color: var(--ink); font: inherit; font-size: var(--text-body); text-align: left; cursor: pointer;
	}
	.menu button:hover, .menu button:focus-visible { background: var(--bg-hover); outline: none; }
</style>
