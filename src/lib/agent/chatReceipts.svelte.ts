/**
 * Deposito reattivo delle bozze in attesa di conferma (R-MI-95).
 *
 * Sulla macchina di invio conserva testo e allegati 24 ore; sull'host la
 * ricevuta e' solo id, destinazione, ora ed esito. Quando il collegamento
 * torna, le bozze ancora incerte vengono interrogate da sole. Una risposta
 * mancante non diventa un rifiuto e non fa ripartire il messaggio.
 */
import { invoke as backendInvoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import {
	decideFromReceipt,
	isDraftExpired,
	normalizeLoadedDraft,
	type AdmissionReceipt,
	type ChatDraft,
	type ChatDraftStatus,
	type ChatReceiptOutcome,
	type ChatReceiptsService
} from './chatReceipts.ts';

export interface ReceiptCheckState {
	at: number;
	result: 'missing' | 'admitted' | 'rejected' | 'error';
}

/** Porta verso il disco locale e l'host; nei test si inietta un finto. */
export interface ChatReceiptBackend {
	saveDraft(draft: ChatDraft): Promise<void>;
	listDrafts(): Promise<ChatDraft[]>;
	deleteDraft(deliveryId: string): Promise<void>;
	lookup(machineId: string, deliveryId: string): Promise<AdmissionReceipt | null>;
}

const tauriBackend: ChatReceiptBackend = {
	saveDraft: (draft) => backendInvoke('chat_draft_save', { draft }),
	listDrafts: () => backendInvoke<ChatDraft[]>('chat_draft_list'),
	deleteDraft: (deliveryId) => backendInvoke('chat_draft_delete', { deliveryId }),
	lookup: (machineId, deliveryId) =>
		backendInvoke<AdmissionReceipt | null>('chat_receipt_lookup', { deliveryId }, { machine: machineId })
};

export class ChatReceiptStore implements ChatReceiptsService {
	drafts = $state<ChatDraft[]>([]);
	loaded = $state(false);
	checking = $state<Record<string, true>>({});
	lastCheck = $state<Record<string, ReceiptCheckState>>({});
	private loadPromise: Promise<void> | null = null;
	private checks = new Map<string, Promise<void>>();
	private listeners = new Map<string, Set<(outcome: ChatReceiptOutcome) => void>>();

	constructor(private readonly backend: ChatReceiptBackend = tauriBackend) {}

	async ensureLoaded(): Promise<void> {
		if (this.loaded) return;
		this.loadPromise ??= this.load();
		await this.loadPromise;
	}

	private async load(): Promise<void> {
		try {
			const raw = await this.backend.listDrafts();
			const now = Date.now();
			const normalized: ChatDraft[] = [];
			for (const item of raw ?? []) {
				const active = this.drafts.find((draft) => draft.deliveryId === item.deliveryId);
				// Un invio partito in questa finestra e ancora in volo non e'
				// un riavvio: resta `sending` finche' l'ack o l'errore non lo chiude.
				if (active?.status === 'sending') {
					normalized.push(active);
					continue;
				}
				const next = normalizeLoadedDraft(item, now);
				if (!next) continue;
				normalized.push(next);
				// Una `sending` di un processo precedente e' incerta: si salva
				// cosi' anche un riavvio successivo non la scambia per in volo.
				if (item.status !== next.status) {
					await this.backend.saveDraft(next).catch((error) => {
						studioLog.warn('receipts', `bozza ${next.deliveryId} non aggiornata: ${String(error)}`);
					});
				}
			}
			normalized.sort((left, right) => right.createdAt - left.createdAt);
			this.drafts = normalized;
		} catch (error) {
			studioLog.warn('receipts', `lettura bozze fallita: ${String(error)}`);
		} finally {
			this.loaded = true;
			this.loadPromise = null;
		}
	}

	async reload(): Promise<void> {
		this.loaded = false;
		await this.ensureLoaded();
	}

	private replace(deliveryId: string, update: (draft: ChatDraft) => ChatDraft): ChatDraft | null {
		const current = this.drafts.find((draft) => draft.deliveryId === deliveryId);
		if (!current) return null;
		const next = update(current);
		this.drafts = this.drafts.map((draft) => (draft.deliveryId === deliveryId ? next : draft));
		return next;
	}

	async saveDraft(draft: ChatDraft): Promise<void> {
		await this.backend.saveDraft(draft);
		const exists = this.drafts.some((candidate) => candidate.deliveryId === draft.deliveryId);
		this.drafts = exists
			? this.drafts.map((candidate) => (candidate.deliveryId === draft.deliveryId ? draft : candidate))
			: [draft, ...this.drafts];
	}

	async deleteDraft(deliveryId: string): Promise<void> {
		await this.backend.deleteDraft(deliveryId);
		this.drafts = this.drafts.filter((draft) => draft.deliveryId !== deliveryId);
	}

	async markUncertain(deliveryId: string, reason?: string): Promise<void> {
		const next = this.replace(deliveryId, (draft) => ({
			...draft,
			status: 'uncertain' as ChatDraftStatus,
			updatedAt: Date.now()
		}));
		if (!next) return;
		try {
			await this.backend.saveDraft(next);
		} catch (error) {
			studioLog.warn('receipts', `bozza ${deliveryId} resta incerta ma non salvata: ${String(error)}`);
			if (reason) studioLog.info('receipts', `esito incerto ${deliveryId}: ${reason}`);
		}
	}

	async markRecovered(deliveryId: string): Promise<void> {
		const now = Date.now();
		const next = this.replace(deliveryId, (draft) => ({
			...draft,
			recoveredAt: now,
			updatedAt: now
		}));
		if (!next) return;
		await this.backend.saveDraft(next);
	}

	async discard(deliveryId: string): Promise<void> {
		await this.deleteDraft(deliveryId);
		this.notify(deliveryId, 'discarded');
	}

	async lookup(machineId: string, deliveryId: string): Promise<AdmissionReceipt | null> {
		return this.backend.lookup(machineId, deliveryId);
	}

	subscribe(deliveryId: string, listener: (outcome: ChatReceiptOutcome) => void): () => void {
		let set = this.listeners.get(deliveryId);
		if (!set) {
			set = new Set();
			this.listeners.set(deliveryId, set);
		}
		set.add(listener);
		return () => {
			const current = this.listeners.get(deliveryId);
			if (!current) return;
			current.delete(listener);
			if (current.size === 0) this.listeners.delete(deliveryId);
		};
	}

	private notify(deliveryId: string, outcome: ChatReceiptOutcome): void {
		const set = this.listeners.get(deliveryId);
		if (!set) return;
		for (const listener of [...set]) {
			try {
				listener(outcome);
			} catch (error) {
				studioLog.warn('receipts', `ascoltatore ${deliveryId} fallito: ${String(error)}`);
			}
		}
	}

	/**
	 * Interroga l'host per una bozza. Solo una ricevuta `admitted` conferma;
	 * `rejected` e' un rifiuto esplicito; assenza o errore lasciano l'esito
	 * incerto senza cambiare il messaggio.
	 */
	check(deliveryId: string): Promise<void> {
		const existing = this.checks.get(deliveryId);
		if (existing) return existing;
		const draft = this.drafts.find((candidate) => candidate.deliveryId === deliveryId);
		if (!draft) return Promise.resolve();
		const task = (async () => {
			this.checking = { ...this.checking, [deliveryId]: true };
			try {
				const receipt = await this.lookup(draft.machineId, deliveryId);
				const decision = decideFromReceipt(draft, receipt);
				if (decision.remove) {
					await this.deleteDraft(deliveryId);
					this.lastCheck = { ...this.lastCheck, [deliveryId]: { at: Date.now(), result: 'admitted' } };
					this.notify(deliveryId, 'admitted');
					return;
				}
				if (decision.status === 'rejected') {
					const current = this.drafts.find((candidate) => candidate.deliveryId === deliveryId);
					if (current && current.status !== 'rejected') {
						const next: ChatDraft = { ...current, status: 'rejected', updatedAt: Date.now() };
						await this.backend.saveDraft(next);
						this.replace(deliveryId, () => next);
					}
					this.lastCheck = { ...this.lastCheck, [deliveryId]: { at: Date.now(), result: 'rejected' } };
					this.notify(deliveryId, 'rejected');
					return;
				}
				this.lastCheck = { ...this.lastCheck, [deliveryId]: { at: Date.now(), result: 'missing' } };
			} catch (error) {
				studioLog.warn('receipts', `verifica ${deliveryId} fallita: ${String(error)}`);
				this.lastCheck = { ...this.lastCheck, [deliveryId]: { at: Date.now(), result: 'error' } };
			} finally {
				const { [deliveryId]: _done, ...rest } = this.checking;
				this.checking = rest;
				this.checks.delete(deliveryId);
			}
		})();
		this.checks.set(deliveryId, task);
		return task;
	}

	/** Toglie dallo stato le bozze scadute (il disco le pota alla prossima lettura). */
	private pruneExpired(now = Date.now()): void {
		const expired = this.drafts.filter((draft) => isDraftExpired(draft, now));
		if (expired.length === 0) return;
		this.drafts = this.drafts.filter((draft) => !isDraftExpired(draft, now));
		for (const draft of expired) {
			void this.backend.deleteDraft(draft.deliveryId).catch(() => {});
		}
	}

	/**
	 * Al ritorno del collegamento (o all'avvio) interroga l'host per ogni bozza
	 * incerta la cui macchina e' in linea.
	 */
	async reconcile(): Promise<void> {
		await this.ensureLoaded();
		this.pruneExpired();
		const online = new Set(
			linkStore.status.peers.filter((peer) => peer.online && peer.compatible).map((peer) => peer.id)
		);
		const pending = this.drafts.filter(
			(draft) =>
				draft.status === 'uncertain' &&
				draft.machineId !== LOCAL_MACHINE &&
				online.has(draft.machineId) &&
				!this.checks.has(draft.deliveryId)
		);
		await Promise.allSettled(pending.map((draft) => this.check(draft.deliveryId)));
	}

	/** Bozze di una chat, dalla piu' recente. */
	forSession(sessionKey: string, machineId: string): ChatDraft[] {
		return this.drafts
			.filter((draft) => draft.sessionKey === sessionKey && draft.machineId === machineId)
			.sort((left, right) => right.createdAt - left.createdAt);
	}
}

export const chatReceiptStore = new ChatReceiptStore();
