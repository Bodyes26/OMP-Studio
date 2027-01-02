<!--
  Come collegare l'agente: un prompt da incollargli, oppure il comando (o la
  configurazione) da usare a mano, e il percorso del file credenziale. Il token
  non compare mai (R-AGA-03).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { AgentAccessClient } from '#lib/agentAccess/store.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Select from '#lib/ui/Select.svelte';
	import { IconBraces, IconCheck, IconCopy, IconQuestion, IconTerminal } from '#lib/icons.ts';
	import { kindOf, setupCommand, type AgentKind } from './agentSetup.ts';

	let { client, adapterPath }: { client: AgentAccessClient; adapterPath: string } = $props();

	let kind = $state<AgentKind>(untrack(() => kindOf(client.name)));
	let way = $state<'prompt' | 'command'>('prompt');
	let copied = $state('');

	const other = $derived(kind === 'other');
	const name = $derived(other ? m.stg_agents_your_agent() : client.name);
	const command = $derived(setupCommand(kind, adapterPath, client.credentialPath));
	const prompt = $derived(
		[
			m.stg_agents_prompt_intro(),
			m.stg_agents_prompt_node(),
			other ? m.stg_agents_prompt_add() : m.stg_agents_prompt_run(),
			command,
			m.stg_agents_prompt_rest()
		].join('\n\n')
	);
	const text = $derived(way === 'prompt' ? prompt : command);
	const copyLabel = $derived(
		way === 'prompt' ? m.stg_agents_copy_prompt() : other ? m.stg_agents_copy_config() : m.stg_agents_copy_command()
	);

	async function copy(value: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(value);
			copied = value;
		} catch {
			// Appunti non disponibili: il testo resta selezionabile a mano.
		}
	}
</script>

<div class="connect">
	<div class="bar">
		<Select
			ariaLabel={m.stg_agents_step_agent()}
			width="160px"
			value={kind}
			options={[
				{ value: 'hermes' as const, label: 'Hermes' },
				{ value: 'claude' as const, label: 'Claude Code' },
				{ value: 'codex' as const, label: 'Codex' },
				{ value: 'other' as const, label: m.stg_agents_other() }
			]}
			onChange={(value) => { kind = value; }}
		/>
		<Segmented
			boxed
			ariaLabel={m.stg_agents_way()}
			value={way}
			options={[
				{ value: 'prompt' as const, label: m.stg_agents_way_prompt(), leading: IconQuestion },
				{ value: 'command' as const, label: other ? m.stg_agents_way_config() : m.stg_agents_way_command(), leading: other ? IconBraces : IconTerminal }
			]}
			onChange={(value) => { way = value; }}
		/>
		<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(text)}>
			{#if copied === text}<IconCheck />{m.agent_access_copied()}{:else}<IconCopy />{copyLabel}{/if}
		</button>
	</div>
	<p>
		{way === 'prompt' ? m.stg_agents_prompt_text({ name }) : other ? m.stg_agents_config_text() : m.stg_agents_command_text()}
	</p>
	<pre>{text}</pre>
	<div class="credential">
		<span>{m.stg_agents_credential()}</span>
		<code>{client.credentialPath}</code>
		<button type="button" class="ui-button ui-button-ghost" onclick={() => void copy(client.credentialPath)}>
			{copied === client.credentialPath ? m.agent_access_copied() : m.agent_access_copy_path()}
		</button>
	</div>
</div>

<style>
	.connect { display: flex; flex-direction: column; gap: var(--space-2); }
	.bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	p, span { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	pre { margin: 0; padding: 10px 12px; border-radius: var(--radius-md); background: var(--bg-sunken); font-family: var(--font-mono); font-size: var(--text-caption); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; user-select: all; }
	.credential { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	code { font-family: var(--font-mono); font-size: var(--text-caption); overflow-wrap: anywhere; user-select: all; }
</style>
