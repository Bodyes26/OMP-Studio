<!--
  ProcessStepper.svelte — Intelligent UI: Visualizzatore a fasi / passi operativi per piani e checklist.
-->
<script lang="ts">
	import { IconChevronDown, IconStatusDone, IconStatusPending, IconStatusRunning } from '../../icons';
	import { m } from '../../paraglide/messages.js';

	export interface StepItem {
		id?: string | number;
		title: string;
		status?: 'done' | 'current' | 'pending';
		description?: string;
	}

	let {
		steps = [],
		currentStep = 0
	}: {
		steps: StepItem[];
		currentStep?: number;
	} = $props();

	function statusLabel(status: NonNullable<StepItem['status']>): string {
		return status === 'done'
			? m.l10n_intui_step_done()
			: status === 'current'
				? m.l10n_intui_step_current()
				: m.l10n_intui_step_pending();
	}

	let expandedSteps = $state<Record<number, boolean>>({});

	function toggleStep(idx: number) {
		expandedSteps[idx] = !expandedSteps[idx];
	}
</script>

<div class="stepper-card">
	<div class="stepper-list">
		{#each steps as step, idx (idx)}
			{@const status = step.status || (idx < currentStep ? 'done' : idx === currentStep ? 'current' : 'pending')}
			{@const isExpanded = expandedSteps[idx] ?? (status === 'current')}

			<div class="step-item step-{status}">
				<div class="step-line" class:hide={idx === steps.length - 1}></div>

				<div class="step-indicator" role="img" aria-label={statusLabel(status)} title={statusLabel(status)}>
					{#if status === 'done'}
						<IconStatusDone />
					{:else if status === 'current'}
						<IconStatusRunning />
					{:else}
						<IconStatusPending />
					{/if}
				</div>

				<div class="step-main">
					<div
						class="step-header"
						role="button"
						tabindex="0"
						onclick={() => step.description && toggleStep(idx)}
						onkeydown={(e) => {
							if ((e.key !== 'Enter' && e.key !== ' ') || !step.description) return;
							e.preventDefault();
							toggleStep(idx);
						}}
					>
						<span class="step-title">{step.title || m.l10n_intui_step_default_title({ n: idx + 1 })}</span>
						{#if step.description}
							<span class="expand-arrow" class:rotated={isExpanded}>
								<IconChevronDown />
							</span>
						{/if}
					</div>

					{#if step.description && isExpanded}
						<div class="step-desc">
							{step.description}
						</div>
					{/if}
				</div>
			</div>
		{/each}
	</div>
</div>

<style>
	.stepper-card {
		margin: var(--space-3) 0;
		/* Container query per i target di tocco su colonna chat stretta */
		container-type: inline-size;
	}

	.stepper-list {
		display: flex;
		flex-direction: column;
	}

	.step-item {
		display: flex;
		align-items: stretch;
		gap: var(--space-3);
		position: relative;
	}

	.step-line {
		position: absolute;
		left: 6px;
		top: 19px;
		bottom: -3px;
		width: 1px;
		background: var(--line-strong);
	}

	.step-line.hide {
		display: none;
	}

	.step-indicator {
		display: flex;
		justify-content: center;
		align-items: flex-start;
		width: 13px;
		flex: none;
		padding-top: 4px;
		--icon-size: 13px;
		color: var(--ink-faint);
	}

	.step-done .step-indicator {
		color: var(--success);
	}

	.step-current .step-indicator {
		color: var(--brand-ink);
	}

	.step-main {
		flex: 1;
		min-width: 0;
		padding-bottom: 12px;
	}

	.step-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		cursor: pointer;
	}

	.step-title {
		font-size: var(--text-md);
		line-height: 22px;
		font-weight: 550;
		color: var(--ink);
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.step-pending .step-title {
		color: var(--ink-muted);
	}

	.expand-arrow {
		display: inline-grid;
		place-items: center;
		--icon-size: 13px;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.expand-arrow.rotated {
		transform: rotate(180deg);
	}

	.step-desc {
		font-size: var(--text-body);
		color: var(--ink-muted);
		line-height: 1.45;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	/* Su touch screen o colonne chat strette target di tocco >=44px */
	@media (pointer: coarse) {
		.step-header {
			min-height: 44px;
		}

		.step-indicator {
			padding-top: 15px;
		}

		.step-line {
			top: 30px;
		}
	}

	@container (max-width: 480px) {
		.step-header {
			min-height: 44px;
		}

		.step-indicator {
			padding-top: 15px;
		}

		.step-line {
			top: 30px;
		}
	}
</style>
