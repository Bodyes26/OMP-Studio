<!--
  Card comune a codice, diff, tabelle, diagrammi, SVG, immagini, percorso nel
  browser e piani (GRA-016): testata con icona, nome, dato breve e comandi di
  testo a destra; corpo separato da una linea. I comandi usano `.cc-act`.
  A colonne strette la testata va a capo senza nascondere nulla.
-->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';

	let {
		icon: Icon,
		title = '',
		meta = '',
		label = undefined,
		heading,
		actions,
		children
	}: {
		icon?: Component;
		title?: string;
		meta?: string;
		/** Nome accessibile della regione, quando la card e' un punto di riferimento. */
		label?: string;
		/** Sostituisce il titolo (es. un interruttore di ripiegamento). */
		heading?: Snippet;
		actions?: Snippet;
		children?: Snippet;
	} = $props();
</script>

<div class="content-card" role={label ? 'region' : undefined} aria-label={label}>
	<div class="cc-head">
		{#if Icon}
			<span class="cc-icon" aria-hidden="true"><Icon /></span>
		{/if}
		{#if heading}
			{@render heading()}
		{:else if title}
			<span class="cc-title" {title}>{title}</span>
		{/if}
		{#if meta}
			<span class="cc-meta">{meta}</span>
		{/if}
		{#if actions}
			<span class="cc-actions">{@render actions()}</span>
		{/if}
	</div>
	{#if children}
		<div class="cc-body">{@render children()}</div>
	{/if}
</div>

<style>
	.content-card {
		display: flex;
		flex-direction: column;
		min-width: 0;
		max-width: 100%;
		margin: var(--space-2) 0;
		border: 1px solid var(--line);
		border-radius: calc(var(--radius) - 4px);
		background: var(--bg-base);
		overflow: hidden;
		font-family: var(--font-ui);
		container-type: inline-size;
	}

	.cc-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 9px;
		row-gap: 2px;
		min-height: 34px;
		padding: 2px 12px;
		font-size: var(--text-trace);
		color: var(--ink);
	}

	.cc-icon {
		display: inline-flex;
		flex: none;
		color: var(--ink-faint);
		--icon-size: 13px;
	}

	.cc-title {
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 550;
	}

	.cc-meta {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.cc-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 2px 14px;
		margin-left: auto;
		max-width: 100%;
	}

	.cc-body {
		min-width: 0;
		border-top: 1px solid var(--line);
		background: var(--bg-sunken);
	}

	.cc-body:empty {
		display: none;
	}

	/* Comandi di testo della testata. */
	.content-card :global(.cc-act) {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 0;
		background: none;
		border: 0;
		border-radius: 2px;
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
		--icon-size: 13px;
		transition: color var(--dur-fast) var(--ease-out);
	}

	.content-card :global(.cc-act:hover:not(:disabled)) {
		color: var(--ink);
	}

	.content-card :global(.cc-act:focus-visible) {
		outline: 2px solid var(--brand-ink);
		outline-offset: 2px;
	}

	.content-card :global(.cc-act:disabled) {
		opacity: 0.45;
		cursor: default;
	}

	@media (pointer: coarse) {
		.content-card :global(.cc-act) {
			min-height: 40px;
			min-width: 32px;
			justify-content: center;
		}
	}
</style>
