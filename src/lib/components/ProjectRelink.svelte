<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { projectStore, normalizeProjectPath, type Project } from '#lib/stores/projects.svelte.ts';
	import { projectRelink } from '#lib/stores/projectRelink.svelte.ts';
	import {
		buildRelinkSearchRequest,
		compareRelinkCandidate,
		hasRelinkScope,
		planRelinkFreeze,
		relinkPathKey,
		relinkRecoversQueue,
		type RelinkCandidate,
		type RelinkComparison,
		type RelinkIssue,
		type RelinkScopes,
		type RelinkTaskSnapshot,
		type RelinkVerdict
	} from '#lib/stores/projectRelink.ts';
	import { parseProjectTasksFile } from '#lib/stores/taskSerialization.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';
	import {
		IconArrowLeft,
		IconCheck,
		IconFolderOpen,
		IconRefresh,
		IconSearch,
		IconUndo,
		IconWarning
	} from '#lib/icons.ts';

	interface RelinkScan {
		candidates: RelinkCandidate[];
		scanned: number;
		truncated: boolean;
	}

	type Stage = 'list' | 'search' | 'preview' | 'done';

	let dialogOpen = $state(false);
	let stage = $state<Stage>('list');
	let selectedProjectId = $state<string | null>(null);
	let roots = $state<string[]>([]);
	let rootDraft = $state('');
	let browseOpen = $state(false);
	let scanning = $state(false);
	let scanError = $state<string | null>(null);
	let scan = $state<RelinkScan | null>(null);
	let selectedPath = $state<string | null>(null);
	let scopes = $state<RelinkScopes>({ tile: true, history: true, queue: true });
	let busy = $state(false);
	let actionError = $state<string | null>(null);
	let undoingId = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let lastRecordId = $state<string | null>(null);
	let queuedTasks = $state<RelinkTaskSnapshot[]>([]);
	let freezeLoaded = $state(false);
	// Ogni richiesta asincrona porta un token: una risposta arrivata dopo un
	// cambio progetto/candidato non deve aggiornare lo stato corrente (R-MI-100).
	let scanRequest = 0;
	let previewRequest = 0;

	const missing = $derived(projectStore.missingProjects);
	const activeRecords = $derived(projectRelink.activeRecords);
	const latestActive = $derived(activeRecords.length > 0 ? activeRecords[activeRecords.length - 1] : null);
	const targetProject = $derived(
		selectedProjectId ? projectStore.projects.find((project) => project.id === selectedProjectId) ?? null : null
	);
	const targetIdentity = $derived(targetProject ? projectStore.knownIdentityOf(targetProject) : null);
	const selectedCandidate = $derived(
		scan && selectedPath ? scan.candidates.find((candidate) => candidate.path === selectedPath) ?? null : null
	);
	const comparison = $derived<RelinkComparison | null>(
		selectedCandidate ? compareRelinkCandidate(targetIdentity, selectedCandidate) : null
	);
	const freezePlan = $derived(planRelinkFreeze(queuedTasks));
	const stripVisible = $derived(projectStore.ready && (missing.length > 0 || activeRecords.length > 0));

	/** Cartelle gia' note a Studio: aperte e chiuse nel catalogo locale. */
	const knownFolders = $derived.by(() => {
		const paths: string[] = [];
		for (const project of projectStore.localProjects) {
			if (!project.external && !project.labDraft && project.canonicalProjectPath) paths.push(project.canonicalProjectPath);
		}
		for (const meta of projectStore.registeredProjectMetadata) {
			if (meta.path) paths.push(meta.path);
		}
		return paths;
	});

	/** Percorsi gia' aperti come altre tessere: non si duplica una tessera. */
	const openElsewhere = $derived.by(() => {
		const map = new Map<string, string>();
		for (const project of projectStore.projects) {
			if (project.id === targetProject?.id || projectStore.isRemote(project) || project.external || project.labDraft || !project.canonicalProjectPath) continue;
			map.set(relinkPathKey(project.canonicalProjectPath), project.name);
		}
		return map;
	});

	const orderedCandidates = $derived.by(() => {
		if (!scan) return [];
		const rank: Record<RelinkVerdict, number> = {
			exact: 0,
			moved: 1,
			'other-clone': 2,
			'origin-only': 3,
			'other-repository': 4,
			'no-identity': 5
		};
		return scan.candidates
			.map((candidate) => ({
				candidate,
				comparison: compareRelinkCandidate(targetIdentity, candidate),
				busyWith: openElsewhere.get(relinkPathKey(candidate.path)) ?? null
			}))
			.sort((left, right) => {
				const leftUsable = left.comparison.selectable && !left.busyWith;
				const rightUsable = right.comparison.selectable && !right.busyWith;
				if (leftUsable !== rightUsable) return leftUsable ? -1 : 1;
				return rank[left.comparison.verdict] - rank[right.comparison.verdict]
					|| left.candidate.path.localeCompare(right.candidate.path);
			});
	});

	onMount(() => {
		void projectRelink.init();
		void projectStore.checkMissingProjects();
		const onFocus = () => { void projectStore.checkMissingProjects(); };
		window.addEventListener('focus', onFocus);
		return () => window.removeEventListener('focus', onFocus);
	});

	function resetSearchState() {
		scanRequest += 1;
		previewRequest += 1;
		scanning = false;
		scan = null;
		scanError = null;
		selectedPath = null;
		actionError = null;
		queuedTasks = [];
		freezeLoaded = false;
		browseOpen = false;
		rootDraft = '';
		scopes = { tile: true, history: true, queue: true };
	}

	function openDialog(projectId?: string) {
		dialogOpen = true;
		notice = null;
		actionError = null;
		lastRecordId = null;
		const target = projectId ? projectStore.projects.find((project) => project.id === projectId) : null;
		if (target) selectProject(target);
		else if (missing.length === 1 && activeRecords.length === 0) selectProject(missing[0]);
		else {
			selectedProjectId = null;
			stage = 'list';
		}
	}

	function closeDialog() {
		dialogOpen = false;
		browseOpen = false;
		busy = false;
	}

	function selectProject(project: Project) {
		selectedProjectId = project.id;
		resetSearchState();
		roots = projectStore.projectRoot ? [projectStore.projectRoot] : [];
		stage = 'search';
	}

	function verdictLabel(verdict: RelinkVerdict): string {
		switch (verdict) {
			case 'exact':
				return m.project_relink_verdict_exact();
			case 'moved':
				return m.project_relink_verdict_moved();
			case 'other-clone':
				return m.project_relink_verdict_other_clone();
			case 'origin-only':
				return m.project_relink_verdict_origin_only();
			case 'other-repository':
				return m.project_relink_verdict_other_repository();
			default:
				return m.project_relink_verdict_no_identity();
		}
	}

	function issueLabel(issue: RelinkIssue): string {
		switch (issue) {
			case 'repo-different':
				return m.project_relink_issue_repo_different();
			case 'root-different':
				return m.project_relink_issue_root_different();
			case 'root-unknown':
				return m.project_relink_issue_root_unknown();
			case 'branch-different':
				return m.project_relink_issue_branch_different();
			case 'branch-unknown':
				return m.project_relink_issue_branch_unknown();
			case 'commit-different':
				return m.project_relink_issue_commit_different();
			case 'commit-unknown':
				return m.project_relink_issue_commit_unknown();
			case 'origin-missing':
				return m.project_relink_issue_origin_missing();
			default:
				return m.project_relink_issue_no_identity();
		}
	}

	function shortCommit(value: string | null | undefined): string {
		const trimmed = typeof value === 'string' ? value.trim() : '';
		return trimmed ? trimmed.slice(0, 8) : m.project_relink_unknown();
	}

	function addRoot(path: string) {
		const trimmed = path.trim();
		if (!trimmed) return;
		const key = relinkPathKey(trimmed);
		if (roots.some((root) => relinkPathKey(root) === key)) return;
		roots = [...roots, trimmed];
		rootDraft = '';
	}

	function removeRoot(path: string) {
		roots = roots.filter((root) => root !== path);
	}

	function addDraftRoot() {
		addRoot(rootDraft);
	}

	function browserSelected(selection: { paths: string[] }) {
		for (const path of selection.paths) addRoot(path);
		browseOpen = false;
	}

	async function runScan() {
		if (!targetProject) return;
		const requestId = ++scanRequest;
		scanning = true;
		scanError = null;
		actionError = null;
		selectedPath = null;
		try {
			const request = buildRelinkSearchRequest({ knownFolders, roots });
			const result = await invoke<RelinkScan>('project_relink_scan', { request });
			if (requestId !== scanRequest) return;
			scan = result;
		} catch (error) {
			if (requestId !== scanRequest) return;
			scanError = m.project_relink_scan_failed({ error: String(error) });
			scan = null;
		} finally {
			if (requestId === scanRequest) scanning = false;
		}
	}

	function candidateBlocked(candidate: RelinkCandidate): string | null {
		if (comparisonFor(candidate).verdict === 'other-repository'
			|| comparisonFor(candidate).verdict === 'other-clone'
			|| comparisonFor(candidate).verdict === 'origin-only'
			|| comparisonFor(candidate).verdict === 'no-identity') {
			return 'not-selectable';
		}
		const key = relinkPathKey(candidate.path);
		const busyWith = openElsewhere.get(key);
		if (busyWith && key !== (targetProject?.canonicalProjectPath ? relinkPathKey(targetProject.canonicalProjectPath) : '')) {
			return m.project_relink_candidate_open_as({ name: busyWith });
		}
		if (targetProject?.canonicalProjectPath && key === relinkPathKey(targetProject.canonicalProjectPath)) {
			return m.project_relink_error_same_path();
		}
		return null;
	}

	function comparisonFor(candidate: RelinkCandidate): RelinkComparison {
		return compareRelinkCandidate(targetIdentity, candidate);
	}

	function selectCandidate(candidate: RelinkCandidate) {
		if (candidateBlocked(candidate)) return;
		selectedPath = candidate.path;
	}

	async function openPreview() {
		const candidate = selectedCandidate;
		if (!candidate || !comparison?.selectable) return;
		const candidatePath = candidate.path;
		const requestId = ++previewRequest;
		actionError = null;
		stage = 'preview';
		queuedTasks = [];
		freezeLoaded = false;
		try {
			const raw = await invoke<string>('project_tasks_read', { projectPath: candidatePath });
			if (requestId !== previewRequest) return;
			const tasks = parseProjectTasksFile(raw ?? '', normalizeProjectPath(candidatePath).toLowerCase());
			queuedTasks = tasks
				.filter((task) => task.status === 'queued')
				.map((task) => ({
					id: task.id,
					queued: true,
					scheduled: Boolean(task.schedule),
					alreadyManual: task.manualStartOnly === true
				}));
			freezeLoaded = true;
		} catch (error) {
			if (requestId !== previewRequest) return;
			actionError = errorText(error);
		}
	}

	function backToSearch() {
		previewRequest += 1;
		actionError = null;
		stage = 'search';
	}

	function errorText(error: unknown): string {
		const raw = error instanceof Error ? error.message : String(error);
		if (raw.includes('relink-path-in-use')) return m.project_relink_error_path_in_use();
		if (raw.includes('relink-no-scopes')) return m.project_relink_error_no_scopes();
		if (raw.includes('relink-same-path')) return m.project_relink_error_same_path();
		if (raw.includes('relink-path-missing')) return m.project_relink_error_path_missing();
		return m.project_relink_error_generic({ error: raw });
	}

	async function confirmRelink() {
		if (!targetProject || !selectedCandidate || !hasRelinkScope(scopes)) return;
		busy = true;
		actionError = null;
		try {
			const record = await projectRelink.applyRelink({
				projectId: targetProject.id,
				candidatePath: selectedCandidate.path,
				scopes: { ...scopes },
				confirmed: true
			});
			lastRecordId = record.id;
			stage = 'done';
		} catch (error) {
			actionError = errorText(error);
		} finally {
			busy = false;
		}
	}

	async function undoRelink(id: string) {
		undoingId = id;
		actionError = null;
		notice = null;
		try {
			const result = await projectRelink.undoRelink(id);
			notice = result.tileRestored ? m.project_relink_undone() : m.project_relink_undo_no_tile();
			if (lastRecordId === id) lastRecordId = null;
			if (stage === 'done') stage = 'list';
		} catch (error) {
			actionError = errorText(error);
		} finally {
			undoingId = null;
		}
	}

	function scopeSummary(record: { scopes: RelinkScopes }): string {
		const parts: string[] = [];
		if (record.scopes.tile) parts.push(m.project_relink_scope_tile());
		if (record.scopes.history) parts.push(m.project_relink_scope_history());
		if (record.scopes.queue) parts.push(m.project_relink_scope_queue());
		return parts.join(' · ');
	}
</script>

{#if stripVisible}
	<div class="relink-strip" role="status" aria-live="polite">
		<span class="strip-icon" aria-hidden="true"><IconWarning /></span>
		<span class="strip-text">
			{#if missing.length > 0}
				{#if missing.length === 1}
					{m.project_relink_strip_missing_one()}
				{:else}
					{m.project_relink_strip_missing_many({ count: missing.length })}
				{/if}
			{:else if activeRecords.length === 1}
				{m.project_relink_active_one()}
			{:else}
				{m.project_relink_active_many({ count: activeRecords.length })}
			{/if}
		</span>
		{#if notice}
			<span class="strip-notice">{notice}</span>
		{/if}
		{#if missing.length > 0}
			<button type="button" class="strip-btn ui-press" onclick={() => openDialog()}>
				{m.project_relink_strip_action()}
			</button>
		{/if}
		{#if latestActive}
			<button
				type="button"
				class="strip-btn ui-press"
				disabled={undoingId === latestActive.id}
				onclick={() => void undoRelink(latestActive.id)}
			>
				{undoingId === latestActive.id ? m.project_relink_undoing() : m.project_relink_undo()}
			</button>
		{/if}
	</div>
{/if}

<Dialog
	open={dialogOpen}
	title={m.project_relink_title()}
	onClose={closeDialog}
	dismissible={!busy}
	initialFocus=".relink-primary"
>
	{#snippet body()}
		{#if actionError}
			<p class="relink-error" role="alert">{actionError}</p>
		{/if}
		{#if notice}
			<p class="relink-notice" role="status">{notice}</p>
		{/if}

		{#if stage === 'list'}
			{#if missing.length === 0}
				<p class="relink-muted">{m.project_relink_no_missing()}</p>
			{:else}
				<p class="relink-muted">{m.project_relink_missing_hint()}</p>
				<div class="relink-list">
					{#each missing as project (project.id)}
						<button
							type="button"
							class="relink-project-row ui-press"
							onclick={() => selectProject(project)}
						>
							<span class="project-name">{project.name}</span>
							<span class="mono path">{project.canonicalProjectPath}</span>
						</button>
					{/each}
				</div>
			{/if}
			{#if activeRecords.length > 0}
				<h3 class="relink-subtitle">{m.project_relink_active_heading()}</h3>
				<div class="relink-list">
					{#each activeRecords as record (record.id)}
						<div class="relink-active-row">
							<span class="active-text">
								<span class="mono path">{record.oldPath}</span>
								<span class="active-arrow">→</span>
								<span class="mono path">{record.newPath}</span>
								<span class="active-scopes">{scopeSummary(record)}</span>
							</span>
							<button
								type="button"
								class="relink-secondary ui-press"
								disabled={undoingId === record.id}
								onclick={() => void undoRelink(record.id)}
							>
								<IconUndo />
								{undoingId === record.id ? m.project_relink_undoing() : m.project_relink_undo()}
							</button>
						</div>
					{/each}
				</div>
			{/if}

		{:else if stage === 'search' && targetProject}
			<button type="button" class="relink-back" onclick={() => (stage = 'list')}>
				<IconArrowLeft /> {m.project_relink_back()}
			</button>

			<div class="relink-project-head">
				<strong>{targetProject.name}</strong>
				<span class="mono path">{targetProject.canonicalProjectPath}</span>
			</div>

			<div class="relink-identity">
				<span class="identity-title">{m.project_relink_identity_heading()}</span>
				<span>{m.project_relink_repo()}: <span class="mono">{targetIdentity?.repoSlug || m.project_relink_unknown()}</span></span>
				<span>{m.project_relink_root_commit()}: <span class="mono">{shortCommit(targetIdentity?.rootCommit)}</span></span>
				<span>{m.project_relink_branch()}: <span class="mono">{targetIdentity?.branch || m.project_relink_unknown()}</span></span>
				<span>{m.project_relink_commit()}: <span class="mono">{shortCommit(targetIdentity?.headCommit)}</span></span>
			</div>

			<div class="roots-block">
				<div class="roots-head">
					<span class="identity-title">{m.project_relink_roots_label()}</span>
					<span class="relink-muted">{m.project_relink_roots_hint()}</span>
				</div>
				<div class="root-chips">
					{#each roots as root (root)}
						<span class="root-chip">
							<span class="mono">{root}</span>
							<button
								type="button"
								class="chip-remove ui-press"
								aria-label={m.project_relink_remove_root({ path: root })}
								onclick={() => removeRoot(root)}
							>×</button>
						</span>
					{/each}
				</div>
				<div class="root-add">
					<input
						class="ui-input"
						bind:value={rootDraft}
						onkeydown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addDraftRoot(); } }}
						placeholder={m.project_relink_root_placeholder()}
						aria-label={m.project_relink_add_root()}
					/>
					<button type="button" class="relink-secondary ui-press" onclick={addDraftRoot} disabled={!rootDraft.trim()}>
						{m.project_relink_add_root()}
					</button>
					<button type="button" class="relink-secondary ui-press" onclick={() => (browseOpen = !browseOpen)}>
						<IconFolderOpen />
						{m.project_relink_browse()}
					</button>
				</div>
				{#if browseOpen}
					<div class="root-browser">
						<PathBrowser
							mode="folders"
							startPath={projectStore.projectRoot}
							actionLabel={m.project_relink_add_root()}
							height={240}
							showMachine={false}
							onSelect={browserSelected}
							onCancel={() => (browseOpen = false)}
						/>
					</div>
				{/if}
			</div>

			<div class="scan-row">
				<button type="button" class="relink-primary ui-press" onclick={() => void runScan()} disabled={scanning}>
					{#if scanning}<span class="spin" aria-hidden="true"><IconRefresh /></span>{:else}<IconSearch />{/if}
					{scanning ? m.project_relink_searching() : m.project_relink_search()}
				</button>
			</div>
			{#if scanError}
				<p class="relink-error" role="alert">{scanError}</p>
			{/if}
			{#if scan?.truncated}
				<p class="relink-warning" role="status">{m.project_relink_truncated()}</p>
			{/if}
			{#if scan && orderedCandidates.length === 0}
				<p class="relink-muted" role="status">{m.project_relink_no_candidates()}</p>
			{/if}
			{#if orderedCandidates.length > 0}
				<h3 class="relink-subtitle">{m.project_relink_candidates()}</h3>
				<div class="candidate-list" role="radiogroup" aria-label={m.project_relink_candidates()}>
					{#each orderedCandidates as entry (entry.candidate.path)}
						{@const blocked = entry.busyWith
							? m.project_relink_candidate_open_as({ name: entry.busyWith })
							: !entry.comparison.selectable
								? m.project_relink_not_selectable()
								: null}
						<button
							type="button"
							class="candidate"
							class:selected={selectedPath === entry.candidate.path}
							class:blocked={Boolean(blocked)}
							role="radio"
							aria-checked={selectedPath === entry.candidate.path}
							aria-disabled={Boolean(blocked)}
							disabled={Boolean(blocked)}
							onclick={() => selectCandidate(entry.candidate)}
						>
							<span class="candidate-mark" aria-hidden="true">
								{#if selectedPath === entry.candidate.path}<IconCheck />{/if}
							</span>
							<span class="candidate-main">
								<span class="candidate-head">
									<strong>{entry.candidate.name}</strong>
									<span class="verdict" data-verdict={entry.comparison.verdict}>
										{verdictLabel(entry.comparison.verdict)}
									</span>
								</span>
								<span class="mono path">{entry.candidate.path}</span>
								<span class="candidate-meta">
									<span>{entry.candidate.repoSlug || m.project_relink_unknown()}</span>
									<span>{entry.candidate.branch || m.project_relink_unknown()}</span>
									<span class="mono">{shortCommit(entry.candidate.headCommit)}</span>
								</span>
								{#if entry.comparison.issues.length > 0}
									<span class="candidate-issues">
										{#each entry.comparison.issues as issue (issue)}<span>{issueLabel(issue)}</span>{/each}
									</span>
								{/if}
								{#if blocked}<span class="candidate-blocked">{blocked}</span>{/if}
							</span>
						</button>
					{/each}
				</div>
			{/if}

		{:else if stage === 'preview' && targetProject && selectedCandidate && comparison}
			<button type="button" class="relink-back" onclick={backToSearch} disabled={busy}>
				<IconArrowLeft /> {m.project_relink_back()}
			</button>
			<h3 class="relink-subtitle">{m.project_relink_preview_title()}</h3>

			<div class="relink-identity">
				<span><span class="identity-title">{m.project_relink_target_path()}</span> <span class="mono path">{targetProject.canonicalProjectPath}</span></span>
				<span><span class="identity-title">{m.project_relink_new_path()}</span> <span class="mono path">{selectedCandidate.path}</span></span>
				<span>{m.project_relink_repo()}: <span class="mono">{selectedCandidate.repoSlug || m.project_relink_unknown()}</span></span>
				<span>{m.project_relink_branch()}: <span class="mono">{selectedCandidate.branch || m.project_relink_unknown()}</span></span>
				<span>{m.project_relink_commit()}: <span class="mono">{shortCommit(selectedCandidate.headCommit)}</span></span>
				<span class="verdict" data-verdict={comparison.verdict}>{verdictLabel(comparison.verdict)}</span>
				{#if comparison.issues.length > 0}
					<span class="candidate-issues">
						{#each comparison.issues as issue (issue)}<span>{issueLabel(issue)}</span>{/each}
					</span>
				{/if}
			</div>

			<div class="scope-list">
				<label class="scope-row">
					<input type="checkbox" bind:checked={scopes.tile} />
					<span>
						<strong>{m.project_relink_scope_tile()}</strong>
						<span class="relink-muted">{m.project_relink_scope_tile_detail()}</span>
					</span>
				</label>
				<label class="scope-row">
					<input type="checkbox" bind:checked={scopes.history} />
					<span>
						<strong>{m.project_relink_scope_history()}</strong>
						<span class="relink-muted">{m.project_relink_scope_history_detail()}</span>
					</span>
				</label>
				<label class="scope-row">
					<input type="checkbox" bind:checked={scopes.queue} />
					<span>
						<strong>{m.project_relink_scope_queue()}</strong>
						<span class="relink-muted">{m.project_relink_scope_queue_detail()}</span>
					</span>
				</label>
			</div>

			{#if !scopes.tile}
				<p class="relink-muted">{m.project_relink_preview_no_tile()}</p>
			{/if}
			{#if relinkRecoversQueue(scopes) && freezeLoaded}
				{#if freezePlan.freezeIds.length > 0}
					<p class="relink-warning">{m.project_relink_freeze_note({ count: freezePlan.freezeIds.length })}</p>
				{:else}
					<p class="relink-muted">{m.project_relink_freeze_note_zero()}</p>
				{/if}
			{/if}
			<p class="relink-muted">{m.project_relink_no_repo_change()}</p>
			<p class="relink-muted">{m.project_relink_confirm_hint()}</p>

		{:else if stage === 'done'}
			<div class="relink-done">
				<span class="done-icon" aria-hidden="true"><IconCheck /></span>
				<div>
					<h3>{m.project_relink_done_title()}</h3>
					<p class="relink-muted">{m.project_relink_done_detail()}</p>
				</div>
			</div>
		{/if}
	{/snippet}

	{#snippet footer()}
		{#if stage === 'preview'}
			<button type="button" class="relink-secondary ui-press" onclick={backToSearch} disabled={busy}>
				{m.project_relink_back()}
			</button>
			<button
				type="button"
				class="relink-primary ui-press"
				disabled={busy || !hasRelinkScope(scopes) || !comparison?.selectable || (relinkRecoversQueue(scopes) && !freezeLoaded)}
				onclick={() => void confirmRelink()}
			>
				{busy ? m.project_relink_applying() : m.project_relink_confirm()}
			</button>
		{:else if stage === 'search'}
			{#if selectedCandidate && comparison?.selectable && !candidateBlocked(selectedCandidate)}
				<button type="button" class="relink-primary ui-press" onclick={() => void openPreview()}>
					{m.project_relink_preview()}
				</button>
			{/if}
		{:else if stage === 'done'}
			{#if lastRecordId}
				<button
					type="button"
					class="relink-secondary ui-press"
					disabled={undoingId === lastRecordId}
					onclick={() => void undoRelink(lastRecordId!)}
				>
					<IconUndo />
					{undoingId === lastRecordId ? m.project_relink_undoing() : m.project_relink_undo()}
				</button>
			{/if}
			<button type="button" class="relink-primary ui-press" onclick={closeDialog}>{m.project_relink_close()}</button>
		{:else}
			<button type="button" class="relink-secondary ui-press" onclick={closeDialog}>{m.project_relink_close()}</button>
		{/if}
	{/snippet}
</Dialog>

<style>
	.relink-strip {
		display: flex;
		align-items: center;
		gap: var(--space-2, 8px);
		min-height: 30px;
		padding: 4px var(--space-3, 12px);
		border-bottom: 1px solid var(--line);
		background: color-mix(in oklch, var(--warn) 10%, var(--bg-sunken));
		color: var(--ink);
		font-size: var(--text-label, 12px);
		flex: none;
	}
	.strip-icon {
		display: inline-flex;
		color: var(--warn);
		flex: none;
		--icon-size: 14px;
	}
	.strip-text {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.strip-notice {
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.strip-btn {
		flex: none;
		padding: 3px 9px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm, 5px);
		background: transparent;
		color: var(--ink);
		font: inherit;
		cursor: pointer;
	}
	.strip-btn:hover:not(:disabled) { background: var(--bg-hover); }
	.strip-btn:disabled { color: var(--ink-faint); cursor: default; }

	.relink-error { margin: 0; color: var(--danger); font-size: var(--text-label, 12px); }
	.relink-notice { margin: 0; color: var(--ink-muted); font-size: var(--text-label, 12px); }
	.relink-muted { color: var(--ink-muted); font-size: var(--text-label, 12px); margin: 0; }
	.relink-warning { margin: 0; color: var(--warn); font-size: var(--text-label, 12px); }
	.path { overflow-wrap: anywhere; }
	.mono { font-family: var(--font-mono); font-size: var(--text-caption, 11px); }
	.relink-subtitle {
		margin: 4px 0 0;
		font-size: var(--text-label, 12px);
		font-weight: 600;
		letter-spacing: .04em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}
	.relink-back {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		align-self: flex-start;
		padding: 2px 0;
		border: 0;
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-label, 12px);
		cursor: pointer;
		--icon-size: 13px;
	}
	.relink-back:hover { color: var(--ink); }
	.relink-project-head { display: flex; flex-direction: column; gap: 2px; }
	.relink-identity {
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding: 9px 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 8px);
		background: var(--bg-sunken);
		font-size: var(--text-label, 12px);
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}
	.relink-identity .identity-title { color: var(--ink); }
	.identity-title { font-weight: 600; font-size: var(--text-caption, 11px); color: var(--ink-faint); text-transform: uppercase; letter-spacing: .04em; }
	.roots-block { display: flex; flex-direction: column; gap: 6px; }
	.roots-head { display: flex; flex-direction: column; gap: 2px; }
	.root-chips { display: flex; flex-wrap: wrap; gap: 5px; }
	.root-chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		max-width: 100%;
		padding: 2px 3px 2px 7px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm, 5px);
		background: var(--bg-sunken);
		font-size: var(--text-caption, 11px);
	}
	.root-chip .mono { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.chip-remove {
		width: 18px;
		height: 18px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm, 5px);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		line-height: 1;
	}
	.chip-remove:hover { background: var(--bg-hover); color: var(--ink); }
	.root-add { display: flex; gap: 6px; align-items: center; }
	.root-add .ui-input { flex: 1; min-width: 0; font-size: var(--text-label, 12px); padding: 5px 8px; }
	.root-browser { border: 1px solid var(--line); border-radius: var(--radius-md, 8px); overflow: hidden; }
	.scan-row { display: flex; gap: 8px; }
	.relink-primary, .relink-secondary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		min-height: 30px;
		padding: 5px 11px;
		border-radius: var(--radius-sm, 5px);
		font: 550 var(--text-label, 12px)/1.2 var(--font-ui);
		cursor: pointer;
		--icon-size: 14px;
	}
	.relink-primary {
		border: 1px solid var(--ink);
		background: var(--ink);
		color: var(--bg-sunken);
	}
	.relink-secondary {
		border: 1px solid var(--line-strong);
		background: transparent;
		color: var(--ink);
	}
	.relink-primary:hover:not(:disabled), .relink-secondary:hover:not(:disabled) { filter: brightness(1.05); background-color: var(--bg-hover); }
	.relink-secondary:hover:not(:disabled) { background: var(--bg-hover); }
	.relink-primary:disabled, .relink-secondary:disabled { opacity: .45; cursor: default; }
	.relink-list { display: flex; flex-direction: column; gap: 4px; }
	.relink-project-row {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 7px 9px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 8px);
		background: var(--bg-sunken);
		color: var(--ink);
		text-align: left;
		font: inherit;
		cursor: pointer;
	}
	.relink-project-row:hover { background: var(--bg-hover); border-color: var(--line-strong); }
	.project-name { font-weight: 550; font-size: var(--text-body, 13px); }
	.relink-project-row .path { color: var(--ink-muted); }
	.relink-active-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 8px);
		background: var(--bg-sunken);
	}
	.active-text { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; min-width: 0; flex: 1; }
	.active-arrow { color: var(--ink-faint); }
	.active-scopes { flex-basis: 100%; color: var(--ink-faint); font-size: var(--text-caption, 11px); }
	.candidate-list { display: flex; flex-direction: column; gap: 5px; }
	.candidate {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 9px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 8px);
		background: var(--bg-sunken);
		color: var(--ink);
		text-align: left;
		font: inherit;
		cursor: pointer;
	}
	.candidate:hover:not(.blocked) { border-color: var(--line-strong); background: var(--bg-hover); }
	.candidate.selected { border-color: var(--brand); box-shadow: 0 0 0 1px var(--brand) inset; }
	.candidate.blocked { cursor: default; opacity: .72; }
	.candidate-mark {
		display: grid;
		place-items: center;
		flex: none;
		width: 16px;
		height: 16px;
		margin-top: 1px;
		border: 1.5px solid var(--ink-faint);
		border-radius: var(--radius-full, 999px);
		--icon-size: 11px;
	}
	.candidate.selected .candidate-mark { border-color: var(--brand); background: var(--brand); color: var(--bg-base); }
	.candidate-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
	.candidate-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
	.candidate-head strong { font-size: var(--text-body, 13px); font-weight: 550; }
	.candidate .path { color: var(--ink-muted); }
	.candidate-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; color: var(--ink-muted); font-size: var(--text-caption, 11px); }
	.candidate-issues { display: flex; flex-wrap: wrap; gap: 4px 8px; color: var(--warn); font-size: var(--text-caption, 11px); }
	.candidate-blocked { color: var(--ink-faint); font-size: var(--text-caption, 11px); }
	.verdict {
		padding: 1px 6px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full, 999px);
		color: var(--ink-muted);
		font-size: var(--text-caption, 11px);
	}
	.verdict[data-verdict='exact'] { color: var(--ink); border-color: var(--line-strong); }
	.verdict[data-verdict='moved'] { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
	.scope-list { display: flex; flex-direction: column; gap: 5px; }
	.scope-row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 7px 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md, 8px);
		cursor: pointer;
	}
	.scope-row:hover { background: var(--bg-hover); }
	.scope-row input { margin: 2px 0 0; }
	.scope-row > span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.scope-row strong { font-size: var(--text-label, 12px); font-weight: 550; }
	.relink-done { display: flex; align-items: flex-start; gap: 10px; }
	.done-icon {
		display: grid;
		place-items: center;
		flex: none;
		width: 26px;
		height: 26px;
		border-radius: var(--radius-full, 999px);
		background: var(--bg-active);
		color: var(--ink);
		--icon-size: 15px;
	}
	.relink-done h3 { margin: 0 0 2px; font-size: 15px; font-weight: 550; }
	.spin { display: inline-flex; animation: relink-spin 1s linear infinite; }
	@keyframes relink-spin { to { transform: rotate(360deg); } }
	@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
</style>
