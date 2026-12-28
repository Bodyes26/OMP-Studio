/**
 * Lettura degli argomenti di `publish_boards` mentre il modello li sta ancora
 * scrivendo (SD-031). Il parser e' incrementale: ogni carattere si guarda una
 * volta sola, cosi' un argomento di centinaia di KB spezzato in delta minuscoli
 * non costa un JSON riletto da capo a ogni delta.
 */

export interface PartialBoard {
	/** Solo quando la stringa e' chiusa: un id a meta' puo' indicare un'altra tavola. */
	id: string | null;
	name: string;
	/** Gia' senza escape JSON; mai tagliato dentro un escape o una coppia surrogata. */
	html: string;
	width: number | null;
	height: number | null;
	interactive: boolean | null;
	/** `false`: la tavola fa a meno degli stili comuni. */
	shared: boolean | null;
	/** L'oggetto della tavola e' chiuso: non arrivera' altro. */
	complete: boolean;
}

export interface PartialPublish {
	/** Solo quando la stringa e' chiusa, per la stessa ragione dell'id. */
	fileId: string | null;
	name: string | null;
	title: string | null;
	/** Il CSS comune nuovo della chiamata, solo quando e' arrivato intero. */
	sharedCss: string | null;
	boards: PartialBoard[];
}

type Json = Record<string, unknown> | unknown[];

interface Frame {
	node: Json;
	/** Chiave in attesa del valore; negli array non serve. */
	key: string | null;
	expectKey: boolean;
}

const ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const PLAIN = /[^"\\]*/y;

function trimHighSurrogate(text: string): string {
	const last = text.charCodeAt(text.length - 1);
	return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function publishFrom(
	root: unknown,
	isClosed: (node: object) => boolean,
	open: { node: object; key: string } | null
): PartialPublish {
	const args = isRecord(root) ? root : {};
	const whole = (node: Record<string, unknown>, key: string) =>
		open?.node === node && open.key === key ? null : text(node[key]);
	const boards: PartialBoard[] = [];
	if (Array.isArray(args.boards)) {
		for (const item of args.boards) {
			if (!isRecord(item)) continue;
			boards.push({
				id: whole(item, 'id'),
				name: text(item.name) ?? '',
				html: text(item.html) ?? '',
				width: typeof item.width === 'number' ? item.width : null,
				height: typeof item.height === 'number' ? item.height : null,
				interactive: typeof item.interactive === 'boolean' ? item.interactive : null,
				shared: typeof item.shared === 'boolean' ? item.shared : null,
				complete: isClosed(item)
			});
		}
	}
	const sharedCss = isRecord(args.shared) ? whole(args.shared, 'css') : null;
	return { fileId: whole(args, 'fileId'), name: whole(args, 'name'), title: text(args.title), sharedCss, boards };
}

/** Argomenti gia' interi, come li porta `toolcall_end`. */
export function publishFromArguments(args: unknown): PartialPublish {
	return publishFrom(args, () => true, null);
}

export class PartialBoardsParser {
	#root: unknown = null;
	readonly #stack: Frame[] = [];
	readonly #closed = new WeakSet<object>();
	/** Stringa aperta; `null` fuori dalle stringhe. */
	#string: string | null = null;
	#isKey = false;
	/** Caratteri dopo un backslash non ancora risolti. */
	#escape: string | null = null;
	/** Dove va il valore della stringa aperta. */
	#slot: { node: Json; key: string | number } | null = null;
	/** Numero o letterale in arrivo: vale solo quando un delimitatore lo chiude. */
	#scalar = '';

	write(chunk: string): void {
		let i = 0;
		while (i < chunk.length) {
			const ch = chunk[i];
			if (this.#string !== null) {
				if (this.#escape !== null) {
					this.#escape += ch;
					i++;
					if (this.#escape[0] !== 'u') {
						this.#string += ESCAPES[this.#escape] ?? this.#escape;
						this.#escape = null;
					} else if (this.#escape.length === 5) {
						this.#string += String.fromCharCode(Number.parseInt(this.#escape.slice(1), 16));
						this.#escape = null;
					}
					continue;
				}
				PLAIN.lastIndex = i;
				const plain = PLAIN.exec(chunk)?.[0] ?? '';
				this.#string += plain;
				i += plain.length;
				if (i >= chunk.length) return;
				if (chunk[i] === '\\') this.#escape = '';
				else this.#closeString();
				i++;
				continue;
			}
			if (ch === ',' || ch === '}' || ch === ']' || ch === ':' || ch <= ' ') this.#closeScalar();
			const top = this.#stack[this.#stack.length - 1];
			if (ch === '"') {
				this.#string = '';
				this.#isKey = top !== undefined && top.expectKey;
				this.#slot = this.#isKey ? null : this.#place('');
			} else if (ch === '{' || ch === '[') {
				const node: Json = ch === '{' ? (Object.create(null) as Record<string, unknown>) : [];
				this.#place(node);
				this.#stack.push({ node, key: null, expectKey: ch === '{' });
			} else if (ch === '}' || ch === ']') {
				const done = this.#stack.pop();
				if (done) this.#closed.add(done.node);
			} else if (ch === ':') {
				if (top) top.expectKey = false;
			} else if (ch === ',') {
				if (top && !Array.isArray(top.node)) {
					top.expectKey = true;
					top.key = null;
				}
			} else if (ch > ' ') {
				this.#scalar += ch;
			}
			i++;
		}
	}

	snapshot(): PartialPublish {
		const slot = this.#slot;
		if (slot && this.#string !== null) this.#set(slot, trimHighSurrogate(this.#string));
		return publishFrom(
			this.#root,
			(node) => this.#closed.has(node),
			slot && this.#string !== null ? { node: slot.node, key: String(slot.key) } : null
		);
	}

	#closeString(): void {
		const value = this.#string ?? '';
		this.#string = null;
		if (this.#isKey) {
			const top = this.#stack[this.#stack.length - 1];
			if (top) top.key = value;
		} else if (this.#slot) {
			this.#set(this.#slot, value);
		}
		this.#slot = null;
	}

	#closeScalar(): void {
		if (!this.#scalar) return;
		const raw = this.#scalar;
		this.#scalar = '';
		try {
			this.#place(JSON.parse(raw));
		} catch {
			// Un letterale che non e' JSON non ha un valore da mostrare.
		}
	}

	#place(value: unknown): { node: Json; key: string | number } | null {
		const top = this.#stack[this.#stack.length - 1];
		if (!top) {
			this.#root = value;
			return null;
		}
		const key = Array.isArray(top.node) ? top.node.length : top.key;
		if (key === null) return null;
		const slot = { node: top.node, key };
		this.#set(slot, value);
		return slot;
	}

	#set(slot: { node: Json; key: string | number }, value: unknown): void {
		(slot.node as Record<string | number, unknown>)[slot.key] = value;
	}
}

/** Lettura in un colpo solo di un argomento troncato in un punto qualsiasi. */
export function parsePartialBoards(raw: string): PartialPublish {
	const parser = new PartialBoardsParser();
	parser.write(raw);
	return parser.snapshot();
}

/* ------------------------------------------------------------------ HTML */

/** Tag intero: le virgolette contano solo come valore di un attributo. */
const TAG = /<(\/?)([a-zA-Z][^\s/>]*)(?:=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["'])|[^>=])*>/y;
const PARTIAL_ENTITY = /&(?:#[xX]?[0-9a-fA-F]*|[a-zA-Z][a-zA-Z0-9]*)?$/;

/** Posizione e lunghezza della chiusura di un elemento a testo grezzo. */
function closingTag(html: string, name: string, from: number): { start: number; end: number } | null {
	const pattern = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, 'gi');
	pattern.lastIndex = from;
	const match = pattern.exec(html);
	return match ? { start: match.index, end: pattern.lastIndex } : null;
}

/** Il CSS fino all'ultima regola intera, con i blocchi esterni richiusi. */
function completeRules(css: string): string {
	let depth = 0;
	let end = 0;
	let openAtEnd = 0;
	for (let i = 0; i < css.length; i++) {
		const ch = css[i];
		if (ch === '/' && css[i + 1] === '*') {
			const close = css.indexOf('*/', i + 2);
			if (close < 0) break;
			i = close + 1;
		} else if (ch === '"' || ch === "'") {
			for (i++; i < css.length && css[i] !== ch; i++) if (css[i] === '\\') i++;
		} else if (ch === '{') {
			depth++;
		} else if (ch === '}') {
			depth = Math.max(0, depth - 1);
			end = i + 1;
			openAtEnd = depth;
		} else if (ch === ';' && depth === 0) {
			end = i + 1;
			openAtEnd = 0;
		}
	}
	return css.slice(0, end) + '}'.repeat(openAtEnd);
}

/**
 * HTML parziale reso mostrabile in un iframe senza script: taglia il tag,
 * l'attributo, il commento o l'entita' lasciati a meta', riduce un `<style>`
 * aperto alle regole intere e toglie ogni `<script>` col suo contenuto.
 */
export function safePartialHtml(html: string): string {
	let out = '';
	let i = 0;
	while (i < html.length) {
		const lt = html.indexOf('<', i);
		if (lt < 0) return out + trimHighSurrogate(html.slice(i).replace(PARTIAL_ENTITY, ''));
		out += html.slice(i, lt);
		if (html.startsWith('<!--', lt)) {
			const close = html.indexOf('-->', lt + 4);
			if (close < 0) return out;
			i = close + 3;
			out += html.slice(lt, i);
			continue;
		}
		const next = html[lt + 1];
		if (next === undefined) return out;
		if (next === '!' || next === '?') {
			const close = html.indexOf('>', lt + 2);
			if (close < 0) return out;
			i = close + 1;
			out += html.slice(lt, i);
			continue;
		}
		if (!/[a-zA-Z/]/.test(next)) {
			// Un «<» nel testo, non un tag.
			out += '<';
			i = lt + 1;
			continue;
		}
		TAG.lastIndex = lt;
		const tag = TAG.exec(html);
		if (!tag) return out;
		i = TAG.lastIndex;
		const closing = tag[1] === '/';
		const name = tag[2].toLowerCase();
		if (name === 'script') {
			if (closing) continue;
			const end = closingTag(html, 'script', i);
			if (!end) return out;
			i = end.end;
			continue;
		}
		out += tag[0];
		if (!closing && (name === 'style' || name === 'textarea' || name === 'title')) {
			// Testo grezzo: un «<script» qui dentro non e' un tag.
			const end = closingTag(html, name, i);
			if (!end) {
				const rest = html.slice(i);
				return name === 'style'
					? `${out}${completeRules(rest)}</style>`
					: out + trimHighSurrogate(rest.replace(/<\/?[a-zA-Z]*$/, '').replace(PARTIAL_ENTITY, ''));
			}
			out += html.slice(i, end.end);
			i = end.end;
		}
	}
	return out;
}
