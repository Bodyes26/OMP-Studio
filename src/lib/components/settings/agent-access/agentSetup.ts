/**
 * Regole dell'interfaccia di Accesso agenti: livelli di permesso, dipendenze fra
 * permessi e comandi di collegamento per i vari agenti.
 */
import type { AgentScope } from '#lib/agentAccess/protocol.ts';

export type AgentKind = 'hermes' | 'claude' | 'codex' | 'other';
export type Level = 'read' | 'work' | 'all';

export const LEVEL_SCOPES: Record<Level, readonly AgentScope[]> = {
	read: ['read'],
	work: ['read', 'queue', 'start', 'answer', 'present'],
	all: ['read', 'queue', 'start', 'answer', 'present', 'manage']
};

/** Il livello corrisponde solo se i permessi sono esattamente i suoi. */
export function levelOf(scopes: readonly AgentScope[]): Level | null {
	return (
		(Object.keys(LEVEL_SCOPES) as Level[]).find(
			(level) => LEVEL_SCOPES[level].length === scopes.length && LEVEL_SCOPES[level].every((scope) => scopes.includes(scope))
		) ?? null
	);
}

/** Per condurre una chat bisogna poterla leggere (R-AGA-25). */
export function toggleScope(scopes: readonly AgentScope[], scope: AgentScope, on: boolean): AgentScope[] {
	if (on) {
		const next = new Set([...scopes, scope]);
		if (scope === 'answer') next.add('read');
		return [...next];
	}
	return scopes.filter((item) => item !== scope && !(scope === 'read' && item === 'answer'));
}

/** Gli agenti noti si riconoscono dal nome: il tipo non e' salvato. */
export function kindOf(name: string): AgentKind {
	if (/hermes/i.test(name)) return 'hermes';
	if (/claude/i.test(name)) return 'claude';
	if (/codex/i.test(name)) return 'codex';
	return 'other';
}

const CREDENTIAL_ENV = 'OMP_STUDIO_MCP_CREDENTIAL';

/** Forma `mcpServers`, letta dalla maggior parte dei client MCP. */
export function mcpConfig(adapterPath: string, credentialPath: string): string {
	return JSON.stringify(
		{ mcpServers: { 'omp-studio': { command: 'node', args: [adapterPath], env: { [CREDENTIAL_ENV]: credentialPath } } } },
		null,
		2
	);
}

/** Comando da terminale; per un agente generico e' la configurazione JSON. */
export function setupCommand(kind: AgentKind, adapterPath: string, credentialPath: string): string {
	if (kind === 'other') return mcpConfig(adapterPath, credentialPath);
	const adapter = `"${adapterPath}"`;
	const env = `${CREDENTIAL_ENV}="${credentialPath}"`;
	const parts =
		kind === 'hermes'
			? ['hermes mcp add omp-studio --command node', `--args ${adapter}`, `--env ${env}`]
			: kind === 'claude'
				? ['claude mcp add omp-studio --scope user', `--env ${env}`, `-- node ${adapter}`]
				: ['codex mcp add omp-studio', `--env ${env}`, `-- node ${adapter}`];
	// La barra a fine riga non vale nei terminali di Windows.
	return parts.join(adapterPath.includes('\\') ? ' ' : ' \\\n  ');
}
