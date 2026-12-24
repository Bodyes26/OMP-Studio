import type { AskQuestion, PromptAnswer } from './askAnswers.ts';
import { normalizePromptAnswer } from './askAnswers.ts';
import type { AskFormRequest, AskFormDraft } from './askForm.ts';
import { copyAskFormDraft, isAskFormDraft } from './askForm.ts';
import {
	broadcastToWindows,
	listenFromWindows,
	windowBridgeAvailable,
	PROMPT_BUS_EVENTS,
	windowLabel
} from '#lib/stores/windowBridge.ts';

export type PromptMethod = 'select' | 'confirm' | 'input' | 'editor' | 'ask' | 'form';

/**
 * `expired`: richiesta persistita da un'esecuzione precedente. Il processo omp
 * che l'aveva aperta non esiste piu', quindi nessuno puo' riceverne la risposta.
 */
export type PromptStatus = 'pending' | 'resolved' | 'cancelled' | 'expired';

export interface PromptOptionDetail {
	description?: string;
}

export interface PromptTargetFilter {
	projectId?: string;
	laneId?: string | null;
	sessionId?: string | null;
}

export interface PromptRequestPayload {
	requestId: string;
	projectId: string;
	laneId?: string | null;
	sessionId?: string | null;
	toolCallId?: string | null;
	/** Processo omp che ha aperto la richiesta (id RPC): solo lui puo' riceverne la risposta. */
	owner?: string | null;
	kind?: string;
	method?: PromptMethod;
	title: string;
	message?: string;
	options?: string[];
	optionDetails?: PromptOptionDetail[];
	placeholder?: string;
	prefill?: string;
	deadline?: number;
	questions?: AskQuestion[] | unknown[];
	questionIndex?: number;
	totalQuestions?: number;
	createdAt?: number;
	form?: AskFormRequest;
	formDraft?: AskFormDraft;
	responder?: (answer: PromptAnswer) => Promise<boolean>;
}

export interface PromptRequest {
	readonly requestId: string;
	readonly projectId: string;
	readonly laneId?: string | null;
	readonly sessionId?: string | null;
	readonly toolCallId?: string | null;
	readonly owner?: string | null;
	readonly kind: string;
	readonly method: PromptMethod;
	readonly title: string;
	readonly message?: string;
	readonly options: string[];
	readonly optionDetails: PromptOptionDetail[];
	readonly placeholder?: string;
	readonly prefill?: string;
	readonly deadline?: number;
	readonly questions?: AskQuestion[] | unknown[];
	readonly questionIndex?: number;
	readonly totalQuestions?: number;
	readonly createdAt: number;
	/** La richiesta chiusa non porta piu' il modulo: si azzera in `closeRequest`. */
	form?: AskFormRequest;
	formDraft?: AskFormDraft;
	status: PromptStatus;
	resolvedAt?: number;
	answer?: PromptAnswer;
	responder?: (answer: PromptAnswer) => Promise<boolean>;
}

export type SerializedPromptRequest = Omit<PromptRequest, 'responder'>;

export interface PromptBusStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export interface PromptBusOptions {
	storageKey?: string;
	storage?: PromptBusStorage;
	broadcast?: <T>(event: string, payload: T) => Promise<void>;
	listen?: <T>(event: string, handler: (payload: T) => void) => Promise<(() => void) | null>;
	autoInit?: boolean;
	/**
	 * Le voci pendenti trovate nello storage all'avvio diventano `expired`.
	 * Vale per la finestra principale: all'avvio nessun processo omp nuovo puo'
	 * avere richieste aperte prima di emetterle, quindi quelle persistite sono
	 * fantasmi dell'esecuzione precedente. La Companion non lo fa: si apre
	 * mentre la principale e' viva e le sue pendenti sono vere.
	 */
	expireRestored?: boolean;
}

const DEFAULT_STORAGE_KEY = 'omp-studio-pending-prompts';
const MAX_PROMPT_AGE_MS = 24 * 60 * 60 * 1000; // 24 ore: pulizia richieste stantie

/** Voci chiuse tenute in memoria: bastano a riconoscere una risposta doppia, e
 *  non crescono con le domande della giornata. */
const MAX_CLOSED_IDS = 500;
/** Una voce chiusa da piu' di cosi' non serve nemmeno a riconoscere il doppio:
 *  le due finestre si rispondono entro secondi, non minuti. */
const CLOSED_RETENTION_MS = 10 * 60 * 1000;

/**
 * Storage predefinito basato su window.localStorage con fallback in memoria.
 */
function createDefaultStorage(): PromptBusStorage {
	if (typeof window !== 'undefined' && 'localStorage' in window) {
		try {
			const testKey = '__prompt_bus_test__';
			window.localStorage.setItem(testKey, '1');
			window.localStorage.removeItem(testKey);
			return window.localStorage;
		} catch {
			// localStorage non accessibile o bloccato
		}
	}
	const mem = new Map<string, string>();
	return {
		getItem: (k) => mem.get(k) ?? null,
		setItem: (k, v) => mem.set(k, v),
		removeItem: (k) => mem.delete(k)
	};
}

/**
 * PromptBus: bus unificato e resiliente per tutte le interazioni utente pendenti.
 *
 * Governa:
 * 1. Resilienza ai reload della WebView e crash: i prompt pendenti sono persistiti
 *    nello storage locale e restaurati immediatamente all'avvio o al riconnettersi.
 * 2. Sincronizzazione atomica tra Finestra Principale e Companion tramite windowBridge:
 *    la semantica e' 'first-response-wins' (solo la prima risposta per requestId viene accolta).
 * 3. Apertura tardiva: la Companion recupera e renderizza lo stato corretto istantaneamente.
 */
const PROMPT_BUS_DRAFT_EVENT = 'studio-prompt-draft-updated';
/** Raffica di tasti: una sola diffusione dopo la pausa, mai oltre il tetto. */
const DRAFT_SYNC_DELAY_MS = 120;
const DRAFT_SYNC_MAX_WAIT_MS = 400;
const PROMPT_BUS_RESOLVE_REQUEST_EVENT = 'studio-prompt-resolve-request';
const PROMPT_BUS_RESOLVE_ACK_EVENT = 'studio-prompt-resolve-ack';
const PROMPT_BUS_CANCEL_REQUEST_EVENT = 'studio-prompt-cancel-request';
const PROMPT_BUS_CANCEL_ACK_EVENT = 'studio-prompt-cancel-ack';

export class PromptBus {
	private requests = new Map<string, PromptRequest>();
	private resolvingRequests = new Set<string>();
	private formDrafts = new Map<string, AskFormDraft>();
	/**
	 * Id chiusi di recente, in ordine di chiusura. Una voce chiusa non si
	 * ricrea da un `SYNC_RESPONSE` o da un annuncio in ritardo della
	 * Companion, e la prima risposta continua a vincere (ASK-009) senza che
	 * `requests` trattenga per sempre i `responder` (che chiudono su una
	 * `AgentSession`) e le bozze con immagini base64.
	 */
	private closedIds = new Map<string, number>();
	/** Bozze da diffondere/persistere entro il prossimo flush coalescato. */
	private draftBroadcasts = new Set<string>();
	private draftStorageDirty = false;
	private cancelDraftTimer?: () => void;
	private draftDeadline = 0;
	private lifecycleCleanup: Array<() => void> = [];

	/**
	 * Chiude una voce: stato finale, via il `responder` (chiude su una
	 * `AgentSession` e tratterrebbe la sessione di un progetto chiuso), via la
	 * bozza pesante, e l'id resta tra i chiusi recenti per riconoscere una
	 * seconda risposta.
	 */
	private closeRequest(request: PromptRequest, status: 'resolved' | 'cancelled' | 'expired', answer?: PromptAnswer): void {
		request.status = status;
		request.resolvedAt = Date.now();
		if (answer !== undefined) request.answer = answer;
		request.responder = undefined;
		request.form = undefined;
		request.formDraft = undefined;
		this.formDrafts.delete(request.requestId);
		// Una bozza in attesa per una voce chiusa non parte piu': sarebbe un
		// replay tardivo sulla risposta o sulla revoca (ASK-009).
		this.draftBroadcasts.delete(request.requestId);
		this.cancelDraftTimerIfIdle();
		this.closedIds.set(request.requestId, request.resolvedAt);
		this.pruneClosed();
	}

	/** Tiene solo gli id chiusi che servono davvero: recenti e sotto il tetto. */
	private pruneClosed(): void {
		const now = Date.now();
		const expired: string[] = [];
		for (const [id, at] of this.closedIds) {
			if (now - at > CLOSED_RETENTION_MS) expired.push(id);
		}
		for (const id of expired) {
			this.closedIds.delete(id);
			this.requests.delete(id);
		}
		if (this.closedIds.size <= MAX_CLOSED_IDS) return;
		const oldest = [...this.closedIds.entries()].sort((a, b) => a[1] - b[1]);
		for (const [id] of oldest.slice(0, this.closedIds.size - MAX_CLOSED_IDS)) {
			this.closedIds.delete(id);
			this.requests.delete(id);
		}
	}

	/** Una voce chiusa non torna viva per un annuncio in ritardo. */
	private isClosed(requestId: string): boolean {
		return this.closedIds.has(requestId);
	}
	private pendingAcks = new Map<string, (result: { ok: boolean; error?: string }) => void>();
	private subscribers = new Set<(pendings: PromptRequest[]) => void>();
	private unlistenBridge: Array<() => void> = [];
	private storageKey: string;
	private storage: PromptBusStorage;
	private broadcastFn: <T>(event: string, payload: T) => Promise<void>;
	private listenFn: <T>(event: string, handler: (payload: T) => void) => Promise<(() => void) | null>;
	private initialized = false;
	constructor(options?: PromptBusOptions) {
		this.storageKey = options?.storageKey ?? DEFAULT_STORAGE_KEY;
		this.storage = options?.storage ?? createDefaultStorage();
		this.broadcastFn = options?.broadcast ?? broadcastToWindows;
		this.listenFn = options?.listen ?? listenFromWindows;

		// Ripristino sincrono immediato dallo storage
		this.restoreFromStorage();
		if (options?.expireRestored) this.expireRestored();

		if (options?.autoInit !== false && typeof window !== 'undefined') {
			void this.init();
		}
	}

	/**
	 * Inizializza il bus inter-finestra ascoltando i canali di sincronizzazione.
	 */
	async init(): Promise<void> {
		if (this.initialized) return;
		this.initialized = true;
		this.attachLifecycleFlush();

		// Rilettura dallo storage per sicurezza
		this.restoreFromStorage();

		try {
			// 1. Nuova richiesta registrata da un'altra finestra
			const uReg = await this.listenFn<SerializedPromptRequest>(
				PROMPT_BUS_EVENTS.REGISTERED,
				(serialized) => {
					this.handleRemoteRegistration(serialized);
				}
			);
			if (uReg) this.unlistenBridge.push(uReg);

			// 2. Risoluzione completata da un'altra finestra (first-response-wins)
			const uRes = await this.listenFn<{ requestId: string; answer: PromptAnswer }>(
				PROMPT_BUS_EVENTS.RESOLVED,
				async (payload) => {
					await this.handleRemoteResolution(payload.requestId, payload.answer);
				}
			);
			if (uRes) this.unlistenBridge.push(uRes);

			// 3. Annullamento inviato da un'altra finestra
			const uCan = await this.listenFn<{ requestId: string }>(
				PROMPT_BUS_EVENTS.CANCELLED,
				async (payload) => {
					await this.handleRemoteCancellation(payload.requestId);
				}
			);
			if (uCan) this.unlistenBridge.push(uCan);

			// 4. Richiesta di sincronizzazione arrivata da una finestra aperta tardivamente
			const uSyncReq = await this.listenFn<unknown>(
				PROMPT_BUS_EVENTS.SYNC_REQUEST,
				() => {
					this.broadcastSync();
				}
			);
			if (uSyncReq) this.unlistenBridge.push(uSyncReq);

			// 5. Risposta di sincronizzazione con l'elenco delle richieste pendenti
			const uSyncRes = await this.listenFn<SerializedPromptRequest[]>(
				PROMPT_BUS_EVENTS.SYNC_RESPONSE,
				(pendings) => {
					this.handleRemoteSync(pendings);
				}
			);
			if (uSyncRes) this.unlistenBridge.push(uSyncRes);

			// 6. Aggiornamento bozza form interattivo tra finestre
			const uDraft = await this.listenFn<{ requestId: string; draft: AskFormDraft; owner?: string | null }>(
				PROMPT_BUS_DRAFT_EVENT,
				(payload) => {
					this.handleRemoteDraftUpdate(payload.requestId, payload.draft, payload.owner);
				}
			);
			if (uDraft) this.unlistenBridge.push(uDraft);

			// 7. Richiesta di risoluzione da secondaria (Companion) verso owner
			const uResolveReq = await this.listenFn<{
				nonce: string;
				requestId: string;
				answer: PromptAnswer;
				target?: PromptTargetFilter;
			}>(PROMPT_BUS_RESOLVE_REQUEST_EVENT, (payload) => {
				void this.handleRemoteResolveRequest(payload);
			});
			if (uResolveReq) this.unlistenBridge.push(uResolveReq);

			// 8. Risposta ack di risoluzione da owner verso secondaria
			const uResolveAck = await this.listenFn<{
				nonce: string;
				requestId: string;
				ok: boolean;
				error?: string;
			}>(PROMPT_BUS_RESOLVE_ACK_EVENT, (payload) => {
				this.handleRemoteResolveAck(payload);
			});
			if (uResolveAck) this.unlistenBridge.push(uResolveAck);

			// 9. Richiesta di annullamento da secondaria (Companion) verso owner
			const uCancelReq = await this.listenFn<{
				nonce: string;
				requestId: string;
				target?: PromptTargetFilter;
			}>(PROMPT_BUS_CANCEL_REQUEST_EVENT, (payload) => {
				void this.handleRemoteCancelRequest(payload);
			});
			if (uCancelReq) this.unlistenBridge.push(uCancelReq);

			// 10. Risposta ack di annullamento da owner verso secondaria
			const uCancelAck = await this.listenFn<{
				nonce: string;
				requestId: string;
				ok: boolean;
				error?: string;
			}>(PROMPT_BUS_CANCEL_ACK_EVENT, (payload) => {
				this.handleRemoteCancelAck(payload);
			});
			if (uCancelAck) this.unlistenBridge.push(uCancelAck);

			// Notifica alle altre finestre l'apertura per richiedere l'allineamento
			if (windowBridgeAvailable) {
				void this.broadcastFn(PROMPT_BUS_EVENTS.SYNC_REQUEST, {});
			}
		} catch (err) {
			console.warn('PromptBus: registrazione listener fallita', err);
		}
	}

	destroy(): void {
		// Alla chiusura della finestra l'ultima bozza non deve restare nel timer.
		this.flushDraftSync();
		for (const cleanup of this.lifecycleCleanup) {
			try {
				cleanup();
			} catch {
				// Ignora errori di disiscrizione
			}
		}
		this.lifecycleCleanup = [];
		for (const u of this.unlistenBridge) {
			try {
				u();
			} catch {
				// Ignora errori di disiscrizione
			}
		}
		this.unlistenBridge = [];
		this.subscribers.clear();
		this.pendingAcks.clear();
		this.resolvingRequests.clear();
		this.initialized = false;
	}

	/**
	 * Registra una richiesta interattiva sul bus.
	 *
	 * Se la richiesta esiste gia' ed e' pendente, la arricchisce (es. arrivo tardivo
	 * degli argomenti del tool `ask`).
	 * Se la richiesta esiste gia' ma e' gia' risolta o cancellata, non la sovrascrive.
	 */
	registerRequest(payload: PromptRequestPayload): PromptRequest {
		const { requestId, projectId } = payload;
		if (!requestId || !projectId) {
			throw new Error('PromptBus.registerRequest richiede requestId e projectId');
		}

		const existing = this.requests.get(requestId);
		if (!existing && this.isClosed(requestId)) {
			// Una voce gia' chiusa non si riapre: la prima risposta vince
			// (ASK-009) e il responder e' stato buttato via. Si restituisce la
			// traccia chiusa, senza toccare la mappa viva.
			return {
				requestId,
				projectId,
				kind: payload.kind ?? 'ask',
				method: payload.method ?? 'select',
				title: payload.title,
				options: payload.options ?? [],
				optionDetails: payload.optionDetails ?? [],
				createdAt: this.closedIds.get(requestId) ?? Date.now(),
				status: 'cancelled'
			};
		}
		if (existing) {
			if (existing.status !== 'pending') {
				return existing;
			}			// Arricchimento della richiesta esistente
			const enriched: PromptRequest = {
				...existing,
				laneId: payload.laneId !== undefined ? payload.laneId : existing.laneId,
				toolCallId: payload.toolCallId ?? existing.toolCallId,
				method: payload.method ?? existing.method,
				questions: payload.questions ?? existing.questions,
				questionIndex: payload.questionIndex ?? existing.questionIndex,
				totalQuestions: payload.totalQuestions ?? existing.totalQuestions,
				optionDetails: payload.optionDetails ?? existing.optionDetails,
				options: payload.options ?? existing.options,
				placeholder: payload.placeholder ?? existing.placeholder,
				prefill: payload.prefill ?? existing.prefill,
				deadline: payload.deadline ?? existing.deadline,
				message: payload.message ?? existing.message,
				title: payload.title || existing.title,
				form: payload.form ?? existing.form,
				formDraft: payload.formDraft ?? existing.formDraft,
				responder: payload.responder ?? existing.responder
			};
			const incomingDraft = payload.formDraft ? copyAskFormDraft(payload.formDraft) : undefined;
			if (incomingDraft) {
				enriched.formDraft = incomingDraft;
				this.formDrafts.set(requestId, incomingDraft);
			}
			this.requests.set(requestId, enriched);
			this.broadcastRegistration(enriched);
			this.notifySubscribers();
			return enriched;
		}

		const initialDraft = payload.formDraft ? copyAskFormDraft(payload.formDraft) : undefined;
		const request: PromptRequest = {
			requestId,
			projectId,
			laneId: payload.laneId ?? null,
			sessionId: payload.sessionId ?? null,
			toolCallId: payload.toolCallId ?? null,
			owner: payload.owner ?? null,
			kind: payload.kind ?? 'ask',
			method: payload.method ?? 'select',
			title: payload.title,
			message: payload.message,
			options: payload.options ?? [],
			optionDetails: payload.optionDetails ?? [],
			placeholder: payload.placeholder,
			prefill: payload.prefill,
			deadline: payload.deadline,
			questions: payload.questions,
			questionIndex: payload.questionIndex,
			totalQuestions: payload.totalQuestions,
			createdAt: payload.createdAt ?? Date.now(),
			form: payload.form,
			formDraft: initialDraft,
			status: 'pending',
			responder: payload.responder
		};

		if (initialDraft) {
			this.formDrafts.set(requestId, initialDraft);
		}
		this.requests.set(requestId, request);
		this.saveToStorage();
		this.broadcastRegistration(request);
		this.notifySubscribers();
		return request;
	}

	/**
	 * Risolve una richiesta con la risposta dell'utente.
	 *
	 * Semantica 'first-response-wins': se la richiesta e' gia' risolta o non esiste,
	 * l'invocazione ritorna `false` senza eseguire azioni.
	 */
	async resolveRequest(
		requestId: string,
		answer: PromptAnswer,
		target?: PromptTargetFilter,
		fromResponder = false
	): Promise<boolean> {
		const request = this.requests.get(requestId);
		if (!request || request.status !== 'pending') {
			return false;
		}

		if (this.resolvingRequests.has(requestId)) {
			return false;
		}

		if (!this.matchesTarget(request, target)) {
			return false;
		}

		// Se possiede il responder locale (authoritative owner): esegue e diffonde solo se ok
		if (request.responder || fromResponder) {
			this.resolvingRequests.add(requestId);
			try {
				if (request.responder && !fromResponder) {
					let responderSuccess = false;
					try {
						responderSuccess = await request.responder(answer);
					} catch (err) {
						console.error(`PromptBus: responder fallito per richiesta ${requestId}`, err);
						responderSuccess = false;
					}
					if (!responderSuccess) {
						// Consegna fallita: la richiesta e la bozza rimangono integre e pendenti
						return false;
					}
				}

				// Chiude la voce: via `responder`, bozza e immagini pesanti.
				// Rimuove immediatamente dallo storage delle pendenti.
				this.closeRequest(request, 'resolved', answer);
				this.saveToStorage();

				// Notifica le altre finestre dell'avvenuta risoluzione
				void this.broadcastFn(PROMPT_BUS_EVENTS.RESOLVED, {
					requestId,
					answer: normalizePromptAnswer(answer)
				});

				this.notifySubscribers();
				return true;
			} finally {
				this.resolvingRequests.delete(requestId);
			}
		}

		// Secondaria senza responder locale (Companion): protocollo request/ack verso l'owner
		this.resolvingRequests.add(requestId);
		const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
		try {
			const { promise: ackPromise, resolve } = Promise.withResolvers<{ ok: boolean; error?: string }>();
			const timer = setTimeout(() => {
				this.pendingAcks.delete(nonce);
				resolve({ ok: false, error: 'timeout' });
			}, 10_000);
			this.pendingAcks.set(nonce, (result) => {
				clearTimeout(timer);
				this.pendingAcks.delete(nonce);
				resolve(result);
			});

			await this.broadcastFn(PROMPT_BUS_RESOLVE_REQUEST_EVENT, {
				nonce,
				requestId,
				answer: normalizePromptAnswer(answer),
				target
			});

			const ack = await ackPromise;
			if (!ack.ok) {
				// Fallimento owner o timeout: la richiesta e la bozza rimangono pendenti
				return false;
			}

			request.answer = answer;
			this.closeRequest(request, 'resolved', answer);
			this.saveToStorage();
			this.notifySubscribers();
			return true;
		} finally {
			this.resolvingRequests.delete(requestId);
		}
	}

	/** Il rebind perde il canale, non equivale a una risposta o a un annullamento. */
	detachForRebind(requestId: string): void {
		const request = this.requests.get(requestId);
		if (request?.status !== 'pending' || this.resolvingRequests.has(requestId)) return;
		this.requests.delete(requestId);
		this.formDrafts.delete(requestId);
		this.draftBroadcasts.delete(requestId);
		this.cancelDraftTimerIfIdle();
		this.saveToStorage();
		this.notifySubscribers();
	}

	/**
	 * Annulla una richiesta pendente.
	 *
	 * Semantica atomica identica a `resolveRequest`: restituisce `false` se gia'
	 * chiusa o inesistente.
	 */
	async cancelRequest(requestId: string, target?: PromptTargetFilter, fromResponder = false): Promise<boolean> {
		const request = this.requests.get(requestId);
		if (!request || request.status !== 'pending') {
			return false;
		}

		if (this.resolvingRequests.has(requestId)) {
			return false;
		}

		if (!this.matchesTarget(request, target)) {
			return false;
		}

		if (request.responder || fromResponder) {
			this.resolvingRequests.add(requestId);
			try {
				if (request.responder && !fromResponder) {
					let cancelSuccess = false;
					try {
						cancelSuccess = await request.responder({ action: 'cancel' });
					} catch (err) {
						console.error(`PromptBus: responder cancel fallito per richiesta ${requestId}`, err);
						cancelSuccess = false;
					}
					if (!cancelSuccess) {
						return false;
					}
				}

				this.closeRequest(request, 'cancelled');

				this.saveToStorage();
				void this.broadcastFn(PROMPT_BUS_EVENTS.CANCELLED, { requestId });
				this.notifySubscribers();
				return true;
			} finally {
				this.resolvingRequests.delete(requestId);
			}
		}

		// Secondaria senza responder locale: request/ack verso l'owner
		this.resolvingRequests.add(requestId);
		const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
		try {
			const { promise: ackPromise, resolve } = Promise.withResolvers<{ ok: boolean; error?: string }>();
			const timer = setTimeout(() => {
				this.pendingAcks.delete(nonce);
				resolve({ ok: false, error: 'timeout' });
			}, 10_000);
			this.pendingAcks.set(nonce, (result) => {
				clearTimeout(timer);
				this.pendingAcks.delete(nonce);
				resolve(result);
			});

			await this.broadcastFn(PROMPT_BUS_CANCEL_REQUEST_EVENT, {
				nonce,
				requestId,
				target
			});

			const ack = await ackPromise;
			if (!ack.ok) {
				return false;
			}

			this.closeRequest(request, 'cancelled');
			this.saveToStorage();
			this.notifySubscribers();
			return true;
		} finally {
			this.resolvingRequests.delete(requestId);
		}
	}

	/**
	 * Restituisce l'elenco di tutte le richieste attualmente pendenti.
	 */
	getPendings(): PromptRequest[] {
		const list: PromptRequest[] = [];
		for (const req of this.requests.values()) {
			if (req.status === 'pending') {
				list.push(req);
			}
		}
		return list;
	}

	/**
	 * Restituisce le richieste pendenti associate a un determinato progetto.
	 */
	getPendingsForProject(projectId: string): PromptRequest[] {
		const pKey = projectId.trim().toLowerCase();
		return this.getPendings().filter(
			(r) => r.projectId.trim().toLowerCase() === pKey
		);
	}

	/**
	 * Restituisce le richieste pendenti associate a una determinata corsia di un progetto.
	 */
	getPendingsForLane(projectId: string, laneId: string): PromptRequest[] {
		const pKey = projectId.trim().toLowerCase();
		const lKey = laneId.trim().toLowerCase();
		return this.getPendings().filter(
			(r) =>
				r.projectId.trim().toLowerCase() === pKey &&
				(r.laneId ?? 'main').trim().toLowerCase() === lKey
		);
	}

	/**
	 * Restituisce la richiesta identificata da `requestId`, se presente.
	 */
	getRequest(requestId: string): PromptRequest | undefined {
		return this.requests.get(requestId);
	}

	/**
	 * Controlla se una determinata richiesta e' attualmente pendente.
	 */
	hasPending(requestId: string): boolean {
		return this.requests.get(requestId)?.status === 'pending';
	}

	/**
	 * Riaggancia o aggiorna il responder locale su una richiesta (es. dopo reload o riapertura).
	 */
	attachResponder(
		requestId: string,
		responder: (answer: PromptAnswer) => Promise<boolean>
	): boolean {
		const request = this.requests.get(requestId);
		if (!request || request.status !== 'pending') return false;
		request.responder = responder;
		return true;
	}

	/**
	 * Aggiorna la bozza di compilazione di un modulo `ask`.
	 * Mantiene la bozza in memoria e la diffonde live alle finestre senza salvare
	 * i payload base64 pesanti nello storage locale.
	 */
	updateFormDraft(requestId: string, draft: AskFormDraft): void {
		if (!requestId || !draft) return;
		if (this.isClosed(requestId)) return;
		const req = this.requests.get(requestId);
		if (req && req.status !== 'pending') return;
		// PERF-020: il chiamante passa gia' una copia immutabile (AskForm la
		// crea a ogni modifica); il bus la prende in carico senza ricopiarla.
		// Stato locale immediato; storage e finestre seguono coalescati.
		this.formDrafts.set(requestId, draft);
		if (req) {
			req.formDraft = draft;
		}
		this.draftBroadcasts.add(requestId);
		this.draftStorageDirty = true;
		this.scheduleDraftSync();
		this.notifySubscribers();
	}

	/**
	 * Recupera la bozza di compilazione corrente per una richiesta form.
	 */
	getFormDraft(requestId: string): AskFormDraft | undefined {
		if (!requestId) return undefined;
		// PERF-020: la bozza e' immutabile dopo la consegna; restituirla diretta
		// evita una copia profonda a ogni lettura degli iscritti.
		const memDraft = this.formDrafts.get(requestId);
		if (memDraft) return memDraft;
		const reqDraft = this.requests.get(requestId)?.formDraft;
		if (reqDraft) return reqDraft;
		const formDraft = this.requests.get(requestId)?.form?.draft;
		if (formDraft) return formDraft;
		return undefined;
	}

	private handleRemoteDraftUpdate(
		requestId: string,
		draft: AskFormDraft,
		owner?: string | null
	): void {
		if (!requestId || !draft || !isAskFormDraft(draft)) return;
		// Una bozza arrivata dopo resolve o cancel non riapre la voce: la
		// richiesta non esiste piu' e la bozza (fino a ~700 KB con immagini
		// base64) resterebbe in `formDrafts` per sempre, perche' `closeRequest`
		// non passa piu' da lei (ASK-009).
		if (this.isClosed(requestId)) return;
		const req = this.requests.get(requestId);
		if (req) {
			if (owner && req.owner && req.owner !== owner) return;
		}
		const copied = copyAskFormDraft(draft);
		if (req) req.formDraft = copied;
		this.formDrafts.set(requestId, copied);
		this.notifySubscribers();
	}

	/**
	 * Annulla e ripulisce le richieste pendenti, facoltativamente per un singolo progetto.
	 */
	clearPendings(projectId?: string): void {
		const targetProject = projectId?.trim().toLowerCase();
		let changed = false;

		for (const req of this.requests.values()) {
			if (req.status === 'pending') {
				if (!targetProject || req.projectId.trim().toLowerCase() === targetProject) {
					this.closeRequest(req, 'cancelled');
					changed = true;
				}
			}
		}

		if (changed) {
			this.saveToStorage();
			this.notifySubscribers();
		}
	}

	/**
	 * Marca `expired` le pendenti ripristinate dallo storage e lo annuncia alle
	 * altre finestre, che le hanno lette dallo stesso storage.
	 */
	private expireRestored(): void {
		const expired: string[] = [];
		for (const req of this.requests.values()) {
			if (req.status !== 'pending') continue;
			this.closeRequest(req, 'expired');
			expired.push(req.requestId);
		}
		if (expired.length === 0) return;
		this.saveToStorage();
		for (const requestId of expired) {
			void this.broadcastFn(PROMPT_BUS_EVENTS.CANCELLED, { requestId }).catch(() => {});
		}
		this.notifySubscribers();
	}

	/**
	 * Sottoscrizione alle modifiche delle richieste pendenti.
	 * Compatibile con il contratto Store di Svelte.
	 */
	subscribe(fn: (pendings: PromptRequest[]) => void): () => void {
		this.subscribers.add(fn);
		fn(this.getPendings());
		return () => {
			this.subscribers.delete(fn);
		};
	}

	/**
	 * Diffonde lo snapshot corrente delle richieste pendenti alle altre finestre.
	 */
	broadcastSync(): void {
		const pendings = this.getPendings().map((r) => this.serialize(r));
		void this.broadcastFn(PROMPT_BUS_EVENTS.SYNC_RESPONSE, pendings);
	}

	/* ---------------------------------------------------------------- Interni */

	private notifySubscribers(): void {
		const current = this.getPendings();
		for (const sub of this.subscribers) {
			try {
				sub(current);
			} catch (err) {
				console.error('PromptBus: errore subscriber', err);
			}
		}
	}

	private serialize(request: PromptRequest, forStorage = false): SerializedPromptRequest {
		const { responder: _, ...rest } = request;
		if (forStorage) {
			let serializedFormDraft = rest.formDraft;
			if (serializedFormDraft) {
				serializedFormDraft = {
					...serializedFormDraft,
					annotations: serializedFormDraft.annotations.map((ann) => ({
						...ann,
						images: []
					}))
				};
			}
			let serializedForm = rest.form;
			if (serializedForm?.draft) {
				serializedForm = {
					...serializedForm,
					draft: {
						...serializedForm.draft,
						annotations: serializedForm.draft.annotations.map((ann) => ({
							...ann,
							images: []
						}))
					}
				};
			}
			return {
				...rest,
				form: serializedForm,
				formDraft: serializedFormDraft
			};
		}
		return rest;
	}

	private broadcastRegistration(request: PromptRequest): void {
		void this.broadcastFn(PROMPT_BUS_EVENTS.REGISTERED, this.serialize(request));
	}

	private handleRemoteRegistration(serialized: SerializedPromptRequest): void {
		if (!serialized?.requestId || !serialized?.projectId) return;
		// First-response-wins: una voce gia' chiusa qui non torna viva perche'
		// un'altra finestra ne annuncia la registrazione in ritardo.
		if (this.isClosed(serialized.requestId)) return;

		const incomingDraft = serialized.formDraft && isAskFormDraft(serialized.formDraft)
			? copyAskFormDraft(serialized.formDraft)
			: undefined;
		const existing = this.requests.get(serialized.requestId);
		if (existing) {
			if (existing.status !== 'pending') return;
			const enriched: PromptRequest = {
				...existing,
				laneId: serialized.laneId !== undefined ? serialized.laneId : existing.laneId,
				toolCallId: serialized.toolCallId ?? existing.toolCallId,
				method: serialized.method ?? existing.method,
				questions: serialized.questions ?? existing.questions,
				questionIndex: serialized.questionIndex ?? existing.questionIndex,
				totalQuestions: serialized.totalQuestions ?? existing.totalQuestions,
				optionDetails: serialized.optionDetails ?? existing.optionDetails,
				options: serialized.options ?? existing.options,
				placeholder: serialized.placeholder ?? existing.placeholder,
				prefill: serialized.prefill ?? existing.prefill,
				deadline: serialized.deadline ?? existing.deadline,
				message: serialized.message ?? existing.message,
				title: serialized.title || existing.title,
				form: serialized.form ?? existing.form,
				formDraft: incomingDraft ?? existing.formDraft
			};
			if (incomingDraft) {
				this.formDrafts.set(serialized.requestId, incomingDraft);
			}
			this.requests.set(serialized.requestId, enriched);
			this.notifySubscribers();
			return;
		}

		const request: PromptRequest = {
			...serialized,
			...(incomingDraft ? { formDraft: incomingDraft } : { formDraft: undefined }),
			status: 'pending'
		};
		if (incomingDraft) {
			this.formDrafts.set(serialized.requestId, incomingDraft);
		}
		this.requests.set(serialized.requestId, request);
		this.saveToStorage();
		this.notifySubscribers();
	}

	private handleRemoteResolution(requestId: string, answer: PromptAnswer): void {
		const request = this.requests.get(requestId);
		if (!request || request.status !== 'pending') {
			return;
		}
		request.answer = answer;
		this.closeRequest(request, 'resolved', answer);
		this.saveToStorage();
		this.notifySubscribers();
	}

	private handleRemoteCancellation(requestId: string): void {
		const request = this.requests.get(requestId);
		if (!request || request.status !== 'pending') {
			return;
		}
		this.closeRequest(request, 'cancelled');
		this.saveToStorage();
		this.notifySubscribers();
	}

	private async handleRemoteResolveRequest(payload: {
		nonce: string;
		requestId: string;
		answer: PromptAnswer;
		target?: PromptTargetFilter;
	}): Promise<void> {
		if (!payload?.nonce || !payload?.requestId) return;
		const { nonce, requestId, answer, target } = payload;
		const request = this.requests.get(requestId);
		if (!request || !request.responder) return;
		if (request.status !== 'pending' || this.resolvingRequests.has(requestId) || !this.matchesTarget(request, target)) {
			void this.broadcastFn(PROMPT_BUS_RESOLVE_ACK_EVENT, { nonce, requestId, ok: false });
			return;
		}

		this.resolvingRequests.add(requestId);
		let success = false;
		try {
			success = await request.responder(answer);
		} catch (err) {
			console.error(`PromptBus: responder fallito su resolve-request ${requestId}`, err);
			success = false;
		} finally {
			this.resolvingRequests.delete(requestId);
		}

		if (success) {
			request.answer = answer;
			this.closeRequest(request, 'resolved', answer);
			this.saveToStorage();
			void this.broadcastFn(PROMPT_BUS_RESOLVE_ACK_EVENT, { nonce, requestId, ok: true });
			void this.broadcastFn(PROMPT_BUS_EVENTS.RESOLVED, {
				requestId,
				answer: normalizePromptAnswer(answer)
			});
			this.notifySubscribers();
		} else {
			void this.broadcastFn(PROMPT_BUS_RESOLVE_ACK_EVENT, { nonce, requestId, ok: false });
		}
	}

	private handleRemoteResolveAck(payload: { nonce: string; requestId: string; ok: boolean; error?: string }): void {
		if (!payload?.nonce) return;
		const cb = this.pendingAcks.get(payload.nonce);
		if (cb) {
			cb(payload);
		}
	}

	private async handleRemoteCancelRequest(payload: {
		nonce: string;
		requestId: string;
		target?: PromptTargetFilter;
	}): Promise<void> {
		if (!payload?.nonce || !payload?.requestId) return;
		const { nonce, requestId, target } = payload;
		const request = this.requests.get(requestId);
		if (!request || !request.responder) return;
		if (request.status !== 'pending' || this.resolvingRequests.has(requestId) || !this.matchesTarget(request, target)) {
			void this.broadcastFn(PROMPT_BUS_CANCEL_ACK_EVENT, { nonce, requestId, ok: false });
			return;
		}

		this.resolvingRequests.add(requestId);
		let success = false;
		try {
			success = await request.responder({ action: 'cancel' });
		} catch (err) {
			console.error(`PromptBus: responder cancel fallito su cancel-request ${requestId}`, err);
			success = false;
		} finally {
			this.resolvingRequests.delete(requestId);
		}

		if (success) {
			this.closeRequest(request, 'cancelled');
			this.saveToStorage();
			void this.broadcastFn(PROMPT_BUS_CANCEL_ACK_EVENT, { nonce, requestId, ok: true });
			void this.broadcastFn(PROMPT_BUS_EVENTS.CANCELLED, { requestId });
			this.notifySubscribers();
		} else {
			void this.broadcastFn(PROMPT_BUS_CANCEL_ACK_EVENT, { nonce, requestId, ok: false });
		}
	}

	private handleRemoteCancelAck(payload: { nonce: string; requestId: string; ok: boolean; error?: string }): void {
		if (!payload?.nonce) return;
		const cb = this.pendingAcks.get(payload.nonce);
		if (cb) {
			cb(payload);
		}
	}

	private matchesTarget(request: PromptRequest, target?: PromptTargetFilter): boolean {
		if (!target) return true;
		if (target.projectId && request.projectId.trim().toLowerCase() !== target.projectId.trim().toLowerCase()) {
			return false;
		}
		if (target.laneId && (request.laneId ?? 'main').trim().toLowerCase() !== target.laneId.trim().toLowerCase()) {
			return false;
		}
		if (target.sessionId && request.sessionId && request.sessionId !== target.sessionId) {
			return false;
		}
		return true;
	}

	private handleRemoteSync(pendings: SerializedPromptRequest[]): void {
		if (!Array.isArray(pendings)) return;
		let changed = false;

		for (const item of pendings) {
			if (!item?.requestId || !item?.projectId) continue;
			if (this.isClosed(item.requestId)) continue;
			const incomingDraft = item.formDraft && isAskFormDraft(item.formDraft)
				? copyAskFormDraft(item.formDraft)
				: undefined;
			const existing = this.requests.get(item.requestId);
			if (!existing) {
				const request: PromptRequest = {
					...item,
					...(incomingDraft ? { formDraft: incomingDraft } : { formDraft: undefined }),
					status: 'pending'
				};
				this.requests.set(item.requestId, request);
				if (incomingDraft) this.formDrafts.set(item.requestId, incomingDraft);
				changed = true;
			} else if (existing.status === 'pending') {
				let updated: PromptRequest = { ...existing };
				let itemChanged = false;
				const storedDraft = this.formDrafts.get(item.requestId);
				if (item.questions && (!existing.questions || existing.questions.length === 0)) {
					updated = {
						...updated,
						laneId: item.laneId !== undefined ? item.laneId : existing.laneId,
						questions: item.questions,
						questionIndex: item.questionIndex ?? existing.questionIndex,
						totalQuestions: item.totalQuestions ?? existing.totalQuestions,
						toolCallId: item.toolCallId ?? existing.toolCallId
					};
					itemChanged = true;
				}
				if (item.form && !existing.form) {
					updated = {
						...updated,
						method: item.method ?? updated.method,
						form: item.form,
						formDraft: storedDraft ?? incomingDraft ?? updated.formDraft
					};
					itemChanged = true;
				}
				if (incomingDraft && !storedDraft) {
					this.formDrafts.set(item.requestId, incomingDraft);
					updated.formDraft = incomingDraft;
					itemChanged = true;
				}
				if (itemChanged) {
					this.requests.set(item.requestId, updated);
					changed = true;
				}
			}
		}
		if (changed) {
			this.saveToStorage();
			this.notifySubscribers();
		}
	}

	private scheduleDraftSync(): void {
		const now = Date.now();
		if (this.draftDeadline === 0) this.draftDeadline = now + DRAFT_SYNC_MAX_WAIT_MS;
		this.cancelDraftTimer?.();
		const delay = Math.max(0, Math.min(DRAFT_SYNC_DELAY_MS, this.draftDeadline - now));
		const timer = setTimeout(() => this.flushDraftSync(), delay);
		this.cancelDraftTimer = () => clearTimeout(timer);
	}

	private cancelDraftTimerIfIdle(): void {
		if (this.draftBroadcasts.size > 0 || this.draftStorageDirty) return;
		this.cancelDraftTimer?.();
		this.cancelDraftTimer = undefined;
		this.draftDeadline = 0;
	}

	/** Diffonde e persiste l'ultima bozza di ogni richiesta in attesa, una volta sola. */
	private flushDraftSync(): void {
		this.cancelDraftTimer?.();
		this.cancelDraftTimer = undefined;
		this.draftDeadline = 0;
		const ids = [...this.draftBroadcasts];
		this.draftBroadcasts.clear();
		for (const requestId of ids) {
			// Una voce chiusa o staccata nel frattempo non riceve bozze tardive.
			if (this.isClosed(requestId)) continue;
			const req = this.requests.get(requestId);
			if (req && req.status !== 'pending') continue;
			const draft = this.formDrafts.get(requestId) ?? req?.formDraft;
			if (!draft) continue;
			void this.broadcastFn(PROMPT_BUS_DRAFT_EVENT, {
				requestId,
				draft,
				owner: req?.owner ?? null
			});
		}
		if (this.draftStorageDirty) this.saveToStorage();
	}

	/** Alla perdita di visibilita' o alla chiusura si porta fuori subito l'ultima bozza. */
	private attachLifecycleFlush(): void {
		if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
		const win = window;
		const flush = () => {
			if (this.draftBroadcasts.size === 0 && !this.draftStorageDirty) return;
			this.flushDraftSync();
		};
		win.addEventListener('pagehide', flush);
		win.addEventListener('beforeunload', flush);
		this.lifecycleCleanup.push(() => {
			win.removeEventListener('pagehide', flush);
			win.removeEventListener('beforeunload', flush);
		});
		if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
			const doc = document;
			const onVisibility = () => {
				if (doc.visibilityState === 'hidden') flush();
			};
			doc.addEventListener('visibilitychange', onVisibility);
			this.lifecycleCleanup.push(() => doc.removeEventListener('visibilitychange', onVisibility));
		}
	}

	private saveToStorage(): void {
		try {
			const pendings = this.getPendings().map((r) => this.serialize(r, true));
			if (pendings.length === 0) {
				this.storage.removeItem(this.storageKey);
			} else {
				this.storage.setItem(this.storageKey, JSON.stringify(pendings));
			}
			this.draftStorageDirty = false;
			this.cancelDraftTimerIfIdle();
		} catch (err) {
			console.warn('PromptBus: salvataggio su storage fallito', err);
		}
	}

	private restoreFromStorage(): void {
		try {
			const raw = this.storage.getItem(this.storageKey);
			if (!raw) return;
			const list = JSON.parse(raw);
			if (!Array.isArray(list)) return;

			const now = Date.now();
			for (const item of list) {
				if (!item?.requestId || !item?.projectId) continue;
				// Scarta elementi troppo vecchi o con deadline superata
				if (item.createdAt && now - item.createdAt > MAX_PROMPT_AGE_MS) continue;
				if (item.deadline && now > item.deadline + 60_000) continue;

				if (!this.requests.has(item.requestId)) {
					const restoredDraft = item.formDraft && isAskFormDraft(item.formDraft)
						? copyAskFormDraft(item.formDraft)
						: undefined;
					const req: PromptRequest = {
						...item,
						...(restoredDraft ? { formDraft: restoredDraft } : {}),
						status: 'pending'
					};
					this.requests.set(item.requestId, req);
					if (restoredDraft) {
						this.formDrafts.set(item.requestId, restoredDraft);
					}
				}
			}
		} catch (err) {
			console.warn('PromptBus: recupero da storage fallito', err);
		}
	}
}

/**
 * Una risposta arrivata dal bus (Companion, altra superficie) puo' riaprire
 * la richiesta nella sessione solo se e' ancora aperta e appartiene davvero a
 * lei. Senza questi controlli un `cancel` partito dalla sessione stessa
 * tornava indietro dal bus, riapriva la domanda appena chiusa e la
 * rispediva a omp come eco; e una voce di un'altra chat della stessa corsia
 * prendeva il posto della domanda viva.
 */
export function canRestorePrompt(
	stored: Pick<PromptRequest, 'status' | 'projectId' | 'laneId' | 'sessionId' | 'requestId'>,
	session: { projectKey: string; laneId: string | null; sessionId: string | null; livePendingId: string | null }
): boolean {
	if (stored.status !== 'pending') return false;
	if (stored.projectId.trim().toLowerCase() !== session.projectKey.trim().toLowerCase()) return false;
	if ((stored.laneId ?? 'main').toLowerCase() !== (session.laneId ?? 'main').toLowerCase()) return false;
	if (stored.sessionId && session.sessionId && stored.sessionId !== session.sessionId) return false;
	if (session.livePendingId !== null && session.livePendingId !== stored.requestId) return false;
	return true;
}

/** Istanza globale condivisa di PromptBus per il runtime corrente */
export const promptBus = new PromptBus({ expireRestored: windowLabel === 'main' });
