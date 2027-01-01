<!--
  StageHost.svelte — Il posto di un palco nella pagina di Studio (PERF-030).

  Il contenuto pesante vive in una seconda WebView (`src-tauri/src/stage.rs`),
  appoggiata sopra questo riquadro. Qui restano la posizione, la visibilita' e
  il passaggio di tastiera. Dove la seconda WebView non si apre (Windows,
  Linux, interruttore `perfLegacy.stage`) si disegna `fallback` al suo posto.
-->
<script lang="ts">
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import { invoke } from '#lib/backend/ipc.ts';
	import { studioLog } from '#lib/diagnostics/studioLog.ts';
	import { onStage, refuseStages, sendStage, setStageFocus, stagesAvailable, type StageKey } from './bridge.ts';
	import { watchCover } from './cover.ts';

	let {
		label,
		name,
		kind,
		args,
		active,
		hold = false,
		fallback,
		placeholder,
		onReady,
		onUnavailable
	}: {
		/** Nome del palco: unico finche' la pagina resta caricata. */
		label: string;
		/** Detto da chi legge lo schermo. */
		name: string;
		kind: 'design' | 'frame';
		/** Letti una volta all'apertura; i cambi passano da `sendStage`. */
		args: Record<string, unknown>;
		/** Falso quando la scheda e' nascosta. */
		active: boolean;
		/** Chi ospita il palco ci disegna sopra qualcosa: si mostra il fermo immagine. */
		hold?: boolean;
		fallback?: Snippet;
		placeholder?: Snippet;
		/** La pagina del palco ascolta: da qui si possono mandare i dati. */
		onReady?: () => void;
		/** Il palco non si apre: il contenuto va disegnato nella pagina. */
		onUnavailable?: () => void;
	} = $props();

	/** Per questo tempo dopo un movimento si segue la posizione a ogni fotogramma. */
	const FOLLOW_MS = 400;

	let node = $state<HTMLElement | null>(null);
	let failed = $state(!stagesAvailable());
	let opened = $state(false);
	let ready = $state(false);
	let covered = $state(false);
	/** Fermo immagine mostrato mentre un menu copre il palco. */
	let still = $state<string | null>(null);
	let wanted = $state(false);

	// Un palco si apre alla prima volta che si guarda la scheda e poi resta: i
	// prototipi tengono il loro stato passando da una scheda all'altra (SD-042).
	$effect(() => {
		if (active) wanted = true;
	});

	function bounds(element: HTMLElement) {
		const { left, top, width, height } = element.getBoundingClientRect();
		return { x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) };
	}

	$effect(() => {
		if (!node || !wanted || untrack(() => failed)) return;
		const element = node;
		let closed = false;
		const stops = [
			onStage(label, 'ready', () => {
				ready = true;
				onReady?.();
			}),
			onStage<boolean>(label, 'focus', (value) => {
				setStageFocus(label, value);
				// Un clic nel palco non arriva alla pagina: i menu aperti si
				// chiudono come per ogni clic fuori.
				if (value) element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
			}),
			onStage<StageKey>(label, 'key', replayKey)
		];
		// La tastiera e' tornata qui: il palco non la riprende da solo.
		const regained = () => sendStage(label, 'invite', false);
		window.addEventListener('focus', regained);
		void invoke('stage_open', { label, kind, args: untrack(() => $state.snapshot(args)), bounds: bounds(element) }).then(
			() => {
				if (closed) void invoke('stage_close', { label }).catch(() => {});
				else opened = true;
			},
			(error: unknown) => {
				studioLog.info('stage', `${kind}: nella pagina principale (${String(error)})`);
				refuseStages();
				failed = true;
				onUnavailable?.();
			}
		);
		return () => {
			closed = true;
			for (const stop of stops) stop();
			window.removeEventListener('focus', regained);
			setStageFocus(label, false);
			opened = false;
			ready = false;
			void invoke('stage_close', { label }).catch(() => {});
		};
	});

	/** Una scorciatoia premuta nel palco passa dal gestore del guscio, con le sue guardie. */
	function replayKey({ up, ...init }: StageKey) {
		const event = new KeyboardEvent(up ? 'keyup' : 'keydown', { ...init, bubbles: true, cancelable: true });
		document.body.dispatchEvent(event);
		// Il guscio l'ha usata: il fuoco che ne segue (composer, dialogo) vale
		// solo se la tastiera torna a questa WebView.
		if (event.defaultPrevented) void invoke('stage_focus', { label: null }).catch(() => {});
	}

	// ---- Posizione ----------------------------------------------------------

	$effect(() => {
		if (!node || !opened || !active) return;
		const element = node;
		let last = '';
		let frame = 0;
		let until = 0;
		const place = () => {
			frame = 0;
			const next = bounds(element);
			const text = `${next.x},${next.y},${next.width},${next.height}`;
			if (text !== last && next.width > 0 && next.height > 0) {
				last = text;
				void invoke('stage_bounds', { label, bounds: next }).catch(() => {});
			}
			if (performance.now() < until) frame = requestAnimationFrame(place);
		};
		// Le colonne si muovono anche senza cambiare la misura del riquadro
		// (animazioni, divisori): per un attimo si segue ogni fotogramma.
		const follow = () => {
			until = performance.now() + FOLLOW_MS;
			frame ||= requestAnimationFrame(place);
		};
		const dragged = (event: PointerEvent) => {
			if (event.buttons) follow();
		};
		const resized = new ResizeObserver(follow);
		resized.observe(element);
		resized.observe(document.documentElement);
		document.addEventListener('transitionrun', follow, true);
		window.addEventListener('pointermove', dragged, { passive: true });
		follow();
		return () => {
			resized.disconnect();
			document.removeEventListener('transitionrun', follow, true);
			window.removeEventListener('pointermove', dragged);
			cancelAnimationFrame(frame);
		};
	});

	$effect(() => {
		if (!node || !opened || !active) {
			covered = false;
			return;
		}
		return watchCover(node, (value) => (covered = value));
	});

	// ---- Visibilita' --------------------------------------------------------

	let turn = 0;

	function dropStill() {
		if (still) URL.revokeObjectURL(still);
		still = null;
	}

	$effect(() => {
		if (!opened || !ready) return;
		const show = active && !covered && !hold;
		const freeze = active && (covered || hold);
		untrack(() => void setVisible(show, freeze));
	});

	async function setVisible(show: boolean, freeze: boolean) {
		const mine = ++turn;
		try {
			if (!show && freeze) {
				const image = await invoke<ArrayBuffer>('stage_snapshot', { label }).catch(() => null);
				if (mine !== turn) return;
				if (image) {
					dropStill();
					still = URL.createObjectURL(new Blob([image], { type: 'image/jpeg' }));
				}
				// La finestrella che copre il palco vuole la tastiera.
				await invoke('stage_focus', { label: null }).catch(() => {});
			}
			if (mine !== turn) return;
			await invoke('stage_visible', { label, visible: show });
			if (show && mine === turn) dropStill();
		} catch (error) {
			studioLog.warn('stage', `visibilita' di ${label}: ${String(error)}`);
		}
	}

	onDestroy(() => {
		turn += 1;
		dropStill();
	});

	/** La tastiera arriva qui con Tab: la si passa alla pagina del palco. */
	function enter() {
		if (!ready || covered || hold) return;
		sendStage(label, 'invite', true);
		void invoke('stage_focus', { label }).catch(() => {});
	}

	/** Manda dati al palco, se e' pronto a riceverli. */
	export function send(channel: 'props' | 'live' | 'post', payload: unknown): void {
		if (ready) sendStage(label, channel, payload);
	}
</script>

{#if failed}
	{@render fallback?.()}
{:else}
	<!-- Tab ci arriva come a ogni altra parte della pagina e prosegue dentro il palco. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div bind:this={node} class="stage" role="group" aria-label={name} tabindex="0" onfocus={enter}>
		{#if still}
			<img src={still} alt="" />
		{:else if !ready}
			{@render placeholder?.()}
		{/if}
	</div>
{/if}

<style>
	.stage {
		width: 100%;
		height: 100%;
		min-height: 0;
		overflow: hidden;
		background: var(--bg-sunken);
	}

	img {
		display: block;
		width: 100%;
		height: 100%;
	}
</style>
