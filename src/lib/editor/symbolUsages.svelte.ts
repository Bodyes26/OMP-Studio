/**
 * «Trova usi» (EDC-004): una ricerca per cartella di lavoro, mostrata al posto
 * dell'albero finche' non la si chiude.
 */
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import type { NameUsage, NameUsages } from '#lib/agent/turnNames.ts';

export interface UsageOrigin {
	path: string;
	line: number;
}

export interface UsageSearch {
	name: string;
	origin: UsageOrigin | null;
	status: 'running' | 'done' | 'error';
	folders: UsageFolder[];
	total: number;
	files: number;
	truncated: boolean;
	/** La ricerca ha saltato cartelle o file: l'elenco non e' completo anche
	 *  senza superare il tetto dei risultati (EDC-004). */
	incomplete: boolean;
	error: string | null;
}

export interface UsageFolder {
	folder: string;
	files: { path: string; name: string; usages: NameUsage[] }[];
}

/** Raggruppa per cartella e file; le voci arrivano ordinate per percorso. */
export function groupUsages(usages: readonly NameUsage[]): UsageFolder[] {
	const folders = new Map<string, Map<string, NameUsage[]>>();
	for (const usage of usages) {
		const slash = usage.path.lastIndexOf('/');
		const folder = slash === -1 ? '' : usage.path.slice(0, slash);
		const files = folders.get(folder) ?? new Map<string, NameUsage[]>();
		const list = files.get(usage.path) ?? [];
		list.push(usage);
		files.set(usage.path, list);
		folders.set(folder, files);
	}
	return [...folders]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([folder, files]) => ({
			folder,
			files: [...files].map(([path, list]) => ({ path, name: path.slice(path.lastIndexOf('/') + 1), usages: list }))
		}));
}

export function findUsages(projectPath: string, names: string[], machine: MachineId): Promise<NameUsages> {
	return invoke<NameUsages>('project_symbol_usages', { projectPath, names }, { machine });
}

class SymbolUsagesStore {
	#searches = $state.raw<Record<string, UsageSearch>>({});

	#key(projectPath: string, machine: MachineId): string {
		return `${machine}|${projectPath}`;
	}

	get(projectPath: string, machine: MachineId = LOCAL_MACHINE): UsageSearch | null {
		return this.#searches[this.#key(projectPath, machine)] ?? null;
	}

	close(projectPath: string, machine: MachineId = LOCAL_MACHINE): void {
		const { [this.#key(projectPath, machine)]: _, ...rest } = this.#searches;
		this.#searches = rest;
	}

	async find(projectPath: string, name: string, origin: UsageOrigin | null, machine: MachineId = LOCAL_MACHINE): Promise<void> {
		const key = this.#key(projectPath, machine);
		const running: UsageSearch = {
			name, origin, status: 'running', folders: [], total: 0, files: 0, truncated: false, incomplete: false, error: null
		};
		this.#searches = { ...this.#searches, [key]: running };
		let next: UsageSearch;
		try {
			const found = await findUsages(projectPath, [name], machine);
			const folders = groupUsages(found.usages);
			next = {
				...running,
				status: 'done',
				folders,
				total: found.usages.length,
				files: folders.reduce((sum, folder) => sum + folder.files.length, 0),
				truncated: found.truncated.length > 0,
				incomplete: found.incomplete === true
			};
		} catch (error) {
			next = { ...running, status: 'error', error: error instanceof Error ? error.message : String(error) };
		}
		// Chiusa o sostituita da una ricerca piu' recente: l'esito non serve piu'.
		if (this.#searches[key] === running) this.#searches = { ...this.#searches, [key]: next };
	}
}

export const symbolUsages = new SymbolUsagesStore();
