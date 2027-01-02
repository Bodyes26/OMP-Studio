<!--
	Pagina Provider delle Impostazioni (variante «Due colonne»): elenco a
	sinistra, dettaglio a destra. Tutto si salva subito.
-->
<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		isAuthAccountActive,
		modelSettingsStore,
		OAUTH_PROVIDER_ALIASES
	} from '#lib/stores/modelSettings.svelte.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { mutateSettings, queueFreeAction } from '#lib/components/freeModels/actions.ts';
	import { FEATURED_PROVIDERS } from '#lib/components/setup/setupProviders.ts';
	import { SetupLoginStore } from '#lib/components/setup/setupLogin.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import SettingsPage from '#lib/components/settings/parts/SettingsPage.svelte';
	import { IconGift, IconPlus, IconSearch } from '#lib/icons.ts';
	import ProviderLogo from './ProviderLogo.svelte';
	import AddProvider from './providers/AddProvider.svelte';
	import LoginPanel from './providers/LoginPanel.svelte';
	import ProviderDetail from './providers/ProviderDetail.svelte';
	import ServerForm from './providers/ServerForm.svelte';
	import {
		canonicalId,
		freeEntryFor,
		freeUsagePatch,
		isFreeOnly,
		lowestPercent,
		providerRows,
		quotaRows,
		usedForFree,
		type AddKind,
		type AddOption,
		type ProviderRow
	} from './providers/providerData.ts';
	import type { ProviderView } from '#lib/freeModels/types.ts';

	const login = new SetupLoginStore({ secretsInApp: true });

	/** Collegamento in corso, in «Aggiungi» o nel dettaglio di un provider. */
	interface Connect {
		id: string;
		name: string;
		kind: AddKind;
		free: ProviderView | null;
		/** Gia' in elenco: il pannello sta nel dettaglio e non c'e' la schermata finale. */
		existing: boolean;
	}

	let panel = $state<'none' | 'pick' | 'server' | 'done'>('none');
	let connect = $state<Connect | null>(null);
	let wantFree = $state(true);
	let editServer = $state<string | null>(null);
	let done = $state<{ id: string; name: string; free: boolean } | null>(null);
	let listQuery = $state('');
	let listEl = $state<HTMLDivElement | null>(null);

	const selectedId = $derived(
		modelSettingsStore.selectedProviderId
			? canonicalId(modelSettingsStore.selectedProviderId, OAUTH_PROVIDER_ALIASES)
			: null
	);
	const disabled = $derived(new Set(modelSettingsStore.draftConfig?.disabledProviders ?? []));
	const summaries = $derived(
		// Un server appena rimosso resta un istante nell'elenco nativo.
		modelSettingsStore.providers.filter(
			(p) => !p.isCustom || !!modelSettingsStore.draftCustomProviders[p.id] || !modelSettingsStore.config
		)
	);
	const rows = $derived(
		providerRows(summaries, modelSettingsStore.draftCustomProviders, freeModelsStore.view, disabled, selectedId)
	);
	const selected = $derived(rows.find((row) => row.id === selectedId) ?? rows[0] ?? null);
	const shownRows = $derived.by(() => {
		const q = listQuery.trim().toLowerCase();
		return q ? rows.filter((r) => `${r.name} ${r.id}`.toLowerCase().includes(q)) : rows;
	});
	/** Provider da non riproporre in «Aggiungi»: quelli che hanno gia' qualcosa. */
	const taken = $derived(
		new Set(rows.filter((r) => r.freeOnly || r.summary?.configured || !r.enabled || r.summary?.isCustom).map((r) => r.id))
	);
	const serverNames = $derived(new Set([...taken, ...Object.keys(modelSettingsStore.draftCustomProviders)]));

	$effect(() => {
		if (!modelSettingsStore.selectedProviderId && rows.length > 0) modelSettingsStore.selectProvider(rows[0].id);
	});
	// `/login <provider>` cambia la selezione da fuori: il pannello aperto non c'entra piu'.
	$effect(() => {
		const id = selectedId;
		untrack(() => {
			if (connect?.existing && canonicalId(connect.id, OAUTH_PROVIDER_ALIASES) !== id) closeConnect();
		});
	});

	// Il catalogo non verifica l'accesso: chiediamo a omp un riscontro distinto,
	// una volta all'apertura; le verifiche successive riusano la cache nativa.
	onMount(() => {
		let cancelled = false;
		void (async () => {
			await Promise.all([
				modelSettingsStore.ensureLoaded(),
				modelSettingsStore.loadAccounts(),
				modelSettingsStore.loadProviders(),
				modelSettingsStore.loadLoginProviders(),
				freeModelsStore.load()
			]);
			void quotaStore.refresh(false).catch(() => {});
			const ids = modelSettingsStore.providers.filter((p) => p.configured && p.enabled && !p.isCustom).map((p) => p.id);
			for (const id of ids) {
				if (cancelled) break;
				await modelSettingsStore.checkProviderAuthentication(id).catch(() => {});
			}
		})();
		return () => {
			cancelled = true;
		};
	});
	onDestroy(() => void login.close());

	function summaryText(row: ProviderRow): string {
		if (!row.enabled) return m.stg_pv_sub_unused();
		const status = row.summary?.authentication.status;
		if (status === 'reauth_required') return m.stg_pv_sub_expired();
		if (row.freeOnly) return m.stg_pv_sub_free_only();
		const custom = modelSettingsStore.draftCustomProviders[row.id];
		if (custom) {
			return /\/\/(localhost|127\.0\.0\.1)\b/.test(custom.baseUrl) ? m.stg_pv_sub_local() : custom.baseUrl;
		}
		const accounts = modelSettingsStore.authAccounts.filter(
			(a) => isAuthAccountActive(a) && canonicalId(a.provider, OAUTH_PROVIDER_ALIASES) === row.id
		);
		if (accounts.length > 1) return m.stg_pv_sub_accounts({ count: accounts.length });
		const [account] = accounts;
		if (account) {
			return account.plan || account.email || (account.credentialType === 'oauth' ? account.accountId : null) || m.stg_pv_key_saved();
		}
		return row.summary?.configured ? m.stg_pv_status_connected() : m.stg_pv_sub_missing();
	}

	function percentOf(row: ProviderRow): number | null {
		if (!row.enabled || row.summary?.authentication.status === 'reauth_required') return null;
		return lowestPercent(quotaRows(quotaStore.reports, row.id));
	}

	function gifted(row: ProviderRow): boolean {
		const entry = freeEntryFor(freeModelsStore.view, row.id);
		return row.enabled && !!entry && !isFreeOnly(entry) && usedForFree(freeModelsStore.view, entry);
	}

	function closeConnect() {
		if (connect && login.states[connect.id] && login.states[connect.id].status !== 'connected') {
			login.cancel(connect.id);
		}
		connect = null;
	}

	function select(id: string) {
		panel = 'none';
		closeConnect();
		modelSettingsStore.selectProvider(id);
	}

	function openPicker() {
		closeConnect();
		done = null;
		panel = 'pick';
	}

	/** Un flusso di `omp login` parte subito; i provider solo gratuiti aspettano la chiave. */
	async function startConnect(next: Connect) {
		closeConnect();
		wantFree = next.free ? next.existing ? usedForFree(freeModelsStore.view, next.free) : true : false;
		connect = next;
		if (next.free && isFreeOnly(next.free)) return;
		await login.start(next.id, null, next.kind !== 'key');
		if (login.states[next.id]?.status === 'connected') await connected(next.id);
	}

	function pick(option: AddOption) {
		panel = 'pick';
		void startConnect({ ...option, existing: false });
	}

	function connectExisting(providerId: string) {
		const name = rows.find((r) => r.id === canonicalId(providerId, OAUTH_PROVIDER_ALIASES))?.name ?? providerId;
		const kind = FEATURED_PROVIDERS.find((d) => d.ids.includes(providerId))?.auth === 'key' ? 'key' : 'account';
		panel = 'none';
		void startConnect({ id: providerId, name, kind, free: freeEntryFor(freeModelsStore.view, providerId), existing: true });
	}

	async function connected(id: string) {
		const flow = connect;
		if (!flow || flow.id !== id) return;
		await Promise.all([modelSettingsStore.loadProviders(), modelSettingsStore.loadAccounts()]);
		await modelSettingsStore.checkProviderAuthentication(id).catch(() => {});
		await modelSettingsStore.refreshCatalog(id);
		await freeModelsStore.load();
		if (flow.free && !isFreeOnly(flow.free)) await applyFreeChoice(id, wantFree);
		finishConnect(flow);
	}

	async function applyFreeChoice(id: string, wanted: boolean) {
		const view = freeModelsStore.view;
		const entry = freeEntryFor(view, id);
		if (!view || !entry || usedForFree(view, entry) === wanted) return;
		await mutateSettings((settings) => freeUsagePatch({ ...view, settings }, entry, wanted));
	}

	async function freeConnect(key: string | null): Promise<boolean> {
		const flow = connect;
		if (!flow?.free) return false;
		const entry = flow.free;
		const view = await queueFreeAction(() => freeModelsStore.connectProvider(entry.id, key));
		if (!view) return false;
		await modelSettingsStore.loadProviders();
		finishConnect(flow);
		return true;
	}

	function finishConnect(flow: Connect) {
		if (connect !== flow) return;
		connect = null;
		modelSettingsStore.selectProvider(canonicalId(flow.id, OAUTH_PROVIDER_ALIASES));
		if (!flow.existing) {
			done = { id: flow.id, name: flow.name, free: !!flow.free && (isFreeOnly(flow.free) || wantFree) };
			panel = 'done';
		}
	}

	function handleListKeydown(e: KeyboardEvent) {
		const items = Array.from(listEl?.querySelectorAll<HTMLButtonElement>('.item') ?? []);
		const index = items.indexOf(document.activeElement as HTMLButtonElement);
		const next =
			e.key === 'ArrowDown' ? index + 1 : e.key === 'ArrowUp' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
		if (next === null || items.length === 0) return;
		e.preventDefault();
		items[Math.min(Math.max(next, 0), items.length - 1)].focus();
	}
</script>

{#snippet loginPanel()}
	{#if connect}
		<LoginPanel
			{login}
			id={connect.id}
			name={connect.name}
			kind={connect.kind}
			free={connect.free}
			bind:wantFree
			onConnected={(id) => void connected(id)}
			onFreeConnect={freeConnect}
			onCancel={closeConnect}
		/>
	{/if}
{/snippet}

<SettingsPage section="providers">
	{#snippet actions()}
		{#if rows.length > 0}
			<button type="button" class="ui-button ui-button-primary" onclick={openPicker}>
				<IconPlus />{m.stg_pv_add()}
			</button>
		{/if}
	{/snippet}

	{#if panel === 'server'}
		{#key editServer}
			<ServerForm
				editId={editServer}
				taken={serverNames}
				onSaved={(id) => { panel = 'none'; modelSettingsStore.selectProvider(id); }}
				onClose={() => (panel = 'none')}
			/>
		{/key}
	{:else if panel === 'pick' && connect && !connect.existing}
		{@render loginPanel()}
	{:else if panel === 'pick'}
		<AddProvider
			{login}
			{taken}
			onPick={pick}
			onServer={() => { editServer = null; panel = 'server'; }}
			onClose={() => (panel = 'none')}
		/>
	{/if}

	{#if panel === 'done' && done}
		<section class="done" aria-live="polite">
			<h3>{m.stg_pv_done_title({ name: done.name })}</h3>
			<p>{m.stg_pv_done_text()}</p>
			<div>
				<button type="button" class="ui-button ui-button-primary" onclick={() => settingsStore.openSection('roles')}>{m.stg_pv_open_roles()}</button>
				{#if done.free}
					<button type="button" class="ui-button ui-button-secondary" onclick={() => settingsStore.openSection('free')}>{m.stg_pv_free_open()}</button>
				{/if}
				<button type="button" class="ui-button ui-button-ghost" onclick={openPicker}>{m.stg_pv_add_another()}</button>
				<button type="button" class="ui-button ui-button-ghost" onclick={() => (panel = 'none')}>{m.common_close()}</button>
			</div>
		</section>
	{:else if rows.length === 0}
		{#if panel === 'none'}
			<div class="empty">
				<h3>{m.stg_pv_empty_title()}</h3>
				<p>{m.stg_pv_empty_text()}</p>
				<AddProvider
					{login}
					{taken}
					closable={false}
					onPick={pick}
					onServer={() => { editServer = null; panel = 'server'; }}
					onClose={() => {}}
				/>
			</div>
		{/if}
	{:else}
		<div class="columns">
			<div class="side">
				<label class="search">
					<IconSearch />
					<input
						type="text"
						bind:value={listQuery}
						aria-label={m.stg_pv_search_list()}
						placeholder={m.stg_pv_search_list()}
						onkeydown={(e) => {
							if (e.key === 'Escape' && listQuery) {
								e.stopPropagation();
								listQuery = '';
							}
						}}
					/>
				</label>
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<div role="group" aria-label={m.stg_pv_list_label()} bind:this={listEl} onkeydown={handleListKeydown}>
					{#each shownRows as row (row.id)}
						{@const percent = percentOf(row)}
						<button
							type="button"
							class="item"
							class:off={!row.enabled}
							aria-pressed={row.id === selected?.id}
							onclick={() => select(row.id)}
						>
							<ProviderLogo provider={row.id} size={20} />
							<span class="copy">
								<strong>{row.name}</strong>
								<small class:warn={row.enabled && row.summary?.authentication.status === 'reauth_required'}>
									{summaryText(row)}
									{#if gifted(row)}<span class="gift" title={m.stg_pv_gift_title()}><IconGift /></span>{/if}
								</small>
							</span>
							{#if percent !== null}<em title={m.stg_pv_quota_left_title()}>{percent}%</em>{/if}
						</button>
					{/each}
				</div>
			</div>
			{#if selected}
				<ProviderDetail
					row={selected}
					subtitle={summaryText(selected)}
					connecting={connect?.existing ?? false}
					onConnect={connectExisting}
					onEditServer={() => { editServer = selected.id; panel = 'server'; }}
					panel={connect?.existing && canonicalId(connect.id, OAUTH_PROVIDER_ALIASES) === selected.id ? loginPanel : undefined}
				/>
			{/if}
		</div>
	{/if}
</SettingsPage>

<style>
	.columns { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 26px; }
	.side { padding-right: 14px; border-right: 1px solid var(--line); }
	.search { display: flex; align-items: center; gap: 7px; height: 30px; margin-bottom: 8px; padding: 0 9px; border: 1px solid var(--line); border-radius: var(--radius-md); color: var(--ink-faint); }
	.search:focus-within { border-color: var(--brand); }
	.search :global(svg) { width: 13px; height: 13px; }
	.search input { flex: 1; min-width: 0; border: 0; outline: 0; background: none; color: var(--ink); font: inherit; font-size: var(--text-label); }
	.item { display: flex; width: 100%; align-items: center; gap: 11px; min-height: 40px; padding: 7px 9px; border: 0; border-radius: var(--radius-md); background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	.item:hover { background: var(--bg-hover); }
	.item[aria-pressed='true'] { background: var(--bg-active); }
	.item:focus-visible { outline: none; box-shadow: var(--focus-halo); }
	.item.off > :global(*) { opacity: 0.5; }
	.copy { display: flex; flex: 1; flex-direction: column; min-width: 0; }
	.copy strong, .copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.copy strong { font-size: var(--text-body); font-weight: 550; }
	.copy small { color: var(--ink-muted); font-size: var(--text-caption); }
	.copy small.warn { color: var(--warn); }
	.gift { display: inline-flex; margin-left: 6px; color: var(--brand-ink); vertical-align: -2px; }
	.gift :global(svg) { width: 11px; height: 11px; }
	em { color: var(--ink-muted); font-size: var(--text-caption); font-style: normal; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.done { padding: 16px 18px; border-radius: var(--radius-lg); background: var(--bg-sunken); }
	.done h3, .empty h3 { margin: 0; font-size: var(--text-md); font-weight: 600; }
	.done p, .empty p { margin: 6px 0 12px; color: var(--ink-muted); font-size: var(--text-label); }
	.done div { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
