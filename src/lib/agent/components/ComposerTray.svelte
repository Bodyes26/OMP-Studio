<!--
  ComposerTray.svelte (Gate R32 — C13/C14, Conversazione III).

  Stato vivo del turno integrato nel composer: una barra compatta con le sole
  superfici popolate (obiettivo, todo, subagenti, coda) e un pannello espandibile
  che mostra i contenuti reali e le azioni esistenti. Quando il composer ospita una
  scheda domanda, le superfici si riducono a una riga di traccia non interattiva.
  Apertura e chiusura in altezza (Lingering + .tray-in/.tray-out); gli annunci
  aria-live restano una regione per sezione.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { AutoOpen, Lingering, motionReduced } from '../motionState.svelte';
	import type { AgentProgress, TodoItem, TodoPhase } from '../wire';
	import { describeSubagentActivity, formatTrayDuration } from '../subagentActivity';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import SubagentModelMeta from './SubagentModelMeta.svelte';
	import { flip } from 'svelte/animate';
	import { scale } from 'svelte/transition';
	import {
		IconAside,
		IconChevronDown,
		IconChevronRight,
		IconClose,
		IconLoop,
		IconQueue,
		IconSchedule,
		IconSubagents,
		IconStop
	} from '#lib/icons.ts';

	export interface QuestionMinimized {
		title: string;
		count?: number;
		from?: string;
		onOpen: () => void;
	}
	/** Domanda a margine (`/btw`) a riquadro chiuso: riga «A margine … Apri». */
	export interface BtwTrayInfo {
		question: string;
		state: 'running' | 'ready' | 'stopped';
		onOpen: () => void;
		onDismiss: () => void;
	}
	export interface QuotaTrayInfo {
		kind: 'exhausted' | 'limit';
		title: string;
		message?: string;
		diagnostic?: string;
		switchLabel?: string;
		switching: boolean;
		onSwitch?: () => void;
		onChooseModel: () => void;
		onDismiss: () => void;
		/** «Aspetta il prossimo reset · 14:05»: rimette la sessione in coda al reset. */
		waitResetLabel?: string;
		onWaitReset?: () => void;
	}

	let {
		phases = [],
		reminder = null,
		subagents = [],
		queueCount = 0,
		queue,
		questionMinimized,
		questionOpen = false,
		onOpenSubagent,
		onCancelSubagent,
		quota,
		btw,
		visible = true
	} = $props<{
		phases?: TodoPhase[];
		reminder?: { attempt: number; max: number } | null;
		subagents?: AgentProgress[];
		queueCount?: number;
		queue?: Snippet;
		questionMinimized?: QuestionMinimized;
		questionOpen?: boolean;
		onOpenSubagent?: (id: string) => void;
		onCancelSubagent?: (id: string) => void;
		quota?: QuotaTrayInfo;
		btw?: BtwTrayInfo;
		/** Il composer ospite e' nascosto: niente aggiornamenti finche' non torna. */
		visible?: boolean;
	}>();

	const dockId = $props.id();

	// --- Statistiche Todo ---
	const allTasks = $derived(phases.flatMap((p: TodoPhase) => p.tasks ?? []));
	const completedCount = $derived(allTasks.filter((t: TodoItem) => t.status === 'completed').length);
	const totalCount = $derived(allTasks.length);
	const currentTodo = $derived.by(() => {
		const active = allTasks.find((t: TodoItem) => t.status === 'in_progress');
		if (active) return active.content;
		if (totalCount === 0) return m.chat_v2_tray_todo_ready();
		if (completedCount === totalCount && totalCount > 0) return m.chat_v2_tray_todo_all_done();
		return m.chat_v2_tray_todo_ready();
	});
	const ringValue = $derived(totalCount > 0 ? completedCount / totalCount : 0);
	const ringCircumference = 2 * Math.PI * 7;
	const todoAnnounce = $derived(
		m.task_row_aggregate_announcement({
			completed: completedCount,
			total: totalCount
		})
	);

	// --- Statistiche Subagenti ---
	// Un solo passaggio: il vassoio si aggiorna a ogni progresso dei worker e
	// cinque derived separate rileggevano la stessa lista altrettante volte.
	const subagentStats = $derived.by(() => {
		let running = 0;
		let completed = 0;
		let failed = 0;
		let pending = 0;
		for (const sub of subagents as AgentProgress[]) {
			if (sub.status === 'running') running += 1;
			else if (sub.status === 'completed') completed += 1;
			else if (sub.status === 'failed' || sub.status === 'aborted') failed += 1;
			if (sub.status === 'pending') pending += 1;
		}
		return { running, completed, failed, pending };
	});
	const runningCount = $derived(subagentStats.running);
	const subDoneCount = $derived(subagentStats.completed);
	const failedCount = $derived(subagentStats.failed);
	const waitingCount = $derived(subagentStats.pending);
	const subLive = $derived(runningCount > 0 || waitingCount > 0);
	const subagentsAnnounce = $derived(
		m.task_row_aggregate_subagents({
			running: runningCount,
			completed: subDoneCount,
			failed: failedCount,
			total: subagents.length
		})
	);

	function fmtDuration(ms: number | undefined): string {
		if (ms === undefined) return '';
		return formatTrayDuration(ms);
	}

	function currentActivity(s: AgentProgress): { tool?: string; args?: string; running: boolean } | null {
		const described = describeSubagentActivity(s);
		if (described.kind !== 'tool' || !described.tool) return null;
		return { tool: described.tool, args: described.args, running: described.running };
	}

	// --- Visibilita' superfici (solo popolate) ---
	const hasTodo = $derived(phases.length > 0 && totalCount > 0);
	const hasSubs = $derived(subagents.length > 0);
	const hasQueue = $derived(queue !== undefined && queueCount > 0);
	const asking = $derived(questionOpen || questionMinimized !== undefined);
	let quotaDetailsOpen = $state(false);
	const hasSections = $derived(hasTodo || hasSubs || hasQueue);
	const hasSurfaces = $derived(hasTodo || hasSubs || hasQueue);
	// Compatto solo a scheda aperta: ridotta, la domanda e' gia' una riga
	// d'attenzione e le superfici tornano consultabili.
	const compactForAsk = $derived(questionOpen && questionMinimized === undefined && hasSections);
	const compactSummaryText = $derived.by(() => {
		const parts: string[] = [];
		if (hasSubs) {
			const label = subLive ? m.chat_v2_tray_subagents_running() : m.chat_v2_tray_subagents_completed();
			parts.push(`${label} ${subDoneCount}/${subagents.length}`);
		}
		if (hasTodo) {
			parts.push(`${m.chat_v2_tray_todo_title()} ${completedCount}/${totalCount}`);
		}
		if (hasQueue) {
			parts.push(`${m.chat_v2_tray_queue_title()} ${queueCount}`);
		}
		return parts.join(' · ');
	});

	// Una sola superficie aperta alla volta. Todo, subagenti e obiettivo partono
	// chiusi; la coda si apre da sola solo se e' l'unica superficie e non c'e'
	// una domanda aperta, cosi' resta visibile lo stato del turno.
	type DockPanel = 'todo' | 'subs' | 'queue';
	let manualPanel = $state<Exclude<DockPanel, 'queue'> | null>(null);
	const queueOpen = new AutoOpen(false);

	const activePanel = $derived.by((): DockPanel | null => {
		if (manualPanel === 'todo' && hasTodo) return 'todo';
		if (manualPanel === 'subs' && hasSubs) return 'subs';
		if (queueOpen.open && hasQueue) return 'queue';
		return null;
	});

	$effect.pre(() => {
		if (manualPanel === 'todo' && !hasTodo) manualPanel = null;
		if (manualPanel === 'subs' && !hasSubs) manualPanel = null;
	});
	$effect.pre(() => {
		queueOpen.sync(hasQueue && !hasTodo && !hasSubs && !asking && !compactForAsk);
	});

	function togglePanel(panel: DockPanel) {
		if (panel === 'queue') {
			if (activePanel === 'queue') {
				manualPanel = null;
				if (queueOpen.open) queueOpen.toggle();
			} else {
				manualPanel = null;
				if (!queueOpen.open) queueOpen.toggle();
			}
			return;
		}
		if (activePanel === panel) {
			manualPanel = null;
			if (queueOpen.open) queueOpen.toggle();
		} else {
			manualPanel = panel;
			if (queueOpen.open) queueOpen.toggle();
		}
	}

	// Voci della barra: compaiono solo se la superficie ha dati reali.
	const dockTabs = $derived.by(() => {
		const tabs: { id: DockPanel; label: string; count: string }[] = [];
		if (hasTodo) {
			tabs.push({
				id: 'todo',
				label: m.chat_v2_tray_todo_title(),
				count: `${completedCount}/${totalCount}`
			});
		}
		if (hasSubs) {
			tabs.push({
				id: 'subs',
				label: subLive ? m.chat_v2_tray_subagents_running() : m.chat_v2_tray_subagents_completed(),
				count: `${subDoneCount}/${subagents.length}`
			});
		}
		if (hasQueue) tabs.push({ id: 'queue', label: m.chat_v2_tray_queue_title(), count: String(queueCount) });
		return tabs;
	});

	// Statistica in linea accanto alle linguette: attenzione all'attivita' in
	// corso senza duplicare il pannello aperto. Se non c'e' nulla da dire, la
	// riga non viene disegnata (stato integrato solo se popolato).
	const runningSubStatus = $derived.by(() => {
		const running = (subagents as AgentProgress[]).find((s) => s.status === 'running');
		if (!running) return '';
		const activity = currentActivity(running);
		if (activity?.tool) {
			// Stesso formato compatto del transcript: nome e strumento, senza
			// inventare etichette che non arrivano dal runtime.
			const args = activity.args ? ` ${activity.args}` : '';
			return `${activity.tool}${args}`;
		}
		return running.lastIntent ?? running.task ?? '';
	});
	const dockStatusText = $derived.by(() => {
		if (compactForAsk) return '';
		if (hasTodo && activePanel !== 'todo') return currentTodo;
		if (hasSubs && subLive && activePanel !== 'subs') {
			return runningSubStatus || m.chat_v2_tray_subagents_running();
		}
		return '';
	});

	// Lingering per uscita con chiusura in altezza.
	const todoLinger = new Lingering<TodoPhase[]>();
	const subsLinger = new Lingering<AgentProgress[]>();
	const queueLinger = new Lingering<number>();
	const askLinger = new Lingering<QuestionMinimized>();
	const btwLinger = new Lingering<BtwTrayInfo>();
	const panelLinger = new Lingering<DockPanel>();

	// Le Lingering cambiano solo quando il contenuto mostrato cambia davvero:
	// un evento della sessione che produce un nuovo array uguale non deve
	// riavviare uscite e ridisegnare sotto display:none.
	function contentKey(value: unknown): string {
		return value === undefined ? '' : JSON.stringify(value);
	}
	let todoKey = '\u0000';
	let subsKey = '\u0000';
	let queueKey = '\u0000';
	let askKey = '\u0000';
	let btwKey = '\u0000';
	let panelKey = '\u0000';
	$effect(() => {
		if (!visible) return;
		const value = hasTodo ? phases : undefined;
		const key = contentKey(value);
		if (key === todoKey) return;
		todoKey = key;
		todoLinger.update(value);
	});
	$effect(() => {
		if (!visible) return;
		const value = hasSubs ? subagents : undefined;
		const key = contentKey(value);
		if (key === subsKey) return;
		subsKey = key;
		subsLinger.update(value);
	});
	$effect(() => {
		if (!visible) return;
		const value = hasQueue ? queueCount : undefined;
		const key = contentKey(value);
		if (key === queueKey) return;
		queueKey = key;
		queueLinger.update(value);
	});
	$effect(() => {
		if (!visible) return;
		const value = questionMinimized;
		const key = contentKey(value);
		if (key === askKey) return;
		askKey = key;
		askLinger.update(value);
	});
	$effect(() => {
		if (!visible) return;
		const value = btw;
		const key = contentKey(value);
		if (key === btwKey) return;
		btwKey = key;
		btwLinger.update(value);
	});
	$effect.pre(() => {
		if (!visible) return;
		const value = activePanel ?? undefined;
		const key = contentKey(value);
		if (key === panelKey) return;
		panelKey = key;
		panelLinger.update(value);
	});
	onDestroy(() => {
		todoLinger.dispose();
		subsLinger.dispose();
		queueLinger.dispose();
		askLinger.dispose();
		btwLinger.dispose();
		panelLinger.dispose();
	});

	const panelLabel = $derived.by(() => {
		switch (panelLinger.shown) {
			case 'todo':
				return m.chat_v2_tray_todo_title();
			case 'subs':
				return m.chat_v2_tray_subagents_running();
			case 'queue':
				return m.chat_v2_tray_queue_title();
			default:
				return m.chat_v2_tray_aria_label();
		}
	});

	const anyShown = $derived(
		quota !== undefined ||
			compactForAsk ||
			todoLinger.shown !== undefined ||
			subsLinger.shown !== undefined ||
			queueLinger.shown !== undefined ||
			askLinger.shown !== undefined ||
			btwLinger.shown !== undefined
	);
	const allLeaving = $derived(
		anyShown &&
			!quota &&
			!compactForAsk &&
			(todoLinger.shown === undefined || todoLinger.leaving) &&
			(subsLinger.shown === undefined || subsLinger.leaving) &&
			(queueLinger.shown === undefined || queueLinger.leaving) &&
			(askLinger.shown === undefined || askLinger.leaving) &&
			(btwLinger.shown === undefined || btwLinger.leaving)
	);
</script>

{#if anyShown}
	<div class="composer-dock-tray {allLeaving ? 'tray-out' : 'tray-in'}">
		<div class="tray-fold-inner">
			<div class="composer-dock" role="region" aria-label={m.chat_v2_tray_aria_label()}>
				<!-- Annunci: una regione per sezione, non una per riga. -->
				{#if hasTodo}
					<div class="sr-only" aria-live="polite" aria-atomic="true">{todoAnnounce}</div>
				{/if}
				{#if hasSubs}
					<div class="sr-only" aria-live="polite" aria-atomic="true">{subagentsAnnounce}</div>
				{/if}

				<!-- Riga attenzione quota -->
				{#if quota}
					<div class="dock-block tray-in">
						<div class="tray-fold-inner">
							<div class="quota-attention-row" role="region" aria-label={quota.title}>
								<div class="sr-only" aria-live="polite">{quota.title}</div>
								<div class="quota-main-bar">
									<span class="quota-mark" aria-hidden="true">
										<StatusMark
											status={quota.kind === 'exhausted' ? 'failed' : 'attention'}
											active={true}
										/>
									</span>
									<span class="quota-title" title={quota.title}>{quota.title}</span>
									<div class="quota-actions">
										{#if quota.onSwitch && quota.switchLabel}
											<button
												type="button"
												class="ui-button ui-button-primary"
												disabled={quota.switching}
												onclick={quota.onSwitch}
											>
												{quota.switchLabel}
											</button>
										{/if}
										{#if quota.onWaitReset && quota.waitResetLabel}
											<button
												type="button"
												class="ui-button ui-button-secondary quota-wait-reset"
												onclick={quota.onWaitReset}
											>
												<IconSchedule aria-hidden="true" />
												{quota.waitResetLabel}
											</button>
										{/if}
										<button
											type="button"
											class="ui-button ui-button-secondary"
											onclick={quota.onChooseModel}
										>
											{m.ui_transcript_scegli_altro_modello_610f()}
										</button>
										{#if quota.message || quota.diagnostic}
											<button
												type="button"
												class="quota-details-toggle ui-button ui-button-secondary"
												aria-expanded={quotaDetailsOpen}
												onclick={() => (quotaDetailsOpen = !quotaDetailsOpen)}
											>
												{m.chat_v2_tray_quota_details()}
												<span class="dock-chevron" class:open={quotaDetailsOpen} aria-hidden="true">
													<IconChevronDown />
												</span>
											</button>
										{/if}
										<Tooltip text={m.chat_v2_tray_quota_dismiss()} placement="top" offset={4}>
											<button
												type="button"
												class="quota-dismiss-btn ui-button ui-button-ghost ui-button-sm"
												aria-label={m.chat_v2_tray_quota_dismiss()}
												onclick={quota.onDismiss}
											>
												<IconClose aria-hidden="true" />
											</button>
										</Tooltip>
									</div>
								</div>
								{#if quotaDetailsOpen && (quota.message || quota.diagnostic)}
									<div class="tray-in">
										<div class="tray-fold-inner">
											<div class="quota-details-body">
												{#if quota.message}
													<p class="quota-details-message">{quota.message}</p>
												{/if}
												{#if quota.diagnostic}
													<pre class="quota-details-diag">{quota.diagnostic}</pre>
												{/if}
											</div>
										</div>
									</div>
								{/if}
							</div>
						</div>
					</div>
				{/if}

				{#if compactForAsk}
					<!-- Traccia compatta con domanda aperta: solo lettura, nessun
					     controllo finto; la scheda domanda sostituisce il composer. -->
					<div class="dock-block compact-trace-row" role="status" aria-label={compactSummaryText} title={compactSummaryText}>
						{#if hasSubs}
							<span class="compact-part">
								{#if subLive}
									<span class="compact-label text-shimmer">{m.chat_v2_tray_subagents_running()}</span>
								{:else}
									<span class="compact-label">{m.chat_v2_tray_subagents_completed()}</span>
								{/if}
								<span class="compact-count">{subDoneCount}/{subagents.length}</span>
							</span>
						{/if}
						{#if hasSubs && hasTodo}
							<span class="compact-sep" aria-hidden="true">·</span>
						{/if}
						{#if hasTodo}
							<span class="compact-part">
								<span class="compact-label">{m.chat_v2_tray_todo_title()}</span>
								<span class="compact-count">{completedCount}/{totalCount}</span>
							</span>
						{/if}
						{#if (hasSubs || hasTodo) && hasQueue}
							<span class="compact-sep" aria-hidden="true">·</span>
						{/if}
						{#if hasQueue}
							<span class="compact-part">
								<span class="compact-label">{m.chat_v2_tray_queue_title()}</span>
								<span class="compact-count">{queueCount}</span>
							</span>
						{/if}
					</div>
				{:else}
					{#if hasSurfaces}
						<div class="dock-block dock-bar">
							<div class="dock-tabs" role="group" aria-label={m.chat_v2_tray_aria_label()}>
								{#each dockTabs as tab (tab.id)}
								<button
									type="button"
									id={`${dockId}-tab-${tab.id}`}
									data-tab={tab.id}
									class="dock-tab"
									title={tab.label}
									aria-expanded={activePanel === tab.id}
									aria-controls={activePanel === tab.id ? `${dockId}-panel` : undefined}
									onclick={() => togglePanel(tab.id)}
									animate:flip={{ duration: motionReduced() ? 0 : 180 }}
									in:scale={{ duration: motionReduced() ? 0 : 140, start: 0.85 }}
									out:scale={{ duration: motionReduced() ? 0 : 100, start: 0.85 }}
								>
									{#if tab.id === 'todo'}
										<svg viewBox="0 0 18 18" class="dock-ring" aria-hidden="true">
											<circle cx="9" cy="9" r="7" class="dock-ring-bg" />
											<circle
												cx="9"
												cy="9"
												r="7"
												class="dock-ring-fg"
												stroke-dasharray={ringCircumference}
												stroke-dashoffset={ringCircumference * (1 - ringValue)}
											/>
										</svg>
									{:else if tab.id === 'subs'}
										<span class="dock-tab-icon" aria-hidden="true"><IconSubagents /></span>
									{:else if tab.id === 'queue'}
										<span class="dock-tab-icon" aria-hidden="true"><IconQueue /></span>
									{/if}
									<span class="dock-tab-title">{tab.label}</span>
									{#if tab.count}
										<span class="dock-tab-count">{tab.count}</span>
									{/if}
									{#if tab.id === 'todo' && reminder}
										<span
											class="dock-badge-reminder"
											class:stalled={reminder.attempt >= reminder.max}
											title={m.chat_v2_tray_reminder_title({ attempt: reminder.attempt, max: reminder.max })}
										>
											<span class="dock-reminder-icon" aria-hidden="true"><IconLoop /></span>
											{reminder.attempt}/{reminder.max}
										</span>
									{/if}
									{#if tab.id === 'subs' && waitingCount > 0}
										<span class="dock-badge-waiting">
											{m.chat_v2_tray_subagents_waiting({ count: waitingCount })}
										</span>
									{/if}
									<span class="dock-chevron" class:open={activePanel === tab.id} aria-hidden="true">
										<IconChevronDown />
									</span>
								</button>
								{/each}
							</div>
				{#if dockStatusText}
					<Tooltip text={dockStatusText} placement="top" offset={6}>
						<span class="dock-status">
							<span class="dock-status-dot" aria-hidden="true"></span>
							<span class="dock-status-text">{dockStatusText}</span>
						</span>
					</Tooltip>
				{/if}
						</div>
					{/if}

					{#if panelLinger.shown !== undefined}
						<div class="dock-block dock-panel-wrap" class:tray-out={panelLinger.leaving} class:tray-in={!panelLinger.leaving}>
							<div class="tray-fold-inner">
					<div class="dock-panel" id={`${dockId}-panel`} role="region" aria-label={panelLabel}>
						{#if panelLinger.shown === 'todo' && todoLinger.shown}
										{#each todoLinger.shown as phase, pIdx (phase.id ?? phase.name ?? pIdx)}
											{@const tasks = phase.tasks ?? []}
											{#if tasks.length > 0}
												<div class="todo-phase">
													{#if phase.name}
														<div class="todo-phase-name">{phase.name}</div>
													{/if}
													{#each tasks as task, tIdx (task.id ?? `${pIdx}-${tIdx}`)}
														<div
															class="todo-row"
															class:done={task.status === 'completed'}
															class:active={task.status === 'in_progress'}
														>
															<span class="todo-mark" aria-hidden="true">
																<StatusMark
																	status={task.status === 'abandoned' ? 'failed' : task.status}
																	active={!todoLinger.leaving && !allLeaving && !panelLinger.leaving}
																/>
															</span>
															<span class="todo-text">{task.content}</span>
														</div>
													{/each}
												</div>
											{/if}
										{/each}
									{:else if panelLinger.shown === 'subs' && subsLinger.shown}
										<div class="dock-agents">
											{#each subsLinger.shown as sub, idx (sub.id ?? sub.index ?? idx)}
												{@const activity = currentActivity(sub)}
												<div class="agent-row" class:finished={sub.status === 'completed'}>
													<span class="agent-mark" aria-hidden="true">
														<StatusMark
															status={sub.status ?? 'pending'}
															active={!subsLinger.leaving && !allLeaving && !panelLinger.leaving}
														/>
													</span>
													{#if sub.id && onOpenSubagent}
														<button
															type="button"
															class="agent-name agent-name-btn"
															title={sub.task ?? sub.assignment ?? sub.description ?? sub.id}
															onclick={() => sub.id && onOpenSubagent?.(sub.id)}
														>
															{sub.id}
														</button>
													{:else}
														<span class="agent-name" title={sub.task ?? sub.assignment ?? sub.description ?? ''}>
															{sub.id ?? sub.agent ?? 'subagent'}
														</span>
													{/if}
													<span class="agent-activity">
														{#if sub.status === 'completed'}
															<span class="agent-result">{sub.lastIntent ?? sub.task ?? ''}</span>
														{:else if activity?.tool}
															<span class="agent-tool" class:running={activity.running}>
																{activity.tool}
															</span>
															{#if activity.args}
																<span class="agent-args">{activity.args}</span>
															{/if}
														{:else if sub.lastIntent}
															<span class="agent-intent">{sub.lastIntent}</span>
														{:else}
															<span class="agent-idle">
																{sub.status === 'pending' ? m.chat_v2_tray_subagent_queued() : m.chat_v2_tray_subagent_starting()}
															</span>
														{/if}
													</span>
													{#if sub.durationMs !== undefined || (sub.toolCount ?? 0) > 0}
														<span class="agent-meta">
															{sub.toolCount ?? sub.recentTools?.length ?? 0}
															{#if sub.durationMs !== undefined} · {fmtDuration(sub.durationMs)}{/if}
														</span>
													{/if}
													{#if (sub.status === 'running' || sub.status === 'pending') && sub.id && onCancelSubagent}
														<Tooltip text={m.subagent_action_stop()} placement="top" offset={4}>
															<button
																type="button"
																class="agent-stop-btn"
																aria-label={m.subagent_action_stop()}
																onclick={(e) => {
																	e.stopPropagation();
																	if (sub.id) onCancelSubagent?.(sub.id);
																}}
															>
																<IconStop />
															</button>
														</Tooltip>
													{/if}
													<SubagentModelMeta class="agent-model" progress={sub} name={sub.id ?? sub.agent} />
												</div>
											{/each}
										</div>
									{:else if panelLinger.shown === 'queue' && hasQueue && queue}
										<div class="dock-queue-body">
											{@render queue()}
										</div>
									{/if}
								</div>
							</div>
						</div>
					{/if}
				{/if}

				<!-- Riga domanda ridotta -->
				{#if askLinger.shown !== undefined}
					<div class="dock-block" class:tray-out={askLinger.leaving} class:tray-in={!askLinger.leaving}>
						<div class="tray-fold-inner">
							<button
								type="button"
								class="ask-attention-row"
								title={askLinger.shown.title}
								onclick={() => askLinger.shown?.onOpen()}
							>
								<StatusMark status="attention" active={!askLinger.leaving && !allLeaving} />
								<span class="ask-text">
									<strong>{askLinger.shown.from ?? m.chat_v2_tray_ask_from_agent()}</strong>
									{(askLinger.shown.count ?? 1) > 1
										? m.chat_v2_tray_ask_attention_plural()
										: m.chat_v2_tray_ask_attention_singular()}
								</span>
								<span class="ask-reply">
									{m.chat_v2_tray_ask_reply()}
									<IconChevronRight aria-hidden="true" />
								</span>
							</button>
						</div>
					</div>
				{/if}

				<!-- Domanda a margine a riquadro chiuso (Esc): resta raggiungibile con «Apri». -->
				{#if btwLinger.shown !== undefined}
					{@const aside = btwLinger.shown}
					<div class="dock-block" class:tray-out={btwLinger.leaving} class:tray-in={!btwLinger.leaving}>
						<div class="tray-fold-inner">
							<div class="btw-row" role="status">
								<span class="btw-row-dot {aside.state}" aria-hidden="true"></span>
								<span class="btw-row-icon" aria-hidden="true"><IconAside /></span>
								<strong class="btw-row-title">{m.btw_title()}</strong>
								<span class="btw-row-q" title={aside.question}>«{aside.question}»</span>
								<span class="btw-row-state">
									{aside.state === 'running'
										? m.btw_tray_running()
										: aside.state === 'ready'
											? m.btw_tray_ready()
											: m.btw_tray_stopped()}
								</span>
								<button type="button" class="ui-button ui-button-secondary ui-button-sm btw-row-open" onclick={() => aside.onOpen()}>
									{m.btw_tray_open()}
								</button>
								<Tooltip text={m.btw_tray_dismiss()} placement="top" offset={4}>
									<button
										type="button"
										class="btw-row-dismiss"
										aria-label={m.btw_tray_dismiss()}
										onclick={() => aside.onDismiss()}
									>
										<IconClose />
									</button>
								</Tooltip>
							</div>
						</div>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	/* Superficie integrata nel riquadro del composer: nessun margine, bordo o
	   vetro proprio; una sola riga di separazione verso l'editor. */
	.composer-dock {
		min-width: 0;
		background: transparent;
		border-bottom: 1px solid var(--line);
		/* Stesso raggio interno del riquadro che lo ospita: le righe a fondo
		   pieno non sbordano sopra gli angoli del composer. */
		border-radius: calc(var(--radius-2xl) - 1px) calc(var(--radius-2xl) - 1px) 0 0;
		overflow: hidden;
	}
	.composer-dock > .dock-block + .dock-block {
		border-top: 1px solid var(--line);
	}
	.composer-dock > .dock-bar + .dock-panel-wrap {
		border-top: 0;
	}

	.dock-bar {
		display: flex;
		align-items: center;
		/* Una sola riga sempre: la barra non cambia altezza durante il turno. */
		flex-wrap: nowrap;
		gap: var(--space-2);
		min-width: 0;
		min-height: 34px;
		padding: 5px var(--space-3);
	}
	.dock-tabs {
		display: flex;
		align-items: center;
		flex: 1 1 auto;
		flex-wrap: nowrap;
		gap: var(--space-1);
		min-width: 0;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.dock-tabs::-webkit-scrollbar {
		display: none;
	}
	.dock-tab {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		flex: none;
		box-sizing: border-box;
		height: 24px;
		max-width: 100%;
		padding: 0 var(--space-2);
		/* Bordo e fondo a riposo: le linguette si leggono come pulsanti anche
		   senza hover, invece di sembrare testo accanto allo stato. */
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
		min-width: 0;
		--icon-size: 14px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}
	.dock-tab:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
		color: var(--ink);
	}
	.dock-tab[aria-expanded='true'] {
		background: color-mix(in oklch, var(--brand) 12%, transparent);
		border-color: color-mix(in oklch, var(--brand) 45%, var(--line));
		color: var(--ink);
	}
	.dock-tab[aria-expanded='true'] .dock-tab-icon,
	.dock-tab[aria-expanded='true'] .dock-ring-fg {
		color: var(--brand-ink);
	}
	.dock-tab-icon {
		display: inline-grid;
		place-items: center;
		flex-shrink: 0;
		color: var(--ink-muted);
	}
	.dock-tab-title {
		min-width: 0;
		max-width: 170px;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* «Subagenti al lavoro» e «Subagenti completati» si alternano: lo slot
	   resta largo per il piu' lungo cosi' la linguetta non cambia misura. */
	.dock-tab[data-tab='subs'] .dock-tab-title {
		min-width: 20ch;
	}
	.dock-tab-count {
		flex-shrink: 0;
		min-width: 5ch;
		text-align: right;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}
	.dock-ring {
		width: 14px;
		height: 14px;
		flex-shrink: 0;
		transform: rotate(-90deg);
	}
	.dock-ring-bg {
		fill: none;
		stroke: var(--line-strong);
		stroke-width: 2.4;
	}
	.dock-ring-fg {
		fill: none;
		/* currentColor lascia che la regola dello stato attivo porti l'anello
		   a --brand-ink insieme a icona e sfondo. */
		stroke: currentColor;
		color: var(--ink);
		stroke-width: 2.4;
		stroke-linecap: round;
		/* Completato resta --ink: l'anello chiuso basta, il verde e' solo per gli esiti. */
		transition: stroke-dashoffset 700ms var(--ease-reveal);
	}
	.dock-chevron {
		display: inline-grid;
		place-items: center;
		flex-shrink: 0;
		color: var(--ink-faint);
		--icon-size: 11px;
		transition: transform var(--dur-fast) var(--ease-out);
	}
	.dock-chevron.open {
		transform: rotate(180deg);
	}
	.dock-reminder-icon {
		display: inline-flex;
		align-items: center;
		--icon-size: 11px;
	}
	.dock-badge-reminder {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		flex-shrink: 0;
		padding: 1px 6px;
		border-radius: var(--radius-full);
		background: var(--bg-hover);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	/* Velatura dell'accento invece di --warn-dim: in tema scuro
	   --warn su --warn-dim resta sotto 4.5:1 a 11px. La velatura
	   lascia il testo --warn leggibile su entrambe le basi. */
	.dock-badge-reminder.stalled {
		background: color-mix(in oklch, var(--warn) 16%, transparent);
		color: var(--warn);
		box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--warn) 32%, transparent);
	}
	.dock-badge-waiting {
		flex-shrink: 0;
		padding: 1px 6px;
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--warn) 16%, transparent);
		color: var(--warn);
		box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--warn) 32%, transparent);
		font-size: var(--text-caption);
		font-weight: 600;
		white-space: nowrap;
	}
	/* Etichetta di stato distinta dai tab: fascia a larghezza fissa, tipografia
	   meta, filetto verticale e punto; il testo completo vive nel Tooltip. */
	.dock-bar :global(.tooltip-wrapper) {
		flex: 0 0 clamp(8ch, 34%, 24ch);
		min-width: 0;
		display: flex;
		font-size: var(--text-meta);
	}
	.dock-status {
		width: 100%;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6px;
		padding-left: var(--space-2);
		border-left: 1px solid var(--line);
		overflow: hidden;
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}
	.dock-status-dot {
		width: 6px;
		height: 6px;
		flex: none;
		border-radius: var(--radius-full);
		background: var(--brand-ink);
	}
	.dock-status-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.dock-panel {
		max-height: min(23vh, 12rem);
		overflow-y: auto;
		scrollbar-gutter: stable;
		scrollbar-width: thin;
		padding: 4px 10px 8px;
	}
	.dock-agents {
		display: flex;
		flex-direction: column;
	}
	.dock-queue-body {
		padding: 2px 0;
	}
	.todo-phase {
		padding: var(--space-1) 0;
	}
	.todo-phase + .todo-phase {
		border-top: 1px solid var(--line);
		margin-top: var(--space-1);
		padding-top: var(--space-2);
	}
	.todo-phase-name {
		font-size: var(--text-meta);
		font-weight: 600;
		color: var(--ink-faint);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		margin-bottom: var(--space-1);
	}
	.todo-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		padding: 3px 0;
		font-size: var(--text-body);
		line-height: 1.4;
		color: var(--ink-muted);
	}
	.todo-row.active .todo-text {
		font-weight: 600;
		color: var(--ink);
	}
	.todo-row.done .todo-text {
		color: var(--ink-faint);
		text-decoration: line-through;
	}
	.todo-mark {
		display: grid;
		place-items: center;
		width: 16px;
		height: 20px;
		flex-shrink: 0;
	}
	.agent-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: var(--space-2);
		min-height: 2rem;
		padding: 2px var(--space-1);
		border-radius: var(--radius-md);
	}
	/* Metadati a capo, allineati sotto il nome (segno di stato 16px + gap). */
	.agent-row :global(.agent-model) {
		flex-basis: 100%;
		padding-left: calc(16px + var(--space-2));
		padding-bottom: 2px;
	}
	.agent-row:hover {
		background: var(--bg-hover);
	}
	.agent-row.finished {
		opacity: 0.85;
	}
	.agent-mark {
		display: grid;
		place-items: center;
		width: 16px;
		flex-shrink: 0;
	}
	.agent-name {
		width: 8rem;
		flex-shrink: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		font-weight: 600;
		color: var(--ink);
	}
	.agent-name-btn {
		background: transparent;
		border: 0;
		cursor: pointer;
		text-align: left;
		padding: 0;
	}
	.agent-name-btn:hover {
		text-decoration: underline;
	}
	.agent-activity {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		font-size: var(--text-trace);
		color: var(--ink-muted);
	}
	.agent-tool,
	.agent-intent,
	.agent-result,
	.agent-args {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.agent-args {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}
	.agent-idle {
		color: var(--ink-faint);
	}
	.agent-meta {
		flex-shrink: 0;
		font-size: var(--text-meta);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}
	.agent-stop-btn {
		--icon-size: 11px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		padding: 0;
		background: color-mix(in srgb, var(--danger) 10%, transparent);
		color: var(--danger);
		border: 1px solid color-mix(in srgb, var(--danger) 25%, transparent);
		border-radius: var(--radius-sm);
		cursor: pointer;
		flex-shrink: 0;
		transition: background-color var(--dur-fast), color var(--dur-fast), border-color var(--dur-fast);
	}
	.agent-stop-btn:hover {
		background: color-mix(in srgb, var(--danger) 20%, transparent);
		border-color: color-mix(in srgb, var(--danger) 45%, transparent);
	}
	.quota-attention-row {
		padding: var(--space-2) var(--space-3);
		background: transparent;
		color: var(--ink);
		font-family: var(--font-ui);
	}
	/* Su colonne strette le azioni vanno a capo invece di schiacciare il
	   titolo: il blocco quota deve restare leggibile per intero. */
	.quota-main-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.quota-mark {
		display: grid;
		place-items: center;
		width: 16px;
		flex-shrink: 0;
	}
	.quota-title {
		flex: 1 1 14rem;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-trace);
		color: var(--ink);
		font-weight: 500;
	}
	/* Le azioni vanno a capo dentro il dock: nessun pulsante resta tagliato
	   dall'overflow del composer. */
	.quota-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-1) var(--space-2);
		min-width: 0;
		max-width: 100%;
		flex-shrink: 1;
		margin-left: auto;
	}
	.quota-wait-reset {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		--icon-size: 12px;
	}
	.quota-details-toggle {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.quota-actions :global(.tooltip-wrapper),
	.btw-row :global(.tooltip-wrapper) {
		flex: none;
	}
	.quota-dismiss-btn {
		flex: none;
		width: 24px;
		padding: 0;
		--icon-size: 14px;
	}
	.quota-details-body {
		margin-top: var(--space-2);
		padding: var(--space-2) var(--space-3);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.quota-details-message {
		margin: 0;
		font-size: var(--text-trace);
		color: var(--ink-muted);
		line-height: 1.45;
	}
	.quota-details-diag {
		margin: 0;
		padding: var(--space-1) var(--space-2);
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		white-space: pre-wrap;
		word-break: break-all;
		max-height: 8rem;
		overflow-y: auto;
		scrollbar-gutter: stable;
	}
	.compact-trace-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		min-height: 34px;
		padding: var(--space-2) var(--space-3);
		font-size: var(--text-trace);
		color: var(--ink-muted);
		user-select: none;
		white-space: nowrap;
	}
	.compact-part {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: 0 1 auto;
		min-width: 0;
	}
	.compact-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.compact-count {
		flex: none;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}
	.compact-sep {
		flex: none;
		color: var(--ink-faint);
		user-select: none;
	}
	.btw-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-width: 0;
		min-height: 34px;
		padding: var(--space-2) var(--space-3);
		font-family: var(--font-ui);
		font-size: var(--text-trace);
		color: var(--ink);
		box-sizing: border-box;
	}
	.btw-row-dot {
		width: 7px;
		height: 7px;
		border-radius: var(--radius-full);
		flex: none;
		background: var(--ink-faint);
	}
	.btw-row-dot.running {
		background: var(--warn);
		animation: state-pulse 1.2s ease-in-out infinite;
	}
	.btw-row-dot.ready {
		background: var(--success);
	}
	.btw-row-icon {
		display: inline-flex;
		color: var(--brand-ink);
		--icon-size: 13px;
	}
	.btw-row-title {
		font-weight: 600;
		white-space: nowrap;
	}
	.btw-row-q {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-muted);
	}
	.btw-row-state {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		white-space: nowrap;
	}
	.btw-row-open {
		flex: none;
	}
	/* Su composer stretti il titolo e lo stato fissi lascerebbero alla domanda
	   pochi pixel: si nascondono, l'icona e il testo della domanda restano. */
	@container (max-width: 360px) {
		.btw-row-title,
		.btw-row-state {
			display: none;
		}
	}
	.btw-row-dismiss {
		width: 24px;
		height: 24px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 12px;
	}
	.btw-row-dismiss:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}
	.ask-attention-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-height: 34px;
		padding: var(--space-2) var(--space-3);
		background: color-mix(in oklch, var(--warn) 15%, transparent);
		border: 0;
		cursor: pointer;
		text-align: left;
		font-family: var(--font-ui);
		font-size: var(--text-trace);
		color: var(--ink);
		transition: background-color var(--dur-fast) var(--ease-out);
	}
	.ask-attention-row:hover {
		background: color-mix(in oklch, var(--warn) 22%, transparent);
	}
	.ask-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ask-reply {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		font-weight: 600;
		flex-shrink: 0;
		--icon-size: 14px;
	}
	@media (prefers-reduced-motion: reduce) {
		.dock-ring-fg {
			transition: none;
		}
	}
	:root[data-animations='false'] .dock-ring-fg {
		transition: none;
	}
</style>
