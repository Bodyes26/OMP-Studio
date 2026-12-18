<!--
  Controllo origin del primo messaggio (IMP-007), in chat sotto la bolla.

  Prima il controllo girava prima della bolla e senza segni: l'Invio sembrava
  non preso per tutta la durata dei fetch. Qui ogni copia dice cosa sta
  aspettando (GitHub, l'altra macchina) e come e' andata; la riga finale
  dice se si parte o se serve una scelta.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconWarning } from '#lib/icons.ts';
	import type { OriginStep } from '#lib/stores/gitPreflight.svelte.ts';

	let { check }: { check: { steps: readonly OriginStep[]; done: boolean } } = $props();

	const pending = $derived(check.steps.some((step) => step.phase === 'fetch' || step.phase === 'status'));
	const behind = $derived(check.steps.some((step) => step.phase === 'behind'));
	const summary = $derived(
		check.done
			? behind
				? m.origin_check_forced()
				: m.origin_check_done()
			: pending
				? m.origin_check_running()
				: behind
					? m.origin_check_choice()
					: m.origin_check_done()
	);

	function stepText(step: OriginStep): string {
		const machine = step.machine;
		switch (step.phase) {
			case 'fetch':
				return step.local ? m.origin_check_step_fetch_local({ machine }) : m.origin_check_step_fetch_remote({ machine });
			case 'status':
				return m.origin_check_step_status({ machine });
			case 'ok':
				return m.origin_check_step_ok({ machine });
			case 'behind':
				return m.origin_check_step_behind({ machine, count: step.behind ?? 0 });
			case 'unchecked':
				return m.origin_check_step_unchecked({ machine });
		}
	}
</script>

<div class="origin-check rv-blur" role="status" aria-live="polite">
	<div class="head">
		<span class="title">{m.origin_check_title()}</span>
		<span class="summary">{summary}</span>
	</div>
	<ul>
		{#each check.steps as step (step.key)}
			<li class={step.phase}>
				<span class="mark" aria-hidden="true">
					{#if step.phase === 'ok'}
						<IconCheck size={12} />
					{:else if step.phase === 'behind'}
						<IconWarning size={12} />
					{:else}
						<span class="dot"></span>
					{/if}
				</span>
				<span>{stepText(step)}</span>
			</li>
		{/each}
	</ul>
</div>

<style>
	.origin-check {
		margin: var(--space-2) 0 var(--space-3) auto;
		max-width: min(100%, 460px);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		background: var(--bg-raised);
		/* La scheda e' una riga di sistema del transcript: stesso corpo del racconto. */
		font: 400 var(--text-trace)/1.5 var(--font-ui);
		color: var(--ink);
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-2);
		align-items: baseline;
	}
	.title {
		font-weight: 550;
	}
	.summary {
		color: var(--ink-muted);
	}
	ul {
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		color: var(--ink-muted);
	}
	li + li {
		margin-top: 2px;
	}
	li.ok {
		color: var(--ink);
	}
	li.behind {
		color: var(--ink);
	}
	.mark {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 12px;
		/* Il segno si centra sulla prima riga, non sull'intero passo a capo. */
		height: 1.5em;
		flex: none;
	}
	li.ok .mark {
		color: var(--success, var(--ink));
	}
	li.behind .mark {
		color: var(--warn-glyph);
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: currentColor;
		opacity: 0.5;
	}
	li.fetch .dot,
	li.status .dot {
		animation: origin-pulse 1.1s var(--ease-out) infinite alternate;
	}
	@keyframes origin-pulse {
		from { opacity: 0.25; }
		to { opacity: 0.9; }
	}
	@media (prefers-reduced-motion: reduce) {
		li.fetch .dot,
		li.status .dot {
			animation: none;
			opacity: 0.7;
		}
	}
</style>
