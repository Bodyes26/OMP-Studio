import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

type Call = { cmd: string; args: Record<string, unknown> };
const calls: Call[] = [];
let idle: Promise<number | null> = Promise.resolve(0);
const g = globalThis as Record<string, unknown>;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Macintosh', platform: 'MacIntel', language: 'it' } });
g.window = globalThis;
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.dispatchEvent = () => true;
g.document = { hasFocus: () => false, addEventListener() {}, documentElement: { dataset: {} } };
g.Notification = { permission: 'granted' };
g.__TAURI_INTERNALS__ = {
	metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
	transformCallback: () => 1,
	invoke: async (cmd: string, args: Record<string, unknown>) => {
		calls.push({ cmd, args });
		if (cmd === 'system_idle_seconds') return idle;
		if (cmd === 'plugin:notification|is_permission_granted') return true;
		if (cmd === 'plugin:store|get') return [null, false];
		// Elenchi vuoti per gli store che si caricano all'import.
		return cmd.startsWith('plugin:') || cmd.includes('state') ? null : [];
	}
};

const { notificationManager } = await import('../src/lib/stores/notifications.svelte.ts');
const { projectStore } = await import('../src/lib/stores/projects.svelte.ts');
const { settingsStore } = await import('../src/lib/stores/settings.svelte.ts');
const { IS_MAC } = await import('../src/lib/utils/platform.ts');

const project = (id: string, agentState: string) =>
	({ id, name: id, hue: 1, canonicalProjectPath: `/${id}`, lane: { laneId: 'main', surface: 'gui', agentState } }) as never;
const of = (cmd: string) => calls.filter((call) => call.cmd === cmd);

describe('CPN-004, CPN-005: notifiche delle domande', { skip: !IS_MAC }, () => {
	const previous = projectStore.projects;
	beforeEach(() => { calls.length = 0; });
	afterEach(() => { projectStore.projects = previous; settingsStore.notifications.mutedProjects = []; });

	it('una domanda notificata si ritira quando e chiusa, senza toccare gli altri avvisi', async () => {
		projectStore.projects = [project('q1', 'attention')];
		await notificationManager.onProjectStateChanged(projectStore.projects);
		assert.equal(of('send_project_notification').length, 1);
		assert.equal(of('send_project_notification')[0].args.question, true);
		projectStore.projects = [project('q1', 'working')];
		await notificationManager.onProjectStateChanged(projectStore.projects);
		assert.deepEqual(of('dismiss_project_notifications').map((c) => c.args), [{ projectId: 'q1', questionsOnly: true }]);
		projectStore.projects = [project('q1', 'finished')];
		await notificationManager.onProjectStateChanged(projectStore.projects);
		assert.equal(of('dismiss_project_notifications').length, 1, 'la fine del turno non ritira nulla');
	});

	it('un progetto silenziato non notifica, e riattivato torna a farlo', async () => {
		projectStore.projects = [project('m1', 'attention')];
		notificationManager.setMuted('m1', true);
		await notificationManager.onProjectStateChanged(projectStore.projects);
		await notificationManager.notifyHeadsUp({ id: 'm1', name: 'm1' }, 'finito');
		assert.equal(of('send_project_notification').length, 0);
		assert.equal(notificationManager.unacknowledgedAttentionCount, 1, 'resta contato');
		notificationManager.setMuted('m1', false);
		await notificationManager.notifyHeadsUp({ id: 'm1', name: 'm1' }, 'finito');
		assert.equal(of('send_project_notification').length, 1);
	});
});
