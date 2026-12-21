/**
 * Vassoio temporaneo fra macchine (R-MI-98, S72).
 *
 * Regole pure condivise da pannello, invio e test: 25 MB complessivi, scadenza
 * di 30 minuti, conferma della macchina destinataria, nessuna scrittura
 * automatica. I byte vengono copiati all'invio e restano in memoria sulla
 * macchina destinataria fino a ritiro, salvataggio, allegato o scadenza.
 */

/** Tetto complessivo del vassoio su ogni macchina (stessa costante Rust). */
export const TRAY_MAX_BYTES = 25 * 1024 * 1024;
/** Scadenza di ogni contenuto (stessa costante Rust). */
export const TRAY_TTL_MS = 30 * 60 * 1000;

export type TrayKind = 'file' | 'snippet' | 'photo';
export type TrayDirection = 'incoming' | 'outgoing';
export type TrayStatus = 'pending' | 'taken';

export interface TrayItem {
	id: string;
	direction: TrayDirection;
	/** Mittente per un arrivo, destinatario per un invio. */
	peerId: string;
	name: string;
	kind: TrayKind;
	mimeType: string;
	size: number;
	createdAt: number;
	expiresAt: number;
	status: TrayStatus;
}

export interface TraySnapshot {
	items: TrayItem[];
	totalBytes: number;
	maxBytes: number;
	ttlMs: number;
	now: number;
}

export interface TrayPeer {
	id: string;
	name: string;
	online: boolean;
	compatible: boolean;
}

/** Macchine a cui il vassoio puo' essere inviato: collegate, in linea e compatibili. */
export function eligibleTrayPeers<T extends TrayPeer>(peers: readonly T[]): T[] {
	return peers
		.filter((peer) => peer.online && peer.compatible)
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** Perche' un invio non e' valido, oppure `null` se puo' partire. */
export function validateTrayPayload(kind: string, name: string, size: number): string | null {
	if (kind !== 'file' && kind !== 'snippet' && kind !== 'photo') return 'tray_invalid_kind';
	if (typeof name !== 'string') return 'tray_invalid_name';
	const trimmed = name.trim();
	if (!trimmed || trimmed === '.' || trimmed === '..') return 'tray_invalid_name';
	if (/[\/\\\0:]/.test(trimmed)) return 'tray_invalid_name';
	if (!Number.isFinite(size) || size <= 0) return 'tray_empty';
	if (size > TRAY_MAX_BYTES) return 'tray_too_large';
	return null;
}

/** Nome file mostrato e proposto per il salvataggio, senza separatori. */
export function sanitizeTrayName(name: string, kind: TrayKind = 'file'): string {
	const fallback = kind === 'snippet' ? 'ritaglio.txt' : kind === 'photo' ? 'foto.png' : 'file.bin';
	const clean = (name ?? '')
		.replace(/[\u0000-\u001f\u007f]/g, '')
		.replace(/[\\/:]/g, '-')
		.trim()
		.slice(0, 160);
	if (!clean || clean === '.' || clean === '..') return fallback;
	return clean;
}

/** Nome di default per un ritaglio di testo. */
export function snippetName(now = Date.now()): string {
	const stamp = new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-');
	return `ritaglio-${stamp}.txt`;
}

/** Byte UTF-8 di un testo: il ritaglio viaggia come contenuto copiato all'invio. */
export function utf8Bytes(text: string): Uint8Array<ArrayBuffer> {
	const encoded = new TextEncoder().encode(text);
	const copy = new Uint8Array(encoded.length);
	copy.set(encoded);
	return copy;
}

export function trayRemainingMs(expiresAt: number, now: number): number {
	return Math.max(0, Math.floor(expiresAt - now));
}

/** Tempo rimasto in `mm:ss` (o `h:mm:ss` oltre l'ora), per il conto alla rovescia. */
export function formatTrayCountdown(remainingMs: number): string {
	const total = Math.max(0, Math.ceil(remainingMs / 1000));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	const pad = (value: number) => String(value).padStart(2, '0');
	return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function formatTrayBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Header dell'IPC grezzo di `tray_send` (Rust li decodifica da percent-encoding). */
export function traySendHeaders(destination: string, name: string, kind: TrayKind, mimeType: string): Record<string, string> {
	return {
		'x-studio-tray-destination': encodeURIComponent(destination),
		'x-studio-tray-name': encodeURIComponent(name),
		'x-studio-tray-kind': encodeURIComponent(kind),
		'x-studio-tray-mime': encodeURIComponent(mimeType)
	};
}

export interface SplitTrayItems {
	incoming: TrayItem[];
	outgoing: TrayItem[];
}

/** Separa arrivi e invii, dal piu' recente; ignora le voci gia' scadute. */
export function splitTrayItems(items: readonly TrayItem[], now: number): SplitTrayItems {
	const live = items.filter((item) => item.expiresAt > now);
	const byRecent = (a: TrayItem, b: TrayItem) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);
	return {
		incoming: live.filter((item) => item.direction === 'incoming').sort(byRecent),
		outgoing: live.filter((item) => item.direction === 'outgoing').sort(byRecent)
	};
}

/** Prossima scadenza fra le voci attive: serve ad aggiornare il vassoio da solo. */
export function nextTrayExpiry(items: readonly TrayItem[], now: number): number | null {
	let next: number | null = null;
	for (const item of items) {
		if (item.expiresAt <= now) continue;
		if (next === null || item.expiresAt < next) next = item.expiresAt;
	}
	return next;
}

/** Codice stabile di un errore del vassoio, senza dettagli variabili. */
export function trayErrorCode(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error ?? '');
	return raw.trim().split(':', 1)[0]?.trim() || 'tray_error';
}

/** Vero se il messaggio riguarda il permesso File negato dall'altra macchina. */
export function isTrayPermissionError(error: unknown): boolean {
	const raw = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
	return raw.includes('permission_denied:files') || raw.includes('permission_denied');
}

/** MIME indicativo per un file scelto dall'utente (solo per l'anteprima). */
export function mimeForName(name: string): string {
	const extension = name.toLowerCase().split('.').pop() ?? '';
	if (extension === 'png') return 'image/png';
	if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
	if (extension === 'gif') return 'image/gif';
	if (extension === 'webp') return 'image/webp';
	if (extension === 'svg') return 'image/svg+xml';
	if (extension === 'txt' || extension === 'md' || extension === 'css' || extension === 'ts' || extension === 'js' || extension === 'json' || extension === 'svelte' || extension === 'rs') {
		return 'text/plain';
	}
	return 'application/octet-stream';
}

/** Una foto si riconosce dall'estensione o dal MIME, mai dal solo contenuto. */
export function isPhotoFile(name: string, mimeType: string): boolean {
	return mimeType.toLowerCase().startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i.test(name);
}
