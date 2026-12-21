/**
 * Anteprime e diagrammi prodotti su un'altra macchina (R-MI-77, D-C2, F1/F2).
 *
 * La macchina che esegue pubblica l'evento di superficie; questa finestra lo
 * riceve gia' con il nome della macchina (`link:surface-event`) e qui si
 * traduce in un evento instradabile:
 *
 * - `project_id` nei payload e' l'id del progetto **sulla macchina che esegue**
 *   (`OMP_PROJECT_ID`, l'id dell'host), mentre questa finestra rappresenta la
 *   copia come `<macchina>::<id host>` (projects.svelte.ts). Senza rimappatura
 *   la risoluzione della corsia fallisce o, peggio, sceglie la corsia `main`
 *   del primo progetto locale: l'anteprima si aprirebbe nel progetto sbagliato.
 * - Se la copia non e' in barra l'evento si **scarta**. Indovinare e' peggio
 *   che non aprire: resta il popover «Gia' aperto» con l'apertura manuale.
 *
 * Modulo puro (niente Tauri): provato in `test/remote-surface-events.test.ts`.
 */

/** Gli eventi che aprono un pannello; stesso elenco di `SURFACE_EVENTS` in link/host.rs. */
export const SURFACE_EVENTS = ['preview://new', 'diagram://new'] as const;

export type SurfaceEventName = (typeof SURFACE_EVENTS)[number];

/**
 * I campi di un evento di superficie che servono all'instradamento: il resto
 * del payload (titolo, sorgente Mermaid, percorso del prototipo) resta com'e'.
 */
export interface SurfacePayload {
	id: string;
	title?: string;
	project_id?: string;
	lane_id?: string;
	cwd?: string;
	session_id?: string;
	file_path?: string;
	mermaid?: string;
	snapshot?: boolean;
	/** Studio Design: design da aprire nella corsia invece dell'anteprima. */
	design_id?: string;
	render?: boolean;
}

/** Payload di `link:surface-event` (host.rs, `surface_event_json`). */
export interface RemoteSurfaceEvent<P extends SurfacePayload = SurfacePayload> {
	machine: string;
	event: SurfaceEventName;
	payload: P;
}

/** Id della copia di un progetto vista da questa finestra: `<macchina>::<id host>`. */
export function copyProjectId(machine: string, hostProjectId: string): string {
	return `${machine}::${hostProjectId}`;
}

export function isSurfaceEvent(name: unknown): name is SurfaceEventName {
	return typeof name === 'string' && (SURFACE_EVENTS as readonly string[]).includes(name);
}

/**
 * Valida la forma di `link:surface-event`. L'allowlist si controlla qui e non
 * nel chiamante: un nome d'evento arbitrario arrivato dal link non deve poter
 * aprire un pannello (F18).
 */
export function parseRemoteSurfaceEvent(raw: unknown): RemoteSurfaceEvent | null {
	if (!raw || typeof raw !== 'object') return null;
	const value = raw as { machine?: unknown; event?: unknown; payload?: unknown };
	if (typeof value.machine !== 'string' || !value.machine.trim()) return null;
	if (!isSurfaceEvent(value.event)) return null;
	if (!value.payload || typeof value.payload !== 'object' || Array.isArray(value.payload)) return null;
	const payload = value.payload as SurfacePayload;
	if (typeof payload.id !== 'string' || !payload.id) return null;
	return { machine: value.machine, event: value.event, payload };
}

/**
 * Rimappa `project_id` sull'id della copia di questa finestra. `null` quando
 * la copia non e' nota: l'evento non si apre nel primo progetto che capita.
 */
export function mapRemoteSurfaceEvent<P extends SurfacePayload>(
	machine: string,
	payload: P,
	knownProjectIds: ReadonlySet<string>
): (P & { project_id: string }) | null {
	const hostProjectId = typeof payload.project_id === 'string' ? payload.project_id.trim() : '';
	if (!machine || !hostProjectId) return null;
	const copyId = copyProjectId(machine, hostProjectId);
	if (!knownProjectIds.has(copyId)) return null;
	return { ...payload, project_id: copyId };
}
