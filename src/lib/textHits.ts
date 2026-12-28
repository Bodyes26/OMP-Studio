/**
 * Dove sta, dentro un testo, cio' che una ricerca ha trovato (GRA-024).
 *
 * Ogni funzione rispecchia un modo di filtrare gia' usato nell'app e restituisce
 * un intervallo per parola cercata, in unita' UTF-16 come vuole `Range`. `null`
 * vuol dire «questa parola non e' in questo testo»: il posto resta, cosi' la
 * fascia di ogni parola conserva la sua identita' mentre si scrive.
 */

import { looseTokens } from './looseSearch.ts';

export type TextHit = readonly [start: number, end: number] | null;

/** Per i filtri con `matchesLooseQuery`: separatori ignorati, una parola alla volta. */
export function looseHits(query: string, text: string): TextHit[] {
	const tokens = looseTokens(query);
	if (tokens.length === 0) return [];
	let normalized = '';
	const origin: number[] = [];
	for (let i = 0; i < text.length; i++) {
		const char = text[i].toLowerCase();
		if (!/^[a-z0-9]$/.test(char)) continue;
		normalized += char;
		origin.push(i);
	}
	return tokens.map((token) => {
		const at = normalized.indexOf(token);
		return at === -1 ? null : [origin[at], origin[at + token.length - 1] + 1];
	});
}

/** Per i filtri che cercano la frase intera, senza distinguere le maiuscole. */
export function phraseHits(query: string, text: string): TextHit[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return [];
	const haystack = text.toLowerCase();
	// Poche lettere (es. «İ») cambiano lunghezza in minuscolo: gli indici non varrebbero piu'.
	if (haystack.length !== text.length) return [null];
	const at = haystack.indexOf(needle);
	return [at === -1 ? null : [at, at + needle.length]];
}

/**
 * Per le ricerche fuzzy che restituiscono gli indici dei caratteri (code point)
 * trovati: i caratteri vicini diventano un intervallo solo. `offset` e' la
 * posizione di `text` nella stringa a cui gli indici si riferiscono.
 */
export function indexHits(text: string, indices: readonly number[], offset = 0): TextHit[] {
	if (indices.length === 0) return [];
	const wanted = new Set(indices);
	const hits: [number, number][] = [];
	let at = 0;
	let position = offset;
	for (const char of text) {
		const end = at + char.length;
		if (wanted.has(position)) {
			const last = hits[hits.length - 1];
			if (last?.[1] === at) last[1] = end;
			else hits.push([at, end]);
		}
		at = end;
		position++;
	}
	return hits;
}
