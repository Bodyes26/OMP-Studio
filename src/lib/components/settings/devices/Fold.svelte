<!-- Gruppo chiuso finche' non serve: i pannelli pesanti si chiedono. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { IconChevronDown, IconChevronRight } from '#lib/icons.ts';

	let { title, meta, open = $bindable(false), children }: {
		title: string;
		meta?: string;
		open?: boolean;
		children: Snippet;
	} = $props();
	const id = $props.id();
</script>

<section class="fold">
	<button type="button" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>
		{#if open}<IconChevronDown />{:else}<IconChevronRight />{/if}
		<strong>{title}</strong>
		{#if meta}<span>{meta}</span>{/if}
	</button>
	{#if open}<div class="body" {id}>{@render children()}</div>{/if}
</section>

<style>
	.fold { border-bottom: 1px solid var(--line); }
	button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 12px 0; border: 0; background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	button:focus-visible { box-shadow: var(--focus-wash); }
	strong { font-size: var(--text-body); font-weight: 550; }
	span { color: var(--ink-faint); font-size: var(--text-label); }
	.body { display: flex; flex-direction: column; gap: var(--space-3); padding-bottom: var(--space-3); }
</style>
