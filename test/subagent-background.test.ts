/**
 * Vassoio subagenti e sottoscrizione condivisa del processo omp.
 *
 * Il livello di `set_subagent_subscription` e' uno solo per processo omp:
 * tutte le finestre collegate (altra istanza, consumatore remoto) scrivono
 * lo stesso interruttore. Una finestra con la chat nascosta lo abbassa a
 * `off`; la chat visibile deve riaffermare `progress` quando parte del
 * lavoro con subagenti, altrimenti non riceve piu' eventi e il vassoio
 * resta vuoto.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent } from '../src/lib/agent/wire.ts';

register('./session-svelte-loader.mjs', import.meta.url);
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');

if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
	Object.assign(globalThis, { window: globalThis });
}
Object.assign(globalThis, {
	dispatchEvent: (globalThis as { dispatchEvent?: unknown }).dispatchEvent ?? (() => true)
});

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(predicate: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (predicate()) return;
		await flush();
	}
	assert.ok(predicate(), label);
}

/** Client finto che condivide il livello di sottoscrizione come il processo omp reale. */
class FakeClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 1;
	id = 7;
	isOpen = true;
	/** Stato unico nel processo: l'ultimo `set_subagent_subscription` vince. */
	sharedSubscription: string = 'off';
	sent: string[] = [];
	subscriptionCommands: string[] = [];
	subagentSnapshots: unknown[] = [];
	subagentsRequested = 0;

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {};
	}

	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}

	async send<T>(command: { type: string; level?: string }): Promise<T> {
		this.sent.push(command.type);
		if (command.type === 'get_state') {
			return { sessionId: 'S', isStreaming: false, isSettled: true } as T;
		}
		if (command.type === 'get_messages_page') return { messages: [], totalMessages: 0 } as T;
		if (command.type === 'get_subagents') {
			this.subagentsRequested += 1;
			return { subagents: this.subagentSnapshots } as T;
		}
		if (command.type === 'set_subagent_subscription') {
			const level = command.level ?? 'off';
			this.sharedSubscription = level;
			this.subscriptionCommands.push(level);
			return { level } as T;
		}
		return {} as T;
	}

	async respondUi() {}
	async abortAndRestoreQueue() {
		return null;
	}
	async open() {
		this.isOpen = true;
	}
	async abort() {}
	async forceKill() {}
	async close() {}
	markExited() {}
}

type Session = InstanceType<typeof AgentSession>;

async function attachedSession(): Promise<{ session: Session; client: FakeClient }> {
	const client = new FakeClient();
	const session = new AgentSession({ cwd: '/tmp/subagent-condivisione', client: client as unknown as OmpRpcClient });
	client.emit({ type: 'ready' });
	await until(() => session.isAttached, 'la sessione deve insediarsi');
	await until(() => client.sharedSubscription === 'progress', 'la chat visibile chiede progress');
	return { session, client };
}

const runningSnapshot = {
	id: 'Audit1',
	index: 0,
	agent: 'deepseek-analyst',
	status: 'running',
	progress: {
		id: 'Audit1',
		index: 0,
		agent: 'deepseek-analyst',
		status: 'running',
		lastIntent: 'Legge i file',
		toolCount: 2
	}
};

describe('Subagenti in background e sottoscrizione condivisa', () => {
	it('la chat visibile riafferma progress quando parte un task dopo che un altra finestra ha spento gli eventi', async () => {
		const { session, client } = await attachedSession();
		// Un'altra finestra agganciata allo stesso processo (chat nascosta) abbassa
		// l'interruttore condiviso: da qui non arrivano piu' frame di subagente.
		client.sharedSubscription = 'off';
		client.subagentSnapshots = [runningSnapshot];
		client.subscriptionCommands.length = 0;
		client.subagentsRequested = 0;

		client.emit({ type: 'agent_start' });
		client.emit({
			type: 'tool_execution_start',
			toolCallId: 'call-task',
			toolName: 'task',
			args: { i: 'Audit', tasks: [{ name: 'Audit1', agent: 'deepseek-analyst' }] }
		});

		await until(() => client.sharedSubscription === 'progress', 'il task deve riaffermare progress');
		await until(() => client.subagentsRequested > 0, 'la conferma deve rileggere lo snapshot');
		await until(() => session.subagents.length === 1, 'lo snapshot deve popolare il vassoio');
		assert.deepEqual(session.subagents.map((sub) => sub.id), ['Audit1']);
		assert.equal(session.subagents[0]?.lastIntent, 'Legge i file');

		// Gli eventi live successivi aggiornano la riga con il payload reale di omp
		// (id dentro `progress`, non alla radice).
		client.emit({
			type: 'subagent_progress',
			payload: {
				index: 0,
				agent: 'deepseek-analyst',
				agentSource: 'user',
				task: 'Audit',
				parentToolCallId: 'call-task',
				detached: true,
				assignment: 'Audit',
				sessionFile: '/tmp/Audit1.jsonl',
				progress: {
					index: 0,
					id: 'Audit1',
					agent: 'deepseek-analyst',
					agentSource: 'user',
					status: 'running',
					task: 'Audit',
					assignment: 'Audit',
					lastIntent: 'Scrive il rapporto',
					toolCount: 3,
					durationMs: 1200
				}
			}
		});
		assert.equal(session.subagents[0]?.lastIntent, 'Scrive il rapporto');
		assert.equal(session.subagents[0]?.toolCount, 3);

		// Un altro consumatore abbassa di nuovo la sottoscrizione a lavoro in
		// corso: l'attesa in background la riafferma e ritrova i subagenti vivi.
		client.sharedSubscription = 'off';
		client.emit({ type: 'tool_execution_start', toolCallId: 'call-wait', toolName: 'wait', args: {} });
		await until(
			() => client.sharedSubscription === 'progress',
			'l attesa in background deve riaffermare progress'
		);
		await session.close();
	});

	it('allo yield con lavoro in background la chat visibile riafferma progress', async () => {
		const { session, client } = await attachedSession();
		client.sharedSubscription = 'off';
		client.subscriptionCommands.length = 0;

		client.emit({ type: 'agent_start' });
		client.emit({
			type: 'agent_end',
			isTerminal: false,
			awaitingAsyncWork: true,
			yielded: true
		});

		await until(() => client.sharedSubscription === 'progress', 'lo yield in background deve riaffermare progress');
		assert.equal(client.subscriptionCommands.at(-1), 'progress');
		await session.close();
	});

	it('una chat nascosta non riaccende la sottoscrizione condivisa', async () => {
		const { session, client } = await attachedSession();
		session.setViewVisible(false);
		await until(() => client.sharedSubscription === 'off', 'la chat nascosta spegne la sottoscrizione');
		client.sharedSubscription = 'progress';
		client.subscriptionCommands.length = 0;

		client.emit({ type: 'agent_start' });
		client.emit({
			type: 'tool_execution_start',
			toolCallId: 'call-task',
			toolName: 'task',
			args: { i: 'Audit', tasks: [{ name: 'Audit1' }] }
		});
		await flush();

		assert.equal(client.subscriptionCommands.length, 0, 'una chat nascosta non deve imporre progress');
		assert.equal(client.sharedSubscription, 'progress');
		await session.close();
	});
});
