/**
 * Render su richiesta di un prototipo gia' salvato (R-AGA-18).
 *
 * L'unico motore e' `PreviewRenderHost`: stesso iframe sandbox, stessa CSP
 * del server di anteprima, stesso harness. Qui c'e' solo il punto d'ingresso
 * con cui chi non e' un evento `preview://new` (l'accesso agenti) chiede un
 * render e ne riceve l'esito in memoria, senza file di ack.
 */

export interface PreviewRenderRequest {
	/** Cartella di lavoro della corsia che ha prodotto il prototipo. */
	cwd: string;
	/** Percorso relativo restituito da `studio_preview` (`proto/<slug>.html`). */
	filePath: string;
	title: string;
	snapshot: boolean;
	staticHtml: boolean;
}

export interface PreviewRenderAck {
	ok: boolean;
	errors: Array<{ message: string; source?: string; line?: number; column?: number }>;
	width: number;
	height: number;
	snapshot?: { mimeType: string; data: string };
	snapshotError?: string;
	staticHtml?: string;
	staticHtmlError?: string;
}

/** `null`: il render non ha confermato in tempo (rete o CDN lente). */
export type PreviewRenderer = (request: PreviewRenderRequest) => Promise<PreviewRenderAck | null>;

let renderer: PreviewRenderer | null = null;

/** Il render host montato si registra; smontato, toglie la registrazione. */
export function registerPreviewRenderer(next: PreviewRenderer | null): void {
	renderer = next;
}

export function previewRendererAvailable(): boolean {
	return renderer !== null;
}

export async function renderPreview(request: PreviewRenderRequest): Promise<PreviewRenderAck | null> {
	if (!renderer) throw new Error('Preview render host is not mounted');
	return renderer(request);
}
