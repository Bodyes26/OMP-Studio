<!-- Un agente collegato: riepilogo, e aperto permessi, progetti, collegamento e revoca. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { agentAccessStore, type AgentAccessClient } from '#lib/agentAccess/store.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { IconChevronDown, IconChevronUp, IconLoader } from '#lib/icons.ts';
	import Fold from '../devices/Fold.svelte';
	import AgentRights from './AgentRights.svelte';
	import AgentConnect from './AgentConnect.svelte';
	import AgentIcon from './AgentIcon.svelte';
	import { kindOf, levelOf } from './agentSetup.ts';

	let { client, adapterPath, open, onToggle }: {
		client: AgentAccessClient;
		adapterPath: string;
		open: boolean;
		onToggle: () => void;
	} = $props();

	const id = $props.id();
	let revoking = $state(false);
	let connectOpen = $state<boolean | null>(null);

	const summary = $derived.by(() => {
		const level = levelOf(client.scopes);
		const rights = level === 'read' ? m.stg_agents_level_read()
			: level === 'work' ? m.stg_agents_level_work()
			: level === 'all' ? m.stg_agents_level_all()
			: client.scopes.length ? m.stg_agents_custom() : m.stg_agents_no_rights();
		const where = client.allProjects ? m.stg_agents_all_projects()
			: client.projects.length === 1 ? (projectStore.projects.find((project) => project.id === client.projects[0])?.name ?? client.projects[0])
			: client.projects.length ? m.stg_agents_project_count({ count: client.projects.length })
			: m.stg_agents_no_project();
		return `${rights} · ${where}`;
	});
	const used = $derived(
		client.lastUsedAt
			? m.stg_agents_used({ when: i18n.formatDate(client.lastUsedAt, { dateStyle: 'short', timeStyle: 'short' }) })
			: m.stg_agents_to_connect()
	);
</script>

<div class="agent" class:open>
	<button type="button" class="head" aria-expanded={open} aria-controls={id} onclick={onToggle}>
		<AgentIcon kind={kindOf(client.name)} />
		<span class="copy"><strong>{client.name}</strong><small>{summary}</small></span>
		<small>{used}</small>
		{#if open}<IconChevronUp />{:else}<IconChevronDown />{/if}
	</button>
	{#if open}
		<div class="body" {id}>
			{#if !client.lastUsedAt}
				<div class="waiting" role="status"><IconLoader class="dv-spin" /><span><strong>{m.stg_agents_not_connected_title()}</strong><small>{m.stg_agents_not_connected_text()}</small></span></div>
			{/if}
			<AgentRights
				scopes={client.scopes}
				projects={client.projects}
				allProjects={client.allProjects}
				disabled={agentAccessStore.busy}
				confirmName={client.name}
				onChange={(scopes, projects, all) => void agentAccessStore.updateClient(client.id, scopes, projects, all)}
			/>
			<Fold
				title={m.stg_agents_connection()}
				meta={m.stg_agents_connection_meta()}
				bind:open={() => connectOpen ?? !client.lastUsedAt, (value) => { connectOpen = value; }}
			>
				<AgentConnect {client} {adapterPath} />
			</Fold>
			<div><button type="button" class="ui-button ui-button-danger" disabled={agentAccessStore.busy} onclick={() => (revoking = true)}>{m.stg_agents_revoke()}</button></div>
		</div>
	{/if}
</div>

<ConfirmDialog
	open={revoking}
	title={m.agent_access_revoke_title({ name: client.name })}
	message={m.agent_access_revoke_message()}
	confirmLabel={m.agent_access_revoke()}
	tone="danger"
	onConfirm={() => { revoking = false; void agentAccessStore.revokeClient(client.id); }}
	onCancel={() => (revoking = false)}
/>

<style>
	.agent { border-bottom: 1px solid var(--line); }
	.head { display: flex; align-items: center; gap: 13px; width: 100%; min-height: 56px; padding: 11px 8px; border: 0; background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	.head:hover { background: var(--bg-hover); }
	.head:focus-visible { box-shadow: var(--focus-wash); }
	.copy { flex: 1; min-width: 0; }
	.copy strong, .copy small { display: block; overflow-wrap: anywhere; }
	strong { font-size: var(--text-body); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-label); }
	.body { display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-2) 8px var(--space-3); }
	.waiting { display: flex; align-items: center; gap: 12px; }
	.waiting > :global(svg) { color: var(--brand-ink); }
	.waiting strong, .waiting small { display: block; }
</style>
