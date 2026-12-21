// Lettura dell'archivio delle versioni di Studio Design dalla GUI (SD-004, SD-015).
//
// Le versioni le scrive l'agente (extensions/design/store.ts) come commit su
// `refs/studio/design/<id>`; i comandi di src-tauri/src/design.rs le leggono
// sulla macchina che possiede il progetto (comandi `routed`). Il documento si
// ricostruisce qui con lo stesso parser del formato cartella.
import type { ProjectBackend } from '#lib/backend/projectScope.ts';
import { parseDesign } from './folder.ts';
import type { PaperDocument } from './core.ts';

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
}

export interface DesignVersion {
	hash: string;
	short: string;
	subject: string;
	date: string;
	tool: string | null;
	sessionId: string | null;
	toolCallId: string | null;
}

type Invoke = ProjectBackend['invoke'];

export function designOverview(invoke: Invoke, projectPath: string): Promise<DesignOverview> {
	return invoke<DesignOverview>('design_overview', { projectPath });
}

export function designHistory(invoke: Invoke, projectPath: string, designId: string): Promise<DesignVersion[]> {
	return invoke<DesignVersion[]>('design_history', { projectPath, designId, limit: 200 });
}

/** Il design all'ultima versione o a `rev`, letto dalla storia (non da una cartella). */
export async function designAt(invoke: Invoke, projectPath: string, designId: string, rev?: string): Promise<PaperDocument> {
	const files = await invoke<Record<string, string>>('design_files', { projectPath, designId, rev: rev ?? null });
	return parseDesign((path) => files[path]);
}

export function setDesignStorage(invoke: Invoke, projectPath: string, storage: DesignStorage): Promise<DesignStorage> {
	return invoke<DesignStorage>('design_storage_set', { projectPath, mode: storage.mode, folder: storage.folder ?? null });
}
