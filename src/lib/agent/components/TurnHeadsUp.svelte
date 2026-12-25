<script lang="ts">
	// Heads-up di fine turno (Gate R40): una frase, prima del piè di
	// turno, solo quando c'e' qualcosa che l'utente rischia di perdere a meta'
	// del racconto. Due gesti soli: il clic sulla frase porta al punto del
	// turno, la X la segna come vista. Niente elenchi, niente pulsanti di
	// azione: chi vuole agire risponde nel composer.
	//
	// Nota a margine (GRA-003): nessuna scatola, l'ambra sta solo nel segno. La provenienza (agente, smol, fatti) e' nel tooltip, cosi'
	// una sintesi dedotta non si spaccia per un fatto (Principio 7).
	import { m } from '#lib/paraglide/messages.js';
	import { IconClose } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import type { TurnHeadsUp } from '../turnHeadsUp';

	let {
		headsUp,
		onGoto,
		onDismiss
	}: {
		headsUp: TurnHeadsUp;
		onGoto?: () => void;
		onDismiss: () => void;
	} = $props();

	const sourceLabel = $derived(
		headsUp.source === 'agent'
			? m.headsup_source_agent()
			: headsUp.source === 'smol'
				? m.headsup_source_smol()
				: m.headsup_source_facts()
	);
</script>

<aside class="turn-headsup rv-blur" style="--dur: 400ms; --blur: 4px;" aria-label={m.headsup_label()}>
	<span class="hu-mark" aria-hidden="true">!</span>
	<Tooltip text={`${sourceLabel} · ${m.headsup_goto_title()}`} placement="top">
		<button type="button" class="hu-text" onclick={() => onGoto?.()} disabled={!onGoto}>
			<span class="sr-only">{m.headsup_label()}</span>
			<span class="hu-sentence">{headsUp.text}</span>
		</button>
	</Tooltip>
	<Tooltip text={m.headsup_dismiss()} placement="top">
		<button type="button" class="hu-close" aria-label={m.headsup_dismiss_aria()} onclick={onDismiss}>
			<IconClose />
		</button>
	</Tooltip>
</aside>

<style>
	.turn-headsup {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		margin-top: var(--space-3);
		font-size: var(--text-trace);
		line-height: 1.45;
	}

	.turn-headsup > :global(:nth-child(2)) {
		flex: 1;
		min-width: 0;
	}

	.hu-mark {
		flex: none;
		font-family: var(--font-mono);
		font-weight: 700;
		color: var(--warn);
	}

	.hu-text {
		display: inline;
		min-width: 0;
		padding: 0;
		border: 0;
		background: none;
		color: var(--ink);
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.hu-text:disabled {
		cursor: default;
	}

	.hu-text:not(:disabled):hover .hu-sentence {
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
	}

	.hu-text:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
		border-radius: var(--radius-sm);
	}

	.hu-close {
		--icon-size: 12px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 20px;
		height: 20px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--ink-faint);
		transition: var(--transition-control);
		cursor: pointer;
	}

	.hu-close:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}
</style>
