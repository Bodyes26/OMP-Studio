/**
 * Ricevute d'ammissione della chat e bozze recuperabili (S70, R-MI-95).
 *
 * La ricevuta nasce sul Mac che esegue omp quando omp risponde al `prompt`
 * con lo stesso id dell'invio: dice solo "preso in carico", non "lavoro finito".
 * Sulla macchina che invia la bozza (testo e allegati) vive 24 ore e si toglie
 * alla conferma, allo scarto o alla scadenza. Se la risposta si perde si mostra
 * «Esito da verificare» e si interroga l'host al ritorno del collegamento: una
 * ricevuta mancante non e' un rifiuto e non autorizza un nuovo invio.
 */

export const CHAT_RECEIPT_RETENTION_MS = 24 * 60 * 60 * 1000;

export type ChatDraftStatus = 'sending' | 'uncertain' | 'rejected';

export interface ChatDraftImage {
	data: string;
	mimeType: string;
}

export interface ChatDraft {
	deliveryId: string;
	machineId: string;
	projectId: string;
	sessionKey: string;
	laneId?: string | null;
	sessionId?: string | null;
	cwd?: string | null;
	message: string;
	images: ChatDraftImage[];
	createdAt: number;
	updatedAt: number;
	status: ChatDraftStatus;
	recoveredAt?: number | null;
}

export interface ReceiptDestination {
	projectId?: string | null;
	laneId?: string | null;
	sessionId?: string | null;
	cwd?: string;
}

export interface AdmissionReceipt {
	deliveryId: string;
	destination: ReceiptDestination;
	at: number;
	outcome: 'admitted' | 'rejected';
}

export type ChatReceiptOutcome = 'admitted' | 'rejected' | 'discarded';

export interface ChatReceiptsService {
	saveDraft(draft: ChatDraft): Promise<void>;
	deleteDraft(deliveryId: string): Promise<void>;
	markUncertain(deliveryId: string, reason?: string): Promise<void>;
	markRecovered(deliveryId: string): Promise<void>;
	lookup?(machineId: string, deliveryId: string): Promise<AdmissionReceipt | null>;
	subscribe?(deliveryId: string, listener: (outcome: ChatReceiptOutcome) => void): () => void;
}

/** Identificativo unico dell'invio (o di due testi uguali inviati a mano). */
export function createDeliveryId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function isDraftExpired(draft: Pick<ChatDraft, 'createdAt'>, now: number = Date.now()): boolean {
	return draft.createdAt < now - CHAT_RECEIPT_RETENTION_MS;
}

/**
 * Normalizza una bozza riletta dal disco: una `sending` rimasta da un processo
 * precedente e' un invio interrotto fra spedizione e conferma, quindi diventa
 * incerta; non si deduce che sia fallito e non si reinvia.
 */
export function normalizeLoadedDraft(draft: ChatDraft, now: number = Date.now()): ChatDraft | null {
	if (!draft || typeof draft.deliveryId !== 'string' || !draft.deliveryId) return null;
	if (isDraftExpired(draft, now)) return null;
	const status: ChatDraftStatus =
		draft.status === 'rejected' ? 'rejected' : draft.status === 'uncertain' ? 'uncertain' : 'uncertain';
	const images = Array.isArray(draft.images)
		? draft.images.filter(
				(image): image is ChatDraftImage =>
					Boolean(image) &&
					typeof image.data === 'string' &&
					typeof image.mimeType === 'string'
			)
		: [];
	return {
		...draft,
		message: typeof draft.message === 'string' ? draft.message : '',
		images,
		status
	};
}

export interface ReceiptDecision {
	/** La bozza va cancellata (conferma d'ammissione). */
	remove: boolean;
	/** Nuovo stato della bozza, quando resta. */
	status?: ChatDraftStatus;
	/** Esito da notificare alla chat aperta. */
	outcome: ChatReceiptOutcome | null;
}

/**
 * Decisione pura davanti a una risposta dell'host:
 * - ricevuta mancante, id diverso o esito ignoto: resta incerta, nessun rifiuto;
 * - `admitted`: conferma, si cancella la bozza;
 * - `rejected`: rifiuto esplicito, la bozza resta recuperabile fino a scarto/scadenza.
 */
export function decideFromReceipt(
	draft: Pick<ChatDraft, 'deliveryId'>,
	receipt: AdmissionReceipt | null
): ReceiptDecision {
	if (!receipt || receipt.deliveryId !== draft.deliveryId) {
		return { remove: false, status: 'uncertain', outcome: null };
	}
	if (receipt.outcome === 'admitted') return { remove: true, outcome: 'admitted' };
	if (receipt.outcome === 'rejected') return { remove: false, status: 'rejected', outcome: 'rejected' };
	return { remove: false, status: 'uncertain', outcome: null };
}

/**
 * Vero solo quando l'errore del trasporto lascia aperto se il messaggio sia
 * arrivato a omp (risposta persa, timeout, chiusura durante l'attesa).
 */
export function isUnknownDeliveryError(error: unknown): boolean {
	return (
		error !== null &&
		typeof error === 'object' &&
		'deliveryUnknown' in error &&
		error.deliveryUnknown === true
	);
}

export function draftPreview(draft: ChatDraft, limit = 120): string {
	const text = draft.message.replace(/\s+/g, ' ').trim();
	if (text.length <= limit) return text;
	return `${text.slice(0, limit - 1)}…`;
}
