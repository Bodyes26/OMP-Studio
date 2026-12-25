<!--
  Misura con due grafiche (GRA-012): caratteri, oppure barra piena. La scelta e'
  `data-meters` su :root, come per le animazioni: il componente non dipende dallo
  store e vale anche nella PWA. Il valore si legge sempre anche come testo accanto.
-->
<script lang="ts">
	let {
		value,
		cells = 12,
		tone = 'ink',
		label,
		stretch = false
	}: {
		/** Quota 0-1. */
		value: number;
		cells?: number;
		tone?: 'ink' | 'muted' | 'brand' | 'success' | 'warn' | 'danger';
		/** Nome accessibile; senza, la misura e' decorativa. */
		label?: string;
		/** Occupa tutta la larghezza disponibile. */
		stretch?: boolean;
	} = $props();

	const share = $derived(Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
	const full = $derived(Math.round(share * cells));
	// In modalita' estesa i caratteri vengono tagliati dal contenitore, non contati.
	const LONG = 400;
</script>

<span
	class="meter tone-{tone}"
	class:stretch
	style:--meter-share="{share * 100}%"
	style:--meter-cells={cells}
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
>
	<span class="chars" aria-hidden="true">
		<span class="full">{'%'.repeat(stretch ? LONG : full)}</span><span class="rest">{'·'.repeat(stretch ? LONG : cells - full)}</span>
	</span>
	<span class="bar" aria-hidden="true"><span class="fill"></span></span>
</span>

<style>
	.meter {
		--meter-ink: var(--ink);
		display: inline-flex;
		align-items: center;
		flex: none;
		min-width: 0;
	}
	.stretch { display: flex; flex: 1; }
	.tone-muted { --meter-ink: var(--ink-muted); }
	.tone-brand { --meter-ink: var(--brand-ink); }
	.tone-success { --meter-ink: var(--success); }
	.tone-warn { --meter-ink: var(--warn); }
	.tone-danger { --meter-ink: var(--danger); }

	.chars {
		display: flex;
		min-width: 0;
		overflow: hidden;
		white-space: pre;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		line-height: 16px;
		letter-spacing: 0.2px;
	}
	.full { color: var(--meter-ink); }
	.rest { color: var(--ink-faint); opacity: 0.75; }

	.stretch .chars { flex: 1; font-size: 8px; line-height: 9px; }
	.stretch .full { width: var(--meter-share); flex: none; overflow: hidden; transition: width var(--dur-slow) var(--ease-reveal); }
	.stretch .rest { flex: 1; min-width: 0; overflow: hidden; }

	.bar {
		display: none;
		width: calc(var(--meter-cells) * 6.8px);
		height: 6px;
		border-radius: 3px;
		background: var(--line-strong);
		overflow: hidden;
	}
	.stretch .bar { flex: 1; width: auto; height: 3px; }
	.fill { width: var(--meter-share); background: var(--meter-ink); transition: width var(--dur-slow) var(--ease-reveal); }

	:global(:root[data-meters='bars']) .chars { display: none; }
	:global(:root[data-meters='bars']) .bar { display: flex; }
</style>
