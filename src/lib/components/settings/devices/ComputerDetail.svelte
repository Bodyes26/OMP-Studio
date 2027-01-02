<!--
  Dettaglio di un computer abbinato (R-MI-52): stato e via, permessi,
  aggiornamento di Studio (R-MI-38), sincronizzazione di omp (R-MI-42), attivita'
  (R-MI-39), job (R-MI-36) e scollegamento.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore, type LinkedMachine, type MachinePermissions } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { optimisticValue, settleOptimistic } from '#lib/utils/optimistic.ts';
	import PeerUpdateNotice from '#lib/components/PeerUpdateNotice.svelte';
	import OmpPeerUpdateNotice from '#lib/components/OmpPeerUpdateNotice.svelte';
	import { IconAgent, IconExternalLink, IconFolderGit, IconLock, IconMonitor, IconTerminal, IconUnlink, IconViewPreview } from '#lib/icons.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import DeviceHead from './DeviceHead.svelte';
	import MachineJobs from './MachineJobs.svelte';
	import MachineActivity from './MachineActivity.svelte';
	import OmpSyncSettings from './OmpSyncSettings.svelte';
	import { computerStatus } from './deviceStatus.ts';
	import { lastSeenText, statusLabel } from './labels.ts';

	let { peer, now, working }: { peer: LinkedMachine; now: number; working: boolean } = $props();

	let revoking = $state(false);
	/** Revoca in volo: il dialogo lo dice e non si chiude prima dell'esito (R-MI-88). */
	let revokingPending = $state(false);
	let error = $state('');
	/**
	 * Interruttori mostrati in anticipo (R-MI-88): il valore cambia al clic, la
	 * risposta dell'host lo conferma o lo riporta indietro.
	 */
	let permissionDraft = $state<Partial<Record<keyof MachinePermissions, boolean>>>({});
	const shown = $derived(optimisticValue(peer.permissions, permissionDraft));

	const status = $derived(
		computerStatus(peer, {
			linkEnabled: linkStore.status.enabled,
			keyMissing: linkStore.status.keyMissing,
			relayReachable: linkStore.status.relayReachable,
			working,
			now
		})
	);
	const route = $derived(peer.route === 'direct' ? m.stg_devices_same_network() : m.stg_devices_via_server());
	const headText = $derived.by(() => {
		const label = statusLabel(status.code);
		if (!peer.online) return `${label} · ${lastSeenText(peer.lastSeen, now)}`;
		return peer.route ? `${label} · ${route}` : label;
	});
	const facts = $derived([
		...(peer.online && peer.route
			? [`${peer.route === 'direct' ? m.stg_devices_direct() : m.stg_devices_via_server()}${peer.latencyMs === null ? '' : ` · ${Math.round(peer.latencyMs)} ms`}`]
			: []),
		...(peer.version ? [m.stg_devices_studio_version({ version: peer.version })] : [])
	]);

	const permissions = $derived([
		{ key: 'agents' as const, icon: IconAgent, label: m.stg_devices_perm_agents(), text: m.stg_devices_perm_agents_text() },
		{ key: 'files' as const, icon: IconFolderGit, label: m.stg_devices_perm_files(), text: m.stg_devices_perm_files_text() },
		{ key: 'terminal' as const, icon: IconTerminal, label: m.stg_devices_perm_terminal(), text: m.stg_devices_perm_terminal_text() }
	]);

	function permission(key: keyof MachinePermissions, value: boolean): void {
		// Un gesto alla volta: `linkStore` rifiuterebbe il secondo.
		if (linkStore.busy) return;
		error = '';
		permissionDraft = { ...permissionDraft, [key]: value };
		const settle = (): void => {
			const next = settleOptimistic(permissionDraft, key, value);
			if (next) permissionDraft = next;
		};
		void linkStore
			.permissions(peer.id, { ...peer.permissions, [key]: value })
			.then(settle)
			.catch((reason: unknown) => {
				// Rifiuto: torna il valore dell'host, con l'errore accanto (R-MI-88).
				settle();
				error = reason instanceof Error ? reason.message : String(reason);
			});
	}

	function revoke(everywhere: boolean): void {
		if (revokingPending) return;
		error = '';
		revokingPending = true;
		linkStore
			.revoke(peer.id, everywhere)
			.then(() => { revoking = false; })
			.catch((reason: unknown) => { error = reason instanceof Error ? reason.message : String(reason); })
			.finally(() => { revokingPending = false; });
	}
</script>

<div class="detail">
	<DeviceHead icon={IconMonitor} name={peer.name} mark={status.mark} text={headText} {facts} />

	<PeerUpdateNotice machineId={peer.id} />
	<OmpPeerUpdateNotice machineId={peer.id} />

	<SettingsBlock title={m.stg_devices_can_do_title({ name: peer.name })}>
		<SettingsRow icon={IconViewPreview} label={m.stg_devices_perm_view()} detail={m.stg_devices_perm_view_text()}>
			{#snippet control()}<IconLock />{/snippet}
		</SettingsRow>
		{#each permissions as row (row.key)}
			<SettingsRow icon={row.icon} label={row.label} detail={row.text}>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={shown[row.key]}
						disabled={linkStore.busy}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(value) => permission(row.key, value)}
					/>
				{/snippet}
			</SettingsRow>
		{/each}
		<p class="dv-text note">
			{#if shown.agents || shown.terminal}{m.stg_devices_perm_note_wide()}{/if}
			{m.stg_devices_perm_note_other({ name: peer.name })}
		</p>
		{#if error && !revoking}<p class="dv-error" role="alert">{error}</p>{/if}
	</SettingsBlock>

	<div>
		<OmpSyncSettings {peer} />
		<MachineActivity {peer} />
		<MachineJobs {peer} />
	</div>

	<div class="dv-actions">
		<button type="button" class="ui-button ui-button-danger" disabled={linkStore.busy || revokingPending} onclick={() => { error = ''; revoking = true; }}>
			<IconUnlink />{m.stg_devices_unlink()}
		</button>
		<span class="dv-grow"></span>
		<button type="button" class="ui-button ui-button-ghost" onclick={() => void remoteStore.openMachinesWindow()}>
			{m.stg_devices_open_remote()}<IconExternalLink />
		</button>
	</div>
</div>

<ConfirmDialog
	open={revoking}
	title={m.stg_devices_unlink_title({ name: peer.name })}
	message={m.stg_devices_unlink_computer_text()}
	confirmLabel={revokingPending ? m.tm_devices_revoking() : m.stg_devices_unlink_here()}
	secondaryLabel={revokingPending ? undefined : m.stg_devices_unlink_everywhere()}
	tone="danger"
	confirmDisabled={linkStore.busy || revokingPending}
	onCancel={() => { if (!revokingPending) revoking = false; }}
	onConfirm={() => revoke(false)}
	onSecondary={() => revoke(true)}
>
	{#if revokingPending}
		<p class="dv-text" role="status">{m.tm_devices_revoking()}</p>
	{:else if error}
		<p class="dv-error" role="alert">{error}</p>
	{/if}
</ConfirmDialog>

<style>
	.detail { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--line); }
	.note { padding-top: var(--space-2); }
</style>
