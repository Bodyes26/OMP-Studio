/**
 * S-26 / R-REM-47: ripresa esplicita di una sessione dello storico.
 * La Principale libera riprende; una Principale occupata porta a un nuovo
 * worktree in secondo piano, senza interrompere nessuno e senza aprire due
 * processi sulla stessa sessione.
 */
import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

import { resumeRemoteSession } from '../src/lib/remote/historicalCommands.ts';
import { RemoteCommandFailure } from '../src/lib/remote/commands.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import { laneStore, type LaneRecord } from '../src/lib/stores/lanes.svelte.ts';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';
import { sessionRegistry } from '../src/lib/agent/sessionRegistry.ts';
import { laneOrchestrator } from '../src/lib/lanes/laneOrchestrator.svelte.ts';
import { mainLaneReservations } from '../src/lib/lanes/queueDispatch.ts';
import type { AgentSession } from '../src/lib/agent/session.svelte.ts';

const PROJECT_ID = 'p-resume';
const CANONICAL = '/repo/resume-project';
const WORKTREE = '/repo/resume-project-wt-a';
const TASK_WORKTREE = '/repo/resume-project-wt-task';

interface Invocation {
	command: string;
	args: Record<string, unknown>;
}

interface FakeSession {
	cwd: string;
	machineId?: string;
	scope: 'lane' | 'main';
	laneId: string;
	projectKey: string;
	sessionKey: string;
	sessionId: string | null;
	entries: unknown[];
	pendingUi: null;
	isStreaming: boolean;
	isCompacting: boolean;
	settle: { running: boolean };
	awaitingRun: boolean;
	loop: null;
	loopActive: boolean;
	goalHoldsSession: boolean;
	backgroundPending: boolean;
	agentState: string;
	isOpen: boolean;
	exited: boolean;
	reopenCalls: Array<{ resume: string | null; opts: unknown }>;
	ensureOpenCalls: Array<string | null | undefined>;
	closeCalls: number;
	reopen: (resume: string | null, opts?: unknown) => Promise<boolean>;
	ensureOpen: (resume?: string | null) => Promise<void>;
	close: () => Promise<void>;
}

interface Harness {
	project: Project;
	invocations: Invocation[];
	sessions: FakeSession[];
	reopenFailure: { value: Error | null };
	reopenResult: { value: boolean };
	readError: { value: Error | null };
}

function mainLane(): Project['lane'] {
	return {
		projectId: PROJECT_ID,
		laneId: 'main',
		title: 'Principale',
		workspacePath: CANONICAL,
		branch: null,
		baseCommit: null,
		targetBranch: null,
		createdAt: null,
		status: 'active',
		origin: 'main',
		agentState: 'idle',
		openFiles: [],
		activeFile: null,
		surface: 'gui',
		kind: 'git',
		labPrototypeId: null
	} as unknown as Project['lane'];
}

function makeProject(lane = mainLane()): Project {
	return {
		id: PROJECT_ID,
		name: 'Resume Project',
		label: null,
		canonicalProjectPath: CANONICAL,
		hue: 0,
		colorMode: 'hue',
		lane,
		layout: {},
		lastOpened: 1,
		autoDispatch: false,
		taskDefaults: null,
		worktreeResumeChat: true,
		external: false
	} as unknown as Project;
}

function mainRecord(lane = mainLane()): LaneRecord {
	return {
		projectId: PROJECT_ID,
		laneId: 'main',
		title: 'Principale',
		workspacePath: CANONICAL,
		branch: null,
		baseCommit: null,
		headCommit: null,
		targetBranch: null,
		createdAt: null,
		status: 'active',
		origin: 'main',
		sessionId: null,
		agentState: 'idle',
		openFiles: [],
		activeFile: null,
		surface: 'gui',
		recoveryState: 'registered',
		archiveReason: null,
		archivedAt: null,
		recoveredAt: null,
		kind: 'git',
		labPrototypeId: null,
		closedAt: null,
		titleLocked: false
	} as unknown as LaneRecord;
}

function worktreeRecord(laneId: string, workspacePath: string): LaneRecord {
	return {
		...mainRecord(),
		laneId,
		title: `Worktree ${laneId}`,
		workspacePath,
		branch: `omp/lane-${laneId}`,
		createdAt: 10,
		origin: 'manual'
	} as unknown as LaneRecord;
}

function fakeSession(
	config: {
		cwd: string;
		scope?: 'lane' | 'main';
		laneId?: string | null;
		projectKey?: string | null;
		machineId?: string;
	},
	options: { sessionId?: string | null; isStreaming?: boolean } = {},
	harness?: Harness
): FakeSession {
	const sessionId = options.sessionId ?? null;
	const laneId = config.laneId ?? 'main';
	const projectKey = config.projectKey ?? PROJECT_ID;
	const session: FakeSession = {
		cwd: config.cwd,
		machineId: config.machineId,
		scope: config.scope ?? (laneId === 'main' ? 'main' : 'lane'),
		laneId,
		projectKey,
		sessionKey: `lane:${projectKey}:${laneId}`,
		sessionId,
		entries: [],
		pendingUi: null,
		isStreaming: options.isStreaming === true,
		isCompacting: false,
		settle: { running: false },
		awaitingRun: false,
		loop: null,
		loopActive: false,
		goalHoldsSession: false,
		backgroundPending: false,
		agentState: options.isStreaming ? 'working' : 'idle',
		isOpen: sessionId !== null,
		exited: false,
		reopenCalls: [],
		ensureOpenCalls: [],
		closeCalls: 0,
		async reopen(resume, opts) {
			session.reopenCalls.push({ resume, opts });
			if (harness?.reopenFailure.value) throw harness.reopenFailure.value;
			if (harness && harness.reopenResult.value === false) return false;
			session.sessionId = resume;
			session.isOpen = true;
			session.exited = false;
			session.agentState = 'idle';
			return true;
		},
		async ensureOpen(resume) {
			session.ensureOpenCalls.push(resume);
			if (!session.isOpen) {
				session.isOpen = true;
				if (resume) session.sessionId = resume;
			}
		},
		async close() {
			session.closeCalls++;
			session.isOpen = false;
			session.sessionId = null;
		}
	};
	harness?.sessions.push(session);
	return session;
}

async function setup(t: TestContext, options: { isTauri?: boolean } = {}): Promise<Harness> {
	await laneStore.init();
	const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
	const previousProjects = projectStore.projects;
	const previousActiveId = projectStore.activeId;
	const previousLanes = laneStore.lanes;
	const previousTaskOrigins = taskStore.origins;

	const harness: Harness = {
		project: makeProject(),
		invocations: [],
		sessions: [],
		reopenFailure: { value: null },
		reopenResult: { value: true },
		readError: { value: null }
	};

	projectStore.projects = [harness.project];
	projectStore.activeId = null;
	laneStore.lanes = [mainRecord(harness.project.lane)];
	taskStore.origins = [];

	sessionRegistry.setFactory((config) => fakeSession(config, {}, harness) as unknown as AgentSession);

	if (options.isTauri !== false) {
		Object.defineProperty(globalThis, 'window', {
			configurable: true,
			value: {
				__TAURI_INTERNALS__: {
					invoke: async (command: string, args: Record<string, unknown> = {}) => {
						harness.invocations.push({ command, args });
						if (command === 'read_historical_session_messages') {
							if (harness.readError.value) throw harness.readError.value;
							return [];
						}
						if (command === 'worktree_inspect') {
							return { headCommit: 'abc123', currentBranch: 'main' };
						}
						if (command === 'worktree_create') {
							const laneId = String((args.args as Record<string, unknown> | undefined)?.laneId ?? 'wt-1');
							return {
								workspacePath: `${CANONICAL}/.wt-${laneId}`,
								branch: `omp/lane-${laneId}`,
								baseCommit: 'abc123',
								targetBranch: 'main'
							};
						}
						return undefined;
					}
				},
				setTimeout: globalThis.setTimeout,
				clearTimeout: globalThis.clearTimeout,
				addEventListener: () => {},
				removeEventListener: () => {}
			}
		});
	}

	t.after(() => {
		for (const session of sessionRegistry.getSessionsForProject(PROJECT_ID)) {
			sessionRegistry.removeLaneSession(session.projectKey, session.laneId ?? 'main');
		}
		projectStore.projects = previousProjects;
		projectStore.activeId = previousActiveId;
		laneStore.lanes = previousLanes;
		taskStore.origins = previousTaskOrigins;
		if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
		else Reflect.deleteProperty(globalThis, 'window');
	});

	return harness;
}

function lastInvocation(harness: Harness, command: string): Invocation | undefined {
	return [...harness.invocations].reverse().find((entry) => entry.command === command);
}

describe('Ripresa di una sessione storica (S-26, R-REM-47)', () => {
	it('riprende nella Principale libera verificando progetto e radici, senza cambiare vista', async (t) => {
		const harness = await setup(t);
		laneStore.lanes = [
			mainRecord(harness.project.lane),
			worktreeRecord('wt-a', WORKTREE)
		];
		taskStore.origins = [
			{
				projectPath: CANONICAL,
				sessionId: 'other-session',
				taskId: 'task-1',
				title: 'Task',
				launchedAt: 1,
				workspacePath: TASK_WORKTREE
			}
		];

		const result = await resumeRemoteSession(PROJECT_ID, 'hist-session');
		assert.deepEqual(result, { laneId: 'main' });

		const read = lastInvocation(harness, 'read_historical_session_messages');
		assert.ok(read, 'la sessione viene autorizzata prima di aprirla');
		assert.equal(read.args.projectPath, CANONICAL);
		assert.equal(read.args.sessionId, 'hist-session');
		assert.deepEqual(
			[...(read.args.knownWorktreePaths as string[])].sort(),
			[WORKTREE, TASK_WORKTREE].sort(),
			'le radici note comprendono worktree e task storici'
		);
		assert.equal(lastInvocation(harness, 'worktree_create'), undefined, 'nessun worktree inutile');
		assert.equal(harness.project, projectStore.projects[0]);

		const mainSession = sessionRegistry.getLaneSession(PROJECT_ID, 'main');
		assert.ok(mainSession);
		assert.equal((mainSession as unknown as FakeSession).sessionId, 'hist-session');
		assert.deepEqual(
			(mainSession as unknown as FakeSession).reopenCalls.map((call) => call.resume),
			['hist-session']
		);
		assert.equal(projectStore.activeId, null, 'aprire in secondo piano non sposta il progetto visibile');
		assert.equal(projectStore.projects[0].lane.laneId, 'main');
		assert.equal(mainLaneReservations.isReserved(PROJECT_ID), false, 'la riserva torna libera');
	});

	it('con la Principale al lavoro apre un nuovo worktree senza rubare il focus', async (t) => {
		const harness = await setup(t);
		harness.project.lane = mainLane();
		projectStore.projects = [harness.project];
		projectStore.activeId = 'other-project';
		const mainSession = fakeSession(
			{ cwd: CANONICAL, laneId: 'main', projectKey: PROJECT_ID, scope: 'main' },
			{ sessionId: 'main-running', isStreaming: true },
			harness
		);
		sessionRegistry.setLaneSession(PROJECT_ID, 'main', mainSession as unknown as AgentSession);

		const result = await resumeRemoteSession(PROJECT_ID, 'hist-session');
		assert.notEqual(result.laneId, 'main');
		assert.match(result.laneId, /^wt-/);

		const created = laneStore.lanesFor(PROJECT_ID as never).find((lane) => lane.laneId === result.laneId);
		assert.ok(created, 'la corsia del worktree resta registrata');
		assert.equal(created.surface, 'gui');
		assert.equal(created.workspacePath, `${CANONICAL}/.wt-${result.laneId}`);
		assert.equal(lastInvocation(harness, 'worktree_create')?.command, 'worktree_create');

		const worktreeSession = sessionRegistry.getLaneSession(PROJECT_ID, result.laneId);
		assert.ok(worktreeSession);
		assert.equal((worktreeSession as unknown as FakeSession).sessionId, 'hist-session');
		assert.equal(mainSession.closeCalls, 0, 'la Principale non viene toccata');
		assert.equal(mainSession.sessionId, 'main-running');
		assert.equal(projectStore.activeId, 'other-project', 'il progetto visibile non cambia');
		assert.equal(harness.project.lane.laneId, 'main', 'la corsia visibile resta la Principale');
		assert.equal(projectStore.projects[0].lane, harness.project.lane);
		assert.equal(mainLaneReservations.isReserved(PROJECT_ID), false);
	});

	it('riusa la corsia che gia vive la sessione invece di aprire un secondo processo', async (t) => {
		const harness = await setup(t);
		laneStore.lanes = [
			mainRecord(harness.project.lane),
			worktreeRecord('wt-live', WORKTREE)
		];
		const live = fakeSession(
			{ cwd: WORKTREE, laneId: 'wt-live', projectKey: PROJECT_ID, scope: 'lane' },
			{ sessionId: 'hist-session', isStreaming: true },
			harness
		);
		sessionRegistry.setLaneSession(PROJECT_ID, 'wt-live', live as unknown as AgentSession);

		const result = await resumeRemoteSession(PROJECT_ID, 'hist-session');
		assert.deepEqual(result, { laneId: 'wt-live' });
		assert.equal(lastInvocation(harness, 'read_historical_session_messages'), undefined);
		assert.equal(lastInvocation(harness, 'worktree_create'), undefined);
		assert.equal(live.reopenCalls.length, 0, 'nessuna seconda apertura sulla stessa sessione');
		assert.deepEqual(live.ensureOpenCalls, ['hist-session']);
		assert.equal(sessionRegistry.getLaneSession(PROJECT_ID, 'main'), undefined);
	});

	it('non apre una seconda volta una sessione viva nel terminale', async (t) => {
		const harness = await setup(t);
		const key = laneOrchestrator.runtimeKey(PROJECT_ID, 'main');
		laneOrchestrator.setTerminalSession(
			key,
			{
				hasProcess: true,
				currentSessionInfo: { sessionId: 'hist-session' }
			} as never
		);
		t.after(() => laneOrchestrator.setTerminalSession(key, null));

		await assert.rejects(
			() => resumeRemoteSession(PROJECT_ID, 'hist-session'),
			(error: unknown) => error instanceof RemoteCommandFailure && error.code === 'unsupported'
		);
		assert.equal(lastInvocation(harness, 'read_historical_session_messages'), undefined);
		assert.equal(lastInvocation(harness, 'worktree_create'), undefined);
		assert.equal(sessionRegistry.getLaneSession(PROJECT_ID, 'main'), undefined);
	});

	it('rifiuta una sessione che non appartiene al progetto senza creare corsie', async (t) => {
		const harness = await setup(t);
		harness.readError.value = new Error('Accesso negato: la sessione non appartiene al progetto');

		await assert.rejects(
			() => resumeRemoteSession(PROJECT_ID, 'foreign-session'),
			(error: unknown) => {
				assert.ok(error instanceof RemoteCommandFailure);
				assert.equal(error.code, 'not_found');
				assert.match(error.message, /Accesso negato/);
				return true;
			}
		);
		assert.equal(lastInvocation(harness, 'worktree_create'), undefined);
		assert.equal(sessionRegistry.getLaneSession(PROJECT_ID, 'main'), undefined);
		assert.equal(laneOrchestrator.getLaneSession(PROJECT_ID, 'main'), undefined);
	});

	it('rifiuta progetto assente e id non validi senza toccare il filesystem', async (t) => {
		const harness = await setup(t);

		await assert.rejects(
			() => resumeRemoteSession('missing-project', 'hist-session'),
			(error: unknown) => error instanceof RemoteCommandFailure && error.code === 'not_found'
		);
		for (const invalid of ['', '   ', '../secret', 'a/b', 'a\\b']) {
			await assert.rejects(
				() => resumeRemoteSession(PROJECT_ID, invalid),
				(error: unknown) => error instanceof RemoteCommandFailure && error.code === 'not_found'
			);
		}
		assert.equal(harness.invocations.length, 0);
	});

	it('se l apertura nel nuovo worktree fallisce, chiude e archivia la corsia appena creata', async (t) => {
		const harness = await setup(t);
		harness.project.lane = mainLane();
		projectStore.projects = [harness.project];
		projectStore.activeId = PROJECT_ID;
		const mainSession = fakeSession(
			{ cwd: CANONICAL, laneId: 'main', projectKey: PROJECT_ID, scope: 'main' },
			{ sessionId: 'main-running', isStreaming: true },
			harness
		);
		sessionRegistry.setLaneSession(PROJECT_ID, 'main', mainSession as unknown as AgentSession);
		harness.reopenFailure.value = new Error('processo omp non avviato');

		await assert.rejects(
			() => resumeRemoteSession(PROJECT_ID, 'hist-session'),
			(error: unknown) => {
				assert.ok(error instanceof RemoteCommandFailure);
				assert.equal(error.code, 'failed');
				assert.match(error.message, /processo omp/);
				return true;
			}
		);

		const created = laneStore.lanesFor(PROJECT_ID as never).find((lane) => lane.laneId !== 'main');
		assert.ok(created, 'la corsia creata era registrata');
		assert.equal(created.status, 'archived');
		assert.equal(lastInvocation(harness, 'worktree_remove')?.command, 'worktree_remove');
		assert.equal(lastInvocation(harness, 'worktree_delete_lane_branch')?.command, 'worktree_delete_lane_branch');
		assert.equal(sessionRegistry.getLaneSession(PROJECT_ID, created.laneId), undefined);
		assert.equal(mainSession.closeCalls, 0, 'la sessione viva della Principale resta intatta');
		assert.equal(projectStore.projects[0].lane, harness.project.lane);
		assert.equal(projectStore.activeId, PROJECT_ID);
	});

	it('due richieste concorrenti sulla stessa sessione aprono una corsia sola', async (t) => {
		const harness = await setup(t);
		const [first, second] = await Promise.all([
			resumeRemoteSession(PROJECT_ID, 'hist-session'),
			resumeRemoteSession(PROJECT_ID, 'hist-session')
		]);
		assert.deepEqual(first, { laneId: 'main' });
		assert.deepEqual(second, first);
		assert.equal(
			harness.invocations.filter((entry) => entry.command === 'read_historical_session_messages').length,
			1
		);
		const mainSession = sessionRegistry.getLaneSession(PROJECT_ID, 'main') as unknown as FakeSession;
		assert.equal(mainSession.reopenCalls.length, 1);
	});

	it('non dirotta una sessione viva di un altro progetto', async (t) => {
		await setup(t);
		const foreign = fakeSession(
			{ cwd: '/repo/altro', laneId: 'main', projectKey: 'p-other', scope: 'main' },
			{ sessionId: 'hist-session', isStreaming: false }
		);
		sessionRegistry.setLaneSession('p-other', 'main', foreign as unknown as AgentSession);
		t.after(() => sessionRegistry.removeLaneSession('p-other', 'main'));

		await assert.rejects(
			() => resumeRemoteSession(PROJECT_ID, 'hist-session'),
			(error: unknown) => error instanceof RemoteCommandFailure && error.code === 'not_found'
		);
		assert.equal(foreign.reopenCalls.length, 0);
		assert.equal(sessionRegistry.getLaneSession(PROJECT_ID, 'main'), undefined);
	});
});
