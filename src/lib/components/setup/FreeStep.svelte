<!--
  FreeStep.svelte — passo «Modelli gratuiti» (FREE-031).

  Un passo facoltativo subito dopo i ruoli: lo switch accende lo stesso stato che
  vive in Impostazioni → Modelli → Gratuiti (`freeModelsStore`), quindi non
  esiste una seconda verità. Da qui si collegano i provider consigliati dal
  catalogo con i due meccanismi che il setup usa già: il login RPC del passo
  Provider per i provider integrati in omp (con il terminale come ripiego) e la
  chiave API per i provider personalizzati in `models.yml`.

  Il passo non blocca mai: «Continua» resta attivo anche senza pool, perche' la
  prima scoperta puo' durare e chi non vuole modelli gratuiti deve poter
  proseguire semplicemente lasciando lo switch spento.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconExternalLink, IconRefresh } from '#lib/icons.ts';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { setupFlow } from '#lib/stores/setupFlow.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { freeModelsStore, localized } from '#lib/freeModels/store.svelte.ts';
	import type { ProviderView, Stability } from '#lib/freeModels/types.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import KeyLoginTerminal from './KeyLoginTerminal.svelte';
	import { MIN_CODE_LENGTH, SetupLoginStore, copyToClipboard } from './setupLogin.svelte.ts';
	import { FEATURED_PROVIDERS, type SetupAuthKind } from './setupProviders.ts';

	let { onConnectedChange }: {
		/** Gli id collegati risalgono al guscio, che li usa nel riepilogo e nei ruoli. */
		onConnectedChange?: (ids: string[]) => void;
	} = $props();

	const login = new SetupLoginStore();

	/** Stato locale dello switch: resta acceso mentre il salvataggio e' in corso. */
	let enabled = $state(freeModelsStore.view?.settings.enabled ?? false);
	let enableError = $state<string | null>(null);
	/** Provider personalizzato in collegamento: uno alla volta, il backend e' seriale. */
	let customBusy = $state<string | null>(null);
	let keyDrafts = $state<Record<string, string>>({});
	let codeDrafts = $state<Record<string, string>>({});
	let customErrors = $state<Record<string, string>>({});
	let copiedFor = $state<string | null>(null);
	let copyTimer: ReturnType<typeof setTimeout> | null = null;

	const view = $derived(freeModelsStore.view);
	const settings = $derived(view?.settings ?? null);
	const loading = $derived(freeModelsStore.loading && view === null);
	const poolCount = $derived(view?.pool.length ?? 0);
	const refreshing = $derived(view?.refreshing === true);
	const hasConflict = $derived((view?.conflict?.length ?? 0) > 0);

	/** I consigliati arrivano con una posizione esplicita; il resto e' ordine di catalogo. */
	const recommended = $derived(
		[...(view?.providers ?? [])]
			.filter((provider) => provider.recommended != null)
			.sort((a, b) => (a.recommended ?? 0) - (b.recommended ?? 0))
	);

	const available = $derived(new Set(login.providers.map((provider) => provider.id)));
	const providersReady = $derived(login.providers.length > 0);

	/**
	 * Come si collega un id noto (SET-040): quelli a chiave o locali vanno subito
	 * nel terminale, come fa il passo Provider. Un id fuori elenco non ha una
	 * classificazione statica e passa dall'RPC, che scivola nel terminale se omp
	 * chiede input nascosti.
	 */
	const AUTH_BY_ID = new Map<string, SetupAuthKind>();
	for (const def of FEATURED_PROVIDERS) {
		for (const id of def.ids) AUTH_BY_ID.set(id, def.auth);
	}

	const poolLabel = $derived(
		poolCount === 0
			? m.setup2_free_pool_none()
			: poolCount === 1
				? m.setup2_free_pool_one()
				: m.setup2_free_pool_many({ count: String(poolCount) })
	);

	/** Le quattro stabilita' del catalogo, in parole. */
	const STABILITY: Record<Stability, () => string> = {
		permanent: () => m.setup2_free_stability_permanent(),
		rotating: () => m.setup2_free_stability_rotating(),
		quota: () => m.setup2_free_stability_quota(),
		trial: () => m.setup2_free_stability_trial()
	};

	onMount(() => {
		// Le due letture sono indipendenti: una non deve aspettare l'altra.
		void freeModelsStore.load();
		// Lo stesso meccanismo del passo Provider: un client RPC senza sessione
		// per `get_login_providers` e `login`, con il terminale come ripiego.
		void (async () => {
			await login.ensureOpen();
			await login.reloadAccounts();
		})();
	});

	onDestroy(() => {
		if (copyTimer) clearTimeout(copyTimer);
		void login.close();
	});

	// La vista del backend e' la verita' salvata: appena arriva, lo switch la segue.
	// Durante un salvataggio non si tocca, altrimenti il clic appena fatto tornerebbe
	// indietro per un istante.
	$effect(() => {
		if (freeModelsStore.busy) return;
		if (!settings) return;
		enabled = settings.enabled;
	});

	// I provider collegati qui contano nel resto del setup, senza perdere quelli
	// gia' collegati nel passo Provider (il guscio sostituisce la lista, non la fonde).
	let lastConnectedKey = '';
	$effect(() => {
		const ids = [...new Set([...setupFlow.connectedProviders, ...login.connected])];
		const key = ids.join(',');
		if (key === lastConnectedKey) return;
		lastConnectedKey = key;
		onConnectedChange?.(ids);
	});

	async function toggle(next: boolean) {
		const before = enabled;
		enabled = next;
		enableError = null;
		const result = await freeModelsStore.setEnabled(next);
		if (result) return;
		// `setSettings` aggiorna la vista in modo ottimistico: dopo un errore la
		// sola vista non e' piu' la verita' salvata, quindi si rilegge il backend
		// invece di lasciare lo switch acceso su un ruolo che non e' stato scritto.
		enableError = freeModelsStore.error;
		await freeModelsStore.load();
		enabled = freeModelsStore.error ? before : freeModelsStore.view?.settings.enabled ?? before;
	}

	function builtinState(provider: ProviderView) {
		const id = provider.omp.builtinId;
		return id ? login.stateOf(id) : null;
	}

	function builtinConnected(provider: ProviderView): boolean {
		const id = provider.omp.builtinId;
		if (!id) return false;
		return (
			provider.connection === 'builtin' ||
			login.connected.includes(id) ||
			(provider.connectedOmpId !== null && login.connected.includes(provider.connectedOmpId))
		);
	}

	function customConnected(provider: ProviderView): boolean {
		return provider.connection === 'custom' || provider.connection === 'anonymous';
	}

	function isConnected(provider: ProviderView): boolean {
		return provider.omp.builtinId ? builtinConnected(provider) : customConnected(provider);
	}

	/** Etichetta dello stato gia' raggiunto; null quando c'e' ancora da collegare. */
	function connectionLabel(provider: ProviderView): string | null {
		const id = provider.omp.builtinId;
		if (id) {
			if (!builtinConnected(provider)) return null;
			const account = login.accountFor(id);
			return account?.email ?? account?.plan ?? m.setup2_free_connected();
		}
		if (provider.connection === 'anonymous') return m.setup2_free_ready();
		if (provider.connection === 'custom') return m.setup2_free_connected();
		return null;
	}

	function isLive(provider: ProviderView): boolean {
		const state = builtinState(provider);
		return state !== null && state.status !== 'idle' && state.status !== 'connected';
	}

	function excluded(provider: ProviderView): boolean {
		return provider.status === 'excluded' || provider.status === 'dead';
	}

	function startBuiltin(provider: ProviderView) {
		const id = provider.omp.builtinId;
		if (!id) return;
		const auth = AUTH_BY_ID.get(id);
		void login.start(id, auth === 'key' || auth === 'local' ? 'terminal' : null);
	}

	function submitCode(provider: ProviderView) {
		const id = provider.omp.builtinId;
		if (!id) return;
		const code = (codeDrafts[id] ?? '').trim();
		if (code.length < MIN_CODE_LENGTH) return;
		void login.submitCode(id, code);
		codeDrafts = { ...codeDrafts, [id]: '' };
	}

	async function enableProvider(provider: ProviderView) {
		const id = provider.omp.builtinId;
		if (!id) return;
		await freeModelsStore.enableProvider(id);
	}

	async function connectCustom(provider: ProviderView) {
		const template = provider.omp.custom;
		if (!template || customBusy) return;
		const key = template.auth === 'apiKey' ? (keyDrafts[provider.id] ?? '').trim() : null;
		if (template.auth === 'apiKey' && !key) return;
		customBusy = provider.id;
		customErrors = { ...customErrors, [provider.id]: '' };
		try {
			const result = await freeModelsStore.connectProvider(provider.id, key);
			if (result) {
				keyDrafts = { ...keyDrafts, [provider.id]: '' };
			} else {
				customErrors = {
					...customErrors,
					[provider.id]: freeModelsStore.error ?? ''
				};
			}
		} finally {
			customBusy = null;
		}
	}

	async function copyCode(provider: ProviderView) {
		const id = provider.omp.builtinId;
		const code = id ? login.stateOf(id).deviceCode : null;
		if (!id || !code) return;
		if (!(await copyToClipboard(code))) return;
		copiedFor = provider.id;
		if (copyTimer) clearTimeout(copyTimer);
		copyTimer = setTimeout(() => (copiedFor = null), 1400);
	}

	function openFreeSettings() {
		// Stessa sezione delle Impostazioni: una sola superficie per gli altri
		// provider e per i dettagli, niente seconda schermata nel setup.
		modelSettingsStore.openModal('free');
	}
</script>

<div class="free-step">
	<h3 class="free-title">{m.setup2_free_title()}</h3>

	<div class="free-toggle">
		<div class="free-toggle-text">
			<span id="free-switch-title" class="free-switch-title">{m.setup2_free_switch()}</span>
			<p id="free-switch-hint" class="su-meta free-toggle-hint">{m.setup2_free_switch_hint()}</p>
		</div>
		<Switch
			bind:checked={enabled}
			disabled={loading || freeModelsStore.loading || freeModelsStore.busy || !settings}
			ariaLabelledBy="free-switch-title"
			ariaDescribedBy="free-switch-hint"
			onChange={(next) => void toggle(next)}
		/>
	</div>

	<p class="su-body free-lead">{m.setup2_free_lead()}</p>

	{#if enableError}
		<p class="free-error" role="alert">{m.setup2_free_save_failed({ error: enableError ?? '' })}</p>
	{/if}

	{#if !view && freeModelsStore.error}
		<div class="free-error" role="alert">
			<span>{m.setup2_free_load_failed({ error: freeModelsStore.error ?? '' })}</span>
			<button type="button" class="free-link" onclick={() => void freeModelsStore.load()}>
				{m.setup2_prov_retry()}
			</button>
		</div>
	{/if}

	{#if enabled}
		<section class="free-pool" aria-busy={loading}>
			<div class="free-pool-head">
				<span class="su-caption free-group">{m.setup2_free_providers()}</span>
				<span class="su-meta free-status" aria-live="polite">
					{#if refreshing}
						<span class="free-spin" aria-hidden="true"><IconRefresh /></span>
						{m.setup2_free_refreshing()}
					{:else}
						<span class="free-dot" class:is-empty={poolCount === 0} aria-hidden="true"></span>
						{poolLabel}
					{/if}
				</span>
			</div>

			{#if hasConflict}
				<div class="free-conflict" role="alert">
					<span class="free-conflict-dot" aria-hidden="true"></span>
					<span>{m.setup2_free_conflict()}</span>
				</div>
			{/if}

			{#if loading}
				<p class="su-meta free-note">{m.setup2_free_checking()}</p>
			{:else if recommended.length === 0}
				<p class="su-meta free-note">{m.setup2_free_no_recommended()}</p>
			{:else}
				<ul class="free-list">
					{#each recommended as provider (provider.id)}
						{@const ompId = provider.omp.builtinId ?? null}
						{@const state = builtinState(provider)}
						{@const live = isLive(provider)}
						{@const connected = isConnected(provider)}
						{@const label = connectionLabel(provider)}
						{@const template = provider.omp.custom ?? null}
						<li class="free-row" class:is-live={live}>
							<div class="free-row-main">
								<ProviderLogo provider={ompId ?? provider.id} size={18} />
								<div class="free-row-text">
									<div class="free-row-title">
										<span class="free-name">{provider.label}</span>
										<span class="su-pill free-stability">{STABILITY[provider.stability]()}</span>
									</div>
									<p class="su-meta free-requirement">{localized(provider.requirement)}</p>
								</div>

								<div class="free-action">
									{#if excluded(provider)}
										<span class="su-meta free-note">
											{provider.excludedReason
												? localized(provider.excludedReason)
												: m.setup2_free_unavailable()}
										</span>
									{:else if provider.disabled && ompId}
										<span class="su-meta free-warn">{m.setup2_free_disabled()}</span>
										<button
											type="button"
											class="ui-button ui-button-secondary ui-button-sm"
											disabled={freeModelsStore.busy}
											onclick={() => void enableProvider(provider)}
										>
											{m.setup2_free_enable()}
										</button>
									{:else if connected}
										<span class="free-connected">
											<StatusMark status="completed" />
											<span class="su-meta">{label}</span>
										</span>
									{:else if ompId}
										{#if !providersReady && login.providersLoading}
											<span class="su-meta free-note">{m.setup2_free_checking()}</span>
										{:else if providersReady && !available.has(ompId)}
											<span class="su-meta free-note">{m.setup2_free_unavailable()}</span>
										{:else if live}
											<span class="su-meta free-note">
												{state?.status === 'linking'
													? m.setup2_prov_linking()
													: m.setup2_prov_waiting()}
											</span>
										{:else}
											<button
												type="button"
												class="ui-button ui-button-secondary ui-button-sm"
												onclick={() => startBuiltin(provider)}
											>
												{m.setup2_free_connect()}
											</button>
										{/if}
									{:else if template?.auth === 'none'}
										<button
											type="button"
											class="ui-button ui-button-secondary ui-button-sm"
											disabled={freeModelsStore.busy}
											onclick={() => void connectCustom(provider)}
										>
											{customBusy === provider.id
												? m.setup2_free_connecting()
												: m.setup2_free_connect()}
										</button>
									{:else if template?.auth === 'apiKey'}
										<span class="su-meta free-note">{m.setup2_free_not_connected()}</span>
									{:else if !template}
										<span class="su-meta free-note">{m.setup2_free_unavailable()}</span>
									{/if}
								</div>
							</div>

							<!-- Provider personalizzato a chiave: la chiave la scrive il backend
							     in models.yml, mai in un file suo. -->
							{#if template?.auth === 'apiKey' && !connected && !excluded(provider) && !provider.disabled}
								<form
									class="free-key"
									onsubmit={(event) => {
										event.preventDefault();
										void connectCustom(provider);
									}}
								>
									<label class="free-key-label" for={`free-key-${provider.id}`}>
										{m.setup2_free_api_key()}
									</label>
									<input
										id={`free-key-${provider.id}`}
										class="ui-input free-key-input"
										type="password"
										autocomplete="off"
										spellcheck="false"
										placeholder={m.setup2_free_api_key_placeholder()}
										bind:value={keyDrafts[provider.id]}
									/>
									<button
										type="submit"
										class="ui-button ui-button-secondary ui-button-sm"
										disabled={freeModelsStore.busy || !(keyDrafts[provider.id] ?? '').trim()}
									>
										{customBusy === provider.id
											? m.setup2_free_connecting()
											: m.setup2_free_connect()}
									</button>
									{#if provider.keysUrl}
										<button
											type="button"
											class="free-link"
											onclick={() => void openExternalUrl(provider.keysUrl)}
										>
											{m.setup2_free_get_key()}
											<span class="free-link-icon" aria-hidden="true"><IconExternalLink /></span>
										</button>
									{/if}
								</form>
							{/if}

							{#if customErrors[provider.id]}
								<p class="free-error" role="alert">
									{m.setup2_free_connect_failed({
										error: customErrors[provider.id] || m.setup2_prov_error()
									})}
								</p>
							{/if}

							{#if ompId && state && live}
								<div class="free-flow">
									{#if state.status === 'terminal'}
										<KeyLoginTerminal
											providerId={ompId}
											providerName={provider.label}
											onDone={() => void login.finishTerminal(ompId)}
										/>
									{:else if state.status === 'error' || state.status === 'cancelled'}
										<div class="free-line">
											<StatusMark status={state.status === 'error' ? 'failed' : 'pending'} />
											<span class="su-meta">
												{state.status === 'error'
													? m.setup2_prov_error()
													: m.setup2_prov_cancelled()}
											</span>
											<button
												type="button"
												class="ui-button ui-button-secondary ui-button-sm"
												onclick={() => startBuiltin(provider)}
											>
												{m.setup2_prov_retry()}
											</button>
										</div>
										{#if state.status === 'error' && state.error}
											<p class="free-error">{state.error}</p>
										{/if}
									{:else if state.status === 'confirm'}
										<p class="su-trace free-flow-text">{state.riskMessage ?? m.setup2_prov_risk_title()}</p>
										<div class="free-line">
											<button
												type="button"
												class="ui-button ui-button-primary ui-button-sm"
												onclick={() => void login.acceptRisk(ompId)}
											>
												{m.setup2_prov_risk_accept()}
											</button>
											<button type="button" class="free-link" onclick={() => login.cancel(ompId)}>
												{m.setup2_prov_cancel()}
											</button>
										</div>
									{:else}
										<div class="free-line">
											<StatusMark status="running" />
											<span class="su-meta">
												{state.status === 'linking' ? m.setup2_prov_linking() : m.setup2_prov_waiting()}
											</span>
											{#if state.url}
												<button type="button" class="free-link" onclick={() => void login.reopen(ompId)}>
													{m.setup2_prov_reopen()}
												</button>
											{/if}
											<button type="button" class="free-link" onclick={() => login.cancel(ompId)}>
												{m.setup2_prov_cancel()}
											</button>
										</div>

										{#if state.deviceCode}
											<div class="free-line">
												<span class="su-meta">{m.setup2_prov_device_code()}</span>
												<code class="free-code">{state.deviceCode}</code>
												<button type="button" class="free-link" onclick={() => void copyCode(provider)}>
													{copiedFor === provider.id ? m.setup2_prov_copied() : m.setup2_prov_copy()}
												</button>
											</div>
										{/if}

										{#if state.promptTitle}
											<form
												class="free-code-form"
												onsubmit={(event) => {
													event.preventDefault();
													submitCode(provider);
												}}
											>
												<input
													class="ui-input free-code-input"
													autocomplete="off"
													spellcheck="false"
													placeholder={state.promptPlaceholder ?? m.setup2_prov_paste_code()}
													aria-label={state.promptPlaceholder ?? m.setup2_prov_paste_code()}
													bind:value={codeDrafts[ompId]}
												/>
												<button
													type="submit"
													class="ui-button ui-button-primary ui-button-sm"
													disabled={(codeDrafts[ompId] ?? '').trim().length < MIN_CODE_LENGTH}
												>
													{m.setup2_prov_confirm()}
												</button>
											</form>
										{/if}
									{/if}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}

			{#if poolCount === 0 && !refreshing && !loading}
				<p class="su-meta free-note">{m.setup2_free_pool_empty_hint()}</p>
			{/if}
		</section>
	{/if}

	{#if login.openError}
		<p class="free-error" role="alert">{m.setup2_prov_runtime_error({ error: login.openError ?? '' })}</p>
	{/if}

	<button type="button" class="free-link free-settings" onclick={openFreeSettings}>
		{m.setup2_free_settings_link()}
		<span class="free-link-icon" aria-hidden="true"><IconExternalLink /></span>
	</button>
</div>

<style>
	.free-step {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.free-title {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 550;
		line-height: 1.3;
		color: var(--ink);
	}

	.free-toggle {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		padding: 12px 14px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: color-mix(in oklab, var(--bg-base) 45%, transparent);
	}

	.free-toggle-text {
		min-width: 0;
		flex: 1;
	}

	.free-switch-title {
		display: block;
		font-size: var(--text-md);
		font-weight: 550;
		line-height: 1.3;
		color: var(--ink);
	}

	.free-toggle-hint {
		margin: 3px 0 0;
		color: var(--ink-faint);
	}

	.free-lead {
		margin: 0;
		color: var(--ink-muted);
	}

	.free-pool {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.free-pool-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.free-group {
		color: var(--ink-faint);
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.free-status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--ink-muted);
	}

	.free-dot {
		width: 7px;
		height: 7px;
		flex: none;
		border-radius: var(--radius-full);
		background: var(--success);
	}

	.free-dot.is-empty {
		background: var(--ink-faint);
	}

	.free-spin {
		display: inline-flex;
		animation: free-spin 900ms linear infinite;
	}

	@keyframes free-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.free-list {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		overflow: hidden;
	}

	.free-row {
		padding: 9px 12px;
		border-bottom: 1px solid var(--line);
	}

	.free-row:last-child {
		border-bottom: 0;
	}

	.free-row.is-live {
		background: var(--bg-hover);
	}

	.free-row-main {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.free-row-text {
		min-width: 0;
		flex: 1;
	}

	.free-row-title {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.free-name {
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.free-stability {
		flex: none;
	}

	.free-requirement {
		margin: 2px 0 0;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.free-action {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: none;
	}

	.free-connected {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 220px;
		color: var(--ink-muted);
	}

	.free-connected :global(.su-meta) {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.free-warn {
		color: var(--warn);
	}

	.free-note {
		color: var(--ink-faint);
	}

	.free-error {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 6px 0 0;
		font-size: var(--text-trace);
		color: var(--danger);
		overflow-wrap: anywhere;
	}

	.free-conflict {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 10px;
		border: 1px solid color-mix(in oklab, var(--warn) 35%, var(--line));
		border-radius: var(--radius-md);
		font-size: var(--text-trace);
		color: var(--ink-muted);
	}

	.free-conflict-dot {
		width: 8px;
		height: 8px;
		flex: none;
		border-radius: var(--radius-full);
		background: var(--warn);
	}

	.free-key {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 8px 0 0 28px;
		flex-wrap: wrap;
	}

	.free-key-label {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.free-key-input {
		min-width: 180px;
		flex: 1;
		font-family: var(--font-mono);
		font-size: var(--text-label);
	}

	.free-flow {
		margin: 8px 0 0 28px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.free-line {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.free-flow-text {
		margin: 0;
		color: var(--ink-muted);
	}

	.free-code {
		font-family: var(--font-mono);
		font-size: var(--text-label);
		padding: 1px 6px;
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		color: var(--ink);
	}

	.free-code-form {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.free-code-input {
		min-width: 160px;
		flex: 1;
		font-family: var(--font-mono);
		font-size: var(--text-label);
	}

	.free-link {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 0;
		border: 0;
		background: none;
		font-size: var(--text-label);
		color: var(--ink-muted);
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out);
	}

	.free-link:hover {
		color: var(--ink);
	}

	.free-link-icon {
		display: inline-flex;
		--icon-size: 12px;
	}

	.free-settings {
		align-self: flex-start;
	}

	@media (prefers-reduced-motion: reduce) {
		.free-spin {
			animation: none;
		}
	}

	:root[data-animations='false'] .free-spin {
		animation: none;
	}
</style>
