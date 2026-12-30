<!--
  Riscontro del lavoro in corso su un'altra macchina (IMP-006).

  Sopra il composer, dove si sta lavorando: dice se la destinazione ha preso
  in carico il prompt, scritto i file, salvato la sessione o completato la sync
  Git. «In attesa» non è una conferma: diventa «confermato» solo quando la
  risposta della macchina è arrivata. Un errore resta, con il motivo, finché non
  viene sostituito da un'altra operazione.

  Coda dei task e sessione parlano solo se falliscono o ritardano. Conferme e
  ritardi si dicono una volta sola, anche cambiando ramo o scheda; un errore
  chiuso con la X non torna. Poi restano
  il segno sul task e il pannello delle macchine.
-->
<script lang="ts">
	import { machineFeedback } from '#lib/stores/machineFeedback.svelte.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { NOTICE_MS, useNotices } from '#lib/ui/notices.svelte.ts';
	import { feedbackText } from './machineFeedbackText.ts';

	let { projectId, machineId, visible }: { projectId: string; machineId: string; visible: boolean } = $props();

	// Non reattiva: serve solo a riconoscere l'avviso gia' aperto da questa chat.
	let showing: string | null = null;

	useNotices(() => {
		const previous = showing;
		showing = null;
		if (!visible || machineId === LOCAL_MACHINE) return [];
		const op = machineFeedback.latestForWork(projectId, machineId);
		const feedback = feedbackText(op, linkStore.machineFor(machineId)?.name ?? machineId);
		if (!op || !feedback) return [];
		showing = machineFeedback.announce(op, previous);
		if (showing === null) return [];
		const late = op.phase === 'waiting' && op.late === true;
		return [{
			// Dopo un ritardo gia' chiuso l'errore deve aprirsi come avviso nuovo.
			key: op.late ? showing : op.id,
			tone: feedback.failed ? 'error' : late ? 'warn' : 'info',
			text: feedback.text,
			duration: op.phase === 'confirmed' ? NOTICE_MS.brief : late ? NOTICE_MS.read : undefined,
			closable: op.phase !== 'waiting' || late,
			onClose: () => machineFeedback.dismiss(op)
		}];
	});
</script>
