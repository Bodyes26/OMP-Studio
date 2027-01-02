<!-- Dettaglio di un ruolo: consigliati, riserve in ordine e, dove serve, subagenti o nome. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowUp, IconArrowDown, IconClose, IconPlus, IconRefresh, IconTrash } from '#lib/icons.ts';
	import {
		modelSettingsStore as store,
		splitModelSelector,
		STANDARD_ROLES,
		type RoleSuggestionsResponse,
		type SuggestedModelItem
	} from '#lib/stores/modelSettings.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import ModelChip from '../picker/ModelChip.svelte';
	import ProviderLogo from '../ProviderLogo.svelte';
	import SubagentSection from './SubagentSection.svelte';
	import * as actions from './roleActions.ts';

	let { role }: { role: string } = $props();

	const info = $derived(store.roleInfo(role));
	const editable = $derived(store.canEditRoles && !store.isRoleLocked(role));
	const catalog = $derived(store.catalogForRole(role));
	const value = $derived(actions.shownValue(role));
	const base = $derived(value ? splitModelSelector(value, store.knownSelectors).base : '');
	const chain = $derived(actions.chainOf(role));
	const suggestable = $derived(STANDARD_ROLES.some((item) => item.id === role));

	let suggestions = $state.raw<RoleSuggestionsResponse | null>(null);
	let fetching = $state(false);
	let adding = $state(false);
	let confirmDelete = $state(false);

	function load(force = false) {
		const target = role;
		const current = base;
		fetching = true;
		void store.getRoleSuggestions(target, current, untrack(() => chain), force).then((res) => {
			if (target === role) suggestions = res;
			fetching = false;
		});
	}

	$effect(() => {
		void role;
		void base;
		if (!suggestable) return;
		untrack(() => load());
	});

	const offered = (list: SuggestedModelItem[], skip: string[]) =>
		list.filter((item) => {
			const clean = splitModelSelector(item.selector, store.knownSelectors).base;
			return !skip.includes(clean) && !settingsStore.hiddenModels.includes(clean) && !clean.startsWith('apple/');
		});
	const used = $derived([base, ...chain.map((item) => splitModelSelector(item, store.knownSelectors).base)]);
	const primary = $derived(offered(suggestions?.primary ?? [], [base]));
	const spare = $derived(offered(suggestions?.fallback ?? [], used));

	const detail = (item: SuggestedModelItem) =>
		[
			item.reason,
			item.arenaElo ? m.stg_roles_elo({ elo: item.arenaElo }) : '',
			item.tokensPerSec ? m.stg_roles_tps({ value: Math.round(item.tokensPerSec) }) : ''
		].filter(Boolean).join(' · ');

	const providerOf = (selector: string) => selector.split('/')[0];
</script>

{#snippet chips(list: SuggestedModelItem[], pick: (selector: string) => void)}
	<div class="chips">
		{#each list as item (item.selector)}
			<button type="button" class="suggestion" disabled={!editable} onclick={() => pick(splitModelSelector(item.selector, store.knownSelectors).base)}>
				<ProviderLogo provider={providerOf(item.selector)} size={14} />
				<span>
					<strong>{actions.modelName(item.selector)}</strong>
					<small>{detail(item)}</small>
				</span>
			</button>
		{/each}
	</div>
{/snippet}

<div class="detail">
	{#if suggestable && (primary.length > 0 || fetching)}
		<div class="group">
			<div class="group-head">
				<small>{m.stg_roles_suggested()}</small>
				<button type="button" class="ui-button ui-button-ghost" disabled={fetching} onclick={() => load(true)}>
					<IconRefresh />{m.stg_roles_reanalyze()}
				</button>
			</div>
			{@render chips(primary, (selector) => void actions.setModel(role, selector))}
		</div>
	{/if}

	<div class="group">
		<small>{m.stg_roles_chain_title()}</small>
		{#if chain.length === 0}<p>{m.stg_roles_chain_empty()}</p>{/if}
		<ol>
			{#each chain as selector, index (`${index}:${selector}`)}
				<li>
					<i>{index + 1}</i>
					<ModelChip
						{catalog}
						value={selector}
						ariaLabel={m.stg_roles_fallback_of({ n: index + 1, role: info.label })}
						disabled={!editable}
						onPick={(next) => void actions.replaceFallback(role, index, next)}
						onThinking={(level) => void actions.setFallbackThinking(role, index, level)}
					/>
					<button type="button" class="icon" aria-label={m.stg_roles_move_up()} disabled={!editable || index === 0} onclick={() => void actions.moveFallback(role, index, index - 1)}><IconArrowUp /></button>
					<button type="button" class="icon" aria-label={m.stg_roles_move_down()} disabled={!editable || index === chain.length - 1} onclick={() => void actions.moveFallback(role, index, index + 1)}><IconArrowDown /></button>
					<button type="button" class="icon" aria-label={m.stg_roles_remove_fallback()} disabled={!editable} onclick={() => void actions.removeFallback(role, index)}><IconClose /></button>
				</li>
			{/each}
		</ol>
		{#if adding}
			<div class="adding">
				<ModelChip
					open
					{catalog}
					ariaLabel={m.stg_roles_add_fallback()}
					emptyLabel={m.stg_roles_pick()}
					onPick={(selector) => { adding = false; void actions.addFallback(role, selector); }}
				/>
				<button type="button" class="ui-button ui-button-ghost" onclick={() => (adding = false)}>{m.common_cancel()}</button>
			</div>
		{:else}
			<button type="button" class="ui-button ui-button-ghost add" disabled={!editable || !value} onclick={() => (adding = true)}>
				<IconPlus />{m.stg_roles_add_fallback()}
			</button>
		{/if}
		{#if spare.length > 0}
			<small>{m.stg_roles_suggested_fallbacks()}</small>
			{@render chips(spare, (selector) => void actions.addFallback(role, selector))}
		{/if}
	</div>

	{#if role === 'task'}<SubagentSection />{/if}

	{#if info.group === 'own'}
		<div class="own">
			<label>
				<span>{m.stg_roles_name()}</span>
				<input class="ui-input" maxlength="32" value={info.label} onchange={(event) => {
					const label = event.currentTarget.value.trim();
					if (label && label !== info.label) void actions.renameRole(role, { label });
					else event.currentTarget.value = info.label;
				}} />
			</label>
			<label>
				<span>{m.stg_roles_purpose()}</span>
				<input class="ui-input" maxlength="90" value={info.desc} onchange={(event) => void actions.renameRole(role, { desc: event.currentTarget.value.trim() })} />
			</label>
		</div>
		<div class="foot">
			<small>{m.stg_roles_call({ id: role })}</small>
			<button type="button" class="ui-button ui-button-danger" disabled={!editable} onclick={() => (confirmDelete = true)}>
				<IconTrash />{m.stg_roles_delete()}
			</button>
		</div>
	{/if}
	{#if role !== 'default' && store.roleValueInScope(role)}
		<div class="foot">
			<button type="button" class="ui-button ui-button-ghost" disabled={!editable} onclick={() => void actions.clearRole(role, m.stg_roles_follows_chat({ role: info.label }))}>
				{m.stg_roles_follow_chat()}
			</button>
		</div>
	{/if}
</div>

<ConfirmDialog
	open={confirmDelete}
	title={m.stg_roles_delete_title({ role: info.label })}
	message={m.stg_roles_delete_body()}
	confirmLabel={m.stg_roles_delete()}
	tone="danger"
	onConfirm={() => { confirmDelete = false; void actions.deleteRole(role); }}
	onCancel={() => (confirmDelete = false)}
/>

<style>
	.detail { display: flex; flex-direction: column; gap: 18px; padding: 4px 6px 14px 36px; }
	.group { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
	.group-head { display: flex; align-items: center; gap: 10px; }
	.group > small, .group-head small { color: var(--ink-muted); font-size: var(--text-label); }
	p { margin: 0; color: var(--ink-muted); font-size: var(--text-label); }
	.chips { display: flex; flex-wrap: wrap; gap: 8px; }
	.suggestion {
		display: flex; align-items: center; gap: 10px; max-width: 320px; padding: 7px 12px; border: 0;
		border-radius: var(--radius-md); background: var(--bg-sunken); color: var(--ink); font: inherit; text-align: left; cursor: pointer;
	}
	.suggestion:hover:not(:disabled) { background: var(--bg-hover); }
	.suggestion:disabled { opacity: 0.5; cursor: default; }
	.suggestion span { display: flex; flex-direction: column; min-width: 0; }
	.suggestion strong { font-size: var(--text-label); font-weight: 600; }
	.suggestion small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.35; }
	ol { display: flex; flex-direction: column; gap: 6px; width: min(460px, 100%); margin: 0; padding: 0; list-style: none; }
	ol li { display: flex; align-items: center; gap: 6px; }
	ol li i { width: 16px; color: var(--ink-faint); font-size: var(--text-label); font-style: normal; }
	.icon {
		display: inline-flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0;
		border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink-muted); cursor: pointer;
	}
	.icon:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
	.icon:disabled { opacity: 0.35; cursor: default; }
	.adding { display: flex; align-items: center; gap: 8px; width: min(460px, 100%); }
	.own { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
	label { display: flex; flex-direction: column; gap: 5px; font-size: var(--text-label); font-weight: 500; }
	.foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
	.foot small { color: var(--ink-muted); font-size: var(--text-label); }
</style>
