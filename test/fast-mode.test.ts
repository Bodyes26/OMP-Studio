/**
 * OMP-04: stato Fast della sessione, risposte tardive e comandi inutili.
 * Il motore finto decide quando rispondono `get_state` e `set_fast_mode`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent, RpcSessionState } from '../src/lib/agent/wire.ts';

register('./session-svelte-loader.mjs', import.meta.url);
// L'import statico precederebbe la registrazione del compilatore delle rune.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');
if (!('window' in globalThis)) Object.assign(globalThis, { window: globalThis });
if (!('dispatchEvent' in globalThis)) Object.assign(globalThis, { dispatchEvent: () => true });

function flush(): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setImmediate(resolve);
	return promise;
}

async function until(predicate: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (predicate()) return;
		await flush();
	}
	assert.ok(predicate(), label);
}

function deferred<T>() {
	return Promise.withResolvers<T>();
}

interface FakeCommand {
	type: string;
	enabled?: boolean;
	[key: string]: unknown;
}

type Responder = (command: FakeCommand) => Promise<unknown> | unknown;

class FakeClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 1;
	id = 7;
	isOpen = true;
	sent: string[] = [];
	responder: Responder | null = null;

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}

	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}

	async send<T>(command: FakeCommand): Promise<T> {
		this.sent.push(command.type);
		if (this.responder) return (await this.responder(command)) as T;
		if (command.type === 'get_state') return { sessionId: 'S', isStreaming: false } as T;
		if (command.type === 'set_fast_mode') {
			return { enabled: command.enabled === true, active: command.enabled === true } as T;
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

function openSession(): { session: Session; client: FakeClient } {
	const client = new FakeClient();
	const session = new AgentSession({
		cwd: '/work/fast',
		client: client as unknown as OmpRpcClient
	});
	return { session, client };
}

async function seed(session: Session, client: FakeClient, state: RpcSessionState): Promise<void> {
	client.responder = (command) => (command.type === 'get_state' ? state : {});
	await session.refreshState();
}

describe('OMP-04: Fast della sessione', () => {
	it('non invia set_fast_mode quando il campo esplicito dice che non ha effetto', async () => {
		const { session, client } = openSession();
		const ollama = { provider: 'ollama', id: 'x' };
		await seed(session, client, {
			sessionId: 'S',
			model: ollama,
			fastModeEnabled: false,
			fastModeActive: false,
			fastModeSupported: false
		});
		client.sent = [];
		assert.equal(await session.setFastMode(true), false);
		assert.deepEqual(client.sent, []);

		await seed(session, client, {
			sessionId: 'S',
			model: ollama,
			fastModeEnabled: false,
			fastModeActive: true,
			fastModeSupported: false
		});
		client.sent = [];
		assert.equal(await session.setFastMode(false), false);
		assert.deepEqual(client.sent, []);

		await seed(session, client, {
			sessionId: 'S',
			model: ollama,
			fastModeEnabled: true,
			fastModeActive: false,
			fastModeSupported: false
		});
		client.sent = [];
		client.responder = (command) =>
			command.type === 'set_fast_mode'
				? { enabled: false, active: false }
				: {
						sessionId: 'S',
						model: ollama,
						fastModeEnabled: false,
						fastModeActive: false,
						fastModeSupported: false
					};
		assert.equal(await session.setFastMode(false), true);
		assert.equal(client.sent[0], 'set_fast_mode');
		assert.equal(session.fastModeEnabled, false);
	});

	it('senza fastModeSupported mantiene il comportamento precedente', async () => {
		const { session, client } = openSession();
		const ollama = { provider: 'ollama', id: 'x' };
		await seed(session, client, {
			sessionId: 'S',
			model: ollama,
			fastModeEnabled: true,
			fastModeActive: true,
			fastModeSupported: true
		});
		await seed(session, client, {
			sessionId: 'S',
			model: ollama,
			fastModeEnabled: false,
			fastModeActive: false
		});
		assert.equal(session.fastModeSupported, null);
		assert.equal(session.fastModeEnabled, false);
		assert.equal(session.fastModeActive, false);
		client.sent = [];
		client.responder = (command) =>
			command.type === 'set_fast_mode'
				? { enabled: true, active: true }
				: {
						sessionId: 'S',
						model: ollama,
						fastModeEnabled: true,
						fastModeActive: true
					};
		assert.equal(await session.setFastMode(true), true);
		assert.equal(client.sent[0], 'set_fast_mode');
		assert.equal(session.fastModeEnabled, true);
		assert.equal(session.fastModeActive, true);
	});

	it('uno snapshot get_state partito prima di model_changed non sovrascrive Fast', async () => {
		const { session, client } = openSession();
		const oldModel = { provider: 'openai', id: 'old' };
		const newModel = { provider: 'openai', id: 'new' };
		await seed(session, client, {
			sessionId: 'S',
			model: oldModel,
			fastModeEnabled: true,
			fastModeActive: true,
			fastModeSupported: false
		});

		const oldState = deferred<RpcSessionState>();
		const freshState = deferred<RpcSessionState>();
		let getCalls = 0;
		client.responder = (command) => {
			if (command.type !== 'get_state') return {};
			getCalls += 1;
			if (getCalls === 1) return oldState.promise;
			if (getCalls === 2) return freshState.promise;
			return { sessionId: 'S' };
		};
		const oldPending = session.refreshState();
		client.emit({ type: 'model_changed', model: newModel });
		assert.equal(getCalls, 2);
		assert.equal(session.fastModeActive, false);
		assert.equal(session.fastModeSupported, null);

		oldState.resolve({
			sessionId: 'S',
			model: oldModel,
			fastModeEnabled: false,
			fastModeActive: true,
			fastModeSupported: false
		});
		await oldPending;
		assert.equal(session.fastModeEnabled, true);
		assert.equal(session.fastModeActive, false);
		assert.equal(session.fastModeSupported, null);

		freshState.resolve({
			sessionId: 'S',
			model: newModel,
			fastModeEnabled: false,
			fastModeActive: true,
			fastModeSupported: true
		});
		await until(() => session.fastModeSupported === true, 'snapshot nuovo applicato');
		assert.equal(session.fastModeEnabled, false);
		assert.equal(session.fastModeActive, true);
	});

	it('una risposta set_fast_mode superata dal cambio modello non riporta stato vecchio', async () => {
		const { session, client } = openSession();
		const oldModel = { provider: 'openai', id: 'old' };
		const newModel = { provider: 'ollama', id: 'new' };
		await seed(session, client, {
			sessionId: 'S',
			model: oldModel,
			fastModeEnabled: false,
			fastModeActive: false,
			fastModeSupported: true
		});

		const setResult = deferred<{ enabled: boolean; active: boolean }>();
		client.responder = (command) => {
			if (command.type === 'set_fast_mode') return setResult.promise;
			if (command.type === 'get_state') {
				return {
					sessionId: 'S',
					model: newModel,
					fastModeEnabled: false,
					fastModeActive: false,
					fastModeSupported: false
				};
			}
			return {};
		};
		client.sent = [];
		const pending = session.setFastMode(true);
		assert.deepEqual(client.sent, ['set_fast_mode']);
		client.emit({ type: 'model_changed', model: newModel });
		await until(() => session.fastModeSupported === false, 'stato del nuovo modello applicato');
		setResult.resolve({ enabled: true, active: true });
		assert.equal(await pending, false);
		await flush();
		assert.equal(session.fastModeEnabled, false);
		assert.equal(session.fastModeActive, false);
		assert.equal(client.sent.filter((type) => type === 'set_fast_mode').length, 1);
	});

	it('studio_rebind invalida lo stato Fast del processo precedente', async () => {
		const { session, client } = openSession();
		await seed(session, client, {
			sessionId: 'S',
			model: { provider: 'openai', id: 'old' },
			fastModeEnabled: true,
			fastModeActive: true,
			fastModeSupported: true
		});
		client.emit({ type: 'studio_rebind' });
		assert.equal(session.fastModeEnabled, false);
		assert.equal(session.fastModeActive, false);
		assert.equal(session.fastModeSupported, null);
	});
});
