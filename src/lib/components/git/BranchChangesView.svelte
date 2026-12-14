<!--
  BranchChangesView.svelte — file del ramo rispetto alla base, nella colonna Git.

  Mostra il diff three-dot sul merge-base (commit del ramo + lavoro non
  committato + non tracciati), raggruppato per cartella, con stato, +/- e
  indicatore del non committato. Un clic apre il diff rispetto alla base.
  La vista esiste solo con una base vera: su un ramo senza base, o sul ramo
  default che sarebbe la base di se stesso, non c'e' nulla da confrontare.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
	import { IconChevronRight, IconFolder, IconFolderOpen } from '#lib/icons.ts';
	import GitStatusMark from '#lib/ui/GitStatusMark.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { branchDiffStore } from '#lib/git/branchDiff.svelte.ts';
	import {
		baseName,
		buildBranchTree,
		hasBranchComparison,
		type BranchDiffOpenOptions,
		type TreeFile,
		type TreeNode
	} from '#lib/git/branchDiffTree.ts';
	import type { GitStatusRefreshDetail } from '#lib/stores/gitDiff.svelte.ts';
	import { normalizeProjectPath } from '#lib/utils/paths.ts';

	let {
		projectPath,
		machine,
		branch,
		baseRef,
		refreshToken = 0,
		onFileDiff
	}: {
		projectPath: string;
		machine: MachineId;
		branch: string;
		baseRef: string;
		/** Cambia a ogni «Aggiorna» esplicito della colonna Git. */
		refreshToken?: number;
		onFileDiff?: (path: string, options?: BranchDiffOpenOptions) => void;
	} = $props();

	// La base arriva dalla colonna Git: e' la stessa scelta mostrata nella
	// testata, cosi' il confronto e il menu della base non divergono.
	const comparable = $derived(hasBranchComparison(branch, baseRef));
	const branchState = $derived(branchDiffStore.stateFor(projectPath, machine));
	const diff = $derived(branchState?.diff ?? null);
	const mergeBase = $derived(diff?.mergeBase ?? null);
	const tree = $derived(diff && !diff.unavailable ? buildBranchTree(diff.files) : null);
	/** Cartelle chiuse: l'apertura e' il default, il diff di un ramo e' corto. */
	let collapsed = $state<Record<string, boolean>>({});

	function toggleDir(path: string) {
		collapsed = { ...collapsed, [path]: !collapsed[path] };
	}

	function reload() {
		if (!comparable) return;
		void branchDiffStore.load(projectPath, machine, branch, { baseRef, now: true });
	}

	function openDiff(file: TreeFile) {
		if (!onFileDiff) return;
		onFileDiff(file.path, {
			baseRev: mergeBase,
			// Solo commit: il disco puo' essere su un altro ramo, il lato
			// destro va letto dalla cima del ramo osservato.
			tipRev: file.committed && !file.working ? (diff?.branch ?? null) : null,
			oldPath: file.oldPath,
			deleted: file.status === 'D'
		});
	}

	function fileTitle(file: TreeFile): string {
		const stateLabel = file.working
			? file.committed
				? m.file_tree_branch_both()
				: m.file_tree_branch_working()
			: m.file_tree_branch_committed();
		const renamed = file.oldPath ? `${m.file_tree_branch_renamed_from({ path: file.oldPath })}\n` : '';
		return `${renamed}${stateLabel}\n${file.path}`;
	}

	// Prima lettura, cambio ramo e cambio base: lo store fonde le richieste
	// ravvicinate e usa la base scelta qui, non quella predefinita del backend.
	$effect(() => {
		const path = projectPath;
		const br = branch;
		const base = baseRef;
		if (!path || !hasBranchComparison(br, base)) return;
		void branchDiffStore.load(path, machine, br, { baseRef: base });
	});

	// «Aggiorna» della colonna e' un gesto esplicito: salta l'attesa dello
	// store, cosi' il confronto non resta indietro rispetto alle altre sezioni.
	// Il primo valore e' la fotografia del montaggio; poi cambia solo il gesto.
	// svelte-ignore state_referenced_locally
	let seenRefreshToken = refreshToken;
	$effect(() => {
		const token = refreshToken;
		if (token === seenRefreshToken) return;
		seenRefreshToken = token;
		if (hasBranchComparison(branch, baseRef)) {
			void branchDiffStore.load(projectPath, machine, branch, { baseRef, now: true });
		}
	});

	// Lo stato Git arriva gia' come `git-status-refresh` (anche dagli eventi
	// `git://state`, locali e remoti): la vista non parla col watcher.
	$effect(() => {
		const path = projectPath;
		const br = branch;
		const base = baseRef;
		if (!path || !hasBranchComparison(br, base)) return;
		const handleGitRefresh = (event: Event) => {
			const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
			if (detail?.machine && machine !== LOCAL_MACHINE && detail.machine !== machine) return;
			if (detail?.machine && machine === LOCAL_MACHINE && detail.machine !== LOCAL_MACHINE) return;
			const target = detail?.projectPath;
			if (
				target &&
				normalizeProjectPath(target).toLowerCase() !== normalizeProjectPath(path).toLowerCase()
			) {
				return;
			}
			void branchDiffStore.load(path, machine, br, { baseRef: base });
		};
		const handleFocus = () => {
			void branchDiffStore.load(path, machine, br, { baseRef: base });
		};
		window.addEventListener('git-status-refresh', handleGitRefresh);
		window.addEventListener('focus', handleFocus);
		return () => {
			window.removeEventListener('git-status-refresh', handleGitRefresh);
			window.removeEventListener('focus', handleFocus);
		};
	});
</script>

{#snippet nums(additions: number, deletions: number)}
	{#if additions || deletions}
		<span class="nums">
			{#if additions}<span class="ins">+{additions}</span>{/if}
			{#if deletions}<span class="del">−{deletions}</span>{/if}
		</span>
	{/if}
{/snippet}

{#snippet node(item: TreeNode, depth: number)}
	{#if item.kind === 'dir'}
		{@const open = !collapsed[item.path]}
		<button
			type="button"
			class="branch-row folder"
			style="padding-left: {depth * 12 + 6}px;"
			aria-expanded={open}
			title={m.file_tree_branch_folder_aria({ name: item.name })}
			onclick={() => toggleDir(item.path)}
		>
			<span class="chevron" class:open aria-hidden="true"><IconChevronRight /></span>
			<span class="type-icon folder" aria-hidden="true">
				{#if open}<IconFolderOpen />{:else}<IconFolder />{/if}
			</span>
			<span class="name">{item.name}</span>
			<span class="count">{item.fileCount}</span>
			{@render nums(item.additions, item.deletions)}
			<GitStatusMark status={item.status} dot description={m.file_tree_branch_folder_changes({ name: item.name })} />
		</button>
		{#if open}
			{#each item.children as child (child.path)}
				{@render node(child, depth + 1)}
			{/each}
		{/if}
	{:else}
		<button
			type="button"
			class="branch-row file"
			class:deleted={item.status === 'D'}
			style="padding-left: {depth * 12 + 22}px;"
			data-git={item.status.toLowerCase()}
			title={fileTitle(item)}
			onclick={() => openDiff(item)}
		>
			<GitStatusMark status={item.status} />
			{#if item.oldPath}
				<span class="old-name" aria-hidden="true">{baseName(item.oldPath)}</span>
				<span class="rename-arrow" aria-hidden="true">→</span>
			{/if}
			<span class="name">{item.name}</span>
			{#if item.working}
				<span class="work-dot" aria-hidden="true">•</span>
			{/if}
			{#if item.binary}
				<span class="binary">{m.file_tree_branch_binary()}</span>
			{:else}
				{@render nums(item.additions, item.deletions)}
			{/if}
		</button>
	{/if}
{/snippet}

{#if comparable}
	<div class="branch-changes">
		{#if !diff && branchState?.error}
			<div class="error-state" role="alert">
				<span>{m.file_tree_branch_error({ message: branchState?.error })}</span>
				<button type="button" class="retry-btn" onclick={reload}>{m.file_tree_retry()}</button>
			</div>
		{:else if !diff}
			<div class="loading-state">
				<StatusMark status="running" />
				<span>{m.common_loading()}</span>
			</div>
		{:else if diff.unavailable}
			<p class="empty-state">{m.file_tree_branch_unavailable({ reason: diff.unavailable })}</p>
		{:else}
			{#if branchState?.error}
				<div class="error-banner" role="alert">
					<span>{m.file_tree_branch_error({ message: branchState?.error })}</span>
					<button type="button" class="retry-btn" onclick={reload}>{m.file_tree_retry()}</button>
				</div>
			{/if}
			{#if tree && tree.fileCount > 0}
				<div class="branch-tree" role="group" aria-label={m.file_tree_branch_tree_aria({ branch })}>
					{#each tree.children as child (child.path)}
						{@render node(child, 0)}
					{/each}
				</div>
			{:else}
				<p class="empty-state">{m.file_tree_branch_empty()}</p>
			{/if}
		{/if}
	</div>
{/if}

<style>
	/* Incorporata nella colonna Git: non crea un secondo scroll, scorre la
	   colonna. Il confronto e' un blocco sotto la testata del ramo. */
	.branch-changes {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.branch-tree {
		display: flex;
		flex-direction: column;
		padding: 2px 0 var(--space-2);
	}

	.branch-row {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		height: 22px;
		background: transparent;
		border: none;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		text-align: left;
		padding-right: var(--space-2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		cursor: pointer;
		transition: var(--transition-control);
	}

	.branch-row:hover {
		background: var(--bg-hover);
	}

	.branch-row:focus-visible {
		background: var(--bg-active);
		outline-offset: -2px;
	}

	.chevron {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 12px;
		height: 12px;
		--icon-size: 12px;
		color: var(--ink-muted);
		flex-shrink: 0;
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.chevron.open {
		transform: rotate(90deg);
	}

	.type-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		flex-shrink: 0;
		color: var(--ink-muted);
	}

	.name {
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Eliminato: barrato come nelle decorazioni dello stato di lavoro. */
	.branch-row.deleted .name,
	.branch-row[data-git='d'] .name {
		color: var(--danger);
		text-decoration: line-through;
	}

	.branch-row[data-git='m'] .name {
		color: var(--warn);
	}

	.branch-row:is([data-git='a'], [data-git='u']) .name {
		color: var(--success);
	}

	.branch-row[data-git='r'] .name,
	.branch-row[data-git='c'] .name {
		color: var(--ink-muted);
	}

	.old-name {
		color: var(--ink-faint);
		text-decoration: line-through;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: var(--text-caption);
	}

	.rename-arrow {
		color: var(--ink-faint);
		flex-shrink: 0;
	}

	.count {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
		flex-shrink: 0;
	}

	/* Punto del non committato: distingue il lavoro del ramo da quello
	   ancora nella cartella, senza aggiungere un'altra lettera di stato. */
	.work-dot {
		color: var(--warn);
		font-size: var(--text-caption);
		line-height: 1;
		flex-shrink: 0;
	}

	.nums {
		margin-left: auto;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		flex-shrink: 0;
		display: inline-flex;
		gap: 4px;
	}

	.ins {
		color: var(--success);
	}

	.del {
		color: var(--danger);
	}

	.binary {
		margin-left: auto;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		color: var(--ink-faint);
		flex-shrink: 0;
	}

	.empty-state {
		margin: 0;
		padding: var(--space-2);
		color: var(--ink-faint);
		font-size: var(--text-xs);
		line-height: 1.35;
	}

	.loading-state {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2);
		color: var(--ink-faint);
		font-size: var(--text-xs);
	}

	.error-state,
	.error-banner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 3px var(--space-2);
		color: var(--danger);
		font-size: var(--text-xs);
		line-height: 1.3;
	}

	.error-state span,
	.error-banner span {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.retry-btn {
		background: transparent;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		padding: 1px 6px;
		cursor: pointer;
		flex-shrink: 0;
	}

	.retry-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}
</style>
