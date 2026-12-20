<script module lang="ts">
	export type SidebarSection = 'files' | 'git' | 'queue' | 'rules' | 'project';
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconMore, IconRule, IconNote, IconArrowLeft } from '#lib/icons.ts';
	import { rulesStore } from '#lib/stores/rules.svelte.ts';
	import { taskStore } from '#lib/stores/tasks.svelte.ts';
	import ColumnTabs from '#lib/ui/ColumnTabs.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';

	let { section, projectPath, lab, hasGit, attention, visible, onSelect }: {
		section: SidebarSection;
		/** Assente per le cartelle esterne e le corsie senza coda. */
		projectPath: string | null;
		lab: boolean;
		hasGit: boolean;
		attention?: string;
		visible: boolean;
		onSelect: (section: SidebarSection) => void;
	} = $props();
	let open = $state(false);
	let previous = $state<SidebarSection>('files');
	const auxiliary = $derived(section === 'rules' || section === 'project');
	const count = $derived(projectPath ? taskStore.tasksFor(projectPath).filter(t => t.status !== 'dispatching').length : 0);
	const proposals = $derived(projectPath ? rulesStore.suggestionsFor(projectPath).length : 0);
	const gitLabel = $derived(lab ? m.page_tabs_git_panel() : hasGit ? m.sidebar_git_history() : m.sidebar_history());
	const tabs = $derived([
		{ id: 'files', label: m.page_tabs_files_panel(), ariaLabel: m.page_tabs_files_panel_label() },
		{ id: 'git', label: gitLabel, attention, ariaLabel: attention ? `${gitLabel} · ${attention}` : gitLabel },
		...(projectPath ? [{ id: 'queue', label: m.agent_panel_tab_queue(), count }] : [])
	]);

	$effect(() => {
		const path = projectPath;
		open = false;
		if (visible && path) untrack(() => void rulesStore.analyzeFriction(path));
	});

	function choose(next: SidebarSection) {
		open = false;
		if (!auxiliary) previous = section;
		onSelect(next);
	}
</script>

{#if auxiliary}
	<button class="return" type="button" onclick={() => choose(previous)} aria-label={m.sidebar_back()}><IconArrowLeft /></button>
	<span class="heading" id={'sidebar-tab-' + section}>{section === 'rules' ? m.sidebar_rules_skills() : m.agent_panel_tab_project()}</span>
{:else}
	<div class="strip">
		<ColumnTabs {tabs} selected={section} onSelect={(id) => choose(id as SidebarSection)}
			ariaLabel={m.page_tabs_sidebar_panels()} tabIdPrefix="sidebar-tab-" panelIdPrefix="sidebar-panel-" />
	</div>
{/if}
{#if projectPath}
	<MenuButton {open} title={proposals ? m.sidebar_pending_rules({ count: proposals }) : m.sidebar_more()}
		align="right" width="min(248px, calc(100vw - 16px))" onToggle={() => open = !open} onClose={() => open = false}>
		{#snippet trigger()}
			<span class="more"><IconMore />{#if proposals}<span class="dot"></span>{/if}</span>
		{/snippet}
		{#snippet children()}
			<button class="option" type="button" role="menuitem" onclick={() => choose('rules')}>
				<IconRule />{m.sidebar_rules_skills()}
				{#if proposals}<span class="ui-count">{proposals}</span>{/if}
			</button>
			<button class="option" type="button" role="menuitem" onclick={() => choose('project')}>
				<IconNote />{m.sidebar_diary()}
			</button>
		{/snippet}
	</MenuButton>
{/if}

<style>
	.strip, .heading { min-width: 0; flex: 1; overflow: auto hidden; scrollbar-width: none; }
	.strip :global(.column-tabs-track) { width: max-content; }
	.heading { font-size: var(--text-label); font-weight: 500; color: var(--ink); }
	.more, .option, .return { display: flex; align-items: center; --icon-size: 15px; }
	.more { position: relative; }
	.dot { position: absolute; right: -3px; top: -2px; width: 6px; height: 6px; border-radius: 50%; background: var(--warn); }
	.option, .return { color: var(--ink-muted); background: transparent; border: 0; border-radius: var(--radius-md); cursor: pointer; }
	.option { padding: 7px 8px; width: 100%; gap: var(--space-2); font-size: var(--text-body); }
	.option .ui-count { margin-inline-start: auto; color: var(--warn); }
	.return { justify-content: center; width: 28px; height: 28px; margin: 0 var(--space-1); }
	.option:hover, .return:hover { background: var(--bg-hover); color: var(--ink); }
</style>
