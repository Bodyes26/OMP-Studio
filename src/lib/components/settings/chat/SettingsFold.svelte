<!-- Gruppo richiudibile: <details> nativo, cosi' tastiera e stato sono quelli del sistema. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { IconChevronRight } from '#lib/icons.ts';

	let { title, summary, children }: { title: string; summary?: string; children: Snippet } = $props();
</script>

<details>
	<summary>
		<span class="chevron"><IconChevronRight /></span>
		<strong>{title}</strong>
		{#if summary}<span class="summary">{summary}</span>{/if}
	</summary>
	{@render children()}
</details>

<style>
	details { border-block: 1px solid var(--line); }
	summary { display: flex; align-items: center; gap: 8px; min-height: 40px; cursor: pointer; list-style: none; border-radius: var(--radius-sm); }
	summary::-webkit-details-marker { display: none; }
	summary:hover { background: var(--bg-hover); }
	details[open] { padding-bottom: 12px; }
	.chevron { display: inline-flex; flex: none; color: var(--ink-muted); --icon-size: 13px; }
	details[open] .chevron { transform: rotate(90deg); }
	strong { font-size: var(--text-body); font-weight: 600; }
	.summary { color: var(--ink-muted); font-size: var(--text-label); }
	@media (prefers-reduced-motion: no-preference) {
		:global(:root:not([data-animations='false'])) .chevron { transition: transform var(--dur-fast) var(--ease-out); }
	}
</style>
