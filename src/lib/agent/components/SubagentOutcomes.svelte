<!--
  Fine o arresto dei subagenti in chat (VSUB-021): una riga per esito, con la
  grammatica della riga di creazione. Il dettaglio sta solo nel riquadro.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { IconChevronRight } from '#lib/icons.ts';
	import FleetSign from '#lib/ui/FleetSign.svelte';
	import type { JobResult } from '../notices';
	import { subagentOf } from '../subagentDetail';
	import { groupFailures, isStoppedSubagent } from '../subagentFailure';
	import { failureText } from '../subagentFailureText';
	import { formatDuration } from '../tools/types';
	import { agentUiHooks } from '../ui-context';

	const MAX_NAMES = 3;

	let { jobs }: { jobs: readonly JobResult[] } = $props();

	const hooks = agentUiHooks();
	const idsOf = (list: readonly JobResult[]) => list.map(subagentOf).filter((id): id is string => Boolean(id));

	const rows = $derived.by(() => {
		const out = groupFailures(jobs).map((group) => ({
			key: group.key,
			status: group.cause.kind === 'cancelled' ? ('aborted' as const) : ('failed' as const),
			held: group.cause.kind === 'held',
			ids: idsOf(group.jobs),
			// «Fermato su richiesta» e' gia' tutta la notizia.
			cause: group.cause.kind === 'cancelled' ? '' : failureText(group.cause),
			duration: group.jobs.length === 1 ? group.jobs[0].durationMs : undefined
		}));
		const finished = jobs.filter((job) => !isStoppedSubagent(job));
		if (finished.length === 0) return out;
		return [...out, {
			key: 'finished',
			status: 'completed' as const,
			held: false,
			ids: idsOf(finished),
			cause: '',
			duration: finished.length === 1 ? finished[0].durationMs : undefined
		}];
	});

	function namesOf(ids: string[]): string {
		if (ids.length > MAX_NAMES + 1) {
			return m.subagent_peek_names_more({ names: ids.slice(0, MAX_NAMES).join(', '), count: ids.length - MAX_NAMES });
		}
		return new Intl.ListFormat(i18n.locale, { type: 'conjunction' }).format(ids);
	}

	function verb(status: string, held: boolean, count: number): string {
		if (held) return count === 1 ? m.subagent_peek_held_one() : m.subagent_peek_held_many();
		if (status === 'completed') return count === 1 ? m.subagent_peek_finished_one() : m.subagent_peek_finished_many();
		if (status === 'aborted') return count === 1 ? m.subagent_peek_cancelled_one() : m.subagent_peek_cancelled_many();
		return count === 1 ? m.subagent_peek_halted_one() : m.subagent_peek_halted_many();
	}
</script>

<div class="outcomes">
	{#each rows as row (row.key)}
		<button type="button" class="outcome" onclick={() => (hooks.openSubagents ? hooks.openSubagents(row.ids) : hooks.openSubagent(row.ids[0]))}>
			<span class="signs" aria-hidden="true">{#each row.ids as id (id)}<FleetSign status={row.status} />{/each}</span>
			<span class="text" title={row.cause || undefined}><strong>{namesOf(row.ids)}</strong>{' '}{verb(row.status, row.held, row.ids.length)}{#if row.cause}{' · '}<span class:cause={row.status === 'failed'}>{row.cause}</span>{/if}</span>
			{#if row.duration !== undefined}<span class="time">{formatDuration(row.duration)}</span>{/if}
			<span class="chevron" aria-hidden="true"><IconChevronRight /></span>
		</button>
	{/each}
</div>

<style>
	.outcomes { display: grid; }
	.outcome { display: flex; align-items: center; gap: var(--space-2); width: 100%; min-width: 0; padding: var(--space-1) 0; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-trace); text-align: left; cursor: pointer; }
	.outcome:hover { color: var(--ink); }
	.outcome:focus-visible { outline: 0; box-shadow: var(--focus-wash); }
	.signs { display: flex; flex-wrap: wrap; gap: 3px; flex: 0 1 auto; }
	.text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	strong { font-weight: 600; color: var(--ink); }
	.cause { color: var(--danger); }
	.time { flex: none; color: var(--ink-faint); font-family: var(--font-mono); font-size: var(--text-meta); font-variant-numeric: tabular-nums; }
	.chevron { --icon-size: 13px; display: inline-flex; flex: none; }
</style>
