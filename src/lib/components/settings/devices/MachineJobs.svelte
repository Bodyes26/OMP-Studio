<!-- «Esegui su macchina» (R-MI-36, R-MI-37): comandi nei due versi e log. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { remoteJobs, jobActive, type RemoteJob } from '#lib/backend/remoteJobs.svelte.ts';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import type { LinkedMachine } from '#lib/backend/link.svelte.ts';
	import Fold from './Fold.svelte';

	const TAIL = 40;

	let { peer }: { peer: LinkedMachine } = $props();

	const jobs = $derived(remoteJobs.forMachine(peer.id));
	const active = $derived(jobs.filter(jobActive).length);
	let chosen = $state<boolean | null>(null);
	let openId = $state<string | null>(null);
	let log = $state('');
	let wholeLog = $state(false);
	let error = $state('');
	/** Di norma solo le ultime righe: la pagina ha una barra di scorrimento sola. */
	const lines = $derived(log.split('\n'));
	const shownLog = $derived(wholeLog || lines.length <= TAIL ? log : lines.slice(-TAIL).join('\n'));

	$effect(() => { remoteJobs.start(); });

	// Log in diretta del job aperto (R-MI-37), seguito finche' il job e' vivo.
	$effect(() => {
		const id = openId;
		if (!id) return;
		let offset = 0;
		let stopped = false;
		log = '';
		wholeLog = false;
		error = '';
		const tick = async () => {
			try {
				const page = await remoteJobs.log(id, offset);
				if (stopped) return;
				error = '';
				if (page.logStart > offset) log = '';
				log = (log + page.log).slice(-200_000);
				offset = page.next;
			} catch (reason) {
				if (stopped) return;
				error = reason instanceof Error ? reason.message : String(reason);
			}
			const job = remoteJobs.jobs.find((candidate) => candidate.id === id);
			if (!stopped && job && jobActive(job)) timer = window.setTimeout(tick, 1000);
		};
		let timer = window.setTimeout(tick, 0);
		return () => { stopped = true; window.clearTimeout(timer); };
	});

	function stateLabel(job: RemoteJob): string {
		switch (job.state) {
			case 'queued': return m.instances_jobs_queued();
			case 'preparing': return m.instances_jobs_preparing();
			case 'running': return m.instances_jobs_running();
			case 'exited': return m.instances_jobs_exited({ code: job.code });
			case 'failed': return m.instances_jobs_failed({ error: job.error });
			case 'cancelled': return m.instances_jobs_cancelled();
		}
	}

	async function cancel(job: RemoteJob): Promise<void> {
		error = '';
		try { await remoteJobs.cancel(job.id); }
		catch (reason) { error = reason instanceof Error ? reason.message : String(reason); }
	}
</script>

{#if jobs.length > 0}
	<Fold
		title={m.stg_devices_jobs_title({ name: peer.name })}
		meta={active ? m.stg_devices_jobs_active({ count: active }) : undefined}
		bind:open={() => chosen ?? active > 0, (value) => { chosen = value; }}
	>
		<ul>
			{#each jobs as job (job.id)}
				<li>
					<div class="row">
						<button type="button" class="ui-button ui-button-ghost" aria-expanded={openId === job.id} onclick={() => { openId = openId === job.id ? null : job.id; }}>
							<code>{job.command}</code>
						</button>
						<span class="meta">
							{job.direction === 'incoming' ? m.instances_jobs_incoming({ name: peer.name }) : m.instances_jobs_outgoing({ name: peer.name })}
							· {job.project} · {i18n.formatDate(job.startedAt, { timeStyle: 'short' })}
						</span>
						<span class:failed={job.state === 'failed' || (job.state === 'exited' && job.code !== 0)}>{stateLabel(job)}</span>
						{#if jobActive(job)}
							<button type="button" class="ui-button ui-button-secondary" onclick={() => void cancel(job)}>{m.instances_jobs_cancel()}</button>
						{/if}
					</div>
					{#if openId === job.id}
						<pre aria-live="polite">{shownLog}</pre>
						{#if lines.length > TAIL}
							<div><button type="button" class="ui-button ui-button-ghost" onclick={() => (wholeLog = !wholeLog)}>{wholeLog ? m.stg_devices_log_less() : m.stg_devices_log_all()}</button></div>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
		{#if error}<p class="dv-error" role="alert">{error}</p>{/if}
	</Fold>
{/if}

<style>
	ul { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
	li { display: flex; flex-direction: column; gap: 6px; }
	.row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: var(--text-label); color: var(--ink-muted); }
	code { font-family: var(--font-mono); font-size: var(--text-caption); color: var(--ink); }
	.meta { color: var(--ink-faint); }
	.failed { color: var(--danger); }
	pre { margin: 0; padding: 8px; border-radius: var(--radius-md); background: var(--bg-sunken); font-family: var(--font-mono); font-size: var(--text-caption); line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
