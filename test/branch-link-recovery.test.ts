/**
 * RAM-005: un ramo eliminato sull'altra macchina mentre il collegamento cade.
 * L'evento `git://state` e' perso; l'elenco deve aggiornarsi col battito.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { updateLinkedMachines } from '../src/lib/backend/ipc.ts';
import { gitStateStore } from '../src/lib/stores/gitState.svelte.ts';
import { branchStore } from '../src/lib/stores/branches.svelte.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';

const MACHINE = 'mac';
const ROOT = '/dev/battito';

it('il battito dopo una riconnessione rilegge i rami solo se sono cambiati', async () => {
	const callbacks: Array<(event: unknown) => void> = [];
	const listeners = new Map<string, (event: unknown) => void>();
	const timers: Array<() => void> = [];
	let branches = ['main', 'vecchio'];
	let overviewCalls = 0;
	let offline = false;

	const routed = (command: string): unknown => {
		if (offline) throw new Error('machine_unreachable');
		if (command === 'git_branches_overview') {
			overviewCalls += 1;
			return { primaryBranch: 'main', remoteBranches: [], branches: branches.map((name) => ({ name })) };
		}
		return {
			root: ROOT, generation: 1, isGit: true, branch: 'main', upstream: null, ahead: 0, behind: 0,
			headCommit: 'aaaa', headsFingerprint: branches.join(), refsFingerprint: branches.join()
		};
	};
	Object.assign(globalThis, {
		window: {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			setTimeout: (fn: () => void) => timers.push(fn),
			clearTimeout() {},
			__TAURI_INTERNALS__: {
				transformCallback: (fn: (event: unknown) => void) => callbacks.push(fn) - 1,
				invoke: async (cmd: string, args: { event: string; handler: number; command: string }) => {
					if (cmd === 'plugin:event|listen') listeners.set(args.event, callbacks[args.handler]);
					return cmd === 'link_invoke' ? routed(args.command) : 1;
				}
			}
		}
	});
	updateLinkedMachines([{ id: MACHINE, online: true, compatible: true, capabilities: ['git-state/1'] }]);
	const project = {
		id: 'battito', name: 'battito', canonicalProjectPath: ROOT, machineId: MACHINE,
		lane: { laneId: 'main', workspacePath: ROOT }
	} as unknown as Project;
	projectStore.projects = [project];

	const settle = async () => {
		for (let round = 0; round < 5; round += 1) {
			const { promise, resolve } = Promise.withResolvers<void>();
			setImmediate(resolve);
			await promise;
			for (const timer of timers.splice(0)) timer();
		}
	};
	const beat = async () => {
		const listener = listeners.get('link:git-state-beat');
		assert.ok(listener, 'ascolto del battito attivo');
		listener({ payload: { machine: MACHINE, root: ROOT } });
		await settle();
	};
	const names = () => branchStore.overviewFor(project)?.branches.map((branch) => branch.name);

	await gitStateStore.load(ROOT, { machine: MACHINE });
	branchStore.ensure(project);
	await settle();
	assert.deepEqual(names(), ['main', 'vecchio']);
	const initialCalls = overviewCalls;

	await beat();
	assert.equal(overviewCalls, initialCalls, 'niente di nuovo: nessuna rilettura');

	branches = ['main'];
	await beat();
	assert.deepEqual(names(), ['main']);

	offline = true;
	await beat();
	assert.deepEqual(names(), ['main'], 'lettura fallita: resta l ultimo elenco valido');
});
