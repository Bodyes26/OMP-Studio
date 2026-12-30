import { emit, invoke, listen, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { load, type Store } from '@tauri-apps/plugin-store';
import { debounce } from 'lodash-es';
import { normalizeProjectPath, projectStore } from './projects.svelte';
import { settingsStore, type TaskDefaults } from './settings.svelte';
import type { ImageContent } from '#lib/agent/wire.ts';
import { stripEditorContext } from '#lib/editor/editorContext.ts';
import { createDirectiveSnapshot, type TaskDirectiveSnapshot } from './taskDirectives';
import {
	type HistoryView,
	type StudioTaskStatus,
	type StudioTaskOptions,
	type StudioTask,
	type TaskSessionOrigin,
	type PersistedTaskState,
	type TaskSchedule,
	type TaskResume,
	parsePersistedState,
	sanitizeLoadedTasks,
	applyTaskModeDirectives,
	parseProjectTaskFile,
	parseProjectTasksFile,
	serializeProjectTasksFile,
	pruneOrigins,
	mergeOriginRecords,
	taskRunFromOrigin,
	initializeTaskFields,
	stampTaskFields,
	sameFieldValue,
	taskFieldInstants,
	STUDIO_TASK_FIELD_SPEC,
	deliveryTaskId,
	DELIVERY_RETENTION_MS,
	type PersistedDelivery,
	type TaskDeliveryReceipts,
	type TaskFieldGroup,
	type RelinkFreezeRecord
} from './taskSerialization';
import type { TaskRunRecord } from '#lib/types/lanes.ts';
import { QueueHydration, mergeHydratedTasks, mergeReloadedTasks } from './taskHydration';
import { resolveDroppedTask, type InFlightTask } from './taskRecovery';
import { windowLabel } from './windowBridge';
import { m as msg } from '#lib/paraglide/messages.js';
import { isManualTitle, taskLabel, promptHash } from './taskTitle';
import { mergedRequestsBlock } from './mergedTasks.ts';
import type { QueueReplicationBridge, RemoteQueueBridge } from './queueReplicationBridge.ts';
import { deliveryRetryDelay, holdOverdueSchedules, mergeHostQueue, overdueAtDelivery, queueIsOrphaned } from './remoteQueue.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import {
	mergeQueues,
	mergeRemoved,
	pruneRemoved,
	resequence,
	type RemovedTasks
} from './queueReplication.ts';
import { logicalClock } from './logicalClock.ts';
import { migrateTaskMachine } from './autoDispatchGate.ts';

export type {
	HistoryView,
	StudioTaskStatus,
	StudioTaskOptions,
	StudioTask,
	TaskSessionOrigin,
	PersistedTaskState,
	TaskSchedule,
	TaskResume
};
export { parsePersistedState, sanitizeLoadedTasks };

export type TaskEditorUndo = Partial<Pick<StudioTask,
	'prompt' | 'images' | 'imageRefs' | 'title' | 'titleHash' | 'options' | 'schedule' | 'machineId' | 'branch'
>>;

/** Originali tolti dalla coda da un'unione, con l'ordine da ripristinare. */
export interface AbsorbedTasks {
	tasks: StudioTask[];
	order: string[];
}

/**
 * La macchina dei task di una coda scritta da `writerId` (RV-F3). Un `local`
 * salvato prima del fix valeva «la macchina che ha scritto la coda»: leggendolo
 * da un'altra macchina indicava quella sbagliata. La migrazione avviene alla
 * lettura, quindi il file si corregge alla prima scrittura successiva.
 */
function migrateQueueMachine(tasks: StudioTask[], writerId: string | null | undefined): StudioTask[] {
	let changed = false;
	const next = tasks.map((task) => {
		const machineId = migrateTaskMachine(task.machineId, writerId);
		if (machineId === task.machineId) return task;
		changed = true;
		const copy = { ...task };
		if (machineId) copy.machineId = machineId;
		else delete copy.machineId;
		return copy;
	});
	return changed ? next : tasks;
}

/**
 * Corsia che esegue un task: viaggia con la spedizione e finisce nel record di
 * lancio, cosi' lo storico distingue `Principale` e worktree anche dopo che la
 * corsia e' stata archiviata.
 */
export interface TaskRunLaneContext {
	laneId: string;
	laneTitle: string;
	laneKind: 'main' | 'worktree';
	workspacePath?: string | null;
	branch?: string | null;
	targetBranch?: string | null;
}

/**
 * Formatta il prompt del task applicando solo le direttive salvate con il task.
 * Il contesto editor arriva gia' persistito nel prompt al momento della
 * composizione (CMP-034/035): qui non si legge piu' la selezione viva, altrimenti
 * un task in coda riceverebbe un riferimento diverso da quello mostrato.
 * `includeEditorContext` false toglie anche il contesto gia' presente.
 */
export function formatTaskPrompt(task: StudioTask, _projectPath?: string): string {
	const includeContext = task.options?.includeEditorContext !== false;
	const body = includeContext ? task.prompt : stripEditorContext(task.prompt);
	const text = applyTaskModeDirectives(body, task.options);
	const originals = mergedRequestsBlock(body, task.mergedFrom, includeContext);
	return originals ? `${text}\n\n${originals}` : text;
}

function projectKey(path: string): string {
	return normalizeProjectPath(path).toLowerCase();
}

class TaskStore {
	tasks = $state<StudioTask[]>([]);
	origins = $state<TaskSessionOrigin[]>([]);
	views = $state<Record<string, HistoryView>>({});
	rollbackSeq = $state<Record<string, number>>({});
	/**
	 * Task in volo per progetto: usciti dalla coda, non ancora comparsi in
	 * sessione. Vedi `taskRecovery.ts`: appena omp da' segno di vita
	 * l'entrata sparisce, perche' da quel momento il prompt vive nel
	 * transcript e rimetterlo in coda sarebbe lavoro svolto due volte.
	 */
	private readonly inFlight = new Map<string, InFlightTask>();
	private store: Store | null = null;
	private initialized = false;
	private readonly hydration = new QueueHydration();
	/** Ultimo contenuto scritto per progetto: evita riscritture identiche. */
	private readonly lastWritten = new Map<string, string>();
	/** Chiavi di cui e' stato avviato il watcher, col percorso da passarci: si fermano alla chiusura (S8-16). */
	private readonly watched = new Map<string, string>();
	/**
	 * Chi sa mandare e ricevere la coda delle altre macchine (F19). Lo imposta
	 * il guscio quando il progetto è condiviso: qui dentro non si importa il
	 * collegamento, che dipende da Tauri e non deve entrare in questo store.
	 */
	private replication: QueueReplicationBridge | null = null;
	private pendingProjectSaves = new Map<string, ReturnType<typeof setTimeout>>();
	/**
	 * Task tolti dalla coda per progetto (cancellati o avviati), con l'istante
	 * della rimozione: viaggiano con la coda replicata, altrimenti la copia di
	 * un'altra macchina li rimetteva in coda (C1). Vivono nello store globale
	 * e non in `.omp/tasks.json`, che anche il tool di omp riscrive per intero.
	 */
	private removed: Record<string, RemovedTasks> = {};
	/**
	 * Code dei progetti che vivono su un'altra macchina, per chiave del
	 * progetto (vedi `remoteQueue.ts`). Non hanno un file qui: lo specchio
	 * arriva dal riepilogo dell'host e le modifiche ripartono con `write_queue`.
	 * `known` è l'ultima versione confermata dall'host di ogni task, `edits` i
	 * task cambiati qui e non ancora confermati, `dirty` una modifica (anche una
	 * cancellazione) non ancora consegnata.
	 */
	private remoteQueues = new Map<string, {
		machine: string;
		hostPath: string;
		edits: Set<string>;
		known: Map<string, string>;
		/**
		 * Id dell'ultimo riepilogo dell'host, anche con una modifica in attesa
		 * (che `known` esclude): se poi mancano, l'host li ha tolti.
		 */
		published: Set<string>;
		dirty: boolean;
		sending: Promise<void> | null;
		/** Nuovi tentativi di consegna falliti (D7): tentativi fatti e timer. */
		attempts: number;
		retry: number | null;
		/** L'host non pubblica piu' il progetto: i tentativi sono fermi (S3-06). */
		orphaned: boolean;
		/**
		 * Ultimo contenuto consegnato con successo. Il riepilogo dell'host
		 * arriva a ogni giro, anche quando non ha ancora applicato le modifiche
		 * in attesa: senza questo ogni riepilogo rispediva l'intera coda.
		 * Azzerato da una modifica locale, da un errore e da una ripubblicazione.
		 */
		lastSent: string | null;
	}>();
	private remoteBridge: RemoteQueueBridge | null = null;
	/** Chiavi delle code che l'host non pubblica piu' (S3-06): reattive per la vista. */
	private orphanedQueues = $state<Record<string, true>>({});
	/** Task modificati qui e non ancora confermati dalla loro macchina: id → macchina. */
	awaitingDelivery = $state<Record<string, string>>({});
	/**
	 * Task che l'host ha pubblicato dopo una modifica fatta qui: id → istante
	 * della conferma (IMP-006). Cresce e basta; chi mostra il riscontro lo
	 * confronta con l'istante in cui la modifica è partita.
	 */
	deliveredAcks = $state<Record<string, number>>({});
	/**
	 * Ricevute di consegna per progetto (R-MI-15, R-REM-22): stanno nel file
	 * `.omp/tasks.json` insieme ai task, così task e ricevuta si scrivono con lo
	 * stesso rename. Qui ne vive la copia in memoria.
	 */
	private readonly receipts = new Map<string, TaskDeliveryReceipts>();
	/**
	 * Collegamenti reversibili alla coda locale dopo un ricollegamento
	 * (R-MI-100): chiave del nuovo percorso → chiavi dei percorsi precedenti.
	 * Non spostano ne' cancellano task: l'annullamento toglie solo il legame.
	 */
	private queueAliases = $state<Record<string, string[]>>({});
	/** Task recuperati fermi dopo un ricollegamento (R-MI-100), per progetto. */
	private relinkFrozen: Record<string, RelinkFreezeRecord[]> = {};
	/** Specchio globale delle consegne, per gli scrittori che perdono le ricevute. */
	private deliveries = new Map<string, PersistedDelivery>();
	/** Consegne in corso per chiave: due ricevute dello stesso lavoro non creano due task. */
	private readonly deliveryLocks = new Map<string, Promise<{ taskId: string; created: boolean }>>();
	/**
	 * Coda delle consegne per progetto (S11-Q1). Il lock qui sopra vale per il
	 * singolo lavoro: due consegne diverse allo stesso progetto leggerebbero la
	 * stessa coda prima che l'altra l'abbia scritta, e l'ultima scrittura
	 * cancellerebbe task e ricevuta della prima.
	 */
	private readonly deliveryChains = new Map<string, Promise<void>>();
	/** Flush dei testi in sospeso degli editor di task aperti (PERF-020). */
	private readonly editorDraftFlushes = new Set<() => void>();

	constructor() {
		void this.init();
	}

	/** Registra il flush dell'editor aperto; la funzione restituita lo toglie. */
	registerEditorDraftFlush(flush: () => void): () => void {
		this.editorDraftFlushes.add(flush);
		return () => {
			this.editorDraftFlushes.delete(flush);
		};
	}

	/** Scrive subito il testo in sospeso degli editor aperti (uscita/chiarimento). */
	flushEditorDrafts(): void {
		for (const flush of [...this.editorDraftFlushes]) flush();
	}

	/** Registra il ponte di replica; `null` lo spegne (progetto non condiviso). */
	setReplication(bridge: QueueReplicationBridge | null): void {
		this.replication = bridge;
	}

	/** Registra il ponte verso le macchine che possiedono i progetti remoti. */
	setRemoteQueueBridge(bridge: RemoteQueueBridge | null): void {
		this.remoteBridge = bridge;
	}

	private get isTauri(): boolean {
		return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
	}

	/** Come questa macchina si chiama in una coda: id assoluto, o `local` se non c'e'. */
	private ownMachineId(): string {
		return linkStore.status.machineId?.trim() || LOCAL_MACHINE;
	}

	/**
	 * L'id da salvare per una macchina scelta qui (S11-Q2): l'id assoluto del
	 * collegamento, cosi' la prima replica non porta un `local` che altrove
	 * vale «io». Senza collegamento resta `local`, che la lettura converte con
	 * la macchina che ha scritto la coda.
	 */
	private absoluteMachine(machineId: string | null | undefined): string | undefined {
		const asked = machineId?.trim();
		if (!asked) return undefined;
		if (asked === LOCAL_MACHINE) return this.ownMachineId();
		return asked;
	}

	/** Contenuto del file di progetto, ricevute comprese (si scrivono insieme). */
	private fileContent(key: string, tasks: readonly StudioTask[], receipts = this.receipts.get(key)): string {
		// Il fermo del ricollegamento vive in memoria (R-MI-100): i flag che ha
		// aggiunto non devono finire nel file al primo salvataggio della coda.
		const toWrite = this.relinkFrozen[key]?.length
			? tasks.map((task) => this.withoutRelinkFreezeFlags(key, task))
			: tasks;
		return serializeProjectTasksFile(toWrite as StudioTask[], receipts);
	}

	/** Copia il task senza i flag aggiunti dal ricollegamento, se ancora fermi. */
	private withoutRelinkFreezeFlags(key: string, task: StudioTask): StudioTask {
		const record = this.relinkFrozen[key]?.find((candidate) => candidate.taskId === task.id);
		if (!record || task.status !== 'queued') return task;
		const addedManual = record.addedManual === true && task.manualStartOnly === true;
		const addedMissed = record.markedMissed === true && task.schedule?.missed === true;
		if (!addedManual && !addedMissed) return task;
		const copy: StudioTask = { ...task };
		if (addedManual) delete copy.manualStartOnly;
		if (addedMissed && copy.schedule) {
			const { missed: _missed, ...rest } = copy.schedule;
			copy.schedule = rest;
		}
		return copy;
	}

	/**
	 * Unisce le ricevute lette dal disco a quelle in memoria. Non si sostituisce
	 * la mappa: una consegna appena scritta e non ancora riletta non deve
	 * sparire e far ricreare il lavoro.
	 */
	private absorbReceipts(key: string, projectPath: string, receipts: TaskDeliveryReceipts): void {
		const current: TaskDeliveryReceipts = { ...(this.receipts.get(key) ?? {}) };
		for (const [deliveryId, entry] of Object.entries(receipts)) {
			const known = current[deliveryId];
			if (!known || entry.at >= known.at) current[deliveryId] = entry;
			this.deliveries.set(this.deliveryKey(key, deliveryId), {
				projectPath,
				taskId: entry.taskId,
				at: entry.at
			});
			logicalClock.observe(entry.at);
		}
		this.receipts.set(key, current);
	}

	private async init() {
		if (!this.isTauri) {
			this.initialized = true;
			return;
		}
		await settingsStore.init();
		this.store = await load('tasks.json', { autoSave: false });
		const persisted = parsePersistedState(await this.store.get<unknown>('taskState'));
		if (persisted) {
			// Le code di progetto vivono in `.omp/tasks.json`: qui resta solo il
			// residuo delle versioni che le tenevano nello store globale.
			// Sovrascrivere `tasks` non e' un'opzione: un `$effect` (la
			// Companion) puo' aver gia' idratato una coda mentre questa lettura
			// era in volo, e quei task andrebbero persi senza rilettura
			// possibile, perche' la chiave resta marcata come idratata.
			const legacy = sanitizeLoadedTasks(persisted.tasks ?? []);
			this.tasks = mergeHydratedTasks(this.tasks, legacy);
			this.origins = persisted.origins ?? [];
			this.views = persisted.views ?? {};
			this.removed = persisted.removed ?? {};
			this.queueAliases = persisted.queueAliases ?? {};
			this.relinkFrozen = persisted.relinkFrozen ?? {};
			for (const ids of Object.values(this.removed)) {
				for (const at of Object.values(ids)) logicalClock.observe(at);
			}
			// Consegne gia' fatte: lo specchio globale copre gli scrittori che
			// riscrivono il file di progetto senza conservarne le ricevute.
			for (const [deliveryKey, entry] of Object.entries(persisted.deliveries ?? {})) {
				this.deliveries.set(deliveryKey, entry);
				logicalClock.observe(entry.at);
			}
			// Code dei progetti remoti con le modifiche non ancora consegnate:
			// restano dopo un riavvio anche se l'altra macchina è spenta (R-MI-15).
			for (const [key, saved] of Object.entries(persisted.remoteQueues ?? {})) {
				const restored = sanitizeLoadedTasks(saved.tasks, key);
				const edits = new Set(saved.edits);
				this.remoteQueues.set(key, {
					machine: saved.machine,
					hostPath: saved.hostPath,
					edits,
					known: new Map(restored.filter((task) => !edits.has(task.id)).map((task) => [task.id, JSON.stringify(task)])),
					published: new Set(),
					dirty: edits.size > 0 || saved.dirty === true,
					sending: null,
					attempts: 0,
					retry: null,
					// Non si conserva: dopo un riavvio il contenuto si rimanda
					// una volta, e la consegna riuscita lo riregistra.
					lastSent: null,
					// Dal disco non si sa cosa pubblichi l'host: la prima consegna
					// lo accerta e, se ha chiuso il progetto, ferma i tentativi.
					orphaned: false
				});
				for (const task of restored) {
					for (const at of taskFieldInstants(task)) logicalClock.observe(at);
				}
				this.tasks = [...this.tasks.filter((task) => task.projectPath !== key), ...restored];
			}
			this.refreshAwaitingDelivery();
		}
		this.initialized = true;

		// Ascolta gli eventi di modifica provenienti da OMP (TUI / Tool) e
		// dalle altre finestre di Studio.
		if (this.isTauri) {
			try {
				await listen<{ projectPath: string; source?: string }>(
					'project-tasks-changed',
					async (event) => {
						const path = event.payload?.projectPath;
						// `emit` consegna anche al mittente: rileggere il file
						// che si e' appena scritto e' solo un giro di IPC in piu'.
						if (event.payload?.source && event.payload.source === windowLabel) return;
						if (path) {
							await this.reloadProject(path);
						}
					}
				);
			} catch (err) {
				console.warn('Listener project-tasks-changed non registrato:', err);
			}

			try {
				await listen<TaskSessionOrigin[]>(
					'studio-task-origins-update',
					(event) => {
						this.absorbOrigins(event.payload ?? []);
					}
				);
			} catch (err) {
				console.warn('Listener storico task non registrato:', err);
			}
		}

		// Le code vivono in `.omp/tasks.json` dentro ogni progetto: vanno lette
		// prima che un qualsiasi salvataggio possa scriverle. `projectStore` e'
		// asincrono, quindi senza attenderlo qui la lista sarebbe ancora vuota
		// e nessuna coda verrebbe idratata.
		// Al boot idrata solo la coda del progetto attivo (PERF-BOOT):
		// evita I/O e registrazioni di watcher per i progetti non attivi.
		// I progetti rimanenti vengono caricati in differita a fine avvio
		// o su richiesta (cambio progetto, apertura QueueDrawer).
		await projectStore.init();
		const activeProject = projectStore.activeProject;
		if (activeProject?.canonicalProjectPath && !activeProject.external) {
			await this.loadProject(activeProject.canonicalProjectPath);
		}
	}

	/**
	 * Idrata le code di tutti i progetti rimanenti non ancora caricati.
	 * Chiamato nel task differito di fine avvio o all'apertura del QueueDrawer.
	 */
	async loadRemainingProjects(): Promise<void> {
		if (!this.isTauri) return;
		await projectStore.init();
		// Le copie remote hanno la coda sul loro host: qui il percorso non
		// esiste e la lettura fallirebbe a ogni giro.
		const pending = projectStore.localProjects.filter(
			(project) =>
				!project.external &&
				project.canonicalProjectPath &&
				!this.hydration.isHydrated(projectKey(project.canonicalProjectPath))
		);
		if (pending.length === 0) return;
		await Promise.all(pending.map((project) => this.loadProject(project.canonicalProjectPath!)));
	}

	/**
	 * Idratazione idempotente della coda di un progetto: legge il file una
	 * sola volta, condivide il tentativo fra chiamate concorrenti e ritorna
	 * `false` se la lettura non e' riuscita (allora la coda non va scritta).
	 */
	async loadProject(projectPath: string): Promise<boolean> {
		if (!projectPath || !projectPath.trim() || !this.isTauri) return false;
		const key = projectKey(projectPath);
		// La coda di un progetto remoto non ha un file qui: leggere il percorso
		// dell'altra macchina sul disco di questa la trovava vuota, e scriverlo
		// creava cartelle estranee.
		if (this.isRemoteKey(key)) return this.remoteQueues.has(key);
		const read = () => this.readProject(projectPath, key);
		// `false` anche quando il file e' cambiato durante la lettura: una
		// seconda prende la copia nuova, o un salvataggio in attesa salterebbe.
		return (await this.hydration.ensure(key, read)) || this.hydration.ensure(key, read);
	}

	/**
	 * La chiave è di un progetto che vive su un'altra macchina. Due macchine
	 * possono averlo nello stesso percorso: allora la coda è quella di qui, che
	 * ha un file suo e si replica fra le copie (F19).
	 */
	private isRemoteKey(key: string): boolean {
		const owners = projectStore.projects.filter((project) =>
			project.canonicalProjectPath && projectKey(project.canonicalProjectPath) === key);
		if (owners.some((project) => !projectStore.isRemote(project))) return false;
		return owners.length > 0 || this.remoteQueues.has(key);
	}

	/** Task dei progetti di questa macchina, senza gli specchi delle altre (per il riepilogo dell'host). */
	get ownTasks(): StudioTask[] {
		if (this.remoteQueues.size === 0) return this.tasks;
		const mirrored = new Set([...this.remoteQueues.keys()].filter((key) => this.isRemoteKey(key)));
		return this.tasks.filter((task) => !mirrored.has(task.projectPath));
	}

	/**
	 * Riepilogo di un host: aggiorna lo specchio delle code dei suoi progetti
	 * (R-MI-15). `entries` dà, per ogni progetto remoto mostrato qui, la chiave
	 * locale, il percorso sull'host e i task che l'host pubblica. Le modifiche
	 * fatte qui e non ancora consegnate ripartono appena l'host risponde.
	 * `removed` sono le rimozioni delle altre copie dello stesso progetto: un
	 * task cancellato li' restava per sempre in questo specchio se aveva una
	 * modifica in attesa, e gonfiava il conteggio della coda.
	 */
	applyHostQueues(machine: string, entries: readonly { key: string; hostPath: string; tasks: readonly StudioTask[]; removed?: RemovedTasks }[]): void {
		let tasks = this.tasks;
		let changed = false;
		for (const entry of entries) {
			let queue = this.remoteQueues.get(entry.key);
			if (!queue) {
				queue = { machine, hostPath: entry.hostPath, edits: new Set(), known: new Map(), published: new Set(), dirty: false, sending: null, attempts: 0, retry: null, orphaned: false, lastSent: null };
				this.remoteQueues.set(entry.key, queue);
			}
			if (!this.isRemoteKey(entry.key)) {
				// Stesso percorso di un progetto di qui: nessuno specchio, o le
				// modifiche locali partirebbero verso l'altra macchina.
				this.remoteQueues.delete(entry.key);
				continue;
			}
			queue.machine = machine;
			queue.hostPath = entry.hostPath;
			// Un `local` in una coda scritta dall'host vale «l'host» (RV-F3): senza
			// la migrazione questo specchio avrebbe mostrato «questa macchina»
			// selezionata per un task assegnato all'altra.
			const host = migrateQueueMachine(
				entry.tasks.map((task) => ({ ...task, projectPath: entry.key })),
				machine
			);
			for (const task of host) {
				for (const at of taskFieldInstants(task)) logicalClock.observe(at);
			}
			const local = tasks.filter((task) => task.projectPath === entry.key);
			const previousEdits = new Set(queue.edits);
			// Un task scritto qui e non ancora consegnato (creazione o modifica
			// in attesa del salvataggio differito) va considerato una modifica
			// locale: altrimenti il primo riepilogo dell'host lo scambia per un
			// task cancellato altrove e lo fa sparire mentre lo si scrive.
			for (const task of local) {
				const knownJson = queue.known.get(task.id);
				if (knownJson === undefined || knownJson !== JSON.stringify(task)) queue.edits.add(task.id);
			}
			const outcome = mergeHostQueue(
				local,
				host,
				queue.edits,
				mergeRemoved(this.removed[entry.key] ?? {}, entry.removed ?? {}),
				STUDIO_TASK_FIELD_SPEC,
				new Set([...queue.known.keys(), ...queue.published])
			);
			queue.published = new Set(host.map((task) => task.id));
			const edits = outcome.edits;
			queue.edits = edits;
			// L'host ha pubblicato un task che qui era ancora in attesa: è la
			// conferma di consegna (IMP-006). Solo il suo riepilogo la dà, non
			// l'invio riuscito né la sparizione dalla coda locale.
			for (const id of previousEdits) {
				if (edits.has(id)) continue;
				if (!outcome.tasks.some((task) => task.id === id)) continue;
				this.deliveredAcks[id] = Date.now();
			}
			queue.known = new Map(outcome.tasks
				.filter((task) => !edits.has(task.id))
				.map((task) => [task.id, JSON.stringify(task)]));
			// PERF-020: confronto per campo con uscita rapida sull'identita':
			// la fusione restituisce spesso gli stessi oggetti locali.
			const same = outcome.tasks.length === local.length &&
				outcome.tasks.every((task, index) => task === local[index] || sameFieldValue(task, local[index]));
			if (!same) {
				tasks = [...tasks.filter((task) => task.projectPath !== entry.key), ...outcome.tasks];
				changed = true;
			}
			if (queue.dirty || edits.size > 0) void this.deliverRemoteQueue(entry.key);
		}
		if (changed) this.tasks = tasks;
		this.refreshAwaitingDelivery();
	}

	/**
	 * Tessera di un progetto remoto ricostruita senza il riepilogo dell'host
	 * (macchina spenta al riavvio): la coda deve esistere per accogliere i task
	 * scritti qui, ma senza fondere nulla, perché non si sa cosa abbia l'host.
	 */
	registerRemoteQueue(key: string, machine: string, hostPath: string): void {
		if (this.remoteQueues.has(key) || !this.isRemoteKey(key)) return;
		this.remoteQueues.set(key, { machine, hostPath, edits: new Set(), known: new Map(), published: new Set(), dirty: false, sending: null, attempts: 0, retry: null, orphaned: false, lastSent: null });
	}

	/** Coda di un progetto remoto che l'host non pubblica piu' (S3-06). */
	remoteQueueOrphaned(projectPath: string): boolean {
		return this.orphanedQueues[projectKey(projectPath)] === true;
	}

	/**
	 * Stato «l'host ha chiuso il progetto» di una coda. La mappa interna non e'
	 * reattiva: l'etichetta della coda deve comparire e sparire da sola.
	 */
	private setQueueOrphaned(key: string, queue: { orphaned: boolean }, orphaned: boolean): void {
		queue.orphaned = orphaned;
		if ((this.orphanedQueues[key] === true) === orphaned) return;
		const next = { ...this.orphanedQueues };
		if (orphaned) next[key] = true;
		else delete next[key];
		this.orphanedQueues = next;
	}

	/** Registra le modifiche fatte qui alla coda di un progetto remoto e prova a consegnarle. */
	private async flushRemoteQueue(key: string): Promise<void> {
		const queue = this.remoteQueues.get(key);
		if (!queue) return;
		for (const task of this.tasks) {
			if (task.projectPath !== key) continue;
			if (queue.known.get(task.id) !== JSON.stringify(task)) queue.edits.add(task.id);
		}
		queue.dirty = true;
		// Una modifica locale deve partire anche se riporta la coda a un
		// contenuto gia' consegnato in passato (l'host nel frattempo ha altro).
		queue.lastSent = null;
		this.refreshAwaitingDelivery();
		this.saveGlobal();
		await this.deliverRemoteQueue(key);
	}

	/**
	 * Manda la coda all'host se è in linea. Una consegna alla volta per
	 * progetto: una modifica arrivata durante l'invio ne chiede un'altra.
	 * Le modifiche restano «in attesa» finché il riepilogo dell'host non le
	 * mostra: l'invio riuscito non basta a dire che sono arrivate.
	 */
	private async deliverRemoteQueue(key: string): Promise<void> {
		const queue = this.remoteQueues.get(key);
		const bridge = this.remoteBridge;
		// Spenta: le modifiche restano salvate e partono al primo riepilogo
		// dell'host, che `applyHostQueues` fa arrivare (R-MI-15).
		if (!queue || !bridge?.online(queue.machine)) return;
		// L'host pubblica solo i progetti aperti nella sua barra: se ha chiuso
		// questo, ogni tentativo verrebbe rifiutato (`path_outside_roots`) e
		// l'avviso si ripeterebbe (S3-06). La coda
		// smette di provare e lo dice; il task non si perde e non parte.
		const snapshot = linkStore.hosts[queue.machine];
		const host = snapshot
			? { projectIds: new Set(snapshot.projects.map((project) => project.id)), reduced: snapshot.reduced === true }
			: null;
		// `hostProjectId` e' l'id del progetto sull'host, che la tessera locale
		// conserva: la coda conosce il percorso, non l'id.
		const local = projectStore.projects.find(
			(project) => project.canonicalProjectPath && projectKey(project.canonicalProjectPath) === key
		);
		if (queueIsOrphaned(host, local?.hostProjectId ?? null)) {
			this.setQueueOrphaned(key, queue, true);
			return;
		}
		// L'host la ripubblica: i tentativi riprendono, anche senza attese armate.
		// Quello che aveva ricevuto prima della chiusura non vale piu' come
		// consegnato: si rimanda anche se il contenuto e' lo stesso.
		if (queue.orphaned) queue.lastSent = null;
		this.setQueueOrphaned(key, queue, false);
		if (queue.sending) {
			await queue.sending.catch(() => {});
			if (!queue.dirty) return;
		}
		queue.dirty = false;
		const run = (async () => {
			const current = this.tasks.filter((task) => task.projectPath === key);
			// Consegna in ritardo (F12): un orario già passato non parte da solo.
			const held = holdOverdueSchedules(current, queue.edits, Date.now());
			if (held.some((task, index) => task !== current[index])) {
				// `missed` viaggia con la programmazione (S11-Q1/Q3): la marca ha
				// un istante piu' recente dell'orario, o l'host la scarterebbe e
				// il task ripartirebbe da solo appena consegnato. Si timbrano
				// solo i task che `holdOverdueSchedules` ha davvero cambiato:
				// timbrare anche quelli gia' fermi per scelta dell'host faceva
				// vincere questa copia vecchia sulla sua decisione (F11-Q1).
				const at = logicalClock.now();
				held.forEach((task, index) => {
					if (task === current[index] || !task.schedule?.missed) return;
					stampTaskFields(task, ['schedule'], at);
				});
				const byId = new Map(held.map((task) => [task.id, task]));
				this.tasks = this.tasks.map((task) => task.projectPath === key ? byId.get(task.id) ?? task : task);
			}
			// Il `local` di questa coda specchiata vale l'host che la possiede: e'
			// lui il proprietario delle voci, non chi guarda (S11-Q2).
			const payload = JSON.stringify({
				tasks: $state.snapshot(held),
				removed: this.removedFor(key),
				writer: queue.machine
			});
			// Identico all'ultima consegna riuscita: il riepilogo dell'host non
			// ha novita' da ricevere, e le modifiche restano in attesa finche'
			// lui non le pubblica.
			if (payload === queue.lastSent) return;
			try {
				await bridge.send(queue.machine, queue.hostPath, payload);
				queue.attempts = 0;
				queue.lastSent = payload;
			} catch (error) {
				queue.dirty = true;
				// Riparte al prossimo giro anche con lo stesso contenuto: un
				// tentativo fallito non e' una consegna.
				queue.lastSent = null;
				console.warn(`Coda non consegnata a ${queue.machine}:`, error);
				// D7: senza un nuovo tentativo la modifica resterebbe «in attesa
				// di conferma» per sempre, anche con l'host di nuovo raggiungibile.
				this.scheduleRemoteRetry(key, queue);
			}
		})();
		queue.sending = run;
		// `sending` va azzerato anche se `run` rigetta: altrimenti la promise
		// rifiutata resterebbe appesa e le consegne successive per la stessa
		// chiave aspetterebbero per sempre (R-MI-15, D7).
		try {
			await run;
		} finally {
			queue.sending = null;
		}
		this.saveGlobal();
	}

	/**
	 * Riprova una consegna fallita (D7) con attese crescenti, finché l'host è
	 * in linea. A host spento non si arma nulla: al ritorno in linea
	 * `resumeRemoteQueues` riprova subito, senza aspettare il timer.
	 */
	private scheduleRemoteRetry(key: string, queue: { machine: string; attempts: number; retry: number | null; orphaned: boolean }): void {
		// L'host ha chiuso il progetto: nessun nuovo tentativo da armare. Al
		// ritorno della pubblicazione (`applyHostQueues`) la consegna riparte.
		if (queue.orphaned) return;
		if (queue.retry !== null || !this.remoteBridge?.online(queue.machine)) return;
		const delay = deliveryRetryDelay(queue.attempts);
		queue.attempts += 1;
		queue.retry = window.setTimeout(() => {
			queue.retry = null;
			void this.deliverRemoteQueue(key);
		}, delay);
	}

	/**
	 * Una macchina e' tornata in linea (D7, R-MI-15): le code che aspettavano
	 * la sua risposta ripartono subito, senza aspettare il prossimo giro.
	 */
	resumeRemoteQueues(machine?: string): void {
		for (const [key, queue] of this.remoteQueues) {
			if (machine && queue.machine !== machine) continue;
			if (queue.retry !== null) {
				window.clearTimeout(queue.retry);
				queue.retry = null;
			}
			queue.attempts = 0;
			if (queue.dirty || queue.edits.size > 0) void this.deliverRemoteQueue(key);
		}
	}

	private refreshAwaitingDelivery(): void {
		const next: Record<string, string> = {};
		for (const queue of this.remoteQueues.values()) {
			for (const id of queue.edits) next[id] = queue.machine;
		}
		const current = this.awaitingDelivery;
		const same = Object.keys(next).length === Object.keys(current).length &&
			Object.entries(next).every(([id, machine]) => current[id] === machine);
		if (!same) this.awaitingDelivery = next;
	}

	private async readProject(projectPath: string, key: string): Promise<void> {
		const content = await invoke<string>('project_tasks_read', { projectPath });
		if (content && content.trim()) {
			// Un `local` salvato prima di RV-F3 valeva «la macchina che ha scritto
			// la coda»: qui quella macchina e' questa, anche quando il collegamento
			// non ha ancora un id (`local` resta se stesso, non diventa altro).
			const parsed = parseProjectTaskFile(content, key);
			const fromDisk = migrateQueueMachine(parsed.tasks, this.ownMachineId());
			for (const task of fromDisk) {
				for (const at of taskFieldInstants(task)) logicalClock.observe(at);
			}
			this.absorbReceipts(key, projectPath, parsed.receipts);
			this.lastWritten.set(key, this.fileContent(key, fromDisk));
			this.applyRelinkFreezeTo(key, fromDisk);
			this.tasks = this.mergeProjectTasks(key, fromDisk);
		} else {
			// File assente o vuoto: la memoria e' l'unica copia della coda.
			const inMemory = this.tasks.filter((task) => task.projectPath === key);
			if (inMemory.length > 0) {
				const toWrite = this.fileContent(key, inMemory);
				await invoke('project_tasks_write', { projectPath, content: toWrite });
				this.lastWritten.set(key, toWrite);
			}
		}
		await invoke('project_tasks_watch', { projectPath });
		this.watched.set(key, projectPath);
	}

	/**
	 * Smette di seguire le code dei progetti che non sono piu' aperti (S8-16).
	 *
	 * `readProject` avvia un watcher del file per ogni progetto letto; senza
	 * questo, chiudendo la tessera il watcher restava vivo per tutta la
	 * sessione (uno per progetto aperto in passato). Lo stato idratato viene
	 * dimenticato con il watcher: riaprendo il progetto la coda si rilegge da
	 * disco e il watcher riparte, come al primo avvio.
	 *
	 * La chiusura annuncia solo l'id del progetto, che a quel punto e' gia'
	 * uscito dall'elenco: si confrontano i percorsi osservati con quelli
	 * ancora aperti invece di rincorrere l'id.
	 */
	async syncWatchedProjects(openPaths: readonly string[]): Promise<void> {
		if (!this.isTauri) return;
		const open = new Set(openPaths.map((path) => projectKey(path)));
		const closed = [...this.watched].filter(([key]) => !open.has(key));
		await Promise.all(closed.map(([key, path]) => this.forgetProject(key, path)));
	}

	private async forgetProject(key: string, projectPath: string): Promise<void> {
		this.watched.delete(key);
		this.hydration.forget(key);
		this.lastWritten.delete(key);
		try {
			await invoke('project_tasks_unwatch', { projectPath });
		} catch (error) {
			// Watcher gia' fermo: la disiscrizione resta idempotente.
			console.warn('Watcher della coda non fermato:', projectPath, error);
		}
	}

	/**
	 * Il file e' la fonte, ma un task creato mentre la lettura era in volo non
	 * puo' sparire solo perche' il disco ha risposto dopo: resta in coda.
	 */
	private mergeProjectTasks(key: string, fromDisk: StudioTask[]): StudioTask[] {
		const stored = new Set(fromDisk.map((task) => task.id));
		const unsaved = this.tasks.filter((task) => task.projectPath === key && !stored.has(task.id));
		const merged = fromDisk.concat(unsaved);
		merged.forEach((task, index) => task.position = index);
		return this.tasks.filter((task) => task.projectPath !== key).concat(merged);
	}

	/**
	 * Coda arrivata da un'altra macchina (F19). Si fonde **per task**: vincere
	 * l'ultima modifica e adottare le creazioni altrui. Scrivere il file
	 * dell'altra macchina cancellerebbe i task creati qui nel frattempo.
	 *
	 * Non riscrive se nulla è cambiato: l'eco fra due istanze ferme
	 * rimbalzerebbe all'infinito.
	 */
	async adoptRemoteQueue(
		projectPath: string,
		remote: readonly StudioTask[],
		remoteRemoved: RemovedTasks = {},
		writerId?: string | null
	): Promise<void> {
		if (!projectPath) return;
		if (remote.length === 0 && Object.keys(remoteRemoved).length === 0) return;
		await this.loadProject(projectPath);
		const key = projectKey(projectPath);
		// Un `local` nella coda arrivata vale la macchina che l'ha scritta
		// (S11-Q2): se il payload non la dichiara, l'assegnazione non si puo'
		// attribuire e si scarta invece di attribuirla a chi riceve.
		const incoming = migrateQueueMachine(
			remote.map((task) => ({ ...task, projectPath: key })),
			writerId ?? undefined
		);
		for (const task of incoming) {
			for (const at of taskFieldInstants(task)) logicalClock.observe(at);
		}
		for (const at of Object.values(remoteRemoved)) logicalClock.observe(at);
		const knownRemoved = this.removed[key] ?? {};
		const removed = mergeRemoved(knownRemoved, remoteRemoved);
		if (Object.keys(removed).length !== Object.keys(knownRemoved).length ||
			Object.entries(removed).some(([id, at]) => knownRemoved[id] !== at)) {
			this.removed[key] = removed;
			this.saveGlobal();
		}
		const local = this.tasksFor(projectPath);
		const outcome = mergeQueues(local, incoming, removed, STUDIO_TASK_FIELD_SPEC);
		if (!outcome.changed) return;
		const resequenced = resequence(outcome.tasks) as StudioTask[];
		const others = this.tasks.filter((task) => task.projectPath !== key);
		this.tasks = [...others, ...resequenced];
		this.saveProject(projectPath);
	}

	/** Rimozioni note per la coda di un progetto, da mandare con la coda. */
	removedFor(projectPath: string): RemovedTasks {
		const merged: RemovedTasks = {};
		for (const key of this.queueKeysFor(projectKey(projectPath))) {
			for (const [id, at] of Object.entries(this.removed[key] ?? {})) {
				if (!(id in merged) || at > merged[id]) merged[id] = at;
			}
		}
		return merged;
	}

	/**
	 * Chiavi della coda locale per un progetto: la sua e quelle ricollegate
	 * (R-MI-100), seguendo la catena A -> B -> C senza cicli.
	 */
	private queueKeysFor(key: string): string[] {
		const out = [key];
		const seen = new Set(out);
		for (let index = 0; index < out.length; index++) {
			for (const alias of this.queueAliases[out[index]] ?? []) {
				if (!alias || seen.has(alias)) continue;
				seen.add(alias);
				out.push(alias);
			}
		}
		return out;
	}

	/**
	 * Collega la coda locale del nuovo percorso a quella del percorso
	 * precedente (R-MI-100): origini, ricevute e rimozioni si leggono da
	 * entrambe senza spostare ne' cancellare nulla.
	 */
	relinkQueueAlias(projectPath: string, oldPath: string): void {
		const key = projectKey(projectPath);
		const oldKey = projectKey(oldPath);
		if (!key || !oldKey || key === oldKey) return;
		const current = this.queueAliases[key] ?? [];
		if (current.includes(oldKey)) return;
		this.queueAliases = { ...this.queueAliases, [key]: [...current, oldKey] };
		this.saveGlobal();
	}

	/** Toglie il legame della coda; i task e le origini restano dove sono. */
	removeQueueAlias(projectPath: string, oldPath: string): void {
		const key = projectKey(projectPath);
		const oldKey = projectKey(oldPath);
		const current = this.queueAliases[key];
		if (!current) return;
		const remaining = current.filter((candidate) => candidate !== oldKey);
		const next = { ...this.queueAliases };
		if (remaining.length > 0) next[key] = remaining;
		else delete next[key];
		this.queueAliases = next;
		this.saveGlobal();
	}

	/**
	 * Ferma i task recuperati dopo un ricollegamento (R-MI-100) senza scrivere
	 * nel repository: i task non programmati diventano manuali, quelli
	 * programmati vengono marcati scaduti. La riattivazione esplicita resta il
	 * normale «Avvia» del task. Restituisce gli id fermati.
	 */
	freezeRecoveredTasks(projectPath: string, taskIds?: readonly string[]): string[] {
		const key = projectKey(projectPath);
		const wanted = taskIds ? new Set(taskIds) : null;
		const records: RelinkFreezeRecord[] = [];
		const frozenIds: string[] = [];
		for (const task of this.tasks) {
			if (task.projectPath !== key || task.status !== 'queued') continue;
			if (wanted && !wanted.has(task.id)) continue;
			const record: RelinkFreezeRecord = { taskId: task.id };
			if (task.schedule) {
				// I programmati passano dal banner «Avvia ora / Lasciali in coda»:
				// non si aggiunge `manualStartOnly`, altrimenti «Avvia ora» non
				// ripartirebbe davvero (R-MI-100).
				if (!task.schedule.missed) {
					task.schedule.missed = true;
					record.markedMissed = true;
				}
			} else if (task.manualStartOnly !== true) {
				task.manualStartOnly = true;
				record.addedManual = true;
			}
			if (record.addedManual || record.markedMissed) {
				records.push(record);
				frozenIds.push(task.id);
			}
		}
		if (records.length > 0) {
			this.relinkFrozen = { ...this.relinkFrozen, [key]: records };
			this.saveGlobal();
		}
		return frozenIds;
	}

	/**
	 * Toglie il fermo del ricollegamento per i soli task indicati, aggiornando
	 * il registro persistente. Con `clearFlags` restituisce il task allo stato
	 * precedente al ricollegamento (R-MI-100).
	 */
	private dropRelinkFreezeRecords(key: string, ids: readonly string[], clearFlags: boolean): void {
		const records = this.relinkFrozen[key];
		if (!records?.length) return;
		const wanted = new Set(ids);
		let removed = false;
		const remaining = records.filter((record) => {
			if (!wanted.has(record.taskId)) return true;
			removed = true;
			if (!clearFlags) return false;
			const task = this.tasks.find(
				(candidate) => candidate.projectPath === key && candidate.id === record.taskId
			);
			if (!task || task.status !== 'queued') return false;
			if (record.addedManual && task.manualStartOnly === true) delete task.manualStartOnly;
			if (record.markedMissed && task.schedule?.missed === true) {
				const { missed: _missed, ...rest } = task.schedule;
				task.schedule = rest;
			}
			return false;
		});
		if (!removed) return;
		const next = { ...this.relinkFrozen };
		if (remaining.length > 0) next[key] = remaining;
		else delete next[key];
		this.relinkFrozen = next;
		this.saveGlobal();
	}

	/**
	 * Annulla il fermo dei task recuperati (R-MI-100) sul progetto indicato,
	 * ripristinando i soli flag aggiunti dal ricollegamento. La rimozione
	 * arriva anche su disco, cosi' una rilettura non rimette i flag.
	 */
	async clearRelinkFreeze(projectPath: string): Promise<void> {
		const key = projectKey(projectPath);
		const records = this.relinkFrozen[key];
		if (!records) return;
		this.dropRelinkFreezeRecords(key, records.map((record) => record.taskId), true);
		if (this.isTauri && this.hydration.isHydrated(key)) {
			await this.saveProjectImmediate(projectPath, true);
		}
	}

	/** Applica i fermi gia' noti ai task letti dal disco, in sola memoria. */
	private applyRelinkFreezeTo(key: string, tasks: readonly StudioTask[]): void {
		const records = this.relinkFrozen[key];
		if (!records?.length) return;
		const byId = new Map(records.map((record) => [record.taskId, record]));
		for (const task of tasks) {
			const record = byId.get(task.id);
			if (!record || task.status !== 'queued') continue;
			if (record.markedMissed && task.schedule && !task.schedule.missed) task.schedule.missed = true;
			if (record.addedManual && task.manualStartOnly !== true) task.manualStartOnly = true;
		}
	}

	/**
	 * Rimanda la coda alle altre copie anche senza modifiche locali: dopo una
	 * lettura dall'altra macchina, i task e le rimozioni che lei non conosce
	 * altrimenti non le arriverebbero finche' qui non si scrive di nuovo.
	 */
	republish(projectPath: string): void {
		if (!projectPath || !this.hydration.isHydrated(projectKey(projectPath))) return;
		this.replication?.publish(projectPath, this.tasksFor(projectPath), this.removedFor(projectPath));
	}

	/** Registra la rimozione di task dalla coda: vedi `removed`. */
	private noteRemoved(projectPath: string, ids: readonly string[]): void {
		const key = projectKey(projectPath);
		const at = logicalClock.now();
		if (ids.length > 0) {
			const next = pruneRemoved({ ...(this.removed[key] ?? {}) }, at);
			for (const id of ids) next[id] = at;
			this.removed[key] = next;
		}
		this.pruneDeliveries(at);
		this.saveGlobal();
	}

	/** Le consegne scadono come le rimozioni: l'elenco non cresce senza fine. */
	private pruneDeliveries(now: number): void {
		const cutoff = now - DELIVERY_RETENTION_MS;
		for (const [deliveryKey, entry] of this.deliveries) {
			if (entry.at < cutoff) this.deliveries.delete(deliveryKey);
		}
		for (const [project, receipts] of this.receipts) {
			const next: TaskDeliveryReceipts = {};
			for (const [deliveryId, entry] of Object.entries(receipts)) {
				if (entry.at >= cutoff) next[deliveryId] = entry;
			}
			this.receipts.set(project, next);
		}
	}

	/**
	 * Una modifica dell'utente da replicare (S11-Q3): muove solo i gruppi toccati,
	 * cosi' una modifica al testo non cancella una programmazione cambiata
	 * altrove nello stesso periodo offline.
	 */
	private touch(tasks: readonly StudioTask[], groups: readonly TaskFieldGroup[] = ['content']): void {
		const at = logicalClock.now();
		for (const task of tasks) stampTaskFields(task, groups, at);
	}

	/** Rilettura forzata: il file e' cambiato da fuori (TUI, tool, altro omp). */
	async reloadProject(projectPath: string) {
		if (!projectPath || !this.isTauri) return;
		const key = projectKey(projectPath);
		this.hydration.forget(key);
		let gone: string[] = [];
		let changed = false;
		await this.hydration.ensure(key, async () => {
			const content = await invoke<string>('project_tasks_read', { projectPath });
			const parsed = parseProjectTaskFile(content ?? '', key);
			const fromDisk = parsed.tasks;
			for (const task of fromDisk) {
				for (const at of taskFieldInstants(task)) logicalClock.observe(at);
			}
			// Le ricevute del disco si uniscono a quelle in memoria: uno scrittore
			// vecchio puo' averle perse, non puo' averne inventate di nuove.
			this.absorbReceipts(key, projectPath, parsed.receipts);
			// Un task tolto dal file da fuori (tool di omp, TUI, Companion) e'
			// una rimozione come le altre: senza il segno le altre copie lo
			// rimetterebbero in coda. Conta solo cio' che era sul disco: un task
			// in memoria non ancora scritto non e' stato cancellato da nessuno.
			const previous = this.lastWritten.get(key);
			const previousTasks = previous ? parseProjectTasksFile(previous, key) : [];
			const wasOnDisk = previousTasks.map((task) => task.id);
			const onDisk = new Set(fromDisk.map((task) => task.id));
			gone = wasOnDisk.filter((id) => !onDisk.has(id));
			const written = this.fileContent(key, fromDisk);
			changed = previous !== written;
			this.lastWritten.set(key, written);
			this.tasks = mergeReloadedTasks(this.tasks, key, fromDisk, {
				previousDisk: previous !== undefined ? previousTasks : undefined,
				removed: this.removed[key] ?? {},
				spec: STUDIO_TASK_FIELD_SPEC
			});
			this.applyRelinkFreezeTo(key, this.tasks.filter((task) => task.projectPath === key));
			if (gone.length > 0) this.noteRemoved(projectPath, gone);
		});
		// Replica (F19): anche un task aggiunto o modificato da fuori (tool di
		// omp, TUI) va alle altre copie. Prima partivano solo le rimozioni, e un
		// task messo in coda da un agente restava su questa macchina finche'
		// l'altra copia non si ricollegava.
		if (changed) this.republish(projectPath);
	}

	private saveGlobal = debounce(async () => {
		if (!this.initialized || !this.store) return;
		const state: PersistedTaskState = {
			tasks: [], // I task di progetto risiedono in .omp/tasks.json
			origins: $state.snapshot(this.origins),
			views: $state.snapshot(this.views),
			removed: this.removed,
			deliveries: Object.fromEntries(this.deliveries),
			remoteQueues: Object.fromEntries([...this.remoteQueues].map(([key, queue]) => [key, {
				machine: queue.machine,
				hostPath: queue.hostPath,
				tasks: $state.snapshot(this.tasks.filter((task) => task.projectPath === key)),
				edits: [...queue.edits],
				dirty: queue.dirty
			}])),
			queueAliases: $state.snapshot(this.queueAliases),
			relinkFrozen: this.relinkFrozen
		};
		await this.store.set('taskState', state);
		await this.store.save();
	}, 250);

	/**
	 * Scrive subito le tombe e lo stato globale in attesa.
	 *
	 * Senza questo, uscendo entro i 250 ms del debounce la tomba `removed`
	 * poteva non essere su disco e l'altra macchina rimetteva in coda un task
	 * appena cancellato (R-MI-15, F19). La chiama `persistWorkBeforeQuit`.
	 */
	async flushGlobal(): Promise<void> {
		await this.saveGlobal.flush();
	}

	/** Chiave dello specchio globale: progetto e identita' della consegna. */
	private deliveryKey(key: string, deliveryId: string): string {
		return `${key}::${deliveryId}`;
	}

	/**
	 * Esegue `job` una consegna alla volta per progetto, nell'ordine di arrivo
	 * (S11-Q1). Dentro la sezione critica `performDelivery` rilegge coda e
	 * ricevute: il calcolo non puo' piu' basarsi su uno stato che l'altra
	 * consegna sta per sostituire.
	 */
	private withDeliveryLock<T>(key: string, job: () => Promise<T>): Promise<T> {
		const previous = this.deliveryChains.get(key) ?? Promise.resolve();
		const run = previous.catch(() => {}).then(job);
		// La coda non si spegne su un errore: il prossimo lavoro deve comunque
		// partire dopo questo, non restare appeso a una promessa rifiutata.
		const tail = run.then(
			() => {},
			() => {}
		);
		this.deliveryChains.set(key, tail);
		void tail.then(() => {
			if (this.deliveryChains.get(key) === tail) this.deliveryChains.delete(key);
		});
		return run;
	}

	private receiptFor(key: string, deliveryId: string): { taskId: string; at: number } | undefined {
		for (const candidate of this.queueKeysFor(key)) {
			const receipt = this.receipts.get(candidate)?.[deliveryId];
			if (receipt) return receipt;
			const mirrored = this.deliveries.get(this.deliveryKey(candidate, deliveryId));
			if (mirrored) return mirrored;
		}
		return undefined;
	}

	/**
	 * Consegna idempotente di un lavoro rinviato (R-MI-15, R-REM-22).
	 *
	 * Un nuovo tentativo con la stessa `deliveryId` non crea una seconda voce:
	 * né mentre la prima scrittura e' in corso, né dopo che il task e' uscito
	 * dalla coda (avviato o cancellato). Task e ricevuta si scrivono nello
	 * stesso file con lo stesso rename atomico, e si risponde «consegnato» solo
	 * dopo che la scrittura e' riuscita: un task mai scritto non risulta
	 * consegnato. Un orario gia' passato viene marcato `missed` **prima** che
	 * lo scheduler veda il task (S11-Q1).
	 */
	async deliverQueuedTask(input: {
		projectPath: string;
		deliveryId: string;
		prompt: string;
		images?: ImageContent[];
		options?: StudioTaskOptions;
		schedule?: TaskSchedule;
		machineId?: string;
		/** Ramo richiesto (CMP-020/022): si applica solo alla partenza. */
		branch?: string;
		/** Resta in coda fino ad Avvia: l'auto-avvio non lo prende (R-AGA-10). */
		manualStartOnly?: boolean;
	}): Promise<{ taskId: string; created: boolean }> {
		const key = projectKey(input.projectPath);
		const deliveryId = input.deliveryId?.trim();
		if (!key || !deliveryId) throw new Error('Consegna senza progetto o identita');
		const lockKey = this.deliveryKey(key, deliveryId);
		const known = this.receiptFor(key, deliveryId);
		if (known) return { taskId: known.taskId, created: false };
		const running = this.deliveryLocks.get(lockKey);
		if (running) {
			try {
				await running;
			} catch {
				// Il primo tentativo e' fallito: si riprova qui sotto.
			}
			const after = this.receiptFor(key, deliveryId);
			if (after) return { taskId: after.taskId, created: false };
		}
		const job = this.withDeliveryLock(key, () => this.performDelivery(input, key, deliveryId));
		this.deliveryLocks.set(lockKey, job);
		try {
			return await job;
		} finally {
			this.deliveryLocks.delete(lockKey);
		}
	}

	/**
	 * Consegne la cui identita' comincia con `prefix`, da ricevute di progetto
	 * e specchio globale: l'accesso agenti ritrova cosi' i lavori di un client
	 * senza un registro parallelo (R-AGA-11).
	 */
	deliveriesWithPrefix(prefix: string): Array<{ projectKey: string; deliveryId: string; taskId: string; at: number }> {
		const found = new Map<string, { projectKey: string; deliveryId: string; taskId: string; at: number }>();
		for (const [key, receipts] of this.receipts) {
			for (const [deliveryId, entry] of Object.entries(receipts)) {
				if (deliveryId.startsWith(prefix)) {
					found.set(this.deliveryKey(key, deliveryId), { projectKey: key, deliveryId, taskId: entry.taskId, at: entry.at });
				}
			}
		}
		for (const [compound, entry] of this.deliveries) {
			const split = compound.indexOf('::');
			if (split < 0 || found.has(compound)) continue;
			const deliveryId = compound.slice(split + 2);
			if (!deliveryId.startsWith(prefix)) continue;
			found.set(compound, { projectKey: compound.slice(0, split), deliveryId, taskId: entry.taskId, at: entry.at });
		}
		return [...found.values()].sort((a, b) => a.at - b.at);
	}

	/** Ricevuta di una consegna, se la coda la ricorda ancora. */
	deliveryReceipt(projectPath: string, deliveryId: string): { taskId: string; at: number } | undefined {
		return this.receiptFor(projectKey(projectPath), deliveryId);
	}

	/** Lancio di un task, se e' gia' arrivato alla sua sessione. */
	originForTask(projectPath: string, taskId: string): TaskSessionOrigin | undefined {
		return this.originsFor(projectPath).find((origin) => origin.taskId === taskId);
	}

	/** Chiave con cui la coda indicizza un progetto (stessa normalizzazione). */
	keyFor(projectPath: string): string {
		return projectKey(projectPath);
	}

	private async performDelivery(
		input: {
			projectPath: string;
			deliveryId: string;
			prompt: string;
			images?: ImageContent[];
			options?: StudioTaskOptions;
			schedule?: TaskSchedule;
			machineId?: string;
			branch?: string;
			manualStartOnly?: boolean;
		},
		key: string,
		deliveryId: string
	): Promise<{ taskId: string; created: boolean }> {
		if (!this.isTauri) throw new Error('La consegna richiede lo store desktop');
		if (this.isRemoteKey(key)) {
			// La coda vera sta sull'host: consegnare qui creerebbe un task che
			// non appartiene a questa macchina.
			throw new Error('La coda del progetto vive su un altra macchina');
		}
		const loaded = await this.loadProject(input.projectPath);
		if (!loaded) throw new Error(`Coda non letta da disco: ${input.projectPath}`);
		const receipt = this.receiptFor(key, deliveryId);
		if (receipt) return { taskId: receipt.taskId, created: false };

		const taskId = deliveryTaskId(deliveryId);
		const onDisk = this.lastWritten.get(key)
			? parseProjectTasksFile(this.lastWritten.get(key)!, key).map((task) => task.id)
			: [];
		const existed = this.tasks.some((task) => task.projectPath === key && task.id === taskId);
		const at = logicalClock.now();
		const current = this.tasksFor(input.projectPath);
		let task: StudioTask;
		if (existed) {
			task = current.find((candidate) => candidate.id === taskId)!;
		} else {
			task = {
				id: taskId,
				projectPath: key,
				prompt: input.prompt,
				images: input.images ? [...input.images] : [],
				options: input.options ? { ...input.options } : undefined,
				position: current.length,
				createdAt: at,
				updatedAt: at,
				status: 'queued',
				deliveryId
			};
			const machineId = this.absoluteMachine(input.machineId);
			if (machineId) task.machineId = machineId;
			if (typeof input.branch === 'string' && input.branch.trim()) task.branch = input.branch.trim();
			if (input.manualStartOnly) task.manualStartOnly = true;
			const schedule = this.deliverySchedule(input.schedule, Date.now());
			if (schedule) task.schedule = schedule;
			initializeTaskFields(task, at);
		}
		const tasks = current.filter((candidate) => candidate.id !== taskId).concat(task);
		const receipts: TaskDeliveryReceipts = {
			...(this.receipts.get(key) ?? {}),
			[deliveryId]: { taskId, at }
		};
		const content = this.fileContent(key, tasks, receipts);
		// Unico punto in cui la consegna diventa visibile: il file prima, poi la
		// memoria. Se la scrittura fallisce il chiamante vede l'errore e ritenta.
		await invoke('project_tasks_write', { projectPath: input.projectPath, content });
		this.receipts.set(key, receipts);
		this.lastWritten.set(key, content);
		this.tasks = [...this.tasks.filter((candidate) => candidate.projectPath !== key), ...tasks];
		this.deliveries.set(this.deliveryKey(key, deliveryId), {
			projectPath: input.projectPath,
			taskId,
			at
		});
		this.saveGlobal();
		await emit('project-tasks-changed', { projectPath: input.projectPath, source: windowLabel });
		void this.replication?.publish(
			input.projectPath,
			this.tasksFor(input.projectPath),
			this.removedFor(input.projectPath)
		);
		return { taskId, created: !existed || !onDisk.includes(taskId) };
	}

	/** Un orario gia' passato si salva gia' fermo: lo scheduler non lo vede mai armato. */
	private deliverySchedule(schedule: TaskSchedule | undefined, now: number): TaskSchedule | undefined {
		if (!schedule) return undefined;
		const copy: TaskSchedule = { ...schedule };
		if (overdueAtDelivery(copy, now)) copy.missed = true;
		return copy;
	}

	/** L'editor puo' chiudersi solo dopo la scrittura; i salvataggi differiti
	 * continuano invece a registrare l'errore senza rigettare la promessa. */
	async saveProjectImmediate(projectPath: string, force = false): Promise<boolean> {
		if (!projectPath) return false;
		const key = projectKey(projectPath);
		const pending = this.pendingProjectSaves.get(key);
		if (pending) {
			clearTimeout(pending);
			this.pendingProjectSaves.delete(key);
		}
		// Coda di un progetto di un'altra macchina: niente file qui, le
		// modifiche vanno all'host (o aspettano che torni, R-MI-15).
		if (this.isRemoteKey(key)) {
			if (!this.remoteQueues.has(key)) return false;
			await this.flushRemoteQueue(key);
			return true;
		}
		if (!this.isTauri) return true;
		// Non lasciare che una scrittura differita piu' lenta finisca dopo
		// quella esplicita, rimettendo su disco il testo precedente.
		return this.withDeliveryLock(key, () => this.writeProjectQueue(projectPath, key, force));
	}

	private async writeProjectQueue(projectPath: string, key: string, force: boolean): Promise<boolean> {
		// Mai scrivere una coda che non e' stata letta: si sovrascriverebbe il
		// file con lo stato vuoto della memoria. Era questa la perdita delle
		// code alla chiusura di Studio.
		if (!(await this.loadProject(projectPath))) {
			console.error(`Coda non letta da disco: salvataggio annullato per ${projectPath}`);
			return false;
		}
		try {
			const content = this.fileContent(key, this.tasksFor(projectPath));
			if (!force && this.lastWritten.get(key) === content) return true;
			await invoke('project_tasks_write', { projectPath, content });
			this.lastWritten.set(key, content);
			// Il watcher Rust riconosce e scarta l'eco delle scritture Studio
			// dal contenuto. L'annuncio esplicito serve comunque all'altra
			// webview, che altrimenti aspetterebbe una modifica esterna.
			await emit('project-tasks-changed', { projectPath, source: windowLabel });
			// Replica (F19): la coda appena scritta è la verità di questa
			// macchina; le altre la ricevono e la fondono per task.
			void this.replication?.publish(projectPath, this.tasksFor(projectPath), this.removedFor(projectPath));
		} catch (err) {
			console.error(msg.ui_ts_tasks_errore_salvataggio_immediato_task_per_value1_8f04({ value1: projectPath }), err);
			return false;
		}
		return true;
	}

	private saveProject(projectPath: string) {
		if (!projectPath) return;
		const key = projectKey(projectPath);
		clearTimeout(this.pendingProjectSaves.get(key));

		const timer = setTimeout(async () => {
			this.pendingProjectSaves.delete(key);
			await this.saveProjectImmediate(projectPath);
		}, 150);

		this.pendingProjectSaves.set(key, timer);
	}

	/**
	 * Costruisce un task nuovo con i default del progetto, senza inserirlo in
	 * coda ne' scriverlo su disco (CMP-017). Chi lo prepara dal composer puo'
	 * modificarlo e poi chiamare `enqueuePreparedTask` solo quando sceglie
	 * davvero di salvarlo o avviarlo. Nessun effetto Git (CMP-020/022).
	 */
	prepareTask(projectPath: string): StudioTask {
		const key = projectKey(projectPath);
		const now = logicalClock.now();
		// I default del progetto sovrascrivono quelli globali, non li sostituiscono:
		// un progetto puo' scegliere solo il ruolo e lasciare il resto ai default.
		const project = projectStore.projects.find(
			(p) => p.canonicalProjectPath && projectKey(p.canonicalProjectPath) === key
		);
		const defaults: TaskDefaults = { ...settingsStore.taskDefaults, ...(project?.taskDefaults ?? {}) };
		const catalog = settingsStore.taskDirectives;
		const selectedIds = new Set(defaults.selectedDirectiveIds ?? []);
		const directives: TaskDirectiveSnapshot[] = catalog
			.filter((d) => !d.hidden && selectedIds.has(d.id))
			.map(createDirectiveSnapshot);

		const options: StudioTaskOptions = {
			role: defaults.role,
			thinkingLevel: defaults.thinkingLevel,
			includeEditorContext: defaults.includeEditorContext,
			directives: directives.length > 0 ? directives : undefined
		};
		const task: StudioTask = {
			id: crypto.randomUUID(),
			projectPath: key,
			prompt: '',
			images: [],
			options,
			position: 0,
			createdAt: now,
			updatedAt: now,
			status: 'queued'
		};
		initializeTaskFields(task, now);
		return task;
	}

	/**
	 * Inserisce in coda un task preparato e lo salva. La posizione si assegna
	 * qui, cosi' due task preparati prima di salvare non nascono con lo stesso
	 * numero. Restituisce `void`: l'oggetto resta quello preparato.
	 */
	enqueuePreparedTask(task: StudioTask): void {
		task.projectPath = projectKey(task.projectPath);
		// Il ramo e' l'intenzione registrata con il task (CMP-020/022): si
		// normalizza qui, senza eseguire alcun comando Git.
		const branch = typeof task.branch === 'string' ? task.branch.trim() : '';
		if (branch) task.branch = branch;
		else delete task.branch;
		task.position = this.tasksFor(task.projectPath).length;
		this.tasks.push(task);
		this.saveProject(task.projectPath);
	}

	createTask(projectPath: string): StudioTask {
		const task = this.prepareTask(projectPath);
		this.enqueuePreparedTask(task);
		return task;
	}

	/**
	 * Ricerca per id. Con `projectPath` la corrispondenza e' anche sul percorso
	 * normalizzato: due copie dello stesso task su progetti diversi non si
	 * scambiano le modifiche.
	 */
	private findTask(id: string | null | undefined, projectPath?: string): StudioTask | undefined {
		if (!id) return undefined;
		if (projectPath !== undefined) {
			const key = projectKey(projectPath);
			return this.tasks.find((task) => task.id === id && task.projectPath === key);
		}
		return this.tasks.find((task) => task.id === id);
	}

	taskById(id: string | null | undefined): StudioTask | undefined {
		return this.findTask(id);
	}

	taskInProject(projectPath: string, id: string | null | undefined): StudioTask | undefined {
		return this.findTask(id, projectPath);
	}

	tasksFor(projectPath: string): StudioTask[] {
		const key = projectKey(projectPath);
		// Solo innesco: la lettura resta asincrona e non marca nulla finche'
		// non e' riuscita davvero.
		if (this.initialized && !this.hydration.isHydrated(key)) {
			void this.loadProject(projectPath);
		}
		return this.tasks
			.filter((task) => task.projectPath === key)
			.sort((left, right) => left.position - right.position || left.createdAt - right.createdAt);
	}

	queuedCountFor(projectPath: string): number {
		const key = projectKey(projectPath);
		let count = 0;
		for (const task of this.tasks) {
			if (task.projectPath === key && task.status === 'queued') count++;
		}
		return count;
	}

	/**
	 * Lavoro ancora da consegnare: include i task in spedizione, che non
	 * hanno ancora una sessione e sparirebbero senza traccia se la chiusura
	 * guardasse solo lo stato 'queued'.
	 */
	pendingCountFor(projectPath: string): number {
		const key = projectKey(projectPath);
		let count = 0;
		for (const task of this.tasks) {
			if (task.projectPath !== key) continue;
			if (task.status === 'queued' || task.status === 'dispatching') count++;
		}
		return count;
	}

	/**
	 * Code in attesa raggruppate per progetto: la barra conta i badge di tutte
	 * le tessere con una sola passata sull'elenco invece di filtrare e
	 * riordinare l'intero array per ogni copia (PERF-020).
	 */
	get queuedTasksByProject(): Record<string, StudioTask[]> {
		const byProject: Record<string, StudioTask[]> = {};
		for (const task of this.tasks) {
			if (task.status !== 'queued') continue;
			(byProject[task.projectPath] ??= []).push(task);
		}
		return byProject;
	}

	/** Una sola passata su tutti i task: usato dalla barra per tutti i badge insieme. */
	get queuedCountByProject(): Record<string, number> {
		const counts: Record<string, number> = {};
		for (const task of this.tasks) {
			if (task.status !== 'queued') continue;
			counts[task.projectPath] = (counts[task.projectPath] ?? 0) + 1;
		}
		return counts;
	}

	updateTask(id: string, prompt: string, images?: ImageContent[], options?: StudioTaskOptions, projectPath?: string,
		imageRefs?: StudioTask['imageRefs']) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		const promptChanged = task.prompt !== prompt;
		// L'editor passa sempre immagini e opzioni: senza il confronto ogni
		// tasto timbrerebbe anche i gruppi che l'utente non ha toccato, e la
		// modifica fatta altrove sullo stesso lavoro perderebbe la fusione per
		// campo (S11-Q3).
		const imagesChanged = images !== undefined && !sameFieldValue(task.images ?? [], images);
		const optionsChanged = options !== undefined && !sameFieldValue(task.options, options);
		// Nessuna modifica: nessun istante nuovo. Altrimenti ogni salvataggio a
		// vuoto (l'editor lo fa a ogni input) batterebbe le modifiche altrui.
		if (!promptChanged && !imagesChanged && !optionsChanged) return;
		const groups: TaskFieldGroup[] = [];
		if (promptChanged) {
			// Il titolo descriveva il prompt di prima: meglio l'euristica che
			// un'etichetta sbagliata finche' il modello non risponde di nuovo.
			// Quello scritto a mano non dipende dal testo e resta (AUT-093).
			if (!isManualTitle(task)) {
				task.title = undefined;
				task.titleHash = undefined;
			}
		}
		if (promptChanged || imagesChanged) {
			groups.push('content');
			task.imageRefs = imageRefs;
		}
		task.prompt = prompt;
		if (images !== undefined) {
			task.images = images;
		}
		if (options !== undefined) {
			task.options = options;
		}
		if (optionsChanged) groups.push('options');
		this.touch([task], groups);
		this.saveProject(task.projectPath);
	}
	updatePrompt(id: string, prompt: string, projectPath?: string) {
		this.updateTask(id, prompt, undefined, undefined, projectPath);
	}

	/**
	 * Macchina scelta per il lavoro (F17, F19): `undefined` toglie la scelta e
	 * il task parte dove e' acceso l'auto-avvio. E' una modifica come le altre
	 * — il TaskEditor scrive il campo e salva — quindi muove `updatedAt` e la
	 * replica la porta alle altre copie.
	 */
	setTaskMachine(id: string, machineId: string | null, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		// L'id assoluto del collegamento, non `local` (S11-Q2): la prima replica
		// non deve portare un id che sull'altra macchina vale «io».
		const next = this.absoluteMachine(machineId);
		if (task.machineId === next) return;
		if (next) task.machineId = next;
		else delete task.machineId;
		this.touch([task], ['machine']);
		this.saveProject(task.projectPath);
	}

	/**
	 * Ramo richiesto per il task (CMP-020/022): modifica il campo e basta.
	 * Nessun comando Git qui: ramo e worktree nascono solo all'avvio vero.
	 * `null` o stringa vuota tolgono la richiesta e riportano l'instradamento
	 * normale della coda.
	 */
	setTaskBranch(id: string, branch: string | null, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		const next = typeof branch === 'string' && branch.trim() ? branch.trim() : undefined;
		if (task.branch === next) return;
		if (next) task.branch = next;
		else delete task.branch;
		this.touch([task], ['branch']);
		this.saveProject(task.projectPath);
	}

	/**
	 * Registra il titolo generato per la versione del prompt con impronta
	 * `hash`. `updatedAt` resta fermo: il titolo e' un dato derivato e non
	 * deve contare come modifica dell'utente. Fra due copie decide
	 * `takeRemoteTitle` (R-MI-12), non l'istante. Un titolo scritto a mano,
	 * anche arrivato mentre il modello lavorava, non si sostituisce.
	 */
	setTaskTitle(id: string, title: string, hash: string, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task || isManualTitle(task) || (task.title === title && task.titleHash === hash)) return;
		task.title = title;
		task.titleHash = hash;
		this.saveProject(task.projectPath);
	}

	/**
	 * Programma un task o ne toglie la programmazione (`undefined`). Non e'
	 * una modifica del prompt: titolo e `updatedAt` restano dove sono.
	 */
	setSchedule(id: string, schedule: TaskSchedule | undefined, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		// Una nuova programmazione e' una riattivazione esplicita: il fermo
		// del ricollegamento non deve piu' rimarcare il task alla rilettura.
		this.dropRelinkFreezeRecords(projectKey(task.projectPath), [task.id], true);
		if (schedule) task.schedule = { ...schedule };
		else delete task.schedule;
		this.touch([task], ['schedule']);
		this.saveProject(task.projectPath);
	}

	/**
	 * Banner del reset perso: `missed` ferma i task finche' l'utente non
	 * sceglie. «Avvia ora» toglie il segno (partono dal percorso dell'auto-
	 * avvio), «Lasciali in coda» toglie la programmazione.
	 */
	setScheduleMissed(ids: readonly string[], missed: boolean) {
		const paths = new Set<string>();
		const at = logicalClock.now();
		for (const id of ids) {
			const task = this.taskById(id);
			if (!task?.schedule) continue;
			if (missed) task.schedule.missed = true;
			else {
				delete task.schedule.missed;
				task.schedule.setAt = Date.now();
				// «Avvia ora» e' la riattivazione esplicita del task fermato.
				this.dropRelinkFreezeRecords(projectKey(task.projectPath), [task.id], true);
			}
			// Il segno viaggia con la programmazione: la copia che ha ancora
			// l'orario non lo rimette in moto alla riconnessione (S11-Q1/Q3).
			stampTaskFields(task, ['schedule'], at);
			paths.add(task.projectPath);
		}
		for (const path of paths) this.saveProject(path);
	}

	clearSchedules(ids: readonly string[]) {
		const paths = new Set<string>();
		for (const id of ids) {
			const task = this.taskById(id);
			if (!task?.schedule) continue;
			delete task.schedule;
			this.dropRelinkFreezeRecords(projectKey(task.projectPath), [task.id], true);
			this.touch([task], ['schedule']);
			paths.add(task.projectPath);
		}
		for (const path of paths) this.saveProject(path);
	}

	/**
	 * Voce di ripresa di una sessione fermata dal limite di quota: `/retry`
	 * nella stessa sessione, in testa alla coda, al reset. Una sola voce per
	 * sessione: chiederla due volte aggiorna quella che c'e'.
	 */
	createResumeTask(
		projectPath: string,
		resume: TaskResume,
		schedule: TaskSchedule,
		title: string,
		options?: StudioTaskOptions
	): StudioTask {
		const key = projectKey(projectPath);
		const existing = this.tasks.find(
			(task) => task.projectPath === key && task.status === 'queued' && task.resume?.sessionId === resume.sessionId
		);
		if (existing) {
			existing.schedule = { ...schedule };
			existing.resume = { ...resume };
			this.touch([existing], ['schedule']);
			this.saveProject(existing.projectPath);
			return existing;
		}
		const now = logicalClock.now();
		const prompt = '/retry';
		const task: StudioTask = {
			id: crypto.randomUUID(),
			projectPath: key,
			prompt,
			images: [],
			position: -1,
			createdAt: now,
			updatedAt: now,
			status: 'queued',
			// Titolo legato all'impronta di `/retry`: niente richiesta al modello leggero.
			title,
			titleHash: promptHash(prompt),
			// Solo il modello fermato: dice al giudizio del reset quale famiglia guardare.
			options: options ? { ...options } : undefined,
			schedule: { ...schedule },
			resume: { ...resume }
		};
		initializeTaskFields(task, now);
		this.tasks.push(task);
		this.reindex(key);
		this.saveProject(key);
		return task;
	}

	/** Annulla solo i gruppi toccati dall'editor. Un titolo generato nel
	 * frattempo non cambia la versione, un avvio o una modifica esterna si'. */
	canUndoEditorSave(saved: StudioTask): boolean {
		const task = this.taskInProject(saved.projectPath, saved.id);
		if (!task || task.status !== 'queued' || task.updatedAt !== saved.updatedAt) return false;
		const { title: _title, titleHash: _hash, ...current } = task;
		const { title: _savedTitle, titleHash: _savedHash, ...expected } = saved;
		return sameFieldValue(current, expected);
	}

	/**
	 * L'unione prende il posto degli originali (CMP-088): escono dalla coda
	 * nello stesso salvataggio che scrive il task unito, che va al posto del
	 * primo. Un originale cambiato o partito dopo la selezione resta dov'e':
	 * il testo unito non contiene quella modifica.
	 */
	absorbTasks(
		mergedId: string,
		originals: readonly { id: string; prompt: string; images: ImageContent[] }[],
		projectPath: string
	): AbsorbedTasks | null {
		const merged = this.findTask(mergedId, projectPath);
		if (!merged) return null;
		const queue = this.tasksFor(merged.projectPath);
		const absorbed = new Set(originals.flatMap(({ id, prompt, images }) => {
			const task = this.findTask(id, merged.projectPath);
			return task?.status === 'queued' && task.prompt === prompt && sameFieldValue(task.images ?? [], images)
				? [id] : [];
		}));
		if (absorbed.size === 0) return null;
		const result: AbsorbedTasks = {
			tasks: $state.snapshot(queue.filter((task) => absorbed.has(task.id))) as StudioTask[],
			order: queue.map((task) => task.id)
		};
		const next = queue.flatMap((task) => {
			if (task.id === result.tasks[0].id) return [merged];
			return task === merged || absorbed.has(task.id) ? [] : [task];
		});
		const path = merged.projectPath;
		this.tasks = this.tasks.filter((task) => task.projectPath !== path || !absorbed.has(task.id));
		next.forEach((task, index) => (task.position = index));
		this.touch([merged], ['position']);
		this.noteRemoved(path, [...absorbed]);
		this.saveProject(path);
		return result;
	}

	private restoreAbsorbed(projectPath: string, absorbed: AbsorbedTasks): void {
		const at = logicalClock.now();
		for (const original of absorbed.tasks) {
			if (this.findTask(original.id, projectPath)) continue;
			const task = structuredClone(original);
			// Transizione di vita esplicita: e' l'unica che annulla la rimozione
			// gia' replicata alle altre copie (S11-Q3).
			stampTaskFields(task, ['state'], at);
			this.tasks.push(task);
		}
		const rank = new Map(absorbed.order.map((id, index) => [id, index]));
		this.tasksFor(projectPath)
			.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size))
			.forEach((task, index) => (task.position = index));
		this.saveProject(projectPath);
	}

	undoEditorSave(saved: StudioTask, previous: TaskEditorUndo | null, absorbed?: AbsorbedTasks | null): boolean {
		if (!this.canUndoEditorSave(saved)) return false;
		const task = this.taskInProject(saved.projectPath, saved.id)!;
		if (!previous) {
			this.deleteTask(task.id, task.projectPath);
			if (absorbed) this.restoreAbsorbed(task.projectPath, absorbed);
			return true;
		}
		const groups: TaskFieldGroup[] = [];
		if ('prompt' in previous) groups.push('content');
		if ('options' in previous) groups.push('options');
		if ('schedule' in previous) groups.push('schedule');
		if ('machineId' in previous) groups.push('machine');
		if ('branch' in previous) groups.push('branch');
		if (!groups.length) return false;
		Object.assign(task, previous);
		this.touch([task], groups);
		this.saveProject(task.projectPath);
		return true;
	}

	deleteTask(id: string, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		const path = task.projectPath;
		// Solo la copia di questo progetto: un omonimo id in un'altra copia
		// (specchio remoto) non va cancellato.
		this.tasks = this.tasks.filter(
			(candidate) => !(candidate.id === id && candidate.projectPath === path)
		);
		this.noteRemoved(path, [id]);
		this.reindex(path);
		this.saveProject(path);
	}

	/**
	 * Svuota la coda di un progetto. Le `origins` restano: sono lo storico
	 * delle sessioni gia' lanciate, non task ancora da eseguire.
	 *
	 * Attende l'idratazione prima di svuotare, altrimenti una lettura ancora
	 * in volo rimetterebbe in coda proprio i task appena scartati.
	 */
	async clearProject(projectPath: string): Promise<void> {
		const key = projectKey(projectPath);
		const loaded = await this.loadProject(projectPath);
		if (!loaded) {
			console.error(`Coda non letta da disco: svuotamento annullato per ${projectPath}`);
			return;
		}
		this.noteRemoved(projectPath, this.tasks.filter((task) => task.projectPath === key).map((task) => task.id));
		this.tasks = this.tasks.filter((task) => task.projectPath !== key);
		await this.saveProjectImmediate(projectPath);
	}

	moveTask(id: string, targetId: string) {
		if (id === targetId) return;
		const source = this.taskById(id);
		const target = this.taskById(targetId);
		if (!source || !target || source.projectPath !== target.projectPath) return;
		const ordered = this.tasksFor(source.projectPath);
		const from = ordered.findIndex((task) => task.id === id);
		const to = ordered.findIndex((task) => task.id === targetId);
		if (from < 0 || to < 0) return;
		const [moved] = ordered.splice(from, 1);
		ordered.splice(to, 0, moved);
		ordered.forEach((task, index) => task.position = index);
		this.touch(ordered, ['position']);
		this.saveProject(source.projectPath);
	}

	moveTaskBy(id: string, offset: -1 | 1) {
		const task = this.taskById(id);
		if (!task) return;
		const ordered = this.tasksFor(task.projectPath);
		const index = ordered.findIndex((candidate) => candidate.id === id);
		const target = ordered[index + offset];
		if (target) this.moveTask(id, target.id);
	}

	moveTaskToIndex(id: string, toIndex: number, projectPath?: string) {
		const source = this.findTask(id, projectPath);
		if (!source) return;
		const ordered = this.tasksFor(source.projectPath).filter((task) => task.status === 'queued');
		const from = ordered.findIndex((task) => task.id === id);
		if (from < 0) return;
		const clamped = Math.max(0, Math.min(ordered.length - 1, toIndex));
		if (from === clamped) return;
		const [moved] = ordered.splice(from, 1);
		ordered.splice(clamped, 0, moved);
		ordered.forEach((task, index) => (task.position = index));
		this.touch(ordered, ['position']);
		this.saveProject(source.projectPath);
	}

	markDispatching(id: string, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		// L'avvio esplicito riattiva il task fermato dal ricollegamento.
		this.dropRelinkFreezeRecords(projectKey(task.projectPath), [task.id], true);
		task.status = 'dispatching';
		// Lo stato e' una transizione (S11-Q3): una copia che ha ancora la voce
		// «in coda» non deve rimetterla in coda mentre sta partendo.
		stampTaskFields(task, ['state'], logicalClock.now());
		this.saveProject(task.projectPath);
	}

	rollbackDispatch(id: string, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		task.status = 'queued';
		stampTaskFields(task, ['state'], logicalClock.now());
		this.rollbackSeq[id] = (this.rollbackSeq[id] ?? 0) + 1;
		this.saveProject(task.projectPath);
	}

	/**
	 * Il task ha raggiunto la sua sessione. Il record di lancio conserva anche
	 * la corsia che lo ha eseguito: e' l'unica traccia che resta quando il
	 * worktree viene rimosso dopo l'integrazione.
	 */
	completeDispatch(id: string, sessionId: string, lane?: TaskRunLaneContext, projectPath?: string) {
		const task = this.findTask(id, projectPath);
		if (!task) return;
		this.origins = this.origins.filter((origin) =>
			origin.projectPath !== task.projectPath || origin.sessionId !== sessionId
		);
		const title = taskLabel(task) || msg.agent_panel_new_task_btn();
		const origin: TaskSessionOrigin = {
			projectPath: task.projectPath,
			sessionId,
			taskId: task.id,
			title,
			prompt: task.prompt,
			images: task.images ? [...task.images] : undefined,
			options: task.options ? { ...task.options } : undefined,
			launchedAt: Date.now(),
			modelSelector: task.options?.modelSelector,
			thinkingLevel: task.options?.thinkingLevel || 'auto'
		};
		// I campi di corsia compaiono solo quando la spedizione li conosce: un
		// record senza corsia resta identico a quelli scritti prima di W09.
		if (lane) {
			origin.laneId = lane.laneId;
			origin.laneTitle = lane.laneTitle;
			origin.laneKind = lane.laneKind;
			if (lane.workspacePath) origin.workspacePath = lane.workspacePath;
			if (lane.branch) origin.branch = lane.branch;
			if (lane.targetBranch) origin.targetBranch = lane.targetBranch;
		}
		this.origins.push(origin);
		this.origins = pruneOrigins(this.origins);
		// Lo snapshot vive finche' omp non conferma la consegna: e' l'unica
		// copia del prompt in quella finestra (vedi `restoreDroppedTask`).
		this.inFlight.set(projectKey(task.projectPath), {
			task: { ...task, images: task.images ? [...task.images] : [] },
			sessionId
		});
		const path = task.projectPath;
		// Solo la voce di questa coda: lo stesso id in un'altra copia (o
		// specchio) resta dov'e'.
		this.tasks = this.tasks.filter(
			(candidate) => !(candidate.id === id && candidate.projectPath === path)
		);
		// L'avvio toglie il task dalla coda: senza il segno la copia di
		// un'altra macchina lo rimetteva «queued» e partiva una seconda volta.
		this.noteRemoved(path, [id]);
		this.reindex(path);
		this.saveProject(path);
		this.saveGlobal();
		void emit('studio-task-origins-update', $state.snapshot(this.origins));
	}

	/** Corsia che ha eseguito una sessione, se quella sessione nasce da un task. */
	taskRunFor(projectPath: string, sessionId: string): TaskRunRecord | undefined {
		const key = projectKey(projectPath);
		const origin = this.originsFor(projectPath).find((candidate) => candidate.sessionId === sessionId);
		if (!origin) return undefined;
		const owner = projectStore.projects.find(
			(candidate) =>
				candidate.canonicalProjectPath && projectKey(candidate.canonicalProjectPath) === key
		);
		return taskRunFromOrigin(origin, owner?.id ?? key);
	}

	originsFor(projectPath: string): TaskSessionOrigin[] {
		const key = projectKey(projectPath);
		const out: TaskSessionOrigin[] = [];
		for (const candidate of this.queueKeysFor(key)) {
			for (const origin of this.origins) {
				if (origin.projectPath !== candidate) continue;
				out.push(candidate === key ? origin : { ...origin, projectPath: key });
			}
		}
		return out;
	}

	/** Vedi `mergeOriginRecords`: la sostituzione secca perdeva i lanci locali. */
	private absorbOrigins(incoming: TaskSessionOrigin[]) {
		this.origins = mergeOriginRecords(this.origins, incoming);
	}

	isTaskSession(projectPath: string, sessionId: string): boolean {
		return this.originsFor(projectPath).some((origin) => origin.sessionId === sessionId);
	}

	historyView(projectPath: string): HistoryView {
		for (const key of this.queueKeysFor(projectKey(projectPath))) {
			const view = this.views[key];
			if (view) return view;
		}
		return 'works';
	}

	setHistoryView(projectPath: string, view: HistoryView) {
		if (this.historyView(projectPath) === view) return;
		this.views[projectKey(projectPath)] = view;
		this.saveGlobal();
	}

	/**
	 * omp ha dato segno di vita per questo progetto: il prompt del task e'
	 * arrivato in sessione, il transcript lo conserva e lo storico lo
	 * riprende. Lo snapshot in volo non serve piu' e deve sparire: e' la
	 * copia che, rimessa in coda, faceva ricomparire come "da fare" un
	 * lavoro gia' svolto.
	 */
	confirmTaskDelivered(projectPath: string) {
		if (!projectPath) return;
		this.inFlight.delete(projectKey(projectPath));
	}

	/**
	 * Chiusura di un progetto o uscita da Studio: un task rimasto in
	 * spedizione non ha ancora una sessione, quindi torna in coda. I task
	 * consegnati restano fuori, perche' vivono nella loro sessione.
	 *
	 * Salva sempre e subito: e' anche l'ultima occasione per svuotare le
	 * scritture ritardate su `.omp/tasks.json`.
	 */
	async resetDispatchingTasks(projectPath: string): Promise<void> {
		if (!projectPath) return;
		const key = projectKey(projectPath);
		// La coda su disco va letta prima di riscriverla: altrimenti il
		// salvataggio finale la sostituirebbe con la memoria parziale.
		await this.loadProject(projectPath);
		const at = logicalClock.now();
		for (const task of this.tasks) {
			if (task.projectPath !== key || task.status !== 'dispatching') continue;
			task.status = 'queued';
			// Lo stato e' una transizione di vita (S11-Q3): nessuna modifica di
			// contenuto deve riportare la voce a «in spedizione».
			stampTaskFields(task, ['state'], at);
			this.rollbackSeq[task.id] = (this.rollbackSeq[task.id] ?? 0) + 1;
		}
		this.reindex(projectPath);
		await this.saveProjectImmediate(projectPath);
	}

	/**
	 * Il processo omp e' morto prima di ricevere il prompt: il task e' gia'
	 * uscito dalla coda e il suo testo vive solo nello snapshot in volo.
	 * Rimetterlo in cima alla coda e' l'unico recupero possibile.
	 */
	async restoreDroppedTask(projectPath: string, sessionId?: string | null): Promise<StudioTask | null> {
		if (!projectPath) return null;
		const key = projectKey(projectPath);
		await this.loadProject(projectPath);
		const queuedIds = new Set(
			this.tasks.filter((task) => task.projectPath === key).map((task) => task.id)
		);
		const restored = resolveDroppedTask(this.inFlight.get(key), sessionId, queuedIds);
		if (restored) {
			this.inFlight.delete(key);
			// L'avvio aveva segnato il task come rimosso: la ripresa e' una
			// transizione di vita esplicita, non una modifica di contenuto, ed
			// e' l'unica che puo' annullare la rimozione (S11-Q3).
			stampTaskFields(restored, ['state'], logicalClock.now());
			this.tasks.unshift(restored);
			this.rollbackSeq[restored.id] = (this.rollbackSeq[restored.id] ?? 0) + 1;
		}
		await this.resetDispatchingTasks(projectPath);
		return restored;
	}

	private reindex(projectPath: string) {
		this.tasksFor(projectPath).forEach((task, index) => task.position = index);
	}
}

export const taskStore = new TaskStore();
