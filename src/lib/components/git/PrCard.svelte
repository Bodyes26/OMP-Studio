<script lang="ts">
	/**
	 * Scheda della pull request (RAM-013, RAM-015).
	 *
	 * Numero, stato, bozza, check espandibili, review e mergeable: il merge
	 * sceglie il metodo e, dopo, la colonna chiede subito se eliminare il ramo.
	 * I link aprono la pagina reale della PR, non una copia locale.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronDown, IconExternalLink, IconRefresh } from '#lib/icons.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import type { CheckState, PrCheck, PrInfo } from '#lib/git/api.ts';

	let {
		pr,
		busy,
		refreshing,
		mergeReason,
		mergeMethod,
		onMerge,
		onMethod,
		onOpen,
		onRefresh
	}: {
		pr: PrInfo;
		busy: boolean;
		refreshing: boolean;
		mergeReason: string | null;
		mergeMethod: 'merge' | 'squash' | 'rebase';
		onMerge: () => void;
		onMethod: (method: 'merge' | 'squash' | 'rebase') => void;
		onOpen: (url: string) => void;
		onRefresh: () => void;
	} = $props();

	let checksOpen = $state(false);

	function stateLabel(state: PrInfo['state']): string {
		if (state === 'merged') return m.gitcol_pr_state_merged();
		if (state === 'closed') return m.gitcol_pr_state_closed();
		return m.gitcol_pr_state_open();
	}

	function reviewLabel(decision: PrInfo['reviewDecision']): string | null {
		if (decision === 'approved') return m.gitcol_pr_review_approved();
		if (decision === 'changes_requested') return m.gitcol_pr_review_changes();
		if (decision === 'review_required') return m.gitcol_pr_review_required();
		return null;
	}

	function checkTitle(check: PrCheck): string {
		return check.workflow ? `${check.name} · ${check.workflow}` : check.name;
	}

	function checkLabel(state: CheckState): string {
		if (state === 'success') return m.gitcol_pr_check_success();
		if (state === 'failure') return m.gitcol_pr_check_failure();
		if (state === 'pending') return m.gitcol_pr_check_pending();
		if (state === 'unknown') return m.gitcol_pr_checks_unknown();
		return m.gitcol_pr_check_none();
	}

</script>

<div class="pr-card">
	<div class="pr-head">
		<span class="pr-number">{m.gitcol_pr_number({ number: pr.number })}</span>
		<button type="button" class="pr-title" title={pr.title} onclick={() => onOpen(pr.url)}>{pr.title}</button>
		<span class="pr-state" class:merged={pr.state === 'merged'} class:closed={pr.state === 'closed'}>
			{stateLabel(pr.state)}
		</span>
		{#if pr.draft}<span class="pr-draft">{m.gitcol_pr_draft()}</span>{/if}
		<button
			type="button"
			class="pr-refresh"
			aria-label={m.gitcol_pr_refresh()}
			title={m.gitcol_pr_refresh()}
			disabled={refreshing}
			onclick={onRefresh}
		>
			{#if refreshing}<StatusMark status="running" />{:else}<IconRefresh />{/if}
		</button>
	</div>

	<div class="pr-meta">
		<span class="pr-base">{pr.headRef} → {pr.baseRef}</span>
		<span class="spacer"></span>
		<button type="button" class="pr-link" title={m.gitcol_pr_open_browser()} onclick={() => onOpen(pr.url)}>
			<IconExternalLink />
		</button>
	</div>

	<div class="pr-checks">
		<button type="button" class="checks-head" aria-expanded={checksOpen} onclick={() => (checksOpen = !checksOpen)}>
			<span class="checks-chevron" class:open={checksOpen} aria-hidden="true"><IconChevronDown /></span>
			{#if pr.checks.state === 'success'}
				<span class="checks-ok">{m.gitcol_pr_checks_success()}</span>
			{:else if pr.checks.state === 'failure'}
				<span class="checks-fail">{m.gitcol_pr_checks_failure({ failed: pr.checks.failed, total: pr.checks.total })}</span>
			{:else if pr.checks.state === 'pending'}
				<span class="checks-pending">{m.gitcol_pr_checks_pending({ pending: pr.checks.pending, total: pr.checks.total })}</span>
			{:else if pr.checks.state === 'unknown'}
				<span class="checks-fail">{m.gitcol_pr_checks_unknown()}</span>
			{:else}
				<span class="checks-none">{m.gitcol_pr_checks_none()}</span>
			{/if}
			{#if pr.mergeable === 'conflicting'}<span class="checks-fail">· {m.gitcol_pr_conflicting()}</span>{/if}
			{#if reviewLabel(pr.reviewDecision)}<span class="review">· {reviewLabel(pr.reviewDecision)}</span>{/if}
		</button>
		{#if checksOpen && pr.checks.items.length > 0}
			<ul class="check-list">
				{#each pr.checks.items as check, index (`${index}:${check.url ?? ''}`)}
					<li class="check-row">
						<span class="check-state" class:ok={check.state === 'success'} class:ko={check.state === 'failure'}>
							{checkLabel(check.state)}
						</span>
						{#if check.url}
							<button type="button" class="check-name link" onclick={() => onOpen(check.url!)}>{checkTitle(check)}</button>
						{:else}
							<span class="check-name">{checkTitle(check)}</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	{#if pr.state === 'open'}
		<div class="pr-merge">
			<label class="method-label">
				<span>{m.gitcol_pr_method()}</span>
				<select
					class="ui-input method-select"
					value={mergeMethod}
					onchange={(e) => onMethod(e.currentTarget.value as 'merge' | 'squash' | 'rebase')}
				>
					<option value="merge">{m.gitcol_pr_method_merge()}</option>
					<option value="squash">{m.gitcol_pr_method_squash()}</option>
					<option value="rebase">{m.gitcol_pr_method_rebase()}</option>
				</select>
			</label>
			<button
				type="button"
				class="ui-button ui-button-primary merge-btn"
				disabled={busy || Boolean(mergeReason)}
				title={mergeReason ?? m.gitcol_pr_merge()}
				onclick={onMerge}
			>
				{#if busy}<StatusMark status="running" />{:else}{m.gitcol_pr_merge()}{/if}
			</button>
		</div>
		{#if mergeReason}<div class="merge-reason" role="status">{mergeReason}</div>{/if}
	{/if}
</div>

<style>
	.pr-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: var(--space-1) var(--space-2);
		padding: var(--space-2);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
	}

	.pr-head {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.pr-number {
		flex-shrink: 0;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		color: var(--ink-muted);
	}

	.pr-title {
		flex: 1;
		min-width: 0;
		padding: 0;
		background: none;
		border: none;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		font-weight: 550;
		text-align: left;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}

	.pr-title:hover {
		text-decoration: underline;
	}

	.pr-state {
		flex-shrink: 0;
		font-size: var(--text-caption);
		color: var(--success);
	}

	.pr-state.merged {
		color: var(--brand-ink);
	}

	.pr-state.closed {
		color: var(--ink-faint);
	}

	.pr-draft {
		flex-shrink: 0;
		padding: 0 5px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.pr-refresh {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 20px;
		background: none;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 13px;
	}

	.pr-refresh:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.pr-meta {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}

	.pr-base {
		font-family: var(--font-mono);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.spacer {
		flex: 1;
	}

	.pr-link {
		display: inline-flex;
		padding: 2px;
		background: none;
		border: none;
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 13px;
	}

	.pr-link:hover {
		color: var(--ink);
	}

	.pr-checks {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.checks-head {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
		padding: 0;
		background: none;
		border: none;
		color: var(--ink-muted);
		font-size: var(--text-meta);
		cursor: pointer;
		text-align: left;
	}

	.checks-chevron {
		display: inline-flex;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
		--icon-size: 12px;
	}

	.checks-chevron.open {
		transform: rotate(180deg);
	}

	.checks-ok { color: var(--success); }
	.checks-fail { color: var(--danger); }
	.checks-pending { color: var(--warn); }
	.checks-none { color: var(--ink-faint); }

	.review {
		color: var(--ink-muted);
	}

	.check-list {
		display: flex;
		flex-direction: column;
		gap: 1px;
		margin: 2px 0 0 16px;
		padding: 0;
		list-style: none;
		max-height: 150px;
		overflow-y: auto;
	}

	.check-row {
		display: flex;
		align-items: baseline;
		gap: 6px;
		font-size: var(--text-caption);
	}

	.check-state {
		flex-shrink: 0;
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.check-state.ok { color: var(--success); }
	.check-state.ko { color: var(--danger); }

	.check-name {
		min-width: 0;
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.check-name.link {
		padding: 0;
		background: none;
		border: none;
		font-size: inherit;
		cursor: pointer;
		text-align: left;
	}

	.check-name.link:hover {
		color: var(--ink);
		text-decoration: underline;
	}

	.pr-merge {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-top: var(--space-1);
		border-top: 1px solid var(--line);
	}

	.method-label {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.method-select {
		height: 24px;
		padding: 0 4px;
		font-size: var(--text-caption);
	}

	.merge-btn {
		margin-left: auto;
		height: 26px;
		padding: 0 var(--space-2);
		font-size: var(--text-caption);
	}

	.merge-reason {
		font-size: var(--text-meta);
		color: var(--warn);
		line-height: 1.3;
	}
</style>
