/**
 * Regressioni PERF-020: il testo accorpato non deve perdersi su abort/forceKill,
 * il contesto `wait` va scaricato prima di chiudere la card, il costo subagenti
 * non scarta il file nuovo o l'ultima richiesta, e l'autenticazione deduplica
 * solo un `verified` ancora confermato dallo stato corrente.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent } from '../src/lib/agent/wire.ts';

register('./session-svelte-loader.mjs', import.meta.url);

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(predicate: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (predicate()) return;
		await flush();
	}
	assert.ok(predicate(), label);
}

type InvokeHandler = (command: string, args: Record<string, unknown>) => unknown;
let invokeHandler: InvokeHandler = () => null;

const memory = new Map<string, string>();
const tauriInternals = {
	transformCallback: () => 0,
	unregisterCallback: () => {},
	invoke(command: string, args: Record<string, unknown> = {}) {
		if (command === 'plugin:store|load') return Promise.resolve(1);
		if (command === 'plugin:store|get') return Promise.resolve([null, false]);
		if (command === 'plugin:store|set' || command === 'plugin:store|save') return Promise.resolve(null);
		if (command === 'plugin:path|resolve_directory') return Promise.resolve('/tmp');
		return Promise.resolve(invokeHandler(command, args));
	}
};
const win: Record<string, unknown> = {
	addEventListener() {},
	removeEventListener() {},
	dispatchEvent: () => true,
	setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
	clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
	setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
	clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
	localStorage: {
		getItem: (key: string) => memory.get(key) ?? null,
		setItem: (key: string, value: string) => void memory.set(key, value),
		removeItem: (key: string) => void memory.delete(key)
	},
	matchMedia: () => ({
		matches: false,
		addEventListener() {},
		removeEventListener() {},
		addListener() {},
		removeListener() {}
	}),
	location: { href: 'http://localhost/' },
	document: {
		documentElement: { classList: { add() {}, remove() {} }, style: {} },
		addEventListener() {},
		removeEventListener() {},
		querySelector: () => null
	},
	__TAURI_INTERNALS__: tauriInternals
};
Object.assign(globalThis, {
	window: win,
	localStorage: win.localStorage,
	document: win.document,
	matchMedia: win.matchMedia,
	dispatchEvent: (globalThis as { dispatchEvent?: unknown }).dispatchEvent ?? (() => true)
});

// Import dinamico necessario: il loader SSR delle rune va registrato prima.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');
const { modelSettingsStore } = await import('../src/lib/stores/modelSettings.svelte.ts');

class FakeClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 1;
	id = 7;
	isOpen = true;

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}
	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}
	async send<T>(command: { type: string }): Promise<T> {
		if (command.type === 'get_state') return { sessionId: 'S', isStreaming: false, isSettled: true } as T;
		if (command.type === 'get_messages_page') return { messages: [], totalMessages: 0 } as T;
		if (command.type === 'get_subagents') return { subagents: [] } as T;
		return {} as T;
	}
	async respondUi() {}
	async abortAndRestoreQueue() {
		return null;
	}
	async abort() {}
	async forceKill() {}
	async close() {}
	markExited() {}
}

type Session = InstanceType<typeof AgentSession>;

async function openSession(cwd: string): Promise<{ session: Session; client: FakeClient }> {
	const client = new FakeClient();
	const session = new AgentSession({ cwd, client: client as unknown as OmpRpcClient });
	client.emit({ type: 'ready' });
	await until(() => session.isAttached, 'la sessione deve insediarsi');
	return { session, client };
}

function assistantText(session: Session): string {
	for (const entry of session.entries) {
		if (entry.kind !== 'assistant') continue;
		return entry.blocks
			.map((block) => (block.type === 'text' ? block.text : ''))
			.join('');
	}
	return '';
}

function provider(id: string, status: string, checkedAt = 1) {
	return {
		id,
		name: id,
		source: 'builtin',
		enabled: true,
		configured: true,
		availableModelCount: 0,
		accountCount: 0,
		hasOauth: false,
		authentication: { status, checkedAt, detail: null }
	} as never;
}

describe('PERF-020: regressioni', () => {
	it('abort e forceKill applicano il testo accorpato di una chat nascosta prima di fermare lo stream', async () => {
		const first = await openSession('/tmp/perf-hidden-abort');
		first.session.setOnScreen(false);
		first.client.emit({ type: 'agent_start' });
		first.client.emit({ type: 'studio_delta', kind: 'text', contentIndex: 0, delta: 'ciao' });
		await first.session.abort();
		assert.equal(assistantText(first.session), 'ciao');
		await first.session.close();

		const second = await openSession('/tmp/perf-hidden-kill');
		second.session.setOnScreen(false);
		second.client.emit({ type: 'agent_start' });
		second.client.emit({ type: 'studio_delta', kind: 'text', contentIndex: 0, delta: 'forza' });
		await second.session.forceKill();
		assert.equal(assistantText(second.session), 'forza');
		await second.session.close();
	});

	it('una wait chiusa nello stesso giro riceve il progresso pendente prima di chiudersi', async () => {
		const { session, client } = await openSession('/tmp/perf-wait-sync');
		client.emit({ type: 'agent_start' });
		client.emit({ type: 'turn_start' });
		client.emit({
			type: 'subagent_progress',
			payload: {
				id: 'sub-1',
				index: 0,
				status: 'started',
				progress: { id: 'sub-1', status: 'running', recentTools: [] }
			}
		} as never);
		client.emit({ type: 'tool_execution_start', toolCallId: 'w1', toolName: 'wait', args: {} });
		// Il progresso accoda il refresh a un microtask; la fine arriva prima.
		client.emit({
			type: 'subagent_progress',
			payload: {
				id: 'sub-1',
				index: 0,
				status: 'started',
				progress: { id: 'sub-1', status: 'running', recentTools: [{ name: 'grep' }] }
			}
		} as never);
		client.emit({ type: 'tool_execution_end', toolCallId: 'w1', toolName: 'wait', result: { content: [] } });

		const closed = session.entries.find(
			(entry) => entry.kind === 'tool' && (entry as { toolCallId?: string }).toolCallId === 'w1'
		) as { waitContext?: { subagents?: { recentTools?: { name?: string }[] }[] } } | undefined;
		assert.deepEqual(closed?.waitContext?.subagents?.[0]?.recentTools?.map((tool) => tool.name), ['grep']);
		await session.close();
	});

	it('il costo subagenti segue il file corrente e accoda l ultima richiesta senza IPC sovrapposti', async () => {
		const calls: Array<{ file: string; resolve: (cost: number) => void }> = [];
		const previous = invokeHandler;
		invokeHandler = (command, args) => {
			if (command !== 'session_subagent_cost') return null;
			const { promise, resolve } = Promise.withResolvers<number>();
			calls.push({ file: String(args.sessionFile), resolve });
			return promise;
		};
		try {
			const { session } = await openSession('/tmp/perf-cost');
			session.sessionFile = 'A';
			const first = session.refreshSubagentCost();
			assert.equal(calls.length, 1);
			assert.equal(calls[0].file, 'A');

			session.sessionFile = 'B';
			const second = session.refreshSubagentCost();
			assert.equal(calls.length, 1, 'nessun IPC mentre uno e in volo');

			calls[0].resolve(10);
			await flush();
			assert.equal(calls.length, 2, 'la richiesta per il file nuovo parte dopo');
			assert.equal(calls[1].file, 'B');
			assert.notEqual(session.subagentCost, 10, 'la risposta del vecchio file non si applica');

			const third = session.refreshSubagentCost();
			assert.equal(calls.length, 2);
			calls[1].resolve(20);
			await flush();
			assert.equal(calls.length, 3, 'l ultima richiesta durante la lettura fa un giro in piu');
			assert.equal(calls[2].file, 'B');
			calls[2].resolve(30);
			await Promise.all([first, second, third]);
			assert.equal(session.subagentCost, 30);
			await session.close();
		} finally {
			invokeHandler = previous;
		}
	});

	it('observeAuthentication deduplica solo verified ancora confermato e registra dopo la conferma IPC', async () => {
		const authCalls: Array<{ providerId: string; outcome: string }> = [];
		const previous = invokeHandler;
		let response = (providerId: string, outcome: string) => ({
			status: outcome === 'reauth_required' ? 'reauth_required' : outcome,
			checkedAt: 100,
			detail: null
		});
		invokeHandler = (command, args) => {
			if (command === 'record_provider_authentication') {
				const providerId = String(args.providerId);
				const outcome = String(args.outcome);
				authCalls.push({ providerId, outcome });
				return response(providerId, outcome);
			}
			if (command === 'check_provider_authentication') {
				return response(String(args.providerId), 'reauth_required');
			}
			return null;
		};
		try {
			modelSettingsStore.providers = [provider('p1', 'verified')];
			await modelSettingsStore.observeAuthentication('p1', 'verified');
			await modelSettingsStore.observeAuthentication('p1', 'verified');
			assert.equal(authCalls.length, 1, 'un verified ancora presente non si ripete');

			modelSettingsStore.providers = [provider('p1', 'reauth_required')];
			await modelSettingsStore.observeAuthentication('p1', 'verified');
			assert.equal(authCalls.length, 2, 'un avviso reauth_required non resta bloccato dalla deduplica');
			assert.equal(modelSettingsStore.providers[0].authentication.status, 'verified');

			modelSettingsStore.providers = [provider('p2', 'verified')];
			response = () => {
				throw new Error('IPC non riuscita');
			};
			await modelSettingsStore.observeAuthentication('p2', 'verified');
			response = () => ({ status: 'verified', checkedAt: 101, detail: null });
			await modelSettingsStore.observeAuthentication('p2', 'verified');
			assert.equal(authCalls.filter((call) => call.providerId === 'p2').length, 2, 'un esito non confermato si ritenta');

			modelSettingsStore.providers = [provider('p3', 'verified', 5)];
			const p3Before = modelSettingsStore.providers;
			response = () => ({ status: 'verified', checkedAt: 5, detail: null });
			await modelSettingsStore.checkProviderAuthentication('p3');
			assert.equal(modelSettingsStore.providers, p3Before, 'array providers invariato se lo stato non cambia');
		} finally {
			invokeHandler = previous;
		}
	});
});

describe('PERF-022: sessione', () => {
	it('un progresso di figlio non svuota il testo accorpato, un evento che apre righe si', async () => {
		const { session, client } = await openSession('/tmp/perf-022-batch');
		session.setOnScreen(false);
		client.emit({ type: 'agent_start' });
		client.emit({ type: 'studio_delta', kind: 'text', contentIndex: 0, delta: 'ciao' });
		client.emit({
			type: 'subagent_progress',
			payload: { id: 'sub-1', index: 0, status: 'started', progress: { id: 'sub-1', status: 'running' } }
		} as never);
		assert.equal(assistantText(session), '');
		client.emit({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: {} });
		assert.deepEqual(session.entries.map((entry) => entry.kind), ['assistant', 'tool']);
		assert.equal(assistantText(session), 'ciao');
		await session.close();
	});

	it('la wait sostituisce solo il figlio mutato e ricopia recentTools solo se cambiano', async () => {
		const { session, client } = await openSession('/tmp/perf-022-wait');
		client.emit({ type: 'agent_start' });
		client.emit({ type: 'turn_start' });
		const progress = (id: string, tokens: number) =>
			client.emit({
				type: 'subagent_progress',
				payload: {
					id,
					index: 0,
					status: 'started',
					progress: { id, status: 'running', tokens, recentTools: [{ tool: 'grep' }] }
				}
			} as never);
		progress('sub-1', 1);
		progress('sub-2', 1);
		client.emit({ type: 'tool_execution_start', toolCallId: 'w1', toolName: 'wait', args: {} });
		const card = session.entries.find((entry) => entry.kind === 'tool') as {
			waitContext: { subagents: { tokens?: number; recentTools?: unknown }[] };
		};
		const [first, second] = card.waitContext.subagents;
		progress('sub-1', 2);
		await flush();
		assert.equal(card.waitContext.subagents[0].tokens, 2);
		assert.equal(card.waitContext.subagents[0].recentTools, first.recentTools);
		assert.equal(card.waitContext.subagents[1], second);
		assert.equal(first.tokens, 1, 'la fotografia precedente non viene mutata');
		await session.close();
	});

	it('lo storico a piu pagine di una chat nascosta arriva completo e in ordine', async () => {
		const client = new FakeClient();
		const send = client.send.bind(client);
		client.send = async <T>(command: { type: string; cursor?: string }): Promise<T> => {
			if (command.type !== 'get_messages_page') return send<T>(command);
			const page = Number(command.cursor ?? 0);
			return {
				messages: [{ role: 'user', content: `messaggio ${page}`, timestamp: page + 1 }],
				nextCursor: page < 2 ? String(page + 1) : undefined,
				totalMessages: 3
			} as T;
		};
		const session = new AgentSession({ cwd: '/tmp/perf-022-history', client: client as unknown as OmpRpcClient });
		session.setOnScreen(false);
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		assert.deepEqual(
			session.entries.flatMap((entry) => (entry.kind === 'user' ? [entry.content] : [])),
			['messaggio 0', 'messaggio 1', 'messaggio 2']
		);
		await session.close();
	});
});
