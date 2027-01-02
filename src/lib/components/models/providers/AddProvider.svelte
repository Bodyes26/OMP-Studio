<!-- Scelta del provider da collegare: quelli di omp, quelli solo gratuiti e un server proprio. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import ProviderLogo from '../ProviderLogo.svelte';
	import { FEATURED_PROVIDERS } from '#lib/components/setup/setupProviders.ts';
	import type { SetupLoginStore } from '#lib/components/setup/setupLogin.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { IconClose, IconGift, IconSearch, IconServer } from '#lib/icons.ts';
	import { addOptions, isFreeOnly, type AddKind, type AddOption } from './providerData.ts';

	let {
		login,
		taken,
		closable = true,
		onPick,
		onServer,
		onClose
	}: {
		login: SetupLoginStore;
		/** Provider gia' in elenco: non si ripropongono. */
		taken: ReadonlySet<string>;
		closable?: boolean;
		onPick: (option: AddOption) => void;
		onServer: () => void;
		onClose: () => void;
	} = $props();

	let query = $state('');
	let onlyFree = $state(false);
	let searchEl = $state<HTMLInputElement | null>(null);

	$effect(() => {
		void login.ensureOpen();
	});
	$effect(() => {
		searchEl?.focus({ preventScroll: true });
	});

	const options = $derived(
		addOptions({
			login: login.providers,
			summaries: modelSettingsStore.providers,
			view: freeModelsStore.view,
			taken,
			featured: FEATURED_PROVIDERS,
			query,
			onlyFree
		})
	);
	const serverShown = $derived(
		!onlyFree && (!query.trim() || 'server ollama lm studio'.includes(query.trim().toLowerCase()))
	);

	function kindLabel(kind: AddKind): string | null {
		switch (kind) {
			case 'account':
				return m.stg_pv_kind_account();
			case 'key':
				return m.stg_pv_kind_key();
			case 'anonymous':
				return m.stg_pv_kind_anonymous();
			default:
				return null;
		}
	}
</script>

<section class="add" aria-label={m.stg_pv_pick_title()}>
	<div class="head">
		<h3>{m.stg_pv_pick_title()}</h3>
		<button type="button" class="ui-button ui-button-ghost" aria-pressed={onlyFree} class:on={onlyFree} onclick={() => (onlyFree = !onlyFree)}>
			<IconGift />{m.stg_pv_pick_free()}
		</button>
		<label class="search">
			<IconSearch />
			<input
				bind:this={searchEl}
				bind:value={query}
				type="text"
				aria-label={m.stg_pv_pick_search()}
				placeholder={m.stg_pv_pick_search()}
				onkeydown={(e) => {
					if (e.key === 'Escape' && query) {
						e.stopPropagation();
						query = '';
					}
				}}
			/>
		</label>
		{#if closable}
			<button type="button" class="ui-button ui-button-ghost" aria-label={m.common_close()} onclick={onClose}><IconClose /></button>
		{/if}
	</div>

	<div class="grid">
		{#each options as option (option.id)}
			{@const kind = kindLabel(option.kind)}
			<button type="button" class="tile" onclick={() => onPick(option)}>
				<ProviderLogo provider={option.id} size={20} />
				<span>
					<strong>{option.name}</strong>
					{#if kind}<small>{kind}</small>{/if}
					{#if option.free}
						{@const free = option.free}
						<small class="gift"><IconGift />{isFreeOnly(free) ? m.stg_pv_free_solo() : m.stg_pv_free_also()}</small>
					{/if}
				</span>
			</button>
		{/each}
		{#if serverShown}
			<button type="button" class="tile" onclick={onServer}>
				<span class="server-icon"><IconServer /></span>
				<span><strong>{m.stg_pv_server()}</strong><small>{m.stg_pv_server_sub()}</small></span>
			</button>
		{/if}
	</div>
	{#if login.providersLoading}
		<p role="status">{m.stg_pv_pick_loading()}</p>
	{:else if login.openError}
		<p role="alert">{login.openError}</p>
	{:else if options.length === 0 && !serverShown}
		<p>{m.stg_pv_pick_none()}</p>
	{/if}
</section>

<style>
	.add { padding: 16px 18px; border-radius: var(--radius-lg); background: var(--bg-sunken); }
	.head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 12px; }
	h3 { flex: 1; margin: 0; font-size: var(--text-md); font-weight: 600; }
	.head :global(svg) { width: 14px; height: 14px; }
	.on { background: color-mix(in srgb, var(--brand) 18%, transparent); color: var(--ink); }
	.search { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; border: 1px solid var(--line); border-radius: var(--radius-md); color: var(--ink-faint); }
	.search:focus-within { border-color: var(--brand); }
	.search input { width: 180px; border: 0; outline: 0; background: none; color: var(--ink); font: inherit; font-size: var(--text-label); }
	.grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
	.tile { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 10px 12px; border: 1px solid transparent; border-radius: var(--radius-md); background: var(--bg-raised); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	.tile:hover { background: var(--bg-hover); }
	.tile:focus-visible { outline: none; box-shadow: var(--focus-halo); }
	.tile > span:last-child { display: flex; flex-direction: column; min-width: 0; }
	strong { overflow: hidden; font-size: var(--text-body); font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
	.gift { display: flex; align-items: center; gap: 4px; color: var(--brand-ink); }
	.gift :global(svg) { width: 11px; height: 11px; }
	.server-icon { display: inline-flex; color: var(--ink-muted); --icon-size: 20px; }
	p { margin: 10px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
</style>
