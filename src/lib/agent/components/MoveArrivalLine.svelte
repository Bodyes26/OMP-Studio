<!-- «E' successo»: la chat e' arrivata su un altro computer (R-MI-102). -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck } from '#lib/icons.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { moveErrorText } from '../sessionMove.ts';
	import { runMoveAct, type LaneMove } from '../moveViews.ts';

	let { move }: { move: LaneMove } = $props();

	let busy = $state(false);
	let error = $state<string | null>(null);

	const count = $derived(move.view.arrived?.count ?? 0);
	// La stessa chat si guida da entrambi: cambia solo chi la fa girare.
	const runsHere = $derived(move.view.to.machine === linkStore.status.machineId);
	const text = $derived(
		!runsHere
			? m.move_line_driving({ machine: move.view.to.name })
			: count > 0
				? m.move_line_arrived_files({ machine: move.view.from.name, count })
				: m.move_line_arrived({ machine: move.view.from.name })
	);

	async function bringBack() {
		busy = true;
		error = null;
		try {
			await runMoveAct(move, { kind: 'undo' });
		} catch (failure) {
			error = moveErrorText(failure);
		} finally {
			busy = false;
		}
	}
</script>

<div class="move-line" role="status">
	<span class="mark" aria-hidden="true"><IconCheck /></span>
	<span class="text">{text}</span>
	{#if move.view.arrived?.canUndo}
		<button type="button" disabled={busy} aria-busy={busy} onclick={() => void bringBack()}>{m.move_line_files_back()}</button>
	{/if}
	{#if error}<span class="error" role="alert">{error}</span>{/if}
</div>

<style>
	.move-line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px var(--space-2);
		margin: var(--space-2) 0;
		color: var(--ink);
		font: 400 var(--text-trace)/1.6 var(--font-ui);
	}
	.mark {
		display: inline-flex;
		align-self: center;
		color: var(--success);
		--icon-size: 14px;
	}
	.text {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	button {
		min-height: 24px;
		padding: 0 var(--space-2);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		font-weight: 500;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		background: var(--bg-hover);
	}
	button:disabled {
		color: var(--ink-faint);
		cursor: default;
	}
	.error {
		flex-basis: 100%;
		color: var(--danger);
	}
</style>
