/**
 * motion.ts — Transizioni Svelte di Studio Remote sulla grammatica di Studio.
 *
 * Una sola curva per ogni ingresso, `--ease-reveal` (`revealEase` di Studio),
 * e le durate a token di `src/lib/styles/studio.css`: 150 ms per cio' che
 * galleggia (menu, pillole), 240 ms per pannelli e dialoghi, 420 ms per le
 * sezioni che si piegano. Le uscite ripercorrono la stessa curva all'indietro,
 * piu' brevi. Il telefono aggiunge solo i movimenti che Studio non ha: il
 * foglio che sale dal fondo e la chat che entra da destra.
 * Con il movimento ridotto ogni transizione dura zero.
 */
import { flip } from 'svelte/animate';
import type { TransitionConfig } from 'svelte/transition';
import type { AnimationConfig } from 'svelte/animate';
import { revealEase, rvLift, trayFold } from '#lib/agent/motion.ts';

type TransitionOpts = { direction?: 'in' | 'out' | 'both' };

const NONE: TransitionConfig = { duration: 0 };

/** Durate a token (`--dur-menu`, `--dur-slow`, uscite al 75%). */
const DUR_MENU = 150;
const DUR_SLOW = 240;
const DUR_EXIT = 180;

function isReducedMotion(): boolean {
	return typeof window !== 'undefined' &&
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function exiting(opts?: TransitionOpts): boolean {
	return opts?.direction === 'out';
}

/** Velo dietro i fogli: dissolvenza alla stessa misura del foglio. */
export function scrim(_node: Element, _params?: unknown, opts?: TransitionOpts): TransitionConfig {
	if (isReducedMotion()) return NONE;
	return {
		duration: exiting(opts) ? DUR_EXIT : DUR_SLOW,
		easing: revealEase,
		css: (t) => `opacity: ${t}`
	};
}

/** Foglio che sale dal fondo, con la sfocatura d'ingresso dei pannelli di Studio. */
export function bottomSheet(_node: Element, _params?: unknown, opts?: TransitionOpts): TransitionConfig {
	if (isReducedMotion()) return NONE;
	return {
		duration: exiting(opts) ? DUR_EXIT : 280,
		easing: revealEase,
		css: (_t, u) => `transform: translate3d(0, ${u * 100}%, 0)`
	};
}

/** Foglio dal fondo sotto i 640 px, dialogo `rvLift` di Studio sopra. */
export function responsiveDialog(node: Element, params?: unknown, opts?: TransitionOpts): TransitionConfig {
	if (isReducedMotion()) return NONE;
	const isDesktop = typeof window !== 'undefined' &&
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(min-width: 640px)').matches;
	if (!isDesktop) return bottomSheet(node, params, opts);
	return rvLift(node, { duration: exiting(opts) ? DUR_EXIT : DUR_SLOW, blur: 3 });
}

/**
 * Chat a schermo intero: entra da destra come una pagina del telefono (<1024 px),
 * dissolve affiancata all'elenco sugli schermi larghi.
 */
export function chatTransition(_node: Element, _params?: unknown, opts?: TransitionOpts): TransitionConfig {
	if (isReducedMotion()) return NONE;
	const isDesktop = typeof window !== 'undefined' &&
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(min-width: 1024px)').matches;
	if (isDesktop) {
		return {
			duration: exiting(opts) ? 120 : DUR_SLOW,
			easing: revealEase,
			css: (t) => `opacity: ${t}`
		};
	}
	return {
		duration: exiting(opts) ? 220 : 300,
		easing: revealEase,
		css: (_t, u) => `transform: translate3d(${u * 100}%, 0, 0)`
	};
}

/** Sezione che si apre e si chiude in altezza (rami, coda, passaggi): `trayFold` di Studio. */
export function accordionFold(node: Element): TransitionConfig {
	if (isReducedMotion()) return NONE;
	return trayFold(node);
}

/** Avviso che scende dall'alto. */
export function dropNotice(node: Element, _params?: unknown, opts?: TransitionOpts): TransitionConfig {
	if (isReducedMotion()) return NONE;
	return rvLift(node, { duration: exiting(opts) ? DUR_MENU : DUR_SLOW, distance: -8, blur: 3 });
}

/** Cio' che galleggia sopra la conversazione (pillole, avvisi, vassoi): `rv-lift` dei menu. */
export function popFloat(node: Element, _params?: unknown, opts?: TransitionOpts): TransitionConfig {
	if (isReducedMotion()) return NONE;
	return rvLift(node, { duration: exiting(opts) ? 120 : DUR_MENU, distance: 8, blur: 3 });
}

/** Scorrimento degli elementi di una lista al cambio d'ordine o alla rimozione. */
export function listReorder(node: Element, rects: { from: DOMRect; to: DOMRect }): AnimationConfig {
	if (isReducedMotion()) return { duration: 0 };
	return flip(node, rects, {
		duration: (distance) => Math.min(360, 160 + Math.sqrt(distance) * 8),
		easing: revealEase
	});
}
