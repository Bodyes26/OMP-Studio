<!--
  ProjectsStep.svelte — passo Progetti (SET-015).

  Chiede solo la cartella predefinita dei progetti: le cartelle dove l'utente
  tiene già i repository, scelte dall'elenco o dallo sfogliatore incorporato
  nel passo (COM-015). Non apre progetti (lo fa lo stato vuoto di Studio,
  SET-018); il conteggio dice se la cartella contiene repository.
-->
<script lang="ts">
	import { invoke } from '#lib/backend/ipc.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { IconFolderOpen } from '#lib/icons.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import type { BrowseListing } from '#lib/stores/pathBrowser.ts';
	import { setupFlow, type RootCandidate } from '#lib/stores/setupFlow.svelte.ts';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';

	let { onBrowseState }: { onBrowseState?: (busy: boolean) => void } = $props();

	const chosen = $derived(setupFlow.projectFolder);

	// Le cartelle rilevate si propongono all'apertura del passo (SET-015).
	$effect(() => {
		void setupFlow.loadProjectRoots();
	});

	/** La cartella scelta a mano non è nell'elenco dei candidati: la si aggiunge. */
	const folders = $derived.by<RootCandidate[]>(() => {
		const list = setupFlow.projectRoots;
		if (!chosen || list.some((f) => f.path === chosen)) return list;
		return [...list, { path: chosen, repoCount: 0, exists: true }];
	});

	/**
	 * La cartella arriva dallo sfogliatore. Il conteggio dei repository non si
	 * indovina: lo fornisce lo stesso elenco che ha appena mostrato i repository
	 * segnati, senza una lettura ad hoc della cartella.
	 */
	async function choose(path: string | undefined): Promise<void> {
		if (!path) return;
		onBrowseState?.(true);
		try {
			let repoCount = 0;
			try {
				const listing = await invoke<BrowseListing>('fs_browse', { path, mode: 'folders' });
				repoCount = listing.entries.filter((entry) => entry.isDir && entry.isGitRepo).length;
			} catch {
				repoCount = 0;
			}
			setupFlow.projectRoots = [
				...setupFlow.projectRoots.filter((f) => f.path !== path),
				{ path, repoCount, exists: true }
			];
			await setupFlow.setProjectFolder(path);
		} finally {
			onBrowseState?.(false);
		}
	}
</script>

<div class="projects">
	<p class="su-label lead">{m.setup2_projects_lead()}</p>

	{#if folders.length > 0}
		<div class="list" role="radiogroup" aria-label={m.setup2_projects_aria()}>
			{#each folders as folder (folder.path)}
				<button
					type="button"
					role="radio"
					aria-checked={chosen === folder.path}
					class="su-choice row"
					onclick={() => void setupFlow.setProjectFolder(folder.path)}
				>
					<span class="su-radio-dot dot"></span>
					<span class="icon" aria-hidden="true"><IconFolderOpen /></span>
					<code class="su-mono path">{folder.path}</code>
					<span class="su-meta count">{m.setup2_projects_repo_count({ count: folder.repoCount })}</span>
				</button>
			{/each}
		</div>
	{:else}
		<p class="su-label empty">{m.setup2_projects_none()}</p>
	{/if}

	<div class="browser">
		{#key chosen}
			<PathBrowser
				mode="folders"
				showMachine={false}
				startPath={chosen || projectStore.projectRoot}
				actionLabel={m.setup2_projects_use_folder()}
				height={240}
				onSelect={(selection) => void choose(selection.paths[0])}
			/>
		{/key}
	</div>
</div>

<style>
	.projects {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.lead {
		margin: 0;
		color: var(--ink-muted);
	}

	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.row {
		align-items: center;
	}

	.dot {
		margin-top: 0;
	}

	.icon {
		display: grid;
		place-items: center;
		flex: none;
		color: var(--ink-faint);
		--icon-size: 15px;
	}

	.path {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
	}

	.count {
		flex: none;
		width: 96px;
		text-align: right;
		color: var(--ink-muted);
	}

	.empty {
		margin: 0;
		color: var(--ink-muted);
	}

	.browser {
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		overflow: hidden;
		background: var(--bg-base);
	}
</style>
