<script lang="ts">
	/**
	 * Colonna unificata «Git e storico» (RAM-023): ricerca comune e viste
	 * Lavori, Sessioni e Commit. I lavori vengono dal Diario del progetto e
	 * sono collegati a sessioni e commit solo tramite le fonti esplicite
	 * citate; senza Diario o senza Git restano accessibili le altre viste.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { IconChevronRight, IconComment, IconCommit, IconNote, IconSearch } from '#lib/icons.ts';
	import Segmented, { type SegmentedOption } from '#lib/ui/Segmented.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { chatReveal, trayFold } from '#lib/agent/motion.ts';
	import { matchBands } from '#lib/matchBands.ts';
	import { phraseHits } from '#lib/textHits.ts';
	import SessionList from './SessionList.svelte';
	import type { CommitInfo } from './git/types.ts';
	import type { SessionCopy } from '#lib/agent/sessionCopies.ts';
	import { projectDocsStore } from '#lib/projectDocs/projectDocsStore.svelte.ts';
	import { onMount, untrack } from 'svelte';
	import {
		buildWorkHistory,
		matchesCommitQuery,
		matchesWorkQuery,
		type CommitHistoryItem,
		type HistorySessionRow,
		type WorkItem,
		type WorkSessionLink
	} from './workHistory.ts';

	type HistoryView = 'works' | 'sessions' | 'commits';

	let {
		projectPath,
		canAutomate,
		automationReason,
		currentSessionId,
		onResume,
		copies = [],
		pendingSessionId = null,
		commits = [],
		hasGit = false,
		onCommit = () => {},
		view = $bindable('works')
	}: {
		projectPath: string;
		canAutomate: boolean;
		automationReason: string;
		currentSessionId: string | null;
		onResume: (sessionId: string, machineId?: string) => void;
		copies?: SessionCopy[];
		pendingSessionId?: string | null;
		commits?: CommitInfo[];
		hasGit?: boolean;
		onCommit?: (hash: string) => void;
		view?: HistoryView;
	} = $props();

	let query = $state('');
	let searchRequest = $state(0);
	let expandedWorkId = $state<string | null>(null);
	let expandedCommitHash = $state<string | null>(null);
	/** Righe di sessione viste nello storico: arricchiscono i collegamenti del Diario. */
	let sessionCache = $state<Record<string, HistorySessionRow>>({});
	let diaryLoadedAt = 0;

	const docsView = $derived(projectDocsStore.view(projectPath));
	const diaryEntries = $derived(docsView.entries);
	const sessionRows = $derived(Object.values(sessionCache));
	const index = $derived(
		buildWorkHistory({ entries: diaryEntries, sessions: sessionRows, commits, hasGit })
	);

	const workLabels = $derived.by(() => {
		const labels: Record<string, string[]> = {};
		for (const [sessionId, works] of Object.entries(index.worksBySession)) {
			labels[sessionId] = works.map((work) => work.text);
		}
		return labels;
	});

	const viewOptions = $derived<SegmentedOption<HistoryView>[]>(
		hasGit
			? [
					{ value: 'works', label: m.work_history_view_works() },
					{ value: 'sessions', label: m.work_history_view_sessions() },
					{ value: 'commits', label: m.work_history_view_commits() }
				]
			: [
					{ value: 'works', label: m.work_history_view_works() },
					{ value: 'sessions', label: m.work_history_view_sessions() }
				]
	);

	const filteredWorks = $derived.by(() => {
		const q = query.trim();
		return index.works.filter((work) => matchesWorkQuery(work, q));
	});

	const groupedWorks = $derived.by(() => {
		const groups: { date: string; works: WorkItem[] }[] = [];
		for (const work of filteredWorks) {
			const last = groups[groups.length - 1];
			if (last && last.date === work.date) last.works.push(work);
			else groups.push({ date: work.date, works: [work] });
		}
		return groups;
	});

	const filteredCommits = $derived.by(() => {
		const q = query.trim();
		return index.commits.filter((item) => matchesCommitQuery(item, q));
	});

	$effect(() => {
		const path = projectPath;
		sessionCache = {};
		expandedWorkId = null;
		expandedCommitHash = null;
		if (!path) return;
		diaryLoadedAt = Date.now();
		untrack(() => {
			void projectDocsStore.load(path);
		});
	});

	$effect(() => {
		if (!hasGit && view === 'commits') view = 'sessions';
	});

	onMount(() => {
		const refresh = (event: Event) => {
			const detail = (event as CustomEvent<{ projectPath?: string }>).detail;
			if (!detail?.projectPath || detail.projectPath.toLowerCase() === projectPath.toLowerCase()) {
				diaryLoadedAt = Date.now();
				void projectDocsStore.load(projectPath);
			}
		};
		const onFocus = () => {
			if (!projectPath || Date.now() - diaryLoadedAt < 10_000) return;
			diaryLoadedAt = Date.now();
			void projectDocsStore.load(projectPath);
		};
		window.addEventListener('studio-sessions-refresh', refresh);
		window.addEventListener('focus', onFocus);
		return () => {
			window.removeEventListener('studio-sessions-refresh', refresh);
			window.removeEventListener('focus', onFocus);
		};
	});

	function handleSessionsLoaded(rows: HistorySessionRow[]) {
		const next = { ...sessionCache };
		let changed = false;
		for (const row of rows) {
			const key = `${row.machineId ?? ''}\0${row.entry.id}`;
			const previous = next[key];
			if (
				!previous ||
				previous.entry.title !== row.entry.title ||
				previous.entry.prompt !== row.entry.prompt ||
				previous.entry.created_at !== row.entry.created_at
			) {
				next[key] = row;
				changed = true;
			}
		}
		if (changed) sessionCache = next;
	}

	function handleSearch(event: SubmitEvent) {
		event.preventDefault();
		searchRequest += 1;
	}

	function toggleWork(id: string) {
		expandedWorkId = expandedWorkId === id ? null : id;
	}

	function toggleCommit(hash: string) {
		const key = hash.toLowerCase();
		expandedCommitHash = expandedCommitHash === key ? null : key;
	}

	function openWork(id: string) {
		view = 'works';
		expandedCommitHash = null;
		expandedWorkId = id;
	}

	function sessionLinkTitle(link: WorkSessionLink): string {
		if (!link.entry) return m.work_history_session_source({ id: link.sourceId });
		return link.entry.title || link.entry.prompt || m.session_list_untitled();
	}

	function isSessionCurrent(link: WorkSessionLink): boolean {
		return Boolean(currentSessionId) && (link.entry?.id === currentSessionId || link.id === currentSessionId);
	}

	function isSessionPending(link: WorkSessionLink): boolean {
		return Boolean(pendingSessionId) && (link.entry?.id === pendingSessionId || link.id === pendingSessionId);
	}

	function sessionLinkDisabled(link: WorkSessionLink): boolean {
		return !link.entry || !canAutomate || isSessionCurrent(link) || isSessionPending(link);
	}

	function sessionLinkTitleAttr(link: WorkSessionLink): string {
		if (!link.entry) return m.work_history_session_unresolved({ id: link.sourceId });
		if (!canAutomate) return automationReason;
		if (isSessionCurrent(link)) return m.work_history_session_current();
		if (isSessionPending(link)) return m.work_history_session_pending();
		return m.session_list_resume_title({ title: sessionLinkTitle(link) });
	}

	function openSession(link: WorkSessionLink) {
		if (!link.entry || sessionLinkDisabled(link)) return;
		onResume(link.entry.id, link.machineId);
	}

	function formatEntryDate(seconds: number): string {
		const date = new Date(seconds * 1000);
		const today = new Date();
		const sameDay = date.toDateString() === today.toDateString();
		return i18n.formatDate(
			date,
			sameDay ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' }
		);
	}

	function formatDiaryDate(value: string): string {
		const [year, month, day] = value.split('-').map(Number);
		const parsed = new Date(year, (month ?? 1) - 1, day ?? 1);
		const today = new Date();
		today.setHours(0, 0, 0, 0);
		const target = new Date(parsed);
		target.setHours(0, 0, 0, 0);
		const days = Math.round((today.getTime() - target.getTime()) / 86_400_000);
		if (days === 0) return m.session_list_group_today();
		if (days === 1) return m.session_list_group_yesterday();
		return i18n.formatDate(
			parsed,
			parsed.getFullYear() === today.getFullYear()
				? { day: 'numeric', month: 'long' }
				: { day: 'numeric', month: 'long', year: 'numeric' }
		);
	}

	function workCaption(work: WorkItem): string {
		const parts: string[] = [];
		if (work.detail) parts.push(work.detail);
		if (work.sessions.length > 0) {
			parts.push(
				work.sessions.length === 1
					? m.work_history_session_count_one()
					: m.work_history_session_count_many({ count: work.sessions.length })
			);
		}
		if (work.commits.length > 0) {
			parts.push(
				work.commits.length === 1
					? m.work_history_commit_count_one()
					: m.work_history_commit_count_many({ count: work.commits.length })
			);
		}
		return parts.length > 0 ? parts.join(' · ') : m.work_history_no_links();
	}

	function commitCaption(item: CommitHistoryItem): string {
		const parts = [item.short];
		if (item.author) parts.push(item.author);
		if (item.time !== null) parts.push(formatEntryDate(item.time));
		parts.push(
			item.works.length === 1
				? m.work_history_work_count_one()
				: m.work_history_work_count_many({ count: item.works.length })
		);
		return parts.join(' · ');
	}
</script>

{#snippet sessionLink(link: WorkSessionLink)}
	<button
		type="button"
		class="link-row"
		disabled={sessionLinkDisabled(link)}
		title={sessionLinkTitleAttr(link)}
		onclick={() => openSession(link)}
	>
		<IconComment />
		<span class="grow" use:matchBands={link.entry?.title || link.entry?.prompt ? phraseHits(query, sessionLinkTitle(link)) : []}>{sessionLinkTitle(link)}</span>
		{#if link.entry}
			<time>{formatEntryDate(link.entry.created_at)}</time>
		{:else}
			<span class="unresolved">{m.work_history_session_unresolved_short()}</span>
		{/if}
	</button>
{/snippet}

<div class="work-history">
	<form onsubmit={handleSearch} class="search-form">
		<label for="work-history-search" class="sr-only">{m.work_history_search_label()}</label>
		<div class="search-row">
			<span class="search-icon" aria-hidden="true"><IconSearch /></span>
			<input
				id="work-history-search"
				type="search"
				value={query}
				oninput={(event) => (query = (event.currentTarget as HTMLInputElement).value)}
				placeholder={m.work_history_search_placeholder()}
				aria-label={m.work_history_search_aria()}
			/>
		</div>
	</form>

	<div class="views-wrap">
		<Segmented
			options={viewOptions}
			value={view}
			fill
			ariaLabel={m.work_history_views_aria()}
			onChange={(val) => (view = val)}
		/>
	</div>

	<div class="sessions-pane" hidden={view !== 'sessions'}>
		<SessionList
			{projectPath}
			{canAutomate}
			{automationReason}
			{currentSessionId}
			{onResume}
			{copies}
			{pendingSessionId}
			bind:query
			showSearch={false}
			{searchRequest}
			{workLabels}
			onSessionsLoaded={handleSessionsLoaded}
		/>
	</div>

	{#if view === 'works'}
		<div class="list sw-dissolve" role="region" aria-label={m.work_history_works_aria()} aria-busy={docsView.status === 'loading'}>
			{#if docsView.status === 'loading' && diaryEntries.length === 0}
				<div class="loading-state" aria-live="polite">
					<StatusMark status="running" label={m.work_history_works_loading()} />
					<span class="loading-label">{m.work_history_works_loading()}</span>
				</div>
			{:else if docsView.status === 'error' && diaryEntries.length === 0}
				<div class="empty-works">
					<div class="msg error" role="alert">{m.work_history_works_error({ error: docsView.error ?? '' })}</div>
					<button type="button" class="ui-button ui-button-primary open-sessions" onclick={() => (view = 'sessions')}>
						<IconComment />
						{m.work_history_open_sessions()}
					</button>
				</div>
			{:else if diaryEntries.length === 0}
				<div class="empty-works">
					<p class="msg">{m.work_history_works_empty()}</p>
					<p class="msg hint">{m.work_history_works_empty_hint()}</p>
					<button type="button" class="ui-button ui-button-primary open-sessions" onclick={() => (view = 'sessions')}>
						<IconComment />
						{m.work_history_open_sessions()}
					</button>
				</div>
			{:else if filteredWorks.length === 0}
				<div class="msg">{m.work_history_works_no_match()}</div>
			{:else}
				{#each groupedWorks as group (group.date)}
					<section class="group" aria-labelledby={`work-group-${group.date}`}>
						<h3 class="group-label" id={`work-group-${group.date}`}>{formatDiaryDate(group.date)}</h3>
						<ul class="rows">
							{#each group.works as work (work.id)}
								{@const open = expandedWorkId === work.id}
								<li>
									<button
										type="button"
										class="entry"
										class:open
										aria-expanded={open}
										onclick={() => toggleWork(work.id)}
									>
										<span class="entry-icon" aria-hidden="true"><IconNote /></span>
										<span class="entry-body">
											<span class="entry-title" use:matchBands={phraseHits(query, work.text)}>{work.text}</span>
											<!-- Il dettaglio apre la didascalia: i suoi indici valgono anche li'. -->
											<small class="entry-meta" use:matchBands={phraseHits(query, work.detail ?? '')}>{workCaption(work)}</small>
										</span>
										<span class="chevron" class:open aria-hidden="true"><IconChevronRight /></span>
									</button>
									{#if open}
										<div class="links" transition:trayFold>
											{#each work.sessions as link (`s-${link.id}`)}
												{@render sessionLink(link)}
											{/each}
											{#each work.commits as link (`c-${link.hash}`)}
												{#if hasGit}
													<button
														type="button"
														class="link-row"
														title={m.work_history_open_commit({ hash: link.short || link.hash })}
														onclick={() => onCommit(link.hash)}
													>
														<IconCommit />
														<code use:matchBands={phraseHits(query, link.short || link.hash)}>{link.short || link.hash}</code>
														<span class="grow" use:matchBands={phraseHits(query, link.subject)}>{link.subject}</span>
													</button>
												{:else}
													<span class="link-row static">
														<IconCommit />
														<code use:matchBands={phraseHits(query, link.short || link.hash)}>{link.short || link.hash}</code>
														<span class="grow" use:matchBands={phraseHits(query, link.subject)}>{link.subject}</span>
													</span>
												{/if}
											{/each}
											{#if work.sessions.length === 0 && work.commits.length === 0}
												<p class="links-empty">{m.work_history_no_links()}</p>
											{/if}
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			{/if}
		</div>
	{:else if view === 'commits'}
		<div
			class="list sw-dissolve"
			role="region"
			aria-label={m.work_history_commits_aria()}
		>
			{#if !hasGit}
				<div class="msg">{m.work_history_commits_no_git()}</div>
			{:else if index.commits.length === 0}
				<div class="msg">{m.work_history_commits_empty()}</div>
			{:else if filteredCommits.length === 0}
				<div class="msg">{m.work_history_commits_no_match()}</div>
			{:else}
				<ul class="rows commit-rows">
					{#each filteredCommits as item (item.hash)}
						{@const key = item.hash.toLowerCase()}
						{@const open = expandedCommitHash === key}
						<!-- Un commit nuovo si vede arrivare; la ricerca filtra senza animare. -->
						<li class="commit-item" in:chatReveal={{ blur: 3, duration: query.trim() ? 0 : undefined }}>
							<div class="commit-line" class:open>
								<button
									type="button"
									class="entry commit-open"
									title={m.work_history_open_commit({ hash: item.short || item.hash })}
									onclick={() => onCommit(item.hash)}
								>
									<span class="entry-icon" aria-hidden="true"><IconCommit /></span>
									<span class="entry-body">
										<span class="entry-title" use:matchBands={phraseHits(query, item.subject || item.short)}>{item.subject || item.short}</span>
										<!-- Hash e autore aprono la didascalia: il resto il filtro non lo guarda. -->
										<small class="entry-meta" use:matchBands={phraseHits(query, [item.short, item.author].filter(Boolean).join(' · '))}>{commitCaption(item)}</small>
									</span>
								</button>
								<button
									type="button"
									class="expand-btn"
									aria-expanded={open}
									aria-label={m.work_history_commit_expand()}
									onclick={() => toggleCommit(item.hash)}
								>
									<span class="chevron" class:open aria-hidden="true"><IconChevronRight /></span>
								</button>
							</div>
							{#if open}
								<div class="links" transition:trayFold>
									{#if item.works.length > 0}
										<span class="links-label">{m.work_history_linked_works()}</span>
										{#each item.works as work (work.id)}
											<button type="button" class="link-row" onclick={() => openWork(work.id)}>
												<IconNote />
												<span class="grow" use:matchBands={phraseHits(query, work.text)}>{work.text}</span>
											</button>
										{/each}
									{/if}
									{#if item.sessions.length > 0}
										<span class="links-label">{m.work_history_linked_sessions()}</span>
										{#each item.sessions as link (`s-${link.id}`)}
											{@render sessionLink(link)}
										{/each}
									{/if}
									{#if item.works.length === 0 && item.sessions.length === 0}
										<p class="links-empty">{m.work_history_no_links()}</p>
									{/if}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
</div>

<style>
	.work-history {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
		background: var(--bg-base);
	}

	.search-form {
		padding: 0 var(--space-2) var(--space-2);
	}

	.search-row {
		--icon-size: 12px;
		height: 28px;
		padding: 0 var(--space-2);
		display: flex;
		align-items: center;
		gap: var(--space-1);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink-faint);
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.search-row:hover {
		border-color: var(--line-strong);
	}

	.search-row:focus-within {
		border-color: var(--brand);
	}

	.search-icon {
		display: flex;
		align-items: center;
		flex: 0 0 auto;
	}

	.search-row input {
		min-width: 0;
		flex: 1;
		padding: 0;
		border: 0;
		outline: 0;
		background: transparent;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-label);
	}

	.search-row input::placeholder {
		color: var(--ink-faint);
	}

	.views-wrap {
		padding: 0 var(--space-2) var(--space-2);
	}

	.sessions-pane {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
	}

	.sessions-pane[hidden] {
		display: none;
	}

	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		padding: 0 var(--space-1) var(--space-2);
	}

	.group-label {
		position: sticky;
		top: 0;
		z-index: 1;
		margin: 0;
		padding: var(--space-3) var(--space-2) var(--space-1);
		background: var(--bg-base);
		color: var(--ink-faint);
		font-size: var(--text-group-label);
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.group:first-child .group-label {
		padding-top: var(--space-1);
	}

	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.entry {
		width: 100%;
		padding: 9px var(--space-2);
		display: flex;
		align-items: flex-start;
		gap: 10px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.entry:hover {
		background: var(--bg-hover);
	}

	.entry:focus-visible,
	.link-row:focus-visible,
	.expand-btn:focus-visible,
	.open-sessions:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.entry:active {
		background: var(--bg-active);
	}

	.entry.open {
		background: var(--bg-raised);
	}

	.entry-icon {
		--icon-size: 15px;
		display: inline-flex;
		margin-top: 2px;
		color: var(--ink-muted);
	}

	.entry.open .entry-icon {
		color: var(--brand-ink);
	}

	.entry-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.entry-title {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-size: var(--text-body);
		line-height: 1.35;
	}

	.entry-meta {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.chevron {
		--icon-size: 13px;
		display: inline-flex;
		align-items: center;
		margin-top: 3px;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.chevron.open {
		transform: rotate(90deg);
	}

	.links {
		margin: 2px 6px 8px 23px;
		padding: 3px 0 3px 10px;
		border-left: 1px solid var(--line-strong);
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.links-label {
		padding: 5px 6px 2px;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.link-row {
		width: 100%;
		padding: 5px 6px;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-label);
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}

	.link-row:hover:not(:disabled):not(.static) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.link-row:disabled {
		cursor: default;
		opacity: 0.55;
	}

	.link-row.static {
		cursor: default;
	}

	.link-row :global(svg) {
		--icon-size: 14px;
		flex: 0 0 auto;
	}

	.link-row code {
		flex: 0 0 auto;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.link-row .grow {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.link-row time,
	.link-row .unresolved {
		flex: 0 0 auto;
		color: var(--ink-faint);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.links-empty {
		margin: 4px 6px;
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.commit-line {
		display: flex;
		align-items: stretch;
		gap: 1px;
		border-radius: var(--radius-md);
	}

	.commit-line.open {
		background: var(--bg-raised);
	}

	.commit-open {
		flex: 1;
		min-width: 0;
		border-radius: var(--radius-md) 0 0 var(--radius-md);
	}

	.commit-line.open .commit-open,
	.commit-line.open .expand-btn {
		background: transparent;
	}

	.expand-btn {
		flex: 0 0 auto;
		width: 34px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.expand-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.loading-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		padding: var(--space-6) var(--space-4);
		color: var(--ink-muted);
		text-align: center;
	}

	.loading-label {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		letter-spacing: 0.02em;
	}

	.msg {
		padding: var(--space-4) var(--space-3);
		color: var(--ink-faint);
		font-size: var(--text-label);
		line-height: 1.45;
	}

	.msg.hint {
		padding-top: 0;
	}

	.msg.error {
		margin: 0 var(--space-2);
		padding: var(--space-2);
		border-radius: var(--radius-md);
		background: var(--danger-dim);
		color: var(--ink);
	}

	.empty-works {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-1);
		padding-bottom: var(--space-3);
	}

	.open-sessions {
		margin: 0 var(--space-3);
	}
</style>
