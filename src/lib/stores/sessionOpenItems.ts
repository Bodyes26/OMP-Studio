/**
 * File e anteprima aperti per sessione: riprendendo una sessione dallo
 * storico si riapre quello che c'era quando e' stata lasciata.
 *
 * I tab vivono nella corsia, non nella sessione: una corsia attraversa
 * piu' sessioni. Qui si ricorda l'ultima disposizione vista mentre la
 * sessione era quella della corsia; resta su questa macchina
 * (localStorage), come lo stato di chi guarda.
 */

export interface SessionOpenItems {
	openFiles: string[];
	activeFile: string | null;
	previewFile: string | null;
	/**
	 * Macchina, corsia e cartella in cui i percorsi valgono (RV11-15): una
	 * sessione ripresa altrove non riapre file di un'altra radice.
	 */
	scope: string | null;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

const STORAGE_KEY = 'omp-studio-session-open-items';
/** Le sessioni lasciate da mesi non meritano spazio: si tengono le 200 usate piu' di recente. */
const MAX_SESSIONS = 200;

/** Dove valgono i percorsi di un ricordo: macchina, corsia e cartella di lavoro. */
export function openItemsScope(machine: string, laneId: string, workspacePath: string | null | undefined): string {
	return `${machine}\u0000${laneId}\u0000${workspacePath ?? ''}`;
}

function parse(raw: string | null): Map<string, SessionOpenItems> {
	const result = new Map<string, SessionOpenItems>();
	if (!raw) return result;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return result;
	}
	if (!Array.isArray(data)) return result;
	for (const row of data) {
		if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[1] || typeof row[1] !== 'object') continue;
		const item = row[1] as Record<string, unknown>;
		const openFiles = Array.isArray(item.openFiles)
			? item.openFiles.filter((file): file is string => typeof file === 'string' && file.length > 0)
			: [];
		result.set(row[0], {
			openFiles,
			activeFile: typeof item.activeFile === 'string' ? item.activeFile : null,
			previewFile: typeof item.previewFile === 'string' ? item.previewFile : null,
			scope: typeof item.scope === 'string' ? item.scope : null
		});
	}
	return result;
}

export class SessionOpenItemsStore {
	private entries: Map<string, SessionOpenItems> | null = null;

	private readonly storage: StorageLike | null;

	constructor(storage: StorageLike | null) {
		this.storage = storage;
	}

	private load(): Map<string, SessionOpenItems> {
		if (!this.entries) {
			let raw: string | null = null;
			try {
				raw = this.storage?.getItem(STORAGE_KEY) ?? null;
			} catch {
				raw = null;
			}
			this.entries = parse(raw);
		}
		return this.entries;
	}

	private save(entries: Map<string, SessionOpenItems>): void {
		try {
			this.storage?.setItem(STORAGE_KEY, JSON.stringify([...entries]));
		} catch {
			// Quota piena o storage negato: il ricordo resta in memoria.
		}
	}

	/** Leggere e' usare: la sessione ripresa torna in coda e non viene sfrattata (RV11-17). */
	get(sessionId: string): SessionOpenItems | null {
		const entries = this.load();
		const items = entries.get(sessionId);
		if (!items) return null;
		entries.delete(sessionId);
		entries.set(sessionId, items);
		this.save(entries);
		return { ...items, openFiles: [...items.openFiles] };
	}

	remember(sessionId: string, items: SessionOpenItems): void {
		const entries = this.load();
		// Reinserire sposta in coda: l'ordine della mappa e' quello d'uso.
		entries.delete(sessionId);
		if (items.openFiles.length > 0 || items.previewFile) {
			entries.set(sessionId, { ...items, openFiles: [...items.openFiles] });
			while (entries.size > MAX_SESSIONS) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) break;
				entries.delete(oldest);
			}
		}
		this.save(entries);
	}
}

/** Corsia mostrata, come la vede il ricordo dei tab. */
export interface OpenItemsView {
	projectId: string;
	laneId: string;
	scope: string;
	/** `null` finche' la sessione della corsia non e' registrata. */
	sessionId: string | null;
	openFiles: readonly string[];
	activeFile: string | null;
	previewFile: string | null;
}

/**
 * Decide cosa ricordare per la sessione della corsia mostrata (RV11-13…16).
 *
 * - Scrive solo un cambio dei tab: se cambia la sessione con gli stessi tab
 *   (nuova chat), quei tab sono della sessione lasciata.
 * - Alla ripresa i tab gia' aperti restano (D-R3) ma sono «ereditati»: non
 *   entrano nel ricordo della sessione ripresa finche' l'utente non li attiva;
 *   chiuderli li toglie. Senza, ogni ripresa sommava i tab di tutte le
 *   sessioni precedenti.
 * - Un cambio visto prima che la sessione sia registrata non consuma la
 *   firma: si scrive appena la sessione c'e'.
 */
export class SessionOpenItemsTracker {
	/**
	 * Ultima firma scritta, per corsia: una sola firma globale si confrontava
	 * con quella della corsia vista prima, quindi ogni cambio di corsia (o di
	 * progetto) riscriveva tutto lo storage con contenuti gia' salvati.
	 */
	private lastSignatures = new Map<string, string>();
	/** Per corsia: tab ereditati alla ripresa e ultimo tab attivo visto. */
	private inherited = new Map<string, { sessionId: string; files: Set<string>; active: string | null }>();

	private readonly store: Pick<SessionOpenItemsStore, 'remember'>;

	constructor(store: Pick<SessionOpenItemsStore, 'remember'>) {
		this.store = store;
	}

	/** Ripresa di `sessionId` nella corsia: i tab aperti ora, salvo quelli salvati, sono ereditati. */
	beginResume(
		view: Pick<OpenItemsView, 'projectId' | 'laneId' | 'openFiles' | 'activeFile'>,
		sessionId: string,
		saved: SessionOpenItems | null
	): void {
		const own = new Set(saved?.openFiles ?? []);
		this.inherited.set(`${view.projectId}\u0000${view.laneId}`, {
			sessionId,
			files: new Set(view.openFiles.filter((file) => !own.has(file))),
			active: view.activeFile
		});
	}

	observe(view: OpenItemsView): void {
		const key = `${view.projectId}\u0000${view.laneId}`;
		let inherited: Set<string> | null = null;
		const pending = this.inherited.get(key);
		if (pending && view.sessionId && pending.sessionId !== view.sessionId) {
			this.inherited.delete(key);
		} else if (pending) {
			inherited = pending.files;
			// Attivare un tab ereditato lo fa diventare della sessione;
			// chiuderlo lo dimentica. Il tab attivo prima della ripresa non
			// conta come scelta.
			if (view.activeFile !== pending.active && view.activeFile) inherited.delete(view.activeFile);
			pending.active = view.activeFile;
			for (const file of [...inherited]) if (!view.openFiles.includes(file)) inherited.delete(file);
		}
		const activeFile = view.activeFile && !inherited?.has(view.activeFile) ? view.activeFile : null;
		const items: SessionOpenItems = {
			openFiles: view.openFiles.filter((file) => !inherited?.has(file)),
			activeFile,
			previewFile: view.previewFile,
			scope: view.scope
		};
		const signature = JSON.stringify([view.projectId, view.laneId, items]);
		if (signature === this.lastSignatures.get(key) || !view.sessionId) return;
		this.lastSignatures.set(key, signature);
		this.store.remember(view.sessionId, items);
	}
}

function browserStorage(): StorageLike | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export const sessionOpenItems = new SessionOpenItemsStore(browserStorage());
export const sessionOpenItemsTracker = new SessionOpenItemsTracker(sessionOpenItems);
