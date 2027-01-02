<!--
  Lavoro parallelo avviato con `/tan` (VSUB-029): una riga con lo stato dal vivo
  e il suo «Ferma», perche' lo Stop della chat non lo tocca. La fine e' la riga
  di `SubagentOutcomes`.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconStop } from '#lib/icons.ts';
	import FleetSign, { type FleetState } from '#lib/ui/FleetSign.svelte';
	import type { AgentSession, ParallelWorkEntry } from '../session.svelte';
	import { outcomeStatus, type SubagentOutcome } from '../subagentTrace';
	import { agentUiHooks } from '../ui-context';

	let { entry, session, outcomes, readOnly = false }: {
		entry: ParallelWorkEntry;
		session: AgentSession;
		outcomes: ReadonlyMap<string, SubagentOutcome>;
		readOnly?: boolean;
	} = $props();

	const hooks = agentUiHooks();
	let stopping = $state(false);
	// Senza notizie ne' esito il lavoro e' finito con il processo che lo eseguiva.
	const status = $derived<FleetState>(
		session.subagents.find((sub) => sub.id === entry.agentId)?.status
			?? outcomeStatus(outcomes.get(entry.agentId)?.job)
			?? 'aborted'
	);
	const live = $derived(status === 'running' || status === 'pending');

	async function stop() {
		stopping = true;
		try {
			await session.cancelSubagent(entry.agentId);
		} finally {
			stopping = false;
		}
	}
</script>

<div class="parallel">
	<button type="button" class="open" onclick={() => (hooks.openSubagents ? hooks.openSubagents([entry.agentId]) : hooks.openSubagent(entry.agentId))}>
		<FleetSign {status} />
		<span class="text" title={entry.work}><strong>{entry.agentId}</strong>{' '}{live ? m.tan_working() : m.tan_label()}{' · '}{entry.work}</span>
	</button>
	{#if live && !readOnly}
		<button type="button" class="ui-button ui-button-secondary stop" disabled={stopping} aria-label={m.tan_stop_aria({ name: entry.agentId })} onclick={() => void stop()}>
			<IconStop aria-hidden="true" />{m.subagent_peek_stop()}
		</button>
	{/if}
</div>

<style>
	.parallel { display: flex; align-items: center; gap: var(--space-2); min-width: 0; min-height: 28px; }
	.open { display: flex; align-items: center; gap: var(--space-2); flex: 1 1 auto; min-width: 0; padding: var(--space-1) 0; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-trace); text-align: left; cursor: pointer; }
	.open:hover { color: var(--ink); }
	.open:focus-visible { outline: 0; box-shadow: var(--focus-wash); }
	.text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	strong { font-weight: 600; color: var(--ink); }
	.stop { --icon-size: 12px; flex: none; gap: 5px; padding: 3px 9px; font-size: var(--text-sm); color: var(--ink-muted); }
</style>
