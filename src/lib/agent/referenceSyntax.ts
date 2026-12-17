// Sintassi canonica dei riferimenti condivisi fra palette `@`, messaggi,
// compositore e accesso agenti (CMP-038/039).
//
// Un riferimento ha la forma `@ref:<tipo>:<locator>`:
//   @ref:file:src/lib/a.ts
//   @ref:file:"src/My File.ts"
//   @ref:symbol:src/a.ts#nome@12
//   @ref:task:<uuid>
//   @ref:message:<sessionId>#<entryId>
//   @ref:tool:<sessionId>#<toolCallId>
//   @ref:branch:main
//   @ref:commit:<sha>
//   @ref:attachment:<id>
//   @ref:project:<projectId>
//   @ref:preview:<sessionId>#<previewId>
//
// Modulo puro (niente Tauri, niente DOM): lo usano la palette, il parser dei
// messaggi e il controllo dei riferimenti arrivati via MCP. Le menzioni
// storiche `@percorso` restano valide per i file; `@ref:file:` e' la forma
// canonica equivalente e deve produrre lo stesso badge.
//
// Il locator e' un codice opaco: qui non si risolve nulla e non si eseguono
// azioni. Un titolo ambiguo resta testo normale perche' non viene mai
// interpretato senza tipo e locator espliciti.

export const REFERENCE_PREFIX = '@ref:';

export const REFERENCE_KINDS = [
	'file',
	'folder',
	'symbol',
	'task',
	'message',
	'tool',
	'branch',
	'commit',
	'attachment',
	'project',
	'preview'
] as const;

export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

const KIND_SET = new Set<string>(REFERENCE_KINDS);
const KIND_RE = /^([a-z]+):/;
const BARE_LOCATOR_RE = /^[^\s"'`<>|*\\]+/;
// Punteggiatura di fine frase dopo il token: resta fuori dal riferimento.
const TRAILING_PUNCT_RE = /[.,;:!?)\]}]+$/;

export interface ReferenceTarget {
	kind: ReferenceKind;
	locator: string;
}

export interface ReferenceSpan extends ReferenceTarget {
	start: number;
	end: number;
	raw: string;
}

export function isReferenceKind(value: string): value is ReferenceKind {
	return KIND_SET.has(value);
}

/** Confina la `@` come per le menzioni: niente email o decoratori nel mezzo. */
function isBoundary(text: string, index: number): boolean {
	if (index <= 0) return true;
	return !/[A-Za-z0-9_@]/.test(text[index - 1]);
}

function needsQuotes(locator: string): boolean {
	if (!locator) return true;
	if (/[\s"'`<>|*\\]/.test(locator)) return true;
	return TRAILING_PUNCT_RE.test(locator);
}

function quoteLocator(locator: string): string {
	return `"${locator.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Testo wire da inserire nel composer o nel prompt. */
export function formatReference(target: ReferenceTarget): string {
	if (!isReferenceKind(target.kind)) {
		throw new Error(`Tipo di riferimento sconosciuto: ${String(target.kind)}`);
	}
	const locator = needsQuotes(target.locator) ? quoteLocator(target.locator) : target.locator;
	return `${REFERENCE_PREFIX}${target.kind}:${locator}`;
}

function parseLocator(src: string, start: number): { locator: string; end: number } | null {
	if (start >= src.length) return null;
	if (src[start] === '"') {
		let out = '';
		for (let i = start + 1; i < src.length; i++) {
			const ch = src[i];
			if (ch === '\n' || ch === '\r') return null;
			if (ch === '\\' && i + 1 < src.length) {
				const next = src[i + 1];
				if (next === '"' || next === '\\') {
					out += next;
					i++;
					continue;
				}
			}
			if (ch === '"') return out ? { locator: out, end: i + 1 } : null;
			out += ch;
		}
		return null;
	}
	const match = BARE_LOCATOR_RE.exec(src.slice(start));
	if (!match) return null;
	const bare = match[0];
	const stripped = bare.replace(TRAILING_PUNCT_RE, '');
	if (!stripped) return null;
	return { locator: stripped, end: start + stripped.length };
}

/**
 * Riconosce un riferimento che inizia esattamente a `index`. Non controlla il
 * confine precedente: lo fa `findReferences`.
 */
export function parseReferenceAt(text: string, index: number): ReferenceSpan | null {
	if (!text.startsWith(REFERENCE_PREFIX, index)) return null;
	let cursor = index + REFERENCE_PREFIX.length;
	const kindMatch = KIND_RE.exec(text.slice(cursor));
	if (!kindMatch) return null;
	const kind = kindMatch[1];
	if (!isReferenceKind(kind)) return null;
	cursor += kindMatch[0].length;
	const parsed = parseLocator(text, cursor);
	if (!parsed) return null;
	return {
		start: index,
		end: parsed.end,
		raw: text.slice(index, parsed.end),
		kind,
		locator: parsed.locator
	};
}

/** Tutti i riferimenti del testo, in ordine di apparizione. */
export function findReferences(text: string): ReferenceSpan[] {
	const spans: ReferenceSpan[] = [];
	let index = text.indexOf(REFERENCE_PREFIX);
	while (index !== -1) {
		if (isBoundary(text, index)) {
			const parsed = parseReferenceAt(text, index);
			if (parsed) {
				spans.push(parsed);
				index = text.indexOf(REFERENCE_PREFIX, parsed.end);
				continue;
			}
		}
		index = text.indexOf(REFERENCE_PREFIX, index + REFERENCE_PREFIX.length);
	}
	return spans;
}

/** Un intero testo deve essere un solo riferimento canonico. */
export function parseReference(raw: string): ReferenceTarget | null {
	const text = raw.trim();
	if (!text.startsWith(REFERENCE_PREFIX)) return null;
	const parsed = parseReferenceAt(text, 0);
	if (!parsed || parsed.end !== text.length) return null;
	return { kind: parsed.kind, locator: parsed.locator };
}

/**
 * Occorrenze che sembrano riferimenti ma non sono canoniche (tipo ignoto,
 * virgolette non chiuse). Servono al controllo MCP per rifiutare una sintassi
 * rotta invece di lasciarla passare come testo qualunque.
 */
export function findMalformedReferences(text: string): Array<{ start: number; raw: string }> {
	const spans = findReferences(text);
	const result: Array<{ start: number; raw: string }> = [];
	let index = text.indexOf(REFERENCE_PREFIX);
	while (index !== -1) {
		const insideValid = spans.some((span) => index >= span.start && index < span.end);
		if (isBoundary(text, index) && !insideValid) {
			const lineEnd = text.indexOf('\n', index);
			const end = lineEnd === -1 ? Math.min(text.length, index + 80) : Math.min(lineEnd, index + 80);
			result.push({ start: index, raw: text.slice(index, end) });
		}
		index = text.indexOf(REFERENCE_PREFIX, index + REFERENCE_PREFIX.length);
	}
	return result;
}

/** Locator composto `<sessionId>#<id>` per messaggi, strumenti e anteprime. */
export function compositeLocator(sessionId: string, id: string | number): string {
	return `${sessionId}#${String(id)}`;
}

export function parseCompositeLocator(locator: string): { sessionId: string; id: string } | null {
	const hash = locator.lastIndexOf('#');
	if (hash <= 0 || hash === locator.length - 1) return null;
	return { sessionId: locator.slice(0, hash), id: locator.slice(hash + 1) };
}

/** Locator `<percorso>#<nome>@<riga>` per i simboli del progetto. */
export function symbolLocator(path: string, name: string, line?: number): string {
	const cleanPath = path.replace(/\\/g, '/');
	const base = `${cleanPath}#${name}`;
	return line && line > 0 ? `${base}@${Math.floor(line)}` : base;
}

export function parseSymbolLocator(
	locator: string
): { path: string; name: string; line?: number } | null {
	const hash = locator.lastIndexOf('#');
	if (hash <= 0 || hash === locator.length - 1) return null;
	const path = locator.slice(0, hash);
	let rest = locator.slice(hash + 1);
	let line: number | undefined;
	const at = rest.lastIndexOf('@');
	if (at > 0) {
		const suffix = rest.slice(at + 1);
		if (/^\d+$/.test(suffix)) {
			line = Number(suffix);
			rest = rest.slice(0, at);
		}
	}
	if (!rest) return null;
	return { path, name: rest, ...(line !== undefined ? { line } : {}) };
}

/** Costruttori brevi per i target piu' usati dalla palette. */
export function fileReference(path: string): ReferenceTarget {
	return { kind: 'file', locator: path.replace(/\\/g, '/') };
}

export function folderReference(path: string): ReferenceTarget {
	return { kind: 'folder', locator: path.replace(/\\/g, '/').replace(/\/+$/, '') };
}

export function taskReference(taskId: string): ReferenceTarget {
	return { kind: 'task', locator: taskId };
}

export function messageReference(sessionId: string, entryId: string | number): ReferenceTarget {
	return { kind: 'message', locator: compositeLocator(sessionId, entryId) };
}

export function toolReference(sessionId: string, toolCallId: string): ReferenceTarget {
	return { kind: 'tool', locator: compositeLocator(sessionId, toolCallId) };
}

export function branchReference(name: string): ReferenceTarget {
	return { kind: 'branch', locator: name };
}

export function commitReference(hash: string): ReferenceTarget {
	return { kind: 'commit', locator: hash };
}

export function attachmentReference(id: string | number): ReferenceTarget {
	return { kind: 'attachment', locator: String(id) };
}

export function projectReference(projectId: string): ReferenceTarget {
	return { kind: 'project', locator: projectId };
}

export function previewReference(sessionId: string, previewId: string): ReferenceTarget {
	return { kind: 'preview', locator: compositeLocator(sessionId, previewId) };
}

export function symbolReference(path: string, name: string, line?: number): ReferenceTarget {
	return { kind: 'symbol', locator: symbolLocator(path, name, line) };
}
