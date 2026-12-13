import './setup.ts';
import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { CloseCode } from '../../src/protocol.ts';
import { RemoteConnectionManager } from '../src/connection.svelte.ts';

/**
 * Socket finto: il test decide quando aprire, consegnare un frame o chiudere,
 * cosi' i casi di handshake e riconnessione sono deterministici.
 */
const sockets: FakeSocket[] = [];

class FakeSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;

	readyState = FakeSocket.CONNECTING;
	sent: string[] = [];
	failSend = false;
	onopen: ((event: Event) => void) | null = null;
	onmessage: ((event: MessageEvent) => void) | null = null;
	onclose: ((event: CloseEvent) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;

	constructor(public readonly url: string) {
		sockets.push(this);
	}

	open(): void {
		this.readyState = FakeSocket.OPEN;
		this.onopen?.({} as Event);
	}

	message(frame: unknown): void {
		this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
	}

	serverClose(code: number): void {
		if (this.readyState === FakeSocket.CLOSED) return;
		this.readyState = FakeSocket.CLOSED;
		this.onclose?.({ code } as CloseEvent);
	}

	close(): void {
		this.serverClose(1000);
	}

	send(data: string): void {
		if (this.failSend) throw new Error('send failed');
		this.sent.push(data);
	}
}

const welcome = {
	type: 'welcome',
	protocol: { name: 'omp-studio-remote', version: 1 },
	relay: { version: 'test', protocol: { name: 'omp-studio-remote', min: 1, max: 1 } },
	heartbeatMs: 25_000,
	device: { id: 'device-1', name: 'PWA' },
	hosts: []
};

const savedFetch = globalThis.fetch;
const savedWebSocket = globalThis.WebSocket;
let manager: RemoteConnectionManager | null = null;

/** I campi privati che i test devono solo leggere o ripulire, senza riscriverli. */
interface ManagerInternals {
	closeSocket(): void;
	backoffTimer: number | null;
	pendingMap: Map<string, unknown>;
}

function internals(value: RemoteConnectionManager): ManagerInternals {
	return value as unknown as ManagerInternals;
}

function makeManager(options: { connectTimeoutMs?: number; welcomeTimeoutMs?: number } = {}) {
	manager = new RemoteConnectionManager({
		connectTimeoutMs: options.connectTimeoutMs ?? 1_000,
		welcomeTimeoutMs: options.welcomeTimeoutMs ?? 1_000
	});
	return manager;
}

function cleanup(): void {
	if (!manager) return;
	internals(manager).closeSocket();
	manager = null;
	sockets.length = 0;
}

beforeEach(() => {
	jest.useFakeTimers();
	sockets.length = 0;
	(globalThis as Record<string, unknown>).window = {
		setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
		clearTimeout: (handle: number) => clearTimeout(handle),
		addEventListener: () => {}
	};
	(globalThis as Record<string, unknown>).document = {
		visibilityState: 'visible',
		addEventListener: () => {}
	};
	(globalThis as Record<string, unknown>).location = {
		protocol: 'http:',
		host: 'relay.test',
		reload: () => {}
	};
	const items = new Map<string, string>();
	(globalThis as Record<string, unknown>).sessionStorage = {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => {
			items.set(key, value);
		},
		removeItem: (key: string) => {
			items.delete(key);
		}
	};
	globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
});

afterEach(() => {
	cleanup();
	jest.useRealTimers();
	globalThis.fetch = savedFetch;
	globalThis.WebSocket = savedWebSocket;
	Reflect.deleteProperty(globalThis, 'window');
	Reflect.deleteProperty(globalThis, 'document');
	Reflect.deleteProperty(globalThis, 'location');
	Reflect.deleteProperty(globalThis, 'sessionStorage');
});

describe('RemoteConnectionManager', () => {
	it('una risposta tardiva di checkSession non chiude il socket gia aperto', async () => {
		let respondSession: (() => void) | null = null;
		globalThis.fetch = (() =>
			new Promise<Response>((resolve) => {
				respondSession = () => {
					resolve(
						new Response(JSON.stringify({ device: { id: 'device-1', name: 'PWA' } }), {
							status: 200,
							headers: { 'content-type': 'application/json' }
						})
					);
				};
			})) as unknown as typeof fetch;

		const connection = makeManager();
		const check = connection.checkSession();
		expect(connection.status).toBe('checking');

		// online/visibility (o un riprova) aprono la connessione mentre la
		// verifica della sessione e' ancora in volo.
		connection.reconnectImmediate();
		expect(sockets).toHaveLength(1);
		const socket = sockets[0]!;
		socket.open();
		socket.message(welcome);
		expect(connection.status).toBe('connected');

		respondSession!();
		await check;

		// La risposta tardiva non ha aperto una seconda socket ne' toccato
		// quella sana.
		expect(sockets).toHaveLength(1);
		expect(socket.readyState).toBe(FakeSocket.OPEN);
		expect(connection.status).toBe('connected');
	});

	it('un socket fermo in CONNECTING non lascia la PWA in connecting per sempre', () => {
		const connection = makeManager({ connectTimeoutMs: 10, welcomeTimeoutMs: 1_000 });
		connection.reconnectImmediate();
		expect(connection.status).toBe('connecting');

		jest.advanceTimersByTime(30);

		expect(connection.status).toBe('disconnected');
		expect(connection.failedAttempts).toBe(1);
		expect(sockets[0]!.readyState).toBe(FakeSocket.CLOSED);
	});

	it('un socket aperto senza welcome viene abbandonato senza attendere il watchdog', () => {
		const connection = makeManager({ connectTimeoutMs: 1_000, welcomeTimeoutMs: 10 });
		connection.reconnectImmediate();
		sockets[0]!.open();

		jest.advanceTimersByTime(30);

		expect(connection.status).toBe('disconnected');
		expect(connection.failedAttempts).toBe(1);
		expect(sockets[0]!.readyState).toBe(FakeSocket.CLOSED);
	});

	it('sostituito da un altro socket non si ricollega subito e mostra lo stato offline', () => {
		const connection = makeManager();
		connection.reconnectImmediate();
		const socket = sockets[0]!;
		socket.open();
		socket.message(welcome);
		expect(connection.status).toBe('connected');

		socket.serverClose(CloseCode.replaced);

		expect(connection.status).toBe('disconnected');
		expect(connection.isOffline).toBe(true);
		expect(internals(connection).backoffTimer).not.toBeNull();

		// Il ritardo di sostituzione e' lungo: nel frattempo nessun ping-pong.
		jest.advanceTimersByTime(100);
		expect(sockets).toHaveLength(1);
	});

	it('un invio fallito toglie subito la richiesta pendente', async () => {
		const connection = makeManager();
		connection.reconnectImmediate();
		const socket = sockets[0]!;
		socket.open();
		socket.message(welcome);
		socket.failSend = true;

		await expect(
			connection.sendCommand('host-1', { kind: 'abort', projectId: 'p', laneId: 'main' })
		).rejects.toMatchObject({ code: 'host_offline' });

		expect(internals(connection).pendingMap.size).toBe(0);
		expect(connection.pendingCommands).toEqual({});
	});
});
