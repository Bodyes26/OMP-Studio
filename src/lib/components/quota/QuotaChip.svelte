<script lang="ts">
	import type { QuotaSemanticStatus, QuotaLongWindowAlert } from '#lib/quota/projectQuota.ts';
	import { IconWarning, IconQuota, IconSchedule } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import Meter from '#lib/ui/Meter.svelte';
	import ProviderLogo from '../models/ProviderLogo.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';

	let {
		showProvider = true,
		provider = undefined,
		alwaysShowPct = false,
		semanticColors = false,
		status = 'ok',
		remainingPct = null,
		shortName = '',
		hasLimits = false,
		title = '',
		ariaLabel = '',
		onclick,
		interactive = true,
		class: className = '',
		longWindowAlert = null,
		scheduledCount = 0
	} = $props<{
		showProvider?: boolean;
		/** Id del provider per il logo; senza, si deduce dal nome breve. */
		provider?: string;
		alwaysShowPct?: boolean;
		semanticColors?: boolean;
		status?: QuotaSemanticStatus;
		remainingPct?: number | null;
		shortName?: string;
		hasLimits?: boolean;
		title?: string;
		ariaLabel?: string;
		onclick?: (e: MouseEvent) => void;
		interactive?: boolean;
		class?: string;
		longWindowAlert?: QuotaLongWindowAlert | null;
		/** Task programmati in attesa (Gate R35): «⏱2» accanto alla quota. */
		scheduledCount?: number;
	}>();

	// Semantica: pieno = quota disponibile.
	const clampedRemaining = $derived(Math.max(0, Math.min(100, remainingPct ?? 0)));
	const logoId = $derived(showProvider && status !== 'unconfigured' ? provider || shortName : '');
	const hasMeter = $derived(
		hasLimits && remainingPct !== null && status !== 'offline' && status !== 'unconfigured'
	);
	const meterTone = $derived(
		status === 'critical' || status === 'exhausted'
			? 'danger'
			: status === 'warn'
				? 'warn'
				: semanticColors
					? 'success'
					: 'ink'
	);
	// Il «!» accompagna il colore: stato basso o finestra lunga critica.
	const alert = $derived(
		status === 'warn' || status === 'critical' ? status : (longWindowAlert?.status ?? null)
	);

	const showPct = $derived(
		hasLimits && remainingPct !== null && (alwaysShowPct || status !== 'ok')
	);

	// Respiro ammesso solo se exhausted, visibile, sullo schermo, documento attivo e motion non ridotto
	let chipNode = $state<HTMLButtonElement | null>(null);
	let onScreen = $state(false);
	let pageVisible = $state(true);
	const isAnimated = $derived(onScreen && pageVisible && !motionReduced());

	$effect(() => {
		const node = chipNode;
		if (!node || status !== 'exhausted') return;
		onScreen = false;
		const updateVisibility = () => {
			pageVisible = typeof document !== 'undefined' ? document.visibilityState !== 'hidden' : true;
		};
		updateVisibility();
		const observer = new IntersectionObserver(([entry]) => {
			const style = getComputedStyle(node);
			onScreen = entry.isIntersecting && style.visibility !== 'hidden' && style.display !== 'none';
		});
		observer.observe(node);
		document.addEventListener('visibilitychange', updateVisibility);
		return () => {
			observer.disconnect();
			document.removeEventListener('visibilitychange', updateVisibility);
		};
	});

	// Etichetta accessibile descrittiva conforme a WCAG
	const computedAriaLabel = $derived.by(() => {
		if (ariaLabel) return ariaLabel;
		if (status === 'exhausted') return m.quota_chip_exhausted();
		if (status === 'offline') return m.quota_chip_offline_aria();
		if (status === 'unconfigured') return m.quota_chip_unconfigured_aria();
		// Provider e percentuale possono mancare: gli spazi doppi si richiudono.
		const pct = remainingPct !== null ? `${remainingPct}%` : '';
		let text = m.quota_chip_aria({ provider: shortName ?? '', pct }).replace(/\s+/g, ' ').trim();
		if (longWindowAlert) {
			text += m.quota_chip_long_window_aria({ label: longWindowAlert.label, pct: longWindowAlert.remainingPct });
		}
		return text;
	});

	// Tooltip testuale completo (nessun attributo title nativo sul button)
	const computedTooltip = $derived.by(() => {
		if (title) return title;
		let t = computedAriaLabel;
		if (longWindowAlert && !title) {
			t += m.quota_chip_long_window_tooltip({ label: longWindowAlert.label, pct: longWindowAlert.remainingPct });
		}
		return t;
	});
</script>

<Tooltip text={computedTooltip} disabled={!computedTooltip}>
	<button
		bind:this={chipNode}
		type="button"
		class="quota-chip status-{status} {className}"
		class:is-breathing={status === 'exhausted' && isAnimated}
		class:quota-semantic={semanticColors}
		aria-label={computedAriaLabel}
		disabled={!interactive}
		onclick={(e) => {
			if (interactive) onclick?.(e);
		}}
	>
		{#if status === 'exhausted'}
			<span class="warn-icon"><IconWarning /></span>
		{/if}
		{#if logoId}
			<ProviderLogo provider={logoId} size={13} />
		{/if}
		{#if hasMeter}
			<Meter value={clampedRemaining / 100} cells={10} tone={meterTone} />
		{:else if status !== 'exhausted'}
			<IconQuota />
		{/if}

		{#if status === 'exhausted'}
			<span class="chip-label">{m.quota_chip_exhausted_short()}</span>
		{:else if status === 'offline'}
			<span class="chip-label">{m.quota_chip_offline()}</span>
		{:else if status === 'unconfigured'}
			<span class="chip-label">{m.quota_chip_unconfigured_short()}</span>
		{:else if showPct && remainingPct !== null}
			<span class="pct-value">{remainingPct}%</span>
		{/if}

		{#if alert && status !== 'exhausted'}
			<span class="alert-mark alert-{alert}" aria-hidden="true">!</span>
		{/if}

		{#if scheduledCount > 0}
			<span class="scheduled-count" aria-hidden="true"><IconSchedule />{scheduledCount}</span>
		{/if}

		{#if longWindowAlert}
			<span class="sr-only">{m.quota_chip_long_window_sr({ label: longWindowAlert.label, pct: longWindowAlert.remainingPct })}</span>
		{/if}
	</button>
</Tooltip>

<style>
	.quota-chip {
		background: transparent;
		border: 0;
		color: var(--ink-muted);
		padding: 3px 6px;
		font-size: var(--text-caption);
		line-height: 1.2;
		border-radius: var(--radius-sm);
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		transition: color var(--dur-fast) var(--ease-out),
			background var(--dur-fast) var(--ease-out);
		user-select: none;
		--icon-size: 13px;
	}

	.quota-chip:hover:not(:disabled) {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.quota-chip:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.quota-chip:disabled {
		cursor: default;
	}

	.scheduled-count {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		color: var(--ink-faint);
		--icon-size: 11px;
	}

	.chip-label {
		font-weight: 500;
	}

	.pct-value {
		font-family: var(--font-mono);
		font-weight: 600;
		color: var(--quota-ok, var(--ink));
	}

	.status-warn .pct-value,
	.alert-warn {
		color: var(--warn);
	}

	.status-critical .pct-value,
	.status-exhausted,
	.alert-critical,
	.alert-exhausted {
		color: var(--danger);
	}

	.status-offline :global(svg) {
		color: var(--warn);
	}

	.status-unconfigured {
		color: var(--ink-faint);
	}

	.alert-mark {
		font-family: var(--font-mono);
		font-weight: 700;
		margin-left: -3px;
	}

	.warn-icon {
		display: inline-flex;
	}

	.is-breathing .warn-icon {
		animation: quota-breathe 2.6s ease-in-out infinite;
	}

	@keyframes quota-breathe {
		50% {
			opacity: 0.4;
		}
	}
	:global([data-animations='false']) .warn-icon {
		animation: none !important;
	}
</style>
