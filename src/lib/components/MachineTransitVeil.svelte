<!--
  Velo del passaggio fra macchine (R-MI-81).

  Copre le colonne dal clic sull'indicatore della macchina finché la copia di
  arrivo non risponde: i secondi in rete (commit, modifiche, avvio di omp)
  diventano un passaggio visibile invece di un clic che sembra perso. Al centro
  la scena ASCII con i due computer e il flusso; sotto, la fase in corso.

  Quando la scheda dello spostamento chiede una decisione o mostra un blocco il
  velo si toglie: la scheda sta sotto e deve restare cliccabile. Un passaggio
  rapido resta visibile un minimo, così non diventa un lampo.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { currentTransit, subscribeTransit, type MachineTransit, type TransitPhase } from '#lib/agent/machineTransit.ts';
	import { mountTransitScene, type TransitScene } from './machineTransitScene.ts';

	const MIN_VISIBLE = 900;
	const DISSOLVE = 780;
	const PROGRESS: Record<TransitPhase, number> = { check: 0.15, align: 0.35, carry: 0.6, open: 0.82, resume: 0.82 };
	const FLOW: Record<TransitPhase, number> = { check: 0.35, align: 0.55, carry: 1, open: 0.6, resume: 0.6 };

	// Movimento ridotto del sistema o animazioni spente nelle Impostazioni di
	// Studio (`data-animations` sulla radice): la scena resta ferma.
	const reduced =
		(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) ||
		document.documentElement.dataset.animations === 'false';

	let live = $state<MachineTransit | null>(currentTransit());
	let shown = $state<MachineTransit | null>(currentTransit());
	let leaving = $state(false);
	let now = $state(Date.now());
	let canvas = $state<HTMLCanvasElement | null>(null);
	let scene: TransitScene | null = null;

	$effect(() => subscribeTransit(() => (live = currentTransit())));

	// Un passaggio vivo si mostra subito; finito, resta il minimo e poi la
	// scena si scioglie insieme al velo.
	$effect(() => {
		const transit = live;
		if (transit) {
			shown = transit;
			leaving = false;
			return;
		}
		const last = untrack(() => shown);
		if (!last) return;
		let dissolve: ReturnType<typeof setTimeout> | undefined;
		const arrive = setTimeout(() => {
			leaving = true;
			scene?.arrive();
			dissolve = setTimeout(() => {
				shown = null;
				leaving = false;
			}, DISSOLVE);
		}, Math.max(0, MIN_VISIBLE - (Date.now() - last.startedAt)));
		return () => {
			clearTimeout(arrive);
			clearTimeout(dissolve);
		};
	});

	// La scena nasce con il canvas di ogni passaggio (`{#key}`): le fasi
	// successive la aggiornano senza ricrearla.
	$effect(() => {
		if (!canvas) return;
		const names = untrack(() => shown);
		if (!names) return;
		const mounted = mountTransitScene(canvas, { from: names.from, to: names.to, reduced });
		scene = mounted;
		return () => {
			mounted.dispose();
			if (scene === mounted) scene = null;
		};
	});

	$effect(() => {
		if (!canvas || !shown || leaving) return;
		scene?.setState(PROGRESS[shown.phase], FLOW[shown.phase]);
	});

	$effect(() => {
		if (!shown) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 500);
		return () => clearInterval(timer);
	});

	const elapsed = $derived(shown ? Math.max(0, Math.floor((now - shown.startedAt) / 1000)) : 0);

	const phaseText = $derived.by(() => {
		if (!shown) return '';
		switch (shown.phase) {
			case 'check':
				return m.machine_transit_check({ from: shown.from });
			case 'align':
				return m.machine_transit_align();
			case 'carry':
				return shown.files > 0
					? m.machine_transit_carry({ count: shown.files, to: shown.to })
					: m.machine_transit_carry_chat({ to: shown.to });
			case 'open':
				return m.machine_transit_open({ to: shown.to });
			case 'resume':
				return m.machine_transit_resume({ to: shown.to });
		}
	});
</script>

{#if shown}
	<div class="machine-transit" class:held={shown.held && !leaving} class:leaving>
		<div class="stage">
			{#key shown.id}
				<canvas bind:this={canvas} aria-hidden="true"></canvas>
			{/key}
			<p class="phase" role="status" aria-busy={!leaving}>
				<span class="sr-only">{m.machine_transit_label({ from: shown.from, to: shown.to })}</span>
				{#key phaseText}
					<span class="phase-text">{phaseText}</span>
				{/key}
				{#if elapsed >= 3 && !leaving}
					<span class="elapsed">{m.machine_transit_elapsed({ seconds: elapsed })}</span>
				{/if}
			</p>
		</div>
	</div>
{/if}

<style>
	/* Occupa tutta la griglia delle colonne: sopra file, editor e chat, sotto
	   la barra dei progetti, che resta visibile e dice dove si sta andando. */
	.machine-transit {
		grid-column: 1 / -1;
		grid-row: 1 / -1;
		z-index: 40;
		display: grid;
		place-items: center;
		min-width: 0;
		min-height: 0;
		background: color-mix(in oklab, var(--bg-base) 82%, transparent);
		backdrop-filter: blur(10px) saturate(0.7);
		-webkit-backdrop-filter: blur(10px) saturate(0.7);
		animation: veil-in 180ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
		transition: opacity 160ms ease;
	}

	.machine-transit.held {
		opacity: 0;
		pointer-events: none;
	}

	/* La scena si scioglie a celle per prima, il velo la segue. */
	.machine-transit.leaving {
		opacity: 0;
		pointer-events: none;
		transition: opacity 460ms ease-in 300ms;
	}

	.stage {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		max-width: 100%;
		padding: 24px;
	}

	canvas {
		display: block;
		max-width: 100%;
		height: auto;
		/* Colori per il canvas: li legge `machineTransitScene.ts` dal CSS
		   calcolato, cosi' seguono il tema (ocra del sito sullo scuro). */
		--transit-glow: light-dark(oklch(0.56 0.11 82), rgb(227 192 106));
		color: var(--ink-muted);
		outline-color: var(--transit-glow);
		column-rule-color: var(--ink-faint);
	}

	.phase {
		display: flex;
		gap: 10px;
		align-items: baseline;
		justify-content: center;
		min-height: 1.5em;
		margin: 0;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		color: var(--ink-muted);
	}

	.phase-text {
		animation: phase-in 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}

	.elapsed {
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	@keyframes veil-in {
		from {
			opacity: 0;
		}
	}

	@keyframes phase-in {
		from {
			opacity: 0;
			transform: translateY(4px);
			filter: blur(2px);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.machine-transit,
		.phase-text {
			animation: none;
		}

		.machine-transit.leaving {
			transition: opacity 160ms ease;
		}
	}

	:global(:root[data-animations='false']) .machine-transit,
	:global(:root[data-animations='false']) .phase-text {
		animation: none;
	}
</style>
