<!--
  Avviso e scelta della protezione «una sola esecuzione per ramo» (S69, R-MI-94).

  - Con un lavoro noto su una macchina scollegata: avvisa del rischio di due
    agenti sullo stesso ramo e chiede conferma esplicita (mai automatica).
  - Con due lavori attivi sullo stesso ramo: blocca i nuovi avvii e mostra i
    due lavori distinti, per far scegliere quale proseguire. Nessun arresto
    o unione automatici.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Dialog from '#lib/ui/Dialog.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { executionGuardStore } from '#lib/stores/executionGuardStore.svelte.ts';
	import { executionLabel, type ExecutionClaim } from '#lib/stores/executionGuard.ts';

	let { onChoose }: { onChoose: (claim: ExecutionClaim) => void } = $props();
	let dismissed = $state<string | null>(null);
	const force = $derived(executionGuardStore.forceRequest);
	const conflict = $derived(executionGuardStore.conflicts[0] ?? null);
	const conflictSignature = $derived(
		conflict ? `${conflict.key}|${conflict.executions.map((claim) => claim.id).join(',')}` : ''
	);

	$effect(() => {
		if (executionGuardStore.conflictBlocks > 0) dismissed = null;
	});

	function machineOf(claim: ExecutionClaim): string {
		return executionGuardStore.machineName(claim.machineId, claim);
	}

	function timeOf(claim: ExecutionClaim): string {
		if (!claim.startedAt || claim.startedAt <= 0) return '';
		try {
			return new Date(claim.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
		} catch {
			return '';
		}
	}

	function choose(claim: ExecutionClaim): void {
		if (!conflict) return;
		void executionGuardStore.choose(conflict.key, claim.id).then(choice => {
			if (choice) onChoose(claim);
		});
	}
</script>

<ConfirmDialog
	open={force !== null}
	title={m.execution_guard_offline_title()}
	message={force ? m.execution_guard_offline_body({ branch: force.branch, machine: force.machineName(force.execution.machineId) }) : ''}
	confirmLabel={m.execution_guard_force_confirm()}
	cancelLabel={m.common_cancel()}
	tone="danger"
	onConfirm={() => executionGuardStore.answerForce(true)}
	onCancel={() => executionGuardStore.answerForce(false)}
/>

<Dialog
	open={!!conflict && force === null && dismissed !== conflictSignature}
	title={conflict ? m.execution_guard_conflict_title({ branch: conflict.executions[0]?.branch ?? 'main' }) : ''}
	onClose={() => { dismissed = conflictSignature; }}
	dismissible={true}
>
	{#snippet body()}
		{#if conflict}
			<p class="guard-conflict-intro">{m.execution_guard_conflict_body()}</p>
			<ul class="guard-conflict-list">
				{#each conflict.executions as claim (claim.id)}
					<li class="guard-conflict-row">
						<div class="guard-conflict-work">
							<span class="guard-conflict-title">{executionLabel(claim)}</span>
							<span class="guard-conflict-meta">
								{machineOf(claim)}{#if claim.laneId} · {claim.laneId}{/if}{#if timeOf(claim)} · {timeOf(claim)}{/if}
							</span>
							{#if claim.forced}
								<span class="guard-conflict-badge">{m.execution_guard_forced_badge()}</span>
							{/if}
						</div>
						<button type="button" class="ui-button ui-button-secondary ui-press" onclick={() => choose(claim)}>
							{m.execution_guard_choose()}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	{/snippet}
</Dialog>

<style>
	.guard-conflict-intro {
		margin: 0 0 12px;
		font-size: var(--text-body);
		line-height: 1.45;
		color: var(--ink-muted);
		text-wrap: pretty;
	}
	.guard-conflict-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.guard-conflict-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
	}
	.guard-conflict-work {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.guard-conflict-title {
		font-size: var(--text-body);
		font-weight: 550;
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.guard-conflict-meta {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	.guard-conflict-badge {
		align-self: flex-start;
		font-size: var(--text-caption);
		color: var(--warn);
	}
	.guard-conflict-row button {
		flex: none;
	}
</style>
