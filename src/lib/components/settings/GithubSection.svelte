<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconGitBranch, IconKey, IconLock, IconRefresh } from '#lib/icons.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from './parts/SettingsBlock.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';
	import GithubAccount from './github/GithubAccount.svelte';
	import GithubRepos from './github/GithubRepos.svelte';

	const prefs = $derived(settingsStore.github);

	function refresh(): void {
		void githubStore.loadStatus();
		void githubStore.detectLocalRemotes();
	}

	onMount(refresh);
</script>

<SettingsPage section="github">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" disabled={githubStore.isLoadingStatus} onclick={refresh}>
			{#if githubStore.isLoadingStatus}<StatusMark status="running" label={m.settings_github_refreshing()} />{:else}<IconRefresh />{/if}
			{m.stg_gh_refresh()}
		</button>
	{/snippet}

	<GithubAccount />

	<SettingsBlock title={m.stg_gh_prefs_title()} icon={IconGitBranch}>
		<SettingsRow label={m.stg_gh_protocol_label()} detail={prefs.cloneProtocol === 'ssh' ? m.stg_gh_protocol_ssh_detail() : m.stg_gh_protocol_https_detail()}>
			{#snippet control({ labelId, detailId })}
				<Segmented
					boxed
					ariaLabelledBy={labelId}
					ariaDescribedBy={detailId}
					value={prefs.cloneProtocol}
					options={[
						{ value: 'https', label: 'HTTPS', leading: IconLock },
						{ value: 'ssh', label: 'SSH', leading: IconKey }
					]}
					onChange={(cloneProtocol) => settingsStore.patchGithub({ cloneProtocol })}
				/>
			{/snippet}
		</SettingsRow>
		<SettingsRow label={m.stg_gh_badges_label()} detail={m.stg_gh_badges_detail()}>
			{#snippet control({ labelId, detailId })}
				{#if prefs.showUpstreamBadges}<span class="sample" aria-hidden="true">↑2 ↓1</span>{/if}
				<Switch checked={prefs.showUpstreamBadges} ariaLabelledBy={labelId} ariaDescribedBy={detailId} onChange={(showUpstreamBadges) => settingsStore.patchGithub({ showUpstreamBadges })} />
			{/snippet}
		</SettingsRow>
		<SettingsRow label={m.stg_gh_actions_label()} detail={m.stg_gh_actions_detail()}>
			{#snippet control({ labelId, detailId })}
				<Switch checked={prefs.notifyActionsFailure} ariaLabelledBy={labelId} ariaDescribedBy={detailId} onChange={(notifyActionsFailure) => settingsStore.patchGithub({ notifyActionsFailure })} />
			{/snippet}
		</SettingsRow>
	</SettingsBlock>

	<GithubRepos />
</SettingsPage>

<style>
	.sample { color: var(--ink-muted); font-family: var(--font-mono); font-size: var(--text-caption); }
</style>
