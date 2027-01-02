<!-- Dettaglio a destra: testata con interruttore, quota, account o server, ruoli, gratuiti, modelli. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import {
		isAuthAccountActive,
		modelSettingsStore,
		OAUTH_PROVIDER_ALIASES
	} from '#lib/stores/modelSettings.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import { freeModelsStore, localized } from '#lib/freeModels/store.svelte.ts';
	import { mutateSettings, queueFreeAction } from '#lib/components/freeModels/actions.ts';
	import { formatResetCountdown } from '#lib/quota/resolve.ts';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
	import Meter from '#lib/ui/Meter.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { IconGift, IconPlug, IconServer } from '#lib/icons.ts';
	import ProviderLogo from '../ProviderLogo.svelte';
	import ProviderAccounts from './ProviderAccounts.svelte';
	import ProviderModels from './ProviderModels.svelte';
	import {
		canonicalId,
		freeEntryFor,
		freeUsagePatch,
		quotaRows,
		requiresFreeAccount,
		usedBy,
		usedForFree,
		type ProviderRow,
		type RoleUse
	} from './providerData.ts';

	let {
		row,
		subtitle,
		connecting = false,
		onConnect,
		onEditServer,
		panel
	}: {
		row: ProviderRow;
		subtitle: string;
		/** Un collegamento e' gia' aperto per questo provider. */
		connecting?: boolean;
		onConnect: (providerId: string) => void;
		onEditServer: () => void;
		panel?: Snippet;
	} = $props();

	const id = $derived(row.id);
	const summary = $derived(row.summary);
	const custom = $derived(modelSettingsStore.draftCustomProviders[id]);
	const isServer = $derived(!row.freeOnly && !!custom);
	const freeEntry = $derived(freeEntryFor(freeModelsStore.view, id));
	const status = $derived(summary?.authentication.status ?? 'unverified');
	const accounts = $derived(
		modelSettingsStore.authAccounts.filter(
			(a) =>
				isAuthAccountActive(a) &&
				canonicalId(a.provider, OAUTH_PROVIDER_ALIASES) === canonicalId(id, OAUTH_PROVIDER_ALIASES)
		)
	);
	// `omp login` non vale per i server propri; senza elenco lo dice omp nel flusso.
	const canConnect = $derived(!isServer && !row.freeOnly && (modelSettingsStore.loginProviderIds?.has(id) ?? true));
	const roles = $derived<RoleUse[]>(
		modelSettingsStore.configurationRoles.map((role) => ({
			label: role.label,
			primary: modelSettingsStore.configuredRole(role.id).selector ?? '',
			fallbacks: modelSettingsStore.draftConfig?.fallbackChains[role.id] ?? []
		}))
	);
	const users = $derived(usedBy(id, roles, OAUTH_PROVIDER_ALIASES));
	const usersText = $derived(
		[
			users.primary.join(', '),
			users.fallback.length ? m.stg_pv_used_fallback({ roles: users.fallback.join(', ') }) : ''
		].filter(Boolean).join(', ')
	);
	const quota = $derived(row.enabled && status !== 'reauth_required' ? quotaRows(quotaStore.reports, id) : []);
	const models = $derived(
		custom && !row.freeOnly
			? custom.models.map((model) => ({ id: model.id, name: model.name || model.id, selector: `${id}/${model.id}` }))
			: modelSettingsStore.completeCatalog
					.filter((model) => model.provider === id && model.kind === 'chat')
					.map((model) => ({ id: model.id, name: model.name || model.id, selector: model.selector }))
	);

	// Un server proprio non ha account: lo stato e' se risponde all'indirizzo.
	let reachable = $state<boolean | null>(null);
	$effect(() => {
		if (!isServer || !custom) return;
		const args = { baseUrl: custom.baseUrl, api: custom.api ?? 'openai-completions', apiKey: custom.apiKey ?? null };
		let stale = false;
		reachable = null;
		void invoke<string[]>('probe_model_server', args).then(
			() => { if (!stale) reachable = true; },
			() => { if (!stale) reachable = false; }
		);
		return () => { stale = true; };
	});

	const badge = $derived.by((): { text: string; tone: 'ok' | 'warn' | 'idle' } => {
		if (!row.enabled) return { text: m.stg_pv_status_off(), tone: 'idle' };
		if (row.freeOnly) return { text: m.stg_pv_status_connected(), tone: 'ok' };
		if (isServer) {
			if (reachable === null) return { text: m.stg_pv_status_checking(), tone: 'idle' };
			return reachable
				? { text: m.stg_pv_status_reachable(), tone: 'ok' }
				: { text: m.stg_pv_status_unreachable(), tone: 'warn' };
		}
		if (modelSettingsStore.checkingAuthentication.includes(id)) return { text: m.stg_pv_status_checking(), tone: 'idle' };
		switch (status) {
			case 'verified':
				return { text: m.stg_pv_status_connected(), tone: 'ok' };
			case 'reauth_required':
				return { text: m.providers_auth_reauth_required(), tone: 'warn' };
			case 'unavailable':
				return { text: m.providers_auth_unavailable(), tone: 'idle' };
			case 'unconfigured':
				return { text: m.providers_auth_unconfigured(), tone: 'idle' };
			default:
				return { text: m.stg_pv_status_unverified(), tone: 'idle' };
		}
	});

	let removeAnchor = $state<HTMLElement | null>(null);
	let removing = $state(false);

	function toggle() {
		void modelSettingsStore.applyNow(
			row.enabled ? m.stg_pv_toast_off({ name: row.name }) : m.stg_pv_toast_on({ name: row.name }),
			() => modelSettingsStore.toggleProviderDisabled(id)
		);
	}

	function setFreeUse(wanted: boolean) {
		const view = freeModelsStore.view;
		if (!view || !freeEntry) return;
		void mutateSettings((settings) => freeUsagePatch({ ...view, settings }, freeEntry, wanted));
	}

	async function removeServer() {
		removing = false;
		const removed = id;
		await modelSettingsStore.applyNow(m.stg_pv_server_removed({ name: removed }), () =>
			modelSettingsStore.deleteDraftCustomProvider(removed)
		);
		await modelSettingsStore.loadProviders();
	}

	async function removeFree() {
		removing = false;
		if (!row.freeOnly) return;
		const entry = row.freeOnly;
		await queueFreeAction(() => freeModelsStore.disconnectProvider(entry.id));
		modelSettingsStore.selectProvider(null);
		await modelSettingsStore.loadProviders();
	}

	function rolesPage() {
		settingsStore.openSection('roles');
	}
</script>

<div class="detail">
	<header>
		<span class="big"><ProviderLogo provider={id} size={22} /></span>
		<div class="name">
			<h3>{row.name}</h3>
			<small>
				{subtitle}
				{#if summary?.source === 'plugin'}
					<span class="plugin"><IconPlug />{m.stg_pv_plugin()}</span>
				{/if}
				{#if row.name !== id}<code>{id}</code>{/if}
			</small>
		</div>
		<span class="status {badge.tone}" role="status"><i aria-hidden="true"></i>{badge.text}</span>
		<Switch
			checked={row.enabled}
			disabled={!modelSettingsStore.draftConfig}
			ariaLabel={m.providers_tab_enable_provider_aria({ name: row.name })}
			onChange={toggle}
		/>
	</header>

	{#if panel}{@render panel()}{/if}

	{#if !row.enabled}
		<p class="note">{m.stg_pv_off_note({ name: row.name })}</p>
	{:else if status === 'reauth_required' && !connecting}
		<div class="banner" role="alert">
			<span><strong>{m.stg_pv_banner_title({ name: row.name })}</strong><small>{m.stg_pv_banner_text()}</small></span>
			{#if canConnect}
				<button type="button" class="ui-button ui-button-primary" onclick={() => onConnect(id)}>{m.stg_pv_sign_again()}</button>
			{/if}
		</div>
	{:else if !isServer && !row.freeOnly && status === 'unavailable'}
		<p class="note">{m.providers_auth_unavailable_hint()}</p>
	{:else if !isServer && !row.freeOnly && status === 'unverified' && accounts.length > 0}
		<p class="note">{m.stg_pv_unverified_hint()}</p>
	{/if}

	{#if quota.length > 0}
		<div class="quota">
			<small>{m.stg_pv_quota()}</small>
			{#each quota as limit (limit.key)}
				<div class="limit">
					<span class="label">{limit.label}{limit.account ? ` · ${limit.account}` : ''}</span>
					<Meter value={limit.percent / 100} stretch tone={limit.tone === 'ok' ? 'brand' : limit.tone === 'warn' ? 'warn' : 'danger'} />
					<em>{m.stg_pv_quota_left({ percent: limit.percent })}</em>
					<span class="reset">{formatResetCountdown(limit.resetsAt)}</span>
				</div>
			{/each}
		</div>
	{/if}

	{#if isServer && custom}
		{@const server = custom}
		<div class="server">
			<span class="icon"><IconServer /></span>
			<span class="copy">
				<strong>{server.baseUrl}</strong>
				<small>
					{server.api ?? 'openai-completions'} ·
					{server.hasApiKey || server.apiKey ? m.stg_pv_server_with_key() : m.stg_pv_server_no_key()}
				</small>
			</span>
			<button type="button" class="ui-button ui-button-ghost" onclick={onEditServer}>{m.stg_pv_server_change()}</button>
			<button type="button" class="ui-button ui-button-ghost" aria-haspopup="dialog" onclick={(e) => { removeAnchor = e.currentTarget; removing = true; }}>
				{m.stg_pv_server_remove()}
			</button>
		</div>
	{:else if row.freeOnly}
		{@const only = row.freeOnly}
		<div class="server">
			<span class="icon"><IconGift /></span>
			<span class="copy">
				<strong>{m.stg_pv_free_only_text()}</strong>
				<small>{localized(only.limits)}</small>
			</span>
			<button type="button" class="ui-button ui-button-ghost" aria-haspopup="dialog" onclick={(e) => { removeAnchor = e.currentTarget; removing = true; }}>
				{m.stg_pv_free_remove()}
			</button>
		</div>
	{:else}
		<ProviderAccounts
			providerId={id}
			name={row.name}
			{accounts}
			{status}
			usedRoles={users.primary}
			{canConnect}
			{onConnect}
		/>
	{/if}

	{#if usersText}
		<p class="used">
			<span>{m.stg_pv_used_by()}</span>
			<b>{usersText}</b>
			<button type="button" class="ui-button ui-button-ghost" onclick={rolesPage}>{m.stg_pv_open_roles()}</button>
		</p>
	{/if}

	{#if freeEntry && !row.freeOnly && freeEntry.connection !== 'notConnected'}
		{@const choice = freeEntry}
		<div class="free">
			<label>
				<input
					type="checkbox"
					class="ui-checkbox"
					checked={usedForFree(freeModelsStore.view, choice)}
					onchange={(e) => setFreeUse(e.currentTarget.checked)}
				/>
				<span>
					{m.stg_pv_free_use()}
					<small>{requiresFreeAccount(choice) ? `${m.stg_pv_free_billing()} ` : ''}{localized(choice.requirement)}</small>
				</span>
			</label>
			<button type="button" class="ui-button ui-button-ghost" onclick={() => settingsStore.openSection('free')}>{m.stg_pv_free_open()}</button>
		</div>
	{/if}

	{#if models.length > 0}
		{#key id}
			<ProviderModels providerId={id} {models} {roles} />
		{/key}
	{:else if !row.freeOnly && !isServer}
		<button
			type="button"
			class="ui-button ui-button-secondary"
			disabled={modelSettingsStore.isRefreshingCatalog}
			onclick={() => void modelSettingsStore.refreshCatalog(id)}
		>
			{modelSettingsStore.isRefreshingCatalog ? m.providers_tab_updating_models() : m.stg_pv_models_refresh()}
		</button>
	{/if}
</div>

<AnchoredConfirm
	open={removing}
	anchor={removeAnchor}
	tone="danger"
	title={row.freeOnly ? m.stg_pv_free_remove_title({ name: row.name }) : m.stg_pv_server_remove_title({ name: row.name })}
	body={row.freeOnly ? m.stg_pv_free_remove_body() : m.stg_pv_server_remove_body()}
	confirmLabel={m.stg_pv_server_remove()}
	onConfirm={row.freeOnly ? removeFree : removeServer}
	onCancel={() => (removing = false)}
/>

<style>
	.detail { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
	header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
	.big { display: grid; place-items: center; width: 38px; height: 38px; border-radius: var(--radius-md); background: var(--bg-sunken); }
	.name { flex: 1; min-width: 0; }
	h3 { margin: 0; font-size: var(--text-lg); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-label); }
	.name small { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	code { color: var(--ink-faint); font-family: var(--font-mono); font-size: var(--text-caption); }
	.plugin { display: inline-flex; align-items: center; gap: 4px; }
	.plugin :global(svg) { width: 12px; height: 12px; }
	.status { display: inline-flex; align-items: center; gap: 8px; color: var(--ink-muted); font-size: var(--text-label); white-space: nowrap; }
	.status i { width: 7px; height: 7px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--ink-faint); }
	.status.ok i { background: var(--success); box-shadow: none; }
	.status.warn { color: var(--warn); }
	.status.warn i { background: var(--warn); box-shadow: none; }
	.note { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.banner { display: flex; align-items: center; gap: 13px; padding: 11px 14px; border-radius: var(--radius-lg); background: color-mix(in srgb, var(--warn) 11%, transparent); }
	.banner span { display: flex; flex: 1; flex-direction: column; gap: 2px; }
	.banner strong { font-size: var(--text-body); }
	.quota > small { display: block; margin-bottom: 4px; }
	.limit { display: grid; grid-template-columns: 70px minmax(0, 180px) auto 1fr; gap: 10px; align-items: center; min-height: 25px; font-size: var(--text-label); }
	.limit .label { overflow: hidden; color: var(--ink-muted); text-overflow: ellipsis; white-space: nowrap; }
	em { font-style: normal; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.reset { color: var(--ink-muted); font-size: var(--text-caption); }
	.server { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
	.server .icon { display: inline-flex; color: var(--ink-muted); --icon-size: 16px; }
	.copy { display: flex; flex: 1; flex-direction: column; min-width: 160px; }
	.copy strong { overflow-wrap: anywhere; font-size: var(--text-body); font-weight: 500; }
	.used { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0; font-size: var(--text-body); }
	.used span { color: var(--ink-muted); }
	.used b { font-weight: 500; }
	.free { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
	.free label { display: flex; flex: 1; align-items: flex-start; gap: 10px; font-size: var(--text-label); cursor: pointer; }
	.free label span { display: flex; flex-direction: column; gap: 2px; }
</style>
