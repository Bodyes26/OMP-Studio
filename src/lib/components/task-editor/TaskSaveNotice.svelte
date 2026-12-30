<script lang="ts" module>
	import { taskStore, type AbsorbedTasks, type StudioTask, type TaskEditorUndo } from '#lib/stores/tasks.svelte.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let sequence = 0;
	// Sopravvive all'editor, ma non a una modifica successiva della stessa riga.
	let notice = $state.raw<{ id: number; saved: StudioTask; previous: TaskEditorUndo | null; absorbed: AbsorbedTasks | null } | null>(null);

	export function offerTaskUndo(saved: StudioTask, previous: TaskEditorUndo | null, absorbed: AbsorbedTasks | null = null) {
		if (previous && !Object.keys(previous).length) return;
		notice = { id: ++sequence, saved: $state.snapshot(saved), previous, absorbed };
	}
</script>

<script lang="ts">
	import { NOTICE_MS, useNotices } from '#lib/ui/notices.svelte.ts';

	const available = $derived(notice && !taskStartPending.forTask(notice.saved.id) && taskStore.canUndoEditorSave(notice.saved));
	$effect(() => {
		if (notice && !available) notice = null;
	});

	function undo() {
		if (notice && available) taskStore.undoEditorSave(notice.saved, notice.previous, notice.absorbed);
		notice = null;
	}

	useNotices(() => {
		if (!notice || !available) return [];
		return [{
			key: notice.id,
			tone: 'info',
			text: notice.absorbed
				? m.home_merged_notice({ count: notice.absorbed.tasks.length })
				: m.task_editor_undo_notice({ title: notice.saved.title || notice.saved.prompt.trim().split('\n', 1)[0].slice(0, 64) || m.task_editor_images_aria() }),
			// L'unione toglie task dalla coda: lascia piu' tempo per annullare.
			duration: notice.absorbed ? NOTICE_MS.read : NOTICE_MS.brief,
			actions: [{ label: m.home_row_undo(), run: undo, primary: true }],
			onClose: () => (notice = null)
		}];
	});
</script>
