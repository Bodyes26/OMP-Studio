<!--
	Modello di ogni subagente (ruolo, gratuiti, libero) e regole del modello per
	singola chiamata (`task.perCallModel*`, `task.maxEffort`). Scrive subito.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { invoke } from '#lib/backend/ipc.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconWarning } from '#lib/icons.ts';
	import { modelSettingsStore as store, splitModelSelector } from '#lib/stores/modelSettings.svelte.ts';
	import { subagentEffortCapSupport } from '#lib/stores/modelSettingsHelpers.ts';
	import { ompVersionStore } from '#lib/stores/ompVersion.svelte.ts';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsRow from '#lib/components/settings/parts/SettingsRow.svelte';
	import ProviderLogo from '../ProviderLogo.svelte';
	import { modelName } from './roleActions.ts';

	type Mode = 'off' | 'eval' | 'on';
	type Choice = 'role' | 'own' | 'free' | 'any' | 'fixed';
	interface Rules {
		perCallModel: Mode;
		perCallModelAllow: string[];
		maxEffort: string;
		/** Assente quando `task.capEffortAtParent` non e' scritto nel file. */
		capEffortAtParent?: boolean;
	}
	interface Override { agent: string; model: string }

	/** Ruolo che omp assegna ai subagenti inclusi. Quelli dell'utente hanno il modello nel loro file. */
	const DEFAULT_ROLE: Record<string, string> = {
		scout: 'smol', sonic: 'smol', task: 'task', reviewer: 'slow', 'security-reviewer': 'slow'
	};
	const EFFORTS = [
		['minimal', () => m.l10n_cmp_effort_minimal()],
		['low', () => m.l10n_cmp_effort_low()],
		['medium', () => m.l10n_cmp_effort_medium()],
		['high', () => m.l10n_cmp_effort_high()],
		['xhigh', () => m.l10n_cmp_effort_xhigh()],
		['max', () => m.l10n_cmp_effort_max()]
	] as const;
	const NON_CHAT_ROLES = new Set(['image', 'web', 'speech', 'dictation', 'judge']);

	let rules = $state.raw<Rules | null>(null);
	let overrides = $state.raw<Override[]>([]);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let unpin = $state<Override | null>(null);

	const view = $derived(freeModelsStore.view);
	const agents = $derived(view?.agents ?? []);
	const capSupport = $derived(subagentEffortCapSupport(ompVersionStore.current));
	const mode = $derived<Mode>(rules?.perCallModel ?? 'off');

	// Modelli dei ruoli chat (effettivi): i soli che omp approva per la scelta per chiamata.
	const approved = $derived.by(() => {
		const roles = store.config?.effectiveModelRoles ?? store.configFor()?.modelRoles ?? {};
		const selectors = new Set<string>();
		for (const [role, raw] of Object.entries(roles)) {
			const value = (raw ?? '').trim();
			if (NON_CHAT_ROLES.has(role) || value.startsWith('@') || value.startsWith('*') || !value.includes('/')) continue;
			selectors.add(splitModelSelector(value, store.knownSelectors).base);
		}
		for (const selector of rules?.perCallModelAllow ?? []) selectors.add(selector);
		return [...selectors];
	});

	async function load() {
		try {
			const [next, list] = await Promise.all([
				invoke<Rules>('get_subagent_model_settings'),
				invoke<Override[]>('get_agent_model_overrides')
			]);
			rules = next;
			overrides = list;
			error = null;
		} catch (err) {
			error = String(err);
		}
	}

	async function run(message: string, work: () => Promise<unknown>, undo: () => Promise<unknown>) {
		busy = true;
		error = null;
		try {
			await work();
			await load();
			store.changedSinceRestart = true;
			noticeDeck.show({
				tone: 'info',
				text: message,
				duration: NOTICE_MS.read,
				actions: [{ label: m.stg_undo(), closes: true, run: () => void undo().then(load).catch((err) => (error = String(err))) }]
			});
		} catch (err) {
			error = String(err);
		} finally {
			busy = false;
		}
	}

	function saveRules(patch: Partial<Rules>) {
		const previous = rules;
		if (!previous) return;
		const next = { ...previous, ...patch };
		void run(
			m.stg_roles_sub_rule_saved(),
			() => invoke('set_subagent_model_settings', { settings: next }),
			// Una chiave prima assente resta al suo valore predefinito.
			() => invoke('set_subagent_model_settings', {
				settings: { ...previous, capEffortAtParent: previous.capEffortAtParent ?? (patch.capEffortAtParent === undefined ? undefined : true) }
			})
		);
	}

	const overrideOf = (agent: string) => overrides.find((item) => item.agent === agent)?.model;

	function choiceOf(agent: string): Choice {
		if (view?.settings.subagentOverrides.includes(agent)) return 'free';
		const pinned = overrideOf(agent);
		if (pinned) return pinned === `@${DEFAULT_ROLE[agent] ?? 'task'}` ? 'role' : 'fixed';
		if (mode !== 'off') return 'any';
		return DEFAULT_ROLE[agent] ? 'role' : 'own';
	}

	function optionsOf(agent: string) {
		const role = DEFAULT_ROLE[agent] ?? 'task';
		const options: { value: Choice; label: string }[] = [];
		if (!DEFAULT_ROLE[agent] && mode === 'off') options.push({ value: 'own', label: m.stg_roles_sub_own() });
		options.push({ value: 'role', label: store.roleInfo(role).label });
		options.push({ value: 'free', label: m.stg_roles_free() });
		if (mode !== 'off') options.push({ value: 'any', label: m.stg_roles_sub_any() });
		return options;
	}

	async function applyChoice(agent: string, choice: Choice, pinnedBefore: string | undefined) {
		const settings = freeModelsStore.settings;
		if (!settings) return;
		const free = settings.subagentOverrides.includes(agent);
		if (free !== (choice === 'free')) {
			const list = settings.subagentOverrides.filter((name) => name !== agent);
			await freeModelsStore.setSettings({ subagentOverrides: choice === 'free' ? [...list, agent] : list });
			if (freeModelsStore.error) throw new Error(freeModelsStore.error);
		}
		if (choice === 'free') return;
		// I gratuiti rimettono il valore di prima uscendo: si legge il file attuale.
		const pinned = (await invoke<Override[]>('get_agent_model_overrides')).find((item) => item.agent === agent)?.model;
		const role = `@${DEFAULT_ROLE[agent] ?? 'task'}`;
		if (choice === 'fixed' && pinnedBefore) {
			await invoke('set_agent_model_override', { agent, model: pinnedBefore });
		} else if (choice === 'role' && (mode !== 'off' || !DEFAULT_ROLE[agent])) {
			await invoke('set_agent_model_override', { agent, model: role });
		} else if (pinned) {
			await invoke('remove_agent_model_override', { agent });
		}
	}

	function choose(agent: string, choice: Choice) {
		const previous = choiceOf(agent);
		const pinned = overrideOf(agent);
		const label = optionsOf(agent).find((option) => option.value === choice)?.label ?? '';
		void run(
			m.stg_roles_sub_saved({ agent, choice: label }),
			() => applyChoice(agent, choice, pinned),
			() => applyChoice(agent, previous, pinned)
		);
	}

	/** Modello che il subagente usa davvero, per la colonna centrale. */
	function shown(agent: string): { text: string; provider?: string } {
		const choice = choiceOf(agent);
		const role = DEFAULT_ROLE[agent] ?? 'task';
		if (choice === 'free') {
			const first = view?.settings.enabled ? view.pool[0] : undefined;
			return first
				? { text: modelName(first), provider: first.split('/')[0] }
				: { text: m.stg_roles_sub_free_off({ role: store.roleInfo(role).label }) };
		}
		if (choice === 'any') return { text: m.stg_roles_sub_any_model() };
		if (choice === 'own') return { text: m.stg_roles_sub_own_model() };
		const selector = choice === 'fixed' ? overrideOf(agent) : store.configuredRole(role).selector;
		if (!selector || selector.startsWith('@')) return { text: selector || m.stg_roles_like_chat() };
		const base = splitModelSelector(selector, store.knownSelectors).base;
		return { text: modelName(base), provider: base.split('/')[0] };
	}

	function toggleAllowed(selector: string) {
		const list = rules?.perCallModelAllow ?? [];
		const next = list.includes(selector) ? list.filter((item) => item !== selector) : [...list, selector];
		if (next.length === 0) {
			noticeDeck.show({ tone: 'info', text: m.stg_roles_sub_keep_one(), duration: NOTICE_MS.brief });
			return;
		}
		saveRules({ perCallModelAllow: next });
	}

	onMount(() => {
		ompVersionStore.ensure();
		void freeModelsStore.load();
		void load();
	});
</script>

<div class="subagents">
	<div class="head">
		<strong>{m.stg_roles_sub_title()}</strong>
		<small>{m.stg_roles_sub_desc()}</small>
	</div>
	{#if error}<p class="error" role="alert"><IconWarning />{error}</p>{/if}

	<ul>
		{#each agents as agent (agent.name)}
			{@const choice = choiceOf(agent.name)}
			{@const model = shown(agent.name)}
			<li>
				<span class="who">
					<b>{agent.name}</b>
					{#if !agent.bundled}<small>{m.stg_roles_sub_custom()}</small>{/if}
				</span>
				<span class="model">
					{#if model.provider}<ProviderLogo provider={model.provider} size={13} />{/if}
					<span>{model.text}</span>
				</span>
				{#if choice === 'fixed'}
					<button type="button" class="ui-button ui-button-ghost" disabled={busy} onclick={() => (unpin = { agent: agent.name, model: overrideOf(agent.name) ?? '' })}>
						{m.stg_roles_sub_unpin()}
					</button>
				{:else}
					<Segmented boxed ariaLabel={agent.name} disabled={busy || !view} options={optionsOf(agent.name)} value={choice} onChange={(next) => choose(agent.name, next)} />
				{/if}
			</li>
		{/each}
	</ul>

	{#if view}
		<SettingsRow label={m.free_subagents_free_agent()} detail={m.free_subagents_free_agent_desc()}>
			{#snippet control({ labelId, detailId })}
				<Switch
					checked={view.settings.freeAgent}
					disabled={busy}
					ariaLabelledBy={labelId}
					ariaDescribedBy={detailId}
					onChange={(checked) => void run(
						m.stg_roles_sub_rule_saved(),
						() => freeModelsStore.setSettings({ freeAgent: checked }),
						() => freeModelsStore.setSettings({ freeAgent: !checked })
					)}
				/>
			{/snippet}
		</SettingsRow>
	{/if}

	{#if rules}
		<SettingsRow
			label={m.stg_roles_sub_choice()}
			detail={mode === 'on' ? m.subagent_model_mode_on_desc() : mode === 'eval' ? m.subagent_model_mode_eval_desc() : m.subagent_model_mode_off_desc()}
		>
			{#snippet control({ labelId })}
				<Segmented
					boxed
					ariaLabelledBy={labelId}
					disabled={busy}
					options={[
						{ value: 'off', label: m.stg_roles_sub_no() },
						{ value: 'eval', label: m.stg_roles_sub_eval() },
						{ value: 'on', label: m.stg_roles_sub_yes() }
					]}
					value={mode}
					onChange={(next) => saveRules({ perCallModel: next as Mode })}
				/>
			{/snippet}
		</SettingsRow>

		{#if mode !== 'off'}
			{@const some = rules.perCallModelAllow.length > 0}
			<SettingsRow label={m.stg_roles_sub_among()} detail={some ? m.stg_roles_sub_some_desc() : m.stg_roles_sub_all_desc()}>
				{#snippet control({ labelId })}
					<Segmented
						boxed
						ariaLabelledBy={labelId}
						disabled={busy || approved.length === 0}
						options={[{ value: 'all', label: m.stg_roles_sub_all() }, { value: 'some', label: m.stg_roles_sub_some() }]}
						value={some ? 'some' : 'all'}
						onChange={(next) => saveRules({ perCallModelAllow: next === 'some' ? approved : [] })}
					/>
				{/snippet}
				{#snippet below()}
					{#if some}
						<div class="allow">
							{#each approved as selector (selector)}
								{@const on = rules!.perCallModelAllow.includes(selector)}
								<button type="button" role="checkbox" aria-checked={on} class="ui-chip" aria-pressed={on} disabled={busy} onclick={() => toggleAllowed(selector)}>
									<ProviderLogo provider={selector.split('/')[0]} size={12} />
									{modelName(selector)}
									{#if on}<IconCheck />{/if}
								</button>
							{/each}
						</div>
					{/if}
				{/snippet}
			</SettingsRow>
			<p class="info">{m.stg_roles_sub_only_open()}</p>
			<SettingsRow label={m.stg_roles_sub_effort()} detail={m.stg_roles_sub_effort_desc()}>
				{#snippet control({ labelId })}
					<Segmented
						boxed
						ariaLabelledBy={labelId}
						disabled={busy}
						options={EFFORTS.map(([value, label]) => ({ value, label: label() }))}
						value={rules!.maxEffort as (typeof EFFORTS)[number][0]}
						onChange={(next) => saveRules({ maxEffort: next })}
					/>
				{/snippet}
			</SettingsRow>
		{/if}

		<SettingsRow
			label={m.stg_roles_sub_cap()}
			detail={capSupport === 'configurable' ? m.subagent_model_cap_effort_desc()
				: capSupport === 'fixed' ? m.subagent_model_cap_effort_fixed()
				: capSupport === 'none' ? m.subagent_model_cap_effort_unavailable()
				: m.subagent_model_cap_effort_unknown()}
		>
			{#snippet control({ labelId, detailId })}
				{#if capSupport === 'configurable'}
					<Switch
						checked={rules!.capEffortAtParent ?? true}
						disabled={busy}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(checked) => saveRules({ capEffortAtParent: checked })}
					/>
				{/if}
			{/snippet}
		</SettingsRow>
	{/if}
</div>

<ConfirmDialog
	open={unpin !== null}
	title={m.stg_roles_sub_unpin()}
	message={unpin ? m.subagent_model_override_confirm({ agent: unpin.agent }) : ''}
	confirmLabel={m.subagent_model_override_confirm_yes()}
	onConfirm={() => {
		const target = unpin;
		unpin = null;
		if (!target) return;
		void run(
			m.stg_roles_sub_rule_saved(),
			() => invoke('remove_agent_model_override', { agent: target.agent }),
			() => invoke('set_agent_model_override', { agent: target.agent, model: target.model })
		);
	}}
	onCancel={() => (unpin = null)}
/>

<style>
	.subagents { display: flex; flex-direction: column; border-top: 1px solid var(--line); padding-top: 12px; }
	.head { display: flex; flex-direction: column; gap: 2px; }
	.head strong { font-size: var(--text-body); font-weight: 600; }
	.head small, .info { color: var(--ink-muted); font-size: var(--text-label); }
	.info { margin: 8px 0 0; }
	ul { margin: 6px 0 0; padding: 0; list-style: none; }
	li { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 7px 0; }
	.who { display: flex; flex-direction: column; min-width: 0; }
	.who b { font-size: var(--text-body); font-weight: 550; }
	.who small { color: var(--ink-muted); font-size: var(--text-caption); }
	.model { display: flex; align-items: center; gap: 7px; min-width: 0; color: var(--ink-muted); font-size: var(--text-label); }
	.model span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.allow { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 10px; }
	.error { display: flex; align-items: center; gap: 6px; margin: 8px 0 0; color: var(--danger); font-size: var(--text-label); }
</style>
