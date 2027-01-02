<!--
  Impostazioni › Accesso agenti (R-AGA-01…05, R-AGA-20, R-AGA-35): interruttore
  spento di fabbrica, agenti collegati con permessi e progetti, lavori recenti.
  Il token resta nel file credenziale (0600): qui compare solo il suo percorso.
-->
<script lang="ts">
	import './devices/devices.css';
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { agentAccessStore } from '#lib/agentAccess/store.svelte.ts';
	import type { AgentScope } from '#lib/agentAccess/protocol.ts';
	import { agentControl } from '#lib/agentAccess/control.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { IconPlus, IconRoleAdvisor, IconShieldOff } from '#lib/icons.ts';
	import SettingsPage from './parts/SettingsPage.svelte';
	import Fold from './devices/Fold.svelte';
	import AgentRow from './agent-access/AgentRow.svelte';
	import AgentJobs from './agent-access/AgentJobs.svelte';
	import AgentDemo from './agent-access/AgentDemo.svelte';
	import AgentWizard from './agent-access/AgentWizard.svelte';
	import { LEVEL_SCOPES } from './agent-access/agentSetup.ts';

	let wizard = $state(false);
	let open = $state('');
	let confirmingOff = $state(false);
	/** Tempo in volo: si dice quale operazione prima dell'esito (R-MI-88). */
	let switching = $state(false);

	const status = $derived(agentAccessStore.status);
	const clients = $derived(status?.clients ?? []);

	/** Chat condotte da un agente: spegnendo tornano all'utente (R-AGA-25, R-AGA-26). */
	function ledCount(): number {
		const owned = agentControl.ownedEntries().filter((entry) => clients.some((client) => client.id === entry.clientId && client.scopes.includes('answer')));
		return owned.length;
	}

	onMount(() => {
		void agentAccessStore.load();
	});

	async function toggle(enabled: boolean): Promise<void> {
		if (switching) return;
		if (!enabled) {
			if (ledCount() > 0) {
				confirmingOff = true;
				return;
			}
		}
		await apply(enabled);
	}

	async function apply(enabled: boolean): Promise<void> {
		if (switching) return;
		confirmingOff = false;
		switching = true;
		try {
			await agentAccessStore.setEnabled(enabled);
		} finally {
			switching = false;
		}
	}

	const banner = $derived.by(() => {
		if (!status) return null;
		if (!status.supported) return { tone: 'off', icon: IconShieldOff, title: m.stg_agents_off(), text: m.agent_access_unsupported(), retry: false };
		if (!status.enabled) return { tone: 'off', icon: IconShieldOff, title: m.stg_agents_off(), text: m.stg_agents_off_text(), retry: false };
		if (!status.listening) {
			return { tone: 'err', icon: IconRoleAdvisor, title: m.stg_agents_failed(), text: m.stg_agents_failed_text({ error: status.lastError ?? '—' }), retry: true };
		}
		return {
			tone: 'on',
			icon: IconRoleAdvisor,
			title: m.stg_agents_on(),
			text: `${m.stg_agents_on_text()} ${m.agent_access_listening({ path: status.socketPath })}`,
			retry: false
		};
	});

	function finish(clientId: string | null): void {
		wizard = false;
		if (clientId) open = clientId;
	}
</script>

<SettingsPage section="agentAccess">
	{#snippet actions()}
		{#if !wizard}
			<button type="button" class="ui-button ui-button-primary" onclick={() => { wizard = true; open = ''; }}><IconPlus />{m.stg_agents_connect()}</button>
		{/if}
	{/snippet}

	{#if wizard}
		<AgentWizard onClose={finish} />
	{:else if clients.length === 0 && agentAccessStore.jobs.length === 0}
		<div class="hello">
			<h3>{m.stg_agents_hello_title()}</h3>
			<p>{m.stg_agents_hello_text()}</p>
			<small>{m.stg_agents_example()}</small>
			<AgentDemo />
			<div class="dv-actions">
				<button type="button" class="ui-button ui-button-primary" onclick={() => (wizard = true)}>{m.stg_agents_connect()}</button>
				<small>{m.stg_agents_hello_off()}</small>
			</div>
		</div>
	{:else}
		{#if banner}
			<div class="power {banner.tone}" aria-busy={switching}>
				<span class="glyph"><banner.icon /></span>
				<span class="copy">
					<strong>{switching ? m.tm_devices_applying() : banner.title}</strong>
					<small>{banner.text}</small>
				</span>
				{#if banner.retry}
					<button type="button" class="ui-button ui-button-secondary" disabled={switching} onclick={() => void apply(true)}>{m.stg_agents_retry()}</button>
				{/if}
				<button
					type="button"
					class="ui-button"
					class:ui-button-primary={!status?.enabled}
					class:ui-button-secondary={status?.enabled}
					role="switch"
					aria-checked={status?.enabled ?? false}
					aria-label={m.agent_access_enable()}
					disabled={!status?.supported || agentAccessStore.busy || switching}
					onclick={() => void toggle(!(status?.enabled ?? false))}
				>
					{status?.enabled ? m.stg_agents_off() : m.agent_access_enable()}
				</button>
			</div>
		{/if}

		{#if agentAccessStore.error}<p class="dv-error" role="alert">{agentAccessStore.error}</p>{/if}

		<section class="agents" aria-labelledby="agents-title">
			<h3 id="agents-title">{m.stg_agents_agents()}</h3>
			{#if clients.length === 0}
				<p class="dv-text">{m.stg_agents_none()}</p>
			{:else}
				{#each clients as client (client.id)}
					<AgentRow
						{client}
						adapterPath={status?.adapterPath ?? ''}
						open={open === client.id}
						onToggle={() => { open = open === client.id ? '' : client.id; }}
					/>
				{/each}
			{/if}
		</section>

		<AgentJobs />

		<Fold title={m.stg_agents_how()} meta={m.stg_agents_how_meta()}>
			<AgentDemo />
		</Fold>
	{/if}
</SettingsPage>

<ConfirmDialog
	open={confirmingOff}
	title={m.stg_agents_disable_title()}
	message={m.stg_agents_disable_text({ count: ledCount() })}
	confirmLabel={m.stg_agents_disable_confirm()}
	tone="danger"
	onConfirm={() => void apply(false)}
	onCancel={() => (confirmingOff = false)}
/>

<style>
	.hello { display: flex; flex-direction: column; gap: var(--space-3); max-width: 720px; }
	.hello h3 { margin: 0; font-size: 17px; font-weight: 600; }
	.hello p { margin: 0; color: var(--ink-muted); font-size: var(--text-body); line-height: 1.55; }
	.hello small { color: var(--ink-faint); font-size: var(--text-caption); }
	.power { display: flex; flex-wrap: wrap; align-items: center; gap: 13px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); }
	.power .glyph { display: inline-flex; color: var(--ink-faint); --icon-size: 20px; }
	.power.on .glyph { color: var(--brand-ink); }
	.power.err { border-color: var(--warn); }
	.power.err .glyph { color: var(--warn); }
	.power .copy { flex: 1; min-width: 180px; }
	.power strong, .power small { display: block; }
	.power strong { font-size: var(--text-body); font-weight: 600; }
	.power small { margin-top: 2px; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.45; overflow-wrap: anywhere; }
	.agents h3 { margin: 0; padding-bottom: 6px; border-bottom: 1px solid var(--line-strong); font-size: var(--text-md); font-weight: 600; }
	.agents > .dv-text { padding-top: 10px; }
</style>
