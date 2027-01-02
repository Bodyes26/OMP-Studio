// Estensione OMP: Gestione interattiva dei task di progetto per GUI e TUI.
//
// Fornisce:
// 1. Tool agente `project_tasks`:
//    Consente all'agente di consultare, aggiungere, aggiornare, riordinare
//    ed eliminare i task del progetto memorizzati in `.omp/tasks.json`.
// 2. Slash command `/tasks`:
//    Apre un overlay interattivo a tutto schermo nel terminale TUI di OMP
//    con navigazione a frecce, toggle rapido dello stato, aggiunta ed
//    esecuzione immediata nella sessione corrente.

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";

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

export interface TaskDirectiveSnapshot {
	id: string;
	factoryKey?: "plan" | "discussion" | "minimal" | "research";
	name: string;
	tag: string;
	prompt: string;
	placement: "before" | "after";
	order: number;
	revision: number;
}

export interface TaskOptions {
	role?: string;
	thinkingLevel?: string;
	directives?: TaskDirectiveSnapshot[];
	planMode?: boolean;
	discussionMode?: boolean;
	minimalMode?: boolean;
	researchMode?: boolean;
	prewalk?: boolean;
	// Campi scritti da Studio (modello, contesto editor, ...) che l'estensione
	// non interpreta ma deve conservare: tasks.json e' condiviso con la GUI.
	[extra: string]: unknown;
}

/**
 * Programmazione del task, alla radice (non in `options`): la scrive Studio
 * dall'orologio della coda e questo tool. `reset` parte quando la quota del
 * provider del ruolo torna disponibile (Studio rilegge il reset da
 * `omp usage`); `at` non parte prima di `notBefore` (epoch ms). Parte solo
 * con Studio aperto, anche con l'auto-avvio del progetto spento.
 */
export interface TaskSchedule {
	kind: "reset" | "at";
	provider?: string;
	limitId?: string;
	notBefore?: number;
	origin: "user" | "recovery";
	setAt: number;
	missed?: boolean;
}

/** Voce di ripresa (`/retry` nella sessione fermata dal limite di quota). */
export interface TaskResume {
	sessionId: string;
	laneId?: string;
}

export interface ProjectTask {
	id: string;
	prompt: string;
	position: number;
	status: "queued" | "in_progress" | "completed" | "abandoned";
	createdAt: number;
	updatedAt: number;
	options?: TaskOptions;
	schedule?: TaskSchedule;
	resume?: TaskResume;
	/** Metadati di Studio per campo (S11-Q3): conservati e aggiornati, mai reinterpretati. */
	fieldVersions?: Record<string, number>;
	stateAt?: number;
	deliveryId?: string;
	// Campi di Studio (immagini, titolo generato, ...): conservati cosi' come sono.
	[extra: string]: unknown;
}

export interface ProjectTaskPayload {
	version: 1;
	tasks: ProjectTask[];
	/** Ricevute di consegna di Studio (R-MI-15): si conservano, non si interpretano. */
	receipts?: Record<string, unknown>;
}

/**
 * Metadati per campo scritti da Studio (S11-Q3). Il tool li conserva e li
 * aggiorna quando modifica un campo: senza, una sua modifica sembrerebbe del
 * record intero e cancellerebbe quella di un campo diverso fatta altrove.
 */
export const TASK_FIELD_GROUPS = ["content", "options", "schedule", "machine", "branch", "position", "state"] as const;
export type TaskFieldGroup = (typeof TASK_FIELD_GROUPS)[number];

function taskInstant(task: ProjectTask): number {
	let max = Math.max(task.updatedAt || 0, task.createdAt || 0, task.stateAt || 0);
	for (const value of Object.values(task.fieldVersions ?? {})) {
		if (typeof value === "number" && value > max) max = value;
	}
	return max;
}

/**
 * Istante logico del file: maggiore di ogni istante gia' scritto e di
 * `Date.now()`. Gli orologi di due macchine non si confrontano; una scrittura
 * fatta dopo aver visto il file lo supera sempre.
 */
function nextInstant(tasks: readonly ProjectTask[]): number {
	// Come `LogicalClock` di Studio: un istante oltre un giorno nel futuro e' un
	// dato corrotto, seguirlo falserebbe ogni confronto successivo.
	const limit = Date.now() + 24 * 60 * 60 * 1000;
	let max = 0;
	for (const task of tasks) {
		const at = taskInstant(task);
		if (at <= limit) max = Math.max(max, at);
	}
	return Math.max(Date.now(), max + 1);
}

function stampFields(task: ProjectTask, groups: readonly TaskFieldGroup[], at: number): void {
	const previous = task.updatedAt;
	const versions: Record<string, number> = { ...(task.fieldVersions ?? {}) };
	for (const group of TASK_FIELD_GROUPS) {
		if (typeof versions[group] === "number") continue;
		versions[group] = group === "state" ? (task.stateAt ?? previous) : previous;
	}
	for (const group of groups) versions[group] = at;
	versions.meta = Math.max(at, typeof versions.meta === "number" ? versions.meta : 0);
	task.fieldVersions = versions;
	task.updatedAt = Math.max(at, previous);
	if (groups.includes("state")) task.stateAt = at;
}

/** Voce nuova: ogni gruppo parte dallo stesso istante, come fa lo store di Studio. */
function initializeFields(task: ProjectTask, at: number): void {
	const versions: Record<string, number> = { meta: at, state: at };
	for (const group of TASK_FIELD_GROUPS) versions[group] = at;
	task.fieldVersions = versions;
	task.stateAt = at;
	task.updatedAt = Math.max(task.updatedAt, at);
}

type FactoryDirectiveKey = NonNullable<TaskDirectiveSnapshot["factoryKey"]>;

// Copia dei testi di Studio (`messages/*.json` e `src/lib/stores/taskDirectives.ts`):
// l'estensione gira dentro omp e non puo' importare l'app. Testi, testi superati e
// revisioni devono coincidere (test/tasks-store.test.ts).
const FACTORY_PROMPTS: Record<FactoryDirectiveKey, [it: string, en: string]> = {
	plan: [
		"[Modalità Piano: analizza la richiesta e il codice coinvolto, poi presenta un piano e attendi la mia approvazione prima di modificare file o eseguire comandi che cambiano lo stato. Nel piano indica risultato atteso, passi in ordine con i file interessati, rischi, decisioni che spettano a me e come verificherai il risultato. Dopo l'approvazione porta a termine il lavoro.]",
		"[Plan mode: analyze the request and the code involved, then present a plan and wait for my approval before you edit files or run commands that change state. In the plan, state the expected outcome, the ordered steps with the files involved, the risks, the decisions that are mine to make and how you will verify the result. Once approved, carry the work through to completion.]"
	],
	discussion: [
		"[Modalità Discussione: chiarisci con me la richiesta prima di realizzarla e non modificare file finché restano decisioni aperte. Leggi prima codice e documentazione collegati, poi chiedimi solo ciò che non puoi ricavarne e che cambierebbe il risultato: obiettivi, vincoli, scelte di architettura. Per ogni domanda indica le alternative e quella che consigli. Se è disponibile la skill grill-me, usala. Chiuse le decisioni, riassumile prima di procedere.]",
		"[Discussion mode: clarify the request with me before you build it, and do not edit files while decisions are still open. Read the related code and documentation first, then ask me only what you cannot learn from them and what would change the result: goals, constraints, architecture choices. For each question, give the alternatives and the one you recommend. If the grill-me skill is available, use it. Once the decisions are settled, summarize them before you proceed.]"
	],
	minimal: [
		"[Modalità Minimale: realizza tutto ciò che è richiesto con la modifica più piccola e semplice che funziona. Riusa codice, convenzioni e dipendenze già presenti; aggiungi astrazioni, opzioni, file o dipendenze solo se senza non puoi soddisfare la richiesta. Non includere refactoring o migliorie non richiesti: segnalali alla fine. La semplicità non riduce sicurezza, gestione degli errori reali e verifiche previste dal progetto. Se è disponibile la skill ponytail, usala.]",
		"[Minimal mode: deliver everything that was asked with the smallest, simplest change that works. Reuse the code, conventions and dependencies already in place; add abstractions, options, files or dependencies only if the request cannot be met without them. Leave out refactoring and improvements nobody asked for: mention them at the end. Simplicity does not reduce security, handling of real errors or the checks the project requires. If the ponytail skill is available, use it.]"
	],
	research: [
		"[Direttiva Ricerca Online: prima di proporre o realizzare una soluzione, leggi la richiesta e il codice collegato, individua cosa dipende da informazioni esterne o aggiornate e cercalo online. Parti da documentazione ufficiale e fonti primarie, riferite alle versioni usate nel progetto; confronta più fonti sui punti decisivi o controversi. Fermati quando ogni punto ha una fonte affidabile. Nella risposta cita i link con data o versione, distingui i fatti dalle tue deduzioni e indica cosa non hai potuto confermare.]",
		"[Online research directive: before you propose or build a solution, read the request and the related code, identify what depends on external or current information and look it up online. Start from official documentation and primary sources for the versions used in the project; compare several sources on decisive or disputed points. Stop when every point has a reliable source. In your answer, cite links with their date or version, separate facts from your own inferences and state what you could not confirm.]"
	]
};

const SUPERSEDED_FACTORY_PROMPTS: Record<FactoryDirectiveKey, readonly string[]> = {
	plan: [
		"[Modalita Piano: formula prima un piano di esecuzione dettagliato passo-passo ed esponilo per approvazione prima di procedere con modifiche.]"
	],
	discussion: [
		"[Modalita Discussione: NON modificare codice subito. Analizza il progetto e usa la skill /grill-me o interroga l'utente con domande mirate per chiarire decisioni, vincoli e architettura prima di procedere.]"
	],
	minimal: [
		"[Modalita Minimale: applica la soluzione piu pigra, semplice e minimale possibile (/ponytail). Evita astrazioni premature, boilerplate o nuove dipendenze se non indispensabili.]"
	],
	research: [
		"[Direttiva Ricerca Online: Dopo aver analizzato al completo la richiesta e tutto il codice collegato nel progetto, effettua ricerche online approfondite sull'ambito e sulla richiesta (documentazione, riferimenti, librerie e best practice) prima di procedere con l'implementazione o le modifiche.]"
	]
};

export const FACTORY_DIRECTIVES: readonly TaskDirectiveSnapshot[] = [
	{
		id: "dir_factory_plan",
		factoryKey: "plan",
		get name() {
			return tr("Modalità Piano", "Plan Mode");
		},
		tag: "/plan",
		get prompt() {
			return tr(...FACTORY_PROMPTS.plan);
		},
		placement: "before",
		order: 10,
		revision: 2
	},
	{
		id: "dir_factory_discussion",
		factoryKey: "discussion",
		get name() {
			return tr("Discussione & Requisiti", "Discussion & Requirements");
		},
		tag: "/grill-me",
		get prompt() {
			return tr(...FACTORY_PROMPTS.discussion);
		},
		placement: "before",
		order: 20,
		revision: 2
	},
	{
		id: "dir_factory_minimal",
		factoryKey: "minimal",
		get name() {
			return tr("Soluzione Minimale", "Minimal Solution");
		},
		tag: "/ponytail",
		get prompt() {
			return tr(...FACTORY_PROMPTS.minimal);
		},
		placement: "before",
		order: 30,
		revision: 2
	},
	{
		id: "dir_factory_research",
		factoryKey: "research",
		get name() {
			return tr("Ricerca Web Online", "Online Web Research");
		},
		tag: "Web",
		get prompt() {
			return tr(...FACTORY_PROMPTS.research);
		},
		placement: "after",
		order: 40,
		revision: 2
	}
] as const;

/** Catalogo salvato da Studio, riletto a ogni uso: le modifiche valgono subito. */
function savedDirectives(): Record<string, unknown>[] {
	const path = process.env.OMP_STUDIO_SETTINGS;
	if (!path) return [];
	try {
		const list = JSON.parse(readFileSync(path, "utf8"))?.studioSettings?.taskDirectives;
		return Array.isArray(list) ? list.filter((d) => d && typeof d === "object") : [];
	} catch {
		// File assente o in scrittura: valgono i testi di fabbrica.
		return [];
	}
}

/** Il preset come l'utente lo ha salvato in Studio, altrimenti quello di fabbrica. */
function currentDirective(key: FactoryDirectiveKey): TaskDirectiveSnapshot {
	const factory = FACTORY_DIRECTIVES.find((f) => f.factoryKey === key)!;
	const saved = savedDirectives().find((d) => d.factoryKey === key || d.id === factory.id);
	const text = typeof saved?.prompt === "string" ? saved.prompt.trim() : "";
	if (!saved || !text) return { ...factory };
	const superseded = SUPERSEDED_FACTORY_PROMPTS[key].includes(text);
	const revision = typeof saved.revision === "number" && saved.revision > 0 ? saved.revision : 1;
	return {
		id: factory.id,
		factoryKey: key,
		name: typeof saved.name === "string" ? saved.name : factory.name,
		...(typeof saved.description === "string" ? { description: saved.description } : {}),
		tag: typeof saved.tag === "string" ? saved.tag : factory.tag,
		prompt: superseded || FACTORY_PROMPTS[key].includes(text) ? factory.prompt : text,
		placement: saved.placement === "before" || saved.placement === "after" ? saved.placement : factory.placement,
		order: typeof saved.order === "number" ? saved.order : factory.order,
		// Stessa regola di `upgradeFactoryPrompt` in Studio, o il task nuovo proporrebbe «Aggiorna».
		revision: superseded ? Math.max(revision + 1, factory.revision) : revision
	};
}

/**
 * Normalizza le opzioni di un task migrando i campi booleani legacy in snapshot di direttive.
 * Garantisce una singola fonte di verità deterministica per le direttive attive.
 */
// Chiavi che normalizeTaskOptions ricostruisce: tutte le altre passano intatte.
const NORMALIZED_OPTION_KEYS = new Set([
	"role",
	"thinkingLevel",
	"directives",
	"prewalk",
	"planMode",
	"discussionMode",
	"minimalMode",
	"researchMode"
]);

export function normalizeTaskOptions(options?: TaskOptions): TaskOptions | undefined {
	if (!options || typeof options !== "object") return undefined;

	const rawOptions = options as Record<string, unknown>;
	const extra: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(rawOptions)) {
		if (!NORMALIZED_OPTION_KEYS.has(key) && value !== undefined) extra[key] = value;
	}
	const directives: TaskDirectiveSnapshot[] = Array.isArray(rawOptions.directives)
		? (rawOptions.directives
				.filter(
					(d): d is TaskDirectiveSnapshot =>
						Boolean(
							d &&
							typeof d === "object" &&
							"id" in d &&
							typeof d.id === "string" &&
							"prompt" in d &&
							typeof d.prompt === "string" &&
							"placement" in d &&
							(d.placement === "before" || d.placement === "after")
						)
				)
				.map((d) => ({
					id: d.id,
					factoryKey: d.factoryKey,
					name: typeof d.name === "string" ? d.name : d.id,
					...(typeof d.description === "string" ? { description: d.description } : {}),
					tag: typeof d.tag === "string" ? d.tag : "",
					prompt: d.prompt,
					placement: d.placement,
					order: typeof d.order === "number" ? d.order : 0,
					revision: typeof d.revision === "number" ? d.revision : 1
				})))
		: [];

	const seenIds = new Set(directives.map((d) => d.id));
	const seenKeys = new Set(directives.map((d) => d.factoryKey).filter(Boolean));

	function addFactoryDirective(key: FactoryDirectiveKey) {
		if (seenKeys.has(key)) return;
		const directive = currentDirective(key);
		if (seenIds.has(directive.id)) return;
		directives.push(directive);
		seenIds.add(directive.id);
		seenKeys.add(key);
	}

	if (rawOptions.discussionMode === true) addFactoryDirective("discussion");
	if (rawOptions.planMode === true) addFactoryDirective("plan");
	if (rawOptions.minimalMode === true) addFactoryDirective("minimal");
	if (rawOptions.researchMode === true) addFactoryDirective("research");

	directives.sort((a, b) => a.order - b.order);

	const role =
		typeof rawOptions.role === "string" && rawOptions.role.trim() ? rawOptions.role.trim() : undefined;
	const thinkingLevel =
		typeof rawOptions.thinkingLevel === "string" && rawOptions.thinkingLevel.trim()
			? rawOptions.thinkingLevel.trim()
			: undefined;

	const prewalk = rawOptions.prewalk === true ? true : undefined;

	if (!role && !thinkingLevel && directives.length === 0 && !prewalk && Object.keys(extra).length === 0) {
		return undefined;
	}

	return {
		...extra,
		role,
		thinkingLevel,
		directives: directives.length > 0 ? directives : undefined,
		prewalk
	};
}

/**
 * Compone il testo finale del task applicando le direttive.
 * Converte eventuali flag legacy in snapshot e applica le direttive
 * in ordine deterministico (before -> prompt -> after).
 */
export function composeTaskPrompt(prompt: string, options?: TaskOptions): string {
	const body = prompt.trim();
	const normalized = normalizeTaskOptions(options);
	if (!normalized || !normalized.directives || normalized.directives.length === 0) {
		return body;
	}

	const beforeList = normalized.directives
		.filter((d) => d.placement === "before" && d.prompt && d.prompt.trim().length > 0)
		.sort((a, b) => a.order - b.order)
		.map((d) => d.prompt.trim());

	const afterList = normalized.directives
		.filter((d) => d.placement === "after" && d.prompt && d.prompt.trim().length > 0)
		.sort((a, b) => a.order - b.order)
		.map((d) => d.prompt.trim());

	let res = body;
	if (beforeList.length > 0) {
		const b = beforeList.join("\n\n");
		res = res ? `${b}\n\n${res}` : b;
	}
	if (afterList.length > 0) {
		const a = afterList.join("\n\n");
		res = res ? `${res}\n\n${a}` : a;
	}
	return res;
}

/** Valida una programmazione letta da `tasks.json`; malformata = assente. */
export function normalizeTaskSchedule(value: unknown): TaskSchedule | undefined {
	if (!value || typeof value !== "object") return undefined;
	const raw = value as Record<string, unknown>;
	if (raw.kind !== "reset" && raw.kind !== "at") return undefined;
	const notBefore =
		typeof raw.notBefore === "number" && Number.isFinite(raw.notBefore) && raw.notBefore > 0
			? raw.notBefore
			: undefined;
	if (raw.kind === "at" && notBefore === undefined) return undefined;
	const schedule: TaskSchedule = {
		kind: raw.kind,
		origin: raw.origin === "recovery" ? "recovery" : "user",
		setAt: typeof raw.setAt === "number" && Number.isFinite(raw.setAt) ? raw.setAt : 0
	};
	if (typeof raw.provider === "string" && raw.provider.trim()) schedule.provider = raw.provider.trim();
	if (typeof raw.limitId === "string" && raw.limitId.trim()) schedule.limitId = raw.limitId.trim();
	if (notBefore !== undefined) schedule.notBefore = notBefore;
	if (raw.missed === true) schedule.missed = true;
	return schedule;
}

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** «14:05», o «11/10 08:00» se non e' oggi. */
function formatScheduleTime(at: number, now = Date.now()): string {
	const date = new Date(at);
	const today = new Date(now);
	const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
	const sameDay =
		date.getFullYear() === today.getFullYear() &&
		date.getMonth() === today.getMonth() &&
		date.getDate() === today.getDate();
	return sameDay ? time : `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)} ${time}`;
}

/** Etichetta per `/tasks` e per il tool: `[al reset 14:05]`, `[dopo 19:00]`, `[riprendi]`. */
export function scheduleTag(task: Pick<ProjectTask, "schedule" | "resume">, now = Date.now()): string {
	const parts: string[] = [];
	if (task.resume) parts.push(tr("[riprendi]", "[resume]"));
	const schedule = task.schedule;
	if (schedule?.kind === "at" && schedule.notBefore) {
		parts.push(tr(`[dopo ${formatScheduleTime(schedule.notBefore, now)}]`, `[after ${formatScheduleTime(schedule.notBefore, now)}]`));
	} else if (schedule?.kind === "reset") {
		// Per `reset` l'orario salvato e' solo la stima della scelta: lo dice.
		parts.push(
			schedule.notBefore
				? tr(
						`[al reset ~${formatScheduleTime(schedule.notBefore, now)}]`,
						`[at reset ~${formatScheduleTime(schedule.notBefore, now)}]`
					)
				: tr("[al reset]", "[at reset]")
		);
	}
	return parts.join(" ");
}

/**
 * Orario per `scheduleAt` del tool: «HH:MM» (prossima occorrenza locale) o
 * una data ISO 8601. `null` se non si legge.
 */
export function parseScheduleAt(value: string, now = Date.now()): number | null {
	const trimmed = value.trim();
	const clock = /^(\d{1,2})[:.](\d{2})$/.exec(trimmed);
	if (clock) {
		const hours = Number(clock[1]);
		const minutes = Number(clock[2]);
		if (hours > 23 || minutes > 59) return null;
		const date = new Date(now);
		date.setHours(hours, minutes, 0, 0);
		if (date.getTime() <= now) date.setDate(date.getDate() + 1);
		return date.getTime();
	}
	const parsed = Date.parse(trimmed);
	return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Cartella che possiede la coda. I task sono del progetto, mai di un ramo: da
 * una corsia (worktree) si legge e si scrive nella copia principale, la sola
 * coda che Studio mostra. Un progetto aperto direttamente su un worktree e' la
 * propria corsia `main` e tiene la sua.
 *
 * Si legge `.git` dal disco come in `studio-docs.ts`: su Windows un git
 * sincrono dentro omp puo' bloccare il processo per secondi.
 */
export function resolveTaskRoot(cwd: string, laneId = process.env.OMP_LANE_ID, launchDir = process.cwd()): string {
	const start = resolve(cwd);
	if (laneId === "main" && start === resolve(launchDir)) return cwd;
	let dir = start;
	for (;;) {
		const dotGit = join(dir, ".git");
		let isDir: boolean | null = null;
		try {
			isDir = statSync(dotGit).isDirectory();
		} catch {
			// niente `.git` qui: si sale di una cartella
		}
		if (isDir === true) return cwd;
		if (isDir === false) {
			try {
				const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, "utf8"));
				if (!pointer) return cwd;
				const gitDir = resolve(dir, pointer[1]);
				// Un sottomodulo non ha `commondir`: resta la cartella corrente.
				const commonDir = resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim());
				if (!commonDir.replace(/\\/g, "/").endsWith("/.git")) return cwd;
				// Il progetto puo' essere una sottocartella del repository.
				const root = join(dirname(commonDir), relative(dir, start));
				return existsSync(root) ? root : cwd;
			} catch {
				return cwd;
			}
		}
		const parent = dirname(dir);
		if (parent === dir) return cwd;
		dir = parent;
	}
}

/**
 * Assicura che la directory `.omp` esista e che `.omp/.gitignore` escluda `tasks.json`.
 */
export function ensureProjectOmpDir(cwd: string): string {
	const ompDir = join(cwd, ".omp");
	try {
		mkdirSync(ompDir, { recursive: true });
	} catch {
		// ignora se già esistente
	}

	const gitignorePath = join(ompDir, ".gitignore");
	let needsIgnore = true;
	try {
		const existing = readFileSync(gitignorePath, "utf8");
		if (existing.split(/\r?\n/).some((line) => {
			const t = line.trim();
			return t === "tasks.json" || t === "/tasks.json" || t === "*";
		})) {
			needsIgnore = false;
		}
	} catch {
		needsIgnore = true;
	}

	if (needsIgnore) {
		try {
			const entry = "\n# OMP Studio: task locali non versionati\ntasks.json\n.tasks.json.*.tmp\n";
			writeFileSync(gitignorePath, entry, { flag: "a", encoding: "utf8" });
		} catch {
			// ignora errori di scrittura gitignore
		}
	}

	return ompDir;
}

/**
 * Legge e valida i task da `.omp/tasks.json`.
 *
 * File assente: coda vuota. Qualsiasi altro errore (lettura fallita, JSON
 * illeggibile) viene propagato: trattarlo come coda vuota farebbe cancellare
 * la coda al primo salvataggio successivo.
 */
export interface ProjectTaskFile {
	tasks: ProjectTask[];
	receipts: Record<string, unknown>;
}

export function loadProjectTasks(cwd: string): ProjectTask[] {
	return loadProjectTaskFile(cwd).tasks;
}

/** File completo: i task e le ricevute di consegna che Studio scrive insieme. */
export function loadProjectTaskFile(cwd: string): ProjectTaskFile {
	const filePath = join(cwd, ".omp", "tasks.json");
	try {
		const raw = readFileSync(filePath, "utf8");
		if (!raw.trim()) return { tasks: [], receipts: {} };
		const parsed = JSON.parse(raw);
		const payload = parsed && !Array.isArray(parsed) && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
		const list: unknown[] = Array.isArray(parsed)
			? parsed
			: payload && Array.isArray(payload.tasks)
				? payload.tasks
				: [];
		const receipts =
			payload && payload.receipts && typeof payload.receipts === "object" && !Array.isArray(payload.receipts)
				? (payload.receipts as Record<string, unknown>)
				: {};

		const tasks = list
			.filter((t): t is ProjectTask => {
				if (!t || typeof t !== "object") return false;
				const cand = t as Record<string, unknown>;
				return (
					typeof cand.id === "string" &&
					typeof cand.prompt === "string" &&
					typeof cand.position === "number"
				);
			})
			// Il record grezzo resta la base: immagini, titolo e opzioni scritte da
			// Studio non devono sparire quando l'agente riscrive la coda.
			.map((t, idx) => ({
				...t,
				id: t.id,
				prompt: t.prompt,
				position: typeof t.position === "number" ? t.position : idx,
				status: (["queued", "in_progress", "completed", "abandoned"].includes(t.status)
					? t.status
					: "queued") as ProjectTask["status"],
				createdAt: typeof t.createdAt === "number" ? t.createdAt : Date.now(),
				updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : Date.now(),
				options: normalizeTaskOptions(t.options as TaskOptions | undefined)
			}))
			// La programmazione malformata si scarta, il task resta. Una chiave
			// assente resta assente: niente `schedule: undefined` nel record.
			.map((t) => {
				const schedule = normalizeTaskSchedule(t.schedule);
				if (schedule) return { ...t, schedule };
				const { schedule: _dropped, ...rest } = t;
				return rest as ProjectTask;
			})
			.sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
		return { tasks, receipts };
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { tasks: [], receipts: {} };
		throw err;
	}
}

/**
 * Salva i task in `.omp/tasks.json` in modo atomico.
 */
export function saveProjectTasks(cwd: string, tasks: ProjectTask[], receipts?: Record<string, unknown>): void {
	const ompDir = ensureProjectOmpDir(cwd);
	const targetPath = join(ompDir, "tasks.json");
	// Stesso schema di nome di Studio (`atomic_write`): una sola regola in `.gitignore`.
	const tempPath = join(ompDir, `.tasks.json.${process.pid}.${Date.now()}.tmp`);

	// Le ricevute le scrive Studio: questo tool non le interpreta e non deve
	// cancellarle riscrivendo la coda (un lavoro gia' consegnato tornerebbe).
	const kept = receipts ?? loadProjectTaskFile(cwd).receipts;
	// Un riordino e' una modifica: senza istante la replica lo perderebbe.
	let movedAt: number | undefined;
	const payload: ProjectTaskPayload = {
		version: 1,
		tasks: tasks.map((t, idx) => {
			const next = { ...t, position: idx, options: normalizeTaskOptions(t.options) };
			if (t.position !== idx) stampFields(next, ["position"], (movedAt ??= nextInstant(tasks)));
			return next;
		}),
		...(Object.keys(kept).length > 0 ? { receipts: kept } : {})
	};

	const content = JSON.stringify(payload, null, 2);
	writeFileSync(tempPath, content, "utf8");

	try {
		renameSync(tempPath, targetPath);
	} catch {
		// Fallback per file bloccati su Windows
		try {
			unlinkSync(targetPath);
		} catch {
			// ignora
		}
		renameSync(tempPath, targetPath);
	}
}

/**
 * Tronca una stringa alla larghezza massima specificata.
 */
function fitWidth(str: string, max: number): string {
	if (str.length <= max) return str;
	return str.slice(0, Math.max(0, max - 1)) + "…";
}

/**
 * Componente TUI per l'interfaccia interattiva `/tasks`.
 */
class TasksTuiOverlay {
	private tui: { requestRender?: () => void } | undefined;
	private theme: { fg: (color: string, text: string) => string; bold: (text: string) => string };
	private keybindings: { matches: (data: string, action: string) => boolean };
	private done: (value: void) => void;
	private cwd: string;
	private pi: { sendMessage?: (msg: string, opts?: { triggerTurn?: boolean }) => void } | undefined;
	private tasks: ProjectTask[] = [];
	private selectedIndex = 0;
	private isAdding = false;
	private newPromptBuffer = "";
	private statusMessage = "";

	constructor(
		tui: { requestRender?: () => void } | undefined,
		theme: { fg: (color: string, text: string) => string; bold: (text: string) => string },
		keybindings: { matches: (data: string, action: string) => boolean },
		done: (value: void) => void,
		cwd: string,
		pi: { sendMessage?: (msg: string, opts?: { triggerTurn?: boolean }) => void } | undefined
	) {
		this.tui = tui;
		this.theme = theme;
		this.keybindings = keybindings;
		this.done = done;
		this.cwd = cwd;
		this.pi = pi;
		this.refreshTasks();
	}

	private refreshTasks() {
		this.tasks = loadProjectTasks(this.cwd);
		if (this.selectedIndex >= this.tasks.length && this.tasks.length > 0) {
			this.selectedIndex = this.tasks.length - 1;
		}
	}

	private saveAndRefresh() {
		saveProjectTasks(this.cwd, this.tasks);
		this.refreshTasks();
		this.tui?.requestRender?.();
	}

	render(width: number): readonly string[] {
		const lines: string[] = [];
		const c = this.theme;

		const total = this.tasks.length;
		const completed = this.tasks.filter((t) => t.status === "completed").length;
		const inProgress = this.tasks.filter((t) => t.status === "in_progress").length;

		lines.push(c.fg("accent", "━".repeat(width)));
		const title = tr(
			` TASK DI PROGETTO (.omp/tasks.json) — [${completed}/${total} completati${inProgress > 0 ? `, ${inProgress} in corso` : ""}] `,
			` PROJECT TASKS (.omp/tasks.json) — [${completed}/${total} completed${inProgress > 0 ? `, ${inProgress} in progress` : ""}] `
		);
		const pad = Math.max(0, Math.floor((width - title.length) / 2));
		lines.push(" ".repeat(pad) + c.bold(title));
		lines.push(c.fg("accent", "━".repeat(width)));
		lines.push("");

		if (this.isAdding) {
			lines.push(
				c.fg(
					"accent",
					tr(
						" [NUOVO TASK] Scrivi il prompt e premi INVIO (ESC per annullare):",
						" [NEW TASK] Type the prompt and press ENTER (ESC to cancel):"
					)
				)
			);
			lines.push(` > ${this.newPromptBuffer}█`);
			lines.push("");
		} else if (this.tasks.length === 0) {
			lines.push(c.fg("muted", tr("  Nessun task presente in coda per questo progetto.", "  No tasks queued for this project.")));
			lines.push(c.fg("muted", tr("  Premi [A] per aggiungere il primo task.", "  Press [A] to add the first task.")));
			lines.push("");
		} else {
			const maxVisible = 18;
			let startIdx = 0;
			if (this.selectedIndex >= maxVisible) {
				startIdx = this.selectedIndex - maxVisible + 1;
			}
			const endIdx = Math.min(this.tasks.length, startIdx + maxVisible);

			for (let i = startIdx; i < endIdx; i++) {
				const task = this.tasks[i];
				const isSelected = i === this.selectedIndex;

				let glyph = "○";
				let glyphColor = "muted";
				if (task.status === "in_progress") {
					glyph = "●";
					glyphColor = "accent";
				} else if (task.status === "completed") {
					glyph = "✓";
					glyphColor = "success";
				} else if (task.status === "abandoned") {
					glyph = "✕";
					glyphColor = "muted";
				}

				const prefix = isSelected ? c.fg("accent", "► ") : "  ";
				const num = c.fg("muted", `#${i + 1} `);
				const glyphStr = c.fg(glyphColor, glyph) + " ";

				// Dettagli opzioni speciali (ruolo, thinking, prewalk)
				const optBadges: string[] = [];
				if (task.options?.prewalk) {
					optBadges.push("[prewalk]");
				}
				if (task.options?.role && task.options.role !== "default") {
					optBadges.push(`[${task.options.role}]`);
				}
				if (task.options?.directives && task.options.directives.length > 0) {
					for (const d of task.options.directives) {
						optBadges.push(`[${d.tag || d.name}]`);
					}
				} else {
					if (task.options?.planMode) optBadges.push("[plan]");
					if (task.options?.discussionMode) optBadges.push("[discuss]");
					if (task.options?.minimalMode) optBadges.push("[ponytail]");
					if (task.options?.researchMode) optBadges.push("[web]");
				}
				// Programmazione: accanto allo stato, cosi' si legge prima delle opzioni.
				const tag = task.status === "queued" ? scheduleTag(task) : "";
				if (tag) optBadges.unshift(tag);
				const badgeStr = optBadges.length > 0 ? " " + c.fg("accent", optBadges.join(" ")) : "";

				const firstLine = task.prompt.split(/\r?\n/).find((l) => l.trim())?.trim() || tr("(prompt vuoto)", "(empty prompt)");
				const availWidth = Math.max(10, width - 20 - optBadges.join(" ").length);
				let text = fitWidth(firstLine, availWidth);

				if (task.status === "completed" || task.status === "abandoned") {
					text = c.fg("muted", text);
				} else if (isSelected) {
					text = c.bold(text);
				}

				lines.push(`${prefix}${num}${glyphStr}${text}${badgeStr}`);
			}
			lines.push("");
		}

		// Barra comandi / Footer
		if (this.statusMessage) {
			lines.push(c.fg("accent", ` ${this.statusMessage}`));
		}
		lines.push(
			c.fg(
				"muted",
				tr(
					" [↑/↓ o j/k] Seleziona • [Spazio] Cambia stato • [A] Aggiungi • [D] Elimina",
					" [↑/↓ or j/k] Select • [Space] Cycle status • [A] Add • [D] Delete"
				)
			)
		);
		lines.push(
			c.fg(
				"muted",
				tr(
					" [J/K o Alt+↑/↓] Riordina • [Invio] Avvia subito • [Esc/Q] Chiudi",
					" [J/K or Alt+↑/↓] Reorder • [Enter] Run now • [Esc/Q] Close"
				)
			)
		);
		lines.push(c.fg("accent", "━".repeat(width)));

		return lines.map((l) => (l.length > width ? fitWidth(l, width) : l));
	}

	handleInput(data: string): void {
		if (this.isAdding) {
			if (data === "\x1b") {
				this.isAdding = false;
				this.newPromptBuffer = "";
				this.tui?.requestRender?.();
				return;
			}
			if (data === "\r" || data === "\n") {
				const prompt = this.newPromptBuffer.trim();
				if (prompt) {
					const at = nextInstant(this.tasks);
					const newTask: ProjectTask = {
						id: randomUUID(),
						prompt,
						position: this.tasks.length,
						status: "queued",
						createdAt: at,
						updatedAt: at
					};
					initializeFields(newTask, at);
					this.tasks.push(newTask);
					this.selectedIndex = this.tasks.length - 1;
					this.statusMessage = tr("Task aggiunto con successo!", "Task added successfully!");
					this.saveAndRefresh();
				}
				this.isAdding = false;
				this.newPromptBuffer = "";
				return;
			}
			if (data === "\x7f" || data === "\x08") {
				// Backspace
				this.newPromptBuffer = this.newPromptBuffer.slice(0, -1);
				this.tui?.requestRender?.();
				return;
			}
			// Accetta caratteri stampabili
			if (data.length === 1 && data >= " ") {
				this.newPromptBuffer += data;
				this.tui?.requestRender?.();
				return;
			}
			return;
		}

		this.statusMessage = "";

		// Chiusura overlay
		if (data === "\x1b" || data === "q" || data === "Q" || this.keybindings.matches(data, "app.interrupt")) {
			this.done();
			return;
		}

		// Navigazione frecce o j/k
		if (data === "\x1b[A" || data === "k") {
			if (this.selectedIndex > 0) {
				this.selectedIndex--;
				this.tui?.requestRender?.();
			}
			return;
		}
		if (data === "\x1b[B" || data === "j") {
			if (this.selectedIndex < this.tasks.length - 1) {
				this.selectedIndex++;
				this.tui?.requestRender?.();
			}
			return;
		}

		// Spazio: cicla lo stato
		if (data === " ") {
			const current = this.tasks[this.selectedIndex];
			if (current) {
				const nextStatus: Record<ProjectTask["status"], ProjectTask["status"]> = {
					queued: "in_progress",
					in_progress: "completed",
					completed: "queued",
					abandoned: "queued"
				};
				current.status = nextStatus[current.status] || "queued";
				stampFields(current, ["state"], nextInstant(this.tasks));
				this.statusMessage = tr(`Stato aggiornato a: ${current.status}`, `Status changed to: ${current.status}`);
				this.saveAndRefresh();
			}
			return;
		}

		// A: nuovo task
		if (data === "a" || data === "A") {
			this.isAdding = true;
			this.newPromptBuffer = "";
			this.tui?.requestRender?.();
			return;
		}

		// D: elimina task
		if (data === "d" || data === "D") {
			if (this.tasks.length > 0 && this.tasks[this.selectedIndex]) {
				const number = this.selectedIndex + 1;
				this.tasks.splice(this.selectedIndex, 1);
				if (this.selectedIndex >= this.tasks.length && this.selectedIndex > 0) {
					this.selectedIndex = this.tasks.length - 1;
				}
				this.statusMessage = tr(`Task #${number} eliminato`, `Task #${number} deleted`);
				this.saveAndRefresh();
			}
			return;
		}

		// Riordino con J/K o Alt+Freccia
		if (data === "K" || data === "\x1b[1;3A" || data === "\x1b\x1b[A") {
			// Sposta su
			if (this.selectedIndex > 0) {
				const [moved] = this.tasks.splice(this.selectedIndex, 1);
				this.selectedIndex--;
				this.tasks.splice(this.selectedIndex, 0, moved);
				this.saveAndRefresh();
			}
			return;
		}
		if (data === "J" || data === "\x1b[1;3B" || data === "\x1b\x1b[B") {
			// Sposta giù
			if (this.selectedIndex < this.tasks.length - 1) {
				const [moved] = this.tasks.splice(this.selectedIndex, 1);
				this.selectedIndex++;
				this.tasks.splice(this.selectedIndex, 0, moved);
				this.saveAndRefresh();
			}
			return;
		}

		// Invio: avvia subito il task nella sessione corrente
		// NOTA: l'avvio interattivo da TUI esegue il prompt direttamente nella sessione
		// terminale già aperta e intenzionalmente NON arma il prewalk (orchestrato
		// esclusivamente dai percorsi di dispatch di Studio su nuove sessioni).
		if (data === "\r" || data === "\n") {
			const task = this.tasks[this.selectedIndex];
			if (task) {
				task.status = "in_progress";
				// Invio e' il gesto esplicito: scavalca e toglie la programmazione,
				// altrimenti Studio lo rilancerebbe al reset.
				delete task.schedule;
				stampFields(task, ["state", "schedule"], nextInstant(this.tasks));
				saveProjectTasks(this.cwd, this.tasks);

				// Invia il prompt a OMP applicando le direttive
				try {
					if (typeof this.pi?.sendMessage === "function") {
						const fullPrompt = composeTaskPrompt(task.prompt, task.options);
						this.pi.sendMessage(fullPrompt, { triggerTurn: true });
					}
				} catch (err) {
					console.error("Errore invio prompt da TUI /tasks:", err);
				}

				this.done();
			}
			return;
		}
	}

	dispose(): void {
		// Nessun timer da distruggere
	}
}

// Sottoinsieme tipizzato della superficie iniettata da omp. Solo cio' che serve
// qui: uno schema Zod-compatibile (pi.zod) e i risultati con blocchi `content`.
// pi.typebox NON e' il costruttore ma il namespace del modulo legacy
// ({ Type, default }), e un risultato `{ output }` viene rifiutato dal loop
// dell'agente con "Tool returned an invalid result: missing content array".
// Le description vanno applicate come `.optional().describe(...)`: l'ordine
// inverso le perde sugli enum.
interface ZodType {
	optional(): ZodType;
	describe(text: string): ZodType;
}

interface ZodBuilder {
	object(shape: Record<string, ZodType>): ZodType;
	string(): ZodType;
	number(): ZodType;
	boolean(): ZodType;
	enum(values: readonly string[]): ZodType;
}

interface ToolContext {
	sessionManager?: {
		getCwd?: () => string;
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

interface TasksCommandContext {
	hasUI: boolean;
	ui: {
		notify: (message: string, level: "info" | "error") => void;
		custom: (
			factory: (tui: unknown, theme: unknown, keybindings: unknown, done: (value: void) => void) => unknown,
			options: { overlay: boolean }
		) => Promise<void>;
	};
	sessionManager?: {
		getCwd?: () => string;
	};
}

interface StudioTasksApi {
	zod: ZodBuilder;
	registerTool<TParams>(definition: ToolDefinition<TParams>): void;
	registerCommand<TContext>(
		name: string,
		command: { description: string; handler: (args: string, ctx: TContext) => Promise<void> }
	): void;
	// Usato dall'overlay TUI per lanciare subito il task selezionato.
	sendMessage(message: string, options?: { triggerTurn?: boolean }): void;
}

interface TaskToolParams {
	action?: "list" | "add" | "update" | "delete" | "reorder" | "get";
	taskId?: string;
	prompt?: string;
	status?: ProjectTask["status"];
	role?: string;
	thinkingLevel?: string;
	planMode?: boolean;
	discussionMode?: boolean;
	minimalMode?: boolean;
	researchMode?: boolean;
	prewalk?: boolean;
	targetPosition?: number;
	schedule?: "reset" | "at" | "none";
	scheduleAt?: string;
}

/**
 * Programmazione chiesta dal tool. `reset` resta senza provider: Studio lo
 * ricava dal ruolo del task e completa orario e finestra da `omp usage`.
 * `undefined` = parametro assente; `null` = da togliere; errore come stringa.
 */
function scheduleFromParams(params: TaskToolParams): TaskSchedule | null | undefined | string {
	if (params.schedule === undefined) return undefined;
	if (params.schedule === "none") return null;
	const now = Date.now();
	if (params.schedule === "reset") return { kind: "reset", origin: "user", setAt: now };
	const at = params.scheduleAt ? parseScheduleAt(params.scheduleAt, now) : null;
	if (at === null) return "Error: schedule 'at' requires scheduleAt as 'HH:MM' or an ISO 8601 date.";
	return { kind: "at", notBefore: at, origin: "user", setAt: now };
}

function textResult(text: string, details?: Record<string, unknown>): ToolResult {
	return details ? { content: [{ type: "text", text }], details } : { content: [{ type: "text", text }] };
}

function errorResult(text: string): ToolResult {
	return { content: [{ type: "text", text }], isError: true };
}

/**
 * Entrypoint dell'estensione OMP.
 */
export default function studioTasksExtension(pi: StudioTasksApi): void {
	const z = pi.zod;

	pi.registerTool({
		name: "project_tasks",
		label: "Project Tasks",
		description:
			"Manage and track persistent project tasks in '.omp/tasks.json'. " +
			"Use this tool to view the project queue, add new tasks discovered during planning/execution, " +
			"update task status (queued, in_progress, completed, abandoned), configure options (role, thinking, directives, prewalk), reorder, or delete tasks. " +
			"Changes are automatically saved to disk and synchronized with OMP Studio GUI and TUI in real time. " +
			"Note: The prewalk option is persisted and honored by Studio dispatches; pressing Enter in the interactive TUI /tasks overlay runs in the current session without arming prewalk. " +
			"Scheduling: set schedule='reset' to start the task when the quota of its role's provider resets, or schedule='at' with scheduleAt ('HH:MM' or ISO date) to start it not before that time; schedule='none' removes it. " +
			"Scheduled tasks start on their own only while OMP Studio is open, even if the project's auto-start is off.",
		parameters: z.object({
			action: z
				.enum(["list", "add", "update", "delete", "reorder", "get"])
				.describe("The action to perform on the project tasks."),
			taskId: z
				.string()
				.optional()
				.describe("Unique task ID (required for update, delete, get, reorder)."),
			prompt: z.string().optional().describe("Prompt or description of the task."),
			status: z
				.enum(["queued", "in_progress", "completed", "abandoned"])
				.optional()
				.describe("Current execution status of the task."),
			role: z.string().optional().describe("Optional role assignment (e.g. 'plan', 'smol', 'slow')."),
			thinkingLevel: z.string().optional().describe("Optional reasoning level (e.g. 'auto', 'low', 'high')."),
			planMode: z.boolean().optional().describe("Enable plan mode directive (/plan)."),
			discussionMode: z.boolean().optional().describe("Enable discussion mode directive (/grill-me)."),
			minimalMode: z.boolean().optional().describe("Enable minimal mode directive (/ponytail)."),
			researchMode: z.boolean().optional().describe("Enable online research mode."),
			prewalk: z
				.boolean()
				.optional()
				.describe(
					"Enable preliminary exploratory phase with @smol (persisted for Studio dispatch; direct TUI /tasks Enter does not arm)."
				),
			targetPosition: z.number().optional().describe("Target index position for reordering."),
			schedule: z
				.enum(["reset", "at", "none"])
				.optional()
				.describe("Schedule the start: 'reset' = when the provider quota resets, 'at' = not before scheduleAt, 'none' = remove."),
			scheduleAt: z
				.string()
				.optional()
				.describe("For schedule='at': local time 'HH:MM' (next occurrence) or an ISO 8601 date.")
		}),
		approval: "read",
		async execute(_toolCallId, params: TaskToolParams, _signal, _onUpdate, ctx) {
			const cwd = resolveTaskRoot(ctx?.sessionManager?.getCwd?.() ?? process.cwd());
			const tasks = loadProjectTasks(cwd);
			const action = String(params.action || "list");

			switch (action) {
				case "list": {
					const total = tasks.length;
					const completed = tasks.filter((t) => t.status === "completed").length;
					const inProgress = tasks.filter((t) => t.status === "in_progress").length;
					const queued = tasks.filter((t) => t.status === "queued").length;

					return textResult(
						`Project tasks (${total} total: ${completed} completed, ${inProgress} in progress, ${queued} queued):\n` +
							tasks
								.map((t, idx) => {
									const tag = t.status === "queued" ? scheduleTag(t) : "";
									return `[${idx}] [${t.status}]${tag ? ` ${tag}` : ""} ${t.id}: ${t.prompt.split("\n")[0]}`;
								})
								.join("\n"),
						{ tasks, total, completed, inProgress, queued }
					);
				}

				case "get": {
					const id = String(params.taskId || "");
					const found = tasks.find((t) => t.id === id);
					if (!found) {
						return errorResult(`Error: Task with ID '${id}' not found.`);
					}
					return textResult(
						`Task ${found.id}:\nStatus: ${found.status}\nPrompt: ${found.prompt}\nOptions: ${JSON.stringify(found.options || {})}` +
							(found.schedule ? `\nSchedule: ${JSON.stringify(found.schedule)}` : ""),
						{ task: found }
					);
				}

				case "add": {
					const prompt = String(params.prompt || "").trim();
					if (!prompt) {
						return errorResult("Error: Prompt cannot be empty for adding a task.");
					}
					const options = normalizeTaskOptions({
						role: params.role,
						thinkingLevel: params.thinkingLevel,
						planMode: params.planMode,
						discussionMode: params.discussionMode,
						minimalMode: params.minimalMode,
						researchMode: params.researchMode,
						prewalk: params.prewalk
					});

					const schedule = scheduleFromParams(params);
					if (typeof schedule === "string") return errorResult(schedule);

					const at = nextInstant(tasks);
					const newTask: ProjectTask = {
						id: randomUUID(),
						prompt,
						position: tasks.length,
						status: params.status || "queued",
						createdAt: at,
						updatedAt: at,
						options
					};
					if (schedule) newTask.schedule = schedule;
					initializeFields(newTask, at);

					tasks.push(newTask);
					saveProjectTasks(cwd, tasks);

					return textResult(`Task created successfully (ID: ${newTask.id}, position: ${newTask.position}).`, {
						task: newTask
					});
				}

				case "update": {
					const id = String(params.taskId || "");
					const task = tasks.find((t) => t.id === id);
					if (!task) {
						return errorResult(`Error: Task with ID '${id}' not found.`);
					}

					const schedule = scheduleFromParams(params);
					if (typeof schedule === "string") return errorResult(schedule);
					const before = {
						prompt: task.prompt,
						status: task.status,
						schedule: JSON.stringify(task.schedule ?? null),
						options: JSON.stringify(task.options ?? null)
					};
					if (params.prompt !== undefined) task.prompt = String(params.prompt);
					if (params.status !== undefined) task.status = params.status;
					if (schedule === null) delete task.schedule;
					else if (schedule) task.schedule = schedule;
					if (
						task.options ||
						params.role !== undefined ||
						params.thinkingLevel !== undefined ||
						params.planMode !== undefined ||
						params.discussionMode !== undefined ||
						params.minimalMode !== undefined ||
						params.researchMode !== undefined ||
						params.prewalk !== undefined
					) {
						const existingDirectives = (task.options?.directives || []).filter((d) => {
							if (params.planMode === false && (d.factoryKey === "plan" || d.id === "dir_factory_plan")) return false;
							if (params.discussionMode === false && (d.factoryKey === "discussion" || d.id === "dir_factory_discussion")) return false;
							if (params.minimalMode === false && (d.factoryKey === "minimal" || d.id === "dir_factory_minimal")) return false;
							if (params.researchMode === false && (d.factoryKey === "research" || d.id === "dir_factory_research")) return false;
							return true;
						});

						const updatedPrewalk =
							params.prewalk !== undefined
								? params.prewalk === true
								: task.options?.prewalk === true;

						task.options = normalizeTaskOptions({
							...task.options,
							role: params.role !== undefined ? params.role : task.options?.role,
							thinkingLevel: params.thinkingLevel !== undefined ? params.thinkingLevel : task.options?.thinkingLevel,
							directives: existingDirectives,
							planMode: params.planMode === true,
							discussionMode: params.discussionMode === true,
							minimalMode: params.minimalMode === true,
							researchMode: params.researchMode === true,
							prewalk: updatedPrewalk
						});
					}
					// Solo i campi cambiati prendono un istante proprio (S11-Q3): le
					// modifiche fatte altrove nel frattempo restano valide.
					const groups: TaskFieldGroup[] = [];
					if (task.prompt !== before.prompt) groups.push("content");
					if (task.status !== before.status) groups.push("state");
					if (JSON.stringify(task.schedule ?? null) !== before.schedule) groups.push("schedule");
					if (JSON.stringify(task.options ?? null) !== before.options) groups.push("options");
					if (groups.length > 0) stampFields(task, groups, nextInstant(tasks));
					saveProjectTasks(cwd, tasks);

					return textResult(`Task '${id}' updated successfully (status: ${task.status}).`, { task });
				}

				case "delete": {
					const id = String(params.taskId || "");
					const idx = tasks.findIndex((t) => t.id === id);
					if (idx === -1) {
						return errorResult(`Error: Task with ID '${id}' not found.`);
					}
					const [removed] = tasks.splice(idx, 1);
					saveProjectTasks(cwd, tasks);

					return textResult(`Task '${id}' deleted successfully.`, {
						deletedTaskId: id,
						promptExcerpt: removed.prompt.slice(0, 50)
					});
				}

				case "reorder": {
					const id = String(params.taskId || "");
					const targetPos = typeof params.targetPosition === "number" ? params.targetPosition : -1;
					const idx = tasks.findIndex((t) => t.id === id);
					if (idx === -1) {
						return errorResult(`Error: Task with ID '${id}' not found.`);
					}
					if (targetPos < 0 || targetPos >= tasks.length) {
						return errorResult(`Error: Target position ${targetPos} out of bounds (0-${tasks.length - 1}).`);
					}

					const [moved] = tasks.splice(idx, 1);
					tasks.splice(targetPos, 0, moved);
					saveProjectTasks(cwd, tasks);

					return textResult(`Task '${id}' moved from position ${idx} to ${targetPos}.`, {
						taskId: id,
						from: idx,
						to: targetPos
					});
				}

				default:
					return errorResult(`Error: Unknown action '${action}'.`);
			}
		}
	});


	pi.registerCommand("tasks", {
		description: tr(
			"Apri il gestore interattivo dei task del progetto (.omp/tasks.json)",
			"Open the interactive project task manager (.omp/tasks.json)"
		),
		handler: async (_args: string, ctx: TasksCommandContext) => {
			const cwd = resolveTaskRoot(ctx?.sessionManager?.getCwd?.() ?? process.cwd());

			if (!ctx.hasUI) {
				const tasks = loadProjectTasks(cwd);
				if (tasks.length === 0) {
					ctx.ui.notify(tr("Nessun task in coda in .omp/tasks.json", "No tasks queued in .omp/tasks.json"), "info");
					return;
				}
				const summary = tasks.map((t, idx) => `[${idx + 1}] [${t.status}] ${t.prompt.split("\n")[0]}`).join("\n");
				ctx.ui.notify(tr(`Task di progetto:\n${summary}`, `Project tasks:\n${summary}`), "info");
				return;
			}

			await ctx.ui.custom((tui, theme, keybindings, done) => {
				return new TasksTuiOverlay(tui, theme, keybindings, done, cwd, pi);
			}, { overlay: true });
		}
	});
}
