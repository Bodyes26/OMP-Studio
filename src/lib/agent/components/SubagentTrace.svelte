<script lang="ts">
	import { onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronRight, IconSubagents } from '#lib/icons.ts';
	import FleetSign, { type FleetState } from '#lib/ui/FleetSign.svelte';
	import { Lingering } from '../motionState.svelte';
	import { agentUiHooks } from '../ui-context';
	import type { ToolEntry } from '../session.svelte';
	import type { AgentProgress } from '../wire';
	import { buildSubagentTrace } from '../subagentTrace';
	import { formatElapsed } from '../tools/types';
	import SubagentModelMeta from './SubagentModelMeta.svelte';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';

	let { entry, subagents } = $props<{ entry: ToolEntry; subagents: AgentProgress[] }>();
	const hooks = agentUiHooks();
	let open = $state(false);

	const listLinger = new Lingering<boolean>();
	$effect(() => {
		listLinger.update(open ? true : undefined);
	});
	onDestroy(() => {
		listLinger.dispose();
	});
	const trace = $derived(buildSubagentTrace(entry, subagents));
	function stateOf(index: number): FleetState {
		const status = trace.progress[index]?.status;
		if (status === 'completed' || status === 'running' || status === 'failed' || status === 'aborted') return status;
		return !status && !trace.live && trace.failed ? 'failed' : 'pending';
	}
	const title = $derived.by(() => {
		const { total, live } = trace;
		if (live) return total === 1 ? m.chat_v2_trace_subagents_running_one({ total }) : m.chat_v2_trace_subagents_running({ total });
		return total === 1 ? m.chat_v2_trace_subagents_summary_one({ total }) : m.chat_v2_trace_subagents_summary({ total });
	});
	const failedText = $derived(trace.failedCount > 1
		? m.tray_fleet_failed_many({ count: trace.failedCount })
		: trace.failedCount === 1 ? m.tray_fleet_failed_one() : m.task_row_status_failed());
	const stoppedText = $derived(trace.stoppedCount > 1 ? m.tray_fleet_stopped_many({ count: trace.stoppedCount }) : m.tray_fleet_stopped_one());
	const states = $derived(Array.from({ length: trace.total }, (_, index) => stateOf(index)));
</script>

<div class="agents-trace" class:live={trace.live}>
	{#if trace.total === 0}
		<div class="agents-header empty">
			<span class="trace-icon"><IconSubagents aria-hidden="true" /></span>
			<span class="trace-title" title={entry.intent || m.free_subagents_title()}>{entry.intent || m.free_subagents_title()}</span>
			<OriginSeal machine={entry.origin} size={11} />
			{#if trace.failed}
				<span class="trace-failed">{m.task_row_status_failed()}</span>
			{:else if trace.live}
				<span class="meta">{m.chat_v2_tools_working()}</span>
			{/if}
		</div>
	{:else}
	<button type="button" class="agents-header" aria-expanded={open} onclick={() => (open = !open)}>
		<span class="signs" aria-hidden="true">{#each states as state, index (index)}<FleetSign status={state} />{/each}</span>
		<span class="trace-title" {title}>{title}</span>
		{#if trace.live}
			<span class="meta">· {m.chat_v2_trace_subagents_done_of_total({ done: trace.done, total: trace.total })}</span>
		{:else}
			<OriginSeal machine={entry.origin} size={11} />
			<span class="meta">· {m.chat_v2_tray_subagents_calls({ calls: trace.totalCalls })} · {m.subagent_trace_duration_sum({ duration: formatElapsed(trace.totalMs) })}</span>
		{/if}
		{#if trace.stoppedCount > 0}<span class="meta">· {stoppedText}</span>{/if}
		{#if trace.failed}<span class="trace-failed">{failedText}</span>{/if}
		<span class="chevron" class:expanded={open} aria-hidden="true"><IconChevronRight /></span>
	</button>
	{/if}
	{#if !trace.live && trace.failed && trace.errorReason}
		<p class="failed">{trace.errorReason}</p>
	{/if}
	{#if listLinger.shown !== undefined}
		<div class={listLinger.leaving ? 'tray-out' : 'tray-in'}>
			<div class="tray-fold-inner">
				<div class="agents-list">
					{#each Array.from({ length: trace.total }) as _, index (index)}
						{@const agent = trace.progress[index]}
						{@const assignment = trace.assignments[index]}
						{@const agentTask = agent?.task ?? agent?.description ?? (typeof assignment?.task === 'string' ? assignment.task : '')}
						<div class="agent-row">
							<FleetSign status={states[index]} />
							{#if agent?.id}
								<button type="button" class="agent-name" onclick={() => hooks.openSubagent(agent.id!)}>{agent.id}</button>
							{:else}<strong>{agent?.agent ?? (typeof assignment?.agent === 'string' ? assignment.agent : m.l10n_agentcmp_subagent_index({ n: index + 1 }))}</strong>{/if}
							<span class="agent-task" title={agentTask}>{agentTask}</span>
							{#if agent?.status === 'aborted'}
								<span class="agent-status">{m.task_row_status_aborted()}</span>
							{/if}
							<span class="meta">
								{agent?.toolCount ?? agent?.recentTools?.length ?? 0}{#if agent?.durationMs !== undefined} · {formatElapsed(agent.durationMs)}{/if}
							</span>
							{#if agent}
								<SubagentModelMeta class="agent-model" progress={agent} name={agent.id ?? agent.agent} />
							{/if}
						</div>
					{/each}
				</div>
			</div>
		</div>
	{/if}
</div>

<style>
	.signs { display:flex; flex-wrap:wrap; gap:3px; flex:0 1 auto; }
	.agents-trace { color:var(--ink-muted); font-size:var(--text-trace); }
	/* Il comando occupa tutta la riga ma conserva un bersaglio alto almeno
	   quanto il testo: 2px di padding erano sotto la soglia del dito. */
	.agents-header { width:100%; display:flex; align-items:center; gap:var(--space-2); background:none; border:0; color:inherit; cursor:pointer; padding:var(--space-1) 0; border-radius:var(--radius-sm); font:inherit; text-align:left; min-width:0; }
	.agents-header:hover { color:var(--ink); }
	.agents-header.empty { cursor: default; }
	.agents-header:focus-visible { box-shadow: var(--focus-wash); }
	/* La tinta dell'accento segnala il lavoro in corso sul solo glifo: il
	   testo resta neutro, cosi' una traccia viva non colora tutta la riga. */
	.agents-trace.live .trace-icon { color:var(--brand-ink); }
	.trace-icon { --icon-size: 14px; display:inline-flex; align-items:center; flex-shrink:0; }
	.trace-title { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
	.chevron { --icon-size: 13px; display:inline-flex; align-items:center; justify-content:center; transition:transform var(--dur-fast) var(--ease-out); flex-shrink:0; }
	.chevron.expanded { transform:rotate(90deg); }
	.meta { color:var(--ink-faint); font-family:var(--font-mono); font-size:var(--text-meta); font-variant-numeric:tabular-nums; flex-shrink:0; }
	.trace-failed { color:var(--danger); font-family:var(--font-mono); font-size:var(--text-meta); font-weight:500; flex-shrink:0; }
	.agents-list { margin:var(--space-1) 0 0; display:grid; gap:var(--space-1); }
	.agent-row { display:flex; flex-wrap:wrap; column-gap:var(--space-2); row-gap:2px; align-items:center; min-width:0; }
	.agent-row :global(.agent-model) { flex-basis:100%; padding-left:calc(14px + var(--space-2)); }
	.agent-name { background:none; border:0; color:var(--ink); padding:0; font:inherit; font-weight:600; cursor:pointer; border-radius:var(--radius-sm); }
	.agent-name:hover { text-decoration:underline; text-underline-offset:2px; text-decoration-thickness:1px; }
	.agent-name:focus-visible { box-shadow: var(--focus-wash); }
	.agent-task { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
	.agent-status { color:var(--ink-muted); font-family:var(--font-mono); font-size:var(--text-meta); flex-shrink:0; }
	.agent-row .meta { margin-left:auto; white-space:nowrap; }
	.failed { color:var(--danger); margin:var(--space-1) 0 0; overflow-wrap:anywhere; }
</style>
