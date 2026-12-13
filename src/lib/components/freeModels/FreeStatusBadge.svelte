<!--
  Badge di stato di un modello gratuito (FREE-032): un segno colorato porta il
  tono, il testo resta neutro e dice l'esito in parole. Il collegamento alla
  pagina della privacy compare solo quando l'esito la indica come causa
  (FREE-022).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { RowStatus } from '#lib/freeModels/types.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import { IconExternalLink } from '#lib/icons.ts';
	import { rowStatusText, rowStatusTone, probeTone } from './status.ts';

	let {
		status,
		privacyUrl = null
	}: {
		status: RowStatus;
		privacyUrl?: string | null;
	} = $props();

	const tone = $derived(
		status.kind === 'degraded' && status.outcome
			? probeTone(status.outcome)
			: status.kind === 'failed'
				? probeTone(status.outcome)
				: rowStatusTone(status)
	);
	const privacyLink = $derived.by(() => {
		if (!privacyUrl) return null;
		if (status.kind === 'failed' && status.outcome.kind === 'privacySetting') return privacyUrl;
		if (status.kind === 'degraded' && status.outcome?.kind === 'privacySetting') return privacyUrl;
		return null;
	});
</script>

<span class="status-badge tone-{tone}">
	<span class="status-dot" aria-hidden="true"></span>
	<span class="status-text">{rowStatusText(status)}</span>
	{#if privacyLink}
		<button
			type="button"
			class="status-link"
			onclick={(event) => {
				event.stopPropagation();
				void openExternalUrl(privacyLink);
			}}
			title={privacyLink}
		>
			{m.free_probe_privacy_link()}
			<IconExternalLink />
		</button>
	{/if}
</span>

<style>
	.status-badge {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		max-width: 100%;
		padding: 1px 7px 1px 6px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: var(--bg-base);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.5;
		white-space: nowrap;
	}

	.status-text {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.status-dot {
		flex: none;
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--ink-faint);
	}

	.tone-ok .status-dot {
		background: var(--success);
	}

	.tone-warn .status-dot {
		background: var(--warn);
	}

	.tone-danger .status-dot {
		background: var(--danger);
	}

	.tone-muted .status-dot {
		background: var(--ink-faint);
	}

	.status-link {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
		--icon-size: 10px;
	}

	.status-link:hover {
		color: var(--brand);
	}
</style>
