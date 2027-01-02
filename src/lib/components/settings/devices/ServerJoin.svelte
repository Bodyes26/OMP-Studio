<!--
  Collegare questo computer a un server gia' pronto: indirizzo e codice creato
  da un telefono abbinato.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore, devicesSetServer } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { IconCopy } from '#lib/icons.ts';
	import Fold from './Fold.svelte';
	import type { ServerSeed } from './ServerGuide.svelte';
	import { applyServerSeed } from './serverSeed.ts';

	let { seed, onJoined }: { seed: ServerSeed | null; onJoined: () => void } = $props();

	let url = $state(untrack(() => seed?.url ?? remoteStore.status.relayUrl ?? ''));
	let code = $state('');
	let pending = $state(false);
	let error = $state('');
	let copied = $state(false);
	const ready = $derived(!!url.trim() && code.replace(/[^a-z0-9]/gi, '').length >= 8 && !pending);

	async function join(): Promise<void> {
		if (!ready) return;
		pending = true;
		error = '';
		try {
			const name = linkStore.status.name || remoteStore.status.machineName || 'OMP Studio';
			if (!(await remoteStore.pair(url.trim(), code.trim(), name))) {
				throw new Error(remoteStore.actionError ?? m.devices_generic_error());
			}
			// Il ponte si adotta ora che la credenziale esiste (R-MI-56).
			if (seed && url.trim().replace(/\/$/, '') === seed.url) await applyServerSeed(seed);
			else await devicesSetServer(url.trim());
			onJoined();
		} catch (reason) {
			error = reason instanceof Error ? reason.message : String(reason);
		} finally {
			pending = false;
		}
	}

	async function copySecret(): Promise<void> {
		try {
			await navigator.clipboard.writeText(seed?.adminToken ?? '');
			copied = true;
		} catch {
			error = m.devices_copy_failed();
		}
	}
</script>

<form onsubmit={(event) => { event.preventDefault(); void join(); }}>
	<label class="dv-field">
		{m.stg_devices_server_address()}
		<input class="ui-input" type="url" bind:value={url} placeholder="https://studio.example.com" spellcheck="false" disabled={pending} />
	</label>
	<label class="dv-field">
		{m.stg_devices_enter_label()}
		<input class="ui-input" bind:value={code} placeholder="XXXX-XXXX" autocomplete="off" spellcheck="false" disabled={pending} />
	</label>
	<p class="dv-text">{m.stg_devices_join_code_text()}</p>
	<div class="dv-actions">
		<button type="submit" class="ui-button ui-button-primary" disabled={!ready}>{pending ? m.tm_devices_applying() : m.stg_devices_link()}</button>
	</div>
</form>
<Fold title={m.stg_devices_join_no_phone()}>
	<p class="dv-text">{m.stg_devices_join_no_phone_text({ url: url.trim() || 'https://studio.example.com' })}</p>
	{#if seed}
		<div><button type="button" class="ui-button ui-button-secondary" onclick={() => void copySecret()}><IconCopy />{copied ? m.devices_copied() : m.stg_devices_join_copy_secret()}</button></div>
	{/if}
</Fold>
{#if error}<p class="dv-error" role="alert">{error}</p>{/if}

<style>
	form { display: flex; flex-direction: column; gap: var(--space-3); }
</style>
