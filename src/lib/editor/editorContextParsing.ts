export const SOURCE_HINTS_MARKER = '[Source Hints]';
export const GIT_CONTEXT_MARKER = '[Git Context]';
export const EDITOR_CONTEXT_MARKER = '[Editor Context]';
/** Testi di partenza di un task unito: li legge l'agente, la chat non li mostra. */
export const MERGED_REQUESTS_MARKER = '[Merged Requests]';
export const PREFLIGHT_MARKERS = [
	MERGED_REQUESTS_MARKER,
	SOURCE_HINTS_MARKER,
	GIT_CONTEXT_MARKER,
	EDITOR_CONTEXT_MARKER
] as const;

export type EditorReferenceKind = 'dynamic' | 'snapshot';

export interface ParsedEditorCursor {
	line: number;
	column?: number;
}

export interface ParsedEditorSelection {
	file: string;
	lineRange: string;
	startLine?: number;
	endLine?: number;
	/** Vuoto per un riferimento dinamico; testo catturato per un'istantanea o un blocco storico. */
	text: string;
	kind?: EditorReferenceKind;
}

export interface ParsedEditorContext {
	openFiles: string[];
	activeFile: string | null;
	cursor?: ParsedEditorCursor;
	selection?: ParsedEditorSelection;
	/** Tutti i riferimenti espliciti del nuovo formato, in ordine. */
	references?: ParsedEditorSelection[];
}

export interface SplitMessageContextResult {
	userMessage: string;
	context: ParsedEditorContext | null;
	rawContext: string | null;
}

export interface EditorContextReference {
	file: string;
	startLine?: number;
	endLine?: number;
	/** true solo quando l'utente ha fissato esplicitamente l'istantanea. */
	snapshot?: boolean;
	/** Testo catturato: entra nel prompt solo per un'istantanea esplicita. */
	text?: string;
}

function lineRangeOf(reference: EditorContextReference): string | null {
	if (reference.startLine == null) return null;
	const end = reference.endLine ?? reference.startLine;
	return reference.startLine === end
		? `line ${reference.startLine}`
		: `lines ${reference.startLine}-${end}`;
}

/** Recinto abbastanza lungo da non chiudersi sul testo selezionato. */
function fenceFor(text: string): string {
	let longest = 0;
	let run = 0;
	for (let index = 0; index < text.length; index++) {
		if (text.charCodeAt(index) === 96 /* ` */) {
			run += 1;
			if (run > longest) longest = run;
		} else {
			run = 0;
		}
	}
	return '`'.repeat(Math.max(3, longest + 1));
}

function parseLineRange(lineRange: string): { startLine?: number; endLine?: number } {
	const startMatch = lineRange.match(/lines?\s*(\d+)/i);
	if (!startMatch) return {};
	const startLine = parseInt(startMatch[1], 10);
	const spanMatch = lineRange.match(/\d+\s*[-–—]\s*(\d+)/);
	const endLine = spanMatch ? parseInt(spanMatch[1], 10) : startLine;
	return { startLine, endLine };
}

/**
 * Formatta i riferimenti espliciti del contesto editor.
 * I file aperti e il solo cursore non vengono mai aggiunti al prompt; il
 * contenuto selezionato compare soltanto quando l'istantanea e' richiesta.
 */
export function formatEditorContext(references: readonly EditorContextReference[]): string | null {
	const sections: string[] = [];

	for (const reference of references) {
		const file = reference.file?.trim();
		if (!file) continue;
		const lineRange = lineRangeOf(reference);
		const location = lineRange ? ` (${lineRange})` : '';

		if (reference.snapshot === true) {
			let section = `- Snapshot reference (captured at composition time): \`${file}\`${location}`;
			if (typeof reference.text === 'string') {
				const fence = fenceFor(reference.text);
				// Un a capo prima della chiusura mantiene il testo esatto, anche
				// quando l'estratto finisce gia' con un ritorno a capo.
				section += `:\n${fence}\n${reference.text}\n${fence}`;
			}
			sections.push(section);
		} else {
			sections.push(`- Dynamic reference (resolve current file at start): \`${file}\`${location}`);
		}
	}

	if (sections.length === 0) return null;
	return `${EDITOR_CONTEXT_MARKER}\n${sections.join('\n')}`;
}

/**
 * Estrae e analizza la sezione [Editor Context] da una stringa raw.
 * Continua a leggere i blocchi storici con elenco file aperti e selezione
 * allegata, cosi' i transcript gia' salvati restano interpretabili.
 */
export function parseEditorContext(rawContext: string): ParsedEditorContext | null {
	const openFilesMatch = rawContext.match(/^-\s*Open files:\s*(.+)$/m);
	let openFiles: string[] = [];
	if (openFilesMatch) {
		const fileMatches = Array.from(openFilesMatch[1].matchAll(/`([^`]+)`/g));
		if (fileMatches.length > 0) {
			openFiles = fileMatches.map((m) => m[1].trim());
		} else {
			openFiles = openFilesMatch[1]
				.split(',')
				.map((s) => s.trim().replace(/^`|`$/g, ''))
				.filter(Boolean);
		}
	}

	const activeFileMatch = rawContext.match(
		/^-\s*Active file:\s*`([^`]+)`(?:\s*\(line\s*(\d+)(?:,\s*col\s*(\d+))?\))?/m
	);
	let activeFile: string | null = null;
	let cursor: ParsedEditorCursor | undefined = undefined;
	if (activeFileMatch) {
		activeFile = activeFileMatch[1].trim();
		if (activeFileMatch[2]) {
			cursor = {
				line: parseInt(activeFileMatch[2], 10),
				column: activeFileMatch[3] ? parseInt(activeFileMatch[3], 10) : undefined
			};
		}
	}

	const collected: Array<{ index: number; reference: ParsedEditorSelection }> = [];
	let legacyStart = -1;
	let legacyEnd = -1;

	// Blocco storico: conteneva sempre il codice selezionato.
	let selectionMatch = rawContext.match(
		/^-\s*Active selection in\s*`([^`]+)`\s*\(([^)]+)\):\s*(`{3,})[^\n]*\r?\n([\s\S]*?)\r?\n\3/m
	);
	if (!selectionMatch) {
		selectionMatch = rawContext.match(
			/^-\s*Active selection in\s*`([^`]+)`\s*\(([^)]+)\):\s*(`{3,})[^\n]*\r?\n([\s\S]*)$/m
		);
	}
	if (selectionMatch) {
		legacyStart = selectionMatch.index ?? 0;
		legacyEnd = legacyStart + selectionMatch[0].length;
		const file = selectionMatch[1].trim();
		const lineRange = selectionMatch[2].trim();
		const text = (selectionMatch[4] ?? '').trimEnd();
		const { startLine, endLine } = parseLineRange(lineRange);
		collected.push({
			index: legacyStart,
			reference: { file, lineRange, startLine, endLine, text }
		});
	}

	// Nuovo formato: riferimento dinamico oppure istantanea con recinto.
	const headerPattern =
		/^-\s*(Dynamic|Snapshot)\s+reference[^:\r\n]*:\s*`([^`\r\n]+)`(?:[ \t]*\(([^)\r\n]+)\))?[ \t]*:?/gm;
	let match: RegExpExecArray | null;
	while ((match = headerPattern.exec(rawContext)) !== null) {
		if (match.index >= legacyStart && match.index < legacyEnd) {
			continue;
		}
		const kind: EditorReferenceKind = match[1].toLowerCase() === 'snapshot' ? 'snapshot' : 'dynamic';
		const file = match[2].trim();
		const lineRange = (match[3] ?? '').trim();
		const { startLine, endLine } = parseLineRange(lineRange);
		let text = '';
		let consumedTo = match.index + match[0].length;

		if (kind === 'snapshot') {
			const after = rawContext.slice(consumedTo);
			const opening = after.match(/^\r?\n[ \t]*(`{3,})[^\r\n]*\r?\n/);
			if (opening) {
				const fence = opening[1];
				const contentStart = consumedTo + opening[0].length;
				const tail = rawContext.slice(contentStart);
				const closing = new RegExp(`\\r?\\n${fence}(?=\\r?\\n|$)`).exec(tail);
				if (closing) {
					text = tail.slice(0, closing.index);
					consumedTo = contentStart + closing.index + closing[0].length;
				} else {
					text = tail;
					consumedTo = rawContext.length;
				}
			}
		}

		collected.push({
			index: match.index,
			reference: { file, lineRange, startLine, endLine, text, kind }
		});
		headerPattern.lastIndex = Math.max(headerPattern.lastIndex, consumedTo);
	}

	collected.sort((a, b) => a.index - b.index);
	const newReferences = collected.filter((entry) => entry.reference.kind !== undefined);
	const selection = collected[0]?.reference;

	if (openFiles.length === 0 && !activeFile && !selection) {
		return null;
	}

	const context: ParsedEditorContext = { openFiles, activeFile, cursor, selection };
	if (newReferences.length > 0) {
		context.references = collected.map((entry) => entry.reference);
	}
	return context;
}

/**
 * Separa il messaggio dell'utente dalla sezione [Editor Context], restituendo
 * il testo pulito per la visualizzazione nella GUI e il contesto analizzato a parte.
 */
export function splitMessageAndEditorContext(content: string): SplitMessageContextResult {
	let earliestIdx = -1;
	for (const marker of PREFLIGHT_MARKERS) {
		const idx = content.indexOf(marker);
		if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
			earliestIdx = idx;
		}
	}

	if (earliestIdx === -1) {
		return { userMessage: content, context: null, rawContext: null };
	}

	const userMessage = content.slice(0, earliestIdx).trim();
	const editorIdx = content.indexOf(EDITOR_CONTEXT_MARKER);
	if (editorIdx === -1) {
		return { userMessage, context: null, rawContext: null };
	}

	const rawContext = content.slice(editorIdx).trim();
	const context = parseEditorContext(rawContext);
	return { userMessage, context, rawContext };
}

/**
 * Rimuove i blocchi di contesto (Source Hints, Git Context, Editor Context) da un testo (es. per anteprime in coda).
 */
export function stripEditorContext(content: string): string {
	let earliestIdx = -1;
	for (const marker of PREFLIGHT_MARKERS) {
		const idx = content.indexOf(marker);
		if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
			earliestIdx = idx;
		}
	}
	if (earliestIdx === -1) return content;
	return content.slice(0, earliestIdx).trim();
}
