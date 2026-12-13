<script lang="ts">
	/**
	 * Testata della colonna Git (RAM-003, RAM-007, RAM-012).
	 *
	 * Il ramo e' l'identita': nome, cartella in cui e' materializzato (copia
	 * principale o worktree), base modificabile e upstream con i conteggi.
	 * La base e' un override dell'utente: il menu mostra le basi proposte e
	 * permette di togliere l'override.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import {
		IconArrowDown,
		IconArrowUp,
		IconChevronDown,
		IconCloud,
		IconExternalLink,
		IconGitBranch,
		IconWarning
	} from '#lib/icons.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import type { BaseSource, RemoteProvider } from '#lib/git/api.ts';

	let {
		branch,
		placement,
		placementPath,
		baseRef,
		baseSource,
		baseCandidates,
		upstream,
		ahead,
		behind,
		upstreamGone,
		detached,
		provider,
		webUrl,
		incomingOpen,
		busy,
		onSetBase,
		onOpenRemote,
		onToggleIncoming
	}: {
		branch: string;
		placement: 'primary' | 'worktree' | null;
		placementPath: string | null;
		baseRef: string | null;
		baseSource: BaseSource;
		baseCandidates: string[];
		upstream: string | null;
		ahead: number;
		behind: number;
		upstreamGone: boolean;
		detached: boolean;
		provider: RemoteProvider | null;
		webUrl: string | null;
		incomingOpen: boolean;
		busy: boolean;
		onSetBase: (ref: string | null) => void;
		onOpenRemote: (url: string) => void;
		onToggleIncoming: () => void;
	} = $props();

	let baseMenuOpen = $state(false);

	function sourceLabel(source: BaseSource): string {
		if (source === 'override') return m.gitcol_base_source_override();
		if (source === 'upstream') return m.gitcol_base_source_upstream();
		if (source === 'default') return m.gitcol_base_source_default();
		if (source === 'conventional' || source === 'primary') return m.gitcol_base_source_auto();
		return m.gitcol_base_source_none();
	}
</script>

<div class="branch-header">
	<div class="branch-line">
		<span class="branch-icon" aria-hidden="true"><IconGitBranch /></span>
		<span class="branch-name" title={branch || undefined}>{detached ? m.gitcol_detached() : branch || '—'}</span>
		{#if busy}<StatusMark status="running" />{/if}
		{#if placement}
			<Tooltip text={placementPath ?? ''}>
				<span class="placement-badge">
					{placement === 'primary' ? m.gitcol_placement_primary() : m.gitcol_placement_worktree()}
				</span>
			</Tooltip>
		{:else if !detached && branch}
			<span class="placement-badge">{m.gitcol_placement_none()}</span>
		{/if}
	</div>

	{#if !detached && branch}
		<div class="meta-row">
			<MenuButton
				open={baseMenuOpen}
				ariaLabel={m.gitcol_base_aria({ base: baseRef ?? m.gitcol_base_unknown() })}
				tooltip={m.gitcol_base_title()}
				width="260px"
				className="base-trigger"
				disabled={busy}
				onToggle={() => (baseMenuOpen = !baseMenuOpen)}
				onClose={() => (baseMenuOpen = false)}
			>
				{#snippet trigger()}
					<span class="base-label">{m.gitcol_base_label({ base: baseRef ?? m.gitcol_base_unknown() })}</span>
					<span class="base-source">{sourceLabel(baseSource)}</span>
					<span class="base-caret" aria-hidden="true"><IconChevronDown /></span>
				{/snippet}
				<div class="menu-title">{m.gitcol_base_menu_title()}</div>
				{#each baseCandidates as candidate (candidate)}
					<button
						type="button"
						class="base-item"
						role="menuitemradio"
						aria-checked={candidate === baseRef}
						onclick={() => {
							baseMenuOpen = false;
							if (candidate !== baseRef) onSetBase(candidate);
						}}
					>
						<span class="base-check" aria-hidden="true">{candidate === baseRef ? '✓' : ''}</span>
						<span class="base-item-name">{candidate}</span>
					</button>
				{/each}
				{#if baseRef}
					<button
						type="button"
						class="base-item reset"
						role="menuitemradio"
						aria-checked={false}
						onclick={() => {
							baseMenuOpen = false;
							onSetBase(null);
						}}
					>
						<span class="base-check" aria-hidden="true"></span>
						<span class="base-item-name">{m.gitcol_base_reset()}</span>
					</button>
				{/if}
			</MenuButton>

			{#if webUrl && provider}
				<Tooltip text={m.gitcol_remote_open({ provider })}>
					<button
						type="button"
						class="remote-link"
						aria-label={m.gitcol_remote_open({ provider })}
						onclick={() => onOpenRemote(webUrl)}
					>
						<span>{provider}</span>
						<IconExternalLink />
					</button>
				</Tooltip>
			{/if}
		</div>

		{#if upstreamGone && upstream}
			<div class="upstream-gone" role="status">
				<IconWarning />
				<span>{m.gitcol_upstream_gone({ upstream })}</span>
			</div>
		{:else if upstream}
			<div class="sync-line">
				<button
					type="button"
					class="upstream-name"
					title={m.gitcol_incoming_toggle()}
					aria-expanded={incomingOpen}
					onclick={onToggleIncoming}
				>
					<span class="upstream-icon" aria-hidden="true"><IconCloud /></span>
					{upstream}
				</button>
				<div class="divergence">
					{#if behind > 0}
						<span class="div-pill" title={m.topbar_upstream_behind_tooltip({ count: behind })}>
							<IconArrowDown />{behind}
						</span>
					{/if}
					{#if ahead > 0}
						<span class="div-pill" title={m.topbar_upstream_ahead_tooltip({ count: ahead })}>
							<IconArrowUp />{ahead}
						</span>
					{/if}
					{#if ahead === 0 && behind === 0}
						<span class="aligned">{m.git_upstream_aligned()}</span>
					{/if}
				</div>
			</div>
		{:else}
			<div class="sync-line">
				<span class="upstream-none">{m.git_no_upstream()}</span>
			</div>
		{/if}
	{/if}
</div>

<style>
	.branch-header {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: 0 var(--space-2) var(--space-2);
		border-bottom: 1px solid var(--line);
	}

	.branch-line {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.branch-icon {
		display: inline-flex;
		color: var(--ink-faint);
		--icon-size: 14px;
	}

	.branch-name {
		min-width: 0;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		font-weight: 600;
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.placement-badge {
		flex-shrink: 0;
		padding: 0 6px;
		height: 16px;
		line-height: 16px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.meta-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.meta-row :global(.base-trigger) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 22px;
		padding: 0 6px;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-meta);
	}

	.meta-row :global(.base-trigger:hover) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.base-label {
		font-family: var(--font-mono);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.base-source {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	.base-caret {
		display: inline-flex;
		--icon-size: 12px;
		color: var(--ink-faint);
	}

	.menu-title {
		padding: var(--space-2) var(--space-2) var(--space-1);
		font-size: var(--text-group-label);
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.base-item {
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
	}

	.base-item:hover {
		background: var(--bg-hover);
	}

	.base-item.reset {
		margin-top: var(--space-1);
		border-top: 1px solid var(--line);
		border-radius: 0 0 var(--radius-md) var(--radius-md);
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}

	.base-check {
		display: inline-flex;
		width: 12px;
		flex-shrink: 0;
		color: var(--brand-ink);
	}

	.base-item-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.remote-link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 6px;
		background: none;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-faint);
		font-size: var(--text-caption);
		cursor: pointer;
		--icon-size: 12px;
	}

	.remote-link:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.sync-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		min-width: 0;
	}

	.upstream-name {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		padding: 0;
		background: none;
		border: none;
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		cursor: pointer;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		--icon-size: 12px;
	}

	.upstream-name:hover {
		color: var(--ink);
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

	.upstream-gone {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--warn);
		font-size: var(--text-meta);
		line-height: 1.3;
		--icon-size: 13px;
	}

	.divergence {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}

	.div-pill {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		height: 18px;
		padding: 0 6px 0 4px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		color: var(--ink-muted);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		--icon-size: 12px;
	}

	.aligned {
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}
</style>
