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
	import '../../components/queueFeedback.css';
	import { m } from '#lib/paraglide/messages.js';
	import { taskStore, type StudioTask } from '#lib/stores/tasks.svelte.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { taskPreparation } from '#lib/stores/taskPreparation.svelte.ts';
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
	import { IconChevronDown, IconPencil, IconPlay } from '#lib/icons.ts';
	import Markdown from './Markdown.svelte';
	import { lexMarkdownWithMentions } from '../markdown.ts';
	import { rowFold } from '../motion.ts';
	import {
		homeRowDirectives,
		homeRowText,
		homeRowThumbnails,
		resolveScheduleUndo,
		taskRowClick,
		type ScheduleUndoRecord
	} from '../homeRow.ts';
	import { scheduleFeedbackFor } from '#lib/components/schedule/scheduleFeedback.ts';
	import { Lingering } from '../motionState.svelte';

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

	const rawText = $derived(homeRowText(task, board));
	let reading = $state(false);
	const expanded = $derived(reading && !!rawText.fullText);
	const imageCount = $derived(task.images?.length ?? 0);
	const title = $derived(
		rawText.title || rawText.preview ||
			(imageCount > 0 ? m.home_row_image_only({ count: imageCount }) : m.home_row_untitled())
	);
	const preview = $derived(rawText.preview);
	const thumbnails = $derived(homeRowThumbnails(task.images));
	const modelBadge = $derived(resolveTaskModelBadge(task));
	const directiveParts = $derived(homeRowDirectives(task.options?.directives));
	const isQueued = $derived(task.status === 'queued');
	const startPending = $derived(taskStartPending.forTask(task.id));
	const preparation = $derived(taskPreparation.state(task)?.status);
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
	// Conserva il testo il tempo della piegatura in uscita: la riga si chiude
	// invece di sparire di scatto e far saltare le righe successive.
	const feedbackLinger = new Lingering<FeedbackState>();

	$effect(() => {
		feedbackLinger.update(feedback ?? undefined);
	});

	const shownFeedback = $derived(feedbackLinger.shown);

	const undoAllowed = $derived.by(() => {
		const current = shownFeedback;
		if (!current) return false;
		const now = Math.max(Date.now(), scheduleStore.now);
		return resolveScheduleUndo(current.record, task, now).allowed;
	});

	function directiveTooltip(directive: TaskDirectiveSnapshot): string {
		const placement = directive.placement === 'after' ? m.task_editor_directive_after_tooltip() : '';
		return [directiveDisplayDescription(directive), placement].filter(Boolean).join(' · ');
	}

	function handleRowClick(event: MouseEvent) {
		// Il Markdown aperto e' un documento: anche un clic senza selezione
		// deve lasciare la lettura al suo posto, senza aprire l'editor.
		if (event.target instanceof Element && event.target.closest('.reading')) return;
		const action = taskRowClick(event, selecting);
		if (action === 'select') onToggle();
		else if (action === 'edit') onEdit();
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
		if (!launchBusy && isQueued && !selecting) onRun(shiftKey);
	}

	function clearFeedback() {
		if (feedbackTimer) {
			clearTimeout(feedbackTimer);
			feedbackTimer = null;
		}
		feedback = null;
	}

	function undoFeedback() {
		const current = shownFeedback;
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
		const next = scheduleFeedbackFor(task, before, task.schedule);
		if (!next) return;
		clearFeedback();
		feedback = next;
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
			feedbackLinger.dispose();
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
	<!-- Il pulsante del titolo offre la stessa azione da tastiera. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="row-line" onclick={handleRowClick}>
		{#if selecting}
			<input
				class="ui-checkbox"
				type="checkbox"
				checked={selected}
				onchange={onToggle}
				aria-label={m.home_row_select_aria({ title })}
			/>
		{/if}
		{#if rawText.title || !preview}
			<button
				bind:this={titleButton}
				type="button"
				class="text"
				onclick={handleTitleClick}
				aria-label={titleAria}
			>{title}</button>
		{/if}
		{#if preview}
			<div class="excerpt" class:headline={!rawText.title} class:expanded>
				{#if expanded && rawText.fullText}
					<div class="reading" role="document" transition:rowFold>
						<Markdown tokens={lexMarkdownWithMentions(rawText.fullText)} />
					</div>
				{:else if !rawText.title}
					<button type="button" class="inline-title" bind:this={titleButton} aria-label={titleAria} onclick={handleTitleClick}>{preview}</button>
				{:else}
					<span>{preview}</span>
				{/if}
				{#if rawText.fullText}
					<button
						type="button"
						class="read-more ui-press"
						aria-expanded={expanded}
						onclick={() => (reading = !reading)}
					>
						{expanded ? m.queue_task_read_less() : m.home_row_read()}
						<IconChevronDown />
					</button>
				{/if}
			</div>
		{/if}

		<div class="row-meta">
			{#if thumbnails.visible.length > 0}
				<span class="mini" class:is-hidden={selecting} aria-hidden={selecting} inert={selecting}>
					{#each thumbnails.visible as image, index (index)}
						<button
							type="button"
							class="thumb ui-press"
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
			{:else if preparation === 'pending' || preparation === 'ready'}
				<span class="chip status" class:ready={preparation === 'ready'}>
					{preparation === 'ready' ? m.queue_row_proposal_ready() : m.queue_row_preparing()}
				</span>
			{/if}

			<Tooltip text={modelBadge.tooltip} placement="top" offset={4}>
				<button type="button" class="chip model" class:session={modelBadge.isSession} onclick={handleTitleClick}>
					{#if modelBadge.provider}
						<ProviderLogo provider={modelBadge.provider} size={11} />
					{/if}
					<span class="chip-text">{modelBadge.isSession ? m.home_row_session() : modelBadge.uncataloguedSelector ?? modelBadge.label}</span>
				</button>
			</Tooltip>

			{#if scheduled}
				<ScheduleChip {task} />
			{/if}

			{#each directiveParts.visible as directive (directive.id)}
				<Tooltip text={directiveTooltip(directive)} placement="top" offset={4}>
					<button type="button" class="chip mode" onclick={handleTitleClick}>{directiveDisplayName(directive)}</button>
				</Tooltip>
			{/each}

			{#if directiveParts.extra.length > 0}
				<Tooltip
					text={directiveParts.extra.map((directive) => directiveDisplayName(directive)).join(', ')}
					placement="top"
					offset={4}
				>
					<button type="button" class="chip mode" onclick={handleTitleClick}>+{directiveParts.extra.length}</button>
				</Tooltip>
			{/if}
		</div>

		{#if isQueued && !selecting}
			<div class="row-actions">
				<button type="button" class="pencil ui-press" aria-label={titleAria} title={m.queue_drawer_edit_btn_title()} onclick={handleTitleClick}>
					<IconPencil />
				</button>
				<span class="schedule-slot" class:scheduled-slot={scheduled}>
					<ScheduleMenu {task} size="toolbar" align="right" onChanged={scheduleChanged} />
				</span>
				<Tooltip text={runTip} placement="top" offset={4}>
					<button
						type="button"
						class="play ui-press"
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

	{#if shownFeedback}
		<div
			class="feedback {feedbackLinger.leaving ? 'tray-out' : 'tray-in'}"
			role="status"
			aria-live="polite"
		>
			<div class="tray-fold-inner">
				<div class="feedback-inner">
					<span class="feedback-text">{shownFeedback.message}</span>
					{#if undoAllowed}
						<button type="button" class="feedback-undo ui-press" onclick={undoFeedback}>
							{m.home_row_undo()}
						</button>
					{/if}
				</div>
			</div>
		</div>
	{/if}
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
	/* Fuori vista la riga non si disegna; l'altezza stimata tiene fermo lo
	   scorrimento della board quando i gruppi sono tanti. */
	.home-row {
		position: relative;
		min-width: 0;
		border-radius: var(--radius-md);
		content-visibility: auto;
		contain-intrinsic-size: auto 44px;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.home-row.board {
		contain-intrinsic-size: auto 110px;
		border-top: 1px solid var(--line);
		border-radius: 0;
	}

	.home-row:hover,
	.home-row:focus-within {
		background: var(--bg-hover);
	}

	.home-row.selected {
		background: color-mix(in oklch, var(--brand) 10%, transparent);
	}

	/* La bacheca e l'elenco stretto hanno la stessa colonna di lettura.
	   Solo l'elenco largo mette i metadati accanto al testo. */
	.row-line {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas: 'title actions' 'body body' 'meta meta';
		align-items: center;
		column-gap: 6px;
		padding: 8px 4px 10px 8px;
		cursor: pointer;
	}

	.selecting .row-line {
		grid-template-columns: 16px minmax(0, 1fr);
		grid-template-areas: 'check title' '. body' '. meta';
	}

	.row-line > input {
		grid-area: check;
		align-self: start;
		margin: 6px 0 0;
	}

	.text,
	.inline-title,
	.read-more {
		min-width: 0;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.text,
	.inline-title {
		font-size: var(--text-body);
		font-weight: 550;
		line-height: 18px;
		overflow-wrap: anywhere;
	}

	.text,
	.excerpt.headline {
		grid-area: title;
		min-height: 28px;
	}

	.excerpt {
		grid-area: body;
		min-width: 0;
		color: var(--ink-muted);
		font-size: var(--text-label);
		line-height: 17px;
		overflow-wrap: anywhere;
	}

	.read-more {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: var(--text-caption);
		color: var(--brand-ink);
		--icon-size: 12px;
		white-space: nowrap;
		vertical-align: middle;
	}

	.excerpt:not(.expanded) .read-more { margin-inline-start: var(--space-1); }
	.inline-title { display: inline; }
	.read-more:hover { text-decoration: underline; }
	.read-more :global(svg) { transition: transform var(--dur-base) var(--ease-out); }
	.expanded .read-more :global(svg) { transform: rotate(180deg); }

	.reading {
		overflow: hidden;
		color: var(--ink);
		font-size: var(--text-body);
		line-height: 20px;
		cursor: text;
	}

	.reading,
	.reading :global(*) {
		user-select: text;
		-webkit-user-select: text;
	}

	.reading :global(.heading) { font-size: inherit; }
	.reading :global(.paragraph) { margin: 0 0 6px; }

	.row-line button:focus-visible,
	.feedback-undo:focus-visible,
	.schedule-slot :global(.schedule-trigger:focus-visible) {
		box-shadow: var(--focus-wash);
	}

	.row-meta {
		grid-area: meta;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 7px;
		margin-top: 6px;
		min-width: 0;
	}

	.row-meta > :global(.tooltip-wrapper) {
		min-width: 0;
		max-width: 100%;
	}

	.row-meta :global(.schedule-chip) {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		white-space: normal;
		overflow-wrap: anywhere;
		row-gap: 0;
	}

	.row-meta :global(.schedule-chip .countdown) { grid-column: 2; }

	@container (min-width: 560px) {
		.home-row:not(.board) .row-line {
			grid-template-columns: minmax(0, 1fr) min(32%, 202px) auto;
			grid-template-areas: 'title meta actions' 'body meta actions' 'detail detail detail';
			padding: 6px 5px 8px 26px;
		}

		.home-row.selecting:not(.board) .row-line {
			grid-template-columns: 16px minmax(0, 1fr) min(32%, 202px);
			grid-template-areas: 'check title meta' '. body meta' '. detail detail';
			padding-left: 4px;
		}

		/* Una programmazione su piu' righe non deve separare titolo ed estratto. */
		.home-row:not(.board) .text:has(+ .excerpt:not(.expanded)) { align-self: end; }
		.home-row:not(.board) .excerpt:not(.headline) { align-self: start; }
		.home-row:not(.board) .excerpt.expanded { grid-area: detail; }
		.home-row:not(.board) .row-meta { margin-top: 0; }
		.home-row:not(.board) .row-actions { align-self: center; }
	}

	.mini {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
		flex-basis: 100%;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.mini.is-hidden {
		opacity: 0;
		pointer-events: none;
	}

	.thumb {
		display: block;
		flex: none;
		width: 38px;
		height: 26px;
		padding: 0;
		overflow: hidden;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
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
		max-width: 100%;
		min-width: 0;
		padding: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 17px;
		white-space: normal;
		overflow-wrap: anywhere;
		text-align: left;
	}

	/* I chip che aprono un Tooltip sono veri bottoni (fuoco da tastiera senza
	   ruoli finti), ma restano visivamente delle etichette in linea. */
	button.chip {
		appearance: none;
		border: 0;
		font-family: var(--font-ui);
		cursor: pointer;
	}

	.chip.model { font-weight: 500; }
	.chip.model.session { font-weight: 400; }
	.chip-text { min-width: 0; }
	.chip.mode::before {
		content: '·';
		color: var(--ink-faint);
	}

	.chip.status {
		gap: 4px;
		--icon-size: 11px;
	}

	.chip.status.starting { color: var(--ink); }
	.chip.status.ready { color: var(--brand-ink); }

	.row-actions {
		grid-area: actions;
		display: inline-flex;
		align-items: center;
		align-self: start;
		gap: 3px;
	}

	.schedule-slot {
		display: inline-flex;
		align-items: center;
	}

	.schedule-slot :global(.menu-button.schedule-trigger.toolbar) {
		height: 28px;
	}

	.pencil,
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
	}

	.home-row:hover .play,
	.home-row:focus-within .play {
		color: var(--ink);
	}

	.pencil:hover {
		background: var(--bg-hover);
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
		.pencil,
		.schedule-slot {
			transition: opacity var(--dur-fast) var(--ease-out);
		}

		.home-row:not(:hover):not(:focus-within) .pencil,
		.home-row:not(:hover):not(:focus-within) .schedule-slot:not(.scheduled-slot) {
			opacity: 0;
		}
	}

	.feedback-inner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: 0 2px 5px;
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
		.schedule-slot :global(.menu-button.schedule-trigger.toolbar),
		.pencil,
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
		.pencil,
		.read-more :global(svg),
		.schedule-slot,
		.play {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .home-row,
	:global(:root[data-animations='false']) .pencil,
	:global(:root[data-animations='false']) .read-more :global(svg),
	:global(:root[data-animations='false']) .schedule-slot,
	:global(:root[data-animations='false']) .play {
		transition: none;
	}
</style>
