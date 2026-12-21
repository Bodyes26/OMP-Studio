/**
 * Misura una riga della coda solo quando e' vicina alla vista.
 *
 * Le righe della coda usano `content-visibility: auto`: leggere subito
 * `scrollHeight` per tutte le righe forzerebbe il layout proprio di quelle
 * che il browser sta saltando. Un solo IntersectionObserver e un solo
 * ResizeObserver, condivisi fra le righe dello stesso contenitore, limitano
 * il lavoro a quelle visibili. Una riga lontana segna solo che la misura
 * e' da rifare e la esegue quando entra nel margine.
 */

type Measure = (node: HTMLElement) => void;

interface Entry {
	/** Elemento da osservare: la riga esterna, non il corpo dentro la parte differita. */
	target: HTMLElement;
	/** Elemento misurato. */
	node: HTMLElement;
	measure: Measure;
	visible: boolean;
	dirty: boolean;
}

interface Bucket {
	intersection: IntersectionObserver;
	resize: ResizeObserver;
	entries: Set<Entry>;
}

export interface QueueRowMeasureParams {
	measure: Measure;
	/** Cambia quando il contenuto o la densita' richiedono una nuova misura. */
	revision: string;
}

const buckets = new Map<Element | null, Bucket>();
const entries = new Map<HTMLElement, Entry>();

function findScrollRoot(node: HTMLElement): Element | null {
	const root = node.closest('[data-queue-scroll]');
	return root instanceof HTMLElement ? root : null;
}

function measureEntry(entry: Entry): void {
	if (!entry.dirty) return;
	entry.dirty = false;
	entry.measure(entry.node);
}

function bucketFor(root: Element | null): Bucket | null {
	if (typeof IntersectionObserver === 'undefined' || typeof ResizeObserver === 'undefined') {
		return null;
	}
	const existing = buckets.get(root);
	if (existing) return existing;

	const bucketEntries = new Set<Entry>();
	const resize = new ResizeObserver((records) => {
		for (const record of records) {
			const entry = entries.get(record.target as HTMLElement);
			if (!entry || !entry.visible) continue;
			entry.dirty = true;
			measureEntry(entry);
		}
	});
	const intersection = new IntersectionObserver(
		(records) => {
			for (const record of records) {
				const entry = entries.get(record.target as HTMLElement);
				if (!entry) continue;
				if (record.isIntersecting) {
					entry.visible = true;
					entry.dirty = true;
					resize.observe(entry.target);
					measureEntry(entry);
				} else if (entry.visible) {
					entry.visible = false;
					entry.dirty = true;
					resize.unobserve(entry.target);
				}
			}
		},
		{ root, rootMargin: '320px 0px' }
	);
	const bucket: Bucket = { intersection, resize, entries: bucketEntries };
	buckets.set(root, bucket);
	return bucket;
}

/**
 * Azione Svelte per la misura differita di una riga della coda.
 * Il parametro `revision` deve includere tutto cio' che cambia l'ingombro
 * del corpo (testo, densita', espansione).
 */
export function queueRowMeasure(node: HTMLElement, params: QueueRowMeasureParams) {
	let current = params;
	const target = node.closest<HTMLElement>('.task-row') ?? node;
	const entry: Entry = {
		target,
		node,
		measure: params.measure,
		visible: false,
		dirty: true
	};
	const root = findScrollRoot(node);
	const bucket = bucketFor(root);
	entries.set(target, entry);

	if (bucket) {
		bucket.entries.add(entry);
		bucket.intersection.observe(target);
	} else {
		entry.visible = true;
		measureEntry(entry);
	}

	return {
		update(next: QueueRowMeasureParams) {
			const changed = next.revision !== current.revision;
			current = next;
			entry.measure = next.measure;
			if (!changed) return;
			entry.dirty = true;
			if (entry.visible) measureEntry(entry);
		},
		destroy() {
			entries.delete(target);
			if (!bucket) return;
			bucket.intersection.unobserve(target);
			bucket.resize.unobserve(target);
			bucket.entries.delete(entry);
			if (bucket.entries.size === 0) {
				bucket.intersection.disconnect();
				bucket.resize.disconnect();
				buckets.delete(root);
			}
		}
	};
}
