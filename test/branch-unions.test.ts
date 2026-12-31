/**
 * Unione dei rami (RAM-029…RAM-038): nome automatico, segno in barra, attese,
 * ordine, conflitti e chiusura. Il servizio gira davvero; Git e le chat sono
 * controfigure che registrano cosa Studio chiede loro.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { branchNameFromPrompt, branchNameFromTitle, uniqueBranchName } from '../src/lib/lanes/branchName.ts';
import { branchSign, type BranchSignInput } from '../src/lib/lanes/branchSigns.ts';
import { readDecision, readTestReport, waitFor } from '../src/lib/lanes/unionRules.ts';
import { branchDrafts } from '../src/lib/lanes/branchDrafts.svelte.ts';
import { discardBranchDraft, openBranchDraft, startBranchDraft } from '../src/lib/lanes/branchDraftLaunch.ts';
import { laneLanding } from '../src/lib/lanes/laneLanding.svelte.ts';
import { laneOrchestrator } from '../src/lib/lanes/laneOrchestrator.svelte.ts';
import { decideAutoDispatch } from '../src/lib/lanes/queueDispatch.ts';
import { laneStore } from '../src/lib/stores/lanes.svelte.ts';
import { answerAfterMergeDialog, confirmDeleteBranchAfterMerge, subscribeAfterMergeDialog } from '../src/lib/git/afterMerge.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import { sessionRegistry } from '../src/lib/agent/sessionRegistry.ts';
import { laneRecordFromAgentLane } from '../src/lib/stores/lanePersistence.ts';
import { executionClaimsForSnapshot, executionElsewhere } from '../src/lib/stores/executionGuardRuntime.ts';
import { canonicalProjectPath, createMainLane, laneId, projectId, workspacePath } from '../src/lib/types/lanes.ts';

describe('RAM-030: nome del ramo', () => {
	it('dal titolo del modello e, senza, dalle parole del messaggio', () => {
		assert.equal(branchNameFromTitle('Login AD'), 'login-ad');
		assert.equal(branchNameFromTitle('Perché è lento?'), 'perche-e-lento');
		assert.equal(branchNameFromPrompt('Aggiungi il login con Active Directory alla pagina'), 'login-active-directory');
		assert.equal(branchNameFromPrompt('🙂'), 'nuovo-lavoro');
		assert.ok(branchNameFromTitle('x'.repeat(90)).length <= 40);
	});

	it('non riusa un nome occupato, nemmeno da una cartella o in maiuscolo', () => {
		assert.equal(uniqueBranchName('login', ['main']), 'login');
		assert.equal(uniqueBranchName('login', ['Login', 'login-2']), 'login-3');
		assert.equal(uniqueBranchName('fix', ['fix/export']), 'fix-2');
	});
});

describe('RAM-031: un segno solo per ramo', () => {
	const base: BranchSignInput = {
		kind: 'branch', agentState: 'idle', union: null, conflict: false,
		cleanupPending: false, ready: false, creating: false, elsewhere: null
	};
	const sign = (over: Partial<BranchSignInput>) => branchSign({ ...base, ...over });

	it('vince cio che aspetta l utente, poi il lavoro, poi le attese', () => {
		assert.equal(sign({}), null);
		assert.equal(sign({ ready: true }), 'ready');
		assert.equal(sign({ ready: true, union: 'waiting_main' }), 'waiting');
		assert.equal(sign({ agentState: 'working', union: 'waiting_main' }), 'working');
		assert.equal(sign({ agentState: 'attention', union: 'resolving' }), 'needs');
		assert.equal(sign({ union: 'main_question' }), 'needs');
		assert.equal(sign({ conflict: true }), 'needs');
		// L'agente ci sta gia' pensando: l'utente non deve fare niente.
		assert.equal(sign({ conflict: true, union: 'resolving' }), 'working');
		assert.equal(sign({ kind: 'lab' }), 'lab');
		assert.equal(sign({ elsewhere: 'offline' }), 'offline');
	});
});

describe('RAM-033/034/035: quando si unisce e come si leggono le risposte', () => {
	it('una domanda di main ferma l unione, «Unisci adesso» la scavalca, il lavoro no', () => {
		assert.equal(waitFor({ main: 'question', force: false, ahead: null }), 'main_question');
		assert.equal(waitFor({ main: 'question', force: true, ahead: null }), null);
		assert.equal(waitFor({ main: 'busy', force: true, ahead: null }), 'waiting_main');
		assert.equal(waitFor({ main: 'free', force: false, ahead: 'altro' }), 'waiting_turn');
	});

	it('legge l esito dei test e la decisione, anche con la formattazione', () => {
		assert.deepEqual(readTestReport('Fatto.\nTest: ok'), { report: 'passed', detail: '' });
		assert.deepEqual(readTestReport('**Test:** falliti (login.test.ts)'), { report: 'failed', detail: 'login.test.ts' });
		assert.equal(readTestReport('Test: non eseguiti').report, 'unknown');
		assert.equal(readTestReport(null).report, 'unknown');
		assert.equal(readDecision('Consiglio la prima.'), null);
		assert.equal(readDecision('Va bene.\n**Decisione:** tieni il controllo di main\ne togli il doppione'), 'tieni il controllo di main\ne togli il doppione');
	});
});

const PROJECT = projectId('project-unioni');
const TIP = 'a'.repeat(40);

type Reply = unknown | ((args: Record<string, unknown>) => unknown);

interface FakeSession {
	isStreaming: boolean;
	pendingUi: unknown;
	inferredAttention: unknown;
	lastAssistantText: string | null;
	cwd: string;
	prompts: string[];
	notes: string[];
	landings: string[];
	closed: boolean;
	reopened: number;
}

function fakeSession(laneKey: string, cwd: string): FakeSession {
	const session = {
		laneId: laneKey, projectKey: PROJECT as string, sessionKey: `lane:${PROJECT}:${laneKey}`, scope: 'lane', machineId: 'local',
		sessionId: null, isStreaming: false, pendingUi: null, inferredAttention: null, lastAssistantText: 'prima',
		isCompacting: false, hasPendingStartupPrompts: false, agentState: 'idle', client: { id: 7 }, cwd,
		prompts: [] as string[], notes: [] as string[], landings: [] as string[], closed: false, reopened: 0,
		draftModelSelector: null,
		settle: { running: false }, automationSnapshot: { streaming: false, blockingQuestion: null, quotaBlock: null },
		async ensureOpen() {},
		async reopen() { session.reopened += 1; return true; },
		async waitUntilReady() { return true; },
		async prompt(text: string) { session.prompts.push(text); return 'sent' as const; },
		pushNotice(_level: string, text: string) { session.notes.push(text); },
		pushLaneLanding(id: string) { session.landings.push(id); },
		addContextNote(text: string) { session.notes.push(text); },
		async close() { session.closed = true; }
	};
	sessionRegistry.setLaneSession(PROJECT, laneKey, session as never);
	return session;
}

describe('RAM-033…038: il giro completo', () => {
	const saved = { window: (globalThis as { window?: unknown }).window, storage: (globalThis as { localStorage?: unknown }).localStorage };
	const savedLanes = laneStore.lanes;
	const savedProjects = projectStore.projects;
	const savedRemote = projectStore.remoteLanes;
	let calls: Array<{ command: string; args: Record<string, unknown> }> = [];
	let replies: Record<string, Reply> = {};
	let project: Project;
	let main: FakeSession;

	const commands = (name: string) => calls.filter((call) => call.command === name);
	const stage = (id: string) => laneLanding.unionFor(PROJECT, id)?.stage ?? null;
	const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

	function addBranch(id: string, branch: string): FakeSession {
		laneStore.lanes.push({
			...laneRecordFromAgentLane(createMainLane(PROJECT, canonicalProjectPath('/repos/app'), 'gui')),
			laneId: laneId(id), title: branch, branch, targetBranch: 'main',
			workspacePath: workspacePath(`/repos/.omp-wt-app-${id}`)
		});
		return fakeSession(id, `/repos/.omp-wt-app-${id}`);
	}

	beforeEach(async () => {
		calls = [];
		const branches = () => laneStore.lanesFor(PROJECT).filter((lane) => lane.branch && lane.status !== 'archived').map((lane) => ({
			name: lane.branch, tip: TIP, upstream: null, mergedIntoBase: false, isPrimary: false, isDefault: false, committerDate: 0
		}));
		replies = {
			worktree_inspect: { headCommit: TIP, currentBranch: 'main' },
			git_branches_overview: () => ({ primaryBranch: 'main', defaultBranch: 'main', branches: branches(), remoteBranches: [], remotes: [] }),
			worktree_land: { kind: 'integrated', commit: 'c'.repeat(40), previousTarget: 'b'.repeat(40), targetBranch: 'main', laneHead: TIP, files: ['login.ts'] },
			worktree_close_branch: (args) => ({
				id: 'wt-1-1', branch: args.branch, laneId: 'wt-1', title: args.title, tip: args.expectedTip,
				targetBranch: 'main', reason: 'integrated', commit: args.commit, previousTarget: args.previousTarget, closedAt: 1, files: [], remote: null
			})
		};
		const store = new Map<string, string>();
		Object.assign(globalThis, {
			localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) },
			window: {
				setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
				__TAURI_INTERNALS__: {
					invoke: async (command: string, payload: Record<string, unknown> = {}) => {
						const args = (payload.args ?? payload) as Record<string, unknown>;
						calls.push({ command, args });
						const reply = replies[command];
						return typeof reply === 'function' ? (reply as (a: Record<string, unknown>) => unknown)(args) : reply ?? null;
					}
				}
			}
		});
		await laneStore.init();
		laneStore.ready = true;
		const lane = createMainLane(PROJECT, canonicalProjectPath('/repos/app'), 'gui');
		project = { id: PROJECT, name: 'App', canonicalProjectPath: '/repos/app', lane } as Project;
		projectStore.projects = [project];
		laneStore.lanes = [laneRecordFromAgentLane(lane)];
		main = fakeSession('main', '/repos/app');
	});

	afterEach(() => {
		for (const lane of laneStore.lanes) laneLanding.cancel(PROJECT, lane.laneId);
		branchDrafts.remove(PROJECT);
		for (const session of sessionRegistry.getSessionsForProject(PROJECT)) sessionRegistry.removeLaneSession(PROJECT, session.laneId ?? 'main');
		laneStore.lanes = savedLanes;
		projectStore.projects = savedProjects;
		projectStore.remoteLanes = savedRemote;
		Object.assign(globalThis, { window: saved.window, localStorage: saved.storage });
	});

	it('main lavora: si aspetta, la coda non passa davanti, poi si unisce e si chiude', async () => {
		addBranch('wt-1', 'login-ad');
		main.isStreaming = true;
		await laneLanding.request(project, laneId('wt-1'));
		assert.equal(stage('wt-1'), 'waiting_main');
		assert.equal(commands('worktree_land').length, 0);

		main.isStreaming = false;
		// main e' libera ma il prossimo task non deve infilarsi prima dell'unione.
		assert.notEqual(decideAutoDispatch({ lanes: laneOrchestrator.laneDispatchSnapshots(project), worktreeCapable: true }).kind, 'main');
		await laneLanding.advance(PROJECT);
		await settle();
		assert.equal(commands('worktree_land').length, 1);
		assert.equal(commands('worktree_close_branch')[0]?.args.expectedTip, TIP);
		assert.equal(stage('wt-1'), null);
		assert.equal(laneStore.lanesFor(PROJECT).find((lane) => lane.laneId === 'wt-1')?.status, 'archived');
		assert.equal(main.landings.length, 1);
		assert.match(main.notes.join('\n'), /login\.ts/);
		assert.equal(decideAutoDispatch({ lanes: laneOrchestrator.laneDispatchSnapshots(project), worktreeCapable: true }).kind, 'main');
	});

	it('«Eliminare il ramo?» elenca i file ignorati e li elimina solo dopo la conferma (RAM-015)', async () => {
		addBranch('wt-1', 'login-ad');
		laneStore.lanes[laneStore.lanes.length - 1].adopted = true;
		replies.worktree_close_branch = () => { throw { code: 'unmanaged_worktree', message: 'Cartella non di Studio' }; };
		replies.worktree_remove = (args) => {
			if (args.discardIgnored !== true) throw { code: 'ignored_files', message: 'File ignorati', detail: 'gen/schemas/\n.env' };
			return null;
		};
		replies.git_branch_delete = { deletedLocal: true, deletedRemote: false, remoteError: null };
		let id = '';
		const stop = subscribeAfterMergeDialog((request) => { if (request) id = request.id; });
		const asked = confirmDeleteBranchAfterMerge('/repos/app', 'login-ad');
		await settle();

		const first = await answerAfterMergeDialog(id, false);
		assert.deepEqual(first, { result: null, error: null, ignoredFiles: ['gen/schemas/', '.env'] });
		assert.equal(commands('git_branch_delete').length, 0);

		const second = await answerAfterMergeDialog(id, false, true);
		stop();
		assert.equal(second.error, null);
		assert.equal((await asked)?.deletedLocal, true);
		assert.equal(commands('git_branch_delete').length, 1);
	});

	it('main ha una domanda a fine turno: si unisce solo con «Unisci adesso»', async () => {
		addBranch('wt-1', 'login-ad');
		main.inferredAttention = { question: 'Tengo il vecchio?', suggestions: [] };
		await laneLanding.request(project, laneId('wt-1'));
		assert.equal(stage('wt-1'), 'main_question');
		await laneLanding.request(project, laneId('wt-1'), { force: true });
		assert.equal(commands('worktree_land').length, 1);
	});

	it('scrivere ancora al ramo annulla la richiesta in attesa', async () => {
		const branch = addBranch('wt-1', 'login-ad');
		main.isStreaming = true;
		await laneLanding.request(project, laneId('wt-1'));
		branch.isStreaming = true;
		await laneLanding.advance(PROJECT);
		assert.equal(stage('wt-1'), null);
		assert.equal(commands('worktree_land').length, 0);
	});

	it('due rami vanno uno alla volta, nell ordine richiesto', async () => {
		addBranch('wt-1', 'login-ad');
		addBranch('wt-2', 'export');
		main.isStreaming = true;
		await laneLanding.request(project, laneId('wt-1'));
		await laneLanding.request(project, laneId('wt-2'));
		main.isStreaming = false;
		await laneLanding.advance(PROJECT);
		await settle();
		assert.deepEqual(commands('worktree_land').map((call) => call.args.laneId), ['wt-1', 'wt-2']);
	});

	it('stessi file non salvati in main: aspetta senza bloccare la coda', async () => {
		addBranch('wt-1', 'login-ad');
		replies.worktree_land = { kind: 'queued', reason: 'target_overlap', files: ['login.ts'] };
		await laneLanding.request(project, laneId('wt-1'));
		assert.equal(stage('wt-1'), 'waiting_files');
		assert.equal(decideAutoDispatch({ lanes: laneOrchestrator.laneDispatchSnapshots(project), worktreeCapable: true }).kind, 'main');
	});

	it('conflitto: risolve il ramo, decide l utente con main, poi si unisce da solo', async () => {
		const branch = addBranch('wt-1', 'login-ad');
		replies.worktree_land = { kind: 'conflicts', files: ['login.ts'], worktreePath: '/x', targetBranch: 'main' };
		await laneLanding.request(project, laneId('wt-1'));
		await settle();
		assert.equal(stage('wt-1'), 'resolving');
		assert.match(branch.prompts[0] ?? '', /login\.ts/);

		branch.lastAssistantText = 'Ho tenuto tutte e due.\nTest: falliti (login.test.ts)';
		await laneLanding.advance(PROJECT);
		assert.equal(stage('wt-1'), 'tests_failing');
		await laneLanding.fixTests(PROJECT, 'wt-1');
		branch.lastAssistantText = 'Sistemato.\nTest: ok';
		await laneLanding.advance(PROJECT);
		assert.equal(stage('wt-1'), 'resolved');
		assert.equal(commands('worktree_land').length, 1);

		await laneLanding.consultMain(PROJECT, 'wt-1');
		assert.equal(main.prompts.length, 1);
		main.lastAssistantText = 'Consiglio la tua. Va bene?';
		await laneLanding.advance(PROJECT);
		assert.equal(stage('wt-1'), 'consulting');
		main.lastAssistantText = 'Decisione: tieni la versione del ramo';
		await laneLanding.advance(PROJECT);
		assert.match(branch.prompts.at(-1) ?? '', /tieni la versione del ramo/);

		replies.worktree_land = { kind: 'integrated', commit: 'c'.repeat(40), previousTarget: 'b'.repeat(40), targetBranch: 'main', laneHead: TIP, files: [] };
		branch.lastAssistantText = 'Applicata.\nTest: ok';
		await laneLanding.advance(PROJECT);
		await settle();
		assert.equal(stage('wt-1'), null);
		assert.equal(commands('worktree_close_branch').length, 1);
	});

	it('un agente non unisce da solo righe contese: aspetta la scelta dell utente', async () => {
		addBranch('wt-1', 'login-ad');
		laneStore.lanesFor(PROJECT).find((lane) => lane.laneId === 'wt-1')!.status = 'conflict';
		const result = await laneLanding.land(project, laneId('wt-1'), { caller: { kind: 'agent', ownerId: 1, callerLaneId: 'main' } });
		assert.equal(result.kind, 'awaiting_confirm');
		assert.equal(stage('wt-1'), 'resolved');
		assert.equal(commands('worktree_land').length, 0);
	});

	it('unione non riuscita: resta il motivo e si puo riprovare', async () => {
		addBranch('wt-1', 'login-ad');
		replies.worktree_land = () => { throw { code: 'operation_in_progress', message: 'Rebase in corso' }; };
		await laneLanding.request(project, laneId('wt-1'));
		assert.equal(stage('wt-1'), 'failed');
		assert.equal(laneLanding.unionFor(PROJECT, 'wt-1')?.error, 'Rebase in corso');
		assert.equal(laneStore.lanesFor(PROJECT).find((lane) => lane.laneId === 'wt-1')?.status, 'active');
	});

	it('annullare con main andato avanti chiede prima di aggiungere un commit', async () => {
		addBranch('wt-1', 'login-ad');
		await laneLanding.request(project, laneId('wt-1'));
		await settle();
		const record = main.landings[0]!;
		replies.worktree_closed_undo = (args) => {
			if (!args.revert) throw { code: 'target_moved', message: 'main e andato avanti' };
			return { branch: 'login-ad', tip: TIP, worktree: null, remote: null };
		};
		await laneLanding.undo(record);
		assert.equal(laneLanding.revertAsks(PROJECT).length, 1);
		await laneLanding.undo(record, true);
		assert.equal(laneLanding.revertAsks(PROJECT).length, 0);
		assert.equal(laneLanding.records[record]?.kind, 'undone');
	});

	describe('RAM-029: scheda nuovo ramo', () => {
		it('non crea niente finche non parte il messaggio e la × non lascia tracce', async () => {
			const session = fakeSession('wt-1', '/repos/app');
			await openBranchDraft(project);
			await openBranchDraft(project);
			assert.equal(project.lane.laneId, 'wt-1');
			assert.equal(commands('worktree_create').length, 0);
			assert.equal(laneStore.lanesFor(PROJECT).length, 1);
			await discardBranchDraft(project);
			assert.equal(project.lane.laneId, 'main');
			assert.equal(branchDrafts.forProject(PROJECT), null);
			assert.equal(session.closed, true);
		});

		it('con main al lavoro la scheda resta aperta e non occupa il ramo di main', async () => {
			main.isStreaming = true;
			const session = fakeSession('wt-1', '/repos/app');
			await openBranchDraft(project);
			assert.deepEqual(executionClaimsForSnapshot().map((claim) => claim.laneId), ['main']);
			assert.equal(executionElsewhere(project), null);
			session.isStreaming = true;
			assert.deepEqual(executionClaimsForSnapshot().map((claim) => claim.laneId), ['main']);
			session.isStreaming = false;

			// Una corsia vera sullo stesso ramo porta ancora dove si lavora (R-MI-94).
			branchDrafts.remove(PROJECT);
			assert.equal(executionElsewhere(project)?.laneId, 'main');
		});

		it('il primo messaggio crea un ramo solo, sposta la chat e gli da un nome', async () => {
			const session = fakeSession('wt-1', '/repos/app');
			replies.worktree_create = { workspacePath: '/repos/.omp-wt-app-wt-1', branch: 'omp/lane-wt-1', baseCommit: TIP, targetBranch: 'main' };
			replies.generate_lane_name = 'Login AD';
			await openBranchDraft(project);
			const gate = branchDrafts.gateFor(PROJECT, 'wt-1')!;
			const [first, second] = await Promise.all([gate('Aggiungi il login'), gate('Aggiungi il login')]);
			await settle();
			assert.deepEqual([first, second], [true, false]);
			assert.equal(commands('worktree_create').length, 1);
			assert.equal(session.cwd, '/repos/.omp-wt-app-wt-1');
			assert.equal(session.reopened, 1);
			assert.equal(branchDrafts.gateFor(PROJECT, 'wt-1'), null);
			assert.equal(laneStore.lanesFor(PROJECT).find((lane) => lane.laneId === 'wt-1')?.branch, 'login-ad');
		});

		it('un task fa nascere il ramo della scheda e riceve la sua corsia (RAM-040)', async () => {
			fakeSession('wt-1', '/repos/app');
			replies.worktree_create = { workspacePath: '/repos/.omp-wt-app-wt-1', branch: 'omp/lane-wt-1', baseCommit: TIP, targetBranch: 'main' };
			await openBranchDraft(project);
			const lane = await startBranchDraft(PROJECT, laneId('wt-1'), 'Correggi il login');
			await settle();
			assert.equal(lane?.laneId, 'wt-1');
			assert.equal(lane?.workspacePath, '/repos/.omp-wt-app-wt-1');
			assert.equal(project.lane.laneId, 'wt-1');
			assert.equal(branchDrafts.forProject(PROJECT), null);
			assert.equal(commands('worktree_create').length, 1);
		});

		it('se la cartella non nasce la scheda resta con il motivo', async () => {
			const session = fakeSession('wt-1', '/repos/app');
			replies.worktree_create = () => { throw { code: 'path_collision', message: 'Disco pieno' }; };
			await openBranchDraft(project);
			assert.equal(await branchDrafts.gateFor(PROJECT, 'wt-1')!('Aggiungi il login'), false);
			assert.equal(branchDrafts.forProject(PROJECT)?.error, 'Disco pieno');
			assert.equal(branchDrafts.forProject(PROJECT)?.creating, false);
			assert.equal(session.cwd, '/repos/app');
		});
	});
});
