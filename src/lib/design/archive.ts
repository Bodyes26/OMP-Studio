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
