<script lang="ts">
	/**
	 * Riga task della Home quotidiana (CMP-064).
	 *
	 * Una riga sola distingue il titolo che apre la modifica, il modello reale
	 * con il logo del provider, le direttive con il loro tooltip, le miniature
	 * accessibili, l'orologio di programmazione (visibile al fuoco/touch o se
	 * programmato), l'avvio esplicito e la selezione multipla.
	 *
	 * L'avvio di un task programmato chiede sempre conferma e non cancella la
	 * programmazione prima della partenza: se l'avvio non parte, la
	 * programmazione resta. Il feedback di programmazione vive nella riga e
	 * annulla solo la modifica fatta da questa riga, finche' il task e' ancora
	 * in coda e nessuno l'ha modificato dopo; non riarma programmazioni
	 * scadute e non tocca ripresa o gate manuale.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { taskStore, type StudioTask } from '#lib/stores/tasks.svelte.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import {
		directiveDisplayDescription,
		directiveDisplayName,
		type TaskDirectiveSnapshot
	} from '#lib/stores/taskDirectives.ts';
	import { resolveTaskModelBadge } from '#lib/components/taskModelBadge.ts';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import ScheduleChip from '#lib/components/schedule/ScheduleChip.svelte';
	import ScheduleMenu from '#lib/components/schedule/ScheduleMenu.svelte';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { IconPlay } from '#lib/icons.ts';
	import {
		createScheduleUndoRecord,
		homeRowDirectives,
		homeRowText,
		homeRowThumbnails,
		resolveScheduleUndo,
		sameSchedule,
		type ScheduleUndoRecord
	} from '../homeRow.ts';

	let {
		task,
		board = false,
		hasDraft,
		selecting = false,
		selected = false,
		onToggle,
		onEdit,
		onRun,
		onOpenImage
	}: {
		task: StudioTask;
		board?: boolean;
		hasDraft: boolean;
		selecting?: boolean;
		selected?: boolean;
		onToggle: () => void;
		onEdit: () => void;
		onRun: (shiftKey: boolean) => void;
		onOpenImage: (data: string, mimeType: string) => void;
	} = $props();

	const FEEDBACK_DURATION_MS = 8000;

	const rawText = $derived(homeRowText(task));
	const imageCount = $derived(task.images?.length ?? 0);
	const title = $derived(
		rawText.title ||
			(imageCount > 0 ? m.home_row_image_only({ count: imageCount }) : m.home_row_untitled())
	);
	const preview = $derived(rawText.preview);
	const thumbnails = $derived(homeRowThumbnails(task.images));
	const modelBadge = $derived(resolveTaskModelBadge(task));
	const directiveParts = $derived(homeRowDirectives(task.options?.directives));
	const isQueued = $derived(task.status === 'queued');
	const startPending = $derived(taskStartPending.forTask(task.id));
	const launchDisabled = $derived(!task.prompt.trim() && imageCount === 0);
	const launchBusy = $derived(launchDisabled || startPending !== null);
	const scheduled = $derived(isQueued && Boolean(task.schedule));
	const scheduleLabel = $derived(scheduleStore.labelFor(task));
	const runAria = $derived(
		scheduled ? m.home_row_run_scheduled_aria({ title }) : m.home_row_run_aria({ title })
	);
	const runTip = $derived(scheduled ? m.home_row_run_scheduled_tip() : m.home_row_run());
	const confirmStart = $derived(scheduled || hasDraft);
	const runConfirmBody = $derived([
		scheduled ? m.home_row_run_scheduled_body({when: scheduleLabel?.text ?? m.home_row_scheduled_generic()}) : '',
		hasDraft ? m.home_row_park() : ''
	].filter(Boolean).join(' '));
	const titleAria = $derived(
		selecting
			? selected
				? m.home_row_deselect_aria({ title })
				: m.home_row_select_aria({ title })
			: m.home_row_edit_aria({ title })
	);

	let runConfirmOpen = $state(false);
	let runAnchor = $state<HTMLButtonElement | null>(null);
	let titleButton = $state<HTMLButtonElement | null>(null);
	let confirmShiftKey = false;

	interface FeedbackState {
		record: ScheduleUndoRecord;
		message: string;
	}

	let feedback = $state<FeedbackState | null>(null);
	let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

	const undoAllowed = $derived.by(() => {
		const current = feedback;
		if (!current) return false;
		const now = Math.max(Date.now(), scheduleStore.now);
		return resolveScheduleUndo(current.record, task, now).allowed;
	});

	function directiveTooltip(directive: TaskDirectiveSnapshot): string {
		const placement = directive.placement === 'after' ? m.task_editor_directive_after_tooltip() : '';
		return [directiveDisplayDescription(directive), placement].filter(Boolean).join(' · ');
	}

	function handleTitleClick() {
		if (selecting) {
			onToggle();
			return;
		}
		onEdit();
	}

	function handlePlayClick(event: MouseEvent) {
		if (launchBusy || !isQueued) return;
		if (confirmStart) {
			runAnchor = event.currentTarget as HTMLButtonElement;
			confirmShiftKey = event.shiftKey;
			runConfirmOpen = true;
			return;
		}
		onRun(event.shiftKey);
	}

	function confirmRunNow() {
		if (!runConfirmOpen) return;
		const shiftKey = confirmShiftKey;
		runConfirmOpen = false;
		onRun(shiftKey);
	}

	function clearFeedback() {
		if (feedbackTimer) {
			clearTimeout(feedbackTimer);
			feedbackTimer = null;
		}
		feedback = null;
	}

	function undoFeedback() {
		const current = feedback;
		if (!current) return;
		const now = Math.max(Date.now(), scheduleStore.now);
		const verdict = resolveScheduleUndo(current.record, task, now);
		clearFeedback();
		if (verdict.allowed) {
			// Togliere/ripristinare la programmazione non avvia mai il task.
			taskStore.setSchedule(task.id, verdict.next, task.projectPath);
		}
		// Il pulsante Annulla sparisce con il feedback: il fuoco torna al titolo.
		titleButton?.focus({ preventScroll: true });
	}

	function scheduleChanged(before: StudioTask['schedule']) {
		const after = task.schedule;
		if (sameSchedule(before, after)) return;

		const record = createScheduleUndoRecord(task, before, after);
		let message = m.home_row_schedule_removed();
		if (after) {
			const appliedLabel = scheduleStore.labelFor({
				options: task.options,
				schedule: after,
				resume: task.resume
			});
			message = appliedLabel
				? m.home_row_scheduled({ when: appliedLabel.text })
				: m.home_row_scheduled_generic();
		}
		clearFeedback();
		feedback = { record, message };
		feedbackTimer = setTimeout(() => {
			feedbackTimer = null;
			feedback = null;
		}, FEEDBACK_DURATION_MS);
	}

	$effect(() => {
		if (runConfirmOpen && (selecting || !isQueued || !confirmStart || launchBusy)) {
			runConfirmOpen = false;
		}
	});

	$effect(() => {
		return () => {
			if (feedbackTimer) clearTimeout(feedbackTimer);
		};
	});
</script>

<div
	class="home-row"
	class:board
	class:selecting
	class:selected
	class:scheduled
	data-home-task={task.id}
	role="group"
	aria-label={title}
>
	<div class="row-line">
		<div class="row-head">
			{#if selecting}
				<input
					class="select"
					type="checkbox"
					checked={selected}
					onchange={onToggle}
					aria-label={m.home_row_select_aria({ title })}
				/>
			{/if}
			<button
				bind:this={titleButton}
				type="button"
				class="text"
				onclick={handleTitleClick}
				aria-label={titleAria}
			>
				<span class="title">{title}</span>
				{#if preview}
					<span class="preview">{preview}</span>
				{/if}
			</button>
		</div>

		<div class="row-meta">
			{#if !selecting && thumbnails.visible.length > 0}
				<span class="mini">
					{#each thumbnails.visible as image, index (index)}
						<button
							type="button"
							class="thumb"
							onclick={() => onOpenImage(image.data, image.mimeType)}
							aria-label={m.home_row_image_aria({
								title,
								index: index + 1,
								count: imageCount
							})}
						>
							<img
								src={`data:${image.mimeType};base64,${image.data}`}
								alt=""
								draggable="false"
							/>
						</button>
					{/each}
					{#if thumbnails.extra > 0}
						<span class="more">
							<span aria-hidden="true">+{thumbnails.extra}</span>
							<span class="sr-only">
								{m.home_row_images_more({ count: thumbnails.extra })}
							</span>
						</span>
					{/if}
				</span>
			{/if}

			{#if startPending}
				<span class="chip status starting">
					<StatusMark status="running" active={true} />
					<span>{m.tm_task_start_pending({ machine: startPending.machine })}</span>
				</span>
			{/if}

			<Tooltip text={modelBadge.tooltip} placement="top" offset={4}>
				<span class="chip model" class:session={modelBadge.isSession}>
					{#if modelBadge.provider}
						<ProviderLogo provider={modelBadge.provider} size={11} />
					{/if}
					<span class="chip-text">{modelBadge.uncataloguedSelector ?? modelBadge.label}</span>
				</span>
			</Tooltip>

			{#if scheduled}
				<ScheduleChip {task} />
			{/if}

			{#each directiveParts.visible as directive (directive.id)}
				<Tooltip text={directiveTooltip(directive)} placement="top" offset={4}>
					<span class="chip mode">{directiveDisplayName(directive)}</span>
				</Tooltip>
			{/each}

			{#if directiveParts.extra.length > 0}
				<Tooltip
					text={directiveParts.extra.map((directive) => directiveDisplayName(directive)).join(', ')}
					placement="top"
					offset={4}
				>
					<span class="chip mode">+{directiveParts.extra.length}</span>
				</Tooltip>
			{/if}
		</div>

		{#if !selecting && isQueued}
			<div class="row-actions">
				<span class="schedule-slot" class:scheduled-slot={scheduled}>
					<ScheduleMenu {task} align="right" onChanged={scheduleChanged} />
				</span>
				<Tooltip text={runTip} placement="top" offset={4}>
					<button
						type="button"
						class="play"
						onclick={handlePlayClick}
						disabled={launchBusy}
						aria-label={runAria}
						aria-haspopup={confirmStart ? 'dialog' : undefined}
						aria-expanded={confirmStart ? runConfirmOpen : undefined}
					>
						<IconPlay />
					</button>
				</Tooltip>
			</div>
		{/if}
	</div>

	<div class="feedback" class:has={feedback !== null} role="status" aria-live="polite">
		<div class="feedback-inner">
			{#if feedback}
				<span class="feedback-text">{feedback.message}</span>
				{#if undoAllowed}
					<button type="button" class="undo" onclick={undoFeedback}>
						{m.home_row_undo()}
					</button>
				{/if}
			{/if}
		</div>
	</div>
</div>

<AnchoredConfirm
	open={runConfirmOpen}
	anchor={runAnchor}
	placement="top-end"
	title={m.home_row_run_scheduled_title({ title })}
	body={runConfirmBody}
	confirmLabel={m.home_row_run_now()}
	cancelLabel={m.home_row_cancel()}
	onConfirm={confirmRunNow}
	onCancel={() => (runConfirmOpen = false)}
/>

<style>
	.home-row {
		position: relative;
		min-width: 0;
		border-radius: var(--radius-md);
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.home-row:hover,
	.home-row:focus-within {
		background: var(--bg-hover);
	}

	.home-row.selected {
		background: color-mix(in oklch, var(--brand) 10%, transparent);
	}

	.home-row.board {
		border-top: 1px solid var(--line);
		border-radius: 0;
	}

	.row-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 5px;
		min-width: 0;
		min-height: 40px;
		padding: 4px 5px;
	}

	.home-row.board .row-line {
		gap: 2px 5px;
		padding: 6px 2px;
	}

	.row-head {
		display: flex;
		flex: 1 1 150px;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}

	.home-row.board .row-head {
		flex-basis: 100%;
	}

	.select {
		flex: none;
		width: 15px;
		height: 15px;
		margin: 0 4px 0 0;
		accent-color: var(--brand-ink);
		cursor: pointer;
	}

	.text {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		min-width: 0;
		padding: 4px 2px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.text:hover {
		background: color-mix(in srgb, var(--ink) 6%, transparent);
	}

	.text:focus-visible,
	.thumb:focus-visible,
	.undo:focus-visible,
	.play:focus-visible,
	.schedule-slot :global(.schedule-trigger:focus-visible) {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.title {
		max-width: 100%;
		overflow: hidden;
		color: var(--ink);
		font-size: var(--text-base);
		font-weight: 500;
		line-height: 1.35;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.home-row.board .title {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.preview {
		max-width: 100%;
		overflow: hidden;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.4;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.home-row.board .preview {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.row-meta {
		display: flex;
		flex: 0 1 auto;
		flex-wrap: wrap;
		align-items: center;
		gap: 3px;
		min-width: 0;
	}

	.home-row.board .row-meta {
		flex: 1 1 auto;
	}

	.mini {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: none;
	}

	.thumb {
		display: block;
		flex: none;
		width: 38px;
		height: 26px;
		padding: 0;
		overflow: hidden;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--bg-overlay);
		cursor: pointer;
	}

	.thumb:hover {
		border-color: var(--line-strong);
	}

	.thumb img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.home-row.board .thumb {
		width: 52px;
		height: 33px;
	}

	.more {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		max-width: 120px;
		min-width: 0;
		overflow: hidden;
		padding: 1px 4px;
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.25;
		white-space: nowrap;
	}

	.chip.model {
		background: var(--bg-hover);
		font-weight: 500;
	}

	.chip.model.session {
		background: var(--bg-sunken);
		color: var(--ink-faint);
		font-weight: 400;
	}

	.chip-text {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.chip.mode {
		border: 1px solid var(--line);
	}

	.chip.status {
		gap: 4px;
		--icon-size: 11px;
	}

	.chip.status.starting { color: var(--ink); }

	.row-actions {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 2px;
		margin-left: auto;
	}

	.schedule-slot {
		display: inline-flex;
		align-items: center;
	}

	.play {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 14px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.home-row:hover .play,
	.home-row:focus-within .play {
		color: var(--ink);
	}

	.play:hover:not(:disabled) {
		background: var(--ink);
		color: var(--bg-base);
	}

	.play:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* Su puntatore preciso l'orologio non programmato si rivela con hover o
	   fuoco; su touch resta sempre presente, cosi' come quando e' programmato. */
	@media (hover: hover) and (pointer: fine) {
		.schedule-slot {
			transition: opacity var(--dur-fast) var(--ease-out);
		}

		.home-row:not(:hover):not(:focus-within) .schedule-slot:not(.scheduled-slot) {
			opacity: 0;
		}
	}

	.feedback-inner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		height: 0;
		padding: 0 2px;
		overflow: hidden;
	}

	.feedback.has .feedback-inner {
		height: auto;
		padding: 0 2px 5px;
	}

	.feedback-text {
		min-width: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.undo {
		flex: none;
		padding: 2px 4px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		font-size: var(--text-caption);
		font-weight: 600;
		cursor: pointer;
	}

	.undo:hover {
		background: var(--bg-hover);
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	@media (pointer: coarse) {
		.select {
			width: 20px;
			height: 20px;
		}

		.play {
			width: 44px;
			height: 44px;
		}

		.text {
			min-height: 44px;
		}

		.thumb {
			width: 44px;
			height: 32px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.home-row,
		.schedule-slot,
		.play {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .home-row,
	:global(:root[data-animations='false']) .schedule-slot,
	:global(:root[data-animations='false']) .play {
		transition: none;
	}
</style>
