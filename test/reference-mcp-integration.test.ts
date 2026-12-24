import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

import { AgentControlStore, AgentJobRecordStore } from '../src/lib/agentAccess/control.svelte.ts';
import { createAgentAccessHandler, type AgentAccessContext } from '../src/lib/agentAccess/handler.ts';
import type {
	AgentCommandEvent,
	AgentOp,
	AgentPrincipal
} from '../src/lib/agentAccess/protocol.ts';
import type {
	AgentLaneInfo,
	AgentOriginInfo,
	AgentProjectInfo,
	AgentSessionInfo,
	AgentTaskInfo
} from '../src/lib/agentAccess/handler.ts';
import { callTool, listTools } from '../agent-mcp/studio-mcp.mjs';

const PROJECT = '/tmp/ref-project-a';
const OTHER = '/tmp/ref-project-b';
const HOST = 'host-1';

const hermes: AgentPrincipal = {
	id: 'c-hermes',
	name: 'Hermes',
	scopes: ['read', 'queue', 'start'],
	projects: [PROJECT],
	allProjects: false
};

interface Result {
	ok: boolean;
	error?: Record<string, unknown>;
	data?: unknown;
}

interface EnqueueData {
	stage: string;
	created: boolean;
	job: { ref: { jobId: string }; title: string };
}

interface Fixture {
	call(op: AgentOp, args: Record<string, unknown>, client?: AgentPrincipal): Promise<Result>;
	tasks: Map<string, { info: AgentTaskInfo; path: string }>;
	origins: Map<string, { info: AgentOriginInfo; path: string }>;
	calls: { deliver: number; start: number };
}

function makeFixture(): Fixture {
	const open: AgentProjectInfo[] = [
		{ id: PROJECT, name: 'Progetto A', canonicalProjectPath: PROJECT, remote: false, external: false, autoDispatch: false },
		{ id: OTHER, name: 'Progetto B segreto', canonicalProjectPath: OTHER, remote: false, external: false, autoDispatch: false }
	];
	const tasks = new Map<string, { info: AgentTaskInfo; path: string }>();
	const origins = new Map<string, { info: AgentOriginInfo; path: string }>();
	const receipts = new Map<string, { taskId: string; at: number; projectKey: string }>();
	const results = new Map<string, Result>();
	const calls = { deliver: 0, start: 0 };
	let counter = 0;

	const ctx: AgentAccessContext = {
		bootId: 'boot-1',
		control: new AgentControlStore(),
		canConverse: () => true,
		records: new AgentJobRecordStore(),
		answerPrompt: async () => true,
		answerDispatch: async () => undefined,
		sendMessage: async () => undefined,
		roles: () => [],
		quota: async () => ({ readAt: null, providers: [] }),
		quotaAlert: () => null,
		projects: () => open,
		lanes: (projectId): AgentLaneInfo[] => [
			{ laneId: 'main', title: 'Principale', kind: 'main', status: 'active', agentState: 'idle', branch: 'main', workspacePath: projectId }
		],
		deliver: async ({ projectPath, deliveryId, prompt }) => {
			calls.deliver += 1;
			const known = receipts.get(deliveryId);
			if (known) return { taskId: known.taskId, created: false };
			const taskId = `task-${++counter}`;
			receipts.set(deliveryId, { taskId, at: 1000 + counter, projectKey: projectPath });
			tasks.set(taskId, {
				path: projectPath,
				info: {
					id: taskId,
					prompt,
					status: 'queued',
					manualStartOnly: true,
					hasSchedule: false,
					createdAt: 1000 + counter,
					title: 'Titolo'
				}
			});
			return { taskId, created: true };
		},
		receipt: (projectPath, deliveryId) => {
			const found = receipts.get(deliveryId);
			return found && found.projectKey === projectPath ? { taskId: found.taskId, at: found.at } : undefined;
		},
		deliveries: (prefix) =>
			[...receipts.entries()]
				.filter(([deliveryId]) => deliveryId.startsWith(prefix))
				.map(([deliveryId, receipt]) => ({
					projectKey: receipt.projectKey,
					deliveryId,
					taskId: receipt.taskId,
					at: receipt.at
				})),
		projectKey: (projectPath) => projectPath,
		task: (projectPath, taskId) => {
			const found = tasks.get(taskId);
			return found && found.path === projectPath ? found.info : undefined;
		},
		origin: (projectPath, taskId) => {
			const found = origins.get(taskId);
			return found && found.path === projectPath ? found.info : undefined;
		},
		confirmationFor: () => null,
		runTask: async (_projectId, taskId, _destination) => {
			calls.start += 1;
			const task = tasks.get(taskId);
			if (!task) throw new Error('task missing');
			tasks.delete(taskId);
			origins.set(taskId, {
				path: task.path,
				info: {
					sessionId: 'sess-own',
					laneId: 'main',
					laneTitle: 'Principale',
					branch: 'main',
					workspacePath: task.path,
					launchedAt: 2000,
					title: task.info.title,
					prompt: task.info.prompt
				}
			});
			return { kind: 'started', laneId: 'main' } as never;
		},
		deleteTask: async () => undefined,
		abortLane: async () => undefined,
		session: (): AgentSessionInfo | undefined => undefined,
		prompts: () => [],
		completion: () => null,
		presentPreview: async () => undefined,
		renderPreview: async () => null,
		notify: () => undefined,
		knownProjects: () => [],
		projectFolders: async () => ({ root: null, folders: [], truncated: false }),
		openProject: async () => ({ projectId: PROJECT }),
		createProject: async () => ({ projectId: PROJECT }),
		closeProject: async () => ({ kind: 'not_open' }),
		commandAlive: async () => true,
		reportResult: async (commandId, ok, error, data) => {
			results.set(commandId, { ok, error: error as Record<string, unknown> | undefined, data });
		}
	};

	const handle = createAgentAccessHandler(ctx);
	async function call(op: AgentOp, args: Record<string, unknown>, client: AgentPrincipal = hermes): Promise<Result> {
		const commandId = `cmd-${++counter}`;
		const event: AgentCommandEvent = { commandId, op, args, client, hostId: HOST };
		await handle(event);
		return results.get(commandId)!;
	}
	return { call, tasks, origins, calls };
}

async function enqueue(
	fx: Fixture,
	projectId: string,
	prompt: string,
	key: string,
	client: AgentPrincipal = hermes
): Promise<Result> {
	return fx.call('enqueue', { projectId, prompt, idempotencyKey: key }, client);
}

describe('riferimenti via MCP: controlli di ambito e integrazione adapter', () => {
	it('accetta i riferimenti espliciti, conserva il prompt e non avvia ne accoda azioni', async () => {
		const fx = makeFixture();
		const first = await enqueue(fx, PROJECT, 'Primo lavoro', 'k1');
		assert.equal(first.ok, true);
		const firstId = (first.data as EnqueueData).job.ref.jobId;
		const prompt = `  Cita il lavoro @ref:task:${firstId}\n  e il file @ref:file:"src/My File.ts"`;
		const second = await enqueue(fx, PROJECT, prompt, 'k2');
		assert.equal(second.ok, true);
		const secondId = (second.data as EnqueueData).job.ref.jobId;
		assert.equal(fx.tasks.get(secondId)?.info.prompt, prompt);
		assert.equal(fx.calls.start, 0);
		assert.equal(fx.tasks.get(firstId)?.info.status, 'queued');
		assert.equal(fx.tasks.size, 2);
	});

	it('progetto o task fuori ambito rispondono project_not_allowed senza esporre dati', async () => {
		const fx = makeFixture();
		const wide: AgentPrincipal = { ...hermes, id: 'c-wide', projects: [PROJECT, OTHER] };
		const foreign = await enqueue(fx, OTHER, 'Segreto di B', 'kB', wide);
		assert.equal(foreign.ok, true);
		const foreignId = (foreign.data as EnqueueData).job.ref.jobId;
		const beforeDeliver = fx.calls.deliver;
		const beforeTasks = fx.tasks.size;

		const taskRef = await enqueue(fx, PROJECT, `Vedi @ref:task:${foreignId}`, 'k-out-task');
		assert.equal(taskRef.ok, false);
		assert.equal(taskRef.error?.code, 'project_not_allowed');
		assert.ok(!JSON.stringify(taskRef.error).includes('Segreto'));
		assert.ok(!JSON.stringify(taskRef.error).includes('Progetto B'));
		assert.ok(!JSON.stringify(taskRef.error).includes(foreignId));

		const projectRef = await enqueue(fx, PROJECT, 'Vedi @ref:project:/tmp/ref-project-b', 'k-out-project');
		assert.equal(projectRef.ok, false);
		assert.equal(projectRef.error?.code, 'project_not_allowed');
		assert.ok(!JSON.stringify(projectRef.error).includes('Progetto B'));

		assert.equal(fx.calls.deliver, beforeDeliver);
		assert.equal(fx.tasks.size, beforeTasks);
	});

	it('messaggi, strumenti e anteprime sono citabili solo dal lavoro dello stesso client', async () => {
		const fx = makeFixture();
		const enqueued = await enqueue(fx, PROJECT, 'Lavoro mio', 'k-own');
		assert.equal(enqueued.ok, true);
		const jobId = (enqueued.data as EnqueueData).job.ref.jobId;
		const started = await fx.call('start', { projectId: PROJECT, jobId }, hermes);
		assert.equal(started.ok, true);

		const own = await enqueue(fx, PROJECT, 'Cita @ref:message:sess-own#2 e @ref:tool:sess-own#call-1', 'k-own-ref');
		assert.equal(own.ok, true);

		const otherClient: AgentPrincipal = { ...hermes, id: 'c-other' };
		const foreign = await enqueue(fx, PROJECT, 'Cita @ref:message:sess-own#2', 'k-other-ref', otherClient);
		assert.equal(foreign.ok, false);
		assert.equal(foreign.error?.code, 'not_found');
		assert.ok(!JSON.stringify(foreign.error).includes('sess-own'));

		const noRead: AgentPrincipal = { ...hermes, id: 'c-noread', scopes: ['queue'] };
		const forbidden = await enqueue(fx, PROJECT, 'Cita @ref:file:src/a.ts', 'k-noread', noRead);
		assert.equal(forbidden.ok, false);
		assert.equal(forbidden.error?.code, 'forbidden');

		const bareTitle = await enqueue(fx, PROJECT, 'Vedi @composer', 'k-bare', noRead);
		assert.equal(bareTitle.ok, true);

		const attachment = await enqueue(fx, PROJECT, 'Cita @ref:attachment:att-1', 'k-att');
		assert.equal(attachment.ok, false);
		assert.equal(attachment.error?.code, 'invalid_request');
	});

	it('rifiuta percorsi fuori progetto e locator non validi', async () => {
		const fx = makeFixture();
		const bad = [
			'@ref:file:../segreto.txt',
			'@ref:file:/etc/passwd',
			'@ref:folder:C:/Windows',
			'@ref:file:src/rotto/',
			'@ref:symbol:../a.ts#foo',
			'@ref:branch:"con spazio"',
			'@ref:commit:non-hex',
			'@ref:sconosciuto:x'
		];
		for (let i = 0; i < bad.length; i++) {
			const result = await enqueue(fx, PROJECT, `Vedi ${bad[i]}`, `k-bad-${i}`);
			assert.equal(result.ok, false, bad[i]);
			assert.equal(result.error?.code, 'invalid_request', bad[i]);
		}
		assert.equal(fx.calls.deliver, 0);
		assert.equal(fx.tasks.size, 0);
	});

	it('adapter MCP: schema aggiornato e prompt con @ref passano a Studio invariati', async () => {
		const tools = listTools() as Array<{
			name: string;
			description?: string;
			inputSchema?: { properties?: { prompt?: { description?: string } } };
		}>;
		const tool = tools.find((candidate) => candidate.name === 'studio_enqueue_job');
		assert.ok(tool);
		assert.match(String(tool.description), /@ref:<kind>:<locator>/);
		assert.match(String(tool.inputSchema?.properties?.prompt?.description), /@ref:/);

		const dir = mkdtempSync('/tmp/ref-mcp-');
		const socket = join(dir, 's.sock');
		const token = 'b'.repeat(64);
		const cred = join(dir, 'cred.json');
		writeFileSync(cred, JSON.stringify({ version: 1, hostId: HOST, socket, clientId: 'c-hermes', clientName: 'Hermes', token }));
		const received: Record<string, unknown>[] = [];
		const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
		const server = createServer((connection) => {
			createInterface({ input: connection }).on('line', (line) => {
				const message = JSON.parse(line) as Record<string, unknown>;
				if (typeof message.challenge === 'string') {
					const proof = createHmac('sha256', tokenHash).update(`omp-studio-agent:${message.challenge}`, 'utf8').digest('hex');
					connection.write(`${JSON.stringify({ v: 1, ok: true, hostId: HOST, data: { proof } })}\n`);
					return;
				}
				received.push(message);
				connection.end(`${JSON.stringify({ v: 1, ok: true, hostId: HOST, data: { stage: 'persisted', created: true } })}\n`);
			});
		});
		const listening = Promise.withResolvers<void>();
		server.listen(socket, listening.resolve);
		await listening.promise;

		const prompt = '  @ref:task:task-1\n  @ref:message:sess-own#2';
		try {
			const result = (await callTool(
				'studio_enqueue_job',
				{ projectId: PROJECT, prompt, idempotencyKey: 'k-adapter' },
				{ OMP_STUDIO_MCP_CREDENTIAL: cred },
				['node', 'x']
			)) as { isError?: boolean; structuredContent?: Record<string, unknown> };
			assert.equal(result.isError, undefined);
			const sent = received[0]?.args as Record<string, unknown>;
			assert.equal(sent.prompt, prompt);
			assert.equal(received[0]?.op, 'enqueue');
		} finally {
			server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
