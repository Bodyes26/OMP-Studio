<!--
  Provider del catalogo dei modelli gratuiti (FREE-030, FREE-031, FREE-032).

  Consigliati in testa, poi gli altri, poi il gruppo chiuso degli esclusi con
  il motivo. Ogni scheda dice requisito, limiti, privacy e regione, mostra lo
  stato del collegamento e porta all'azione giusta: il login di omp per i
  provider integrati, la chiave o l'uso anonimo per i provider personalizzati.
  Lo stesso componente serve le Impostazioni (`mode="settings"`) e il setup
  (`mode="setup"`).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { freeModelsStore, localized } from '#lib/freeModels/store.svelte.ts';
	import type { CatalogProvider, ProviderView, Stability } from '#lib/freeModels/types.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import KeyLoginTerminal from '#lib/components/setup/KeyLoginTerminal.svelte';
	import {
		IconChevronDown,
		IconChevronUp,
		IconExternalLink,
		IconKey,
		IconWarning
	} from '#lib/icons.ts';
	import { probeText } from './status.ts';
	import {
		queueFreeAction,
		setConfirmedFreeAccount
	} from './actions.ts';

	let { mode = 'settings' }: { mode?: 'settings' | 'setup' } = $props();

	let expanded = $state<Record<string, boolean>>({});
	let apiKeys = $state<Record<string, string>>({});
	let busyId = $state<string | null>(null);
	let connectError = $state<{ id: string; text: string } | null>(null);
	let loginTarget = $state<{ id: string; label: string } | null>(null);
	let disconnectTarget = $state<ProviderView | null>(null);
	let disconnectBusy = $state(false);

	onMount(() => {
		// L'elenco dei login accettati da omp arriva da una sessione pronta; senza,
		// il pulsante resta attivo e sara' omp a dire nel terminale se l'id esiste.
		void modelSettingsStore.loadLoginProviders();
	});

	const providers = $derived(freeModelsStore.view?.providers ?? []);

	function byLabel(a: CatalogProvider, b: CatalogProvider): number {
		return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
	}

	const recommended = $derived(
		providers
			.filter((p) => p.recommended !== undefined && p.status !== 'excluded' && p.status !== 'dead')
			.sort((a, b) => (a.recommended ?? 0) - (b.recommended ?? 0))
	);
	const others = $derived(
		providers
			.filter((p) => p.recommended === undefined && (p.status === 'active' || p.status === 'advanced'))
			.sort(byLabel)
	);
	const excluded = $derived(
		providers
			.filter((p) => p.status === 'excluded' || p.status === 'dead')
			.sort(byLabel)
	);

	const confirmed = $derived(new Set(freeModelsStore.view?.settings.confirmedFreeAccounts ?? []));

	function stabilityText(stability: Stability): string {
		switch (stability) {
			case 'permanent':
				return m.free_provider_stability_permanent();
			case 'rotating':
				return m.free_provider_stability_rotating();
			case 'quota':
				return m.free_provider_stability_quota();
			case 'trial':
				return m.free_provider_stability_trial();
			default: {
				const exhaustive: never = stability;
				return exhaustive;
			}
		}
	}

	function connectionText(provider: ProviderView): string {
		const connection = provider.connection;
		switch (connection) {
			case 'builtin':
				return m.free_provider_connected_builtin();
			case 'custom':
				return m.free_provider_connected_custom();
			case 'anonymous':
				return m.free_provider_connected_anonymous();
			case 'notConnected':
				return m.free_provider_not_connected();
			default: {
				const exhaustive: never = connection;
				return exhaustive;
			}
		}
	}

	function isConnected(provider: ProviderView): boolean {
		return provider.connection !== 'notConnected';
	}

	function requiresFreeAccount(provider: ProviderView): boolean {
		return provider.discovery.kind === 'ompAllowlist' && provider.discovery.requiresFreeAccount;
	}

	function canLoginWithOmp(provider: ProviderView): boolean {
		const id = provider.omp.builtinId;
		if (!id) return false;
		return modelSettingsStore.loginProviderIds?.has(id) ?? true;
	}

	function startLogin(provider: ProviderView) {
		const id = provider.omp.builtinId;
		if (!id) return;
		loginTarget = { id, label: provider.label };
	}

	async function closeLogin() {
		if (!loginTarget) return;
		loginTarget = null;
		await Promise.all([
			modelSettingsStore.loadProviders(),
			modelSettingsStore.loadAccounts()
		]);
		// Dopo il login la prova va rifatta: e' quella che dice se il provider
		// serve davvero e quali modelli entrano nel pool.
		await queueFreeAction(() => freeModelsStore.refresh(false));
	}

	function connectCustom(provider: ProviderView) {
		const template = provider.omp.custom;
		if (!template) return;
		const key = (apiKeys[provider.id] ?? '').trim();
		if (template.auth === 'apiKey' && !key) {
			connectError = { id: provider.id, text: m.free_provider_api_key_required() };
			return;
		}
		connectError = null;
		busyId = provider.id;
		void queueFreeAction(() =>
			freeModelsStore.connectProvider(provider.id, template.auth === 'apiKey' ? key : null)
		)
			.then((view) => {
				if (view) {
					const next = { ...apiKeys };
					delete next[provider.id];
					apiKeys = next;
				} else {
					connectError = {
						id: provider.id,
						text: m.free_provider_connect_failed({
							error: freeModelsStore.error ?? m.free_probe_unknown()
						})
					};
				}
			})
			.finally(() => {
				busyId = null;
			});
	}

	function disconnect(provider: ProviderView) {
		disconnectTarget = provider;
	}

	async function confirmDisconnect() {
		if (!disconnectTarget) return;
		const provider = disconnectTarget;
		disconnectBusy = true;
		connectError = null;
		const view = await queueFreeAction(() =>
			freeModelsStore.disconnectProvider(provider.id)
		);
		disconnectBusy = false;
		disconnectTarget = null;
		if (!view) {
			connectError = {
				id: provider.id,
				text: m.free_provider_disconnect_failed({
					error: freeModelsStore.error ?? m.free_probe_unknown()
				})
			};
		}
	}

	function toggleExpanded(id: string) {
		expanded = { ...expanded, [id]: !expanded[id] };
	}

	function privacyUrl(provider: ProviderView): string | null {
		return provider.privacyUrl ?? provider.privacy.settingUrl ?? null;
	}
</script>

<div class="free-providers">
	{#if mode === 'settings'}
		<div class="section-heading">
			<h3 class="section-title">{m.free_providers_title()}</h3>
			<p class="section-desc">{m.free_providers_desc()}</p>
		</div>
	{:else}
		<p class="section-desc setup-hint">{m.free_provider_setup_hint()}</p>
	{/if}

	{#if recommended.length > 0}
		<h4 class="group-title">{m.free_providers_recommended()}</h4>
		<div class="provider-list">
			{#each recommended as provider (provider.id)}
				{@render providerCard(provider)}
			{/each}
		</div>
	{/if}

	{#if others.length > 0}
		<h4 class="group-title">{m.free_providers_others()}</h4>
		<div class="provider-list">
			{#each others as provider (provider.id)}
				{@render providerCard(provider)}
			{/each}
		</div>
	{/if}

	{#if recommended.length === 0 && others.length === 0 && providers.length === 0}
		<p class="empty-note">{m.free_providers_empty()}</p>
	{/if}

	{#if excluded.length > 0}
		<details class="excluded-group">
			<summary class="excluded-summary">
				<span>{m.free_providers_excluded()}</span>
				<span class="ui-count">{excluded.length}</span>
			</summary>
			<div class="excluded-list">
				{#each excluded as provider (provider.id)}
					<div class="excluded-row">
						<span class="excluded-name">{provider.label}</span>
						<span class="excluded-reason">
							{localized(provider.excludedReason) || m.free_provider_no_reason()}
						</span>
					</div>
				{/each}
			</div>
		</details>
	{/if}
</div>

{#snippet providerCard(provider: ProviderView)}
	{@const connected = isConnected(provider)}
	{@const custom = provider.omp.custom}
	{@const customInstalled =
		(provider.connection === 'custom' || provider.connection === 'anonymous') &&
		custom !== undefined &&
		provider.connectedOmpId === custom.id}
	{@const customAvailable = custom !== undefined && !customInstalled}
	{@const customKeyNeeded = customAvailable && custom?.auth === 'apiKey'}
	{@const canAnonymous = customAvailable && custom?.auth === 'none'}
	{@const canBuiltinLogin = !!provider.omp.builtinId && !connected}
	{@const privacy = privacyUrl(provider)}
	<article class="provider-card" class:is-connected={connected} class:is-disabled={provider.disabled}>
		<header class="provider-head">
			<div class="provider-titles">
				<span class="provider-name">{provider.label}</span>
				<span class="stability-badge stability-{provider.stability}">{stabilityText(provider.stability)}</span>
				{#if provider.privacy.trainsOnPrompts}
					<span class="state-badge trains">{m.free_pool_trains_badge()}</span>
				{/if}
				{#if provider.disabled}
					<span class="state-badge disabled">{m.free_provider_disabled_badge()}</span>
				{:else if connected}
					<span class="state-badge connected">{connectionText(provider)}</span>
				{:else}
					<span class="state-badge">{connectionText(provider)}</span>
				{/if}
			</div>
			<div class="provider-counts">
				<span class="counts-label">{m.free_provider_models_found({ count: provider.modelsFound })}</span>
				<span class="counts-sep" aria-hidden="true">·</span>
				<span class="counts-label">{m.free_provider_models_in_pool({ count: provider.modelsInPool })}</span>
			</div>
		</header>

		<p class="requirement">{localized(provider.requirement)}</p>

		{#if provider.problem}
			<div class="problem-line" role="status">
				<IconWarning />
				<span>{probeText(provider.problem)}</span>
				{#if provider.problem.kind === 'privacySetting' && privacy}
					<button type="button" class="link-button" onclick={() => void openExternalUrl(privacy)}>
						{m.free_provider_privacy_setting()}
					</button>
				{/if}
			</div>
		{/if}

		{#if requiresFreeAccount(provider)}
			<label class="free-account-check">
				<input
					type="checkbox"
					class="ui-checkbox"
					checked={confirmed.has(provider.id)}
					onchange={(event) =>
						void setConfirmedFreeAccount(provider.id, (event.currentTarget as HTMLInputElement).checked)}
				/>
				<span class="free-account-copy">
					<span class="free-account-label">{m.free_provider_free_account()}</span>
					<span class="free-account-why">{m.free_provider_free_account_why()}</span>
				</span>
			</label>
		{/if}

		<div class="provider-links">
			{#if provider.signupUrl}
				{@const signupUrl = provider.signupUrl}
				<button type="button" class="link-button" onclick={() => void openExternalUrl(signupUrl)}>
					{m.free_provider_signup()}<IconExternalLink />
				</button>
			{/if}
			{#if provider.keysUrl}
				{@const keysUrl = provider.keysUrl}
				<button type="button" class="link-button" onclick={() => void openExternalUrl(keysUrl)}>
					<IconKey />{m.free_provider_keys()}<IconExternalLink />
				</button>
			{/if}
			{#if privacy}
				<button type="button" class="link-button" onclick={() => void openExternalUrl(privacy)}>
					{localized(provider.privacy.settingLabel) || m.free_provider_privacy_setting()}<IconExternalLink />
				</button>
			{/if}
			<button
				type="button"
				class="link-button details-toggle"
				aria-expanded={Boolean(expanded[provider.id])}
				onclick={() => toggleExpanded(provider.id)}
			>
				{expanded[provider.id] ? m.free_provider_details_hide() : m.free_provider_details_toggle()}
				{#if expanded[provider.id]}<IconChevronUp />{:else}<IconChevronDown />{/if}
			</button>
		</div>

		{#if customKeyNeeded}
			<div class="key-row">
				<label class="key-label" for={`free-key-${provider.id}`}>{m.free_provider_api_key_label()}</label>
				<input
					id={`free-key-${provider.id}`}
					type="password"
					class="ui-input key-input"
					autocomplete="off"
					spellcheck="false"
					placeholder={m.free_provider_api_key_placeholder()}
					value={apiKeys[provider.id] ?? ''}
					oninput={(event) => {
						apiKeys = { ...apiKeys, [provider.id]: (event.currentTarget as HTMLInputElement).value };
					}}
				/>
			</div>
		{/if}

		{#if connectError?.id === provider.id}
			<p class="connect-error" role="alert">{connectError.text}</p>
		{/if}

		<div class="provider-actions">
			{#if customInstalled}
				<!-- Le credenziali di un provider integrato vivono in omp: si tolgono
				     dai Provider, non da qui. Per i personalizzati invece Studio puo'
				     rimuovere la voce di models.yml. -->
				<button
					type="button"
					class="ui-button ui-button-secondary ui-button-sm"
					disabled={busyId !== null || disconnectBusy}
					onclick={() => disconnect(provider)}
				>
					{m.free_provider_disconnect()}
				</button>
			{/if}
			{#if canAnonymous}
				<button
					type="button"
					class="ui-button ui-button-primary ui-button-sm"
					disabled={busyId !== null}
					onclick={() => connectCustom(provider)}
				>
					{busyId === provider.id ? m.free_provider_connecting() : m.free_provider_connect_without_account()}
				</button>
			{/if}
			{#if customKeyNeeded}
				<button
					type="button"
					class="ui-button ui-button-primary ui-button-sm"
					disabled={busyId !== null}
					onclick={() => connectCustom(provider)}
				>
					{busyId === provider.id ? m.free_provider_connecting() : m.free_provider_connect()}
				</button>
			{/if}
			{#if canBuiltinLogin}
				<Tooltip
					text={canLoginWithOmp(provider) ? m.free_provider_login_hint() : m.free_provider_login_unavailable()}
				>
					<button
						type="button"
						class="ui-button ui-button-sm"
						class:ui-button-primary={!canAnonymous && !customKeyNeeded}
						class:ui-button-secondary={canAnonymous || customKeyNeeded}
						disabled={!canLoginWithOmp(provider)}
						onclick={() => startLogin(provider)}
					>
						{canAnonymous || customKeyNeeded ? m.free_provider_connect_builtin() : m.free_provider_connect()}
					</button>
				</Tooltip>
			{/if}
		</div>

		{#if expanded[provider.id]}
			<div class="provider-details">
				<div class="detail-block">
					<span class="detail-label">{m.free_provider_details_toggle()}</span>
					<p class="detail-text">{localized(provider.details)}</p>
				</div>
				<div class="detail-block">
					<span class="detail-label">{m.free_provider_limits()}</span>
					<p class="detail-text">{localized(provider.limits)}</p>
				</div>
				<div class="detail-block">
					<span class="detail-label">{m.free_provider_privacy()}</span>
					<p class="detail-text">{localized(provider.privacy.text)}</p>
				</div>
				<div class="detail-block">
					<span class="detail-label">{m.free_provider_region()}</span>
					<p class="detail-text">{localized(provider.region)}</p>
				</div>
			</div>
		{/if}
	</article>
{/snippet}

<Dialog
	open={loginTarget !== null}
	title={loginTarget ? m.free_provider_login_title({ provider: loginTarget.label }) : ''}
	onClose={() => void closeLogin()}
	size="wide"
>
	{#snippet body()}
		{#if loginTarget}
			{#key loginTarget.id}
				<KeyLoginTerminal
					providerId={loginTarget.id}
					providerName={loginTarget.label}
					onDone={() => void closeLogin()}
				/>
			{/key}
		{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-primary" onclick={() => void closeLogin()}>
			{m.common_close()}
		</button>
	{/snippet}
</Dialog>

<ConfirmDialog
	open={disconnectTarget !== null}
	title={disconnectTarget ? m.free_provider_disconnect_title({ provider: disconnectTarget.label }) : ''}
	message={m.free_provider_disconnect_message()}
	confirmLabel={m.free_provider_disconnect()}
	cancelLabel={m.common_cancel()}
	tone="danger"
	confirmDisabled={disconnectBusy}
	onConfirm={() => void confirmDisconnect()}
	onCancel={() => (disconnectTarget = null)}
/>

<style>
	.free-providers {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.section-heading {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.section-title {
		margin: 0;
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.section-desc,
	.setup-hint {
		margin: 0;
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.group-title {
		margin: var(--space-1) 0 0;
		font-size: var(--text-group-label);
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.provider-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.provider-card {
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}

	.provider-card.is-connected {
		border-color: var(--line-strong);
	}

	.provider-card.is-disabled {
		background: color-mix(in oklab, var(--warn) 4%, var(--bg-raised));
	}

	.provider-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.provider-titles {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 5px;
		min-width: 0;
	}

	.provider-name {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.stability-badge,
	.state-badge {
		padding: 0 6px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: var(--bg-base);
		color: var(--ink-muted);
		font-size: var(--text-meta);
		line-height: 1.6;
		white-space: nowrap;
	}

	.stability-rotating,
	.stability-quota {
		color: var(--warn-dim);
		border-color: color-mix(in oklab, var(--warn) 35%, var(--line));
	}

	.stability-trial {
		color: var(--danger);
		border-color: color-mix(in oklab, var(--danger) 30%, var(--line));
	}

	.state-badge.connected {
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.state-badge.disabled {
		color: var(--warn-dim);
		border-color: color-mix(in oklab, var(--warn) 45%, var(--line));
	}

	.state-badge.trains {
		color: var(--warn-dim);
		border-color: color-mix(in oklab, var(--warn) 35%, var(--line));
	}

	.provider-counts {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		flex: none;
	}

	.counts-label {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		white-space: nowrap;
	}

	.counts-sep {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.requirement {
		margin: 0;
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.problem-line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 5px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		--icon-size: 12px;
	}

	.problem-line :global(svg) {
		color: var(--warn-dim);
	}

	.free-account-check {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		padding: 6px 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-base);
		cursor: pointer;
	}

	.free-account-copy {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.free-account-label {
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.free-account-why {
		font-size: var(--text-meta);
		line-height: 1.4;
		color: var(--ink-muted);
	}

	.provider-links {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 10px;
	}

	.link-button {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		cursor: pointer;
		--icon-size: 11px;
	}

	.link-button:hover {
		color: var(--ink);
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.details-toggle {
		margin-left: auto;
	}

	.key-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.key-label {
		flex: none;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.key-input {
		flex: 1;
		min-width: 0;
		height: 26px;
		font-size: var(--text-caption);
	}

	.connect-error {
		margin: 0;
		font-size: var(--text-caption);
		line-height: 1.4;
		color: var(--danger);
	}

	.provider-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-2);
	}

	.provider-details {
		display: grid;
		gap: 8px;
		padding-top: 7px;
		border-top: 1px solid var(--line);
	}

	.detail-block {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.detail-label {
		font-size: var(--text-meta);
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.detail-text {
		margin: 0;
		font-size: var(--text-caption);
		line-height: 1.5;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.empty-note {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.excluded-group {
		margin-top: var(--space-1);
		border-top: 1px solid var(--line);
		padding-top: var(--space-2);
	}

	.excluded-summary {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		cursor: pointer;
		user-select: none;
	}

	.excluded-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 6px 0 0 16px;
	}

	.excluded-row {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.excluded-name {
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink-muted);
	}

	.excluded-reason {
		font-size: var(--text-meta);
		color: var(--ink-faint);
		line-height: 1.4;
	}

</style>
