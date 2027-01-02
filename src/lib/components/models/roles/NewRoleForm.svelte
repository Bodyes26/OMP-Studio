<!-- Crea un ruolo dell'utente: nome, scopo, icona e modello. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { modelSettingsStore as store } from '#lib/stores/modelSettings.svelte.ts';
	import ModelChip from '../picker/ModelChip.svelte';
	import { CUSTOM_ROLE_ICONS, ROLE_CATALOG, roleSlug, type CustomRoleIcon } from './roleCatalog.ts';
	import * as actions from './roleActions.ts';

	let { onDone }: { onDone: () => void } = $props();

	let name = $state('');
	let desc = $state('');
	let icon = $state<CustomRoleIcon>('pen-line');
	// Si parte dal modello di Chat: un ruolo senza modello non si puo' richiamare.
	let selector = $state(actions.shownValue('default'));

	const id = $derived(roleSlug(name));
	const duplicate = $derived(
		Boolean(id) &&
		(ROLE_CATALOG.some((role) => role.id === id) ||
			store.configurationRoles.some((role) => role.id === id || role.label.toLowerCase() === name.trim().toLowerCase()) ||
			id === 'free')
	);
	const icons = Object.entries(CUSTOM_ROLE_ICONS) as [CustomRoleIcon, (typeof CUSTOM_ROLE_ICONS)[CustomRoleIcon]][];

	function focus(node: HTMLInputElement) {
		node.focus();
	}

	function create(event: SubmitEvent) {
		event.preventDefault();
		if (!id || duplicate || !selector) return;
		void actions.createRole(id, { label: name.trim(), desc: desc.trim(), icon }, selector);
		onDone();
	}
</script>

<form onsubmit={create} onkeydown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(); } }}>
	<h3>{m.stg_roles_new()}</h3>
	<div class="grid">
		<label>
			<span>{m.stg_roles_name()}</span>
			<input class="ui-input" maxlength="32" placeholder={m.stg_roles_name_placeholder()} bind:value={name} use:focus />
		</label>
		<label>
			<span>{m.stg_roles_purpose()}</span>
			<input class="ui-input" maxlength="90" placeholder={m.stg_roles_purpose_placeholder()} bind:value={desc} />
		</label>
	</div>
	<p class:bad={duplicate} aria-live="polite">{duplicate ? m.stg_roles_duplicate() : id ? m.stg_roles_call({ id }) : ''}</p>
	<div class="grid">
		<div class="field">
			<span>{m.stg_roles_icon()}</span>
			<div class="icons" role="radiogroup" aria-label={m.stg_roles_icon()}>
				{#each icons as [key, Icon], index (key)}
					<button type="button" role="radio" aria-checked={icon === key} aria-label={m.stg_roles_icon_n({ n: index + 1 })} onclick={() => (icon = key)}><Icon /></button>
				{/each}
			</div>
		</div>
		<div class="field">
			<span>{m.stg_roles_col_model()}</span>
			<ModelChip
				catalog={store.assignableCatalog}
				value={selector}
				ariaLabel={m.stg_roles_col_model()}
				emptyLabel={m.stg_roles_pick()}
				onPick={(next) => (selector = next)}
			/>
		</div>
	</div>
	<div class="actions">
		<button type="button" class="ui-button ui-button-ghost" onclick={onDone}>{m.common_cancel()}</button>
		<button type="submit" class="ui-button ui-button-primary" disabled={!id || duplicate || !selector}>{m.stg_roles_create()}</button>
	</div>
</form>

<style>
	form { display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; border-radius: var(--radius-lg); background: var(--bg-raised); }
	h3 { margin: 0; font-size: var(--text-md); font-weight: 600; }
	.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
	label, .field { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: var(--text-label); font-weight: 500; }
	p { min-height: 18px; margin: -4px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
	p.bad { color: var(--danger); }
	.icons { display: flex; flex-wrap: wrap; gap: 4px; }
	.icons button {
		display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0;
		border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink-muted); cursor: pointer;
	}
	.icons button:hover { background: var(--bg-hover); }
	.icons button[aria-checked='true'] { background: var(--bg-active); color: var(--brand-ink); }
	.icons button:focus-visible { outline: none; box-shadow: var(--focus-halo); }
	.actions { display: flex; justify-content: flex-end; gap: 8px; }
</style>
