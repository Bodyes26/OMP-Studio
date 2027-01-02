<!--
	Collegamento di un provider dentro Studio: browser, codice, chiave o avviso di
	rischio, con il terminale di omp solo quando il runtime lo chiede.
	La chiave va a omp sullo stdin del flusso di login e il campo si svuota subito.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import ProviderLogo from '../ProviderLogo.svelte';
	import KeyLoginTerminal from '#lib/components/setup/KeyLoginTerminal.svelte';
	import { copyToClipboard, type SetupLoginStore } from '#lib/components/setup/setupLogin.svelte.ts';
	import { getProviderEnvVarHint, modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import { IconCopy, IconExternalLink, IconCheck } from '#lib/icons.ts';
	import { freeModelsStore, localized } from '#lib/freeModels/store.svelte.ts';
	import type { ProviderView } from '#lib/freeModels/types.ts';
	import { isFreeOnly, requiresFreeAccount, type AddKind } from './providerData.ts';

	let {
		login,
		id,
		name,
		kind,
		free = null,
		wantFree = $bindable(true),
		onConnected,
		onFreeConnect,
		onCancel
	}: {
		login: SetupLoginStore;
		id: string;
		name: string;
		kind: AddKind;
		free?: ProviderView | null;
		/** Casella «anche nei gratuiti», letta da chi salva dopo il collegamento. */
		wantFree?: boolean;
		onConnected: (id: string) => void;
		/** Provider solo gratuiti: la chiave (o nulla) va allo store dei gratuiti. */
		onFreeConnect: (key: string | null) => Promise<boolean>;
		onCancel: () => void;
	} = $props();

	let secret = $state('');
	let busy = $state(false);
	const flow = $derived(login.stateOf(id));
	const freeOnly = $derived(free !== null && isFreeOnly(free));
	const envVar = $derived(getProviderEnvVarHint(id));
	const billing = $derived(free !== null && (requiresFreeAccount(free) || free.billsAfterTrial === true));

	async function terminalDone() {
		await login.finishTerminal(id);
		if (login.states[id]?.status === 'connected') onConnected(id);
	}

	function submitSecret() {
		const value = secret;
		secret = '';
		void login.submitInput(id, value);
	}

	async function freeConnect() {
		busy = true;
		const key = secret.trim();
		secret = '';
		await onFreeConnect(key || null);
		busy = false;
	}

	async function copy(text: string, done: string) {
		if (await copyToClipboard(text)) modelSettingsStore.showToast(done);
	}

	function cancel() {
		secret = '';
		onCancel();
	}

	async function retry() {
		await login.start(id, null, kind !== 'key');
		if (login.states[id]?.status === 'connected') onConnected(id);
	}
</script>

{#snippet freeBox()}
	{#if free && !freeOnly}
		<label class="free-box">
			<input type="checkbox" class="ui-checkbox" bind:checked={wantFree} />
			<span>
				{m.stg_pv_free_add()}
				<small>{billing ? `${m.stg_pv_free_billing()} ` : ''}{localized(free.requirement)}</small>
			</span>
		</label>
	{:else if free}
		<p class="note">{m.stg_pv_free_only_text()} {localized(free.requirement)}</p>
	{/if}
{/snippet}

{#snippet cancelButton()}
	<button type="button" class="ui-button ui-button-ghost" onclick={cancel}>{m.common_cancel()}</button>
{/snippet}

<div class="panel" aria-live="polite">
	{#if freeOnly && kind === 'anonymous'}
		<div class="head">
			<ProviderLogo provider={id} size={20} />
			<div>
				<strong>{m.stg_pv_anon_title({ name })}</strong>
				<small>{m.stg_pv_anon_text()}</small>
			</div>
		</div>
		{@render freeBox()}
		<div class="actions">
			<span class="grow"></span>
			{@render cancelButton()}
			<button type="button" class="ui-button ui-button-primary" disabled={busy} onclick={freeConnect}>
				{m.stg_pv_connect()}
			</button>
		</div>
	{:else if freeOnly}
		<div class="head">
			<ProviderLogo provider={id} size={20} />
			<div>
				<strong>{m.stg_pv_key_title({ name })}</strong>
				<small>{m.stg_pv_key_text()}</small>
			</div>
		</div>
		<form class="field-row" onsubmit={(e) => { e.preventDefault(); void freeConnect(); }}>
			<input
				type="password"
				class="ui-input grow"
				autocomplete="off"
				spellcheck="false"
				aria-label={m.stg_pv_key_field({ name })}
				placeholder={m.stg_pv_key_placeholder()}
				bind:value={secret}
			/>
			<button type="submit" class="ui-button ui-button-primary" disabled={busy || !secret.trim()}>
				{m.stg_pv_connect()}
			</button>
		</form>
		{#if freeModelsStore.error}<p class="bad" role="alert">{freeModelsStore.error}</p>{/if}
		{@render freeBox()}
		{@const keysUrl = free?.keysUrl}
		<div class="actions">
			{#if keysUrl}
				<button type="button" class="ui-button ui-button-ghost" onclick={() => void openExternalUrl(keysUrl)}>
					<IconExternalLink />{m.stg_pv_key_where()}
				</button>
			{/if}
			<span class="grow"></span>
			{@render cancelButton()}
		</div>
	{:else if flow.status === 'terminal'}
		<p class="note">{m.stg_pv_terminal_note({ name })}</p>
		<KeyLoginTerminal providerId={id} providerName={name} onDone={() => void terminalDone()} />
	{:else if flow.status === 'confirm'}
		<div class="head">
			<ProviderLogo provider={id} size={20} />
			<div><strong>{name}</strong><small>{flow.riskMessage}</small></div>
		</div>
		<div class="actions">
			<span class="grow"></span>
			{@render cancelButton()}
			<button type="button" class="ui-button ui-button-primary" onclick={() => void login.acceptRisk(id)}>
				{m.stg_pv_risk_continue()}
			</button>
		</div>
	{:else if flow.status === 'linking'}
		<div class="head">
			<ProviderLogo provider={id} size={20} />
			<div><strong>{m.stg_pv_linking({ name })}</strong></div>
			<span class="spinner" role="status" aria-label={m.stg_pv_linking({ name })}></span>
		</div>
	{:else if flow.status === 'error'}
		<p class="bad" role="alert">{m.stg_pv_login_error()}: {flow.error}</p>
		<div class="actions">
			<span class="grow"></span>
			{@render cancelButton()}
			<button type="button" class="ui-button ui-button-primary" onclick={() => void retry()}>
				{m.surface_error_retry()}
			</button>
		</div>
	{:else if flow.promptSecret}
		<div class="head">
			<ProviderLogo provider={id} size={20} />
			<div>
				<strong>{m.stg_pv_key_title({ name })}</strong>
				<small>{flow.promptTitle ?? m.stg_pv_key_text()}</small>
				{#if flow.promptTitle}<small>{m.stg_pv_key_text()}</small>{/if}
			</div>
		</div>
		<form class="field-row" onsubmit={(e) => { e.preventDefault(); submitSecret(); }}>
			<input
				type="password"
				class="ui-input grow"
				autocomplete="off"
				spellcheck="false"
				aria-label={m.stg_pv_key_field({ name })}
				placeholder={flow.promptPlaceholder ?? m.stg_pv_key_placeholder()}
				bind:value={secret}
			/>
			<button type="submit" class="ui-button ui-button-primary">{m.stg_pv_connect()}</button>
		</form>
		{#if envVar}
			<p class="note">
				{m.stg_pv_env_note({ name: envVar })}
				<button
					type="button"
					class="ui-button ui-button-ghost ui-button-sm"
					onclick={() => void copy(envVar, m.providers_tab_copied_toast({ envVar }))}
				>
					<IconCopy />{m.stg_pv_env_copy()}
				</button>
			</p>
		{/if}
		{@render freeBox()}
		{@const keyUrl = flow.url}
		<div class="actions">
			{#if keyUrl}
				<button type="button" class="ui-button ui-button-ghost" onclick={() => void openExternalUrl(keyUrl)}>
					<IconExternalLink />{m.stg_pv_key_where()}
				</button>
			{/if}
			<span class="grow"></span>
			{@render cancelButton()}
		</div>
	{:else if flow.status === 'connected'}
		<p class="note"><IconCheck />{m.stg_pv_done_title({ name })}</p>
	{:else}
		<div class="head">
			<ProviderLogo provider={id} size={20} />
			<div>
				<strong>{flow.deviceCode ? m.stg_pv_wait_code_title() : m.stg_pv_wait_browser()}</strong>
				<small>
					{flow.deviceCode ? m.stg_pv_wait_code_text({ name }) : m.stg_pv_wait_browser_text({ name })}
				</small>
			</div>
			<span class="spinner" role="status" aria-label={m.stg_pv_wait_browser()}></span>
		</div>
		{#if flow.deviceCode}
			{@const code = flow.deviceCode}
			<div class="device">
				<code>{code}</code>
				<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(code, m.stg_pv_code_copied())}>
					<IconCopy />{m.stg_pv_code_copy()}
				</button>
			</div>
		{/if}
		{#if flow.promptTitle || flow.promptPlaceholder}
			<form class="field-row" onsubmit={(e) => { e.preventDefault(); submitSecret(); }}>
				<input
					type="text"
					class="ui-input grow"
					autocomplete="off"
					spellcheck="false"
					aria-label={flow.promptTitle ?? m.stg_pv_code_field()}
					placeholder={flow.promptPlaceholder ?? m.stg_pv_code_placeholder()}
					bind:value={secret}
				/>
				<button type="submit" class="ui-button ui-button-primary" disabled={!secret.trim()}>
					{m.stg_pv_connect()}
				</button>
			</form>
		{/if}
		{@render freeBox()}
		{@const waitUrl = flow.url}
		<div class="actions">
			{#if waitUrl}
				<button type="button" class="ui-button ui-button-ghost" onclick={() => void openExternalUrl(waitUrl)}>
					{m.stg_pv_wait_open()}
				</button>
			{/if}
			<span class="grow"></span>
			{@render cancelButton()}
		</div>
	{/if}
</div>

<style>
	.panel { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; border-radius: var(--radius-lg); background: var(--bg-sunken); }
	.head { display: flex; align-items: center; gap: 12px; }
	.head > div { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
	strong { font-size: var(--text-body); font-weight: 600; }
	small, .note { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; white-space: pre-line; }
	.note { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; white-space: normal; }
	.bad { margin: 0; color: var(--danger); font-size: var(--text-label); overflow-wrap: anywhere; }
	.field-row, .actions, .device { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.grow { flex: 1; min-width: 0; }
	.device code { font-family: var(--font-mono); font-size: var(--text-lg); letter-spacing: 0.12em; }
	.free-box { display: flex; align-items: flex-start; gap: 10px; font-size: var(--text-label); cursor: pointer; }
	.free-box span { display: flex; flex-direction: column; gap: 2px; }
	.spinner { width: 16px; height: 16px; flex: none; border: 2px solid var(--line-strong); border-top-color: var(--brand-ink); border-radius: 50%; animation: spin 0.9s linear infinite; }
	:global(:root[data-animations='false']) .spinner { animation: none; }
	@media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
