<!--
  Subagenti fermi per la stessa causa (VSUB-010): perche', a che punto erano e
  quali file hanno modificato. Solo informazioni: a riprenderli pensa omp.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { providerLabel } from '#lib/components/setup/setupProviders.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { agentUiHooks } from '../ui-context';
	import type { JobResult } from '../notices';
	import type { FailureCause, FailureGroup, SubagentTraceEvidence } from '../subagentFailure';
	import { formatDuration } from '../tools/types';
	import { shortPath } from '../turnHeadsUp';
	import OutputBlock from '../tools/parts/OutputBlock.svelte';

	let { group, stoppedAt }: { group: FailureGroup; stoppedAt?: number } = $props();

	const hooks = agentUiHooks();
	const idOf = (job: JobResult) => job.agentId ?? job.jobId;
	let evidence = $state.raw<Record<string, SubagentTraceEvidence>>({});

	$effect(() => {
		const ids = group.jobs.map(idOf);
		const until = stoppedAt;
		if (!hooks.readSubagentTrace) return;
		let stale = false;
		void Promise.all(ids.map(async (id) => [id, await hooks.readSubagentTrace?.(id, until)] as const)).then((read) => {
			if (stale) return;
			evidence = Object.fromEntries(read.filter((item): item is [string, SubagentTraceEvidence] => Boolean(item[1])));
		});
		return () => (stale = true);
	});

	function clock(at: number): string {
		const date = new Date(at);
		const today = date.toDateString() === new Date().toDateString();
		return date.toLocaleString(getLocale(), today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' });
	}

	function causeText(cause: FailureCause): string {
		const provider = providerLabel(cause.provider) || m.subagent_failure_provider();
		switch (cause.kind) {
			case 'cancelled': return m.subagent_failure_cancelled();
			case 'requests': return m.subagent_failure_requests({ count: cause.count ?? 0, max: cause.max ?? 0 });
			case 'denied': return m.subagent_failure_denied({ provider });
			case 'credits': return m.subagent_failure_credits({ provider });
			case 'limit': return cause.resetsAt
				? m.subagent_failure_limit_reset({ provider, when: clock(cause.resetsAt) })
				: m.subagent_failure_limit({ provider });
			case 'retries': return m.subagent_failure_retries({ provider, count: cause.count ?? 0 });
			case 'network': return m.subagent_failure_network({ provider });
			case 'silent': return m.subagent_failure_silent();
			default: return cause.text;
		}
	}

	function stepText(trace: SubagentTraceEvidence): string {
		const target = trace.lastTarget?.split('\n')[0].slice(0, 120);
		return trace.lastIntent ?? [trace.lastTool, target].filter(Boolean).join(' ');
	}

	const stopped = $derived(group.cause.kind === 'cancelled');
</script>

<section class="failure">
	<p class="cause">
		<StatusMark status={stopped ? 'aborted' : 'failed'} />
		<span>
			{#if group.jobs.length > 1}<strong>{m.subagent_failure_many({ count: group.jobs.length })}</strong>{' · '}{/if}{causeText(group.cause)}
		</span>
	</p>
	<ul>
		{#each group.jobs as job (job.jobId)}
			{@const id = idOf(job)}
			{@const trace = evidence[id]}
			<li>
				<div class="who">
					<button type="button" class="link name" onclick={() => hooks.openSubagent(id)}>{id}</button>
					{#if job.durationMs !== undefined}<span class="time">{formatDuration(job.durationMs)}</span>{/if}
				</div>
				{#if trace}
					<p>{trace.lastTool ? m.subagent_failure_last_step({ step: stepText(trace) }) : m.subagent_failure_no_step()}</p>
					{#if trace.files.length}
						<p class="files">
							<span>{m.subagent_failure_files({ count: trace.files.length })}</span>
							{#each trace.files as file (file)}
								<button type="button" class="link" title={file} onclick={() => (hooks.openDiff ?? hooks.openFile)(file)}>{shortPath(file)}</button>
							{/each}
						</p>
					{:else if trace.lastTool}
						<p>{m.subagent_failure_no_files()}</p>
					{/if}
					{#if trace.ranCommands}<p>{m.subagent_failure_commands()}</p>{/if}
				{/if}
			</li>
		{/each}
	</ul>
	<details>
		<summary>{m.subagent_failure_raw()}</summary>
		{#each group.jobs as job (job.jobId)}
			<OutputBlock text={job.envelope?.body || job.envelope?.abortReason || job.raw} label={idOf(job)} />
		{/each}
	</details>
</section>

<style>
	.failure { padding: var(--space-2); font-size: var(--text-trace); color: var(--ink-muted); min-width: 0; }
	.cause { display: flex; gap: var(--space-2); align-items: baseline; margin: 0; color: var(--ink); overflow-wrap: anywhere; }
	.cause strong { font-weight: 550; }
	ul { list-style: none; margin: var(--space-2) 0; padding: 0 0 0 calc(14px + var(--space-2)); display: grid; gap: var(--space-2); }
	li { min-width: 0; }
	li p { margin: 2px 0 0; overflow-wrap: anywhere; }
	.who { display: flex; gap: var(--space-2); align-items: baseline; }
	.time { color: var(--ink-faint); font: var(--text-meta) var(--font-mono); font-variant-numeric: tabular-nums; }
	.files { display: flex; flex-wrap: wrap; column-gap: var(--space-2); }
	.link { background: none; border: 0; padding: 0; font: inherit; color: var(--ink); cursor: pointer; border-radius: var(--radius-sm); overflow-wrap: anywhere; text-align: left; }
	.link:hover { text-decoration: underline; text-underline-offset: 2px; }
	.link:focus-visible, summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
	.name { font-weight: 550; }
	details { padding-left: calc(14px + var(--space-2)); }
	summary { cursor: pointer; width: fit-content; color: var(--ink-faint); font-size: var(--text-meta); }
	summary:hover { color: var(--ink); }
</style>
