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

export interface ControlEntry {
	/** `null`: conduce l'utente, che ha ripreso il controllo da `last`. */
	owner: SessionController | null;
	/** Ultimo client alla conduzione: a lui si comunica il passaggio. */
	last: SessionController;
	changedAt: number;
	/** Messaggi gia' inviati dal client, per non ripeterli su un retry. */
	sends: Array<{ key: string; text: string }>;
}

export interface AgentJobRecord {
	jobId: string;
	clientId: string;
	clientName: string;
	/** Il client poteva condurre quando ha chiesto il lavoro. */
	converses: boolean;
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
		return read<ControlEntry>(CONTROL_KEY, (entry) => Boolean(entry.last?.clientId) && Array.isArray(entry.sends));
	}

	entry(sessionId: string | null | undefined): ControlEntry | null {
		return sessionId ? (this.entries[sessionId] ?? null) : null;
	}

	/** Client alla conduzione, `null` se conduce l'utente. */
	controllerOf(sessionId: string | null | undefined): SessionController | null {
		return this.entry(sessionId)?.owner ?? null;
	}

	assign(sessionId: string, client: SessionController): void {
		const current = this.entries[sessionId];
		if (current?.owner?.clientId === client.clientId) return;
		const owner = { clientId: client.clientId, clientName: client.clientName };
		delete this.entries[sessionId];
		this.entries[sessionId] = {
			owner,
			last: owner,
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

	noteSend(sessionId: string, key: string, text: string): void {
		const current = this.entries[sessionId];
		if (!current) return;
		this.entries[sessionId] = { ...current, sends: [...current.sends, { key, text }].slice(-MAX_SENDS) };
		this.persist();
	}

	dropSend(sessionId: string, key: string): void {
		const current = this.entries[sessionId];
		if (!current) return;
		this.entries[sessionId] = { ...current, sends: current.sends.filter((send) => send.key !== key) };
		this.persist();
	}

	leadingClients(): Set<string> {
		return new Set(Object.values(this.entries).flatMap((entry) => (entry.owner ? [entry.owner.clientId] : [])));
	}

	/** Il client non puo' piu' condurre: le sue conversazioni tornano all'utente. */
	releaseClient(clientId: string): void {
		for (const [sessionId, entry] of Object.entries(this.entries)) {
			if (entry.owner?.clientId === clientId) this.takeByUser(sessionId);
		}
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
