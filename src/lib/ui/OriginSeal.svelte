<!--
  Sigillo della macchina di origine (R-MI-96, M360).

  Riusa il glifo della tessera (R-MI-19): nessun testo, solo schermo con onde
  per una macchina abbinata, barrato se non raggiungibile. Non compare per
  questa macchina né quando l'origine non è nota (dati storici o legacy).
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { isRemoteOrigin } from '#lib/agent/origin.ts';
	import MachineGlyph from './MachineGlyph.svelte';

	let { machine = null, size = 12 }: { machine?: string | null; size?: number } = $props();

	const remote = $derived(isRemoteOrigin(machine, LOCAL_MACHINE));
	const online = $derived(remote && (linkStore.machineFor(machine!)?.online ?? false));
	const name = $derived(remote ? machineName(machine!) : '');
	const label = $derived(
		remote
			? online
				? m.machine_origin_title({ name })
				: `${m.machine_origin_title({ name })} · ${m.machine_indicator_offline()}`
			: ''
	);
</script>

{#if remote}
	<span class="origin-seal" role="img" aria-label={label} title={label}>
		<MachineGlyph kind={online ? 'remote' : 'offline'} {size} />
	</span>
{/if}

<style>
	.origin-seal {
		display: inline-flex;
		align-items: center;
		flex: none;
		color: var(--ink-faint);
		line-height: 0;
	}
</style>
