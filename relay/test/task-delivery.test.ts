import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOCOL, type HostSummary, type RemoteCommand } from '../src/protocol.ts';
import { startRelay, type RelayServer } from '../src/server.ts';

const ADMIN_TOKEN = 'd'.repeat(40);
const HOST_ID = '55555555-6666-4777-8888-999999999999';
const FEATURES_WITH_DELIVERY = ['task_edit', 'run_task', 'task_delivery'];

let tempDir: string;
let webDir: string;
let server: RelayServer;
let baseUrl: string;
let wsUrl: string;

interface WsHarness {
	ws: WebSocket;
	opened: Promise<void>;
	closed: Promise<{ code: number; reason: string }>;
	next: (predicate?: (msg: Record<string, unknown>) => boolean) => Promise<Record<string, unknown>>;
	send: (msg: Record<string, unknown>) => void;
	close: () => void;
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
		body: JSON.stringify({ name, adminToken: ADMIN_TOKEN })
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

async function connectHost(credential: string, features: string[] = FEATURES_WITH_DELIVERY): Promise<WsHarness> {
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

function createTaskCommand(
	prompt: string,
	notBefore?: number,
	commandId = '',
	hostId = HOST_ID
): Record<string, unknown> {
	const command: RemoteCommand = {
		kind: 'create_task',
		projectId: 'p1',
		prompt,
		schedule: notBefore === undefined ? null : { kind: 'at', notBefore }
	};
	return {
		type: 'command',
		commandId,
		hostId,
		command,
		deferIfOffline: true
	};
}

beforeAll(() => {
	tempDir = mkdtempSync(join(tmpdir(), 'relay-task-delivery-test-'));
	webDir = join(tempDir, 'web');
	mkdirSync(webDir, { recursive: true });
	writeFileSync(join(webDir, 'index.html'), '<!doctype html><html><body>PWA</body></html>');

	server = startRelay({
		port: 0,
		hostname: '127.0.0.1',
		adminToken: ADMIN_TOKEN,
		dataDir: tempDir,
		webDir,
		authTimeoutMs: 5_000,
		heartbeatMs: 25_000,
		// Attese corte ma non nulle: i test di T11-Q2/Q3 devono vedere la
		// riconsegna dopo un errore transitorio e dopo una scadenza in volo.
		commandTimeoutMs: 2_000,
		deferredRetryBaseMs: 100
	});

	baseUrl = `http://127.0.0.1:${server.port}`;
	wsUrl = `ws://127.0.0.1:${server.port}`;
});

afterAll(() => {
	server.stop(true);
	rmSync(tempDir, { recursive: true, force: true });
});

afterEach(() => {
	vi.useRealTimers();
});

describe('S11-Q1: consegna attestata dei lavori scaduti', () => {
	test('la macchina che dichiara task_delivery riceve la stessa identita e conferma dopo il salvataggio', async () => {
		const cookie = await pairDevice('PhoneQ1');
		const credential = await pairHost(cookie, HOST_ID, 'MacQ1');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_ID);

		const pastTime = Date.now() - 3 * 60 * 60_000;
		client.send(createTaskCommand('Lavoro di ieri', pastTime, 'delivery-1'));
		expect(
			await client.next((m) => m.type === 'command_result' && m.commandId === 'delivery-1')
		).toMatchObject({ ok: true, deferred: true });

		const host = await connectHost(credential);
		const forwarded = await host.next((m) => m.type === 'command');
		// L'identita' del telefono non cambia: e' la chiave del ritentativo.
		expect(forwarded.commandId).toBe('delivery-1');
		expect(forwarded.delivery).toMatchObject({ commandId: 'delivery-1' });
		// La programmazione resta quella scelta: la macchina la salva `missed`.
		expect(forwarded.command).toMatchObject({ schedule: { kind: 'at', notBefore: pastTime } });

		// La riga resta finche' non arriva l'esito, non solo fino alla scrittura.
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(1);

		host.send({
			type: 'command_result',
			commandId: 'delivery-1',
			ok: true,
			data: { taskId: 'task-q1' }
		});
		const delivered = await client.next(
			(m) => m.type === 'command_result' && m.commandId === 'delivery-1' && m.ok === true
		);
		expect(delivered.data).toEqual({ taskId: 'task-q1' });
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(0);

		client.close();
		host.close();
	});

	test('disconnessione dopo il salvataggio e prima della conferma: ritenta con lo stesso id', async () => {
		const cookie = await pairDevice('PhoneQ1b');
		const credential = await pairHost(cookie, HOST_ID, 'MacQ1b');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_ID);

		client.send(createTaskCommand('Salvato ma senza conferma', undefined, 'delivery-2'));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'delivery-2');

		const host = await connectHost(credential);
		const first = await host.next((m) => m.type === 'command');
		expect(first.commandId).toBe('delivery-2');

		// La macchina cade senza rispondere: la riga resta e il telefono non
		// riceve un errore per un lavoro che verra' consegnato ancora.
		host.close();
		await client.next(
			(m) => m.type === 'host_status' && (m.host as HostSummary).id === HOST_ID && (m.host as HostSummary).online === false
		);
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(1);

		const retry = await connectHost(credential);
		const again = await retry.next((m) => m.type === 'command');
		expect(again.commandId).toBe('delivery-2');
		expect(again.delivery).toMatchObject({ commandId: 'delivery-2' });

		// Il salvataggio c'era gia': la macchina risponde come tentativo riusato.
		retry.send({
			type: 'command_result',
			commandId: 'delivery-2',
			ok: true,
			data: { taskId: 'task-q1b', delivery: { commandId: 'delivery-2', duplicate: true } }
		});
		// Il primo esito per delivery-2 e' quello del tentativo riuscito: se il
		// relay avesse risposto `host_offline` alla caduta, arriverebbe quello.
		const result = await client.next(
			(m) => m.type === 'command_result' && m.commandId === 'delivery-2'
		);
		expect(result).toMatchObject({ ok: true });
		expect(result.data).toMatchObject({ taskId: 'task-q1b', delivery: { duplicate: true } });
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(0);

		client.close();
		retry.close();
	});

	test('annullare durante la consegna non cancella la riga necessaria al ritentativo', async () => {
		const cookie = await pairDevice('PhoneQ1c');
		const credential = await pairHost(cookie, HOST_ID, 'MacQ1c');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_ID);

		client.send(createTaskCommand('In consegna', undefined, 'delivery-3'));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'delivery-3');

		const host = await connectHost(credential);
		const forwarded = await host.next((m) => m.type === 'command');
		expect(forwarded.commandId).toBe('delivery-3');

		client.send({ type: 'cancel_deferred', hostId: HOST_ID, commandId: 'delivery-3', cancelId: 'c-1' });
		const cancelled = await client.next(
			(m) => m.type === 'command_result' && m.commandId === 'delivery-3' && m.cancelId === 'c-1'
		);
		expect(cancelled).toMatchObject({ ok: false, error: { code: 'not_found' } });
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(1);

		host.send({ type: 'command_result', commandId: 'delivery-3', ok: true, data: { taskId: 't3' } });
		await client.next((m) => m.type === 'command_result' && m.commandId === 'delivery-3' && m.ok === true);
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(0);

		client.close();
		host.close();
	});

	test('due lavori rinviati restano in ordine e usano la stessa identita del telefono', async () => {
		const cookie = await pairDevice('PhoneQ1d');
		const credential = await pairHost(cookie, HOST_ID, 'MacQ1d');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_ID);

		for (const id of ['order-1', 'order-2']) {
			client.send(createTaskCommand(id, undefined, id));
			await client.next((m) => m.type === 'command_result' && m.commandId === id);
		}
		expect((await deferredFor(cookie, HOST_ID)).map((entry) => entry.commandId)).toEqual([
			'order-1',
			'order-2'
		]);

		const host = await connectHost(credential);
		const first = await host.next((m) => m.type === 'command');
		const second = await host.next((m) => m.type === 'command');
		expect([first.commandId, second.commandId]).toEqual(['order-1', 'order-2']);

		host.send({ type: 'command_result', commandId: 'order-1', ok: true, data: { taskId: 'o1' } });
		const firstResult = await client.next(
			(m) => m.type === 'command_result' && m.commandId === 'order-1' && m.ok === true
		);
		expect(firstResult.commandId).toBe('order-1');
		host.send({ type: 'command_result', commandId: 'order-2', ok: true, data: { taskId: 'o2' } });
		await client.next((m) => m.type === 'command_result' && m.commandId === 'order-2' && m.ok === true);
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(0);

		client.close();
		host.close();
	});

	test('una macchina senza task_delivery mantiene la consegna al massimo una volta', async () => {
		const cookie = await pairDevice('PhoneQ1e');
		const credential = await pairHost(cookie, HOST_ID, 'MacQ1e');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential, ['task_edit', 'run_task']);
		await closeHostAndWaitOffline(firstHost, client, HOST_ID);

		client.send(createTaskCommand('Build precedente', undefined, 'legacy-1'));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'legacy-1');

		const host = await connectHost(credential, ['task_edit', 'run_task']);
		const forwarded = await host.next((m) => m.type === 'command');
		// Senza la funzione il frame resta quello vecchio e la riga sparisce
		// appena scritta, prima della risposta (RV-R7).
		expect(forwarded.commandId).not.toBe('legacy-1');
		expect(forwarded.delivery).toBeUndefined();
		expect(await deferredFor(cookie, HOST_ID)).toHaveLength(0);

		client.close();
		host.close();
	});
	test('la consegna avviene anche con la PWA chiusa e non si ripete dopo la conferma', async () => {
		const cookie = await pairDevice('PhoneQ1f');
		const credential = await pairHost(cookie, HOST_ID, 'MacQ1f');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_ID);

		client.send(createTaskCommand('PWA chiusa', undefined, 'delivery-4'));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'delivery-4');
		// Il telefono chiude la PWA: il lavoro deve arrivare lo stesso.
		client.close();

		const host = await connectHost(credential);
		const forwarded = await host.next((m) => m.type === 'command');
		expect(forwarded.commandId).toBe('delivery-4');
		host.send({ type: 'command_result', commandId: 'delivery-4', ok: true, data: { taskId: 'q1f' } });

		// Una seconda connessione non riceve di nuovo lo stesso lavoro.
		host.close();
		const again = await connectHost(credential);
		const observer = await connectClient(cookie);
		observer.send({ type: 'command', commandId: 'after-idle', hostId: HOST_ID, command: { kind: 'run_task', projectId: 'p1', taskId: 't1' } });
		const nextOnHost = await again.next((m) => m.type === 'command');
		expect(nextOnHost.command).toMatchObject({ kind: 'run_task' });

		observer.close();
		again.close();
	});

	test('revoca del telefono durante la consegna: la riga sparisce e la macchina non trattiene il lavoro', async () => {
		const cookie = await pairDevice('PhoneQ1g');
		const keeperCookie = await pairDevice('PhoneQ1g-keeper');
		const credential = await pairHost(cookie, HOST_ID, 'MacQ1g');
		const client = await connectClient(cookie);
		const keeper = await connectClient(keeperCookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_ID);

		client.send(createTaskCommand('Revocato in consegna', undefined, 'delivery-5'));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'delivery-5');

		const host = await connectHost(credential);
		const forwarded = await host.next((m) => m.type === 'command');
		expect(forwarded.commandId).toBe('delivery-5');

		const devicesRes = await fetch(`${baseUrl}/v1/devices`, { headers: { Cookie: keeperCookie } });
		const { devices } = (await devicesRes.json()) as {
			devices: Array<{ id: string; name: string }>;
		};
		const phone = devices.find((device) => device.name === 'PhoneQ1g');
		expect(phone).toBeDefined();
		const revoke = await fetch(`${baseUrl}/v1/devices/${phone!.id}`, {
			method: 'DELETE',
			headers: { Cookie: keeperCookie, Origin: baseUrl }
		});
		expect(revoke.status).toBe(200);
		expect(await deferredFor(keeperCookie, HOST_ID)).toHaveLength(0);

		// L'esito in arrivo dopo la revoca non riapre nulla e non manda il
		// lavoro a un telefono che non c'e' piu'.
		host.send({ type: 'command_result', commandId: 'delivery-5', ok: true, data: { taskId: 'q1g' } });
		expect(await deferredFor(keeperCookie, HOST_ID)).toHaveLength(0);

		host.close();
		keeper.close();
	});
});

describe('T11-Q2/Q3: esiti transitori, scadenze e pulizia per socket', () => {
	const HOST_Q2 = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';

	test('un errore transitorio non cancella la riga e la riconsegna', async () => {
		const cookie = await pairDevice('PhoneQ2transient');
		const credential = await pairHost(cookie, HOST_Q2, 'MacQ2transient');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_Q2);

		client.send(createTaskCommand('Progetto non caricato', undefined, 'transient-1', HOST_Q2));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'transient-1');
		const host = await connectHost(credential);
		const first = await host.next((m) => m.type === 'command');
		expect(first.commandId).toBe('transient-1');

		// Errore transitorio: il progetto non e' ancora caricato all'avvio.
		host.send({
			type: 'command_result',
			commandId: 'transient-1',
			ok: false,
			error: { code: 'not_found', message: 'Project not loaded yet' }
		});
		// La riga resta nell'outbox e viene riconsegnata con la stessa identita'.
		const again = await host.next((m) => m.type === 'command' && m.commandId === 'transient-1');
		expect(again.delivery).toMatchObject({ commandId: 'transient-1' });
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(1);

		host.send({ type: 'command_result', commandId: 'transient-1', ok: true, data: { taskId: 'q2-t' } });
		const result = await client.next((m) => m.type === 'command_result' && m.commandId === 'transient-1' && m.ok !== undefined);
		expect(result).toMatchObject({ ok: true });
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(0);

		client.close();
		host.close();
	});

	test('un rifiuto definitivo toglie la riga e avvisa il telefono', async () => {
		const cookie = await pairDevice('PhoneQ2definitive');
		const credential = await pairHost(cookie, HOST_Q2, 'MacQ2definitive');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_Q2);

		client.send(createTaskCommand('Rifiutato', undefined, 'definitive-1', HOST_Q2));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'definitive-1');
		const host = await connectHost(credential);
		const forwarded = await host.next(
			(m) => m.type === 'command' && m.commandId === 'definitive-1'
		);
		expect(forwarded).toBeTruthy();

		host.send({
			type: 'command_result',
			commandId: 'definitive-1',
			ok: false,
			error: { code: 'rejected', message: 'Prompt rifiutato' }
		});
		const result = await client.next(
			(m) => m.type === 'command_result' && m.commandId === 'definitive-1' && m.ok === false
		);
		expect(result.error).toMatchObject({ code: 'rejected' });
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(0);

		client.close();
		host.close();
	});

	test('senza codice classificabile vale il comportamento di prima: riga tolta', async () => {
		const cookie = await pairDevice('PhoneQ2uncoded');
		const credential = await pairHost(cookie, HOST_Q2, 'MacQ2uncoded');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_Q2);

		client.send(createTaskCommand('Senza codice', undefined, 'uncoded-1', HOST_Q2));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'uncoded-1');
		const host = await connectHost(credential);
		expect((await host.next((m) => m.type === 'command' && m.commandId === 'uncoded-1')).commandId).toBe('uncoded-1');

		host.send({ type: 'command_result', commandId: 'uncoded-1', ok: false });
		await client.next((m) => m.type === 'command_result' && m.commandId === 'uncoded-1' && m.ok === false);
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(0);

		client.close();
		host.close();
	});

	test('la consegna in volo scade, libera la chiave e si riconsegna', async () => {
		const cookie = await pairDevice('PhoneQ3timeout');
		const credential = await pairHost(cookie, HOST_Q2, 'MacQ3timeout');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_Q2);

		client.send(createTaskCommand('Nessuna risposta', undefined, 'timeout-1', HOST_Q2));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'timeout-1');
		const host = await connectHost(credential);
		expect((await host.next((m) => m.type === 'command' && m.commandId === 'timeout-1')).commandId).toBe('timeout-1');

		// La macchina non risponde: scaduta l'attesa il lavoro torna in coda.
		const again = await host.next((m) => m.type === 'command' && m.commandId === 'timeout-1');
		expect(again.delivery).toMatchObject({ commandId: 'timeout-1' });
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(1);

		host.send({ type: 'command_result', commandId: 'timeout-1', ok: true, data: { taskId: 'q3-t' } });
		await client.next((m) => m.type === 'command_result' && m.commandId === 'timeout-1' && m.ok === true);
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(0);

		client.close();
		host.close();
	});

	test('un socket host sostituito non lascia la consegna ferma', async () => {
		const cookie = await pairDevice('PhoneQ3replaced');
		const credential = await pairHost(cookie, HOST_Q2, 'MacQ3replaced');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_Q2);

		client.send(createTaskCommand('Socket sostituito', undefined, 'replaced-1', HOST_Q2));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'replaced-1');
		const oldHost = await connectHost(credential);
		expect((await oldHost.next((m) => m.type === 'command' && m.commandId === 'replaced-1')).commandId).toBe('replaced-1');

		// Il vecchio socket resta aperto (half-open): la nuova connessione
		// deve ricevere lo stesso lavoro invece di saltarlo come «in volo».
		const newHost = await connectHost(credential);
		const again = await newHost.next((m) => m.type === 'command' && m.commandId === 'replaced-1');
		expect(again.delivery).toMatchObject({ commandId: 'replaced-1' });
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(1);

		newHost.send({ type: 'command_result', commandId: 'replaced-1', ok: true, data: { taskId: 'q3-r' } });
		await client.next((m) => m.type === 'command_result' && m.commandId === 'replaced-1' && m.ok === true);
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(0);

		client.close();
		oldHost.close();
		newHost.close();
	});

	test('chiusura della PWA durante la consegna e host caduto: si ritenta al ritorno', async () => {
		const cookie = await pairDevice('PhoneQ3closed');
		const credential = await pairHost(cookie, HOST_Q2, 'MacQ3closed');
		const client = await connectClient(cookie);
		const firstHost = await connectHost(credential);
		await closeHostAndWaitOffline(firstHost, client, HOST_Q2);

		client.send(createTaskCommand('PWA chiusa e host caduto', undefined, 'closed-1', HOST_Q2));
		await client.next((m) => m.type === 'command_result' && m.commandId === 'closed-1');
		const host = await connectHost(credential);
		expect((await host.next((m) => m.type === 'command' && m.commandId === 'closed-1')).commandId).toBe('closed-1');

		// La PWA si chiude, poi la macchina cade senza rispondere.
		client.close();
		host.close();
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(1);

		const back = await connectHost(credential);
		const again = await back.next((m) => m.type === 'command' && m.commandId === 'closed-1');
		expect(again.delivery).toMatchObject({ commandId: 'closed-1' });
		back.send({ type: 'command_result', commandId: 'closed-1', ok: true, data: { taskId: 'q3-c' } });
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(0);
		back.close();
	});
});
