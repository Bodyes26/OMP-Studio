// Relay di prova condiviso: un server vero su una porta libera, piu' i passi di
// abbinamento e connessione che le prove dei lavori rinviati ripetono.
import { expect } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOCOL, type HostSummary } from '../src/protocol.ts';
import { startRelay } from '../src/server.ts';

export interface WsHarness {
	ws: WebSocket;
	opened: Promise<void>;
	closed: Promise<{ code: number; reason: string }>;
	next: (predicate?: (msg: Record<string, unknown>) => boolean) => Promise<Record<string, unknown>>;
	send: (msg: Record<string, unknown>) => void;
	close: () => void;
}

type RelayOptions = Partial<Omit<Parameters<typeof startRelay>[0], 'port' | 'hostname' | 'adminToken' | 'dataDir' | 'webDir'>>;

export function startTestRelay(name: string, options: RelayOptions = {}) {
	const adminToken = 'd'.repeat(40);
	const tempDir = mkdtempSync(join(tmpdir(), `relay-${name}-test-`));
	const webDir = join(tempDir, 'web');
	mkdirSync(webDir, { recursive: true });
	writeFileSync(join(webDir, 'index.html'), '<!doctype html><html><body>PWA</body></html>');

	const server = startRelay({
		port: 0,
		hostname: '127.0.0.1',
		adminToken,
		dataDir: tempDir,
		webDir,
		authTimeoutMs: 5_000,
		heartbeatMs: 25_000,
		...options
	});
	const baseUrl = `http://127.0.0.1:${server.port}`;
	const wsUrl = `ws://127.0.0.1:${server.port}`;

	function stop(): void {
		server.stop(true);
		rmSync(tempDir, { recursive: true, force: true });
	}

	function connectWs(path: string, headers: Record<string, string> = {}): WsHarness {
		const ws = new WebSocket(`${wsUrl}${path}`, { headers });
		const inbox: Record<string, unknown>[] = [];
		let listeners: Array<() => void> = [];

		ws.onmessage = (event) => {
			try {
				inbox.push(JSON.parse(String(event.data)) as Record<string, unknown>);
			} catch {
				// Frame non JSON: ignorato come fa la PWA.
			}
			const pending = listeners;
			listeners = [];
			for (const cb of pending) cb();
		};

		const { promise: opened, resolve: resolveOpened } = Promise.withResolvers<void>();
		ws.onopen = () => resolveOpened();

		const { promise: closed, resolve: resolveClosed } = Promise.withResolvers<{ code: number; reason: string }>();
		ws.onclose = (event) => resolveClosed({ code: event.code, reason: event.reason });

		const next = (predicate?: (msg: Record<string, unknown>) => boolean) => {
			const { promise, resolve } = Promise.withResolvers<Record<string, unknown>>();
			const check = () => {
				const idx = inbox.findIndex((m) => (predicate ? predicate(m) : true));
				if (idx !== -1) {
					resolve(inbox.splice(idx, 1)[0]!);
					return;
				}
				listeners.push(check);
			};
			check();
			return promise;
		};

		return {
			ws,
			opened,
			closed,
			next,
			send: (msg) => ws.send(JSON.stringify(msg)),
			close: () => ws.close()
		};
	}

	async function pairDevice(name: string): Promise<string> {
		const res = await fetch(`${baseUrl}/v1/pair/device`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name, adminToken })
		});
		expect(res.status).toBe(200);
		return res.headers.get('set-cookie')!.split(';')[0]!;
	}

	async function pairHost(cookie: string, hostId: string, name: string): Promise<string> {
		const codeRes = await fetch(`${baseUrl}/v1/codes`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: baseUrl, Cookie: cookie },
			body: JSON.stringify({ kind: 'host' })
		});
		expect(codeRes.status).toBe(200);
		const { code } = (await codeRes.json()) as { code: string };
		const res = await fetch(`${baseUrl}/v1/pair/host`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ code, hostId, name, platform: 'macos', appVersion: '1.0.0' })
		});
		expect(res.status).toBe(200);
		return ((await res.json()) as { credential: string }).credential;
	}

	async function connectClient(cookie: string): Promise<WsHarness> {
		const client = connectWs('/v1/client', { Cookie: cookie, Origin: baseUrl });
		await client.opened;
		client.send({ type: 'hello', protocol: PROTOCOL });
		await client.next((m) => m.type === 'welcome');
		return client;
	}

	async function connectHost(credential: string, features: string[]): Promise<WsHarness> {
		const host = connectWs('/v1/host', { Authorization: `Bearer ${credential}` });
		await host.opened;
		host.send({
			type: 'hello',
			protocol: PROTOCOL,
			features,
			host: { name: 'Mac', platform: 'macos', appVersion: '1.0.0' }
		});
		await host.next((m) => m.type === 'welcome');
		return host;
	}

	/** Chiude l'host e aspetta che il relay lo dichiari spento, invece di dormire. */
	async function closeHostAndWaitOffline(host: WsHarness, client: WsHarness, hostId: string): Promise<void> {
		host.close();
		await client.next(
			(m) =>
				m.type === 'host_status' &&
				(m.host as HostSummary).id === hostId &&
				(m.host as HostSummary).online === false
		);
	}

	async function deferredFor(cookie: string, hostId: string) {
		const res = await fetch(`${baseUrl}/v1/hosts`, { headers: { Cookie: cookie } });
		const { hosts } = (await res.json()) as { hosts: HostSummary[] };
		return hosts.find((h) => h.id === hostId)?.deferred ?? [];
	}

	return { baseUrl, stop, pairDevice, pairHost, connectClient, connectHost, closeHostAndWaitOffline, deferredFor };
}
