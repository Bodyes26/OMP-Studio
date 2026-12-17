<script lang="ts">
	// Barra contestuale «Cita / Copia» sopra la selezione nelle risposte.
	// Un solo componente montato disegna la barra; tutti gli altri si limitano
	// ad acquisire i listener condivisi finche' restano montati.
	import { m } from '#lib/paraglide/messages.js';
	import { IconCopy, IconQuote } from '#lib/icons.ts';
	import {
		acquireQuoteSelection,
		copySelected,
		nextQuoteOwnerId,
		quoteOwnerState,
		quotePopup,
		quoteSelected
	} from '../quoteSelection.svelte';

	const id = nextQuoteOwnerId();
	$effect(() => {
		if (quoteOwnerState.active === 0) quoteOwnerState.active = id;
	});
	$effect(() => () => {
		if (quoteOwnerState.active === id) quoteOwnerState.active = 0;
	});
	$effect(() => acquireQuoteSelection());

	const isOwner = $derived(quoteOwnerState.active === id);

	// La barra vive sul body: dentro la rivelazione per frasi un antenato con
	// filtro o transform renderebbe relativo il position:fixed e la sfocerebbe.
	function portal(node: HTMLElement) {
		if (typeof document === 'undefined') return;
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}
</script>

{#if isOwner && quotePopup.visible}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		use:portal
		class="quote-selection-bar rv-lift"
		role="toolbar"
		aria-label={m.replies_quote_actions()}
		style:left="{quotePopup.left}px"
		style:top="{quotePopup.top}px"
		onmousedown={(event) => event.preventDefault()}
		onpointerdown={(event) => event.stopPropagation()}
		onmouseup={(event) => event.stopPropagation()}
	>
		<button
			type="button"
			class="quote-selection-btn"
			title={m.replies_quote_cite()}
			onclick={() => quoteSelected()}
		>
			<IconQuote aria-hidden="true" />
			<span>{m.replies_quote_cite()}</span>
		</button>
		<button
			type="button"
			class="quote-selection-btn"
			title={m.replies_quote_copy()}
			onclick={() => void copySelected()}
		>
			<IconCopy aria-hidden="true" />
			<span>{m.replies_quote_copy()}</span>
		</button>
	</div>
{/if}

<style>
	.quote-selection-bar {
		position: fixed;
		z-index: var(--z-overlay);
		display: inline-flex;
		align-items: center;
		gap: 2px;
		padding: 3px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-raise);
		color: var(--ink);
		animation: quote-bar-in var(--dur-fast) var(--ease-out);
	}

	.quote-selection-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 26px;
		padding: 2px 8px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-label);
		font-weight: 500;
		cursor: pointer;
		white-space: nowrap;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.quote-selection-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.quote-selection-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}

	.quote-selection-btn :global(svg) {
		--icon-size: 13px;
	}

	@keyframes quote-bar-in {
		from {
			opacity: 0;
			transform: translateY(4px) scale(0.98);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.quote-selection-bar {
			animation: none;
		}
		.quote-selection-btn {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .quote-selection-bar {
		animation: none;
	}

	:global(:root[data-animations='false']) .quote-selection-btn {
		transition: none;
	}
</style>
