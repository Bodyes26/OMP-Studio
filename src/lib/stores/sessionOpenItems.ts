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
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

const STORAGE_KEY = 'omp-studio-session-open-items';
/** Le sessioni lasciate da mesi non meritano spazio: si tengono le piu' recenti. */
const MAX_SESSIONS = 200;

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
			previewFile: typeof item.previewFile === 'string' ? item.previewFile : null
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

	get(sessionId: string): SessionOpenItems | null {
		const items = this.load().get(sessionId);
		return items ? { ...items, openFiles: [...items.openFiles] } : null;
	}

	remember(sessionId: string, items: SessionOpenItems): void {
		const entries = this.load();
		// Reinserire sposta in coda: l'ordine della mappa e' quello d'uso.
		entries.delete(sessionId);
		if (items.openFiles.length > 0 || items.previewFile) {
			entries.set(sessionId, {
				openFiles: [...items.openFiles],
				activeFile: items.activeFile,
				previewFile: items.previewFile
			});
			while (entries.size > MAX_SESSIONS) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) break;
				entries.delete(oldest);
			}
		}
		try {
			this.storage?.setItem(STORAGE_KEY, JSON.stringify([...entries]));
		} catch {
			// Quota piena o storage negato: il ricordo resta in memoria.
		}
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
