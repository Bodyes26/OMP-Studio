import { afterAll, describe, expect, test } from 'bun:test';
import type { HostSummary, RemoteCommand } from '../src/protocol.ts';
import { startTestRelay, type WsHarness } from './relay-harness.ts';

const HOST_ID = '55555555-6666-4777-8888-999999999999';
const FEATURES_WITH_DELIVERY = ['task_edit', 'run_task', 'task_delivery'];

const relay = startTestRelay('task-delivery', {
	// Attese corte ma non nulle: i test di T11-Q2/Q3 devono vedere la
	// riconsegna dopo un errore transitorio e dopo una scadenza in volo.
	commandTimeoutMs: 2_000,
	deferredRetryBaseMs: 100
});
const { baseUrl, pairDevice, pairHost, connectClient, closeHostAndWaitOffline, deferredFor } = relay;

afterAll(relay.stop);

function connectHost(credential: string, features = FEATURES_WITH_DELIVERY): Promise<WsHarness> {
	return relay.connectHost(credential, features);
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

		// La PWA si chiude, poi la macchina cade senza rispondere. Un altro
		// telefono dice quando il relay ha visto la caduta e l'esito.
		const observer = await connectClient(await pairDevice('PhoneQ3closed-observer'));
		client.close();
		await client.closed;
		await closeHostAndWaitOffline(host, observer, HOST_Q2);
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(1);

		const back = await connectHost(credential);
		const again = await back.next((m) => m.type === 'command' && m.commandId === 'closed-1');
		expect(again.delivery).toMatchObject({ commandId: 'closed-1' });
		back.send({ type: 'command_result', commandId: 'closed-1', ok: true, data: { taskId: 'q3-c' } });
		await observer.next(
			(m) =>
				m.type === 'host_status' &&
				(m.host as HostSummary).id === HOST_Q2 &&
				(m.host as HostSummary).online &&
				((m.host as HostSummary).deferred?.length ?? 0) === 0
		);
		expect(await deferredFor(cookie, HOST_Q2)).toHaveLength(0);
		observer.close();
		back.close();
	});
});
