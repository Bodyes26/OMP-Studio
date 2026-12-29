/**
 * Coda di un progetto che vive su un'altra macchina (R-MI-06, R-MI-15).
 *
 * La coda vera sta nel `.omp/tasks.json` della macchina che possiede il
 * progetto. Questa finestra ne tiene uno specchio: ciò che l'host pubblica
 * nel suo riepilogo, più le modifiche fatte qui e non ancora confermate
 * (`edits`). Le modifiche viaggiano con `write_queue`, che sull'host fonde per
 * task come la replica fra copie; finché l'host è spento restano qui, salvate,
 * e partono quando torna (R-MI-15).
 *
 * Prima la finestra leggeva e scriveva la coda di un progetto remoto sul
 * proprio disco, nel percorso dell'altra macchina: i task non arrivavano mai.
 */

import type { FieldMergeSpec, RemovedTasks, ReplicableTask } from './queueReplication.ts';
import { lifecycleWithoutSpec, mergeTaskPair, sortQueue } from './queueReplication.ts';

export interface HostMergeOutcome<T> {
	tasks: T[];
	/** Modifiche locali ancora da confermare dopo la fusione. */
	edits: Set<string>;
}

/** Il contenuto dei gruppi del formato, senza metadati: dice se l'host ci ha coperto. */
function contentOf<T>(task: T, spec: FieldMergeSpec<T>): string {
	// Le chiavi dei gruppi sono nomi dinamici decisi dal formato: qui serve una
	// vista a record, non un accesso a una forma inventata.
	const fields = task as unknown as Record<string, unknown>;
	const record: Record<string, unknown> = {};
	for (const group of spec.groups) {
		const keys = [...(spec.keys[group] ?? [])].sort();
		for (const key of keys) record[`${group}:${key}`] = fields[key];
	}
	return JSON.stringify(record);
}

/**
 * Fonde il riepilogo dell'host nello specchio.
 *
 * - Per un task non modificato qui vale la versione dell'host.
 * - Un task con campi più recenti qui resta come qui finché l'host non ne
 *   pubblica una versione che li copre: allora la modifica è arrivata.
 * - Con una `spec` per campo, la copertura è per gruppo (S11-Q3): una
 *   programmazione cambiata qui e un testo cambiato sull'host sopravvivono
 *   entrambi, e resta in attesa solo ciò che l'host non ha ancora.
 * - Un task che l'host non ha più e che qui non è stato toccato è stato tolto
 *   sull'host (cancellato o avviato): sparisce anche qui.
 * - Un task tolto qui (in `removed`) resta fuori finché l'host non lo toglie.
 */
export function mergeHostQueue<T extends ReplicableTask>(
	local: readonly T[],
	host: readonly T[],
	edits: ReadonlySet<string>,
	removed: RemovedTasks,
	spec?: FieldMergeSpec<T>,
	knownHostIds?: ReadonlySet<string>
): HostMergeOutcome<T> {
	const localById = new Map(local.map((task) => [task.id, task]));
	const nextEdits = new Set<string>();
	const result: T[] = [];
	const seen = new Set<string>();
	for (const hostTask of host) {
		seen.add(hostTask.id);
		const removedAt = removed[hostTask.id];
		const lifecycle = spec ? spec.lifecycleAt(hostTask) : lifecycleWithoutSpec(hostTask);
		if (typeof removedAt === 'number' && removedAt >= lifecycle) continue;
		const mine = localById.get(hostTask.id);
		if (!mine) {
			result.push(hostTask);
			continue;
		}
		const merged = mergeTaskPair(mine, hostTask, spec);
		result.push(merged);
		// Coperto: l'host ha già questi campi, o non c'era una modifica locale.
		if (!edits.has(mine.id)) continue;
		const pending = spec
			? contentOf(merged, spec) !== contentOf(hostTask, spec)
			: mine.updatedAt > hostTask.updatedAt;
		if (pending) nextEdits.add(hostTask.id);
	}
	for (const task of local) {
		if (seen.has(task.id)) continue;
		const removedAt = removed[task.id];
		const lifecycle = spec ? spec.lifecycleAt(task) : lifecycleWithoutSpec(task);
		if (typeof removedAt === 'number' && removedAt >= lifecycle) continue;
		// L'host l'aveva pubblicato e ora non piu': e' una cancellazione (o un
		// avvio) dell'host, autoritativa; una modifica locale in coda non lo
		// riporta in vita.
		if (knownHostIds?.has(task.id)) continue;
		if (!edits.has(task.id)) continue;
		result.push(task);
		nextEdits.add(task.id);
	}
	return { tasks: sortQueue(result), edits: nextEdits };
}

/** Ciò che serve della programmazione per la regola di consegna. */
export interface SchedulableTask extends ReplicableTask {
	schedule?: { kind: 'reset' | 'at'; notBefore?: number; setAt?: number; missed?: boolean };
}

/**
 * Il momento scelto e' passato prima della consegna, orario o reset che sia
 * (F12). Una programmazione riattivata dopo la scadenza («Avvia ora») non
 * conta: ripartire e' proprio cio' che l'utente ha chiesto.
 */
export function overdueAtDelivery(schedule: NonNullable<SchedulableTask['schedule']>, now: number): boolean {
	return typeof schedule.notBefore === 'number' && schedule.notBefore <= now &&
		(schedule.setAt ?? 0) < schedule.notBefore;
}

/**
 * Consegna in ritardo (F12): un task con un orario già passato non deve
 * partire appena arriva sull'host. Lo si segna come `missed`, lo stesso stato
 * dei task scaduti a Studio chiuso: resta in coda e aspetta la scelta
 * dell'utente nel banner. Solo i task modificati qui: gli altri sono già
 * dell'host com'erano.
 */
export function holdOverdueSchedules<T extends SchedulableTask>(
	tasks: readonly T[],
	edits: ReadonlySet<string>,
	now: number
): T[] {
	return tasks.map((task) => {
		const schedule = task.schedule;
		if (!edits.has(task.id) || !schedule || schedule.missed || !overdueAtDelivery(schedule, now)) return task;
		return { ...task, schedule: { ...schedule, missed: true } };
	});
}

/**
 * Attesa prima del nuovo tentativo di consegna (D7, R-MI-15).
 *
 * Un host che non risponde lasciava la modifica «in attesa di conferma» per
 * sempre: la coda va ritentata da sola mentre la macchina e' in linea, con
 * attese crescenti per non tempestarla di richieste. Il tetto evita che una
 * macchina tornata da un giorno di assenza aspetti ore.
 */
export const DELIVERY_RETRY_BASE_MS = 2_000;
export const DELIVERY_RETRY_MAX_MS = 60_000;

export function deliveryRetryDelay(attempt: number): number {
	const exponent = Math.max(0, Math.min(attempt, 5));
	return Math.min(DELIVERY_RETRY_MAX_MS, DELIVERY_RETRY_BASE_MS * 2 ** exponent);
}

/**
 * Cosa l'host pubblica adesso. `reduced` quando la sua versione di Studio manda
 * solo l'elenco dei progetti (R-MI-10): in quel caso non si sa abbastanza per
 * dire che un progetto e' chiuso.
 */
export interface HostPublishing {
	projectIds: ReadonlySet<string>;
	reduced: boolean;
}

/**
 * La coda verso un host che non pubblica piu' il progetto (S3-link-front-06).
 *
 * Le radici pubblicate dall'host sono i progetti aperti nella sua barra: una
 * coda registrata dalla cache, o di un progetto chiuso la', veniva rifiutata a
 * ogni tentativo (`path_outside_roots`) con un
 * avviso ripetuto. R-MI-15 resta: il task aspetta, non si perde e non parte.
 * Si fermano soltanto i tentativi, e la coda lo dice con il nome della macchina.
 */
export function queueIsOrphaned(host: HostPublishing | null, hostProjectId: string | null): boolean {
	if (!host || host.reduced) return false;
	// Senza l'id sull'host non si puo' provare che il progetto sia chiuso.
	if (!hostProjectId) return false;
	return !host.projectIds.has(hostProjectId);
}

/** Confronto di percorsi scritti dal sistema di un'altra macchina. */
export function samePathLoose(a: string | null | undefined, b: string | null | undefined): boolean {
	const simplify = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
	return Boolean(a && b) && simplify(a!) === simplify(b!);
}

/**
 * IO della consegna di un task a un'altra copia (S11-Q2, R-MI-13).
 *
 * `read`/`write` parlano con la macchina scelta; `tasksFor`/`removedFor`
 * leggono la coda **della tessera da cui parte l'avvio**, che per una tessera
 * locale e' il file vero e per una remota lo specchio del suo host.
 */
export interface CopyQueueIo<T extends { id: string }> {
	read: (machine: string, projectPath: string) => Promise<readonly T[]>;
	write: (machine: string, projectPath: string, payload: string) => Promise<void>;
	tasksFor: (projectPath: string) => readonly T[];
	removedFor: (projectPath: string) => RemovedTasks;
}

/**
 * Assicura che la copia scelta abbia il task prima di avviarlo: si prova a
 * leggere la sua coda, altrimenti le si manda quella della tessera di partenza
 * (che sull'host si fonde per task). `false` se resta irreperibile.
 *
 * La coda da mandare non e' quella del percorso della copia di destinazione:
 * per una copia remota quel percorso indica lo specchio dell'altra macchina,
 * non la coda locale dove vive il task appena creato. Con la chiave sbagliata
 * il ripiego scriveva una coda senza il task e l'avvio finiva in «task non
 * trovato» (S11-Q2, R-MI-13).
 */
export async function ensureTaskOnCopy<T extends { id: string }>(
	io: CopyQueueIo<T>,
	machine: string,
	projectPath: string,
	sourcePath: string,
	taskId: string,
	writer: string
): Promise<boolean> {
	const check = async (): Promise<boolean> =>
		(await io.read(machine, projectPath)).some((task) => task.id === taskId);
	try {
		if (await check()) return true;
	} catch {
		// Host che non pubblica la coda: si prova a mandarla noi.
	}
	const payload = JSON.stringify({
		tasks: io.tasksFor(sourcePath),
		removed: io.removedFor(sourcePath),
		writer
	});
	try {
		await io.write(machine, projectPath, payload);
		return await check();
	} catch {
		return false;
	}
}

/** Un task di coda con l'indice della copia che lo espone (R-MI-13, F7). */
export interface CopyQueueEntry<T> {
	task: T;
	copy: number;
}

/**
 * Fonde le code delle copie di un progetto per id (R-MI-13, F7): la replica
 * usa gli stessi id (`mergeQueues`), quindi lo stesso lavoro visto da due
 * copie non compare due volte nella coda unificata. Vince la prima copia che
 * lo espone, cioe' l'ordine della barra.
 */
export function mergeCopyQueues<T extends { id: string }>(
	queues: readonly (readonly T[])[]
): CopyQueueEntry<T>[] {
	const seen = new Set<string>();
	const merged: CopyQueueEntry<T>[] = [];
	queues.forEach((queue, copy) => {
		for (const task of queue) {
			if (seen.has(task.id)) continue;
			seen.add(task.id);
			merged.push({ task, copy });
		}
	});
	return merged;
}

/**
 * Badge della tessera unificata: i task in coda di tutte le copie, contando
 * una volta sola quelli replicati su piu' code (R-MI-13, F7).
 */
export function countQueuedAcrossCopies(
	queues: readonly (readonly { id: string; status: string }[])[]
): number {
	return mergeCopyQueues(queues).filter((entry) => entry.task.status === 'queued').length;
}
