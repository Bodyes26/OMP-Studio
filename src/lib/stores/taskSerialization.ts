/**
 * Parsing, validazione e serializzazione pura dello store tasks.json.
 * Separato dallo store reattivo Svelte 5 per consentire test unitari
 * ed esecuzione deterministica senza dipendenze da Tauri o DOM.
 */

import type { ImageContent } from '../agent/wire';
import type { ImageRef } from '../agent/userImages.ts';
import type { FieldMergeSpec } from './queueReplication.ts';
import { parseMergedFrom, type MergedFrom } from './mergedTasks.ts';
import { freshGeneratedTitle, isManualTitle } from './taskTitle.ts';
import {
	type TaskDirectiveSnapshot,
	createDirectiveSnapshot,
	getFactoryDirective,
	applyTaskDirectives,
	isTaskDirectiveSnapshot
} from './taskDirectives.ts';
import {
	MAIN_LANE_ID,
	laneId as toLaneId,
	projectId as toProjectId,
	workspacePath as toWorkspacePath,
	type TaskRunRecord
} from '../types/lanes.ts';
const HISTORY_VIEWS = ['works', 'sessions', 'commits'] as const;
export type HistoryView = (typeof HISTORY_VIEWS)[number];

export type StudioTaskStatus = 'queued' | 'dispatching' | 'in_progress' | 'completed' | 'abandoned';

export interface StudioTaskOptions {
	role?: string;
	modelSelector?: string;
	thinkingLevel?: string;
	includeEditorContext?: boolean;
	directives?: TaskDirectiveSnapshot[];
	prewalk?: boolean;
}

/**
 * Programmazione di un task in coda (Gate R35). Vive alla radice
 * del task e non in `options`, che `sanitizeLoadedTasks` ricostruisce con una
 * lista fissa di chiavi: in `options` sparirebbe alla prima scrittura della GUI.
 *
 * - `reset`: parte quando la quota del provider del ruolo torna disponibile.
 *   L'orario non si congela: si rilegge `resetsAt` da `omp usage` a ogni giro.
 *   `notBefore` e' il reset letto al momento della scelta e serve solo a
 *   mostrare un orario (marcato «stima») quando i dati di usage mancano.
 * - `at`: non parte prima di `notBefore` (epoch ms).
 *
 * Un task programmato parte da solo anche con l'auto-avvio del progetto
 * spento: la programmazione e' gia' l'azione esplicita dell'utente. Da F20
 * (auto-avvio esclusivo) parte però **solo sulla macchina** con l'auto-avvio
 * acceso: senza quel presidio, con la coda replicata lo stesso task
 * partirebbe su due macchine.
 */
export type TaskScheduleKind = 'reset' | 'at';
export type TaskScheduleOrigin = 'user' | 'recovery';

export interface TaskSchedule {
	kind: TaskScheduleKind;
	/** Provider fissato alla scelta, dal ruolo o dal modello del task. */
	provider?: string;
	/** Finestra che bloccava o che si e' scelta (`anthropic:5h`): informativa. */
	limitId?: string;
	/** `at`: orario scelto. `reset`: reset letto alla scelta, solo indicativo. */
	notBefore?: number;
	origin: TaskScheduleOrigin;
	/** Quando e' stata scelta: distingue i reset passati a Studio chiuso. */
	setAt: number;
	/**
	 * Il momento e' passato mentre Studio era chiuso: il task aspetta una
	 * decisione nel banner («Avvia ora / Lasciali in coda») e non parte da solo.
	 */
	missed?: boolean;
}

/** Voce di ripresa: rilancia `/retry` nella sessione interrotta dal limite. */
export interface TaskResume {
	sessionId: string;
	laneId?: string;
}

export interface StudioTask {
	/** Posizioni nel testo visibile senza spazi esterni (CMP-089). */
	imageRefs?: ImageRef[];
	id: string;
	projectPath: string;
	prompt: string;
	images?: ImageContent[];
	options?: StudioTaskOptions;
	position: number;
	createdAt: number;
	updatedAt: number;
	status: StudioTaskStatus;
	/** Cattura dalla Companion: resta in coda fino ad Avvia o a una programmazione esplicita. */
	manualStartOnly?: true;
	/**
	 * Etichetta sintetica generata dal modello leggero. Vale solo finche'
	 * `titleHash` coincide con l'impronta del prompt: una modifica fatta da
	 * TUI o tool la rende scaduta senza che nessuno debba cancellarla.
	 */
	title?: string;
	titleHash?: string;
	/** Programmazione: vedi `TaskSchedule`. Assente = task normale. */
	schedule?: TaskSchedule;
	/** Presente solo nelle voci di ripresa create da un blocco di quota. */
	resume?: TaskResume;
	/**
	 * Macchina su cui il task deve partire (F17, F19). Assente = quella con
	 * l'auto-avvio acceso. Non è la macchina che ha creato il task: il task è
	 * di tutte le copie, e questa è una scelta esplicita, modificabile.
	 * Si scrive l'id assoluto del collegamento; `local` resta solo per le voci
	 * scritte prima di RV-F3 e si converte alla lettura con la macchina che le
	 * ha scritte (mai con quella che le riceve).
	 */
	machineId?: string;
	/**
	 * Ramo richiesto per l'esecuzione (CMP-020/022). E' solo l'intenzione
	 * registrata con il task: ramo e worktree si creano o si aprono alla
	 * partenza effettiva, mai durante dettatura o salvataggio. Assente = il
	 * comportamento normale della coda (Principale o nuova corsia).
	 */
	branch?: string;
	/**
	 * Istanti logici per gruppo di campi (S11-Q3): due copie offline che
	 * toccano campi diversi non si sovrascrivono alla riconnessione.
	 *
	 * `meta` è l'istante dell'ultima scrittura fatta da chi conosce questo
	 * formato. Uno scrittore che non lo conosce (tool o CLI vecchi) alza solo
	 * `updatedAt`: allora `updatedAt` vale per l'intero record, che è il
	 * ripiego compatibile. `updatedAt` resta la sintesi per ordinamento,
	 * rimozioni e proiezioni (relay/PWA).
	 */
	fieldVersions?: TaskFieldVersions;
	/**
	 * Istante logico dell'ultima transizione di vita del task (creazione,
	 * ripresa esplicita). Una modifica di contenuto non lo muove: una rimozione
	 * o un avvio non vengono annullati da una copia che aveva ancora il testo
	 * vecchio (S11-Q3).
	 */
	stateAt?: number;
	/** Consegna idempotente da cui nasce la voce (R-MI-15, R-REM-22). */
	deliveryId?: string;
	/** Task unito (CMP-088): originali per l'agente, fuori da ogni vista. */
	mergedFrom?: MergedFrom;
}

/**
 * Uguaglianza di contenuto per i campi che un editor rimanda anche quando non
 * sono cambiati (S11-Q3). Confronta le chiavi senza dipendere dall'ordine e
 * tratta `undefined` come chiave assente: le opzioni arrivano da serializzatori
 * diversi e un JSON identico byte per byte non e' garantito. Serve a decidere
 * se un gruppo di campi va timbrato davvero, non a serializzare.
 */
export function sameFieldValue(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (left === null || right === null) return false;
	if (typeof left !== 'object' || typeof right !== 'object') return false;
	const leftArray = Array.isArray(left);
	if (leftArray !== Array.isArray(right)) return false;
	if (leftArray) {
		const a = left as unknown[];
		const b = right as unknown[];
		return a.length === b.length && a.every((item, index) => sameFieldValue(item, b[index]));
	}
	const a = left as Record<string, unknown>;
	const b = right as Record<string, unknown>;
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const key of keys) {
		if (!sameFieldValue(a[key], b[key])) return false;
	}
	return true;
}

/** I gruppi di campi che si modificano insieme, come una sola scelta (S11-Q3). */
export const TASK_FIELD_GROUPS = ['content', 'options', 'schedule', 'machine', 'branch', 'position', 'state'] as const;
export type TaskFieldGroup = (typeof TASK_FIELD_GROUPS)[number];

export interface TaskFieldVersions {
	/** Ultima scrittura consapevole del formato: sotto questa soglia vale `updatedAt`. */
	meta?: number;
	content?: number;
	options?: number;
	schedule?: number;
	machine?: number;
	branch?: number;
	position?: number;
	state?: number;
}

/**
 * Campi che formano una sola scelta. Testo, immagini e titolo sono un gruppo:
 * il titolo descrive quel testo e non va spaiato (S11-Q3). Programmazione e
 * ripresa viaggiano insieme perché `/retry` nasce già programmato.
 */
export const TASK_FIELD_KEYS: Readonly<Record<TaskFieldGroup, readonly string[]>> = {
	content: ['prompt', 'images', 'imageRefs', 'title', 'titleHash', 'manualStartOnly'],
	options: ['options'],
	schedule: ['schedule', 'resume'],
	machine: ['machineId'],
	branch: ['branch'],
	position: ['position'],
	state: ['status']
};

/**
 * Istante di un gruppo: quello registrato, altrimenti il record.
 *
 * Uno scrittore senza metadati (`updatedAt` più recente di `meta`) ha scritto
 * l'intero record: per lui ogni gruppo vale `updatedAt`. Così un tool vecchio
 * non lascia una modifica dietro un istante di campo più vecchio.
 */
export function taskFieldVersion(task: StudioTask, group: TaskFieldGroup): number {
	const versions = task.fieldVersions;
	const record = task.updatedAt;
	if (!versions || typeof versions.meta !== 'number' || record > versions.meta) return record;
	const explicit = versions[group];
	if (typeof explicit === 'number' && Number.isFinite(explicit)) return explicit;
	if (group === 'state' && typeof task.stateAt === 'number') return task.stateAt;
	return record;
}

/**
 * Istante della vita del task per le transizioni (rimozione, avvio): non
 * cresce con il contenuto. Per una voce senza `stateAt` (scritta prima del
 * formato) vale la creazione, che è il ripiego compatibile.
 */
export function taskLifecycleAt(task: StudioTask): number {
	const meta = task.fieldVersions?.meta;
	// Una versione senza metadati (1.10.0) riscrive il record intero alzando
	// solo `updatedAt`: una ripresa fatta cosi' deve contare come transizione
	// di vita, altrimenti la rimozione piu' vecchia la cancella sulle copie
	// 1.11 mentre resta viva sulla macchina aggiornata (R-MI-12, S11-Q3).
	if (typeof meta === 'number' && task.updatedAt > meta) return task.updatedAt;
	if (typeof task.stateAt === 'number' && Number.isFinite(task.stateAt)) return task.stateAt;
	if (typeof task.createdAt === 'number' && Number.isFinite(task.createdAt)) return task.createdAt;
	return task.updatedAt;
}

/**
 * Registra una modifica ai `groups`: quei gruppi prendono `at`, gli altri
 * conservano il proprio istante (anche se `updatedAt` cresce). I gruppi mai
 * registrati partono dall'istante attuale del record, così una voce vecchia
 * non guadagna una vittoria su un campo che nessuno ha toccato.
 */
export function stampTaskFields(task: StudioTask, groups: readonly TaskFieldGroup[], at: number): void {
	const previous = task.updatedAt;
	// Uno Studio vecchio alza solo `updatedAt`: i metadati rimasti indietro non
	// valgono piu' e si riparte dal suo istante.
	const meta = task.fieldVersions?.meta;
	const legacy = typeof meta === 'number' && previous > meta;
	if (legacy) task.stateAt = previous;
	const versions: TaskFieldVersions = legacy ? {} : { ...(task.fieldVersions ?? {}) };
	for (const group of TASK_FIELD_GROUPS) {
		if (typeof versions[group] === 'number') continue;
		versions[group] = group === 'state' ? (task.stateAt ?? previous) : previous;
	}
	for (const group of groups) versions[group] = at;
	versions.meta = Math.max(at, typeof versions.meta === 'number' ? versions.meta : 0);
	task.fieldVersions = versions;
	task.updatedAt = Math.max(at, previous);
	if (groups.includes('state')) task.stateAt = at;
}

/** Voce nuova: ogni gruppo parte da `at`, così il primo confronto è simmetrico. */
export function initializeTaskFields(task: StudioTask, at: number): void {
	const versions: TaskFieldVersions = { meta: at, state: at };
	for (const group of TASK_FIELD_GROUPS) versions[group] = at;
	task.fieldVersions = versions;
	task.stateAt = at;
	task.updatedAt = Math.max(task.updatedAt, at);
}

/** Gli istanti di un task, per `logicalClock.observe`. */
export function taskFieldInstants(task: StudioTask): number[] {
	const values: number[] = [task.updatedAt, task.createdAt];
	if (typeof task.stateAt === 'number') values.push(task.stateAt);
	if (task.fieldVersions) {
		for (const value of Object.values(task.fieldVersions)) {
			if (typeof value === 'number') values.push(value);
		}
	}
	return values;
}

/** Ripiego per gli scrittori che non conoscono il formato: valida i metadati. */
function parseFieldVersions(value: unknown): TaskFieldVersions | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const raw = value as Record<string, unknown>;
	const versions: TaskFieldVersions = {};
	for (const key of ['meta', ...TASK_FIELD_GROUPS] as const) {
		const at = raw[key];
		if (typeof at === 'number' && Number.isFinite(at) && at >= 0) versions[key] = at;
	}
	return Object.keys(versions).length > 0 ? versions : undefined;
}

/**
 * Valida la programmazione letta da `tasks.json`, scritta anche da TUI e tool:
 * un valore malformato si scarta, il task resta.
 */
export function normalizeTaskSchedule(value: unknown): TaskSchedule | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const raw = value as Record<string, unknown>;
	if (raw.kind !== 'reset' && raw.kind !== 'at') return undefined;
	const notBefore =
		typeof raw.notBefore === 'number' && Number.isFinite(raw.notBefore) && raw.notBefore > 0
			? raw.notBefore
			: undefined;
	// «Non prima delle» senza orario non dice nulla: meglio un task normale.
	if (raw.kind === 'at' && notBefore === undefined) return undefined;
	const schedule: TaskSchedule = {
		kind: raw.kind,
		origin: raw.origin === 'recovery' ? 'recovery' : 'user',
		setAt: typeof raw.setAt === 'number' && Number.isFinite(raw.setAt) ? raw.setAt : 0
	};
	if (typeof raw.provider === 'string' && raw.provider.trim()) schedule.provider = raw.provider.trim();
	if (typeof raw.limitId === 'string' && raw.limitId.trim()) schedule.limitId = raw.limitId.trim();
	if (notBefore !== undefined) schedule.notBefore = notBefore;
	if (raw.missed === true) schedule.missed = true;
	return schedule;
}

export function normalizeTaskResume(value: unknown): TaskResume | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const raw = value as Record<string, unknown>;
	if (typeof raw.sessionId !== 'string' || !raw.sessionId.trim()) return undefined;
	const resume: TaskResume = { sessionId: raw.sessionId.trim() };
	if (typeof raw.laneId === 'string' && raw.laneId.trim()) resume.laneId = raw.laneId.trim();
	return resume;
}

export interface ProjectTaskFile {
	version: 1;
	tasks: StudioTask[];
	/**
	 * Ricevute di consegna idempotente (R-MI-15, R-REM-22): `deliveryId` del
	 * relay → task creato. Stanno nello stesso file dei task e si scrivono con
	 * lo stesso rename atomico, quindi una consegna c'è per intero o non c'è:
	 * un task mai scritto non può risultare consegnato.
	 */
	receipts?: TaskDeliveryReceipts;
}

export interface TaskDeliveryReceipt {
	taskId: string;
	/** Istante logico della consegna, per la potatura. */
	at: number;
}

export type TaskDeliveryReceipts = Record<string, TaskDeliveryReceipt>;

/**
 * Per quanto si ricorda una consegna. Come per le rimozioni, una macchina
 * spenta più a lungo non deve poter ricreare un lavoro già consegnato.
 */
export const DELIVERY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Lo storico machine-local di un lancio (il `TaskRun` del Gate R27): lega il
 * task della coda comune alla corsia che lo ha eseguito, con il workspace e il
 * branch di allora. Serve al badge `WORKTREE` e al filtro dello storico, e
 * resta leggibile anche quando la corsia e' stata archiviata.
 */
export interface TaskSessionOrigin {
	projectPath: string;
	sessionId: string;
	taskId: string;
	title: string;
	prompt?: string;
	images?: ImageContent[];
	options?: StudioTaskOptions;
	launchedAt: number;
	modelSelector?: string;
	thinkingLevel?: string;
	/** Corsia che ha eseguito il task; assente nei lanci precedenti a W09. */
	laneId?: string;
	laneTitle?: string;
	laneKind?: 'main' | 'worktree';
	/** Workspace e branch della corsia al momento del lancio. */
	workspacePath?: string;
	branch?: string;
	targetBranch?: string;
}

export interface FrequentTaskModelConfiguration {
	modelSelector: string;
	thinkingLevel: string;
	count: number;
	lastUsedAt: number;
}

export interface FrequentTaskModel {
	modelSelector: string;
	count: number;
	lastUsedAt: number;
}

export interface PersistedTaskState {
	tasks: StudioTask[];
	origins: TaskSessionOrigin[];
	views: Record<string, HistoryView>;
	/** Rimozioni dalle code replicate, per progetto (vedi `queueReplication.ts`). */
	removed?: Record<string, Record<string, number>>;
	/**
	 * Specchi delle code dei progetti di altre macchine, con le modifiche non
	 * ancora consegnate (vedi `remoteQueue.ts`, R-MI-15).
	 */
	remoteQueues?: Record<string, { machine: string; hostPath: string; tasks: StudioTask[]; edits: string[]; dirty?: boolean }>;
	/**
	 * Specchio delle ricevute di consegna (R-MI-15): il file di progetto è la
	 * fonte, questo copre gli scrittori vecchi che riscrivono `.omp/tasks.json`
	 * senza conservare `receipts`. Chiave `progetto::deliveryId`.
	 */
	deliveries?: Record<string, PersistedDelivery>;
	/**
	 * Collegamenti alla coda locale dopo un ricollegamento (R-MI-100): chiave
	 * del nuovo percorso → chiavi dei percorsi precedenti. Reversibili: non
	 * spostano ne' cancellano task.
	 */
	queueAliases?: Record<string, string[]>;
	/** Task recuperati fermi dopo un ricollegamento (R-MI-100), per progetto. */
	relinkFrozen?: Record<string, RelinkFreezeRecord[]>;
}

export interface RelinkFreezeRecord {
	taskId: string;
	addedManual?: boolean;
	markedMissed?: boolean;
}

export interface PersistedDelivery {
	projectPath: string;
	taskId: string;
	at: number;
}

/**
 * Valida che un oggetto rispetti lo schema di un StudioTask.
 */
export function isStudioTask(entry: unknown): entry is StudioTask {
	if (!entry || typeof entry !== 'object') return false;
	const task = entry as Record<string, unknown>;
	const validStatuses: StudioTaskStatus[] = ['queued', 'dispatching', 'in_progress', 'completed', 'abandoned'];
	return (
		typeof task.id === 'string' &&
		(task.projectPath === undefined || typeof task.projectPath === 'string') &&
		typeof task.prompt === 'string' &&
		(task.images === undefined || Array.isArray(task.images)) &&
		(task.options === undefined || (typeof task.options === 'object' && task.options !== null)) &&
		typeof task.position === 'number' &&
		typeof task.createdAt === 'number' &&
		typeof task.updatedAt === 'number' &&
		typeof task.status === 'string' &&
		validStatuses.includes(task.status as StudioTaskStatus)
	);
}

/**
 * Valida che un oggetto rispetti lo schema di una TaskSessionOrigin.
 */
export function isTaskSessionOrigin(entry: unknown): entry is TaskSessionOrigin {
	if (!entry || typeof entry !== 'object') return false;
	const origin = entry as Record<string, unknown>;
	return (
		typeof origin.projectPath === 'string' &&
		typeof origin.sessionId === 'string' &&
		typeof origin.taskId === 'string' &&
		typeof origin.title === 'string' &&
		typeof origin.launchedAt === 'number' &&
		(origin.prompt === undefined || typeof origin.prompt === 'string') &&
		(origin.images === undefined || Array.isArray(origin.images)) &&
		(origin.options === undefined || (typeof origin.options === 'object' && origin.options !== null)) &&
		(origin.modelSelector === undefined || typeof origin.modelSelector === 'string') &&
		(origin.thinkingLevel === undefined || typeof origin.thinkingLevel === 'string') &&
		(origin.laneId === undefined || typeof origin.laneId === 'string') &&
		(origin.laneTitle === undefined || typeof origin.laneTitle === 'string') &&
		(origin.laneKind === undefined || origin.laneKind === 'main' || origin.laneKind === 'worktree') &&
		(origin.workspacePath === undefined || typeof origin.workspacePath === 'string') &&
		(origin.branch === undefined || typeof origin.branch === 'string') &&
		(origin.targetBranch === undefined || typeof origin.targetBranch === 'string')
	);
}

/**
 * Proiezione di un lancio sullo schema `TaskRunRecord` del Gate R27.
 *
 * I lanci precedenti a W09 non conoscono le corsie: valgono come esecuzioni
 * sulla `Principale`, che e' esattamente dove sono avvenuti.
 */
export function taskRunFromOrigin(
	origin: TaskSessionOrigin,
	ownerProjectId: string
): TaskRunRecord {
	const lane = origin.laneId?.trim() || MAIN_LANE_ID;
	const laneKind = origin.laneKind ?? (lane === MAIN_LANE_ID ? 'main' : 'worktree');
	return {
		runId: origin.sessionId,
		taskId: origin.taskId,
		projectId: toProjectId(ownerProjectId),
		laneId: toLaneId(lane),
		laneTitle: origin.laneTitle?.trim() || lane,
		laneKind,
		sessionId: origin.sessionId,
		workspacePath: toWorkspacePath(origin.workspacePath?.trim() || origin.projectPath),
		targetBranch: origin.targetBranch ?? null,
		branch: origin.branch ?? null,
		startedAt: origin.launchedAt,
		finishedAt: null
	};
}

/**
 * Classifica le coppie modello/thinking lanciate piu' spesso nel progetto.
 * La finestra recente evita che abitudini ormai superate restino dominanti.
 */
export function rankFrequentTaskModelConfigurations(
	origins: TaskSessionOrigin[],
	limit = 4,
	windowSize = 50
): FrequentTaskModelConfiguration[] {
	const recent = origins
		.filter((origin) => Boolean(origin.modelSelector?.trim()))
		.sort((left, right) => right.launchedAt - left.launchedAt)
		.slice(0, windowSize);
	const grouped = new Map<string, FrequentTaskModelConfiguration>();

	for (const origin of recent) {
		const modelSelector = origin.modelSelector!.trim();
		const thinkingLevel = origin.thinkingLevel?.trim() || 'auto';
		const key = `${modelSelector}\0${thinkingLevel}`;
		const existing = grouped.get(key);
		if (existing) {
			existing.count += 1;
			existing.lastUsedAt = Math.max(existing.lastUsedAt, origin.launchedAt);
		} else {
			grouped.set(key, {
				modelSelector,
				thinkingLevel,
				count: 1,
				lastUsedAt: origin.launchedAt
			});
		}
	}

	return [...grouped.values()]
		.sort((left, right) =>
			right.count - left.count ||
			right.lastUsedAt - left.lastUsedAt ||
			left.modelSelector.localeCompare(right.modelSelector) ||
			left.thinkingLevel.localeCompare(right.thinkingLevel)
		)
		.slice(0, limit);
}

/**
 * Classifica i modelli usati globalmente ignorando il livello di thinking.
 * Il Companion suggerisce un modello, non una configurazione completa: usi
 * dello stesso modello con livelli diversi devono quindi concorrere insieme.
 */
export function rankFrequentTaskModels(
	origins: TaskSessionOrigin[],
	limit = 4,
	windowSize = 50
): FrequentTaskModel[] {
	const recent = origins
		.filter((origin) => Boolean(origin.modelSelector?.trim()))
		.sort((left, right) => right.launchedAt - left.launchedAt)
		.slice(0, windowSize);
	const grouped = new Map<string, FrequentTaskModel>();

	for (const origin of recent) {
		const modelSelector = origin.modelSelector!.trim();
		const existing = grouped.get(modelSelector);
		if (existing) {
			existing.count += 1;
			existing.lastUsedAt = Math.max(existing.lastUsedAt, origin.launchedAt);
		} else {
			grouped.set(modelSelector, {
				modelSelector,
				count: 1,
				lastUsedAt: origin.launchedAt
			});
		}
	}

	return [...grouped.values()]
		.sort((left, right) =>
			right.count - left.count ||
			right.lastUsedAt - left.lastUsedAt ||
			left.modelSelector.localeCompare(right.modelSelector)
		)
		.slice(0, limit);
}

/**
 * Valida e deserializza lo stato persistito di tasks.json.
 * Ritorna null se il payload non è un oggetto o non contiene le strutture base richieste.
 */
export function parsePersistedState(value: unknown): PersistedTaskState | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	if (
		!Array.isArray(record.tasks) ||
		!Array.isArray(record.origins) ||
		!record.views ||
		typeof record.views !== 'object'
	) {
		return null;
	}

	const tasks = record.tasks.filter(isStudioTask);
	const origins = record.origins.filter(isTaskSessionOrigin);
	const views = Object.fromEntries(
		Object.entries(record.views as Record<string, unknown>).filter(
			// Le vecchie sottoschede Coda, Regole e Progetto non sono viste dello storico.
			(entry): entry is [string, HistoryView] =>
				typeof entry[1] === 'string' && (HISTORY_VIEWS as readonly string[]).includes(entry[1])
		)
	);

	const removed: Record<string, Record<string, number>> = {};
	if (record.removed && typeof record.removed === 'object') {
		for (const [project, ids] of Object.entries(record.removed as Record<string, unknown>)) {
			if (!ids || typeof ids !== 'object') continue;
			const valid = Object.entries(ids as Record<string, unknown>).filter(
				(entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])
			);
			if (valid.length > 0) removed[project] = Object.fromEntries(valid);
		}
	}

	const remoteQueues: NonNullable<PersistedTaskState['remoteQueues']> = {};
	if (record.remoteQueues && typeof record.remoteQueues === 'object') {
		for (const [key, value] of Object.entries(record.remoteQueues as Record<string, unknown>)) {
			if (!value || typeof value !== 'object') continue;
			const saved = value as Record<string, unknown>;
			if (typeof saved.machine !== 'string' || typeof saved.hostPath !== 'string') continue;
			remoteQueues[key] = {
				machine: saved.machine,
				hostPath: saved.hostPath,
				tasks: Array.isArray(saved.tasks) ? saved.tasks.filter(isStudioTask) : [],
				edits: Array.isArray(saved.edits) ? saved.edits.filter((id): id is string => typeof id === 'string') : [],
				dirty: saved.dirty === true
			};
		}
	}

	// Specchio delle consegne (R-MI-15): sezione propria dello store globale.
	const queueAliases: Record<string, string[]> = {};
	if (record.queueAliases && typeof record.queueAliases === 'object') {
		for (const [key, value] of Object.entries(record.queueAliases as Record<string, unknown>)) {
			if (!key.trim() || !Array.isArray(value)) continue;
			const paths = value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
			if (paths.length > 0) queueAliases[key] = paths;
		}
	}

	const relinkFrozen: NonNullable<PersistedTaskState['relinkFrozen']> = {};
	if (record.relinkFrozen && typeof record.relinkFrozen === 'object') {
		for (const [key, value] of Object.entries(record.relinkFrozen as Record<string, unknown>)) {
			if (!key.trim() || !Array.isArray(value)) continue;
			const rows = value
				.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
				.filter((entry) => typeof entry.taskId === 'string' && entry.taskId.trim().length > 0)
				.map((entry): RelinkFreezeRecord => ({
					taskId: entry.taskId as string,
					addedManual: entry.addedManual === true ? true : undefined,
					markedMissed: entry.markedMissed === true ? true : undefined
				}));
			if (rows.length > 0) relinkFrozen[key] = rows;
		}
	}

	const deliveries: NonNullable<PersistedTaskState['deliveries']> = {};
	if (record.deliveries && typeof record.deliveries === 'object') {
		for (const [deliveryKey, value] of Object.entries(record.deliveries as Record<string, unknown>)) {
			if (!deliveryKey.trim() || !value || typeof value !== 'object') continue;
			const saved = value as Record<string, unknown>;
			if (typeof saved.projectPath !== 'string' || typeof saved.taskId !== 'string') continue;
			deliveries[deliveryKey] = {
				projectPath: saved.projectPath,
				taskId: saved.taskId,
				at: typeof saved.at === 'number' && Number.isFinite(saved.at) ? saved.at : 0
			};
		}
	}

	return { tasks, origins, views, removed, remoteQueues, deliveries, queueAliases, relinkFrozen };
}

/**
 * Filtra e normalizza i task caricati:
 * - Scarta task senza testo e senza immagini.
 * - Resetta lo stato a 'queued' per task che erano rimasti 'dispatching'.
 */
export function sanitizeLoadedTasks(tasks: StudioTask[], defaultProjectPath?: string): StudioTask[] {
	return tasks
		.filter((task) => task.prompt.trim() || (task.images && task.images.length > 0))
		.map((task) => {
			let options = task.options ? { ...task.options } : undefined;

			if (options) {
				const rawOptions = options as Record<string, unknown>;
				let directives: TaskDirectiveSnapshot[] = Array.isArray(rawOptions.directives)
					? (rawOptions.directives.filter(isTaskDirectiveSnapshot) as TaskDirectiveSnapshot[])
					: [];

				// Migrazione deterministica dai campi booleani legacy ai factory snapshots
				const seenIds = new Set(directives.map((d) => d.id));
				if (rawOptions.discussionMode === true) {
					const factory = getFactoryDirective('discussion');
					if (factory && !seenIds.has(factory.id)) {
						directives.push(createDirectiveSnapshot(factory));
						seenIds.add(factory.id);
					}
				}
				if (rawOptions.planMode === true) {
					const factory = getFactoryDirective('plan');
					if (factory && !seenIds.has(factory.id)) {
						directives.push(createDirectiveSnapshot(factory));
						seenIds.add(factory.id);
					}
				}
				if (rawOptions.minimalMode === true) {
					const factory = getFactoryDirective('minimal');
					if (factory && !seenIds.has(factory.id)) {
						directives.push(createDirectiveSnapshot(factory));
						seenIds.add(factory.id);
					}
				}
				if (rawOptions.researchMode === true) {
					const factory = getFactoryDirective('research');
					if (factory && !seenIds.has(factory.id)) {
						directives.push(createDirectiveSnapshot(factory));
						seenIds.add(factory.id);
					}
				}

				directives.sort((a, b) => a.order - b.order);
				options = {
					role: typeof options.role === 'string' ? options.role : undefined,
					modelSelector: typeof options.modelSelector === 'string' ? options.modelSelector : undefined,
					thinkingLevel: typeof options.thinkingLevel === 'string' ? options.thinkingLevel : undefined,
					includeEditorContext: options.includeEditorContext !== false,
					directives: directives.length > 0 ? directives : undefined,
					prewalk: rawOptions.prewalk === true ? true : undefined
				};
			}

			// `machineId` (F19) arriva dal file scritto anche altrove: una stringa
			// vuota o non stringa è rumore, e un task con macchina invalida non
			// partirebbe mai.
			const {
				schedule: rawSchedule,
				resume: rawResume,
				manualStartOnly,
				machineId: rawMachine,
				branch: rawBranch,
				fieldVersions: rawVersions,
				stateAt: rawStateAt,
				deliveryId: rawDelivery,
				mergedFrom: rawMerged,
				...rest
			} = task;
			const sanitized: StudioTask = {
				...rest,
				options,
				// Il file e' scritto anche da TUI e tool: un titolo malformato si
				// scarta, il task resta.
				title: typeof task.title === 'string' && task.title.trim() ? task.title.trim() : undefined,
				titleHash: typeof task.titleHash === 'string' ? task.titleHash : undefined,
				projectPath: task.projectPath ?? defaultProjectPath ?? '',
				status: task.status === 'dispatching' ? ('queued' as const) : task.status
			};
			if (task.imageRefs !== undefined) {
				let end = 0;
				if (!Array.isArray(task.imageRefs) || !task.imageRefs.every(ref => {
					if (!ref || !Number.isInteger(ref.image) || ref.image < 0 || ref.image >= (task.images?.length ?? 0)
						|| !Number.isInteger(ref.start) || !Number.isInteger(ref.end)
						|| ref.start < end || ref.end <= ref.start || ref.end > task.prompt.length) return false;
					end = ref.end;
					return true;
				})) delete sanitized.imageRefs;
			}
			// Programmazione e ripresa: si tengono solo se valide, e una chiave
			// assente resta assente (niente `schedule: undefined` nel record).
			const schedule = normalizeTaskSchedule(rawSchedule);
			if (schedule) sanitized.schedule = schedule;
			const resume = normalizeTaskResume(rawResume);
			if (resume) sanitized.resume = resume;
			if (manualStartOnly === true) sanitized.manualStartOnly = true;
			if (typeof rawMachine === 'string' && rawMachine.trim()) sanitized.machineId = rawMachine.trim();
			// Ramo richiesto dal task (CMP-020/022): scritto anche da tool e TUI,
			// quindi un valore vuoto o non stringa si scarta senza toccare Git.
			if (typeof rawBranch === 'string' && rawBranch.trim()) sanitized.branch = rawBranch.trim();
			// Metadati del formato per campo (S11-Q3): una voce scritta da un tool
			// che non li conosce non li ha, e vale il suo `updatedAt`.
			const versions = parseFieldVersions(rawVersions);
			if (versions) sanitized.fieldVersions = versions;
			if (typeof rawStateAt === 'number' && Number.isFinite(rawStateAt) && rawStateAt >= 0) {
				sanitized.stateAt = rawStateAt;
			}
			if (typeof rawDelivery === 'string' && rawDelivery.trim()) sanitized.deliveryId = rawDelivery.trim();
			const mergedFrom = parseMergedFrom(rawMerged);
			if (mergedFrom) sanitized.mergedFrom = mergedFrom;
			return sanitized;
		});
}

/**
 * Parsing e validazione di un file `.omp/tasks.json`.
 */
export function parseProjectTasksFile(raw: string, defaultProjectPath?: string): StudioTask[] {
	return parseProjectTaskFile(raw, defaultProjectPath).tasks;
}

/**
 * File completo: task e ricevute di consegna (S11-Q1/Q2). Le ricevute sono
 * metadati del file, non task: un file vecchio non ne ha e resta valido.
 */
export function parseProjectTaskFile(
	raw: string,
	defaultProjectPath?: string
): { tasks: StudioTask[]; receipts: TaskDeliveryReceipts } {
	if (!raw || !raw.trim()) return { tasks: [], receipts: {} };
	// Un JSON illeggibile lancia: trattarlo come coda vuota porterebbe il
	// prossimo salvataggio a sovrascrivere il file e cancellare i task.
	const parsed = JSON.parse(raw) as unknown;
	let candidateTasks: unknown[] = [];
	let receipts: TaskDeliveryReceipts = {};
	if (Array.isArray(parsed)) {
		candidateTasks = parsed;
	} else if (parsed && typeof parsed === 'object') {
		const record = parsed as Record<string, unknown>;
		if (Array.isArray(record.tasks)) {
			candidateTasks = record.tasks;
		}
		receipts = parseDeliveryReceipts(record.receipts);
	}
	const valid = candidateTasks.filter(isStudioTask);
	return { tasks: sanitizeLoadedTasks(valid, defaultProjectPath), receipts };
}

/** Valida le ricevute: una voce malformata si scarta, le altre restano. */
export function parseDeliveryReceipts(value: unknown): TaskDeliveryReceipts {
	const receipts: TaskDeliveryReceipts = {};
	if (!value || typeof value !== 'object' || Array.isArray(value)) return receipts;
	for (const [deliveryId, entry] of Object.entries(value as Record<string, unknown>)) {
		if (!deliveryId.trim() || !entry || typeof entry !== 'object') continue;
		const raw = entry as Record<string, unknown>;
		if (typeof raw.taskId !== 'string' || !raw.taskId.trim()) continue;
		const at = typeof raw.at === 'number' && Number.isFinite(raw.at) && raw.at >= 0 ? raw.at : 0;
		receipts[deliveryId] = { taskId: raw.taskId.trim(), at };
	}
	return receipts;
}

/**
 * Serializzazione per il file `.omp/tasks.json` di un progetto.
 */
export function serializeProjectTasksFile(
	tasks: StudioTask[],
	receipts?: TaskDeliveryReceipts
): string {
	const clean: TaskDeliveryReceipts = {};
	for (const [deliveryId, entry] of Object.entries(receipts ?? {})) {
		if (entry && typeof entry.taskId === 'string' && entry.taskId.trim()) clean[deliveryId] = entry;
	}
	const payload: ProjectTaskFile = {
		version: 1,
		tasks: tasks.map((task) => ({
			...task,
			// Assicuriamo che 'dispatching' non venga mai persistito come tale
			status: task.status === 'dispatching' ? 'queued' : task.status
		})),
		...(Object.keys(clean).length > 0 ? { receipts: clean } : {})
	};
	return JSON.stringify(payload, null, 2);
}

/** Tetto di lanci conservati per progetto e di lanci con payload completo. */
const ORIGINS_PER_PROJECT = 50;
const ORIGINS_WITH_PAYLOAD = 3;

/**
 * Le origini sono lo storico dei lanci: danno il titolo alla sessione appena
 * nata e sono l'unica copia del prompt di un task uscito dalla coda. Prompt e
 * immagini pesano quanto il task (uno screenshot vale centinaia di KB) e lo
 * store globale viene riscritto per intero a ogni modifica di coda: oltre i
 * lanci recenti si conserva quindi solo l'identita' del lancio.
 */
export function pruneOrigins(origins: TaskSessionOrigin[]): TaskSessionOrigin[] {
	const byProject = new Map<string, TaskSessionOrigin[]>();
	for (const origin of origins) {
		const bucket = byProject.get(origin.projectPath);
		if (bucket) bucket.push(origin);
		else byProject.set(origin.projectPath, [origin]);
	}

	const kept: TaskSessionOrigin[] = [];
	for (const bucket of byProject.values()) {
		bucket.sort((left, right) => right.launchedAt - left.launchedAt);
		for (const [index, origin] of bucket.slice(0, ORIGINS_PER_PROJECT).entries()) {
			if (index < ORIGINS_WITH_PAYLOAD) {
				kept.push(origin);
				continue;
			}
			kept.push({ ...origin, prompt: undefined, images: undefined, options: undefined });
		}
	}
	return kept;
}

/**
 * Fonde lo storico dei lanci di un'altra finestra con quello locale.
 *
 * L'array arriva completo ma puo' essere piu' vecchio: sostituirlo
 * cancellerebbe il lancio appena registrato in questa finestra, cioe' l'unica
 * copia del prompt di un task che ha lasciato la coda. A parita' di lancio
 * vince la copia piu' recente, e a parita' di istante quella che porta ancora
 * il prompt.
 */
export function mergeOriginRecords(
	local: TaskSessionOrigin[],
	incoming: TaskSessionOrigin[]
): TaskSessionOrigin[] {
	const byKey = new Map<string, TaskSessionOrigin>();
	for (const origin of [...local, ...incoming]) {
		const key = `${origin.projectPath}\u0000${origin.sessionId}`;
		const known = byKey.get(key);
		const wins =
			!known ||
			origin.launchedAt > known.launchedAt ||
			(origin.launchedAt === known.launchedAt && Boolean(origin.prompt) && !known.prompt);
		if (wins) byKey.set(key, origin);
	}
	return pruneOrigins([...byKey.values()]);
}

/**
 * Serializza lo stato per la scrittura in tasks.json globale.
 */
export function serializeTaskState(state: PersistedTaskState): string {
	return JSON.stringify(state, null, 2);
}

/**
 * Applica le direttive del task al testo del prompt delegando ad applyTaskDirectives.
 * Supporta sia gli snapshot moderni `directives` sia il fallback per campi booleani legacy.
 */
export function applyTaskModeDirectives(prompt: string, options?: StudioTaskOptions): string {
	if (!options) return prompt.trim();
	if (options.directives && options.directives.length > 0) {
		return applyTaskDirectives(prompt, options.directives);
	}
	const raw = options as Record<string, unknown>;
	const legacySnapshots: TaskDirectiveSnapshot[] = [];
	if (raw.discussionMode === true) {
		const d = getFactoryDirective('discussion');
		if (d) legacySnapshots.push(createDirectiveSnapshot(d));
	}
	if (raw.planMode === true) {
		const d = getFactoryDirective('plan');
		if (d) legacySnapshots.push(createDirectiveSnapshot(d));
	}
	if (raw.minimalMode === true) {
		const d = getFactoryDirective('minimal');
		if (d) legacySnapshots.push(createDirectiveSnapshot(d));
	}
	if (raw.researchMode === true) {
		const d = getFactoryDirective('research');
		if (d) legacySnapshots.push(createDirectiveSnapshot(d));
	}
	return applyTaskDirectives(prompt, legacySnapshots.length > 0 ? legacySnapshots : undefined);
}

/**
 * Metadati della fusione (S11-Q3): massimo per gruppo, così la fusione è
 * idempotente e simmetrica. `updatedAt` resta la sintesi più alta.
 */
export function mergeTaskMetadata(local: StudioTask, remote: StudioTask, merged: StudioTask): StudioTask {
	const versions: TaskFieldVersions = { ...(local.fieldVersions ?? {}) };
	for (const [key, value] of Object.entries(remote.fieldVersions ?? {})) {
		if (typeof value !== 'number') continue;
		const current = versions[key as keyof TaskFieldVersions];
		if (typeof current !== 'number' || value > current) versions[key as keyof TaskFieldVersions] = value;
	}
	let summary = Math.max(local.updatedAt, remote.updatedAt, merged.updatedAt);
	for (const value of Object.values(versions)) {
		if (typeof value === 'number' && value > summary) summary = value;
	}
	// Una voce scritta prima del formato non guadagna un `{}` di metadati solo
	// per essere stata fusa: il file resta com'era.
	const hasVersions = Boolean(local.fieldVersions || remote.fieldVersions);
	const next: StudioTask = {
		...merged,
		updatedAt: summary,
		...(hasVersions ? { fieldVersions: versions } : {})
	};
	const stateAt = Math.max(
		typeof local.stateAt === 'number' ? local.stateAt : 0,
		typeof remote.stateAt === 'number' ? remote.stateAt : 0
	);
	if (stateAt > 0) next.stateAt = stateAt;
	if (!next.createdAt && remote.createdAt) next.createdAt = remote.createdAt;
	if (!next.deliveryId && remote.deliveryId) next.deliveryId = remote.deliveryId;
	// Nasce con il task e non cambia: chi lo ha perso lo riprende dall'altra copia.
	if (!next.mergedFrom && remote.mergedFrom) next.mergedFrom = remote.mergedFrom;
	return next;
}

/**
 * Quale titolo resta fra due copie dello stesso task (R-MI-12). Il titolo
 * generato non muove l'istante del testo, quindi non puo' vincere su una
 * modifica dell'utente; ma a parita' di testo una copia che non l'ha ancora non
 * deve cancellarlo, o le due macchine lo rigenerano a vicenda senza fine.
 */
function takeRemoteTitle(local: StudioTask, remote: StudioTask, remoteWins: boolean): boolean {
	const localManual = isManualTitle(local);
	const remoteManual = isManualTitle(remote);
	if (localManual !== remoteManual) return remoteManual;
	if (localManual) {
		const newer = taskFieldVersion(remote, 'content') - taskFieldVersion(local, 'content');
		if (newer !== 0) return newer > 0;
	} else {
		if (local.prompt !== remote.prompt) return remoteWins;
		const localFresh = freshGeneratedTitle(local) !== null;
		const remoteFresh = freshGeneratedTitle(remote) !== null;
		if (localFresh !== remoteFresh) return remoteFresh;
	}
	const value = (task: StudioTask) => JSON.stringify([task.title ?? '', task.titleHash ?? '']);
	return value(remote) > value(local);
}

/** Il formato dei task, nella forma che serve a `mergeQueues`/`mergeHostQueue`. */
export const STUDIO_TASK_FIELD_SPEC: FieldMergeSpec<StudioTask> = {
	groups: TASK_FIELD_GROUPS,
	keys: TASK_FIELD_KEYS,
	version: (task, group) => taskFieldVersion(task, group as TaskFieldGroup),
	lifecycleAt: taskLifecycleAt,
	mergeMeta: mergeTaskMetadata,
	derived: { content: { keys: ['title', 'titleHash'], takeRemote: takeRemoteTitle } }
};

/**
 * Id deterministico di una consegna (R-MI-15, R-REM-22): un nuovo tentativo
 * con la stessa identità non può creare una seconda voce, nemmeno se la
 * ricevuta è andata persa con un file riscritto da un tool vecchio.
 */
export function deliveryTaskId(deliveryId: string): string {
	const hash = (seed: number): string => {
		let h1 = 0xdeadbeef ^ seed;
		let h2 = 0x41c6ce57 ^ seed;
		for (let index = 0; index < deliveryId.length; index += 1) {
			const code = deliveryId.charCodeAt(index);
			h1 = Math.imul(h1 ^ code, 2654435761);
			h2 = Math.imul(h2 ^ code, 1597334677);
		}
		h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
		h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
		return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
	};
	const hex = hash(0x9e3779b9) + hash(0x85ebca6b);
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
