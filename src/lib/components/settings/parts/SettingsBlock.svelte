<!-- Gruppo di righe con titolo e filo; sempre espanso. -->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';

	let { title, icon: Icon, detail, actions, children }: {
		title: string;
		icon?: Component;
		detail?: string;
		actions?: Snippet;
		children: Snippet;
	} = $props();
	const id = $props.id();
</script>

<section aria-labelledby={id}>
	<div class="head">
		{#if Icon}<span class="icon"><Icon /></span>{/if}
		<h3 {id}>{title}</h3>
		{#if actions}<div class="actions">{@render actions()}</div>{/if}
	</div>
	{#if detail}<p>{detail}</p>{/if}
	{@render children()}
</section>

<style>
	section { min-width: 0; }
	.head { display: flex; align-items: center; gap: 8px; min-height: 28px; padding-bottom: 6px; border-bottom: 1px solid var(--line-strong); }
	.icon { display: inline-flex; color: var(--brand-ink); --icon-size: 15px; }
	h3 { margin: 0; font-size: var(--text-md); font-weight: 600; letter-spacing: -0.01em; }
	.actions { display: flex; align-items: center; gap: var(--space-2); margin-left: auto; }
	p { margin: 8px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
</style>
