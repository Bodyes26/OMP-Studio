<!--
	Account di un provider: data, ID, piano, controllo dell'accesso per account
	e scollegamento con conferma agganciata al pulsante.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import {
		getProviderEnvVarHint,
		modelSettingsStore,
		type AuthAccount,
		type ProviderAuthentication
	} from '#lib/stores/modelSettings.svelte.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
	import { IconAccount, IconCheck, IconCopy, IconKey, IconPlus } from '#lib/icons.ts';
	import { accountCheck, type AccountCheck } from './providerData.ts';

	let {
		providerId,
		name,
		accounts,
		status,
		usedRoles,
		canConnect,
		onConnect
	}: {
		providerId: string;
		name: string;
		accounts: readonly AuthAccount[];
		status: ProviderAuthentication['status'];
		/** Ruoli che passerebbero alla riserva scollegando l'ultimo account. */
		usedRoles: readonly string[];
		/** Il provider accetta `omp login`. */
		canConnect: boolean;
		onConnect: (providerId: string) => void;
	} = $props();

	let checking = $state<number | null>(null);
	let results = $state<Record<number, AccountCheck>>({});
	let removing = $state<AuthAccount | null>(null);
	let anchor = $state<HTMLElement | null>(null);

	const allKeys = $derived(accounts.length > 0 && accounts.every((a) => a.credentialType !== 'oauth'));
	const envVar = $derived(getProviderEnvVarHint(providerId));

	function displayName(account: AuthAccount): string {
		if (account.credentialType !== 'oauth' && !account.email) return m.stg_pv_key_saved();
		return account.email || account.accountId || account.identityKey?.replace(/^email:/, '') || account.credentialType;
	}

	function createdLabel(ts: number | undefined): string | null {
		if (!ts) return null;
		// Convenzione SQLite: epoch in secondi; alcune sorgenti sono gia' in ms.
		const ms = ts > 1e12 ? ts : ts * 1000;
		return i18n.formatDate(ms, { day: '2-digit', month: 'short', year: 'numeric' });
	}

	function problem(account: AuthAccount): { text: string; message: string; tone: 'bad' | 'warn' } | null {
		if (!account.hasCredential) {
			return {
				text: m.ui_providerstab_credenziale_mancante_195a(),
				message: m.ui_providerstab_nessuna_credenziale_valida_salvata_per_questo_account_4e7a(),
				tone: 'bad'
			};
		}
		if (account.disabledCause) return { text: m.models_providers_disabled(), message: account.disabledCause, tone: 'warn' };
		// Senza esito per account non attribuiamo a tutti il guasto di uno solo.
		if (status === 'reauth_required' && accounts.length === 1) {
			return { text: m.providers_auth_reauth_required(), message: m.providers_auth_reauth_hint(), tone: 'warn' };
		}
		return null;
	}

	function checkText(result: AccountCheck): string {
		switch (result) {
			case 'works':
				return m.stg_pv_works();
			case 'providerWorks':
				return m.stg_pv_provider_works();
			case 'reauth':
				return m.providers_auth_reauth_required();
			case 'unavailable':
				return m.providers_auth_unavailable();
			default:
				return m.providers_auth_unverified();
		}
	}

	async function check(account: AuthAccount) {
		checking = account.id;
		await Promise.all([
			modelSettingsStore.checkProviderAuthentication(providerId),
			quotaStore.refresh(true).catch(() => {})
		]);
		const verified = modelSettingsStore.providers.find((p) => p.id === providerId)?.authentication.status ?? 'unavailable';
		results[account.id] = accountCheck(account, accounts.length, quotaStore.reports, verified);
		checking = null;
	}

	async function disconnect() {
		const account = removing;
		if (!account) return;
		await modelSettingsStore.removeAccount(account.provider, account.id);
		removing = null;
	}

	async function copyEnv(variable: string) {
		try {
			await navigator.clipboard.writeText(variable);
			modelSettingsStore.showToast(m.providers_tab_copied_toast({ envVar: variable }));
		} catch {
			modelSettingsStore.showToast(m.providers_tab_variable_toast({ envVar: variable }));
		}
	}
</script>

<div class="accounts">
	<small class="title">
		{allKeys ? m.stg_pv_key() : accounts.length > 1 ? m.stg_pv_accounts_rotating() : m.stg_pv_account()}
	</small>
	{#each accounts as account (account.id)}
		{@const issue = problem(account)}
		{@const created = createdLabel(account.createdAt)}
		<div class="account">
			<span class="icon">{#if account.credentialType === 'oauth'}<IconAccount />{:else}<IconKey />{/if}</span>
			<span class="copy">
				<strong>{displayName(account)}</strong>
				<small>
					{[
						account.plan,
						account.orgName,
						account.accountId ? m.stg_pv_account_id({ id: account.accountId }) : null,
						created ? m.providers_tab_added_on({ date: created }) : null
					].filter(Boolean).join(' · ')}
				</small>
				{#if issue}<small class={issue.tone}>{issue.text}: {issue.message}</small>{/if}
			</span>
			<span class="result" role="status">
				{#if checking === account.id}
					{m.stg_pv_checking()}
				{:else if results[account.id]}
					{#if results[account.id] === 'works'}<IconCheck />{/if}{checkText(results[account.id])}
				{/if}
			</span>
			{#if (issue || status === 'reauth_required') && canConnect}
				<button type="button" class="ui-button ui-button-secondary" onclick={() => onConnect(account.provider)}>
					{m.stg_pv_sign_again()}
				</button>
			{/if}
			<button type="button" class="ui-button ui-button-ghost" disabled={checking !== null} onclick={() => void check(account)}>
				{m.stg_pv_check()}
			</button>
			<button
				type="button"
				class="ui-button ui-button-ghost"
				aria-haspopup="dialog"
				onclick={(e) => {
					anchor = e.currentTarget;
					removing = account;
				}}
			>
				{m.stg_pv_disconnect()}
			</button>
		</div>
	{/each}

	{#if accounts.length === 0}
		<p>{m.stg_pv_no_account()}</p>
		{#if envVar}
			<p>
				{m.providers_tab_env_alternative({ envVar })}
				<button type="button" class="ui-button ui-button-ghost ui-button-sm" onclick={() => void copyEnv(envVar)}>
					<IconCopy />{m.stg_pv_env_copy()}
				</button>
			</p>
		{:else if !canConnect}
			<p>{m.providers_tab_env_auth_instruction()}</p>
		{/if}
	{/if}
	{#if canConnect}
		<button type="button" class="ui-button {accounts.length ? 'ui-button-ghost' : 'ui-button-primary'} add" onclick={() => onConnect(providerId)}>
			<IconPlus />{accounts.length ? m.stg_pv_add_account() : m.stg_pv_connect()}
		</button>
	{/if}
</div>

<AnchoredConfirm
	open={removing !== null}
	{anchor}
	tone="danger"
	title={removing ? m.stg_pv_disconnect_title({ account: displayName(removing), name }) : ''}
	body={`${accounts.length === 1 && usedRoles.length ? `${m.stg_pv_disconnect_used({ roles: usedRoles.join(', ') })} ` : ''}${m.stg_pv_disconnect_body()}`}
	confirmLabel={m.stg_pv_disconnect()}
	onConfirm={disconnect}
	onCancel={() => (removing = null)}
/>

<style>
	.title { display: block; margin-bottom: 4px; }
	.account { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; min-height: 42px; }
	.icon { display: inline-flex; color: var(--ink-muted); --icon-size: 16px; }
	.copy { display: flex; flex: 1; flex-direction: column; min-width: 160px; }
	strong { overflow: hidden; font-size: var(--text-body); font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
	.bad { color: var(--danger); }
	.warn { color: var(--warn); }
	.result { display: inline-flex; align-items: center; gap: 5px; color: var(--ink-muted); font-size: var(--text-caption); }
	p { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 4px 0; color: var(--ink-muted); font-size: var(--text-label); }
	.add { margin-top: 4px; }
</style>
