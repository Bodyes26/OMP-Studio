<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconSparkles } from '#lib/icons.ts';
	import { assistantSettings } from '#lib/stores/composerAssistant.svelte.ts';
	import { taskPreparation } from '#lib/stores/taskPreparation.svelte.ts';
	import type { StudioTask } from '#lib/stores/taskSerialization.ts';

	let { task, projectId, changed, prepare, compare }: {
		task: StudioTask;
		projectId: string;
		changed: boolean;
		prepare: () => void;
		compare: () => void;
	} = $props();
	const settings = $derived(assistantSettings.forProject(projectId));
	const record = $derived(taskPreparation.state(task));
	const status = $derived(changed && record ? 'stale' : record?.status);
</script>

{#if settings.preparation.mode !== 'off' && !task.resume}
	<div class="preparation">
		<IconSparkles />
		<span role="status" title={record?.status === 'failed' ? record.error : undefined}>
			{#if status === 'pending'}{m.prep_pending()}
			{:else if status === 'ready'}{m.prep_ready()}
			{:else if status === 'accepted'}{m.prep_done()}
			{:else if status === 'failed'}{m.prep_failed()}
			{:else if status === 'stale'}{m.prep_stale()}
			{:else}{m.settings_task_prep_title()}{/if}
		</span>
		{#if status === 'pending'}
			<button class="ui-button ui-button-ghost" onclick={() => taskPreparation.cancel(task)}>{m.cmp_assist_cancel()}</button>
		{:else if status === 'ready'}
			<button class="ui-button ui-button-ghost" onclick={compare}>{m.prep_compare()}</button>
		{:else if !settings.preparation.model && !settings.rewriter}
			<small>{m.settings_task_prep_missing_model()}</small>
		{:else}
			<button class="ui-button ui-button-ghost" onclick={prepare}>{status ? m.prep_refresh() : m.prep_now()}</button>
		{/if}
	</div>
{/if}

<style>
	.preparation { display:flex; align-items:center; gap:6px; padding:4px 12px 0; color:var(--ink-muted); font-size:var(--text-label); --icon-size:14px; }
	span { flex:1; }
	button { color:var(--brand-ink); }
	small { flex:2; font-size:inherit; }
</style>
