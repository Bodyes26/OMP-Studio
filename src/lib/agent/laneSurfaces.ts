// Gestore deterministico delle schede di superficie per corsia (Diagrammi, Anteprime, Design).
//
// Invarianti del Gate R27 / PLAN W06:
// 1. Lo stato delle superfici centrali (quali schede sono aperte e quale e' scelta)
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

/**
 * Scheda di una superficie accanto ai file. La chiave e' stabile per tutta la
 * vita della scheda (il design scelto puo' cambiare senza rimontare la tela).
 */
export type SurfaceTab =
	| {
			key: string;
			kind: 'preview';
			filePath: string;
			title: string | null;
			/** Macchina che ha prodotto l'anteprima; `null` per dati storici o locali. */
			origin: string | null;
			/** Cresce a ogni riapertura: il viewer rilegge il file. */
			revision: number;
	  }
	| {
			key: string;
			kind: 'design';
			/**
			 * Studio Design (SD-033): una scheda per design. `null` e' la scheda in
			 * attesa (`/design` da solo, o progetto ancora senza design): la superficie
			 * le assegna un design con `rememberLaneDesign`.
			 */
			designId: string | null;
			title: string | null;
			/** Cresce a ogni versione annunciata: la superficie rilegge l'archivio. */
			revision: number;
	  }
	| {
			key: string;
			kind: 'diagram';
			payload: LaneDiagramPayload;
			/** Macchina che ha prodotto il diagramma; `null` per dati storici o locali. */
			origin: string | null;
			/** Ultimo diagramma disegnato senza errori: resta visibile se il successivo e' rotto (ANT-013). */
			lastValid: LaneDiagramPayload | null;
	  };

export interface LaneSurfaceState {
	/** Schede di superficie, in ordine di apertura; stanno dopo quelle dei file. */
	tabs: SurfaceTab[];
	/** Scheda di superficie scelta; `null` mostra il file attivo della corsia. */
	active: string | null;
}

export function surfaceKey(projectId: string, laneId: string): string {
	return `${projectId.trim().toLowerCase()}::${laneId.trim().toLowerCase()}`;
}

export function createDefaultLaneSurface(): LaneSurfaceState {
	return { tabs: [], active: null };
}

/**
 * La scheda di superficie a video, `null` se si vede il file. Senza file da
 * mostrare vale la prima scheda rimasta: chiudere l'ultimo file non lascia il
 * centro vuoto.
 */
export function activeSurfaceTab(state: LaneSurfaceState, hasFile: boolean): SurfaceTab | null {
	return state.tabs.find((tab) => tab.key === state.active) ?? (hasFile ? null : (state.tabs[0] ?? null));
}

export class LaneSurfaceManager {
	// Il contenitore arriva dal costruttore invece di un campo `$state` nella
	// sottoclasse: il campo di classe della base diventerebbe una proprieta'
	// propria dell'istanza e oscurerebbe l'accessor reattivo, lasciando la UI
	// ferma (anteprime e diagrammi impossibili da chiudere).
	protected readonly surfaces: Record<string, LaneSurfaceState>;
	/**
	 * Contatore delle mutazioni. L'effetto che pubblica i file aperti
	 * (IMP-011) legge il contatore per accorgersi di una superficie creata
	 * su una chiave che prima non esisteva: leggere una chiave assente non
	 * registra una dipendenza, quindi senza questo l'anteprima appena aperta
	 * non arrivava all'altra macchina.
	 */
	protected readonly revisionState: { value: number };
	private sequence = 0;

	constructor(
		surfaces: Record<string, LaneSurfaceState> = {},
		revisionState: { value: number } = { value: 0 }
	) {
		this.surfaces = surfaces;
		this.revisionState = revisionState;
	}

	/** Versione reattiva delle superfici: cambia a ogni mutazione. */
	get version(): number {
		return this.revisionState.value;
	}

	getLaneSurface(projectId: string, laneId: string): LaneSurfaceState {
		const key = surfaceKey(projectId, laneId);
		return this.surfaces[key] ?? createDefaultLaneSurface();
	}

	private write(projectId: string, laneId: string, state: LaneSurfaceState): void {
		this.surfaces[surfaceKey(projectId, laneId)] = state;
		this.revisionState.value += 1;
	}

	private newTabKey(): string {
		this.sequence += 1;
		return `surface-${this.sequence}`;
	}

	/** Sostituisce la scheda con la stessa chiave o l'aggiunge in coda, e la attiva. */
	private openTab(projectId: string, laneId: string, tab: SurfaceTab): void {
		const { tabs } = this.getLaneSurface(projectId, laneId);
		const exists = tabs.some((entry) => entry.key === tab.key);
		this.write(projectId, laneId, {
			tabs: exists ? tabs.map((entry) => (entry.key === tab.key ? tab : entry)) : [...tabs, tab],
			active: tab.key
		});
	}

	/** Sceglie una scheda di superficie; `null` torna al file. */
	activateSurface(projectId: string, laneId: string, tabKey: string | null): void {
		const current = this.getLaneSurface(projectId, laneId);
		if (current.active === tabKey) return;
		this.write(projectId, laneId, { ...current, active: tabKey });
	}

	/** Chiude una scheda; se era quella scelta passa alla vicina di destra, poi di sinistra. */
	closeSurface(projectId: string, laneId: string, tabKey: string): void {
		const current = this.getLaneSurface(projectId, laneId);
		const index = current.tabs.findIndex((tab) => tab.key === tabKey);
		if (index < 0) return;
		const tabs = current.tabs.filter((tab) => tab.key !== tabKey);
		const active = current.active === tabKey ? ((tabs[index] ?? tabs[index - 1])?.key ?? null) : current.active;
		this.write(projectId, laneId, { tabs, active });
	}

	/** «Chiudi gli altri» / «Chiudi tutti»: resta solo la scheda indicata, scelta. */
	closeOtherSurfaces(projectId: string, laneId: string, keep: string | null): void {
		const current = this.getLaneSurface(projectId, laneId);
		const tabs = current.tabs.filter((tab) => tab.key === keep);
		this.write(projectId, laneId, { tabs, active: tabs[0]?.key ?? null });
	}

	setLaneDiagram(
		projectId: string,
		laneId: string,
		payload: LaneDiagramPayload,
		origin?: string | null
	): void {
		const current = this.getLaneSurface(projectId, laneId).tabs.find((tab) => tab.kind === 'diagram');
		this.openTab(projectId, laneId, {
			key: current?.key ?? this.newTabKey(),
			kind: 'diagram',
			payload,
			origin: origin ?? null,
			lastValid: current?.lastValid ?? null
		});
	}

	/** La Lavagna ha disegnato il diagramma. */
	markDiagramValid(projectId: string, laneId: string, payload: LaneDiagramPayload): void {
		const current = this.getLaneSurface(projectId, laneId);
		const tab = current.tabs.find((entry) => entry.kind === 'diagram');
		if (!tab || tab.lastValid?.id === payload.id) return;
		this.write(projectId, laneId, {
			...current,
			tabs: current.tabs.map((entry) => (entry === tab ? { ...tab, lastValid: payload } : entry))
		});
	}

	/** Riaprire lo stesso file riattiva la sua scheda e la fa rileggere. */
	setLanePreview(
		projectId: string,
		laneId: string,
		filePath: string,
		options: { title?: string | null; origin?: string | null } = {}
	): void {
		const path = filePath.replace(/\\/g, '/');
		const current = this.getLaneSurface(projectId, laneId).tabs.find(
			(tab) => tab.kind === 'preview' && tab.filePath.replace(/\\/g, '/') === path
		);
		const previous = current?.kind === 'preview' ? current : null;
		this.openTab(projectId, laneId, {
			key: previous?.key ?? this.newTabKey(),
			kind: 'preview',
			filePath: previous?.filePath ?? filePath,
			title: options.title || previous?.title || null,
			origin: options.origin ?? null,
			revision: (previous?.revision ?? 0) + 1
		});
	}

	/**
	 * La superficie dice quale design mostra e come si chiama: la scheda lo
	 * ricorda, senza riaprire ne' rileggere. Una scheda non cambia design; quella
	 * in attesa che risolve su un design gia' aperto lascia il posto all'altra,
	 * per non averne due.
	 */
	rememberLaneDesign(projectId: string, laneId: string, tabKey: string, designId: string, title?: string): void {
		const current = this.getLaneSurface(projectId, laneId);
		const tab = current.tabs.find((entry) => entry.key === tabKey);
		if (tab?.kind !== 'design' || (tab.designId !== null && tab.designId !== designId)) return;
		const twin = current.tabs.find((entry) => entry !== tab && entry.kind === 'design' && entry.designId === designId);
		if (twin) {
			this.write(projectId, laneId, {
				tabs: current.tabs.filter((entry) => entry !== tab),
				active: current.active === tab.key ? twin.key : current.active
			});
			return;
		}
		const name = title ?? tab.title;
		if (tab.designId === designId && tab.title === name) return;
		this.write(projectId, laneId, {
			...current,
			tabs: current.tabs.map((entry) => (entry === tab ? { ...tab, designId, title: name } : entry))
		});
	}

	/**
	 * Apre la scheda di un design, o quella in attesa se `designId` e' null: il
	 * design aggiornato per ultimo lo conosce solo la superficie, che legge
	 * l'archivio. La scheda in attesa diventa quella del primo design che arriva.
	 */
	setLaneDesign(projectId: string, laneId: string, designId: string | null, title?: string | null): void {
		const designs = this.getLaneSurface(projectId, laneId).tabs.filter((tab) => tab.kind === 'design');
		const current =
			(designId ? designs.find((tab) => tab.designId === designId) : undefined) ??
			designs.find((tab) => tab.designId === null);
		this.openTab(projectId, laneId, {
			key: current?.key ?? this.newTabKey(),
			kind: 'design',
			designId,
			// L'estensione annuncia «Studio Design · Nome»: sulla scheda sta il nome.
			title: title?.replace(/^Studio Design · /, '') || current?.title || null,
			revision: (current?.revision ?? 0) + 1
		});
	}

	private routeLaneEventTarget(
		payload: LaneDiagramPayload | LanePreviewPayload,
		context: LaneResolutionContext
	): { ok: true; projectId: string; laneId: string } | { ok: false; isAmbiguous?: boolean } {
		const target: LaneEventTarget = {
			projectId: payload.project_id ?? null,
			laneId: payload.lane_id ?? null,
			cwd: payload.cwd || null,
			sessionId: payload.session_id || null
		};
		const resolution: LaneResolutionResult = resolveTargetLane(target, context);
		if (!resolution.matched || !resolution.projectId || !resolution.laneId) {
			return { ok: false, isAmbiguous: resolution.isAmbiguous };
		}
		return { ok: true, projectId: resolution.projectId, laneId: resolution.laneId };
	}

	routeDiagramEvent(
		payload: LaneDiagramPayload,
		context: LaneResolutionContext,
		origin?: string | null
	): { handled: boolean; targetProjectId?: string; targetLaneId?: string; isAmbiguous?: boolean } {
		const resolved = this.routeLaneEventTarget(payload, context);
		if (!resolved.ok) return { handled: false, isAmbiguous: resolved.isAmbiguous };

		this.setLaneDiagram(resolved.projectId, resolved.laneId, payload, origin);
		return {
			handled: true,
			targetProjectId: resolved.projectId,
			targetLaneId: resolved.laneId
		};
	}

	routePreviewEvent(
		payload: LanePreviewPayload,
		context: LaneResolutionContext,
		origin?: string | null
	): { handled: boolean; targetProjectId?: string; targetLaneId?: string; isAmbiguous?: boolean } {
		const resolved = this.routeLaneEventTarget(payload, context);
		if (!resolved.ok) return { handled: false, isAmbiguous: resolved.isAmbiguous };

		if (payload.design_id) {
			this.setLaneDesign(resolved.projectId, resolved.laneId, payload.design_id, payload.title);
		} else {
			this.setLanePreview(resolved.projectId, resolved.laneId, payload.file_path, {
				title: payload.title ?? null,
				origin: origin ?? null
			});
		}
		return {
			handled: true,
			targetProjectId: resolved.projectId,
			targetLaneId: resolved.laneId
		};
	}
}
