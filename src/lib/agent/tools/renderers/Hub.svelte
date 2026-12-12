<!--
  Renderer per il tool `hub`.

  Nel corpo espanso mostra le righe dei singoli job con StatusMark condiviso (Outcome-Only Color Rule),
  modello e durata tabulari, la tabella KeyValue degli argomenti e l'output testuale in OutputBlock.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { agentUiHooks } from '../../ui-context';
	import KeyValue from '../parts/KeyValue.svelte';
	import OutputBlock from '../parts/OutputBlock.svelte';
	import StatusMark, { type StatusMarkType } from '#lib/ui/StatusMark.svelte';
	import {
		asRecord,
		formatDuration,
		num,
		recordList,
		resultText,
		str,
		strList,
		type ToolRenderProps
	} from '../types';

	let { args, result }: ToolRenderProps = $props();

	const hooks = agentUiHooks();
	const details = $derived(asRecord(result?.details));
	const op = $derived(str(details?.op) ?? str(args.op) ?? 'hub');
	const jobs = $derived(recordList(details?.jobs));
	const text = $derived(resultText(result));

	const to = $derived(str(args.to) ?? str(details?.to));
	const from = $derived(str(args.from) ?? str(details?.from));
	const message = $derived(str(args.message));
	const name = $derived(str(args.name));
	const ids = $derived(strList(args.ids));
	const stdinText = $derived(str(args.text));
	const signal = $derived(str(args.signal));
	const keys = $derived(strList(args.keys));

	function toStatusMarkStatus(status?: string): StatusMarkType {
		switch (status?.toLowerCase()) {
			case 'completed':
			case 'success':
			case 'done':
				return 'completed';
			case 'failed':
			case 'error':
				return 'failed';
			case 'running':
			case 'in_progress':
				return 'running';
			case 'blocked':
				return 'blocked';
			case 'aborted':
			case 'cancelled':
			case 'abandoned':
				return 'aborted';
			default:
				return 'pending';
		}
	}

	const argsRows = $derived.by(() => {
		const rows: { key: string; value: string }[] = [];
		if (op) rows.push({ key: m.l10n_tools_label_operation(), value: op });
		if (name) rows.push({ key: m.l10n_tools_label_name(), value: name });
		if (to) rows.push({ key: m.l10n_tools_label_to(), value: to });
		if (from) rows.push({ key: m.l10n_tools_label_from(), value: from });
		if (message) rows.push({ key: m.l10n_tools_label_message(), value: message });
		if (ids.length > 0) rows.push({ key: m.l10n_tools_label_id(), value: ids.join(', ') });
		if (signal) rows.push({ key: m.l10n_tools_label_signal(), value: signal });
		if (keys.length > 0) rows.push({ key: m.l10n_tools_label_keys(), value: keys.join(', ') });
		if (stdinText) rows.push({ key: m.l10n_tools_label_stdin(), value: stdinText });
		return rows;
	});
</script>

<div class="hub-body">
	{#if jobs.length > 0}
		<div class="jobs-list">
			{#each jobs as job, index (index)}
				{@const jobId = str(job.id) ?? str(job.jobId) ?? `job-${index}`}
				{@const jobType = str(job.type) ?? 'task'}
				{@const explicitAgentId = str(job.agentId) ?? str(job.agentUrlId)}
				{@const agentId =
					explicitAgentId ?? (jobType === 'task' ? str(job.id) ?? str(job.jobId) : undefined)}
				{@const jobStatus = str(job.status) ?? str(job.state) ?? 'pending'}
				{@const model = str(job.resolvedModel)}
				{@const dur = formatDuration(num(job.durationMs))}
				{@const jobResText = str(job.resultText) ?? str(job.errorText)}

				<div class="job-card">
					<div class="job-header">
						<span class="glyph"><StatusMark status={toStatusMarkStatus(jobStatus)} /></span>
						{#if agentId}
							<button
								type="button"
								class="job-id-btn"
								onclick={() => hooks.openSubagent(agentId)}
							>
								{agentId}
							</button>
							{#if jobId !== agentId}
								<span class="job-id-sub">({jobId})</span>
							{/if}
						{:else}
							<span class="job-id">{jobId}</span>
						{/if}
						<span class="job-type">{jobType}</span>
						{#if model}
							<span class="job-model">[{model}]</span>
						{/if}
						{#if dur}
							<span class="job-duration">{dur}</span>
						{/if}
					</div>
					{#if jobResText}
						<div class="job-output">
							<OutputBlock text={jobResText} label={m.l10n_tools_label_result_named({ name: jobId })} maxLines={8} />
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{/if}

	{#if argsRows.length > 0}
		<KeyValue rows={argsRows} />
	{/if}

	{#if text}
		<OutputBlock {text} label={m.l10n_tools_label_hub_result()} />
	{/if}
</div>

<style>
	.hub-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.jobs-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.job-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2);
		border-left: 2px solid var(--line);
	}

	.job-header {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-sm);
	}

	.glyph {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}

	.job-id {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink);
		font-variant-numeric: tabular-nums;
	}

	.job-id-btn {
		background: none;
		border: none;
		padding: 0;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		text-decoration: underline;
		text-decoration-color: var(--line);
		text-underline-offset: 2px;
		transition: color var(--dur-fast) var(--ease-out);
	}

	.job-id-btn:hover {
		color: var(--accent, var(--ink));
		text-decoration-color: currentColor;
	}

	.job-id-sub {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}
	.job-type {
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.job-model {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.job-duration {
		margin-left: auto;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.job-output {
		padding-left: var(--space-3);
	}
</style>
