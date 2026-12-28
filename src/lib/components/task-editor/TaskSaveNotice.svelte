<script lang="ts" module>
	import { taskStore, type StudioTask, type TaskEditorUndo } from '#lib/stores/tasks.svelte.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	// Sopravvive all'editor, ma non a una modifica successiva della stessa riga.
	let notice = $state.raw<{ saved: StudioTask; previous: TaskEditorUndo | null } | null>(null);

	export function offerTaskUndo(saved: StudioTask, previous: TaskEditorUndo | null) {
		if (previous && !Object.keys(previous).length) return;
		notice = { saved: $state.snapshot(saved), previous };
	}
</script>

<script lang="ts">
	const available = $derived(notice && !taskStartPending.forTask(notice.saved.id) && taskStore.canUndoEditorSave(notice.saved));
	$effect(() => {
		if (notice && !available) notice = null;
	});

	function undo() {
		if (notice && available) taskStore.undoEditorSave(notice.saved, notice.previous);
		notice = null;
	}
</script>

{#if notice && available}
	<div class="save-notice" role="status">
		<span>{m.task_editor_undo_notice({ title: notice.saved.title || notice.saved.prompt.trim().split('\n', 1)[0].slice(0, 64) || m.task_editor_images_aria() })}</span>
		<button type="button" class="ui-button" onclick={undo}>{m.home_row_undo()}</button>
		<button type="button" class="ui-button" aria-label={m.task_editor_dismiss_notice()} onclick={() => (notice = null)}>×</button>
	</div>
{/if}

<style>
	.save-notice {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: min(440px, 90vw);
		padding: var(--space-2) var(--space-3);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		font-size: var(--text-label);
		color: var(--ink);
	}
	span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	button { flex: none; color: var(--brand-ink); }
</style>
