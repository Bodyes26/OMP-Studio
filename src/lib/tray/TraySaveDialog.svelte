<script lang="ts">
	import Dialog from '#lib/ui/Dialog.svelte';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { machineAlertFeed } from '#lib/stores/machineAlertFeed.svelte.ts';
	import { trayUI } from './trayActions.svelte.ts';
	import { trayStore } from './trayStore.svelte.ts';
	import { trayErrorText } from './trayText.ts';
	import { sanitizeTrayName } from './tray.ts';

	let fileName = $state('');
	let directory = $state('');
	let error = $state<string | null>(null);
	let saving = $state(false);

	const item = $derived(trayUI.saveItem);
	const open = $derived(Boolean(item));

	$effect(() => {
		const current = trayUI.saveItem;
		if (!current) return;
		fileName = sanitizeTrayName(current.name, current.kind);
		directory = '';
		error = null;
		saving = false;
	});

	async function confirm(): Promise<void> {
		const current = trayUI.saveItem;
		if (!current || saving || !directory.trim() || !fileName.trim()) return;
		saving = true;
		error = null;
		try {
			const path = await trayStore.save(current.id, directory.trim(), fileName.trim());
			machineAlertFeed.announce(m.tray_saved({ path }), 'info');
			if (trayUI.preview?.item.id === current.id) trayUI.closePreview();
			trayUI.closeSave();
		} catch (cause) {
			error = trayErrorText(cause);
		} finally {
			saving = false;
		}
	}
</script>

<Dialog
	open={open}
	title={m.tray_save_title()}
	onClose={() => { if (!saving) trayUI.closeSave(); }}
	class="tray-save"
	initialFocus="#tray-save-name"
>
	{#snippet body()}
		{#if item}
			<p class="tray-save-sub">{m.tray_save_sub({ name: item.name })}</p>
			<label class="tray-field">
				<span>{m.tray_save_name()}</span>
				<input
					id="tray-save-name"
					class="ui-input"
					type="text"
					spellcheck="false"
					autocomplete="off"
					bind:value={fileName}
					disabled={saving}
				/>
			</label>
			<div class="tray-field">
				<span>{m.tray_save_folder()}</span>
				<div class="tray-folder-path" title={directory}>{directory || m.tray_save_choose_folder_hint()}</div>
				<div class="tray-save-browser">
					<PathBrowser
						mode="folders"
						machine="local"
						showMachine={false}
						height={220}
						actionLabel={m.tray_save_choose_folder()}
						onSelect={(selection) => {
							directory = selection.paths[0] ?? '';
						}}
						onCancel={() => { if (!saving) trayUI.closeSave(); }}
					/>
				</div>
			</div>
			{#if error}<p class="tray-error" role="alert">{error}</p>{/if}
		{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-ghost" disabled={saving} onclick={() => trayUI.closeSave()}>
			{m.common_cancel()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-primary"
			disabled={saving || !directory.trim() || !fileName.trim()}
			onclick={() => void confirm()}
		>
			{saving ? m.tray_saving() : m.tray_save_confirm()}
		</button>
	{/snippet}
</Dialog>

<style>
	:global(.dialog-surface.tray-save) {
		max-width: 640px;
	}
	.tray-save-sub {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.45;
		overflow-wrap: anywhere;
	}
	.tray-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
	.tray-folder-path {
		min-height: 28px;
		padding: 5px 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}
	.tray-save-browser {
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		overflow: hidden;
		background: var(--bg-raised);
	}
	.tray-error {
		margin: 0;
		padding: 6px 8px;
		border: 1px solid color-mix(in oklch, var(--danger) 35%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--danger) 9%, var(--bg-raised));
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
</style>
