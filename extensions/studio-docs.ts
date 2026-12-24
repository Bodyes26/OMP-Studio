// Estensione OMP: diario di bordo e documenti di progetto (Gate R41).
//
// Fornisce:
// 1. Tool agente `project_docs` (list / read / search / update / sources / init):
//    l'agente consulta il diario e i documenti tematici quando servono e li
//    aggiorna da solo a fine task, citando la fonte (sessione o commit).
// 2. Slash command `/diario`:
//    `/diario init` inizializza il diario (legge la documentazione esistente,
//    il git log e lo storico delle sessioni; su un progetto vuoto fa
//    un'intervista), `/diario aggiorna` chiede un aggiornamento adesso,
//    `/diario locale` e `/diario repo` spostano i file fuori o dentro git,
//    `/diario <domanda>` interroga il diario.
// 3. Una riga nel prompt di sistema (hook `before_agent_start`), solo per i
//    progetti con il diario attivo: il resto si legge su richiesta.
//
// Dove vivono i file (default, versionati): `docs/diario/AAAA-MM.md` e
// `docs/progetto/{scopo,uso,decisioni,storia,domande-aperte}.md`. Il manifest
// `.omp/progetto.json` puo' mappare un ruolo su un documento gia' esistente
// (es. `decisioni -> docs/DECISIONS.md`) e scegliere `storage: "local"`, che
// sposta tutto in `.omp/progetto/` e lo esclude da git con `.omp/.gitignore`.
// Lo stato macchina (impronte delle sezioni scritte dall'agente) sta in
// `.omp/progetto-stato.json`, sempre fuori da git. Nulla in `~/.omp`: lo
// storico delle sessioni di omp si legge e basta.
//
// Le righe modificate a mano non si sovrascrivono: `update` con
// `replace_section` rifiuta se la sezione non e' piu' quella che l'agente
// aveva scritto (o non l'ha mai scritta lui) finche' l'utente non conferma.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	openSync,
	readSync,
	closeSync,
	readFileSync,
	readdirSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/* ------------------------------------------------------------------ tipi --- */

export const DOC_ROLES = ["scopo", "uso", "decisioni", "storia", "domande-aperte"] as const;
export type DocRole = (typeof DOC_ROLES)[number];

export type DocsStorage = "repo" | "local";

export interface ProjectDocsManifest {
	version: 1;
	storage: DocsStorage;
	/** Cartella del diario mensile, relativa alla radice del progetto. */
	diaryDir: string;
	/** Ruolo -> file relativo alla radice. */
	docs: Record<DocRole, string>;
	initializedAt?: string;
}

export interface ProjectDocsState {
	/** `<percorso>#<sezione>` -> impronta del corpo come l'ha lasciato l'agente. */
	fingerprints: Record<string, string>;
}

/**
 * Testo scelto secondo la lingua della UI: il processo omp riceve
 * `OMP_STUDIO_LOCALE` da Studio, il bundle della GUI ricade su `<html lang>`.
 * Senza lingua nota si usa l'inglese, il default di Studio. Letta a ogni
 * chiamata: la lingua puo' cambiare durante la vita del processo.
 */
function tr(it: string, en: string): string {
	const host = globalThis as {
		process?: { env?: Record<string, string | undefined> };
		document?: { documentElement?: { lang?: string } };
	};
	const code = (host.process?.env?.OMP_STUDIO_LOCALE || host.document?.documentElement?.lang || "en").toLowerCase();
	return code.startsWith("it") ? it : en;
}

export const MANIFEST_REL = ".omp/progetto.json";
export const STATE_REL = ".omp/progetto-stato.json";

/** Titolo del documento scritto nello scheletro: la lingua attiva al momento. */
export const ROLE_TITLES: Record<DocRole, { it: string; en: string }> = {
	scopo: { it: "Scopo", en: "Purpose" },
	uso: { it: "Uso", en: "Usage" },
	decisioni: { it: "Decisioni", en: "Decisions" },
	storia: { it: "Storia", en: "History" },
	"domande-aperte": { it: "Domande aperte", en: "Open questions" }
};

const ROLE_HINTS: Record<DocRole, { it: string; en: string }> = {
	scopo: {
		it: "A cosa serve il progetto, per chi, cosa non e'.",
		en: "What the project is for, who it serves, and what it is not."
	},
	uso: {
		it: "Come si usa, dal punto di vista di chi lo usa (non del codice).",
		en: "How it is used, from the point of view of its users (not the code)."
	},
	decisioni: {
		it: "Scelte fatte e perche': data, scelta, motivo, alternative scartate, fonte.",
		en: "Choices made and why: date, decision, reason, discarded alternatives, source."
	},
	storia: {
		it: "Tappe e svolte del progetto, comprese le strade abbandonate.",
		en: "Milestones and turning points of the project, abandoned paths included."
	},
	"domande-aperte": {
		it: "Cio' che non e' deciso o non si e' trovato.",
		en: "What is still undecided or was not found."
	}
};

/** Riga aggiunta al prompt di sistema quando il diario e' attivo (circa 85 token). */
export const PROMPT_LINE =
	"Project journal active (project_docs tool). Before proposing or reopening a choice, search it there: journal, decisions, requirements, old names, validity. When a task ends with durable content (decisions and why, user-visible changes, milestones, open questions) update journal and docs yourself with project_docs update, citing the source, without asking.";

/* -------------------------------------------------------------- percorsi --- */

function toPosix(path: string): string {
	return path.replace(/\\/g, "/");
}

/**
 * Radice del diario: il checkout principale, anche quando l'agente lavora in
 * una corsia (worktree). Il diario e' uno per progetto; scriverlo nella
 * corsia lo spezzerebbe in rami che si scontrano al merge.
 *
 * Si legge `.git` dal disco invece di chiedere a `git rev-parse`: dentro omp
 * su Windows un `execFileSync` di git blocca il processo per ~30 s, e questa
 * funzione gira in `before_agent_start`, cioe' prima di ogni turno.
 */
export function resolveProjectRoot(cwd: string): string {
	let dir = resolve(cwd);
	for (;;) {
		const dotGit = join(dir, ".git");
		let isDir: boolean | null = null;
		try {
			isDir = statSync(dotGit).isDirectory();
		} catch {
			// niente `.git` qui: si sale di una cartella
		}
		if (isDir === true) return dir;
		if (isDir === false) return worktreeMainRoot(dir, dotGit) ?? cwd;
		const parent = dirname(dir);
		if (parent === dir) return cwd;
		dir = parent;
	}
}

/**
 * Corsia (worktree): `.git` e' un file `gitdir: <comune>/worktrees/<nome>` e
 * `commondir` porta alla `.git` del checkout principale. Un sottomodulo non ha
 * `commondir` e, come con `--git-common-dir`, resta la cartella corrente.
 */
function worktreeMainRoot(dir: string, dotGitFile: string): string | null {
	const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(readText(dotGitFile) ?? "");
	if (!pointer) return null;
	const gitDir = resolve(dir, pointer[1]);
	const common = readText(join(gitDir, "commondir"))?.trim();
	if (!common) return null;
	const commonDir = resolve(gitDir, common);
	if (!toPosix(commonDir).endsWith("/.git")) return null;
	const root = dirname(commonDir);
	return existsSync(root) ? root : null;
}

/** Percorso relativo sicuro: niente assoluti, niente uscite dalla radice. */
export function safeRel(root: string, rel: string): string | null {
	const clean = toPosix(rel).trim();
	if (!clean || isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) return null;
	const full = resolve(root, clean);
	const back = relative(root, full);
	if (back.startsWith("..") || isAbsolute(back)) return null;
	return toPosix(back);
}

function writeAtomic(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmp, content, "utf8");
	try {
		renameSync(tmp, path);
	} catch (err) {
		try {
			unlinkSync(tmp);
		} catch {
			// gia' rimosso
		}
		throw err;
	}
}

function readText(path: string): string | null {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

/* -------------------------------------------------------------- manifest --- */

export function defaultManifest(storage: DocsStorage = "repo"): ProjectDocsManifest {
	const base = storage === "local" ? ".omp/progetto" : "docs/progetto";
	const docs = {} as Record<DocRole, string>;
	for (const role of DOC_ROLES) docs[role] = `${base}/${role}.md`;
	return {
		version: 1,
		storage,
		diaryDir: storage === "local" ? ".omp/progetto/diario" : "docs/diario",
		docs
	};
}

function normalizeManifest(raw: unknown): ProjectDocsManifest | null {
	if (!raw || typeof raw !== "object") return null;
	const rec = raw as Record<string, unknown>;
	const storage: DocsStorage = rec.storage === "local" ? "local" : "repo";
	const base = defaultManifest(storage);
	const docs = { ...base.docs };
	const rawDocs = rec.docs && typeof rec.docs === "object" ? (rec.docs as Record<string, unknown>) : {};
	for (const role of DOC_ROLES) {
		const value = rawDocs[role];
		if (typeof value === "string" && value.trim()) docs[role] = toPosix(value.trim());
	}
	return {
		version: 1,
		storage,
		diaryDir: typeof rec.diaryDir === "string" && rec.diaryDir.trim() ? toPosix(rec.diaryDir.trim()) : base.diaryDir,
		docs,
		initializedAt: typeof rec.initializedAt === "string" ? rec.initializedAt : undefined
	};
}

export type ManifestSource = "file" | "detected" | "none";

/**
 * Manifest del progetto. Senza `.omp/progetto.json` (per esempio quando
 * `.omp/` e' tutto ignorato da git e il clone e' nuovo) bastano le cartelle
 * di default per riconoscere un diario gia' avviato.
 */
export function loadManifest(root: string): { manifest: ProjectDocsManifest; source: ManifestSource } {
	const text = readText(join(root, MANIFEST_REL));
	if (text) {
		try {
			const parsed = normalizeManifest(JSON.parse(text));
			if (parsed) return { manifest: parsed, source: "file" };
		} catch {
			// manifest illeggibile: si ripiega sul rilevamento
		}
	}
	for (const storage of ["repo", "local"] as const) {
		const candidate = defaultManifest(storage);
		const base = dirname(candidate.docs.scopo);
		if (existsSync(join(root, candidate.diaryDir)) || existsSync(join(root, base, "scopo.md"))) {
			return { manifest: candidate, source: "detected" };
		}
	}
	return { manifest: defaultManifest("repo"), source: "none" };
}

export function isJournalActive(root: string): boolean {
	return loadManifest(root).source !== "none";
}

/**
 * Documenti gia' tenuti a mano che coprono un ruolo: si mappano invece di
 * duplicarli (per OMP Studio: `PRODUCT.md` -> scopo, `DECISIONS.md` -> decisioni).
 */
export function detectExistingMappings(root: string): Partial<Record<DocRole, string>> {
	const candidates: Record<DocRole, string[]> = {
		scopo: ["docs/PRODUCT.md", "PRODUCT.md", "docs/product.md", "docs/VISION.md", "VISION.md"],
		uso: ["docs/USAGE.md", "USAGE.md", "docs/usage.md", "docs/GUIDE.md"],
		decisioni: ["docs/DECISIONS.md", "DECISIONS.md", "docs/decisions.md", "docs/adr/README.md"],
		storia: ["docs/HISTORY.md", "HISTORY.md", "docs/history.md"],
		"domande-aperte": ["docs/OPEN-QUESTIONS.md", "docs/open-questions.md"]
	};
	const found: Partial<Record<DocRole, string>> = {};
	for (const role of DOC_ROLES) {
		const hit = candidates[role].find((rel) => existsSync(join(root, rel)));
		if (hit) found[role] = hit;
	}
	return found;
}

/* -------------------------------------------------------------- .gitignore */

/** Aggiunge le righe mancanti a `.omp/.gitignore` (stesso file usato per tasks.json). */
export function ensureOmpIgnore(root: string, entries: string[]): void {
	const path = join(root, ".omp", ".gitignore");
	const existing = readText(path) ?? "";
	const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
	if (lines.has("*")) return;
	const missing = entries.filter((e) => !lines.has(e) && !lines.has(`/${e}`));
	if (missing.length === 0) return;
	const block = `${existing && !existing.endsWith("\n") ? "\n" : ""}\n${tr(
		"# OMP Studio: diario di progetto (stato locale)",
		"# OMP Studio: project journal (local state)"
	)}\n${missing.join("\n")}\n`;
	writeAtomic(path, existing + block);
}

/** Vero se git ignora il percorso (es. `.omp/` tutto ignorato nel .gitignore di radice). */
export function isGitIgnored(root: string, rel: string): boolean {
	try {
		execFileSync("git", ["check-ignore", "-q", rel], { cwd: root, stdio: "ignore", windowsHide: true });
		return true;
	} catch {
		return false;
	}
}

/* -------------------------------------------------------------- commit --- */

/**
 * Esito del commit automatico dei file appena scritti (R-MI-46). `skipped`
 * dice perche' non si e' committato: il file resta modificato e il tool lo
 * riporta. Nessun push: il commit resta locale e viaggia con le copie (R-MI-26).
 */
export type DocsCommitSkip = "notGit" | "busy" | "detached" | "ignored" | "nothing" | "error";

export interface DocsCommitResult {
	commit?: string;
	files: string[];
	skipped?: DocsCommitSkip;
	detail?: string;
}

/** Git senza terminale interattivo e con messaggi in inglese: i testi li compone `tr`. */
function gitOut(cwd: string, args: string[], input?: string): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		input,
		stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
		windowsHide: true,
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", LANGUAGE: "C" }
	}).trim();
}

/** Vero se un marcatore di operazione in corso (merge, rebase, cherry-pick) esiste. */
function gitMarkerExists(root: string, name: string): boolean {
	try {
		const path = gitOut(root, ["rev-parse", "--git-path", name]);
		return existsSync(resolve(root, path));
	} catch {
		return false;
	}
}

/**
 * Ultima riga utile di un errore di git. `execFileSync` allega `stderr` al
 * `Error`, ma il tipo dichiarato non lo espone: si legge con un controllo di
 * forma invece di un'asserzione.
 */
function gitErrorDetail(err: unknown): string {
	let text = "";
	if (err && typeof err === "object" && "stderr" in err) {
		const stderr = err.stderr;
		text = typeof stderr === "string" ? stderr : stderr ? String(stderr) : "";
	}
	const fallback = err instanceof Error ? err.message : String(err);
	return (text.trim() || fallback).split(/\r?\n/).filter(Boolean).slice(-1)[0] ?? fallback;
}

/**
 * Committa solo i file scritti, senza toccare cio' che l'utente ha gia' in
 * stage (R-MI-46): `git commit --only -- <percorsi>` prende il contenuto del
 * working tree di quei percorsi e lascia il resto dell'indice com'e'. I file
 * nuovi si aggiungono prima, perche' `--only` non conosce i non tracciati.
 *
 * Non si usa `--no-verify`: gli hook dell'utente restano attivi. Se un hook
 * rifiuta il commit l'errore torna al tool e il file resta modificato.
 */
export function commitDocsFiles(root: string, rels: string[], message: string): DocsCommitResult {
	const files = [...new Set(rels.map((rel) => safeRel(root, rel)).filter((rel): rel is string => !!rel))];
	if (files.length === 0) return { files, skipped: "nothing" };
	try {
		gitOut(root, ["rev-parse", "--is-inside-work-tree"]);
	} catch {
		// Fuori da git (o cartella non versionata): non c'e' niente da committare.
		return { files, skipped: "notGit" };
	}
	// Un commit dentro un merge, rebase o cherry-pick in corso finirebbe in
	// un'operazione dell'utente: la lasciamo a lui.
	for (const marker of ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD"]) {
		if (gitMarkerExists(root, marker)) return { files, skipped: "busy", detail: marker };
	}
	// HEAD staccato: il commit resterebbe su nessuna branch.
	try {
		gitOut(root, ["symbolic-ref", "-q", "HEAD"]);
	} catch {
		return { files, skipped: "detached" };
	}
	const ignored = files.filter((rel) => isGitIgnored(root, rel));
	const candidates = files.filter((rel) => !ignored.includes(rel));
	// Un percorso che git non conosce e che non esiste (per esempio il
	// manifest di un diario solo rilevato) farebbe fallire tutto il commit con
	// «pathspec did not match»: si toglie prima di provarci.
	const untracked: string[] = [];
	const wanted = candidates.filter((rel) => {
		try {
			gitOut(root, ["ls-files", "--error-unmatch", "--", rel]);
			return true;
		} catch {
			if (!existsSync(join(root, rel))) return false;
			untracked.push(rel);
			return true;
		}
	});
	if (wanted.length === 0) return { files, skipped: ignored.length > 0 ? "ignored" : "nothing", detail: ignored.join(", ") };
	try {
		if (untracked.length > 0) gitOut(root, ["add", "--", ...untracked]);
		gitOut(root, ["commit", "--only", "-m", message, "--", ...wanted]);
		return { commit: gitOut(root, ["rev-parse", "HEAD"]), files: wanted };
	} catch (err) {
		const detail = gitErrorDetail(err);
		// L'aggiunta appena fatta non deve restare in stage: si toglie solo
		// l'indice dei file nuovi, che restano sul disco.
		if (untracked.length > 0) {
			try {
				gitOut(root, ["rm", "-q", "--cached", "--", ...untracked]);
			} catch {
				// niente da togliere
			}
		}
		if (/nothing to commit|nothing added to commit|no changes added/i.test(detail)) return { files: wanted, skipped: "nothing" };
		return { files: wanted, skipped: "error", detail };
	}
}

/**
 * Commit del diario appena scritto con il messaggio «diario: <data>»
 * (R-MI-46). Solo il file del mese: il manifest non lo scrive `appendDiary` e
 * un suo commit qui trascinerebbe una modifica fatta dall'utente.
 */
export function commitDiary(root: string, rel: string, now = new Date()): DocsCommitResult {
	return commitDocsFiles(root, [rel], `diario: ${isoDate(now)}`);
}

/**
 * File del diario che lasciano sporca la cartella secondo `git status
 * --porcelain` (modificati e non tracciati, sotto la cartella del diario).
 * Servono alla fine del turno per committare le righe scritte dagli agenti
 * con edit semplici, che altrimenti bloccherebbero il sync fra le macchine
 * (R-MI-60). Rinomine e copie si saltano: un diario rinominato a mano non si
 * committa da solo, resta all'utente.
 */
export function dirtyJournalFiles(root: string, diaryDir: string): string[] {
	const dir = toPosix(diaryDir).replace(/\/+$/, "");
	let out = "";
	try {
		// Niente trim: `git status --porcelain` inizia la prima riga con uno
		// spazio (stato " M") e `trim()` lo toglierebbe, rompendo il parsing.
		out = execFileSync("git", ["status", "--porcelain", "--", dir], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
			env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", LANGUAGE: "C" }
		});
	} catch {
		// Fuori da git o cartella non versionata: nessun file da committare.
		return [];
	}
	const rels: string[] = [];
	for (const line of out.split(/\r?\n/)) {
		// Porcelain v1: due caratteri di stato, uno spazio, poi il percorso.
		if (line.length < 4) continue;
		const status = line.slice(0, 2);
		if (status[0] === "R" || status[0] === "C") continue;
		const path = toPosix(line.slice(3)).replace(/^"|"$/g, "");
		if (!path.startsWith(`${dir}/`)) continue;
		rels.push(path);
	}
	return rels;
}

/** Riga aggiunta al risultato del tool: cosa e' stato committato o perche' no. */
export function describeDocsCommit(result: DocsCommitResult): string {
	if (result.commit) {
		return tr(
			` Commit ${result.commit.slice(0, 8)} (${result.files.join(", ")}).`,
			` Commit ${result.commit.slice(0, 8)} (${result.files.join(", ")}).`
		);
	}
	switch (result.skipped) {
		case "busy":
			return tr(" File non committato: merge o rebase in corso.", " File not committed: a merge or rebase is in progress.");
		case "detached":
			return tr(" File non committato: HEAD staccato.", " File not committed: detached HEAD.");
		case "ignored":
			return tr(` File non committato: ${result.detail} e' ignorato da git.`, ` File not committed: ${result.detail} is gitignored.`);
		case "error":
			return tr(` File non committato: ${result.detail ?? "errore di git"}.`, ` File not committed: ${result.detail ?? "git error"}.`);
		default:
			// Fuori da git o niente da committare: niente da dire.
			return "";
	}
}

/* ---------------------------------------------------------------- date --- */

function pad(n: number): string {
	return n < 10 ? `0${n}` : String(n);
}

export function isoDate(date: Date): string {
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function diaryRelFor(manifest: ProjectDocsManifest, date: Date): string {
	return `${manifest.diaryDir}/${date.getFullYear()}-${pad(date.getMonth() + 1)}.md`;
}

/* ------------------------------------------------------------- sezioni --- */

export interface MdSection {
	/** Testo del titolo senza i `#`; vuoto per il preambolo. */
	heading: string;
	level: number;
	/** Indice della riga del titolo (o 0 per il preambolo). */
	start: number;
	/** Indice esclusivo della fine della sezione. */
	end: number;
}

/** Sezioni di un markdown per titoli `#`..`######`, ignorando i blocchi di codice. */
export function splitSections(lines: string[]): MdSection[] {
	const sections: MdSection[] = [];
	let inFence = false;
	let current: MdSection = { heading: "", level: 0, start: 0, end: lines.length };
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
		if (inFence) continue;
		const match = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
		if (!match) continue;
		current.end = i;
		sections.push(current);
		current = { heading: match[2].trim(), level: match[1].length, start: i, end: lines.length };
	}
	sections.push(current);
	return sections.filter((s) => s.heading !== "" || s.end > s.start);
}

function sameHeading(a: string, b: string): boolean {
	const norm = (s: string) => s.toLowerCase().replace(/[`*_]/g, "").replace(/\s+/g, " ").trim();
	return norm(a) === norm(b);
}

/** Fine del sottoalbero di una sezione: fino al prossimo titolo di livello uguale o superiore. */
function sectionTreeEnd(sections: MdSection[], index: number, total: number): number {
	const own = sections[index];
	for (let j = index + 1; j < sections.length; j++) {
		if (sections[j].level > 0 && sections[j].level <= own.level) return sections[j].start;
	}
	return total;
}

function findSection(lines: string[], heading: string): { start: number; bodyStart: number; end: number; level: number } | null {
	const sections = splitSections(lines);
	const index = sections.findIndex((s) => s.level > 0 && sameHeading(s.heading, heading));
	if (index === -1) return null;
	const section = sections[index];
	return { start: section.start, bodyStart: section.start + 1, end: sectionTreeEnd(sections, index, lines.length), level: section.level };
}

export function fingerprint(body: string): string {
	const normalized = body
		.split(/\r?\n/)
		.map((l) => l.replace(/\s+$/, ""))
		.join("\n")
		.trim();
	return createHash("sha1").update(normalized).digest("hex").slice(0, 16);
}

/* --------------------------------------------------------------- fonti --- */

const SOURCE_TAG = /\[(?:sessione|session|commit)\s+[^\]]+\]/i;

/** Aggiunge la fonte in coda se la riga non ne cita gia' una. */
export function withSource(line: string, source: string): string {
	const trimmed = line.replace(/\s+$/, "");
	if (!source || SOURCE_TAG.test(trimmed)) return trimmed;
	return `${trimmed} [${source}]`;
}

/** Fonte normalizzata: `sessione <id8>` o `commit <sha7>`; testo libero lasciato com'e'. */
export function normalizeSource(raw: string | undefined, sessionId: string | undefined): string {
	const value = (raw ?? "").trim().replace(/^\[|\]$/g, "");
	if (/^(sessione|session|commit)\s+\S+/i.test(value)) {
		const [kind, id] = value.split(/\s+/, 2);
		const short = /^commit$/i.test(kind) ? id.slice(0, 7) : id.slice(0, 8);
		return `${/^commit$/i.test(kind) ? "commit" : "sessione"} ${short}`;
	}
	if (/^[0-9a-f]{7,40}$/i.test(value)) return `commit ${value.slice(0, 7)}`;
	if (value) return value;
	return sessionId ? `sessione ${sessionId.slice(0, 8)}` : "";
}

/* -------------------------------------------------------------- stato --- */

export function loadState(root: string): ProjectDocsState {
	const text = readText(join(root, STATE_REL));
	if (!text) return { fingerprints: {} };
	try {
		const parsed = JSON.parse(text) as Partial<ProjectDocsState>;
		return { fingerprints: parsed.fingerprints && typeof parsed.fingerprints === "object" ? { ...parsed.fingerprints } : {} };
	} catch {
		return { fingerprints: {} };
	}
}

export function saveState(root: string, state: ProjectDocsState): void {
	ensureOmpIgnore(root, ["progetto-stato.json"]);
	writeAtomic(join(root, STATE_REL), `${JSON.stringify(state, null, 2)}\n`);
}

function fpKey(rel: string, heading: string): string {
	return `${rel}#${heading.toLowerCase().trim()}`;
}

/* ---------------------------------------------------------------- init --- */

function skeleton(role: DocRole): string {
	return `# ${tr(ROLE_TITLES[role].it, ROLE_TITLES[role].en)}\n\n_${tr(ROLE_HINTS[role].it, ROLE_HINTS[role].en)}_\n`;
}

function diaryHeader(date: Date): string {
	return tr(`# Diario ${date.getFullYear()}-${pad(date.getMonth() + 1)}\n`, `# Journal ${date.getFullYear()}-${pad(date.getMonth() + 1)}\n`);
}

export interface InitResult {
	manifest: ProjectDocsManifest;
	created: string[];
	mapped: Partial<Record<DocRole, string>>;
	/** Il manifest e' ignorato da git: le mappature restano su questa macchina. */
	manifestIgnored: boolean;
}

/**
 * Crea manifest, scheletri dei documenti non mappati e il file del mese.
 * Idempotente: non tocca file gia' presenti.
 */
export function initProject(root: string, storage: DocsStorage, now = new Date()): InitResult {
	const previous = loadManifest(root);
	const manifest = previous.source === "file" ? { ...previous.manifest, docs: { ...previous.manifest.docs } } : defaultManifest(storage);
	const mapped: Partial<Record<DocRole, string>> = {};
	if (previous.source !== "file") {
		const existing = detectExistingMappings(root);
		for (const role of DOC_ROLES) {
			const hit = existing[role];
			if (hit) {
				manifest.docs[role] = hit;
				mapped[role] = hit;
			}
		}
	}
	manifest.initializedAt = manifest.initializedAt ?? isoDate(now);

	const created: string[] = [];
	writeAtomic(join(root, MANIFEST_REL), `${JSON.stringify(manifest, null, 2)}\n`);
	for (const role of DOC_ROLES) {
		const rel = manifest.docs[role];
		const full = join(root, rel);
		if (!existsSync(full)) {
			writeAtomic(full, skeleton(role));
			created.push(rel);
		}
	}
	const diaryRel = diaryRelFor(manifest, now);
	if (!existsSync(join(root, diaryRel))) {
		writeAtomic(join(root, diaryRel), diaryHeader(now));
		created.push(diaryRel);
	}
	const ignore = ["progetto-stato.json"];
	if (manifest.storage === "local") ignore.push("progetto/", "progetto.json");
	ensureOmpIgnore(root, ignore);
	return {
		manifest,
		created,
		mapped,
		manifestIgnored: manifest.storage === "repo" && isGitIgnored(root, MANIFEST_REL)
	};
}

/* --------------------------------------------------------------- diario --- */

/**
 * Aggiunge voci al diario del mese sotto il titolo del giorno. Ogni riga non
 * vuota diventa un punto elenco con la sua fonte.
 */
export function appendDiary(root: string, manifest: ProjectDocsManifest, text: string, source: string, now = new Date()): string {
	const rel = diaryRelFor(manifest, now);
	const full = join(root, rel);
	const existing = readText(full) ?? diaryHeader(now);
	const lines = existing.replace(/\s+$/, "").split(/\r?\n/);
	const day = `## ${isoDate(now)}`;
	const bullets = text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => withSource(`- ${l.replace(/^[-*•]\s+/, "")}`, source));
	if (bullets.length === 0) return rel;

	const dayIndex = lines.findIndex((l) => l.trim() === day);
	if (dayIndex === -1) {
		lines.push("", day, ...bullets);
	} else {
		// In fondo al giorno, prima del titolo successivo.
		let end = dayIndex + 1;
		while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
		while (end > dayIndex + 1 && lines[end - 1].trim() === "") end--;
		lines.splice(end, 0, ...bullets);
	}
	writeAtomic(full, `${lines.join("\n")}\n`);
	return rel;
}

/* ------------------------------------------------------------- documenti */

export type UpdateMode = "append" | "replace_section" | "add_section";

export interface UpdateInput {
	role: DocRole;
	mode: UpdateMode;
	section?: string;
	text: string;
	source: string;
	force?: boolean;
}

export interface UpdateOutcome {
	ok: boolean;
	rel: string;
	message: string;
	/** Corpo attuale della sezione quando la scrittura e' stata rifiutata. */
	current?: string;
}

function appendBlock(lines: string[], at: number, block: string[]): void {
	const before = at > 0 && lines[at - 1]?.trim() !== "" ? [""] : [];
	lines.splice(at, 0, ...before, ...block);
}

function blockWithSource(text: string, source: string): string[] {
	const out = text.replace(/\s+$/, "").split(/\r?\n/);
	for (let i = out.length - 1; i >= 0; i--) {
		if (out[i].trim()) {
			out[i] = withSource(out[i], source);
			break;
		}
	}
	return out;
}

/**
 * Aggiorna un documento tematico. `append` aggiunge in fondo (al documento o
 * alla sezione), `add_section` crea una sezione nuova, `replace_section`
 * riscrive una sezione solo se e' ancora quella lasciata dall'agente.
 */
export function updateDoc(root: string, manifest: ProjectDocsManifest, input: UpdateInput, state: ProjectDocsState): UpdateOutcome {
	const rel = manifest.docs[input.role];
	const full = join(root, rel);
	const original = readText(full) ?? skeleton(input.role);
	const lines = original.replace(/\s+$/, "").split(/\r?\n/);
	const text = input.text.trim();
	if (!text)
		return {
			ok: false,
			rel,
			message: tr("Errore: 'text' vuoto.", "Error: 'text' is empty.")
		};

	if (input.mode === "add_section") {
		const heading = (input.section ?? "").trim();
		if (!heading)
			return {
				ok: false,
				rel,
				message: tr(
					"Errore: 'section' e' obbligatorio con add_section.",
					"Error: 'section' is required with add_section."
				)
			};
		if (findSection(lines, heading)) {
			return {
				ok: false,
				rel,
				message: tr(
					`La sezione «${heading}» esiste gia' in ${rel}: usa append o replace_section.`,
					`The section «${heading}» already exists in ${rel}: use append or replace_section.`
				)
			};
		}
		const body = blockWithSource(text, input.source);
		appendBlock(lines, lines.length, [`## ${heading}`, "", ...body]);
		state.fingerprints[fpKey(rel, heading)] = fingerprint(body.join("\n"));
		writeAtomic(full, `${lines.join("\n")}\n`);
		return {
			ok: true,
			rel,
			message: tr(`Sezione «${heading}» aggiunta a ${rel}.`, `Section «${heading}» added to ${rel}.`)
		};
	}

	if (input.mode === "append") {
		const heading = (input.section ?? "").trim();
		const body = blockWithSource(text, input.source);
		if (!heading) {
			appendBlock(lines, lines.length, body);
			writeAtomic(full, `${lines.join("\n")}\n`);
			return {
				ok: true,
				rel,
				message: tr(`Testo aggiunto in fondo a ${rel}.`, `Text appended to the end of ${rel}.`)
			};
		}
		const found = findSection(lines, heading);
		if (!found) {
			appendBlock(lines, lines.length, [`## ${heading}`, "", ...body]);
			state.fingerprints[fpKey(rel, heading)] = fingerprint(body.join("\n"));
			writeAtomic(full, `${lines.join("\n")}\n`);
			return {
				ok: true,
				rel,
				message: tr(`Sezione «${heading}» creata in ${rel}.`, `Section «${heading}» created in ${rel}.`)
			};
		}
		const key = fpKey(rel, heading);
		const before = lines.slice(found.bodyStart, found.end).join("\n");
		const ownedByAgent = state.fingerprints[key] === fingerprint(before);
		let at = found.end;
		while (at > found.bodyStart && lines[at - 1].trim() === "") at--;
		appendBlock(lines, at, body);
		// L'impronta segue solo le sezioni che erano gia' dell'agente: un
		// append non deve far passare per suo il testo scritto a mano.
		if (ownedByAgent) {
			const after = findSection(lines, heading);
			if (after) state.fingerprints[key] = fingerprint(lines.slice(after.bodyStart, after.end).join("\n"));
		}
		writeAtomic(full, `${lines.join("\n")}\n`);
		return {
			ok: true,
			rel,
			message: tr(`Aggiunto alla sezione «${heading}» di ${rel}.`, `Added to section «${heading}» of ${rel}.`)
		};
	}

	// replace_section
	const heading = (input.section ?? "").trim();
	if (!heading)
		return {
			ok: false,
			rel,
			message: tr(
				"Errore: 'section' e' obbligatorio con replace_section.",
				"Error: 'section' is required with replace_section."
			)
		};
	const found = findSection(lines, heading);
	const body = blockWithSource(text, input.source);
	if (!found) {
		appendBlock(lines, lines.length, [`## ${heading}`, "", ...body]);
		state.fingerprints[fpKey(rel, heading)] = fingerprint(body.join("\n"));
		writeAtomic(full, `${lines.join("\n")}\n`);
		return {
				ok: true,
				rel,
				message: tr(`Sezione «${heading}» creata in ${rel}.`, `Section «${heading}» created in ${rel}.`)
			};
	}
	const key = fpKey(rel, heading);
	const currentBody = lines.slice(found.bodyStart, found.end).join("\n");
	const isEmpty = currentBody.trim() === "" || /^_[^_]+_$/.test(currentBody.trim());
	const ownedByAgent = state.fingerprints[key] === fingerprint(currentBody);
	if (!isEmpty && !ownedByAgent && !input.force) {
		return {
			ok: false,
			rel,
			current: currentBody.trim(),
			message:
				`La sezione «${heading}» di ${rel} contiene testo scritto o modificato a mano dall'utente dopo l'ultimo aggiornamento dell'agente: non la sovrascrivo. ` +
				"Dillo all'utente mostrando la modifica che vorresti fare; se conferma ripeti con force: true, altrimenti usa mode 'append'."
		};
	}
	lines.splice(found.bodyStart, found.end - found.bodyStart, "", ...body, "");
	state.fingerprints[key] = fingerprint(["", ...body, ""].join("\n"));
	writeAtomic(full, `${lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "")}\n`);
	return {
		ok: true,
		rel,
		message: tr(`Sezione «${heading}» riscritta in ${rel}.`, `Section «${heading}» rewritten in ${rel}.`)
	};
}

/* ------------------------------------------------------------- lettura --- */

export function listDiaryMonths(root: string, manifest: ProjectDocsManifest): string[] {
	try {
		return readdirSync(join(root, manifest.diaryDir))
			.filter((name) => /^\d{4}-\d{2}\.md$/.test(name))
			.sort()
			.reverse()
			.map((name) => `${manifest.diaryDir}/${name}`);
	} catch {
		return [];
	}
}

function lineCount(path: string): number {
	const text = readText(path);
	return text ? text.split(/\r?\n/).length : 0;
}

/* ---------------------------------------------------- nomi precedenti --- */

/** Nome attuale e nomi con cui la stessa cosa compare nei testi vecchi (DEC-002). */
export interface NameGroup {
	current: string;
	previous: string[];
}

/** File dei nomi precedenti: accanto ai documenti di default, modificabile a mano. */
export function namesRel(manifest: ProjectDocsManifest): string {
	return `${dirname(defaultManifest(manifest.storage).docs.scopo)}/nomi.md`;
}

/** Righe `- Nome attuale: nome vecchio, altro nome`. */
export function parseNames(md: string): NameGroup[] {
	const groups: NameGroup[] = [];
	for (const line of md.split(/\r?\n/)) {
		const match = /^\s*[-*]\s+([^:]+):\s*(.+)$/.exec(line.replace(/[*`]{1,2}([^*`]+)[*`]{1,2}/g, "$1"));
		if (!match) continue;
		const previous = match[2].split(",").map((name) => name.trim()).filter(Boolean);
		if (previous.length > 0) groups.push({ current: match[1].trim(), previous });
	}
	return groups;
}

/** Aggiunge nomi precedenti senza togliere quelli gia' scritti. */
export function addNames(root: string, manifest: ProjectDocsManifest, current: string, previous: string[]): string {
	const rel = namesRel(manifest);
	const full = join(root, rel);
	const lines = (readText(full) ?? tr("# Nomi precedenti\n", "# Previous names\n")).replace(/\s+$/, "").split(/\r?\n/);
	const at = lines.findIndex((line) => parseNames(line)[0]?.current.toLowerCase() === current.toLowerCase());
	const known = at === -1 ? [] : parseNames(lines[at])[0].previous;
	const names = [...known];
	for (const name of previous) {
		if (![current, ...names].some((existing) => existing.toLowerCase() === name.toLowerCase())) names.push(name);
	}
	const row = `- ${at === -1 ? current : parseNames(lines[at])[0].current}: ${names.join(", ")}`;
	if (at === -1) {
		if (lines.length === 1) lines.push("");
		lines.push(row);
	} else {
		lines[at] = row;
	}
	writeAtomic(full, `${lines.join("\n")}\n`);
	return rel;
}

/* ---------------------------------------------------- validita' (DEC-003) */

export interface Validity {
	scope?: string;
	review?: string;
	/** Data di riesame gia' passata. */
	reviewDue?: boolean;
	supersededBy?: string;
	/** Frase del testo che parla di superamento: puo' riguardare solo un punto. */
	supersededNote?: string;
}

const SCOPE_TAG = /\[(?:vale per|applies to):\s*([^\]]+)\]/i;
const REVIEW_TAG = /\[(?:riesaminare|review):\s*([^\]]+)\]/i;
const SUPERSEDED_TAG = /\[(?:superata da|superseded by):\s*([^\]]+)\]/i;
/** Annotazioni scritte a mano prima dei marcatori: «superato da S11-R1». */
const SUPERSEDED_PROSE = /\b(?:superat[oa]|sostituit[oa]) d(?:a|al|alla|allo|ai)\b[^.;|)]*|\bsuperseded by\b[^.;|)]*/i;

export function validityOf(text: string, now = new Date()): Validity {
	const validity: Validity = {};
	const scope = SCOPE_TAG.exec(text)?.[1].trim();
	const review = REVIEW_TAG.exec(text)?.[1].trim();
	const superseded = SUPERSEDED_TAG.exec(text)?.[1].trim();
	const note = superseded ? undefined : SUPERSEDED_PROSE.exec(text)?.[0].replace(/[*`]/g, "").trim().slice(0, 160);
	if (scope) validity.scope = scope;
	if (review) {
		validity.review = review;
		const date = /^\d{4}-\d{2}-\d{2}/.exec(review)?.[0];
		if (date && date <= isoDate(now)) validity.reviewDue = true;
	}
	if (superseded) validity.supersededBy = superseded;
	if (note) validity.supersededNote = note;
	return validity;
}

/** Marcatori da aggiungere in coda a un testo. */
export function validityTags(input: { scope?: string; review?: string; supersededBy?: string }, now = new Date()): string {
	const clean = (value: string | undefined) => value?.replace(/[[\]\r\n]+/g, " ").trim();
	const scope = clean(input.scope);
	const review = clean(input.review);
	const superseded = clean(input.supersededBy);
	const tags: string[] = [];
	if (scope) tags.push(tr(`[vale per: ${scope}]`, `[applies to: ${scope}]`));
	if (review) tags.push(tr(`[riesaminare: ${review}]`, `[review: ${review}]`));
	if (superseded) tags.push(tr(`[superata da: ${superseded}, ${isoDate(now)}]`, `[superseded by: ${superseded}, ${isoDate(now)}]`));
	return tags.join(" ");
}

/* ------------------------------------------------------------- ricerca --- */

export interface SearchHit extends Validity {
	rel: string;
	line: number;
	section: string;
	text: string;
	/** Nome precedente (o attuale) che ha prodotto il risultato al posto di quello cercato. */
	via?: string;
}

const DECISION_FILE = /(decision|(?:^|\/)adrs?\/|requisit|requirement)/i;

/** Decisioni e requisiti tenuti fuori dai documenti del diario (DEC-001). */
export function decisionFiles(root: string, manifest: ProjectDocsManifest): string[] {
	return existingDocFiles(root, manifest, 400).filter((rel) => DECISION_FILE.test(rel));
}

function fold(text: string): string {
	return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Nome intero: «lane» non deve valere dentro «planet». */
function hasName(text: string, name: string): boolean {
	return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(fold(name))}(?![\\p{L}\\p{N}_])`, "u").test(text);
}

/** Parole di domanda: non dicono cosa si cerca e alzerebbero la soglia. */
const QUESTION_WORDS = new Set(
	"perche come cosa quando quale quali dove chi che per con non del della dei delle the and for why how what when which where who did not was are".split(" ")
);

interface SearchTerm {
	matches(text: string): boolean;
	/** Altri nomi della stessa cosa, provati solo se il termine cercato manca. */
	others: string[];
}

function searchTerms(query: string, names: readonly NameGroup[]): SearchTerm[] {
	let rest = fold(query);
	const byName = new Map<string, Set<string>>();
	for (const group of names) {
		const all = [group.current, ...group.previous];
		for (const name of all) {
			if (!hasName(rest, name)) continue;
			// Un nome vecchio puo' valere per piu' cose: si cercano tutte.
			const others = byName.get(name) ?? new Set<string>();
			for (const other of all) if (fold(other) !== fold(name)) others.add(other);
			byName.set(name, others);
		}
	}
	const terms: SearchTerm[] = [];
	for (const [name, others] of [...byName].sort((a, b) => b[0].length - a[0].length)) {
		rest = rest.replaceAll(fold(name), " ");
		terms.push({ matches: (text) => hasName(text, name), others: [...others] });
	}
	const words = new Set(rest.split(/[^\p{L}\p{N}_-]+/u).filter((word) => word.length >= 3 && !QUESTION_WORDS.has(word)));
	for (const word of words) terms.push({ matches: (text) => text.includes(word), others: [] });
	return terms;
}

const MAX_HITS_PER_SECTION = 3;

/**
 * Ricerca per parole in diario, documenti, decisioni e requisiti. Restano le
 * righe con almeno meta' dei termini, dalla piu' pertinente; a parita' vince
 * quella piu' in basso, che nei registri e' di solito la piu' recente.
 */
export function searchDocs(root: string, manifest: ProjectDocsManifest, query: string, limit = 20, now = new Date()): SearchHit[] {
	const terms = searchTerms(query, parseNames(readText(join(root, namesRel(manifest))) ?? ""));
	if (terms.length === 0) return [];
	const required = Math.ceil(terms.length / 2);
	const months = new Set(listDiaryMonths(root, manifest));
	const files = [...new Set([...DOC_ROLES.map((role) => manifest.docs[role]), ...decisionFiles(root, manifest), ...months])];
	const hits: { hit: SearchHit; score: number; sectionKey: string }[] = [];
	for (const rel of files) {
		const text = readText(join(root, rel));
		if (!text) continue;
		const lines = text.split(/\r?\n/);
		for (const section of splitSections(lines)) {
			const heading = fold(section.heading);
			const bodyStart = section.level > 0 ? section.start + 1 : section.start;
			// Lo stato di una decisione sta in testa alla sezione. Nel diario la
			// sezione e' un giorno: le sue righe non si riguardano fra loro.
			const lead = months.has(rel)
				? ""
				: lines.slice(bodyStart, section.end).filter((line) => line.trim() && !line.trimStart().startsWith("|")).slice(0, 4)
					.filter((line) => /^\W*(?:stato|esito|status|outcome)\b/i.test(line)).join("\n");
			for (let index = bodyStart; index < section.end; index++) {
				const line = lines[index];
				if (!line.trim()) continue;
				const body = fold(line);
				const scope = `${heading} ${body}`;
				let score = 0;
				let inBody = false;
				let via: string | undefined;
				for (const term of terms) {
					if (term.matches(scope)) {
						score += 1;
						if (term.matches(body)) inBody = true;
						continue;
					}
					const other = term.others.find((name) => hasName(scope, name));
					if (other === undefined) continue;
					score += 1;
					via ??= other;
					if (hasName(body, other)) inBody = true;
				}
				if (score < required) continue;
				hits.push({
					hit: {
						rel,
						line: index + 1,
						section: section.heading,
						text: line.trim().slice(0, 300),
						...(via ? { via } : {}),
						...validityOf(`${section.heading}\n${lead}`, now),
						...validityOf(line, now)
					},
					score: score + (inBody ? 0.5 : 0),
					sectionKey: `${rel}#${section.start}`
				});
			}
		}
	}
	const perSection = new Map<string, number>();
	return hits
		.sort((a, b) => b.score - a.score || (a.hit.rel === b.hit.rel ? b.hit.line - a.hit.line : 0))
		.filter(({ sectionKey }) => {
			const count = perSection.get(sectionKey) ?? 0;
			perSection.set(sectionKey, count + 1);
			return count < MAX_HITS_PER_SECTION;
		})
		.slice(0, limit)
		.map(({ hit }) => hit);
}

export function describeHit(hit: SearchHit): string {
	const notes: string[] = [];
	if (hit.supersededBy) notes.push(tr(`SUPERATA: ${hit.supersededBy}`, `SUPERSEDED: ${hit.supersededBy}`));
	else if (hit.supersededNote) notes.push(tr(`nel testo: «${hit.supersededNote}»`, `in the text: «${hit.supersededNote}»`));
	if (hit.reviewDue) notes.push(tr(`DA RIESAMINARE dal ${hit.review}`, `REVIEW DUE since ${hit.review}`));
	else if (hit.review) notes.push(tr(`riesaminare: ${hit.review}`, `review: ${hit.review}`));
	if (hit.scope) notes.push(tr(`vale per: ${hit.scope}`, `applies to: ${hit.scope}`));
	if (hit.via) notes.push(tr(`trovata col nome «${hit.via}»`, `found under the name «${hit.via}»`));
	return `${hit.rel}:${hit.line} [${hit.section || "-"}] ${hit.text}${notes.length > 0 ? `\n    ↳ ${notes.join(" · ")}` : ""}`;
}

/* ---------------------------------------------------------- annotazione --- */

export interface AnnotateInput {
	/** Ruolo gia' risolto in percorso, o file di decisioni. */
	rel: string;
	/** Parole che individuano un solo paragrafo o titolo. */
	query: string;
	tags: string;
}

/**
 * Aggiunge marcatori in coda a una decisione esistente, senza riscriverla
 * (DEC-003). Il testo deve individuare una sola riga: nel dubbio non scrive.
 */
export function annotateDecision(root: string, input: AnnotateInput, state: ProjectDocsState): { ok: boolean; message: string } {
	const full = join(root, input.rel);
	const text = readText(full);
	if (text === null) return { ok: false, message: tr(`${input.rel} non esiste.`, `${input.rel} does not exist.`) };
	const lines = text.split(/\r?\n/);
	const wanted = fold(input.query).replace(/\s+/g, " ").trim();
	const found = lines.flatMap((line, index) => (fold(line).replace(/\s+/g, " ").includes(wanted) ? [index] : []));
	if (found.length !== 1) {
		return {
			ok: false,
			message: tr(
				`Il testo indicato compare in ${found.length} righe di ${input.rel}: serve un estratto che ne individui una sola.`,
				`The given text matches ${found.length} lines of ${input.rel}: use an excerpt that identifies exactly one.`
			)
		};
	}
	const at = found[0];
	if (lines[at].trimStart().startsWith("|")) {
		return {
			ok: false,
			message: tr(
				"La riga e' in una tabella: aggiorna il suo stato direttamente nel file.",
				"The line is in a table: update its status directly in the file."
			)
		};
	}
	// L'impronta segue la nota solo se la sezione era ancora quella dell'agente.
	const owned = splitSections(lines).flatMap((section) => {
		if (section.level === 0) return [];
		const range = findSection(lines, section.heading);
		const key = fpKey(input.rel, section.heading);
		return range && at >= range.bodyStart && at < range.end && state.fingerprints[key] === fingerprint(lines.slice(range.bodyStart, range.end).join("\n"))
			? [{ key, range }]
			: [];
	});
	lines[at] = `${lines[at].replace(/\s+$/, "")} ${input.tags}`;
	for (const { key, range } of owned) state.fingerprints[key] = fingerprint(lines.slice(range.bodyStart, range.end).join("\n"));
	writeAtomic(full, lines.join("\n"));
	return { ok: true, message: tr(`Annotata ${input.rel}:${at + 1}.`, `Annotated ${input.rel}:${at + 1}.`) };
}

/* --------------------------------------------------------------- fonti --- */

function agentDir(): string {
	const env = process.env.PI_CODING_AGENT_DIR;
	return env && env.trim() ? env : join(homedir(), ".omp", "agent");
}

function sameDir(a: string, b: string): boolean {
	const norm = (p: string) => toPosix(p).replace(/\/+$/, "").toLowerCase();
	return norm(a) === norm(b);
}

function firstLine(path: string): string {
	let fd: number | null = null;
	try {
		fd = openSync(path, "r");
		const buf = Buffer.alloc(4096);
		const read = readSync(fd, buf, 0, buf.length, 0);
		return buf.subarray(0, read).toString("utf8").split("\n")[0] ?? "";
	} catch {
		return "";
	} finally {
		if (fd !== null) closeSync(fd);
	}
}

export interface SessionFileInfo {
	path: string;
	id: string;
	date: string;
}

/** Transcript `.jsonl` di omp per questa cartella: sola lettura, dal piu' recente. */
export function sessionFilesFor(root: string, limit = 60): SessionFileInfo[] {
	const sessionsRoot = join(agentDir(), "sessions");
	const out: (SessionFileInfo & { mtime: number })[] = [];
	let folders: string[] = [];
	try {
		folders = readdirSync(sessionsRoot);
	} catch {
		return [];
	}
	for (const folder of folders) {
		const dir = join(sessionsRoot, folder);
		let files: string[] = [];
		try {
			files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
		} catch {
			continue;
		}
		for (const file of files) {
			const path = join(dir, file);
			const header = firstLine(path);
			if (!header.includes('"cwd"')) continue;
			try {
				const parsed = JSON.parse(header) as { id?: string; cwd?: string; timestamp?: string };
				if (!parsed.cwd || !sameDir(parsed.cwd, root)) continue;
				out.push({
					path: toPosix(path),
					id: parsed.id ?? file.replace(/\.jsonl$/, ""),
					date: (parsed.timestamp ?? "").slice(0, 10),
					mtime: statSync(path).mtimeMs
				});
			} catch {
				continue;
			}
		}
	}
	return out
		.sort((a, b) => b.mtime - a.mtime)
		.slice(0, limit)
		.map(({ path, id, date }) => ({ path, id, date }));
}

export interface HistoryPrompt {
	date: string;
	sessionId: string;
	prompt: string;
}

/**
 * Prompt dell'utente per questa cartella da `history.db` di omp, in sola
 * lettura. Usa `bun:sqlite` (omp gira su Bun); fuori da Bun non c'e' e si
 * restituisce un elenco vuoto.
 */
export async function historyPromptsFor(root: string, limit = 200): Promise<HistoryPrompt[]> {
	const dbPath = join(agentDir(), "history.db");
	if (!existsSync(dbPath)) return [];
	try {
		const mod = (await import("bun:sqlite" as string)) as {
			Database: new (path: string, opts: { readonly: boolean }) => {
				query: (sql: string) => { all: (...args: unknown[]) => unknown[] };
				close: () => void;
			};
		};
		const db = new mod.Database(dbPath, { readonly: true });
		try {
			const slash = toPosix(root);
			const back = slash.replace(/\//g, "\\");
			const rows = db
				.query(
					"SELECT prompt, created_at, session_id FROM history WHERE (cwd = ?1 OR cwd = ?2 OR replace(cwd, '\\', '/') = ?1) AND prompt NOT LIKE '/%' ORDER BY created_at ASC LIMIT ?3"
				)
				.all(slash, back, limit) as { prompt: string; created_at: number; session_id: string | null }[];
			return rows.map((r) => ({
				date: new Date((r.created_at > 1e12 ? r.created_at : r.created_at * 1000)).toISOString().slice(0, 10),
				sessionId: (r.session_id ?? "").slice(0, 8),
				prompt: String(r.prompt).replace(/\s+/g, " ").slice(0, 240)
			}));
		} finally {
			db.close();
		}
	} catch {
		return [];
	}
}

/** Documentazione gia' presente nel progetto (radice e docs/), esclusi i file del diario. */
export function existingDocFiles(root: string, manifest: ProjectDocsManifest, limit = 60): string[] {
	const own = new Set([...DOC_ROLES.map((r) => manifest.docs[r]), ...listDiaryMonths(root, manifest)].map((p) => p.toLowerCase()));
	const out: string[] = [];
	const push = (rel: string) => {
		if (!own.has(rel.toLowerCase()) && !out.includes(rel)) out.push(rel);
	};
	try {
		for (const name of readdirSync(root)) {
			if (/\.(md|markdown|txt)$/i.test(name) && statSync(join(root, name)).isFile()) push(name);
		}
	} catch {
		// radice illeggibile
	}
	const walk = (rel: string, depth: number) => {
		if (depth > 2 || out.length >= limit) return;
		let names: string[] = [];
		try {
			names = readdirSync(join(root, rel));
		} catch {
			return;
		}
		for (const name of names) {
			const child = `${rel}/${name}`;
			if (child === manifest.diaryDir) continue;
			let isDir = false;
			try {
				isDir = statSync(join(root, child)).isDirectory();
			} catch {
				continue;
			}
			if (isDir) walk(child, depth + 1);
			else if (/\.(md|markdown)$/i.test(name)) push(child);
		}
	};
	walk("docs", 0);
	return out;
}

export interface GitSummary {
	commits: number;
	first?: string;
	last?: string;
}

export function gitSummary(root: string): GitSummary | null {
	try {
		const count = execFileSync("git", ["rev-list", "--count", "HEAD"], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
			windowsHide: true
		}).trim();
		const dates = execFileSync("git", ["log", "--format=%cs", "--reverse"], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
			windowsHide: true,
			maxBuffer: 16 * 1024 * 1024
		})
			.trim()
			.split("\n")
			.filter(Boolean);
		return { commits: Number(count) || 0, first: dates[0], last: dates[dates.length - 1] };
	} catch {
		return null;
	}
}

/* -------------------------------------------------------- cambio storage */

/**
 * Sposta i file del diario fra `docs/` (versionati) e `.omp/progetto/`
 * (fuori da git). I documenti mappati su file gia' esistenti (es.
 * `docs/DECISIONS.md`) restano dove sono: sono dell'utente.
 */
export function switchStorage(root: string, target: DocsStorage): { moved: string[]; manifest: ProjectDocsManifest } {
	const { manifest: current } = loadManifest(root);
	const fromDefaults = defaultManifest(current.storage);
	const toDefaults = defaultManifest(target);
	const next: ProjectDocsManifest = { ...current, storage: target, docs: { ...current.docs } };
	const moved: string[] = [];
	const move = (fromRel: string, toRel: string) => {
		const from = join(root, fromRel);
		const to = join(root, toRel);
		if (!existsSync(from) || existsSync(to)) return;
		mkdirSync(dirname(to), { recursive: true });
		renameSync(from, to);
		moved.push(`${fromRel} -> ${toRel}`);
	};
	for (const role of DOC_ROLES) {
		if (current.docs[role] === fromDefaults.docs[role]) {
			move(current.docs[role], toDefaults.docs[role]);
			next.docs[role] = toDefaults.docs[role];
		}
	}
	move(namesRel(current), namesRel(next));
	if (current.diaryDir === fromDefaults.diaryDir) {
		for (const rel of listDiaryMonths(root, current)) {
			move(rel, `${toDefaults.diaryDir}/${rel.slice(rel.lastIndexOf("/") + 1)}`);
		}
		next.diaryDir = toDefaults.diaryDir;
	}
	writeAtomic(join(root, MANIFEST_REL), `${JSON.stringify(next, null, 2)}\n`);
	ensureOmpIgnore(root, target === "local" ? ["progetto-stato.json", "progetto/", "progetto.json"] : ["progetto-stato.json"]);
	if (target === "repo") removeOmpIgnoreEntries(root, ["progetto/", "progetto.json"]);
	return { moved, manifest: next };
}

function removeOmpIgnoreEntries(root: string, entries: string[]): void {
	const path = join(root, ".omp", ".gitignore");
	const existing = readText(path);
	if (!existing) return;
	const kept = existing.split(/\r?\n/).filter((l) => !entries.includes(l.trim()) && !entries.includes(l.trim().replace(/^\//, "")));
	writeAtomic(path, kept.join("\n"));
}

/* ------------------------------------------------------------- prompt --- */

export function initPrompt(info: {
	init: InitResult;
	docs: string[];
	git: GitSummary | null;
	sessions: number;
	prompts: number;
}): string {
	const hasMaterial = info.docs.length > 0 || (info.git?.commits ?? 0) > 3 || info.sessions > 0;
	const mapped = Object.entries(info.init.mapped)
		.map(([role, rel]) => `${role} -> ${rel}`)
		.join(", ");
	const storage = info.init.manifest.storage === "local";
	const lines = [
		tr("[Diario di progetto · inizializzazione]", "[Project journal · initialization]"),
		tr(
			`Ho creato la struttura del diario (${storage ? "fuori da git, in .omp/progetto/" : "versionata, in docs/diario e docs/progetto"}).` +
				(mapped ? ` Documenti esistenti usati al posto dei nuovi: ${mapped}.` : ""),
			`I created the journal structure (${storage ? "outside git, in .omp/progetto/" : "versioned, in docs/diario and docs/progetto"}).` +
				(mapped ? ` Existing documents used instead of new ones: ${mapped}.` : "")
		),
		""
	];
	if (hasMaterial) {
		lines.push(
			tr(
				"Il progetto ha gia' materiale: ricava le informazioni da li', senza farmi domande se non per cio' che resta davvero ambiguo.",
				"The project already has material: derive the information from it, and only ask me questions for what stays genuinely ambiguous."
			),
			tr(
				"1. Chiama project_docs con action 'sources' per l'elenco: documentazione esistente, riepilogo git, sessioni passate e prompt di history.db.",
				"1. Call project_docs with action 'sources' for the list: existing documentation, git summary, past sessions and history.db prompts."
			),
			tr(
				"2. Leggi README, AGENTS.md, docs/, CHANGELOG; usa `git log --stat` (a blocchi) per tappe e svolte; dai prompt di history.db e, solo dove servono dettagli, dai transcript .jsonl (cerca con grep, non leggerli interi) ricava decisioni e motivi.",
				"2. Read README, AGENTS.md, docs/, CHANGELOG; use `git log --stat` (in chunks) for milestones and turning points; from history.db prompts and, only where details are needed, from .jsonl transcripts (search with grep, never read them whole) derive decisions and reasons."
			),
			tr(
				"3. I file di omp (history.db, sessioni .jsonl, ~/.omp) sono in SOLA LETTURA: non modificarli mai.",
				"3. omp files (history.db, .jsonl sessions, ~/.omp) are READ-ONLY: never modify them."
			),
			tr(
				"4. Compila con project_docs update i documenti scopo, uso, decisioni, storia, domande-aperte (sezioni brevi, linguaggio semplice, ogni affermazione con la fonte: [commit abc1234] o [sessione 1a2b3c4d]); cio' che non trovi o non e' chiaro va in domande-aperte.",
				"4. Fill the purpose, usage, decisions, history and open-questions documents with project_docs update (short sections, plain language, every claim with its source: [commit abc1234] or [session 1a2b3c4d]); anything you cannot find or that is unclear goes into open questions."
			),
			tr(
				"5. Nei documenti mappati su file gia' esistenti aggiungi solo cio' che manca (mode append), non riscrivere il testo dell'utente.",
				"5. In documents mapped to existing files only add what is missing (mode append), never rewrite the user's text."
			),
			tr(
				"6. Scrivi nel diario (doc 'diario') una voce per le tappe principali gia' avvenute e una per l'inizializzazione di oggi.",
				"6. Write into the journal (doc 'diario') one entry for the main milestones already reached and one for today's initialization."
			),
			tr(
				"7. Alla fine riassumi in poche righe cosa hai scritto e cosa e' rimasto in domande-aperte.",
				"7. At the end summarize in a few lines what you wrote and what stayed in open questions."
			)
		);
	} else {
		lines.push(
			tr(
				"Il progetto e' nuovo o quasi vuoto: fammi un'INTERVISTA breve per compilare i documenti.",
				"The project is new or almost empty: run a short INTERVIEW to fill the documents."
			),
			tr(
				"- Una domanda per messaggio, in linguaggio semplice; aspetta la mia risposta prima della successiva. Massimo 6-8 domande.",
				"- One question per message, in plain language; wait for my answer before the next one. At most 6-8 questions."
			),
			tr(
				"- Copri: a cosa serve e per chi, cosa NON deve fare, come lo usera' chi lo usa, scelte gia' fatte (tecnologie, vincoli) e perche', dubbi aperti.",
				"- Cover: what it is for and for whom, what it must NOT do, how its users will use it, choices already made (technologies, constraints) and why, open doubts."
			),
			tr(
				"- Dopo ogni risposta aggiorna subito il documento giusto con project_docs update (fonte: la sessione corrente).",
				"- After each answer update the right document right away with project_docs update (source: the current session)."
			),
			tr(
				"- Alla fine scrivi una voce nel diario (doc 'diario') e riassumi cosa hai registrato.",
				"- At the end write a journal entry (doc 'diario') and summarize what you recorded."
			)
		);
	}
	if (info.init.manifestIgnored) {
		lines.push(
			"",
			tr(
				"Nota: .omp/progetto.json e' ignorato da git in questo repository, quindi le mappature restano solo su questa macchina; dimmelo in una riga.",
				"Note: .omp/progetto.json is gitignored in this repository, so the mappings stay on this machine only; tell me in one line."
			)
		);
	}
	return lines.join("\n");
}

export function updatePrompt(): string {
	return [
		tr("[Diario di progetto · aggiornamento]", "[Project journal · update]"),
		tr(
			"Aggiorna adesso diario e documenti di progetto con project_docs update in base a questa sessione (e ai commit recenti se servono):",
			"Update the journal and project documents now with project_docs update based on this session (and recent commits if needed):"
		),
		tr(
			"- nel diario (doc 'diario') 1-5 righe: cosa e' cambiato, cosa si e' deciso e perche' (con le mie parole tra virgolette se ci sono), cosa resta aperto;",
			"- in the journal (doc 'diario') 1-5 lines: what changed, what was decided and why (quoting my words when useful), what is still open;"
		),
		tr(
			"- nei documenti solo cio' che e' durevole; ogni riga con la fonte; se nulla di durevole e' successo dillo e non scrivere niente.",
			"- in the documents only what is durable; every line with its source; if nothing durable happened, say so and write nothing."
		)
	].join("\n");
}

export function askPrompt(question: string): string {
	return [
		tr("[Diario di progetto · domanda]", "[Project journal · question]"),
		tr(
			`Rispondi usando il diario e i documenti di progetto (project_docs search/read), citando le fonti: ${question}`,
			`Answer using the project journal and documents (project_docs search/read), citing the sources: ${question}`
		),
		tr(
			"Se la risposta non c'e', dillo e proponi di aggiungerla a domande-aperte.",
			"If the answer is not there, say so and offer to add it to open questions."
		)
	].join("\n");
}

/* ------------------------------------------------------------ superficie */

interface ZodType {
	optional(): ZodType;
	describe(text: string): ZodType;
}

interface ZodBuilder {
	object(shape: Record<string, ZodType>): ZodType;
	string(): ZodType;
	boolean(): ZodType;
	enum(values: readonly string[]): ZodType;
}

interface ToolContext {
	cwd?: string;
	sessionManager?: {
		getCwd?: () => string;
		getSessionId?: () => string;
	};
}

interface ToolResult {
	content: { type: "text"; text: string }[];
	details?: Record<string, unknown>;
	isError?: boolean;
}

interface ToolDefinition<TParams> {
	name: string;
	label: string;
	description: string;
	parameters: ZodType;
	approval: "read" | "write" | "exec";
	execute(
		toolCallId: string,
		params: TParams,
		signal: AbortSignal | undefined,
		onUpdate: unknown,
		ctx: ToolContext | undefined
	): Promise<ToolResult>;
}

interface CommandContext {
	cwd?: string;
	ui?: { notify?: (message: string, level: "info" | "error" | "warning") => void };
	sessionManager?: { getCwd?: () => string; getSessionId?: () => string };
}

export interface StudioDocsApi {
	zod: ZodBuilder;
	registerTool<TParams>(definition: ToolDefinition<TParams>): void;
	registerCommand?(name: string, command: { description: string; handler: (args: string, ctx: CommandContext) => Promise<void> }): void;
	on?(event: "before_agent_start", handler: (event: { systemPrompt: string[] }, ctx: { cwd?: string }) => unknown): void;
	on?(event: "agent_end", handler: (event: unknown, ctx?: { cwd?: string; sessionManager?: { getCwd?: () => string } }) => unknown): void;
	sendUserMessage?(content: string): void;
	sendMessage?(message: string, options?: { triggerTurn?: boolean }): void;
}

export interface ProjectDocsParams {
	action: "list" | "read" | "search" | "update" | "annotate" | "names" | "sources" | "init";
	doc?: string;
	section?: string;
	query?: string;
	text?: string;
	mode?: UpdateMode;
	source?: string;
	force?: boolean;
	storage?: DocsStorage;
	scope?: string;
	review?: string;
	supersededBy?: string;
}

export const PROJECT_DOCS_DESCRIPTION =
	"Project journal and documents kept by OMP Studio: a monthly journal (doc 'diario') and thematic docs " +
	"'scopo' (purpose), 'uso' (usage), 'decisioni' (decisions and why), 'storia' (history), 'domande-aperte' (open questions). " +
	"Actions: list; read (doc, optional section; doc 'diario' or 'diario:YYYY-MM'); search (query: a few specific words; covers journal, docs, decision and requirement files, matches old names too, and flags superseded, expired or limited decisions); " +
	"update (doc, text, mode append|add_section|replace_section, section, source; for a decision with limits add scope and/or review); annotate (doc: a document or a decision file path from search, query: excerpt identifying one line, plus scope, review and/or supersededBy: adds a note, never rewrites history); names (query: current name, text: earlier names separated by commas); sources (existing docs, git summary, past sessions, history.db prompts: read-only); init (create structure). " +
	"You maintain them yourself without asking: at the end of a task with durable content add 1-5 journal lines (what changed, what was decided and why, quoting the user's words when useful, what is still open) and update the relevant docs. " +
	"Skip trivial sessions. Every line must cite its source: 'sessione <id>' (default: current session) or 'commit <sha>'. " +
	"In the journal, start each line with [work Short descriptive title] or [lavoro Titolo breve] in the user's language. Reuse an existing title only when continuing unfinished work; use a distinct title for a later fix or rework. Cite related commits inline as [commit <sha>] when known. " +
	"Before proposing or reopening a choice, search it: do not offer again what was already rejected unless something changed, and say so. " +
	"When a new decision replaces an old one, annotate the old one with supersededBy. When something is renamed, record it with names. " +
	"Prefer append; replace_section refuses sections edited by hand by the user: then show the user what you want to change and use force: true only after they agree or when they explicitly asked for that change. " +
	"Write in the user's language, plain words, short sections. Never write omp's own files (~/.omp, history.db, session .jsonl).";

function textResult(text: string, details?: Record<string, unknown>): ToolResult {
	return details ? { content: [{ type: "text", text }], details } : { content: [{ type: "text", text }] };
}

function errorResult(text: string): ToolResult {
	return { content: [{ type: "text", text }], isError: true };
}

function asRole(doc: string | undefined): DocRole | null {
	const value = (doc ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
	const aliases: Record<string, DocRole> = {
		purpose: "scopo",
		usage: "uso",
		decisions: "decisioni",
		history: "storia",
		"open-questions": "domande-aperte",
		domande: "domande-aperte"
	};
	if ((DOC_ROLES as readonly string[]).includes(value)) return value as DocRole;
	return aliases[value] ?? null;
}

function sectionText(text: string, section: string | undefined): string | null {
	if (!section) return text;
	const lines = text.split(/\r?\n/);
	const found = findSection(lines, section);
	return found ? lines.slice(found.start, found.end).join("\n") : null;
}

/** Esegue un'azione del tool. Esportata per i test. */
export async function runProjectDocs(cwd: string, params: ProjectDocsParams, sessionId?: string, now = new Date()): Promise<ToolResult> {
	const root = resolveProjectRoot(cwd);
	const action = params.action ?? "list";
	const { manifest, source } = loadManifest(root);

	if (action === "init") {
		const init = initProject(root, params.storage === "local" ? "local" : "repo", now);
		return textResult(
			tr(
				`Diario inizializzato. Creati: ${init.created.join(", ") || "nessun file nuovo"}.` +
					(Object.keys(init.mapped).length ? ` Mappati: ${JSON.stringify(init.mapped)}.` : "") +
					(init.manifestIgnored ? " Attenzione: .omp/progetto.json e' ignorato da git." : ""),
				`Project journal initialized. Created: ${init.created.join(", ") || "no new files"}.` +
					(Object.keys(init.mapped).length ? ` Mapped: ${JSON.stringify(init.mapped)}.` : "") +
					(init.manifestIgnored ? " Warning: .omp/progetto.json is gitignored." : "")
			),
			{ manifest: init.manifest, created: init.created }
		);
	}

	if (action === "sources") {
		const sessions = sessionFilesFor(root);
		const prompts = await historyPromptsFor(root);
		const docs = existingDocFiles(root, manifest);
		const git = gitSummary(root);
		const lines = [
			tr(`Radice: ${toPosix(root)}`, `Root: ${toPosix(root)}`),
			tr(
				`Documentazione esistente (${docs.length}): ${docs.join(", ") || "nessuna"}`,
				`Existing documentation (${docs.length}): ${docs.join(", ") || "none"}`
			),
			git
				? tr(
						`Git: ${git.commits} commit (${git.first ?? "?"} -> ${git.last ?? "?"})`,
						`Git: ${git.commits} commits (${git.first ?? "?"} -> ${git.last ?? "?"})`
					)
				: tr("Git: non disponibile", "Git: not available"),
			tr(
				`Sessioni omp per questa cartella (${sessions.length}, sola lettura):`,
				`omp sessions for this folder (${sessions.length}, read-only):`
			),
			...sessions.slice(0, 40).map((s) => `- ${s.date} ${s.id.slice(0, 8)} ${s.path}`),
			tr(
				`Prompt dell'utente da history.db (${prompts.length}, sola lettura, dal piu' vecchio):`,
				`User prompts from history.db (${prompts.length}, read-only, oldest first):`
			),
			...prompts.map((p) => tr(`- ${p.date} [sessione ${p.sessionId}] ${p.prompt}`, `- ${p.date} [session ${p.sessionId}] ${p.prompt}`))
		];
		return textResult(lines.join("\n"), { docs, git, sessions: sessions.length, prompts: prompts.length });
	}

	if (source === "none") {
		return errorResult(
			tr(
				"Il diario di progetto non e' ancora attivo qui. L'utente puo' avviarlo con /diario init (o tu con action 'init' se te lo chiede).",
				"The project journal is not active here yet. The user can start it with /diario init (or you with action 'init' if they ask)."
			)
		);
	}

	switch (action) {
		case "list": {
			const docs = DOC_ROLES.map((role) => {
				const rel = manifest.docs[role];
				return tr(`- ${role}: ${rel} (${lineCount(join(root, rel))} righe)`, `- ${role}: ${rel} (${lineCount(join(root, rel))} lines)`);
			});
			const months = listDiaryMonths(root, manifest);
			return textResult(
				[
					tr(
						`Diario di progetto (${manifest.storage === "local" ? "fuori da git" : "versionato"}):`,
						`Project journal (${manifest.storage === "local" ? "outside git" : "versioned"}):`
					),
					...docs,
					tr(
						`- diario: ${months.length ? months.join(", ") : `${manifest.diaryDir} (vuoto)`}`,
						`- journal: ${months.length ? months.join(", ") : `${manifest.diaryDir} (empty)`}`
					)
				].join("\n"),
				{ manifest, months }
			);
		}
		case "read": {
			const doc = (params.doc ?? "").trim();
			let rel: string | null = null;
			if (/^diario(:\d{4}-\d{2})?$/i.test(doc)) {
				const month = doc.split(":")[1];
				rel = month ? `${manifest.diaryDir}/${month}.md` : diaryRelFor(manifest, now);
			} else {
				const role = asRole(doc);
				if (!role)
					return errorResult(
						tr(
							`Documento sconosciuto '${doc}'. Usa uno di: ${DOC_ROLES.join(", ")}, diario, diario:YYYY-MM.`,
							`Unknown document '${doc}'. Use one of: ${DOC_ROLES.join(", ")}, diario, diario:YYYY-MM.`
						)
					);
				rel = manifest.docs[role];
			}
			const text = readText(join(root, rel));
			if (text === null) return errorResult(tr(`${rel} non esiste ancora.`, `${rel} does not exist yet.`));
			const part = sectionText(text, params.section);
			if (part === null)
				return errorResult(
					tr(`Sezione '${params.section}' non trovata in ${rel}.`, `Section '${params.section}' not found in ${rel}.`)
				);
			return textResult(`${rel}\n\n${part}`);
		}
		case "search": {
			const query = (params.query ?? "").trim();
			if (!query) return errorResult(tr("Errore: 'query' e' obbligatorio.", "Error: 'query' is required."));
			const hits = searchDocs(root, manifest, query, 20, now);
			if (hits.length === 0)
				return textResult(tr(`Nessun risultato per «${query}».`, `No results for «${query}».`), { hits: [] });
			return textResult(hits.map(describeHit).join("\n"), { hits });
		}
		case "names": {
			const current = (params.query ?? "").trim();
			const previous = (params.text ?? "").split(",").map((name) => name.replace(/[\r\n:]+/g, " ").trim()).filter(Boolean);
			if (!current || /[:\r\n]/.test(current) || previous.length === 0)
				return errorResult(
					tr(
						"Errore: servono 'query' (nome attuale, senza due punti) e 'text' (nomi precedenti separati da virgole).",
						"Error: 'query' (current name, without colons) and 'text' (earlier names separated by commas) are required."
					)
				);
			const rel = addNames(root, manifest, current, previous);
			return textResult(
				tr(`Nomi precedenti aggiornati: ${rel}.`, `Previous names updated: ${rel}.`) + describeDocsCommit(commitDocsFiles(root, [rel], "docs: nomi")),
				{ rel }
			);
		}
		case "annotate": {
			const query = (params.query ?? "").trim();
			const tags = validityTags(params, now);
			if (query.length < 8 || !tags)
				return errorResult(
					tr(
						"Errore: servono 'query' (estratto di almeno 8 caratteri) e almeno uno fra 'scope', 'review' e 'supersededBy'.",
						"Error: 'query' (an excerpt of at least 8 characters) and at least one of 'scope', 'review' and 'supersededBy' are required."
					)
				);
			const role = asRole(params.doc);
			const rel = role ? manifest.docs[role] : toPosix((params.doc ?? "").trim());
			// Un percorso puo' essere un documento del diario (anche mappato su
			// un file esistente) o un registro di decisioni/requisiti trovato
			// dalla ricerca: `decisionFiles` esclude i file gia' mappati, quindi
			// vanno uniti i due insiemi.
			const known = role !== null
				|| DOC_ROLES.some((candidate) => manifest.docs[candidate] === rel)
				|| decisionFiles(root, manifest).includes(rel);
			if (!known)
				return errorResult(
					tr(
						`'${params.doc ?? ""}' non e' un documento di progetto ne' un file di decisioni o requisiti.`,
						`'${params.doc ?? ""}' is neither a project document nor a decision or requirement file.`
					)
				);
			const state = loadState(root);
			const outcome = annotateDecision(root, { rel, query, tags }, state);
			if (!outcome.ok) return errorResult(outcome.message);
			saveState(root, state);
			// Solo i documenti gestiti dal diario (il percorso predefinito del
			// ruolo) si committano: un file esistente mappato dall'utente puo'
			// avere modifiche non committate sue, che `commit --only` prenderebbe.
			const managed = role !== null && rel === defaultManifest(manifest.storage).docs[role];
			const commit = managed ? describeDocsCommit(commitDocsFiles(root, [rel], `docs: ${role}`)) : "";
			return textResult(outcome.message + commit, { rel });
		}
		case "update": {
			let text = (params.text ?? "").trim();
			if (!text) return errorResult(tr("Errore: 'text' e' obbligatorio.", "Error: 'text' is required."));
			const tags = validityTags({ scope: params.scope, review: params.review }, now);
			if (tags) text = `${text} ${tags}`;
			const src = normalizeSource(params.source, sessionId);
			const doc = (params.doc ?? "").trim().toLowerCase();
			if (doc === "diario" || doc === "journal") {
				// Gli UUID temporali possono avere lo stesso prefisso. Nel diario
				// serve il riferimento esatto anche se la riga cita gia' il commit.
				const entry = sessionId && (!params.source?.trim() || src.startsWith("commit "))
					? text.split(/\r?\n/).map((line) => {
						if (!line.trim() || /\[(?:sessione|session)\s+/i.test(line)) return line;
						const cited = src.startsWith("commit ") ? withSource(line, src) : line.trimEnd();
						return `${cited} [sessione ${sessionId}]`;
					}).join("\n")
					: text;
				const rel = appendDiary(root, manifest, entry, src, now);
				// Il diario e' uno solo e il commit e' path-scoped (R-MI-46):
				// a fine Nightly `git status` resta pulito e le copie avanzano.
				const commit = commitDiary(root, rel, now);
				return textResult(
					tr(`Diario aggiornato: ${rel}.`, `Journal updated: ${rel}.`) + describeDocsCommit(commit),
					{ rel, commit: commit.commit ?? null }
				);
			}
			const role = asRole(doc);
			if (!role)
				return errorResult(
					tr(
						`Documento sconosciuto '${params.doc}'. Usa uno di: ${DOC_ROLES.join(", ")}, diario.`,
						`Unknown document '${params.doc}'. Use one of: ${DOC_ROLES.join(", ")}, diario.`
					)
				);
			const state = loadState(root);
			const outcome = updateDoc(root, manifest, { role, mode: params.mode ?? "append", section: params.section, text, source: src, force: params.force }, state);
			if (outcome.ok) saveState(root, state);
			// Solo il file scritto: `updateDoc` non tocca il manifest, quindi
			// un suo commit qui trascinerebbe una modifica dell'utente (R-MI-46).
			const commit = outcome.ok ? commitDocsFiles(root, [outcome.rel], `docs: ${role}`) : null;
			return outcome.ok
				? textResult(outcome.message + (commit ? describeDocsCommit(commit) : ""), { rel: outcome.rel, commit: commit?.commit ?? null })
				: {
						content: [
							{
								type: "text",
								text: outcome.current
									? `${outcome.message}\n\n${tr("Testo attuale:", "Current text:")}\n${outcome.current}`
									: outcome.message
							}
						],
						isError: true
					};
		}
		default:
			return errorResult(tr(`Azione sconosciuta '${action}'.`, `Unknown action '${action}'.`));
	}
}

/**
 * Entrypoint dell'estensione OMP.
 */
export default function studioDocsExtension(pi: StudioDocsApi): void {
	const z = pi.zod;

	pi.registerTool<ProjectDocsParams>({
		name: "project_docs",
		label: tr("Documenti di progetto", "Project Docs"),
		description: PROJECT_DOCS_DESCRIPTION,
		parameters: z.object({
			action: z.enum(["list", "read", "search", "update", "annotate", "names", "sources", "init"]).describe("Action to perform."),
			doc: z
				.string()
				.optional()
				.describe("Document: scopo, uso, decisioni, storia, domande-aperte, or diario (diario:YYYY-MM to read a past month)."),
			section: z.string().optional().describe("Section heading (without #) for read/update."),
			query: z.string().optional().describe("Words to search for (search)."),
			text: z.string().optional().describe("Text to write (update). For the journal, one line per entry."),
			mode: z.enum(["append", "add_section", "replace_section"]).optional().describe("Update mode (default append)."),
			source: z.string().optional().describe("Source to cite: 'sessione <id>' or 'commit <sha>'. Default: current session."),
			force: z.boolean().optional().describe("Overwrite a section edited by hand: only after the user agreed."),
			scope: z.string().optional().describe("Where the decision applies: platform, branch, profile (e.g. 'Windows')."),
			review: z.string().optional().describe("When to reconsider it: YYYY-MM-DD, or a condition such as 'omp 20'."),
			supersededBy: z.string().optional().describe("annotate only: the decision that replaces this one."),
			storage: z.enum(["repo", "local"]).optional().describe("init only: 'repo' (versioned, default) or 'local' (outside git).")
		}),
		approval: "read",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const cwd = ctx?.sessionManager?.getCwd?.() ?? ctx?.cwd ?? process.cwd();
			const sessionId = ctx?.sessionManager?.getSessionId?.();
			try {
				return await runProjectDocs(cwd, params, sessionId);
			} catch (err) {
				return errorResult(
					tr(
						`Errore del diario: ${err instanceof Error ? err.message : String(err)}`,
						`Journal error: ${err instanceof Error ? err.message : String(err)}`
					)
				);
			}
		}
	});

	// Una riga nel prompt, solo dove il diario e' attivo: il resto si legge su richiesta.
	pi.on?.("before_agent_start", (event, ctx) => {
		try {
			const cwd = ctx?.cwd ?? process.cwd();
			if (!isJournalActive(resolveProjectRoot(cwd))) return undefined;
			if (event.systemPrompt.some((part) => part.includes(PROMPT_LINE))) return undefined;
			return { systemPrompt: [...event.systemPrompt, PROMPT_LINE] };
		} catch {
			return undefined;
		}
	});

	// A fine turno committa le righe di diario lasciate sporche dagli agenti,
	// che hanno scritto `docs/diario/AAAA-MM.md` con edit semplici invece del
	// tool (R-MI-60): altrimenti la cartella resta sporca e il sync fra le
	// macchine si ferma. Solo se il diario e' versionato e la sessione non e'
	// di laboratorio ne' in sola lettura. Il commit e' path-scoped
	// (`commit --only`): cio' che l'utente ha gia' in stage non viene toccato.
	if (typeof pi.on === "function") {
		const labSession = process.env.OMP_LAB_SESSION === "1";
		const readOnly = process.env.OMP_READONLY === "1" || process.env.OMP_AUTOMATION_READONLY === "1";
		if (!labSession && !readOnly) {
			pi.on("agent_end", (_event, ctx) => {
				try {
					const cwd = ctx?.sessionManager?.getCwd?.() ?? ctx?.cwd ?? process.cwd();
					const root = resolveProjectRoot(cwd);
					const { manifest, source } = loadManifest(root);
					// Senza diario attivo, o con archiviazione locale, i file
					// non sono in git: niente da committare.
					if (source === "none" || manifest.storage === "local") return;
					const files = dirtyJournalFiles(root, manifest.diaryDir);
					if (files.length === 0) return;
					commitDocsFiles(root, files, `diario: ${isoDate(new Date())}`);
				} catch {
					// L'hook non deve mai interrompere la fine del turno.
				}
			});
		}
	}

	const send = (text: string) => {
		if (typeof pi.sendUserMessage === "function") pi.sendUserMessage(text);
		else pi.sendMessage?.(text, { triggerTurn: true });
	};

	pi.registerCommand?.("diario", {
		description: tr(
			"Diario di progetto: init | aggiorna | locale | repo | <domanda>",
			"Project journal: init | update | local | repo | <question>"
		),
		handler: async (args: string, ctx: CommandContext) => {
			const cwd = ctx?.sessionManager?.getCwd?.() ?? ctx?.cwd ?? process.cwd();
			const root = resolveProjectRoot(cwd);
			const notify = (msg: string, level: "info" | "error" | "warning" = "info") => ctx?.ui?.notify?.(msg, level);
			const trimmed = (args ?? "").trim();
			const [head, ...rest] = trimmed.split(/\s+/);
			const sub = (head ?? "").toLowerCase();

			try {
				if (sub === "init" || sub === "inizializza") {
					const storage: DocsStorage = rest[0]?.toLowerCase() === "locale" || rest[0]?.toLowerCase() === "local" ? "local" : "repo";
					const init = initProject(root, storage);
					const sessions = sessionFilesFor(root).length;
					const prompts = (await historyPromptsFor(root, 50)).length;
					send(initPrompt({ init, docs: existingDocFiles(root, init.manifest), git: gitSummary(root), sessions, prompts }));
					return;
				}
				if (!isJournalActive(root)) {
					notify(
						tr(
							"Il diario non e' ancora attivo in questo progetto: avvialo con /diario init.",
							"The journal is not active in this project yet: start it with /diario init."
						),
						"warning"
					);
					return;
				}
				if (sub === "aggiorna" || sub === "update") {
					send(updatePrompt());
					return;
				}
				if (sub === "locale" || sub === "local" || sub === "repo") {
					const { moved, manifest } = switchStorage(root, sub === "repo" ? "repo" : "local");
					// Il cambio di manifest e i file spostati finiscono in un
					// commit path-scoped (R-MI-46): altrimenti la cartella resta
					// sporca e le copie non avanzano. Verso `local` i file di
					// destinazione sono ignorati: si committano le cancellazioni.
					// `.omp/.gitignore` lo riscrive `switchStorage`: insieme al
					// manifest e ai file spostati e' tutto cio' che ha scritto.
					const paths = [MANIFEST_REL, ".omp/.gitignore", ...moved.flatMap((line) => line.split(" -> "))];
					const commit = commitDocsFiles(root, paths, `docs: diario ${manifest.storage === "local" ? "locale" : "repo"}`);
					notify(
						(manifest.storage === "local"
							? tr(
									`Diario spostato fuori da git (.omp/progetto/). ${moved.length} file spostati.`,
									`Journal moved outside git (.omp/progetto/). ${moved.length} files moved.`
								)
							: tr(
									`Diario riportato nel repo (docs/). ${moved.length} file spostati.`,
									`Journal moved back into the repo (docs/). ${moved.length} files moved.`
								)) + describeDocsCommit(commit)
					);
					return;
				}
				if (!trimmed) {
					const { manifest } = loadManifest(root);
					notify(
						tr(
							`Diario attivo (${manifest.storage === "local" ? "fuori da git" : "versionato"}): ${manifest.diaryDir}, ${DOC_ROLES.map((r) => manifest.docs[r]).join(", ")}. ` +
								"Uso: /diario <domanda> · /diario aggiorna · /diario locale|repo",
							`Journal active (${manifest.storage === "local" ? "outside git" : "versioned"}): ${manifest.diaryDir}, ${DOC_ROLES.map((r) => manifest.docs[r]).join(", ")}. ` +
								"Usage: /diario <question> · /diario update · /diario local|repo"
						)
					);
					return;
				}
				send(askPrompt(trimmed));
			} catch (err) {
				notify(
					tr(`Diario: ${err instanceof Error ? err.message : String(err)}`, `Journal: ${err instanceof Error ? err.message : String(err)}`),
					"error"
				);
			}
		}
	});
}
