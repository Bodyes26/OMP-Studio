<!-- Cartelle del computer clonate da GitHub: elenco richiuso, disponibile anche senza account. -->
<script lang="ts">
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronDown, IconChevronUp, IconExternalLink, IconFolderGit, IconSearch } from '#lib/icons.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';

	const FIRST = 5;

	let open = $state(false);
	let query = $state('');
	let all = $state(false);

	const matches = $derived.by(() => {
		const key = query.trim().toLocaleLowerCase();
		return githubStore.localRemotes.filter((remote) =>
			`${remote.folderName} ${remote.fullName}`.toLocaleLowerCase().includes(key)
		);
	});
	const shown = $derived(query.trim() || all ? matches : matches.slice(0, FIRST));
</script>

<section aria-labelledby="gh-local-title">
	<div class="head">
		<h3 id="gh-local-title">
			<button type="button" aria-expanded={open} onclick={() => (open = !open)}>
				<span class="icon"><IconFolderGit /></span>
				{m.stg_gh_local_title()}
				<span class="counter">{githubStore.localRemotes.length}</span>
				{#if open}<IconChevronUp />{:else}<IconChevronDown />{/if}
			</button>
		</h3>
		{#if githubStore.isLoadingRemotes}<StatusMark status="running" label={m.stg_gh_local_loading()} />{/if}
		{#if open && githubStore.localRemotes.length > 0}
			<label class="search">
				<IconSearch />
				<input type="search" placeholder={m.stg_gh_search()} aria-label={m.stg_gh_search()} bind:value={query} />
			</label>
		{/if}
	</div>
	<small>
		{m.stg_gh_local_detail({ root: projectStore.projectRoot })}
		{#if !githubStore.status.authenticated}{m.stg_gh_local_offline()}{/if}
	</small>
	{#if open}
		<ul>
			{#each shown as remote (remote.path)}
				{@const slash = remote.fullName.indexOf('/')}
				<li>
					<div class="full" title={remote.fullName}>
						<div><span>{remote.fullName.slice(0, slash + 1)}</span><strong>{remote.fullName.slice(slash + 1)}</strong></div>
						{#if remote.folderName !== remote.fullName.slice(slash + 1)}<small>{m.stg_gh_folder({ name: remote.folderName })}</small>{/if}
					</div>
					<button type="button" class="ui-button ui-button-ghost" aria-label={m.settings_github_open_repo_aria({ name: remote.fullName })} title={m.settings_github_open_repo_tooltip()} onclick={() => void openUrl(`https://github.com/${remote.fullName}`)}><IconExternalLink /></button>
					<button type="button" class="ui-button ui-button-secondary" aria-label={m.settings_github_open_in_studio_aria({ name: remote.folderName })} onclick={() => projectStore.openProject(remote.path)}>{m.settings_github_open_in_studio()}</button>
				</li>
			{:else}
				<li class="empty">{githubStore.localRemotes.length === 0 ? m.stg_gh_local_empty() : m.stg_gh_local_no_match()}</li>
			{/each}
		</ul>
		{#if shown.length < matches.length}
			<button type="button" class="ui-button ui-button-ghost" onclick={() => (all = true)}>{m.stg_gh_show_all({ count: matches.length })}</button>
		{/if}
	{/if}
</section>

<style>
	.head { display: flex; align-items: center; gap: var(--space-2); min-height: 30px; }
	h3 { margin: 0; flex: 1; font-size: var(--text-md); font-weight: 600; }
	h3 button { display: inline-flex; align-items: center; gap: 8px; padding: 4px 0; border: 0; background: none; color: var(--ink); font: inherit; cursor: pointer; --icon-size: 15px; }
	.icon { display: inline-flex; color: var(--brand-ink); }
	.counter { padding: 0 7px; border-radius: var(--radius-sm); background: var(--bg-sunken); color: var(--ink-muted); font-size: var(--text-caption); font-weight: 500; font-variant-numeric: tabular-nums; }
	.search { display: flex; align-items: center; gap: 7px; width: 210px; height: 30px; padding: 0 9px; box-sizing: border-box; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-sunken); color: var(--ink-muted); --icon-size: 13px; }
	.search:focus-within { border-color: var(--brand-ink); }
	.search input { flex: 1; min-width: 0; border: 0; outline: none; background: none; color: var(--ink); font: inherit; font-size: var(--text-label); }
	small { display: block; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	ul { margin: 8px 0 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: var(--space-2); min-height: 46px; padding: 6px 0; border-bottom: 1px solid var(--line); }
	li:last-child { border-bottom: 0; }
	.full { flex: 1; min-width: 0; font-size: var(--text-body); overflow-wrap: anywhere; }
	.full span { color: var(--ink-muted); }
	.empty { color: var(--ink-muted); font-size: var(--text-label); }
</style>
