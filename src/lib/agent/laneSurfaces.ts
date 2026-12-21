// Gestore deterministico delle superfici centrali per corsia (Editor, Diagrammi, Anteprime, Browser).
//
// Invarianti del Gate R27 / PLAN W06:
// 1. Lo stato della superficie centrale (quale pannello e' aperto e quali dati mostra)
//    e' correlato e confinato alla singola corsia (`projectId` + `laneId`).
// 2. Un evento generato da un agente in worktree o background non altera la superficie
//    della corsia attiva: si memorizza nella corsia di destinazione e compare
//    istantaneamente quando l'utente vi commuta.
// 3. Target incerto o ambiguo rifiuta il cambio superficie per salvaguardare il lavoro.

import {
	resolveTargetLane,
	type LaneEventTarget,
	type LaneResolutionContext,
	type LaneResolutionResult
} from './laneRouting.ts';

export type LaneCenterSurface = 'editor' | 'diagram' | 'preview' | 'browser' | 'design';

export interface LaneDiagramPayload {
	id: string;
	title: string;
	mermaid: string;
	cwd: string;
	session_id: string;
	lane_id?: string;
	project_id?: string;
}

export interface LanePreviewPayload {
	id: string;
	title: string;
	file_path: string;
	cwd: string;
	session_id: string;
	lane_id?: string;
	project_id?: string;
	snapshot?: boolean;
	/** Studio Design: il render (o la notifica) appartiene a questo design. */
	design_id?: string;
	/** `false`: solo notifica di una nuova versione, nessun render. */
	render?: boolean;
}

export interface LaneSurfaceState {
	surface: LaneCenterSurface;
	diagramPayload: LaneDiagramPayload | null;
	/** Macchina che ha prodotto il diagramma; `null` per dati storici o locali. */
	diagramOrigin?: string | null;
	previewFile: string | null;
	previewTitle?: string | null;
	/** Macchina che ha prodotto l'anteprima; `null` per dati storici o locali. */
	previewOrigin?: string | null;
	previewRevision: number;
	/** Studio Design: design aperto nella corsia (SD-001, ritmo rapido). */
	designId: string | null;
	/** Cresce a ogni versione annunciata: la superficie rilegge l'archivio. */
	designRevision: number;
}

export function surfaceKey(projectId: string, laneId: string): string {
	return `${projectId.trim().toLowerCase()}::${laneId.trim().toLowerCase()}`;
}

export function createDefaultLaneSurface(): LaneSurfaceState {
	return {
		surface: 'editor',
		diagramPayload: null,
		diagramOrigin: null,
		previewFile: null,
		previewTitle: null,
		previewOrigin: null,
		previewRevision: 0,
		designId: null,
		designRevision: 0
	};
}

export class LaneSurfaceManager {
	// Il contenitore arriva dal costruttore invece di un campo `$state` nella
	// sottoclasse: il campo di classe della base diventerebbe una proprieta'
	// propria dell'istanza e oscurerebbe l'accessor reattivo, lasciando la UI
	// ferma (anteprime e diagrammi impossibili da chiudere).
	protected readonly surfaces: Record<string, LaneSurfaceState>;
	protected readonly browserTabCounts: Record<string, number>;
	/**
	 * Contatore delle mutazioni. L'effetto che pubblica i file aperti
	 * (IMP-011) legge il contatore per accorgersi di una superficie creata
	 * su una chiave che prima non esisteva: leggere una chiave assente non
	 * registra una dipendenza, quindi senza questo l'anteprima appena aperta
	 * non arrivava all'altra macchina.
	 */
	protected readonly revisionState: { value: number };

	constructor(
		surfaces: Record<string, LaneSurfaceState> = {},
		browserTabCounts: Record<string, number> = {},
		revisionState: { value: number } = { value: 0 }
	) {
		this.surfaces = surfaces;
		this.browserTabCounts = browserTabCounts;
		this.revisionState = revisionState;
	}

	/** Versione reattiva delle superfici: cambia a ogni mutazione. */
	get version(): number {
		return this.revisionState.value;
	}

	private touch(): void {
		this.revisionState.value += 1;
	}

	getLaneSurface(projectId: string, laneId: string): LaneSurfaceState {
		const key = surfaceKey(projectId, laneId);
		return this.surfaces[key] ?? createDefaultLaneSurface();
	}

	setLaneSurface(projectId: string, laneId: string, surface: LaneCenterSurface): void {
		const key = surfaceKey(projectId, laneId);
		const current = this.getLaneSurface(projectId, laneId);
		this.surfaces[key] = {
			...current,
			surface
		};
		this.touch();
	}

	setLaneDiagram(
		projectId: string,
		laneId: string,
		payload: LaneDiagramPayload,
		origin?: string | null
	): void {
		const key = surfaceKey(projectId, laneId);
		const current = this.getLaneSurface(projectId, laneId);
		this.surfaces[key] = {
			...current,
			surface: 'diagram',
			diagramPayload: payload,
			diagramOrigin: origin ?? null,
			previewFile: null,
			previewTitle: current.previewTitle ?? null,
			previewOrigin: current.previewOrigin ?? null,
			previewRevision: current.previewRevision ?? 0
		};
		this.touch();
	}

	setLanePreview(
		projectId: string,
		laneId: string,
		filePath: string,
		options: { title?: string | null; origin?: string | null } = {}
	): void {
		const key = surfaceKey(projectId, laneId);
		const current = this.getLaneSurface(projectId, laneId);
		this.surfaces[key] = {
			...current,
			surface: 'preview',
			diagramPayload: null,
			diagramOrigin: null,
			previewFile: filePath,
			previewTitle: options.title ?? null,
			previewOrigin: options.origin ?? null,
			previewRevision: (current.previewRevision ?? 0) + 1
		};
		this.touch();
	}

	/** Il design scelto dall'utente nella superficie: non riapre ne' rilegge. */
	rememberLaneDesign(projectId: string, laneId: string, designId: string): void {
		const key = surfaceKey(projectId, laneId);
		const current = this.getLaneSurface(projectId, laneId);
		if (current.designId === designId) return;
		this.surfaces[key] = { ...current, designId };
		this.touch();
	}

	/** Apre Studio Design sulla corsia; `designId` null tiene il design gia' scelto. */
	setLaneDesign(projectId: string, laneId: string, designId: string | null): void {
		const key = surfaceKey(projectId, laneId);
		const current = this.getLaneSurface(projectId, laneId);
		this.surfaces[key] = {
			...current,
			surface: 'design',
			designId: designId ?? current.designId ?? null,
			designRevision: (current.designRevision ?? 0) + 1
		};
		this.touch();
	}

	setLaneBrowser(projectId: string, laneId: string): void {
		const key = surfaceKey(projectId, laneId);
		const current = this.getLaneSurface(projectId, laneId);
		this.surfaces[key] = {
			...current,
			surface: 'browser'
		};
		this.touch();
	}

	closeLaneSurface(projectId: string, laneId: string): void {
		const key = surfaceKey(projectId, laneId);
		const current = this.getLaneSurface(projectId, laneId);
		this.surfaces[key] = {
			...current,
			surface: 'editor'
		};
		this.touch();
	}

	syncBrowserTabCount(
		projectId: string,
		laneId: string,
		tabCount: number,
		isEditorActive: boolean
	): void {
		const key = surfaceKey(projectId, laneId);
		const prevCount = this.browserTabCounts[key] ?? 0;
		this.browserTabCounts[key] = tabCount;

		// Se le tab passano da 0 a > 0 e non c'e' il task editor attivo, apri il browser nella corsia
		if (tabCount > 0 && prevCount === 0 && !isEditorActive) {
			this.setLaneBrowser(projectId, laneId);
		}
	}

	routeDiagramEvent(
		payload: LaneDiagramPayload,
		context: LaneResolutionContext,
		origin?: string | null
	): { handled: boolean; targetProjectId?: string; targetLaneId?: string; isAmbiguous?: boolean } {
		const target: LaneEventTarget = {
			projectId: payload.project_id ?? null,
			laneId: payload.lane_id ?? null,
			cwd: payload.cwd || null,
			sessionId: payload.session_id || null
		};

		const resolution: LaneResolutionResult = resolveTargetLane(target, context);
		if (!resolution.matched || !resolution.projectId || !resolution.laneId) {
			return { handled: false, isAmbiguous: resolution.isAmbiguous };
		}

		this.setLaneDiagram(resolution.projectId, resolution.laneId, payload, origin);
		return {
			handled: true,
			targetProjectId: resolution.projectId,
			targetLaneId: resolution.laneId
		};
	}

	routePreviewEvent(
		payload: LanePreviewPayload,
		context: LaneResolutionContext,
		origin?: string | null
	): { handled: boolean; targetProjectId?: string; targetLaneId?: string; isAmbiguous?: boolean } {
		const target: LaneEventTarget = {
			projectId: payload.project_id ?? null,
			laneId: payload.lane_id ?? null,
			cwd: payload.cwd || null,
			sessionId: payload.session_id || null
		};

		const resolution: LaneResolutionResult = resolveTargetLane(target, context);
		if (!resolution.matched || !resolution.projectId || !resolution.laneId) {
			return { handled: false, isAmbiguous: resolution.isAmbiguous };
		}

		if (payload.design_id) {
			this.setLaneDesign(resolution.projectId, resolution.laneId, payload.design_id);
		} else {
			this.setLanePreview(resolution.projectId, resolution.laneId, payload.file_path, {
				title: payload.title ?? null,
				origin: origin ?? null
			});
		}
		return {
			handled: true,
			targetProjectId: resolution.projectId,
			targetLaneId: resolution.laneId
		};
	}
}
