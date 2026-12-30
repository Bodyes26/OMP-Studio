<script lang="ts">
	// Pannello completo dei rami (RAM-005): la barra mostra il working set, qui
	// ci sono tutti i rami locali, i worktree, i remoti di ogni remote, gli
	// integrati e quelli delle altre macchine. La ricerca e il filtro non
	// cambiano il modello: aprono sempre con l'algoritmo del clic (RAM-004).
	import { m } from '#lib/paraglide/messages.js';
	import Dialog from '#lib/ui/Dialog.svelte';
	import ContextMenu from './ContextMenu.svelte';
	import { ContextMenuState, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import { IconCheck, IconEyeOff, IconGitBranch, IconPin, IconViewPreview } from '#lib/icons.ts';
	import type { BranchOverview, BranchInfo, RemoteBranchInfo } from '#lib/git/api.ts';
	import { formatRelativeDate } from '#lib/lanes/laneActions.ts';
	import type { ClosedBranch } from '#lib/lanes/closedBranches.svelte.ts';
	import type { PeerBranchInput } from '#lib/lanes/branchPills.ts';
	import { matchBands } from '#lib/matchBands.ts';
	import { phraseHits, type TextHit } from '#lib/textHits.ts';

	let {
		open,
		overview,
		prefs = {},
		peers = [],
		hidden = [],
		closed = [],
		onRestore,
		loading = false,
		error = null,
		onClose,
		onOpen,
		menuItems,
		onTrack,
		onOpenPeer,
		onOpenHere,
		onTogglePin,
		onToggleVisibility
	}: {
		open: boolean;
		overview: BranchOverview | null;
		prefs?: Readonly<Record<string, { pinned?: boolean; lastUsedAt?: number | null }>>;
		peers?: readonly PeerBranchInput[];
		/** Rami chiusi dalla barra: restano qui e si possono rimettere. */
		hidden?: readonly string[];
		/** Rami uniti o eliminati negli ultimi 30 giorni, ancora ripristinabili. */
		closed?: readonly ClosedBranch[];
		onRestore?: (id: string) => Promise<unknown>;
		loading?: boolean;
		error?: string | null;
		onClose: () => void;
		onOpen: (branch: string) => void;
		menuItems: (branch: string) => ContextMenuEntry[];
		onTrack: (remoteRef: string) => void;
		onOpenPeer: (peer: PeerBranchInput) => void;
		onOpenHere: (branch: string) => void;
		onTogglePin: (branch: string, pinned: boolean) => void;
		/** `visible` e' il nuovo stato richiesto per la barra. */
		onToggleVisibility: (branch: string, visible: boolean) => void;
	} = $props();

	let search = $state('');
	let searchEl = $state<HTMLInputElement | null>(null);
	let localLimit = $state(80);
	let remoteLimit = $state(80);
	let recentLimit = $state(40);
	let showIntegrated = $state(false);
	let integratedLimit = $state(80);

	// Riletto a ogni apertura: il pannello resta montato per giorni.
	const now = $derived.by(() => {
		void open;
		return Date.now();
	});
	const DAY = 24 * 60 * 60 * 1000;

	const lowerSearch = $derived(search.trim().toLowerCase());
	function matches(name: string, author: string | null): boolean {
		if (!lowerSearch) return true;
		return name.toLowerCase().includes(lowerSearch) || (author ?? '').toLowerCase().includes(lowerSearch);
	}

	const hiddenSet = $derived(new Set(hidden));
	const locals = $derived(
		(overview?.branches ?? []).filter((branch) => matches(branch.name, branch.authorEmail))
	);
	// I nascosti hanno un gruppo proprio: fuori dagli altri, altrimenti la
	// stessa riga comparirebbe piu' volte e il ripristino sarebbe ambiguo.
	const visible = $derived(locals.filter((branch) => !hiddenSet.has(branch.name)));
	const hiddenRows = $derived(locals.filter((branch) => hiddenSet.has(branch.name)));
	function isRecent(branch: BranchInfo) {
		return now - branch.committerDate * 1000 <= 14 * DAY ||
			(prefs[branch.name]?.lastUsedAt ?? 0) > now - 14 * DAY;
	}
	const worktrees = $derived(visible.filter((branch) => Boolean(branch.worktreePath)));
	const free = $derived(visible.filter((branch) => !branch.worktreePath));
	const recentAll = $derived(free.filter(isRecent));
	const recent = $derived(recentAll.slice(0, recentLimit));
	const integrated = $derived(free.filter((branch) => branch.mergedIntoBase && !isRecent(branch)));
	const active = $derived(free.filter((branch) => !branch.mergedIntoBase && !isRecent(branch)));

	const remoteGroups = $derived.by(() => {
		const byRemote = new Map<string, RemoteBranchInfo[]>();
		for (const branch of overview?.remoteBranches ?? []) {
			if (!matches(branch.name, branch.authorEmail)) continue;
			const list = byRemote.get(branch.remote);
			if (list) list.push(branch);
			else byRemote.set(branch.remote, [branch]);
		}
		return [...byRemote.entries()];
	});

	const peerGroups = $derived.by(() => {
		// Il gruppo elenca i rami presenti solo altrove: quelli che ci sono
		// anche qui stanno gia' nell'elenco locale.
		const here = new Set((overview?.branches ?? []).map((branch) => branch.name));
		const byBranch = new Map<string, PeerBranchInput[]>();
		for (const peer of peers) {
			if (here.has(peer.branch) || !matches(peer.branch, null)) continue;
			const list = byBranch.get(peer.branch);
			if (list) list.push(peer);
			else byBranch.set(peer.branch, [peer]);
		}
		return [...byBranch.entries()];
	});

	/** Il filtro guarda il nome senza il remote: le fasce partono dopo il prefisso di `ref`. */
	function refHits(branch: RemoteBranchInfo): TextHit[] {
		const offset = branch.ref.length - branch.name.length;
		return phraseHits(search, branch.name).map((hit) => hit && [hit[0] + offset, hit[1] + offset]);
	}

	function publishedRef(branch: string): string | null {
		return (
			overview?.remoteBranches.find(
				(candidate) => candidate.ref === `${candidate.remote}/${branch}`
			)?.ref ?? null
		);
	}

	// Il menu globale fuori da showModal() sarebbe inerte. Il menu locale
	// lascia aperta la ricerca fino alla scelta di un comando.
	const rowMenu = new ContextMenuState();
	$effect(() => {
		if (!open) rowMenu.close();
	});

	function openMenu(event: MouseEvent, label: string, items: ContextMenuEntry[]) {
		event.stopPropagation();
		for (const item of items) {
			if (item.kind !== 'item') continue;
			const run = item.run;
			item.run = () => {
				onClose();
				return run();
			};
		}
		const row = event.currentTarget as HTMLElement;
		rowMenu.open(event, { label, items, invoker: row.querySelector('button') ?? row });
	}

	const closedRows = $derived(closed.filter((entry) => matches(entry.branch, null) || matches(entry.title, null)));
	let closedLimit = $state(8);
	let restoring = $state<string | null>(null);
	let restoreError = $state<string | null>(null);

	async function restore(id: string) {
		if (restoring || !onRestore) return;
		restoring = id;
		restoreError = null;
		try {
			await onRestore(id);
			onClose();
		} catch (failure) {
			const message = (failure as { message?: unknown } | null)?.message;
			restoreError = typeof message === 'string' ? message : String(failure);
		} finally {
			restoring = null;
		}
	}

	function rowClick(branch: string) {
		onClose();
		onOpen(branch);
	}

	function focusSearch(event: KeyboardEvent) {
		if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
		const target = event.target as HTMLElement | null;
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
		event.preventDefault();
		searchEl?.focus();
	}
</script>

{#snippet branchRow(branch: BranchInfo)}
	{@const pinned = prefs[branch.name]?.pinned === true}
	{@const isHidden = hiddenSet.has(branch.name)}
	<div class="branch-row-wrap" class:current={branch.isPrimary}
		oncontextmenu={(event) => openMenu(event, branch.name, menuItems(branch.name))}>
		<button type="button" class="branch-row ui-press" onclick={() => rowClick(branch.name)}>
			<span class="branch-name">
				<IconGitBranch />
				<span class="branch-label" use:matchBands={phraseHits(search, branch.name)}>{branch.name}</span>
				{#if branch.isPrimary}
					<span class="branch-badge primary">{m.branches_primary_badge()}</span>
				{:else if branch.worktreePath}
					<span class="branch-badge">{m.branches_worktree_badge()}</span>
				{/if}
				{#if branch.isDefault && !branch.isPrimary}
					<span class="branch-badge default">{m.branches_default_badge()}</span>
				{/if}
				{#if isHidden}
					<span class="branch-badge">{m.branches_hidden_badge()}</span>
				{/if}
				{#if branch.mergedIntoBase}
					<span class="branch-merged" title={m.branches_merged()}><IconCheck /></span>
				{/if}
			</span>
			<span class="branch-meta">
				{#if branch.ahead}
					<span class="branch-track">↑{branch.ahead}</span>
				{/if}
				{#if branch.behind}
					<span class="branch-track">↓{branch.behind}</span>
				{/if}
				{#if branch.authorEmail}
					<span class="branch-author" title={branch.authorEmail} use:matchBands={phraseHits(search, branch.authorEmail)}>{branch.authorEmail}</span>
				{/if}
				<span class="branch-date">{formatRelativeDate(branch.committerDate * 1000)}</span>
			</span>
		</button>
		{#if !branch.isPrimary && (isHidden || !branch.worktreePath)}
			<button
				type="button"
				class="branch-pin branch-visibility ui-press"
				class:active={isHidden}
				aria-pressed={isHidden}
				title={isHidden ? m.branches_show_in_bar() : m.branches_hide_from_bar()}
				aria-label={isHidden ? m.branches_show_in_bar() : m.branches_hide_from_bar()}
				onclick={(event) => {
					event.stopPropagation();
					onToggleVisibility(branch.name, isHidden);
				}}
			>
				{#if isHidden}
					<IconViewPreview />
				{:else}
					<IconEyeOff />
				{/if}
			</button>
		{/if}
		<button
			type="button"
			class="branch-pin ui-press"
			class:active={pinned}
			aria-pressed={pinned}
			title={pinned ? m.branches_unpin() : m.branches_pin()}
			aria-label={pinned ? m.branches_unpin() : m.branches_pin()}
			onclick={(event) => {
				event.stopPropagation();
				onTogglePin(branch.name, !pinned);
			}}
		>
			<IconPin />
		</button>
	</div>
{/snippet}

{#snippet remoteRow(branch: RemoteBranchInfo)}
	{@const local = branch.trackedBy}
	<div class="branch-row-wrap"
		oncontextmenu={(event) => openMenu(event, local ?? branch.ref, local ? menuItems(local) : [
			{ kind: 'item', label: m.branches_track_local(), icon: IconGitBranch, run: () => onTrack(branch.ref) }
		])}>
		{#if local}
			<button type="button" class="branch-row ui-press" onclick={() => rowClick(local)}>
				<span class="branch-name">
					<IconGitBranch />
					<span class="branch-label" use:matchBands={refHits(branch)}>{branch.ref}</span>
					<span class="branch-badge">{m.branches_tracked_by({ branch: local })}</span>
				</span>
				<span class="branch-meta">
					{#if branch.authorEmail}
						<span class="branch-author" use:matchBands={phraseHits(search, branch.authorEmail)}>{branch.authorEmail}</span>
					{/if}
					<span class="branch-date">{formatRelativeDate(branch.committerDate * 1000)}</span>
				</span>
			</button>
		{:else}
			<div class="branch-row-wrap-inner">
				<span class="branch-name">
					<IconGitBranch />
					<span class="branch-label" use:matchBands={refHits(branch)}>{branch.ref}</span>
				</span>
				<button
					type="button"
					class="branch-track-btn ui-press"
					onclick={() => {
						onClose();
						onTrack(branch.ref);
					}}
				>
					{m.branches_track_local()}
				</button>
			</div>
		{/if}
	</div>
{/snippet}

<Dialog
	{open}
	title={m.branches_panel_title()}
	onClose={onClose}
	initialFocus="#branch-panel-search"
	size="wide"
	class="branch-panel-dialog"
>
	{#snippet outside()}
		<ContextMenu contextMenu={rowMenu} />
	{/snippet}
	{#snippet body()}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="branch-panel" role="search" onkeydown={focusSearch}>
			<div class="branch-search">
				<input
					id="branch-panel-search"
					bind:this={searchEl}
					bind:value={search}
					type="search"
					placeholder={m.branches_search_placeholder()}
					aria-label={m.branches_search_placeholder()}
					autocomplete="off"
					spellcheck="false"
				/>
				<span class="branch-shortcut" aria-hidden="true">/</span>
			</div>

			{#if loading && !overview}
				<p class="branch-empty">{m.branches_loading()}</p>
			{:else if error}
				<p class="branch-empty branch-error" role="alert">{error}</p>
			{:else if !locals.length && !remoteGroups.length && !peerGroups.length && !closedRows.length}
				<p class="branch-empty">{m.branches_empty()}</p>
			{:else}
				<div class="branch-groups" oncontextmenu={(event) => event.preventDefault()}>
					{#if hiddenRows.length > 0}
						<section class="branch-group">
							<h3>{m.branches_group_hidden()} · {hiddenRows.length}</h3>
							{#each hiddenRows as branch (branch.name)}
								{@render branchRow(branch)}
							{/each}
						</section>
					{/if}

					{#if recent.length > 0}
						<section class="branch-group">
							<h3>{m.branches_group_recent()}</h3>
							{#each recent as branch (branch.name)}
								{@render branchRow(branch)}
							{/each}
							{#if recentAll.length > recentLimit}
								<button type="button" class="branch-more ui-press" onclick={() => (recentLimit += 40)}>
									{m.branches_show_more({ count: recentAll.length - recentLimit })}
								</button>
							{/if}
						</section>
					{/if}

					{#if worktrees.length > 0}
						<section class="branch-group">
							<h3>{m.branches_group_worktree()}</h3>
							{#each worktrees as branch (branch.name)}
								{@render branchRow(branch)}
							{/each}
						</section>
					{/if}

					{#if active.length > 0}
						<section class="branch-group">
							<h3>{m.branches_group_local()}</h3>
							{#each active.slice(0, localLimit) as branch (branch.name)}
								{@render branchRow(branch)}
							{/each}
							{#if active.length > localLimit}
								<button
									type="button"
									class="branch-more ui-press"
									onclick={() => (localLimit += 80)}
								>
									{m.branches_show_more({ count: active.length - localLimit })}
								</button>
							{/if}
						</section>
					{/if}

					{#each remoteGroups as [remote, branches] (remote)}
						<section class="branch-group">
							<h3>{m.branches_group_remote({ remote })}</h3>
							{#each branches.slice(0, remoteLimit) as branch (branch.ref)}
								{@render remoteRow(branch)}
							{/each}
							{#if branches.length > remoteLimit}
								<button
									type="button"
									class="branch-more ui-press"
									onclick={() => (remoteLimit += 80)}
								>
									{m.branches_show_more({ count: branches.length - remoteLimit })}
								</button>
							{/if}
						</section>
					{/each}

					{#if peerGroups.length > 0}
						<section class="branch-group">
							<h3>{m.branches_group_other_machines()}</h3>
							{#each peerGroups as [branch, entries] (branch)}
								{@const hereRef = publishedRef(branch)}
								<div class="branch-row-wrap-inner"
									oncontextmenu={(event) => openMenu(event, branch, menuItems(branch))}>
									<button
										type="button"
										class="branch-row ui-press"
										onclick={() => {
											const peer = entries.find((entry) => entry.projectId && entry.laneId) ?? entries[0];
											if (peer) {
												onClose();
												onOpenPeer(peer);
											}
										}}
									>
										<span class="branch-name">
											<IconGitBranch />
											<span class="branch-label" use:matchBands={phraseHits(search, branch)}>{branch}</span>
										</span>
										<span class="branch-machines">
											{#each entries as peer (peer.machineId)}
												<span class="branch-machine" title={peer.machineName}>
													<MachineGlyph kind={peer.online ? 'remote' : 'offline'} size={11} />
													{peer.machineName}
												</span>
											{/each}
										</span>
										<span class="branch-meta">{m.branches_peer_only()}</span>
									</button>
									{#if hereRef}
										<button
											type="button"
											class="branch-track-btn ui-press"
											onclick={() => {
												onClose();
												onOpenHere(branch);
											}}
										>
											{m.branches_open_here()}
										</button>
									{/if}
								</div>
							{/each}
						</section>
					{/if}

					{#if closedRows.length > 0}
						<section class="branch-group">
							<h3>{m.branches_group_closed()}</h3>
							{#if restoreError}
								<p class="branch-empty branch-error" role="alert">{restoreError}</p>
							{/if}
							{#each closedRows.slice(0, closedLimit) as entry (entry.id)}
								<div class="branch-row-wrap">
									<div class="branch-row-wrap-inner">
										<span class="branch-name">
											<IconGitBranch />
											<span class="branch-label" use:matchBands={phraseHits(search, entry.branch)}>{entry.branch}</span>
											<span class="branch-badge">
												{entry.reason === 'integrated'
													? m.branches_closed_merged({ target: entry.targetBranch ?? 'main' })
													: m.branches_closed_deleted()}
											</span>
										</span>
										<span class="branch-meta"><span class="branch-date">{formatRelativeDate(entry.closedAt)}</span></span>
										<button
											type="button"
											class="branch-track-btn ui-press"
											disabled={restoring !== null}
											aria-busy={restoring === entry.id}
											onclick={() => void restore(entry.id)}
										>
											{restoring === entry.id ? m.branches_restoring() : m.branches_restore()}
										</button>
									</div>
								</div>
							{/each}
							{#if closedRows.length > closedLimit}
								<button type="button" class="branch-more ui-press" onclick={() => (closedLimit += 40)}>
									{m.branches_show_more({ count: closedRows.length - closedLimit })}
								</button>
							{/if}
						</section>
					{/if}

					{#if integrated.length > 0}
						<section class="branch-group">
							<button
								type="button"
								class="branch-section-toggle ui-press"
								aria-expanded={showIntegrated}
								onclick={() => (showIntegrated = !showIntegrated)}
							>
								{m.branches_group_integrated()} · {integrated.length}
							</button>
							{#if showIntegrated}
								{#each integrated.slice(0, integratedLimit) as branch (branch.name)}
									{@render branchRow(branch)}
								{/each}
								{#if integrated.length > integratedLimit}
									<button
										type="button"
										class="branch-more ui-press"
										onclick={() => (integratedLimit += 80)}
									>
										{m.branches_show_more({ count: integrated.length - integratedLimit })}
									</button>
								{/if}
							{/if}
						</section>
					{/if}
				</div>
			{/if}
		</div>
	{/snippet}
</Dialog>

<style>
	.branch-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-height: 420px;
		max-height: 70vh;
	}

	.branch-search {
		position: relative;
		display: flex;
		align-items: center;
	}

	.branch-search input {
		width: 100%;
		height: 32px;
		padding: 0 var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
	}

	.branch-search input:focus {
		border-color: var(--brand);
	}

	.branch-shortcut {
		position: absolute;
		right: var(--space-3);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		pointer-events: none;
	}

	.branch-groups {
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding-right: 2px;
	}

	.branch-group {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.branch-group h3 {
		margin: 0 0 var(--space-1);
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.branch-empty {
		margin: 0;
		padding: var(--space-4);
		text-align: center;
		color: var(--ink-muted);
	}

	.branch-error {
		color: var(--danger);
	}

	.branch-row-wrap {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		border-radius: var(--radius-sm);
	}

	.branch-row-wrap.current {
		background: color-mix(in srgb, var(--brand) 8%, transparent);
	}

	.branch-row-wrap-inner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: 4px var(--space-2);
		min-width: 0;
	}

	.branch-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: 1;
		min-width: 0;
		padding: 5px var(--space-2);
		border: none;
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-body);
		text-align: left;
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.branch-row:hover {
		background: var(--bg-hover);
	}

	.branch-row:active {
		background: var(--bg-active);
	}

	.branch-name {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		flex: 1;
	}

	.branch-name :global(svg) {
		width: 13px;
		height: 13px;
		color: var(--ink-faint);
		flex-shrink: 0;
	}

	.branch-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.branch-badge {
		flex-shrink: 0;
		padding: 0 5px;
		border-radius: var(--radius-full);
		border: 1px solid var(--line);
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}

	.branch-badge.primary {
		border-color: var(--brand);
		color: var(--brand-ink);
	}

	.branch-badge.default {
		border-style: dashed;
	}

	.branch-merged {
		display: inline-flex;
		color: var(--ok, var(--brand));
	}

	.branch-meta {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
		max-width: 45%;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.branch-track {
		font-variant-numeric: tabular-nums;
	}

	.branch-author,
	.branch-date {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.branch-author {
		max-width: 150px;
	}

	.branch-machines {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.branch-machine {
		display: inline-flex;
		align-items: center;
		gap: 3px;
	}

	.branch-pin {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border: none;
		background: transparent;
		color: var(--ink-faint);
		border-radius: var(--radius-sm);
		cursor: pointer;
		flex-shrink: 0;
		opacity: 0;
	}

	.branch-row-wrap:hover .branch-pin,
	.branch-pin.active,
	.branch-pin:focus-visible {
		opacity: 1;
	}

	.branch-pin.active {
		color: var(--brand-ink);
	}

	.branch-pin:active {
		background: var(--bg-active);
		color: var(--ink);
	}

	.branch-pin :global(svg) {
		width: 13px;
		height: 13px;
	}

	.branch-more,
	.branch-section-toggle {
		align-self: flex-start;
		border: none;
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		padding: 4px var(--space-2);
		border-radius: var(--radius-sm);
	}

	.branch-more:hover,
	.branch-section-toggle:hover {
		background: var(--bg-hover);
	}

	.branch-more:active,
	.branch-section-toggle:active {
		background: var(--bg-active);
	}

	.branch-track-btn {
		flex-shrink: 0;
		border: 1px solid var(--line);
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-caption);
		padding: 2px var(--space-2);
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.branch-track-btn:hover {
		border-color: var(--line-strong);
		background: var(--bg-hover);
	}

	.branch-track-btn:active {
		background: var(--bg-active);
	}
</style>
