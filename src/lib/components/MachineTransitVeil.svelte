<!--
  Velo del passaggio fra macchine (R-MI-81).

  Copre il corpo della colonna destra dal clic sull'indicatore della macchina
  finché la copia di arrivo non risponde: i secondi in rete (commit, modifiche,
  avvio di omp) diventano un passaggio visibile invece di un clic che sembra
  perso. E' un vetro leggero: la GUI sotto resta visibile e sfocata. Al centro
  il pi del sito; sotto, la rotta e la fase in corso.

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
	// Studio (`data-animations` sulla radice): la scena resta ferma. Si segue
	// anche dopo il montaggio, perche' la radice riceve il dato piu' tardi.
	function reducedMotion(): boolean {
		return (
			(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) ||
			document.documentElement.dataset.animations === 'false'
		);
	}

	let reduced = $state(reducedMotion());
	let live = $state<MachineTransit | null>(currentTransit());
	let shown = $state<MachineTransit | null>(currentTransit());
	let leaving = $state(false);
	let now = $state(Date.now());
	let canvas = $state<HTMLCanvasElement | null>(null);
	let scene: TransitScene | null = null;

	$effect(() => {
		// Il passaggio puo' iniziare tra il montaggio e il primo effect.
		live = currentTransit();
		return subscribeTransit(() => (live = currentTransit()));
	});

	$effect(() => {
		const media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
		const sync = () => (reduced = reducedMotion());
		media?.addEventListener('change', sync);
		const watch =
			typeof MutationObserver === 'function'
				? new MutationObserver(sync)
				: null;
		watch?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-animations'] });
		return () => {
			media?.removeEventListener('change', sync);
			watch?.disconnect();
		};
	});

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

	// Nessun fotogramma dietro la scheda che attende una decisione.
	const held = $derived(shown?.held ?? false);
	$effect(() => {
		if (!canvas || held) return;
		const mounted = mountTransitScene(canvas, reduced);
		scene = mounted;
		return () => {
			mounted.dispose();
			if (scene === mounted) scene = null;
		};
	});

	$effect(() => {
		if (!canvas || held || !shown || leaving) return;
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
	<div class="machine-transit" class:held aria-hidden={held} class:leaving>
		<div class="stage">
			{#key shown.id}
				<canvas bind:this={canvas} aria-hidden="true"></canvas>
			{/key}
			<div class="route" aria-hidden="true" dir="ltr">
				<bdi title={shown.from}>{shown.from}</bdi>
				<svg width="48" height="12" viewBox="0 0 48 12" fill="none" stroke="currentColor">
					<path d="M1 6h45m-5-5 5 5-5 5" />
				</svg>
				<bdi title={shown.to}>{shown.to}</bdi>
			</div>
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
	/* Dentro il corpo della colonna destra, sotto le schede Terminale · GUI:
	   barra progetti, corsie, file ed editor restano visibili. La sfocatura
	   della GUI e' in +page.svelte, sul contenuto fratello del velo. */
	.machine-transit {
		position: absolute;
		inset: 0;
		z-index: 40;
		display: grid;
		place-items: center;
		min-width: 0;
		min-height: 0;
		border-radius: 0;
		background-color: color-mix(in oklab, var(--bg-base) 32%, transparent);
		background-image:
			radial-gradient(ellipse 52% 46% at 50% 43%, color-mix(in oklab, var(--transit-glow) 8%, transparent), transparent 72%),
			linear-gradient(to bottom, color-mix(in srgb, var(--ink) 6%, transparent), transparent 26%);
		box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ink) 10%, transparent);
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
		gap: 8px;
		width: min(100%, 460px);
		min-width: 0;
		box-sizing: border-box;
		padding: 20px 16px;
	}

	canvas {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 560 / 232;
		margin-bottom: 10px;
		/* Colori per il canvas: li legge `machineTransitScene.ts` dal CSS
		   calcolato, cosi' seguono il tema (ocra del sito sullo scuro). */
		color: var(--ink);
		outline-color: var(--transit-glow);
	}

	.route {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		gap: var(--space-4);
		width: 100%;
		font-size: var(--text-title);
		font-weight: 560;
		letter-spacing: -0.02em;
		color: var(--transit-glow);
	}

	.route bdi {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
	}

	.route bdi:first-child {
		text-align: right;
		color: var(--ink-muted);
	}

	.phase {
		display: flex;
		gap: 10px;
		align-items: baseline;
		justify-content: center;
		min-height: 1.5em;
		max-width: 100%;
		overflow-wrap: anywhere;
		text-align: center;
		margin: 0;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		color: var(--ink-muted);
	}

	.phase-text {
		animation: phase-in var(--dur-slow) var(--ease-out) both;
	}

	.elapsed {
		white-space: nowrap;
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
			transition: opacity 160ms ease !important;
		}
	}

	:global(:root[data-animations='false']) .machine-transit,
	:global(:root[data-animations='false']) .phase-text {
		animation: none;
	}

	:global(:root[data-animations='false']) .machine-transit.leaving {
		transition: opacity 160ms ease !important;
	}
</style>
