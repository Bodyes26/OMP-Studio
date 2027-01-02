<!--
  Aggiornamento guidato del server (R-MI-104): in vista quando il server e'
  indietro, altrimenti chiuso in un gruppo. Studio non esegue nulla sul server.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { studioUpdaterStore, formatVersion } from '#lib/stores/studioUpdater.svelte.ts';
	import { IconCopy } from '#lib/icons.ts';
	import Fold from './Fold.svelte';
	import { SERVER_UPDATE_COMMAND, serverUpdate } from './serverUpdate.ts';

	let copied = $state('');
	let error = $state('');

	const status = $derived(remoteStore.status);
	const update = $derived(serverUpdate(status.relayVersion, studioUpdaterStore.currentVersion));
	/** Protocollo troppo vecchio: l'avviso lo da' gia' la sezione, qui serve il comando. */
	const required = $derived(status.connection === 'incompatible' && status.updateNeeded === 'relay');
	const prompt = $derived(m.stg_devices_server_update_prompt({
		command: SERVER_UPDATE_COMMAND,
		url: `${(status.relayUrl ?? '').replace(/\/+$/, '')}/healthz`
	}));

	async function copy(text: string, what: string): Promise<void> {
		error = '';
		try {
			await navigator.clipboard.writeText(text);
			copied = what;
			setTimeout(() => { if (copied === what) copied = ''; }, 1600);
		} catch {
			error = m.devices_copy_failed();
		}
	}
</script>

{#snippet guide()}
	<p class="dv-text">{m.stg_devices_server_update_text()}</p>
	<div class="dv-command">
		<code>{SERVER_UPDATE_COMMAND}</code>
		<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(SERVER_UPDATE_COMMAND, 'command')}>
			<IconCopy />{copied === 'command' ? m.devices_copied() : m.stg_devices_server_update_copy()}
		</button>
	</div>
	<div class="dv-actions">
		<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(prompt, 'agent')}>
			<IconCopy />{copied === 'agent' ? m.devices_copied() : m.stg_devices_server_update_copy_agent()}
		</button>
	</div>
	<p class="dv-text">{m.stg_devices_server_update_note()}</p>
	{#if error}<p class="dv-error" role="alert">{error}</p>{/if}
{/snippet}

{#if update || required}
	<div class="update" data-testid="server-update">
		{#if update && !required}
			<strong role="status">
				{update.to
					? m.stg_devices_server_update_available({ from: formatVersion(update.from), to: update.to })
					: m.stg_devices_server_update_nightly({ from: formatVersion(update.from, { compact: true }) })}
			</strong>
		{/if}
		{@render guide()}
	</div>
{:else}
	<Fold title={m.stg_devices_server_update_title()}>{@render guide()}</Fold>
{/if}

<style>
	.update { display: flex; flex-direction: column; gap: var(--space-3); padding: 12px 0; border-block: 1px solid var(--line); }
	strong { font-size: var(--text-body); font-weight: 550; }
</style>
