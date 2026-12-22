<script lang="ts">
	// Chat condotta da un client esterno (R-AGA-27): retino sul bordo e una
	// pillola in alto che, con un clic, passa il controllo all'utente.
	import { m } from '#lib/paraglide/messages.js';

	let { clientName, pill = true, onTake }: { clientName: string; pill?: boolean; onTake: () => void } = $props();
</script>

<div class="frame" aria-hidden="true"></div>
{#if pill}
	<div class="pill-slot">
		<button type="button" class="pill ui-press" onclick={onTake}>
			<span class="who">{m.agent_control_led_by({ client: clientName })}</span>
			<span class="take">{m.agent_control_take()}</span>
		</button>
	</div>
{/if}

<style>
	.frame {
		--edge: 34px;
		position: absolute;
		inset: 0;
		/* Sopra il piede della chat: il bordo e' tutto intorno. */
		z-index: var(--z-overlay);
		pointer-events: none;
		background:
			radial-gradient(circle, var(--brand-ink) 1px, transparent 1.2px) 0 0 / 6px 6px,
			radial-gradient(circle, var(--brand-ink) 1px, transparent 1.2px) 3px 3px / 6px 6px;
		/* Il retino sfuma verso l'interno da tutti e quattro i lati. */
		mask:
			linear-gradient(to right, #000, transparent var(--edge)),
			linear-gradient(to left, #000, transparent var(--edge)),
			linear-gradient(to bottom, #000, transparent var(--edge)),
			linear-gradient(to top, #000, transparent var(--edge));
		opacity: 0.8;
		animation: breathe 3.2s ease-in-out infinite alternate;
	}

	@keyframes breathe {
		from { opacity: 0.55; }
		to { opacity: 1; }
	}

	/* Nel flusso, non sopra: la richiesta fissata in alto resta leggibile. */
	.pill-slot {
		position: relative;
		z-index: var(--z-overlay);
		display: flex;
		flex: none;
		justify-content: center;
		padding: var(--space-2) var(--space-4) 0;
	}

	.pill {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: 100%;
		min-height: 32px;
		padding: 4px 6px 4px 14px;
		border: 1px solid color-mix(in oklab, var(--brand-ink) 40%, var(--line));
		border-radius: 999px;
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		box-shadow: var(--shadow-dock);
		cursor: pointer;
	}

	.pill:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: 2px;
	}

	.who {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.take {
		flex: none;
		padding: 3px 10px;
		border-radius: 999px;
		background: color-mix(in oklab, var(--brand-ink) 14%, transparent);
		color: var(--brand-ink);
		font-weight: 600;
	}

	@media (prefers-reduced-motion: reduce) {
		.frame { animation: none; }
	}
</style>
