/**
 * Confronto in sola lettura di uno stesso file su due copie dello stesso
 * progetto (R-MI-97, S72).
 *
 * Regole pure, senza Tauri ne' DOM: si confrontano due letture autorizzate
 * dello stesso percorso relativo, mai buffer non salvati. Se il ramo differisce
 * o il nome e' ambiguo per maiuscole serve una scelta esplicita; assenza e
 * accesso negato restano due esiti distinti.
 */

export type CompareFileState =
	| 'ok'
	| 'case'
	| 'ambiguous'
	| 'missing'
	| 'denied'
	| 'binary'
	| 'too_large'
	| 'invalid'
	| 'error';

/** Forma restituita da `compare_file_side` (src-tauri/src/copy_compare.rs). */
export interface CompareServerSide {
	state: string;
	resolved?: string | null;
	variants?: readonly string[];
	content?: string | null;
	size?: number | null;
	message?: string | null;
}

export interface CompareCopyInfo {
	projectId: string;
	/** Macchina del collegamento, oppure `local`. */
	machineId: string;
	name: string;
	local: boolean;
	online: boolean;
	/** Cartella della copia su cui si legge il percorso relativo. */
	projectPath: string;
	/** Buffer noti non salvati per quella cartella; assente = non noto. */
	dirtyFiles?: readonly string[];
}

export interface CompareSide {
	copy: CompareCopyInfo;
	/** Percorso richiesto (prima di un'eventuale scelta esplicita). */
	requestedRel: string;
	state: CompareFileState;
	/** Percorso effettivo unico; per `ambiguous` e' null finche' non si sceglie. */
	resolved: string | null;
	variants: string[];
	content: string | null;
	size: number | null;
	/** Ramo corrente della copia, `null` se non determinato. */
	branch: string | null;
	/** Vero solo quando il buffer non salvato di questo file e' noto. */
	dirty: boolean;
	/** Dettaglio tecnico per il registro, non mostrato come percorso assoluto. */
	detail: string | null;
}

export interface ComparePlan {
	/** Entrambe le letture sono pronte e la scelta esplicita e' stata data. */
	canCompare: boolean;
	branchDiffers: boolean;
	branchUnknown: boolean;
	/** Serve la conferma esplicita per rami diversi o non determinati. */
	requiresBranchAck: boolean;
	/** Almeno una parte e' `case` o `ambiguous`: serve scegliere il percorso. */
	requiresVariantChoice: boolean;
	/** Una parte non ha contenuto leggibile (assente, negato, binario...). */
	blocked: boolean;
}

const KNOWN_STATES: ReadonlySet<string> = new Set([
	'ok', 'case', 'ambiguous', 'missing', 'denied', 'binary', 'too_large', 'invalid', 'error'
]);

function normalizeSlashes(path: string): string {
	return path.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
}

/**
 * Valida il percorso relativo scelto dall'utente nell'albero: niente radici,
 * `..`, drive o byte nulli. Restituisce la forma con `/`, oppure null.
 */
export function validateRelativePath(rel: string): string | null {
	if (typeof rel !== 'string' || rel.includes('\0')) return null;
	const normalized = normalizeSlashes(rel.trim());
	if (!normalized || normalized.startsWith('/')) return null;
	const segments = normalized.split('/');
	for (const segment of segments) {
		if (!segment || segment === '.' || segment === '..' || segment.includes(':')) return null;
	}
	return segments.join('/');
}

/** Vero se il percorso scelto ha un buffer noto non salvato in `dirtyFiles`. */
export function isDirtyRelative(rel: string, dirtyFiles: readonly string[] | undefined): boolean {
	if (!dirtyFiles || dirtyFiles.length === 0) return false;
	const wanted = normalizeSlashes(rel).toLowerCase();
	return dirtyFiles.some((candidate) => normalizeSlashes(candidate).toLowerCase() === wanted);
}

export function normalizeServerState(raw: string): CompareFileState {
	return KNOWN_STATES.has(raw) ? (raw as CompareFileState) : 'error';
}

/** Un errore di invocazione (macchina spenta, permesso, I/O) diventa uno stato. */
export function stateFromError(error: unknown): { state: CompareFileState; detail: string } {
	const text = error instanceof Error ? error.message : String(error ?? '');
	const lower = text.toLowerCase();
	if (lower.includes('permission_denied') || lower.includes('permission denied') || lower.includes('access denied') || lower.includes('path_outside_roots')) {
		return { state: 'denied', detail: text };
	}
	return { state: 'error', detail: text };
}

/** Costruisce lo stato di una parte dalla risposta del backend e dal ramo letto. */
export function sideFromServer(
	copy: CompareCopyInfo,
	requestedRel: string,
	server: CompareServerSide | null,
	branch: string | null,
	error?: unknown
): CompareSide {
	if (error !== undefined || server === null) {
		const classified = stateFromError(error ?? 'Lettura non riuscita');
		return {
			copy,
			requestedRel,
			state: classified.state,
			resolved: null,
			variants: [],
			content: null,
			size: null,
			branch: branch?.trim() || null,
			dirty: isDirtyRelative(requestedRel, copy.dirtyFiles),
			detail: classified.detail
		};
	}
	const state = normalizeServerState(server.state);
	const resolved = server.resolved?.trim() || null;
	const variants = [...new Set((server.variants ?? []).map((value) => value.trim()).filter(Boolean))];
	const actualRel = state === 'ok' && resolved ? resolved : requestedRel;
	return {
		copy,
		requestedRel,
		state,
		resolved,
		variants,
		content: state === 'ok' ? (server.content ?? null) : null,
		size: typeof server.size === 'number' ? server.size : null,
		branch: branch?.trim() || null,
		dirty: isDirtyRelative(actualRel, copy.dirtyFiles),
		detail: server.message?.trim() || null
	};
}

/** La copia e' leggibile in questo momento? Una copia offline non si interroga. */
export function copyReachable(copy: CompareCopyInfo): boolean {
	return copy.local || copy.online;
}

/**
 * Decide se il confronto puo' partire e quali scelte esplicite mancano.
 * Non deduce mai un ramo uguale quando non e' noto.
 */
export function comparePlan(left: CompareSide | null, right: CompareSide | null, branchAcknowledged = false): ComparePlan {
	const branchDiffers = Boolean(left?.branch && right?.branch && left.branch !== right.branch);
	const branchUnknown = !left?.branch || !right?.branch;
	const requiresBranchAck = branchDiffers || branchUnknown;
	const requiresVariantChoice = left?.state === 'case' || left?.state === 'ambiguous'
		|| right?.state === 'case' || right?.state === 'ambiguous';
	const blocked = !left || !right || left.state !== 'ok' || right.state !== 'ok';
	const canCompare = !blocked && !requiresVariantChoice && (!requiresBranchAck || branchAcknowledged);
	return { canCompare, branchDiffers, branchUnknown, requiresBranchAck, requiresVariantChoice, blocked };
}

/** Percorsi selezionabili per una parte con nome ambiguo o con maiuscole diverse. */
export function variantChoices(side: CompareSide): string[] {
	if (side.variants.length > 0) return side.variants;
	return side.resolved ? [side.resolved] : [];
}
