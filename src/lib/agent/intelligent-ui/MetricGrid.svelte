<!--
  MetricGrid.svelte — Intelligent UI: Griglia di metriche e indicatori KPI.
-->
<script lang="ts">
	import StatCard, { type StatItem } from './StatCard.svelte';

	let { items = [] }: { items: StatItem[] } = $props();
</script>

<div class="metric-grid-container">
	<div class="metric-grid">
		{#each items as item, i (i)}
			<StatCard {...item} />
		{/each}
	</div>
</div>

<style>
	.metric-grid-container {
		margin: var(--space-3) 0;
	}

	.metric-grid {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3) 34px;
	}
</style>
