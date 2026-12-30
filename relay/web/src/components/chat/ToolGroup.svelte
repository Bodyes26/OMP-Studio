<!--
  ToolGroup.svelte — Gruppo compatto di chiamate a strumenti e ragionamento.
  Parita' con Studio: dal vivo aperto con le ultime cinque attivita', precedenti
  raccolte in una riga, batch paralleli, intento/errore/durata; chiuso lo storico
  e le righe aggiunte/tolte compaiono solo aprendolo.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { t, getLanguage } from '../../i18n.ts';
	import {
		batchToolRows,
		buildToolGroupRows,
		formatDurationSecs,
		sliceLiveWindow,
		LIVE_WINDOW_SIZE
	} from '../../chat/merge.ts';
	import type { RemoteChatMessage, RemoteToolCategory, Feature } from '../../../../src/protocol.ts';
	import type { ToolGroupRow, ToolGroupSummary } from '../../chat/types.ts';
	import ArtifactCard from './ArtifactCard.svelte';
	import CategoryIcon from './CategoryIcon.svelte';
	import Diff from '#lib/agent/tools/parts/Diff.svelte';
	import OutputBlock from '#lib/agent/tools/parts/OutputBlock.svelte';
	import ThinkingBlock from '#lib/agent/components/ThinkingBlock.svelte';
	import StatusMark from '../StatusMark.svelte';
	import { IconCheck, IconClose, IconChevronRight, IconWorkflow, IconImage, IconViewPreview } from '../../icons.ts';
	import { accordionFold } from '../../motion.ts';

	let {
		messages = [],
		summary,
		subagents = [],
		jobs = [],
		hostFeatures = [],
		hostId = '',
		projectId = '',
		laneId = null,
		isHistory = false,
		latest = false,
		openSignal = 0,
		liveTurn = false
	}: {
		messages: RemoteChatMessage[];
		summary: ToolGroupSummary;
		/** Ultima riga dei passaggi: quella che il composer richiama. */
		latest?: boolean;
		/** Ogni nuovo valore positivo apre l'elenco (richiamo «N subagenti ›»). */
		openSignal?: number;
		/** Turno ancora in corso: gruppo dal vivo aperto e finestrato. */
		liveTurn?: boolean;
		subagents?: Array<{ id: string; name: string; task: string | null; status: string }>;
		jobs?: Array<{ id: string; label: string; status: string }>;
		hostFeatures?: Feature[];
		hostId?: string;
		projectId?: string;
		laneId?: string | null;
		isHistory?: boolean;
	} = $props();

	const CATEGORY_ORDER: RemoteToolCategory[] = [
		'read',
		'search',
		'web',
		'run',
		'edit',
		'think',
		'wait',
		'other',
		'task',
		'todo',
		'ask'
	];

	const rows = $derived(buildToolGroupRows(messages));
	const toolRows = $derived(rows.filter((row) => row.kind === 'tool'));
	const isLive = $derived(liveTurn || summary.hasRunning);

	// Storico chiuso, dal vivo aperto: la scelta manuale dell'utente vince sempre.
	let manualExpanded = $state<boolean | null>(null);
	let showAllLive = $state(false);
	const bodyOpen = $derived(manualExpanded ?? isLive);
	const windowed = $derived(
		isLive && !showAllLive ? sliceLiveWindow(rows) : { visible: rows, hidden: [], hiddenCount: 0 }
	);
	const visibleBatches = $derived(batchToolRows(windowed.visible));
	const hiddenCategories = $derived.by(() => {
		const seen = new Set<RemoteToolCategory>();
		for (const row of windowed.hidden) {
			seen.add(row.category);
			if (seen.size === 2) break;
		}
		return [...seen];
	});

	// Un impulso, non uno stato: un gruppo nato dopo il tocco resta chiuso.
	let seenSignal = untrack(() => openSignal);
	$effect(() => {
		if (openSignal > seenSignal) manualExpanded = true;
		seenSignal = openSignal;
	});

	let now = $state(Date.now());
	$effect(() => {
		if (!isLive) return;
		now = Date.now();
		const timer = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(timer);
	});

	function toggleOpen(): void {
		manualExpanded = !bodyOpen;
	}

	function expandPrevious(): void {
		showAllLive = true;
		manualExpanded = true;
	}

	function collapseToRecent(): void {
		showAllLive = false;
		manualExpanded = null;
	}

	let expandedRows = $state<Record<string, boolean>>({});

	function toggleRow(id: string): void {
		expandedRows = {
			...expandedRows,
			[id]: !expandedRows[id]
		};
	}

	const runningSubagents = $derived(
		subagents ? subagents.filter((s) => s.status === 'running' || s.status === 'working').length : 0
	);
	const runningJobs = $derived(
		jobs ? jobs.filter((j) => j.status === 'running').length : 0
	);
	const stepsCountText = $derived.by(() => {
		const count = summary.totalCalls;
		let text =
			!isLive && count === 0
				? t('thinkingAlone')
				: count === 1
					? t('stepsSingular', { count: 1 })
					: t('stepsPlural', { count });
		if (runningSubagents > 0) {
			text += ` · ${runningSubagents === 1 ? t('subagentsWorkingSingular', { count: 1 }) : t('subagentsWorkingPlural', { count: runningSubagents })}`;
		}
		if (runningJobs > 0) {
			text += ` · ${runningJobs === 1 ? t('jobsRunningSingular', { count: 1 }) : t('jobsRunningPlural', { count: runningJobs })}`;
		}
		return text;
	});

	const durationMs = $derived.by(() => {
		const starts = toolRows
			.map((row) => row.startedAt)
			.filter((value): value is number => typeof value === 'number' && value > 0);
		if (starts.length === 0) return 0;
		const start = Math.min(...starts);
		if (isLive) return Math.max(0, now - start);
		const ends = toolRows
			.map((row) => row.endedAt)
			.filter((value): value is number => typeof value === 'number' && value > 0);
		const end = ends.length > 0 ? Math.max(...ends) : start;
		return Math.max(0, end - start);
	});
	const durationLabel = $derived(formatDurationSecs(durationMs, getLanguage()));

	const supportsArtifacts = $derived(hostFeatures.includes('artifacts'));
	const artifactMessages = $derived.by(() => {
		if (!supportsArtifacts) return [];
		return messages.filter((m) => m.tool?.artifact != null);
	});

	function thinkingOf(message: RemoteChatMessage): string {
		return (message.blocks ?? [])
			.filter((block) => block.type === 'thinking')
			.map((block) => block.text)
			.join('\n\n');
	}

	function waitElapsed(row: ToolGroupRow): number {
		if (row.startedAt == null) return 0;
		const end = row.status === 'running' ? now : row.endedAt ?? row.startedAt;
		return Math.max(0, end - row.startedAt);
	}
</script>

<div class="tool-group" class:live={isLive} data-latest-steps={latest ? '' : undefined}>
	<button
		type="button"
		class="summary-btn"
		class:live={isLive}
		aria-expanded={bodyOpen}
		onclick={toggleOpen}
		title={bodyOpen ? t('toolCollapse') : t('toolExpand')}
	>
		{#if isLive}
			<span class="summary-lead">
				<span class="spinner" aria-hidden="true"></span>
				<span class="live-status text-shimmer">{t('chatToolsWorking')}</span>
				<span class="summary-text tabular-nums">{stepsCountText} · {durationLabel}</span>
			</span>
		{:else}
			<span class="summary-lead">
				<span class="check-icon"><IconCheck /></span>
				<span class="summary-text tabular-nums">{stepsCountText} · {durationLabel}</span>
			</span>

			<span class="summary-counts">
				{#each CATEGORY_ORDER as cat}
					{@const count = summary.counts[cat as keyof typeof summary.counts]}
					{#if count}
						<span class="cat-pill">
							<CategoryIcon category={cat} />
							<span class="tabular-nums">{count}</span>
						</span>
					{/if}
				{/each}
			</span>

			<span class="summary-tail">
				{#if bodyOpen && (summary.totalAdd > 0 || summary.totalDel > 0)}
					<span class="summary-diff font-mono">
						{#if summary.totalAdd > 0}<span class="diff-add">+{summary.totalAdd}</span>{/if}
						{#if summary.totalDel > 0}<span class="diff-del">−{summary.totalDel}</span>{/if}
					</span>
				{/if}

				{#if summary.failedCount > 0}
					<span class="summary-failed" title={summary.failedReasons.join('\n')}>
						{summary.failedCount === 1
							? t('toolErrorsOne', { count: 1 })
							: t('toolErrorsMany', { count: summary.failedCount })}
					</span>
				{/if}

				<span class="summary-chevron" class:expanded={bodyOpen}>
					<IconChevronRight />
				</span>
			</span>
		{/if}

		{#if isLive}
			<span class="summary-chevron" class:expanded={bodyOpen}>
				<IconChevronRight />
			</span>
		{/if}
	</button>

	{#if artifactMessages.length > 0}
		<div class="tool-artifacts-tray">
			{#each artifactMessages as msg (msg.id)}
				{#if msg.tool?.artifact}
					<ArtifactCard
						artifact={msg.tool.artifact}
						messageId={msg.id}
						toolName={msg.toolName}
						{hostId}
						{projectId}
						{laneId}
						{isHistory}
					/>
				{/if}
			{/each}
		</div>
	{/if}

	{#if bodyOpen}
		<div class="full-list-container" transition:accordionFold>
			{#if isLive && (subagents.length > 0 || jobs.length > 0)}
				<div class="active-ops-banner">
					{#each subagents as sa (sa.id)}
						<div class="op-row">
							<span class="op-dot" class:running={sa.status === 'running' || sa.status === 'working'}></span>
							<strong class="op-name">{sa.name}</strong>
							{#if sa.task}
								<span class="op-task">: {sa.task}</span>
							{/if}
							<span class="op-status-badge">{sa.status === 'running' || sa.status === 'working' ? t('chatToolsWorking') : sa.status}</span>
						</div>
					{/each}
					{#each jobs as j (j.id)}
						<div class="op-row">
							<span class="op-dot" class:running={j.status === 'running'}></span>
							<span class="op-label">{j.label}</span>
							<span class="op-status-badge">{j.status === 'running' ? t('chatToolsWorking') : j.status}</span>
						</div>
					{/each}
				</div>
			{/if}

			{#if isLive && !showAllLive && windowed.hiddenCount > 0}
				<button
					type="button"
					class="previous-row"
					onclick={expandPrevious}
					title={windowed.hiddenCount === 1
						? t('toolPreviousOne', { count: 1 })
						: t('toolPreviousMany', { count: windowed.hiddenCount })}
					aria-label={windowed.hiddenCount === 1
						? t('toolPreviousOne', { count: 1 })
						: t('toolPreviousMany', { count: windowed.hiddenCount })}
				>
					{#each hiddenCategories as category (category)}
						<CategoryIcon {category} />
					{/each}
					<span class="tabular-nums">+{windowed.hiddenCount}</span>
				</button>
			{:else if isLive && showAllLive && rows.length > LIVE_WINDOW_SIZE}
				<button type="button" class="previous-row" onclick={collapseToRecent}>
					<span>{t('toolShowRecent')}</span>
				</button>
			{/if}

			{#if rows.length === 0}
				<div class="empty-steps">{t('toolEmptySteps')}</div>
			{:else}
				{#each visibleBatches as batch (batch[0].id)}
					<div
						class="batch"
						class:parallel-batch={batch.length > 1}
						title={batch.length > 1 ? t('toolParallel') : undefined}
					>
						{#each batch as row (row.id)}
							{@const tool = row.kind === 'tool' ? row.message.tool : null}
							{@const isWait = row.category === 'wait'}
							{@const isRowOpen = Boolean(expandedRows[row.id])}
							{@const label = row.kind === 'think'
								? t('thinkingLabel')
								: !isWait && row.intent
									? row.intent
									: row.label}
							<div class="row-container">
								<button
									type="button"
									class="tool-row"
									class:running={row.status === 'running'}
									aria-expanded={isRowOpen}
									onclick={() => toggleRow(row.id)}
									title={label}
								>
									<span class="row-icon-slot">
										{#if row.status === 'running' && !isWait}
											<span class="spinner" aria-label={t('toolRunningAria')}></span>
										{:else if row.status === 'error'}
											<span class="fail-icon"><IconClose /></span>
										{:else if tool?.artifact && supportsArtifacts}
											{#if tool.artifact.kind === 'mermaid'}
												<IconWorkflow class="cat-icon" />
											{:else if tool.artifact.kind === 'svg'}
												<IconImage class="cat-icon" />
											{:else}
												<IconViewPreview class="cat-icon" />
											{/if}
										{:else}
											<CategoryIcon category={row.category} class="cat-icon" />
										{/if}
									</span>

									<span class="row-label" class:text-shimmer={row.status === 'running'}>{label}</span>

									{#if row.detail}
										<span class="row-detail">{row.detail}</span>
									{/if}

									{#if row.status === 'error' && row.errorReason}
										<span class="row-error">{row.errorReason}</span>
									{/if}

									{#if isWait || (row.status !== 'running' && (row.meta || row.diffStats))}
										<span class="row-tail">
											{#if isWait && row.startedAt != null}
												<span class="row-meta tabular-nums">{formatDurationSecs(waitElapsed(row), getLanguage())}</span>
											{/if}
											{#if row.status !== 'running' && row.meta}
												<span class="row-meta" class:meta-fail={row.status === 'error'}>{row.meta}</span>
											{/if}
											{#if row.status !== 'running' && row.diffStats}
												<span class="row-diff">
													<span class="diff-add">+{row.diffStats[0]}</span>
													<span class="diff-del">−{row.diffStats[1]}</span>
												</span>
											{/if}
										</span>
									{/if}
								</button>

								{#if isRowOpen}
									<div class="inline-body">
										{#if row.kind === 'think'}
											<ThinkingBlock text={thinkingOf(row.message)} />
										{:else if tool}
											{#if tool.artifact && supportsArtifacts}
												<div class="inline-artifact-slot">
													<ArtifactCard
														artifact={tool.artifact}
														messageId={row.message.id}
														toolName={row.message.toolName}
														{hostId}
														{projectId}
														{laneId}
														{isHistory}
													/>
												</div>
											{/if}
											{#if tool.errorReason}
												<div class="error-reason-box">
													{tool.errorReason}
												</div>
											{/if}
											{#if tool.diff}
												<Diff diff={tool.diff} />
											{/if}
											{#if tool.output}
												<OutputBlock text={tool.output} />
											{/if}
											{#if tool.todos && tool.todos.length > 0}
												<div class="todos-list">
													{#each tool.todos as item}
														<div class="todo-item-row">
															<StatusMark
																status={item.status === 'completed'
																	? 'completed'
																	: item.status === 'in_progress'
																		? 'running'
																		: item.status === 'abandoned'
																			? 'failed'
																			: 'pending'}
															/>
															<span class="todo-item-text">{item.text}</span>
														</div>
													{/each}
												</div>
											{/if}
											{#if !tool.errorReason && !tool.diff && !tool.output && (!tool.todos || tool.todos.length === 0)}
												<div class="fallback-detail font-mono">
													{tool.detail ?? row.message.text ?? ''}
												</div>
											{/if}
										{/if}
									</div>
								{/if}
							</div>
						{/each}
					</div>
				{/each}
			{/if}
		</div>
	{/if}
</div>

<style>
	.tool-artifacts-tray {
		display: flex;
		flex-direction: column;
		gap: var(--space-2, 8px);
		margin-top: var(--space-2, 8px);
	}

	.inline-artifact-slot {
		margin-bottom: var(--space-2, 8px);
	}

	.tool-group {
		display: flex;
		flex-direction: column;
		margin: var(--space-2) 0;
		font-family: var(--font-ui);
		min-width: 0;
	}

	/* Riga da dito (R-REM-30): 44 px di bersaglio con il testo in traccia. */
	.summary-btn {
		display: flex;
		min-height: 44px;
		flex-wrap: nowrap;
		align-items: center;
		gap: var(--space-2);
		padding: 0 6px;
		margin-left: -6px;
		width: calc(100% + 12px);
		max-width: calc(100% + 12px);
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font-size: 12.5px;
		cursor: pointer;
		text-align: left;
		white-space: nowrap;
		overflow: hidden;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}
	.summary-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.summary-btn:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.summary-lead {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--ink-muted);
		font-weight: 500;
		flex-shrink: 1;
		min-width: 0;
	}

	.summary-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.live-status {
		font-weight: 600;
		color: var(--ink-muted);
	}

	.spinner {
		width: 12px;
		height: 12px;
		flex: none;
		border-radius: 9999px;
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--ink);
		animation: spin 0.8s linear infinite;
	}

	.check-icon {
		display: inline-flex;
		align-items: center;
		--icon-size: 14px;
		color: var(--ink-muted);
	}

	.summary-counts {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: var(--ink-faint);
		flex-shrink: 1;
		min-width: 0;
		overflow: hidden;
	}

	.summary-tail {
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
	}
	.cat-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		--icon-size: 14px;
	}

	.summary-diff {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 11.5px;
	}

	.diff-add {
		color: var(--success);
	}

	.diff-del {
		color: var(--danger);
	}

	.summary-failed {
		color: var(--danger);
		font-weight: 500;
	}

	.summary-chevron {
		display: inline-flex;
		align-items: center;
		--icon-size: 14px;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.summary-chevron.expanded {
		transform: rotate(90deg);
	}

	.full-list-container {
		margin-top: var(--space-1);
		border-left: 2px solid var(--line);
		padding-left: var(--space-2);
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.batch {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.parallel-batch {
		border-left: 2px solid var(--line-strong);
		margin-left: -10px;
		padding-left: 8px;
	}

	.empty-steps {
		padding: 6px 0;
		color: var(--ink-faint);
		font-size: var(--text-trace);
		font-style: italic;
	}

	.previous-row {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 44px;
		max-width: 100%;
		padding: 0 4px;
		margin-left: -4px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-faint);
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
	}
	.previous-row:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}
	.previous-row:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.row-container {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.tool-row {
		display: flex;
		width: 100%;
		min-height: 44px;
		min-width: 0;
		align-items: center;
		gap: 10px;
		background: transparent;
		border: none;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		font-size: 13px;
		color: inherit;
		cursor: pointer;
		text-align: left;
		user-select: none;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.tool-row:hover {
		background: var(--bg-hover);
	}

	.tool-row:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.row-icon-slot {
		display: grid;
		width: 16px;
		height: 16px;
		place-items: center;
		flex-shrink: 0;
		color: var(--ink-faint);
	}

	.fail-icon {
		display: inline-flex;
		align-items: center;
		color: var(--danger);
		--icon-size: 14px;
	}

	.row-label {
		flex-shrink: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-muted);
		font-weight: 500;
	}
	.tool-row.running .row-label {
		color: var(--ink);
	}

	.row-detail {
		min-width: 0;
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--ink-faint);
	}

	.row-error {
		min-width: 0;
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--danger);
	}

	.row-tail {
		margin-left: auto;
		display: flex;
		flex-shrink: 0;
		align-items: center;
		gap: 6px;
		padding-left: var(--space-2);
		font-family: var(--font-mono);
		font-size: 11.5px;
	}

	.row-meta {
		color: var(--ink-faint);
	}

	.row-meta.meta-fail {
		color: var(--danger);
		font-weight: 500;
	}

	.row-diff {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.inline-body {
		margin: var(--space-1) 0 var(--space-2) 26px;
		padding: var(--space-2) var(--space-3);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		font-size: var(--text-sm);
		user-select: text;
		min-width: 0;
		overflow-x: auto;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.error-reason-box {
		color: var(--danger);
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		font-weight: 500;
		padding: 2px 0;
		overflow-wrap: anywhere;
	}

	.todos-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.todo-item-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-sm);
		color: var(--ink-muted);
	}

	.fallback-detail {
		font-size: var(--text-mono);
		color: var(--ink-muted);
		white-space: pre-wrap;
		word-break: break-word;
	}
	.active-ops-banner {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 10px;
		margin: 6px 8px 10px;
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
	}

	.op-row {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-xs);
		color: var(--ink);
	}

	.op-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--ink-faint);
		flex-shrink: 0;
	}

	.op-dot.running {
		background: var(--brand);
	}

	.op-name {
		font-weight: 600;
	}

	.op-task, .op-label {
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
	}

	.op-status-badge {
		font-size: 10px;
		padding: 1px 5px;
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		color: var(--ink-muted);
	}
</style>
