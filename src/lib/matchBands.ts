/**
 * Fondo animato del testo trovato (GRA-024): una fascia nel colore del tema che si
 * allunga sotto le lettere mentre si scrive e si ritira quando si cancella.
 *
 *   <span class="nome" use:matchBands={looseHits(query, name)}>{name}</span>
 *
 * L'elemento contiene un solo nodo di testo, mai spezzato: crenatura, ellissi e
 * lettura vocale restano quelle di sempre. Le fasce sono figli assoluti dietro al
 * testo; colore e movimento stanno in `studio.css` (`.match-band`).
 */

import type { TextHit } from './textHits.ts';

interface Host {
	hits: readonly TextHit[];
	/** Fasce vive: chiave «parola:riga», perche' un testo a capo ne ha una per riga. */
	bands: Map<string, HTMLElement>;
	/** Fuori vista non si misura niente: un elenco puo' avere migliaia di righe. */
	visible: boolean;
	changedAt: number;
}

interface Box {
	key: string;
	left: number;
	top: number;
	width: number;
	height: number;
}

const hosts = new Map<HTMLElement, Host>();
const pending = new Set<HTMLElement>();
let resizes: ResizeObserver | undefined;
let sightings: IntersectionObserver | undefined;

/** Dopo questo tempo una riga entra in vista per lo scorrimento, non per la ricerca: la fascia c'e' gia'. */
const TYPED_MS = 200;

/** Una ricerca aggiorna decine di righe insieme: un solo giro per tasto. */
function schedule(node: HTMLElement) {
	if (pending.size === 0) queueMicrotask(flush);
	pending.add(node);
}

// Prima tutte le letture, poi tutte le scritture: un solo calcolo del layout.
function flush() {
	const plans: [Host, HTMLElement, Box[]][] = [];
	for (const node of pending) {
		const host = hosts.get(node);
		if (host?.visible && node.isConnected) plans.push([host, node, measure(node, host.hits)]);
	}
	pending.clear();
	for (const [host, node, boxes] of plans) paint(host, node, boxes);
}

function measure(node: HTMLElement, hits: readonly TextHit[]): Box[] {
	if (!hits.some(Boolean)) return [];
	const text = [...node.childNodes].find((child): child is Text => child instanceof Text && child.data.trim() !== '');
	const origin = node.getClientRects()[0];
	if (!text || !origin) return [];
	const boxes: Box[] = [];
	hits.forEach((hit, word) => {
		if (!hit || hit[1] > text.length) return;
		const range = document.createRange();
		range.setStart(text, hit[0]);
		range.setEnd(text, hit[1]);
		[...range.getClientRects()].forEach((rect, line) => {
			if (rect.width === 0) return;
			boxes.push({
				key: `${word}:${line}`,
				left: rect.left - origin.left - node.clientLeft,
				top: rect.top - origin.top - node.clientTop,
				width: rect.width,
				height: rect.height
			});
		});
	});
	return boxes;
}

function paint(host: Host, node: HTMLElement, boxes: Box[]) {
	const kept = new Set<string>();
	const typed = performance.now() - host.changedAt < TYPED_MS;
	for (const box of boxes) {
		kept.add(box.key);
		let band = host.bands.get(box.key);
		if (!band) {
			band = document.createElement('i');
			band.className = 'match-band';
			if (!typed) band.style.animation = 'none';
			band.setAttribute('aria-hidden', 'true');
			host.bands.set(box.key, band);
			node.append(band);
		}
		band.style.left = `${box.left}px`;
		band.style.top = `${box.top}px`;
		band.style.width = `${box.width}px`;
		band.style.height = `${box.height}px`;
	}
	for (const [key, band] of host.bands) {
		if (kept.has(key)) continue;
		host.bands.delete(key);
		retract(band);
	}
}

/** Tempo largo rispetto a `--dur-row`: a quel punto la fascia ritirata non si vede piu'. */
const RETRACT_MS = 300;

function retract(band: HTMLElement) {
	band.style.width = '0px';
	setTimeout(() => band.remove(), RETRACT_MS);
}

function observe() {
	// Un testo che va a capo cambia misura quando cambia lo spazio.
	resizes ??= new ResizeObserver((entries) => {
		for (const { target } of entries) schedule(target as HTMLElement);
	});
	sightings ??= new IntersectionObserver((entries) => {
		for (const { target, isIntersecting } of entries) {
			const host = hosts.get(target as HTMLElement);
			if (!host) continue;
			host.visible = isIntersecting;
			if (isIntersecting) schedule(target as HTMLElement);
		}
	});
	return { resizes, sightings };
}

export function matchBands(node: HTMLElement, hits: readonly TextHit[]) {
	const host: Host = { hits, bands: new Map(), visible: false, changedAt: performance.now() };
	hosts.set(node, host);
	// Un attributo, non una classe: Svelte riscrive `class` quando cambia.
	node.dataset.matchText = '';
	let observed = false;

	function apply() {
		const wanted = host.hits.some(Boolean);
		if (!host.visible) {
			for (const band of host.bands.values()) band.remove();
			host.bands.clear();
		}
		if (host.visible && (wanted || host.bands.size > 0)) schedule(node);
		if (wanted === observed) return;
		observed = wanted;
		const observers = observe();
		for (const observer of [observers.resizes, observers.sightings]) {
			if (wanted) observer.observe(node);
			else observer.unobserve(node);
		}
	}
	apply();

	return {
		update(next: readonly TextHit[]) {
			host.hits = next;
			host.changedAt = performance.now();
			apply();
		},
		destroy() {
			resizes?.unobserve(node);
			sightings?.unobserve(node);
			hosts.delete(node);
			pending.delete(node);
		}
	};
}
