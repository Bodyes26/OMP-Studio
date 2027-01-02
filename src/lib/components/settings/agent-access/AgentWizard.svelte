<!-- Collega un agente: quale, cosa puo' fare, come collegarlo; poi si aspetta il primo contatto. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { agentAccessStore, type AgentAccessStatus } from '#lib/agentAccess/store.svelte.ts';
	import type { AgentScope } from '#lib/agentAccess/protocol.ts';
	import { IconArrowLeft, IconCheck, IconLoader } from '#lib/icons.ts';
	import AgentRights from './AgentRights.svelte';
	import AgentConnect from './AgentConnect.svelte';
	import AgentIcon from './AgentIcon.svelte';
	import { LEVEL_SCOPES, type AgentKind } from './agentSetup.ts';

	let { onClose }: {
		/** Chiude la procedura; `clientId` e' l'agente da lasciare aperto. */
		onClose: (clientId: string | null) => void;
	} = $props();

	const kinds: { id: AgentKind; name: string }[] = [
		{ id: 'hermes', name: 'Hermes' },
		{ id: 'claude', name: 'Claude Code' },
		{ id: 'codex', name: 'Codex' },
		{ id: 'other', name: '' }
	];

	let step = $state(0);
	let kind = $state<AgentKind | null>(null);
	let name = $state('');
	let scopes = $state<AgentScope[]>([...LEVEL_SCOPES.work]);
	let projects = $state<string[]>([]);
	let allProjects = $state(false);
	let madeId = $state<string | null>(null);

	const client = $derived(agentAccessStore.status?.clients.find((item) => item.id === madeId) ?? null);
	const connected = $derived(Boolean(client?.lastUsedAt));
	const steps = $derived([m.stg_agents_step_agent(), m.stg_agents_step_rights(), m.stg_agents_step_connect()]);

	function choose(next: AgentKind, base: string): void {
		kind = next;
		const taken = new Set(agentAccessStore.status?.clients.map((item) => item.name));
		let candidate = base;
		for (let index = 2; candidate && taken.has(candidate); index += 1) candidate = `${base} ${index}`;
		name = candidate;
	}

	async function create(): Promise<void> {
		// Collegare un agente con l'accesso spento non servirebbe a niente.
		if (!agentAccessStore.status?.enabled) await agentAccessStore.setEnabled(true);
		const created = await agentAccessStore.createClient(name.trim(), scopes, projects, allProjects);
		if (!created) return;
		madeId = created.id;
		step = 2;
	}

	// Il primo contatto non manda un evento proprio: si rilegge lo stato senza
	// passare da `load`, che bloccherebbe i controlli a ogni giro.
	$effect(() => {
		if (step !== 2 || connected) return;
		const timer = window.setInterval(() => {
			void invoke<AgentAccessStatus>('agent_access_status').then((status) => { agentAccessStore.status = status; }).catch(() => {});
		}, 3000);
		return () => window.clearInterval(timer);
	});
</script>

<div class="wizard">
	{#if connected && client}
		<span class="ok"><IconCheck /></span>
		<h4 role="status">{m.stg_agents_linked({ name: client.name })}</h4>
		<p>{m.stg_agents_try()}</p>
		<div><button type="button" class="ui-button ui-button-primary" onclick={() => onClose(madeId)}>{m.stg_devices_done()}</button></div>
	{:else}
		<div class="bar">
			<button type="button" class="ui-button ui-button-ghost" onclick={() => { if (step === 1) step = 0; else onClose(madeId); }}>
				<IconArrowLeft />{madeId ? m.stg_agents_exit() : m.stg_devices_back()}
			</button>
			<h4>{m.stg_agents_wizard_title()}</h4>
		</div>
		<ol>
			{#each steps as label, index (index)}
				<li class={index < step ? 'ok' : index === step ? 'now' : ''} aria-current={index === step ? 'step' : undefined}>
					{#if index < step}<IconCheck />{:else}<b>{index + 1}</b>{/if}{label}
				</li>
			{/each}
		</ol>

		{#if step === 0}
			<h5>{m.stg_agents_which()}</h5>
			<div class="kinds" role="radiogroup" aria-label={m.stg_agents_which()}>
				{#each kinds as item (item.id)}
					<button type="button" role="radio" aria-checked={kind === item.id} onclick={() => choose(item.id, item.name)}>
						<AgentIcon kind={item.id} size={20} /><strong>{item.name || m.stg_agents_other()}</strong>
					</button>
				{/each}
			</div>
			{#if kind}
				<label>
					{m.stg_agents_studio_name()}
					<input class="ui-input" bind:value={name} maxlength="64" placeholder={m.stg_agents_name_placeholder()} />
				</label>
				<p>{m.stg_agents_name_text()}</p>
			{/if}
			<div class="next"><button type="button" class="ui-button ui-button-primary" disabled={!kind || !name.trim()} onclick={() => (step = 1)}>{m.stg_devices_continue()}</button></div>
		{:else if step === 1}
			<AgentRights {scopes} {projects} {allProjects} onChange={(nextScopes, nextProjects, nextAll) => { scopes = nextScopes; projects = nextProjects; allProjects = nextAll; }} />
			<div class="next">
				<button type="button" class="ui-button ui-button-primary" disabled={agentAccessStore.busy || !scopes.length || (!allProjects && !projects.length)} onclick={() => void create()}>
					{m.stg_agents_create()}
				</button>
			</div>
		{:else if client}
			<h5>{m.stg_agents_connect_name({ name: client.name })}</h5>
			<AgentConnect {client} adapterPath={agentAccessStore.status?.adapterPath ?? ''} />
			<p class="waiting" role="status"><IconLoader class="dv-spin" />{m.stg_agents_waiting_first({ name: client.name })}</p>
			<p>{m.stg_agents_leave_note()}</p>
		{/if}
		{#if agentAccessStore.error}<p class="error" role="alert">{agentAccessStore.error}</p>{/if}
	{/if}
</div>

<style>
	.wizard { display: flex; flex-direction: column; gap: var(--space-3); max-width: 620px; }
	h4, h5 { margin: 0; font-weight: 600; }
	h4 { font-size: var(--text-md); }
	h5 { font-size: var(--text-body); }
	p { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.bar { display: flex; align-items: center; gap: var(--space-2); }
	ol { display: flex; gap: 6px; margin: 0; padding: 0; list-style: none; }
	li { display: flex; flex: 1; align-items: center; gap: 8px; padding-top: 9px; border-top: 2px solid var(--line); color: var(--ink-faint); font-size: var(--text-label); }
	li.now { border-color: var(--brand); color: var(--ink); font-weight: 550; }
	li.ok { border-color: var(--success); color: var(--ink-muted); }
	.kinds { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; }
	.kinds button { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 13px 14px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-raised); color: var(--ink); font: inherit; font-size: var(--text-label); text-align: left; cursor: pointer; }
	.kinds button:hover { border-color: var(--line-strong); }
	.kinds button:focus-visible { box-shadow: var(--focus-wash); }
	.kinds button[aria-checked='true'] { border-color: var(--brand); background: var(--bg-active); }
	label { display: flex; flex-direction: column; gap: 5px; font-size: var(--text-label); font-weight: 500; }
	.next { display: flex; justify-content: flex-end; }
	.waiting { display: flex; align-items: center; gap: 8px; }
	.ok { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; background: var(--bg-raised); color: var(--success); --icon-size: 20px; }
	.error { color: var(--danger); overflow-wrap: anywhere; }
</style>
