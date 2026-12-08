/**
 * Impostazioni dell'accesso agenti (R-AGA-01…05). Rust possiede stato e
 * identita': qui si leggono e si chiedono le modifiche. Il token non arriva
 * mai alla WebView, solo il percorso del file credenziale.
 */

import { invoke } from '#lib/backend/ipc.ts';
import type { AgentScope } from './protocol.ts';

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
}

export const AGENT_SCOPES: readonly AgentScope[] = ['read', 'queue', 'start', 'present', 'manage'];

class AgentAccessStore {
	status = $state<AgentAccessStatus | null>(null);
	error = $state<string | null>(null);
	busy = $state(false);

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
		if (status) this.status = status;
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
		if (status) this.status = status;
	}

	async revokeClient(id: string): Promise<void> {
		const status = await this.run(() => invoke<AgentAccessStatus>('agent_access_revoke_client', { id }));
		if (status) this.status = status;
	}
}

export const agentAccessStore = new AgentAccessStore();
