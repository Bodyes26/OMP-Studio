<!--
  Una riga del pool `free` (FREE-032): posizione, nome e selettore, provider,
  stato, metriche e le tre azioni che l'utente ha su un modello — fissare,
  escludere, riprovare. I modelli fuori dal pool usano la stessa riga senza
  posizione e senza azioni che non avrebbero effetto.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { FreeModelRow } from '#lib/freeModels/types.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { IconPin, IconPinned, IconRefresh, IconEyeOff, IconRoleVision } from '#lib/icons.ts';
	import FreeStatusBadge from './FreeStatusBadge.svelte';
	import { formatContextTokens } from '../models/modelPicker.ts';
	import { formatDay, statusPosition } from './status.ts';

	let {
		row,
		providerLabel,
		privacyUrl = null,
		busy = false,
		onPin,
		onExclude,
		onRetry
	}: {
		row: FreeModelRow;
		providerLabel: string;
		privacyUrl?: string | null;
		busy?: boolean;
		onPin: (selector: string) => void;
		onExclude: (selector: string) => void;
		onRetry: (selector: string) => void;
	} = $props();

	const position = $derived(statusPosition(row.status));
	const inPool = $derived(position !== null);
	const excluded = $derived(row.status.kind === 'userExcluded');
	const canExclude = $derived(row.status.kind !== 'ineligible' && row.status.kind !== 'denied');
	const canRetry = $derived(
		row.status.kind !== 'removed' &&
			row.status.kind !== 'ineligible' &&
			row.status.kind !== 'denied' &&
			row.status.kind !== 'providerDisabled' &&
			row.status.kind !== 'userExcluded' &&
			row.status.kind !== 'needsFreeAccount' &&
			row.status.kind !== 'trialBills' &&
			row.status.kind !== 'preempted'
	);
</script>

<article class="pool-row" class:in-pool={inPool} class:pinned={row.pinned}>
	<span class="position" aria-hidden="true">{position !== null ? position + 1 : '–'}</span>

	<div class="row-main">
		<div class="row-title">
			<span class="model-name">{row.name}</span>
			<span class="selector mono">{row.selector}</span>
			{#if row.pinned}
				<span class="pin-mark" title={m.free_pool_actions_pin()}><IconPin /></span>
			{/if}
		</div>

		<div class="row-meta">
			<span class="provider-text">{providerLabel}</span>
			{#if row.contextWindow}
				<span class="ui-cap ctx" title={m.free_pool_context()}>
					{formatContextTokens(row.contextWindow)} ctx
				</span>
			{/if}
			{#if row.probe?.latencyMs}
				<span class="ui-cap">{row.probe?.latencyMs} ms</span>
			{/if}
			{#if row.expiresAt && row.status.kind !== 'ineligible'}
				<span class="ui-cap" title={m.free_pool_expires_title()}>
					{m.free_pool_expires({ date: formatDay(row.expiresAt) })}
				</span>
			{/if}
			{#if row.trainsOnPrompts}
				<Tooltip text={m.free_pool_trains_tooltip()}>
					<span class="ui-cap trains">{m.free_pool_trains_badge()}</span>
				</Tooltip>
			{/if}
			<FreeStatusBadge status={row.status} {privacyUrl} />
		</div>
	</div>

	<div class="row-actions">
		{#if inPool || row.status.kind === 'reserve' || row.pinned}
			<Tooltip text={row.pinned ? m.free_pool_actions_unpin() : m.free_pool_actions_pin()}>
				<button
					type="button"
					class="row-action"
					disabled={busy}
					onclick={() => onPin(row.selector)}
					aria-label={row.pinned ? m.free_pool_actions_unpin() : m.free_pool_actions_pin()}
				>
					{#if row.pinned}<IconPinned />{:else}<IconPin />{/if}
				</button>
			</Tooltip>
		{/if}
		{#if canExclude}
			<Tooltip text={excluded ? m.free_pool_actions_include() : m.free_pool_actions_exclude()}>
				<button
					type="button"
					class="row-action with-text"
					disabled={busy}
					onclick={() => onExclude(row.selector)}
				>
					{#if excluded}<IconRoleVision />{:else}<IconEyeOff />{/if}
					<span>{excluded ? m.free_pool_actions_include() : m.free_pool_actions_exclude()}</span>
				</button>
			</Tooltip>
		{/if}
		{#if canRetry}
			<Tooltip text={m.free_pool_actions_retry()}>
				<button
					type="button"
					class="row-action with-text"
					disabled={busy}
					onclick={() => onRetry(row.selector)}
				>
					<IconRefresh />
					<span>{m.free_pool_actions_retry()}</span>
				</button>
			</Tooltip>
		{/if}
	</div>
</article>

<style>
	.pool-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		padding: 8px 10px;
		border-bottom: 1px solid var(--line);
		background: transparent;
	}

	.pool-row:last-child {
		border-bottom: 0;
	}

	.pool-row.in-pool:hover {
		background: var(--bg-hover);
	}

	.pool-row.pinned {
		background: color-mix(in oklab, var(--brand) 4%, transparent);
	}

	.position {
		flex: none;
		width: 18px;
		padding-top: 1px;
		color: var(--ink-faint);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		text-align: right;
	}

	.row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.row-title {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 8px;
		min-width: 0;
	}

	.model-name {
		font-size: var(--text-label);
		font-weight: 550;
		color: var(--ink);
	}

	.selector {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		overflow-wrap: anywhere;
	}

	.pin-mark {
		display: inline-flex;
		color: var(--brand-ink);
		--icon-size: 11px;
	}

	.row-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 6px;
		min-width: 0;
	}

	.provider-text {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.ui-cap.trains {
		color: var(--warn-dim);
		border-color: color-mix(in oklab, var(--warn) 35%, var(--line));
	}

	.row-actions {
		flex: none;
		display: flex;
		align-items: center;
		gap: 2px;
	}

	.row-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
		height: 24px;
		padding: 0 5px;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		cursor: pointer;
		--icon-size: 12px;
		transition: var(--transition-control);
	}

	.row-action:hover:not(:disabled) {
		background: var(--bg-raised);
		border-color: var(--line);
		color: var(--ink);
	}

	.row-action:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.row-action.with-text {
		padding: 0 7px;
	}

	@media (max-width: 720px) {
		.row-action.with-text span {
			display: none;
		}
	}
</style>
