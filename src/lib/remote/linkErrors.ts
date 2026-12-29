/**
 * Frasi per gli errori del collegamento (R-MI-79, F12).
 *
 * Il backend del collegamento emette codici stabili (`permission_denied:agents`,
 * `version_incompatible`, `pairing_revoked`, `timeout_unknown_outcome`,
 * `link_not_responding`, `link_disabled`, `path_outside_roots`,
 * `machine_unreachable`) invece di frasi inglesi: il codice resta utile nel log
 * e sul filo, mentre qui diventa una frase nella lingua attiva con il nome
 * della macchina. Un errore senza codice non si inventa una traduzione: resta
 * il suo testo, com'era prima.
 */

import { m } from '#lib/paraglide/messages.js';

/** Ambiti che il backend puo' nominare in `permission_denied:<ambito>` (R-MI-09). */
function permissionScope(scope: string): string {
	switch (scope) {
		case 'agents': return m.devices_perm_agents();
		case 'files': return m.devices_perm_files();
		case 'terminal': return m.devices_perm_terminal();
		case 'read': return m.devices_perm_read();
		default: return m.link_error_permission_other();
	}
}

/**
 * Rifiuto di instradamento (`BackendRouteError`): si riconosce dalla forma,
 * senza importare `ipc.ts`, che a sua volta importa questo modulo. L'id della
 * macchina non si mostra mai: si usa il nome, o «l'altra macchina».
 */
function routeReason(error: unknown): string | null {
	if (!error || typeof error !== 'object') return null;
	const candidate = error as { name?: unknown; reason?: unknown };
	return candidate.name === 'BackendRouteError' && typeof candidate.reason === 'string'
		? candidate.reason
		: null;
}

/**
 * Testo grezzo di un rifiuto: stringa del backend, `Error` o il
 * `{ code, message }` con cui l'host risponde a un comando fallito.
 */
function rawText(error: unknown): string {
	if (typeof error === 'string') return error;
	if (error && typeof error === 'object') {
		return 'message' in error && typeof error.message === 'string' ? error.message : '';
	}
	return String(error ?? '');
}

/**
 * Traduce un errore del collegamento. `machineName` e' il nome mostrato
 * all'utente (mai l'id); quando manca si dice «l'altra macchina», perche' una
 * frase senza soggetto non spiega chi deve fare cosa.
 *
 * Puro: lo usano `routeErrorText`, lo store del collegamento e gli esiti degli
 * avvii remoti, quindi non dipende dalla finestra.
 */
export function linkErrorText(error: unknown, machineName?: string): string {
	const reason = routeReason(error);
	const machine = machineName?.trim() || m.link_error_other_machine();
	switch (reason) {
		case 'machine_unreachable': return m.machines_error_unreachable({ machine });
		case 'incompatible_version': return m.machines_error_incompatible({ machine });
		case 'local_only': return m.machines_error_local_only({ machine });
	}
	const raw = rawText(error).trim();
	if (!raw) return m.link_error_generic();
	const separator = raw.indexOf(':');
	const code = separator === -1 ? raw : raw.slice(0, separator);
	const detail = separator === -1 ? '' : raw.slice(separator + 1);
	switch (code) {
		case 'permission_denied':
			return m.link_error_permission_denied({ machine, scope: permissionScope(detail) });
		case 'version_incompatible':
			return m.machines_error_incompatible({ machine });
		case 'pairing_revoked':
			return m.link_error_pairing_revoked({ machine });
		case 'timeout_unknown_outcome':
			return m.link_error_timeout_unknown_outcome({ machine });
		case 'link_not_responding':
			// D-TM1: la lettura si e' arresa entro la scadenza breve; l'azione non
			// e' partita, quindi si puo' riprovare senza paura.
			return m.tm_link_not_responding({ machine });
		case 'link_disabled':
			return m.link_error_link_disabled();
		case 'path_outside_roots':
			return m.link_error_path_outside_roots({ machine });
		case 'machine_unreachable':
			return m.machines_error_unreachable({ machine });
		case 'invalid_host_snapshot':
			return m.link_error_invalid_snapshot({ machine });
		default:
			return raw;
	}
}
