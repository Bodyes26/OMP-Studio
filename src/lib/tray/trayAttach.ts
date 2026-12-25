import { captureTargetRoot, deliverCaptureFile } from '#lib/agent/capture.ts';
import { mimeForName, type TrayItem } from './tray.ts';

/**
 * Consegna il contenuto del vassoio al composer attivo come allegato esplicito.
 * Nessun allegato implicito: se non c'e' una chat attiva ritorna null e il
 * chiamante lo dice, senza consumare la voce del vassoio.
 */
export function deliverTrayItem(item: TrayItem, bytes: Uint8Array): HTMLElement | null {
	// Senza composer `deliverCaptureFile` accoderebbe il file per il prossimo.
	if (!captureTargetRoot()) return null;
	const copy = new Uint8Array(bytes);
	const mime = item.mimeType || mimeForName(item.name);
	const file = new File([copy.buffer], item.name, { type: mime });
	return deliverCaptureFile(file);
}
