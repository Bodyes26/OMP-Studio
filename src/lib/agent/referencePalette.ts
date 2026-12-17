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
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { m } from '#lib/paraglide/messages.js';
import { projectStore, normalizeProjectPath, type Project } from '../stores/projects.svelte.ts';
import { taskStore } from '../stores/tasks.svelte.ts';
import { branchStore } from '../stores/branches.svelte.ts';
import { laneStore } from '../stores/lanes.svelte.ts';
import { taskLabel } from '../stores/taskTitle.ts';
import { previewsFromEntry } from '../agentAccess/jobs.ts';
import {
	extractTouchedFilesFromTranscript,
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

function projectForSession(session: AgentSession): Project | undefined {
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

function laneForSession(session: AgentSession, project: Project | undefined) {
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

/** Avvia in sottofondo la lettura dei commit e restituisce subito l'ultima lista. */
function recentCommits(projectPath: string, machine: MachineId): CommitInfo[] {
	if (!projectPath) return [];
	const key = `${machine}::${projectPath}`;
	const cached = commitCache.get(key);
	const stale = !cached || Date.now() - cached.at >= COMMIT_TTL_MS;
	if (stale && !commitInflight.has(key)) {
		const request = invoke<CommitInfo[]>(
			'git_recent_commits',
			{ projectPath, limit: 30 },
			{ machine }
		)
			.then((list) => {
				commitCache.set(key, { value: Array.isArray(list) ? list : [], at: Date.now() });
			})
			.catch(() => {
				// Un progetto non Git o irraggiungibile non tiene in vita il fallimento per sempre.
				commitCache.set(key, { value: [], at: Date.now() });
			})
			.finally(() => {
				commitInflight.delete(key);
			});
		commitInflight.set(key, request);
	}
	return cached?.value ?? [];
}

function branchCandidates(project: Project | undefined): BranchCandidate[] {
	if (!project || !project.canonicalProjectPath) return [];
	// `ensure` avvia la lettura condivisa con la barra dei rami; qui non si aspetta.
	branchStore.ensure(project);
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

interface SymbolLineRule {
	pattern: RegExp;
}

function symbolRulesFor(path: string): SymbolLineRule[] {
	const dot = path.lastIndexOf('.');
	const ext = dot === -1 ? '' : path.slice(dot + 1).toLowerCase();
	if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'svelte', 'vue'].includes(ext)) {
		return [
			{ pattern: /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/ },
			{ pattern: /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/ },
			{ pattern: /^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/ },
			{ pattern: /^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/ },
			{ pattern: /^(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/ },
			{ pattern: /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/ }
		];
	}
	if (ext === 'py') {
		return [
			{ pattern: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/ },
			{ pattern: /^\s*class\s+([A-Za-z_]\w*)/ }
		];
	}
	if (ext === 'rs') {
		return [
			{ pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/ },
			{ pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type|mod|const|static)\s+([A-Za-z_]\w*)/ }
		];
	}
	if (ext === 'go') {
		return [
			{ pattern: /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/ },
			{ pattern: /^\s*type\s+([A-Za-z_]\w*)/ }
		];
	}
	if (['java', 'kt', 'kts', 'cs', 'swift', 'scala', 'dart'].includes(ext)) {
		return [
			{
				pattern:
					/^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|open|data|enum|async|override|export)\s+)*(?:class|interface|enum|record|struct|object|fun|func)\s+([A-Za-z_]\w*)/
			}
		];
	}
	if (['c', 'cc', 'cpp', 'h', 'hpp'].includes(ext)) {
		return [{ pattern: /^\s*(?:class|struct|enum|namespace|union)\s+([A-Za-z_]\w*)/ }];
	}
	if (ext === 'rb') {
		return [{ pattern: /^\s*(?:def|class|module)\s+([A-Za-z_]\w*[!?=]?)/ }];
	}
	if (ext === 'php') {
		return [
			{
				pattern:
					/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*(?:function|class|interface|trait|enum)\s+([A-Za-z_]\w*)/
			}
		];
	}
	if (['sh', 'bash'].includes(ext)) {
		return [
			{ pattern: /^\s*(?:function\s+)?([A-Za-z_]\w*)\s*\(\s*\)/ },
			{ pattern: /^\s*function\s+([A-Za-z_]\w*)/ }
		];
	}
	if (ext === 'lua') {
		return [{ pattern: /^\s*(?:local\s+)?function\s+([A-Za-z_]\w*)/ }];
	}
	if (['ex', 'exs'].includes(ext)) {
		return [{ pattern: /^\s*(?:def|defp|defmodule|defprotocol)\s+([A-Za-z_]\w*[!?]?)/ }];
	}
	return [];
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
	const seen = new Set<string>();
	const lines = content.split(/\r?\n/);
	const limit = Math.min(lines.length, 4000);
	for (let i = 0; i < limit; i++) {
		const line = lines[i];
		for (const rule of rules) {
			const match = rule.pattern.exec(line);
			if (!match || !match[1]) continue;
			const name = match[1];
			const key = `${name}@${i + 1}`;
			if (seen.has(key)) continue;
			seen.add(key);
			symbols.push({ name, path: slashedPath(path), line: i + 1 });
			if (symbols.length >= MAX_SYMBOLS_PER_FILE) return symbols;
		}
	}
	return symbols;
}

/** Simboli del file letto in sottofondo e riusati per un po': nessuna lettura a ogni tasto. */
function cachedSourceSymbols(workspacePath: string, machine: MachineId, rel: string): SymbolCandidate[] {
	const key = `${machine}::${comparablePath(workspacePath)}::${rel}`;
	const cached = symbolCache.get(key);
	const stale = !cached || Date.now() - cached.at >= SYMBOL_TTL_MS;
	if (stale && !symbolInflight.has(key)) {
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
			})
			.catch(() => {
				// File leggibile solo dall'editor o sparito: nessun simbolo, ma niente ritentativi a raffica.
				symbolCache.set(key, { value: [], at: Date.now() });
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
	entries: readonly TranscriptEntry[]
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
		for (const candidate of cachedSourceSymbols(workspacePath, machine, rel)) push(candidate);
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

function collectMessageCandidates(
	entries: readonly TranscriptEntry[],
	sessionId: string
): ReferenceCandidate[] {
	if (!sessionId) return [];
	const out: ReferenceCandidate[] = [];
	let order = 0;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		let text = '';
		let role = '';
		if (entry.kind === 'user') {
			text = entry.content ?? '';
			role = m.suggest_reference_message_user();
		} else if (entry.kind === 'assistant') {
			text = (entry.blocks ?? [])
				.filter((block) => block.type === 'text')
				.map((block) => block.text)
				.filter(Boolean)
				.join('\n');
			role = m.suggest_reference_message_assistant();
		} else {
			continue;
		}
		const clean = text.slice(0, 4000).replace(/\s+/g, ' ').trim();
		if (!clean || !Number.isFinite(entry.id)) continue;
		out.push(
			makeCandidate(
				messageReference(sessionId, entry.id),
				clipLine(clean, 80),
				`${role} · #${entry.id}`,
				order++,
				`${clean.slice(0, 2000)} #${entry.id}`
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

/**
 * Voci della palette `@` per il composer della chat: file (stessa ricerca di
 * sempre) piu' tutte le categorie di riferimenti disponibili. Solo letture:
 * la scelta viene fatta dal chiamante inserendo `wire` senza eseguire nulla.
 */
export async function referenceSuggestions(
	session: AgentSession,
	query: string,
	attachments: ComposerAttachment[]
): Promise<SuggestionItem[]> {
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

	// Prefetch in sottofondo: Git e sorgenti non bloccano i suggerimenti file.
	if (workspacePath) recentCommits(workspacePath, machine);
	if (project) branchStore.ensure(project);
	if (workspacePath) {
		for (const rel of openFiles.slice(0, MAX_OPEN_FILES_FOR_SYMBOLS)) {
			cachedSourceSymbols(workspacePath, machine, rel);
		}
	}

	const files = workspacePath ? await loadProjectFiles(workspacePath, machine) : [];

	const sessionId = session.sessionId ?? session.sessionKey ?? '';
	const groups: Partial<Record<ReferenceKind, ReferenceCandidate[]>> = {
		folder: collectFolderCandidates(files, fileContext),
		symbol: collectSymbolOptionCandidates(collectSymbolCandidates(workspacePath, machine, openFiles, entries)),
		task: collectTaskCandidates(),
		message: collectMessageCandidates(entries, sessionId),
		tool: collectToolCandidates(entries, sessionId),
		branch: collectBranchCandidates(branchCandidates(project), lane?.branch ?? null),
		commit: collectCommitCandidates(workspacePath ? recentCommits(workspacePath, machine) : []),
		attachment: collectAttachmentCandidates(attachments ?? []),
		project: collectProjectCandidates(),
		preview: collectPreviewCandidates(entries, sessionId)
	};

	const fileItems = fileSuggestions(rankFileCandidates(query, files, fileContext, FILE_LIMIT));
	const referenceItems = referenceSuggestionsFrom(referenceItemsFor(query, groups));
	return [...fileItems, ...referenceItems];
}
