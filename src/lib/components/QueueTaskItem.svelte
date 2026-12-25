<script module lang="ts">
	// Chiave della conferma per istanza: lo stesso task puo' comparire insieme
	// nel pannello Agente e nel cassetto globale, ma conferma una riga sola.
	let confirmKeySeq = 0;
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { taskStore, type StudioTask } from '#lib/stores/tasks.svelte.ts';
	import { queueDeleteConfirm } from '#lib/stores/queueDeleteConfirm.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { splitTaskText, taskLabel } from '#lib/stores/taskTitle.ts';
	import { stripEditorContext } from '#lib/editor/editorContextParsing.ts';
	import { requestTaskTitle } from '#lib/stores/backgroundJobs.svelte.ts';
	import { directiveDisplayName } from '#lib/stores/taskDirectives.ts';
	import { contextMenu, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import {
		IconArrowDown,
		IconArrowUp,
		IconChevronDown,
		IconChevronUp,
		IconCopy,
		IconGitBranch,
		IconGrip,
		IconPencil,
		IconPlay,
		IconTrash,
		IconWarning
	} from '#lib/icons.ts';
	import Markdown from '#lib/agent/components/Markdown.svelte';
	import { lexMarkdownWithMentions } from '#lib/agent/markdown.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import ScheduleChip from './schedule/ScheduleChip.svelte';
	import ScheduleMenu from './schedule/ScheduleMenu.svelte';
	import ProviderLogo from './models/ProviderLogo.svelte';
	import { resolveTaskModelBadge } from './taskModelBadge.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import type { StartTarget } from '#lib/stores/autoDispatchGate.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import {
		createScheduleUndoRecord,
		resolveScheduleUndo,
		sameSchedule,
		type ScheduleUndoRecord
	} from '#lib/agent/homeRow.ts';
	import { Lingering } from '#lib/agent/motionState.svelte.ts';
	import { queueRowMeasure } from './queueRowMeasure.ts';

	/**
	 * Un task della coda, condiviso da pannello Agente e cassetto globale.
	 *
	 * - Il click sul testo del prompt apre/chiude i dettagli senza mai avviare il task.
	 * - I task non in coda (in_progress, completed, abandoned) consentono anch'essi la lettura completa.
	 * - I pulsanti espliciti "Avvia" e "Modifica" sono sempre visibili senza hover.
	 * - "Avvia" supporta Shift (nuova corsia isolata) e Ctrl (follow).
	 */
	let {
		task,
		blocked = false,
		attention = false,
		blockedTitle = '',
		explainId,
		explainOpen = false,
		reorderable = false,
		maxDirectives = 2,
		startTarget = null,
		remoteConfirmation = null,
		onLaunch,
		onEdit,
		onOpenFile,
		onOpenRemoteConfirmation
	}: {
		task: StudioTask;
		/** Il cancello non instrada: "Avvia" spiega il blocco invece di partire. */
		blocked?: boolean;
		attention?: boolean;
		blockedTitle?: string;
		/** Riquadro che spiega il blocco, per `aria-controls`. */
		explainId?: string;
		explainOpen?: boolean;
		/** Maniglia con riordino da tastiera (Alt+freccia): solo nel pannello. */
		reorderable?: boolean;
		maxDirectives?: number;
		/** Dove partirebbe «Avvia» (R-MI-13, F7): solo con piu' copie del progetto. */
		startTarget?: StartTarget | null;
		/** Una conferma di avvio in sospeso sull'altra macchina (R-MI-78). */
		remoteConfirmation?: { machineName: string } | null;
		onLaunch: (options: { shiftKey: boolean; ctrlKey: boolean }) => void;
		onEdit: () => void;
		onOpenFile?: (path: string) => void;
		/** Apre il dialogo della conferma remota (MI-5). */
		onOpenRemoteConfirmation?: () => void;
	} = $props();

	const SCHEDULE_FEEDBACK_MS = 8000;

	interface ScheduleFeedbackState {
		record: ScheduleUndoRecord;
		message: string;
	}

	let expanded = $state(false);
	let overflowing = $state(false);
	let rowEl = $state<HTMLElement | null>(null);
	let cancelBtn = $state<HTMLButtonElement | null>(null);
	const confirmKey = `queue-task-confirm-${++confirmKeySeq}`;
	/** Una sola riga conferma per volta: lo stato vive nello store condiviso. */
	const confirming = $derived(queueDeleteConfirm.isOpen(confirmKey));
	const isCards = $derived((settingsStore.appearance.queueView ?? 'compact') === 'cards');
	const text = $derived(splitTaskText(task));
	const label = $derived(
		taskLabel(task) || (task.images?.length ? m.queue_drawer_title_only_images() : m.queue_drawer_title_new_task())
	);
	const imageCount = $derived(task.images?.length ?? 0);
	const launchDisabled = $derived(!task.prompt.trim() && imageCount === 0);
	/**
	 * Avvio in corso (R-MI-88, TM-7): la riga dice su quale macchina sta
	 * partendo finche' l'esito non arriva, anche con l'editor gia' chiuso.
	 * Finche' e' segnato, «Avvia» non riparte: un doppio clic non duplica.
	 */
	const startPending = $derived(taskStartPending.forTask(task.id));
	const launchBusy = $derived(launchDisabled || startPending !== null);
	const isQueued = $derived(task.status === 'queued');
	// COM-002: un task in esecuzione non offre Elimina, la riga sparirebbe sotto l'agente.
	const deletable = $derived(task.status !== 'in_progress');
	/**
	 * Modificato qui per un progetto di un'altra macchina che ora non risponde
	 * (R-MI-15): parte solo quando quella macchina lo riceve. Con la macchina
	 * raggiungibile la consegna dura un istante e il segno lampeggerebbe a ogni modifica.
	 */
	const awaitingMachine = $derived.by(() => {
		const machineId = taskStore.awaitingDelivery[task.id];
		if (!machineId) return null;
		const machine = linkStore.machineFor(machineId);
		if (machine?.online && machine.compatible) return null;
		return machine?.name ?? machineId;
	});
	const finished = $derived(task.status === 'completed' || task.status === 'abandoned');
	const directives = $derived(task.options?.directives ?? []);
	const modelBadge = $derived(resolveTaskModelBadge(task));
	// Mostra un'intestazione separata solo se il titolo e' stato generato dall'IA
	// e quindi non fa parte del testo del prompt. Se invece l'utente ha scritto
	// un titolo markdown (# ...) o una prima riga, l'intero prompt viene reso in un
	// unico blocco Markdown in .body per evitare salti di layout tra anteprima ed espansione.
	const showHeadline = $derived(
		Boolean(text.headline && text.headlineSource === 'generated')
	);
	const promptContent = $derived.by(() => {
		// Il contesto editor resta nel task per il dispatch, ma non e' testo
		// da mostrare nella coda (CMP-063, CMP-064).
		const trimmed = stripEditorContext(task.prompt).trim();
		if (trimmed) return trimmed;
		if (imageCount > 0) return m.queue_drawer_attached_images({ count: imageCount });
		return m.agent_panel_empty_prompt();
	});
	const tokens = $derived(lexMarkdownWithMentions(promptContent));
	/**
	 * La macchina dell'avvio, con lo stato raggiungibile: F13 vuole che
	 * «incompatibile» non si legga come «spenta».
	 */
	const remoteConfirmMachine = $derived(remoteConfirmation?.machineName ?? '');
	const startTargetText = $derived.by(() => {
		if (!startTarget) return '';
		const machine = startTarget.name ?? startTarget.machineId;
		const base = m.queue_start_target({ machine });
		if (startTarget.unknown) return base;
		if (startTarget.incompatible) return `${base} · ${m.queue_start_target_incompatible()}`;
		return startTarget.offline ? `${base} · ${m.machine_indicator_offline()}` : base;
	});


	// Rendering = task visibile: e' qui che parte il recupero dei titoli
	// mancanti. Si seguono solo i campi di questo task: `taskById` legge
	// l'intera lista e ogni modifica altrui riavvierebbe l'attesa.
	$effect(() => {
		void [task.prompt, task.title, task.titleHash, task.status, settingsStore.backgroundJobs.enabled, settingsStore.backgroundJobs.jobs.taskTitles.enabled];
		untrack(() => requestTaskTitle(task.id, task.projectPath));
	});

	// "Leggi tutto" appare solo quando il contenuto eccede le righe di collasso.
	// La misura e' differita alla vista: fuori schermo le righe usano
	// content-visibility e leggere scrollHeight per tutte forzerebbe il layout.
	// All'espansione si aggiorna --expanded-height con lo scrollHeight esatto
	// per una transizione fluida senza salti.
	let measureRevision = $derived(`${expanded}\u0000${isCards}\u0000${promptContent}`);
	function updateMeasure(el: HTMLElement) {
		if (!expanded) {
			const next = el.scrollHeight > el.clientHeight + 1;
			if (next !== overflowing) overflowing = next;
			return;
		}
		const height = `${el.scrollHeight}px`;
		if (el.style.getPropertyValue('--expanded-height') !== height) {
			el.style.setProperty('--expanded-height', height);
		}
	}

	// Nelle azioni distruttive il fuoco parte da Annulla (DESIGN.md).
	$effect(() => {
		if (!confirming) return;
		untrack(() => cancelBtn?.focus());
	});

	// Se il task parte mentre la domanda e' aperta, Elimina non e' piu' offerto.
	$effect(() => {
		if (deletable || !confirming) return;
		queueDeleteConfirm.close(confirmKey);
	});

	// Se la riga sparisce mentre conferma (chiusura del cassetto, filtro), la
	// chiave condivisa non deve restare occupata.
	$effect(() => {
		return () => queueDeleteConfirm.close(confirmKey);
	});

	let scheduleFeedback = $state<ScheduleFeedbackState | null>(null);
	let scheduleFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
	const scheduleFeedbackLinger = new Lingering<ScheduleFeedbackState>();

	$effect(() => {
		scheduleFeedbackLinger.update(scheduleFeedback ?? undefined);
	});

	const shownScheduleFeedback = $derived(scheduleFeedbackLinger.shown);
	const scheduleUndoAllowed = $derived.by(() => {
		const current = shownScheduleFeedback;
		if (!current) return false;
		const now = Math.max(Date.now(), scheduleStore.now);
		return resolveScheduleUndo(current.record, task, now).allowed;
	});

	function clearScheduleFeedback() {
		if (scheduleFeedbackTimer) {
			clearTimeout(scheduleFeedbackTimer);
			scheduleFeedbackTimer = null;
		}
		scheduleFeedback = null;
	}

	function scheduleChanged(previous: StudioTask['schedule']) {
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
		clearScheduleFeedback();
		scheduleFeedback = { record, message };
		scheduleFeedbackTimer = setTimeout(() => {
			scheduleFeedbackTimer = null;
			scheduleFeedback = null;
		}, SCHEDULE_FEEDBACK_MS);
	}

	function undoScheduleFeedback() {
		const current = shownScheduleFeedback;
		if (!current) return;
		const verdict = resolveScheduleUndo(
			current.record,
			task,
			Math.max(Date.now(), scheduleStore.now)
		);
		clearScheduleFeedback();
		if (verdict.allowed) {
			// Togliere o ripristinare la programmazione non avvia mai il task.
			taskStore.setSchedule(task.id, verdict.next, task.projectPath);
		}
		// Il pulsante Annulla sparisce con il feedback: il fuoco torna alla riga.
		rowEl?.focus({ preventScroll: true });
	}

	$effect(() => {
		return () => {
			if (scheduleFeedbackTimer) clearTimeout(scheduleFeedbackTimer);
			scheduleFeedbackLinger.dispose();
		};
	});

	// Esc e clic fuori annullano; solo la riga che conferma tiene gli ascolti,
	// perche' una sola conferma e' aperta alla volta in tutta l'app.
	$effect(() => {
		if (!confirming) return;
		const onPointerDown = (event: PointerEvent) => {
			if (rowEl?.contains(event.target as Node)) return;
			cancelConfirm({ focusRow: false });
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			// Esc chiude solo la conferma, non anche il cassetto che la ospita.
			event.preventDefault();
			event.stopPropagation();
			cancelConfirm();
		};
		window.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			window.removeEventListener('pointerdown', onPointerDown, true);
			window.removeEventListener('keydown', onKeyDown, true);
		};
	});

	function handlePromptClick(event: MouseEvent) {
		if (event.button !== 0) return;
		// Menzioni, pulsanti e link hanno la propria azione.
		if ((event.target as Element | null)?.closest('button, a, input, [role="button"]')) return;
		// Chi sta selezionando del testo non sta chiedendo di espandere/collassare.
		if (window.getSelection()?.toString()) return;
		if (!overflowing && !expanded) return;
		expanded = !expanded;
	}

	function handleMoveKey(event: KeyboardEvent) {
		if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
		event.preventDefault();
		taskStore.moveTaskBy(task.id, event.key === 'ArrowUp' ? -1 : 1);
	}

	function openConfirm() {
		if (!deletable) return;
		queueDeleteConfirm.open(confirmKey);
	}

	function cancelConfirm(options: { focusRow?: boolean } = {}) {
		if (!queueDeleteConfirm.isOpen(confirmKey)) return;
		queueDeleteConfirm.close(confirmKey);
		if (options.focusRow !== false) rowEl?.focus();
	}

	function deleteNow() {
		queueDeleteConfirm.close(confirmKey);
		taskStore.deleteTask(task.id);
	}

	function handleRowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			if (!confirming) return;
			event.preventDefault();
			event.stopPropagation();
			cancelConfirm();
			return;
		}
		if (event.key !== 'Delete' && event.key !== 'Backspace') return;
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const target = event.target as HTMLElement | null;
		// Mentre si scrive, Canc cancella il testo e non il task.
		if (target?.closest('input, textarea, [contenteditable="true"]')) return;
		if (confirming) return;
		event.preventDefault();
		event.stopPropagation();
		if (!deletable) return;
		openConfirm();
	}

	function openMenu(event: MouseEvent) {
		event.stopPropagation();
		if (confirming) {
			event.preventDefault();
			return;
		}
		const siblings = taskStore.tasksFor(task.projectPath).filter((t) => t.status !== 'dispatching');
		const index = siblings.findIndex((t) => t.id === task.id);
		const launch: ContextMenuEntry[] = [
			{
				kind: 'item',
				label: m.queue_drawer_run_btn(),
				icon: IconPlay,
				disabled: launchBusy,
				run: () => onLaunch({ shiftKey: false, ctrlKey: false })
			},
			{
				kind: 'item',
				label: m.queue_task_new_lane(),
				icon: IconGitBranch,
				shortcut: 'Shift+Click',
				disabled: launchBusy,
				run: () => onLaunch({ shiftKey: true, ctrlKey: false })
			}
		];
		const items: ContextMenuEntry[] = [
			// Un task in corso o concluso non si avvia.
			...(isQueued ? launch : []),
			{ kind: 'item', label: m.queue_drawer_edit_btn_title(), icon: IconPencil, run: onEdit },
			{
				kind: 'item',
				label: m.queue_task_menu_copy(),
				icon: IconCopy,
				disabled: !task.prompt.trim(),
				run: () => navigator.clipboard.writeText(task.prompt)
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.queue_task_menu_move_up(),
				icon: IconArrowUp,
				shortcut: 'Alt+↑',
				disabled: index <= 0,
				run: () => taskStore.moveTaskBy(task.id, -1)
			},
			{
				kind: 'item',
				label: m.queue_task_menu_move_down(),
				icon: IconArrowDown,
				shortcut: 'Alt+↓',
				disabled: index < 0 || index >= siblings.length - 1,
				run: () => taskStore.moveTaskBy(task.id, 1)
			}
		];
		if (deletable) {
			items.push(
				{ kind: 'separator' },
				{
					kind: 'item',
					label: m.queue_task_menu_delete(),
					icon: IconTrash,
					shortcut: m.queue_task_menu_delete_shortcut(),
					danger: true,
					run: openConfirm
				}
			);
		}
		contextMenu.open(event, {
			label: m.queue_task_menu_label({ title: label }),
			items,
			invoker: event.currentTarget as HTMLElement
		});
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
	class="queue-task"
	class:cards={isCards}
	class:blocked={blocked && isQueued}
	class:confirming
	role="group"
	aria-label={label}
	tabindex="0"
	bind:this={rowEl}
	onkeydown={handleRowKeydown}
	oncontextmenu={openMenu}
>
	<div class="side-left">
		{#if reorderable}
			<Tooltip text={m.agent_panel_reorder_handle_title()} placement="top" offset={6}>
				<button
					type="button"
					class="grip ui-press"
					aria-label={m.agent_panel_reorder_handle_aria({ title: label })}
					onkeydown={handleMoveKey}
				>
					<IconGrip />
				</button>
			</Tooltip>
		{/if}

		<Tooltip text={m.queue_drawer_edit_btn_title()} placement="top" offset={6}>
			<button
				type="button"
				class="edit ui-press"
				onclick={onEdit}
				aria-label={m.agent_panel_edit_task_aria({ title: label })}
			>
				<IconPencil />
			</button>
		</Tooltip>

		<!-- Orologio: programma l'avvio (al reset della quota, non prima di un orario). -->
		{#if isQueued}
			<ScheduleMenu {task} align="left" onChanged={scheduleChanged} />
		{/if}
	</div>

	<div class="content">
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="prompt-text"
			class:expandable={overflowing || expanded}
			onclick={handlePromptClick}
		>
			{#if showHeadline && text.headline}
				<div class="head">
					<span class="headline" class:finished>
						{text.headline}
					</span>
					<Tooltip text={modelBadge.tooltip} placement="top" offset={4}>
						<span class="chip model" class:session={modelBadge.isSession}>
							{#if modelBadge.provider}
								<ProviderLogo provider={modelBadge.provider} size={11} />
							{/if}
							<span>{modelBadge.label}</span>
						</span>
					</Tooltip>
				</div>
			{/if}

			<div
				id={`queue-task-body-${task.id}`}
				class="body dense"
				class:expanded
				class:finished
				class:placeholder={!stripEditorContext(task.prompt).trim()}
				class:overflowing={overflowing && !expanded}
				use:queueRowMeasure={{
					measure: updateMeasure,
					revision: measureRevision
				}}
			>
				<Markdown {tokens} {onOpenFile} />
			</div>

			{#if overflowing || expanded}
				<button
					type="button"
					class="read-more ui-press"
					aria-expanded={expanded}
					aria-controls={`queue-task-body-${task.id}`}
					onclick={(e) => {
						e.stopPropagation();
						expanded = !expanded;
					}}
				>
					{expanded ? m.queue_task_read_less() : m.queue_task_read_more()}
					{#if expanded}<IconChevronUp />{:else}<IconChevronDown />{/if}
				</button>
			{/if}
		</div>

		<div class="chips">
			{#if task.status === 'in_progress'}
				<span class="chip status in-progress">
					<StatusMark status="running" active={true} />
					<span>{m.queue_drawer_status_in_progress()}</span>
				</span>
			{:else if task.status === 'completed'}
				<span class="chip status completed">
					<StatusMark status="completed" />
					<span>{m.queue_drawer_status_completed()}</span>
				</span>
			{:else if task.status === 'abandoned'}
				<span class="chip status abandoned">
					<StatusMark status="failed" active={false} />
					<span>{m.queue_drawer_status_abandoned()}</span>
				</span>
			{/if}
			{#if startPending}
				<span class="chip status starting">
					<StatusMark status="running" active={true} />
					<span>{m.tm_task_start_pending({ machine: startPending.machine })}</span>
				</span>
			{/if}
			{#if isQueued && task.schedule}<ScheduleChip {task} />{/if}
			{#if remoteConfirmation && onOpenRemoteConfirmation}
				<button
					type="button"
					class="chip remote-confirm ui-press"
					title={m.remote_confirm_chip({ machine: remoteConfirmMachine })}
					onclick={() => onOpenRemoteConfirmation?.()}
				>
					<IconWarning />
					<span>{m.remote_confirm_chip({ machine: remoteConfirmMachine })}</span>
				</button>
			{/if}
			{#if startTarget}
				<span class="chip target" class:unreachable={startTarget.offline || startTarget.incompatible}>
					<span>{startTargetText}</span>
				</span>
			{/if}
			{#if awaitingMachine}
				<span class="chip status awaiting">
					<StatusMark status="pending" />
					<span>{m.queue_awaiting_machine({ machine: awaitingMachine })}</span>
				</span>
			{/if}
			{#if !showHeadline || !text.headline}
				<Tooltip text={modelBadge.tooltip} placement="top" offset={4}>
					<span class="chip model" class:session={modelBadge.isSession}>
						{#if modelBadge.provider}
							<ProviderLogo provider={modelBadge.provider} size={11} />
						{/if}
						<span>{modelBadge.label}</span>
					</span>
				</Tooltip>
			{/if}
			{#each directives.slice(0, maxDirectives) as d (d.id)}
				<span class="chip mode">{directiveDisplayName(d)}</span>
			{/each}
			{#if directives.length > maxDirectives}
				<span class="chip mode" title={directives.slice(maxDirectives).map((d) => directiveDisplayName(d)).join(', ')}>
					+{directives.length - maxDirectives}
				</span>
			{/if}
			{#if imageCount > 0 && (text.body || text.headline)}
				<span class="chip img">img {imageCount}</span>
			{/if}
		</div>

		{#if isQueued}
			<div class="actions">
				<button
					type="button"
					class="ui-button ui-button-secondary action run"
					class:blocked
					class:attention={blocked && attention}
					disabled={launchBusy}
					aria-expanded={blocked ? explainOpen : undefined}
					aria-controls={blocked ? explainId : undefined}
					aria-label={blocked
						? m.gate_explain_task_aria({ title: label })
						: m.ui_queuedrawer_avvia_task_value1_0055({ value1: label })}
					title={blocked ? blockedTitle : m.ui_agentpanel_avvia_value1_18da({ value1: label })}
					onclick={(event) => onLaunch({ shiftKey: event.shiftKey, ctrlKey: event.ctrlKey || event.metaKey })}
				>
					<IconPlay />
					<span>{m.queue_drawer_run_btn()}</span>
				</button>
				<button
					type="button"
					class="ui-button ui-button-secondary action lane"
					disabled={launchBusy}
					title={m.queue_task_new_lane_title()}
					onclick={(event) => onLaunch({ shiftKey: true, ctrlKey: event.ctrlKey || event.metaKey })}
				>
					<IconGitBranch />
					<span>{m.queue_task_new_lane()}</span>
				</button>
			</div>
		{/if}
	</div>

	{#if shownScheduleFeedback}
		<div
			class="schedule-feedback {scheduleFeedbackLinger.leaving ? 'tray-out' : 'tray-in'}"
			role="status"
			aria-live="polite"
		>
			<div class="tray-fold-inner">
				<div class="feedback-inner">
					<span class="feedback-text">{shownScheduleFeedback.message}</span>
					{#if scheduleUndoAllowed}
						<button type="button" class="feedback-undo ui-press" onclick={undoScheduleFeedback}>
							{m.home_row_undo()}
						</button>
					{/if}
				</div>
			</div>
		</div>
	{/if}

	<!-- COM-002: la domanda prende il posto della riga, che resta alta uguale
	     perche' il contenuto sotto resta nel flusso ma invisibile. -->
	{#if confirming}
		<div
			class="confirm"
			role="group"
			aria-labelledby={`${confirmKey}-question`}
		>
			<span class="confirm-icon" aria-hidden="true"><IconTrash /></span>
			<div class="confirm-main">
				<span id={`${confirmKey}-question`} class="confirm-question">
					{m.queue_task_delete_confirm_title()}
				</span>
				<span class="confirm-title" title={label}>
					{m.queue_task_delete_inline_title({ title: label })}
				</span>
				<div class="confirm-actions">
					<button
						type="button"
						class="ui-button ui-button-ghost"
						bind:this={cancelBtn}
						onclick={() => cancelConfirm()}
					>
						{m.common_cancel()}
					</button>
					<button type="button" class="ui-button ui-button-danger" onclick={deleteNow}>
						{m.queue_task_delete_confirm_ok()}
					</button>
				</div>
			</div>
		</div>
	{/if}
</div>

<style>
	/* `--queue-task-surface` e' lo sfondo opaco sotto la riga. */
	.queue-task {
		--queue-task-hover: color-mix(in srgb, var(--ink) 10%, var(--queue-task-surface, var(--bg-base)));
		position: relative;
		display: grid;
		grid-template-columns: 24px minmax(0, 1fr);
		gap: var(--space-2);
		padding: var(--space-2);
		border-bottom: 1px solid var(--line);
		border-radius: var(--radius-md);
	}

	.queue-task:hover,
	.queue-task:focus-within {
		background: var(--queue-task-hover);
	}

	.queue-task.cards {
		padding: var(--space-3);
		gap: var(--space-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--queue-task-surface, var(--bg-base));
	}

	.queue-task.cards:hover,
	.queue-task.cards:focus-within {
		border-color: var(--line-strong);
		background: var(--queue-task-hover);
	}

	.queue-task:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	/* Il contenuto resta nel flusso (altezza invariata) ma non e' ne' visibile
	   ne' raggiungibile da tastiera mentre la riga conferma. */
	.queue-task.confirming .side-left,
	.queue-task.confirming .content {
		visibility: hidden;
	}

	.confirm {
		--blur: 4px;
		position: absolute;
		inset: 0;
		z-index: 1;
		display: grid;
		grid-template-columns: 24px minmax(0, 1fr);
		gap: var(--space-2);
		align-items: center;
		padding: 6px var(--space-2);
		border-radius: inherit;
		background: color-mix(in oklch, var(--danger) 9%, var(--queue-task-surface, var(--bg-base)));
		animation: rv-blur-in var(--dur-row) var(--ease-reveal) backwards;
	}

	.confirm-icon {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 22px;
		color: var(--danger);
		--icon-size: 14px;
	}

	.confirm-main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.confirm-question {
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 600;
		line-height: 1.35;
	}

	.confirm-title {
		overflow: hidden;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.35;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.confirm-actions {
		display: flex;
		gap: var(--space-1);
	}

	.confirm-actions .ui-button {
		height: 22px;
		padding: 0 var(--space-2);
		font-size: var(--text-caption);
	}

	.grip,
	.edit,
	.read-more,
	.action {
		border: 0;
		background: transparent;
		font: inherit;
	}

	.side-left {
		align-self: start;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		width: 24px;
	}

	.grip,
	.edit {
		align-self: start;
		display: flex;
		align-items: center;
		justify-content: center;
		height: 22px;
		width: 24px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		color: var(--ink-faint);
	}

	.grip {
		cursor: grab;
		touch-action: none;
		--icon-size: 14px;
	}

	.grip:active {
		cursor: grabbing;
	}

	.edit {
		cursor: pointer;
		--icon-size: 13px;
	}
	.grip:hover,
	.edit:hover {
		color: var(--ink);
		background: var(--bg-hover);
		border-color: var(--line);
	}

	.grip:focus-visible,
	.edit:focus-visible,
	.read-more:focus-visible,
	.action:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.content {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	/* Il puntatore dice "clicca per espandere" solo quando c'e' qualcosa
	   da aprire: un prompt corto non e' un comando. */
	.prompt-text {
		cursor: default;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}

	.prompt-text.expandable {
		cursor: pointer;
	}

	.head {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		min-width: 0;
	}

	.headline {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 600;
		line-height: 1.35;
	}

	.cards .headline {
		white-space: normal;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow-wrap: anywhere;
	}

	/* Il prompt viene reso in Markdown sia compatto che espanso.
	   Collassato: max-height = 3 righe (3 x 1.5em) con sfumatura inferiore quando eccede.
	   Espanso: transizione con --dur-tray e --ease-reveal mantenendo la stessa dimensione
	   del testo (nessun ingrandimento a --text-chat). */
	.body {
		margin: 0;
		max-height: calc(2 * 1.5em);
		overflow: hidden;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.5;
		overflow-wrap: anywhere;
		transition: max-height var(--dur-tray) var(--ease-reveal);
	}

	.cards .body {
		max-height: calc(4 * 1.5em);
		font-size: var(--text-label);
	}

	.body.expanded {
		max-height: var(--expanded-height, 2000px);
	}

	.body.overflowing {
		-webkit-mask-image: linear-gradient(to bottom, var(--ink) calc(100% - 1.2em), transparent);
		mask-image: linear-gradient(to bottom, var(--ink) calc(100% - 1.2em), transparent);
	}

	.cards .body.overflowing {
		-webkit-mask-image: linear-gradient(to bottom, var(--ink) calc(3 * 1.5em), transparent 100%);
		mask-image: linear-gradient(to bottom, var(--ink) calc(3 * 1.5em), transparent 100%);
	}

	.body.placeholder {
		color: var(--ink-faint);
		font-style: italic;
	}

	/* Markdown compatto specifico per la coda dei task.
	   Intestazioni h1-h6 alla stessa dimensione del testo (peso 600),
	   spaziatura verticale minima (4px) per mostrare contenuti utili in 3 righe. */
	.body.dense :global(.heading) {
		font-size: 1em;
		font-weight: 600;
		line-height: inherit;
		margin: var(--space-1) 0;
		color: var(--ink);
	}

	.body.dense :global(.heading:first-child) {
		margin-top: 0;
	}

	.body.dense :global(.paragraph) {
		margin: 0 0 var(--space-1) 0;
		line-height: inherit;
		color: inherit;
	}

	.body.dense :global(.paragraph:last-child) {
		margin-bottom: 0;
	}

	.body.dense :global(.list) {
		margin: 0 0 var(--space-1) 0;
		padding-left: var(--space-3);
		line-height: inherit;
	}

	.body.dense :global(.list:last-child) {
		margin-bottom: 0;
	}

	.body.dense :global(.list-item) {
		margin: 2px 0;
	}

	.body.dense :global(.blockquote) {
		margin: var(--space-1) 0;
		padding: 0 0 0 var(--space-2);
		border-left: 2px solid var(--line);
		color: var(--ink-muted);
	}

	.body.dense :global(.codespan) {
		font-size: 0.92em;
	}

	.body.dense :global(.code-block) {
		font-size: 0.92em;
		margin: var(--space-1) 0;
	}

	.body.dense :global(.file-chips-block) {
		font-size: 0.92em;
		margin: var(--space-1) 0;
	}

	.body.dense :global(.table-wrap) {
		margin: var(--space-1) 0;
	}

	.body.dense :global(.hr) {
		margin: var(--space-1) 0;
	}

	.body.dense :global(.text-block),
	.body.dense :global(.generic-block) {
		margin: 0 0 var(--space-1) 0;
		line-height: inherit;
	}

	.finished {
		text-decoration: line-through;
		color: var(--ink-faint);
	}

	.read-more {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 2px;
		padding: 0;
		border-radius: var(--radius-md);
		color: var(--brand-ink);
		font-size: var(--text-caption);
		font-weight: 600;
		cursor: pointer;
		--icon-size: 12px;
	}

	.cards .read-more {
		font-size: var(--text-label);
	}

	.read-more:hover {
		text-decoration: underline;
	}

	.schedule-feedback {
		grid-column: 1 / -1;
		min-width: 0;
	}

	.feedback-inner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: 0 2px 2px 32px;
	}

	.queue-task.cards .feedback-inner {
		padding-left: 0;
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

	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}

	.chips:empty {
		display: none;
	}

	.chip {
		max-width: 100%;
		overflow: hidden;
		padding: 1px 4px;
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.head :global(.tooltip-trigger) {
		flex-shrink: 0;
	}

	.chip.model {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-family: inherit;
		font-weight: 500;
		background: var(--bg-hover);
		color: var(--ink-muted);
	}

	.chip.model.session {
		color: var(--ink-faint);
		background: var(--bg-sunken);
		font-weight: 400;
	}

	.chip.mode {
		border: 1px solid var(--line);
	}

	.chip.target {
		border: 1px solid var(--line);
		color: var(--ink-muted);
	}

	.chip.target.unreachable {
		color: var(--warn);
		border-color: color-mix(in oklch, var(--warn) 40%, var(--line));
	}

	.chip.remote-confirm {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 1px 5px;
		border: 1px solid color-mix(in oklch, var(--warn) 45%, var(--line));
		background: color-mix(in oklch, var(--warn) 10%, transparent);
		color: var(--warn);
		font-family: inherit;
		cursor: pointer;
		--icon-size: 11px;
	}

	.chip.remote-confirm:hover {
		background: color-mix(in oklch, var(--warn) 18%, transparent);
	}

	.chip.remote-confirm:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}

	.chip.img {
		color: var(--ink-faint);
	}

	.chip.status {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}

	.chip.status.in-progress {
		color: var(--ink);
	}

	.chip.status.completed {
		color: var(--ink-muted);
	}

	.chip.status.abandoned {
		color: var(--danger);
	}

	.chip.status.awaiting {
		color: var(--warn);
	}

	.chip.status.starting {
		color: var(--brand);
	}

	/* Le azioni non occupano la riga intera: il prompt resta il contenuto
	   dominante e i due pulsanti si allineano in fondo, come nella coda del
	   popover dei tab. */
	.actions,
	.cards .actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-1);
		width: 100%;
		margin-top: 2px;
	}

	.action {
		min-width: 0;
		width: auto;
		height: 22px;
		padding: 0 var(--space-2);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
		--icon-size: 12px;
	}

	.cards .action {
		height: 24px;
		font-size: var(--text-label);
	}

	.action span {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.action:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.action.run:not(.blocked) {
		border-color: color-mix(in srgb, var(--brand) 40%, transparent);
		background: var(--brand-dim);
		color: var(--ink);
	}

	.action.run:not(.blocked):hover:not(:disabled) {
		border-color: var(--brand);
		background: color-mix(in srgb, var(--brand-dim) 80%, var(--bg-hover));
	}

	.action.run.blocked {
		cursor: help;
	}

	.action.run.attention {
		border-color: color-mix(in srgb, var(--warn) 35%, transparent);
		color: var(--warn);
	}

	.action.run.attention:hover:not(:disabled) {
		border-color: var(--warn);
		background: color-mix(in srgb, var(--warn) 10%, transparent);
	}

	.action:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	@media (prefers-reduced-motion: no-preference) {
		.queue-task,
		.action {
			transition:
				background-color var(--dur-fast) var(--ease-out),
				border-color var(--dur-fast) var(--ease-out);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.body {
			transition: none;
		}

		.confirm {
			animation: none;
		}
	}

	:root[data-animations="false"] .body {
		transition: none;
	}

	:root[data-animations="false"] .confirm {
		animation: none;
	}
</style>
