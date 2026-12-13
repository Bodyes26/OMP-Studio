<script lang="ts">
	/**
	 * RAM-014: merge locale del ramo nella sua base, senza checkout.
	 * Tre metodi espliciti; i conflitti restano nel ramo, la base non si tocca.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import Dialog from '#lib/ui/Dialog.svelte';
	import type { MergeMode } from '#lib/git/api.ts';

	let {
		open,
		source,
		target,
		busy,
		onConfirm,
		onCancel
	}: {
		open: boolean;
		source: string;
		target: string;
		busy: boolean;
		onConfirm: (mode: MergeMode) => void;
		onCancel: () => void;
	} = $props();

	let mode = $state<MergeMode>('ff');

	$effect(() => {
		if (open) mode = 'ff';
	});
</script>

<Dialog {open} title={m.gitcol_merge_title({ branch: source, base: target })} onClose={onCancel}>
	{#snippet body()}
		<div class="merge-modes" role="radiogroup" aria-label={m.gitcol_merge_method()}>
			{#each [{ value: 'ff', label: m.gitcol_merge_ff() }, { value: 'merge', label: m.gitcol_merge_commit() }, { value: 'squash', label: m.gitcol_merge_squash() }] as option (option.value)}
				<label class="mode-row">
					<input
						type="radio"
						name="git-merge-mode"
						value={option.value}
						checked={mode === option.value}
						onchange={() => (mode = option.value as MergeMode)}
					/>
					<span>{option.label}</span>
				</label>
			{/each}
		</div>
		<p class="merge-note">{m.gitcol_merge_note({ base: target })}</p>
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-ghost" onclick={onCancel}>{m.common_cancel()}</button>
		<button
			type="button"
			class="ui-button ui-button-primary"
			disabled={busy}
			onclick={() => onConfirm(mode)}
		>
			{m.gitcol_merge_confirm()}
		</button>
	{/snippet}
</Dialog>

<style>
	.merge-modes {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.mode-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-body);
		color: var(--ink);
		cursor: pointer;
	}

	.mode-row input {
		accent-color: var(--brand-ink);
	}

	.merge-note {
		margin: var(--space-2) 0 0;
		font-size: var(--text-meta);
		color: var(--ink-muted);
		line-height: 1.4;
	}
</style>
