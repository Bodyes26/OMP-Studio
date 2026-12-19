<!--
  ComposerAddMenu.svelte — Il «+» del composer di Remote: allega file o foto,
  oppure salva il testo scritto come lavoro in coda senza inviarlo (R-REM-36).
  Stessa primitiva dei menu del composer di Studio (`MenuButton`, righe di
  `AttachMenu`), con righe alla misura del dito.
-->
<script lang="ts">
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import { t } from '../../i18n.ts';
	import { IconAttach, IconPlus, IconQueue } from '../../icons.ts';

	let {
		disabled = false,
		canSaveAsTask = false,
		onFiles,
		onSaveAsTask
	}: {
		disabled?: boolean;
		canSaveAsTask?: boolean;
		onFiles: (files: FileList) => void;
		onSaveAsTask?: () => void;
	} = $props();

	let open = $state(false);
	let fileInputEl = $state<HTMLInputElement | null>(null);

	function pickFiles(): void {
		open = false;
		if (!fileInputEl) return;
		fileInputEl.value = '';
		fileInputEl.click();
	}

	function saveAsTask(): void {
		open = false;
		onSaveAsTask?.();
	}

	function handleChange(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		if (input.files && input.files.length > 0) onFiles(input.files);
	}
</script>

<input
	bind:this={fileInputEl}
	type="file"
	multiple
	hidden
	onchange={handleChange}
	tabindex={-1}
	aria-hidden="true"
/>

<span class="add-trigger-wrap">
<MenuButton
	{open}
	ariaLabel={t('composerAddMenu')}
	hasPopup="menu"
	width="272px"
	className="composer-add-trigger"
	{disabled}
	onToggle={() => (open = !open)}
	onClose={() => (open = false)}
>
	{#snippet trigger()}
		<IconPlus />
	{/snippet}
	{#snippet children()}
		<div class="add-menu">
			<button type="button" role="menuitem" class="add-row" onclick={pickFiles} data-testid="composer-attach">
				<span class="add-icon"><IconAttach /></span>
				<span class="add-text">{t('composerAttachFiles')}</span>
			</button>
			{#if onSaveAsTask}
				<button
					type="button"
					role="menuitem"
					class="add-row"
					disabled={!canSaveAsTask}
					onclick={saveAsTask}
					data-testid="composer-save-as-task"
				>
					<span class="add-icon"><IconQueue /></span>
					<span class="add-text">
						<span>{t('saveAsTaskTitle')}</span>
						<small>{canSaveAsTask ? t('saveAsTaskMenuDesc') : t('saveAsTaskMenuEmpty')}</small>
					</span>
				</button>
			{/if}
		</div>
	{/snippet}
</MenuButton>
</span>

<style>
	/* Il «+» e' un tasto del composer da 44 px (R-REM-30), piatto come i
	   trigger della barra di Studio. */
	.add-trigger-wrap {
		display: inline-flex;
		flex-shrink: 0;
	}

	.add-trigger-wrap :global(.menu-button.composer-add-trigger) {
		width: 44px;
		height: 44px;
		padding: 0;
		justify-content: center;
		border-radius: var(--radius-full);
		color: var(--ink-muted);
		--icon-size: 20px;
	}

	.add-menu {
		display: flex;
		flex-direction: column;
		padding: var(--space-1);
	}

	.add-row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 48px;
		padding: 6px 10px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-body);
		font-weight: 450;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.add-row:hover:not(:disabled),
	.add-row:focus-visible {
		background: var(--bg-hover);
	}

	.add-row:disabled {
		cursor: default;
		opacity: 0.45;
	}

	.add-icon {
		display: inline-flex;
		flex-shrink: 0;
		color: var(--ink-muted);
		--icon-size: 16px;
	}

	.add-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: 1px;
	}

	.add-text small {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		line-height: 1.35;
	}
</style>
