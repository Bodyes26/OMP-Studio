// Dissolvenza mirata allo switch di progetto o di corsia.
//
// Allo switch il guscio non anima le colonne: lascia ferme etichette, composer e
// righe invariate, e dissolve soltanto cio' che e' diverso da prima. Il modulo ha
// due compiti:
//   1. fotografare, PRIMA che le colonne cambino, cio' che ogni regione mostra
//      (`registerSnapshot` + `markSwitch`);
//   2. dissolvere a cascata gli elementi che risultano diversi (`dissolve`).
//
// Chi reagisce allo switch lo fa una volta sola per epoca (`SwitchInfo.epoch`) e
// solo dentro `SWITCH_WINDOW_MS`: un montaggio qualunque, fuori da uno switch, non
// anima mai. Il terminale non partecipa (Still-Room Rule, docs/DESIGN.md).

import { motionReduced } from '#lib/agent/motionState.svelte.ts';

export type SwitchKind = 'project' | 'lane';

export interface SwitchInfo {
	kind: SwitchKind;
	/** Cresce a ogni switch: chi ha gia' reagito a un'epoca non reagisce due volte. */
	epoch: number;
}

/** Durata di un elemento che si dissolve: allineata a --dur-dissolve in app.css. */
export const DISSOLVE_MS = 180;
/** Distanza fra un elemento e il successivo nella cascata. */
const DISSOLVE_STEP_MS = 8;
/** Tetto del ritardo: oltre, la cascata sembrerebbe un caricamento lento. */
export const DISSOLVE_MAX_DELAY_MS = 11 * DISSOLVE_STEP_MS;
/**
 * Tempo entro cui una regione che si monta o riceve dati in ritardo (albero file,
 * file non ancora in cache) conta ancora come parte dello switch.
 */
const SWITCH_WINDOW_MS = 1500;

const providers = new Map<string, () => unknown>();
const captured = new Map<string, unknown>();
let current: (SwitchInfo & { at: number }) | null = null;
let epoch = 0;

/**
 * Una regione dichiara come fotografare cio' che mostra. Restituisce la funzione
 * che annulla la registrazione, da usare come ritorno di un `$effect`.
 */
export function registerSnapshot(name: string, snapshot: () => unknown): () => void {
	providers.set(name, snapshot);
	return () => {
		if (providers.get(name) === snapshot) providers.delete(name);
	};
}

/**
 * Prima che il DOM cambi (`$effect.pre`), confronta le regioni solo fra corsie:
 * tra progetti non c'e' continuita' di righe, quindi la fotografia non serve.
 * `animate` falso (cambio arrivato mentre il precedente era ancora in corso)
 * spegne la dissolvenza: scorrendo rapidamente non si accoda movimento che
 * nessuno vedrebbe (PERF-016, PERF-017).
 */
export function markSwitch(kind: SwitchKind, animate = true): void {
	captured.clear();
	if (!animate || motionReduced()) {
		current = null;
		return;
	}
	current = { kind, epoch: ++epoch, at: Date.now() };
	if (kind === 'project') return;
	for (const [name, snapshot] of providers) {
		try {
			captured.set(name, snapshot());
		} catch {
			// Una fotografia mancata vale come regione senza stato precedente: tutto nuovo.
		}
	}
}

/** Lo switch in corso, se la finestra e' ancora aperta. */
export function pendingSwitch(): SwitchInfo | null {
	if (!current || Date.now() - current.at > SWITCH_WINDOW_MS || motionReduced()) return null;
	return current;
}

/** Cio' che la regione `name` mostrava quando e' partito l'ultimo switch. */
export function switchSnapshot<T>(name: string): T | undefined {
	return captured.get(name) as T | undefined;
}

/**
 * Dissolve gli elementi dati, a cascata nell'ordine ricevuto. La classe
 * `.sw-dissolve` (app.css) dichiara solo la fase di partenza e viene tolta a
 * fine animazione: l'elemento torna allo stato naturale, senza residui.
 * Con movimento ridotto non fa nulla.
 */
export function dissolve(targets: Iterable<Element>): void {
	if (motionReduced()) return;
	// Un solo timer di sicurezza per gruppo, anche se la vista viene smontata.
	const pending = new Set<HTMLElement>();
	let timer: number;
	const finish = (target: HTMLElement) => {
		target.classList.remove('sw-dissolve');
		target.style.removeProperty('--sw-delay');
		target.removeEventListener('animationend', onEnd);
		target.removeEventListener('animationcancel', onEnd);
		pending.delete(target);
		if (!pending.size) window.clearTimeout(timer);
	};
	function onEnd(event: AnimationEvent) {
		if (event.target === event.currentTarget && event.animationName === 'sw-dissolve-in') {
			finish(event.currentTarget as HTMLElement);
		}
	}
	for (const target of targets) {
		if (!(target instanceof HTMLElement) || !target.isConnected || target.classList.contains('sw-dissolve')) continue;
		const delay = Math.min(pending.size * DISSOLVE_STEP_MS, DISSOLVE_MAX_DELAY_MS);
		pending.add(target);
		target.style.setProperty('--sw-delay', `${delay}ms`);
		target.classList.add('sw-dissolve');
		target.addEventListener('animationend', onEnd);
		target.addEventListener('animationcancel', onEnd);
	}
	if (pending.size) {
		timer = window.setTimeout(() => pending.forEach(finish), DISSOLVE_MS + DISSOLVE_MAX_DELAY_MS + 120);
	}
}
