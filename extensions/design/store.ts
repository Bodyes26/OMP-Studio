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
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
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
	isStudioPath,
	parseDesign,
	readmeFor
} from "../../src/lib/design/folder.ts";
import type { PaperDocument } from "../../src/lib/design/core.ts";
import { BOARDS_FILE } from "../../src/lib/design/boards.ts";
import { SPEC_FILE } from "../../src/lib/design/spec.ts";
import { SHARED_FILE } from "../../src/lib/design/shared.ts";
import { parseEvent, promptLine, type DesignEvent, type DesignSave } from "../../src/lib/design/rounds.ts";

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
	/** Messaggio dell'utente a cui il salvataggio risponde (SD-017). */
	turn?: string;
	/** Chat principale di quel messaggio: per un subagente non e' `sessionId`. */
	turnSession?: string;
	prompt?: string;
	/** Titolo breve della versione. */
	title?: string;
	dropped?: string;
	event?: DesignEvent;
	/** Salvataggio di un subagente: il suo titolo cede a quello del principale. */
	sub?: boolean;
	/** Vero se il titolo va registrato anche a contenuto identico; chiesto solo in quel caso. */
	retitle?: () => boolean;
}

export type DesignVersion = DesignSave & { sub: boolean };

/** L'archivio risolto sotto il lock: quello in cui si sta per salvare (SD-015). */
export interface LockedArchive {
	/** Ultimo salvataggio del design, null se non esiste. */
	head: string | null;
	state(rev: string): DesignState;
	history(limit: number): DesignVersion[];
}

export interface Change<T> {
	state: DesignState;
	origin: VersionOrigin;
	result: T;
	/** Dopo un salvataggio, ancora sotto il lock. */
	committed?: (hash: string) => void;
}

/** Design e dati di Studio (`studio/*.json`) allo stesso salvataggio. */
export interface DesignState {
	doc: PaperDocument;
	studio: Map<string, string>;
}

/** Tavola affidata a un agente a parte (SD-021): chi non ha il lasciapassare non la riscrive. */
export interface DesignClaim {
	designId: string;
	boardId: string;
	token: string;
	expires: number;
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

export function writeAtomic(path: string, content: string): void {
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

export function readText(path: string): string | undefined {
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
		// Un sottomodulo o un repo con git-dir separato ha `dirname(commonDir)`
		// condiviso fra fratelli: il primo `worktree list` e' la sua radice
		// principale (la stessa per tutte le corsie) e per un repo ordinario
		// coincide con `dirname(commonDir)`, quindi la sua chiave non cambia.
		// Il repo ordinario non passa da `worktree list`: un percorso scritto in
		// altro modo darebbe un'altra chiave e nasconderebbe i design salvati.
		let mainRoot = dirname(commonDir);
		if (basename(commonDir) !== ".git") {
			try {
				const first = runGit(null, cwd, ["worktree", "list", "--porcelain"]).toString("utf8").split("\n").find((line) => line.startsWith("worktree "));
				if (first) mainRoot = resolve(first.slice("worktree ".length).trim());
			} catch {
				// Git senza `worktree list`: resta la cartella comune.
			}
		}
		return { worktree, commonDir, mainRoot };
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

/** Cartella di lavoro (corsia o Principale), copia principale e directory Git comune del progetto. */
export function projectRoots(cwd: string): { root: string; mainRoot: string; gitDir: string | null } {
	const git = projectGit(cwd);
	return { root: git?.worktree ?? resolve(cwd), mainRoot: git?.mainRoot ?? resolve(cwd), gitDir: git?.commonDir ?? null };
}

/** Cartella di Studio per questo progetto: configurazione, archivio C e render degli snapshot. */
export function studioProjectDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
	return join(studioHome(env), "design", projectKey(cwd, projectGit(cwd)));
}

export function readStorageConfig(cwd: string, env: NodeJS.ProcessEnv = process.env): StorageConfig {
	return configIn(studioProjectDir(cwd, env));
}

/** Come `readStorageConfig` per chi ha gia' la cartella: niente altri processi Git. */
function configIn(studioDir: string): StorageConfig {
	const text = readText(join(studioDir, "config.json"));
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
	let next: StorageConfig = { mode: "studio" };
	if (config.mode === "project") {
		const git = projectGit(cwd);
		if (!git) throw new StoreError("Saving versions in the project needs a Git repository.");
		next = { mode: "project", folder: checkedFolder(git.worktree, config.folder).rel };
	}
	const dir = studioProjectDir(cwd, env);
	mkdirSync(dir, { recursive: true });
	const release = acquireStoreLock(dir);
	try {
		writeAtomic(join(dir, "config.json"), JSON.stringify(next, null, 2) + "\n");
	} finally {
		release();
	}
}

const LOCK_STALE_MS = 60_000;
const LOCK_WAIT_MS = 15_000;
const lockSleeper = new Int32Array(new SharedArrayBuffer(4));

/**
 * Lock fra processi nella cartella di Studio (stessa cartella di
 * `StorageLock` in design.rs): un salvataggio dell'estensione e un cambio di
 * archivio non si intrecciano. La directory creata con `mkdir` e' atomica; una
 * rimasta oltre un minuto e' di un processo caduto e si puo' togliere.
 */
function acquireStoreLock(dir: string): () => void {
	const path = join(dir, "store.lock");
	const deadline = Date.now() + LOCK_WAIT_MS;
	for (;;) {
		try {
			mkdirSync(path);
			return () => {
				try {
					rmdirSync(path);
				} catch {}
			};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			try {
				if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) {
					rmSync(path, { recursive: true, force: true });
					continue;
				}
			} catch {}
			if (Date.now() >= deadline) throw new StoreError("The design archive is busy. Try again in a moment.");
			Atomics.wait(lockSleeper, 0, 0, 25);
		}
	}
}

// ---- turni ancora al lavoro (SD-031) ----------------------------------------
//
// `working.json`, accanto a `claims.json`: stato di esecuzione, fuori dal
// progetto e dalla storia delle versioni. La prova di vita e' la scadenza,
// rinnovata finche' il processo vive: un processo caduto smette di rinnovare,
// senza confronti di pid che cambiano fra macOS e Windows. La legge
// src-tauri/src/design.rs.

const WORKING_FILE = "working.json";
const WORKING_TTL_MS = 90_000;
const WORKING_BEAT_MS = 30_000;

interface WorkingEntry {
	designId: string;
	sessionId: string;
	turn: string;
	expires: number;
}

interface Working {
	/** Per chat principale: turno in corso e design salvati, per cartella di Studio. */
	sessions: Map<string, { turn: string; dirs: Map<string, Set<string>> }>;
	timer?: NodeJS.Timeout;
}

// Sul globale: i subagenti salvano nello stesso processo, anche con una copia
// del modulo loro, e la fine del giro principale deve vedere anche quei segni.
const WORKING = Symbol.for("omp-studio.design-working");
type WorkingHolder = typeof globalThis & { [WORKING]?: Working };
const workingState = (): Working => ((globalThis as WorkingHolder)[WORKING] ??= { sessions: new Map() });

/** Riscrive le voci di una chat; va chiamata con il lock dell'archivio preso. */
function writeWorking(dir: string, sessionId: string): void {
	const path = join(dir, WORKING_FILE);
	const now = Date.now();
	let others: WorkingEntry[] = [];
	try {
		others = (JSON.parse(readText(path) ?? "[]") as WorkingEntry[]).filter((entry) => entry.sessionId !== sessionId && entry.expires > now);
	} catch {
		// File illeggibile: si riparte dalle voci di questa chat, le altre tornano al loro rinnovo.
	}
	const own = workingState().sessions.get(sessionId);
	const mine = [...(own?.dirs.get(dir) ?? [])].map((designId) => ({ designId, sessionId, turn: own!.turn, expires: now + WORKING_TTL_MS }));
	writeAtomic(path, JSON.stringify([...others, ...mine]));
}

function rewriteWorking(dirs: Iterable<string>, sessionId: string): void {
	for (const dir of dirs) {
		try {
			const release = acquireStoreLock(dir);
			try {
				writeWorking(dir, sessionId);
			} finally {
				release();
			}
		} catch {
			// Archivio occupato o sparito: ci pensano il prossimo rinnovo o la scadenza.
		}
	}
}

/** Con il lock preso, prima del commit: chi vede la versione nuova vede anche il segno. */
function markWorking(dir: string, designId: string, sessionId: string, turn: string): void {
	const state = workingState();
	let own = state.sessions.get(sessionId);
	if (!own) state.sessions.set(sessionId, (own = { turn, dirs: new Map() }));
	own.turn = turn;
	let designs = own.dirs.get(dir);
	if (!designs) own.dirs.set(dir, (designs = new Set()));
	designs.add(designId);
	try {
		writeWorking(dir, sessionId);
	} catch {
		// Il segno e' un di piu': non deve far fallire il salvataggio.
	}
	if (!state.timer) {
		state.timer = setInterval(() => {
			for (const [id, session] of state.sessions) rewriteWorking(session.dirs.keys(), id);
		}, WORKING_BEAT_MS);
		state.timer.unref?.();
	}
}

/** Messaggio nuovo nella stessa chat: il segno passa al turno nuovo. */
export function followWorking(sessionId: string, turnNow: () => string | undefined): void {
	const own = workingState().sessions.get(sessionId);
	if (!own) return;
	const turn = turnNow();
	if (!turn || turn === own.turn) return;
	own.turn = turn;
	rewriteWorking(own.dirs.keys(), sessionId);
}

/** Fine del giro di una chat; senza argomento, di tutte quelle di questo processo. */
export function endWorking(sessionId?: string): void {
	const state = workingState();
	for (const id of sessionId === undefined ? [...state.sessions.keys()] : [sessionId]) {
		const own = state.sessions.get(id);
		if (!own) continue;
		state.sessions.delete(id);
		rewriteWorking(own.dirs.keys(), id);
	}
	if (state.sessions.size === 0 && state.timer) {
		clearInterval(state.timer);
		state.timer = undefined;
	}
}

/** Risolve anche i link simbolici nella parte di percorso che esiste gia'. */
function resolveWithSymlinks(target: string): string {
	let current = target;
	const missing: string[] = [];
	for (;;) {
		try {
			let real = realpathSync(current);
			for (let index = missing.length - 1; index >= 0; index--) real = join(real, missing[index]!);
			return real;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			const parent = dirname(current);
			if (parent === current) throw error;
			missing.push(basename(current));
			current = parent;
		}
	}
}

function checkedFolder(worktree: string, folder: string | undefined): { abs: string; rel: string } {
	const raw = (folder ?? "").trim().replace(/\\/g, "/");
	const bad = () => new StoreError(`"${folder}" isn't a folder inside the project.`);
	if (!raw || raw.startsWith("/") || raw.includes(":") || isAbsolute(raw)) throw bad();
	const parts: string[] = [];
	for (const part of raw.split("/")) {
		if (!part || part === ".") continue;
		if (part === ".." || part.toLowerCase() === ".git") throw bad();
		parts.push(part);
	}
	if (parts.length === 0) throw bad();
	const rel = parts.join("/");
	const abs = resolve(worktree, ...parts);
	let rootReal: string;
	let insideReal: string;
	try {
		rootReal = realpathSync(resolve(worktree));
		insideReal = resolveWithSymlinks(abs);
	} catch {
		throw bad();
	}
	const inside = relative(rootReal, insideReal);
	if (!inside || inside.startsWith("..") || isAbsolute(inside) || inside.replace(/\\/g, "/").split("/").some((part) => part.toLowerCase() === ".git")) {
		throw bad();
	}
	return { abs, rel };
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
	/** Come `read`, con i dati di Studio. */
	state(id: string, rev?: string): DesignState;
	/** Salva una versione; null se il design e' identico all'ultima. */
	save(id: string, doc: PaperDocument, origin: VersionOrigin): string | null;
	/**
	 * Legge l'ultima versione, la cambia e la salva sotto lo stesso lock: due
	 * chat che scrivono insieme non si cancellano a vicenda. `change` riceve
	 * null se il design non esiste ancora.
	 */
	update<T>(id: string, change: (current: DesignState | null, archive: LockedArchive) => Change<T>): { version: string | null; state: DesignState; result: T };
	claims(id: string): DesignClaim[];
	history(id: string, limit?: number, skip?: number): DesignVersion[];
	renderDir(id: string): string;
}

function checkId(id: string): string {
	if (!DESIGN_ID.test(id)) throw new StoreError(`Invalid fileId "${id}". Use letters, digits, "-" and "_" (create_file returns one).`);
	return id;
}

/** Scrive l'ultima versione nella cartella scelta: solo i file cambiati, via le pagine tolte. */
function writeLatest(dir: string, { doc, studio }: DesignState): void {
	mkdirSync(join(dir, PAGES_DIR), { recursive: true });
	const files = new Map([...designFiles(doc), ...studio]);
	const readme = readText(join(dir, README));
	if (readme === undefined || readme.includes(README_MARKER)) files.set(README, readmeFor(doc));
	if (readText(join(dir, GITATTRIBUTES)) === undefined) files.set(GITATTRIBUTES, ATTRIBUTES);
	for (const [rel, content] of files) {
		const path = join(dir, ...rel.split("/"));
		if (readText(path) === content) continue;
		mkdirSync(dirname(path), { recursive: true });
		writeAtomic(path, content);
	}
	for (const name of readdirSync(join(dir, PAGES_DIR))) {
		if (name.endsWith(".json") && !files.has(`${PAGES_DIR}/${name}`)) rmSync(join(dir, PAGES_DIR, name), { force: true });
	}
	for (const rel of [TOKENS, COMMENTS, BOARDS_FILE, SPEC_FILE, SHARED_FILE]) if (!files.has(rel)) rmSync(join(dir, rel), { force: true });
}

/**
 * Tetto di un salvataggio: la lettura passa da `cat-file --batch` con
 * `maxBuffer` a 256 MB, e una cima che non si rilegge blocca il design.
 */
const MAX_DESIGN_BYTES = 192 << 20;

/** Lunghezza in byte UTF-8, come la chiede `data <n>` di fast-import. */
const bytes = (text: string) => Buffer.byteLength(text, "utf8");

export function openStore(cwd: string, env: NodeJS.ProcessEnv = process.env): DesignStore {
	const git = projectGit(cwd);
	const studioDir = join(studioHome(env), "design", projectKey(cwd, git));
	mkdirSync(studioDir, { recursive: true });
	const config = configIn(studioDir);
	let gitDir: string;
	let latestDir: string | null = null;
	if (config.mode === "project") {
		if (!git) throw new StoreError("This project is set to keep design versions in its Git repository, but it has none.");
		gitDir = git.commonDir;
		latestDir = checkedFolder(git.worktree, config.folder).abs;
	} else {
		gitDir = join(studioDir, "versions.git");
		if (!existsSync(join(gitDir, "HEAD"))) {
			mkdirSync(gitDir, { recursive: true });
			runGit(null, studioDir, ["init", "--bare", "-q", gitDir]);
		}
	}

	// La configurazione si rilegge sotto il lock prima di salvare: se nel
	// frattempo l'utente ha cambiato archivio, la versione va in quello nuovo
	// invece di finire in uno vecchio che la superficie non sta piu' guardando.
	function resolveCurrent(): { gitDir: string; latestDir: string | null } {
		const current = configIn(studioDir);
		if (current.mode === "project") {
			if (!git) throw new StoreError("This project is set to keep design versions in its Git repository, but it has none.");
			return { gitDir: git.commonDir, latestDir: checkedFolder(git.worktree, current.folder).abs };
		}
		const dir = join(studioDir, "versions.git");
		if (!existsSync(join(dir, "HEAD"))) {
			mkdirSync(dir, { recursive: true });
			runGit(null, studioDir, ["init", "--bare", "-q", dir]);
		}
		return { gitDir: dir, latestDir: null };
	}

	function ops(targetGitDir: string) {
		const at = (...args: string[]) => runGit(targetGitDir, studioDir, args);
		const ref = (id: string) => `${REF_PREFIX}${checkId(id)}`;
		const tip = (id: string): string | null => {
			const name = ref(id);
			try {
				return at("rev-parse", "--verify", "-q", `${name}^{commit}`).toString("utf8").trim() || null;
			} catch {
				return null;
			}
		};
		function readAt(rev: string): DesignState & { files: Map<string, string> } {
			const paths = at("ls-tree", "-r", "-z", "--name-only", rev).toString("utf8").split("\0").filter((path) => isDesignPath(path) || isStudioPath(path));
			// Un solo processo per tutti i file: `cat-file --batch` con `<rev>:<percorso>`.
			const data = runGit(targetGitDir, studioDir, ["cat-file", "--batch"], paths.map((p) => `${rev}:${p}`).join("\n") + "\n");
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
			return { doc: parseDesign((path) => texts.get(path)), studio: new Map([...texts].filter(([path]) => isStudioPath(path))), files: texts };
		}
		function history(id: string, limit: number, skip = 0): DesignVersion[] {
			const trailer = (key: string) => `%(trailers:key=Studio-${key},valueonly,separator=)`;
			const format = ["%H", "%h", "%s", "%cI", ...["Session", "Tool-Call", "Turn", "Prompt", "Title", "Dropped", "Event", "Subagent"].map(trailer)].join("%x1f") + "%x1e";
			// Salvataggi nati prima dei turni: Studio li ha ricavati dalle chat (design.rs).
			let known: Record<string, { turn: string; prompt: string }> = {};
			try {
				known = JSON.parse(readText(join(studioDir, "turns.json")) ?? "{}");
			} catch {}
			return at("log", `--max-count=${limit}`, `--skip=${skip}`, `--format=${format}`, ref(id))
				.toString("utf8")
				.split("\x1e")
				.map((row) => row.trim())
				.filter(Boolean)
				.map((row) => {
					const [hash, short, subject, date, ...rest] = row.split("\x1f");
					const [sessionId, toolCallId, turn, prompt, title, dropped, event, sub] = rest.map((value) => value.trim() || null);
					const old = known[hash!];
					return {
						hash: hash!,
						short: short!,
						subject: subject!,
						date: date!,
						sessionId: sessionId ?? null,
						toolCallId: toolCallId ?? null,
						turn: turn ?? old?.turn ?? null,
						prompt: prompt ?? (old?.prompt ? promptLine(old.prompt) : null),
						title: title ?? null,
						dropped: dropped ?? null,
						event: parseEvent(event),
						sub: Boolean(sub)
					};
				});
		}
		/** Una versione di questo design: un hash di un altro riferimento non si apre da qui. */
		function version(id: string, head: string, rev: string): DesignState {
			if (!/^[0-9a-f]{4,64}$/i.test(rev)) throw new StoreError(`"${rev}" isn't a version hash.`);
			const full = at("rev-parse", "--verify", "-q", `${rev}^{commit}`).toString("utf8").trim();
			try {
				at("merge-base", "--is-ancestor", full, head);
			} catch {
				throw new StoreError(`Version ${rev} isn't in the history of "${id}".`);
			}
			const { doc, studio } = readAt(full);
			return { doc, studio };
		}
		return { at, ref, tip, readAt, history, version };
	}

	const initial = ops(gitDir);

	return {
		mode: config.mode,
		studioDir,
		latestDir,
		list() {
			return initial
				.at("for-each-ref", "--format=%(refname)", REF_PREFIX)
				.toString("utf8")
				.split("\n")
				.map((line) => line.trim().slice(REF_PREFIX.length))
				.filter((id) => DESIGN_ID.test(id))
				.sort();
		},
		exists(id) {
			return initial.tip(id) !== null;
		},
		read(id, rev) {
			return this.state(id, rev).doc;
		},
		state(id, rev) {
			const head = initial.tip(id);
			if (!head) throw new StoreError(`File not found: "${id}".`);
			if (rev !== undefined) return initial.version(id, head, rev);
			const { doc, studio } = initial.readAt(head);
			return { doc, studio };
		},
		save(id, doc, origin) {
			return this.update(id, (current) => ({ state: { doc, studio: current?.studio ?? new Map() }, origin, result: null })).version;
		},
		update(id, change) {
			const release = acquireStoreLock(studioDir);
			try {
				const current = resolveCurrent();
				const archive = ops(current.gitDir);
				const parent = archive.tip(id);
				const old = parent ? archive.readAt(parent) : null;
				const { state, origin, result, committed } = change(old && { doc: old.doc, studio: old.studio }, {
					head: parent,
					state: (rev) => archive.version(id, parent!, rev),
					history: (limit) => (parent ? archive.history(id, limit) : [])
				});
				const files = new Map([...designFiles(state.doc), ...state.studio]);
				// I testi com'erano salvati: non si riserializza il documento di prima.
				const before = old?.files ?? new Map<string, string>();
				const changed = [...new Set([...files.keys(), ...before.keys()])].filter((path) => files.get(path) !== before.get(path));
				// Un evento o un titolo contano anche a contenuto identico.
				if (parent && !changed.length && !origin.event && !origin.retitle?.()) return { version: null, state, result };
				if (origin.turn && origin.turnSession) markWorking(studioDir, id, origin.turnSession, origin.turn);
				const labels = [...new Set(changed.map((path) => changeLabel(path, state.doc)))];
				const line = (text: string) => text.replace(/\s+/g, " ").trim();
				const trailers = [
					origin.tool && `Studio-Tool: ${origin.tool}`,
					origin.sessionId && `Studio-Session: ${origin.sessionId}`,
					origin.toolCallId && `Studio-Tool-Call: ${origin.toolCallId}`,
					origin.turn && `Studio-Turn: ${origin.turn}`,
					origin.prompt && `Studio-Prompt: ${line(origin.prompt)}`,
					origin.title && `Studio-Title: ${line(origin.title)}`,
					origin.dropped && `Studio-Dropped: ${line(origin.dropped)}`,
					origin.event && `Studio-Event: ${JSON.stringify(origin.event)}`,
					origin.sub && "Studio-Subagent: 1"
				].filter(Boolean);
				const message = [line(origin.summary), "", ...(labels.length ? [`Changed: ${labels.join(", ")}`, ""] : []), ...trailers, ""].join("\n");
				const size = [...files.values()].reduce((sum, text) => sum + bytes(text), 0);
				if (size > MAX_DESIGN_BYTES) throw new StoreError(`The design would be ${Math.round(size / (1 << 20))} MB, over the ${MAX_DESIGN_BYTES >> 20} MB limit: it could not be read back.`);
				const now = Math.floor(Date.now() / 1000);
				let stream = `commit ${archive.ref(id)}\nmark :1\ncommitter ${IDENTITY} ${now} +0000\ndata ${bytes(message)}\n${message}\n`;
				if (parent) stream += `from ${parent}\n`;
				// L'albero si eredita dal genitore: si scrivono solo i file cambiati.
				for (const path of changed) {
					const text = files.get(path);
					stream += text === undefined ? `D ${path}\n` : `M 100644 inline ${path}\ndata ${bytes(text)}\n${text}\n`;
				}
				stream += "\nget-mark :1\ndone\n";
				const hash = runGit(current.gitDir, studioDir, ["fast-import", "--quiet", "--done", "--date-format=raw"], stream).toString("utf8").trim();
				committed?.(hash);
				if (current.latestDir) writeLatest(join(current.latestDir, id), state);
				return { version: hash, state, result };
			} finally {
				release();
			}
		},
		claims(id) {
			try {
				const raw = JSON.parse(readText(join(studioDir, "claims.json")) ?? "[]") as DesignClaim[];
				return raw.filter((claim) => claim.designId === id && claim.expires > Date.now());
			} catch {
				return [];
			}
		},
		history(id, limit = 20, skip = 0) {
			return initial.tip(id) ? initial.history(id, limit, skip) : [];
		},
		renderDir(id) {
			return join(studioDir, "render", checkId(id));
		}
	};
}
