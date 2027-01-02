<!--
  Dettaglio di un telefono (R-MI-52): stato, cattura della finestra (R-REM-39) e
  scollegamento. I telefoni passano dal relay: «Scollega» usa l'host abbinato e
  revoca solo i telefoni legati a questo computer.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import type { HostPhone } from '#lib/remote/bridge.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { IconCaptureArea, IconComment, IconExternalLink, IconLock, IconPhone, IconUnlink } from '#lib/icons.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import DeviceHead from './DeviceHead.svelte';
	import { phoneStatus } from './deviceStatus.ts';
	import { statusLabel } from './labels.ts';

	let { phone }: { phone: { id: string; name: string; online: boolean } } = $props();

	const relayConnected = $derived(remoteStore.status.connection === 'connected');
	const status = $derived(phoneStatus(phone.online, { remoteEnabled: remoteStore.status.enabled, relayConnected }));
	const name = $derived(phone.name || m.devices_phone());

	// R-REM-39: abilitazione preventiva e revocabile della cattura della sola
	// finestra di Studio, per questo singolo telefono.
	let phones = $state<HostPhone[]>([]);
	let savingPermission = $state(false);
	let permissionError = $state('');
	const hostPhone = $derived(phones.find((row) => row.id === phone.id) ?? null);

	$effect(() => {
		void phone.id;
		void remoteStore.listPhones().then((list) => { if (list) phones = list; });
	});

	async function toggleCapture(allowed: boolean): Promise<void> {
		const row = hostPhone;
		if (!row || savingPermission) return;
		savingPermission = true;
		permissionError = '';
		const ok = await remoteStore.setCapturePermission(row.id, allowed);
		if (ok) phones = phones.map((item) => (item.id === row.id ? { ...item, captureAllowed: allowed } : item));
		else permissionError = remoteStore.actionError ?? m.devices_generic_error();
		savingPermission = false;
	}

	let confirming = $state(false);
	/** Scollegamento in volo: il dialogo lo dice e si chiude solo con l'esito (R-MI-88). */
	let pending = $state(false);
	let error = $state('');

	async function disconnect(): Promise<void> {
		if (pending) return;
		error = '';
		pending = true;
		try {
			if (await remoteStore.revokeDevice(phone.id)) confirming = false;
			else error = remoteStore.actionError ?? m.devices_generic_error();
		} finally {
			pending = false;
		}
	}
</script>

<div class="detail">
	<DeviceHead
		icon={IconPhone}
		{name}
		mark={status.mark}
		text={`${statusLabel(status.code)} · ${m.stg_devices_studio_remote()}`}
		facts={remoteStore.status.relayUrl ? [remoteStore.status.relayUrl] : []}
	/>

	<SettingsBlock title={m.stg_devices_phone_can()}>
		<SettingsRow icon={IconComment} label={m.stg_devices_phone_follow()} detail={m.stg_devices_phone_follow_text()}>
			{#snippet control()}<IconLock />{/snippet}
		</SettingsRow>
		{#if hostPhone}
			<SettingsRow icon={IconCaptureArea} label={m.stg_devices_phone_see()} detail={m.phone_capture_hint()}>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={hostPhone.captureAllowed}
						disabled={savingPermission}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(allowed) => void toggleCapture(allowed)}
					/>
				{/snippet}
			</SettingsRow>
		{/if}
		{#if permissionError}<p class="dv-error" role="alert">{permissionError}</p>{/if}
	</SettingsBlock>

	<div class="dv-actions">
		<button type="button" class="ui-button ui-button-danger" disabled={pending} onclick={() => { error = ''; confirming = true; }}>
			<IconUnlink />{m.stg_devices_unlink()}
		</button>
		<span class="dv-grow"></span>
		<button type="button" class="ui-button ui-button-ghost" onclick={() => void remoteStore.openMachinesWindow()}>
			{m.stg_devices_open_remote()}<IconExternalLink />
		</button>
	</div>
</div>

<ConfirmDialog
	open={confirming}
	title={m.stg_devices_unlink_title({ name })}
	message={m.stg_devices_unlink_phone_text()}
	confirmLabel={pending ? m.tm_devices_disconnecting() : m.stg_devices_unlink()}
	tone="danger"
	confirmDisabled={pending}
	onCancel={() => { if (!pending) confirming = false; }}
	onConfirm={() => void disconnect()}
>
	{#if pending}
		<p class="dv-text" role="status">{m.tm_devices_disconnecting()}</p>
	{:else if error}
		<p class="dv-error" role="alert">{error}</p>
	{/if}
</ConfirmDialog>

<style>
	.detail { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--line); }
</style>
