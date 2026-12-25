<!--
  AccordionCard.svelte — Intelligent UI: Sezione collassabile per approfondimenti o dettagli tecnici.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { IconChevronRight } from '../../icons';
	import { m } from '../../paraglide/messages.js';

	let {
		title,
		badge,
		open = false,
		children
	}: {
		title?: string;
		badge?: string;
		open?: boolean;
		children?: Snippet;
	} = $props();

	// Titolo di riserva risolto a render time per seguire il cambio lingua.
	const heading = $derived(title || m.chat_v2_tray_quota_details());

	let isOpen = $state(false);
	$effect(() => {
		isOpen = open;
	});
</script>

<div class="accordion-card" class:open={isOpen}>
	<button
		type="button"
		class="accordion-trigger"
		onclick={() => (isOpen = !isOpen)}
		aria-expanded={isOpen}
	>
		<span class="chevron" class:expanded={isOpen} aria-hidden="true">
			<IconChevronRight />
		</span>
		<span class="accordion-title">{heading}</span>
		{#if badge}
			<span class="accordion-badge">{badge}</span>
		{/if}
	</button>

	{#if isOpen}
		<div class="accordion-content">
			{#if children}
				{@render children()}
			{/if}
		</div>
	{/if}
</div>

<style>
	.accordion-card {
		margin: var(--space-1) 0;
		/* Container query per adattare le dimensioni di tocco dell'intestazione */
		container-type: inline-size;
	}

	.accordion-trigger {
		width: 100%;
		min-height: 32px;
		display: flex;
		align-items: center;
		gap: 9px;
		padding: 0;
		background: transparent;
		border: none;
		cursor: pointer;
		color: var(--ink);
		font-size: var(--text-md);
		text-align: left;
	}

	.accordion-trigger:hover .chevron {
		color: var(--ink);
	}

	.chevron {
		display: inline-grid;
		place-items: center;
		--icon-size: 12px;
		color: var(--ink-muted);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.chevron.expanded {
		transform: rotate(90deg);
	}

	.accordion-title {
		flex: 1;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.accordion-badge {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.accordion-content {
		padding: 2px 0 8px 21px;
		font-size: var(--text-md);
		line-height: 22px;
		color: var(--ink-muted);
	}

	@media (pointer: coarse) {
		.accordion-trigger {
			min-height: 44px;
		}
	}

	@container (max-width: 520px) {
		.accordion-trigger {
			min-height: 44px;
		}
	}
</style>
