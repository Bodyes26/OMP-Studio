// Estensione OMP: passo dei comandi pesanti (PERF-023) e promemoria di
// raggruppamento delle letture (PERF-025).
//
// PERF-023, PERF-031: Studio assegna il primo posto libero tramite il custode
// nativo. Fuori da Studio resta disponibile il blocco flock. Il posto vive quanto il
// comando: omp puo' spostarlo in sottofondo dopo 60 s, quindi rilasciarlo a
// `tool_result` sarebbe sbagliato; lo tiene la shell che ha aperto il
// descrittore, e il sistema lo libera se il processo muore. Il wrapper usa le
// graffe (non una subshell) per conservare `cd` ed `export` della shell
// persistente, chiude i descrittori ai figli (un daemon non trattiene il
// posto) e fallisce aperto: senza `flock` o senza cartella il comando parte
// come prima. Il timeout della chiamata cresce del limite d'attesa, cosi' omp
// non uccide il comando mentre aspetta il proprio turno.
//
// PERF-025: contiamo i passi dell'assistente con una sola chiamata in sola
// lettura; al terzo, una volta per turno utente, aggiungiamo un contesto che
// chiede di raggruppare le prossime letture indipendenti in una sola risposta.

import { mkdirSync } from "node:fs";
import { homedir, totalmem } from "node:os";

export type HeavyKind = "check" | "build";
export type HeavyMode = "auto" | "one" | "two" | "off";

/** Attesa massima davanti a un altro comando pesante, per classe (PERF-023). */
export const HEAVY_WAIT_SECONDS: Record<HeavyKind, number> = {
	check: 90,
	build: 600
};

const DEFAULT_TIMEOUT_SECONDS = 300;
const MAX_TIMEOUT_SECONDS = 3600;
const RAM_TWO_SLOTS_BYTES = 32 * 1024 * 1024 * 1024;

export interface BashInput {
	command?: unknown;
	timeout?: unknown;
	pty?: unknown;
	name?: unknown;
	[key: string]: unknown;
}

export interface PaceDeps {
	toolCallId?: string;
	platform?: string;
	/** Memoria totale in byte; i test la fissano per non dipendere dalla macchina. */
	memoryBytes?: number;
	home?: string;
	/** Cartella dei file di lock; `null` fallisce aperto. */
	lockDir?: string | null;
}

export interface WrapOptions {
	slots?: 1 | 2;
	waitSeconds?: number;
	lockDir?: string | null;
	locale?: "it" | "en";
}

type PaceEnvironment = Record<string, string | undefined>;

export interface ToolCallEvent {
	toolName: string;
	toolCallId?: string;
	parentToolCallId?: string;
	input?: Record<string, unknown>;
}

export interface ToolCallResponse {
	input?: Record<string, unknown>;
	additionalContext?: string;
}

export interface AssistantMessageEvent {
	message?: {
		/** Blocchi `toolCall` di pi-ai: `name` e `arguments` (vedi omp://session.md); `toolName`/`args` per i blocchi presenter. */
		content?: Array<{
			type?: string;
			name?: string;
			arguments?: Record<string, unknown>;
			toolName?: string;
			args?: Record<string, unknown>;
		}>;
	};
}

export interface BeforeAgentStartEvent {
	reason?: string;
}

interface ExtensionApi {
	on?(eventName: "tool_call", handler: (event: ToolCallEvent) => ToolCallResponse | undefined): void;
	on?(eventName: "assistant_message", handler: (event: AssistantMessageEvent) => void): void;
	on?(eventName: "before_agent_start", handler: (event: BeforeAgentStartEvent | undefined) => void): void;
}

const MESSAGES: Record<"it" | "en", { wait: (seconds: number) => string; timeout: string }> = {
	it: {
		wait: (seconds) => `Comando pesante: attendo che finisca un altro comando in corso (fino a ${seconds} s).`,
		timeout: "Comando pesante: attesa scaduta, avvio comunque."
	},
	en: {
		wait: (seconds) => `Heavy command: waiting for another running command (up to ${seconds} s).`,
		timeout: "Heavy command: wait timed out, running anyway."
	}
};

/** Promemoria per il modello (PERF-025): una volta per turno, al terzo passo. */
export const BATCH_REMINDER =
	"You made three separate single-read steps in a row. Batch the next independent read, grep, glob and LSP calls in one response.";

// ---------------------------------------------------------------------------
// Lettura sicura della shell: estrae i comandi eseguiti fuori da apici,
// here-doc, commenti e stringhe. Si ferma (fail-open) su cio' che non sa
// riscrivere senza cambiarne il significato.
// ---------------------------------------------------------------------------

interface ScannedCommand {
	segments: string[][];
	hasRedirect: boolean;
	hasBackground: boolean;
}

type ScanResult = { ok: true; value: ScannedCommand } | { ok: false };

function scanCommand(input: string): ScanResult {
	const segments: string[][] = [];
	let words: string[] = [];
	let word = "";
	let inWord = false;
	let wordHadQuote = false;
	let quote: "'" | '"' | "`" | null = null;
	let paren = 0;
	let brace = 0;
	let hasRedirect = false;
	let hasBackground = false;
	let skipNextWord = false;
	let pendingHeredocs: { delimiter: string; stripTabs: boolean }[] = [];

	const finishWord = (): boolean => {
		if (inWord) {
			const literal = wordHadQuote;
			const text = word;
			word = "";
			inWord = false;
			wordHadQuote = false;
			if (skipNextWord) {
				skipNextWord = false;
				return true;
			}
			if (!literal && text === "{") {
				brace += 1;
				return true;
			}
			if (!literal && text === "}") {
				brace -= 1;
				return brace >= 0;
			}
			words.push(text);
		}
		return true;
	};

	const finishSegment = (): boolean => {
		if (!finishWord()) return false;
		if (words.length > 0) {
			segments.push(words);
			words = [];
		}
		return true;
	};

	let i = 0;
	const len = input.length;
	while (i < len) {
		const ch = input[i]!;

		if (quote === "'") {
			if (ch === "'") quote = null;
			else word += ch;
			inWord = true;
			i += 1;
			continue;
		}
		if (quote === "`") {
			if (ch === "`") quote = null;
			else if (ch === "\\" && i + 1 < len) {
				word += input[i + 1]!;
				i += 2;
				inWord = true;
				continue;
			} else word += ch;
			inWord = true;
			i += 1;
			continue;
		}
		if (quote === '"') {
			if (ch === '"') {
				quote = null;
				i += 1;
				continue;
			}
			if (ch === "\\") {
				if (i + 1 >= len) return { ok: false };
				const next = input[i + 1]!;
				if (next === "\n") {
					i += 2;
					continue;
				}
				if (next === '"' || next === "\\" || next === "$" || next === "`") {
					word += next;
					i += 2;
					inWord = true;
					wordHadQuote = true;
					continue;
				}
				word += ch + next;
				i += 2;
				inWord = true;
				wordHadQuote = true;
				continue;
			}
			word += ch;
			inWord = true;
			i += 1;
			continue;
		}

		// Fuori dagli apici.
		if (ch === "\\") {
			if (i + 1 >= len) return { ok: false };
			const next = input[i + 1]!;
			if (next === "\n") {
				i += 2;
				continue;
			}
			if (next === "\r" && input[i + 2] === "\n") {
				i += 3;
				continue;
			}
			word += next;
			inWord = true;
			wordHadQuote = true;
			i += 2;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === "`") {
			quote = ch;
			inWord = true;
			wordHadQuote = true;
			i += 1;
			continue;
		}
		if (ch === "#" && !inWord) {
			while (i < len && input[i] !== "\n") i += 1;
			continue;
		}
		if (ch === "<" && input[i + 1] === "<") {
			if (input[i + 2] === "<") {
				// here-string: il bersaglio e' un dato, non un comando.
				hasRedirect = true;
				if (!finishWord()) return { ok: false };
				i += 3;
				skipNextWord = true;
				continue;
			}
			if (!finishWord()) return { ok: false };
			i += 2;
			let tabs = false;
			if (input[i] === "-") {
				tabs = true;
				i += 1;
			}
			while (input[i] === " " || input[i] === "\t") i += 1;
			let delimiter = "";
			let delimQuote: "'" | '"' | null = null;
			while (i < len) {
				const c = input[i]!;
				if (delimQuote) {
					if (c === delimQuote) {
						delimQuote = null;
						i += 1;
						continue;
					}
					if (delimQuote === '"' && c === "\\" && i + 1 < len) {
						delimiter += input[i + 1]!;
						i += 2;
						continue;
					}
					delimiter += c;
					i += 1;
					continue;
				}
				if (c === "'" || c === '"') {
					delimQuote = c;
					i += 1;
					continue;
				}
				if (c === "\\" && i + 1 < len) {
					delimiter += input[i + 1]!;
					i += 2;
					continue;
				}
				if (
					c === " " ||
					c === "\t" ||
					c === "\n" ||
					c === "\r" ||
					c === ";" ||
					c === "&" ||
					c === "|" ||
					c === "(" ||
					c === ")"
				) {
					break;
				}
				delimiter += c;
				i += 1;
			}
			if (delimQuote || delimiter === "") return { ok: false };
			pendingHeredocs.push({ delimiter, stripTabs: tabs });
			continue;
		}
		if (ch === ">" || ch === "<") {
			hasRedirect = true;
			if (inWord && /^\d+$/.test(word)) {
				word = "";
				inWord = false;
				wordHadQuote = false;
			} else if (!finishWord()) {
				return { ok: false };
			}
			i += 1;
			if (input[i] === ">" || input[i] === "<") i += 1;
			if (input[i] === "&") {
				i += 1;
				if (input[i] === "-" || /[0-9]/.test(input[i] ?? "")) {
					while (i < len && /[0-9]/.test(input[i]!)) i += 1;
					if (input[i] === "-") i += 1;
				} else {
					skipNextWord = true;
				}
			} else {
				skipNextWord = true;
			}
			continue;
		}
		if (ch === "&" && input[i + 1] === ">") {
			hasRedirect = true;
			if (!finishWord()) return { ok: false };
			i += 2;
			if (input[i] === ">") i += 1;
			skipNextWord = true;
			continue;
		}
		if (ch === "\n" || ch === "\r") {
			if (!finishSegment()) return { ok: false };
			i += 1;
			if (ch === "\r" && input[i] === "\n") i += 1;
			if (pendingHeredocs.length > 0) {
				for (const heredoc of pendingHeredocs) {
					let found = false;
					while (i <= len) {
						const end = input.indexOf("\n", i);
						const lineEnd = end === -1 ? len : end;
						let line = input.slice(i, lineEnd);
						if (line.endsWith("\r")) line = line.slice(0, -1);
						const compared = heredoc.stripTabs ? line.replace(/^\t+/, "") : line;
						if (compared === heredoc.delimiter) {
							i = end === -1 ? len : end + 1;
							found = true;
							break;
						}
						if (end === -1) {
							i = len;
							break;
						}
						i = end + 1;
					}
					if (!found) return { ok: false };
				}
				pendingHeredocs = [];
			}
			continue;
		}
		if (ch === " " || ch === "\t") {
			if (!finishWord()) return { ok: false };
			i += 1;
			continue;
		}
		if (ch === "&" && input[i + 1] === "&") {
			if (!finishSegment()) return { ok: false };
			i += 2;
			continue;
		}
		if (ch === "|" && input[i + 1] === "|") {
			if (!finishSegment()) return { ok: false };
			i += 2;
			continue;
		}
		if (ch === "|") {
			if (!finishSegment()) return { ok: false };
			i += input[i + 1] === "&" ? 2 : 1;
			continue;
		}
		if (ch === ";") {
			if (!finishSegment()) return { ok: false };
			i += input[i + 1] === ";" ? 2 : 1;
			continue;
		}
		if (ch === "&") {
			if (!finishSegment()) return { ok: false };
			hasBackground = true;
			i += 1;
			continue;
		}
		if (ch === "(") {
			if (!finishSegment()) return { ok: false };
			paren += 1;
			i += 1;
			continue;
		}
		if (ch === ")") {
			if (!finishSegment()) return { ok: false };
			paren -= 1;
			if (paren < 0) return { ok: false };
			i += 1;
			continue;
		}
		word += ch;
		inWord = true;
		i += 1;
	}

	if (quote) return { ok: false };
	if (pendingHeredocs.length > 0) return { ok: false };
	if (!finishSegment()) return { ok: false };
	if (paren !== 0 || brace !== 0) return { ok: false };
	return { ok: true, value: { segments, hasRedirect, hasBackground } };
}

const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
const RESERVED_WORDS: Record<string, true> = {
	"!": true,
	then: true,
	do: true,
	else: true,
	elif: true,
	if: true,
	while: true,
	until: true,
	coproc: true,
	"{": true
};
const VALUE_FLAGS_NPM: Record<string, true> = {
	"--prefix": true,
	"--dir": true,
	"--filter": true,
	"-F": true,
	"--cwd": true,
	"--workspace": true
};
const CARGO_VALUE_FLAGS: Record<string, true> = {
	"--manifest-path": true,
	"--config": true,
	"-C": true,
	"--color": true,
	"--target": true,
	"--target-dir": true,
	"-Z": true,
	"--features": true,
	"-p": true,
	"--package": true
};
const DOTNET_VALUE_FLAGS: Record<string, true> = {
	"-c": true,
	"--configuration": true,
	"-f": true,
	"--framework": true,
	"-o": true,
	"--output": true,
	"-p": true,
	"--property": true,
	"--project": true
};
const GO_VALUE_FLAGS: Record<string, true> = { "-C": true, "-ldflags": true, "-tags": true };
const SWIFT_VALUE_FLAGS: Record<string, true> = { "-c": true, "--configuration": true };
const DOCKER_VALUE_FLAGS: Record<string, true> = {
	"-H": true,
	"--host": true,
	"--context": true,
	"-c": true,
	"--config": true,
	"-l": true,
	"--log-level": true
};
const NEXT_VALUE_FLAGS: Record<string, true> = { "--port": true, "-p": true, "--hostname": true, "-H": true };
const TAURI_VALUE_FLAGS: Record<string, true> = { "--config": true, "-c": true, "--features": true };
const TIMEOUT_VALUE_FLAGS: Record<string, true> = { "-s": true, "--signal": true, "-k": true, "--kill-after": true };
const NICE_VALUE_FLAGS: Record<string, true> = { "-n": true, "--adjustment": true };
const SUDO_VALUE_FLAGS: Record<string, true> = { "-u": true, "-g": true, "-h": true, "-p": true };

function skipOptions(words: string[], start: number, valueFlags: Record<string, true>): number {
	let i = start;
	while (i < words.length) {
		const w = words[i]!;
		if (w === "--") return i + 1;
		if (!w.startsWith("-") || w === "-") break;
		if (valueFlags[w] === true && !w.includes("=")) i += 2;
		else i += 1;
	}
	return i;
}

/**
 * Salta assegnazioni d'ambiente e prefissi che non cambiano il comando
 * eseguito (`timeout`, `time`, `env`, `nice`, `nohup`, ...).
 * Restituisce `null` quando il prefisso stesso fa una ricerca (`command -v`).
 */
function commandStart(words: string[]): number | null {
	let i = 0;
	while (i < words.length) {
		const w = words[i]!;
		if (RESERVED_WORDS[w] === true) {
			i += 1;
			continue;
		}
		if (ENV_ASSIGN.test(w)) {
			i += 1;
			continue;
		}
		if (w === "time" || w === "!") {
			i += 1;
			while (i < words.length && (words[i] === "-p" || words[i] === "--")) i += 1;
			continue;
		}
		if (w === "env") {
			i += 1;
			while (i < words.length) {
				const a = words[i]!;
				if (a === "--") {
					i += 1;
					break;
				}
				if (a === "-u" || a === "--unset" || a === "-C" || a === "--chdir") {
					i += 2;
					continue;
				}
				if (a.startsWith("-") || ENV_ASSIGN.test(a)) {
					i += 1;
					continue;
				}
				break;
			}
			continue;
		}
		if (w === "command") {
			i += 1;
			let lookup = false;
			while (i < words.length && words[i]!.startsWith("-")) {
				if (words[i]!.includes("v") || words[i]!.includes("V")) lookup = true;
				i += 1;
			}
			if (lookup) return null;
			continue;
		}
		if (w === "timeout") {
			i = skipOptions(words, i + 1, TIMEOUT_VALUE_FLAGS);
			if (i >= words.length) return null;
			i += 1; // durata
			continue;
		}
		if (w === "nice") {
			i += 1;
			if (words[i] === "-n" || words[i] === "--adjustment") i += 2;
			else if (i < words.length && /^-\d+$/.test(words[i]!)) i += 1;
			continue;
		}
		if (w === "nohup" || w === "exec") {
			i += 1;
			while (i < words.length && words[i]!.startsWith("-")) {
				if (words[i] === "-a") i += 2;
				else i += 1;
			}
			continue;
		}
		if (w === "stdbuf") {
			i = skipOptions(words, i + 1, { "-i": true, "-o": true, "-e": true });
			continue;
		}
		if (w === "sudo") {
			i = skipOptions(words, i + 1, SUDO_VALUE_FLAGS);
			continue;
		}
		break;
	}
	return i;
}

function normalizeProgram(raw: string): string {
	let text = raw;
	while (text.startsWith("(") || text.startsWith("$(") || text.startsWith("{")) {
		if (text.startsWith("$(")) text = text.slice(2);
		else text = text.slice(1);
	}
	while (text.endsWith(")")) text = text.slice(0, -1);
	const slash = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
	if (slash >= 0) text = text.slice(slash + 1);
	text = text.trim().toLowerCase();
	if (text.endsWith(".exe")) text = text.slice(0, -4);
	return text;
}

function firstNonOption(args: string[], valueFlags: Record<string, true> = {}): string | undefined {
	let i = 0;
	while (i < args.length) {
		const a = args[i]!;
		if (a.startsWith("+")) {
			i += 1;
			continue;
		}
		if (a === "--") return args[i + 1];
		if (!a.startsWith("-") || a === "-") return a;
		if (valueFlags[a] === true && !a.includes("=")) i += 2;
		else i += 1;
	}
	return undefined;
}

function skipRunnerOptions(args: string[]): string[] {
	let i = 0;
	while (i < args.length) {
		const a = args[i]!;
		if (a === "--") {
			i += 1;
			break;
		}
		if (a === "-p" || a === "--package" || a === "-c" || a === "--call") {
			i += 2;
			continue;
		}
		if (a.startsWith("-")) {
			i += 1;
			continue;
		}
		break;
	}
	return args.slice(i);
}

function classifyScriptName(raw: string): HeavyKind | null {
	const name = raw.toLowerCase();
	if (!name) return null;
	// Pubblicazioni: aspettano soprattutto il cloud, non la macchina.
	if (name === "nightly" || name === "release" || name.startsWith("release:") || name.startsWith("publish")) {
		return null;
	}
	// Server e watcher restano accesi: non sono lavori a tempo.
	if (/^(dev|start|serve|preview|watch)([:.-]|$)/.test(name)) return null;
	if (/(^|[:.-])watch$/.test(name)) return null;
	if (/^(verify)([:.-]|$)/.test(name)) {
		if (name.includes("cloud") || name.includes("nightly")) return null;
		return "build";
	}
	if (/^(check|lint|typecheck|type-check|types|format|fmt|eslint|stylelint|tsc|svelte-check|vue-tsc)([:.-]|$)/.test(name)) {
		return "check";
	}
	if (/^(build|compile|bundle|dist)([:.-]|$)/.test(name)) return "build";
	if (/^(test|tests|e2e|spec)([:.-]|$)/.test(name)) return "build";
	return null;
}

function classifyPackageManager(manager: string, args: string[]): HeavyKind | null {
	const rest = args.slice(skipOptions(args, 0, VALUE_FLAGS_NPM));
	if (rest.length === 0) return null;
	const first = rest[0]!;
	if (first === "run" || first === "run-script") {
		const script = rest[1];
		return script ? classifyScriptName(script) : null;
	}
	if (first === "exec" || first === "x" || first === "dlx") {
		const inner = skipRunnerOptions(rest.slice(1));
		if (inner.length === 0) return null;
		return classifyProgram(normalizeProgram(inner[0]!), inner.slice(1));
	}
	if (manager === "npm") {
		if (first === "test" || first === "t") return classifyScriptName("test");
		return null;
	}
	if (manager === "bun") {
		if (first === "test" || first === "build") return "build";
		return classifyScriptName(first);
	}
	return classifyScriptName(first);
}

function classifyProgram(program: string, args: string[]): HeavyKind | null {
	if (!program) return null;
	if (program === "npx" || program === "bunx" || program === "pnpx") {
		const inner = skipRunnerOptions(args);
		if (inner.length === 0) return null;
		return classifyProgram(normalizeProgram(inner[0]!), inner.slice(1));
	}
	if (program === "npm" || program === "pnpm" || program === "yarn" || program === "bun") {
		return classifyPackageManager(program, args);
	}
	switch (program) {
		case "tsc": {
			if (args.includes("-w")) return null;
			return "check";
		}
		case "svelte-check":
		case "vue-tsc":
			return "check";
		case "cargo": {
			const sub = firstNonOption(args, CARGO_VALUE_FLAGS)?.toLowerCase();
			if (!sub) return null;
			// Anche `check` e `clippy` compilano il crate e da soli durano piu' di un minuto.
			if (
				sub === "check" ||
				sub === "clippy" ||
				sub === "test" ||
				sub === "build" ||
				sub === "run" ||
				sub === "nextest" ||
				sub === "bench"
			) {
				return "build";
			}
			return null;
		}
		case "vite":
			return args.includes("build") && !args.includes("preview") ? "build" : null;
		case "next":
			return firstNonOption(args, NEXT_VALUE_FLAGS) === "build" ? "build" : null;
		case "webpack":
		case "webpack-cli":
			if (args.includes("serve") || args.includes("--serve") || args.includes("--watch")) return null;
			return "build";
		case "jest":
		case "vitest":
		case "mocha":
			return "build";
		case "playwright":
			return args.includes("test") ? "build" : null;
		case "pytest":
			return "build";
		case "go": {
			const sub = firstNonOption(args, GO_VALUE_FLAGS)?.toLowerCase();
			return sub === "test" || sub === "build" ? "build" : null;
		}
		case "gradle":
		case "gradlew":
		case "mvn":
		case "mvnw":
			return "build";
		case "dotnet": {
			const sub = firstNonOption(args, DOTNET_VALUE_FLAGS)?.toLowerCase();
			return sub === "build" || sub === "test" ? "build" : null;
		}
		case "msbuild":
		case "xcodebuild":
			return "build";
		case "swift": {
			const sub = firstNonOption(args, SWIFT_VALUE_FLAGS)?.toLowerCase();
			return sub === "build" ? "build" : null;
		}
		case "docker": {
			const index = skipOptions(args, 0, DOCKER_VALUE_FLAGS);
			const sub = args[index]?.toLowerCase();
			if (sub === "build") return "build";
			if (sub === "buildx") {
				const rest = args.slice(index + 1);
				return rest.includes("build") ? "build" : null;
			}
			return null;
		}
		case "make":
			return "build";
		case "tauri": {
			const sub = firstNonOption(args, TAURI_VALUE_FLAGS)?.toLowerCase();
			return sub === "build" ? "build" : null;
		}
		default:
			return null;
	}
}

function classifySegment(words: string[]): HeavyKind | null {
	const start = commandStart(words);
	if (start === null || start >= words.length) return null;
	const program = normalizeProgram(words[start]!);
	const args = words.slice(start + 1);
	// Opzioni che chiudono subito, non chiedono la macchina, o guardano un
	// solo file di test (PERF-023): il comando resta leggero.
	if (
		args.some(
			(a) =>
				a === "--version" ||
				a === "--help" ||
				a === "--file" ||
				a.startsWith("--file=") ||
				a === "--watch" ||
				a === "--watchAll"
		)
	) {
		return null;
	}
	if (program === "macchina_" || program.startsWith("macchina_")) return null;
	return classifyProgram(program, args);
}

function mergeKind(current: HeavyKind | null, next: HeavyKind | null): HeavyKind | null {
	if (!next) return current;
	if (!current) return next;
	return current === "build" || next === "build" ? "build" : "check";
}

/**
 * Classe di attesa di un comando, o `null` se non e' pesante o non si puo'
 * riscrivere con sicurezza (apici o here-doc squilibrati, backslash finale).
 */
export function classifyCommand(command: string): HeavyKind | null {
	if (typeof command !== "string" || command.trim() === "") return null;
	const scanned = scanCommand(command);
	if (!scanned.ok) return null;
	let kind: HeavyKind | null = null;
	for (const segment of scanned.value.segments) {
		kind = mergeKind(kind, classifySegment(segment));
	}
	return kind;
}

/** Vero solo se il comando di shell legge e basta (per il conteggio PERF-025). */
export function isReadOnlyBash(command: string): boolean {
	if (typeof command !== "string" || command.trim() === "") return false;
	const scanned = scanCommand(command);
	if (!scanned.ok) return false;
	const { segments, hasRedirect, hasBackground } = scanned.value;
	if (hasRedirect || hasBackground || segments.length === 0) return false;
	return segments.every((segment) => isReadOnlySegment(segment));
}

const READ_ONLY_PROGRAMS: Record<string, true> = {
	cat: true,
	head: true,
	tail: true,
	ls: true,
	pwd: true,
	cd: true,
	wc: true,
	rg: true,
	grep: true,
	egrep: true,
	fgrep: true,
	find: true,
	fd: true,
	stat: true,
	file: true,
	du: true,
	df: true,
	tree: true,
	which: true,
	type: true,
	basename: true,
	dirname: true,
	realpath: true,
	readlink: true,
	echo: true,
	printf: true,
	date: true,
	uname: true,
	whoami: true,
	hostname: true,
	printenv: true,
	true: true,
	false: true,
	test: true,
	"[": true,
	diff: true,
	cmp: true,
	jq: true,
	nl: true,
	cut: true,
	sort: true,
	uniq: true,
	tr: true,
	bat: true
};

function isReadOnlyGit(args: string[]): boolean {
	let i = 0;
	while (i < args.length && args[i]!.startsWith("-")) {
		const a = args[i]!;
		if (a === "-C" || a === "-c" || a === "--git-dir" || a === "--work-tree" || a === "--namespace") i += 2;
		else i += 1;
	}
	const sub = args[i];
	const rest = args.slice(i + 1);
	switch (sub) {
		case "status":
		case "diff":
		case "log":
		case "show":
		case "describe":
		case "rev-parse":
		case "ls-files":
		case "ls-tree":
		case "blame":
		case "shortlog":
		case "cat-file":
		case "name-rev":
		case "for-each-ref":
		case "rev-list":
		case "grep":
		case "show-ref":
		case "whatchanged":
		case "count-objects":
		case "merge-base":
		case "check-ignore":
			return true;
		case "branch":
			return rest.every((a) => a.startsWith("-"));
		case "tag":
			return rest.length === 0 || rest.every((a) => a === "-l" || a === "--list" || a.startsWith("--sort"));
		case "remote":
			return rest.length === 0 || rest.every((a) => a === "-v" || a === "--verbose" || a === "show");
		case "config":
			return rest.some((a) => a === "--get" || a === "--get-all" || a === "--list" || a === "-l" || a === "--get-regexp");
		case "stash":
			return rest[0] === "list" || rest[0] === "show";
		case "reflog":
			return rest.length === 0 || rest[0] === "show";
		case "worktree":
			return rest[0] === "list";
		default:
			return false;
	}
}

function isReadOnlySegment(words: string[]): boolean {
	const start = commandStart(words);
	if (start === null || start >= words.length) {
		// `command -v foo`: una ricerca, non una scrittura.
		return words.includes("command") && words.some((w) => w === "-v" || w === "-V");
	}
	const program = normalizeProgram(words[start]!);
	const args = words.slice(start + 1);
	if (program === "git") return isReadOnlyGit(args);
	if (program === "find" || program === "fd") {
		return !args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint|fprintf|fls)$/.test(a));
	}
	if (program === "sort") return !args.includes("-o") && !args.some((a) => a.startsWith("--output"));
	if (program === "rg" || program === "grep" || program === "egrep" || program === "fgrep") {
		return !args.includes("--pre") && !args.includes("--pre-glob");
	}
	return READ_ONLY_PROGRAMS[program] === true;
}

// ---------------------------------------------------------------------------
// Wrapper ripristinabile
// ---------------------------------------------------------------------------

function shSingleQuote(text: string): string {
	return `'${text.replace(/'/g, `'\\''`)}'`;
}

function shDoubleQuote(text: string): string {
	return `"${text.replace(/(["\\$`])/g, "\\$1")}"`;
}

function defaultLockDirectory(): string | null {
	if (typeof process === "undefined" || !process.env) return null;
	const platform = process.platform;
	const home = (() => {
		try {
			return homedir();
		} catch {
			return "";
		}
	})();
	return lockDirectory(process.env, platform, home);
}

/** Cartella dei lock: `%LOCALAPPDATA%/omp-studio/locks` o `~/.omp-studio/locks`, con slash in avanti. */
export function lockDirectory(env: PaceEnvironment, platform: string, home: string): string | null {
	if (platform === "win32") {
		const base = env.LOCALAPPDATA || env.USERPROFILE || home;
		if (!base) return null;
		return `${base.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/omp-studio/locks`;
	}
	const base = env.HOME || home;
	if (!base) return null;
	return `${base.replace(/\/+$/, "").replace(/\\/g, "/")}/.omp-studio/locks`;
}

/**
 * Avvolge il comando nel blocco `flock` (PERF-023). Restituisce il comando
 * invariato se non si puo' riscrivere con sicurezza o se manca la cartella.
 */
export function wrapLocked(command: string, options: WrapOptions = {}): string {
	if (typeof command !== "string" || command.trim() === "" || !scanCommand(command).ok) return command;
	if (originalCommand(command) !== command) return command;
	const slots: 1 | 2 = options.slots === 2 ? 2 : 1;
	const waitSeconds =
		typeof options.waitSeconds === "number" && Number.isFinite(options.waitSeconds) && options.waitSeconds > 0
			? Math.round(options.waitSeconds)
			: HEAVY_WAIT_SECONDS.build;
	const dir = options.lockDir !== undefined ? options.lockDir : defaultLockDirectory();
	if (!dir) return command;
	try {
		mkdirSync(dir, { recursive: true });
	} catch {
		return command;
	}
	const locale: "it" | "en" = options.locale === "it" ? "it" : "en";
	const lock1 = `${dir.replace(/\\/g, "/")}/heavy-1.lock`;
	const lock2 = `${dir.replace(/\\/g, "/")}/heavy-2.lock`;
	const waitMessage = shSingleQuote(MESSAGES[locale].wait(waitSeconds));
	const timeoutMessage = shSingleQuote(MESSAGES[locale].timeout);
	const waitLine = `printf '%s\\n' ${waitMessage} >&2`;
	const timeoutLine = `printf '%s\\n' ${timeoutMessage} >&2`;
	const lockTry =
		slots === 2
			? `flock -n 9 2>/dev/null || flock -n 8 2>/dev/null || { ${waitLine}; flock -w ${waitSeconds} 9 2>/dev/null || ${timeoutLine}; }`
			: `flock -n 9 2>/dev/null || { ${waitLine}; flock -w ${waitSeconds} 9 2>/dev/null || ${timeoutLine}; }`;
	const closes = slots === 2 ? "8>&- 9>&-" : "9>&-";
	const fds =
		slots === 2
			? `9>${shDoubleQuote(lock1)} 8>${shDoubleQuote(lock2)}`
			: `9>${shDoubleQuote(lock1)}`;
	return `{ if command -v flock >/dev/null 2>&1; then ${lockTry}; fi; { ${command}\n} ${closes}; } ${fds}`;
}

const HEAD_ONE =
	/^\{ if command -v flock >\/dev\/null 2>&1; then flock -n 9 2>\/dev\/null \|\| \{ printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; flock -w \d+ 9 2>\/dev\/null \|\| printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; \}; fi; \{ /;
const HEAD_TWO =
	/^\{ if command -v flock >\/dev\/null 2>&1; then flock -n 9 2>\/dev\/null \|\| flock -n 8 2>\/dev\/null \|\| \{ printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; flock -w \d+ 9 2>\/dev\/null \|\| printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; \}; fi; \{ /;
const TAIL_ONE = /\n\} 9>&-; \} 9>"(?:[^"\\]|\\.)+"$/;
const TAIL_TWO = /\n\} 8>&- 9>&-; \} 9>"(?:[^"\\]|\\.)+" 8>"(?:[^"\\]|\\.)+"$/;

const LEASE = /^\{ __studio_pace=; while [^\n]+\n([\s\S]+)\n\} 9<&-; fi; \} 9< <\("\$OMP_STUDIO_PACE" --studio-pace-lease [A-Za-z0-9_-]+\)$/;

/**
 * Toglie l'involucro esatto di `wrapLocked`, se presente; altrimenti
 * restituisce il testo com'e'. Usata dall'estensione (per non avvolgere due
 * volte) e dalla chat per mostrare il comando originale.
 */
export function originalCommand(command: string): string {
	if (typeof command !== "string") return command;
	const lease = LEASE.exec(command);
	if (lease) return lease[1]!;
	const headTwo = HEAD_TWO.exec(command);
	if (headTwo) {
		const tail = TAIL_TWO.exec(command);
		if (tail && command.length > headTwo[0].length + tail[0].length) {
			return command.slice(headTwo[0].length, command.length - tail[0].length);
		}
		return command;
	}
	const headOne = HEAD_ONE.exec(command);
	if (headOne) {
		const tail = TAIL_ONE.exec(command);
		if (tail && command.length > headOne[0].length + tail[0].length) {
			return command.slice(headOne[0].length, command.length - tail[0].length);
		}
	}
	return command;
}

// ---------------------------------------------------------------------------
// Decisione sul comando `bash`
// ---------------------------------------------------------------------------

export function parseHeavyMode(raw: string | undefined): HeavyMode {
	const value = (raw ?? "").trim().toLowerCase();
	if (value === "one" || value === "two" || value === "off") return value;
	return "auto";
}

export function slotsFor(mode: HeavyMode, memoryBytes: number): 0 | 1 | 2 {
	if (mode === "off") return 0;
	if (mode === "one") return 1;
	if (mode === "two") return 2;
	return memoryBytes < RAM_TWO_SLOTS_BYTES ? 1 : 2;
}

/** Nuovo `timeout` della chiamata: + attesa, tetto 3600, 0 resta 0, assente = 300. */
export function adjustedTimeout(timeout: unknown, waitSeconds: number): unknown {
	if (timeout === 0) return 0;
	let base: number;
	if (timeout === undefined || timeout === null) base = DEFAULT_TIMEOUT_SECONDS;
	else if (typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0) base = timeout;
	else return timeout;
	return Math.min(MAX_TIMEOUT_SECONDS, Math.round(base + waitSeconds));
}

function localeFrom(env: PaceEnvironment): "it" | "en" {
	const fromEnv = (env.OMP_STUDIO_LOCALE || "").toLowerCase();
	if (fromEnv.startsWith("it")) return "it";
	if (fromEnv) return "en";
	const host = globalThis as { document?: { documentElement?: { lang?: string } } };
	const fromDocument = (host.document?.documentElement?.lang || "").toLowerCase();
	return fromDocument.startsWith("it") ? "it" : "en";
}

/**
 * Riscrive una chiamata `bash` se e solo se e' pesante, sicura, non gia'
 * avvolta e il limite e' attivo. Non modifica mai il resto della chiamata,
 * salvo `timeout` e `command`. Restituisce `undefined` se non cambia nulla.
 */
export function prepareBashCall(
	input: BashInput | undefined,
	env: PaceEnvironment = typeof process !== "undefined" ? process.env : {},
	deps: PaceDeps = {}
): BashInput | undefined {
	if (!input || typeof input.command !== "string") return undefined;
	// Servizi e PTY sono processi lunghi o interattivi: mai bloccati da un lock.
	if (typeof input.name === "string" && input.name.trim() !== "") return undefined;
	if (input.pty === true) return undefined;
	const command = input.command;
	const kind = classifyCommand(command);
	if (!kind) return undefined;
	// Il modello rilegge il comando avvolto e puo' ricopiarlo dentro uno piu'
	// lungo: un secondo blocco aspetterebbe il primo, cioe' se stesso.
	if (command.includes("flock -n 9 ") || command.includes("--studio-pace-lease ")) return undefined;
	const waitSeconds = HEAVY_WAIT_SECONDS[kind];
	if (env.OMP_STUDIO_PACE) {
		// Anche con limite disattivato: la decisione corrente spetta a Studio.
		const data = Buffer.from(JSON.stringify([deps.toolCallId ?? "", command.slice(0, 512), waitSeconds])).toString("base64url");
		const locale = localeFrom(env);
		const cancelled = locale === "it" ? "Comando annullato prima dell’avvio." : "Command cancelled before starting.";
		const timeout = shSingleQuote(MESSAGES[locale].timeout);
		const wrapped = `{ __studio_pace=; while IFS= read -r __studio_pace <&9 && [ -z "$__studio_pace" ]; do :; done; ` +
			`if [ "$__studio_pace" = cancelled ]; then unset __studio_pace; printf '%s\\n' ${shSingleQuote(cancelled)} >&2; (exit 130); ` +
			`else if [ "$__studio_pace" = timeout ]; then printf '%s\\n' ${timeout} >&2; fi; unset __studio_pace; {\n` +
			`${command}\n} 9<&-; fi; } 9< <("$OMP_STUDIO_PACE" --studio-pace-lease ${data})`;
		return { ...input, command: wrapped, timeout: adjustedTimeout(input.timeout, waitSeconds) };
	}
	const mode = parseHeavyMode(env.OMP_STUDIO_HEAVY);
	const memory = deps.memoryBytes ?? (typeof totalmem === "function" ? totalmem() : RAM_TWO_SLOTS_BYTES);
	const slots = slotsFor(mode, memory);
	if (slots === 0) return undefined;
	let platform = deps.platform;
	let home = deps.home;
	if (platform === undefined) {
		platform = typeof process !== "undefined" ? process.platform : "linux";
	}
	if (home === undefined) {
		try {
			home = homedir();
		} catch {
			home = "";
		}
	}
	const lockDir = deps.lockDir !== undefined ? deps.lockDir : lockDirectory(env, platform, home);
	if (!lockDir) return undefined;
	const wrapped = wrapLocked(command, { slots, waitSeconds, lockDir, locale: localeFrom(env) });
	if (wrapped === command) return undefined;
	const revised: BashInput = { ...input, command: wrapped };
	const nextTimeout = adjustedTimeout(input.timeout, waitSeconds);
	if (nextTimeout !== input.timeout) revised.timeout = nextTimeout;
	return revised;
}

// ---------------------------------------------------------------------------
// PERF-025: promemoria al terzo passo di sola lettura
// ---------------------------------------------------------------------------

export interface PaceCall {
	toolName: string;
	args?: Record<string, unknown>;
}

export interface PaceCounter {
	noteStep(calls: PaceCall[]): void;
	/** Vero una sola volta per turno, quando il promemoria va consegnato. */
	takeReminder(): boolean;
	resetTurn(): void;
	snapshot(): { streak: number; reminded: boolean; pending: boolean };
}

export function isReadOnlyToolCall(toolName: string, args?: Record<string, unknown>): boolean {
	const name = (toolName || "").toLowerCase().trim();
	if (name === "read" || name === "grep" || name === "glob" || name === "lsp") return true;
	if (name === "bash") {
		const command =
			typeof args?.command === "string"
				? args.command
				: typeof args?.cmd === "string"
					? args.cmd
					: "";
		return isReadOnlyBash(command);
	}
	return false;
}

export function createPaceCounter(): PaceCounter {
	let streak = 0;
	let reminded = false;
	let pending = false;
	return {
		noteStep(calls: PaceCall[]): void {
			if (calls.length === 1 && isReadOnlyToolCall(calls[0]!.toolName, calls[0]!.args)) {
				streak += 1;
				if (streak >= 3 && !reminded) pending = true;
			} else {
				streak = 0;
				pending = false;
			}
		},
		takeReminder(): boolean {
			const fire = pending && !reminded;
			pending = false;
			if (fire) reminded = true;
			return fire;
		},
		resetTurn(): void {
			streak = 0;
			reminded = false;
			pending = false;
		},
		snapshot() {
			return { streak, reminded, pending };
		}
	};
}

export default function studioPaceExtension(pi: ExtensionApi): void {
	if (typeof pi.on !== "function") return;
	const counter = createPaceCounter();
	pi.on("before_agent_start", (event) => {
		if (event?.reason !== "revive") counter.resetTurn();
	});
	pi.on("assistant_message", (event) => {
		const content = event?.message?.content;
		if (!Array.isArray(content)) return;
		const calls: PaceCall[] = [];
		for (const block of content) {
			if (block && block.type === "toolCall") {
				// I blocchi `toolCall` dei messaggi pi-ai portano `name` e
				// `arguments`; i blocchi presenter usano `toolName` e `args`.
				calls.push({
					toolName: String(block.name ?? block.toolName ?? ""),
					args: block.arguments ?? block.args
				});
			}
		}
		counter.noteStep(calls);
	});
	pi.on("tool_call", (event) => {
		const result: ToolCallResponse = {};
		if (event.toolName === "bash" && event.input) {
			const host = globalThis as { process?: { env?: PaceEnvironment } };
			const revised = prepareBashCall(event.input as BashInput, host.process?.env ?? {}, { toolCallId: event.toolCallId });
			if (revised) result.input = revised;
		}
		if (!event.parentToolCallId && counter.takeReminder()) {
			result.additionalContext = BATCH_REMINDER;
		}
		return Object.keys(result).length > 0 ? result : undefined;
	});
}
