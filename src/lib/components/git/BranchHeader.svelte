<script lang="ts">
	/**
	 * Testata compatta della colonna Git (RAM-003, RAM-007, RAM-012, RAM-024).
	 *
	 * Il ramo e' l'identita': nome, base modificabile e upstream con i
	 * conteggi; Push e Pull stanno subito accanto al nome, con lo stato delle
	 * azioni. Un cambio di ramo osservato si dice senza attribuirne l'autore;
	 * la cartella in cui vive e il confronto stanno altrove.
	 * La base e' un override dell'utente: il menu mostra le basi proposte e
	 * permette di togliere l'override.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import {
		IconArrowDown,
		IconArrowUp,
		IconCheck,
		IconChevronDown,
		IconCloud,
		IconExternalLink,
		IconGitBranch,
		IconInfo,
		IconWarning
	} from '#lib/icons.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import type { BaseSource, RemoteProvider } from '#lib/git/api.ts';
	import type { GitWorkKey } from '#lib/stores/gitWork.svelte.ts';
	import { badgeReveal } from '#lib/agent/motion.ts';

	let {
		branch,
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
		dirtyCount = 0,
		observedChange = null,
		pullReason = null,
		pushReason = null,
		pullBusy = false,
		pushBusy = false,
		done = null,
		onPull,
		onPush,
		onSetBase,
		onOpenRemote,
		onToggleIncoming
	}: {
		branch: string;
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
		/** File non committati o non tracciati nella cartella. */
		dirtyCount?: number;
		/** Cambio di ramo osservato nella stessa cartella, senza autore. */
		observedChange?: { from: string; to: string } | null;
		/** Perche' Push/Pull immediati sono disabilitati, se lo sono. */
		pullReason?: string | null;
		pushReason?: string | null;
		pullBusy?: boolean;
		pushBusy?: boolean;
		/** Comando appena riuscito: il suo pulsante mostra la spunta. */
		done?: GitWorkKey | null;
		onPull: () => void;
		onPush: () => void;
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
		<div class="branch-main">
			<div class="branch-title">
				<span class="branch-name" title={branch || undefined}>{detached ? m.gitcol_detached() : branch || '—'}</span>
				{#if busy}<StatusMark status="running" />{/if}
				{#if dirtyCount > 0}
					<span class="dirty-count" title={m.gitcol_popover_dirty({ count: dirtyCount })} transition:badgeReveal>{#key dirtyCount}<span class="tick">{dirtyCount}</span>{/key}</span>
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
							<span class="base-label">{baseRef ? m.gitcol_base_label({ base: baseRef }) : m.gitcol_base_menu_title()}</span>
							{#if baseRef && baseSource !== 'none'}<span class="base-source">{sourceLabel(baseSource)}</span>{/if}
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
			{/if}
		</div>

		{#if !detached && branch}
			<div class="quick-actions">
				<button
					type="button"
					class="quick-btn"
					class:busy={pullBusy}
					class:done={done === 'pull'}
					aria-busy={pullBusy}
					disabled={pullReason !== null || pullBusy || pushBusy}
					title={pullReason ?? m.gitcol_quick_pull_title()}
					onclick={onPull}
				>
					<span class="quick-icon down" aria-hidden="true">{#if done === 'pull'}<IconCheck />{:else}<IconArrowDown />{/if}</span>
					<span>{m.gitcol_action_pull()}</span>
				</button>
				<button
					type="button"
					class="quick-btn"
					class:busy={pushBusy}
					class:done={done === 'push' || done === 'publish'}
					aria-busy={pushBusy}
					disabled={pushReason !== null || pushBusy || pullBusy}
					title={pushReason ?? m.gitcol_quick_push_title()}
					onclick={onPush}
				>
					<span class="quick-icon up" aria-hidden="true">{#if done === 'push' || done === 'publish'}<IconCheck />{:else}<IconArrowUp />{/if}</span>
					<span>{m.gitcol_action_push()}</span>
				</button>
			</div>
		{/if}
	</div>

	{#if !detached && branch}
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
						<span class="div-pill" title={m.topbar_upstream_behind_tooltip({ count: behind })} transition:badgeReveal>
							<IconArrowDown />{#key behind}<span class="tick">{behind}</span>{/key}
						</span>
					{/if}
					{#if ahead > 0}
						<span class="div-pill" title={m.topbar_upstream_ahead_tooltip({ count: ahead })} transition:badgeReveal>
							<IconArrowUp />{#key ahead}<span class="tick">{ahead}</span>{/key}
						</span>
					{/if}
					{#if ahead === 0 && behind === 0}
						<span class="aligned" in:badgeReveal>{m.git_upstream_aligned()}</span>
					{/if}
				</div>
			</div>
		{:else}
			<div class="sync-line">
				<span class="upstream-none">{m.git_no_upstream()}</span>
			</div>
		{/if}
	{/if}

	{#if observedChange}
		<div class="branch-observed" role="status">
			<IconInfo />
			<span>{m.gitcol_branch_observed({ from: observedChange.from, to: observedChange.to })}</span>
		</div>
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
		align-items: flex-start;
		gap: 6px;
		min-width: 0;
	}

	.branch-icon {
		display: inline-flex;
		flex-shrink: 0;
		margin-top: 2px;
		color: var(--ink-faint);
		--icon-size: 14px;
	}

	.branch-main {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.branch-title {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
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

	.dirty-count {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		padding: 0 5px;
		border-radius: var(--radius-full);
		background: color-mix(in oklab, var(--warn) 16%, transparent);
		color: var(--warn);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		line-height: 16px;
	}

	.quick-actions {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		gap: 4px;
	}

	.quick-btn {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		height: 24px;
		padding: 0 6px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		font-weight: 500;
		cursor: pointer;
		--icon-size: 12px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.quick-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		border-color: var(--line-strong);
		color: var(--ink);
	}

	.quick-btn:disabled {
		color: var(--ink-faint);
		cursor: default;
	}

	.quick-btn.busy:disabled {
		border-color: color-mix(in oklab, var(--brand-ink) 45%, var(--line));
		color: var(--ink);
	}

	.quick-btn.done {
		color: var(--success);
	}

	.quick-icon {
		display: inline-flex;
		overflow: hidden;
	}

	.quick-icon > :global(svg) {
		animation: quick-pop var(--dur-move) var(--ease-out) backwards;
	}

	/* La freccia percorre il verso dei commit finche' il comando lavora. */
	.busy .quick-icon > :global(svg) {
		animation: quick-travel 1s var(--ease-in-out) infinite;
	}

	.quick-icon.up { --from: 110%; --to: -110%; }
	.quick-icon.down { --from: -110%; --to: 110%; }

	@keyframes quick-pop {
		from { opacity: 0; transform: scale(0.6); }
	}

	@keyframes quick-travel {
		from { transform: translateY(var(--from)); }
		40%, 60% { transform: translateY(0); }
		to { transform: translateY(var(--to)); }
	}

	.tick {
		display: inline-block;
		animation: tick-in var(--dur-move) var(--ease-out) backwards;
	}

	@keyframes tick-in {
		from { opacity: 0; transform: translateY(5px); }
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

	.branch-observed {
		display: flex;
		align-items: flex-start;
		gap: 5px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.35;
		--icon-size: 12px;
	}

	.branch-observed :global(svg) {
		flex-shrink: 0;
		margin-top: 2px;
		color: var(--brand);
	}
</style>
