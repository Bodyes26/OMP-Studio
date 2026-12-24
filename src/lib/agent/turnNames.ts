/**
 * Nomi da ricontrollare dopo un turno (EDC-005): funzioni pure.
 *
 * Dai diff del turno si ricavano le dichiarazioni aggiunte e tolte; la ricerca
 * nel testo dice poi quali non hanno altri usi e quali sono ancora citate. Il
 * confronto e' testuale: un omonimo nasconde un caso, non ne inventa uno.
 */
import { declaredName, symbolRulesFor } from '#lib/editor/symbols.ts';
import type { ToolEntry, TranscriptEntry } from './session.svelte';
import { editedPaths } from './turnHeadsUp';

export interface NameUsage {
	name: string;
	path: string;
	line: number;
	text: string;
}

export interface NameUsages {
	usages: NameUsage[];
	/** Nomi con altri risultati oltre il tetto. */
	truncated: string[];
	/** Vero se la ricerca ha saltato cartelle o file: non si conclude nulla. */
	incomplete?: boolean;
}

export interface DeclaredName {
	name: string;
	path: string;
	exported: boolean;
}

export interface TurnNames {
	added: DeclaredName[];
	removed: DeclaredName[];
}

export interface NameFindings {
	/** Dichiarazioni nuove senza altri usi trovati nel testo. */
	unused: (DeclaredName & { path: string; line: number })[];
	/** Nomi tolti ma ancora citati nel codice. */
	dangling: { name: string; usages: NameUsage[] }[];
	/** Troppi nomi: il controllo ne ha guardato solo una parte. */
	partial: boolean;
}

/** Tetto del comando `project_symbol_usages`. */
export const MAX_NAMES = 60;

const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.|(?:^|\/)test_|_test\.|(?:^|\/)tests\.rs$/i;
/** File di cui il framework legge le esportazioni per nome. */
const ROUTE_FILE = /(?:^|\/)(?:\+(?:page|layout|server|error)[^/]*|hooks(?:\.\w+)?|route|page|layout|middleware|[\w.-]+\.config)\.\w+$/;
/** Punti d'ingresso chiamati dal linguaggio o dal sistema. */
const ENTRY_POINTS = new Set(['main', 'constructor', 'default', 'drop', 'fmt', 'from', 'setup', 'teardown']);

interface DiffLine {
	sign: '+' | '-' | ' ';
	text: string;
}

/** Diff di omp (`+12|testo`) o unificato. */
function diffLines(diff: string): DiffLine[] {
	return diff.split('\n').flatMap((raw): DiffLine[] => {
		const numbered = /^([-+ ])\s*\d*\|(.*)$/.exec(raw);
		if (numbered) return [{ sign: numbered[1] as DiffLine['sign'], text: numbered[2] }];
		if (/^(?:\+\+\+|---|@@)/.test(raw)) return [];
		if (/^[-+ ]/.test(raw)) return [{ sign: raw[0] as DiffLine['sign'], text: raw.slice(1) }];
		return [];
	});
}

function linesOf(tool: ToolEntry): { path: string; lines: DiffLine[] }[] {
	const details = tool.result?.details as { diff?: unknown; files?: unknown; perFileResults?: unknown } | undefined;
	const nested = [details?.perFileResults, details?.files].find(Array.isArray) as unknown[] | undefined;
	const perFile = (nested ?? []).flatMap((item) => {
		const record = item as { path?: unknown; diff?: unknown } | null;
		return typeof record?.path === 'string' && typeof record.diff === 'string'
			? [{ path: record.path, lines: diffLines(record.diff) }]
			: [];
	});
	if (perFile.length > 0) return perFile;
	const paths = editedPaths(tool);
	// Un diff unico su piu' file non dice a chi appartiene ogni riga.
	const extensions = new Set(paths.map((path) => path.slice(path.lastIndexOf('.') + 1)));
	if (paths.length === 0 || extensions.size > 1) return [];
	if (typeof details?.diff === 'string' && details.diff) return [{ path: paths[0], lines: diffLines(details.diff) }];
	if (tool.toolName === 'write' && typeof tool.args?.content === 'string') {
		return [{ path: paths[0], lines: tool.args.content.split('\n').map((text) => ({ sign: '+', text })) }];
	}
	return [];
}

/** Dichiarazioni comparse e sparite nel turno; cio' che si e' solo spostato non conta. */
export function turnNames(entries: readonly TranscriptEntry[], userEntryId: number): TurnNames {
	const start = entries.findIndex((entry) => entry.id === userEntryId);
	if (start === -1) return { added: [], removed: [] };
	const balance = new Map<string, { count: number; plus?: DeclaredName; minus?: DeclaredName; skip: boolean }>();
	for (let i = start + 1; i < entries.length && entries[i].kind !== 'user'; i++) {
		const tool = entries[i];
		if (tool.kind !== 'tool' || tool.running || !tool.result || tool.result.isError) continue;
		for (const { path: raw, lines } of linesOf(tool)) {
			const path = raw.replace(/\\/g, '/');
			const rules = symbolRulesFor(path);
			if (rules.length === 0 || TEST_PATH.test(path)) continue;
			let above = '';
			for (const { sign, text } of lines) {
				const name = sign === ' ' ? null : declaredName(rules, text);
				if (name && name.length > 2) {
					const exported = /^\s*(?:export|pub(?:\([^)]*\))?|public)\s/i.test(text);
					const entry = balance.get(name) ?? { count: 0, skip: false };
					const declared = { name, path, exported };
					if (sign === '+') {
						entry.count++;
						entry.plus = declared;
						// Attributi e decoratori (`#[test]`, `@app.route`) la fanno chiamare da altri.
						entry.skip ||=
							/^\s*(?:#\[|@\w|\[\w|<\w)/.test(above) ||
							/\bdefault\b/.test(text) ||
							ENTRY_POINTS.has(name) ||
							(exported && ROUTE_FILE.test(path));
					} else {
						entry.count--;
						entry.minus = declared;
					}
					balance.set(name, entry);
				}
				if (sign !== '-' && text.trim()) above = text;
			}
		}
	}
	const added: DeclaredName[] = [];
	const removed: DeclaredName[] = [];
	for (const { count, plus, minus, skip } of balance.values()) {
		if (count > 0 && plus && !skip) added.push(plus);
		else if (count < 0 && minus) removed.push(minus);
	}
	return { added, removed };
}

/** Nomi da cercare, prima quelli tolti: un riferimento appeso rompe il codice. */
export function namesToSearch(names: TurnNames): string[] {
	return [...names.removed, ...names.added].slice(0, MAX_NAMES).map((entry) => entry.name);
}

const COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#(?!\[|!|\w)|<!--)/;

/** La riga introduce il nome da se': proprieta', variabile locale o alias omonimo. */
function introduces(text: string, name: string): boolean {
	const escaped = name.replace(/\$/g, '\\$');
	return new RegExp(
		`(?:\\b(?:let|const|var|function|fn|def|class|type|as)\\s+(?:mut\\s+)?${escaped}(?![\\w$]))|(?:(?<![\\w$.?])${escaped}\\??\\s*:(?!:))`
	).test(text);
}

export function nameFindings(names: TurnNames, found: NameUsages): NameFindings {
	const searched = new Set(namesToSearch(names));
	const truncated = new Set(found.truncated);
	const incomplete = found.incomplete === true;
	const byName = new Map<string, { declarations: NameUsage[]; uses: NameUsage[] }>();
	for (const usage of found.usages) {
		const group = byName.get(usage.name) ?? { declarations: [], uses: [] };
		const declares = declaredName(symbolRulesFor(usage.path), usage.text) === usage.name;
		(declares ? group.declarations : group.uses).push(usage);
		byName.set(usage.name, group);
	}
	const unused: NameFindings['unused'] = [];
	for (const entry of names.added) {
		const group = byName.get(entry.name);
		// Senza la dichiarazione nel testo il nome e' gia' stato tolto dopo.
		if (incomplete || !searched.has(entry.name) || truncated.has(entry.name) || group?.declarations.length !== 1) continue;
		const [at] = group.declarations;
		// Ricorsione o uso nella stessa riga: la riga e' una sola, conta come dichiarazione.
		if (group.uses.length === 0) unused.push({ ...entry, path: at.path, line: at.line });
	}
	const dangling: NameFindings['dangling'] = [];
	for (const { name } of names.removed) {
		const group = byName.get(name);
		// Una dichiarazione rimasta altrove (anche omonima) spiega gli usi.
		if (incomplete || !searched.has(name) || !group || group.declarations.length > 0) continue;
		const usages = group.uses.filter((usage) => symbolRulesFor(usage.path).length > 0 && !COMMENT_LINE.test(usage.text));
		// Un omonimo vivo spiega gli altri usi: meglio tacere che accusare a torto.
		if (group.uses.some((usage) => introduces(usage.text, name))) continue;
		if (usages.length > 0) dangling.push({ name, usages });
	}
	return { unused, dangling, partial: incomplete || names.added.length + names.removed.length > MAX_NAMES };
}
