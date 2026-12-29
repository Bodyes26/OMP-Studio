<!--
  Riscontro del lavoro in corso su un'altra macchina (IMP-006).

  Sotto il composer, dove si sta lavorando: dice se la destinazione ha preso
  in carico il prompt, scritto i file, salvato la sessione, confermato la coda
  o completato la sync Git. «In attesa» non è una conferma: diventa
  «confermato» solo quando la risposta della macchina è arrivata. Un errore
  resta, con il motivo, finché non viene sostituito da un'altra operazione.
-->
<script lang="ts">
	import { machineFeedback } from '#lib/stores/machineFeedback.svelte.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { feedbackText } from './machineFeedbackText.ts';

	let { projectId, machineId }: { projectId: string; machineId: string } = $props();

	const peerName = $derived(linkStore.machineFor(machineId)?.name ?? machineId);
	const op = $derived(machineId === LOCAL_MACHINE ? null : machineFeedback.latestForWork(projectId, machineId));
	const text = $derived.by(() => {
		if (!op) return '';
		return feedbackText(op, peerName)?.text ?? '';
	});
</script>

{#if op && text}
	<div class="machine-work-strip" class:failed={op.phase === 'failed'} class:waiting={op.phase === 'waiting'} role="status">
		<span class="dot" aria-hidden="true"></span>
		<span class="text">{text}</span>
	</div>
{/if}

<style>
	.machine-work-strip {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0 var(--space-3);
		padding: 5px 10px;
		border: 1px solid var(--line);
		border-bottom: 0;
		border-radius: var(--radius-xl) var(--radius-xl) 0 0;
		background: var(--bg-raised);
		font: 400 var(--text-trace)/1.4 var(--font-ui);
		color: var(--ink-muted);
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}
	.machine-work-strip.failed {
		background: color-mix(in oklch, var(--danger) 12%, var(--bg-raised));
		color: var(--ink);
	}
	.dot {
		flex: none;
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--ink-faint);
		transition: background-color var(--dur-fast) var(--ease-out);
	}
	.waiting .dot { background: var(--warn); }
	.failed .dot { background: var(--danger); }
	.text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
