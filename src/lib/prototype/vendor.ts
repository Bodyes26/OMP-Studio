// Librerie delle anteprime servite dal server di anteprima (D-P2, PF-P1).
//
// I file viaggiano dentro Studio (`static/preview-vendor/`, versioni e licenze
// in `LICENSES.txt`) e vengono pubblicati una volta per processo sotto
// `/_vendor/`: l'anteprima si disegna anche a rete spenta e non dipende da
// unpkg o cdn.tailwindcss.com. Se la pubblicazione non riesce si torna ai CDN
// con la CSP del percorso precedente, invece di mostrare un'anteprima vuota.

import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { perfLegacy } from '#lib/perfLegacy.ts';
import { perfSpan } from '#lib/perf.ts';

interface VendorAsset {
	/**
	 * Nome servito sotto `/_vendor/`, con la versione: il server lo tiene in
	 * cache immutabile e un aggiornamento di Studio cambia il nome.
	 */
	path: string;
	/** Percorso del file dentro Studio (`static/`). */
	url: string;
}

const PREVIEW_VENDOR_ASSETS: readonly VendorAsset[] = [
	{ path: 'react-18.3.1.production.min.js', url: '/preview-vendor/react.production.min.js' },
	{ path: 'react-dom-18.3.1.production.min.js', url: '/preview-vendor/react-dom.production.min.js' },
	{ path: 'babel-standalone-7.29.9.min.js', url: '/preview-vendor/babel.min.js' },
	{ path: 'tailwind-3.4.17.js', url: '/preview-vendor/tailwind-3.4.17.js' },
	{ path: 'lucide-1.52.0.js', url: '/preview-vendor/lucide.js' },
	{ path: 'html-to-image-1.11.13.js', url: '/preview-vendor/html-to-image.js' }
];

let publishing: Promise<boolean> | null = null;

/**
 * Pubblica le librerie una volta e dice se sono servite da `/_vendor/`.
 *
 * `false` significa percorso precedente: l'utente ha chiesto i CDN
 * (`previewPrecompile`) oppure la pubblicazione e' fallita. In entrambi i casi
 * il documento usa i CDN e la CSP che li ammette, invece di restare vuoto.
 */
export async function ensurePreviewVendorPublished(): Promise<boolean> {
	if (perfLegacy('previewPrecompile')) return false;
	if (publishing) return publishing;

	publishing = (async () => {
		const close = perfSpan('preview', 'vendor publish');
		try {
			const files = await Promise.all(
				PREVIEW_VENDOR_ASSETS.map(async (asset) => {
					const response = await fetch(asset.url);
					if (!response.ok) throw new Error(`${asset.url}: ${response.status}`);
					return {
						path: asset.path,
						content: await response.text(),
						contentType: 'text/javascript; charset=utf-8'
					};
				})
			);
			await invoke('lab_preview_publish_shared', { files }, { machine: LOCAL_MACHINE });
			close('ok');
			return true;
		} catch (err) {
			// Un secondo tentativo e' lecito: la prossima anteprima riprova e, se
			// ancora fallisce, usa i CDN (la CSP lo consente).
			publishing = null;
			close('failed');
			console.warn('[preview] librerie locali non pubblicate, si torna ai CDN:', err);
			return false;
		}
	})();

	return publishing;
}
