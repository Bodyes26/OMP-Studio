/**
 * OMP-07 — Handoff locale: capacità del motore, risposta, azioni sul percorso
 * giusto e nessun effetto sulla sessione. L'handoff ordinario resta separato.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent, RpcSessionState } from '../src/lib/agent/wire.ts';
import { formatWireCommand } from '../src/lib/agent/wire.ts';
import {
	canOpenLocalHandoffPath,
	copyLocalHandoffPath,
	engineHasLocalHandoff,
	isLocalHandoffEmptyError,
	readLocalHandoffResult
} from '../src/lib/agent/localHandoff.ts';
import { m } from '../src/lib/paraglide/messages.js';

register('./session-svelte-loader.mjs', import.meta.url);
// L'import statico precederebbe la registrazione del compilatore delle rune.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');

if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
	Object.assign(globalThis, { window: globalThis });
}
Object.assign(globalThis, {
	dispatchEvent: (globalThis as { dispatchEvent?: unknown }).dispatchEvent ?? (() => true)
});

class FakeClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 1;
	id = 1;
	isOpen = true;
	sent: Array<Record<string, unknown>> = [];
	state: RpcSessionState = { sessionId: 'S', isStreaming: false };
	handoffResponder: (command: Record<string, unknown>) => Promise<unknown> = async () => ({ savedPath: '/tmp/brief.json' });

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}

	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}

	async send<T>(command: { type: string; [key: string]: unknown }): Promise<T> {
		this.sent.push(command);
		if (command.type === 'get_state') return { ...this.state } as T;
		if (command.type === 'handoff') return (await this.handoffResponder(command)) as T;
		if (command.type === 'get_messages_page') return { messages: [] } as T;
		if (command.type === 'get_subagents') return { subagents: [] } as T;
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

function openSession(options: { machineId?: string; openPath?: (path: string) => void } = {}) {
	const client = new FakeClient();
	const session = new AgentSession({
		cwd: '/work/handoff',
		machineId: options.machineId,
		client: client as unknown as OmpRpcClient,
		openPath: options.openPath
	});
	return { session, client };
}

function notices(session: Session) {
	return session.entries.filter((entry) => entry.kind === 'notice');
}

function lastCompactionNotice(session: Session) {
	const list = notices(session);
	return list.at(-1);
}

describe('OMP-07: decisioni pure del handoff locale', () => {
	it('riconosce la capacità dalla presenza di fastModeSupported, non dal suo valore', () => {
		assert.equal(engineHasLocalHandoff({ fastModeSupported: true }), true);
		assert.equal(engineHasLocalHandoff({ fastModeSupported: false }), true);
		assert.equal(engineHasLocalHandoff({}), false);
		assert.equal(engineHasLocalHandoff({ fastModeSupported: null }), false);
		assert.equal(engineHasLocalHandoff({ fastModeSupported: 'true' }), false);
		assert.equal(engineHasLocalHandoff(null), false);
	});

	it('legge solo savedPath non vuoto; null e risposte vuote sono nessun contenuto', () => {
		assert.deepEqual(readLocalHandoffResult({ savedPath: '/tmp/a.json' }), {
			kind: 'saved',
			savedPath: '/tmp/a.json'
		});
		for (const response of [null, undefined, {}, { savedPath: '' }, { savedPath: '   ' }, { savedPath: 3 }]) {
			assert.deepEqual(readLocalHandoffResult(response), { kind: 'empty' });
		}
	});

	it('riconosce gli errori di sessione vuota ma non un errore di scrittura', () => {
		assert.equal(isLocalHandoffEmptyError('Nothing to hand off'), true);
		assert.equal(isLocalHandoffEmptyError('session too small'), true);
		assert.equal(
			isLocalHandoffEmptyError('Could not save the local handoff; the session has not been changed.'),
			false
		);
	});

	it('apre solo sulla macchina locale e copia il percorso cosi come è', async () => {
		assert.equal(canOpenLocalHandoffPath('local'), true);
		assert.equal(canOpenLocalHandoffPath('mac-1'), false);
		assert.equal(canOpenLocalHandoffPath('local', 'other'), false);

		const written: string[] = [];
		assert.equal(
			await copyLocalHandoffPath('/tmp/brief.json', {
				writeText: async (text) => {
					written.push(text);
				}
			}),
			true
		);
		assert.deepEqual(written, ['/tmp/brief.json']);
		assert.equal(await copyLocalHandoffPath('/tmp/x', {}), false);
		assert.equal(
			await copyLocalHandoffPath('/tmp/x', {
				writeText: async () => {
					throw new Error('denied');
				}
			}),
			false
		);
	});

	it('serializza handoff locale senza istruzioni e conserva l’handoff ordinario', () => {
		const local = JSON.parse(formatWireCommand({ type: 'handoff', local: true }, 'h1'));
		assert.deepEqual(local, { id: 'h1', type: 'handoff', local: true });
		const ordinary = JSON.parse(formatWireCommand({ type: 'handoff' }, 'h2'));
		assert.deepEqual(ordinary, { id: 'h2', type: 'handoff' });
	});
});

describe('OMP-07: sessione e azioni del handoff locale', () => {
	it('su motore compatibile salva senza toccare sessione e cronologia e offre apri/copia', async () => {
		const opened: string[] = [];
		const { session, client } = openSession({ openPath: (path) => opened.push(path) });
		client.state = { sessionId: 'S', isStreaming: false, fastModeSupported: false };
		await session.refreshState();
		assert.equal(session.handoffLocalSupported, true);

		session.entries = [
			{ id: 1, kind: 'user', content: 'fai il lavoro', images: [] },
			{ id: 2, kind: 'notice', level: 'info', message: 'prima' }
		];
		const before = session.entries.length;
		assert.equal(await session.handoffLocal(), true);

		assert.deepEqual(
			client.sent.map((command) => command.type),
			['get_state', 'handoff']
		);
		const command = client.sent.find((entry) => entry.type === 'handoff')!;
		assert.equal(command.local, true);
		assert.equal('customInstructions' in command, false);
		assert.equal(session.isCompacting, false);
		assert.equal(
			session.entries.filter((entry) => entry.kind === 'compaction').length,
			0
		);
		assert.equal(session.entries.length, before + 1);

		const notice = lastCompactionNotice(session)!;
		assert.equal(notice.kind, 'notice');
		assert.match(notice.message, /\/tmp\/brief\.json/);
		const actions = notice.actions ?? [];
		assert.deepEqual(
			actions.map((action) => action.label),
			[m.l10n_agent_handoff_local_open(), m.l10n_agent_handoff_local_copy()]
		);
		actions[0].run();
		assert.deepEqual(opened, ['/tmp/brief.json']);
		const written: string[] = [];
		const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
		Object.defineProperty(globalThis, 'navigator', {
			configurable: true,
			value: { clipboard: { writeText: async (text: string) => void written.push(text) } }
		});
		try {
			actions[1].run();
			await Promise.resolve();
		} finally {
			if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
			else Reflect.deleteProperty(globalThis, 'navigator');
		}
		assert.deepEqual(written, ['/tmp/brief.json']);
	});

	it('su macchina remota il percorso non si apre qui: resta la copia del percorso', async () => {
		const opened: string[] = [];
		const { session, client } = openSession({ machineId: 'mac-1', openPath: (path) => opened.push(path) });
		client.state = { sessionId: 'S', isStreaming: false, fastModeSupported: true };
		await session.refreshState();
		assert.equal(session.handoffLocalSupported, true);
		assert.equal(await session.handoffLocal(), true);
		const notice = lastCompactionNotice(session)!;
		assert.deepEqual(
			(notice.actions ?? []).map((action) => action.label),
			[m.l10n_agent_handoff_local_copy()]
		);
		assert.deepEqual(opened, []);
	});

	it('risposta nulla o senza contenuto è un avviso informativo, non un errore', async () => {
		const { session, client } = openSession();
		client.state = { sessionId: 'S', isStreaming: false, fastModeSupported: true };
		await session.refreshState();
		for (const response of [null, {}]) {
			client.handoffResponder = async () => response;
			const before = notices(session).length;
			assert.equal(await session.handoffLocal(), false);
			assert.equal(notices(session).length, before);
			assert.equal(session.composerNotice?.level, 'info');
			assert.equal(session.composerNotice?.message, m.l10n_agent_handoff_local_empty());
			assert.equal(session.isCompacting, false);
		}
	});

	it('l’errore di scrittura è un avviso di errore e non ripiega sull’handoff ordinario', async () => {
		const { session, client } = openSession();
		client.state = { sessionId: 'S', isStreaming: false, fastModeSupported: true };
		await session.refreshState();
		client.handoffResponder = async () => {
			throw new Error('Could not save the local handoff; the session has not been changed.');
		};
		assert.equal(await session.handoffLocal(), false);
		const handoffCalls = client.sent.filter((command) => command.type === 'handoff');
		assert.equal(handoffCalls.length, 1);
		assert.equal(handoffCalls[0].local, true);
		const notice = lastCompactionNotice(session)!;
		assert.equal(notice.level, 'error');
		assert.match(notice.message, /local handoff/);
		assert.equal(session.isCompacting, false);
	});

	it('su motore vecchio non invia nulla e non ripiega; il rebind invalida la capacità', async () => {
		const { session, client } = openSession();
		client.state = { sessionId: 'S', isStreaming: false };
		await session.refreshState();
		assert.equal(session.handoffLocalSupported, false);
		assert.equal(await session.handoffLocal(), false);
		assert.equal(client.sent.filter((command) => command.type === 'handoff').length, 0);
		assert.equal(session.composerNotice?.level, 'warning');
		assert.equal(session.composerNotice?.message, m.l10n_agent_handoff_local_unsupported());

		client.state = { sessionId: 'S', isStreaming: false, fastModeSupported: false };
		await session.refreshState();
		assert.equal(session.handoffLocalSupported, true);
		client.emit({ type: 'studio_rebind' } as AgentSessionEvent);
		assert.equal(session.handoffLocalSupported, false);
		assert.equal(await session.handoffLocal(), false);
		assert.equal(client.sent.filter((command) => command.type === 'handoff').length, 0);
	});

	it('l’handoff ordinario resta invariato anche su motore vecchio', async () => {
		const { session, client } = openSession();
		client.state = { sessionId: 'S', isStreaming: false };
		await session.refreshState();
		client.handoffResponder = async () => ({});
		const ok = await session.handoff('tieni le decisioni');
		assert.equal(ok, true);
		const command = client.sent.find((entry) => entry.type === 'handoff')!;
		assert.equal(command.type, 'handoff');
		assert.equal(command.customInstructions, 'tieni le decisioni');
		assert.equal('local' in command, false);
		assert.equal(session.isCompacting, false);
		assert.equal(lastCompactionNotice(session)?.message, m.l10n_agent_handoff_done());
	});
});
