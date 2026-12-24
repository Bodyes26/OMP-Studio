/**
 * Indici incrementali del transcript.
 *
 * Due pre-passate del transcript leggono tutta la storia a ogni flush dello
 * streaming: le tracce dei todo (il `TodoTraceTracker` e' cumulativo, quindi
 * una lista creata fuori dalla finestra conta ancora) e le frasi `studio_headsup`
 * per turno. Con `entries` mai potato, il costo per frame cresce con la chat.
 *
 * Qui le entry si visitano **una volta sola** quando compaiono e si conservano
 * solo quelle che servono (chiamate `todo`, `studio_headsup`): il costo per
 * flush torna a dipendere dal numero di quelle, non dalla lunghezza della
 * storia. Le entry possono cambiare sul posto (`result` arriva a fine
 * chiamata), quindi la firma di ciascuna si ricontrolla a ogni giro e, solo se
 * e' cambiata, il tracker viene rigiocato: poche decine di chiamate, non
 * migliaia di entry.
 *
 * Se la storia torna indietro (diramazione, compattazione, annullo di un
 * invio) la scansione riparte da zero, cosi' l'indice non puo' restare
 * disallineato rispetto all'array.
 */

import type { ToolEntry, TranscriptEntry } from '../session.svelte';
import { TodoTraceTracker, type TodoTraceItem } from '../todoTrace';
import { agentHeadsUp, isHeadsUpToolEntry } from '../turnHeadsUp';
import { todoGapsByTurns, type TodoGaps, type TodoTurn } from '../turnReview';

type HeadsUpLookup = Map<number, { text: string; entryId: number }>;

export class TranscriptIndex {
	/** Quante entry di `session.entries` sono gia' state visitate. */
	#cursor = 0;
	/** Estremi visti: se cambiano, l'array non e' piu' un'estensione del precedente. */
	#firstSeen: TranscriptEntry | null = null;
	#lastSeen: TranscriptEntry | null = null;
	/** Turno corrente: id del messaggio utente, `-1` prima del primo. */
	#turn = -1;
	// Il numero delle operazioni non dipende dalle righe visibili: un todo
	// puo' non produrre tracce o produrne piu' di una.
	#calls = new Map<number, number>();

	/** Chiamate `todo` di tutta la storia, in ordine di comparsa. */
	#todo: ToolEntry[] = [];
	#todoSignature: unknown[][] = [];
	#todoTraces = new Map<number, TodoTraceItem[]>();
	/** Turno di ciascuna chiamata `todo`, nello stesso ordine. */
	#todoTurn: number[] = [];
	/** Id dei messaggi utente visti, in ordine: ogni turno ha il suo stato. */
	#turns: number[] = [];
	#todoGaps = new Map<number, TodoGaps>();
	#todoGapsTurns = 0;

	/** Chiamate `studio_headsup` per turno (di solito zero o una). */
	#headsUpByTurn = new Map<number, ToolEntry[]>();
	/**
	 * Mappa gia' composta e impronta delle chiamate che puo' cambiarla. Il
	 * transcript la richiede a ogni flush dello streaming: senza cache si
	 * ricomponeva a ogni token una mappa che di solito non cambia mai.
	 */
	#headsUpCache: HeadsUpLookup | null = null;
	#headsUpSignature: { call: ToolEntry; text: unknown; message: unknown; failed: boolean }[] = [];

	#reset(): void {
		this.#cursor = 0;
		this.#firstSeen = null;
		this.#lastSeen = null;
		this.#turn = -1;
		this.#calls.clear();
		this.#todo = [];
		this.#todoSignature = [];
		this.#todoTraces = new Map();
		this.#todoTurn = [];
		this.#turns = [];
		this.#todoGaps = new Map();
		this.#todoGapsTurns = 0;
		this.#headsUpByTurn = new Map();
		this.#headsUpCache = null;
		this.#headsUpSignature = [];
	}

	/** Visita le sole entry nuove; riparte da capo se la storia e' stata riscritta. */
	#scan(entries: readonly TranscriptEntry[]): void {
		// Il prefisso visitato deve essere lo stesso di prima: un array piu'
		// corto (potatura, compattazione) o un primo elemento diverso (storia
		// sostituita) invalidano tutto l'indice.
		if (
			entries.length < this.#cursor ||
			(this.#cursor > 0 && (entries[0] !== this.#firstSeen || entries[this.#cursor - 1] !== this.#lastSeen))
		) {
			this.#reset();
		}
		for (let i = this.#cursor; i < entries.length; i++) {
			const entry = entries[i];
			if (entry.kind === 'user') {
				this.#turn = entry.id;
				this.#turns.push(entry.id);
			} else if (entry.kind === 'tool') {
				if (!isHeadsUpToolEntry(entry)) this.#calls.set(this.#turn, (this.#calls.get(this.#turn) ?? 0) + 1);
				if (entry.toolName === 'todo') {
					this.#todo.push(entry);
					this.#todoTurn.push(this.#turn);
				} else if (isHeadsUpToolEntry(entry)) {
					this.#headsUpCache = null;
					const list = this.#headsUpByTurn.get(this.#turn);
					if (list) list.push(entry);
					else this.#headsUpByTurn.set(this.#turn, [entry]);
				}
			}
		}
		this.#cursor = entries.length;
		this.#firstSeen = entries.length > 0 ? entries[0] : null;
		this.#lastSeen = entries.length > 0 ? entries[entries.length - 1] : null;
	}

	toolCallsByTurn(entries: readonly TranscriptEntry[]): ReadonlyMap<number, number> {
		this.#scan(entries);
		return this.#calls;
	}

	/**
	 * Tracce dei todo per id della chiamata che le ha prodotte, su tutta la
	 * storia: le righe visibili restano corrette anche quando la lista e'
	 * nata prima della finestra mostrata.
	 */
	todoTraces(entries: readonly TranscriptEntry[]): Map<number, TodoTraceItem[]> {
		this.#scan(entries);
		let changed = this.#todoTraces.size !== this.#todo.length || this.#todoGapsTurns !== this.#turns.length;
		for (let i = 0; i < this.#todo.length && !changed; i++) {
			const entry = this.#todo[i];
			const previous = this.#todoSignature[i];
			if (
				!previous ||
				previous[0] !== entry.args ||
				previous[1] !== entry.result ||
				previous[2] !== entry.running
			) {
				changed = true;
			}
		}
		if (!changed) return this.#todoTraces;
		for (let i = 0; i < this.#todo.length; i++) {
			const entry = this.#todo[i];
			this.#todoSignature[i] = [entry.args, entry.result, entry.running];
		}

		// Rigioco del tracker: le tracce sono un accumulo, quindi una chiamata
		// cambiata riconfigura anche le successive. Il numero di chiamate `todo`
		// di una chat e' piccolo; il costo non dipende dalla lunghezza della storia.
		const tracker = new TodoTraceTracker();
		const traces = new Map<number, TodoTraceItem[]>();
		for (const entry of this.#todo) {
			traces.set(entry.id, tracker.process({ args: entry.args, result: entry.result }));
		}
		this.#todoTraces = traces;
		const byTurn = new Map<number, ToolEntry[]>();
		this.#todo.forEach((entry, i) => {
			const calls = byTurn.get(this.#todoTurn[i]);
			if (calls) calls.push(entry);
			else byTurn.set(this.#todoTurn[i], [entry]);
		});
		// Anche i turni senza chiamate `todo` ereditano le voci aperte: l'ultimo
		// turno deve poterle mostrare (CRI-005).
		const turns: TodoTurn[] = [];
		const beforeFirst = byTurn.get(-1);
		if (beforeFirst) turns.push({ turn: -1, calls: beforeFirst });
		for (const turn of this.#turns) turns.push({ turn, calls: byTurn.get(turn) ?? [] });
		this.#todoGaps = todoGapsByTurns(turns);
		this.#todoGapsTurns = this.#turns.length;
		return traces;
	}

	/** Voci della lista rimaste aperte o tolte, per turno (CRI-005). */
	todoGapsByTurn(entries: readonly TranscriptEntry[]): ReadonlyMap<number, TodoGaps> {
		this.todoTraces(entries);
		return this.#todoGaps;
	}

	/**
	 * Frasi `studio_headsup` per id del messaggio utente che apre il turno.
	 * Gli argomenti possono completarsi sul posto: confrontiamo i campi
	 * letti da agentHeadsUp, non l'identita' degli oggetti che li contengono.
	 */
	headsUpByTurn(entries: readonly TranscriptEntry[]): HeadsUpLookup {
		this.#scan(entries);
		if (this.#headsUpCache && this.#headsUpSignature.every(({ call, text, message, failed }) =>
			call.args?.text === text && call.args?.message === message && !!call.result?.isError === failed
		)) return this.#headsUpCache;

		const map: HeadsUpLookup = new Map();
		this.#headsUpSignature.length = 0;
		for (const [turn, calls] of this.#headsUpByTurn) {
			for (const call of calls) {
				this.#headsUpSignature.push({
					call, text: call.args?.text, message: call.args?.message, failed: !!call.result?.isError
				});
			}
			const found = agentHeadsUp(calls);
			if (found) map.set(turn, found);
		}
		this.#headsUpCache = map;
		return map;
	}
}
