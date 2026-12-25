<!-- Linea che apre il turno: ora e linea che si consuma (GRA-002). -->
<script lang="ts">
	import { getLocale } from '#lib/paraglide/runtime.js';
	import ErodedLine from '#lib/ui/ErodedLine.svelte';

	let { at, seed = 1 }: { at?: number; seed?: number } = $props();
	const date = $derived(at ? new Date(at) : null);
</script>

<div class="turn-rule">
	{#if date}
		<time datetime={date.toISOString()} title={date.toLocaleString(getLocale())}>{date.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' })}</time>
	{/if}
	<ErodedLine {seed} />
</div>

<style>
	.turn-rule {
		display: flex;
		align-items: center;
		gap: 10px;
		padding-bottom: var(--space-4);
		user-select: none;
	}
	time {
		flex: none;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}
</style>
