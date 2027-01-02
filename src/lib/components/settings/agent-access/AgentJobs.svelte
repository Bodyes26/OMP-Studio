<!-- Lavori affidati dagli agenti (R-AGA-35): si apre la conversazione, o resta la ricevuta. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { agentAccessStore } from '#lib/agentAccess/store.svelte.ts';
	import { agentControl, type AgentJobRecord } from '#lib/agentAccess/control.svelte.ts';
	import type { JobStatus } from '#lib/agentAccess/protocol.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { IconCheck, IconCircleAlert, IconClose, IconComment, IconLoader, IconStop, IconTasks } from '#lib/icons.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';

	const MAX_JOBS = 30;

	const states: Record<JobStatus, { icon: typeof IconCheck; tone: string; label: () => string }> = {
		queued: { icon: IconTasks, tone: '', label: m.agent_access_job_queued },
		starting: { icon: IconLoader, tone: 'run', label: m.agent_access_job_starting },
		running: { icon: IconLoader, tone: 'run', label: m.agent_access_job_running },
		waiting: { icon: IconComment, tone: 'wait', label: m.agent_access_job_waiting },
		completed: { icon: IconCheck, tone: 'ok', label: m.agent_access_job_completed },
		failed: { icon: IconClose, tone: 'bad', label: m.agent_access_job_failed },
		interrupted: { icon: IconStop, tone: '', label: m.agent_access_job_interrupted },
		cancelled: { icon: IconStop, tone: '', label: m.agent_access_job_cancelled },
		unknown: { icon: IconCircleAlert, tone: '', label: m.agent_access_job_unknown }
	};

	/** Ricevuta aperta: la conversazione di quel lavoro non e' piu' in Studio. */
	let receipt = $state<string | null>(null);

	async function openJob(job: AgentJobRecord): Promise<void> {
		if (receipt === job.jobId) receipt = null;
		else if (await agentAccessStore.openJob(job)) settingsStore.open = false;
		else receipt = job.jobId;
	}
</script>

<SettingsBlock title={m.stg_agents_jobs()}>
	{#if agentAccessStore.jobs.length === 0}
		<p class="empty">{m.stg_agents_jobs_empty()}</p>
	{:else}
		<ul>
			{#each agentAccessStore.jobs.slice(0, MAX_JOBS) as job (job.jobId)}
				{@const state = states[job.status]}
				{@const leader = agentControl.controllerOf(job.sessionId)}
				<li>
					<span class="icon {state.tone}"><state.icon class={state.tone === 'run' ? 'dv-spin' : undefined} /></span>
					<span class="copy">
						<strong>{job.title || job.projectName}</strong>
						<small>{job.projectName} · {job.clientName} · {i18n.formatDate(job.createdAt, { dateStyle: 'short', timeStyle: 'short' })}</small>
					</span>
					<span class="state">
						{state.label()}
						{#if leader}<small>{m.stg_agents_job_leads({ client: leader.clientName })}</small>
						{:else if agentControl.entry(job.sessionId)}<small>{m.stg_agents_job_you()}</small>{/if}
					</span>
					{#if job.sessionId}
						<button type="button" class="ui-button ui-button-secondary" aria-expanded={receipt === job.jobId ? true : undefined} onclick={() => void openJob(job)}>
							{receipt === job.jobId ? m.stg_agents_job_close() : m.agent_access_job_open()}
						</button>
					{/if}
					{#if receipt === job.jobId}
						<p role="status">{job.summary || m.agent_access_job_no_summary()}<small>{m.stg_agents_job_chat_closed()}</small></p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</SettingsBlock>

<style>
	ul { margin: 0; padding: 0; list-style: none; }
	li { display: flex; flex-wrap: wrap; align-items: center; gap: 13px; padding: 10px 0; border-bottom: 1px solid var(--line); }
	.icon { display: inline-flex; color: var(--ink-muted); }
	.icon.ok { color: var(--success); }
	.icon.bad { color: var(--danger); }
	.icon.wait { color: var(--warn); }
	.icon.run { color: var(--brand-ink); }
	.copy { flex: 1; min-width: 180px; }
	strong, small { display: block; overflow-wrap: anywhere; }
	strong { font-size: var(--text-label); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
	.state { text-align: right; font-size: var(--text-label); }
	p { flex-basis: 100%; margin: 0; font-size: var(--text-label); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
	.empty { color: var(--ink-muted); padding-top: 10px; }
</style>
