// Archivio delle versioni di Studio Design (SD-004, SD-015).
//
// Un solo meccanismo, due posizioni scelte per progetto:
// - C, «studio» (predefinita): repository nudo di Studio fuori dal progetto,
//   in ~/.omp-studio/design/<progetto>/versions.git (Windows: %LOCALAPPDATA%).
//   La cartella del progetto non viene toccata.
// - A, «project»: il repository Git del progetto. In piu', l'ultima versione di
//   ogni design si scrive in una cartella del progetto scelta dall'utente.
//
// In entrambe le versioni sono commit su `refs/studio/design/<id>`: non e' un
// ramo (Studio mostra come schede solo refs/heads), non entra nella storia
// leggibile e non tocca ne' la cartella di lavoro ne' l'indice. I commit si
// scrivono con `git fast-import`, che non esegue hook e lavora solo sugli
// oggetti. Il riferimento sta nel repository comune: Principale e corsie
// vedono le stesse versioni.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
	ATTRIBUTES,
	COMMENTS,
	GITATTRIBUTES,
	PAGES_DIR,
	README,
	README_MARKER,
	TOKENS,
	changeLabel,
	designFiles,
	isDesignPath,
	parseDesign,
	readmeFor
} from "../../src/lib/design/folder.ts";
import type { PaperDocument } from "../../src/lib/design/core.ts";

export type StorageMode = "studio" | "project";

export interface StorageConfig {
	mode: StorageMode;
	/** Solo per "project": cartella relativa alla radice del progetto dove va l'ultima versione. */
	folder?: string;
}

export interface VersionOrigin {
	/** Prima riga del messaggio: cosa e' cambiato, nei termini dello strumento. */
	summary: string;
	sessionId?: string;
	toolCallId?: string;
	tool?: string;
}

export interface DesignVersion {
	hash: string;
	short: string;
	subject: string;
	date: string;
	sessionId: string | null;
	toolCallId: string | null;
}

export class StoreError extends Error {}

const REF_PREFIX = "refs/studio/design/";
const DESIGN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const IDENTITY = "OMP Studio <studio-design@omp.local>";
/** Mai un prompt, nessun lock opzionale sulle letture: dietro lo strumento non c'e' un terminale. */
const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };

function runGit(gitDir: string | null, cwd: string, args: string[], input?: string | Buffer): Buffer {
	try {
		return execFileSync("git", [...(gitDir ? [`--git-dir=${gitDir}`] : []), "-c", "core.quotepath=false", ...args], {
			cwd,
			env: { ...process.env, ...GIT_ENV },
			input,
			maxBuffer: 256 << 20,
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true
		});
	} catch (error) {
		const stderr = (error as { stderr?: Buffer }).stderr?.toString("utf8").trim();
		throw new StoreError(stderr || (error as Error).message);
	}
}

function writeAtomic(path: string, content: string): void {
	const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
	writeFileSync(tmp, content, "utf8");
	try {
		renameSync(tmp, path);
	} catch {
		try {
			unlinkSync(path);
		} catch {}
		renameSync(tmp, path);
	}
}

function readText(path: string): string | undefined {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return undefined;
	}
}

/** Radice delle cartelle di Studio (stessa convenzione dello scambio delle anteprime). */
function studioHome(env: NodeJS.ProcessEnv): string {
	if (process.platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, "omp-studio");
	if (env.HOME) return join(env.HOME, ".omp-studio");
	throw new StoreError("Cannot find Studio's data folder (HOME is not set).");
}

interface ProjectGit {
	/** Cartella di lavoro corrente (Principale o corsia). */
	worktree: string;
	/** Repository comune: i riferimenti sono condivisi fra le corsie. */
	commonDir: string;
	/** Cartella della copia principale, uguale per tutte le corsie. */
	mainRoot: string;
}

function projectGit(cwd: string): ProjectGit | null {
	try {
		const out = runGit(null, cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]).toString("utf8").trim().split("\n");
		const worktree = resolve(out[0]!.trim());
		const commonDir = resolve(out[1]!.trim());
		return { worktree, commonDir, mainRoot: dirname(commonDir) };
	} catch {
		return null;
	}
}

/**
 * Chiave del progetto per l'archivio di Studio: dipende solo dalla cartella
 * principale del repository, cosi' Studio (src-tauri/src/design.rs) la
 * ricalcola uguale per la superficie e per la sincronizzazione tra macchine.
 * Stessa formula: SHA-256 del percorso con barre in avanti e minuscolo.
 */
function projectKey(cwd: string, git: ProjectGit | null): string {
	const root = git?.mainRoot ?? realpathSync(resolve(cwd));
	const normalized = root.replace(/\\/g, "/").replace(/^\/\/\?\//, "").replace(/\/+$/, "").toLowerCase();
	return `p-${createHash("sha256").update(normalized).digest("hex").slice(0, 16)}`;
}

/** Cartella di Studio per questo progetto: configurazione, archivio C e render degli snapshot. */
export function studioProjectDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
	return join(studioHome(env), "design", projectKey(cwd, projectGit(cwd)));
}

export function readStorageConfig(cwd: string, env: NodeJS.ProcessEnv = process.env): StorageConfig {
	const text = readText(join(studioProjectDir(cwd, env), "config.json"));
	if (!text) return { mode: "studio" };
	try {
		const raw = JSON.parse(text) as Partial<StorageConfig>;
		if (raw.mode === "project" && typeof raw.folder === "string" && raw.folder.trim()) return { mode: "project", folder: raw.folder };
	} catch {
		// Configurazione illeggibile: si torna alla predefinita, che non tocca il progetto.
	}
	return { mode: "studio" };
}

/** Scelta per progetto (SD-015). Per "project" la cartella deve stare dentro il progetto e il progetto deve avere Git. */
export function writeStorageConfig(cwd: string, config: StorageConfig, env: NodeJS.ProcessEnv = process.env): void {
	if (config.mode === "project") {
		const git = projectGit(cwd);
		if (!git) throw new StoreError("Saving versions in the project needs a Git repository.");
		checkFolder(git.worktree, config.folder);
	}
	const dir = studioProjectDir(cwd, env);
	mkdirSync(dir, { recursive: true });
	writeAtomic(join(dir, "config.json"), JSON.stringify(config.mode === "project" ? config : { mode: "studio" }, null, 2) + "\n");
}

function checkFolder(worktree: string, folder: string | undefined): string {
	const rel = (folder ?? "").trim();
	const abs = resolve(worktree, rel);
	const inside = relative(worktree, abs);
	if (!rel || isAbsolute(rel) || !inside || inside.startsWith("..") || /^\.git([\\/]|$)/.test(inside)) {
		throw new StoreError(`"${folder}" isn't a folder inside the project.`);
	}
	return abs;
}

export interface DesignStore {
	readonly mode: StorageMode;
	/** Cartella di Studio per il progetto (render degli snapshot, configurazione). */
	readonly studioDir: string;
	/** Solo "project": cartella con l'ultima versione dei design. */
	readonly latestDir: string | null;
	list(): string[];
	exists(id: string): boolean;
	/** Ultima versione, o quella a `rev` (hash) letta dalla storia, non dalla cartella. */
	read(id: string, rev?: string): PaperDocument;
	/** Salva una versione; null se il design e' identico all'ultima. */
	save(id: string, doc: PaperDocument, origin: VersionOrigin): string | null;
	history(id: string, limit?: number, skip?: number): DesignVersion[];
	renderDir(id: string): string;
}

function checkId(id: string): string {
	if (!DESIGN_ID.test(id)) throw new StoreError(`Invalid fileId "${id}". Use letters, digits, "-" and "_" (create_file returns one).`);
	return id;
}

/** Scrive l'ultima versione nella cartella scelta: solo i file cambiati, via le pagine tolte. */
function writeLatest(dir: string, doc: PaperDocument): void {
	mkdirSync(join(dir, PAGES_DIR), { recursive: true });
	const files = designFiles(doc);
	const readme = readText(join(dir, README));
	if (readme === undefined || readme.includes(README_MARKER)) files.set(README, readmeFor(doc));
	if (readText(join(dir, GITATTRIBUTES)) === undefined) files.set(GITATTRIBUTES, ATTRIBUTES);
	for (const [rel, content] of files) {
		const path = join(dir, ...rel.split("/"));
		if (readText(path) !== content) writeAtomic(path, content);
	}
	for (const name of readdirSync(join(dir, PAGES_DIR))) {
		if (name.endsWith(".json") && !files.has(`${PAGES_DIR}/${name}`)) rmSync(join(dir, PAGES_DIR, name), { force: true });
	}
	for (const rel of [TOKENS, COMMENTS]) if (!files.has(rel)) rmSync(join(dir, rel), { force: true });
}

/** Lunghezza in byte UTF-8, come la chiede `data <n>` di fast-import. */
const bytes = (text: string) => Buffer.byteLength(text, "utf8");

export function openStore(cwd: string, env: NodeJS.ProcessEnv = process.env): DesignStore {
	const git = projectGit(cwd);
	const studioDir = join(studioHome(env), "design", projectKey(cwd, git));
	mkdirSync(studioDir, { recursive: true });
	const config = readStorageConfig(cwd, env);
	let gitDir: string;
	let latestDir: string | null = null;
	if (config.mode === "project") {
		if (!git) throw new StoreError("This project is set to keep design versions in its Git repository, but it has none.");
		gitDir = git.commonDir;
		latestDir = checkFolder(git.worktree, config.folder);
	} else {
		gitDir = join(studioDir, "versions.git");
		if (!existsSync(join(gitDir, "HEAD"))) {
			mkdirSync(gitDir, { recursive: true });
			runGit(null, studioDir, ["init", "--bare", "-q", gitDir]);
		}
	}
	const at = (...args: string[]) => runGit(gitDir, studioDir, args);
	const ref = (id: string) => `${REF_PREFIX}${checkId(id)}`;
	const tip = (id: string): string | null => {
		const name = ref(id);
		try {
			return at("rev-parse", "--verify", "-q", `${name}^{commit}`).toString("utf8").trim() || null;
		} catch {
			return null;
		}
	};

	function readAt(rev: string): PaperDocument {
		const paths = at("ls-tree", "-r", "-z", "--name-only", rev).toString("utf8").split("\0").filter(isDesignPath);
		// Un solo processo per tutti i file: `cat-file --batch` con `<rev>:<percorso>`.
		const data = runGit(gitDir, studioDir, ["cat-file", "--batch"], paths.map((p) => `${rev}:${p}`).join("\n") + "\n");
		const texts = new Map<string, string>();
		let pos = 0;
		for (const path of paths) {
			const eol = data.indexOf(0x0a, pos);
			const header = data.subarray(pos, eol).toString("utf8");
			pos = eol + 1;
			const size = Number(/ (\d+)$/.exec(header)?.[1] ?? -1);
			if (size < 0) continue;
			texts.set(path, data.subarray(pos, pos + size).toString("utf8"));
			pos += size + 1;
		}
		return parseDesign((path) => texts.get(path));
	}

	return {
		mode: config.mode,
		studioDir,
		latestDir,
		list() {
			return at("for-each-ref", "--format=%(refname)", REF_PREFIX)
				.toString("utf8")
				.split("\n")
				.map((line) => line.trim().slice(REF_PREFIX.length))
				.filter((id) => DESIGN_ID.test(id))
				.sort();
		},
		exists(id) {
			return tip(id) !== null;
		},
		read(id, rev) {
			const head = tip(id);
			if (!head) throw new StoreError(`File not found: "${id}".`);
			if (rev === undefined) return readAt(head);
			if (!/^[0-9a-f]{4,64}$/i.test(rev)) throw new StoreError(`"${rev}" isn't a version hash.`);
			// Solo versioni di questo design: un hash di un altro riferimento non si apre da qui.
			const full = at("rev-parse", "--verify", "-q", `${rev}^{commit}`).toString("utf8").trim();
			try {
				at("merge-base", "--is-ancestor", full, head);
			} catch {
				throw new StoreError(`Version ${rev} isn't in the history of "${id}".`);
			}
			return readAt(full);
		},
		save(id, doc, origin) {
			const parent = tip(id);
			const files = designFiles(doc);
			const before = parent ? designFiles(readAt(parent)) : new Map<string, string>();
			const changed = [...new Set([...files.keys(), ...before.keys()])].filter((path) => files.get(path) !== before.get(path));
			if (parent && !changed.length) return null;
			const labels = [...new Set(changed.map((path) => changeLabel(path, doc)))];
			const trailers = [
				origin.tool && `Studio-Tool: ${origin.tool}`,
				origin.sessionId && `Studio-Session: ${origin.sessionId}`,
				origin.toolCallId && `Studio-Tool-Call: ${origin.toolCallId}`
			].filter(Boolean);
			const message = [origin.summary, "", `Changed: ${labels.join(", ")}`, "", ...trailers, ""].join("\n");
			const now = Math.floor(Date.now() / 1000);
			let stream = `commit ${ref(id)}\ncommitter ${IDENTITY} ${now} +0000\ndata ${bytes(message)}\n${message}\n`;
			if (parent) stream += `from ${parent}\n`;
			stream += "deleteall\n";
			for (const [path, text] of files) stream += `M 100644 inline ${path}\ndata ${bytes(text)}\n${text}\n`;
			stream += "done\n";
			// fast-import rifiuta un aggiornamento che non discende dal riferimento attuale:
			// se un'altra corsia ha salvato nel frattempo, l'errore arriva all'agente.
			runGit(gitDir, studioDir, ["fast-import", "--quiet", "--done", "--date-format=raw"], stream);
			const hash = tip(id)!;
			if (latestDir) writeLatest(join(latestDir, id), doc);
			return hash;
		},
		history(id, limit = 20, skip = 0) {
			if (!tip(id)) return [];
			const format = "%H%x1f%h%x1f%s%x1f%cI%x1f%(trailers:key=Studio-Session,valueonly,separator=)%x1f%(trailers:key=Studio-Tool-Call,valueonly,separator=)%x1e";
			return at("log", `--max-count=${limit}`, `--skip=${skip}`, `--format=${format}`, ref(id))
				.toString("utf8")
				.split("\x1e")
				.map((row) => row.trim())
				.filter(Boolean)
				.map((row) => {
					const [hash, short, subject, date, sessionId, toolCallId] = row.split("\x1f");
					return { hash: hash!, short: short!, subject: subject!, date: date!, sessionId: sessionId?.trim() || null, toolCallId: toolCallId?.trim() || null };
				});
		},
		renderDir(id) {
			return join(studioDir, "render", checkId(id));
		}
	};
}
