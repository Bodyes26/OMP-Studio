<script lang="ts">
	/**
	 * Vista Git del popover progetti: solo un riepilogo in lettura (RAM-009).
	 *
	 * Checkout e pull vivono nella colonna Git, dove c'e' il contesto del ramo;
	 * qui restano nome del ramo, allineamento, file sporchi e stato della PR,
	 * con il rimando alla colonna.
	 */
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowDown, IconArrowUp, IconCheck, IconGitBranch } from '#lib/icons.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { gitApiFor, type PrInfo } from '#lib/git/api.ts';
	import { gitStateStore, type GitStatusRefreshDetail } from '#lib/stores/gitState.svelte.ts';
	import { projectStore, normalizeProjectPath, type Project } from '#lib/stores/projects.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';

	let { project, onClose }: { project: Project; onClose: () => void } = $props();

	const path = $derived(project.lane.workspacePath ?? project.canonicalProjectPath ?? '');
	const machine = $derived(project.machineId ?? LOCAL_MACHINE);
	const api = $derived(gitApiFor(machine));
	const snapshot = $derived(path ? gitStateStore.snapshotFor(path, machine) : null);
	const branch = $derived(snapshot?.branch ?? '');
	const upstream = $derived(snapshot?.upstream ?? null);
	const ahead = $derived(snapshot?.ahead ?? 0);
	const behind = $derived(snapshot?.behind ?? 0);
	const dirty = $derived(Object.keys(snapshot?.statuses ?? {}).length);

	let pr = $state<PrInfo | null>(null);
	let reading = $state(false);
	let error = $state<string | null>(null);

	let request = 0;
	async function read(target: string, owner: string, fresh = false) {
		const id = ++request;
		reading = true;
		error = null;
		pr = null;
		try {
			const state = await gitStateStore.load(target, { machine: owner, force: !fresh });
			if (id !== request) return;
			if (!state) {
				error = m.git_remote_status_error();
				return;
			}
			if (state.repoSlug && state.branch && state.upstream && !state.upstreamGone) {
				const status = await api.prStatus(target, state.branch).catch(() => null);
				if (id === request && state.branch === branch) pr = status;
			}
		} finally {
			if (id === request) reading = false;
		}
	}

	$effect(() => {
		const target = path;
		const owner = machine;
		if (!target) return;
		void untrack(() => read(target, owner));
		const onRefresh = (event: Event) => {
			const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
			if (detail?.projectPath && normalizeProjectPath(detail.projectPath).toLowerCase() !== normalizeProjectPath(target).toLowerCase()) {
				return;
			}
			if (detail?.machine && detail.machine !== machine) return;
			void read(target, owner, detail?.fresh);
		};
		window.addEventListener('git-status-refresh', onRefresh);
		return () => {
			request++;
			window.removeEventListener('git-status-refresh', onRefresh);
		};
	});

	function openGitColumn() {
		if (projectStore.activeProject?.id !== project.id) projectStore.setActive(project.id);
		onClose();
		window.dispatchEvent(new CustomEvent('studio-show-git'));
	}
</script>

<div class="git-summary">
	<div class="row">
		<span class="icon" aria-hidden="true"><IconGitBranch /></span>
		<span class="branch">{branch || '—'}</span>
	</div>

	{#if !path}
		<p class="reason">{m.project_tabs_git_no_project()}</p>
	{:else}
		{#if snapshot?.isGit}
		<div class="row counts">
			{#if upstream && snapshot.upstreamGone}
				<span class="muted">{m.gitcol_upstream_gone({ upstream })}</span>
			{:else if upstream}
				<span class="upstream" title={upstream}>{upstream}</span>
				{#if behind > 0}
					<span class="div"><IconArrowDown />{behind}</span>
				{/if}
				{#if ahead > 0}
					<span class="div"><IconArrowUp />{ahead}</span>
				{/if}
				{#if ahead === 0 && behind === 0}
					<span class="aligned"><IconCheck />{m.git_upstream_aligned()}</span>
				{/if}
			{:else}
				<span class="muted">{m.git_no_upstream()}</span>
			{/if}
		</div>

		<div class="row">
			{#if dirty > 0}
				<span class="dirty">{m.gitcol_popover_dirty({ count: dirty })}</span>
			{:else}
				<span class="muted">{m.gitcol_popover_clean()}</span>
			{/if}
			{#if reading}<StatusMark status="running" />{/if}
		</div>

		{#if pr}
			<div class="row pr-row">
				<span class="pr-number">{m.gitcol_pr_number({ number: pr.number })}</span>
				<span class="pr-state" class:merged={pr.state === 'merged'} class:closed={pr.state === 'closed'}>
					{pr.state === 'merged'
						? m.gitcol_pr_state_merged()
						: pr.state === 'closed'
							? m.gitcol_pr_state_closed()
							: m.gitcol_pr_state_open()}
				</span>
				{#if pr.draft}<span class="muted">{m.gitcol_pr_draft()}</span>{/if}
			</div>
		{/if}

		{:else if reading}
			<StatusMark status="running" />
		{:else if snapshot}
			<p class="reason">{m.git_no_repo()}</p>
		{/if}
		{#if error}<p class="reason error">{error}</p>{/if}

		<button type="button" class="ui-button ui-button-secondary open-column" onclick={openGitColumn}>
			{m.gitcol_open_git_column()}
		</button>
	{/if}
</div>

<style>
	.git-summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: var(--text-meta);
	}

	.icon {
		display: inline-flex;
		color: var(--ink-faint);
		--icon-size: 14px;
	}

	.branch {
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		font-weight: 600;
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.upstream {
		font-family: var(--font-mono);
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.div {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
		--icon-size: 12px;
	}

	.aligned {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		color: var(--ink-faint);
		--icon-size: 12px;
	}

	.muted {
		color: var(--ink-faint);
	}

	.dirty {
		color: var(--warn);
	}

	.pr-row {
		gap: var(--space-2);
	}

	.pr-number {
		font-family: var(--font-mono);
		color: var(--ink-muted);
	}

	.pr-state {
		color: var(--success);
	}

	.pr-state.merged { color: var(--brand-ink); }
	.pr-state.closed { color: var(--ink-faint); }

	.reason {
		margin: 0;
		font-size: var(--text-meta);
		color: var(--ink-faint);
		line-height: 1.35;
	}

	.reason.error {
		color: var(--danger);
	}

	.open-column {
		align-self: flex-start;
		height: 26px;
		padding: 0 var(--space-2);
		font-size: var(--text-caption);
	}
</style>
