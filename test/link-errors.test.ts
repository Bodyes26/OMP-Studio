/**
 * R-MI-79 (F12, F13): gli errori del collegamento arrivano come codici
 * stabili. La finestra li traduce con il nome della macchina, mentre un errore
 * senza codice resta il suo testo (non si inventa una traduzione). Qui si
 * provano le frasi delle due lingue e i casi che l'utente vede davvero:
 * permesso spento, versione diversa, revoca, scadenza e percorso fuori radice.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { linkErrorText } from '../src/lib/remote/linkErrors.ts';
import { BackendRouteError } from '../src/lib/backend/ipc.ts';
import { overwriteGetLocale } from '../src/lib/paraglide/runtime.js';

describe('Errori del collegamento tradotti (R-MI-79)', () => {
	it('un permesso spento dice quale, su quale macchina e dove accenderlo', () => {
		overwriteGetLocale(() => 'it');
		assert.equal(
			linkErrorText('permission_denied:agents', 'Mac'),
			'Mac: il permesso Agenti è spento. Accendilo in Impostazioni › Dispositivi, nella sua scheda'
		);
		assert.match(linkErrorText('permission_denied:files', 'PC'), /permesso File è spento/);
		assert.match(linkErrorText('permission_denied:terminal', 'PC'), /permesso Terminale è spento/);
		assert.match(linkErrorText('permission_denied:read', 'PC'), /permesso Lettura è spento/);
	});

	it('ogni codice noto diventa una frase, mai il codice grezzo', () => {
		overwriteGetLocale(() => 'it');
		const codes = [
			'permission_denied:agents',
			'version_incompatible',
			'pairing_revoked',
			'timeout_unknown_outcome',
			'link_disabled',
			'path_outside_roots:filePath',
			'machine_unreachable',
			'invalid_host_snapshot'
		];
		for (const code of codes) {
			const text = linkErrorText(new Error(code), 'Mac');
			assert.ok(!text.includes(code), `${code} non deve restare grezzo: ${text}`);
			assert.doesNotMatch(text, /permission_denied|version_incompatible|pairing_revoked|timeout_unknown_outcome|link_disabled|path_outside_roots|machine_unreachable|invalid_host_snapshot/);
		}
	});

	it('un comando fallito sull altra macchina mostra il suo messaggio', () => {
		overwriteGetLocale(() => 'it');
		assert.equal(linkErrorText({ code: 'failed', message: 'Ramo non trovato' }, 'Mac'), 'Ramo non trovato');
		assert.doesNotMatch(linkErrorText({ code: 'failed' }, 'Mac'), /object Object/);
	});

	it('versione incompatibile e macchina spenta sono due frasi diverse', () => {
		overwriteGetLocale(() => 'it');
		const incompatible = linkErrorText('version_incompatible', 'Mac');
		const offline = linkErrorText('machine_unreachable', 'Mac');
		assert.notEqual(incompatible, offline);
		assert.match(incompatible, /versione di Studio incompatibile/);
		assert.match(offline, /non è raggiungibile/);
	});

	it('un rifiuto di instradamento non mostra il testo inglese del confine', () => {
		overwriteGetLocale(() => 'it');
		assert.equal(
			linkErrorText(new BackendRouteError('run_task', 'mac-id', 'incompatible_version'), 'Mac'),
			'Mac ha una versione di Studio incompatibile: aggiorna Studio lì'
		);
		assert.equal(
			linkErrorText(new BackendRouteError('run_task', 'mac-id', 'machine_unreachable'), 'Mac'),
			'Mac non è raggiungibile: riprova quando torna in linea'
		);
	});

	it('la scadenza dice che l\'esito non e\' noto e nomina la macchina', () => {
		overwriteGetLocale(() => 'it');
		const text = linkErrorText('timeout_unknown_outcome', 'Mac');
		assert.match(text, /^Mac non ha risposto in tempo/);
		assert.match(text, /esito non è noto/);
	});

	it('senza nome usa «l\'altra macchina» invece di un id', () => {
		overwriteGetLocale(() => 'it');
		assert.equal(linkErrorText('machine_unreachable'), 'l\'altra macchina non è raggiungibile: riprova quando torna in linea');
	});

	it('un errore sconosciuto resta il suo testo', () => {
		overwriteGetLocale(() => 'en');
		assert.equal(linkErrorText('Remote path must be absolute: path', 'Mac'), 'Remote path must be absolute: path');
		assert.equal(linkErrorText(new Error('boom')), 'boom');
	});

	it('in inglese le frasi restano inglesi e nominano la macchina', () => {
		overwriteGetLocale(() => 'en');
		const denied = linkErrorText('permission_denied:agents', 'Mac');
		assert.match(denied, /Mac: the Agents permission is off/);
		assert.match(denied, /Settings › Devices/);
		assert.match(linkErrorText('timeout_unknown_outcome', 'Mac'), /the outcome is unknown/);
		overwriteGetLocale(() => 'it');
	});
});
