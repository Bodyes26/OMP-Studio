<!-- Riga di un ruolo: modello, prima riserva, avvisi e dettaglio che si apre. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronDown, IconChevronUp, IconGift, IconFolderOpen, IconLayers, IconWarning, IconSparkles, IconLock } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import {
		modelSettingsStore as store,
		findingKey,
		splitModelSelector,
		type ModelFinding
	} from '#lib/stores/modelSettings.svelte.ts';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import ModelChip from '../picker/ModelChip.svelte';
	import RoleDetail from './RoleDetail.svelte';
	import * as actions from './roleActions.ts';

	let { role, open, projectName, onToggle }: {
		role: string;
		open: boolean;
		/** Nome del progetto aperto, quando i ruoli sono per progetto. */
		projectName: string;
		onToggle: () => void;
	} = $props();

	const info = $derived(store.roleInfo(role));
	const editable = $derived(store.canEditRoles && !store.isRoleLocked(role));
	const catalog = $derived(store.catalogForRole(role));
	const value = $derived(actions.shownValue(role));
	const chain = $derived(actions.chainOf(role));
	const emptyModel = $derived(role === 'default' ? m.stg_roles_pick() : m.stg_roles_like_chat());
	let firstFallbackOpen = $state(false);

	const findings = $derived(
		store.visibleFindings.filter((f) => f.role === role && f.code !== 'provider_reauth_required' && f.code !== 'unverified')
	);
	const reauth = $derived.by(() => {
		if (!value) return undefined;
		const provider = splitModelSelector(value, store.knownSelectors).base.split('/')[0];
		return store.reauthProviders.find((p) => p.id === provider);
	});

	function fix(finding: ModelFinding) {
		void store.applyFixes([{
			role: finding.role,
			kind: finding.kind,
			index: finding.index,
			action: finding.suggestedSelector ? 'replace' : 'remove',
			newSelector: finding.suggestedSelector
		}]);
	}

	const freeNote = $derived.by(() => {
		const view = freeModelsStore.view;
		if (!view?.settings.enabled || view.pool.length === 0) return null;
		if (role === 'tiny') return view.settings.background ? m.stg_roles_free_background() : null;
		const byRole: Record<string, string[]> = { smol: ['scout', 'sonic'], task: ['task'], slow: ['reviewer', 'security-reviewer'] };
		const users = (byRole[role] ?? []).filter((agent) => view.settings.subagentOverrides.includes(agent));
		return users.length ? m.stg_roles_free_subagents({ list: users.join(', ') }) : null;
	});

	/** Da dove viene il valore che una chat riceve, quando non e' quello mostrato. */
	const layer = $derived.by(() => {
		const startup = store.startupRole(role);
		if (startup.clearedByPreset) return { text: m.stg_roles_preset_clears({ preset: startup.presetName ?? '' }), icon: 'preset' as const };
		if (startup.origin === 'preset' && startup.selector !== value) {
			return { text: m.stg_roles_preset_uses({ preset: startup.presetName ?? '', model: actions.modelName(startup.selector) }), icon: 'preset' as const };
		}
		if (store.activeRoleScope === 'project') {
			if (store.roleHasProjectOverride(role)) {
				const global = store.draftConfig?.modelRoles[role];
				return {
					text: m.stg_roles_only_here({ project: projectName, model: global ? actions.modelName(global) : m.stg_roles_like_chat() }),
					icon: 'project' as const,
					back: true
				};
			}
			return value ? { text: m.stg_roles_from_global({ model: actions.modelName(value) }), icon: 'project' as const } : null;
		}
		if (store.roleStorage === 'project' && store.roleHasProjectOverride(role)) {
			return { text: m.stg_roles_project_uses({ project: projectName, model: actions.modelName(store.configuredRole(role).selector) }), icon: 'project' as const };
		}
		return null;
	});

	function toSignIn(provider: string) {
		store.selectedProviderId = provider;
		settingsStore.openSection('providers');
	}
</script>

<li class:open>
	<div class="line">
		<span class="icon"><info.icon /></span>
		<span class="name">
			<strong>{info.label}</strong>
			{#if info.desc}<small>{info.desc}</small>{/if}
		</span>
		<ModelChip
			{catalog}
			{value}
			ariaLabel={m.stg_roles_model_of({ role: info.label })}
			emptyLabel={emptyModel}
			disabled={!editable}
			onPick={(selector) => void actions.setModel(role, selector)}
			onThinking={(level) => void actions.setThinking(role, level)}
		/>
		<span class="spare">
			<ModelChip
				bind:open={firstFallbackOpen}
				{catalog}
				value={chain[0] ?? ''}
				ariaLabel={m.stg_roles_fallback_of({ n: 1, role: info.label })}
				emptyLabel={m.stg_roles_no_fallback()}
				disabled={!editable || !value}
				onPick={(selector) => void (chain.length ? actions.replaceFallback(role, 0, selector) : actions.addFallback(role, selector))}
				onThinking={(level) => void actions.setFallbackThinking(role, 0, level)}
			/>
			{#if chain.length > 1}
				<em aria-label={m.stg_roles_more_fallbacks({ count: chain.length - 1 })}>+{chain.length - 1}</em>
			{/if}
		</span>
		<button type="button" class="toggle" aria-expanded={open} aria-label={m.stg_roles_expand({ role: info.label })} onclick={onToggle}>
			{#if open}<IconChevronUp />{:else}<IconChevronDown />{/if}
		</button>
	</div>

	{#if reauth}
		<p class="note warn">
			<IconLock />
			<span>{m.stg_roles_reauth({ provider: reauth.name })}{chain[0] ? ` ${m.stg_roles_reauth_meanwhile({ model: actions.modelName(chain[0]) })}` : ''}</span>
			<button type="button" class="ui-button ui-button-ghost" onclick={() => toSignIn(reauth.id)}>{m.stg_roles_sign_in()}</button>
		</p>
	{/if}
	{#each findings as finding (findingKey(finding))}
		<p class="note" class:warn={finding.code !== 'upgrade'}>
			{#if finding.code === 'upgrade'}<IconSparkles />{:else}<IconWarning />{/if}
			<span>{finding.reason}</span>
			{#if finding.suggestedSelector}
				<button type="button" class="ui-button ui-button-ghost" disabled={!editable || store.saving} onclick={() => fix(finding)}>
					{m.stg_roles_use_model({ model: finding.suggestedModelName || finding.suggestedSelector })}
				</button>
			{:else if finding.kind === 'fallback'}
				<button type="button" class="ui-button ui-button-ghost" disabled={!editable || store.saving} onclick={() => fix(finding)}>{m.stg_roles_remove_fallback()}</button>
			{/if}
			<button type="button" class="ui-button ui-button-ghost" onclick={() => void store.ignoreFinding(finding)}>{m.stg_roles_ignore()}</button>
		</p>
	{/each}
	{#if layer}
		<p class="note">
			{#if layer.icon === 'preset'}<IconLayers />{:else}<IconFolderOpen />{/if}
			<span>{layer.text}</span>
			{#if layer.back}
				<button type="button" class="ui-button ui-button-ghost" onclick={() => void actions.clearRole(role, m.stg_roles_back_done({ role: info.label }))}>{m.stg_roles_back_global()}</button>
			{/if}
		</p>
	{/if}
	{#if freeNote}
		<p class="note">
			<IconGift />
			<span>{freeNote}</span>
			<button type="button" class="ui-button ui-button-ghost" onclick={() => (role === 'tiny' ? settingsStore.openSection('free') : onToggle())}>{m.stg_roles_change()}</button>
		</p>
	{/if}
	{#if open}
		<RoleDetail {role} />
	{/if}
</li>

<style>
	li { border-bottom: 1px solid var(--line); }
	li.open { background: var(--bg-raised); border-radius: var(--radius-md); }
	.line {
		display: grid; grid-template-columns: var(--roles-columns); align-items: center; gap: 12px;
		min-height: 52px; padding: 6px 6px;
	}
	.icon { display: inline-flex; color: var(--ink-muted); --icon-size: 16px; }
	.name { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	strong { font-size: var(--text-body); font-weight: 550; }
	small { color: var(--ink-muted); font-size: var(--text-label); line-height: 1.35; }
	.spare { display: flex; align-items: center; gap: 6px; min-width: 0; }
	em { color: var(--ink-muted); font-size: var(--text-caption); font-style: normal; }
	.toggle {
		display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0;
		border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink-muted); cursor: pointer;
	}
	.toggle:hover { background: var(--bg-hover); color: var(--ink); }
	.toggle:focus-visible { outline: none; box-shadow: var(--focus-halo); }
	.note {
		display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0; padding: 0 6px 8px 36px;
		color: var(--ink-muted); font-size: var(--text-label); line-height: 1.45; --icon-size: 14px;
	}
	.note.warn > :global(svg) { color: var(--warn); }
	.note > span { min-width: 0; flex: 1 1 200px; }
</style>
