import { m } from '#lib/paraglide/messages.js';
import { isTrayPermissionError, trayErrorCode, type TrayKind } from './tray.ts';

/** Traduce un errore del vassoio: codici stabili del backend, mai inglese grezzo. */
export function trayErrorText(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error ?? '');
	if (isTrayPermissionError(error)) return m.tray_error_permission();
	const code = trayErrorCode(error);
	switch (code) {
		case 'tray_full': return m.tray_error_full();
		case 'tray_too_large': return m.tray_error_too_large();
		case 'tray_empty': return m.tray_error_empty();
		case 'tray_missing':
		case 'tray_expired': return m.tray_error_missing();
		case 'tray_taken': return m.tray_error_taken();
		case 'tray_exists': return m.tray_error_exists();
		case 'tray_invalid_destination':
		case 'machine_unreachable':
		case 'link_not_responding':
		case 'link_disabled':
		case 'pairing_revoked': return m.tray_error_unreachable();
		case 'tray_invalid_name':
			return m.tray_error_name();
		case 'tray_invalid_kind':
			return m.tray_error_kind();
		case 'tray_save_failed': return m.tray_error_save({ error: raw });
		default: return m.tray_error_generic({ error: raw || code });
	}
}

export function trayKindLabel(kind: TrayKind): string {
	switch (kind) {
		case 'snippet': return m.tray_kind_snippet();
		case 'photo': return m.tray_kind_photo();
		default: return m.tray_kind_file();
	}
}
