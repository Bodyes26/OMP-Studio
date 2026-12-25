<script lang="ts">
	import type { QuotaTone } from '#lib/quota/resolve.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Meter from '#lib/ui/Meter.svelte';

	let {
		label = '',
		remainingPercent = 0,
		tone = 'ok',
		resetCountdown = '',
		resetExact = '',
		valueText = '',
		plain = false
	} = $props<{
		label?: string;
		remainingPercent?: number;
		tone?: QuotaTone;
		resetCountdown?: string;
		resetExact?: string;
		valueText?: string;
		/** Valore senza barra ne' stato (es. saldo crediti, che non ha un massimo). */
		plain?: boolean;
	}>();

	// Testo dello stato per WCAG 1.4.1 (segnale non cromatico sempre presente o distintivo)
	const statusText = $derived(tone === 'bad' ? 'CRIT' : tone === 'warn' ? 'WARN' : 'OK');

	// Valore testuale formattato (se non fornito, ricade sulla percentuale residua)
	const displayValue = $derived(valueText || `${remainingPercent}%`);

	// Descrizione accessibile completa per il ruolo meter
	const meterAriaValueText = $derived(
		resetCountdown
			? m.l10n_cmp_quota_meter_aria_reset({ percent: remainingPercent, reset: resetCountdown })
			: m.l10n_cmp_quota_meter_aria({ percent: remainingPercent })
	);
	const meterAriaLabel = $derived(label || m.quota_chip_label());
</script>

<div class="quota-limit-row" data-tone={tone}>
	<div class="limit-top">
		<span class="limit-label" title={label}>{label}</span>
		<span class="limit-readout">
			{#if !plain}
				<span class="status-token">{statusText}</span>
				<span class="separator" aria-hidden="true"> · </span>
			{/if}
			<span class="value-token">{displayValue}</span>
		</span>
	</div>

	{#if !plain || resetCountdown}
		<div class="limit-bottom">
			{#if !plain}
				<div
					class="limit-meter"
					role="meter"
					aria-valuenow={remainingPercent}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-label={meterAriaLabel}
					aria-valuetext={meterAriaValueText}
				>
					<Meter value={remainingPercent / 100} cells={24} />
				</div>
			{/if}
			{#if resetCountdown}
				<span class="limit-reset" title={resetExact || undefined}>
					{m.l10n_cmp_quota_reset_inline({ when: resetCountdown })}
				</span>
			{/if}
		</div>
	{/if}
</div>

<style>
	.quota-limit-row[data-tone='ok'] {
		--row-color: var(--quota-ok, var(--ink-muted));
	}

	.quota-limit-row[data-tone='warn'] {
		--row-color: var(--warn);
	}

	.quota-limit-row[data-tone='bad'] {
		--row-color: var(--danger);
	}

	.quota-limit-row {
		display: block;
		width: 100%;
	}

	.limit-top {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		line-height: 1.4;
	}

	.limit-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-weight: 500;
	}

	.limit-readout {
		flex-shrink: 0;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.status-token {
		color: var(--row-color);
		font-weight: 600;
	}

	.separator {
		color: var(--ink-faint);
	}

	.value-token {
		color: var(--ink);
	}

	.limit-bottom {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 2px var(--space-2);
		margin-top: 3px;
	}

	.limit-meter {
		display: flex;
	}

	/* La misura segue il colore di stato della riga, compreso il semaforo opzionale. */
	.limit-meter :global(.meter) {
		--meter-ink: var(--row-color);
	}

	.limit-reset {
		min-width: 0;
		margin-left: auto;
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		line-height: 1.3;
	}
</style>
