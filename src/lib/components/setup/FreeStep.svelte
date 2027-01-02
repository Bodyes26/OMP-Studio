<!--
  FreeStep.svelte — passo «Modelli gratuiti» (FREE-031).

  Un passo facoltativo subito dopo i ruoli: lo switch accende lo stesso stato che
  vive in Impostazioni → Modelli → Gratuiti (`freeModelsStore`), quindi non
  esiste una seconda verità. Da qui si collegano i provider consigliati dal
  catalogo con la stessa lista delle Impostazioni (`FreeProvidersList`).

  Il passo non blocca mai: «Continua» resta attivo anche senza pool, perche' la
  prima scoperta puo' durare e chi non vuole modelli gratuiti deve poter
  proseguire semplicemente lasciando lo switch spento.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconExternalLink, IconRefresh } from '#lib/icons.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import FreeProvidersList from '../freeModels/FreeProvidersList.svelte';

	let { onConnectedChange }: {
		/** Gli id collegati risalgono al guscio, che li usa nel riepilogo e nei ruoli. */
		onConnectedChange?: (ids: string[]) => void;
	} = $props();

	/** Stato locale dello switch: resta acceso mentre il salvataggio e' in corso. */
	let enabled = $state(freeModelsStore.view?.settings.enabled ?? false);
	let enableError = $state<string | null>(null);

	const view = $derived(freeModelsStore.view);
	const settings = $derived(view?.settings ?? null);
	const loading = $derived(freeModelsStore.loading && view === null);
	const poolCount = $derived(view?.pool.length ?? 0);
	const refreshing = $derived(view?.refreshing === true);
	const hasConflict = $derived((view?.conflict?.length ?? 0) > 0);

	const poolLabel = $derived(
		poolCount === 0
			? m.setup2_free_pool_none()
			: poolCount === 1
				? m.setup2_free_pool_one()
				: m.setup2_free_pool_many({ count: String(poolCount) })
	);

	onMount(() => {
		void freeModelsStore.load();
	});

	// La vista del backend e' la verita' salvata: appena arriva, lo switch la segue.
	// Durante un salvataggio non si tocca, altrimenti il clic appena fatto tornerebbe
	// indietro per un istante.
	$effect(() => {
		if (freeModelsStore.busy) return;
		if (!settings) return;
		enabled = settings.enabled;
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
			{:else}
				<FreeProvidersList mode="setup" {onConnectedChange} />
			{/if}

			{#if poolCount === 0 && !refreshing && !loading}
				<p class="su-meta free-note">{m.setup2_free_pool_empty_hint()}</p>
			{/if}
		</section>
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
