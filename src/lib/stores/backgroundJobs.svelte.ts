/**
 * Gestore unificato dei job di background per OMP Studio.
 *
 * Una sola coda seriale per tutta l'applicazione:
 * - Priorita' rigorosa: taskTitles > sessionTitles > sessionIndex > gitFetch > updateCheck
 * - Interruttore globale e controlli per-job nelle impostazioni
 * - Cancello di quota (quotaFloor) per modelli a sottoscrizione con finestre limitate
 * - Annullamento puntuale dell'operazione corrente (Rust subprocess kill per AI)
 * - Esecuzione solo nella finestra principale; la Companion riceve viste inerti
 *   e sincronizza via eventi lo stato dei task per mostrare il placeholder.
 */

import { invoke, listen } from '#lib/backend/ipc.ts';
import { localIntelligence } from './localIntelligence.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { untrack } from 'svelte';
import { settingsStore, type BackgroundJobId } from './settings.svelte';
import { taskStore } from './tasks.svelte';
import { projectStore } from './projects.svelte';
import { githubStore } from './github.svelte';
import { studioUpdaterStore } from './studioUpdater.svelte';
import { ompUpdater } from './ompUpdater.svelte';
import { quotaStore } from './quota.svelte';
import { windowLabel, broadcastToWindows, listenFromWindows } from './windowBridge';
import { freshGeneratedTitle, isManualTitle, promptHash } from './taskTitle';
import { taskPreparation } from './taskPreparation.svelte';
import { normalizeProjectPath } from '../utils/paths';
import { stripEditorContext } from '../editor/editorContextParsing';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import {
	BACKGROUND_JOB_ORDER,
	evaluateQuotaGate,
	pickNextJob,
	type JobPauseReason,
	type JobStateForPicker,
	type QuotaGateResult
} from './backgroundJobsHelpers';

export type { BackgroundJobId, JobPauseReason };

export interface BackgroundJobView {
	id: BackgroundJobId;
	usesAi: boolean;
	enabled: boolean;
	pending: number;
	running: { label: string; startedAt: number } | null;
	lastRun: { at: number; ok: boolean; detail?: string } | null;
	paused: JobPauseReason;
	quota: { provider: string; remainingPct: number } | null;
}

export interface SessionIndexStats {
	scanned: number;
	updated: number;
	removed: number;
	durationMs: number;
}

export interface UntitledSession {
	sessionId: string;
	prompt: string;
}

export const TASK_TITLES_GENERATING_EVENT = 'studio-task-titles-generating';
export const TASK_TITLES_SYNC_REQUEST_EVENT = 'studio-task-titles-sync-request';

function getTaskQuietDelayMs(): number {
	const sec = settingsStore.backgroundJobs.taskTitleQuietSeconds ?? 2;
	return Math.max(1, Math.min(60, sec)) * 1000;
}
const TICK_MS = 60_000;
const SESSION_INDEX_INTERVALS_MS = {
	timer: 60_000,
	/** A finestra nascosta nessuno guarda lo storico: basta non restare indietro. */
	hidden: 5 * 60_000,
	/** Riaprire lo storico ripetutamente non riscansiona l'albero: le sessioni del
	 *  progetto le rilegge comunque `sessions_list`. */
	history: 10_000,
	manual: 0
} as const;
export type SessionIndexTrigger = keyof typeof SESSION_INDEX_INTERVALS_MS;

export function sessionIndexDue(lastAt: number, now: number, trigger: SessionIndexTrigger): boolean {
	return now - lastAt >= SESSION_INDEX_INTERVALS_MS[trigger];
}
export const GIT_FETCH_MIN_INTERVAL_MS = 5 * 60_000;
/** Al ritorno in primo piano il fetch non deve ripetersi a ogni alt-focus:
 * un minimo di 90 s per repository, piu' basso del tick periodico (PERF-020). */
export const GIT_FETCH_FOCUS_MIN_INTERVAL_MS = 90_000;
const UPDATE_CHECK_MIN_INTERVAL_MS = 6 * 3600 * 1000;

export type GitFetchTrigger = 'timer' | 'focus' | 'manual';

/** Percorsi da mettere in coda per il trigger: il gesto esplicito salta il
 * minimo, fuoco e tick lo rispettano (PERF-020). Puro per i test a orologio finto. */
export function gitFetchDuePaths(
	targetPaths: readonly string[],
	lastFetchAt: ReadonlyMap<string, number>,
	now: number,
	trigger: GitFetchTrigger
): string[] {
	if (trigger === 'manual') return [...targetPaths];
	const minInterval = trigger === 'focus' ? GIT_FETCH_FOCUS_MIN_INTERVAL_MS : GIT_FETCH_MIN_INTERVAL_MS;
	return targetPaths.filter((path) => now - (lastFetchAt.get(normalizeProjectPath(path).toLowerCase()) ?? 0) >= minInterval);
}

type TimerHandle = ReturnType<typeof setTimeout>;
const settling = new Map<string, TimerHandle>();
const taskTitlesQueue: string[] = [];
const taskTitlesQueued = new Set<string>();
const failedFor = new Map<string, string>();
const cancelledFor = new Map<string, string>();
let runningTask = $state<{ taskId: string; projectPath?: string; hash: string } | null>(null);
let generatingIds = $state<string[]>([]);

function taskTitleKey(taskId: string, projectPath?: string): string {
	// Due copie dello stesso progetto possono avere lo stesso id task: il
	// percorso tiene separati attesa, titolo e fallimento.
	return projectPath ? `${normalizeProjectPath(projectPath).toLowerCase()}\u0000${taskId}` : taskId;
}

function taskIdFromTitleKey(key: string): string {
	const separator = key.indexOf('\u0000');
	return separator >= 0 ? key.slice(separator + 1) : key;
}

function projectPathFromTitleKey(key: string): string | undefined {
	const separator = key.indexOf('\u0000');
	return separator >= 0 ? key.slice(0, separator) : undefined;
}

/** Il titolo nasce dal solo testo dell'utente, senza i blocchi di contesto dell'editor. */
function titlePromptSource(prompt: string): string {
	return stripEditorContext(prompt).trim();
}

interface SessionTitleJobItem {
	sessionId: string;
	prompt: string;
	projectPath?: string;
	priority?: boolean;
	onTitle?: (title: string) => void;
	resolve: (title: string | null) => void;
}
const sessionTitlesQueue: SessionTitleJobItem[] = [];
const sessionTitleQueuedIds = new Set<string>();
const failedSessionFor = new Map<string, string>();
const cancelledSessionFor = new Map<string, string>();
let runningSession = $state<{ sessionId: string; prompt: string } | null>(null);

let sessionIndexPending = $state(false);
let lastSessionIndexAt = 0;

interface QueuedGitFetch {
	path: string;
	force: boolean;
	minIntervalMs: number;
}
const gitFetchQueue: QueuedGitFetch[] = [];
const gitFetchQueued = new Set<string>();
const lastProjectFetchAt = new Map<string, number>();
let runningGitFetchPath = $state<string | null>(null);

let updateCheckPending = $state(false);
let lastUpdateCheckAt = 0;
let modelConfigGetter: (() => {
	modelRoles?: Record<string, string | undefined> | null;
	knownSelectors?: ReadonlySet<string>;
	catalog?: ReadonlyArray<{ selector: string; provider?: string; id?: string }>;
}) | null = null;


let allPaused = $state(false);
const userPaused = $state(new Set<BackgroundJobId>());

let runningJobId = $state<BackgroundJobId | null>(null);
let runningState = $state<{ label: string; startedAt: number } | null>(null);
let isDraining = false;
let currentCancelFn: (() => void) | null = null;
let currentJobId: string | null = null;

// Ultimi esiti
const lastRun = $state<Record<BackgroundJobId, { at: number; ok: boolean; detail?: string } | null>>({
	taskTitles: null,
	sessionTitles: null,
	sessionIndex: null,
	gitFetch: null,
	updateCheck: null
});

// Listener e timer
let tickIntervalId: ReturnType<typeof setInterval> | null = null;
let effectRootCleanup: (() => void) | null = null;
let teardownListeners: (() => void) | null = null;
let isInitialized = false;

function syncGeneratingState(): void {
	const current = Array.from(
		new Set([
			...Array.from(settling.keys(), taskIdFromTitleKey),
			...Array.from(taskTitlesQueued, taskIdFromTitleKey),
			...(runningTask ? [runningTask.taskId] : [])
		])
	);
	const changed =
		current.length !== generatingIds.length ||
		current.some((id, idx) => id !== generatingIds[idx]);
	if (changed) {
		generatingIds = current;
		if (windowLabel === 'main') {
			void broadcastToWindows(TASK_TITLES_GENERATING_EVENT, current);
		}
	}
}

if (windowLabel === 'main') {
	void listenFromWindows(TASK_TITLES_SYNC_REQUEST_EVENT, () => {
		void broadcastToWindows(TASK_TITLES_GENERATING_EVENT, generatingIds);
	});
} else {
	void listenFromWindows<string[]>(TASK_TITLES_GENERATING_EVENT, (remoteIds) => {
		generatingIds = Array.isArray(remoteIds) ? remoteIds : [];
	}).then(() => {
		void broadcastToWindows(TASK_TITLES_SYNC_REQUEST_EVENT, {});
	});
}

export function isTaskTitleGenerating(taskId: string): boolean {
	return generatingIds.includes(taskId);
}

function findTaskForTitle(taskId: string, projectPath?: string) {
	return projectPath ? taskStore.taskInProject(projectPath, taskId) : taskStore.taskById(taskId);
}

function wantsTaskTitle(taskId: string, projectPath?: string): boolean {
	if (windowLabel !== 'main') return false;
	if (!settingsStore.backgroundJobs.enabled || !settingsStore.backgroundJobs.jobs.taskTitles.enabled) return false;
	const key = taskTitleKey(taskId, projectPath);
	const task = findTaskForTitle(taskId, projectPath);
	if (!task || task.status !== 'queued' || !titlePromptSource(task.prompt)) return false;
	// AUT-093: preserva manuali - se il task ha già un titolo manuale (titleHash === 'manual' o !titleHash con title presente), non rigenerare
	if (isManualTitle(task)) return false;
	// La riscrittura di un'unione restituisce anche il titolo: niente doppia chiamata.
	if (task.mergedFrom && taskPreparation.state(task)?.status === 'pending') return false;
	const hash = promptHash(task.prompt);
	return (
		freshGeneratedTitle(task) === null &&
		failedFor.get(key) !== hash &&
		cancelledFor.get(key) !== hash
	);
}

export function requestTaskTitle(taskId: string, projectPath?: string): void {
	if (windowLabel !== 'main') return;
	const resolved = findTaskForTitle(taskId, projectPath);
	const scopePath = projectPath ?? resolved?.projectPath;
	const key = taskTitleKey(taskId, scopePath);
	if (!wantsTaskTitle(taskId, scopePath)) {
		if (settling.has(key) || taskTitlesQueued.has(key)) {
			clearTimeout(settling.get(key));
			settling.delete(key);
			taskTitlesQueued.delete(key);
			const idx = taskTitlesQueue.indexOf(key);
			if (idx >= 0) taskTitlesQueue.splice(idx, 1);
			syncGeneratingState();
		}
		return;
	}

	const task = resolved;
	if (!task) return;
	const hash = promptHash(task.prompt);

	if (runningTask?.taskId === taskId && runningTask.projectPath === scopePath && runningTask.hash === hash) {
		if (settling.has(key)) {
			clearTimeout(settling.get(key));
			settling.delete(key);
			syncGeneratingState();
		}
		return;
	}

	clearTimeout(settling.get(key));
	settling.set(
		key,
		setTimeout(() => {
			settling.delete(key);
			if (
				taskTitlesQueued.has(key) ||
				(runningTask?.taskId === taskId && runningTask.projectPath === scopePath && runningTask.hash === hash)
			) {
				syncGeneratingState();
				return;
			}
			taskTitlesQueued.add(key);
			taskTitlesQueue.push(key);
			syncGeneratingState();
			void drain();
		}, getTaskQuietDelayMs())
	);
	syncGeneratingState();
}

function sweepUntitledTasks(): void {
	if (windowLabel !== 'main') return;
	for (const task of taskStore.tasks) {
		const key = taskTitleKey(task.id, task.projectPath);
		if (
			settling.has(key) ||
			taskTitlesQueued.has(key) ||
			(runningTask?.taskId === task.id && runningTask.projectPath === task.projectPath)
		) {
			continue;
		}
		if (wantsTaskTitle(task.id, task.projectPath)) requestTaskTitle(task.id, task.projectPath);
	}
}

export function requestSessionTitle(
	sessionId: string,
	prompt: string,
	options?: { topPriority?: boolean }
): Promise<string | null> {
	if (windowLabel !== 'main' || !titlePromptSource(prompt)) {
		return Promise.resolve(null);
	}
	const hash = promptHash(prompt);
	if (failedSessionFor.get(sessionId) === hash || cancelledSessionFor.get(sessionId) === hash) {
		return Promise.resolve(null);
	}

	const { promise, resolve } = Promise.withResolvers<string | null>();
	const item: SessionTitleJobItem = {
		sessionId,
		prompt,
		projectPath: sessionRegistry.findSessionById(sessionId)?.cwd,
		priority: options?.topPriority ?? false,
		resolve
	};
	if (options?.topPriority) {
		sessionTitlesQueue.unshift(item);
	} else {
		sessionTitlesQueue.push(item);
	}
	sessionTitleQueuedIds.add(sessionId);
	void drain();
	return promise;
}

export function generateSessionTitle(sessionId: string, prompt: string): Promise<string | null> {
	return requestSessionTitle(sessionId, prompt, { topPriority: true });
}

/**
 * Rileva se una sessione è un'esecuzione di automazione già titolata con regola/data (AUT-094).
 */
export function isSessionAutomationTitled(entry: { sessionId: string; prompt?: string }): boolean {
	const id = entry.sessionId.toLowerCase();
	if (id.startsWith('auto-') || id.startsWith('automation-') || id.includes('_automation_')) {
		return true;
	}
	const p = (entry.prompt || '').trim();
	if (p.startsWith('[Automazione:') || p.startsWith('[Automation:') || p.startsWith('Automazione:')) {
		return true;
	}
	return false;
}

/**
 * Conteggio delle sessioni prive di titolo nella cronologia per anteprima backfill manuale (AUT-094).
 */
export async function getMissingSessionTitlesCount(): Promise<number> {
	if (windowLabel !== 'main') return 0;
	try {
		const untitled = await invoke<UntitledSession[]>('session_index_untitled', { limit: 500 });
		if (!Array.isArray(untitled)) return 0;
		return untitled.filter((e) => e.sessionId && e.prompt?.trim() && !isSessionAutomationTitled(e)).length;
	} catch {
		return 0;
	}
}

/**
 * Anteprima del backfill manuale dei titoli mancanti con verifica cancello di quota.
 */
export async function previewSessionTitlesBackfill(): Promise<{
	count: number;
	quotaGate: QuotaGateResult;
}> {
	const count = await getMissingSessionTitlesCount();
	const quotaGate = getQuotaGate('sessionTitles');
	return { count, quotaGate };
}

/**
 * Avvia il recupero manuale dei titoli mancanti nella cronologia (AUT-094).
 * Nessun sweep automatico: l'utente avvia e controlla l'operazione.
 */
export async function startSessionTitlesBackfill(): Promise<{ queued: number }> {
	if (windowLabel !== 'main') return { queued: 0 };
	try {
		const untitled = await invoke<UntitledSession[]>('session_index_untitled', { limit: 500 });
		if (!Array.isArray(untitled)) return { queued: 0 };
		let queued = 0;
		for (const entry of untitled) {
			if (!entry.sessionId || !titlePromptSource(entry.prompt ?? '') || isSessionAutomationTitled(entry)) continue;
			const hash = promptHash(entry.prompt);
			if (
				failedSessionFor.get(entry.sessionId) === hash ||
				cancelledSessionFor.get(entry.sessionId) === hash ||
				sessionTitleQueuedIds.has(entry.sessionId) ||
				runningSession?.sessionId === entry.sessionId
			) {
				continue;
			}
			sessionTitleQueuedIds.add(entry.sessionId);
			sessionTitlesQueue.push({
				sessionId: entry.sessionId,
				prompt: entry.prompt,
				projectPath: sessionRegistry.findSessionById(entry.sessionId)?.cwd,
				resolve: () => {}
			});
			queued++;
		}
		if (queued > 0) void drain();
		return { queued };
	} catch {
		return { queued: 0 };
	}
}

function getOpenCanonicalPaths(): string[] {
	const paths: string[] = [];
	const seen = new Set<string>();
	// Il fetch di una copia remota spetta alla macchina che la possiede.
	for (const p of projectStore.localProjects) {
		if (!p.labDraft && p.canonicalProjectPath) {
			const norm = normalizeProjectPath(p.canonicalProjectPath).toLowerCase();
			if (!seen.has(norm)) {
				seen.add(norm);
				paths.push(p.canonicalProjectPath);
			}
		}
	}
	return paths;
}

function enqueueGitFetch(trigger: GitFetchTrigger = 'timer'): void {
	if (windowLabel !== 'main') return;
	// PF-A1: fino alla riconciliazione `projects` contiene l'istantanea del
	// primo fotogramma, che puo' nominare un repository tolto dal disco. Ogni
	// ingresso (tick, fuoco, «esegui ora») passa di qui: nessun fetch prima.
	// `startProjectJobs` lo rilancia appena i progetti sono quelli veri.
	if (!projectStore.ready) return;
	const targets = gitFetchDuePaths(getOpenCanonicalPaths(), lastProjectFetchAt, Date.now(), trigger);
	const force = trigger === 'manual';
	const minIntervalMs = trigger === 'focus' ? GIT_FETCH_FOCUS_MIN_INTERVAL_MS : GIT_FETCH_MIN_INTERVAL_MS;
	for (const path of targets) {
		const key = normalizeProjectPath(path).toLowerCase();
		if (!gitFetchQueued.has(key) && runningGitFetchPath !== key) {
			gitFetchQueued.add(key);
			gitFetchQueue.push({ path, force, minIntervalMs });
		}
	}
	if (gitFetchQueue.length > 0) void drain();
}

function enqueueSessionIndex(trigger: SessionIndexTrigger = 'timer'): void {
	if (windowLabel !== 'main') return;
	if (!sessionIndexDue(lastSessionIndexAt, Date.now(), trigger)) return;
	sessionIndexPending = true;
	void drain();
}

function enqueueUpdateCheck(force = false): void {
	if (windowLabel !== 'main') return;
	const now = Date.now();
	if (!force && now - lastUpdateCheckAt < UPDATE_CHECK_MIN_INTERVAL_MS) return;
	updateCheckPending = true;
	void drain();
}

/**
 * PF-Q7: il controllo aggiornamenti (Studio e `omp update --check`) va in rete
 * con processi veri. All'avvio aspettava il proprio turno nella coda insieme
 * all'apertura della prima sessione; ora parte dopo il primo `composer ready`
 * (o dopo dieci secondi), quando la finestra e' gia' disegnata.
 */
function scheduleStartupUpdateCheck(): void {
	if (typeof window === 'undefined') {
		enqueueUpdateCheck(false);
		return;
	}
	let fired = false;
	let timer = 0;
	const fire = () => {
		if (fired) return;
		fired = true;
		window.clearTimeout(timer);
		window.removeEventListener('studio-active-session-ready', fire);
		enqueueUpdateCheck(false);
		void drain();
	};
	timer = window.setTimeout(fire, 10_000);
	window.addEventListener('studio-active-session-ready', fire, { once: true });
}

function getQuotaGate(jobId: BackgroundJobId, forOmp = false): QuotaGateResult {
	if (!forOmp && localIntelligence.mode !== 'omp') return { paused: false, quota: null };
	if (jobId !== 'taskTitles' && jobId !== 'sessionTitles') {
		return { paused: false, quota: null };
	}
	const cfg = modelConfigGetter?.();
	const bg = settingsStore.backgroundJobs;
	return evaluateQuotaGate({
		modelOverride: bg.jobs[jobId]?.model,
		modelRoles: cfg?.modelRoles,
		knownSelectors: cfg?.knownSelectors,
		catalog: cfg?.catalog,
		reports: quotaStore.reports,
		quotaFloorPct: bg.quotaFloorPct ?? 30,
		quotaShortPct: bg.quotaShortPct ?? bg.quotaFloorPct ?? 30,
		quotaWeeklyPct: bg.quotaWeeklyPct ?? bg.quotaFloorPct ?? 30,
		quotaOtherPct: bg.quotaOtherPct ?? bg.quotaFloorPct ?? 30,
		quotaWindows: bg.quotaWindows
	});
}

async function runTitleGeneration(options: {
	job: 'taskTitles' | 'sessionTitles';
	prompt: string;
	model: string | undefined;
	jobId: string;
	projectPath: string | null;
	claimId: string;
	logMessage: string;
	merged?: boolean;
}): Promise<{ title: string | null; wasCancelled: boolean }> {
	currentJobId = options.jobId;
	currentCancelFn = () => {
		void invoke('background_job_cancel', { jobId: options.jobId });
	};

	let title: string | null = null;
	let wasCancelled = false;
	try {
		const local = await localIntelligence.generate({
			kind: options.merged ? 'merged' : 'title',
			prompt: options.prompt,
			jobId: options.jobId
		});
		if (local !== undefined) {
			title = local;
		} else if (!getQuotaGate(options.job, true).paused) {
			title = await invoke<string | null>('generate_task_title', {
				prompt: options.prompt,
				model: options.model || null,
				jobId: options.jobId,
				projectPath: options.projectPath,
				...(options.merged !== undefined ? { merged: options.merged } : {})
			});
		}
	} catch (err) {
		if (String(err).toLowerCase().includes('cancel')) {
			wasCancelled = true;
		} else {
			console.warn(options.logMessage, err);
		}
	} finally {
		currentJobId = null;
		currentCancelFn = null;
		try {
			await invoke('automations_title_release', { id: options.claimId });
		} catch {
			// rilascio non bloccante
		}
	}

	return { title, wasCancelled };
}

async function executeTaskTitles(): Promise<boolean> {
	const key = taskTitlesQueue[0];
	if (!key) return true;
	const taskId = taskIdFromTitleKey(key);
	const projectPath = projectPathFromTitleKey(key);

	if (!wantsTaskTitle(taskId, projectPath)) {
		taskTitlesQueue.shift();
		taskTitlesQueued.delete(key);
		syncGeneratingState();
		return true;
	}

	const task = findTaskForTitle(taskId, projectPath);
	if (!task) {
		taskTitlesQueue.shift();
		taskTitlesQueued.delete(key);
		syncGeneratingState();
		return true;
	}
	const rawPrompt = task.prompt;
	const prompt = titlePromptSource(rawPrompt);
	const hash = promptHash(rawPrompt);
	const projectForTitle = projectPath ?? task.projectPath ?? null;
	if (!prompt) {
		taskTitlesQueue.shift();
		taskTitlesQueued.delete(key);
		syncGeneratingState();
		return true;
	}

	// AUT-041: acquisizione slot globale prima di dequeue e markrunning
	const claimId = `task_title_${taskId}`;
	let claimed = false;
	try {
		claimed = await invoke<boolean>('automations_title_claim', { id: claimId });
	} catch {
		claimed = true;
	}
	if (!claimed) {
		// Cap generale o precedenza interattiva / automazione personale: resta in attesa senza markrunning o failedFor
		return false;
	}

	taskTitlesQueue.shift();
	taskTitlesQueued.delete(key);

	runningTask = { taskId, projectPath, hash };
	runningJobId = 'taskTitles';
	runningState = {
		label: prompt.trim().slice(0, 36) || taskId,
		startedAt: Date.now()
	};
	syncGeneratingState();

	const jobModel = settingsStore.backgroundJobs.jobs.taskTitles.model.trim();
	const { title, wasCancelled } = await runTitleGeneration({
		prompt,
		model: jobModel || undefined,
		job: 'taskTitles',
		jobId: `task_title_${taskId}_${Date.now()}`,
		projectPath: projectForTitle,
		claimId,
		logMessage: 'Titolo del task non generato:',
		merged: !!task.mergedFrom
	});

	runningTask = null;
	runningJobId = null;
	runningState = null;

	const current = findTaskForTitle(taskId, projectPath);
	if (!current || promptHash(current.prompt) !== hash) {
		syncGeneratingState();
		return true;
	}

	clearTimeout(settling.get(key));
	settling.delete(key);

	if (wasCancelled) {
		cancelledFor.set(key, hash);
		lastRun.taskTitles = { at: Date.now(), ok: false, detail: 'cancelled' };
	} else if (title) {
		taskStore.setTaskTitle(taskId, title, hash, projectPath);
		lastRun.taskTitles = { at: Date.now(), ok: true };
	} else {
		failedFor.set(key, hash);
		lastRun.taskTitles = { at: Date.now(), ok: false, detail: 'no title' };
	}
	syncGeneratingState();
	return true;
}

async function executeSessionTitles(): Promise<boolean> {
	const item = sessionTitlesQueue[0];
	if (!item) return true;

	const rawPrompt = item.prompt;
	const prompt = titlePromptSource(rawPrompt);
	if (!prompt) {
		sessionTitlesQueue.shift();
		sessionTitleQueuedIds.delete(item.sessionId);
		item.resolve(null);
		return true;
	}
	const hash = promptHash(rawPrompt);

	// AUT-041: acquisizione slot globale prima di dequeue e markrunning
	const claimId = `session_title_${item.sessionId}`;
	let claimed = false;
	try {
		claimed = await invoke<boolean>('automations_title_claim', { id: claimId });
	} catch {
		claimed = true;
	}
	if (!claimed) {
		return false;
	}

	sessionTitlesQueue.shift();
	sessionTitleQueuedIds.delete(item.sessionId);

	runningSession = { sessionId: item.sessionId, prompt };
	runningJobId = 'sessionTitles';
	runningState = {
		label: prompt.trim().slice(0, 36) || item.sessionId,
		startedAt: Date.now()
	};

	const jobModel = settingsStore.backgroundJobs.jobs.sessionTitles.model.trim();
	const { title, wasCancelled } = await runTitleGeneration({
		prompt,
		model: jobModel || undefined,
		job: 'sessionTitles',
		jobId: `session_title_${item.sessionId}_${Date.now()}`,
		projectPath: item.projectPath ?? null,
		claimId,
		logMessage: 'Titolo della sessione non generato:'
	});

	runningSession = null;
	runningJobId = null;
	runningState = null;

	if (wasCancelled) {
		cancelledSessionFor.set(item.sessionId, hash);
		lastRun.sessionTitles = { at: Date.now(), ok: false, detail: 'cancelled' };
		item.resolve(null);
	} else if (title) {
		try {
			await invoke('session_title_save', { sessionId: item.sessionId, title });
		} catch (err) {
			console.warn('Titolo della sessione non salvato:', err);
		}
		item.onTitle?.(title);
		item.resolve(title);
		window.dispatchEvent(new CustomEvent('studio-sessions-refresh', { detail: {} }));
		lastRun.sessionTitles = { at: Date.now(), ok: true };
	} else {
		failedSessionFor.set(item.sessionId, hash);
		lastRun.sessionTitles = { at: Date.now(), ok: false, detail: 'no title' };
		item.resolve(null);
	}
	return true;
}


async function executeSessionIndex(): Promise<void> {
	sessionIndexPending = false;
	runningJobId = 'sessionIndex';
	runningState = { label: m.l10n_state_job_session_index(), startedAt: Date.now() };

	try {
		const stats = await invoke<SessionIndexStats>('session_index_refresh');
		lastSessionIndexAt = Date.now();
		lastRun.sessionIndex = {
			at: Date.now(),
			ok: true,
			detail: stats ? m.l10n_state_job_session_index_detail({ scanned: stats.scanned, updated: stats.updated }) : undefined
		};
		// AUT-094: nessun sweep automatico dello storico durante l'aggiornamento dell'indice
	} catch (err) {
		lastSessionIndexAt = Date.now();
		lastRun.sessionIndex = { at: Date.now(), ok: false, detail: String(err) };
	} finally {
		runningJobId = null;
		runningState = null;
	}
}

async function executeGitFetch(): Promise<void> {
	const next = gitFetchQueue.shift();
	if (!next) return;
	const { path } = next;
	const key = normalizeProjectPath(path).toLowerCase();
	gitFetchQueued.delete(key);
	runningGitFetchPath = key;

	const project = projectStore.projects.find(
		(p) =>
			p.canonicalProjectPath &&
			normalizeProjectPath(p.canonicalProjectPath).toLowerCase() === key
	);
	const label = project?.name || path;

	runningJobId = 'gitFetch';
	runningState = { label, startedAt: Date.now() };
	lastProjectFetchAt.set(key, Date.now());

	try {
		await githubStore.checkRemote(path, next.force, next.minIntervalMs);
		lastRun.gitFetch = { at: Date.now(), ok: true };
	} catch (err) {
		lastRun.gitFetch = { at: Date.now(), ok: false, detail: String(err) };
	} finally {
		runningGitFetchPath = null;
		runningJobId = null;
		runningState = null;
	}
}

async function executeUpdateCheck(): Promise<void> {
	updateCheckPending = false;
	runningJobId = 'updateCheck';
	runningState = { label: m.settings_background_jobs_update_check_title(), startedAt: Date.now() };

	try {
		await studioUpdaterStore.checkUpdate(true);
		await ompUpdater.check();
		lastUpdateCheckAt = Date.now();
		lastRun.updateCheck = { at: Date.now(), ok: true };
	} catch (err) {
		lastUpdateCheckAt = Date.now();
		lastRun.updateCheck = { at: Date.now(), ok: false, detail: String(err) };
	} finally {
		runningJobId = null;
		runningState = null;
	}
}

async function drain(): Promise<void> {
	if (isDraining || windowLabel !== 'main') return;
	isDraining = true;

	try {
		let aiSlotBlocked = false;
		while (true) {
			// AUT-090: sessionIndex, gitFetch, updateCheck continuano anche se enabled=false
			if (allPaused) break;

			const taskGate = getQuotaGate('taskTitles');
			const sessionGate = getQuotaGate('sessionTitles');
			const jobStates: Record<BackgroundJobId, JobStateForPicker> = {
				taskTitles: {
					enabled: settingsStore.backgroundJobs.jobs.taskTitles.enabled && !aiSlotBlocked,
					userPaused: userPaused.has('taskTitles'),
					quotaPaused: taskGate.paused,
					pendingCount: taskTitlesQueue.length
				},
				sessionTitles: {
					enabled: settingsStore.backgroundJobs.jobs.sessionTitles.enabled && !aiSlotBlocked,
					userPaused: userPaused.has('sessionTitles'),
					quotaPaused: sessionGate.paused,
					pendingCount: sessionTitlesQueue.length
				},
				sessionIndex: {
					enabled: settingsStore.backgroundJobs.jobs.sessionIndex.enabled,
					userPaused: userPaused.has('sessionIndex'),
					quotaPaused: false,
					pendingCount: sessionIndexPending ? 1 : 0
				},
				gitFetch: {
					enabled: settingsStore.backgroundJobs.jobs.gitFetch.enabled,
					userPaused: userPaused.has('gitFetch'),
					quotaPaused: false,
					pendingCount: gitFetchQueue.length
				},
				updateCheck: {
					enabled: settingsStore.backgroundJobs.jobs.updateCheck.enabled,
					userPaused: userPaused.has('updateCheck'),
					quotaPaused: false,
					pendingCount: updateCheckPending ? 1 : 0
				}
			};

			const nextJob = pickNextJob(
				settingsStore.backgroundJobs.enabled,
				allPaused,
				jobStates
			);

			if (!nextJob) break;

			switch (nextJob) {
				case 'taskTitles': {
					const ok = await executeTaskTitles();
					if (!ok) {
						aiSlotBlocked = true;
					}
					break;
				}
				case 'sessionTitles': {
					const ok = await executeSessionTitles();
					if (!ok) {
						aiSlotBlocked = true;
					}
					break;
				}
				case 'sessionIndex':
					await executeSessionIndex();
					break;
				case 'gitFetch':
					await executeGitFetch();
					break;
				case 'updateCheck':
					await executeUpdateCheck();
					break;
			}
		}
	} finally {
		isDraining = false;
	}
}

function computeView(id: BackgroundJobId): BackgroundJobView {
	const usesAi = id === 'taskTitles' || id === 'sessionTitles';
	const enabled = settingsStore.backgroundJobs.jobs[id]?.enabled ?? true;
	const isUserPaused = allPaused || userPaused.has(id);
	const gate = usesAi ? getQuotaGate(id) : { paused: false, quota: null };

	let pausedReason: JobPauseReason = null;
	if (usesAi && !settingsStore.backgroundJobs.enabled) {
		pausedReason = 'globalOff';
	} else if (!enabled) {
		pausedReason = 'disabled';
	} else if (isUserPaused) {
		pausedReason = 'userPaused';
	} else if (usesAi && gate.paused) {
		pausedReason = gate.reason === 'unknown' ? 'unknown' : gate.reason === 'noUsableAccount' ? 'noUsableAccount' : 'quotaFloor';
	}

	let pending = 0;
	if (id === 'taskTitles') pending = settling.size + taskTitlesQueue.length;
	else if (id === 'sessionTitles') pending = sessionTitlesQueue.length;
	else if (id === 'sessionIndex') pending = sessionIndexPending ? 1 : 0;
	else if (id === 'gitFetch') pending = gitFetchQueue.length;
	else if (id === 'updateCheck') pending = updateCheckPending ? 1 : 0;

	return {
		id,
		usesAi,
		enabled,
		pending,
		running: runningJobId === id ? runningState : null,
		lastRun: lastRun[id],
		paused: pausedReason,
		quota: gate.quota
	};
}

const INERT_VIEWS: BackgroundJobView[] = BACKGROUND_JOB_ORDER.map((id: BackgroundJobId) => ({
	id,
	usesAi: id === 'taskTitles' || id === 'sessionTitles',
	enabled: false,
	pending: 0,
	running: null,
	lastRun: null,
	paused: null,
	quota: null
}));

export const backgroundJobs = {
	get views(): BackgroundJobView[] {
		if (windowLabel !== 'main') return INERT_VIEWS;
		return BACKGROUND_JOB_ORDER.map(computeView);
	},

	get activeCount(): number {
		if (windowLabel !== 'main') return 0;
		const views = this.views;
		const isRunning = runningState !== null ? 1 : 0;
		return isRunning + views.reduce((sum, v) => sum + v.pending, 0);
	},

	get running(): BackgroundJobView | null {
		if (windowLabel !== 'main' || !runningJobId) return null;
		return this.views.find((v) => v.id === runningJobId) ?? null;
	},

	cancelCurrent(): void {
		if (windowLabel !== 'main') return;
		if (currentCancelFn) {
			currentCancelFn();
		}
	},

	pauseJob(id: BackgroundJobId): void {
		if (windowLabel !== 'main') return;
		userPaused.add(id);
		if (runningJobId === id) {
			this.cancelCurrent();
		}
		if (id === 'taskTitles') {
			for (const timer of settling.values()) clearTimeout(timer);
			settling.clear();
			taskTitlesQueue.length = 0;
			taskTitlesQueued.clear();
			syncGeneratingState();
		} else if (id === 'sessionTitles') {
			for (const item of sessionTitlesQueue.splice(0)) item.resolve(null);
			sessionTitleQueuedIds.clear();
		} else if (id === 'sessionIndex') {
			sessionIndexPending = false;
		} else if (id === 'gitFetch') {
			gitFetchQueue.length = 0;
			gitFetchQueued.clear();
		} else if (id === 'updateCheck') {
			updateCheckPending = false;
		}
	},

	resumeJob(id: BackgroundJobId): void {
		if (windowLabel !== 'main') return;
		userPaused.delete(id);
		if (id === 'taskTitles') {
			cancelledFor.clear();
			sweepUntitledTasks();
		} else if (id === 'sessionTitles') {
			cancelledSessionFor.clear();
			void drain();
			enqueueSessionIndex('manual');
		} else if (id === 'gitFetch') {
			enqueueGitFetch('timer');
		} else if (id === 'updateCheck') {
			enqueueUpdateCheck(false);
		}
		void drain();
	},

	pauseAll(): void {
		if (windowLabel !== 'main') return;
		allPaused = true;
		this.cancelCurrent();
		for (const id of BACKGROUND_JOB_ORDER) {
			this.pauseJob(id);
		}
	},

	resumeAll(): void {
		if (windowLabel !== 'main') return;
		allPaused = false;
		userPaused.clear();
		cancelledFor.clear();
		cancelledSessionFor.clear();
		sweepUntitledTasks();
		enqueueSessionIndex();
		enqueueGitFetch('timer');
		enqueueUpdateCheck(false);
		void drain();
	},

	get allPaused(): boolean {
		return allPaused;
	},

	runNow(id: BackgroundJobId): void {
		if (windowLabel !== 'main') return;
		switch (id) {
			case 'taskTitles':
				sweepUntitledTasks();
				void drain();
				break;
			case 'sessionTitles':
				void startSessionTitlesBackfill();
				break;
			case 'sessionIndex':
				enqueueSessionIndex('manual');
				break;
			case 'gitFetch':
				enqueueGitFetch('manual');
				break;
			case 'updateCheck':
				enqueueUpdateCheck(true);
				break;
		}
	},

	init(options?: {
		getModelConfig?: () => {
			modelRoles?: Record<string, string | undefined> | null;
			knownSelectors?: ReadonlySet<string>;
			catalog?: ReadonlyArray<{ selector: string; provider?: string; id?: string }>;
		};
	}): void {
		if (windowLabel !== 'main' || isInitialized) return;
		isInitialized = true;
		if (options?.getModelConfig) {
			modelConfigGetter = options.getModelConfig;
		}
		// Osservatore reattivo sui task in arrivo (creati da companion o modificati in coda)
		if (typeof window !== 'undefined') {
			$effect.root(() => {
				$effect(() => {
					void settingsStore.backgroundJobs.enabled;
					void settingsStore.backgroundJobs.jobs.taskTitles.enabled;
					// PERF-020: solo struttura/stato della coda. Il testo del prompt
					// lo legge lo sweep dentro `untrack`, al momento del giro.
					for (const task of taskStore.tasks) {
						void [task.id, task.status, task.title, task.titleHash];
					}
					untrack(sweepUntitledTasks);
				});
				return () => {};
			});

			const handleFocus = () => {
				// Al ritorno in primo piano origin si rilegge se e' passato il
				// minimo di 90 s (PERF-020): l'alt-tab ripetuto non deve
				// rifetchare tutti i progetti. Il gesto esplicito resta forzato.
				enqueueGitFetch('focus');
				sweepUntitledTasks();
				void drain();
			};

			const handleHistoryOpened = () => {
				enqueueSessionIndex('history');
			};

			window.addEventListener('focus', handleFocus);
			window.addEventListener('studio-history-opened', handleHistoryOpened);

			let unlistenAutomations: (() => void) | null = null;
			try {
				void listen('automations://changed', () => {
					void drain();
				}).then((u) => {
					unlistenAutomations = u;
				});
			} catch {
				// non-tauri
			}

			teardownListeners = () => {
				window.removeEventListener('focus', handleFocus);
				window.removeEventListener('studio-history-opened', handleHistoryOpened);
				unlistenAutomations?.();
			};
		}

		// Tick periodico per compiti di manutenzione (AUT-094: nessun sweep
		// automatico sessioni storiche). Il fetch di git costa processi veri
		// sull'altra macchina: a finestra nascosta il giro e' sospeso, come per
		// le quote (S7-04, R-MI-58). Titolo e indice restano a basso costo.
		// Questo giro cade a 0 e 60 s; quello delle copie a 30 e 90 (S3-04):
		// partendo insieme si contendevano il SyncGuard a ogni passata.
		tickIntervalId = setInterval(() => {
			if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
				sweepUntitledTasks();
				enqueueSessionIndex('hidden');
				enqueueUpdateCheck(false);
				void drain();
				return;
			}
			sweepUntitledTasks();
			enqueueSessionIndex();
			enqueueGitFetch('timer');
			enqueueUpdateCheck(false);
			void drain();
		}, TICK_MS);

		// All'avvio accoda i controlli iniziali (AUT-094: nessun sweep automatico
		// sessioni). I lavori che leggono i progetti aspettano la loro
		// riconciliazione: prima `projects` contiene l'istantanea del disegno.
		scheduleStartupUpdateCheck();
		const startProjectJobs = () => {
			enqueueSessionIndex();
			enqueueGitFetch('timer');
			sweepUntitledTasks();
			void drain();
		};
		if (projectStore.ready || typeof window === 'undefined') {
			startProjectJobs();
		} else {
			// Il contratto c'e' sempre; il timer e' la rete per una finestra che
			// non arriva mai (i job ripartono comunque dal tick).
			const onReady = () => startProjectJobs();
			window.addEventListener('studio-projects-ready', onReady, { once: true });
			teardownListeners = (() => {
				const inner = teardownListeners;
				return () => {
					window.removeEventListener('studio-projects-ready', onReady);
					inner?.();
				};
			})();
		}
	},

	destroy(): void {
		if (tickIntervalId) {
			clearInterval(tickIntervalId);
			tickIntervalId = null;
		}
		if (effectRootCleanup) {
			effectRootCleanup();
			effectRootCleanup = null;
		}
		if (teardownListeners) {
			teardownListeners();
			teardownListeners = null;
		}
		for (const timer of settling.values()) clearTimeout(timer);
		settling.clear();
		isInitialized = false;
	}
};
