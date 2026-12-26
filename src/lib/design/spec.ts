// Specifica di un design approvato (SD-009, SD-010, SD-011).
//
// Una riga per cosa da realizzare, congelata insieme alla versione in
// `studio/spec.json`. L'agente la scrive e ne riporta l'esito; escludere una
// riga e confermare la specifica spettano solo all'utente.
export const SPEC_FILE = 'studio/spec.json';

export const SPEC_KINDS = ['element', 'state', 'size', 'shortcut', 'text', 'token', 'behavior'] as const;
export type SpecKind = (typeof SPEC_KINDS)[number];
export type SpecStatus = 'open' | 'met' | 'missing' | 'unverified';

export interface SpecRow {
	/** S-01, S-02…: stabile, non si riusa. */
	id: string;
	kind: SpecKind;
	text: string;
	/** Tavola del prototipo in cui si vede. */
	board?: string;
	status: SpecStatus;
	/** Dove e come e' stato verificato. */
	evidence?: string;
	/** Esclusa dall'utente. */
	excluded?: boolean;
}

export interface DesignSpec {
	/** Salvataggio congelato a cui la specifica si riferisce. */
	rev: string;
	confirmed: boolean;
	rows: SpecRow[];
	/** Immagine dell'app fornita per il confronto (nome nella cartella di Studio). */
	shot?: string;
}

export function parseSpec(text: string | undefined): DesignSpec | null {
	if (!text) return null;
	try {
		const spec = JSON.parse(text) as DesignSpec;
		return typeof spec?.rev === 'string' && Array.isArray(spec.rows) ? spec : null;
	} catch {
		return null;
	}
}

export const specText = (spec: DesignSpec): string => JSON.stringify(spec, null, 2) + '\n';

/** Righe che impediscono di dire «fatto». */
export function openRows(spec: DesignSpec): SpecRow[] {
	return spec.rows.filter((row) => !row.excluded && row.status !== 'met');
}

/** Righe nuove dell'agente: una riga gia' presente con lo stesso testo tiene id, esito ed esclusione. */
export function mergeRows(previous: readonly SpecRow[], next: ReadonlyArray<{ kind?: unknown; text?: unknown; board?: unknown }>): SpecRow[] {
	const known = new Map(previous.map((row) => [row.text, row]));
	let last = previous.reduce((max, row) => Math.max(max, Number(row.id.slice(2)) || 0), 0);
	const seen = new Set<string>();
	const rows: SpecRow[] = [];
	for (const item of next) {
		const text = String(item.text ?? '').replace(/\s+/g, ' ').trim();
		if (!text || seen.has(text)) continue;
		seen.add(text);
		const kind = SPEC_KINDS.find((k) => k === item.kind) ?? 'element';
		const board = typeof item.board === 'string' && item.board.trim() ? item.board.trim() : undefined;
		const old = known.get(text);
		rows.push({ ...(old ?? { id: `S-${String(++last).padStart(2, '0')}`, status: 'open' as const }), kind, text, ...(board ? { board } : {}) });
	}
	return rows;
}
