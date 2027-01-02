<!--
  «Questo computer» (R-MI-52): un solo nome per computer abbinati e Studio
  Remote, e i due collegamenti accesi o spenti.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore, devicesSetName } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';

	let name = $state('');
	let hydrated = $state(false);
	let notice = $state('');
	let error = $state('');
	/** Operazione in volo: la sezione resta ferma e dice cosa sta facendo (R-MI-88). */
	let applying = $state(false);
	let nameSaving = $state(false);

	// I due store arrivano con i rispettivi eventi: il campo si riempie una volta
	// sola, poi e' di chi scrive.
	$effect(() => {
		if (hydrated) return;
		const current = linkStore.status.name || remoteStore.status.machineName;
		if (!current && !linkStore.status.machineId) return;
		name = current;
		hydrated = true;
	});

	function saveName(): void {
		const next = name.trim();
		if (!next || next === (linkStore.status.name || remoteStore.status.machineName) || nameSaving) return;
		nameSaving = true;
		error = '';
		notice = '';
		void devicesSetName(next)
			.then(() => linkStore.refresh())
			.then(() => { notice = m.devices_saved(); })
			.catch((reason: unknown) => { error = reason instanceof Error ? reason.message : String(reason); })
			.finally(() => { nameSaving = false; });
	}

	async function apply(action: () => Promise<void>): Promise<void> {
		if (applying) return;
		applying = true;
		error = '';
		notice = '';
		try {
			await action();
		} catch (reason) {
			error = reason instanceof Error ? reason.message : String(reason);
		} finally {
			applying = false;
		}
	}

	function toggleLink(enabled: boolean): void {
		void apply(() => linkStore.configure({
			enabled,
			name: name.trim() || linkStore.status.name,
			relayUrl: linkStore.status.relayUrl
		}));
	}

	function toggleRemote(enabled: boolean): void {
		void apply(async () => {
			if (!(await remoteStore.setEnabled(enabled))) {
				throw new Error(remoteStore.actionError ?? m.devices_generic_error());
			}
		});
	}
</script>

<SettingsBlock title={m.stg_devices_this_computer()}>
	<SettingsRow label={m.stg_devices_name_label()} detail={m.stg_devices_name_text()}>
		{#snippet control({ labelId, detailId })}
			<input
				class="ui-input dv-input"
				bind:value={name}
				maxlength="128"
				aria-labelledby={labelId}
				aria-describedby={detailId}
				onblur={saveName}
				onkeydown={(event) => { if (event.key === 'Enter') saveName(); }}
				placeholder="OMP Studio"
			/>
		{/snippet}
	</SettingsRow>
	<SettingsRow
		label={m.stg_devices_link_computers()}
		detail={linkStore.status.enabled ? m.stg_devices_link_computers_on() : m.stg_devices_link_computers_off()}
	>
		{#snippet control({ labelId, detailId })}
			<Switch checked={linkStore.status.enabled} disabled={linkStore.busy || applying} ariaLabelledBy={labelId} ariaDescribedBy={detailId} onChange={toggleLink} />
		{/snippet}
	</SettingsRow>
	<SettingsRow
		label={m.stg_devices_link_phones()}
		detail={remoteStore.status.enabled ? m.stg_devices_link_phones_on() : m.stg_devices_link_phones_off()}
	>
		{#snippet control({ labelId, detailId })}
			<Switch checked={remoteStore.status.enabled} disabled={remoteStore.loading || applying} ariaLabelledBy={labelId} ariaDescribedBy={detailId} onChange={toggleRemote} />
		{/snippet}
	</SettingsRow>
	{#if applying}
		<p class="dv-text" role="status">{m.tm_devices_applying()}</p>
	{:else if error}
		<p class="dv-error" role="alert">{error}</p>
	{:else if notice}
		<p class="dv-text" role="status" aria-live="polite">{notice}</p>
	{/if}
</SettingsBlock>
