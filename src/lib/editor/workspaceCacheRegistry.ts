/**
 * Chiusura di una radice di workspace (EditorShell-08).
 *
 * La cache condivisa vive in un modulo che importa Monaco: chi chiude un
 * progetto non deve caricarlo per rilasciarla. Qui resta solo la mappa dei
 * rilasciatori, registrati alla creazione della cache.
 */
import { pathKey } from '#lib/utils/paths.ts';

const disposers = new Map<string, () => void>();

export function workspaceCacheKeyFor(machine: string, root: string): string {
	return `${machine}\u0000${pathKey(root)}`;
}

export function registerWorkspaceCacheDisposer(key: string, dispose: () => void): void {
	disposers.set(key, dispose);
}

export function unregisterWorkspaceCacheDisposer(key: string): void {
	disposers.delete(key);
}

/** Rilascia cache e modelli di una radice chiusa; no-op se non era caricata. */
export function disposeWorkspaceCache(machine: string, root: string): void {
	const key = workspaceCacheKeyFor(machine, root);
	const dispose = disposers.get(key);
	if (!dispose) return;
	disposers.delete(key);
	dispose();
}
