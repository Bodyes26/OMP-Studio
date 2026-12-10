/**
 * Un solo caricamento di `settings.json` per avvio (PF-Q7).
 *
 * Tema, impostazioni, progetti e aggiornamenti aprivano ciascuno la propria
 * copia dello store: quattro letture dello stesso file prima del primo
 * fotogramma. Lo store e' lo stesso (`autoSave: false`), e ognuno legge e
 * scrive le proprie chiavi.
 */

import { load, type Store } from '@tauri-apps/plugin-store';

let pending: Promise<Store> | null = null;

/** Lo store condiviso; una lettura fallita non resta in cache. */
export function loadSharedSettings(): Promise<Store> {
	if (!pending) {
		pending = load('settings.json', { autoSave: false }).catch((error) => {
			pending = null;
			throw error;
		});
	}
	return pending;
}
