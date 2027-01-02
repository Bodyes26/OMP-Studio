<!-- Account collegato (con uscita) oppure collegamento con GitHub CLI o token. -->
<script lang="ts">
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { m } from '#lib/paraglide/messages.js';
	import { IconExternalLink, IconGithub, IconKey, IconTerminal } from '#lib/icons.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { IS_MAC, IS_WINDOWS } from '#lib/utils/platform.ts';

	// winget e Homebrew coprono Windows e macOS; su Linux l'installazione passa dal gestore
	// pacchetti della distribuzione, che Studio non guida.
	const canInstallCli = IS_WINDOWS || IS_MAC;
	const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo,read:org,workflow&description=OMP+Studio';
	const CLI_URL = 'https://cli.github.com';

	let way = $state<'cli' | 'token'>('cli');
	let tokenInput = $state('');
	let tokenError = $state<string | null>(null);
	let cliError = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let savingToken = $state(false);
	let leaving = $state(false);
	let loggingOut = $state(false);
	// L'avatar puo' non caricarsi (rete, CSP): si ripiega sull'icona.
	let avatarFailedUrl = $state<string | null>(null);

	const status = $derived(githubStore.status);
	const viaCli = $derived(status.method === 'gh_cli');

	function open(url: string): void {
		void openUrl(url);
	}

	async function saveToken(): Promise<void> {
		const token = tokenInput.trim();
		if (!token || savingToken) return;
		savingToken = true;
		tokenError = null;
		notice = null;
		try {
			const result = await githubStore.setToken(token);
			if (result.authenticated) tokenInput = '';
			else if (result.error) tokenError = result.error;
		} catch (error) {
			tokenError = String(error);
		} finally {
			savingToken = false;
		}
	}

	async function verifyCli(): Promise<void> {
		cliError = null;
		notice = null;
		const result = await githubStore.useGhCli();
		if (!result.authenticated) cliError = result.error ?? m.stg_gh_cli_no_login();
	}

	async function installCli(): Promise<void> {
		cliError = null;
		notice = null;
		try {
			notice = await githubStore.installCli();
		} catch (error) {
			cliError = m.settings_github_install_error({ error: String(error) });
		}
	}

	async function logout(alsoGhCli: boolean): Promise<void> {
		const token = !viaCli;
		loggingOut = true;
		try {
			await githubStore.logout({ alsoGhCli });
		} finally {
			loggingOut = false;
		}
		// Lo store registra l'errore e lascia l'account collegato: si conferma solo l'uscita vera.
		if (githubStore.status.authenticated) return;
		leaving = false;
		tokenError = null;
		cliError = null;
		tokenInput = '';
		notice = token ? m.stg_gh_out_token() : alsoGhCli ? m.stg_gh_out_both() : m.stg_gh_out_studio();
	}
</script>

<div class="github-account">
	{#if status.authenticated}
		<div class="box">
			<div class="account">
				{#if status.avatarUrl && avatarFailedUrl !== status.avatarUrl}
					<img class="avatar" src={status.avatarUrl} alt={status.username ?? m.settings_github_avatar_alt()} onerror={() => (avatarFailedUrl = status.avatarUrl)} />
				{:else}
					<span class="avatar"><IconGithub /></span>
				{/if}
				<div class="who">
					<div class="line">
						<strong>@{status.username}</strong>
						<span class="connected"><StatusMark status="completed" label={m.settings_github_status_connected()} />{m.settings_github_status_connected()}</span>
					</div>
					<small>
						{[status.name, viaCli ? m.settings_github_method_cli() : m.stg_gh_method_token(), status.protocol.toUpperCase()].filter(Boolean).join(' · ')}
					</small>
				</div>
				<button type="button" class="ui-button ui-button-ghost" onclick={() => open(`https://github.com/${status.username}`)}>{m.stg_gh_profile()}<IconExternalLink /></button>
				<button type="button" class="ui-button ui-button-secondary" aria-expanded={leaving} disabled={loggingOut} onclick={() => (leaving = !leaving)}>{m.settings_github_disconnect()}</button>
			</div>
			{#if leaving}
				<div class="confirm" role="group" aria-labelledby="gh-leave-title">
					<h3 id="gh-leave-title">{viaCli ? m.stg_gh_leave_cli_title() : m.stg_gh_leave_token_title()}</h3>
					<p>{viaCli ? m.settings_github_logout_cli_message() : m.stg_gh_leave_token_detail()}</p>
					<div class="actions">
						<button type="button" class="ui-button ui-button-ghost" disabled={loggingOut} onclick={() => (leaving = false)}>{m.common_cancel()}</button>
						{#if viaCli}
							<button type="button" class="ui-button ui-button-secondary" disabled={loggingOut} onclick={() => void logout(false)}>{m.settings_github_logout_studio_only()}</button>
							<button type="button" class="ui-button ui-button-danger" disabled={loggingOut} onclick={() => void logout(true)}>{m.settings_github_logout_also_cli()}</button>
						{:else}
							<button type="button" class="ui-button ui-button-danger" disabled={loggingOut} onclick={() => void logout(false)}>{m.settings_github_disconnect()}</button>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	{:else}
		<div class="box connect">
			<div class="head">
				<IconGithub />
				<strong>{m.stg_gh_connect_title()}</strong>
				<Segmented
					boxed
					ariaLabel={m.stg_gh_way()}
					value={way}
					options={[
						{ value: 'cli', label: m.settings_github_method_cli(), leading: IconTerminal },
						{ value: 'token', label: m.stg_gh_way_token(), leading: IconKey }
					]}
					onChange={(next) => (way = next)}
				/>
			</div>
			{#if status.error}<p class="error" role="alert">{status.error}</p>{/if}
			{#if way === 'cli'}
				{#if status.installed}
					<p>{m.stg_gh_cli_login()}</p>
					<code>gh auth login</code>
					<div class="actions">
						<button type="button" class="ui-button ui-button-primary" disabled={githubStore.isLoadingStatus} onclick={() => void verifyCli()}>
							{#if githubStore.isLoadingStatus}<StatusMark status="running" label={m.settings_github_refreshing()} />{/if}
							{m.stg_gh_verify_login()}
						</button>
					</div>
				{:else}
					<p>{m.stg_gh_cli_missing()}</p>
					<div class="actions">
						{#if canInstallCli}
							<button type="button" class="ui-button ui-button-primary" disabled={githubStore.isInstallingCli} onclick={() => void installCli()}>
								{#if githubStore.isInstallingCli}<StatusMark status="running" label={m.setup_btn_installing()} />{m.setup_btn_installing()}
								{:else}{IS_MAC ? m.stg_gh_install_brew() : m.stg_gh_install_winget()}{/if}
							</button>
						{/if}
						<button type="button" class="link" onclick={() => open(CLI_URL)}>{m.stg_gh_guide()}<IconExternalLink /></button>
					</div>
				{/if}
				{#if cliError}<p class="error" role="alert">{cliError}</p>{/if}
			{:else}
				<p>{m.stg_gh_token_detail()}</p>
				<form class="token" onsubmit={(event) => { event.preventDefault(); void saveToken(); }}>
					<input class="ui-input" type="password" autocomplete="off" placeholder={m.settings_github_token_placeholder()} aria-label={m.settings_github_token_aria()} bind:value={tokenInput} />
					<button type="submit" class="ui-button ui-button-primary" disabled={savingToken || !tokenInput.trim()}>
						{#if savingToken}<StatusMark status="running" label={m.settings_github_token_verifying_label()} />{m.settings_github_token_verifying()}
						{:else}{m.settings_github_token_connect()}{/if}
					</button>
				</form>
				{#if tokenError}<p class="error" role="alert">{tokenError}</p>{/if}
				<div class="actions">
					<button type="button" class="link" onclick={() => open(TOKEN_URL)}>{m.stg_gh_token_create()}<IconExternalLink /></button>
				</div>
			{/if}
		</div>
	{/if}
	{#if notice}<p class="notice" role="status">{notice}</p>{/if}
</div>

<style>
	.box { border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); --icon-size: 14px; }
	.account { display: flex; align-items: center; gap: 13px; padding: 14px 15px; }
	.avatar { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 40px; height: 40px; border: 1px solid var(--line); border-radius: var(--radius-full); object-fit: cover; --icon-size: 20px; }
	.who { display: flex; flex-direction: column; flex: 1; gap: 4px; min-width: 0; }
	.line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
	.connected { display: inline-flex; align-items: center; gap: 5px; color: var(--success); font-size: var(--text-label); }
	small { color: var(--ink-muted); font-size: var(--text-label); }
	.confirm { display: flex; flex-direction: column; gap: 8px; padding: 12px 15px; border-top: 1px solid var(--line); }
	h3 { margin: 0; font-size: var(--text-body); font-weight: 600; }
	p { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.actions { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
	.confirm .actions { justify-content: flex-end; }
	.connect { display: flex; flex-direction: column; gap: 11px; padding: 14px 15px; }
	.head { display: flex; align-items: center; gap: 9px; }
	.head strong { flex: 1; }
	code { align-self: flex-start; padding: 6px 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-sunken); font-family: var(--font-mono); font-size: var(--text-label); user-select: all; }
	.token { display: flex; gap: var(--space-2); }
	.token input { flex: 1; min-width: 0; }
	.link { display: inline-flex; align-items: center; gap: 5px; padding: 0; border: 0; background: none; color: var(--brand-ink); font: inherit; font-size: var(--text-label); cursor: pointer; --icon-size: 12px; }
	.link:hover { text-decoration: underline; }
	.error { color: var(--danger); }
	.github-account { display: flex; flex-direction: column; gap: var(--space-2); }
</style>
