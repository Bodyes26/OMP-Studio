/**
 * Lettura dei changelog per la finestra Novita' (AGG-003…006). Regole pure:
 * nessuna rete e nessun negozio, cosi' si provano senza finestra.
 *
 * Una voce di Studio e' `- **Area: Titolo** — testo`, con due marcatori
 * facoltativi invisibili su GitHub: `<!-- mostra: settings/capture -->` e
 * `<!-- immagine: assets/novita/nome.webp -->`. Le voci piu' vecchie e quelle
 * di omp possono non avere area o titolo.
 */

export type ChangeKind = 'added' | 'changed' | 'fixed' | 'removed' | 'breaking' | 'other';

export interface ChangelogEntry {
	kind: ChangeKind;
	area: string | null;
	title: string | null;
	/** Testo senza riferimenti a requisiti, issue e autori. */
	text: string;
	/** Destinazione di «Mostrami»; `null` se la voce non ne ha una valida. */
	show: ShowTarget | null;
	/** Percorso dell'immagine nel repository; solo per le versioni stabili. */
	image: string | null;
	/** Identita' della voce, uguale quando passa da «Unreleased» a una versione. */
	key: string;
}

export interface ChangelogRelease {
	/** `null` per «Unreleased». */
	version: string | null;
	entries: ChangelogEntry[];
}

export interface ShowTarget {
	section: string;
	tab: string | null;
}

/** Punto fino a cui le novita' sono gia' lette. */
export interface NewsMarker {
	/** Ultima versione rilasciata presente nel changelog letto. */
	release: string | null;
	/** Voci di «Unreleased» gia' lette. */
	keys: string[];
}

const KINDS: Record<string, ChangeKind> = {
	added: 'added',
	changed: 'changed',
	fixed: 'fixed',
	removed: 'removed',
	'breaking changes': 'breaking'
};

const MARKER = /<!--\s*(mostra|immagine):\s*(\S+)\s*-->/g;

/** Impronta breve e stabile (FNV-1a a 32 bit). */
function hash(text: string): string {
	let value = 0x811c9dc5;
	for (let index = 0; index < text.length; index++) {
		value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
	}
	return (value >>> 0).toString(36);
}

/** Toglie cio' che serve a chi sviluppa: ID dei requisiti, issue e autori. */
function readable(text: string): string {
	return text
		.replace(/\s*\((?:\[#\d+\]|\[@)(?:[^()]|\([^()]*\))*\)/g, '')
		.replace(/\s*\([^()]*\b[A-Z][A-Z-]*-\d[^()]*\)/g, '')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replaceAll('**', '')
		.replace(/\s+/g, ' ')
		.trim();
}

function parseShow(value: string | undefined): ShowTarget | null {
	const match = /^settings\/([a-zA-Z]+)(?:\/([a-zA-Z]+))?$/.exec(value ?? '');
	return match ? { section: match[1], tab: match[2] ?? null } : null;
}

function parseEntry(raw: string, kind: ChangeKind): ChangelogEntry {
	const markers: Record<string, string> = {};
	const body = raw.replace(MARKER, (_all, name: string, value: string) => {
		markers[name] = value;
		return '';
	}).trim();
	const heading = /^\*\*(.+?)\*\*\s*[-—–]\s*/.exec(body);
	const areaTitle = heading ? /^([^:]+): (.+)$/.exec(heading[1]) : null;
	const title = heading ? readable(areaTitle?.[2] ?? heading[1]) : null;
	const text = readable(heading ? body.slice(heading[0].length) : body);
	const image = markers.immagine;
	return {
		kind,
		area: areaTitle?.[1] ?? null,
		title,
		text,
		show: parseShow(markers.mostra),
		image: image && /^assets\/novita\/[\w-]+\.(?:webp|png|gif)$/.test(image) ? image : null,
		key: hash(areaTitle ? heading![1] : text)
	};
}

export function parseChangelog(markdown: string): ChangelogRelease[] {
	const releases: ChangelogRelease[] = [];
	let kind: ChangeKind = 'other';
	let pending: string | null = null;
	const flush = () => {
		if (pending !== null) releases.at(-1)?.entries.push(parseEntry(pending, kind));
		pending = null;
	};
	for (const line of markdown.split(/\r?\n/)) {
		const release = /^## \[?([^\]\s]+)\]?/.exec(line);
		if (release) {
			flush();
			kind = 'other';
			releases.push({ version: /^\d/.test(release[1]) ? release[1] : null, entries: [] });
		} else if (line.startsWith('### ')) {
			flush();
			kind = KINDS[line.slice(4).trim().toLowerCase()] ?? 'other';
		} else if (/^[-*] /.test(line)) {
			flush();
			pending = line.slice(2);
		} else if (pending !== null && line.trim()) {
			pending += ` ${line.trim()}`;
		}
	}
	flush();
	return releases;
}

export function newsMarker(releases: readonly ChangelogRelease[]): NewsMarker {
	return {
		release: releases.find((release) => release.version !== null)?.version ?? null,
		keys: releases.filter((release) => release.version === null).flatMap((release) => release.entries.map((entry) => entry.key))
	};
}

/** Voci arrivate dopo il punto letto, dalla piu' recente. */
export function newsSince(releases: readonly ChangelogRelease[], marker: NewsMarker): ChangelogEntry[] {
	const known = new Set(marker.keys);
	const until = releases.findIndex((release) => release.version !== null && release.version === marker.release);
	// Versione letta sparita dal file: senza un confine si guarda solo «Unreleased».
	const fresh = until >= 0 ? releases.slice(0, until) : releases.filter((release) => release.version === null);
	return fresh.flatMap((release) => release.entries).filter((entry) => !known.has(entry.key));
}

/** Voci della versione corrente, quando non c'e' nulla di nuovo da leggere. */
export function latestEntries(releases: readonly ChangelogRelease[]): ChangelogEntry[] {
	return releases.find((release) => release.entries.length > 0)?.entries ?? [];
}

/** Titolo breve anche per le voci che non ne hanno uno (omp, versioni vecchie). */
export function entryHeadline(entry: ChangelogEntry): string {
	if (entry.title) return entry.title;
	const sentence = /^(.+?[^.\s])(?:[.:;](?:\s|$)|$)/.exec(entry.text)?.[1] ?? entry.text;
	return sentence.replaceAll('`', '');
}
