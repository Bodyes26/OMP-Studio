<script lang="ts">
	/**
	 * Menu a tendina per l'aggiunta di file e cartelle nel composer: le due voci
	 * aprono lo sfogliatore di Studio, i cui percorsi diventano menzioni `@`.
	 */
	import { IconAttach, IconFolder } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		onPickFiles,
		onPickFolder
	} = $props<{
		onPickFiles: () => void;
		onPickFolder?: () => void;
	}>();
</script>

<div class="attach-menu">
	<button type="button" role="menuitem" class="menu-action-btn" onclick={onPickFiles}>
		<span class="action-icon"><IconAttach /></span>
		<span>{m.chat_v2_composer_attach_pick()}</span>
	</button>
	{#if onPickFolder}
		<button type="button" role="menuitem" class="menu-action-btn" onclick={onPickFolder}>
			<span class="action-icon"><IconFolder /></span>
			<span>{m.chat_v2_composer_attach_folder()}</span>
		</button>
	{/if}

	<div class="attach-hint">
		{m.chat_v2_composer_attach_hint()}
	</div>
</div>

<style>
	.attach-menu {
		display: flex;
		flex-direction: column;
		padding: var(--space-1);
	}

	/* Stessa scala delle righe della sezione catture (Composer): corpo 13/450,
	   padding e icona allineati, cosi' il menu non cambia misura a meta'. */
	.menu-action-btn {
		display: flex;
		align-items: center;
		gap: 9px;
		width: 100%;
		padding: 8px 10px;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		font-weight: 450;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.menu-action-btn:hover {
		background: var(--bg-hover);
	}

	.action-icon {
		color: var(--ink-muted);
		display: inline-flex;
		align-items: center;
		--icon-size: 15px;
	}

	.attach-hint {
		padding: 6px 10px 4px;
		font-size: var(--text-caption);
		line-height: 1.35;
		color: var(--ink-faint);
		border-top: 1px solid var(--line);
		margin-top: 4px;
	}
</style>
