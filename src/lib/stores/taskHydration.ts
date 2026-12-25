import type { FieldMergeSpec } from './queueReplication';
import { mergeTaskPair } from './queueReplication';
import { sameFieldValue, taskLifecycleAt, type StudioTask } from './taskSerialization';

/**
 * Registro di idratazione delle code di progetto.
 *
 * Invariante unica: la coda di un progetto si scrive su disco solo dopo
 * averla letta da disco. Senza questo vincolo un salvataggio che parte prima
 * della lettura (chiusura dell'app, riordino, requeue) serializza la memoria
 * ancora vuota e cancella `.omp/tasks.json` del progetto.
 *
 * Il registro non conosce ne' Tauri ne' i task: riceve la funzione di lettura
 * e si limita a garantire un solo tentativo per chiave alla volta, a non
 * marcare idratata una chiave la cui lettura e' fallita e a permettere una
 * rilettura esplicita quando il file cambia da fuori.
 */
export class QueueHydration {
	private readonly hydrated = new Set<string>();
	private readonly pending = new Map<string, Promise<boolean>>();
	private readonly epochs = new Map<string, number>();

	/** Vero se la coda e' gia' stata letta con successo: nessuna allocazione. */
	isHydrated(key: string): boolean {
		return this.hydrated.has(key);
	}

	/**
	 * Esegue `read` al massimo una volta per chiave; le chiamate concorrenti
	 * condividono lo stesso tentativo. Ritorna `false` se la lettura fallisce,
	 * lasciando la chiave non idratata perche' il prossimo tentativo riprovi.
	 * Se `forget` viene invocata mentre una lettura e' in corso, l'esito obsoleto
	 * viene scartato (`false`) e il tentativo successivo esegue una nuova lettura.
	 */
	async ensure(key: string, read: () => Promise<void>): Promise<boolean> {
		if (this.hydrated.has(key)) return true;

		const running = this.pending.get(key);
		if (running) {
			const callEpoch = this.epochs.get(key) ?? 0;
			await running;
			if (this.hydrated.has(key) && (this.epochs.get(key) ?? 0) === callEpoch) {
				return true;
			}
		}

		const epoch = this.epochs.get(key) ?? 0;
		let currentAttempt: Promise<boolean> | null = null;
		const execute = async (): Promise<boolean> => {
			try {
				await read();
				const current = (this.epochs.get(key) ?? 0) === epoch;
				if (current) this.hydrated.add(key);
				return current;
			} catch (err) {
				console.warn(`Lettura della coda fallita per ${key}:`, err);
				return false;
			} finally {
				if (this.pending.get(key) === currentAttempt) {
					this.pending.delete(key);
				}
			}
		};
		const attempt = execute();
		currentAttempt = attempt;
		this.pending.set(key, attempt);
		return attempt;
	}

	/** La prossima `ensure` rilegge: il file e' cambiato da fuori Studio. */
	forget(key: string): void {
		this.hydrated.delete(key);
		this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1);
	}
}

/**
 * Unisce il residuo dello store globale con code che possono essere arrivate
 * prima, mentre `tasks.json` era ancora in lettura. Le code gia' idratate
 * vincono: sono la copia piu' recente del file di progetto.
 */
export function mergeHydratedTasks(current: StudioTask[], persisted: StudioTask[]): StudioTask[] {
	if (persisted.length === 0) return current;
	const known = new Set(current.map((task) => task.id));
	return current.concat(persisted.filter((task) => !known.has(task.id)));
}

export interface ReloadMergeOptions {
	/** Task cosi' come stavano sull'ultima copia del disco vista da questa finestra. */
	previousDisk?: readonly StudioTask[];
	/** Rimozioni note (replica): un task rimosso altrove non torna dal disco. */
	removed?: Readonly<Record<string, number>>;
	/** Fusione per gruppo di campi: conserva le modifiche locali non ancora scritte. */
	spec?: FieldMergeSpec<StudioTask>;
}

/**
 * Unisce lo stato su disco letto da reloadProject con i task in memoria.
 *
 * Il disco e' autoritativo per i task che erano gia' sul disco: una rimozione
 * esterna non fa risorgere nulla e una modifica fatta altrove sostituisce la
 * copia vecchia. Con `previousDisk` si distinguono i task mai scritti (nati
 * qui mentre il salvataggio era in ritardo: restano) e le modifiche locali non
 * ancora scritte, unite per gruppo con `spec`. Senza `previousDisk` vale il
 * comportamento storico: disco pieno, solo `dispatching` conservato.
 */
export function mergeReloadedTasks(
	current: StudioTask[],
	projectKey: string,
	fromDisk: StudioTask[],
	options: ReloadMergeOptions = {}
): StudioTask[] {
	const projectTasks = current.filter((task) => task.projectPath === projectKey);
	const currentById = new Map(projectTasks.map((task) => [task.id, task]));
	const previousById = new Map(
		(options.previousDisk ?? [])
			.filter((task) => task.projectPath === projectKey)
			.map((task) => [task.id, task])
	);
	const isRemoved = (task: StudioTask): boolean => {
		const at = options.removed?.[task.id];
		return typeof at === 'number' && at >= taskLifecycleAt(task);
	};
	const result: StudioTask[] = [];
	const seen = new Set<string>();
	for (const diskTask of fromDisk) {
		if (isRemoved(diskTask)) continue;
		seen.add(diskTask.id);
		const memory = currentById.get(diskTask.id);
		if (!memory) {
			result.push(diskTask);
			continue;
		}
		if (!options.previousDisk) {
			result.push(diskTask);
			continue;
		}
		const previous = previousById.get(diskTask.id);
		// Nato in memoria e gia' sul disco: il disco ha l'ultima parola, ma con
		// lo spec si fondono i gruppi toccati solo in memoria.
		if (!previous) {
			if (!options.spec) result.push(diskTask);
			else if (isRemoved(memory)) continue;
			else result.push(mergeTaskPair(diskTask, memory, options.spec));
			continue;
		}
		const memoryChanged = !sameFieldValue(previous, memory);
		if (!memoryChanged || !options.spec) {
			result.push(diskTask);
			continue;
		}
		if (isRemoved(memory)) continue;
		result.push(mergeTaskPair(diskTask, memory, options.spec));
	}
	for (const task of projectTasks) {
		if (seen.has(task.id) || isRemoved(task)) continue;
		if (task.status === 'dispatching') {
			result.push(task);
			continue;
		}
		// Con lo snapshot del disco precedente, un task mai visto li' e' un
		// lavoro nato qui non ancora salvato: non e' una cancellazione esterna.
		if (options.previousDisk && !previousById.has(task.id)) {
			result.push(task);
		}
	}
	result.forEach((task, index) => {
		task.position = index;
	});
	return current.filter((task) => task.projectPath !== projectKey).concat(result);
}
