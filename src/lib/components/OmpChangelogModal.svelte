<!--
  OmpChangelogModal.svelte — Mostra le novita' e il changelog del binario omp.
  Usa Dialog accessibile, rendering Markdown nativo e schede non viste / completo.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Dialog from '#lib/ui/Dialog.svelte';
	import { ompChangelogStore } from '#lib/stores/ompChangelog.svelte.ts';
	import { lexMarkdown } from '#lib/agent/markdown.ts';
	import Markdown from '#lib/agent/components/Markdown.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';

	const activeMarkdown = $derived(
		ompChangelogStore.showFull || !ompChangelogStore.unseenMarkdown
			? ompChangelogStore.fullMarkdown
			: ompChangelogStore.unseenMarkdown
	);

	const parsedTokens = $derived(
		activeMarkdown ? lexMarkdown(activeMarkdown) : []
	);

	const showTabs = $derived(
		Boolean(
			ompChangelogStore.unseenMarkdown &&
				ompChangelogStore.fullMarkdown &&
				ompChangelogStore.unseenMarkdown !== ompChangelogStore.fullMarkdown
		)
	);

	// Le due schede si spostano con le frecce, come il Segmented condiviso;
	// senza il tab "non viste" resta una sola scheda e il tablist non esiste.
	function handleTabKeyDown(event: KeyboardEvent) {
		if (!showTabs) return;
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
		event.preventDefault();
		// Con due sole schede frecce, Home ed End finiscono sempre sull'altra:
		// nessun indice da mantenere, e il ciclo resta chiuso.
		const current = ompChangelogStore.showFull;
		const next =
			event.key === 'Home' ? false : event.key === 'End' ? true : !current;
		ompChangelogStore.showFull = next;
		document.getElementById(next ? 'changelog-tab-full' : 'changelog-tab-unseen')?.focus();
	}
</script>

<Dialog
	open={ompChangelogStore.isModalOpen}
	title={m.page_omp_changelog_modal_title()}
	onClose={() => ompChangelogStore.closeModal()}
	size="wide"
>
	{#snippet actions()}
		{#if showTabs}
			<div class="tabs-segmented" role="tablist">
				<button
					type="button"
					id="changelog-tab-unseen"
					class="tab-btn"
					class:active={!ompChangelogStore.showFull}
					role="tab"
					aria-selected={!ompChangelogStore.showFull}
					aria-controls="changelog-panel"
					tabindex={!ompChangelogStore.showFull ? 0 : -1}
					onclick={() => (ompChangelogStore.showFull = false)}
					onkeydown={handleTabKeyDown}
				>
					{m.page_omp_changelog_modal_tab_unseen()}
					{#if ompChangelogStore.changeCount > 0}
						<span class="tab-chip">{ompChangelogStore.changeCount}</span>
					{/if}
				</button>
				<button
					type="button"
					id="changelog-tab-full"
					class="tab-btn"
					class:active={ompChangelogStore.showFull}
					role="tab"
					aria-selected={ompChangelogStore.showFull}
					aria-controls="changelog-panel"
					tabindex={ompChangelogStore.showFull ? 0 : -1}
					onclick={() => (ompChangelogStore.showFull = true)}
					onkeydown={handleTabKeyDown}
				>
					{m.page_omp_changelog_modal_tab_full()}
				</button>
			</div>
		{/if}
	{/snippet}

	<div
		class="changelog-container"
		id="changelog-panel"
		role={showTabs ? 'tabpanel' : undefined}
		aria-labelledby={showTabs ? (ompChangelogStore.showFull ? 'changelog-tab-full' : 'changelog-tab-unseen') : undefined}
	>
		{#if parsedTokens.length > 0}
			<div class="changelog-content">
				<Markdown tokens={parsedTokens} />
			</div>
		{:else if ompChangelogStore.isLoading}
			<div class="loading-state" role="status" aria-live="polite">
				<StatusMark status="running" />
				<span>{m.page_omp_update_status_checking()}</span>
			</div>
		{:else}
			<p class="empty-hint">{m.page_omp_changelog_modal_empty()}</p>
		{/if}
	</div>

	{#snippet footer()}
		<div class="modal-footer-content">
			{#if ompChangelogStore.currentVersion}
				<span class="version-label">omp v{ompChangelogStore.currentVersion}</span>
			{:else}
				<span></span>
			{/if}
			<button
				type="button"
				class="ui-button ui-button-primary"
				onclick={() => ompChangelogStore.closeModal()}
			>
				{m.page_omp_changelog_modal_close()}
			</button>
		</div>
	{/snippet}
</Dialog>

<style>
	.tabs-segmented {
		display: inline-flex;
		align-items: center;
		padding: 2px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		gap: 2px;
	}

	.tab-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px;
		font-family: var(--font-ui, sans-serif);
		font-size: var(--text-xs, 12px);
		color: var(--ink-muted);
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		cursor: pointer;
		transition:
			color var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out);
	}

	.tab-btn:hover {
		color: var(--ink);
	}

	.tab-btn.active {
		color: var(--ink);
		background: var(--bg-raised);
		font-weight: 500;
	}

	.tab-chip {
		padding: 1px 5px;
		font-size: var(--text-meta);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: var(--brand-ink);
		background: color-mix(in srgb, var(--brand) 15%, transparent);
		border-radius: var(--radius-full);
	}

	.changelog-container {
		max-height: 65vh;
		overflow-y: auto;
		padding: var(--space-2, 8px) 0;
	}

	.changelog-content {
		color: var(--ink);
		font-size: var(--text-sm, 13px);
		line-height: 1.6;
	}

	.loading-state {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		text-align: center;
		padding: var(--space-8, 32px);
		color: var(--ink-muted);
	}

	.empty-hint {
		text-align: center;
		padding: var(--space-8, 32px);
		color: var(--ink-muted);
	}

	.modal-footer-content {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
	}

	.version-label {
		font-family: var(--font-mono, monospace);
		font-size: var(--text-xs, 12px);
		color: var(--ink-faint);
	}
</style>
