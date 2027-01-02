<!-- Chi usa i modelli gratuiti: una card selezionabile per ogni lavoro (FREE-005, FREE-021). -->
<script lang="ts">
	import type { Component } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { FreeModelsView } from '#lib/freeModels/types.ts';
	import {
		IconAgent,
		IconCheck,
		IconCircleAlert,
		IconInfo,
		IconRoleAdvisor,
		IconRoleSmol,
		IconScanEye,
		IconSchedule,
		IconSparkles,
		IconTasks,
		IconTelescope
	} from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { changeSettings, setSubagent, usageMessage } from './actions.ts';

	let { view }: { view: FreeModelsView } = $props();

	const BUNDLED: Record<string, { icon: Component; detail: () => string }> = {
		scout: { icon: IconTelescope, detail: m.stg_free_use_scout },
		sonic: { icon: IconRoleSmol, detail: m.stg_free_use_sonic },
		task: { icon: IconTasks, detail: m.stg_free_use_task },
		reviewer: { icon: IconScanEye, detail: m.stg_free_use_reviewer },
		'security-reviewer': { icon: IconRoleAdvisor, detail: m.stg_free_use_security }
	};

	const title = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replaceAll('-', ' ');

	const cards = $derived([
		{
			id: '+agent',
			icon: IconSparkles,
			name: m.stg_free_use_agent_title(),
			detail: m.stg_free_use_agent(),
			on: view.settings.freeAgent,
			toggle: () =>
				changeSettings(usageMessage(m.stg_free_use_agent_title(), !view.settings.freeAgent), (current) => ({
					freeAgent: !current.freeAgent
				}))
		},
		...view.agents.map((agent) => {
			const known = agent.bundled ? BUNDLED[agent.name] : undefined;
			const on = view.settings.subagentOverrides.includes(agent.name);
			return {
				id: agent.name,
				icon: known?.icon ?? IconAgent,
				name: title(agent.name),
				detail: known?.detail() ?? m.stg_free_use_custom(),
				on,
				toggle: () => setSubagent(agent.name, title(agent.name), !on)
			};
		}),
		{
			id: '+background',
			icon: IconSchedule,
			name: m.stg_free_use_background_title(),
			detail: m.stg_free_use_background(),
			on: view.settings.background,
			toggle: () =>
				changeSettings(usageMessage(m.stg_free_use_background_title(), !view.settings.background), (current) => ({
					background: !current.background
				}))
		}
	]);

	const tiny = $derived(view.config?.tiny.join(', ') || 'tiny');
</script>

<p class="lead">
	{m.stg_free_uses_desc()}
	<button type="button" class="link" onclick={() => settingsStore.openSection('roles')}>{m.stg_free_see_roles()}</button>
</p>
{#if view.settings.enabled && view.pool.length === 0}
	<p class="note"><IconInfo /><span>{m.stg_free_uses_none_ready()}</span></p>
{/if}
<div class="cards" role="group" aria-label={m.stg_free_uses_title()}>
	{#each cards as card (card.id)}
		<button type="button" role="checkbox" aria-checked={card.on} class="card" onclick={() => void card.toggle()}>
			<span class="glyph" aria-hidden="true"><card.icon /></span>
			<span class="copy">
				<b>{card.name}</b>
				<small>{card.detail}</small>
			</span>
			<span class="box" aria-hidden="true">{#if card.on}<IconCheck />{/if}</span>
		</button>
	{/each}
</div>
<p class="foot">{m.stg_free_uses_fallback({ tiny })}</p>
{#if view.settings.background && view.config?.tinyInPool}
	<p class="note"><IconCircleAlert /><span>{m.free_tiny_overlap_note()}</span></p>
{/if}
{#if view.config && view.config.perCallModel !== 'off'}
	<p class="note"><IconCircleAlert /><span>{m.free_subagents_per_call_note({ mode: view.config.perCallModel })}</span></p>
{/if}

<style>
	.lead { margin: 10px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.55; }
	.link { padding: 0; margin-left: 8px; border: 0; background: none; color: var(--brand-ink); font: inherit; cursor: pointer; }
	.link:hover { text-decoration: underline; }
	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 9px; margin: 13px 0 11px; }
	.card {
		display: flex; align-items: flex-start; gap: 12px; min-height: 80px; padding: 13px 14px;
		border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised);
		color: var(--ink); font: inherit; text-align: left; cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}
	.card:hover { background: var(--bg-hover); }
	.card[aria-checked='true'] { border-color: transparent; background: color-mix(in oklab, var(--brand) 14%, transparent); }
	.glyph { display: inline-flex; margin-top: 1px; color: var(--ink-muted); --icon-size: 17px; }
	[aria-checked='true'] .glyph { color: var(--brand-ink); }
	.copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
	b { font-size: var(--text-label); font-weight: 550; line-height: 1.35; }
	small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.4; }
	.box {
		display: grid; place-items: center; flex: none; width: 15px; height: 15px;
		border: 1.5px solid var(--line-strong); border-radius: var(--radius-sm); --icon-size: 11px;
	}
	[aria-checked='true'] .box { border-color: var(--brand); background: var(--brand); color: var(--bg-base); }
	.foot { margin: 0; max-width: 640px; color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.5; }
	.note { display: flex; gap: 8px; margin: 10px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; --icon-size: 14px; }
	.note :global(svg) { flex: none; margin-top: 2px; color: var(--warn); }
	:global(:root[data-animations='false']) .card { transition: none; }
</style>
