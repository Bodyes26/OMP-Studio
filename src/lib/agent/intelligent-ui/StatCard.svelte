<!--
  StatCard.svelte — Intelligent UI: Scheda metrica / KPI con valore, variazione e trend.
-->
<script lang="ts">
	import { IconArrowUp, IconArrowDown } from '../../icons';
	import { m } from '../../paraglide/messages.js';
	import Meter from '../../ui/Meter.svelte';

	export interface StatItem {
		label: string;
		value: string | number;
		change?: string | number;
		trend?: 'up' | 'down' | 'neutral';
		tone?: 'success' | 'warn' | 'danger' | 'brand' | 'neutral';
		subtext?: string;
	}

	let {
		label,
		value,
		change,
		trend,
		tone = 'neutral',
		subtext
	}: StatItem = $props();

	// Il parser lascia la label vuota quando il blocco non la fornisce: la
	// riserva si risolve qui per seguire la lingua attiva a ogni render.
	const text = $derived(label || m.l10n_intui_metric_default_label());

	// Un valore in percentuale ha anche la sua misura (GRA-012): il testo resta.
	const share = $derived.by(() => {
		const match = /^\s*(\d+(?:[.,]\d+)?)\s*%\s*$/.exec(String(value));
		const percent = match ? Number(match[1].replace(',', '.')) : NaN;
		return percent <= 100 ? percent / 100 : null;
	});

	const isPositiveTrend = $derived(
		trend === 'up' || (typeof change === 'string' && change.trim().startsWith('+'))
	);
	const isNegativeTrend = $derived(
		trend === 'down' || (typeof change === 'string' && change.trim().startsWith('-'))
	);
</script>

<div class="stat-card tone-{tone}">
	<div class="stat-header">
		<span class="stat-label">{text}</span>
		{#if change}
			<span
				class="stat-change"
				class:up={isPositiveTrend}
				class:down={isNegativeTrend}
			>
				{#if isPositiveTrend}
					<IconArrowUp />
				{:else if isNegativeTrend}
					<IconArrowDown />
				{/if}
				{change}
			</span>
		{/if}
	</div>

	<div class="stat-value">{value}</div>
	{#if share !== null}
		<Meter value={share} cells={12} tone={tone === 'neutral' ? 'ink' : tone} />
	{/if}

	{#if subtext}
		<div class="stat-subtext">{subtext}</div>
	{/if}
</div>

<style>
	.stat-card {
		display: flex;
		flex-direction: column;
		gap: 2px;
		/* min-width: 0 permette di restringersi nella griglia senza overflow */
		min-width: 0;
	}

	.stat-header {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.stat-label {
		font-size: var(--text-body);
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	/* Il numero sta sopra l'etichetta, senza cambiare l'ordine di lettura. */
	.stat-value {
		order: -1;
		font-size: 26px;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.15;
		font-variant-numeric: tabular-nums;
		color: var(--ink);
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.stat-change {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--ink-muted);
		--icon-size: 11px;
	}

	.stat-change.up {
		color: var(--success);
	}

	.stat-change.down {
		color: var(--danger);
	}

	.stat-subtext {
		font-size: var(--text-label);
		color: var(--ink-faint);
	}

	.tone-success .stat-value {
		color: var(--success);
	}
	.tone-warn .stat-value {
		color: var(--warn);
	}
	.tone-danger .stat-value {
		color: var(--danger);
	}
	.tone-brand .stat-value {
		color: var(--brand-ink);
	}
</style>
