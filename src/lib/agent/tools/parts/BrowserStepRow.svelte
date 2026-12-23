<script lang="ts">
	// Riga di un passo nel browser: numero, azione, elemento e valore, motivo
	// dell'errore. La stessa resa serve alla scheda in chat e alla vista grande.
	import { m } from '#lib/paraglide/messages.js';
	import { IconCamera, IconWarning } from '#lib/icons.ts';
	import { browserStepLabel, type BrowserStep } from '../browserPath.ts';

	let { step, number }: { step: BrowserStep; number: number } = $props();
</script>

<span class="step" class:failed={!!step.error} class:quiet={step.kind === 'read' || step.kind === 'script'}>
	<span class="step-number tabular-nums">{number}</span>
	<span class="step-body">
		<span class="step-line">
			<span class="step-label">{browserStepLabel(step)}</span>
			{#if step.target}<span class="step-target" title={step.target}>{step.target}</span>{/if}
			{#if step.hidden}
				<span class="step-value">{m.bpath_value_hidden()}</span>
			{:else if step.value !== undefined}
				<span class="step-value" title={step.value}>"{step.value}"</span>
			{/if}
			{#if step.count > 1}<span class="step-count tabular-nums">×{step.count}</span>{/if}
		</span>
		{#if step.error}<span class="step-error">{step.error}</span>{/if}
	</span>
	{#if step.error}
		<span class="step-mark"><IconWarning aria-hidden="true" /></span>
	{:else if step.shot}
		<span class="step-mark"><IconCamera aria-hidden="true" /></span>
	{/if}
</span>

<style>
	.step {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		width: 100%;
		min-width: 0;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink);
		text-align: left;
	}

	.step-number {
		flex: 0 0 auto;
		min-width: 2ch;
		text-align: right;
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.step-body {
		display: flex;
		flex-direction: column;
		flex: 1 1 auto;
		min-width: 0;
	}

	.step-line {
		display: flex;
		align-items: baseline;
		gap: var(--space-1);
		min-width: 0;
	}

	.step-label,
	.step-count {
		flex: 0 0 auto;
	}

	.step-target,
	.step-value {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-muted);
	}

	.step-count {
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.quiet .step-label {
		color: var(--ink-muted);
	}

	.step-error {
		color: var(--danger);
		overflow-wrap: anywhere;
	}

	.step-mark {
		display: inline-flex;
		flex: 0 0 auto;
		align-self: center;
		color: var(--ink-faint);
		--icon-size: 13px;
	}

	.failed .step-mark {
		color: var(--danger);
	}
</style>
