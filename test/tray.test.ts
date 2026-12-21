import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	TRAY_MAX_BYTES,
	TRAY_TTL_MS,
	eligibleTrayPeers,
	formatTrayBytes,
	formatTrayCountdown,
	isPhotoFile,
	nextTrayExpiry,
	sanitizeTrayName,
	splitTrayItems,
	snippetName,
	trayErrorCode,
	trayRemainingMs,
	traySendHeaders,
	utf8Bytes,
	validateTrayPayload,
	isTrayPermissionError,
	type TrayItem
} from '../src/lib/tray/tray.ts';

const item = (over: Partial<TrayItem> = {}): TrayItem => ({
	id: 'id-1',
	direction: 'incoming',
	peerId: 'mac',
	name: 'app.css',
	kind: 'file',
	mimeType: 'text/css',
	size: 10,
	createdAt: 1000,
	expiresAt: 1000 + TRAY_TTL_MS,
	status: 'pending',
	...over
});

describe('R-MI-98 — limiti e scadenza del vassoio', () => {
	it('fissa 25 MB complessivi e 30 minuti di scadenza', () => {
		assert.equal(TRAY_MAX_BYTES, 25 * 1024 * 1024);
		assert.equal(TRAY_TTL_MS, 30 * 60 * 1000);
		assert.equal(trayRemainingMs(1000 + TRAY_TTL_MS, 1000), TRAY_TTL_MS);
		assert.equal(trayRemainingMs(500, 1000), 0);
		assert.equal(formatTrayCountdown(TRAY_TTL_MS), '30:00');
		assert.equal(formatTrayCountdown(59_001), '01:00');
		assert.equal(formatTrayCountdown(0), '00:00');
		assert.equal(formatTrayBytes(TRAY_MAX_BYTES), '25.0 MB');
	});

	it('accetta il limite esatto e rifiuta un byte in più o contenuto vuoto', () => {
		assert.equal(validateTrayPayload('file', 'app.css', 1), null);
		assert.equal(validateTrayPayload('file', 'app.css', TRAY_MAX_BYTES), null);
		assert.equal(validateTrayPayload('file', 'app.css', TRAY_MAX_BYTES + 1), 'tray_too_large');
		assert.equal(validateTrayPayload('photo', 'foto.png', 0), 'tray_empty');
		assert.equal(validateTrayPayload('video', 'x', 1), 'tray_invalid_kind');
		assert.equal(validateTrayPayload('file', '../x', 1), 'tray_invalid_name');
		assert.equal(validateTrayPayload('file', 'x', Number.NaN), 'tray_empty');
	});

	it('ricalcola scadenza e prossima scadenza dalle voci attive, ignorando le scadute', () => {
		const live = item({ id: 'live', expiresAt: 2000, createdAt: 10 });
		const soon = item({ id: 'soon', expiresAt: 1500, createdAt: 20 });
		const dead = item({ id: 'dead', expiresAt: 900, createdAt: 30 });
		const { incoming } = splitTrayItems([live, dead, soon], 1000);
		assert.deepEqual(incoming.map((entry) => entry.id), ['soon', 'live']);
		assert.equal(nextTrayExpiry([live, dead, soon], 1000), 1500);
		assert.equal(nextTrayExpiry([dead], 1000), null);
	});

	it('separa arrivi e invii e tiene i più recenti in testa', () => {
		const incoming = item({ id: 'in', direction: 'incoming', createdAt: 5 });
		const outgoing = item({ id: 'out', direction: 'outgoing', createdAt: 9 });
		const { incoming: ins, outgoing: outs } = splitTrayItems([incoming, outgoing], 1000);
		assert.deepEqual(ins.map((entry) => entry.id), ['in']);
		assert.deepEqual(outs.map((entry) => entry.id), ['out']);
	});
});

describe('R-MI-98 — contenuti, copia all’invio e permessi', () => {
	it('accetta file, ritaglio di testo e foto con MIME e nomi sicuri', () => {
		assert.equal(validateTrayPayload('snippet', 'ritaglio.txt', 4), null);
		assert.equal(validateTrayPayload('photo', 'foto.png', 4), null);
		assert.equal(sanitizeTrayName('../../etc/passwd', 'file'), '..-..-etc-passwd');
		assert.equal(sanitizeTrayName('', 'photo'), 'foto.png');
		assert.equal(sanitizeTrayName('..', 'snippet'), 'ritaglio.txt');
		assert.equal(isPhotoFile('foto.HEIC', ''), true);
		assert.equal(isPhotoFile('nota.txt', 'text/plain'), false);
		assert.equal(snippetName(Date.UTC(2026, 11, 21, 10, 30, 0)), 'ritaglio-2026-12-21-10-30-00.txt');
	});

	it('copia i byte all’invio: modificare il testo originale non cambia la copia', () => {
		const source = 'ritaglio originale';
		const snapshot = utf8Bytes(source);
		assert.equal(new TextDecoder().decode(snapshot), source);
		assert.equal(snapshot.byteLength, new TextEncoder().encode(source).length);
		// Un secondo snapshot indipendente non condivide il buffer col primo.
		const later = utf8Bytes('altro');
		assert.notEqual(snapshot.buffer, later.buffer);
		assert.equal(new TextDecoder().decode(snapshot), source);
	});

	it('gli header dell’IPC grezzo codificano destinazione, nome e tipo Unicode', () => {
		const headers = traySendHeaders('mac-id', 'bozza finale è.png', 'photo', 'image/png');
		assert.equal(headers['x-studio-tray-destination'], encodeURIComponent('mac-id'));
		assert.equal(headers['x-studio-tray-name'], encodeURIComponent('bozza finale è.png'));
		assert.equal(headers['x-studio-tray-kind'], 'photo');
		assert.equal(decodeURIComponent(headers['x-studio-tray-mime']), 'image/png');
	});

	it('ammette solo macchine collegate, in linea e compatibili', () => {
		const peers = [
			{ id: 'b', name: 'PC', online: true, compatible: true },
			{ id: 'a', name: 'Mac', online: true, compatible: true },
			{ id: 'c', name: 'spento', online: false, compatible: true },
			{ id: 'd', name: 'vecchio', online: true, compatible: false }
		];
		assert.deepEqual(eligibleTrayPeers(peers).map((peer) => peer.name), ['Mac', 'PC']);
	});

	it('riconosce il permesso File negato e i codici stabili del backend', () => {
		assert.equal(trayErrorCode(new Error('tray_full')), 'tray_full');
		assert.equal(trayErrorCode(new Error('tray_save_failed:disk full')), 'tray_save_failed');
		assert.equal(isTrayPermissionError(new Error('permission_denied:files')), true);
		assert.equal(isTrayPermissionError(new Error('tray_full')), false);
	});
});
