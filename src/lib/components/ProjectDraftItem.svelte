<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { draftTitle, type ProjectDraft } from '#lib/agent/projectDrafts.svelte.ts';
	import { IconAttach, IconFileText, IconTrash } from '#lib/icons.ts';

	let {
		draft,
		onRestore,
		onDelete
	}: {
		draft: ProjectDraft;
		onRestore: (draft: ProjectDraft) => void;
		onDelete: (draft: ProjectDraft, anchor: HTMLElement) => void;
	} = $props();

	let deleteButton = $state<HTMLButtonElement | null>(null);
	const title = $derived(draftTitle(draft) || m.project_drafts_untitled());
	const attachmentCount = $derived(draft.attachments.length);
</script>

<li class="draft-item">
	<button
		type="button"
		class="draft-open"
		onclick={() => onRestore(draft)}
		aria-label={m.project_drafts_restore_aria({ title })}
		title={m.project_drafts_restore_title()}
	>
		<IconFileText />
		<span class="draft-title">{title}</span>
		{#if attachmentCount > 0}
			<span
				class="draft-meta"
				aria-hidden="true"
				title={m.project_drafts_attachments_title({ count: attachmentCount })}
			>
				<IconAttach />
				<span class="draft-meta-count">{attachmentCount}</span>
			</span>
		{/if}
	</button>
	<button
		bind:this={deleteButton}
		type="button"
		class="draft-delete"
		onclick={() => deleteButton && onDelete(draft, deleteButton)}
		aria-label={m.project_drafts_delete_aria({ title })}
		title={m.project_drafts_delete_title()}
	>
		<IconTrash />
	</button>
</li>

<style>
	.draft-item {
		display: flex;
		align-items: center;
		gap: 1px;
		min-width: 0;
		border-radius: var(--radius-md);
		--icon-size: 14px;
	}

	.draft-open,
	.draft-delete {
		border: 0;
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.draft-open {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 28px;
		padding: 4px var(--space-2);
		text-align: left;
		border-radius: var(--radius-md);
	}

	.draft-open :global(svg) {
		flex: none;
		color: var(--ink-faint);
	}

	.draft-title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-size: var(--text-label);
		line-height: 1.35;
	}

	.draft-meta {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		flex: none;
		color: var(--ink-faint);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		--icon-size: 12px;
	}

	.draft-meta :global(svg) {
		color: var(--ink-faint);
	}

	.draft-delete {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border-radius: var(--radius-md);
		color: var(--ink-faint);
		opacity: 0.7;
	}

	.draft-open:hover,
	.draft-delete:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.draft-delete:hover {
		color: var(--danger);
		opacity: 1;
	}

	.draft-item:hover .draft-delete,
	.draft-item:focus-within .draft-delete {
		opacity: 1;
	}

	.draft-open:focus-visible,
	.draft-delete:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	@media (prefers-reduced-motion: reduce) {
		.draft-open,
		.draft-delete {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .draft-open,
	:global(:root[data-animations='false']) .draft-delete {
		transition: none;
	}
</style>
