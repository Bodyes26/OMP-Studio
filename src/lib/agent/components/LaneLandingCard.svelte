<!--
	Tessera chat per le operazioni di atterraggio corsia (Lane Landing).
	Visualizza esiti di integrazione, conflitti, attese di conferma, accodamenti
	e permette l'annullamento (undo) o l'interazione con l'agente.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { LaneLandingEntry } from '../session.svelte';
	import { laneLanding } from '#lib/lanes/laneLanding.svelte.ts';
	import {
		IconCheck,
		IconWarning,
		IconRefresh,
		IconUndo,
		IconGitBranch,
		IconQueue,
		IconChevronRight,
		IconChevronDown,
		IconFile
	} from '#lib/icons.ts';

	import ContentCard from './ContentCard.svelte';

	let { entry }: { entry: LaneLandingEntry } = $props();

	const record = $derived(laneLanding.records[entry.landingId]);

	const statusIcon = $derived.by(() => {
		switch (record?.kind) {
			case 'undone':
				return IconUndo;
			case 'conflicts':
			case 'awaiting_confirm':
			case 'error':
				return IconWarning;
			case 'queued':
				return IconQueue;
			default:
				return IconCheck;
		}
	});

	let showFiles = $state(false);
	let isAskingAgent = $state(false);
	let isConfirming = $state(false);

	const shortCommit = $derived(
		record?.commit ? record.commit.slice(0, 7) : ''
	);

	async function handleUndo() {
		if (!record || record.isUndoing) return;
		await laneLanding.undo(record.id);
	}

	async function handleConfirm() {
		if (!record || isConfirming) return;
		isConfirming = true;
		try {
			await laneLanding.confirmLanding(record.id);
		} finally {
			isConfirming = false;
		}
	}

	async function handleAskAgent() {
		if (!record || isAskingAgent) return;
		isAskingAgent = true;
		try {
			await laneLanding.askLaneToResolveConflicts(record.projectId, record.laneId);
		} finally {
			isAskingAgent = false;
		}
	}
</script>

{#if record}
	<div
		class="landing-card"
		class:kind-integrated={record.kind === 'integrated'}
		class:kind-conflicts={record.kind === 'conflicts'}
		class:kind-awaiting={record.kind === 'awaiting_confirm'}
		class:kind-error={record.kind === 'error'}
	>
		<ContentCard icon={statusIcon} label={m.lanelanding_card_aria()}>
			{#snippet heading()}
				<span class="status-title">
					{#if record.kind === 'integrated'}
						{m.lanelanding_card_title_integrated()}
					{:else if record.kind === 'undone'}
						{m.lanelanding_card_title_undone()}
					{:else if record.kind === 'already_integrated'}
						{m.lanelanding_card_title_already_integrated()}
					{:else if record.kind === 'conflicts'}
						{m.lanelanding_card_title_conflicts()}
					{:else if record.kind === 'queued'}
						{m.lanelanding_card_title_queued()}
					{:else if record.kind === 'awaiting_confirm'}
						{m.lanelanding_card_title_awaiting_confirm()}
					{:else if record.kind === 'error'}
						{m.lanelanding_card_title_error()}
					{:else if record.kind === 'nothing'}
						{m.lanelanding_card_title_nothing()}
					{/if}
				</span>
				<span class="lane" title={m.lanelanding_card_lane_title({ lane: record.laneTitle })}>
					<IconGitBranch aria-hidden="true" />
					<span>{record.laneTitle}</span>
				</span>
				{#if record.targetBranch}
					<span class="lane" title={m.lanelanding_card_target_title({ branch: record.targetBranch })}>
						<span>&rarr; {record.targetBranch}</span>
					</span>
				{/if}
			{/snippet}
			{#snippet actions()}
				{#if record.kind === 'integrated'}
					{#if shortCommit}
						<code class="commit">{shortCommit}</code>
					{/if}
					<button type="button" class="cc-act" disabled={record.isUndoing} onclick={handleUndo}>
						{#if record.isUndoing}
							<span class="btn-spinner"><IconRefresh /></span>
							{m.lanelanding_undoing()}
						{:else}
							{m.lanelanding_undo()}
						{/if}
					</button>
				{/if}
			{/snippet}

			{#if record.kind === 'integrated'}
				{#if record.files && record.files.length > 0}
					<button
						type="button"
						class="files-toggle-btn"
						aria-expanded={showFiles}
						onclick={() => (showFiles = !showFiles)}
					>
						{#if showFiles}
							<IconChevronDown />
						{:else}
							<IconChevronRight />
						{/if}
						<span>{m.lanelanding_files_changed({ count: record.files.length })}</span>
					</button>
				{/if}

				{#if showFiles && record.files && record.files.length > 0}
					<ul class="file-list" role="list">
						{#each record.files as file}
							<li class="file-item" title={file}>
								<IconFile />
								<span>{file}</span>
							</li>
						{/each}
					</ul>
				{/if}

				{#if record.undoError}
					<div class="undo-error" role="alert">
						<IconWarning />
						<span>{record.undoError}</span>
						{#if record.undoDetail}
							<small class="detail-text">{record.undoDetail}</small>
						{/if}
					</div>
				{/if}

			{:else if record.kind === 'undone'}
				<div class="undone-content">
					<p class="undone-msg">
						{m.lanelanding_undone_branch({ branch: record.restoredBranch ?? '' })}
					</p>
				</div>

			{:else if record.kind === 'conflicts'}
				<div class="conflicts-content">
					{#if record.files && record.files.length > 0}
						<div class="conflicts-summary">
							<span class="ui-badge ui-badge-warn">
								{m.lanelanding_conflict_files({ count: record.files.length })}
							</span>
						</div>
						<ul class="file-list conflicts" role="list">
							{#each record.files as file}
								<li class="file-item conflict" title={file}>
									<IconFile />
									<span>{file}</span>
								</li>
							{/each}
						</ul>
					{/if}

					<div class="card-actions">
						<button
							type="button"
							class="ui-button ui-button-primary"
							disabled={isAskingAgent}
							onclick={handleAskAgent}
						>
							{#if isAskingAgent}
								<span class="btn-spinner"><IconRefresh /></span>
							{/if}
							<span>{m.lanelanding_ask_agent()}</span>
						</button>
					</div>
				</div>

			{:else if record.kind === 'awaiting_confirm'}
				<div class="awaiting-content">
					<p class="awaiting-text">
						{m.lanelanding_card_awaiting_text()}
					</p>
					<div class="card-actions">
						<button
							type="button"
							class="ui-button ui-button-primary"
							disabled={isConfirming}
							onclick={handleConfirm}
						>
							{#if isConfirming}
								<span class="btn-spinner"><IconRefresh /></span>
							{/if}
							<span>{m.lanelanding_confirm()}</span>
						</button>
					</div>
				</div>

			{:else if record.kind === 'queued'}
				<div class="queued-content">
					<p class="queued-reason">
						{#if record.reason === 'main_busy'}
							{m.lanelanding_reason_main_busy()}
						{:else}
							{m.lanelanding_reason_target_overlap()}
						{/if}
					</p>
					{#if record.files && record.files.length > 0}
						<ul class="file-list" role="list">
							{#each record.files as file}
								<li class="file-item" title={file}>
									<IconFile />
									<span>{file}</span>
								</li>
							{/each}
						</ul>
					{/if}
				</div>

			{:else if record.kind === 'error'}
				<div class="error-content" role="alert">
					<p class="error-msg">{record.error?.message ?? m.lanelanding_card_unknown_error()}</p>
					{#if record.error?.detail}
						<pre class="error-detail-block">{record.error.detail}</pre>
					{/if}
				</div>
			{/if}
		</ContentCard>
	</div>
{/if}

<style>
	.landing-card {
		width: 100%;
		font-size: var(--text-trace);
		line-height: 1.5;
		margin: var(--space-1) 0;
	}

	.kind-integrated :global(.cc-icon) {
		color: var(--success);
	}

	.kind-conflicts :global(.cc-icon),
	.kind-awaiting :global(.cc-icon) {
		color: var(--warn);
	}

	.kind-error :global(.cc-icon) {
		color: var(--danger);
	}

	.status-title {
		font-weight: 600;
	}

	.lane {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		max-width: 100%;
		color: var(--ink-muted);
		--icon-size: 12px;
	}

	.lane span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	.commit {
		font-family: var(--font-mono);
		font-size: var(--text-label);
		color: var(--ink-faint);
	}

	.files-toggle-btn {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		background: transparent;
		border: none;
		padding: 6px 12px;
		color: var(--ink-muted);
		font-size: var(--text-label);
		cursor: pointer;
		transition: color var(--dur-fast);
		--icon-size: 12px;
	}

	.files-toggle-btn:hover {
		color: var(--ink);
	}

	.file-list {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 150px;
		overflow-y: auto;
		scrollbar-gutter: stable;
	}

	.file-item {
		display: flex;
		align-items: center;
		gap: 9px;
		min-height: 30px;
		padding: 0 12px;
		border-top: 1px solid var(--line);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-muted);
		white-space: nowrap;
		--icon-size: 12px;
	}

	.file-item span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.file-item.conflict {
		color: var(--warn);
	}

	.card-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
	}

	.btn-spinner {
		display: inline-flex;
		animation: spin 1s linear infinite;
	}

	.undo-error {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		padding: 8px 12px;
		border-top: 1px solid var(--line);
		color: var(--danger);
		font-size: var(--text-label);
		--icon-size: 13px;
	}

	.detail-text {
		flex-basis: 100%;
		color: var(--ink-muted);
		word-break: break-all;
	}

	.undone-msg,
	.awaiting-text,
	.queued-reason,
	.error-msg {
		margin: 0;
		padding: 8px 12px;
		color: var(--ink-muted);
	}

	.conflicts-summary {
		padding: 6px 12px;
	}

	.error-msg {
		color: var(--danger);
		font-weight: 500;
	}

	.error-detail-block {
		margin: 0;
		padding: 8px 12px;
		border-top: 1px solid var(--line);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 120px;
		overflow-y: auto;
		scrollbar-gutter: stable;
		color: var(--ink-muted);
	}
</style>
