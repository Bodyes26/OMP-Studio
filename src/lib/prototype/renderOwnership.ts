/**
 * Chi disegna un'anteprima richiesta da `studio_preview` (PF-P2).
 *
 * Il documento veniva disegnato due volte: dall'iframe nascosto che conferma
 * l'esito all'agente e da quello visibile che l'utente apre nella corsia.
 * Adesso, se per lo stesso file c'e' una superficie visibile montata, la
 * conferma arriva da li' (l'utente vede esattamente cio' che l'agente riceve);
 * l'host nascosto resta per quando nessuna superficie lo mostra (ANT-009,
 * «anche se l'utente sta guardando un'altra superficie») e per il render
 * chiesto dal codice (accesso agenti, R-AGA-18).
 */

import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';

export interface PreviewRenderPayload {
	id: string;
	/** Cartella di lavoro del prototipo (`cwd` del payload dell'estensione). */
	cwd: string;
	/** Percorso relativo del prototipo (`proto/<slug>.html`). */
	file_path: string;
	snapshot?: boolean;
}

export interface VisiblePreviewOwner {
	/** Macchina del progetto mostrato: solo la locale disegna le anteprime locali. */
	machine: string;
	projectPath: string;
	filePath: string;
	/**
	 * Prende in carico la richiesta: pubblica il documento con l'harness e
	 * risponde con l'ack. `false` = non puo' (vista codice, file mancante).
	 * `giveBack` restituisce la richiesta all'host nascosto se la superficie
	 * non conferma (smontata, cambio di vista, timeout).
	 */
	handOff(payload: PreviewRenderPayload, giveBack: (payload: PreviewRenderPayload) => void): boolean;
}


const owners = new Set<VisiblePreviewOwner>();

function normalizePath(path: string): string {
	return path.trim().replace(/\\/g, '/').replace(/\/+$/, '');
}

function isWindowsPath(path: string): boolean {
	return /^[a-zA-Z]:\//.test(path) || path.startsWith('//');
}

/** Stessa cartella: differenze di separatore e barra finale non contano. */
export function samePreviewPath(left: string, right: string): boolean {
	const a = normalizePath(left);
	const b = normalizePath(right);
	if (a === b) return true;
	// Solo su percorsi Windows: la' il file system ignora le maiuscole.
	return isWindowsPath(a) && isWindowsPath(b) && a.toLowerCase() === b.toLowerCase();
}

export function registerVisiblePreview(owner: VisiblePreviewOwner): () => void {
	owners.add(owner);
	return () => {
		owners.delete(owner);
	};
}

/** Superficie visibile che mostra esattamente questo prototipo. */
export function findVisiblePreview(payload: PreviewRenderPayload): VisiblePreviewOwner | null {
	return decidePreviewRender(payload, owners);
}

/**
 * Chi deve disegnare: la superficie visibile se c'e', altrimenti l'host
 * nascosto. Pura per poterla provare senza finestra.
 */
export function decidePreviewRender(
	payload: PreviewRenderPayload,
	available: Iterable<VisiblePreviewOwner>
): VisiblePreviewOwner | null {
	for (const owner of available) {
		// `preview://new` arriva dalla macchina locale: una scheda che mostra
		// un progetto di un'altra macchina con lo stesso percorso non e' lui.
		if (owner.machine !== LOCAL_MACHINE) continue;
		if (!samePreviewPath(owner.projectPath, payload.cwd)) continue;
		if (!samePreviewPath(owner.filePath, payload.file_path)) continue;
		return owner;
	}
	return null;
}

/**
 * Conferma presa in carico dalla superficie visibile (PF-P2, ANT-009).
 *
 * Una sola alla volta: la seconda presa in carico, lo smontaggio, il passaggio
 * alla vista codice o la scadenza restituiscono la precedente all'host
 * nascosto, che la disegna lui. Cosi' l'agente riceve sempre un esito, anche
 * quando l'utente lascia la superficie a meta'.
 */
export class PendingPreviewAck {
	private current: {
		payload: PreviewRenderPayload;
		giveBack: (payload: PreviewRenderPayload) => void;
		timer: ReturnType<typeof setTimeout>;
	} | null = null;

	/** Prende in carico `payload`; una richiesta gia' aperta torna all'host. */
	accept(payload: PreviewRenderPayload, giveBack: (payload: PreviewRenderPayload) => void, timeoutMs: number): void {
		this.release();
		const timer = setTimeout(() => this.release(), timeoutMs);
		this.current = { payload, giveBack, timer };
	}

	/** Id della richiesta in attesa, se c'e'. */
	get id(): string | null {
		return this.current?.payload.id ?? null;
	}

	get snapshot(): boolean {
		return Boolean(this.current?.payload.snapshot);
	}

	/** L'ack e' arrivato: vero se era quello atteso (l'esito parte da qui). */
	settle(id: string): boolean {
		if (!this.current || this.current.payload.id !== id) return false;
		clearTimeout(this.current.timer);
		this.current = null;
		return true;
	}

	/** Restituisce all'host nascosto la richiesta aperta (smontaggio, vista codice, timeout). */
	release(): void {
		const open = this.current;
		if (!open) return;
		this.current = null;
		clearTimeout(open.timer);
		open.giveBack(open.payload);
	}
}
