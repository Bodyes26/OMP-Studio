/**
 * PERF-020: la scorciatoia sugli eventi `fresh` e' valida solo se la firma
 * copre refs/config e se una rilettura `changed` non si aggancia a una lettura
 * partita prima dell'evento. Orologio e IPC finti, risultati deterministici.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
	gitStateStore,
	gitStateSignature,
	gitSnapshotCoversGeneration,
	type GitStateSnapshot
} from '../src/lib/stores/gitState.svelte.ts';
import { branchStore } from '../src/lib/stores/branches.svelte.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';

function snapshot(root: string, generation: number, over: Partial<GitStateSnapshot> = {}): GitStateSnapshot {
	return {
		root,
		generation,
		isGit: true,
		branch: 'main',
		upstream: 'origin/main',
		ahead: 0,
		behind: 0,
		incomingCommits: [],
		outgoingCommits: [],
		hasUncommitted: false,
		repoSlug: 'owner/repo',
		rootCommit: 'root',
		headCommit: 'aaaa',
		changedFiles: 0,
		heads: [{ name: 'main', commit: 'aaaa' }],
		headsFingerprint: 'heads-1',
		refsFingerprint: 'refs-1',
		diffStats: { additions: 0, deletions: 0, files: 0, isRepo: true },
		statuses: {},
		ignored: [],
		numstat: {},
		...over
	};
}

function flush(): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setImmediate(resolve);
	return promise;
}

describe('Firma dello stato Git per la scorciatoia fresh (PERF-020)', () => {
	it('cambia con refs/config e non salta nulla se il peer non manda l impronta', () => {
		const base = snapshot('/dev/firma', 1);
		const refsChanged = snapshot('/dev/firma', 1, { refsFingerprint: 'refs-2' });
		const missing = snapshot('/dev/firma', 1, { refsFingerprint: undefined });

		const baseSignature = gitStateSignature(base);
		assert.ok(baseSignature !== null);
		assert.notEqual(gitStateSignature(refsChanged), baseSignature, 'remote/base/rif remoti cambiati');
		assert.notEqual(gitStateSignature(snapshot('/dev/firma', 1, { branch: 'feature' })), baseSignature);
		assert.notEqual(gitStateSignature(snapshot('/dev/firma', 1, { headsFingerprint: 'heads-2' })), baseSignature);
		assert.equal(gitStateSignature(missing), null, 'peer vecchio: niente scorciatoia');
	});

	it('uno snapshot annuncia fresh solo se copre la generazione dell evento', () => {
		const old = snapshot('/dev/firma', 1);
		const current = snapshot('/dev/firma', 2);
		assert.equal(gitSnapshotCoversGeneration(old, 2), false);
		assert.equal(gitSnapshotCoversGeneration(current, 2), true);
		assert.equal(gitSnapshotCoversGeneration(current, undefined), true);
		assert.equal(gitSnapshotCoversGeneration(null, 2), false);
	});
});

describe('Rilettura changed e lettura in volo (PERF-020)', () => {
	const globals = globalThis as unknown as { window?: unknown };
	let previousWindow: unknown;

	beforeEach(() => {
		previousWindow = globals.window;
	});

	afterEach(() => {
		globals.window = previousWindow;
	});

	it('l overview condivisa non si considera fresca senza impronta refs/config o quando cambia', async () => {
		const root = `/dev/overview-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const project = {
			id: root,
			name: 'prova',
			label: null,
			canonicalProjectPath: root,
			hue: 0,
			colorMode: 'auto',
			lane: { laneId: 'main', workspacePath: null, agentState: 'idle' },
			layout: { left: 260, center: 0.5, leftSection: 'files', editorOpen: true },
			lastOpened: 0,
			autoDispatch: false,
			taskDefaults: null,
			worktreeResumeChat: true,
			external: false
		} as unknown as Project;
		const previousProjects = projectStore.projects;
		projectStore.projects = [project];
		let reply = snapshot(root, 1, { refsFingerprint: 'refs-1' });
		let overviewCalls = 0;
		const internals = {
			transformCallback: () => 1,
			invoke: (cmd: string) => {
				if (cmd === 'git_state_snapshot' || cmd === 'git_state_refresh') return Promise.resolve(reply);
				if (cmd === 'git_branches_overview') {
					overviewCalls += 1;
					return Promise.resolve({
						repoRoot: root,
						projectSubpath: '',
						primaryCheckoutPath: root,
						primaryBranch: 'main',
						primaryDetached: false,
						unborn: false,
						defaultBranch: 'main',
						remotes: [],
						userEmail: null,
						operation: null,
						branches: [],
						remoteBranches: []
					});
				}
				if (cmd === 'git_state_watch') return Promise.resolve('live');
				return Promise.resolve(1);
			}
		};
		globals.window = {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			setTimeout,
			clearTimeout,
			__TAURI_INTERNALS__: internals
		};
		try {
			await gitStateStore.load(root, { force: true });
			await branchStore.refresh(project, true);
			assert.equal(overviewCalls, 1);
			assert.ok(branchStore.freshOverviewFor(project) !== null, 'stessa impronta: riusabile');

			// `git remote add` o `setBase`: config cambia, impronta diversa.
			reply = snapshot(root, 2, { refsFingerprint: 'refs-2' });
			await gitStateStore.load(root, { force: true });
			assert.equal(branchStore.freshOverviewFor(project), null, 'refs/config cambiati: non fresca');

			// Peer vecchio: senza impronta non si salta nessuna rilettura.
			reply = snapshot(root, 3, { refsFingerprint: undefined });
			await gitStateStore.load(root, { force: true });
			await branchStore.refresh(project, true);
			assert.equal(branchStore.freshOverviewFor(project), null, 'peer senza impronta: non fresca');
		} finally {
			projectStore.projects = previousProjects;
		}
	});

	it('un changed non si aggancia alla lettura in volo e piu changed aspettano una sola rilettura', async () => {
		const root = `/dev/fresh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const pending: Array<{ cmd: string; resolve: (value: GitStateSnapshot) => void }> = [];
		let snapshotCalls = 0;
		const internals = {
			transformCallback: () => 1,
			invoke: (cmd: string) => {
				if (cmd === 'git_state_snapshot' || cmd === 'git_state_refresh') {
					snapshotCalls += 1;
					const { promise, resolve } = Promise.withResolvers<GitStateSnapshot>();
					pending.push({ cmd, resolve });
					return promise;
				}
				if (cmd === 'git_state_watch') return Promise.resolve('live');
				return Promise.resolve(1);
			}
		};
		globals.window = {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			setTimeout,
			clearTimeout,
			__TAURI_INTERNALS__: internals
		};

		const first = gitStateStore.load(root);
		assert.equal(snapshotCalls, 1, 'prima lettura in volo');
		const afterEvent = gitStateStore.load(root, { changed: true });
		const afterSecondEvent = gitStateStore.load(root, { changed: true });
		assert.equal(snapshotCalls, 1, 'nessuna seconda lettura finche la prima e in volo');
		assert.equal(afterEvent, afterSecondEvent, 'piu eventi condividono la stessa rilettura');

		pending[0].resolve(snapshot(root, 1));
		await flush();
		assert.equal(snapshotCalls, 2, 'la rilettura accodata parte alla fine della prima');
		pending[1].resolve(snapshot(root, 2));
		const [one, two, three] = await Promise.all([first, afterEvent, afterSecondEvent]);
		assert.equal(one?.generation, 1);
		assert.equal(two?.generation, 2, 'il changed riceve la rilettura successiva, non la lettura vecchia');
		assert.equal(three?.generation, 2);
		assert.equal(snapshotCalls, 2);
	});

	it('una forzata si aggancia nel JOIN_MS solo a una lettura forzata', async () => {
		const root = `/dev/force-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const pending: Array<{ cmd: string; resolve: (value: GitStateSnapshot) => void }> = [];
		const internals = {
			transformCallback: () => 1,
			invoke: (cmd: string) => {
				if (cmd === 'git_state_snapshot' || cmd === 'git_state_refresh') {
					const { promise, resolve } = Promise.withResolvers<GitStateSnapshot>();
					pending.push({ cmd, resolve });
					return promise;
				}
				if (cmd === 'git_state_watch') return Promise.resolve('live');
				return Promise.resolve(1);
			}
		};
		globals.window = {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			setTimeout,
			clearTimeout,
			__TAURI_INTERNALS__: internals
		};

		// Una normale in volo non basta a una forzata ravvicinata.
		const normal = gitStateStore.load(root);
		const forced = gitStateStore.load(root, { force: true });
		assert.equal(pending.length, 1, 'la forzata resta in attesa della lettura nuova');
		pending[0].resolve(snapshot(root, 1));
		await flush();
		assert.equal(pending.length, 2);
		assert.equal(pending[1].cmd, 'git_state_refresh');
		pending[1].resolve(snapshot(root, 2));
		const [normalResult, forcedResult] = await Promise.all([normal, forced]);
		assert.equal(normalResult?.generation, 1);
		assert.equal(forcedResult?.generation, 2);

		// Una forzata dentro JOIN_MS si aggancia a un'altra forzata in volo.
		const secondRoot = `${root}-b`;
		const firstForced = gitStateStore.load(secondRoot, { force: true });
		const joined = gitStateStore.load(secondRoot, { force: true });
		assert.equal(firstForced, joined, 'stessa lettura forzata in volo');
		const last = pending[pending.length - 1];
		last.resolve(snapshot(secondRoot, 1));
		await Promise.all([firstForced, joined]);
	});

	it('piu radici nella stessa finestra: overview solo se una firma cambia', async () => {
		const root = `/dev/radici-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const laneRoot = `${root}-worktree`;
		const project = {
			id: root,
			name: 'radici',
			label: null,
			canonicalProjectPath: root,
			hue: 0,
			colorMode: 'auto',
			lane: { laneId: 'main', workspacePath: root, agentState: 'idle' },
			layout: { left: 260, center: 0.5, leftSection: 'files', editorOpen: true },
			lastOpened: 0,
			autoDispatch: false,
			taskDefaults: null,
			worktreeResumeChat: true,
			external: false
		} as unknown as Project;
		const previousProjects = projectStore.projects;
		const previousRemoteLanes = projectStore.remoteLanes;
		const listeners = new Map<string, Array<(event: { detail: unknown }) => void>>();
		const timers: Array<() => void> = [];
		let overviewCalls = 0;
		let reply = snapshot(root, 1);
		const internals = {
			transformCallback: () => 1,
			invoke: (cmd: string) => {
				if (cmd === 'git_state_snapshot' || cmd === 'git_state_refresh') {
					return Promise.resolve(reply);
				}
				if (cmd === 'git_branches_overview') {
					overviewCalls += 1;
					return Promise.resolve({
						repoRoot: root,
						projectSubpath: '',
						primaryCheckoutPath: root,
						primaryBranch: 'main',
						primaryDetached: false,
						unborn: false,
						defaultBranch: 'main',
						remotes: [],
						userEmail: null,
						operation: null,
						branches: [],
						remoteBranches: []
					});
				}
				if (cmd === 'git_state_watch') return Promise.resolve('live');
				return Promise.resolve(1);
			}
		};
		globals.window = {
			addEventListener(type: string, fn: (event: { detail: unknown }) => void) {
				const list = listeners.get(type) ?? [];
				list.push(fn);
				listeners.set(type, list);
			},
			removeEventListener() {},
			dispatchEvent() {},
			setTimeout: (fn: () => void) => {
				timers.push(fn);
				return timers.length;
			},
			clearTimeout() {},
			__TAURI_INTERNALS__: internals
		};
		projectStore.projects = [project];
		projectStore.remoteLanes = {
			...previousRemoteLanes,
			[project.id]: [{ workspacePath: laneRoot }]
		} as typeof projectStore.remoteLanes;
		try {
			await gitStateStore.load(root, { force: true });
			await gitStateStore.load(laneRoot, { force: true });
			await branchStore.refresh(project, true);
			assert.equal(overviewCalls, 1);
			branchStore.ensure(project);
			const refresh = listeners.get('git-status-refresh') ?? [];
			assert.ok(refresh.length > 0, 'ascolto git-status-refresh attivo');
			for (const listener of refresh) {
				listener({ detail: { projectPath: root, fresh: true, generation: 1 } });
				listener({ detail: { projectPath: laneRoot, fresh: true, generation: 1 } });
			}
			assert.ok(timers.length > 0, 'giro differito armato');
			timers.shift()?.();
			await flush();
			assert.equal(overviewCalls, 1, 'firme invariate: niente overview forzata');

			// Checkout nel worktree: la firma di quella radice cambia, anche se
			// l'altra radice della stessa finestra e' invariata.
			reply = snapshot(root, 2, { branch: 'feature' });
			await gitStateStore.load(laneRoot, { force: true });
			for (const listener of refresh) {
				listener({ detail: { projectPath: laneRoot, fresh: true, generation: 2 } });
				listener({ detail: { projectPath: root, fresh: true, generation: 1 } });
			}
			timers.shift()?.();
			await flush();
			assert.equal(overviewCalls, 2, 'il checkout non va perso');
		} finally {
			projectStore.projects = previousProjects;
			projectStore.remoteLanes = previousRemoteLanes;
		}
	});

	function adoptWindow(read: () => Promise<unknown>) {
		const internals = {
			transformCallback: () => 1,
			invoke: (cmd: string) => {
				if (cmd === 'git_state_snapshot' || cmd === 'git_state_refresh') return read();
				if (cmd === 'git_state_watch') return Promise.resolve('live');
				return Promise.resolve(1);
			}
		};
		globals.window = {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			setTimeout,
			clearTimeout,
			__TAURI_INTERNALS__: internals
		};
	}

	it('dopo un riavvio la generazione piu bassa viene accettata', async () => {
		const root = `/dev/riavvio-${Math.random().toString(36).slice(2, 6)}`;
		const realNow = Date.now;
		let now = 1_000_000;
		Date.now = () => now;
		try {
			let reply = snapshot(root, 5, { branch: 'prima', refsFingerprint: 'refs-5' });
			adoptWindow(() => Promise.resolve(reply));
			await gitStateStore.load(root, { force: true });
			assert.equal(gitStateStore.snapshotFor(root)?.generation, 5);

			// L'altra macchina si e' riavviata: il contatore riparte da 1.
			now += 5;
			reply = snapshot(root, 1, { branch: 'dopo-riavvio', refsFingerprint: 'refs-1' });
			await gitStateStore.load(root, { force: true });
			assert.equal(gitStateStore.snapshotFor(root)?.generation, 1);
			assert.equal(gitStateStore.snapshotFor(root)?.branch, 'dopo-riavvio');
		} finally {
			Date.now = realNow;
		}
	});

	it('una lettura lenta non copre uno snapshot adottato nel frattempo', async () => {
		const root = `/dev/lenta-${Math.random().toString(36).slice(2, 6)}`;
		const realNow = Date.now;
		let now = 1_000_000;
		Date.now = () => now;
		try {
			const slow = Promise.withResolvers<GitStateSnapshot>();
			adoptWindow(() => slow.promise);
			const startedAt = now;
			const pending = gitStateStore.load(root);
			now += 5;
			const adopted = snapshot(root, 6, { branch: 'adottato', refsFingerprint: 'refs-6' });
			assert.equal(gitStateStore.adoptSnapshot(root, 'local', adopted, startedAt), true);
			slow.resolve(snapshot(root, 5, { branch: 'lento', refsFingerprint: 'refs-5' }));
			await pending;
			assert.equal(gitStateStore.snapshotFor(root)?.generation, 6);
			assert.equal(gitStateStore.snapshotFor(root)?.branch, 'adottato');
		} finally {
			Date.now = realNow;
		}
	});

	it('adoptSnapshot ignora uno snapshot piu vecchio arrivato dopo uno nuovo', async () => {
		const root = `/dev/vecchio-${Math.random().toString(36).slice(2, 6)}`;
		const realNow = Date.now;
		let now = 1_000_000;
		Date.now = () => now;
		try {
			let reply = snapshot(root, 5, { branch: 'main', refsFingerprint: 'refs-5' });
			adoptWindow(() => Promise.resolve(reply));
			await gitStateStore.load(root, { force: true });
			const older = snapshot(root, 4, { branch: 'vecchio', refsFingerprint: 'refs-4' });
			assert.equal(gitStateStore.adoptSnapshot(root, 'local', older, now - 10), false);
			assert.equal(gitStateStore.snapshotFor(root)?.generation, 5);
			assert.equal(gitStateStore.snapshotFor(root)?.branch, 'main');

			now += 5;
			reply = snapshot(root, 6, { branch: 'nuovo', refsFingerprint: 'refs-6' });
			await gitStateStore.load(root, { force: true });
			assert.equal(gitStateStore.snapshotFor(root)?.generation, 6);
			now += 5;
			const newer = snapshot(root, 7, { branch: 'adottato', refsFingerprint: 'refs-7' });
			assert.equal(gitStateStore.adoptSnapshot(root, 'local', newer, now), true);
			assert.equal(gitStateStore.snapshotFor(root)?.generation, 7);
			assert.equal(gitStateStore.snapshotFor(root)?.branch, 'adottato');
		} finally {
			Date.now = realNow;
		}
	});
});

describe('Rilascio dei percorsi e avvisi dell agente (PERF-022)', () => {
	const globals = globalThis as unknown as { window?: unknown };
	let previousWindow: unknown;

	beforeEach(() => {
		previousWindow = globals.window;
	});

	afterEach(() => {
		globals.window = previousWindow;
	});

	function fakeWindow(invoke: (cmd: string) => Promise<unknown>) {
		const timers: Array<() => void> = [];
		globals.window = {
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {},
			setTimeout: (fn: () => void) => {
				timers.push(fn);
				return timers.length;
			},
			clearTimeout() {},
			__TAURI_INTERNALS__: { transformCallback: () => 1, invoke }
		};
		return timers;
	}

	it('una risposta tardiva dopo il rilascio non conserva lo stato ne riaccende il watcher', async () => {
		const root = `/dev/release-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const read = Promise.withResolvers<GitStateSnapshot>();
		const calls: string[] = [];
		fakeWindow((cmd) => {
			calls.push(cmd);
			if (cmd === 'git_state_snapshot') return read.promise;
			return Promise.resolve(null);
		});
		const pending = gitStateStore.load(root);
		await gitStateStore.release(root);
		read.resolve(snapshot(root, 1));
		await pending;
		await flush();
		assert.equal(gitStateStore.snapshotFor(root), null);
		assert.equal(gitStateStore.isTracked(root), false);
		assert.equal(calls.filter((cmd) => cmd === 'git_state_watch').length, 0);
		assert.equal(calls.filter((cmd) => cmd === 'git_state_unwatch').length, 1);

		await gitStateStore.release(root, 'peer-1');
		assert.equal(calls.filter((cmd) => cmd === 'git_state_unwatch').length, 1, 'niente unwatch per le gemelle');
	});

	it('l avviso dell agente si appoggia solo a un watcher live, con una lettura non forzata', async () => {
		const root = `/dev/agente-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const degraded = `${root}-b`;
		const calls: string[] = [];
		let watching = root;
		const timers = fakeWindow((cmd) => {
			calls.push(cmd);
			if (cmd === 'git_state_watch') return Promise.resolve(watching === root ? 'live' : 'degraded');
			return Promise.resolve(snapshot(watching, 1));
		});
		await gitStateStore.load(root);
		await flush();
		watching = degraded;
		await gitStateStore.load(degraded);
		await flush();

		assert.equal(gitStateStore.followAgentRefresh(degraded), false, 'albero oltre il tetto: ripiego');
		assert.equal(gitStateStore.followAgentRefresh(root, 'peer-1'), false, 'gemella: ripiego');
		calls.length = 0;
		assert.equal(gitStateStore.followAgentRefresh(root), true);
		timers.at(-1)?.();
		await flush();
		assert.ok(calls.includes('git_state_snapshot'));
		assert.ok(!calls.includes('git_state_refresh'), 'nessun refresh completo');
	});
});
