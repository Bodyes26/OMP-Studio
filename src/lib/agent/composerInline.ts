// Modulo puro per il riconoscimento inline del composer (CMP-015, CMP-016,
// CMP-028, CMP-029, CMP-031) e per la classificazione delle citazioni
// (CMP-036, CMP-037). Non tocca il DOM: le stesse regole servono all'editor,
// alle bozze e ai test.
//
// Un riferimento certo diventa badge (ordinale con parola o nome assegnato
// all'allegato); un riferimento ordinale senza allegato resta un posto
// tratteggiato da riempire; una frase descrittiva dubbia resta testo con
// sottolineatura di suggerimento e nessuna associazione automatica.

export interface InlineAttachment {
	id: string | number;
	name?: string;
	kind?: string;
	url?: string;
	base64?: string;
	mimeType?: string;
	size?: number;
	tokens?: number;
}

export type ReferenceMatchKind = 'ordinal' | 'name' | 'suggest';

export interface ReferenceMatch {
	start: number;
	end: number;
	kind: ReferenceMatchKind;
	/** Parole scritte o dettate: restano la label del badge. */
	label: string;
	/** Allegato certo per ordinale o nome. */
	id?: string | number;
	/** Ordinale esplicito 1-based del riferimento. */
	ordinal?: number;
	/** Nome duplicato o frase dubbia: resta testo sottolineato. */
	ambiguous?: boolean;
}

export interface ReferenceMatchOptions {
	/**
	 * Accetta una corrispondenza che finisce a fine testo (Invio, blur).
	 * Durante la digitazione si aspetta un delimitatore, cosi' "Mac" non
	 * diventa badge mentre si sta ancora scrivendo "MacBook".
	 */
	allowEnd?: boolean;
	/**
	 * Accetta un ordinale nudo ("la seconda") a fine testo. Il timer di pausa
	 * lo lascia spento: potrebbe seguire "volta". Invio e dettato lo accendono.
	 */
	allowBareOrdinalEnd?: boolean;
}

export const INLINE_QUOTE_MAX_LENGTH = 44;

const ORDINAL_WORDS = [
	'prima',
	'seconda',
	'terza',
	'quarta',
	'quinta',
	'sesta',
	'settima',
	'ottava',
	'nona',
	'decima',
	'undicesima',
	'dodicesima',
	'tredicesima',
	'quattordicesima',
	'quindicesima',
	'sedicesima',
	'diciassettesima',
	'diciottesima',
	'diciannovesima',
	'ventesima'
] as const;

const ORDINAL_RE = ORDINAL_WORDS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const ORDINAL_NUMBER_RE = /\b(prima|seconda|terza|quarta|quinta|sesta|settima|ottava|nona|decima|undicesima|dodicesima|tredicesima|quattordicesima|quindicesima|sedicesima|diciassettesima|diciottesima|diciannovesima|ventesima|\d+[ªa°]?)\b/iu;

const IMAGE_NOUNS = 'immagine|foto|schermata|allegato';
const ARTICLE = "(?:la|lo|l['’]|il)";

// Parole che possono seguire un ordinale nudo ("la seconda e la terza",
// "la seconda con la prima") senza transformarlo in un riferimento a un
// oggetto diverso. "la seconda volta" resta testo normale.
const BARE_ORDINAL_FOLLOWERS: Record<string, true> = {
	e: true,
	ed: true,
	o: true,
	oppure: true,
	ma: true,
	poi: true,
	invece: true,
	con: true,
	senza: true,
	per: true,
	che: true,
	dove: true,
	quando: true,
	mentre: true,
	anche: true,
	non: true,
	rispetto: true,
	al: true,
	alla: true,
	allo: true,
	del: true,
	della: true,
	dello: true,
	di: true,
	da: true,
	su: true,
	tra: true,
	fra: true,
	'è': true,
	ha: true,
	si: true,
	va: true,
	puoi: true,
	fai: true,
	guarda: true,
	confronta: true,
	usa: true,
	prendi: true,
	apri: true,
	mostra: true,
	elimina: true,
	sostituisci: true,
	rinomina: true,
	cita: true,
	vedi: true
};

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sameAttachmentId(
	left: string | number | undefined | null,
	right: string | number | undefined | null
): boolean {
	return left !== undefined && left !== null && right !== undefined && right !== null && String(left) === String(right);
}

export function findAttachmentById<T extends { id: string | number }>(
	list: readonly T[],
	id: string | number | undefined | null
): T | undefined {
	if (id === undefined || id === null) return undefined;
	return list.find((item) => sameAttachmentId(item.id, id));
}

/** Nome leggibile di un allegato, con ripiego stabile quando manca. */
export function attachmentDisplayName(
	attachment: Pick<InlineAttachment, 'id' | 'name'> | undefined,
	fallback = ''
): string {
	const name = attachment?.name?.trim();
	if (name) return name;
	if (fallback.trim()) return fallback.trim();
	return attachment ? String(attachment.id) : fallback;
}

/** Sorgente della miniatura: data URL o base64 per le immagini. */
export function attachmentThumbnailSrc(attachment: InlineAttachment | undefined): string | null {
	if (!attachment) return null;
	if (attachment.kind !== 'image') return null;
	if (attachment.url) return attachment.url;
	if (attachment.base64) return `data:${attachment.mimeType || 'image/jpeg'};base64,${attachment.base64}`;
	return null;
}

export function ordinalWord(n: number): string {
	if (Number.isInteger(n) && n >= 1 && n <= ORDINAL_WORDS.length) return ORDINAL_WORDS[n - 1];
	return `${Math.max(1, Math.floor(n))}ª`;
}

export function ordinalNumberFromWord(word: string): number | null {
	const clean = word.trim().toLowerCase();
	const index = ORDINAL_WORDS.indexOf(clean as (typeof ORDINAL_WORDS)[number]);
	if (index >= 0) return index + 1;
	const digits = /^(\d+)[ªa°]?$/.exec(clean);
	if (digits) {
		const value = Number(digits[1]);
		return Number.isInteger(value) && value > 0 ? value : null;
	}
	return null;
}

/** Numero dell'ordinale presente in una label ("la seconda immagine"). */
export function ordinalFromLabel(label: string): number | null {
	const match = ORDINAL_NUMBER_RE.exec(label);
	return match ? ordinalNumberFromWord(match[1]) : null;
}

function preserveInitialCase(original: string, replacement: string): string {
	const first = original[0];
	if (first && first === first.toLocaleUpperCase('it') && first !== first.toLocaleLowerCase('it')) {
		return replacement[0].toLocaleUpperCase('it') + replacement.slice(1);
	}
	return replacement;
}

/**
 * Sostituisce la parola ordinale nella label lasciando intatta la forma
 * scritta o dettata ("la seconda immagine" -> "la terza immagine").
 */
export function replaceOrdinalInLabel(label: string, ordinal: number): string {
	const match = ORDINAL_NUMBER_RE.exec(label);
	if (!match) return label;
	const word = ordinalWord(ordinal);
	const replacement = preserveInitialCase(match[1], word);
	// La label puo' contenere un ordinale anche in una parola diversa: si
	// sostituisce solo la prima occorrenza, quella del riferimento.
	return label.slice(0, match.index) + replacement + label.slice(match.index + match[0].length);
}

function precededByBoundary(text: string, start: number): boolean {
	return start <= 0 || !WORD_CHAR_RE.test(text[start - 1]);
}

interface RawCandidate extends ReferenceMatch {
	priority: number;
}

function ordinalAttachment(
	attachments: readonly InlineAttachment[],
	ordinal: number
): InlineAttachment | undefined {
	if (ordinal < 1 || ordinal > attachments.length) return undefined;
	return attachments[ordinal - 1];
}

function collectOrdinalMatches(
	text: string,
	attachments: readonly InlineAttachment[],
	options: ReferenceMatchOptions
): RawCandidate[] {
	const allowEnd = options.allowEnd === true;
	const allowBareEnd = options.allowBareOrdinalEnd ?? allowEnd;
	const out: RawCandidate[] = [];

	// 1. Ordinale con il nome dell'oggetto: "la prima immagine", "seconda foto".
	const withNoun = new RegExp(
		`(?:${ARTICLE}\\s+)?(${ORDINAL_RE})\\s+(${IMAGE_NOUNS})\\b`,
		'giu'
	);
	let match: RegExpExecArray | null;
	while ((match = withNoun.exec(text))) {
		const start = match.index;
		const end = start + match[0].length;
		if (!precededByBoundary(text, start)) continue;
		const ordinal = ordinalNumberFromWord(match[1]);
		if (!ordinal) continue;
		// Se il match finisce a fine testo serve Invio/blur (o un delimitatore).
		if (end >= text.length && !allowEnd) continue;
		const attachment = ordinalAttachment(attachments, ordinal);
		out.push({
			start,
			end,
			kind: 'ordinal',
			label: text.slice(start, end),
			ordinal,
			...(attachment ? { id: attachment.id } : {}),
			priority: 3
		});
	}

	// 2. Ordinale nudo con articolo: "la seconda". Solo se il seguito e' un
	//    confine o una parola della frase (non un sostantivo qualsiasi).
	const bare = new RegExp(`\\b(${ARTICLE}\\s+)(${ORDINAL_RE})\\b`, 'giu');
	while ((match = bare.exec(text))) {
		const start = match.index;
		const end = start + match[0].length;
		if (!precededByBoundary(text, start)) continue;
		if (end >= text.length) {
			if (!allowBareEnd) continue;
		} else {
			const next = text[end];
			if (!/[\s.,;:!?)\]»"'’]/u.test(next)) continue;
			if (/\s/u.test(next)) {
				const rest = text.slice(end);
				const nextWord = /^\s+(\p{L}[\p{L}']*)/u.exec(rest)?.[1];
				if (nextWord && !BARE_ORDINAL_FOLLOWERS[nextWord.toLowerCase()]) continue;
				if (!nextWord && !rest.trim()) {
					// Solo spazi fino alla fine: ancora incompleto senza forza.
					if (!allowBareEnd) continue;
				}
			}
		}
		const ordinal = ordinalNumberFromWord(match[2]);
		if (!ordinal) continue;
		const attachment = ordinalAttachment(attachments, ordinal);
		out.push({
			start,
			end,
			kind: 'ordinal',
			label: text.slice(start, end),
			ordinal,
			...(attachment ? { id: attachment.id } : {}),
			priority: 2
		});
	}

	return out;
}

function collectNameMatches(
	text: string,
	attachments: readonly InlineAttachment[],
	options: ReferenceMatchOptions
): RawCandidate[] {
	const allowEnd = options.allowEnd === true;
	if (attachments.length === 0) return [];
	const groups = new Map<string, InlineAttachment[]>();
	for (const attachment of attachments) {
		const name = attachment.name?.trim();
		if (!name || name.length < 2) continue;
		const key = name.toLocaleLowerCase('it');
		const list = groups.get(key);
		if (list) list.push(attachment);
		else groups.set(key, [attachment]);
	}
	const out: RawCandidate[] = [];
	// Nomi piu' lunghi prima, cosi' "Mac 2" vince su "Mac".
	const entries = [...groups.values()].sort(
		(left, right) => (right[0].name?.trim().length ?? 0) - (left[0].name?.trim().length ?? 0)
	);
	for (const items of entries) {
		// La lunghezza e' quella del nome originale; il match e' case-insensitive.
		const sample = items[0].name?.trim() ?? '';
		const regex = new RegExp(escapeRegExp(sample), 'giu');
		let match: RegExpExecArray | null;
		while ((match = regex.exec(text))) {
			const start = match.index;
			const end = start + match[0].length;
			if (!precededByBoundary(text, start)) continue;
			if (end >= text.length) {
				if (!allowEnd) continue;
			} else if (WORD_CHAR_RE.test(text[end])) continue;
			const unique = items.length === 1;
			out.push({
				start,
				end,
				kind: unique ? 'name' : 'suggest',
				label: match[0],
				...(unique ? { id: items[0].id } : { ambiguous: true }),
				priority: 2
			});
		}
	}
	return out;
}

function collectSuggestionMatches(
	text: string,
	options: ReferenceMatchOptions
): RawCandidate[] {
	const allowEnd = options.allowEnd === true;
	const out: RawCandidate[] = [];
	const pattern = new RegExp(
		`(?:quella|quello|quei|quegli|quelle|la\\s+foto|l['’]immagine|la\\s+immagine|la\\s+schermata|lo\\s+screenshot)\\s+(?:con|senza|che|dove|dov['’]è|in\\s+cui|che\\s+mostra|che\\s+contiene|del|dello|della|dei|degli|delle|di)\\s+(?:(?!\\s+(?:e|ed|o|oppure|ma|poi|invece)\\s+)[^\\n.!?;])+`,
		'giu'
	);
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(text))) {
		const raw = match[0];
		const trimmed = raw.replace(/\s+$/u, '');
		if (!trimmed) continue;
		const start = match.index;
		const end = start + trimmed.length;
		if (!precededByBoundary(text, start)) continue;
		if (end >= text.length && !allowEnd) continue;
		// Almeno una parola qualificante dopo il connettore.
		const qualifier = trimmed.split(/\s+/u).slice(2).join(' ');
		if (qualifier.length < 2) continue;
		out.push({
			start,
			end,
			kind: 'suggest',
			label: trimmed,
			ambiguous: true,
			priority: 1
		});
	}
	return out;
}

/**
 * Tutti i riferimenti riconoscibili in un singolo nodo di testo, ordinati e
 * senza sovrapposizioni. Le frasi dubbie sono restituite come `suggest`.
 */
export function findReferenceMatches(
	text: string,
	attachments: readonly InlineAttachment[],
	options: ReferenceMatchOptions = {}
): ReferenceMatch[] {
	if (!text) return [];
	const candidates: RawCandidate[] = [
		...collectOrdinalMatches(text, attachments, options),
		...collectNameMatches(text, attachments, options),
		...collectSuggestionMatches(text, options)
	];
	if (candidates.length === 0) return [];
	candidates.sort((left, right) => {
		if (left.start !== right.start) return left.start - right.start;
		if (left.priority !== right.priority) return right.priority - left.priority;
		return right.end - left.end;
	});
	const out: ReferenceMatch[] = [];
	let cursor = 0;
	for (const candidate of candidates) {
		if (candidate.start < cursor) continue;
		out.push({
			start: candidate.start,
			end: candidate.end,
			kind: candidate.kind,
			label: candidate.label,
			...(candidate.id !== undefined ? { id: candidate.id } : {}),
			...(candidate.ordinal !== undefined ? { ordinal: candidate.ordinal } : {}),
			...(candidate.ambiguous ? { ambiguous: true } : {})
		});
		cursor = candidate.end;
	}
	return out;
}

export interface QuoteClassification {
	/** Estratto conservato per intero (solo gli spazi esterni cadono). */
	text: string;
	block: boolean;
}

/**
 * Una citazione breve e su una riga resta in linea; una piu' lunga o su piu'
 * righe forma un blocco. Il limite e' solo di presentazione: l'estratto non
 * viene mai accorciato.
 */
export function classifyQuote(raw: string): QuoteClassification {
	const text = raw.replace(/\r\n?/g, '\n').trim();
	if (!text) return { text: '', block: false };
	const block = text.includes('\n') || text.length > INLINE_QUOTE_MAX_LENGTH;
	return { text, block };
}

/** Testo wire di una citazione: inline fra caporali, blocco come blockquote. */
export function quoteToWireText(text: string, block: boolean): string {
	if (!block) return `«${text}»`;
	return text
		.split('\n')
		.map((line) => `> ${line}`)
		.join('\n');
}

/** True se la label di una citazione supera le due righe visibili. */
export function preferCollapsedQuote(text: string): boolean {
	return text.length > INLINE_QUOTE_MAX_LENGTH || text.includes('\n');
}
