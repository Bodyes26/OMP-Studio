<script lang="ts">
	/**
	 * Coda rapida di un progetto, vista interna del popover dei tab (TPR-012..017).
	 *
	 * Vive dentro la card del popover: non ha testata, pulsante Indietro o X —
	 * li rende il genitore. Lo stato del popover resta al genitore; qui c'e'
	 * solo il contenuto della coda di un progetto.
	 *
	 * Cosa mostra:
	 * - in alto l'avvio automatico del progetto con `Switch`, con la label
	 *   cliccabile che attiva lo switch (TPR-012);
	 * - ogni task con titolo e badge del modello con il logo del provider
	 *   risolto dai contratti reali della coda, e nient'altro (TPR-013);
	 * - quattro azioni sempre presenti come icone che si espandono al passaggio
	 *   del puntatore o al fuoco: Avvia, Avvia su nuovo worktree, Modifica,
	 *   Programma (TPR-014). Titolo e badge del task non si spostano.
	 *
	 * Niente «Nuovo task», niente elenco delle code degli altri progetti, niente
	 * prompt: quelle azioni restano dove sono sempre state (TPR-017).
	 */
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { taskStore, type StudioTask } from '#lib/stores/tasks.svelte.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import { taskLabel } from '#lib/stores/taskTitle.ts';
	import { resolveTaskModelBadge } from './taskModelBadge.ts';
	import { IconGitBranch, IconPencil, IconPlay, IconWarning } from '#lib/icons.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import ProviderLogo from './models/ProviderLogo.svelte';
	import ScheduleMenu from './schedule/ScheduleMenu.svelte';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import type { DispatchCopy } from '#lib/stores/autoDispatchOwner.ts';
	import { applyAutoDispatch } from '#lib/stores/autoDispatchSwitch.ts';
	import { autoDispatchRow } from '#lib/stores/autoDispatchPlan.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { taskPreparation } from '#lib/stores/taskPreparation.svelte.ts';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import {
		createScheduleUndoRecord,
		resolveScheduleUndo,
		sameSchedule,
		taskRowClick,
		type ScheduleUndoRecord
	} from '#lib/agent/homeRow.ts';
	import { motionReduced, TRAY_EXIT_MS } from '#lib/agent/motionState.svelte.ts';

	interface Props {
		project: Project;
		/**
		 * Avvio in background (TPR-015): la card resta aperta. Con `follow` la
		 * card si chiude dopo che la callback ha risposto, cosi' un avvio
		 * rifiutato resta leggibile. `newWorktree` chiede una corsia isolata: la
		 * rotta la decide il dispatcher reale, non questo componente.
		 * Restituisce true solo dopo l'avvio; false indica una conferma ancora
		 * aperta, non un task gia' partito.
		 */
		onRunTask?: (
			projectId: string,
			taskId: string,
			follow: boolean,
			newWorktree?: boolean
		) => boolean | Promise<boolean>;
		/** Apre il progetto e il task nel Task Editor esistente. */
		onEditTask?: (projectId: string, taskId: string) => void;
		/** Informa sul blocco corrente, senza duplicare il routing del dispatcher. */
		canRunTask?: (projectId: string) => boolean;
		runReason?: (projectId: string) => string;
		/** Perche' la coda aspetta con l'auto-avvio acceso; vuoto se non aspetta. */
		waitReason?: (projectId: string) => string;
		/** Chiude l'intero popover. */
		onClose: () => void;
	}

	let { project, onRunTask, onEditTask, canRunTask, runReason, waitReason, onClose }: Props = $props();

	/**
	 * Chi avvia la coda di questo progetto (F20). Su una macchina sola non c'è
	 * nulla da dire; su un progetto condiviso la riga dice se l'auto-avvio è
	 * qui, altrove, o spento ovunque — senza questa etichetta l'interruttore
	 * spento sembra un errore invece di una scelta.
	 */
	const ownerCopies = $derived<DispatchCopy[]>([project, ...projectOrder.copiesOf(project)].map((copy) => ({
		machineId: copy.machineId ?? LOCAL_MACHINE,
		name: copy.machineId && copy.machineId !== LOCAL_MACHINE
			? (linkStore.machineFor(copy.machineId)?.name ?? copy.machineId)
			: (linkStore.status.name || m.machine_indicator_this_device()),
		online: copy.machineId && copy.machineId !== LOCAL_MACHINE
			? (linkStore.machineFor(copy.machineId)?.online ?? false)
			: true,
		autoDispatch: copy.autoDispatch,
		enabledAt: copy.autoDispatchAt ?? null,
		lastUsed: copy.lastOpened ?? null
	})));

	const ownerHint = $derived.by(() => {
		// Ricalcolato qui invece che passando un secondo stato: la riga deve
		// seguire gli stessi dati dell'interruttore, o si contraddicono.
		const copies = ownerCopies;
		const enabled = copies.filter((copy) => copy.autoDispatch);
		if (copies.length <= 1) return '';
		if (enabled.length === 0) return m.project_tabs_queue_owner_none();
		if (enabled.length > 1) return m.project_tabs_queue_owner_conflict();
		const owner = enabled[0];
		if (owner.machineId !== LOCAL_MACHINE) {
			return owner.online
				? m.project_tabs_queue_owner_elsewhere({ name: owner.name })
				: m.project_tabs_queue_owner_offline({ name: owner.name });
		}
		return '';
	});

	/**
	 * Accendere qui l'auto-avvio lo spegne sulle altre copie (F20): la
	 * designazione è l'interruttore, non un'impostazione separata.
	 *
	 * La regola per copia sta in `autoDispatchSwitch.ts`, la stessa del
	 * popover: per una tessera remota prima si cambiava solo la vista e il
	 * comando all'host non partiva mai (l'interruttore sembrava acceso e nulla
	 * partiva), e la copia locale non veniva spenta accendendo la remota.
	 */
	function setAutoDispatchExclusive(checked: boolean): void {
		void applyAutoDispatch(switchRows, project.id, checked).catch((failure) => showError(
			failure instanceof Error ? failure.message : String(failure)
		));
	}

	/** Le copie del progetto nella forma dell'interruttore (questa + gemelle). */
	const switchRows = $derived(
		[project, ...projectOrder.copiesOf(project)].map(autoDispatchRow)
	);

	let inFlight = $state<string[]>([]);
	let error = $state('');
	/** Destinatario dell'errore: un esito in ritardo non parla di un altro progetto. */
	let errorProjectId = $state<string | null>(null);
	/** Conferma breve dell'avvio riuscito: la card resta aperta e lo stato e' visibile. */
	let startedLabel = $state('');
	let startedTimer: ReturnType<typeof setTimeout> | undefined;

	const SCHEDULE_FEEDBACK_MS = 8000;

	interface ScheduleFeedbackState {
		record: ScheduleUndoRecord;
		message: string;
		leaving: boolean;
	}

	let scheduleFeedback = $state<Record<string, ScheduleFeedbackState>>({});
	const feedbackTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const leaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

	function cancelFeedbackTimers(id: string) {
		const feedbackTimer = feedbackTimers.get(id);
		if (feedbackTimer) clearTimeout(feedbackTimer);
		feedbackTimers.delete(id);
		const leaveTimer = leaveTimers.get(id);
		if (leaveTimer) clearTimeout(leaveTimer);
		leaveTimers.delete(id);
	}

	function setFeedback(id: string, value: ScheduleFeedbackState | null) {
		const next = { ...scheduleFeedback };
		if (value) next[id] = value;
		else delete next[id];
		scheduleFeedback = next;
	}

	function removeFeedback(id: string) {
		cancelFeedbackTimers(id);
		if (!scheduleFeedback[id]) return;
		setFeedback(id, null);
	}

	function clearFeedback(id: string) {
		cancelFeedbackTimers(id);
		const current = scheduleFeedback[id];
		if (!current) return;
		if (motionReduced()) {
			removeFeedback(id);
			return;
		}
		setFeedback(id, { ...current, leaving: true });
		leaveTimers.set(
			id,
			setTimeout(() => {
				leaveTimers.delete(id);
				removeFeedback(id);
			}, TRAY_EXIT_MS)
		);
	}

	function resetFeedback() {
		for (const id of new Set([...feedbackTimers.keys(), ...leaveTimers.keys()])) {
			cancelFeedbackTimers(id);
		}
		scheduleFeedback = {};
	}

	function feedbackUndoAllowed(task: StudioTask): boolean {
		const current = scheduleFeedback[task.id];
		if (!current) return false;
		return resolveScheduleUndo(
			current.record,
			task,
			Math.max(Date.now(), scheduleStore.now)
		).allowed;
	}

	function scheduleChanged(task: StudioTask, previous: StudioTask['schedule']) {
		const after = task.schedule;
		if (sameSchedule(previous, after)) return;
		const record = createScheduleUndoRecord(task, previous, after);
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
		cancelFeedbackTimers(task.id);
		setFeedback(task.id, { record, message, leaving: false });
		feedbackTimers.set(
			task.id,
			setTimeout(() => {
				feedbackTimers.delete(task.id);
				clearFeedback(task.id);
			}, SCHEDULE_FEEDBACK_MS)
		);
	}

	function undoFeedback(task: StudioTask, event: MouseEvent) {
		const current = scheduleFeedback[task.id];
		if (!current) return;
		const verdict = resolveScheduleUndo(
			current.record,
			task,
			Math.max(Date.now(), scheduleStore.now)
		);
		const row = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('.task');
		clearFeedback(task.id);
		if (verdict.allowed) {
			// Togliere o ripristinare la programmazione non avvia mai il task.
			taskStore.setSchedule(task.id, verdict.next, task.projectPath);
		}
		row?.querySelector<HTMLElement>('.schedule-trigger')?.focus({ preventScroll: true });
	}

	/**
	 * Coda del progetto dal contratto reale (`tasksFor`): solo le voci in
	 * attesa. Un task gia' in corso o concluso non si avvia e non si programma,
	 * e mostrarlo qui con quattro icone spente sarebbe una promessa falsa.
	 */
	const tasks = $derived(
		project.canonicalProjectPath
			? taskStore.tasksFor(project.canonicalProjectPath).filter((task) => task.status === 'queued')
			: []
	);
	const ready = $derived(canRunTask?.(project.id) ?? false);
	const reason = $derived(runReason?.(project.id) ?? '');
	const waiting = $derived(tasks.length > 0 ? (waitReason?.(project.id) ?? '') : '');
	/**
	 * L'host ha chiuso il progetto: la coda resta qui e non parte (S3-06,
	 * R-MI-15). Mostrato solo quando c'e' davvero una coda in attesa.
	 */
	const closedOnHost = $derived.by(() => {
		if (tasks.length === 0) return '';
		if (!project.machineId || project.machineId === LOCAL_MACHINE) return '';
		if (!project.canonicalProjectPath) return '';
		if (!taskStore.remoteQueueOrphaned(project.canonicalProjectPath)) return '';
		return m.machines_queue_project_closed({
			machine: linkStore.machineFor(project.machineId)?.name ?? project.machineId
		});
	});
	const autoDispatchId = $derived(`popover-auto-dispatch-${project.id}`);
	const autoDispatchLabelId = $derived(`${autoDispatchId}-label`);
	/** Il task di questa coda attualmente in avvio, se c'e'. */
	const runningLabel = $derived.by(() => {
		const running = tasks.find((task) => inFlight.includes(flightKey(project.id, task.id)));
		return running ? labelOf(running) : '';
	});

	let mountedProjectId: string | null = null;
	$effect(() => {
		if (project.id === mountedProjectId) return;
		mountedProjectId = project.id;
		error = '';
		errorProjectId = null;
		startedLabel = '';
		clearTimeout(startedTimer);
		resetFeedback();
	});

	$effect(() => {
		const ids = new Set(tasks.map((task) => task.id));
		untrack(() => {
			for (const id of Object.keys(scheduleFeedback)) {
				if (!ids.has(id)) removeFeedback(id);
			}
		});
	});

	$effect(() => () => {
		clearTimeout(startedTimer);
		resetFeedback();
	});

	/** Chiave stabile di un avvio: progetto e task, non un solo id che si ripete. */
	function flightKey(projectId: string, taskId: string): string {
		return `${projectId}:${taskId}`;
	}

	/** Il titolo del task, con gli stessi ripieghi della coda reale. */
	function labelOf(task: StudioTask): string {
		return (
			taskLabel(task) ||
			(task.images?.length ? m.queue_drawer_title_only_images() : m.queue_drawer_title_new_task())
		);
	}

	/** Stesso limite reale di `QueueTaskItem`: un prompt vuoto senza immagini non parte. */
	function hasContent(task: StudioTask): boolean {
		return Boolean(task.prompt.trim()) || (task.images?.length ?? 0) > 0;
	}

	function launchDisabled(task: StudioTask): boolean {
		return (
			inFlight.includes(flightKey(project.id, task.id)) ||
			taskStartPending.forTask(task.id) !== null ||
			!hasContent(task)
		);
	}

	function showError(message: string) {
		error = message;
		errorProjectId = project.id;
	}

	/**
	 * Avvio in background. Il destinatario si cattura prima dell'await: un cambio
	 * di progetto nel frattempo non deve chiudere la card sbagliata ne' scrivere
	 * l'esito nella vista di un altro progetto.
	 *
	 * Il gate non spegne il pulsante: `Principale` occupata non e' un blocco, e'
	 * una deviazione che il dispatcher reale sa fare (corsia nuova o domanda di
	 * concorrenza). Un blocco vero torna dal dispatcher e finisce nella riga di
	 * stato, quindi nessuna partenza finta e nessun silenzio. `reason` resta nel
	 * tooltip per dire prima del click cosa sta occupando la corsia.
	 */
	async function run(task: StudioTask, follow: boolean, newWorktree: boolean) {
		if (!onRunTask || launchDisabled(task)) return;
		const projectId = project.id;
		const taskId = task.id;
		const key = flightKey(projectId, taskId);
		inFlight = [...inFlight, key];
		error = '';
		errorProjectId = null;
		try {
			const started = await onRunTask(projectId, taskId, follow, newWorktree || undefined);
			if (!started) return;
			if (project.id !== projectId) return;
			if (follow) {
				onClose();
				return;
			}
			// Avvio in background riuscito: la card resta aperta e dice cosa e'
			// partito, cosi' il click non sembra non aver fatto nulla.
			clearTimeout(startedTimer);
			startedLabel = labelOf(task);
			startedTimer = setTimeout(() => (startedLabel = ''), 4000);
		} catch (failure) {
			if (project.id === projectId) {
				showError(failure instanceof Error ? failure.message : String(failure));
			}
		} finally {
			inFlight = inFlight.filter((entry) => entry !== key);
		}
	}

	/** Modifica apre progetto e task nell'editor esistente e chiude la card. */
	function edit(task: StudioTask) {
		if (!onEditTask) return;
		const projectId = project.id;
		onEditTask(projectId, task.id);
		if (project.id === projectId) onClose();
	}

	/** Una sola riga di stato: esito, avvio in corso. Niente spiegazioni fisse. */
	const hasNotice = $derived(
		Boolean((error && errorProjectId === project.id) || startedLabel || runningLabel)
	);

	function runTitle(task: StudioTask): string {
		if (!hasContent(task)) return m.agent_panel_empty_prompt();
		return ready
			? m.ui_projectpopover_avvia_in_background_ctrl_click_avvia_e_6a02()
			: reason || m.topbar_queue_not_runnable();
	}
</script>

<div class="queue-view">
	<div class="auto-row">
		<label class="auto-label" for={autoDispatchId} id={autoDispatchLabelId}>
			{m.project_tabs_queue_auto_dispatch()}
		</label>
		<Tooltip
			text={project.autoDispatch
				? m.project_tabs_queue_auto_dispatch_on_tip()
				: m.project_tabs_queue_auto_dispatch_off_tip()}
			placement="top"
			offset={6}
		>
			<Switch
				id={autoDispatchId}
				checked={project.autoDispatch}
				ariaLabelledBy={autoDispatchLabelId}
				onChange={(checked) => setAutoDispatchExclusive(checked)}
			/>
		</Tooltip>
	</div>
	{#if ownerHint}
		<p class="owner-hint">{ownerHint}</p>
	{/if}
	{#if closedOnHost}
		<p class="owner-hint" role="status">{closedOnHost}</p>
	{/if}
	{#if waiting}
		<p class="owner-hint" role="status">{waiting}</p>
	{/if}

	{#if tasks.length === 0}
		<p class="empty">{m.project_tabs_queue_empty()}</p>
	{:else}
		<ul class="task-list" aria-label={m.queue_drawer_project_tasks_aria({ project: project.name })}>
			{#each tasks as task (task.id)}
				{@const badge = resolveTaskModelBadge(task)}
				{@const label = labelOf(task)}
				{@const disabled = launchDisabled(task)}
				{@const startPending = taskStartPending.forTask(task.id)}
				{@const feedback = scheduleFeedback[task.id]}
				{@const preparation = taskPreparation.state(task)?.status}
				<!-- Modifica e' anche un pulsante raggiungibile da tastiera. -->
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<li class="task" class:editable={!!onEditTask} onclick={(event) => {
					if (taskRowClick(event) === 'edit') edit(task);
				}}>
					<div class="task-head">
						<span class="task-title" title={label}>{label}</span>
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
						<Tooltip text={badge.tooltip} placement="top" offset={4}>
							<span class="model-badge" class:session={badge.isSession}>
								{#if badge.provider}
									<ProviderLogo provider={badge.provider} size={11} />
								{/if}
								<span class="model-name">{badge.label}</span>
							</span>
						</Tooltip>
					</div>
					<div class="actions">
						<Tooltip text={runTitle(task)} placement="top" offset={6}>
							<button
								type="button"
								class="action ui-press"
								{disabled}
								aria-label={m.project_tabs_queue_run_aria({ task: label })}
								onclick={(event) => void run(task, event.ctrlKey || event.metaKey, false)}
							>
								<IconPlay />
								<span class="action-label" aria-hidden="true">{m.queue_drawer_run_btn()}</span>
							</button>
						</Tooltip>
						<Tooltip text={m.project_tabs_queue_worktree_title()} placement="top" offset={6}>
							<button
								type="button"
								class="action ui-press"
								{disabled}
								aria-label={m.project_tabs_queue_worktree_aria({ task: label })}
								onclick={(event) => void run(task, event.ctrlKey || event.metaKey, true)}
							>
								<IconGitBranch />
								<span class="action-label" aria-hidden="true">{m.project_tabs_queue_worktree()}</span>
							</button>
						</Tooltip>
						<Tooltip text={m.project_popover_edit_task_title()} placement="top" offset={6}>
							<button
								type="button"
								class="action ui-press"
								disabled={!onEditTask}
								aria-label={m.project_popover_edit_task_aria({ task: label })}
								onclick={() => edit(task)}
							>
								<IconPencil />
								<span class="action-label" aria-hidden="true">{m.queue_drawer_edit_btn()}</span>
							</button>
						</Tooltip>
						<ScheduleMenu
							task={task}
							align="right"
							size="row"
							label={m.project_tabs_queue_schedule()}
							onChanged={(previous) => scheduleChanged(task, previous)}
						/>
					</div>
					{#if feedback}
						<div
							class="schedule-feedback {feedback.leaving ? 'tray-out' : 'tray-in'}"
							role="status"
							aria-live="polite"
						>
							<div class="tray-fold-inner">
								<div class="feedback-inner">
									<span class="feedback-text">{feedback.message}</span>
									{#if feedbackUndoAllowed(task)}
										<button
											type="button"
											class="feedback-undo ui-press"
											onclick={(event) => undoFeedback(task, event)}
										>
											{m.home_row_undo()}
										</button>
									{/if}
								</div>
							</div>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	<!-- Regione di stato sempre presente: un annuncio che nasce insieme al testo
	     non viene letto dagli screen reader. -->
	<p
		class="notice"
		class:error={Boolean(error) && errorProjectId === project.id}
		class:quiet={!hasNotice}
		role="status"
		aria-live="polite"
	>
		{#if error && errorProjectId === project.id}
			<IconWarning aria-hidden="true" />
			<span>{error}</span>
		{:else if startedLabel}
			<span>{m.project_tabs_queue_started({ task: startedLabel })}</span>
		{:else if runningLabel}
			<span>{m.project_tabs_queue_starting({ task: runningLabel })}</span>
		{/if}
	</p>
</div>

<style>
	.queue-view {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	/* Avvio automatico: etichetta cliccabile e switch sulla stessa linea.
	   Nessuna spiegazione permanente: il perche' sta nel tooltip. */
	/* Chi avvia la coda, su un progetto condiviso: una riga sola, in tono
	   basso. Su una macchina sola non compare. */
	.owner-hint {
		margin: -2px 0 8px;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.4;
	}

	.auto-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		min-height: 24px;
		margin-bottom: 6px;
	}

	.auto-label {
		font-size: var(--text-label);
		color: var(--ink-muted);
		cursor: pointer;
		user-select: none;
	}

	.auto-row:hover .auto-label {
		color: var(--ink);
	}

	.task-list {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
		/* Linea sottile fra il contesto dell'avvio automatico e le righe:
		   il primo task non si legge come una terza riga di quelle sopra. */
		border-top: 1px solid var(--line);
		/* Elenco lungo: scorre dentro la card, cosi' la riga dell'avvio automatico
		   resta a vista. Il tetto e' lo spazio della tappa del genitore
		   (`min(65vh, --anchored-space - 104px)`) meno i suoi 16+16 px di padding
		   e le due righe qui sopra; `max(180px, ...)` tiene leggibile la lista
		   anche in finestre molto basse, dove poi scorre la card intera. */
		max-height: max(180px, calc(min(65vh, var(--anchored-space, 82vh) - 104px) - 62px));
		overflow-y: auto;
		scrollbar-width: thin;
	}

	/* Fuori vista il browser salta layout e pittura; l'altezza stimata tiene
	   fermo lo scorrimento della lista. */
	.task {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-2) 0;
		min-width: 0;
		content-visibility: auto;
		contain-intrinsic-size: auto 86px;
	}

	.task.editable { cursor: pointer; }
	.task.editable:hover .task-title { color: var(--brand-ink); }
	.chip.status.ready { color: var(--brand-ink); }

	.chip.status {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 1px 4px;
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		color: var(--brand);
		font-size: var(--text-caption);
		line-height: 1.25;
		--icon-size: 11px;
	}

	.schedule-feedback {
		min-width: 0;
	}

	.feedback-inner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: 0 2px 2px;
	}

	.feedback-text {
		min-width: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.feedback-undo {
		flex: none;
		display: inline-flex;
		align-items: center;
		min-height: 24px;
		padding: 2px 6px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		font-size: var(--text-caption);
		font-weight: 600;
		cursor: pointer;
	}

	.feedback-undo:hover {
		background: var(--bg-hover);
	}

	.task + .task {
		border-top: 1px solid var(--line);
	}

	.task-head {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 3px;
		min-width: 0;
	}

	.task-title {
		display: -webkit-box;
		min-width: 0;
		max-width: 100%;
		font-size: var(--text-body, 13px);
		font-weight: 500;
		line-height: 1.45;
		color: var(--ink);
		overflow-wrap: anywhere;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.model-badge {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: 0 1 auto;
		max-width: 100%;
		padding: 0 5px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 16px;
		white-space: nowrap;
		overflow: hidden;
	}

	.model-badge.session {
		color: var(--ink-faint);
	}

	.model-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 2px;
		min-width: 0;
	}

	.action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		gap: 0;
		height: 28px;
		min-width: 30px;
		padding: 0 6px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		cursor: pointer;
		overflow: hidden;
		--icon-size: 14px;
	}

	.action:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.action:focus-visible {
		background: var(--bg-hover);
		color: var(--ink);
		box-shadow: var(--focus-wash);
	}

	.action:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.action-label {
		max-width: 0;
		opacity: 0;
		overflow: hidden;
		white-space: nowrap;
		font-size: var(--text-caption);
		transition:
			max-width var(--dur-base) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out),
			margin-left var(--dur-base) var(--ease-out);
	}

	/* Il tetto tiene le quattro azioni dentro i 274 px di contenuto anche con
	   due etichette aperte insieme (puntatore su una, fuoco su un'altra). */
	.action:hover:not(:disabled) .action-label,
	.action:focus-visible .action-label {
		max-width: 68px;
		opacity: 1;
		margin-left: 6px;
	}

	.empty {
		margin: 0;
		padding: 18px 4px;
		text-align: center;
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.notice {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		margin: 4px 0 0;
		padding: 0 4px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		overflow-wrap: anywhere;
		--icon-size: 13px;
	}

	/* Nessun annuncio in corso: la riga non occupa spazio ma resta nel DOM per
	   gli screen reader. */
	.notice.quiet {
		margin: 0;
		padding: 0;
		height: 0;
		min-height: 0;
		overflow: hidden;
	}

	.notice.error {
		color: var(--danger);
	}

	.notice :global(svg) {
		flex: none;
		margin-top: 1px;
	}

	@media (prefers-reduced-motion: reduce) {
		.action-label {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .action-label {
		transition: none;
	}
</style>
