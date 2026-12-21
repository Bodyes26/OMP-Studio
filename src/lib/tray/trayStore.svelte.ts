/**
 * Vassoio temporaneo lato finestra (R-MI-98, S72).
 *
 * Lo stato vero vive nel backend della macchina che riceve (memoria, 30
 * minuti, 25 MB). Qui c'e' la proiezione reattiva: ascolta `tray:changed`,
 * aggiorna il conto alla rovescia e scade le voci anche senza eventi.
 */

import { invoke, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
import {
	TRAY_MAX_BYTES,
	TRAY_TTL_MS,
	eligibleTrayPeers,
	formatTrayBytes,
	formatTrayCountdown,
	nextTrayExpiry,
	splitTrayItems,
	trayErrorCode,
	trayRemainingMs,
	traySendHeaders,
	utf8Bytes,
	validateTrayPayload,
	type TrayItem,
	type TrayKind,
	type TrayPeer,
	type TraySnapshot
} from './tray.ts';

const EMPTY: TraySnapshot = {
	items: [],
	totalBytes: 0,
	maxBytes: TRAY_MAX_BYTES,
	ttlMs: TRAY_TTL_MS,
	now: Date.now()
};

function toBytes(raw: ArrayBuffer | Uint8Array | readonly number[]): Uint8Array {
	if (raw instanceof Uint8Array) return raw;
	if (Array.isArray(raw)) return new Uint8Array(raw);
	return new Uint8Array(raw);
}

class TrayStore {
	snapshot = $state<TraySnapshot>({ ...EMPTY });
	now = $state(Date.now());
	loading = $state(false);
	ready = $state(false);
	error = $state<string | null>(null);
	/** Scarto fra orologio della macchina e orologio locale, per il countdown. */
	private clockOffset = 0;
	private started = false;
	private unlisten: UnlistenFn | null = null;
	private ticker: ReturnType<typeof setInterval> | null = null;
	private refreshInFlight: Promise<void> | null = null;
	private refreshQueued = false;
	private destroyed = false;

	get incoming() {
		return splitTrayItems(this.snapshot.items, this.now).incoming;
	}

	get outgoing() {
		return splitTrayItems(this.snapshot.items, this.now).outgoing;
	}

	get pendingIncomingCount(): number {
		return this.incoming.filter((item) => item.status === 'pending').length;
	}

	get activeCount(): number {
		return this.incoming.length + this.outgoing.length;
	}

	get usedBytes(): number {
		return this.snapshot.totalBytes;
	}

	get maxBytes(): number {
		return this.snapshot.maxBytes || TRAY_MAX_BYTES;
	}

	get ttlMs(): number {
		return this.snapshot.ttlMs || TRAY_TTL_MS;
	}

	remaining(item: TrayItem): number {
		return trayRemainingMs(item.expiresAt, this.now);
	}

	countdown(item: TrayItem): string {
		return formatTrayCountdown(this.remaining(item));
	}

	bytes(size: number): string {
		return formatTrayBytes(size);
	}

	async start(): Promise<void> {
		if (this.started || this.destroyed) return;
		this.started = true;
		try {
			this.unlisten = await listen('tray:changed', () => {
				void this.refresh();
			});
		} catch {
			// Fuori dall'ambiente Tauri (anteprima/test) si legge solo su richiesta.
		}
		await this.refresh();
	}

	destroy(): void {
		this.destroyed = true;
		this.started = false;
		this.unlisten?.();
		this.unlisten = null;
		if (this.ticker !== null) {
			clearInterval(this.ticker);
			this.ticker = null;
		}
	}

	/** Rilegge lo stato dal backend; le chiamate concorrenti condividono il giro. */
	async refresh(): Promise<void> {
		if (this.destroyed) return;
		if (this.refreshInFlight) {
			// Un evento arrivato mentre si legge lo stato non va perso: si
			// fa un altro giro appena questo conclude.
			this.refreshQueued = true;
			return this.refreshInFlight;
		}
		this.loading = true;
		const run = invoke<TraySnapshot>('tray_snapshot')
			.then((snapshot) => {
				if (this.destroyed) return;
				const localNow = Date.now();
				this.clockOffset = snapshot.now - localNow;
				this.snapshot = snapshot;
				this.now = snapshot.now;
				this.error = null;
				this.ready = true;
				this.syncTicker();
			})
			.catch((error) => {
				this.error = error instanceof Error ? error.message : String(error);
			})
			.finally(() => {
				this.loading = false;
				this.refreshInFlight = null;
				if (this.refreshQueued && !this.destroyed) {
					this.refreshQueued = false;
					void this.refresh();
				}
			});
		this.refreshInFlight = run;
		return run;
	}

	private serverNow(): number {
		return Date.now() + this.clockOffset;
	}

	private syncTicker(): void {
		const active = this.snapshot.items.some((item) => item.expiresAt > this.serverNow());
		if (active && this.ticker === null) {
			this.ticker = setInterval(() => {
				this.now = this.serverNow();
				const next = nextTrayExpiry(this.snapshot.items, this.now);
				if (next !== null && next <= this.now) {
					void this.refresh();
				} else if (next === null) {
					// Tutto scaduto: un ultimo giro toglie le voci dal backend.
					void this.refresh();
				}
			}, 1000);
		} else if (!active && this.ticker !== null) {
			clearInterval(this.ticker);
			this.ticker = null;
		}
	}

	peers<T extends TrayPeer>(peers: readonly T[]): T[] {
		return eligibleTrayPeers(peers);
	}

	/** Copia i byte all'invio e li manda alla macchina scelta. */
	async sendBytes(
		destination: string,
		name: string,
		kind: TrayKind,
		mimeType: string,
		bytes: Uint8Array
	): Promise<TrayItem> {
		const invalid = validateTrayPayload(kind, name, bytes.byteLength);
		if (invalid) throw new Error(invalid);
		if (!destination.trim()) throw new Error('tray_invalid_destination');
		const item = await invoke<TrayItem>('tray_send', bytes, {
			headers: traySendHeaders(destination, name.trim(), kind, mimeType)
		});
		await this.refresh();
		return item;
	}

	async sendText(destination: string, name: string, text: string, kind: TrayKind = 'snippet'): Promise<TrayItem> {
		if (!text.trim()) throw new Error('tray_empty');
		const bytes = utf8Bytes(text);
		return this.sendBytes(destination, name, kind, 'text/plain;charset=utf-8', bytes);
	}

	/** Ritira: restituisce i byte grezzi e segna la voce come `taken`. */
	async take(id: string): Promise<Uint8Array> {
		const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('tray_take', { id });
		const bytes = toBytes(raw);
		await this.refresh();
		return bytes;
	}

	/** Salva in una cartella scelta: il backend rifiuta di sovrascrivere. */
	async save(id: string, directory: string, fileName: string): Promise<string> {
		const path = await invoke<string>('tray_save', { id, directory, fileName });
		await this.refresh();
		return path;
	}

	/** Conferma che il contenuto e' stato allegato alla chat. */
	async attached(id: string): Promise<void> {
		await invoke('tray_attached', { id });
		await this.refresh();
	}

	/** Scarta un arrivo. */
	async discard(id: string): Promise<void> {
		await invoke('tray_discard', { id });
		await this.refresh();
	}

	/** Annulla un proprio invio in attesa. */
	async cancel(id: string): Promise<void> {
		await invoke('tray_cancel', { id });
		await this.refresh();
	}
}

export const trayStore = new TrayStore();
export { trayErrorCode };
