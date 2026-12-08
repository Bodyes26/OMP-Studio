import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createAgentAccessHandler, type AgentAccessContext, type AgentOriginInfo, type AgentSessionInfo, type AgentTaskInfo } from '../src/lib/agentAccess/handler.ts';
import { decodeCursor, encodeCursor } from '../src/lib/agentAccess/jobs.ts';
import type { AgentCommandEvent, AgentPrincipal, AgentOp, JobUpdate, JobView } from '../src/lib/agentAccess/protocol.ts';
import type { RunTaskOutcome } from '../src/lib/remote/commands.ts';
import type { TranscriptEntry } from '../src/lib/agent/session.svelte.ts';
import type { PreviewRenderAck } from '../src/lib/prototype/renderRequests.ts';

const PROJECT = '/tmp/demo-project';
const HOST = 'host-1';

const hermes: AgentPrincipal = { id: 'c-hermes', name: 'Hermes test', scopes: ['read', 'queue', 'start', 'present'], projects: [PROJECT] };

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
interface PresentData { presented: boolean; focus: string }
interface SnapshotData { image: { mimeType: string }; staticHtml: { limits: string } }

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
	confirmations: Map<string, { id: string; kind: string; message: string }>;
	prompts: Array<{ requestId: string; method: string; title: string; options: string[]; sessionId: string }>;
	completions: Map<string, { id: string; at: number }>;
	calls: { deliver: number; runTask: number; deleteTask: number; abort: number; present: string[][]; notices: string[] };
}

function fixture(options: { runTask?: (taskId: string) => Promise<RunTaskOutcome | void>; render?: () => Promise<PreviewRenderAck | null> } = {}): Fixture {
	const tasks = new Map<string, AgentTaskInfo>();
	const receipts = new Map<string, { taskId: string; at: number }>();
	const origins = new Map<string, AgentOriginInfo>();
	const sessions = new Map<string, AgentSessionInfo>();
	const confirmations = new Map<string, { id: string; kind: string; message: string }>();
	const prompts: Array<{ requestId: string; method: string; title: string; options: string[]; sessionId: string }> = [];
	const completions = new Map<string, { id: string; at: number }>();
	const calls = { deliver: 0, runTask: 0, deleteTask: 0, abort: 0, present: [] as string[][], notices: [] as string[] };
	const results = new Map<string, Result>();
	let counter = 0;

	const ctx: AgentAccessContext = {
		bootId: 'boot-1',
		projects: () => [
			{ id: PROJECT, name: 'Demo', canonicalProjectPath: PROJECT, remote: false, external: false, autoDispatch: true },
			{ id: '/tmp/other', name: 'Other', canonicalProjectPath: '/tmp/other', remote: false, external: false, autoDispatch: false },
			{ id: 'peer::/x', name: 'Remote', canonicalProjectPath: '/x', remote: true, external: false, autoDispatch: false }
		],
		lanes: () => [
			{ laneId: 'main', title: 'Main', kind: 'main', status: 'active', agentState: 'idle', branch: 'main', workspacePath: PROJECT },
			{ laneId: 'wt-1', title: 'Demo UI', kind: 'worktree', status: 'active', agentState: 'working', branch: 'omp/lane-wt-1', workspacePath: '/tmp/wt-1' }
		],
		deliver: async ({ deliveryId, prompt }) => {
			calls.deliver += 1;
			const known = receipts.get(deliveryId);
			if (known) return { taskId: known.taskId, created: false };
			const taskId = `task-${++counter}`;
			receipts.set(deliveryId, { taskId, at: 1000 + counter });
			tasks.set(taskId, { id: taskId, prompt, status: 'queued', manualStartOnly: true, hasSchedule: false, createdAt: 1000 + counter, title: 'Demo UI' });
			return { taskId, created: true };
		},
		receipt: (_path, deliveryId) => receipts.get(deliveryId),
		deliveries: (prefix) =>
			[...receipts.entries()]
				.filter(([deliveryId]) => deliveryId.startsWith(prefix))
				.map(([deliveryId, receipt]) => ({ projectKey: PROJECT, deliveryId, taskId: receipt.taskId, at: receipt.at })),
		projectKey: (path) => path,
		task: (_path, taskId) => tasks.get(taskId),
		origin: (_path, taskId) => origins.get(taskId),
		confirmationFor: (_projectId, taskId) => confirmations.get(taskId) ?? null,
		runTask: async (_projectId, taskId) => {
			calls.runTask += 1;
			if (options.runTask) return options.runTask(taskId);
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
		renderPreview: options.render ?? (async () => ({ ok: true, errors: [], width: 800, height: 600, snapshot: { mimeType: 'image/png', data: 'iVBORw0KGgo=' }, staticHtml: '<!doctype html><p>ok</p>' })),
		notify: (_client, _project, action) => {
			calls.notices.push(action);
		},
		reportResult: async (commandId, ok, error, data) => {
			results.set(commandId, { ok, error, data });
		}
	};

	const handle = createAgentAccessHandler(ctx);
	async function call(op: AgentOp, args: Record<string, unknown>, client: AgentPrincipal = hermes): Promise<Result> {
		const commandId = `cmd-${++counter}`;
		const event: AgentCommandEvent = { commandId, op, args, client, hostId: HOST };
		await handle(event);
		return results.get(commandId)!;
	}
	return { call, tasks, origins, sessions, confirmations, prompts, completions, calls };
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
		assert.match(shot.staticHtml.limits, /CSP/);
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
