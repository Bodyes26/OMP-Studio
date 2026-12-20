/**
 * Ripresa dell'ultima sessione interrotta proposta nella Home (RAM-026).
 *
 * Il segnale e' il transcript persistito, non il titolo: si guarda l'ultimo
 * messaggio della conversazione (ignorando i record di servizio come
 * `session_exit`, usage e stato). Una richiesta dell'utente ancora senza
 * risposta, un giro di tool lasciato a meta' o un turno chiuso con
 * `stopReason: "aborted"` sono interruzioni; un turno concluso con `stop` o
 * `error` non deve proporre nulla. Una sessione senza messaggi non e' un
 * lavoro da riprendere e si salta per guardare quella precedente.
 */
import type { MachineId } from '#lib/backend/ipc.ts';
import type { SessionEntry } from './sessionsList.ts';

export const RESUME_INTERRUPTED_EVENT = 'studio-resume-interrupted';
/** Record in coda da leggere: bastano a superare i record di servizio finali. */
export const INTERRUPTED_TAIL_LIMIT = 20;

export interface ResumeInterruptedDetail {
	projectId: string;
	laneId: string;
	sessionId: string;
}

export interface InterruptedSessionInfo extends ResumeInterruptedDetail {
	title: string | null;
	prompt: string;
	/** Ultimo istante della conversazione interrotta, se il transcript lo porta. */
	interruptedAt: number | null;
}

export type SessionTailState = 'empty' | 'interrupted' | 'completed' | 'unknown';

export interface SessionTailVerdict {
	state: SessionTailState;
	/** Timestamp dell'ultimo messaggio di conversazione (ms epoch). */
	at: number | null;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as UnknownRecord)
		: null;
}

function timestampMs(value: unknown): number | null {
	if (typeof value === 'number' && Number.isFinite(value)) {
		// I transcript scrivono millisecondi; accetta anche secondi se un formato vecchio.
		return value < 100_000_000_000 ? value * 1000 : value;
	}
	if (typeof value === 'string' && value.trim()) {
		const parsed = Date.parse(value);
		return Number.isNaN(parsed) ? null : parsed;
	}
	return null;
}

function messageOf(record: UnknownRecord): UnknownRecord | null {
	if (typeof record.role === 'string') return record;
	const nested = asRecord(record.message);
	return nested && typeof nested.role === 'string' ? nested : null;
}

/**
 * Classifica la coda di un transcript storico restituito da
 * `read_historical_session_messages`. Non guarda titoli ne' nomi: solo
 * ruolo dell'ultimo messaggio e motivo di chiusura del turno.
 */
export function classifySessionTail(records: readonly unknown[]): SessionTailVerdict {
	for (let index = records.length - 1; index >= 0; index--) {
		const outer = asRecord(records[index]);
		if (!outer) continue;
		const message = messageOf(outer);
		if (!message) continue;
		const role = typeof message.role === 'string' ? message.role.toLowerCase() : '';
		if (role !== 'user' && role !== 'assistant' && role !== 'toolresult' && role !== 'tool') {
			continue;
		}
		const at = timestampMs(message.timestamp) ?? timestampMs(outer.timestamp);
		if (role === 'user' || role === 'toolresult' || role === 'tool') {
			return { state: 'interrupted', at };
		}
		const stop = typeof message.stopReason === 'string'
			? message.stopReason.replace(/[_\s-]/g, '').toLowerCase()
			: '';
		if (stop === 'aborted' || stop === 'tooluse') return { state: 'interrupted', at };
		if (
			stop === 'stop' ||
			stop === 'endturn' ||
			stop === 'length' ||
			stop === 'maxtokens' ||
			stop === 'error'
		) {
			return { state: 'completed', at };
		}
		const content = Array.isArray(message.content) ? message.content : [];
		if (content.some((part) => asRecord(part)?.type === 'toolCall')) {
			return { state: 'interrupted', at };
		}
		return { state: 'unknown', at };
	}
	return { state: 'empty', at: null };
}

export interface InterruptedSessionQuery {
	projectId: string;
	laneId: string;
	/** Cartella in cui vivono le sessioni della corsia (il `cwd` dell'agente). */
	projectPath: string;
	machineId: MachineId;
	knownWorktreePaths?: readonly string[];
	excludeSessionIds?: readonly (string | null | undefined)[];
	/** Una sessione ancora viva e al lavoro non e' un'interruzione. */
	isBusy?: (sessionId: string) => boolean;
}

export interface InterruptedSessionDeps {
	listSessions: (projectPath: string, machineId: MachineId) => Promise<SessionEntry[]>;
	readTail: (
		projectPath: string,
		sessionId: string,
		machineId: MachineId,
		knownWorktreePaths: readonly string[]
	) => Promise<readonly unknown[]>;
}

let defaultDepsPromise: Promise<InterruptedSessionDeps> | null = null;

function loadDefaultDeps(): Promise<InterruptedSessionDeps> {
	if (!defaultDepsPromise) {
		defaultDepsPromise = Promise.all([
			import('#lib/backend/ipc.ts'),
			import('./sessionsList.ts')
		])
			.then(([ipc, sessions]) => ({
				listSessions: sessions.fetchSessionsList,
				readTail: (
					projectPath: string,
					sessionId: string,
					machineId: MachineId,
					knownWorktreePaths: readonly string[]
				) =>
					ipc.invoke<readonly unknown[]>(
						'read_historical_session_messages',
						{
							projectPath,
							sessionId,
							knownWorktreePaths: [...knownWorktreePaths],
							tail: INTERRUPTED_TAIL_LIMIT
						},
						{ machine: machineId }
					)
			}))
			.catch((error) => {
				defaultDepsPromise = null;
				throw error;
			});
	}
	return defaultDepsPromise;
}

/**
 * Cerca la sessione piu' recente della corsia e la classifica. Se l'ultima
 * con messaggi e' conclusa non si ripiega su una piu' vecchia: «nessun
 * suggerimento a lavoro concluso». Le sessioni vuote (una chat appena
 * aperta) si saltano.
 */
export async function detectInterruptedSession(
	query: InterruptedSessionQuery,
	deps?: InterruptedSessionDeps
): Promise<InterruptedSessionInfo | null> {
	if (!query.projectPath) return null;
	let resolved: InterruptedSessionDeps;
	try {
		resolved = deps ?? (await loadDefaultDeps());
	} catch {
		return null;
	}
	const excluded = new Set(
		(query.excludeSessionIds ?? []).filter((id): id is string => typeof id === 'string' && id !== '')
	);
	let sessions: SessionEntry[];
	try {
		sessions = await resolved.listSessions(query.projectPath, query.machineId);
	} catch {
		return null;
	}
	const ordered = [...sessions].sort((left, right) => right.created_at - left.created_at);
	const knownWorktreePaths = query.knownWorktreePaths ?? [];
	for (const entry of ordered) {
		if (!entry?.id || excluded.has(entry.id)) continue;
		if (query.isBusy?.(entry.id)) return null;
		let tail: readonly unknown[];
		try {
			tail = await resolved.readTail(query.projectPath, entry.id, query.machineId, knownWorktreePaths);
		} catch {
			// Senza transcript non si puo' provare un'interruzione: niente suggerimenti a caso.
			return null;
		}
		const verdict = classifySessionTail(tail);
		if (verdict.state === 'empty') continue;
		if (verdict.state !== 'interrupted') return null;
		return {
			projectId: query.projectId,
			laneId: query.laneId,
			sessionId: entry.id,
			title: entry.title,
			prompt: entry.prompt ?? '',
			interruptedAt: verdict.at
		};
	}
	return null;
}

/**
 * Unico contratto col guscio: il clic non invia nulla e non tocca il composer;
 * segnala solo la sessione da riaprire.
 */
export function dispatchResumeInterrupted(
	detail: ResumeInterruptedDetail,
	target: EventTarget | undefined = typeof window !== 'undefined' ? window : undefined
): boolean {
	if (!target || typeof CustomEvent === 'undefined') return false;
	return target.dispatchEvent(new CustomEvent(RESUME_INTERRUPTED_EVENT, { detail }));
}
