/**
 * PERF-026: la chat ferma e nascosta chiude il processo omp e lo riapre
 * quando serve. La decisione e' pura (`idleChats.ts`) e si prova con un
 * orologio finto e tutti i motivi; la sessione si prova con un client finto
 * che conta aperture, chiusure e prompt.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent } from '../src/lib/agent/wire.ts';
import {
	bashLeavesBackgroundJob,
	isVolatileTool,
	sleepBlockReason,
	sleepDue,
	type SleepBlockReason,
	type SleepSnapshot
} from '../src/lib/agent/idleChats.ts';

register('./session-svelte-loader.mjs', import.meta.url);

// Import dinamici perche' i moduli con le rune vanno caricati dopo il loader.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');
const { settingsStore } = await import('../src/lib/stores/settings.svelte.ts');
const { sessionRegistry } = await import('../src/lib/agent/sessionRegistry.ts');
const { idleChats } = await import('../src/lib/agent/idleChats.svelte.ts');

if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
	Object.assign(globalThis, { window: globalThis });
}
Object.assign(globalThis, {
	dispatchEvent: (globalThis as { dispatchEvent?: unknown }).dispatchEvent ?? (() => true)
});

type Session = InstanceType<typeof AgentSession>;

const T0 = 1_000_000;
const MINUTE = 60_000;

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(predicate: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 300; attempt++) {
		if (predicate()) return;
		await flush();
	}
	assert.ok(predicate(), label);
}

function snapshot(overrides: Partial<SleepSnapshot> = {}): SleepSnapshot {
	return {
		visible: false,
		remoteObserving: false,
		opening: false,
		ready: true,
		attached: true,
		exited: false,
		stateKnown: true,
		streaming: false,
		compacting: false,
		retrying: false,
		awaitingRun: false,
		runActive: false,
		backgroundPending: false,
		pendingUi: false,
		streamAsk: false,
		inferredAttention: false,
		quotaBlock: false,
		planReview: false,
		planHandoff: false,
		queuedMessages: false,
		startupPrompts: false,
		heldPrompts: false,
		seededPrompt: false,
		scheduledMessages: false,
		subagentsActive: false,
		backgroundJobs: false,
		loopActive: false,
		goalActive: false,
		automation: false,
		btwActive: false,
		branchBusy: false,
		dictationActive: false,
		terminalSurface: false,
		remoteOwner: false,
		labWithWork: false,
		persistedSession: true,
		emptyChatBlocked: false,
		volatile: false,
		lastActivityAt: T0,
		idleMinutes: 30,
		...overrides
	};
}

describe('PERF-026: decisione pura di sospensione', () => {
	it('sospende solo dopo la soglia, con tutto tranquillo e nascosto', () => {
		assert.equal(sleepBlockReason(snapshot(), T0 + 30 * MINUTE), null);
		assert.equal(sleepDue(snapshot(), T0 + 30 * MINUTE), true);
		assert.equal(sleepBlockReason(snapshot(), T0 + 30 * MINUTE - 1), 'idle');
		assert.equal(sleepDue(snapshot(), T0 + 30 * MINUTE - 1), false);
	});

	it('disattivata con 0 non sospende mai', () => {
		assert.equal(sleepBlockReason(snapshot({ idleMinutes: 0 }), T0 + 365 * MINUTE), 'disabled');
		assert.equal(sleepDue(snapshot({ idleMinutes: 0 }), T0 + 365 * MINUTE), false);
	});

	const reasons: Array<[string, Partial<SleepSnapshot>, SleepBlockReason, number?]> = [
		['visibile', { visible: true }, 'visible'],
		['osservata da remoto', { remoteObserving: true }, 'remote-observer'],
		['processo uscito', { exited: true }, 'exited'],
		['apertura in corso', { opening: true }, 'opening'],
		['non pronta', { ready: false }, 'not-ready'],
		['non insediata', { attached: false }, 'not-ready'],
		['stato sconosciuto', { stateKnown: false }, 'unknown-state'],
		['senza file di sessione', { persistedSession: false }, 'no-session-file'],
		['chat vuota con scelte non riapplicabili', { emptyChatBlocked: true }, 'empty-choices'],
		['in streaming', { streaming: true }, 'streaming'],
		['in compattazione', { compacting: true }, 'compacting'],
		['in ritentativo', { retrying: true }, 'retrying'],
		['prompt ammesso senza run', { awaitingRun: true }, 'awaiting-run'],
		['run vivo', { runActive: true }, 'run-active'],
		['lavoro in background', { backgroundPending: true }, 'background-pending'],
		['domanda aperta', { pendingUi: true }, 'pending-ui'],
		['ask in anteprima', { streamAsk: true }, 'stream-ask'],
		['attenzione dedotta', { inferredAttention: true }, 'inferred-attention'],
		['blocco quota', { quotaBlock: true }, 'quota-block'],
		['revisione Piano', { planReview: true }, 'plan-review'],
		['passaggio Piano', { planHandoff: true }, 'plan-handoff'],
		['coda omp', { queuedMessages: true }, 'queued-messages'],
		['prompt di avvio', { startupPrompts: true }, 'startup-prompts'],
		['prompt trattenuti', { heldPrompts: true }, 'held-prompts'],
		['prompt seminato', { seededPrompt: true }, 'seeded-prompt'],
		['messaggi programmati', { scheduledMessages: true }, 'scheduled-messages'],
		['subagenti vivi', { subagentsActive: true }, 'subagents'],
		['job in background', { backgroundJobs: true }, 'background-jobs'],
		['loop attivo', { loopActive: true }, 'loop'],
		['obiettivo attivo', { goalActive: true }, 'goal'],
		['automazione', { automation: true }, 'automation'],
		['btw in corso', { btwActive: true }, 'btw'],
		['ramo in corso', { branchBusy: true }, 'branch'],
		['dettatura', { dictationActive: true }, 'dictation'],
		['superficie terminale', { terminalSurface: true }, 'terminal-surface'],
		['corsia di un altra macchina', { remoteOwner: true }, 'remote-owner'],
		['Laboratorio con lavoro', { labWithWork: true }, 'lab-work'],
		['eval o servizio recente', { volatile: true }, 'volatile', 30],
		['inattivita non ancora scaduta', {}, 'idle', 10]
	];

	for (const [label, overrides, expected, minutes] of reasons) {
		it(`resta sveglia: ${label}`, () => {
			const now = T0 + ((minutes ?? 31) * MINUTE);
			assert.equal(sleepBlockReason(snapshot(overrides), now), expected);
			assert.equal(sleepDue(snapshot(overrides), now), false);
		});
	}

	it('eval, servizio bash con nome e bash in background sono volatili', () => {
		const volatile = snapshot({ volatile: true });
		assert.equal(sleepBlockReason(volatile, T0 + 119 * MINUTE), 'volatile');
		assert.equal(sleepBlockReason(volatile, T0 + 120 * MINUTE), null);
		assert.equal(isVolatileTool('eval', { code: 'x = 1' }), true);
		assert.equal(isVolatileTool('bash', { command: 'npm start', name: 'dev-server' }), true);
		assert.equal(isVolatileTool('bash', { name: '   ' }), false);
		assert.equal(isVolatileTool('job', { op: 'start', name: 'dev-server' }), false);
		assert.equal(isVolatileTool('bash', { command: 'git status' }), false);
		assert.equal(bashLeavesBackgroundJob({ command: 'nohup node server.js > out.log 2>&1' }), true);
		assert.equal(bashLeavesBackgroundJob({ command: 'npm run dev > out.log 2>&1 &' }), true);
		assert.equal(bashLeavesBackgroundJob({ command: 'npm test && echo ok' }), false);
		assert.equal(bashLeavesBackgroundJob({ command: 'echo 2>&1' }), false);
	});
});

/** Client finto: apre a comando, emette `ready`, conta aperture e comandi. */
class IdleFakeClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 0;
	id: number | null = null;
	isOpen = false;
	opened: (string | null)[] = [];
	sent: Array<{ type: string; message?: string; [key: string]: unknown }> = [];
	closeCalls = 0;
	openGate: Promise<void> | null = null;
	messages: unknown[];
	failCommand: string | null = null;
	missingResume: string | null = null;
	state: Record<string, unknown>;

	constructor(sessionId = 'S-1', messages: unknown[] = []) {
		this.messages = messages;
		this.state = {
			sessionId,
			sessionFile: `/tmp/${sessionId}.jsonl`,
			sessionName: 'Chat di prova',
			isStreaming: false,
			isSettled: true,
			messageCount: messages.length,
			model: { provider: 'test', id: 'm1', name: 'Test' },
			thinkingLevel: 'medium'
		};
	}

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}

	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}

	async send<T>(command: { type: string; message?: string }): Promise<T> {
		if (this.failCommand === command.type) throw new Error(`comando ${command.type} rifiutato`);
		this.sent.push(command);
		if (command.type === 'get_state') return this.state as T;
		if (command.type === 'get_messages_page') {
			return { messages: this.messages, totalMessages: this.messages.length } as T;
		}
		if (command.type === 'get_subagents') return { subagents: [] } as T;
		if (command.type === 'get_available_commands') return { commands: [] } as T;
		if (command.type === 'get_session_stats') return {} as T;
		if (command.type === 'get_btw_history') return { records: [] } as T;
		if (command.type === 'prompt') return { agentInvoked: true } as T;
		return {} as T;
	}

	async open(_cwd: string, resume?: string | null) {
		this.opened.push(resume ?? null);
		if (this.openGate) await this.openGate;
		this.epoch += 1;
		this.id = 100 + this.epoch;
		this.isOpen = true;
		if (resume !== null && resume === this.missingResume) {
			// Come omp quando il file della sessione non esiste: il processo
			// nasce, scrive l'errore ed esce senza `ready`.
			queueMicrotask(() => {
				this.isOpen = false;
				this.id = null;
				this.emit({
					type: 'studio_exit',
					code: 1,
					stderr: [`Session "${resume}" not found`]
				} as AgentSessionEvent);
			});
			return;
		}
		// Come omp: il frame `ready` arriva all'apertura del processo.
		this.emit({ type: 'ready' });
	}

	async close() {
		this.closeCalls += 1;
		this.isOpen = false;
		this.id = null;
	}

	markExited() {
		this.isOpen = false;
		this.id = null;
	}

	async abort() {}
	async respondUi() {}
	async abortAndRestoreQueue() {
		return null;
	}
	async forceKill() {}
	getLoginProviders() {
		return Promise.resolve([]);
	}
}

async function attachedSession(options: { withAssistant?: boolean } = {}): Promise<{ session: Session; client: IdleFakeClient }> {
	const withAssistant = options.withAssistant !== false;
	const messages = withAssistant
		? [
				{ role: 'user', content: 'domanda', timestamp: 1 },
				{
					role: 'assistant',
					content: [{ type: 'text', text: 'risposta' }],
					timestamp: 2,
					stopReason: 'stop'
				}
			]
		: [];
	const client = new IdleFakeClient('S-1', messages);
	const session = new AgentSession({ cwd: '/tmp/idle-chat', client: client as unknown as OmpRpcClient });
	client.epoch = 1;
	client.id = 7;
	client.isOpen = true;
	client.emit({ type: 'ready' });
	await until(() => session.isReady && session.isAttached, 'la sessione deve insediarsi');
	session.setViewVisible(false);
	session.setOnScreen(false);
	return { session, client };
}

const noGit = {
	searchSource: async () => ({ literal: '', matches: [], omitted: 0 }),
	getGitStatus: async () => ({ statuses: {} }),
	timeoutMs: 60_000
};

describe('PERF-026: sospensione e risveglio della sessione', () => {
	afterEach(() => {
		settingsStore.performance.idleChatMinutes = 30;
	});

	it('dorme dopo la soglia e al ritorno visibile fa una sola apertura con resume', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			assert.equal(session.sleeping, true);
			assert.equal(client.isOpen, false);
			assert.equal(session.sessionId, 'S-1');
			assert.equal(session.sessionFile, '/tmp/S-1.jsonl');
			assert.equal(session.sessionName, 'Chat di prova');
			assert.equal(session.model?.id, 'm1');
			assert.equal(session.thinkingLevel, 'medium');
			assert.equal(session.agentState, 'idle');

			session.setOnScreen(true);
			session.setViewVisible(true);
			await until(() => session.isAttached && client.isOpen, 'la chat torna pronta');
			assert.deepEqual(client.opened, ['S-1'], 'una sola apertura sulla stessa sessione');
			assert.equal(session.sleeping, false);
			assert.equal(session.sessionId, 'S-1');
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('un prompt scritto durante il sonno parte una volta sola dopo ready', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		session.setPreflightDeps(noGit as never);
		const gate = Promise.withResolvers<void>();
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			client.openGate = gate.promise;
			const result = await session.prompt('nuovo messaggio', [], 'steer', { skipEditorContext: true });
			assert.equal(result, 'deferred');
			gate.resolve();
			await until(() => session.isAttached && client.isOpen, 'la chat torna pronta');
			await until(
				() => client.sent.some((command) => command.type === 'prompt'),
				'il prompt deve partire dopo l insediamento'
			);
			const prompts = client.sent.filter((command) => command.type === 'prompt');
			assert.equal(prompts.length, 1, 'un solo invio');
			assert.match(prompts[0].message ?? '', /nuovo messaggio/);
			assert.deepEqual(client.opened, ['S-1'], 'stessa sessione, una sola apertura');
			const users = session.entries.filter(
				(entry) => entry.kind === 'user' && entry.content.includes('nuovo messaggio')
			);
			assert.equal(users.length, 1, 'una sola bolla per il nuovo messaggio');
		} finally {
			gate.resolve();
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('due risvegli concorrenti producono una sola apertura', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		const gate = Promise.withResolvers<void>();
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			client.openGate = gate.promise;
			session.setOnScreen(true);
			session.setViewVisible(true);
			const a = session.wake();
			const b = session.ensureOpen();
			await flush();
			assert.equal(client.opened.length, 1, 'nessun secondo processo');
			gate.resolve();
			await Promise.all([a, b]);
			await until(() => session.isAttached && client.isOpen, 'la chat torna pronta');
			assert.deepEqual(client.opened, ['S-1']);
		} finally {
			gate.resolve();
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('con la soglia a 0 non si sospende mai, nemmeno dall orologio', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		settingsStore.performance.idleChatMinutes = 0;
		const { session, client } = await attachedSession();
		sessionRegistry.setLaneSession(session.projectKey, 'main', session);
		try {
			t.mock.timers.tick(24 * 60 * MINUTE);
			assert.equal(await session.sleepIfIdle(), false);
			await idleChats.tick();
			assert.equal(session.sleeping, false);
			assert.equal(client.isOpen, true);
		} finally {
			sessionRegistry.removeLaneSession(session.projectKey, 'main');
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('l orologio sospende una chat del registro solo dopo la soglia', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session } = await attachedSession();
		sessionRegistry.setLaneSession(session.projectKey, 'main', session);
		try {
			t.mock.timers.tick(29 * MINUTE);
			await idleChats.tick();
			assert.equal(session.sleeping, false, 'sotto la soglia non si tocca');
			t.mock.timers.tick(2 * MINUTE);
			await idleChats.tick();
			assert.equal(session.sleeping, true, 'oltre la soglia il processo si chiude');
		} finally {
			sessionRegistry.removeLaneSession(session.projectKey, 'main');
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('chi ha eseguito eval resta sveglio per 4 volte la soglia', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		try {
			client.emit({
				type: 'tool_execution_start',
				toolCallId: 'e1',
				toolName: 'eval',
				args: { code: 'const x = 1' }
			} as AgentSessionEvent);
			t.mock.timers.tick(90 * MINUTE);
			assert.equal(await session.sleepIfIdle(), false, 'sotto 4x resta sveglia');
			assert.equal(client.isOpen, true);
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true, 'oltre 4x puo dormire');
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('chi guarda da remoto tiene sveglia la chat e la sveglia se dorme', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		try {
			const stop = session.subscribeRemoteChat(() => {});
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), false, 'un osservatore remoto blocca il sonno');
			stop();
			assert.equal(await session.sleepIfIdle(), true);
			const again = session.subscribeRemoteChat(() => {});
			await until(() => client.opened.length === 1 && session.isAttached, 'un osservatore risveglia la chat');
			assert.deepEqual(client.opened, ['S-1']);
			again();
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('una chat vuota al risveglio apre una sessione nuova e riapplica le scelte', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession({ withAssistant: false });
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			session.setOnScreen(true);
			await until(() => session.isAttached && client.isOpen, 'la chat vuota torna pronta');
			assert.deepEqual(client.opened, [null], 'nessun resume: il file della chat vuota puo non esistere');
			const sentTypes = client.sent.map((command) => command.type);
			assert.ok(sentTypes.includes('set_model'), 'modello riapplicato');
			assert.ok(sentTypes.includes('set_thinking_level'), 'livello di pensiero riapplicato');
			assert.equal(session.model?.id, 'm1');
			assert.equal(session.thinkingLevel, 'medium');
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('se il ripristino delle scelte fallisce la chat vuota resta sveglia', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession({ withAssistant: false });
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			client.failCommand = 'set_thinking_level';
			session.setOnScreen(true);
			await until(() => session.isAttached && client.isOpen, 'la chat vuota torna pronta');
			t.mock.timers.tick(40 * MINUTE);
			assert.equal(await session.sleepIfIdle(), false, 'scelte non riapplicate: non si riaddormenta');
			assert.equal(session.sleeping, false);
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('un resume inesistente mostra l errore e non torna a dormire in ciclo', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		client.missingResume = 'S-1';
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			session.setOnScreen(true);
			await until(
				() => session.entries.some((entry) => entry.kind === 'notice' && entry.message.includes('S-1')),
				'avviso di sessione non disponibile'
			);
			assert.deepEqual(client.opened, ['S-1', null], 'dopo il resume fallito parte una chat nuova');
			assert.equal(session.sleeping, false);
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('le letture di stato non svegliano una chat sospesa', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			await session.refreshState();
			await session.applyQueueModes();
			await session.applyCacheWarming();
			await session.refreshCommands();
			await session.requestLoopStatus();
			assert.equal(await session.waitUntilReady(100), false);
			assert.equal(session.sleeping, true);
			assert.equal(client.opened.length, 0, 'letture periodiche non riaprono il processo');
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('un comando che usa il processo sveglia la chat sospesa', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		try {
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true);
			await session.logout('provider', 1);
			assert.deepEqual(client.opened, ['S-1']);
			assert.equal(session.sleeping, false);
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});

	it('una bash con & o nohup non tracciata tiene la chat sveglia 4x', async (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: T0 });
		const { session, client } = await attachedSession();
		try {
			client.emit({ type: 'agent_start' } as AgentSessionEvent);
			client.emit({
				type: 'tool_execution_start',
				toolCallId: 'b1',
				toolName: 'bash',
				args: { command: 'nohup node server.js > out.log 2>&1 &' }
			} as AgentSessionEvent);
			client.emit({
				type: 'tool_execution_end',
				toolCallId: 'b1',
				toolName: 'bash',
				result: { content: [{ type: 'text', text: 'started' }], details: {} }
			} as AgentSessionEvent);
			client.emit({ type: 'agent_end' } as AgentSessionEvent);
			client.emit({ type: 'session_settled' } as AgentSessionEvent);
			await until(() => session.settled, 'turno concluso');
			t.mock.timers.tick(90 * MINUTE);
			assert.equal(await session.sleepIfIdle(), false, 'sotto 4x resta sveglia');
			t.mock.timers.tick(31 * MINUTE);
			assert.equal(await session.sleepIfIdle(), true, 'oltre 4x puo dormire');
		} finally {
			await session.close();
			t.mock.timers.reset();
		}
	});
});
