<!--
	Una riga dei provider gratuiti: requisito, privacy, stato del collegamento e
	l'azione giusta (login di omp, chiave o uso anonimo). I dettagli si aprono sotto.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { freeModelsStore, localized } from '#lib/freeModels/store.svelte.ts';
	import type { ProviderView, Stability } from '#lib/freeModels/types.ts';
	import { IconChevronDown, IconExternalLink } from '#lib/icons.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import ProviderLogo from '../models/ProviderLogo.svelte';
	import { FEATURED_PROVIDERS } from '../setup/setupProviders.ts';
	import type { SetupLoginStore } from '../setup/setupLogin.svelte.ts';
	import { queueFreeAction, setConfirmedFreeAccount, setProviderExcluded } from './actions.ts';
	import FreeLoginFlow from './FreeLoginFlow.svelte';
	import { probeText } from './status.ts';

	let { provider, login, connected, showStability, onEnable, onDisconnect, onInteract }: {
		provider: ProviderView;
		login: SetupLoginStore;
		connected: boolean;
		showStability: boolean;
		onEnable: () => void;
		onDisconnect: () => void;
		onInteract: () => void;
	} = $props();

	const uid = $props.id();
	let open = $state(false);
	let keyOpen = $state(false);
	let key = $state('');
	let connecting = $state(false);
	let error = $state<string | null>(null);

	const STABILITY: Record<Stability, () => string> = {
		permanent: m.free_provider_stability_permanent,
		rotating: m.free_provider_stability_rotating,
		quota: m.free_provider_stability_quota,
		trial: m.free_provider_stability_trial
	};
	const CONNECTION = {
		builtin: m.free_provider_connected_builtin,
		custom: m.free_provider_connected_custom,
		anonymous: m.free_provider_connected_anonymous,
		notConnected: m.free_provider_not_connected
	};

	const custom = $derived(provider.omp.custom);
	const builtinId = $derived(provider.omp.builtinId);
	const unusable = $derived(provider.status === 'excluded' || provider.status === 'dead');
	const customInstalled = $derived(
		(provider.connection === 'custom' || provider.connection === 'anonymous') &&
			custom !== undefined &&
			provider.connectedOmpId === custom.id
	);
	const flow = $derived(builtinId ? login.stateOf(builtinId) : null);
	const live = $derived(flow !== null && flow.status !== 'idle' && flow.status !== 'connected');
	const builtinMissing = $derived(
		!!builtinId && login.providers.length > 0 && !login.providers.some((item) => item.id === builtinId)
	);
	const freeAccount = $derived(
		provider.discovery.kind === 'ompAllowlist' && provider.discovery.requiresFreeAccount
	);
	const confirmed = $derived(
		freeModelsStore.settings?.confirmedFreeAccounts.includes(provider.id) ?? false
	);
	/** Gli id di omp sotto cui arrivano i suoi modelli, fra quelli esclusi. */
	const excludedIds = $derived(
		[...new Set([provider.connectedOmpId, builtinId, custom?.id])].filter(
			(id): id is string => !!id && freeModelsStore.isProviderExcluded(id)
		)
	);

	async function useAgain(): Promise<void> {
		for (const id of excludedIds) await setProviderExcluded(id, provider.label, false);
	}

	const privacyUrl = $derived(provider.privacyUrl ?? provider.privacy.settingUrl ?? null);

	/** I provider a chiave o locali vanno subito nel terminale, come nel passo Provider. */
	function authOf(id: string) {
		return FEATURED_PROVIDERS.find((item) => item.ids.includes(id))?.auth;
	}

	/** Dopo il login la prova va rifatta: dice quali modelli entrano davvero. */
	async function afterLogin(): Promise<void> {
		await modelSettingsStore.loadProviders();
		await queueFreeAction(() => freeModelsStore.refresh(false));
	}

	async function startLogin(): Promise<void> {
		if (!builtinId) return;
		onInteract();
		const auth = authOf(builtinId);
		await login.start(builtinId, auth === 'key' || auth === 'local' ? 'terminal' : null);
		if (login.stateOf(builtinId).status === 'connected') await afterLogin();
	}

	async function terminalDone(): Promise<void> {
		if (!builtinId) return;
		await login.finishTerminal(builtinId);
		await afterLogin();
	}

	async function connectCustom(): Promise<void> {
		if (!custom || connecting) return;
		const apiKey = custom.auth === 'apiKey' ? key.trim() : null;
		if (apiKey === '') {
			error = m.free_provider_api_key_required();
			return;
		}
		error = null;
		connecting = true;
		onInteract();
		const view = await queueFreeAction(() => freeModelsStore.connectProvider(provider.id, apiKey));
		connecting = false;
		if (view) {
			key = '';
			keyOpen = false;
		} else {
			error = m.free_provider_connect_failed({ error: freeModelsStore.error ?? m.free_probe_unknown() });
		}
	}

	function primary(): void {
		if (custom?.auth === 'none') void connectCustom();
		else if (custom) {
			onInteract();
			keyOpen = !keyOpen;
		} else void startLogin();
	}
</script>

{#snippet link(url: string, label: string)}
	<button type="button" class="link" onclick={() => void openExternalUrl(url)}>{label}<IconExternalLink /></button>
{/snippet}

<li>
	<div class="head">
		<ProviderLogo provider={builtinId ?? custom?.id ?? provider.id} size={20} />
		<span class="name">
			<span class="title">
				<strong>{provider.label}</strong>
				{#if provider.privacy.trainsOnPrompts !== undefined}
					<em>{provider.privacy.trainsOnPrompts ? m.stg_free_trains() : m.stg_free_no_trains()}</em>
				{/if}
				{#if showStability}<em>{STABILITY[provider.stability]()}</em>{/if}
			</span>
			<small>{unusable ? localized(provider.excludedReason) || m.free_provider_no_reason() : localized(provider.requirement)}</small>
		</span>
		{#if !unusable}
			{#if provider.disabled}
				<span class="state">{m.stg_free_provider_off()}</span>
				<button type="button" class="ui-button ui-button-secondary ui-button-sm" disabled={freeModelsStore.busy} onclick={onEnable}>{m.stg_free_provider_on()}</button>
			{:else if excludedIds.length > 0}
				<span class="state">{m.stg_free_provider_unused()}</span>
				<button type="button" class="ui-button ui-button-secondary ui-button-sm" disabled={freeModelsStore.busy} aria-label={m.stg_free_use_provider({ provider: provider.label })} onclick={() => void useAgain()}>{m.stg_free_provider_use()}</button>
			{:else if connected}
				<span class="state">{m.stg_free_in_use({ count: provider.modelsInPool })}</span>
			{:else if !custom && (!builtinId || builtinMissing)}
				<span class="state" title={m.free_provider_login_unavailable()}>{m.setup2_free_unavailable()}</span>
			{:else if !live}
				<button
					type="button"
					class="ui-button ui-button-secondary ui-button-sm"
					disabled={connecting || (!!custom && freeModelsStore.busy)}
					aria-label={m.free_provider_login_title({ provider: provider.label })}
					onclick={primary}
				>
					{connecting ? m.free_provider_connecting() : custom?.auth === 'none' ? m.free_provider_connect_without_account() : m.free_provider_connect()}
				</button>
			{/if}
		{/if}
		<button
			type="button"
			class="expand"
			class:open
			aria-expanded={open}
			aria-controls={`${uid}-details`}
			aria-label={m.stg_free_provider_details({ provider: provider.label })}
			onclick={() => (open = !open)}
		><IconChevronDown /></button>
	</div>

	<div class="below">
		{#if provider.problem}
			<p class="problem" role="status">
				{probeText(provider.problem)}
				{#if provider.problem.kind === 'privacySetting' && privacyUrl}
					{@render link(privacyUrl, m.free_probe_privacy_link())}
				{/if}
			</p>
		{/if}

		{#if keyOpen && custom?.auth === 'apiKey' && !connected}
			<form
				class="key"
				onsubmit={(event) => {
					event.preventDefault();
					void connectCustom();
				}}
			>
				<input
					class="ui-input"
					type="password"
					autocomplete="off"
					spellcheck="false"
					placeholder={m.free_provider_api_key_placeholder()}
					aria-label={`${m.free_provider_api_key_label()} ${provider.label}`}
					bind:value={key}
				/>
				<button type="submit" class="ui-button ui-button-primary ui-button-sm" disabled={connecting || freeModelsStore.busy || !key.trim()}>
					{connecting ? m.free_provider_connecting() : m.free_provider_connect()}
				</button>
				{#if provider.keysUrl}{@render link(provider.keysUrl, m.free_provider_keys())}{/if}
				{#if builtinId && !builtinMissing}
					<button type="button" class="link" onclick={() => void startLogin()}>{m.free_provider_connect_builtin()}</button>
				{/if}
			</form>
		{/if}

		{#if error}<p class="error" role="alert">{error}</p>{/if}

		{#if live && builtinId}
			<FreeLoginFlow
				{login}
				providerId={builtinId}
				providerName={provider.label}
				onStart={() => void startLogin()}
				onTerminalDone={() => void terminalDone()}
			/>
		{/if}

		{#if freeAccount && !unusable && (open || ((connected || keyOpen) && !confirmed))}
			<div class="account">
				<Switch
					checked={confirmed}
					ariaLabelledBy={`${uid}-account`}
					ariaDescribedBy={`${uid}-account-why`}
					onChange={(next) => void setConfirmedFreeAccount(provider.id, next)}
				/>
				<span>
					<span id={`${uid}-account`}>{m.free_provider_free_account()}</span>
					<small id={`${uid}-account-why`}>{m.free_provider_free_account_why()}</small>
				</span>
			</div>
		{/if}

		{#if open}
			<dl id={`${uid}-details`}>
				<dt>{m.free_provider_details_toggle()}</dt>
				<dd>{STABILITY[provider.stability]()}. {localized(provider.details)}</dd>
				<dt>{m.free_provider_limits()}</dt>
				<dd>{localized(provider.limits)}</dd>
				<dt>{m.free_provider_privacy()}</dt>
				<dd>{localized(provider.privacy.text)}</dd>
				<dt>{m.free_provider_region()}</dt>
				<dd>{localized(provider.region)}</dd>
				<dt>{m.stg_free_provider_status()}</dt>
				<dd>
					{CONNECTION[provider.connection]()} · {m.free_provider_models_found({ count: provider.modelsFound })} · {m.free_provider_models_in_pool({ count: provider.modelsInPool })}
				</dd>
			</dl>
			<div class="links">
				{#if provider.signupUrl}{@render link(provider.signupUrl, m.free_provider_signup())}{/if}
				{#if provider.keysUrl}{@render link(provider.keysUrl, m.free_provider_keys())}{/if}
				{#if privacyUrl}{@render link(privacyUrl, localized(provider.privacy.settingLabel) || m.free_provider_privacy_setting())}{/if}
				{#if !connected && !unusable && custom && builtinId && !builtinMissing && !live}
					<button type="button" class="link" onclick={() => void startLogin()}>{m.free_provider_connect_builtin()}</button>
				{/if}
				{#if customInstalled}
					<!-- Le credenziali dei provider integrati vivono in omp e si tolgono da
					     Provider; i personalizzati li ha scritti Studio e li toglie da qui. -->
					<button type="button" class="ui-button ui-button-secondary ui-button-sm" disabled={freeModelsStore.busy} onclick={onDisconnect}>{m.free_provider_disconnect()}</button>
				{/if}
			</div>
		{/if}
	</div>
</li>

<style>
	li { border-bottom: 1px solid var(--line); padding: 5px 0; }
	.head { display: flex; align-items: center; gap: 13px; min-height: 46px; }
	.name { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
	.title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 9px; }
	strong { font-size: var(--text-label); font-weight: 550; }
	em { color: var(--ink-faint); font-style: normal; font-size: var(--text-caption); }
	small { display: block; color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.4; }
	.state { color: var(--ink-muted); font-size: var(--text-label); white-space: nowrap; }
	.expand { display: inline-flex; padding: 5px; border: 0; background: none; color: var(--ink-faint); cursor: pointer; transition: rotate var(--dur-fast) var(--ease-out); --icon-size: 15px; }
	.expand.open { rotate: 180deg; }
	:global(:root[data-animations='false']) .expand { transition: none; }
	.below { display: flex; flex-direction: column; gap: 8px; margin-left: 33px; }
	.below:not(:empty) { padding-bottom: 6px; }
	.problem { margin: 0; color: var(--warn); font-size: var(--text-label); }
	.error { margin: 0; color: var(--danger); font-size: var(--text-label); overflow-wrap: anywhere; }
	.key { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; }
	.key input { flex: 1; min-width: 180px; font-family: var(--font-mono); }
	.account { display: flex; align-items: flex-start; gap: 10px; font-size: var(--text-label); }
	dl { display: grid; grid-template-columns: 110px 1fr; gap: 5px 12px; margin: 2px 0; font-size: var(--text-label); line-height: 1.5; }
	dt { color: var(--ink-muted); }
	dd { margin: 0; }
	.links { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; }
	.link { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: var(--brand-ink); font: inherit; font-size: var(--text-label); cursor: pointer; --icon-size: 11px; }
	.link:hover { text-decoration: underline; }
</style>
