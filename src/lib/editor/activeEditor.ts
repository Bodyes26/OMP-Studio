// Modulo leggero per lo stato e le coordinate di selezione dell'editor attivo.
// Disaccoppia editorContext.ts da monaco.ts, evitando di trascinare i 4 MB di
// monaco-editor e i relativi web worker nel bundle iniziale dell'applicazione.
// Quando Monaco viene montato, registra qui il proprio provider live e
// notifica i cambi di selezione/file ai consumatori (tag del composer).

export interface EditorSelectionInfo {
	selectionText: string;
	startLine: number;
	startColumn: number;
	endLine: number;
	endColumn: number;
	hasFocus: boolean;
	cursorLine: number;
	cursorColumn: number;
}

export interface ActiveEditorInfo {
	activePath: string | null;
	selection: EditorSelectionInfo | null;
}

type ActiveEditorListener = () => void;

let activeEditorProvider: (() => ActiveEditorInfo) | null = null;
const listeners = new Set<ActiveEditorListener>();
let currentActiveEditorInfo: ActiveEditorInfo = {
	activePath: null,
	selection: null
};

/**
 * Registra la funzione fornitrice delle informazioni sull'editor attivo.
 * Chiamata da `monaco.ts` all'inizializzazione del modulo dell'editor.
 */
export function registerActiveEditorProvider(provider: () => ActiveEditorInfo): void {
	activeEditorProvider = provider;
}

/**
 * Sottoscrive i cambiamenti rilevanti dell'editor attivo: selezione, modello
 * agganciato o editor creato/distrutto. Non importa Monaco.
 */
export function subscribeActiveEditor(listener: ActiveEditorListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Notifica i sottoscrittori; un listener guasto non ferma gli altri. */
export function notifyActiveEditorChange(): void {
	for (const listener of [...listeners]) {
		try {
			listener();
		} catch {
			// isolato: la UI dell'editor non deve dipendere dai consumatori
		}
	}
}

/**
 * Ritorna le informazioni correnti sull'editor attivo e la selezione.
 * Se un provider e' registrato (Monaco attivo), interroga direttamente il provider;
 * altrimenti restituisce lo snapshot memorizzato.
 */
export function getActiveEditorInfo(): ActiveEditorInfo {
	if (activeEditorProvider) {
		return activeEditorProvider();
	}
	return currentActiveEditorInfo;
}
