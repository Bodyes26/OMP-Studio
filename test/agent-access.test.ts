import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	createAgentAccessHandler,
	type AgentAccessContext,
	type AgentCloseReason,
	type AgentKnownProject,
	type AgentOriginInfo,
	type AgentProjectFolder,
	type AgentProjectInfo,
	type AgentSessionInfo,
	type AgentTaskInfo
} from '../src/lib/agentAccess/handler.ts';
import { AgentControlStore, AgentJobRecordStore, agentControl } from '../src/lib/agentAccess/control.svelte.ts';
import { releaseUnreachable } from '../src/lib/agentAccess/store.svelte.ts';
import { decodeCursor, encodeCursor } from '../src/lib/agentAccess/jobs.ts';
import type { AgentCommandEvent, AgentPrincipal, AgentOp, AgentScope, JobUpdate, JobView } from '../src/lib/agentAccess/protocol.ts';
import type { RunTaskOutcome } from '../src/lib/remote/commands.ts';
import type { TranscriptEntry } from '../src/lib/agent/session.svelte.ts';
import type { PreviewRenderAck } from '../src/lib/prototype/renderRequests.ts';

const PROJECT = '/tmp/demo-project';
const HOST = 'host-1';

const hermes: AgentPrincipal = { id: 'c-hermes', name: 'Hermes test', scopes: ['read', 'queue', 'start', 'present'], projects: [PROJECT], allProjects: false };

interface Result {
	ok: boolean;
	error?: Record<string, unknown>;
	data?: unknown;
}

interface EnqueueData { stage: string; created: boolean; autoStart: boolean; job: JobView }
interface StartData { outcome: string; confirmation?: { confirmationId: string; where: string }; job: JobView }
interface GetJobData { job: JobView; updates: JobUpdate[]; cursor: string; cursorExpired: boolean }
interface ListJobsData { jobs: JobView[] }
interface AbortData { outcome: string; job: JobView }
interface PresentData { presented: boolean; focus: string; preview?: Record<string, unknown>; where?: string }
interface SnapshotData { image: { mimeType: string }; staticHtml: { limits: string } | null; htmlOmitted?: string; unavailable: string[] }

/** Dati di una risposta riuscita; il tipo e' quello documentato per l'operazione. */
function dataOf<T>(result: Result): T {
	assert.equal(result.ok, true, JSON.stringify(result.error));
	return result.data as T;
}

interface Fixture {
	call(op: AgentOp, args: Record<string, unknown>, client?: AgentPrincipal): Promise<Result>;
	tasks: Map<string, AgentTaskInfo>;
	origins: Map<string, AgentOriginInfo>;
	sessions: Map<string, AgentSessionInfo>;
	confirmations: Map<string, { id: string; kind: string; message: string; files?: string[] }>;
	prompts: Array<{ requestId: string; method: string; title: string; options: string[]; sessionId: string }>;
	control: AgentControlStore;
	records: AgentJobRecordStore;
	/** Un avvio nuovo di Studio: restano solo le ricevute e il conduttore. */
	observe(): void;
	completions: Map<string, { id: string; at: number }>;
	open: AgentProjectInfo[];
	known: AgentKnownProject[];
	folders: AgentProjectFolder[];
	closeBlockers: Map<string, AgentCloseReason[]>;
	calls: {
		deliver: number;
		runTask: number;
		destinations: string[];
		deleteTask: number;
		abort: number;
		present: string[][];
		notices: string[];
		opened: string[];
		created: string[];
		/** `staticHtml` chiesto a ogni render (RV11-20). */
		renders: boolean[];
		answers: Array<{ requestId: string; answer: unknown }>;
		sent: Array<{ sessionId: string; text: string; mode: string }>;
		dispatch: string[][];
		roles: Array<string | undefined>;
	};
}

function fixture(
	options: {
		runTask?: (taskId: string, destination: 'auto' | 'new_lane') => Promise<RunTaskOutcome | void>;
		render?: () => Promise<PreviewRenderAck | null>;
		/** Risposta di Rust a `command_alive`: falsa dopo una revoca (RV11-19). */
		alive?: () => boolean;
		sendMessage?: () => Promise<void>;
		/** Accesso vivo del client: falso dopo una revoca o un permesso tolto. */
		converse?: (clientId: string, projectId: string) => boolean;
	} = {}
): Fixture {
	const tasks = new Map<string, AgentTaskInfo>();
	const receipts = new Map<string, { taskId: string; at: number; projectKey: string }>();
	const origins = new Map<string, AgentOriginInfo>();
	const sessions = new Map<string, AgentSessionInfo>();
	const confirmations = new Map<string, { id: string; kind: string; message: string; files?: string[] }>();
	const principals = new Map<string, AgentPrincipal>();
	const prompts: Array<{ requestId: string; method: string; title: string; options: string[]; sessionId: string }> = [];
	const completions = new Map<string, { id: string; at: number }>();
	const calls: Fixture['calls'] = { deliver: 0, runTask: 0, destinations: [], deleteTask: 0, abort: 0, present: [], notices: [], opened: [], created: [], renders: [], answers: [], sent: [], dispatch: [], roles: [] };
	const control = new AgentControlStore();
	const records = new AgentJobRecordStore();
	const open: AgentProjectInfo[] = [
		{ id: PROJECT, name: 'Demo', canonicalProjectPath: PROJECT, remote: false, external: false, autoDispatch: true },
		{ id: '/tmp/other', name: 'Other', canonicalProjectPath: '/tmp/other', remote: false, external: false, autoDispatch: false },
		{ id: 'peer::/x', name: 'Remote', canonicalProjectPath: '/x', remote: true, external: false, autoDispatch: false }
	];
	const known: AgentKnownProject[] = [];
	const folders: AgentProjectFolder[] = [];
	const closeBlockers = new Map<string, AgentCloseReason[]>();
	const results = new Map<string, Result>();
	let counter = 0;

	const ctx: AgentAccessContext = {
		bootId: 'boot-1',
		projects: () => open,
		lanes: () => [
			{ laneId: 'main', title: 'Main', kind: 'main', status: 'active', agentState: 'idle', branch: 'main', workspacePath: PROJECT },
			{ laneId: 'wt-1', title: 'Demo UI', kind: 'worktree', status: 'active', agentState: 'working', branch: 'omp/lane-wt-1', workspacePath: '/tmp/wt-1' }
		],
		control,
		canConverse: (clientId, projectId) => {
			if (options.converse) return options.converse(clientId, projectId);
			const client = principals.get(clientId);
			return Boolean(
				client &&
				client.scopes.includes('read') &&
				client.scopes.includes('answer') &&
				(client.allProjects || client.projects.includes(projectId))
			);
		},
		records,
		answerPrompt: async (_projectId, _laneId, requestId, answer) => {
			const index = prompts.findIndex((prompt) => prompt.requestId === requestId);
			if (index < 0) return false;
			prompts.splice(index, 1);
			calls.answers.push({ requestId, answer });
			return true;
		},
		answerDispatch: async (_projectId, _confirmationId, accepted) => {
			calls.dispatch.push(accepted);
		},
		sendMessage: async ({ sessionId, text, mode }) => {
			await options.sendMessage?.();
			calls.sent.push({ sessionId, text, mode });
		},
		roles: () => [{ id: 'slow', label: 'Slow', model: 'anthropic/claude' }],
		quota: async () => ({ readAt: 1, providers: [] }),
		quotaAlert: () => null,
		deliver: async ({ projectPath, deliveryId, prompt, role }) => {
			calls.deliver += 1;
			calls.roles.push(role);
			const known = receipts.get(deliveryId);
			if (known) return { taskId: known.taskId, created: false };
			const taskId = `task-${++counter}`;
			receipts.set(deliveryId, { taskId, at: 1000 + counter, projectKey: projectPath });
			tasks.set(taskId, { id: taskId, prompt, status: 'queued', manualStartOnly: true, hasSchedule: false, createdAt: 1000 + counter, title: 'Demo UI' });
			return { taskId, created: true };
		},
		receipt: (_path, deliveryId) => receipts.get(deliveryId),
		deliveries: (prefix) =>
			[...receipts.entries()]
				.filter(([deliveryId]) => deliveryId.startsWith(prefix))
				.map(([deliveryId, receipt]) => ({ projectKey: receipt.projectKey, deliveryId, taskId: receipt.taskId, at: receipt.at })),
		projectKey: (path) => path,
		task: (_path, taskId) => tasks.get(taskId),
		origin: (_path, taskId) => origins.get(taskId),
		confirmationFor: (_projectId, taskId) => confirmations.get(taskId) ?? null,
		runTask: async (_projectId, taskId, destination) => {
			calls.runTask += 1;
			calls.destinations.push(destination);
			if (options.runTask) return options.runTask(taskId, destination);
			tasks.delete(taskId);
			origins.set(taskId, {
				sessionId: 'sess-1', laneId: 'wt-1', laneTitle: 'Demo UI', branch: 'omp/lane-wt-1',
				workspacePath: '/tmp/wt-1', launchedAt: 2000, title: 'Demo UI', prompt: 'Build a demo card'
			});
			sessions.set('wt-1', session([]));
			return { kind: 'started', laneId: 'wt-1' };
		},
		deleteTask: async (_projectId, taskId) => {
			calls.deleteTask += 1;
			tasks.delete(taskId);
		},
		abortLane: async () => {
			calls.abort += 1;
		},
		session: (_projectId, laneId) => sessions.get(laneId),
		prompts: () => prompts,
		completion: (sessionId) => completions.get(sessionId) ?? null,
		presentPreview: async (projectId, laneId, filePath) => {
			calls.present.push([projectId, laneId, filePath]);
		},
		renderPreview: async ({ staticHtml }) => {
			calls.renders.push(staticHtml);
			const render = options.render ?? (async () => ({ ok: true, errors: [], width: 800, height: 600, snapshot: { mimeType: 'image/png', data: 'iVBORw0KGgo=' }, staticHtml: '<!doctype html><p>ok</p>' }));
			return render();
		},
		notify: (_client, _project, action) => {
			calls.notices.push(action);
		},
		knownProjects: () => known,
		projectFolders: async () => ({ root: '/tmp/projects', folders, truncated: false }),
		openProject: async (target) => {
			const path = 'path' in target ? target.path : folders.find((folder) => folder.folder === target.folder)?.path;
			if (!path) throw new Error('folder not found');
			const id = known.find((candidate) => candidate.path === path)?.id ?? `id-${path}`;
			if (!open.some((project) => project.id === id)) {
				open.push({ id, name: path.split('/').pop() ?? path, canonicalProjectPath: path, remote: false, external: false, autoDispatch: false });
				calls.opened.push(id);
			}
			return { projectId: id };
		},
		createProject: async (name) => {
			const id = `new-${name}`;
			open.push({ id, name, canonicalProjectPath: `/tmp/projects/${name}`, remote: false, external: false, autoDispatch: false });
			calls.created.push(name);
			return { projectId: id };
		},
		closeProject: async (projectId) => {
			const index = open.findIndex((project) => project.id === projectId);
			if (index < 0) return { kind: 'not_open' };
			const reasons = closeBlockers.get(projectId);
			if (reasons) return { kind: 'needs_confirmation', reasons };
			const [closed] = open.splice(index, 1);
			// Chiudere non dimentica: il progetto resta nel catalogo dei noti.
			if (!known.some((candidate) => candidate.id === closed.id)) {
				known.push({ id: closed.id, name: closed.name, path: closed.canonicalProjectPath! });
			}
			return { kind: 'closed' };
		},
		commandAlive: async () => options.alive?.() ?? true,
		reportResult: async (commandId, ok, error, data) => {
			results.set(commandId, { ok, error, data });
		}
	};

	const handle = createAgentAccessHandler(ctx);
	async function call(op: AgentOp, args: Record<string, unknown>, client: AgentPrincipal = hermes): Promise<Result> {
		const commandId = `cmd-${++counter}`;
		principals.set(client.id, client);
		const event: AgentCommandEvent = { commandId, op, args, client, hostId: HOST };
		await handle(event);
		return results.get(commandId)!;
	}
	return { call, control, records, observe: () => handle.observe(HOST), tasks, origins, sessions, confirmations, prompts, completions, open, known, folders, closeBlockers, calls };
}

function session(entries: TranscriptEntry[], state: Partial<AgentSessionInfo> = {}): AgentSessionInfo {
	return {
		sessionId: 'sess-1', isOpen: true, exited: false, agentState: 'idle', isStreaming: false,
		backgroundPending: false, blockedQuota: false, entries, ...state
	};
}

const user = (id: number): TranscriptEntry => ({ id, kind: 'user', content: 'secret prompt text' } as TranscriptEntry);
const assistant = (id: number, text: string, stopReason = 'stop'): TranscriptEntry =>
	({ id, kind: 'assistant', blocks: [{ type: 'thinking', text: 'hidden reasoning' }, { type: 'text', text }], stopReason } as TranscriptEntry);
const previewTool = (id: number, toolCallId: string, details: Record<string, unknown>, isError = false): TranscriptEntry =>
	({
		id, kind: 'tool', toolCallId, toolName: 'studio_preview', args: { title: 'Demo card', code: '<div>x</div>' },
		result: { content: [{ type: 'text', text: 'tool output with /private/path' }], details, isError }, running: false, startedAt: 1, endedAt: 2
	} as TranscriptEntry);
const bashTool = (id: number): TranscriptEntry =>
	({ id, kind: 'tool', toolCallId: `bash-${id}`, toolName: 'bash', args: { command: 'cat ~/.ssh/id_rsa' }, result: { content: [{ type: 'text', text: 'KEY' }] }, running: false, startedAt: 1 } as TranscriptEntry);
/** `studio_preview` lanciato come comando dentro `bash`, con i dettagli che omp registra (sessione reale del 2026-12-08). */
const bashPreview = (id: number, inner: Record<string, unknown> | undefined, exitCode = 0): TranscriptEntry =>
	({
		id, kind: 'tool', toolCallId: `toolu-${id}`, toolName: 'bash',
		args: { command: "studio_preview - <<'EOF'\n{...}\nEOF" },
		result: {
			content: [{ type: 'text', text: 'tool output with /private/path' }],
			isError: exitCode !== 0,
			details: {
				exitCode,
				toolCommands: [
					{ tool: 'studio_preview', mode: 'help', exitCode: 0 },
					{ tool: 'studio_preview', mode: 'execute', exitCode, tier: 'write', args: { title: 'Static card', code: '<style>.c{}</style><div class="c">x</div>' }, inner }
				]
			}
		},
		running: false, startedAt: 1, endedAt: 2
	} as TranscriptEntry);

async function enqueueAndStart(fx: Fixture): Promise<string> {
	const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-1' }));
	const jobId = queued.job.ref.jobId;
	dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }));
	return jobId;
}

describe('accesso agenti: coda e idempotenza', () => {
	it('accoda un task vero, solo manuale, e un retry con la stessa chiave non crea doppioni', async () => {
		const fx = fixture();
		const first = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-1' }));
		assert.equal(first.stage, 'persisted');
		assert.equal(first.created, true);
		assert.equal(first.autoStart, false);
		assert.equal(first.job.status, 'queued');
		assert.equal(first.job.reason, 'manual_start');
		assert.equal(first.job.ref.hostId, HOST);

		const retry = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-1' }));
		assert.equal(retry.created, false);
		assert.equal(retry.job.ref.jobId, first.job.ref.jobId);
		assert.equal(fx.tasks.size, 1);
		assert.deepEqual(fx.calls.notices, ['enqueued'], 'un solo avviso per un solo lavoro');

		const conflict = await fx.call('enqueue', { projectId: PROJECT, prompt: 'Something else', idempotencyKey: 'demo-1' });
		assert.equal(conflict.ok, false);
		assert.equal(conflict.error?.code, 'conflict');
		assert.equal(fx.tasks.size, 1);
	});

	it('rifiuta senza effetti progetto non ammesso, copia remota, chiave o prompt non validi', async () => {
		const fx = fixture();
		const other = await fx.call('enqueue', { projectId: '/tmp/other', prompt: 'x', idempotencyKey: 'k' });
		assert.equal(other.error?.code, 'project_not_allowed');
		const remoteClient = { ...hermes, projects: [PROJECT, 'peer::/x'] };
		const remote = await fx.call('enqueue', { projectId: 'peer::/x', prompt: 'x', idempotencyKey: 'k' }, remoteClient);
		assert.equal(remote.error?.code, 'unsupported');
		const badKey = await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'no spaces allowed' });
		assert.equal(badKey.error?.code, 'invalid_request');
		const empty = await fx.call('enqueue', { projectId: PROJECT, prompt: '  ', idempotencyKey: 'k' });
		assert.equal(empty.error?.code, 'invalid_request');
		const notOpen = await fx.call('list_lanes', { projectId: '/tmp/closed' }, { ...hermes, projects: ['/tmp/closed'] });
		assert.equal(notOpen.error?.code, 'not_found');
		assert.equal(fx.calls.deliver, 0);
	});

	it('non mostra i lavori di un altro client', async () => {
		const fx = fixture();
		const jobId = await enqueueAndStart(fx);
		const intruder = { ...hermes, id: 'c-other', name: 'Other agent' };
		const read = await fx.call('get_job', { projectId: PROJECT, jobId }, intruder);
		assert.equal(read.error?.code, 'not_found');
		assert.deepEqual(dataOf<ListJobsData>(await fx.call('list_jobs', {}, intruder)).jobs, []);
		const abort = await fx.call('abort', { projectId: PROJECT, jobId }, intruder);
		assert.equal(abort.error?.code, 'not_found');
		assert.equal(fx.calls.abort, 0);
		assert.equal(dataOf<ListJobsData>(await fx.call('list_jobs', {})).jobs[0].ref.jobId, jobId);
	});
});

describe('accesso agenti: avvio', () => {
	it('avvia una volta sola anche con richieste ripetute o simultanee', async () => {
		const gate = Promise.withResolvers<void>();
		const fx: Fixture = fixture({
			runTask: async (taskId) => {
				await gate.promise;
				fx.tasks.delete(taskId);
				fx.origins.set(taskId, { sessionId: 'sess-1', laneId: 'wt-1', laneTitle: 'Demo UI', branch: null, workspacePath: '/tmp/wt-1', launchedAt: 2000, title: 'Demo UI', prompt: 'Build a demo card' });
				fx.sessions.set('wt-1', session([], { agentState: 'working' }));
				return { kind: 'started', laneId: 'wt-1' };
			}
		});
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-1' }));
		const jobId = queued.job.ref.jobId;
		const first = fx.call('start', { projectId: PROJECT, jobId });
		const second = fx.call('start', { projectId: PROJECT, jobId });
		gate.resolve();
		const outcomes = (await Promise.all([first, second])).map((result) => dataOf<StartData>(result).outcome);
		assert.equal(fx.calls.runTask, 1);
		assert.deepEqual(outcomes.sort(), ['already_started', 'started']);
		const again = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }));
		assert.equal(again.outcome, 'already_started');
		assert.equal(again.job.ref.laneId, 'wt-1');
		assert.equal(again.job.ref.sessionId, 'sess-1');
		assert.equal(again.job.status, 'running');
		assert.equal(fx.calls.runTask, 1);
	});

	it('restituisce la conferma del dispatcher senza approvarla', async () => {
		const fx: Fixture = fixture({
			runTask: async (taskId) => {
				fx.confirmations.set(taskId, { id: `local_files:${taskId}`, kind: 'local_files', message: 'Review local files' });
				return { kind: 'needs_confirmation', confirmationId: `local_files:${taskId}`, message: 'Review local files' };
			}
		});
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-1' }));
		const jobId = queued.job.ref.jobId;
		const started = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }));
		assert.equal(started.outcome, 'needs_confirmation');
		assert.equal(started.confirmation?.confirmationId, `local_files:${jobId}`);
		assert.match(started.confirmation?.where ?? '', /OMP Studio/);
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.equal(read.job.status, 'waiting');
		assert.equal(read.job.reason, 'dispatch_confirmation');
		assert.equal(read.job.attention, true);
		const retry = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }));
		assert.equal(retry.outcome, 'needs_confirmation');
		assert.equal(fx.calls.runTask, 1, 'un nuovo avvio non scavalca la conferma aperta');
	});

	it("riporta blocchi dell'avvio come esito, con il lavoro ancora in coda", async () => {
		const fx = fixture({ runTask: async () => ({ kind: 'blocked', reason: 'Automation running' }) });
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-1' }));
		const started = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId }));
		assert.equal(started.outcome, 'blocked');
		assert.equal(started.job.status, 'queued');
	});
});

describe('accesso agenti: stato, cursore e domande', () => {
	it('legge aggiornamenti dopo il cursore senza prompt, ragionamento o output dei tool', async () => {
		const fx = fixture();
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([user(1), assistant(2, 'Working on it'), bashTool(3)], { agentState: 'working', isStreaming: true }));
		const first = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.equal(first.job.status, 'running');
		assert.deepEqual(first.updates.map((update) => update.kind), ['assistant', 'tool']);
		const serialized = JSON.stringify(first);
		for (const secret of ['secret prompt text', 'hidden reasoning', 'id_rsa', 'KEY"']) {
			assert.ok(!serialized.includes(secret), `non deve esporre ${secret}`);
		}
		fx.sessions.set('wt-1', session([user(1), assistant(2, 'Working on it'), bashTool(3), assistant(4, 'Done: the card is ready')]));
		fx.completions.set('sess-1', { id: 'done-1', at: 3000 });
		const next = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId, cursor: first.cursor }));
		assert.deepEqual(next.updates.map((update) => update.seq), [4]);
		assert.equal(next.cursorExpired, false);
		assert.equal(next.job.status, 'completed');
		assert.equal(next.job.final, true);
		assert.equal(next.job.result?.summary, 'Done: the card is ready');
	});

	it('legge gli aggiornamenti di sessioni oltre il limite di argomenti del motore JS', async () => {
		const fx = fixture();
		const jobId = await enqueueAndStart(fx);
		const history = Array.from({ length: 150_000 }, (_, i) => user(i + 1));
		fx.sessions.set('wt-1', session([...history, assistant(150_001, 'Done')]));
		const cursor = encodeCursor({ boot: 'boot-1', session: 'sess-1', seq: 150_000 });
		const next = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId, cursor }));
		assert.deepEqual(next.updates.map((update) => update.seq), [150_001]);
	});

	it('segnala il cursore scaduto dopo un riavvio e restituisce lo snapshot', async () => {
		const fx = fixture();
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([assistant(2, 'Hello')], { agentState: 'working' }));
		const stale = encodeCursor({ boot: 'previous-boot', session: 'sess-1', seq: 2 });
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId, cursor: stale }));
		assert.equal(read.cursorExpired, true);
		assert.deepEqual(read.updates, []);
		assert.equal(read.job.status, 'running');
		assert.equal(decodeCursor(read.cursor)?.boot, 'boot-1');
	});

	it('mostra le domande aperte come attesa, da risolvere in Studio', async () => {
		const fx = fixture();
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([assistant(2, 'Which colour?')], { agentState: 'attention' }));
		fx.prompts.push({ requestId: 'req-1', method: 'select', title: 'Pick a colour', options: ['Blue', 'Green'], sessionId: 'sess-1' });
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.equal(read.job.status, 'waiting');
		assert.equal(read.job.reason, 'agent_question');
		assert.equal(read.job.questions[0].answerIn, 'studio');
		assert.deepEqual(read.job.questions[0].options, ['Blue', 'Green']);
	});

	it('annulla un lavoro in coda e interrompe uno in corsa, con i permessi giusti', async () => {
		const fx = fixture();
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-q' }));
		const noQueue: AgentPrincipal = { ...hermes, scopes: ['read', 'start'] };
		const denied = await fx.call('abort', { projectId: PROJECT, jobId: queued.job.ref.jobId }, noQueue);
		assert.equal(denied.error?.code, 'forbidden');
		const cancelled = dataOf<AbortData>(await fx.call('abort', { projectId: PROJECT, jobId: queued.job.ref.jobId }));
		assert.equal(cancelled.outcome, 'cancelled');
		assert.equal(cancelled.job.status, 'cancelled');

		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([assistant(2, 'Working')], { agentState: 'working' }));
		const stopped = dataOf<AbortData>(await fx.call('abort', { projectId: PROJECT, jobId }));
		assert.equal(stopped.outcome, 'abort_requested');
		assert.equal(fx.calls.abort, 1);
		fx.sessions.set('wt-1', session([assistant(2, 'Working', 'aborted')]));
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.equal(read.job.status, 'interrupted');
		assert.equal(read.job.reason, 'aborted');
	});
});

describe('accesso agenti: anteprime', () => {
	it('elenca le anteprime del lavoro, le presenta nella sua corsia e ne restituisce lo snapshot', async () => {
		const fx = fixture();
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([previewTool(5, 'call-ok', { filePath: 'proto/demo-card.html', width: 640, height: 480 })]));
		fx.completions.set('sess-1', { id: 'done', at: 1 });
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		const preview = read.job.previews[0];
		assert.deepEqual(
			{ id: preview.previewId, kind: preview.kind, render: preview.render, file: preview.filePath },
			{ id: 'call-ok', kind: 'html', render: 'rendered', file: 'proto/demo-card.html' }
		);
		const presented = dataOf<PresentData>(await fx.call('present_preview', { projectId: PROJECT, jobId, previewId: 'call-ok' }));
		assert.equal(presented.presented, true);
		assert.equal(presented.focus, 'not_requested');
		assert.deepEqual(fx.calls.present, [[PROJECT, 'wt-1', 'proto/demo-card.html']]);
		const shot = dataOf<SnapshotData>(await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'call-ok' }));
		assert.equal(shot.image.mimeType, 'image/png');
		assert.equal(shot.staticHtml, null, 'senza includeHtml niente HTML');
		const withHtml = dataOf<SnapshotData>(await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'call-ok', includeHtml: true }));
		assert.match(withHtml.staticHtml!.limits, /CSP/);
		assert.deepEqual(fx.calls.renders, [false, true], "l'HTML si produce solo se chiesto (RV11-20)");
	});

	it('con un HTML enorme il PNG arriva lo stesso e l HTML resta fuori (RV11-20)', async () => {
		const fx = fixture({
			render: async () => ({ ok: true, errors: [], width: 800, height: 600, snapshot: { mimeType: 'image/png', data: 'iVBORw0KGgo=' }, staticHtml: 'x'.repeat(11 * 1024 * 1024) })
		});
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([previewTool(5, 'call-ok', { filePath: 'proto/demo-card.html', width: 640, height: 480 })]));
		const shot = dataOf<SnapshotData>(await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'call-ok', includeHtml: true }));
		assert.equal(shot.image.mimeType, 'image/png');
		assert.equal(shot.staticHtml, null);
		assert.equal(shot.htmlOmitted, 'too_large');
	});

	it('una revoca arrivata mentre il comando era in volo non avvia, non accoda e non apre (RV11-19)', async () => {
		let alive = true;
		const fx = fixture({ alive: () => alive });
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'rev' }));
		alive = false;
		const start = await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId });
		assert.equal(start.ok, false);
		assert.equal(start.error?.code, 'studio_unavailable');
		assert.equal(start.error?.outcome, 'none');
		assert.equal(fx.calls.runTask, 0, 'nessun avvio');
		const second = await fx.call('enqueue', { projectId: PROJECT, prompt: 'altro', idempotencyKey: 'rev-2' });
		assert.equal(second.error?.code, 'studio_unavailable');
		assert.equal(fx.calls.deliver, 1, 'nessuna consegna dopo la revoca');
		const closed = await fx.call('close_project', { projectId: '/tmp/other' }, { ...hermes, allProjects: true, scopes: [...hermes.scopes, 'manage'] });
		assert.equal(closed.error?.code, 'studio_unavailable');
		assert.ok(fx.open.some((project) => project.id === '/tmp/other'), 'progetto ancora aperto');
	});

	it('rifiuta anteprime estranee al lavoro, non supportate o con render fallito', async () => {
		const fx = fixture({
			render: async () => ({ ok: false, errors: [{ message: 'ReferenceError: x is not defined' }], width: 0, height: 0 })
		});
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([previewTool(5, 'call-ok', { filePath: 'proto/demo-card.html' }), bashTool(6)]));
		const foreign = await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'call-from-another-job' });
		assert.equal(foreign.error?.code, 'not_found');
		const notPreview = await fx.call('present_preview', { projectId: PROJECT, jobId, previewId: 'bash-6' });
		assert.equal(notPreview.error?.code, 'unsupported');
		const failed = await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'call-ok' });
		assert.equal(failed.ok, false);
		assert.equal(failed.error?.code, 'render_failed');
		assert.equal(failed.error?.render, 'render_errors');
		assert.equal(failed.data, undefined, 'nessuna immagine da un render fallito');
		assert.equal(fx.calls.present.length, 0);
	});

	it('distingue un render non confermato da uno riuscito', async () => {
		const fx = fixture({ render: async () => null });
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([previewTool(5, 'call-slow', { filePath: 'proto/slow.html', timeout: true })]));
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.equal(read.job.previews[0].render, 'unconfirmed');
		const shot = await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'call-slow' });
		assert.equal(shot.error?.code, 'render_failed');
		assert.equal(shot.error?.render, 'unconfirmed');
	});

	it('riconosce studio_preview lanciato come comando bash e lo collega al lavoro', async () => {
		const fx = fixture({
			render: async () => ({ ok: true, errors: [], width: 640, height: 320, snapshot: { mimeType: 'image/png', data: 'iVBORw0KGgo=' }, staticHtml: '<!doctype html><p>ok</p>' })
		});
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([assistant(2, 'Preparing'), bashPreview(3, { filePath: 'proto/static-card.html', width: 640, height: 320, hasSnapshot: false })], { agentState: 'working', isStreaming: true }));
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.deepEqual(
			read.job.previews.map((preview) => ({ id: preview.previewId, render: preview.render, file: preview.filePath, title: preview.title })),
			[{ id: 'toolu-3:1', render: 'rendered', file: 'proto/static-card.html', title: 'Static card' }]
		);
		const update = read.updates.find((candidate) => candidate.seq === 3);
		assert.equal(update?.kind, 'preview');
		assert.deepEqual(update?.previewIds, ['toolu-3:1']);
		assert.ok(!JSON.stringify(read).includes('/private/path'), "niente output del tool");

		const presented = dataOf<PresentData>(await fx.call('present_preview', { projectId: PROJECT, jobId, previewId: 'toolu-3:1' }));
		assert.equal(presented.presented, true);
		assert.deepEqual(fx.calls.present, [[PROJECT, 'wt-1', 'proto/static-card.html']]);
		const shot = dataOf<SnapshotData>(await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'toolu-3:1' }));
		assert.equal(shot.image.mimeType, 'image/png');
	});

	it("riporta l'errore di render di un studio_preview in bash senza immagine, e ignora bash senza esito del tool", async () => {
		const fx = fixture({
			render: async () => ({ ok: false, errors: [{ message: 'Script error.' }], width: 0, height: 0 })
		});
		const jobId = await enqueueAndStart(fx);
		fx.sessions.set('wt-1', session([bashPreview(3, { filePath: 'proto/broken.html', errors: [{ message: 'Script error.', line: 0, column: 0 }] }, 1), bashTool(4)]));
		fx.completions.set('sess-1', { id: 'done', at: 1 });
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.deepEqual(
			read.job.previews.map((preview) => ({ id: preview.previewId, render: preview.render, errors: preview.errors })),
			[{ id: 'toolu-3:1', render: 'render_errors', errors: ['Script error.'] }],
			'un bash che scrive in proto/ senza il tool non e una anteprima'
		);
		const shot = await fx.call('preview_snapshot', { projectId: PROJECT, jobId, previewId: 'toolu-3:1' });
		assert.equal(shot.error?.code, 'render_failed');
		assert.equal(shot.error?.render, 'render_errors');
		assert.equal(shot.data, undefined);
		const helpOnly = await fx.call('present_preview', { projectId: PROJECT, jobId, previewId: 'toolu-3:0' });
		assert.equal(helpOnly.error?.code, 'not_found', '`--help` non produce anteprime');
		const unsaved = await fx.call('present_preview', { projectId: PROJECT, jobId, previewId: 'toolu-3' });
		assert.equal(unsaved.error?.code, 'unsupported');
		assert.equal(fx.calls.present.length, 0);
	});
});

interface StartedData extends StartData {
	laneId?: string | null;
	code?: string;
	reason?: string;
	destination: JobView['destination'];
}

/** Avvio sulla Principale come lo fa il dispatcher: sessione nuova della corsia, scelta motivata. */
function startInMain(fx: Fixture, sessionId: string, entries: TranscriptEntry[], state: Partial<AgentSessionInfo> = {}) {
	return async (taskId: string): Promise<RunTaskOutcome> => {
		fx.tasks.delete(taskId);
		fx.origins.set(taskId, {
			sessionId, laneId: 'main', laneTitle: 'Main', branch: 'main', workspacePath: PROJECT,
			launchedAt: 3000, title: 'Demo UI', prompt: 'Build a demo card'
		});
		fx.sessions.set('main', session(entries, { sessionId, ...state }));
		return { kind: 'started', laneId: 'main', choice: { laneId: 'main', destination: 'main', reason: 'main_idle' } };
	};
}

describe('accesso agenti: destinazione predefinita dell\'avvio', () => {
	it('chiede la destinazione predefinita e riporta dove e perche\' e\' partito', async () => {
		let fx!: Fixture;
		fx = fixture({ runTask: (taskId) => startInMain(fx, 'sess-main-1', [user(1)], { isStreaming: true, agentState: 'working' })(taskId) });
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'main-1' }));
		const started = dataOf<StartedData>(await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId }));
		assert.deepEqual(fx.calls.destinations, ['auto']);
		assert.equal(started.outcome, 'started');
		assert.deepEqual(started.destination, { kind: 'main', laneId: 'main', branch: 'main', reason: 'main_idle' });
		assert.equal(started.job.status, 'running');
		// Ripetere l'avvio non ne crea un secondo e ripete la stessa destinazione.
		const again = dataOf<StartedData>(await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId }));
		assert.equal(again.outcome, 'already_started');
		assert.equal(again.destination?.reason, 'main_idle');
		assert.equal(fx.calls.runTask, 1);
	});

	it('passa new_lane solo se chiesto esplicitamente e rifiuta destinazioni sconosciute', async () => {
		const fx = fixture();
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'wt-1' }));
		const bad = await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId, destination: 'lane:wt-9' });
		assert.equal(bad.error?.code, 'invalid_request');
		assert.equal(fx.calls.runTask, 0);
		dataOf<StartedData>(await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId, destination: 'new_worktree' }));
		assert.deepEqual(fx.calls.destinations, ['new_lane']);
	});

	it('Principale ferma per quota: blocco con il motivo, nessun worktree', async () => {
		const fx = fixture({
			runTask: async () => ({ kind: 'blocked', code: 'main_blocked', reason: 'La Principale è ferma: quota esaurita.' })
		});
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'q-1' }));
		const blocked = dataOf<StartedData>(await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId }));
		assert.equal(blocked.outcome, 'blocked');
		assert.equal(blocked.code, 'main_blocked');
		assert.match(blocked.reason ?? '', /quota/);
		assert.equal(blocked.job.status, 'queued');
		assert.equal(blocked.job.destination, null);
	});

	it('due lavori consecutivi sulla Principale restano ciascuno con la sua sessione', async () => {
		let fx!: Fixture;
		let next = 0;
		fx = fixture({
			runTask: (taskId) => {
				next += 1;
				return next === 1
					? startInMain(fx, 'sess-A', [user(1), previewTool(2, 'prev-A', { filePath: 'proto/a.html' }), assistant(3, 'Card A pronta')])(taskId)
					: startInMain(fx, 'sess-B', [user(1)], { isStreaming: true, agentState: 'working' })(taskId);
			}
		});
		const a = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'A', idempotencyKey: 'seq-a' })).job.ref.jobId;
		const b = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'B', idempotencyKey: 'seq-b' })).job.ref.jobId;
		dataOf<StartedData>(await fx.call('start', { projectId: PROJECT, jobId: a }));
		fx.completions.set('sess-A', { id: 'done-A', at: 3500 });
		const doneA = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId: a }));
		assert.equal(doneA.job.status, 'completed');
		assert.equal(doneA.job.previews[0]?.previewId, 'prev-A');

		// B parte sulla stessa Principale: sessione nuova, A non diventa «in corso».
		dataOf<StartedData>(await fx.call('start', { projectId: PROJECT, jobId: b }));
		const jobA = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId: a }));
		const jobB = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId: b }));
		assert.equal(jobA.job.ref.sessionId, 'sess-A');
		assert.equal(jobB.job.ref.sessionId, 'sess-B');
		assert.equal(jobA.job.status, 'completed');
		assert.equal(jobA.job.result?.summary, 'Card A pronta');
		assert.deepEqual(jobA.job.previews.map((preview) => preview.previewId), ['prev-A']);
		assert.equal(jobA.updates.length, 0, 'gli aggiornamenti di B non finiscono in A');
		assert.equal(jobB.job.status, 'running');
		// L'anteprima di A resta presentabile; interrompere A non tocca B.
		dataOf(await fx.call('present_preview', { projectId: PROJECT, jobId: a, previewId: 'prev-A' }));
		assert.deepEqual(fx.calls.present.at(-1), [PROJECT, 'main', 'proto/a.html']);
		const abortA = await fx.call('abort', { projectId: PROJECT, jobId: a });
		assert.equal(abortA.error?.code, 'rejected');
		assert.equal(fx.calls.abort, 0);
	});

	it('un seguito scritto dopo la fine del turno non riapre il lavoro', async () => {
		let fx!: Fixture;
		fx = fixture({
			runTask: (taskId) =>
				startInMain(fx, 'sess-C', [user(1), assistant(2, 'Fatto'), user(3), assistant(4, 'Altro lavoro dell\'utente', 'toolUse')], {
					isStreaming: true,
					agentState: 'working'
				})(taskId)
		});
		const jobId = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'C', idempotencyKey: 'follow' })).job.ref.jobId;
		dataOf<StartedData>(await fx.call('start', { projectId: PROJECT, jobId }));
		fx.prompts.push({ requestId: 'q-user', method: 'select', title: 'Domanda del seguito', options: ['a'], sessionId: 'sess-C' });
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.equal(read.job.status, 'completed');
		assert.equal(read.job.result?.summary, 'Fatto');
		assert.equal(read.job.questions.length, 0);
		assert.deepEqual(read.updates.map((update) => update.text), ['Fatto']);
	});
});

interface ProjectsData { scope: string; projects: Array<{ projectId: string | null; name: string; state?: string; open: boolean; folder?: string }> }
interface OpenData { outcome: string; focus: string; project: { projectId: string; name: string } }
interface CloseData { outcome: string; reasons?: string[]; deleted?: boolean }

const manager: AgentPrincipal = { ...hermes, scopes: ['read', 'queue', 'start', 'manage'], allProjects: true };

describe('accesso agenti: perimetro dei progetti', () => {
	it('con l\'elenco ristretto vede solo i progetti scelti e non apre o crea fuori perimetro', async () => {
		const fx = fixture();
		const restricted: AgentPrincipal = { ...hermes, scopes: ['read', 'manage'] };
		fx.known.push({ id: 'p-closed', name: 'Chiuso', path: '/tmp/projects/chiuso' });
		fx.folders.push({ name: 'mai-aperto', folder: 'mai-aperto', path: '/tmp/projects/mai-aperto', openProjectId: null, git: true });
		const found = dataOf<ProjectsData>(await fx.call('search_projects', {}, restricted));
		assert.equal(found.scope, 'selected');
		assert.deepEqual(found.projects.map((project) => project.projectId), [PROJECT]);
		for (const [op, args] of [
			['open_project', { projectId: 'p-closed' }],
			['open_project', { folder: 'mai-aperto' }],
			['create_project', { name: 'nuovo' }],
			['close_project', { projectId: '/tmp/other' }],
			['list_lanes', { projectId: '/tmp/other' }]
		] as Array<[AgentOp, Record<string, unknown>]>) {
			const refused = await fx.call(op, args, restricted);
			assert.equal(refused.error?.code, 'project_not_allowed', op);
		}
		assert.deepEqual([fx.calls.opened, fx.calls.created], [[], []]);
		assert.equal(fx.open.length, 3);
	});

	it('con «tutti i progetti» usa anche un progetto nato dopo, senza nuove spunte', async () => {
		const fx = fixture();
		fx.open.push({ id: 'p-future', name: 'Futuro', canonicalProjectPath: '/tmp/projects/futuro', remote: false, external: false, autoDispatch: false });
		const all: AgentPrincipal = { ...hermes, allProjects: true };
		const listed = dataOf<ProjectsData>(await fx.call('list_projects', {}, all));
		assert.equal(listed.scope, 'all');
		assert.ok(listed.projects.some((project) => project.projectId === 'p-future'));
		// Ambito «tutti»: anche i progetti registrati ma chiusi (R-AGA-20).
		fx.known.push({ id: 'p-closed', name: 'Chiuso', path: '/tmp/projects/chiuso' });
		const withClosed = dataOf<ProjectsData>(await fx.call('list_projects', {}, all));
		assert.deepEqual(
			withClosed.projects.find((project) => project.projectId === 'p-closed'),
			{ projectId: 'p-closed', name: 'Chiuso', location: 'projects/chiuso', open: false }
		);
		dataOf(await fx.call('list_lanes', { projectId: 'p-future' }, all));
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: 'p-future', prompt: 'x', idempotencyKey: 'fut' }, all));
		assert.equal(queued.created, true);
	});

	it('scopre, apre, chiude, riapre e crea progetti senza cambiare il primo piano', async () => {
		const fx = fixture();
		fx.known.push({ id: 'p-closed', name: 'Chiuso', path: '/tmp/projects/chiuso' });
		fx.folders.push(
			{ name: 'mai-aperto', folder: 'mai-aperto', path: '/tmp/projects/mai-aperto', openProjectId: null, git: true },
			{ name: 'chiuso', folder: 'chiuso', path: '/tmp/projects/chiuso', openProjectId: null, git: true }
		);
		const found = dataOf<ProjectsData>(await fx.call('search_projects', {}, manager));
		const states = Object.fromEntries(found.projects.map((project) => [project.projectId ?? project.folder, project.state]));
		assert.equal(states['p-closed'], 'closed');
		assert.equal(states['mai-aperto'], 'folder');
		assert.equal(found.projects.filter((project) => project.name.toLowerCase() === 'chiuso').length, 1, 'un progetto noto non torna anche come cartella');
		assert.ok(!JSON.stringify(found).includes('/tmp/projects/mai-aperto'), 'nessun percorso assoluto');

		const reopened = dataOf<OpenData>(await fx.call('open_project', { projectId: 'p-closed' }, manager));
		assert.deepEqual([reopened.outcome, reopened.focus, reopened.project.projectId], ['opened', 'not_requested', 'p-closed']);
		const again = dataOf<OpenData>(await fx.call('open_project', { projectId: 'p-closed' }, manager));
		assert.equal(again.outcome, 'already_open');
		const folder = dataOf<OpenData>(await fx.call('open_project', { folder: 'mai-aperto' }, manager));
		assert.equal(folder.outcome, 'opened');
		const both = await fx.call('open_project', { projectId: 'p-closed', folder: 'x' }, manager);
		assert.equal(both.error?.code, 'invalid_request');

		const closed = dataOf<CloseData>(await fx.call('close_project', { projectId: folder.project.projectId }, manager));
		assert.deepEqual([closed.outcome, closed.deleted], ['closed', false]);
		const afterClose = dataOf<ProjectsData>(await fx.call('search_projects', { query: 'mai' }, manager));
		assert.deepEqual(afterClose.projects.map((project) => [project.projectId, project.state]), [[folder.project.projectId, 'closed']]);
		const reopenSame = dataOf<OpenData>(await fx.call('open_project', { projectId: folder.project.projectId }, manager));
		assert.equal(reopenSame.project.projectId, folder.project.projectId, 'riaprire conserva l\'id');
		assert.equal(dataOf<CloseData>(await fx.call('close_project', { projectId: 'p-gone' }, manager)).outcome, 'already_closed');

		const created = dataOf<OpenData>(await fx.call('create_project', { name: 'nuovo' }, manager));
		assert.equal(created.outcome, 'created');
		assert.deepEqual(fx.calls.created, ['nuovo']);
		assert.ok(fx.calls.notices.includes('project_opened') && fx.calls.notices.includes('project_created'));
	});

	it('non chiude quando Studio chiederebbe conferma', async () => {
		const fx = fixture();
		fx.closeBlockers.set(PROJECT, ['agent_working', 'unsaved_changes']);
		const answer = dataOf<CloseData>(await fx.call('close_project', { projectId: PROJECT }, manager));
		assert.equal(answer.outcome, 'needs_confirmation');
		assert.deepEqual(answer.reasons, ['agent_working', 'unsaved_changes']);
		assert.ok(fx.open.some((project) => project.id === PROJECT));
		const remote = await fx.call('close_project', { projectId: 'peer::/x' }, manager);
		assert.equal(remote.error?.code, 'unsupported');
	});
});

describe('accesso agenti: review notturna (finalita\' e avvii in attesa)', () => {
	it('un lavoro fallito sulla Principale resta finale quando parte il lavoro dopo', async () => {
		let fx!: Fixture;
		let next = 0;
		fx = fixture({
			runTask: (taskId) => {
				next += 1;
				return next === 1
					? startInMain(fx, 'sess-F', [user(1), assistant(2, 'Errore del provider', 'error')])(taskId)
					: startInMain(fx, 'sess-G', [user(1)], { isStreaming: true, agentState: 'working' })(taskId);
			}
		});
		const a = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'A', idempotencyKey: 'fail-a' })).job.ref.jobId;
		const b = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'B', idempotencyKey: 'fail-b' })).job.ref.jobId;
		dataOf(await fx.call('start', { projectId: PROJECT, jobId: a }));
		const failed = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId: a }));
		assert.equal(failed.job.status, 'failed');
		dataOf(await fx.call('start', { projectId: PROJECT, jobId: b }));
		const later = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId: a }));
		assert.equal(later.job.status, 'failed', 'uno stato finale non torna unknown');
		assert.equal(later.job.final, true);
	});

	it('due avvii in attesa di un avvio bloccato non chiamano il dispatcher insieme', async () => {
		let inFlight = 0;
		let maxInFlight = 0;
		const fx = fixture({
			runTask: async () => {
				inFlight += 1;
				maxInFlight = Math.max(maxInFlight, inFlight);
				await new Promise((resolve) => setTimeout(resolve, 10));
				inFlight -= 1;
				return { kind: 'blocked', code: 'main_blocked', reason: 'quota' };
			}
		});
		const jobId = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'wait-1' })).job.ref.jobId;
		const first = fx.call('start', { projectId: PROJECT, jobId });
		await Promise.resolve();
		const results = await Promise.all([first, fx.call('start', { projectId: PROJECT, jobId }), fx.call('start', { projectId: PROJECT, jobId })]);
		for (const result of results) assert.equal(dataOf<StartData>(result).outcome, 'blocked');
		assert.equal(maxInFlight, 1);
		assert.equal(fx.calls.runTask, 3);
	});
});

describe('accesso agenti: chiave di idempotenza per client', () => {
	it('la stessa chiave in un altro progetto e\' un conflitto, senza consegna', async () => {
		const fx = fixture();
		const both: AgentPrincipal = { ...hermes, projects: [PROJECT, '/tmp/other'] };
		dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'shared' }, both));
		const reused = await fx.call('enqueue', { projectId: '/tmp/other', prompt: 'x', idempotencyKey: 'shared' }, both);
		assert.equal(reused.error?.code, 'conflict');
		assert.equal(fx.calls.deliver, 1);
	});
});

describe('accesso agenti: progetto fuori selezione, dalla cartella alla chiusura', () => {
	it('apre un repository dentro un contenitore, accoda, avvia, legge e chiude senza cancellare', async () => {
		let fx!: Fixture;
		fx = fixture({ runTask: (taskId) => startInMain(fx, 'sess-lume', [user(1)], { isStreaming: true, agentState: 'working' })(taskId) });
		const nested = '/tmp/projects/Flowe/flowe-os';
		fx.folders.push(
			{ name: 'Flowe', folder: 'Flowe', path: '/tmp/projects/Flowe', openProjectId: null, git: false },
			{ name: 'flowe-os', folder: 'Flowe/flowe-os', path: nested, openProjectId: null, git: true }
		);
		const found = dataOf<ProjectsData>(await fx.call('search_projects', { query: 'flowe' }, manager));
		const folder = found.projects.find((project) => project.folder === 'Flowe/flowe-os');
		assert.equal(folder?.state, 'folder', 'la ricerca per contenitore trova il repository annidato');
		assert.ok(!JSON.stringify(found).includes(nested), 'nessun percorso assoluto');

		const opened = dataOf<OpenData>(await fx.call('open_project', { folder: 'Flowe/flowe-os' }, manager));
		assert.deepEqual([opened.outcome, opened.focus], ['opened', 'not_requested']);
		const projectId = opened.project.projectId;
		assert.ok(!hermes.projects.includes(projectId), 'il progetto non era nella selezione');

		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId, prompt: 'Aggiorna il README', idempotencyKey: 'lume-001' }, manager));
		assert.deepEqual([queued.created, queued.autoStart, queued.job.status], [true, false, 'queued']);
		const retry = dataOf<EnqueueData>(await fx.call('enqueue', { projectId, prompt: 'Aggiorna il README', idempotencyKey: 'lume-001' }, manager));
		assert.deepEqual([retry.created, retry.job.ref.jobId], [false, queued.job.ref.jobId]);
		const jobId = queued.job.ref.jobId;

		const started = dataOf<StartedData>(await fx.call('start', { projectId, jobId }, manager));
		assert.equal(started.outcome, 'started');
		assert.deepEqual(started.destination, { kind: 'main', laneId: 'main', branch: 'main', reason: 'main_idle' });
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId, jobId }, manager));
		assert.equal(read.job.status, 'running');
		assert.equal(read.job.ref.projectId, projectId);
		assert.deepEqual([decodeCursor(read.cursor)?.boot, decodeCursor(read.cursor)?.session], ['boot-1', 'sess-lume']);

		fx.closeBlockers.set(projectId, ['agent_working']);
		const refused = dataOf<CloseData>(await fx.call('close_project', { projectId }, manager));
		assert.equal(refused.outcome, 'needs_confirmation', 'con un agente al lavoro la chiusura spetta a Studio');
		fx.closeBlockers.delete(projectId);
		const closed = dataOf<CloseData>(await fx.call('close_project', { projectId }, manager));
		assert.deepEqual([closed.outcome, closed.deleted], ['closed', false]);
		assert.equal((await fx.call('get_job', { projectId, jobId }, manager)).error?.code, 'not_found');

		const reopened = dataOf<OpenData>(await fx.call('open_project', { projectId }, manager));
		assert.equal(reopened.project.projectId, projectId);
		assert.equal(dataOf<GetJobData>(await fx.call('get_job', { projectId, jobId }, manager)).job.ref.jobId, jobId, 'il lavoro si ritrova dopo la riapertura');
	});
});

describe('accesso agenti: chi non ha read', () => {
	it('riceve riferimenti ed esito del lavoro, non riepilogo, corsia o anteprime', async () => {
		const fx = fixture();
		const writer: AgentPrincipal = { ...hermes, scopes: ['queue', 'start'] };
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'blind-1' }, writer));
		assert.deepEqual(Object.keys(queued.job).sort(), ['attention', 'control', 'destination', 'final', 'reason', 'ref', 'status']);
		const jobId = queued.job.ref.jobId;
		const started = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }, writer));
		assert.equal(started.outcome, 'started');
		const again = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }, writer));
		assert.equal(again.outcome, 'already_started');
		assert.deepEqual(Object.keys(again.job).sort(), ['attention', 'control', 'destination', 'final', 'reason', 'ref', 'status']);
		assert.ok(!('title' in again.job) && !('lane' in again.job));
		const full = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }));
		assert.ok('lane' in full.job, 'con read la vista resta completa');
	});

	it('present_preview non mostra percorso, titolo, errori ne\' la corsia a chi non ha read', async () => {
		const fx = fixture();
		// Stesso client dell'accodamento (i lavori sono suoi), ma senza `read`.
		const presenter: AgentPrincipal = { ...hermes, scopes: ['queue', 'start', 'present'] };
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'preview-blind' }, presenter));
		const jobId = queued.job.ref.jobId;
		dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }, presenter));
		fx.sessions.set('wt-1', session([previewTool(5, 'call-ok', { filePath: 'proto/demo-card.html', width: 640, height: 480 })]));

		const presented = dataOf<PresentData>(await fx.call('present_preview', { projectId: PROJECT, jobId, previewId: 'call-ok' }, presenter));
		assert.equal(presented.presented, true);
		assert.ok(!('where' in presented), 'la corsia non esce senza read');
		assert.deepEqual(Object.keys(presented.preview ?? {}).sort(), ['height', 'kind', 'previewId', 'render', 'width']);
		assert.ok(!('filePath' in (presented.preview ?? {})) && !('title' in (presented.preview ?? {})));

		const reader: AgentPrincipal = { ...presenter, scopes: [...presenter.scopes, 'read'] };
		const full = dataOf<PresentData>(await fx.call('present_preview', { projectId: PROJECT, jobId, previewId: 'call-ok' }, reader));
		assert.match(full.where ?? '', /OMP Studio/);
		assert.equal(full.preview?.filePath, 'proto/demo-card.html');
	});
});

describe('accesso agenti: conduzione della conversazione', () => {
	const leader: AgentPrincipal = { ...hermes, scopes: ['read', 'queue', 'start', 'present', 'answer'] };
	const ask = { requestId: 'q-1', method: 'select', title: 'Which color?', options: ['Red', 'Blue'], sessionId: 'sess-1' };

	async function led(fx: Fixture): Promise<string> {
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'Build a demo card', idempotencyKey: 'demo-1' }, leader));
		await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId }, leader);
		return queued.job.ref.jobId;
	}

	it('chi avvia conduce: la domanda va al client e la risposta torna all\'agente', async () => {
		const fx = fixture();
		const jobId = await led(fx);
		fx.prompts.push({ ...ask });
		const { job } = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }, leader));
		assert.equal(job.control.owner, 'you');
		assert.equal(job.questions[0].answerIn, 'client');
		assert.deepEqual(job.questions[0].fields?.[0].options?.map((option) => option.value), ['Red', 'Blue']);

		const wrong = await fx.call('answer_question', { projectId: PROJECT, jobId, requestId: 'q-1', answers: [{ id: 'answer', selected: ['Green'] }] }, leader);
		assert.equal(wrong.error?.code, 'invalid_request');
		const missing = await fx.call('answer_question', { projectId: PROJECT, jobId, requestId: 'q-1', answers: [] }, leader);
		assert.equal(missing.error?.code, 'invalid_request');
		assert.deepEqual(fx.calls.answers, []);

		dataOf(await fx.call('answer_question', { projectId: PROJECT, jobId, requestId: 'q-1', answers: [{ id: 'answer', selected: ['Blue'] }] }, leader));
		assert.deepEqual(fx.calls.answers, [{ requestId: 'q-1', answer: { action: 'select', value: 'Blue' } }]);
		const late = await fx.call('answer_question', { projectId: PROJECT, jobId, requestId: 'q-1', answers: [{ id: 'answer', selected: ['Red'] }] }, leader);
		assert.equal(late.error?.code, 'not_found');
	});

	it('l\'utente prende il controllo: il client lo viene a sapere, non agisce e riprende solo chiedendolo', async () => {
		const fx = fixture();
		const jobId = await led(fx);
		fx.prompts.push({ ...ask });
		assert.equal(fx.control.takeByUser('sess-1'), true);
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }, leader)).job;
		assert.equal(read.control.owner, 'user');
		assert.equal(read.control.takenByUser, true);
		assert.equal(read.questions[0].answerIn, 'studio');

		const args = { projectId: PROJECT, jobId };
		const refused = [
			await fx.call('answer_question', { ...args, requestId: 'q-1', answers: [{ id: 'answer', selected: ['Blue'] }] }, leader),
			await fx.call('send_message', { ...args, text: 'go on', idempotencyKey: 'm-1' }, leader),
			await fx.call('abort', args, leader)
		];
		assert.deepEqual(refused.map((result) => result.error?.code), ['user_in_control', 'user_in_control', 'user_in_control']);
		assert.deepEqual([fx.calls.answers.length, fx.calls.sent.length, fx.calls.abort], [0, 0, 0]);
		// Leggere non riprende il controllo da solo.
		assert.equal(fx.control.controllerOf('sess-1'), null);

		assert.equal(dataOf<{ outcome: string }>(await fx.call('take_control', args, leader)).outcome, 'taken');
		dataOf(await fx.call('answer_question', { ...args, requestId: 'q-1', answers: [{ id: 'answer', selected: ['Blue'] }] }, leader));
		assert.equal(fx.calls.answers.length, 1);
	});

	it('il controllo preso mentre la risposta e\' in volo la ferma', async () => {
		const fx: Fixture = fixture({ alive: () => { fx.control.takeByUser('sess-1'); return true; } });
		const jobId = await enqueueAndStart(fx);
		fx.control.assign('sess-1', { clientId: leader.id, clientName: leader.name });
		fx.prompts.push({ ...ask });
		const result = await fx.call('answer_question', { projectId: PROJECT, jobId, requestId: 'q-1', answers: [{ id: 'answer', selected: ['Blue'] }] }, leader);
		assert.equal(result.error?.code, 'user_in_control');
		assert.deepEqual(fx.calls.answers, []);
	});

	it('senza il permesso di condurre il lavoro resta all\'utente', async () => {
		const fx = fixture();
		const jobId = await enqueueAndStart(fx);
		fx.prompts.push({ ...ask });
		const { job } = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }));
		assert.equal(job.control.owner, 'user');
		assert.equal(job.questions[0].answerIn, 'studio');
	});

	it('un lavoro accodato dal client ma avviato in Studio lo conduce l\'utente', async () => {
		const fx = fixture();
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'k' }, leader));
		const jobId = queued.job.ref.jobId;
		fx.tasks.delete(jobId);
		fx.origins.set(jobId, { sessionId: 'sess-1', laneId: 'wt-1', laneTitle: null, branch: null, workspacePath: null, launchedAt: 1, title: 'x', prompt: 'x' });
		fx.sessions.set('wt-1', session([user(1)]));
		fx.observe();
		assert.equal(fx.control.controllerOf('sess-1'), null);
	});

	it('vede le conversazioni avviate dall\'utente ma non quelle di un altro client', async () => {
		const fx = fixture();
		fx.sessions.set('main', session([user(1), assistant(2, 'Half way there')], { sessionId: 'mine', agentState: 'working', isStreaming: true, title: 'My work' }));
		await led(fx);
		fx.sessions.set('wt-1', session([user(1), assistant(2, 'other client text')]));
		const other = { ...leader, id: 'c-other', name: 'Other' };
		const seen = dataOf<{ conversations: Array<{ ref: { sessionId: string; jobId: string | null }; status: string; lastMessage: string }> }>(
			await fx.call('list_conversations', {}, other)
		).conversations;
		assert.deepEqual(seen.map((entry) => [entry.ref.sessionId, entry.ref.jobId, entry.status, entry.lastMessage]), [['mine', null, 'running', 'Half way there']]);
		const hidden = await fx.call('get_conversation', { projectId: PROJECT, sessionId: 'sess-1' }, other);
		assert.equal(hidden.error?.code, 'not_found');
		const stranger = await fx.call('send_message', { projectId: PROJECT, sessionId: 'mine', text: 'hi', idempotencyKey: 'm' }, leader);
		assert.equal(stranger.error?.code, 'user_in_control');
		assert.equal(dataOf<{ outcome: string }>(await fx.call('take_control', { projectId: PROJECT, sessionId: 'mine' }, leader)).outcome, 'taken');
		assert.equal((await fx.call('take_control', { projectId: PROJECT, sessionId: 'mine' }, other)).error?.code, 'conflict');
	});

	it('un messaggio ripetuto con la stessa chiave parte una volta sola, e dopo un errore si puo\' rimandare', async () => {
		let fail = true;
		const fx = fixture({ sendMessage: async () => { if (fail) throw new Error('process gone'); } });
		const jobId = await led(fx);
		const args = { projectId: PROJECT, jobId, text: 'Make it blue', idempotencyKey: 'm-1' };
		assert.equal((await fx.call('send_message', args, leader)).ok, false);
		fail = false;
		const outcomes = (await Promise.all([fx.call('send_message', args, leader), fx.call('send_message', args, leader)])).map((result) => dataOf<{ outcome: string }>(result).outcome);
		assert.deepEqual(outcomes.sort(), ['already_sent', 'sent']);
		assert.deepEqual(fx.calls.sent, [{ sessionId: 'sess-1', text: 'Make it blue', mode: 'follow_up' }]);
		assert.equal((await fx.call('send_message', { ...args, text: 'Make it red' }, leader)).error?.code, 'conflict');
	});

	it('la ricevuta conserva esito, anteprime, file e motivo quando la corsia passa ad altro', async () => {
		const fx: Fixture = fixture({
			runTask: async (taskId) => {
				fx.tasks.delete(taskId);
				fx.origins.set(taskId, { sessionId: 'sess-1', laneId: 'wt-1', laneTitle: null, branch: null, workspacePath: '/tmp/wt-1', launchedAt: 2000, title: 'Demo UI', prompt: 'Build a demo card' });
				return { kind: 'started', laneId: 'wt-1', choice: { destination: 'worktree', reason: 'main_busy' } } as RunTaskOutcome;
			}
		});
		const jobId = await led(fx);
		const edit = (id: number, path: string): TranscriptEntry =>
			({ id, kind: 'tool', toolCallId: `e-${id}`, toolName: 'write', args: { path }, result: { content: [] }, running: false, startedAt: 5, endedAt: 9 } as unknown as TranscriptEntry);
		fx.sessions.set('wt-1', session([user(1), edit(2, '/tmp/wt-1/src/a.ts'), edit(3, '/etc/hosts'), previewTool(4, 'p-1', { filePath: 'proto/card.html' }), assistant(5, 'Done')]));
		// Nessun client legge: basta il giro di Studio.
		fx.observe();
		fx.sessions.set('wt-1', session([], { sessionId: 'sess-2' }));
		const { job } = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }, leader));
		assert.equal(job.status, 'completed');
		assert.equal(job.lastMessage, 'Done');
		assert.deepEqual(job.files, ['src/a.ts'], 'un percorso fuori dal progetto non esce');
		assert.equal(job.destination?.reason, 'main_busy');
		assert.equal(job.activity.processAlive, false);
		assert.equal(job.activity.lastProgressAt, 9);
		assert.deepEqual(job.previews.map((preview) => preview.previewId), ['p-1']);
	});

	it('il consenso sui file locali accetta solo quelli proposti; il ruolo deve esistere', async () => {
		const fx: Fixture = fixture({ runTask: async () => ({ kind: 'needs_confirmation', confirmationId: 'c-1' }) });
		const jobId = await led(fx);
		fx.confirmations.set(jobId, { id: 'c-1', kind: 'local_files', message: 'Copy?', files: ['.env'] });
		const args = { projectId: PROJECT, jobId, requestId: 'c-1' };
		assert.equal((await fx.call('answer_question', { ...args, answers: [{ id: 'files', selected: ['.ssh'] }] }, leader)).error?.code, 'invalid_request');
		dataOf(await fx.call('answer_question', { ...args, answers: [{ id: 'files', selected: ['.env'] }] }, leader));
		assert.deepEqual(fx.calls.dispatch, [['.env']]);

		assert.equal((await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'r', role: 'nope' }, leader)).error?.code, 'invalid_request');
		dataOf(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'r', role: 'slow' }, leader));
		assert.equal(fx.calls.roles.at(-1), 'slow');
	});
});

describe('accesso agenti: permessi vivi della conduzione', () => {
	const leader: AgentPrincipal = { ...hermes, scopes: ['read', 'queue', 'start', 'present', 'answer'] };

	it('senza il progetto o senza read la conversazione torna all\'utente', () => {
		const base = { supported: true, enabled: true, listening: true, socketPath: '', hostId: 'h', lastError: null, adapterPath: '' };
		const client = (scopes: AgentScope[], projects: string[]) => ({
			id: 'c-live',
			name: 'Live',
			scopes,
			projects,
			allProjects: false,
			createdAt: 1,
			credentialPath: '',
			lastUsedAt: null
		});
		agentControl.assign('sess-01', { clientId: 'c-live', clientName: 'Live' }, '/p');
		releaseUnreachable({ ...base, clients: [client(['answer'], ['/p'])] });
		assert.equal(agentControl.controllerOf('sess-01'), null, 'serve anche read');
		agentControl.assign('sess-01', { clientId: 'c-live', clientName: 'Live' }, '/p');
		releaseUnreachable({ ...base, clients: [client(['read', 'answer'], [])] });
		assert.equal(agentControl.controllerOf('sess-01'), null, "il progetto non e' piu' nell'ambito");
		agentControl.assign('sess-01', { clientId: 'c-live', clientName: 'Live' }, '/p');
		releaseUnreachable({ ...base, clients: [client(['read', 'answer'], ['/p'])] });
		assert.equal(agentControl.controllerOf('sess-01')?.clientId, 'c-live');
		agentControl.takeByUser('sess-01');
	});

	it('un client revocato durante l\'avvio non riceve la conduzione', async () => {
		let allowed = true;
		const fx: Fixture = fixture({
			converse: () => allowed,
			runTask: async (taskId) => {
				allowed = false;
				fx.tasks.delete(taskId);
				fx.origins.set(taskId, { sessionId: 'sess-1', laneId: 'wt-1', laneTitle: 'Demo UI', branch: null, workspacePath: '/tmp/wt-1', launchedAt: 2000, title: 'Demo UI', prompt: 'x' });
				fx.sessions.set('wt-1', session([user(1)], { agentState: 'working' }));
				return { kind: 'started', laneId: 'wt-1' };
			}
		});
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'rev-1' }, leader));
		const started = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId: queued.job.ref.jobId }, leader));
		assert.equal(started.job.control.owner, 'user');
		assert.equal(fx.control.controllerOf('sess-1'), null);
		fx.observe();
		assert.equal(fx.control.controllerOf('sess-1'), null, 'il giro di osservazione non la riassegna');
	});

	it('dopo un consenso annullato il lavoro avviato dall\'utente resta all\'utente', async () => {
		const fx: Fixture = fixture({
			runTask: async (taskId) => {
				fx.confirmations.set(taskId, { id: `local_files:${taskId}`, kind: 'local_files', message: 'Copy?' });
				return { kind: 'needs_confirmation', confirmationId: `local_files:${taskId}`, message: 'Copy?' };
			}
		});
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'cancel-1' }, leader));
		const jobId = queued.job.ref.jobId;
		const started = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }, leader));
		assert.equal(started.outcome, 'needs_confirmation');
		// L'utente chiude il dialogo sui file e avvia il lavoro dalla coda.
		fx.confirmations.delete(jobId);
		fx.tasks.delete(jobId);
		fx.origins.set(jobId, { sessionId: 'sess-1', laneId: 'wt-1', laneTitle: 'Demo UI', branch: null, workspacePath: '/tmp/wt-1', launchedAt: 2000, title: 'Demo UI', prompt: 'x' });
		fx.sessions.set('wt-1', session([user(1)]));
		fx.observe();
		assert.equal(fx.control.controllerOf('sess-1'), null);
		const read = dataOf<GetJobData>(await fx.call('get_job', { projectId: PROJECT, jobId }, leader));
		assert.equal(read.job.control.owner, 'user');
	});

	it('il consenso sui file locali risponde solo a chi l\'ha chiesto e con start', async () => {
		const fx: Fixture = fixture({
			runTask: async (taskId) => {
				fx.confirmations.set(taskId, { id: `local_files:${taskId}`, kind: 'local_files', message: 'Copy?', files: ['.env'] });
				return { kind: 'needs_confirmation', confirmationId: `local_files:${taskId}`, message: 'Copy?' };
			}
		});
		const noStart: AgentPrincipal = { ...hermes, scopes: ['read', 'queue', 'answer'] };
		const queued = dataOf<EnqueueData>(await fx.call('enqueue', { projectId: PROJECT, prompt: 'x', idempotencyKey: 'consent-user' }, noStart));
		const jobId = queued.job.ref.jobId;
		// Avvio dell'utente: il client non e' il richiedente del consenso.
		fx.confirmations.set(jobId, { id: `local_files:${jobId}`, kind: 'local_files', message: 'Copy?', files: ['.env'] });
		const userStarted = await fx.call('answer_question', { projectId: PROJECT, jobId, requestId: `local_files:${jobId}`, answers: [{ id: 'files', selected: ['.env'] }] }, noStart);
		assert.equal(userStarted.error?.code, 'user_in_control');
		assert.deepEqual(fx.calls.dispatch, []);
		// Avvio chiesto dal client, che pero' non ha il permesso start.
		fx.confirmations.delete(jobId);
		const asked = dataOf<StartData>(await fx.call('start', { projectId: PROJECT, jobId }, noStart));
		assert.equal(asked.outcome, 'needs_confirmation');
		const denied = await fx.call('answer_question', { projectId: PROJECT, jobId, requestId: `local_files:${jobId}`, answers: [{ id: 'files', selected: ['.env'] }] }, noStart);
		assert.equal(denied.error?.code, 'forbidden');
		assert.deepEqual(fx.calls.dispatch, []);
	});
});
