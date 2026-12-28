// HTML passato agli strumenti per testo o per file (SD-036): con `htmlPath`
// l'agente corregge un file con piccole modifiche invece di rimandarlo tutto.
// Il file viene letto solo da dove l'agente lavora: progetto, cartella della
// sessione (local://), cartella temporanea e i render del design, seguendo i
// link simbolici, mai dalle directory Git (li' ci sono i remoti con le loro
// credenziali).
//
// Al contrario, l'HTML di una tavola grande si consegna come file in quella
// cartella: rimetterlo nel contesto costerebbe decine di migliaia di token.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { mainSession, type TurnSession } from "./turn.ts";
import { projectRoots, writeAtomic } from "./store.ts";
import { noteDesignWork } from "./browser.ts";

const MAX_HTML_BYTES = 8 << 20;
/** Le copie consegnate a sessioni finite da tempo si tolgono alla consegna successiva. */
const SOURCE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SOURCE_PREFIX = "source-";
/** La pagina disegnata, con gli stili comuni: si guarda, non si ripubblica. */
const RENDERED_PREFIX = "rendered-";

/** Scrive l'HTML per una sessione in un file dal nome stabile e ne da' il percorso. */
export function writeSource(dir: string, session: string, name: string, html: string, rendered = false): string {
	mkdirSync(dir, { recursive: true });
	for (const file of readdirSync(dir)) {
		if (!file.startsWith(SOURCE_PREFIX) && !file.startsWith(RENDERED_PREFIX)) continue;
		try {
			if (Date.now() - statSync(join(dir, file)).mtimeMs > SOURCE_AGE_MS) rmSync(join(dir, file), { force: true });
		} catch {
			// Tolto intanto da un altro processo.
		}
	}
	const path = join(dir, `${rendered ? RENDERED_PREFIX : SOURCE_PREFIX}${createHash("sha1").update(session).digest("hex").slice(0, 8)}-${name.replace(/[^A-Za-z0-9_-]/g, "_")}.html`);
	writeAtomic(path, html);
	return path;
}

/** Cartella degli artefatti di una sessione omp: li' vive `local://`. */
function artifactsDir(session: TurnSession | undefined): string | undefined {
	return session?.getArtifactsDir?.() || session?.getSessionFile?.()?.replace(/\.jsonl$/, "") || undefined;
}

function realOrNull(path: string): string | null {
	try {
		return realpathSync(path);
	} catch {
		return null;
	}
}

function readAllowed(cwd: string, session: TurnSession | undefined, renders: string, path: string): string {
	// I subagenti condividono il `local://` della chat principale.
	const main = artifactsDir(mainSession());
	const own = artifactsDir(session);
	let target: string;
	if (path.startsWith("local://")) {
		const base = main ?? own;
		if (!base) throw new Error("htmlPath: this session has no local:// folder. Pass a file path.");
		target = join(base, "local", path.slice("local://".length));
	} else target = isAbsolute(path) ? path : resolve(cwd, path);
	const real = realOrNull(target);
	const found = real ? statSync(real) : null;
	if (!real || !found?.isFile()) throw new Error(`htmlPath: there is no file at ${target}`);
	const { root, mainRoot, gitDir } = projectRoots(cwd);
	const within = (dir: string | null | undefined) => {
		const base = dir && realOrNull(dir);
		if (!base) return false;
		const rel = relative(base, real);
		return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
	};
	if (within(gitDir) || real.split(sep).some((part) => part.toLowerCase() === ".git")) throw new Error(`htmlPath: ${path} is inside a Git directory.`);
	const roots = [root, mainRoot, own, main, renders, tmpdir(), process.platform === "win32" ? undefined : "/tmp"];
	if (!roots.some(within)) throw new Error(`htmlPath: ${path} is outside the project, the session folder, the temp folder and the design renders.`);
	if (basename(real).startsWith(RENDERED_PREFIX) && within(renders)) {
		throw new Error(`htmlPath: ${path} is the rendered page, with the shared styles already in it: publishing it would duplicate them. Edit the file get_tree_summary returns as htmlPath.`);
	}
	if (found.size > MAX_HTML_BYTES) throw new Error(`htmlPath: ${path} is larger than ${MAX_HTML_BYTES >> 20} MB.`);
	noteDesignWork(within(root) || within(mainRoot) ? undefined : dirname(real));
	return readFileSync(real, "utf8");
}

/** `html` oppure il contenuto di `htmlPath`; errore se mancano entrambi o ci sono entrambi. */
export function htmlFrom(cwd: string, session: TurnSession | undefined, renders: string, input: { html?: unknown; htmlPath?: unknown }, what: string): string {
	const path = String(input.htmlPath ?? "").trim();
	if (path && input.html !== undefined && input.html !== "") throw new Error(`${what}: pass html or htmlPath, not both.`);
	const html = path ? readAllowed(cwd, session, renders, path) : String(input.html ?? "");
	if (!html.trim()) throw new Error(`${what} has no html.`);
	return html;
}
