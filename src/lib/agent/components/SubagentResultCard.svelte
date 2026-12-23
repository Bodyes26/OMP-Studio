<script lang="ts">
	import { flip } from 'svelte/animate';
	import { m } from '#lib/paraglide/messages.js';
	// Tessera per i risultati dei job eseguiti in background (task, bash, eval).
	// Permette di leggere lo stato, la durata e il sommario di ogni operazione
	// asincrona tramite il primitivo unificato TaskRow.
	import { agentUiHooks } from '../ui-context';
	import type { SubagentResultEntry } from '../session.svelte';
	import type { JobResult } from '../notices';
	import { motionReduced } from '../motionState.svelte';
	import { formatDuration } from '../tools/types';
	import OutputBlock from '../tools/parts/OutputBlock.svelte';
	import TaskRow from './TaskRow.svelte';
	import SubagentFailure from './SubagentFailure.svelte';
	import { groupFailures, isStoppedSubagent } from '../subagentFailure';
	import {
		asyncJobToTaskRow,
		type AsyncJobData,
		type TaskRowModel
	} from '../taskRow';
	import { IconFile, IconTerminal } from '#lib/icons.ts';

	let { entry }: { entry: SubagentResultEntry } = $props();

	const hooks = agentUiHooks();
	const failures = $derived(groupFailures(entry.jobs));
	const jobs = $derived(entry.jobs.filter((job) => !isStoppedSubagent(job)));

	function resolveStatusKind(
		job: JobResult
	): 'completed' | 'failed' | 'aborted' | 'running' | 'pending' {
		if (
			job.statusKind === 'completed' ||
			job.statusKind === 'failed' ||
			job.statusKind === 'aborted' ||
			job.statusKind === 'running'
		) {
			return job.statusKind;
		}
		if (job.status === 'completed') return 'completed';
		if (job.status === 'failed') return 'failed';
		if (job.status === 'cancelled') return 'aborted';
		if (job.status === 'running') return 'running';
		if (job.envelope?.statusKind) {
			const sk = job.envelope.statusKind;
			if (sk === 'completed' || sk === 'failed' || sk === 'aborted') return sk;
		}
		const statusText = job.envelope?.status?.toLowerCase() ?? '';
		if (statusText.includes('fail')) return 'failed';
		if (statusText.includes('abort') || statusText.includes('cancel')) return 'aborted';
		if (statusText.includes('running')) return 'running';
		if (statusText.includes('complete')) return 'completed';
		return 'completed';
	}

	function parseEnvelopeDuration(text: string): number | undefined {
		const token = /(\d+(?:[.,]\d+)?)\s*(ms|s|m|h)/gi;
		let total = 0;
		let matched = false;
		let match: RegExpExecArray | null;
		while ((match = token.exec(text))) {
			matched = true;
			const value = Number.parseFloat(match[1].replace(',', '.'));
			const unit = match[2].toLowerCase();
			const factor = unit === 'ms' ? 1 : unit === 's' ? 1000 : unit === 'm' ? 60_000 : 3_600_000;
			total += value * factor;
		}
		return matched ? total : undefined;
	}

	function resolveDuration(job: JobResult): string | undefined {
		if (job.durationMs !== undefined) {
			return formatDuration(job.durationMs);
		}
		if (job.envelope?.duration) {
			const ms = parseEnvelopeDuration(job.envelope.duration);
			return ms !== undefined ? formatDuration(ms) : job.envelope.duration;
		}
		return undefined;
	}

	function resolveMetaSize(lines?: number, size?: string): string | undefined {
		if (lines !== undefined && size) {
			return `${m.chat_lines_count({ count: lines })} · ${size}`;
		}
		if (lines !== undefined) {
			return m.chat_lines_count({ count: lines });
		}
		if (size) {
			return size;
		}
		return undefined;
	}

	function resolveSummary(job: JobResult): string {
		if (job.envelope?.summaryLine) {
			return job.envelope.summaryLine;
		}
		if (job.raw) {
			const firstLine = job.raw.trim().split('\n')[0];
			if (firstLine) return firstLine;
		}
		return job.label ?? '';
	}

	function formatBody(rawText: string | undefined): string {
		if (!rawText) return '';
		const trimmed = rawText.trim();
		if (
			(trimmed.startsWith('{') && trimmed.endsWith('}')) ||
			(trimmed.startsWith('[') && trimmed.endsWith(']'))
		) {
			try {
				const parsed = JSON.parse(trimmed);
				return JSON.stringify(parsed, null, 2);
			} catch {
				return rawText;
			}
		}
		return rawText;
	}

	function buildTaskRowModel(job: JobResult, idx: number): TaskRowModel {
		const subagentId =
			job.agentId ??
			job.envelope?.id ??
			(job.jobType === 'task' && job.jobId && job.jobId !== 'unknown' ? job.jobId : undefined);
		const key = job.jobId || subagentId || String(idx);
		const jobName = subagentId || job.jobId || `job-${idx + 1}`;
		const statusKind = resolveStatusKind(job);
		const duration = resolveDuration(job);
		const summary = resolveSummary(job);
		const bodyContent = job.envelope?.body || job.raw;
		const metaSize = resolveMetaSize(job.envelope?.lines, job.envelope?.size);

		const asyncData: AsyncJobData = {
			id: key,
			name: jobName,
			status: statusKind,
			summary,
			durationMs: job.durationMs
		};

		const base = asyncJobToTaskRow(asyncData, idx);

		// Controlla se esistono dettagli da mostrare nella disclosure
		const hasDetails = Boolean(
			bodyContent ||
				job.envelope?.mergeSummary ||
				job.jobType === 'task' ||
				job.jobType === 'bash' ||
				Boolean(subagentId) ||
				metaSize
		);

		const distinctJobId =
			job.jobId && job.jobId !== 'unknown' && subagentId && job.jobId !== subagentId
				? job.jobId
				: undefined;
		const subtitle = job.envelope?.agent
			? distinctJobId
				? `[${job.envelope.agent}] · ${distinctJobId}`
				: `[${job.envelope.agent}]`
			: distinctJobId
				? `job ${distinctJobId}`
				: undefined;

		return {
			...base,
			key,
			label: jobName,
			subtitle,
			ringNumber: idx + 1,
			metric: duration,
			expandable: hasDetails,
			details: {
				...base.details,
				description: summary || undefined,
				durationMs: job.durationMs
			}
		};
	}
</script>

<div class="subagent-result-card">
	{#if jobs.length > 1}
		<div class="group-header">
			<span class="group-title tabular-nums"
				>{m.l10n_agentcmp_background_results_many({ count: jobs.length })}</span
			>
		</div>
	{/if}

	{#each failures as group (group.key)}
		<SubagentFailure {group} stoppedAt={entry.at} />
	{/each}

	{#if jobs.length > 0}
	<div class="jobs-list" role="list">
		{#each jobs as job, idx (job.jobId || job.agentId || job.envelope?.id || idx)}
			{@const model = buildTaskRowModel(job, idx)}
			{@const subagentId =
				job.agentId ??
				job.envelope?.id ??
				(job.jobType === 'task' && job.jobId && job.jobId !== 'unknown' ? job.jobId : undefined)}
			{@const bodyContent = job.envelope?.body || job.raw}
			{@const metaSize = resolveMetaSize(job.envelope?.lines, job.envelope?.size)}
			<div
				animate:flip={{ duration: motionReduced() ? 0 : 200 }}
				class="job-item"
				role="listitem"
				style="--stagger-delay: {idx * 30}ms"
			>
				<TaskRow {model}>
					{#if metaSize}
						<div class="meta-row size">
							<span class="meta-label">{m.l10n_agentcmp_meta_size()}</span>
							<span class="meta-value">{metaSize}</span>
						</div>
					{/if}

					{#if job.envelope?.mergeSummary}
						<div class="meta-row merge">
							<span class="meta-label">{m.subagent_result_merge()}</span>
							<span class="meta-value">{job.envelope.mergeSummary}</span>
						</div>
					{/if}

					{#if subagentId || job.jobType === 'bash'}
						<div class="job-actions">
							{#if subagentId}
								<button
									type="button"
									class="action-btn"
									onclick={() => hooks.openSubagent(subagentId)}
								>
									<IconFile aria-hidden="true" />
									<span>{m.ui_subagentresultcard_apri_transcript_e1cb()}</span>
								</button>
							{:else if job.jobType === 'bash'}
								<button
									type="button"
									class="action-btn terminal-btn"
									onclick={() => hooks.switchToTerminal()}
								>
									<IconTerminal aria-hidden="true" />
									<span>{m.project_popover_open_terminal()}</span>
								</button>
							{/if}
						</div>
					{/if}

					{#if bodyContent}
						<div class="job-output">
							<OutputBlock text={formatBody(bodyContent)} label={m.l10n_agentcmp_output_result()} />
						</div>
					{/if}
				</TaskRow>
			</div>
		{/each}
	</div>
	{/if}
</div>

<style>
	.subagent-result-card {
		width: 100%;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.group-header {
		padding: var(--space-1) var(--space-2);
		font-size: var(--text-xs);
		color: var(--ink-faint);
		font-weight: 500;
	}

	.group-title {
		letter-spacing: 0.02em;
	}

	.jobs-list {
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.job-item {
		animation: job-stagger var(--dur-row) var(--ease-reveal) var(--stagger-delay, 0ms) both;
	}

	.job-item + .job-item {
		border-top: 1px solid var(--line);
	}

	@keyframes job-stagger {
		from {
			opacity: 0;
			transform: translateY(2px);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.job-item {
			animation: none;
		}
	}

	:root[data-animations="false"] .job-item {
		animation: none;
	}

	.meta-row {
		display: flex;
		gap: var(--space-2);
		font-size: var(--text-meta);
		margin-top: var(--space-1);
		padding: 0;
	}

	.meta-row.size {
		color: var(--ink-faint);
	}

	/* Gli esiti di riga sono testo meta, senza riquadro ne' sfondo. */
	.meta-row.merge {
		color: var(--ink-muted);
	}

	.meta-label {
		font-weight: 500;
		flex-shrink: 0;
	}

	.meta-value {
		overflow-wrap: anywhere;
	}

	.job-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.action-btn {
		--icon-size: 13px;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		padding: 3px var(--space-2);
		font-size: var(--text-xs);
		font-family: inherit;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink-muted);
		cursor: pointer;
		line-height: 1.2;
		transition:
			background var(--dur-fast),
			color var(--dur-fast);
	}

	.action-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.terminal-btn:hover {
		color: var(--brand-ink);
		border-color: color-mix(in oklch, var(--brand) 28%, transparent);
	}

	.job-output {
		margin-top: var(--space-2);
	}
</style>
