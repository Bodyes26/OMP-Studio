<!--
  Cosa non va, in testa alla pagina: ogni avviso dice il problema e porta al
  punto dove si risolve.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { ompSync } from '#lib/backend/ompSync.svelte.ts';
	import OutcomeRow from '#lib/ui/OutcomeRow.svelte';
	import { IconWarning } from '#lib/icons.ts';
	import KeyMissing from './KeyMissing.svelte';
	import { isStale } from './deviceStatus.ts';

	let { now, onOpen, onRepair }: {
		now: number;
		/** Apre un nodo della mappa: id di un computer o `server`. */
		onOpen: (id: string) => void;
		onRepair: () => void;
	} = $props();

	interface Alert {
		id: string;
		title: string;
		text: string;
		action: { label: string; run: () => void } | null;
	}

	const alerts = $derived.by(() => {
		const list: Alert[] = [];
		const server = (id: string, title: string, text: string): Alert => ({
			id, title, text, action: { label: m.stg_devices_open_server(), run: () => onOpen('server') }
		});
		const remote = remoteStore.status;
		if (remote.relayUrl && remote.connection === 'waiting') {
			list.push(server('down', m.stg_devices_alert_server_down(), remote.lastError ?? m.stg_devices_alert_server_down_text()));
		} else if (remote.connection === 'revoked') {
			list.push({
				id: 'revoked', title: m.stg_devices_alert_revoked(), text: m.stg_devices_alert_revoked_text(),
				action: { label: m.stg_devices_repair(), run: onRepair }
			});
		} else if (remote.connection === 'incompatible') {
			const version = remote.relayVersion ?? '—';
			list.push(server('incompatible', m.stg_devices_alert_update_server(),
				remote.updateNeeded === 'studio' ? m.devices_relay_update_studio({ version }) : m.devices_relay_update_relay({ version })));
		}
		// Server configurato che non dichiara il ponte fra computer (R-MI-56).
		if (remote.relayUrl && linkStore.status.enabled && !linkStore.status.relayUrl) {
			list.push(server('channel', m.stg_devices_alert_no_channel(), m.stg_devices_alert_no_channel_text()));
		}
		for (const peer of linkStore.status.peers) {
			const open = { label: m.stg_devices_open(), run: () => onOpen(peer.id) };
			if (peer.online && !peer.compatible) {
				list.push({ id: `old-${peer.id}`, title: m.stg_devices_alert_incompatible({ name: peer.name }), text: m.stg_devices_alert_incompatible_text(), action: open });
			}
			if (isStale(peer, now)) {
				list.push({ id: `stale-${peer.id}`, title: m.stg_devices_alert_stale({ name: peer.name }), text: m.stg_devices_alert_stale_text(), action: open });
			}
			if (ompSync.conflicts.some((conflict) => conflict.machine === peer.id)) {
				list.push({ id: `conflict-${peer.id}`, title: m.stg_devices_alert_conflicts({ name: peer.name }), text: m.stg_devices_alert_conflicts_text(), action: open });
			}
			if (ompSync.errors[peer.id]) {
				list.push({ id: `sync-${peer.id}`, title: m.stg_devices_alert_sync_error({ name: peer.name }), text: ompSync.errors[peer.id], action: open });
			}
		}
		return list;
	});
</script>

<div class="alerts">
	<KeyMissing />

	<!-- R-MI-79: un guasto del collegamento resta in vista finche' non si archivia. -->
	{#if linkStore.error}
		<OutcomeRow tone="error" title={linkStore.error} onDismiss={() => linkStore.clearError()} />
	{/if}
	{#if ompSync.errors.local}
		<p class="dv-error" role="alert">{ompSync.errors.local}</p>
	{/if}

	{#each alerts as alert (alert.id)}
		<div class="alert" role="status">
			<IconWarning />
			<div><strong>{alert.title}</strong><small>{alert.text}</small></div>
			{#if alert.action}
				<button type="button" class="ui-button ui-button-secondary" onclick={alert.action.run}>{alert.action.label}</button>
			{/if}
		</div>
	{/each}
</div>

<style>
	.alerts { display: flex; flex-direction: column; gap: var(--space-2); }
	.alerts:empty { display: none; }
	.alert { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--bg-raised); }
	.alert > :global(svg) { flex: none; color: var(--warn); }
	.alert div { flex: 1; min-width: 0; }
	strong, small { display: block; }
	strong { font-size: var(--text-label); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-label); line-height: 1.45; overflow-wrap: anywhere; }
</style>
