<!--
  Dettaglio di un telefono (R-MI-52): stato e disconnessione.

  I telefoni si collegano al relay, non direttamente a questa macchina: quello
  che Studio sa è se il relay è raggiungibile e se il dispositivo è in linea.
  «Disconnetti» passa dall'host abbinato al relay (`remote_revoke_device`), che
  revoca solo i telefoni legati a questo computer.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import type { DeviceInfo } from '$remote-protocol';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import type { HostPhone } from '#lib/remote/bridge.ts';

	let { client, name }: { client: DeviceInfo | null; name: string } = $props();

	const relayConnected = $derived(remoteStore.status.connection === 'connected');
	const present = $derived(client !== null);
	const online = $derived(relayConnected && remoteStore.status.clients.some((item) => item.id === client?.id));

	// R-REM-39: abilitazione preventiva e revocabile della cattura della sola
	// finestra di Studio, per questo singolo telefono.
	let phones = $state<HostPhone[]>([]);
	let savingPermission = $state(false);
	let permissionError = $state('');
	const hostPhone = $derived(client ? phones.find((phone) => phone.id === client.id) ?? null : null);

	$effect(() => {
		if (!client) {
			phones = [];
			return;
		}
		void loadPhones();
	});

	async function loadPhones(): Promise<void> {
		const list = await remoteStore.listPhones();
		if (list) phones = list;
	}

	async function toggleCapture(allowed: boolean): Promise<void> {
		const phone = hostPhone;
		if (!phone || savingPermission) return;
		savingPermission = true;
		permissionError = '';
		const ok = await remoteStore.setCapturePermission(phone.id, allowed);
		if (ok) {
			phones = phones.map((row) => (row.id === phone.id ? { ...row, captureAllowed: allowed } : row));
		} else {
			permissionError = remoteStore.actionError ?? m.devices_generic_error();
		}
		savingPermission = false;
	}

	let confirming = $state(false);
	/** Disconnessione in volo: il dialogo lo dice e si chiude solo con l'esito (R-MI-88). */
	let pending = $state(false);
	let error = $state('');

	async function disconnect(): Promise<void> {
		if (pending) return;
		const device = client;
		if (!device) {
			confirming = false;
			return;
		}
		error = '';
		pending = true;
		try {
			const ok = await remoteStore.revokeDevice(device.id);
			// Si chiude solo con l'esito positivo: un errore lascia la domanda
			// aperta, cosi' si puo' riprovare (R-MI-88).
			if (ok) confirming = false;
			// Lo store rilegge lo stato: se il telefono è sparito dai client la vista
			// resta su questa riga (con «non in linea»), non su un dettaglio vuoto.
			else error = remoteStore.actionError ?? m.devices_generic_error();
		} finally {
			pending = false;
		}
	}
</script>

<div class="device-detail">
	<h5>{name || m.devices_phone()}</h5>

	<div class="status-lines">
		<span class="status-line">
			<StatusMark status={online ? 'completed' : 'pending'} />
			<span>{online ? m.devices_online() : m.devices_offline()}</span>
		</span>
		<span class="status-line">
			<span class="fact">{m.devices_relay_status()}</span>
			<span>{relayConnected ? m.devices_relay_connected() : m.devices_relay_not_connected()}</span>
		</span>
		{#if remoteStore.status.relayUrl}
			<span class="status-line">
				<span class="fact">{m.devices_server_label()}</span>
				<span class="mono">{remoteStore.status.relayUrl}</span>
			</span>
		{/if}
		{#if hostPhone}
			<div class="capture-permission">
				<div class="capture-row">
					<span class="fact">{m.phone_capture_title()}</span>
					<Switch
						checked={hostPhone.captureAllowed}
						disabled={savingPermission}
						label={m.phone_capture_enable()}
						onChange={(allowed) => void toggleCapture(allowed)}
					/>
				</div>
				<p class="hint">{m.phone_capture_hint()}</p>
				{#if permissionError}
					<p class="field-error" role="alert">{permissionError}</p>
				{/if}
			</div>
		{/if}
	</div>

	<div class="actions">
		{#if present}
			<button type="button" class="ui-button ui-button-danger" disabled={pending} onclick={() => (confirming = true)}>
				{m.devices_disconnect()}
			</button>
		{/if}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => void remoteStore.openMachinesWindow()}>
			{m.devices_open_machines()}
		</button>
	</div>

	{#if error}
		<p class="field-error" role="alert">{error}</p>
	{:else if !present}
		<p class="hint">{m.devices_phone_gone()}</p>
	{/if}
</div>

<ConfirmDialog
	open={confirming}
	title={m.devices_disconnect_title()}
	message={m.devices_disconnect_message({ name: name || m.devices_phone() })}
	confirmLabel={pending ? m.tm_devices_disconnecting() : m.devices_disconnect()}
	tone="danger"
	confirmDisabled={pending}
	onCancel={() => { if (!pending) confirming = false; }}
	onConfirm={() => void disconnect()}
>
	{#if pending}
		<p class="pending-line" role="status"><StatusMark status="running" /> {m.tm_devices_disconnecting()}</p>
	{:else if error}
		<p class="field-error" role="alert">{error}</p>
	{/if}
</ConfirmDialog>

<style>
	.device-detail {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	h5 {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--ink);
	}

	.status-lines {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.status-line {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.fact {
		color: var(--ink-faint);
	}

	.mono {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.hint {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.45;
	}

	.field-error {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--danger);
		overflow-wrap: anywhere;
	}

	.pending-line {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 8px 0 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.capture-permission {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-top: 8px;
		border-top: 1px solid var(--line);
	}

	.capture-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: var(--text-caption);
	}
</style>
