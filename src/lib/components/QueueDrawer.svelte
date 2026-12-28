<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { tick } from 'svelte';
	import { taskStore, type StudioTask } from '#lib/stores/tasks.svelte.ts';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { themeStore } from '#lib/stores/theme.svelte.ts';
	import { automaticProjectHue, THEMES } from '#lib/theme.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { IconClose, IconWarning } from '#lib/icons.ts';
	import { isLaneRoutable, type AutomationGate } from '#lib/agent/automationGate.ts';
	import { taskLabel } from '#lib/stores/taskTitle.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { rvLift } from '#lib/agent/motion.ts';
	import StatusMark, { type StatusMarkType } from '#lib/ui/StatusMark.svelte';
	import QueueTaskItem from './QueueTaskItem.svelte';
	import ProjectDraftsList from './ProjectDraftsList.svelte';
	import MissedScheduleBanner from './schedule/MissedScheduleBanner.svelte';
	import {
		projectDrafts,
		restoreProjectDraft,
		type ProjectDraft
	} from '#lib/agent/projectDrafts.svelte.ts';
	import { startTargetForProject } from '#lib/stores/startTargets.ts';
	import { mergeCopyQueues } from '#lib/stores/remoteQueue.ts';
	import type { StartTarget } from '#lib/stores/autoDispatchGate.ts';
	import { remoteConfirmations } from '#lib/remote/remoteConfirmations.svelte.ts';
	import type { RemoteConfirmationEntry } from '#lib/remote/remoteConfirmations.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';

	let {
		open = false,
		anchor = null,
		onClose,
		onRunTask,
		onEditTask,
		onOpenProject,
		gateFor,
		onOpenFile
	} = $props<{
		open?: boolean;
		anchor?: HTMLElement | null;
		onClose?: () => void;
		/** `Promise`: il cassetto sa quando l'avvio e' finito (MI-2). */
		onRunTask?: (
			projectId: string,
			taskId: string,
			options: { follow: boolean; shiftKey: boolean }
		) => Promise<unknown> | void;
		onEditTask?: (projectId: string, taskId: string) => void;
		onOpenProject?: (projectId: string) => void;
		gateFor: (projectId: string) => AutomationGate;
		onOpenFile?: (projectId: string, relPath: string) => void;
	}>();

	let explainedProjectId = $state<string | null>(null);
	/**
	 * Avvii in corso, per chiave `progetto:task` (MI-2). Non si azzerano alla
	 * chiusura del cassetto: l'operazione resta in volo e, se lo si riapre,
	 * deve ritrovare la riga che dice cosa sta succedendo.
	 */
	let inFlight = $state<string[]>([]);
	let drawerEl = $state<HTMLElement | null>(null);
	let previouslyFocused = $state<HTMLElement | null>(null);

	$effect(() => {
		if (open) {
			previouslyFocused = (document.activeElement as HTMLElement) || null;
		} else {
			previouslyFocused = null;
		}
	});

	function restoreFocus() {
		if (previouslyFocused?.isConnected && !previouslyFocused.closest('[inert]')) {
			previouslyFocused.focus();
		}
		previouslyFocused = null;
	}

	function handleExplicitClose() {
		restoreFocus();
		onClose?.();
	}

	$effect(() => {
		if (open && drawerEl && !anchor) {
			drawerEl.style.top = '48px';
			drawerEl.style.right = 'var(--space-2)';
			drawerEl.style.left = 'auto';
			drawerEl.style.bottom = 'auto';
		}
	});

	/**
	 * Una riga della coda con la copia che la possiede: con la tessera
	 * unificata lo stesso repository ha piu' code, e ogni task deve partire
	 * sulla sua (R-MI-13, F7).
	 */
	interface QueueRow {
		task: StudioTask;
		project: Project;
		/** Dove partirebbe «Avvia»; `null` con una copia sola, la domanda non si pone. */
		target: StartTarget | null;
		/** Conferma di avvio in sospeso su un'altra macchina (R-MI-78). */
		remote: RemoteConfirmationEntry | null;
	}

	interface QueueGroup {
		/** La copia mostrata dalla tessera unificata: nome, tinta e cancello. */
		project: Project;
		members: Project[];
		rows: QueueRow[];
		drafts: ProjectDraft[];
	}

	// Un gruppo per repository (le copie dello stesso progetto), con i task
	// delle sue code fusi per id: la replica usa gli stessi id, quindi la
	// stessa voce vista da due copie non compare due volte. L'ordine segue
	// `projectOrder`, cosi' il cassetto rispetta la barra in alto.
	const groups = $derived.by((): QueueGroup[] => {
		const tiles = projectOrder.unified;
		const merged: QueueGroup[] = [];
		projectOrder.groups.forEach((members, index) => {
			const confirmations = new Map<string, RemoteConfirmationEntry>();
			for (const entry of remoteConfirmations.entries) {
				if (!members.some((member) => member.machineId === entry.machineId)) continue;
				if (!confirmations.has(entry.confirmation.taskId)) confirmations.set(entry.confirmation.taskId, entry);
			}
			const queues = members.map((project) => project.canonicalProjectPath
				? taskStore.tasksFor(project.canonicalProjectPath).filter((task) => task.status !== 'dispatching')
				: []);
			const rows: QueueRow[] = mergeCopyQueues(queues).map(({ task, copy }) => {
				const project = members[copy];
				return {
					task,
					project,
					// Con una copia sola il chip sarebbe rumore: la domanda non esiste.
					target: members.length > 1 ? startTargetForProject(project, task) : null,
					remote: confirmations.get(task.id) ?? null
				};
			});
			// Le bozze sono voci non eseguibili dello stesso progetto: un gruppo
			// con sole bozze resta visibile, ma senza gate ne' «Avvia il primo».
			const drafts = projectDrafts.draftsForProjects(members.map((member) => member.id));
			if (rows.length === 0 && drafts.length === 0) return;
			merged.push({ project: tiles[index] ?? members[0], members, rows, drafts });
		});
		return merged;
	});
	// Stessa vista scelta in Aspetto per la Coda: compatta di default,
	// card ariose come opt-in. La riga e' la stessa `QueueTaskItem` del pannello.
	const isCardView = $derived((settingsStore.appearance.queueView ?? 'compact') === 'cards');
	// Stessa logica di TopBar.svelte: la tinta segue il tema del progetto
	// finche' l'utente non sceglie un colore personalizzato.
	function projectHue(project: Project): number {
		if (!project.canonicalProjectPath || project.colorMode === 'custom') return project.hue;
		return automaticProjectHue(THEMES[themeStore.current], project.canonicalProjectPath);
	}

	function projectLabel(project: Project): string {
		return project.label ?? project.name.slice(0, 2).toUpperCase();
	}

	function firstTaskLabel(task: StudioTask): string {
		return taskLabel(task) || (task.images?.length ? m.queue_drawer_title_only_images() : m.queue_drawer_title_new_task());
	}

	function gateStatus(gate: AutomationGate): StatusMarkType {
		if (gate.block === 'question' || gate.block === 'quota') return 'attention';
		if (gate.block === 'working' || gate.block === 'starting' || gate.block === 'compacting' || gate.block === 'background') return 'running';
		if (!isLaneRoutable(gate)) return 'blocked';
		return 'pending';
	}

	// Ctrl+click porta il focus sul progetto dopo l'avvio; il click semplice
	// lancia in background, come deciso per tutti i punti di avvio condivisi.
	// Shift+click forza una corsia isolata nuova (Gate R27 / W09).
	// Un task bloccato resta cliccabile: il click apre la spiegazione invece di
	// sparire dentro un <button disabled>, che per contratto non emette eventi.
	// Un agente semplicemente occupato non e' un blocco: il routing della coda
	// decide se il task va in `Principale` o in una nuova corsia.
	/**
	 * Il composer vive nel progetto attivo: prima si cambia stanza e si lascia
	 * montare la colonna giusta, poi si consegna la bozza. Senza il cambio
	 * l'evento verrebbe ignorato dal progetto attuale sbagliato.
	 */
	async function restoreDraft(draft: ProjectDraft) {
		if (projectStore.activeId !== draft.projectId) onOpenProject?.(draft.projectId);
		await tick();
		restoreProjectDraft(draft);
		handleExplicitClose();
	}

	async function runTask(
		projectId: string,
		taskId: string,
		gate: AutomationGate,
		keys: { shiftKey: boolean; ctrlKey: boolean }
	) {
		if (!keys.shiftKey && !isLaneRoutable(gate)) {
			explainedProjectId = projectId;
			return;
		}
		const key = `${projectId}:${taskId}`;
		// Un secondo click mentre il primo avvio e' in volo aprirebbe un doppione.
		if (inFlight.includes(key)) return;
		inFlight = [...inFlight, key];
		try {
			await onRunTask?.(projectId, taskId, { follow: keys.ctrlKey, shiftKey: keys.shiftKey });
		} finally {
			inFlight = inFlight.filter((entry) => entry !== key);
		}
	}

	/** Il task di questa coda che si sta avviando adesso, per la riga di stato. */
	function launchingOf(rows: QueueRow[]): string {
		const running = rows.find((row) => inFlight.includes(`${row.project.id}:${row.task.id}`));
		return running ? firstTaskLabel(running.task) : '';
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && open && !event.defaultPrevented) {
			event.preventDefault();
			event.stopPropagation();
			handleExplicitClose();
		}
	}

	function handleFocusOut(event: FocusEvent) {
		const related = event.relatedTarget as Node | null;
		if (related && !drawerEl?.contains(related) && !anchor?.contains(related)) {
			onClose?.();
		}
	}

	$effect(() => {
		if (!open) return;
		const handlePointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (!target) return;
			if (drawerEl?.contains(target) || anchor?.contains(target)) return;
			onClose?.();
		};
		document.addEventListener('pointerdown', handlePointerDown, true);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown, true);
		};
	});
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		bind:this={drawerEl}
		class="drawer"
		popover="manual"
		role="dialog"
		aria-label={m.queue_drawer_modal_aria()}
		use:anchoredPopover={{ anchor, placement: 'top-start', offset: 8, constrainHeight: true, motion: false }}
		transition:rvLift={{ duration: 150, blur: 3 }}
		onfocusout={handleFocusOut}
	>
		<div class="header">
			<h3>{m.queue_drawer_heading()}</h3>
			<button
				type="button"
				class="close-btn ui-press"
				onclick={handleExplicitClose}
				aria-label={m.queue_drawer_close_aria()}
			>
				<IconClose />
			</button>
		</div>
		<div class="body" data-queue-scroll role="list" aria-label={m.queue_drawer_projects_list_aria()}>
			{#if groups.length === 0}
				<div class="empty-row">{m.queue_drawer_empty_state()}</div>
			{:else}
				{#each groups as group (group.project.id)}
					{@const first = group.rows.find((row) => row.task.status === 'queued') ?? null}
					{@const gateProjectId = first?.project.id ?? group.project.id}
					{@const gate = gateFor(gateProjectId)}
					{@const blocked = !isLaneRoutable(gate)}
					{@const attention = gate.block === 'question' || gate.block === 'quota'}
					{@const launching = launchingOf(group.rows)}
					{@const explaining = group.members.some((member) => member.id === explainedProjectId)}
					{@const explainGate = explaining ? gateFor(explainedProjectId ?? gateProjectId) : gate}
					{@const noticeOpen = explaining && !isLaneRoutable(explainGate)}
					<div class="group" role="listitem">
						<div class="group-header">
							<span
								class="group-chip"
								style="--proj-hue: {projectHue(group.project)}"
								title={group.project.label
									? m.l10n_cmp_project_code_short({ code: group.project.label })
									: m.file_tree_menu_project_label({ name: group.project.name })}
							>
								{projectLabel(group.project)}
							</span>
							<div class="group-info">
								<div class="group-title-row">
									<span class="group-name" title={group.project.name}>{group.project.name}</span>
									<span class="group-count">{group.rows.length > 0 ? group.rows.length : group.drafts.length}</span>
								</div>
								{#if first}
									<div class="group-sub">
										{#if blocked}
											<button
												type="button"
												class="group-reason blocked ui-press"
												aria-expanded={noticeOpen}
												aria-controls={`queue-gate-${group.project.id}`}
												aria-label={m.gate_state_aria({ label: gate.label })}
												class:attention
												title={`${gate.detail} ${gate.hint}`.trim()}
												onclick={() => (explainedProjectId = explaining ? null : first.project.id)}
											>
												<StatusMark status={gateStatus(gate)} active={open} visible={open} />
												<span>{gate.label}</span>
											</button>
										{:else}
											<span class="group-reason">
												<StatusMark status="pending" active={false} visible={open} />
												<span>{gate.label}</span>
											</span>
										{/if}
										<button
											type="button"
											class="ui-button ui-button-secondary run-first"
											class:blocked
											class:attention
											aria-expanded={blocked ? noticeOpen : undefined}
											aria-controls={blocked ? `queue-gate-${group.project.id}` : undefined}
											title={blocked ? `${gate.detail} ${gate.hint}`.trim() : m.queue_drawer_run_first_title({ title: firstTaskLabel(first.task) })}
											aria-label={blocked
												? m.gate_explain_first_aria({ project: group.project.name })
												: m.queue_drawer_run_first_aria({ project: group.project.name })}
											disabled={taskStartPending.forTask(first.task.id) !== null ||
												inFlight.includes(`${first.project.id}:${first.task.id}`)}
											onclick={(event) => runTask(first.project.id, first.task.id, gate, { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey })}
										>
											{m.queue_drawer_run_first_btn()}
										</button>
									</div>
								{/if}
							</div>
						</div>
						{#if launching}
							<div class="gate-note" role="status">{m.project_tabs_queue_starting({ task: launching })}</div>
						{/if}
						{#if first && noticeOpen}
							<div id={`queue-gate-${group.project.id}`} class="gate-notice" class:attention={explainGate.block === 'question' || explainGate.block === 'quota'} role="status" aria-live="polite">
								<div class="gate-notice-header">
									{#if explainGate.block === 'question' || explainGate.block === 'quota'}
										<span class="gate-icon" aria-hidden="true"><IconWarning /></span>
									{/if}
									<strong class="gate-title">{m.gate_notice_title()}</strong>
								</div>
								<span>{explainGate.detail}</span>
								{#if explainGate.hint}<span class="gate-hint">{explainGate.hint}</span>{/if}
								<div class="gate-actions">
									<button
										type="button"
										class="ui-button ui-button-secondary"
										onclick={() => onOpenProject?.(explainedProjectId ?? group.project.id)}
									>
										{m.gate_notice_open_project()}
									</button>
									<button
										type="button"
										class="ui-button ui-button-secondary"
										onclick={() => (explainedProjectId = null)}
									>
										{m.gate_notice_dismiss()}
									</button>
								</div>
							</div>
						{:else if first && gate.note}
							<div class="gate-note" role="status">{gate.note}</div>
						{/if}
						{#if first}
							<MissedScheduleBanner tasks={group.rows.map((row) => row.task)} />
							<div class="task-list" class:queue-cards={isCardView} role="list" aria-label={m.queue_drawer_project_tasks_aria({ project: group.project.name })}>
								{#each group.rows as row (row.task.id)}
									{@const rowGate = gateFor(row.project.id)}
									{@const rowBlocked = !isLaneRoutable(rowGate)}
									<div class="task-row" role="listitem">
										<QueueTaskItem
											task={row.task}
											blocked={rowBlocked}
											attention={rowGate.block === 'question' || rowGate.block === 'quota'}
											blockedTitle={`${rowGate.detail} ${rowGate.hint}`.trim()}
											explainId={`queue-gate-${group.project.id}`}
											explainOpen={explainedProjectId === row.project.id}
											startTarget={row.target}
											remoteConfirmation={row.remote}
											maxDirectives={3}
											onLaunch={(keys) => runTask(row.project.id, row.task.id, rowGate, keys)}
											onEdit={() => onEditTask?.(row.project.id, row.task.id)}
											onOpenFile={(path) => onOpenFile?.(row.project.id, path)}
											onOpenRemoteConfirmation={() => row.remote && remoteConfirmations.open(row.remote)}
										/>
									</div>
								{/each}
							</div>
						{/if}
						<ProjectDraftsList
							projectIds={group.members.map((member) => member.id)}
							onRestore={(draft) => void restoreDraft(draft)}
						/>
					</div>
				{/each}
			{/if}
		</div>
	</div>
{/if}

<style>
	.drawer {
		position: fixed;
		top: 48px;
		right: var(--space-2);
		width: 420px;
		max-height: min(70vh, var(--anchored-space, 70vh));
		background: var(--bg-overlay);
		/* Sfondo opaco su cui `QueueTaskItem` compone hover e barra azioni. */
		--queue-task-surface: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		z-index: var(--z-overlay);
		display: flex;
		flex-direction: column;
		color: var(--ink);
		overflow: hidden;
		--dur: var(--dur-menu);
		--blur: 3px;
	}

	.header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-3);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
	}

	.header h3 {
		margin: 0;
		font-family: var(--font-ui);
		font-size: 16px;
		font-weight: 550;
		line-height: 1.3;
		color: var(--ink);
		text-wrap: balance;
	}

	.close-btn {
		background: transparent;
		border: 1px solid transparent;
		color: var(--ink-faint);
		cursor: pointer;
		padding: 4px;
		border-radius: var(--radius-md);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 1;
		--icon-size: 16px;
	}

	.close-btn :global(svg) {
		width: var(--icon-size, 16px);
		height: var(--icon-size, 16px);
	}

	.close-btn:hover {
		color: var(--ink);
		background: var(--bg-hover);
		border-color: var(--line);
	}

	.close-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--space-3);
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.empty-row {
		padding: var(--space-4) var(--space-2);
		color: var(--ink-faint);
		font-size: var(--text-sm);
		text-align: center;
	}

	.group {
		min-width: 0;
		flex-shrink: 0;
		padding-bottom: var(--space-3);
		border-bottom: 1px solid var(--line);
	}

	.group:last-child {
		padding-bottom: 0;
		border-bottom: 0;
	}

	.group-header {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
	}

	.group-chip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 20px;
		/* 24 px come la colonna delle azioni di `QueueTaskItem`: nome del
		   progetto e testa dei task partono dalla stessa verticale. */
		min-width: 24px;
		max-width: 96px;
		padding: 0 6px;
		border-radius: var(--radius-sm);
		background: oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue));
		color: var(--on-project);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 700;
		letter-spacing: 0.02em;
		line-height: 1;
		text-transform: uppercase;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		flex-shrink: 0;
		margin-top: 1px;
	}

	.group-info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.group-title-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.group-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-size: var(--text-sm);
		font-weight: 500;
		line-height: 20px;
	}

	.group-count {
		flex-shrink: 0;
		min-width: 17px;
		height: 17px;
		padding: 0 var(--space-1);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-full);
		background: var(--bg-raised);
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}

	.group-sub {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.group-reason {
		flex: 1;
		min-width: 0;
		padding: 0;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		overflow: hidden;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-faint);
		font-size: var(--text-xs);
		line-height: 22px;
		text-align: left;
	}

	.group-reason span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	button.group-reason.blocked {
		color: var(--ink-faint);
		cursor: pointer;
	}

	/* Il motivo del blocco e' un pulsante che apre la spiegazione: senza un
	   riscontro al passaggio del puntatore sembrerebbe testo fermo. */
	button.group-reason.blocked:hover {
		color: var(--ink);
	}

	button.group-reason.blocked.attention {
		color: var(--warn);
	}

	button.group-reason.blocked.attention:hover {
		color: color-mix(in oklch, var(--warn) 80%, var(--ink));
	}

	button.group-reason:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.run-first {
		flex-shrink: 0;
		height: 22px;
		padding: 0 var(--space-2);
		border-radius: var(--radius-md);
		font-size: var(--text-xs);
		cursor: pointer;
	}

	.run-first:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.run-first.blocked {
		color: var(--ink-faint);
		cursor: help;
	}

	.run-first.blocked.attention:hover {
		border-color: color-mix(in srgb, var(--warn) 35%, var(--line));
		color: var(--warn);
	}

	.gate-notice,
	.gate-note {
		/* Rientro pari alla colonna del contenuto delle righe (24 + 8 px). */
		margin: var(--space-2) 0 0 32px;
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

	.gate-notice.attention {
		border-color: color-mix(in srgb, var(--warn) 35%, var(--line));
		background: color-mix(in oklch, var(--warn) 7%, var(--bg-raised));
	}

	.gate-notice-header {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}

	.gate-notice-header .gate-icon {
		display: inline-flex;
		align-items: center;
		--icon-size: 14px;
	}

	.gate-notice-header .gate-icon :global(svg) {
		width: var(--icon-size, 14px);
		height: var(--icon-size, 14px);
	}

	.gate-notice.attention .gate-title,
	.gate-notice.attention .gate-icon {
		color: var(--warn);
	}

	.gate-notice strong,
	.gate-hint {
		color: var(--ink);
	}

	.gate-actions {
		margin-top: var(--space-1);
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}

	.gate-actions button {
		height: 24px;
		padding: 0 var(--space-2);
		border-radius: var(--radius-md);
		font-size: var(--text-xs);
	}

	.gate-actions button:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.gate-note {
		border-color: var(--line);
		background: var(--bg-raised);
		color: var(--ink-faint);
	}

	.task-list {
		margin-top: var(--space-2);
		display: flex;
		flex-direction: column;
	}

	.task-list.queue-cards {
		gap: var(--space-2);
	}

	/* Fuori vista il browser salta layout e pittura; l'altezza stimata tiene
	   fermo lo scorrimento del cassetto. */
	.task-row {
		flex-shrink: 0;
		content-visibility: auto;
		contain-intrinsic-size: auto 120px;
	}

	.task-list.queue-cards .task-row {
		contain-intrinsic-size: auto 190px;
	}
</style>
