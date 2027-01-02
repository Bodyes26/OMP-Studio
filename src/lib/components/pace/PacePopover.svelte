<!--
	Popover del chip «comandi pesanti in attesa» (PERF-034).

	Elenca chi sta aspettando il proprio turno e chi occupa i posti, con
	progetto, comando e tempo trascorso. Ogni riga porta alla chat dell'agente
	o al terminale che ha lanciato il comando; il piè porta al limite, in
	Impostazioni › Prestazioni. Superficie non modale, nel top layer nativo:
	il chip compare solo mentre c'è un'attesa.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { pace, paceProject, paceDuration, type PaceJob } from '#lib/stores/pace.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { IconComment, IconSettings, IconTerminal } from '#lib/icons.ts';

	let {
		open = false,
		anchor = null,
		onClose,
		onOpenJob
	}: {
		open?: boolean;
		anchor?: HTMLElement | null;
		onClose?: () => void;
		onOpenJob?: (job: PaceJob) => void | Promise<void>;
	} = $props();

	let panelEl = $state<HTMLDivElement | null>(null);

	// L'ordine di arrivo è l'ordine della coda; i posti occupati si leggono
	// dall'inizio dell'esecuzione.
	const running = $derived(
		pace.jobs
			.filter((job) => job.startedAt !== null)
			.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || a.id.localeCompare(b.id))
	);
	const waiting = $derived(pace.jobs.filter((job) => job.startedAt === null));

	// Il tempo avanza da solo mentre c'è attività; senza orologio del negozio
	// (prima lettura) si usa quello di sistema.
	const now = $derived(pace.now > 0 ? pace.now : Date.now());

	const limitText = $derived.by(() => {
		if (pace.limit <= 0) return m.pace_limit_label({ value: m.pace_limit_off() });
		const value = pace.mode === 'auto'
			? m.pace_limit_auto({ count: pace.limit })
			: m.pace_limit_fixed({ count: pace.limit });
		return m.pace_limit_label({ value });
	});

	function jobTime(job: PaceJob): string {
		return paceDuration(Math.max(0, now - (job.startedAt ?? job.queuedAt)));
	}

	function jobLabel(job: PaceJob): string {
		const project = paceProject(job);
		const time = jobTime(job);
		const text = job.startedAt === null
			? m.pace_job_waiting({ project, command: job.command, time })
			: m.pace_job_running({ project, command: job.command, time });
		const action = job.ownerKind === 'terminal' ? m.pace_open_terminal() : m.pace_open_chat();
		return `${text} ${action}`;
	}

	function openJob(job: PaceJob): void {
		onClose?.();
		void onOpenJob?.(job);
	}

	function openPerformance(): void {
		onClose?.();
		settingsStore.openSection('backgroundJobs');
	}

	$effect(() => {
		if (!open) return;
		const panel = panelEl;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (!target) return;
			if (panel?.contains(target) || anchor?.contains(target)) return;
			onClose?.();
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			onClose?.();
			anchor?.focus();
		};
		const onFocusOut = (event: FocusEvent) => {
			const next = event.relatedTarget as Node | null;
			if (!next || panel?.contains(next) || anchor?.contains(next)) return;
			onClose?.();
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		document.addEventListener('keydown', onKey);
		panel?.addEventListener('focusout', onFocusOut);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown, true);
			document.removeEventListener('keydown', onKey);
			panel?.removeEventListener('focusout', onFocusOut);
		};
	});
</script>

{#snippet jobRow(job: PaceJob)}
	<button type="button" class="job" aria-label={jobLabel(job)} onclick={() => openJob(job)}>
		<span class="job-head">
			<span class="job-kind" aria-hidden="true">
				{#if job.ownerKind === 'terminal'}
					<IconTerminal size={12} />
				{:else}
					<IconComment size={12} />
				{/if}
			</span>
			<span class="project">{paceProject(job)}</span>
			<span class="time">{jobTime(job)}</span>
		</span>
		<span class="command">{job.command}</span>
	</button>
{/snippet}

{#if open}
	<div
		bind:this={panelEl}
		class="pace-popover"
		popover="manual"
		role="dialog"
		aria-label={m.pace_popover_title()}
		use:anchoredPopover={{ anchor, placement: 'top-start', offset: 8, constrainHeight: true }}
	>
		<div class="head">
			<span class="title">{m.pace_popover_title()}</span>
			<span class="hint">{m.pace_popover_hint()}</span>
		</div>
		<div class="content">
			{#if running.length > 0}
				<section class="group">
					<h3 class="group-title">{m.pace_section_running()}</h3>
					{#each running as job (job.id)}
						{@render jobRow(job)}
					{/each}
				</section>
			{/if}
			{#if waiting.length > 0}
				<section class="group">
					<h3 class="group-title">{m.pace_section_waiting()}</h3>
					{#each waiting as job (job.id)}
						{@render jobRow(job)}
					{/each}
				</section>
			{/if}
		</div>
		<div class="foot">
			<span class="limit">{limitText}</span>
			<button
				type="button"
				class="foot-action"
				aria-label={m.pace_open_performance_aria()}
				onclick={openPerformance}
			>
				<IconSettings size={12} />
				{m.pace_open_performance()}
			</button>
		</div>
	</div>
{/if}

<style>
	.pace-popover {
		width: 380px;
		max-width: calc(100vw - 16px);
		max-height: min(70vh, var(--anchored-space, 70vh));
		overflow: auto;
		margin: 0;
		padding: 0;
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font: 450 var(--text-body, 13px)/1.45 var(--font-ui);
		z-index: var(--z-overlay);
	}

	.head {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 10px 12px 8px;
		border-bottom: 1px solid var(--line);
	}

	.title {
		font-family: var(--font-ui);
		font-size: 16px;
		font-weight: 550;
		line-height: 1.25;
		text-wrap: balance;
	}

	.hint {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.content {
		display: flex;
		flex-direction: column;
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 6px 4px 4px;
	}

	.group + .group {
		border-top: 1px solid var(--line);
	}

	.group-title {
		margin: 0;
		padding: 2px 8px 4px;
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink-faint);
	}

	.job {
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 100%;
		padding: 7px 8px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		color: inherit;
		text-align: left;
		cursor: pointer;
		font: inherit;
		transition: background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.job:hover {
		background: var(--bg-hover);
		border-color: var(--line);
	}

	.job:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.job-head {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.job-kind {
		display: inline-flex;
		flex: none;
		color: var(--ink-faint);
	}

	.project {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 500;
	}

	.time {
		margin-left: auto;
		flex: none;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		color: var(--ink-muted);
	}

	.command {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		overflow-wrap: anywhere;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		line-height: 1.4;
		color: var(--ink-muted);
	}

	.foot {
		position: sticky;
		bottom: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 8px 6px 12px;
		border-top: 1px solid var(--line);
		background: var(--bg-overlay);
	}

	.limit {
		min-width: 0;
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		color: var(--ink-muted);
	}

	.foot-action {
		margin-left: auto;
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 6px 8px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font: 500 var(--text-caption)/1.2 var(--font-ui);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.foot-action:hover {
		background: var(--bg-hover);
		border-color: var(--line);
		color: var(--ink);
	}

	.foot-action:focus-visible {
		box-shadow: var(--focus-wash);
	}
</style>
