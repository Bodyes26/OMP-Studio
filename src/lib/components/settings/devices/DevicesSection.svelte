<!--
  Impostazioni › Dispositivi (R-MI-52): la mappa dei collegamenti fa da elenco e
  il dettaglio del nodo scelto sta sotto, nella stessa pagina. L'aggiunta di un
  dispositivo e la guida al server sono procedure che prendono il suo posto.
  Chip e pannello del progetto aprono un nodo con `settingsStore.openDevice`.
-->
<script lang="ts">
	import './devices.css';
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import type { HostPhone } from '#lib/remote/bridge.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { workingMachines } from '#lib/stores/workingMachines.ts';
	import { machineFeedback } from '#lib/stores/machineFeedback.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { IconMonitor, IconPhone, IconPlus } from '#lib/icons.ts';
	import SettingsPage from '../parts/SettingsPage.svelte';
	import ConnectionMap, { type MapDevice } from './ConnectionMap.svelte';
	import DeviceAlerts from './DeviceAlerts.svelte';
	import ComputerDetail from './ComputerDetail.svelte';
	import PhoneDetail from './PhoneDetail.svelte';
	import ThisComputer from './ThisComputer.svelte';
	import ServerSettings from './ServerSettings.svelte';
	import AddDevice, { type Wizard } from './AddDevice.svelte';
	import { computerStatus, phoneStatus, type DeviceMark } from './deviceStatus.ts';
	import { statusLabel } from './labels.ts';

	/** Nodo scelto: id di un dispositivo, `me` o `server`; vuoto = il primo. */
	let selected = $state('');
	let wizard = $state<Wizard | null>(null);
	let now = $state(Date.now());
	/** Revoca della macchina sostituita in volo: il dialogo lo dice (R-MI-88). */
	let replacing = $state(false);
	let replaceError = $state('');

	// «Vista l'ultima volta» dipende dal tempo.
	$effect(() => {
		const timer = window.setInterval(() => { now = Date.now(); }, 60_000);
		return () => window.clearInterval(timer);
	});

	// R-MI-49: la destinazione e' un ordine a una volta sola, consumato qui
	// cosi' riaprendo le impostazioni dal menu non ricompare.
	$effect(() => {
		const target = settingsStore.deviceTarget;
		if (!target) return;
		settingsStore.deviceTarget = null;
		wizard = null;
		selected = target.id;
	});

	$effect(() => {
		if (!settingsStore.connectionMapRequested) return;
		settingsStore.connectionMapRequested = false;
		wizard = null;
		selected = '';
	});

	const relayConnected = $derived(remoteStore.status.connection === 'connected');

	// R-REM-39: i telefoni abbinati restano visibili anche offline, cosi' il
	// permesso di cattura si abilita o revoca sempre.
	let hostPhones = $state<HostPhone[]>([]);
	$effect(() => {
		if (!relayConnected) {
			hostPhones = [];
			return;
		}
		// Rilegge anche quando cambia l'elenco dei telefoni in linea (revoca).
		void remoteStore.status.clients;
		void remoteStore.listPhones().then((list) => { if (list) hostPhones = list; });
	});
	const phones = $derived.by(() => {
		const online = remoteStore.status.clients;
		const seen = new Set(online.map((client) => client.id));
		return [
			...online.map((client) => ({ id: client.id, name: client.name, online: relayConnected })),
			...hostPhones.filter((phone) => !seen.has(phone.id)).map((phone) => ({ id: phone.id, name: phone.name, online: false }))
		];
	});

	const working = $derived.by(() => {
		const ids = workingMachines();
		for (const peer of linkStore.status.peers) {
			if (machineFeedback.activeFor(peer.id).length > 0) ids.add(peer.id);
		}
		return ids;
	});

	const home = $derived(linkStore.status.name || remoteStore.status.machineName || m.stg_devices_this_computer());

	const server = $derived.by((): { mark: DeviceMark; text: string } | null => {
		if (!remoteStore.status.relayUrl) return null;
		switch (remoteStore.status.connection) {
			case 'connected': return { mark: 'idle', text: m.stg_devices_server_connected() };
			case 'connecting': return { mark: 'down', text: m.stg_devices_server_checking() };
			case 'waiting': return { mark: 'warn', text: m.stg_devices_server_not_responding() };
			case 'revoked': return { mark: 'warn', text: m.stg_devices_server_revoked() };
			case 'incompatible': return { mark: 'warn', text: m.stg_devices_server_update() };
			case 'disabled': return { mark: 'down', text: m.stg_devices_server_off() };
			default: return { mark: 'down', text: m.stg_devices_server_unpaired() };
		}
	});

	const devices = $derived<MapDevice[]>([
		...linkStore.status.peers.map((peer): MapDevice => {
			const status = computerStatus(peer, {
				linkEnabled: linkStore.status.enabled,
				keyMissing: linkStore.status.keyMissing,
				relayReachable: linkStore.status.relayReachable,
				working: working.has(peer.id),
				now
			});
			return {
				id: peer.id,
				kind: 'computer',
				name: peer.name,
				mark: status.mark,
				text: statusLabel(status.code),
				direct: peer.route === 'direct' || !remoteStore.status.relayUrl
			};
		}),
		...phones.map((phone): MapDevice => {
			const status = phoneStatus(phone.online, { remoteEnabled: remoteStore.status.enabled, relayConnected });
			return { id: phone.id, kind: 'phone', name: phone.name, mark: status.mark, text: statusLabel(status.code), direct: false };
		})
	]);

	const current = $derived(
		selected === 'me' || selected === 'server' || devices.some((device) => device.id === selected)
			? selected
			: devices[0]?.id ?? 'me'
	);
	const currentPeer = $derived(linkStore.status.peers.find((peer) => peer.id === current) ?? null);
	const currentPhone = $derived(phones.find((phone) => phone.id === current) ?? null);

	function add(kind: Wizard['kind'] = ''): void {
		settingsStore.deviceTarget = null;
		wizard = { kind };
	}

	// R-MI-29: una macchina con lo stesso nome si e' riabbinata mentre la vecchia
	// e' spenta — probabilmente una reinstallazione. La scelta e' dell'utente.
	const replacement = $derived(linkStore.replacements[0] ?? null);
</script>

<SettingsPage section="devices">
	{#snippet actions()}
		{#if !wizard}
			<button type="button" class="ui-button ui-button-primary" onclick={() => add()}><IconPlus />{m.stg_devices_add()}</button>
		{/if}
	{/snippet}

	{#if wizard}
		<AddDevice
			bind:wizard
			onShow={(id) => { wizard = null; selected = id; }}
		/>
	{:else}
		<DeviceAlerts
			{now}
			onOpen={(id) => { selected = id; }}
			onRepair={() => { wizard = { kind: 'server', have: true }; }}
		/>

		{#if devices.length === 0}
			<div class="hello">
				<h3>{m.stg_devices_hello_title()}</h3>
				<div><IconMonitor /><span><strong>{m.stg_devices_pick_computer()}</strong><small>{m.stg_devices_hello_computer()}</small></span></div>
				<div><IconPhone /><span><strong>{m.stg_devices_pick_phone()}</strong><small>{m.stg_devices_hello_phone()}</small></span></div>
			</div>
		{/if}

		<ConnectionMap {home} {devices} {server} selected={current} onPick={(id) => { selected = id; }} onAdd={add} />

		{#if devices.length === 0}
			<ThisComputer />
			<ServerSettings onGuide={(have) => { wizard = { kind: 'server', have }; }} />
		{:else if current === 'me'}
			<ThisComputer />
		{:else if current === 'server'}
			<ServerSettings onGuide={(have) => { wizard = { kind: 'server', have }; }} />
		{:else if currentPeer}
			{#key currentPeer.id}
				<ComputerDetail peer={currentPeer} {now} working={working.has(currentPeer.id)} />
			{/key}
		{:else if currentPhone}
			{#key currentPhone.id}
				<PhoneDetail phone={currentPhone} />
			{/key}
		{/if}
	{/if}
</SettingsPage>

<ConfirmDialog
	open={replacement !== null}
	title={m.devices_replace_title()}
	message={m.devices_replace_message({ name: replacement?.name ?? '' })}
	tone="danger"
	confirmLabel={replacing ? m.tm_devices_revoking() : m.devices_replace_confirm()}
	confirmDisabled={linkStore.busy || replacing}
	onCancel={() => { if (!replacing) { replaceError = ''; linkStore.dismissReplacement(); } }}
	onConfirm={() => {
		const peer = replacement;
		if (!peer || replacing) return;
		replaceError = '';
		replacing = true;
		void linkStore.revoke(peer.id)
			// Si chiude solo con l'esito: un errore lascia la domanda aperta (R-MI-88).
			.then(() => linkStore.dismissReplacement())
			.catch((reason: unknown) => { replaceError = reason instanceof Error ? reason.message : String(reason); })
			.finally(() => { replacing = false; });
	}}
>
	{#if replacing}
		<p class="dv-text" role="status">{m.tm_devices_revoking()}</p>
	{:else if replaceError}
		<p class="dv-error" role="alert">{replaceError}</p>
	{/if}
</ConfirmDialog>

<style>
	.hello { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 20px; }
	.hello h3 { grid-column: 1 / -1; margin: 0; font-size: 17px; font-weight: 600; }
	.hello div { display: flex; gap: 12px; }
	.hello div > :global(svg) { flex: none; margin-top: 2px; color: var(--brand-ink); }
	.hello strong, .hello small { display: block; }
	.hello strong { font-size: var(--text-body); }
	.hello small { margin-top: 3px; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
</style>
