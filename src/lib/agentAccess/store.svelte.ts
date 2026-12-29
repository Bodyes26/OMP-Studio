/**
 * Impostazioni dell'accesso agenti (R-AGA-01…05). Rust possiede stato e
 * identita': qui si leggono e si chiedono le modifiche. Il token non arriva
 * mai alla WebView, solo il percorso del file credenziale.
 */

import { invoke } from '#lib/backend/ipc.ts';
import type { AgentScope } from './protocol.ts';
import { agentControl, agentJobRecords, type AgentJobRecord } from './control.svelte.ts';

export interface AgentAccessClient {
	id: string;
	name: string;
	scopes: AgentScope[];
	projects: string[];
	allProjects: boolean;
	createdAt: number;
	credentialPath: string;
	lastUsedAt: number | null;
}

export interface AgentAccessStatus {
	supported: boolean;
	enabled: boolean;
	listening: boolean;
	socketPath: string;
	hostId: string;
	lastError: string | null;
	clients: AgentAccessClient[];
	/** Copia dell'adapter MCP che Studio tiene nella cartella dati (R-AGA-36). */
	adapterPath: string;
}

export const AGENT_SCOPES: readonly AgentScope[] = ['read', 'queue', 'start', 'answer', 'present', 'manage'];

export function canConverse(status: AgentAccessStatus | null, clientId: string, projectId: string): boolean {
	if (!status?.enabled || status.listening === false) return false;
	const client = status.clients.find((candidate) => candidate.id === clientId);
	return Boolean(
		client &&
		client.scopes.includes('read') &&
		client.scopes.includes('answer') &&
		(client.allProjects || client.projects.includes(projectId))
	);
}

/**
 * Toglie la conduzione a chi non puo' piu' leggere le domande e rispondere:
 * accesso spento o non in ascolto, client revocato, senza `read` o `answer`,
 * oppure progetto fuori dal suo ambito (R-AGA-25, R-AGA-26). Le stesse
 * verifiche azzerano il segno dei lavori che non sono ancora partiti.
 */
export function releaseUnreachable(status: AgentAccessStatus): void {
	for (const entry of agentControl.ownedEntries()) {
		if (!entry.projectId || !canConverse(status, entry.clientId, entry.projectId)) agentControl.takeByUser(entry.sessionId);
	}
	for (const record of agentJobRecords.list()) {
		if (record.converses && (!record.projectId || !canConverse(status, record.clientId, record.projectId))) {
			agentJobRecords.put({ ...record, converses: false, confirmationRequester: null, confirmationAttempt: null });
		}
	}
}

class AgentAccessStore {
	status = $state<AgentAccessStatus | null>(null);
	error = $state<string | null>(null);
	busy = $state(false);
	readonly jobs = $derived(agentJobRecords.list());
	/** Collegato da `setupAgentAccess`; `false` se la conversazione non e' piu' aperta. */
	openJob: (job: AgentJobRecord) => Promise<boolean> = async () => false;

	private apply(status: AgentAccessStatus): void {
		this.status = status;
		releaseUnreachable(status);
	}

	private async run<T>(action: () => Promise<T>): Promise<T | null> {
		this.busy = true;
		this.error = null;
		try {
			return await action();
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
			return null;
		} finally {
			this.busy = false;
		}
	}

	async load(): Promise<void> {
		const status = await this.run(() => invoke<AgentAccessStatus>('agent_access_status'));
		if (status) this.status = status;
	}

	async setEnabled(enabled: boolean): Promise<void> {
		const status = await this.run(() => invoke<AgentAccessStatus>('agent_access_set_enabled', { enabled }));
		if (status) this.apply(status);
		else await this.load();
	}

	async createClient(
		name: string,
		scopes: AgentScope[],
		projects: string[],
		allProjects: boolean
	): Promise<AgentAccessClient | null> {
		const created = await this.run(() =>
			invoke<AgentAccessClient>('agent_access_create_client', { name, scopes, projects, allProjects })
		);
		await this.load();
		return created;
	}

	/** Stessa identita' e credenziale: cambiano solo permessi e ambito dei progetti. */
	async updateClient(id: string, scopes: AgentScope[], projects: string[], allProjects: boolean): Promise<void> {
		const status = await this.run(() =>
			invoke<AgentAccessStatus>('agent_access_update_client', { id, scopes, projects, allProjects })
		);
		if (status) this.apply(status);
	}

	async revokeClient(id: string): Promise<void> {
		const status = await this.run(() => invoke<AgentAccessStatus>('agent_access_revoke_client', { id }));
		if (status) this.apply(status);
	}
}

export const agentAccessStore = new AgentAccessStore();
