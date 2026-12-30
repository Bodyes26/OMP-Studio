/**
 * S70 / R-MI-95 — Ricevute d'ammissione della chat e recupero della bozza.
 *
 * Casi: interruzione certa prima della spedizione; conferma salvata sul Mac ma
 * risposta persa (una sola presa in carico anche dopo un riavvio); interruzione
 * fra ammissione e registrazione (esito incerto, nessuna ripetizione); due
 * testi uguali con identificativi distinti; scadenza a 24 ore; scarto;
 * ricevute dei task con lo stesso deliveryId restano separate.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { ChatDraft, AdmissionReceipt, ChatReceiptsService, ChatReceiptOutcome } from '../src/lib/agent/chatReceipts.ts';
import {
	CHAT_RECEIPT_RETENTION_MS,
	createDeliveryId,
	decideFromReceipt,
	isDraftExpired,
	normalizeLoadedDraft
} from '../src/lib/agent/chatReceipts.ts';

// Il loader delle rune va registrato prima di caricare i moduli .svelte.ts:
// un import statico verrebbe valutato prima della registrazione.
register('./session-svelte-loader.mjs', import.meta.url);
const { ChatReceiptStore } = await import('../src/lib/agent/chatReceipts.svelte.ts');
const { linkStore } = await import('../src/lib/backend/link.svelte.ts');

if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
	Object.assign(globalThis, { window: globalThis });
}
if (!('dispatchEvent' in globalThis)) {
	Object.assign(globalThis, { dispatchEvent: () => true });
}
if (!('addEventListener' in globalThis)) {
	Object.assign(globalThis, { addEventListener: () => {}, removeEventListener: () => {} });
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function draft(id: string, over: Partial<ChatDraft> = {}): ChatDraft {
	const now = Date.now();
	return {
		deliveryId: id,
		machineId: 'mac',
		projectId: 'p1',
		sessionKey: 'p1::main',
		laneId: 'main',
		sessionId: 'S1',
		cwd: '/work/proj',
		message: 'stesso testo',
		images: [{ data: 'aGVsbG8=', mimeType: 'image/png' }],
		createdAt: now,
		updatedAt: now,
		status: 'sending',
		recoveredAt: null,
		...over
	};
}

class MemoryBackend {
	drafts = new Map<string, ChatDraft>();
	receipts = new Map<string, AdmissionReceipt>();
	lookups: string[] = [];

	async saveDraft(next: ChatDraft): Promise<void> {
		this.drafts.set(next.deliveryId, structuredClone(next));
	}
	async listDrafts(): Promise<ChatDraft[]> {
		return [...this.drafts.values()].map((item) => structuredClone(item));
	}
	async deleteDraft(deliveryId: string): Promise<void> {
		this.drafts.delete(deliveryId);
	}
	async lookup(machineId: string, deliveryId: string): Promise<AdmissionReceipt | null> {
		this.lookups.push(`${machineId}:${deliveryId}`);
		const receipt = this.receipts.get(deliveryId);
		return receipt ? structuredClone(receipt) : null;
	}
}

function receiptFor(deliveryId: string, outcome: 'admitted' | 'rejected'): AdmissionReceipt {
	return {
		deliveryId,
		destination: { projectId: 'p1', laneId: 'main', sessionId: 'S1', cwd: '/work/proj' },
		at: Date.now(),
		outcome
	};
}

describe('R-MI-95 — decisioni pure e scadenza', () => {
	it('una bozza sending riletta dopo un riavvio diventa incerta, mai rifiutata', () => {
		const loaded = normalizeLoadedDraft(draft('d-1', { status: 'sending' }));
		assert.equal(loaded?.status, 'uncertain');
		assert.equal(loaded?.message, 'stesso testo');
		assert.equal(loaded?.images.length, 1);
	});

	it('la scadenza e a 24 ore dalla creazione', () => {
		const created = 1_000_000;
		const base = draft('d-2', { createdAt: created, updatedAt: created });
		assert.equal(isDraftExpired(base, created + CHAT_RECEIPT_RETENTION_MS - 1), false);
		assert.equal(isDraftExpired(base, created + CHAT_RECEIPT_RETENTION_MS), false);
		assert.equal(isDraftExpired(base, created + CHAT_RECEIPT_RETENTION_MS + 1), true);
		assert.equal(normalizeLoadedDraft(base, created + CHAT_RECEIPT_RETENTION_MS + 1), null);
	});

	it('ricevuta mancante o di un altro invio non deduce un rifiuto', () => {
		const missing = decideFromReceipt(draft('d-1'), null);
		assert.deepEqual(missing, { remove: false, status: 'uncertain', outcome: null });
		const foreign = decideFromReceipt(draft('d-1'), receiptFor('d-altro', 'admitted'));
		assert.deepEqual(foreign, { remove: false, status: 'uncertain', outcome: null });
	});

	it('ammissione conferma e rimuove, rifiuto esplicito resta recuperabile', () => {
		assert.deepEqual(decideFromReceipt(draft('d-1'), receiptFor('d-1', 'admitted')), {
			remove: true,
			outcome: 'admitted'
		});
		assert.deepEqual(decideFromReceipt(draft('d-1'), receiptFor('d-1', 'rejected')), {
			remove: false,
			status: 'rejected',
			outcome: 'rejected'
		});
	});

	it('due testi uguali usano due identificativi distinti', () => {
		const first = createDeliveryId();
		const second = createDeliveryId();
		assert.notEqual(first, second);
		assert.ok(first.length > 0 && second.length > 0);
	});
});

describe('R-MI-95 — deposito bozze e recupero dopo il riavvio', () => {
	it('risposta persa: resta incerta, si interroga l host e non si cancella finche manca la ricevuta', async () => {
		const backend = new MemoryBackend();
		// Bozza rimasta su disco da un processo precedente, ancora `sending`:
		// al riavvio diventa incerta.
		await backend.saveDraft(draft('d-incerta'));
		const store = new ChatReceiptStore(backend);
		await store.ensureLoaded();
		assert.equal(store.drafts[0]?.status, 'uncertain');
		const outcomes: ChatReceiptOutcome[] = [];
		store.subscribe('d-incerta', (outcome) => outcomes.push(outcome));

		await store.check('d-incerta');
		assert.deepEqual(backend.lookups, ['mac:d-incerta']);
		assert.equal(store.drafts[0]?.status, 'uncertain', 'senza ricevuta l esito resta da verificare');
		assert.equal(store.lastCheck['d-incerta']?.result, 'missing');
		assert.deepEqual(outcomes, []);
		assert.ok(backend.drafts.has('d-incerta'), 'la bozza non si cancella senza ricevuta');
	});

	it('conferma salvata sull host ma risposta persa: dopo il riavvio una sola presa in carico', async () => {
		const backend = new MemoryBackend();
		const first = new ChatReceiptStore(backend);
		await first.saveDraft(draft('d-confermata'));
		await first.ensureLoaded();
		await first.markUncertain('d-confermata', 'risposta persa');
		// L'host aveva gia' registrato l'ammissione: la risposta non e' arrivata qui.
		backend.receipts.set('d-confermata', receiptFor('d-confermata', 'admitted'));
		backend.lookups = [];

		// Simula il riavvio: nuovo deposito, stesso disco e stessa ricevuta host.
		const restarted = new ChatReceiptStore(backend);
		await restarted.ensureLoaded();
		assert.equal(restarted.drafts.length, 1);
		const outcomes: ChatReceiptOutcome[] = [];
		restarted.subscribe('d-confermata', (outcome) => outcomes.push(outcome));
		await restarted.check('d-confermata');

		assert.deepEqual(backend.lookups, ['mac:d-confermata'], 'una sola interrogazione, nessun reinvio');
		assert.deepEqual(outcomes, ['admitted']);
		assert.equal(restarted.drafts.length, 0);
		assert.equal(backend.drafts.has('d-confermata'), false, 'la bozza si cancella alla conferma');
		await restarted.check('d-confermata');
		assert.equal(backend.lookups.length, 1, 'una ricevuta già confermata non si richiede due volte');
	});

	it('una ricevuta rifiutata esplicitamente lascia la bozza recuperabile', async () => {
		const backend = new MemoryBackend();
		const store = new ChatReceiptStore(backend);
		await store.saveDraft(draft('d-rifiutata'));
		await store.ensureLoaded();
		backend.receipts.set('d-rifiutata', receiptFor('d-rifiutata', 'rejected'));
		const outcomes: ChatReceiptOutcome[] = [];
		store.subscribe('d-rifiutata', (outcome) => outcomes.push(outcome));
		await store.check('d-rifiutata');
		assert.equal(store.drafts[0]?.status, 'rejected');
		assert.deepEqual(outcomes, ['rejected']);
		assert.ok(backend.drafts.has('d-rifiutata'), 'un rifiuto non cancella la bozza: si recupera o si scarta');
	});

	it('scarta elimina la bozza e la scadenza la toglie dal disco', async () => {
		const backend = new MemoryBackend();
		const store = new ChatReceiptStore(backend);
		await store.saveDraft(draft('d-scarto'));
		await store.ensureLoaded();
		const outcomes: ChatReceiptOutcome[] = [];
		store.subscribe('d-scarto', (outcome) => outcomes.push(outcome));
		await store.discard('d-scarto');
		assert.deepEqual(outcomes, ['discarded']);
		assert.equal(store.drafts.length, 0);
		assert.equal(backend.drafts.has('d-scarto'), false);

		const expired = draft('d-scaduta', {
			createdAt: Date.now() - CHAT_RECEIPT_RETENTION_MS - 1,
			updatedAt: Date.now() - CHAT_RECEIPT_RETENTION_MS - 1
		});
		const restarted = new ChatReceiptStore(backend);
		backend.drafts.set(expired.deliveryId, expired);
		await restarted.ensureLoaded();
		assert.equal(restarted.drafts.length, 0, 'la bozza scaduta non torna a schermo');
	});

	it('al ritorno del collegamento la bozza incerta viene verificata da sola', async () => {
		const backend = new MemoryBackend();
		const store = new ChatReceiptStore(backend);
		await store.saveDraft(draft('d-rientro', { status: 'uncertain' }));
		await store.saveDraft(draft('ancora-in-invio'));
		await store.ensureLoaded();
		backend.receipts.set('d-rientro', receiptFor('d-rientro', 'admitted'));
		const previousPeers = linkStore.status.peers;
		try {
			linkStore.status.peers = [{ id: 'mac', online: true, compatible: true } as typeof previousPeers[number]];
			await store.reconcile();
		} finally {
			linkStore.status.peers = previousPeers;
		}
		assert.deepEqual(backend.lookups, ['mac:d-rientro']);
		assert.equal(backend.drafts.has('d-rientro'), false);
	});

	it('due testi uguali con id distinti restano due bozze separate', async () => {
		const backend = new MemoryBackend();
		const store = new ChatReceiptStore(backend);
		await store.saveDraft(draft('d-a'));
		await store.saveDraft(draft('d-b'));
		await store.ensureLoaded();
		assert.equal(store.drafts.length, 2);
		await store.deleteDraft('d-a');
		assert.deepEqual(store.drafts.map((item) => item.deliveryId), ['d-b']);
	});
});

/* ------------------------------------------------------ sessione vera */

class FakeReceipts implements ChatReceiptsService {
	drafts = new Map<string, ChatDraft>();
	saved: string[] = [];
	deleted: string[] = [];
	recovered: string[] = [];
	private listeners = new Map<string, Set<(outcome: ChatReceiptOutcome) => void>>();

	async saveDraft(next: ChatDraft): Promise<void> {
		this.saved.push(next.deliveryId);
		this.drafts.set(next.deliveryId, structuredClone(next));
	}
	async deleteDraft(deliveryId: string): Promise<void> {
		this.deleted.push(deliveryId);
		this.drafts.delete(deliveryId);
	}
	async markUncertain(deliveryId: string): Promise<void> {
		const current = this.drafts.get(deliveryId);
		if (!current) return;
		this.drafts.set(deliveryId, { ...current, status: 'uncertain' });
	}
	async markRecovered(deliveryId: string): Promise<void> {
		this.recovered.push(deliveryId);
	}
	async lookup(): Promise<AdmissionReceipt | null> {
		return null;
	}
	subscribe(deliveryId: string, listener: (outcome: ChatReceiptOutcome) => void): () => void {
		let set = this.listeners.get(deliveryId);
		if (!set) {
			set = new Set();
			this.listeners.set(deliveryId, set);
		}
		set.add(listener);
		return () => set?.delete(listener);
	}
	emit(deliveryId: string, outcome: ChatReceiptOutcome): void {
		for (const listener of this.listeners.get(deliveryId) ?? []) listener(outcome);
	}
}

class SessionClient {
	handler: ((event: unknown) => void) | null = null;
	epoch = 1;
	id = 7;
	isOpen = true;
	behavior: 'uncertain' | 'not_sent' | 'success' = 'uncertain';
	prompts: Array<{ text: string; requestId?: string }> = [];

	onEvent(handler: (event: unknown) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}
	emit(event: unknown): void {
		this.handler?.(event);
	}
	async send<T>(command: { type: string; message?: string }, options?: { requestId?: string }): Promise<T> {
		if (command.type === 'get_messages_page') return { messages: [] } as T;
		if (command.type === 'get_state') return { sessionId: 'S', isStreaming: false } as T;
		if (command.type === 'get_subagents') return { subagents: [] } as T;
		if (command.type === 'prompt') {
			this.prompts.push({ text: command.message ?? '', requestId: options?.requestId });
			if (this.behavior === 'success') return { agentInvoked: true } as T;
			const error = new Error(this.behavior === 'uncertain' ? 'No response to "prompt" within 60s' : 'macchina non raggiungibile');
			Object.assign(error, {
				code: 'transport',
				deliveryUnknown: this.behavior === 'uncertain'
			});
			throw error;
		}
		return {} as T;
	}
	async respondUi() {}
	async abortAndRestoreQueue() { return null; }
	async open() { this.isOpen = true; }
	async abort() {}
	async forceKill() {}
	async close() {}
	markExited() {}
}

// Stessa ragione dello shim sopra: la sessione vera va importata dopo il loader.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');

async function until(predicate: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (predicate()) return;
		await flush();
	}
	assert.ok(predicate(), label);
}

async function readySession(behavior: SessionClient['behavior']) {
	const client = new SessionClient();
	client.behavior = behavior;
	const receipts = new FakeReceipts();
	const session = new AgentSession({
		machineId: 'mac',
		projectKey: 'p-prova',
		cwd: '/work/prova',
		client: client as never,
		receipts
	});
	session.setPreflightDeps({
		searchSource: async () => ({ literal: '', matches: [], omitted: 0 }),
		getGitStatus: async () => ({ statuses: {} }),
		timeoutMs: 1
	} as never);
	client.emit({ type: 'ready' });
	await until(() => session.isAttached, 'la sessione finta deve essere pronta');
	return { session, client, receipts };
}

describe('R-MI-95 — invio in chat dalla postazione remota', () => {
	it('risposta persa: bolla ed esito incerto, bozza conservata, nessun reinvio', async () => {
		const { session, client, receipts } = await readySession('uncertain');
		let restored = 0;
		session.registerQueueRestoreHandler(() => {
			restored++;
		});
		const result = await session.prompt('testo da non ripetere', [], 'steer');
		await flush();
		assert.equal(result, 'failed');
		assert.equal(client.prompts.length, 1, 'il messaggio parte una volta sola');
		const deliveryId = client.prompts[0]?.requestId;
		assert.ok(deliveryId, 'l invio porta il proprio identificativo sul filo');
		assert.equal(receipts.saved[0], deliveryId);
		assert.equal(receipts.drafts.get(deliveryId)?.status, 'uncertain');
		assert.equal(receipts.drafts.get(deliveryId)?.message, 'testo da non ripetere');
		assert.equal(restored, 0, 'non si rimette la bozza nel composer da soli');
		const bubble = session.entries.find((entry) => entry.kind === 'user');
		assert.equal(bubble?.kind, 'user');
		if (!bubble || bubble.kind !== 'user') assert.fail('bolla utente assente');
		assert.equal(bubble.deliveryState, 'uncertain');
		assert.equal(bubble.deliveryId, deliveryId);
		await flush();
		assert.equal(client.prompts.length, 1, 'nessun nuovo tentativo automatico');

		receipts.emit(deliveryId, 'admitted');
		assert.equal(bubble.deliveryState, 'confirmed');
		await session.close();
	});

	it('interruzione certa prima della spedizione: non inviato, bolla tolta e bozza rimessa nel composer', async () => {
		const { session, client, receipts } = await readySession('not_sent');
		let restored = 0;
		session.registerQueueRestoreHandler(() => {
			restored++;
		});
		const result = await session.prompt('non parte', [], 'steer', { gate: async () => true });
		await flush();
		assert.equal(result, 'failed');
		assert.equal(client.prompts.length, 1);
		assert.equal(restored, 1, 'il messaggio torna nel composer');
		assert.equal(
			session.entries.some((entry) => entry.kind === 'user' && entry.deliveryId !== undefined),
			false,
			'nessuna bolla incerta per un invio mai partito'
		);
		assert.equal(receipts.drafts.size, 0, 'la bozza certamente non inviata viene eliminata');
		await session.close();
	});

	it('due testi uguali inviati a mano hanno due identificativi distinti e vengono confermati', async () => {
		const { session, client } = await readySession('success');
		assert.equal(await session.prompt('uguale', [], 'steer'), 'sent');
		assert.equal(await session.prompt('uguale', [], 'steer'), 'sent');
		assert.equal(client.prompts.length, 2);
		assert.notEqual(client.prompts[0]?.requestId, client.prompts[1]?.requestId);
		assert.ok(client.prompts.every((item) => Boolean(item.requestId)));
		await session.close();
	});

	it('anche il prompt accodato all avvio usa la bozza e non rimette in coda il task se l esito e incerto', async () => {
		const client = new SessionClient();
		client.behavior = 'uncertain';
		const receipts = new FakeReceipts();
		const session = new AgentSession({
			machineId: 'mac',
			projectKey: 'p-avvio',
			cwd: '/work/avvio',
			client: client as never,
			receipts
		});
		session.setPreflightDeps({
			searchSource: async () => ({ literal: '', matches: [], omitted: 0 }),
			getGitStatus: async () => ({ statuses: {} }),
			timeoutMs: 1
		} as never);
		let dropped = 0;
		session.onStartupPromptsDropped = () => {
			dropped++;
		};
		assert.equal(await session.prompt('avvio incerto', [], 'steer'), 'deferred');
		client.emit({ type: 'ready' });
		await until(() => client.prompts.length === 1, 'il prompt accodato deve partire con il proprio id');
		await flush();
		const deliveryId = client.prompts[0]?.requestId;
		assert.ok(deliveryId);
		assert.equal(receipts.drafts.get(deliveryId)?.status, 'uncertain');
		assert.equal(dropped, 0, 'esito incerto: il task non si rimette in coda come perso');
		const bubble = session.entries.find((entry) => entry.kind === 'user');
		if (!bubble || bubble.kind !== 'user') assert.fail('bolla utente assente');
		assert.equal(bubble.deliveryState, 'uncertain');
		await session.close();
	});

	it('la bozza recuperabile conserva allegati e testo e si scarta senza inviare', async () => {
		const { session, receipts } = await readySession('uncertain');
		const images = [{ type: 'image' as const, data: 'aGVsbG8=', mimeType: 'image/png' }];
		await session.prompt('con foto', images, 'steer');
		await flush();
		const saved = [...receipts.drafts.values()][0];
		assert.ok(saved);
		assert.equal(saved.images.length, 1);
		const restored: string[] = [];
		session.registerQueueRestoreHandler((entries) => {
			for (const entry of entries) {
				restored.push(entry.text);
				assert.equal(entry.images?.length, 1);
			}
		});
		await session.recoverChatDraft(saved);
		assert.deepEqual(restored, ['con foto']);
		assert.deepEqual(receipts.recovered, [saved.deliveryId]);
		await session.discardChatDraft(saved);
		assert.ok(receipts.deleted.includes(saved.deliveryId));
		await session.close();
	});
});
