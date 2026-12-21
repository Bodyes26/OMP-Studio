/**
 * R-MI-95 — contratto del client RPC per gli invii duraturi.
 *
 * L'identificativo dell'invio viaggia come `id` della richiesta `prompt`:
 * due testi uguali restano due invii distinti, e l'host puo' correlare la
 * ricevuta. Un errore di trasporto dopo la spedizione resta incerto; un
 * rifiuto di instradamento dimostra che il messaggio non e' partito.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Channel } from '@tauri-apps/api/core';
import { OmpRpcClient } from '../src/lib/agent/client.ts';
import { updateLinkedMachines } from '../src/lib/backend/ipc.ts';

let callbacks = new Map<number, (raw: unknown) => void>();
let nextCallbackId = 1;
let sentLines: Array<Record<string, unknown>> = [];
let remoteReject: string | null = null;

function installTauriInternals(): () => void {
	callbacks = new Map();
	nextCallbackId = 1;
	sentLines = [];
	remoteReject = null;
	const previousWindow = typeof window === 'undefined' ? undefined : window;
	const internals = {
		transformCallback(callback: (raw: unknown) => void): number {
			const id = nextCallbackId++;
			callbacks.set(id, callback);
			return id;
		},
		unregisterCallback(id: number) {
			callbacks.delete(id);
		},
		invoke(cmd: string, args: Record<string, unknown>): Promise<unknown> {
			if (cmd === 'rpc_open' || cmd === 'link_open_rpc') return Promise.resolve(7);
			if (cmd === 'rpc_send') {
				sentLines.push(JSON.parse(String(args.line)) as Record<string, unknown>);
				return Promise.resolve(undefined);
			}
			if (cmd === 'link_invoke') {
				const command = String(args.command);
				const inner = (args.args ?? {}) as Record<string, unknown>;
				if (command === 'rpc_send') {
					sentLines.push(JSON.parse(String(inner.line)) as Record<string, unknown>);
					if (remoteReject) return Promise.reject(remoteReject);
				}
				return Promise.resolve(undefined);
			}
			return Promise.resolve(undefined);
		}
	};
	const globals = globalThis as { window?: unknown; __TAURI_INTERNALS__?: unknown };
	Object.assign(globals, { window: globals, __TAURI_INTERNALS__: internals });
	return () => {
		delete globals.__TAURI_INTERNALS__;
		if (previousWindow === undefined) delete globals.window;
		else globals.window = previousWindow;
	};
}

function emit(index: number, channelId: number, line: string): void {
	const callback = callbacks.get(channelId);
	assert.ok(callback, `callback ${channelId} assente`);
	callback({ index, message: line });
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('R-MI-95 — client RPC: identificativo esplicito ed esito incerto', () => {
	let restore: () => void;

	beforeEach(() => {
		restore = installTauriInternals();
	});
	afterEach(() => {
		restore();
		updateLinkedMachines([]);
	});

	it('usa il deliveryId come id della richiesta e due testi uguali restano distinti', async () => {
		const client = new OmpRpcClient();
		await client.open('/work/prova');
		const channelId = callbacks.keys().next().value as number;

		const first = client.send({ type: 'prompt', message: 'uguale' }, { requestId: 'delivery-a' });
		await flush();
		assert.equal(sentLines[0]?.id, 'delivery-a');
		assert.equal(sentLines[0]?.message, 'uguale');
		emit(0, channelId, JSON.stringify({ type: 'response', id: 'delivery-a', command: 'prompt', success: true, data: { agentInvoked: true } }));
		assert.deepEqual(await first, { agentInvoked: true });

		const second = client.send({ type: 'prompt', message: 'uguale' }, { requestId: 'delivery-b' });
		await flush();
		assert.equal(sentLines[1]?.id, 'delivery-b');
		emit(1, channelId, JSON.stringify({ type: 'response', id: 'delivery-b', command: 'prompt', success: true, data: { agentInvoked: true } }));
		await second;
		assert.notEqual(sentLines[0]?.id, sentLines[1]?.id);
	});

	it('distingue il guasto di trasporto incerto dal rifiuto certo di instradamento', async () => {
		updateLinkedMachines([{ id: 'mac', online: true, compatible: true }]);
		const client = new OmpRpcClient('mac');
		await client.open('/work/prova');

		remoteReject = 'timeout_unknown_outcome';
		const unknown = await client.send({ type: 'prompt', message: 'forse partito' }, { requestId: 'delivery-1' }).then(
			() => null,
			(error: { code?: string; deliveryUnknown?: boolean }) => error
		);
		assert.ok(unknown);
		assert.equal(unknown.code, 'transport');
		assert.equal(unknown.deliveryUnknown, true);

		remoteReject = 'machine_unreachable';
		const refused = await client.send({ type: 'prompt', message: 'non partito' }, { requestId: 'delivery-2' }).then(
			() => null,
			(error: { code?: string; deliveryUnknown?: boolean }) => error
		);
		assert.ok(refused);
		assert.equal(refused.deliveryUnknown, false);
		assert.equal(sentLines.at(-1)?.id, 'delivery-2');
	});
});
