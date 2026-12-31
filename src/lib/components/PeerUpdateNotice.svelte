<!--
  «Aggiorna Studio su M» (R-MI-38, R-MI-64): l'altra macchina ha una versione
  diversa. L'avviso compare solo quando la base e' incompatibile (D5): due
  Nightly della stessa base sono un aggiornamento in corso o in attesa, e lo
  dicono con lo stato, non con «diverso da qui». Usato nelle Impostazioni e nel
  pannello del progetto.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { compareStudioVersions, needsManualUpdate, needsUpdate, peerUpdate } from '#lib/backend/peerUpdate.svelte.ts';
	import { phaseIsTerminal } from '#lib/backend/peerUpdateOperation.ts';
	import { updateCenter } from '#lib/stores/updateCenter.svelte.ts';
	import { waitReasonText } from '#lib/updates/waitReasonText.ts';
	import { studioUpdaterStore, formatVersion } from '#lib/stores/studioUpdater.svelte.ts';

	let { machineId, compact = false }: { machineId: string; compact?: boolean } = $props();

	const machine = $derived(linkStore.machineFor(machineId));
	const status = $derived(peerUpdate.statusFor(machineId));
	const own = $derived(studioUpdaterStore.currentVersion);
	const incompatible = $derived(machine ? needsUpdate(machine, own) : false);
	const needed = $derived(machine ? needsManualUpdate(machine, own) : false);
	/** Quella vecchia e' questa macchina: si aggiorna qui, non di la' (AGG-015). */
	const behindHere = $derived(incompatible && compareStudioVersions(machine?.version, own) > 0);

	const text = $derived.by(() => {
		if (!machine) return '';
		const name = machine.name;
		switch (status?.phase) {
			case 'starting':
			case 'downloading': return m.peer_update_downloading({ name });
			case 'waiting': return m.peer_update_waiting({ name, reasons: waitReasonText(status.waitingFor) });
			case 'installing': return m.peer_update_installing({ name });
			case 'failed': return m.peer_update_failed({ name, error: status.error ?? '' });
			// Esiti terminali (S2-09): nessuno dei due e' «in corso», e senza
			// una riga l'avviso resterebbe zitto su un aggiornamento tentato.
			case 'manual': return m.peer_update_manual({ name });
			case 'cancelled': return m.peer_update_cancelled({ name });
		}
		// Solo una base incompatibile e' un avviso (D5).
		return incompatible ? m.peer_update_needed({ name, version: formatVersion(machine.version, { prefix: true }) || machine.version || '' }) : '';
	});
	/**
	 * Si riprova anche dopo un esito terminale (`manual`, `cancelled`): in quei
	 * casi l'aggiornamento non e' avvenuto e senza il pulsante resterebbe solo
	 * la riga, senza modo di ritentare (S2-09).
	 */
	const canStart = $derived(needed && (!status || phaseIsTerminal(status.phase)));
</script>

{#if text || canStart}
	<div class="peer-update" class:compact role="status">
		{#if text}<span>{text}</span>{/if}
		{#if behindHere}
			<button type="button" class="ui-button ui-button-secondary" onclick={() => updateCenter.show()}>
				{m.updates_action_studio()}
			</button>
		{:else if canStart && machine}
			<button type="button" class="ui-button ui-button-secondary" onclick={() => updateCenter.show()}>
				{m.peer_update_button({ name: machine.name })}
			</button>
		{/if}
	</div>
{/if}

<style>
	.peer-update { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-size: 12px; color: var(--warn); }
	.peer-update.compact { font-size: 11px; }
</style>
