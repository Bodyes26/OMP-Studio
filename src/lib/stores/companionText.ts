// Testo dei messaggi per le superfici companion.
//
// Il contesto di una domanda mostra la *conclusione* di un messaggio: quando
// un agente chiede qualcosa dopo mille parole di ragionamento, le prime righe
// non servono a rispondere. Qui si taglia la testa, sempre a confine di riga,
// e si marca il taglio. La riga piccola accanto al progetto fa l'opposto:
// mostra l'inizio, dove una risposta conclusa dice l'esito (CPN-008).

import { m } from '#lib/paraglide/messages.js';
import { clampSentence } from '#lib/agent/turnHeadsUp.ts';

/** Marcatore del taglio: una riga sola, riconoscibile anche nel markdown. */
const ELLIPSIS = '\u2026';

/**
 * Ultimi `maxChars` caratteri di `text`, tagliati a inizio di riga.
 *
 * Il taglio a confine di riga non e' un vezzo: a meta' riga spezzerebbe un
 * elemento di elenco o l'apertura di un blocco di codice, e il lexer del
 * markdown renderebbe un frammento che non esiste nel messaggio originale.
 * Quando la prima riga sopravvissuta e' comunque piu' lunga del tetto, si
 * accetta il taglio netto: meglio una riga incompleta che nessun testo.
 */
export function tailOfText(text: string, maxChars: number): string {
	if (!text) return '';
	if (text.length <= maxChars) return text;

	const cut = text.slice(text.length - maxChars);
	const firstBreak = cut.indexOf('\n');
	const tail = firstBreak >= 0 ? cut.slice(firstBreak + 1) : cut;
	const trimmed = tail.trimStart();
	if (!trimmed) return `${ELLIPSIS}\n${cut.trimStart()}`;
	return `${ELLIPSIS}\n${trimmed}`;
}

/**
 * Primo paragrafo di una risposta in una riga di prosa, senza markdown.
 * Titoli, tabelle e blocchi di codice iniziali si saltano: da soli non dicono
 * com'e' andata. Se non c'e' altro vale il titolo.
 */
export function openingOfText(text: string, maxChars: number): string {
	const paragraph: string[] = [];
	let heading = '';
	let fence = '';
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		const mark = /^(?:```|~~~)/.exec(line)?.[0];
		if (fence) {
			if (mark === fence) fence = '';
			continue;
		}
		const skipped = !line || mark || /^(?:#{1,6}\s|\||(?:[-*_]\s*){3,}$)/.test(line);
		if (!skipped) {
			paragraph.push(line.replace(/^(?:>\s*)*(?:[-*+•]\s+|\d+[.)]\s+)?/, ''));
			continue;
		}
		if (paragraph.length > 0) break;
		if (mark) fence = mark;
		else if (!heading && line.startsWith('#')) heading = line.replace(/^#+\s+/, '');
	}
	const prose = (paragraph.join(' ') || heading).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
	return clampSentence(prose, maxChars);
}

/**
 * Eta' in forma breve: la companion la mostra accanto all'estratto, perche'
 * "ha finito" senza "quando" non dice se il risultato e' ancora quello che
 * stavi aspettando.
 */
export function shortAge(at: number, now = Date.now()): string {
	const seconds = Math.max(0, Math.round((now - at) / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h`;
	return `${Math.round(hours / 24)}${m.l10n_state_short_age_day()}`;
}

/**
 * Oltre questa eta' un estratto di fine turno non viene piu' mostrato: il
 * lavoro e' da considerare chiuso, e una card che porta ancora il suo
 * riassunto occuperebbe spazio per un'informazione che nessuno sta piu'
 * aspettando.
 */
export const ACTIVITY_FRESH_MS = 3 * 60 * 60 * 1000;

/** Tetto dell'estratto trasmesso alla companion: due righe rese, con margine. */
export const ACTIVITY_MAX_CHARS = 300;

/** Tetto di sicurezza per messaggio nello storico inviato via IPC. */
export const RECENT_MESSAGE_MAX_CHARS = 32 * 1024;
