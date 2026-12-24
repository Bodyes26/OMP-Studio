// Palette unificata dei riferimenti `@` (CMP-038).
//
// Una sola ricerca propone file, cartelle, simboli, task, messaggi, risultati
// degli strumenti, anteprime, rami, commit, allegati disponibili e progetti.
// Ogni voce ha una categoria distinta, una label leggibile e un wire text
// canonico (`@ref:...`); scegliere una voce inserisce il riferimento e non
// esegue l'oggetto citato (nessun task avviato, nessun ramo cambiato, nessun
// contenuto allegato automaticamente).
//
// La ricerca dei file resta quella di sempre: `loadProjectFiles` +
// `rankFileCandidates` + `fileSuggestions`, con gli stessi limiti e priorita',
// inclusi i file aperti e toccati anche se non sono nel catalogo su disco.
// Le altre categorie leggono solo dati gia' disponibili in Studio.
//
// Prestazioni: la risposta non resta in attesa di Git o della lettura dei
// sorgenti. Quei dati si leggono in sottofondo con cache e richieste condivise,
// e la palette usa l'ultimo valore disponibile; cartelle e simboli sono
// derivati una volta per catalogo. Anche la cronologia si guarda solo dalla
// coda, cosi' una chat lunghissima non rallenta ogni tasto.

import { matchesLooseQuery } from '../looseSearch.ts';
import { declaredName, symbolRulesFor } from '#lib/editor/symbols.ts';
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { m } from '#lib/paraglide/messages.js';
import { projectStore, normalizeProjectPath, type Project } from '../stores/projects.svelte.ts';
import { taskStore } from '../stores/tasks.svelte.ts';
import type { StudioTask } from '../stores/taskSerialization.ts';
import { branchStore } from '../stores/branches.svelte.ts';
import { laneStore } from '../stores/lanes.svelte.ts';
import { taskLabel } from '../stores/taskTitle.ts';
import { i18n } from '#lib/i18n/i18n.svelte.ts';
import { previewsFromEntry } from '../agentAccess/jobs.ts';
import {
	extractTouchedFilesFromTranscript,
	cachedProjectFiles,
	isExcludedPath,
	loadProjectFiles,
	rankFileCandidates,
	type FileRankingContext
} from './fileMention.ts';
import { fileSuggestions, referenceSuggestionsFrom, type ReferenceSuggestionInput } from './suggestItems.ts';
import type { SuggestionItem } from './components/SuggestPanel.svelte';
import type { ComposerAttachment } from './components/AttachmentThumb.svelte';
import type { AgentSession, ToolEntry, TranscriptEntry } from './session.svelte';
import {
	attachmentReference,
	branchReference,
	commitReference,
	folderReference,
	formatReference,
	messageReference,
	previewReference,
	projectReference,
	symbolLocator,
	taskReference,
	toolReference,
	type ReferenceKind,
	type ReferenceTarget
} from './referenceSyntax.ts';

const FILE_LIMIT = 8;
const QUERY_LIMIT = 5;
const EMPTY_LIMIT = 3;
/** Ultime voci della sessione guardate dalla palette: la chat lunga non pesa. */
const HISTORY_WINDOW = 200;
const COMMIT_TTL_MS = 10_000;
const SYMBOL_TTL_MS = 10_000;
const MAX_OPEN_FILES_FOR_SYMBOLS = 4;
const MAX_SOURCE_CHARS = 400_000;
const MAX_SYMBOLS_PER_FILE = 60;

// Ordine delle sezioni dopo i file: segue CMP-038, con progetto e anteprima
// in coda (l'anteprima e' un risultato di strumento come gli altri).
const REFERENCE_ORDER: readonly ReferenceKind[] = [
	'folder',
	'symbol',
	'task',
	'message',
	'tool',
	'branch',
	'commit',
	'attachment',
	'project',
	'preview'
];

interface ReferenceCandidate extends ReferenceSuggestionInput {
	/** Ordine di scoperta, stabile a parita' di punteggio. */
	order: number;
	/** Testo aggiuntivo su cui cercare senza mostrarlo nella riga. */
	search?: string;
}

interface CommitInfo {
	hash: string;
	short: string;
	subject: string;
	author: string;
	time: number;
}

interface BranchCandidate {
	name: string;
	subject: string;
	isDefault: boolean;
	upstream: string | null;
}

interface SymbolCandidate {
	name: string;
	path: string;
	line?: number;
}

interface FolderCache {
	items: ReferenceCandidate[];
	ids: Set<string>;
}

const commitCache = new Map<string, { value: CommitInfo[]; at: number }>();
const commitInflight = new Map<string, Promise<void>>();
const symbolCache = new Map<string, { value: SymbolCandidate[]; at: number }>();
const symbolInflight = new Map<string, Promise<void>>();
const folderCache = new WeakMap<readonly string[], FolderCache>();
const touchedCache = new WeakMap<readonly TranscriptEntry[], { key: string; value: string[] }>();
// Le letture in sottofondo cambiano i candidati quando arrivano: una
// revisione per cache invalida i gruppi preparati senza rileggere la query.
let commitRevision = 0;
let symbolRevision = 0;
const EMPTY_FILES: readonly string[] = [];
const sourceListeners = new Set<() => void>();

/** Avvisa chi ha la palette aperta che sono arrivate letture in sottofondo. */
export function subscribeReferencePaletteSources(listener: () => void): () => void {
	sourceListeners.add(listener);
	return () => {
		sourceListeners.delete(listener);
	};
}

function notifyReferenceSources(): void {
	for (const listener of [...sourceListeners]) {
		try {
			listener();
		} catch {
			// Un consumatore non deve impedire l'aggiornamento degli altri.
		}
	}
}

/** Punti e aree della foto aperta, richiamabili dalla palette `@` (CMP-048). */
export interface PhotoReferenceTarget {
	id: string;
	n: number;
	kind: 'point' | 'rect' | 'ellipse';
	text: string;
	wire: string;
}

// Identita' stabile di un oggetto (array di file, overview, voci): WeakMap
// non trattiene nulla e distingue due elenchi con lo stesso contenuto.
const objectStamps = new WeakMap<object, number>();
let nextObjectStamp = 1;
function objectStamp(value: object | null | undefined): number {
	if (!value) return 0;
	let stamp = objectStamps.get(value);
	if (stamp === undefined) {
		stamp = nextObjectStamp++;
		objectStamps.set(value, stamp);
	}
	return stamp;
}

// Task e progetti si mutano sul posto: snapshot per oggetto + revisione
// contano le modifiche senza ricostruire i candidati a ogni query.
interface ProjectSnapshot {
	id: Project['id'];
	name: string;
	label: Project['label'];
	canonicalProjectPath: Project['canonicalProjectPath'];
	hostProjectId: Project['hostProjectId'];
	external: boolean;
}
const projectSnapshots = new WeakMap<Project, ProjectSnapshot>();
let projectCatalogRevision = 0;
let projectOrder = '';
let lastProjectsRef: readonly Project[] | null = null;

function currentProjectRevision(): number {
	const projects = projectStore.projects;
	let order = '';
	for (const project of projects) {
		order += `${project.id}\u0001`;
		const cached = projectSnapshots.get(project);
		if (
			cached &&
			cached.id === project.id &&
			cached.name === project.name &&
			cached.label === project.label &&
			cached.canonicalProjectPath === project.canonicalProjectPath &&
			cached.hostProjectId === project.hostProjectId &&
			cached.external === project.external
		) continue;
		projectCatalogRevision += 1;
		projectSnapshots.set(project, {
			id: project.id,
			name: project.name,
			label: project.label,
			canonicalProjectPath: project.canonicalProjectPath,
			hostProjectId: project.hostProjectId,
			external: project.external
		});
	}
	if (projects !== lastProjectsRef || order !== projectOrder) {
		lastProjectsRef = projects;
		projectOrder = order;
		projectCatalogRevision += 1;
	}
	return projectCatalogRevision;
}

interface TaskSnapshot {
	id: string;
	projectPath: string;
	prompt: string;
	title: string | undefined;
	titleHash: string | undefined;
}
const taskSnapshots = new WeakMap<StudioTask, TaskSnapshot>();
let taskCatalogRevision = 0;
let taskOrder = '';
let lastTasksRef: readonly StudioTask[] | null = null;

function currentTaskRevision(): number {
	const tasks = taskStore.tasks;
	let order = '';
	for (const task of tasks) {
		order += `${task.id}\u0001`;
		const cached = taskSnapshots.get(task);
		if (
			cached &&
			cached.id === task.id &&
			cached.projectPath === task.projectPath &&
			cached.prompt === task.prompt &&
			cached.title === task.title &&
			cached.titleHash === task.titleHash
		) continue;
		taskCatalogRevision += 1;
		taskSnapshots.set(task, {
			id: task.id,
			projectPath: task.projectPath,
			prompt: task.prompt,
			title: task.title,
			titleHash: task.titleHash
		});
	}
	if (tasks !== lastTasksRef || order !== taskOrder) {
		lastTasksRef = tasks;
		taskOrder = order;
		taskCatalogRevision += 1;
	}
	return taskCatalogRevision;
}

/**
 * File toccati dall'agente su tutta la cronologia, come prima della palette
 * unificata: il calcolo si ripete solo quando cambia la coda del transcript,
 * non a ogni tasto premuto nella query.
 */
function touchedFilesFor(entries: readonly TranscriptEntry[]): string[] {
	const first = entries[0];
	const last = entries[entries.length - 1];
	const key = `${entries.length}:${first?.id ?? ''}:${last?.id ?? ''}:${last?.kind ?? ''}`;
	const cached = touchedCache.get(entries);
	if (cached?.key === key) return cached.value;
	const value = extractTouchedFilesFromTranscript(entries);
	touchedCache.set(entries, { key, value });
	return value;
}

function slashedPath(path: string): string {
	return (path ?? '').replace(/\\/g, '/').replace(/^\.?\//, '');
}

function comparablePath(path: string | null | undefined): string {
	return path ? normalizeProjectPath(path).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : '';
}

function isSafeRelativePath(path: string): boolean {
	if (!path || path.startsWith('/') || /^[A-Za-z]:\//.test(path) || path.includes('://')) return false;
	if (path.endsWith('/')) return false;
	return !path.split('/').some((segment) => segment === '..' || segment === '' || segment === '.');
}

function clipLine(text: string, max: number): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	return clean.length > max ? `${clean.slice(0, max - 1)}\u2026` : clean;
}

function formatFileSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function makeCandidate(
	target: ReferenceTarget,
	label: string,
	hint: string | undefined,
	order: number,
	search?: string
): ReferenceCandidate {
	return {
		category: target.kind,
		id: target.locator,
		label,
		wire: formatReference(target),
		...(hint ? { hint } : {}),
		order,
		...(search ? { search } : {})
	};
}

function scoreQuery(query: string, candidate: ReferenceCandidate): number {
	const q = query.toLowerCase();
	const label = candidate.label.toLowerCase();
	const hint = (candidate.hint ?? '').toLowerCase();
	const search = (candidate.search ?? '').toLowerCase();
	let score = 0;
	if (label === q) score += 1000;
	else if (label.startsWith(q)) score += 500;
	else if (label.includes(q)) score += 250;
	if (hint === q) score += 220;
	else if (hint.startsWith(q)) score += 140;
	else if (hint.includes(q)) score += 80;
	if (search.includes(q)) score += 35;
	return score;
}

function rankCandidates(candidates: readonly ReferenceCandidate[], query: string, limit: number): ReferenceSuggestionInput[] {
	const q = query.trim();
	if (!q) return candidates.slice(0, limit);
	const matched: Array<{ candidate: ReferenceCandidate; score: number }> = [];
	for (const candidate of candidates) {
		if (!matchesLooseQuery(q, candidate.label, candidate.hint, candidate.search)) continue;
		matched.push({ candidate, score: scoreQuery(q, candidate) });
	}
	matched.sort(
		(a, b) =>
			b.score - a.score ||
			a.candidate.order - b.candidate.order ||
			a.candidate.label.localeCompare(b.candidate.label)
	);
	return matched.slice(0, limit).map((entry) => entry.candidate);
}

/** Cio' che la palette legge di una conversazione: basta anche senza sessione viva. */
export type ReferenceScope = Pick<
	AgentSession,
	'projectKey' | 'cwd' | 'laneId' | 'machineId' | 'sessionId' | 'sessionKey' | 'entries'
>;

function projectForSession(session: ReferenceScope): Project | undefined {
	const byId = projectStore.projects.find(
		(project) => project.id === session.projectKey || project.hostProjectId === session.projectKey
	);
	if (byId) return byId;
	const cwd = comparablePath(session.cwd);
	if (!cwd) return undefined;
	return projectStore.projects.find(
		(project) =>
			comparablePath(project.lane.workspacePath) === cwd ||
			comparablePath(project.canonicalProjectPath) === cwd
	);
}

function laneForSession(session: ReferenceScope, project: Project | undefined) {
	if (!project) return undefined;
	const laneId = session.laneId ?? 'main';
	if (project.lane.laneId === laneId) return project.lane;
	return laneStore.lanesFor(project.id).find((lane) => lane.laneId === laneId) ?? project.lane;
}

function relativeOpenFile(workspacePath: string, raw: string): string | null {
	const file = slashedPath(raw);
	if (!file) return null;
	if (/^[A-Za-z]:\//.test(file) || file.startsWith('/')) {
		const ws = comparablePath(workspacePath);
		const lower = file.toLowerCase();
		const prefix = `${ws}/`;
		if (ws && lower.startsWith(prefix)) return file.slice(prefix.length);
		return null;
	}
	return isSafeRelativePath(file) ? file : null;
}

/**
 * Avvia in sottofondo la lettura dei commit e restituisce subito l'ultima lista.
 * `refresh` resta falso mentre si digita: solo all'apertura della palette si
 * puo' ripartire con una lettura scaduta, senza IPC a ogni pausa di scrittura.
 */
function recentCommits(projectPath: string, machine: MachineId, refresh = true): CommitInfo[] {
	if (!projectPath) return [];
	const key = `${machine}::${projectPath}`;
	const cached = commitCache.get(key);
	const stale = !cached || Date.now() - cached.at >= COMMIT_TTL_MS;
	if (stale && (refresh || !cached) && !commitInflight.has(key)) {
		const request = invoke<CommitInfo[]>(
			'git_recent_commits',
			{ projectPath, limit: 30 },
			{ machine }
		)
			.then((list) => {
				commitCache.set(key, { value: Array.isArray(list) ? list : [], at: Date.now() });
				commitRevision += 1;
				notifyReferenceSources();
			})
			.catch(() => {
				// Un progetto non Git o irraggiungibile non tiene in vita il fallimento per sempre.
				commitCache.set(key, { value: [], at: Date.now() });
				commitRevision += 1;
				notifyReferenceSources();
			})
			.finally(() => {
				commitInflight.delete(key);
			});
		commitInflight.set(key, request);
	}
	return cached?.value ?? [];
}

function branchCandidates(project: Project | undefined, refresh = true): BranchCandidate[] {
	if (!project || !project.canonicalProjectPath) return [];
	// `ensure` avvia la lettura condivisa con la barra dei rami; qui non si aspetta.
	// Mentre si digita non si tocca lo store se l'overview c'e' gia'.
	if (refresh || !branchStore.overviewFor(project)) branchStore.ensure(project);
	const overview = branchStore.overviewFor(project);
	if (!overview) return [];
	return overview.branches.map((branch) => ({
		name: branch.name,
		subject: branch.subject ?? '',
		isDefault: branch.isDefault,
		upstream: branch.upstream ?? null
	}));
}

function isSourceFile(path: string): boolean {
	const dot = path.lastIndexOf('.');
	if (dot === -1) return false;
	const ext = path.slice(dot + 1).toLowerCase();
	switch (ext) {
		case 'ts':
		case 'tsx':
		case 'js':
		case 'jsx':
		case 'mjs':
		case 'cjs':
		case 'mts':
		case 'cts':
		case 'svelte':
		case 'vue':
		case 'py':
		case 'rs':
		case 'go':
		case 'java':
		case 'kt':
		case 'kts':
		case 'cs':
		case 'c':
		case 'cc':
		case 'cpp':
		case 'h':
		case 'hpp':
		case 'rb':
		case 'php':
		case 'swift':
		case 'scala':
		case 'sh':
		case 'bash':
		case 'lua':
		case 'dart':
		case 'ex':
		case 'exs':
			return true;
		default:
			return false;
	}
}

/**
 * Estrae simboli dichiarati dal sorgente di un file aperto. E' una lettura
 * leggera e deterministica per la palette: niente parser, niente LSP; i
 * simboli realmente risolti dal server arrivano anche dai risultati del tool
 * `lsp` nella sessione.
 */
export function extractSymbolsFromSource(path: string, content: string): SymbolCandidate[] {
	if (!content) return [];
	const rules = symbolRulesFor(path);
	if (rules.length === 0) return [];
	const symbols: SymbolCandidate[] = [];
	const lines = content.split(/\r?\n/);
	const limit = Math.min(lines.length, 4000);
	for (let i = 0; i < limit; i++) {
		const line = lines[i];
		const name = declaredName(rules, line);
		if (!name) continue;
		symbols.push({ name, path: slashedPath(path), line: i + 1 });
		if (symbols.length >= MAX_SYMBOLS_PER_FILE) return symbols;
	}
	return symbols;
}

/** Simboli del file letto in sottofondo e riusati per un po': nessuna lettura a ogni tasto. */
function cachedSourceSymbols(
	workspacePath: string,
	machine: MachineId,
	rel: string,
	refresh = true
): SymbolCandidate[] {
	const key = `${machine}::${comparablePath(workspacePath)}::${rel}`;
	const cached = symbolCache.get(key);
	const stale = !cached || Date.now() - cached.at >= SYMBOL_TTL_MS;
	if (stale && (refresh || !cached) && !symbolInflight.has(key)) {
		const request = invoke<{ content: string }>(
			'file_read',
			{ projectPath: workspacePath, rel },
			{ machine }
		)
			.then((result) => {
				const content = typeof result?.content === 'string' ? result.content : '';
				const symbols =
					content && content.length <= MAX_SOURCE_CHARS ? extractSymbolsFromSource(rel, content) : [];
				symbolCache.set(key, { value: symbols, at: Date.now() });
				symbolRevision += 1;
				notifyReferenceSources();
			})
			.catch(() => {
				// File leggibile solo dall'editor o sparito: nessun simbolo, ma niente ritentativi a raffica.
				symbolCache.set(key, { value: [], at: Date.now() });
				symbolRevision += 1;
				notifyReferenceSources();
			})
			.finally(() => {
				symbolInflight.delete(key);
			});
		symbolInflight.set(key, request);
	}
	return cached?.value ?? [];
}

function collectSymbolsFromToolEntries(entries: readonly TranscriptEntry[]): SymbolCandidate[] {
	const symbols: SymbolCandidate[] = [];
	const seen = new Set<string>();
	const add = (name: string, rawPath: string, line?: number) => {
		const path = slashedPath(rawPath);
		if (!name || !isSafeRelativePath(path)) return;
		const key = `${path}#${name}@${line ?? ''}`;
		if (seen.has(key)) return;
		seen.add(key);
		symbols.push({ name, path, ...(line && line > 0 ? { line } : {}) });
	};
	for (const entry of entries) {
		if (entry.kind !== 'tool') continue;
		const args = entry.args ?? {};
		const argName =
			(typeof args.symbol === 'string' && args.symbol) ||
			(typeof args.name === 'string' && args.name) ||
			'';
		const argPath =
			(typeof args.file === 'string' && args.file) ||
			(typeof args.path === 'string' && args.path) ||
			'';
		if (argName && argPath) {
			const line = typeof args.line === 'number' ? args.line : undefined;
			add(argName, argPath, line);
		}
		const details = entry.result?.details;
		if (!details || typeof details !== 'object') continue;
		const record = details as Record<string, unknown>;
		for (const list of [record.symbols, record.items]) {
			if (!Array.isArray(list)) continue;
			for (const item of list) {
				if (!item || typeof item !== 'object') continue;
				const rec = item as Record<string, unknown>;
				const name =
					(typeof rec.name === 'string' && rec.name) ||
					(typeof rec.label === 'string' && rec.label) ||
					(typeof rec.title === 'string' && rec.title) ||
					'';
				const rawPath =
					(typeof rec.path === 'string' && rec.path) ||
					(typeof rec.file === 'string' && rec.file) ||
					'';
				const line =
					typeof rec.line === 'number'
						? rec.line
						: typeof rec.lineNumber === 'number'
							? rec.lineNumber
							: undefined;
				add(name, rawPath, line);
			}
		}
	}
	return symbols;
}

function collectSymbolCandidates(
	workspacePath: string,
	machine: MachineId,
	files: readonly string[],
	entries: readonly TranscriptEntry[],
	refresh = true
): SymbolCandidate[] {
	const result: SymbolCandidate[] = [];
	const seen = new Set<string>();
	const push = (candidate: SymbolCandidate) => {
		const key = `${candidate.path}#${candidate.name}@${candidate.line ?? ''}`;
		if (seen.has(key)) return;
		seen.add(key);
		result.push(candidate);
	};
	for (const candidate of collectSymbolsFromToolEntries(entries)) push(candidate);
	const sourceFiles = files.filter(isSourceFile).slice(0, MAX_OPEN_FILES_FOR_SYMBOLS);
	if (!workspacePath) return result;
	for (const rel of sourceFiles) {
		for (const candidate of cachedSourceSymbols(workspacePath, machine, rel, refresh)) push(candidate);
	}
	return result;
}

function summarizeToolArgs(args: Record<string, unknown> | undefined): string {
	if (!args) return '';
	const keys = ['command', 'path', 'file', 'query', 'pattern', 'url', 'symbol', 'name', 'description'];
	for (const key of keys) {
		const value = args[key];
		if (typeof value === 'string' && value.trim()) return clipLine(value.slice(0, 2000), 64);
	}
	return '';
}

function toolLabel(entry: ToolEntry): string {
	const intent = entry.intent?.trim();
	if (intent) return clipLine(intent.slice(0, 2000), 80);
	const summary = summarizeToolArgs(entry.args);
	if (summary) return summary;
	return entry.toolName || 'tool';
}

function attachmentKindLabel(kind: ComposerAttachment['kind']): string {
	switch (kind) {
		case 'image':
			return m.suggest_reference_attachment_image();
		case 'video':
			return m.suggest_reference_attachment_video();
		default:
			return m.suggest_reference_attachment_file();
	}
}

function folderPathsIn(rawPaths: readonly string[], target: Set<string>) {
	for (const raw of rawPaths) {
		const normalized = slashedPath(raw).replace(/\/+$/, '');
		let index = normalized.lastIndexOf('/');
		while (index > 0) {
			const folder = normalized.slice(0, index);
			if (isSafeRelativePath(folder) && !isExcludedPath(folder)) target.add(folder);
			index = folder.lastIndexOf('/');
		}
	}
}

function folderCandidate(folder: string, order: number): ReferenceCandidate {
	const slash = folder.lastIndexOf('/');
	const label = slash === -1 ? folder : folder.slice(slash + 1);
	const parent = slash === -1 ? undefined : `${folder.slice(0, slash)}/`;
	return makeCandidate(folderReference(folder), label, parent, order, folder);
}

/** Le cartelle del catalogo si calcolano una volta sola per elenco file. */
function cachedFolders(files: readonly string[]): FolderCache {
	const cached = folderCache.get(files);
	if (cached) return cached;
	const paths = new Set<string>();
	folderPathsIn(files, paths);
	const sorted = [...paths].sort((a, b) => {
		const depthA = a.split('/').length;
		const depthB = b.split('/').length;
		return depthA - depthB || a.localeCompare(b);
	});
	const items = sorted.map((folder, order) => folderCandidate(folder, order));
	const next: FolderCache = { items, ids: paths };
	folderCache.set(files, next);
	return next;
}

function collectFolderCandidates(
	files: readonly string[],
	fileContext: FileRankingContext
): ReferenceCandidate[] {
	const base = cachedFolders(files);
	const extras = new Set<string>();
	const extraPaths: string[] = [];
	if (fileContext.activeFile) extraPaths.push(fileContext.activeFile);
	for (const file of fileContext.openFiles ?? []) extraPaths.push(file);
	for (const file of fileContext.touchedFiles ?? []) extraPaths.push(file);
	if (extraPaths.length === 0) return base.items;
	folderPathsIn(extraPaths, extras);
	const added: ReferenceCandidate[] = [];
	for (const folder of extras) {
		if (base.ids.has(folder)) continue;
		added.push(folderCandidate(folder, base.items.length + added.length));
	}
	return added.length > 0 ? [...base.items, ...added] : base.items;
}

function collectTaskCandidates(): ReferenceCandidate[] {
	const out: ReferenceCandidate[] = [];
	let order = 0;
	for (const project of projectStore.projects) {
		if (!project.canonicalProjectPath) continue;
		const key = taskStore.keyFor(project.canonicalProjectPath);
		const projectName = project.label?.trim() || project.name;
		for (const task of taskStore.tasks) {
			if (task.projectPath !== key || !task.id) continue;
			const label = taskLabel(task) || m.suggest_reference_task_untitled();
			const prompt = (task.prompt ?? '').slice(0, 4000);
			out.push(
				makeCandidate(
					taskReference(task.id),
					label,
					projectName,
					order++,
					`${task.id} ${prompt} ${projectName}`
				)
			);
		}
	}
	return out;
}

interface CachedMessageText {
	kind: 'user' | 'assistant';
	userContent?: string;
	blocks?: readonly unknown[];
	blockCount?: number;
	lastText?: string;
	clean: string;
	label: string;
	search: string;
	/** Cresce a ogni riscrittura: la revisione dei gruppi la usa come firma. */
	version: number;
}

// Il testo normalizzato di un messaggio si calcola una volta per entry: la
// stessa entry resta nella finestra della palette a ogni tasto della query.
const messageTextCache = new WeakMap<TranscriptEntry, CachedMessageText>();
let messageTextVersion = 0;

interface ToolSnapshot {
	version: number;
	toolCallId: string | undefined;
	toolName: string | undefined;
	intent: string | undefined;
	running: boolean;
	isError: boolean;
	args: unknown;
	result: unknown;
	details: unknown;
}
const toolSnapshots = new WeakMap<ToolEntry, ToolSnapshot>();
let toolSnapshotVersion = 0;

function toolSnapshotFor(entry: ToolEntry): number {
	const cached = toolSnapshots.get(entry);
	const args = entry.args;
	const result = entry.result;
	const isError = Boolean(result?.isError);
	const details = result?.details;
	if (
		cached &&
		cached.toolCallId === entry.toolCallId &&
		cached.toolName === entry.toolName &&
		cached.intent === entry.intent &&
		cached.running === entry.running &&
		cached.isError === isError &&
		cached.args === args &&
		cached.result === result &&
		cached.details === details
	) return cached.version;
	toolSnapshotVersion += 1;
	toolSnapshots.set(entry, {
		version: toolSnapshotVersion,
		toolCallId: entry.toolCallId,
		toolName: entry.toolName,
		intent: entry.intent,
		running: entry.running,
		isError,
		args,
		result,
		details
	});
	return toolSnapshotVersion;
}

interface EntryRevisions {
	message: string;
	tool: string;
}

/** Firme leggere delle entry: un cambio sul posto cambia una revisione. */
function entryRevisions(entries: readonly TranscriptEntry[]): EntryRevisions {
	let message = '';
	let tool = '';
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.kind === 'user' || entry.kind === 'assistant') {
			message += `${cachedMessageText(entry).version}:${entry.id};`;
		} else if (entry.kind === 'tool') {
			tool += `${toolSnapshotFor(entry)}:${entry.id};`;
		}
	}
	return { message, tool };
}

function assistantLastText(blocks: readonly { type?: string; text?: string }[]): string {
	for (let i = blocks.length - 1; i >= 0; i--) {
		const block = blocks[i];
		if (block.type === 'text') return block.text ?? '';
	}
	return '';
}

type MessageEntry = Extract<TranscriptEntry, { kind: 'user' | 'assistant' }>;

function cachedMessageText(entry: MessageEntry): CachedMessageText {
	const cached = messageTextCache.get(entry);
	if (entry.kind === 'user') {
		const raw = entry.content ?? '';
		if (cached?.kind === 'user' && cached.userContent === raw) return cached;
		const clean = raw.slice(0, 4000).replace(/\s+/g, ' ').trim();
		const next: CachedMessageText = {
			kind: 'user',
			userContent: raw,
			clean,
			label: clipLine(clean, 80),
			search: `${clean.slice(0, 2000)} #${entry.id}`,
			version: ++messageTextVersion
		};
		messageTextCache.set(entry, next);
		return next;
	}
	const blocks = entry.blocks ?? [];
	const lastText = assistantLastText(blocks as readonly { type?: string; text?: string }[]);
	if (
		cached?.kind === 'assistant' &&
		cached.blocks === (blocks as readonly unknown[]) &&
		cached.blockCount === blocks.length &&
		cached.lastText === lastText
	) {
		return cached;
	}
	const text = (blocks as readonly { type?: string; text?: string }[])
		.filter((block) => block.type === 'text')
		.map((block) => block.text)
		.filter(Boolean)
		.join('\n');
	const clean = text.slice(0, 4000).replace(/\s+/g, ' ').trim();
	const next: CachedMessageText = {
		kind: 'assistant',
		blocks: blocks as readonly unknown[],
		blockCount: blocks.length,
		lastText,
		clean,
		label: clipLine(clean, 80),
		search: `${clean.slice(0, 2000)} #${entry.id}`,
		version: ++messageTextVersion
	};
	messageTextCache.set(entry, next);
	return next;
}

function collectMessageCandidates(
	entries: readonly TranscriptEntry[],
	sessionId: string
): ReferenceCandidate[] {
	if (!sessionId) return [];
	const out: ReferenceCandidate[] = [];
	let order = 0;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.kind !== 'user' && entry.kind !== 'assistant') continue;
		const info = cachedMessageText(entry);
		if (!info.clean || !Number.isFinite(entry.id)) continue;
		const role =
			entry.kind === 'user'
				? m.suggest_reference_message_user()
				: m.suggest_reference_message_assistant();
		out.push(
			makeCandidate(
				messageReference(sessionId, entry.id),
				info.label,
				`${role} · #${entry.id}`,
				order++,
				info.search
			)
		);
	}
	return out;
}

function collectToolCandidates(
	entries: readonly TranscriptEntry[],
	sessionId: string
): ReferenceCandidate[] {
	if (!sessionId) return [];
	const out: ReferenceCandidate[] = [];
	let order = 0;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.kind !== 'tool' || !entry.toolCallId) continue;
		const label = toolLabel(entry);
		const status = entry.running
			? m.suggest_reference_tool_running()
			: entry.result?.isError
				? m.suggest_reference_tool_failed()
				: '';
		const toolName = entry.toolName || 'tool';
		const hint = status ? `${toolName} · ${status}` : toolName;
		const argsSummary = summarizeToolArgs(entry.args);
		out.push(
			makeCandidate(
				toolReference(sessionId, entry.toolCallId),
				label,
				hint,
				order++,
				`${toolName} ${label} ${argsSummary} ${status}`
			)
		);
	}
	return out;
}

function collectPreviewCandidates(
	entries: readonly TranscriptEntry[],
	sessionId: string
): ReferenceCandidate[] {
	if (!sessionId) return [];
	const out: ReferenceCandidate[] = [];
	let order = 0;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.kind !== 'tool' || !entry.toolCallId) continue;
		const previews = previewsFromEntry(entry);
		for (const preview of previews) {
			if (!preview.previewId) continue;
			const label = preview.title?.trim() || m.suggest_reference_preview_untitled();
			const hint = preview.filePath ?? preview.kind;
			out.push(
				makeCandidate(
					previewReference(sessionId, preview.previewId),
					label,
					hint,
					order++,
					`${label} ${hint} ${preview.render} ${preview.previewId}`
				)
			);
		}
	}
	return out;
}

function collectBranchCandidates(
	branches: readonly BranchCandidate[],
	laneBranch: string | null | undefined
): ReferenceCandidate[] {
	const out: ReferenceCandidate[] = [];
	const seen = new Set<string>();
	let order = 0;
	for (const branch of branches) {
		if (!branch.name || /\s/.test(branch.name) || seen.has(branch.name)) continue;
		seen.add(branch.name);
		out.push(
			makeCandidate(
				branchReference(branch.name),
				branch.name,
				clipLine(branch.subject, 64) || undefined,
				order++,
				`${branch.name} ${branch.subject} ${branch.upstream ?? ''}`
			)
		);
	}
	if (laneBranch && !/\s/.test(laneBranch) && !seen.has(laneBranch)) {
		out.unshift(makeCandidate(branchReference(laneBranch), laneBranch, undefined, -1, laneBranch));
	}
	return out;
}

function collectCommitCandidates(commits: readonly CommitInfo[]): ReferenceCandidate[] {
	const out: ReferenceCandidate[] = [];
	for (const commit of commits) {
		if (!/^[0-9a-f]{7,64}$/i.test(commit.hash)) continue;
		out.push(
			makeCandidate(
				commitReference(commit.hash),
				clipLine(commit.subject || commit.short, 80),
				`${commit.short}${commit.author ? ` · ${commit.author}` : ''}`,
				out.length,
				`${commit.hash} ${commit.short} ${commit.subject} ${commit.author}`
			)
		);
	}
	return out;
}

function collectAttachmentCandidates(attachments: readonly ComposerAttachment[]): ReferenceCandidate[] {
	const out: ReferenceCandidate[] = [];
	for (const attachment of attachments) {
		const id = String(attachment.id ?? '');
		if (!id) continue;
		const kind = attachmentKindLabel(attachment.kind);
		const size = formatFileSize(attachment.size);
		const hint = size ? `${kind} · ${size}` : kind;
		out.push(
			makeCandidate(
				attachmentReference(id),
				attachment.name || `${kind} #${id}`,
				hint,
				out.length,
				`${attachment.name} ${attachment.kind} ${attachment.path ?? ''} ${attachment.mimeType ?? ''}`
			)
		);
	}
	return out;
}

function collectProjectCandidates(): ReferenceCandidate[] {
	const out: ReferenceCandidate[] = [];
	for (const project of projectStore.projects) {
		if (project.external || !project.id) continue;
		const label = project.label?.trim() || project.name;
		const hint = label !== project.name ? project.name : undefined;
		out.push(
			makeCandidate(
				projectReference(project.id),
				label,
				hint,
				out.length,
				`${project.name} ${project.hostProjectId ?? ''} ${project.id}`
			)
		);
	}
	return out;
}

function collectSymbolOptionCandidates(symbols: readonly SymbolCandidate[]): ReferenceCandidate[] {
	return symbols.map((symbol, order) => {
		const hint = symbol.line ? `${symbol.path}:${symbol.line}` : symbol.path;
		return makeCandidate(
			{ kind: 'symbol', locator: symbolLocator(symbol.path, symbol.name, symbol.line) },
			symbol.name,
			hint,
			order,
			`${symbol.name} ${symbol.path} ${symbol.line ?? ''}`
		);
	});
}

function referenceItemsFor(
	query: string,
	groups: Partial<Record<ReferenceKind, ReferenceCandidate[]>>
): ReferenceSuggestionInput[] {
	const limit = query.trim() ? QUERY_LIMIT : EMPTY_LIMIT;
	const result: ReferenceSuggestionInput[] = [];
	for (const kind of REFERENCE_ORDER) {
		const candidates = groups[kind];
		if (!candidates || candidates.length === 0) continue;
		result.push(...rankCandidates(candidates, query, limit));
	}
	return result;
}

/**
 * Attende le letture in sottofondo gia' partite (commit e simboli). La UI non
 * ne ha bisogno: serve ai test deterministici per evitare attese a tempo.
 */
export async function referencePrefetchIdle(): Promise<void> {
	await Promise.all([...commitInflight.values(), ...symbolInflight.values()]);
}

interface ReferenceLane {
	activeFile?: string | null;
	openFiles?: readonly string[];
	branch?: string | null;
	workspacePath?: string | null;
}

interface ReferenceContext {
	project: Project | undefined;
	lane: ReferenceLane | undefined;
	workspacePath: string;
	machine: MachineId;
	allEntries: readonly TranscriptEntry[];
	entries: readonly TranscriptEntry[];
	fileContext: FileRankingContext;
	fileContextKey: string;
	openFiles: string[];
	sessionId: string;
}

function referenceContext(session: ReferenceScope): ReferenceContext {
	const project = projectForSession(session);
	const lane = laneForSession(session, project);
	const workspacePath = session.cwd || lane?.workspacePath || project?.lane.workspacePath || project?.canonicalProjectPath || '';
	const machine: MachineId = session.machineId || project?.machineId || LOCAL_MACHINE;
	const allEntries = session.entries ?? [];
	const entries = allEntries.length > HISTORY_WINDOW ? allEntries.slice(-HISTORY_WINDOW) : allEntries;
	const fileContext: FileRankingContext = {
		activeFile: lane?.activeFile ?? null,
		openFiles: lane?.openFiles ?? [],
		touchedFiles: touchedFilesFor(allEntries)
	};
	const openFiles: string[] = [];
	const addOpenFile = (raw: string | null | undefined) => {
		if (!raw) return;
		const rel = relativeOpenFile(workspacePath, raw);
		if (rel && !openFiles.includes(rel) && isSourceFile(rel)) openFiles.push(rel);
	};
	addOpenFile(lane?.activeFile);
	for (const raw of lane?.openFiles ?? []) addOpenFile(raw);
	for (const raw of fileContext.touchedFiles ?? []) addOpenFile(raw);
	return {
		project,
		lane,
		workspacePath,
		machine,
		allEntries,
		entries,
		fileContext,
		fileContextKey: `${fileContext.activeFile ?? ''}\u0001${(fileContext.openFiles ?? []).join('\u0002')}\u0001${(fileContext.touchedFiles ?? []).join('\u0002')}`,
		openFiles,
		sessionId: session.sessionId ?? session.sessionKey ?? ''
	};
}

function attachmentsFingerprint(attachments: readonly ComposerAttachment[]): string {
	let out = '';
	for (const attachment of attachments) {
		out += `${attachment.id}\u0001${attachment.kind}\u0001${attachment.name}\u0001${attachment.size}\u0001${attachment.path ?? ''}\u0001${attachment.mimeType ?? ''}\u0002`;
	}
	return out;
}

interface CachedGroup {
	key: string;
	items: ReferenceCandidate[];
}

interface GroupsCache {
	groups: Partial<Record<ReferenceKind, CachedGroup>>;
}

// Il lavoro di ricerca della palette che non dipende dalla query vive qui:
// a ogni tasto si riusano i gruppi non cambiati e si esegue solo il ranking.
const groupsCache = new WeakMap<ReferenceScope, GroupsCache>();

function cachedGroup(
	session: ReferenceScope,
	kind: ReferenceKind,
	key: string,
	build: () => ReferenceCandidate[]
): ReferenceCandidate[] {
	let cache = groupsCache.get(session);
	if (!cache) {
		cache = { groups: {} };
		groupsCache.set(session, cache);
	}
	const cached = cache.groups[kind];
	if (cached && cached.key === key) return cached.items;
	const items = build();
	cache.groups[kind] = { key, items };
	return items;
}

function prefetchContext(context: ReferenceContext): Promise<void> {
	const tasks: Promise<unknown>[] = [];
	const files = context.workspacePath
		? loadProjectFiles(context.workspacePath, context.machine)
		: Promise.resolve<string[]>([]);
	tasks.push(files.then(
		() => undefined,
		() => undefined
	));
	if (context.workspacePath) {
		recentCommits(context.workspacePath, context.machine, true);
		const commitWait = commitInflight.get(`${context.machine}::${context.workspacePath}`);
		if (commitWait) tasks.push(commitWait);
		for (const rel of context.openFiles.slice(0, MAX_OPEN_FILES_FOR_SYMBOLS)) {
			cachedSourceSymbols(context.workspacePath, context.machine, rel, true);
			const symbolWait = symbolInflight.get(
				`${context.machine}::${comparablePath(context.workspacePath)}::${rel}`
			);
			if (symbolWait) tasks.push(symbolWait);
		}
	}
	if (context.project) {
		branchStore.ensure(context.project);
		const entry = branchStore.entryFor(context.project);
		// Il caricamento e' gia' partito in modo condiviso: si attende quello,
		// senza rilanciare una lettura dopo un errore.
		if (entry?.loading) tasks.push(branchStore.refresh(context.project, false));
	}
	return Promise.all(tasks).then(() => undefined);
}

/**
 * Rinnova in sottofondo lo scaduto quando la palette si apre: files, commit,
 * simboli e rami non devono ripartire a ogni pausa di digitazione. La promessa
 * si chiude quando anche le letture in sottofondo sono arrivate e dice se
 * qualche sorgente e' cambiata, cosi' chi ha la palette aperta puo' ripubblicarla.
 */
export function prefetchReferencePalette(session: ReferenceScope): Promise<boolean> {
	const context = referenceContext(session);
	const beforeFiles = context.workspacePath
		? cachedProjectFiles(context.workspacePath, context.machine)
		: null;
	const beforeCommits = commitRevision;
	const beforeSymbols = symbolRevision;
	const beforeBranch = context.project ? objectStamp(branchStore.overviewFor(context.project)) : 0;
	return prefetchContext(context).then(() => {
		const afterFiles = context.workspacePath
			? cachedProjectFiles(context.workspacePath, context.machine)
			: null;
		const filesChanged = beforeFiles !== null && afterFiles !== null && afterFiles !== beforeFiles;
		const branchAfter = context.project ? objectStamp(branchStore.overviewFor(context.project)) : 0;
		return (
			filesChanged ||
			commitRevision !== beforeCommits ||
			symbolRevision !== beforeSymbols ||
			branchAfter !== beforeBranch
		);
	});
}

/** Identita' dell'overview dei rami per la sessione: cambia quando arriva la lettura. */
export function referenceBranchToken(session: ReferenceScope): number {
	const context = referenceContext(session);
	return context.project ? objectStamp(branchStore.overviewFor(context.project)) : 0;
}

/**
 * Voci della palette `@` per il composer della chat: file (stessa ricerca di
 * sempre) piu' tutte le categorie di riferimenti disponibili. Solo letture:
 * la scelta viene fatta dal chiamante inserendo `wire` senza eseguire nulla.
 * Con `refresh: false` (mentre si digita) non partono letture scadute.
 */
export async function referenceSuggestions(
	session: ReferenceScope,
	query: string,
	attachments: ComposerAttachment[],
	options?: { refresh?: boolean; photoTargets?: readonly PhotoReferenceTarget[] }
): Promise<SuggestionItem[]> {
	const refresh = options?.refresh ?? true;
	const photoTargets = options?.photoTargets ?? [];
	const context = referenceContext(session);
	if (refresh) void prefetchContext(context);
	let files: readonly string[];
	if (!context.workspacePath) {
		files = EMPTY_FILES;
	} else {
		const cached = cachedProjectFiles(context.workspacePath, context.machine);
		files = cached ?? (await loadProjectFiles(context.workspacePath, context.machine));
	}
	const revisions = entryRevisions(context.entries);
	const projectRevision = currentProjectRevision();
	const taskRevision = currentTaskRevision();
	const attachmentsKey = attachmentsFingerprint(attachments ?? []);
	const photoKey = photoTargets
		.map((target) => `${target.id}\u0001${target.n}\u0001${target.text}\u0001${target.wire}`)
		.join('\u0002');
	const photoCandidates: ReferenceCandidate[] = photoTargets.map((target, index) => {
		const kindLabel =
			target.kind === 'point'
				? m.photo_kind_point()
				: target.kind === 'rect'
					? m.photo_kind_rect()
					: m.photo_kind_ellipse();
		const label = target.text ? `${kindLabel} ${target.n} · ${target.text}` : `${kindLabel} ${target.n}`;
		return {
			category: 'attachment' as const,
			id: `photo:${target.id}`,
			label,
			wire: target.wire,
			hint: target.wire,
			order: index - photoTargets.length,
			search: `${label} ${target.wire}`
		};
	});
	const locale = i18n.locale;
	const workspaceKey = `${context.workspacePath}\u0001${context.machine}`;
	const branchOverview = context.project ? branchStore.overviewFor(context.project) : null;
	const branches = branchOverview?.branches;
	const laneBranch = context.lane?.branch ?? null;
	// La lingua entra in ogni chiave: etichette e hint localizzati cambiano
	// anche quando sorgenti e query sono le stesse.
	const branchKey = `${locale}|${workspaceKey}|${laneBranch ?? ''}|${objectStamp(branchOverview)}:${objectStamp(branches)}:${branches?.length ?? 0}`;
	const folderKey = `${locale}|${objectStamp(files)}|${context.fileContextKey}`;
	const symbolKey = `${locale}|${workspaceKey}|${context.openFiles.join('\u0002')}|${revisions.tool}|${symbolRevision}`;
	const taskKey = `${locale}|${taskRevision}|${projectRevision}`;
	const messageKey = `${locale}|${context.sessionId}|${revisions.message}`;
	const toolKey = `${locale}|${context.sessionId}|${revisions.tool}`;
	const commitKey = `${locale}|${workspaceKey}|${commitRevision}`;
	const attachmentKey = `${locale}|${attachmentsKey}|${photoKey}`;
	const projectKey = `${locale}|${projectRevision}`;
	const previewKey = `${locale}|${context.sessionId}|${revisions.tool}`;

	const groups: Partial<Record<ReferenceKind, ReferenceCandidate[]>> = {
		folder: cachedGroup(session, 'folder', folderKey, () =>
			collectFolderCandidates(files, context.fileContext)
		),
		symbol: cachedGroup(session, 'symbol', symbolKey, () =>
			collectSymbolOptionCandidates(
				collectSymbolCandidates(
					context.workspacePath,
					context.machine,
					context.openFiles,
					context.entries,
					refresh
				)
			)
		),
		task: cachedGroup(session, 'task', taskKey, () => collectTaskCandidates()),
		message: cachedGroup(session, 'message', messageKey, () =>
			collectMessageCandidates(context.entries, context.sessionId)
		),
		tool: cachedGroup(session, 'tool', toolKey, () =>
			collectToolCandidates(context.entries, context.sessionId)
		),
		branch: cachedGroup(session, 'branch', branchKey, () =>
			collectBranchCandidates(branchCandidates(context.project, refresh), laneBranch)
		),
		commit: cachedGroup(session, 'commit', commitKey, () =>
			collectCommitCandidates(
				context.workspacePath ? recentCommits(context.workspacePath, context.machine, refresh) : []
			)
		),
		attachment: cachedGroup(session, 'attachment', attachmentKey, () => [
			...photoCandidates,
			...collectAttachmentCandidates(attachments ?? [])
		]),
		project: cachedGroup(session, 'project', projectKey, () => collectProjectCandidates()),
		preview: cachedGroup(session, 'preview', previewKey, () =>
			collectPreviewCandidates(context.entries, context.sessionId)
		)
	};

	const fileItems = fileSuggestions(rankFileCandidates(query, files, context.fileContext, FILE_LIMIT));
	const referenceItems = referenceSuggestionsFrom(referenceItemsFor(query, groups));
	return [...fileItems, ...referenceItems];
}
