<script lang="ts">
	/**
	 * RAM-013: creazione della PR su GitHub con titolo e descrizione proposti.
	 * Base = base del ramo; la bozza e' una scelta esplicita.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import Dialog from '#lib/ui/Dialog.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { IconSparkles } from '#lib/icons.ts';

	let {
		open,
		branch,
		base,
		title,
		description,
		draft,
		suggesting,
		creating,
		error,
		onTitle,
		onBody,
		onDraft,
		onSuggest,
		onCreate,
		onCancel
	}: {
		open: boolean;
		branch: string;
		base: string;
		title: string;
		description: string;
		draft: boolean;
		suggesting: boolean;
		creating: boolean;
		error: string | null;
		onTitle: (text: string) => void;
		onBody: (text: string) => void;
		onDraft: (value: boolean) => void;
		onSuggest: () => void;
		onCreate: () => void;
		onCancel: () => void;
	} = $props();
</script>

<Dialog
	{open}
	title={m.gitcol_pr_create_title({ branch, base })}
	onClose={onCancel}
	initialFocus="input.pr-create-title"
>
	{#snippet body()}
		<div class="field">
			<div class="field-head">
				<label class="field-label" for="pr-create-title">{m.gitcol_pr_field_title()}</label>
				<button
					type="button"
					class="suggest-btn"
					disabled={suggesting || creating}
					title={m.gitcol_pr_suggest()}
					aria-label={m.gitcol_pr_suggest()}
					onclick={onSuggest}
				>
					{#if suggesting}<StatusMark status="running" />{:else}<IconSparkles />{/if}
				</button>
			</div>
			<input
				id="pr-create-title"
				class="ui-input pr-create-title"
				value={title}
				disabled={creating}
				oninput={(e) => onTitle(e.currentTarget.value)}
			/>
		</div>
		<div class="field">
			<label class="field-label" for="pr-create-body">{m.gitcol_pr_field_body()}</label>
			<textarea
				id="pr-create-body"
				class="ui-input pr-create-body"
				rows="8"
				value={description}
				disabled={creating}
				oninput={(e) => onBody(e.currentTarget.value)}
			></textarea>
		</div>
		<label class="draft-row">
			<input
				type="checkbox"
				checked={draft}
				disabled={creating}
				onchange={(e) => onDraft(e.currentTarget.checked)}
			/>
			<span>{m.gitcol_pr_draft_checkbox()}</span>
		</label>
		{#if error}<div class="pr-error" role="alert">{error}</div>{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-ghost" onclick={onCancel}>{m.common_cancel()}</button>
		<button
			type="button"
			class="ui-button ui-button-primary"
			disabled={creating || !title.trim()}
			onclick={onCreate}
		>
			{#if creating}<StatusMark status="running" />{:else}{m.gitcol_pr_create()}{/if}
		</button>
	{/snippet}
</Dialog>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-bottom: var(--space-2);
	}

	.field-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.field-label {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.suggest-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 22px;
		background: none;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 14px;
	}

	.suggest-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.pr-create-title {
		width: 100%;
		font-family: var(--font-ui);
		font-size: var(--text-body);
	}

	.pr-create-body {
		width: 100%;
		font-family: var(--font-ui);
		font-size: var(--text-body);
		line-height: 1.4;
		resize: vertical;
	}

	.draft-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-body);
		color: var(--ink);
		cursor: pointer;
	}

	.draft-row input {
		accent-color: var(--brand-ink);
	}

	.pr-error {
		margin-top: var(--space-2);
		font-size: var(--text-meta);
		color: var(--danger);
		line-height: 1.35;
		word-break: break-word;
	}
</style>
