/**
 * Replica della coda dei task fra macchine (R-MI-12, F19).
 *
 * La coda vive in `.omp/tasks.json` dentro il progetto, ed è gitignored: due
 * copie non la condividono per caso. Qui si decide **cosa scrivere** quando
 * arriva la coda dell'altra macchina.
 *
 * La fusione è per **gruppo di campi** (S11-Q3): ogni gruppo ha il proprio
 * istante logico, così una copia offline che cambia il testo e un'altra che
 * cambia la programmazione sopravvivono entrambe. A parità di istante vince un
 * criterio sul contenuto, uguale sui due lati. `updatedAt` resta la sintesi
 * più alta, per ordinamento e proiezioni. Una voce scritta da un tool che non
 * conosce gli istanti per campo vale per il record intero. Le rimozioni e
 * l'avvio sono transizioni di vita: una modifica di contenuto non le annulla.
 *
 * Perché per task e non per file: scrivere il file intero dell'altra macchina
 * cancellerebbe i task creati qui nel frattempo. La fusione è per `id`, e
 * ogni task è di tutti — non ha una macchina di appartenenza (F19).
 *
 * Perché le cancellazioni viaggiano a parte: un task tolto dalla coda (perché
 * cancellato o perché avviato) sparisce dal file, e una fusione che sa solo
 * aggiungere lo riprenderebbe dalla copia dell'altra macchina. Il task tornava
 * in coda e l'auto-avvio lo lanciava una seconda volta. Ogni rimozione lascia
 * quindi un segno (`removed`: id e istante) che le altre copie applicano.
 */

/** Ciò che serve di un task per fondere due copie della coda. */
export interface ReplicableTask {
	id: string;
	updatedAt: number;
	position: number;
	/** Creazione, ripiego per la transizione di vita delle voci senza metadati. */
	createdAt?: number;
	/**
	 * Metadati del formato 1.11. Con `updatedAt` oltre `meta` la voce e' stata
	 * riscritta da una versione che non li conosce (1.10.0): vale per il record
	 * intero, ripresa compresa (S11-Q3).
	 */
	fieldVersions?: { meta?: number };
}

/**
 * Come confrontare i campi di due copie (S11-Q3). Lo store dei task passa i
 * gruppi del formato (`taskSerialization`); senza specifica si confronta il
 * record intero, che è il comportamento delle versioni precedenti.
 */
export interface FieldMergeSpec<T> {
	/** Gruppi di campi che si modificano insieme. */
	groups: readonly string[];
	/** Chiavi del task per ogni gruppo. */
	keys: Readonly<Record<string, readonly string[]>>;
	/** Istante logico del gruppo: registrato, o il record per gli scrittori vecchi. */
	version: (task: T, group: string) => number;
	/**
	 * Istante della transizione di vita (creazione, ripresa). Una modifica di
	 * contenuto non lo muove: la rimozione o l'avvio non si annullano.
	 */
	lifecycleAt: (task: T) => number;
	/**
	 * Metadati della fusione (`fieldVersions`, `stateAt`, sintesi `updatedAt`).
	 * Stanno nel formato, non nella fusione: qui si applicano soltanto.
	 */
	mergeMeta: (local: T, remote: T, merged: T) => T;
	/**
	 * Chiavi di un gruppo calcolate dal suo contenuto (il titolo dal testo).
	 * Non hanno un istante proprio e non decidono chi vince il gruppo: dopo il
	 * contenuto si scelgono a parte, con una regola uguale sui due lati.
	 */
	derived?: Readonly<Record<string, {
		keys: readonly string[];
		takeRemote: (local: T, remote: T, remoteWins: boolean) => boolean;
	}>>;
}

/**
 * Per quanto si ricorda una rimozione. Una copia rimasta spenta più a lungo,
 * al ritorno, può riportare in coda un task tolto: è il limite accettato per
 * non far crescere senza fine l'elenco.
 */
export const REMOVED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Coda come viaggia fra le macchine. */
export interface ReplicatedQueue<T extends ReplicableTask> {
	tasks: T[];
	removed: RemovedTasks;
	/**
	 * Macchina che ha scritto la coda (id assoluto). Serve a chi riceve per
	 * convertire un eventuale `local`, mai a interpretarlo come se stesso
	 * (S11-Q2). Assente nelle copie non aggiornate.
	 */
	writer?: string;
}

export interface MergeOutcome<T extends ReplicableTask> {
	/** Coda fusa, nell'ordine da salvare (per `position`, poi per `id`). */
	tasks: T[];
	/** Vero quando la coda locale deve essere riscritta su disco. */
	changed: boolean;
	/** Quali task sono arrivati dall'altra macchina (per l'annuncio nella UI). */
	adopted: string[];
}

/** Id del task tolto dalla coda → istante della rimozione. */
export type RemovedTasks = Record<string, number>;

/**
 * Le chiavi dei gruppi sono nomi dinamici decisi dal formato: per comporle
 * serve una vista a record. Il formato le passa sempre, quindi il cast non
 * nasconde un accesso non verificato su dati esterni.
 */
function asFields<T extends object>(task: T): Record<string, unknown> {
	return task as unknown as Record<string, unknown>;
}

function asTask<T extends object>(fields: Record<string, unknown>): T {
	return fields as unknown as T;
}

/**
 * Transizione di vita senza la specifica del formato (chiamanti storici):
 * creazione, salvo una voce con metadati riscritta da una versione che non li
 * conosce (1.10.0). In quel caso `updatedAt` e' l'unico istante che la ripresa
 * ha mosso, e senza usarlo la rimozione piu' vecchia la cancella sulle copie
 * 1.11 mentre resta viva la' (R-MI-12, S11-Q3).
 */
export function lifecycleWithoutSpec(task: ReplicableTask): number {
	const meta = task.fieldVersions?.meta;
	if (typeof meta === 'number' && task.updatedAt > meta) return task.updatedAt;
	return task.createdAt ?? task.updatedAt;
}

/**
 * Fonde la coda remota in quella locale.
 *
 * Regole:
 * 1. Un task rimosso (cancellato o avviato) esce dalla coda da qualunque lato
 *    venga, se la rimozione non è precedente all'ultima transizione di vita
 *    del task (`stateAt`): una modifica di contenuto non lo fa risorgere né
 *    ripartire (S11-Q3).
 * 2. Con una `spec` per campo, ogni gruppo si decide col proprio istante: due
 *    copie offline che toccano campi diversi sopravvivono entrambe. A parità
 *    di istante vince un criterio stabile sul contenuto (il JSON del gruppo
 *    lessicograficamente maggiore), uguale sui due lati, quindi convergono.
 *    I campi derivati (il titolo) seguono la regola `derived` della `spec`.
 * 3. Senza `spec` (voci scritte prima del formato o chiamanti storici) vince
 *    `updatedAt`, con lo stesso spareggio stabile a parità.
 * 4. I task assenti in locale vengono adottati: sono creazioni dell'altra
 *    macchina.
 */
export function mergeQueues<T extends ReplicableTask>(
	local: readonly T[],
	remote: readonly T[],
	removed: RemovedTasks = {},
	spec?: FieldMergeSpec<T>
): MergeOutcome<T> {
	const lifecycle = (task: T) => (spec ? spec.lifecycleAt(task) : lifecycleWithoutSpec(task));
	const isRemoved = (task: T) => {
		const at = removed[task.id];
		return typeof at === 'number' && at >= lifecycle(task);
	};
	const byId = new Map<string, T>();
	for (const task of local) byId.set(task.id, task);
	const adopted: string[] = [];
	for (const task of remote) {
		const current = byId.get(task.id);
		if (!current) {
			if (isRemoved(task)) continue;
			byId.set(task.id, task);
			adopted.push(task.id);
			continue;
		}
		const merged = mergeTaskPair(current, task, spec);
		if (merged !== current) byId.set(task.id, merged);
	}
	for (const [id, task] of byId) {
		if (isRemoved(task)) byId.delete(id);
	}
	const merged = sortQueue([...byId.values()]);
	const before = sortQueue([...local]);
	// La fusione restituisce la copia locale quando nulla di remoto vince,
	// quindi «stesso oggetto» vuol dire «nulla da scrivere».
	const changed =
		merged.length !== before.length ||
		merged.some((task, index) => task !== before[index]);
	return { tasks: merged, changed, adopted };
}

/** Il JSON delle chiavi di un gruppo: spareggio stabile e simmetrico. */
function groupValue<T extends object>(task: T, keys: readonly string[]): string {
	const fields = asFields(task);
	const record: Record<string, unknown> = {};
	for (const key of keys) record[key] = fields[key];
	return JSON.stringify(record);
}

function sameRecord<T>(left: T, right: T): boolean {
	if (left === right) return true;
	try {
		return JSON.stringify(left) === JSON.stringify(right);
	} catch {
		return false;
	}
}

/**
 * Fonde due copie dello stesso task, gruppo per gruppo. Restituisce la copia
 * locale quando nulla del remoto vince: nessuna allocazione e nessuna
 * riscrittura inutile.
 */
export function mergeTaskPair<T extends ReplicableTask>(local: T, remote: T, spec?: FieldMergeSpec<T>): T {
	if (!spec) {
		if (remote.updatedAt > local.updatedAt) return remote;
		if (remote.updatedAt < local.updatedAt) return local;
		// Parità di istante: stesso spareggio dei campi, sul record intero.
		const localFields = asFields(local);
		const remoteFields = asFields(remote);
		// Ordine delle chiavi stabile, o il confronto dipenderebbe da chi scrive.
		const allKeys = [...new Set([...Object.keys(localFields), ...Object.keys(remoteFields)])].sort();
		const localValue = groupValue(local, allKeys);
		const remoteValue = groupValue(remote, allKeys);
		return remoteValue > localValue ? remote : local;
	}
	let out: Record<string, unknown> | null = null;
	for (const group of spec.groups) {
		const derived = spec.derived?.[group];
		const groupKeys = spec.keys[group] ?? [];
		const keys = derived ? groupKeys.filter((key) => !derived.keys.includes(key)) : groupKeys;
		const localVersion = spec.version(local, group);
		const remoteVersion = spec.version(remote, group);
		const wins = localVersion < remoteVersion ||
			(localVersion === remoteVersion && groupValue(remote, keys) > groupValue(local, keys));
		const taken = wins ? [...keys] : [];
		if (derived?.takeRemote(local, remote, wins)) taken.push(...derived.keys);
		if (taken.length === 0) continue;
		out ??= { ...asFields(local) };
		const remoteFields = asFields(remote);
		for (const key of taken) {
			const value = remoteFields[key];
			if (value === undefined) delete out[key];
			else out[key] = value;
		}
	}
	const merged = out ? asTask<T>(out) : local;
	const withMeta = spec.mergeMeta(local, remote, merged);
	return sameRecord(withMeta, local) ? local : withMeta;
}

/** Unione di due elenchi di rimozioni: per ogni id resta l'istante più recente. */
export function mergeRemoved(a: RemovedTasks, b: RemovedTasks): RemovedTasks {
	const result: RemovedTasks = { ...a };
	for (const [id, at] of Object.entries(b)) {
		if (typeof at !== 'number' || !Number.isFinite(at)) continue;
		if (!(id in result) || at > result[id]) result[id] = at;
	}
	return result;
}

/** Toglie le rimozioni più vecchie di `REMOVED_RETENTION_MS`. */
export function pruneRemoved(removed: RemovedTasks, now: number): RemovedTasks {
	const result: RemovedTasks = {};
	for (const [id, at] of Object.entries(removed)) {
		if (now - at <= REMOVED_RETENTION_MS) result[id] = at;
	}
	return result;
}

/**
 * Legge la coda arrivata da un'altra macchina. Accetta anche il formato
 * precedente (solo l'array dei task) di una copia non ancora aggiornata.
 */
export function parseReplicatedQueue<T extends ReplicableTask>(raw: string): ReplicatedQueue<T> {
	const parsed = JSON.parse(raw) as unknown;
	if (Array.isArray(parsed)) return { tasks: parsed as T[], removed: {} };
	if (!parsed || typeof parsed !== 'object') return { tasks: [], removed: {} };
	const record = parsed as { tasks?: unknown; removed?: unknown; writer?: unknown };
	const tasks = Array.isArray(record.tasks) ? (record.tasks as T[]) : [];
	const removed: RemovedTasks = {};
	if (record.removed && typeof record.removed === 'object') {
		for (const [id, at] of Object.entries(record.removed as Record<string, unknown>)) {
			if (typeof at === 'number' && Number.isFinite(at)) removed[id] = at;
		}
	}
	const writer = typeof record.writer === 'string' && record.writer.trim() ? record.writer.trim() : undefined;
	return { tasks, removed, ...(writer ? { writer } : {}) };
}

/** Ordine della coda: `position`, poi gli id per stabilità fra macchine. */
export function sortQueue<T extends ReplicableTask>(tasks: T[]): T[] {
	return [...tasks].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

/**
 * Rinumera `position` dopo una fusione: due macchine possono aver assegnato
 * la stessa posizione a task diversi, e l'ordine deve restare uno solo.
 */
export function resequence<T extends ReplicableTask>(tasks: readonly T[]): T[] {
	return sortQueue([...tasks]).map((task, index) => ({ ...task, position: index }));
}
