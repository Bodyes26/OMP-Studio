<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		deleteProjectDraft,
		draftTitle,
		projectDrafts,
		restoreProjectDraft,
		type ProjectDraft
	} from '#lib/agent/projectDrafts.svelte.ts';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
	import ProjectDraftItem from './ProjectDraftItem.svelte';

	let {
		projectIds,
		onRestore,
		onRestored
	}: {
		projectIds: readonly string[];
		/**
		 * Sostituisce l'emissione standard dell'evento: il cassetto coda cambia
		 * progetto prima di consegnare la bozza al composer.
		 */
		onRestore?: (draft: ProjectDraft) => void;
		/** Avvisa dopo il ripristino (il cassetto si chiude per mostrare il composer). */
		onRestored?: () => void;
	} = $props();

	onMount(() => {
		void projectDrafts.load();
	});

	const drafts = $derived(projectDrafts.draftsForProjects(projectIds));
	const loadFailed = $derived(projectDrafts.status === 'error');
	let confirmingId = $state<string | null>(null);
	let confirmAnchor = $state<HTMLElement | null>(null);
	const confirmingDraft = $derived(
		confirmingId ? (drafts.find((draft) => draft.id === confirmingId) ?? null) : null
	);
	const confirmingTitle = $derived(
		confirmingDraft ? draftTitle(confirmingDraft) || m.project_drafts_untitled() : ''
	);

	// Se la voce sparisce mentre la conferma e' aperta (per esempio da un'altra
	// finestra), il popover non deve restare agganciato a nulla.
	$effect(() => {
		if (confirmingId && !confirmingDraft) {
			confirmingId = null;
			confirmAnchor = null;
		}
	});

	function handleRestore(draft: ProjectDraft) {
		if (onRestore) onRestore(draft);
		else restoreProjectDraft(draft);
		onRestored?.();
	}

	function openDelete(draft: ProjectDraft, anchor: HTMLElement) {
		confirmingId = draft.id;
		confirmAnchor = anchor;
	}

	function closeConfirm() {
		if (confirmingId === null) return;
		confirmingId = null;
		confirmAnchor = null;
	}

	async function confirmDelete() {
		const id = confirmingId;
		if (!id) return;
		try {
			await deleteProjectDraft(id);
			confirmingId = null;
			confirmAnchor = null;
		} catch (failure) {
			// AnchoredConfirm mostra l'errore dentro lo stesso popover e lascia
			// «Riprova» al posto giusto; qui non si perde il motivo reale.
			throw new Error(
				failure instanceof Error && failure.message.trim()
					? failure.message
					: m.project_drafts_delete_failed()
			);
		}
	}
</script>

{#if drafts.length > 0 || loadFailed}
	<section class="drafts" aria-label={m.project_drafts_section()}>
		<div class="drafts-head">
			<span class="drafts-label">{m.project_drafts_section()}</span>
			{#if drafts.length > 0}
				<span class="drafts-count">{drafts.length}</span>
			{/if}
			{#if loadFailed}
				<button
					type="button"
					class="drafts-retry"
					onclick={() => void projectDrafts.load(true)}
				>
					{m.alert_retry()}
				</button>
			{/if}
		</div>
		{#if loadFailed}
			<p class="drafts-error" role="status">{m.project_drafts_load_failed()}</p>
		{/if}
		{#if drafts.length > 0}
			<ul class="draft-list" aria-label={m.project_drafts_list_aria()}>
				{#each drafts as draft (draft.id)}
					<ProjectDraftItem {draft} onRestore={handleRestore} onDelete={openDelete} />
				{/each}
			</ul>
		{/if}
	</section>
{/if}

<AnchoredConfirm
	open={confirmingId !== null}
	anchor={confirmAnchor}
	title={m.project_drafts_delete_confirm_title()}
	body={m.project_drafts_delete_confirm_body({ title: confirmingTitle || m.project_drafts_untitled() })}
	confirmLabel={m.project_drafts_delete_confirm_action()}
	cancelLabel={m.common_cancel()}
	tone="danger"
	errorTitle={m.project_drafts_delete_failed_title()}
	onConfirm={confirmDelete}
	onCancel={closeConfirm}
/>

<style>
	.drafts {
		margin-top: var(--space-1);
		padding: var(--space-2) 0 var(--space-1);
		border-top: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.drafts-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-2);
		min-height: 22px;
	}

	.drafts-label {
		flex: 1;
		min-width: 0;
		color: var(--ink-faint);
		font-size: var(--text-group-label);
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.drafts-count {
		flex: none;
		min-width: 17px;
		height: 17px;
		padding: 0 var(--space-1);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-full);
		background: var(--bg-raised);
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}

	.drafts-retry {
		border: 0;
		padding: 0;
		background: transparent;
		color: var(--brand);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		border-radius: var(--radius-sm);
	}

	.drafts-retry:hover {
		text-decoration: underline;
	}

	.drafts-retry:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.drafts-error {
		margin: 0;
		padding: 2px var(--space-2) var(--space-1);
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.4;
	}

	.draft-list {
		list-style: none;
		margin: 0;
		padding: 0 var(--space-1);
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
</style>
