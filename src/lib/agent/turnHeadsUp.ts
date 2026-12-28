/**
 * Heads-up di fine turno (Gate R40).
 *
 * Una sola frase, solo quando nel turno e' successo qualcosa che l'utente
 * rischia di perdere perche' sta a meta' del racconto. Due fonti, in ordine
 * di autorita':
 *
 * 1. **agente**: il tool `studio_headsup` (estensione `studio-headsup.ts`).
 *    Solo chi ha lavorato sa cosa non ha verificato o cosa ha deciso da solo.
 * 2. **fatti**: cio' che Studio sa per certo dagli eventi del turno (comando
 *    di verifica fallito e mai rieseguito con successo, domanda scaduta senza
 *    risposta). Push, cancellazioni e file delicati non contano: di solito li
 *    ha chiesti l'utente, e l'avviso diventava rumore.
 *
 * Qui stanno solo funzioni pure (nessuna rune, nessun I/O) per poterle
 * provare in Node. La composizione della frase dai fatti riceve i testi
 * localizzati dall'esterno, cosi' il modulo non dipende da Paraglide.
 */

import type { TranscriptEntry, ToolEntry } from './session.svelte';

/** Nome del tool registrato dall'estensione `studio-headsup.ts`. */
export const HEADS_UP_TOOL = 'studio_headsup';

/** Lunghezza massima della frase mostrata (caratteri). */
export const HEADS_UP_MAX_CHARS = 220;

export type HeadsUpFactKind = 'failed-command' | 'expired-question';

/** Un fatto certo del turno, con la voce del transcript a cui rimanda. */
export interface HeadsUpFact {
	kind: HeadsUpFactKind;
	/** Id della voce del transcript dove e' successo. */
	entryId: number;
	/** Comando (troncato); vuoto per una domanda scaduta. */
	subject: string;
}

export type HeadsUpSource = 'agent' | 'facts';

export interface TurnHeadsUp {
	text: string;
	source: HeadsUpSource;
	/** Voce del transcript a cui porta il clic sulla card. */
	targetEntryId: number | null;
}

/**
 * Voci dell'ultimo turno: tutto cio' che segue l'ultimo messaggio dell'utente.
 * Senza messaggi utente (sessione ripresa a meta') vale l'intero transcript.
 */
export function lastTurnEntries(entries: readonly TranscriptEntry[]): TranscriptEntry[] {
	for (let i = entries.length - 1; i >= 0; i--) {
		if (entries[i].kind === 'user') return entries.slice(i + 1);
	}
	return entries.slice();
}

/**
 * Riduce un testo a una frase mostrabile: spazi e a capo compressi, niente
 * markdown di contorno, al massimo `HEADS_UP_MAX_CHARS` caratteri.
 */
export function clampSentence(raw: string, max = HEADS_UP_MAX_CHARS): string {
	let text = raw.replace(/\s+/g, ' ').trim();
	// Elenchi o grassetti incollati dal modello: la card e' una riga di prosa.
	text = text.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').replace(/`/g, '');
	if (text.length <= max) return text;
	const cut = text.slice(0, max - 1);
	const lastSpace = cut.lastIndexOf(' ');
	return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

function str(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function rec(value: unknown): Record<string, unknown> | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function canonical(toolName: string): string {
	return (toolName || '').toLowerCase().trim();
}

/** Comando shell di una chiamata `bash`, se c'e'. */
export function commandOf(entry: ToolEntry): string | undefined {
	return str(entry.args?.command) ?? str(entry.args?.cmd);
}

/**
 * Esito di una chiamata `bash` conclusa: `null` se ancora in corso.
 * omp mette `details.exitCode` solo quando e' diverso da zero e chiude con
 * `isError` timeout e interruzioni.
 */
function bashFailed(entry: ToolEntry): boolean | null {
	if (entry.running || !entry.result) return null;
	if (entry.result.isError) return true;
	const details = rec(entry.result.details);
	const exit = details?.exitCode ?? details?.code;
	return typeof exit === 'number' && exit !== 0;
}

/**
 * Comandi di verifica: test, build, typecheck, lint. Sono gli unici il cui
 * fallimento interessa all'utente; un `grep` senza risultati esce con 1 ed e'
 * normale esplorazione.
 */
const VERIFY_PATTERNS: RegExp[] = [
	/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|tests|check|lint|build|typecheck|type-check|verify|ci)(?::[\w-]+)?\b/i,
	/\b(?:npx|bunx|pnpm\s+exec)\s+(?:svelte-check|tsc|vitest|jest|eslint|playwright|mocha)\b/i,
	/(?:^|[\s;&|(])(?:tsc|svelte-check|vitest|jest|pytest|mocha|eslint|ruff|mypy|phpunit|rspec)\b/i,
	/\bcargo\s+(?:test|check|build|clippy|nextest)\b/i,
	/\bgo\s+(?:test|build|vet)\b/i,
	/\bdotnet\s+(?:build|test)\b/i,
	/\b(?:msbuild|mvn|gradlew?|make)\b/i,
	/\bnode\s+(?:--test\b|scripts\/run-[\w-]*test)/i,
	/\bpython3?\s+-m\s+(?:pytest|unittest)\b/i
];

/** Toglie il corpo degli heredoc: e' testo scritto altrove, non un comando eseguito. */
function withoutHeredocs(command: string): string {
	return command.replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2[ \t]*(?=\n|$)/g, '$3');
}

/**
 * Parte eseguita di un comando: fuori anche le stringhe fra virgolette, o un
 * `rg "npm test"` senza risultati passerebbe per un test fallito. Una stringa
 * con `$(…)` resta, perche' il suo contenuto viene eseguito davvero.
 */
function executedPart(command: string): string {
	return withoutHeredocs(command).replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, (quoted) =>
		quoted[0] === '"' && quoted.includes('$(') ? quoted : '""'
	);
}

/** Il solo pezzo che verifica: in una catena lunga il resto non dice nulla. */
function verifySegment(command: string): string {
	return withoutHeredocs(command).split(/&&|\|\||[;|\n]/).find((part) => verifyKey(part)) ?? command;
}

/** Chiave del comando di verifica (es. «npm test», «cargo check»), o null. */
export function verifyKey(command: string): string | null {
	const flat = executedPart(command).replace(/\s+/g, ' ').trim();
	for (const pattern of VERIFY_PATTERNS) {
		const match = pattern.exec(flat);
		if (match) return match[0].trim().replace(/^[;&|(]\s*/, '').toLowerCase();
	}
	return null;
}

/** Comando abbreviato per la frase: una riga, al massimo 60 caratteri. */
export function shortCommand(command: string): string {
	const flat = command.replace(/\s+/g, ' ').trim();
	// Il prefisso `cd <dir> &&` non dice nulla all'utente.
	const withoutCd = flat.replace(/^cd\s+\S+\s*&&\s*/, '');
	return withoutCd.length > 60 ? `${withoutCd.slice(0, 59).trimEnd()}…` : withoutCd;
}

const EDIT_TOOLS = new Set(['edit', 'write', 'ast_edit', 'astedit', 'ast-edit']);

/** Percorsi toccati da una chiamata di modifica. */
export function editedPaths(entry: ToolEntry): string[] {
	if (!EDIT_TOOLS.has(canonical(entry.toolName))) return [];
	const args = entry.args ?? {};
	const details = rec(entry.result?.details);
	const out: string[] = [];
	const push = (value: unknown) => {
		const path = str(value);
		if (path && !out.includes(path)) out.push(path);
	};
	push(details?.path);
	push(details?.resolvedPath);
	push(args.path);
	push(args.file);
	push(args.file_path);
	if (Array.isArray(args.paths)) for (const p of args.paths) push(p);
	const input = str(args.input);
	if (input) {
		// Intestazioni di file di omp: `@@:open percorso` (sloppy, predefinito da
		// omp 19.5) o `[percorso#...]` (hashline).
		for (const match of input.matchAll(/^(?:\[([^#\]\n]+)|@@:open ([^\n]+?)[ \t\r]*$)/gm)) push(match[1] ?? match[2]);
	}
	return out;
}

/** Nome breve di un file: l'ultimo segmento. */
export function shortPath(path: string): string {
	const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
	return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized;
}

/** Vero se una chiamata `ask` e' scaduta e omp ha risposto da se' al default. */
function askTimedOut(entry: ToolEntry): boolean {
	if (canonical(entry.toolName) !== 'ask' || !entry.result) return false;
	const details = rec(entry.result.details);
	if (details?.timedOut === true) return true;
	if (Array.isArray(details?.results)) {
		return details.results.some((r) => rec(r)?.timedOut === true);
	}
	return false;
}

/** Fatti certi del turno: prima le verifiche fallite, poi le domande scadute. */
export function collectTurnFacts(turn: readonly TranscriptEntry[]): HeadsUpFact[] {
	const facts: HeadsUpFact[] = [];
	const tools = turn.filter((e): e is ToolEntry => e.kind === 'tool');

	// Comandi di verifica falliti e mai riusciti dopo: l'esito che conta e'
	// l'ultimo per ciascuna chiave («npm test» rieseguito e verde = risolto).
	const lastByKey = new Map<string, { entry: ToolEntry; failed: boolean; command: string }>();
	for (const entry of tools) {
		if (canonical(entry.toolName) !== 'bash') continue;
		const command = commandOf(entry);
		if (!command) continue;
		const failed = bashFailed(entry);
		if (failed === null) continue;
		const key = verifyKey(command);
		if (key) lastByKey.set(key, { entry, failed, command });
	}
	for (const { entry, failed, command } of lastByKey.values()) {
		if (failed) facts.push({ kind: 'failed-command', entryId: entry.id, subject: shortCommand(verifySegment(command)) });
	}

	for (const entry of tools) {
		if (askTimedOut(entry)) {
			facts.push({ kind: 'expired-question', entryId: entry.id, subject: '' });
		}
	}
	return facts;
}

/**
 * Frase di un `studio_headsup` lanciato da `bash`: omp espone gli strumenti
 * differiti anche come comandi di shell, e li' la frase sta nella riga.
 */
function shellHeadsUp(command: string): string | undefined {
	if (!command.includes(HEADS_UP_TOOL)) return undefined;
	const match =
		/(?:^|[\n;&|])\s*studio_headsup\s+(?:(--text|--json|-j)(?:=|\s+))?('[^']*'|"(?:\\[\s\S]|[^"\\])*")/.exec(withoutHeredocs(command));
	if (!match) return undefined;
	const raw = match[2].slice(1, -1);
	const value = match[2][0] === '"' ? raw.replace(/\\(["\\$`])/g, '$1') : raw;
	if (match[1] !== '--json' && match[1] !== '-j') return str(value);
	try {
		return str(rec(JSON.parse(value))?.text);
	} catch {
		return undefined;
	}
}

/** Frase di una chiamata `studio_headsup`, diretta o via `bash`; null se non lo e' o e' fallita. */
export function headsUpTextOf(entry: ToolEntry): string | null {
	if (entry.result?.isError) return null;
	const tool = canonical(entry.toolName);
	if (tool === HEADS_UP_TOOL) return str(entry.args?.text) ?? str(entry.args?.message) ?? null;
	if (tool !== 'bash' || bashFailed(entry)) return null;
	return shellHeadsUp(commandOf(entry) ?? '') ?? null;
}

/** Frase dichiarata dall'agente con `studio_headsup` (l'ultima del turno). */
export function agentHeadsUp(turn: readonly TranscriptEntry[]): { text: string; entryId: number } | null {
	for (let i = turn.length - 1; i >= 0; i--) {
		const entry = turn[i];
		if (entry.kind !== 'tool') continue;
		const text = headsUpTextOf(entry);
		if (text) return { text: clampSentence(text), entryId: entry.id };
	}
	return null;
}

/** Vero se l'entry e' una chiamata di `studio_headsup` (nascosta nel transcript). */
export function isHeadsUpToolEntry(entry: TranscriptEntry): boolean {
	return entry.kind === 'tool' && canonical(entry.toolName) === HEADS_UP_TOOL;
}

/** Testi localizzati per comporre la frase dai fatti. */
export interface HeadsUpPhrases {
	failed(command: string): string;
	failedTwo(first: string, second: string): string;
	/** `others` vale sempre almeno 2. */
	failedMany(command: string, others: number): string;
	expiredQuestion(): string;
}

function capitalize(text: string): string {
	return text.length > 0 ? text[0].toUpperCase() + text.slice(1) : text;
}

/** Una frase dai fatti: al massimo una clausola per categoria, unite da «;», con il punto finale. */
export function factsSentence(facts: readonly HeadsUpFact[], phrases: HeadsUpPhrases): string | null {
	if (facts.length === 0) return null;
	const clauses: string[] = [];
	const failed = facts.filter((fact) => fact.kind === 'failed-command');
	if (failed.length === 1) clauses.push(phrases.failed(failed[0].subject));
	else if (failed.length === 2) clauses.push(phrases.failedTwo(failed[0].subject, failed[1].subject));
	else if (failed.length > 2) clauses.push(phrases.failedMany(failed[0].subject, failed.length - 1));
	if (failed.length < facts.length) clauses.push(phrases.expiredQuestion());
	return clampSentence(`${capitalize(clauses.join('; '))}.`);
}

/** Sceglie la frase del turno: l'agente vince sempre, i fatti sono il ripiego. */
export function resolveHeadsUp(input: {
	agent: { text: string; entryId: number } | null;
	facts: readonly HeadsUpFact[];
	factsText: string | null;
	fallbackEntryId: number | null;
}): TurnHeadsUp | null {
	const target = input.facts[0]?.entryId ?? input.fallbackEntryId;
	if (input.agent) return { text: input.agent.text, source: 'agent', targetEntryId: target };
	if (input.factsText) return { text: input.factsText, source: 'facts', targetEntryId: target };
	return null;
}

/** Ultima risposta testuale del turno: il punto di arrivo del clic se non ci sono fatti. */
export function lastAssistantId(turn: readonly TranscriptEntry[]): number | null {
	for (let i = turn.length - 1; i >= 0; i--) {
		const entry = turn[i];
		if (entry.kind === 'assistant' && entry.blocks.some((b) => b.type === 'text' && b.text.trim())) return entry.id;
	}
	return null;
}

/** Hash corto e stabile (djb2) per la chiave «visto» di una frase. */
export function hashText(text: string): string {
	let hash = 5381;
	for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
	return (hash >>> 0).toString(36);
}

/** Chiave «visto»: sessione + frase. Regge alla ricostruzione del transcript. */
export function headsUpSeenKey(sessionId: string | null | undefined, text: string): string {
	return `${sessionId ?? 'nosession'}|${hashText(text)}`;
}
