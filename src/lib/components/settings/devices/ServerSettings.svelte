<!--
  «Server di collegamento» (R-MI-56): un indirizzo solo, quello di Studio
  Remote, dal quale Rust ricava il relay iroh. «Avanzate» resta per i server che
  non lo dichiarano.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore, devicesSetServer } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { IconServer } from '#lib/icons.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import Fold from './Fold.svelte';
	import ServerUpdate from './ServerUpdate.svelte';

	let { onGuide }: { onGuide: (have: boolean) => void } = $props();

	let server = $state(remoteStore.status.relayUrl ?? '');
	let irohRelay = $state(linkStore.status.relayUrl);
	let relayToken = $state('');
	let removeToken = $state(false);
	let advancedOpen = $state(false);
	let notice = $state('');
	let error = $state('');
	let confirmingForget = $state(false);
	/** Operazione in volo: la sezione resta ferma e dice cosa sta facendo (R-MI-88). */
	let saving = $state(false);
	let savingLabel = $state('');

	// Gli indirizzi possono cambiare da fuori (abbinamento, adozione di un
	// codice): si segue il valore dello store, non il campo vuoto.
	let seenServer = $state(remoteStore.status.relayUrl);
	$effect(() => {
		const current = remoteStore.status.relayUrl;
		if (current && current !== seenServer) server = current;
		seenServer = current;
	});
	let seenRelay = $state(linkStore.status.relayUrl);
	$effect(() => {
		const current = linkStore.status.relayUrl;
		if (current !== seenRelay) irohRelay = current;
		seenRelay = current;
	});

	async function perform(label: string, action: () => Promise<void>): Promise<boolean> {
		// Un secondo clic durante l'attesa non ripete il salvataggio (R-MI-88).
		if (saving) return false;
		saving = true;
		savingLabel = label;
		error = '';
		notice = '';
		try {
			await action();
			return true;
		} catch (reason) {
			error = reason instanceof Error ? reason.message : String(reason);
			return false;
		} finally {
			saving = false;
		}
	}

	function saveServer(): void {
		const next = server.trim();
		if (!next) return;
		void perform(m.tm_devices_saving(), async () => {
			const result = await devicesSetServer(next);
			// Vale l'indirizzo normalizzato restituito, non il testo digitato.
			server = result.remoteRelay;
			if (!result.irohRelay) advancedOpen = true;
			irohRelay = result.irohRelay ?? linkStore.status.relayUrl;
			notice = result.irohRelay ? m.devices_saved() : m.devices_server_no_iroh();
		});
	}

	function saveAdvanced(): void {
		void perform(m.tm_devices_saving(), async () => {
			const nextServer = server.trim();
			if (nextServer && nextServer !== remoteStore.status.relayUrl) {
				server = (await devicesSetServer(nextServer)).remoteRelay;
			}
			await linkStore.configure({
				enabled: linkStore.status.enabled,
				name: linkStore.status.name || remoteStore.status.machineName,
				relayUrl: irohRelay.trim(),
				relayToken: removeToken ? '' : relayToken || undefined
			});
			relayToken = '';
			removeToken = false;
			notice = m.devices_saved();
		});
	}

	function relayLabel(): string {
		switch (remoteStore.status.connection) {
			case 'connected': return m.devices_relay_connected();
			case 'waiting': return m.devices_relay_waiting();
			case 'revoked': return m.devices_relay_revoked();
			case 'incompatible': return m.devices_relay_incompatible();
			case 'connecting': return m.devices_relay_connecting();
			case 'disabled': return m.devices_relay_disabled();
			default: return m.devices_relay_unpaired();
		}
	}

	const relayMark = $derived(
		remoteStore.status.connection === 'connected' ? 'idle'
			: ['revoked', 'incompatible', 'waiting'].includes(remoteStore.status.connection) ? 'warn' : 'down'
	);
	const bridgeReachable = $derived(linkStore.status.relayReachable);
</script>

<SettingsBlock title={m.stg_devices_server_title()}>
	{#if !remoteStore.status.relayUrl && !remoteStore.status.paired}
		<div class="dv-need pad">
			<IconServer />
			<div><strong>{m.stg_devices_server_none_title()}</strong><p class="dv-text">{m.stg_devices_server_none_text()}</p></div>
		</div>
		<div class="dv-actions">
			<button type="button" class="ui-button ui-button-primary" onclick={() => onGuide(false)}>{m.stg_devices_server_prepare()}</button>
			<button type="button" class="ui-button ui-button-secondary" onclick={() => onGuide(true)}>{m.stg_devices_server_have()}</button>
		</div>
	{:else}
		<div class="body" aria-busy={saving}>
			<p class="dv-text">{m.stg_devices_server_text()}</p>
			<div class="dv-line">
				<input
					class="ui-input"
					type="url"
					aria-label={m.stg_devices_server_address()}
					bind:value={server}
					placeholder="https://studio.example.com"
					spellcheck="false"
					disabled={saving}
					onkeydown={(event) => { if (event.key === 'Enter') saveServer(); }}
				/>
				<button type="button" class="ui-button ui-button-secondary" onclick={saveServer} disabled={saving || !server.trim()}>{m.devices_save()}</button>
			</div>
			<ul class="status">
				<li><i class="dv-dot {relayMark}"></i>{m.devices_relay_status()}: {relayLabel()}</li>
				{#if linkStore.status.enabled}
					<li>
						<i class="dv-dot {bridgeReachable === true ? 'idle' : bridgeReachable === false ? 'warn' : 'down'}"></i>
						{m.devices_link_relay_status()}: {bridgeReachable === true ? m.devices_link_relay_ok() : bridgeReachable === false ? m.devices_link_relay_down() : m.devices_link_relay_checking()}
					</li>
				{/if}
				{#if remoteStore.status.relayVersion}
					<li data-testid="relay-version">{m.devices_relay_version({ version: remoteStore.status.relayVersion })}</li>
				{/if}
			</ul>
			{#if remoteStore.status.connection === 'incompatible' && remoteStore.status.updateNeeded}
				<p class="dv-warn" role="status" data-testid="relay-update-needed">
					{remoteStore.status.updateNeeded === 'studio'
						? m.devices_relay_update_studio({ version: remoteStore.status.relayVersion ?? '—' })
						: m.devices_relay_update_relay({ version: remoteStore.status.relayVersion ?? '—' })}
				</p>
			{/if}

			<ServerUpdate />

			<Fold title={m.devices_advanced()} bind:open={advancedOpen}>
				<p class="dv-text">{m.devices_advanced_hint()}</p>
				<label class="dv-field">
					{m.devices_iroh_relay_label()}
					<input class="ui-input" type="url" bind:value={irohRelay} spellcheck="false" placeholder="https://iroh-relay.example.com/" disabled={saving} />
				</label>
				<label class="dv-field">
					{m.devices_relay_token_label()}
					<input
						class="ui-input"
						type="password"
						bind:value={relayToken}
						autocomplete="off"
						spellcheck="false"
						disabled={saving || removeToken}
						placeholder={linkStore.status.hasRelayToken ? m.devices_token_keep() : ''}
					/>
				</label>
				{#if linkStore.status.hasRelayToken}
					<label class="check"><input class="ui-checkbox" type="checkbox" bind:checked={removeToken} disabled={saving} />{m.devices_token_remove()}</label>
				{/if}
				<div class="dv-actions">
					<button type="button" class="ui-button ui-button-primary" disabled={linkStore.busy || saving} onclick={saveAdvanced}>{m.devices_save()}</button>
				</div>
			</Fold>

			<div class="dv-actions">
				<button type="button" class="ui-button ui-button-ghost" onclick={() => onGuide(false)}>{m.stg_devices_server_guide()}</button>
				{#if !remoteStore.status.paired || remoteStore.status.connection === 'revoked'}
					<button type="button" class="ui-button ui-button-secondary" onclick={() => onGuide(true)}>{m.stg_devices_repair()}</button>
				{/if}
				<span class="dv-grow"></span>
				{#if remoteStore.status.paired}
					<button type="button" class="ui-button ui-button-danger" disabled={remoteStore.loading || saving} onclick={() => (confirmingForget = true)}>
						{m.devices_forget_pairing()}
					</button>
				{/if}
			</div>
		</div>
	{/if}

	{#if saving}
		<p class="dv-text" role="status">{savingLabel}</p>
	{:else if error}
		<p class="dv-error" role="alert">{error}</p>
	{:else if notice}
		<p class="dv-text" role="status" aria-live="polite">{notice}</p>
	{/if}
</SettingsBlock>

<ConfirmDialog
	open={confirmingForget}
	title={m.devices_forget_title()}
	message={m.devices_forget_message()}
	tone="danger"
	confirmLabel={saving ? m.tm_devices_applying() : m.devices_forget_pairing()}
	confirmDisabled={remoteStore.loading || saving}
	onCancel={() => { if (!saving) confirmingForget = false; }}
	onConfirm={() => {
		void (async () => {
			const ok = await perform(m.tm_devices_applying(), async () => {
				if (!(await remoteStore.unpair())) throw new Error(remoteStore.actionError ?? m.devices_generic_error());
			});
			// Si chiude solo con l'esito: un errore lascia la domanda aperta.
			if (ok) confirmingForget = false;
		})();
	}}
/>

<style>
	.pad { padding: 12px 0; }
	.body { display: flex; flex-direction: column; gap: var(--space-3); padding-top: 10px; }
	.status { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 0; padding: 0; list-style: none; color: var(--ink-muted); font-size: var(--text-label); }
	.check { display: inline-flex; align-items: center; gap: 6px; color: var(--ink-muted); font-size: var(--text-label); }
</style>
