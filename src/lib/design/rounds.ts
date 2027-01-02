// Versioni di Studio Design (SD-017): una per richiesta dell'utente.
//
// L'archivio tiene ogni salvataggio dell'agente come commit; qui i salvataggi
// nati dallo stesso messaggio dell'utente diventano una versione sola. Titoli,
// approvazioni e scelte sono commit di servizio con lo stesso contenuto e un
// evento: viaggiano fra le macchine con la storia e non contano come lavoro.
import type { OptionValues } from './boards.ts';

export type DesignEvent =
	| { kind: 'title'; rev: string; title: string }
	| { kind: 'approve'; rev: string }
	| { kind: 'unapprove'; rev: string }
	| { kind: 'choices'; rev: string; board: string; values: OptionValues }
	| { kind: 'spec'; rev: string };

export interface DesignSave {
	hash: string;
	short: string;
	subject: string;
	date: string;
	sessionId: string | null;
	toolCallId: string | null;
	/** Id del messaggio dell'utente che ha prodotto il salvataggio. */
	turn: string | null;
	/** Inizio di quel messaggio. */
	prompt: string | null;
	/** Titolo breve scritto dall'agente. */
	title: string | null;
	/** Controlli esistenti che la versione toglie, dichiarati dall'agente (SD-012). */
	dropped: string | null;
	event: DesignEvent | null;
}

export interface DesignRound {
	key: string;
	/** V1, V2…: ordine della prima scrittura, non cambia piu'. */
	number: number;
	/** Ultimo salvataggio: il contenuto della versione. */
	hash: string;
	/** Contenuto da cui la versione e' partita; null per la prima. */
	base: string | null;
	title: string;
	/** Vero se il titolo e' dell'agente o dell'utente: la versione e' pronta. */
	titled: boolean;
	date: string;
	sessionId: string | null;
	toolCallId: string | null;
	saves: string[];
	approved: boolean;
	dropped: string | null;
	/** Ultime opzioni portate in chat, per tavola. */
	choices: Record<string, OptionValues>;
}

export function parseEvent(text: string | null | undefined): DesignEvent | null {
	if (!text) return null;
	try {
		const event = JSON.parse(text) as DesignEvent;
		return typeof event?.kind === 'string' && typeof event.rev === 'string' ? event : null;
	} catch {
		return null;
	}
}

/** Richiesta dell'utente in una riga: senza contesto aggiunto da Studio. */
export function promptLine(text: string, max = 80): string {
	const clean = text
		.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ')
		.replace(/\n\s*\[(?:Git Context|Source Hints|Merged Requests)\][\s\S]*$/, '')
		// Le direttive dei task, anche piu' d'una: prima della richiesta o in coda (Ricerca).
		.replace(/^(?:\s*\[(?:Modalit[aà] |[A-Z][\w ]* mode:|Direttiva Ricerca Online:|Online research directive:)[^\]]*\])+/, '')
		.replace(/(?:\s*\[(?:Direttiva Ricerca Online|Online research directive):[^\]]*\])+\s*$/, '')
		.replace(/\s+/g, ' ')
		.trim();
	return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Raggruppa la storia (dalla piu' recente) in versioni, dalla piu' recente. */
export function roundsOf(history: readonly DesignSave[]): DesignRound[] {
	const rounds: DesignRound[] = [];
	const byKey = new Map<string, DesignRound>();
	const byHash = new Map<string, DesignRound>();
	const events: DesignEvent[] = [];
	let previous: string | null = null;
	for (const save of [...history].reverse()) {
		if (save.event) {
			events.push(save.event);
			continue;
		}
		const key = save.turn ?? `session:${save.sessionId ?? ''}`;
		let round = byKey.get(key);
		if (!round) {
			round = {
				key,
				number: rounds.length + 1,
				hash: save.hash,
				base: previous,
				title: '',
				titled: false,
				date: save.date,
				sessionId: save.sessionId,
				toolCallId: save.toolCallId,
				saves: [],
				approved: false,
				dropped: null,
				choices: {}
			};
			byKey.set(key, round);
			rounds.push(round);
		}
		round.hash = save.hash;
		round.date = save.date;
		round.saves.push(save.hash);
		if (save.toolCallId) round.toolCallId = save.toolCallId;
		if (save.dropped) round.dropped = save.dropped;
		if (save.title) {
			round.title = save.title;
			round.titled = true;
		} else if (!round.title && save.prompt) round.title = save.prompt;
		byHash.set(save.hash, round);
		previous = save.hash;
	}
	for (const event of events) {
		const round = byHash.get(event.rev);
		if (!round) continue;
		if (event.kind === 'title') {
			round.title = event.title;
			round.titled = true;
		} else if (event.kind === 'approve') round.approved = true;
		else if (event.kind === 'unapprove') round.approved = false;
		else if (event.kind === 'choices') round.choices[event.board] = event.values;
	}
	return rounds.reverse();
}

/** La versione che contiene l'ultimo salvataggio: non sempre quella col numero piu' alto. */
export function latestRound(rounds: readonly DesignRound[], history: readonly DesignSave[]): DesignRound | null {
	const tip = history.find((save) => !save.event)?.hash;
	return rounds.find((round) => tip !== undefined && round.saves.includes(tip)) ?? rounds[0] ?? null;
}
