/**
 * Interruttori di ritorno ai percorsi precedenti del piano Prestazioni (D-P5).
 *
 * Chiave `perfLegacy` di `settings.json`, non esposta nelle Impostazioni: un
 * valore `true` riporta l'intervento al comportamento di prima, qui e nel
 * backend (`src-tauri/src/perf_flags.rs`). Servono per una Nightly, poi si
 * tolgono insieme al percorso vecchio.
 */

export const PERF_LEGACY_FLAGS = [
	'gix',
	'gitWatch',
	'linkPush',
	'linkDirect',
	'sessionPriority',
	'sessionReuse',
	'tailTranscript',
	'previewPrecompile'
] as const;

export type PerfLegacyFlag = (typeof PERF_LEGACY_FLAGS)[number];

let active: ReadonlySet<PerfLegacyFlag> = new Set();

/** Vero quando l'utente ha chiesto il percorso precedente per `flag`. */
export function perfLegacy(flag: PerfLegacyFlag): boolean {
	return active.has(flag);
}

export function parsePerfLegacy(raw: unknown): Set<PerfLegacyFlag> {
	const out = new Set<PerfLegacyFlag>();
	if (!raw || typeof raw !== 'object') return out;
	const record = raw as Record<string, unknown>;
	for (const flag of PERF_LEGACY_FLAGS) if (record[flag] === true) out.add(flag);
	return out;
}

/** Applica gli interruttori letti dallo stesso store usato dal backend. */
export function applyPerfLegacy(raw: unknown): void {
	active = parsePerfLegacy(raw);
}
