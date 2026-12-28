// Parti di una tavola interattiva (SD-035, SD-036):
// `<!--part:ID ETICHETTA-->` … `<!--/part:ID-->`, non annidate. Una coppia con
// soli spazi e' una parte ancora da costruire.
//
// Modulo puro: lo usano gli strumenti dell'agente e la superficie. I marcatori
// si riconoscono solo dove il browser vede un commento: dentro script, stili,
// campi di testo e valori di attributo lo stesso testo e' solo testo.

export interface Part {
	id: string;
	label: string;
	done: boolean;
}

interface Span {
	id: string;
	label: string;
	/** Il contenuto, fra la fine del primo marcatore e l'inizio del secondo. */
	start: number;
	end: number;
}

/** Inizio di commento, oppure un tag intero (le virgolette contano solo come valore). */
const TOKEN = /<!--|<(\/?)([a-zA-Z][^\s/>]*)(?:=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["'])|[^>=])*>/g;
/** Il contenuto di questi elementi e' testo: li' non ci sono ne' tag ne' commenti. */
const RAW = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'xmp', 'noembed', 'noframes']);
const OPEN = /^\s*part:([a-z0-9-]{1,32})(?:\s+([\s\S]*?))?\s*$/;
const CLOSE = /^\s*\/part:([a-z0-9-]{1,32})\s*$/;
const MARKER = /^\s*\/?part:/;

type Markup =
	| { kind: 'comment'; start: number; end: number; body: string }
	/** Tag di apertura; `end` e' subito dopo di lui. */
	| { kind: 'tag'; name: string; end: number };

/**
 * Commenti e tag che fanno parte del documento, nell'ordine: non quelli dentro
 * testo grezzo ne' dentro `<template>`, che la superficie non attraversa. Un
 * commento o un testo lasciato aperto si mangia il resto.
 */
function* markup(html: string): Generator<Markup> {
	const token = new RegExp(TOKEN);
	let templates = 0;
	for (let match = token.exec(html); match; match = token.exec(html)) {
		if (match[0] === '<!--') {
			const close = html.indexOf('-->', match.index + 4);
			if (close < 0) return;
			token.lastIndex = close + 3;
			if (!templates) yield { kind: 'comment', start: match.index, end: close + 3, body: html.slice(match.index + 4, close) };
			continue;
		}
		const name = match[2]!.toLowerCase();
		if (name === 'template') {
			templates = Math.max(0, templates + (match[1] ? -1 : 1));
			continue;
		}
		if (match[1]) continue;
		if (!templates) yield { kind: 'tag', name, end: token.lastIndex };
		if (!RAW.has(name)) continue;
		const closing = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, 'gi');
		closing.lastIndex = token.lastIndex;
		if (!closing.exec(html)) return;
		token.lastIndex = closing.lastIndex;
	}
}

/**
 * Dove comincia il contenuto di <head>: dopo il suo tag vero, non uno citato in
 * un commento o in uno script; senza, dopo <html> o il doctype.
 */
export function headStart(html: string): number {
	let root: number | null = null;
	for (const node of markup(html)) {
		if (node.kind !== 'tag') continue;
		if (node.name === 'head') return node.end;
		if (node.name === 'html') root = node.end;
		else break;
	}
	return root ?? /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0;
}

function scan(html: string): { spans: Span[]; problems: string[]; markers: number } {
	const spans: Span[] = [];
	const problems: string[] = [];
	const ids = new Set<string>();
	let open: Omit<Span, 'end'> | null = null;
	let markers = 0;
	// Il caso comune, senza marcatori, non merita una passata sul markup.
	if (!html.includes('part:')) return { spans, problems, markers };
	for (const node of markup(html)) {
		if (node.kind !== 'comment' || !MARKER.test(node.body)) continue;
		markers++;
		const start = OPEN.exec(node.body);
		const end = CLOSE.exec(node.body);
		if (start) {
			const id = start[1]!;
			if (open) problems.push(`part "${id}" starts inside part "${open.id}": parts cannot be nested`);
			else if (ids.has(id)) problems.push(`part "${id}" appears twice`);
			else {
				open = { id, label: start[2] ?? '', start: node.end };
				ids.add(id);
			}
		} else if (end) {
			if (open?.id === end[1]) {
				spans.push({ ...open!, end: node.start });
				open = null;
			} else problems.push(`closing marker of part "${end[1]}" without its opening one`);
		} else problems.push(`invalid part marker "<!--${node.body}-->": ids are [a-z0-9-], at most 32`);
	}
	if (open) problems.push(`part "${open.id}" is not closed`);
	return { spans, problems, markers };
}

export function listParts(html: string): Part[] {
	return scan(html).spans.map(({ id, label, start, end }) => ({ id, label, done: html.slice(start, end).trim() !== '' }));
}

/** Contenuto di ogni parte, per id. */
export function partContents(html: string): Map<string, string> {
	return new Map(scan(html).spans.map(({ id, start, end }) => [id, html.slice(start, end)]));
}

/** Marcatori che non formano parti valide, in parole per chi scrive. */
export function partProblems(html: string): string[] {
	return scan(html).problems;
}

export function hasPartMarkers(html: string): boolean {
	return scan(html).markers > 0;
}

/** Il contenuto va preso alla lettera: niente `replace`, che interpreta `$&` e `$1`. */
export function replacePart(html: string, id: string, content: string): string {
	const span = scan(html).spans.find((s) => s.id === id);
	if (!span) throw new Error(`There is no part "${id}".`);
	return html.slice(0, span.start) + content + html.slice(span.end);
}

/** La pagina con le parti svuotate: cio' che resta di una tavola oltre alle parti. */
export function withoutParts(html: string): string {
	let out = '';
	let done = 0;
	for (const { start, end } of scan(html).spans) {
		out += html.slice(done, start);
		done = end;
	}
	return out + html.slice(done);
}
