<script lang="ts">
	/**
	 * Monitoraggio GitHub Actions per progetto e workflow (RAM-025).
	 *
	 * Mostra solo esecuzioni nel cloud GitHub: lo stato locale dell'installer
	 * non viene dedotto né mescolato agli esiti della CI. Un run in corso o
	 * senza conclusione non diventa mai successo o errore. Il dettaglio legge
	 * job e step reali dal backend e apre run, job e commit su GitHub.
	 */
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import {
		actionCommitShort,
		actionOutcome,
		commitUrlForRun,
		knownWorkflowNames,
		type ActionOutcome
	} from '#lib/stores/githubActions.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import {
		IconChevronDown,
		IconCloud,
		IconExternalLink,
		IconRefresh,
		IconSettings
	} from '#lib/icons.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';

	let {
		projectPath,
		branch
	}: {
		projectPath: string;
		branch: string | null | undefined;
	} = $props();

	let expanded = $state(false);
	let prefsOpen = $state(false);
	let selectedRunId = $state<number | null>(null);
	let expandedJobId = $state<number | null>(null);

	const branchFilter = $derived(branch || undefined);
	const runs = $derived(githubStore.actionsFor(projectPath, branchFilter));
	const loading = $derived(githubStore.isLoadingActions(projectPath, branchFilter));
	const error = $derived(githubStore.actionsErrorFor(projectPath, branchFilter));
	const projectPrefs = $derived(githubStore.actionProjectPrefs(projectPath));
	const projectEnabled = $derived(projectPrefs.enabled);
	const repoSlug = $derived(githubStore.repoSlugFor(projectPath));
	const workflows = $derived(githubStore.workflowsFor(projectPath));
	const workflowNames = $derived(knownWorkflowNames(workflows, runs));
	const isGithubRepo = $derived(Boolean(repoSlug) || runs.length > 0 || workflows.length > 0);
	const workflowsLoading = $derived(githubStore.isLoadingActionWorkflows(projectPath));
	const workflowsError = $derived(githubStore.actionWorkflowsErrorFor(projectPath));
	const latestRun = $derived(runs[0] ?? null);
	const activeRun = $derived(runs.find((run) => run.id === selectedRunId) ?? latestRun);
	const activeJobs = $derived(activeRun ? (githubStore.jobsFor(projectPath, activeRun.id) ?? []) : []);
	const jobsLoading = $derived(
		activeRun ? githubStore.isLoadingActionJobs(projectPath, activeRun.id) : false
	);
	const jobsError = $derived(
		activeRun ? githubStore.actionJobsErrorFor(projectPath, activeRun.id) : null
	);

	type MarkStatus = 'pending' | 'running' | 'completed' | 'failed' | 'aborted';

	function outcomeLabel(outcome: ActionOutcome): string {
		switch (outcome) {
			case 'success':
				return m.github_actions_monitor_status_success();
			case 'failure':
				return m.github_actions_monitor_status_failure();
			case 'cancelled':
				return m.github_actions_monitor_status_cancelled();
			case 'skipped':
				return m.github_actions_monitor_status_skipped();
			case 'neutral':
				return m.github_actions_monitor_status_neutral();
			case 'running':
				return m.github_actions_monitor_status_running();
			case 'queued':
				return m.github_actions_monitor_status_queued();
			case 'pending':
				return m.github_actions_monitor_status_pending();
			default:
				return m.github_actions_monitor_status_unknown();
		}
	}

	function markStatus(outcome: ActionOutcome): MarkStatus {
		if (outcome === 'success') return 'completed';
		if (outcome === 'failure') return 'failed';
		if (outcome === 'running') return 'running';
		if (outcome === 'cancelled' || outcome === 'skipped' || outcome === 'neutral') return 'aborted';
		return 'pending';
	}

	function formatTime(iso: string): string {
		const ms = Date.parse(iso);
		if (!Number.isFinite(ms)) return iso || '—';
		return i18n.formatDate(ms, {
			day: '2-digit',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function openRun(url: string) {
		if (url) void openExternalUrl(url);
	}

	function openCommit(url: string, sha: string) {
		const commitUrl = commitUrlForRun(url, sha);
		void openExternalUrl(commitUrl ?? url);
	}

	async function refresh() {
		await githubStore.loadActionsStatus(projectPath, branchFilter, { force: true });
		if (prefsOpen) await githubStore.loadActionWorkflows(projectPath, { force: true });
		if (expanded && activeRun) {
			await githubStore.loadActionJobs(projectPath, activeRun.id, { force: true });
		}
	}

	$effect(() => {
		const path = projectPath;
		const filter = branchFilter;
		if (!projectEnabled) return;
		untrack(() => {
			void githubStore.loadActionsStatus(path, filter);
		});
	});

	$effect(() => {
		if (!prefsOpen || !projectEnabled) return;
		untrack(() => {
			void githubStore.loadActionWorkflows(projectPath);
		});
	});

	$effect(() => {
		if (!projectEnabled) return;
		const path = projectPath;
		const filter = branchFilter;
		const timer = window.setInterval(() => {
			if (typeof document === 'undefined' || document.visibilityState === 'visible') {
				void githubStore.loadActionsStatus(path, filter);
			}
		}, 15_000);
		return () => window.clearInterval(timer);
	});

	$effect(() => {
		const run = activeRun;
		if (!expanded || !run || !projectEnabled) return;
		untrack(() => {
			void githubStore.loadActionJobs(projectPath, run.id);
		});
	});

	$effect(() => {
		branchFilter;
		untrack(() => {
			selectedRunId = null;
			expandedJobId = null;
		});
	});
</script>

{#if isGithubRepo || loading}
<div class="actions-card">
	<div class="actions-head">
		<button
			type="button"
			class="run-toggle"
			aria-expanded={expanded}
			disabled={!latestRun && !loading}
			onclick={() => (expanded = !expanded)}
		>
			<StatusMark
				status={latestRun
					? markStatus(actionOutcome(latestRun))
					: loading
						? 'running'
						: 'pending'}
			/>
			<span class="run-main">
				<span class="run-title-line">
					<span class="run-title" title={latestRun?.name}>{latestRun?.name || m.github_actions_monitor_title()}</span>
					{#if latestRun?.runNumber}<span class="run-number">#{latestRun.runNumber}</span>{/if}
				</span>
				<span class="run-sub">
					<span class="cloud-tag">
						<span class="cloud-icon" aria-hidden="true"><IconCloud /></span>
						{m.github_actions_monitor_cloud()}
					</span>
					{#if latestRun}
						<span
							class="outcome"
							class:good={actionOutcome(latestRun) === 'success'}
							class:bad={actionOutcome(latestRun) === 'failure'}
						>
							{outcomeLabel(actionOutcome(latestRun))}
						</span>
						<span class="mono" title={`${m.github_actions_monitor_commit()} · ${latestRun.headSha}`}>
							{actionCommitShort(latestRun.headSha) || '—'}
						</span>
						{#if latestRun.headBranch && latestRun.headBranch !== branch}
							<span>· {latestRun.headBranch}</span>
						{/if}
					{:else if loading}
						{m.github_actions_monitor_loading()}
					{:else if error}
						{m.github_actions_monitor_error()}
					{:else}
						{m.github_actions_monitor_empty()}
					{/if}
				</span>
			</span>
			<span class="chevron" class:open={expanded} aria-hidden="true"><IconChevronDown /></span>
		</button>
		<Tooltip text={m.github_actions_monitor_refresh()}>
			<button
				type="button"
				class="icon-btn"
				aria-label={m.github_actions_monitor_refresh()}
				disabled={loading || !projectEnabled}
				onclick={() => void refresh()}
			>
				<IconRefresh />
			</button>
		</Tooltip>
		<Tooltip text={m.github_actions_monitor_prefs()}>
			<button
				type="button"
				class="icon-btn"
				aria-label={m.github_actions_monitor_prefs()}
				aria-expanded={prefsOpen}
				onclick={() => (prefsOpen = !prefsOpen)}
			>
				<IconSettings />
			</button>
		</Tooltip>
	</div>

	{#if !projectEnabled && !prefsOpen}
		<div class="disabled-note" role="status">{m.github_actions_monitor_disabled()}</div>
	{/if}

	{#if error && projectEnabled && isGithubRepo}
		<div class="actions-error" role="status" title={error}>
			{m.github_actions_monitor_error()}
		</div>
	{/if}

	{#if prefsOpen}
		<div class="prefs-panel">
			<div class="pref-title">{m.github_actions_monitor_prefs()}</div>
			<label class="pref-row project-pref">
				<input
					type="checkbox"
					checked={projectEnabled}
					onchange={(event) =>
						githubStore.setActionProjectEnabled(projectPath, event.currentTarget.checked)}
				/>
				<span>{m.github_actions_monitor_project_enabled()}</span>
			</label>

			<div class="pref-section-title">{m.github_actions_monitor_channels()}</div>
			<label class="pref-row">
				<input
					type="checkbox"
					checked={projectPrefs.companion}
					disabled={!projectEnabled}
					onchange={(event) =>
						githubStore.setActionProjectPrefs(projectPath, {
							companion: event.currentTarget.checked
						})}
				/>
				<span>{m.github_actions_monitor_channel_companion()}</span>
			</label>
			<label class="pref-row">
				<input
					type="checkbox"
					checked={projectPrefs.remote}
					disabled={!projectEnabled}
					onchange={(event) =>
						githubStore.setActionProjectPrefs(projectPath, {
							remote: event.currentTarget.checked
						})}
				/>
				<span>{m.github_actions_monitor_channel_remote()}</span>
			</label>

			<div class="pref-section-title">{m.github_actions_monitor_workflow()}</div>
			{#if workflowsLoading}
				<div class="pref-note">{m.github_actions_monitor_loading()}</div>
			{:else if workflowsError}
				<div class="pref-note error-text" title={workflowsError}>
					{m.github_actions_monitor_error()}
				</div>
			{:else if workflowNames.length === 0}
				<div class="pref-note">{m.github_actions_monitor_no_workflows()}</div>
			{:else}
				{#each workflowNames as name (name)}
					{@const pref = githubStore.actionWorkflowPrefs(projectPath, name)}
					<div class="workflow-pref" class:muted={!pref.enabled || !projectEnabled}>
						<div class="workflow-pref-name" title={name}>{name}</div>
						<div class="workflow-pref-controls">
							<label>
								<input
									type="checkbox"
									checked={pref.enabled}
									disabled={!projectEnabled}
									onchange={(event) =>
										githubStore.setActionWorkflowPref(projectPath, name, {
											enabled: event.currentTarget.checked
										})}
								/>
								<span>{m.github_actions_monitor_workflow_enabled()}</span>
							</label>
							<label>
								<input
									type="checkbox"
									checked={pref.notifySuccess}
									disabled={!projectEnabled || !pref.enabled}
									onchange={(event) =>
										githubStore.setActionWorkflowPref(projectPath, name, {
											notifySuccess: event.currentTarget.checked
										})}
								/>
								<span>{m.github_actions_monitor_notify_success()}</span>
							</label>
							<label>
								<input
									type="checkbox"
									checked={pref.notifyFailure}
									disabled={!projectEnabled || !pref.enabled}
									onchange={(event) =>
										githubStore.setActionWorkflowPref(projectPath, name, {
											notifyFailure: event.currentTarget.checked
										})}
								/>
								<span>{m.github_actions_monitor_notify_failure()}</span>
							</label>
						</div>
					</div>
				{/each}
			{/if}
			<div class="pref-note">{m.github_actions_monitor_cloud_note()}</div>
		</div>
	{/if}

	{#if expanded && projectEnabled}
		{#if runs.length === 0}
			<div class="empty-note">
				{loading ? m.github_actions_monitor_loading() : m.github_actions_monitor_empty()}
			</div>
		{:else}
			<div class="run-list" role="list">
				{#each runs as run (run.id)}
					<button
						type="button"
						class="run-row"
						class:selected={activeRun?.id === run.id}
						aria-pressed={activeRun?.id === run.id}
						onclick={() => {
							selectedRunId = run.id;
							expandedJobId = null;
						}}
					>
						<StatusMark status={markStatus(actionOutcome(run))} />
						<span class="run-row-main">
							<span class="run-row-title">{run.name}{run.runNumber ? ` #${run.runNumber}` : ''}</span>
							<span class="run-row-sub">
								{actionCommitShort(run.headSha) || '—'} · {run.headBranch || branch || '—'} ·
								{formatTime(run.createdAt)}
							</span>
						</span>
						<span
							class="outcome"
							class:good={actionOutcome(run) === 'success'}
							class:bad={actionOutcome(run) === 'failure'}
						>
							{outcomeLabel(actionOutcome(run))}
						</span>
					</button>
				{/each}
			</div>

			{#if activeRun}
				<div class="run-detail">
					<div class="detail-meta">
						<button
							type="button"
							class="detail-link"
							title={activeRun.url}
							onclick={() => openRun(activeRun.url)}
						>
							<IconExternalLink />
							<span>{m.github_actions_monitor_open_run()}</span>
						</button>
						<button
							type="button"
							class="detail-link mono"
							title={activeRun.headSha}
							onclick={() => openCommit(activeRun.url, activeRun.headSha)}
						>
							{actionCommitShort(activeRun.headSha) || '—'}
						</button>
						<span class="detail-branch" title={activeRun.headBranch}>
							{m.github_actions_monitor_branch()}: {activeRun.headBranch || branch || '—'}
						</span>
					</div>

					{#if jobsLoading && activeJobs.length === 0}
						<div class="empty-note">{m.github_actions_monitor_jobs_loading()}</div>
					{:else if jobsError}
						<div class="actions-error" role="status" title={jobsError}>
							{m.github_actions_monitor_jobs_error()}
						</div>
					{:else if activeJobs.length === 0}
						<div class="empty-note">{m.github_actions_monitor_no_jobs()}</div>
					{:else}
						<div class="jobs-list">
							{#each activeJobs as job (job.id)}
								<div class="job">
									<div class="job-head">
										<button
											type="button"
											class="job-toggle"
											aria-expanded={expandedJobId === job.id}
											disabled={job.steps.length === 0}
											onclick={() => (expandedJobId = expandedJobId === job.id ? null : job.id)}
										>
											<StatusMark status={markStatus(actionOutcome(job))} />
											<span class="job-name" title={job.name}>{job.name}</span>
											<span
												class="outcome"
												class:good={actionOutcome(job) === 'success'}
												class:bad={actionOutcome(job) === 'failure'}
											>
												{outcomeLabel(actionOutcome(job))}
											</span>
											{#if job.steps.length > 0}
												<span class="job-chevron" class:open={expandedJobId === job.id} aria-hidden="true">
													<IconChevronDown />
												</span>
											{/if}
										</button>
										{#if job.url}
											<Tooltip text={m.github_actions_monitor_job_link()}>
												<button
													type="button"
													class="icon-btn small"
													aria-label={m.github_actions_monitor_job_link()}
													onclick={() => openRun(job.url)}
												>
													<IconExternalLink />
												</button>
											</Tooltip>
										{/if}
									</div>
									{#if expandedJobId === job.id && job.steps.length > 0}
										<ul class="steps">
											{#each job.steps as step, index (step.number ?? index)}
												<li class="step-row">
													<StatusMark status={markStatus(actionOutcome(step))} />
													<span class="step-name" title={step.name}>{step.name}</span>
													<span
														class="outcome"
														class:good={actionOutcome(step) === 'success'}
														class:bad={actionOutcome(step) === 'failure'}
													>
														{outcomeLabel(actionOutcome(step))}
													</span>
												</li>
											{/each}
										</ul>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
		{/if}
	{/if}
</div>
{/if}

<style>
	.actions-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: var(--space-1) var(--space-2);
		padding: var(--space-2);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
	}

	.actions-head {
		display: flex;
		align-items: flex-start;
		gap: 4px;
		min-width: 0;
	}

	.run-toggle {
		flex: 1;
		display: flex;
		align-items: flex-start;
		gap: 6px;
		min-width: 0;
		padding: 0;
		background: transparent;
		border: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.run-toggle:disabled {
		cursor: default;
	}

	.run-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.run-title-line {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.run-title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-body);
		font-weight: 550;
		color: var(--ink);
	}

	.run-number {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.cloud-tag {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 0 5px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.cloud-icon {
		display: inline-flex;
		--icon-size: 11px;
	}

	.run-sub {
		display: flex;
		overflow-wrap: anywhere;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		min-width: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.3;
	}

	.mono {
		font-family: var(--font-mono);
	}

	.chevron,
	.job-chevron {
		display: inline-flex;
		flex-shrink: 0;
		margin-top: 2px;
		color: var(--ink-faint);
		--icon-size: 14px;
		transition: transform var(--dur-fast, 120ms) var(--ease-out);
	}

	.chevron.open,
	.job-chevron.open {
		transform: rotate(180deg);
	}

	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 24px;
		height: 24px;
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 14px;
	}

	.icon-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.icon-btn.small {
		width: 20px;
		height: 20px;
		--icon-size: 12px;
	}

	.outcome {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		white-space: nowrap;
	}

	.outcome.good {
		color: var(--success);
	}

	.outcome.bad {
		color: var(--danger);
	}

	.disabled-note,
	.empty-note,
	.pref-note {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		line-height: 1.35;
	}

	.error-text {
		color: var(--danger);
	}

	.actions-error {
		font-size: var(--text-caption);
		color: var(--danger);
		line-height: 1.35;
		word-break: break-word;
	}

	.prefs-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-2);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
	}

	.pref-title,
	.pref-section-title {
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--ink-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.pref-row,
	.workflow-pref-controls label {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: var(--text-caption);
		color: var(--ink);
		cursor: pointer;
	}

	.pref-row input,
	.workflow-pref-controls input {
		accent-color: var(--brand);
		margin: 0;
	}

	.workflow-pref {
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding: 5px 6px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-raised);
	}

	.workflow-pref.muted {
		opacity: 0.65;
	}

	.workflow-pref-name {
		font-size: var(--text-meta);
		font-weight: 550;
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.workflow-pref-controls {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
	}

	.run-list {
		display: flex;
		flex-direction: column;
		gap: 1px;
		max-height: 180px;
		overflow-y: auto;
	}

	.run-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 4px 6px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.run-row:hover {
		background: var(--bg-hover);
	}

	.run-row.selected {
		background: var(--bg-hover);
		border-color: var(--line);
	}

	.run-row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.run-row-title {
		font-size: var(--text-meta);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.run-row-sub {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.run-detail {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding-top: var(--space-1);
		border-top: 1px solid var(--line);
	}

	.detail-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.detail-link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 0;
		background: none;
		border: none;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		cursor: pointer;
		--icon-size: 12px;
	}

	.detail-link:hover {
		color: var(--ink);
		text-decoration: underline;
	}

	.detail-branch {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.jobs-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.job {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.job-head {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}

	.job-toggle {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		padding: 2px 4px;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.job-toggle:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.job-toggle:disabled {
		cursor: default;
	}

	.job-name {
		flex: 1;
		min-width: 0;
		font-size: var(--text-meta);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.job-chevron {
		margin-top: 0;
	}

	.steps {
		display: flex;
		flex-direction: column;
		gap: 1px;
		margin: 0 0 0 20px;
		padding: 0;
		list-style: none;
	}

	.step-row {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: var(--text-caption);
	}

	.step-name {
		flex: 1;
		min-width: 0;
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
