<!-- Contenuto di una riga modello: nome, provider, stato e le azioni utili (FREE-032). -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { FreeModelRow, ProbeOutcome } from '#lib/freeModels/types.ts';
	import { IconBan, IconRefresh } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import ProviderLogo from '../models/ProviderLogo.svelte';
	import { formatContextTokens } from '../models/modelPicker.ts';
	import { formatDay, probeTone, rowStatusText, rowStatusTone } from './status.ts';

	let { row, providerLabel, privacyUrl, busy, onExclude, onIncludeProvider, onRetry }: {
		row: FreeModelRow;
		providerLabel: string;
		privacyUrl: string | null;
		busy: boolean;
		onExclude: () => void;
		onIncludeProvider: () => void;
		onRetry: () => void;
	} = $props();

	const NO_RETRY: ReadonlySet<string> = new Set([
		'removed', 'ineligible', 'denied', 'providerDisabled', 'providerExcluded', 'userExcluded',
		'needsFreeAccount', 'trialBills', 'preempted'
	]);

	const status = $derived(row.status);
	const active = $derived(status.kind === 'active');
	const excluded = $derived(status.kind === 'userExcluded');
	const canExclude = $derived(status.kind !== 'ineligible' && status.kind !== 'denied');
	const outcome = $derived<ProbeOutcome | null>(
		status.kind === 'failed' || status.kind === 'degraded' ? status.outcome : null
	);
	const privacyLink = $derived(outcome?.kind === 'privacySetting' ? privacyUrl : null);

	const detail = $derived(
		[
			providerLabel,
			row.contextWindow ? formatContextTokens(row.contextWindow) : null,
			row.expiresAt && status.kind !== 'ineligible' ? m.stg_free_until({ date: formatDay(row.expiresAt) }) : null,
			row.probe?.latencyMs ? `${row.probe.latencyMs} ms` : null,
			row.trainsOnPrompts ? m.stg_free_trains() : null
		].filter(Boolean).join(' · ')
	);
</script>

<ProviderLogo provider={row.provider} size={18} />
<span class="name">
	<strong title={row.selector}>{row.name}</strong>
	<small>{detail}</small>
</span>
{#if !active && status.kind !== 'reserve'}
	<span class="state {outcome ? probeTone(outcome) : rowStatusTone(status)}">{rowStatusText(status)}</span>
{/if}
{#if privacyLink}
	<button type="button" class="link" onclick={() => void openExternalUrl(privacyLink)}>{m.free_probe_privacy_link()}</button>
{/if}
{#if !NO_RETRY.has(status.kind)}
	<Tooltip text={m.free_pool_actions_retry()}>
		{#if active}
			<button type="button" class="icon" disabled={busy} aria-label={m.stg_free_retry_model({ name: row.name })} onclick={onRetry}><IconRefresh /></button>
		{:else}
			<button type="button" class="link" disabled={busy} aria-label={m.stg_free_retry_model({ name: row.name })} onclick={onRetry}>{m.free_pool_actions_retry()}</button>
		{/if}
	</Tooltip>
{/if}
{#if status.kind === 'providerExcluded'}
	<button type="button" class="link" disabled={busy} aria-label={m.stg_free_use_provider({ provider: providerLabel })} onclick={onIncludeProvider}>{m.free_pool_actions_include()}</button>
{:else if excluded}
	<button type="button" class="link" disabled={busy} aria-label={m.stg_free_include_model({ name: row.name })} onclick={onExclude}>{m.free_pool_actions_include()}</button>
{:else if canExclude}
	<Tooltip text={m.free_pool_actions_exclude()}>
		<button type="button" class="icon" disabled={busy} aria-label={m.stg_free_exclude_model({ name: row.name })} onclick={onExclude}><IconBan /></button>
	</Tooltip>
{/if}

<style>
	.name { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
	strong { font-size: var(--text-label); font-weight: 550; overflow-wrap: anywhere; }
	small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.4; }
	.state { max-width: 45%; color: var(--ink-muted); font-size: var(--text-label); text-align: right; }
	.state.warn { color: var(--warn); }
	.state.danger { color: var(--danger); }
	.icon, .link { border: 0; background: none; font: inherit; cursor: pointer; }
	.icon { display: inline-flex; padding: 5px; color: var(--ink-faint); --icon-size: 15px; }
	.icon:hover:not(:disabled) { color: var(--ink); }
	.link { padding: 3px 6px; color: var(--brand-ink); font-size: var(--text-label); }
	.link:hover:not(:disabled) { text-decoration: underline; }
	button:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
