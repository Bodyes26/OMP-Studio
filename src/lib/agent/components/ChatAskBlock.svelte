<!--
	«Ti chiede»: blocco in fondo alla chat quando Studio ha bisogno di una
	decisione dell'utente (RAM-032). Una domanda, un pulsante largo consigliato e
	al massimo due alternative. Durante l'unione mostra l'avanzamento (RAM-042).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { chatReveal } from '../motion.ts';

	interface AskAction {
		label: string;
		run: () => void | Promise<unknown>;
	}

	let { title, text, primary, secondary = [], children }: {
		title: string;
		text?: string;
		primary: AskAction & { disabled?: boolean; busyLabel?: string };
		secondary?: readonly AskAction[];
		children?: Snippet;
	} = $props();

	/** Finche' una scelta e' in corso nessun pulsante si preme due volte. */
	let busy = $state<string | null>(null);

	async function run(action: AskAction) {
		if (busy) return;
		busy = action.label;
		try {
			await action.run();
		} finally {
			busy = null;
		}
	}
</script>

<section class="ask-block" aria-label={title} transition:chatReveal={{ duration: 220, blur: 4, distance: 3 }}>
	<h3 aria-live={primary.disabled !== undefined ? 'polite' : undefined}>{title}</h3>
	{#if text}<p>{text}</p>{/if}
	{@render children?.()}
	<button type="button" class="main-action ui-press" disabled={primary.disabled || busy !== null} aria-busy={busy === primary.label} onclick={() => void run(primary)}>
		{busy === primary.label && primary.busyLabel ? primary.busyLabel : primary.label}
	</button>
	{#if secondary.length > 0}
		<div class="others">
			{#each secondary as action (action.label)}
				<button type="button" class="ui-press" disabled={busy !== null} aria-busy={busy === action.label} onclick={() => void run(action)}>
					{action.label}
				</button>
			{/each}
		</div>
	{/if}
</section>

<style>
	.ask-block {
		margin: var(--space-4) 0 var(--space-2);
		padding: 20px;
		border: 1px solid var(--line-strong);
		border-radius: 16px;
		background: var(--bg-raised);
		color: var(--ink);
		font: 400 var(--text-body)/1.5 var(--font-ui);
	}
	h3 {
		margin: 0;
		font-size: 17px;
		font-weight: 600;
		line-height: 1.35;
		text-wrap: balance;
	}
	p {
		margin: 6px 0 0;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}
	button {
		font: inherit;
		font-weight: 500;
		cursor: pointer;
		border-radius: var(--radius-lg);
	}
	button:disabled {
		cursor: default;
		opacity: 0.6;
	}
	button:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: 2px;
	}
	.main-action {
		width: 100%;
		min-height: 42px;
		margin-top: 16px;
		padding: 0 var(--space-4);
		border: 0;
		background: var(--brand-ink);
		color: var(--bg-sunken);
		font-weight: 600;
	}
	.main-action:hover:not(:disabled) {
		background: color-mix(in oklab, var(--brand-ink) 88%, var(--ink));
	}
	.others {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}
	.others button {
		flex: 1 1 140px;
		min-height: 36px;
		padding: 0 var(--space-3);
		border: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
	}
	.others button:hover:not(:disabled) {
		background: var(--bg-hover);
	}
</style>
