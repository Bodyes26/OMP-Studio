/**
 * GitHubCopies-03 (RAM-025): una lettura fallita di GitHub Actions non deve
 * diventare una base vuota. Il backend pero' restituisce `Ok(Vec::new())`
 * quando gh fallisce o l'API risponde non-2xx (`github_get_actions_status` in
 * `src-tauri/src/github/actions.rs`), quindi il poller riceve una lista vuota
 * "riuscita" e il tracker azzera i run noti: al ritorno della rete gli stessi
 * run conclusi vengono rinotificati.
 *
 * Il test guida il poller vero di `githubStore` e il vero `ActionRunTracker`,
 * stubbando solo l'IPC (`__TAURI_INTERNALS__.invoke`). Una lettura fallita e'
 * un rifiuto: il backend risponde `Err` quando ne' gh ne' l'API hanno
 * risposto, e `[]` solo per una risposta valida e vuota.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

type Call = { command: string; args: Record<string, unknown> };
const calls: Call[] = [];
let githubRuns: () => unknown = () => [];

const g = globalThis as Record<string, unknown>;
g.window = globalThis;
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.dispatchEvent = () => true;
g.document = {
	hasFocus: () => false,
	addEventListener() {},
	removeEventListener() {},
	querySelector: () => null,
	documentElement: { classList: { add() {}, remove() {} }, style: {} }
};
Object.defineProperty(globalThis, 'navigator', {
	configurable: true,
	value: { userAgent: 'Macintosh', platform: 'MacIntel', language: 'it' }
});
const memory = new Map<string, string>();
g.localStorage = {
	getItem: (key: string) => memory.get(key) ?? null,
	setItem: (key: string, value: string) => void memory.set(key, value),
	removeItem: (key: string) => void memory.delete(key)
};
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
g.__TAURI_INTERNALS__ = {
	metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
	transformCallback: () => 1,
	unregisterCallback: () => {},
	invoke: async (command: string, args: Record<string, unknown> = {}) => {
		calls.push({ command, args });
		if (command === 'plugin:store|load') return 1;
		if (command === 'plugin:store|get') return [null, false];
		if (command === 'plugin:store|set' || command === 'plugin:store|save') return null;
		if (command === 'plugin:path|resolve_directory') return '/tmp';
		if (command === 'github_get_status') {
			return {
				installed: true,
				authenticated: true,
				username: 'me',
				name: 'Me',
				avatarUrl: null,
				method: 'gh_cli',
				protocol: 'https',
				error: null
			};
		}
		if (command === 'github_get_actions_status') return githubRuns();
		if (command === 'github_get_actions_jobs') return [];
		if (command === 'system_idle_seconds') return 0;
		if (command.startsWith('plugin:') || command.includes('state') || command.includes('store')) return null;
		return [];
	}
};

const { githubStore } = await import('../src/lib/stores/github.svelte.ts');
const { projectStore, normalizeProjectPath } = await import('../src/lib/stores/projects.svelte.ts');
const { notificationManager } = await import('../src/lib/stores/notifications.svelte.ts');
const { ActionsPollGate } = await import('../src/lib/stores/actionsPollGate.ts');

interface PollerAccess {
	actionsGate: unknown;
	pollProjectActions(projectId: string, projectName: string, path: string): Promise<void>;
}
interface NotifyAccess {
	notifyActionsResult(
		project: { id: string; name: string },
		info: { runNumber: number; outcome: string }
	): Promise<void>;
}
function resetGate(): void {
	// Azzera la cadenza del poller reale: nel test ogni lettura deve partire.
	(githubStore as unknown as PollerAccess).actionsGate = new ActionsPollGate(0);
}
function pollProject(): Promise<void> {
	return (githubStore as unknown as PollerAccess).pollProjectActions('p1', 'Progetto', PROJECT_PATH);
}

const PROJECT_PATH = '/work/progetto';

function completedRun(id: number) {
	return {
		id,
		name: 'Nightly',
		runNumber: 100 + id,
		status: 'completed',
		conclusion: 'failure',
		url: `https://github.com/acme/app/actions/runs/${id}`,
		event: 'push',
		headSha: 'a72f91c1234567890',
		headBranch: 'main',
		createdAt: '2026-12-20T10:00:00Z',
		source: 'cloud'
	};
}

const plugin = {
	installed: true,
	authenticated: true,
	username: 'me',
	name: 'Me',
	avatarUrl: null,
	method: 'gh_cli',
	protocol: 'https',
	error: null
};

describe('GitHubCopies-03: lettura Actions fallita fra due letture uguali', () => {
	it('una risposta vuota da un guasto di rete non rinotifica i run gia conclusi', async () => {
		await githubStore.loadStatus();
		githubStore.status = plugin as never;
		projectStore.projects = [
			{
				id: 'p1',
				name: 'Progetto',
				canonicalProjectPath: PROJECT_PATH,
				external: false,
				lane: { laneId: 'main', surface: 'gui', agentState: 'idle', workspacePath: PROJECT_PATH }
			} as never
		];
		resetGate();
		const normalized = normalizeProjectPath(PROJECT_PATH).toLowerCase();
		githubStore.actionRepoSlugByPath = { [normalized]: 'acme/app' };

		const notified: Array<{ runNumber: number; outcome: string }> = [];
		const manager = notificationManager as unknown as NotifyAccess;
		const originalNotify = manager.notifyActionsResult;
		manager.notifyActionsResult = async (_project, info) => {
			notified.push({ runNumber: info.runNumber, outcome: info.outcome });
		};
		try {
			const runs = Array.from({ length: 20 }, (_, index) => completedRun(index + 1));

			// Prima lettura: base senza notifiche.
			githubRuns = () => structuredClone(runs);
			await pollProject();
			assert.equal(notified.length, 0, 'la prima lettura e una base senza notifiche');

			// Seconda lettura: gh/API fallita, il comando rifiuta la promessa.
			githubRuns = () => {
				throw new Error('rete assente');
			};
			await pollProject();

			// Terza lettura: la rete torna e gli stessi 20 run sono ancora conclusi.
			githubRuns = () => structuredClone(runs);
			await pollProject();

			assert.equal(
				notified.length,
				0,
				'un guasto di rete fra due letture uguali non deve rinotificare i run gia conclusi'
			);
		} finally {
			manager.notifyActionsResult = originalNotify;
		}
	});

	it('un errore IPC esplicito non produce notifiche', async () => {
		await githubStore.loadStatus();
		githubStore.status = plugin as never;
		resetGate();
		githubStore.actionRepoSlugByPath = { [normalizeProjectPath(PROJECT_PATH).toLowerCase()]: 'acme/app' };
		const notified: number[] = [];
		const manager = notificationManager as unknown as NotifyAccess;
		const originalNotify = manager.notifyActionsResult;
		manager.notifyActionsResult = async (_project, info) => {
			notified.push(info.runNumber);
		};
		try {
			const runs = Array.from({ length: 20 }, (_, index) => completedRun(index + 1));
			githubRuns = () => structuredClone(runs);
			await pollProject();
			githubRuns = () => {
				throw new Error('rete assente');
			};
			await pollProject();
			githubRuns = () => structuredClone(runs);
			await pollProject();
			assert.equal(notified.length, 0);
		} finally {
			manager.notifyActionsResult = originalNotify;
		}
	});
});
