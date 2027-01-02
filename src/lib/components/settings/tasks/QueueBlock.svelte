<!-- Vista della coda (con anteprima), avvio automatico e ripresa dell'ultima chat. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { settingsStore, type QueueViewVariant } from '#lib/stores/settings.svelte.ts';
	import { IconChevronRight, IconGrip, IconListStart, IconQueue, IconWorkspaceLayout } from '#lib/icons.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import ProjectSwitchRow from './ProjectSwitchRow.svelte';

	let { projects, project }: { projects: Project[]; project: Project | null } = $props();

	let preview = $state(false);
	const view = $derived(settingsStore.appearance.queueView ?? 'compact');
	// Le bozze del Laboratorio non aprono rami in cartelle separate.
	const resumable = $derived(projects.filter((p) => !p.labDraft));
	const samples = [
		{ title: m.stg_tasks_queue_sample_a, state: m.stg_tasks_queue_sample_ready, role: 'default' },
		{ title: m.stg_tasks_queue_sample_b, state: m.stg_tasks_queue_sample_waiting, role: 'smol' }
	];
</script>

<SettingsBlock title={m.stg_tasks_queue()} icon={IconListStart}>
	{#if !project}
		<SettingsRow label={m.stg_tasks_queue_view()}>
			{#snippet extra()}
				{m.stg_tasks_queue_view_note()}
				<button type="button" class="expand" aria-expanded={preview} onclick={() => (preview = !preview)}>
					<IconChevronRight />{m.stg_tasks_queue_preview()}
				</button>
			{/snippet}
			{#snippet control({ labelId })}
				<Segmented
					boxed
					value={view}
					ariaLabelledBy={labelId}
					options={[
						{ value: 'compact' as QueueViewVariant, label: m.stg_tasks_queue_list(), leading: IconQueue },
						{ value: 'cards' as QueueViewVariant, label: m.stg_tasks_queue_cards(), leading: IconWorkspaceLayout }
					]}
					onChange={(value) => settingsStore.patchQueueView(value)}
				/>
			{/snippet}
			{#snippet below()}
				{#if preview}
					<div class="demo" class:cards={view === 'cards'}>
						{#each samples as sample (sample.role)}
							<div>
								<IconGrip />
								<span>{sample.title()}</span>
								<small>{sample.role} · {sample.state()}</small>
							</div>
						{/each}
					</div>
				{/if}
			{/snippet}
		</SettingsRow>
	{/if}
	<ProjectSwitchRow
		label={m.stg_tasks_auto()}
		detail={project ? m.stg_tasks_auto_detail_project({ name: project.name }) : m.stg_tasks_auto_detail()}
		{projects}
		{project}
		checked={(p) => p.autoDispatch}
		ariaFor={(name) => m.stg_tasks_auto_aria({ name })}
		onChange={(p, value) => projectStore.setAutoDispatch(p.id, value)}
	/>
	{#if !project?.labDraft}
		<ProjectSwitchRow
			label={m.stg_tasks_resume()}
			detail={m.stg_tasks_resume_detail()}
			projects={resumable}
			{project}
			checked={(p) => p.worktreeResumeChat ?? true}
			ariaFor={(name) => m.stg_tasks_resume_aria({ name })}
			onChange={(p, value) => projectStore.setWorktreeResumeChat(p.id, value)}
		/>
	{/if}
</SettingsBlock>

<style>
	.expand {
		display: inline-flex; align-items: center; gap: 3px; margin-left: 8px; padding: 0;
		border: 0; background: transparent; color: var(--ink-muted); font: inherit; cursor: pointer; --icon-size: 13px;
	}
	.expand:hover { color: var(--ink); }
	.expand[aria-expanded='true'] :global(svg) { transform: rotate(90deg); }
	.demo { margin-bottom: 8px; padding: 5px 12px; border-radius: var(--radius-md); background: var(--bg-sunken); font-size: var(--text-label); }
	.demo > div { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-height: 32px; padding: 4px 7px; color: var(--ink); --icon-size: 14px; }
	.demo > div + div { border-top: 1px solid var(--line); }
	.demo small { margin-left: auto; color: var(--ink-muted); }
	.demo.cards { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; padding: 8px; }
	.demo.cards > div { padding: 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-raised); }
	.demo.cards small { flex-basis: 100%; margin-left: 24px; }
</style>
