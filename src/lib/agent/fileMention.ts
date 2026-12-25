import { matchesLooseQuery } from '../looseSearch.ts';
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';

/**
 * Normalizza un percorso per i confronti della palette: barre avanti e senza
 * `./` o `/` iniziale. Il catalogo puo' avere migliaia di voci e questa
 * funzione gira a ogni tasto: due regex per ogni file erano lavoro inutile,
 * quindi si applicano solo quando servono davvero.
 */
function normalizeProjectPath(path: string): string {
	const slashed = path.includes('\\') ? path.replace(/\\/g, '/') : path;
	if (slashed.startsWith('./')) return slashed.slice(2);
	if (slashed.startsWith('/')) return slashed.slice(1);
	return slashed;
}

/**
 * Directory di compilazione, cache e rumore da escludere categoricamente
 * dalla ricerca e dai suggerimenti dei file del progetto.
 */
export const EXCLUDED_DIRS: Record<string, true> = {
	'.git': true,
	node_modules: true,
	bin: true,
	obj: true,
	dist: true,
	target: true,
	'.vs': true,
	packages: true,
	'.svelte-kit': true,
	'.next': true,
	'.nuxt': true,
	build: true,
	'.cache': true
};

export function isExcludedPath(path: string): boolean {
	// Scansione a segmenti senza costruire la stringa normalizzata e il suo
	// array: la palette la chiama per ogni file del progetto a ogni tasto.
	let start = 0;
	for (let i = 0; i <= path.length; i++) {
		const code = i < path.length ? path.charCodeAt(i) : -1;
		if (code !== 47 && code !== 92 && code !== -1) continue;
		if (i > start && EXCLUDED_DIRS[path.slice(start, i).toLowerCase()]) return true;
		start = i + 1;
	}
	return false;
}

/**
 * Estrae i file recentemente toccati dall'agente (lettura, scrittura, edit)
 * a ritroso dalla cronologia dei tool della sessione.
 */
export function extractTouchedFilesFromTranscript(
	entries: ReadonlyArray<{ kind: string; args?: unknown }>
): string[] {
	const touched: string[] = [];
	const seen = new Set<string>();

	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.kind !== 'tool' || !entry.args || typeof entry.args !== 'object') continue;
		const args = entry.args as Record<string, unknown>;

		const candidates: string[] = [];
		if (typeof args.path === 'string' && args.path) {
			candidates.push(args.path);
		}
		if (typeof args.file === 'string' && args.file) {
			candidates.push(args.file);
		}
		if (Array.isArray(args.paths)) {
			for (const p of args.paths) {
				if (typeof p === 'string' && p) candidates.push(p);
			}
		}

		for (const raw of candidates) {
			// La `/` iniziale resta: distingue un percorso assoluto da uno del progetto.
			const norm = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
			if (!norm || seen.has(norm) || isExcludedPath(norm)) continue;
			seen.add(norm);
			touched.push(norm);
		}
	}

	return touched;
}

export type FilePriority = 'active' | 'open' | 'touched' | 'project';

export interface RankedFileItem {
	path: string;
	name: string;
	dir: string;
	priority: FilePriority;
	score: number;
}

export interface FileRankingContext {
	activeFile?: string | null;
	openFiles?: readonly string[];
	touchedFiles?: readonly string[];
}

/**
 * Filtra e ordina i file candidati usando looseSearch.ts, dando priorita
 * a file attivo Monaco, file aperti, file toccati dall'agente, e rilevanza della query.
 */
export function rankFileCandidates(
	query: string,
	allFiles: readonly string[],
	context: FileRankingContext,
	limit = 8
): RankedFileItem[] {
	const q = query.trim();
	const cleanQ = q.toLowerCase();

	const activeNorm = context.activeFile ? normalizeProjectPath(context.activeFile) : null;
	const openList = (context.openFiles ?? []).map(normalizeProjectPath);
	const touchedList = (context.touchedFiles ?? []).map(normalizeProjectPath);

	// Set di tutti i file noti (inclusi prioritari non ancora presenti nel catalogo su disco)
	const seenPaths = new Set<string>();
	const candidates: string[] = [];

	// Prima aggiungi i prioritari
	if (activeNorm && !isExcludedPath(activeNorm)) {
		seenPaths.add(activeNorm);
		candidates.push(activeNorm);
	}
	for (const f of openList) {
		if (f && !seenPaths.has(f) && !isExcludedPath(f)) {
			seenPaths.add(f);
			candidates.push(f);
		}
	}
	for (const f of touchedList) {
		if (f && !seenPaths.has(f) && !isExcludedPath(f)) {
			seenPaths.add(f);
			candidates.push(f);
		}
	}
	// Poi aggiungi i restanti file di progetto
	for (const f of allFiles) {
		const norm = normalizeProjectPath(f);
		if (norm && !seenPaths.has(norm) && !isExcludedPath(norm)) {
			seenPaths.add(norm);
			candidates.push(norm);
		}
	}

	const ranked: RankedFileItem[] = [];

	for (const filePath of candidates) {
		const lastSlash = filePath.lastIndexOf('/');
		const name = lastSlash !== -1 ? filePath.slice(lastSlash + 1) : filePath;
		const dir = lastSlash !== -1 ? filePath.slice(0, lastSlash) : '';

		// Filtro con il modulo fuzzy di Studio: looseSearch
		if (q && !matchesLooseQuery(q, name, filePath)) {
			continue;
		}

		let priority: FilePriority = 'project';
		let score = 0;

		if (activeNorm && filePath === activeNorm) {
			priority = 'active';
			score += 1000;
		} else {
			const openIdx = openList.indexOf(filePath);
			if (openIdx !== -1) {
				priority = 'open';
				score += Math.max(400, 600 - openIdx * 15);
			} else {
				const touchedIdx = touchedList.indexOf(filePath);
				if (touchedIdx !== -1) {
					priority = 'touched';
					score += Math.max(150, 300 - touchedIdx * 10);
				}
			}
		}

		// Rilevanza della query sul nome file e sul percorso
		if (cleanQ.length > 0) {
			const nameLower = name.toLowerCase();
			const pathLower = filePath.toLowerCase();

			// Corrispondenza esatta o esatta senza estensione
			if (nameLower === cleanQ || nameLower.startsWith(cleanQ + '.')) {
				score += 300;
			} else if (nameLower.startsWith(cleanQ)) {
				score += 200;
			} else if (nameLower.includes(cleanQ)) {
				score += 100;
			} else if (pathLower.startsWith(cleanQ)) {
				score += 60;
			} else if (pathLower.includes(cleanQ)) {
				score += 30;
			}

			// Penalita' per annidamento profondo
			const depth = dir ? dir.split('/').length : 0;
			score -= Math.min(40, depth * 4);
		}

		ranked.push({
			path: filePath,
			name,
			dir,
			priority,
			score
		});
	}

	// Ordina decrescente per punteggio, poi alfabetico sul nome
	ranked.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return a.name.localeCompare(b.name);
	});

	return ranked.slice(0, limit);
}

// Cache in memoria dei file di progetto per percorso con TTL di 10 secondi
interface CachedCatalog {
	files: string[];
	timestamp: number;
}
const projectFilesCache = new Map<string, CachedCatalog>();
const CACHE_TTL_MS = 10_000;
/**
 * Letture in volo per percorso: ogni tasto dopo `@` chiede l'elenco, e senza
 * condividere la promessa partivano piu' `project_files_list` identiche.
 */
const projectFilesInflight = new Map<string, Promise<string[]>>();

/**
 * Ultimo elenco disponibile in cache, anche scaduto: la palette mostra subito
 * i candidati e aggiorna in sottofondo quando la palette si apre.
 */
export function cachedProjectFiles(
	projectPath: string,
	machine: MachineId = LOCAL_MACHINE
): string[] | null {
	if (!projectPath) return null;
	return projectFilesCache.get(`${machine}::${projectPath}`)?.files ?? null;
}

/**
 * Carica e memorizza nella cache l'elenco dei file del progetto attivo.
 * `machine` e' la macchina che possiede il percorso: la cache e' per
 * macchina, perche' lo stesso percorso su due macchine sono due alberi.
 */
export async function loadProjectFiles(
	projectPath: string,
	machine: MachineId = LOCAL_MACHINE,
	force = false
): Promise<string[]> {
	if (!projectPath) return [];

	const key = `${machine}::${projectPath}`;
	const now = Date.now();
	const cached = projectFilesCache.get(key);
	if (!force && cached && now - cached.timestamp < CACHE_TTL_MS) {
		return cached.files;
	}
	const inflight = projectFilesInflight.get(key);
	if (inflight && !force) return inflight;

	const request = fetchProjectFiles(projectPath, machine, key, now, cached).finally(() => {
		if (projectFilesInflight.get(key) === request) projectFilesInflight.delete(key);
	});
	projectFilesInflight.set(key, request);
	return request;
}

async function fetchProjectFiles(
	projectPath: string,
	machine: MachineId,
	key: string,
	now: number,
	cached: CachedCatalog | undefined
): Promise<string[]> {
	try {
		const files = await invoke<string[]>('project_files_list', {
			projectPath,
			limit: 3000
		}, { machine });
		const normalized = (files || [])
			.map((f) => f.replace(/\\/g, '/').replace(/^\.?\//, ''))
			.filter((f) => Boolean(f) && !isExcludedPath(f));

		projectFilesCache.set(key, {
			files: normalized,
			timestamp: now
		});
		return normalized;
	} catch {
		// In ambiente non Tauri o mock, ritorna la cache esistente o vuoto
		return cached?.files ?? [];
	}
}

/**
 * Calcola la coordinata orizzontale relativa dell'ancora per la palette di menzione
 * basandosi sul rettangolo restituito dal Range del cursore nel DOM anziché su textarea specchio.
 */
export function computeCaretAnchorLeft(
	caretRect: { left: number },
	rootRect: { left: number; width: number },
	paletteWidth = 380
): number {
	const rawX = caretRect.left - rootRect.left;
	const maxLeft = Math.max(0, rootRect.width - paletteWidth);
	return Math.max(0, Math.min(rawX - 12, maxLeft));
}
