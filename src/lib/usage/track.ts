/**
 * Conteggio dell'uso delle funzioni di Studio (USO-001…007).
 *
 * I gesti si sommano in memoria per chiave e partono a lotti verso
 * `usage_record`, che li aggiunge ai totali del giorno in `usage.db`. Solo
 * conteggi e solo su questo computer: niente testi, percorsi o argomenti.
 */
import { invoke } from '#lib/backend/ipc.ts';
import type { UsageFeature, UsageSource } from './catalog.ts';
import { noteCommandUse } from './commandUses.ts';

const FLUSH_DELAY_MS = 2000;

export interface UsageEntry {
	feature: UsageFeature;
	source: UsageSource;
	detail: string;
	project: string;
	count: number;
}

export interface UsageOptions {
	/** Variante del gesto: un identificativo di Studio, mai testo dell'utente. */
	detail?: string;
	source?: UsageSource;
	/** Percorso del progetto, se non e' quello aperto: se ne conserva solo il nome. */
	projectPath?: string | null;
}

let pending = new Map<string, UsageEntry>();
let flushTimer: number | null = null;
let activeProject = '';
let openBranches = 0;

/** Nome del progetto: uguale per le copie su macchine diverse, senza percorso. */
export function usageProjectName(path: string | null | undefined): string {
	return (path ?? '').split(/[\\/]/).filter(Boolean).pop()?.toLowerCase() ?? '';
}

/** Progetto aperto e rami vivi, tenuti aggiornati dalla finestra principale. */
export function setUsageContext(projectPath: string | null, branches: number): void {
	activeProject = usageProjectName(projectPath);
	openBranches = branches;
}

export function trackUsage(feature: UsageFeature, options: UsageOptions = {}): void {
	// Fuori dalla finestra (test) non si conta e non si tengono timer.
	if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') return;
	const source = options.source ?? (window.location?.pathname?.startsWith('/companion') ? 'companion' : 'main');
	const detail = options.detail ?? '';
	const project = options.projectPath === undefined ? activeProject : usageProjectName(options.projectPath);
	add({ feature, source, detail, project, count: 1 });
	if (flushTimer === null) flushTimer = window.setTimeout(flushUsage, FLUSH_DELAY_MS);
}

/** Un messaggio dell'utente; con piu' rami aperti conta anche l'uso in parallelo (USO-005). */
export function trackMessage(options: UsageOptions & { attachments?: boolean } = {}): void {
	trackUsage('chat_message', options);
	if (options.attachments) trackUsage('chat_attachment', options);
	if (openBranches > 1) trackUsage('branch_parallel', options);
}

/** Solo il nome del comando: `/btw testo` diventa `/btw`, un percorso non e' un comando. */
export function trackSlash(raw: string, source?: UsageSource): void {
	// Una skill ha fino a 64 caratteri, piu' `skill:`.
	const name = /^\/[a-z][\w:-]{0,70}(?=\s|$)/i.exec(raw.trim())?.[0];
	if (!name) return;
	noteCommandUse(name);
	trackUsage('chat_slash', { detail: name.toLowerCase(), source });
}

/** Comando in testa al messaggio e skill citate nella frase, da un testo gia' composto. */
export function trackSlashes(text: string, source?: UsageSource): void {
	const raw = text.trim();
	trackSlash(raw, source);
	for (const [skill] of raw.matchAll(/(?<=\s)\/skill:[\w:-]+(?=\s|$)/gi)) trackSlash(skill, source);
}

/** Combinazione normalizzata, senza il carattere scritto nei campi di testo. */
export function shortcutLabel(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key'>): string {
	return [
		event.ctrlKey && 'Ctrl',
		event.metaKey && 'Cmd',
		event.altKey && 'Alt',
		event.shiftKey && 'Shift',
		event.key.length === 1 ? event.key.toUpperCase() : event.key
	].filter(Boolean).join('+');
}

// Una risposta passa sempre dalla sessione, qualunque superficie la mandi: chi
// la inoltra lascia qui la provenienza e la sessione la ritira a invio riuscito.
const answerSources = new Map<string, UsageSource>();

export function noteAnswerSource(requestId: string, source: UsageSource): void {
	answerSources.set(requestId, source);
}

export function trackAnswer(requestId: string, outcome: 'answered' | 'dismissed' | 'timeout'): void {
	const source = answerSources.get(requestId);
	answerSources.delete(requestId);
	if (outcome === 'answered') trackUsage('ask_answered', { source });
	else if (outcome === 'timeout') trackUsage('ask_dismissed', { source: 'auto', detail: 'timeout' });
	else trackUsage('ask_dismissed', { source });
}

function add(entry: UsageEntry): void {
	const key = JSON.stringify([entry.feature, entry.source, entry.detail, entry.project]);
	const known = pending.get(key);
	if (known) known.count += entry.count;
	else pending.set(key, entry);
}

/** Scrive subito i conteggi in attesa; la vista lo chiama prima di leggere. */
export async function flushUsage(): Promise<void> {
	if (flushTimer !== null) {
		clearTimeout(flushTimer);
		flushTimer = null;
	}
	if (pending.size === 0) return;
	const batch = pending;
	pending = new Map();
	try {
		await invoke('usage_record', { entries: [...batch.values()] });
	} catch {
		// Il conteggio non deve disturbare il lavoro: si riprova col prossimo gesto.
		for (const entry of batch.values()) add(entry);
	}
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
	window.addEventListener('beforeunload', () => void flushUsage());
}
