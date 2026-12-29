/**
 * Tutti i toast e gli avvisi di Studio, in un mazzo solo (`NoticeDeck.svelte`).
 *
 * Un avviso e' un dato, non un pezzo di pagina: cosi' puo' animare l'uscita
 * anche dopo che chi l'ha aperto e' gia' sparito, con il testo ancora intero.
 *
 * - `noticeDeck.show()` per un esito che capita e basta;
 * - `useNotices()` in un componente per uno stato: l'avviso resta finche' lo
 *   stato e' vero e se ne va con lui.
 */

import { untrack } from 'svelte';

export type NoticeTone = 'info' | 'warn' | 'error';

/** Un esito da leggere al volo, e uno con un'azione o un motivo. Mai piu' di 5 s. */
export const NOTICE_MS = { brief: 3000, read: 5000 } as const;

export interface NoticeAction {
	label: string;
	run: () => void;
	primary?: boolean;
	disabled?: boolean;
	title?: string;
	/** L'azione esaurisce l'avviso: si chiude insieme al clic. */
	closes?: boolean;
}

export interface Notice {
	tone: NoticeTone;
	text: string;
	/** Accanto al testo, attenuato. */
	detail?: string;
	/** Riga sotto, per spiegazioni e fasi. */
	note?: string;
	/** Una riga sola, troncata: l'anteprima di un messaggio. */
	preview?: string;
	/** Senza durata l'avviso resta finche' qualcuno lo toglie. */
	duration?: number;
	actions?: readonly NoticeAction[];
	/** `false`: niente X, l'avviso racconta uno stato che si chiude altrove. */
	closable?: boolean;
	/** Chiuso con la X o scaduto: chi tiene lo stato lo azzera qui. */
	onClose?: () => void;
}

export interface NoticeEntry extends Notice {
	id: number;
}

/** Oltre, il toast piu' vecchio non lo leggerebbe comunque nessuno. */
const MAX_TIMED = 6;

/**
 * Dal davanti al fondo: prima gli esiti a tempo, il piu' recente in testa, poi
 * quelli che restano. Un errore fisso davanti terrebbe fermi tutti gli altri.
 */
export function orderNotices(entries: readonly NoticeEntry[]): NoticeEntry[] {
	return [...entries].sort((a, b) =>
		Number(Boolean(b.duration)) - Number(Boolean(a.duration)) || b.id - a.id);
}

/**
 * Quanto resta davanti un esito a tempo. Con altri in attesa nessuno supera il
 * tempo breve; chi torna davanti dopo essere stato coperto ha almeno 2 s.
 */
export function frontSpan(duration: number, left: number | undefined, crowded: boolean): number {
	const span = left === undefined ? duration : Math.max(left, 2000);
	return crowded ? Math.min(span, NOTICE_MS.brief) : Math.min(span, duration);
}

/** Esportata per i test: il mazzo si prova senza finestra. */
export class NoticeDeckStore {
	entries = $state.raw<readonly NoticeEntry[]>([]);
	/** Spazio che il composer lascia libero per gli avvisi che restano. */
	room = $state(0);
	private sequence = 0;

	show(notice: Notice): number {
		const id = ++this.sequence;
		// Lo stesso esito due volte di fila («Copiato») riparte, non si impila.
		const kept = notice.duration
			? this.entries.filter((entry) => !(entry.duration && entry.text === notice.text && entry.detail === notice.detail))
			: this.entries;
		this.entries = [...kept, { ...notice, id }];
		const timed = this.entries.filter((entry) => entry.duration);
		if (timed.length > MAX_TIMED) this.close(timed[0].id);
		return id;
	}

	/** Aggiorna un avviso aperto; se e' gia' stato chiuso non lo riapre. */
	replace(id: number, notice: Notice): void {
		if (!this.entries.some((entry) => entry.id === id)) return;
		this.entries = this.entries.map((entry) => entry.id === id ? { ...notice, id } : entry);
	}

	/** Lo stato che lo teneva aperto non c'e' piu'. */
	remove(id: number): void {
		if (this.entries.some((entry) => entry.id === id)) {
			this.entries = this.entries.filter((entry) => entry.id !== id);
		}
	}

	/** Chiuso dall'utente o scaduto. */
	close(id: number): void {
		const entry = this.entries.find((candidate) => candidate.id === id);
		if (!entry) return;
		this.remove(id);
		entry.onClose?.();
	}
}

export const noticeDeck = new NoticeDeckStore();

/**
 * Avvisi legati allo stato di un componente. La chiave dice quando e' un avviso
 * nuovo: uno chiuso non torna finche' la sua chiave non sparisce.
 */
export function useNotices(read: () => readonly (Notice & { key: string | number })[]): void {
	const open = new Map<string | number, number>();
	$effect(() => {
		const wanted = read();
		untrack(() => {
			const keys = new Set(wanted.map((notice) => notice.key));
			for (const [key, id] of open) {
				if (keys.has(key)) continue;
				open.delete(key);
				noticeDeck.remove(id);
			}
			for (const { key, ...notice } of wanted) {
				const id = open.get(key);
				if (id === undefined) open.set(key, noticeDeck.show(notice));
				else noticeDeck.replace(id, notice);
			}
		});
	});
	$effect(() => () => {
		for (const id of open.values()) noticeDeck.remove(id);
		open.clear();
	});
}

let modals = $state.raw<readonly HTMLElement[]>([]);

/** Il dialogo modale in cima: `showModal()` rende inerte tutto cio' che ne sta fuori. */
export function noticeModalHost(): HTMLElement | null {
	return modals.at(-1) ?? null;
}

/** Da chiamare dopo `showModal()`; la funzione restituita va chiamata alla chiusura. */
export function hostNoticesIn(dialog: HTMLElement): () => void {
	modals = [...untrack(() => modals), dialog];
	return () => {
		modals = untrack(() => modals).filter((entry) => entry !== dialog);
	};
}
