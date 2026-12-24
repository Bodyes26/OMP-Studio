//! Bozze persistenti e non eseguibili dei progetti (CMP-010..014).
//!
//! Una bozza appartiene a un progetto e conserva testo, segmenti del composer
//! (badge @file, /comando, ...) e allegati, questi ultimi in IndexedDB perche'
//! possono contenere immagini intere. Le bozze non sono task: non entrano in
//! coda, non hanno stato di esecuzione e nessuna funzione qui avvia l'agente.
//!
//! La deduplicazione avviene solo per id esplicito: chi riapre la stessa voce
//! lo passa di nuovo e aggiorna quella, mentre una nuova bozza nella stessa
//! conversazione resta una voce distinta finche' non viene eliminata a mano.
//! Il ripristino emette l'evento `studio-restore-draft` senza consumare la
//! voce: la cancellazione e' sempre un gesto esplicito.

import type { ComposerSegment } from './composerDoc.ts';
import type { ComposerAttachment } from './components/AttachmentThumb.svelte';

export interface ProjectDraftInput {
	projectId: string;
	sessionKey: string;
	text: string;
	attachments: ComposerAttachment[];
	segments: ComposerSegment[];
	/** Id gia' noto: aggiorna quella bozza invece di crearne una nuova. */
	id?: string;
}

export interface ProjectDraft {
	id: string;
	projectId: string;
	sessionKey: string;
	text: string;
	attachments: ComposerAttachment[];
	segments: ComposerSegment[];
	createdAt: number;
	updatedAt: number;
}

/** Evento finestra emesso dal clic su una bozza; `detail` e' il `ProjectDraft`. */
export const PROJECT_DRAFT_RESTORE_EVENT = 'studio-restore-draft';

const DB_NAME = 'omp-studio-project-drafts';
const DB_VERSION = 1;
const STORE_NAME = 'drafts';
const PROJECT_INDEX = 'byProject';

function makeDraftId(): string {
	const suffix =
		typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
			? crypto.randomUUID()
			: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
	return `draft-${suffix}`;
}

// Ogni segmento e' un oggetto di soli campi primitivi: copiarlo cosi'
// conserva anche i tipi futuri (immagini, riferimenti, citazioni) senza
// doverli elencare qui e perdere campi a ogni estensione.
function cloneSegment(segment: ComposerSegment): ComposerSegment {
	return { ...segment };
}

function normalizeAttachment(attachment: ComposerAttachment): ComposerAttachment {
	const copy: ComposerAttachment = { ...attachment };
	// Un blob URL resta valido solo finche' la pagina vive: dopo il riavvio
	// mentirebbe su un'immagine che non c'e' piu'. Il file resta raggiungibile
	// dal path gia' inoltrato quando c'e'.
	if (copy.url?.startsWith('blob:')) delete copy.url;
	// Per le immagini con base64 il data URL si ricostruisce alla lettura:
	// salvarli entrambi duplicherebbe i byte su disco.
	if (copy.kind === 'image' && copy.base64 && copy.url?.startsWith('data:')) delete copy.url;
	return copy;
}

function hydrateAttachment(attachment: ComposerAttachment): ComposerAttachment {
	const copy: ComposerAttachment = { ...attachment };
	if (copy.kind === 'image' && !copy.url && copy.base64) {
		copy.url = `data:${copy.mimeType || 'image/jpeg'};base64,${copy.base64}`;
	}
	return copy;
}

function normalizeDraft(draft: ProjectDraft): ProjectDraft {
	return {
		...draft,
		attachments: draft.attachments.map(normalizeAttachment),
		segments: draft.segments.map(cloneSegment)
	};
}

function hydrateDraft(draft: ProjectDraft): ProjectDraft {
	return {
		...draft,
		attachments: draft.attachments.map(hydrateAttachment),
		segments: draft.segments.map(cloneSegment)
	};
}

function cloneDraft(draft: ProjectDraft): ProjectDraft {
	return {
		...draft,
		attachments: draft.attachments.map((attachment) => ({ ...attachment })),
		segments: draft.segments.map(cloneSegment)
	};
}

function isProjectDraft(value: unknown): value is ProjectDraft {
	if (!value || typeof value !== 'object') return false;
	const record = value as Record<string, unknown>;
	return (
		typeof record.id === 'string' &&
		typeof record.projectId === 'string' &&
		typeof record.sessionKey === 'string' &&
		typeof record.text === 'string' &&
		Array.isArray(record.attachments) &&
		Array.isArray(record.segments) &&
		typeof record.createdAt === 'number' &&
		typeof record.updatedAt === 'number'
	);
}

function sortDrafts(list: readonly ProjectDraft[]): ProjectDraft[] {
	return [...list].sort(
		(left, right) =>
			right.updatedAt - left.updatedAt ||
			right.createdAt - left.createdAt ||
			left.id.localeCompare(right.id)
	);
}

/**
 * Compone il record da salvare partendo dalla bozza esistente (solo quando
 * l'id e' stato passato e ritrovato) o da zero. Funzione pura per provare la
 * regola di aggiornamento senza IndexedDB.
 */
export function buildDraftRecord(
	existing: ProjectDraft | null,
	input: ProjectDraftInput,
	options: { now?: number; newId?: string } = {}
): ProjectDraft {
	const projectId = input.projectId.trim();
	if (!projectId) throw new Error('projectId mancante nella bozza');
	const sessionKey = input.sessionKey.trim();
	if (!sessionKey) throw new Error('sessionKey mancante nella bozza');
	const now = options.now ?? Date.now();
	// Una bozza non si sposta di progetto (F2) ne' di conversazione: se l'id
	// appartiene a un altro progetto o a una sessione diversa si crea una voce
	// nuova invece di sovrascriverla.
	const owned =
		existing && existing.projectId === projectId && existing.sessionKey === sessionKey
			? existing
			: null;
	const suppliedId = input.id?.trim();
	const reusableId = existing && !owned ? undefined : suppliedId;
	const id = owned?.id ?? (reusableId || options.newId || makeDraftId());
	const attachments = Array.isArray(input.attachments) ? input.attachments : [];
	const segments = Array.isArray(input.segments) ? input.segments : [];
	return normalizeDraft({
		id,
		projectId,
		sessionKey,
		text: typeof input.text === 'string' ? input.text : '',
		attachments,
		segments,
		createdAt: owned?.createdAt ?? now,
		updatedAt: now
	});
}

/** Titolo breve e stabile di una bozza: prima riga utile, altrimenti il primo allegato. */
export function draftTitle(draft: Pick<ProjectDraft, 'text' | 'attachments'>): string {
	const firstLine = draft.text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	if (firstLine) {
		const compact = firstLine.replace(/\s+/g, ' ');
		return compact.length > 80 ? `${compact.slice(0, 79)}…` : compact;
	}
	const firstAttachment = draft.attachments.find((attachment) => attachment.name?.trim())?.name.trim();
	return firstAttachment ?? '';
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	if (typeof indexedDB === 'undefined') {
		return Promise.reject(new Error('IndexedDB non disponibile'));
	}
	const { promise: opening, resolve, reject } = Promise.withResolvers<IDBDatabase>();
	const request = indexedDB.open(DB_NAME, DB_VERSION);
	request.onupgradeneeded = () => {
		const db = request.result;
		if (!db.objectStoreNames.contains(STORE_NAME)) {
			const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
			store.createIndex(PROJECT_INDEX, 'projectId', { unique: false });
		}
	};
	request.onsuccess = () => {
		const db = request.result;
		// Un aggiornamento futuro da un'altra finestra chiude questa copia
		// invece di lasciarla su uno schema vecchio.
		db.onversionchange = () => {
			db.close();
			if (dbPromise === opening) dbPromise = null;
		};
		resolve(db);
	};
	request.onerror = () => reject(request.error ?? new Error('Apertura IndexedDB fallita'));
	request.onblocked = () => reject(new Error('IndexedDB bloccato da un altra finestra'));
	dbPromise = opening;
	opening.catch(() => {
		if (dbPromise === opening) dbPromise = null;
	});
	return opening;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
	const { promise, resolve, reject } = Promise.withResolvers<T>();
	request.onsuccess = () => resolve(request.result);
	request.onerror = () => reject(request.error ?? new Error('Operazione IndexedDB fallita'));
	return promise;
}

function transactionDone(tx: IDBTransaction): Promise<void> {
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	tx.oncomplete = () => resolve();
	tx.onerror = () => reject(tx.error ?? new Error('Transazione IndexedDB fallita'));
	tx.onabort = () => reject(tx.error ?? new Error('Transazione IndexedDB annullata'));
	// Se fallisce la richiesta, la transazione si annulla e questo rifiuto non
	// deve comparire come non gestito: chi aspetta l'operazione vede gia' il
	// primo errore.
	promise.catch(() => {});
	return promise;
}

async function readAllDrafts(): Promise<ProjectDraft[]> {
	const db = await openDatabase();
	const tx = db.transaction(STORE_NAME, 'readonly');
	const done = transactionDone(tx);
	const rows = await requestResult(tx.objectStore(STORE_NAME).getAll());
	await done;
	return rows.filter(isProjectDraft);
}

async function readDraftById(db: IDBDatabase, id: string): Promise<ProjectDraft | null> {
	const tx = db.transaction(STORE_NAME, 'readonly');
	const done = transactionDone(tx);
	const value = await requestResult(tx.objectStore(STORE_NAME).get(id));
	await done;
	return isProjectDraft(value) ? value : null;
}

async function writeDraftRecord(db: IDBDatabase, record: ProjectDraft): Promise<void> {
	const tx = db.transaction(STORE_NAME, 'readwrite');
	const done = transactionDone(tx);
	await requestResult(tx.objectStore(STORE_NAME).put(record));
	await done;
}

async function removeDraftRecord(db: IDBDatabase, id: string): Promise<void> {
	const tx = db.transaction(STORE_NAME, 'readwrite');
	const done = transactionDone(tx);
	await requestResult(tx.objectStore(STORE_NAME).delete(id));
	await done;
}

async function persistDraft(input: ProjectDraftInput): Promise<ProjectDraft> {
	const suppliedId = input.id?.trim();
	const db = await openDatabase();
	// Si aggiorna solo la voce il cui id e' stato passato: la stessa
	// conversazione puo' avere piu' bozze sospese in momenti diversi.
	const existing = suppliedId ? await readDraftById(db, suppliedId) : null;
	const record = buildDraftRecord(existing, input);
	await writeDraftRecord(db, record);
	return hydrateDraft(record);
}

class ProjectDraftsStore {
	/** Bozze idratate, dalla piu' recente alla piu' vecchia. */
	drafts = $state.raw<ProjectDraft[]>([]);
	status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
	error = $state<string | null>(null);
	#loadRun: Promise<void> | null = null;
	#tail: Promise<void> = Promise.resolve();

	/** Legge tutte le bozze da IndexedDB; un errore resta in `error` e si puo' ritentare. */
	load(force = false): Promise<void> {
		if (this.#loadRun && !force) return this.#loadRun;
		if (!force && this.status === 'ready') return Promise.resolve();
		this.status = 'loading';
		this.error = null;
		// Promessa deferita: il finally deve confrontarsi con la propria corsa,
		// ma TS non vede che l'assegnazione precede l'esecuzione del finally.
		const { promise: run, resolve: resolveRun } = Promise.withResolvers<void>();
		void (async () => {
			try {
				const rows = await readAllDrafts();
				this.drafts = sortDrafts(rows.map(hydrateDraft));
				this.status = 'ready';
				this.error = null;
			} catch (failure) {
				this.error = failure instanceof Error ? failure.message : String(failure ?? '');
				if (!this.error) this.error = 'Lettura delle bozze fallita';
				this.status = 'error';
			} finally {
				if (this.#loadRun === run) this.#loadRun = null;
				resolveRun();
			}
		})();
		this.#loadRun = run;
		return run;
	}

	#serialize<T>(task: () => Promise<T>): Promise<T> {
		const run = this.#tail.then(task, task);
		this.#tail = run.then(
			() => undefined,
			() => undefined
		);
		return run;
	}

	async #readyForWrite(): Promise<void> {
		await this.load();
		if (this.status === 'error') {
			throw new Error(this.error || 'Archivio delle bozze non disponibile');
		}
	}

	#upsertLocal(draft: ProjectDraft): void {
		const next = this.drafts.filter((entry) => entry.id !== draft.id);
		next.push(draft);
		this.drafts = sortDrafts(next);
	}

	/** Salva o aggiorna (solo con `id` esistente) la bozza e ne restituisce l'id. */
	save(input: ProjectDraftInput): Promise<string> {
		return this.#serialize(async () => {
			await this.#readyForWrite();
			const draft = await persistDraft(input);
			this.#upsertLocal(draft);
			return draft.id;
		});
	}

	/** Eliminazione esplicita: la voce sparisce solo se la scrittura e' riuscita. */
	remove(id: string): Promise<void> {
		return this.#serialize(async () => {
			await this.#readyForWrite();
			const db = await openDatabase();
			await removeDraftRecord(db, id);
			this.drafts = this.drafts.filter((entry) => entry.id !== id);
		});
	}

	/** Bozze di un progetto, gia' ordinate dalla piu' recente. */
	draftsFor(projectId: string): ProjectDraft[] {
		return this.drafts.filter((draft) => draft.projectId === projectId);
	}

	/** Bozze di piu' copie dello stesso progetto, unite senza doppioni. */
	draftsForProjects(projectIds: readonly string[]): ProjectDraft[] {
		if (projectIds.length === 0) return [];
		const wanted = new Set(projectIds);
		return this.drafts.filter((draft) => wanted.has(draft.projectId));
	}
}

export const projectDrafts = new ProjectDraftsStore();

export function saveProjectDraft(input: ProjectDraftInput): Promise<string> {
	return projectDrafts.save(input);
}

export function deleteProjectDraft(id: string): Promise<void> {
	return projectDrafts.remove(id);
}

export function loadProjectDrafts(force = false): Promise<void> {
	return projectDrafts.load(force);
}

/**
 * Emette la richiesta di ripristino per il composer. Il dettaglio e' una copia
 * semplice: chi ascolta puo' modificare allegati e segmenti senza toccare lo
 * stato reattivo della lista. La bozza non viene rimossa.
 */
export function restoreProjectDraft(draft: ProjectDraft): void {
	if (typeof window === 'undefined') return;
	window.dispatchEvent(
		new CustomEvent<ProjectDraft>(PROJECT_DRAFT_RESTORE_EVENT, { detail: cloneDraft(draft) })
	);
}

// Le bozze servono subito alla prima apertura della UI: la lettura parte una
// volta sola appena esiste IndexedDB (negli ambienti dei test resta inerte).
if (typeof indexedDB !== 'undefined') void projectDrafts.load();
