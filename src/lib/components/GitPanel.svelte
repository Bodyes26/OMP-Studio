<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import {
		gitPanelCacheKey,
		readGitPanelSnapshot,
		writeGitPanelSnapshot,
		type GitPanelCommit,
		type GitPanelSnapshot,
		type GitPanelWorkingFile
	} from './gitPanelSnapshot.ts';
	const backend = useProjectBackend();
	const { invoke } = backend;
	import {
		IconArrowDown,
		IconArrowUp,
		IconCheck,
		IconChevronDown,
		IconClose,
		IconCloud,
		IconExternalLink,
		IconGitBranch,
		IconPlus
	} from '#lib/icons.ts';
	import { chatReveal } from '#lib/agent/motion.ts';
	import { Lingering, ROW_EXIT_MS } from '#lib/agent/motionState.svelte.ts';
	import GitStatusMark from '#lib/ui/GitStatusMark.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import PendingRestoreNotice from './PendingRestoreNotice.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { perfSpan } from '#lib/perf.ts';
	import { notifyGitStatusRefresh, type GitStatusRefreshDetail } from '#lib/stores/gitDiff.svelte.ts';
	import { pendingRestore } from '#lib/stores/pendingRestore.svelte.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
	import { normalizeProjectPath } from '#lib/stores/projects.svelte.ts';
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { createGitSafetyPoller } from '#lib/stores/gitPoll.ts';

	let {
		projectPath,
		onOpenWorkingDiff,
		onOpenCommitDiff
	}: {
		projectPath: string;
		onOpenWorkingDiff?: (path: string) => void;
		onOpenCommitDiff?: (path: string, hash: string, short: string) => void;
	} = $props();

	type CommitInfo = GitPanelCommit;
	type WorkingFile = GitPanelWorkingFile;

	// TM-6/D-TM4: alla riapertura della scheda il pannello parte dall'ultimo
	// stato noto di QUESTA macchina per QUESTO progetto, attenuato e con «in
	// lettura», invece del vuoto che sembrava «albero pulito».
	const cachedSnapshot = untrack(() => readGitPanelSnapshot(gitPanelCacheKey(backend.machine, projectPath)));
	let branch = $state(cachedSnapshot?.branch ?? '');
	let branches = $state(cachedSnapshot?.branches ?? []);
	let branchMenuOpen = $state(false);
	let newBranchName = $state('');
	let workingFiles = $state<WorkingFile[]>(cachedSnapshot?.workingFiles ?? []);
	let lastCommit = $state<CommitInfo | null>(cachedSnapshot?.lastCommit ?? null);
	let commits = $state<CommitInfo[]>(cachedSnapshot?.commits ?? []);
	let expandedCommit = $state<string | null>(null);
	let notRepo = $state(cachedSnapshot?.notRepo ?? false);
	let refreshError = $state<string | null>(null);
	let isRefreshing = $state(false);
	let actionError = $state<string | null>(null);
	let syncMessage = $state<string | null>(null);
	let showIncomingCommits = $state(false);
	/** Il primo esito fresco di questa scheda e' arrivato. */
	let freshLoaded = $state(false);
	let paintedKey = $state(untrack(() => gitPanelCacheKey(backend.machine, projectPath)));
	let checkoutTarget = $state<string | null>(null);
	let syncPhase = $state<'pull' | 'push' | 'sync' | 'fetch' | null>(null);

	function applySnapshot(snapshot: GitPanelSnapshot | null) {
		// Le righe arrivate dalla cache non sono nuove: nessuna animazione.
		knownWorking = null;
		knownCommits = null;
		freshKeys = new Set();
		branch = snapshot?.branch ?? '';
		branches = snapshot?.branches ?? [];
		workingFiles = snapshot?.workingFiles ?? [];
		lastCommit = snapshot?.lastCommit ?? null;
		commits = snapshot?.commits ?? [];
		notRepo = snapshot?.notRepo ?? false;
	}

	function persistSnapshot(key: string) {
		writeGitPanelSnapshot(key, {
			branch,
			branches,
			workingFiles,
			lastCommit,
			commits,
			notRepo
		});
	}

	// La scheda puo' restare montata mentre cambia il progetto (o la macchina).
	$effect(() => {
		const key = gitPanelCacheKey(backend.machine, projectPath);
		if (key === paintedKey) return;
		paintedKey = key;
		applySnapshot(readGitPanelSnapshot(key));
		freshLoaded = false;
	});

	// Righe nuove: chatReveal solo per le chiavi comparse dopo la prima lettura.
	// Montaggio, cambio scheda e cambio progetto ({#key}) restano fermi
	// (Still-Room Rule); il polling non rianima le righe gia' presenti.
	let knownWorking: Set<string> | null = null;
	let knownCommits: Set<string> | null = null;
	let freshKeys = $state(new Set<string>());

	function trackFresh(known: Set<string> | null, keys: string[], fresh: Set<string>): Set<string> {
		if (known) {
			for (const key of keys) if (!known.has(key)) fresh.add(key);
		}
		return new Set(keys);
	}

	const normalizedKey = $derived(normalizeProjectPath(projectPath).toLowerCase());
	// Avviso delle istantanee rimaste (COM-006): lo store lo accende dopo il
	// recupero automatico; «Più tardi» lo riduce al punto sulla scheda Git.
	const restoreState = $derived(pendingRestore.forPath(projectPath));
	const upstream = $derived(githubStore.upstreamByPath[normalizedKey] ?? null);
	const isSyncing = $derived(githubStore.isSyncingByPath[normalizedKey] ?? false);
	const actionsRuns = $derived(githubStore.actionsByPath[normalizedKey] ?? []);
	const latestAction = $derived(actionsRuns.length > 0 ? actionsRuns[0] : null);

	// R-MI-65: un push che GitHub rifiuterebbe non parte. Si legge origin
	// appena prima; se la branch e' indietro, il dialogo dice quanti commit
	// mancano e propone «Scarica e pubblica» (la stessa azione `sync`).
	let pushBehind = $state(0);
	let pushPromptOpen = $state(false);

	function phaseLabel(phase: 'pull' | 'push' | 'sync' | 'fetch'): string {
		if (phase === 'push') return m.tm_git_phase_push();
		if (phase === 'fetch') return m.tm_git_phase_fetch();
		if (phase === 'pull') return m.tm_git_phase_pull();
		return m.tm_git_phase_sync();
	}

	async function handleSync(action: 'pull' | 'push' | 'sync' | 'fetch') {
		// Un secondo clic durante il giro non ripete il lavoro.
		if (syncPhase !== null) return;
		syncMessage = null;
		actionError = null;
		syncPhase = action;
		try {
			const res = await githubStore.syncRepo(projectPath, action);
			syncMessage = res;
			await refresh('manual', true);
			notifyGitStatusRefresh(projectPath);
		} catch (e) {
			actionError = String(e);
		} finally {
			syncPhase = null;
		}
	}

	// Dopo un ripristino riuscito i file tornano nel working tree: la colonna
	// deve mostrarli subito, senza aspettare il giro del poller.
	async function restoreAndRefresh() {
		await pendingRestore.restore(projectPath);
		if (pendingRestore.forPath(projectPath)?.status === 'error') return;
		await refresh('manual', true);
		notifyGitStatusRefresh(projectPath);
	}

	async function requestPush() {
		if (syncPhase !== null) return;
		syncMessage = null;
		actionError = null;
		// Il pulsante dice la fase: prima scarica, poi pubblica.
		syncPhase = 'fetch';
		try {
			await githubStore.syncRepo(projectPath, 'fetch');
		} catch (e) {
			actionError = String(e);
			syncPhase = null;
			return;
		}
		const behind = githubStore.upstreamByPath[normalizedKey]?.behind ?? 0;
		syncPhase = null;
		if (behind > 0) {
			pushBehind = behind;
			pushPromptOpen = true;
			return;
		}
		await handleSync('push');
	}

	async function downloadAndPublish() {
		pushPromptOpen = false;
		await handleSync('sync');
	}
	function baseName(p: string): string {
		return p.split('/').pop() || p;
	}

	function dirName(p: string): string {
		const idx = p.lastIndexOf('/');
		return idx === -1 ? '' : p.slice(0, idx + 1);
	}

	function relTime(t: number): string {
		const seconds = Math.max(0, Math.floor(Date.now() / 1000 - t));
		if (seconds < 60) return i18n.formatRelativeTime(0, 'second');
		const minutes = Math.floor(seconds / 60);
		if (minutes < 60) return i18n.formatRelativeTime(-minutes, 'minute');
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return i18n.formatRelativeTime(-hours, 'hour');
		const days = Math.floor(hours / 24);
		if (days < 7) return i18n.formatRelativeTime(-days, 'day');
		return i18n.formatDate(t * 1000, { day: '2-digit', month: 'short' });
	}

	let lastRefreshedAt = 0;
	let panelEl = $state<HTMLDivElement | null>(null);

	// La barra laterale chiusa resta montata con `visibility: hidden`: il
	// pannello esiste ma nessuno ne legge lo stato CI.
	function isPanelVisible(el: HTMLElement | null): boolean {
		if (!el || document.visibilityState === 'hidden') return false;
		if (el.offsetWidth === 0 && el.offsetHeight === 0) return false;
		return getComputedStyle(el).visibility !== 'hidden';
	}

	async function refresh(
		reason: 'interval' | 'focus' | 'visible' | 'event' | 'boot' | 'manual' = 'boot',
		force = false
	) {
		const targetPath = projectPath;
		if (!targetPath) return;
		const targetKey = gitPanelCacheKey(backend.machine, targetPath);

		// Se non forzato, rispetta la soglia di 5 s per evitare tempeste di spawn git
		if (!force && Date.now() - lastRefreshedAt < 5000) {
			return;
		}

		const projectName = targetPath.split(/[/\\]/).filter(Boolean).pop() || targetPath;
		const end = perfSpan('poll', `gitpanel ${projectName} reason=${reason}`);
		refreshError = null;
		isRefreshing = true;
		try {
			// PF-G1: branch, stato dei file e righe per file vengono dallo stesso
			// stato del repository che leggono la tessera e l'albero; la storia
			// (ultimo commit e ultimi dieci) resta una lettura del pannello.
			const [snapshot, lastRes, recentRes] = await Promise.all([
				gitStateStore.load(targetPath, { machine: backend.machine, force }),
				invoke('git_last_commit', { projectPath: targetPath }),
				invoke('git_recent_commits', { projectPath: targetPath, limit: 10 })
			]);
			let b: string;
			let statuses: Record<string, string>;
			let nums: Record<string, { insertions: number | null; deletions: number | null }>;
			if (snapshot) {
				b = snapshot.branch || '';
				statuses = snapshot.statuses || {};
				nums = snapshot.numstat || {};
			} else {
				// Interruttore `gitWatch` o host senza stato unico: comandi di prima.
				const [branchRes, statusRes, numstatRes] = await Promise.all([
					invoke('git_current_branch', { projectPath: targetPath }),
					invoke('project_git_status', { projectPath: targetPath }),
					invoke('git_working_numstat', { projectPath: targetPath })
				]);
				b = (branchRes as string) || '';
				statuses = ((statusRes as { statuses: Record<string, string> })?.statuses) || {};
				nums = (numstatRes ?? {}) as Record<string, { insertions: number | null; deletions: number | null }>;
			}

			lastRefreshedAt = Date.now();

			// Scarta i risultati se nel frattempo e' stato selezionato un altro progetto
			if (projectPath !== targetPath) return;

			const last = (lastRes as CommitInfo | null) ?? null;
			const rec = (recentRes as CommitInfo[]) ?? [];

			// Se non c'e' branch e non ci sono commit ne' modifiche, la cartella non e' un repository
			if (!b && Object.keys(statuses).length === 0 && !last && rec.length === 0) {
				notRepo = true;
				branch = '';
				workingFiles = [];
				lastCommit = null;
				commits = [];
				persistSnapshot(targetKey);
				return;
			}

			notRepo = false;
			branch = b;
			const nextWorking = Object.entries(statuses)
				.map(([p, st]) => ({
					path: p,
					status: st,
					insertions: nums[p]?.insertions ?? null,
					deletions: nums[p]?.deletions ?? null
				}))
				.sort((a, b) => a.path.localeCompare(b.path));
			const fresh = new Set<string>();
			knownWorking = trackFresh(knownWorking, nextWorking.map((f) => f.path), fresh);
			knownCommits = trackFresh(knownCommits, rec.map((c) => c.hash), fresh);
			freshKeys = fresh;
			workingFiles = nextWorking;
			lastCommit = last;
			commits = rec;
			persistSnapshot(targetKey);
			void githubStore.loadUpstreamStatus(targetPath, force);
			// La CI passa dall'API di GitHub: solo a pannello visibile e con la
			// cadenza del cancello (60 s), tranne quando l'utente la chiede.
			if (reason === 'manual' || isPanelVisible(panelEl)) {
				void githubStore.loadActionsStatus(targetPath, b || undefined, { force: reason === 'manual' });
			}
		} catch (e) {
			if (projectPath !== targetPath) return;
			const msg = String(e);
			if (msg.toLowerCase().includes('not a git repository') || msg.toLowerCase().includes('non e\' un repository')) {
				notRepo = true;
				refreshError = null;
			} else {
				notRepo = false;
				refreshError = msg;
			}
		} finally {
			if (projectPath === targetPath) {
				isRefreshing = false;
				freshLoaded = true;
			}
			end();
		}
	}

	$effect(() => {
		if (!projectPath) return;
		void refresh('boot', true);
		void loadBranches();

		// PF-G2: anche il pannello e' un consumatore dello stato unico; i suoi
		// poll sono solo un controllo di sicurezza ogni cinque minuti (l'evento
		// `git://state` lo aggiorna prima).
		const poller = createGitSafetyPoller({
			run: (reason) => {
				// Controllo di sicurezza e fuoco rileggono per davvero (P0-1).
				void refresh(reason, true);
				if (reason === 'focus') void loadBranches();
			}
		});
		const onPollFocus = () => poller.notifyFocus();
		const onPollVisibility = () => poller.notifyVisibility();
		window.addEventListener('focus', onPollFocus);
		document.addEventListener('visibilitychange', onPollVisibility);

		const onGitRefresh = (event: Event) => {
			const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
			if (detail?.machine && detail.machine !== backend.machine) return;
			const target = detail?.projectPath;
			if (
				target &&
				normalizeProjectPath(target).toLowerCase() !== normalizeProjectPath(projectPath).toLowerCase()
			) {
				return;
			}
			void refresh('event', true);
			void loadBranches();
		};

		window.addEventListener('git-status-refresh', onGitRefresh);
		return () => {
			window.removeEventListener('git-status-refresh', onGitRefresh);
			window.removeEventListener('focus', onPollFocus);
			document.removeEventListener('visibilitychange', onPollVisibility);
			poller.stop();
		};
	});
	// I file del commit si piegano come le cartelle dell'albero: `Lingering`
	// tiene la lista in vita durante l'uscita a --dur-row, invece di farla
	// sparire di colpo mentre il chevron ruota.
	const commitLinger = new Lingering<string>(ROW_EXIT_MS);
	$effect(() => {
		commitLinger.update(expandedCommit ?? undefined);
	});
	onDestroy(() => commitLinger.dispose());

	function toggleCommit(hash: string) {
		expandedCommit = expandedCommit === hash ? null : hash;
	}

	async function loadBranches() {
		const targetPath = projectPath;
		if (!targetPath) return;
		try {
			const res = await invoke<{ name: string; current: boolean }[]>('git_branch_list', { projectPath: targetPath });
			if (projectPath !== targetPath) return;
			branches = res;
			const cur = branches.find((b) => b.current);
			if (cur) branch = cur.name;
			persistSnapshot(gitPanelCacheKey(backend.machine, targetPath));
		} catch {
			// Se il branch list fallisce o non e' git, svuotiamo la lista
			if (projectPath !== targetPath) return;
			branches = [];
			persistSnapshot(gitPanelCacheKey(backend.machine, targetPath));
		}
	}



	async function checkout(name: string) {
		// Il menu si chiude al clic: il bersaglio si legge nel trigger mentre
		// il cambio branch e la rilettura sono in corso.
		if (!name || checkoutTarget !== null || name === branch) return;
		actionError = null;
		branchMenuOpen = false;
		checkoutTarget = name;
		try {
			await invoke('git_branch_checkout', { projectPath, name });
			await refresh('manual', true);
			await loadBranches();
			notifyGitStatusRefresh(projectPath);
		} catch (e) {
			actionError = String(e);
		} finally {
			checkoutTarget = null;
		}
	}

	async function createBranch() {
		if (checkoutTarget !== null) return;
		const name = newBranchName.trim();
		if (!name) return;
		actionError = null;
		branchMenuOpen = false;
		checkoutTarget = name;
		try {
			await invoke('git_branch_create', { projectPath, name });
			newBranchName = '';
			await refresh('manual', true);
			await loadBranches();
			notifyGitStatusRefresh(projectPath);
		} catch (e) {
			actionError = String(e);
		} finally {
			checkoutTarget = null;
		}
	}
</script>

<div class="git-panel" bind:this={panelEl}>
	{#if restoreState && !restoreState.collapsed}
		<PendingRestoreNotice
			state={restoreState}
			onRestore={() => void restoreAndRefresh()}
			onLater={() => pendingRestore.later(projectPath)}
		/>
	{/if}
	{#if notRepo}
		<div class="empty">
			{m.git_no_repo()}
			{#if !freshLoaded}<span class="reading">· {m.tm_git_reading()}</span>{/if}
		</div>
	{:else if refreshError}
		<div class="git-error" role="alert">
			<span class="git-error-text" title={refreshError}>{m.ui_gitpanel_errore_git_dc97()} {refreshError}</span>
			<button type="button" class="retry-btn" onclick={() => void refresh('manual', true)}>{m.git_btn_retry()}</button>
		</div>
	{:else}
		<div class="git-top" class:stale={!freshLoaded}>
			<div class="branch-row">
				<MenuButton
					open={branchMenuOpen}
					ariaLabel={`${m.git_change_branch()}: ${checkoutTarget ?? (branch || '—')}`}
					tooltip={checkoutTarget ? m.tm_git_branch_switching({ branch: checkoutTarget }) : m.git_change_branch()}
					width="260px"
					className="branch-trigger"
					onToggle={() => (branchMenuOpen = !branchMenuOpen)}
					onClose={() => (branchMenuOpen = false)}
				>
					{#snippet trigger()}
						<span class="branch-icon" aria-hidden="true"><IconGitBranch /></span>
						<span class="branch-name">{checkoutTarget ?? (branch || '—')}</span>
						{#if checkoutTarget}
							<StatusMark status="running" />
						{/if}
						<span class="branch-caret" aria-hidden="true"><IconChevronDown /></span>
					{/snippet}
					{#each branches as b (b.name)}
						<button
							type="button"
							class="branch-item"
							role="menuitemradio"
							aria-checked={b.current}
							disabled={b.current || checkoutTarget !== null}
							onclick={() => checkout(b.name)}
						>
							<span class="branch-check" aria-hidden="true">{#if b.current}<IconCheck />{/if}</span>
							<span class="branch-item-name">{b.name}</span>
						</button>
					{/each}
					<div class="branch-new">
						<input
							class="ui-input branch-input"
							placeholder={m.ui_gitpanel_feature_nuova_idea_d0a3()}
							aria-label={m.git_btn_create_branch()}
							bind:value={newBranchName}
							onkeydown={(e) => {
								if (e.key === 'Enter') void createBranch();
							}}
						/>
						<Tooltip text={m.git_btn_create_branch()}>
							<button
								type="button"
								class="ui-button ui-button-secondary branch-create"
								aria-label={m.git_btn_create_branch()}
								onclick={() => void createBranch()}
							>
								<IconPlus />
							</button>
						</Tooltip>
					</div>
				</MenuButton>
			</div>

			{#if actionError}
				<div class="action-error" role="alert" title={actionError}>{actionError}</div>
			{/if}

			{#if upstream && upstream.isGit}
				<div class="sync-row">
					<div class="sync-info">
						{#if upstream.upstream}
							<span class="upstream-name" title={m.l10n_cmp_git_upstream_tracking_title({ name: upstream.upstream })}>
								<span class="upstream-icon" aria-hidden="true"><IconCloud /></span>
								{upstream.upstream}
							</span>
						{:else}
							<span class="upstream-none">{m.git_no_upstream()}</span>
						{/if}
						{#if upstream.ahead > 0 || upstream.behind > 0}
							<div class="divergence-pills">
								{#if upstream.behind > 0}
									<button
										type="button"
										class="div-pill clickable"
										aria-expanded={showIncomingCommits}
										onclick={() => (showIncomingCommits = !showIncomingCommits)}
										title={m.topbar_upstream_behind_tooltip({ count: upstream.behind })}
									>
										<IconArrowDown />{upstream.behind}
									</button>
								{/if}
								{#if upstream.ahead > 0}
									<span class="div-pill" title={m.topbar_upstream_ahead_tooltip({ count: upstream.ahead })}>
										<IconArrowUp />{upstream.ahead}
									</span>
								{/if}
							</div>
						{:else if upstream.upstream}
							<span class="sync-aligned"><IconCheck />{m.git_upstream_aligned()}</span>
						{/if}
					</div>

					<div class="sync-actions">
						{#if upstream.behind > 0 && upstream.ahead === 0}
							<button
								type="button"
								class="ui-button ui-button-primary btn-sync"
								onclick={() => handleSync('pull')}
								disabled={isSyncing || syncPhase !== null}
								title={syncPhase ? phaseLabel(syncPhase) : m.git_pull_title()}
							>
								{syncPhase ? phaseLabel(syncPhase) : isSyncing ? '…' : 'Pull'}
							</button>
						{:else if upstream.ahead > 0 && upstream.behind === 0}
							<button
								type="button"
								class="ui-button ui-button-primary btn-sync"
								onclick={() => void requestPush()}
								disabled={isSyncing || syncPhase !== null}
								title={syncPhase ? phaseLabel(syncPhase) : m.git_push_title()}
							>
								{syncPhase ? phaseLabel(syncPhase) : isSyncing ? '…' : 'Push'}
							</button>
						{:else if upstream.ahead > 0 && upstream.behind > 0}
							<button
								type="button"
								class="ui-button ui-button-primary btn-sync"
								onclick={() => handleSync('sync')}
								disabled={isSyncing || syncPhase !== null}
								title={syncPhase ? phaseLabel(syncPhase) : m.git_sync_title()}
							>
								{syncPhase ? phaseLabel(syncPhase) : isSyncing ? '…' : 'Sync'}
							</button>
						{:else}
							<button
								type="button"
								class="ui-button ui-button-secondary btn-sync"
								onclick={() => handleSync('fetch')}
								disabled={isSyncing || syncPhase !== null}
								title={syncPhase ? phaseLabel(syncPhase) : m.git_fetch_title()}
							>
								{syncPhase ? phaseLabel(syncPhase) : isSyncing ? '…' : 'Fetch'}
							</button>
						{/if}
					</div>
				</div>

				{#if syncMessage}
					<div class="sync-feedback">{syncMessage}</div>
				{/if}

				{#if showIncomingCommits && upstream.incomingCommits.length > 0}
					<div class="incoming-commits-list">
						<div class="incoming-head">{m.git_incoming_commits()}</div>
						{#each upstream.incomingCommits as c (c.hash)}
							<div class="incoming-commit-row" title={`${c.author} · ${c.date}`}>
								<span class="commit-hash">{c.shortHash}</span>
								<span class="commit-subject">{c.subject}</span>
								<span class="commit-date">{c.date}</span>
							</div>
						{/each}
					</div>
				{/if}

				{#if latestAction}
					{@const ci =
						latestAction.conclusion === 'success'
							? 'success'
							: latestAction.conclusion === 'failure'
								? 'failure'
								: 'running'}
					<div class="actions-status-row">
						<span class="ci-label">CI</span>
						<span class="ci-outcome {ci}">
							{#if ci === 'success'}
								<IconCheck />{m.git_ci_success()}
							{:else if ci === 'failure'}
								<IconClose />{m.git_ci_failure()}
							{:else}
								<StatusMark status="running" />{m.git_ci_running()}
							{/if}
						</span>
						<span class="ci-name" title={latestAction.name}>{latestAction.name}</span>
						<Tooltip text={m.git_open_on_github()}>
							<button
								type="button"
								class="ci-link"
								aria-label={m.git_open_on_github()}
								onclick={() => void openUrl(latestAction!.url)}
							>
								<IconExternalLink />
							</button>
						</Tooltip>
					</div>
				{/if}
			{/if}
		</div>

		<div class="section-label">
			{m.git_uncommitted()}
			{#if isRefreshing || !freshLoaded}<StatusMark status="running" />{/if}
			{#if !freshLoaded}<span class="reading">{m.tm_git_reading()}</span>{/if}
			{#if workingFiles.length > 0}<span class="count">{workingFiles.length}</span>{/if}
		</div>
		{#if !freshLoaded && workingFiles.length === 0}
			<div class="empty reading-row">{m.tm_git_reading()}</div>
		{:else if workingFiles.length === 0}
			<div class="empty">{m.git_clean_tree()}</div>
		{:else}
			{#each workingFiles as f (f.path)}
				<button
					type="button"
					class="file-row"
					class:stale={!freshLoaded}
					in:chatReveal={{ duration: freshKeys.has(f.path) ? undefined : 0 }}
					title={m.l10n_cmp_git_file_diff_head_title({ path: f.path })}
					onclick={() => onOpenWorkingDiff?.(f.path)}
				>
					<span class="file-status"><GitStatusMark status={f.status} /></span>
					<div class="file-info">
						<span class="file-name">{baseName(f.path)}</span>
						{#if dirName(f.path)}
							<span class="file-dir">{dirName(f.path)}</span>
						{/if}
					</div>
					{#if f.insertions !== null || f.deletions !== null}
						<span class="nums">
							{#if f.insertions}<span class="ins">+{f.insertions}</span>{/if}
							{#if f.deletions}<span class="del">−{f.deletions}</span>{/if}
						</span>
					{/if}
				</button>
			{/each}
		{/if}

		{#if lastCommit}
			<div class="section-label">{m.git_last_commit()}</div>
			<button
				type="button"
				class="commit-row"
				class:stale={!freshLoaded}
				aria-expanded={expandedCommit === lastCommit.hash}
				onclick={() => toggleCommit(lastCommit!.hash)}
				title={lastCommit.hash}
			>
				<span class="commit-chevron" class:expanded={expandedCommit === lastCommit.hash} aria-hidden="true">
					<IconChevronDown />
				</span>
				<div class="commit-info">
					<span class="commit-subject">{lastCommit.subject}</span>
					<div class="commit-meta">
						<span class="commit-hash">{lastCommit.short}</span>
						<span class="commit-author">· {lastCommit.author}</span>
						<span class="commit-time">· {relTime(lastCommit.time)}</span>
					</div>
				</div>
			</button>
			{#if commitLinger.shown === lastCommit.hash}
				<div
					class="commit-files"
					class:tray-in={!commitLinger.leaving}
					class:tray-out={commitLinger.leaving}
				>
					<div class="tray-fold-inner">
						{#each lastCommit.files as f (f.path)}
							<button
								type="button"
								class="file-row sub"
								title={m.l10n_cmp_git_commit_file_diff_title({ path: f.path })}
								onclick={() => onOpenCommitDiff?.(f.path, lastCommit!.hash, lastCommit!.short)}
							>
								<span class="file-status"><GitStatusMark status={f.status} /></span>
								<div class="file-info">
									<span class="file-name">{baseName(f.path)}</span>
									{#if dirName(f.path)}
										<span class="file-dir">{dirName(f.path)}</span>
									{/if}
								</div>
								{#if f.insertions !== null || f.deletions !== null}
									<span class="nums">
										{#if f.insertions}<span class="ins">+{f.insertions}</span>{/if}
										{#if f.deletions}<span class="del">−{f.deletions}</span>{/if}
									</span>
								{/if}
							</button>
						{/each}
					</div>
				</div>
			{/if}
		{/if}

		{#if commits.length > 1}
			<div class="section-label">{m.git_history()}</div>
			{#each commits.slice(1) as c (c.hash)}
				<button
					type="button"
					class="commit-row"
					class:stale={!freshLoaded}
					in:chatReveal={{ duration: freshKeys.has(c.hash) ? undefined : 0 }}
					aria-expanded={expandedCommit === c.hash}
					onclick={() => toggleCommit(c.hash)}
					title={c.hash}
				>
					<span class="commit-chevron" class:expanded={expandedCommit === c.hash} aria-hidden="true">
						<IconChevronDown />
					</span>
					<div class="commit-info">
						<span class="commit-subject">{c.subject}</span>
						<div class="commit-meta">
							<span class="commit-hash">{c.short}</span>
							<span class="commit-time">· {relTime(c.time)}</span>
						</div>
					</div>
				</button>
				{#if commitLinger.shown === c.hash}
					<div
						class="commit-files"
						class:tray-in={!commitLinger.leaving}
						class:tray-out={commitLinger.leaving}
					>
						<div class="tray-fold-inner">
							{#each c.files as f (f.path)}
								<button
									type="button"
									class="file-row sub"
									title={m.l10n_cmp_git_commit_file_diff_title({ path: f.path })}
									onclick={() => onOpenCommitDiff?.(f.path, c.hash, c.short)}
								>
									<span class="file-status"><GitStatusMark status={f.status} /></span>
									<div class="file-info">
										<span class="file-name">{baseName(f.path)}</span>
										{#if dirName(f.path)}
											<span class="file-dir">{dirName(f.path)}</span>
										{/if}
									</div>
									{#if f.insertions !== null || f.deletions !== null}
										<span class="nums">
											{#if f.insertions}<span class="ins">+{f.insertions}</span>{/if}
											{#if f.deletions}<span class="del">−{f.deletions}</span>{/if}
										</span>
									{/if}
								</button>
							{/each}
						</div>
					</div>
				{/if}
			{/each}
		{/if}
	{/if}
</div>

<!-- R-MI-65: il push non parte se GitHub lo rifiuterebbe. -->
<ConfirmDialog
	open={pushPromptOpen}
	title={m.git_push_behind_title()}
	message={m.git_push_behind_body({ count: pushBehind, branch: upstream?.branch ?? branch })}
	confirmLabel={m.git_push_behind_confirm()}
	onConfirm={() => void downloadAndPublish()}
	onCancel={() => (pushPromptOpen = false)}
/>

<style>
	.git-panel {
		padding: var(--space-2) 0 var(--space-4);
		font-family: var(--font-ui);
	}

	.git-top {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: 0 var(--space-2) var(--space-2);
		border-bottom: 1px solid var(--line);
		margin-bottom: var(--space-1);
	}

	/* Il trigger del menu branch occupa tutta la riga: MenuButton e Tooltip
	   nascono inline, qui si allargano. */
	.branch-row {
		display: flex;
		align-items: center;
		width: 100%;
	}

	.branch-row :global(.tooltip-wrapper),
	.branch-row :global(.menu-button-container) {
		flex: 1;
		min-width: 0;
	}

	.branch-row :global(.branch-trigger) {
		width: 100%;
		min-width: 0;
		height: 26px;
		padding: 0 var(--space-1);
		color: var(--ink);
	}

	.branch-icon,
	.branch-caret {
		display: inline-flex;
		color: var(--ink-faint);
	}

	.branch-caret {
		--icon-size: 12px;
		margin-left: auto;
	}

	.branch-name {
		min-width: 0;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Righe del menu branch: stesso passo delle righe di MenuButton. */
	.branch-item {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: 7px 8px;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		cursor: pointer;
		text-align: left;
		transition: var(--transition-control);
	}

	.branch-item:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.branch-item:disabled {
		cursor: default;
	}

	/* Il branch corrente e' disabilitato (non si puo' fare checkout di se
	   stesso) ma resta la voce attiva del menu: fondo --bg-hover fisso e nome
	   pieno, distinti dall'hover delle altre voci. */
	.branch-item[aria-checked='true'] {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.branch-item-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.branch-check {
		display: inline-flex;
		width: 12px;
		flex-shrink: 0;
		--icon-size: 12px;
		color: var(--brand-ink);
	}

	.branch-new {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-1) 0;
		border-top: 1px solid var(--line);
		margin-top: var(--space-1);
	}

	.branch-input {
		flex: 1;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
	}

	.branch-create {
		height: 30px;
		padding: 0 var(--space-2);
	}

	/* Errore d'azione: esito in testo meta, vicino ai controlli pertinenti. */
	.action-error {
		color: var(--danger);
		font-size: var(--text-meta);
		line-height: 1.3;
		word-break: break-word;
	}

	/* Area di sincronizzazione compatta e piatta, senza bordi a scheda. */
	.sync-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		min-width: 0;
	}

	.sync-info {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		flex: 1;
	}

	.upstream-name {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-muted);
		max-width: 120px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		--icon-size: 12px;
	}

	.upstream-icon {
		display: inline-flex;
		color: var(--ink-faint);
	}

	.upstream-none {
		font-size: var(--text-meta);
		color: var(--ink-faint);
		font-style: italic;
	}

	.sync-aligned {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-meta);
		color: var(--ink-muted);
		--icon-size: 12px;
	}

	.divergence-pills {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}

	/* Conteggi ahead/behind neutri: la freccia dice la direzione. */
	.div-pill {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		height: 18px;
		padding: 0 6px 0 4px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		--icon-size: 12px;
	}

	.div-pill.clickable {
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.div-pill.clickable:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.sync-actions {
		display: flex;
		align-items: center;
		flex-shrink: 0;
	}

	.btn-sync {
		height: 22px;
		padding: 0 var(--space-2);
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	.sync-feedback {
		font-size: var(--text-meta);
		color: var(--ink-muted);
		line-height: 1.3;
	}

	.incoming-commits-list {
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding-top: var(--space-1);
		border-top: 1px solid var(--line);
	}

	.incoming-head {
		font-size: var(--text-caption);
		font-weight: 500;
		color: var(--ink-muted);
	}

	.incoming-commit-row {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		font-size: var(--text-meta);
	}

	.commit-hash {
		font-family: var(--font-mono);
		color: var(--ink-faint);
		flex-shrink: 0;
	}

	.incoming-commit-row .commit-subject {
		font-size: var(--text-meta);
	}

	.actions-status-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-top: var(--space-1);
		border-top: 1px solid var(--line);
		font-size: var(--text-meta);
		min-width: 0;
	}

	.ci-label {
		font-weight: 500;
		color: var(--ink-muted);
		flex-shrink: 0;
	}

	/* Esito CI come testo con icona, mai una pillola piena. */
	.ci-outcome {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
		--icon-size: 12px;
	}

	.ci-outcome.success { color: var(--success); }
	.ci-outcome.failure { color: var(--danger); }
	.ci-outcome.running { color: var(--ink-muted); }

	.ci-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
	}

	.ci-link {
		display: flex;
		align-items: center;
		padding: 2px;
		background: none;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		flex-shrink: 0;
		transition: color var(--dur-fast) var(--ease-out);
	}

	.ci-link:hover {
		color: var(--ink);
	}

	/* Etichetta di sezione in frase: niente maiuscolo spaziato sotto le schede. */
	.section-label {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: var(--space-2) var(--space-2) var(--space-1);
		color: var(--ink-muted);
		font-size: var(--text-label);
		font-weight: 500;
	}

	.count {
		background: var(--bg-active);
		color: var(--ink-muted);
		border-radius: var(--radius-full);
		padding: 0 6px;
		line-height: 16px;
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	/* Righe file unificate per modifiche di lavoro e file di commit */
	.file-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: calc(100% - var(--space-2) * 2);
		margin: 1px var(--space-2);
		padding: 3px var(--space-1);
		min-height: 26px;
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink);
		cursor: pointer;
		text-align: left;
		transition: var(--transition-control);
	}

	.file-row:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	/* Sotto il puntatore il percorso sale di un gradino: l'hover non cambia
	   la gerarchia del contenuto, la rende soltanto leggibile. */
	.file-row:hover .file-dir {
		color: var(--ink-muted);
	}

	/* Fuoco piu' marcato dell'hover: si distingue anche quando le due cose
	   cadono sulla stessa riga. */
	.file-row:focus-visible,
	.commit-row:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
		background: var(--bg-active);
	}

	.file-row:disabled {
		cursor: default;
	}

	.file-row.sub {
		padding-left: var(--space-4);
	}

	.file-status {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 14px;
	}

	.file-info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		line-height: 1.25;
	}

	.file-name {
		font-size: var(--text-body);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.file-dir {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		line-height: 1.15;
	}

	.nums {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		flex-shrink: 0;
		display: inline-flex;
		gap: 4px;
		align-self: center;
	}

	/* Esito del diff: verde e rosso sempre con il segno + e −. */
	.ins { color: var(--success); }
	.del { color: var(--danger); }

	/* Righe commit piatte senza card né bordi impilati */
	.commit-row {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		width: calc(100% - var(--space-2) * 2);
		margin: 1px var(--space-2);
		padding: 4px var(--space-1);
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		cursor: pointer;
		text-align: left;
		transition: var(--transition-control);
	}

	/* Il commit aperto resta acceso fra un passaggio del mouse e l'altro:
	   una tinta quieta che non compete con l'hover. */
	.commit-row[aria-expanded='true']:not(:focus-visible) {
		background: color-mix(in srgb, var(--ink) 7%, transparent);
	}

	.commit-row:hover:not(:focus-visible) {
		background: var(--bg-hover);
	}

	.commit-row:hover .commit-chevron {
		color: var(--ink-muted);
	}

	.commit-chevron {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		margin-top: 2px;
		color: var(--ink-faint);
		--icon-size: 14px;
		flex-shrink: 0;
		transform: rotate(-90deg);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.commit-chevron.expanded {
		transform: rotate(0deg);
	}

	.commit-info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.commit-subject {
		color: var(--ink);
		font-size: var(--text-body);
		line-height: 1.25;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.commit-meta {
		color: var(--ink-faint);
		font-size: var(--text-meta);
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		line-height: 1.2;
	}

	/* La piega usa `grid-template-rows` delle classi globali tray: se la
	   superficie restasse flex, la regola locale vincerebbe e l'altezza non si
	   piegherebbe. Il flex resta sul contenuto interno. */
	.commit-files {
		--dur-tray: var(--dur-row);
	}

	.commit-files > .tray-fold-inner {
		display: flex;
		flex-direction: column;
	}

	.empty {
		padding: 2px var(--space-3);
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}

	/* TM-6/D-TM4: l'ultimo dato noto resta leggibile ma si vede che e' fermo. */
	.stale {
		opacity: 0.55;
	}

	.reading,
	.reading-row {
		color: var(--ink-faint);
		font-size: var(--text-meta);
	}

	.git-error {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-1) var(--space-2);
		padding: var(--space-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--danger);
		font-size: var(--text-meta);
	}

	.git-error-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
		min-width: 0;
	}

	.git-error .retry-btn {
		background: transparent;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		padding: 1px 6px;
		cursor: pointer;
		flex-shrink: 0;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.git-error .retry-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}
</style>
