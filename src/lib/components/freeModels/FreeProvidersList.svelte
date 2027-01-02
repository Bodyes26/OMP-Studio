<!--
	Provider del catalogo dei modelli gratuiti (FREE-030, FREE-031, FREE-032): la
	stessa lista per le Impostazioni (`settings`) e per il setup (`setup`, solo i
	consigliati). Il login gira dentro la riga, senza finestre sopra la finestra.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { freeModelsStore, localized } from '#lib/freeModels/store.svelte.ts';
	import type { ProviderView } from '#lib/freeModels/types.ts';
	import { IconChevronRight } from '#lib/icons.ts';
	import { setupFlow } from '#lib/stores/setupFlow.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { SetupLoginStore } from '../setup/setupLogin.svelte.ts';
	import { queueFreeAction } from './actions.ts';
	import FreeProviderRow from './FreeProviderRow.svelte';

	let { mode = 'settings', onConnectedChange }: {
		mode?: 'settings' | 'setup';
		/** Solo nel setup: gli id collegati risalgono al guscio. */
		onConnectedChange?: (ids: string[]) => void;
	} = $props();

	const login = new SetupLoginStore();
	let addChoice = $state<boolean | null>(null);
	let enableTarget = $state<{ id: string; label: string } | null>(null);
	let disconnectTarget = $state<ProviderView | null>(null);
	let failure = $state<string | null>(null);

	onMount(() => {
		void (async () => {
			await login.ensureOpen();
			await login.reloadAccounts();
		})();
	});
	onDestroy(() => void login.close());

	// I provider collegati qui contano nel resto del setup, senza perdere quelli
	// del passo Provider (il guscio sostituisce la lista, non la fonde).
	let reported = '';
	$effect(() => {
		if (!onConnectedChange) return;
		const ids = [...new Set([...setupFlow.connectedProviders, ...login.connected])];
		const key = ids.join(',');
		if (key === reported) return;
		reported = key;
		onConnectedChange(ids);
	});

	const providers = $derived(freeModelsStore.view?.providers ?? []);

	function isConnected(provider: ProviderView): boolean {
		const id = provider.omp.builtinId;
		return (
			provider.connection !== 'notConnected' ||
			(!!id && (login.connected.includes(id) ||
				(provider.connectedOmpId !== null && login.connected.includes(provider.connectedOmpId))))
		);
	}

	function sorted(list: ProviderView[]): ProviderView[] {
		return [...list].sort(
			(a, b) => (a.recommended ?? 999) - (b.recommended ?? 999) || a.label.localeCompare(b.label)
		);
	}

	const usable = $derived(sorted(providers.filter((p) => p.status === 'active' || p.status === 'advanced')));
	const mine = $derived(usable.filter((p) => isConnected(p) || (p.disabled && p.modelsFound > 0)));
	const others = $derived(usable.filter((p) => !mine.includes(p)));
	const unusable = $derived(sorted(providers.filter((p) => p.status === 'excluded' || p.status === 'dead')));
	const recommended = $derived(sorted(providers.filter((p) => p.recommended !== undefined)));
	const addOpen = $derived(addChoice ?? mine.length === 0);

	function ompId(provider: ProviderView): string | null {
		return provider.connectedOmpId ?? provider.omp.builtinId ?? provider.omp.custom?.id ?? null;
	}

	function askEnable(provider: ProviderView): void {
		const id = ompId(provider);
		if (id) enableTarget = { id, label: provider.label };
	}

	async function confirmEnable(): Promise<void> {
		const target = enableTarget;
		enableTarget = null;
		if (target) await queueFreeAction(() => freeModelsStore.enableProvider(target.id));
	}

	async function confirmDisconnect(): Promise<void> {
		const target = disconnectTarget;
		disconnectTarget = null;
		if (!target) return;
		failure = null;
		const view = await queueFreeAction(() => freeModelsStore.disconnectProvider(target.id));
		if (!view) {
			failure = m.free_provider_disconnect_failed({ error: freeModelsStore.error ?? m.free_probe_unknown() });
		}
	}
</script>

{#snippet rows(list: ProviderView[])}
	<ul>
		{#each list as provider (provider.id)}
			<FreeProviderRow
				{provider}
				{login}
				connected={isConnected(provider)}
				showStability={mode === 'setup'}
				onEnable={() => askEnable(provider)}
				onDisconnect={() => (disconnectTarget = provider)}
				onInteract={() => (addChoice = true)}
			/>
		{/each}
	</ul>
{/snippet}

{#if failure}<p class="error" role="alert">{failure}</p>{/if}
{#if login.openError}<p class="error" role="alert">{m.setup2_prov_runtime_error({ error: login.openError })}</p>{/if}

{#if mode === 'setup'}
	{#if recommended.length > 0}
		{@render rows(recommended)}
	{:else}
		<p class="empty">{m.setup2_free_no_recommended()}</p>
	{/if}
{:else if providers.length === 0}
	<p class="empty">{m.free_providers_empty()}</p>
{:else}
	{#if mine.length > 0}{@render rows(mine)}{/if}
	{#if others.length > 0}
		{#if mine.length > 0}
			<button type="button" class="fold" aria-expanded={addOpen} onclick={() => (addChoice = !addOpen)}>
				<span class="chevron" class:open={addOpen}><IconChevronRight /></span>
				{m.stg_free_add_provider()}<span class="ui-count">{others.length}</span>
			</button>
		{/if}
		{#if mine.length === 0 || addOpen}{@render rows(others)}{/if}
	{/if}
	{#if unusable.length > 0}
		<details>
			<summary class="fold">{m.stg_free_unusable()}<span class="ui-count">{unusable.length}</span></summary>
			<dl>
				{#each unusable as provider (provider.id)}
					<dt>{provider.label}</dt>
					<dd>{localized(provider.excludedReason) || m.free_provider_no_reason()}</dd>
				{/each}
			</dl>
		</details>
	{/if}
{/if}

<ConfirmDialog
	open={enableTarget !== null}
	title={enableTarget ? m.free_disabled_providers_confirm_title({ provider: enableTarget.label }) : ''}
	message={m.free_disabled_providers_confirm_message()}
	confirmLabel={m.free_disabled_providers_enable()}
	cancelLabel={m.common_cancel()}
	onConfirm={() => void confirmEnable()}
	onCancel={() => (enableTarget = null)}
/>
<ConfirmDialog
	open={disconnectTarget !== null}
	title={disconnectTarget ? m.free_provider_disconnect_title({ provider: disconnectTarget.label }) : ''}
	message={m.free_provider_disconnect_message()}
	confirmLabel={m.free_provider_disconnect()}
	cancelLabel={m.common_cancel()}
	tone="danger"
	onConfirm={() => void confirmDisconnect()}
	onCancel={() => (disconnectTarget = null)}
/>

<style>
	ul { list-style: none; margin: 0; padding: 0; }
	.fold { display: flex; align-items: center; gap: 7px; width: 100%; min-height: 34px; margin-top: 8px; padding: 0; border: 0; background: none; color: var(--ink); font: inherit; font-size: var(--text-label); font-weight: 550; text-align: left; cursor: pointer; }
	.chevron { display: inline-flex; color: var(--ink-faint); transition: rotate var(--dur-fast) var(--ease-out); --icon-size: 14px; }
	.chevron.open { rotate: 90deg; }
	:global(:root[data-animations='false']) .chevron { transition: none; }
	dl { margin: 4px 0 0; font-size: var(--text-caption); line-height: 1.45; }
	dt { font-weight: 550; }
	dd { margin: 0 0 7px; color: var(--ink-muted); }
	.empty { margin: 10px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
	.error { margin: 10px 0 0; color: var(--danger); font-size: var(--text-label); }
</style>
