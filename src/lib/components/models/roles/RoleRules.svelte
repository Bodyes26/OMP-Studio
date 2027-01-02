<!-- «Altre regole»: quando usare le riserve, rotazione Ctrl+P, chat aperte, ruoli per progetto. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { IconChevronDown } from '#lib/icons.ts';
	import { modelSettingsStore as store } from '#lib/stores/modelSettings.svelte.ts';
	import type { FallbackOnMode } from '#lib/stores/modelSettingsHelpers.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsRow from '#lib/components/settings/parts/SettingsRow.svelte';
	import * as actions from './roleActions.ts';

	const fallbackOn = $derived<FallbackOnMode>(store.draftConfig?.fallbackOn ?? 'any');
	const cycle = $derived(store.draftConfig?.cycleOrder ?? []);
	const roles = $derived(store.configurationRoles.filter((role) => role.id !== 'free' && role.id !== 'image' && role.id !== 'web'));
	// Prima i ruoli in rotazione, nel loro ordine; le voci sconosciute restano visibili e rimovibili.
	const chips = $derived([
		...cycle.map((id) => ({ id, label: roles.find((role) => role.id === id)?.label ?? id })),
		...roles.filter((role) => !cycle.includes(role.id)).map((role) => ({ id: role.id, label: role.label }))
	]);
	const hint = $derived(
		fallbackOn === 'usage-limit' ? m.roles_tab_fallback_on_usage_limit_desc()
		: fallbackOn === 'except-usage-limit' ? m.roles_tab_fallback_on_except_usage_limit_desc()
		: m.roles_tab_fallback_on_any_desc()
	);

	function toggle(id: string) {
		void actions.setCycle(cycle.includes(id) ? cycle.filter((item) => item !== id) : [...cycle, id]);
	}

	let storageError = $state<string | null>(null);

	async function setPerProject(on: boolean) {
		storageError = null;
		try {
			await invoke('set_model_role_storage', { storage: on ? 'project' : 'global' });
			await store.refreshForPanel();
		} catch (error) {
			storageError = String(error);
		}
	}
</script>

<details>
	<summary>
		<span class="chevron"><IconChevronDown /></span>
		<strong>{m.stg_roles_rules()}</strong>
		<small>{m.stg_roles_rules_hint()}</small>
	</summary>

	<SettingsRow label={m.stg_roles_when()} detail={hint}>
		{#snippet control({ labelId })}
			<Segmented
				boxed
				ariaLabelledBy={labelId}
				options={[
					{ value: 'any', label: m.stg_roles_when_any() },
					{ value: 'usage-limit', label: m.stg_roles_when_usage() },
					{ value: 'except-usage-limit', label: m.stg_roles_when_other() }
				]}
				value={fallbackOn}
				onChange={(mode) => void store.applyNow(m.stg_roles_order_updated(), () => store.setFallbackOn(mode as FallbackOnMode))}
			/>
		{/snippet}
	</SettingsRow>

	<SettingsRow label={m.stg_roles_rotation()} detail={m.stg_roles_rotation_desc()}>
		{#snippet control({ labelId })}
			<div class="cycle" role="group" aria-labelledby={labelId}>
				{#each chips as chip (chip.id)}
					{@const position = cycle.indexOf(chip.id)}
					<button type="button" class="ui-chip" aria-pressed={position >= 0} onclick={() => toggle(chip.id)}>
						{#if position >= 0}<i>{position + 1}</i>{/if}{chip.label}
					</button>
				{/each}
			</div>
		{/snippet}
	</SettingsRow>

	<SettingsRow label={m.stg_roles_open_chats()} detail={m.stg_roles_open_chats_desc()}>
		{#snippet control()}
			<button type="button" class="ui-button ui-button-secondary" onclick={() => store.restartOmpSessions()}>{m.stg_roles_restart()}</button>
		{/snippet}
	</SettingsRow>

	{#if store.roleStorage !== 'session'}
		<SettingsRow
			label={m.stg_roles_per_project()}
			detail={storageError ?? (store.roleStorage === 'project' ? m.stg_roles_per_project_on() : m.stg_roles_per_project_off())}
		>
			{#snippet control({ labelId, detailId })}
				<Switch
					checked={store.roleStorage === 'project'}
					ariaLabelledBy={labelId}
					ariaDescribedBy={detailId}
					onChange={(on) => void setPerProject(on)}
				/>
			{/snippet}
		</SettingsRow>
	{/if}
</details>

<style>
	details { border-bottom: 1px solid var(--line); }
	summary { display: flex; align-items: center; gap: 8px; padding: 12px 0; cursor: pointer; list-style: none; }
	summary::-webkit-details-marker { display: none; }
	summary strong { font-size: var(--text-body); font-weight: 600; }
	summary small { color: var(--ink-muted); font-size: var(--text-label); }
	.chevron { display: inline-flex; transform: rotate(-90deg); transition: transform var(--dur-fast) var(--ease-out); }
	details[open] .chevron { transform: none; }
	:global([data-animations='false']) .chevron { transition: none; }
	.cycle { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; max-width: 360px; }
	.cycle i { margin-right: 5px; color: var(--brand-ink); font-style: normal; }
</style>
