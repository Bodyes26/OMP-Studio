// Lettura dell'archivio delle versioni di Studio Design dalla GUI (SD-004, SD-015).
//
// Le versioni le scrive l'agente (extensions/design/store.ts) come commit su
// `refs/studio/design/<id>`; i comandi di src-tauri/src/design.rs le leggono
// sulla macchina che possiede il progetto (comandi `routed`). Il documento si
// ricostruisce qui con lo stesso parser del formato cartella.
import type { ProjectBackend } from '#lib/backend/projectScope.ts';
import { parseDesign } from './folder.ts';
import type { PaperDocument } from './core.ts';
import { BOARDS_FILE, parseBoards, type BoardsMeta } from './boards.ts';
import { parseEvent, promptLine, type DesignEvent, type DesignSave } from './rounds.ts';
import { parseSpec, SPEC_FILE, type DesignSpec } from './spec.ts';

export type StorageMode = 'studio' | 'project';

export interface DesignStorage {
	mode: StorageMode;
	folder?: string;
}

export interface DesignSummary {
	id: string;
	name: string;
	tip: string;
	updated: string;
	subject: string;
}

export interface DesignOverview {
	storage: DesignStorage;
	designs: DesignSummary[];
	/** Tavole su cui lavora un agente a parte. */
	busy?: Array<{ designId: string; boardId: string }>;
	/** Turni che hanno salvato un design e non sono ancora finiti (SD-031). */
	working: Array<{ designId: string; sessionId: string; turn: string }>;
}

export interface BoardChanges {
	added: string[];
	removed: string[];
	changed: string[];
}

/** Una versione aperta: tavole, dati di Studio e specifica di quel salvataggio. */
export interface DesignView {
	hash: string;
	doc: PaperDocument;
	meta: BoardsMeta;
}

type Invoke = ProjectBackend['invoke'];

export function designOverview(invoke: Invoke, projectPath: string): Promise<DesignOverview> {
	return invoke<DesignOverview>('design_overview', { projectPath });
}

export async function designHistory(invoke: Invoke, projectPath: string, designId: string): Promise<DesignSave[]> {
	const rows = await invoke<Array<Omit<DesignSave, 'event'> & { event: unknown }>>('design_history', { projectPath, designId });
	return rows.map((row) => ({ ...row, prompt: row.prompt ? promptLine(row.prompt) : null, event: row.event ? parseEvent(JSON.stringify(row.event)) : null }));
}

/** Una versione letta dalla storia (non da una cartella): resta com'era. */
export async function designAt(invoke: Invoke, projectPath: string, designId: string, rev: string): Promise<DesignView> {
	const files = await invoke<Record<string, string>>('design_files', { projectPath, designId, rev });
	return { hash: rev, doc: parseDesign((path) => files[path]), meta: parseBoards(files[BOARDS_FILE]) };
}

export interface DesignReader {
	at(id: string, rev: string): Promise<DesignView>;
	peek(id: string, rev: string): DesignView | null;
	prefetch(id: string, revs: string[]): void;
	clear(): void;
}

const READER_LIMIT = 6;

/**
 * Letture delle versioni con cache LRU per `id:rev`: un commit non cambia,
 * quindi la vista gia' analizzata resta valida. Le letture in corso per la
 * stessa chiave si condividono; `prefetch` riempie la cache in secondo piano
 * una alla volta, senza occupare le letture in primo piano.
 */
export function createDesignReader(invoke: Invoke, projectPath: string): DesignReader {
	const cache = new Map<string, DesignView>();
	const pending = new Map<string, Promise<DesignView>>();
	const queue: Array<{ id: string; rev: string }> = [];
	const queued = new Set<string>();
	let pumping = false;
	let generation = 0;

	const keyOf = (id: string, rev: string) => `${id}:${rev}`;

	const touch = (key: string) => {
		const view = cache.get(key);
		if (view === undefined) return;
		cache.delete(key);
		cache.set(key, view);
	};

	const remember = (key: string, view: DesignView) => {
		cache.delete(key);
		cache.set(key, view);
		if (cache.size > READER_LIMIT) {
			const oldest = cache.keys().next().value;
			if (oldest !== undefined) cache.delete(oldest);
		}
	};

	const read = (id: string, rev: string): Promise<DesignView> => {
		const key = keyOf(id, rev);
		const cached = cache.get(key);
		if (cached !== undefined) {
			touch(key);
			return Promise.resolve(cached);
		}
		const inFlight = pending.get(key);
		if (inFlight) return inFlight;
		const started = generation;
		let promise: Promise<DesignView>;
		promise = designAt(invoke, projectPath, id, rev).then(
			(view) => {
				if (pending.get(key) === promise) pending.delete(key);
				if (started === generation) remember(key, view);
				return view;
			},
			(error: unknown) => {
				if (pending.get(key) === promise) pending.delete(key);
				throw error;
			}
		);
		pending.set(key, promise);
		return promise;
	};

	const pump = async () => {
		if (pumping) return;
		pumping = true;
		const started = generation;
		try {
			while (generation === started && queue.length > 0) {
				const next = queue.shift()!;
				const key = keyOf(next.id, next.rev);
				queued.delete(key);
				if (generation !== started) break;
				if (cache.has(key) || pending.has(key)) continue;
				try {
					await read(next.id, next.rev);
				} catch {
					// In secondo piano un errore non ferma le altre versioni in coda.
				}
			}
		} finally {
			pumping = false;
			if (queue.length > 0) void pump();
		}
	};

	return {
		at: (id, rev) => read(id, rev),
		peek: (id, rev) => {
			const key = keyOf(id, rev);
			const view = cache.get(key);
			if (view === undefined) return null;
			touch(key);
			return view;
		},
		prefetch: (id, revs) => {
			for (const rev of revs) {
				const key = keyOf(id, rev);
				if (cache.has(key) || pending.has(key) || queued.has(key)) continue;
				queued.add(key);
				queue.push({ id, rev });
			}
			void pump();
		},
		clear: () => {
			generation += 1;
			cache.clear();
			pending.clear();
			queue.length = 0;
			queued.clear();
		}
	};
}

/** La specifica corrente: sta sull'ultimo salvataggio, qualunque versione si guardi. */
export async function designSpec(invoke: Invoke, projectPath: string, designId: string): Promise<{ spec: DesignSpec; text: string } | null> {
	const files = await invoke<Record<string, string>>('design_files', { projectPath, designId, rev: null });
	const text = files[SPEC_FILE];
	const spec = parseSpec(text);
	return spec && text !== undefined ? { spec, text } : null;
}

export function designChanges(invoke: Invoke, projectPath: string, designId: string, pairs: Array<{ base: string | null; rev: string }>): Promise<BoardChanges[]> {
	return invoke<BoardChanges[]>('design_changes', { projectPath, designId, pairs });
}

/** Decisione dell'utente su una versione: viaggia con la storia del design. */
export function markDesign(invoke: Invoke, projectPath: string, designId: string, event: DesignEvent, spec?: { text: string; base: string }): Promise<string> {
	return invoke<string>('design_mark', { projectPath, designId, event, spec: spec?.text ?? null, specBase: spec?.base ?? null });
}

export function designShot(invoke: Invoke, projectPath: string, name: string): Promise<string> {
	return invoke<string>('design_shot', { projectPath, name });
}

export function setDesignStorage(invoke: Invoke, projectPath: string, storage: DesignStorage): Promise<DesignStorage> {
	return invoke<DesignStorage>('design_storage_set', { projectPath, mode: storage.mode, folder: storage.folder ?? null });
}
