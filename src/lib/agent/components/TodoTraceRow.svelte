<script lang="ts">
	import { onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronDown, IconQueue } from '#lib/icons.ts';
	import StatusMark, { type StatusMarkType } from '#lib/ui/StatusMark.svelte';
	import { Lingering } from '../motionState.svelte';
	import { mapTodoStatus } from '../taskRow';
	import type { TodoTraceItem } from '../todoTrace';

	let { trace } = $props<{ trace: TodoTraceItem }>();
	let open = $state(false);

	const creationTitle = $derived(trace.type === 'creation' ? m.chat_v2_trace_todo_list({ total: trace.total }) : '');
	const creationCompleted = $derived(
		trace.type === 'creation' ? m.chat_v2_trace_todo_completed({ count: trace.completed }) : ''
	);

	// TodoStatus ha quattro valori reali: in_progress e abandoned non vanno
	// ridotti a pending, altrimenti lo stato vivo perde il segno giusto.
	function toMarkStatus(status: Parameters<typeof mapTodoStatus>[0]): StatusMarkType {
		switch (mapTodoStatus(status)) {
			case 'completed':
				return 'completed';
			case 'running':
				return 'running';
			case 'abandoned':
				return 'aborted';
			default:
				return 'pending';
		}
	}

	const bodyLinger = new Lingering<boolean>();
	$effect(() => {
		bodyLinger.update(open ? true : undefined);
	});
	onDestroy(() => {
		bodyLinger.dispose();
	});
</script>

{#if trace.type === 'creation'}
	<div class="trace-row">
		<button type="button" class="trace-header" aria-expanded={open} onclick={() => (open = !open)}>
			<span class="trace-symbol"><IconQueue aria-hidden="true" /></span>
			<span class="trace-heading" title={creationTitle}>{creationTitle}</span>
			<span class="meta tabular-nums" title={creationCompleted}>· {creationCompleted}</span>
			<span class="chevron" class:expanded={open} aria-hidden="true"><IconChevronDown /></span>
		</button>
		{#if bodyLinger.shown !== undefined}
			<div class={bodyLinger.leaving ? 'tray-out' : 'tray-in'}>
				<div class="tray-fold-inner">
					<div class="trace-body">
						{#each trace.phases as phase}
							{#if trace.phases.length > 1}<strong>{phase.name}</strong>{/if}
							{#each phase.tasks as task}
								<div class="task-row status-{mapTodoStatus(task.status)}">
									<StatusMark status={toMarkStatus(task.status)} active={false} />
									<span class="task-content" title={task.content}>{task.content}</span>
									{#if task.status === 'abandoned'}
										<span class="task-status">{m.task_row_status_abandoned()}</span>
									{/if}
								</div>
							{/each}
						{/each}
					</div>
				</div>
			</div>
		{/if}
	</div>
{:else if trace.type === 'phase_header'}
	<div class="trace-row phase" role="status">{trace.phaseName}</div>
	{:else if trace.type === 'step'}
		<!-- Il passo e' storia del racconto: lo stato vivo sta nel vassoio, qui il segno resta fermo. -->
		<div class="trace-row step status-{mapTodoStatus(trace.status)}" role="status">
			<StatusMark status={toMarkStatus(trace.status)} active={false} />
			<span class="count tabular-nums">{trace.globalIndex}/{trace.total}</span>
			<span class="step-title" title={trace.title}>{trace.title}</span>
			{#if trace.status === 'abandoned'}
				<span class="task-status">{m.task_row_status_abandoned()}</span>
			{/if}
		</div>
{:else}
	<div class="trace-row step" role="status"><StatusMark status="completed" />{m.chat_v2_trace_todo_done_of_total({ completed: trace.completed, total: trace.total })}</div>
{/if}

<style>
	.trace-row { margin: var(--space-1) 0; padding: 3px var(--space-3); font-size: var(--text-trace); color: var(--ink-muted); min-width: 0; }
	.trace-header { display:flex; align-items:center; gap:var(--space-2); width:100%; min-width:0; text-align:left; color:inherit; font:inherit; border:0; background:none; cursor:pointer; padding:0; }
	.trace-header:hover { color:var(--ink); }
	.trace-symbol { --icon-size: 14px; display:inline-flex; align-items:center; flex-shrink:0; }
	.trace-heading { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
	.meta { color:var(--ink-faint); flex-shrink:0; font-variant-numeric:tabular-nums; }
	.chevron { --icon-size: 13px; display:inline-flex; align-items:center; justify-content:center; margin-left:auto; transition:transform var(--dur-fast) var(--ease-out); flex-shrink:0; }
	.chevron.expanded { transform:rotate(180deg); }
	.trace-body { border-left:1px solid var(--line); margin:var(--space-2) 0 0 6px; padding:0 var(--space-3); display:grid; gap:4px; }
	.task-row { display:flex; gap:var(--space-2); align-items:center; min-width:0; }
	.task-content { min-width:0; overflow-wrap:anywhere; }
	.task-row.status-abandoned .task-content { color:var(--ink-faint); text-decoration:line-through; }
	.task-status { color:var(--ink-muted); font-size:var(--text-meta); flex-shrink:0; }
	.phase { font-weight:600; color:var(--ink); }
	.step { display:flex; align-items:center; gap:var(--space-2); min-width:0; }
	.step-title { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
	.step.status-abandoned .step-title { color:var(--ink-faint); text-decoration:line-through; }
	.count { color:var(--ink-faint); }
</style>
