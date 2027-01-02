<!-- Andamento per provider: una sagoma per serie, stessa scala per tutte. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	let { series, ticks, format }: {
		series: { provider: string; color: string; values: number[] }[];
		ticks: string[];
		format: (value: number) => string;
	} = $props();

	const WIDTH = 560;
	const HEIGHT = 170;

	const max = $derived(Math.max(0, ...series.flatMap((entry) => entry.values)));

	/** Curva che passa per i punti senza scendere sotto la base. */
	function line(values: number[]): string {
		const step = values.length > 1 ? WIDTH / (values.length - 1) : WIDTH;
		const points = values.map((value, i) => [i * step, HEIGHT - (max > 0 ? value / max : 0) * (HEIGHT - 8)]);
		if (points.length === 1) points.push([WIDTH, points[0][1]]);
		return points.reduce((path, [x, y], i) => {
			if (i === 0) return `M${x} ${y}`;
			const [px, py] = points[i - 1];
			const mid = (px + x) / 2;
			return `${path} C${mid} ${py} ${mid} ${y} ${x} ${y}`;
		}, '');
	}
</script>

<div class="chart">
	<small class="max">{format(max)}</small>
	<svg viewBox="0 0 {WIDTH} {HEIGHT}" preserveAspectRatio="none" role="img" aria-label={m.stg_stats_chart_aria({ peak: format(max) })}>
		<path class="rule" d="M0 8H{WIDTH} M0 {HEIGHT / 2}H{WIDTH} M0 {HEIGHT}H{WIDTH}" />
		{#each series as entry (entry.provider)}
			{@const path = line(entry.values)}
			<path d="{path} L{WIDTH} {HEIGHT} L0 {HEIGHT}Z" fill={entry.color} opacity="0.14" />
			<path class="stroke" d={path} stroke={entry.color} />
		{/each}
	</svg>
	<div class="axis" aria-hidden="true">{#each ticks as tick, i (i)}<span>{tick}</span>{/each}</div>
</div>

<style>
	.chart { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
	svg { display: block; width: 100%; height: 170px; overflow: visible; }
	.max, .axis { font-size: var(--text-xs); color: var(--ink-muted); }
	.max { align-self: flex-end; }
	.axis { display: flex; justify-content: space-between; }
	.rule { stroke: var(--line); stroke-width: 1; vector-effect: non-scaling-stroke; fill: none; }
	.stroke { fill: none; stroke-width: 1.5; vector-effect: non-scaling-stroke; }
</style>
