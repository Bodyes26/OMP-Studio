/**
 * Registra e traccia i percorsi dei progetti (CWD) che contengono buffer Monaco
 * con modifiche umane non ancora salvate su disco.
 *
 * Utilizzato da Studio e dal coordinatore nativo delle automazioni per la
 * mutua esclusione e la proiezione delle CWD occupate (AUT-042).
 */

const LOCAL_MACHINE_ID = 'local';
const dirtyProjectsMap = new Map<string, Set<string>>();
// Le copie di questo modulo sono lette da Svelte in FileTree: una versione
// reattiva fa ripartire i derivati quando il registro cambia anche fuori
// dall'Editor montato (EditorShell-09).
let dirtyRevision = $state(0);

/** Lo stesso percorso su macchine diverse sono buffer distinti (PERF-020). */
function dirtyKey(projectPath: string, machine: string): string {
	return `${machine}\u0000${projectPath}`;
}

/**
 * Registra o rimuove lo stato di un file non salvato per un determinato progetto.
 */
export function registerEditorDirty(
	projectPath: string,
	filePath: string,
	isDirty: boolean,
	machine: string = LOCAL_MACHINE_ID
): void {
	if (!projectPath || !filePath) return;
	const key = dirtyKey(projectPath, machine);
	let files = dirtyProjectsMap.get(key);
	if (isDirty) {
		if (!files) {
			files = new Set<string>();
			dirtyProjectsMap.set(key, files);
		}
		files.add(filePath);
		dirtyRevision += 1;
	} else if (files && files.delete(filePath)) {
		if (files.size === 0) {
			dirtyProjectsMap.delete(key);
		}
		dirtyRevision += 1;
	}
}

/**
 * Notifica la chiusura o cancellazione di un intero progetto.
 */
export function unregisterProjectDirty(projectPath: string, machine: string = LOCAL_MACHINE_ID): void {
	if (dirtyProjectsMap.delete(dirtyKey(projectPath, machine))) dirtyRevision += 1;
}

/**
 * Restituisce l'elenco dei percorsi di progetto (CWD) che hanno buffer non ancora salvati.
 * Esportato per il contesto parent e l'arbitro delle automazioni (AUT-042).
 */
export function getDirtyEditorPaths(): string[] {
	void dirtyRevision;
	const seen = new Set<string>();
	const paths: string[] = [];
	for (const key of dirtyProjectsMap.keys()) {
		const separator = key.indexOf('\u0000');
		const path = separator === -1 ? key : key.slice(separator + 1);
		if (seen.has(path)) continue;
		seen.add(path);
		paths.push(path);
	}
	return paths;
}

/**
 * Restituisce i file non salvati per un determinato progetto.
 */
export function getDirtyFilesForProject(
	projectPath: string,
	machine: string = LOCAL_MACHINE_ID
): string[] {
	void dirtyRevision;
	const files = dirtyProjectsMap.get(dirtyKey(projectPath, machine));
	return files ? Array.from(files) : [];
}

/**
 * Ritorna true se il progetto ha modifiche non ancora salvate nell'editor.
 */
export function isProjectEditorDirty(
	projectPath: string,
	machine: string = LOCAL_MACHINE_ID
): boolean {
	void dirtyRevision;
	const files = dirtyProjectsMap.get(dirtyKey(projectPath, machine));
	return Boolean(files && files.size > 0);
}

// ---------------------------------------------------------------------------
// Salvataggio in blocco chiesto da una scheda (COM-007).
//
// Una scheda diversa dall'editor (lo spostamento della chat) non puo' salvare
// i buffer: i contenuti vivono in Monaco, nell'istanza montata per quel
// progetto. L'editor registra qui il proprio salvatore, e chi chiede il
// salvataggio elenca solo i file che gli servono davvero.
// ---------------------------------------------------------------------------

/** Salva i file elencati; rifiuta con i percorsi rimasti non salvati. */
export type EditorSaveAll = (files: readonly string[]) => Promise<void>;

const saveAllByProject = new Map<string, EditorSaveAll>();

/** La stessa forma di percorso che usano gli store: `\` e `/` equivalgono. */
function saveAllKey(projectPath: string): string {
	return projectPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** `null` alla smontatura dell'editor: un salvataggio non resta appeso. */
export function registerEditorSaveAll(projectPath: string, saveAll: EditorSaveAll | null): void {
	const key = saveAllKey(projectPath);
	if (saveAll) saveAllByProject.set(key, saveAll);
	else saveAllByProject.delete(key);
}

/**
 * Salva i file elencati nell'editor di `projectPath`. Senza editor montato il
 * salvataggio non esiste: si dice, invece di far credere che sia avvenuto.
 */
export async function saveEditorFiles(projectPath: string, files: readonly string[]): Promise<void> {
	const saveAll = saveAllByProject.get(saveAllKey(projectPath));
	if (!saveAll) throw new Error('editor-not-mounted');
	await saveAll(files);
}
