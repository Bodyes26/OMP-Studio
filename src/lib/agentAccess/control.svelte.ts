/**
 * Chi conduce una conversazione (R-AGA-25…27) e cosa resta di un lavoro di un
 * client quando la sua sessione non e' piu' aperta (R-AGA-30).
 *
 * Il conduttore e' legato all'id di sessione, non alla corsia: la Principale
 * apre una sessione nuova per ogni task e il controllo non deve passare alla
 * conversazione dopo. Senza una voce conduce l'utente.
 */

import type { JobPreview, JobStatus } from './protocol.ts';

export interface SessionController {
	clientId: string;
	clientName: string;
}

/** Messaggio del client: in invio finche' Studio non ha consegnato. */
export interface ClientSend {
	key: string;
	text: string;
	state: 'sending' | 'sent';
}

export interface ControlEntry {
	/** `null`: conduce l'utente, che ha ripreso il controllo da `last`. */
	owner: SessionController | null;
	/** Ultimo client alla conduzione: a lui si comunica il passaggio. */
	last: SessionController;
	/** Progetto della conversazione: senza, il controllo non si verifica (R-AGA-25). */
	projectId: string | null;
	changedAt: number;
	/** Messaggi del client, con lo stato della consegna per i retry. */
	sends: ClientSend[];
}

export interface AgentJobRecord {
	jobId: string;
	clientId: string;
	clientName: string;
	/** Il client puo' condurre il lavoro: averlo chiesto non basta (R-AGA-25). */
	converses: boolean;
	/** Client che ha chiesto l'avvio in attesa di conferma sui file (R-AGA-04). */
	confirmationRequester?: string | null;
	/** Conferma precisa chiesta da quel client: una nuova conferma la sostituisce. */
	confirmationAttempt?: string | null;
	projectId: string;
	projectName: string;
	title: string;
	sessionId: string | null;
	laneId: string | null;
	status: JobStatus;
	reason: string;
	summary: string;
	previews: JobPreview[];
	files: string[];
	destinationReason: string | null;
	createdAt: number;
	lastProgressAt: number | null;
	finishedAt: number | null;
}

const CONTROL_KEY = 'omp-studio.agent-control.v1';
const RECORDS_KEY = 'omp-studio.agent-jobs.v1';
const MAX_ENTRIES = 200;
const MAX_SENDS = 50;

function read<T>(key: string, valid: (value: Partial<T>) => boolean): Record<string, T> {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
		const parsed: unknown = raw ? JSON.parse(raw) : null;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
		return Object.fromEntries(
			Object.entries(parsed as Record<string, T>).filter(([, value]) => Boolean(value) && typeof value === 'object' && valid(value))
		);
	} catch {
		return {};
	}
}

function write(key: string, value: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Senza storage resta valido per questo avvio.
	}
}

function trim(map: Record<string, unknown>): void {
	const keys = Object.keys(map);
	for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete map[key];
}

export class AgentControlStore {
	private entries = $state<Record<string, ControlEntry>>(this.loadEntries());

	constructor() {
		// Studio e Companion sono finestre distinte sullo stesso storage.
		if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
		window.addEventListener('storage', (event) => {
			if (event.key === CONTROL_KEY) this.entries = this.loadEntries();
		});
	}

	private loadEntries(): Record<string, ControlEntry> {
		const entries = read<ControlEntry>(CONTROL_KEY, (entry) => Boolean(entry.last?.clientId) && Array.isArray(entry.sends));
		for (const entry of Object.values(entries)) {
			entry.projectId = typeof entry.projectId === 'string' ? entry.projectId : null;
			// Le voci salvate prima della consegna verificata risultano inviate.
			entry.sends = entry.sends.map((send) => ({ ...send, state: send.state === 'sending' ? 'sending' : 'sent' }));
		}
		return entries;
	}

	entry(sessionId: string | null | undefined): ControlEntry | null {
		return sessionId ? (this.entries[sessionId] ?? null) : null;
	}

	/** Client alla conduzione, `null` se conduce l'utente. */
	controllerOf(sessionId: string | null | undefined): SessionController | null {
		return this.entry(sessionId)?.owner ?? null;
	}

	assign(sessionId: string, client: SessionController, projectId: string | null = null): void {
		const current = this.entries[sessionId];
		if (current?.owner?.clientId === client.clientId && current.projectId === projectId) return;
		const owner = { clientId: client.clientId, clientName: client.clientName };
		delete this.entries[sessionId];
		this.entries[sessionId] = {
			owner,
			last: owner,
			projectId,
			changedAt: Date.now(),
			sends: current?.last.clientId === client.clientId ? current.sends : []
		};
		trim(this.entries);
		this.persist();
	}

	/** L'utente prende il controllo. `false` se lo aveva gia'. */
	takeByUser(sessionId: string | null | undefined): boolean {
		const current = this.entry(sessionId);
		if (!sessionId || !current?.owner) return false;
		this.entries[sessionId] = { ...current, owner: null, changedAt: Date.now() };
		this.persist();
		return true;
	}

	/** Registra il messaggio come in invio: solo dopo la consegna diventa inviato. */
	noteSend(sessionId: string, key: string, text: string): void {
		const current = this.entries[sessionId];
		if (!current) return;
		const pending: ClientSend = { key, text, state: 'sending' };
		this.entries[sessionId] = { ...current, sends: [...current.sends, pending].slice(-MAX_SENDS) };
		this.persist();
	}

	/** La consegna e' riuscita: d'ora in poi la stessa chiave non rimanda. */
	markSent(sessionId: string, key: string): void {
		const current = this.entries[sessionId];
		if (!current) return;
		this.entries[sessionId] = {
			...current,
			sends: current.sends.map((send) => (send.key === key ? { ...send, state: 'sent' } : send))
		};
		this.persist();
	}

	dropSend(sessionId: string, key: string): void {
		const current = this.entries[sessionId];
		if (!current) return;
		this.entries[sessionId] = { ...current, sends: current.sends.filter((send) => send.key !== key) };
		this.persist();
	}

	/** Il client non puo' piu' condurre: conversazioni e ricevute tornano all'utente. */
	releaseClient(clientId: string): void {
		for (const [sessionId, entry] of Object.entries(this.entries)) {
			if (entry.owner?.clientId === clientId) this.takeByUser(sessionId);
		}
		for (const record of agentJobRecords.list()) {
			if (record.clientId !== clientId || !record.converses) continue;
			agentJobRecords.put({ ...record, converses: false, confirmationRequester: null, confirmationAttempt: null });
		}
	}

	/** Conversazioni condotte da un client, con il progetto per ricontrollarne l'accesso. */
	ownedEntries(): Array<{ sessionId: string; clientId: string; projectId: string | null }> {
		return Object.entries(this.entries).flatMap(([sessionId, entry]) =>
			entry.owner ? [{ sessionId, clientId: entry.owner.clientId, projectId: entry.projectId }] : []
		);
	}

	private persist(): void {
		write(CONTROL_KEY, this.entries);
	}
}

export class AgentJobRecordStore {
	private records = $state<Record<string, AgentJobRecord>>(
		read<AgentJobRecord>(RECORDS_KEY, (record) => typeof record.jobId === 'string' && Array.isArray(record.previews) && Array.isArray(record.files))
	);

	get(jobId: string): AgentJobRecord | undefined {
		return this.records[jobId];
	}

	/** Dal piu' recente. */
	list(): AgentJobRecord[] {
		return Object.values(this.records).sort((a, b) => b.createdAt - a.createdAt);
	}

	/** Scrive solo se qualcosa e' cambiato: si chiama a ogni lettura. */
	put(record: AgentJobRecord): void {
		const current = this.records[record.jobId];
		if (current && JSON.stringify(current) === JSON.stringify(record)) return;
		delete this.records[record.jobId];
		this.records[record.jobId] = record;
		trim(this.records);
		write(RECORDS_KEY, this.records);
	}
}

export const agentControl = new AgentControlStore();
export const agentJobRecords = new AgentJobRecordStore();

/**
 * La sessione aspetta una risposta che il client che conduce puo' davvero
 * girargli (R-AGA-26): solo allora Studio tace. Un Piano da approvare o una
 * quota ferma non passano dal client e restano attenzione per l'utente.
 */
export function clientHandlesAttention(session: { sessionId?: string | null; pendingUi?: unknown }): boolean {
	return agentControl.controllerOf(session.sessionId) !== null && Boolean(session.pendingUi);
}
