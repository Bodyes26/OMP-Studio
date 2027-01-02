<!-- Esempio dichiarato: che cosa succede a tre comandi pesanti lanciati insieme. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { PerformanceSettings } from '#lib/stores/settings.svelte.ts';

	let { mode }: { mode: PerformanceSettings['heavyCommands'] } = $props();

	const running = $derived({ auto: 1, one: 1, two: 2, off: 3 }[mode]);
	const lanes = $derived([
		{ project: m.stg_perf_example_web(), command: 'npm run build' },
		{ project: m.stg_perf_example_mobile(), command: 'npm test' },
		{ project: 'API', command: 'cargo check' }
	]);
</script>

<section aria-labelledby="perf-example">
	<p><strong id="perf-example">{m.stg_perf_example()}</strong> {m.stg_perf_example_detail()}</p>
	<ul>
		{#each lanes as lane, index (lane.command)}
			{@const state = index < running ? 'run' : mode === 'auto' && index === 1 ? 'maybe' : 'wait'}
			<li class={state}>
				<span class="project">{lane.project}</span>
				<code>{lane.command}</code>
				<span class="state">
					{state === 'run' ? m.stg_perf_running() : state === 'maybe' ? m.stg_perf_maybe() : m.stg_perf_waiting()}
				</span>
			</li>
		{/each}
	</ul>
</section>

<style>
	p { margin: 0 0 8px; color: var(--ink-muted); font-size: var(--text-label); }
	p strong { margin-right: 8px; font-weight: 600; }
	ul { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: 14px; min-height: 35px; padding: 0 12px; border: 1px dashed var(--line-strong); border-radius: var(--radius-md); color: var(--ink-muted); font-size: var(--text-label); }
	li.run { color: var(--ink); }
	.project { width: 108px; font-weight: 500; }
	code { flex: 1; font-family: var(--font-mono); }
	.run .state { color: var(--success); }
	.maybe .state { color: var(--warn); }
</style>
