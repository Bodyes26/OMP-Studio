<!--
	Cartella dei progetti (COM-014): la riga mostra una bozza scrivibile con
	completamento, «Sfoglia» piega lo sfogliatore sotto la riga e il valore
	entra nello store solo con «Usa questa cartella». Nessun dialogo del
	sistema, e nessun salvataggio a ogni tasto.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { browseCompletions, browseParentPath, type BrowseEntry, type BrowseListing } from '#lib/stores/pathBrowser.ts';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';

	let rootDraft = $state(projectStore.projectRoot);
	let isRootBrowserOpen = $state(false);
	let completionBase = $state(projectStore.projectRoot);
	let completionEntries = $state<BrowseEntry[]>([]);
	let completionRequest = 0;

	// Il completamento guarda la cartella in cui si sta scrivendo, non solo la
	// radice salvata: chi cambia cartella scrive un percorso nuovo.
	const rootCompletions = $derived(browseCompletions(rootDraft, completionBase, completionEntries));
	const changed = $derived(rootDraft.trim() !== projectStore.projectRoot);

	$effect(() => {
		rootDraft = projectStore.projectRoot;
	});

	$effect(() => {
		const draft = rootDraft.trim();
		// Solo percorsi assoluti: un testo relativo non ha una cartella da leggere.
		if (!/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(draft)) return;
		const parent = browseParentPath(draft) ?? projectStore.projectRoot;
		if (!parent) return;
		const token = ++completionRequest;
		// Un tasto per volta non deve accodare una lettura per ogni carattere.
		const timer = window.setTimeout(() => {
			void loadCompletions(parent, token);
		}, 150);
		return () => window.clearTimeout(timer);
	});

	async function loadCompletions(path: string, token: number): Promise<void> {
		try {
			const listing = await invoke<BrowseListing>('fs_browse', { path, mode: 'folders' });
			if (token !== completionRequest) return;
			completionBase = listing.path;
			completionEntries = listing.entries;
		} catch {
			if (token !== completionRequest) return;
			completionBase = path;
			completionEntries = [];
		}
	}

	function useRoot(path: string): void {
		const next = path.trim();
		if (!next) return;
		projectStore.setProjectRoot(next);
		isRootBrowserOpen = false;
	}
</script>

<SettingsRow label={m.stg_general_folder()} detail={m.stg_general_folder_detail()}>
	{#snippet control({ labelId, detailId })}
		<div class="root-control">
			<input
				class="ui-input root-input"
				type="text"
				spellcheck="false"
				autocomplete="off"
				aria-labelledby={labelId}
				aria-describedby={detailId}
				bind:value={rootDraft}
				onkeydown={(event) => { if (event.key === 'Enter' && changed) useRoot(rootDraft); }}
			/>
			<button
				type="button"
				class="ui-button ui-button-secondary"
				aria-expanded={isRootBrowserOpen}
				onclick={() => (isRootBrowserOpen = !isRootBrowserOpen)}
			>
				{m.settings_general_browse_folder()}
			</button>
		</div>
	{/snippet}
	{#snippet below()}
		{#if rootCompletions.length > 0 || changed}
			<div class="assist">
				{#each rootCompletions as completion (completion)}
					<button type="button" class="completion" onclick={() => (rootDraft = `${completion}/`)}>{completion}</button>
				{/each}
				{#if changed}
					<div class="actions">
						<button type="button" class="ui-button ui-button-primary" disabled={!rootDraft.trim()} onclick={() => useRoot(rootDraft)}>
							{m.settings_general_use_folder()}
						</button>
						<button type="button" class="ui-button ui-button-ghost" onclick={() => (rootDraft = projectStore.projectRoot)}>
							{m.common_cancel()}
						</button>
					</div>
				{/if}
			</div>
		{/if}
		{#if isRootBrowserOpen}
			<div class="tray-in">
				<div class="tray-fold-inner">
					<div class="browser">
						<PathBrowser
							mode="folders"
							showMachine={false}
							startPath={projectStore.projectRoot}
							actionLabel={m.settings_general_use_folder()}
							height={240}
							onSelect={(selection) => {
								const path = selection.paths[0];
								if (path) useRoot(path);
							}}
							onCancel={() => (isRootBrowserOpen = false)}
						/>
					</div>
				</div>
			</div>
		{/if}
	{/snippet}
</SettingsRow>

<style>
	.root-control { display: flex; align-items: center; gap: var(--space-2); }
	.root-input { width: 264px; min-width: 0; height: 32px; font-family: var(--font-mono); font-size: var(--text-caption); }
	.assist { display: flex; flex-direction: column; gap: 4px; padding-bottom: 11px; }
	.completion { align-self: flex-start; max-width: 100%; padding: 4px 8px; overflow: hidden; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink-muted); font-family: var(--font-mono); font-size: var(--text-caption); text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
	.completion:hover { background: var(--bg-hover); color: var(--ink); }
	.actions { display: flex; gap: var(--space-2); margin-top: 2px; }
	.browser { padding-bottom: 11px; }
</style>
