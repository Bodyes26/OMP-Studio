// Le tavole si provano in Studio Design, non nel browser dell'agente (SD-041).
//
// Si ferma solo cio' che riguarda una tavola: un file aperto nel browser dalla
// cartella dei render, da dove l'agente ha pubblicato con `htmlPath`, o dalla
// cartella temporanea quando la sessione sta lavorando a un design. L'app vera
// (http), i siti e i file HTML del progetto restano liberi.
import { tmpdir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Cartelle fuori dal progetto da cui questa sessione ha pubblicato una tavola. */
const boardDirs = new Set<string>();
let designing = false;

/** La sessione lavora a un design; `dir` e' la cartella di un `htmlPath`. */
export function noteDesignWork(dir?: string): void {
	designing = true;
	if (dir) boardDirs.add(dir);
}

const within = (dir: string, path: string) => {
	const rel = relative(dir, path);
	return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/** /tmp e /var su macOS sono link a /private: si confrontano senza prefisso. */
const plain = (path: string) => resolve(path).replace(/^\/private(?=\/(tmp|var)\/)/, "");

const OPENS: Record<string, RegExp> = {
	eval: /\bbrowser\s*\.\s*open\b|\.\s*goto\s*\(|\b(playwright|puppeteer)\b/,
	bash: /\b(playwright|puppeteer|chrome|chromium|webkit|firefox|safari|xdg-open)\b|(^|[;&|]\s*)open\s/im
};

function filesIn(tool: string, code: string): string[] {
	const found = [...code.matchAll(/file:\/\/[^\s"'`)]*/g)].map(([url]) => {
		try {
			return fileURLToPath(url);
		} catch {
			return "";
		}
	});
	if (tool === "bash") found.push(...[...code.matchAll(/(?:^|[\s"'=])(\/[^\s"'`;|&]+\.html?)\b/g)].map((match) => match[1]!));
	return found.filter((path) => /\.html?$/i.test(path) || path.includes("${") || path.includes("{"));
}

export interface BrowserCall {
	toolName?: unknown;
	input?: unknown;
}

/** Il motivo del blocco, o undefined se la chiamata non riguarda una tavola. */
export function boardInBrowser(event: BrowserCall, studioDir: () => string): { block: true; reason: string } | undefined {
	const tool = String(event.toolName ?? "");
	const input = (event.input ?? {}) as { code?: unknown; command?: unknown };
	const code = String((tool === "eval" ? input.code : input.command) ?? "");
	if (!designing || !OPENS[tool]?.test(code)) return undefined;
	const files = filesIn(tool, code).map(plain);
	if (!files.length) return undefined;
	const roots = [studioDir(), ...boardDirs, tmpdir(), "/tmp"].map(plain);
	const board = files.find((path) => roots.some((root) => within(root, path)));
	if (!board) return undefined;
	return {
		block: true,
		reason: `${board} is a design board: work on it in Studio Design, where the user follows you, instead of your own browser. Publish it with publish_boards, then use try_board to click, type, press keys, scroll, drag, measure and take images, also halfway through an animation. Nothing was opened.`
	};
}
