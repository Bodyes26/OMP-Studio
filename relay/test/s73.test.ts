import { describe, expect, it } from 'bun:test';
import type { Server } from 'bun';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleRequest } from '../src/api.ts';
import { hashSecret } from '../src/auth.ts';
import type { RelayConfig } from '../src/config.ts';
import { chooseNotificationTarget } from '../src/notificationTarget.ts';
import { PreviewStore } from '../src/previews.ts';
import {
	API,
	HANDOFF_TTL_MS,
	PROTOCOL,
	SESSION_COOKIE,
	type HostState,
	type PushNotificationPayload,
	type RemoteProject
} from '../src/protocol.ts';
import { renderPushText } from '../src/pushText.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { startRelay, type RelayServer } from '../src/server.ts';
import { SocketHub, type RelayWsData } from '../src/sockets.ts';
import { RelayStore } from '../src/store.ts';
import { HostSnapshotTriggerDetector } from '../src/triggers.ts';

const dummyServer = {
	requestIP: () => ({ address: '127.0.0.1' }),
	upgrade: () => false
} as unknown as Server<RelayWsData>;

function configFor(dataDir: string): RelayConfig {
	return {
		port: 0,
		hostname: '127.0.0.1',
		adminToken: 'a'.repeat(40),
		authTimeoutMs: 5000,
		heartbeatMs: 25_000,
		maxDiagSessions: 4,
		dataDir,
		webDir: dataDir,
		version: '1.0.0',
		irohRelay: null
	};
}

function makeAttention(requestId: string, title = 'Domanda riservata') {
	return {
		requestId,
		laneId: 'main',
		laneTitle: 'Principale',
		method: 'confirm' as const,
		title,
		message: null,
		options: [],
		placeholder: null,
		prefill: null,
		questions: [],
		deadline: null,
		quotaBlocked: null,
		recentMessages: []
	};
}

function makeState(requestIds: string[], idleSeconds: number | null = 0): HostState {
	const projects: RemoteProject[] = [
		{
			id: 'p1',
			name: 'Progetto',
			hue: 200,
			active: true,
			lanes: [
				{
					id: 'main',
					title: 'Principale',
					kind: 'main',
					agent: {
						state: 'attention',
						surface: 'gui',
						provider: null,
						modelId: null,
						modelLabel: null,
						activity: null,
						headsUp: null
					}
				}
			],
			attention: requestIds.map((id) => makeAttention(id)),
			tasks: [],
			autoDispatch: false,
			canRunTask: true,
			runBlockReason: null
		}
	];
	return { projects, quota: null, activity: { idleSeconds } };
}

describe('R-REM-37: QR monouso apre il messaggio esatto', () => {
	it('crea un QR host-autenticato, non lo consuma senza sessione, lo consuma una volta e rifiuta scaduto/revocato', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'relay-s73-handoff-'));
		const store = new RelayStore(dir);
		const socketHub = new SocketHub(configFor(dir), store);
		const previews = new PreviewStore();
		const rateLimiter = new RateLimiter();
		const config = configFor(dir);
		try {
			const now = Date.now();
			store.upsertHost('host-1', 'Mac', 'macos', '1.0.0', hashSecret('cred-1'), now);
			const token = 'phonetoken0123456789abcdef0123456789';
			const phone = store.createDevice('Phone', hashSecret(token), now, 'host-1');
			const cookie = `${SESSION_COOKIE}=${token}`;

			// Senza credenziale host non si crea nulla.
			const unauth = await handleRequest(
				new Request(`http://127.0.0.1:8787${API.hostHandoff}`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ projectId: 'p1', laneId: 'main', messageId: 'm1' })
				}),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			expect(unauth.status).toBe(401);

			const created = await handleRequest(
				new Request(`http://127.0.0.1:8787${API.hostHandoff}`, {
					method: 'POST',
					headers: {
						Authorization: 'Bearer cred-1',
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({ projectId: 'p1', laneId: 'main', messageId: 'msg-42' })
				}),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			expect(created.status).toBe(200);
			const body = (await created.json()) as { token: string; url: string; expiresAt: number };
			expect(body.url).toBe(`http://127.0.0.1:8787/h/${body.token}`);
			expect(body.expiresAt - now).toBeGreaterThan(0);
			expect(body.expiresAt - now).toBeLessThanOrEqual(HANDOFF_TTL_MS + 1000);

			const path = `/h/${body.token}`;
			// Telefono non abbinato: nessun accesso, il token non viene consumato.
			const noCookie = await handleRequest(new Request(`http://127.0.0.1:8787${path}`), dummyServer, config, store, rateLimiter, socketHub, previews);
			expect(noCookie.status).toBe(302);
			expect(noCookie.headers.get('location')).toBe('/?handoff=unavailable');

			const opened = await handleRequest(
				new Request(`http://127.0.0.1:8787${path}`, { headers: { Cookie: cookie } }),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			expect(opened.status).toBe(302);
			const location = opened.headers.get('location') ?? '';
			const target = new URL(location, 'http://127.0.0.1:8787');
			expect(target.pathname).toBe('/');
			expect(target.searchParams.get('host')).toBe('host-1');
			expect(target.searchParams.get('project')).toBe('p1');
			expect(target.searchParams.get('lane')).toBe('main');
			expect(target.searchParams.get('message')).toBe('msg-42');

			// Seconda scansione: già consumato, nessun accesso.
			const second = await handleRequest(
				new Request(`http://127.0.0.1:8787${path}`, { headers: { Cookie: cookie } }),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			expect(second.headers.get('location')).toBe('/?handoff=expired');

			// Telefono revocato: non consuma il token.
			const created2 = await handleRequest(
				new Request(`http://127.0.0.1:8787${API.hostHandoff}`, {
					method: 'POST',
					headers: { Authorization: 'Bearer cred-1', 'Content-Type': 'application/json' },
					body: JSON.stringify({ projectId: 'p1', laneId: 'main', messageId: 'msg-43' })
				}),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			const body2 = (await created2.json()) as { token: string };
			store.invalidateDevice(phone.id);
			const revoked = await handleRequest(
				new Request(`http://127.0.0.1:8787/h/${body2.token}`, { headers: { Cookie: cookie } }),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			expect(revoked.headers.get('location')).toBe('/?handoff=unavailable');

			// Codice scaduto: rifiutato anche con sessione valida.
			const token2 = 'phonetoken2222222222222222222222222222';
			store.createDevice('Phone2', hashSecret(token2), now, 'host-1');
			const expired = 'expiredtoken0123456789abcdef012345';
			store.createHandoffCode(hashSecret(expired), 'host-1', 'p1', 'main', 'm', now - 1, now);
			const expiredRes = await handleRequest(
				new Request(`http://127.0.0.1:8787/h/${expired}`, {
					headers: { Cookie: `${SESSION_COOKIE}=${token2}` }
				}),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			expect(expiredRes.headers.get('location')).toBe('/?handoff=expired');
		} finally {
			socketHub.stop();
			store.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('elenca solo i telefoni dell’host per il permesso di cattura', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'relay-s73-devices-'));
		const store = new RelayStore(dir);
		const socketHub = new SocketHub(configFor(dir), store);
		const previews = new PreviewStore();
		const rateLimiter = new RateLimiter();
		const config = configFor(dir);
		try {
			const now = Date.now();
			store.upsertHost('host-1', 'Mac', 'macos', '1.0.0', hashSecret('cred-1'), now);
			store.upsertHost('host-2', 'PC', 'windows', '1.0.0', hashSecret('cred-2'), now);
			store.createDevice('Phone A', hashSecret('a'), now, 'host-1');
			store.createDevice('Phone B', hashSecret('b'), now, 'host-2');
			const res = await handleRequest(
				new Request(`http://127.0.0.1:8787${API.hostDeviceList}`, {
					headers: { Authorization: 'Bearer cred-1' }
				}),
				dummyServer,
				config,
				store,
				rateLimiter,
				socketHub,
				previews
			);
			expect(res.status).toBe(200);
			const body = (await res.json()) as { devices: Array<{ name: string }> };
			expect(body.devices.map((device) => device.name)).toEqual(['Phone A']);
		} finally {
			socketHub.stop();
			store.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('R-REM-38: avviso generico, destinatario preferito e ritiro', () => {
	it('sul blocco schermo solo «Studio richiede una risposta» in entrambe le lingue', () => {
		const text = {
			kind: 'attention' as const,
			hostName: 'MacBook',
			projectName: 'Progetto segreto',
			question: 'Domanda riservata'
		};
		expect(renderPushText(text, 'it')).toEqual({
			title: 'Studio',
			body: 'richiede una risposta'
		});
		expect(renderPushText(text, 'en')).toEqual({
			title: 'Studio',
			body: 'requests a reply'
		});
	});

	it('preferisce il telefono più usato, dopo dieci minuti di inattività del computer, e nel dubbio consegna', () => {
		const now = 10_000_000;
		const payload: PushNotificationPayload = { title: 'Studio', body: 'richiede una risposta', data: { type: 'attention' } };
		const devices = [
			{ id: 'old', lastActiveAt: now - 60_000, lastSeenAt: now - 60_000 },
			{ id: 'new', lastActiveAt: now - 5_000, lastSeenAt: now - 5_000 }
		];
		const base = {
			payload,
			state: null,
			pushDeviceIds: new Set(['old', 'new']),
			visibleDeviceIds: new Set<string>(),
			devices,
			now
		};
		expect(chooseNotificationTarget({ ...base, state: makeState([], 30) })).toEqual({
			targetDeviceId: 'new',
			skip: false
		});
		// Computer attivo Settecento secondi fa, telefono usato dopo: vince il telefono.
		expect(chooseNotificationTarget({ ...base, state: makeState([], 700) })).toEqual({
			targetDeviceId: 'new',
			skip: false
		});
		// Computer usato più di recente del telefono: niente push, avvisa il desktop.
		const olderPhones = devices.map((device) => ({ ...device, lastActiveAt: now - 900_000, lastSeenAt: now - 900_000 }));
		expect(chooseNotificationTarget({ ...base, devices: olderPhones, state: makeState([], 30) })).toEqual({
			targetDeviceId: null,
			skip: true
		});
		// Oltre dieci minuti di inattività del computer: preferisci il telefono raggiungibile.
		const deskIdle = makeState([], 601);
		expect(chooseNotificationTarget({ ...base, devices: olderPhones, state: deskIdle })).toEqual({
			targetDeviceId: 'new',
			skip: false
		});
		// Attività del computer ignota: consegna comunque.
		const unknown = { projects: [], quota: null } as HostState;
		expect(chooseNotificationTarget({ ...base, devices: olderPhones, state: unknown })).toEqual({
			targetDeviceId: 'new',
			skip: false
		});
		// Telefono visibile nell'app: non serve la push.
		expect(chooseNotificationTarget({ ...base, visibleDeviceIds: new Set(['new', 'old']) })).toEqual({
			targetDeviceId: null,
			skip: true
		});
		// Ritiro: a tutti i dispositivi con sottoscrizione, anche se visibili.
		const dismiss: PushNotificationPayload = {
			title: 'Studio',
			body: '',
			tag: 'att-r1',
			data: { type: 'dismiss', dismissTag: 'att-r1' }
		};
		expect(chooseNotificationTarget({ ...base, payload: dismiss, visibleDeviceIds: new Set(['new']) })).toEqual({
			targetDeviceId: null,
			skip: false
		});
	});

	it('emette il testo generico e ritira l’avviso quando la richiesta è risolta altrove', () => {
		const dir = mkdtempSync(join(tmpdir(), 'relay-s73-trigger-'));
		const store = new RelayStore(dir);
		try {
			const hostId = 'host-trigger';
			const fired: Array<{ payload: PushNotificationPayload; hostId: string }> = [];
			const detector = new HostSnapshotTriggerDetector(store, {
				debounceMs: 10,
				onNotification(payload, context) {
					fired.push({ payload, hostId: context.hostId });
				}
			});
			const idle = makeState([], 0);
			detector.processSnapshot(hostId, 'Mac', idle);
			detector.processSnapshot(hostId, 'Mac', makeState(['req-1']));
			expect(fired.length).toBe(1);
			expect(fired[0]!.payload.title).toBe('Studio');
			expect(fired[0]!.payload.body).toBe('requests a reply');
			expect(JSON.stringify(fired[0]!.payload)).not.toContain('Domanda riservata');
			expect(fired[0]!.payload.data).toMatchObject({
				hostId,
				projectId: 'p1',
				laneId: 'main',
				requestId: 'req-1',
				type: 'attention'
			});
			// La stessa richiesta non si ripete.
			detector.processSnapshot(hostId, 'Mac', makeState(['req-1']));
			expect(fired.length).toBe(1);
			// Risolta sul Mac: arriva il ritiro della notifica.
			detector.processSnapshot(hostId, 'Mac', makeState([]));
			expect(fired.length).toBe(2);
			expect(fired[1]!.payload.data).toMatchObject({
				type: 'dismiss',
				dismissTag: 'att-req-1'
			});
			detector.destroy();
		} finally {
			store.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('R-REM-39: cattura autorizzata dal telefono', () => {
	it('inoltra capture_studio_window solo a host con phone_capture e restituisce l’immagine nel risultato', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'relay-s73-capture-'));
		const webDir = join(dir, 'web');
		mkdirSync(webDir, { recursive: true });
		writeFileSync(join(webDir, 'index.html'), '<!doctype html>');
		let server: RelayServer | null = null;
		try {
			server = startRelay({
				port: 0,
				hostname: '127.0.0.1',
				adminToken: 'a'.repeat(40),
				dataDir: dir,
				webDir,
				authTimeoutMs: 5_000,
				heartbeatMs: 25_000
			});
			const base = `http://127.0.0.1:${server.port}`;
			const wsBase = `ws://127.0.0.1:${server.port}`;
			const open = (path: string, headers: Record<string, string> = {}) => {
				const ws = new WebSocket(`${wsBase}${path}`, { headers });
				const inbox: Record<string, unknown>[] = [];
				let waiters: Array<() => void> = [];
				ws.onmessage = (event) => {
					inbox.push(JSON.parse(String(event.data)) as Record<string, unknown>);
					const pending = waiters;
					waiters = [];
					for (const wake of pending) wake();
				};
				const opened = Promise.withResolvers<void>();
				ws.onopen = () => opened.resolve();
				const next = (predicate: (msg: Record<string, unknown>) => boolean) => {
					const { promise, resolve } = Promise.withResolvers<Record<string, unknown>>();
					const check = () => {
						const idx = inbox.findIndex(predicate);
						if (idx >= 0) resolve(inbox.splice(idx, 1)[0]!);
						else waiters.push(check);
					};
					check();
					return promise;
				};
				return { ws, opened: opened.promise, next, send: (msg: Record<string, unknown>) => ws.send(JSON.stringify(msg)) };
			};

			// Telefono amministratore per creare il codice host.
			const adminRes = await fetch(`${base}/v1/pair/device`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: 'Admin', adminToken: 'a'.repeat(40) })
			});
			const adminCookie = adminRes.headers.get('set-cookie')!.split(';')[0]!;
			const codeRes = await fetch(`${base}/v1/codes`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Origin: base, Cookie: adminCookie },
				body: JSON.stringify({ kind: 'host' })
			});
			const { code } = (await codeRes.json()) as { code: string };
			const hostId = '11111111-2222-4333-8444-555555555555';
			const hostPair = await fetch(`${base}/v1/pair/host`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ code, hostId, name: 'Mac', platform: 'macos', appVersion: '1.0.0' })
			});
			const { credential } = (await hostPair.json()) as { credential: string };

			const phoneRes = await fetch(`${base}/v1/pair/device`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: 'Phone', code })
			});
			// Il codice host è già consumato: il telefono si abbina con un codice
			// generato dall'host autenticato.
			expect(phoneRes.status).toBe(401);
			const hostCodeRes = await fetch(`${base}/v1/host/codes`, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${credential}`,
					'Content-Type': 'application/json',
					Origin: base
				},
				body: JSON.stringify({ kind: 'device' })
			});
			expect(hostCodeRes.status).toBe(200);
			const hostCode = ((await hostCodeRes.json()) as { code: string }).code;
			const phonePair = await fetch(`${base}/v1/pair/device`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Origin: base },
				body: JSON.stringify({ name: 'Phone', code: hostCode })
			});
			expect(phonePair.status).toBe(200);
			const phoneCookie = phonePair.headers.get('set-cookie')!.split(';')[0]!;

			const host = open('/v1/host', { Authorization: `Bearer ${credential}` });
			await host.opened;
			host.send({
				type: 'hello',
				protocol: PROTOCOL,
				features: ['phone_capture'],
				host: { name: 'Mac', platform: 'macos', appVersion: '1.0.0' }
			});
			await host.next((msg) => msg.type === 'welcome');
			const phone = open('/v1/client', { Cookie: phoneCookie, Origin: base });
			await phone.opened;
			phone.send({ type: 'hello', protocol: PROTOCOL });
			await phone.next((msg) => msg.type === 'welcome');

			phone.send({
				type: 'command',
				commandId: 'cap-1',
				hostId,
				command: { kind: 'capture_studio_window' }
			});
			const forwarded = await host.next((msg) => msg.type === 'command');
			const command = forwarded.command as { kind: string };
			expect(command.kind).toBe('capture_studio_window');
			const resultData = { mimeType: 'image/jpeg', data: '/9j/AAA', capturedAt: Date.now() };
			host.send({
				type: 'command_result',
				commandId: forwarded.commandId,
				ok: true,
				data: resultData
			});
			const result = await phone.next((msg) => msg.type === 'command_result' && msg.commandId === 'cap-1');
			expect(result.ok).toBe(true);
			expect(result.data).toEqual(resultData);
		} finally {
			server?.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
