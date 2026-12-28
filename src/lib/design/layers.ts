// Livelli delle tavole (SD-025, SD-026, SD-027).
//
// Cambiare l'indirizzo di un iframe lo svuota e ne perde lo stato. Ogni tavola
// ha quindi una pila di livelli, uno per documento generato: versioni con la
// stessa tavola condividono il livello, le ultime versioni guardate lo tengono
// vivo e quello vecchio resta a video finche' il nuovo non e' disegnato.
// Qui sta solo la contabilita', senza DOM: chi si tiene, chi si libera, chi si
// vede.
//
// L'ordine di livelli e tavole e' sempre quello di inserimento: spostare un
// iframe nel DOM lo ricarica.

/** Versioni guardate che restano vive (SD-026). */
export const KEPT_VERSIONS = 3;

export interface BoardSource {
	frameId: string;
	/** Documento generato: con l'id della tavola identifica il livello. */
	html: string;
	width: number;
	height: number;
	interactive: boolean;
}

export interface Layer extends BoardSource {
	readonly id: number;
	/** Vero dopo il `load` (o dopo il tempo massimo). */
	ready: boolean;
}

/**
 * `shown`: a video; `incoming`: a video mentre entra in dissolvenza sopra
 * `outgoing`; `loading`: disegnato ma trasparente; `hidden`: tenuto vivo.
 */
export type LayerRole = 'shown' | 'incoming' | 'outgoing' | 'loading' | 'hidden';

export interface Slot {
	frameId: string;
	/** Falso: la tavola non e' nella versione mostrata. */
	present: boolean;
	layers: Array<{ layer: Layer; role: LayerRole }>;
}

export class LayerStack {
	#nextId = 0;
	#layers: Layer[] = [];
	#frames: string[] = [];
	#key: string | null = null;
	/** Livello voluto per ogni tavola della versione mostrata. */
	#current = new Map<string, Layer>();
	/** Versioni guardate, la piu' recente in fondo. */
	#recent: Array<{ key: string; boards: Map<string, Layer> }> = [];
	#preload = new Map<string, Map<string, Layer>>();
	/** Livello a video per tavola: puo' essere di una versione precedente. */
	#shown = new Map<string, Layer>();
	/** Dissolvenze in corso: tavola -> livello che esce (null: tavola nuova). */
	#fading = new Map<string, Layer | null>();
	#animate = true;

	get key(): string | null {
		return this.#key;
	}

	get layers(): readonly Layer[] {
		return this.#layers;
	}

	/** Vero se un caricamento o una dissolvenza non sono finiti. */
	get pending(): boolean {
		return this.#fading.size > 0 || !this.loaded;
	}

	/** Vero se ogni tavola della versione mostrata ha a video il suo livello. */
	get loaded(): boolean {
		for (const [frameId, layer] of this.#current) if (this.#shown.get(frameId) !== layer) return false;
		return true;
	}

	/** Passa a una versione. Con un cambio ancora in corso lo scambio e' netto. */
	show(key: string, boards: readonly BoardSource[], animate = true): void {
		if (key !== this.#key) {
			this.#animate = animate && !(this.#key !== null && this.pending);
			if (!this.#animate) this.#fading.clear();
		}
		const previous = this.#current;
		const next = new Map(boards.map((board) => [board.frameId, this.#layer(board)]));
		for (const [frameId, layer] of next) {
			// Una tavola che rientra non mostra il contenuto di quando e' uscita.
			if (!previous.has(frameId) && this.#shown.get(frameId) !== layer) this.#shown.delete(frameId);
		}
		for (const frameId of previous.keys()) if (!next.has(frameId)) this.#fading.delete(frameId);
		this.#key = key;
		this.#current = next;
		this.#recent = [...this.#recent.filter((version) => version.key !== key), { key, boards: next }].slice(-KEPT_VERSIONS);
		this.#preload.delete(key);
		for (const [frameId, layer] of next) if (layer.ready) this.#promote(frameId, layer);
		this.#prune();
	}

	/** Il livello e' disegnato. Un arrivo tardivo resta nascosto. */
	ready(id: number): void {
		const layer = this.#layers.find((l) => l.id === id);
		if (!layer || layer.ready) return;
		layer.ready = true;
		if (this.#current.get(layer.frameId) === layer) this.#promote(layer.frameId, layer);
		this.#prune();
	}

	/** Fine della dissolvenza di `id`. */
	settle(frameId: string, id: number): void {
		if (this.#shown.get(frameId)?.id !== id) return;
		this.#fading.delete(frameId);
		this.#prune();
	}

	/** Livelli che stanno entrando in dissolvenza. */
	incoming(): Array<{ frameId: string; id: number }> {
		return [...this.#fading.keys()].map((frameId) => ({ frameId, id: this.#shown.get(frameId)!.id }));
	}

	/** Vero se la versione e' gia' tenuta viva: prepararla non serve. */
	kept(key: string): boolean {
		return this.#recent.some((version) => version.key === key);
	}

	/** Prepara una tavola di una versione vicina; non conta fra quelle tenute. */
	preload(key: string, board: BoardSource): void {
		if (this.kept(key)) return;
		let boards = this.#preload.get(key);
		if (!boards) this.#preload.set(key, (boards = new Map()));
		boards.set(board.frameId, this.#layer(board));
	}

	keepPreloads(keys: readonly string[]): void {
		for (const key of this.#preload.keys()) if (!keys.includes(key)) this.#preload.delete(key);
		this.#prune();
	}

	/** Ricarica la tavola: un livello nuovo prende il posto del vecchio ovunque. */
	restart(frameId: string, animate = true): void {
		const old = this.#current.get(frameId);
		if (!old) return;
		const fresh: Layer = { ...old, id: ++this.#nextId, ready: false };
		this.#layers.push(fresh);
		for (const boards of [this.#current, ...this.#recent.map((v) => v.boards), ...this.#preload.values()]) {
			if (boards.get(frameId) === old) boards.set(frameId, fresh);
		}
		this.#animate = animate;
		this.#fading.delete(frameId);
		this.#prune();
	}

	present(frameId: string): boolean {
		return this.#current.has(frameId);
	}

	/** Il livello voluto dalla versione mostrata. */
	target(frameId: string): Layer | undefined {
		return this.#current.get(frameId);
	}

	/** Il livello che l'utente sta vedendo. */
	visible(frameId: string): Layer | undefined {
		return this.#current.has(frameId) ? this.#shown.get(frameId) : undefined;
	}

	role(layer: Layer): LayerRole {
		const { frameId } = layer;
		if (this.#shown.get(frameId) === layer) return this.#fading.has(frameId) ? 'incoming' : 'shown';
		if (this.#fading.get(frameId) === layer) return 'outgoing';
		return !layer.ready && this.#current.get(frameId) === layer ? 'loading' : 'hidden';
	}

	slots(): Slot[] {
		return this.#frames.map((frameId) => ({
			frameId,
			present: this.#current.has(frameId),
			layers: this.#layers.filter((l) => l.frameId === frameId).map((layer) => ({ layer, role: this.role(layer) }))
		}));
	}

	#layer(board: BoardSource): Layer {
		const found = this.#layers.find((l) => l.frameId === board.frameId && l.html === board.html);
		if (found) return found;
		const layer: Layer = { ...board, id: ++this.#nextId, ready: false };
		this.#layers.push(layer);
		if (!this.#frames.includes(board.frameId)) this.#frames.push(board.frameId);
		return layer;
	}

	#promote(frameId: string, layer: Layer): void {
		const previous = this.#shown.get(frameId);
		if (previous === layer) return;
		this.#shown.set(frameId, layer);
		if (this.#animate) this.#fading.set(frameId, previous ?? null);
		else this.#fading.delete(frameId);
	}

	/** Libera i livelli che nessuna versione tenuta, preparata o a video usa. */
	#prune(): void {
		const live = new Set<Layer>();
		for (const version of this.#recent) for (const layer of version.boards.values()) live.add(layer);
		for (const boards of this.#preload.values()) for (const layer of boards.values()) live.add(layer);
		for (const frameId of this.#current.keys()) {
			const shown = this.#shown.get(frameId);
			if (shown) live.add(shown);
			const leaving = this.#fading.get(frameId);
			if (leaving) live.add(leaving);
		}
		this.#layers = this.#layers.filter((layer) => live.has(layer));
		for (const [frameId, layer] of this.#shown) if (!live.has(layer)) this.#shown.delete(frameId);
		this.#frames = this.#frames.filter((frameId) => this.#layers.some((l) => l.frameId === frameId));
	}
}
