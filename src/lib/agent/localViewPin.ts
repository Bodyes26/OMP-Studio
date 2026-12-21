/**
 * R-MI-96 — «Fissa» manuale della colonna locale per corsia e finestra.
 *
 * La preferenza vale solo per chi guarda questa finestra: non viaggia verso
 * l'altra macchina, non ferma la ricezione degli eventi e non tocca la
 * superficie delle corsie non fissate. Vive in memoria (chiude con la
 * finestra) e resta per chiave `progetto + corsia`, quindi sopravvive a un
 * cambio di ramo/corsia e a una breve disconnessione.
 *
 * Modulo puro: lo store reattivo e i test usano queste regole senza Tauri.
 */

import type { SurfacePayload } from '../remote/surfaceEvents.ts';
export { isRemoteOrigin as isKnownRemoteOrigin } from './origin.ts';

export type PinnedSurfaceKind = 'preview' | 'diagram';

/** Anteprima o diagramma remoto arrivato mentre la colonna era fissata. */
export interface PendingSurface {
	/** Chiave stabile per deduplicare lo stesso evento ripetuto. */
	key: string;
	id: string;
	kind: PinnedSurfaceKind;
	title: string;
	filePath: string | null;
	mermaid: string | null;
	/** Macchina che ha prodotto l'evento; `null` se l'origine non e' nota. */
	origin: string | null;
	payload: SurfacePayload;
	receivedAt: number;
}

export interface LanePinState {
	pinned: boolean;
	/** Dal piu' vecchio al piu' recente; l'ultimo e' quello mostrato nella linguetta. */
	pending: PendingSurface[];
}

/** Tetto prudente: la linguetta mostra il conteggio, non una lista infinita. */
export const MAX_PENDING_SURFACES = 100;

export function localViewPinKey(projectId: string, laneId: string): string {
	return `${projectId.trim().toLowerCase()}::${laneId.trim().toLowerCase()}`;
}

function cleanTitle(kind: PinnedSurfaceKind, payload: SurfacePayload): string {
	const title = typeof payload.title === 'string' ? payload.title.trim() : '';
	if (title) return title;
	const file = typeof payload.file_path === 'string' ? payload.file_path.trim() : '';
	if (file) return file.split(/[\\/]/).pop() || file;
	return payload.id || (kind === 'preview' ? 'preview' : 'diagram');
}

/** Normalizza un evento di superficie nella voce da accodare alla linguetta. */
export function pendingSurfaceFromEvent(
	kind: PinnedSurfaceKind,
	payload: SurfacePayload,
	origin: string | null,
	receivedAt = Date.now()
): Omit<PendingSurface, 'key'> {
	const normalizedOrigin = typeof origin === 'string' && origin.trim() ? origin.trim() : null;
	const filePath = kind === 'preview' && typeof payload.file_path === 'string' ? payload.file_path : null;
	const mermaid = kind === 'diagram' && typeof payload.mermaid === 'string' ? payload.mermaid : null;
	return {
		id: payload.id,
		kind,
		title: cleanTitle(kind, payload),
		filePath,
		mermaid,
		origin: normalizedOrigin,
		payload: { ...payload },
		receivedAt
	};
}

function pendingKey(item: Pick<PendingSurface, 'kind' | 'id' | 'origin'>): string {
	return `${item.kind}\u0000${item.id}\u0000${item.origin ?? ''}`;
}

export class LocalViewPinStore {
	protected readonly lanes: Record<string, LanePinState>;
	protected readonly localMachine: string;

	constructor(lanes: Record<string, LanePinState>, localMachine = 'local') {
		this.lanes = lanes;
		this.localMachine = localMachine;
	}

	private read(projectId: string, laneId: string): LanePinState | null {
		return this.lanes[localViewPinKey(projectId, laneId)] ?? null;
	}

	private write(projectId: string, laneId: string, state: LanePinState): void {
		this.lanes[localViewPinKey(projectId, laneId)] = state;
	}

	state(projectId: string, laneId: string): LanePinState {
		return this.read(projectId, laneId) ?? { pinned: false, pending: [] };
	}

	isPinned(projectId: string, laneId: string): boolean {
		return this.read(projectId, laneId)?.pinned === true;
	}

	pending(projectId: string, laneId: string): PendingSurface[] {
		return this.read(projectId, laneId)?.pending ?? [];
	}

	latest(projectId: string, laneId: string): PendingSurface | null {
		const pending = this.pending(projectId, laneId);
		return pending.length > 0 ? pending[pending.length - 1] : null;
	}

	pin(projectId: string, laneId: string): void {
		const current = this.state(projectId, laneId);
		if (current.pinned) return;
		this.write(projectId, laneId, { pinned: true, pending: [...current.pending] });
	}

	unpin(projectId: string, laneId: string): void {
		const current = this.read(projectId, laneId);
		if (!current) return;
		this.write(projectId, laneId, { pinned: false, pending: [] });
	}

	toggle(projectId: string, laneId: string): boolean {
		if (this.isPinned(projectId, laneId)) {
			this.unpin(projectId, laneId);
			return false;
		}
		this.pin(projectId, laneId);
		return true;
	}

	/**
	 * Accoda un evento remoto alla corsia fissata. Se la corsia non e' fissata
	 * l'evento segue il percorso normale e qui non entra nulla.
	 */
	enqueue(
		projectId: string,
		laneId: string,
		item: Omit<PendingSurface, 'key' | 'receivedAt'> & { receivedAt?: number }
	): PendingSurface | null {
		const current = this.read(projectId, laneId);
		if (!current?.pinned) return null;
		const entry: PendingSurface = {
			...item,
			key: pendingKey(item),
			receivedAt: item.receivedAt ?? Date.now()
		};
		const pending = current.pending.filter((existing) => existing.key !== entry.key);
		pending.push(entry);
		while (pending.length > MAX_PENDING_SURFACES) pending.shift();
		this.write(projectId, laneId, { pinned: true, pending });
		return entry;
	}

	/**
	 * Apertura singola senza sblocco: toglie dalla lista l'elemento indicato
	 * (o l'ultimo) e lo restituisce, lasciando la colonna fissata.
	 */
	openOne(projectId: string, laneId: string, key?: string): PendingSurface | null {
		const current = this.read(projectId, laneId);
		if (!current?.pinned || current.pending.length === 0) return null;
		const index = key === undefined
			? current.pending.length - 1
			: current.pending.findIndex((item) => item.key === key);
		if (index < 0) return null;
		const [opened] = current.pending.splice(index, 1);
		this.write(projectId, laneId, { pinned: true, pending: [...current.pending] });
		return opened;
	}

	/**
	 * Ripresa automatica esplicita: sblocca la colonna e restituisce l'ultima
	 * anteprima in attesa (se c'e'), scartando le precedenti.
	 */
	resume(projectId: string, laneId: string): PendingSurface | null {
		const current = this.read(projectId, laneId);
		if (!current) return null;
		const latest = current.pending.length > 0 ? current.pending[current.pending.length - 1] : null;
		this.write(projectId, laneId, { pinned: false, pending: [] });
		return latest;
	}

	clearPending(projectId: string, laneId: string): void {
		const current = this.read(projectId, laneId);
		if (!current) return;
		this.write(projectId, laneId, { pinned: current.pinned, pending: [] });
	}

	reset(): void {
		for (const key of Object.keys(this.lanes)) delete this.lanes[key];
	}
}
