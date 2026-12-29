<!--
  Riscontro del lavoro in corso su un'altra macchina (IMP-006).

  Sopra il composer, dove si sta lavorando: dice se la destinazione ha preso
  in carico il prompt, scritto i file, salvato la sessione, confermato la coda
  o completato la sync Git. «In attesa» non è una conferma: diventa
  «confermato» solo quando la risposta della macchina è arrivata. Un errore
  resta, con il motivo, finché non viene sostituito da un'altra operazione.
-->
<script lang="ts">
	import { machineFeedback } from '#lib/stores/machineFeedback.svelte.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { NOTICE_MS, useNotices } from '#lib/ui/notices.svelte.ts';
	import { feedbackText } from './machineFeedbackText.ts';

	let { projectId, machineId, visible }: { projectId: string; machineId: string; visible: boolean } = $props();

	useNotices(() => {
		if (!visible || machineId === LOCAL_MACHINE) return [];
		const op = machineFeedback.latestForWork(projectId, machineId);
		const feedback = feedbackText(op, linkStore.machineFor(machineId)?.name ?? machineId);
		if (!op || !feedback) return [];
		return [{
			key: op.id,
			tone: feedback.failed ? 'error' : 'info',
			text: feedback.text,
			duration: op.phase === 'confirmed' ? NOTICE_MS.brief : undefined,
			closable: op.phase !== 'waiting'
		}];
	});
</script>
