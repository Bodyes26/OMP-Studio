<script lang="ts">
	import { flip } from 'svelte/animate';
	import { m } from '#lib/paraglide/messages.js';
	import RulesPanel from './RulesPanel.svelte';
	import ProjectDocsPanel from './ProjectDocsPanel.svelte';
	import EmptyState from './EmptyState.svelte';
	import { taskStore } from '#lib/stores/tasks.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import ProjectDraftsList from './ProjectDraftsList.svelte';
	import { isLaneRoutable, type AutomationBlock, type AutomationGate } from '#lib/agent/automationGate.ts';
	import QueueTaskItem from './QueueTaskItem.svelte';
	import MissedScheduleBanner from './schedule/MissedScheduleBanner.svelte';
	import { chatReveal, revealEase } from '#lib/agent/motion.ts';
	import { motionReduced, Lingering } from '#lib/agent/motionState.svelte.ts';
	import { taskLabel } from '#lib/stores/taskTitle.ts';
	import { IconPlus } from '#lib/icons.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';

	let {
		projectPath,
		projectId = null,
		gate,
		actionError,
		view,
		onCreateTask,
		onEditTask,
		onRunTask,
		onOpenFile,
		agentBusy = false,
		onInitJournal
	}: {
		projectPath: string;
		/** Id del progetto per le bozze; se manca si ricava dal percorso. */
		projectId?: string | null;
		gate: AutomationGate;
		actionError: string | null;
		view: 'queue' | 'rules' | 'project';
		onCreateTask: () => void;
		onEditTask: (taskId: string) => void;
		/** `Promise`: la colonna sa quando l'avvio e' finito (MI-2). */
		onRunTask: (taskId: string, shiftKey: boolean) => Promise<unknown> | void;
		onOpenFile: (relPath: string) => void;
		/** L'agente principale del progetto sta lavorando (la scheda Progetto rilegge a fine lavoro). */
		agentBusy?: boolean;
		/** Avvia `/diario init` come task del progetto. */
		onInitJournal: (storage: 'repo' | 'local') => void;
	} = $props();

	const tasks = $derived(taskStore.tasksFor(projectPath).filter((t) => t.status !== 'dispatching'));
	const draftProjectId = $derived.by(() => {
		if (projectId) return projectId;
		// Senza id esplicito si preferisce la copia attiva (o locale): una gemella
		// remota con lo stesso percorso non deve mostrare le bozze sbagliate.
		const active = projectStore.activeProject;
		if (active?.canonicalProjectPath === projectPath) return active.id;
		const local = projectStore.projects.find(
			(project) => !project.machineId && project.canonicalProjectPath === projectPath
		);
		return local?.id ?? projectPath;
	});
	const isCardView = $derived((settingsStore.appearance.queueView ?? 'compact') === 'cards');

	/**
	 * Blocco di cui si sta mostrando la spiegazione. Si confronta con quello
	 * corrente invece di tenere un booleano: se il motivo cambia o si scioglie
	 * mentre il riquadro e' aperto, il riquadro non resta a spiegare un blocco
	 * che non esiste piu'.
	 */
	let explained = $state<AutomationBlock | null>(null);
	const gateAttention = $derived(gate.block === 'question' || gate.block === 'quota');
	const noticeOpen = $derived(!isLaneRoutable(gate) && explained === gate.block);

	type GateNoticeContent =
		| { kind: 'notice'; detail: string; hint?: string; attention: boolean }
		| { kind: 'note'; note: string };

	const noticeLinger = new Lingering<GateNoticeContent>();

	$effect(() => {
		const current: GateNoticeContent | undefined = noticeOpen
			? { kind: 'notice', detail: gate.detail, hint: gate.hint, attention: gateAttention }
			: gate.note
				? { kind: 'note', note: gate.note }
				: undefined;
		noticeLinger.update(current);
	});

	$effect(() => () => noticeLinger.dispose());

	const DRAG_RESISTANCE_PX = 6;
	// In WebView2/Tauri il drag&drop HTML5 nativo si disattiva con il drop di
	// file nativi: il riordino della coda usa Pointer Events con soglia, come
	// la barra dei progetti.
	let dragCandidate = $state.raw<{ id: string; pointer: number; startX: number; startY: number } | null>(null);
	let draggedId = $state<string | null>(null);
	let dropIndicator = $state.raw<{ id: string; after: boolean } | null>(null);
	let dragListEl = $state<HTMLUListElement | null>(null);
	let suppressClick = false;
	/** Avvii in corso, per id del task (MI-2): la riga dice che sta partendo. */
	let launching = $state<string[]>([]);

	// Le righe nuove animano una volta; apertura e cambio progetto restano
	// fermi (Still-Room Rule) evitando 70 getComputedStyle all'apertura.
	let trackedProject: string | null | undefined;
	let knownTaskIds: Set<string> | null = null;
	let freshTaskIds = $state(new Set<string>());
	$effect.pre(() => {
		const ids = tasks.map((task) => task.id);
		if (trackedProject !== projectPath) {
			trackedProject = projectPath;
			knownTaskIds = null;
		}
		const fresh = new Set<string>();
		if (knownTaskIds) {
			for (const id of ids) if (!knownTaskIds.has(id)) fresh.add(id);
		}
		knownTaskIds = new Set(ids);
		freshTaskIds = fresh;
	});

	function rowReveal(node: Element, fresh: boolean) {
		if (!fresh) return { duration: 0 };
		return chatReveal(node);
	}

	$effect(() => {
		if (!draggedId) return;
		document.body.classList.add('is-dragging-queue-task');
		return () => document.body.classList.remove('is-dragging-queue-task');
	});

	$effect(() => {
		if (!dragCandidate) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			cancelDrag();
		};
		const onCancel = (event: PointerEvent) => {
			if (event.pointerId === dragCandidate?.pointer) cancelDrag();
		};
		window.addEventListener('pointermove', handleDragPointerMove);
		window.addEventListener('pointerup', handleDragPointerUp);
		window.addEventListener('pointercancel', onCancel);
		window.addEventListener('blur', cancelDrag);
		window.addEventListener('keydown', onKey, true);
		return () => {
			window.removeEventListener('pointermove', handleDragPointerMove);
			window.removeEventListener('pointerup', handleDragPointerUp);
			window.removeEventListener('pointercancel', onCancel);
			window.removeEventListener('blur', cancelDrag);
			window.removeEventListener('keydown', onKey, true);
		};
	});

	function handleRowPointerDown(event: PointerEvent, task: { id: string; status: string }) {
		if (event.button !== 0 || !event.isPrimary || task.status !== 'queued' || dragCandidate) return;
		const target = event.target as Element;
		if (!target.closest('.grip') && (event.pointerType === 'touch' ||
			target.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]'))) return;
		dragCandidate = { id: task.id, pointer: event.pointerId, startX: event.clientX, startY: event.clientY };
	}

	function handleDragPointerMove(event: PointerEvent) {
		const candidate = dragCandidate;
		if (!candidate || candidate.pointer !== event.pointerId) return;
		if (!draggedId) {
			if (Math.hypot(event.clientX - candidate.startX, event.clientY - candidate.startY) < DRAG_RESISTANCE_PX) return;
			draggedId = candidate.id;
			dragListEl?.setPointerCapture(event.pointerId);
			window.getSelection()?.removeAllRanges();
		}
		event.preventDefault();
		updateDragPosition(event);
	}

	// Durante il gesto cambia solo il tratto. L'ordine e' condiviso tra
	// macchine: non pubblicare mai una posizione intermedia o annullata.
	function updateDragPosition(event: PointerEvent) {
		const list = dragListEl;
		const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-task-id]');
		const id = row?.dataset.taskId;
		if (!row || !list?.contains(row) || !id || id === draggedId) {
			dropIndicator = null;
			return;
		}
		const rect = row.getBoundingClientRect();
		const after = event.clientY >= rect.top + rect.height / 2;
		if (dropIndicator?.id !== id || dropIndicator.after !== after) dropIndicator = { id, after };
	}

	function cancelDrag() {
		dragCandidate = null;
		draggedId = null;
		dropIndicator = null;
	}

	function handleDragPointerUp(event: PointerEvent) {
		if (dragCandidate?.pointer !== event.pointerId) return;
		if (draggedId) {
			updateDragPosition(event);
			const drop = dropIndicator;
			if (drop) {
				const queued = tasks.filter(task => task.status === 'queued');
				const from = queued.findIndex(task => task.id === draggedId);
				const to = queued.findIndex(task => task.id === drop.id);
				if (from >= 0 && to >= 0) {
					taskStore.moveTaskToIndex(draggedId, to + Number(drop.after) - Number(from < to));
				}
			}
			suppressClick = true;
			setTimeout(() => (suppressClick = false), 0);
		}
		cancelDrag();
	}


	/**
	 * Un agente occupato non blocca piu' la coda: il routing (W09) decide se il
	 * task parte su `Principale` o in una corsia isolata. `Shift` salta anche
	 * la spiegazione: l'utente ha gia' chiesto una corsia nuova.
	 */
	async function runOrExplain(taskId: string, shiftKey: boolean) {
		if (!shiftKey && !isLaneRoutable(gate)) {
			explained = gate.block;
			return;
		}
		// Un secondo click mentre il primo avvio e' in volo aprirebbe un doppione.
		if (launching.includes(taskId)) return;
		launching = [...launching, taskId];
		try {
			await onRunTask(taskId, shiftKey);
		} finally {
			launching = launching.filter((entry) => entry !== taskId);
		}
	}

	/** Il task di questa coda che si sta avviando adesso, per la riga di stato. */
	const launchingLabel = $derived.by(() => {
		const running = tasks.find((task) => launching.includes(task.id));
		return running
			? (taskLabel(running) || (running.images?.length ? m.queue_drawer_title_only_images() : m.queue_drawer_title_new_task()))
			: '';
	});

</script>

<div class="agent-panel">

	{#if actionError}
		<div class="action-error" role="alert" aria-live="assertive">{actionError}</div>
	{/if}

	{#if view === 'queue'}
		<div class="panel-tab-body">
			<div class="queue-toolbar">
				<button type="button" class="new-task ui-press" onclick={onCreateTask} aria-label={m.ui_agentpanel_crea_nuovo_task_eca5()}>
					<span class="new-task-main">
						<IconPlus />
						<span class="new-task-text">{m.agent_panel_new_task_btn()}</span>
					</span>
					<kbd class="new-task-kbd">Ctrl+Alt+K</kbd>
				</button>
				{#if !gate.ready}
					<button
						type="button"
						class="automation-state ui-press"
						class:attention={gateAttention}
						class:active={noticeOpen}
						aria-expanded={noticeOpen}
						aria-controls="agent-queue-gate-notice"
						aria-label={m.gate_state_aria({ label: gate.label })}
						onclick={() => explained = noticeOpen ? null : gate.block}
					>
						<StatusMark status={gateAttention ? 'attention' : 'pending'} active={gateAttention} />
						<span class="state-label">{gate.label}</span>
					</button>
				{/if}
			</div>

			<div role="status" aria-live="polite">
				{#if noticeLinger.shown !== undefined}
					<div class={noticeLinger.leaving ? 'tray-out' : 'tray-in'}>
						<div class="tray-fold-inner">
							{#if noticeLinger.shown.kind === 'notice'}
								<div id="agent-queue-gate-notice" class="automation-notice" class:attention={noticeLinger.shown.attention}>
									<strong>{m.gate_notice_title()}</strong>
									<span>{noticeLinger.shown.detail}</span>
									{#if noticeLinger.shown.hint}<span class="automation-hint">{noticeLinger.shown.hint}</span>{/if}
									<button
										type="button"
										class="ui-button ui-button-secondary"
										onclick={() => explained = null}
									>
										{m.gate_notice_dismiss()}
									</button>
								</div>
							{:else if noticeLinger.shown.kind === 'note'}
								<div class="automation-note">{noticeLinger.shown.note}</div>
							{/if}
						</div>
					</div>
				{/if}
			</div>

			<!-- Avvio in corso (MI-2): il click ha fatto qualcosa e lo dice. -->
			{#if launchingLabel}
				<div class="automation-note" role="status">{m.project_tabs_queue_starting({ task: launchingLabel })}</div>
			{/if}

			<!-- Reset passato a Studio chiuso: i task programmati aspettano una scelta. -->
			<MissedScheduleBanner {tasks} />

			<div class="queue-scroll" data-queue-scroll>
			<ul
				class="queue-list"
				class:queue-cards={isCardView}
				aria-label={m.queue_drawer_heading()}
				bind:this={dragListEl}
				onclickcapture={(event) => {
					if (suppressClick) {
						event.preventDefault();
						event.stopPropagation();
					}
				}}
			>
				{#if tasks.length === 0}
					<li class="empty-task-container">
						<EmptyState
							variant="no-tasks"
							compact={true}
							primaryAction={{
								label: m.agent_panel_new_task_btn(),
								shortcut: 'Ctrl+Alt+K',
								onClick: onCreateTask
							}}
						/>
					</li>
				{:else}
					{#each tasks as task (task.id)}
						<li
							class="task-row"
							class:dragging={draggedId === task.id}
							class:drag-before={dropIndicator?.id === task.id && !dropIndicator.after}
							class:drag-after={dropIndicator?.id === task.id && dropIndicator.after}
							data-task-id={task.id}
							in:rowReveal={freshTaskIds.has(task.id)}
							out:chatReveal
							animate:flip={{ duration: motionReduced() ? 0 : 230, easing: revealEase }}
							onpointerdown={(event) => handleRowPointerDown(event, task)}
						>
							{#if taskStore.rollbackSeq[task.id]}
								{#key taskStore.rollbackSeq[task.id]}
									<span class="task-flash" aria-hidden="true"></span>
								{/key}
							{/if}
							<QueueTaskItem
								{task}
								blocked={!isLaneRoutable(gate)}
								attention={gateAttention}
								blockedTitle={`${gate.detail} ${gate.hint}`.trim()}
								explainId="agent-queue-gate-notice"
								explainOpen={noticeOpen}
								reorderable
								onLaunch={({ shiftKey }) => runOrExplain(task.id, shiftKey)}
								onEdit={() => onEditTask(task.id)}
								{onOpenFile}
							/>
						</li>
					{/each}
				{/if}
			</ul>
			<!-- Le bozze restano fuori dalla lista eseguibile: nessun avvio, solo
			     ripristino nel composer ed eliminazione esplicita (CMP-010..014). -->
			<ProjectDraftsList projectIds={[draftProjectId]} />
			</div>
		</div>
	{:else if view === 'rules'}
		<div class="panel-tab-body">
			<RulesPanel {projectPath} {onOpenFile} />
		</div>
	{:else}
		<div class="panel-tab-body">
			<ProjectDocsPanel {projectPath} {agentBusy} {onOpenFile} {onInitJournal} />
		</div>
	{/if}
</div>

<style>
	.agent-panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--bg-base);
	}


	.action-error {
		margin: 0 var(--space-2) var(--space-2);
		padding: var(--space-2);
		border-radius: var(--radius-md);
		background: var(--danger-dim);
		color: var(--ink);
		font-size: var(--text-label);
		line-height: 1.4;
	}

	/* Due righe: il pannello Agente e' una colonna strettissima e affiancare
	   "Nuovo task" al chip di stato spezzava l'etichetta del pulsante su due
	   righe. Pulsante a piena larghezza, stato sotto, entrambi centrati. */
	.queue-toolbar {
		padding: var(--space-2);
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: var(--space-1);
	}

	.new-task {
		width: 100%;
		height: 28px;
		padding: 0 var(--space-2);
		display: inline-flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-1);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 500;
		--icon-size: 14px;
		white-space: nowrap;
		cursor: pointer;
	}

	.new-task-main {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}

	.new-task-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.new-task-kbd {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		padding: 0 4px;
		line-height: 1.3;
		flex-shrink: 0;
	}

	.new-task:hover {
		background: var(--bg-hover);
	}

	.new-task:hover .new-task-kbd {
		color: var(--ink-muted);
		border-color: var(--line-strong);
	}

	.new-task:active {
		background: var(--bg-active);
	}

	.automation-state {
		width: 100%;
		min-width: 0;
		min-height: 22px;
		padding: 3px var(--space-2);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
	}

	/* L'ellissi vive sull'etichetta: su un contenitore flex non si applica. */
	.state-label {
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.automation-state:hover,
	.automation-state.active {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.automation-state.attention {
		border-color: color-mix(in srgb, var(--warn) 35%, transparent);
		background: color-mix(in srgb, var(--warn) 8%, transparent);
		color: var(--warn);
	}

	.automation-state.attention:hover,
	.automation-state.attention.active {
		background: color-mix(in srgb, var(--warn) 15%, transparent);
		color: var(--warn);
	}


	.automation-notice,
	.automation-note {
		margin: 0 var(--space-2) var(--space-2);
		padding: var(--space-2);
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-1);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink-muted);
		font-size: var(--text-xs);
		line-height: 1.45;
		overflow-wrap: anywhere;
	}


	.automation-notice.attention {
		border-color: color-mix(in srgb, var(--warn) 35%, transparent);
		background: color-mix(in srgb, var(--warn) 8%, var(--bg-raised));
	}
	.automation-notice strong {
		color: var(--ink);
	}

	.automation-hint {
		color: var(--ink);
	}


	.automation-note {
		border-color: var(--line);
		background: var(--bg-raised);
		color: var(--ink-faint);
	}
	.panel-tab-body {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
	}

	.queue-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		display: flex;
		flex-direction: column;
	}

	.queue-list {
		list-style: none;
		margin: 0;
		padding: 0 0 var(--space-2) 0;
		flex: none;
	}

	.queue-list.queue-cards {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-1) var(--space-2);
	}
	.empty-task-container {
		list-style: none;
		padding: 0;
		width: 100%;
	}

	/* La riga visibile e' `QueueTaskItem`: il `<li>` porta solo trascinamento,
	   animazioni di lista e il lampo del rollback. Fuori vista il browser
	   salta layout e pittura; l'altezza stimata tiene fermo lo scorrimento. */
	.task-row {
		position: relative;
		flex-shrink: 0;
		border-radius: var(--radius-md);
		content-visibility: auto;
		contain-intrinsic-size: auto 120px;
	}

	.queue-list.queue-cards .task-row {
		border-radius: var(--radius-md);
		contain-intrinsic-size: auto 190px;
	}

	/* Presa e destinazione durante il riordino: la riga sollevata resta al suo
	   posto, il tratto marca dove cadra'. Il gesto successivo non aspetta. */
	.task-row.dragging {
		z-index: 2;
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-raise);
	}

	.task-row.dragging :global(.queue-task) {
		background: var(--bg-raised);
		border-radius: var(--radius-md);
	}

	.task-row.drag-before::before,
	.task-row.drag-after::before {
		content: '';
		position: absolute;
		left: 4px;
		right: 4px;
		height: 2px;
		border-radius: var(--radius-full);
		background: var(--brand);
		pointer-events: none;
		z-index: 3;
	}

	.task-row.drag-before::before {
		top: 0;
	}

	.task-row.drag-after::before {
		bottom: 0;
	}

	@media (prefers-reduced-motion: no-preference) {
		.task-row {
			transition: box-shadow var(--dur-gesture) var(--ease-out);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.task-row {
			transition: none;
		}
	}

	:global(body.is-dragging-queue-task),
	:global(body.is-dragging-queue-task *) {
		user-select: none !important;
		cursor: grabbing !important;
	}

	.task-flash {
		position: absolute;
		inset: 0;
		pointer-events: none;
		border-radius: inherit;
		background: color-mix(in srgb, var(--brand) 35%, transparent);
		opacity: 0;
		animation: task-flash var(--dur-flash) var(--ease-reveal) both;
		z-index: 1;
	}

	@keyframes task-flash {
		from {
			opacity: 0.85;
		}
	}
</style>
