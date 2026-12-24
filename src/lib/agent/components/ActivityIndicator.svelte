<script lang="ts">
	// Indicatore di attivita dell'agente con StatusMark animato,
	// label testuale con effetto shimmer e cronometro del tempo trascorso.
	import { m } from '#lib/paraglide/messages.js';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { formatElapsed } from '../tools/types';
	import { documentVisible } from './activityVisibility.svelte';
	import { chatOnScreen } from '../ui-context';

	let {
		startedAt = null,
		label = null
	}: {
		startedAt?: number | null;
		label?: string | null;
	} = $props();

	const onScreen = chatOnScreen();

	let now = $state(Date.now());
	const elapsed = $derived(startedAt != null ? Math.max(0, now - startedAt) : 0);

	// Mostra il timer numerico solo dopo 1.5 secondi di attesa
	// per evitare sfarfallii sgradevoli durante turni istantanei.
	const showTimer = $derived(startedAt != null && elapsed >= 1500);

	// Il ciclo si riprogramma da solo invece di usare setInterval con periodo
	// derivato: l'effect legge unicamente 'startedAt', mentre la cadenza viene
	// decisa dentro la callback, fuori dallo scope tracciato. Se il periodo
	// dipendesse da un $derived calcolato su 'now', ogni tick rimetterebbe in
	// discussione le dipendenze dell'effect che 'now' lo scrive: catena fragile,
	// a un passo dal ricreare il timer a ogni frame.
	$effect(() => {
		const anchor = startedAt;
		if (anchor == null || !onScreen() || !documentVisible()) return;

		let stopped = false;
		let timer: ReturnType<typeof setTimeout>;
		const current = Date.now();
		now = current;

		const tick = () => {
			if (stopped) return;
			const stamp = Date.now();
			now = stamp;
			// Sotto il minuto il decimo di secondo e leggibile e vale il costo;
			// oltre, il decimale non porta informazione e basta un tick al secondo.
			timer = setTimeout(tick, stamp - anchor < 60_000 ? 100 : 1000);
		};

		timer = setTimeout(tick, current - anchor < 60_000 ? 100 : 1000);
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
</script>

<div class="activity" role="status" aria-live="polite">
	<StatusMark status="running" />
	<span class="label text-shimmer" title={label ?? m.ui_activity_sta_pensando()}>{label ?? m.ui_activity_sta_pensando()}</span>
	<!-- Lo slot del cronometro resta sempre nel layout: comparire dopo 1,5 s
	     non deve ritroncare la label e cambiare la larghezza del tempo non
	     deve spostare il testo. -->
	<span class="elapsed" class:visible={showTimer} aria-hidden="true">
		<span class="elapsed-text">{formatElapsed(showTimer ? elapsed : 0)}</span>
	</span>
</div>

<style>
	.activity {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: fit-content;
		max-width: 100%;
		min-width: 0;
	}

	/* La label e' l'unico testo parlato: cede spazio con i puntini quando
	   la colonna e' stretta invece di spingere il cronometro fuori dal
	   bordo. Il colore resta quello del gradiente globale .text-shimmer. */
	.label {
		/* Stessa taglia di «Sto pensando…» nel transcript (13,5 px). */
		font-size: 13.5px;
		font-weight: 500;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Un filo verticale separa la label dal tempo: il cronometro e' un dato,
	   non la continuazione della frase, e il mono tabellare lo tiene fermo
	   mentre i decimi cambiano. */
	.elapsed {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-size: var(--text-meta);
		color: var(--ink-faint);
		white-space: nowrap;
		visibility: hidden;
	}
	.elapsed.visible {
		visibility: visible;
	}
	.elapsed-text {
		display: inline-block;
		/* «9.9s» e «10.0s» cambiano cifre: lo slot resta largo quanto il caso
		   piu' lungo per non spostare il bordo della label. */
		min-width: 7ch;
		text-align: right;
	}

	.elapsed::before {
		content: '';
		width: 1px;
		height: 9px;
		background: var(--line-strong);
	}
</style>
